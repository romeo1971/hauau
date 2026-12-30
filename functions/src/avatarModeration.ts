import * as admin from 'firebase-admin';
import {FieldPath,FieldValue} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {onDocumentWritten} from 'firebase-functions/v2/firestore';
import {assertCanParticipate,changeMemberBlock,memberRef} from './avatarAccess';
import {discussionScope} from './avatarCommunity';
import {commentName} from './commentNames';
import {readCommentHistory} from './commentNameHistory';
import {readDisputeContacts,recordAccess} from './deletedAccountRecords';
import {mediaKey,validMediaId} from './mediaPricing';
import {accountDeletionPending} from './stripeAccountOwner';
import {campaignRole} from './campaignCatalog';
import {commentAuthorRetiring,textReport} from './commentErasure';

const denied=()=>new HttpsError('permission-denied','Moderation unavailable.');

// Firestore does not delete subcollections with their parent. Most reports
// fit in the moderation transaction. Larger sets drain on the delete event.
async function removeReporters(tx:FirebaseFirestore.Transaction, ticket:FirebaseFirestore.DocumentReference) {
  const page=await tx.get(ticket.collection('reporters').select().limit(200));
  for(const marker of page.docs)tx.delete(marker.ref);
  return page.size===200;
}

export async function finishReportDeletion(ticket:FirebaseFirestore.DocumentReference) {
  let more=true;
  while(more){
    more=await ticket.firestore.runTransaction(async tx=>{
      // A retry of an old event must never touch a new report.
      if((await tx.get(ticket)).exists)return false;
      return removeReporters(tx,ticket);
    });
  }
}
export function legacyDigestMatches(uid:string,avatar:string,id:string,row:FirebaseFirestore.DocumentData,digest:string,replyIds:string[]) {
  const parent=row.parentCommentId || '';
  return (parent?['',parent,...replyIds]:['']).some(reply=>mediaKey([uid,avatar,id,row.comment,parent,reply])===digest);
}
async function legacyAuthor(tx:FirebaseFirestore.Transaction, avatar:FirebaseFirestore.DocumentSnapshot, comment:FirebaseFirestore.DocumentSnapshot, digest:string) {
  const row=comment.data();
  if (!row?.displayName || !digest) return null;
  const people=await tx.get(avatar.ref.firestore.collection('users').where('displayName','==',row.displayName).limit(30));
  const replies=row.parentCommentId?await tx.get(comment.ref.parent.where('parentCommentId','==',row.parentCommentId).select()):null;
  return people.docs.find(p=>legacyDigestMatches(p.id,avatar.id,comment.id,row,digest,replies?.docs.map(r=>r.id)??[]))?.id??null;
}
export async function removeFanActivity(tx:FirebaseFirestore.Transaction,avatar:FirebaseFirestore.DocumentReference,row:FirebaseFirestore.DocumentSnapshot,hold:boolean){
  if(row.get('state')==='approved'){
    tx.set(avatar.collection('fanFeeds').doc(row.get('feed')),{sequence:FieldValue.increment(1),count:FieldValue.increment(-1)},{merge:true});
  }
  const access=row.ref.collection('access').doc('state');
  if(hold)tx.set(access,{state:'held'});
  else tx.delete(access);
  tx.update(row.ref,{state:hold?'held':'removed',queue:FieldValue.delete(),publishedFeed:FieldValue.delete(),
    expires:hold?FieldValue.delete():Date.now(),...(!hold&&{thumb:FieldValue.delete()})});
}
type Tx = FirebaseFirestore.Transaction;
type Ref = FirebaseFirestore.DocumentReference;
type Snap = FirebaseFirestore.DocumentSnapshot;

