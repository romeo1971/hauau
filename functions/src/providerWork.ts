import {createHash, randomUUID} from 'node:crypto';
import * as admin from 'firebase-admin';
import {HttpsError} from 'firebase-functions/v2/https';
import {accountDeletionPending} from './stripeAccountOwner';

// The gallery processes photos sequentially and the chat recorder sends one
// segment at a time. Enforce that across tabs and function instances. Never
// persist media, text, or provider responses. Erasure removes user_settings.
export async function providerWork<T>(
  uid:string, kind:'vision'|'transcription'|'prepared'|'rag', input:Buffer|string, timeoutMs:number,
  run:()=>Promise<T>, authorize?:(tx:FirebaseFirestore.Transaction)=>Promise<void>,
) {
  const db = admin.firestore();
  const ref = db.doc('user_settings/'+uid+'/providerWork/'+kind);
  const claim = randomUUID();
  const digest = createHash('sha256').update(uid).update(input).digest('hex');
  await db.runTransaction(async tx => {
    if (await accountDeletionPending(tx, uid)) throw new HttpsError('permission-denied', 'Account unavailable.');
    const saved = await tx.get(ref);
    if (saved.get('until') > Date.now() && (saved.get('claim') || saved.get('digest') === digest))
      throw new HttpsError('resource-exhausted', 'Request already submitted.');
    await authorize?.(tx);
    tx.set(ref, {claim, digest, until:Date.now()+timeoutMs});
  });
  let success = false;
  try {
    const result = await run();
    success = true;
    return result;
  } finally {
    // Failed calls can be retried immediately. A timed-out worker never
    // unlocks a newer request or recreates a deleted account's marker.
    await db.runTransaction(async tx => {
      const current = await tx.get(ref);
      if (current.get('claim') !== claim) return;
      if (success) tx.update(ref, {claim:null});
      else tx.delete(ref);
    });
  }
}
