import {onDocumentWritten} from 'firebase-functions/v2/firestore';
import {avatarProfileFacts} from './avatarProfileFacts';
import {PineconeService} from './pinecone_service';
import {syncKnowledge} from './knowledgeIndex';

const vectorId = 'avatar-profile-v1';

export const syncAvatarProfileKnowledge = onDocumentWritten({
  document: 'avatars/{avatarId}', region: 'us-central1', retry: true, timeoutSeconds:120,
  secrets: ['PINECONE_API_KEY', 'MISTRAL_API_KEY'],
}, async event => {
  if (!event.data) return;
  const {before, after} = event.data;
  const previous = avatarProfileFacts(before.data());
  const next = avatarProfileFacts(after.data());
  if (!previous && !next || previous === next && before.get('userId') === after.get('userId')) return;

  const service = new PineconeService();
  const avatarId = after.id;
  // Also retire the original namespace after deletion, recreation or an owner change.
  const owners = new Set([before.get('userId'), after.get('userId')].filter(
    (owner): owner is string => typeof owner === 'string' && !!owner,
  ));
  for (const owner of owners) {
    const namespace = owner + '_' + avatarId;
    await syncKnowledge(after.ref,after.ref,event.id,service,namespace,vectorId,(row,liveOwner) => {
      const text = liveOwner === owner ? avatarProfileFacts(row.data()) : '';
      if (!text) return;
      const metadata = {type: 'text' as const, source: 'avatar_profile', user_id: owner, avatar_id: avatarId,
        userId: owner, text, uploadDate: row.updateTime!.toDate().toISOString(),
        originalFileName: vectorId, contentType: 'application/json', size: Buffer.byteLength(text)};
      return {text,metadata};
    });
  }
});
