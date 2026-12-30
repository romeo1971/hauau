import {FieldValue, Timestamp} from 'firebase-admin/firestore';
import {onDocumentDeleted, onDocumentWritten} from 'firebase-functions/v2/firestore';
import {commentName} from './commentNames';
import {mediaKey} from './mediaPricing';

type Db = FirebaseFirestore.Firestore;
type Doc = FirebaseFirestore.DocumentSnapshot;
type Tx = FirebaseFirestore.Transaction;

const openEnd = Timestamp.fromMillis(253402300799999);
const receiptPath = /^avatars\/[^/]+\/community\/(feed|post-[a-f0-9]{64})\/receipts\/[a-zA-Z0-9]{20}$/;
const timeId = (time: Timestamp) => time.seconds + '-' + time.nanoseconds;
export const historyKey = (profile: Doc) => mediaKey(['comment-names', profile.id, timeId(profile.createTime!)]);
const changes = (db: Db, key: string) => db.collection('commentNameHistory').doc(key).collection('changes');

export function postingName(profile: Doc) {
  if (!profile.createTime) return {};
  return {nameAtPost: commentName(profile.get('displayName')), historyKey: historyKey(profile),
    historySince: FieldValue.serverTimestamp(), historyThrough: openEnd};
}

// These fields only live on the private proof, never the public row or ticket.
export function closedHistory(proof: Doc, profile: Doc, end: Timestamp) {
  // Older UID-bound comments predate name tracking. Use the actual receipt
  // time for those only. Never infer ownership from a name or a digest.
  const key = proof.get('historyKey');
  const since = key == null ? proof.createTime : proof.get('historySince');
  if (!profile.createTime || proof.get('uid') !== profile.id || (key != null && key !== historyKey(profile)) ||
      !since || since.valueOf() < profile.createTime.valueOf() || since.valueOf() > end.valueOf()) return {};
  return {historyKey: historyKey(profile), historySince: since, historyThrough: end,
    nameAtPost: commentName(proof.get('nameAtPost')),
    accountRef: deletedAccountKey(profile.id)};
}

export const deletedAccountKey = (uid: string) => mediaKey(['deleted-account', uid]);

// The generation key binds a receipt to this profile, including when its
// author avatar was retired before the account. Both kinds of row count.
export async function hasRetainedComment(tx: Tx, db: Db, accountRef: string,
  contact: {historyKey?:string; authSinceMs?:number}) {
  const proofs = db.collectionGroup('receipts').where('accountRef','==',accountRef)
    .select('historyKey','authorDeleted').limit(8);
  let page = await tx.get(proofs);
  while (!page.empty) {
    for (const proof of page.docs) {
      if (!receiptPath.test(proof.ref.path) || proof.get('authorDeleted') !== true) continue;
      const key = proof.get('historyKey');
      if (key ? key !== contact.historyKey :
          contact.authSinceMs == null || proof.createTime.toMillis() < contact.authSinceMs) continue;
      const feed = proof.ref.parent.parent!;
      const rows = await tx.getAll(feed.collection('threads').doc(proof.id),feed.collection('heldComments').doc(proof.id),
        {fieldMask:['authorDeleted']});
      if (rows.some(row=>row.get('authorDeleted')===true)) return true;
    }
    if (page.size < 8) break;
    page = await tx.get(proofs.startAfter(page.docs[page.size-1]));
  }
  return false;
}

async function pruneContact(before: Doc) {
  const db = before.ref.firestore, id = before.get('accountRef');
  await db.runTransaction(async tx => {
    const row = await tx.get(db.collection('deletedUserAccounts').doc(id));
    const contact = row.get('commentContact');
    if (!contact || await hasRetainedComment(tx,db,id,contact)) return;
    if (row.get('links')?.length) tx.update(row.ref,{commentContact:FieldValue.delete()});
    else tx.delete(row.ref);
  });
}

// Use the same interval for recording a change and removing it after moderation.
function coveringProof(db: Db, key: string, at: Timestamp) {
  return db.collectionGroup('receipts').where('historyKey','==',key)
    .where('historyThrough','>=',at).where('historySince','<=',at)
    .orderBy('historyThrough').orderBy('historySince').limit(1);
}

// Store each confirmed transition once, even for an author with many comments.
// Firestore delivers changes out of order. Never substitute the live profile.
export async function recordNameChange(before: Doc, after: Doc) {
  if (!after.createTime || !after.updateTime || !before.exists) return;
  const name = commentName(after.get('displayName'));
  if (!name || name === commentName(before.get('displayName'))) return;
  const db = after.ref.firestore, key = historyKey(after), at = after.updateTime;
  await db.runTransaction(async tx => {
    const [proof] = (await tx.get(coveringProof(db,key,at))).docs;
    if (!proof || !receiptPath.test(proof.ref.path)) return;
    tx.set(changes(db,key).doc(timeId(at)), {at,name});
  });
}

