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
exports.ghostLabelAction = exports.ghostRelease = exports.neutralName = void 0;
exports.cashWhiteLabel = cashWhiteLabel;
exports.redeemWhiteLabel = redeemWhiteLabel;
exports.revealGhostLabels = revealGhostLabels;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const campaignCatalog_1 = require("./campaignCatalog");
const avatarPublication_1 = require("./avatarPublication");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const mediaPricing_1 = require("./mediaPricing");
const mediaMusicLicense_1 = require("./mediaMusicLicense");
const mediaMoment_1 = require("./mediaMoment");
const mediaTimeline_1 = require("./mediaTimeline");
const ghostMedia_1 = require("./ghostMedia");
const libraryDelivery_1 = require("./libraryDelivery");
const ghostWallet_1 = require("./ghostWallet");
const invoiceBasis_1 = require("./invoiceBasis");
const mediaBuyerAccess_1 = require("./mediaBuyerAccess");
const galleryStorageTier_1 = require("./galleryStorageTier");
const db = () => admin.firestore();
const config = () => db().doc('campaignSettings/ghostAvatar');
const labels = () => db().collection('ghostSubmissions');
const listings = () => db().collection('ghostListings');
const queue = () => db().collection('ghostRevealQueue');
const invalid = () => new https_1.HttpsError('invalid-argument', 'Ungültige White-Label-Angaben.');
const unavailable = () => new https_1.HttpsError('failed-precondition', 'White Label nicht verfügbar.');
const denied = () => new https_1.HttpsError('permission-denied', 'Keine Berechtigung.');
const nowStamp = () => admin.firestore.FieldValue.serverTimestamp();
const documentOrder = () => admin.firestore.FieldPath.documentId();
const neutralName = (id) => 'GHOST – White Label #' + id;
exports.neutralName = neutralName;
function id(value) { if (!(0, mediaPricing_1.validMediaId)(value))
    throw invalid(); return value; }
function privateText(value) { if (typeof value !== 'string' || !value.trim() || value.length > 250)
    throw invalid(); return value.trim(); }