async function deleteText(tx:Tx,feed:Ref,comment:Snap,archived:Ref,ticket:Ref,proof?:Snap) {
  const receipt=proof ?? await tx.get(feed.collection('receipts').doc(comment.id));
  await removeReporters(tx,ticket);
  if(comment.exists) {
    tx.delete(comment.ref);
    tx.set(feed,{comments:FieldValue.increment(-1)},{merge:true});
  }
  tx.delete(archived);
  tx.delete(feed.collection('authorChecks').doc(comment.id));
  // Only keep the retry proof. A delayed submission must not recreate text.
  if(receipt.exists) {
    const digest=receipt.get('digest');
    tx.set(receipt.ref,digest?{digest}:{deleted:true});
  }
  tx.delete(ticket);
}

// Same platform authority as account erasure. Campaign staff and avatar
// owners do not receive platform authority by virtue of their role.
export async function checkPlatformAdmin(tx:Tx,uid:string) {
  if(await accountDeletionPending(tx,uid))throw denied();
  const operator=await admin.auth().getUser(uid);
  if(operator.disabled || (operator.customClaims?.isAdmin!==true && await campaignRole(uid,tx)!=='principal'))
    throw denied();
}

function deletedPath(path:unknown, collection:string) {
  if(typeof path!=='string')throw denied();
  const parts=path.split('/');
  if(parts.length!==6 || parts[0]!=='avatars' || !validMediaId(parts[1]) || parts[2]!=='community' ||
     !/^(feed|post-[a-f0-9]{64})$/.test(parts[3]) || parts[4]!==collection || !/^[A-Za-z0-9]{20}$/.test(parts[5]))
    throw denied();
  return path;
}

async function manageDeletedText(db:FirebaseFirestore.Firestore,uid:string,data:FirebaseFirestore.DocumentData) {
  const collection=data.held===true?'heldComments':'threads';
  return db.runTransaction(async tx=>{
    await checkPlatformAdmin(tx,uid);
    if(data.action==='businessDeleted')return readDisputeContacts(tx,db,uid,data);
    if(data.action==='listDeleted') {
      let query=db.collectionGroup(collection).where('authorDeleted','==',true)
        .orderBy(FieldPath.documentId()).limit(26);
      if(data.after!=null)query=query.startAfter(deletedPath(data.after,collection));
      const page=await tx.get(query);
      const items=page.docs.slice(0,25).map(doc=>({
        path:deletedPath(doc.ref.path,collection),text:doc.get('comment')??'',
        displayName:commentName(doc.get('displayName')),
        createdAt:doc.get('createdAt')?.toMillis?.()??null,
        note:doc.get('adminNote')??'',version:doc.get('adminNoteVersion')??0,
      }));
      return {items,next:page.size>25?items[24].path:null};
    }
    const ref=db.doc(deletedPath(data.path,collection));
    const feed=ref.parent.parent!;
    const publicRef=feed.collection('threads').doc(ref.id);
    const archive=feed.collection('heldComments').doc(ref.id);
    const ticket=textReport(feed,ref.id);
    const [post,held,avatar,report]=await tx.getAll(publicRef,archive,feed.parent.parent!,ticket);
    const target=data.held===true?held:post;
    if(avatar.get('deleting') || !target.exists || target.get('authorDeleted')!==true || (post.exists && held.exists))
      throw denied();
    if(data.action==='historyDeleted') {
      const proof=await tx.get(feed.collection('receipts').doc(ref.id));
      const history=await readCommentHistory(tx,proof,data.after);
      if(history.reference)recordAccess(tx,db,uid,history.reference,'history');
      return history;
    }
    const version=target.get('adminNoteVersion')??0;
    if(data.version!==version)throw new HttpsError('aborted','Comment changed.');
    if(data.action==='deleteDeleted') {
      await deleteText(tx,feed,post,archive,ticket);
      return {ok:true};
    }
    if(data.action!=='noteDeleted' || typeof data.note!=='string' || data.note.trim().length>1200)
      throw new HttpsError('invalid-argument','Invalid note.');
    const note=data.note.trim();
    tx.update(ref,{adminNote:note || FieldValue.delete(),adminNoteVersion:version+1});
    if(report.exists)tx.update(ticket,{adminNote:note || FieldValue.delete()});
    return {ok:true,version:version+1};
  });
}

