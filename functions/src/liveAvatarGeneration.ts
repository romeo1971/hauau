import { liveVoiceChat } from './chatCapabilities';
import * as admin from 'firebase-admin';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { generationRef, liveAvatarCost, livePlaybackModel, ownedAvatar, refundLiveAvatar } from './serviceCredits';
import { reconcileTraining, stalledDynamicsDispatch } from './avatarTraining';

const options = { region: 'us-central1', secrets: ['BITHUMAN_API_SECRET'], timeoutSeconds: 120 };
const provider = 'https://public.api.bithuman.ai/v1/agent';
const secretHeader = () => ({ 'api-secret': process.env.BITHUMAN_API_SECRET! });

function avatarAsset(value: unknown, avatarId: string, uid: string) {
  if (typeof value === 'string') {
    const url = URL.canParse(value) ? new URL(value) : null;
    const bucket = admin.storage().bucket().name;
    if (url?.protocol === 'https:') {
      const prefix = url.host === 'firebasestorage.googleapis.com' ? '/v0/b/' + bucket + '/o/' :
        url.host === 'storage.googleapis.com' ? '/' + bucket + '/' :
        url.host === bucket + '.storage.googleapis.com' ? '/' : null;
      if (prefix && url.pathname.startsWith(prefix)) {
        const path = decodeURIComponent(url.pathname.slice(prefix.length));
        if (path.startsWith('avatars/' + avatarId + '/') || path.startsWith('users/' + uid + '/')) return value;
      }
    }
  }
  throw new HttpsError('invalid-argument', 'Select media belonging to this avatar.');
}

type Generation = { status: string; agentId?: string };
const stamp = () => admin.firestore.FieldValue.serverTimestamp();

function recorded(receipt: FirebaseFirestore.DocumentSnapshot): Generation {
  const agentId = receipt.get('agentId');
  const status = receipt.get('state');
  return {status, ...(status !== 'refunded' && typeof agentId === 'string' && {agentId})};
}

// Re-read both records after a provider call, inside the transaction that
// accepts its result. The avatar may still exist after erasure starts.
async function settlementAvatar(tx: FirebaseFirestore.Transaction, receipt: FirebaseFirestore.DocumentSnapshot) {
  const db = receipt.ref.firestore, uid = receipt.ref.parent.parent!.id;
  const [avatar, erasure] = await tx.getAll(db.collection('avatars').doc(receipt.get('avatarId')),
    db.collection('accountErasures').doc(uid));
  return !erasure.exists && avatar.get('userId') === uid && !avatar.get('deleting') ? avatar : null;
}

function expired(receipt: FirebaseFirestore.DocumentSnapshot, now: number) {
  const state = receipt.get('state');
  if (state === 'submitted') {
    // Give accepted jobs the full 30-minute recovery window, beyond the five-minute interactive poll.
    const accepted = receipt.get('submittedAt') ?? receipt.updateTime!;
    return now - accepted.toMillis() >= 30 * 60_000;
  }
  if (state !== 'paid' && state !== 'submitting') return false;
  // updateTime also covers older 'submitting' receipts without a claim timestamp.
  const touched = receipt.get('submittingAt') ?? receipt.updateTime;
  return touched && now - touched.toMillis() >= (state === 'paid' ? 30 : 5) * 60_000;
}

function publishAvatar(tx: FirebaseFirestore.Transaction, avatar: FirebaseFirestore.DocumentSnapshot, receipt: FirebaseFirestore.DocumentSnapshot) {
  const version = receipt.get('createdAt') ?? receipt.createTime!;
  const current = avatar.get('liveAvatar');
  const previous = current?.requestedAt ?? current?.createdAt;
  if (!previous?.toMillis || previous.toMillis() <= version.toMillis()) {
    const model = livePlaybackModel(undefined,[receipt.get('model')]);
    if (!model) return false;
    tx.update(avatar.ref, {liveAvatar:{agentId:receipt.get('agentId'), model, createdAt:stamp(), requestedAt:version}});
    return true;
  }
  return false;
}

async function settleExpired(receipt: FirebaseFirestore.DocumentSnapshot, tx: FirebaseFirestore.Transaction,
    now: number, avatar: FirebaseFirestore.DocumentSnapshot) {
  if (expired(receipt, now)) return refundLiveAvatar(tx, receipt, 'handoff_expired');
  // Older clients published the model after a separate status write. Recover an interrupted handoff on replay.
  if (receipt.get('state') === 'ready' && receipt.get('agentId')) {
    if (receipt.get('avatarPublished') === undefined) {
      const applied = publishAvatar(tx, avatar, receipt);
      tx.update(receipt.ref, {avatarPublished:applied});
      if (applied) return recorded(receipt);
    }
    if (avatar.get('liveAvatar')?.agentId !== receipt.get('agentId')) {
      return {status:'superseded'};
    }
  }
  return recorded(receipt);
}

