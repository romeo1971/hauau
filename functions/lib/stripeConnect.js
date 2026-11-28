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
exports.createSellerDashboardLink = exports.requestSellerDisconnect = exports.disconnectSellerAccount = exports.refreshSellerStatus = exports.processCreditsPayment = exports.stripeConnectWebhook = exports.createConnectedAccount = void 0;
const functions = __importStar(require("firebase-functions/v1"));
const admin = __importStar(require("firebase-admin"));
const creditPayout_1 = require("./creditPayout");
const sellerOnboarding_1 = require("./sellerOnboarding");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const stripeEnvironment_1 = require("./stripeEnvironment");
// Stripe nur initialisieren wenn Secret Key vorhanden
const getStripe = () => {
    const Stripe = require('stripe');
    return new Stripe((0, stripeEnvironment_1.stripeKey)());
};
/**
 * Erstellt Stripe Connected Account für Verkäufer (Seller Onboarding)
 */
exports.createConnectedAccount = functions
    .region('us-central1')
    .https.onCall(async (data, context) => {
    if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Nutzer muss angemeldet sein');
    }
    return (0, sellerOnboarding_1.startSellerOnboarding)(getStripe(), context.auth.uid, data !== null && data !== void 0 ? data : {}, context.rawRequest.get('origin'));
});
exports.stripeConnectWebhook = functions
    .runWith({ secrets: ['HAUAU_STRIPE_CONNECT_SIGNING_SECRET'] })
    .region('us-central1')
    .https.onRequest(async (req, res) => {
    const sig = req.headers['stripe-signature'];
    // Eigener Secret für CONNECT‑Webhook, damit Checkout und Connect getrennte Secrets nutzen können
    const webhookSecret = (0, stripeEnvironment_1.signingSecret)(process.env.HAUAU_STRIPE_CONNECT_SIGNING_SECRET, () => { var _a; return process.env.STRIPE_CONNECT_WEBHOOK_SECRET || ((_a = functions.config().stripe) === null || _a === void 0 ? void 0 : _a.connect_webhook_secret); });
    if (!webhookSecret) {
        res.status(500).send('Webhook Secret nicht konfiguriert');
        return;
    }
    const stripe = getStripe();
    let event;
    try {
        // @ts-ignore rawBody bei v1 vorhanden, in Emulator aufsetzen
        event = stripe.webhooks.constructEvent(req.rawBody || req.raw || req.body, sig, webhookSecret);
    }
    catch (err) {
        res.status(400).send('Invalid webhook signature');
        return;
    }
    try {
        if (!(0, stripeEnvironment_1.stripeModeMatches)(event.livemode)) {
            res.json({ received: true });
            return;
        }
        const t = String(event.type || '');
        if (t === 'account.updated' ||
            t.startsWith('v2.core.account.updated') ||
            t.startsWith('v2.core.account[') // includes requirements/configuration.* updates
        ) {
            const accountId = event.account || event.data.object.id;
            if (typeof accountId === 'string' && accountId.startsWith('acct_'))
                await handleAccountUpdated(await stripe.accounts.retrieve(accountId));
        }
        else if (t === 'account.application.deauthorized' || t === 'v2.core.account.closed') {
            await handleAccountDeauthorized(event.account || event.data.object.id);
        }
        else {
            // ignore other v2 events like account_person.*
        }
        res.json({ received: true });
    }
    catch (error) {
        if (error instanceof functions.https.HttpsError)
            throw error;
        res.status(500).send('Webhook Processing Error');
    }
});
/**
 * Account Updated - KYC Status, Payouts etc.
 */
