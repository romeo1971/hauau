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
exports.platformCartAdjustment = platformCartAdjustment;
const admin = __importStar(require("firebase-admin"));
const mediaBasketAmounts_1 = require("./mediaBasketAmounts");
const mediaPlatformCartAmounts_1 = require("./mediaPlatformCartAmounts");
const mediaConnectSettlement_1 = require("./mediaConnectSettlement");
const timestamp = () => admin.firestore.FieldValue.serverTimestamp();
/** Stripe supplies no product identifiers for an arbitrary partial refund. Accept
 * the operator's Stripe metadata only after checking it against the captured order. */
async function platformCartAdjustment(route, source, rows) {
    const isRefund = source.object === 'refund';
    return route.firestore.runTransaction(async (tx) => {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l;
        const root = await tx.get(route), parts = root.get('cartLines');
        const selectedRef = route.collection('adjustmentSources').doc(source.id);
        const review = route.collection('adjustmentReviews').doc(source.id);
        const previous = await tx.get(selectedRef);
        if (!previous.exists && ((source.object === 'refund' && ['canceled', 'failed'].includes((_a = source.status) !== null && _a !== void 0 ? _a : '')) ||
            (source.object === 'dispute' && ['won', 'warning_closed'].includes(source.status))) &&
            rows.reduce((sum, row) => sum + row.amount, 0) === 0 && rows.reduce((sum, row) => sum + row.fee, 0) === 0) {
            tx.delete(review);
            return;
        }
        const partNumber = (p) => p.id.slice(p.id.lastIndexOf('_') + 1);
        if (root.get('currency') !== source.currency || !Number.isSafeInteger(source.amount) || source.amount <= 0)
            throw Error('Different refund currency or amount');
        const refs = parts.map(p => route.collection('lines').doc(p.id)), lines = await tx.getAll(...refs);
        const refundedBefore = lines.map(r => { var _a; return Number((_a = r.get('refundedChargeMinor')) !== null && _a !== void 0 ? _a : 0); }), ids = parts.map(p => p.id);
        let indexes = previous.get('indexes');
        let allocation = previous.get('allocation');
        if (!indexes) {
            const lineIds = (_c = (_b = source.metadata) === null || _b === void 0 ? void 0 : _b.hauau_lines) !== null && _c !== void 0 ? _c : (_d = source.metadata) === null || _d === void 0 ? void 0 : _d.hauau_line;
            const tokens = lineIds === null || lineIds === void 0 ? void 0 : lineIds.split(',').map(s => s.trim());
            const selected = parts.map((p, i) => ({ p, i })).filter(({ p }) => {
                var _a;
                return tokens ? tokens.includes(partNumber(p)) || tokens.includes(p.id) :
                    ((_a = source.metadata) === null || _a === void 0 ? void 0 : _a.hauau_seller) ? p.sellerId === source.metadata.hauau_seller : true;
            });
            const available = parts.map((p, i) => p.weight - (isRefund ? refundedBefore[i] : 0));
            const total = selected.reduce((sum, { i }) => sum + available[i], 0);
            if (!selected.length || tokens && new Set(tokens).size !== selected.length || total < source.amount ||
                selected.length > 1 && total !== source.amount) {
                tx.set(review, { source: source.id, amountMinor: source.amount, currency: source.currency, state: 'needs_line_assignment', updatedAt: timestamp() }, { merge: true });
                return;
            }
            indexes = selected.filter(x => available[x.i] > 0).map(x => x.i);
            const chosen = new Set(indexes);
            allocation = (0, mediaBasketAmounts_1.allocateBasketUnits)(source.amount, available.map((n, i) => chosen.has(i) ? n : 0), ids);
        }
        if (!allocation)
            throw Error('Missing product assignment for this balance movement');
        const weights = allocation;
        const unique = [...new Map(rows.map(row => [row.id, row])).values()];
        const movements = unique.map(row => route.collection('platformMovements').doc(row.id));
        const prior = movements.length ? await tx.getAll(...movements) : [];
        const posted = unique.filter((_, i) => !prior[i].exists);
        const refundRef = route.collection('platformRefunds').doc(source.id);
        const refundReceipt = isRefund && source.status === 'succeeded' ? await tx.get(refundRef) : undefined;
        const order = await tx.get(route.firestore.collection('campaignMediaOrders').doc(root.get('orderKey')));
        if (refundReceipt && !refundReceipt.exists && indexes.some(i => weights[i] + refundedBefore[i] > parts[i].weight)) {
            tx.set(review, { source: source.id, amountMinor: source.amount, currency: source.currency, state: 'assignment_exceeds_remaining', updatedAt: timestamp() }, { merge: true });
            return;
        }
        if (!previous.exists) {
            tx.create(selectedRef, { indexes, allocation, amountMinor: source.amount, currency: source.currency, kind: source.object });
            tx.delete(review);
        }
        if (refundReceipt && !refundReceipt.exists) {
            tx.create(refundRef, { orderKey: root.get('orderKey'), sessionId: root.get('sessionId'), refundId: source.id, chargeCurrency: source.currency,
                amountMinor: source.amount, status: 'succeeded', lines: indexes.map(i => ({ index: Number(partNumber(parts[i])), chargeAmountMinor: parts[i].weight,
                    refundedMinor: weights[i], cumulativeRefundedMinor: refundedBefore[i] + weights[i] })) });
            for (const i of indexes)
                tx.update(refs[i], { refundedChargeMinor: refundedBefore[i] + allocation[i] });
        }
        if (!posted.length)
            return;
        const grossChange = lines.map(r => { var _a; return Number((_a = r.get('grossChange')) !== null && _a !== void 0 ? _a : 0); }), feeChange = lines.map(r => { var _a; return Number((_a = r.get('refundFee')) !== null && _a !== void 0 ? _a : 0); });
        const nativeChanges = lines.map(r => { var _a; return Number((_a = r.get('payoutGrossChange')) !== null && _a !== void 0 ? _a : 0); }), nativeFees = lines.map(r => { var _a; return Number((_a = r.get('payoutFeeChange')) !== null && _a !== void 0 ? _a : 0); });
        const chargeChange = lines.map(r => { var _a; return Number((_a = r.get('chargeChangeMinor')) !== null && _a !== void 0 ? _a : 0); });
        const settlementCurrency = root.get('balanceCurrency'), unitsPerEuro = Number(root.get('unitsPerEuro'));
        for (const row of posted) {
            if (row.currency !== settlementCurrency || !Number.isSafeInteger(row.amount) || !Number.isSafeInteger(row.fee) || !(unitsPerEuro > 0))
                throw Error('Missing settlement of cart adjustment');
            const share = (0, mediaBasketAmounts_1.allocateBasketUnits)(Math.abs(row.amount), weights, ids), fees = (0, mediaBasketAmounts_1.allocateBasketUnits)(Math.abs(row.fee), weights, ids);
            const eur = (0, mediaBasketAmounts_1.allocateBasketUnits)(Math.round(Math.abs(row.amount) / unitsPerEuro), weights, ids), eurFees = (0, mediaBasketAmounts_1.allocateBasketUnits)(Math.round(Math.abs(row.fee) / unitsPerEuro), weights, ids);
            for (let i = 0; i < parts.length; i++) {
                grossChange[i] += eur[i] * Math.sign(row.amount);
                feeChange[i] += eurFees[i] * Math.sign(row.fee);
                nativeChanges[i] += share[i] * Math.sign(row.amount);
                nativeFees[i] += fees[i] * Math.sign(row.fee);
                chargeChange[i] += weights[i] * Math.sign(row.amount);
            }
            tx.create(route.collection('platformMovements').doc(row.id), { source: source.id, amount: row.amount, fee: row.fee, currency: row.currency, shares: share, fees, indexes, createdAt: timestamp() });
        }
        // FX on the refund is a real balance movement. It never leaves a fictitious
        // commission or a downloadable title after the full purchase price was returned.
        const remaining = parts.map((p, i) => Math.max(0, Math.min(p.weight, p.weight + chargeChange[i])));
        const retained = parts.map((p, i) => Math.round(p.gross * remaining[i] / p.weight));
        const commissions = (0, mediaPlatformCartAmounts_1.sellerCartFees)(parts.map((p, i) => ({ id: p.id, sellerId: p.sellerId, gross: retained[i], royaltyMicros: 0 })));
        const native = lines.map(l => l.get('payout'));
        const retainedNative = native.map((p, i) => Math.round(p.gross * remaining[i] / parts[i].weight));
        const payouts = (0, mediaPlatformCartAmounts_1.nativeSellerPayouts)(parts.map((p, i) => ({ id: p.id, sellerId: p.sellerId, gross: retainedNative[i], royaltyMicros: 0 })), settlementCurrency, unitsPerEuro, native.map((p, i) => p.processing + nativeFees[i]), Number((_e = root.get('minimumUnitsPerEuro')) !== null && _e !== void 0 ? _e : unitsPerEuro));
        const revoked = new Set(), orderLines = order.get('lines');
        const targets = new Map(), affected = new Set();
        for (const [i, p] of parts.entries()) {
            const old = lines[i], seller = route.firestore.collection('users').doc(p.sellerId);
            const payout = payouts.get(p.id), fee = settlementCurrency === 'eur' ? commissions.get(p.id).commissionCents : Math.round(payout.commission / unitsPerEuro);
            const processing = Number(old.get('saleFee')) + feeChange[i];
            const target = native[i].gross + nativeChanges[i] - payout.commission - payout.processing - native[i].license;
            const members = (_f = targets.get(p.sellerId)) !== null && _f !== void 0 ? _f : [];
            members.push({ id: p.id, target, weight: p.weight });
            targets.set(p.sellerId, members);
            const lineIndex = Number(partNumber(p));
            if (remaining[i] === 0 || refundedBefore[i] + (refundReceipt && !refundReceipt.exists ? allocation[i] : 0) >= p.weight) {
                revoked.add(lineIndex);
                if (orderLines[lineIndex].bundle)
                    for (let j = lineIndex + 1; j < orderLines.length && ((_g = orderLines[j].bundle) === null || _g === void 0 ? void 0 : _g.index); j++)
                        revoked.add(j);
            }
            // The licensor's actual credit note is independent from a refund to a buyer.
            const reserve = Number((_h = old.get('licenseReserveCents')) !== null && _h !== void 0 ? _h : 0), net = p.gross + grossChange[i] - fee - processing - reserve;
            const delta = net - old.get('net');
            if (!delta && old.get('grossChange') === grossChange[i] && old.get('refundFee') === feeChange[i] &&
                nativeChanges[i] === Number((_j = old.get('payoutGrossChange')) !== null && _j !== void 0 ? _j : 0) && nativeFees[i] === Number((_k = old.get('payoutFeeChange')) !== null && _k !== void 0 ? _k : 0) && chargeChange[i] === Number((_l = old.get('chargeChangeMinor')) !== null && _l !== void 0 ? _l : 0))
                continue;
            tx.update(refs[i], { grossChange: grossChange[i], refundFee: feeChange[i], chargeChangeMinor: chargeChange[i],
                payoutGrossChange: nativeChanges[i], payoutFeeChange: nativeFees[i], net, adjustedCommissionCents: fee });
            tx.update(seller.collection('sales').doc(p.id), { netCents: net, sellerEarnings: net / 100, reversedGrossCents: p.gross - retained[i],
                adjustedPlatformFeeCents: fee, adjustedStripeFeeCents: processing, adjustedLicenseReserveCents: reserve,
                settlementStatus: !retained[i] ? 'reversed' : retained[i] < p.gross ? 'adjusted' : 'settled', updatedAt: timestamp(),
                ...(delta && { transferStatus: 'pending', uncoveredCents: Math.max(0, -net) }) });
            affected.add(p.sellerId);
            if (!delta)
                continue;
            tx.update(seller, { totalEarnings: admin.firestore.FieldValue.increment(delta / 100) });
            tx.create(seller.collection('transactions').doc('adj_' + posted[0].id + '_' + p.id), { type: 'media_connect_adjustment',
                saleId: p.id, source: source.id, sellerAdjustmentCents: delta, credits: 0, status: 'completed', createdAt: timestamp() });
        }
        for (const seller of affected) {
            const members = targets.get(seller);
            tx.update((0, mediaConnectSettlement_1.connectTransferRef)(seller, members[0].id), { targetNet: members.reduce((sum, m) => sum + m.target, 0), members, nextAttemptAt: Date.now() });
        }
        tx.update(order.ref, { revokedFileIndexes: [...revoked].sort((a, b) => a - b) });
    });
}
//# sourceMappingURL=mediaPlatformCartAdjustments.js.map