"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.billingUntil = billingUntil;
exports.premiumGiftPeriod = premiumGiftPeriod;
const https_1 = require("firebase-functions/v2/https");
// Older ownerStorage documents have only paidUntil. Once a gift is issued,
// paidUntil remains the effective deadline for all existing Premium readers.
function billingUntil(data) {
    var _a, _b;
    return Number((_b = (_a = data === null || data === void 0 ? void 0 : data.billingUntil) !== null && _a !== void 0 ? _a : data === null || data === void 0 ? void 0 : data.paidUntil) !== null && _b !== void 0 ? _b : 0);
}
function premiumGiftPeriod(data, months, now) {
    var _a, _b, _c;
    if (!Number.isSafeInteger(months) || months < 1) {
        throw new https_1.HttpsError('invalid-argument', 'Bitte eine positive ganze Monatsanzahl eingeben.');
    }
    const start = Math.max(now, (_a = data === null || data === void 0 ? void 0 : data.paidUntil) !== null && _a !== void 0 ? _a : 0);
    const date = new Date(start);
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + months + 1, 0);
    date.setUTCDate(Math.min(day, date.getUTCDate()));
    const giftUntil = date.getTime();
    if (!Number.isFinite(giftUntil) || date.getUTCFullYear() > 9999) {
        throw new https_1.HttpsError('invalid-argument', 'Die Laufzeit liegt außerhalb des gültigen Datumsbereichs.');
    }
    return {
        start,
        entitlement: {
            plan: (data === null || data === void 0 ? void 0 : data.plan) === 'year' ? 'year' : 'month',
            billingUntil: billingUntil(data),
            giftUntil, paidUntil: giftUntil,
            publicationEpoch: ((_b = data === null || data === void 0 ? void 0 : data.paidUntil) !== null && _b !== void 0 ? _b : 0) >= now ? (_c = data === null || data === void 0 ? void 0 : data.publicationEpoch) !== null && _c !== void 0 ? _c : 0 : now,
        },
    };
}
//# sourceMappingURL=premiumGift.js.map