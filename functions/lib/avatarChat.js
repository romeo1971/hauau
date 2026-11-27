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
exports.avatarChat = void 0;
exports.confirmChatSpeech = confirmChatSpeech;
const preparedContent_1 = require("./preparedContent");
const avatarHttpAccess_1 = require("./avatarHttpAccess");
const publicAvatarDirectory_1 = require("./publicAvatarDirectory");
const https_1 = require("firebase-functions/v2/https");
const rag_service_1 = require("./rag_service");
const admin = __importStar(require("firebase-admin"));
const chatTurn_1 = require("./chatTurn");
// Admin init (idempotent)
if (!admin.apps.length) {
    try {
        admin.initializeApp();
    }
    catch (_) { }
}
// A lost acknowledgement leaves delivery uncertain even if the agent already spoke.
async function confirmChatSpeech(url, payload, timeoutMs = 4500) {
    try {
        const response = await fetch(url, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload), signal: AbortSignal.timeout(timeoutMs),
        });
        if ([400, 401, 403, 404, 405, 415, 422, 429].includes(response.status))
            return 'rejected';
        if (!response.ok)
            return 'unknown';
        const result = await response.json();
        if ((result === null || result === void 0 ? void 0 : result.status) === 'ok')
            return 'accepted';
        if ((result === null || result === void 0 ? void 0 : result.status) === 'ignored' || (result === null || result === void 0 ? void 0 : result.status) === 'rejected')
            return 'rejected';
        return 'unknown';
    }
    catch (_a) {
        return 'unknown';
    }
}
exports.avatarChat = (0, https_1.onRequest)({
    region: 'us-central1',
    cors: true,
    invoker: 'public',
    secrets: ['PINECONE_API_KEY', 'MISTRAL_API_KEY']
}, async (req, res) => {
    if (req.method === 'OPTIONS') {
        res.status(204).send('');
        return;
    }
    if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed' });
        return;
    }
    let turn;
    try {
        const { message, avatarId, userId, room, turnId } = (req.body || {});
        if (typeof message !== 'string' || !message.trim() || !avatarId || !userId || (turnId !== undefined && typeof turnId !== 'string')) {
            res.status(400).json({ error: 'message, avatarId und userId erforderlich' });
            return;
        }
        const access = await (0, avatarHttpAccess_1.authorizeAvatar)(req, res, userId, avatarId, true);
        if (!access)
            return;
        const playback = (0, publicAvatarDirectory_1.projectChatPlayback)(access.avatar.data());
        const voiceId = playback.lipsyncEnabled ? playback.voiceId : null;
        // Persistiere Chat serverseitig in Firestore
        const db = admin.firestore();
        const chatId = `${userId}_${avatarId}`;
        const now = Date.now();
        const chatRef = db.collection('avatarUserChats').doc(chatId);
        const messagesRef = chatRef.collection('messages');
        if (turnId !== undefined) {
            turn = await (0, chatTurn_1.beginChatTurn)(chatRef, userId, avatarId, turnId, message);
            if (turn.replay) {
                res.status(200).json({ ...turn.replay, avatarId, turnId });
                return;
            }
        }
        else {
            // Legacy API clients have no stable key. Preserve their existing history format.
            await chatRef.set({ userId, avatarId, updatedAt: now }, { merge: true });
            await messagesRef.add({ sender: 'user', content: message, text: message, timestamp: now });
        }
        const rag = new rag_service_1.RAGService();
        const response = await rag.generateAvatarResponse({
            query: message,
            mediaScope: (0, preparedContent_1.parseScope)(req.body.mediaScope), utcOffsetMinutes: req.body.utcOffsetMinutes,
            userId,
            avatarId,
        });
        // Avatar-Antwort speichern
        const answerText = response.response;
        const speech = voiceId && typeof room === 'string' && (room === ('user_' + userId + '_avatar_' + avatarId).slice(0, 128)
            || (room.startsWith('mt-' + userId + '-') && /^\d+$/.test(room.slice(userId.length + 4))))
            ? { text: answerText, room, voice_id: voiceId, ...(turnId ? { turn_id: turnId } : {}) } : null;
        if (turn) {
            await turn.finish(answerText, response.sources, response.confidence, !!speech);
        }
        else {
            await messagesRef.add({ sender: 'avatar', content: answerText, text: answerText, timestamp: Date.now(),
                confidence: response.confidence, sources: response.sources });
        }
        // Orchestrator-Hook (serverseitiges Lipsync): nur wenn voiceId & room vorhanden
        let speechStatus = 'notRequested';
        if (speech) {
            const base = (process.env.ORCHESTRATOR_HTTP_BASE || 'https://romeo1971--lipsync-orchestrator-asgi.modal.run').replace(/\/$/, '');
            speechStatus = await confirmChatSpeech(base + '/speak', speech);
            if (turn)
                await turn.confirmSpeech(speechStatus);
        }
        res.status(200).json({
            answer: response.response,
            ...(turnId ? { turnId } : {}),
            sources: response.sources,
            confidence: response.confidence,
            avatarId,
            voiceId: access.avatar.get('userId') === userId ? voiceId || null : null,
            room: room || null,
            speechStatus,
            speakTriggered: speechStatus === 'accepted',
        });
    }
    catch (e) {
        if (e instanceof chatTurn_1.TurnError) {
            res.status(e.status).json({ error: e.message });
            return;
        }
        if (turn)
            await turn.release().catch(() => { });
        console.warn('Chat generation failed');
        res.status(500).json({ error: 'Chat-Verarbeitung fehlgeschlagen' });
    }
});
//# sourceMappingURL=avatarChat.js.map