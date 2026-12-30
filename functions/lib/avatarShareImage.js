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
exports.prepareAvatarShareImage = void 0;
exports.avatarShareImageVersion = avatarShareImageVersion;
exports.avatarShareImage = avatarShareImage;
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-functions/v2/firestore");
const sharp_1 = __importDefault(require("sharp"));
const avatarPublication_1 = require("./avatarPublication");
const mediaDeletion_1 = require("./mediaDeletion");
const mediaMaintenance_1 = require("./mediaMaintenance");
const mediaPricing_1 = require("./mediaPricing");
const publicAvatarDirectory_1 = require("./publicAvatarDirectory");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const profileStorageTier_1 = require("./profileStorageTier");
const edge = 600;
const maxBytes = 300000;
// Only the explicitly published profile picture, including the directory's
// first-photo fallback. Never fetch a client-supplied URL over HTTP.
function hero(avatar, data = avatar.data()) {
    var _a, _b;
    if (!(0, avatarPublication_1.isLiveAvatar)(avatar) || avatar.ref.parent.path !== 'avatars')
        return null;
    const url = (_a = (0, publicAvatarDirectory_1.projectPublicAvatar)(avatar.id, data)) === null || _a === void 0 ? void 0 : _a.avatarImageUrl;
    if (!url)
        return null;
    const owner = avatar.get('userId');
    const bucket = admin.storage().bucket();
    const path = (0, mediaDeletion_1.storageObjectPath)(url, bucket.name);
    if (!path || Buffer.byteLength(path) > 1024 || /[\r\n\\]/.test(path) ||
        path.split('/').some(part => !part || part === '.' || part === '..'))
        return null;
    const ownUpload = path.startsWith('users/' + owner + '/uploads/images/') && path.split('/').length === 5;
    const original = path.startsWith(avatar.ref.path + '/') &&
        /^avatar_[0-9]+\.jpe?g$/i.test(path.slice(avatar.ref.path.length + 1));
    if (!ownUpload && !original && !(0, mediaMaintenance_1.avatarImageObject)(url, bucket.name, avatar.id))
        return null;
    const key = (0, mediaPricing_1.mediaKey)(['share-jpeg-600-v1', bucket.name, avatar.id, owner, path, String((_b = avatar.get('publicationEpoch')) !== null && _b !== void 0 ? _b : '')]);
    return { bucket, path, owner, key, url };
}
function missing(error) {
    return Number(error === null || error === void 0 ? void 0 : error.code) === 404;
}
async function source(avatar) {
    var _a, _b;
    const photo = hero(avatar, await (0, profileStorageTier_1.profileForViewer)(avatar));
    if (!photo)
        return null;
    try {
        const [meta] = await photo.bucket.file(photo.path).getMetadata();
        const bytes = Number(meta.size);
        if (!meta.generation || !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > 50 * 1024 * 1024 ||
            (meta.contentEncoding && meta.contentEncoding !== 'identity') ||
            (meta.contentType && !/^(?:image\/(?:jpeg|jpg|webp|png|gif|avif|heif|heic|tiff)|application\/octet-stream)(?:;|$)/i.test(meta.contentType)) ||
            (((_a = meta.metadata) === null || _a === void 0 ? void 0 : _a.ownerUid) && meta.metadata.ownerUid !== photo.owner) ||
            (((_b = meta.metadata) === null || _b === void 0 ? void 0 : _b.storageOwner) && meta.metadata.storageOwner !== photo.owner))
            return null;
        const version = (0, mediaPricing_1.mediaKey)([photo.key, String(meta.generation)]);
        return { ...photo, version, generation: meta.generation };
    }
    catch (error) {
        if (missing(error))
            return null;
        throw error;
    }
}
async function allowed(tx, avatar, photo) {
    var _a;
    const latest = await tx.get(avatar.ref);
    return ((_a = hero(latest, await (0, profileStorageTier_1.profileForViewer)(latest, tx))) === null || _a === void 0 ? void 0 : _a.key) === photo.key &&
        (await (0, stripeAccountOwner_1.activeAccountOwners)(avatar.ref.firestore, [photo.owner], tx)).has(photo.owner);
}
async function avatarShareImageVersion(avatar) {
    const photo = await source(avatar);
    if (!photo)
        return null;
    const live = await avatar.ref.firestore.runTransaction(tx => allowed(tx, avatar, photo), { readOnly: true });
    return live ? photo.version : null;
}
async function render(photo) {
    let bytes;
    try {
        [bytes] = await photo.bucket.file(photo.path, { generation: photo.generation }).download();
    }
    catch (error) {
        if (missing(error))
            return null;
        throw error;
    }
    try {
        const image = (0, sharp_1.default)(bytes, { limitInputPixels: 80000000, failOn: 'error' });
        const { format } = await image.metadata();
        if (!format || !['jpeg', 'png', 'webp', 'gif', 'heif', 'avif', 'tiff'].includes(format))
            return null;
        // Apply EXIF orientation before cropping. Re-encoding without metadata
        // drops the original tags, including location, from the public JPEG.
        const rgb = await image.rotate().resize(edge, edge, { fit: 'cover', position: 'centre' })
            .flatten({ background: '#ffffff' }).toColourspace('srgb').raw().toBuffer();
        for (const quality of [86, 74, 58, 40]) {
            const jpeg = await (0, sharp_1.default)(rgb, { raw: { width: edge, height: edge, channels: 3 } })
                .jpeg({ quality, optimiseCoding: true }).toBuffer();
            if (jpeg.length <= maxBytes)
                return jpeg;
        }
    }
    catch (_a) {
        // Corrupt or unsupported uploads must never fall back to the original.
    }
    return null;
}
// The cache lives below the avatar, outside client-readable collections.
// One slot bounds storage across edits and the normal recursive delete owns it.
const slot = (avatar) => avatar.ref.collection('sharePreview').doc('hero');
const rendering = new Map();
async function avatarShareImage(avatar, version) {
    if (!/^[a-f0-9]{64}$/.test(version))
        return null;
    const photo = await source(avatar);
    if (!photo || photo.version !== version)
        return null;
    return loadImage(avatar, photo);
}
async function loadImage(avatar, photo) {
    var _a;
    const { version } = photo;
    const db = avatar.ref.firestore, cache = slot(avatar);
    const previous = await db.runTransaction(async (tx) => {
        if (!await allowed(tx, avatar, photo))
            return null;
        return tx.get(cache);
    }, { readOnly: true });
    if (!previous)
        return null;
    const saved = previous.get('jpeg');
    if (previous.get('version') === version && Buffer.isBuffer(saved) && saved.length <= maxBytes)
        return saved;
    let task = rendering.get(version);
    if (!task) {
        task = render(photo).finally(() => rendering.delete(version));
        rendering.set(version, task);
    }
    const jpeg = await task;
    if (((_a = (await source(avatar))) === null || _a === void 0 ? void 0 : _a.version) !== version)
        return null;
    return db.runTransaction(async (tx) => {
        var _a;
        if (!await allowed(tx, avatar, photo))
            return null;
        const now = await tx.get(cache);
        // A replacement may have finished while the previous source rendered.
        if (now.exists && (!previous.updateTime || !((_a = now.updateTime) === null || _a === void 0 ? void 0 : _a.isEqual(previous.updateTime)))) {
            return now.get('version') === version ? jpeg : null;
        }
        if (!jpeg) {
            if (now.exists)
                tx.delete(cache);
            return null;
        }
        tx.set(cache, { version, jpeg });
        return jpeg;
    });
}
exports.prepareAvatarShareImage = (0, firestore_1.onDocumentWritten)({
    document: 'avatars/{avatarId}', region: 'us-central1', memory: '512MiB', concurrency: 2, retry: true,
}, async (event) => {
    if (!event.data)
        return;
    const { before, after } = event.data;
    const old = hero(before), next = hero(after);
    if ((old === null || old === void 0 ? void 0 : old.key) === (next === null || next === void 0 ? void 0 : next.key) && (old === null || old === void 0 ? void 0 : old.url) === (next === null || next === void 0 ? void 0 : next.url))
        return;
    // Delayed triggers reconcile the current photo, never an old event payload.
    const latest = await after.ref.get();
    if (!after.exists && latest.exists)
        return;
    const photo = await source(latest);
    if (photo) {
        await loadImage(latest, photo);
        return;
    }
    await latest.ref.firestore.runTransaction(async (tx) => {
        var _a;
        const current = await tx.get(latest.ref);
        if (current.exists && (!latest.updateTime || !((_a = current.updateTime) === null || _a === void 0 ? void 0 : _a.isEqual(latest.updateTime))))
            return;
        const ref = slot(current);
        if ((await tx.get(ref)).exists)
            tx.delete(ref);
    });
});
//# sourceMappingURL=avatarShareImage.js.map