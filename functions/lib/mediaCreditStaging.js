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
exports.onCreditMediaStageExpired = void 0;
exports.reserveCreditStage = reserveCreditStage;
exports.requireCreditStage = requireCreditStage;
exports.queueDeclinedCartCleanup = queueDeclinedCartCleanup;
exports.cleanupExpiredCreditStage = cleanupExpiredCreditStage;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const functions = __importStar(require("firebase-functions/v1"));
const mediaMoment_1 = require("./mediaMoment");
const collection = 'creditMediaStages';
// Reserve before copying any bytes. If the process stops before the debit,
// the TTL event can distinguish an abandoned copy from a buyer's only copy.
function reserveCreditStage(tx, receipt) {
    const ref = receipt.firestore.collection(collection).doc('credit-' + (0, node_crypto_1.randomUUID)());
    tx.create(ref, { receipt, expiresAt: firestore_1.Timestamp.fromMillis(Date.now() + 10 * 86400000) });
    return ref.id;
}
async function requireCreditStage(tx, receipt, key) {
    var _a;
    const stage = await tx.get(receipt.firestore.collection(collection).doc(key));
    if (((_a = stage.get('receipt')) === null || _a === void 0 ? void 0 : _a.path) !== receipt.path) {
        throw new functions.https.HttpsError('failed-precondition', 'Credit purchase preparation expired');
    }
}
// A rejected cart can have several originals, shared across repeated slots.
// The immediate cleanup runs after commit. This durable fallback also covers
// a lost response, storage outage or a concurrent copy finishing afterwards.
function queueDeclinedCartCleanup(tx, cart, keys) {
    const expiresAt = firestore_1.Timestamp.fromMillis(Date.now() + 60 * 60000);
    for (const key of keys) {
        tx.set(cart.firestore.collection(collection).doc(key), { receipt: cart, declinedCart: true, expiresAt });
    }
}
async function cleanupExpiredCreditStage(stage) {
    const receipt = await stage.get('receipt').get();
    if (stage.get('declinedCart') && receipt.exists &&
        (receipt.get('method') !== 'credits' || receipt.get('state') !== 'expired' ||
            receipt.get('reason') !== 'credit_sale_unavailable'))
        return;
    if (receipt.get('stagedOrderKey') !== stage.id)
        await (0, mediaMoment_1.releaseCheckoutFiles)(stage.id);
}
exports.onCreditMediaStageExpired = functions.region('us-central1').runWith({ failurePolicy: true })
    .firestore.document(collection + '/{key}').onDelete(cleanupExpiredCreditStage);
//# sourceMappingURL=mediaCreditStaging.js.map