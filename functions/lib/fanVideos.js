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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.expireFanVideos = exports.fanVideoAction = void 0;
exports.fanVideoSettings = fanVideoSettings;
const admin = __importStar(require("firebase-admin"));
const campaignCatalog_1 = require("./campaignCatalog");
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const node_crypto_1 = require("node:crypto");
const node_child_process_1 = require("node:child_process");
const node_util_1 = require("node:util");
const promises_1 = require("node:fs/promises");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const ffmpeg_static_1 = __importDefault(require("ffmpeg-static"));
const mediaPricing_1 = require("./mediaPricing");
const circles_1 = require("./circles");
const avatarAccess_1 = require("./avatarAccess");
const trackDuration_1 = require("./trackDuration");
const db = () => admin.firestore();
const bucket = () => admin.storage().bucket();
const policy = () => db().doc('campaignSettings/fanVideos');
const del = firestore_1.FieldValue.delete;
const day = 86400000, chunkSize = 2 * 1024 * 1024;
const denied = () => new https_1.HttpsError('permission-denied', 'Fan video unavailable.');
const invalid = () => new https_1.HttpsError('invalid-argument', 'Invalid fan video.');
const inRange = (n, max) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && n <= max;
const run = (0, node_util_1.promisify)(node_child_process_1.execFile);
const settings = (doc) => { var _a, _b; return ({ seconds: (_a = doc.get('seconds')) !== null && _a !== void 0 ? _a : 7, days: (_b = doc.get('days')) !== null && _b !== void 0 ? _b : 14 }); };
async function fanVideoSettings(data, uid) {
    return db().runTransaction(async (tx) => {
        var _a, _b;
        const doc = await tx.get(policy()), old = settings(doc);
        if (data.action === 'setFanVideoSettings') {
            await (0, campaignCatalog_1.requirePrincipal)(tx, uid);
            if (!inRange(data.seconds, 600) || !inRange(data.days, 365) || old.seconds !== ((_a = data.previous) === null || _a === void 0 ? void 0 : _a.seconds) || old.days !== ((_b = data.previous) === null || _b === void 0 ? void 0 : _b.days))
                throw invalid();
            tx.set(doc.ref, { seconds: data.seconds, days: data.days });
            return { seconds: data.seconds, days: data.days };
        }
        return old;
    });
}
async function scope(tx, avatar, uid, data) {
    await (0, avatarAccess_1.assertCanParticipate)(tx, avatar, uid);
    if (data.circleId == null) {
        if (data.index != null || data.revision != null)
            throw invalid();
        return { feed: (0, mediaPricing_1.mediaKey)([avatar.get('userId'), 'avatar']), circleId: null, index: null, revision: null, version: null, title: null };
    }
    const post = await (0, circles_1.fanPostAccess)(tx, avatar, uid, data.circleId, data.index, data.revision);
    return { feed: (0, mediaPricing_1.mediaKey)([avatar.get('userId'), data.circleId, data.revision, String(data.index), post.version]),
        circleId: data.circleId, index: data.index, revision: data.revision, version: post.version, title: post.title };
}
function owner(avatar, row, uid) {
    return avatar.exists && !avatar.get('deleting') && avatar.get('userId') === uid && row.get('owner') === uid;
}
function summary(row, thumbnail) {
    var _a, _b;
    const r = row.data();
    return { id: row.id, state: r.state, name: r.name, duration: (_a = r.duration) !== null && _a !== void 0 ? _a : 0, title: r.title, circleId: r.circleId, index: r.index,
        ...(thumbnail && { thumb: (_b = r.thumb) !== null && _b !== void 0 ? _b : null }) };
}
async function browse(tx, avatar, uid, data) {
    var _a;
    const ref = avatar.ref.collection('fanVideos');
    let q;
    let change = {};
    if (data.action === 'review') {
        await (0, avatarAccess_1.assertCanParticipate)(tx, avatar, uid);
        if (!avatar.exists || avatar.get('userId') !== uid || avatar.get('deleting'))
            throw denied();
        q = ref.where('queue', '==', (0, mediaPricing_1.mediaKey)([uid, data.approved === true ? 'approved' : 'pending']));
    }
    else if (data.action === 'mine') {
        await (0, avatarAccess_1.assertCanParticipate)(tx, avatar, uid);
        q = ref.where('sender', '==', uid);
    }
    else {
        const target = await scope(tx, avatar, uid, data);
        const signal = await tx.get(avatar.ref.collection('fanFeeds').doc(target.feed));
        change = { feed: target.feed, sequence: (_a = signal.get('sequence')) !== null && _a !== void 0 ? _a : 0 };
        q = ref.where('publishedFeed', '==', target.feed);
    }
    q = q.orderBy(firestore_1.FieldPath.documentId());
    if (data.after != null) {
        if (!(0, mediaPricing_1.validMediaId)(data.after))
            throw invalid();
        q = q.startAfter(data.after);
    }
    const page = await tx.get(q.limit(25));
    return { ...change, items: page.docs.slice(0, 24).map(d => summary(d, data.action !== 'mine')), after: page.size > 24 ? page.docs[23].id : null };
}
const uploadPath = (ref) => 'fanUploads/' + ref.parent.parent.id + '/' + ref.id;
const videoPath = (ref) => 'fanMedia/' + ref.parent.parent.id + '/' + ref.id;
async function erase(ref) {
    await Promise.all([uploadPath(ref), videoPath(ref)].map(p => bucket().file(p).delete({ ignoreNotFound: true })));
    await ref.update({ expires: del() });
}
async function finish(ref, avatarRef, uid) {
    const row = await ref.get();
    if (row.get('sender') !== uid)
        throw denied();
    if (row.get('state') !== 'uploading') {
        if (['pending', 'approved'].includes(row.get('state'))) {
            await bucket().file(uploadPath(ref)).delete({ ignoreNotFound: true });
            return { state: row.get('state') };
        }
        throw denied();
    }
    const source = bucket().file(uploadPath(ref)), target = bucket().file(videoPath(ref));
    const [metadata] = await source.getMetadata();
    if (Number(metadata.size) !== row.get('size') + 16 || Number(metadata.size) >= 50 * 1024 * 1024 + 16)
        throw invalid();
    const dir = await (0, promises_1.mkdtemp)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'hauau-fan-'));
    const input = (0, node_path_1.join)(dir, 'input'), output = (0, node_path_1.join)(dir, 'clip.mp4'), cover = (0, node_path_1.join)(dir, 'cover.jpg');
    try {
        const [ciphertext] = await bucket().file(source.name, { generation: metadata.generation }).download();
        const decipher = (0, node_crypto_1.createDecipheriv)('aes-256-gcm', Buffer.from(row.get('key'), 'base64'), Buffer.from(row.get('iv'), 'base64'));
        decipher.setAuthTag(ciphertext.subarray(-16));
        await (0, promises_1.writeFile)(input, Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]));
        const duration = await (0, trackDuration_1.inspectTrackFile)(input, true, true);
        if (duration > settings(await policy().get()).seconds * 1000)
            throw new https_1.HttpsError('invalid-argument', 'Video too long.');
        if (!ffmpeg_static_1.default)
            throw new Error('Missing encoder');
        const args = ['-nostdin', '-v', 'error', '-xerror', '-max_alloc', '67108864', '-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,webm,avi,mpeg,mpegts,asf', '-threads', '2', '-i', input];
        await run(ffmpeg_static_1.default, [...args, '-map', '0:V:0', '-map', '0:a:0?', '-map_metadata', '-1', '-map_chapters', '-1', '-vf',
            "fps=30,scale='min(720,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '2', '-preset', 'veryfast',
            '-c:a', 'aac', '-movflags', 'faststart', output, '-map', '0:V:0', '-frames:v', '1', '-vf', 'scale=120:214:force_original_aspect_ratio=decrease', cover], { timeout: 170000, maxBuffer: 262144 });
        const thumb = (await (0, promises_1.readFile)(cover)).toString('base64'), length = (await (0, promises_1.stat)(output)).size;
        // Concurrent retries may perform the conversion, but only one may install the object.
        try {
            await bucket().upload(output, { destination: target.name, metadata: { contentType: 'video/mp4', cacheControl: 'private,no-store' },
                preconditionOpts: { ifGenerationMatch: 0 } });
        }
        catch (e) {
            if (Number(e.code) !== 412)
                throw e;
        }
        await db().runTransaction(async (tx) => {
            const [current, avatar, config] = await tx.getAll(ref, avatarRef, policy());
            await (0, avatarAccess_1.assertCanParticipate)(tx, avatar, uid);
            if (current.get('state') === 'pending' || current.get('state') === 'approved')
                return;
            if (current.get('state') !== 'uploading' || current.get('expires') <= Date.now() || current.get('owner') !== avatar.get('userId'))
                throw denied();
            await scope(tx, avatar, uid, current.data());
            const limits = settings(config);
            if (duration > limits.seconds * 1000)
                throw invalid();
            tx.update(ref, { state: 'pending', duration, thumb, length, key: del(), iv: del(), queue: (0, mediaPricing_1.mediaKey)([avatar.get('userId'), 'pending']), expires: Date.now() + day * limits.days });
            tx.set(ref.collection('access').doc('state'), { state: 'pending' });
        });
        await source.delete({ ignoreNotFound: true });
        return { state: 'pending' };
    }
    catch (error) {
        // Cleanup can win the race while the encoder is writing. Terminal rows
        // cannot be resubmitted under the same ID.
        const current = await ref.get();
        if (!current.exists || ['expired', 'removed', 'rejected'].includes(current.get('state'))) {
            await target.delete({ ignoreNotFound: true });
        }
        throw error;
    }
    finally {
        await (0, promises_1.rm)(dir, { recursive: true, force: true });
    }
}
exports.fanVideoAction = (0, https_1.onCall)({ region: 'us-central1', memory: '1GiB', concurrency: 1, timeoutSeconds: 300 }, async ({ data, auth }) => {
    var _a;
    const uid = auth === null || auth === void 0 ? void 0 : auth.uid;
    if (!uid || ((_a = auth.token.firebase) === null || _a === void 0 ? void 0 : _a.sign_in_provider) === 'anonymous')
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    if (!(0, mediaPricing_1.validMediaId)(data.avatarId))
        throw invalid();
    const avatar = db().doc('avatars/' + data.avatarId);
    if (data.action === 'limits')
        return settings(await policy().get());
    if (['review', 'mine', 'feed'].includes(data.action))
        return db().runTransaction(async (tx) => browse(tx, await tx.get(avatar), uid, data), { readOnly: true });
    if (!(0, mediaPricing_1.validMediaId)(data.id))
        throw invalid();
    const ref = avatar.collection('fanVideos').doc(data.id);
    if (data.action === 'finish')
        return finish(ref, avatar, uid);
    const result = await db().runTransaction(async (tx) => {
        var _a, _b;
        const [a, r] = await tx.getAll(avatar, ref);
        if (data.action === 'begin') {
            const target = await scope(tx, a, uid, data);
            if (!inRange(data.size, 50 * 1024 * 1024 - 1) || typeof data.key !== 'string' || Buffer.from(data.key, 'base64').length !== 32 ||
                typeof data.iv !== 'string' || Buffer.from(data.iv, 'base64').length !== 12)
                throw invalid();
            if (r.exists) {
                if (r.get('sender') !== uid || r.get('feed') !== target.feed || r.get('state') !== 'uploading' || r.get('key') !== data.key)
                    throw denied();
            }
            else
                tx.create(ref, { ...target, state: 'uploading', size: data.size, key: data.key, iv: data.iv, sender: uid,
                    name: typeof auth.token.name === 'string' ? auth.token.name : uid, owner: a.get('userId'), expires: Date.now() + day });
            return { path: uploadPath(ref) };
        }
        if (!r.exists)
            throw denied();
        const state = r.get('state');
        if (data.action === 'read') {
            if (!owner(a, r, uid)) {
                if (state !== 'approved' || r.get('owner') !== a.get('userId'))
                    throw denied();
                await scope(tx, a, uid, r.data());
            }
            if (!['pending', 'approved', 'held'].includes(state))
                throw denied();
            if (data.validateOnly === true)
                return { state };
            const offset = (_a = data.offset) !== null && _a !== void 0 ? _a : 0, length = r.get('length');
            if (!Number.isSafeInteger(offset) || offset < 0 || offset >= length)
                throw invalid();
            const [bytes] = await bucket().file(videoPath(ref)).download({ start: offset, end: Math.min(length, offset + chunkSize) - 1, validation: false });
            return { bytes: bytes.toString('base64'), length };
        }
        if (!owner(a, r, uid))
            throw denied();
        const approve = data.action === 'approve', remove = data.action === 'remove';
        if (!approve && !remove && data.action !== 'reject')
            throw invalid();
        const next = approve ? 'approved' : remove ? 'removed' : 'rejected';
        if (state === next)
            return { state: next };
        if (state !== (remove ? 'approved' : 'pending'))
            throw denied();
        if (r.get('circleId')) {
            const circle = avatar.collection('circles').doc(r.get('circleId')), c = await tx.get(circle);
            if (approve && (!c.get('active') || c.get('ownerId') !== uid || c.get('revision') !== r.get('revision') ||
                ((_b = c.get('posts')[r.get('index')]) === null || _b === void 0 ? void 0 : _b.version) !== r.get('version')))
                throw denied();
        }
        tx.update(ref, { state: next, queue: approve ? (0, mediaPricing_1.mediaKey)([uid, next]) : del(), publishedFeed: approve ? r.get('feed') : del(),
            expires: approve ? del() : Date.now(), ...(!approve && { thumb: del() }) });
        if (approve)
            tx.set(ref.collection('access').doc('state'), { state: next });
        else
            tx.delete(ref.collection('access').doc('state'));
        if (approve || remove)
            tx.set(avatar.collection('fanFeeds').doc(r.get('feed')), {
                owner: uid, circleId: r.get('circleId'), index: r.get('index'), revision: r.get('revision'), version: r.get('version'),
                sequence: firestore_1.FieldValue.increment(1), count: firestore_1.FieldValue.increment(approve ? 1 : -1)
            }, { merge: true });
        return { state: next };
    });
    if (result.state === 'removed' || result.state === 'rejected')
        await erase(ref);
    return result;
});
exports.expireFanVideos = (0, scheduler_1.onSchedule)({ schedule: 'every 60 minutes', region: 'us-central1' }, async () => {
    const page = await db().collectionGroup('fanVideos').where('expires', '<=', Date.now()).limit(100).get();
    for (const d of page.docs) {
        const cleanup = await db().runTransaction(async (tx) => {
            const row = await tx.get(d.ref);
            if (!row.get('expires') || row.get('expires') > Date.now() || row.get('state') === 'approved')
                return false;
            tx.update(row.ref, { state: ['pending', 'uploading'].includes(row.get('state')) ? 'expired' : row.get('state'), queue: del(), key: del(), iv: del(), thumb: del() });
            tx.delete(row.ref.collection('access').doc('state'));
            return true;
        });
        if (cleanup)
            await erase(d.ref);
    }
});
//# sourceMappingURL=fanVideos.js.map