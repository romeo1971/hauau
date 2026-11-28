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
exports.reconcileSaleEvent = reconcileSaleEvent;
const admin = __importStar(require("firebase-admin"));
const campaignCartAmounts_1 = require("./campaignCartAmounts");
const marketWallet_1 = require("./marketWallet");
const idOf = (value) => typeof value === 'string' ? value : value === null || value === void 0 ? void 0 : value.id;
// An order may be partially refunded more than once. Allocate cumulative
// movements so the last refunded cent reconciles with the original purchase.
async function splitEuroMovement(route, row, weights) {
    if (row.currency !== 'eur' || !Number.isSafeInteger(row.amount) || !Number.isSafeInteger(row.fee))
        throw Error('Invalid euro settlement');
    return route.firestore.runTransaction(async (tx) => {
        const allocation = route.collection('allocations').doc(row.id);
        const [previous, order] = await tx.getAll(allocation, route);
        if (previous.exists)
            return previous.get('shares');
        const before = Number(order.get('grossChange') || 0), after = before + row.amount;
        const prior = (0, campaignCartAmounts_1.splitCartAmount)(before, weights);
        const shares = (0, campaignCartAmounts_1.splitCartAmount)(after, weights).map((n, i) => n - prior[i]);
        tx.create(allocation, { shares, amount: row.amount, fee: row.fee, currency: row.currency });
        tx.update(route, { grossChange: after, processingChange: admin.firestore.FieldValue.increment(shares[shares.length - 1]),
            stripeFeeChange: admin.firestore.FieldValue.increment(row.fee) });
        return shares;
    });
}
async function applyMovements(route, amounts, refund) {
    const settlement = (await route.get()).data();
    const parts = settlement === null || settlement === void 0 ? void 0 : settlement.cartLines;
    if (parts === null || parts === void 0 ? void 0 : parts.length) {
        const weights = parts.map(line => line.weight);
        const shares = [];
        if (settlement === null || settlement === void 0 ? void 0 : settlement.processingCents) {
            for (const row of amounts)
                shares.push(await splitEuroMovement(route, row, [...weights, settlement.processingCents]));
        }
        for (let i = 0; i < parts.length; i++) {
            const adjusted = amounts.map((row, k) => {
                var _a, _b;
                return ({ ...row, amount: (_b = (_a = shares[k]) === null || _a === void 0 ? void 0 : _a[i]) !== null && _b !== void 0 ? _b : (0, campaignCartAmounts_1.splitCartAmount)(row.amount, weights)[i],
                    fee: (settlement === null || settlement === void 0 ? void 0 : settlement.processingCents) ? 0 : (0, campaignCartAmounts_1.splitCartAmount)(row.fee, weights)[i] });
            });
            await applyMovements(route.collection('lines').doc(parts[i].id), adjusted, refund);
        }
        return;
    }
    const unique = [...new Map(amounts.map(row => [row.id, row])).values()];
    if (!unique.length)
        return;
    if (unique.some(row => row.currency !== 'eur' || !Number.isSafeInteger(row.amount) || !Number.isSafeInteger(row.fee))) {
        throw Error('Non-EUR or invalid seller settlement');
    }
    await route.firestore.runTransaction(async (tx) => {
        var _a, _b;
        const original = (await tx.get(route)).data();
        if (!original)
            throw Error('Sale settlement not recorded');
        const seller = route.firestore.collection('users').doc(original.sellerId);
        const sale = seller.collection('sales').doc(original.saleId);
        const movements = unique.map(row => route.collection('movements').doc(row.id));
        const [account, ...prior] = await tx.getAll(seller, ...movements);
        if (!account.exists)
            throw Error('Seller account unavailable');
        const fresh = unique.filter((_, i) => !prior[i].exists);
        if (!fresh.length)
            return;
        let grossChange = original.grossChange, refundFee = original.refundFee;
        const now = admin.firestore.FieldValue.serverTimestamp();
        for (const row of fresh) {
            grossChange += row.amount;
            if (refund)
                refundFee += row.fee;
            tx.create(route.collection('movements').doc(row.id), { source: (_a = idOf(row.source)) !== null && _a !== void 0 ? _a : null,
                amount: row.amount, stripeFee: row.fee, kind: row.type, createdAt: now });
        }
        const retained = Math.max(0, Math.min(original.gross, original.gross + grossChange));
        const platformFee = (0, marketWallet_1.mediaCommission)(retained, (_b = original.minimumFeeCents) !== null && _b !== void 0 ? _b : 0);
        const net = retained - platformFee - original.saleFee - refundFee;
        const correction = net - original.net;
        tx.update(route, { grossChange, refundFee, net });
        const reversedGross = original.gross - retained;
        tx.update(sale, { settlementStatus: !retained ? 'reversed' : reversedGross ? 'adjusted' : 'settled',
            reversedGrossCents: reversedGross, adjustedPlatformFeeCents: platformFee, adjustedStripeFeeCents: original.saleFee + refundFee,
            sellerEarnings: net / 100, updatedAt: now });
        if (correction) {
            const funds = (0, marketWallet_1.postSellerFunds)(account.data(), correction);
            tx.update(seller, { ...funds.changes, totalEarnings: admin.firestore.FieldValue.increment(correction / 100) });
            tx.create(seller.collection('transactions').doc('adj_' + fresh[0].id + (route.parent.id === 'lines' ? '_' + route.id : '')), { type: 'wallet_adjustment',
                action: correction < 0 ? 'sale_reversal' : 'sale_reinstated', credits: funds.walletDelta, creditUnit: 'cent',
                sellerAdjustmentCents: correction, saleId: original.saleId, userId: seller.id, status: 'completed', createdAt: now });
        }
    });
}
async function applyRefund(stripe, route, id) {
    const refund = await stripe.refunds.retrieve(id, { expand: ['balance_transaction', 'failure_balance_transaction'] });
    if (idOf(refund.charge) !== route.id)
        throw Error('Refund charge mismatch');
    const amounts = [refund.balance_transaction, refund.failure_balance_transaction].filter((row) => typeof row === 'object' && row !== null);
    if (refund.status === 'succeeded' && !refund.balance_transaction)
        throw Error('Refund settlement pending');
    if (refund.status === 'failed' && refund.balance_transaction && !refund.failure_balance_transaction)
        throw Error('Refund reversal pending');
    await applyMovements(route, amounts, true);
}
async function applyDispute(stripe, route, id) {
    const dispute = await stripe.disputes.retrieve(id);
    if (idOf(dispute.charge) !== route.id)
        throw Error('Dispute charge mismatch');
    await applyMovements(route, dispute.balance_transactions, false);
}
/** Both supported signed webhook endpoints share the same immutable movement IDs.
 * A reversal may arrive before its checkout webhook, in which case Stripe retries. */
