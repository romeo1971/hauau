import * as admin from 'firebase-admin';
import {FieldValue as fields, Timestamp} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {onObjectDeleted,onObjectFinalized} from 'firebase-functions/v2/storage';
import {createHash} from 'node:crypto';
import {billingUntil} from './premiumGift';
import {activeStorageSubscription,allocateTier,StorageTier} from './galleryStorageTier';
export {activeStorageSubscription,galleryCapacity} from './galleryStorageTier';
import {mediaKey} from './mediaPricing';

export async function ownerHasPremium(tx:FirebaseFirestore.Transaction, uid:string) {
  return activeStorageSubscription((await tx.get(store(uid))).data());
}
const store=(uid:string)=>admin.firestore().collection('ownerStorage').doc(uid);
export const hash=(path:string)=>createHash('sha256').update(path).digest('hex');
export const fileRef=(key:string)=>admin.firestore().collection('ownerStorageObjects').doc(key);
const validId=(id:unknown):id is string=>typeof id==='string'&&id.length>0&&id.length<=512&&!id.includes('/')&&id!=='.'&&id!=='..';

// Storage rules must spend their two document reads on ownership and the
// permit (or on canonical and legacy ownership). Revoke all copies in the
// transaction that creates accountErasures/{uid}. Finalization can consume
// the quota hold while a gallery or revision job still carries a permit.
export async function revokeOwnerStorageWrites(tx:FirebaseFirestore.Transaction,uid:string) {
  const root=store(uid), db=root.firestore;
  const changes: [FirebaseFirestore.DocumentReference,FirebaseFirestore.DocumentData][]=[];
  async function collect(query:FirebaseFirestore.Query, inspect:(row:FirebaseFirestore.QueryDocumentSnapshot)=>void) {
    const batch=query.limit(100);
    let page=await tx.get(batch);
    for (;;) {
      page.docs.forEach(inspect);
      if(page.size<100)return;
      page=await tx.get(batch.startAfter(page.docs[page.size-1]));
    }
  }
  function pending(group:string,field:string) {
    const jobs=db.collectionGroup(group).where('ownerUid','==',uid).where('state','==','pending');
    return collect(jobs.select(field),row=>{
      if(row.ref.parent.parent?.parent.path==='avatars' && row.get(field)) {
        changes.push([row.ref,{[field]:fields.delete()}]);
      }
    });
  }
  await Promise.all([
    collect(db.doc('users/'+uid).collection('avatars').where('userId','==',uid).select('id','deleting'),row=>{
      if(row.id===row.get('id') && row.get('deleting')!==true)changes.push([row.ref,{deleting:true}]);
    }),
    collect(root.collection('reservations').where('writeUntil','>',Timestamp.now()).select('writeUntil'),row=>{
      // Keep quota and token for late finalization and inventory accounting.
      changes.push([row.ref,{writeUntil:Timestamp.fromMillis(0)}]);
    }),
    pending('galleryUploads','storagePermit'),
    pending('mediaRevisionJobs','storagePermits'),
  ]);
  for(const [ref,patch] of changes)tx.update(ref,patch);
}

function scope(path:string){
  const parts=path.split('/');
  if(!parts.every(validId))return;
  if(parts[0]==='avatars' && parts.length>=3)return {avatarId:parts[1],uid:''};
  if(parts[0]==='users' && parts[2]==='uploads' && parts.length>=4)return {avatarId:'',uid:parts[1]};
  return undefined;
}

// Once personal erasure is committed, its marker supersedes the generation
// records used to reject out-of-order Storage events. Keep paid entitlements.
export async function eraseOwnerStorageInventory(uid:string) {
  const root=store(uid), db=root.firestore;
  const objects=db.collection('ownerStorageObjects').where('uid','==',uid).select().limit(100);
  for (;;) {
    const complete=await db.runTransaction(async tx=>{
      if ((await tx.get(db.doc('accountErasures/'+uid))).get('erasePersonalData')!==true) return true;
      const page=await tx.get(objects);
      if (page.size<100) {
        const usage=await tx.get(root);
        // A complimentary storage term carries no payment entitlement.
        // Old paid terms predate billingUntil, so use the same fallback as billing.
        if (usage.get('subscriptionId') || billingUntil(usage.data())>0) {
          const keys=['subscriptionId','billingUntil','paidUntil','giftUntil','plan'];
          tx.set(root,Object.fromEntries(keys.filter(k=>usage.get(k)!=null).map(k=>[k,usage.get(k)])));
        } else if (usage.exists) tx.delete(root);
      }
      for (const row of page.docs) tx.delete(row.ref);
      return page.size<100;
    });
    if (complete) return;
  }
}