export const trackCommentNames = onDocumentWritten({document:'users/{uid}',region:'us-central1',retry:true},
  async event => {
    if (event.data) await recordNameChange(event.data.before,event.data.after);
  });

// A name can be shared by several comments. Skip whole covered intervals,
// deleting only gaps left by the removed proof, including after the last reply.
async function pruneNames(before: Doc, after: Doc) {
  const db = before.ref.firestore, key = before.get('historyKey');
  const end: Timestamp = before.get('historyThrough');
  const events = changes(db,key).where('at','<=',end).orderBy('at');
  const proofs = db.collectionGroup('receipts').where('historyKey','==',key);
  let cursor: Timestamp | undefined = after.get('historyKey')===key ? after.get('historyThrough') : undefined;
  while (!cursor || cursor.valueOf() < end.valueOf()) {
    const pending = cursor ? events.startAfter(cursor) : events.startAt(before.get('historySince'));
    const through: Timestamp | undefined = await db.runTransaction(async tx => {
      const [event] = (await tx.get(pending.limit(1))).docs;
      if (!event) return;
      const at = event.get('at');
      const [cover] = (await tx.get(coveringProof(db,key,at))).docs;
      if (cover) return cover.get('historyThrough');
      const [next] = (await tx.get(proofs.where('historySince','>',at).orderBy('historySince').limit(1))).docs;
      const gap = next ? pending.endBefore(next.get('historySince')) : pending;
      const page = await tx.get(gap.limit(200));
      for (const row of page.docs) tx.delete(row.ref);
      return page.docs[page.size-1].get('at');
    });
    if (!through) return;
    cursor = through;
  }
}

// Normally moderation clears the proof atomically. Also cover a direct
// text deletion. Moving a row into or out of moderation retains its proof.
function onTextDeleted(collection: 'threads'|'heldComments') {
  return onDocumentDeleted({
    document:'avatars/{avatar}/community/{scope}/'+collection+'/{id}',region:'us-central1',retry:true,
  },async event => {
    const row = event.data;
    if (row?.get('authorDeleted') !== true) return;
    const feed = row.ref.parent.parent!;
    await feed.firestore.runTransaction(async tx => {
      const proof = await tx.get(feed.collection('receipts').doc(row.id));
      if (!proof.get('accountRef') || !receiptPath.test(proof.ref.path)) return;
      const rows = await tx.getAll(feed.collection('threads').doc(row.id),feed.collection('heldComments').doc(row.id),
        {fieldMask:['authorDeleted']});
      if (rows.some(current=>current.exists)) return;
      const digest = proof.get('digest');
      tx.set(proof.ref,digest ? {digest} : {deleted:true});
    });
  });
}
export const onDeletedAuthorTextRemoved = onTextDeleted('threads');
export const onDeletedAuthorHeldTextRemoved = onTextDeleted('heldComments');

export const pruneCommentNames = onDocumentWritten({
  document:'avatars/{avatar}/community/{scope}/receipts/{id}',region:'us-central1',retry:true,
},async event => {
  const change = event.data;
  if (!change) return;
  if (change.before.get('accountRef') && change.before.get('accountRef') !== change.after.get('accountRef'))
    await pruneContact(change.before);
  if (change.before.get('historyKey')) await pruneNames(change.before,change.after);
});

export async function readCommentHistory(tx: Tx, proof: Doc, cursor?: unknown) {
  const key = proof.get('historyKey');
  if (!proof.get('authorDeleted') || !proof.get('accountRef')) return {items:[]};
  if (!key) return {reference:proof.get('accountRef'), items:[]};
  const since = proof.get('historySince'), end = proof.get('historyThrough');
  const events = changes(proof.ref.firestore,key);
  let query = events.where('at','>=',since).where('at','<=',end).orderBy('at');
  if (cursor != null) {
    if (typeof cursor !== 'string' || !/^\d{1,12}-\d{1,9}$/.test(cursor)) return {items:[]};
    const last = await tx.get(events.doc(cursor));
    if (!last.exists) return {items:[]};
    query = query.startAfter(last);
  }
  const page = await tx.get(query.limit(51));
  return {nameAtPost:commentName(proof.get('nameAtPost')), atMs:since.toMillis(),
    reference:proof.get('accountRef'), next:page.size>50?page.docs[49].id:null,
    items:page.docs.slice(0,50).map(row=>({name:commentName(row.get('name')),atMs:row.get('at').toMillis()}))};
}
