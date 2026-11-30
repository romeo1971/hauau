import { approvedRecording, approvedRecordingRef, auditionRef, preparedVoice, recordingRef, speechSettings } from './preparedContent';
import {preparedAudioPrice} from './campaignPrices';
import {debitWallet,earnedBalance} from './marketWallet';
import {walletAmount,walletChanges} from './centWallet';
import * as admin from 'firebase-admin';
import { randomUUID } from 'crypto';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { mediaKey, validMediaId } from './mediaPricing';
import { storageObjectPath } from './mediaDeletion';
import { ownedAvatar } from './serviceCredits';
import { activeProjectId } from './config';
import {ownerHasPremium} from './ownerStorage';

const stamp = () => admin.firestore.FieldValue.serverTimestamp();
const voiceCloneCredits = 10;
const dynamicsCredits = 50;
const voiceConsentVersion = 'own-voice-v1';
const dynamicsUrl = 'https://romeo1971--sunriza-dynamics-api-generate-dynamics.modal.run';
type Order = FirebaseFirestore.DocumentSnapshot;
type Ref = FirebaseFirestore.DocumentReference;
type Service = 'voiceClone' | 'dynamics' | 'voiceClonePreview';
const freeFlag = (service: Service) => service+'FreeUsed';
const status = (row: Order) => ({status:row.get('state'), voiceId:row.get('voiceId') ?? null,
  ...(row.get('state') === 'refunded' && {reason:row.get('reason') ?? null}),
  ...(row.get('state') === 'ready' && row.get('previewPath') && {previewPath:row.get('previewPath')})});

function mediaPath(url: unknown, avatarId: string, uid: string) {
  const path = storageObjectPath(url, admin.storage().bucket().name);
  if (!path || (!path.startsWith('avatars/' + avatarId + '/') && !path.startsWith('users/' + uid + '/'))) {
    throw new HttpsError('failed-precondition', 'Invalid training media.');
  }
  return path;
}

function slot(uid: string, avatarId: string, service: Service) {
  // Only one generation per avatar and service can be in progress.
  return admin.firestore().collection('avatarTrainingSlots').doc(mediaKey([uid,avatarId,service]));
}

async function requireVoicePremium(tx: FirebaseFirestore.Transaction, uid: string) {
  if (!await ownerHasPremium(tx,uid)) throw new HttpsError('failed-precondition', 'VOICE_PREMIUM_REQUIRED');
}