type ObjectVersion={path:string; generation:string; size:number; deleted:boolean; claim?:string; heroReplacement?:boolean; timeCreated?:Date|string};
// Finalize/delete notifications can arrive out of order, including during the initial inventory.
async function observeObjects(uid:string, files:ObjectVersion[]) {
  if(!files.length)return;
  const root=store(uid);
  const entries=files.map(file=>{
    const key=hash(file.path);
    return {file,item:fileRef(key),hold:root.collection('reservations').doc(key)};
  });
  return root.firestore.runTransaction(async tx=>{
    const [erasure,...snapshots]=await tx.getAll(root.firestore.doc('accountErasures/'+uid),
      ...entries.flatMap(({file,item,hold})=>file.claim||file.deleted?[item,hold]:[item]));
    if (erasure.get('erasePersonalData')===true) return erasure.get('phase') as string;
    const current=new Map(snapshots.map(doc=>[doc.ref.path,doc]));
    const changes=new Map<string,number>();
    const premiumChanges=new Map<string,number>();
    for(const {file,item,hold} of entries) {
      const old=current.get(item.path)!,claim=current.get(hold.path);
      const saved=old.exists?BigInt(old.get('generation')):undefined,incoming=BigInt(file.generation);
      if(saved!==undefined && saved>incoming)continue;
      const first=saved!==incoming;
      const issuedAt=claim?.get('issuedAt')??claim?.updateTime;
      // Both notifications may arrive after renewal of the same token.
      const created=typeof file.timeCreated==='string'?Date.parse(file.timeCreated):file.timeCreated?.getTime();
      const eligible=claim?.exists && (created===undefined
        ? !claim.get('renewedToken')
        : created>=Math.floor(issuedAt.toMillis()));
      // A deletion can be the first proof of a completed upload. If its
      // metadata is missing, the late finalize may release only the exact
      // reservation that existed at deletion, never a later reuse of the path.
      const sameUpload=claim?.exists && file.claim && file.claim===claim.get('token') &&
        file.path===claim.get('path') && (file.size===claim.get('size') || claim.get('heroReplacement'));
      const matched=eligible && sameUpload && file.size===claim.get('size') &&
        (!claim.get('heroReplacement') || file.heroReplacement) &&
        (first || old.get('pendingHoldVersion')?.isEqual(issuedAt));
      if(matched)tx.delete(hold);
      if(!first && (old.get('deleted')||!file.deleted)){
        // A replay can also retire a path left by an older deletion handler.
        if(old.get('deleted') && old.get('path')!==undefined)tx.update(item,{path:fields.delete()});
        continue;
      }
      if(old.exists) {
        const owner=old.get('uid');
        changes.set(owner,(changes.get(owner)??0)-old.get('bytes'));
        if(old.get('storageTier')==='premium')
          premiumChanges.set(owner,(premiumChanges.get(owner)??0)-old.get('bytes'));
      }
      const bytes=file.deleted?0:file.size;
      changes.set(uid,(changes.get(uid)??0)+bytes);
      // A renewal may share a token with a delayed generation. Its allocation
      // still applies, but only a matching generation can release the new hold.
      const premium=!file.deleted && (sameUpload ? claim!.get('storageTier')==='premium'
        : old.get('uid')===uid && old.get('storageTier')==='premium');
      if(!matched && claim?.exists && claim.get('path')===file.path){
        // Replacing a file reserves only the growth. If the preceding object
        // disappears meanwhile, the remainder must be reserved again.
        const sameTier=premium===(claim.get('storageTier')==='premium');
        const additional=Math.max(0,claim.get('size')-(sameTier?bytes:0));
        if(additional!==claim.get('additional'))tx.update(hold,{additional});
      }
      if(premium)premiumChanges.set(uid,(premiumChanges.get(uid)??0)+bytes);
      tx.set(item,{uid,...(!file.deleted && {path:file.path,storageTier:premium?'premium':'basic'}),generation:file.generation,bytes,deleted:file.deleted,
        ...(first && file.deleted && eligible && !matched && {pendingHoldVersion:issuedAt})});
    }
    for(const [owner,delta] of changes){
      const premium=premiumChanges.get(owner)??0;
      if(delta||premium)tx.set(store(owner),{bytes:fields.increment(delta),
        ...(premium && {premiumBytes:fields.increment(premium)}),
        storageTierRevision:fields.increment(1)},{merge:true});
    }
    return undefined;
  });
}

