import { approvedRecording, approvedRecordingRef, auditionRef, preparedVoice, recordingRef, speechSettings, parseScope, scopeKey } from './preparedContent';
import {preparedAudioPrice} from './campaignPrices';
import {debitWallet, earnedBalance, serviceRefundPosting} from './marketWallet';
import {walletAmount} from './centWallet';
import * as admin from 'firebase-admin';
import { createHash, randomUUID } from 'crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspectTrackFile} from './trackDuration';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentCreated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { mediaFolders, mediaKey, validMediaId } from './mediaPricing';
import { releasePrivateRecording, storageObjectPath } from './mediaDeletion';
import { ownedAvatar } from './serviceCredits';
import { activeProjectId } from './config';
import {ownerHasPremium} from './ownerStorage';

const stamp = () => admin.firestore.FieldValue.serverTimestamp();
const voiceCloneCredits = 10;
const dynamicsCredits = 50;
const voiceConsentVersion = 'own-voice-v1';
const dynamicsUrl = 'https://romeo1971--sunriza-dynamics-api-generate-dynamics.modal.run';
const dispatchLeaseMs = 30_000; // reserve_dispatch in modal_dynamics.py
const dispatchTimeoutMs = 40_000;
const trainingExpiryMs = 30 * 60_000;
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

// Claims read the same avatar and write their reservation in one transaction.
// Once deleting is set, no new training can start. Do not remove a prefix
// while an earlier worker is still allowed to upload to it.
export async function assertTrainingIdle(tx: FirebaseFirestore.Transaction, uid: string, avatarId: string) {
  const reservations = await tx.getAll(slot(uid,avatarId,'voiceClonePreview'),
    slot(uid,avatarId,'voiceClone'),slot(uid,avatarId,'dynamics'));
  if (reservations.some(row => row.get('active'))) {
    throw new HttpsError('aborted','Generation in progress.');
  }
}

// After the deletion lock, remove private rendering inputs from completed
// orders. Keep the financial record, consent evidence and provider status.
export async function clearTrainingContent(uid: string, avatarId: string) {
  const requests = admin.firestore().collection('avatarTrainingPayments').doc(uid).collection('requests');
  const fields = ['recordingText','recordingVoice','voiceId','sample','voiceSelection','imagePath','videoPath','previewPath','dynamicsSource','dynamicsSettings'];
  const orders = requests.where('avatarId','==',avatarId).select('state',...fields);
  for await (const row of orders.stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>) {
    if (row.get('state') === 'trainingRunning') throw new HttpsError('aborted','Generation in progress.');
    const present = fields.filter(key => row.get(key) !== undefined);
    if (present.length) await row.ref.update(Object.fromEntries(present.map(key => [key,admin.firestore.FieldValue.delete()])));
  }
}

// Only the server-owned slot establishes clone ownership. Retiring a voice
// and recording the provider cleanup are a single Firestore operation.
export async function removeOwnedClone(uid: string, avatarId: string) {
  const marker = slot(uid,avatarId,'voiceClone');
  await marker.firestore.runTransaction(async tx => {
    const saved = await tx.get(marker);
    const voice = saved.get('voiceId');
    if (voice) tx.update(marker, {voiceId:admin.firestore.FieldValue.delete(),
      retiredVoices:admin.firestore.FieldValue.arrayUnion(voice)});
  });
}

// Use an opaque, server-generated name to recognize a lost creation response.
// Never infer ownership from a display name, an avatar ID or a legacy order.
async function locateUnconfirmed(marker: Ref, names: string[]) {
  const current = await marker.get();
  const wanted = names.filter(name => /^hauau_[a-f0-9]{32}$/.test(name) &&
    current.get('unconfirmedClones')?.includes(name));
  if (!wanted.length) return;
  if (!process.env.ELEVENLABS_API_KEY) throw Error('Voice lookup unavailable');
  const response = await fetch('https://api.elevenlabs.io/v1/voices', {
    headers:{'xi-api-key':process.env.ELEVENLABS_API_KEY}, signal:AbortSignal.timeout(10000), redirect:'error',
  });
  if (!response.ok) throw Error('Voice lookup unavailable');
  const {voices} = await response.json() as {voices:{name:string;category:string;voice_id:string}[]};
  let unresolved = false;
  for (const name of wanted) {
    const matches = voices.filter(voice => voice.name === name);
    const voice = matches[0]?.voice_id;
    if (matches.length !== 1 || matches[0].category !== 'cloned' ||
        typeof voice !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(voice)) {
      unresolved = true;
      continue;
    }
    await marker.firestore.runTransaction(async tx => {
      const row = await tx.get(marker);
      if (!row.get('unconfirmedClones')?.includes(name)) return;
      if (row.get('voiceId') === voice) throw Error('Voice still active');
      tx.update(marker, {unconfirmedClones:admin.firestore.FieldValue.arrayRemove(name),
        retiredVoices:admin.firestore.FieldValue.arrayUnion(voice)});
    });
  }
  if (unresolved) throw Error('Voice lookup pending');
}

