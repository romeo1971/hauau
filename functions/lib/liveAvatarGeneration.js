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
exports.getPaidLiveAvatarStatus = exports.createPaidLiveAvatar = void 0;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const serviceCredits_1 = require("./serviceCredits");
const options = { region: 'us-central1', secrets: ['BITHUMAN_API_SECRET'], timeoutSeconds: 120 };
const provider = 'https://public.api.bithuman.ai/v1/agent';
const secretHeader = () => ({ 'api-secret': process.env.BITHUMAN_API_SECRET });
function avatarAsset(value, avatarId, uid) {
    if (typeof value === 'string') {
        const url = URL.canParse(value) ? new URL(value) : null;
        const bucket = admin.storage().bucket().name;
        if ((url === null || url === void 0 ? void 0 : url.protocol) === 'https:') {
            const prefix = url.host === 'firebasestorage.googleapis.com' ? '/v0/b/' + bucket + '/o/' :
                url.host === 'storage.googleapis.com' ? '/' + bucket + '/' :
                    url.host === bucket + '.storage.googleapis.com' ? '/' : null;
            if (prefix && url.pathname.startsWith(prefix)) {
                const path = decodeURIComponent(url.pathname.slice(prefix.length));
                if (path.startsWith('avatars/' + avatarId + '/') || path.startsWith('users/' + uid + '/'))
                    return value;
            }
        }
    }
    throw new https_1.HttpsError('invalid-argument', 'Select media belonging to this avatar.');
}
exports.createPaidLiveAvatar = (0, https_1.onCall)(options, async ({ auth, data }) => {
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to create an avatar.');
    const db = admin.firestore();
    const payment = (0, serviceCredits_1.generationRef)(auth.uid, data === null || data === void 0 ? void 0 : data.requestId);
    const claim = await db.runTransaction(async (tx) => {
        const avatar = await (0, serviceCredits_1.ownedAvatar)(tx, auth.uid, data === null || data === void 0 ? void 0 : data.avatarId);
        const receipt = await tx.get(payment);
        if (!receipt.exists || receipt.get('avatarId') !== avatar.id || receipt.get('credits') !== serviceCredits_1.liveAvatarCost) {
            throw new https_1.HttpsError('failed-precondition', 'Payment required.');
        }
        if (receipt.get('agentId'))
            return { agentId: receipt.get('agentId') };
        if (receipt.get('state') !== 'paid')
            throw new https_1.HttpsError('aborted', 'Generation is already pending.');
        const image = avatarAsset(data.imageUrl, avatar.id, auth.uid);
        const audio = avatarAsset(data.audioUrl, avatar.id, auth.uid);
        tx.update(payment, { state: 'submitting' });
        const name = [avatar.get('firstName'), avatar.get('lastName')].filter(Boolean).join(' ');
        return { input: { image, audio, prompt: 'Du bist ' + name + '. Antworte in einem freundlichen und hilfsbereiten Ton.' } };
    });
    if (claim.agentId)
        return { agentId: claim.agentId };
    // After a lost response the provider may already have accepted a paid job.
    // Keep the reservation pending until its outcome is known.
    const response = await fetch(provider + '/generate', {
        method: 'POST', headers: { ...secretHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify(claim.input),
    });
    if (!response.ok) {
        if ([400, 401, 403, 422, 429].includes(response.status))
            await payment.update({ state: 'paid' });
        throw new https_1.HttpsError('unavailable', 'Avatar generation unavailable.');
    }
    const { agent_id: agentId } = await response.json();
    if (!agentId)
        throw new https_1.HttpsError('unavailable', 'Provider confirmation missing.');
    await payment.update({ state: 'submitted', agentId });
    return { agentId };
});
exports.getPaidLiveAvatarStatus = (0, https_1.onCall)(options, async ({ auth, data }) => {
    var _a, _b;
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to check the avatar.');
    const payment = (0, serviceCredits_1.generationRef)(auth.uid, data === null || data === void 0 ? void 0 : data.requestId);
    const agentId = await admin.firestore().runTransaction(async (tx) => {
        const avatar = await (0, serviceCredits_1.ownedAvatar)(tx, auth.uid, data === null || data === void 0 ? void 0 : data.avatarId);
        const receipt = await tx.get(payment);
        if (receipt.get('avatarId') !== avatar.id || typeof receipt.get('agentId') !== 'string') {
            throw new https_1.HttpsError('not-found', 'Generation not found.');
        }
        return receipt.get('agentId');
    });
    const response = await fetch(provider + '/status/' + encodeURIComponent(agentId), { headers: secretHeader() });
    if (!response.ok)
        throw new https_1.HttpsError('unavailable', 'Avatar status unavailable.');
    const result = await response.json();
    return { status: (_b = (_a = result.data) === null || _a === void 0 ? void 0 : _a.status) !== null && _b !== void 0 ? _b : 'pending' };
});
//# sourceMappingURL=liveAvatarGeneration.js.map