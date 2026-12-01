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
exports.copyMediaToMoments = exports.mediaCheckoutWebhook = exports.cancelMediaCheckout = exports.createMediaCheckoutSession = exports.getMediaStripe = void 0;
exports.startMediaCheckout = startMediaCheckout;
exports.cancelReservedCheckout = cancelReservedCheckout;
exports.expireMediaCheckout = expireMediaCheckout;
exports.handleMediaPurchaseWebhook = handleMediaPurchaseWebhook;
const avatarPublication_1 = require("./avatarPublication");
const marketWallet_1 = require("./marketWallet");
const invoiceBasis_1 = require("./invoiceBasis");
const functions = __importStar(require("firebase-functions/v1"));
const stripe_1 = __importDefault(require("stripe"));
const admin = __importStar(require("firebase-admin"));
const campaignCart_1 = require("./campaignCart");
const mediaPricing_1 = require("./mediaPricing");
const mediaMoment_1 = require("./mediaMoment");
const mediaCheckoutReservation_1 = require("./mediaCheckoutReservation");
const mediaTimeline_1 = require("./mediaTimeline");
const sellerDisclosure_1 = require("./sellerDisclosure");
const campaignOffers_1 = require("./campaignOffers");
const mediaDeletion_1 = require("./mediaDeletion");
const mediaDuplicatePayment_1 = require("./mediaDuplicatePayment");
const mediaSettlementAdjustments_1 = require("./mediaSettlementAdjustments");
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
    var _a, _b;
    if (!context.auth || ((_b = (_a = context.auth.token) === null || _a === void 0 ? void 0 : _a.firebase) === null || _b === void 0 ? void 0 : _b.sign_in_provider) === 'anonymous') {
        throw new functions.https.HttpsError('unauthenticated', 'Nutzer muss angemeldet sein');
    }
    return startMediaCheckout(context.auth.uid, data, exports.getMediaStripe);
});
async function startMediaCheckout(uid, data, client) {
    const db = admin.firestore();
    for (let attempt = 0; attempt < 5; attempt++) {
        const action = await (0, mediaPricing_1.runMediaTransaction)(db, async (tx) => {
            var _a, _b, _c;
            let offer = await (0, mediaPricing_1.readMediaOffer)(tx, data !== null && data !== void 0 ? data : {});
            const promoted = await (0, campaignOffers_1.campaignAccess)(tx, data.campaignId, offer);
            if (promoted)
                offer = (0, mediaPricing_1.campaignPrice)(offer);
            if (data.campaignId && !promoted)
                throw new functions.https.HttpsError('failed-precondition', 'Kampagnenangebot nicht verfügbar.');
            if (offer.sellerId !== uid && !promoted && !(await (0, mediaTimeline_1.publishedItems)(tx, uid, offer.avatar, data, offer)).length) {
                throw new functions.https.HttpsError('permission-denied', 'Media is not published');
            }
            (0, mediaPricing_1.checkMediaQuote)(offer, data.amount, data.currency);
            const purchases = db.collection('users').doc(uid).collection('purchased_media');
            const [receipt, legacy] = await Promise.all([(0, mediaPricing_1.scopedReceipt)(tx, purchases, offer.key, offer.documentId, offer.sourceCreated, [offer.mediaUrl, ...offer.historicalUrls], offer.sourceCreatedAt), tx.get(purchases.doc(offer.mediaId))]);
            if (receipt.exists || await (0, mediaPricing_1.legacyOwnership)(tx, legacy, offer, true)) {
                const paidSession = (_a = receipt.data()) === null || _a === void 0 ? void 0 : _a.stripeSessionId;
                if (paidSession)
                    return { paid: paidSession };
                throw new functions.https.HttpsError('already-exists', 'Media already purchased');
            }
            if (uid === offer.sellerId)
                throw new functions.https.HttpsError('failed-precondition', 'Keine Eigenkäufe.');
            const seller = (await tx.get(db.collection('users').doc(offer.sellerId))).data();
            (0, mediaTimeline_1.requireReadySeller)(seller);
            const consent = (0, marketWallet_1.digitalConsent)(data, (0, sellerDisclosure_1.quotedSeller)(seller, data.sellerRevision));
            const amount = (0, mediaPricing_1.stripeUnitAmount)(offer, promoted && offer.currency === 'eur' ? 50 : 200);
            if (!(0, avatarPublication_1.isLiveAvatar)(offer.avatar))
                throw new functions.https.HttpsError('permission-denied', 'Avatar is private');
            const campaignEndsAt = promoted ? (await tx.get((0, campaignOffers_1.campaignRef)(data.campaignId))).get('end') : undefined;
            const active = await (0, mediaCheckoutReservation_1.currentOrder)(tx, uid, offer);
            if (!active) {
                const order = (0, mediaCheckoutReservation_1.reserveOrder)(tx, uid, offer, amount, campaignEndsAt, promoted ? data.campaignId : undefined, consent, data.returnToLanding === true);
                return { open: order };
            }
            if (active.campaignId !== (promoted ? data.campaignId : undefined) || !!active.returnToLanding !== (promoted && data.returnToLanding === true) ||
                (campaignEndsAt !== undefined && active.expires > Math.floor(campaignEndsAt / 1000)) || ((_c = (_b = active.deliveryConsent) === null || _b === void 0 ? void 0 : _b.seller) === null || _c === void 0 ? void 0 : _c.revision) !== consent.seller.revision || active.closing || active.amount !== amount || active.currency !== offer.currency ||
                active.mediaUrl !== offer.mediaUrl || active.sourceCreated !== offer.sourceCreated ||
                (active.sourceCreatedAt && !offer.sourceCreatedAt.isEqual(active.sourceCreatedAt)) ||
                active.mediaId !== offer.mediaId || active.sellerId !== offer.sellerId) {
                tx.update((0, mediaCheckoutReservation_1.orderRef)(active.orderKey), { closing: true });
                return { close: active.orderKey };
            }
            return { open: active };
        });
        if (action.paid)
            return { sessionId: action.paid, url: null, alreadyPaid: true, orderKey: null };
        if (action.close) {
            await (0, mediaCheckoutReservation_1.closeOrder)(action.close, client, session => handleMediaPurchaseWebhook(session, admin, client));
            continue;
        }
        const order = action.open;
        await (0, mediaCheckoutReservation_1.prepareOrder)(order);
        const session = await (0, mediaCheckoutReservation_1.stripeSession)(order, client());
        if (!session || session.status === 'expired') {
            await (0, mediaCheckoutReservation_1.markExpired)(order.orderKey, session === null || session === void 0 ? void 0 : session.id);
            continue;
        }
        if (session.payment_status === 'paid') {
            await handleMediaPurchaseWebhook(session, admin, client);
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
    await (0, mediaCheckoutReservation_1.closeOrder)(order.id, client, session => handleMediaPurchaseWebhook(session, admin, client));
    const final = (await order.get()).data();
    return { paid: final.fulfilled === true && final.duplicate !== true };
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
    var _a, _b, _c;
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
    if (!(0, stripeEnvironment_1.stripeModeMatches)(event.livemode) ||
        (event.data.object.object === 'checkout.session' && !(await (0, stripeEnvironment_1.ownsStripeSession)(event.data.object, stripe)))) {
        res.json({ received: true });
        return;
    }
    if ((event.type === 'checkout.session.completed' || event.type === 'checkout.session.expired') && ((_b = event.data.object.metadata) === null || _b === void 0 ? void 0 : _b.type) === 'campaign_cart') {
        try {
            await (0, campaignCart_1.settleCampaignCart)(event.data.object, stripe);
            res.json({ received: true });
        }
        catch (_d) {
            res.status(500).send('Cart settlement pending');
        }
        return;
    }
    try {
        await (0, mediaSettlementAdjustments_1.reconcileSaleEvent)(event, stripe);
    }
    catch (_e) {
        res.status(500).send('Seller settlement pending');
        return;
    }
    if ((event.type === 'checkout.session.completed' || event.type === 'checkout.session.expired') && ((_c = event.data.object.metadata) === null || _c === void 0 ? void 0 : _c.type) === 'media_purchase') {
        try {
            if (event.type === 'checkout.session.expired')
                await expireMediaCheckout(event.data.object);
            else
                await handleMediaPurchaseWebhook(event.data.object);
        }
        catch (_f) {
            res.status(500).send('Media fulfillment pending');
            return;
        }
    }
    res.json({ received: true });
});
async function expireMediaCheckout(session) {
    const md = session.metadata;
    if (session.status !== 'expired' || !(md === null || md === void 0 ? void 0 : md.orderKey) || !/^[a-f0-9]{64}$/.test(md.orderKey))
        return;
    const state = await (0, mediaCheckoutReservation_1.orderRef)(md.orderKey).get();
    if (state.exists && state.get('userId') === md.userId)
        await (0, mediaCheckoutReservation_1.markExpired)(md.orderKey, session.id);
}
async function handleMediaPurchaseWebhook(session, firebase = admin, client = exports.getMediaStripe) {
    var _a, _b, _c;
    if (session.payment_status !== 'paid')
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
    const intent = typeof session.payment_intent === 'string' ? session.payment_intent : (_c = session.payment_intent) === null || _c === void 0 ? void 0 : _c.id;
    const order = md.orderKey ? db.collection('mediaCheckoutOrders').doc(md.orderKey) : null;
    // Stripe can attach the balance transaction after checkout completes. Retry the
    // webhook when it is pending. Never estimate the seller's processing fee.
    const snapshot = order ? await order.get() : undefined;
    let paymentDate = Date.now();
    let settlement;
    if ((snapshot === null || snapshot === void 0 ? void 0 : snapshot.get('deliveryConsent')) && !snapshot.get('fulfilled')) {
        if (!intent)
            throw Error('Missing media payment intent');
        const payment = await client().paymentIntents.retrieve(intent, { expand: ['latest_charge.balance_transaction'] });
        const charge = payment.latest_charge;
        const balance = charge && typeof charge === 'object' ? charge.balance_transaction : null;
        if (!charge || typeof charge === 'string' || !balance || typeof balance === 'string' || balance.currency !== 'eur' ||
            !charge.paid || charge.amount !== session.amount_total || charge.currency !== currency)
            throw Error('Awaiting confirmed EUR settlement');
        if (Number.isSafeInteger(charge.created))
            paymentDate = charge.created * 1000;
        settlement = { gross: balance.amount, stripeFee: balance.fee, balanceTransaction: balance.id, chargeId: charge.id };
    }
    const result = await (0, mediaPricing_1.runMediaTransaction)(db, async (tx) => {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o;
        const saved = order ? (await tx.get(order)).data() : undefined;
        if (order && (!saved || saved.userId !== md.userId || saved.avatarId !== md.avatarId ||
            saved.mediaId !== md.mediaId || saved.mediaType !== md.mediaType ||
            (saved.sessionId && saved.sessionId !== session.id) ||
            saved.amount !== session.amount_total || saved.currency !== currency))
            throw new Error('Paid checkout differs from stored order');
        const documentId = (_b = (_a = saved === null || saved === void 0 ? void 0 : saved.documentId) !== null && _a !== void 0 ? _a : md.documentId) !== null && _b !== void 0 ? _b : md.mediaId;
        const asset = { avatarId: md.avatarId, mediaId: md.mediaId, mediaType: md.mediaType, documentId,
            mediaUrl: (_d = (_c = saved === null || saved === void 0 ? void 0 : saved.mediaUrl) !== null && _c !== void 0 ? _c : md.mediaUrl) !== null && _d !== void 0 ? _d : '', mediaName: (_f = (_e = saved === null || saved === void 0 ? void 0 : saved.mediaName) !== null && _e !== void 0 ? _e : md.mediaName) !== null && _f !== void 0 ? _f : 'Media',
            ...((saved === null || saved === void 0 ? void 0 : saved.sourceCreatedAt) && { sourceCreatedAt: saved.sourceCreatedAt }),
            thumbUrl: (_g = saved === null || saved === void 0 ? void 0 : saved.thumbUrl) !== null && _g !== void 0 ? _g : null, tags: (_h = saved === null || saved === void 0 ? void 0 : saved.tags) !== null && _h !== void 0 ? _h : [], sellerId: (_j = saved === null || saved === void 0 ? void 0 : saved.sellerId) !== null && _j !== void 0 ? _j : null,
            price: amount / 100, currency };
        const staged = (saved === null || saved === void 0 ? void 0 : saved.staged) ? md.orderKey : undefined;
        const previous = await tx.get(txRef);
        if (previous.exists) {
            if (previous.get('type') === 'media_purchase_duplicate')
                return { duplicate: true, staged };
            if (previous.get('type') !== 'media_purchase' || previous.get('stripeSessionId') !== session.id) {
                throw new Error('Unrecognized existing payment ledger');
            }
            const existingMoment = await tx.get(moment);
            if (order)
                tx.update(order, { fulfilled: true, sessionId: session.id });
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
        const prior = (_l = owned.data()) !== null && _l !== void 0 ? _l : (oldMatch ? old : undefined);
        const timestamp = firebase.firestore.FieldValue.serverTimestamp();
        const ledger = { userId: md.userId, receiptId: ref.id, amount, currency, priceIncludesVat: true, createdAt: timestamp,
            mediaId: md.mediaId, documentId, mediaType: md.mediaType, mediaUrl: asset.mediaUrl, mediaName: asset.mediaName,
            avatarId: md.avatarId, stripeSessionId: session.id, paymentIntent: intent !== null && intent !== void 0 ? intent : null };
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
                priorReceiptId: owned.exists ? ref.id : legacy.id });
            if (order)
                tx.update(order, { fulfilled: true, duplicate: true, sessionId: session.id });
            return { duplicate: true, staged };
        }
        const [savedMoment, buyerProfile] = await tx.getAll(moment, buyer);
        const sellerProfile = asset.sellerId ? await tx.get(db.collection('users').doc(asset.sellerId)) : undefined;
        const number = 'D-' + (0, mediaPricing_1.mediaKey)([session.id]).slice(0, 24);
        const invoice = (0, invoiceBasis_1.invoiceBasis)({ ...ledger, ...((saved === null || saved === void 0 ? void 0 : saved.deliveryConsent) && { deliveryConsent: saved.deliveryConsent }), previewStoragePath: (0, mediaMoment_1.invoicePreviewPath)(md.userId, moment.id, asset, staged) }, number, paymentDate, md.userId, buyerProfile.data(), sellerProfile === null || sellerProfile === void 0 ? void 0 : sellerProfile.data());
        if (saved === null || saved === void 0 ? void 0 : saved.deliveryConsent) {
            if (!settlement || !sellerProfile)
                throw Error('Missing seller settlement');
            (0, marketWallet_1.bookMediaSale)(tx, sellerProfile, { ...settlement, minimumFeeCents: (_o = saved.minimumFeeCents) !== null && _o !== void 0 ? _o : 0, id: session.id, buyerId: md.userId, avatarId: md.avatarId,
                mediaId: md.mediaId, mediaName: asset.mediaName, method: 'stripe' });
        }
        if (saved === null || saved === void 0 ? void 0 : saved.campaignId)
            tx.create((0, campaignOffers_1.campaignRef)(saved.campaignId).collection('sales').doc(session.id), { ownerId: asset.sellerId, cents: amount, currency, at: timestamp });
        tx.create(txRef, { ...ledger, type: 'media_purchase', status: 'completed',
            invoiceNumber: number, invoiceBasis: invoice, ...((saved === null || saved === void 0 ? void 0 : saved.deliveryConsent) && { deliveryConsent: saved.deliveryConsent }) });
        if (!owned.exists)
            tx.create(ref, { avatarId: md.avatarId, mediaId: md.mediaId, documentId, type: md.mediaType,
                price: asset.price, currency, mediaUrl: asset.mediaUrl, mediaName: asset.mediaName, purchasedAt: timestamp,
                paymentMethod: 'stripe', stripeSessionId: session.id, paymentIntent: intent !== null && intent !== void 0 ? intent : null, momentId: moment.id,
                ...((saved === null || saved === void 0 ? void 0 : saved.sourceCreated) != null && { sourceCreated: saved.sourceCreated }),
                stagedOrderKey: staged !== null && staged !== void 0 ? staged : null, delivery: asset });
        if (!savedMoment.exists)
            tx.create(moment, { ...(0, mediaMoment_1.purchasedMoment)(md.userId, moment.id, asset, 'stripe'), receiptId: ref.id });
        if (order)
            tx.update(order, { fulfilled: true, sessionId: session.id });
        return { asset, staged };
    });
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
        const avatar = admin.firestore().collection('avatars').doc(avatarId);
        const matches = await Promise.all(['image', 'video', 'audio', 'document'].map(async (type) => {
            const docs = await tx.get(avatar.collection(type + 's').where('url', '==', mediaUrl).limit(2));
            return docs.docs.map(doc => ({ mediaId: doc.get('id') || doc.id, documentId: doc.id, mediaType: type }));
        }));
        const rows = matches.flat();
        if (rows.length !== 1)
            throw new functions.https.HttpsError('not-found', 'Media not found');
        const offer = await (0, mediaPricing_1.readMediaOffer)(tx, { ...rows[0], avatarId });
        if (offer.sellerId !== userId) {
            const purchases = admin.firestore().collection('users').doc(userId).collection('purchased_media');
            const [receipt, legacy] = await Promise.all([(0, mediaPricing_1.scopedReceipt)(tx, purchases, offer.key, offer.documentId, offer.sourceCreated, [offer.mediaUrl, ...offer.historicalUrls], offer.sourceCreatedAt), tx.get(purchases.doc(offer.mediaId))]);
            if (receipt.get('cartOrder'))
                throw new functions.https.HttpsError('failed-precondition', 'Bitte die Datei über den geschützten Kampagnenkauf abrufen.');
            const owned = receipt.exists || await (0, mediaPricing_1.legacyOwnership)(tx, legacy, offer);
            if (!owned && (offer.cents > 0 || !(await (0, mediaTimeline_1.publishedItems)(tx, userId, offer.avatar, {}, offer)).length)) {
                throw new functions.https.HttpsError('permission-denied', 'Media is not available');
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
        return { storagePath: destPath, downloadUrl: signedUrl };
    }
    catch (e) {
        throw new functions.https.HttpsError('internal', (e === null || e === void 0 ? void 0 : e.message) || 'Copy fehlgeschlagen');
    }
});
//# sourceMappingURL=mediaCheckout.js.map