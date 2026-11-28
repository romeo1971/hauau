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
exports.mediaCurrency = mediaCurrency;
exports.mediaPrice = mediaPrice;
exports.validMediaId = validMediaId;
exports.mediaKey = mediaKey;
exports.offerPreviewVersion = offerPreviewVersion;
exports.offerPreviewPath = offerPreviewPath;
exports.runMediaTransaction = runMediaTransaction;
exports.mediaCandidates = mediaCandidates;
exports.readMediaOffer = readMediaOffer;
exports.campaignPrice = campaignPrice;
exports.historicalMatch = historicalMatch;
exports.scopedReceipt = scopedReceipt;
exports.legacyOwnership = legacyOwnership;
exports.checkMediaQuote = checkMediaQuote;
exports.checkedCreditPrice = checkedCreditPrice;
exports.stripeUnitAmount = stripeUnitAmount;
const admin = __importStar(require("firebase-admin"));
const v1_1 = require("firebase-functions/v1");
const crypto_1 = require("crypto");
exports.mediaFolders = { image: 'images', video: 'videos', audio: 'audios', document: 'documents' };
function mediaCurrency(value) {
    switch (String(value !== null && value !== void 0 ? value : '').trim().toUpperCase()) {
        case '':
        case '€':
        case 'EUR': return 'eur';
        case '$':
        case 'US$':
        case 'USD': return 'usd';
        case '£':
        case 'GBP': return 'gbp';
        case '¥':
        case 'JPY': return 'jpy';
        case 'CHF': return 'chf';
        default: throw new v1_1.https.HttpsError('failed-precondition', 'Unsupported media currency');
    }
}
function configuredCredits(media) {
    const value = media.creditPriceEurCents;
    return Number.isSafeInteger(value) && value > 0 ? value : null;
}
function mediaPrice(media, standard) {
    var _a, _b, _c;
    const global = (standard === null || standard === void 0 ? void 0 : standard.enabled) === true && (media.useGlobalPrice === true || media.price == null);
    const price = media.isFree === true ? 0 : (_a = (global ? standard === null || standard === void 0 ? void 0 : standard.price : media.price)) !== null && _a !== void 0 ? _a : 0;
    if (typeof price !== 'number' || !Number.isFinite(price) || price < 0 || !Number.isSafeInteger(Math.round(price * 100))) {
        throw new v1_1.https.HttpsError('failed-precondition', 'Invalid stored media price');
    }
    const cents = Math.round(price * 100);
    if (price > 0 && cents === 0)
        throw new v1_1.https.HttpsError('failed-precondition', 'Invalid sub-cent price');
    const currency = mediaCurrency(media.isFree === true ? (_b = media.currency) !== null && _b !== void 0 ? _b : standard === null || standard === void 0 ? void 0 : standard.currency :
        global || media.price == null ? standard === null || standard === void 0 ? void 0 : standard.currency : media.currency);
    // Hauau credits are denominated in EUR cents. A foreign cash price is independent.
    const credits = cents === 0 ? 0 : (_c = configuredCredits(media)) !== null && _c !== void 0 ? _c : (currency === 'eur' ? cents : null);
    return { price: cents / 100, cents, currency, credits };
}
function validMediaId(input) {
    return typeof input === 'string' && input.length > 0 && !input.includes('/') &&
        input !== '.' && input !== '..' && Buffer.byteLength(input) <= 1500;
}
function mediaKey(parts) {
    return (0, crypto_1.createHash)('sha256').update(JSON.stringify(parts)).digest('hex');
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
async function readMediaOffer(tx, input) {
    var _a, _b;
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
    const sellerId = avatar.get('userId');
    const media = snap.data();
    if (!validMediaId(sellerId) || typeof media.url !== 'string' || !media.url) {
        throw new v1_1.https.HttpsError('failed-precondition', 'Incomplete stored media');
    }
    return {
        ...mediaPrice(media, (_b = (_a = avatar.data()) === null || _a === void 0 ? void 0 : _a.globalPricing) === null || _b === void 0 ? void 0 : _b[mediaType]),
        configuredCredits: configuredCredits(media),
        avatar,
        avatarId, mediaId: media.id || snap.id, documentId: snap.id, mediaType, sellerId, mediaUrl: media.url,
        mediaName: String(media.originalFileName || 'Media'),
        tags: Array.isArray(media.tags) ? media.tags : [],
        thumbUrl: typeof media.thumbUrl === 'string' ? media.thumbUrl : null,
        historicalUrls: [media.trimOriginalUrl, media.trimSourceUrl, media.cropOriginalUrl, media.cropSourceUrl].filter((url) => typeof url === 'string' && !!url),
        key: mediaKey([avatarId, mediaType, snap.id]), sourceCreated: snap.createTime.toMillis(), sourceCreatedAt: snap.createTime,
    };
}
// The campaign storefront has a minimum sale price. Other gallery and attachment
// flows may still offer the same file for free.
function campaignPrice(offer) {
    var _a;
    if (offer.cents > 0 && (offer.currency !== 'eur' || offer.cents >= 29))
        return offer;
    return { ...offer, price: 0.29, cents: 29, currency: 'eur', credits: (_a = offer.configuredCredits) !== null && _a !== void 0 ? _a : 29 };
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
    const primary = await tx.get(purchases.doc('media_' + key));
    if (!primary.exists || created == null || historicalMatch({ ...primary.data(), recordedAt: primary.createTime }, documentId, created, urls, createdAt) !== false)
        return primary;
    // Keep the earlier receipt and its durable Moment. A recreated document can be purchased independently.
    const incarnation = createdAt ? [String(createdAt.seconds), String(createdAt.nanoseconds)] : [String(created)];
    return tx.get(purchases.doc('media_' + mediaKey([key, ...incarnation])));
}
async function legacyOwnership(tx, receipt, offer, allowEditedOffer = false) {
    const row = receipt.data();
    if (!row || row.avatarId !== offer.avatarId || row.type !== offer.mediaType)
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
    if (typeof expectedCents !== 'number' || !Number.isSafeInteger(expectedCents) ||
        offer.cents !== expectedCents || offer.currency !== mediaCurrency(currency)) {
        throw new v1_1.https.HttpsError('failed-precondition', 'MEDIA_PRICE_CHANGED');
    }
}
function checkedCreditPrice(offer, expected) {
    if (offer.credits === null) {
        throw new v1_1.https.HttpsError('failed-precondition', 'MEDIA_CREDIT_PRICE_UNAVAILABLE');
    }
    if ((expected != null || (offer.cents > 0 && (offer.currency !== 'eur' || offer.credits !== offer.cents))) && expected !== offer.credits) {
        throw new v1_1.https.HttpsError('failed-precondition', 'MEDIA_PRICE_CHANGED');
    }
    return offer.credits;
}
function stripeUnitAmount(offer, minimum = 200) {
    if (offer.cents < minimum || (offer.currency === 'jpy' && offer.cents % 100 !== 0)) {
        throw new v1_1.https.HttpsError('failed-precondition', 'Card payment unavailable for this amount');
    }
    return offer.currency === 'jpy' ? offer.cents / 100 : offer.cents;
}
//# sourceMappingURL=mediaPricing.js.map