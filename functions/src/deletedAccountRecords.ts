import {FieldValue} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {deletedAccountKey, hasRetainedComment, historyKey} from './commentNameHistory';
import {commentName} from './commentNames';
import {readDeletedAccountBusiness, resolveDeletedAccountBusiness, DeletedAccountBusiness} from './deletedAccountBusiness';
import {validMediaId} from './mediaPricing';

type Db = FirebaseFirestore.Firestore;
type Tx = FirebaseFirestore.Transaction;
type Reference = Pick<DeletedAccountBusiness,'reference'|'role'|'expiresAtMs'|'transactionAtMs'>;
const accounts = (db: Db) => db.collection('deletedUserAccounts');
const access = (db: Db) => db.collection('deletedUserAccountAccess');

// Stage only the fields needed after profile removal. Keep them out of the
// job events. Never take the email from a client-editable profile or request.
export const pendingContact = (job: FirebaseFirestore.DocumentReference) =>
  job.collection('private').doc('commentContact');

export async function deletionContact(tx: Tx, db: Db, uid: string,
  auth: {email?:string; displayName?:string; metadata?:{creationTime:string}}) {
  const [profile] = await tx.getAll(db.collection('users').doc(uid),
    {fieldMask:['firstName','lastName','displayName']});
  const authSinceMs = Date.parse(auth.metadata?.creationTime ?? '');
  const sameProfile = profile.createTime && (!Number.isFinite(authSinceMs) || profile.createTime.toMillis() >= authSinceMs);
  const name = (sameProfile && ([profile.get('firstName'),profile.get('lastName')].map(commentName).filter(Boolean).join(' ')
    || commentName(profile.get('displayName')))) || commentName(auth.displayName);
  const email = auth.email?.trim();
  if ((!name && !email) || (!sameProfile && !Number.isFinite(authSinceMs))) return;
  const contact = {...(sameProfile && {historyKey:historyKey(profile)}),
    ...(Number.isFinite(authSinceMs) && {authSinceMs}),...(name && {name}),...(email && {email})};
  const receipts = db.collectionGroup('receipts');
  // Also cover older UID-bound receipts and already retired author avatars.
  if ((await tx.get(receipts.where('uid','==',uid).select().limit(1))).empty &&
      !await hasRetainedComment(tx,db,deletedAccountKey(uid),contact)) return;
  return contact;
}

// Finalize in the same transaction that marks the job done. A pending
// contact survives retries, but never a completed job without a comment.
export async function retainDeletedAccountRecords(tx: Tx, db: Db, uid: string) {
  const id = deletedAccountKey(uid);
  const pending = await tx.get(pendingContact(db.collection('accountErasures').doc(uid)));
  const contact = pending.data();
  const keep = contact && await hasRetainedComment(tx,db,id,contact);
  const links = await readDeletedAccountBusiness(db.collection('users').doc(uid),Date.now(),false);
  if (pending.exists) tx.delete(pending.ref);
  if (!links.length && !keep) return;
  tx.set(accounts(db).doc(id), {
    uid, deletedAt:FieldValue.serverTimestamp(),
    ...(keep && {commentContact:contact}),
    ...(links.length && {
      links:links.map(({role,reference,transactionAtMs,expiresAtMs})=>({role,reference,transactionAtMs,expiresAtMs})),
      expiresAtMs:Math.min(...links.map(link=>link.expiresAtMs)),
    }),
  });
}

// Only access logs have this lifetime. Comment history follows the comment.
const accessLogPeriodMs = 90 * 86400000;
export function recordAccess(tx: Tx, db: Db, operator: string, accountRef: string,
  action: 'history'|'dispute', until = Number.POSITIVE_INFINITY, caseId?: string) {
  tx.create(access(db).doc(),{operator,accountRef,action,...(caseId && {caseId}),
    at:FieldValue.serverTimestamp(), expiresAtMs:Math.min(until, Date.now()+accessLogPeriodMs)});
}

// Caller has checked the live platform role in this transaction. Accept an
// exact account identifier or the opaque reference shown in moderation only.
export async function readDisputeContacts(tx: Tx, db: Db, operator: string, data: FirebaseFirestore.DocumentData) {
  const id=data.account, caseId=data.caseId;
  if (!validMediaId(id) || id.length>128 || id==='global' ||
      typeof caseId!=='string' || !/^[\p{L}\p{N}._/-]{1,64}$/u.test(caseId))
    throw new HttpsError('invalid-argument','Account and dispute reference required.');
  const byUid = accounts(db).doc(deletedAccountKey(id));
  const isReference = /^[a-f0-9]{64}$/.test(id);
  // A custom UID can itself look like an opaque reference. Fail closed if
  // both identify an account instead of returning another person's contact.
  const [direct,alternate] = await tx.getAll(byUid,...(isReference ? [accounts(db).doc(id)] : []));
  if (direct.exists && alternate?.exists) return {items:[]};
  const row = alternate?.exists ? alternate : direct;
  const ref = row.ref;
  const uid = row.get('uid');
  const now = Date.now();
  if (!validMediaId(uid) || deletedAccountKey(uid)!==ref.id ||
      (await tx.get(db.collection('accountErasures').doc(uid))).get('phase')!=='done') return {items:[]};
  // Do not wait for an asynchronous cleanup trigger to revoke access.
  const contact = row.get('commentContact');
  const commentContact = contact && await hasRetainedComment(tx,db,ref.id,contact)
    ? {...(contact.name && {name:contact.name}),...(contact.email && {email:contact.email})} : undefined;
  const links: Reference[] = (row.get('links') ?? []).filter((link:Reference)=>link.expiresAtMs>now);
  const records = links.length ? await resolveDeletedAccountBusiness(db.collection('users').doc(uid),
    links.map(link=>link.reference),now) : [];
  const items = records.filter(r=>r.expiresAtMs>Date.now() && links.some(link=>link.reference===r.reference &&
    link.transactionAtMs===r.transactionAtMs && link.expiresAtMs===r.expiresAtMs && link.role===r.role));
  if (!items.length && !commentContact) return {items:[]};
  recordAccess(tx,db,operator,ref.id,'dispute',Math.min(...items.map(item=>item.expiresAtMs)),caseId);
  return {uid,deletedAtMs:row.get('deletedAt').toMillis(),items,...(commentContact && {commentContact})};
}

export async function expireDeletedAccountRecords(db: Db, now: number) {
  for (const collection of [accounts(db),access(db)]) {
    const due = collection.where('expiresAtMs','<=',now).limit(200);
    for (;;) {
      const page = await due.get();
      if (page.empty) break;
      const batch = db.batch();
      for (const row of page.docs) {
        const keep: Reference[] = (row.get('links') ?? []).filter((link:Reference)=>link.expiresAtMs>now);
        const guard = {lastUpdateTime:row.updateTime};
        if (!keep.length && row.get('commentContact')) {
          batch.update(row.ref,{links:FieldValue.delete(),expiresAtMs:FieldValue.delete()},guard);
        } else if (!keep.length) batch.delete(row.ref,guard);
        else batch.update(row.ref,{links:keep,expiresAtMs:Math.min(...keep.map(link=>link.expiresAtMs))},guard);
      }
      await batch.commit();
      if (page.size < 200) break;
    }
  }
}
