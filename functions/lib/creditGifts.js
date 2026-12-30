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
exports.redactCreditGiftRecipients = redactCreditGiftRecipients;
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
// Keep retries bound to this receipt without retaining the address or free text.
const giftProof = (id, uid, email, reason) => (0, mediaPricing_1.mediaKey)(['credit-gift', id, uid, email, reason]);
const ledgerId = (action, id) => (action === 'gift' ? 'gift_' : 'adj_') + id;
async function redactCreditGiftRecipients(db, uid) {
    const receipts = db.collection('adminCreditGifts').where('userId', '==', uid)
        .orderBy(admin.firestore.FieldPath.documentId()).limit(100);
    const ledger = db.collection('users').doc(uid).collection('transactions');
    let after;
    for (;;) {
        const page = after ? receipts.startAfter(after) : receipts;
        const next = await db.runTransaction(async (tx) => {
            var _a, _b;
            const { docs } = await tx.get(page);
            if (!docs.length)
                return;
            if (!(await tx.get(db.collection('accountErasures').doc(uid))).exists)
                throw Error('Missing account erasure');
            const actions = new Map();
            for (const gift of docs) {
                const action = (_a = gift.get('action')) !== null && _a !== void 0 ? _a : 'gift';
                if (action !== 'premium' && exports.walletOperations.includes(action))
                    actions.set(ledgerId(action, gift.id), action);
            }
            const entries = actions.size ? await tx.getAll(...Array.from(actions.keys(), id => ledger.doc(id)), { fieldMask: ['type', 'action', 'userId', 'reason'] }) : [];
            for (const gift of docs) {
                const email = gift.get('email'), reason = gift.get('reason');
                if (email === undefined && reason === undefined)
                    continue;
                tx.update(gift.ref, {
                    email: admin.firestore.FieldValue.delete(), reason: admin.firestore.FieldValue.delete(),
                    ...(typeof email === 'string' && { replayProof: giftProof(gift.id, uid, email, reason !== null && reason !== void 0 ? reason : '') }),
                });
            }
            for (const entry of entries) {
                const action = actions.get(entry.id);
                if (entry.get('userId') === uid && ((_b = entry.get('action')) !== null && _b !== void 0 ? _b : 'gift') === action &&
                    entry.get('type') === (action === 'gift' ? 'credit_gift' : 'wallet_adjustment') && entry.get('reason') !== undefined) {
                    tx.update(entry.ref, { reason: admin.firestore.FieldValue.delete() });
                }
            }
            return docs.length === 100 ? docs[docs.length - 1].id : undefined;
        });
        if (!next)
            return;
        after = next;
    }
}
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
        if (doc.get('retired') === true)
            throw new https_1.HttpsError('already-exists', 'Diese Buchungsnummer ist bereits vergeben.');
        if (input.recipientKey && input.recipientKey !== (0, mediaPricing_1.mediaKey)([doc.get('userId'), email]))
            throw new https_1.HttpsError('failed-precondition', 'recipient-changed');
        const sameDetails = doc.get('replayProof') !== undefined
            ? doc.get('replayProof') === giftProof(id, doc.get('userId'), email, reason)
            : doc.get('email') === email && ((_a = doc.get('reason')) !== null && _a !== void 0 ? _a : '') === reason;
        if (doc.get('issuer') !== issuer || !sameDetails || doc.get('credits') !== credits || ((_b = doc.get('action')) !== null && _b !== void 0 ? _b : 'gift') !== action || premiumGift_1.premiumGiftUnits.some(key => doc.get(key) !== input[key])) {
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
        // A hold release can race the erasure or arrive after its last page.
        // A temporary preflight reservation alone has not erased the account.
        const redact = !active.has(recipient.uid) && (await tx.get(db.collection('accountErasures').doc(recipient.uid))).exists;
        tx.update(profile, change);
        tx.create(gift, { issuer, userId: recipient.uid, action, credits, balanceAfter, createdAt,
            ...(redact ? { replayProof: giftProof(id, recipient.uid, email, reason) } : { email, reason }) });
        tx.create(profile.collection('transactions').doc(ledgerId(action, id)), {
            type: action === 'gift' ? 'credit_gift' : 'wallet_adjustment', action, ...(!redact && { reason }), userId: recipient.uid,
            credits: action === 'debit' ? -credits : credits, creditUnit: 'cent', status: 'completed', createdAt,
        });
        return { id, credits, balanceAfter };
    });
}
//# sourceMappingURL=creditGifts.js.map