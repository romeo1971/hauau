import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions/v1';
import {FieldPath, FieldValue} from 'firebase-admin/firestore';
import {onDocumentWritten} from 'firebase-functions/v2/firestore';
import {HttpsError, onCall} from 'firebase-functions/v2/https';
import {campaignRole, isPrincipalAddress} from './campaignCatalog';
import {assertDeletableAccount, checkPendingOrders, checkLegacyAvatars, deletionLeaseMs, eraseOwnedAvatar, protectAccountPurchases, removeChatMemory, chatFields, compatibleChat, eraseChatDocuments} from './avatarDeletion';
import {checkPlatformAdmin,removeFanActivity} from './avatarModeration';
import {deletionContact,pendingContact,retainDeletedAccountRecords} from './deletedAccountRecords';
import {originalTarget} from './commentNames';
import {retireComment, retireTextReport, textReport} from './commentErasure';
import {mediaKey,validMediaId} from './mediaPricing';
import {storageObjectPath} from './mediaDeletion';
import {revokeOwnerStorageWrites} from './ownerStorage';
import {eraseAvatarInteractions,erasePrivateAccountData,eraseRetiredAvatarData,minimizeBillingProfile,reconcileErasedAccount} from './accountPrivacy';
import {accountDeletionPending} from './stripeAccountOwner';
import {eraseAdAudience} from './timelineAds';
import {PineconeService} from './pinecone_service';

type Ref = FirebaseFirestore.DocumentReference;
type Query = FirebaseFirestore.Query;
const jobs = () => admin.firestore().collection('accountErasures');
async function enqueue(user: Pick<admin.auth.UserRecord,'uid'|'email'|'metadata'|'displayName'>, operatorUid?:string, deletedAt?:number) {
  const uid=user.uid;
  if(!validMediaId(uid) || uid==='global')throw new HttpsError('failed-precondition','Invalid erasure target.');
  const ref = jobs().doc(uid);
  await ref.firestore.runTransaction(async tx => {
    if ((await tx.get(ref)).exists) return;
    const guard=await tx.get(ref.firestore.doc('creditPackageOrders/'+uid));
    const until=guard.get('deletionUntil');
    // Auth events can arrive long after the preparation lease expired.
    // Only the actual deletion time may bind a job to that confirmation.
    const erasePersonalData=deletedAt!==undefined && guard.get('erasePersonalData')===true &&
      !!guard.get('deletionGuard') && deletedAt>=until-deletionLeaseMs && deletedAt<=until;
    // A console deletion has already removed Auth and must still be cleaned up.
    // Dashboard requests must satisfy the same conditions as accountChecks/deletion.
    if (operatorUid) {
      if (until>Date.now()) throw new HttpsError('aborted','Account deletion already in progress');
      // Delivery checks may outlive the operator's role or active account.
      await checkPlatformAdmin(tx,operatorUid);
      await assertDeletableAccount(tx,uid);
    }
    const contact=await deletionContact(tx,ref.firestore,uid,user);
    await revokeOwnerStorageWrites(tx,uid);
    if (contact) tx.create(pendingContact(ref),contact);
    if (guard.get('deletionGuard')) {
      if (Object.keys(guard.data()!).every(k=>['deletionGuard','deletionUntil','erasePersonalData'].includes(k))) {
        tx.delete(guard.ref);
      } else tx.update(guard.ref,{deletionGuard:FieldValue.delete(),
        deletionUntil:FieldValue.delete(),erasePersonalData:FieldValue.delete()});
    }
    // A provider deletion is a notification, never authority to delete a
    // newly registered Auth user. Only a dashboard order may delete Auth.
    tx.create(ref, {phase:operatorUid?'authentication':'avatars', step:0, uploadsRevoked:true,
      ...(erasePersonalData && {erasePersonalData:true})});
  });
}