export async function storageUsage(uid:string){
  const root=store(uid);
  const existing=await root.get();
  if(existing.get('initialized'))return existing;
  const [current,legacy]=await Promise.all([
    admin.firestore().collection('avatars').where('userId','==',uid).select().get(),
    admin.firestore().collection('users').doc(uid).collection('avatars').where('userId','==',uid).select().get(),
  ]);
  const avatars=new Set(current.docs.map(d=>d.id));
  for(const d of legacy.docs){
    if(avatars.has(d.id))continue;
    const canonical=await admin.firestore().collection('avatars').doc(d.id).get();
    if(!canonical.exists)avatars.add(d.id);
  }
  const bucket=admin.storage().bucket();
  for(const prefix of ['users/'+uid+'/uploads/',...Array.from(avatars,id=>'avatars/'+id+'/')]){
    let page: string|undefined;
    do{
      const [files,next]=await bucket.getFiles({prefix,autoPaginate:false,maxResults:100,pageToken:page});
      await observeObjects(uid,files.flatMap(file=>{
        const m=file.metadata;
        return !scope(file.name)||!m.generation||m.size==null ? [] :
          [{path:file.name,generation:String(m.generation),size:Number(m.size),deleted:false,
            claim:String(m.metadata?.storageToken??''),heroReplacement:!!m.metadata?.heroSourceMd5,timeCreated:m.timeCreated}];
      }));
      page=next?.pageToken;
    }while(page);
  }
  await root.firestore.runTransaction(async tx=>{
    if ((await tx.get(root.firestore.doc('accountErasures/'+uid))).get('erasePersonalData')!==true) {
      tx.set(root,{initialized:true},{merge:true});
    }
  });
  return root.get();
}

async function recordObject(event:{data:{bucket:string;name:string;generation?:string|number;size?:string|number;metadata?:Record<string,string>;timeCreated?:Date|string}},deleted:boolean){
  const {name,generation,size,metadata,bucket}=event.data, owner=scope(name);
  if(!generation||admin.storage().bucket().name!==bucket)return;
  const db=admin.firestore();
  const discard=()=>admin.storage().bucket().file(name,{generation}).delete({ignoreNotFound:true});
  // A client upload or server-side buyer copy can finish after the account
  // sweep. Only release the event's generation in the user's private tree.
  const personal=!deleted && /^(?:users\/([^/]+)\/(?:images\/profileImage|moments)|analytics\/([^/]+))\/.+/.exec(name);
  if (personal) {
    const uid=personal[1]||personal[2];
    if (!validId(uid)) return;
    const erased=await db.runTransaction(async tx=>{
      if ((await tx.get(db.doc('accountErasures/'+uid))).get('erasePersonalData')===true) return true;
      if (metadata?.profileUpload === 'pending-v1' &&
          /^users\/[^/]+\/images\/profileImage\/profile_[a-zA-Z0-9]{20}\.jpg$/.test(name)) {
        tx.set(db.collection('pendingProfileUploads').doc(hash(JSON.stringify([name,String(generation)]))),
          {path:name,generation:String(generation),observedAt:fields.serverTimestamp()});
      }
      return false;
    });
    if (erased) await discard();
    return;
  }
  if(!owner)return;
  let uid=owner.uid;
  let retiredAvatar=false;
  if(!uid){
    const avatar=await db.collection('avatars').doc(owner.avatarId).get();
    uid=avatar.get('userId')||(await fileRef(hash(name)).get()).get('uid')||'';
    if(!uid && metadata?.storageOwner && validId(metadata.storageOwner)){
      if (!avatar.exists) {
        const legacy=await db.doc('users/'+metadata.storageOwner+'/avatars/'+owner.avatarId).get();
        if(legacy.get('userId')===metadata.storageOwner)uid=metadata.storageOwner;
      } else if (!deleted && avatar.get('deletionReceipt')===mediaKey([metadata.storageOwner,owner.avatarId]) &&
          (await db.doc('accountErasures/'+metadata.storageOwner).get()).get('erasePersonalData')===true) {
        await discard();
      }
    }
    retiredAvatar=!!uid && !avatar.get('userId') && avatar.get('deletionReceipt')===mediaKey([uid,owner.avatarId]);
  }
  if(!uid)return;
  const phase=await observeObjects(uid,[{path:name,generation:String(generation),size:Number(size??0),deleted,
    claim:size==null?undefined:metadata?.storageToken,heroReplacement:!!metadata?.heroSourceMd5,timeCreated:event.data.timeCreated}]);
  // Shared seller uploads can still be needed to secure other buyers'
  // copies until the avatar phase has finished. The profile step sweeps them.
  if(!deleted && phase && (retiredAvatar || (owner.uid && ['profile','done'].includes(phase)))) await discard();
}
export const ownerObjectFinalized=onObjectFinalized({region:'us-central1',retry:true},e=>recordObject(e,false));
export const ownerObjectDeleted=onObjectDeleted({region:'us-central1',retry:true},e=>recordObject(e,true));

