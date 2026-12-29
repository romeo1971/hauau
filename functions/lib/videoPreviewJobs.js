"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.backfillVideoPreviews = exports.generateVideoPreview = exports.queueReplacedVideoObject = exports.queueVideoPreview = void 0;
exports.registerExistingVideos = registerExistingVideos;
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-admin/firestore");
const firestore_2 = require("firebase-functions/v2/firestore");
const storage_1 = require("firebase-functions/v2/storage");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const mediaPricing_1 = require("./mediaPricing");
const mediaMoment_1 = require("./mediaMoment");
const campaignSeats_1 = require("./campaignSeats");
const mediaOfferPreview_1 = require("./mediaOfferPreview");
const region = 'us-central1';
const videoDocument = 'avatars/{avatarId}/videos/{documentId}';
const sources = () => admin.firestore().collection('videoPreviewSources');
const byName = firestore_1.FieldPath.documentId();
// The private row is both the render request and the reverse lookup for a
// replacement at the same Storage path. It contains no playable URL.
async function registerVideo(video) {
    const avatar = video.parent.parent;
    const key = (0, mediaPricing_1.mediaKey)([avatar.id, 'video', video.id]);
    const work = sources().doc(key);
    await video.firestore.runTransaction(async (tx) => {
        const [media, owner, previous] = await tx.getAll(video, avatar, work);
        const sellerId = owner.get('userId');
        const url = media.get('url');
        const mediaId = media.get('id') || video.id;
        const path = (0, mediaPricing_1.validMediaId)(sellerId) && (0, mediaPricing_1.validMediaId)(mediaId) && typeof url === 'string' &&
            !owner.get('deleting') && (0, mediaMoment_1.sourcePath)({ avatarId: avatar.id, sellerId }, url);
        if (!path || !media.createTime) {
            if (previous.exists)
                tx.delete(work);
            return;
        }
        const version = (0, campaignSeats_1.sourceVersion)({ key, sellerId, mediaUrl: (0, mediaPricing_1.identityUrl)(media.data()), sourceCreatedAt: media.createTime });
        if (previous.get('format') === 2 && previous.get('version') === version && previous.get('mediaId') === mediaId)
            return;
        const sourceKey = (0, mediaPricing_1.mediaKey)([path]);
        const generation = previous.get('sourceKey') === sourceKey ? previous.get('generation') : undefined;
        tx.set(work, { avatarId: avatar.id, documentId: video.id, mediaId, version, format: 2, sourceKey,
            ...(generation && { generation }) });
    });
}
exports.queueVideoPreview = (0, firestore_2.onDocumentWritten)({ region, document: videoDocument, retry: true }, async (event) => {
    if (!event.data)
        return;
    const { before, after } = event.data;
    if (before.exists && after.exists && before.get('url') === after.get('url') &&
        before.get('id') === after.get('id'))
        return;
    await registerVideo(after.ref);
});
exports.queueReplacedVideoObject = (0, storage_1.onObjectFinalized)({ region, retry: true }, async (event) => {
    const { bucket, name, generation, contentType } = event.data;
    if (bucket !== admin.storage().bucket().name || !/^(avatars\/[^/]+\/|users\/[^/]+\/uploads\/)/.test(name))
        return;
    // Legacy MOVs may have a generic MIME type, even outside the videos folder.
    if (contentType && contentType !== 'application/octet-stream' && !contentType.startsWith('video/') &&
        !(/\/videos\//.test(name) && !/\/thumbs\//.test(name)))
        return;
    const sourceKey = (0, mediaPricing_1.mediaKey)([name]);
    const matches = sources().where('sourceKey', '==', sourceKey).orderBy(byName);
    let after;
    for (;;) {
        const page = await (after ? matches.startAfter(after) : matches).limit(100).get();
        await Promise.all(page.docs.map(doc => doc.ref.firestore.runTransaction(async (tx) => {
            const current = await tx.get(doc.ref);
            if (current.get('sourceKey') === sourceKey && BigInt(current.get('generation') || '0') < BigInt(generation)) {
                tx.update(doc.ref, { generation: String(generation) });
            }
        })));
        if (page.size < 100)
            return;
        after = page.docs[page.size - 1];
    }
});
class ObsoleteVideo extends Error {
}
exports.generateVideoPreview = (0, firestore_2.onDocumentWritten)({
    region, document: 'videoPreviewSources/{key}', memory: '1GiB',
    concurrency: 1, maxInstances: 8, timeoutSeconds: 300, retry: true,
}, async (event) => {
    var _a, _b;
    const task = (_a = event.data) === null || _a === void 0 ? void 0 : _a.after;
    if (!(task === null || task === void 0 ? void 0 : task.exists))
        return;
    const db = task.ref.firestore;
    const latest = await task.ref.get();
    if (!((_b = latest.updateTime) === null || _b === void 0 ? void 0 : _b.isEqual(task.updateTime)))
        return;
    const { avatarId, mediaId, documentId, version } = task.data();
    const read = () => db.runTransaction(async (tx) => {
        const offer = await (0, mediaPricing_1.readMediaOffer)(tx, { avatarId, mediaId, documentId, mediaType: 'video' }, 'historical');
        if (offer.avatar.get('deleting') || (0, campaignSeats_1.sourceVersion)(offer) !== version)
            throw new ObsoleteVideo();
        return offer;
    }, { readOnly: true });
    try {
        await (0, mediaOfferPreview_1.preparedOfferPreview)(await read(), read);
    }
    catch (err) {
        const error = err;
        // A later source registration/finalization owns the next attempt.
        if (err instanceof ObsoleteVideo || error.code === 'not-found' || Number(error.code) === 404)
            return;
        if (err instanceof mediaOfferPreview_1.UnsupportedPreviewSource || (typeof error.stderr === 'string' && error.code === 1)) {
            console.warn('Unplayable video preview source', task.id);
            return;
        }
        throw err;
    }
});
// Fetch only video document references, including older rows without dates.
// Advance only after all registrations are durable. A retry can repeat a page.
async function registerExistingVideos(pageSize = 150) {
    const db = admin.firestore();
    const checkpoint = db.doc('maintenanceJobs/videoPreviewBackfillV2');
    const state = await checkpoint.get();
    if (state.get('done'))
        return;
    let query = db.collectionGroup('videos').orderBy(byName).limit(pageSize).select();
    const cursor = state.get('after');
    if (cursor)
        query = query.startAfter(db.doc(cursor));
    const page = await query.get();
    const rows = page.docs.filter(doc => /^avatars\/[^/]+\/videos\/[^/]+$/.test(doc.ref.path));
    const batchSize = 12;
    for (let i = 0; i < rows.length; i += batchSize) {
        await Promise.all(rows.slice(i, i + batchSize).map(row => registerVideo(row.ref)));
    }
    await db.runTransaction(async (tx) => {
        var _a, _b, _c;
        const current = await tx.get(checkpoint);
        if (current.get('done') || current.get('after') !== cursor)
            return;
        tx.set(checkpoint, { after: (_c = (_b = (_a = page.docs[page.size - 1]) === null || _a === void 0 ? void 0 : _a.ref.path) !== null && _b !== void 0 ? _b : cursor) !== null && _c !== void 0 ? _c : null, done: page.size < pageSize });
    });
}
exports.backfillVideoPreviews = (0, scheduler_1.onSchedule)({
    region, schedule: '* * * * *', maxInstances: 1, concurrency: 1, timeoutSeconds: 240,
}, async () => { await registerExistingVideos(); });
//# sourceMappingURL=videoPreviewJobs.js.map