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
exports.setSellerDisclosure = void 0;
exports.publicSeller = publicSeller;
exports.quotedSeller = quotedSeller;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const crypto_1 = require("crypto");
// Only these deliberately published fields may leave the seller's profile.
function publicSeller(value) {
    if (!value || typeof value !== 'object')
        return null;
    const raw = value;
    const text = (key, max) => {
        const v = raw[key];
        return typeof v === 'string' && v.trim().length <= max && !/[\x00-\x1f\x7f]/.test(v) ? v.trim() : '';
    };
    const kind = raw.kind, name = text('name', 150);
    if ((kind !== 'trader' && kind !== 'private') || !name)
        return null;
    const party = { kind, name };
    if (kind === 'trader') {
        const street = text('street', 180), postalCode = text('postalCode', 24), city = text('city', 100), country = text('country', 100);
        const email = text('email', 254), phone = text('phone', 50), register = text('register', 220);
        if (!street || !postalCode || !city || !country || !/^\S+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\+?[0-9 ()/.-]{4,50}$/.test(phone))
            return null;
        Object.assign(party, { street, postalCode, city, country, email, phone }, register ? { register } : {});
    }
    const revision = (0, crypto_1.createHash)('sha256').update(JSON.stringify(party)).digest('hex');
    return { ...party, revision };
}
function quotedSeller(profile, revision) {
    const party = publicSeller(profile === null || profile === void 0 ? void 0 : profile.sellerDisclosure);
    if (!party || party.revision !== revision)
        throw new https_1.HttpsError('failed-precondition', 'Seller details changed. Reopen the offer.', { reason: 'seller_changed' });
    return party;
}
exports.setSellerDisclosure = (0, https_1.onCall)({ region: 'us-central1' }, async ({ auth, data }) => {
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    const party = publicSeller(data === null || data === void 0 ? void 0 : data.party);
    if (!party || (data === null || data === void 0 ? void 0 : data.publish) !== true)
        throw new https_1.HttpsError('invalid-argument', 'Confirm complete seller information.');
    const profile = admin.firestore().collection('users').doc(auth.uid);
    return profile.firestore.runTransaction(async (tx) => {
        var _a, _b;
        const current = await tx.get(profile);
        if (!current.exists)
            throw new https_1.HttpsError('not-found', 'Profile unavailable.');
        const previous = publicSeller(current.get('sellerDisclosure'));
        if ((previous === null || previous === void 0 ? void 0 : previous.revision) === party.revision)
            return { revision: party.revision };
        if (((_a = previous === null || previous === void 0 ? void 0 : previous.revision) !== null && _a !== void 0 ? _a : null) !== ((_b = data.previousRevision) !== null && _b !== void 0 ? _b : null))
            throw new https_1.HttpsError('aborted', 'Seller details changed.');
        tx.update(profile, { sellerDisclosure: party, sellerDisclosureConfirmedAt: admin.firestore.FieldValue.serverTimestamp() });
        return { revision: party.revision };
    });
});
//# sourceMappingURL=sellerDisclosure.js.map