// The pending Hero is replaced at the same path. Its initial finalization
// may already have consumed the original reservation or may still be queued.
export async function reserveHeroReplacement(tx:FirebaseFirestore.Transaction,uid:string,path:string,size:number,token:string) {
  const root=store(uid),key=hash(path),holds=root.collection('reservations');
  const [usage,original,erasure]=await tx.getAll(root,fileRef(key),root.firestore.doc('accountErasures/'+uid));
  if(erasure.exists) throw new HttpsError('permission-denied','Upload unavailable.');
  const active=await tx.get(holds);
  const hold=active.docs.find(d=>d.id===key);
  if(!usage.get('initialized') || (original.exists && original.get('uid')!==uid) || (hold && hold.get('token')!==token))
    throw new HttpsError('aborted','Hero reservation changed.');
  const additional=Math.max(0,size-Number(original.get('bytes')??0));
  const storageTier=allocateTier(usage,active.docs.filter(d=>d.id!==key),additional,
    hold?.get('storageTier') ?? original.get('storageTier'));
  if(!hold && !additional)return;
  tx.set(holds.doc(key),{path,size,additional,storageTier,token,uid,ownerUid:uid,issuedAt:fields.serverTimestamp(),
    heroReplacement:true,renewedToken:hold?.get('heroReplacement')===true,
    writeUntil:Timestamp.now(),
    until:Date.now()+8*86400000});
  tx.set(root,{reservationRevision:fields.increment(1)},{merge:true});
}

