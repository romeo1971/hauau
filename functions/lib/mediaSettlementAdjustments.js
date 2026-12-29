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
exports.reconcilePackageRefund = reconcilePackageRefund;
exports.reconcileSaleEvent = reconcileSaleEvent;
const admin = __importStar(require("firebase-admin"));
const campaignCartAmounts_1 = require("./campaignCartAmounts");
const marketWallet_1 = require("./marketWallet");
const centWallet_1 = require("./centWallet");
const stripeEnvironment_1 = require("./stripeEnvironment");
const mediaConnectSettlement_1 = require("./mediaConnectSettlement");
const mediaDuplicatePayment_1 = require("./mediaDuplicatePayment");
const mediaDirectAdjustments_1 = require("./mediaDirectAdjustments");
const mediaPlatformCartAdjustments_1 = require("./mediaPlatformCartAdjustments");
const billingAdjustmentReviews_1 = require("./billingAdjustmentReviews");
const idOf = (value) => typeof value === 'string' ? value : value === null || value === void 0 ? void 0 : value.id;
// An order may be partially refunded more than once. Allocate cumulative
// movements so the last refunded cent reconciles with the original purchase.
async function splitEuroMovement(route, row, weights, processing) {
    if (row.currency !== 'eur' || !Number.isSafeInteger(row.amount) || !Number.isSafeInteger(row.fee))
        throw Error('Invalid euro settlement');
    return route.firestore.runTransaction(async (tx) => {
        const allocation = route.collection('allocations').doc(row.id);
        const [previous, order] = await tx.getAll(allocation, route);
        if (previous.exists)
            return { shares: previous.get('shares'), fees: previous.get('fees') };
        const before = Number(order.get('grossChange') || 0), after = before + row.amount;
        const prior = (0, campaignCartAmounts_1.splitCartAmount)(before, weights);
        const shares = (0, campaignCartAmounts_1.splitCartAmount)(after, weights).map((n, i) => n - prior[i]);
        const feeBefore = Number(order.get('stripeFeeChange') || 0), priorFees = (0, campaignCartAmounts_1.splitCartAmount)(feeBefore, weights);
        const fees = (0, campaignCartAmounts_1.splitCartAmount)(feeBefore + row.fee, weights).map((n, i) => n - priorFees[i]);
        tx.create(allocation, { shares, fees, amount: row.amount, fee: row.fee, currency: row.currency });
        tx.update(route, { grossChange: after, ...(processing && { processingChange: admin.firestore.FieldValue.increment(shares[shares.length - 1]) }),
            stripeFeeChange: admin.firestore.FieldValue.increment(row.fee) });
        return { shares, fees };
    });
}
async function applyMovements(route, amounts, refund, confirmedGhostRefund = 0) {
    const settlement = (await route.get()).data();
    const parts = settlement === null || settlement === void 0 ? void 0 : settlement.cartLines;
    if (parts === null || parts === void 0 ? void 0 : parts.length) {
        const weights = parts.map(line => line.weight);
        const allocated = [];
        if ((settlement === null || settlement === void 0 ? void 0 : settlement.processingCents) || (settlement === null || settlement === void 0 ? void 0 : settlement.connectSettlementVersion) === 1)
            for (const row of amounts)
                allocated.push(await splitEuroMovement(route, row, (settlement === null || settlement === void 0 ? void 0 : settlement.processingCents) ? [...weights, settlement.processingCents] : weights, !!(settlement === null || settlement === void 0 ? void 0 : settlement.processingCents)));
        for (let i = 0; i < parts.length; i++) {
            const adjusted = amounts.map((row, k) => {
                var _a, _b, _c, _d, _e;
                return ({ ...row, amount: (_b = (_a = allocated[k]) === null || _a === void 0 ? void 0 : _a.shares[i]) !== null && _b !== void 0 ? _b : (0, campaignCartAmounts_1.splitCartAmount)(row.amount, weights)[i],
                    fee: (settlement === null || settlement === void 0 ? void 0 : settlement.processingCents) ? 0 : (_e = (_d = (_c = allocated[k]) === null || _c === void 0 ? void 0 : _c.fees) === null || _d === void 0 ? void 0 : _d[i]) !== null && _e !== void 0 ? _e : (0, campaignCartAmounts_1.splitCartAmount)(row.fee, weights)[i] });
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
        var _a, _b, _c, _d, _e;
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
        // A succeeded update can arrive after the provisional balance movement, or
        // after an earlier partial refund. Never grant a new copy after full refund.
        if (original.notBefore && confirmedGhostRefund > 0 && confirmedGhostRefund === original.gross &&
            original.buyerAccessRevoked !== true)
            tx.update(route, { buyerAccessRevoked: true });
        if (!fresh.length)
            return;
        const connect = original.payoutMethod === 'stripe_connect';
        let grossChange = original.grossChange, refundFee = original.refundFee;
        const now = admin.firestore.FieldValue.serverTimestamp();
        for (const row of fresh) {
            grossChange += row.amount;
            if (refund || connect)
                refundFee += row.fee;
            tx.create(route.collection('movements').doc(row.id), { source: (_a = idOf(row.source)) !== null && _a !== void 0 ? _a : null,
                amount: row.amount, stripeFee: row.fee, kind: row.type, createdAt: now });
        }
        const retained = Math.max(0, Math.min(original.gross, original.gross + grossChange));
        const platformFee = original.notBefore && retained ? Math.ceil(Math.max(((_b = original.minimumFeeCents) !== null && _b !== void 0 ? _b : 0) * 10000, retained * original.commissionBps) / 10000) : (0, marketWallet_1.mediaCommission)(retained, (_c = original.minimumFeeCents) !== null && _c !== void 0 ? _c : 0, original.commissionBps);
        // Payment reversals alone are not a licensor credit note.
        const reserve = (_d = original.licenseReserveCents) !== null && _d !== void 0 ? _d : 0;
        const tax = original.merchantTaxCents ? Math.round(original.merchantTaxCents * retained / original.gross) : 0;
        const net = retained - platformFee - original.saleFee - refundFee - reserve - tax;
        const correction = net - original.net;
        tx.update(route, { grossChange, refundFee, net });
        const reversedGross = original.gross - retained;
        tx.update(sale, { settlementStatus: !retained ? 'reversed' : reversedGross ? 'adjusted' : 'settled',
            reversedGrossCents: reversedGross, adjustedPlatformFeeCents: platformFee, adjustedStripeFeeCents: original.saleFee + refundFee,
            ...(original.merchantTaxCents != null && { adjustedMerchantTaxCents: tax }),
            adjustedLicenseReserveCents: reserve, netCents: net, sellerEarnings: net / 100, updatedAt: now });
        if (correction) {
            if (connect) {
                tx.update((0, mediaConnectSettlement_1.connectTransferRef)(seller.id, original.saleId), { targetNet: net, nextAttemptAt: Date.now() });
                tx.update(sale, { transferStatus: 'pending', uncoveredCents: Math.max(0, -net) });
            }
            const funds = connect ? null : (0, marketWallet_1.postSellerFunds)(account.data(), correction);
            tx.update(seller, { ...funds === null || funds === void 0 ? void 0 : funds.changes, totalEarnings: admin.firestore.FieldValue.increment(correction / 100) });
            tx.create(seller.collection('transactions').doc('adj_' + fresh[0].id + (route.parent.id === 'lines' ? '_' + route.id : '')), { type: connect ? 'media_connect_adjustment' : 'wallet_adjustment',
                action: correction < 0 ? 'sale_reversal' : 'sale_reinstated', credits: (_e = funds === null || funds === void 0 ? void 0 : funds.walletDelta) !== null && _e !== void 0 ? _e : 0, creditUnit: 'cent',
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
    const sale = await route.get();
    if (sale.get('platformBasket'))
        return (0, mediaPlatformCartAdjustments_1.platformCartAdjustment)(route, refund, amounts);
    let confirmed = 0;
    if (sale.get('notBefore') && refund.status === 'succeeded' && !sale.get('buyerAccessRevoked')) {
        if (!amounts.length)
            throw Error('GHOST balance movement pending');
        const seen = new Set();
        for await (const part of stripe.refunds.list({ charge: route.id, limit: 100 })) {
            if (part.status !== 'succeeded' || seen.has(part.id))
                continue;
            if (idOf(part.charge) !== route.id || part.currency !== 'eur' || !Number.isSafeInteger(part.amount) || part.amount <= 0)
                throw Error('GHOST refund mismatch');
            confirmed += part.amount;
            seen.add(part.id);
        }
        if (!seen.has(id) || confirmed > sale.get('gross'))
            throw Error('GHOST refund total pending');
    }
    await applyMovements(route, amounts, true, confirmed);
}
async function applyDispute(stripe, route, id) {
    const dispute = await stripe.disputes.retrieve(id);
    if (idOf(dispute.charge) !== route.id)
        throw Error('Dispute charge mismatch');
    if ((await route.get()).get('platformBasket'))
        await (0, mediaPlatformCartAdjustments_1.platformCartAdjustment)(route, dispute, dispute.balance_transactions);
    else
        await applyMovements(route, dispute.balance_transactions, false);
}
// Both signed webhooks can see the same refund. Reading the same receipt and
// refund record as checkout serializes a refund that arrives before booking.
async function reconcilePackageRefund(session, charge) {
    const md = session.metadata;
    if ((md === null || md === void 0 ? void 0 : md.type) !== 'credits_purchase' || session.mode !== 'payment' ||
        !md.userId || md.userId.includes('/') || session.client_reference_id !== md.userId ||
        !/^cs_[A-Za-z0-9_]+$/.test(session.id) || !charge.paid || !charge.refunded ||
        !charge.amount || charge.amount_refunded !== charge.amount ||
        session.amount_total !== charge.amount || session.currency !== charge.currency ||
        !charge.payment_intent || idOf(session.payment_intent) !== idOf(charge.payment_intent))
        return;
    const db = admin.firestore(), user = db.collection('users').doc(md.userId);
    const transactions = user.collection('transactions');
    const adjustment = transactions.doc('adj_refund_' + session.id);
    const review = db.collection('creditBookingReviews').doc(adjustment.id);
    const awaiting = await db.runTransaction(async (tx) => {
        const [receipt, prior, pending, profile] = await tx.getAll(transactions.doc(session.id), adjustment, review, user);
        if (prior.exists) {
            if (prior.get('type') !== 'wallet_adjustment' || prior.get('action') !== 'package_refund' ||
                prior.get('userId') !== user.id || prior.get('stripeSessionId') !== session.id ||
                prior.get('chargeId') !== charge.id)
                throw Error('Package adjustment mismatch');
            return false;
        }
        if (pending.exists && pending.get('reason') !== 'refund_before_booking')
            return false;
        const stamp = admin.firestore.FieldValue.serverTimestamp();
        const audit = { userId: user.id, stripeSessionId: session.id, chargeId: charge.id, createdAt: stamp };
        const intent = idOf(charge.payment_intent);
        if (pending.exists && (pending.get('userId') !== user.id || pending.get('stripeSessionId') !== session.id ||
            pending.get('chargeId') !== charge.id || pending.get('paymentIntent') !== intent ||
            pending.get('amount') !== charge.amount || pending.get('currency') !== charge.currency))
            throw Error('Package refund binding mismatch');
        if (!receipt.exists && ['2', '3'].includes(md.bookingVersion)) {
            if (!pending.exists)
                tx.create(review, { ...audit, sessionId: session.id, paymentIntent: intent,
                    amount: charge.amount, currency: charge.currency, reason: 'refund_before_booking' });
            return true;
        }
        const cents = receipt.get('credits') * (receipt.get('creditUnit') === 'cent' ? 1 : 10);
        const data = profile.data();
        const matches = receipt.exists && receipt.get('type') === 'credit_purchase' &&
            receipt.get('userId') === user.id && receipt.get('stripeSessionId') === session.id &&
            receipt.get('status') === 'completed' && receipt.get('paymentIntent') &&
            idOf(receipt.get('paymentIntent')) === idOf(charge.payment_intent) &&
            receipt.get('currency') === charge.currency && receipt.get('amount') === charge.amount &&
            receipt.get('credits') === Number(md.credits) && Number.isSafeInteger(cents) && cents > 0;
        if (!matches || !data || (0, centWallet_1.walletAmount)(data) - (0, marketWallet_1.earnedBalance)(data) < cents ||
            (0, centWallet_1.walletAmount)(data, 'creditsPurchased') < cents) {
            // No automatic debit of seller earnings or an ambiguous historical wallet.
            const reason = matches ? 'refund_balance_review' : 'refund_receipt_review';
            if (pending.exists)
                tx.update(review, { reason });
            else
                tx.create(review, { ...audit, sessionId: session.id, reason });
            if (receipt.get('type') === 'credit_purchase' && receipt.get('stripeSessionId') === session.id &&
                receipt.get('status') === 'completed')
                tx.update(receipt.ref, { packageRefundStatus: 'refund_review' });
            return false;
        }
        tx.update(user, (0, centWallet_1.walletChanges)(data, { credits: -cents, creditsPurchased: -cents }));
        tx.create(adjustment, { ...audit, type: 'wallet_adjustment', action: 'package_refund',
            status: 'refunded', credits: -cents, creditUnit: 'cent' });
        tx.update(receipt.ref, { packageRefundStatus: 'refunded', refundAdjustment: adjustment.id, refundedAt: stamp });
        if (pending.exists)
            tx.update(review, { resolvedAt: stamp });
        return false;
    });
    if (awaiting) {
        // The marker is already committed. A concurrent browser return observes it
        // even if this worker stops here and Stripe never repeats the refund.
        if (session.status !== 'complete' || session.payment_status !== 'paid')
            throw Error('Awaiting package booking');
        await (await Promise.resolve().then(() => __importStar(require('./stripeCheckout')))).settleCreditsShopSession(session);
    }
}
async function reconcileSaleEvent(event, stripe) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l;
    const object = event.data.object;
    const account = event.account;
    if (object.object === 'refund' && ((_a = object.metadata) === null || _a === void 0 ? void 0 : _a.musicSessionId)) {
        if (account) {
            const db = admin.firestore(), id = object.metadata.musicSessionId;
            const receipts = await Promise.all([db.collection('mediaCheckoutOrders').where('sessionId', '==', id).limit(1).get(),
                db.collection('campaignMediaOrders').where('session', '==', id).limit(1).get()]);
            if (!receipts.some(q => { var _a; return ((_a = q.docs[0]) === null || _a === void 0 ? void 0 : _a.get('stripeAccount')) === account; }))
                return;
        }
        const cart = await (0, mediaDuplicatePayment_1.syncSignedMusicRefund)(stripe, object, account);
        if (cart)
            await (await Promise.resolve().then(() => __importStar(require('./campaignCart')))).updateCartMusicRefund(cart, stripe, account);
        return;
    }
    let charge;
    if (object.object === 'refund')
        charge = idOf(object.charge);
    else if (object.object === 'dispute')
        charge = idOf(object.charge);
    else if (event.type === 'charge.refunded')
        charge = event.data.object.id;
    else if (object.object === 'application_fee' && event.type === 'application_fee.refunded')
        charge = idOf(object.charge);
    else if (object.object === 'fee_refund' && event.type === 'application_fee.refund.updated') {
        const feeId = idOf(object.fee);
        if (feeId)
            charge = idOf((await stripe.applicationFees.retrieve(feeId)).charge);
    }
    if (!charge)
        return;
    const db = admin.firestore(), route = db.collection('mediaChargeSettlements').doc(charge);
    const stored = await route.get();
    if (stored.exists && stored.get('payoutMethod') === 'stripe_direct') {
        const appEvent = object.object === 'application_fee' || object.object === 'fee_refund';
        const connected = stored.get('stripeAccount');
        if (!connected || account !== connected && !(appEvent && !account))
            return;
        await (0, mediaDirectAdjustments_1.reconcileDirectCharge)(stripe, route, connected, event);
        return;
    }
    if (object.object === 'application_fee' || object.object === 'fee_refund')
        return;
    if (stored.exists && account)
        return;
    if (!stored.exists) {
        const intent = (_b = ('payment_intent' in object ? idOf(object.payment_intent) : undefined)) !== null && _b !== void 0 ? _b : (!account ? idOf((await stripe.charges.retrieve(charge)).payment_intent) : undefined);
        if (!intent)
            return;
        const session = (await stripe.checkout.sessions.list({ payment_intent: intent, limit: 1 }, account ? { stripeAccount: account } : undefined)).data[0];
        if (!account && ((_c = session === null || session === void 0 ? void 0 : session.metadata) === null || _c === void 0 ? void 0 : _c.type) === 'hauau_promotion') {
            await (await Promise.resolve().then(() => __importStar(require('./campaignPayments')))).reconcilePromotionEvent(event, stripe, session, charge);
            return;
        }
        if (!account && (!session || session.mode === 'subscription')) {
            await (0, billingAdjustmentReviews_1.reviewInvoiceAdjustment)(stripe, event, intent, charge);
            return;
        }
        if (!account && ((_d = session === null || session === void 0 ? void 0 : session.metadata) === null || _d === void 0 ? void 0 : _d.type) === 'storage_subscription' && session.metadata.plan === 'year') {
            if (await (0, stripeEnvironment_1.ownsStripeSession)(session, stripe))
                await (0, billingAdjustmentReviews_1.reviewYearAdjustment)(stripe, event, session, charge);
            return;
        }
        if (!account && ((_e = session === null || session === void 0 ? void 0 : session.metadata) === null || _e === void 0 ? void 0 : _e.type) === 'credits_purchase' && object.object === 'dispute') {
            if (await (0, stripeEnvironment_1.ownsStripeSession)(session, stripe))
                await (0, billingAdjustmentReviews_1.reviewPackageDispute)(stripe, event, session, charge);
            return;
        }
        if (!account && ((_f = session === null || session === void 0 ? void 0 : session.metadata) === null || _f === void 0 ? void 0 : _f.type) === 'credits_purchase' &&
            (event.type === 'charge.refunded' || object.object === 'refund' && object.status === 'succeeded')) {
            if (await (0, stripeEnvironment_1.ownsStripeSession)(session, stripe)) {
                const current = await stripe.charges.retrieve(charge);
                if (current.refunded) {
                    let confirmed = 0;
                    for await (const refund of stripe.refunds.list({ charge, limit: 100 })) {
                        if (refund.status === 'succeeded' && refund.currency === current.currency)
                            confirmed += refund.amount;
                    }
                    if (confirmed !== current.amount)
                        throw Error('Package refund pending');
                    await reconcilePackageRefund(session, current);
                }
            }
            return;
        }
        const orderKey = (_g = session === null || session === void 0 ? void 0 : session.metadata) === null || _g === void 0 ? void 0 : _g.orderKey;
        if (((_h = session === null || session === void 0 ? void 0 : session.metadata) === null || _h === void 0 ? void 0 : _h.type) === 'campaign_cart' && orderKey) {
            const cart = await db.collection('campaignMediaOrders').doc(orderKey).get();
            if (!cart.exists || cart.get('stripeAccount') !== account || account && cart.get('session') !== session.id ||
                ['refunding', 'refunded', 'review'].includes(cart.get('state')))
                return;
            throw Error('Awaiting cart settlement');
        }
        if (((_j = session === null || session === void 0 ? void 0 : session.metadata) === null || _j === void 0 ? void 0 : _j.type) === 'ghost_cash' && orderKey) {
            const order = await db.collection('ghostCashOrders').doc(orderKey).get();
            if (order.exists && order.get('state') === 'pending')
                throw Error('Awaiting GHOST settlement');
            return;
        }
        if (((_k = session === null || session === void 0 ? void 0 : session.metadata) === null || _k === void 0 ? void 0 : _k.type) !== 'media_purchase')
            return;
        if (object.object === 'refund' && ((_l = object.metadata) === null || _l === void 0 ? void 0 : _l.mediaSessionId) === session.id) {
            await (0, mediaDuplicatePayment_1.syncDuplicateRefund)(stripe, session, object, account);
            return;
        }
        if (!orderKey)
            return;
        const order = await db.collection('mediaCheckoutOrders').doc(orderKey).get();
        if (!order.exists || order.get('stripeAccount') !== account || account && order.get('sessionId') !== session.id ||
            !order.get('deliveryConsent') || order.get('duplicate') || order.get('settlementReview') === 'music_review')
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