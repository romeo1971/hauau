import * as admin from 'firebase-admin';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { assertCanParticipate } from './avatarAccess';
import {fanPostAccess} from './circles';
import { mediaKey, validMediaId } from './mediaPricing';

function commentKey(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9]{20}$/.test(value);
}

type CommunityInput = {
  avatarId?: string; action?: string; rootId?: string;
  requestId?: string; replyTo?: string; text?: string; liked?: boolean;
  setting?: string; value?: boolean;
  circleId?:string; revision?:string; index?:number; after?:string;
};
export function discussionScope(input:{circleId?:string;revision?:string;index?:number}){
  if(input.circleId===undefined)return 'feed';
  if(!validMediaId(input.circleId)||!validMediaId(input.revision)||!Number.isInteger(input.index))throw new HttpsError('invalid-argument','Invalid post.');
  return 'post-'+mediaKey([input.circleId,input.revision,String(input.index)]);
}

export async function changeCommunity(db: FirebaseFirestore.Firestore, uid: string, input: CommunityInput, accountName?: string) {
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
      if (profile.get('userId') !== uid) throw new HttpsError('permission-denied', 'Owner required.');
      if ((input.setting !== 'visible' && input.setting !== 'compose') || typeof input.value !== 'boolean') {
        throw new HttpsError('invalid-argument', 'Invalid setting.');
      }
      tx.set(feed, {[input.setting]: input.value}, {merge: true});
      return;
    }
    await assertCanParticipate(tx,profile,uid);
    if(input.circleId) await fanPostAccess(tx,profile,uid,input.circleId,input.index,input.revision);
    const settings = await tx.get(feed);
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
      return {items:page.docs.slice(0,30).map(d=>({id:d.id,name:d.get('displayName'),text:d.get('comment')})),next:page.size>30?page.docs[29].id:null};
    }
    if ((root || action === 'comment') && settings.get('visible') === false) {
      throw new HttpsError('permission-denied', 'Comments are hidden.');
    }
    const target = root ?? feed;
    if (root && !(await tx.get(target)).exists) throw new HttpsError('not-found', 'Comment unavailable.');
    if (action === 'heart' && typeof input.liked === 'boolean') {
      const heart = feed.collection('viewers').doc(uid).collection('hearts').doc(rootId ?? 'entry');
      if ((await tx.get(heart)).exists === input.liked) return;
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
    const previous = await tx.get(privateReceipt);
    if (previous.exists) {
      if (previous.get('digest') === receipt) return;
      throw new HttpsError('already-exists', 'Comment ID already used.');
    }
    const person = await tx.get(db.collection('users').doc(uid));
    const display = [person.get('displayName'), accountName].find(name => typeof name === 'string' && name.trim());
    const author = display ? Array.from(display.trim()).slice(0, 80).join('') : '';
    let replyToName: string | undefined;
    if (root) {
      const parent = input.replyTo ? threads.doc(input.replyTo) : root;
      const parentRow = await tx.get(parent);
      if (!parentRow.exists || (await tx.get(root)).get('parentCommentId') ||
          (parent.id !== root.id && parentRow.get('parentCommentId') !== root.id)) {
        throw new HttpsError('not-found', 'Reply target unavailable.');
      }
      replyToName = parentRow.get('displayName') ?? '';
    }
    tx.create(privateReceipt, {digest: receipt,uid});
    tx.create(ref, {comment: text, displayName: author, createdAt: admin.firestore.FieldValue.serverTimestamp(),
      ...(root ? {parentCommentId: root.id, replyToName} : {})});
    tx.set(feed, {comments: admin.firestore.FieldValue.increment(1)}, {merge: true});
    return;
  });
}

export const avatarCommunity = onCall({region: 'us-central1'}, async ({auth, data}) => {
  if (!auth || auth.token.firebase?.sign_in_provider === 'anonymous') throw new HttpsError('unauthenticated', 'Sign in.');
  return await changeCommunity(admin.firestore(), auth.uid, data ?? {}, auth.token.name) ?? {ok: true};
});
