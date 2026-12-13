import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions/v1';
import {FieldPath, FieldValue} from 'firebase-admin/firestore';
import {onDocumentWritten} from 'firebase-functions/v2/firestore';
import {HttpsError, onCall} from 'firebase-functions/v2/https';
import {campaignRole} from './campaignCatalog';
import {eraseOwnedAvatar, removeChatMemory} from './avatarDeletion';
import {removeFanActivity} from './avatarModeration';
import {commentName, originalTarget} from './commentNames';
import {mediaKey} from './mediaPricing';

type Ref = FirebaseFirestore.DocumentReference;
type Query = FirebaseFirestore.Query;
const jobs = () => admin.firestore().collection('accountErasures');
async function enqueue(uid: string) {
  const ref = jobs().doc(uid);
  await ref.firestore.runTransaction(async tx => {
    if ((await tx.get(ref)).exists) return;
    const profile = await tx.get(ref.firestore.doc('users/'+uid));
    tx.create(ref, {phase:'authentication', step:0, commentDisplayName:commentName(profile.get('displayName'))});
  });
}

// The dashboard confirms the immutable UID returned by lookup, even if an email is reassigned.
export const manageAccountErasure = onCall({region:'us-central1'}, async ({auth,data}) => {
  const operator=auth?await admin.auth().getUser(auth.uid):null;
  if (!operator || operator.disabled || (operator.customClaims?.isAdmin !== true && await campaignRole(operator.uid) !== 'principal')) {
    throw new HttpsError('permission-denied','Plattformadministrator erforderlich.');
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
  await enqueue(person.uid);
  return {state:'pending'};
});

// Firebase Console single-user deletions also enter the same retryable cleanup.
export const onHauauAccountDeleted = functions.region('us-central1').runWith({failurePolicy:true})
  .auth.user().onDelete(async user => {
    if (user.providerData.length || user.email || user.phoneNumber) await enqueue(user.uid);
  });

async function deleteMatches(query:Query, keep:(row:FirebaseFirestore.QueryDocumentSnapshot)=>boolean = ()=>true) {
  const stream=query.select().stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>;
  for await (const row of stream) if (keep(row)) await row.ref.firestore.recursiveDelete(row.ref);
}

async function clearReactions(feed:Ref,uid:string) {
  const viewer=feed.collection('viewers').doc(uid);
  for (const heart of (await viewer.collection('hearts').select().get()).docs) {
    await feed.firestore.runTransaction(async tx=>{
      const target=heart.id==='entry'?feed:feed.collection('threads').doc(heart.id);
      const [old,post]=await tx.getAll(heart.ref,target);
      if (!old.exists) return;
      if (post.exists && post.get('hearts')>0) tx.update(target,{hearts:FieldValue.increment(-1)});
      tx.delete(heart.ref);
    });
  }
  await viewer.delete();
}

async function retainTextPage(feed:Ref,uid:string,displayName:string,after:string | undefined) {
  const avatar=feed.parent.parent!;
  let page=feed.collection('receipts').orderBy(FieldPath.documentId()).select('uid','authorDeleted').limit(75);
  if(after) page=page.startAfter(after);
  const receipts=await page.get();
  const candidates=receipts.docs.filter(r=>!r.get('authorDeleted') && (!r.get('uid') || r.get('uid')===uid));
  if(candidates.length) await feed.firestore.runTransaction(async tx=>{
    const docs=await tx.getAll(...candidates.flatMap(r=>[
      r.ref,feed.collection('threads').doc(r.id),feed.collection('heldComments').doc(r.id),
    ]),{fieldMask:['uid','authorDeleted','digest','replyTo','comment','parentCommentId']});
    const rows=candidates.map(({id},i)=>{
      const proof=docs[3*i], post=docs[3*i+1], archive=docs[3*i+2];
      const row=post.exists?post:archive;
      const ticket=avatar.collection('commentReports').doc((feed.id==='feed'?'':feed.id+'-')+'text-'+id);
      let target:string|undefined=proof.get('replyTo');
      if(!target && row.exists && (!proof.get('uid') || row.get('parentCommentId'))) {
        target=originalTarget(uid,avatar.id,row,proof.get('digest'),[]);
      }
      return {proof,row,ticket,target};
    }).filter(({proof})=>proof.exists && !proof.get('authorDeleted') && (!proof.get('uid') || proof.get('uid')===uid));

    // Legacy nested replies bound the target only in the digest. Share one
    // paged pass over possible target IDs across all unresolved rows here.
    let pending=rows.filter(r=>r.row.exists && r.row.get('parentCommentId') &&
        r.proof.get('digest') && r.target===undefined);
    let cursor:string|undefined;
    while(pending.length) {
      const ids=feed.collection('receipts').orderBy(FieldPath.documentId()).select().limit(100);
      const batch=await tx.get(cursor?ids.startAfter(cursor):ids);
      const hints=batch.docs.map(d=>d.id);
      for(const r of pending) r.target=originalTarget(uid,avatar.id,r.row,r.proof.get('digest'),hints);
      if(batch.size<100) break;
      pending=pending.filter(r=>r.target===undefined);
      cursor=batch.docs[99].id;
    }

    const owned=rows.filter(({proof,row,target})=>proof.get('uid')===uid ||
        (row.exists && target!==undefined && !proof.get('replyTo')));
    if(!owned.length) return;
    const reports=await tx.getAll(...owned.map(r=>r.ticket),{fieldMask:['status']});
    for(const [i,{proof,row,ticket,target}] of owned.entries()) {
      if(row.exists) {
        tx.update(row.ref,{displayName,authorDeleted:true,profileName:FieldValue.delete(),replyToName:FieldValue.delete()});
        if(reports[i].exists) tx.update(ticket,{name:displayName,author:null,authorDeleted:true});
      }
      const replyTo=target===undefined?undefined:target || row.get('parentCommentId');
      // Keep attribution private and stable even for identical display names.
      tx.set(proof.ref,{authorDeleted:true,authorKey:mediaKey(['account',avatar.id,uid]),
        ...(proof.get('digest') && {digest:proof.get('digest')}),...(replyTo && {replyTo})});
      tx.delete(feed.collection('authorChecks').doc(proof.id));
    }
  });
  return receipts.size===75?receipts.docs[74].id:null;
}

async function clearAvatarActivities(avatar:Ref,uid:string) {
  const db=avatar.firestore;
  for (const row of (await avatar.collection('fanVideos').where('sender','==',uid).get()).docs) {
    await db.runTransaction(async tx=>{
      const current=await tx.get(row.ref);
      if(current.exists && current.get('sender')===uid) await removeFanActivity(tx,avatar,current,false);
    });
    for (const dir of ['fanUploads','fanMedia']) {
      await admin.storage().bucket().file([dir,avatar.id,row.id].join('/')).delete({ignoreNotFound:true});
    }
    await db.recursiveDelete(row.ref);
  }
  for(const ticket of (await avatar.collection('commentReports').get()).docs) {
    if(ticket.get('author')===uid && (ticket.get('kind')!=='text' || ticket.get('status')==='deleted')) await db.recursiveDelete(ticket.ref);
    else {
      const marker=ticket.ref.collection('reporters').doc(uid);
      await db.runTransaction(async tx=>{
        if(!(await tx.get(marker)).exists)return;
        const [current,reporters]=await Promise.all([tx.get(ticket.ref),tx.get(marker.parent.limit(2))]);
        tx.delete(marker);
        if(current.get('kind')!=='text' && current.get('status')==='open' && reporters.size===1)tx.delete(ticket.ref);
      });
    }
  }
  for(const circle of await avatar.collection('circles').listDocuments()) {
    await db.recursiveDelete(circle.collection('members').doc(uid));
  }
  const chat=db.collection('avatarUserChats').doc(uid+'_'+avatar.id);
  const messages=await chat.collection('messages').limit(1).select().get();
  const facts=db.collection('avatarFactsQueue').where('user_id','==',uid);
  const history=db.collection('users').doc(uid).collection('avatars').doc(avatar.id);
  const hasFacts=(await facts.where('avatar_id','==',avatar.id).limit(1).select().get()).size>0;
  if((await chat.get()).exists || !messages.empty || hasFacts || (await history.listCollections()).length) {
    await removeChatMemory(uid,avatar.id);
  }
  await db.recursiveDelete(chat);
  await db.recursiveDelete(history);
  await db.recursiveDelete(avatar.collection('avatarMembers').doc(uid));
  await avatar.collection('accessAttempts').doc(uid).delete();
  const key=mediaKey(['account',avatar.id,uid]);
  await db.recursiveDelete(db.collection('ghostShareSources').doc(mediaKey([avatar.id,uid])));
  await db.collection('ghostShareVisits').doc(key).delete();
  await deleteMatches(db.collection('ghostShareVisits').where('account','==',key));
}

async function finishAccount(uid:string) {
  const db=admin.firestore();
  const profile=db.collection('users').doc(uid);
  for(const key of ['avatars','ghostReveals','campaignInvitations','creatorLandingPages']) await db.recursiveDelete(profile.collection(key));
  for(const key of ['campaignBookmarks','campaignDesignDrafts','campaignTranslationPreviews']) await db.recursiveDelete(db.collection(key).doc(uid));
  const creatorPages=await db.collection('ownerCampaigns').where('creator','==',uid).get();
  for(const page of creatorPages.docs){
    if(page.get('pageKind')==='creator') await page.ref.set({published:false,status:'removed'});
  }
  await deleteMatches(db.collectionGroup('views').where('uid','==',uid),row=>row.ref.parent.parent?.parent.path==='ownerCampaigns');
  for(const [name,field] of [['notifications','userId'],['analytics','userId'],['ghostShareLinks','sender'],['avatarFactsQueue','user_id']]) {
    await deleteMatches(db.collection(name).where(field,'==',uid));
  }
  await deleteMatches(db.collectionGroup('messages').where('userId','==',uid),row=>row.ref.parent.parent?.parent.path==='chats');
  await db.recursiveDelete(db.collection('user_settings').doc(uid));
  await db.collection('campaignAdmins').doc(uid).delete();
  const bucket=admin.storage().bucket();
  for(const prefix of ['images/profileImage','uploads']) await bucket.deleteFiles({prefix:'users/'+uid+'/'+prefix+'/'});
  await bucket.deleteFiles({prefix:'analytics/'+uid+'/'});
  // Keep the balances and payment-provider bindings that settlement still reads at this path.
  // Receipts and other business records in subcollections retain their original references.
  await db.runTransaction(async tx=>{
    const person=await tx.get(profile);
    if(!person.exists)return;
    const fields=['walletVersion','stripeCustomerId','stripeConnectAccountId','stripeDirectChargeAccountId',
      'stripeConnectStatus','payoutsEnabled','isSeller','pendingEarnings','totalEarnings','credits','creditsPurchased',
      'creditsSpent','creditsEarned','creditsRemainder','redeemableCredits','creditsFrozen','payoutsFrozen',
      'pendingWithdrawal','sellerDebtCents','musicReserveSurplusMicros','creditsPurchasedRemainder',
      'creditsSpentRemainder','creditsEarnedRemainder','sellerDisconnectRequested','sellerDisconnectRequestedAt','sellerDisconnecting'];
    const business=Object.fromEntries(fields.filter(k=>person.get(k)!=null).map(k=>[k,person.get(k)]));
    if(fields.some(k=>k!=='walletVersion' && !!business[k]))tx.set(profile,business);
    else tx.delete(profile);
  });
}

export const processAccountErasure = onDocumentWritten({document:'accountErasures/{uid}',region:'us-central1',
  timeoutSeconds:540,memory:'1GiB',secrets:['PINECONE_API_KEY'],retry:true}, async event=>{
  const snapshot=event.data?.after;
  if(!snapshot?.exists || snapshot.get('phase')==='done') return;
  const job=snapshot.ref, db=job.firestore, uid=event.params.uid;
  const current=await job.get();
  if(current.get('step')!==snapshot.get('step')) return;
  const row=current.data()!;
  const displayName=row.commentDisplayName ?? commentName((await db.doc('users/'+uid).get()).get('displayName'));
  let next:FirebaseFirestore.DocumentData;
  if(row.phase==='authentication') {
    try { await admin.auth().deleteUser(uid); }
    catch(e) { if ((e as {code?:string}).code!=='auth/user-not-found') throw e; }
    next={phase:'avatars'};
  } else if(row.phase==='avatars') {
    let q=db.collection('avatars').orderBy(FieldPath.documentId()).limit(1);
    if(row.after) q=q.startAfter(row.after);
    const [avatar]=(await q.get()).docs;
    if(!avatar) next={phase:'profile'};
    else if(avatar.get('userId')===uid || avatar.get('deletionReceipt')===mediaKey([uid,avatar.id])) {
      await eraseOwnedAvatar(uid,avatar.id,{retainComments:true});
      await deleteMatches(db.collection('slugs').where('avatarId','==',avatar.id));
      const users=db.collection('users').where('favoriteAvatarIds','array-contains',avatar.id).select();
      for await(const favorite of users.stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>) {
        await favorite.ref.update({favoriteAvatarIds:FieldValue.arrayRemove(avatar.id)});
      }
      next={phase:'feeds',avatar:avatar.id};
    } else {
      await clearAvatarActivities(avatar.ref,uid);
      next={phase:'feeds',avatar:avatar.id};
    }
  } else if(row.phase==='feeds') {
    const avatar=db.collection('avatars').doc(row.avatar);
    let q=avatar.collection('community').orderBy(FieldPath.documentId()).limit(1);
    if(row.afterFeed) q=q.startAfter(row.afterFeed);
    const [feed]=(await q.get()).docs;
    if(!feed) next={phase:'avatars',after:avatar.id};
    else {
      if(!row.afterReceipt) await clearReactions(feed.ref,uid);
      const afterReceipt=await retainTextPage(feed.ref,uid,displayName,row.afterReceipt);
      next=afterReceipt?{...row,afterReceipt}:{phase:'feeds',avatar:avatar.id,afterFeed:feed.id};
    }
  } else if(row.phase==='profile') {
    await finishAccount(uid);
    next={phase:'done',completedAt:FieldValue.serverTimestamp()};
  } else throw new Error('Unknown erasure phase.');
  await db.runTransaction(async tx=>{
    if((await tx.get(job)).get('step')===row.step) {
      tx.set(job,{...next,step:row.step+1,...(next.phase!=='done' && {commentDisplayName:displayName})});
    }
  });
});

