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
exports.promotionAction = (0, https_1.onCall)({ region: 'us-central1', secrets: ['HAUAU_STRIPE_ADMIN_TEST_KEY', 'AGENTADS_PUBLISHER_KEY'] }, async ({ auth, data, rawRequest }) => {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m;
    const action = data === null || data === void 0 ? void 0 : data.action;
    if (action === 'prices')
        return (0, campaignPrices_1.prices)();
    if (action === 'campaignAnswerAudio') {
        const ref = (0, campaignOffers_1.campaignRef)(data.id);
        const expiresIn = 5 * 60000;
        const source = await ref.firestore.runTransaction(async (tx) => {
            const c = await tx.get(ref), offer = await (0, mediaPricing_1.readMediaOffer)(tx, data.item);
            if (!await (0, campaignOffers_1.campaignAccess)(tx, ref.id, offer, auth === null || auth === void 0 ? void 0 : auth.uid))
                throw (0, campaignOffers_1.problem)('Diese Aufnahme ist nicht verfügbar.');
            const receipt = await tx.get(ref.collection('consents').doc(offer.sellerId));
            const preview = !(0, campaignOffers_1.isLandingLive)(c) && (0, campaignOffers_1.mayPreview)(c, auth === null || auth === void 0 ? void 0 : auth.uid) && (auth === null || auth === void 0 ? void 0 : auth.uid) === offer.sellerId;
            const approved = receipt.get('includeQuestions') === true && receipt.get('acceptedAt');
            if (!preview && !approved)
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
        const c = await (0, campaignOffers_1.campaignRef)(data.id).get();
        const live = (0, campaignOffers_1.isLandingLive)(c), invited = (0, campaignOffers_1.mayPreview)(c, auth === null || auth === void 0 ? void 0 : auth.uid);
        if (!live && !invited && (0, campaignOffers_1.isEditorialCampaign)(c) && c.get('adMode') === 'automatic' && c.get('published') &&
            ['funded', 'submitted'].includes(c.get('status')) && Date.now() < c.get('start')) {
            return { upcoming: true, page: { title: c.get('page').title }, start: c.get('start'), id: c.id };
        }
        if (!live && !invited)
            throw new https_1.HttpsError('not-found', 'Diese Kampagne ist zurzeit nicht öffentlich.');
        const lineup = (0, campaignSeats_1.isRound)(c) && c.get('status') === 'recruiting' ? (0, campaignSeats_1.candidatesOf)(c).filter(i => i.ownerId === (auth === null || auth === void 0 ? void 0 : auth.uid)) : c.get('items');
        const { offers, questions, publicLicenses } = await c.ref.firestore.runTransaction(async (tx) => {
            if (c.get('pageKind') === 'creator') {
                const current = await tx.get(c.ref);
                if (!(0, campaignOffers_1.isLandingLive)(current) || current.get('signature') !== c.get('signature'))
                    throw (0, campaignOffers_1.problem)('Die Seite wurde geändert. Bitte erneut öffnen.');
            }
            const publicLicenses = new Map();
            const offers = await (0, campaignOffers_1.currentItems)(tx, c, live || !invited, lineup, false, true, publicLicenses);
            const questions = new Map();
            const consents = new Map();
            for (const offer of offers) {
                if (!(0, mediaPricing_1.currentMediaCurrency)(offer.currency) || publicLicenses.get(offer.key) === null || questions.has(offer.key))
                    continue;
                let receipt = consents.get(offer.sellerId);
                if (!receipt) {
                    receipt = await tx.get(c.ref.collection('consents').doc(offer.sellerId));
                    consents.set(offer.sellerId, receipt);
                }
                const ownPreview = !live && invited && (auth === null || auth === void 0 ? void 0 : auth.uid) === offer.sellerId;
                const approved = receipt.get('includeQuestions') === true && receipt.get('acceptedAt');
                questions.set(offer.key, approved || ownPreview ? await (0, preparedContent_1.productQuestions)(tx, offer, ownPreview ? undefined : approved) : []);
            }
            return { offers, questions, publicLicenses };
        }, { readOnly: true });
        if (action === 'landingTranslation') {
            const page = c.get('page'), allowed = new Set([(_a = page.look) === null || _a === void 0 ? void 0 : _a.lead, (_b = page.look) === null || _b === void 0 ? void 0 : _b.accentText, page.description, page.title].filter(Boolean));
            for (const rows of questions.values())
                for (const row of rows) {
                    allowed.add(row.question);
                    allowed.add(row.answer);
                }
            return (0, campaignTranslation_1.translateLanding)(c.ref, data.language, data.texts, allowed);
        }
        const sellers = [...new Set(offers.filter(o => (0, mediaPricing_1.currentMediaCurrency)(o.currency)).map(o => o.sellerId))];
        const profiles = new Map((sellers.length ? await c.ref.firestore.getAll(...sellers.map(uid => c.ref.firestore.collection('users').doc(uid))) : []).map(doc => [doc.id, doc.data()]));
        const items = lineup.map((stored, i) => {
            var _a, _b;
            const rights = publicLicenses.get(offers[i].key);
            if (!(0, mediaPricing_1.currentMediaCurrency)(offers[i].currency) || rights === null)
                return null;
            const licensed = (_a = rights === null || rights === void 0 ? void 0 : rights.licensedDownload) !== null && _a !== void 0 ? _a : (0, mediaMusicLicense_1.needsMusicTariff)((_b = offers[i].musicRights) === null || _b === void 0 ? void 0 : _b.kind);
            const { version, ownerId, picture, tags, ...item } = stored;
            const profile = profiles.get(offers[i].sellerId), sellerDisclosure = (0, sellerDisclosure_1.publicSeller)(profile === null || profile === void 0 ? void 0 : profile.sellerDisclosure);
            const avatar = offers[i].avatar;
            const publicName = (0, publicAvatarDirectory_1.projectPublicAvatar)(avatar.id, avatar.data());
            const thumb = (0, mediaTimeline_1.separatePreviewUrl)(offers[i].thumbUrl, offers[i].mediaUrl);
            return { ...item, explicitContent: offers[i].explicitContent === true, ...(live && { position: i + 1, version }), questions: questions.get(offers[i].key), ...((thumb === null || thumb === void 0 ? void 0 : thumb.startsWith('https://')) && { thumbnail: thumb }), owner: (0, publicAvatarDirectory_1.releasedAvatarName)(publicName), publicName: (0, publicAvatarDirectory_1.releasedAvatarName)(publicName), cents: offers[i].cents, currency: offers[i].currency, creditPriceEurCents: licensed ? null : offers[i].credits,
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
        return { page: c.get('page'), published: live, items: preview, id: c.id, seatLimit: c.get('pageKind') === 'creator' ? items.length : (_c = c.get('seatLimit')) !== null && _c !== void 0 ? _c : 4,
            ...(c.get('pageKind') === 'creator' && { pageKind: 'creator', creatorName: (_e = (_d = preview.find((row) => row)) === null || _d === void 0 ? void 0 : _d.publicName) !== null && _e !== void 0 ? _e : '' }) };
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
    if (action === 'sponsorDetails') {
        const c = await (0, campaignPayments_1.sponsors)().doc((0, campaignOffers_1.campaignRef)(data.id).id).get();
        if (!c.exists)
            throw (0, campaignOffers_1.problem)('Offer unavailable.');
        return { partner: c.get('partner'), net: c.get('amount'), status: c.get('status'), limit: c.get('limit'), count: c.get('count') };
    }
    if (action === 'sponsorCheckout')
        return (0, campaignPayments_1.promotionCheckout)(uid, data.id, true);
    if (action === 'confirmReturn')
        return (0, campaignPayments_1.confirmPromotionReturn)(uid, data.sessionId);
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
    if (action === 'creatorPreviewTranslation')
        return (0, creatorLandingPages_1.creatorPreviewTranslation)(uid, data);
    if (action === 'myAvatars')
        return (0, campaignDiscovery_1.myAvatars)(uid, data.after);
    if (action === 'myCampaignMedia')
        return (0, campaignDiscovery_1.avatarMedia)(data, uid);
    if (action === 'applyForCampaign')
        return (0, campaignApplications_1.applyForCampaign)(uid, data.genre, data.item);
    if (action === 'myApplications')
        return (0, campaignApplications_1.listApplications)(uid, data.after);
    if (action === 'withdrawApplication')
        return (0, campaignApplications_1.withdrawApplication)(uid, data.id);
    if (action === 'invitations') {
        const docs = data.id === undefined ? (await (0, campaignOffers_1.campaigns)().where('owners', 'array-contains', uid).get()).docs : [await (0, campaignOffers_1.campaignRef)(data.id).get()];
        const items = await Promise.all(docs.map(async (c) => {
            var _a;
            const offer = (0, campaignOffers_1.ownerInvitation)(c, uid);
            if (offer && !(0, campaignSeats_1.isRound)(c) && !offer.confirmedByMe && offer.status === 'invited') {
                offer.acceptedByMe = (await c.ref.collection('consents').doc(uid).get()).exists;
            }
            if (offer && data.cardCopy === true) {
                const { page, items, ...state } = offer;
                const copy = JSON.stringify({ page: { title: page.title, description: page.description || '' },
                    items: items.map(({ owner, name, positions }) => ({ owner, name, ...(positions && { positions }) })) });
                const revision = (0, mediaPricing_1.mediaKey)([copy]);
                return { ...state, copyRevision: revision, cardCopy: ((_a = data.knownCopy) === null || _a === void 0 ? void 0 : _a[c.id]) === revision ? null : copy };
            }
            return offer;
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
                return (0, fanVideos_1.fanVideoSettings)(data);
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
            const account = await admin.auth().getUserByEmail(email);
            const status = await (0, centWallet_1.normalizeWallet)(db.collection('users').doc(account.uid));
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
                if (!cursor.exists)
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
                    return ({ id: d.id, email: d.get('email'), action: (_a = d.get('action')) !== null && _a !== void 0 ? _a : 'gift', reason: (_b = d.get('reason')) !== null && _b !== void 0 ? _b : '',
                        issuer: d.get('issuer'), at: d.get('createdAt').toMillis(), ...(d.get('action') === 'premium'
                            ? { ...(0, premiumGift_1.premiumGiftFields)(d.data()), start: (_c = d.get('start')) !== null && _c !== void 0 ? _c : null, giftUntil: d.get('giftUntil') }
                            : { credits: d.get('credits'), balanceAfter: d.get('balanceAfter') }) });
                }), more: rows.length > pageSize };
        }
        case 'giftCredits':
            if (role !== 'principal')
                throw new https_1.HttpsError('permission-denied', 'Hauptadmin erforderlich.');
            return (0, creditGifts_1.grantCreditGift)(db, admin.auth(), uid, { id: data.id, email: data.email, credits: data.credits, action: data.operation, reason: data.reason, ...(0, premiumGift_1.premiumGiftFields)(data) });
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
            if (data.id !== 'showcase-master-text-v1') {
                await ref.set({ page, by: uid, updatedAt: (0, campaignOffers_1.stamp)() });
                return { ok: true };
            }
            if (!((_m = page.look) === null || _m === void 0 ? void 0 : _m.lead) || !page.look.accentText || !page.description)
                throw (0, campaignOffers_1.problem)('Alle drei Mastertexte werden benötigt.');
            return db.runTransaction(async (tx) => {
                const doc = await tx.get(ref), revision = doc.get('revision') || 0;
                if (revision !== data.revision)
                    throw new https_1.HttpsError('aborted', 'Die Mastertexte wurden inzwischen geändert.');
                tx.set(ref, { page, revision: revision + 1, by: uid, updatedAt: (0, campaignOffers_1.stamp)() });
                return { revision: revision + 1 };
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
            const [groups, pilots] = await Promise.all([(0, campaignOffers_1.campaigns)().orderBy('createdAt', 'desc').limit(100).get(), (0, campaignPayments_1.sponsors)().orderBy('createdAt', 'desc').limit(100).get()]);
            return { campaigns: groups.docs.filter(campaignOffers_1.isEditorialCampaign).map(c => {
                    var _a, _b, _c, _d, _e, _f;
                    return ({ ...(0, campaignOffers_1.summary)(c), ...((0, campaignSeats_1.isRound)(c) && { adsBound: !!c.get('creativeVersions'), reserved: (0, campaignSeats_1.seatsOf)(c).filter(s => s.state === 'reserved').reduce((n, s) => { var _a; return n + (((_a = s.positions) === null || _a === void 0 ? void 0 : _a.length) || 1); }, 0), waiting: (0, campaignSeats_1.seatsOf)(c).filter(s => s.state === 'waiting').length }),
                        live: (0, campaignOffers_1.isLandingLive)(c), adMode: (_a = c.get('adMode')) !== null && _a !== void 0 ? _a : null, adBooking: (_b = c.get('adBooking')) !== null && _b !== void 0 ? _b : null, metaState: (_c = c.get('metaState')) !== null && _c !== void 0 ? _c : null, tiktokState: (_d = c.get('tiktokState')) !== null && _d !== void 0 ? _d : null,
                        facebookState: (_e = c.get('facebookState')) !== null && _e !== void 0 ? _e : null, instagramState: (_f = c.get('instagramState')) !== null && _f !== void 0 ? _f : null,
                        errors: [c.get('deliveryError'), c.get('facebookError'), c.get('instagramError'), c.get('metaError'), c.get('tiktokError')].filter(Boolean) });
                }), sponsors: pilots.docs.map(c => ({ id: c.id, partner: c.get('partner'), status: c.get('status'), count: c.get('count') })) };
        }
        default: throw new https_1.HttpsError('invalid-argument', 'Unknown action.');
    }
});
//# sourceMappingURL=promotions.js.map