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
exports.stripeWebhook = exports.getCreditsCheckoutDetails = exports.manageCreditSubscription = exports.createCreditsCheckoutSession = void 0;
exports.creditsShopQuote = creditsShopQuote;
exports.settleCreditsShopSession = settleCreditsShopSession;
exports.startCreditsPackage = startCreditsPackage;
exports.checkCreditPackages = checkCreditPackages;
exports.expireCreditsPackage = expireCreditsPackage;
exports.confirmedCheckoutDetails = confirmedCheckoutDetails;
const invoiceBasis_1 = require("./invoiceBasis");
const campaignPrices_1 = require("./campaignPrices");
const centWallet_1 = require("./centWallet");
const campaignPayments_1 = require("./campaignPayments");
const https_1 = require("firebase-functions/v2/https");
const functions = __importStar(require("firebase-functions/v1"));
const stripe_1 = __importDefault(require("stripe"));
const admin = __importStar(require("firebase-admin"));
const campaignCart_1 = require("./campaignCart");
const mediaCheckout_1 = require("./mediaCheckout");
const mediaSettlementAdjustments_1 = require("./mediaSettlementAdjustments");
const mediaPricing_1 = require("./mediaPricing");
const shopCheckoutRecovery_1 = require("./shopCheckoutRecovery");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const config_1 = require("./config");
const stripeEnvironment_1 = require("./stripeEnvironment");
const creditSubscriptions_1 = require("./creditSubscriptions");
const storageSubscription_1 = require("./storageSubscription");
// Stripe nur initialisieren wenn Secret Key vorhanden (env)
const getStripe = () => {
    return new stripe_1.default((0, stripeEnvironment_1.stripeKey)());
};
// Prices already offered by the shop, including its 25-cent fee and USD rounding.
const creditPackages = new Map([[50, 5], [100, 10], [250, 25], [500, 50], [1000, 100], [1200, 108]]);
function creditsShopQuote(credits, currency, amount) {
    const base = typeof credits === 'number' && creditPackages.get(credits);
    if (!base || (currency !== 'eur' && currency !== 'usd')) {
        throw new https_1.HttpsError('invalid-argument', 'Unbekanntes Credit-Paket');
    }
    const cents = Math.floor((base * 100 + 25) * (currency === 'usd' ? 110 : 100) / 100);
    if (amount !== cents)
        throw new https_1.HttpsError('invalid-argument', 'Preis und Credit-Paket passen nicht zusammen');
    return { credits: credits, currency, amount: cents };
}
async function settleCreditsShopSession(session) {
    const md = session.metadata;
    if ((md === null || md === void 0 ? void 0 : md.type) !== 'credits_purchase' || session.payment_status !== 'paid' || session.mode !== 'payment')
        return;
    if (!/^cs_[A-Za-z0-9_]+$/.test(session.id) || !md.userId || md.userId.includes('/') ||
        session.client_reference_id !== md.userId || !/^\d+$/.test(md.credits || '')) {
        throw new https_1.HttpsError('failed-precondition', 'Ungültige Credit-Bestellung');
    }
    const centUnit = md.bookingVersion === '3';
    if (centUnit && (!md.orderId || !session.amount_total || !session.currency))
        throw new https_1.HttpsError('failed-precondition', 'Package missing');
    const quote = centUnit ? { credits: Number(md.credits), currency: session.currency, amount: session.amount_total } : creditsShopQuote(Number(md.credits), session.currency, session.amount_total);
    const user = admin.firestore().collection('users').doc(md.userId);
    const transactions = user.collection('transactions');
    const receipt = transactions.doc(session.id);
    await (0, mediaPricing_1.runMediaTransaction)(user.firestore, async (tx) => {
        var _a;
        const adjustment = transactions.doc('adj_refund_' + session.id);
        const refundReview = user.firestore.collection('creditBookingReviews').doc(adjustment.id);
        const [existing, refund] = await tx.getAll(receipt, refundReview);
        if (existing.exists) {
            if (existing.get('type') !== 'credit_purchase' || existing.get('stripeSessionId') !== session.id) {
                throw new https_1.HttpsError('failed-precondition', 'Buchungs-ID bereits belegt');
            }
            return;
        }
        if (!centUnit && md.bookingVersion !== '2') {
            const legacy = await tx.get(transactions.where('stripeSessionId', '==', session.id));
            if (legacy.docs.some(doc => doc.get('type') === 'credit_purchase' && doc.get('status') === 'completed'))
                return;
            // Before atomic booking, the balance may have been incremented without a receipt.
            // Persist an explicit reconciliation case once; never guess whether to credit again.
            const review = user.firestore.collection('creditBookingReviews').doc(session.id);
            if (!(await tx.get(review)).exists) {
                tx.create(review, { userId: user.id, sessionId: session.id, ...quote,
                    reason: 'legacy_balance_unconfirmed', createdAt: admin.firestore.FieldValue.serverTimestamp() });
            }
            return;
        }
        const profile = (await tx.get(user)).data();
        const erasure = await tx.get(user.firestore.doc('accountErasures/' + user.id));
        if (erasure.exists || !profile) {
            // A console deletion may race a paid webhook. Hold the payment for
            // reconciliation without recreating the account or crediting a tombstone.
            const review = user.firestore.collection('creditBookingReviews').doc(session.id);
            if (!(await tx.get(review)).exists)
                tx.create(review, { userId: user.id, sessionId: session.id, ...quote,
                    reason: 'account_unavailable', createdAt: admin.firestore.FieldValue.serverTimestamp() });
            return;
        }
        const earlyRefund = refund.exists && refund.get('reason') === 'refund_before_booking';
        const intent = typeof session.payment_intent === 'string' ? session.payment_intent : (_a = session.payment_intent) === null || _a === void 0 ? void 0 : _a.id;
        if (refund.exists && (!earlyRefund || refund.get('userId') !== user.id || refund.get('stripeSessionId') !== session.id ||
            !intent || refund.get('paymentIntent') !== intent || !refund.get('chargeId') ||
            refund.get('amount') !== quote.amount || refund.get('currency') !== quote.currency)) {
            throw new https_1.HttpsError('failed-precondition', 'Package refund does not match the order');
        }
        if (md.orderId) {
            if (!/^[A-Za-z0-9]{20}$/.test(md.orderId))
                throw new https_1.HttpsError('failed-precondition', 'Invalid package order');
            const root = user.firestore.collection('creditPackageOrders').doc(user.id);
            const order = await tx.get(root.collection('orders').doc(md.orderId));
            const slot = await tx.get(root.collection('slots').doc(centUnit ? order.get('slot') : quote.currency + '-' + quote.credits));
            if (order.get('uid') !== user.id || order.get('amount') !== quote.amount || order.get('credits') !== quote.credits ||
                order.get('currency') !== quote.currency || (order.get('sessionId') && order.get('sessionId') !== session.id) ||
                (order.get('requiresCustomer') && (!order.get('customerId') || order.get('customerId') !== session.customer))) {
                throw new https_1.HttpsError('failed-precondition', 'Package order mismatch');
            }
            if (slot.get('orderId') === order.id)
                tx.delete(slot.ref);
            tx.set(root, { pending: admin.firestore.FieldValue.arrayRemove(order.id) }, { merge: true });
            tx.update(order.ref, { closed: 'complete', sessionId: session.id });
        }
        const number = 'D-' + (0, mediaPricing_1.mediaKey)([session.id]).slice(0, 24);
        const credited = centUnit ? quote.credits : quote.credits * 10;
        const basis = (0, invoiceBasis_1.invoiceBasis)({ ...quote, credits: credited, type: 'credit_purchase' }, number, Date.now(), user.id, profile);
        const stamp = admin.firestore.FieldValue.serverTimestamp();
        if (earlyRefund) {
            // Preserve the invoice and its reversal without any spendable interval.
            tx.create(adjustment, { userId: user.id, stripeSessionId: session.id, chargeId: refund.get('chargeId'), createdAt: stamp,
                type: 'wallet_adjustment', action: 'package_refund', status: 'refunded', credits: -credited, creditUnit: 'cent' });
            tx.update(refundReview, { resolvedAt: stamp });
        }
        else
            tx.update(user, (0, centWallet_1.walletChanges)(profile, { credits: credited, creditsPurchased: credited }));
        tx.create(receipt, { userId: user.id, type: 'credit_purchase', ...quote, ...(centUnit && { creditUnit: 'cent' }),
            stripeSessionId: session.id, paymentIntent: intent !== null && intent !== void 0 ? intent : null, status: 'completed',
            ...(earlyRefund && { packageRefundStatus: 'refunded', refundAdjustment: adjustment.id, refundedAt: stamp }),
            invoiceNumber: number, invoiceBasis: basis, priceIncludesVat: true, createdAt: stamp });
    });
}
async function startCreditsPackage(stripe, uid, data) {
    var _a, _b, _c, _d;
    const tariff = await (0, campaignPrices_1.prices)();
    const pack = tariff.values.packages.find(p => p.credits === data.credits);
    if (!pack || !['eur', 'usd'].includes(String(data.currency)))
        throw new https_1.HttpsError('invalid-argument', 'Invalid package');
    const amount = Math.round((0, campaignPrices_1.discountCents)(pack.cents, pack.discount) * (data.currency === 'usd' ? 1.1 : 1));
    if (data.amount !== amount)
        throw new https_1.HttpsError('failed-precondition', 'Package price changed.');
    const quote = { credits: pack.credits, currency: String(data.currency), amount };
    if (data.requestId !== undefined && (typeof data.requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(data.requestId))) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid request');
    }
    const db = admin.firestore(), root = db.collection('creditPackageOrders').doc(uid);
    const slot = root.collection('slots').doc(['cent', quote.currency, quote.credits, quote.amount].join('-'));
    const alias = data.requestId ? root.collection('requests').doc(data.requestId) : null;
    const ref = await (0, mediaPricing_1.runMediaTransaction)(db, async (tx) => {
        if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid)) {
            throw new https_1.HttpsError('failed-precondition', 'Account unavailable');
        }
        const prior = alias && await tx.get(alias);
        if (prior === null || prior === void 0 ? void 0 : prior.exists) {
            if (prior.get('package') !== slot.id)
                throw new https_1.HttpsError('already-exists', 'Different package');
            return root.collection('orders').doc(prior.get('orderId'));
        }
        const pending = (await tx.get(slot)).get('orderId');
        const ref = root.collection('orders').doc(pending || root.collection('orders').doc().id);
        if (!pending) {
            tx.create(ref, { uid, ...quote, slot: slot.id, creditUnit: 'cent', priceRevision: tariff.revision, requiresCustomer: true, started: Math.floor(Date.now() / 1000), returnBase: new URL(process.env.APP_URL || 'https://' + (0, config_1.activeProjectId)() + '.web.app').origin });
            tx.set(slot, { orderId: ref.id });
            tx.set(root, { pending: admin.firestore.FieldValue.arrayUnion(ref.id) }, { merge: true });
        }
        if (alias)
            tx.create(alias, { orderId: ref.id, package: slot.id });
        return ref;
    });
    const order = await ref.get();
    if (order.get('closed'))
        return { status: order.get('closed'), sessionId: (_a = order.get('sessionId')) !== null && _a !== void 0 ? _a : null };
    let customer = order.get('customerId');
    if (!customer && order.get('requiresCustomer')) {
        const owned = await (0, stripeAccountOwner_1.customerForUser)(stripe, uid, true);
        customer = await (0, mediaPricing_1.runMediaTransaction)(db, async (tx) => {
            const pinned = (await tx.get(ref)).get('customerId');
            if (pinned)
                return pinned;
            tx.update(ref, { customerId: owned.id });
            return owned.id;
        });
    }
    const session = await (0, shopCheckoutRecovery_1.recoverShopCheckout)(stripe, order, { mode: 'payment', client_reference_id: uid, ...(customer && { customer }), payment_method_types: ['card'],
        adaptive_pricing: { enabled: false }, line_items: [{ price_data: { currency: quote.currency, unit_amount: quote.amount,
                    product_data: { name: quote.credits + ' Credits' } }, quantity: 1 }],
        success_url: order.get('returnBase') + '/?success=true&session_id={CHECKOUT_SESSION_ID}#/payment-overview',
        cancel_url: order.get('returnBase') + '/?cancelled=true#/credits-shop',
        metadata: { userId: uid, credits: String(quote.credits), type: 'credits_purchase', bookingVersion: '3', orderId: ref.id } }, 'credit-package-' + ref.id);
    if (session && (session.mode !== 'payment' || session.client_reference_id !== uid || ((_b = session.metadata) === null || _b === void 0 ? void 0 : _b.orderId) !== ref.id ||
        session.amount_total !== quote.amount || session.currency !== quote.currency || (customer && session.customer !== customer))) {
        throw new https_1.HttpsError('failed-precondition', 'Package mismatch');
    }
    if ((session === null || session === void 0 ? void 0 : session.status) === 'complete' && session.payment_status !== 'paid')
        return { status: 'pending', sessionId: session.id };
    if (!session || session.status === 'expired' || session.status === 'complete') {
        if ((session === null || session === void 0 ? void 0 : session.status) === 'complete')
            await settleCreditsShopSession(session);
        await (0, mediaPricing_1.runMediaTransaction)(db, async (tx) => {
            var _a, _b;
            if ((await tx.get(slot)).get('orderId') === ref.id)
                tx.delete(slot);
            tx.set(root, { pending: admin.firestore.FieldValue.arrayRemove(ref.id) }, { merge: true });
            tx.update(ref, { closed: (_a = session === null || session === void 0 ? void 0 : session.status) !== null && _a !== void 0 ? _a : 'expired', sessionId: (_b = session === null || session === void 0 ? void 0 : session.id) !== null && _b !== void 0 ? _b : null });
        });
        return { status: (_c = session === null || session === void 0 ? void 0 : session.status) !== null && _c !== void 0 ? _c : 'expired', sessionId: (_d = session === null || session === void 0 ? void 0 : session.id) !== null && _d !== void 0 ? _d : null };
    }
    if (!order.get('sessionId'))
        await ref.update({ sessionId: session.id });
    return { status: 'open', sessionId: session.id, url: session.url };
}
// Check old reservations against their original order, independent of the
// current package catalogue. This path may never create a checkout.
async function checkCreditPackages(uid, client) {
    var _a;
    const root = admin.firestore().collection('creditPackageOrders').doc(uid);
    const slots = await root.collection('slots').get();
    for (const slot of slots.docs) {
        const order = await root.collection('orders').doc(slot.get('orderId')).get();
        const started = order.get('started');
        if (!order.exists || order.get('uid') !== uid || !Number.isSafeInteger(started) ||
            (order.get('slot') && order.get('slot') !== slot.id) ||
            Date.now() < (started + 86400) * 1000)
            continue;
        const customer = order.get('customerId');
        const session = order.get('requiresCustomer') && !customer && !order.get('sessionId') ? null :
            await (0, shopCheckoutRecovery_1.recoverShopCheckout)(client !== null && client !== void 0 ? client : getStripe(), order, { customer }, '', false);
        if (session) {
            if (session.client_reference_id !== uid || ((_a = session.metadata) === null || _a === void 0 ? void 0 : _a.orderId) !== order.id ||
                session.metadata.userId !== uid || session.metadata.type !== 'credits_purchase')
                continue;
            if (session.status === 'expired')
                await expireCreditsPackage(session);
            else if (session.status === 'complete' && session.payment_status === 'paid') {
                await settleCreditsShopSession(session);
            }
            continue;
        }
        await (0, mediaPricing_1.runMediaTransaction)(root.firestore, async (tx) => {
            var _a;
            const [current, reservation] = await tx.getAll(order.ref, slot.ref);
            if (reservation.get('orderId') !== order.id || !((_a = current.updateTime) === null || _a === void 0 ? void 0 : _a.isEqual(order.updateTime)))
                return;
            tx.delete(slot.ref);
            tx.set(root, { pending: admin.firestore.FieldValue.arrayRemove(order.id) }, { merge: true });
            tx.update(order.ref, { closed: 'expired' });
        });
    }
}
async function expireCreditsPackage(session) {
    var _a, _b;
    const uid = session.client_reference_id, id = (_a = session.metadata) === null || _a === void 0 ? void 0 : _a.orderId;
    if (!uid || uid.includes('/') || !id || !/^[A-Za-z0-9]{20}$/.test(id) ||
        ((_b = session.metadata) === null || _b === void 0 ? void 0 : _b.userId) !== uid || session.metadata.type !== 'credits_purchase' ||
        session.mode !== 'payment' || session.status !== 'expired' || session.payment_status !== 'unpaid')
        return;
    const root = admin.firestore().collection('creditPackageOrders').doc(uid);
    await (0, mediaPricing_1.runMediaTransaction)(root.firestore, async (tx) => {
        var _a;
        const order = await tx.get(root.collection('orders').doc(id));
        if (!order.exists || order.get('closed') || order.get('uid') !== uid ||
            (order.get('sessionId') && order.get('sessionId') !== session.id) ||
            (order.get('requiresCustomer') && order.get('customerId') !== session.customer) ||
            order.get('currency') !== session.currency || order.get('amount') !== session.amount_total)
            return;
        const key = (_a = order.get('slot')) !== null && _a !== void 0 ? _a : order.get('currency') + '-' + order.get('credits');
        const slot = await tx.get(root.collection('slots').doc(key));
        if (slot.get('orderId') === id)
            tx.delete(slot.ref);
        tx.set(root, { pending: admin.firestore.FieldValue.arrayRemove(id) }, { merge: true });
        tx.update(order.ref, { closed: 'expired', sessionId: session.id });
    });
}
exports.createCreditsCheckoutSession = (0, https_1.onCall)({ region: 'us-central1' }, async (req) => {
    var _a, _b;
    if (!req.auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to purchase credits');
    if (((_a = req.data) === null || _a === void 0 ? void 0 : _a.expectedBuyerId) !== undefined && req.data.expectedBuyerId !== req.auth.uid)
        throw new https_1.HttpsError('permission-denied', 'Account changed');
    return startCreditsPackage(getStripe(), req.auth.uid, (_b = req.data) !== null && _b !== void 0 ? _b : {});
});
exports.manageCreditSubscription = (0, https_1.onCall)({ region: 'us-central1' }, async (req) => {
    var _a, _b;
    if (!req.auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to manage your subscription');
    if (((_a = req.data) === null || _a === void 0 ? void 0 : _a.expectedUserId) !== undefined && req.data.expectedUserId !== req.auth.uid)
        throw new https_1.HttpsError('permission-denied', 'Account changed');
    const { action, plan, orderId } = (_b = req.data) !== null && _b !== void 0 ? _b : {};
    if (!['start', 'status', 'cancel'].includes(action))
        throw new https_1.HttpsError('invalid-argument', 'Unknown action');
    if (action === 'status' && req.data.accountDeletion === true)
        await checkCreditPackages(req.auth.uid);
    return (0, creditSubscriptions_1.manageCreditPlan)(getStripe(), req.auth.uid, action, plan, orderId);
});
async function confirmedCheckoutDetails(session, uid) {
    var _a, _b;
    const md = session.metadata;
    if (session.client_reference_id !== uid || (md === null || md === void 0 ? void 0 : md.userId) !== uid)
        throw new https_1.HttpsError('permission-denied', 'Checkout access denied');
    if (session.status !== 'complete' || session.payment_status !== 'paid' ||
        !['credits_purchase', 'credit_subscription'].includes(md.type)) {
        throw new https_1.HttpsError('failed-precondition', 'Checkout has no confirmed credit payment');
    }
    const ledger = admin.firestore().collection('users').doc(uid).collection('transactions');
    let receipt;
    if (md.type === 'credits_purchase' && session.mode === 'payment') {
        await settleCreditsShopSession(session);
        receipt = await ledger.doc(session.id).get();
        if (!receipt.exists && md.bookingVersion !== '2') {
            const legacy = await ledger.where('stripeSessionId', '==', session.id).get();
            receipt = legacy.docs.find(row => row.get('type') === 'credit_purchase' && row.get('status') === 'completed');
        }
        if ((receipt === null || receipt === void 0 ? void 0 : receipt.get('stripeSessionId')) !== session.id)
            receipt = undefined;
    }
    else if (md.type === 'credit_subscription' && session.mode === 'subscription') {
        const invoice = typeof session.invoice === 'string' ? session.invoice : (_a = session.invoice) === null || _a === void 0 ? void 0 : _a.id;
        const subscription = typeof session.subscription === 'string' ? session.subscription : (_b = session.subscription) === null || _b === void 0 ? void 0 : _b.id;
        if (invoice && subscription) {
            receipt = await ledger.doc(invoice).get();
            if (receipt.get('stripeSubscriptionId') !== subscription || receipt.get('stripeInvoiceId') !== invoice)
                receipt = undefined;
        }
    }
    if (!(receipt === null || receipt === void 0 ? void 0 : receipt.exists) || receipt.get('type') !== 'credit_purchase' || receipt.get('status') !== 'completed') {
        throw new https_1.HttpsError('unavailable', 'Awaiting confirmed credit booking');
    }
    const refund = receipt.get('packageRefundStatus');
    if (refund === 'refunded' || refund === 'refund_review')
        return { packageRefundStatus: refund };
    return { credits: receipt.get('credits') * (receipt.get('creditUnit') === 'cent' ? 1 : 10), amountTotal: session.amount_total, currency: session.currency };
}
// Liefert Checkout‑Details (Credits/Amount/Currency) nach Stripe‑Redirect
exports.getCreditsCheckoutDetails = (0, https_1.onCall)({ region: 'us-central1' }, async (req) => {
    var _a;
    if (!req.auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to view checkout');
    const sessionId = String(((_a = req.data) === null || _a === void 0 ? void 0 : _a.sessionId) || '').trim();
    if (!sessionId)
        throw new https_1.HttpsError('invalid-argument', 'sessionId fehlt');
    try {
        const stripe = getStripe();
        const session = await stripe.checkout.sessions.retrieve(sessionId);
        return await confirmedCheckoutDetails(session, req.auth.uid);
    }
    catch (e) {
        if (e instanceof https_1.HttpsError)
            throw e;
        throw new https_1.HttpsError('internal', 'Stripe Fehler');
    }
});
// Webhook auf v1 wegen besserer Raw Body Support
exports.stripeWebhook = functions
    .runWith({ secrets: ['HAUAU_STRIPE_CHECKOUT_SIGNING_SECRET'] })
    .region('us-central1')
    .https.onRequest(async (req, res) => {
    var _a, _b, _c, _d, _e;
    const sig = req.headers['stripe-signature'];
    const webhookSecret = (0, stripeEnvironment_1.signingSecret)(process.env.HAUAU_STRIPE_CHECKOUT_SIGNING_SECRET, () => { var _a; return process.env.STRIPE_WEBHOOK_SECRET || ((_a = functions.config().stripe) === null || _a === void 0 ? void 0 : _a.webhook_secret); });
    if (!webhookSecret) {
        res.status(500).send('Webhook Secret nicht konfiguriert');
        return;
    }
    const stripe = getStripe();
    let event;
    try {
        // v1 hat rawBody automatisch
        event = stripe.webhooks.constructEvent(req.rawBody, sig, webhookSecret);
    }
    catch (err) {
        console.warn('Stripe webhook signature check failed');
        res.status(400).send('Invalid webhook signature');
        return;
    }
    if (event.account || !(0, stripeEnvironment_1.stripeModeMatches)(event.livemode) || (event.data.object.object === 'checkout.session' &&
        !(await (0, stripeEnvironment_1.ownsStripeSession)(event.data.object, stripe)))) {
        res.json({ received: true });
        return;
    }
    if ((event.type === 'checkout.session.completed' || event.type === 'checkout.session.expired') && ((_a = event.data.object.metadata) === null || _a === void 0 ? void 0 : _a.type) === 'ghost_cash') {
        try {
            const { settleGhostCash } = await Promise.resolve().then(() => __importStar(require('./ghostCash')));
            await settleGhostCash(stripe, event.data.object);
            res.json({ received: true });
        }
        catch (_f) {
            res.status(500).send('GHOST settlement pending');
        }
        return;
    }
    if ((event.type === 'checkout.session.completed' || event.type === 'checkout.session.expired') && ((_b = event.data.object.metadata) === null || _b === void 0 ? void 0 : _b.type) === 'campaign_cart') {
        try {
            await (0, campaignCart_1.settleCampaignCart)(event.data.object, stripe);
            res.json({ received: true });
        }
        catch (_g) {
            res.status(500).send('Cart settlement pending');
        }
        return;
    }
    try {
        await (0, mediaSettlementAdjustments_1.reconcileSaleEvent)(event, stripe);
        await (0, storageSubscription_1.reconcileStorageEnd)(stripe, event);
    }
    catch (_h) {
        res.status(500).send('Seller settlement pending');
        return;
    }
    if (event.type === 'invoice.payment_succeeded') {
        try {
            await (0, creditSubscriptions_1.settleCreditSubscriptionInvoice)(stripe, event.data.object);
            await (0, storageSubscription_1.settleStorageInvoice)(stripe, event.data.object);
        }
        catch (_j) {
            res.status(500).send('Subscription invoice pending');
            return;
        }
    }
    if (event.type === 'checkout.session.expired' && ((_c = event.data.object.metadata) === null || _c === void 0 ? void 0 : _c.type) === 'credits_purchase') {
        try {
            await expireCreditsPackage(event.data.object);
        }
        catch (_k) {
            res.status(500).send('Package reconciliation pending');
            return;
        }
    }
    if (event.type === 'checkout.session.expired' && ((_d = event.data.object.metadata) === null || _d === void 0 ? void 0 : _d.type) === 'media_purchase') {
        try {
            await (0, mediaCheckout_1.expireMediaCheckout)(event.data.object);
        }
        catch (_l) {
            res.status(500).send('Media checkout cleanup pending');
            return;
        }
    }
    if (event.type === 'checkout.session.completed' ||
        (event.type === 'checkout.session.async_payment_succeeded' && ((_e = event.data.object.metadata) === null || _e === void 0 ? void 0 : _e.type) === 'credits_purchase')) {
        const session = event.data.object;
        const md = session.metadata || {};
        if (md.type === 'storage_subscription') {
            // Recurring Premium is granted only by the paid invoice, never by checkout completion.
            if (session.mode === 'payment' && md.plan === 'year') {
                try {
                    await (0, storageSubscription_1.settleStorageYear)(stripe, session);
                }
                catch (_m) {
                    res.status(500).send('Yearly storage payment pending');
                    return;
                }
            }
            res.json({ received: true });
            return;
        }
        if (md.type === 'hauau_promotion') {
            try {
                await (0, campaignPayments_1.settlePromotion)(session);
            }
            catch (_o) {
                res.status(500).send('Promotion payment pending');
                return;
            }
            res.json({ received: true });
            return;
        }
        if (md.type === 'media_purchase') {
            try {
                await (0, mediaCheckout_1.handleMediaPurchaseWebhook)(session);
            }
            catch (_p) {
                res.status(500).send('Media fulfillment pending');
                return;
            }
            res.json({ received: true });
            return;
        }
        try {
            await settleCreditsShopSession(session);
        }
        catch (error) {
            const invalid = error instanceof https_1.HttpsError && ['invalid-argument', 'failed-precondition'].includes(error.code);
            res.status(invalid ? 400 : 500).send(invalid ? 'Ungültige Credit-Bestellung' : 'Buchung ausstehend');
            return;
        }
    }
    res.json({ received: true });
});
//# sourceMappingURL=stripeCheckout.js.map