// The dashboard confirms the immutable UID returned by lookup, even if an email is reassigned.
export const manageAccountErasure = onCall({region:'us-central1',timeoutSeconds:540}, async ({auth,data}) => {
  const operator=auth && !(await jobs().doc(auth.uid).get()).exists ? await admin.auth().getUser(auth.uid) : null;
  const repair=data?.action==='repair';
  if (!operator || operator.disabled || ((repair || operator.customClaims?.isAdmin !== true) && await campaignRole(operator.uid) !== 'principal')) {
    throw new HttpsError('permission-denied','Plattformadministrator erforderlich.');
  }
  if (repair) {
    if (!validMediaId(data.uid) || data.uid!==data.confirmedUid || data.uid===operator.uid) {
      throw new HttpsError('failed-precondition','Invalid erasure target.');
    }
    await reconcileErasedAccount(data.uid);
    return {state:'done'};
  }
  if (data?.action === 'status' && typeof data.uid === 'string' && data.uid && !data.uid.includes('/')) {
    const job = await jobs().doc(data.uid).get();
    return {state:job.get('phase') === 'done' ? 'done' : job.exists ? 'pending' : 'missing'};
  }
  if (typeof data?.email !== 'string' || !data.email.trim()) throw new HttpsError('invalid-argument','E-Mail fehlt.');
  if(data.action==='erase' && typeof data.confirmedUid==='string' && data.confirmedUid && !data.confirmedUid.includes('/')){
    const pending=await jobs().doc(data.confirmedUid).get();
    if(pending.exists)return {state:pending.get('phase')==='done'?'done':'pending'};
  }
  const person = await admin.auth().getUserByEmail(data.email.trim());
  if (data.action === 'lookup') return {uid:person.uid,email:person.email};
  if (data.action !== 'erase' || data.confirmedUid !== person.uid) throw new HttpsError('failed-precondition','Konto erneut bestätigen.');
  if (person.uid==='global' || isPrincipalAddress(person.email)) {
    throw new HttpsError('failed-precondition','Das Hauptkonto kann nicht gelöscht werden.');
  }
  await checkPendingOrders(person.uid);
  await protectAccountPurchases(person.uid);
  await enqueue(person,operator.uid);
  return {state:'pending'};
});

// Firebase Console single-user deletions also enter the same retryable cleanup.
export const onHauauAccountDeleted = functions.region('us-central1').runWith({failurePolicy:true})
  .auth.user().onDelete(async (user,context) => {
    if (user.uid==='global') return;
    if (user.providerData.length || user.email || user.phoneNumber) {
      // Ignore delayed notifications when that UID belongs to a live account again.
      try {
        await admin.auth().getUser(user.uid);
        return;
      } catch(error) {
        if ((error as {code?:string}).code!=='auth/user-not-found')throw error;
      }
      await enqueue(user,undefined,context.timestamp ? Date.parse(context.timestamp) : Date.now());
    }
  });

async function deleteMatches(query:Query, keep:(row:FirebaseFirestore.QueryDocumentSnapshot)=>boolean = ()=>true) {
  const stream=query.select().stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>;
  for await (const row of stream) if (keep(row)) await row.ref.firestore.recursiveDelete(row.ref);
}

async function clearReactions(feed:Ref,uid:string) {
  const viewer=feed.collection('viewers').doc(uid);
  const hearts=await viewer.collection('hearts').select().limit(50).get();
  for (const heart of hearts.docs) {
    await feed.firestore.runTransaction(async tx=>{
      const target=heart.id==='entry'?feed:feed.collection('threads').doc(heart.id);
      const [old,post]=await tx.getAll(heart.ref,target);
      if (!old.exists) return;
      if (post.exists && post.get('hearts')>0) tx.update(target,{hearts:FieldValue.increment(-1)});
      tx.delete(heart.ref);
    });
  }
  if(hearts.size===50)return false;
  await viewer.delete();
  return true;
}