// A used-only slot is private avatar state. Keep the provider's retirement
// queue until its last operation has actually succeeded.
function hasPendingVoice(row:FirebaseFirestore.DocumentSnapshot) {
  return row.get('voiceId') || row.get('retiredVoices')?.length || row.get('unconfirmedClones')?.length;
}

export async function retireTrainingSlots(uid:string,avatarId:string) {
  const refs = (['voiceClonePreview','voiceClone','dynamics'] as const).map(service=>slot(uid,avatarId,service));
  await refs[0].firestore.runTransaction(async tx=>{
    const slots=await tx.getAll(...refs);
    for(const row of slots) {
      if(!row.exists)continue;
      if(row.get('active') || row.get('voiceId'))throw Error('Avatar retirement incomplete');
      if(!hasPendingVoice(row))tx.delete(row.ref);
      else if(!row.get('removeWhenEmpty'))tx.update(row.ref,{removeWhenEmpty:true});
    }
  });
}

// A failed provider request must not strand an avatar in the deleting state.
// The same cleanup covers replacement and a clone returned after deletion.
export const retireAvatarVoices = onDocumentWritten({
  document:'avatarTrainingSlots/{slot}', region:'us-central1', retry:true,
  secrets:['ELEVENLABS_API_KEY'],
}, async event => {
  const marker = event.data?.after;
  if (!marker?.exists) return;
  const before = event.data?.before;
  const pending = (marker.get('unconfirmedClones') ?? []).filter((name:string) =>
    !before?.get('unconfirmedClones')?.includes(name));
  let failed = false;
  if (pending.length) {
    try { await locateUnconfirmed(marker.ref, pending); }
    catch { failed = true; }
  }
  for (const voice of marker.get('retiredVoices') ?? []) {
    try {
      if (typeof voice !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(voice) || !process.env.ELEVENLABS_API_KEY) {
        throw Error('Voice deletion unavailable');
      }
      const current = await marker.ref.get();
      if (!current.get('retiredVoices')?.includes(voice)) continue;
      if (current.get('voiceId') === voice) throw Error('Voice still active');
      const response = await fetch('https://api.elevenlabs.io/v1/voices/' + encodeURIComponent(voice), {
        method:'DELETE', headers:{'xi-api-key':process.env.ELEVENLABS_API_KEY}, signal:AbortSignal.timeout(10000),
      });
      if (!response.ok && response.status !== 404) throw Error('Voice deletion not confirmed');
      await marker.ref.update({retiredVoices:admin.firestore.FieldValue.arrayRemove(voice)});
    } catch {
      failed = true;
    }
  }
  if (failed) throw Error('Voice deletion pending');
  if (marker.get('removeWhenEmpty')) await marker.ref.firestore.runTransaction(async tx=>{
    const current=await tx.get(marker.ref);
    if (current.get('removeWhenEmpty') && !current.get('active') && !hasPendingVoice(current))tx.delete(marker.ref);
  });
});

async function requireVoicePremium(tx: FirebaseFirestore.Transaction, uid: string) {
  if (!await ownerHasPremium(tx,uid)) throw new HttpsError('failed-precondition', 'VOICE_PREMIUM_REQUIRED');
}

