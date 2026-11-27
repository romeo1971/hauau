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
exports.managedOriginal = void 0;
exports.purchasedMoment = purchasedMoment;
exports.sourcePath = sourcePath;
exports.creditSourcePath = creditSourcePath;
exports.stageCheckoutOriginal = stageCheckoutOriginal;
exports.creditSourceMetadata = creditSourceMetadata;
exports.releaseCheckoutFiles = releaseCheckoutFiles;
exports.invoicePreviewPath = invoicePreviewPath;
exports.copyPurchasedAsset = copyPurchasedAsset;
const admin = __importStar(require("firebase-admin"));
const v1_1 = require("firebase-functions/v1");
const crypto_1 = require("crypto");
const mediaDeletion_1 = require("./mediaDeletion");
function purchasedMoment(uid, id, asset, method) {
    var _a, _b, _c, _d;
    return {
        id, userId: uid, avatarId: asset.avatarId, type: asset.mediaType, mediaId: asset.mediaId,
        ...(asset.sourceCreatedAt && { sourceCreatedAt: asset.sourceCreatedAt }),
        documentId: (_a = asset.documentId) !== null && _a !== void 0 ? _a : asset.mediaId, originalUrl: asset.mediaUrl, storedUrl: asset.mediaUrl, originalFileName: asset.mediaName,
        sellerId: (_b = asset.sellerId) !== null && _b !== void 0 ? _b : null, copyPending: true, price: asset.price, currency: asset.currency, paymentMethod: method, tags: (_c = asset.tags) !== null && _c !== void 0 ? _c : [],
        thumbUrl: (_d = asset.thumbUrl) !== null && _d !== void 0 ? _d : null, acquiredAt: Date.now(), downloadCount: 0, maxDownloads: 5,
    };
}
function sourcePath(asset, value) {
    const path = (0, mediaDeletion_1.storageObjectPath)(value, admin.storage().bucket().name);
    if (!path)
        return null;
    const sellerUpload = asset.sellerId && path.startsWith(`users/${asset.sellerId}/uploads/`);
    return path.startsWith(`avatars/${asset.avatarId}/`) || sellerUpload ? path : null;
}
function creditSourcePath(asset) {
    const path = sourcePath(asset, asset.mediaUrl);
    if (!path && (0, mediaDeletion_1.storageObjectPath)(asset.mediaUrl, admin.storage().bucket().name) !== null) {
        throw new v1_1.https.HttpsError('failed-precondition', 'Media original outside seller storage');
    }
    return path;
}
const managedOriginal = (asset) => sourcePath(asset, asset.mediaUrl) != null;
exports.managedOriginal = managedOriginal;
async function copyOnce(source, destination, filename, sourceMetadata) {
    var _a;
    const bucket = admin.storage().bucket();
    const file = bucket.file(destination);
    if (!(await file.exists())[0]) {
        try {
            const meta = sourceMetadata !== null && sourceMetadata !== void 0 ? sourceMetadata : (await bucket.file(source).getMetadata())[0];
            // Simultaneous deliveries of the same staged generation must return the
            // same buyer link, including a retry while the first response is pending.
            const stagingToken = source.startsWith('protectedMediaCheckout/') && ((_a = meta.metadata) === null || _a === void 0 ? void 0 : _a.firebaseStorageDownloadTokens);
            const token = typeof stagingToken === 'string' && stagingToken
                ? (0, crypto_1.createHmac)('sha256', stagingToken).update(destination).digest('hex') : (0, crypto_1.randomUUID)();
            await bucket.file(source, { generation: meta.generation }).copy(file, {
                preconditionOpts: { ifGenerationMatch: 0 }, contentType: meta.contentType,
                contentDisposition: `attachment; filename="${filename}"`,
                metadata: { ...meta.metadata, firebaseStorageDownloadTokens: token },
            });
        }
        catch (error) {
            const code = Number(error.code);
            // Concurrent delivery may have created the destination and released
            // its staging copy between the existence check and the rewrite.
            if ((code !== 412 && code !== 404) || !(await file.exists())[0])
                throw error;
        }
    }
    return file;
}
const stagedPath = (orderKey, slot) => `protectedMediaCheckout/${orderKey}/${slot}`;
async function stageCheckoutOriginal(asset, orderKey, metadata) {
    const source = sourcePath(asset, asset.mediaUrl);
    if (!source)
        return false;
    await copyOnce(source, stagedPath(orderKey, 'original'), 'original', metadata);
    const thumb = asset.thumbUrl && sourcePath(asset, asset.thumbUrl);
    if (thumb)
        await copyOnce(thumb, stagedPath(orderKey, 'thumbnail'), 'thumbnail').catch(() => undefined);
    return true;
}
async function creditSourceMetadata(path, expectedGeneration) {
    try {
        const [metadata] = await admin.storage().bucket().file(path).getMetadata();
        if (metadata.generation && (!expectedGeneration || String(metadata.generation) === expectedGeneration))
            return metadata;
    }
    catch (error) {
        if (Number(error.code) !== 404)
            throw error;
    }
    throw new v1_1.https.HttpsError('failed-precondition', 'Media original changed or unavailable');
}
async function releaseCheckoutFiles(orderKey) {
    const bucket = admin.storage().bucket();
    await Promise.all(['original', 'thumbnail'].map(slot => bucket.file(stagedPath(orderKey, slot)).delete({ ignoreNotFound: true })));
}
function buyerCopyPath(uid, momentId, asset, filename, slot, stagedOrder) {
    const safeName = filename.replace(/[\x00-\x1f/"\\]/g, '_');
    const copyId = asset.sourceGeneration && stagedOrder ? `${momentId}_${stagedOrder}` : momentId;
    return `users/${uid}/moments/${asset.avatarId}/${copyId}_${slot}_${safeName}`;
}
function invoicePreviewPath(uid, momentId, asset, stagedOrder) {
    if (asset.thumbUrl && sourcePath(asset, asset.thumbUrl))
        return buyerCopyPath(uid, momentId, asset, 'thumbnail', 'thumbnail', stagedOrder);
    if (asset.mediaType === 'image' && sourcePath(asset, asset.mediaUrl))
        return buyerCopyPath(uid, momentId, asset, asset.mediaName, 'original', stagedOrder);
    return undefined;
}
async function copyPurchasedAsset(ref, uid, asset, stagedOrder) {
    async function copy(url, filename, slot) {
        var _a, _b;
        const path = sourcePath(asset, url);
        if (!path)
            return url;
        const safeName = filename.replace(/[\x00-\x1f/"\\]/g, '_');
        const source = stagedOrder ? stagedPath(stagedOrder, slot) : path;
        const destinationPath = buyerCopyPath(uid, ref.id, asset, filename, slot, stagedOrder);
        let file;
        try {
            file = await copyOnce(source, destinationPath, safeName);
        }
        catch (error) {
            // After successful delivery the staging copy is released. A later repair
            // may use the seller's object only if it is the exact purchased generation.
            if (!stagedOrder || slot !== 'original' || !asset.sourceGeneration ||
                Number(error.code) !== 404)
                throw error;
            file = await copyOnce(path, destinationPath, safeName, await creditSourceMetadata(path, asset.sourceGeneration));
        }
        const [destination] = await file.getMetadata();
        const token = String((_b = (_a = destination.metadata) === null || _a === void 0 ? void 0 : _a.firebaseStorageDownloadTokens) !== null && _b !== void 0 ? _b : '').split(',')[0];
        if (!token)
            throw new Error('Missing download token on purchased copy');
        const host = process.env.STORAGE_EMULATOR_HOST || 'https://firebasestorage.googleapis.com';
        return `${host}/v0/b/${file.bucket.name}/o/${encodeURIComponent(file.name)}?alt=media&token=${encodeURIComponent(token)}`;
    }
    const storedUrl = await copy(asset.mediaUrl, asset.mediaName, 'original');
    const thumbUrl = asset.thumbUrl ? await copy(asset.thumbUrl, 'thumbnail', 'thumbnail').catch(() => asset.thumbUrl) : null;
    // Leave the moment pending until CREDIT staging cleanup also succeeds.
    // A retry can resume from the already durable buyer copy after this point.
    if (stagedOrder && asset.sourceGeneration)
        await releaseCheckoutFiles(stagedOrder);
    await ref.update({ storedUrl, thumbUrl, copyPending: false });
    return storedUrl;
}
//# sourceMappingURL=mediaMoment.js.map