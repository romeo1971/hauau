"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.syncAvatarProfileKnowledge = void 0;
const firestore_1 = require("firebase-functions/v2/firestore");
const avatarProfileFacts_1 = require("./avatarProfileFacts");
const pinecone_service_1 = require("./pinecone_service");
const vectorId = 'avatar-profile-v1';
exports.syncAvatarProfileKnowledge = (0, firestore_1.onDocumentWritten)({
    document: 'avatars/{avatarId}', region: 'us-central1', retry: true,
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
    const index = process.env.PINECONE_INDEX || 'avatars-index';
    const avatarId = after.id;
    // Also retire the original namespace after deletion, recreation or an owner change.
    const owners = new Set([before.get('userId'), after.get('userId')].filter((owner) => typeof owner === 'string' && !!owner));
    for (const owner of owners) {
        const namespace = owner + '_' + avatarId;
        const currentText = (row) => row.get('userId') === owner ? (0, avatarProfileFacts_1.avatarProfileFacts)(row.data()) : '';
        let row = await after.ref.get();
        for (;;) {
            const text = currentText(row);
            if (text) {
                const metadata = { type: 'text', source: 'avatar_profile', user_id: owner, avatar_id: avatarId,
                    userId: owner, text, uploadDate: row.updateTime.toDate().toISOString(),
                    originalFileName: vectorId, contentType: 'application/json', size: Buffer.byteLength(text) };
                await service.storeDocumentWithIndex(index, vectorId, text, metadata, namespace);
            }
            else {
                await service.deleteFactVector(index, namespace, vectorId);
            }
            // An older write may finish after a newer one. Repair it before acknowledging the event.
            row = await after.ref.get();
            if (currentText(row) === text)
                break;
        }
    }
});
//# sourceMappingURL=avatarProfileIndex.js.map