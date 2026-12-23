import * as admin from 'firebase-admin';
import type { Bucket } from '@google-cloud/storage';
import * as functions from 'firebase-functions/v1';
import cors from 'cors';
import ffmpegPath from 'ffmpeg-static';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { storageObjectPath } from './mediaDeletion';

const run = promisify(execFile);
const allowCors = cors({ origin: true, maxAge: 600 });

// Generated and selected frames both get a unique immutable object. Publish
// its URL only after the caller has rechecked the source in a transaction.
export async function uploadVideoPoster(bucket: Bucket, output: string, destination: string) {
  const downloadToken = randomUUID();
  const [file] = await bucket.upload(output, {
    destination,
    preconditionOpts: { ifGenerationMatch: 0 },
    metadata: {
      contentType: 'image/jpeg',
      cacheControl: 'private,max-age=31536000,immutable',
      metadata: { firebaseStorageDownloadTokens: downloadToken },
    },
  });
  const storageOrigin = process.env.FIREBASE_STORAGE_EMULATOR_HOST
    ? 'http://' + process.env.FIREBASE_STORAGE_EMULATOR_HOST : 'https://firebasestorage.googleapis.com';
  const download = new URL('/v0/b/' + bucket.name + '/o/' + encodeURIComponent(file.name), storageOrigin);
  download.searchParams.set('alt', 'media');
  download.searchParams.set('token', downloadToken);
  return { file, thumbUrl: download.toString() };
}

class PosterError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function validId(id: unknown): id is string {
  return typeof id === 'string' && !!id && id !== '.' && id !== '..' && !id.includes('/');
}

function videoPath(raw: string, bucket: string, avatarId: string, uid: string): string {
  const url = new URL(raw);
  let object = '';
  if (url.protocol === 'gs:' && url.host === bucket) {
    object = decodeURIComponent(url.pathname.slice(1));
  } else if (url.protocol === 'http:' && url.host === process.env.FIREBASE_STORAGE_EMULATOR_HOST &&
             ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    // The local Storage SDK returns a loopback download URL after a trim.
    object = storageObjectPath(raw, bucket) ?? '';
  } else if (url.protocol === 'https:') {
    const prefix = url.host === 'firebasestorage.googleapis.com' ? '/v0/b/' + bucket + '/o/' :
      url.host === 'storage.googleapis.com' ? '/' + bucket + '/' :
      url.host === bucket + '.storage.googleapis.com' ? '/' : null;
    if (prefix && url.pathname.startsWith(prefix)) object = decodeURIComponent(url.pathname.slice(prefix.length));
  }
  if (!object.startsWith('avatars/' + avatarId + '/videos/') &&
      !object.startsWith('users/' + uid + '/uploads/videos/')) {
    throw new PosterError(422, 'Videoquelle ist nicht verfügbar.');
  }
  return object;
}

async function currentVideo(tx: FirebaseFirestore.Transaction, avatarId: string, mediaId: string, uid: string, fromGallery: boolean) {
  const db = admin.firestore();
  const avatar = db.collection('avatars').doc(avatarId);
  const owner = await tx.get(avatar);
  const binding = owner.exists ? owner :
      await tx.get(db.collection('users').doc(uid).collection('avatars').doc(avatarId));
  if (binding.get('userId') !== uid || (!owner.exists && binding.get('id') !== avatarId)) {
    throw new PosterError(403, 'Kein Zugriff auf diesen Avatar.');
  }
  const video = await tx.get(avatar.collection('videos').doc(mediaId));
  if (!video.exists) throw new PosterError(404, 'Video nicht gefunden.');
  if (fromGallery) {
    const source = video.get('url');
    const bucket = admin.storage().bucket().name;
    const path = storageObjectPath(source, bucket);
    const videos = binding.get('videoUrls');
    const urls = [binding.get('training.heroVideoUrl'), ...(Array.isArray(videos) ? videos : [])];
    if (urls.some(url => typeof url === 'string' && (url === source || (path && storageObjectPath(url, bucket) === path)))) {
      throw new PosterError(409, 'Profilvideo im Profil bearbeiten.');
    }
  }
  return video;
}

export async function extractFrame(input: string, output: string, seconds: number, localOnly=false) {
  if (!ffmpegPath) throw new Error('FFmpeg unavailable');
  const common = ['-nostdin', '-hide_banner', '-loglevel', 'error',...(localOnly?['-protocol_whitelist','file,pipe',
    '-format_whitelist','mov,matroska,webm,avi,mpeg,mpegts,asf,flv']:[]), '-y'];
  await run(ffmpegPath, [...common, '-ss', String(seconds), '-i', input, '-an', '-frames:v', '1', output]);
  if (!(await fs.stat(output).catch(() => null))?.size) {
    // The slider may point beyond the last encoded frame, exactly at the file duration.
    await run(ffmpegPath, [...common, '-sseof', '-1', '-i', input, '-an', '-update', '1', output]);
  }
  if (!(await fs.stat(output).catch(() => null))?.size) throw new PosterError(422, 'Videobild nicht lesbar.');
}

