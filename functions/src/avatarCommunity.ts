import * as admin from 'firebase-admin';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { assertCanParticipate } from './avatarAccess';
import {fanPostAccess} from './circles';
import { mediaKey, validMediaId } from './mediaPricing';
import {resolveCommentNames} from './commentNames';
import {accountDeletionPending} from './stripeAccountOwner';

function commentKey(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9]{20}$/.test(value);
}

type CommunityInput = {
  avatarId?: string; action?: string; rootId?: string;
  requestId?: string; replyTo?: string; text?: string; liked?: boolean;
  setting?: string; value?: boolean;
  ids?: string[]; candidates?: string[];
  circleId?:string; revision?:string; index?:number; after?:string;
};
export function discussionScope(input:{circleId?:string;revision?:string;index?:number}){
  if(input.circleId===undefined)return 'feed';
  if(!validMediaId(input.circleId)||!validMediaId(input.revision)||!Number.isInteger(input.index))throw new HttpsError('invalid-argument','Invalid post.');
  return 'post-'+mediaKey([input.circleId,input.revision,String(input.index)]);
}

export async function changeCommunity(db: FirebaseFirestore.Firestore, uid: string, input: CommunityInput) {
  const { avatarId, action, rootId } = input;
  if (!validMediaId(avatarId) || (rootId !== undefined && !commentKey(rootId))) {
    throw new HttpsError('invalid-argument', 'Invalid feed target.');
  }
  const avatar = db.collection('avatars').doc(avatarId);
  const feed = avatar.collection('community').doc(discussionScope(input));
  const threads = feed.collection('threads');
  const root = rootId ? threads.doc(rootId) : undefined;
  return db.runTransaction(async tx => {
    const profile = await tx.get(avatar);
    if (!profile.exists || profile.get('deleting')) throw new HttpsError('not-found', 'Avatar unavailable.');
    if (action === 'settings') {
      if (profile.get('userId') !== uid || await accountDeletionPending(tx,uid)) {
        throw new HttpsError('permission-denied', 'Owner required.');
      }
      if ((input.setting !== 'visible' && input.setting !== 'compose') || typeof input.value !== 'boolean') {
        throw new HttpsError('invalid-argument', 'Invalid setting.');
      }
      tx.set(feed, {[input.setting]: input.value}, {merge: true});
      return;
    }
    await assertCanParticipate(tx,profile,uid);
    if(input.circleId) await fanPostAccess(tx,profile,uid,input.circleId,input.index,input.revision);
    const settings = await tx.get(feed);
    if (action === 'visibleNames' || action === 'resolveNames') {
      if (settings.get('visible') === false) throw new HttpsError('permission-denied', 'Comments are hidden.');
      const {ids, candidates = []} = input;
      if (!Array.isArray(ids) || !ids.length || ids.length > 120 || !ids.every(commentKey) ||
          !Array.isArray(candidates) || candidates.length > 120 || !candidates.every(commentKey)) {
        throw new HttpsError('invalid-argument', 'Invalid comments.');
      }
      return {names: await resolveCommentNames(tx, feed, [...new Set(ids)], uid, candidates)};
    }
    if(action==='list' && input.circleId){
      if(settings.get('visible')===false)throw new HttpsError('permission-denied','Comments hidden.');
      let q=threads.orderBy('createdAt','desc');
      if(input.after){
        if(!commentKey(input.after))throw new HttpsError('invalid-argument','Invalid page.');
        const cursor=await tx.get(threads.doc(input.after));
        if(!cursor.exists)throw new HttpsError('failed-precondition','Reload the comments.');
        q=q.startAfter(cursor);
      }
      const page=await tx.get(q.limit(31));
      const rows = page.docs.slice(0,30);
      return {items:rows.map(d=>({
        id: d.id,
        parentCommentId: d.get('parentCommentId') ?? null,
        text: d.get('comment'),
      })),next:page.size>30?page.docs[29].id:null};
    }
    if ((root || action === 'comment') && settings.get('visible') === false) {
      throw new HttpsError('permission-denied', 'Comments are hidden.');
    }
    const target = root ?? feed;
    if (action === 'heart' && typeof input.liked === 'boolean') {
      const heart = feed.collection('viewers').doc(uid).collection('hearts').doc(rootId ?? 'entry');
      const [marker, comment] = await tx.getAll(heart, ...(root ? [root] : []));
      if (root && !comment.exists) throw new HttpsError('not-found', 'Comment unavailable.');
      if (marker.exists === input.liked) return;
      if (input.liked) tx.create(heart, {liked: true, uid});
      else tx.delete(heart);
      tx.set(target, {hearts: admin.firestore.FieldValue.increment(input.liked ? 1 : -1)}, {merge: true});
      return;
    }
    if (action !== 'comment' || !commentKey(input.requestId) ||
        typeof input.text !== 'string' || (!root && !input.text.trim()) || input.text.trim().length > 1200 ||
        (input.replyTo !== undefined && (!root || !commentKey(input.replyTo)))) {
      throw new HttpsError('invalid-argument', 'Invalid comment.');
    }
    if (settings.get('compose') === false) throw new HttpsError('permission-denied', 'Comments are closed.');
    const text = input.text.trim();
    const ref = threads.doc(input.requestId);
    // Keep login IDs out of public documents. The receipt also binds retries to their original content.
    const receipt = mediaKey([uid, avatarId, input.requestId, text, rootId ?? '', input.replyTo ?? '']);
    const privateReceipt = feed.collection('receipts').doc(input.requestId);
    const parent = input.replyTo ? threads.doc(input.replyTo) : root;
    const [previous, rootRow, nested] = await tx.getAll(privateReceipt,
      ...(root ? [root] : []), ...(parent && parent.id !== root?.id ? [parent] : []));
    if (root && !rootRow.exists) throw new HttpsError('not-found', 'Comment unavailable.');
    if (previous.exists) {
      if (previous.get('digest') === receipt) return;
      throw new HttpsError('already-exists', 'Comment ID already used.');
    }
    if (root && (rootRow.get('parentCommentId') || (nested && (!nested.exists || nested.get('parentCommentId') !== root.id)))) {
      throw new HttpsError('not-found', 'Reply target unavailable.');
    }
    tx.create(privateReceipt, {digest: receipt, uid, ...(parent && {replyTo: parent.id})});
    tx.create(ref, {comment: text, createdAt: admin.firestore.FieldValue.serverTimestamp(),
      ...(root && {parentCommentId: root.id})});
    tx.set(feed, {comments: admin.firestore.FieldValue.increment(1)}, {merge: true});
    return;
  });
}

export const avatarCommunity = onCall({region: 'us-central1'}, async ({auth, data}) => {
  if (!auth || auth.token.firebase?.sign_in_provider === 'anonymous') throw new HttpsError('unauthenticated', 'Sign in.');
  return await changeCommunity(admin.firestore(), auth.uid, data ?? {}) ?? {ok: true};
});
