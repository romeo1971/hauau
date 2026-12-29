import * as admin from 'firebase-admin';
import {liveVoiceChat} from './chatCapabilities';
import {chatMembership} from './circles';
import {validMediaId} from './mediaPricing';
import {providerWork} from './providerWork';
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';

const region = 'us-central1';
async function providerJson(url: string, init: RequestInit, timeoutMs: number, message: string) {
  try {
    const response = await fetch(url, {...init, signal: AbortSignal.timeout(timeoutMs)});
    if (response.ok) return await response.json();
    await response.body?.cancel();
  } catch {
    // Keep provider diagnostics, credentials and response data out of client errors.
  }
  throw new HttpsError('unavailable', message);
}

const visionFeatures = [
  'LABEL_DETECTION', 'OBJECT_LOCALIZATION', 'FACE_DETECTION', 'TEXT_DETECTION',
  'DOCUMENT_TEXT_DETECTION', 'SAFE_SEARCH_DETECTION', 'IMAGE_PROPERTIES', 'CROP_HINTS',
  'WEB_DETECTION', 'PRODUCT_SEARCH', 'LANDMARK_DETECTION', 'LOGO_DETECTION',
].map(type => ({ type, maxResults: ['SAFE_SEARCH_DETECTION', 'IMAGE_PROPERTIES', 'CROP_HINTS'].includes(type) ? 10 : 50 }));

export const annotateAvatarImage = onCall({ region, secrets: ['GOOGLE_CLOUD_VISION_API_KEY'] }, async request => {
  if (!request.auth || !request.auth.token.firebase?.sign_in_provider ||
      request.auth.token.firebase.sign_in_provider === 'anonymous') {
    throw new HttpsError('unauthenticated', 'Sign in to analyse images.');
  }
  const image = request.data?.image;
  if (typeof image !== 'string' || !image || image.length > 10_000_000 || image.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) throw new HttpsError('invalid-argument', 'Image required.');
  const body = JSON.stringify({ requests: [{ image: { content: image }, features: visionFeatures }] });
  if (body.length > 10_000_000) throw new HttpsError('invalid-argument', 'Image too large for analysis.');
  const timeout = 30_000;
  return providerWork(request.auth.uid, 'vision', Buffer.from(image, 'base64'), timeout, () =>
    providerJson('https://vision.googleapis.com/v1/images:annotate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': process.env.GOOGLE_CLOUD_VISION_API_KEY! },
    body,
  }, timeout, 'Image analysis unavailable.'));
});

export const listAvatarVoices = onCall({ region, secrets: ['ELEVENLABS_API_KEY'] }, async request => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to list voices.');
  const { voices } = await providerJson('https://api.elevenlabs.io/v1/voices', {
    headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY! },
  }, 15_000, 'Voice list unavailable.') as { voices: Record<string, unknown>[] };
  return { voices: voices.filter(voice => voice.category && voice.category !== 'cloned').map(({ voice_id, name, category, preview_url, labels }) =>
    ({ voice_id, name, category: category ?? null, preview_url: preview_url ?? null, labels: labels ?? {} })) };
});

export const transcribeAvatarAudio = onRequest({
  region, cors: true, invoker: 'public', secrets: ['OPENAI_API_KEY'], timeoutSeconds: 120,
}, async (req, res) => {
  if (req.method !== 'POST') { res.sendStatus(405); return; }
  if (!liveVoiceChat()) { res.sendStatus(404); return; }
  const match = /^Bearer (\S+)$/i.exec(req.get('authorization') || '');
  if (!match) { res.sendStatus(401); return; }
  const caller = await admin.auth().verifyIdToken(match[1],true).catch(() => null);
  if (!caller) { res.sendStatus(401); return; }
  if (!caller.firebase?.sign_in_provider || caller.firebase.sign_in_provider === 'anonymous') {
    res.sendStatus(403); return;
  }
  const type = (req.get('content-type') || '').split(';')[0];
  const formats: Record<string, string> = {
    'audio/wav': 'wav', 'audio/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a',
    'audio/ogg': 'ogg', 'audio/x-wav': 'wav',
  };
  if (!formats[type] || !req.rawBody.length) { res.sendStatus(400); return; }
  if (req.rawBody.length > 25_000_000) { res.sendStatus(413); return; }
  let context:unknown;
  try { context = JSON.parse(decodeURIComponent(req.get('x-hauau-chat') || '')); } catch {}
  if (!Array.isArray(context) || context.length !== 3 || !context.every(validMediaId)) {
    res.sendStatus(403); return;
  }
  const [avatarId, circleId, revision] = context;
  const timeout = 90_000;
  try {
    const result = await providerWork(caller.uid, 'transcription', req.rawBody, timeout, async () => {
      const form = new FormData();
      form.set('model', 'whisper-1');
      form.set('file', new Blob([new Uint8Array(req.rawBody)], { type }), 'recording.' + formats[type]);
      return await providerJson('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST', headers: { Authorization: 'Bearer ' + process.env.OPENAI_API_KEY }, body: form,
      }, timeout, 'Transcription unavailable.') as { text: string };
    }, async tx => {
      const avatar = await tx.get(admin.firestore().collection('avatars').doc(avatarId));
      const {member} = await chatMembership(tx, avatar, caller.uid, circleId, revision);
      if (member.get('answers') >= 5) throw new HttpsError('permission-denied', 'Circle complete.');
    });
    res.json({ text: result.text });
  } catch (error) {
    if (error instanceof HttpsError && error.code === 'resource-exhausted') res.sendStatus(429);
    else if (error instanceof HttpsError && ['permission-denied','failed-precondition'].includes(error.code)) res.sendStatus(403);
    else res.status(502).json({ error: 'Transcription unavailable.' });
  }
});