async function clearTextPage(feed:Ref,uid:string,progress:FirebaseFirestore.DocumentData,startedAt:FirebaseFirestore.Timestamp) {
  const avatar=feed.parent.parent!;
  // Self-erasure already cleared the user's own avatars. In other people's
  // discussions preserve the thread and moderation state on every deletion path.
  const candidate=(r:FirebaseFirestore.DocumentSnapshot)=>!r.get('deleted') &&
    !r.get('authorDeleted') && (!r.get('uid') || r.get('uid')===uid);
  const after=progress.afterReceipt;
  let page=feed.collection('receipts').orderBy(FieldPath.documentId()).select('uid','authorDeleted','deleted').limit(75);
  if(after) page=page.startAfter(after);
  const receipts=await page.get();
  const candidates=receipts.docs.filter(candidate);
  const more=candidates.length ? await feed.firestore.runTransaction(async tx=>{
    const docs=await tx.getAll(...candidates.flatMap(r=>[
      r.ref,feed.collection('threads').doc(r.id),feed.collection('heldComments').doc(r.id),
    ]),{fieldMask:['uid','authorDeleted','deleted','digest','replyTo','comment','parentCommentId',
      'historyKey','historySince','nameAtPost']});
    const rows=candidates.map(({id},i)=>{
      const proof=docs[3*i], post=docs[3*i+1], archive=docs[3*i+2];
      const row=post.exists?post:archive;
      const ticket=textReport(feed,id);
      let target:string|undefined=proof.get('replyTo');
      if(!target && row.exists && (!proof.get('uid') || row.get('parentCommentId'))) {
        target=originalTarget(uid,avatar.id,row,proof.get('digest'),[]);
      }
      return {proof,row,ticket,target};
    }).filter(({proof})=>proof.exists && candidate(proof));

    // Legacy nested replies bound the target only in the digest. Share one
    // paged pass over possible target IDs across all unresolved rows here.
    const pending=rows.filter(r=>r.row.exists && r.row.get('parentCommentId') &&
        r.proof.get('digest') && r.target===undefined);
    let remaining: {hintAfter:string, hintPage:string, hintFeed:string}|undefined;
    if(pending.length) {
      const hintPage=mediaKey(receipts.docs.map(d=>d.id));
      const cursor=progress.hintFeed===feed.id && progress.hintPage===hintPage ? progress.hintAfter : undefined;
      const ids=feed.collection('receipts').orderBy(FieldPath.documentId()).select().limit(100);
      const batch=await tx.get(cursor?ids.startAfter(cursor):ids);
      const hints=batch.docs.map(d=>d.id);
      for(const r of pending) r.target=originalTarget(uid,avatar.id,r.row,r.proof.get('digest'),hints);
      if(batch.size===100 && pending.some(r=>r.target===undefined)) {
        remaining={hintAfter:batch.docs[99].id,hintPage,hintFeed:feed.id};
      }
    }

    const owned=rows.filter(r=>!(remaining && r.target===undefined && pending.includes(r)) &&
        (r.proof.get('uid')===uid ||
          (r.row.exists && r.target!==undefined && !r.proof.get('replyTo'))));
    if(!owned.length) return remaining;
    // Resolve the public name once for this page, before profile cleanup.
    // A replacement profile cannot supply the previous author's name.
    const [profile,...reports]=await tx.getAll(feed.firestore.collection('users').doc(uid),
      ...owned.map(r=>r.ticket),{fieldMask:['displayName']});
    for(const [i,{proof,row,target}] of owned.entries()) {
      const replyTo=target===undefined?undefined:target || row.get('parentCommentId');
      retireComment(tx,uid,proof,row,reports[i],replyTo,profile,startedAt);
    }
    return remaining;
  }) : undefined;
  if(more)return {...progress,...more};
  return receipts.size===75?{phase:'feeds',avatar:avatar.id,...(progress.afterFeed && {afterFeed:progress.afterFeed}),
    afterReceipt:receipts.docs[74].id,receiptFeed:feed.id}:null;
}

