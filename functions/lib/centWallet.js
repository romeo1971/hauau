"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.walletAmount = walletAmount;
exports.normalizeWallet = normalizeWallet;
exports.walletChanges = walletChanges;
const firebase_admin_1 = require("firebase-admin");
const fields = ['credits', 'creditsPurchased', 'creditsSpent', 'creditsEarned'];
function walletAmount(profile, field = 'credits') {
    var _a, _b;
    const stored = (_a = profile === null || profile === void 0 ? void 0 : profile[field]) !== null && _a !== void 0 ? _a : 0;
    if (!Number.isSafeInteger(stored) || stored < 0)
        throw Error('Invalid credit balance');
    if ((profile === null || profile === void 0 ? void 0 : profile.walletVersion) === 2)
        return stored;
    if ((profile === null || profile === void 0 ? void 0 : profile.walletVersion) != null)
        throw Error('Unknown wallet version');
    const remainder = (_b = profile === null || profile === void 0 ? void 0 : profile[field + 'Remainder']) !== null && _b !== void 0 ? _b : 0;
    const total = stored * 10 + remainder;
    if (!Number.isSafeInteger(remainder) || remainder < 0 || remainder > 9 || !Number.isSafeInteger(total))
        throw Error('Invalid historical credit balance');
    return total;
}
async function normalizeWallet(ref, authorize) {
    return ref.firestore.runTransaction(async (tx) => {
        var _a;
        await (authorize === null || authorize === void 0 ? void 0 : authorize(tx));
        const profile = await tx.get(ref);
        if (!profile.exists)
            return null;
        const data = profile.data();
        if (data.walletVersion !== 2)
            tx.update(ref, walletChanges(data));
        return { credits: walletAmount(data), withdrawable: (_a = data.redeemableCredits) !== null && _a !== void 0 ? _a : 0,
            frozen: data.creditsFrozen === true, payoutHold: data.payoutsFrozen === true };
    });
}
// Upgrade all counters together so a retry or a simultaneous booking cannot convert twice.
function walletChanges(profile, deltas = {}) {
    var _a;
    const changes = { walletVersion: 2 };
    for (const field of fields) {
        if ((profile === null || profile === void 0 ? void 0 : profile.walletVersion) === 2 && deltas[field] === undefined)
            continue;
        const amount = walletAmount(profile, field) + ((_a = deltas[field]) !== null && _a !== void 0 ? _a : 0);
        if (!Number.isSafeInteger(amount) || amount < 0)
            throw Error('Invalid credit change');
        changes[field] = amount;
        if (profile && field + 'Remainder' in profile)
            changes[field + 'Remainder'] = firebase_admin_1.firestore.FieldValue.delete();
    }
    return changes;
}
//# sourceMappingURL=centWallet.js.map