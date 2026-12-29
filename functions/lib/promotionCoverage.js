"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.promotionCoverage = promotionCoverage;
const idOf = (value) => typeof value === 'string' ? value : value === null || value === void 0 ? void 0 : value.id;
// A stale webhook is a request to read the current charge, never a command to
// reverse a previous correction. Pending refunds do not prove a full refund.
async function promotionCoverage(stripe, event, chargeId, intent, total, priorDispute) {
    var _a;
    const charge = await stripe.charges.retrieve(chargeId);
    if (charge.id !== chargeId || idOf(charge.payment_intent) !== intent || !charge.paid || !charge.captured ||
        charge.currency !== 'eur' || charge.amount !== total || charge.livemode !== event.livemode)
        throw Error('Promotion charge mismatch');
    const source = event.data.object;
    let refunded = 0, pending = false, lost = false, disputed = false;
    let seenRefund = source.object !== 'refund', seenDispute = source.object !== 'dispute';
    const refunds = {}, disputes = {};
    for await (const row of stripe.refunds.list({ charge: chargeId, limit: 100 })) {
        if (idOf(row.charge) !== chargeId || idOf(row.payment_intent) !== intent || row.currency !== charge.currency)
            throw Error('Promotion refund mismatch');
        if (source.object === 'refund' && row.id === source.id)
            seenRefund = true;
        if (refunds[row.id])
            continue;
        refunds[row.id] = (_a = row.status) !== null && _a !== void 0 ? _a : 'pending';
        if (row.status === 'succeeded')
            refunded += row.amount;
        else if (row.status !== 'failed' && row.status !== 'canceled')
            pending = true;
    }
    if (charge.disputed || priorDispute || source.object === 'dispute') {
        for await (const row of stripe.disputes.list({ charge: chargeId, limit: 100 })) {
            if (idOf(row.charge) !== chargeId || idOf(row.payment_intent) !== intent)
                throw Error('Promotion dispute mismatch');
            if (source.object === 'dispute' && row.id === source.id)
                seenDispute = true;
            disputes[row.id] = row.status;
            if (row.status === 'lost')
                lost = true;
            else if (!['won', 'warning_closed', 'prevented'].includes(row.status))
                disputed = true;
        }
        if ((charge.disputed || priorDispute) && !Object.keys(disputes).length)
            seenDispute = false;
    }
    if (!seenRefund || !seenDispute || refunded > total || !pending && (charge.refunded && refunded !== total ||
        charge.amount_refunded !== refunded))
        throw Error('Promotion adjustment awaiting Stripe confirmation');
    const reason = refunded === total ? 'full_refund' : lost ? 'dispute_lost' : disputed ? 'dispute_open' :
        refunded ? 'partial_refund' : pending ? 'refund_pending' : 'covered';
    return { reason, refunded, refunds, disputes, chargeId, paidAt: charge.created * 1000, eventId: event.id };
}
//# sourceMappingURL=promotionCoverage.js.map