// The avatar walk cannot see a missing parent or an already retired avatar.
// Never split a composite chat ID at an underscore. Resolve both identities
// from stored fields or the account's private history before checking its path.
async function clearRemainingChats(profile:Ref) {
  const db=profile.firestore,uid=profile.id,chats=db.collection('avatarUserChats');
  const ids=new Set<string>();
  const fields=['userId','user_id'];
  for(const field of fields) {
    for(const source of [chats,db.collectionGroup('messages')]) {
      const matches=source.where(field,'==',uid).select(...chatFields)
        .stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>;
      for await(const row of matches) {
        const chat=source===chats?row.ref:row.ref.parent.parent;
        const id=row.get('avatarId') ?? row.get('avatar_id');
        if(validMediaId(id) && chat?.parent.path===chats.path && chat.id===uid+'_'+id &&
           compatibleChat(row,uid,id)) ids.add(id);
      }
    }
  }
  const facts=db.collection('avatarFactsQueue').where('user_id','==',uid).select('avatar_id')
    .stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>;
  for await (const fact of facts) {
    const id=fact.get('avatar_id');
    if(validMediaId(id)) ids.add(id);
  }
  for(const history of await profile.collection('avatars').listDocuments()) {
    if((await history.listCollections()).length)ids.add(history.id);
  }
  for(const id of ids) {
    if(!validMediaId(uid+'_'+id))continue;
    const chat=chats.doc(uid+'_'+id);
    const [parent,avatar]=await db.getAll(chat,db.collection('avatars').doc(id));
    if(!compatibleChat(parent,uid,id))continue;
    // Facts survive until finishAccount. A still active avatar's chat was
    // already handled in its avatar step, before deleting its last message.
    if(!parent.exists && avatar.exists && !avatar.get('deletionReceipt'))continue;
    await removeChatMemory(uid,id);
    await eraseChatDocuments(chat,uid,id);
  }
}

async function clearAvatarActivities(avatar:Ref,uid:string,cursor:FirebaseFirestore.DocumentData) {
  const db=avatar.firestore;
  const videos=await avatar.collection('fanVideos').where('sender','==',uid).select().limit(20).get();
  for (const row of videos.docs) {
    await db.runTransaction(async tx=>{
      const current=await tx.get(row.ref);
      if(current.exists && current.get('sender')===uid) await removeFanActivity(tx,avatar,current,false);
    });
    for (const dir of ['fanUploads','fanMedia']) {
      await admin.storage().bucket().file([dir,avatar.id,row.id].join('/')).delete({ignoreNotFound:true});
    }
    await db.recursiveDelete(row.ref);
  }
  if(videos.size===20)return {};
  const reports=avatar.collection('commentReports').orderBy(FieldPath.documentId()).limit(25);
  const page=cursor.afterCircle ? null : await (cursor.afterReport?reports.startAfter(cursor.afterReport):reports).get();
  for(const ticket of page?.docs ?? []) {
    if(ticket.get('author')===uid && ticket.get('kind')!=='text') await db.recursiveDelete(ticket.ref);
    else {
      const marker=ticket.ref.collection('reporters').doc(uid);
      await db.runTransaction(async tx=>{
        const reported=(await tx.get(marker)).exists;
        if(!reported && ticket.get('author')!==uid)return;
        const current=await tx.get(ticket.ref);
        if(current.get('kind')==='text') {
          // A legacy report may outlive its receipt. Remove the profile
          // reference here too, without discarding the report or other reporters.
          if(current.get('author')===uid) retireTextReport(tx,current);
        } else if(reported && current.get('status')==='open' && (await tx.get(marker.parent.limit(2))).size===1) {
          tx.delete(ticket.ref);
        }
        if(reported) tx.delete(marker);
      });
    }
  }
  if(page?.size===25)return {afterReport:page.docs[24].id};
  // Query member paths, so missing Circle parents are visible without loading
  // the full Circle inventory. Older cursors were bare IDs. Restart those
  // once because JavaScript and Firestore can order Unicode IDs differently.
  const circles=avatar.collection('circles');
  const after=typeof cursor.afterCircle==='string' && cursor.afterCircle.startsWith(avatar.path+'/')
    ? cursor.afterCircle : avatar.path;
  const memberships=await db.collectionGroup('members').orderBy(FieldPath.documentId())
    .startAfter(after).endBefore(circles.path+'~/end').select().limit(25).get();
  const seen=new Set<string>();
  for(const member of memberships.docs) {
    const circle=member.ref.parent.parent;
    if(circle?.parent.path!==circles.path || seen.has(circle.id))continue;
    seen.add(circle.id);
    await db.recursiveDelete(circle.collection('members').doc(uid));
  }
  if(memberships.size===25) {
    const last=memberships.docs[24].ref, circle=last.parent.parent;
    // The target member was addressed directly even when outside this page.
    // Skip the rest of that Circle, including a very large public audience.
    return {afterCircle:circle?.parent.path===circles.path ? circle.path+'/members~/end' : last.path};
  }
  const chat=db.collection('avatarUserChats').doc(uid+'_'+avatar.id);
  const messages=await chat.collection('messages').limit(1).select(...chatFields).get();
  const facts=db.collection('avatarFactsQueue').where('user_id','==',uid);
  const history=db.collection('users').doc(uid).collection('avatars').doc(avatar.id);
  const hasFacts=(await facts.where('avatar_id','==',avatar.id).limit(1).select().get()).size>0;
  const parent=await chat.get();
  if(compatibleChat(parent,uid,avatar.id)) {
    if(parent.exists || !messages.empty || hasFacts || (await history.listCollections()).length) {
      await removeChatMemory(uid,avatar.id);
    }
    await eraseChatDocuments(chat,uid,avatar.id);
  }
  await db.recursiveDelete(history);
  await db.recursiveDelete(avatar.collection('avatarMembers').doc(uid));
  await avatar.collection('accessAttempts').doc(uid).delete();
  await eraseAvatarInteractions(avatar,uid);
  return null;
}