async function reconcileSaleEvent(event, stripe) {
    var _a, _b, _c;
    const object = event.data.object;
    let charge;
    if (object.object === 'refund')
        charge = idOf(object.charge);
    else if (object.object === 'dispute')
        charge = idOf(object.charge);
    else if (event.type === 'charge.refunded')
        charge = event.data.object.id;
    if (!charge)
        return;
    const db = admin.firestore(), route = db.collection('mediaChargeSettlements').doc(charge);
    if (!(await route.get()).exists) {
        const intent = 'payment_intent' in object ? idOf(object.payment_intent) : undefined;
        if (!intent)
            return;
        const session = (await stripe.checkout.sessions.list({ payment_intent: intent, limit: 1 })).data[0];
        const orderKey = (_a = session === null || session === void 0 ? void 0 : session.metadata) === null || _a === void 0 ? void 0 : _a.orderKey;
        if (((_b = session === null || session === void 0 ? void 0 : session.metadata) === null || _b === void 0 ? void 0 : _b.type) === 'campaign_cart' && orderKey) {
            const cart = await db.collection('campaignMediaOrders').doc(orderKey).get();
            if (!cart.exists || ['refunding', 'refunded'].includes(cart.get('state')))
                return;
            throw Error('Awaiting cart settlement');
        }
        if (((_c = session === null || session === void 0 ? void 0 : session.metadata) === null || _c === void 0 ? void 0 : _c.type) !== 'media_purchase' || !orderKey)
            return;
        const order = await db.collection('mediaCheckoutOrders').doc(orderKey).get();
        if (!order.exists || !order.get('deliveryConsent') || order.get('duplicate'))
            return;
        if (!(await route.get()).exists)
            throw Error('Awaiting original media purchase');
    }
    if (object.object === 'refund')
        await applyRefund(stripe, route, object.id);
    else if (object.object === 'dispute')
        await applyDispute(stripe, route, object.id);
    else {
        for await (const refund of stripe.refunds.list({ charge, limit: 100 }))
            await applyRefund(stripe, route, refund.id);
    }
}
//# sourceMappingURL=mediaSettlementAdjustments.js.map