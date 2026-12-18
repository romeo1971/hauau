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
exports.sellerAccountBinding = void 0;
exports.accountDeletionPending = accountDeletionPending;
exports.activeAccountOwners = activeAccountOwners;
exports.customerForUser = customerForUser;
exports.isHistoricalSellerAccount = isHistoricalSellerAccount;
exports.stripeAccountBelongsTo = stripeAccountBelongsTo;
exports.sellerUidForStripeAccount = sellerUidForStripeAccount;
exports.ownedStripeAccount = ownedStripeAccount;
exports.requireCard = requireCard;
const admin = __importStar(require("firebase-admin"));
const v1_1 = require("firebase-functions/v1");
const mediaPricing_1 = require("./mediaPricing");
// The Auth deletion trigger is asynchronous. Include the reservation made
// before Auth is called, in the same transaction as the new financial effect.
async function accountDeletionPending(tx, uid) {
    const db = admin.firestore();
    const [job, guard] = await tx.getAll(db.doc('accountErasures/' + uid), db.doc('creditPackageOrders/' + uid));
    return job.exists || guard.get('deletionUntil') > Date.now();
}
// Batch the same two checks as accountDeletionPending once per distinct owner.
// Checkpoints pass their read transaction so the markers match the avatar snapshot.
async function activeAccountOwners(db, owners, tx) {
    const ids = [...new Set(owners.filter(mediaPricing_1.validMediaId))];
    if (!ids.length)
        return new Set();
    const refs = ids.flatMap(uid => [
        db.collection('accountErasures').doc(uid), db.collection('creditPackageOrders').doc(uid),
    ]);
    const markers = await (tx !== null && tx !== void 0 ? tx : db).getAll(...refs, { fieldMask: ['deletionUntil'] });
    const now = Date.now();
    return new Set(ids.filter((_, i) => !(markers[2 * i].exists || markers[2 * i + 1].get('deletionUntil') > now)));
}
async function customerForUser(stripe, uid, create = false) {
    var _a;
    const ref = admin.firestore().collection('users').doc(uid);
    const profile = await ref.get();
    if (!profile.exists)
        throw new v1_1.https.HttpsError('not-found', 'User nicht gefunden');
    const id = profile.get('stripeCustomerId');
    if (id) {
        const customer = await stripe.customers.retrieve(id);
        if (customer.deleted || ((_a = customer.metadata) === null || _a === void 0 ? void 0 : _a.userId) !== uid) {
            throw new v1_1.https.HttpsError('permission-denied', 'Stripe-Kundenzuordnung nicht bestätigt');
        }
        return customer;
    }
    if (!create)
        return null;
    if (await ref.firestore.runTransaction(tx => accountDeletionPending(tx, uid))) {
        throw new v1_1.https.HttpsError('failed-precondition', 'Account unavailable');
    }
    const customer = await stripe.customers.create({ metadata: { userId: uid } }, {
        idempotencyKey: 'profile-customer-' + uid + '-' + profile.createTime.toMillis(),
    });
    await ref.firestore.runTransaction(async (tx) => {
        var _a;
        const current = await tx.get(ref);
        if (!current.exists || !((_a = current.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(profile.createTime)) || await accountDeletionPending(tx, uid) ||
            (current.get('stripeCustomerId') && current.get('stripeCustomerId') !== customer.id)) {
            throw new v1_1.https.HttpsError('aborted', 'Stripe-Kundenzuordnung hat sich geändert');
        }
        if (!current.get('stripeCustomerId'))
            tx.update(ref, { stripeCustomerId: customer.id });
    });
    return customer;
}
const sellerAccountBinding = (accountId) => admin.firestore().collection('stripeSellerBindings').doc(accountId);
exports.sellerAccountBinding = sellerAccountBinding;
async function isHistoricalSellerAccount(tx, uid, accountId) {
    const binding = await tx.get((0, exports.sellerAccountBinding)(accountId));
    return binding.get('uid') === uid && binding.get('status') === 'superseded';
}
/** Stripe metadata can be edited. The authoritative association is written by Hauau. */
async function stripeAccountBelongsTo(account, uid) {
    var _a, _b;
    const binding = await (0, exports.sellerAccountBinding)(account.id).get();
    if (binding.exists)
        return binding.get('uid') === uid &&
            ['active', 'superseded'].includes(binding.get('status'));
    const profile = admin.firestore().collection('users').doc(uid);
    if ((await profile.get()).get('stripeConnectAccountId') !== account.id)
        return false;
    if ((_a = account.metadata) === null || _a === void 0 ? void 0 : _a.userId)
        return account.metadata.userId === uid;
    const operation = (_b = account.metadata) === null || _b === void 0 ? void 0 : _b.onboardingId;
    if (!operation)
        return false;
    const order = await profile.collection('sellerOnboarding').doc('current').get();
    return order.get('state') === 'linked' && order.get('accountId') === account.id && order.get('id') === operation;
}
async function sellerUidForStripeAccount(account) {
    const binding = await (0, exports.sellerAccountBinding)(account.id).get();
    if (binding.exists)
        return binding.get('status') === 'active' ? binding.get('uid') : null;
    const matches = await admin.firestore().collection('users').where('stripeConnectAccountId', '==', account.id).limit(2).get();
    if (matches.size !== 1)
        return null;
    const uid = matches.docs[0].id;
    return await stripeAccountBelongsTo(account, uid) ? uid : null;
}
async function ownedStripeAccount(stripe, accountId, uid) {
    const account = await stripe.accounts.retrieve(accountId);
    if (!await stripeAccountBelongsTo(account, uid)) {
        throw new v1_1.https.HttpsError('permission-denied', 'Stripe-Kontozuordnung nicht bestätigt');
    }
    return account;
}
async function requireCard(stripe, customer, cardId) {
    if (!customer || typeof cardId !== 'string' || !cardId) {
        throw new v1_1.https.HttpsError('permission-denied', 'Zahlungsmethode nicht zugeordnet');
    }
    const card = await stripe.paymentMethods.retrieve(cardId);
    if (card.type !== 'card' || card.customer !== customer.id) {
        throw new v1_1.https.HttpsError('permission-denied', 'Zahlungsmethode nicht zugeordnet');
    }
}
//# sourceMappingURL=stripeAccountOwner.js.map