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
exports.extractVideoFrameAtPosition = void 0;
exports.uploadVideoPoster = uploadVideoPoster;
exports.extractFrame = extractFrame;
const admin = __importStar(require("firebase-admin"));
const functions = __importStar(require("firebase-functions/v1"));
const cors_1 = __importDefault(require("cors"));
const ffmpeg_static_1 = __importDefault(require("ffmpeg-static"));
const node_child_process_1 = require("node:child_process");
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const node_util_1 = require("node:util");
const mediaDeletion_1 = require("./mediaDeletion");
const run = (0, node_util_1.promisify)(node_child_process_1.execFile);
const allowCors = (0, cors_1.default)({ origin: true, maxAge: 600 });
// Generated and selected frames both get a unique immutable object. Publish
// its URL only after the caller has rechecked the source in a transaction.
async function uploadVideoPoster(bucket, output, destination) {
    const downloadToken = (0, node_crypto_1.randomUUID)();
    const [file] = await bucket.upload(output, {
        destination,
        preconditionOpts: { ifGenerationMatch: 0 },
        metadata: {
            contentType: 'image/jpeg',
            cacheControl: 'private,max-age=31536000,immutable',
            metadata: { firebaseStorageDownloadTokens: downloadToken },
        },
    });
    const storageOrigin = process.env.FIREBASE_STORAGE_EMULATOR_HOST
        ? 'http://' + process.env.FIREBASE_STORAGE_EMULATOR_HOST : 'https://firebasestorage.googleapis.com';
    const download = new URL('/v0/b/' + bucket.name + '/o/' + encodeURIComponent(file.name), storageOrigin);
    download.searchParams.set('alt', 'media');
    download.searchParams.set('token', downloadToken);
    return { file, thumbUrl: download.toString() };
}
class PosterError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}
function validId(id) {
    return typeof id === 'string' && !!id && id !== '.' && id !== '..' && !id.includes('/');
}
function videoPath(raw, bucket, avatarId, uid) {
    var _a;
    const url = new URL(raw);
    let object = '';
    if (url.protocol === 'gs:' && url.host === bucket) {
        object = decodeURIComponent(url.pathname.slice(1));
    }
    else if (url.protocol === 'http:' && url.host === process.env.FIREBASE_STORAGE_EMULATOR_HOST &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
        // The local Storage SDK returns a loopback download URL after a trim.
        object = (_a = (0, mediaDeletion_1.storageObjectPath)(raw, bucket)) !== null && _a !== void 0 ? _a : '';
    }
    else if (url.protocol === 'https:') {
        const prefix = url.host === 'firebasestorage.googleapis.com' ? '/v0/b/' + bucket + '/o/' :
            url.host === 'storage.googleapis.com' ? '/' + bucket + '/' :
                url.host === bucket + '.storage.googleapis.com' ? '/' : null;
        if (prefix && url.pathname.startsWith(prefix))
            object = decodeURIComponent(url.pathname.slice(prefix.length));
    }
    if (!object.startsWith('avatars/' + avatarId + '/videos/') &&
        !object.startsWith('users/' + uid + '/uploads/videos/')) {
        throw new PosterError(422, 'Videoquelle ist nicht verfügbar.');
    }
    return object;
}
async function currentVideo(tx, avatarId, mediaId, uid, fromGallery) {
    const db = admin.firestore();
    const avatar = db.collection('avatars').doc(avatarId);
    const owner = await tx.get(avatar);
    const binding = owner.exists ? owner :
        await tx.get(db.collection('users').doc(uid).collection('avatars').doc(avatarId));
    if (binding.get('userId') !== uid || (!owner.exists && binding.get('id') !== avatarId)) {
        throw new PosterError(403, 'Kein Zugriff auf diesen Avatar.');
    }
    const video = await tx.get(avatar.collection('videos').doc(mediaId));
    if (!video.exists)
        throw new PosterError(404, 'Video nicht gefunden.');
    if (fromGallery) {
        const source = video.get('url');
        const bucket = admin.storage().bucket().name;
        const path = (0, mediaDeletion_1.storageObjectPath)(source, bucket);
        const videos = binding.get('videoUrls');
        const urls = [binding.get('training.heroVideoUrl'), ...(Array.isArray(videos) ? videos : [])];
        if (urls.some(url => typeof url === 'string' && (url === source || (path && (0, mediaDeletion_1.storageObjectPath)(url, bucket) === path)))) {
            throw new PosterError(409, 'Profilvideo im Profil bearbeiten.');
        }
    }
    return video;
}
async function extractFrame(input, output, seconds, localOnly = false) {
    var _a, _b;
    if (!ffmpeg_static_1.default)
        throw new Error('FFmpeg unavailable');
    const common = ['-nostdin', '-hide_banner', '-loglevel', 'error', ...(localOnly ? ['-protocol_whitelist', 'file,pipe',
            '-format_whitelist', 'mov,matroska,webm,avi,mpeg,mpegts,asf,flv'] : []), '-y'];
    await run(ffmpeg_static_1.default, [...common, '-ss', String(seconds), '-i', input, '-an', '-frames:v', '1', output]);
    if (!((_a = (await node_fs_1.promises.stat(output).catch(() => null))) === null || _a === void 0 ? void 0 : _a.size)) {
        // The slider may point beyond the last encoded frame, exactly at the file duration.
        await run(ffmpeg_static_1.default, [...common, '-sseof', '-1', '-i', input, '-an', '-update', '1', output]);
    }
    if (!((_b = (await node_fs_1.promises.stat(output).catch(() => null))) === null || _b === void 0 ? void 0 : _b.size))
        throw new PosterError(422, 'Videobild nicht lesbar.');
}
exports.extractVideoFrameAtPosition = functions
    .region('us-central1')
    .runWith({ timeoutSeconds: 180, memory: '2GB' })
    .https.onRequest((req, res) => allowCors(req, res, async () => {
    var _a, _b, _c, _d, _e;
    let work;
    let step = 'authorize';
    try {
        if (req.method !== 'POST')
            throw new PosterError(405, 'POST erforderlich.');
        const token = (_b = /^Bearer (\S+)$/.exec((_a = req.get('Authorization')) !== null && _a !== void 0 ? _a : '')) === null || _b === void 0 ? void 0 : _b[1];
        if (!token)
            throw new PosterError(401, 'Anmeldung erforderlich.');
        const user = await admin.auth().verifyIdToken(token, true).catch(() => {
            throw new PosterError(401, 'Anmeldung abgelaufen.');
        });
        const { avatarId, mediaId, videoUrl, timeInSeconds } = (_c = req.body) !== null && _c !== void 0 ? _c : {};
        const fromGallery = ((_d = req.body) === null || _d === void 0 ? void 0 : _d.fromGallery) === true;
        if (!validId(avatarId) || !validId(mediaId) || !Number.isFinite(timeInSeconds) || timeInSeconds < 0) {
            throw new PosterError(400, 'Ungültige Frame-Auswahl.');
        }
        const db = admin.firestore();
        const video = await db.runTransaction(tx => currentVideo(tx, avatarId, mediaId, user.uid, fromGallery));
        const source = video.get('url');
        if (typeof source !== 'string' || (videoUrl && videoUrl !== source)) {
            throw new PosterError(409, 'Video wurde inzwischen geändert.');
        }
        const bucket = admin.storage().bucket();
        // The upload trigger may publish its default while the user is choosing
        // a frame. Only this one transition can be superseded by the selection.
        const prior = 'previousPoster' in req.body ? req.body.previousPoster : video.get('thumbUrl');
        const matchesSelection = (value) => {
            if ((value !== null && value !== void 0 ? value : null) === (prior !== null && prior !== void 0 ? prior : null))
                return true;
            if (fromGallery || (prior && prior !== source) || typeof value !== 'string')
                return false;
            const path = (0, mediaDeletion_1.storageObjectPath)(value, bucket.name);
            const prefix = `avatars/${avatarId}/videos/thumbs/${mediaId}_`;
            return !!path && path.startsWith(prefix) &&
                /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.jpg$/.test(path.slice(prefix.length));
        };
        if (!matchesSelection(video.get('thumbUrl'))) {
            throw new PosterError(409, 'Video oder Vorschau wurde inzwischen geändert.');
        }
        const object = videoPath(source, bucket.name, avatarId, user.uid);
        work = await node_fs_1.promises.mkdtemp((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'hauau-frame-'));
        const input = (0, node_path_1.join)(work, 'source');
        const output = (0, node_path_1.join)(work, 'frame.jpg');
        step = 'download-video';
        await bucket.file(object).download({ destination: input });
        step = 'extract-frame';
        await extractFrame(input, output, timeInSeconds);
        const destination = `avatars/${avatarId}/videos/thumbs/${mediaId}_custom_${(0, node_crypto_1.randomUUID)()}.jpg`;
        step = 'upload-frame';
        const { file, thumbUrl } = await uploadVideoPoster(bucket, output, destination);
        step = 'publish-frame';
        await db.runTransaction(async (tx) => {
            var _a;
            const latest = await currentVideo(tx, avatarId, mediaId, user.uid, fromGallery);
            if (!((_a = video.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(latest.createTime)) || latest.get('url') !== source ||
                !matchesSelection(latest.get('thumbUrl'))) {
                throw new PosterError(409, 'Video oder Vorschau wurde inzwischen geändert.');
            }
            // Persist the slider with the exact source/poster pair. The browser
            // may reload before it receives the successful HTTP response.
            tx.update(latest.ref, {
                thumbUrl,
                ...(!fromGallery && {
                    posterPositionMs: Math.round(timeInSeconds * 1000),
                    posterRevision: (0, node_crypto_1.createHash)('sha256').update(JSON.stringify([source, thumbUrl])).digest('hex'),
                }),
            });
        }).catch(async (error) => {
            if (error instanceof PosterError)
                await file.delete({ ignoreNotFound: true }).catch(() => { });
            throw error;
        });
        res.json({ success: true, thumbUrl });
    }
    catch (error) {
        const status = error instanceof PosterError ? error.status : 500;
        if (status === 500)
            functions.logger.error('Video poster could not be saved', {
                step, code: (_e = error === null || error === void 0 ? void 0 : error.code) !== null && _e !== void 0 ? _e : 'internal',
            });
        res.status(status).json({ error: error instanceof PosterError ? error.message : 'Vorschaubild konnte nicht gespeichert werden.' });
    }
    finally {
        if (work)
            await node_fs_1.promises.rm(work, { recursive: true, force: true }).catch(() => { });
    }
}));
//# sourceMappingURL=videoPoster.js.map