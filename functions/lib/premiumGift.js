"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.premiumGiftUnits = void 0;
exports.billingUntil = billingUntil;
exports.premiumGiftFields = premiumGiftFields;
exports.premiumGiftPeriod = premiumGiftPeriod;
const https_1 = require("firebase-functions/v2/https");
// Older ownerStorage documents have only paidUntil. Once a gift is issued,
// paidUntil remains the effective deadline for all existing Premium readers.
function billingUntil(data) {
    var _a, _b;
    return Number((_b = (_a = data === null || data === void 0 ? void 0 : data.billingUntil) !== null && _a !== void 0 ? _a : data === null || data === void 0 ? void 0 : data.paidUntil) !== null && _b !== void 0 ? _b : 0);
}
exports.premiumGiftUnits = ['months', 'weeks', 'days'];
const limits = { months: 12, weeks: 24, days: 31 };
function premiumGiftFields(data) {
    const fields = {};
    for (const unit of exports.premiumGiftUnits) {
        if (data[unit] !== undefined)
            fields[unit] = data[unit];
    }
    return fields;
}
function premiumGiftPeriod(data, count, now, unit = 'months') {
    var _a, _b, _c;
    if (!Number.isSafeInteger(count) || count < 1 || count > limits[unit]) {
        throw new https_1.HttpsError('invalid-argument', 'Ungültige Laufzeit für das Premium-Geschenk.');
    }
    const start = Math.max(now, (_a = data === null || data === void 0 ? void 0 : data.paidUntil) !== null && _a !== void 0 ? _a : 0);
    const date = new Date(start);
    if (unit === 'months') {
        const day = date.getUTCDate();
        date.setUTCDate(1);
        date.setUTCMonth(date.getUTCMonth() + count + 1, 0);
        date.setUTCDate(Math.min(day, date.getUTCDate()));
    }
    else {
        date.setUTCDate(date.getUTCDate() + count * (unit === 'weeks' ? 7 : 1));
    }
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