// A profile commit can succeed even when the device goes offline before
// retiring the replaced public file. A retry only targets the historical
// object from the same bucket and user, never a later upload at that path.
export const retireProfileImage = onDocumentWritten({
  document:'users/{uid}', region:'us-central1', retry:true,
}, async event => {
  const change = event.data;
  if (!change?.before.exists) return;
  const previous = change.before.get('profileImageUrl');
  if (!previous || previous === change.after.get('profileImageUrl')) return;
  const bucket = admin.storage().bucket();
  const path = storageObjectPath(previous,bucket.name);
  const prefix = 'users/'+event.params.uid+'/images/profileImage/';
  if (!path || !path.startsWith(prefix) || path.length === prefix.length ||
      storageObjectPath(change.after.get('profileImageUrl'),bucket.name) === path) return;
  try {
    const [meta] = await bucket.file(path).getMetadata();
    if (!meta.generation || !meta.timeCreated || !change.before.updateTime ||
        !(Date.parse(meta.timeCreated) <= change.before.updateTime.toMillis())) return;
    const profile = await change.before.ref.get();
    if (storageObjectPath(profile.get('profileImageUrl'),bucket.name) === path) return;
    await bucket.file(path,{generation:meta.generation}).delete({ignoreNotFound:true});
  } catch (error) {
    if (Number((error as {code?:number}).code) !== 404) throw error;
  }
});

// A browser can close or lose its owner session before linking an upload.
// Keep the original generation only while the profile still references it.
export async function reconcileProfileUploads(now:number) {
  const db = admin.firestore(), bucket = admin.storage().bucket();
  const due = db.collection('pendingProfileUploads')
    .where('observedAt','<=',new Date(now - 86400000)).orderBy('observedAt').limit(100);
  let page = await due.get();
  let failed = false;
  while (!page.empty) {
    for (const job of page.docs) {
      const {path,generation} = job.data();
      const match = typeof path === 'string' &&
        /^users\/([^/]+)\/images\/profileImage\/profile_[a-zA-Z0-9]{20}\.jpg$/.exec(path);
      if (!match || !generation) throw Error('Invalid profile upload marker');
      try {
        const file = bucket.file(path,{generation});
        const [meta] = await file.getMetadata();
        if (String(meta.generation) === generation && meta.metadata?.profileUpload === 'pending-v1') {
          const user = await db.doc('users/'+match[1]).get();
          if (storageObjectPath(user.get('profileImageUrl'),bucket.name) !== path) {
            await file.delete({ignoreNotFound:true});
          }
        }
      } catch (error) {
        if (Number((error as {code?:number}).code) !== 404) {
          failed = true;
          continue;
        }
      }
      await job.ref.delete();
    }
    if (page.size < 100) break;
    page = await due.startAfter(page.docs[page.size-1]).get();
  }
  if (failed) throw Error('Profile upload cleanup pending');
}

