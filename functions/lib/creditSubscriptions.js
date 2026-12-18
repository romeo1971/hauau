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
exports.manageCreditPlan = manageCreditPlan;
exports.settleCreditSubscriptionInvoice = settleCreditSubscriptionInvoice;
const admin = __importStar(require("firebase-admin"));
const centWallet_1 = require("./centWallet");
const https_1 = require("firebase-functions/v2/https");
const invoiceBasis_1 = require("./invoiceBasis");
const mediaPricing_1 = require("./mediaPricing");
const shopCheckoutRecovery_1 = require("./shopCheckoutRecovery");
const plans = { month: { credits: 100, amount: 1000 }, year: { credits: 1200, amount: 10800 } };
const stamp = () => admin.firestore.FieldValue.serverTimestamp();
const subscriptionType = 'credit_subscription';
const refFor = (uid) => admin.firestore().collection('creditSubscriptions').doc(uid);
const idOf = (value) => typeof value === 'string' ? value : value === null || value === void 0 ? void 0 : value.id;
const invalid = () => new https_1.HttpsError('failed-precondition', 'Subscription order mismatch');
const isPlan = (value) => value === 'month' || value === 'year';
async function getOrder(uid) {
    const slot = refFor(uid);
    const id = (await slot.get()).get('orderId');
    return id ? slot.collection('orders').doc(id).get() : null;
}
async function verifyOrderCustomer(stripe, order, uid) {
    if (!order.exists || order.get('uid') !== uid || !order.get('customer'))
        throw invalid();
    const customer = await stripe.customers.retrieve(order.get('customer'));
    if (customer.deleted || customer.id !== order.get('customer') || customer.metadata.userId !== uid) {
        throw new https_1.HttpsError('permission-denied', 'Subscription customer mismatch');
    }
    return customer;
}
function bookedInvoice(receipt, invoiceId, subscriptionId) {
    if (!receipt.exists)
        return false;
    if (receipt.get('stripeInvoiceId') !== invoiceId || receipt.get('stripeSubscriptionId') !== subscriptionId ||
        receipt.get('type') !== 'credit_purchase' || receipt.get('status') !== 'completed')
        throw invalid();
    return true;
}
async function release(order) {
    const slot = order.ref.parent.parent;
    await (0, mediaPricing_1.runMediaTransaction)(slot.firestore, async (tx) => {
        if ((await tx.get(slot)).get('orderId') === order.id)
            tx.delete(slot);
    });
}
async function checkout(stripe, order) {
    var _a;
    const plan = order.get('plan'), uid = order.get('uid'), customer = order.get('customer');
    const metadata = { type: subscriptionType, userId: uid, orderId: order.id, plan, credits: String(plans[plan].credits) };
    const session = await (0, shopCheckoutRecovery_1.recoverShopCheckout)(stripe, order, { mode: 'subscription', customer, client_reference_id: uid, metadata,
        subscription_data: { metadata }, payment_method_types: ['card'],
        adaptive_pricing: { enabled: false }, automatic_tax: { enabled: false },
        line_items: [{ quantity: 1, price_data: { currency: 'eur', unit_amount: plans[plan].amount, recurring: { interval: plan },
                    product_data: { name: plans[plan].credits + ' Credits' } } }],
        success_url: order.get('returnBase') + '/?success=true&session_id={CHECKOUT_SESSION_ID}#/credits-shop',
        cancel_url: order.get('returnBase') + '/?cancelled=true#/credits-shop' }, 'credit-subscription-' + order.id, false);
    if (!session)
        return null;
    if (session.mode !== 'subscription' || session.client_reference_id !== uid || session.customer !== customer ||
        ((_a = session.metadata) === null || _a === void 0 ? void 0 : _a.type) !== subscriptionType || session.metadata.orderId !== order.id || session.metadata.plan !== plan)
        throw invalid();
    if (!order.get('sessionId'))
        await order.ref.update({ sessionId: session.id });
    return session;
}
function verifySubscription(subscription, order) {
    var _a;
    const plan = order.get('plan'), item = subscription.items.data[0];
    const md = subscription.metadata;
    if (!item || subscription.items.has_more || subscription.items.data.length !== 1 || item.quantity !== 1 ||
        !isPlan(plan) || item.price.unit_amount !== plans[plan].amount || item.price.currency !== 'eur' ||
        ((_a = item.price.recurring) === null || _a === void 0 ? void 0 : _a.interval) !== plan || item.price.recurring.interval_count !== 1 ||
        subscription.customer !== order.get('customer') || md.type !== subscriptionType ||
        md.orderId !== order.id || md.userId !== order.get('uid') || md.plan !== plan)
        throw invalid();
    return item;
}
async function manageCreditPlan(stripe, uid, action, selected, expectedOrder) {
    if (action === 'start' && !isPlan(selected))
        throw new https_1.HttpsError('invalid-argument', 'Unknown subscription');
    for (let retry = 0; retry < 3; retry++) {
        const order = await getOrder(uid);
        if (!order && action === 'start' && isPlan(selected)) {
            throw new https_1.HttpsError('failed-precondition', 'Credit subscriptions are closed to new bookings.');
        }
        if (!order)
            return { status: 'none' };
        // Existing commitments survive a legacy profile deletion. Their server-
        // owned order and the provider's UID binding still authorize cancellation.
        await verifyOrderCustomer(stripe, order, uid);
        if (action === 'cancel' && expectedOrder !== order.id)
            throw new https_1.HttpsError('aborted', 'Subscription changed');
        const session = await checkout(stripe, order);
        const plan = order.get('plan');
        if ((session === null || session === void 0 ? void 0 : session.status) === 'open') {
            // The retired plan may still have an unfinished Checkout URL.
            await stripe.checkout.sessions.expire(session.id);
            await release(order);
            return { status: 'none' };
        }
        if ((session === null || session === void 0 ? void 0 : session.status) === 'complete') {
            const id = idOf(session.subscription);
            if (!id)
                throw new https_1.HttpsError('unavailable', 'Awaiting subscription');
            let subscription = await stripe.subscriptions.retrieve(id);
            const item = verifySubscription(subscription, order);
            if (!['canceled', 'incomplete_expired'].includes(subscription.status)) {
                if (action === 'cancel' && !subscription.cancel_at_period_end) {
                    subscription = await stripe.subscriptions.update(id, { cancel_at_period_end: true }, { idempotencyKey: 'cancel-credit-subscription-' + order.id });
                }
                const paymentPending = !['active', 'trialing'].includes(subscription.status);
                return { status: subscription.cancel_at_period_end ? 'ending' : paymentPending ? 'paymentPending' : 'active',
                    paymentPending, plan, orderId: order.id, periodEnd: item.current_period_end };
            }
            // A paid invoice can precede its webhook. Finish any such credits before
            // releasing the profile. An outstanding collectible invoice still needs it.
            for await (const invoice of stripe.invoices.list({ subscription: id, limit: 100 })) {
                if (!['subscription_create', 'subscription_cycle'].includes(invoice.billing_reason || '') || invoice.status === 'void')
                    continue;
                if (invoice.status !== 'paid')
                    return { status: 'paymentPending', paymentPending: true, plan, orderId: order.id };
                if (!invoice.id)
                    throw invalid();
                const receipt = order.ref.firestore.collection('users').doc(uid).collection('transactions').doc(invoice.id);
                if (bookedInvoice(await receipt.get(), invoice.id, id))
                    continue;
                await settleCreditSubscriptionInvoice(stripe, invoice);
                if (!bookedInvoice(await receipt.get(), invoice.id, id))
                    throw invalid();
            }
        }
        else if (session && session.status !== 'expired') {
            throw new https_1.HttpsError('unavailable', 'Awaiting checkout status');
        }
        await release(order);
        if (action !== 'start')
            return { status: 'none' };
    }
    throw new https_1.HttpsError('aborted', 'Subscription changed');
}
async function settleCreditSubscriptionInvoice(stripe, invoice) {
    var _a, _b, _c, _d, _e, _f, _g;
    if (invoice.status !== 'paid' || !invoice.id || !['subscription_create', 'subscription_cycle'].includes(invoice.billing_reason || ''))
        return;
    const detail = (_a = invoice.parent) === null || _a === void 0 ? void 0 : _a.subscription_details;
    // Older webhook endpoint versions use a different shape. Normalize those invoices through the server SDK.
    if (!detail && invoice.subscription) {
        const current = await stripe.invoices.retrieve(invoice.id);
        if (!((_b = current.parent) === null || _b === void 0 ? void 0 : _b.subscription_details))
            return;
        return settleCreditSubscriptionInvoice(stripe, current);
    }
    if (((_c = detail === null || detail === void 0 ? void 0 : detail.metadata) === null || _c === void 0 ? void 0 : _c.type) !== subscriptionType)
        return;
    const md = detail.metadata, uid = md.userId, plan = md.plan;
    if (!uid || uid.includes('/') || !/^[A-Za-z0-9]{20}$/.test(md.orderId) || !isPlan(plan))
        throw invalid();
    const order = await refFor(uid).collection('orders').doc(md.orderId).get();
    // Orders exist before Stripe creates a subscription. A shared sandbox also delivers the other project's invoices.
    if (!order.exists)
        return;
    if (order.get('uid') !== uid || order.get('plan') !== plan || invoice.customer !== order.get('customer'))
        throw invalid();
    const subscriptionId = idOf(detail.subscription);
    if (!subscriptionId)
        throw invalid();
    const customer = await verifyOrderCustomer(stripe, order, uid);
    const session = await checkout(stripe, order);
    if ((session === null || session === void 0 ? void 0 : session.status) !== 'complete' || idOf(session.subscription) !== subscriptionId)
        throw new https_1.HttpsError('unavailable', 'Awaiting subscription binding');
    const item = verifySubscription(await stripe.subscriptions.retrieve(subscriptionId), order);
    const line = invoice.lines.data[0], { credits, amount } = plans[plan];
    if (invoice.currency !== 'eur' || invoice.amount_paid !== amount || invoice.total !== amount || invoice.lines.has_more ||
        invoice.lines.data.length !== 1 || line.quantity !== 1 || line.currency !== 'eur' || line.amount !== amount ||
        ((_e = (_d = line.parent) === null || _d === void 0 ? void 0 : _d.subscription_item_details) === null || _e === void 0 ? void 0 : _e.proration) !== false || ((_g = (_f = line.pricing) === null || _f === void 0 ? void 0 : _f.price_details) === null || _g === void 0 ? void 0 : _g.price) !== item.price.id)
        throw invalid();
    const user = admin.firestore().collection('users').doc(uid), receipt = user.collection('transactions').doc(invoice.id);
    const review = user.firestore.collection('creditBookingReviews').doc(invoice.id);
    const delivered = await (0, mediaPricing_1.runMediaTransaction)(user.firestore, async (tx) => {
        var _a;
        const existing = await tx.get(receipt);
        if (bookedInvoice(existing, receipt.id, subscriptionId))
            return true;
        const profile = await tx.get(user);
        const previousReview = await tx.get(review);
        const restoreBinding = profile.exists && !profile.get('stripeCustomerId') &&
            (await tx.get(refFor(uid))).get('orderId') === order.id;
        if (!restoreBinding && profile.get('stripeCustomerId') !== customer.id) {
            // Pre-guard deletions and conflicting reincarnations need a durable,
            // idempotent record even if Stripe's webhook retry window expires.
            if (!previousReview.exists)
                tx.create(review, { userId: uid, orderId: order.id, stripeInvoiceId: invoice.id,
                    stripeSubscriptionId: subscriptionId, customer: customer.id, currency: 'eur', amount, credits,
                    reason: 'subscription_profile_unavailable', createdAt: stamp() });
            return false;
        }
        const date = ((_a = invoice.status_transitions.paid_at) !== null && _a !== void 0 ? _a : invoice.created) * 1000;
        const invoiceNumber = 'D-' + (0, mediaPricing_1.mediaKey)([invoice.id]).slice(0, 24);
        const row = { type: 'credit_purchase', currency: 'eur', amount, credits };
        tx.update(user, { ...(restoreBinding && { stripeCustomerId: customer.id }),
            ...(0, centWallet_1.walletChanges)(profile.data(), { credits: credits * 10, creditsPurchased: credits * 10 }) });
        tx.create(receipt, { ...row, userId: uid, plan, orderId: order.id, stripeInvoiceId: invoice.id, stripeSubscriptionId: subscriptionId,
            invoiceNumber, invoiceBasis: (0, invoiceBasis_1.invoiceBasis)({ ...row, credits: credits * 10 }, invoiceNumber, date, uid, profile.data()), priceIncludesVat: true, status: 'completed', createdAt: stamp() });
        if (previousReview.exists)
            tx.update(review, { resolvedAt: stamp() });
        return true;
    });
    if (!delivered)
        throw new https_1.HttpsError('unavailable', 'Subscription payment awaiting profile reconciliation');
}
//# sourceMappingURL=creditSubscriptions.js.map