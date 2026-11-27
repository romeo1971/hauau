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
exports.customerForUser = customerForUser;
exports.ownedStripeAccount = ownedStripeAccount;
exports.requireCard = requireCard;
const admin = __importStar(require("firebase-admin"));
const v1_1 = require("firebase-functions/v1");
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
    const customer = await stripe.customers.create({ metadata: { userId: uid } }, {
        idempotencyKey: 'profile-customer-' + uid + '-' + profile.createTime.toMillis(),
    });
    await ref.firestore.runTransaction(async (tx) => {
        var _a;
        const current = await tx.get(ref);
        if (!current.exists || !((_a = current.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(profile.createTime)) ||
            (current.get('stripeCustomerId') && current.get('stripeCustomerId') !== customer.id)) {
            throw new v1_1.https.HttpsError('aborted', 'Stripe-Kundenzuordnung hat sich geändert');
        }
        if (!current.get('stripeCustomerId'))
            tx.update(ref, { stripeCustomerId: customer.id });
    });
    return customer;
}
/** Legacy profile fields alone are not proof of provider-side account ownership. */
async function ownedStripeAccount(stripe, accountId, uid) {
    var _a;
    const account = await stripe.accounts.retrieve(accountId);
    if (((_a = account.metadata) === null || _a === void 0 ? void 0 : _a.userId) !== uid) {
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