export const createPaidLiveAvatar = onCall(options, async ({ auth, data }) => {
  if (!liveVoiceChat()) throw new HttpsError('unavailable', 'Live voice unavailable.');
  if (!auth) throw new HttpsError('unauthenticated', 'Sign in to create an avatar.');
  const db = admin.firestore();
  const payment = generationRef(auth.uid, data?.requestId);
  const claim = await db.runTransaction(async tx => {
    const avatar = await ownedAvatar(tx, auth.uid, data?.avatarId);
    const receipt = await tx.get(payment);
    if (!receipt.exists || receipt.get('avatarId') !== avatar.id || (receipt.get('creditUnit')==='cent'?receipt.get('credits'):receipt.get('credits')*10) !== liveAvatarCost) {
      throw new HttpsError('failed-precondition', 'Payment required.');
    }
    if (expired(receipt, Date.now()) || receipt.get('state') !== 'paid') {
      return {existing:await settleExpired(receipt, tx, Date.now(), avatar)};
    }
    if (!livePlaybackModel(undefined,[receipt.get('model')])) {
      return {existing:await refundLiveAvatar(tx,receipt,'unsupported_model')};
    }
    const image = avatarAsset(data.imageUrl, avatar.id, auth.uid);
    const audio = avatarAsset(data.audioUrl, avatar.id, auth.uid);
    tx.update(payment, {state:'submitting', submittingAt:stamp()});
    const name = [avatar.get('firstName'), avatar.get('lastName')].filter(Boolean).join(' ');
    return {input:{image, audio, prompt:'Du bist ' + name + '. Antworte in einem freundlichen und hilfsbereiten Ton.'}};
  });
  if (claim.existing) return claim.existing;

  // Only the transaction that claimed the payment sends the POST. Replays either
  // see the saved provider ID, wait for this claim, or observe the credit refund.
  let agentId: string | undefined;
  try {
    const response = await fetch(provider + '/generate', {
      method:'POST', headers:{...secretHeader(), 'Content-Type':'application/json'},
      body:JSON.stringify(claim.input), signal:AbortSignal.timeout(90_000),
    });
    if (response.ok) {
      const result = await response.json() as {agent_id?: unknown};
      if (typeof result.agent_id === 'string' && result.agent_id.trim()) agentId = result.agent_id;
    }
  } catch {
    // A lost response and an accepted job without an ID are indistinguishable.
  }
  return db.runTransaction(async tx => {
    const receipt = await tx.get(payment);
    if (receipt.get('state') !== 'submitting') return recorded(receipt);
    if (!agentId) return refundLiveAvatar(tx, receipt, 'missing_provider_confirmation');
    if (!await settlementAvatar(tx, receipt)) return refundLiveAvatar(tx, receipt, 'avatar_unavailable');
    tx.update(payment, {state:'submitted', agentId, submittedAt:stamp()});
    return {status:'submitted', agentId};
  });
});

export const getPaidLiveAvatarStatus = onCall(options, async ({ auth, data }) => {
  if (!auth) throw new HttpsError('unauthenticated', 'Sign in to check the avatar.');
  const db = admin.firestore();
  const payment = generationRef(auth.uid, data?.requestId);
  const saved = await db.runTransaction(async tx => {
    const avatar = await ownedAvatar(tx, auth.uid, data?.avatarId, 'status');
    const receipt = await tx.get(payment);
    if (!receipt.exists || receipt.get('avatarId') !== avatar.id) throw new HttpsError('not-found', 'Generation not found.');
    return settleExpired(receipt, tx, Date.now(), avatar);
  }) as Generation;
  if (saved.status !== 'submitted' || !saved.agentId) return saved;
  return finishSubmittedAvatar(payment, saved.agentId);
});

