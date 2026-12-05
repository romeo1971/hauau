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
exports.roundedSaleFees = roundedSaleFees;
exports.allocatedFeeBreakdown = allocatedFeeBreakdown;
exports.allocateCreditCartFees = allocateCreditCartFees;
exports.registerDirectFeeBasket = registerDirectFeeBasket;
exports.reserveDirectFees = reserveDirectFees;
exports.releaseDirectFees = releaseDirectFees;
exports.consumeDirectFees = consumeDirectFees;
exports.refundApplicationFeeTo = refundApplicationFeeTo;
exports.settleDirectFees = settleDirectFees;
exports.foreignSaleFees = foreignSaleFees;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const campaignCartAmounts_1 = require("./campaignCartAmounts");
const mediaMusicLicense_1 = require("./mediaMusicLicense");
const mediaReferenceRates_1 = require("./mediaReferenceRates");
const mediaBasketAmounts_1 = require("./mediaBasketAmounts");
const ref = (key) => admin.firestore().collection('mediaDirectFeeReservations').doc(key);
const ticks = 10000; // millionths of a euro per cent
const now = () => admin.firestore.FieldValue.serverTimestamp();
const objectId = (value) => typeof value === 'string' ? value : value === null || value === void 0 ? void 0 : value.id;
function roundedSaleFees(gross, liability = 0, minimum = 7, bps = 1000) {
    const commissionExactMicros = gross === 0 ? 0 : Math.max(minimum * ticks, gross * bps);
    if ([gross, liability, minimum, bps, commissionExactMicros].some(v => !Number.isSafeInteger(v) || v < 0))
        throw Error('Invalid fee basis');
    const commissionCents = Math.ceil(commissionExactMicros / ticks), licenseCents = Math.ceil(liability / ticks);
    const commissionRoundingMicros = commissionCents * ticks - commissionExactMicros, licenseRoundingMicros = licenseCents * ticks - liability;
    return { commissionCents, licenseCents, commissionExactMicros, licenseLiabilityMicros: liability, commissionRoundingMicros,
        licenseRoundingMicros, roundingRevenueMicros: commissionRoundingMicros + licenseRoundingMicros };
}
function allocatedFeeBreakdown(basis, commissionMinor, royaltyMicros, licenseCents, euroCentsPerUnit) {
    const commissionExactMicros = Math.round(basis / 100000000 * euroCentsPerUnit * ticks);
    const commissionRoundingMicros = Math.round(commissionMinor * euroCentsPerUnit * ticks) - commissionExactMicros;
    const licenseRoundingMicros = licenseCents * ticks - royaltyMicros;
    return { commissionCents: Math.round(commissionMinor * euroCentsPerUnit), licenseCents, commissionExactMicros, licenseLiabilityMicros: royaltyMicros,
        commissionRoundingMicros, licenseRoundingMicros, roundingRevenueMicros: commissionRoundingMicros + licenseRoundingMicros };
}
function allocateCreditCartFees(lines) {
    const group = (0, mediaBasketAmounts_1.basketGroupFees)((0, mediaBasketAmounts_1.initialBasketProgress)(), 'eur', lines, lines.map(() => 0));
    return new Map(lines.map((l, i) => [l.id, allocatedFeeBreakdown(group.basis[i], group.commission[i], 0, 0, 1)]));
}
const basketRef = (id) => admin.firestore().collection('mediaDirectFeeBaskets').doc(id);
async function registerDirectFeeBasket(tx, id, input) {
    if (!/^[a-f0-9]{64}$/.test(id) || !input.groups.length || new Set(input.groups.map(g => g.id)).size !== input.groups.length)
        throw Error('Invalid checkout basket');
    const saved = await tx.get(basketRef(id));
    if (saved.exists) {
        if (JSON.stringify(saved.get('groups').map((g) => [g.id, g.sellerId, g.account, g.currency, g.lines.map(l => [l.id, l.amountMinor])])) !==
            JSON.stringify(input.groups.map(g => [g.id, g.sellerId, g.account, g.currency, g.lines.map(l => [l.id, l.amountMinor])])))
            throw Error('Basket quote changed');
        return;
    }
    const currencies = [...new Set(input.groups.map(g => g.currency))].filter(c => c !== 'eur');
    const referenceRates = Object.fromEntries(await Promise.all(currencies.map(async (c) => [c, await (0, mediaReferenceRates_1.mediaReferenceRate)(c)])));
    tx.create(saved.ref, { groups: input.groups, referenceRates, completed: 0, progress: (0, mediaBasketAmounts_1.initialBasketProgress)(), paid: [], createdAt: now() });
}
/** Freeze the quote in the same transaction that opens the checkout. No cross-sale carry exists. */
async function reserveDirectFees(tx, input) {
    var _a, _b, _c, _d;
    const { orderKey, sellerId, account, currency } = input;
    if (!/^[a-f0-9]{64}$/.test(orderKey) || !/^acct_[a-z\d_]+$/i.test(account) || !sellerId || !input.lines.length ||
        !/^[a-z]{3}$/.test(currency) || new Set(input.lines.map(l => l.id)).size !== input.lines.length)
        throw Error('Invalid direct checkout');
    const doc = await tx.get(ref(orderKey));
    const prior = doc.data();
    const basket = input.basket ? await tx.get(basketRef(input.basket.id)) : null;
    if (basket) {
        const group = (_a = basket.get('groups')) === null || _a === void 0 ? void 0 : _a[basket.get('completed')];
        if (!group || group.id !== orderKey || input.basket.group !== group.id || group.sellerId !== sellerId || group.account !== account ||
            group.currency !== currency || group.lines.length !== input.lines.length || group.lines.some((l, i) => l.id !== input.lines[i].id || l.amountMinor !== input.lines[i].amountMinor))
            throw new https_1.HttpsError('failed-precondition', 'Warenkorb oder Zahlungsreihenfolge hat sich geändert.');
    }
    const before = (_b = basket === null || basket === void 0 ? void 0 : basket.get('progress')) !== null && _b !== void 0 ? _b : (0, mediaBasketAmounts_1.initialBasketProgress)();
    const frozenRate = (_c = prior === null || prior === void 0 ? void 0 : prior.referenceRate) !== null && _c !== void 0 ? _c : (_d = basket === null || basket === void 0 ? void 0 : basket.get('referenceRates')) === null || _d === void 0 ? void 0 : _d[currency];
    const rate = currency === 'eur' ? undefined : frozenRate !== null && frozenRate !== void 0 ? frozenRate : await (0, mediaReferenceRates_1.mediaReferenceRate)(currency);
    const lines = input.lines.map(({ id, amountMinor, musicLicense }) => {
        if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || !id)
            throw Error('Invalid direct line');
        if (musicLicense && (currency !== 'eur' || musicLicense.grossCents !== amountMinor || musicLicense.sellerId !== sellerId))
            throw Error('Music terms do not match fee quote');
        // Tax-inclusive gross gives the upper limit before Checkout learns the billing address.
        const maxRoyaltyMicros = musicLicense ? (0, mediaMusicLicense_1.maxMusicRoyaltyMicros)(musicLicense, amountMinor) : 0;
        const fee = roundedSaleFees(amountMinor, maxRoyaltyMicros);
        return { id, amountMinor, maxRoyaltyMicros, licenseMinor: fee.licenseCents, commissionMinor: rate ? (0, mediaReferenceRates_1.fxFeeBasis)(amountMinor, rate).minor : fee.commissionCents,
            ...(musicLicense && { declarationId: musicLicense.declarationId, sourceVersion: musicLicense.sourceVersion }) };
    });
    const usesBasket = (prior === null || prior === void 0 ? void 0 : prior.feePolicy) !== 'ceil-v1';
    if (usesBasket) {
        const shares = (0, mediaBasketAmounts_1.basketGroupFees)(before, currency, lines, lines.map(l => l.maxRoyaltyMicros), rate);
        lines.forEach((l, i) => { l.commissionMinor = shares.commission[i]; l.licenseMinor = shares.license[i]; });
    }
    const total = lines.reduce((n, l) => n + l.amountMinor, 0);
    const applicationFeeAmount = lines.reduce((n, l) => n + l.commissionMinor + l.licenseMinor, 0);
    if (applicationFeeAmount < 0 || applicationFeeAmount >= total)
        throw new https_1.HttpsError('failed-precondition', 'Der Kaufpreis deckt die Gebühren nicht.');
    const quote = { orderKey, sellerId, account, currency, lines, applicationFeeAmount, feePolicy: usesBasket ? 'basket-ceil-v2' : 'ceil-v1',
        ...(usesBasket && { before }), ...(input.basket && { basket: input.basket }), ...(rate && { referenceRate: rate }) };
    if (doc.exists) {
        const old = doc.data();
        if (old.state !== 'reserved' || old.account !== account || old.sellerId !== sellerId || old.currency !== currency ||
            old.lines.length !== lines.length || lines.some((l, i) => Object.entries(l).some(([k, v]) => old.lines[i][k] !== v)))
            throw Error('Direct fee reservation changed');
        return quote;
    }
    tx.create(doc.ref, { ...quote, state: 'reserved', createdAt: now() });
    return quote;
}
async function releaseDirectFees(tx, orderKey) {
    const doc = await tx.get(ref(orderKey));
    if (doc.get('state') === 'reserved')
        tx.update(doc.ref, { state: 'released', releasedAt: now() });
}
async function consumeDirectFees(tx, quote, settled) {
    var _a;
    const doc = await tx.get(ref(quote.orderKey));
    if (doc.get('state') === 'settled' && doc.get('settlement.chargeId') === settled.chargeId)
        return;
    if (doc.get('state') !== 'reserved' || doc.get('account') !== quote.account || doc.get('applicationFeeAmount') !== quote.applicationFeeAmount)
        throw Error('Direct fee reservation unavailable');
    if (quote.basket) {
        const basket = await tx.get(basketRef(quote.basket.id)), index = basket.get('completed'), group = (_a = basket.get('groups')) === null || _a === void 0 ? void 0 : _a[index];
        if (!settled.progress || (group === null || group === void 0 ? void 0 : group.id) !== quote.orderKey)
            throw Error('Basket settlement out of sequence');
        tx.update(basket.ref, { completed: index + 1, progress: settled.progress, paid: [...basket.get('paid'), { orderKey: quote.orderKey, chargeId: settled.chargeId }] });
    }
    tx.update(doc.ref, { state: 'settled', settledAt: now(), settlement: settled });
}
// Each action requests a cumulative amount. Persist the one outstanding Stripe request so two
// simultaneous refunds can never both send the same difference with different idempotency keys.
async function refundApplicationFeeTo(stripe, feeId, targetRefund) {
    var _a;
    if (!feeId && !targetRefund)
        return 0;
    const db = admin.firestore(), lock = db.collection('mediaDirectFeeCorrections').doc(feeId);
    for (let turn = 0; turn < 6; turn++) {
        const fee = await stripe.applicationFees.retrieve(feeId);
        if (!Number.isSafeInteger(targetRefund) || targetRefund < 0 || targetRefund > fee.amount)
            throw Error('Invalid application-fee correction');
        const plan = await db.runTransaction(async (tx) => {
            const state = await tx.get(lock);
            if (state.get('pending'))
                return state.get('pending');
            if (fee.amount_refunded >= targetRefund)
                return null;
            const pending = { from: fee.amount_refunded, to: targetRefund, key: 'media-app-fee-' + feeId + '-' + fee.amount_refunded + '-' + targetRefund };
            tx.set(lock, { pending }, { merge: true });
            return pending;
        });
        if (!plan)
            return fee.amount_refunded;
        let row;
        for await (const previous of stripe.applicationFees.listRefunds(feeId, { limit: 100 })) {
            if (((_a = previous.metadata) === null || _a === void 0 ? void 0 : _a.correction) === plan.key) {
                row = previous;
                break;
            }
        }
        if (!row) {
            const latest = await stripe.applicationFees.retrieve(feeId);
            if (latest.amount_refunded === plan.from)
                row = await stripe.applicationFees.createRefund(feeId, { amount: plan.to - plan.from,
                    metadata: { correction: plan.key } }, { idempotencyKey: plan.key });
            else if (latest.amount_refunded < plan.to)
                throw Error('Concurrent external application-fee refund requires reconciliation');
        }
        if (row && (objectId(row.fee) !== feeId || row.currency !== fee.currency || row.amount !== plan.to - plan.from))
            throw Error('Mismatched fee refund');
        await db.runTransaction(async (tx) => {
            const doc = await tx.get(lock);
            if (doc.get('pending.key') === plan.key)
                tx.update(lock, { pending: admin.firestore.FieldValue.delete(), updatedAt: now() });
        });
    }
    throw Error('Application-fee reconciliation pending');
}
/** Here only the actual connected charge, balance transaction and the platform's own ApplicationFee are accepted. */
async function settleDirectFees(stripe, quote, charge, balance, evidence) {
    var _a;
    const feeId = objectId(charge.application_fee);
    const total = quote.lines.reduce((n, l) => n + l.amountMinor, 0);
    if (!!feeId !== !!quote.applicationFeeAmount || !charge.paid || charge.amount !== total || charge.currency !== quote.currency || ((_a = charge.application_fee_amount) !== null && _a !== void 0 ? _a : 0) !== quote.applicationFeeAmount ||
        objectId(charge.balance_transaction) !== balance.id || balance.amount <= 0)
        throw Error('Awaiting confirmed direct charge and application fee');
    const fee = feeId ? await stripe.applicationFees.retrieve(feeId, { expand: ['balance_transaction'] }) :
        { id: '', currency: charge.currency, amount: 0, charge: charge.id, account: quote.account, livemode: charge.livemode };
    if (objectId(fee.charge) !== charge.id || objectId(fee.account) !== quote.account || fee.livemode !== charge.livemode || fee.amount < 0 ||
        fee.currency === quote.currency && fee.amount !== quote.applicationFeeAmount)
        throw Error('Application fee differs from checkout');
    const rate = quote.referenceRate;
    const euroCharge = charge.currency === 'eur' ? total : balance.currency === 'eur' ? balance.amount :
        rate ? Math.round(total * 100 / rate.minorUnits * 1000000 / rate.unitsPerEuroMicros) : 0;
    if (!Number.isSafeInteger(euroCharge) || euroCharge <= 0)
        throw Error('Awaiting an executed EUR conversion for the direct charge');
    const weights = quote.lines.map(l => l.amountMinor), gross = (0, campaignCartAmounts_1.splitCartAmount)(euroCharge, weights);
    const appCosts = balance.fee_details.filter(f => f.type === 'application_fee');
    if (quote.applicationFeeAmount && !appCosts.length || balance.fee_details.some(f => f.currency !== balance.currency) ||
        balance.fee_details.reduce((sum, f) => sum + f.amount, 0) !== balance.fee)
        throw Error('Awaiting direct charge fee breakdown');
    const providerFee = balance.fee - appCosts.reduce((n, f) => n + f.amount, 0);
    if (!Number.isSafeInteger(providerFee) || providerFee < 0)
        throw Error('Invalid payment processing fee');
    const stripeFees = (0, campaignCartAmounts_1.splitCartAmount)(Math.round(providerFee * euroCharge / balance.amount), weights);
    const feeMinorPerEuroCent = fee.currency === 'eur' ? 1 : fee.currency === charge.currency ? total / euroCharge :
        fee.currency === balance.currency ? balance.amount / euroCharge : fee.amount / (quote.applicationFeeAmount * euroCharge / total);
    const royalties = quote.lines.map(l => {
        const music = evidence && ('schema' in evidence && (0, mediaMusicLicense_1.isMusicLicenseSchema)(evidence.schema) ? evidence :
            evidence[l.id]);
        if (l.maxRoyaltyMicros > 0 && (!music || music.sellerId !== quote.sellerId || music.grossCents !== l.amountMinor ||
            music.declarationId !== l.declarationId || music.sourceVersion !== l.sourceVersion || music.royaltyMicros > l.maxRoyaltyMicros))
            throw Error('Awaiting confirmed royalty');
        return l.maxRoyaltyMicros ? music.royaltyMicros : 0;
    });
    const shares = quote.feePolicy === 'basket-ceil-v2' ? (0, mediaBasketAmounts_1.basketGroupFees)(quote.before, quote.currency, quote.lines, royalties, rate) : undefined;
    const lines = quote.lines.map((l, i) => {
        const fees = shares ? allocatedFeeBreakdown(shares.basis[i], shares.commission[i], royalties[i], shares.license[i], euroCharge / total) :
            rate ? foreignSaleFees(l.amountMinor, rate, euroCharge / total) : roundedSaleFees(gross[i], royalties[i]);
        return { ...fees, feePolicy: quote.feePolicy, id: l.id, grossCents: gross[i], stripeFeeCents: stripeFees[i], applicationFeeCents: fees.commissionCents + fees.licenseCents,
            feeCurrencyAdjustmentCents: 0, feeCurrencyAdjustmentMicros: 0, applicationFeeId: fee.id, orderKey: quote.orderKey, account: quote.account,
            chargeAmountMinor: l.amountMinor, chargeCurrency: charge.currency, commissionMinor: l.commissionMinor, ...(rate && { referenceRate: rate }),
            valuation: charge.currency === 'eur' ? 'presentment_eur' : balance.currency === 'eur' ? 'executed_stripe_rate' : 'ecb_reference' };
    });
    const expected = lines.reduce((n, l) => n + l.applicationFeeCents, 0);
    const target = rate ? fee.amount : Math.min(fee.amount, Math.round(expected * feeMinorPerEuroCent));
    const refunded = await refundApplicationFeeTo(stripe, fee.id, fee.amount - target);
    const retainedFeeMinor = fee.amount - refunded;
    const actual = (0, mediaBasketAmounts_1.allocateBasketUnits)(Math.round(retainedFeeMinor / feeMinorPerEuroCent), lines.map(l => l.applicationFeeCents).some(Boolean) ? lines.map(l => l.applicationFeeCents) : weights, quote.lines.map(l => l.id));
    lines.forEach((l, i) => {
        l.feeCurrencyAdjustmentCents = actual[i] - l.applicationFeeCents;
        l.applicationFeeCents = actual[i];
        l.feeCurrencyAdjustmentMicros = actual[i] * ticks - l.commissionExactMicros - l.licenseLiabilityMicros - l.roundingRevenueMicros;
    });
    return { feeId: fee.id, chargeId: charge.id, feeCurrency: fee.currency, initialFeeMinor: fee.amount, retainedFeeMinor, grossCents: euroCharge,
        feeMinorPerEuroCent, chargeMinor: total, balanceCurrency: balance.currency, balanceMinor: balance.amount, lines, ...(shares && { progress: shares.next }) };
}
function foreignSaleFees(minor, rate, eurCentsPerMinor) {
    const { basis, minor: fee } = (0, mediaReferenceRates_1.fxFeeBasis)(minor, rate), commissionExactMicros = Math.round(basis / 100000000 * eurCentsPerMinor * ticks);
    const commissionRoundingMicros = Math.round((fee - basis / 100000000) * eurCentsPerMinor * ticks);
    return { commissionCents: Math.round(fee * eurCentsPerMinor), licenseCents: 0, commissionExactMicros, licenseLiabilityMicros: 0,
        commissionRoundingMicros, licenseRoundingMicros: 0, roundingRevenueMicros: commissionRoundingMicros };
}
//# sourceMappingURL=mediaDirectFees.js.map