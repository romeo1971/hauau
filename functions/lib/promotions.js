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
exports.promotionAction = void 0;
const mediaMusicLicense_1 = require("./mediaMusicLicense");
const node_crypto_1 = require("node:crypto");
const node_util_1 = require("node:util");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const campaignCatalog_1 = require("./campaignCatalog");
const chatAds_1 = require("./chatAds");
const campaignTranslation_1 = require("./campaignTranslation");
const creatorLandingPages_1 = require("./creatorLandingPages");
const campaignPrices_1 = require("./campaignPrices");
const campaignOffers_1 = require("./campaignOffers");
const campaignPayments_1 = require("./campaignPayments");
const mediaPricing_1 = require("./mediaPricing");
const mediaMusicLicense_2 = require("./mediaMusicLicense");
const sellerWithdrawal_1 = require("./sellerWithdrawal");
const timelineAds_1 = require("./timelineAds");
const fanVideos_1 = require("./fanVideos");
const publicAvatarDirectory_1 = require("./publicAvatarDirectory");
const sellerDisclosure_1 = require("./sellerDisclosure");
const mediaTimeline_1 = require("./mediaTimeline");
const mediaOfferPreview_1 = require("./mediaOfferPreview");
const directChargeAccount_1 = require("./directChargeAccount");
const centWallet_1 = require("./centWallet");
const creditGifts_1 = require("./creditGifts");
const premiumGift_1 = require("./premiumGift");
const campaignApplications_1 = require("./campaignApplications");
const preparedContent_1 = require("./preparedContent");
const campaignArtistIndex_1 = require("./campaignArtistIndex");
const campaignDiscovery_1 = require("./campaignDiscovery");
const campaignSeats_1 = require("./campaignSeats");
const config_1 = require("./config");
const mediaCheckout_1 = require("./mediaCheckout");
const campaignTestCheckout_1 = require("./campaignTestCheckout");
// Stored diagnostics include historical messages and raw provider errors.
// Only send the corresponding catalogue keys to the dashboard.
function dashboardErrors(c) {
    const issues = new Set();
    const delivery = c.get('deliveryError');
    if (delivery) {
        switch (delivery) {
            case 'Die Anzeigenbuchung ist noch offen. hauau gleicht sie erneut ab.':
                issues.add('recheckAds');
                break;
            case 'Die Finanzierung der Kampagne wird geprüft.':
                issues.add('fundingReview');
                break;
            case 'Ohne bestätigte Anzeigenbuchung abgelaufen. Die Erstattung wird abgeglichen.':
                issues.add('refundReview');
                break;
            case 'Ein gebuchtes Angebot ist nicht mehr verfügbar. Anzeigen gestoppt. Abrechnung prüfen.':
                issues.add('adStopped');
                issues.add('reviewBilling');
                break;
            case 'Teilweise oder unbestätigte Schaltung. Plattformabrechnungen prüfen.':
                issues.add('reviewBilling');
                break;
            default: issues.add('attention');
        }
    }
    for (const channel of ['facebook', 'instagram', 'meta', 'tiktok']) {
        if (c.get(channel + 'Error'))
            issues.add('reviewBilling');
    }
    return [...issues];
}
// A revision only saves transfer after the normal account and page checks.
function formPage(data, page, select) {
    if (data.formCopy !== true)
        return page;
    const items = page.items.map(select);
    const revision = (0, node_crypto_1.createHash)('sha256').update(JSON.stringify(items)).digest('hex');
    return { items: data.knownRevision === revision ? null : items, revision, next: page.next };
}
// null denotes the legacy campaign-wide consent. A missing or mismatched
// receipt on a page with individual switches never grants that fallback.
function slotFaqIds(c, receipt, position) {
    var _a, _b;
    if (c.get('slotControls') !== true)
        return null;
    const ids = (_b = (_a = receipt.get('faqBySlot')) === null || _a === void 0 ? void 0 : _a[position - 1]) === null || _b === void 0 ? void 0 : _b.ids;
    return receipt.get('signature') === c.get('signature') && Array.isArray(ids) ? ids : [];
}
exports.promotionAction = (0, https_1.onCall)({ region: 'us-central1', secrets: ['HAUAU_STRIPE_ADMIN_TEST_KEY', 'AGENTADS_PUBLISHER_KEY'] }, async ({ auth, data, rawRequest }) => {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p;
    const action = data === null || data === void 0 ? void 0 : data.action;
    if (action === 'prices')
        return (0, campaignPrices_1.prices)();
    if (action === 'campaignAnswerAudio') {
        const ref = (0, campaignOffers_1.campaignRef)(data.id);
        const expiresIn = 5 * 60000;
        const source = await ref.firestore.runTransaction(async (tx) => {
            const c = await tx.get(ref), offer = await (0, mediaPricing_1.readMediaOffer)(tx, data.item);
            const position = c.get('slotControls') === true ? data.item.position : undefined;
            if ((c.get('slotControls') === true && !Number.isInteger(position)) ||
                !await (0, campaignOffers_1.campaignAccess)(tx, ref.id, offer, auth === null || auth === void 0 ? void 0 : auth.uid, position))
                throw (0, campaignOffers_1.problem)('Diese Aufnahme ist nicht verfügbar.');
            const receipt = await tx.get(ref.collection('consents').doc(offer.sellerId));
            const preview = !(0, campaignOffers_1.isLandingLive)(c) && (0, campaignOffers_1.mayPreview)(c, auth === null || auth === void 0 ? void 0 : auth.uid) && (auth === null || auth === void 0 ? void 0 : auth.uid) === offer.sellerId;
            const approved = receipt.get('includeQuestions') === true && receipt.get('acceptedAt');
            const ids = slotFaqIds(c, receipt, position);
            if (!preview && (!approved || ids && !ids.includes(data.answerId)))
                throw (0, campaignOffers_1.problem)('Diese Aufnahme ist nicht freigegeben.');
            const questions = await (0, preparedContent_1.productQuestions)(tx, offer, preview ? undefined : approved);
            const answer = questions.find(q => q.id === data.answerId && q.revision === data.revision && q.audio);
            if (!answer)
                throw (0, campaignOffers_1.problem)('Diese Aufnahme ist nicht verfügbar.');
            const clip = await (0, preparedContent_1.approvedRecording)(tx, offer.avatar, answer.id, answer.answer);
            return { path: clip.get('path'), expires: Math.min(c.get('end'), Date.now() + expiresIn) };
        }, { readOnly: true });
        const file = admin.storage().bucket().file(source.path);
        const [meta] = await file.getMetadata();
        if (Number(meta.size) > 0 && Number(meta.size) <= 2 * 1024 * 1024) {
            const [bytes] = await file.bucket.file(file.name, { generation: meta.generation }).download();
            return { url: 'data:audio/mpeg;base64,' + bytes.toString('base64'), expires: source.expires };
        }
        const [url] = await file.getSignedUrl({ action: 'read', version: 'v4', expires: source.expires, queryParams: { generation: String(meta.generation) } });
        return { url, expires: source.expires };
    }
    if (action === 'landing' || action === 'landingTranslation') {
        const ref = (0, campaignOffers_1.campaignRef)(data.id);
        // Authorize and render the very same snapshot. The page can contain
        // several large backgrounds and must only be read once.
        const snapshot = await ref.firestore.runTransaction(async (tx) => {
            const c = await tx.get(ref);
            const live = (0, campaignOffers_1.isLandingLive)(c), invited = (0, campaignOffers_1.mayPreview)(c, auth === null || auth === void 0 ? void 0 : auth.uid);
            if (!live && !invited && (0, campaignOffers_1.isEditorialCampaign)(c) && c.get('adMode') === 'automatic' && c.get('published') &&
                ['funded', 'submitted'].includes(c.get('status')) && Date.now() < c.get('start')) {
                return { upcoming: true, page: { title: c.get('page').title }, start: c.get('start'), id: c.id };
            }
            if (c.get('pageKind') === 'creator' && c.get('status') === 'creatorDeleted')
                throw new https_1.HttpsError('not-found', 'Landingpage gelöscht.', { reason: 'creator_deleted' });
            if (!live && !invited)
                throw new https_1.HttpsError('not-found', 'Diese Kampagne ist zurzeit nicht öffentlich.');
            const lineup = (0, campaignSeats_1.isRound)(c) && c.get('status') === 'recruiting' ? (0, campaignSeats_1.candidatesOf)(c).filter(i => i.ownerId === (auth === null || auth === void 0 ? void 0 : auth.uid)) : c.get('items');
            const publicLicenses = new Map();
            const [offers, creatorReceipt] = await Promise.all([
                (0, campaignOffers_1.currentItems)(tx, c, live || !invited, lineup, false, true, publicLicenses),
                live && c.get('pageKind') === 'creator' ? tx.get(ref.collection('consents').doc(c.get('creator'))) : null
            ]);
            const byFile = new Map();
            const questions = new Map();
            const consents = new Map();
            if (creatorReceipt)
                consents.set(creatorReceipt.id, creatorReceipt);
            const covers = new Map();
            for (const [i, offer] of offers.entries()) {
                if (!(0, mediaPricing_1.currentMediaCurrency)(offer.currency) || publicLicenses.get(offer.key) === null)
                    continue;
                let receipt = consents.get(offer.sellerId);
                if (!receipt) {
                    receipt = await tx.get(c.ref.collection('consents').doc(offer.sellerId));
                    consents.set(offer.sellerId, receipt);
                }
                const ownPreview = !live && invited && (auth === null || auth === void 0 ? void 0 : auth.uid) === offer.sellerId;
                const approved = receipt.get('includeQuestions') === true && receipt.get('acceptedAt');
                if (action === 'landing' && c.get('pageKind') === 'creator' && offer.mediaType === 'audio' && !lineup[i].poster && !covers.has(offer.key))
                    covers.set(offer.key, await (0, creatorLandingPages_1.landingThumbnail)(tx, offer));
                const ids = slotFaqIds(c, receipt, i + 1);
                if ((!approved && !ownPreview) || (ids === null || ids === void 0 ? void 0 : ids.length) === 0) {
                    questions.set(i, []);
                    continue;
                }
                if (!byFile.has(offer.key))
                    byFile.set(offer.key, await (0, preparedContent_1.productQuestions)(tx, offer, ownPreview ? undefined : approved));
                const rows = byFile.get(offer.key);
                questions.set(i, ids ? rows.filter(q => ids.includes(q.id)) : rows);
            }
            return { c, live, lineup, offers, questions, publicLicenses, covers };
        }, { readOnly: true });
        if (snapshot.upcoming)
            return snapshot;
        const { c, live, lineup, offers, questions, publicLicenses, covers } = snapshot;
        if (action === 'landingTranslation') {
            const page = c.get('page'), allowed = new Set([(_a = page.look) === null || _a === void 0 ? void 0 : _a.lead, (_b = page.look) === null || _b === void 0 ? void 0 : _b.accentText, page.description, page.title].filter(Boolean));
            for (const rows of questions.values())
                for (const row of rows) {
                    allowed.add(row.question);
                    allowed.add(row.answer);
                }
            lineup.forEach((row, i) => { if (row.caption && questions.has(i))
                allowed.add(row.caption); });
            return (0, campaignTranslation_1.translateLanding)(c.ref, data.language, data.texts, allowed);
        }
        const sellers = [...new Set(offers.filter(o => (0, mediaPricing_1.currentMediaCurrency)(o.currency)).map(o => o.sellerId))];
        // The storefront requests up to four public previews. Checkout and
        // translations don't need them. Multiple positions can share one file.
        const pictures = new Map();
        if (live && c.get('pageKind') === 'creator' && data.knownPhotos) {
            const versions = data.knownPhotos.revision === c.get('publishedRevision') ? data.knownPhotos.versions : null;
            offers.forEach((offer, i) => {
                if (offer.mediaType !== 'image' || !(0, mediaPricing_1.currentMediaCurrency)(offer.currency) || !publicLicenses.get(offer.key))
                    return;
                const key = lineup[i].version;
                if (!pictures.has(key))
                    pictures.set(key, (0, mediaOfferPreview_1.landingPhotoPreview)(offer, c.id, versions === null || versions === void 0 ? void 0 : versions[key]));
            });
        }
        const [profiles, results] = await Promise.all([
            sellers.length ? c.ref.firestore.getAll(...sellers.map(uid => c.ref.firestore.collection('users').doc(uid))) : [],
            Promise.allSettled(pictures.values())
        ]);
        const sellersById = new Map(profiles.map(doc => [doc.id, doc.data()]));
        // A failed file keeps the existing individual authorization/retry path.
        const photos = {};
        [...pictures.keys()].forEach((key, i) => {
            const result = results[i];
            if (result.status === 'fulfilled')
                photos[key] = result.value;
        });
        const items = lineup.map((stored, i) => {
            var _a, _b;
            const rights = publicLicenses.get(offers[i].key);
            if (!(0, mediaPricing_1.currentMediaCurrency)(offers[i].currency) || rights === null)
                return null;
            const licensed = (_a = rights === null || rights === void 0 ? void 0 : rights.licensedDownload) !== null && _a !== void 0 ? _a : (0, mediaMusicLicense_1.needsMusicTariff)((_b = offers[i].musicRights) === null || _b === void 0 ? void 0 : _b.kind);
            const { version, ownerId, picture, tags, poster, ...item } = stored;
            const profile = sellersById.get(offers[i].sellerId), sellerDisclosure = (0, sellerDisclosure_1.publicSeller)(profile === null || profile === void 0 ? void 0 : profile.sellerDisclosure);
            const avatar = offers[i].avatar;
            const publicName = (0, publicAvatarDirectory_1.projectPublicAvatar)(avatar.id, avatar.data());
            const thumb = covers.get(offers[i].key) || (0, mediaTimeline_1.separatePreviewUrl)(offers[i].thumbUrl, offers[i].mediaUrl);
            return { ...item, explicitContent: offers[i].explicitContent === true, ...(live && { position: i + 1, version }), questions: questions.get(i), ...(poster ? { thumbnail: poster } : (thumb === null || thumb === void 0 ? void 0 : thumb.startsWith('https://')) && { thumbnail: thumb }), owner: (0, publicAvatarDirectory_1.releasedAvatarName)(publicName), publicName: (0, publicAvatarDirectory_1.releasedAvatarName)(publicName), cents: offers[i].cents, currency: offers[i].currency, creditPriceEurCents: licensed ? null : offers[i].credits,
                sellerKey: (0, mediaPricing_1.mediaKey)(['storefront', offers[i].sellerId]), ...(licensed && { licensedDownload: true }), ...((rights === null || rights === void 0 ? void 0 : rights.musicTdmReserved) && { musicTdmReserved: true }), ...(offers[i].bundleOnly && { bundleOnly: true }), sellerReady: !offers[i].bundleOnly && (offers[i].cents === 0 || ((0, mediaTimeline_1.sellerReadyForSales)(profile) && !!sellerDisclosure && offers[i].saleRights)),
                cardSellerReady: !offers[i].bundleOnly && offers[i].saleRights && (0, mediaTimeline_1.sellerReadyForSales)(profile) && (0, directChargeAccount_1.isDirectChargeProfile)(profile) && (profile === null || profile === void 0 ? void 0 : profile.stripeConnectStatus) === 'active', ...(offers[i].cents > 0 && sellerDisclosure && { sellerDisclosure }) };
        });
        let preview = items.filter(Boolean);
        if (data.includeDraftSlots === true && c.get('positioned') && c.get('status') === 'recruiting') {
            const seat = (0, campaignSeats_1.mySeat)(c, auth.uid), slots = Array(c.get('seatLimit')).fill(null);
            lineup.forEach((file, i) => {
                var _a;
                const positions = ((_a = file.positions) === null || _a === void 0 ? void 0 : _a.length) ? file.positions : seat.positions;
                for (const n of positions || [])
                    slots[n - 1] = items[i];
            });
            if (slots.some(Boolean))
                preview = slots;
        }
        return { page: c.get('page'), published: live, items: preview, id: c.id, ...(pictures.size && { photos }), seatLimit: c.get('pageKind') === 'creator' ? items.length : (_c = c.get('seatLimit')) !== null && _c !== void 0 ? _c : 4,
            ...(c.get('pageKind') === 'creator' && { pageKind: 'creator', publishedRevision: c.get('publishedRevision'), creatorName: (_e = (_d = preview.find((row) => row)) === null || _d === void 0 ? void 0 : _d.publicName) !== null && _e !== void 0 ? _e : '' }) };
    }
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    const uid = auth.uid, db = admin.firestore();
    if (action === 'sponsor' || action === 'impression') {
        if (((_f = auth.token.firebase) === null || _f === void 0 ? void 0 : _f.sign_in_provider) === 'anonymous' || !auth.token.email_verified ||
            /bot\b|crawler|spider|headless/i.test(String((_g = rawRequest.headers['user-agent']) !== null && _g !== void 0 ? _g : '')))
            return {};
        return (0, campaignPayments_1.chatSponsor)(uid, data);
    }
    if (action === 'sponsorDetails')
        return (0, campaignPayments_1.sponsorDetails)(uid, data.id);
    if (action === 'sponsorCheckout')
        return (0, campaignPayments_1.promotionCheckout)(uid, data.id, true);
    if (action === 'confirmReturn')
        return (0, campaignPayments_1.confirmPromotionReturn)(uid, data.sessionId, data.sponsor, data.creatorLandingId, data.offer);
    if (action === 'hasInvitations') {
        const own = await db.collection('avatars').where('userId', '==', uid).limit(1).get();
        return { available: !own.empty || !(await (0, campaignOffers_1.campaigns)().where('owners', 'array-contains', uid).limit(1).get()).empty };
    }
    if (action === 'creatorPages')
        return (0, creatorLandingPages_1.creatorPages)(uid, data.after);
    if (action === 'creatorMedia')
        return (0, creatorLandingPages_1.creatorMedia)(uid, data);
    if (action === 'creatorDraft')
        return (0, creatorLandingPages_1.creatorDraft)(uid, data.id);
    if (action === 'saveCreatorDraft')
        return (0, creatorLandingPages_1.saveCreatorDraft)(uid, data);
    if (action === 'publishCreator')
        return (0, creatorLandingPages_1.publishCreator)(uid, data);
    if (action === 'pauseCreator' || action === 'deleteCreator')
        return (0, creatorLandingPages_1.withdrawCreator)(uid, data, action === 'deleteCreator');
    if (action === 'creatorPreviewTranslation')
        return (0, creatorLandingPages_1.creatorPreviewTranslation)(uid, data);
    if (action === 'myAvatars')
        return formPage(data, await (0, campaignDiscovery_1.myAvatars)(uid, data.after), ({ avatarId, owner }) => ({ avatarId, owner }));
    if (action === 'myCampaignMedia')
        return formPage(data, await (0, campaignDiscovery_1.avatarMedia)(data, uid), ({ avatarId, mediaId, documentId, mediaType, name, version, history }) => ({ avatarId, mediaId, documentId, mediaType, name, version,
            history: history.map(({ title, start, end }) => ({ title, start, end })) }));
    if (action === 'applyForCampaign')
        return (0, campaignApplications_1.applyForCampaign)(uid, data.genre, data.item);
    if (action === 'myApplications')
        return formPage(data, await (0, campaignApplications_1.listApplications)(uid, data.after), ({ requestId, genre, state, at, campaignId, name, owner, version }) => ({ requestId, genre, state, at, campaignId, name, owner, version }));
    if (action === 'withdrawApplication')
        return (0, campaignApplications_1.withdrawApplication)(uid, data.id);
    if (action === 'invitations') {
        const docs = data.id === undefined ? (await (0, campaignOffers_1.campaigns)().where('owners', 'array-contains', uid).get()).docs : [await (0, campaignOffers_1.campaignRef)(data.id).get()];
        const paid = docs.filter(c => { var _a; return (0, campaignOffers_1.isEditorialCampaign)(c) && c.get('paid') && ((_a = c.get('owners')) === null || _a === void 0 ? void 0 : _a.includes(uid)); });
        const states = new Map();
        for (let i = 0; i < paid.length; i += 100) {
            const batch = paid.slice(i, i + 100);
            const orders = await db.getAll(...batch.map(c => db.doc('promotionPayments/' + (0, mediaPricing_1.mediaKey)(['owner', c.id, uid]))), { fieldMask: ['uid', 'offerId', 'sponsor', 'state'] });
            orders.forEach((order, j) => {
                if (order.get('uid') === uid && order.get('offerId') === batch[j].id && order.get('sponsor') === false)
                    states.set(batch[j].id, order.get('state'));
            });
        }
        const items = await Promise.all(docs.map(async (c) => {
            var _a;
            const offer = (0, campaignOffers_1.ownerInvitation)(c, uid);
            const paymentState = states.get(c.id);
            const payment = paymentState ? { paymentState } : {};
            if (offer && !(0, campaignSeats_1.isRound)(c) && !offer.confirmedByMe && offer.status === 'invited') {
                offer.acceptedByMe = (await c.ref.collection('consents').doc(uid).get()).exists;
            }
            if (offer && data.cardCopy === true) {
                const { page, items, ...state } = offer;
                const copy = JSON.stringify({ page: { title: page.title, description: page.description || '' },
                    items: items.map(({ owner, name, positions }) => ({ owner, name, ...(positions && { positions }) })) });
                const revision = (0, mediaPricing_1.mediaKey)([copy]);
                return { ...state, ...payment, copyRevision: revision, cardCopy: ((_a = data.knownCopy) === null || _a === void 0 ? void 0 : _a[c.id]) === revision ? null : copy };
            }
            return offer && { ...offer, ...payment };
        }));
        return { items: items.filter(Boolean) };
    }
    if (action === 'consent' || action === 'consentWithPlacements')
        return (0, campaignOffers_1.consent)(uid, data.id, data.signature, 'accept', data.nextRound === true, action === 'consentWithPlacements', data.includeQuestions === true);
    if (action === 'decline' || action === 'poolOptIn')
        return (0, campaignOffers_1.consent)(uid, data.id, data.signature, action === 'decline' ? 'decline' : 'pool');
    if (action === 'checkout')
        return (0, campaignPayments_1.promotionCheckout)(uid, data.id, false);
    if (action === 'productView') {
        const c = await (0, campaignOffers_1.campaignRef)(data.id).get();
        if (!(0, campaignOffers_1.isLandingLive)(c) || !Number.isInteger(data.index) || !c.get('items')[data.index])
            throw (0, campaignOffers_1.problem)('Unavailable.');
        const item = c.get('items')[data.index], view = c.ref.collection('views').doc((0, mediaPricing_1.mediaKey)([uid, item.version]));
        await db.runTransaction(async (tx) => {
            const old = await tx.get(view);
            if (!old.exists)
                tx.create(view, { uid, version: item.version, ownerId: item.ownerId, at: (0, campaignOffers_1.stamp)() });
        });
        return { ok: true };
    }
    if (action === 'report') {
        const ref = (0, campaignOffers_1.campaignRef)(data.id), c = await ref.get();
        if (!c.exists)
            throw (0, campaignOffers_1.problem)('Campaign unavailable.');
        const adminView = await (0, campaignCatalog_1.campaignRole)(uid) !== 'none';
        if (!adminView && !c.get('owners').includes(uid))
            throw new https_1.HttpsError('permission-denied', 'Invitation required.');
        const owners = {};
        await Promise.all((adminView ? c.get('owners') : [uid]).map(async (ownerId) => {
            const [visits, sales] = await Promise.all(['views', 'sales'].map(key => ref.collection(key).where('ownerId', '==', ownerId).count().get()));
            owners[ownerId] = { visits: visits.data().count, sales: sales.data().count };
        }));
        return { owners };
    }
    const role = await (0, campaignCatalog_1.campaignRole)(uid);
    if (action === 'role')
        return { role };
    if (role === 'none')
        throw new https_1.HttpsError('permission-denied', 'Admin required.');
    switch (action) {
        case 'chatAdReport': return (0, chatAds_1.chatAdReport)(data.period);
        case 'reconcileChatAdReport': return (0, chatAds_1.reconcileChatAdReport)(uid, data);
        case 'adminLandingDesign':
        case 'saveAdminLandingDesign': {
            const owner = db.collection('campaignDesignDrafts').doc(uid);
            const saving = action === 'saveAdminLandingDesign';
            const page = saving ? { ...(0, campaignOffers_1.design)({ ...data.page, title: ((_h = data.page) === null || _h === void 0 ? void 0 : _h.title) || 'Entwurf' }), title: (0, campaignCatalog_1.clean)((_j = data.page) === null || _j === void 0 ? void 0 : _j.title) } : undefined;
            if (saving && (!(page === null || page === void 0 ? void 0 : page.look) || !Number.isSafeInteger(data.revision) || data.revision < 0 ||
                typeof data.edit !== 'string' || !/^[a-f0-9-]{36}$/i.test(data.edit)))
                throw (0, campaignOffers_1.problem)('Ungültiger Gestaltungsentwurf.');
            return db.runTransaction(async (tx) => {
                var _a, _b;
                const id = (_a = data.id) !== null && _a !== void 0 ? _a : (!saving && (await tx.get(owner)).get('active'));
                if (!id && !saving)
                    return { draft: null };
                const campaign = (0, campaignOffers_1.campaignRef)(id), ref = owner.collection('pages').doc(campaign.id);
                const [existing, live] = await tx.getAll(ref, campaign);
                if (live.exists) {
                    if (saving)
                        throw (0, campaignOffers_1.problem)('Die Kampagne wurde bereits angelegt.');
                    return { draft: null, closed: true };
                }
                const revision = (_b = existing.get('revision')) !== null && _b !== void 0 ? _b : 0;
                if (!saving)
                    return { draft: existing.exists ? { id, revision, page: existing.get('page'), edit: existing.get('edit') } : null };
                if (existing.exists && existing.get('edit') === data.edit)
                    return { revision };
                if (revision !== data.revision)
                    throw new https_1.HttpsError('aborted', 'Die Gestaltung wurde inzwischen geändert.', { revision });
                tx.set(ref, { page, revision: revision + 1, edit: data.edit, updatedAt: (0, campaignOffers_1.stamp)() });
                tx.set(owner, { active: id }, { merge: true });
                return { revision: revision + 1 };
            });
        }
        case 'testCardCheckout':
            return (0, campaignTestCheckout_1.campaignTestCheckout)((0, mediaCheckout_1.getMediaStripe)(true), uid, rawRequest.get('origin') || '', data, (0, config_1.activeProjectId)());
        case 'previewTranslation': return (0, campaignTranslation_1.translateLanding)(db.collection('campaignTranslationPreviews').doc(uid), data.language, data.texts);
        case 'previewMediaPrices': {
            if (!Array.isArray(data.items) || data.items.length > 4)
                throw (0, campaignOffers_1.problem)('Ungültige Auswahl.');
            return db.runTransaction(async (tx) => Promise.all(data.items.map(async (input) => {
                const offer = await (0, mediaPricing_1.readMediaOffer)(tx, input);
                const permitted = await (0, preparedContent_1.readableScope)(tx, offer.avatar, uid, offer);
                return { explicitContent: permitted && offer.explicitContent === true, questions: permitted ? await (0, preparedContent_1.productQuestions)(tx, offer) : [], publicName: (0, publicAvatarDirectory_1.releasedAvatarName)((0, publicAvatarDirectory_1.projectPublicAvatar)(offer.avatarId, offer.avatar.data())), avatarId: offer.avatarId, documentId: offer.documentId, mediaType: offer.mediaType, cents: offer.cents, currency: offer.currency, creditPriceEurCents: offer.credits, bundleOnly: offer.bundleOnly === true };
            })), { readOnly: true });
        }
        case 'musicLicensing':
            if (role !== 'principal')
                throw new https_1.HttpsError('permission-denied', 'Hauptadmin erforderlich.');
            return (0, mediaMusicLicense_2.adminMusicLicensing)(uid, data);
        case 'timelinePackagePrice':
        case 'fanVideoSettings':
        case 'setFanVideoSettings':
        case 'setTimelinePackagePrice':
            if (role !== 'principal')
                throw new https_1.HttpsError('permission-denied', 'Hauptadmin erforderlich.');
            if (data.action === 'fanVideoSettings' || data.action === 'setFanVideoSettings')
                return (0, fanVideos_1.fanVideoSettings)(data, uid);
            return (0, timelineAds_1.timelinePackagePrice)(uid, data);
        case 'payoutTariff':
        case 'setPayoutTariff':
            if (role !== 'principal')
                throw new https_1.HttpsError('permission-denied', 'Hauptadmin erforderlich.');
            if (action === 'setPayoutTariff')
                await (0, sellerWithdrawal_1.setPayoutTariff)(uid, data);
            return { tariff: (_k = (await (0, sellerWithdrawal_1.payoutTariff)())) !== null && _k !== void 0 ? _k : null };
        case 'walletStatus': {
            if (role !== 'principal')
                throw new https_1.HttpsError('permission-denied', 'Hauptadmin erforderlich.');
            const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
            if (!email || email.length > 254)
                throw (0, campaignOffers_1.problem)('Ungültige E-Mail-Adresse.');
            const account = await admin.auth().getUserByEmail(email).catch(error => {
                if (['auth/user-not-found', 'auth/invalid-email'].includes(error.code))
                    throw new https_1.HttpsError('not-found', 'Profil fehlt.');
                throw error;
            });
            if (data.recipientOnly === true) {
                await db.runTransaction(tx => (0, campaignCatalog_1.requirePrincipal)(tx, uid), { readOnly: true });
                return { recipientKey: (0, mediaPricing_1.mediaKey)([account.uid, email]) };
            }
            const status = await (0, centWallet_1.normalizeWallet)(db.collection('users').doc(account.uid), tx => (0, campaignCatalog_1.requirePrincipal)(tx, uid));
            if (!status)
                throw new https_1.HttpsError('not-found', 'Profil fehlt.');
            return status;
        }
        case 'walletHistory': {
            if (role !== 'principal')
                throw new https_1.HttpsError('permission-denied', 'Hauptadmin erforderlich.');
            const { from, until, operation } = data;
            if (operation != null && !creditGifts_1.walletOperations.includes(operation))
                throw new https_1.HttpsError('invalid-argument', 'Ungültige Buchungsaktion.');
            const pageSize = (_l = data.pageSize) !== null && _l !== void 0 ? _l : 50;
            if (![25, 50, 100].includes(pageSize))
                throw new https_1.HttpsError('invalid-argument', 'Ungültige Seitengröße.');
            for (const date of [from, until]) {
                if (date != null && (!Number.isSafeInteger(date) || date < -62135596800000 || date > 253402300799999))
                    throw new https_1.HttpsError('invalid-argument', 'Ungültiges Buchungsdatum.');
            }
            if (from != null && until != null && from >= until)
                throw new https_1.HttpsError('invalid-argument', 'Ungültiger Buchungszeitraum.');
            let q = db.collection('adminCreditGifts').orderBy('createdAt', 'desc').limit(pageSize + 1);
            // Old credit gifts have a positive amount and no action field. An action
            // equality query would omit them. Debits also store positive amounts.
            if (operation === 'gift')
                q = q.where('credits', '>', 0).orderBy('credits', 'desc');
            else if (operation != null)
                q = q.where('action', '==', operation);
            if (from != null || operation === 'gift')
                q = q.where('createdAt', '>=', admin.firestore.Timestamp.fromMillis(from !== null && from !== void 0 ? from : -62135596800000));
            if (until != null)
                q = q.where('createdAt', '<', admin.firestore.Timestamp.fromMillis(until));
            if (data.after) {
                if (!(0, mediaPricing_1.validMediaId)(data.after))
                    throw (0, campaignOffers_1.problem)('Ungültige Buchungsnummer.');
                const cursor = await db.collection('adminCreditGifts').doc(data.after).get();
                if (!cursor.exists || cursor.get('retired') === true)
                    throw (0, campaignOffers_1.problem)('Unbekannte Buchungsnummer.');
                q = q.startAfter(cursor);
            }
            const rows = [];
            while (rows.length <= pageSize) {
                const batch = (await q.get()).docs;
                rows.push(...(operation === 'gift' ? batch.filter(d => { var _a; return ((_a = d.get('action')) !== null && _a !== void 0 ? _a : 'gift') === 'gift'; }) : batch));
                if (batch.length <= pageSize || rows.length > pageSize)
                    break;
                q = q.startAfter(batch[batch.length - 1]);
            }
            return { pageSize, operation: operation !== null && operation !== void 0 ? operation : null, items: rows.slice(0, pageSize).map(d => {
                    var _a, _b, _c;
                    return ({ id: d.id, email: (_a = d.get('email')) !== null && _a !== void 0 ? _a : '', action: (_b = d.get('action')) !== null && _b !== void 0 ? _b : 'gift',
                        at: d.get('createdAt').toMillis(), ...(d.get('action') === 'premium'
                            ? { ...(0, premiumGift_1.premiumGiftFields)(d.data()), start: (_c = d.get('start')) !== null && _c !== void 0 ? _c : null, giftUntil: d.get('giftUntil') }
                            : { credits: d.get('credits') }) });
                }), more: rows.length > pageSize };
        }
        case 'giftCredits':
            if (role !== 'principal')
                throw new https_1.HttpsError('permission-denied', 'Hauptadmin erforderlich.');
            return (0, creditGifts_1.grantCreditGift)(db, admin.auth(), uid, { id: data.id, email: data.email, recipientKey: data.recipientKey, credits: data.credits, action: data.operation, reason: data.reason, ...(0, premiumGift_1.premiumGiftFields)(data) });
        case 'appoint': return (0, campaignCatalog_1.appointAdmin)(uid, data.email);
        case 'search': return (0, campaignCatalog_1.catalogPage)(data);
        case 'applications': {
            const p = await (0, campaignApplications_1.listApplications)(undefined, data.after);
            return { ...p, items: await (0, campaignApplications_1.participation)(p.items) };
        }
        case 'avatarSearch': return data.facets !== undefined ? (0, campaignArtistIndex_1.artistPage)(data) : (0, campaignDiscovery_1.avatarSearch)(data);
        case 'startArtistIndex': return (0, campaignArtistIndex_1.startCampaignArtistIndex)();
        case 'avatarMedia': return (0, campaignDiscovery_1.avatarMedia)(data);
        case 'bookmarks': return (0, campaignDiscovery_1.savedMedia)(uid, data.after);
        case 'bookmark': return (0, campaignDiscovery_1.bookmark)(uid, data.item, data.available !== false);
        case 'candidatePool': return (0, campaignDiscovery_1.availablePool)(data.genre, data.after);
        case 'setPrices': return (0, campaignPrices_1.setPrices)(uid, data.values, data.revision);
        case 'inviteMore': return (0, campaignOffers_1.inviteMore)(uid, data);
        case 'createWithPlacements':
        case 'create': return (0, campaignOffers_1.createOffer)(uid, data);
        case 'bookSponsor': return (0, campaignPayments_1.sponsorOffer)(uid, data);
        case 'templates': return { publicOrigin: (0, campaignPayments_1.baseUrl)(), items: (await db.collection('campaignTemplates').get()).docs.map(d => ({ id: d.id, ...d.data() })) };
        case 'saveTemplate': {
            if (!(0, mediaPricing_1.validMediaId)(data.id))
                throw (0, campaignOffers_1.problem)('Invalid template.');
            const page = (0, campaignOffers_1.design)(data.page), ref = db.collection('campaignTemplates').doc(data.id);
            const master = data.id === 'showcase-master-text-v1';
            if (master && (!((_m = page.look) === null || _m === void 0 ? void 0 : _m.lead) || !page.look.accentText || !page.description))
                throw (0, campaignOffers_1.problem)('Alle drei Mastertexte werden benötigt.');
            return db.runTransaction(async (tx) => {
                var _a;
                if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid) || await (0, campaignCatalog_1.campaignRole)(uid, tx) === 'none')
                    throw new https_1.HttpsError('permission-denied', 'Admin required.');
                const doc = await tx.get(ref), revision = doc.get('revision') || 0;
                const expected = (_a = data.revision) !== null && _a !== void 0 ? _a : (!doc.exists && !master ? 0 : undefined);
                if (revision !== expected) {
                    if (!master && revision === expected + 1 && doc.get('by') === uid && (0, node_util_1.isDeepStrictEqual)(doc.get('page'), page))
                        return { ok: true, revision };
                    throw new https_1.HttpsError('aborted', 'template-changed');
                }
                tx.set(ref, { page, revision: revision + 1, by: uid, updatedAt: (0, campaignOffers_1.stamp)() });
                return { ok: true, revision: revision + 1 };
            });
        }
        case 'placements': {
            const ref = (0, campaignOffers_1.campaignRef)(data.id), c = await ref.get();
            if (!(0, campaignOffers_1.isEditorialCampaign)(c))
                throw (0, campaignOffers_1.problem)('Keine redaktionelle Kampagne gefunden.');
            const owners = c.get('owners');
            const receipts = await db.getAll(...owners.flatMap(uid => [
                ref.collection('consents').doc(uid), db.collection('promotionPayments').doc((0, mediaPricing_1.mediaKey)(['owner', ref.id, uid]))
            ]));
            return { items: owners.map((uid, i) => {
                    var _a, _b, _c, _d, _e;
                    const receipt = receipts[2 * i], payment = receipts[2 * i + 1];
                    const seat = (0, campaignSeats_1.isRound)(c) ? (0, campaignSeats_1.mySeat)(c, uid) : undefined;
                    return { ownerId: uid, ...(seat && { state: seat.state, until: seat.until }), media: ((0, campaignSeats_1.isRound)(c) ? (0, campaignSeats_1.candidatesOf)(c) : c.get('items')).filter((item) => item.ownerId === uid).map((item) => { var _a; return ({ owner: item.owner, name: item.name, ...(c.get('positioned') && { positions: ((_a = item.positions) === null || _a === void 0 ? void 0 : _a.length) ? item.positions : (seat === null || seat === void 0 ? void 0 : seat.positions) || [] }) }); }),
                        acceptedAt: (_b = (_a = receipt.get('acceptedAt')) === null || _a === void 0 ? void 0 : _a.toMillis()) !== null && _b !== void 0 ? _b : null, payment: c.get('paid') ? ((_c = payment.get('state')) !== null && _c !== void 0 ? _c : 'outstanding') : 'free',
                        paidAt: (_e = (_d = payment.get('paidAt')) === null || _d === void 0 ? void 0 : _d.toMillis()) !== null && _e !== void 0 ? _e : null };
                }) };
        }
        case 'dashboard': {
            // The two collections can finish on different pages. Advance past the
            // last raw row even when every row on this page is a creator page.
            async function page(collection, after) {
                if (after === null)
                    return { docs: [], next: null };
                let query = collection.orderBy('createdAt', 'desc');
                if (after !== undefined) {
                    if (!(0, mediaPricing_1.validMediaId)(after))
                        throw (0, campaignOffers_1.problem)('Ungültige Seite.');
                    const anchor = await collection.doc(after).get();
                    if (!anchor.exists || !anchor.get('createdAt'))
                        throw (0, campaignOffers_1.problem)('Ungültige Seite.');
                    query = query.startAfter(anchor);
                }
                const result = await query.limit(101).get();
                return { docs: result.docs.slice(0, 100), next: result.size > 100 ? result.docs[99].id : null };
            }
            const [groups, pilots] = await Promise.all([
                data.id !== undefined ? { docs: [await (0, campaignOffers_1.campaignRef)(data.id).get()], next: null } : page((0, campaignOffers_1.campaigns)(), (_o = data.after) === null || _o === void 0 ? void 0 : _o.campaigns),
                page((0, campaignPayments_1.sponsors)(), data.id !== undefined ? null : (_p = data.after) === null || _p === void 0 ? void 0 : _p.sponsors)
            ]);
            const retired = pilots.docs.filter(c => c.get('status') === 'unavailable' && (0, mediaPricing_1.validMediaId)(c.get('buyer')) && !c.get('reviewRequired'));
            const payments = retired.length ? await admin.firestore().getAll(...retired.map(c => admin.firestore().doc('promotionPayments/' + (0, mediaPricing_1.mediaKey)(['sponsor', c.id, c.get('buyer')]))), { fieldMask: ['state'] }) : [];
            const paymentByOffer = new Map(retired.map((c, i) => { var _a; return [c.id, (_a = payments[i].get('state')) !== null && _a !== void 0 ? _a : 'refundReview']; }));
            return { next: groups.next || pilots.next ? { campaigns: groups.next, sponsors: pilots.next } : null,
                campaigns: groups.docs.filter(campaignOffers_1.isEditorialCampaign).map(c => {
                    var _a, _b, _c, _d, _e, _f;
                    return ({ ...(0, campaignOffers_1.summary)(c), ...((0, campaignSeats_1.isRound)(c) && { adsBound: !!c.get('creativeVersions'), reserved: (0, campaignSeats_1.seatsOf)(c).filter(s => s.state === 'reserved').reduce((n, s) => { var _a; return n + (((_a = s.positions) === null || _a === void 0 ? void 0 : _a.length) || 1); }, 0), waiting: (0, campaignSeats_1.seatsOf)(c).filter(s => s.state === 'waiting').length }),
                        live: (0, campaignOffers_1.isLandingLive)(c), adMode: (_a = c.get('adMode')) !== null && _a !== void 0 ? _a : null, adBooking: (_b = c.get('adBooking')) !== null && _b !== void 0 ? _b : null, metaState: (_c = c.get('metaState')) !== null && _c !== void 0 ? _c : null, tiktokState: (_d = c.get('tiktokState')) !== null && _d !== void 0 ? _d : null,
                        facebookState: (_e = c.get('facebookState')) !== null && _e !== void 0 ? _e : null, instagramState: (_f = c.get('instagramState')) !== null && _f !== void 0 ? _f : null,
                        errors: dashboardErrors(c) });
                }), sponsors: pilots.docs.map(c => {
                    var _a;
                    return ({ id: c.id, partner: c.get('partner'), status: c.get('status') === 'active' && c.get('chatPaused') ? 'paused' : c.get('status'), count: c.get('count'),
                        payment: c.get('reviewRequired') ? 'refundReview' : (_a = paymentByOffer.get(c.id)) !== null && _a !== void 0 ? _a : null });
                }) };
        }
        default: throw new https_1.HttpsError('invalid-argument', 'Unknown action.');
    }
});
//# sourceMappingURL=promotions.js.map