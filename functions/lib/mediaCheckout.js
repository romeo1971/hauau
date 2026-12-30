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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.copyMediaToMoments = exports.mediaCheckoutWebhook = exports.cancelMediaCheckout = exports.verifyMediaCheckoutReturn = exports.createMediaCheckoutSession = exports.getMediaStripe = void 0;
exports.startMediaCheckout = startMediaCheckout;
exports.cancelReservedCheckout = cancelReservedCheckout;
exports.expireMediaCheckout = expireMediaCheckout;
exports.handleMediaPurchaseWebhook = handleMediaPurchaseWebhook;
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const avatarAccess_1 = require("./avatarAccess");
const mediaCardAuthentication_1 = require("./mediaCardAuthentication");
const marketWallet_1 = require("./marketWallet");
const invoiceBasis_1 = require("./invoiceBasis");
const functions = __importStar(require("firebase-functions/v1"));
const mediaBuyerAccess_1 = require("./mediaBuyerAccess");
const stripe_1 = __importDefault(require("stripe"));
const admin = __importStar(require("firebase-admin"));
const campaignCart_1 = require("./campaignCart");
const mediaPricing_1 = require("./mediaPricing");
const mediaMoment_1 = require("./mediaMoment");
const mediaCheckoutReservation_1 = require("./mediaCheckoutReservation");
const mediaTimeline_1 = require("./mediaTimeline");
const sellerDisclosure_1 = require("./sellerDisclosure");
const purchaseConfirmation_1 = require("./purchaseConfirmation");
const campaignOffers_1 = require("./campaignOffers");
const mediaDeletion_1 = require("./mediaDeletion");
const mediaDuplicatePayment_1 = require("./mediaDuplicatePayment");
const sellerOnboarding_1 = require("./sellerOnboarding");
const mediaSettlementAdjustments_1 = require("./mediaSettlementAdjustments");
const mediaMusicLicense_1 = require("./mediaMusicLicense");
const mediaCheckoutScope_1 = require("./mediaCheckoutScope");
const mediaDirectFees_1 = require("./mediaDirectFees");
const stripeEnvironment_1 = require("./stripeEnvironment");
// Stripe nur initialisieren wenn Secret Key vorhanden
const getMediaStripe = (testOnly = false) => {
    return new stripe_1.default((0, stripeEnvironment_1.stripeKey)(testOnly));
};
exports.getMediaStripe = getMediaStripe;
/**
 * Cloud Function: Stripe Checkout Session für Media-Kauf
 */
