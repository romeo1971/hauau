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
exports.missingPaidOriginal = exports.managedOriginal = void 0;
exports.purchasedMoment = purchasedMoment;
exports.sourcePath = sourcePath;
exports.creditSourcePath = creditSourcePath;
exports.stageCheckoutOriginal = stageCheckoutOriginal;
exports.creditSourceMetadata = creditSourceMetadata;
exports.releaseCheckoutFiles = releaseCheckoutFiles;
exports.invoicePreviewPath = invoicePreviewPath;
exports.recoverPurchasedCopy = recoverPurchasedCopy;
exports.reconcileHistoricalCopies = reconcileHistoricalCopies;
exports.recoverRetiredLink = recoverRetiredLink;
exports.copyPurchasedAsset = copyPurchasedAsset;
const admin = __importStar(require("firebase-admin"));
const v1_1 = require("firebase-functions/v1");
const crypto_1 = require("crypto");
const mediaMusicLicense_1 = require("./mediaMusicLicense");
const mediaDeletion_1 = require("./mediaDeletion");
const mediaPricing_1 = require("./mediaPricing");
const libraryDelivery_1 = require("./libraryDelivery");
function purchasedMoment(uid, id, asset, method) {
    var _a, _b, _c, _d;
    return {
        id, userId: uid, avatarId: asset.avatarId, type: asset.mediaType, mediaId: asset.mediaId,
        ...(asset.sourceCreatedAt && { sourceCreatedAt: asset.sourceCreatedAt }), ...(asset.explicitContent && { explicitContent: true }),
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
exports.missingPaidOriginal = 'Die Originaldatei fehlt. Der Verkäufer kann sie in der Mediengalerie des Avatars hochladen und danach zum Verkauf anbieten.';
async function copyOnce(source, destination, filename, sourceMetadata, licenseSchema, recoveryId) {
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
            const metadata = { ...meta.metadata };
            if (recoveryId)
                metadata.historicalRecovery = recoveryId;
            if ((0, mediaMusicLicense_1.isMusicLicenseSchema)(licenseSchema)) {
                delete metadata.firebaseStorageDownloadTokens;
                if (licenseSchema === 'gema-single-v1') {
                    metadata['TDM-Reservation'] = '1';
                    metadata['TDM-Policy'] = 'https://www.gema.de/de/w/text-and-data-mining-vorbehalt-ki';
                }
            }
            else
                metadata.firebaseStorageDownloadTokens = token;
            await bucket.file(source, { generation: meta.generation }).copy(file, {
                preconditionOpts: { ifGenerationMatch: 0 }, contentType: meta.contentType,
                contentDisposition: `attachment; filename="${filename}"`,
                metadata,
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
    var _a, _b, _c;
    const source = sourcePath(asset, asset.mediaUrl);
    if (!source)
        return false;
    const expected = (_a = asset.musicRights) === null || _a === void 0 ? void 0 : _a.sourceGeneration;
    if (expected) {
        metadata = metadata !== null && metadata !== void 0 ? metadata : await creditSourceMetadata(source, expected);
        if (String(metadata.generation) !== expected)
            throw new v1_1.https.HttpsError('failed-precondition', 'Originaldatei seit der Rechteerklärung geändert.');
    }
    else if (!asset.musicRights && asset.mediaType === 'image') {
        metadata = metadata !== null && metadata !== void 0 ? metadata : await creditSourceMetadata(source);
        const { isVerifiedStillImage } = await Promise.resolve().then(() => __importStar(require('./verifiedStillImage')));
        const image = { ...asset, mediaType: 'image', sellerId: (_b = asset.sellerId) !== null && _b !== void 0 ? _b : '', musicRights: undefined };
        if (!await isVerifiedStillImage(image, String(metadata.generation)))
            throw new v1_1.https.HttpsError('failed-precondition', 'Rechte dieser Bilddatei müssen bestätigt werden.');
    }
    await copyOnce(source, stagedPath(orderKey, 'original'), 'original', metadata, (_c = asset.musicLicense) === null || _c === void 0 ? void 0 : _c.schema);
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
// A damaged buyer file is never overwritten or accepted as purchase proof.
// The copied GCS generation is pinned, and retries use the same protected path.
async function recoverPurchasedCopy(source, target, original, name, recoveryId) {
    var _a;
    const file = await copyOnce(source, target, name.replace(/[\x00-\x1f/"\\]/g, '_'), original, undefined, recoveryId);
    const [meta] = await file.getMetadata();
    if (!meta.generation || recoveryId && ((_a = meta.metadata) === null || _a === void 0 ? void 0 : _a.historicalRecovery) !== recoveryId ||
        !original.crc32c || original.crc32c !== meta.crc32c ||
        Number(original.size) !== Number(meta.size) || original.md5Hash && original.md5Hash !== meta.md5Hash) {
        throw Error('Recovered buyer copy differs from original');
    }
    return { meta, url: buyerDownloadUrl(file.bucket.name, file.name, meta) };
}
function buyerDownloadUrl(bucket, path, meta) {
    var _a, _b;
    const token = String((_b = (_a = meta.metadata) === null || _a === void 0 ? void 0 : _a.firebaseStorageDownloadTokens) !== null && _b !== void 0 ? _b : '').split(',')[0];
    if (!token)
        throw new Error('Missing download token on purchased copy');
    const host = process.env.STORAGE_EMULATOR_HOST || 'https://firebasestorage.googleapis.com';
    return `${host}/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media&token=${encodeURIComponent(token)}`;
}
// The receipt and the deletion of its recovery marker commit together.
// Claim a failed attempt before cleanup, including an uncertain commit reply.
async function discardHistoricalCopy(job, expired = false) {
    var _a;
    const data = await job.firestore.runTransaction(async (tx) => {
        const pending = await tx.get(job);
        if (!pending.exists)
            return;
        if (!pending.get('cancelled'))
            tx.update(job, { cancelled: true });
        return pending.data();
    });
    if (!data)
        return;
    const { uid, avatarId } = data;
    if (!(0, mediaPricing_1.validMediaId)(uid) || !(0, mediaPricing_1.validMediaId)(avatarId))
        throw Error('Invalid historical recovery');
    const target = 'users/' + uid + '/moments/' + avatarId + '/verified/recovery-' + job.id;
    const bucket = admin.storage().bucket();
    try {
        const [meta] = await bucket.file(target).getMetadata();
        if (((_a = meta.metadata) === null || _a === void 0 ? void 0 : _a.historicalRecovery) !== job.id || !meta.generation ||
            meta.crc32c !== data.crc32c || Number(meta.size) !== data.size ||
            data.md5Hash && meta.md5Hash !== data.md5Hash) {
            throw Error('Historical recovery copy changed');
        }
        await bucket.file(target, { generation: meta.generation }).delete({ ignoreNotFound: true });
    }
    catch (error) {
        if (Number(error.code) !== 404)
            throw error;
        // A copy whose response timed out could still arrive after the first read.
        if (!expired)
            return;
    }
    await job.delete();
}
async function reconcileHistoricalCopies(now) {
    const due = admin.firestore().collection('pendingHistoricalCopies')
        .where('until', '<=', now).orderBy('until').limit(25);
    let page = await due.get();
    let failures = 0;
    while (!page.empty) {
        for (const row of page.docs) {
            try {
                await discardHistoricalCopy(row.ref, true);
            }
            catch (_a) {
                failures++;
            }
        }
        if (page.size < 25)
            break;
        page = await due.startAfter(page.docs[page.size - 1]).get();
    }
    if (failures)
        throw Error(`Historical recovery cleanup pending: ${failures}`);
}
// Some older server receipts predate automatic buyer copies. After a token
// rotation, deliver the verified purchased bytes, never the new seller token.
async function recoverRetiredLink(receipt, requested) {
    var _a, _b, _c, _d, _e, _f;
    const row = receipt.data(), buyer = receipt.ref.parent.parent;
    if (!row || !buyer || buyer.parent.path !== 'users' || receipt.ref.parent.id !== 'purchased_media' ||
        !(0, mediaPricing_1.validMediaId)(row.avatarId) || row.cartOrder || row.deliveryEvidenceVersion === 1 ||
        !requested || requested !== (((_a = row.delivery) === null || _a === void 0 ? void 0 : _a.mediaUrl) || row.mediaUrl || row.originalUrl))
        return;
    const sellerId = (_c = (_b = row.delivery) === null || _b === void 0 ? void 0 : _b.sellerId) !== null && _c !== void 0 ? _c : row.sellerId;
    const path = sourcePath({ avatarId: row.avatarId, sellerId: (0, mediaPricing_1.validMediaId)(sellerId) ? sellerId : undefined }, requested);
    if (!path)
        return;
    const token = new URL(requested).searchParams.get('token');
    if (!token)
        return;
    const [meta] = await admin.storage().bucket().file(path).getMetadata();
    if (String(((_d = meta.metadata) === null || _d === void 0 ? void 0 : _d.firebaseStorageDownloadTokens) || '').split(',').includes(token))
        return;
    const generation = (_e = row.restoredSourceGeneration) !== null && _e !== void 0 ? _e : (_f = row.delivery) === null || _f === void 0 ? void 0 : _f.sourceGeneration;
    if (!meta.generation || !meta.crc32c || (generation ? String(meta.generation) !== String(generation)
        : !(Date.parse(meta.timeCreated || '') <= receipt.createTime.toMillis()))) {
        throw new v1_1.https.HttpsError('failed-precondition', 'Purchased source changed');
    }
    // Keep the seller-erasure repair path separate. A failed interactive
    // recovery must never remove a purchase that another process protected.
    const db = receipt.ref.firestore, erasing = db.doc('accountErasures/' + buyer.id);
    const job = db.collection('pendingHistoricalCopies').doc();
    const target = 'users/' + buyer.id + '/moments/' + row.avatarId + '/verified/recovery-' + job.id;
    await db.runTransaction(async (tx) => {
        var _a;
        const [active, erasure] = await tx.getAll(receipt.ref, erasing);
        if (erasure.exists || !active.exists)
            throw new v1_1.https.HttpsError('permission-denied', 'Account unavailable');
        if (!((_a = active.updateTime) === null || _a === void 0 ? void 0 : _a.isEqual(receipt.updateTime)))
            throw new v1_1.https.HttpsError('aborted', 'Purchase changed');
        tx.create(job, { uid: buyer.id, avatarId: row.avatarId, until: Date.now() + 20 * 60000,
            size: Number(meta.size), crc32c: meta.crc32c, ...(meta.md5Hash && { md5Hash: meta.md5Hash }) });
    });
    try {
        const { url } = await recoverPurchasedCopy(path, target, meta, String(row.mediaName || receipt.id), job.id);
        await db.runTransaction(async (tx) => {
            var _a;
            const [active, erasure, pending] = await tx.getAll(receipt.ref, erasing, job);
            if (erasure.exists || !active.exists)
                throw new v1_1.https.HttpsError('permission-denied', 'Account unavailable');
            if (!pending.exists || pending.get('cancelled') || !((_a = active.updateTime) === null || _a === void 0 ? void 0 : _a.isEqual(receipt.updateTime))) {
                throw new v1_1.https.HttpsError('aborted', 'Purchase changed');
            }
            tx.update(receipt.ref, { storedUrl: url });
            tx.delete(job);
        });
        return url;
    }
    catch (error) {
        await discardHistoricalCopy(job);
        throw error;
    }
}
async function copyPurchasedAsset(ref, uid, asset, stagedOrder, verifiedOriginal) {
    let downloadPage;
    async function copy(url, filename, slot) {
        const path = sourcePath(asset, url);
        if (!path)
            return url;
        const safeName = filename.replace(/[\x00-\x1f/"\\]/g, '_');
        const source = stagedOrder ? stagedPath(stagedOrder, slot) : path;
        const destinationPath = buyerCopyPath(uid, ref.id, asset, filename, slot, stagedOrder);
        let file;
        try {
            file = await copyOnce(source, destinationPath, safeName, slot === 'original' && !stagedOrder ? verifiedOriginal : undefined);
        }
        catch (error) {
            // After successful delivery the staging copy is released. A later repair
            // may use the seller's object only if it is the exact purchased generation.
            if (!stagedOrder || slot !== 'original' || Number(error.code) !== 404)
                throw error;
            const current = await creditSourceMetadata(path, asset.sourceGeneration);
            if (!asset.sourceGeneration) {
                const saved = await (0, libraryDelivery_1.savedLibraryOriginal)(uid, ref.id);
                if (!(saved === null || saved === void 0 ? void 0 : saved.md5Hash) || saved.md5Hash !== current.md5Hash || saved.size !== Number(current.size))
                    throw error;
            }
            file = await copyOnce(path, destinationPath, safeName, current);
        }
        const [destination] = await file.getMetadata();
        if (slot === 'original' && verifiedOriginal &&
            (!verifiedOriginal.crc32c || verifiedOriginal.crc32c !== destination.crc32c ||
                Number(verifiedOriginal.size) !== Number(destination.size) ||
                verifiedOriginal.md5Hash && verifiedOriginal.md5Hash !== destination.md5Hash)) {
            throw Error('Historical original and buyer copy differ');
        }
        if (slot === 'original' && stagedOrder && (asset.price > 0 || asset.paymentMethod === 'ghost')) {
            const original = await file.bucket.file(source).getMetadata().then(([m]) => m).catch(async (error) => {
                if (Number(error.code) !== 404)
                    throw error;
                const saved = await (0, libraryDelivery_1.savedLibraryOriginal)(uid, ref.id);
                if ((saved === null || saved === void 0 ? void 0 : saved.basis) === 'checkout_original' && saved.path === file.name)
                    return saved;
                if (!asset.sourceGeneration)
                    throw error;
                return creditSourceMetadata(path, asset.sourceGeneration);
            });
            if (!original.md5Hash || original.md5Hash !== destination.md5Hash || Number(original.size) !== Number(destination.size))
                throw Error('Kaufkopie weicht vom bestätigten Original ab.');
            downloadPage = (0, libraryDelivery_1.libraryPage)(await (0, libraryDelivery_1.registerLibraryOriginal)(uid, ref.id, file.name, destination, filename, 'checkout_original', 0, 5, undefined, stagedOrder));
        }
        return buyerDownloadUrl(file.bucket.name, file.name, destination);
    }
    const storedUrl = await copy(asset.mediaUrl, asset.mediaName, 'original');
    const thumbUrl = asset.thumbUrl ? await copy(asset.thumbUrl, 'thumbnail', 'thumbnail').catch(() => asset.thumbUrl) : null;
    // Leave the moment pending until CREDIT staging cleanup also succeeds.
    // A retry can resume from the already durable buyer copy after this point.
    if (stagedOrder && asset.sourceGeneration)
        await releaseCheckoutFiles(stagedOrder);
    // Storage finalization removes late copies under the erased buyer's prefix.
    // Never publish the token back into a retained purchase receipt.
    await ref.firestore.runTransaction(async (tx) => {
        if ((await tx.get(ref.firestore.doc('accountErasures/' + uid))).get('erasePersonalData') === true) {
            throw new v1_1.https.HttpsError('permission-denied', 'Account unavailable');
        }
        tx.update(ref, { storedUrl, thumbUrl, copyPending: false, ...(downloadPage && { downloadPage }) });
    });
    return storedUrl;
}
//# sourceMappingURL=mediaMoment.js.map