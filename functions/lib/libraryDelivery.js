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
exports.libraryRef = void 0;
exports.libraryPage = libraryPage;
exports.savedLibraryOriginal = savedLibraryOriginal;
exports.registerLibraryOriginal = registerLibraryOriginal;
exports.preserveHistoricalCopies = preserveHistoricalCopies;
exports.libraryClaim = libraryClaim;
exports.resolveLibraryFile = resolveLibraryFile;
const admin = __importStar(require("firebase-admin"));
const mediaDeletion_1 = require("./mediaDeletion");
const mediaPricing_1 = require("./mediaPricing");
const collection = 'mediaLibraryDeliveries';
const libraryRef = (uid, moment) => admin.firestore().collection(collection)
    .doc((0, mediaPricing_1.mediaKey)(['library-original', uid, moment]));
exports.libraryRef = libraryRef;
function libraryPage(id) { return '/promotion.html?order=' + id + '&file=0'; }
async function savedLibraryOriginal(uid, moment) { return (await (0, exports.libraryRef)(uid, moment).get()).data(); }
async function registerLibraryOriginal(uid, momentId, path, meta, name, basis, priorCount = 0, maxDownloads = 5, receiptId) {
    if (!meta.generation || !meta.crc32c || !Number.isSafeInteger(Number(meta.size)))
        throw Error('Unvollständige Dateiinformationen.');
    const ref = (0, exports.libraryRef)(uid, momentId);
    await ref.firestore.runTransaction(async (tx) => {
        var _a;
        const saved = await tx.get(ref);
        if (saved.exists) {
            if (saved.get('uid') !== uid || saved.get('path') !== path || saved.get('crc32c') !== meta.crc32c || saved.get('size') !== Number(meta.size) ||
                saved.get('md5Hash') && saved.get('md5Hash') !== meta.md5Hash)
                throw Error('Gesicherte Originaldatei hat sich geändert.');
            // A byte-identical repair of the buyer's copy can create a new GCS generation.
            if (saved.get('generation') !== String(meta.generation))
                tx.update(ref, { generation: String(meta.generation) });
            return;
        }
        if (basis === 'historical_copy' && !path.startsWith('users/' + uid + '/moments/')) {
            if (!receiptId)
                throw Error('Missing historical receipt');
            const receipt = await tx.get(ref.firestore.doc('users/' + uid + '/purchased_media/' + receiptId));
            const avatarId = receipt.get('avatarId');
            if (!(0, mediaPricing_1.validMediaId)(avatarId))
                throw Error('Invalid historical avatar');
            const avatar = await tx.get(ref.firestore.doc('avatars/' + avatarId));
            if (!avatar.exists || avatar.get('deleting') || avatar.get('deletionReceipt') ||
                String((_a = receipt.get('restoredSourceGeneration')) !== null && _a !== void 0 ? _a : receipt.get('delivery.sourceGeneration')) !== String(meta.generation) ||
                (0, mediaDeletion_1.storageObjectPath)(receipt.get('delivery.mediaUrl'), admin.storage().bucket().name) !== path) {
                throw Error('Historical original unavailable');
            }
        }
        tx.create(ref, { uid, momentId, path, generation: String(meta.generation), size: Number(meta.size), crc32c: meta.crc32c, ...(meta.md5Hash && { md5Hash: meta.md5Hash }), name,
            basis, priorCount, maxDownloads, ...(receiptId && { receiptId }) });
    });
    return ref.id;
}
// Resolve every historical Moment associated with this receipt, including
// legacy IDs which differ from both the checkout session and the receipt ID.
async function preserveHistoricalCopies(uid, receiptId, avatarId, original, generation, copy) {
    if (!copy.startsWith('users/' + uid + '/moments/' + avatarId + '/'))
        throw Error('Invalid buyer copy');
    const db = admin.firestore();
    const records = await db.collection(collection).where('uid', '==', uid)
        .where('receiptId', '==', receiptId).get();
    const matches = records.docs.filter(row => row.get('uid') === uid &&
        row.get('basis') === 'historical_copy' && row.get('path') === original);
    if (!matches.length)
        return;
    const [meta] = await admin.storage().bucket().file(copy).getMetadata();
    if (!meta.generation || !meta.crc32c || !generation)
        throw Error('Missing historical file evidence');
    await db.runTransaction(async (tx) => {
        const current = await tx.getAll(...matches.map(row => row.ref));
        for (const row of current) {
            if (row.get('uid') !== uid || row.get('receiptId') !== receiptId ||
                row.get('basis') !== 'historical_copy' || !(0, mediaPricing_1.validMediaId)(row.get('momentId')) ||
                row.id !== (0, exports.libraryRef)(uid, row.get('momentId')).id || row.get('size') !== Number(meta.size) ||
                row.get('crc32c') !== meta.crc32c || row.get('md5Hash') && row.get('md5Hash') !== meta.md5Hash) {
                throw Error('Historical buyer copy mismatch');
            }
            if (row.get('path') === copy && row.get('generation') === String(meta.generation))
                continue;
            if (row.get('path') !== original || row.get('generation') !== String(generation)) {
                throw Error('Historical source changed');
            }
            tx.update(row.ref, { path: copy, generation: String(meta.generation) });
        }
    });
}
async function libraryClaim(uid, id) {
    const row = await admin.firestore().collection(collection).doc(id).get();
    return row.get('uid') === uid ? { order: id, items: [{ index: 0, name: row.get('name'), ...(row.get('musicLicense.schema') === 'gema-single-v1' && { musicTdmReserved: true }) }] } : null;
}
async function resolveLibraryFile(uid, data) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o;
    if (!(0, mediaPricing_1.validMediaId)(data.id) || !['moments', 'purchased_media'].includes(String(data.collection)))
        return null;
    const buyer = admin.firestore().collection('users').doc(uid), receipts = buyer.collection('purchased_media');
    let receipt = await receipts.doc(data.id).get();
    if (data.collection === 'moments' && (!receipt.exists || receipt.get('momentId') && receipt.get('momentId') !== data.id)) {
        const matching = await receipts.where('momentId', '==', data.id).limit(2).get();
        if (matching.size === 1)
            receipt = matching.docs[0];
        else {
            if (!matching.empty)
                return null;
            const m = (await buyer.collection('moments').doc(data.id).get()).data();
            const id = (_a = m === null || m === void 0 ? void 0 : m.receiptId) !== null && _a !== void 0 ? _a : m === null || m === void 0 ? void 0 : m.mediaId;
            if (!m || !(0, mediaPricing_1.validMediaId)(id))
                return null;
            receipt = await receipts.doc(id).get();
            const original = receipt.get('mediaUrl') || receipt.get('originalUrl');
            if (!receipt.exists || receipt.get('momentId') || receipt.get('avatarId') !== m.avatarId ||
                ((_b = receipt.get('type')) !== null && _b !== void 0 ? _b : 'image') !== ((_c = m.type) !== null && _c !== void 0 ? _c : 'image') || !original || original !== m.originalUrl ||
                (receipt.get('documentId') && m.documentId && receipt.get('documentId') !== m.documentId))
                return null;
        }
    }
    if (!receipt.exists)
        return null;
    const r = receipt.data(), momentId = (_d = r.momentId) !== null && _d !== void 0 ? _d : (data.collection === 'moments' ? data.id : (_e = r.stripeSessionId) !== null && _e !== void 0 ? _e : receipt.id);
    if (!(0, mediaPricing_1.validMediaId)(momentId))
        return null;
    const existing = await (0, exports.libraryRef)(uid, momentId).get();
    if (existing.exists)
        return libraryPage(existing.id);
    if (r.deliveryEvidenceVersion === 1)
        throw Error('Die gesicherte Originaldatei wird bereitgestellt.');
    if (r.cartOrder) {
        const cart = await buyer.firestore.collection('campaignMediaOrders').doc(r.cartOrder).get();
        if (cart.exists) {
            const key = r.cartOrder + '_';
            const index = momentId.startsWith(key) ? Number(momentId.slice(key.length)) : NaN;
            if (!Number.isSafeInteger(index) || index < 0 || !((_f = cart.get('lines')) === null || _f === void 0 ? void 0 : _f[index]) || cart.get('claimedBy') !== uid ||
                cart.get('state') !== 'paid' || ((_g = cart.get('revokedFileIndexes')) === null || _g === void 0 ? void 0 : _g.includes(index)))
                throw Error('Download für diese Bestellung nicht verfügbar.');
        }
        try {
            const link = new URL(r.storedUrl || r.mediaUrl, 'https://local.invalid');
            if (link.pathname === '/promotion.html' && link.searchParams.get('order') === r.cartOrder && /^\d+$/.test(link.searchParams.get('file') || ''))
                return link.pathname + link.search;
        }
        catch (_p) { }
        return null;
    }
    const moment = await buyer.collection('moments').doc(momentId).get(), m = moment.data() || {}, bucket = admin.storage().bucket();
    // Earlier receipts can point at a buyer copy or at a versioned original. A
    // client-editable Moment never grants access to another user's storage.
    const path = [r.storedUrl, m.storedUrl, r.mediaUrl || r.originalUrl, (_h = r.delivery) === null || _h === void 0 ? void 0 : _h.mediaUrl].map(url => (0, mediaDeletion_1.storageObjectPath)(url, bucket.name)).find(p => {
        var _a;
        return p &&
            (p.startsWith('users/' + uid + '/moments/' + r.avatarId + '/') || ((_a = r.delivery) === null || _a === void 0 ? void 0 : _a.sourceGeneration) && (0, mediaDeletion_1.storageObjectPath)(r.delivery.mediaUrl, bucket.name) === p);
    });
    if (!path)
        return null;
    const buyerCopy = path.startsWith('users/' + uid + '/moments/' + r.avatarId + '/');
    const version = (_j = r.restoredSourceGeneration) !== null && _j !== void 0 ? _j : (_k = r.delivery) === null || _k === void 0 ? void 0 : _k.sourceGeneration;
    if (!buyerCopy && (!version || (0, mediaDeletion_1.storageObjectPath)((_l = r.delivery) === null || _l === void 0 ? void 0 : _l.mediaUrl, bucket.name) !== path))
        return null;
    const [meta] = await bucket.file(path).getMetadata();
    if (!buyerCopy && String(meta.generation) !== String(version))
        return null;
    if (buyerCopy) {
        const source = (0, mediaDeletion_1.storageObjectPath)(((_m = r.delivery) === null || _m === void 0 ? void 0 : _m.mediaUrl) || r.mediaUrl || r.originalUrl, bucket.name);
        if (source && (source.startsWith('avatars/' + r.avatarId + '/') ||
            ((_o = r.delivery) === null || _o === void 0 ? void 0 : _o.sellerId) && source.startsWith('users/' + r.delivery.sellerId + '/uploads/'))) {
            const original = await bucket.file(source).getMetadata().then(([info]) => info).catch(error => {
                // Some historical receipts outlive their seller. This buyer-only
                // fallback must never serve as independent proof during deletion.
                if (Number(error.code) !== 404)
                    throw error;
                return null;
            });
            if (original && ((version ? String(original.generation) !== String(version) :
                !(Date.parse(original.timeCreated || '') <= receipt.createTime.toMillis())) ||
                !original.crc32c || original.crc32c !== meta.crc32c || Number(original.size) !== Number(meta.size) ||
                original.md5Hash && original.md5Hash !== meta.md5Hash)) {
                throw Error('Historical buyer copy mismatch');
            }
        }
    }
    const count = [r.downloadCount, m.downloadCount].filter(n => Number.isSafeInteger(n) && n >= 0);
    const max = Number.isSafeInteger(r.maxDownloads) && r.maxDownloads > 0 ? r.maxDownloads : 5;
    return libraryPage(await registerLibraryOriginal(uid, momentId, path, meta, r.mediaName || 'Media', 'historical_copy', Math.max(0, ...count), max, receipt.id));
}
//# sourceMappingURL=libraryDelivery.js.map