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
exports.sellerWithdrawal = void 0;
exports.payoutTariff = payoutTariff;
exports.setPayoutTariff = setPayoutTariff;
const admin = __importStar(require("firebase-admin"));
const crypto_1 = require("crypto");
const v1_1 = require("firebase-functions/v1");
const mediaCheckout_1 = require("./mediaCheckout");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const marketWallet_1 = require("./marketWallet");
const centWallet_1 = require("./centWallet");
const mediaPricing_1 = require("./mediaPricing");
const problem = (message, reason) => new v1_1.https.HttpsError('failed-precondition', message, { reason });
const pending = () => new v1_1.https.HttpsError('unavailable', 'Der Stripe-Auftrag wird abgeglichen.', { reason: 'settlement_pending' });
const stamp = () => admin.firestore.FieldValue.serverTimestamp();
const policyRef = () => admin.firestore().doc('campaignSettings/payoutFees');
const hour = 3600000;
async function payoutTariff() {
    return (await policyRef().get()).data();
}
async function setPayoutTariff(uid, input) {
    if (!input || typeof input.direct !== 'boolean' || !Number.isSafeInteger(input.fixedCents) || input.fixedCents < 0 ||
        !Number.isSafeInteger(input.basisPoints) || input.basisPoints < 0 || input.basisPoints >= 10000 ||
        (input.direct && (input.fixedCents !== 0 || input.basisPoints !== 0)))
        throw problem('Ungültiger Auszahlungstarif.', 'invalid_tariff');
    const record = { fixedCents: input.fixedCents, basisPoints: input.basisPoints, direct: input.direct, issuer: uid, at: stamp() };
    const ref = policyRef(), batch = ref.firestore.batch();
    batch.set(ref, record);
    batch.create(ref.collection('changes').doc(), record);
    await batch.commit();
}
function terms(profile, tariff) {
    if (profile.sellerDisconnecting || profile.creditsFrozen || profile.payoutsFrozen || profile.sellerDebtCents)
        throw problem('Auszahlungen sind gesperrt.', 'frozen');
    const gross = (0, marketWallet_1.earnedBalance)(profile);
    if (!gross)
        throw problem('Kein auszahlbarer Verkaufserlös.', 'insufficient');
    if (!tariff)
        throw problem('Der Stripe-Auszahlungstarif wurde noch nicht hinterlegt.', 'tariff_missing');
    const fee = tariff.fixedCents + Math.round(gross * tariff.basisPoints / 10000);
    if (!Number.isSafeInteger(fee) || fee >= gross)
        throw problem('Der Verkaufserlös deckt die Auszahlungsgebühr noch nicht.', 'fee_exceeds_proceeds');
    return { gross, fee, net: gross - fee, direct: tariff.direct };
}
function identifiedRejection(error) {
    const code = error === null || error === void 0 ? void 0 : error.code;
    return code === 'balance_insufficient' || code === 'resource_missing' || code === 'account_invalid' ||
        code === 'transfers_not_allowed' || code === 'amount_too_large' || code === 'amount_too_small';
}
exports.sellerWithdrawal = v1_1.https.onCall(async (input, ctx) => {
    var _a, _b;
    const uid = (_a = ctx.auth) === null || _a === void 0 ? void 0 : _a.uid;
    if (!uid)
        throw new v1_1.https.HttpsError('unauthenticated', 'Anmeldung erforderlich.');
    const db = admin.firestore(), user = db.collection('users').doc(uid), rows = user.collection('withdrawals');
    if ((input === null || input === void 0 ? void 0 : input.action) === 'quote') {
        const [snap, tariff] = await Promise.all([user.get(), payoutTariff()]);
        if (!snap.exists)
            throw new v1_1.https.HttpsError('not-found', 'Profil fehlt.');
        if (snap.get('pendingWithdrawal'))
            return { pending: snap.get('pendingWithdrawal') };
        return { id: rows.doc().id, ...terms(snap.data(), tariff) };
    }
    if ((input === null || input === void 0 ? void 0 : input.action) !== 'confirm' || typeof input.id !== 'string' || !/^[A-Za-z0-9]{20}$/.test(input.id))
        throw problem('Ungültige Auszahlungsreferenz.', 'quote_changed');
    const ref = rows.doc(input.id), stripe = (0, mediaCheckout_1.getMediaStripe)(), lease = (0, crypto_1.randomUUID)();
    const plan = await db.runTransaction(async (tx) => {
        const [prior, snap, policy] = await tx.getAll(ref, user, policyRef());
        if (prior.exists) {
            const saved = prior.data();
            if (saved.state === 'sent' || saved.state === 'cancelled')
                return saved;
            if (snap.get('pendingWithdrawal') !== ref.id || saved.leaseUntil > Date.now())
                throw pending();
            tx.update(ref, { lease, leaseUntil: Date.now() + 5 * 60000 });
            return saved;
        }
        if (!snap.exists || snap.get('pendingWithdrawal') || await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
            throw pending();
        const profile = snap.data(), quote = terms(profile, policy.data());
        if (quote.gross !== input.gross || quote.fee !== input.fee || quote.direct !== input.direct)
            throw problem('Auszahlungsangebot hat sich geändert. Bitte erneut öffnen.', 'quote_changed');
        const destination = profile.stripeConnectAccountId;
        if (!profile.payoutsEnabled || !destination)
            throw problem('Bitte das Auszahlungskonto bei Stripe einrichten.', 'account_unavailable');
        const data = { ...quote, destination, state: 'reserved', lease, leaseUntil: Date.now() + 5 * 60000 };
        tx.create(ref, { ...data, createdAt: stamp() });
        tx.update(user, { ...(0, centWallet_1.walletChanges)(profile, { credits: -quote.gross }), redeemableCredits: 0, pendingWithdrawal: ref.id });
        return data;
    });
    if (plan.state === 'sent' || plan.state === 'cancelled')
        return { state: plan.state, net: plan.net };
    const group = 'withdraw_' + (0, mediaPricing_1.mediaKey)([uid, ref.id]);
    const finish = async (transfer) => db.runTransaction(async (tx) => {
        var _a, _b;
        const [saved, snap] = await tx.getAll(ref, user);
        if (saved.get('state') === 'sent' || saved.get('state') === 'cancelled')
            return { state: saved.get('state'), net: plan.net };
        if (saved.get('lease') !== lease || snap.get('pendingWithdrawal') !== ref.id)
            throw pending();
        const unlock = { pendingWithdrawal: admin.firestore.FieldValue.delete() };
        if (!transfer) {
            // If a sale was reversed during reservation, restore proceeds against that debt first.
            tx.update(user, { ...(0, marketWallet_1.postSellerFunds)(snap.data(), plan.gross).changes, ...unlock });
            tx.update(ref, { state: 'cancelled', updatedAt: stamp() });
            return { state: 'cancelled', net: plan.net };
        }
        if (transfer.amount !== plan.net || transfer.currency !== 'eur' || transfer.destination !== plan.destination ||
            transfer.transfer_group !== group || ((_a = transfer.metadata) === null || _a === void 0 ? void 0 : _a.withdrawalId) !== ref.id || ((_b = transfer.metadata) === null || _b === void 0 ? void 0 : _b.sellerId) !== uid)
            throw pending();
        tx.update(user, unlock);
        tx.update(ref, { state: 'sent', transferId: transfer.id, updatedAt: stamp() });
        tx.create(user.collection('transactions').doc('withdraw_' + ref.id), { type: 'seller_withdrawal', userId: uid,
            credits: -plan.gross, creditUnit: 'cent', feeCents: plan.fee, netCents: plan.net, status: 'completed', createdAt: stamp() });
        return { state: 'sent', net: plan.net };
    });
    try {
        if (plan.state === 'sending') {
            const matches = (await stripe.transfers.list({ transfer_group: group, limit: 2 })).data;
            if (matches.length > 1)
                throw pending();
            if (matches[0])
                return await finish(matches[0]);
            // No worker submits a transfer after 23h. Allow ample time for the final
            // in-flight request before releasing a reservation with no Stripe transfer.
            const age = Date.now() - ((_b = plan.firstAttempt) !== null && _b !== void 0 ? _b : plan.started);
            if (age >= 25 * hour)
                return await finish();
            if (!Number.isFinite(age) || age >= 23 * hour)
                throw pending();
        }
        let account;
        try {
            account = await (0, stripeAccountOwner_1.ownedStripeAccount)(stripe, plan.destination, uid);
        }
        catch (error) {
            if (plan.state === 'reserved' && (identifiedRejection(error) || (error === null || error === void 0 ? void 0 : error.code) === 'permission-denied'))
                return await finish();
            throw error;
        }
        // Sending begins only after checking the current account, bank schedule and
        // administrative holds in the same transaction as the dispatch decision.
        const canSend = await db.runTransaction(async (tx) => {
            var _a, _b, _c, _d, _e, _f;
            const [saved, snap] = await tx.getAll(ref, user);
            if (saved.get('lease') !== lease || snap.get('pendingWithdrawal') !== ref.id || saved.get('leaseUntil') <= Date.now())
                throw pending();
            const ready = !await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid) && account.payouts_enabled && ((_a = account.capabilities) === null || _a === void 0 ? void 0 : _a.transfers) === 'active' &&
                ((_d = (_c = (_b = account.settings) === null || _b === void 0 ? void 0 : _b.payouts) === null || _c === void 0 ? void 0 : _c.schedule) === null || _d === void 0 ? void 0 : _d.interval) !== 'manual' && snap.get('stripeConnectAccountId') === plan.destination &&
                !snap.get('payoutsFrozen') && !snap.get('creditsFrozen') && !snap.get('sellerDebtCents');
            if (!ready)
                return false;
            tx.update(ref, { state: 'sending', firstAttempt: (_f = (_e = saved.get('firstAttempt')) !== null && _e !== void 0 ? _e : saved.get('started')) !== null && _f !== void 0 ? _f : Date.now() });
            return true;
        });
        if (!canSend) {
            if (plan.state === 'reserved')
                return await finish();
            throw pending();
        }
        let transfer;
        try {
            transfer = await stripe.transfers.create({ amount: plan.net, currency: 'eur', destination: plan.destination, transfer_group: group,
                metadata: { withdrawalId: ref.id, sellerId: uid } }, { idempotencyKey: group });
        }
        catch (error) {
            if (identifiedRejection(error))
                return await finish();
            throw pending();
        }
        return await finish(transfer);
    }
    finally {
        await db.runTransaction(async (tx) => {
            const saved = await tx.get(ref);
            if (saved.get('lease') === lease && ['reserved', 'sending'].includes(saved.get('state')))
                tx.update(ref, { leaseUntil: 0 });
        });
    }
});
//# sourceMappingURL=sellerWithdrawal.js.map