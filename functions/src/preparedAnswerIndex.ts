import {privateChatDeadline} from './avatarPublication';
import * as admin from 'firebase-admin';
import {onDocumentWritten} from 'firebase-functions/v2/firestore';
import {onCall, HttpsError} from 'firebase-functions/v2/https';
import {PineconeService} from './pinecone_service';
import {parseScope} from './preparedContent';
import {validMediaId} from './mediaPricing';

export const syncPreparedAnswer = onDocumentWritten({
  document:'avatars/{avatarId}/preparedAnswers/{answerId}', region:'us-central1',retry:true,
  secrets:['PINECONE_API_KEY','MISTRAL_API_KEY'],
},async event => {
  if (!event.data) return;
  const ref = event.data.after.ref, avatarId = event.params.avatarId;
  const index = process.env.PINECONE_INDEX || 'avatars-index';
  const pinecone = new PineconeService();
  let row = await ref.get();
  for (;;) {
    const entry = row.data(), namespace = 'prepared/v1/'+avatarId;
    if (!entry) await pinecone.deleteFactVector(index,namespace,ref.id);
    else {
      const content = [entry.mediaName,entry.question,entry.answer,entry.attachment?.name].filter(Boolean).join('\n');
      const metadata = {type:'text' as const, userId:entry.ownerId, avatarId, scopeKey:entry.scopeKey,
        ...(entry.scope || {}), revision:entry.revision, uploadDate:entry.updatedAt.toDate().toISOString(),
        originalFileName:ref.id, contentType:'text/plain',size:Buffer.byteLength(content)};
      await pinecone.storeDocumentWithIndex(index,ref.id,content,metadata,namespace);
    }
    const latest = await ref.get();
    if ((!latest.exists && !row.exists) || (latest.exists && row.updateTime?.isEqual(latest.updateTime!))) return;
    row = latest;
  }
});

// The Python fallback shares the same media entitlement check as the main chat.
export const preparedChatContext = onCall({region:'us-central1',secrets:['PINECONE_API_KEY','MISTRAL_API_KEY']},async ({auth,data}) => {
  if (!auth) throw new HttpsError('unauthenticated','Sign in.');
  if (!validMediaId(data?.avatarId) || typeof data.query !== 'string' || !data.query.trim())
    throw new HttpsError('invalid-argument','Invalid question.');
  const scope = parseScope(data.scope);
  const avatar = await admin.firestore().collection('avatars').doc(data.avatarId).get();
  if (!avatar.exists || avatar.get('deleting') || (avatar.get('userId') !== auth.uid && (auth.token?.firebase?.sign_in_provider === 'anonymous' || !(await privateChatDeadline(avatar))))) {
    throw new HttpsError('permission-denied','Avatar unavailable.');
  }
  if ((await avatar.ref.collection('preparedAnswers').limit(1).select().get()).empty) return {texts:[]};
  const service = new PineconeService();
  const docs = await service.preparedMatches(data.avatarId,auth.uid,await service.generateTextEmbedding(data.query),scope,data.utcOffsetMinutes);
  return {texts:docs.map(row => row.metadata.description)};
});
