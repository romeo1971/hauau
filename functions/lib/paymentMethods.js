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
exports.createPaymentIntentWithCard = exports.setDefaultPaymentMethod = exports.deletePaymentMethod = exports.getPaymentMethods = exports.createCardSetupCheckout = exports.createSetupIntent = void 0;
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const cardSetup_1 = require("./cardSetup");
const savedCardIntent_1 = require("./savedCardIntent");
const config_1 = require("./config");
const stripeEnvironment_1 = require("./stripeEnvironment");
const functions = __importStar(require("firebase-functions/v1"));
/**
 * Payment Methods Management
 * - Karten speichern (Setup Intent)
 * - Karten abrufen
 * - Karten löschen
 * - Standard-Karte setzen
 */
// Stripe initialisieren (conditional)
function getStripe() {
    const stripe = require('stripe')((0, stripeEnvironment_1.stripeKey)(), { apiVersion: '2025-09-30.clover' });
    return stripe;
}
// Kept for clients that already confirm a SetupIntent through an SDK.
exports.createSetupIntent = functions.https.onCall(async (data, context) => {
    if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Nicht angemeldet');
    }
    try {
        const stripe = getStripe();
        const userId = context.auth.uid;
        const customerId = (await (0, stripeAccountOwner_1.customerForUser)(stripe, userId, true)).id;
        const setupIntent = await stripe.setupIntents.create({
            customer: customerId,
            payment_method_types: ['card'],
        });
        return { clientSecret: setupIntent.client_secret, customerId };
    }
    catch (error) {
        if (error instanceof functions.https.HttpsError)
            throw error;
        throw new functions.https.HttpsError('internal', 'Karteneinrichtung fehlgeschlagen');
    }
});
exports.createCardSetupCheckout = functions.https.onCall(async (data, context) => {
    if (!context.auth)
        throw new functions.https.HttpsError('unauthenticated', 'Nicht angemeldet');
    if ((data === null || data === void 0 ? void 0 : data.expectedUserId) !== undefined && data.expectedUserId !== context.auth.uid)
        throw new functions.https.HttpsError('aborted', 'Anmeldung hat sich geändert.');
    const stripe = getStripe();
    const customer = await (0, stripeAccountOwner_1.customerForUser)(stripe, context.auth.uid, true);
    const base = process.env.APP_URL || `https://${(0, config_1.activeProjectId)()}.web.app`;
    return (0, cardSetup_1.startCardSetup)(stripe, context.auth.uid, customer.id, data === null || data === void 0 ? void 0 : data.requestId, base);
});
/**
 * Gespeicherte Zahlungsmethoden abrufen
 */
exports.getPaymentMethods = functions.https.onCall(async (_data, context) => {
    var _a;
    if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Nicht angemeldet');
    }
    try {
        const stripe = getStripe();
        const userId = context.auth.uid;
        const customer = await (0, stripeAccountOwner_1.customerForUser)(stripe, userId);
        if (!customer)
            return { paymentMethods: [] };
        const paymentMethods = [];
        for await (const pm of stripe.paymentMethods.list({ customer: customer.id, type: 'card', limit: 100 })) {
            if (!pm.card)
                continue;
            paymentMethods.push({
                id: pm.id,
                brand: pm.card.brand,
                last4: pm.card.last4,
                expMonth: pm.card.exp_month,
                expYear: pm.card.exp_year,
                isDefault: pm.id === ((_a = customer.invoice_settings) === null || _a === void 0 ? void 0 : _a.default_payment_method),
            });
        }
        return { paymentMethods };
    }
    catch (error) {
        if (error instanceof functions.https.HttpsError)
            throw error;
        throw new functions.https.HttpsError('internal', 'Karten konnten nicht geladen werden');
    }
});
/**
 * Zahlungsmethode löschen
 */
exports.deletePaymentMethod = functions.https.onCall(async (data, context) => {
    if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Nicht angemeldet');
    }
    if ((data === null || data === void 0 ? void 0 : data.expectedUserId) !== context.auth.uid) {
        throw new functions.https.HttpsError('failed-precondition', 'Account changed');
    }
    const { paymentMethodId } = data || {};
    if (!paymentMethodId) {
        throw new functions.https.HttpsError('invalid-argument', 'paymentMethodId fehlt');
    }
    try {
        const stripe = getStripe();
        await (0, stripeAccountOwner_1.requireCard)(stripe, await (0, stripeAccountOwner_1.customerForUser)(stripe, context.auth.uid), paymentMethodId);
        await stripe.paymentMethods.detach(paymentMethodId);
        return { success: true };
    }
    catch (error) {
        if (error instanceof functions.https.HttpsError)
            throw error;
        throw new functions.https.HttpsError('internal', 'Karte konnte nicht entfernt werden');
    }
});
/**
 * Standard-Zahlungsmethode setzen
 */
exports.setDefaultPaymentMethod = functions.https.onCall(async (data, context) => {
    if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Nicht angemeldet');
    }
    if ((data === null || data === void 0 ? void 0 : data.expectedUserId) !== context.auth.uid) {
        throw new functions.https.HttpsError('failed-precondition', 'Account changed');
    }
    const { paymentMethodId } = data || {};
    if (!paymentMethodId) {
        throw new functions.https.HttpsError('invalid-argument', 'paymentMethodId fehlt');
    }
    try {
        const stripe = getStripe();
        const userId = context.auth.uid;
        const customer = await (0, stripeAccountOwner_1.customerForUser)(stripe, userId);
        await (0, stripeAccountOwner_1.requireCard)(stripe, customer, paymentMethodId);
        const customerId = customer.id;
        await stripe.customers.update(customerId, { invoice_settings: { default_payment_method: paymentMethodId } });
        return { success: true };
    }
    catch (error) {
        if (error instanceof functions.https.HttpsError)
            throw error;
        throw new functions.https.HttpsError('internal', 'Standardkarte konnte nicht gesetzt werden');
    }
});
/**
 * Payment Intent mit gespeicherter Karte erstellen
 */
exports.createPaymentIntentWithCard = functions.https.onCall(async (data, context) => {
    if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Nicht angemeldet');
    }
    try {
        const stripe = getStripe();
        const userId = context.auth.uid;
        const customer = await (0, stripeAccountOwner_1.customerForUser)(stripe, userId);
        if (!customer)
            throw new functions.https.HttpsError('failed-precondition', 'Kein Stripe Customer');
        const paymentIntent = await (0, savedCardIntent_1.savedCardIntent)(stripe, userId, customer.id, data || {});
        return {
            clientSecret: paymentIntent.client_secret,
            status: paymentIntent.status,
            paymentIntentId: paymentIntent.id,
        };
    }
    catch (error) {
        if (error instanceof functions.https.HttpsError)
            throw error;
        throw new functions.https.HttpsError('internal', 'Zahlungsauftrag konnte nicht verarbeitet werden');
    }
});
//# sourceMappingURL=paymentMethods.js.map