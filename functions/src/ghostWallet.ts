import {FieldPath,FieldValue} from 'firebase-admin/firestore';
import * as admin from 'firebase-admin';
import {HttpsError, onCall} from 'firebase-functions/v2/https';
import {runMediaTransaction, validMediaId} from './mediaPricing';

export const zeroGhostAmounts = {
  currency: 'eur', grossCents: 0, sellerNetCents: 0, platformFeeCents: 0,
};

export function ghostWallet(uid: string) {
  return admin.firestore().collection('ghostWallets').doc(uid);
}

const pageSize = 80;

function nextPage(collection: FirebaseFirestore.CollectionReference, after?: string) {
  const query = collection.orderBy(FieldPath.documentId()).limit(pageSize);
  return after ? query.startAfter(after) : query;
}

function nextCursor(page: FirebaseFirestore.QuerySnapshot) {
  return page.size === pageSize ? page.docs[pageSize - 1].id : null;
}

// Old receipts identify the avatar even though the old balance was shared.
// The cursor and the increments commit together, including after interrupted calls.
export async function syncGhostWallet(uid: string) {
  const root = ghostWallet(uid);
  const state = root.collection('migration').doc('byAvatar');
  const totals = state.collection('totals');
  for (;;) {
    const status = await runMediaTransaction(root.firestore, async tx => {
      const [legacy, progress, erasure] = await tx.getAll(root, state, root.firestore.collection('accountErasures').doc(uid));
      if (erasure.exists) throw new HttpsError('permission-denied', 'Account unavailable.');
      const original = legacy.get('balance');
      const phase = progress.get('phase') ?? 'scan';
      if (phase === 'done' || phase === 'review') return phase;
      if (!progress.exists && original == null) return 'done';

      if (phase === 'scan') {
        const page = await tx.get(nextPage(root.collection('entries'), progress.get('cursor')));
        const amounts = new Map<string, number>();
        let sum = progress.get('sum') ?? 0;
        let invalid = progress.get('invalid') === true;
        for (const row of page.docs) {
          if (row.get('avatarScoped') === true) continue;
          const avatarId = row.get('avatarId');
          const points = row.get('points');
          if (!validMediaId(avatarId) || !Number.isSafeInteger(points)) {
            invalid = true;
            continue;
          }
          const subtotal = (amounts.get(avatarId) ?? 0) + points;
          amounts.set(avatarId, subtotal);
          sum += points;
          if (!Number.isSafeInteger(sum) || !Number.isSafeInteger(subtotal)) invalid = true;
        }
        for (const [avatarId, points] of amounts) {
          tx.set(totals.doc(avatarId), {amount: FieldValue.increment(points)}, {merge: true});
        }
        const cursor = nextCursor(page);
        tx.set(state, {phase: cursor ? 'scan' : 'check', cursor, sum, invalid});
        return 'more';
      }

      if (phase === 'check') {
        const negative = await tx.get(totals.where('amount', '<', 0).limit(1));
        if (!Number.isSafeInteger(original) || progress.get('invalid') ||
            original !== progress.get('sum') || !negative.empty) {
          tx.update(state, {phase: 'review'});
          return 'review';
        }
        tx.update(root, {legacyBalance: original, balance: FieldValue.delete()});
        tx.update(state, {phase: 'apply', cursor: null});
        return 'more';
      }

      const page = await tx.get(nextPage(totals, progress.get('cursor')));
      for (const row of page.docs) {
        const amount = row.get('amount');
        if (amount > 0) {
          tx.set(root.collection('avatars').doc(row.id), {
            balance: FieldValue.increment(amount),
          }, {merge: true});
        }
      }
      const cursor = nextCursor(page);
      tx.update(state, {phase: cursor ? 'apply' : 'done', cursor});
      return cursor ? 'more' : 'done';
    });
    if (status !== 'more') return status;
  }
}

export const ghostCreditOverview = onCall({region: 'us-central1', timeoutSeconds: 300}, async ({auth}) => {
  if (!auth || auth.token.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('unauthenticated', 'Anmeldung erforderlich.');
  }
  return {status: await syncGhostWallet(auth.uid)};
});

/** The caller commits the entitlement or completed action in this same transaction. */
export async function prepareGhostEntry(tx: FirebaseFirestore.Transaction, uid: string,
    key: string, points: number, reason: string, source: Record<string, string>) {
  if (!validMediaId(source.avatarId)) throw new HttpsError('invalid-argument', 'Avatar required.');
  const root = ghostWallet(uid);
  const wallet = root.collection('avatars').doc(source.avatarId);
  const receipt = root.collection('entries').doc(key);
  const [account, prior, erasure] = await tx.getAll(wallet, receipt, root.firestore.collection('accountErasures').doc(uid));
  if (erasure.exists) throw new HttpsError('permission-denied', 'Account unavailable.');
  const balance = account.get('balance') ?? 0;
  if (!Number.isSafeInteger(points) || !points || !Number.isSafeInteger(balance) || balance < 0) {
    throw new HttpsError('failed-precondition', 'Invalid Ghost Credit amount.');
  }
  if (prior.exists) return () => {};
  const next = balance + points;
  if (!Number.isSafeInteger(next) || next < 0) {
    throw new HttpsError('failed-precondition', 'Not enough Ghost Credits.');
  }
  return () => {
    if (next === 0) tx.delete(wallet);
    else tx.set(wallet, {balance: next}, {merge: true});
    tx.create(receipt, {
      ...source, avatarScoped: true, reason, points, ...zeroGhostAmounts,
      at: FieldValue.serverTimestamp(),
    });
  };
}