// Personal imports write outside Firestore. A lease is created before the
// write and released afterwards. A terminated invocation cannot block erasure
// forever. The deadline follows processDocument's configured timeout.
export const documentImportSeconds=300;
export async function runAccountDocumentImport(uid:string,write:()=>Promise<void>, avatarId?:string) {
  const root=avatarId ? admin.firestore().collection('avatars').doc(avatarId) : undefined;
  const marker=(root ?? jobs().doc(uid)).collection('imports').doc();
  const index=process.env.PINECONE_INDEX || 'avatars-index';
  const admitted=await marker.firestore.runTransaction(async tx=>{
    if(await accountDeletionPending(tx,uid))return false;
    if (root) {
      const current=await tx.get(root);
      if (current.get('userId')!==uid || current.get('deleting')) return false;
    }
    tx.create(marker,{until:Date.now()+documentImportSeconds*1000});
    // Keep the destination after the lease expires, including when a provider
    // commits an upload but its reply never arrives. Global documents are separate.
    if(root)tx.set(root.collection('memorySources').doc('account-documents'),
      {uid,removeIndexes:FieldValue.arrayUnion(index)},{merge:true});
    else if(uid!=='global')tx.set(marker.parent.doc('personal-targets'),
      {indexes:FieldValue.arrayUnion(index)},{merge:true});
    return true;
  });
  if(!admitted)return false;
  try {
    await write();
    return true;
  } finally {
    await marker.delete();
  }
}

async function eraseAdVisitPage(uid:string,after?:string) {
  const db=admin.firestore();
  const visits=db.collectionGroup('visits').where('uid','==',uid).orderBy(FieldPath.documentId()).limit(100);
  return db.runTransaction(async tx=>{
    const page=await tx.get(after?visits.startAfter(db.doc(after)):visits);
    const own=page.docs.filter(visit=>visit.ref.parent.parent?.parent.path==='timelineAdPlacements');
    // Read every affected audience marker before anonymizing its source ticket.
    await eraseAdAudience(tx,uid,own);
    for(const visit of own){
      if(visit.get('billed')!==true)tx.delete(visit.ref);
      else {
        // Retain the delivery evidence without an account or individual listening history.
        const fields=['campaignId','host','creativeRevision','delivered','view','billed'];
        tx.set(visit.ref,Object.fromEntries(fields.filter(k=>visit.get(k)!=null).map(k=>[k,visit.get(k)])));
      }
    }
    return page.size===100?page.docs[99].ref.path:null;
  });
}

