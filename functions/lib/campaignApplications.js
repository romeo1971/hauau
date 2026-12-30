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
exports.requestItem = requestItem;
exports.applyForCampaign = applyForCampaign;
exports.openApplications = openApplications;
exports.inviteApplicants = inviteApplicants;
exports.currentSelections = currentSelections;
exports.listApplications = listApplications;
exports.withdrawApplication = withdrawApplication;
exports.participation = participation;
const admin = __importStar(require("firebase-admin"));
const node_crypto_1 = require("node:crypto");
const https_1 = require("firebase-functions/v2/https");
const campaignSeats_1 = require("./campaignSeats");
const campaignCatalog_1 = require("./campaignCatalog");
const mediaPricing_1 = require("./mediaPricing");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const campaignArtistIndex_1 = require("./campaignArtistIndex");
const galleryStorageTier_1 = require("./galleryStorageTier");
const requests = () => admin.firestore().collection('campaignApplications');
const refFor = (offer, genre) => requests().doc((0, mediaPricing_1.mediaKey)([offer.sellerId, (0, campaignSeats_1.sourceVersion)(offer), genre]));
// One document prevents duplicate applications. Its public ID identifies just
// one submission, so a previous tab cannot withdraw or invite its replacement.
function requestId(row) {
    var _a, _b;
    const at = (_a = row.get('requestedAt')) !== null && _a !== void 0 ? _a : row.createTime;
    return row.id + '_' + ((_b = row.get('submission')) !== null && _b !== void 0 ? _b : (at.seconds + '-' + at.nanoseconds));
}
function requestItem(offer) {
    var _a;
    const a = offer.avatar;
    return { avatarId: a.id, mediaType: offer.mediaType, mediaId: offer.mediaId, documentId: offer.documentId,
        ownerId: offer.sellerId, owner: (0, campaignCatalog_1.clean)(a.get('name')) || (0, campaignCatalog_1.clean)([a.get('firstName'), a.get('lastName')].filter(Boolean).join(' ')) || (0, campaignCatalog_1.clean)(a.get('nickname')) || 'Avatar',
        name: offer.mediaName, version: (0, campaignSeats_1.sourceVersion)(offer), tags: offer.tags.filter((t) => typeof t === 'string').slice(0, 20),
        picture: (0, campaignCatalog_1.clean)(a.get('avatarImageUrl'), 3000) || (0, campaignCatalog_1.clean)((_a = a.get('imageUrls')) === null || _a === void 0 ? void 0 : _a[0], 3000) };
}
async function applyForCampaign(uid, genre, input) {
    if (!campaignSeats_1.campaignGenres.includes(genre))
        throw new https_1.HttpsError('invalid-argument', 'Musikstil auswählen.');
    return admin.firestore().runTransaction(async (tx) => {
        const offer = await (0, mediaPricing_1.readMediaOffer)(tx, input);
        if (offer.sellerId !== uid || offer.avatar.get('deleting') || await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
            throw new https_1.HttpsError('permission-denied', 'Wähle ein eigenes Medium.');
        if (input.version != null && input.version !== (0, campaignSeats_1.sourceVersion)(offer))
            throw new https_1.HttpsError('aborted', 'offer.changed');
        const ref = refFor(offer, genre), prior = await tx.get(ref);
        if (prior.get('state') === 'open')
            return { id: requestId(prior), state: 'open' };
        if (prior.get('state') === 'invited') {
            const c = await tx.get(ref.firestore.doc('ownerCampaigns/' + prior.get('campaignId')));
            if (c.exists && c.get('end') > Date.now() && !['expired', 'closed', 'finished'].includes(c.get('status')))
                return { id: requestId(prior), state: 'invited' };
        }
        const submission = (0, node_crypto_1.randomUUID)();
        tx.set(ref, { uid, genre, item: requestItem(offer), state: 'open', submission, requestedAt: admin.firestore.FieldValue.serverTimestamp() });
        return { id: ref.id + '_' + submission, state: 'open' };
    });
}
async function openApplications(tx, offers, genre, items) {
    const refs = offers.map(o => refFor(o, genre));
    const docs = refs.length ? await tx.getAll(...refs) : [];
    for (const [n, row] of docs.entries()) {
        if (items[n].requestId && (row.get('state') !== 'open' || items[n].requestId !== requestId(row)))
            throw new https_1.HttpsError('failed-precondition', 'Die Kampagnenanfrage ist nicht mehr offen.');
    }
    return docs.filter(d => d.get('state') === 'open').map(d => d.ref);
}
function inviteApplicants(tx, refs, campaignId) {
    for (const ref of refs) {
        tx.update(ref, { state: 'invited', campaignId });
        tx.create(ref.collection('invitations').doc(campaignId), { campaignId, createdAt: admin.firestore.FieldValue.serverTimestamp() });
    }
}
// Applications, future rounds and bookmarks are snapshots. Revalidate each
// distinct owner, avatar and source in batches before returning any snapshot.
async function currentSelections(items) {
    const db = admin.firestore();
    const candidates = items.filter(i => (0, mediaPricing_1.validMediaId)(i === null || i === void 0 ? void 0 : i.ownerId) && (0, mediaPricing_1.validMediaId)(i.avatarId) && (0, mediaPricing_1.validMediaId)(i.documentId) &&
        Object.prototype.hasOwnProperty.call(mediaPricing_1.mediaFolders, i.mediaType));
    if (!candidates.length)
        return [];
    const refs = new Map();
    const pairs = candidates.map(i => {
        const avatar = db.collection('avatars').doc(i.avatarId);
        const file = avatar.collection(mediaPricing_1.mediaFolders[i.mediaType]).doc(i.documentId);
        refs.set(avatar.path, avatar);
        refs.set(file.path, file);
        return { i, avatar, file };
    });
    const [accounts, documents] = await Promise.all([
        (0, stripeAccountOwner_1.activeAccountOwners)(db, candidates.map(i => i.ownerId)),
        db.getAll(...refs.values(), { fieldMask: ['userId', 'deleting', 'id', 'url', 'downloadRotation', 'storageTier', 'storageTierOwner',
                'avatarImageUrl', 'imageUrls', 'training.heroVideoUrl', 'storagePremiumUrls', 'storageProfileRevision'] }),
    ]);
    const byPath = new Map((await (0, galleryStorageTier_1.usableGalleryMedia)(documents)).map(doc => [doc.ref.path, doc]));
    const pictures = new Map();
    const current = pairs.flatMap(({ i, avatar, file }) => {
        const owner = byPath.get(avatar.path), source = byPath.get(file.path);
        if (!accounts.has(i.ownerId) || !owner || owner.get('userId') !== i.ownerId || owner.get('deleting') ||
            !source || !source.get('url') || (source.get('id') || source.id) !== i.mediaId)
            return [];
        const version = (0, campaignSeats_1.sourceVersion)({ key: (0, mediaPricing_1.mediaKey)([i.avatarId, i.mediaType, i.documentId]), sellerId: i.ownerId,
            mediaUrl: (0, mediaPricing_1.identityUrl)(source.data()), sourceCreatedAt: source.createTime });
        if (version !== i.version)
            return [];
        if (!pictures.has(avatar.id))
            pictures.set(avatar.id, (0, campaignArtistIndex_1.artistPicture)(owner));
        return [i];
    });
    return Promise.all(current.map(async (i) => ({ ...i, picture: await pictures.get(i.avatarId) })));
}
async function listApplications(uid, after) {
    if (after && !(0, mediaPricing_1.validMediaId)(after))
        throw new https_1.HttpsError('invalid-argument', 'Ungültige Seite.');
    let q = (uid ? requests().where('uid', '==', uid) : requests().where('state', '==', 'open')).orderBy(admin.firestore.FieldPath.documentId()).limit(40);
    if (after)
        q = q.startAfter(after);
    const page = await q.get();
    const items = page.docs.map(d => {
        var _a, _b;
        return ({ ...d.get('item'), requestId: requestId(d), genre: d.get('genre'), state: d.get('state'),
            at: (_a = d.get('requestedAt')) === null || _a === void 0 ? void 0 : _a.toMillis(), campaignId: (_b = d.get('campaignId')) !== null && _b !== void 0 ? _b : null });
    });
    return { items: await currentSelections(items), next: page.size === 40 ? page.docs[39].id : null };
}
async function withdrawApplication(uid, id) {
    if (!(0, mediaPricing_1.validMediaId)(id) || !/^[a-f0-9]{64}(?:_[a-f0-9-]+)?$/.test(id))
        throw new https_1.HttpsError('invalid-argument', 'Ungültige Anfrage.');
    return requests().firestore.runTransaction(async (tx) => {
        const ref = requests().doc(id.split('_')[0]), row = await tx.get(ref);
        if (row.get('uid') !== uid || await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
            throw new https_1.HttpsError('permission-denied', 'Eigene Anfrage erforderlich.');
        if (requestId(row) !== id)
            throw new https_1.HttpsError('aborted', 'offer.changed');
        if (row.get('state') === 'withdrawn')
            return { ok: true };
        if (row.get('state') !== 'open')
            throw new https_1.HttpsError('failed-precondition', 'Zu dieser Anfrage liegt bereits eine Einladung vor.');
        tx.update(ref, { state: 'withdrawn', withdrawnAt: admin.firestore.FieldValue.serverTimestamp() });
        return { ok: true };
    });
}
async function participation(rows) {
    var _a;
    const owners = [...new Set(rows.map(i => i.ownerId))], byMedium = new Map();
    for (let offset = 0; offset < owners.length; offset += 30) {
        const group = owners.slice(offset, offset + 30);
        const page = await admin.firestore().collection('ownerCampaigns').where('confirmed', 'array-contains-any', group).select('page.title', 'start', 'end', 'items', 'confirmed', 'published', 'status', 'paid').get();
        for (const c of page.docs) {
            // Finalizing a paid booking takes the page offline. Its confirmed
            // lineup still belongs in the history of the exact media versions.
            if (c.get('status') === 'finished') {
                if (!c.get('published') && (!c.get('paid') || c.get('start') > Date.now()))
                    continue;
            }
            else if (c.get('published') !== true || !['published', 'funded', 'submitted'].includes(c.get('status')))
                continue;
            const lineup = c.get('items'), seen = new Set();
            for (const i of lineup) {
                if (!group.includes(i.ownerId) || !c.get('confirmed').includes(i.ownerId))
                    continue;
                const k = (0, mediaPricing_1.mediaKey)([i.ownerId, i.avatarId, i.mediaType, i.documentId, i.version]);
                if (seen.has(k))
                    continue;
                seen.add(k);
                const history = (_a = byMedium.get(k)) !== null && _a !== void 0 ? _a : [];
                history.push({ title: c.get('page').title, start: c.get('start'), end: c.get('end') });
                byMedium.set(k, history);
            }
        }
    }
    return rows.map(i => { var _a; return ({ ...i, history: ((_a = byMedium.get((0, mediaPricing_1.mediaKey)([i.ownerId, i.avatarId, i.mediaType, i.documentId, i.version || '']))) !== null && _a !== void 0 ? _a : []).sort((a, b) => b.start - a.start) }); });
}
//# sourceMappingURL=campaignApplications.js.map