async function handleAccountUpdated(account) {
    var _a, _b;
    const accountId = account.id;
    console.log(`Account Updated: ${accountId}`);
    const userId = (_a = account.metadata) === null || _a === void 0 ? void 0 : _a.userId;
    if (typeof userId !== 'string' || !userId || userId.includes('/'))
        return;
    const ref = admin.firestore().collection('users').doc(userId);
    // Status ermitteln
    let status = 'pending';
    if (account.details_submitted && account.charges_enabled && account.payouts_enabled) {
        status = 'active';
    }
    else if ((_b = account.requirements) === null || _b === void 0 ? void 0 : _b.disabled_reason) {
        status = 'restricted';
    }
    // Firestore aktualisieren
    await admin.firestore().runTransaction(async (tx) => {
        const profile = await tx.get(ref);
        if (profile.get('stripeConnectAccountId') !== accountId || profile.get('sellerDisconnecting') === true)
            return;
        tx.update(ref, { stripeConnectStatus: status, payoutsEnabled: account.payouts_enabled === true,
            updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    });
    console.log(`User ${userId} Account Status aktualisiert: ${status}`);
}
/**
 * Account Deauthorized - User hat Zugriff widerrufen
 */
async function handleAccountDeauthorized(accountId) {
    if (typeof accountId !== 'string' || !accountId.startsWith('acct_'))
        return;
    const db = admin.firestore();
    const matches = await db.collection('users').where('stripeConnectAccountId', '==', accountId).get();
    for (const entry of matches.docs) {
        await db.runTransaction(async (tx) => {
            const profile = await tx.get(entry.ref);
            if (profile.get('stripeConnectAccountId') !== accountId)
                return;
            tx.update(entry.ref, { isSeller: false, stripeConnectAccountId: null, stripeConnectStatus: 'disabled',
                sellerDisconnecting: admin.firestore.FieldValue.delete(), payoutsEnabled: false, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
        });
    }
}
exports.processCreditsPayment = functions
    .region('us-central1')
    .https.onCall(async (data, context) => {
    var _a;
    if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Nicht angemeldet');
    }
    const percent = Number(process.env.SALES_FEE_PERCENT || ((_a = functions.config().platform) === null || _a === void 0 ? void 0 : _a.sales_fee_percent) || '20');
    return (0, creditPayout_1.payConfirmedCredits)(context.auth.uid, data || {}, percent, getStripe());
});
/**
 * Manuelle Status-Aktualisierung: liest den aktuellen Connect-Status von Stripe
 * und schreibt ihn in users/{uid}. Für UI-„Status prüfen“-Button gedacht.
 */
exports.refreshSellerStatus = functions
    .region('us-central1')
    .https.onCall(async (_data, context) => {
    var _a;
    if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Nutzer muss angemeldet sein');
    }
    const userId = context.auth.uid;
    try {
        const stripe = getStripe();
        const userDoc = await admin.firestore().collection('users').doc(userId).get();
        if (!userDoc.exists) {
            throw new functions.https.HttpsError('not-found', 'User nicht gefunden');
        }
        const d = userDoc.data();
        const accId = d.stripeConnectAccountId;
        if (!accId) {
            throw new functions.https.HttpsError('failed-precondition', 'Kein verbundenes Verkäufer-Konto vorhanden');
        }
        const account = await (0, stripeAccountOwner_1.ownedStripeAccount)(stripe, accId, userId);
        let status = 'pending';
        if (account.details_submitted && account.charges_enabled && account.payouts_enabled) {
            status = 'active';
        }
        else if ((_a = account === null || account === void 0 ? void 0 : account.requirements) === null || _a === void 0 ? void 0 : _a.disabled_reason) {
            status = 'restricted';
        }
        await handleAccountUpdated(account);
        return { status, payoutsEnabled: account.payouts_enabled || false };
    }
    catch (error) {
        if (error instanceof functions.https.HttpsError)
            throw error;
        console.error('refreshSellerStatus error:', error);
        throw new functions.https.HttpsError('internal', (error === null || error === void 0 ? void 0 : error.message) || 'Unbekannter Fehler');
    }
});
/**
 * Verkäufer‑Konto trennen: löscht (Test) bzw. deaktiviert das verbundene Express‑Konto
 * und setzt die Felder im User‑Dokument zurück.
 */
exports.disconnectSellerAccount = functions
    .region('us-central1')
    .https.onCall(async (_data, context) => {
    var _a;
    if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Nutzer muss angemeldet sein');
    }
    const userId = context.auth.uid;
    try {
        const stripe = getStripe();
        const ref = admin.firestore().collection('users').doc(userId);
        const accId = await ref.firestore.runTransaction(async (tx) => {
            const snap = await tx.get(ref);
            if (!snap.exists)
                throw new functions.https.HttpsError('not-found', 'User nicht gefunden');
            const id = snap.get('stripeConnectAccountId');
            if (!id)
                return null;
            if (snap.get('pendingWithdrawal'))
                throw new functions.https.HttpsError('failed-precondition', 'Bitte die laufende Auszahlung zuerst abschließen.');
            tx.update(ref, { sellerDisconnecting: true });
            return id;
        });
        if (!accId)
            return { ok: true };
        try {
            const account = await stripe.accounts.retrieve(accId);
            if (!account.deleted) {
                if (((_a = account.metadata) === null || _a === void 0 ? void 0 : _a.userId) !== userId)
                    throw new functions.https.HttpsError('permission-denied', 'Kontozuordnung konnte nicht bestätigt werden.');
                await stripe.accounts.del(accId);
            }
        }
        catch (error) {
            const code = error.code;
            if (code !== 'resource_missing') {
                if (error.type === 'StripeInvalidRequestError' || error instanceof functions.https.HttpsError)
                    await ref.firestore.runTransaction(async (tx) => {
                        if ((await tx.get(ref)).get('stripeConnectAccountId') === accId)
                            tx.update(ref, { sellerDisconnecting: admin.firestore.FieldValue.delete() });
                    });
                throw error;
            }
        }
        await ref.firestore.runTransaction(async (tx) => {
            if ((await tx.get(ref)).get('stripeConnectAccountId') !== accId)
                return;
            tx.update(ref, { isSeller: false, stripeConnectAccountId: admin.firestore.FieldValue.delete(),
                sellerDisconnecting: admin.firestore.FieldValue.delete(), stripeConnectStatus: 'disabled', payoutsEnabled: false,
                updatedAt: admin.firestore.FieldValue.serverTimestamp() });
        });
        return { ok: true };
    }
    catch (error) {
        if (error instanceof functions.https.HttpsError)
            throw error;
        console.error('disconnectSellerAccount error:', error);
        throw new functions.https.HttpsError('internal', (error === null || error === void 0 ? void 0 : error.message) || 'Unbekannter Fehler');
    }
});
/**
 * Nur Anfrage: Verkäufer‑Konto‑Auflösung beantragen (wird von Admin/Plattform ausgeführt).
 */
exports.requestSellerDisconnect = functions
    .region('us-central1')
    .https.onCall(async (_data, context) => {
    var _a;
    if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Nutzer muss angemeldet sein');
    }
    const userId = context.auth.uid;
    try {
        const stripe = getStripe();
        const userRef = admin.firestore().collection('users').doc(userId);
        const snap = await userRef.get();
        const accId = (_a = snap.data()) === null || _a === void 0 ? void 0 : _a.stripeConnectAccountId;
        const ts = Date.now().toString();
        if (accId) {
            await (0, stripeAccountOwner_1.ownedStripeAccount)(stripe, accId, userId);
            try {
                await stripe.accounts.update(accId, {
                    metadata: {
                        disconnect_requested: 'true',
                        disconnect_requested_at: ts,
                    },
                });
            }
            catch (e) {
                console.warn('metadata update failed', e);
            }
        }
        await admin.firestore().collection('users').doc(userId).set({
            sellerDisconnectRequested: true,
            sellerDisconnectRequestedAt: admin.firestore.FieldValue.serverTimestamp(),
        }, { merge: true });
        return { ok: true };
    }
    catch (e) {
        if (e instanceof functions.https.HttpsError)
            throw e;
        console.error('requestSellerDisconnect error:', e);
        throw new functions.https.HttpsError('internal', (e === null || e === void 0 ? void 0 : e.message) || 'Unbekannter Fehler');
    }
});
exports.createSellerDashboardLink = functions
    .region('us-central1')
    .https.onCall(async (_data, context) => {
    if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Nutzer muss angemeldet sein');
    }
    const userId = context.auth.uid;
    try {
        const stripe = getStripe();
        const userDoc = await admin.firestore().collection('users').doc(userId).get();
        if (!userDoc.exists) {
            throw new functions.https.HttpsError('not-found', 'User nicht gefunden');
        }
        const userData = userDoc.data();
        if (!userData.stripeConnectAccountId) {
            throw new functions.https.HttpsError('failed-precondition', 'Kein Connected Account vorhanden');
        }
        await (0, stripeAccountOwner_1.ownedStripeAccount)(stripe, userData.stripeConnectAccountId, userId);
        const loginLink = await stripe.accounts.createLoginLink(userData.stripeConnectAccountId);
        return { url: loginLink.url };
    }
    catch (error) {
        if (error instanceof functions.https.HttpsError)
            throw error;
        console.error('Fehler beim Erstellen des Dashboard Links:', error);
        throw new functions.https.HttpsError('internal', error.message);
    }
});
//# sourceMappingURL=stripeConnect.js.map