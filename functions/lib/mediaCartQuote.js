"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.makeCartPriceQuote = makeCartPriceQuote;
const https_1 = require("firebase-functions/v1/https");
const mediaPricing_1 = require("./mediaPricing");
const mediaReferenceRates_1 = require("./mediaReferenceRates");
const lifetime = 15 * 60 * 1000;
const quoteError = (reason) => new https_1.HttpsError('failed-precondition', 'Bitte den aktuellen Warenkorbpreis erneut bestätigen.', { reason });
async function makeCartPriceQuote(items, scope, target, suppliedId) {
    var _a;
    const chargeCurrency = target !== null && target !== void 0 ? target : (_a = items.find(item => Number(item.amount) > 0)) === null || _a === void 0 ? void 0 : _a.currency;
    if (chargeCurrency !== 'eur' && chargeCurrency !== 'usd')
        throw quoteError('quote_changed');
    const mixed = items.some(i => Number(i.amount) > 0 && i.currency !== chargeCurrency);
    const rate = mixed ? await (0, mediaReferenceRates_1.mediaReferenceRate)('usd') : undefined;
    const result = items.map((item, index) => {
        const currency = String(item.currency), amountMinor = Number(item.amount);
        if (!['eur', 'usd'].includes(currency) || !Number.isSafeInteger(amountMinor) || amountMinor < 0)
            throw quoteError('quote_changed');
        let chargeMinor = amountMinor;
        if (amountMinor && currency !== chargeCurrency) {
            const numerator = BigInt(chargeCurrency === 'eur' ? 1000000 : rate.unitsPerEuroMicros);
            const denominator = BigInt(chargeCurrency === 'eur' ? rate.unitsPerEuroMicros : 1000000);
            chargeMinor = Number((BigInt(amountMinor) * numerator + denominator / BigInt(2)) / denominator);
            if (chargeMinor < 1 || !Number.isSafeInteger(chargeMinor))
                throw quoteError('quote_changed');
        }
        return { index, currency, amountMinor, chargeMinor };
    });
    const now = Date.now(), slot = Math.floor(now / lifetime), expiresAt = (slot + 1) * lifetime;
    const withoutConsent = items.map(({ deliveryConsent: ignored, ...item }) => item);
    const fingerprint = (n) => { var _a, _b; return (0, mediaPricing_1.mediaKey)([scope, chargeCurrency, JSON.stringify(withoutConsent), (_a = rate === null || rate === void 0 ? void 0 : rate.date) !== null && _a !== void 0 ? _a : '', String((_b = rate === null || rate === void 0 ? void 0 : rate.unitsPerEuroMicros) !== null && _b !== void 0 ? _b : ''), String(n)]); };
    const quoteId = fingerprint(slot);
    if (suppliedId != null && suppliedId !== quoteId)
        throw quoteError(suppliedId === fingerprint(slot - 1) ? 'quote_expired' : 'quote_changed');
    const chargeTotalMinor = result.reduce((sum, row) => sum + row.chargeMinor, 0);
    if (!Number.isSafeInteger(chargeTotalMinor) || chargeTotalMinor < 50)
        throw new https_1.HttpsError('failed-precondition', 'Der Gesamtbetrag ist für eine Kartenzahlung zu klein.');
    return { quoteId, chargeCurrency, chargeTotalMinor, expiresAt, items: result, ...(rate && { reference: { date: rate.date, usdPerEur: rate.unitsPerEuroMicros / 1000000 } }) };
}
//# sourceMappingURL=mediaCartQuote.js.map