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
exports.releaseStalledLiveAvatarPayments = exports.getPaidLiveAvatarStatus = exports.createPaidLiveAvatar = void 0;
exports.reconcileLiveAvatarPayments = reconcileLiveAvatarPayments;
const chatCapabilities_1 = require("./chatCapabilities");
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const serviceCredits_1 = require("./serviceCredits");
const avatarTraining_1 = require("./avatarTraining");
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
const stamp = () => admin.firestore.FieldValue.serverTimestamp();
function recorded(receipt) {
    const agentId = receipt.get('agentId');
    return { status: receipt.get('state'), ...(typeof agentId === 'string' && { agentId }) };
}
function expired(receipt, now) {
    var _a, _b;
    const state = receipt.get('state');
    if (state === 'submitted') {
        // Give accepted jobs the full 30-minute recovery window, beyond the five-minute interactive poll.
        const accepted = (_a = receipt.get('submittedAt')) !== null && _a !== void 0 ? _a : receipt.updateTime;
        return now - accepted.toMillis() >= 30 * 60000;
    }
    if (state !== 'paid' && state !== 'submitting')
        return false;
    // updateTime also covers older 'submitting' receipts without a claim timestamp.
    const touched = (_b = receipt.get('submittingAt')) !== null && _b !== void 0 ? _b : receipt.updateTime;
    return touched && now - touched.toMillis() >= (state === 'paid' ? 30 : 5) * 60000;
}
function publishAvatar(tx, avatar, receipt) {
    var _a, _b;
    const version = (_a = receipt.get('createdAt')) !== null && _a !== void 0 ? _a : receipt.createTime;
    const current = avatar.get('liveAvatar');
    const previous = (_b = current === null || current === void 0 ? void 0 : current.requestedAt) !== null && _b !== void 0 ? _b : current === null || current === void 0 ? void 0 : current.createdAt;
    if (!(previous === null || previous === void 0 ? void 0 : previous.toMillis) || previous.toMillis() <= version.toMillis()) {
        tx.update(avatar.ref, { liveAvatar: { agentId: receipt.get('agentId'), model: receipt.get('model'), createdAt: stamp(), requestedAt: version } });
    }
}
async function settleExpired(receipt, tx, now, avatar) {
    if (expired(receipt, now))
        return (0, serviceCredits_1.refundLiveAvatar)(tx, receipt, 'handoff_expired');
    // Older clients published the model after a separate status write. Recover an interrupted handoff on replay.
    if (receipt.get('state') === 'ready' && receipt.get('agentId') && !receipt.get('avatarPublished')) {
        publishAvatar(tx, avatar, receipt);
        tx.update(receipt.ref, { avatarPublished: true });
    }
    return recorded(receipt);
}
exports.createPaidLiveAvatar = (0, https_1.onCall)(options, async ({ auth, data }) => {
    if (!(0, chatCapabilities_1.liveVoiceChat)())
        throw new https_1.HttpsError('unavailable', 'Live voice unavailable.');
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to create an avatar.');
    const db = admin.firestore();
    const payment = (0, serviceCredits_1.generationRef)(auth.uid, data === null || data === void 0 ? void 0 : data.requestId);
    const claim = await db.runTransaction(async (tx) => {
        const avatar = await (0, serviceCredits_1.ownedAvatar)(tx, auth.uid, data === null || data === void 0 ? void 0 : data.avatarId);
        const receipt = await tx.get(payment);
        if (!receipt.exists || receipt.get('avatarId') !== avatar.id || (receipt.get('creditUnit') === 'cent' ? receipt.get('credits') : receipt.get('credits') * 10) !== serviceCredits_1.liveAvatarCost) {
            throw new https_1.HttpsError('failed-precondition', 'Payment required.');
        }
        if (expired(receipt, Date.now()) || receipt.get('state') !== 'paid') {
            return { existing: await settleExpired(receipt, tx, Date.now(), avatar) };
        }
        const image = avatarAsset(data.imageUrl, avatar.id, auth.uid);
        const audio = avatarAsset(data.audioUrl, avatar.id, auth.uid);
        tx.update(payment, { state: 'submitting', submittingAt: stamp() });
        const name = [avatar.get('firstName'), avatar.get('lastName')].filter(Boolean).join(' ');
        return { input: { image, audio, prompt: 'Du bist ' + name + '. Antworte in einem freundlichen und hilfsbereiten Ton.' } };
    });
    if (claim.existing)
        return claim.existing;
    // Only the transaction that claimed the payment sends the POST. Replays either
    // see the saved provider ID, wait for this claim, or observe the credit refund.
    let agentId;
    try {
        const response = await fetch(provider + '/generate', {
            method: 'POST', headers: { ...secretHeader(), 'Content-Type': 'application/json' },
            body: JSON.stringify(claim.input), signal: AbortSignal.timeout(90000),
        });
        if (response.ok) {
            const result = await response.json();
            if (typeof result.agent_id === 'string' && result.agent_id.trim())
                agentId = result.agent_id;
        }
    }
    catch (_a) {
        // A lost response and an accepted job without an ID are indistinguishable.
    }
    return db.runTransaction(async (tx) => {
        const receipt = await tx.get(payment);
        if (receipt.get('state') !== 'submitting')
            return recorded(receipt);
        if (!agentId)
            return (0, serviceCredits_1.refundLiveAvatar)(tx, receipt, 'missing_provider_confirmation');
        tx.update(payment, { state: 'submitted', agentId, submittedAt: stamp() });
        return { status: 'submitted', agentId };
    });
});
exports.getPaidLiveAvatarStatus = (0, https_1.onCall)(options, async ({ auth, data }) => {
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to check the avatar.');
    const db = admin.firestore();
    const payment = (0, serviceCredits_1.generationRef)(auth.uid, data === null || data === void 0 ? void 0 : data.requestId);
    const saved = await db.runTransaction(async (tx) => {
        const avatar = await (0, serviceCredits_1.ownedAvatar)(tx, auth.uid, data === null || data === void 0 ? void 0 : data.avatarId);
        const receipt = await tx.get(payment);
        if (!receipt.exists || receipt.get('avatarId') !== avatar.id)
            throw new https_1.HttpsError('not-found', 'Generation not found.');
        return settleExpired(receipt, tx, Date.now(), avatar);
    });
    if (saved.status !== 'submitted' || !saved.agentId)
        return saved;
    return finishSubmittedAvatar(payment, saved.agentId);
});
async function finishSubmittedAvatar(payment, agentId) {
    var _a, _b;
    const db = payment.firestore;
    const response = await fetch(provider + '/status/' + encodeURIComponent(agentId), {
        headers: secretHeader(), signal: AbortSignal.timeout(30000),
    });
    if (!response.ok)
        throw new https_1.HttpsError('unavailable', 'Avatar status unavailable.');
    const result = await response.json();
    const status = (_b = (_a = result.data) === null || _a === void 0 ? void 0 : _a.status) !== null && _b !== void 0 ? _b : 'pending';
    if (status !== 'ready' && status !== 'failed')
        return { status, agentId };
    return db.runTransaction(async (tx) => {
        const receipt = await tx.get(payment);
        if (receipt.get('state') !== 'submitted' || receipt.get('agentId') !== agentId)
            return recorded(receipt);
        if (expired(receipt, Date.now()))
            return (0, serviceCredits_1.refundLiveAvatar)(tx, receipt, 'confirmation_expired');
        if (status === 'failed')
            return (0, serviceCredits_1.refundLiveAvatar)(tx, receipt, 'provider_failed');
        const avatar = await tx.get(db.collection('avatars').doc(receipt.get('avatarId')));
        if (!avatar.exists || avatar.get('deleting') || avatar.get('userId') !== payment.parent.parent.id) {
            return (0, serviceCredits_1.refundLiveAvatar)(tx, receipt, 'avatar_unavailable');
        }
        publishAvatar(tx, avatar, receipt);
        tx.update(payment, { state: 'ready', avatarPublished: true, readyAt: stamp() });
        return { status, agentId };
    });
}
// Payments also settle when the client never reopens the screen.
async function reconcileLiveAvatarPayments(now) {
    const db = admin.firestore();
    const query = db.collectionGroup('requests').where('state', 'in', ['paid', 'submitting', 'submitted', 'trainingRunning'])
        .orderBy(admin.firestore.FieldPath.documentId()).limit(100);
    let cursor;
    let failure;
    do {
        const page = await (cursor ? query.startAfter(cursor) : query).get();
        const processCandidate = async (candidate) => {
            const parts = candidate.ref.path.split('/');
            if (parts.length !== 4)
                return;
            try {
                if (parts[0] === 'avatarTrainingPayments') {
                    if (candidate.get('state') === 'trainingRunning')
                        await (0, avatarTraining_1.reconcileTraining)(candidate, now);
                    return;
                }
                if (parts[0] !== 'liveAvatarPayments')
                    return;
                if (candidate.get('state') === 'submitted' && !expired(candidate, now)) {
                    await finishSubmittedAvatar(candidate.ref, candidate.get('agentId'));
                    return;
                }
                if (!expired(candidate, now))
                    return;
                await db.runTransaction(async (tx) => {
                    const current = await tx.get(candidate.ref);
                    if (current.exists && expired(current, now))
                        await (0, serviceCredits_1.refundLiveAvatar)(tx, current, 'handoff_expired');
                });
            }
            catch (error) {
                // A corrupt historical payment must not prevent other users' refunds.
                failure = error;
            }
        };
        for (let i = 0; i < page.docs.length; i += 8) {
            await Promise.all(page.docs.slice(i, i + 8).map(processCandidate));
        }
        cursor = page.size === 100 ? page.docs[page.size - 1] : undefined;
    } while (cursor);
    if (failure)
        throw failure;
}
exports.releaseStalledLiveAvatarPayments = (0, scheduler_1.onSchedule)({
    schedule: 'every 5 minutes', region: 'us-central1', timeoutSeconds: 300, secrets: ['BITHUMAN_API_SECRET'],
}, async () => { await reconcileLiveAvatarPayments(Date.now()); });
//# sourceMappingURL=liveAvatarGeneration.js.map