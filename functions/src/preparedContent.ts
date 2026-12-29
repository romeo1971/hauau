import {requireCircleChat} from './circles';
import {sourceVersion} from './campaignSeats';
import {ownerHasPremium} from './ownerStorage';
import * as admin from 'firebase-admin';
import {preparedAudioPrice} from './campaignPrices';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { currentMediaCurrency,mediaFolders, mediaKey, readMediaOffer, scopedReceipt, legacyOwnership, validMediaId } from './mediaPricing';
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
export const preparedVoice = (avatar: Doc):string => avatar.get('training.voice.elevenVoiceId') || avatar.get('training.voice.cloneVoiceId') || '';
export function speechSettings(avatar:Doc) {
  const voice = avatar.get('training.voice') || {};
  const bounded = (value:unknown, fallback:number, min:number, max:number) => {
    const n = typeof value === 'number' || typeof value === 'string' && value.trim() ? Number(value) : NaN;
    return Number.isFinite(n) ? Math.min(max,Math.max(min,n)) : fallback;
  };
  const stability=bounded(voice.stability,0.25,0,1);
  const similarity=bounded(voice.similarity ?? voice.similarityBoost,0.9,0,1);
  const speed=bounded(voice.tempo,1,0.7,1.2);
  const language=/^([a-z]{2})(?:-|$)/.exec(voice.dialect ?? '')?.[1] ?? '';
  const renderKey=mediaKey([preparedVoice(avatar),String(stability),String(similarity),String(speed),language]);
  return {stability,similarity,speed,language,renderKey};
}
export function recordingRef(avatar: Doc, answerId: string | null, text: string, voice: string) {
  return avatar.ref.collection('preparedAudio').doc(mediaKey([avatar.get('userId'), answerId || '', text.trim(), voice]));
}
export function approvedRecordingRef(avatar:Doc,answerId:string|null,text:string) {
  return avatar.ref.collection('preparedAudio').doc(mediaKey(['approved',avatar.get('userId'),answerId || '',text.trim(),'v1']));
}
export function auditionRef(avatar:Doc,text:string,renderKey:string) {
  return avatar.ref.collection('preparedAudio').doc(mediaKey(['audition',avatar.get('userId'),text.trim(),renderKey,'v1']));
}
export async function approvedRecording(tx:Tx,avatar:Doc,answerId:string|null,text:string) {
  const approved=await tx.get(approvedRecordingRef(avatar,answerId,text));
  if (approved.exists) return approved;
  const voice=preparedVoice(avatar);
  const current=await tx.get(recordingRef(avatar,answerId,text,voice));
  const legacy=avatar.get('training.voice.legacyPreparedVoice') || avatar.get('training.voice.cloneVoiceId');
  return current.exists || !legacy || legacy===voice ? current : tx.get(recordingRef(avatar,answerId,text,legacy));
}
// The media document's creation time distinguishes a replacement with a reused ID.
export async function readableScope(tx: Tx, avatar: Doc, uid: string, s: AnswerScope | null, offset = 0, expectedFile?:string) {
  const owner = avatar.get('userId') === uid;
  if (!s) {
    if (!owner) await requireCircleChat(tx,avatar,uid);
    return {version:'avatar',name:null};
  }
  const offer = await readMediaOffer(tx, {avatarId:avatar.id, ...s},'historical');
  if (expectedFile != null && sourceVersion(offer)!==expectedFile) throw new HttpsError('aborted','File changed.');
  const source = {version:offer.sourceCreatedAt.seconds+'.'+offer.sourceCreatedAt.nanoseconds, name:offer.mediaName};
  if (owner) return source;
  const purchases = admin.firestore().collection('users').doc(uid).collection('purchased_media');
  const receipt = await scopedReceipt(tx, purchases, offer.key, offer.documentId, offer.sourceCreated, [offer.mediaUrl, ...offer.historicalUrls], offer.sourceCreatedAt);
  if (receipt.exists || await legacyOwnership(tx, await tx.get(purchases.doc(offer.mediaId)), offer)) return source;
  return currentMediaCurrency(offer.currency)&&(await publishedItems(tx, uid, avatar, {utcOffsetMinutes:offset}, s)).length ? source : null;
}

