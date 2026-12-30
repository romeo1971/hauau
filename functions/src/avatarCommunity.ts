import * as admin from 'firebase-admin';
import { FieldPath, FieldValue } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { assertCanParticipate } from './avatarAccess';
import { mediaKey, validMediaId } from './mediaPricing';
import {commentName,resolveCommentNames} from './commentNames';
import {postingName} from './commentNameHistory';
import {commentAuthorRetiring} from './commentErasure';
import {accountDeletionPending,activeAccountOwners} from './stripeAccountOwner';
import {privateChatDeadline} from './avatarPublication';

function commentKey(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9]{20}$/.test(value);
}

type CommunityInput = {
  avatarId?: string; action?: string; rootId?: string; authorAvatarId?: string;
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
    if(input.circleId) await (await import('./circles')).fanPostAccess(tx,profile,uid,input.circleId,input.index,input.revision);
    const settings = await tx.get(feed);
    if (action === 'commentAuthors') {
      if (settings.get('visible') === false || settings.get('compose') === false)
        throw new HttpsError('permission-denied','Comments are closed.');
      let query = db.collection('avatars').where('userId','==',uid).orderBy(FieldPath.documentId())
        .select('deleting','nickname','firstName','lastName','slug').limit(41);
      if (input.after !== undefined) {
        if (!validMediaId(input.after)) throw new HttpsError('invalid-argument','Invalid page.');
        query = query.startAfter(input.after);
      }
      const page = await tx.get(query);
      const items = page.docs.slice(0,40).filter(row => !row.get('deleting')).map(row => {
        const name = row.get('nickname') || [row.get('firstName'),row.get('lastName')].filter(Boolean).join(' ');
        return {id:row.id, name:[name,row.get('slug')].filter(Boolean).join(' · ') || row.id};
      });
      return {items,next:page.size>40?page.docs[39].id:null};
    }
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
        ...(d.get('authorDeleted') === true && {authorDeleted:true,
          displayName:commentName(d.get('displayName')),adminNote:d.get('adminNote') ?? null}),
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
      tx.set(target, {hearts: FieldValue.increment(input.liked ? 1 : -1)}, {merge: true});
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
    const request = [uid, avatarId, input.requestId, text, rootId ?? '', input.replyTo ?? ''];
    if (input.authorAvatarId !== undefined && !validMediaId(input.authorAvatarId))
      throw new HttpsError('invalid-argument','Invalid author avatar.');
    const receipt = mediaKey(input.authorAvatarId ? [...request,input.authorAvatarId] : request);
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
    // The address of a reply is the selected comment, not necessarily the
    // thread starter. Existing replies by active members remain addressable.
    if (parent) {
      const target = nested ?? rootRow;
      if (target.get('authorDeleted') === true ||
          await commentAuthorRetiring(tx,await tx.get(feed.collection('receipts').doc(parent.id))))
        throw new HttpsError('failed-precondition','Reply target unavailable.');
    }
    let authorAvatarId = input.authorAvatarId;
    if (authorAvatarId) {
      const source = await tx.get(db.collection('avatars').doc(authorAvatarId));
      if (source.get('userId') !== uid || source.get('deleting'))
        throw new HttpsError('permission-denied','Author avatar unavailable.');
    } else {
      // Old clients cannot silently pick one of several avatars or bypass
      // attribution. Members without an avatar may still post as themselves.
      const owned = await tx.get(db.collection('avatars').where('userId','==',uid).select('deleting').limit(2));
      if (owned.size > 1 || owned.docs[0]?.get('deleting'))
        throw new HttpsError('failed-precondition','Select an author avatar.');
      authorAvatarId = owned.docs[0]?.id;
    }
    const [author] = await tx.getAll(db.collection('users').doc(uid),{fieldMask:['displayName']});
    tx.create(privateReceipt, {digest: receipt, uid, ...postingName(author), ...(authorAvatarId && {authorAvatarId}),
      ...(parent && {replyTo: parent.id})});
    tx.create(ref, {comment: text, createdAt: FieldValue.serverTimestamp(),
      ...(root && {parentCommentId: root.id})});
    tx.set(feed, {comments: FieldValue.increment(1)}, {merge: true});
    return;
  });
}

// A public frame may read only the visible discussion of its one Premium
// avatar. Keep raw threads, identity receipts, admin notes and all write
// commands behind the existing signed-in rules, even for an owner session.
export const getEmbedComments = onCall({region:'us-central1'}, async ({auth,data})=>{
  if (!validMediaId(data?.avatarId) || (data.after!==undefined && !commentKey(data.after)) ||
      Object.keys(data).some(k=>k!=='avatarId' && k!=='after')) {
    throw new HttpsError('invalid-argument','Invalid discussion page.');
  }
  const db=admin.firestore();
  const avatar=db.collection('avatars').doc(data.avatarId);
  const feed=avatar.collection('community').doc('feed');
  const threads=feed.collection('threads');
  const denied=()=>new HttpsError('permission-denied','Discussion unavailable.');
  return db.runTransaction(async tx=>{
    const [profile,settings]=await tx.getAll(avatar,feed,{fieldMask:['userId','isPublic','deleting','visible']});
    if (settings.get('visible')===false) throw denied();
    const owner=profile.get('userId');
    const [deadline,active]=await Promise.all([
      privateChatDeadline(profile,tx),activeAccountOwners(db,[owner],tx),
      auth?.uid ? assertCanParticipate(tx,profile,auth.uid) : null,
    ]);
    if (deadline<=Date.now() || !active.has(owner)) throw denied();
    let query=threads.orderBy('createdAt');
    if (data.after) {
      const cursor=await tx.get(threads.doc(data.after));
      if (!cursor.exists) throw new HttpsError('failed-precondition','Reload the comments.');
      query=query.startAfter(cursor);
    }
    const page=await tx.get(query.limit(31).select('comment','parentCommentId','createdAt','hearts','authorDeleted','displayName'));
    const rows=page.docs.slice(0,30);
    const names=await resolveCommentNames(tx,feed,rows.map(row=>row.id),'',[],new Map(rows.map(row=>[row.id,row])));
    if (deadline<=Date.now()) throw denied();
    const items=rows.map(row=>{
      const name=names[row.id];
      const stamp=row.get('createdAt');
      const parent=row.get('parentCommentId');
      return {
        id:row.id,comment:typeof row.get('comment')==='string'?row.get('comment'):'',
        parentCommentId:commentKey(parent)?parent:null, displayName:name.displayName,
        ...(name.authorDeleted && {authorDeleted:true}),
        ...(name.replyToDeleted && {replyToDeleted:true}),
        ...(commentKey(name.replyToId) && {replyToId:name.replyToId}),
        ...(name.replyToName!==undefined && {replyToName:name.replyToName}),
        hearts:Number.isSafeInteger(row.get('hearts'))?row.get('hearts'):0,
        createdAt:stamp instanceof admin.firestore.Timestamp ? stamp.toMillis() : Number.isSafeInteger(stamp)?stamp:null,
      };
    });
    return {items,next:page.size>30?rows[29].id:null};
  },{readOnly:true});
});

export const avatarCommunity = onCall({region: 'us-central1'}, async ({auth, data}) => {
  if (!auth || auth.token.firebase?.sign_in_provider === 'anonymous') throw new HttpsError('unauthenticated', 'Sign in.');
  return await changeCommunity(admin.firestore(), auth.uid, data ?? {}) ?? {ok: true};
});
