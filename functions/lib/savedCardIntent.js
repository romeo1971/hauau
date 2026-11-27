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
exports.savedCardIntent = savedCardIntent;
const admin = __importStar(require("firebase-admin"));
const v1_1 = require("firebase-functions/v1");
const mediaPricing_1 = require("./mediaPricing");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
async function savedCardIntent(stripe, uid, customer, data) {
    const { amount, paymentMethodId: card, requestId } = data;
    const currency = String(data.currency || '').toLowerCase();
    if (!Number.isSafeInteger(amount) || amount <= 0 || !/^[a-z]{3}$/.test(currency)) {
        throw new v1_1.https.HttpsError('invalid-argument', 'Ungültiger Zahlungsbetrag');
    }
    const metadata = { ...data.metadata, userId: uid };
    if (!requestId && !card) {
        // Legacy clients may still create an unconfirmed intent without a saved card.
        return stripe.paymentIntents.create({ amount, currency, customer, metadata, automatic_payment_methods: { enabled: true } });
    }
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(requestId)) {
        throw new v1_1.https.HttpsError('invalid-argument', 'Für die Kartenbelastung ist eine Auftrags-ID erforderlich');
    }
    const db = admin.firestore(), key = (0, mediaPricing_1.mediaKey)([uid, requestId]);
    const order = db.collection('savedCardPaymentOrders').doc(key);
    const quote = (0, mediaPricing_1.mediaKey)([customer, currency, String(amount), card || '', JSON.stringify(Object.entries(metadata).sort())]);
    const reservation = await db.runTransaction(async (tx) => {
        const row = await tx.get(order);
        if (row.exists) {
            if (row.get('quote') !== quote)
                throw new v1_1.https.HttpsError('already-exists', 'Zahlungsauftrag hat andere Daten');
            return { started: row.get('started'), intent: row.get('intent') };
        }
        const started = Math.floor(Date.now() / 1000);
        tx.create(order, { quote, started });
        return { started, intent: undefined };
    });
    if (reservation.intent)
        return stripe.paymentIntents.retrieve(reservation.intent);
    let intent;
    if (Date.now() / 1000 - reservation.started >= 23 * 3600) {
        // Stripe can expire idempotency keys after 24h. Resolve an unknown result
        // through the provider without issuing another charge on this request.
        for await (const old of stripe.paymentIntents.list({ customer, created: { gte: reservation.started - 60, lte: reservation.started + 24 * 3600 }, limit: 100 })) {
            if (old.metadata.paymentOrder === key) {
                intent = old;
                break;
            }
        }
        if (!intent)
            throw new v1_1.https.HttpsError('failed-precondition', 'Abgelaufener Zahlungsauftrag');
    }
    else {
        if (card)
            await (0, stripeAccountOwner_1.requireCard)(stripe, { id: customer }, card);
        intent = await stripe.paymentIntents.create({ amount, currency, customer,
            payment_method: card || undefined, confirm: !!card, automatic_payment_methods: card ? undefined : { enabled: true },
            metadata: { ...metadata, paymentOrder: key } }, { idempotencyKey: 'saved-card-' + key });
    }
    await order.update({ intent: intent.id });
    return intent;
}
//# sourceMappingURL=savedCardIntent.js.map