exports.createMediaCheckoutSession = functions
    .region('us-central1')
    .https.onCall(async (data, context) => {
    var _a, _b, _c, _d;
    if (!context.auth || ((_b = (_a = context.auth.token) === null || _a === void 0 ? void 0 : _a.firebase) === null || _b === void 0 ? void 0 : _b.sign_in_provider) === 'anonymous') {
        throw new functions.https.HttpsError('unauthenticated', 'Nutzer muss angemeldet sein');
    }
    if ((data === null || data === void 0 ? void 0 : data.expectedBuyerId) !== undefined && data.expectedBuyerId !== context.auth.uid)
        throw new functions.https.HttpsError('permission-denied', 'Account changed');
    return startMediaCheckout(context.auth.uid, data, exports.getMediaStripe, (0, purchaseConfirmation_1.confirmedOrderAddress)(context.auth.token), (_d = (_c = context.rawRequest) === null || _c === void 0 ? void 0 : _c.get) === null || _d === void 0 ? void 0 : _d.call(_c, 'origin'));
});
// Older return links have no buyer binding on this device. Only confirm
// a relationship with the caller's own order or ledger, without touching Stripe.
exports.verifyMediaCheckoutReturn = functions.region('us-central1').https.onCall(async (data, context) => {
    var _a, _b, _c, _d;
    const uid = (_a = context.auth) === null || _a === void 0 ? void 0 : _a.uid, id = data === null || data === void 0 ? void 0 : data.sessionId;
    if (!uid || ((_d = (_c = (_b = context.auth) === null || _b === void 0 ? void 0 : _b.token) === null || _c === void 0 ? void 0 : _c.firebase) === null || _d === void 0 ? void 0 : _d.sign_in_provider) === 'anonymous' || (data === null || data === void 0 ? void 0 : data.expectedBuyerId) !== uid)
        throw new functions.https.HttpsError('permission-denied', 'Account changed');
    if (typeof id !== 'string' || !/^cs_[A-Za-z0-9_]{1,250}$/.test(id))
        throw new functions.https.HttpsError('invalid-argument', 'Invalid checkout');
    const db = admin.firestore();
    const owned = await db.runTransaction(async (tx) => {
        if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
            return false;
        const receipt = await tx.get(db.collection('users').doc(uid).collection('transactions').doc(id));
        if (receipt.exists)
            return receipt.get('stripeSessionId') === id &&
                (receipt.get('userId') == null || receipt.get('userId') === uid) &&
                ['media_purchase', 'media_payment_declined', 'media_purchase_duplicate', 'media_purchase_refund'].includes(receipt.get('type'));
        const orders = await tx.get(db.collection('mediaCheckoutOrders').where('sessionId', '==', id)
            .where('userId', '==', uid).select('expired').limit(1));
        return !orders.empty && !orders.docs[0].get('expired');
    }, { readOnly: true });
    return { owned };
});
// An unpaid order created before music-rights classification may still point to
// a staged older file. Check the original it will actually deliver.
async function mayDeliverEarlierSingle(tx, saved, known) {
    var _a, _b;
    try {
        const offer = known !== null && known !== void 0 ? known : await (0, mediaPricing_1.readMediaOffer)(tx, saved, 'historical');
        if (!saved.sourceCreatedAt || offer.sellerId !== saved.sellerId ||
            ((_a = offer.sourceIdentityUrl) !== null && _a !== void 0 ? _a : offer.mediaUrl) !== ((_b = saved.sourceIdentityUrl) !== null && _b !== void 0 ? _b : saved.mediaUrl) ||
            !offer.sourceCreatedAt.isEqual(saved.sourceCreatedAt) || !await (0, mediaMusicLicense_1.permitsMusicSample)(offer))
            return false;
        if (!saved.staged)
            return true;
        const path = (0, mediaMoment_1.sourcePath)(offer, offer.mediaUrl);
        if (!path)
            return false;
        const bucket = admin.storage().bucket();
        const [[current], [staged]] = await Promise.all([bucket.file(path).getMetadata(),
            bucket.file('protectedMediaCheckout/' + saved.orderKey + '/original').getMetadata()]);
        return !!current.md5Hash && current.md5Hash === staged.md5Hash && current.size === staged.size &&
            await (0, mediaMusicLicense_1.permitsMusicSample)(offer, String(current.generation));
    }
    catch (error) {
        const code = error.code;
        if (code === 404 || ['not-found', 'failed-precondition', 'invalid-argument'].includes(String(code)))
            return false;
        throw error;
    }
}
// A refund may still be pending after the duplicate receipt was committed.
// Only the interactive return can use that receipt. The Stripe webhook must
// keep failing and retrying until the refund has actually been reconciled.
async function settleReturnedSession(uid, session, client, account) {
    try {
        await handleMediaPurchaseWebhook(session, admin, client, account);
    }
    catch (error) {
        const receipt = await admin.firestore().collection('users').doc(uid)
            .collection('transactions').doc(session.id).get();
        if (receipt.get('type') !== 'media_purchase_duplicate' || receipt.get('userId') !== uid ||
            receipt.get('stripeSessionId') !== session.id || !(0, mediaCheckoutScope_1.matchesCheckoutScope)(receipt.data(), account))
            throw error;
    }
}
async function startMediaCheckout(uid, data, client, orderEmail, origin) {
    const db = admin.firestore();
    for (let attempt = 0; attempt < 5; attempt++) {
        const action = await (0, mediaCheckoutReservation_1.withCartCheck)(client, () => (0, mediaPricing_1.runMediaTransaction)(db, async (tx) => {
            var _a, _b, _c, _d, _e, _f, _g, _h;
            const { offer, medium } = await (0, mediaPricing_1.readMediaSource)(tx, data !== null && data !== void 0 ? data : {});
            const promoted = await (0, campaignOffers_1.campaignAccess)(tx, data.campaignId, offer);
            if (data.campaignId && !promoted)
                throw new functions.https.HttpsError('failed-precondition', 'Kampagnenangebot nicht verfügbar.');
            // Check the gallery tier below only for new reservations. A genuine
            // in-flight Stripe payment can still be recovered after Premium ends.
            if (offer.sellerId !== uid && !promoted && !(await (0, mediaTimeline_1.publishedItems)(tx, uid, offer.avatar, data, offer, undefined, 'reserved')).length) {
                throw new functions.https.HttpsError('permission-denied', 'Media is not published');
            }
            const purchases = db.collection('users').doc(uid).collection('purchased_media');
            const [receipt, legacy] = await Promise.all([(0, mediaPricing_1.scopedReceipt)(tx, purchases, offer.key, offer.documentId, offer.sourceCreated, [offer.mediaUrl, ...offer.historicalUrls], offer.sourceCreatedAt), tx.get(purchases.doc(offer.mediaId))]);
            if (receipt.exists || await (0, mediaPricing_1.legacyOwnership)(tx, legacy, offer, true)) {
                const paidSession = (_a = receipt.data()) === null || _a === void 0 ? void 0 : _a.stripeSessionId;
                if (paidSession)
                    return { paid: paidSession };
                throw new functions.https.HttpsError('already-exists', 'Media already purchased');
            }
            (0, mediaPricing_1.requireSingleOffer)(offer);
            if (!(0, mediaPricing_1.currentMediaCurrency)(offer.currency)) {
                const old = await (0, mediaCheckoutReservation_1.currentOrder)(tx, uid, offer);
                if (old) {
                    tx.update((0, mediaCheckoutReservation_1.orderRef)(old.orderKey), { closing: true });
                    return { close: old.orderKey };
                }
            }
            (0, mediaPricing_1.checkMediaQuote)(offer, data.amount, data.currency);
            if (uid === offer.sellerId)
                throw new functions.https.HttpsError('failed-precondition', 'Keine Eigenkäufe.');
            const seller = (await tx.get(db.collection('users').doc(offer.sellerId))).data();
            (0, mediaTimeline_1.requireReadySeller)(seller, offer);
            const consent = (0, marketWallet_1.digitalConsent)(data, (0, sellerDisclosure_1.quotedSeller)(seller, data.sellerRevision));
            const amount = (0, mediaPricing_1.stripeUnitAmount)(offer, offer.currency === 'eur' && (promoted || (0, mediaMusicLicense_1.needsMusicTariff)((_b = offer.musicRights) === null || _b === void 0 ? void 0 : _b.kind) || (0, mediaMusicLicense_1.directSaleTerritories)(offer.musicRights)) ? 50 : 200);
            if (promoted)
                await (0, avatarAccess_1.assertAvatarViewer)(tx, offer.avatar, uid);
            const campaignEndsAt = promoted ? (await tx.get((0, campaignOffers_1.campaignRef)(data.campaignId))).get('end') : undefined;
            if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
                throw new functions.https.HttpsError('failed-precondition', 'Account unavailable');
            const active = await (0, mediaCheckoutReservation_1.currentOrder)(tx, uid, offer);
            if (!active) {
                await (0, mediaPricing_1.requireGalleryMedia)(tx, medium);
                const musicLicense = await (0, mediaMusicLicense_1.quoteMusicLicense)(tx, [offer], { buyerId: uid, grossCents: offer.cents, currency: offer.currency, method: 'stripe', bundle: false, sellerAccount: seller.stripeConnectAccountId });
                if (!(0, mediaMoment_1.managedOriginal)(offer))
                    throw new functions.https.HttpsError('failed-precondition', mediaMoment_1.missingPaidOriginal);
                const order = await (0, mediaCheckoutReservation_1.reserveOrder)(tx, uid, offer, amount, campaignEndsAt, promoted ? data.campaignId : undefined, consent, data.returnToLanding === true, { stripeAccount: (0, mediaCheckoutScope_1.sellerCheckoutAccount)(seller), musicLicense, contractSnapshot: (0, purchaseConfirmation_1.purchaseContract)(orderEmail) }, typeof data.origin === 'string' ? (0, sellerOnboarding_1.appOrigin)(data.origin, origin, 'mediaCheckout') : undefined);
                return { open: order };
            }
            if (active.campaignId !== (promoted ? data.campaignId : undefined) || !!active.returnToLanding !== (promoted && data.returnToLanding === true) ||
                (!active.requireCardChallenge || !active.directFees || active.stripeAccount !== (seller === null || seller === void 0 ? void 0 : seller.stripeDirectChargeAccountId)) ||
                (!('musicLicense' in active) && !await mayDeliverEarlierSingle(tx, active, offer)) || ((_c = active.musicRights) === null || _c === void 0 ? void 0 : _c.receiptId) !== ((_d = offer.musicRights) === null || _d === void 0 ? void 0 : _d.receiptId) ||
                (campaignEndsAt !== undefined && active.expires > Math.floor(campaignEndsAt / 1000)) || ((_f = (_e = active.deliveryConsent) === null || _e === void 0 ? void 0 : _e.seller) === null || _f === void 0 ? void 0 : _f.revision) !== consent.seller.revision || active.closing || active.amount !== amount || active.currency !== offer.currency ||
                ((_g = active.sourceIdentityUrl) !== null && _g !== void 0 ? _g : active.mediaUrl) !== ((_h = offer.sourceIdentityUrl) !== null && _h !== void 0 ? _h : offer.mediaUrl) || active.sourceCreated !== offer.sourceCreated ||
                (active.sourceCreatedAt && !offer.sourceCreatedAt.isEqual(active.sourceCreatedAt)) ||
                active.mediaId !== offer.mediaId || active.sellerId !== offer.sellerId) {
                tx.update((0, mediaCheckoutReservation_1.orderRef)(active.orderKey), { closing: true });
                return { close: active.orderKey };
            }
            return { open: active };
        }));
        if (action.paid)
            return { sessionId: action.paid, url: null, alreadyPaid: true, orderKey: null };
        if (action.close) {
            await (0, mediaCheckoutReservation_1.closeOrder)(action.close, client, (session, account) => handleMediaPurchaseWebhook(session, admin, client, account));
            continue;
        }
        const order = action.open;
        await (0, mediaCheckoutReservation_1.prepareOrder)(order);
        const session = await (0, mediaCheckoutReservation_1.stripeSession)(order, client());
        if (!session || session.status === 'expired') {
            await (0, mediaCheckoutReservation_1.markExpired)(order.orderKey, session === null || session === void 0 ? void 0 : session.id);
            continue;
        }
        if (session.payment_status === 'paid' || order.requireCardChallenge && session.status === 'complete') {
            await settleReturnedSession(uid, session, client, order.stripeAccount);
            const completed = await (0, mediaCheckoutReservation_1.orderRef)(order.orderKey).get();
            if (completed.get('expired') && completed.get('reason') === 'seller_tax_review')
                throw new functions.https.HttpsError('failed-precondition', 'Für dieses Rechnungsland oder diese Steuerangaben ist der Download nicht verfügbar.', { reason: 'seller_tax_review' });
            if (completed.get('expired'))
                throw new functions.https.HttpsError('failed-precondition', 'Für diesen Kauf ist eine interaktive Kartenfreigabe deiner Bank erforderlich.', { reason: 'card_authentication' });
            const refundState = completed.get('musicRefundState');
            if (refundState)
                throw new functions.https.HttpsError('failed-precondition', refundState === 'refunded' ? 'Die Zahlung wurde vollständig erstattet.' : 'Die Erstattung deiner Zahlung wird bearbeitet.', { reason: 'music_refund', status: refundState });
            if (!completed.get('fulfilled'))
                throw new functions.https.HttpsError('unavailable', 'Zahlung wird bestätigt.');
            return { sessionId: session.id, url: null, alreadyPaid: true, orderKey: order.orderKey };
        }
        const state = (await (0, mediaCheckoutReservation_1.orderRef)(order.orderKey).get()).data();
        if (state.closing || state.expired || state.fulfilled || !session.url) {
            throw new functions.https.HttpsError('aborted', 'Checkout changed');
        }
        return { sessionId: session.id, url: session.url, alreadyPaid: false, orderKey: order.orderKey };
    }
    throw new functions.https.HttpsError('aborted', 'Checkout changed, please retry');
}
async function cancelReservedCheckout(uid, data, client) {
    if (typeof (data === null || data === void 0 ? void 0 : data.orderKey) !== 'string' || !/^[a-f0-9]{64}$/.test(data.orderKey)) {
        throw new functions.https.HttpsError('invalid-argument', 'Invalid checkout');
    }
    const order = (0, mediaCheckoutReservation_1.orderRef)(data.orderKey);
    const row = (await order.get()).data();
    if (!row || row.userId !== uid || !data.sessionId || row.sessionId !== data.sessionId) {
        throw new functions.https.HttpsError('permission-denied', 'Unknown checkout');
    }
    await (0, mediaCheckoutReservation_1.closeOrder)(order.id, client, (session, account) => settleReturnedSession(uid, session, client, account));
    const final = (await order.get()).data();
    if (!final || final.userId !== uid || final.sessionId !== data.sessionId) {
        throw new functions.https.HttpsError('permission-denied', 'Checkout changed');
    }
    if (final.duplicate === true)
        return { paid: false, duplicate: true };
    return { paid: final.fulfilled === true && final.duplicate !== true && !final.musicRefundState,
        ...(final.expired && ['card_authorization_declined', 'seller_tax_review'].includes(final.reason) && { reason: final.reason }) };
}
exports.cancelMediaCheckout = functions.region('us-central1').https.onCall((data, context) => {
    if (!context.auth)
        throw new functions.https.HttpsError('unauthenticated', 'Sign in required');
    return cancelReservedCheckout(context.auth.uid, data, exports.getMediaStripe);
});
/**
 * Webhook-Handler für Media-Kauf (optional)
 */
