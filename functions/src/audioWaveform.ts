import * as admin from 'firebase-admin';
import { DocumentSnapshot } from 'firebase-admin/firestore';
import { getDownloadURL } from 'firebase-admin/storage';
import { createHash, randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import ffmpeg from 'fluent-ffmpeg';
import ffmpegPath from 'ffmpeg-static';
import { storageObjectPath } from './mediaDeletion';

function canUpdate(original: DocumentSnapshot, current: DocumentSnapshot) {
  return current.exists && original.createTime?.isEqual(current.createTime!) &&
    current.get('url') === original.get('url') &&
    (!current.get('thumbUrl') || current.get('thumbUrl') === original.get('url'));
}

export async function applyAudioThumbnail(original: DocumentSnapshot, url: string, ratio: number) {
  return original.ref.firestore.runTransaction(async tx => {
    const current = await tx.get(original.ref);
    if (!canUpdate(original, current)) return current.exists && current.get('thumbUrl') === url;
    tx.update(original.ref, { thumbUrl: url, aspectRatio: ratio });
    return true;
  });
}

/// Generate only from the uploaded object belonging to this avatar or its owner.
/// Keep the historic canonical waveform name and never replace an existing object.
export async function createAudioWaveform(original: DocumentSnapshot) {
  const avatar = original.ref.parent.parent!;
  const source = original.get('url');
  if (typeof source !== 'string' || !source || !canUpdate(original, await original.ref.get())) return false;
  const bucket = admin.storage().bucket();
  const object = storageObjectPath(source, bucket.name);
  const ownFile = object && (object.startsWith(`avatars/${avatar.id}/`) ||
    object.startsWith(`users/${(await avatar.get()).get('userId')}/uploads/`));
  // Older media can still use a signed URL from the previous Storage bucket.
  // Fetch those as a public reader; admin access stays scoped to the owner.
  const publicUrl = URL.canParse(source) ? new URL(source) : null;
  const publicStorage = publicUrl?.protocol === 'https:' &&
    (publicUrl.hostname === 'firebasestorage.googleapis.com' ||
     publicUrl.hostname === 'storage.googleapis.com' || publicUrl.hostname.endsWith('.storage.googleapis.com'));
  if (!ownFile && !publicStorage) return false;
  const key = createHash('sha256').update(JSON.stringify([original.ref.path,
    original.createTime!.seconds, original.createTime!.nanoseconds, object || source])).digest('hex');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-wave-'));
  try {
    const input = path.join(directory, 'source');
    const output = path.join(directory, 'wave.png');
    if (ownFile) {
      await bucket.file(object!).download({destination: input});
    } else {
      const response = await fetch(source, {redirect: 'error'});
      if (!response.ok) throw new Error('Historical audio source unavailable');
      await fs.writeFile(input, Buffer.from(await response.arrayBuffer()));
    }
    if (ffmpegPath) ffmpeg.setFfmpegPath(ffmpegPath);
    await new Promise<void>((resolve, reject) => {
      ffmpeg(input).inputOptions(['-protocol_whitelist file,pipe'])
        .complexFilter(['showwavespic=s=800x180:colors=0xFFFFFF']).frames(1)
        .on('end', () => resolve()).on('error', reject).save(output);
    });
    const prefix = `avatars/${avatar.id}/audio/thumbs/${original.id}`;
    for (const name of [`${prefix}.png`, `${prefix}_${key}.png`]) {
      const file = bucket.file(name);
      let created = false;
      try {
        await bucket.upload(output, {destination: file, preconditionOpts: {ifGenerationMatch: 0},
          metadata: {contentType: 'image/png', cacheControl: 'public,max-age=31536000,immutable',
            metadata: {audioSource: key, firebaseStorageDownloadTokens: randomUUID()}}});
        created = true;
      } catch (error) {
        if (Number((error as {code?: number}).code) !== 412) throw error;
      }
      const [meta] = await file.getMetadata();
      if (meta.metadata?.audioSource !== key) continue;
      const url = await getDownloadURL(file);
      const applied = await applyAudioThumbnail(original, url, 800 / 180);
      if (!applied && created && meta.generation) {
        await bucket.file(name, {generation: meta.generation}).delete({ignoreNotFound: true});
      }
      return applied;
    }
    return false;
  } finally {
    await fs.rm(directory, {recursive: true, force: true});
  }
}
