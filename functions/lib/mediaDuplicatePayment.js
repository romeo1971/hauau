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
exports.refundDuplicate = refundDuplicate;
const admin = __importStar(require("firebase-admin"));
// A recorded request can outlive Stripe's idempotency-key retention. Recover the
// specific refund from the intent before asking Stripe to issue it again.
async function refundDuplicate(ref, client) {
    var _a;
    const record = (await ref.get()).data();
    if (record.status !== 'duplicate_refund_pending')
        return;
    const stripe = client();
    let refund;
    for await (const row of stripe.refunds.list({ payment_intent: record.paymentIntent, limit: 100 })) {
        if (((_a = row.metadata) === null || _a === void 0 ? void 0 : _a.mediaSessionId) === ref.id) {
            refund = row;
            break;
        }
        if (row.status !== 'failed' && row.status !== 'canceled') {
            // An unrelated partial or manual refund changes the refundable amount.
            await ref.update({ status: 'duplicate_review' });
            return;
        }
    }
    if (!refund) {
        refund = await stripe.refunds.create({ payment_intent: record.paymentIntent, reason: 'duplicate',
            metadata: { mediaSessionId: ref.id } }, { idempotencyKey: 'duplicate-media-' + ref.id });
    }
    await ref.update({ refundId: refund.id, refundStatus: refund.status,
        status: refund.status === 'succeeded' ? 'duplicate_refunded' :
            refund.status === 'pending' ? 'duplicate_refund_pending' : 'duplicate_review',
        updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    // Keep webhook delivery retries active while Stripe is processing.
    if (refund.status === 'pending')
        throw new Error('Refund pending');
}
//# sourceMappingURL=mediaDuplicatePayment.js.map