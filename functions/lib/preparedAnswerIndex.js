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
const avatarPublication_1 = require("./avatarPublication");
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-functions/v2/firestore");
const https_1 = require("firebase-functions/v2/https");
const pinecone_service_1 = require("./pinecone_service");
const preparedContent_1 = require("./preparedContent");
const mediaPricing_1 = require("./mediaPricing");
exports.syncPreparedAnswer = (0, firestore_1.onDocumentWritten)({
    document: 'avatars/{avatarId}/preparedAnswers/{answerId}', region: 'us-central1', retry: true,
    secrets: ['PINECONE_API_KEY', 'MISTRAL_API_KEY'],
}, async (event) => {
    var _a, _b;
    if (!event.data)
        return;
    const ref = event.data.after.ref, avatarId = event.params.avatarId;
    const index = process.env.PINECONE_INDEX || 'avatars-index';
    const pinecone = new pinecone_service_1.PineconeService();
    let row = await ref.get();
    for (;;) {
        const entry = row.data(), namespace = 'prepared/v1/' + avatarId;
        if (!entry)
            await pinecone.deleteFactVector(index, namespace, ref.id);
        else {
            const content = [entry.mediaName, entry.question, entry.answer, (_a = entry.attachment) === null || _a === void 0 ? void 0 : _a.name].filter(Boolean).join('\n');
            const metadata = { type: 'text', userId: entry.ownerId, avatarId, scopeKey: entry.scopeKey,
                ...(entry.scope || {}), revision: entry.revision, uploadDate: entry.updatedAt.toDate().toISOString(),
                originalFileName: ref.id, contentType: 'text/plain', size: Buffer.byteLength(content) };
            await pinecone.storeDocumentWithIndex(index, ref.id, content, metadata, namespace);
        }
        const latest = await ref.get();
        if ((!latest.exists && !row.exists) || (latest.exists && ((_b = row.updateTime) === null || _b === void 0 ? void 0 : _b.isEqual(latest.updateTime))))
            return;
        row = latest;
    }
});
// The Python fallback shares the same media entitlement check as the main chat.
exports.preparedChatContext = (0, https_1.onCall)({ region: 'us-central1', secrets: ['PINECONE_API_KEY', 'MISTRAL_API_KEY'] }, async ({ auth, data }) => {
    var _a, _b;
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    if (!(0, mediaPricing_1.validMediaId)(data === null || data === void 0 ? void 0 : data.avatarId) || typeof data.query !== 'string' || !data.query.trim())
        throw new https_1.HttpsError('invalid-argument', 'Invalid question.');
    const scope = (0, preparedContent_1.parseScope)(data.scope);
    const avatar = await admin.firestore().collection('avatars').doc(data.avatarId).get();
    if (!avatar.exists || avatar.get('deleting') || (avatar.get('userId') !== auth.uid && (((_b = (_a = auth.token) === null || _a === void 0 ? void 0 : _a.firebase) === null || _b === void 0 ? void 0 : _b.sign_in_provider) === 'anonymous' || !(await (0, avatarPublication_1.privateChatDeadline)(avatar))))) {
        throw new https_1.HttpsError('permission-denied', 'Avatar unavailable.');
    }
    if ((await avatar.ref.collection('preparedAnswers').limit(1).select().get()).empty)
        return { texts: [] };
    const service = new pinecone_service_1.PineconeService();
    const docs = await service.preparedMatches(data.avatarId, auth.uid, await service.generateTextEmbedding(data.query), scope, data.utcOffsetMinutes);
    return { texts: docs.map(row => row.metadata.description) };
});
//# sourceMappingURL=preparedAnswerIndex.js.map