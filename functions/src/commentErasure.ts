import {FieldPath, FieldValue} from 'firebase-admin/firestore';
import {mediaKey, validMediaId} from './mediaPricing';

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

// Keep the text, thread links, moderation state and idempotency proof. The
// private author reference and all previous public name hints must go together.
export function retireComment(tx: Tx, uid: string, proof: Doc, row: Doc, ticket: Doc, replyTo: unknown) {
  const avatar = proof.ref.parent.parent!.parent.parent!;
  if (row.exists) {
    tx.update(row.ref, {authorDeleted:true, displayName:FieldValue.delete(),
      profileName:FieldValue.delete(), replyToName:FieldValue.delete()});
  }
  if (ticket.exists) tx.update(ticket.ref, {authorDeleted:true, author:null, name:FieldValue.delete()});
  tx.set(proof.ref, {authorDeleted:true, authorKey:mediaKey(['account',avatar.id,uid]),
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
        const rows = await tx.getAll(...proofs.flatMap(p => {
          const feed = p.ref.parent.parent!;
          return [feed.collection('threads').doc(p.id), feed.collection('heldComments').doc(p.id),
            textReport(feed,p.id)];
        }), {fieldMask:['parentCommentId','status']});
        for (const [i,proof] of proofs.entries()) {
          const row = rows[i*3].exists ? rows[i*3] : rows[i*3+1];
          retireComment(tx,uid,proof,row,rows[i*3+2],proof.get('replyTo') ?? row.get('parentCommentId'));
        }
      }
      return batch.size === 40 ? batch.docs[39].ref.path : undefined;
    });
    if (!page) return;
    after = page;
  }
}
