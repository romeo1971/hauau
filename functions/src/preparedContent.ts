import {publicationDeadline} from './avatarPublication';
import * as admin from 'firebase-admin';
import {audioPrice, prices} from './campaignPrices';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { mediaFolders, mediaKey, readMediaOffer, scopedReceipt, legacyOwnership, validMediaId } from './mediaPricing';
import { sourcePath } from './mediaMoment';
import { publishedItems } from './mediaTimeline';

type Doc = FirebaseFirestore.DocumentSnapshot;
type Tx = FirebaseFirestore.Transaction;
export type AnswerScope = {documentId: string; mediaType: keyof typeof mediaFolders; mediaId: string};
export function parseScope(input: unknown): AnswerScope | null {
  if (input == null) return null;
  const s = input as AnswerScope;
  if (!validMediaId(s.mediaId) || !validMediaId(s.documentId) || !Object.hasOwnProperty.call(mediaFolders, s.mediaType))
    throw new HttpsError('invalid-argument', 'Invalid media.');
  return {documentId:s.documentId, mediaType:s.mediaType, mediaId:s.mediaId};
}
export const scopeKey = (s: AnswerScope | null) => s ? mediaKey([s.mediaType, s.documentId]) : 'avatar';
export const preparedVoice = (avatar: Doc) => avatar.get('training.voice.cloneVoiceId') || avatar.get('training.voice.elevenVoiceId') || '';
export function recordingRef(avatar: Doc, answerId: string | null, text: string, voice: string) {
  return avatar.ref.collection('preparedAudio').doc(mediaKey([avatar.get('userId'), answerId || '', text.trim(), voice]));
}
// The media document's creation time distinguishes a replacement with a reused ID.
export async function readableScope(tx: Tx, avatar: Doc, uid: string, s: AnswerScope | null, offset = 0) {
  const owner = avatar.get('userId') === uid;
  if (!s) return owner || await publicationDeadline(avatar,tx) ? {version:'avatar', name:null} : null;
  const offer = await readMediaOffer(tx, {avatarId:avatar.id, ...s});
  const source = {version:offer.sourceCreatedAt.seconds+'.'+offer.sourceCreatedAt.nanoseconds, name:offer.mediaName};
  if (owner) return source;
  const purchases = admin.firestore().collection('users').doc(uid).collection('purchased_media');
  const receipt = await scopedReceipt(tx, purchases, offer.key, offer.documentId, offer.sourceCreated, [offer.mediaUrl, ...offer.historicalUrls], offer.sourceCreatedAt);
  if (receipt.exists || await legacyOwnership(tx, await tx.get(purchases.doc(offer.mediaId)), offer)) return source;
  return (await publishedItems(tx, uid, avatar, {utcOffsetMinutes:offset}, s)).length ? source : null;
}

// Prefer the product's own questions, then fill the interview from the same avatar.
export async function productQuestions(tx:Tx,offer:Awaited<ReturnType<typeof readMediaOffer>>,approvedAt?:FirebaseFirestore.Timestamp){
  const key=scopeKey(offer),version=offer.sourceCreatedAt.seconds+'.'+offer.sourceCreatedAt.nanoseconds;
  const beforeApproval=(row:FirebaseFirestore.QueryDocumentSnapshot|Doc)=>!approvedAt||!!row.updateTime&&
    (row.updateTime.seconds<approvedAt.seconds||row.updateTime.seconds===approvedAt.seconds&&row.updateTime.nanoseconds<=approvedAt.nanoseconds);
  const rows=await tx.get(offer.avatar.ref.collection('preparedAnswers').where('scopeKey','in',[key,'avatar']));
  const valid=rows.docs.filter(row=>row.get('ownerId')===offer.sellerId&&beforeApproval(row)&&
    row.get('sourceVersion')===(row.get('scopeKey')==='avatar'?'avatar':version)&&
    typeof row.get('question')==='string'&&row.get('question').trim()&&typeof row.get('answer')==='string'&&row.get('answer').trim());
  valid.sort((a,b)=>Number(a.get('scopeKey')==='avatar')-Number(b.get('scopeKey')==='avatar')||a.createTime.toMillis()-b.createTime.toMillis()||a.id.localeCompare(b.id));
  const voice=preparedVoice(offer.avatar);
  return Promise.all(valid.slice(0,5).map(async row=>{
    const clip=voice?await tx.get(recordingRef(offer.avatar,row.id,row.get('answer'),voice)):undefined;
    const path=clip?.get('path');
    const audio=!!clip?.exists&&beforeApproval(clip)&&typeof path==='string'&&path.startsWith('avatars/'+offer.avatarId+'/voice_previews/');
    return {id:row.id,avatarScope:row.get('scopeKey')==='avatar',question:row.get('question') as string,
      answer:row.get('answer') as string,revision:row.get('revision'),audio};
  }));
}