export const reserveOwnerStorage=onCall({region:'us-central1',timeoutSeconds:300},async req=>{
  const uid=req.auth?.uid;
  if(!uid)throw new HttpsError('unauthenticated','Sign in.');
  const {path,size,mediaId,revision}=req.data??{};
  const owner=typeof path==='string' && path.length<=1024?scope(path):null;
  if(!owner||owner.uid&&owner.uid!==uid||!Number.isSafeInteger(size)||size<0||size>=50*1024*1024||
      mediaId!=null&&!validId(mediaId)||revision!=null&&!validId(revision))throw new HttpsError('invalid-argument','Invalid upload.');
  const root=store(uid),key=hash(path),item=fileRef(key),reservations=root.collection('reservations'),ref=reservations.doc(key);
  const avatar=owner.avatarId?admin.firestore().collection('avatars').doc(owner.avatarId):null;
  const job=revision?avatar?.collection('mediaRevisionJobs').doc(revision):
    mediaId?avatar?.collection('galleryUploads').doc(mediaId):null;
  // Skip inventory and expired-permit reconciliation for a retired account.
  // The transaction below still checks the marker to close races with erasure.
  if ((await root.firestore.doc('accountErasures/'+uid).get()).exists) {
    throw new HttpsError('permission-denied','Upload unavailable.');
  }
  await storageUsage(uid);
  // A lost client releases its reservation after resumable uploads have expired.
  const expired=await reservations.where('until','<=',Date.now()).get();
  for(const doc of expired.docs){
    const file=admin.storage().bucket().file(doc.get('path'));
    try{
      const [m]=await file.getMetadata();
      await observeObjects(uid,[{path:file.name,generation:String(m.generation),size:Number(m.size),deleted:false,
        claim:String(m.metadata?.storageToken??''),heroReplacement:!!m.metadata?.heroSourceMd5,timeCreated:m.timeCreated}]);
    }catch(e){if((e as {code?:number}).code!==404)throw e;}
    await root.firestore.runTransaction(async tx=>{
      const old=await tx.get(doc.ref);
      if(old.exists && old.get('until')===doc.get('until'))tx.delete(doc.ref);
    });
  }
  return root.firestore.runTransaction(async tx=>{
    let hasProfile=false;
    if(avatar){
      const primary=await tx.get(avatar);
      hasProfile=primary.exists;
      const account=primary.exists?primary:await tx.get(admin.firestore().doc('users/'+uid+'/avatars/'+avatar.id));
      if(account.get('userId')!==uid || account.get('deleting')===true || (!hasProfile && account.get('id')!==avatar.id))
        throw new HttpsError('permission-denied','Avatar ownership changed.');
    }
    const [usage,original,prior]=await tx.getAll(root,item,ref);
    const active=await tx.get(reservations);
    const intent=job?await tx.get(job):undefined;
    if(job && (!intent?.exists||intent.get('ownerUid')!==uid||intent.get('state')!=='pending'||
        (revision?!(intent.get('paths') as unknown[])?.includes(path):intent.get('storagePath')!==path||intent.get('byteLength')!==size)))
      throw new HttpsError('failed-precondition','Upload reservation changed.');
    const hero=intent?.get('convertHero')===true && !revision;
    if ((hero && !hasProfile) || (await tx.get(root.firestore.doc('accountErasures/'+uid))).exists)
      throw new HttpsError('permission-denied','Upload unavailable.');
    if(hero && (intent?.get('heroLease') || intent?.get('heroResult') || intent?.get('heroOutput')))
      throw new HttpsError('aborted','Hero already transferred.');
    if(prior.exists && prior.get('size')!==size)throw new HttpsError('aborted','Upload already reserved.');
    const already=Number(original.get('bytes')??0);
    const additional=Math.max(0,size-already);
    let preferred:StorageTier|undefined=prior.get('storageTier') ?? original.get('storageTier');
    if(revision && avatar && intent && ['images','videos','documents'].includes(intent.get('collection')) && validId(intent.get('documentId'))){
      const source=await tx.get(avatar.collection(intent.get('collection')).doc(intent.get('documentId')));
      // A replacement keeps its source allocation, including when a Basic
      // account has Premium capacity available for brand new files.
      if(source.exists){
        const tier=source.get('storageTier')==='premium'?'premium':'basic';
        if(preferred && preferred!==tier)throw new HttpsError('aborted','File allocation changed.');
        preferred=tier;
      }
    }
    if(preferred==='premium'&&!activeStorageSubscription(usage.data()))throw new HttpsError('failed-precondition','Premium media locked.');
    const storageTier=allocateTier(usage,active.docs.filter(d=>d.id!==key),additional,preferred);
    const token:string=(hero ? intent?.get('storagePermit.token') : null)??prior.get('token')??root.collection('tokens').doc().id;
    const now=Date.now(),writeUntil=Timestamp.fromMillis(now+60*60*1000);
    const renewedToken=token===prior.get('token') || (hero && token===intent?.get('storagePermit.token'));
    tx.set(ref,{path,size,additional,storageTier,token,uid,ownerUid:uid,renewedToken,
      issuedAt:fields.serverTimestamp(),writeUntil,until:now+8*86400000});
    // Force conflicting simultaneous reservations for different new files to retry.
    tx.set(root,{reservationRevision:fields.increment(1)},{merge:true});
    if(job){
      const permit={path,size,token,writeUntil,storageTier};
      if(revision)tx.update(job,{['storagePermits.'+key]:permit});
      else tx.update(job,{storagePermit:permit});
    }
    return {key,token};
  });
});