// Profiles may predate the server-owned clone record. A profile field alone
// cannot establish ownership of a private ElevenLabs voice.
async function isLegacyClone(voiceId:string, avatarId?:string) {
  const response = await fetch('https://api.elevenlabs.io/v1/voices/'+encodeURIComponent(voiceId),{
    headers:{'xi-api-key':process.env.ELEVENLABS_API_KEY!},signal:AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new HttpsError('failed-precondition','Voice unavailable.');
  const voice = await response.json() as {voice_id?:string; category?:string; name?:string};
  if (voice.voice_id !== voiceId || !voice.category) throw new HttpsError('failed-precondition','Voice unavailable.');
  if (voice.category !== 'cloned') return false;
  if (!avatarId || voice.name !== 'avatar_'+avatarId) throw new HttpsError('permission-denied','Private voice.');
  return true;
}

// A profile can select a voice, but cannot prove ownership of a clone.
export async function verifyLiveVoice(voice:string, owner?:string, avatarId?:string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(voice)) throw new HttpsError('permission-denied','Invalid voice.');
  if (owner && avatarId) {
    const saved = await slot(owner,avatarId,'voiceClone').get();
    if (saved.get('retiredVoices')?.includes(voice)) throw new HttpsError('permission-denied','Retired voice.');
    if (saved.get('voiceId') === voice) return;
    if (saved.get('voiceId') || saved.get('used')) avatarId = undefined;
  }
  await isLegacyClone(voice,avatarId);
}

function selectedSample(avatar: Order, sample: unknown) {
  const urls = avatar.get('audioUrls');
  if (!Array.isArray(urls) || typeof sample !== 'string' || !urls.includes(sample)) return false;
  const selected = avatar.get('training.voice.activeUrl');
  return sample === (urls.includes(selected) ? selected : urls[0]);
}

function sampleDigest(path:string) {
  return /\/audio\/sample_([a-f0-9]{64})\.(?:mp3|wav|aac|ogg|flac|m4a|webm)$/.exec(path)?.[1];
}

// Private recordings have no gallery row whose deletion could trigger release.
// Commit the exact object version and the profile change together. Never delete
// a file inside a transaction callback, which Firestore can run more than once.
export const removePrivateVoiceSample=onCall({region:'us-central1'},async ({auth,data})=>{
  if (!auth) throw new HttpsError('unauthenticated','Sign in first.');
  const {avatarId,sample,generation}=data??{};
  if (!validMediaId(avatarId) || typeof sample!=='string') throw new HttpsError('invalid-argument','Invalid sample.');
  const uid=auth.uid, bucket=admin.storage().bucket(), path=mediaPath(sample,avatarId,uid);
  const prefix=path.startsWith('avatars/') ? 'avatars/'+avatarId+'/audio/' : 'users/'+uid+'/uploads/audio/';
  if (!path.startsWith(prefix) || !validMediaId(path.slice(prefix.length))) {
    throw new HttpsError('invalid-argument','Invalid sample.');
  }
  const digest=sampleDigest(path);
  const matches=(value:unknown)=>storageObjectPath(value,bucket.name)===path;
  const changed=()=>new HttpsError('failed-precondition','Recording changed.');
  // Legacy samples do not record a generation on the profile. Bind the first
  // observed version even if Firestore has to retry the transaction.
  let observed:string|null|undefined;
  await admin.firestore().runTransaction(async tx=>{
    const avatar=await ownedAvatar(tx,uid,avatarId);
    const samples=avatar.get('audioUrls')??[];
    if (!Array.isArray(samples)) throw changed();
    if (!samples.includes(sample)) {
      if (samples.some(matches)) throw changed();
      return; // A lost acknowledgement must not enqueue the same removal twice.
    }
    if (digest && (!generation || avatar.get('training.voice.sampleInfo.'+digest+'.generation')!==generation)) {
      throw changed();
    }
    const kept=samples.filter(value=>!matches(value));
    const active=avatar.get('training.voice.activeUrl');
    const patch:FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>={
      audioUrls:kept,'training.voice.candidates':kept,updatedAt:Date.now(),
      'training.voice.activeUrl':kept.includes(active) ? active : kept[0]??admin.firestore.FieldValue.delete(),
    };
    if (matches(avatar.get('training.voice.lastCloneFailure.sampleKey'))) {
      patch['training.voice.lastCloneFailure']=admin.firestore.FieldValue.delete();
    }
    if (digest) patch['training.voice.sampleInfo.'+digest]=admin.firestore.FieldValue.delete();
    let version:string|undefined;
    try {
      const [meta]=await bucket.file(path).getMetadata();
      const tags=meta.metadata;
      if (!meta.generation || (generation && String(meta.generation)!==generation) ||
          tags?.mediaId || (tags?.storageOwner && tags.storageOwner!==uid) ||
          (digest && (tags?.voiceSample!==digest || tags?.storageOwner!==uid))) throw changed();
      version=String(meta.generation);
    } catch (error) {
      if (Number((error as {code?:number}).code)!==404) throw error;
    }
    if (observed!==undefined && observed!==(version??null)) throw changed();
    observed=version??null;
    if (version) {
      const job=avatar.ref.collection('voiceSampleRemovals').doc();
      tx.create(job,{ownerUid:uid,path,generation:version});
      if (digest) patch['training.voice.removing.'+digest]=version;
    }
    tx.update(avatar.ref,patch);
  });
  return {status:'removed'};
});

// A refunded FAQ or greeting may have uploaded bytes even if the save acknowledgement
// was lost. Pin only that upload's generation before running normal cleanup.
async function releaseRefundedRecording(job:Order) {
  const avatar=job.ref.parent.parent!, uid=job.get('ownerUid'), id=job.get('requestId');
  const path=job.get('path');
  if (path!=='avatars/'+avatar.id+'/voice_previews/'+mediaKey([uid,id])+'.mp3') return;
  const [order,links,current]=await Promise.all([
    avatar.firestore.collection('avatarTrainingPayments').doc(uid).collection('requests').doc(id).get(),
    avatar.collection('preparedAudio').where('path','==',path).limit(1).get(),
    job.ref.get(),
  ]);
  const sameJob=current.createTime?.isEqual(job.createTime!);
  if (!sameJob || !links.empty || order.get('state')!=='refunded' ||
      order.get('avatarId')!==avatar.id || order.get('previewPath')!==path ||
      order.get('answerUpload')!==job.get('answerUpload')) {
    // The creation event outlives both the order's previewPath and the job.
    // Sweep only this event's private backups, never start another removal.
    await releasePrivateRecording(sameJob ? current : job,admin.storage().bucket(),true);
    return;
  }
  const bucket=admin.storage().bucket();
  let pinned=current;
  if (!current.get('generation')) {
    const [meta]=await bucket.file(path).getMetadata().catch(error=>{
      if (Number(error.code)!==404) throw error;
      // An interrupted save can become visible after the refund. Keep the
      // existing retry job through the generation call's execution window.
      if (Date.now()<job.createTime!.toMillis()+300_000) throw Error('Awaiting FAQ upload or greeting');
      return [undefined];
    });
    if (!meta?.generation || meta.metadata?.answerUpload!==job.get('answerUpload')) return;
    await job.ref.update({generation:String(meta.generation)},{lastUpdateTime:current.updateTime!});
    pinned=await job.ref.get();
  }
  // Redelivery must resume any backup cleanup after a partial release.
  if (pinned.createTime?.isEqual(job.createTime!) && pinned.get('generation')) {
    await releasePrivateRecording(pinned,bucket);
  } else {
    await releasePrivateRecording(job,bucket,true);
  }
}

export const cleanupPrivateVoiceSample=onDocumentCreated({
  document:'avatars/{avatarId}/voiceSampleRemovals/{jobId}',region:'us-central1',retry:true,timeoutSeconds:540,
},async event=>{
  const job=event.data;
  if (!job) return;
  if (job.get('answerUpload')) await releaseRefundedRecording(job);
  else await releasePrivateRecording(job,admin.storage().bucket());
  const avatar=job.ref.parent.parent!, digest=sampleDigest(job.get('path'));
  await avatar.firestore.runTransaction(async tx=>{
    const [pending,current]=await tx.getAll(job.ref,avatar);
    if (!pending.createTime?.isEqual(job.createTime!)) return;
    if (digest && current.get('userId')===job.get('ownerUid') &&
        current.get('training.voice.removing.'+digest)===job.get('generation')) {
      tx.update(avatar,{['training.voice.removing.'+digest]:admin.firestore.FieldValue.delete()});
    }
    tx.delete(job.ref);
  });
});

function voiceSelection(avatar: Order, path:string) {
  const digest=sampleDigest(path);
  return mediaKey([avatar.get('training.voice.activeUrl'),avatar.get('training.voice.useOwnVoice'),avatar.get('training.voice.elevenVoiceId'),
    avatar.get('training.voice.cloneVoiceId'),digest && avatar.get('training.voice.sampleInfo.'+digest+'.generation')]);
}

// Private profile recordings are never gallery tracks. Check the reserved
// object, then decode the same generation that will be sent for cloning.
async function recordingBytes(path:string,uid:string,avatarId:string,info?:{generation:string;size:number}) {
  const bucket=admin.storage().bucket(), digest=sampleDigest(path);
  if (!digest) return (await bucket.file(path).download())[0];
  if (!path.startsWith('avatars/'+avatarId+'/audio/') || !info?.generation || !Number.isSafeInteger(info.size) ||
      info.size<=0 || info.size>=50*1024*1024) throw Error('Invalid recording.');
  const file=bucket.file(path);
  const [meta]=await file.getMetadata();
  if (String(meta.generation)!==info.generation || Number(meta.size)!==info.size ||
      meta.metadata?.voiceSample!==digest || meta.metadata?.storageOwner!==uid ||
      meta.metadata?.storageKey!==createHash('sha256').update(path).digest('hex') || !meta.contentType?.startsWith('audio/')) {
    throw Error('Recording changed.');
  }
  const folder=await mkdtemp(join(tmpdir(),'hauau-sample-'));
  try {
    const destination=join(folder,'sample');
    await bucket.file(path,{generation:info.generation}).download({destination,decompress:false});
    await inspectTrackFile(destination,false);
    const bytes=await readFile(destination);
    if (createHash('sha256').update(bytes).digest('hex')!==digest) throw Error('Recording changed.');
    return bytes;
  } finally {await rm(folder,{recursive:true,force:true});}
}

// Check the same owner, scope and file incarnation as avatarPreparedContent.
// The Firestore update time also distinguishes deletion and reuse of the ID.
async function answerVersion(tx:FirebaseFirestore.Transaction,avatar:Order,id:string,text:string) {
  const answer=await tx.get(avatar.ref.collection('preparedAnswers').doc(id));
  if (!answer.exists || answer.get('ownerId')!==avatar.get('userId') ||
      answer.get('answer')!==text || !answer.updateTime) return null;
  let scope;
  try { scope=parseScope(answer.get('scope')); } catch { return null; }
  if (answer.get('scopeKey')!==scopeKey(scope)) return null;
  if (scope) {
    const file=await tx.get(avatar.ref.collection(mediaFolders[scope.mediaType]).doc(scope.documentId));
    if (!file.createTime || (file.get('id') || file.id)!==scope.mediaId ||
        answer.get('sourceVersion')!==file.createTime.seconds+'.'+file.createTime.nanoseconds) return null;
  } else if (answer.get('sourceVersion')!=='avatar') return null;
  return answer.updateTime;
}

async function finish(ref: Ref, voiceId?: string, reason?: string,
    cancel?: {avatarId:string; dynamicsId:string}) {
  return ref.firestore.runTransaction(async tx => {
    let failure = reason;
    const row = await tx.get(ref);
    if (cancel && (!row.exists || row.get('service') !== 'dynamics' ||
        row.get('avatarId') !== cancel.avatarId || row.get('dynamicsId') !== cancel.dynamicsId)) {
      throw new HttpsError('failed-precondition','Training request changed.');
    }
    if (row.get('state') !== 'trainingRunning') return status(row);
    const uid = ref.parent.parent!.id, avatarId = row.get('avatarId'), service: Service = row.get('service');
    const marker = slot(uid, avatarId, service);
    const [avatar,erasure] = await tx.getAll(ref.firestore.collection('avatars').doc(avatarId),
      ref.firestore.collection('accountErasures').doc(uid));
    // The reconciliation query can predate publication. Decide from the
    // transaction snapshot, including after a concurrent provider commit.
    if (service === 'dynamics' && row.get('providerStatus') === 'ready') failure = undefined;
    if (failure === 'provider_rejected' && (row.get('workerStarted') || row.get('dispatchAccepted') ||
        row.get('dispatchClaim') || row.get('dispatchRecoveredAt'))) {
      return status(row);
    }
    if (cancel) {
      if (avatar.get('userId') !== uid || avatar.get('deleting')) throw new HttpsError('permission-denied','Owner required.');
      // Only a worker with the atomic upload gate can safely be stopped.
      if (row.get('providerStatus') === 'ready') failure = undefined;
      else if (row.get('providerStatus') === 'failed') failure = 'provider_failed';
      else if ((row.get('workerStarted') && !row.get('cancelBeforeUpload')) || row.get('uploadStarted')) return status(row);
    }
    const current = await tx.get(marker);
    if (current.get('active') !== ref.id) throw new Error('Training reservation mismatch');
    const staleRecording = service === 'voiceClonePreview' && row.get('renderKey') && !row.get('audition') &&
      avatar.exists && speechSettings(avatar).renderKey !== row.get('renderKey');
    const available = !erasure.exists && avatar.get('userId') === uid && !avatar.get('deleting');
    if (!failure && available && !staleRecording && service==='voiceClonePreview' && row.get('answerId')) {
      const currentAnswer=await answerVersion(tx,avatar,row.get('answerId'),row.get('recordingText'));
      const expected=row.get('answerVersion');
      if (!currentAnswer || (expected ? !currentAnswer.isEqual(expected) :
          currentAnswer.toMillis()>row.createTime!.toMillis())) failure='answer_changed';
    }
    // Auditions have independent text. A saved greeting that was cleared while
    // synthesis ran must not be reinterpreted as a new default greeting.
    if (!failure && available && service==='voiceClonePreview' && !row.get('answerId') &&
        !row.get('audition') && row.get('recordingText')) {
      const greeting=String(avatar.get('greetingText') ?? '').trim();
      if (greeting ? greeting!==row.get('recordingText') : !row.get('approveDefault')) failure='greeting_changed';
    }
    const changedSample = service === 'voiceClone' && (!selectedSample(avatar,row.get('sample')) ||
      (row.get('voiceSelection') && row.get('voiceSelection') !== voiceSelection(avatar,row.get('voiceConsent.samplePath'))));
    const rejected = failure || (!available ? 'avatar_unavailable' :
      staleRecording || changedSample ? 'voice_settings_changed' : null);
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
        const {changes,debtOffsetCents}=serviceRefundPosting(profile,restored,debit.get('earnedUsed')??0);
        tx.create(refund, {type:'service_refund', userId:uid, avatarId, service, credits,debtOffsetCents,
          ...(centUnit && {creditUnit:'cent'}), generationRequestId:ref.id, originalTransactionId:debit.id, status:'completed', createdAt:stamp(), reason:rejected});
        tx.update(user,changes);
        tx.update(debit.ref, {status:'refunded', refundTransactionId:refund.id});
      }
      if (service === 'voiceClone' && available && !changedSample) {
        tx.update(avatar.ref, {'training.voice.lastCloneFailure': {
          sampleKey: row.get('sample').split(/[?#]/, 1)[0], reason: rejected,
        }});
      }
      if (service==='voiceClonePreview' && row.get('answerUpload')) {
        tx.create(avatar.ref.collection('voiceSampleRemovals').doc(),{
          ownerUid:uid,requestId:ref.id,path:row.get('previewPath'),answerUpload:row.get('answerUpload'),
        });
      }
      tx.update(ref, {state:'refunded', reason:rejected, completedAt:stamp()});
      const name = row.get('providerCloneName');
      const unknown = rejected === 'provider_unconfirmed' || rejected === 'confirmation_expired' ||
        /^provider_http_(408|5\d\d)(_|$)/.test(rejected);
      tx.update(marker, {active:admin.firestore.FieldValue.delete(),
        ...(service === 'voiceClone' && name && !voiceId && unknown &&
          {unconfirmedClones:admin.firestore.FieldValue.arrayUnion(name)}),
        ...(voiceId && service === 'voiceClone' && {retiredVoices:admin.firestore.FieldValue.arrayUnion(voiceId)})});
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
    const oldVoice = current.get('voiceId');
    tx.update(marker, {used:true, active:admin.firestore.FieldValue.delete(), ...(voiceId && {voiceId}),
      ...(service === 'voiceClone' && voiceId && oldVoice && oldVoice !== voiceId &&
        {retiredVoices:admin.firestore.FieldValue.arrayUnion(oldVoice)})});
    tx.update(ref, {state:'ready', completedAt:stamp(), ...(voiceId && {voiceId})});
    return {status:'ready', voiceId:voiceId ?? null, ...(row.get('previewPath') && {previewPath:row.get('previewPath')})};
  });
}

async function dispatchDynamics(uid:string, requestId:string, avatarId:string, dynamicsId:string, parameters:unknown, ticket:string) {
  const body = JSON.stringify({project:activeProjectId(), avatar_id:avatarId, user_id:uid, request_id:requestId,
    ticket, dynamics_id:dynamicsId, parameters});
  try {
    return await fetch(process.env.DYNAMICS_API_URL || dynamicsUrl, {
      method:'POST', headers:{'Content-Type':'application/json'}, signal:AbortSignal.timeout(dispatchTimeoutMs), body,
    });
  } catch {
    return undefined; // A lost response does not establish that the worker failed.
  }
}

export function stalledDynamicsDispatch(row:Order, now:number) {
  if (row.get('state') !== 'trainingRunning' || row.get('service') !== 'dynamics' ||
      !row.get('dispatchClaim') || row.get('dispatchAccepted') || row.get('workerStarted') ||
      row.get('providerStatus') || row.get('dispatchRecoveredAt') || !row.get('dynamicsSettings')) return false;
  const claimed = row.get('dispatchAt')?.toMillis?.();
  // Leave the worker its full 900 s runtime before the original refund deadline.
  return Number.isFinite(claimed) && now - claimed >= dispatchLeaseMs &&
    now - row.createTime!.toMillis() + dispatchTimeoutMs + 900_000 < trainingExpiryMs;
}

async function recoverDynamicsDispatch(ref:Ref, now:number) {
  const uid=ref.parent.parent!.id, ticket=randomUUID();
  const order=await ref.firestore.runTransaction(async tx=>{
    const current=await tx.get(ref);
    if (!stalledDynamicsDispatch(current,now)) return;
    const avatarId=current.get('avatarId'), dynamicsId=current.get('dynamicsId');
    const marker=await tx.get(slot(uid,avatarId,'dynamics'));
    if (marker.get('active') !== ref.id) return;
    let avatar;
    try { avatar=await ownedAvatar(tx,uid,avatarId); }
    catch (error) {
      if (error instanceof HttpsError) return;
      throw error;
    }
    const previous=avatar.get('dynamics')?.[dynamicsId];
    if (current.get('dynamicsSource') !== mediaKey([avatar.get('avatarImageUrl'),avatar.get('training.heroVideoUrl'),
        previous?.idleVideoUrl ?? previous?.video_url ?? ''])) return;
    // Only the hash was persisted. Rotate it once on this same debit and
    // supersede the expired claim. Modal still gates execution on workerStarted.
    tx.update(ref,{ticketHash:mediaKey([ticket]),dispatchRecoveredAt:stamp(),
      dispatchClaim:admin.firestore.FieldValue.delete(),dispatchAt:admin.firestore.FieldValue.delete()});
    return current;
  });
  if (order) await dispatchDynamics(uid,ref.id,order.get('avatarId'),order.get('dynamicsId'),order.get('dynamicsSettings'),ticket);
}

// The same transaction is used after a lost client connection. A crashed function/worker
// retains its reservation for longer than either runtime's maximum execution duration.
export async function reconcileTraining(row: Order, now: number) {
  const provider = row.get('providerStatus');
  if (provider === 'ready') return finish(row.ref);
  if (provider === 'failed') return finish(row.ref, undefined, 'provider_failed');
  if (now - row.createTime!.toMillis() > trainingExpiryMs) return finish(row.ref, undefined, 'confirmation_expired');
  if (stalledDynamicsDispatch(row,now)) {
    await recoverDynamicsDispatch(row.ref,now);
    return status(await row.ref.get());
  }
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
  if (data.cancel === true) {
    if (service !== 'dynamics') throw new HttpsError('invalid-argument','Invalid cancellation.');
    return finish(ref, undefined, 'cancelled', {avatarId,dynamicsId});
  }
  const ticket = randomUUID();
  const providerCloneName = 'hauau_' + mediaKey(['voiceClone',ticket]).slice(0,32);
  let legacyClone: {allowLegacy:boolean; result:Promise<boolean>} | undefined;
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
      if (service === 'voiceClone' && previous.get('state') === 'ready' &&
          (!selectedSample(avatar,previous.get('sample')) || avatar.get('training.voice.elevenVoiceId') !== previous.get('voiceId'))) {
        return {superseded:true};
      }
      return {previous};
    }
    let path = '';
    let price: number;
    let previewPath: string | undefined;
    let recordingKey: string | undefined;
    let version:FirebaseFirestore.Timestamp|null=null;
    let assets: {imagePath: string; videoPath: string} | undefined;
    if (service === 'voiceClonePreview') {
      const {voiceId,text,stability,similarity} = data.parameters ?? {};
      if (typeof voiceId !== 'string' || !voiceId.trim() || ![avatar.get('training.voice.cloneVoiceId'),
        avatar.get('training.voice.elevenVoiceId')].includes(voiceId) || typeof text !== 'string' || !text.trim() ||
        ![stability,similarity].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1)) {
        throw new HttpsError('failed-precondition','Select a saved voice and enter preview text');
      }
      if (answerId) version=await answerVersion(tx,avatar,answerId,text.trim());
      const greeting=answerId ? null : avatar.get('greetingText')?.trim();
      if (!answerId && !audition && !greeting && data.parameters.defaultGreetingUsed===false)
        throw new HttpsError('failed-precondition','Greeting changed.');
      if ((!audition && (answerId ? !version : greeting && greeting!==text.trim())) || voiceId !== preparedVoice(avatar) ||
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
      if (ownClone.get('retiredVoices')?.includes(voiceId)) throw new HttpsError('permission-denied','Retired voice.');
      const current = ownClone.get('voiceId') === voiceId;
      const allowLegacy = !ownClone.get('voiceId') && !ownClone.get('used');
      if (!current && legacyClone?.allowLegacy !== allowLegacy) {
        legacyClone = {allowLegacy, result:isLegacyClone(voiceId,allowLegacy ? avatarId : undefined)};
      }
      if (current || await legacyClone!.result) {
        await requireVoicePremium(tx,uid);
      }
      price = preparedAudioPrice(text, answerId);
      previewPath = 'avatars/'+avatarId+'/voice_previews/'+mediaKey([uid,requestId])+'.mp3';
    } else if (service === 'voiceClone') {
      if (!selectedSample(avatar,sample)) {
        throw new HttpsError('failed-precondition', 'Select a saved voice sample.');
      }
      path = mediaPath(sample,avatarId,uid);
      await requireVoicePremium(tx,uid);
      if (data.voiceConsentVersion !== voiceConsentVersion) throw new HttpsError('failed-precondition','VOICE_CONSENT_REQUIRED');
      price = voiceCloneCredits;
    } else {
      price = dynamicsCredits;
      if (data.expectedHero != null && data.expectedHero !==
          mediaKey([avatar.get('avatarImageUrl'),avatar.get('training.heroVideoUrl')])) {
        throw new HttpsError('failed-precondition','Training source changed.');
      }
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
    const answerUpload=previewPath && !audition ? randomUUID() : undefined;
    tx.set(marker, {used, active:requestId}, {merge:true});
    tx.create(ref, {avatarId, service, dynamicsId:dynamicsId ?? null, state:'trainingRunning', createdAt:stamp(), credits, creditUnit:'cent',
      ...(assets && {dynamicsSource:mediaKey([avatar.get('avatarImageUrl'),avatar.get('training.heroVideoUrl'),
        avatar.get('dynamics')?.[dynamicsId]?.idleVideoUrl ?? avatar.get('dynamics')?.[dynamicsId]?.video_url ?? '']),
        dynamicsSettings:data.parameters ?? {}}),
      ...(service === 'voiceClone' && {providerCloneName, voiceSelection:voiceSelection(avatar,path),
        voiceConsent:{version:voiceConsentVersion,acceptedAt:stamp(),uid,samplePath:path}}),
      ticketHash:mediaKey([ticket]), ...(credits && {transactionId:debit.id}), ...(path && {sample}), ...(previewPath && {previewPath, recordingKey, answerId,
        renderKey:render!.renderKey, audition, approveDefault:!audition && !answerId && !avatar.get('greetingText')?.trim(),
        recordingText:data.parameters.text.trim(), recordingVoice:data.parameters.voiceId,
        ...(answerUpload && {answerUpload}), ...(version && {answerVersion:version})}), ...assets});
    return {path, previewPath, answerUpload, render, dialect:avatar.get('training.voice.dialect'),
      selection:service==='voiceClone' ? voiceSelection(avatar,path) : undefined,
      sampleInfo:sampleDigest(path) ? avatar.get('training.voice.sampleInfo.'+sampleDigest(path)) : undefined};
  });
  if (claim.superseded) return {status:'superseded',voiceId:null};
  if (claim.savedPath) return {status:'ready',previewPath:claim.savedPath};
  if (claim.previous) {
    const saved = claim.previous.get('dynamicsSettings');
    if (service === 'dynamics' && saved && data.parameters != null &&
        JSON.stringify(Object.entries(saved).sort()) !== JSON.stringify(Object.entries(data.parameters).sort())) {
      throw new HttpsError('already-exists','Different training settings.');
    }
    return reconcileTraining(claim.previous, Date.now());
  }
  if (service === 'dynamics') {
    // Reuse the same reservation and ticket. A lost acknowledgement must not cause another debit.
    const send=()=>dispatchDynamics(uid,requestId,avatarId,dynamicsId,data.parameters ?? {},ticket);
    const response=await send();
    if (!response?.ok) {
      const current=await ref.get();
      // Do not spend the retry on a live Modal lease. A later poll or the
      // scheduled reconciliation will take over an abandoned claim.
      if (current.get('state') !== 'trainingRunning' || current.get('dispatchClaim') || current.get('workerStarted') ||
          current.get('dispatchAccepted') || current.get('providerStatus') || current.get('dispatchRecoveredAt')) {
        return reconcileTraining(current,Date.now());
      }
      if (response && response.status >= 400 && response.status < 500 && response.status !== 408) {
        return finish(ref,undefined,'provider_rejected');
      }
      await send();
    }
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
      // Avoid uploading a delayed response for an erased owner. finish()
      // rechecks the marker transactionally if deletion starts during save.
      if ((await db.collection('accountErasures').doc(uid).get()).exists) {
        return finish(ref,undefined,'avatar_unavailable');
      }
      await admin.storage().bucket().file(claim.previewPath).save(bytes,{resumable:false,
        ...(claim.answerUpload && {preconditionOpts:{ifGenerationMatch:0}}),
        metadata:{contentType:'audio/mpeg',cacheControl:'private,max-age=300',metadata:{firebaseStorageDownloadTokens:randomUUID(),
          ...(claim.answerUpload && {answerUpload:claim.answerUpload})}}});
    } catch {return finish(ref,undefined,'preview_unconfirmed');}
    return finish(ref);
  }
  let voiceId: string;
  const headers = {'xi-api-key':process.env.ELEVENLABS_API_KEY!};
  let failure = 'sample_unavailable';
  try {
    const bytes = await recordingBytes(claim.path!,uid,avatarId,claim.sampleInfo);
    if (!bytes.length) return finish(ref, undefined, 'sample_unavailable');
    const [current,erasure]=await db.getAll(db.collection('avatars').doc(avatarId),db.collection('accountErasures').doc(uid));
    if (erasure.exists || current.get('userId')!==uid || current.get('deleting') ||
        !selectedSample(current,sample) || voiceSelection(current,claim.path!)!==claim.selection) {
      return finish(ref,undefined,'voice_settings_changed');
    }
    const filename = claim.path!.split('/').pop() || 'sample';
    const types: Record<string, string> = {m4a:'audio/mp4', mp3:'audio/mpeg', wav:'audio/wav',
      aac:'audio/aac', ogg:'audio/ogg', flac:'audio/flac', webm:'audio/webm'};
    const type = types[filename.split('.').pop()!.toLowerCase()] || 'application/octet-stream';
    const body = new FormData();
    body.set('name',providerCloneName);
    body.set('files',new Blob([new Uint8Array(bytes)], {type}), filename);
    // The clone endpoint accepts language labels. Tempo and similarity are synthesis settings.
    const language = typeof claim.dialect === 'string' && claim.dialect.match(/^([a-z]{2,3})(?:[-_][a-zA-Z]{2,4})?$/);
    if (language) body.set('labels', JSON.stringify({language: language[1]}));
    failure = 'provider_unconfirmed';
    const response = await fetch('https://api.elevenlabs.io/v1/voices/add', {
      method:'POST', headers, body, signal:AbortSignal.timeout(120_000), redirect:'error',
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
  return finish(ref,voiceId);
});
