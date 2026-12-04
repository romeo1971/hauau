"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sellerCheckoutAccount = sellerCheckoutAccount;
exports.assertSellerCanCharge = assertSellerCanCharge;
exports.checkoutScope = checkoutScope;
exports.matchesCheckoutScope = matchesCheckoutScope;
const https_1 = require("firebase-functions/v1/https");
const directChargeAccount_1 = require("./directChargeAccount");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
function sellerCheckoutAccount(profile) {
    if (!profile || !(0, directChargeAccount_1.isDirectChargeProfile)(profile))
        throw new https_1.HttpsError('failed-precondition', 'Bitte das Verkäuferkonto für direkte Kartenzahlungen einrichten.');
    return profile.stripeConnectAccountId;
}
async function assertSellerCanCharge(stripe, id, sellerId) {
    const account = await (0, stripeAccountOwner_1.ownedStripeAccount)(stripe, id, sellerId);
    if (account.id !== id || !(0, directChargeAccount_1.isDirectChargeAccount)(account) || !account.charges_enabled || !account.payouts_enabled)
        throw new https_1.HttpsError('failed-precondition', 'Das Verkäuferkonto kann derzeit keine direkten Kartenzahlungen annehmen.');
}
function checkoutScope(account) {
    if (account === undefined)
        return {};
    if (typeof account !== 'string' || !/^acct_[a-zA-Z0-9_]+$/.test(account))
        throw Error('Missing Stripe seller account');
    return { stripeAccount: account };
}
function matchesCheckoutScope(stored, account) {
    if (!stored)
        return account === undefined;
    return stored.stripeAccount === account && (!stored.directFees || !!account);
}
//# sourceMappingURL=mediaCheckoutScope.js.map