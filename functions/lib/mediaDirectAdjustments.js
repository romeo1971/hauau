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
exports.reconcilePaidBasketIfAdjusted = reconcilePaidBasketIfAdjusted;
exports.reconcileDirectCharge = reconcileDirectCharge;
const admin = __importStar(require("firebase-admin"));
const mediaDirectFees_1 = require("./mediaDirectFees");
const mediaBasketAmounts_1 = require("./mediaBasketAmounts");
const mediaReferenceRates_1 = require("./mediaReferenceRates");
const libraryDelivery_1 = require("./libraryDelivery");
const campaignCartAmounts_1 = require("./campaignCartAmounts");
const idOf = (v) => typeof v === 'string' ? v : v === null || v === void 0 ? void 0 : v.id;
async function directSource(stripe, chargeId, account, object) {
    const scope = { stripeAccount: account };
    if (object.object === 'dispute') {
        const dispute = await stripe.disputes.retrieve(object.id, {}, scope);
        if (idOf(dispute.charge) !== chargeId)
            throw Error('Direct dispute charge mismatch');
        return { id: dispute.id, terminalLoss: dispute.status === 'lost' ? dispute.amount : 0, rows: dispute.balance_transactions };
    }
    const refund = await stripe.refunds.retrieve(object.id, { expand: ['balance_transaction', 'failure_balance_transaction'] }, scope);
    if (idOf(refund.charge) !== chargeId)
        throw Error('Direct refund charge mismatch');
    if (refund.status === 'succeeded' && !refund.balance_transaction || refund.status === 'failed' && refund.balance_transaction && !refund.failure_balance_transaction)
        throw Error('Awaiting direct refund balance transaction');
    const rows = [refund.balance_transaction, refund.failure_balance_transaction].filter((r) => !!r && typeof r === 'object');
    return { id: refund.id, terminalLoss: refund.status === 'succeeded' ? refund.amount : 0, rows, refund: true };
}
// Register immutable Stripe balance movements independently of webhook order. Only confirmed
// refunds and lost disputes reduce the commission. A temporary dispute hold can be reinstated.
async function recordSource(route, source, s) {
    const receipts = route.collection('directMovements'), unique = [...new Map(source.rows.map(r => [r.id, r])).values()];
    const withdrawn = await route.firestore.runTransaction(async (tx) => {
        var _a, _b;
        let copy;
        const sourceRef = route.collection('directSources').doc(source.id);
        const [order, priorSource, ...existing] = await tx.getAll(route, sourceRef, ...unique.map(r => receipts.doc(r.id)));
        const terminal = Math.max(source.terminalLoss, priorSource.get('lossMinor') || 0);
        const lossMinor = (order.get('directLossMinor') || 0) + terminal - (priorSource.get('lossMinor') || 0);
        // A lost dispute can reduce commission but is not proof of a refund.
        // Read every necessary document before recording any movements.
        if (source.refund && source.terminalLoss > 0 && lossMinor >= s.chargeMinor && s.chargeMinor > 0 && ((_a = s.lines[0]) === null || _a === void 0 ? void 0 : _a.orderKey)) {
            let refunded = source.terminalLoss;
            if (refunded < s.chargeMinor) {
                const previous = await tx.get(route.collection('directSources'));
                for (const row of previous.docs) {
                    if (row.id !== source.id && (row.get('refund') === true || row.id.startsWith('re_')))
                        refunded += row.get('lossMinor') || 0;
                }
            }
            if (refunded === s.chargeMinor) {
                const cart = !!order.get('cartLines');
                const ref = route.firestore.collection(cart ? 'campaignMediaOrders' : 'mediaCheckoutOrders').doc(s.lines[0].orderKey);
                const purchase = await tx.get(ref);
                if (purchase.exists && purchase.get('stripeAccount') === order.get('stripeAccount')) {
                    if (cart) {
                        // A separately free item is independent of the refunded charge.
                        const lines = purchase.get('lines');
                        const revoked = new Set((_b = purchase.get('revokedFileIndexes')) !== null && _b !== void 0 ? _b : []);
                        lines.forEach((line, i) => {
                            var _a;
                            if (line.unit > 0 || line.bundle && ((_a = lines[i - line.bundle.index]) === null || _a === void 0 ? void 0 : _a.unit) > 0)
                                revoked.add(i);
                        });
                        tx.update(ref, { revokedFileIndexes: [...revoked].sort((a, b) => a - b) });
                    }
                    else if (purchase.get('sessionId') === order.get('saleId')) {
                        tx.update(ref, { buyerAccessRevoked: true });
                        if (purchase.get('userId') && !purchase.get('musicLicense'))
                            copy = { uid: purchase.get('userId'), session: order.get('saleId'), key: ref.id };
                    }
                }
            }
        }
        let grossChange = order.get('directGrossChange') || 0, extraProvider = order.get('directProviderChange') || 0;
        for (let i = 0; i < unique.length; i++) {
            if (existing[i].exists)
                continue;
            const row = unique[i];
            const factor = row.currency === 'eur' ? 1 : row.currency === s.balanceCurrency ? s.grossCents / s.balanceMinor : 0;
            if (!factor)
                throw Error('Awaiting matching EUR valuation for connected balance movement');
            const provider = row.fee - row.fee_details.filter(f => f.type === 'application_fee').reduce((n, f) => n + f.amount, 0);
            grossChange += Math.round(row.amount * factor);
            extraProvider += Math.round(provider * factor);
            tx.create(receipts.doc(row.id), { source: source.id, amount: row.amount, providerFee: provider, currency: row.currency,
                euroCentsPerUnit: factor, valuation: row.currency === 'eur' ? 'stripe_eur_balance' : 'original_executed_exchange', type: row.type });
        }
        if (unique.every((_, i) => existing[i].exists) && priorSource.exists && terminal === priorSource.get('lossMinor'))
            return copy;
        tx.set(sourceRef, { lossMinor: terminal, refund: source.refund === true });
        tx.update(route, { directLossMinor: lossMinor, directGrossChange: grossChange, directProviderChange: extraProvider,
            directRevision: (order.get('directRevision') || 0) + 1 });
        return copy;
    });
    if (withdrawn)
        await (0, libraryDelivery_1.revokeCheckoutOriginal)(withdrawn.uid, withdrawn.session, withdrawn.key);
}
/** Reprice the remaining basket and reserve cumulative refunds before any Stripe mutation.
 * A paid merchant's cap can only decrease. Replayed and parallel events share these targets. */