export const moderateAvatar=onCall({region:'us-central1'},async({auth,data})=>{
  if(!auth || auth.token.firebase?.sign_in_provider==='anonymous')throw denied();
  const uid=auth.uid, {avatarId,kind,id,action}=data??{};
  if(['listDeleted','noteDeleted','deleteDeleted','historyDeleted','businessDeleted'].includes(action))
    return manageDeletedText(admin.firestore(),uid,data);
  if(!validMediaId(avatarId)||!validMediaId(id)||!['text','video'].includes(kind))throw denied();
  const db=admin.firestore(),ref=db.collection('avatars').doc(avatarId);
  const scope=kind==='text'?discussionScope(data):'feed';
  const feed=ref.collection('community').doc(scope);
  const target=kind==='text'?feed.collection('threads').doc(id):ref.collection('fanVideos').doc(id);
  const ticket=kind==='text'?textReport(feed,id):ref.collection('commentReports').doc('video-'+id);
  await db.runTransaction(async tx=>{
    const [avatar,comment,report,receipt]=await tx.getAll(ref,target,ticket,
      ...(kind==='text'?[feed.collection('receipts').doc(id)]:[]));
    if(!avatar.exists||avatar.get('deleting'))throw denied();
    if(kind==='text' && (comment.get('authorDeleted')===true || report.get('authorDeleted')===true ||
        await commentAuthorRetiring(tx,receipt)))throw denied();
    if(action==='report'){
      await assertCanParticipate(tx,avatar,uid);
      if(!comment.exists)throw denied();
      const marker=ticket.collection('reporters').doc(uid);
      if((await tx.get(marker)).exists)return;
      let author:string|null;
      let name=comment.get('name') || '';
      const circleId=kind==='text'?data.circleId:comment.get('circleId');
      let circleTitle:string|null=null,postTitle:string|null=null;
      if(circleId){
        const index=kind==='text'?data.index:comment.get('index'),revision=kind==='text'?data.revision:comment.get('revision');
        const post=await (await import('./circles')).fanPostAccess(tx,avatar,uid,circleId,index,revision);
        postTitle=post.title;
        circleTitle=(await tx.get(ref.collection('circles').doc(circleId))).get('title')??null;
      }
      if(kind==='video'){
        if(comment.get('state')!=='approved'||comment.get('owner')!==avatar.get('userId'))throw denied();
        author=comment.get('sender');
      }else{
        if((await tx.get(feed)).get('visible')===false)throw denied();
        author=receipt.get('uid')??await legacyAuthor(tx,avatar,comment,receipt.get('digest'));
        name=commentName(author?(await tx.get(db.doc('users/'+author))).get('displayName'):null);
        if(author && !receipt.get('uid'))tx.set(receipt.ref,{uid:author},{merge:true});
        if(!author && receipt.get('digest')){
          const check=feed.collection('authorChecks').doc(id);
          if(!(await tx.get(check)).exists)tx.create(check,{comment:comment.get('comment'),parentCommentId:comment.get('parentCommentId')??'',cursor:null});
        }
      }
      tx.create(marker,{uid,at:FieldValue.serverTimestamp()});
      tx.set(ticket,{id,kind,author:author??null,circleTitle,postTitle,name,
        excerpt:comment.get(kind==='text'?'comment':'title')||'',circleId:kind==='text'?data.circleId??null:comment.get('circleId')??null,
        revision:kind==='text'?data.revision??null:comment.get('revision')??null,
        index:kind==='text'?data.index??null:comment.get('index')??null,status:report.get('status')??'open',at:FieldValue.serverTimestamp()},{merge:true});
      return;
    }
    if(avatar.get('userId')!==uid||await accountDeletionPending(tx,uid))throw denied();
    if(!report.exists){
      if(action==='delete' && !comment.exists)return;
      throw denied();
    }
    const status=report.get('status');
    if(status==='deleted' && (action!=='delete' || comment.exists))throw denied();
    const archived=feed.collection('heldComments').doc(id);
    if(action==='block'||action==='unblock'){
      const author=report.get('author');
      if(!validMediaId(author))throw new HttpsError('failed-precondition','Original account could not be verified.');
      await changeMemberBlock(tx,avatar,author,action==='block',uid);
      tx.set(memberRef(avatar,author),{moderated:true,name:report.get('name')||author},{merge:true});
      return;
    }
    if(action==='restore' && status==='held'){
      if(kind==='text'){
        const held=await tx.get(archived);
        if(!held.exists)throw denied();
        tx.set(target,held.data()!);tx.delete(archived);
        tx.set(feed,{comments:FieldValue.increment(1)},{merge:true});
      }else{
        if(comment.get('state')!=='held')throw denied();
        if(comment.get('circleId')){
          const c=await tx.get(ref.collection('circles').doc(comment.get('circleId')));
          if(!c.get('active')||c.get('revision')!==comment.get('revision')||c.get('posts')?.[comment.get('index')]?.version!==comment.get('version'))throw denied();
        }
        tx.update(target,{state:'approved',publishedFeed:comment.get('feed'),queue:mediaKey([uid,'approved'])});
        tx.set(target.collection('access').doc('state'),{state:'approved'});
        tx.set(ref.collection('fanFeeds').doc(comment.get('feed')),{sequence:FieldValue.increment(1),count:FieldValue.increment(1)},{merge:true});
      }
      tx.update(ticket,{status:'restored'});return;
    }
    if(action!=='hold'&&action!=='delete')throw denied();
    if(status==='held'&&action==='hold')return;
    if(kind==='text' && action==='delete')return deleteText(tx,feed,comment,archived,ticket,receipt);
    if(action==='delete')await removeReporters(tx,ticket);
    if(kind==='text'){
      if(comment.exists){
        if(action==='hold')tx.set(archived,comment.data()!);
        tx.delete(target);tx.set(feed,{comments:FieldValue.increment(-1)},{merge:true});
      }
    }else if(comment.exists)await removeFanActivity(tx,ref,comment,action==='hold');
    if(action==='delete')tx.delete(ticket);
    else tx.update(ticket,{status:'held'});
  });
  return {ok:true};
});

