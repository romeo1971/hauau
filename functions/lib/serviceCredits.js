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
exports.spendServiceCredits = exports.normalizeCreditWallet = exports.isLiveAvatarModel = exports.liveAvatarCost = void 0;
exports.livePlaybackModel = livePlaybackModel;
exports.generationRef = generationRef;
exports.ownedAvatar = ownedAvatar;
exports.refundLiveAvatar = refundLiveAvatar;
const centWallet_1 = require("./centWallet");
const marketWallet_1 = require("./marketWallet");
const chatCapabilities_1 = require("./chatCapabilities");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
exports.liveAvatarCost = 250;
// bitHuman selects the rendering model when LiveKit opens AvatarSession.
// The agent generation API only receives the source media and prompt.
const isLiveAvatarModel = (value) => value === 'essence' || value === 'expression';
exports.isLiveAvatarModel = isLiveAvatarModel;
function livePlaybackModel(selected, readyModels) {
    if (!readyModels.length)
        return undefined;
    const recorded = new Set(readyModels.filter(value => value != null));
    // Legacy receipts can lack a model. Prefer a single recorded choice over
    // the SDK default whenever the old profile has no model of its own.
    const model = selected !== null && selected !== void 0 ? selected : (recorded.size === 0 ? 'essence' : recorded.size === 1 ? [...recorded][0] : undefined);
    return (0, exports.isLiveAvatarModel)(model) && (!recorded.size || recorded.has(model)) ? model : undefined;
}
function generationRef(uid, id) {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid generation request.');
    }
    return admin.firestore().collection('liveAvatarPayments').doc(uid).collection('requests').doc(id);
}
async function ownedAvatar(tx, uid, avatarId, operation = 'claim') {
    if (typeof avatarId !== 'string' || !avatarId || avatarId.includes('/') || ['.', '..'].includes(avatarId)) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid avatar.');
    }
    const db = admin.firestore();
    // The reversible preflight blocks new work. Only a committed erasure can
    // invalidate an existing result while it is being settled.
    const deleting = operation === 'claim' ? await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid) :
        (await tx.get(db.collection('accountErasures').doc(uid))).exists;
    if (deleting)
        throw new https_1.HttpsError('failed-precondition', 'Account unavailable.');
    const avatar = await tx.get(db.collection('avatars').doc(avatarId));
    if (avatar.get('userId') !== uid)
        throw new https_1.HttpsError('permission-denied', 'Avatar access denied.');
    if (avatar.get('deleting'))
        throw new https_1.HttpsError('failed-precondition', 'Avatar unavailable.');
    return avatar;
}
// The provider has no lookup by our request ID. The original debit and its
// compensating entry share a transaction with the terminal payment state.
async function refundLiveAvatar(tx, receipt, reason) {
    var _a;
    const uid = receipt.ref.parent.parent.id;
    const user = admin.firestore().collection('users').doc(uid);
    const debitId = receipt.get('transactionId');
    if (typeof debitId !== 'string' || !debitId || debitId.includes('/') || (receipt.get('creditUnit') === 'cent' ? receipt.get('credits') : receipt.get('credits') * 10) !== exports.liveAvatarCost) {
        throw new Error('Live avatar payment has no matching debit');
    }
    const debit = await tx.get(user.collection('transactions').doc(debitId));
    if (debit.get('userId') !== uid || debit.get('type') !== 'service_spent' || debit.get('service') !== 'liveAvatar' ||
        debit.get('avatarId') !== receipt.get('avatarId') || (debit.get('creditUnit') === 'cent' ? debit.get('credits') : debit.get('credits') * 10) !== exports.liveAvatarCost || debit.get('status') !== 'completed') {
        throw new Error('Live avatar debit does not match payment');
    }
    const profile = (await tx.get(user)).data();
    const amount = debit.get('creditUnit') === 'cent' ? debit.get('credits') : debit.get('credits') * 10;
    const refund = user.collection('transactions').doc();
    const now = admin.firestore.FieldValue.serverTimestamp();
    const { changes, debtOffsetCents } = (0, marketWallet_1.serviceRefundPosting)(profile, amount, (_a = debit.get('earnedUsed')) !== null && _a !== void 0 ? _a : 0);
    tx.create(refund, { type: 'service_refund', userId: uid, service: 'liveAvatar', credits: amount, creditUnit: 'cent', debtOffsetCents,
        avatarId: receipt.get('avatarId'), generationRequestId: receipt.id, originalTransactionId: debitId,
        status: 'completed', createdAt: now, reason });
    tx.update(debit.ref, { status: 'refunded', refundTransactionId: refund.id });
    tx.update(user, changes);
    tx.update(receipt.ref, { state: 'refunded', refundTransactionId: refund.id, refundedAt: now, reason });
    return { status: 'refunded' };
}
exports.normalizeCreditWallet = (0, https_1.onCall)({ region: 'us-central1' }, async (req) => {
    if (!req.auth)
        throw new https_1.HttpsError('unauthenticated', 'Anmeldung erforderlich.');
    const ref = admin.firestore().collection('users').doc(req.auth.uid);
    const result = await (0, centWallet_1.normalizeWallet)(ref);
    if (!result)
        throw new https_1.HttpsError('not-found', 'Profil fehlt.');
    return result;
});
exports.spendServiceCredits = (0, https_1.onCall)({ region: 'us-central1' }, async (req) => {
    var _a;
    const uid = (_a = req.auth) === null || _a === void 0 ? void 0 : _a.uid;
    if (!uid) {
        throw new https_1.HttpsError('unauthenticated', 'User must be authenticated');
    }
    const { credits, service, avatarId, metadata } = req.data || {};
    if (!(0, chatCapabilities_1.liveVoiceChat)() && (service === 'voiceCloneChat' || service === 'liveAvatar')) {
        throw new https_1.HttpsError('unavailable', 'Live voice unavailable.');
    }
    // Cloning and dynamics reserve their fee inside the validated generation request.
    if (service === 'voiceClone' || service === 'dynamics' || service === 'voiceClonePreview') {
        throw new https_1.HttpsError('failed-precondition', 'Submit the training request with the current app.');
    }
    const cost = req.data.creditUnit === 'cent' ? credits : credits * 10;
    if (!Number.isSafeInteger(credits) || !Number.isSafeInteger(cost) || cost <= 0) {
        throw new https_1.HttpsError('invalid-argument', 'credits must be a positive integer');
    }
    if (!service || typeof service !== 'string') {
        throw new https_1.HttpsError('invalid-argument', 'service is required');
    }
    const db = admin.firestore();
    const userRef = db.collection('users').doc(uid);
    const payment = service === 'liveAvatar'
        ? generationRef(uid, req.data.generationRequestId) : null;
    if (payment && (cost !== exports.liveAvatarCost || typeof (metadata === null || metadata === void 0 ? void 0 : metadata.model) !== 'string')) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid live avatar payment.');
    }
    return await db.runTransaction(async (tx) => {
        if (payment) {
            await ownedAvatar(tx, uid, avatarId);
            const previous = await tx.get(payment);
            if (previous.exists) {
                if (previous.get('avatarId') !== avatarId || previous.get('model') !== metadata.model) {
                    throw new https_1.HttpsError('already-exists', 'This payment belongs to a different request.');
                }
                return { ok: true, remaining: previous.get('remaining') };
            }
            if (!(0, exports.isLiveAvatarModel)(metadata.model)) {
                throw new https_1.HttpsError('invalid-argument', 'Invalid live avatar model.');
            }
        }
        else if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid)) {
            throw new https_1.HttpsError('failed-precondition', 'Account unavailable.');
        }
        const snap = await tx.get(userRef);
        const data = snap.data() || {};
        const current = (0, centWallet_1.walletAmount)(data);
        if (current < cost) {
            throw new https_1.HttpsError('failed-precondition', 'NOT_ENOUGH_CREDITS');
        }
        tx.set(userRef, {
            ...(0, marketWallet_1.debitWallet)(data, cost),
        }, { merge: true });
        const txRef = userRef.collection('transactions').doc();
        tx.set(txRef, {
            userId: uid,
            type: 'service_spent',
            ...(payment && { generationRequestId: payment.id, earnedUsed: Math.max(0, (0, marketWallet_1.earnedBalance)(data) - (current - cost)) }),
            service,
            credits: cost, creditUnit: 'cent',
            avatarId: avatarId || null,
            metadata: metadata || null,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            status: 'completed',
        });
        if (payment) {
            tx.create(payment, {
                avatarId, model: metadata.model, credits: cost, creditUnit: 'cent', transactionId: txRef.id,
                remaining: current - cost, state: 'paid', createdAt: admin.firestore.FieldValue.serverTimestamp(),
            });
        }
        return { ok: true, remaining: current - cost };
    });
});
//# sourceMappingURL=serviceCredits.js.map