import * as admin from 'firebase-admin';
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';

const region = 'us-central1';
const visionFeatures = [
  'LABEL_DETECTION', 'OBJECT_LOCALIZATION', 'FACE_DETECTION', 'TEXT_DETECTION',
  'DOCUMENT_TEXT_DETECTION', 'SAFE_SEARCH_DETECTION', 'IMAGE_PROPERTIES', 'CROP_HINTS',
  'WEB_DETECTION', 'PRODUCT_SEARCH', 'LANDMARK_DETECTION', 'LOGO_DETECTION',
].map(type => ({ type, maxResults: ['SAFE_SEARCH_DETECTION', 'IMAGE_PROPERTIES', 'CROP_HINTS'].includes(type) ? 10 : 50 }));

export const annotateAvatarImage = onCall({ region, secrets: ['GOOGLE_CLOUD_VISION_API_KEY'] }, async request => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to analyse images.');
  const image = request.data?.image;
  if (typeof image !== 'string' || !image) throw new HttpsError('invalid-argument', 'Image required.');
  const response = await fetch('https://vision.googleapis.com/v1/images:annotate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': process.env.GOOGLE_CLOUD_VISION_API_KEY! },
    body: JSON.stringify({ requests: [{ image: { content: image }, features: visionFeatures }] }),
  });
  if (!response.ok) throw new HttpsError('unavailable', 'Image analysis unavailable.');
  return response.json();
});

export const listAvatarVoices = onCall({ region, secrets: ['ELEVENLABS_API_KEY'] }, async request => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to list voices.');
  const response = await fetch('https://api.elevenlabs.io/v1/voices', {
    headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY! },
  });
  if (!response.ok) throw new HttpsError('unavailable', 'Voice list unavailable.');
  const { voices } = await response.json() as { voices: Record<string, unknown>[] };
  return { voices: voices.filter(voice => voice.category && voice.category !== 'cloned').map(({ voice_id, name, category, preview_url, labels }) =>
    ({ voice_id, name, category: category ?? null, preview_url: preview_url ?? null, labels: labels ?? {} })) };
});

export const transcribeAvatarAudio = onRequest({
  region, cors: true, invoker: 'public', secrets: ['OPENAI_API_KEY'], timeoutSeconds: 120,
}, async (req, res) => {
  if (req.method !== 'POST') { res.sendStatus(405); return; }
  const match = /^Bearer (\S+)$/.exec(req.get('authorization') || '');
  if (!match) { res.sendStatus(401); return; }
  try { await admin.auth().verifyIdToken(match[1]); }
  catch { res.sendStatus(401); return; }
  const type = (req.get('content-type') || '').split(';')[0];
  const formats: Record<string, string> = {
    'audio/wav': 'wav', 'audio/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a',
    'audio/ogg': 'ogg', 'audio/x-wav': 'wav',
  };
  if (!formats[type] || !req.rawBody.length) { res.sendStatus(400); return; }
  const form = new FormData();
  form.set('model', 'whisper-1');
  form.set('file', new Blob([new Uint8Array(req.rawBody)], { type }), 'recording.' + formats[type]);
  const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST', headers: { Authorization: 'Bearer ' + process.env.OPENAI_API_KEY }, body: form,
  });
  if (!response.ok) { res.status(502).json({ error: 'Transcription unavailable.' }); return; }
  const result = await response.json() as { text: string };
  res.json({ text: result.text });
});
