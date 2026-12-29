import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions/v1';
import {applyAudioThumbnail} from './audioWaveform';
import {mediaDocuments, repairDocumentThumbs, repairImageThumbnail} from './mediaMaintenance';

const statePath = 'maintenanceJobs/weeklyMedia';
const region = functions.region('us-central1');

async function repairAvatar(avatar: FirebaseFirestore.DocumentReference) {
  const rows = await mediaDocuments(avatar);
  const bucket=admin.storage().bucket();
  await repairDocumentThumbs(avatar,bucket,rows);
  let failure:unknown;
  for (const row of rows) {
    if(row.ref.parent.id==='images'){
      try{await repairImageThumbnail(row,bucket);}
      catch(error){failure=error;}
      continue;
    }
    const url = row.get('url');
    if (typeof url !== 'string' || !url || row.get('thumbUrl')) continue;
    if (row.ref.parent.id === 'audios') await applyAudioThumbnail(row, url, 16 / 9);
  }
  if(failure)throw failure;
}

// The run document is also the durable page cursor. A retried event can advance
// only the version it read. Repairs themselves compare the source version.
export const scheduledStorageClean = region.pubsub.schedule('30 3 * * 0')
  .timeZone('Etc/UTC').onRun(async context => {
    const ref = admin.firestore().doc(statePath);
    const run = context.timestamp.slice(0, 10);
    await ref.firestore.runTransaction(async tx => {
      const previous = await tx.get(ref);
      if (previous.exists && previous.get('run') >= run) return;
      if (previous.exists && !previous.get('done')) {
        tx.update(ref, {run});
        return;
      }
      tx.set(ref, {run, after: null, done: false});
    });
  });

export const advanceWeeklyMediaMaintenance = region.runWith({
  timeoutSeconds: 540, memory: '1GB', failurePolicy: true,
}).firestore.document(statePath).onWrite(async change => {
  const step = change.after;
  if (!step.exists || step.get('done')) return;
  const db = step.ref.firestore;
  const current = await step.ref.get();
  if (!current.exists || !step.updateTime!.isEqual(current.updateTime!)) return;
  let query = db.collection('avatars').orderBy(admin.firestore.FieldPath.documentId()).select();
  if (step.get('after')) query = query.startAfter(step.get('after'));
  const page = await query.limit(20).get();
  const deadline = Date.now() + 360_000;
  let processed = 0;
  for (const avatar of page.docs) {
    try {
      await repairAvatar(avatar.ref);
    } catch {
      // Retry this avatar independently so one failing file cannot block all others.
      const retry = step.ref.collection('retries').doc(avatar.id);
      await retry.set({run: step.get('run')});
    }
    processed++;
    if (Date.now() >= deadline) break;
  }
  await db.runTransaction(async tx => {
    const latest = await tx.get(step.ref);
    if (latest.exists && step.updateTime!.isEqual(latest.updateTime!)) {
      tx.update(step.ref, {
        after: page.docs[processed - 1]?.id ?? null,
        done: processed === page.size && page.size < 20,
      });
    }
  });
});

export const retryWeeklyMediaMaintenance = region.runWith({
  timeoutSeconds: 540, memory: '1GB', failurePolicy: true,
}).firestore.document(statePath + '/retries/{avatarId}').onWrite(async change => {
  const item = change.after;
  if (!item.exists) return;
  const current = await item.ref.get();
  if (!current.exists || !current.updateTime!.isEqual(item.updateTime!)) return;
  await repairAvatar(item.ref.firestore.collection('avatars').doc(item.id));
  await item.ref.firestore.runTransaction(async tx => {
    const latest = await tx.get(item.ref);
    if (latest.exists && latest.updateTime!.isEqual(item.updateTime!)) tx.delete(item.ref);
  });
});
