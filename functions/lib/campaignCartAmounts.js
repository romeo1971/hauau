"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.processingDescription = void 0;
exports.splitCartAmount = splitCartAmount;
exports.euroProcessingCents = euroProcessingCents;
/** Allocate cents by cumulative boundaries. Every allocation adds up to the Stripe amount. */
function splitCartAmount(amount, weights) {
    const total = weights.reduce((sum, n) => sum + n, 0);
    if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(total) || total <= 0 || weights.some(n => !Number.isSafeInteger(n) || n < 0))
        throw Error('Invalid cart amount');
    let through = 0, allocated = 0;
    return weights.map(weight => {
        through += weight;
        const next = Number((BigInt(Math.abs(amount)) * BigInt(through) + BigInt(Math.floor(total / 2))) / BigInt(total)) * Math.sign(amount);
        const share = next - allocated;
        allocated = next;
        return share;
    });
}
// The EUR offer includes one processing allowance per order. At the standard
// tariff the fee is assessed on the final amount, including the allowance.
function euroProcessingCents(subtotal, currency) {
    if (currency !== 'eur' || subtotal < 50)
        return 0;
    return Math.round((subtotal + 25) * 1000 / 985) - subtotal;
}
exports.processingDescription = 'Stripe-Abwicklungskosten';
//# sourceMappingURL=campaignCartAmounts.js.map