"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.syncAvatarProfileKnowledge = void 0;
const firestore_1 = require("firebase-functions/v2/firestore");
const avatarProfileFacts_1 = require("./avatarProfileFacts");
const pinecone_service_1 = require("./pinecone_service");
const knowledgeIndex_1 = require("./knowledgeIndex");
const vectorId = 'avatar-profile-v1';
exports.syncAvatarProfileKnowledge = (0, firestore_1.onDocumentWritten)({
    document: 'avatars/{avatarId}', region: 'us-central1', retry: true, timeoutSeconds: 120,
    secrets: ['PINECONE_API_KEY', 'MISTRAL_API_KEY'],
}, async (event) => {
    if (!event.data)
        return;
    const { before, after } = event.data;
    const previous = (0, avatarProfileFacts_1.avatarProfileFacts)(before.data());
    const next = (0, avatarProfileFacts_1.avatarProfileFacts)(after.data());
    if (!previous && !next || previous === next && before.get('userId') === after.get('userId'))
        return;
    const service = new pinecone_service_1.PineconeService();
    const avatarId = after.id;
    // Also retire the original namespace after deletion, recreation or an owner change.
    const owners = new Set([before.get('userId'), after.get('userId')].filter((owner) => typeof owner === 'string' && !!owner));
    for (const owner of owners) {
        const namespace = owner + '_' + avatarId;
        await (0, knowledgeIndex_1.syncKnowledge)(after.ref, after.ref, event.id, service, namespace, vectorId, (row, liveOwner) => {
            const text = liveOwner === owner ? (0, avatarProfileFacts_1.avatarProfileFacts)(row.data()) : '';
            if (!text)
                return;
            const metadata = { type: 'text', source: 'avatar_profile', user_id: owner, avatar_id: avatarId,
                userId: owner, text, uploadDate: row.updateTime.toDate().toISOString(),
                originalFileName: vectorId, contentType: 'application/json', size: Buffer.byteLength(text) };
            return { text, metadata };
        });
    }
});
//# sourceMappingURL=avatarProfileIndex.js.map