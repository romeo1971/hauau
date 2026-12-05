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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.reconcileMediaSellerTaxRefund = void 0;
exports.calculateCartMusicTax = calculateCartMusicTax;
exports.recordCartMusicTax = recordCartMusicTax;
exports.refundedLineTax = refundedLineTax;
exports.reverseCartMusicTax = reverseCartMusicTax;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v1/https");
const functions = __importStar(require("firebase-functions/v1"));
const stripe_1 = __importDefault(require("stripe"));
const mediaMusicLicense_1 = require("./mediaMusicLicense");
const stripeEnvironment_1 = require("./stripeEnvironment");
const review = () => new https_1.HttpsError('failed-precondition', 'Gebiet oder Steuernachweis der Musiklizenz prüfen.', { reason: 'music_review' });
const taxRecords = () => admin.firestore().collection('mediaSellerTaxTransactions');
/** One seller's registration and product tax code determine the tax included in their own works. */
async function calculateCartMusicTax(stripe, session, lines, paidAt) {
    var _a, _b, _c, _d;
    const groups = new Map();
    const address = (_a = session.customer_details) === null || _a === void 0 ? void 0 : _a.address;
    lines.forEach((line, index) => {
        var _a;
        const terms = line.musicLicense;
        if (!terms)
            return;
        if (!line.issuer || terms.taxAccount !== line.issuer || line.unit !== terms.grossCents || !(address === null || address === void 0 ? void 0 : address.country))
            throw review();
        const group = (_a = groups.get(line.issuer)) !== null && _a !== void 0 ? _a : new Map();
        group.set(String(index), (0, mediaMusicLicense_1.musicTermsForCountry)(terms, address.country, paidAt));
        groups.set(line.issuer, group);
    });
    const result = {};
    if (!groups.size)
        return result;
    if (session.status !== 'complete' || session.currency !== 'eur' || !(address === null || address === void 0 ? void 0 : address.country) ||
        session.amount_total !== lines.reduce((sum, line) => sum + line.unit, 0) ||
        ((_b = session.total_details) === null || _b === void 0 ? void 0 : _b.amount_discount) !== 0 || ((_d = (_c = session.total_details) === null || _c === void 0 ? void 0 : _c.amount_shipping) !== null && _d !== void 0 ? _d : 0) !== 0)
        throw review();
    const country = address.country;
    await Promise.all(Array.from(groups, async ([account, group]) => {
        var _a, _b;
        const options = { stripeAccount: account, idempotencyKey: 'media-tax-' + session.id + '-' + account };
        let calc;
        try {
            calc = await stripe.tax.calculations.create({ currency: 'eur', tax_date: Math.floor(paidAt / 1000),
                customer_details: { address_source: 'billing', address: { country, ...(address.postal_code && { postal_code: address.postal_code }), ...(address.state && { state: address.state }),
                        ...(address.city && { city: address.city }), ...(address.line1 && { line1: address.line1 }), ...(address.line2 && { line2: address.line2 }) } },
                line_items: Array.from(group, ([reference, t]) => ({ reference, quantity: 1, amount: t.grossCents, tax_behavior: 'inclusive', tax_code: t.taxCode })),
                expand: ['line_items.data.tax_breakdown'] }, options);
        }
        catch (error) {
            const { statusCode } = error;
            if (statusCode === 400 || statusCode === 403 || statusCode === 404)
                throw review();
            throw error;
        }
        if (!calc.id || calc.currency !== 'eur' || ((_a = calc.customer_details.address) === null || _a === void 0 ? void 0 : _a.country) !== country || calc.tax_amount_exclusive !== 0 ||
            calc.amount_total !== Array.from(group.values()).reduce((sum, t) => sum + t.grossCents, 0))
            throw review();
        const items = calc.line_items && !calc.line_items.has_more ? calc.line_items.data :
            await stripe.tax.calculations.listLineItems(calc.id, { limit: 100, expand: ['data.tax_breakdown'] }, { stripeAccount: account }).autoPagingToArray({ limit: group.size + 1 });
        const seen = new Set();
        for (const item of items) {
            const t = group.get(item.reference);
            if (!t || seen.has(item.reference) || item.quantity !== 1 || item.tax_behavior !== 'inclusive' || item.tax_code !== t.taxCode)
                throw review();
            seen.add(item.reference);
            const invoiceTaxAmounts = [];
            for (const row of (_b = item.tax_breakdown) !== null && _b !== void 0 ? _b : []) {
                const rate = row.tax_rate_details;
                if (!rate) {
                    if (row.amount)
                        throw review();
                    continue;
                }
                const percentage = Number(rate.percentage_decimal);
                if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100 || !rate.display_name)
                    throw review();
                invoiceTaxAmounts.push({ amount: row.amount, taxable_amount: row.taxable_amount, taxability_reason: row.taxability_reason,
                    tax_rate_data: { country: row.jurisdiction.country, display_name: rate.display_name, inclusive: true, percentage } });
            }
            if (invoiceTaxAmounts.reduce((sum, row) => sum + row.amount, 0) !== item.amount_tax)
                throw review();
            result[item.reference] = { ...(0, mediaMusicLicense_1.musicQuoteFromTaxAmounts)(t, item.amount, item.amount_tax, session.id, paidAt), taxCalculationId: calc.id, invoiceTaxAmounts };
        }
        if (seen.size !== group.size || calc.tax_amount_inclusive !== items.reduce((sum, item) => sum + item.amount_tax, 0))
            throw review();
    }));
    return result;
}
/** A calculation is only a quote until the single buyer payment has actually succeeded. */
async function recordCartMusicTax(stripe, session, quotes) {
    if (session.payment_status !== 'paid')
        throw Error('Payment not settled for tax booking');
    const groups = new Map();
    for (const q of Object.values(quotes))
        if (q.taxCalculationId)
            groups.set(q.taxCalculationId, q);
    await Promise.all(Array.from(groups, async ([calculation, q]) => {
        if (!q.taxAccount || q.sessionId !== session.id)
            throw Error('Invalid seller tax evidence');
        const ref = taxRecords().doc(calculation);
        if ((await ref.get()).exists)
            return;
        const reference = 'hauau-' + session.id;
        const txn = await stripe.tax.transactions.createFromCalculation({ calculation, reference, posted_at: Math.floor(q.paidAt / 1000) }, { stripeAccount: q.taxAccount, idempotencyKey: 'media-tax-sale-' + calculation });
        if (!txn.id || txn.reference !== reference || txn.type !== 'transaction')
            throw Error('Missing seller tax transaction');
        await ref.set({ calculation, sessionId: session.id, account: q.taxAccount, transactionId: txn.id });
    }));
}
/** Cumulative allocation makes several partial refunds add up to the exact original tax. */
function refundedLineTax(quote, line) {
    const { chargeAmountMinor: gross, refundedMinor: amount, cumulativeRefundedMinor: total } = line;
    if (![gross, amount, total].every(Number.isSafeInteger) || gross !== quote.grossCents || amount <= 0 || total < amount || total > gross ||
        !Number.isSafeInteger(quote.taxCents) || quote.taxCents < 0 || quote.taxCents > gross)
        throw Error('Invalid seller tax refund amounts');
    const denominator = BigInt(2) * BigInt(gross);
    const taxAt = (cents) => Number((BigInt(2) * BigInt(cents) * BigInt(quote.taxCents) + BigInt(gross)) / denominator);
    return taxAt(total) - taxAt(total - amount);
}
async function reverseCartMusicTax(stripe, refund) {
    var _a, _b;
    const lines = refund.get('lines');
    if (refund.get('status') !== 'succeeded' || refund.id !== refund.get('refundId') || !Array.isArray(lines))
        throw Error('Invalid cart refund record');
    const order = await admin.firestore().collection('campaignMediaOrders').doc(refund.get('orderKey')).get();
    if (order.get('session') !== refund.get('sessionId'))
        throw Error('Refund does not match the tax order');
    const quotes = order.get('sellerMusicQuotes');
    if (!quotes)
        return;
    const groups = new Map();
    for (const line of lines) {
        const calculation = (_a = quotes[line.index]) === null || _a === void 0 ? void 0 : _a.taxCalculationId;
        if (calculation && line.refundedMinor > 0)
            groups.set(calculation, [...((_b = groups.get(calculation)) !== null && _b !== void 0 ? _b : []), line]);
    }
    await Promise.all(Array.from(groups, async ([calc, portions]) => {
        const ref = refund.ref.collection('sellerTaxReversals').doc(calc);
        if ((await ref.get()).exists)
            return;
        const sale = await taxRecords().doc(calc).get(), account = sale.get('account'), txn = sale.get('transactionId');
        if (!txn || sale.get('sessionId') !== order.get('session') || refund.get('chargeCurrency') !== 'eur' ||
            !portions.every(line => quotes[line.index].taxAccount === account))
            throw Error('Missing matching original tax transaction');
        const scope = { stripeAccount: account };
        const items = await stripe.tax.transactions.listLineItems(txn, { limit: 100 }, scope).autoPagingToArray({ limit: 10000 });
        const reference = refund.id + '-' + calc;
        const reversal = await stripe.tax.transactions.createReversal({ original_transaction: txn, reference, mode: 'partial',
            line_items: portions.map(line => {
                const quote = quotes[line.index], original = items.find(item => item.reference === String(line.index));
                if (!original || original.amount !== quote.grossCents || original.amount_tax !== quote.taxCents || original.tax_behavior !== 'inclusive')
                    throw Error('Original tax line differs from refund');
                return { original_line_item: original.id, reference: refund.id + '-' + line.index, amount: -line.refundedMinor,
                    amount_tax: -refundedLineTax(quote, line) };
            }) }, { ...scope, idempotencyKey: 'media-tax-reversal-' + reference });
        if (!reversal.id || reversal.reference !== reference || reversal.type !== 'reversal')
            throw Error('Missing seller tax reversal');
        await ref.set({ transactionId: reversal.id, originalTransaction: txn });
    }));
}
exports.reconcileMediaSellerTaxRefund = functions.runWith({ failurePolicy: true }).firestore
    .document('mediaChargeSettlements/{charge}/platformRefunds/{refund}').onCreate(async (snapshot) => {
    await reverseCartMusicTax(new stripe_1.default((0, stripeEnvironment_1.stripeKey)()), snapshot);
});
//# sourceMappingURL=mediaSellerTax.js.map