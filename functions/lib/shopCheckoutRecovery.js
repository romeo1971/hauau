"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.recoverShopCheckout = recoverShopCheckout;
const https_1 = require("firebase-functions/v2/https");
async function recoverShopCheckout(stripe, order, params, key, allowCreate = true, matches) {
    var _a, _b, _c;
    const sessions = stripe.checkout.sessions, started = order.get('started');
    if (order.get('sessionId'))
        return sessions.retrieve(order.get('sessionId'));
    const expires = (_a = params.expires_at) !== null && _a !== void 0 ? _a : started + 24 * 3600;
    if (allowCreate && Date.now() / 1000 < expires - 1860) {
        return sessions.create({ ...params, expires_at: expires }, { idempotencyKey: key });
    }
    // Recover even a paid session after the creating process lost Stripe's response.
    for await (const candidate of sessions.list({ ...(params.customer && { customer: params.customer }),
        created: { gte: started - 5, lte: expires }, limit: 100 })) {
        if (((_b = candidate.metadata) === null || _b === void 0 ? void 0 : _b.orderId) === order.id && candidate.client_reference_id === order.get('uid') &&
            (((_c = params.metadata) === null || _c === void 0 ? void 0 : _c.attempt) == null || candidate.metadata.attempt === params.metadata.attempt) &&
            (!matches || await matches(candidate)))
            return candidate;
    }
    if (Date.now() / 1000 < expires)
        throw new https_1.HttpsError('unavailable', 'Verifying checkout expiration');
    return null;
}
//# sourceMappingURL=shopCheckoutRecovery.js.map