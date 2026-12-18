"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isDirectChargeAccount = isDirectChargeAccount;
exports.isDirectChargeProfile = isDirectChargeProfile;
exports.sellerAccountStatus = sellerAccountStatus;
exports.sellerDashboardUrl = sellerDashboardUrl;
exports.sellerDisconnectAction = sellerDisconnectAction;
exports.disconnectConnectedAccount = disconnectConnectedAccount;
const https_1 = require("firebase-functions/v1/https");
function isDirectChargeAccount(account) {
    var _a, _b, _c, _d;
    return !account.deleted && ((_b = (_a = account.controller) === null || _a === void 0 ? void 0 : _a.fees) === null || _b === void 0 ? void 0 : _b.payer) === 'account' &&
        ((_d = (_c = account.controller) === null || _c === void 0 ? void 0 : _c.losses) === null || _d === void 0 ? void 0 : _d.payments) === 'stripe';
}
function isDirectChargeProfile(profile) {
    return typeof (profile === null || profile === void 0 ? void 0 : profile.stripeConnectAccountId) === 'string' && !!profile.stripeConnectAccountId &&
        profile.stripeDirectChargeAccountId === profile.stripeConnectAccountId;
}
function sellerAccountStatus(account) {
    var _a;
    if (!isDirectChargeAccount(account))
        return 'reconnect_required';
    if (account.details_submitted && account.charges_enabled && account.payouts_enabled)
        return 'active';
    return ((_a = account.requirements) === null || _a === void 0 ? void 0 : _a.disabled_reason) ? 'restricted' : 'pending';
}
function hasFullDashboard(account) {
    var _a, _b;
    return ((_b = (_a = account.controller) === null || _a === void 0 ? void 0 : _a.stripe_dashboard) === null || _b === void 0 ? void 0 : _b.type) === 'full' || account.type === 'standard';
}
async function sellerDashboardUrl(stripe, account) {
    if (hasFullDashboard(account))
        return 'https://dashboard.stripe.com/';
    return (await stripe.accounts.createLoginLink(account.id)).url;
}
function sellerDisconnectAction(account) {
    return hasFullDashboard(account) ? 'unlink' : 'delete';
}
async function disconnectConnectedAccount(stripe, account, confirmation, clientId) {
    const action = sellerDisconnectAction(account);
    if (confirmation !== action)
        throw new https_1.HttpsError('failed-precondition', 'Confirm the current account action.');
    if (action === 'unlink') {
        if (!clientId)
            throw new https_1.HttpsError('failed-precondition', 'Die Plattform muss für die Kontotrennung ihre Stripe Connect Client-ID hinterlegen.');
        await stripe.oauth.deauthorize({ client_id: clientId, stripe_user_id: account.id });
        return;
    }
    await stripe.accounts.del(account.id);
}
//# sourceMappingURL=directChargeAccount.js.map