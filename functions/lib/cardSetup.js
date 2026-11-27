"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.startCardSetup = startCardSetup;
const v1_1 = require("firebase-functions/v1");
const crypto_1 = require("crypto");
async function startCardSetup(stripe, uid, customer, requestId, base) {
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(requestId)) {
        throw new v1_1.https.HttpsError('invalid-argument', 'Ungültige Auftrags-ID');
    }
    const origin = new URL(base).origin;
    const key = (0, crypto_1.createHash)('sha256').update(JSON.stringify([uid, customer, requestId])).digest('hex');
    const session = await stripe.checkout.sessions.create({
        mode: 'setup', currency: 'eur', customer, client_reference_id: uid,
        payment_method_types: ['card'],
        success_url: origin + '/#/payment-methods',
        cancel_url: origin + '/?card_setup=cancelled#/payment-methods',
    }, { idempotencyKey: 'card-setup-' + key });
    if (!session.url)
        throw new v1_1.https.HttpsError('unavailable', 'Checkout nicht verfügbar');
    return { url: session.url };
}
//# sourceMappingURL=cardSetup.js.map