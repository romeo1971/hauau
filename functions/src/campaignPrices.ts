import * as admin from 'firebase-admin';
import {HttpsError} from 'firebase-functions/v2/https';
import {campaignRole} from './campaignCatalog';
import {accountDeletionPending} from './stripeAccountOwner';

export function preparedAudioPrice(text: string, answerId: string | null): number {
  const rate = 2;
  if (!answerId) return rate;
  // Count the Unicode characters in the exact trimmed text sent to speech synthesis.
  return rate * Math.ceil(Array.from(text.trim()).length / 1000);
}

export const defaultPrices = {
  packages: [100, 250, 500, 1000, 2500].map(credits => ({
    credits, cents: credits + 25, discount: 0,
  })),
  audioPer100: 2, // Legacy field in saved campaign price revisions.
  ownerBudget: 25000,
  ownerFee: 1900,
  feeDiscount: 0,
  sponsor: 300,
};
export type Prices = typeof defaultPrices;
const priceRef = () => admin.firestore().doc('campaignSettings/prices');

export const discountCents = (cents: number, percent: number) =>
  Math.round(cents * (100 - percent) / 100);

function integer(value: unknown, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new HttpsError('invalid-argument', 'Invalid price or discount.');
  }
  return value;
}

export function validatePrices(raw: Prices): Prices {
  if (!Array.isArray(raw?.packages) || !raw.packages.length || raw.packages.length > 30) {
    throw new HttpsError('invalid-argument', 'Invalid packages.');
  }
  const packages = raw.packages.map(pack => ({
    credits: integer(pack?.credits, 1, 1000000),
    cents: integer(pack?.cents, 50, 1000000),
    discount: integer(pack?.discount, 0, 99),
  }));
  if (new Set(packages.map(pack => pack.credits)).size !== packages.length ||
      packages.some(pack => discountCents(pack.cents, pack.discount) < 50)) {
    throw new HttpsError('invalid-argument', 'Invalid package total.');
  }
  return {
    packages,
    audioPer100: integer(raw.audioPer100, 1, 1000),
    ownerBudget: integer(raw.ownerBudget, 50, 1000000),
    ownerFee: integer(raw.ownerFee, 0, 1000000),
    feeDiscount: integer(raw.feeDiscount, 0, 100),
    sponsor: integer(raw.sponsor, 50, 1000000),
  };
}

export async function prices(tx?: FirebaseFirestore.Transaction) {
  const ref = priceRef();
  const doc = tx ? await tx.get(ref) : await ref.get();
  return {
    values: doc.exists ? validatePrices(doc.get('values')) : defaultPrices,
    revision: Number(doc.get('revision') ?? 0),
  };
}

export async function setPrices(uid: string, raw: Prices, revision: number) {
  const values = validatePrices(raw);
  const ref = priceRef();
  return ref.firestore.runTransaction(async tx => {
    if (await accountDeletionPending(tx,uid) || await campaignRole(uid,tx)==='none') {
      throw new HttpsError('permission-denied','admin-required');
    }
    const current = await prices(tx);
    if (current.revision !== revision) throw new HttpsError('aborted', 'Prices changed. Reload.');
    const row = {values, revision: revision + 1, by: uid, at: admin.firestore.FieldValue.serverTimestamp()};
    tx.set(ref, row);
    tx.create(ref.collection('versions').doc(String(row.revision)), row);
    return {values, revision: row.revision};
  });
}