async function responseAttachment(tx:Tx, avatar:Doc, source:AnswerScope) {
  const offer = await readMediaOffer(tx,{avatarId:avatar.id,...source});
  // Reply media are playable with the product description. A paid original must
  // stay in the normal purchase flow even when its owner changes the price later.
  const path = sourcePath({avatarId:avatar.id,sellerId:avatar.get('userId')}, offer.mediaUrl);
  if (offer.cents || !path) throw new HttpsError('failed-precondition','Select a free gallery file.');
  return {source, name:offer.mediaName, version:offer.sourceCreatedAt.seconds+'.'+offer.sourceCreatedAt.nanoseconds,path};
}

export const avatarPreparedContent = onCall({region:'us-central1'}, async ({auth, data}) => {
  if (!auth) throw new HttpsError('unauthenticated', 'Sign in.');
  if (!validMediaId(data?.avatarId)) throw new HttpsError('invalid-argument', 'Invalid avatar.');
  const db = admin.firestore(), uid = auth.uid, scope = parseScope(data.scope);
  const result = await db.runTransaction(async tx => {
    const avatar = await tx.get(db.collection('avatars').doc(data.avatarId));
    if (!avatar.exists || avatar.get('deleting')) throw new HttpsError('not-found', 'Avatar unavailable.');
    const owner = avatar.get('userId') === uid;
    const source = await readableScope(tx, avatar, uid, scope, data.utcOffsetMinutes);
    if (!source) throw new HttpsError('permission-denied', 'Unavailable.');
    const version = source.version;
    const answers = avatar.ref.collection('preparedAnswers'), voice = preparedVoice(avatar);
    const id = data.answerId;
    if (id != null && !validMediaId(id)) throw new HttpsError('invalid-argument','Invalid answer.');
    if (data.action === 'list') {
      const docs = await tx.get(answers.where('scopeKey', '==', scopeKey(scope)));
      const items = await Promise.all(docs.docs.filter(row => row.get('sourceVersion') === version && row.get('ownerId') === avatar.get('userId')).map(async row => ({
        id:row.id, question:row.get('question'), answer:row.get('answer'), revision:row.get('revision'), attachment:row.get('attachment') ?? null,
        audio:!!voice && (await tx.get(recordingRef(avatar, row.id, row.get('answer'), voice))).exists,
      })));
      return {items, canRecord:owner && !!voice};
    }
    const row = id ? await tx.get(answers.doc(id)) : null;
    if (row?.exists && (row.get('scopeKey') !== scopeKey(scope) || row.get('sourceVersion') !== version || row.get('ownerId') !== avatar.get('userId'))) throw new HttpsError('permission-denied','Invalid scope.');
    if (data.action === 'save') {
      if (!owner) throw new HttpsError('permission-denied', 'Owner only.');
      const selected = parseScope(data.attachment);
      const media = selected ? await responseAttachment(tx,avatar,selected) : null;
      const attachment = media ? {source:media.source,name:media.name,version:media.version} : null;
      if (!id || typeof data.question !== 'string' || typeof data.answer !== 'string' ||
          !data.question.trim() || (!data.answer.trim() && !attachment) || data.question.length + data.answer.length > 20000)
        throw new HttpsError('invalid-argument','Enter a question and answer.');
      const question = data.question.trim(), answer = data.answer.trim();
      const revision = row?.get('revision') ?? 0;
      if (row?.exists && row.get('question') === question && row.get('answer') === answer &&
          (row.get('attachment')?.version ?? null) === (attachment?.version ?? null) &&
          scopeKey(row.get('attachment')?.source ?? null) === scopeKey(selected)) return {revision};
      if (revision !== data.revision) throw new HttpsError('aborted','Answer changed.');
      tx.set(answers.doc(id), {scope, scopeKey:scopeKey(scope), sourceVersion:version, mediaName:source.name, question, answer, attachment, revision:revision+1,
        ownerId:uid, updatedAt:admin.firestore.FieldValue.serverTimestamp()});
      return {revision:revision+1};
    }
    if (id && !row?.exists) throw new HttpsError('not-found', 'Answer unavailable.');
    if (data.action === 'attachment' && row?.exists) {
      const saved = row.get('attachment');
      if (!saved) throw new HttpsError('not-found','No attachment.');
      const asset = await responseAttachment(tx,avatar,parseScope(saved.source)!);
      if (asset.version !== saved.version) throw new HttpsError('not-found','Attachment changed.');
      return {path:asset.path, type:asset.source.mediaType, name:asset.name};
    }
    const text = id ? row!.get('answer') : String(avatar.get('greetingText') || (owner ? data.defaultGreeting || '' : '')).trim();
    const audio = text && voice ? await tx.get(recordingRef(avatar, id, text, voice)) : null;
    if (data.action === 'status' || data.action === 'audio') {
      const tariff = owner && !audio?.exists ? (await prices(tx)).values : null;
      const settings = avatar.get('training.voice') || {};
      return {text,available:!!audio?.exists, ...(audio?.exists && {version:mediaKey([avatar.id,audio.get('path')])}),
        ...(owner && {voice, stability:settings.stability ?? 0.25, similarity:settings.similarity ?? settings.similarityBoost ?? 0.9,
          credits:tariff ? audioPrice(text,tariff) : 0}),
        ...(data.action === 'audio' && audio?.exists && {path:audio.get('path')})};
    }
    // Prior Guide previews had no text fingerprint. Only the owner can audition
    // one and explicitly associate it with the approved greeting.
    if (owner && !id && !scope && ['legacy','adopt'].includes(data.action) && voice && text && !audio?.exists) {
      const history = await tx.get(db.collection('avatarTrainingPayments').doc(uid).collection('requests').where('avatarId','==',avatar.id));
      const old = history.docs.filter(r => r.get('state') === 'ready' && r.get('service') === 'voiceClonePreview' &&
        !r.get('recordingKey') && r.get('previewPath') === 'avatars/'+avatar.id+'/voice_previews/'+mediaKey([uid,r.id])+'.mp3')
        .sort((a,b) => b.createTime.toMillis()-a.createTime.toMillis())[0];
      if (!old) return {available:false};
      if (data.action === 'adopt') {
        if (data.requestId !== old.id || data.text !== text || data.voice !== voice) throw new HttpsError('aborted','Greeting changed.');
        const recording = recordingRef(avatar,null,text,voice);
        tx.set(recording, {path:old.get('previewPath')});
        tx.update(old.ref, {recordingKey:recording.id});
        if (!avatar.get('greetingText')?.trim()) tx.update(avatar.ref,{greetingText:text});
      }
      return {available:true, version:mediaKey([avatar.id,old.get('previewPath')]), requestId:old.id,text,voice,
        ...(data.action === 'legacy' && {path:old.get('previewPath')})};
    }
    throw new HttpsError('invalid-argument','Invalid action.');
  });
  if ('path' in result && typeof result.path === 'string') {
    const {path, ...response} = result;
    if (data.action === 'audio' || data.action === 'legacy') {
      const version = 'version' in response ? response.version : undefined;
      if (data.expectedVersion != null && data.expectedVersion !== version)
        throw new HttpsError('aborted','Recording changed.');
      if (data.metadataOnly === true || data.cachedVersion === version) return response;
      const file = admin.storage().bucket().file(path);
      const [metadata] = await file.getMetadata();
      const size = Number(metadata.size);
      const start = data.offset ?? 0;
      if (!Number.isSafeInteger(size) || size < 1)
        throw new HttpsError('failed-precondition','Empty recording.');
      if (!Number.isSafeInteger(start) || start < 0 || start >= size ||
          (start > 0 && data.expectedVersion !== version))
        throw new HttpsError('invalid-argument','Invalid recording offset.');
      // Three-byte alignment lets clients join the base64 parts without padding.
      // Older clients expect a single URL. Keep their original delivery path for
      // unusually large files that cannot fit in one callable response.
      if (data.chunked === true || size <= 15 * 1024 * 1024) {
        const end = data.chunked === true ? Math.min(start + 3 * 1024 * 1024, size) : size;
        const [bytes] = await file.download({start,end:end-1});
        if (bytes.length !== end-start) throw new HttpsError('data-loss','Incomplete recording.');
        return {...response,url:'data:audio/mpeg;base64,'+bytes.toString('base64'),
          ...(end < size && {nextOffset:end})};
      }
    }
    const file = admin.storage().bucket().file(path);
    const expires = (Math.floor(Date.now()/300000)+2)*300000;
    const [url] = await file.getSignedUrl({action:'read',expires,accessibleAt:expires-600000,version:'v4'});
    return {...response,url};
  }
  return result;
});