async function adjustedBasketPlan(route, basketId) {
    const db = route.firestore, ref = db.collection('mediaDirectFeeBaskets').doc(basketId);
    return db.runTransaction(async (tx) => {
        const basket = await tx.get(ref), paid = basket.get('paid');
        const quotes = await tx.getAll(...paid.map(p => db.doc('mediaDirectFeeReservations/' + p.orderKey)));
        const charges = await tx.getAll(...paid.map(p => db.doc('mediaChargeSettlements/' + p.chargeId)));
        let progress = (0, mediaBasketAmounts_1.initialBasketProgress)();
        const goals = {};
        const entries = quotes.map((doc, i) => {
            var _a;
            const q = doc.data(), s = doc.get('settlement');
            const loss = Math.min(s.chargeMinor, charges[i].get('directLossMinor') || 0), remaining = s.chargeMinor - loss;
            const result = (0, mediaBasketAmounts_1.basketGroupFees)(progress, q.currency, [{ id: q.orderKey, amountMinor: remaining }], [s.lines.reduce((n, l) => n + l.licenseLiabilityMicros, 0)], q.referenceRate);
            progress = result.next;
            goals[q.currency] = (goals[q.currency] || 0) + result.commissionMinor;
            const original = s.lines.reduce((n, l) => n + l.commissionMinor, 0);
            const cap = (_a = (basket.get('commissionCaps') || {})[q.orderKey]) !== null && _a !== void 0 ? _a : original;
            return { id: q.orderKey, account: q.account, charge: s.chargeId, currency: q.currency, cap, commissionMinor: cap, basis: result.basis[0], loss };
        });
        for (const [currency, goal] of Object.entries(goals)) {
            const group = entries.filter(e => e.currency === currency);
            // Prioritize the seller whose sale was returned. If another seller holds a previous
            // rounding cent that is due back, refund it there; never debit another seller.
            const preferred = [...group].sort((a, b) => Number(b.charge === route.id) - Number(a.charge === route.id) || Number(b.loss > 0) - Number(a.loss > 0));
            let giveBack = Math.max(0, group.reduce((n, e) => n + e.cap, 0) - goal);
            for (const row of preferred) {
                const preferredFee = Math.ceil(row.basis / 100000000);
                const reduction = Math.min(giveBack, Math.max(0, row.commissionMinor - preferredFee));
                row.commissionMinor -= reduction;
                giveBack -= reduction;
            }
            for (const row of preferred) {
                const reduction = Math.min(giveBack, row.commissionMinor);
                row.commissionMinor -= reduction;
                giveBack -= reduction;
            }
        }
        const signature = JSON.stringify(entries.map(e => [e.id, e.loss, e.basis, e.commissionMinor]));
        let revision = basket.get('adjustmentRevision') || 0;
        if (signature !== basket.get('adjustmentSignature')) {
            revision++;
            tx.update(ref, { commissionCaps: Object.fromEntries(entries.map(e => [e.id, e.commissionMinor])), progress,
                hasLoss: entries.some(e => e.loss > 0), adjustmentSignature: signature, adjustmentRevision: revision });
        }
        return { entries: entries.map(e => ({ ...e, revision })), goals, revision };
    });
}
async function reconcilePaidBasketIfAdjusted(stripe, quote) {
    if (!(quote === null || quote === void 0 ? void 0 : quote.basket))
        return;
    const db = admin.firestore(), board = await db.doc('mediaDirectFeeBaskets/' + quote.basket.id).get();
    if (!board.get('hasLoss'))
        return;
    const paid = board.get('paid').find(p => p.orderKey === quote.orderKey);
    if (!paid)
        return;
    await reconcileDirectCharge(stripe, db.doc('mediaChargeSettlements/' + paid.chargeId), quote.account, {
        id: 'basket_' + quote.orderKey, type: 'basket_settled', data: { object: { object: 'basket_settlement' } }
    });
}
async function reconcileDirectCharge(stripe, route, account, event, plan) {
    const header = (await route.get()).data();
    if (header.payoutMethod !== 'stripe_direct' || header.stripeAccount !== account)
        return;
    const parts = header.cartLines;
    const saleRoutes = parts ? parts.map(l => route.collection('lines').doc(l.id)) : [route];
    const documents = await route.firestore.getAll(...saleRoutes);
    const rows = documents.map(d => d.data());
    if (!rows.length || rows.some(l => l.stripeAccount !== account || l.payoutMethod !== 'stripe_direct'))
        throw Error('Missing direct sale route');
    const feeDoc = await route.firestore.collection('mediaDirectFeeReservations').doc(rows[0].directFeeOrder).get();
    const quote = feeDoc.data(), s = feeDoc.get('settlement');
    if (feeDoc.get('state') !== 'settled' || !s || s.chargeId !== route.id || quote.account !== account)
        throw Error('Awaiting direct fee settlement');
    const directLines = rows.map(r => { const line = s.lines.find(l => l.id === r.directLine); if (!line)
        throw Error('Missing direct sale position'); return line; });
    const obj = event.data.object, scope = { stripeAccount: account };
    if (!plan && (obj.object === 'refund' || obj.object === 'dispute'))
        await recordSource(route, await directSource(stripe, route.id, account, obj), s);
    else if (!plan && event.type === 'charge.refunded') {
        for await (const refund of stripe.refunds.list({ charge: route.id, limit: 100 }, scope))
            await recordSource(route, await directSource(stripe, route.id, account, refund), s);
    }
    else if (!plan && obj.object !== 'application_fee' && obj.object !== 'fee_refund' && obj.object !== 'basket_settlement')
        return;
    if (quote.basket && !plan) {
        const { entries, goals, revision } = await adjustedBasketPlan(route, quote.basket.id);
        for (const entry of entries)
            await reconcileDirectCharge(stripe, route.parent.doc(entry.charge), entry.account, event, entry);
        const board = route.firestore.doc('mediaDirectFeeBaskets/' + quote.basket.id);
        await route.firestore.runTransaction(async (tx) => {
            const [basket, ...charges] = await tx.getAll(board, ...entries.map(e => route.parent.doc(e.charge)));
            if (basket.get('adjustmentRevision') !== revision || charges.some(c => c.get('directBasketRevision') !== revision))
                throw Error('Awaiting final basket refund receipts');
            const result = Object.entries(goals).map(([currency, targetMinor]) => {
                const retainedMinor = charges.reduce((n, c, i) => n + (entries[i].currency === currency ? c.get('directActualCommissionMinor') : 0), 0);
                return { currency, targetMinor, retainedMinor, shortfallMinor: Math.max(0, targetMinor - retainedMinor) };
            });
            tx.update(board, { commissionReconciliation: { revision, currencies: result } });
        });
        return;
    }
    for (let turn = 0; turn < 5; turn++) {
        const current = await route.get();
        const weights = rows.map(r => r.gross);
        const confirmedLoss = Math.min(s.grossCents, Math.round((current.get('directLossMinor') || 0) * s.grossCents / s.chargeMinor));
        const retained = (0, campaignCartAmounts_1.splitCartAmount)(s.grossCents - confirmedLoss, weights);
        const retainedMinor = (0, campaignCartAmounts_1.splitCartAmount)(Math.max(0, s.chargeMinor - (current.get('directLossMinor') || 0)), directLines.map(l => l.chargeAmountMinor));
        const grossChange = (0, campaignCartAmounts_1.splitCartAmount)(current.get('directGrossChange') || 0, weights);
        const providerChange = (0, campaignCartAmounts_1.splitCartAmount)(current.get('directProviderChange') || 0, weights);
        const ids = directLines.map(l => l.id);
        if (plan && Math.min(s.chargeMinor, current.get('directLossMinor') || 0) !== plan.loss)
            throw Error('Basket refund changed concurrently');
        const calculated = quote.feePolicy === 'basket-ceil-v2' ? (0, mediaBasketAmounts_1.basketGroupFees)(quote.before, quote.currency, ids.map((id, i) => ({ id, amountMinor: retainedMinor[i] })), directLines.map(l => l.licenseLiabilityMicros), quote.referenceRate) : undefined;
        const allocationWeights = retainedMinor.some(Boolean) ? retainedMinor : weights;
        const commission = plan ? (0, mediaBasketAmounts_1.allocateBasketUnits)(plan.commissionMinor, allocationWeights, ids) : calculated === null || calculated === void 0 ? void 0 : calculated.commission;
        const basis = plan ? (0, mediaBasketAmounts_1.allocateBasketUnits)(plan.basis, allocationWeights, ids) : calculated === null || calculated === void 0 ? void 0 : calculated.basis;
        const fees = rows.map((r, i) => commission && basis ? (0, mediaDirectFees_1.allocatedFeeBreakdown)(basis[i], commission[i], directLines[i].licenseLiabilityMicros, directLines[i].licenseCents, s.grossCents / s.chargeMinor) :
            quote.referenceRate ? (0, mediaDirectFees_1.foreignSaleFees)(retainedMinor[i], quote.referenceRate, s.grossCents / s.chargeMinor) :
                (0, mediaDirectFees_1.roundedSaleFees)(retained[i], r.liabilityMicros, r.minimumFeeCents, r.commissionBps));
        const due = fees.map(f => f.commissionCents + f.licenseCents);
        const desired = !s.feeId ? 0 : quote.referenceRate ? Math.round((commission ? commission.reduce((a, b) => a + b, 0) : retainedMinor.reduce((n, v) => n + (0, mediaReferenceRates_1.fxFeeBasis)(v, quote.referenceRate).minor, 0)) *
            s.initialFeeMinor / quote.applicationFeeAmount) : Math.round(due.reduce((n, f) => n + f, 0) * s.feeMinorPerEuroCent);
        const target = Math.min(s.retainedFeeMinor, desired);
        const actualRefund = await (0, mediaDirectFees_1.refundApplicationFeeTo)(stripe, s.feeId, s.initialFeeMinor - target);
        const actualTotal = Math.round((s.initialFeeMinor - actualRefund) / s.feeMinorPerEuroCent);
        const actual = (0, campaignCartAmounts_1.splitCartAmount)(actualTotal, due.some(Boolean) ? due : weights);
        const retry = await route.firestore.runTransaction(async (tx) => {
            const [order, basket] = await tx.getAll(route, ...(plan && quote.basket ? [route.firestore.doc('mediaDirectFeeBaskets/' + quote.basket.id)] : []));
            if (plan && (basket === null || basket === void 0 ? void 0 : basket.get('adjustmentRevision')) !== plan.revision)
                throw Error('Basket refund revision changed');
            if (order.get('directRevision') !== current.get('directRevision'))
                return true;
            const sales = rows.map(r => route.firestore.collection('users').doc(r.sellerId).collection('sales').doc(r.saleId));
            const before = await tx.getAll(...sales);
            const corrections = new Map();
            for (let i = 0; i < rows.length; i++) {
                const r = rows[i], l = directLines[i], f = fees[i], adjustedGross = r.gross + grossChange[i];
                const processing = l.stripeFeeCents + providerChange[i], net = adjustedGross - processing - actual[i];
                const previous = before[i].get('netCents'), delta = net - previous;
                const fields = { adjustedPlatformFeeCents: f.commissionCents, adjustedLicenseReserveCents: f.licenseCents,
                    adjustedStripeFeeCents: processing, adjustedCommissionExactMicros: f.commissionExactMicros,
                    adjustedCommissionRoundingMicros: f.commissionRoundingMicros, adjustedLicenseRoundingMicros: f.licenseRoundingMicros,
                    adjustedRoundingRevenueMicros: f.roundingRevenueMicros, adjustedApplicationFeeCents: actual[i],
                    adjustedFeeCurrencyAdjustmentCents: actual[i] - due[i],
                    adjustedFeeCurrencyAdjustmentMicros: actual[i] * 10000 - f.commissionExactMicros - f.licenseLiabilityMicros - f.roundingRevenueMicros,
                    reversedGrossCents: -grossChange[i], netCents: net,
                    settlementStatus: adjustedGross <= 0 ? 'reversed' : grossChange[i] || providerChange[i] ? 'adjusted' : 'settled', sellerEarnings: net / 100 };
                tx.update(sales[i], fields);
                if (delta) {
                    corrections.set(r.sellerId, (corrections.get(r.sellerId) || 0) + delta);
                    const entry = sales[i].parent.parent.collection('transactions').doc('adj_' + event.id + '_' + r.saleId);
                    tx.set(entry, { saleId: r.saleId, userId: r.sellerId, credits: 0, type: 'media_direct_adjustment', status: 'completed',
                        sellerAdjustmentCents: delta, applicationFeeId: s.feeId, createdAt: admin.firestore.FieldValue.serverTimestamp() });
                }
            }
            for (const [id, delta] of corrections)
                tx.update(route.firestore.collection('users').doc(id), { totalEarnings: admin.firestore.FieldValue.increment(delta / 100) });
            const actualNative = s.initialFeeMinor ? Math.round((s.initialFeeMinor - actualRefund) * quote.applicationFeeAmount / s.initialFeeMinor) : 0;
            const actualCommission = Math.max(0, actualNative - directLines.reduce((n, l) => n + l.licenseCents, 0));
            tx.update(route, { directFeeRefundedMinor: actualRefund, directCompletedRevision: current.get('directRevision') || 0,
                ...(plan && { directBasketRevision: plan.revision, directActualCommissionMinor: actualCommission }) });
            return false;
        });
        if (!retry)
            return;
    }
    throw Error('Direct adjustment changed concurrently');
}
//# sourceMappingURL=mediaDirectAdjustments.js.map