async function finishAccount(uid:string,erasePersonalData:boolean) {
  const db=admin.firestore();
  const imports=jobs().doc(uid).collection('imports');
  if(!(await imports.where('until','>',Date.now()).limit(1).get()).empty)throw Error('Document import pending');
  const targets=await imports.doc('personal-targets').get();
  await new PineconeService().deleteAccountImports(uid,targets.get('indexes') ?? []);
  await db.recursiveDelete(imports);
  await db.recursiveDelete(db.collection('timelineAdConsent').doc(uid));
  const profile=db.collection('users').doc(uid);
  if(erasePersonalData) await clearRemainingChats(profile);
  for(const key of ['avatars','ghostReveals','campaignInvitations','creatorLandingPages']) await db.recursiveDelete(profile.collection(key));
  if(erasePersonalData) {
    const pictures='users/'+uid+'/images/profileImage/';
    await deleteMatches(db.collection('pendingProfileUploads').where('path','>=',pictures).where('path','<',pictures+'\uf8ff'));
  }
  for(const key of ['campaignBookmarks','campaignDesignDrafts','campaignTranslationPreviews']) await db.recursiveDelete(db.collection(key).doc(uid));
  // Remove candidate copies and other administrators' bookmarks, leaving
  // campaign consents and billing records in their original collections.
  await deleteMatches(db.collection('campaignApplications').where('uid','==',uid));
  await deleteMatches(db.collection('campaignCandidatePool').where('item.ownerId','==',uid));
  // The same bookmark key can be reused by a transferred avatar. If it
  // changed while deleting the old account, retry against its current owner.
  const marks=db.collectionGroup('media').where('item.ownerId','==',uid).select().stream() as unknown as
    AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>;
  for await(const row of marks)if(row.ref.parent.parent?.parent.path==='campaignBookmarks')
    await row.ref.delete({lastUpdateTime:row.updateTime});
  await deleteMatches(db.collectionGroup('views').where('uid','==',uid),row=>row.ref.parent.parent?.parent.path==='ownerCampaigns');
  for(const [name,field] of [['notifications','userId'],['analytics','userId'],['ghostShareLinks','sender'],['avatarFactsQueue','user_id']]) {
    await deleteMatches(db.collection(name).where(field,'==',uid));
  }
  await deleteMatches(db.collectionGroup('messages').where('userId','==',uid),row=>row.ref.parent.parent?.parent.path==='chats');
  await db.recursiveDelete(db.collection('user_settings').doc(uid));
  await db.collection('campaignAdmins').doc(uid).delete();
  const bucket=admin.storage().bucket();
  for(const prefix of ['images/profileImage','uploads',...(erasePersonalData?['moments']:[])]) {
    await bucket.deleteFiles({prefix:'users/'+uid+'/'+prefix+'/'});
  }
  await bucket.deleteFiles({prefix:'analytics/'+uid+'/'});
  // The erasure marker prevents new holds. Only after file cleanup has
  // succeeded can we discard unused permits, object names and upload tokens.
  await db.recursiveDelete(db.collection('ownerStorage').doc(uid).collection('reservations'));
  if(erasePersonalData) await erasePrivateAccountData(profile);
  else await minimizeBillingProfile(profile,false);
}

// Retire the public snapshot and the signal watched by already open pages together.
// The tombstone drops the owner field. Queue each public translation cache
// in that same transaction so an interrupted cleanup still knows its path.
async function retireCreatorPages(uid:string) {
  const db=admin.firestore();
  const pending=jobs().doc(uid).collection('retiredLandingPages');
  const owned=db.collection('ownerCampaigns').where('creator','==',uid).orderBy(FieldPath.documentId())
    .select('pageKind','publishedRevision').limit(100);
  let query=owned;
  for(;;){
    const last=await db.runTransaction(async tx=>{
      const page=await tx.get(query);
      for(const doc of page.docs){
        if(doc.get('pageKind')!=='creator')continue;
        const revision=Number(doc.get('publishedRevision')||0)+1;
        tx.set(doc.ref,{published:false,status:'removed'});
        tx.set(db.collection('creatorLandingStatus').doc(doc.id),{state:'deleted',revision});
        tx.set(pending.doc(doc.id),{pending:true});
      }
      return page.size===100?page.docs[99]:null;
    });
    if(!last)break;
    query=owned.startAfter(last);
  }
  const queued=pending.select().stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>;
  for await(const row of queued){
    await db.recursiveDelete(db.collection('ownerCampaigns').doc(row.id).collection('landingTranslations'));
    await row.ref.delete();
  }
}

