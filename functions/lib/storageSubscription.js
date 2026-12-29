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
exports.manageStorageSubscription = exports.storagePlans = void 0;
exports.nextStorageYear = nextStorageYear;
exports.storagePeriodChanges = storagePeriodChanges;
exports.reconcileStorageEnd = reconcileStorageEnd;
exports.settleStorageYear = settleStorageYear;
exports.settleStorageInvoice = settleStorageInvoice;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const mediaCheckout_1 = require("./mediaCheckout");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const shopCheckoutRecovery_1 = require("./shopCheckoutRecovery");
const config_1 = require("./config");
const ownerStorage_1 = require("./ownerStorage");
const premiumGift_1 = require("./premiumGift");
exports.storagePlans = {
    month: { cents: 199, bytes: 5000000000 },
    year: { cents: 2388, bytes: 10000000000 },
};
const validPlan = (plan) => plan === 'month' || plan === 'year';
const invalid = () => new https_1.HttpsError('failed-precondition', 'Storage subscription details changed.');
const rootFor = (uid) => admin.firestore().collection('storageSubscriptions').doc(uid);
const refId = (value) => typeof value === 'string' ? value : value === null || value === void 0 ? void 0 : value.id;
const stamp = () => admin.firestore.FieldValue.serverTimestamp();
async function releaseOrder(order) {
    const slot = order.ref.parent.parent;
    await slot.firestore.runTransaction(async (tx) => {
        if ((await tx.get(slot)).get('orderId') === order.id)
            tx.delete(slot);
    });
}
async function sessionFor(stripe, order) {
    var _a, _b, _c, _d;
    const { uid, plan, customer, returnBase } = order.data();
    if (!validPlan(plan))
        throw invalid();
    const metadata = { type: 'storage_subscription', userId: uid, orderId: order.id, plan };
    const url = returnBase + '/#/payment-overview';
    const session = await (0, shopCheckoutRecovery_1.recoverShopCheckout)(stripe, order, {
        mode: plan === 'year' ? 'payment' : 'subscription', customer, client_reference_id: uid, metadata,
        ...(plan === 'year' ? { payment_intent_data: { metadata } } : { subscription_data: { metadata } }),
        adaptive_pricing: { enabled: false }, payment_method_types: ['card'],
        line_items: [{ quantity: 1, price_data: { currency: 'eur', unit_amount: exports.storagePlans[plan].cents,
                    tax_behavior: 'inclusive', ...(plan === 'month' && { recurring: { interval: 'month' } }),
                    product_data: { name: plan === 'year' ? 'hauau Premium · 10 GB für 12 Monate (Einmalzahlung)' : 'hauau Premium · 5 GB pro Monat' } } }],
        success_url: url, cancel_url: url,
    }, 'storage-subscription-' + order.id);
    if (!session)
        return null;
    if (session.customer !== customer || session.client_reference_id !== uid || session.mode !== (plan === 'year' ? 'payment' : 'subscription') ||
        ((_a = session.metadata) === null || _a === void 0 ? void 0 : _a.type) !== metadata.type || ((_b = session.metadata) === null || _b === void 0 ? void 0 : _b.orderId) !== order.id || ((_c = session.metadata) === null || _c === void 0 ? void 0 : _c.userId) !== uid || ((_d = session.metadata) === null || _d === void 0 ? void 0 : _d.plan) !== plan ||
        session.currency !== 'eur' || session.amount_total !== exports.storagePlans[plan].cents)
        throw invalid();
    if (!order.get('sessionId'))
        await order.ref.update({ sessionId: session.id });
    return session;
}
function nextStorageYear(start) {
    const next = new Date(start), month = next.getUTCMonth();
    next.setUTCFullYear(next.getUTCFullYear() + 1);
    if (next.getUTCMonth() !== month)
        next.setUTCDate(0);
    return next.getTime();
}
function storagePeriodChanges(data, plan, start, until, binding) {
    var _a, _b, _c;
    if ((0, premiumGift_1.billingUntil)(data) >= until)
        return null;
    const publicationEpoch = data && start <= Number((_a = data.paidUntil) !== null && _a !== void 0 ? _a : 0) ? (_b = data.publicationEpoch) !== null && _b !== void 0 ? _b : 0 : start;
    return { plan, paidUntil: Math.max(until, (_c = data === null || data === void 0 ? void 0 : data.giftUntil) !== null && _c !== void 0 ? _c : 0), billingUntil: until, publicationEpoch, subscriptionId: binding };
}
async function recordStoragePeriod(order, reference, plan, amount, start, until, binding) {
    const entitlement = admin.firestore().collection('ownerStorage').doc(order.get('uid'));
    const receipt = order.ref.collection('invoices').doc(reference);
    await entitlement.firestore.runTransaction(async (tx) => {
        var _a;
        const [paid, prior, state] = await tx.getAll(receipt, entitlement, order.ref);
        if (paid.exists)
            return;
        tx.create(receipt, { amount, currency: 'eur', plan, start, until, at: stamp(), subscriptionId: binding });
        const accessibleUntil = Math.min(until, (_a = state.get('endedAtMs')) !== null && _a !== void 0 ? _a : until);
        if (accessibleUntil <= start)
            return;
        const changes = storagePeriodChanges(prior.data(), plan, start, accessibleUntil, binding);
        if (changes) {
            tx.set(entitlement, changes, { merge: true });
            tx.set(entitlement.firestore.doc('publicAvatarDirectory/changes'), { revision: stamp() }, { merge: true });
        }
    });
}
async function endStoragePeriod(order, binding, until) {
    const entitlement = admin.firestore().collection('ownerStorage').doc(order.get('uid'));
    return entitlement.firestore.runTransaction(async (tx) => {
        var _a, _b;
        const [current, active] = await tx.getAll(order.ref, entitlement);
        const ended = Math.min(until, (_a = current.get('endedAtMs')) !== null && _a !== void 0 ? _a : until);
        if (current.get('endedAtMs') !== ended)
            tx.update(order.ref, { endedAtMs: ended });
        if (active.get('subscriptionId') === binding && (0, premiumGift_1.billingUntil)(active.data()) > ended) {
            tx.update(entitlement, { billingUntil: ended, paidUntil: Math.max(ended, (_b = active.get('giftUntil')) !== null && _b !== void 0 ? _b : 0) });
            tx.set(entitlement.firestore.doc('publicAvatarDirectory/changes'), { revision: stamp() }, { merge: true });
        }
        return ended;
    });
}
async function reconcileStorageEnd(stripe, event) {
    var _a, _b;
    const source = event.type === 'customer.subscription.deleted' ? event.data.object :
        event.type === 'charge.refunded' && event.data.object.refunded ? event.data.object : null;
    if (!source || ((_a = source.metadata) === null || _a === void 0 ? void 0 : _a.type) !== 'storage_subscription')
        return;
    const { userId: uid, orderId, plan } = source.metadata;
    if (!uid || uid.includes('/') || !/^[A-Za-z0-9]{20}$/.test(orderId))
        throw invalid();
    const order = await rootFor(uid).collection('orders').doc(orderId).get();
    if (!order.exists)
        return;
    if (order.get('customer') !== refId(source.customer) || order.get('plan') !== plan)
        throw invalid();
    const session = await sessionFor(stripe, order);
    if (!session)
        throw invalid();
    if (source.object === 'subscription' && plan === 'month' && refId(session.subscription) === source.id)
        await endStoragePeriod(order, source.id, ((_b = source.ended_at) !== null && _b !== void 0 ? _b : event.created) * 1000);
    else if (source.object === 'charge' && plan === 'year' && refId(session.payment_intent) === refId(source.payment_intent))
        await endStoragePeriod(order, session.id, event.created * 1000);
}
async function settleStorageYear(stripe, session) {
    var _a, _b;
    if (((_a = session.metadata) === null || _a === void 0 ? void 0 : _a.type) !== 'storage_subscription' || session.metadata.plan !== 'year')
        return;
    const { userId: uid, orderId } = session.metadata;
    if (!uid || uid.includes('/') || !/^[A-Za-z0-9]{20}$/.test(orderId))
        throw invalid();
    const order = await rootFor(uid).collection('orders').doc(orderId).get();
    if (!order.exists || order.get('uid') !== uid || order.get('plan') !== 'year')
        throw invalid();
    const saved = await sessionFor(stripe, order);
    if (!saved || saved.id !== session.id || saved.status !== 'complete' || saved.payment_status !== 'paid' || !saved.payment_intent)
        throw invalid();
    const payment = await stripe.paymentIntents.retrieve(refId(saved.payment_intent));
    if (payment.status !== 'succeeded' || payment.customer !== saved.customer || payment.metadata.orderId !== orderId ||
        payment.metadata.userId !== uid || payment.amount_received !== exports.storagePlans.year.cents || payment.currency !== 'eur' || !payment.latest_charge)
        throw invalid();
    const charge = await stripe.charges.retrieve(refId(payment.latest_charge));
    if (!charge.paid || refId(charge.payment_intent) !== payment.id || !charge.created)
        throw invalid();
    const start = charge.created * 1000, until = nextStorageYear(start);
    if (charge.refunded)
        return endStoragePeriod(order, session.id, Date.now());
    await recordStoragePeriod(order, payment.id, 'year', payment.amount_received, start, until, session.id);
    return Math.min(until, (_b = order.get('endedAtMs')) !== null && _b !== void 0 ? _b : until);
}
async function settleStorageInvoice(stripe, incoming) {
    var _a, _b, _c;
    let invoice = incoming;
    if (!((_a = invoice.parent) === null || _a === void 0 ? void 0 : _a.subscription_details) && invoice.id && invoice.subscription)
        invoice = await stripe.invoices.retrieve(invoice.id);
    const detail = (_b = invoice.parent) === null || _b === void 0 ? void 0 : _b.subscription_details;
    if (((_c = detail === null || detail === void 0 ? void 0 : detail.metadata) === null || _c === void 0 ? void 0 : _c.type) !== 'storage_subscription')
        return;
    const { userId: uid, orderId, plan } = detail.metadata;
    if (invoice.status !== 'paid' || !invoice.id || plan !== 'month' || !uid || uid.includes('/') ||
        !/^[A-Za-z0-9]{20}$/.test(orderId) || !['subscription_create', 'subscription_cycle'].includes(invoice.billing_reason || ''))
        throw invalid();
    const order = await rootFor(uid).collection('orders').doc(orderId).get();
    const line = invoice.lines.data[0];
    if (!order.exists)
        return;
    if (order.get('uid') !== uid || order.get('plan') !== plan || invoice.customer !== order.get('customer') ||
        invoice.currency !== 'eur' || invoice.amount_paid !== exports.storagePlans[plan].cents || invoice.total !== invoice.amount_paid ||
        invoice.lines.has_more || invoice.lines.data.length !== 1 || line.amount !== invoice.total || line.quantity !== 1 ||
        !Number.isSafeInteger(line.period.end) || line.period.end <= line.period.start)
        throw invalid();
    const session = await sessionFor(stripe, order);
    if ((session === null || session === void 0 ? void 0 : session.status) !== 'complete' || !detail.subscription || refId(session.subscription) !== refId(detail.subscription))
        throw invalid();
    await recordStoragePeriod(order, invoice.id, plan, invoice.total, line.period.start * 1000, line.period.end * 1000, refId(detail.subscription));
}
exports.manageStorageSubscription = (0, https_1.onCall)({ region: 'us-central1', timeoutSeconds: 300 }, async (req) => {
    var _a, _b, _c, _d;
    const uid = (_a = req.auth) === null || _a === void 0 ? void 0 : _a.uid;
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    if (((_b = req.data) === null || _b === void 0 ? void 0 : _b.expectedUserId) !== undefined && req.data.expectedUserId !== uid)
        throw new https_1.HttpsError('permission-denied', 'Account changed.');
    const { action, plan } = (_c = req.data) !== null && _c !== void 0 ? _c : {};
    if (!['status', 'start', 'cancel', 'cancelSubscription', 'accountDeletion'].includes(action) || (action === 'start' && !validPlan(plan)))
        throw invalid();
    const slot = rootFor(uid);
    const summary = async () => {
        var _a;
        if (action === 'accountDeletion')
            return {};
        const usage = await (0, ownerStorage_1.storageUsage)(uid);
        const giftUntil = usage.get('giftUntil');
        return { usedBytes: (_a = usage.get('bytes')) !== null && _a !== void 0 ? _a : 0, limitBytes: (0, ownerStorage_1.galleryCapacity)(usage.data()), plans: exports.storagePlans,
            ...(giftUntil > Date.now() && { giftUntil }) };
    };
    if (action === 'start' && await slot.firestore.runTransaction(tx => (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid)))
        throw invalid();
    let orderId = (await slot.get()).get('orderId');
    if (!orderId && action !== 'start')
        return { status: 'none', ...await summary() };
    const stripe = (0, mediaCheckout_1.getMediaStripe)();
    if (!orderId) {
        const customer = await (0, stripeAccountOwner_1.customerForUser)(stripe, uid, true);
        const newOrder = slot.collection('orders').doc();
        orderId = await slot.firestore.runTransaction(async (tx) => {
            if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
                throw invalid();
            const [active, profile] = await tx.getAll(slot, admin.firestore().collection('users').doc(uid));
            if (!profile.exists || profile.get('stripeCustomerId') !== customer.id)
                throw invalid();
            if (active.get('orderId'))
                return active.get('orderId');
            tx.create(newOrder, { uid, plan, customer: customer.id, started: Math.floor(Date.now() / 1000),
                returnBase: new URL(process.env.APP_URL || 'https://' + (0, config_1.activeProjectId)() + '.web.app').origin });
            tx.set(slot, { orderId: newOrder.id });
            return newOrder.id;
        });
    }
    const order = await slot.collection('orders').doc(orderId).get();
    if (!order.exists || order.get('uid') !== uid || (action === 'start' && plan !== order.get('plan')) ||
        ((action === 'cancel' || action === 'cancelSubscription') && req.data.orderId !== orderId))
        throw invalid();
    const session = await sessionFor(stripe, order);
    if (!session || session.status === 'expired') {
        await releaseOrder(order);
        return { status: 'none', ...await summary() };
    }
    if (session.status === 'open') {
        if (action === 'cancel') {
            await stripe.checkout.sessions.expire(session.id);
            await releaseOrder(order);
            return { status: 'none', ...await summary() };
        }
        return { status: 'open', plan: order.get('plan'), orderId, ...(action === 'start' && {
                url: session.url,
                // A resumed order can have a different return host from the open editor.
                returnOrigin: new URL(session.success_url || order.get('returnBase')).origin,
            }), ...await summary() };
    }
    if (order.get('plan') === 'year') {
        const until = await settleStorageYear(stripe, session);
        if (!until)
            throw invalid();
        if (until <= Date.now()) {
            await releaseOrder(order);
            return { status: 'none', ...await summary() };
        }
        if (action === 'accountDeletion') {
            // A one-time paid year has no future payment to guard. Keep the paid
            // order for receipts and refunds, while permitting the confirmed deletion.
            await slot.firestore.runTransaction(async (tx) => {
                if ((await tx.get(slot)).get('orderId') !== orderId)
                    throw invalid();
                tx.update(slot, { accountDeletionReady: true });
            });
            return { status: 'none' };
        }
        return { status: 'ending', plan: 'year', orderId, periodEnd: until / 1000, ...await summary() };
    }
    const subscriptionId = refId(session.subscription);
    if (session.status !== 'complete' || !subscriptionId)
        throw invalid();
    let subscription = await stripe.subscriptions.retrieve(subscriptionId, { expand: ['latest_invoice'] });
    if (subscription.customer !== order.get('customer') || subscription.metadata.orderId !== order.id ||
        subscription.metadata.userId !== uid || subscription.metadata.type !== 'storage_subscription')
        throw invalid();
    if (subscription.latest_invoice && typeof subscription.latest_invoice !== 'string' && subscription.latest_invoice.status === 'paid')
        await settleStorageInvoice(stripe, subscription.latest_invoice);
    if (['canceled', 'incomplete_expired'].includes(subscription.status)) {
        await releaseOrder(order);
        return { status: 'none', ...await summary() };
    }
    // An old "cancel" confirms only the open checkout, even if another tab paid.
    const before = subscription.latest_invoice;
    if (action === 'cancelSubscription' && !subscription.cancel_at_period_end)
        subscription = await stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: true }, { idempotencyKey: 'end-storage-' + order.id });
    const latest = typeof subscription.latest_invoice === 'string' && refId(before) === subscription.latest_invoice
        ? before : subscription.latest_invoice;
    const paymentPending = subscription.status !== 'active' ||
        (!!latest && typeof latest !== 'string' && latest.status === 'open' && latest.amount_remaining > 0);
    return { status: subscription.cancel_at_period_end ? 'ending' : paymentPending ? 'paymentPending' : 'active', paymentPending,
        plan: order.get('plan'), orderId, periodEnd: (_d = subscription.items.data[0]) === null || _d === void 0 ? void 0 : _d.current_period_end, ...await summary() };
});
//# sourceMappingURL=storageSubscription.js.map