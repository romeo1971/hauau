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
exports.manageMediaMusicRights = exports.verifyGalleryTrack = void 0;
const galleryStorageTier_1 = require("./galleryStorageTier");
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const mediaPricing_1 = require("./mediaPricing");
const musicRightsDeclaration_1 = require("./musicRightsDeclaration");
const mediaMoment_1 = require("./mediaMoment");
const mediaDeletion_1 = require("./mediaDeletion");
const trackDuration_1 = require("./trackDuration");
exports.verifyGalleryTrack = (0, https_1.onCall)({ region: 'us-central1', memory: '512MiB', concurrency: 2, timeoutSeconds: 120 }, async ({ auth, data }) => {
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    if (!(0, mediaPricing_1.validMediaId)(data === null || data === void 0 ? void 0 : data.avatarId) || !(0, mediaPricing_1.validMediaId)(data === null || data === void 0 ? void 0 : data.documentId) || typeof (data === null || data === void 0 ? void 0 : data.url) !== 'string') {
        throw new https_1.HttpsError('invalid-argument', 'Invalid upload.');
    }
    await (0, mediaDeletion_1.verifyPendingTrack)(admin.firestore(), admin.storage().bucket(), auth.uid, data.avatarId, data.documentId, data.url);
    return { verified: true };
});
exports.manageMediaMusicRights = (0, https_1.onCall)({ region: 'us-central1', memory: '512MiB', concurrency: 2, timeoutSeconds: 120 }, async ({ auth, data }) => {
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    const { avatarId, documentId, expectedUrl, action } = data !== null && data !== void 0 ? data : {};
    const mediaType = data === null || data === void 0 ? void 0 : data.mediaType;
    if (!(0, mediaPricing_1.validMediaId)(avatarId) || !(0, mediaPricing_1.validMediaId)(documentId) || typeof expectedUrl !== 'string' ||
        !expectedUrl || !Object.prototype.hasOwnProperty.call(mediaPricing_1.mediaFolders, mediaType) ||
        (action !== 'get' && action !== 'set'))
        throw new https_1.HttpsError('invalid-argument', 'Invalid media reference.');
    const db = admin.firestore();
    const avatar = db.doc('avatars/' + avatarId);
    const media = avatar.collection(mediaPricing_1.mediaFolders[mediaType]).doc(documentId);
    const receipts = db.collection('users').doc(auth.uid).collection('musicRightsDeclarations');
    const requested = action === 'set' ? (0, musicRightsDeclaration_1.musicClaim)(data.declaration, mediaType) : null;
    let inspected;
    return (0, mediaPricing_1.runMediaTransaction)(db, async (tx) => {
        var _a, _b, _c, _d, _e, _f;
        const [owner, snapshot] = await tx.getAll(avatar, media);
        if (!owner.exists || owner.get('userId') !== auth.uid || owner.get('deleting') === true) {
            throw new https_1.HttpsError('permission-denied', 'Only the current avatar owner can declare music rights.');
        }
        if (!snapshot.exists)
            throw new https_1.HttpsError('not-found', 'Media not found.');
        if (requested && !await (0, galleryStorageTier_1.galleryMediaUsable)(snapshot, tx))
            throw new https_1.HttpsError('failed-precondition', 'Premium media locked.');
        const raw = snapshot.data();
        if (expectedUrl !== raw.url)
            throw new https_1.HttpsError('aborted', 'The source file changed.');
        const key = (0, mediaPricing_1.mediaKey)([avatarId, mediaType, documentId]);
        const version = (0, mediaPricing_1.sourceVersion)({ key, sellerId: auth.uid, mediaUrl: (0, mediaPricing_1.identityUrl)(raw), sourceCreatedAt: snapshot.createTime });
        const path = raw.storagePath || (0, mediaPricing_1.identityUrl)(raw);
        const bucketName = admin.app().options.storageBucket;
        const managedPath = bucketName ? (0, mediaMoment_1.sourcePath)({ avatarId, sellerId: auth.uid }, raw.url) : null;
        if (bucketName && !managedPath && (0, mediaDeletion_1.storageObjectPath)(raw.url, bucketName) != null) {
            throw new https_1.HttpsError('failed-precondition', 'Original file outside this seller’s storage.');
        }
        let generation = null;
        let size = 0;
        if (managedPath) {
            try {
                const [metadata] = await admin.storage().bucket().file(managedPath).getMetadata();
                if (!metadata.generation)
                    throw new https_1.HttpsError('failed-precondition', 'Missing original version.');
                generation = String(metadata.generation);
                size = Number(metadata.size);
            }
            catch (error) {
                if (Number(error.code) === 404)
                    throw new https_1.HttpsError('not-found', 'Original file not found.');
                throw error;
            }
        }
        const existing = (0, musicRightsDeclaration_1.currentMusicRights)(raw.musicRights, auth.uid, version, mediaType, path);
        const current = existing && ((_a = existing.sourceGeneration) !== null && _a !== void 0 ? _a : null) === generation ? existing : null;
        const source = { sourceVersion: version, sourcePath: path, sourceGeneration: generation };
        if (!requested)
            return { ...source, declaration: current };
        // Older editors did not submit society names when editing the rest of the same declaration.
        const claim = { ...requested, ...(requested.kind === (current === null || current === void 0 ? void 0 : current.kind) && current.societies && data.declaration.societies === undefined && { societies: current.societies }),
            ...(requested.kind === (current === null || current === void 0 ? void 0 : current.kind) && current.societyRegistered !== undefined && requested.societyRegistered === undefined && { societyRegistered: current.societyRegistered }),
            ...(requested.kind === 'noMusic' && (current === null || current === void 0 ? void 0 : current.kind) === 'noMusic' && current.territories && data.declaration.territories === undefined && { territories: current.territories }) };
        if (data.sourceVersion !== version || data.sourcePath !== path || ((_b = data.sourceGeneration) !== null && _b !== void 0 ? _b : null) !== generation) {
            throw new https_1.HttpsError('aborted', 'The source file changed.');
        }
        if (claim.usage === 'musicTrack' || claim.usage === 'musicVideo') {
            if (((_c = claim.durationMs) !== null && _c !== void 0 ? _c : 0) > trackDuration_1.maxSingleMs)
                throw (0, trackDuration_1.trackTooLong)();
            if (!generation || !managedPath)
                throw new https_1.HttpsError('failed-precondition', 'Verified original required.');
            if ((inspected === null || inspected === void 0 ? void 0 : inspected.generation) !== generation || inspected.path !== managedPath) {
                await (0, trackDuration_1.inspectStoredTrack)(admin.storage().bucket(), managedPath, generation, size, claim.usage === 'musicVideo');
                inspected = { path: managedPath, generation };
            }
        }
        if (current && JSON.stringify((0, musicRightsDeclaration_1.musicClaim)(current, mediaType)) === JSON.stringify((0, musicRightsDeclaration_1.musicClaim)(claim, mediaType))) {
            return { ...source, declaration: current };
        }
        if (((_d = data.previousReceiptId) !== null && _d !== void 0 ? _d : null) !== ((_e = current === null || current === void 0 ? void 0 : current.receiptId) !== null && _e !== void 0 ? _e : null)) {
            throw new https_1.HttpsError('aborted', 'The declaration changed.');
        }
        const receipt = receipts.doc();
        const declaration = { ...claim, schema: musicRightsDeclaration_1.musicRightsSchema, uid: auth.uid, sourceVersion: version, receiptId: receipt.id,
            ...(generation && { sourceGeneration: generation }) };
        const entry = { ...declaration, sourcePath: path, at: admin.firestore.FieldValue.serverTimestamp() };
        tx.create(receipt, { ...entry, target: media.path, previousReceiptId: (_f = current === null || current === void 0 ? void 0 : current.receiptId) !== null && _f !== void 0 ? _f : null });
        tx.update(media, { musicRights: entry });
        return { ...source, declaration };
    });
});
//# sourceMappingURL=mediaMusicRights.js.map