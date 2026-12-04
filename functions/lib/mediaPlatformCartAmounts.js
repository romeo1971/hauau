"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkSellerFeeCoverage = checkSellerFeeCoverage;
exports.splitSellerAmount = splitSellerAmount;
exports.sellerCartFees = sellerCartFees;
exports.nativeSellerPayouts = nativeSellerPayouts;
const mediaBasketAmounts_1 = require("./mediaBasketAmounts");
const mediaDirectFees_1 = require("./mediaDirectFees");
const https_1 = require("firebase-functions/v1/https");
function checkSellerFeeCoverage(lines, unitsPerEuro) {
    var _a;
    const grouped = new Map();
    for (const l of lines) {
        if (!l.gross)
            continue;
        const seller = (_a = grouped.get(l.sellerId)) !== null && _a !== void 0 ? _a : { gross: 0, royalty: 0 };
        seller.gross += l.gross;
        seller.royalty += l.royaltyMicros;
        grouped.set(l.sellerId, seller);
    }
    for (const { gross, royalty } of grouped.values()) {
        const commission = Math.ceil(Math.max(7 * unitsPerEuro, gross / 10)), license = Math.ceil(royalty / 10000);
        if (commission + license >= gross)
            throw new https_1.HttpsError('failed-precondition', 'Der Kaufpreis deckt die Gebühren dieses Verkäufers nicht.', { reason: 'seller_fee_coverage' });
    }
}
/** Split the charge first among sellers, then allocate each seller's share among its items. */
function splitSellerAmount(total, lines) {
    const groups = new Map(), out = lines.map(() => 0);
    lines.forEach((l, i) => { var _a; if (l.unit) {
        const idx = (_a = groups.get(l.sellerId)) !== null && _a !== void 0 ? _a : [];
        idx.push(i);
        groups.set(l.sellerId, idx);
    } });
    const sellers = [...groups.keys()], indexes = [...groups.values()];
    const shares = (0, mediaBasketAmounts_1.allocateBasketUnits)(total, indexes.map(idx => idx.reduce((sum, i) => sum + lines[i].unit, 0)), sellers);
    indexes.forEach((idx, g) => {
        const amounts = (0, mediaBasketAmounts_1.allocateBasketUnits)(shares[g], idx.map(i => lines[i].unit), idx.map(String));
        idx.forEach((i, j) => { out[i] = amounts[j]; });
    });
    return out;
}
/** EUR ledger amounts. Allocate each seller's independently rounded totals back
 * to their works; a buyer's single processing fee is split across the whole charge. */
function sellerCartFees(entries) {
    const result = new Map();
    const sellers = new Map();
    for (const entry of entries) {
        if (!entry.sellerId || [entry.gross, entry.royaltyMicros].some(n => !Number.isSafeInteger(n) || n < 0))
            throw Error('Invalid seller fee basis');
        let rows = sellers.get(entry.sellerId);
        if (!rows) {
            rows = [];
            sellers.set(entry.sellerId, rows);
        }
        rows.push(entry);
    }
    for (const rows of sellers.values()) {
        const gross = rows.map(r => r.gross), royalties = rows.map(r => r.royaltyMicros), ids = rows.map(r => r.id);
        const total = (0, mediaDirectFees_1.roundedSaleFees)(gross.reduce((a, b) => a + b, 0), royalties.reduce((a, b) => a + b, 0));
        const fee = (0, mediaBasketAmounts_1.allocateBasketUnits)(total.commissionCents, gross, ids);
        const exact = (0, mediaBasketAmounts_1.allocateBasketUnits)(total.commissionExactMicros, gross, ids);
        const reserve = (0, mediaBasketAmounts_1.allocateBasketUnits)(total.licenseCents, royalties, ids);
        rows.forEach((row, i) => {
            if (result.has(row.id))
                throw Error('Duplicate seller fee position');
            const commissionRoundingMicros = fee[i] * 10000 - exact[i], licenseRoundingMicros = reserve[i] * 10000 - royalties[i];
            result.set(row.id, { commissionCents: fee[i], commissionExactMicros: exact[i], licenseCents: reserve[i],
                licenseLiabilityMicros: royalties[i], commissionRoundingMicros, licenseRoundingMicros,
                roundingRevenueMicros: commissionRoundingMicros + licenseRoundingMicros });
        });
    }
    return result;
}
/** When Stripe keeps dollars, sellers receive those dollars. The EUR valuation
 * is for the EUR ledger; it never invents an actual exchange of Stripe funds. */
function nativeSellerPayouts(entries, currency, unitsPerEuro, processing, minimumUnitsPerEuro = unitsPerEuro) {
    if (!(unitsPerEuro > 0) || !Number.isFinite(unitsPerEuro) || entries.length !== processing.length)
        throw Error('Missing settlement valuation');
    const grouped = new Map(), out = new Map();
    entries.forEach((e, i) => { var _a; const group = (_a = grouped.get(e.sellerId)) !== null && _a !== void 0 ? _a : []; group.push(i); grouped.set(e.sellerId, group); });
    for (const idx of grouped.values()) {
        const weights = idx.map(i => entries[i].gross), ids = idx.map(i => entries[i].id), royalties = idx.map(i => entries[i].royaltyMicros);
        const gross = weights.reduce((a, b) => a + b, 0), reserve = Math.ceil(royalties.reduce((a, b) => a + b, 0) / 10000);
        const cents = (0, mediaBasketAmounts_1.allocateBasketUnits)(gross ? Math.ceil(Math.max(7 * minimumUnitsPerEuro, gross / 10)) : 0, weights, ids);
        const licenses = (0, mediaBasketAmounts_1.allocateBasketUnits)(Math.round(reserve * unitsPerEuro), royalties, ids);
        idx.forEach((i, j) => {
            const { id, gross } = entries[i], fee = processing[i];
            out.set(id, { currency, unitsPerEuro, gross, commission: cents[j], license: licenses[j], processing: fee, net: gross - fee - cents[j] - licenses[j] });
        });
    }
    return out;
}
//# sourceMappingURL=mediaPlatformCartAmounts.js.map