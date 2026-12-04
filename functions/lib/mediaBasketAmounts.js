"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.initialBasketProgress = void 0;
exports.allocateBasketUnits = allocateBasketUnits;
exports.basketGroupFees = basketGroupFees;
// 1e-8 of a presentment minor unit. At EUR parity this equals 1e-10 EUR.
const precision = 100000000;
const initialBasketProgress = () => ({ rawCommissionEurMicros: 0, commissionBasis: {}, royaltyMicros: 0 });
exports.initialBasketProgress = initialBasketProgress;
/** Largest remainders with stable line identifiers as the tie breaker. */
function allocateBasketUnits(total, weights, ids) {
    if (!Number.isSafeInteger(total) || total < 0 || weights.length !== ids.length || weights.some(w => !Number.isSafeInteger(w) || w < 0))
        throw Error('Invalid fee allocation');
    if (!total)
        return weights.map(() => 0);
    const sum = weights.reduce((n, w) => n + BigInt(w), BigInt(0));
    if (!sum)
        throw Error('Missing fee allocation basis');
    const parts = weights.map((w, index) => {
        const product = BigInt(total) * BigInt(w);
        return { index, units: Number(product / sum), remainder: product % sum };
    });
    let rest = total - parts.reduce((n, p) => n + p.units, 0);
    const sorted = [...parts].sort((a, b) => a.remainder === b.remainder ? (ids[a.index] < ids[b.index] ? -1 : 1) : a.remainder > b.remainder ? -1 : 1);
    for (const p of sorted) {
        if (!rest)
            break;
        p.units++;
        rest--;
    }
    return parts.map(p => p.units);
}
/** Convert the single minimum to the charge currency. Each currency and the GEMA aggregate
 * round only their running sum, including cents already attributed to earlier paid groups. */
function basketGroupFees(before, currency, positions, royalties, rate) {
    if (royalties.length !== positions.length || !positions.length || royalties.some(n => !Number.isSafeInteger(n) || n < 0))
        throw Error('Invalid basket royalty inputs');
    const weights = positions.map(l => l.amountMinor), ids = positions.map(l => l.id);
    const gross = weights.reduce((n, w) => n + w, 0);
    const nativeUnitsPerEuro = rate ? rate.unitsPerEuroMicros * rate.minorUnits / 1000000 : 100;
    const currentRaw = Math.round(gross * 100000 / nativeUnitsPerEuro);
    const raw = before.rawCommissionEurMicros + currentRaw;
    const oldTopup = before.rawCommissionEurMicros ? Math.max(0, 70000 - before.rawCommissionEurMicros) : 0;
    const newTopup = raw ? Math.max(0, 70000 - raw) : 0;
    const priorBasis = before.commissionBasis[currency] || 0;
    const basis = Math.max(0, gross * 10000000 + Math.round((newTopup - oldTopup) * nativeUnitsPerEuro * 100));
    const accumulated = priorBasis + basis;
    if (!Number.isSafeInteger(accumulated))
        throw Error('Basket fee out of range');
    const commissionMinor = Math.ceil(accumulated / precision) - Math.ceil(priorBasis / precision);
    const royalty = royalties.reduce((n, r) => n + r, 0);
    const accumulatedRoyalty = before.royaltyMicros + royalty;
    const licenseMinor = Math.ceil(accumulatedRoyalty / 10000) - Math.ceil(before.royaltyMicros / 10000);
    return { next: { rawCommissionEurMicros: raw, commissionBasis: { ...before.commissionBasis, [currency]: accumulated }, royaltyMicros: accumulatedRoyalty },
        commissionMinor, licenseMinor, commission: allocateBasketUnits(commissionMinor, weights, ids), license: allocateBasketUnits(licenseMinor, royalties, ids),
        basis: allocateBasketUnits(basis, weights, ids) };
}
//# sourceMappingURL=mediaBasketAmounts.js.map