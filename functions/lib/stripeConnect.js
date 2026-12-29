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
exports.createSellerDashboardLink = exports.requestSellerDisconnect = exports.disconnectSellerAccount = exports.reconcileSellerDisconnects = exports.refreshSellerStatus = exports.processCreditsPayment = exports.stripeConnectWebhook = exports.createConnectedAccount = void 0;
exports.handleConnectedPayment = handleConnectedPayment;
const functions = __importStar(require("firebase-functions/v1"));
const admin = __importStar(require("firebase-admin"));
const creditPayout_1 = require("./creditPayout");
const sellerOnboarding_1 = require("./sellerOnboarding");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const directChargeAccount_1 = require("./directChargeAccount");
const stripeEnvironment_1 = require("./stripeEnvironment");
const campaignCart_1 = require("./campaignCart");
const mediaCheckout_1 = require("./mediaCheckout");
const mediaSettlementAdjustments_1 = require("./mediaSettlementAdjustments");
const mediaCheckoutReservation_1 = require("./mediaCheckoutReservation");
async function handleConnectedPayment(event, stripe) {
    var _a;
    const account = event.account;
    if (!account || !/^acct_[a-zA-Z0-9_]+$/.test(account))
        return;
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.expired' ||
        event.type === 'checkout.session.async_payment_succeeded') {
        const session = event.data.object;
        if (!(await (0, stripeEnvironment_1.ownsStripeSession)(session, stripe, account)))
            return;
        if (((_a = session.metadata) === null || _a === void 0 ? void 0 : _a.type) === 'campaign_cart') {
            await (0, campaignCart_1.settleCampaignCart)(session, stripe, true, account);
        }
        else if (event.type === 'checkout.session.expired') {
            await (0, mediaCheckout_1.expireMediaCheckout)(session, account);
        }
        else {
            await (0, mediaCheckout_1.handleMediaPurchaseWebhook)(session, admin, () => stripe, account);
        }
        return;
    }
    await (0, mediaSettlementAdjustments_1.reconcileSaleEvent)(event, stripe);
}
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
            if (typeof accountId === 'string' && accountId.startsWith('acct_')) {
                const before = await (0, stripeAccountOwner_1.sellerAccountBinding)(accountId).get();
                await handleAccountUpdated(await stripe.accounts.retrieve(accountId), before.readTime);
            }
        }
        else if (t === 'account.application.deauthorized' || t === 'v2.core.account.closed') {
            await handleAccountDeauthorized(event.account || event.data.object.id);
        }
        else {
            await handleConnectedPayment(event, stripe);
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
async function handleAccountUpdated(account, checkedAt, verifiedUserId) {
    const accountId = account.id;
    const userId = verifiedUserId !== null && verifiedUserId !== void 0 ? verifiedUserId : await (0, stripeAccountOwner_1.sellerUidForStripeAccount)(account);
    if (typeof userId !== 'string' || !userId || userId.includes('/'))
        return;
    const ref = admin.firestore().collection('users').doc(userId);
    const status = (0, directChargeAccount_1.sellerAccountStatus)(account);
    // Firestore aktualisieren
    await admin.firestore().runTransaction(async (tx) => {
        const profile = await tx.get(ref);
        if (profile.get('stripeConnectAccountId') !== accountId || profile.get('sellerDisconnecting') === true)
            return;
        const last = profile.get('sellerStatusCheckedAt');
        if (last && (last.seconds > checkedAt.seconds || last.seconds === checkedAt.seconds && last.nanoseconds >= checkedAt.nanoseconds))
            return;
        tx.update(ref, { sellerStatusCheckedAt: checkedAt, stripeConnectStatus: status, payoutsEnabled: account.payouts_enabled === true,
            stripeDirectChargeAccountId: (0, directChargeAccount_1.isDirectChargeAccount)(account) ? accountId : admin.firestore.FieldValue.delete(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    });
}
/**
 * Account Deauthorized - User hat Zugriff widerrufen
 */
async function handleAccountDeauthorized(accountId) {
    if (typeof accountId !== 'string' || !accountId.startsWith('acct_'))
        return;
    const db = admin.firestore();
    const binding = (0, stripeAccountOwner_1.sellerAccountBinding)(accountId);
    await db.runTransaction(async (tx) => {
        if ((await tx.get(binding)).exists)
            tx.update(binding, { status: 'disconnected', disconnectedAt: admin.firestore.FieldValue.serverTimestamp() });
    });
    const matches = await db.collection('users').where('stripeConnectAccountId', '==', accountId).get();
    for (const entry of matches.docs) {
        await db.runTransaction(async (tx) => {
            const profile = await tx.get(entry.ref);
            if (profile.get('stripeConnectAccountId') !== accountId)
                return;
            if (matches.size === 1 && !(await tx.get(binding)).exists) {
                tx.create(binding, { uid: entry.id, status: 'disconnected', disconnectedAt: admin.firestore.FieldValue.serverTimestamp() });
            }
            tx.delete(entry.ref.collection('sellerOnboarding').doc('disconnect'));
            tx.update(entry.ref, { isSeller: false, stripeConnectAccountId: null, stripeConnectStatus: 'disabled',
                sellerDisconnectRequested: admin.firestore.FieldValue.delete(),
                sellerDisconnectRequestedAt: admin.firestore.FieldValue.delete(),
                sellerDisconnectRequestedAccountId: admin.firestore.FieldValue.delete(),
                stripeDirectChargeAccountId: admin.firestore.FieldValue.delete(),
                sellerDisconnecting: admin.firestore.FieldValue.delete(), payoutsEnabled: false, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
        });
    }
    // Wake held proceeds for review now. Keep the actual payout deadline.
    // The transfer worker reads the disconnected binding before any dispatch.
    if ((await binding.get()).get('status') !== 'disconnected')
        return;
    const now = Date.now();
    const waiting = db.collection('mediaSellerTransfers').where('destination', '==', accountId)
        .where('nextAttemptAt', '>', now).orderBy('nextAttemptAt').limit(100);
    let page = await waiting.get();
    while (!page.empty) {
        const batch = db.batch();
        let changes = 0;
        for (const job of page.docs) {
            if (job.get('targetNet') <= job.get('transferredCents') || job.get('manualReview'))
                continue;
            batch.update(job.ref, { nextAttemptAt: now }, { lastUpdateTime: job.updateTime });
            changes++;
        }
        if (changes)
            await batch.commit();
        if (page.size < 100)
            break;
        page = await waiting.startAfter(page.docs[page.size - 1]).get();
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
        if (((_data === null || _data === void 0 ? void 0 : _data.expectedUserId) !== undefined && _data.expectedUserId !== userId) ||
            ((_data === null || _data === void 0 ? void 0 : _data.expectedAccountId) !== undefined && _data.expectedAccountId !== accId))
            throw new functions.https.HttpsError('aborted', 'Account changed');
        if (!accId) {
            throw new functions.https.HttpsError('failed-precondition', 'Kein verbundenes Verkäufer-Konto vorhanden');
        }
        if (d.sellerDisconnecting)
            await reconcileDisconnect(userDoc, stripe);
        const account = await (0, stripeAccountOwner_1.ownedStripeAccount)(stripe, accId, userId);
        await handleAccountUpdated(account, userDoc.readTime, userId);
        return { status: (0, directChargeAccount_1.sellerAccountStatus)(account), payoutsEnabled: account.payouts_enabled };
    }
    catch (error) {
        if (error instanceof functions.https.HttpsError)
            throw error;
        console.error('Seller status refresh failed');
        throw new functions.https.HttpsError('internal', 'Status unavailable.');
    }
});
/**
 * A preview uses a separate field so older servers also reject it as a write.
 * Check the actual account mode again before applying the confirmed action.
 */
async function reconcileDisconnect(profile, stripe) {
    const accountId = profile.get('stripeConnectAccountId');
    if (!accountId || !profile.get('sellerDisconnecting'))
        return;
    const lock = profile.ref.collection('sellerOnboarding').doc('disconnect'), prior = await lock.get();
    if (prior.get('accountId') !== accountId || prior.get('until') > Date.now())
        return;
    // Never replay a destructive action. A failed provider read is inconclusive.
    const account = await stripe.accounts.retrieve(accountId);
    if (account.deleted) {
        await handleAccountDeauthorized(accountId);
        return;
    }
    if (!await (0, stripeAccountOwner_1.stripeAccountBelongsTo)(account, profile.id))
        return;
    await profile.ref.firestore.runTransaction(async (tx) => {
        var _a;
        const [current, active] = await tx.getAll(profile.ref, lock);
        if (current.get('stripeConnectAccountId') !== accountId || !current.get('sellerDisconnecting') ||
            !((_a = active.updateTime) === null || _a === void 0 ? void 0 : _a.isEqual(prior.updateTime)) || await (0, stripeAccountOwner_1.accountDeletionPending)(tx, profile.id))
            return;
        tx.delete(lock);
        tx.update(profile.ref, { sellerDisconnecting: admin.firestore.FieldValue.delete() });
    });
    await handleAccountUpdated(account, prior.readTime, profile.id);
}
exports.reconcileSellerDisconnects = functions.pubsub.schedule('every 5 minutes').onRun(async () => {
    const db = admin.firestore(), cursor = db.doc('paymentMaintenance/disconnects'), last = await cursor.get();
    let query = db.collection('users').where('sellerDisconnecting', '==', true).orderBy(admin.firestore.FieldPath.documentId()).limit(25);
    if (last.exists)
        query = query.startAfter(last.get('uid'));
    const page = await query.get();
    for (const row of page.docs) {
        try {
            await reconcileDisconnect(row, getStripe());
        }
        catch (_a) {
            console.warn('Seller disconnect still awaiting provider confirmation');
        }
    }
    if (page.size === 25)
        await cursor.set({ uid: page.docs[24].id });
    else if (last.exists)
        await cursor.delete();
});
function openSellerOrders(account) {
    const db = admin.firestore();
    return [
        db.collection('mediaDirectFeeReservations').where('account', '==', account).where('state', '==', 'reserved'),
        db.collection('campaignMediaOrders').where('sellerDestinations', 'array-contains', account).where('state', '==', 'open'),
        db.collection('ghostCashOrders').where('destination', '==', account).where('state', '==', 'pending'),
        db.collection('mediaSellerTransfers').where('destination', '==', account).where('nextAttemptAt', '>=', 0),
        db.collection('mediaSellerTransfers').where('destination', '==', account).where('manualReview', '==', true),
    ];
}
async function clearExpiredReservations(profile, expected, stripe) {
    const owner = await profile.get();
    if (owner.get('stripeConnectAccountId') !== expected || owner.get('sellerDisconnecting'))
        return;
    const [direct, carts] = openSellerOrders(expected);
    const [fees, baskets] = await Promise.all([direct.limit(5).get(), carts.limit(5).get()]);
    const refs = fees.docs.flatMap(row => ['mediaCheckoutOrders', 'campaignMediaOrders'].map(table => profile.firestore.doc(table + '/' + row.id)));
    const orders = refs.length ? await profile.firestore.getAll(...refs) : [];
    await (0, mediaCheckoutReservation_1.checkExpiredCheckouts)([...orders.filter(row => row.get('stripeAccount') === expected), ...baskets.docs], () => stripe);
}
exports.disconnectSellerAccount = functions
    .region('us-central1')
    .https.onCall(async (data, context) => {
    var _a;
    if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Nutzer muss angemeldet sein');
    }
    const userId = context.auth.uid;
    try {
        const preview = typeof (data === null || data === void 0 ? void 0 : data.previewAccountId) === 'string';
        const expected = preview ? data.previewAccountId : data === null || data === void 0 ? void 0 : data.accountId;
        if ((data === null || data === void 0 ? void 0 : data.expectedUserId) !== userId || !expected || typeof expected !== 'string' ||
            (preview ? data.accountId != null : !['unlink', 'delete'].includes(data.confirmation))) {
            throw new functions.https.HttpsError('failed-precondition', 'Confirm the current account action.');
        }
        const stripe = getStripe();
        const ref = admin.firestore().collection('users').doc(userId);
        const lock = ref.collection('sellerOnboarding').doc('disconnect');
        if (preview)
            await clearExpiredReservations(ref, expected, stripe);
        const accId = await ref.firestore.runTransaction(async (tx) => {
            const snap = await tx.get(ref);
            if (!snap.exists || await (0, stripeAccountOwner_1.accountDeletionPending)(tx, userId))
                throw new functions.https.HttpsError('not-found', 'User nicht gefunden');
            const id = snap.get('stripeConnectAccountId');
            if (!id)
                return null;
            if (id !== expected)
                throw new functions.https.HttpsError('failed-precondition', 'Connection changed.');
            const prior = await tx.get(lock);
            if (snap.get('sellerDisconnecting') && prior.get('accountId') === id &&
                prior.get('until') > Date.now())
                throw new functions.https.HttpsError('aborted', 'Disconnect in progress.');
            if (snap.get('pendingWithdrawal'))
                throw new functions.https.HttpsError('failed-precondition', 'Bitte die laufende Auszahlung zuerst abschließen.');
            const open = await Promise.all(openSellerOrders(id).map(q => tx.get(q.limit(1).select())));
            if (open.some(q => !q.empty))
                throw new functions.https.HttpsError('failed-precondition', 'Bitte zuerst offene Käufe und Verkaufsauszahlungen abschließen.', { reason: 'open_sales' });
            if (preview)
                return id;
            // Longer than this callable's lifetime. Ambiguous failures can be
            // reconciled by retrying the same account after the lease expires.
            tx.set(lock, { accountId: id, until: Date.now() + 120000 });
            tx.update(ref, { sellerDisconnecting: true });
            return id;
        });
        if (!accId)
            return { ok: true };
        try {
            const account = await stripe.accounts.retrieve(accId);
            if (!account.deleted) {
                if (!await (0, stripeAccountOwner_1.stripeAccountBelongsTo)(account, userId))
                    throw new functions.https.HttpsError('permission-denied', 'Kontozuordnung konnte nicht bestätigt werden.');
                if (preview)
                    return { action: (0, directChargeAccount_1.sellerDisconnectAction)(account) };
                await (0, directChargeAccount_1.disconnectConnectedAccount)(stripe, account, data.confirmation, process.env.HAUAU_STRIPE_CONNECT_CLIENT_ID || ((_a = functions.config().stripe) === null || _a === void 0 ? void 0 : _a.connect_client_id));
            }
        }
        catch (error) {
            const code = error.code;
            if (code !== 'resource_missing') {
                if (!preview && (error.type === 'StripeInvalidRequestError' || error instanceof functions.https.HttpsError))
                    await ref.firestore.runTransaction(async (tx) => {
                        if ((await tx.get(ref)).get('stripeConnectAccountId') === accId) {
                            tx.update(ref, { sellerDisconnecting: admin.firestore.FieldValue.delete() });
                            tx.delete(lock);
                        }
                    });
                throw error;
            }
        }
        // Missing/deleted accounts only require clearing the old local binding.
        if (preview)
            return { action: 'unlink' };
        await ref.firestore.runTransaction(async (tx) => {
            if ((await tx.get(ref)).get('stripeConnectAccountId') !== accId)
                return;
            tx.delete(lock);
            tx.set((0, stripeAccountOwner_1.sellerAccountBinding)(accId), { uid: userId, status: 'disconnected', disconnectedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
            tx.update(ref, { isSeller: false, stripeConnectAccountId: admin.firestore.FieldValue.delete(), stripeDirectChargeAccountId: admin.firestore.FieldValue.delete(),
                sellerDisconnectRequested: admin.firestore.FieldValue.delete(),
                sellerDisconnectRequestedAt: admin.firestore.FieldValue.delete(),
                sellerDisconnectRequestedAccountId: admin.firestore.FieldValue.delete(),
                sellerDisconnecting: admin.firestore.FieldValue.delete(), stripeConnectStatus: 'disabled', payoutsEnabled: false,
                updatedAt: admin.firestore.FieldValue.serverTimestamp() });
        });
        return { ok: true };
    }
    catch (error) {
        if (error instanceof functions.https.HttpsError)
            throw error;
        console.error('Seller disconnect failed');
        throw new functions.https.HttpsError('internal', 'Disconnect could not be confirmed.');
    }
});
/**
 * Nur Anfrage: Verkäufer‑Konto‑Auflösung beantragen (wird von Admin/Plattform ausgeführt).
 */
exports.requestSellerDisconnect = functions
    .region('us-central1')
    .https.onCall(async (data, context) => {
    if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Nutzer muss angemeldet sein');
    }
    const userId = context.auth.uid;
    if ((data === null || data === void 0 ? void 0 : data.expectedUserId) !== userId || typeof (data === null || data === void 0 ? void 0 : data.accountId) !== 'string' || !data.accountId) {
        throw new functions.https.HttpsError('failed-precondition', 'Confirm the current account.');
    }
    try {
        const userRef = admin.firestore().collection('users').doc(userId);
        async function connection(tx, initial) {
            var _a;
            const profile = await tx.get(userRef);
            const id = profile.get('stripeConnectAccountId');
            if (!profile.exists || id !== data.accountId || await (0, stripeAccountOwner_1.accountDeletionPending)(tx, userId) ||
                initial && (initial.get('stripeConnectAccountId') !== id || !((_a = profile.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(initial.createTime)))) {
                throw new functions.https.HttpsError('failed-precondition', 'Connection changed.');
            }
            return profile;
        }
        const initial = await userRef.firestore.runTransaction(tx => connection(tx), { readOnly: true });
        const accId = initial.get('stripeConnectAccountId');
        const stripe = getStripe();
        await (0, stripeAccountOwner_1.ownedStripeAccount)(stripe, accId, userId);
        // The ownership lookup may have outlived the active profile. Keep the
        // provider write outside Firestore retries and recheck before committing.
        await userRef.firestore.runTransaction(tx => connection(tx, initial), { readOnly: true });
        try {
            await stripe.accounts.update(accId, {
                metadata: {
                    disconnect_requested: 'true',
                    disconnect_requested_at: Date.now().toString(),
                },
            });
        }
        catch (_a) {
            console.warn('Seller metadata update failed');
        }
        await userRef.firestore.runTransaction(async (tx) => {
            await connection(tx, initial);
            tx.update(userRef, { sellerDisconnectRequested: true, sellerDisconnectRequestedAccountId: accId,
                sellerDisconnectRequestedAt: admin.firestore.FieldValue.serverTimestamp() });
        });
        return { ok: true };
    }
    catch (e) {
        if (e instanceof functions.https.HttpsError)
            throw e;
        console.error('Seller disconnect request failed');
        throw new functions.https.HttpsError('internal', 'Disconnect request unavailable.');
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
        const id = userData.stripeConnectAccountId;
        if (((_data === null || _data === void 0 ? void 0 : _data.expectedUserId) !== undefined && _data.expectedUserId !== userId) ||
            ((_data === null || _data === void 0 ? void 0 : _data.expectedAccountId) !== undefined && _data.expectedAccountId !== id)) {
            throw new functions.https.HttpsError('permission-denied', 'Account changed');
        }
        const checkDashboard = () => userDoc.ref.firestore.runTransaction(async (tx) => {
            const profile = await tx.get(userDoc.ref);
            if (profile.get('stripeConnectAccountId') !== id || profile.get('sellerDisconnecting') ||
                await (0, stripeAccountOwner_1.accountDeletionPending)(tx, userId))
                throw new functions.https.HttpsError('permission-denied', 'Account changed');
        }, { readOnly: true });
        await checkDashboard();
        const account = await (0, stripeAccountOwner_1.ownedStripeAccount)(stripe, id, userId);
        const url = await (0, directChargeAccount_1.sellerDashboardUrl)(stripe, account);
        await checkDashboard();
        return { url };
    }
    catch (error) {
        if (error instanceof functions.https.HttpsError)
            throw error;
        console.error('Seller dashboard link unavailable');
        throw new functions.https.HttpsError('internal', 'Dashboard unavailable.');
    }
});
//# sourceMappingURL=stripeConnect.js.map