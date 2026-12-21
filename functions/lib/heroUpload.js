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
exports.finishHeroMp4 = void 0;
exports.claimHeroQuotaNotice = claimHeroQuotaNotice;
exports.convertHeroFile = convertHeroFile;
exports.finishPendingHero = finishPendingHero;
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const node_child_process_1 = require("node:child_process");
const node_crypto_1 = require("node:crypto");
const promises_1 = require("node:fs/promises");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const node_util_1 = require("node:util");
const ffmpeg_static_1 = __importDefault(require("ffmpeg-static"));
const mediaDeletion_1 = require("./mediaDeletion");
const mediaPricing_1 = require("./mediaPricing");
const ownerStorage_1 = require("./ownerStorage");
const run = (0, node_util_1.promisify)(node_child_process_1.execFile);
// The profile flag only selects the byte budget. Both paths accept 10s clips.
const byteLimit = (full) => full ? 50 * 1024 * 1024 - 1 : 50000000;
const maxMs = 10000;
const changed = () => new https_1.HttpsError('aborted', 'Hero upload changed.');
const invalid = () => new https_1.HttpsError('failed-precondition', 'Invalid Hero clip.', { reason: 'hero-format' });
const quotaError = (noticeId) => new https_1.HttpsError('resource-exhausted', 'Storage quota reached.', { noticeId });
// The cancelled job remains available to storage cleanup until TTL. Only its
// owner can consume this exact server-written outcome, even across tabs.
async function claimHeroQuotaNotice(db, uid, avatarId, id, noticeId) {
    const avatar = db.doc('avatars/' + avatarId);
    const job = avatar.collection('galleryUploads').doc(id);
    return db.runTransaction(async (tx) => {
        var _a;
        const [owner, pending, erasure] = await tx.getAll(avatar, job, db.doc('accountErasures/' + uid));
        if (erasure.exists || owner.get('userId') !== uid || owner.get('deleting') === true) {
            throw new https_1.HttpsError('permission-denied', 'Avatar owner required.');
        }
        const row = pending.data();
        if (!row || row.state !== 'cancelled' || row.ownerUid !== uid || row.avatarId !== avatarId || row.id !== id ||
            row.profile !== true || row.convertHero !== true || row.type !== 'video' ||
            owner.createTime.toMillis() > pending.createTime.toMillis() ||
            ((_a = row.heroOutput) === null || _a === void 0 ? void 0 : _a.error) !== 'resource-exhausted' || row.heroOutput.quotaPending !== true ||
            row.heroOutput.noticeId !== noticeId)
            return false;
        tx.update(job, { 'heroOutput.quotaPending': false });
        return true;
    });
}
// Only for the newly muxed FFmpeg output. Read movie time including edit lists
// and packet rounding, as in the profile clip editor.
function movieDuration(mp4) {
    const moov = mp4.readUInt32BE(0);
    const pos = moov + 16;
    if (mp4.toString('ascii', 4, 8) !== 'ftyp' || mp4.toString('ascii', moov + 4, moov + 8) !== 'moov' ||
        mp4.toString('ascii', moov + 12, pos) !== 'mvhd' || mp4.length < pos + 32 || mp4[pos] > 1)
        throw invalid();
    const scale = pos + (mp4[pos] ? 20 : 12);
    const ticks = mp4[pos] ? Number(mp4.readBigUInt64BE(scale + 4)) : mp4.readUInt32BE(scale + 4);
    const ms = Math.ceil(1000 * ticks / mp4.readUInt32BE(scale));
    if (!Number.isSafeInteger(ms) || ms < 1 || ms > maxMs)
        throw invalid();
    return ms;
}
async function convertHeroFile(source, output, full = false) {
    var _a;
    if (!ffmpeg_static_1.default)
        throw new Error('Missing media encoder');
    const maxBytes = byteLimit(full);
    const input = ['-nostdin', '-v', 'error', '-xerror', '-max_alloc', '67108864',
        '-protocol_whitelist', 'file', '-format_whitelist',
        'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegvideo,mpegts,asf,flv,ogg,h264,hevc',
        '-threads', '2', '-i', source, '-map', '0:V:0', '-map', '0:a:0?'];
    try {
        const { stdout } = await run(ffmpeg_static_1.default, [...input, '-t', '0.001', '-c', 'copy', '-f', 'framecrc', 'pipe:1'], { timeout: 15000, killSignal: 'SIGKILL' });
        // Keep camera H.264 / HEVC samples, orientation and AAC intact. Exclude
        // device metadata, attached artwork and additional auxiliary tracks.
        const video = (_a = /^#codec_id 0: (\w+)$/m.exec(stdout)) === null || _a === void 0 ? void 0 : _a[1];
        if (!video)
            throw invalid();
        const codec = ['h264', 'vp9', 'av1'].includes(video) ? ['-c:v', 'copy'] :
            video === 'hevc' ? ['-c:v', 'copy', '-tag:v', 'hvc1'] :
                ['-c:v', 'libx264', '-threads', '2', '-crf', '15', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-pix_fmt', 'yuv420p'];
        const audio = /^#codec_id 1: aac$/m.test(stdout) ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '192k'];
        await run(ffmpeg_static_1.default, [...input, '-map_metadata', '-1', '-map_chapters', '-1', ...codec, ...audio,
            '-movflags', '+faststart', '-t', '11', '-fs', String(maxBytes + 1), '-f', 'mp4', '-y', output], { timeout: 100000, killSignal: 'SIGKILL' });
    }
    catch (error) {
        if (typeof error.code === 'string' || error.killed)
            throw error;
        throw invalid();
    }
    if ((await (0, promises_1.stat)(output)).size > maxBytes)
        throw invalid();
    const bytes = await (0, promises_1.readFile)(output);
    return { bytes, durationMs: movieDuration(bytes) };
}
async function finishPendingHero(db, bucket, uid, avatarId, id) {
    var _a, _b;
    const avatar = db.doc('avatars/' + avatarId);
    const job = avatar.collection('galleryUploads').doc(id);
    const target = avatar.collection('videos').doc(id);
    const claim = (0, node_crypto_1.randomUUID)();
    async function check(tx) {
        var _a, _b;
        // Both beginGuide and publication operate on this canonical profile.
        const [owner, pending, medium, erasure] = await tx.getAll(avatar, job, target, db.doc('accountErasures/' + uid));
        if (erasure.exists || owner.get('userId') !== uid || owner.get('deleting') === true) {
            throw new https_1.HttpsError('permission-denied', 'Avatar owner required.');
        }
        const source = (0, mediaDeletion_1.uploadSource)(pending, bucket);
        if (!source || medium.exists || owner.createTime.toMillis() > pending.createTime.toMillis())
            throw changed();
        const { name, data } = source;
        if (data.ownerUid === uid && data.state === 'cancelled' && ((_a = data.heroOutput) === null || _a === void 0 ? void 0 : _a.quotaPending) === true &&
            data.heroOutput.error === 'resource-exhausted' && (0, mediaPricing_1.validMediaId)(data.heroOutput.noticeId)) {
            throw quotaError(data.heroOutput.noticeId);
        }
        if (data.ownerUid !== uid || data.rightsUid !== uid || data.rightsReceipt !== id || data.rightsMode !== 'free' ||
            !data.rightsAt || data.profile !== true || data.type !== 'video' || data.convertHero !== true ||
            !['pending', 'ready'].includes(data.state) || !name.endsWith('.mp4') ||
            !Number.isSafeInteger(data.byteLength) || data.byteLength < 1 ||
            data.byteLength > byteLimit(data.fullProfileVideo === true) ||
            ((_b = data.storagePermit) === null || _b === void 0 ? void 0 : _b.path) !== name || data.storagePermit.size !== data.byteLength || !data.storagePermit.token)
            throw changed();
        return source;
    }
    const { name, data } = await db.runTransaction(async (tx) => {
        var _a;
        const source = await check(tx);
        if (((_a = source.data.heroLease) === null || _a === void 0 ? void 0 : _a.until) > Date.now()) {
            throw new https_1.HttpsError('aborted', 'Hero conversion running.', { reason: 'hero-busy' });
        }
        tx.update(job, { heroLease: { claim, until: Date.now() + 190000 } });
        return source;
    });
    const file = bucket.file(name);
    const release = firestore_1.FieldValue.delete();
    let dir;
    let phase = 'metadata';
    try {
        let [meta] = await file.getMetadata();
        const tags = meta.metadata;
        if (!meta.generation || (tags === null || tags === void 0 ? void 0 : tags.mediaId) !== id || tags.ownerUid !== uid || tags.type !== 'video' ||
            tags.storageToken !== data.storagePermit.token)
            throw changed();
        let result = data.heroResult;
        if (!result || String(meta.generation) === result.sourceGeneration) {
            if (meta.md5Hash !== data.contentMd5 || Number(meta.size) !== data.byteLength || data.heroOutput)
                throw changed();
            const generation = String(meta.generation);
            dir = await (0, promises_1.mkdtemp)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'hero-upload-'));
            const input = (0, node_path_1.join)(dir, 'selected');
            phase = 'download';
            await bucket.file(name, { generation }).download({ destination: input });
            phase = 'convert';
            const { bytes, durationMs } = await convertHeroFile(input, (0, node_path_1.join)(dir, 'video.mp4'), data.fullProfileVideo === true);
            result = { sourceGeneration: generation, durationMs, byteLength: bytes.length,
                contentMd5: (0, node_crypto_1.createHash)('md5').update(bytes).digest('base64') };
            // Checkpoint before replacing the pending object. A lost response after
            // save can then be acknowledged without another encode or upload.
            phase = 'reserve';
            await db.runTransaction(async (tx) => {
                var _a;
                const current = await check(tx);
                if (((_a = current.data.heroLease) === null || _a === void 0 ? void 0 : _a.claim) !== claim)
                    throw changed();
                await (0, ownerStorage_1.reserveHeroReplacement)(tx, uid, name, bytes.length, data.storagePermit.token);
                tx.update(job, { heroResult: result });
            });
            phase = 'replace';
            await file.save(bytes, { resumable: false, validation: 'md5', preconditionOpts: { ifGenerationMatch: generation },
                metadata: { contentType: 'video/mp4', metadata: { ...tags, heroSourceMd5: data.contentMd5,
                        firebaseStorageDownloadTokens: (0, node_crypto_1.randomUUID)() } } });
            [meta] = await file.getMetadata();
        }
        if (!meta.generation || String(meta.generation) === result.sourceGeneration || meta.contentType !== 'video/mp4' ||
            ((_a = meta.metadata) === null || _a === void 0 ? void 0 : _a.heroSourceMd5) !== data.contentMd5 || meta.md5Hash !== result.contentMd5 ||
            Number(meta.size) !== result.byteLength)
            throw changed();
        phase = 'verify';
        const token = String(((_b = meta.metadata) === null || _b === void 0 ? void 0 : _b.firebaseStorageDownloadTokens) || '').split(',')[0];
        if (!token)
            throw changed();
        const host = process.env.STORAGE_EMULATOR_HOST || 'https://firebasestorage.googleapis.com';
        const url = host + '/v0/b/' + bucket.name + '/o/' + encodeURIComponent(name) + '?alt=media&token=' + encodeURIComponent(token);
        const durationMs = result.durationMs;
        // Older checkpoints can predate the limit in the profile editor.
        if (!Number.isSafeInteger(durationMs) || durationMs < 1 || durationMs > maxMs)
            throw invalid();
        await db.runTransaction(async (tx) => {
            var _a;
            const current = await check(tx);
            if (((_a = current.data.heroLease) === null || _a === void 0 ? void 0 : _a.claim) !== claim)
                throw changed();
            tx.update(job, { heroLease: release, heroOutput: { url, durationMs, generation: String(meta.generation) } });
        });
        return { durationMs, url };
    }
    catch (error) {
        const notice = await db.runTransaction(async (tx) => {
            var _a;
            const current = await tx.get(job);
            if (((_a = current.get('heroLease')) === null || _a === void 0 ? void 0 : _a.claim) !== claim)
                return;
            const reject = error instanceof https_1.HttpsError &&
                ['pending', 'ready'].includes(current.get('state')) &&
                (error.code === 'failed-precondition' || error.code === 'resource-exhausted');
            const quota = reject && error.code === 'resource-exhausted';
            tx.update(job, { heroLease: release, ...(reject ? { state: 'cancelled',
                    heroOutput: { error: error.code, ...(quota ? { quotaPending: true, noticeId: claim } : {}) },
                    expiresAt: admin.firestore.Timestamp.fromMillis(Date.now() + 10 * 86400000) } : {}) });
            return quota;
        });
        if (notice)
            throw quotaError(claim);
        if (error instanceof https_1.HttpsError)
            throw error;
        throw new https_1.HttpsError('internal', 'Hero conversion failed during ' + phase + '.');
    }
    finally {
        if (dir)
            await (0, promises_1.rm)(dir, { recursive: true, force: true });
    }
}
exports.finishHeroMp4 = (0, https_1.onCall)({ region: 'us-central1', memory: '2GiB', concurrency: 1, timeoutSeconds: 180 }, async ({ auth, data }) => {
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    if (!(0, mediaPricing_1.validMediaId)(data === null || data === void 0 ? void 0 : data.avatarId) || !(0, mediaPricing_1.validMediaId)(data === null || data === void 0 ? void 0 : data.documentId)) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid Hero upload.');
    }
    if (data.noticeId !== undefined) {
        if (!(0, mediaPricing_1.validMediaId)(data.noticeId))
            throw new https_1.HttpsError('invalid-argument', 'Invalid notice.');
        return { claimed: await claimHeroQuotaNotice(admin.firestore(), auth.uid, data.avatarId, data.documentId, data.noticeId) };
    }
    return finishPendingHero(admin.firestore(), admin.storage().bucket(), auth.uid, data.avatarId, data.documentId);
});
//# sourceMappingURL=heroUpload.js.map