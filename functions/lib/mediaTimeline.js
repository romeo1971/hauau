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
exports.getMediaTimelineOffers = void 0;
exports.separatePreviewUrl = separatePreviewUrl;
exports.sellerReadyForSales = sellerReadyForSales;
exports.requireReadySeller = requireReadySeller;
exports.publishedItems = publishedItems;
const sellerDisclosure_1 = require("./sellerDisclosure");
const publicAvatarDirectory_1 = require("./publicAvatarDirectory");
const avatarPublication_1 = require("./avatarPublication");
const admin = __importStar(require("firebase-admin"));
const v1_1 = require("firebase-functions/v1");
const mediaPricing_1 = require("./mediaPricing");
const mediaDeletion_1 = require("./mediaDeletion");
function separatePreviewUrl(value, original) {
    if (typeof value !== 'string' || !value || value === original)
        return null;
    const bucket = admin.storage().bucket().name;
    const originalPath = (0, mediaDeletion_1.storageObjectPath)(original, bucket);
    if (originalPath && originalPath === (0, mediaDeletion_1.storageObjectPath)(value, bucket))
        return null;
    try {
        const a = new URL(original), b = new URL(value);
        return a.origin === b.origin && a.pathname === b.pathname ? null : value;
    }
    catch (_a) {
        return null;
    }
}
function epoch(value) {
    if (typeof value === 'number')
        return value;
    if (typeof (value === null || value === void 0 ? void 0 : value.toMillis) === 'function')
        return value.toMillis();
    return typeof value === 'string' ? Date.parse(value) : NaN;
}
function active(p, profile, offset, now = Date.now()) {
    var _a, _b, _c, _d, _e;
    const local = new Date(now + offset * 60000);
    const hour = local.getUTCHours();
    const slot = hour < 3 || hour >= 23 ? 5 : hour < 6 ? 0 : hour < 11 ? 1 : hour < 14 ? 2 : hour < 18 ? 3 : 4;
    const inSlot = (entry) => { var _a; return !((_a = entry.timeSlots) === null || _a === void 0 ? void 0 : _a.length) || entry.timeSlots.map(Number).includes(slot); };
    const specials = (Array.isArray(p.specialSchedules) ? p.specialSchedules : [])
        .filter((e) => e && epoch(e.startDate) <= now && now <= epoch(e.endDate));
    const scheduled = specials.length ? specials.some(inSlot) : p.scheduleMode !== 'special' &&
        Array.isArray(p.weeklySchedules) && p.weeklySchedules.some((e) => e &&
        Number(e.weekday) === (local.getUTCDay() || 7) && inSlot(e));
    if (!scheduled)
        return false;
    const target = (_a = p.targeting) !== null && _a !== void 0 ? _a : {};
    if (target.gender && target.gender !== 'any' && target.gender !== profile.gender)
        return false;
    if (target.matchUserDob) {
        const dob = new Date(epoch((_c = (_b = profile.dob) !== null && _b !== void 0 ? _b : profile.birthDate) !== null && _c !== void 0 ? _c : profile.dateOfBirth));
        if (dob.getUTCMonth() !== local.getUTCMonth() || dob.getUTCDate() !== local.getUTCDate())
            return false;
    }
    const recent = (days, date) => days == null ||
        (typeof days === 'number' && epoch(date) >= now - days * 86400000 && epoch(date) <= now);
    return recent(target.activeWithinDays, (_e = (_d = profile.lastActiveAt) !== null && _d !== void 0 ? _d : profile.lastLoginAt) !== null && _e !== void 0 ? _e : profile.updatedAt) &&
        recent(target.newUserWithinDays, profile.createdAt);
}
async function linkedMedia(tx, avatar, type, id, exact) {
    const types = Object.keys(mediaPricing_1.mediaFolders).filter(t => type == null || t === type);
    const groups = await Promise.all(types.map(async (type) => {
        const docs = await (0, mediaPricing_1.mediaCandidates)(tx, avatar, type, id, exact);
        return docs.map(doc => ({ doc, type }));
    }));
    const matches = groups.flat();
    return matches.length === 1 ? matches[0] : null;
}
function sellerReadyForSales(profile) {
    var _a;
    if (!(profile === null || profile === void 0 ? void 0 : profile.payoutsEnabled) || profile.sellerDisconnecting || !profile.stripeConnectAccountId)
        return false;
    const address = (_a = profile.address) !== null && _a !== void 0 ? _a : {};
    const fullName = [profile.firstName, profile.lastName].filter(Boolean).join(' ');
    const fields = [(profile.businessType === 'company' && (profile.businessName || profile.companyName)) || fullName || profile.displayName || profile.name,
        ...['street', 'postalCode', 'city', 'country'].map(key => (profile.businessType === 'company' && profile['business' + key[0].toUpperCase() + key.slice(1)]) || address[key] || profile[key])];
    return fields.every(value => typeof value === 'string' && value.trim().length > 0);
}
function requireReadySeller(profile) {
    if (!sellerReadyForSales(profile)) {
        throw new v1_1.https.HttpsError('failed-precondition', 'Der Anbieter muss zuerst sein Auszahlungskonto und seine Verkäuferdaten vervollständigen.');
    }
}
/** Only exact, currently published playlist occurrences can expose an offer to a buyer. */
async function publishedItems(tx, uid, avatar, input, wanted) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s, _t;
    const owner = !!uid && avatar.exists && avatar.get('userId') === uid;
    if (avatar.get('deleting') || (!owner && !(0, avatarPublication_1.isLiveAvatar)(avatar)))
        throw new v1_1.https.HttpsError('permission-denied', 'Avatar is private');
    const named = owner ? avatar.data() : (0, publicAvatarDirectory_1.projectPublicAvatar)(avatar.id, avatar.data());
    const avatarName = (named === null || named === void 0 ? void 0 : named.nickname) || (named === null || named === void 0 ? void 0 : named.firstName) || 'Avatar';
    const offset = (_a = input.utcOffsetMinutes) !== null && _a !== void 0 ? _a : 0;
    if (!Number.isInteger(offset) || Math.abs(offset) > 14 * 60)
        throw new v1_1.https.HttpsError('invalid-argument', 'Invalid timezone offset');
    const specified = input.playlistId != null || input.itemId != null;
    if (specified && (!(0, mediaPricing_1.validMediaId)(input.playlistId) || !(0, mediaPricing_1.validMediaId)(input.itemId)))
        throw new v1_1.https.HttpsError('invalid-argument', 'Invalid publication reference');
    const users = avatar.ref.firestore.collection('users');
    const buyer = uid ? users.doc(uid) : null;
    const profile = buyer ? (_b = (await tx.get(buyer)).data()) !== null && _b !== void 0 ? _b : {} : {};
    let sellerReady = false;
    let sellerDisclosure = null;
    if (!wanted) {
        const sellerId = avatar.get('userId');
        if ((0, mediaPricing_1.validMediaId)(sellerId)) {
            const seller = sellerId === uid ? profile : (_c = (await tx.get(users.doc(sellerId))).data()) !== null && _c !== void 0 ? _c : {};
            sellerDisclosure = (0, sellerDisclosure_1.publicSeller)(seller.sellerDisclosure);
            sellerReady = sellerReadyForSales(seller) && !!sellerDisclosure;
        }
    }
    const historical = new Map();
    function remember(row, fallbackId) {
        var _a, _b, _c;
        const id = row.mediaId || fallbackId;
        if (!id)
            return;
        const key = JSON.stringify([(_b = (_a = row.type) !== null && _a !== void 0 ? _a : row.mediaType) !== null && _b !== void 0 ? _b : '', id]);
        const records = (_c = historical.get(key)) !== null && _c !== void 0 ? _c : [];
        records.push(row);
        historical.set(key, records);
    }
    if (!wanted && buyer) {
        for (const table of ['purchased_media', 'moments']) {
            const records = await tx.get(buyer.collection(table).where('avatarId', '==', avatar.id));
            records.docs.forEach(doc => remember({ ...doc.data(), recordedAt: doc.createTime }, table === 'purchased_media' ? doc.id : undefined));
        }
    }
    const collection = avatar.ref.collection('playlists');
    const lists = specified ? [await tx.get(collection.doc(input.playlistId))] : (await tx.get(collection)).docs;
    const result = [];
    const assets = new Map();
    const sources = new Map();
    const aliases = new Map();
    for (const playlist of lists) {
        const p = playlist.data();
        if (!p || p.timelineEnabled === false)
            continue;
        if (owner) {
            const day = new Date(Date.now() + offset * 60000).getUTCDay() || 7;
            if (!Array.isArray(p.weeklySchedules) || !p.weeklySchedules.some((e) => Number(e === null || e === void 0 ? void 0 : e.weekday) === day))
                continue;
        }
        else if (!active(p, profile, offset))
            continue;
        if (!wanted && buyer) {
            const confirmed = await tx.get(playlist.ref.collection('confirmedItems').where('userId', '==', uid));
            confirmed.docs.forEach(doc => remember({ ...doc.data(), recordedAt: doc.createTime }));
        }
        const occurrences = playlist.ref.collection('timelineItems');
        const items = specified ? [await tx.get(occurrences.doc(input.itemId))] : (await tx.get(occurrences.orderBy('order'))).docs;
        for (const snap of items) {
            const item = snap.data();
            if (!item || item.activity === false || !(0, mediaPricing_1.validMediaId)(item.assetId))
                continue;
            const assetRef = playlist.ref.collection('timelineAssets').doc(item.assetId);
            if (!assets.has(assetRef.path))
                assets.set(assetRef.path, (await tx.get(assetRef)).data());
            const asset = assets.get(assetRef.path);
            if (!asset && !owner)
                continue;
            const declaredTypes = [item.type, item.mediaType, asset === null || asset === void 0 ? void 0 : asset.type, asset === null || asset === void 0 ? void 0 : asset.mediaType].filter(t => t != null);
            const type = declaredTypes[0];
            if (declaredTypes.some(t => t !== type))
                continue;
            const documentId = (_d = asset === null || asset === void 0 ? void 0 : asset.mediaDocumentId) !== null && _d !== void 0 ? _d : item.mediaDocumentId;
            const id = (_f = (_e = documentId !== null && documentId !== void 0 ? documentId : asset === null || asset === void 0 ? void 0 : asset.mediaId) !== null && _e !== void 0 ? _e : item.mediaId) !== null && _f !== void 0 ? _f : item.assetId;
            if (!(0, mediaPricing_1.validMediaId)(id))
                continue;
            const exact = documentId != null;
            const sourceKey = JSON.stringify([type, id, exact]);
            if (!sources.has(sourceKey))
                sources.set(sourceKey, await linkedMedia(tx, avatar.ref, type, id, exact));
            const found = sources.get(sourceKey);
            if (!found || (wanted && (found.type !== wanted.mediaType || found.doc.id !== wanted.documentId)))
                continue;
            if (wanted)
                return [true];
            const m = found.doc.data();
            const logical = m.id || found.doc.id;
            const receipts = [...((_g = historical.get(JSON.stringify([found.type, logical]))) !== null && _g !== void 0 ? _g : []),
                ...((_h = historical.get(JSON.stringify(['', logical]))) !== null && _h !== void 0 ? _h : [])];
            let purchased = false;
            for (const receipt of receipts) {
                const known = (0, mediaPricing_1.historicalMatch)(receipt, found.doc.id, (_j = found.doc.createTime) === null || _j === void 0 ? void 0 : _j.toMillis(), [m.url, m.trimOriginalUrl, m.trimSourceUrl, m.cropOriginalUrl, m.cropSourceUrl], found.doc.createTime);
                if (known === true) {
                    purchased = true;
                    break;
                }
                if (known === false)
                    continue;
                const source = receipt.mediaUrl || receipt.originalUrl;
                if (source && receipt.purchasedAt == null && receipt.acquiredAt == null)
                    continue;
                const key = JSON.stringify([found.type, logical]);
                if (!aliases.has(key))
                    aliases.set(key, await (0, mediaPricing_1.mediaCandidates)(tx, avatar.ref, found.type, logical, false));
                if (!source || !aliases.get(key).some(doc => doc.id !== found.doc.id && doc.get('url') === source)) {
                    purchased = true;
                    break;
                }
            }
            if (purchased)
                continue;
            let price;
            try {
                price = (0, mediaPricing_1.mediaPrice)(m, (_l = (_k = avatar.data()) === null || _k === void 0 ? void 0 : _k.globalPricing) === null || _l === void 0 ? void 0 : _l[found.type]);
            }
            catch (error) {
                if (error instanceof v1_1.https.HttpsError && error.code === 'failed-precondition')
                    continue;
                throw error;
            }
            const restricted = !owner && price.cents > 0;
            const thumb = restricted ? separatePreviewUrl(m.thumbUrl, m.url) : (_m = m.thumbUrl) !== null && _m !== void 0 ? _m : null;
            const covers = (Array.isArray(m.coverImages) ? m.coverImages : []).flatMap(c => {
                var _a, _b;
                if (!c)
                    return [];
                if (!restricted)
                    return [c];
                const url = separatePreviewUrl(c.url, m.url), thumbUrl = separatePreviewUrl(c.thumbUrl, m.url);
                return url || thumbUrl ? [{ url: url !== null && url !== void 0 ? url : thumbUrl, thumbUrl: thumbUrl !== null && thumbUrl !== void 0 ? thumbUrl : url, aspectRatio: (_a = c.aspectRatio) !== null && _a !== void 0 ? _a : 1, index: (_b = c.index) !== null && _b !== void 0 ? _b : 0 }] : [];
            });
            const url = owner || !price.cents ? m.url : found.type === 'image' ? thumb : '';
            result.push({ playlistId: playlist.id, itemId: snap.id, order: (_o = item.order) !== null && _o !== void 0 ? _o : 0,
                avatarName,
                sellerReady, ...(price.cents > 0 && sellerDisclosure && { sellerDisclosure }),
                minDropdown: (typeof item.delaySec === 'number' && item.delaySec > 0
                    ? Math.max(1, Math.round(item.delaySec / 60)) : (_q = (_p = item.minDropdown) !== null && _p !== void 0 ? _p : item.minutes) !== null && _q !== void 0 ? _q : 1), timelineLoop: p.timelineLoop === true,
                timelineShowAsDuration: p.timelineShowAsDuration === true, documentId: found.doc.id,
                media: { id: m.id || found.doc.id, avatarId: avatar.id, type: found.type,
                    url: url || '', thumbUrl: thumb, originalFileName: (_r = m.originalFileName) !== null && _r !== void 0 ? _r : null,
                    aspectRatio: (_s = m.aspectRatio) !== null && _s !== void 0 ? _s : null, durationMs: (_t = m.durationMs) !== null && _t !== void 0 ? _t : null,
                    coverImages: covers, price: price.price, currency: price.currency, creditPriceEurCents: price.credits,
                    isFree: price.cents === 0 } });
        }
    }
    return result.sort((a, b) => a.order - b.order);
}
exports.getMediaTimelineOffers = v1_1.https.onCall(async (data, context) => {
    var _a, _b, _c, _d, _e;
    if (!(0, mediaPricing_1.validMediaId)(data === null || data === void 0 ? void 0 : data.avatarId))
        throw new v1_1.https.HttpsError('invalid-argument', 'Invalid avatar');
    const uid = ((_c = (_b = (_a = context.auth) === null || _a === void 0 ? void 0 : _a.token) === null || _b === void 0 ? void 0 : _b.firebase) === null || _c === void 0 ? void 0 : _c.sign_in_provider) === 'anonymous' ? null : (_e = (_d = context.auth) === null || _d === void 0 ? void 0 : _d.uid) !== null && _e !== void 0 ? _e : null;
    const db = admin.firestore();
    return db.runTransaction(async (tx) => publishedItems(tx, uid, await tx.get(db.collection('avatars').doc(data.avatarId)), data), { readOnly: true });
});
//# sourceMappingURL=mediaTimeline.js.map