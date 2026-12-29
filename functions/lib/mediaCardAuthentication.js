"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.mediaCardOptions = void 0;
exports.declinedMediaReason = declinedMediaReason;
exports.authenticateMediaCheckout = authenticateMediaCheckout;
const mediaCheckoutScope_1 = require("./mediaCheckoutScope");
exports.mediaCardOptions = {
    payment_method_types: ['card'],
    adaptive_pricing: { enabled: false },
    wallet_options: { link: { display: 'never' } },
    payment_method_options: { card: { request_three_d_secure: 'challenge' } },
    payment_intent_data: { capture_method: 'manual' },
};
function declinedMediaReason(reason) {
    return reason === 'card_authorization_declined' || reason === 'seller_tax_review' ? { reason } : {};
}
/** Checkout can authorize even when the issuer declines to show a challenge.
 * Inspect the issuing bank's result before capturing or granting any files. */
async function authenticateMediaCheckout(stripe, session, expected, beforeCapture) {
    var _a, _b, _c, _d, _e, _f;
    if (((_a = session.metadata) === null || _a === void 0 ? void 0 : _a.orderKey) !== expected.orderKey || session.amount_total !== expected.amount ||
        session.currency !== expected.currency || session.mode !== 'payment')
        throw Error('Card checkout differs from the reserved order');
    if (session.status === 'expired')
        return 'declined';
    if (session.status !== 'complete')
        return 'pending';
    const intentId = typeof session.payment_intent === 'string' ? session.payment_intent : (_b = session.payment_intent) === null || _b === void 0 ? void 0 : _b.id;
    if (!intentId)
        throw Error('Missing card authorization');
    const scope = (0, mediaCheckoutScope_1.checkoutScope)(expected.account);
    const intent = await stripe.paymentIntents.retrieve(intentId, { expand: ['latest_charge'] }, scope);
    if (intent.id !== intentId || intent.amount !== expected.amount || intent.currency !== expected.currency ||
        intent.capture_method !== 'manual')
        throw Error('Unexpected card authorization');
    if (intent.status === 'canceled')
        return 'declined';
    if (intent.status !== 'requires_capture' && intent.status !== 'succeeded')
        return 'pending';
    const charge = intent.latest_charge;
    if (!charge || typeof charge === 'string' || (typeof charge.payment_intent === 'string' ? charge.payment_intent : (_c = charge.payment_intent) === null || _c === void 0 ? void 0 : _c.id) !== intent.id ||
        charge.amount !== expected.amount || charge.currency !== expected.currency)
        throw Error('Missing matching card charge');
    const details = charge.payment_method_details;
    let verified = (details === null || details === void 0 ? void 0 : details.type) === 'card' && ((_e = (_d = details.card) === null || _d === void 0 ? void 0 : _d.three_d_secure) === null || _e === void 0 ? void 0 : _e.result) === 'authenticated' &&
        details.card.three_d_secure.authentication_flow === 'challenge';
    if (verified && beforeCapture) {
        try {
            await beforeCapture(charge.created * 1000, intent.status === 'requires_capture');
        }
        catch (error) {
            if (((_f = error.details) === null || _f === void 0 ? void 0 : _f.reason) !== 'music_review')
                throw error;
            verified = false;
        }
    }
    if (!verified) {
        if (intent.status === 'requires_capture') {
            await stripe.paymentIntents.cancel(intent.id, {}, { ...scope, idempotencyKey: 'media-decline-' + intent.id });
        }
        else if (charge.refunded || charge.amount_refunded > 0) {
            let refunded = 0;
            for await (const refund of stripe.refunds.list({ charge: charge.id, limit: 100 }, scope)) {
                if (refund.status === 'succeeded')
                    refunded += refund.amount;
            }
            if (refunded !== expected.amount)
                throw Error('Awaiting full refund of unverified charge');
        }
        else {
            // Handles an out-of-band capture by a dashboard operator.
            const refund = await stripe.refunds.create({ charge: charge.id, ...(expected.account && charge.application_fee && { refund_application_fee: true }) }, { ...scope, idempotencyKey: 'media-unverified-' + charge.id });
            if (refund.status !== 'succeeded')
                throw Error('Awaiting refund of unverified charge');
        }
        return 'declined';
    }
    if (intent.status === 'succeeded')
        return intent.amount_received === expected.amount && charge.captured ? 'paid' : 'pending';
    if (intent.amount_capturable !== expected.amount)
        throw Error('Unexpected capturable amount');
    const captured = await stripe.paymentIntents.capture(intent.id, { amount_to_capture: expected.amount }, { ...scope, idempotencyKey: 'media-capture-' + intent.id });
    return captured.status === 'succeeded' && captured.amount_received === expected.amount ? 'paid' : 'pending';
}
//# sourceMappingURL=mediaCardAuthentication.js.map