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
exports.mediaFolders = void 0;
exports.releaseDetails = releaseDetails;
exports.hasSaleRights = hasSaleRights;
exports.isBundleOnly = isBundleOnly;
exports.requireSingleOffer = requireSingleOffer;
exports.currentMediaCurrency = currentMediaCurrency;
exports.mediaCurrency = mediaCurrency;
exports.mediaPrice = mediaPrice;
exports.validMediaId = validMediaId;
exports.mediaKey = mediaKey;
exports.identityUrl = identityUrl;
exports.sourceVersion = sourceVersion;
exports.campaignSampleVersion = campaignSampleVersion;
exports.offerPreviewVersion = offerPreviewVersion;
exports.offerPreviewPath = offerPreviewPath;
exports.runMediaTransaction = runMediaTransaction;
exports.mediaCandidates = mediaCandidates;
exports.readMediaSource = readMediaSource;
exports.requireGalleryMedia = requireGalleryMedia;
exports.readMediaOffer = readMediaOffer;
exports.storedMediaOffer = storedMediaOffer;
exports.historicalMatch = historicalMatch;
exports.scopedReceipt = scopedReceipt;
exports.legacyOwnership = legacyOwnership;
exports.checkMediaQuote = checkMediaQuote;
exports.checkedCreditPrice = checkedCreditPrice;
exports.stripeUnitAmount = stripeUnitAmount;
const admin = __importStar(require("firebase-admin"));
const v1_1 = require("firebase-functions/v1");
const crypto_1 = require("crypto");
const musicRightsDeclaration_1 = require("./musicRightsDeclaration");
const mediaBuyerAccess_1 = require("./mediaBuyerAccess");
const galleryStorageTier_1 = require("./galleryStorageTier");
exports.mediaFolders = { image: 'images', video: 'videos', audio: 'audios', document: 'documents' };
function releaseDetails(media) {
    const date = media.releaseDate;
    const validDate = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
        Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
    return {
        ...(validDate && { releaseDate: date }),
        ...(media.explicitContent === true && { explicitContent: true }),
    };
}
function hasSaleRights(media, owner) {
    return media.rightsMode === 'paid' && !!media.rightsReceipt && media.rightsUid === owner &&
        !!media.rightsAt && media.saleSuspended !== true;
}
function isBundleOnly(media) {
    return Array.isArray(media.bundleOnlyIds) && media.bundleOnlyIds.length > 0;
}
function requireSingleOffer(offer) {
    if (offer.bundleOnly)
        throw new v1_1.https.HttpsError('failed-precondition', 'Dieses Medium ist nur im Bundle erhältlich.');
}
function currentMediaCurrency(currency) { return currency === 'eur' || currency === 'usd'; }
function mediaCurrency(value, use = 'offer') {
    switch (String(value !== null && value !== void 0 ? value : '').trim().toUpperCase()) {
        case '':
        case '€':
        case 'EUR': return 'eur';
        case '$':
        case 'US$':
        case 'USD': return 'usd';
        case '£':
        case 'GBP':
            if (use === 'historical')
                return 'gbp';
            break;
        case '¥':
        case 'JPY':
            if (use === 'historical')
                return 'jpy';
            break;
        case 'CHF':
            if (use === 'historical')
                return 'chf';
            break;
        default: if (use === 'historical' && typeof value === 'string' && /^[a-z]{3}$/i.test(value.trim()))
            return value.trim().toLowerCase();
    }
    throw new v1_1.https.HttpsError('failed-precondition', 'Medienangebote sind nur in EUR oder USD verfügbar.', { reason: 'unsupported_media_currency' });
}
function configuredCredits(media) {
    const value = media.creditPriceEurCents;
    return Number.isSafeInteger(value) && value > 0 ? value : null;
}
function mediaPrice(media, standard, use = 'offer') {
    var _a, _b, _c, _d;
    const global = (standard === null || standard === void 0 ? void 0 : standard.enabled) === true && (media.useGlobalPrice === true || media.price == null);
    const price = media.isFree === true ? 0 : (_a = (global ? standard === null || standard === void 0 ? void 0 : standard.price : media.price)) !== null && _a !== void 0 ? _a : 0;
    if (typeof price !== 'number' || !Number.isFinite(price) || price < 0 || !Number.isSafeInteger(Math.round(price * 100))) {
        throw new v1_1.https.HttpsError('failed-precondition', 'Invalid stored media price');
    }
    const cents = Math.round(price * 100);
    if (price > 0 && cents === 0)
        throw new v1_1.https.HttpsError('failed-precondition', 'Invalid sub-cent price');
    const currency = mediaCurrency(media.isFree === true ? (_b = media.currency) !== null && _b !== void 0 ? _b : standard === null || standard === void 0 ? void 0 : standard.currency :
        global ? standard === null || standard === void 0 ? void 0 : standard.currency : media.price == null ? (_c = standard === null || standard === void 0 ? void 0 : standard.currency) !== null && _c !== void 0 ? _c : media.currency : media.currency, use);
    // Hauau credits are denominated in EUR cents. A foreign cash price is independent.
    const credits = !currentMediaCurrency(currency) ? null : cents === 0 ? 0 : (_d = configuredCredits(media)) !== null && _d !== void 0 ? _d : (currency === 'eur' ? cents : null);
    return { price: cents / 100, cents, currency, credits };
}
function validMediaId(input) {
    return typeof input === 'string' && input.length > 0 && !input.includes('/') &&
        input !== '.' && input !== '..' && Buffer.byteLength(input) <= 1500;
}
function mediaKey(parts) {
    return (0, crypto_1.createHash)('sha256').update(JSON.stringify(parts)).digest('hex');
}
// Existing rights, bundles and campaign versions include the first URL. A
// server-only token replacement is not an edit of the underlying material.
function identityUrl(row) {
    const link = row.downloadRotation;
    return typeof row.url === 'string' && (link === null || link === void 0 ? void 0 : link.current) === row.url && typeof link.original === 'string' && link.original &&
        link.original.split('?')[0] === row.url.split('?')[0] ? link.original : row.url;
}
function sourceVersion(o) {
    var _a;
    return mediaKey([o.key, o.sellerId, (_a = o.sourceIdentityUrl) !== null && _a !== void 0 ? _a : o.mediaUrl, o.sourceCreatedAt.seconds.toString(), o.sourceCreatedAt.nanoseconds.toString()]);
}
function campaignSampleVersion(path, generation, version) {
    return mediaKey(['campaign-audio-20-v1', path, generation, version]);
}
function offerPreviewVersion(path, generation, created, type) {
    return mediaKey([type === 'video' ? 'fragmented-video-v2' : 'v1', path, String(generation), String(created)]);
}
function offerPreviewPath(avatarId, type, documentId, variant = 'preview') {
    return 'mediaOfferPreviews/' + mediaKey([avatarId, type, documentId]) + '/' + variant;
}
// Firestore's emulator marks some expired concurrent transactions as "invalid or closed".
// The SDK automatically retries the production spelling of the same condition.
async function runMediaTransaction(db, update) {
    try {
        return await db.runTransaction(update);
    }
    catch (error) {
        const failure = error;
        if (failure.code !== 3 || failure.details !== 'Transaction is invalid or closed.')
            throw error;
        return db.runTransaction(update);
    }
}
async function mediaCandidates(tx, avatar, type, key, exact) {
    const collection = avatar.collection(exports.mediaFolders[type]);
    const direct = await tx.get(collection.doc(key));
    const rows = direct.exists ? [direct] : [];
    if (!exact) {
        const aliases = await tx.get(collection.where('id', '==', key).limit(2));
        rows.push(...aliases.docs.filter(doc => doc.id !== key));
    }
    return rows;
}
// Direct checkout must recover an existing receipt or reservation before
// requiring a new sale. Keep the source snapshot out of the stored offer.
async function readMediaSource(tx, input, use = 'historical') {
    var _a;
    const { avatarId, mediaId, documentId } = input;
    const mediaType = input.mediaType;
    if (!validMediaId(avatarId) || !validMediaId(mediaId) || (documentId != null && !validMediaId(documentId)) ||
        !Object.prototype.hasOwnProperty.call(exports.mediaFolders, mediaType)) {
        throw new v1_1.https.HttpsError('invalid-argument', 'Invalid media reference');
    }
    const avatarRef = admin.firestore().collection('avatars').doc(avatarId);
    const [avatar, matches] = await Promise.all([tx.get(avatarRef), mediaCandidates(tx, avatarRef, mediaType, documentId !== null && documentId !== void 0 ? documentId : mediaId, documentId != null)]);
    if (matches.length > 1)
        throw new v1_1.https.HttpsError('failed-precondition', 'Ambiguous media reference');
    const snap = matches[0];
    if (!snap || (documentId && (snap.get('id') || snap.id) !== mediaId) || !avatar.exists) {
        throw new v1_1.https.HttpsError('not-found', 'Media not found');
    }
    const offer = storedMediaOffer(avatar, snap, mediaType, mediaPrice(snap.data(), (_a = avatar.get('globalPricing')) === null || _a === void 0 ? void 0 : _a[mediaType], use));
    return { offer, medium: snap };
}
async function requireGalleryMedia(tx, medium) {
    if (!await (0, galleryStorageTier_1.galleryMediaUsable)(medium, tx))
        throw new v1_1.https.HttpsError('failed-precondition', 'Media is not available', { reason: 'gallery_media_unavailable' });
}
async function readMediaOffer(tx, input, use = 'offer') {
    const { offer, medium } = await readMediaSource(tx, input, use === 'published' || use === 'historical' ? 'historical' : 'offer');
    if (use === 'offer' || use === 'published')
        await requireGalleryMedia(tx, medium);
    return offer;
}
function storedMediaOffer(avatar, snap, mediaType, quoted) {
    var _a, _b;
    const avatarId = avatar.id;
    const sellerId = avatar.get('userId');
    const media = snap.data();
    if (!validMediaId(sellerId) || typeof media.url !== 'string' || !media.url) {
        throw new v1_1.https.HttpsError('failed-precondition', 'Incomplete stored media');
    }
    const key = mediaKey([avatarId, mediaType, snap.id]);
    const original = identityUrl(media);
    const version = sourceVersion({ key, sellerId, mediaUrl: original, sourceCreatedAt: snap.createTime });
    const musicRights = (0, musicRightsDeclaration_1.currentMusicRights)(media.musicRights, sellerId, version, mediaType, media.storagePath || original);
    return {
        ...(quoted !== null && quoted !== void 0 ? quoted : mediaPrice(media, (_b = (_a = avatar.data()) === null || _a === void 0 ? void 0 : _a.globalPricing) === null || _b === void 0 ? void 0 : _b[mediaType])),
        ...releaseDetails(media),
        ...(musicRights && { musicRights }),
        durationMs: typeof media.durationMs === 'number' && media.durationMs > 0 ? media.durationMs : null,
        saleRights: hasSaleRights(media, sellerId),
        releaseRights: ['free', 'paid'].includes(media.rightsMode) && media.rightsUid === sellerId && !!media.rightsReceipt && !!media.rightsAt && media.saleSuspended !== true,
        ...(isBundleOnly(media) && { bundleOnly: true }),
        avatar,
        avatarId, mediaId: media.id || snap.id, documentId: snap.id, mediaType, sellerId, mediaUrl: media.url,
        mediaName: String(media.originalFileName || 'Media'),
        tags: Array.isArray(media.tags) ? media.tags : [],
        thumbUrl: typeof media.thumbUrl === 'string' ? media.thumbUrl : null,
        ...(original !== media.url && { sourceIdentityUrl: original }),
        historicalUrls: [original !== media.url && original, media.trimOriginalUrl, media.trimSourceUrl, media.cropOriginalUrl, media.cropSourceUrl].filter((url) => typeof url === 'string' && !!url),
        key, sourceCreated: snap.createTime.toMillis(), sourceCreatedAt: snap.createTime,
    };
}
// An older purchase can predate a new document which reuses its logical ID.
function historicalMatch(row, documentId, created, urls, createdAt) {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    if (row.documentId && row.documentId !== documentId)
        return false;
    const priorAt = (_a = row.sourceCreatedAt) !== null && _a !== void 0 ? _a : (_b = row.delivery) === null || _b === void 0 ? void 0 : _b.sourceCreatedAt;
    if (priorAt && createdAt)
        return createdAt.isEqual(priorAt);
    const priorCreated = (_c = row.sourceCreated) !== null && _c !== void 0 ? _c : (_d = row.delivery) === null || _d === void 0 ? void 0 : _d.sourceCreated;
    if (typeof priorCreated === 'number' && created != null && priorCreated !== created)
        return false;
    const time = (_f = (_e = row.purchasedAt) !== null && _e !== void 0 ? _e : row.acquiredAt) !== null && _f !== void 0 ? _f : row.recordedAt;
    const purchased = typeof time === 'number' ? time : (_g = time === null || time === void 0 ? void 0 : time.toMillis) === null || _g === void 0 ? void 0 : _g.call(time);
    if (createdAt && typeof (time === null || time === void 0 ? void 0 : time.seconds) === 'number' &&
        (time.seconds < createdAt.seconds || (time.seconds === createdAt.seconds && time.nanoseconds < createdAt.nanoseconds)))
        return false;
    if (created != null && purchased != null && purchased < created)
        return false;
    if (typeof priorCreated === 'number' && priorCreated === created)
        return true;
    const source = row.mediaUrl || row.originalUrl || ((_h = row.delivery) === null || _h === void 0 ? void 0 : _h.mediaUrl);
    if (row.documentId)
        return true;
    if (source && urls.includes(source))
        return true;
    return undefined;
}
async function scopedReceipt(tx, purchases, key, documentId, created, urls, createdAt) {
    var _a, _b;
    let primary = await tx.get(purchases.doc('media_' + key));
    // Keep the earlier receipt and its durable Moment. A recreated document can be purchased independently.
    if (primary.exists && created != null && historicalMatch({ ...primary.data(), recordedAt: primary.createTime }, documentId, created, urls, createdAt) === false) {
        const incarnation = createdAt ? [String(createdAt.seconds), String(createdAt.nanoseconds)] : [String(created)];
        primary = await tx.get(purchases.doc('media_' + mediaKey([key, ...incarnation])));
    }
    if (!primary.exists || !await (0, mediaBuyerAccess_1.revokedPurchase)(tx, primary.data(), primary.id, undefined, (_a = purchases.parent) === null || _a === void 0 ? void 0 : _a.id))
        return primary;
    // A refunded canonical receipt must not hide a second, still-owned copy.
    const copies = await tx.get(purchases.where('avatarId', '==', primary.get('avatarId'))
        .where('documentId', '==', documentId).where('type', '==', primary.get('type')));
    for (const copy of copies.docs) {
        if (copy.id === primary.id || historicalMatch({ ...copy.data(), recordedAt: copy.createTime }, documentId, created, urls, createdAt) === false)
            continue;
        if (!await (0, mediaBuyerAccess_1.revokedPurchase)(tx, copy.data(), copy.id, undefined, (_b = purchases.parent) === null || _b === void 0 ? void 0 : _b.id))
            return copy;
    }
    // Deterministic new slot, preserving each historical receipt and copy.
    return tx.get(purchases.doc('media_' + mediaKey(['repurchase', primary.id, ...copies.docs.map(doc => doc.id).sort()])));
}
async function legacyOwnership(tx, receipt, offer, allowEditedOffer = false) {
    var _a;
    const row = receipt.data();
    if (!row || row.avatarId !== offer.avatarId || row.type !== offer.mediaType ||
        await (0, mediaBuyerAccess_1.revokedPurchase)(tx, row, receipt.id, undefined, (_a = receipt.ref.parent.parent) === null || _a === void 0 ? void 0 : _a.id))
        return false;
    const identity = historicalMatch({ ...row, recordedAt: receipt.createTime }, offer.documentId, offer.sourceCreated, [offer.mediaUrl, ...(offer.historicalUrls || [])], offer.sourceCreatedAt);
    if (identity !== undefined)
        return identity;
    const source = row.mediaUrl || row.originalUrl;
    if (source && (!allowEditedOffer || row.purchasedAt == null))
        return false;
    const matches = await mediaCandidates(tx, offer.avatar.ref, offer.mediaType, offer.mediaId, false);
    if (matches.length !== 1) {
        if (source && matches.some(doc => doc.get('url') === source))
            return false;
        throw new v1_1.https.HttpsError('failed-precondition', 'Ambiguous historical purchase');
    }
    return matches[0].id === offer.documentId;
}
function checkMediaQuote(offer, expectedCents, currency) {
    mediaCurrency(offer.currency);
    if (typeof expectedCents !== 'number' || !Number.isSafeInteger(expectedCents) ||
        offer.cents !== expectedCents || offer.currency !== mediaCurrency(currency)) {
        throw new v1_1.https.HttpsError('failed-precondition', 'MEDIA_PRICE_CHANGED');
    }
}
function checkedCreditPrice(offer, expected) {
    mediaCurrency(offer.currency);
    if (offer.credits === null) {
        throw new v1_1.https.HttpsError('failed-precondition', 'MEDIA_CREDIT_PRICE_UNAVAILABLE');
    }
    if ((expected != null || (offer.cents > 0 && (offer.currency !== 'eur' || offer.credits !== offer.cents))) && expected !== offer.credits) {
        throw new v1_1.https.HttpsError('failed-precondition', 'MEDIA_PRICE_CHANGED');
    }
    return offer.credits;
}
function stripeUnitAmount(offer, minimum = 200) {
    mediaCurrency(offer.currency);
    if (offer.cents < minimum) {
        throw new v1_1.https.HttpsError('failed-precondition', 'Card payment unavailable for this amount');
    }
    return offer.cents;
}
//# sourceMappingURL=mediaPricing.js.map