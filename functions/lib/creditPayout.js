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
exports.payConfirmedCredits = payConfirmedCredits;
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const admin = __importStar(require("firebase-admin"));
const v1_1 = require("firebase-functions/v1");
const mediaPricing_1 = require("./mediaPricing");
const refused = (message) => new v1_1.https.HttpsError('failed-precondition', message);
// Only old payment requests need to reconcile unkeyed transfers. Search across destinations,
// as the seller's Connect account could have changed since the earlier transfer.
async function findLegacyTransfer(stripe, plan) {
    let cursor;
    for (let page = 0; page < 10; page++) {
        const result = await stripe.transfers.list({ limit: 100, starting_after: cursor });
        for (const transfer of result.data) {
            const md = transfer.metadata;
            if (md.buyerId !== plan.buyerId || md.sellerId !== plan.sellerId || md.mediaId !== plan.mediaId)
                continue;
            if ((md.avatarId && md.avatarId !== plan.avatarId) || (md.transactionId && md.transactionId !== plan.transactionId))
                continue;
            if (transfer.reversed || transfer.amount_reversed || transfer.currency !== 'eur' || transfer.amount !== plan.net) {
                throw refused('Frühere Auszahlung muss abgeglichen werden');
            }
            return transfer;
        }
        if (!result.has_more)
            return;
        cursor = result.data[result.data.length - 1].id;
    }
    throw refused('Historische Stripe-Auszahlungen müssen abgeglichen werden');
}
async function payConfirmedCredits(uid, request, feePercent, stripe) {
    var _a, _b, _c, _d, _e, _f;
    if (!(0, mediaPricing_1.validMediaId)(request.mediaId) || !(0, mediaPricing_1.validMediaId)(request.sellerId) ||
        (request.transactionId != null && !(0, mediaPricing_1.validMediaId)(request.transactionId))) {
        throw new v1_1.https.HttpsError('invalid-argument', 'Ungültige Zahlungsreferenz');
    }
    if (!Number.isFinite(feePercent) || feePercent < 0 || feePercent >= 100)
        throw refused('Ungültige Verkaufsgebühr');
    const db = admin.firestore();
    const buyer = db.collection('users').doc(uid);
    const entries = buyer.collection('transactions');
    const { ref, plan } = await db.runTransaction(async (tx) => {
        var _a, _b, _c;
        const candidates = request.transactionId
            ? [await tx.get(entries.doc(request.transactionId))]
            : (await tx.get(entries.where('mediaId', '==', request.mediaId))).docs;
        const confirmed = candidates.filter(d => d.exists && d.get('type') === 'credit_spent' &&
            d.get('status') === 'completed' && d.get('userId') === uid && d.get('sellerId') === request.sellerId &&
            d.get('mediaId') === request.mediaId && (!request.avatarId || d.get('avatarId') === request.avatarId));
        if (confirmed.length !== 1)
            throw refused('Eindeutige bestätigte Credit-Abbuchung erforderlich');
        const debit = confirmed[0];
        if (debit.get('creditPayoutVersion') === 2)
            throw refused('Verkauf ist bereits dem Guthaben gutgeschrieben.');
        const sellerLock = await tx.get(db.collection('users').doc(request.sellerId));
        if (sellerLock.get('payoutsFrozen') || sellerLock.get('creditsFrozen'))
            throw refused('Auszahlungen sind gesperrt.');
        const credits = debit.get('credits');
        const gross = debit.get('creditUnit') === 'cent' ? credits : credits * 10;
        if (!Number.isSafeInteger(credits) || credits <= 0 || !Number.isSafeInteger(gross) ||
            (request.credits != null && request.credits !== credits))
            throw refused('Credit-Betrag stimmt nicht mit der Buchung überein');
        const ref = db.collection('creditPayouts').doc((0, mediaPricing_1.mediaKey)([uid, debit.id]));
        const stored = await tx.get(ref);
        if (stored.exists)
            return { ref, plan: stored.data() };
        const seller = db.collection('users').doc(request.sellerId);
        const owned = buyer.collection('purchased_media');
        const receipts = (await tx.get(owned.where('transactionId', '==', debit.id))).docs;
        const source = receipts.length === 1 ? receipts[0] : receipts.length === 0 ? await tx.get(owned.doc(request.mediaId)) : undefined;
        const legacy = !(source === null || source === void 0 ? void 0 : source.get('transactionId'));
        if (!(source === null || source === void 0 ? void 0 : source.exists) || source.get('avatarId') !== debit.get('avatarId') ||
            ((_a = source.get('mediaId')) !== null && _a !== void 0 ? _a : source.id) !== request.mediaId ||
            source.get('type') !== debit.get('mediaType') || (source.get('transactionId') && source.get('transactionId') !== debit.id) ||
            (source.get('documentId') && source.get('documentId') !== debit.get('documentId')) ||
            ((_b = source.get('paymentMethod')) !== null && _b !== void 0 ? _b : 'credits') !== 'credits' ||
            (source.get('credits') != null && source.get('credits') !== credits))
            throw refused('Passender Kaufbeleg fehlt');
        if (legacy) {
            // A pre-link receipt cannot authorize two separate debit documents for one legacy ID.
            const related = await tx.get(entries.where('mediaId', '==', request.mediaId));
            if (related.docs.filter(entry => entry.get('type') === 'credit_spent' && entry.get('status') === 'completed' &&
                entry.get('avatarId') === debit.get('avatarId') && entry.get('mediaType') === source.get('type')).length !== 1) {
                throw refused('Historischer Kaufbeleg ist mehrdeutig');
            }
        }
        const sellerDoc = await tx.get(seller);
        const destination = (_c = sellerDoc.data()) === null || _c === void 0 ? void 0 : _c.stripeConnectAccountId;
        if (!(0, mediaPricing_1.validMediaId)(destination) || !destination.startsWith('acct_'))
            throw refused('Auszahlungskonto fehlt');
        const fee = Math.round(gross * feePercent / 100);
        if (gross <= fee)
            throw refused('Ungültiger Auszahlungsbetrag');
        const plan = { buyerId: uid, sellerId: seller.id, mediaId: request.mediaId, avatarId: debit.get('avatarId'),
            transactionId: debit.id, mediaName: debit.get('mediaName') || '', destination, credits, gross, fee, net: gross - fee,
            historical: debit.get('creditPayoutVersion') !== 1, startedAt: Date.now() };
        tx.create(ref, plan);
        return { ref, plan };
    });
    if (plan.complete)
        return { success: true };
    const key = 'credit-payout-' + ref.id;
    const sale = db.collection('users').doc(plan.sellerId).collection('sales').doc(key);
    let transfer;
    let previousUnkeyed = false;
    if (plan.historical) {
        transfer = await findLegacyTransfer(stripe, plan);
        previousUnkeyed = !!transfer && transfer.transfer_group !== key;
        if (!transfer) {
            const recorded = await sale.parent.where('buyerId', '==', uid).where('mediaId', '==', plan.mediaId).get();
            if (recorded.docs.some(d => d.id !== key && (!d.get('avatarId') || d.get('avatarId') === plan.avatarId))) {
                throw refused('Bestehender Verkaufsbeleg muss abgeglichen werden');
            }
        }
    }
    if (!transfer) {
        if (Date.now() - plan.startedAt >= 23 * 60 * 60 * 1000) {
            // Stripe can forget idempotency keys after 24 hours. Never resend an uncertain request beyond that window.
            const matches = await stripe.transfers.list({ transfer_group: key, limit: 2 });
            if (matches.data.length !== 1 || matches.has_more)
                throw refused('Status der bisherigen Auszahlung muss abgeglichen werden');
            transfer = matches.data[0];
        }
        else {
            await (0, stripeAccountOwner_1.ownedStripeAccount)(stripe, plan.destination, plan.sellerId);
            const completed = await db.runTransaction(async (tx) => {
                const [profile, saved] = await tx.getAll(db.collection('users').doc(plan.sellerId), ref);
                if (saved.get('complete'))
                    return true;
                if (profile.get('stripeConnectAccountId') !== plan.destination ||
                    profile.get('sellerDisconnecting') || profile.get('payoutsFrozen') || profile.get('creditsFrozen') ||
                    profile.get('sellerDebtCents') || await (0, stripeAccountOwner_1.accountDeletionPending)(tx, plan.sellerId))
                    throw refused('Auszahlungskonto oder Freigabe hat sich geändert.');
                return false;
            }, { readOnly: true });
            if (completed)
                return { success: true };
            transfer = await stripe.transfers.create({ amount: plan.net, currency: 'eur', destination: plan.destination,
                transfer_group: key, metadata: { buyerId: uid, sellerId: plan.sellerId, avatarId: plan.avatarId,
                    mediaId: plan.mediaId, transactionId: plan.transactionId } }, { idempotencyKey: key });
        }
    }
    if (!previousUnkeyed) {
        const destination = typeof transfer.destination === 'string' ? transfer.destination : (_a = transfer.destination) === null || _a === void 0 ? void 0 : _a.id;
        if (transfer.transfer_group !== key || destination !== plan.destination || transfer.currency !== 'eur' ||
            transfer.amount !== plan.net || transfer.reversed || transfer.amount_reversed ||
            ((_b = transfer.metadata) === null || _b === void 0 ? void 0 : _b.sellerId) !== plan.sellerId || ((_c = transfer.metadata) === null || _c === void 0 ? void 0 : _c.buyerId) !== uid ||
            ((_d = transfer.metadata) === null || _d === void 0 ? void 0 : _d.mediaId) !== plan.mediaId || ((_e = transfer.metadata) === null || _e === void 0 ? void 0 : _e.avatarId) !== plan.avatarId ||
            ((_f = transfer.metadata) === null || _f === void 0 ? void 0 : _f.transactionId) !== plan.transactionId)
            throw refused('Status der bisherigen Auszahlung muss abgeglichen werden');
    }
    const transferId = transfer.id;
    await db.runTransaction(async (tx) => {
        if ((await tx.get(ref)).get('complete'))
            return;
        if (!previousUnkeyed) {
            tx.create(sale, { sellerId: plan.sellerId, avatarId: plan.avatarId, mediaId: plan.mediaId, mediaName: plan.mediaName,
                buyerId: uid, credits: plan.gross, creditUnit: 'cent', amount: plan.gross / 100, platformFee: plan.fee / 100, sellerEarnings: plan.net / 100,
                transactionId: plan.transactionId, transferId, status: 'completed', createdAt: admin.firestore.FieldValue.serverTimestamp() });
            tx.update(sale.parent.parent, { pendingEarnings: admin.firestore.FieldValue.increment(plan.net / 100),
                totalEarnings: admin.firestore.FieldValue.increment(plan.net / 100) });
        }
        tx.update(ref, { complete: true, transferId, historicalTransfer: previousUnkeyed });
    });
    return { success: true };
}
//# sourceMappingURL=creditPayout.js.map