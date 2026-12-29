import {requireCircleChat} from './circles';
import * as admin from 'firebase-admin';
import {onDocumentWritten} from 'firebase-functions/v2/firestore';
import {onCall, HttpsError} from 'firebase-functions/v2/https';
import {PineconeService} from './pinecone_service';
import {syncKnowledge} from './knowledgeIndex';
import {parseScope} from './preparedContent';
import {validMediaId} from './mediaPricing';
import {providerWork} from './providerWork';

export const syncPreparedAnswer = onDocumentWritten({
  document:'avatars/{avatarId}/preparedAnswers/{answerId}', region:'us-central1',retry:true,timeoutSeconds:120,
  secrets:['PINECONE_API_KEY','MISTRAL_API_KEY'],
},async event => {
  if (!event.data) return;
  await indexPreparedAnswer(event.data.after.ref,event.id,new PineconeService());
});

export async function indexPreparedAnswer(ref:FirebaseFirestore.DocumentReference,eventId:string,pinecone:PineconeService) {
  const avatar=ref.parent.parent!, avatarId=avatar.id;
  await syncKnowledge(avatar,ref,eventId,pinecone,'prepared/v1/'+avatarId,ref.id,(row,owner)=>{
    const entry = row.data();
    if (!entry || entry.ownerId !== owner) return;
    const text = [entry.mediaName,entry.question,entry.answer,entry.attachment?.name].filter(Boolean).join('\n');
    const metadata = {type:'text' as const, userId:entry.ownerId, avatarId, scopeKey:entry.scopeKey,
      ...(entry.scope || {}), revision:entry.revision, uploadDate:entry.updatedAt.toDate().toISOString(),
      originalFileName:ref.id, contentType:'text/plain',size:Buffer.byteLength(text)};
    return {text,metadata};
  });
}

// The Python fallback shares the same media entitlement check as the main chat.
export const preparedChatContext = onCall({region:'us-central1',secrets:['PINECONE_API_KEY','MISTRAL_API_KEY']},async ({auth,data}) => {
  if (!auth) throw new HttpsError('unauthenticated','Sign in.');
  if (!validMediaId(data?.avatarId) || typeof data.query !== 'string' || !data.query.trim() || data.query.length > 16000)
    throw new HttpsError('invalid-argument','Invalid question.');
  const scope = parseScope(data.scope);
  const avatar = admin.firestore().collection('avatars').doc(data.avatarId);
  const input = JSON.stringify([avatar.id, scope, data.query]);
  return providerWork(auth.uid, 'prepared', input, 15_000, async () => {
    if ((await avatar.collection('preparedAnswers').limit(1).select().get()).empty) return {texts:[]};
    const service = new PineconeService();
    const docs = await service.preparedMatches(avatar.id,auth.uid,await service.generateTextEmbedding(data.query),scope,data.utcOffsetMinutes);
    return {texts:docs.map(row => row.metadata.description)};
  }, async tx => {
    const {member} = await requireCircleChat(tx,await tx.get(avatar),auth.uid);
    if (member.get('answers') >= 5) throw new HttpsError('permission-denied', 'Circle complete.');
  });
});
