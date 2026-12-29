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
exports.walletOperations = void 0;
exports.grantCreditGift = grantCreditGift;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const mediaPricing_1 = require("./mediaPricing");
const marketWallet_1 = require("./marketWallet");
const campaignCatalog_1 = require("./campaignCatalog");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const centWallet_1 = require("./centWallet");
const premiumGift_1 = require("./premiumGift");
exports.walletOperations = ['gift', 'premium', 'debit', 'freeze', 'unfreeze', 'holdPayout', 'releasePayout'];
// The recipient lookup can outlive the authorization at the callable boundary.
async function grantCreditGift(db, auth, issuer, input) {
    var _a;
    const { id, credits } = input;
    const action = (_a = input.action) !== null && _a !== void 0 ? _a : 'gift';
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    const premium = action === 'premium';
    const duration = (0, premiumGift_1.premiumGiftFields)(input);
    const units = premiumGift_1.premiumGiftUnits.filter(unit => unit in duration);
    const unit = units[0];
    const count = duration[unit];
    if (premium ? units.length !== 1 || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1 : units.length !== 0) {
        throw new https_1.HttpsError('invalid-argument', 'Ungültige Laufzeit für das Premium-Geschenk.');
    }
    if (typeof action !== 'string' || !exports.walletOperations.includes(action) || reason.length > 500 || (action !== 'gift' && !premium && !reason))
        throw new https_1.HttpsError('invalid-argument', 'Aktion und Begründung prüfen.');
    const monetary = action === 'gift' || action === 'debit';
    const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
    if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ||
        !email || email.length > 254 || typeof credits !== 'number' || !Number.isSafeInteger(credits) || (monetary ? credits <= 0 : credits !== 0)) {
        throw new https_1.HttpsError('invalid-argument', 'Eine registrierte E-Mail-Adresse und eine positive ganze Creditanzahl angeben.');
    }
    const gift = db.collection('adminCreditGifts').doc(id);
    const replay = (doc) => {
        var _a, _b;
        if (input.recipientKey && input.recipientKey !== (0, mediaPricing_1.mediaKey)([doc.get('userId'), email]))
            throw new https_1.HttpsError('failed-precondition', 'recipient-changed');
        if (doc.get('issuer') !== issuer || doc.get('email') !== email || doc.get('credits') !== credits || ((_a = doc.get('action')) !== null && _a !== void 0 ? _a : 'gift') !== action || ((_b = doc.get('reason')) !== null && _b !== void 0 ? _b : '') !== reason || premiumGift_1.premiumGiftUnits.some(key => doc.get(key) !== input[key])) {
            throw new https_1.HttpsError('already-exists', 'Diese Buchungsnummer ist bereits vergeben.');
        }
        return premium ? { id, ...duration, giftUntil: doc.get('giftUntil') } : { id, credits, balanceAfter: doc.get('balanceAfter') };
    };
    const existing = await gift.get();
    if (existing.exists)
        return replay(existing);
    const recipient = await auth.getUserByEmail(email).catch((error) => {
        if (error.code === 'auth/user-not-found' || error.code === 'auth/invalid-email') {
            throw new https_1.HttpsError('not-found', 'Kein registriertes Konto mit dieser E-Mail-Adresse gefunden.');
        }
        throw error;
    });
    if (input.recipientKey !== undefined && input.recipientKey !== (0, mediaPricing_1.mediaKey)([recipient.uid, email])) {
        throw new https_1.HttpsError('failed-precondition', 'recipient-changed');
    }
    if (recipient.disabled && (action === 'gift' || premium))
        throw new https_1.HttpsError('failed-precondition', 'Das Empfängerkonto ist gesperrt.');
    const profile = db.collection('users').doc(recipient.uid);
    return db.runTransaction(async (tx) => {
        const [prior, account] = await tx.getAll(gift, profile);
        const active = await (0, stripeAccountOwner_1.activeAccountOwners)(db, [issuer, recipient.uid], tx);
        if (!active.has(issuer) || await (0, campaignCatalog_1.campaignRole)(issuer, tx) !== 'principal') {
            throw new https_1.HttpsError('permission-denied', 'principal-required');
        }
        if (prior.exists)
            return replay(prior);
        // A pending erasure may still need an existing hold released.
        if (action !== 'unfreeze' && action !== 'releasePayout' && !active.has(recipient.uid)) {
            throw new https_1.HttpsError('failed-precondition', 'Das Empfängerkonto wird gelöscht.');
        }
        if (!account.exists)
            throw new https_1.HttpsError('failed-precondition', 'Das hauau-Profil des Empfängers fehlt.');
        const createdAt = admin.firestore.FieldValue.serverTimestamp();
        if (premium && typeof count === 'number') {
            const owner = db.collection('ownerStorage').doc(recipient.uid);
            const current = await tx.get(owner);
            const { start, entitlement } = (0, premiumGift_1.premiumGiftPeriod)(current.data(), count, Date.now(), unit);
            const { giftUntil } = entitlement;
            tx.set(owner, entitlement, { merge: true });
            tx.set(db.doc('publicAvatarDirectory/changes'), { revision: createdAt }, { merge: true });
            tx.create(gift, { issuer, userId: recipient.uid, email, action, reason, credits, ...duration, start, giftUntil, createdAt });
            return { id, ...duration, giftUntil };
        }
        const profileData = account.data();
        let change;
        if (action === 'gift')
            change = (0, centWallet_1.walletChanges)(profileData, { credits });
        else if (action === 'debit')
            change = (0, marketWallet_1.debitWallet)(profileData, credits, true);
        else
            change = action === 'freeze' || action === 'unfreeze' ? { creditsFrozen: action === 'freeze' } : { payoutsFrozen: action === 'holdPayout' };
        const balanceAfter = (0, centWallet_1.walletAmount)({ ...profileData, ...change });
        tx.update(profile, change);
        tx.create(gift, { issuer, userId: recipient.uid, email, action, reason, credits, balanceAfter, createdAt });
        tx.create(profile.collection('transactions').doc((action === 'gift' ? 'gift_' : 'adj_') + id), {
            type: action === 'gift' ? 'credit_gift' : 'wallet_adjustment', action, reason, userId: recipient.uid, credits: action === 'debit' ? -credits : credits, creditUnit: 'cent', status: 'completed', createdAt,
        });
        return { id, credits, balanceAfter };
    });
}
//# sourceMappingURL=creditGifts.js.map