export async function productQuestions(tx:Tx,offer:Awaited<ReturnType<typeof readMediaOffer>>,approvedAt?:FirebaseFirestore.Timestamp){
  const key=scopeKey(offer),version=offer.sourceCreatedAt.seconds+'.'+offer.sourceCreatedAt.nanoseconds;
  const beforeApproval=(row:FirebaseFirestore.QueryDocumentSnapshot|Doc)=>!approvedAt||!!row.updateTime&&
    (row.updateTime.seconds<approvedAt.seconds||row.updateTime.seconds===approvedAt.seconds&&row.updateTime.nanoseconds<=approvedAt.nanoseconds);
  const rows=await tx.get(offer.avatar.ref.collection('preparedAnswers').where('scopeKey','==',key));
  const valid=rows.docs.filter(row=>row.get('ownerId')===offer.sellerId&&beforeApproval(row)&&
    row.get('sourceVersion')===version&&
    typeof row.get('question')==='string'&&row.get('question').trim()&&typeof row.get('answer')==='string'&&row.get('answer').trim());
  valid.sort((a,b)=>a.createTime.toMillis()-b.createTime.toMillis()||a.id.localeCompare(b.id));
  const voice=preparedVoice(offer.avatar);
  return Promise.all(valid.slice(0,5).map(async row=>{
    const clip=voice?await approvedRecording(tx,offer.avatar,row.id,row.get('answer')):undefined;
    const path=clip?.get('path');
    const audio=!!clip?.exists&&beforeApproval(clip)&&typeof path==='string'&&path.startsWith('avatars/'+offer.avatarId+'/voice_previews/');
    return {id:row.id,question:row.get('question') as string,
      answer:row.get('answer') as string,revision:row.get('revision'),audio,...(audio && {audioVersion:mediaKey([path])})};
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
    if (!scope && !owner && auth.token?.firebase?.sign_in_provider === 'anonymous') {
      throw new HttpsError('unauthenticated', 'Sign in for private chat.');
    }
    const audition = data.audition === true;
    if (audition && (!owner || data.answerId != null || scope || !['status','audio'].includes(data.action))) {
      throw new HttpsError('permission-denied','Private voice preview.');
    }
    const source = await readableScope(tx, avatar, uid, scope, data.utcOffsetMinutes, data.fileVersion);
    if (!source) throw new HttpsError('permission-denied', 'Unavailable.');
    const version = source.version;
    if (data.expectedSourceVersion != null && data.expectedSourceVersion!==version) throw new HttpsError('aborted','File changed.');
    const answers = avatar.ref.collection('preparedAnswers'), voice = preparedVoice(avatar);
    const id = data.answerId;
    if (id != null && !validMediaId(id)) throw new HttpsError('invalid-argument','Invalid answer.');
    if (data.action === 'list') {
      const docs = await tx.get(answers.where('scopeKey', '==', scopeKey(scope)));
      const items = await Promise.all(docs.docs.filter(row => row.get('sourceVersion') === version && row.get('ownerId') === avatar.get('userId'))
        .sort((a,b)=>a.createTime.toMillis()-b.createTime.toMillis()||a.id.localeCompare(b.id)).map(async row => ({
        id:row.id, question:row.get('question'), answer:row.get('answer'), revision:row.get('revision'), attachment:row.get('attachment') ?? null,
        audio:!!voice && (await approvedRecording(tx,avatar,row.id,row.get('answer'))).exists,
      })));
      return {items, canRecord:owner && !!voice, ...(owner && {sourceVersion:version,hasOwnVoice:!!avatar.get('training.voice.cloneVoiceId')})};
    }
    const row = id ? await tx.get(answers.doc(id)) : null;
    if (row?.exists && (row.get('scopeKey') !== scopeKey(scope) || row.get('sourceVersion') !== version || row.get('ownerId') !== avatar.get('userId'))) throw new HttpsError('permission-denied','Invalid scope.');
    if (data.action === 'delete') {
      if (!owner || !scope || !row) throw new HttpsError('permission-denied','File owner only.');
      if (row.exists) {
        if (row.get('revision')!==data.revision) throw new HttpsError('aborted','Answer changed.');
        tx.delete(row.ref);
      }
      return {deleted:true};
    }
    if (data.action === 'save') {
      if (!owner) throw new HttpsError('permission-denied', 'Owner only.');
      const retained = row?.get('attachment');
      const retainAttachment = data.attachment === undefined && !!retained;
      const selected = parseScope(retainAttachment ? retained.source : data.attachment);
      const media = selected && !retainAttachment ? await responseAttachment(tx,avatar,selected) : null;
      const attachment = retainAttachment ? retained : media ? {source:media.source,name:media.name,version:media.version} : null;
      if (!id || typeof data.question !== 'string' || typeof data.answer !== 'string' ||
          !data.question.trim() || (!data.answer.trim() && !attachment) || data.question.length + data.answer.length > 20000)
        throw new HttpsError('invalid-argument','Enter a question and answer.');
      const question = data.question.trim(), answer = data.answer.trim();
      const revision = row?.get('revision') ?? 0;
      if (row?.exists && row.get('question') === question && row.get('answer') === answer &&
          (row.get('attachment')?.version ?? null) === (attachment?.version ?? null) &&
          scopeKey(row.get('attachment')?.source ?? null) === scopeKey(selected)) return {revision};
      if (revision !== data.revision) throw new HttpsError('aborted','Answer changed.');
      if (scope && !row?.exists) {
        // Serialize additions even when two tabs start with the same four entries.
        const lock=avatar.ref.collection('fileFaqLocks').doc(scopeKey(scope));
        await tx.get(lock);
        const current=await tx.get(answers.where('scopeKey','==',scopeKey(scope)));
        if (current.docs.filter(doc=>doc.get('ownerId')===uid && doc.get('sourceVersion')===version).length>=5)
          throw new HttpsError('resource-exhausted','FILE_FAQ_FULL');
        tx.set(lock,{updatedAt:admin.firestore.FieldValue.serverTimestamp()});
      }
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
    const text = audition ? String(data.defaultGreeting ?? '').trim() :
      id ? row!.get('answer') : String(avatar.get('greetingText') || (owner ? data.defaultGreeting || '' : '')).trim();
    if (audition && (!text || text.length>300)) throw new HttpsError('invalid-argument','Invalid voice preview.');
    const settings=speechSettings(avatar);
    const audio = text && voice ? (audition ? await tx.get(auditionRef(avatar,text,settings.renderKey)) :
      await approvedRecording(tx,avatar,id,text)) : null;
    if (data.action === 'status' || data.action === 'audio') {
      const canRegenerate = owner && !audition && !!audio?.exists && audio.get('renderKey') !== settings.renderKey;
      const needsPremium = owner && (!audio?.exists || canRegenerate) && !!voice &&
        avatar.get('training.voice.cloneVoiceId') === voice && !await ownerHasPremium(tx,uid);
      const price = text && owner ? preparedAudioPrice(text, id) : 0;
      return {text,available:!!audio?.exists, ...(audio?.exists && {version:mediaKey([avatar.id,audio.get('path')])}),
        ...(owner && !id && !audition && data.action==='status' && {defaultGreetingUsed:!avatar.get('greetingText')?.trim()}),
        ...(owner && {voice,...settings,...(audition && {audition:true}),...(canRegenerate && {canRegenerate:true,regenerationCredits:price}),
          credits:audio?.exists ? 0 : price, ...(needsPremium && {needsPremium:true})}),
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
        tx.set(approvedRecordingRef(avatar,null,text), {path:old.get('previewPath')});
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
