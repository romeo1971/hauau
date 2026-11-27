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
exports.consentText = exports.consentVersion = void 0;
exports.earnedBalance = earnedBalance;
exports.debitWallet = debitWallet;
exports.postSellerFunds = postSellerFunds;
exports.bookMediaSale = bookMediaSale;
exports.digitalConsent = digitalConsent;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const centWallet_1 = require("./centWallet");
function earnedBalance(profile) {
    var _a;
    const value = (_a = profile.redeemableCredits) !== null && _a !== void 0 ? _a : 0;
    if (!Number.isSafeInteger(value) || value < 0 || value > (0, centWallet_1.walletAmount)(profile))
        throw Error('Invalid withdrawable balance');
    return value;
}
function debitWallet(profile, cents, adjustment = false) {
    if (!adjustment && profile.creditsFrozen)
        throw new https_1.HttpsError('failed-precondition', 'Das Creditguthaben ist gesperrt.');
    if (!Number.isSafeInteger(cents) || cents <= 0 || cents > (0, centWallet_1.walletAmount)(profile))
        throw new https_1.HttpsError('failed-precondition', 'Nicht genügend Credits.');
    const remaining = (0, centWallet_1.walletAmount)(profile) - cents;
    const earned = earnedBalance(profile);
    return { ...(0, centWallet_1.walletChanges)(profile, { credits: -cents, ...(!adjustment && { creditsSpent: cents }) }), redeemableCredits: Math.min(earned, remaining) };
}
/** Only seller proceeds can cover a reversed sale or repay a previously withdrawn sale.
 * Purchased and gifted credits keep their original spending rights. */
function postSellerFunds(profile, cents, earned = 0) {
    var _a;
    const current = earnedBalance(profile);
    const debt = (_a = profile.sellerDebtCents) !== null && _a !== void 0 ? _a : 0;
    if (!Number.isSafeInteger(cents) || !Number.isSafeInteger(debt) || debt < 0)
        throw Error('Invalid settlement');
    const available = current + cents - debt;
    if (!Number.isSafeInteger(available))
        throw Error('Invalid settlement balance');
    const redeemableCredits = Math.max(0, available);
    const walletDelta = redeemableCredits - current;
    return {
        walletDelta,
        changes: {
            ...(0, centWallet_1.walletChanges)(profile, { credits: walletDelta, ...(earned > 0 && { creditsEarned: earned }) }),
            redeemableCredits,
            sellerDebtCents: Math.max(0, -available),
        },
    };
}
function bookMediaSale(tx, seller, input) {
    const { id, buyerId, avatarId, mediaId, mediaName, gross, stripeFee, method } = input;
    if (!seller.exists || seller.id === buyerId || !Number.isSafeInteger(gross) || gross <= 0 ||
        !Number.isSafeInteger(stripeFee) || stripeFee < 0)
        throw Error('Invalid sale');
    const fee = Math.round(gross / 10);
    const net = gross - fee - stripeFee;
    const funds = postSellerFunds(seller.data(), net, net);
    const createdAt = admin.firestore.FieldValue.serverTimestamp();
    const fields = { sellerId: seller.id, buyerId, avatarId, mediaId, mediaName, transactionId: id, method,
        grossCents: gross, platformFeeCents: fee, stripeFeeCents: stripeFee, netCents: net, creditUnit: 'cent',
        currency: 'eur', createdAt, status: 'completed', ...(input.balanceTransaction && { balanceTransaction: input.balanceTransaction, chargeId: input.chargeId }) };
    tx.create(seller.ref.collection('sales').doc(id), { ...fields, amount: gross / 100, platformFee: fee / 100,
        sellerEarnings: net / 100, credits: net });
    tx.create(seller.ref.collection('transactions').doc('sale_' + id), { ...fields, userId: seller.id,
        type: 'credit_earned', credits: funds.walletDelta });
    tx.update(seller.ref, { ...funds.changes, totalEarnings: admin.firestore.FieldValue.increment(net / 100) });
    if (input.chargeId) {
        tx.create(seller.ref.firestore.collection('mediaChargeSettlements').doc(input.chargeId), { sellerId: seller.id, saleId: id, gross, saleFee: stripeFee, grossChange: 0, refundFee: 0, net });
    }
}
exports.consentVersion = 'digital-media-v1';
exports.consentText = 'Ich stimme ausdrücklich zu, dass der Anbieter den digitalen Inhalt vor Ablauf der Widerrufsfrist bereitstellt. Mir ist bekannt, dass ich mit Beginn der Bereitstellung mein Widerrufsrecht verliere.';
function digitalConsent(input, seller) {
    const privateSale = seller.kind === 'private';
    const version = privateSale ? 'digital-private-v1' : exports.consentVersion;
    if (input.deliveryConsent !== version)
        throw new https_1.HttpsError('failed-precondition', 'Bitte die sofortige Bereitstellung und, bei einem gewerblichen Anbieter, die Widerrufsbelehrung bestätigen.');
    return { version, seller, text: privateSale ? 'Ich möchte den digitalen Inhalt sofort erhalten.' : exports.consentText, acceptedAt: admin.firestore.Timestamp.now() };
}
//# sourceMappingURL=marketWallet.js.map