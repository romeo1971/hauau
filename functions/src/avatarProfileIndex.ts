import {onDocumentWritten} from 'firebase-functions/v2/firestore';
import {avatarProfileFacts} from './avatarProfileFacts';
import {PineconeService} from './pinecone_service';

const vectorId = 'avatar-profile-v1';

export const syncAvatarProfileKnowledge = onDocumentWritten({
  document: 'avatars/{avatarId}', region: 'us-central1', retry: true,
  secrets: ['PINECONE_API_KEY', 'MISTRAL_API_KEY'],
}, async event => {
  if (!event.data) return;
  const {before, after} = event.data;
  const previous = avatarProfileFacts(before.data());
  const next = avatarProfileFacts(after.data());
  if (!previous && !next || previous === next && before.get('userId') === after.get('userId')) return;

  const service = new PineconeService();
  const index = process.env.PINECONE_INDEX || 'avatars-index';
  const avatarId = after.id;
  // Also retire the original namespace after deletion, recreation or an owner change.
  const owners = new Set([before.get('userId'), after.get('userId')].filter(
    (owner): owner is string => typeof owner === 'string' && !!owner,
  ));
  for (const owner of owners) {
    const namespace = owner + '_' + avatarId;
    const currentText = (row: typeof after) => row.get('userId') === owner ? avatarProfileFacts(row.data()) : '';
    let row = await after.ref.get();
    for (;;) {
      const text = currentText(row);
      if (text) {
        const metadata = {type: 'text' as const, source: 'avatar_profile', user_id: owner, avatar_id: avatarId,
          userId: owner, text, uploadDate: row.updateTime!.toDate().toISOString(),
          originalFileName: vectorId, contentType: 'application/json', size: Buffer.byteLength(text)};
        await service.storeDocumentWithIndex(index, vectorId, text, metadata, namespace);
      } else {
        await service.deleteFactVector(index, namespace, vectorId);
      }
      // An older write may finish after a newer one. Repair it before acknowledging the event.
      row = await after.ref.get();
      if (currentText(row) === text) break;
    }
  }
});