// Profiles may predate the server-owned clone record. A profile field alone
// cannot establish ownership of a private ElevenLabs voice.
async function isLegacyClone(voiceId:string, avatarId:string) {
  const response = await fetch('https://api.elevenlabs.io/v1/voices/'+encodeURIComponent(voiceId),{
    headers:{'xi-api-key':process.env.ELEVENLABS_API_KEY!},signal:AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new HttpsError('failed-precondition','Voice unavailable.');
  const voice = await response.json() as {voice_id?:string; category?:string; name?:string};
  if (voice.voice_id !== voiceId || !voice.category) throw new HttpsError('failed-precondition','Voice unavailable.');
  if (voice.category !== 'cloned') return false;
  if (voice.name !== 'avatar_'+avatarId) throw new HttpsError('permission-denied','Private voice.');
  return true;
}

async function finish(ref: Ref, voiceId?: string, failure?: string) {
  return ref.firestore.runTransaction(async tx => {
    const row = await tx.get(ref);
    if (row.get('state') !== 'trainingRunning') return status(row);
    const uid = ref.parent.parent!.id, avatarId = row.get('avatarId'), service: Service = row.get('service');
    const marker = slot(uid, avatarId, service);
    const avatar = await tx.get(ref.firestore.collection('avatars').doc(avatarId));
    const current = await tx.get(marker);
    if (current.get('active') !== ref.id) throw new Error('Training reservation mismatch');
    const staleRecording = service === 'voiceClonePreview' && row.get('renderKey') && !row.get('audition') &&
      avatar.exists && speechSettings(avatar).renderKey !== row.get('renderKey');
    const rejected = failure || (!avatar.exists || avatar.get('userId') !== uid || avatar.get('deleting') ? 'avatar_unavailable' :
      staleRecording ? 'voice_settings_changed' : null);
    if (rejected) {
      const credits = row.get('credits');
      if (credits > 0) {
        const user = ref.firestore.collection('users').doc(uid);
        const debit = await tx.get(user.collection('transactions').doc(row.get('transactionId')));
        if (debit.get('generationRequestId') !== ref.id || debit.get('service') !== service ||
            debit.get('status') !== 'completed' || debit.get('credits') !== credits) throw new Error('Invalid training debit');
        const centUnit = row.get('creditUnit') === 'cent';
        const profile = (await tx.get(user)).data();
        const restored=centUnit?credits:credits*10;
        const refund = user.collection('transactions').doc();
        tx.create(refund, {type:'service_refund', userId:uid, avatarId, service, credits,
          ...(centUnit && {creditUnit:'cent'}), generationRequestId:ref.id, originalTransactionId:debit.id, status:'completed', createdAt:stamp(), reason:rejected});
        tx.update(user,{redeemableCredits:admin.firestore.FieldValue.increment(debit.get('earnedUsed')??0),...walletChanges(profile,{credits:restored,creditsSpent:-restored})});
        tx.update(debit.ref, {status:'refunded', refundTransactionId:refund.id});
      }
      if (service === 'voiceClone' && avatar.exists && avatar.get('userId') === uid && !avatar.get('deleting')) {
        tx.update(avatar.ref, {'training.voice.lastCloneFailure': {
          sampleKey: row.get('sample').split(/[?#]/, 1)[0], reason: rejected,
        }});
      }
      tx.update(ref, {state:'refunded', reason:rejected, completedAt:stamp()});
      tx.update(marker, {active:admin.firestore.FieldValue.delete()});
      return {status:'refunded', voiceId:null, reason:rejected};
    }
    const patch: FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData> = {['training.' + freeFlag(service)]:true};
    if (service === 'voiceClone') {
      if (!voiceId) throw new Error('Missing voice confirmation');
      patch['training.voice.elevenVoiceId'] = voiceId;
      patch['training.voice.cloneVoiceId'] = voiceId;
      if (!avatar.get('training.voice.legacyPreparedVoice') && preparedVoice(avatar)) {
        patch['training.voice.legacyPreparedVoice'] = preparedVoice(avatar);
      }
      patch['training.voice.lastCloneFailure'] = admin.firestore.FieldValue.delete();
      patch['training.voice.activeUrl'] = row.get('sample');
      patch['training.voice.candidates'] = avatar.get('audioUrls') ?? [];
    }
    const key = row.get('recordingKey');
    if (service === 'voiceClonePreview' && key) {
      const clip = {path:row.get('previewPath'), ...(row.get('renderKey') && {renderKey:row.get('renderKey')})};
      tx.set(avatar.ref.collection('preparedAudio').doc(key), clip);
      if (!row.get('audition') && row.get('recordingText')) {
        tx.set(approvedRecordingRef(avatar,row.get('answerId'),row.get('recordingText')),clip);
      }
      if (row.get('approveDefault') && !avatar.get('greetingText')?.trim() && preparedVoice(avatar) === row.get('recordingVoice')) {
        patch.greetingText = row.get('recordingText');
      }
    }
    tx.update(avatar.ref, patch);
    tx.update(marker, {used:true, active:admin.firestore.FieldValue.delete(), ...(voiceId && {voiceId})});
    tx.update(ref, {state:'ready', completedAt:stamp(), ...(voiceId && {voiceId})});
    return {status:'ready', voiceId:voiceId ?? null, ...(row.get('previewPath') && {previewPath:row.get('previewPath')})};
  });
}

// The same transaction is used after a lost client connection. A crashed function/worker
// retains its reservation for longer than either runtime's maximum execution duration.
export async function reconcileTraining(row: Order, now: number) {
  const provider = row.get('providerStatus');
  if (provider === 'ready') return finish(row.ref);
  if (provider === 'failed') return finish(row.ref, undefined, 'provider_failed');
  if (now - row.createTime!.toMillis() > 30 * 60_000) return finish(row.ref, undefined, 'confirmation_expired');
  return status(row);
}

export const generateAvatarTraining = onCall({region:'us-central1', timeoutSeconds:300,
  secrets:['ELEVENLABS_API_KEY','ELEVEN_TTS_MODEL']}, async ({auth, data}) => {
  if (!auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const uid = auth.uid, {avatarId, service, requestId, sample, dynamicsId} = data ?? {};
  if (!validMediaId(avatarId) || typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(requestId) ||
      !['voiceClone','dynamics','voiceClonePreview'].includes(service) || (service === 'dynamics' && !validMediaId(dynamicsId))) {
    throw new HttpsError('invalid-argument', 'Invalid training request.');
  }
  const db = admin.firestore(), marker = slot(uid,avatarId,service);
  const user = db.collection('users').doc(uid);
  const ref = db.collection('avatarTrainingPayments').doc(uid).collection('requests').doc(requestId);
  const ticket = randomUUID();
  let legacyClone: Promise<boolean> | undefined;
  const claim = await db.runTransaction(async tx => {
    const avatar = await ownedAvatar(tx,uid,avatarId);
    const answerId = data.parameters?.answerId ?? null;
    const audition = service === 'voiceClonePreview' && data.parameters?.audition === true;
    const render = service === 'voiceClonePreview' ? speechSettings(avatar) : undefined;
    if (audition && (answerId || typeof data.parameters.renderKey!=='string')) throw new HttpsError('invalid-argument','Invalid preview.');
    if (answerId !== null && (service !== 'voiceClonePreview' || !validMediaId(answerId))) throw new HttpsError('invalid-argument','Invalid answer.');
    const previous = await tx.get(ref);
    if (previous.exists) {
      if (previous.get('avatarId') !== avatarId || previous.get('service') !== service || (previous.get('answerId') ?? null) !== answerId ||
          (service === 'voiceClone' && previous.get('sample') && previous.get('sample') !== sample &&
            mediaPath(previous.get('sample'),avatarId,uid) !== mediaPath(sample,avatarId,uid)) ||
          (!!previous.get('audition') !== audition) ||
          (previous.get('renderKey') && data.parameters?.renderKey && previous.get('renderKey') !== data.parameters.renderKey) ||
          (previous.get('recordingKey') && previous.get('recordingKey') !== (audition ?
            auditionRef(avatar,String(data.parameters.text),data.parameters.renderKey) :
            recordingRef(avatar, answerId, String(data.parameters?.text), String(data.parameters?.voiceId))).id) ||
          previous.get('dynamicsId') !== (dynamicsId ?? null)) throw new HttpsError('already-exists', 'Different training request.');
      return {previous};
    }
    let path = '';
    let price: number;
    let previewPath: string | undefined;
    let recordingKey: string | undefined;
    let assets: {imagePath: string; videoPath: string} | undefined;
    if (service === 'voiceClonePreview') {
      const {voiceId,text,stability,similarity} = data.parameters ?? {};
      if (typeof voiceId !== 'string' || !voiceId.trim() || ![avatar.get('training.voice.cloneVoiceId'),
        avatar.get('training.voice.elevenVoiceId')].includes(voiceId) || typeof text !== 'string' || !text.trim() ||
        ![stability,similarity].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1)) {
        throw new HttpsError('failed-precondition','Select a saved voice and enter preview text');
      }
      const savedText = answerId ? (await tx.get(avatar.ref.collection('preparedAnswers').doc(answerId))).get('answer') : avatar.get('greetingText');
      if ((!audition && (answerId || savedText?.trim()) && savedText?.trim() !== text.trim()) || voiceId !== preparedVoice(avatar) ||
          (audition && text.trim().length>300) || (data.parameters.renderKey != null && data.parameters.renderKey !== render!.renderKey)) {
        throw new HttpsError('failed-precondition','Save the current text and voice first.');
      }
      const audio = audition ? auditionRef(avatar,text,render!.renderKey) : recordingRef(avatar,answerId,text,voiceId);
      recordingKey = audio.id;
      const ready = audition ? await tx.get(audio) : await approvedRecording(tx,avatar,answerId,text);
      if (ready.exists && (!data.parameters.replaceVersion || ready.get('renderKey')===render!.renderKey || audition)) {
        return {savedPath:String(ready.get('path'))};
      }
      if (data.parameters.replaceVersion && (!data.parameters.renderKey || !ready.exists ||
          data.parameters.replaceVersion !== mediaKey([avatar.id,ready.get('path')]))) {
        throw new HttpsError('aborted','Recording changed.');
      }
      const ownClone = await tx.get(slot(uid,avatarId,'voiceClone'));
      if (ownClone.get('voiceId') === voiceId || await (legacyClone ??= isLegacyClone(voiceId,avatarId))) {
        await requireVoicePremium(tx,uid);
      }
      price = preparedAudioPrice(text, answerId);
      previewPath = 'avatars/'+avatarId+'/voice_previews/'+mediaKey([uid,requestId])+'.mp3';
    } else if (service === 'voiceClone') {
      if (typeof sample !== 'string' || !avatar.get('audioUrls')?.includes(sample)) {
        throw new HttpsError('failed-precondition', 'Select a saved voice sample.');
      }
      path = mediaPath(sample,avatarId,uid);
      await requireVoicePremium(tx,uid);
      if (data.voiceConsentVersion !== voiceConsentVersion) throw new HttpsError('failed-precondition','VOICE_CONSENT_REQUIRED');
      price = voiceCloneCredits;
    } else {
      price = dynamicsCredits;
      assets = {imagePath:mediaPath(avatar.get('avatarImageUrl'),avatarId,uid),
        videoPath:mediaPath(avatar.get('training.heroVideoUrl'),avatarId,uid)};
    }
    const previousSlot = await tx.get(marker);
    if (previousSlot.get('active')) throw new HttpsError('aborted', 'Generation in progress.');
    const used = previousSlot.get('used') === true || avatar.get('training.' + freeFlag(service)) === true;
    const credits = service === 'dynamics' && !used ? 0 : price;
    const accepted = data.creditUnit === 'cent' ? data.maxCredits :
      service === 'dynamics' && Number.isSafeInteger(data.maxCredits) ? data.maxCredits * 10 : 0;
    if (credits && accepted !== price) throw new HttpsError('failed-precondition','CONFIRM_CREDITS');
    const debit = user.collection('transactions').doc();
    if (credits) {
      const profile = await tx.get(user);
      const balance = walletAmount(profile.data());
      if (balance < credits) throw new HttpsError('failed-precondition', 'NOT_ENOUGH_CREDITS');
      const debitFields=debitWallet(profile.data()!,credits);
      tx.update(user,debitFields);
      tx.create(debit, {userId:uid, avatarId, service, credits,earnedUsed:earnedBalance(profile.data()!)-debitFields.redeemableCredits, creditUnit:'cent', type:'service_spent', generationRequestId:requestId,
        status:'completed', createdAt:stamp(), metadata:service === 'dynamics' ? {dynamicsId} : {reason:service === 'voiceClone' ? 'cloneVoice' : service}});
    }
    tx.set(marker, {used, active:requestId}, {merge:true});
    tx.create(ref, {avatarId, service, dynamicsId:dynamicsId ?? null, state:'trainingRunning', createdAt:stamp(), credits, creditUnit:'cent',
      ...(service === 'voiceClone' && {voiceConsent:{version:voiceConsentVersion,acceptedAt:stamp(),uid,samplePath:path}}),
      ticketHash:mediaKey([ticket]), ...(credits && {transactionId:debit.id}), ...(path && {sample}), ...(previewPath && {previewPath, recordingKey, answerId,
        renderKey:render!.renderKey, audition, approveDefault:!audition && !answerId && !avatar.get('greetingText')?.trim(),
        recordingText:data.parameters.text.trim(), recordingVoice:data.parameters.voiceId}), ...assets});
    return {path, previewPath, render, oldVoice:previousSlot.get('voiceId'), dialect:avatar.get('training.voice.dialect')};
  });
  if (claim.savedPath) return {status:'ready',previewPath:claim.savedPath};
  if (claim.previous) return reconcileTraining(claim.previous, Date.now());
  if (service === 'dynamics') {
    // Only the worker can confirm completion. An ambiguous handoff is polled until its lease expires.
    try {
      const response = await fetch(process.env.DYNAMICS_API_URL || dynamicsUrl, {
        method:'POST', headers:{'Content-Type':'application/json'}, signal:AbortSignal.timeout(40_000),
        body:JSON.stringify({project:activeProjectId(), avatar_id:avatarId, user_id:uid, request_id:requestId, ticket,
          dynamics_id:dynamicsId, parameters:data.parameters ?? {}}),
      });
      if (response.status >= 400 && response.status < 500) return finish(ref,undefined,'provider_rejected');
    } catch { /* The worker may already be running. */ }
    return {status:'trainingRunning', voiceId:null};
  }
  if (claim.previewPath) {
    const {text,voiceId} = data.parameters;
    const {stability,similarity,speed,language} = claim.render!;
    try {
      const response = await fetch('https://api.elevenlabs.io/v1/text-to-speech/'+encodeURIComponent(voiceId),{
        method:'POST',headers:{'xi-api-key':process.env.ELEVENLABS_API_KEY!, 'Content-Type':'application/json',Accept:'audio/mpeg'},
        body:JSON.stringify({text:text.trim(),model_id:process.env.ELEVEN_TTS_MODEL || 'eleven_multilingual_v2',
          ...(language && {language_code:language}), voice_settings:{stability,similarity_boost:similarity,speed}}),signal:AbortSignal.timeout(90_000),
      });
      if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/')) throw new Error('No preview audio');
      const bytes = Buffer.from(await response.arrayBuffer());
      if (!bytes.length) throw new Error('Empty preview');
      await admin.storage().bucket().file(claim.previewPath).save(bytes,{resumable:false,
        metadata:{contentType:'audio/mpeg',cacheControl:'private,max-age=300',metadata:{firebaseStorageDownloadTokens:randomUUID()}}});
    } catch {return finish(ref,undefined,'preview_unconfirmed');}
    return finish(ref);
  }
  let voiceId: string;
  const headers = {'xi-api-key':process.env.ELEVENLABS_API_KEY!};
  let failure = 'sample_unavailable';
  try {
    const [bytes] = await admin.storage().bucket().file(claim.path!).download();
    if (!bytes.length) return finish(ref, undefined, 'sample_unavailable');
    const filename = claim.path!.split('/').pop() || 'sample';
    const types: Record<string, string> = {m4a:'audio/mp4', mp3:'audio/mpeg', wav:'audio/wav',
      aac:'audio/aac', ogg:'audio/ogg', flac:'audio/flac', webm:'audio/webm'};
    const type = types[filename.split('.').pop()!.toLowerCase()] || 'application/octet-stream';
    const body = new FormData();
    body.set('name','avatar_' + avatarId);
    body.set('files',new Blob([new Uint8Array(bytes)], {type}), filename);
    // The clone endpoint accepts language labels. Tempo and similarity are synthesis settings.
    const language = typeof claim.dialect === 'string' && claim.dialect.match(/^([a-z]{2,3})(?:[-_][a-zA-Z]{2,4})?$/);
    if (language) body.set('labels', JSON.stringify({language: language[1]}));
    failure = 'provider_unconfirmed';
    const response = await fetch('https://api.elevenlabs.io/v1/voices/add', {
      method:'POST', headers, body, signal:AbortSignal.timeout(120_000),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      const code = error?.detail?.status ?? error?.detail?.code;
      // Store machine codes only. Provider messages can contain private filenames or account data.
      const suffix = typeof code === 'string' && /^[a-z][a-z_]{1,63}$/.test(code) ? '_' + code : '';
      return finish(ref, undefined, 'provider_http_' + response.status + suffix);
    }
    const result = await response.json() as {voice_id?: string};
    if (typeof result.voice_id !== 'string' || !result.voice_id.trim()) return finish(ref, undefined, 'provider_unconfirmed');
    voiceId = result.voice_id;
  } catch { return finish(ref, undefined, failure); }
  const result = await finish(ref,voiceId);
  if (result.status === 'ready' && claim.oldVoice && claim.oldVoice !== voiceId) {
    // Only delete a previously server-recorded clone. Profile IDs can also denote shared catalogue voices.
    try { await fetch('https://api.elevenlabs.io/v1/voices/' + encodeURIComponent(claim.oldVoice),
      {method:'DELETE', headers, signal:AbortSignal.timeout(10_000)}); }
    catch { /* The new clone is committed and usable. */ }
  }
  return result;
});
