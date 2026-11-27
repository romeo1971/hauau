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
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const campaignCatalog_1 = require("./campaignCatalog");
const campaignPrices_1 = require("./campaignPrices");
const campaignOffers_1 = require("./campaignOffers");
const campaignPayments_1 = require("./campaignPayments");
const mediaPricing_1 = require("./mediaPricing");
const sellerWithdrawal_1 = require("./sellerWithdrawal");
const publicAvatarDirectory_1 = require("./publicAvatarDirectory");
const sellerDisclosure_1 = require("./sellerDisclosure");
const mediaTimeline_1 = require("./mediaTimeline");
const centWallet_1 = require("./centWallet");
const creditGifts_1 = require("./creditGifts");
const campaignApplications_1 = require("./campaignApplications");
const campaignArtistIndex_1 = require("./campaignArtistIndex");
const campaignDiscovery_1 = require("./campaignDiscovery");
const campaignSeats_1 = require("./campaignSeats");
exports.promotionAction = (0, https_1.onCall)({ region: 'us-central1' }, async ({ auth, data, rawRequest }) => {
    var _a, _b, _c, _d;
    const action = data === null || data === void 0 ? void 0 : data.action;
    if (action === 'prices')
        return (0, campaignPrices_1.prices)();
    if (action === 'landing') {
        const c = await (0, campaignOffers_1.campaignRef)(data.id).get();
        const live = (0, campaignOffers_1.isLandingLive)(c), invited = (0, campaignOffers_1.mayPreview)(c, auth === null || auth === void 0 ? void 0 : auth.uid);
        if (!live && !invited && c.exists && c.get('adMode') === 'automatic' && c.get('published') &&
            ['funded', 'submitted'].includes(c.get('status')) && Date.now() < c.get('start')) {
            return { upcoming: true, page: c.get('page'), start: c.get('start'), id: c.id };
        }
        if (!live && !invited)
            throw new https_1.HttpsError('not-found', 'Diese Kampagne ist zurzeit nicht öffentlich.');
        const lineup = (0, campaignSeats_1.isRound)(c) && c.get('status') === 'recruiting' ? (0, campaignSeats_1.candidatesOf)(c).filter(i => i.ownerId === (auth === null || auth === void 0 ? void 0 : auth.uid)) : c.get('items');
        const offers = await c.ref.firestore.runTransaction(tx => (0, campaignOffers_1.currentItems)(tx, c, !invited, lineup), { readOnly: true });
        const profiles = await c.ref.firestore.getAll(...offers.map(o => c.ref.firestore.collection('users').doc(o.sellerId)));
        const items = lineup.map((stored, i) => {
            const { version, ownerId, picture, tags, ...item } = stored;
            const profile = profiles[i].data(), sellerDisclosure = (0, sellerDisclosure_1.publicSeller)(profile === null || profile === void 0 ? void 0 : profile.sellerDisclosure);
            const avatar = offers[i].avatar;
            const publicName = (0, publicAvatarDirectory_1.projectPublicAvatar)(avatar.id, avatar.data());
            const thumb = (0, mediaTimeline_1.separatePreviewUrl)(offers[i].thumbUrl, offers[i].mediaUrl);
            return { ...item, ...((thumb === null || thumb === void 0 ? void 0 : thumb.startsWith('https://')) && { thumbnail: thumb }), owner: (sellerDisclosure === null || sellerDisclosure === void 0 ? void 0 : sellerDisclosure.name) || (publicName === null || publicName === void 0 ? void 0 : publicName.nickname) || (publicName === null || publicName === void 0 ? void 0 : publicName.firstName) || 'Avatar', cents: offers[i].cents, currency: offers[i].currency, creditPriceEurCents: offers[i].credits,
                sellerReady: (0, mediaTimeline_1.sellerReadyForSales)(profile) && !!sellerDisclosure, ...(offers[i].cents > 0 && sellerDisclosure && { sellerDisclosure }) };
        });
        return { page: c.get('page'), published: live, items, id: c.id, seatLimit: (_a = c.get('seatLimit')) !== null && _a !== void 0 ? _a : 4 };
    }
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    const uid = auth.uid, db = admin.firestore();
    if (action === 'sponsor' || action === 'impression') {
        if (((_b = auth.token.firebase) === null || _b === void 0 ? void 0 : _b.sign_in_provider) === 'anonymous' || !auth.token.email_verified ||
            /bot\b|crawler|spider|headless/i.test(String((_c = rawRequest.headers['user-agent']) !== null && _c !== void 0 ? _c : '')))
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
        const mine = await (0, campaignOffers_1.campaigns)().where('owners', 'array-contains', uid).get();
        return { items: await Promise.all(mine.docs.map(async (c) => {
                const confirmedByMe = c.get('confirmed').includes(uid);
                if ((0, campaignSeats_1.isRound)(c)) {
                    const seat = (0, campaignSeats_1.mySeat)(c, uid), item = (0, campaignSeats_1.candidatesOf)(c).find(i => i.ownerId === uid);
                    return { ...(0, campaignOffers_1.summary)(c), items: [{ name: item.name, owner: item.owner }], signature: c.get('signature'), confirmedByMe,
                        seat: { state: seat.state, until: seat.until, nextRound: seat.nextRound }, acceptedByMe: seat.sequence > 0 };
                }
                const acceptedByMe = confirmedByMe || (c.get('status') === 'invited' && (await c.ref.collection('consents').doc(uid).get()).exists);
                return { ...(0, campaignOffers_1.summary)(c), signature: c.get('signature'), confirmedByMe, acceptedByMe };
            })) };
    }
    if (action === 'consent')
        return (0, campaignOffers_1.consent)(uid, data.id, data.signature, 'accept', data.nextRound === true);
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
        case 'payoutTariff':
        case 'setPayoutTariff':
            if (role !== 'principal')
                throw new https_1.HttpsError('permission-denied', 'Hauptadmin erforderlich.');
            if (action === 'setPayoutTariff')
                await (0, sellerWithdrawal_1.setPayoutTariff)(uid, data);
            return { tariff: (_d = (await (0, sellerWithdrawal_1.payoutTariff)())) !== null && _d !== void 0 ? _d : null };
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
            let q = db.collection('adminCreditGifts').orderBy('createdAt', 'desc').limit(51);
            if (data.after) {
                if (!(0, mediaPricing_1.validMediaId)(data.after))
                    throw (0, campaignOffers_1.problem)('Ungültige Buchungsnummer.');
                const cursor = await db.collection('adminCreditGifts').doc(data.after).get();
                if (!cursor.exists)
                    throw (0, campaignOffers_1.problem)('Unbekannte Buchungsnummer.');
                q = q.startAfter(cursor);
            }
            const rows = (await q.get()).docs;
            return { items: rows.slice(0, 50).map(d => {
                    var _a, _b;
                    return ({ id: d.id, email: d.get('email'), action: (_a = d.get('action')) !== null && _a !== void 0 ? _a : 'gift', reason: (_b = d.get('reason')) !== null && _b !== void 0 ? _b : '',
                        issuer: d.get('issuer'), credits: d.get('credits'), balanceAfter: d.get('balanceAfter'), at: d.get('createdAt').toMillis() });
                }), more: rows.length > 50 };
        }
        case 'giftCredits':
            if (role !== 'principal')
                throw new https_1.HttpsError('permission-denied', 'Hauptadmin erforderlich.');
            return (0, creditGifts_1.grantCreditGift)(db, admin.auth(), uid, { id: data.id, email: data.email, credits: data.credits, action: data.operation, reason: data.reason });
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
        case 'create': return (0, campaignOffers_1.createOffer)(uid, data);
        case 'bookSponsor': return (0, campaignPayments_1.sponsorOffer)(uid, data);
        case 'templates': return { publicOrigin: (0, campaignPayments_1.baseUrl)(), items: (await db.collection('campaignTemplates').get()).docs.map(d => ({ id: d.id, ...d.data() })) };
        case 'saveTemplate': {
            if (!(0, mediaPricing_1.validMediaId)(data.id))
                throw (0, campaignOffers_1.problem)('Invalid template.');
            await db.collection('campaignTemplates').doc(data.id).set({ page: (0, campaignOffers_1.design)(data.page), by: uid, updatedAt: (0, campaignOffers_1.stamp)() });
            return { ok: true };
        }
        case 'placements': {
            const ref = (0, campaignOffers_1.campaignRef)(data.id), c = await ref.get();
            if (!c.exists)
                throw (0, campaignOffers_1.problem)('Kampagne nicht gefunden.');
            const owners = c.get('owners');
            const receipts = await db.getAll(...owners.flatMap(uid => [
                ref.collection('consents').doc(uid), db.collection('promotionPayments').doc((0, mediaPricing_1.mediaKey)(['owner', ref.id, uid]))
            ]));
            return { items: owners.map((uid, i) => {
                    var _a, _b, _c, _d, _e;
                    const receipt = receipts[2 * i], payment = receipts[2 * i + 1];
                    const seat = (0, campaignSeats_1.isRound)(c) ? (0, campaignSeats_1.mySeat)(c, uid) : undefined;
                    return { ownerId: uid, ...(seat && { state: seat.state, until: seat.until }), media: ((0, campaignSeats_1.isRound)(c) ? (0, campaignSeats_1.candidatesOf)(c) : c.get('items')).filter((item) => item.ownerId === uid).map((item) => ({ owner: item.owner, name: item.name })),
                        acceptedAt: (_b = (_a = receipt.get('acceptedAt')) === null || _a === void 0 ? void 0 : _a.toMillis()) !== null && _b !== void 0 ? _b : null, payment: c.get('paid') ? ((_c = payment.get('state')) !== null && _c !== void 0 ? _c : 'outstanding') : 'free',
                        paidAt: (_e = (_d = payment.get('paidAt')) === null || _d === void 0 ? void 0 : _d.toMillis()) !== null && _e !== void 0 ? _e : null };
                }) };
        }
        case 'dashboard': {
            const [groups, pilots] = await Promise.all([(0, campaignOffers_1.campaigns)().orderBy('createdAt', 'desc').limit(100).get(), (0, campaignPayments_1.sponsors)().orderBy('createdAt', 'desc').limit(100).get()]);
            return { campaigns: groups.docs.map(c => {
                    var _a, _b, _c, _d;
                    return ({ ...(0, campaignOffers_1.summary)(c), ...((0, campaignSeats_1.isRound)(c) && { adsBound: !!c.get('creativeVersions'), reserved: (0, campaignSeats_1.seatsOf)(c).filter(s => s.state === 'reserved').length, waiting: (0, campaignSeats_1.seatsOf)(c).filter(s => s.state === 'waiting').length }),
                        live: (0, campaignOffers_1.isLandingLive)(c), adMode: (_a = c.get('adMode')) !== null && _a !== void 0 ? _a : null, adBooking: (_b = c.get('adBooking')) !== null && _b !== void 0 ? _b : null, metaState: (_c = c.get('metaState')) !== null && _c !== void 0 ? _c : null, tiktokState: (_d = c.get('tiktokState')) !== null && _d !== void 0 ? _d : null,
                        errors: [c.get('deliveryError'), c.get('metaError'), c.get('tiktokError')].filter(Boolean) });
                }), sponsors: pilots.docs.map(c => ({ id: c.id, partner: c.get('partner'), status: c.get('status'), count: c.get('count') })) };
        }
        default: throw new https_1.HttpsError('invalid-argument', 'Unknown action.');
    }
});
//# sourceMappingURL=promotions.js.map