exports.mediaCheckoutWebhook = functions
    .region('us-central1')
    .https.onRequest(async (req, res) => {
    var _a, _b, _c, _d;
    const sig = req.headers['stripe-signature'];
    const webhookSecret = (process.env.STRIPE_WEBHOOK_SECRET || ((_a = functions.config().stripe) === null || _a === void 0 ? void 0 : _a.webhook_secret) || '').trim();
    if (!webhookSecret) {
        res.status(500).send('Webhook Secret nicht konfiguriert');
        return;
    }
    const stripe = (0, exports.getMediaStripe)();
    let event;
    try {
        event = stripe.webhooks.constructEvent(req.rawBody, sig, webhookSecret);
    }
    catch (err) {
        res.status(400).send(`Webhook Error: ${err.message}`);
        return;
    }
    if (event.account || !(0, stripeEnvironment_1.stripeModeMatches)(event.livemode) ||
        (event.data.object.object === 'checkout.session' && !(await (0, stripeEnvironment_1.ownsStripeSession)(event.data.object, stripe)))) {
        res.json({ received: true });
        return;
    }
    if ((event.type === 'checkout.session.completed' || event.type === 'checkout.session.expired') && ((_b = event.data.object.metadata) === null || _b === void 0 ? void 0 : _b.type) === 'ghost_cash') {
        try {
            const { settleGhostCash } = await Promise.resolve().then(() => __importStar(require('./ghostCash')));
            await settleGhostCash(stripe, event.data.object);
            res.json({ received: true });
        }
        catch (_e) {
            res.status(500).send('GHOST settlement pending');
        }
        return;
    }
    if ((event.type === 'checkout.session.completed' || event.type === 'checkout.session.expired') && ((_c = event.data.object.metadata) === null || _c === void 0 ? void 0 : _c.type) === 'campaign_cart') {
        try {
            await (0, campaignCart_1.settleCampaignCart)(event.data.object, stripe);
            res.json({ received: true });
        }
        catch (_f) {
            res.status(500).send('Cart settlement pending');
        }
        return;
    }
    try {
        await (0, mediaSettlementAdjustments_1.reconcileSaleEvent)(event, stripe);
    }
    catch (_g) {
        res.status(500).send('Seller settlement pending');
        return;
    }
    if ((event.type === 'checkout.session.completed' || event.type === 'checkout.session.expired') && ((_d = event.data.object.metadata) === null || _d === void 0 ? void 0 : _d.type) === 'media_purchase') {
        try {
            if (event.type === 'checkout.session.expired')
                await expireMediaCheckout(event.data.object);
            else
                await handleMediaPurchaseWebhook(event.data.object);
        }
        catch (_h) {
            res.status(500).send('Media fulfillment pending');
            return;
        }
    }
    res.json({ received: true });
});
async function expireMediaCheckout(session, account) {
    const md = session.metadata;
    if (session.status !== 'expired' || !(md === null || md === void 0 ? void 0 : md.orderKey) || !/^[a-f0-9]{64}$/.test(md.orderKey))
        return;
    const state = await (0, mediaCheckoutReservation_1.orderRef)(md.orderKey).get();
    if (state.exists && (0, mediaCheckoutScope_1.matchesCheckoutScope)(state.data(), account) && (!account || state.get('sessionId') === session.id) && state.get('userId') === md.userId)
        await (0, mediaCheckoutReservation_1.markExpired)(md.orderKey, session.id);
}
async function handleMediaPurchaseWebhook(session, firebase = admin, client = exports.getMediaStripe, account) {
    var _a, _b, _c, _d, _e, _f, _g;
    if (session.payment_status !== 'paid' && session.status !== 'complete')
        return;
    const md = session.metadata;
    if (!(md === null || md === void 0 ? void 0 : md.userId) || !md.avatarId || !md.mediaId || !md.mediaType)
        throw new Error('Incomplete paid session');
    const db = firebase.firestore();
    const buyer = db.collection('users').doc(md.userId);
    const txRef = buyer.collection('transactions').doc(session.id);
    const moment = buyer.collection('moments').doc(session.id);
    const currency = ((_a = session.currency) !== null && _a !== void 0 ? _a : 'eur').toLowerCase();
    const amount = ((_b = session.amount_total) !== null && _b !== void 0 ? _b : 0) * (currency === 'jpy' ? 100 : 1);
    const order = md.orderKey ? db.collection('mediaCheckoutOrders').doc(md.orderKey) : null;
    // Stripe can attach the balance transaction after checkout completes. Retry the
    // webhook when it is pending. Never estimate the seller's processing fee.
    const snapshot = order ? await order.get() : undefined;
    if (!(0, mediaCheckoutScope_1.matchesCheckoutScope)(snapshot === null || snapshot === void 0 ? void 0 : snapshot.data(), account) || account && (snapshot === null || snapshot === void 0 ? void 0 : snapshot.get('sessionId')) !== session.id)
        return;
    const scope = (0, mediaCheckoutScope_1.checkoutScope)(account);
    if ((snapshot === null || snapshot === void 0 ? void 0 : snapshot.get('requireCardChallenge')) && snapshot.get('fulfilled') &&
        snapshot.get('sessionId') === session.id && session.status === 'complete' && session.payment_status !== 'paid') {
        const paid = await client().checkout.sessions.retrieve(session.id, {}, scope);
        if (paid.id !== session.id || ((_c = paid.metadata) === null || _c === void 0 ? void 0 : _c.orderKey) !== md.orderKey || ((_d = paid.metadata) === null || _d === void 0 ? void 0 : _d.type) !== 'media_purchase' ||
            paid.payment_status !== 'paid' || paid.currency !== currency || paid.amount_total !== session.amount_total)
            throw Error('Awaiting matching paid media checkout for completion');
        session = paid;
    }
    if ((snapshot === null || snapshot === void 0 ? void 0 : snapshot.get('requireCardChallenge')) && !snapshot.get('fulfilled')) {
        if (snapshot.get('sessionId') !== session.id || snapshot.get('userId') !== md.userId ||
            snapshot.get('avatarId') !== md.avatarId || snapshot.get('mediaId') !== md.mediaId)
            throw Error('Mismatched media authorization');
        const license = snapshot.get('musicLicense'), directCountries = (0, mediaMusicLicense_1.directSaleTerritories)(snapshot.get('musicRights'));
        let reason = 'card_authorization_declined';
        const result = await (0, mediaCardAuthentication_1.authenticateMediaCheckout)(client(), session, { orderKey: snapshot.id, amount: snapshot.get('amount'),
            currency: snapshot.get('currency'), account }, (license === null || license === void 0 ? void 0 : license.schema) === 'society-download-v1' || directCountries ? async (at) => {
            var _a, _b;
            try {
                (0, mediaMusicLicense_1.checkDirectSaleCountry)(directCountries, (_b = (_a = session.customer_details) === null || _a === void 0 ? void 0 : _a.address) === null || _b === void 0 ? void 0 : _b.country);
                (0, mediaMusicLicense_1.settleMusicLicense)(license, { ...session, payment_status: 'paid' }, at, account);
            }
            catch (error) {
                reason = 'seller_tax_review';
                throw error;
            }
        } : undefined);
        if (result === 'declined') {
            await (0, mediaCheckoutReservation_1.markExpired)(snapshot.id, session.id, reason);
            return;
        }
        if (result !== 'paid')
            throw Error('Pending bank authorization');
        if (session.payment_status !== 'paid')
            session = await client().checkout.sessions.retrieve(session.id, {}, scope);
        if (session.payment_status !== 'paid')
            throw Error('Awaiting paid checkout after capture');
    }
    if (session.payment_status !== 'paid')
        return;
    const intent = typeof session.payment_intent === 'string' ? session.payment_intent : (_e = session.payment_intent) === null || _e === void 0 ? void 0 : _e.id;
    let paymentDate = Date.now();
    let confirmedPaymentDate;
    let settlement;
    let directSettlement;
    if ((snapshot === null || snapshot === void 0 ? void 0 : snapshot.get('deliveryConsent')) && !snapshot.get('fulfilled')) {
        if (!intent)
            throw Error('Missing media payment intent');
        const payment = await client().paymentIntents.retrieve(intent, { expand: ['latest_charge.balance_transaction'] }, scope);
        const charge = payment.latest_charge;
        const balance = charge && typeof charge === 'object' ? charge.balance_transaction : null;
        if (!charge || typeof charge === 'string' || !balance || typeof balance === 'string' || !account && balance.currency !== 'eur' ||
            !charge.paid || charge.amount !== session.amount_total || charge.currency !== currency)
            throw Error('Awaiting confirmed EUR settlement');
        if (Number.isSafeInteger(charge.created))
            paymentDate = confirmedPaymentDate = charge.created * 1000;
        settlement = { gross: balance.amount, stripeFee: balance.fee, balanceTransaction: balance.id, chargeId: charge.id,
            chargeCurrency: charge.currency, exchangeRate: (_f = balance.exchange_rate) !== null && _f !== void 0 ? _f : null };
        if (account) {
            try {
                const music = (0, mediaMusicLicense_1.settleMusicLicense)(snapshot.get('musicLicense'), session, confirmedPaymentDate, account);
                directSettlement = await (0, mediaDirectFees_1.settleDirectFees)(client(), snapshot.get('directFees'), charge, balance, music);
            }
            catch (error) {
                if (((_g = error.details) === null || _g === void 0 ? void 0 : _g.reason) !== 'music_review')
                    throw error;
            }
        }
    }
    const result = await (0, mediaPricing_1.runMediaTransaction)(db, async (tx) => {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r;
        const saved = order ? (await tx.get(order)).data() : undefined;
        if (!(0, mediaCheckoutScope_1.matchesCheckoutScope)(saved, account) || order && (!saved || saved.userId !== md.userId || saved.avatarId !== md.avatarId ||
            saved.mediaId !== md.mediaId || saved.mediaType !== md.mediaType ||
            (saved.sessionId && saved.sessionId !== session.id) ||
            saved.amount !== session.amount_total || saved.currency !== currency))
            throw new Error('Paid checkout differs from stored order');
        const documentId = (_b = (_a = saved === null || saved === void 0 ? void 0 : saved.documentId) !== null && _a !== void 0 ? _a : md.documentId) !== null && _b !== void 0 ? _b : md.mediaId;
        const asset = { avatarId: md.avatarId, mediaId: md.mediaId, mediaType: md.mediaType, documentId,
            mediaUrl: (_d = (_c = saved === null || saved === void 0 ? void 0 : saved.mediaUrl) !== null && _c !== void 0 ? _c : md.mediaUrl) !== null && _d !== void 0 ? _d : '', mediaName: (_f = (_e = saved === null || saved === void 0 ? void 0 : saved.mediaName) !== null && _e !== void 0 ? _e : md.mediaName) !== null && _f !== void 0 ? _f : 'Media',
            ...((saved === null || saved === void 0 ? void 0 : saved.sourceCreatedAt) && { sourceCreatedAt: saved.sourceCreatedAt }),
            thumbUrl: (_g = saved === null || saved === void 0 ? void 0 : saved.thumbUrl) !== null && _g !== void 0 ? _g : null, tags: (_h = saved === null || saved === void 0 ? void 0 : saved.tags) !== null && _h !== void 0 ? _h : [], sellerId: (_j = saved === null || saved === void 0 ? void 0 : saved.sellerId) !== null && _j !== void 0 ? _j : null, explicitContent: (saved === null || saved === void 0 ? void 0 : saved.explicitContent) === true,
            price: amount / 100, currency };
        const staged = (saved === null || saved === void 0 ? void 0 : saved.staged) ? md.orderKey : undefined;
        const gateway = (saved === null || saved === void 0 ? void 0 : saved.musicLicense) ? new URL('/promotion.html', saved.returnBase).toString() + '?order=' + md.orderKey + '&file=0' : null;
        const delivery = gateway ? { ...asset, mediaUrl: gateway, thumbUrl: null } : asset;
        // A delayed charge can still require settlement after the buyer has left.
        // Keep its evidence without reopening the personal library.
        const [previous, erasure] = await tx.getAll(txRef, db.collection('accountErasures').doc(md.userId));
        const erased = erasure.get('erasePersonalData') === true;
        if (previous.exists) {
            if (previous.get('type') === 'media_purchase_refund' && previous.get('reason') === 'music_review')
                return { musicRefund: true, staged };
            if (previous.get('type') === 'media_purchase_duplicate')
                return { duplicate: true, staged };
            if (previous.get('type') !== 'media_purchase' || previous.get('stripeSessionId') !== session.id) {
                throw new Error('Unrecognized existing payment ledger');
            }
            const existingMoment = await tx.get(moment);
            if (order)
                tx.update(order, { fulfilled: true, sessionId: session.id });
            if (erased)
                return { staged };
            if (gateway)
                return {};
            if (saved === null || saved === void 0 ? void 0 : saved.buyerAccessRevoked)
                return { staged };
            return { asset: ((_k = existingMoment.data()) === null || _k === void 0 ? void 0 : _k.copyPending) ? asset : undefined, staged };
        }
        const purchases = buyer.collection('purchased_media');
        const owned = await (0, mediaPricing_1.scopedReceipt)(tx, purchases, (0, mediaPricing_1.mediaKey)([md.avatarId, md.mediaType, documentId]), documentId, saved === null || saved === void 0 ? void 0 : saved.sourceCreated, [asset.mediaUrl, ...((saved === null || saved === void 0 ? void 0 : saved.historicalUrls) || [])], saved === null || saved === void 0 ? void 0 : saved.sourceCreatedAt);
        const ref = owned.ref;
        const legacy = await tx.get(purchases.doc(md.mediaId));
        const old = legacy.data();
        const oldMatch = old && old.avatarId === md.avatarId && old.type === md.mediaType &&
            (0, mediaPricing_1.historicalMatch)({ ...old, recordedAt: legacy.createTime }, documentId, saved === null || saved === void 0 ? void 0 : saved.sourceCreated, [asset.mediaUrl, ...((saved === null || saved === void 0 ? void 0 : saved.historicalUrls) || [])], saved === null || saved === void 0 ? void 0 : saved.sourceCreatedAt) !== false &&
            (old.documentId || !old.mediaUrl || old.mediaUrl === asset.mediaUrl || ((saved === null || saved === void 0 ? void 0 : saved.historicalUrls) || []).includes(old.mediaUrl) ||
                ((saved === null || saved === void 0 ? void 0 : saved.sourceCreated) != null && old.purchasedAt != null));
        const prior = (_l = owned.data()) !== null && _l !== void 0 ? _l : (oldMatch && !await (0, mediaBuyerAccess_1.revokedPurchase)(tx, old, legacy.id, undefined, md.userId) ? old : undefined);
        const timestamp = firebase.firestore.FieldValue.serverTimestamp();
        const { mediaUrl, thumbUrl: _thumbnail, tags: _tags, ...evidence } = delivery;
        const ledger = { userId: md.userId, receiptId: ref.id, amount, currency, priceIncludesVat: true, createdAt: timestamp,
            mediaId: md.mediaId, documentId, mediaType: md.mediaType, ...(!erased && { mediaUrl }), mediaName: asset.mediaName,
            avatarId: md.avatarId, stripeSessionId: session.id, paymentIntent: intent !== null && intent !== void 0 ? intent : null, ...(account && { stripeAccount: account }) };
        if (prior && prior.stripeSessionId !== session.id) {
            const exact = Boolean((saved === null || saved === void 0 ? void 0 : saved.documentId) || md.documentId) && prior.documentId === documentId &&
                prior.avatarId === md.avatarId && prior.type === md.mediaType;
            const priorId = (_m = prior.stripeSessionId) !== null && _m !== void 0 ? _m : prior.transactionId;
            const priorLedger = typeof priorId === 'string' && priorId && !priorId.includes('/') ?
                (await tx.get(buyer.collection('transactions').doc(priorId))).data() : undefined;
            const matchingLedger = (priorLedger === null || priorLedger === void 0 ? void 0 : priorLedger.status) === 'completed' && priorLedger.userId === md.userId &&
                priorLedger.avatarId === md.avatarId && priorLedger.mediaType === md.mediaType &&
                priorLedger.documentId === documentId;
            const otherMethod = (prior.paymentMethod === 'credits' && (priorLedger === null || priorLedger === void 0 ? void 0 : priorLedger.type) === 'credit_spent') ||
                (prior.paymentMethod === 'free' && (priorLedger === null || priorLedger === void 0 ? void 0 : priorLedger.type) === 'media_purchase' && (priorLedger === null || priorLedger === void 0 ? void 0 : priorLedger.amount) === 0);
            const otherCard = (priorLedger === null || priorLedger === void 0 ? void 0 : priorLedger.type) === 'media_purchase' && (priorLedger === null || priorLedger === void 0 ? void 0 : priorLedger.stripeSessionId) === prior.stripeSessionId &&
                typeof priorLedger.paymentIntent === 'string' && priorLedger.paymentIntent !== intent;
            const proven = exact && intent && matchingLedger && (otherMethod || otherCard);
            tx.create(txRef, { ...ledger, type: 'media_purchase_duplicate', status: proven ? 'duplicate_refund_pending' : 'duplicate_review',
                ...((saved === null || saved === void 0 ? void 0 : saved.directFees) && order && { directFeeOrder: order.id }), priorReceiptId: owned.exists ? ref.id : legacy.id });
            if (order)
                tx.update(order, { fulfilled: true, duplicate: true, sessionId: session.id });
            return { duplicate: true, staged };
        }
        const [savedMoment, buyerProfile] = await tx.getAll(moment, buyer);
        const sellerProfile = asset.sellerId ? await tx.get(db.collection('users').doc(asset.sellerId)) : undefined;
        const number = 'D-' + (0, mediaPricing_1.mediaKey)([session.id]).slice(0, 24);
        const invoice = (0, invoiceBasis_1.invoiceBasis)({ ...ledger, ...((saved === null || saved === void 0 ? void 0 : saved.deliveryConsent) && { deliveryConsent: saved.deliveryConsent }), previewStoragePath: gateway || erased ? undefined : (0, mediaMoment_1.invoicePreviewPath)(md.userId, moment.id, asset, staged) }, number, paymentDate, md.userId, buyerProfile.data(), sellerProfile === null || sellerProfile === void 0 ? void 0 : sellerProfile.data());
        if (saved === null || saved === void 0 ? void 0 : saved.contractSnapshot)
            invoice.confirmationId = (0, purchaseConfirmation_1.confirmationId)(txRef);
        let musicLicense;
        try {
            const needsEarlierCheck = !prior && !(saved === null || saved === void 0 ? void 0 : saved.fulfilled) && (!saved || !('musicLicense' in saved));
            if (needsEarlierCheck && (!saved || !await mayDeliverEarlierSingle(tx, { ...saved, orderKey: order === null || order === void 0 ? void 0 : order.id }))) {
                throw new functions.https.HttpsError('failed-precondition', 'Musikrechte für den früheren Checkout sind nicht belegt.', { reason: 'music_review' });
            }
            musicLicense = (0, mediaMusicLicense_1.settleMusicLicense)(saved === null || saved === void 0 ? void 0 : saved.musicLicense, session, confirmedPaymentDate, account);
            if (musicLicense && !staged)
                throw new functions.https.HttpsError('failed-precondition', 'Geschützte Originaldatei fehlt.', { reason: 'music_review' });
        }
        catch (error) {
            const cause = error;
            if (((_o = cause.details) === null || _o === void 0 ? void 0 : _o.reason) !== 'music_review' || !intent)
                throw error;
            if (order)
                tx.update(order, { settlementReview: 'music_review', musicRefundState: 'pending', settlementReviewReason: cause.message || 'music_review',
                    fulfilled: true, sessionId: session.id });
            tx.create(txRef, { userId: md.userId, avatarId: md.avatarId, mediaId: md.mediaId, mediaType: md.mediaType, mediaName: asset.mediaName,
                stripeSessionId: session.id, paymentIntent: intent, amount, currency, ...(account && { stripeAccount: account }), createdAt: timestamp, type: 'media_purchase_refund', status: 'refund_pending', reason: 'music_review' });
            return { musicRefund: true, staged };
        }
        if (saved === null || saved === void 0 ? void 0 : saved.deliveryConsent) {
            if (!settlement || !sellerProfile)
                throw Error('Missing seller settlement');
            const direct = directSettlement === null || directSettlement === void 0 ? void 0 : directSettlement.lines.find(l => l.id === 'single');
            if (account && (!direct || !directSettlement))
                throw Error('Missing seller direct fee settlement');
            if (directSettlement)
                await (0, mediaDirectFees_1.consumeDirectFees)(tx, saved.directFees, directSettlement);
            (0, marketWallet_1.bookMediaSale)(tx, sellerProfile, { ...settlement, ...(direct && { directFee: direct, gross: direct.grossCents, stripeFee: direct.stripeFeeCents }), minimumFeeCents: (_p = saved.minimumFeeCents) !== null && _p !== void 0 ? _p : 0, commissionBps: saved.commissionBps,
                destination: saved.connectDestination, chargeAmountMinor: saved.amount, liveMode: session.livemode, musicLicense, id: session.id, buyerId: md.userId, avatarId: md.avatarId,
                mediaId: md.mediaId, mediaName: asset.mediaName, method: 'stripe' });
        }
        if (saved === null || saved === void 0 ? void 0 : saved.campaignId)
            tx.create((0, campaignOffers_1.campaignRef)(saved.campaignId).collection('sales').doc(session.id), { ownerId: asset.sellerId, cents: amount, currency, at: timestamp });
        tx.create(txRef, { ...ledger, type: 'media_purchase', status: 'completed',
            invoiceNumber: number, invoiceBasis: invoice, ...((saved === null || saved === void 0 ? void 0 : saved.deliveryConsent) && { deliveryConsent: saved.deliveryConsent }) });
        (0, purchaseConfirmation_1.queueSingleConfirmation)(tx, txRef, md.userId, invoice, 'stripe', asset.mediaName, saved === null || saved === void 0 ? void 0 : saved.contractSnapshot, undefined, (_q = session.customer_details) === null || _q === void 0 ? void 0 : _q.email);
        if (!owned.exists)
            tx.create(ref, { avatarId: md.avatarId, mediaId: md.mediaId, documentId, type: md.mediaType,
                price: asset.price, currency, ...(!erased && { mediaUrl }), mediaName: asset.mediaName, purchasedAt: timestamp, explicitContent: asset.explicitContent,
                paymentMethod: 'stripe', stripeSessionId: session.id, paymentIntent: intent !== null && intent !== void 0 ? intent : null, momentId: moment.id,
                ...((saved === null || saved === void 0 ? void 0 : saved.sourceCreated) != null && { sourceCreated: saved.sourceCreated }),
                ...(gateway ? { cartOrder: md.orderKey, ...(!erased && { storedUrl: gateway }) } : { stagedOrderKey: staged !== null && staged !== void 0 ? staged : null, ...(staged && { deliveryEvidenceVersion: 1 }) }),
                delivery: erased ? evidence : delivery });
        if (!erased && !savedMoment.exists)
            tx.create(moment, { ...(0, mediaMoment_1.purchasedMoment)(md.userId, moment.id, delivery, 'stripe'),
                ...(gateway ? { copyPending: false, cartOrder: md.orderKey } : staged ? { stagedOrderKey: staged } : {}), receiptId: ref.id });
        if (order)
            tx.update(order, { fulfilled: true, sessionId: session.id, ...(musicLicense && ((_r = saved === null || saved === void 0 ? void 0 : saved.musicLicense) === null || _r === void 0 ? void 0 : _r.schema) === 'society-download-v1' &&
                    { licenseCountry: musicLicense.territory, licensePaidAt: musicLicense.paidAt }) });
        return erased ? { staged } : gateway ? {} : { asset, staged };
    });
    if (result.musicRefund && intent) {
        if ((await txRef.get()).get('status') !== 'refunded') {
            let refund;
            try {
                refund = await (0, mediaDuplicatePayment_1.refundMusicCheckout)(client(), session.id, intent, session.amount_total, currency, account);
            }
            catch (error) {
                if (error.code !== 'music_refund_review')
                    throw error;
            }
            const state = (refund === null || refund === void 0 ? void 0 : refund.status) === 'succeeded' ? 'refunded' : (0, mediaDuplicatePayment_1.refundInProgress)(refund === null || refund === void 0 ? void 0 : refund.status) ? 'pending' : 'review';
            await db.runTransaction(async (tx) => {
                const current = await tx.get(txRef);
                if (current.get('status') === 'refunded')
                    return;
                const fields = refund ? { refundId: refund.id, refundStatus: refund.status } : {};
                if (order && account && state === 'refunded')
                    await (0, mediaDirectFees_1.releaseDirectFees)(tx, order.id);
                if (order)
                    tx.update(order, { musicRefundState: state, ...fields });
                tx.update(txRef, { status: state === 'refunded' ? 'refunded' : state === 'pending' ? 'refund_pending' : 'refund_review', ...fields });
            });
            if (state === 'pending')
                throw Error('Music refund pending');
        }
    }
    if (result.duplicate)
        await (0, mediaDuplicatePayment_1.refundDuplicate)(txRef, client);
    if (result.asset)
        await (0, mediaMoment_1.copyPurchasedAsset)(moment, md.userId, result.asset, result.staged);
    if (result.staged)
        await (0, mediaMoment_1.releaseCheckoutFiles)(result.staged);
}
/**
 * Kopiert eine vorhandene Datei im Firebase Storage in den Moments‑Ordner des Nutzers.
 * Vermeidet Client‑Download/CORS‑Probleme.
 */
