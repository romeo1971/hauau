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
exports.setAvatarBundle = exports.getAvatarBundleEditor = void 0;
const galleryStorageTier_1 = require("./galleryStorageTier");
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const campaignSeats_1 = require("./campaignSeats");
const avatarBundleLimits_1 = require("./avatarBundleLimits");
const sellerFees_1 = require("./sellerFees");
const mediaPricing_1 = require("./mediaPricing");
const stamp = admin.firestore.FieldValue.serverTimestamp;
const unavailable = () => new https_1.HttpsError('aborted', 'The selected files or bundle have changed.');
const invalid = () => new https_1.HttpsError('invalid-argument', 'Invalid bundle details.');
const ownerOnly = () => new https_1.HttpsError('permission-denied', 'Only the avatar owner can manage bundles.');
const rightsStatement = 'Ich bestätige, dass ich über alle erforderlichen Rechte verfüge, diesen Inhalt einschließlich aller enthaltenen Bestandteile über Hauau wie angegeben anzubieten. Das umfasst die Veröffentlichung und bei einem kostenpflichtigen Angebot auch den Verkauf.';
const scope = (uid, id) => {
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    if (!(0, mediaPricing_1.validMediaId)(id))
        throw invalid();
    return admin.firestore().collection('avatars').doc(id);
};
function assertOwner(avatar, uid) {
    if (!avatar.exists || avatar.get('userId') !== uid || avatar.get('deleting') === true)
        throw ownerOnly();
}
function memberRights(row, uid) {
    if ((0, mediaPricing_1.hasSaleRights)(row, uid))
        return 'paid';
    return row.rightsReceipt && row.rightsUid === uid && row.rightsAt && ['paid', 'free'].includes(row.rightsMode) ? 'free' : null;
}
function catalogFile(avatar, type, doc) {
    var _a;
    const row = doc.data();
    if (!row || typeof row.url !== 'string' || !row.url || row.voiceClone === true)
        return null;
    if (type === 'image' || type === 'video') {
        const root = avatar.data(), urls = [root.avatarImageUrl, (_a = root.training) === null || _a === void 0 ? void 0 : _a.heroVideoUrl, ...(Array.isArray(root.imageUrls) ? root.imageUrls : []), ...(Array.isArray(root.videoUrls) ? root.videoUrls : [])];
        if (urls.some(url => typeof url === 'string' && url.split('?')[0] === row.url.split('?')[0]))
            return null;
    }
    const uid = avatar.get('userId'), key = (0, mediaPricing_1.mediaKey)([avatar.id, type, doc.id]);
    return { mediaType: type, documentId: doc.id, mediaId: row.id || doc.id,
        name: row.originalFileName || row.id || doc.id, rights: memberRights(row, uid),
        version: (0, campaignSeats_1.sourceVersion)({ key, sellerId: uid, mediaUrl: (0, mediaPricing_1.identityUrl)(row), sourceCreatedAt: doc.createTime }) };
}
exports.getAvatarBundleEditor = (0, https_1.onCall)({ region: 'us-central1' }, async ({ auth, data }) => {
    const avatar = scope(auth === null || auth === void 0 ? void 0 : auth.uid, data === null || data === void 0 ? void 0 : data.avatarId), uid = auth.uid;
    return avatar.firestore.runTransaction(async (tx) => {
        var _a, _b;
        const owner = await tx.get(avatar);
        assertOwner(owner, uid);
        const fields = ['storageTier', 'storageTierOwner', 'id', 'url', 'downloadRotation', 'originalFileName', 'voiceClone', 'rightsUid', 'rightsMode', 'rightsReceipt', 'rightsAt', 'saleSuspended'];
        const result = { maxFiles: avatarBundleLimits_1.maxBundleFiles, next: null, bundles: [], files: [] };
        if (data.view === 'details') {
            if (!(0, mediaPricing_1.validMediaId)(data.id))
                throw invalid();
            const doc = await tx.get(avatar.collection('bundles').doc(data.id));
            if (doc.exists)
                result.bundles.push({ id: doc.id, ...doc.data() });
            if (!Array.isArray(data.selected) || data.selected.length > avatarBundleLimits_1.maxBundleFiles)
                throw invalid();
            const rows = new Map();
            for (const item of [...((_b = (_a = doc.data()) === null || _a === void 0 ? void 0 : _a.items) !== null && _b !== void 0 ? _b : []), ...data.selected]) {
                if (!item || !(0, mediaPricing_1.validMediaId)(item.documentId) || !Object.prototype.hasOwnProperty.call(mediaPricing_1.mediaFolders, item.mediaType))
                    throw invalid();
                const type = item.mediaType, ref = avatar.collection(mediaPricing_1.mediaFolders[type]).doc(item.documentId);
                rows.set(ref.path, { type, ref });
            }
            if (rows.size) {
                const docs = await tx.getAll(...[...rows.values()].map(item => item.ref), { fieldMask: fields });
                for (const candidate of await (0, galleryStorageTier_1.usableGalleryMedia)(docs, tx)) {
                    const file = catalogFile(owner, rows.get(candidate.ref.path).type, candidate);
                    if (file)
                        result.files.push(file);
                }
            }
            return result;
        }
        if (data.after != null && !(0, mediaPricing_1.validMediaId)(data.after))
            throw invalid();
        const type = data.mediaType;
        if (data.view === 'files' && !Object.prototype.hasOwnProperty.call(mediaPricing_1.mediaFolders, type))
            throw invalid();
        if (data.view != null && data.view !== 'bundles' && data.view !== 'files')
            throw invalid();
        const files = data.view === 'files', pageSize = 20;
        const selection = files ? avatar.collection(mediaPricing_1.mediaFolders[type]).select(...fields) :
            avatar.collection('bundles').select('title', 'price', 'currency', 'creditPriceEurCents', 'revision');
        let query = selection.orderBy(admin.firestore.FieldPath.documentId());
        if (data.after != null)
            query = query.startAfter(data.after);
        const page = await tx.get(query.limit(pageSize + 1));
        const shown = page.docs.slice(0, pageSize);
        if (page.size > pageSize)
            result.next = shown[shown.length - 1].id;
        for (const doc of files ? await (0, galleryStorageTier_1.usableGalleryMedia)(shown, tx) : shown) {
            if (files) {
                const file = catalogFile(owner, type, doc);
                if (file)
                    result.files.push(file);
            }
            else
                result.bundles.push({ id: doc.id, ...doc.data() });
        }
        return result;
    }, { readOnly: true });
});
function inputItems(value) {
    if (!Array.isArray(value) || value.length < 2 || value.length > avatarBundleLimits_1.maxBundleFiles)
        throw invalid();
    const seen = new Set();
    return value.map(item => {
        if (!item || !Object.prototype.hasOwnProperty.call(mediaPricing_1.mediaFolders, item.mediaType) || !(0, mediaPricing_1.validMediaId)(item.documentId) ||
            typeof item.version !== 'string' || typeof item.bundleOnly !== 'boolean')
            throw invalid();
        const key = JSON.stringify([item.mediaType, item.documentId]);
        if (seen.has(key))
            throw invalid();
        seen.add(key);
        return { mediaType: item.mediaType, documentId: item.documentId, version: item.version, bundleOnly: item.bundleOnly };
    });
}
function bundleTerms(data) {
    const title = typeof data.title === 'string' ? data.title.trim() : '';
    if (!title || title.length > 160 || typeof data.price !== 'number' || typeof data.currency !== 'string' || !data.currency.trim() ||
        data.creditPriceEurCents != null && (!Number.isSafeInteger(data.creditPriceEurCents) || data.creditPriceEurCents <= 0))
        throw invalid();
    const { price } = (0, mediaPricing_1.mediaPrice)({ price: data.price, currency: data.currency });
    if (price !== data.price)
        throw invalid();
    return { title, price, currency: (0, mediaPricing_1.mediaCurrency)(data.currency).toUpperCase(),
        ...(price > 0 && data.creditPriceEurCents != null && { creditPriceEurCents: data.creditPriceEurCents }) };
}
exports.setAvatarBundle = (0, https_1.onCall)({ region: 'us-central1' }, async ({ auth, data }) => {
    const avatar = scope(auth === null || auth === void 0 ? void 0 : auth.uid, data === null || data === void 0 ? void 0 : data.avatarId), uid = auth.uid;
    if (!(0, mediaPricing_1.validMediaId)(data === null || data === void 0 ? void 0 : data.id) || !Number.isSafeInteger(data.revision) || data.revision < 0)
        throw invalid();
    const ref = avatar.collection('bundles').doc(data.id);
    const retired = avatar.collection('retiredBundles').doc(ref.id);
    const remove = data.remove === true, terms = remove ? null : bundleTerms(data);
    const requested = remove ? [] : inputItems(data.items);
    const signature = (0, mediaPricing_1.mediaKey)([uid, JSON.stringify(terms), JSON.stringify(requested)]);
    const profile = avatar.firestore.collection('users').doc(uid);
    return avatar.firestore.runTransaction(async (tx) => {
        var _a, _b, _c, _d, _e, _f;
        const [owner, old, seller] = await tx.getAll(avatar, ref, profile);
        assertOwner(owner, uid);
        if (remove && !old.exists)
            return { removed: true };
        if (!old.exists && (await tx.get(retired)).exists)
            throw unavailable();
        const revision = old.exists ? old.get('revision') : 0;
        if (old.exists && !remove && old.get('signature') === signature &&
            revision === data.revision + 1)
            return { id: ref.id, revision };
        if (revision !== data.revision)
            throw unavailable();
        if (terms && terms.price > 0 && (seller.get('sellerDeclaration.version') !== 'seller-professional-v1' || !(0, sellerFees_1.hasSellerFeeConsent)(seller.data())))
            throw new https_1.HttpsError('failed-precondition', 'Confirm the professional seller declaration.');
        const prior = ((_b = (_a = old.data()) === null || _a === void 0 ? void 0 : _a.items) !== null && _b !== void 0 ? _b : []);
        const memberRef = (item) => avatar.collection(mediaPricing_1.mediaFolders[item.mediaType]).doc(item.documentId);
        const refs = new Map([...prior, ...requested].map(item => { const r = memberRef(item); return [r.path, r]; }));
        const docs = refs.size ? await tx.getAll(...refs.values()) : [];
        const byPath = new Map(docs.map(doc => [doc.ref.path, doc]));
        const selected = requested.map(entry => byPath.get(memberRef(entry).path));
        if ((await (0, galleryStorageTier_1.usableGalleryMedia)(selected, tx)).length !== selected.length)
            throw unavailable();
        const nextOnly = new Set();
        const items = requested.map((item, index) => {
            const target = memberRef(item), doc = byPath.get(target.path);
            const file = catalogFile(owner, item.mediaType, doc);
            if (!file || item.version !== file.version)
                throw unavailable();
            if (item.bundleOnly)
                nextOnly.add(target.path);
            const paid = terms.price > 0;
            if (!file.rights || (paid && file.rights !== 'paid')) {
                const consent = data.items[index].declaration;
                if ((consent === null || consent === void 0 ? void 0 : consent.accepted) !== true || (consent === null || consent === void 0 ? void 0 : consent.version) !== 'media-rights-v1' ||
                    typeof consent.text !== 'string' || consent.text.length < 15 || consent.text.length > 1500 ||
                    typeof consent.locale !== 'string' || !/^[a-z]{2}(?:-[a-zA-Z]+)?$/.test(consent.locale))
                    throw new https_1.HttpsError('failed-precondition', 'Confirm the rights for this file.');
                const receipt = profile.collection('mediaDeclarations').doc();
                const rights = { rightsUid: uid, rightsReceipt: receipt.id, rightsMode: paid ? 'paid' : 'free', rightsAt: stamp() };
                tx.create(receipt, { ...rights, accepted: true, version: 'media-rights-v1', locale: consent.locale, text: consent.text,
                    statement: rightsStatement, source: doc.get('storagePath') || doc.get('url'), url: doc.get('url'), target: target.path });
                tx.update(target, { ...rights, saleSuspended: false });
            }
            return { ...item, mediaId: file.mediaId };
        });
        for (const doc of docs) {
            if (!doc.exists)
                continue;
            const active = Array.isArray(doc.get('bundleOnlyIds')) && doc.get('bundleOnlyIds').includes(ref.id);
            const keep = nextOnly.has(doc.ref.path);
            if (active !== keep)
                tx.update(doc.ref, { bundleOnlyIds: keep ? admin.firestore.FieldValue.arrayUnion(ref.id) :
                        admin.firestore.FieldValue.arrayRemove(ref.id) });
        }
        if (remove) {
            tx.delete(ref);
            tx.create(retired, { deletedAt: stamp(), revision });
            return { removed: true };
        }
        const releaseDate = (_d = (_c = old.data()) === null || _c === void 0 ? void 0 : _c.releaseDate) !== null && _d !== void 0 ? _d : ((_f = (_e = old.createTime) === null || _e === void 0 ? void 0 : _e.toDate()) !== null && _f !== void 0 ? _f : new Date()).toISOString().slice(0, 10);
        tx.set(ref, { ...terms, sellerId: uid, signature, revision: revision + 1, items, releaseDate, updatedAt: stamp() });
        return { id: ref.id, revision: revision + 1 };
    });
});
//# sourceMappingURL=avatarBundleEditor.js.map