import * as admin from 'firebase-admin';
import {FieldPath} from 'firebase-admin/firestore';
import {onDocumentWritten} from 'firebase-functions/v2/firestore';
import {onObjectFinalized} from 'firebase-functions/v2/storage';
import {onSchedule} from 'firebase-functions/v2/scheduler';
import {identityUrl, mediaKey, readMediaOffer, validMediaId} from './mediaPricing';
import {sourcePath} from './mediaMoment';
import {sourceVersion} from './campaignSeats';
import {preparedOfferPreview, UnsupportedPreviewSource} from './mediaOfferPreview';

const region = 'us-central1';
const videoDocument = 'avatars/{avatarId}/videos/{documentId}';
const sources = () => admin.firestore().collection('videoPreviewSources');
const byName = FieldPath.documentId();

// The private row is both the render request and the reverse lookup for a
// replacement at the same Storage path. It contains no playable URL.
async function registerVideo(video: FirebaseFirestore.DocumentReference) {
  const avatar = video.parent.parent!;
  const key = mediaKey([avatar.id, 'video', video.id]);
  const work = sources().doc(key);
  await video.firestore.runTransaction(async tx => {
    const [media, owner, previous] = await tx.getAll(video, avatar, work);
    const sellerId = owner.get('userId');
    const url = media.get('url');
    const mediaId = media.get('id') || video.id;
    const path = validMediaId(sellerId) && validMediaId(mediaId) && typeof url === 'string' &&
      !owner.get('deleting') && sourcePath({avatarId: avatar.id, sellerId}, url);
    if (!path || !media.createTime) {
      if (previous.exists) tx.delete(work);
      return;
    }
    const version = sourceVersion({key, sellerId, mediaUrl: identityUrl(media.data()!), sourceCreatedAt: media.createTime});
    if (previous.get('format') === 2 && previous.get('version') === version && previous.get('mediaId') === mediaId) return;
    const sourceKey = mediaKey([path]);
    const generation = previous.get('sourceKey') === sourceKey ? previous.get('generation') : undefined;
    tx.set(work, {avatarId: avatar.id, documentId: video.id, mediaId, version, format:2, sourceKey,
      ...(generation && {generation})});
  });
}

export const queueVideoPreview = onDocumentWritten({region, document: videoDocument, retry: true}, async event => {
  if (!event.data) return;
  const {before, after} = event.data;
  if (before.exists && after.exists && before.get('url') === after.get('url') &&
      before.get('id') === after.get('id')) return;
  await registerVideo(after.ref);
});

export const queueReplacedVideoObject = onObjectFinalized({region, retry: true}, async event => {
  const {bucket, name, generation, contentType} = event.data;
  if (bucket !== admin.storage().bucket().name || !/^(avatars\/[^/]+\/|users\/[^/]+\/uploads\/)/.test(name)) return;
  // Legacy MOVs may have a generic MIME type, even outside the videos folder.
  if (contentType && contentType !== 'application/octet-stream' && !contentType.startsWith('video/') &&
      !(/\/videos\//.test(name) && !/\/thumbs\//.test(name))) return;
  const sourceKey = mediaKey([name]);
  const matches = sources().where('sourceKey', '==', sourceKey).orderBy(byName);
  let after: FirebaseFirestore.QueryDocumentSnapshot | undefined;
  for (;;) {
    const page = await (after ? matches.startAfter(after) : matches).limit(100).get();
    await Promise.all(page.docs.map(doc => doc.ref.firestore.runTransaction(async tx => {
      const current = await tx.get(doc.ref);
      if (current.get('sourceKey') === sourceKey && BigInt(current.get('generation') || '0') < BigInt(generation)) {
        tx.update(doc.ref, {generation: String(generation)});
      }
    })));
    if (page.size < 100) return;
    after = page.docs[page.size - 1];
  }
});

class ObsoleteVideo extends Error {}

export const generateVideoPreview = onDocumentWritten({
  region, document: 'videoPreviewSources/{key}', memory: '1GiB',
  concurrency: 1, maxInstances: 8, timeoutSeconds: 300, retry: true,
}, async event => {
  const task = event.data?.after;
  if (!task?.exists) return;
  const db = task.ref.firestore;
  const latest = await task.ref.get();
  if (!latest.updateTime?.isEqual(task.updateTime!)) return;
  const {avatarId, mediaId, documentId, version} = task.data()!;
  const read = () => db.runTransaction(async tx => {
    const offer = await readMediaOffer(tx, {avatarId, mediaId, documentId, mediaType: 'video'},'historical');
    if (offer.avatar.get('deleting') || sourceVersion(offer) !== version) throw new ObsoleteVideo();
    return offer;
  }, {readOnly: true});
  try {
    await preparedOfferPreview(await read(), read);
  } catch (err) {
    const error = err as {code?:string|number; stderr?:string};
    // A later source registration/finalization owns the next attempt.
    if (err instanceof ObsoleteVideo || error.code === 'not-found' || Number(error.code) === 404) return;
    if (err instanceof UnsupportedPreviewSource || (typeof error.stderr === 'string' && error.code === 1)) {
      console.warn('Unplayable video preview source', task.id);
      return;
    }
    throw err;
  }
});

// Fetch only video document references, including older rows without dates.
// Advance only after all registrations are durable. A retry can repeat a page.
export async function registerExistingVideos(pageSize = 150) {
  const db = admin.firestore();
  const checkpoint = db.doc('maintenanceJobs/videoPreviewBackfillV2');
  const state = await checkpoint.get();
  if (state.get('done')) return;
  let query = db.collectionGroup('videos').orderBy(byName).limit(pageSize).select();
  const cursor = state.get('after');
  if (cursor) query = query.startAfter(db.doc(cursor));
  const page = await query.get();
  const rows = page.docs.filter(doc => /^avatars\/[^/]+\/videos\/[^/]+$/.test(doc.ref.path));
  const batchSize = 12;
  for (let i = 0; i < rows.length; i += batchSize) {
    await Promise.all(rows.slice(i, i + batchSize).map(row => registerVideo(row.ref)));
  }
  await db.runTransaction(async tx => {
    const current = await tx.get(checkpoint);
    if (current.get('done') || current.get('after') !== cursor) return;
    tx.set(checkpoint, {after: page.docs[page.size - 1]?.ref.path ?? cursor ?? null, done: page.size < pageSize});
  });
}

export const backfillVideoPreviews = onSchedule({
  region, schedule: '* * * * *', maxInstances: 1, concurrency: 1, timeoutSeconds: 240,
}, async () => { await registerExistingVideos(); });