exports.copyMediaToMoments = functions
    .region('us-central1')
    .https.onCall(async (data, context) => {
    var _a, _b;
    if (!context.auth || ((_b = (_a = context.auth.token) === null || _a === void 0 ? void 0 : _a.firebase) === null || _b === void 0 ? void 0 : _b.sign_in_provider) === 'anonymous') {
        throw new functions.https.HttpsError('unauthenticated', 'Nicht angemeldet');
    }
    const userId = context.auth.uid;
    const mediaUrl = ((data === null || data === void 0 ? void 0 : data.mediaUrl) || '').toString();
    const avatarId = ((data === null || data === void 0 ? void 0 : data.avatarId) || '').toString();
    const fileName = ((data === null || data === void 0 ? void 0 : data.fileName) || '').toString() || undefined;
    if (!mediaUrl || !avatarId) {
        throw new functions.https.HttpsError('invalid-argument', 'mediaUrl und avatarId erforderlich');
    }
    if (avatarId.includes('/') || avatarId === '.' || avatarId === '..') {
        throw new functions.https.HttpsError('invalid-argument', 'Invalid avatar');
    }
    const sellerId = await admin.firestore().runTransaction(async (tx) => {
        if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, userId)) {
            throw new functions.https.HttpsError('permission-denied', 'Account unavailable');
        }
        const avatar = admin.firestore().collection('avatars').doc(avatarId);
        const matches = await Promise.all(['image', 'video', 'audio', 'document'].map(async (type) => {
            const docs = await tx.get(avatar.collection(type + 's').where('url', '==', mediaUrl).limit(2));
            return docs.docs.map(doc => ({ mediaId: doc.get('id') || doc.id, documentId: doc.id, mediaType: type }));
        }));
        const rows = matches.flat();
        if (rows.length !== 1)
            throw new functions.https.HttpsError('not-found', 'Media not found');
        const offer = await (0, mediaPricing_1.readMediaOffer)(tx, { ...rows[0], avatarId }, 'historical');
        if (offer.sellerId !== userId) {
            const purchases = admin.firestore().collection('users').doc(userId).collection('purchased_media');
            const [receipt, legacy] = await Promise.all([(0, mediaPricing_1.scopedReceipt)(tx, purchases, offer.key, offer.documentId, offer.sourceCreated, [offer.mediaUrl, ...offer.historicalUrls], offer.sourceCreatedAt), tx.get(purchases.doc(offer.mediaId))]);
            if (receipt.get('cartOrder'))
                throw new functions.https.HttpsError('failed-precondition', 'Bitte die Datei über den geschützten Kampagnenkauf abrufen.');
            const owned = receipt.exists || await (0, mediaPricing_1.legacyOwnership)(tx, legacy, offer);
            if (!owned && (offer.bundleOnly || offer.cents > 0 || !(await (0, mediaTimeline_1.publishedItems)(tx, userId, offer.avatar, {}, offer)).length)) {
                throw new functions.https.HttpsError('permission-denied', 'Media is not available');
            }
            if (!owned) {
                (0, mediaPricing_1.mediaCurrency)(offer.currency);
                await (0, mediaMusicLicense_1.quoteMusicLicense)(tx, [offer], { buyerId: userId, grossCents: 0, currency: offer.currency, method: 'free', bundle: false });
            }
        }
        return offer.sellerId;
    });
    const bucket = admin.storage().bucket();
    const srcPath = (0, mediaDeletion_1.storageObjectPath)(mediaUrl, bucket.name);
    if (!srcPath || (!srcPath.startsWith(`avatars/${avatarId}/`) && !srcPath.startsWith(`users/${sellerId}/uploads/`))) {
        throw new functions.https.HttpsError('permission-denied', 'Invalid source');
    }
    const ts = Date.now();
    const baseName = (fileName || srcPath.split('/').pop() || `moment_${ts}`).replace(/[/\\"]/g, '_');
    const destPath = `users/${userId}/moments/${avatarId}/${ts}_${baseName}`;
    try {
        await bucket.file(srcPath).copy(bucket.file(destPath));
        // Signierte URL für direkten Download erzeugen (30 Tage gültig)
        const [signedUrl] = await bucket.file(destPath).getSignedUrl({
            action: 'read',
            expires: Date.now() + 30 * 24 * 3600 * 1000,
            responseDisposition: `attachment; filename="${baseName}"`,
        });
        if ((await admin.firestore().doc('accountErasures/' + userId).get()).exists) {
            throw new functions.https.HttpsError('permission-denied', 'Account unavailable');
        }
        return { storagePath: destPath, downloadUrl: signedUrl };
    }
    catch (e) {
        if (e instanceof functions.https.HttpsError)
            throw e;
        throw new functions.https.HttpsError('internal', (e === null || e === void 0 ? void 0 : e.message) || 'Copy fehlgeschlagen');
    }
});
//# sourceMappingURL=mediaCheckout.js.map