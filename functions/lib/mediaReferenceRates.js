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
exports.parseMediaRates = parseMediaRates;
exports.mediaReferenceRate = mediaReferenceRate;
exports.fxFeeBasis = fxFeeBasis;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const source = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const currencies = ['usd', 'gbp', 'chf', 'jpy'];
const dayMs = 86400000;
let memory, inflight;
let retryAfter = 0;
function usable(rates, at) {
    var _a;
    if (!rates || !/^\d{4}-\d{2}-\d{2}$/.test(rates.date))
        return false;
    const delta = Math.floor(at / dayMs) * dayMs - Date.parse(rates.date + 'T00:00:00Z');
    return delta >= 0 && delta <= 7 * dayMs && Number.isSafeInteger((_a = rates.rates) === null || _a === void 0 ? void 0 : _a.usd) && rates.rates.usd > 0;
}
function parseMediaRates(xml, at) {
    var _a;
    const date = (_a = /<Cube\s+time=['"](\d{4}-\d\d-\d\d)['"]\s*>/.exec(xml)) === null || _a === void 0 ? void 0 : _a[1];
    if (!date || !xml.includes('European Central Bank'))
        throw Error('Invalid ECB response');
    const rates = {};
    for (const entry of xml.matchAll(/<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"](\d+(?:\.\d{1,6})?)['"]\s*\/>/g)) {
        const c = entry[1].toLowerCase();
        if (currencies.includes(c)) {
            if (rates[c])
                throw Error('Duplicate ECB rate');
            const [whole, fraction = ''] = entry[2].split('.');
            rates[c] = Number(whole) * 1000000 + Number(fraction.padEnd(6, '0'));
        }
    }
    const result = { date, rates, checked: new Date(at).toISOString().slice(0, 10) };
    if (!usable(result, at))
        throw Error('Stale or incomplete ECB rates');
    return result;
}
async function load(at, day) {
    const doc = admin.firestore().doc('mediaReferenceRates/ecb'), saved = (await doc.get()).data();
    if (usable(saved, at) && saved.checked === day)
        return saved;
    try {
        const response = await fetch(source, { signal: AbortSignal.timeout(3500), redirect: 'error' });
        if (!response.ok || !response.body)
            throw Error('ECB unavailable');
        const reader = response.body.getReader(), pieces = [];
        let n = 0;
        for (;;) {
            const { value, done } = await reader.read();
            if (done)
                break;
            n += value.length;
            if (n > 32768) {
                await reader.cancel();
                throw Error('Invalid ECB response size');
            }
            pieces.push(value);
        }
        const latest = parseMediaRates(Buffer.concat(pieces).toString('utf8'), at);
        if (saved && usable(saved, at) && latest.date < saved.date)
            throw Error('ECB data moved backwards');
        await doc.set(latest);
        return latest;
    }
    catch (_a) {
        if (saved && usable(saved, at))
            return saved;
        throw new https_1.HttpsError('unavailable', 'Der Referenzkurs für diese Währung ist derzeit nicht verfügbar.');
    }
}
async function mediaReferenceRate(currency) {
    if (!currencies.includes(currency))
        throw new https_1.HttpsError('failed-precondition', 'Währung nicht unterstützt.');
    const at = Date.now(), day = new Date(at).toISOString().slice(0, 10);
    if (((memory === null || memory === void 0 ? void 0 : memory.checked) !== day || !usable(memory, at)) && at >= retryAfter) {
        inflight !== null && inflight !== void 0 ? inflight : (inflight = load(at, day).then(rates => {
            retryAfter = rates.checked === day ? 0 : at + 300000;
            return rates;
        }).catch(error => { retryAfter = at + 300000; throw error; }).finally(() => { inflight = undefined; }));
        memory = await inflight;
    }
    if (!memory || !usable(memory, at) || !Number.isSafeInteger(memory.rates[currency]) || memory.rates[currency] <= 0)
        throw new https_1.HttpsError('unavailable', 'Der Referenzkurs für diese Währung ist derzeit nicht verfügbar.');
    return { source: 'ECB', date: memory.date, currency, unitsPerEuroMicros: memory.rates[currency], minorUnits: currency === 'jpy' ? 1 : 100 };
}
/** Unrounded commission in 10^-8 units of the presentment currency's smallest unit. */
function fxFeeBasis(amountMinor, rate) {
    if (!Number.isSafeInteger(amountMinor) || amountMinor < 0)
        throw Error('Invalid foreign sale amount');
    const basis = amountMinor === 0 ? 0 : Math.max(amountMinor * 10000000, 7 * rate.unitsPerEuroMicros * rate.minorUnits);
    if (!Number.isSafeInteger(basis))
        throw Error('Foreign sale amount out of range');
    return { basis, minor: Math.ceil(basis / 100000000) };
}
//# sourceMappingURL=mediaReferenceRates.js.map