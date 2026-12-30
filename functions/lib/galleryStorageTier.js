"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.freeBytes = void 0;
exports.activeStorageSubscription = activeStorageSubscription;
exports.galleryCapacity = galleryCapacity;
exports.tierUsage = tierUsage;
exports.allocateTier = allocateTier;
exports.premiumDeadline = premiumDeadline;
exports.galleryMediaUsable = galleryMediaUsable;
exports.usableGalleryMedia = usableGalleryMedia;
const https_1 = require("firebase-functions/v2/https");
const premiumGift_1 = require("./premiumGift");
exports.freeBytes = 250000000;
function activeStorageSubscription(data, now = Date.now()) {
    return ((data === null || data === void 0 ? void 0 : data.plan) === 'month' || (data === null || data === void 0 ? void 0 : data.plan) === 'year') && Number.isSafeInteger(data === null || data === void 0 ? void 0 : data.paidUntil) && data.paidUntil > now;
}
function galleryCapacity(data, now = Date.now()) {
    if (!activeStorageSubscription(data, now))
        return exports.freeBytes;
    return data.plan === 'year' && (0, premiumGift_1.billingUntil)(data) > now ? 10000000000 : 5000000000;
}
function tierUsage(usage, now = Date.now()) {
    var _a, _b, _c;
    const premiumBytes = Number((_a = usage.get('premiumBytes')) !== null && _a !== void 0 ? _a : 0);
    return {
        basicLimitBytes: exports.freeBytes,
        basicBytes: Math.max(0, Number((_b = usage.get('bytes')) !== null && _b !== void 0 ? _b : 0) - premiumBytes),
        premiumBytes, premiumLimitBytes: galleryCapacity(usage.data(), now) - exports.freeBytes,
        paidUntil: activeStorageSubscription(usage.data(), now) ? Number(usage.get('paidUntil')) : 0,
        storageTierRevision: Number((_c = usage.get('storageTierRevision')) !== null && _c !== void 0 ? _c : 0),
    };
}
// A locked Premium balance must not consume free space in Basic. Reservations
// are included in the same transaction as uploads and owner-directed moves.
function allocateTier(usage, holds, additional, preferred) {
    const totals = tierUsage(usage);
    let basic = totals.basicBytes, premium = totals.premiumBytes;
    for (const hold of holds) {
        if (hold.get('storageTier') === 'premium')
            premium += hold.get('additional');
        else
            basic += hold.get('additional');
    }
    if (additional <= 0)
        return preferred !== null && preferred !== void 0 ? preferred : 'basic';
    if (preferred !== 'premium' && basic + additional <= exports.freeBytes)
        return 'basic';
    if (preferred !== 'basic' && premium + additional <= totals.premiumLimitBytes)
        return 'premium';
    throw new https_1.HttpsError('resource-exhausted', 'Storage quota reached.');
}
// Bulk callers deduplicate per invocation. A transaction can retry with the
// same JS object, so it must never be used as an entitlement cache key.
async function premiumDeadline(doc, tx, uid = doc.get('storageTierOwner')) {
    if (typeof uid !== 'string' || !uid || uid.includes('/'))
        return 0;
    const ref = doc.ref.firestore.collection('ownerStorage').doc(uid);
    const usage = tx ? await tx.get(ref) : await ref.get();
    return activeStorageSubscription(usage.data()) ? Number(usage.get('paidUntil')) : 0;
}
async function galleryMediaUsable(doc, tx) {
    return doc.exists && (doc.get('storageTier') !== 'premium' || await premiumDeadline(doc, tx) > Date.now());
}
async function usableGalleryMedia(docs, tx) {
    const terms = new Map();
    for (const doc of docs) {
        if (doc.get('storageTier') !== 'premium')
            continue;
        const uid = doc.get('storageTierOwner');
        if (!terms.has(uid))
            terms.set(uid, premiumDeadline(doc, tx));
    }
    const until = new Map(await Promise.all(Array.from(terms, async ([uid, deadline]) => [uid, await deadline])));
    const now = Date.now();
    return docs.filter(d => { var _a; return d.exists && (d.get('storageTier') !== 'premium' || ((_a = until.get(d.get('storageTierOwner'))) !== null && _a !== void 0 ? _a : 0) > now); });
}
//# sourceMappingURL=galleryStorageTier.js.map