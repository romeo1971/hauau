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
exports.spendServiceCredits = exports.liveAvatarCost = void 0;
exports.generationRef = generationRef;
exports.ownedAvatar = ownedAvatar;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
exports.liveAvatarCost = 25;
function generationRef(uid, id) {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid generation request.');
    }
    return admin.firestore().collection('liveAvatarPayments').doc(uid).collection('requests').doc(id);
}
async function ownedAvatar(tx, uid, avatarId) {
    if (typeof avatarId !== 'string' || !avatarId || avatarId.includes('/') || ['.', '..'].includes(avatarId)) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid avatar.');
    }
    const avatar = await tx.get(admin.firestore().collection('avatars').doc(avatarId));
    if (avatar.get('userId') !== uid)
        throw new https_1.HttpsError('permission-denied', 'Avatar access denied.');
    return avatar;
}
exports.spendServiceCredits = (0, https_1.onCall)({ region: 'us-central1' }, async (req) => {
    var _a;
    const uid = (_a = req.auth) === null || _a === void 0 ? void 0 : _a.uid;
    if (!uid) {
        throw new https_1.HttpsError('unauthenticated', 'User must be authenticated');
    }
    const { credits, service, avatarId, metadata } = req.data || {};
    const creditNum = parseInt(String(credits), 10);
    if (!creditNum || creditNum <= 0) {
        throw new https_1.HttpsError('invalid-argument', 'credits must be a positive integer');
    }
    if (!service || typeof service !== 'string') {
        throw new https_1.HttpsError('invalid-argument', 'service is required');
    }
    const db = admin.firestore();
    const userRef = db.collection('users').doc(uid);
    const payment = service === 'liveAvatar' && req.data.generationRequestId !== undefined
        ? generationRef(uid, req.data.generationRequestId) : null;
    if (payment && (credits !== exports.liveAvatarCost || typeof (metadata === null || metadata === void 0 ? void 0 : metadata.model) !== 'string')) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid live avatar payment.');
    }
    return await db.runTransaction(async (tx) => {
        var _a;
        if (payment) {
            await ownedAvatar(tx, uid, avatarId);
            const previous = await tx.get(payment);
            if (previous.exists) {
                if (previous.get('avatarId') !== avatarId || previous.get('model') !== metadata.model) {
                    throw new https_1.HttpsError('already-exists', 'This payment belongs to a different request.');
                }
                return { ok: true, remaining: previous.get('remaining') };
            }
        }
        const snap = await tx.get(userRef);
        const data = snap.data() || {};
        const current = (_a = data.credits) !== null && _a !== void 0 ? _a : 0;
        if (current < creditNum) {
            throw new https_1.HttpsError('failed-precondition', 'NOT_ENOUGH_CREDITS');
        }
        tx.set(userRef, {
            credits: admin.firestore.FieldValue.increment(-creditNum),
            creditsSpent: admin.firestore.FieldValue.increment(creditNum),
        }, { merge: true });
        const txRef = userRef.collection('transactions').doc();
        tx.set(txRef, {
            userId: uid,
            type: 'service_spent',
            service,
            credits: creditNum,
            avatarId: avatarId || null,
            metadata: metadata || null,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            status: 'completed',
        });
        if (payment) {
            tx.create(payment, {
                avatarId, model: metadata.model, credits: creditNum, transactionId: txRef.id,
                remaining: current - creditNum, state: 'paid', createdAt: admin.firestore.FieldValue.serverTimestamp(),
            });
        }
        return { ok: true, remaining: current - creditNum };
    });
});
//# sourceMappingURL=serviceCredits.js.map