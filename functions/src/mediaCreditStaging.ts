import { randomUUID } from 'node:crypto';
import { DocumentReference, DocumentSnapshot, Timestamp, Transaction } from 'firebase-admin/firestore';
import * as functions from 'firebase-functions/v1';
import { releaseCheckoutFiles } from './mediaMoment';

const collection = 'creditMediaStages';

// Reserve before copying any bytes. If the process stops before the debit,
// the TTL event can distinguish an abandoned copy from a buyer's only copy.
export function reserveCreditStage(tx: Transaction, receipt: DocumentReference) {
  const ref = receipt.firestore.collection(collection).doc('credit-' + randomUUID());
  tx.create(ref, {receipt, expiresAt: Timestamp.fromMillis(Date.now() + 10 * 86400_000)});
  return ref.id;
}

export async function requireCreditStage(tx: Transaction, receipt: DocumentReference, key: string) {
  const stage = await tx.get(receipt.firestore.collection(collection).doc(key));
  if (stage.get('receipt')?.path !== receipt.path) {
    throw new functions.https.HttpsError('failed-precondition', 'Credit purchase preparation expired');
  }
}

export async function cleanupExpiredCreditStage(stage: DocumentSnapshot) {
  const receipt = await (stage.get('receipt') as DocumentReference).get();
  if (receipt.get('stagedOrderKey') !== stage.id) await releaseCheckoutFiles(stage.id);
}

export const onCreditMediaStageExpired = functions.region('us-central1').runWith({failurePolicy:true})
  .firestore.document(collection + '/{key}').onDelete(cleanupExpiredCreditStage);