async function finishSubmittedAvatar(payment: FirebaseFirestore.DocumentReference, agentId: string) {
  const db = payment.firestore;
  const response = await fetch(provider + '/status/' + encodeURIComponent(agentId), {
    headers:secretHeader(), signal:AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new HttpsError('unavailable', 'Avatar status unavailable.');
  const result = await response.json() as {data?: {status?: string}};
  const status = result.data?.status ?? 'pending';
  if (status !== 'ready' && status !== 'failed') return {status, agentId};
  return db.runTransaction(async tx => {
    const receipt = await tx.get(payment);
    if (receipt.get('state') === 'ready') {
      // Another poll may have finished during the provider request.
      const avatar = await ownedAvatar(tx, payment.parent.parent!.id, receipt.get('avatarId'), 'status');
      return settleExpired(receipt, tx, Date.now(), avatar);
    }
    if (receipt.get('state') !== 'submitted' || receipt.get('agentId') !== agentId) return recorded(receipt);
    if (expired(receipt, Date.now())) return refundLiveAvatar(tx, receipt, 'confirmation_expired');
    if (status === 'failed') return refundLiveAvatar(tx, receipt, 'provider_failed');
    if (!livePlaybackModel(undefined,[receipt.get('model')])) return refundLiveAvatar(tx,receipt,'unsupported_model');
    const avatar = await settlementAvatar(tx, receipt);
    if (!avatar) return refundLiveAvatar(tx, receipt, 'avatar_unavailable');
    const applied = publishAvatar(tx, avatar, receipt);
    tx.update(payment, {state:'ready', avatarPublished:applied, readyAt:stamp()});
    return applied ? {status, agentId} : {status:'superseded'};
  });
}

// Settle expired orders independently of slow BitHuman status calls. Each pass
// resumes after the last completed group if it approaches the 300 s deadline.
export async function reconcileLiveAvatarPayments(now: number, clock = Date.now) {
  const db = admin.firestore();
  const started = clock();
  const stalled: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  let failure: unknown;
  for (const phase of ['settle','poll'] as const) {
    const deadline = started + (phase === 'settle' ? 210_000 : 250_000);
    const checkpoint = db.collection('paymentReconciliation').doc(phase);
    const saved = await checkpoint.get();
    const initial = saved.get('after') as string | undefined;
    let after = initial;
    const states = phase === 'poll' ? ['submitted'] : ['paid','submitting','submitted','trainingRunning'];
    const query = db.collectionGroup('requests').where('state', 'in', states)
      .orderBy(admin.firestore.FieldPath.documentId()).limit(100);
    const processCandidate = async (candidate: FirebaseFirestore.QueryDocumentSnapshot) => {
      const parts = candidate.ref.path.split('/');
      if (parts.length !== 4) return;
      try {
        const checkAt = now + (clock() - started);
        if (parts[0] === 'avatarTrainingPayments') {
          if (phase === 'settle' && stalledDynamicsDispatch(candidate,checkAt)) stalled.push(candidate);
          else if (candidate.get('state') === 'trainingRunning') await reconcileTraining(candidate, checkAt);
          return;
        }
        if (parts[0] !== 'liveAvatarPayments') return;
        const erasure = db.collection('accountErasures').doc(parts[1]);
        if (!expired(candidate, checkAt) && !(await erasure.get()).exists) {
          if (phase === 'poll' && candidate.get('agentId')) {
            await finishSubmittedAvatar(candidate.ref, candidate.get('agentId'));
          }
          return;
        }
        await db.runTransaction(async tx => {
          const current = await tx.get(candidate.ref);
          if (!['paid','submitting','submitted'].includes(current.get('state'))) return;
          if (expired(current, checkAt)) await refundLiveAvatar(tx, current, 'handoff_expired');
          else if ((await tx.get(erasure)).exists) await refundLiveAvatar(tx, current, 'avatar_unavailable');
        });
      } catch (error) {
        // A corrupt historical payment must not prevent other users' refunds.
        failure = error;
      }
    };
    // Keep external retries out of the refund pass without scanning all
    // training orders a second time.
    if (phase === 'poll') {
      for (let i=0; i<stalled.length && clock()<deadline; i+=8) {
        await Promise.all(stalled.slice(i,i+8).map(processCandidate));
      }
    }
    while (clock() < deadline) {
      const page = await (after ? query.startAfter(db.doc(after)) : query).get();
      let done = 0;
      while (done < page.size && clock() < deadline) {
        const batch = page.docs.slice(done, done + 8);
        await Promise.all(batch.map(processCandidate));
        done += batch.length;
        after = batch[batch.length - 1].ref.path;
      }
      if (done !== page.size) break;
      if (page.size < 100) {
        after = undefined;
        break;
      }
    }
    if (after !== initial) {
      await db.runTransaction(async tx => {
        const current = await tx.get(checkpoint);
        // A late invocation must not replace a more recent checkpoint.
        if (current.exists === saved.exists && (!saved.exists || current.updateTime!.isEqual(saved.updateTime!))) {
          if (after) tx.set(checkpoint, {after});
          else tx.delete(checkpoint);
        }
      });
    }
  }
  if (failure) throw failure;
}

export const releaseStalledLiveAvatarPayments = onSchedule({
  schedule:'every 5 minutes', region:'us-central1', timeoutSeconds:300, secrets:['BITHUMAN_API_SECRET'],
}, async () => { await reconcileLiveAvatarPayments(Date.now()); });
