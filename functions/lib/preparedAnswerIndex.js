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
exports.preparedChatContext = exports.syncPreparedAnswer = void 0;
exports.indexPreparedAnswer = indexPreparedAnswer;
const circles_1 = require("./circles");
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-functions/v2/firestore");
const https_1 = require("firebase-functions/v2/https");
const pinecone_service_1 = require("./pinecone_service");
const knowledgeIndex_1 = require("./knowledgeIndex");
const preparedContent_1 = require("./preparedContent");
const mediaPricing_1 = require("./mediaPricing");
const providerWork_1 = require("./providerWork");
exports.syncPreparedAnswer = (0, firestore_1.onDocumentWritten)({
    document: 'avatars/{avatarId}/preparedAnswers/{answerId}', region: 'us-central1', retry: true, timeoutSeconds: 120,
    secrets: ['PINECONE_API_KEY', 'MISTRAL_API_KEY'],
}, async (event) => {
    if (!event.data)
        return;
    await indexPreparedAnswer(event.data.after.ref, event.id, new pinecone_service_1.PineconeService());
});
async function indexPreparedAnswer(ref, eventId, pinecone) {
    const avatar = ref.parent.parent, avatarId = avatar.id;
    await (0, knowledgeIndex_1.syncKnowledge)(avatar, ref, eventId, pinecone, 'prepared/v1/' + avatarId, ref.id, (row, owner) => {
        var _a;
        const entry = row.data();
        if (!entry || entry.ownerId !== owner)
            return;
        const text = [entry.mediaName, entry.question, entry.answer, (_a = entry.attachment) === null || _a === void 0 ? void 0 : _a.name].filter(Boolean).join('\n');
        const metadata = { type: 'text', userId: entry.ownerId, avatarId, scopeKey: entry.scopeKey,
            ...(entry.scope || {}), revision: entry.revision, uploadDate: entry.updatedAt.toDate().toISOString(),
            originalFileName: ref.id, contentType: 'text/plain', size: Buffer.byteLength(text) };
        return { text, metadata };
    });
}
// The Python fallback shares the same media entitlement check as the main chat.
exports.preparedChatContext = (0, https_1.onCall)({ region: 'us-central1', secrets: ['PINECONE_API_KEY', 'MISTRAL_API_KEY'] }, async ({ auth, data }) => {
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    if (!(0, mediaPricing_1.validMediaId)(data === null || data === void 0 ? void 0 : data.avatarId) || typeof data.query !== 'string' || !data.query.trim() || data.query.length > 16000)
        throw new https_1.HttpsError('invalid-argument', 'Invalid question.');
    const scope = (0, preparedContent_1.parseScope)(data.scope);
    const avatar = admin.firestore().collection('avatars').doc(data.avatarId);
    const input = JSON.stringify([avatar.id, scope, data.query]);
    return (0, providerWork_1.providerWork)(auth.uid, 'prepared', input, 15000, async () => {
        if ((await avatar.collection('preparedAnswers').limit(1).select().get()).empty)
            return { texts: [] };
        const service = new pinecone_service_1.PineconeService();
        const docs = await service.preparedMatches(avatar.id, auth.uid, await service.generateTextEmbedding(data.query), scope, data.utcOffsetMinutes);
        return { texts: docs.map(row => row.metadata.description) };
    }, async (tx) => {
        const { member } = await (0, circles_1.requireCircleChat)(tx, await tx.get(avatar), auth.uid);
        if (member.get('answers') >= 5)
            throw new https_1.HttpsError('permission-denied', 'Circle complete.');
    });
});
//# sourceMappingURL=preparedAnswerIndex.js.map