export const processAccountErasure = onDocumentWritten({document:'accountErasures/{uid}',region:'us-central1',
  timeoutSeconds:540,memory:'1GiB',secrets:['PINECONE_API_KEY'],retry:true}, async event=>{
  const snapshot=event.data?.after;
  if(!snapshot?.exists || snapshot.get('phase')==='done') return;
  const job=snapshot.ref, db=job.firestore, uid=event.params.uid;
  if(uid==='global' || uid!==job.id)return;
  const current=await job.get();
  if(current.get('step')!==snapshot.get('step')) return;
  const row=current.data()!;
  const erasePersonalData=row.erasePersonalData===true;
  // An older request can already be past authentication on its next retry.
  // Keep the step unchanged until that step has also completed successfully.
  if(row.uploadsRevoked!==true) await db.runTransaction(async tx=>{
    if((await tx.get(job)).get('step')===row.step) await revokeOwnerStorageWrites(tx,uid);
  });
  // Also cover jobs that were already beyond authentication when this code shipped.
  if(!row.pagesRetired)await retireCreatorPages(uid);
  let next:FirebaseFirestore.DocumentData;
  if(row.phase==='authentication') {
    // Older queued dashboard requests also need the delivery check. A console
    // deletion has already removed Auth and must continue to cleanup.
    try {
      const user=await admin.auth().getUser(uid);
      if(Date.parse(user.metadata.creationTime)>current.createTime!.toMillis())throw Error('Account identity changed');
      await protectAccountPurchases(uid);
      await checkPendingOrders(uid);
      await db.runTransaction(tx=>assertDeletableAccount(tx,uid));
      await admin.auth().deleteUser(uid);
    }
    catch(e) { if ((e as {code?:string}).code!=='auth/user-not-found') throw e; }
    next={phase:'avatars'};
  } else if(row.phase==='avatars') {
    let q=db.collection('avatars').orderBy(FieldPath.documentId()).limit(1);
    if(row.after) q=q.startAfter(row.after);
    const [avatar]=(await q.get()).docs;
    if(!avatar) next={phase:'profile'};
    else if(avatar.get('userId')===uid || avatar.get('deletionReceipt')===mediaKey([uid,avatar.id])) {
      await eraseOwnedAvatar(uid,avatar.id,{retainComments:!erasePersonalData});
      await eraseRetiredAvatarData(avatar.ref,uid,erasePersonalData);
      next=erasePersonalData ? {phase:'avatars',after:avatar.id} : {phase:'feeds',avatar:avatar.id};
    } else {
      const more=await clearAvatarActivities(avatar.ref,uid,row.activityAvatar===avatar.id?row:{});
      next=more?{phase:'avatars',...(row.after && {after:row.after}),activityAvatar:avatar.id,...more}:
        {phase:'feeds',avatar:avatar.id};
    }
  } else if(row.phase==='feeds') {
    const avatar=db.collection('avatars').doc(row.avatar);
    let q=avatar.collection('community').orderBy(FieldPath.documentId()).limit(1);
    if(row.afterFeed) q=q.startAfter(row.afterFeed);
    const [feed]=(await q.get()).docs;
    if(!feed) next={phase:'avatars',after:avatar.id};
    else {
      const progress=row.receiptFeed && row.receiptFeed!==feed.id ?
        {phase:'feeds',avatar:avatar.id,...(row.afterFeed && {afterFeed:row.afterFeed})} : row;
      if(!progress.afterReceipt && !await clearReactions(feed.ref,uid)) next=progress;
      else next=await clearTextPage(feed.ref,uid,progress,current.createTime!) ??
        {phase:'feeds',avatar:avatar.id,afterFeed:feed.id};
    }
  } else if(row.phase==='profile') {
    if (await checkLegacyAvatars(uid,true)) {
      next={phase:'avatars'};
    } else {
      const afterVisit=await eraseAdVisitPage(uid,row.afterVisit);
      if(afterVisit)next={phase:'profile',afterVisit};
      else {
        await finishAccount(uid,erasePersonalData);
        next={phase:'done',completedAt:FieldValue.serverTimestamp()};
      }
    }
  } else throw new Error('Unknown erasure phase.');
  await db.runTransaction(async tx=>{
    if((await tx.get(job)).get('step')===row.step) {
      if (next.phase==='done') await retainDeletedAccountRecords(tx,db,uid);
      tx.set(job,{...next,step:row.step+1,...(erasePersonalData && {erasePersonalData:true}),
        ...(next.phase!=='done' && {uploadsRevoked:true,pagesRetired:true})});
    }
  });
});

