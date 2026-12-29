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
exports.providerWork = providerWork;
const node_crypto_1 = require("node:crypto");
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
// The gallery processes photos sequentially and the chat recorder sends one
// segment at a time. Enforce that across tabs and function instances. Never
// persist media, text, or provider responses. Erasure removes user_settings.
async function providerWork(uid, kind, input, timeoutMs, run, authorize) {
    const db = admin.firestore();
    const ref = db.doc('user_settings/' + uid + '/providerWork/' + kind);
    const claim = (0, node_crypto_1.randomUUID)();
    const digest = (0, node_crypto_1.createHash)('sha256').update(uid).update(input).digest('hex');
    await db.runTransaction(async (tx) => {
        if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
            throw new https_1.HttpsError('permission-denied', 'Account unavailable.');
        const saved = await tx.get(ref);
        if (saved.get('until') > Date.now() && (saved.get('claim') || saved.get('digest') === digest))
            throw new https_1.HttpsError('resource-exhausted', 'Request already submitted.');
        await (authorize === null || authorize === void 0 ? void 0 : authorize(tx));
        tx.set(ref, { claim, digest, until: Date.now() + timeoutMs });
    });
    let success = false;
    try {
        const result = await run();
        success = true;
        return result;
    }
    finally {
        // Failed calls can be retried immediately. A timed-out worker never
        // unlocks a newer request or recreates a deleted account's marker.
        await db.runTransaction(async (tx) => {
            const current = await tx.get(ref);
            if (current.get('claim') !== claim)
                return;
            if (success)
                tx.update(ref, { claim: null });
            else
                tx.delete(ref);
        });
    }
}
//# sourceMappingURL=providerWork.js.map