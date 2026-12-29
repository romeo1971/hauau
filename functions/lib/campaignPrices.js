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
exports.discountCents = exports.defaultPrices = void 0;
exports.preparedAudioPrice = preparedAudioPrice;
exports.validatePrices = validatePrices;
exports.prices = prices;
exports.setPrices = setPrices;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const campaignCatalog_1 = require("./campaignCatalog");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
function preparedAudioPrice(text, answerId) {
    const rate = 2;
    if (!answerId)
        return rate;
    // Count the Unicode characters in the exact trimmed text sent to speech synthesis.
    return rate * Math.ceil(Array.from(text.trim()).length / 1000);
}
exports.defaultPrices = {
    packages: [100, 250, 500, 1000, 2500].map(credits => ({
        credits, cents: credits + 25, discount: 0,
    })),
    audioPer100: 2, // Legacy field in saved campaign price revisions.
    ownerBudget: 25000,
    ownerFee: 1900,
    feeDiscount: 0,
    sponsor: 300,
};
const priceRef = () => admin.firestore().doc('campaignSettings/prices');
const discountCents = (cents, percent) => Math.round(cents * (100 - percent) / 100);
exports.discountCents = discountCents;
function integer(value, min, max) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid price or discount.');
    }
    return value;
}
function validatePrices(raw) {
    if (!Array.isArray(raw === null || raw === void 0 ? void 0 : raw.packages) || !raw.packages.length || raw.packages.length > 30) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid packages.');
    }
    const packages = raw.packages.map(pack => ({
        credits: integer(pack === null || pack === void 0 ? void 0 : pack.credits, 1, 1000000),
        cents: integer(pack === null || pack === void 0 ? void 0 : pack.cents, 50, 1000000),
        discount: integer(pack === null || pack === void 0 ? void 0 : pack.discount, 0, 99),
    }));
    if (new Set(packages.map(pack => pack.credits)).size !== packages.length ||
        packages.some(pack => (0, exports.discountCents)(pack.cents, pack.discount) < 50)) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid package total.');
    }
    return {
        packages,
        audioPer100: integer(raw.audioPer100, 1, 1000),
        ownerBudget: integer(raw.ownerBudget, 50, 1000000),
        ownerFee: integer(raw.ownerFee, 0, 1000000),
        feeDiscount: integer(raw.feeDiscount, 0, 100),
        sponsor: integer(raw.sponsor, 50, 1000000),
    };
}
async function prices(tx) {
    var _a;
    const ref = priceRef();
    const doc = tx ? await tx.get(ref) : await ref.get();
    return {
        values: doc.exists ? validatePrices(doc.get('values')) : exports.defaultPrices,
        revision: Number((_a = doc.get('revision')) !== null && _a !== void 0 ? _a : 0),
    };
}
async function setPrices(uid, raw, revision) {
    const values = validatePrices(raw);
    const ref = priceRef();
    return ref.firestore.runTransaction(async (tx) => {
        if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid) || await (0, campaignCatalog_1.campaignRole)(uid, tx) === 'none') {
            throw new https_1.HttpsError('permission-denied', 'admin-required');
        }
        const current = await prices(tx);
        if (current.revision !== revision)
            throw new https_1.HttpsError('aborted', 'Prices changed. Reload.');
        const row = { values, revision: revision + 1, by: uid, at: admin.firestore.FieldValue.serverTimestamp() };
        tx.set(ref, row);
        tx.create(ref.collection('versions').doc(String(row.revision)), row);
        return { values, revision: row.revision };
    });
}
//# sourceMappingURL=campaignPrices.js.map