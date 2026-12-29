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
exports.consentText = exports.consentVersion = exports.mediaCommissionBps = exports.mediaMinimumFeeCents = void 0;
exports.earnedBalance = earnedBalance;
exports.debitWallet = debitWallet;
exports.postSellerFunds = postSellerFunds;
exports.refundServiceFunds = refundServiceFunds;
exports.serviceRefundPosting = serviceRefundPosting;
exports.creditSaleUnavailable = creditSaleUnavailable;
exports.creditSaleCovered = creditSaleCovered;
exports.creditSaleProceeds = creditSaleProceeds;
exports.mediaCommission = mediaCommission;
exports.bookMediaSale = bookMediaSale;
exports.digitalConsent = digitalConsent;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const centWallet_1 = require("./centWallet");
const mediaConnectSettlement_1 = require("./mediaConnectSettlement");
const mediaMusicLicense_1 = require("./mediaMusicLicense");
const mediaDirectFees_1 = require("./mediaDirectFees");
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
// Refund purchased credit in full. Only the earned part can offset a
// seller liability created between the debit and the failed generation.
function refundServiceFunds(profile, amount, earned) {
    if (!profile || !Number.isSafeInteger(amount) || !Number.isSafeInteger(earned) ||
        amount <= 0 || earned < 0 || earned > amount)
        throw Error('Invalid service refund');
    const settled = postSellerFunds(profile, earned);
    return {
        ...settled.changes,
        ...(0, centWallet_1.walletChanges)(profile, { credits: amount - earned + settled.walletDelta, creditsSpent: -amount }),
    };
}
// Record the debt actually cleared in the same transaction. The original
// service amount stays in the receipt's credit unit, the offset is in cents.
function serviceRefundPosting(profile, amount, earned) {
    var _a;
    const changes = refundServiceFunds(profile, amount, earned);
    const debtOffsetCents = ((_a = profile === null || profile === void 0 ? void 0 : profile.sellerDebtCents) !== null && _a !== void 0 ? _a : 0) - changes.sellerDebtCents;
    return { changes, debtOffsetCents };
}
exports.mediaMinimumFeeCents = 7;
// Amounts are EUR cents, including credit sales. A fully reversed sale has no commission.
exports.mediaCommissionBps = 1000;
function creditSaleUnavailable() {
    return new https_1.HttpsError('failed-precondition', 'Diese Auswahl kann gerade nicht mit Credits gekauft werden. Es wurden keine Credits abgebucht.', { reason: 'credit_sale_unavailable' });
}
// Use the very same balance rules as posting the sale. Existing debt may
// remain or decrease. Purchased or gifted credits never cover a shortfall.
function creditSaleCovered(profile, net) {
    var _a;
    // Only a new sale that draws on existing proceeds requires an unfrozen wallet.
    if (profile.creditsFrozen && net < 0)
        return false;
    return postSellerFunds(profile, net).changes.sellerDebtCents <= ((_a = profile.sellerDebtCents) !== null && _a !== void 0 ? _a : 0);
}
function creditSaleProceeds(gross, fee) {
    return gross - fee.commissionCents - fee.licenseCents;
}
function mediaCommission(grossCents, minimumCents, basisPoints = exports.mediaCommissionBps) {
    return grossCents === 0 ? 0 : Math.max(minimumCents, Math.round(grossCents * basisPoints / 10000));
}
function bookMediaSale(tx, seller, input, balances, route) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o;
    const { id, buyerId, avatarId, mediaId, mediaName, gross, stripeFee, method } = input;
    if (!seller.exists || seller.id === buyerId || !Number.isSafeInteger(gross) || gross < 0 || !gross && !input.sellerCartFee ||
        !Number.isSafeInteger(stripeFee) || stripeFee < 0)
        throw Error('Invalid sale');
    const minimumFeeCents = (_a = input.minimumFeeCents) !== null && _a !== void 0 ? _a : exports.mediaMinimumFeeCents;
    const commissionBps = (_b = input.commissionBps) !== null && _b !== void 0 ? _b : exports.mediaCommissionBps;
    const direct = input.directFee, rounded = direct !== undefined || method === 'credits';
    const profile = (_c = balances === null || balances === void 0 ? void 0 : balances.get(seller.id)) !== null && _c !== void 0 ? _c : seller.data();
    const feePolicy = input.sellerCartFee ? 'seller-basket-ceil-v1' : (_d = direct === null || direct === void 0 ? void 0 : direct.feePolicy) !== null && _d !== void 0 ? _d : (method === 'credits' ? 'basket-ceil-v2' : 'ceil-v1');
    const license = input.musicLicense ? (input.sellerCartFee ?
        { ...input.musicLicense, allocationPolicy: 'seller-basket-ceil-v1', reserveCents: input.sellerCartFee.licenseCents, surplusMicros: input.sellerCartFee.licenseRoundingMicros, previousSurplusMicros: 0 } : (direct === null || direct === void 0 ? void 0 : direct.feePolicy) === 'basket-ceil-v2' ?
        { ...input.musicLicense, allocationPolicy: direct.feePolicy, reserveCents: direct.licenseCents, surplusMicros: direct.licenseRoundingMicros, previousSurplusMicros: 0 } :
        rounded ? (0, mediaMusicLicense_1.roundMusicSale)(input.musicLicense) : (0, mediaMusicLicense_1.allocateMusicReserve)(input.musicLicense, profile.musicReserveSurplusMicros)) : null;
    const breakdown = (_f = (_e = direct !== null && direct !== void 0 ? direct : input.sellerCartFee) !== null && _e !== void 0 ? _e : input.creditFee) !== null && _f !== void 0 ? _f : (rounded ? (0, mediaDirectFees_1.roundedSaleFees)(gross, (_g = license === null || license === void 0 ? void 0 : license.royaltyMicros) !== null && _g !== void 0 ? _g : 0, minimumFeeCents, commissionBps) : undefined);
    const fee = (_h = breakdown === null || breakdown === void 0 ? void 0 : breakdown.commissionCents) !== null && _h !== void 0 ? _h : mediaCommission(gross, minimumFeeCents, commissionBps);
    const reserve = (_j = license === null || license === void 0 ? void 0 : license.reserveCents) !== null && _j !== void 0 ? _j : 0;
    if (!Number.isSafeInteger(reserve) || reserve < 0)
        throw Error('Invalid music license reserve');
    if (direct && (method !== 'stripe' || !input.chargeId || direct.grossCents !== gross || direct.stripeFeeCents !== stripeFee ||
        direct.commissionCents !== fee || direct.licenseCents !== reserve))
        throw Error('Invalid direct sale');
    const applicationFeeCents = (_k = direct === null || direct === void 0 ? void 0 : direct.applicationFeeCents) !== null && _k !== void 0 ? _k : fee + reserve;
    const merchantTax = (_l = input.merchantTaxCents) !== null && _l !== void 0 ? _l : 0;
    if (!Number.isSafeInteger(merchantTax) || merchantTax < 0 || merchantTax > gross)
        throw Error('Invalid merchant tax');
    const net = gross - applicationFeeCents - stripeFee - merchantTax;
    const connect = !direct && input.destination !== undefined;
    if (connect && (method !== 'stripe' || !input.chargeId || !input.chargeCurrency))
        throw Error('Invalid transfer basis');
    const funds = connect || direct ? null : postSellerFunds(profile, net, net);
    if (funds)
        balances === null || balances === void 0 ? void 0 : balances.set(seller.id, { ...profile, ...funds.changes });
    const createdAt = admin.firestore.FieldValue.serverTimestamp();
    const fields = { sellerId: seller.id, buyerId, avatarId, mediaId, mediaName, transactionId: id, method, ...(input.position && { position: input.position }),
        grossCents: gross, minimumFeeCents, commissionBps, platformFeeCents: fee, stripeFeeCents: stripeFee, licenseReserveCents: reserve, originalNetCents: net, netCents: net, creditUnit: 'cent',
        ...(input.notBefore && { availableAt: input.notBefore, merchantTaxCents: merchantTax }),
        ...(breakdown && { ...breakdown, feePolicy, applicationFeeCents }), ...(input.payout && { payout: input.payout }),
        ...(direct && { payoutMethod: 'stripe_direct', stripeAccount: direct.account, applicationFeeId: direct.applicationFeeId,
            directFeeOrder: direct.orderKey, feeCurrencyAdjustmentCents: direct.feeCurrencyAdjustmentCents,
            feeCurrencyAdjustmentMicros: direct.feeCurrencyAdjustmentMicros }),
        currency: 'eur', createdAt, status: 'completed', ...(input.balanceTransaction && { balanceTransaction: input.balanceTransaction, chargeId: input.chargeId }) };
    tx.create(seller.ref.collection('sales').doc(id), { ...fields, amount: gross / 100, platformFee: fee / 100,
        ...((license === null || license === void 0 ? void 0 : license.schema) === 'society-download-v1' && { licenseSocieties: license.allocations.map(a => a.society) }),
        sellerEarnings: net / 100, credits: connect || direct ? 0 : net, ...(connect && { payoutMethod: 'stripe_connect', transferStatus: net > 0 ? 'pending' : net === 0 ? 'no_transfer' : 'uncovered',
            transferredCents: 0, uncoveredCents: Math.max(0, -net), destination: input.destination, chargeCurrency: input.chargeCurrency,
            ...(input.chargeAmountMinor != null && { chargeAmountMinor: input.chargeAmountMinor }), exchangeRate: (_m = input.exchangeRate) !== null && _m !== void 0 ? _m : null }) });
    tx.create(seller.ref.collection('transactions').doc('sale_' + id), { ...fields, userId: seller.id,
        type: direct ? 'media_direct_sale' : connect ? 'media_connect_sale' : 'credit_earned', credits: (_o = funds === null || funds === void 0 ? void 0 : funds.walletDelta) !== null && _o !== void 0 ? _o : 0 });
    tx.update(seller.ref, { ...funds === null || funds === void 0 ? void 0 : funds.changes, totalEarnings: admin.firestore.FieldValue.increment(net / 100) });
    if (license)
        (0, mediaMusicLicense_1.bookMusicLicense)(tx, id, seller.id, license);
    if (connect && !input.payout)
        (0, mediaConnectSettlement_1.queueConnectSale)(tx, seller.id, id, input.destination, input.chargeId, input.chargeCurrency, { grossCents: gross, platformFeeCents: fee, stripeFeeCents: stripeFee, licenseReserveCents: reserve, originalNetCents: net }, input.liveMode === true, undefined, input.notBefore);
    if (input.chargeId) {
        tx.create(route !== null && route !== void 0 ? route : seller.ref.firestore.collection('mediaChargeSettlements').doc(input.chargeId), { sellerId: seller.id, saleId: id, gross, minimumFeeCents, commissionBps, saleFee: stripeFee, grossChange: 0, refundFee: 0, net, ...(input.notBefore && { notBefore: input.notBefore, merchantTaxCents: merchantTax }),
            licenseReserveCents: reserve, ...(input.payout && { payout: input.payout }), ...(input.sellerCartFee && { feePolicy, originalCommissionCents: fee }), ...(connect && { payoutMethod: 'stripe_connect' }), ...(direct && { payoutMethod: 'stripe_direct',
                stripeAccount: direct.account, feePolicy, directFeeOrder: direct.orderKey, applicationFeeId: direct.applicationFeeId,
                directLine: direct.id, applicationFeeCents, liabilityMicros: direct.licenseLiabilityMicros }) });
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