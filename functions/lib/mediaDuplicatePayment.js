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
exports.refundMusicCheckout = refundMusicCheckout;
exports.syncSignedMusicRefund = syncSignedMusicRefund;
exports.refundDuplicate = refundDuplicate;
const admin = __importStar(require("firebase-admin"));
const mediaCheckoutScope_1 = require("./mediaCheckoutScope");
const mediaDirectFees_1 = require("./mediaDirectFees");
/** Reconcile the original intent before repeating a territory/tax-related full refund. */
async function refundMusicCheckout(stripe, sessionId, paymentIntent, amount, currency, account) {
    var _a;
    if (!paymentIntent || !sessionId || !Number.isSafeInteger(amount) || amount <= 0)
        throw Error('Missing music payment');
    const key = 'music-refund-' + sessionId;
    const scope = (0, mediaCheckoutScope_1.checkoutScope)(account);
    for await (const row of stripe.refunds.list({ payment_intent: paymentIntent, limit: 100 }, scope)) {
        if (((_a = row.metadata) === null || _a === void 0 ? void 0 : _a.musicSessionId) === sessionId) {
            if (row.amount !== amount || row.currency !== currency)
                throw Error('Music refund amount does not match');
            return row;
        }
        if (row.status !== 'failed' && row.status !== 'canceled')
            throw Object.assign(Error('External refund requires reconciliation'), { code: 'music_refund_review' });
    }
    return stripe.refunds.create({ payment_intent: paymentIntent, amount, ...(account && { refund_application_fee: true }), metadata: { musicSessionId: sessionId } }, { ...scope, idempotencyKey: key });
}
// Refunds can finish after the checkout webhook's own retry window.
async function syncSignedMusicRefund(stripe, notification, account) {
    var _a, _b, _c;
    const sessionId = (_a = notification.metadata) === null || _a === void 0 ? void 0 : _a.musicSessionId;
    if (!sessionId)
        return;
    const scope = (0, mediaCheckoutScope_1.checkoutScope)(account), session = await stripe.checkout.sessions.retrieve(sessionId, {}, scope);
    const md = session.metadata;
    if ((md === null || md === void 0 ? void 0 : md.type) === 'campaign_cart')
        return session;
    if ((md === null || md === void 0 ? void 0 : md.type) !== 'media_purchase' || !md.userId)
        return;
    const db = admin.firestore(), order = md.orderKey ? db.collection('mediaCheckoutOrders').doc(md.orderKey) : null;
    const ledger = db.collection('users').doc(md.userId).collection('transactions').doc(sessionId);
    const refund = await stripe.refunds.retrieve(notification.id, {}, scope);
    const intent = typeof refund.payment_intent === 'string' ? refund.payment_intent : (_b = refund.payment_intent) === null || _b === void 0 ? void 0 : _b.id;
    if (!intent || ((_c = refund.metadata) === null || _c === void 0 ? void 0 : _c.musicSessionId) !== sessionId || refund.amount !== session.amount_total || refund.currency !== session.currency)
        return;
    await db.runTransaction(async (tx) => {
        const [purchase, saved] = await tx.getAll(ledger, ...(order ? [order] : []));
        if (!(0, mediaCheckoutScope_1.matchesCheckoutScope)(saved === null || saved === void 0 ? void 0 : saved.data(), account) || !(0, mediaCheckoutScope_1.matchesCheckoutScope)(purchase.data(), account) ||
            saved && (saved.get('sessionId') !== sessionId || saved.get('settlementReview') !== 'music_review') ||
            purchase.get('type') !== 'media_purchase_refund' || purchase.get('reason') !== 'music_review' || purchase.get('paymentIntent') !== intent || purchase.get('status') === 'refunded' ||
            purchase.get('refundId') && purchase.get('refundId') !== refund.id)
            return;
        const state = refund.status === 'succeeded' ? 'refunded' : refund.status === 'pending' ? 'pending' : 'review';
        const details = { refundId: refund.id, refundStatus: refund.status };
        if (order && account && state === 'refunded')
            await (0, mediaDirectFees_1.releaseDirectFees)(tx, order.id);
        if (order)
            tx.update(order, { musicRefundState: state, ...details });
        tx.update(ledger, { status: state === 'refunded' ? 'refunded' : state === 'pending' ? 'refund_pending' : 'refund_review', ...details });
    });
    return undefined;
}
// A recorded request can outlive Stripe's idempotency-key retention. Recover the
// specific refund from the intent before asking Stripe to issue it again.
async function refundDuplicate(ref, client) {
    var _a;
    const record = (await ref.get()).data();
    if (record.status !== 'duplicate_refund_pending')
        return;
    const stripe = client();
    let refund;
    const account = record.stripeAccount, scope = (0, mediaCheckoutScope_1.checkoutScope)(account);
    for await (const row of stripe.refunds.list({ payment_intent: record.paymentIntent, limit: 100 }, scope)) {
        if (((_a = row.metadata) === null || _a === void 0 ? void 0 : _a.mediaSessionId) === ref.id) {
            refund = row;
            break;
        }
        if (row.status !== 'failed' && row.status !== 'canceled') {
            // An unrelated partial or manual refund changes the refundable amount.
            await ref.update({ status: 'duplicate_review' });
            return;
        }
    }
    if (!refund) {
        refund = await stripe.refunds.create({ payment_intent: record.paymentIntent, reason: 'duplicate',
            ...(account && { refund_application_fee: true }), metadata: { mediaSessionId: ref.id } }, { ...scope, idempotencyKey: 'duplicate-media-' + ref.id });
    }
    const completedRefund = refund;
    await ref.firestore.runTransaction(async (tx) => {
        const stored = await tx.get(ref);
        if (stored.get('status') !== 'duplicate_refund_pending')
            return;
        if (account && record.directFeeOrder && completedRefund.status === 'succeeded')
            await (0, mediaDirectFees_1.releaseDirectFees)(tx, record.directFeeOrder);
        tx.update(ref, { refundId: completedRefund.id, refundStatus: completedRefund.status,
            status: completedRefund.status === 'succeeded' ? 'duplicate_refunded' :
                completedRefund.status === 'pending' ? 'duplicate_refund_pending' : 'duplicate_review',
            updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    });
    // Keep webhook delivery retries active while Stripe is processing.
    if (refund.status === 'pending')
        throw new Error('Refund pending');
}
//# sourceMappingURL=mediaDuplicatePayment.js.map