import * as admin from 'firebase-admin';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { generationRef, liveAvatarCost, ownedAvatar } from './serviceCredits';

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

export const createPaidLiveAvatar = onCall(options, async ({ auth, data }) => {
  if (!auth) throw new HttpsError('unauthenticated', 'Sign in to create an avatar.');
  const db = admin.firestore();
  const payment = generationRef(auth.uid, data?.requestId);
  const claim = await db.runTransaction(async tx => {
    const avatar = await ownedAvatar(tx, auth.uid, data?.avatarId);
    const receipt = await tx.get(payment);
    if (!receipt.exists || receipt.get('avatarId') !== avatar.id || receipt.get('credits') !== liveAvatarCost) {
      throw new HttpsError('failed-precondition', 'Payment required.');
    }
    if (receipt.get('agentId')) return { agentId: receipt.get('agentId') as string };
    if (receipt.get('state') !== 'paid') throw new HttpsError('aborted', 'Generation is already pending.');
    const image = avatarAsset(data.imageUrl, avatar.id, auth.uid);
    const audio = avatarAsset(data.audioUrl, avatar.id, auth.uid);
    tx.update(payment, { state: 'submitting' });
    const name = [avatar.get('firstName'), avatar.get('lastName')].filter(Boolean).join(' ');
    return { input: { image, audio, prompt: 'Du bist ' + name + '. Antworte in einem freundlichen und hilfsbereiten Ton.' } };
  });
  if (claim.agentId) return { agentId: claim.agentId };
  // After a lost response the provider may already have accepted a paid job.
  // Keep the reservation pending until its outcome is known.
  const response = await fetch(provider + '/generate', {
    method: 'POST', headers: { ...secretHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(claim.input),
  });
  if (!response.ok) {
    if ([400, 401, 403, 422, 429].includes(response.status)) await payment.update({ state: 'paid' });
    throw new HttpsError('unavailable', 'Avatar generation unavailable.');
  }
  const { agent_id: agentId } = await response.json() as { agent_id?: string };
  if (!agentId) throw new HttpsError('unavailable', 'Provider confirmation missing.');
  await payment.update({ state: 'submitted', agentId });
  return { agentId };
});

export const getPaidLiveAvatarStatus = onCall(options, async ({ auth, data }) => {
  if (!auth) throw new HttpsError('unauthenticated', 'Sign in to check the avatar.');
  const payment = generationRef(auth.uid, data?.requestId);
  const agentId = await admin.firestore().runTransaction(async tx => {
    const avatar = await ownedAvatar(tx, auth.uid, data?.avatarId);
    const receipt = await tx.get(payment);
    if (receipt.get('avatarId') !== avatar.id || typeof receipt.get('agentId') !== 'string') {
      throw new HttpsError('not-found', 'Generation not found.');
    }
    return receipt.get('agentId') as string;
  });
  const response = await fetch(provider + '/status/' + encodeURIComponent(agentId), { headers: secretHeader() });
  if (!response.ok) throw new HttpsError('unavailable', 'Avatar status unavailable.');
  const result = await response.json() as { data: {status?: string} };
  return { status: result.data?.status ?? 'pending' };
});