// Older receipts did not carry a UID. A renamed account or duplicate display names
// can still be resolved against the original digest without attributing another user's message to them.
export const resolveReportedAuthor=onDocumentWritten({document:'avatars/{aid}/community/{scope}/authorChecks/{id}',region:'us-central1',retry:true},async event=>{
  const check=event.data?.after;
  if(!check?.exists)return;
  const {aid,id}=event.params, feed=check.ref.parent.parent!;
  const receipt=feed.collection('receipts').doc(id);
  const ticket=textReport(feed,id);
  const proof=await receipt.get();
  if(proof.get('authorDeleted'))return;
  const replies=check.get('parentCommentId')?(await feed.collection('receipts').select().get()).docs.map(r=>r.id):[];
  const accounts=await admin.auth().listUsers(100,check.get('cursor')??undefined);
  const author=accounts.users.find(user=>legacyDigestMatches(user.uid,aid,id,check.data()!,proof.get('digest'),replies));
  await check.ref.firestore.runTransaction(async tx=>{
    const [current,report,original]=await tx.getAll(check.ref,ticket,receipt);
    if(!current.exists || current.get('cursor')!==check.get('cursor'))return;
    if(!report.exists || !original.exists || original.get('uid') || original.get('authorDeleted')){tx.delete(check.ref);return;}
    if(author){
      const person=await tx.get(feed.firestore.doc('users/'+author.uid));
      tx.update(receipt,{uid:author.uid});tx.update(ticket,{author:author.uid,name:commentName(person.get('displayName'))});
    }
    if(author || !accounts.pageToken)tx.delete(check.ref);
    else tx.update(check.ref,{cursor:accounts.pageToken});
  });
});

