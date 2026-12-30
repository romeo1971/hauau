import {closedHistory,deletedAccountKey} from './commentNameHistory';
import {FieldPath, FieldValue, Timestamp} from 'firebase-admin/firestore';
import {mediaKey, validMediaId} from './mediaPricing';
import {commentName} from './commentNames';

type Doc = FirebaseFirestore.DocumentSnapshot;
type Tx = FirebaseFirestore.Transaction;

// A large erasure can span several transactions. Close the interaction
// window as soon as the account job or the exact avatar lock exists.
export async function commentAuthorRetiring(tx:Tx, proof:Doc) {
  if (proof.get('authorDeleted') === true) return true;
  const uid=proof.get('uid'), author=proof.get('authorAvatarId');
  if (!validMediaId(uid)) return false;
  const db=proof.ref.firestore;
  const [job,avatar]=await tx.getAll(db.collection('accountErasures').doc(uid),
    ...(validMediaId(author) ? [db.collection('avatars').doc(author)] : []),
    {fieldMask:['userId','deleting']});
  return job.exists || !!avatar && (avatar.get('userId')!==uid || avatar.get('deleting')===true);
}

export function textReport(feed: FirebaseFirestore.DocumentReference, id: string) {
  const prefix = feed.id === 'feed' ? '' : feed.id + '-';
  return feed.parent.parent!.collection('commentReports').doc(prefix + 'text-' + id);
}

export function retireTextReport(tx: Tx, ticket: Doc, name='') {
  tx.update(ticket.ref, {authorDeleted:true, author:null, name:name || FieldValue.delete()});
}

// Only a receipt with a known author exposed a public name to other readers.
// Digest-only comments must not gain an identity when the account disappears.
export function retireComment(tx: Tx, uid: string, proof: Doc, row: Doc, ticket: Doc, replyTo: unknown,
  profile: Doc, end = Timestamp.now()) {
  const avatar = proof.ref.parent.parent!.parent.parent!;
  const known = row.exists && proof.get('uid')===uid && profile.createTime &&
    profile.createTime.valueOf() <= end.valueOf() && profile.createTime.valueOf() <= proof.createTime!.valueOf();
  const name = known ? commentName(profile.get('displayName')) : '';
  if (row.exists) {
    tx.update(row.ref, {authorDeleted:true, displayName:name || FieldValue.delete(),
      profileName:FieldValue.delete(), replyToName:FieldValue.delete()});
  }
  if (ticket.exists) retireTextReport(tx,ticket,name);
  tx.set(proof.ref, {authorDeleted:true, authorKey:mediaKey(['account',avatar.id,uid]),
    ...(known ? closedHistory(proof,profile,end) :
      // A member may have posted before creating a profile. No public name
      // is inferred. Contact lookup must verify the Auth creation date.
      row.exists && proof.get('uid')===uid && !proof.get('historyKey') &&
        proof.createTime!.valueOf()<=end.valueOf() && {accountRef:deletedAccountKey(uid)}),
    ...(proof.get('digest') && {digest:proof.get('digest')}), ...(validMediaId(replyTo) && {replyTo})});
  tx.delete(proof.ref.parent.parent!.collection('authorChecks').doc(proof.id));
}

// The deletion lock has already stopped new submissions by this avatar.
// Query only private receipts, never infer an author from the destination,
// the display name or the account's current number of avatars.
export async function retireAvatarComments(db: FirebaseFirestore.Firestore, uid: string, avatarId: string) {
  const query = db.collectionGroup('receipts').where('authorAvatarId','==',avatarId)
    .orderBy(FieldPath.documentId()).limit(40);
  let after: string | undefined;
  for (;;) {
    const cursor: string | undefined = after;
    const page = await db.runTransaction(async tx => {
      const batch = await tx.get(cursor ? query.startAfter(cursor) : query);
      const proofs = batch.docs.filter(p => p.get('uid') === uid &&
        /^avatars\/[^/]+\/community\/(feed|post-[a-f0-9]{64})\/receipts\/[a-zA-Z0-9]{20}$/.test(p.ref.path));
      if (proofs.length) {
        const [profile,...rows] = await tx.getAll(db.collection('users').doc(uid),...proofs.flatMap(p => {
          const feed = p.ref.parent.parent!;
          return [feed.collection('threads').doc(p.id), feed.collection('heldComments').doc(p.id),
            textReport(feed,p.id)];
        }), {fieldMask:['parentCommentId','displayName']});
        const end = profile.readTime;
        for (const [i,proof] of proofs.entries()) {
          const row = rows[i*3].exists ? rows[i*3] : rows[i*3+1];
          retireComment(tx,uid,proof,row,rows[i*3+2],proof.get('replyTo') ?? row.get('parentCommentId'),profile,end);
        }
      }
      return batch.size === 40 ? batch.docs[39].ref.path : undefined;
    });
    if (!page) return;
    after = page;
  }
}
