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
exports.bundleReceipt = void 0;
exports.readAvatarBundle = readAvatarBundle;
exports.listAvatarBundles = listAvatarBundles;
const admin = __importStar(require("firebase-admin"));
const v1_1 = require("firebase-functions/v1");
const avatarPublication_1 = require("./avatarPublication");
const galleryStorageTier_1 = require("./galleryStorageTier");
const campaignSeats_1 = require("./campaignSeats");
const mediaMoment_1 = require("./mediaMoment");
const mediaPricing_1 = require("./mediaPricing");
const avatarBundleLimits_1 = require("./avatarBundleLimits");
const mediaTimeline_1 = require("./mediaTimeline");
const directChargeAccount_1 = require("./directChargeAccount");
const sellerDisclosure_1 = require("./sellerDisclosure");
const mediaBuyerAccess_1 = require("./mediaBuyerAccess");
const unavailable = () => new v1_1.https.HttpsError('failed-precondition', 'Dieses Bundle ist nicht mehr verfügbar.');
const bundleReceipt = (uid, avatar, id, revision) => admin.firestore().collection('users').doc(uid)
    .collection('purchased_bundles').doc((0, mediaPricing_1.mediaKey)([avatar, id, String(revision)]));
exports.bundleReceipt = bundleReceipt;
async function readAvatarBundle(tx, doc, knownAvatar, access = 'new') {
    const row = doc.data(), avatar = knownAvatar !== null && knownAvatar !== void 0 ? knownAvatar : await tx.get(doc.ref.parent.parent);
    if (!row || !Number.isSafeInteger(row.revision) || typeof row.title !== 'string' || !row.title.trim() ||
        !Array.isArray(row.items) || row.items.length < 2 || row.items.length > avatarBundleLimits_1.maxBundleFiles || !Number.isFinite(row.price) ||
        !(0, avatarPublication_1.isLiveAvatar)(avatar) || avatar.get('deleting') || avatar.get('userId') !== row.sellerId)
        throw unavailable();
    const price = (0, mediaPricing_1.mediaPrice)({ price: row.price, currency: row.currency, creditPriceEurCents: row.creditPriceEurCents });
    const refs = row.items.map(item => {
        if (!item || !(0, mediaPricing_1.validMediaId)(item.documentId) || !(0, mediaPricing_1.validMediaId)(item.mediaId) || !Object.prototype.hasOwnProperty.call(mediaPricing_1.mediaFolders, item.mediaType))
            throw unavailable();
        return avatar.ref.collection(mediaPricing_1.mediaFolders[item.mediaType]).doc(item.documentId);
    });
    const docs = knownAvatar ? await tx.getAll(...refs, { fieldMask: ['id', 'url', 'downloadRotation', 'originalFileName', 'durationMs', 'explicitContent',
            'storageTier', 'storageTierOwner', 'bundleOnlyIds', 'rightsMode', 'rightsReceipt', 'rightsUid', 'rightsAt', 'saleSuspended', 'storagePath', 'musicRights'] }) : await tx.getAll(...refs);
    if (access === 'new' && (await (0, galleryStorageTier_1.usableGalleryMedia)(docs, tx)).length !== docs.length)
        throw unavailable();
    const files = docs.map((file, index) => {
        const item = row.items[index];
        if (!file.exists || (file.get('id') || file.id) !== item.mediaId)
            throw unavailable();
        const offer = (0, mediaPricing_1.storedMediaOffer)(avatar, file, item.mediaType, price);
        if ((0, campaignSeats_1.sourceVersion)(offer) !== item.version || !(price.cents ? offer.saleRights : offer.releaseRights) || !(0, mediaMoment_1.creditSourcePath)(offer))
            throw unavailable();
        return offer;
    });
    if (new Set(files.map(o => o.key)).size !== files.length)
        throw unavailable();
    return { bundleId: doc.id, avatarId: avatar.id, title: row.title, revision: row.revision, price, files, sellerId: files[0].sellerId };
}
async function listAvatarBundles(data, uid) {
    if (!(0, mediaPricing_1.validMediaId)(data.avatarId) || (data.after != null && !(0, mediaPricing_1.validMediaId)(data.after)))
        throw unavailable();
    const db = admin.firestore(), ref = db.collection('avatars').doc(data.avatarId);
    return db.runTransaction(async (tx) => {
        const avatar = await tx.get(ref);
        if (!avatar.exists || !(0, avatarPublication_1.isLiveAvatar)(avatar) || avatar.get('deleting'))
            return { items: [], next: null };
        if (data.embed === true && await (0, avatarPublication_1.privateChatDeadline)(avatar, tx) <= Date.now())
            throw unavailable();
        let query = ref.collection('bundles').orderBy(admin.firestore.FieldPath.documentId()).limit(10);
        if (data.after)
            query = query.startAfter(data.after);
        const page = await tx.get(query);
        if (page.empty)
            return { items: [], next: null };
        const seller = (await tx.get(db.collection('users').doc(avatar.get('userId')))).data();
        const sellerDisclosure = (0, sellerDisclosure_1.publicSeller)(seller === null || seller === void 0 ? void 0 : seller.sellerDisclosure);
        const selected = [];
        let fileCount = 0;
        for (const doc of page.docs) {
            const members = doc.get('items');
            const count = Array.isArray(members) ? Math.min(avatarBundleLimits_1.maxBundleFiles, members.length) : 0;
            if (selected.length && fileCount + count > 40)
                break;
            selected.push(doc);
            fileCount += count;
        }
        const receipts = data.embed !== true && uid ? await tx.getAll(...selected.map(doc => (0, exports.bundleReceipt)(uid, ref.id, doc.id, doc.get('revision'))), { fieldMask: ['revision', 'avatarId', 'bundleId', 'order'] }) : [];
        const items = await Promise.all(selected.map(async (doc, index) => {
            if (receipts[index] && await (0, mediaBuyerAccess_1.ownsBundle)(tx, receipts[index]))
                return null;
            try {
                const bundle = await readAvatarBundle(tx, doc, avatar);
                const { bundleId, avatarId, title, revision, price, files } = bundle;
                if (!files.every(o => { var _a; return ((_a = o.musicRights) === null || _a === void 0 ? void 0 : _a.societyRegistered) === false; }) ||
                    !(await Promise.all(files.map(o => (0, mediaMusicLicense_1.permitsMusicSample)(o)))).every(Boolean))
                    return null;
                return { bundleId, avatarId, title, revision, sellerKey: (0, mediaPricing_1.mediaKey)(['storefront', bundle.sellerId]), ...(0, mediaPricing_1.releaseDetails)(doc.data()), explicitContent: files.some(o => o.explicitContent),
                    cents: price.cents, currency: price.currency, creditPriceEurCents: price.credits,
                    sellerReady: price.cents === 0 || !!sellerDisclosure && (0, mediaTimeline_1.sellerReadyForSales)(seller),
                    cardSellerReady: (0, mediaTimeline_1.sellerReadyForSales)(seller) && (0, directChargeAccount_1.isDirectChargeProfile)(seller) && (seller === null || seller === void 0 ? void 0 : seller.stripeConnectStatus) === 'active',
                    ...(price.cents > 0 && sellerDisclosure && { sellerDisclosure }),
                    items: files.map(o => ({ mediaId: o.mediaId, mediaType: o.mediaType, documentId: o.documentId, name: o.mediaName,
                        bundleOnly: o.bundleOnly === true, durationMs: o.durationMs, explicitContent: o.explicitContent === true })) };
            }
            catch (error) {
                if (error instanceof v1_1.https.HttpsError && ['invalid-argument', 'failed-precondition', 'not-found'].includes(error.code))
                    return null;
                throw error;
            }
        }));
        const hasMore = selected.length < page.size || page.size === 10;
        return { items: items.filter(i => i !== null), next: hasMore ? selected[selected.length - 1].id : null };
    }, { readOnly: true });
}
const mediaMusicLicense_1 = require("./mediaMusicLicense");
//# sourceMappingURL=avatarBundleOffers.js.map