export const extractVideoFrameAtPosition = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 180, memory: '2GB' })
  .https.onRequest((req, res) => allowCors(req, res, async () => {
    let work: string | undefined;
    let step = 'authorize';
    try {
      if (req.method !== 'POST') throw new PosterError(405, 'POST erforderlich.');
      const token = /^Bearer (\S+)$/.exec(req.get('Authorization') ?? '')?.[1];
      if (!token) throw new PosterError(401, 'Anmeldung erforderlich.');
      const user = await admin.auth().verifyIdToken(token,true).catch(() => {
        throw new PosterError(401, 'Anmeldung abgelaufen.');
      });
      const { avatarId, mediaId, videoUrl, timeInSeconds } = req.body ?? {};
      const fromGallery = req.body?.fromGallery === true;
      if (!validId(avatarId) || !validId(mediaId) || !Number.isFinite(timeInSeconds) || timeInSeconds < 0) {
        throw new PosterError(400, 'Ungültige Frame-Auswahl.');
      }
      const db = admin.firestore();
      const video = await db.runTransaction(tx => currentVideo(tx, avatarId, mediaId, user.uid, fromGallery));
      const source = video.get('url');
      if (typeof source !== 'string' || (videoUrl && videoUrl !== source)) {
        throw new PosterError(409, 'Video wurde inzwischen geändert.');
      }
      const bucket = admin.storage().bucket();
      // The upload trigger may publish its default while the user is choosing
      // a frame. Only this one transition can be superseded by the selection.
      const prior = 'previousPoster' in req.body ? req.body.previousPoster : video.get('thumbUrl');
      const matchesSelection = (value: unknown) => {
        if ((value ?? null) === (prior ?? null)) return true;
        if (fromGallery || (prior && prior !== source) || typeof value !== 'string') return false;
        const path = storageObjectPath(value, bucket.name);
        const prefix = `avatars/${avatarId}/videos/thumbs/${mediaId}_`;
        return !!path && path.startsWith(prefix) &&
          /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.jpg$/.test(path.slice(prefix.length));
      };
      if (!matchesSelection(video.get('thumbUrl'))) {
        throw new PosterError(409, 'Video oder Vorschau wurde inzwischen geändert.');
      }
      const object = videoPath(source, bucket.name, avatarId, user.uid);
      work = await fs.mkdtemp(join(tmpdir(), 'hauau-frame-'));
      const input = join(work, 'source');
      const output = join(work, 'frame.jpg');
      step = 'download-video';
      await bucket.file(object).download({ destination: input });
      step = 'extract-frame';
      await extractFrame(input, output, timeInSeconds);
      const destination = `avatars/${avatarId}/videos/thumbs/${mediaId}_custom_${randomUUID()}.jpg`;
      step = 'upload-frame';
      const {file, thumbUrl} = await uploadVideoPoster(bucket, output, destination);
      step = 'publish-frame';
      await db.runTransaction(async tx => {
        const latest = await currentVideo(tx, avatarId, mediaId, user.uid, fromGallery);
        if (!video.createTime?.isEqual(latest.createTime!) || latest.get('url') !== source ||
            !matchesSelection(latest.get('thumbUrl'))) {
          throw new PosterError(409, 'Video oder Vorschau wurde inzwischen geändert.');
        }
        // Persist the slider with the exact source/poster pair. The browser
        // may reload before it receives the successful HTTP response.
        tx.update(latest.ref, {
          thumbUrl,
          ...(!fromGallery && {
            posterPositionMs: Math.round(timeInSeconds * 1000),
            posterRevision: createHash('sha256').update(JSON.stringify([source, thumbUrl])).digest('hex'),
          }),
        });
      }).catch(async error => {
        if (error instanceof PosterError) await file.delete({ ignoreNotFound: true }).catch(() => {});
        throw error;
      });
      res.json({ success: true, thumbUrl });
    } catch (error) {
      const status = error instanceof PosterError ? error.status : 500;
      if (status === 500) functions.logger.error('Video poster could not be saved', {
        step, code: (error as NodeJS.ErrnoException)?.code ?? 'internal',
      });
      res.status(status).json({ error: error instanceof PosterError ? error.message : 'Vorschaubild konnte nicht gespeichert werden.' });
    } finally {
      if (work) await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    }
  }));

