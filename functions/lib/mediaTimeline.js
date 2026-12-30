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
exports.hasTimelineAudioSource = hasTimelineAudioSource;
exports.separatePreviewUrl = separatePreviewUrl;
exports.timelineCoverImages = timelineCoverImages;
exports.timelineScheduleActive = timelineScheduleActive;
exports.sellerReadyForSales = sellerReadyForSales;
exports.requireReadySeller = requireReadySeller;
exports.publishedItems = publishedItems;
const sellerDisclosure_1 = require("./sellerDisclosure");
const mediaBuyerAccess_1 = require("./mediaBuyerAccess");
const directChargeAccount_1 = require("./directChargeAccount");
const sellerFees_1 = require("./sellerFees");
const publicAvatarDirectory_1 = require("./publicAvatarDirectory");
const avatarAccess_1 = require("./avatarAccess");
const admin = __importStar(require("firebase-admin"));
const v1_1 = require("firebase-functions/v1");
const mediaPricing_1 = require("./mediaPricing");
const mediaMusicLicense_1 = require("./mediaMusicLicense");
const mediaDeletion_1 = require("./mediaDeletion");
const mediaMoment_1 = require("./mediaMoment");
const mediaDelivery_1 = require("./mediaDelivery");
const avatarPublication_1 = require("./avatarPublication");
const galleryStorageTier_1 = require("./galleryStorageTier");
// The avatar publishes a bounded audio sample by scheduling this exact file.
// Sale and campaign permissions are evaluated independently.
function hasTimelineAudioSource(offer) {
    return offer.mediaType === 'audio' && !!admin.app().options.storageBucket &&
        !!(0, mediaMoment_1.sourcePath)(offer, offer.mediaUrl);
}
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
function timelineCoverImages(covers, original, restricted) {
    if (!Array.isArray(covers))
        return [];
    return covers.flatMap(c => {
        var _a, _b;
        if (!c)
            return [];
        if (!restricted)
            return [c];
        const url = separatePreviewUrl(c.url, original), thumbUrl = separatePreviewUrl(c.thumbUrl, original);
        return url || thumbUrl ? [{ url: url !== null && url !== void 0 ? url : thumbUrl, thumbUrl: thumbUrl !== null && thumbUrl !== void 0 ? thumbUrl : url, aspectRatio: (_a = c.aspectRatio) !== null && _a !== void 0 ? _a : 1, index: (_b = c.index) !== null && _b !== void 0 ? _b : 0 }] : [];
    });
}
function epoch(value) {
    if (typeof value === 'number')
        return value;
    if (typeof (value === null || value === void 0 ? void 0 : value.toMillis) === 'function')
        return value.toMillis();
    return typeof value === 'string' ? Date.parse(value) : NaN;
}
function timelineScheduleActive(p, profile, offset, now = Date.now()) {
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
        // Keep historical instants unchanged. Only a tag for this exact write
        // records the calendar day picked in the original local timezone.
        const tag = profile.dobCalendar;
        const tagged = Number.isSafeInteger(profile.dob) && (tag === null || tag === void 0 ? void 0 : tag.source) === profile.dob &&
            Number.isSafeInteger(tag.utcDay) && tag.utcDay % 86400000 === 0;
        const dob = new Date(tagged ? tag.utcDay : epoch((_c = (_b = profile.dob) !== null && _b !== void 0 ? _b : profile.birthDate) !== null && _c !== void 0 ? _c : profile.dateOfBirth));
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
async function readDocuments(tx, refs) {
    const pending = [...refs.values()];
    const documents = [];
    for (let start = 0; start < pending.length; start += 100) {
        documents.push(...await tx.getAll(...pending.slice(start, start + 100)));
    }
    return documents;
}
function mediaLink(item, asset) {
    var _a, _b, _c;
    const types = [item.type, item.mediaType, asset === null || asset === void 0 ? void 0 : asset.type, asset === null || asset === void 0 ? void 0 : asset.mediaType].filter(t => t != null);
    const type = types[0];
    if (types.some(t => t !== type))
        return null;
    const documentId = (_a = asset === null || asset === void 0 ? void 0 : asset.mediaDocumentId) !== null && _a !== void 0 ? _a : item.mediaDocumentId;
    const id = (_c = (_b = documentId !== null && documentId !== void 0 ? documentId : asset === null || asset === void 0 ? void 0 : asset.mediaId) !== null && _b !== void 0 ? _b : item.mediaId) !== null && _c !== void 0 ? _c : item.assetId;
    if (!(0, mediaPricing_1.validMediaId)(id))
        return null;
    const exact = documentId != null;
    return { type, id, exact, key: JSON.stringify([type, id, exact]) };
}
function sellerReadyForSales(profile) {
    var _a, _b;
    if (!(0, sellerFees_1.hasSellerFeeConsent)(profile))
        return false;
    if (((_a = profile === null || profile === void 0 ? void 0 : profile.sellerDeclaration) === null || _a === void 0 ? void 0 : _a.version) !== 'seller-professional-v1' || !profile.payoutsEnabled || profile.sellerDisconnecting || !profile.stripeConnectAccountId)
        return false;
    return ((_b = (0, sellerDisclosure_1.publicSeller)(profile.sellerDisclosure)) === null || _b === void 0 ? void 0 : _b.kind) === 'trader';
}
function requireReadySeller(profile, offer) {
    if (!offer.saleRights)
        throw new v1_1.https.HttpsError('failed-precondition', 'Die Verkaufsrechte für diese Datei müssen bestätigt werden.');
    if (!sellerReadyForSales(profile)) {
        throw new v1_1.https.HttpsError('failed-precondition', 'Der Anbieter muss zuerst sein Auszahlungskonto und seine Verkäuferdaten vervollständigen.');
    }
}
const pageSize = 8;
const listConcurrency = 8;
async function timelineRows(tx, query) {
    const rows = [];
    const batchSize = 100;
    for (;;) {
        const batch = await tx.get(query.limit(batchSize));
        rows.push(...batch.docs);
        if (batch.size < batchSize)
            return rows;
        query = query.startAfter(batch.docs[batch.size - 1]);
    }
}
const compareId = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));
// Resolve the cursor's playlist from the same snapshot as the items. Keep
// targeting data off the public cursor, including for older callers.
function timelineOrder(lists) {
    const priorities = new Map(lists.map(list => {
        const raw = list.get('priority');
        const value = typeof raw === 'string' && /^[+-]?\d+$/.test(raw.trim()) ? Number(raw) : raw;
        return [list.id, Number.isFinite(value) ? Math.trunc(value) : 0];
    }));
    const compareLists = (a, b) => { var _a, _b; return ((_a = priorities.get(b)) !== null && _a !== void 0 ? _a : 0) - ((_b = priorities.get(a)) !== null && _b !== void 0 ? _b : 0) || compareId(a, b); };
    const compareItems = (a, b) => a.order - b.order || compareLists(a.playlistId, b.playlistId) || compareId(a.itemId, b.itemId);
    return { compareLists, compareItems };
}
async function firstOccurrences(tx, lists, page, order) {
    var _a;
    const after = page.after;
    async function candidates(list) {
        let query = list.ref.collection('timelineItems').orderBy('order').orderBy(admin.firestore.FieldPath.documentId());
        if (after) {
            const side = order.compareLists(list.id, after.playlistId);
            if (side === 0)
                query = query.startAfter(after.order, after.itemId);
            else if (side < 0)
                query = query.startAfter(after.order);
            else
                query = query.startAt(after.order);
        }
        return (await tx.get(query.limit(pageSize + 1))).docs.map(doc => ({
            doc, cursor: { order: doc.get('order'), playlistId: list.id, itemId: doc.id },
        }));
    }
    const ordered = [];
    for (let i = 0; i < lists.length; i += listConcurrency) {
        const groups = await Promise.all(lists.slice(i, i + listConcurrency).map(candidates));
        ordered.push(...groups.flat());
        ordered.sort((a, b) => order.compareItems(a.cursor, b.cursor));
        // Keep one extra occurrence across all batches to detect the next page.
        ordered.splice(pageSize + 1);
    }
    if (ordered.length > pageSize)
        page.next = ordered[pageSize - 1].cursor;
    const byList = new Map();
    for (const { doc, cursor } of ordered.slice(0, pageSize)) {
        const docs = (_a = byList.get(cursor.playlistId)) !== null && _a !== void 0 ? _a : [];
        docs.push(doc);
        byList.set(cursor.playlistId, docs);
    }
    return byList;
}
/** Only currently published occurrences can expose an offer to a buyer. */
async function publishedItems(tx, uid, avatar, input, wanted, page, use) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s;
    const owner = !!uid && avatar.exists && avatar.get('userId') === uid;
    const access = await (0, avatarAccess_1.assertAvatarViewer)(tx, avatar, uid);
    const named = owner || avatar.get('isPublic') !== true ? avatar.data() : (0, publicAvatarDirectory_1.projectPublicAvatar)(avatar.id, avatar.data());
    const avatarName = access === 'passwordless' ? (0, avatarAccess_1.guestGalleryName)(avatar) : (named === null || named === void 0 ? void 0 : named.nickname) || (named === null || named === void 0 ? void 0 : named.firstName) || 'Avatar';
    const offset = (_a = input.utcOffsetMinutes) !== null && _a !== void 0 ? _a : 0;
    if (!Number.isInteger(offset) || Math.abs(offset) > 14 * 60)
        throw new v1_1.https.HttpsError('invalid-argument', 'Invalid timezone offset');
    const specified = input.playlistId != null || input.itemId != null;
    if (specified && (!(0, mediaPricing_1.validMediaId)(input.playlistId) || !(0, mediaPricing_1.validMediaId)(input.itemId)))
        throw new v1_1.https.HttpsError('invalid-argument', 'Invalid publication reference');
    const users = avatar.ref.firestore.collection('users');
    const buyer = uid ? users.doc(uid) : null;
    const collection = avatar.ref.collection('playlists');
    const [buyerDoc, lists] = await Promise.all([
        buyer ? tx.get(buyer) : null,
        specified ? tx.get(collection.doc(input.playlistId)).then(p => [p]) :
            timelineRows(tx, collection.orderBy(admin.firestore.FieldPath.documentId()).select('priority', 'timelineEnabled', 'weeklySchedules', 'specialSchedules', 'scheduleMode', 'targeting', 'timelineLoop', 'timelineShowAsDuration')),
    ]);
    const profile = (_b = buyerDoc === null || buyerDoc === void 0 ? void 0 : buyerDoc.data()) !== null && _b !== void 0 ? _b : {};
    const now = Date.now();
    const day = new Date(now + offset * 60000).getUTCDay() || 7;
    const eligible = lists.filter(playlist => {
        const p = playlist.data();
        if (!p || p.timelineEnabled === false)
            return false;
        return owner ? Array.isArray(p.weeklySchedules) && p.weeklySchedules.some((e) => Number(e === null || e === void 0 ? void 0 : e.weekday) === day)
            : timelineScheduleActive(p, profile, offset, now);
    });
    if (!eligible.length)
        return [];
    const order = timelineOrder(lists);
    const window = page ? await firstOccurrences(tx, eligible, page, order) : null;
    if ((window === null || window === void 0 ? void 0 : window.size) === 0)
        return [];
    const historical = new Map();
    const orderAccess = new Map();
    const addedReceipts = [];
    function remember(row, fallbackId) {
        var _a, _b, _c;
        const id = row.mediaId || fallbackId;
        if (!id)
            return;
        const key = JSON.stringify([(_b = (_a = row.type) !== null && _a !== void 0 ? _a : row.mediaType) !== null && _b !== void 0 ? _b : '', id]);
        const records = (_c = historical.get(key)) !== null && _c !== void 0 ? _c : [];
        records.push(row);
        addedReceipts.push(row);
        historical.set(key, records);
    }
    const sellerId = avatar.get('userId');
    const seller = !wanted && (0, mediaPricing_1.validMediaId)(sellerId) && sellerId !== uid ? tx.get(users.doc(sellerId)) : buyerDoc;
    const history = !wanted && !page && buyer ? ['purchased_media', 'moments'].map(async (table) => {
        const records = await timelineRows(tx, buyer.collection(table).where('avatarId', '==', avatar.id));
        for (const doc of records)
            remember({ ...doc.data(), ...(table === 'moments' && { momentId: doc.id }), recordedAt: doc.createTime, recordId: doc.id }, table === 'purchased_media' ? doc.id : undefined);
    }) : [];
    const sellerTerms = Promise.resolve(seller).then(doc => {
        const data = !wanted && (0, mediaPricing_1.validMediaId)(sellerId) ? doc === null || doc === void 0 ? void 0 : doc.data() : undefined;
        const sellerDisclosure = (0, sellerDisclosure_1.publicSeller)(data === null || data === void 0 ? void 0 : data.sellerDisclosure);
        return { sellerDisclosure, sellerReady: !!sellerDisclosure && sellerReadyForSales(data),
            directReady: (0, directChargeAccount_1.isDirectChargeProfile)(data) && (data === null || data === void 0 ? void 0 : data.stripeConnectStatus) === 'active' };
    });
    const details = Promise.all([sellerTerms, ...history]);
    const result = [];
    const sources = new Map();
    const deadlines = new Map();
    const aliases = new Map();
    const confirmationLists = [];
    async function readConfirmations() {
        while (confirmationLists.length) {
            const confirmed = await Promise.all(confirmationLists.splice(0, listConcurrency).map(ref => timelineRows(tx, ref.collection('confirmedItems').where('userId', '==', uid))));
            for (const docs of confirmed) {
                docs.forEach(doc => remember({ ...doc.data(), recordedAt: doc.createTime }));
            }
        }
    }
    for (const playlist of eligible) {
        if (!wanted && buyer)
            confirmationLists.push(playlist.ref);
        const pageItems = window === null || window === void 0 ? void 0 : window.get(playlist.id);
        if (window && !pageItems)
            continue;
        const p = playlist.data();
        const occurrences = playlist.ref.collection('timelineItems');
        const [[{ sellerDisclosure, sellerReady, directReady }], , items] = await Promise.all([details,
            readConfirmations(), pageItems !== null && pageItems !== void 0 ? pageItems : (specified ? tx.get(occurrences.doc(input.itemId)).then(doc => [doc]) : timelineRows(tx, occurrences.orderBy('order'))),
        ]);
        const assetRefs = new Map();
        for (const snap of items) {
            const item = snap.data();
            if (!item || item.activity === false || !(0, mediaPricing_1.validMediaId)(item.assetId))
                continue;
            assetRefs.set(item.assetId, playlist.ref.collection('timelineAssets').doc(item.assetId));
        }
        const assets = new Map((wanted ? [] : await readDocuments(tx, assetRefs)).map(doc => [doc.id, doc.data()]));
        const mediaRefs = new Map();
        const links = new Map();
        if (!wanted)
            for (const snap of items) {
                const item = snap.data();
                if (!item || item.activity === false || !assetRefs.has(item.assetId))
                    continue;
                const asset = assets.get(item.assetId);
                const link = asset || owner ? mediaLink(item, asset) : null;
                links.set(snap.id, link);
                if ((link === null || link === void 0 ? void 0 : link.exact) && Object.prototype.hasOwnProperty.call(mediaPricing_1.mediaFolders, link.type) && !sources.has(link.key)) {
                    mediaRefs.set(link.key, avatar.ref.collection(mediaPricing_1.mediaFolders[link.type]).doc(link.id));
                }
            }
        const direct = new Map((await readDocuments(tx, mediaRefs)).map(doc => [doc.ref.path, doc]));
        async function resolve(link) {
            if (!sources.has(link.key)) {
                const ref = mediaRefs.get(link.key);
                const doc = ref && direct.get(ref.path);
                const found = doc ? (doc.exists ? { doc, type: link.type } : null)
                    : await linkedMedia(tx, avatar.ref, link.type, link.id, link.exact);
                sources.set(link.key, found);
            }
            const found = sources.get(link.key);
            if (!found || (wanted && (found.type !== wanted.mediaType || found.doc.id !== wanted.documentId)))
                return null;
            // Only a server-side reservation may bypass the storage check on a sale.
            if ((wanted ? use === 'reserved' : owner) || found.doc.get('storageTier') !== 'premium')
                return found;
            const account = found.doc.get('storageTierOwner');
            if (!deadlines.has(account))
                deadlines.set(account, (0, galleryStorageTier_1.premiumDeadline)(found.doc, tx));
            return await deadlines.get(account) > Date.now() ? found : null;
        }
        if (page && buyer) {
            const unique = new Map([...links.values()].filter(link => !!link).map(link => [link.key, link]));
            const found = await Promise.all([...unique.values()].map(resolve));
            const ids = [...new Set(found.flatMap(media => media ? [media.doc.get('id') || media.doc.id] : []))];
            if (ids.length) {
                const owned = buyer.collection('purchased_media');
                const oldIds = ids.filter(mediaPricing_1.validMediaId);
                const receipts = await Promise.all([
                    tx.get(owned.where('mediaId', 'in', ids)),
                    tx.get(buyer.collection('moments').where('mediaId', 'in', ids)),
                    oldIds.length ? tx.get(owned.where(admin.firestore.FieldPath.documentId(), 'in', oldIds)) : null,
                ]);
                const seen = new Set();
                for (const q of receipts)
                    for (const doc of (_c = q === null || q === void 0 ? void 0 : q.docs) !== null && _c !== void 0 ? _c : []) {
                        if (doc.get('avatarId') !== avatar.id || seen.has(doc.ref.path))
                            continue;
                        seen.add(doc.ref.path);
                        remember({ ...doc.data(), ...(doc.ref.parent.id === 'moments' && { momentId: doc.id }), recordedAt: doc.createTime, recordId: doc.id }, doc.ref.parent.id === 'purchased_media' ? doc.id : undefined);
                    }
            }
        }
        if (uid && addedReceipts.length)
            await (0, mediaBuyerAccess_1.readPurchaseAccess)(tx, addedReceipts.splice(0), orderAccess, uid);
        for (const snap of items) {
            const item = snap.data();
            if (!item || item.activity === false || !assetRefs.has(item.assetId))
                continue;
            let link = links.get(snap.id);
            if (wanted) {
                if (!assets.has(item.assetId))
                    assets.set(item.assetId, (await tx.get(assetRefs.get(item.assetId))).data());
                const asset = assets.get(item.assetId);
                link = asset || owner ? mediaLink(item, asset) : null;
            }
            if (!link)
                continue;
            const found = await resolve(link);
            if (!found)
                continue;
            if (wanted)
                return [true];
            const m = found.doc.data();
            const logical = m.id || found.doc.id;
            const receipts = [...((_d = historical.get(JSON.stringify([found.type, logical]))) !== null && _d !== void 0 ? _d : []),
                ...((_e = historical.get(JSON.stringify(['', logical]))) !== null && _e !== void 0 ? _e : [])];
            let purchased = false;
            for (const receipt of receipts) {
                if (await (0, mediaBuyerAccess_1.revokedPurchase)(tx, receipt, receipt.recordId, orderAccess))
                    continue;
                const known = (0, mediaPricing_1.historicalMatch)(receipt, found.doc.id, (_f = found.doc.createTime) === null || _f === void 0 ? void 0 : _f.toMillis(), [m.url, ...(((_g = m.downloadRotation) === null || _g === void 0 ? void 0 : _g.current) === m.url ? [(_h = m.downloadRotation) === null || _h === void 0 ? void 0 : _h.original] : []),
                    m.trimOriginalUrl, m.trimSourceUrl, m.cropOriginalUrl, m.cropSourceUrl], found.doc.createTime);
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
                price = (0, mediaPricing_1.mediaPrice)(m, (_k = (_j = avatar.data()) === null || _j === void 0 ? void 0 : _j.globalPricing) === null || _k === void 0 ? void 0 : _k[found.type]);
            }
            catch (error) {
                if (error instanceof v1_1.https.HttpsError && error.code === 'failed-precondition')
                    continue;
                throw error;
            }
            const bundleOnly = (0, mediaPricing_1.isBundleOnly)(m);
            let rights = { musicTdmReserved: false, licensedDownload: false };
            let previewOnly = false;
            let metadataOnly = false;
            if (!owner) {
                if (typeof m.url !== 'string' || !m.url)
                    continue;
                const offer = (0, mediaPricing_1.storedMediaOffer)(avatar, found.doc, found.type, price);
                const publicRights = await (0, mediaMusicLicense_1.publicMusicOffer)(tx, offer, bundleOnly);
                if (publicRights) {
                    rights = publicRights;
                }
                else {
                    const sample = hasTimelineAudioSource(offer) ||
                        (found.type !== 'document' && !!admin.app().options.storageBucket && !!(0, mediaMoment_1.sourcePath)(offer, offer.mediaUrl) &&
                            (m.musicRights == null || !!offer.musicRights) && await (0, mediaMusicLicense_1.permitsMusicSample)(offer));
                    if (!sample && !page)
                        continue;
                    metadataOnly = !sample;
                    previewOnly = true;
                }
            }
            const restricted = !owner && (price.cents > 0 || bundleOnly || previewOnly);
            const thumb = metadataOnly ? null : restricted ? separatePreviewUrl(m.thumbUrl, m.url) : (_l = m.thumbUrl) !== null && _l !== void 0 ? _l : null;
            const covers = metadataOnly ? [] : timelineCoverImages(m.coverImages, m.url, restricted);
            const url = !restricted ? m.url : found.type === 'image' ? thumb : '';
            result.push({ playlistId: playlist.id, itemId: snap.id, order: (_m = item.order) !== null && _m !== void 0 ? _m : 0,
                avatarName, sellerKey: (0, mediaPricing_1.mediaKey)(['storefront', sellerId]), ...(rights.licensedDownload && { licensedDownload: true }), ...(rights.musicTdmReserved && { musicTdmReserved: true }),
                ...(metadataOnly && { metadataOnly: true }),
                ...(bundleOnly && { bundleOnly }), ...(previewOnly && { previewOnly }), sellerReady: !previewOnly && !bundleOnly && (!price.cents || (sellerReady && (0, mediaPricing_1.hasSaleRights)(m, sellerId))),
                cardSellerReady: !previewOnly && !bundleOnly && sellerReady && directReady && (0, mediaPricing_1.hasSaleRights)(m, sellerId), ...(price.cents > 0 && sellerDisclosure && { sellerDisclosure }),
                minDropdown: (typeof item.delaySec === 'number' && item.delaySec > 0
                    ? Math.max(1, Math.round(item.delaySec / 60)) : (_p = (_o = item.minDropdown) !== null && _o !== void 0 ? _o : item.minutes) !== null && _p !== void 0 ? _p : 1), timelineLoop: p.timelineLoop !== false,
                timelineShowAsDuration: p.timelineShowAsDuration === true, documentId: found.doc.id,
                media: { id: m.id || found.doc.id, avatarId: avatar.id, type: found.type,
                    ...(0, mediaPricing_1.releaseDetails)(m), ...(bundleOnly && { bundleOnly }), ...(rights.musicTdmReserved && { musicTdmReserved: true }),
                    url: url || '', thumbUrl: thumb, originalFileName: (_q = m.originalFileName) !== null && _q !== void 0 ? _q : null,
                    aspectRatio: (_r = m.aspectRatio) !== null && _r !== void 0 ? _r : null, durationMs: (_s = m.durationMs) !== null && _s !== void 0 ? _s : null,
                    coverImages: covers, price: price.price, currency: price.currency, creditPriceEurCents: rights.licensedDownload ? null : price.credits,
                    isFree: price.cents === 0 } });
        }
    }
    return result.sort(order.compareItems);
}
exports.getMediaTimelineOffers = v1_1.https.onCall(async (data, context) => {
    var _a, _b, _c, _d, _e;
    if (!(0, mediaPricing_1.validMediaId)(data === null || data === void 0 ? void 0 : data.avatarId))
        throw new v1_1.https.HttpsError('invalid-argument', 'Invalid avatar');
    const uid = data.embed === true || ((_c = (_b = (_a = context.auth) === null || _a === void 0 ? void 0 : _a.token) === null || _b === void 0 ? void 0 : _b.firebase) === null || _c === void 0 ? void 0 : _c.sign_in_provider) === 'anonymous' ? null : (_e = (_d = context.auth) === null || _d === void 0 ? void 0 : _d.uid) !== null && _e !== void 0 ? _e : null;
    const db = admin.firestore();
    const after = data.after;
    if (data.paged === true && (data.playlistId != null || data.itemId != null ||
        (after != null && (!Number.isFinite(after.order) || !(0, mediaPricing_1.validMediaId)(after.playlistId) || !(0, mediaPricing_1.validMediaId)(after.itemId))))) {
        throw new v1_1.https.HttpsError('invalid-argument', 'Invalid timeline page');
    }
    const { items, next, publicOwner, deadline } = await db.runTransaction(async (tx) => {
        var _a;
        const avatar = await tx.get(db.collection('avatars').doc(data.avatarId));
        const deadline = data.embed === true ? await (0, avatarPublication_1.privateChatDeadline)(avatar, tx) : undefined;
        if (deadline !== undefined && deadline <= Date.now()) {
            throw new v1_1.https.HttpsError('permission-denied', 'Avatar unavailable.');
        }
        const page = data.paged === true ? { after } : undefined;
        const items = await publishedItems(tx, uid, avatar, data, undefined, page);
        const publicOwner = (0, avatarPublication_1.isLiveAvatar)(avatar) && avatar.get('userId') !== uid ? avatar.get('userId') : null;
        return { items, next: (_a = page === null || page === void 0 ? void 0 : page.next) !== null && _a !== void 0 ? _a : null, publicOwner, deadline };
    }, { readOnly: true });
    // Only rewrite the final visitor response, never the canonical offer used for
    // eligibility, receipts or fulfillment. Restricted rows have no public source.
    if (publicOwner) {
        const rows = items.filter(({ media }) => media.isFree && !media.bundleOnly && media.url &&
            (media.type === 'audio' || media.type === 'video'));
        const config = rows.length && await (0, mediaDelivery_1.deliverySettings)();
        if (config)
            for (const { media } of rows) {
                media.url = (0, mediaDelivery_1.publicMediaUrl)(config, data.avatarId, publicOwner, media.type, media.url, deadline);
            }
    }
    return data.paged === true ? { items, next } : items;
});
//# sourceMappingURL=mediaTimeline.js.map