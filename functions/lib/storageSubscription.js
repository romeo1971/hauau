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
exports.renewalCancellationAt = renewalCancellationAt;
exports.storagePeriodChanges = storagePeriodChanges;
exports.reconcileStorageEnd = reconcileStorageEnd;
exports.settleStorageYear = settleStorageYear;
exports.settleStorageInvoice = settleStorageInvoice;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const mediaCheckout_1 = require("./mediaCheckout");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const shopCheckoutRecovery_1 = require("./shopCheckoutRecovery");
const sellerOnboarding_1 = require("./sellerOnboarding");
const ownerStorage_1 = require("./ownerStorage");
const premiumGift_1 = require("./premiumGift");
const galleryStorageTier_1 = require("./galleryStorageTier");
const galleryStorage_1 = require("./galleryStorage");
exports.storagePlans = {
    month: { cents: 199, bytes: 5000000000 },
    year: { cents: 2388, bytes: 10000000000 },
};
const validPlan = (plan) => plan === 'month' || plan === 'year';
const invalid = () => new https_1.HttpsError('failed-precondition', 'Storage subscription details changed.');
const rootFor = (uid) => admin.firestore().collection('storageSubscriptions').doc(uid);
const refId = (value) => typeof value === 'string' ? value : value === null || value === void 0 ? void 0 : value.id;
const stamp = () => admin.firestore.FieldValue.serverTimestamp();
async function releaseOrder(order, expired) {
    const slot = order.ref.parent.parent;
    return slot.firestore.runTransaction(async (tx) => {
        const current = (await tx.get(slot)).get('orderId');
        if (current && current !== order.id)
            return false;
        // Only an expired, unpaid draft can be removed along with the reservation.
        // Ended subscriptions and paid orders remain available for invoices and refunds.
        if (current && (expired === null || expired === void 0 ? void 0 : expired.status) === 'expired' && expired.payment_status === 'unpaid' &&
            !expired.subscription && !expired.payment_intent && !expired.invoice) {
            const saved = await tx.get(order.ref);
            if (saved.get('sessionId') !== expired.id || saved.get('uid') !== slot.id)
                throw invalid();
            if (!saved.get('cancelInvoiceId') && !saved.get('scheduledEndMs') && !saved.get('endedAtMs') &&
                (await tx.get(order.ref.collection('invoices').limit(1))).empty)
                tx.delete(order.ref);
        }
        if (current)
            tx.delete(slot);
        return true;
    });
}
async function sessionFor(stripe, order, allowCreate = false) {
    var _a, _b, _c, _d;
    const { uid, plan, customer, returnBase } = order.data();
    if (!validPlan(plan))
        throw invalid();
    // A retry must reproduce the checkout the buyer actually chose, including legacy one-off years.
    const oneTime = plan === 'year' && order.get('annualSubscription') !== true;
    const mode = oneTime ? 'payment' : 'subscription';
    const metadata = { type: 'storage_subscription', userId: uid, orderId: order.id, plan };
    // Preserve the original URL when recovering a checkout that predates the subscription page.
    const subscriptionPage = order.get('subscriptionPage') === true;
    const url = returnBase + (subscriptionPage ? '/#/subscription' : '/#/payment-overview');
    const session = await (0, shopCheckoutRecovery_1.recoverShopCheckout)(stripe, order, {
        mode, customer, client_reference_id: uid, metadata,
        ...(oneTime ? { payment_intent_data: { metadata } } : { subscription_data: { metadata } }),
        adaptive_pricing: { enabled: false }, payment_method_types: ['card'],
        line_items: [{ quantity: 1, price_data: { currency: 'eur', unit_amount: exports.storagePlans[plan].cents,
                    tax_behavior: 'inclusive', ...(!oneTime && { recurring: { interval: plan } }),
                    product_data: { name: oneTime ? 'hauau Premium · 10 GB für 12 Monate (Einmalzahlung)' :
                            subscriptionPage ? `hauau Premium · ${exports.storagePlans[plan].bytes / 1e9} GB Gesamtspeicher` :
                                plan === 'year' ? 'hauau Premium · 10 GB' : 'hauau Premium · 5 GB pro Monat' } } }],
        success_url: url,
        // Preserve Stripe's original idempotency parameters when recovering an older order.
        cancel_url: order.get('cancelReturn') === true ? returnBase + '/?premium_cancel=' + order.id + '#/subscription' : url,
    }, 'storage-subscription-' + order.id, allowCreate);
    if (!session)
        return null;
    if (session.customer !== customer || session.client_reference_id !== uid || session.mode !== mode ||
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
// One calendar month ends on the matching day in Berlin, or on the last day
// of a shorter month. Local noon avoids the clock changes on DST Sundays.
const berlin = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23' });
function renewalCancellationAt(nowSeconds, periodEndSeconds) {
    var _a;
    const parts = berlin.formatToParts(nowSeconds * 1000);
    const number = (field) => { var _a; return Number((_a = parts.find(p => p.type === field)) === null || _a === void 0 ? void 0 : _a.value); };
    const year = number('year'), month = number('month');
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const noon = Date.UTC(year, month, Math.min(number('day'), lastDay), 12);
    const hour = Number((_a = berlin.formatToParts(noon).find(p => p.type === 'hour')) === null || _a === void 0 ? void 0 : _a.value);
    return Math.min(periodEndSeconds, noon / 1000 + (24 - hour) * 3600 - 1);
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
    return entitlement.firestore.runTransaction(async (tx) => {
        var _a, _b;
        const [paid, prior, state, erasure] = await tx.getAll(receipt, entitlement, order.ref, entitlement.firestore.collection('accountErasures').doc(entitlement.id));
        if (paid.exists)
            return state;
        tx.create(receipt, { amount, currency: 'eur', plan, start, until, at: stamp(), subscriptionId: binding });
        // A delayed invoice remains a business record. It cannot grant an
        // entitlement or republish content after the owner has erased the account.
        if (erasure.get('erasePersonalData') === true)
            return state;
        const accessibleUntil = Math.min(until, (_a = state.get('scheduledEndMs')) !== null && _a !== void 0 ? _a : until, (_b = state.get('endedAtMs')) !== null && _b !== void 0 ? _b : until);
        if (accessibleUntil <= start)
            return state;
        const changes = storagePeriodChanges(prior.data(), plan, start, accessibleUntil, binding);
        if (changes) {
            tx.set(entitlement, changes, { merge: true });
            tx.set(entitlement.firestore.doc('publicAvatarDirectory/changes'), { revision: stamp() }, { merge: true });
        }
        return state;
    });
}
async function endStoragePeriod(order, binding, until, scheduled = false) {
    const entitlement = admin.firestore().collection('ownerStorage').doc(order.get('uid'));
    return entitlement.firestore.runTransaction(async (tx) => {
        var _a, _b, _c;
        const [current, active] = await tx.getAll(order.ref, entitlement);
        const field = scheduled ? 'scheduledEndMs' : 'endedAtMs';
        const ended = Math.min(until, (_a = current.get('scheduledEndMs')) !== null && _a !== void 0 ? _a : until, (_b = current.get('endedAtMs')) !== null && _b !== void 0 ? _b : until);
        if (current.get(field) !== ended)
            tx.update(order.ref, { [field]: ended });
        if (active.get('subscriptionId') === binding && (0, premiumGift_1.billingUntil)(active.data()) > ended) {
            tx.update(entitlement, { billingUntil: ended, paidUntil: Math.max(ended, (_c = active.get('giftUntil')) !== null && _c !== void 0 ? _c : 0) });
            tx.set(entitlement.firestore.doc('publicAvatarDirectory/changes'), { revision: stamp() }, { merge: true });
        }
        return ended;
    });
}
// Both the callable and the Stripe webhook can arrive first, including after a lost response.
// Refund the unused portion of a paid renewal only after the subscription actually ends.
async function refundRenewal(stripe, order, subscriptionId, invoiceId, ended) {
    var _a;
    const receipt = await order.ref.collection('invoices').doc(invoiceId).get();
    if (!receipt.exists || receipt.get('creditNoteId'))
        return; // A late paid invoice also runs this step.
    const { start, until, amount, plan, subscriptionId: binding } = receipt.data();
    if (binding !== subscriptionId || plan !== 'year' || amount !== exports.storagePlans.year.cents || !(until > start))
        throw invalid();
    const refund = Math.round(amount * Math.max(0, until - Math.max(start, ended)) / (until - start));
    if (!refund)
        return;
    // Stripe can forget idempotency keys. Recover a previously issued credit before retrying.
    let note;
    for await (const prior of stripe.creditNotes.list({ invoice: invoiceId, limit: 100 })) {
        if (((_a = prior.metadata) === null || _a === void 0 ? void 0 : _a.storageCancellation) === order.id) {
            note = prior;
            break;
        }
    }
    note !== null && note !== void 0 ? note : (note = await stripe.creditNotes.create({
        invoice: invoiceId, amount: refund, refund_amount: refund, metadata: { storageCancellation: order.id },
    }, { idempotencyKey: 'storage-renewal-refund-' + invoiceId }));
    if (note.status !== 'issued' || refId(note.invoice) !== invoiceId || note.amount !== refund ||
        note.refunds.length !== 1 || !refId(note.refunds[0].refund))
        throw invalid();
    await receipt.ref.update({ creditNoteId: note.id, refundId: refId(note.refunds[0].refund), refundAmount: refund });
}
async function finishSubscription(stripe, order, subscriptionId, endedAt) {
    const ended = await endStoragePeriod(order, subscriptionId, endedAt * 1000);
    if (order.get('annualSubscription') === true) {
        const invoiceId = (await order.ref.get()).get('cancelInvoiceId');
        if (invoiceId)
            await refundRenewal(stripe, order, subscriptionId, invoiceId, ended);
    }
    await releaseOrder(order);
}
async function reconcileStorageEnd(stripe, event) {
    var _a, _b;
    const source = event.type === 'customer.subscription.deleted' || event.type === 'checkout.session.expired' ? event.data.object :
        event.type === 'charge.refunded' && event.data.object.refunded ? event.data.object : null;
    if (!source || ((_a = source.metadata) === null || _a === void 0 ? void 0 : _a.type) !== 'storage_subscription')
        return;
    const { userId: uid, orderId, plan } = source.metadata;
    if (!uid || uid.includes('/') || !/^[A-Za-z0-9]{20}$/.test(orderId))
        throw invalid();
    const order = await rootFor(uid).collection('orders').doc(orderId).get();
    if (!order.exists)
        return;
    if (order.get('uid') !== uid || order.get('customer') !== refId(source.customer) || order.get('plan') !== plan)
        throw invalid();
    const session = await sessionFor(stripe, order);
    if (!session)
        throw invalid();
    // A closed Stripe tab may never return to the app. Use the same cleanup
    // when Stripe reports expiration, scoped to the verified session.
    if (source.object === 'checkout.session') {
        if (session.id !== source.id || session.status !== 'expired')
            throw invalid();
        await releaseOrder(order, session);
        return;
    }
    if (source.object === 'subscription' && session.mode === 'subscription' && refId(session.subscription) === source.id)
        await finishSubscription(stripe, order, source.id, (_b = source.ended_at) !== null && _b !== void 0 ? _b : event.created);
    else if (source.object === 'charge' && session.mode === 'payment' && session.payment_intent && refId(session.payment_intent) === refId(source.payment_intent))
        await endStoragePeriod(order, session.id, event.created * 1000);
}
async function settleStorageYear(stripe, session) {
    var _a, _b;
    if (session.mode !== 'payment' || ((_a = session.metadata) === null || _a === void 0 ? void 0 : _a.type) !== 'storage_subscription' || session.metadata.plan !== 'year')
        return;
    const { userId: uid, orderId } = session.metadata;
    if (!uid || uid.includes('/') || !/^[A-Za-z0-9]{20}$/.test(orderId))
        throw invalid();
    const order = await rootFor(uid).collection('orders').doc(orderId).get();
    if (!order.exists || order.get('uid') !== uid || order.get('plan') !== 'year' || order.get('annualSubscription') === true)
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
    if (invoice.status !== 'paid' || !invoice.id || !validPlan(plan) || !uid || uid.includes('/') ||
        !/^[A-Za-z0-9]{20}$/.test(orderId) || !['subscription_create', 'subscription_cycle'].includes(invoice.billing_reason || ''))
        throw invalid();
    const order = await rootFor(uid).collection('orders').doc(orderId).get();
    const line = invoice.lines.data[0];
    if (!order.exists)
        return;
    if (order.get('uid') !== uid || order.get('plan') !== plan || invoice.customer !== order.get('customer') ||
        invoice.currency !== 'eur' || invoice.amount_paid !== exports.storagePlans[plan].cents || invoice.total !== invoice.amount_paid ||
        invoice.lines.has_more || invoice.lines.data.length !== 1 || line.amount !== invoice.total || line.quantity !== 1 ||
        !Number.isSafeInteger(line.period.start) || !Number.isSafeInteger(line.period.end) || line.period.end <= line.period.start)
        throw invalid();
    const session = await sessionFor(stripe, order);
    if ((session === null || session === void 0 ? void 0 : session.mode) !== 'subscription' || session.status !== 'complete' || !detail.subscription || refId(session.subscription) !== refId(detail.subscription))
        throw invalid();
    const subscriptionId = refId(detail.subscription);
    const state = await recordStoragePeriod(order, invoice.id, plan, invoice.total, line.period.start * 1000, line.period.end * 1000, subscriptionId);
    if (plan === 'year' && invoice.billing_reason === 'subscription_cycle' &&
        state.get('cancelInvoiceId') === invoice.id && state.get('endedAtMs'))
        await refundRenewal(stripe, state, subscriptionId, invoice.id, state.get('endedAtMs'));
}
exports.manageStorageSubscription = (0, https_1.onCall)({ region: 'us-central1', timeoutSeconds: 300 }, async (req) => {
    var _a;
    try {
        return await handleStorageSubscription(req);
    }
    catch (error) {
        // Stripe Checkout displays payment details itself. Only expose known,
        // translatable outcomes from API errors, never provider diagnostics.
        const failure = error;
        if ((failure === null || failure === void 0 ? void 0 : failure.type) === 'StripeCardError' && failure.code === 'card_declined')
            throw new https_1.HttpsError('failed-precondition', 'Payment declined.', { reason: 'cardDeclined' });
        if (['StripeConnectionError', 'StripeAPIError', 'StripeRateLimitError'].includes((_a = failure === null || failure === void 0 ? void 0 : failure.type) !== null && _a !== void 0 ? _a : ''))
            throw new https_1.HttpsError('unavailable', 'Stripe unavailable.', { reason: 'stripeUnavailable' });
        throw error;
    }
});
async function handleStorageSubscription(req) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p;
    const uid = (_a = req.auth) === null || _a === void 0 ? void 0 : _a.uid;
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    if (((_b = req.data) === null || _b === void 0 ? void 0 : _b.expectedUserId) !== undefined && req.data.expectedUserId !== uid)
        throw new https_1.HttpsError('permission-denied', 'Account changed.');
    const { action, plan: requestedPlan } = (_c = req.data) !== null && _c !== void 0 ? _c : {};
    // Old clients explicitly advertised a one-time purchase. Never enroll them in an auto-renewal.
    const annualSubscription = requestedPlan === 'annual';
    const plan = annualSubscription ? 'year' : requestedPlan;
    if (!['status', 'start', 'cancel', 'cancelSubscription', 'accountDeletion'].includes(action) || (action === 'start' && !validPlan(plan)))
        throw invalid();
    const slot = rootFor(uid);
    const summary = async () => {
        var _a;
        if (action === 'accountDeletion')
            return {};
        let usage = await (0, ownerStorage_1.storageUsage)(uid);
        if ((0, galleryStorageTier_1.tierUsage)(usage).basicBytes > (0, ownerStorage_1.galleryCapacity)()) {
            await (0, galleryStorage_1.classifyLegacyGallery)(usage);
            usage = await usage.ref.get();
        }
        const space = (0, galleryStorageTier_1.tierUsage)(usage);
        const giftUntil = usage.get('giftUntil');
        return { usedBytes: (_a = usage.get('bytes')) !== null && _a !== void 0 ? _a : 0, limitBytes: (0, ownerStorage_1.galleryCapacity)(usage.data()), basicBytes: (0, ownerStorage_1.galleryCapacity)(), plans: exports.storagePlans,
            basicUsedBytes: space.basicBytes, premiumUsedBytes: space.premiumBytes,
            ...(giftUntil > Date.now() && { giftUntil }) };
    };
    if (action === 'start' && await slot.firestore.runTransaction(tx => (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid)))
        throw invalid();
    let orderId = (await slot.get()).get('orderId');
    if (!orderId && action !== 'start')
        return { status: 'none', ...await summary() };
    if (!orderId && requestedPlan === 'year')
        throw invalid();
    const stripe = (0, mediaCheckout_1.getMediaStripe)();
    if (!orderId) {
        const customer = await (0, stripeAccountOwner_1.customerForUser)(stripe, uid, true);
        const newOrder = slot.collection('orders').doc();
        const returnBase = (0, sellerOnboarding_1.appOrigin)(req.data.origin, (_e = (_d = req.rawRequest) === null || _d === void 0 ? void 0 : _d.get) === null || _e === void 0 ? void 0 : _e.call(_d, 'origin'), 'storageSubscription');
        orderId = await slot.firestore.runTransaction(async (tx) => {
            if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
                throw invalid();
            const [active, profile] = await tx.getAll(slot, admin.firestore().collection('users').doc(uid));
            if (!profile.exists || profile.get('stripeCustomerId') !== customer.id)
                throw invalid();
            if (active.get('orderId'))
                return active.get('orderId');
            tx.create(newOrder, { uid, plan, subscriptionPage: true, ...(annualSubscription && { annualSubscription }), customer: customer.id, started: Math.floor(Date.now() / 1000),
                returnBase, cancelReturn: true });
            tx.set(slot, { orderId: newOrder.id });
            return newOrder.id;
        });
    }
    const order = await slot.collection('orders').doc(orderId).get();
    if (!order.exists || order.get('uid') !== uid || (action === 'start' &&
        (plan !== order.get('plan') || annualSubscription !== (order.get('annualSubscription') === true))) ||
        ((action === 'cancel' || action === 'cancelSubscription') && req.data.orderId !== orderId))
        throw invalid();
    let session = await sessionFor(stripe, order, action === 'start');
    if (action === 'cancel' && (session === null || session === void 0 ? void 0 : session.status) === 'open') {
        try {
            const expired = await stripe.checkout.sessions.expire(session.id);
            if (expired.id !== session.id || expired.status !== 'expired')
                throw invalid();
            session = expired;
        }
        catch (error) {
            // Another tab may already have expired or paid this exact checkout.
            session = await sessionFor(stripe, order);
            if ((session === null || session === void 0 ? void 0 : session.status) === 'open')
                throw error;
        }
    }
    if (!session || session.status === 'expired') {
        if (!await releaseOrder(order, session))
            throw invalid();
        return { status: 'none', ...await summary() };
    }
    if (session.status === 'open') {
        return { status: 'open', plan: order.get('plan'), orderId, oneTimeYear: session.mode === 'payment', ...(action === 'start' && {
                url: session.url,
                // A resumed order can have a different return host from the open editor.
                returnOrigin: new URL(session.success_url || order.get('returnBase')).origin,
            }), ...await summary() };
    }
    if (session.mode === 'payment') {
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
        return { status: 'ending', plan: 'year', oneTimeYear: true, orderId, periodEnd: until / 1000, ...await summary() };
    }
    const subscriptionId = refId(session.subscription);
    if (session.status !== 'complete' || !subscriptionId)
        throw invalid();
    let subscription = await stripe.subscriptions.retrieve(subscriptionId, { expand: ['latest_invoice'] });
    if (subscription.id !== subscriptionId || subscription.customer !== order.get('customer') || subscription.metadata.orderId !== order.id ||
        subscription.metadata.plan !== order.get('plan') ||
        subscription.metadata.userId !== uid || subscription.metadata.type !== 'storage_subscription')
        throw invalid();
    if (subscription.latest_invoice && typeof subscription.latest_invoice !== 'string' && subscription.latest_invoice.status === 'paid')
        await settleStorageInvoice(stripe, subscription.latest_invoice);
    if (['canceled', 'incomplete_expired'].includes(subscription.status)) {
        if (subscription.status === 'canceled' && subscription.ended_at)
            await finishSubscription(stripe, order, subscriptionId, subscription.ended_at);
        else
            await releaseOrder(order);
        return { status: 'none', ...await summary() };
    }
    const before = subscription.latest_invoice;
    const annual = order.get('annualSubscription') === true;
    if (annual && (!before || typeof before === 'string' || !before.id || refId(before.customer) !== order.get('customer') ||
        ((_h = (_g = (_f = before.parent) === null || _f === void 0 ? void 0 : _f.subscription_details) === null || _g === void 0 ? void 0 : _g.metadata) === null || _h === void 0 ? void 0 : _h.orderId) !== order.id ||
        refId((_k = (_j = before.parent) === null || _j === void 0 ? void 0 : _j.subscription_details) === null || _k === void 0 ? void 0 : _k.subscription) !== subscriptionId ||
        !['subscription_create', 'subscription_cycle'].includes((_l = before.billing_reason) !== null && _l !== void 0 ? _l : '')))
        throw invalid();
    const renewedYear = annual && typeof before === 'object' && (before === null || before === void 0 ? void 0 : before.billing_reason) === 'subscription_cycle';
    // A stale confirmation from the initial term must not change the terms of a paid renewal.
    if (action === 'cancelSubscription' && !subscription.cancel_at_period_end && !subscription.cancel_at) {
        if ((req.data.renewedYear === true) !== renewedYear)
            throw invalid();
        const periodEnd = (_m = subscription.items.data[0]) === null || _m === void 0 ? void 0 : _m.current_period_end;
        let change = { cancel_at_period_end: true };
        if (renewedYear && (before === null || before === void 0 ? void 0 : before.id)) {
            const now = Math.floor(Date.now() / 1000);
            if (!Number.isSafeInteger(periodEnd) || periodEnd <= now)
                throw invalid();
            const until = renewalCancellationAt(now, periodEnd);
            if (until < periodEnd) {
                // No Stripe proration here. The end webhook credits the original paid invoice.
                change = { cancel_at: until, proration_behavior: 'none' };
                await order.ref.update({ cancelInvoiceId: before.id });
            }
        }
        subscription = await stripe.subscriptions.update(subscriptionId, change, {
            idempotencyKey: 'end-storage-' + order.id + (change.cancel_at ? '-' + change.cancel_at : ''),
        });
        if (subscription.id !== subscriptionId || (!subscription.cancel_at_period_end && !subscription.cancel_at))
            throw invalid();
    }
    const ending = subscription.cancel_at_period_end || !!subscription.cancel_at;
    const periodEnd = (_o = subscription.cancel_at) !== null && _o !== void 0 ? _o : (_p = subscription.items.data[0]) === null || _p === void 0 ? void 0 : _p.current_period_end;
    if (renewedYear && ending && periodEnd && order.get('scheduledEndMs') !== periodEnd * 1000)
        await endStoragePeriod(order, subscriptionId, periodEnd * 1000, true);
    const latest = typeof subscription.latest_invoice === 'string' && refId(before) === subscription.latest_invoice
        ? before : subscription.latest_invoice;
    const paymentPending = subscription.status !== 'active' ||
        (!!latest && typeof latest !== 'string' && latest.status === 'open' && latest.amount_remaining > 0);
    return { status: ending ? 'ending' : paymentPending ? 'paymentPending' : 'active', paymentPending, renewedYear, oneTimeYear: false,
        plan: order.get('plan'), orderId, periodEnd, ...await summary() };
}
//# sourceMappingURL=storageSubscription.js.map