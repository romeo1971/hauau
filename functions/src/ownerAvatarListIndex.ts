import * as admin from 'firebase-admin';
import {FieldPath, FieldValue} from 'firebase-admin/firestore';
import {onDocumentWritten} from 'firebase-functions/v2/firestore';
import {HttpsError, onCall} from 'firebase-functions/v2/https';
import {searchGrams} from './searchGrams';

const searchFields = ['firstName', 'nickname', 'lastName', 'city', 'postalCode', 'country'] as const;
const backfillPageSize = 24;

// Grams find candidates. The pager checks the full substring, including for
// unusually long legacy text marked by searchGrams as overflow.
export function ownerListIndex(data?: FirebaseFirestore.DocumentData) {
  if (!data || !data.userId || data.createdAt == null) return null;
  const names = Object.fromEntries(
    searchFields.map(key => [key, typeof data[key] === 'string' ? data[key] : ''])
  );
  const terms = searchGrams(Object.values(names).join(' ').toLowerCase()).sort();
  const ready =
    (typeof data.avatarImageUrl === 'string' && data.avatarImageUrl.length > 0) ||
    (Array.isArray(data.imageUrls) && data.imageUrls.some(url => typeof url === 'string' && url.length > 0));
  return {...names, ready, createdAt: data.createdAt, terms};
}

function writeProjection(
  tx: FirebaseFirestore.Transaction,
  row: FirebaseFirestore.DocumentSnapshot,
  next: ReturnType<typeof ownerListIndex>
) {
  if (!next) {
    if (!row.exists) return false;
    tx.delete(row.ref);
    return true;
  }
  const previous = row.data();
  if (previous && Object.entries(next).every(([key, value]) =>
    JSON.stringify(previous[key]) === JSON.stringify(value)
  )) return false;
  tx.set(row.ref, next);
  return true;
}

export async function syncOwnerListRow(source: FirebaseFirestore.DocumentReference, eventOwners: string[]) {
  const db = source.firestore;
  await db.runTransaction(async tx => {
    const current = (await tx.get(source)).data();
    const owner = current?.userId;
    const owners = [...new Set([...eventOwners, owner].filter((uid): uid is string =>
      typeof uid === 'string' && uid.length > 0 && !uid.includes('/')
    ))];
    if (!owners.length) return;
    const refs = owners.map(uid => db.collection('ownerAvatarLists').doc(uid).collection('cards').doc(source.id));
    const snapshots = await tx.getAll(...refs, ...owners.map(uid => db.collection('accountErasures').doc(uid)));
    const existing = snapshots.slice(0, refs.length);
    const expected = ownerListIndex(current);
    for (const [index, row] of existing.entries()) {
      if (snapshots[refs.length + index].exists) {
        if (row.exists) tx.delete(row.ref);
        continue;
      }
      const next = owners[index] === owner ? expected : null;
      if (!writeProjection(tx, row, next)) continue;
      const sizeChanged = row.exists !== (next !== null);
      tx.set(row.ref.parent.parent!, {
        revision: FieldValue.increment(1),
        ...(sizeChanged && {sizeRevision: FieldValue.increment(1)}),
      }, {merge: true});
    }
  });
}

export const indexOwnerAvatarList = onDocumentWritten(
  {document: 'avatars/{id}', region: 'us-central1', retry: true},
  async event => {
    if (!event.data) return;
    const {before, after} = event.data;
    const previousOwner = before.get('userId'), currentOwner = after.get('userId');
    if (previousOwner === currentOwner &&
        JSON.stringify(ownerListIndex(before.data())) === JSON.stringify(ownerListIndex(after.data()))) {
      return;
    }
    await syncOwnerListRow(after.ref, [previousOwner, currentOwner]);
  }
);

// The cursor and rows commit together. Retried requests and concurrent edits
// can resume from a complete, bounded source window.
export const prepareOwnerAvatarList = onCall({region: 'us-central1'}, async request => {
  const uid = request.auth?.uid;
  if (!uid || request.auth?.token?.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('unauthenticated', 'Sign in.');
  }
  const db = admin.firestore();
  const meta = db.collection('ownerAvatarLists').doc(uid);
  return db.runTransaction(async tx => {
    const [state, erasure] = await tx.getAll(meta, db.collection('accountErasures').doc(uid));
    if (erasure.exists) throw new HttpsError('permission-denied', 'Account unavailable.');
    if (state.get('complete') === true) return {complete: true};

    const cursor = state.get('through');
    let query = db.collection('avatars').where('userId', '==', uid)
      .orderBy(FieldPath.documentId())
      .select('userId', 'createdAt', 'avatarImageUrl', 'imageUrls', ...searchFields)
      .limit(backfillPageSize);
    if (cursor) query = query.startAfter(cursor);
    const sources = await tx.get(query);
    const refs = sources.docs.map(doc => meta.collection('cards').doc(doc.id));
    const cards = refs.length ? await tx.getAll(...refs) : [];
    let changed = false, sizeChanged = false;
    for (const [index, card] of cards.entries()) {
      const next = ownerListIndex(sources.docs[index].data());
      if (!writeProjection(tx, card, next)) continue;
      changed = true;
      if (card.exists !== (next !== null)) sizeChanged = true;
    }

    const complete = sources.size < backfillPageSize;
    tx.set(meta, {
      complete,
      through: sources.docs[sources.size - 1]?.id ?? cursor ?? null,
      ...((changed || complete) && {revision: FieldValue.increment(1)}),
      ...(sizeChanged && {sizeRevision: FieldValue.increment(1)}),
    }, {merge: true});
    return {complete};
  });
});