async function live(tx, avatarId) {
    const [setting, avatar] = await tx.getAll(config(), db().collection('avatars').doc(id(avatarId)));
    if (setting.get('avatarId') !== avatar.id || setting.get('ownerId') !== avatar.get('userId') ||
        !avatar.get('ghostGallery') || !(0, avatarPublication_1.isLiveAvatar)(avatar))
        throw unavailable();
}
async function source(tx, ref, uid, expected, exclusive, cash, forPublication, use) {
    var _a, _b, _c, _d, _e;
    if (exclusive === void 0) { exclusive = true; }
    if (cash === void 0) { cash = (_a = expected === null || expected === void 0 ? void 0 : expected.cashCents) !== null && _a !== void 0 ? _a : 0; }
    if (forPublication === void 0) { forPublication = false; }
    const offer = await (0, mediaPricing_1.readMediaOffer)(tx, ref, use);
    if (offer.sellerId !== uid || offer.avatar.get('deleting') || !offer.releaseRights || offer.bundleOnly)
        throw unavailable();
    const path = (0, mediaMoment_1.sourcePath)(offer, offer.mediaUrl);
    if (!path)
        throw unavailable();
    const generation = String((await admin.storage().bucket().file(path).getMetadata())[0].generation);
    const version = (0, mediaPricing_1.sourceVersion)(offer);
    if (expected && (expected.version !== version || expected.generation !== generation))
        throw unavailable();
    if (cash) {
        if (offer.currency !== 'eur' || offer.cents !== cash || cash < 50)
            throw unavailable();
        (0, mediaTimeline_1.requireReadySeller)((await tx.get(db().doc('users/' + uid))).data(), offer);
    }
    const directCountries = (0, mediaMusicLicense_1.directSaleTerritories)(offer.musicRights);
    const licensedDownload = !!directCountries || (0, mediaMusicLicense_1.needsMusicTariff)((_b = offer.musicRights) === null || _b === void 0 ? void 0 : _b.kind);
    let license = null;
    try {
        license = await (0, mediaMusicLicense_1.quoteMusicLicense)(tx, [offer], { buyerId: null, grossCents: cash, currency: 'eur', method: cash ? 'stripe' : 'free', bundle: false, generation, platformMerchant: !!cash });
    }
    catch (error) {
        // Editorial approval may precede the tariff. Public availability and every purchase recheck the actual rights.
        if (!forPublication || !cash || !licensedDownload || !offer.saleRights ||
            ((_c = error.details) === null || _c === void 0 ? void 0 : _c.reason) !== 'music_license')
            throw error;
    }
    const checked = { generation, version, path, name: offer.mediaName, type: offer.mediaType, license, licensedDownload, directCountries, declarationId: (_d = offer.musicRights) === null || _d === void 0 ? void 0 : _d.receiptId, explicitContent: offer.explicitContent === true };
    if (!exclusive)
        return checked;
    const campaigns = await tx.get(db().collection('ownerCampaigns').where('owners', 'array-contains', uid).select('items', 'candidates', 'published', 'confirmed'));
    if (campaigns.docs.some(c => {
        var _a, _b, _c;
        return (c.get('published') || ((_a = c.get('confirmed')) === null || _a === void 0 ? void 0 : _a.includes(uid))) &&
            [...((_b = c.get('items')) !== null && _b !== void 0 ? _b : []), ...((_c = c.get('candidates')) !== null && _c !== void 0 ? _c : [])].some(item => item.version === version);
    }))
        throw unavailable();
    const circles = await tx.get(offer.avatar.ref.collection('circles').where('active', '==', true).select('posts'));
    if (circles.docs.some(c => { var _a; return (_a = c.get('posts')) === null || _a === void 0 ? void 0 : _a.some((p) => p.type === offer.mediaType && p.documentId === offer.documentId); }))
        throw unavailable();
    if ((0, avatarPublication_1.isLiveAvatar)(offer.avatar)) {
        const profile = offer.avatar.data();
        if ([profile.avatarImageUrl, (_e = profile.training) === null || _e === void 0 ? void 0 : _e.heroVideoUrl, ...(Array.isArray(profile.imageUrls) ? profile.imageUrls : []).filter((url) => { var _a, _b; return (_b = (_a = profile.imageTimeline) === null || _a === void 0 ? void 0 : _a.explorerVisible) === null || _b === void 0 ? void 0 : _b[url]; })].includes(offer.mediaUrl) ||
            (await (0, mediaTimeline_1.publishedItems)(tx, null, offer.avatar, {}, offer)).length)
            throw unavailable();
    }
    return checked;
}
async function submit(uid, d) {
    var _a;
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(d.requestId) || d.rights !== true ||
        !Number.isSafeInteger(d.points) || d.points < 1 || !Number.isInteger(d.weeks) || d.weeks < 1 || d.weeks > 4 ||
        !Number.isSafeInteger(d.releaseAt) || d.releaseAt < Date.now() ||
        !Number.isInteger(d.offset) || Math.abs(d.offset) > 840)
        throw invalid();
    const artist = privateText(d.artist), title = privateText(d.title);
    const neutralText = (_a = d.neutralText) !== null && _a !== void 0 ? _a : '';
    if (typeof neutralText !== 'string' || neutralText.length > 130000)
        throw invalid();
    const input = { avatarId: id(d.avatarId), documentId: id(d.documentId), mediaId: id(d.mediaId), mediaType: d.mediaType };
    const row = labels().doc((0, mediaPricing_1.mediaKey)([uid, d.requestId]).slice(0, 24));
    return db().runTransaction(async (tx) => {
        const prior = await tx.get(row);
        if (prior.exists)
            return { id: row.id };
        const cashCents = d.cashRights === true ? d.expectedCents : 0;
        if (d.cashRights === true && (!Number.isSafeInteger(cashCents) || cashCents < 50))
            throw invalid();
        const file = await source(tx, input, uid, undefined, true, cashCents, true);
        tx.create(row, { input, sellerId: uid, artist, title, neutralText, releaseAt: d.releaseAt, offset: d.offset,
            startAt: d.releaseAt - d.weeks * 7 * 86400000, points: d.points, version: file.version, generation: file.generation,
            ...(cashCents && { cashCents, creditEligible: !file.licensedDownload }), state: 'submitted', rights: { uid, version: file.version, generation: file.generation, acceptedAt: nowStamp(), terms: cashCents ? 'ghost-platform-resale-v1' : 'ghost-exclusive-free-v1' }, createdAt: Date.now() });
        return { id: row.id };
    });
}
async function manage(uid, d) {
    var _a;
    if (await (0, campaignCatalog_1.campaignRole)(uid) !== 'principal')
        throw denied();
    if (d.action === 'desk') {
        const [owned, setting] = await Promise.all([db().collection('avatars').where('userId', '==', uid).get(), config().get()]);
        let q = labels().orderBy(documentOrder()).limit(31);
        if (d.after)
            q = q.startAfter(id(d.after));
        const rows = (await q.get()).docs;
        return { avatarId: (_a = setting.get('avatarId')) !== null && _a !== void 0 ? _a : null, avatars: owned.docs.filter(s => !s.get('deleting')).map(s => ({ id: s.id, name: s.get('nickname') || s.get('firstName') || 'Avatar', live: (0, avatarPublication_1.isLiveAvatar)(s) })),
            next: rows.length > 30 ? rows[29].id : null, rows: rows.slice(0, 30).map(s => { var _a; return ({ id: s.id, artist: s.get('artist'), title: s.get('title'), state: s.get('state'), points: s.get('points'), cashCents: (_a = s.get('cashCents')) !== null && _a !== void 0 ? _a : null, creditEligible: s.get('creditEligible') !== false, releaseAt: s.get('releaseAt') }); }) };
    }
    if (d.action === 'activate') {
        const avatar = db().collection('avatars').doc(id(d.avatarId));
        return db().runTransaction(async (tx) => {
            const [a, c] = await tx.getAll(avatar, config());
            if (!a.exists || a.get('userId') !== uid || a.get('deleting'))
                throw denied();
            if (c.exists && c.get('avatarId') !== avatar.id) {
                if ((await tx.get(db().collection('avatars').doc(c.get('avatarId')))).exists)
                    throw unavailable();
            }
            tx.set(config(), { ownerId: uid, avatarId: avatar.id });
            tx.update(avatar, { ghostGallery: true, updatedAt: Date.now() });
            return { avatarId: avatar.id };
        });
    }
    const row = labels().doc(id(d.id));
    if (d.action === 'review') {
        const r = (await row.get()).data();
        if (!r || !['submitted', 'reviewed'].includes(r.state))
            throw unavailable();
        const file = await db().runTransaction(tx => { var _a; return source(tx, r.input, r.sellerId, r, true, (_a = r.cashCents) !== null && _a !== void 0 ? _a : 0, true); });
        if (!r.assets) {
            const assets = await (0, ghostMedia_1.stageGhostMedia)(row.id, file.path, file.generation, file.type, file.name, r.neutralText);
            const kept = await db().runTransaction(async (tx) => {
                const actual = await tx.get(row);
                if (actual.get('state') !== 'submitted' || actual.get('assets'))
                    return false;
                tx.update(row, { state: 'reviewed', assets });
                return true;
            });
            if (!kept)
                await Promise.all(Object.values(assets).map(f => admin.storage().bucket().file(f.path, { generation: f.generation }).delete({ ignoreNotFound: true })));
        }
        const current = await row.get();
        if (current.get('state') !== 'reviewed')
            throw unavailable();
        const fileToReview = current.get('assets.neutral');
        const [url, previewUrl] = await Promise.all([(0, ghostMedia_1.ghostSampleUrl)(fileToReview), (0, ghostMedia_1.ghostSampleUrl)(current.get('assets.preview'))]);
        return { url, previewUrl, version: (0, mediaPricing_1.mediaKey)([fileToReview.path, fileToReview.generation]) };
    }
    return db().runTransaction(async (tx) => {
        var _a;
        const r = (await tx.get(row)).data();
        if (!r)
            throw unavailable();
        if (d.action === 'withdraw') {
            tx.update(row, { state: 'withdrawn', withdrawnBy: uid, withdrawnAt: nowStamp() });
            tx.delete(listings().doc(row.id));
            return { ok: true };
        }
        if (d.action !== 'publish' || d.reviewed !== true || !Number.isSafeInteger(d.points) || d.points < 1 || !r.assets ||
            d.version !== (0, mediaPricing_1.mediaKey)([r.assets.neutral.path, r.assets.neutral.generation]))
            throw invalid();
        if (r.state === 'active' && d.points === r.points)
            return { ok: true };
        if (r.state !== 'reviewed' || r.releaseAt <= Date.now())
            throw unavailable();
        const setting = await tx.get(config()), avatarId = setting.get('avatarId');
        if (!avatarId)
            throw unavailable();
        await live(tx, avatarId);
        const { explicitContent, licensedDownload } = await source(tx, r.input, r.sellerId, r, true, (_a = r.cashCents) !== null && _a !== void 0 ? _a : 0, true);
        tx.update(row, { state: 'active', points: d.points, reviewedBy: uid, reviewedAt: nowStamp(), avatarId, explicitContent, ...(r.cashCents && { creditEligible: !licensedDownload }) });
        tx.create(listings().doc(row.id), { avatarId, type: r.input.mediaType, points: d.points, startAt: r.startAt, releaseAt: r.releaseAt });
        tx.create(queue().doc(row.id), { dueAt: r.releaseAt });
        return { ok: true };
    });
}
// Frozen editions keep the publication label if their original has since been replaced.
async function editionAdvisory(tx, r, publicListing = false) {
    const { avatarId, mediaType, documentId } = r.input;
    const original = await tx.get(db().collection('avatars').doc(avatarId).collection(mediaPricing_1.mediaFolders[mediaType]).doc(documentId));
    if (publicListing && original.exists && !await (0, galleryStorageTier_1.galleryMediaUsable)(original, tx))
        return null;
    if (original.exists && (0, mediaPricing_1.sourceVersion)({ key: (0, mediaPricing_1.mediaKey)([avatarId, mediaType, documentId]), sellerId: r.sellerId,
        mediaUrl: (0, mediaPricing_1.identityUrl)(original.data()), sourceCreatedAt: original.createTime }) === r.version)
        return original.get('explicitContent') === true;
    return r.explicitContent === true;
}
async function catalog(d, uid) {
    return db().runTransaction(async (tx) => {
        await live(tx, d.avatarId);
        const now = Date.now();
        let q = listings().where('startAt', '<=', now).orderBy('startAt', 'desc').orderBy(documentOrder(), 'desc').limit(21);
        if (d.after) {
            if (!Number.isSafeInteger(d.after.time))
                throw invalid();
            q = q.startAfter(d.after.time, id(d.after.id));
        }
        const page = (await tx.get(q)).docs, list = page.slice(0, 20);
        const rows = [];
        for (const item of list) {
            const x = item.data();
            if (x.avatarId !== d.avatarId)
                continue;
            const revealed = x.releaseAt <= now;
            const privateRow = await tx.get(labels().doc(item.id)), r = privateRow.data();
            if (!r || r.state !== 'active')
                continue;
            const holder = uid ? await tx.get(labels().doc(item.id).collection('holders').doc(uid)) : null;
            if ((holder === null || holder === void 0 ? void 0 : holder.exists) && await (0, mediaBuyerAccess_1.ghostAccessRevoked)(tx, uid, holder.data()))
                continue;
            let cashCents = r.cashCents, explicitContent, creditEligible = r.creditEligible;
            if (!revealed && !(holder === null || holder === void 0 ? void 0 : holder.exists)) {
                try {
                    const current = await source(tx, r.input, r.sellerId, r, false);
                    explicitContent = current.explicitContent;
                    if (current.licensedDownload)
                        creditEligible = false;
                }
                catch (error) {
                    if (!['not-found', 'failed-precondition', 'permission-denied', 404].includes(error.code))
                        throw error;
                    if (!cashCents || !r.creditEligible)
                        continue;
                    try {
                        explicitContent = (await source(tx, r.input, r.sellerId, r, false, 0)).explicitContent;
                    }
                    catch (freeError) {
                        if (!['not-found', 'failed-precondition', 'permission-denied', 404].includes(freeError.code))
                            throw freeError;
                        continue;
                    }
                    cashCents = 0;
                }
            }
            else {
                explicitContent = await editionAdvisory(tx, r, !(holder === null || holder === void 0 ? void 0 : holder.exists));
                if (explicitContent === null)
                    continue;
            }
            rows.push({ id: item.id, name: (0, exports.neutralName)(item.id), releaseAt: x.releaseAt, points: x.points, type: x.type, revealed, explicitContent,
                ...(cashCents && { cashCents, creditEligible, previewAllowed: creditEligible }),
                ...((holder === null || holder === void 0 ? void 0 : holder.exists) && { page: (0, libraryDelivery_1.libraryPage)((0, libraryDelivery_1.libraryRef)(uid, holder.get('receiptId')).id) }),
                ...(revealed && { artist: r.artist, title: r.title }) });
        }
        return { now, rows, next: page.length > 20 ? { time: list[19].get('startAt'), id: list[19].id } : null };
    });
}
async function cashWhiteLabel(tx, labelId, uid, amount, at = Date.now(), reservedTariff = false, use) {
    var _a;
    const row = labels().doc(id(labelId));
    const data = (await tx.get(row)).data();
    if (!data || data.state !== 'active' || ((_a = data.rights) === null || _a === void 0 ? void 0 : _a.terms) !== 'ghost-platform-resale-v1' || data.cashCents !== amount ||
        data.sellerId === uid || !Number.isSafeInteger(amount) || amount < 50 || data.startAt > at || data.releaseAt <= at)
        throw unavailable();
    await live(tx, data.avatarId);
    const checked = await source(tx, data.input, data.sellerId, data, Date.now() < data.releaseAt, amount, reservedTariff, use);
    return { row, data, license: checked.license, directCountries: checked.directCountries, declarationId: checked.declarationId, explicitContent: checked.explicitContent };
}
async function redeemWhiteLabel(uid, d) {
    if (d.paymentMethod !== 'ghost' || !Number.isSafeInteger(d.expectedPoints))
        throw invalid();
    await (0, ghostWallet_1.syncGhostWallet)(uid);
    const row = labels().doc(id(d.whiteLabelId)), buyer = db().collection('users').doc(uid);
    const receiptId = 'ghost_' + row.id, library = (0, libraryDelivery_1.libraryRef)(uid, receiptId);
    return (0, mediaPricing_1.runMediaTransaction)(db(), async (tx) => {
        const holder = row.collection('holders').doc(uid);
        const existing = await tx.get(holder);
        if (existing.exists && await (0, mediaBuyerAccess_1.ghostAccessRevoked)(tx, uid, existing.data()))
            throw unavailable();
        if (existing.exists)
            return { page: (0, libraryDelivery_1.libraryPage)(library.id), created: false, ...(existing.get('paymentMethod') !== 'stripe' && { amount: 0 }) };
        if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
            throw unavailable();
        const job = queue().doc(row.id);
        const [saved, listing, profile, reveal] = await tx.getAll(row, listings().doc(row.id), buyer, job);
        const r = saved.data(), now = Date.now();
        if (!r || r.creditEligible === false || !listing.exists || !reveal.exists || r.state !== 'active' || r.points !== d.expectedPoints || now < r.startAt || now >= r.releaseAt)
            throw unavailable();
        const lock = await tx.get(row.collection('cashReservations').doc(uid));
        if (lock.get('pending'))
            throw new https_1.HttpsError('failed-precondition', 'Für dieses White Label ist eine Kartenzahlung offen.');
        await live(tx, r.avatarId);
        let explicitContent;
        try {
            explicitContent = (await source(tx, r.input, r.sellerId, r, true, 0)).explicitContent;
        }
        catch (_a) {
            throw unavailable();
        }
        const debit = await (0, ghostWallet_1.prepareGhostEntry)(tx, uid, 'redeem_' + receiptId, -r.points, 'redeem', { avatarId: r.avatarId, documentId: row.id, receiptId });
        if (Date.now() >= r.releaseAt)
            throw unavailable();
        const mediaName = (0, exports.neutralName)(row.id), page = (0, libraryDelivery_1.libraryPage)(library.id), file = r.assets.neutral;
        const shared = { avatarId: r.avatarId, documentId: row.id, mediaId: row.id, mediaName, mediaUrl: page, storedUrl: page, ghostPoints: r.points, explicitContent,
            price: 0, amount: 0, credits: 0, paymentMethod: 'ghost', ...ghostWallet_1.zeroGhostAmounts };
        const stamp = nowStamp();
        const basis = { ...(0, invoiceBasis_1.invoiceBasis)(shared, 'G-' + receiptId, now, uid, profile.data()), confirmationOnly: true };
        debit();
        tx.create(library, { ...file, uid, momentId: receiptId, receiptId, basis: 'ghost_neutral', name: mediaName + '.' + file.extension, priorCount: 0, maxDownloads: 5 });
        tx.create(buyer.collection('purchased_media').doc(receiptId), { ...shared, type: r.input.mediaType, purchasedAt: stamp, momentId: receiptId, transactionId: receiptId, downloadPage: page });
        tx.create(buyer.collection('moments').doc(receiptId), { ...(0, mediaMoment_1.purchasedMoment)(uid, receiptId, { ...shared, mediaType: r.input.mediaType }, 'ghost'),
            ...shared, copyPending: false, receiptId, downloadPage: page });
        tx.create(buyer.collection('transactions').doc(receiptId), { ...shared, userId: uid, type: 'media_purchase', mediaType: r.input.mediaType, status: 'completed',
            receiptId, invoiceNumber: basis.invoiceNumber, invoiceBasis: basis, createdAt: stamp });
        tx.create(db().collection('users').doc(r.sellerId).collection('ghostRedemptions').doc((0, mediaPricing_1.mediaKey)([uid, receiptId])), { ...ghostWallet_1.zeroGhostAmounts, ghostPoints: r.points, avatarId: r.input.avatarId, trackVersion: r.version, mediaName, at: stamp });
        tx.update(job, { holders: admin.firestore.FieldValue.increment(1) });
        tx.create(holder, { receiptId, redeemedAt: stamp, revealed: false });
        return { page, amount: 0, created: true };
    });
}
async function revealGhostLabels() {
    const due = await queue().where('dueAt', '<=', Date.now()).limit(50).get();
    for (const job of due.docs) {
        const row = labels().doc(job.id);
        // Each committed holder leaves this query, so retries need no mutable cursor.
        const holders = await row.collection('holders').where('revealed', '==', false).limit(50).get();
        for (const holder of holders.docs) {
            await db().runTransaction(async (tx) => {
                const [s, h] = await tx.getAll(row, holder.ref), r = s.data();
                if (!r || r.releaseAt > Date.now() || !h.exists || h.get('revealed'))
                    return;
                const uid = holder.id, receiptId = h.get('receiptId'), buyer = db().collection('users').doc(uid);
                if (await (0, mediaBuyerAccess_1.ghostAccessRevoked)(tx, uid, h.data())) {
                    tx.update(holder.ref, { revealed: true, withheldAfterRefund: true });
                    return;
                }
                const [moment, erasure] = await tx.getAll(buyer.collection('moments').doc(receiptId), db().collection('accountErasures').doc(uid));
                if (erasure.get('erasePersonalData') === true) {
                    tx.update(holder.ref, { revealed: true, withheldAfterErasure: true });
                    return;
                }
                const explicitContent = await editionAdvisory(tx, r);
                const official = (0, libraryDelivery_1.libraryRef)(uid, 'official_' + receiptId), file = r.assets.official;
                const name = r.artist + ' – ' + r.title, page = (0, libraryDelivery_1.libraryPage)(official.id);
                tx.create(official, { ...file, uid, momentId: 'official_' + receiptId, basis: 'ghost_official', ...(h.get('chargeId') && { chargeId: h.get('chargeId') }), ...(h.get('musicLicense') && { musicLicense: h.get('musicLicense'), saleId: h.get('saleId') }),
                    name: name.replace(/[\\/\r\n]/g, '_') + '.' + file.extension, priorCount: 0, maxDownloads: 5 });
                if (!erasure.exists)
                    tx.create(buyer.collection('ghostReveals').doc(row.id), { artist: r.artist, title: r.title, releaseAt: r.releaseAt, name: (0, exports.neutralName)(row.id), officialPage: page, explicitContent });
                if (moment.exists)
                    tx.update(moment.ref, { originalFileName: name, officialPage: page, explicitContent });
                tx.update(holder.ref, { revealed: true });
            });
        }
        if (holders.size < 50)
            await db().runTransaction(async (tx) => {
                const current = await tx.get(job.ref);
                if (!current.exists || current.get('dueAt') > Date.now())
                    return;
                const rest = await tx.get(row.collection('holders').where('revealed', '==', false).limit(1));
                if (rest.empty)
                    tx.delete(job.ref);
            });
    }
}
exports.ghostRelease = (0, scheduler_1.onSchedule)({ schedule: '* * * * *', region: 'us-central1', timeZone: 'UTC', retryCount: 3 }, revealGhostLabels);
exports.ghostLabelAction = (0, https_1.onCall)({ region: 'us-central1', memory: '2GiB', concurrency: 1, timeoutSeconds: 540 }, async (req) => {
    var _a, _b, _c;
    const d = (_a = req.data) !== null && _a !== void 0 ? _a : {};
    if (d.action === 'list')
        return catalog(d, (_b = req.auth) === null || _b === void 0 ? void 0 : _b.uid);
    if (d.action === 'preview') {
        const file = await db().runTransaction(async (tx) => {
            const row = await tx.get(labels().doc(id(d.id))), r = row.data();
            if (!r || r.creditEligible === false || r.state !== 'active' || r.startAt > Date.now())
                throw unavailable();
            await live(tx, r.avatarId);
            try {
                await source(tx, r.input, r.sellerId, r, Date.now() < r.releaseAt, 0);
            }
            catch (_a) {
                throw unavailable();
            }
            return r.assets.preview;
        });
        return { url: await (0, ghostMedia_1.ghostSampleUrl)(file) };
    }
    if (!req.auth || ((_c = req.auth.token.firebase) === null || _c === void 0 ? void 0 : _c.sign_in_provider) === 'anonymous')
        throw denied();
    if (d.action === 'submit')
        return submit(req.auth.uid, d);
    return manage(req.auth.uid, d);
});
//# sourceMappingURL=ghostLabels.js.map