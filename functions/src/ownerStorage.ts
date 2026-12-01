import * as admin from 'firebase-admin';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {onObjectDeleted,onObjectFinalized} from 'firebase-functions/v2/storage';
import {createHash} from 'node:crypto';
import {billingUntil} from './premiumGift';

const freeBytes=250_000_000;
export function activeStorageSubscription(data?:FirebaseFirestore.DocumentData, now=Date.now()) {
  return (data?.plan==='month'||data?.plan==='year') && Number.isSafeInteger(data?.paidUntil) && data!.paidUntil>now;
}
export async function ownerHasPremium(tx:FirebaseFirestore.Transaction, uid:string) {
  return activeStorageSubscription((await tx.get(store(uid))).data());
}
export function galleryCapacity(data?:FirebaseFirestore.DocumentData, now=Date.now()) {
  if(!activeStorageSubscription(data,now))return freeBytes;
  return data!.plan==='year' && billingUntil(data)>now ? 10_000_000_000 : 5_000_000_000;
}
const store=(uid:string)=>admin.firestore().collection('ownerStorage').doc(uid);
const hash=(path:string)=>createHash('sha256').update(path).digest('hex');
const fileRef=(key:string)=>admin.firestore().collection('ownerStorageObjects').doc(key);
const validId=(id:unknown):id is string=>typeof id==='string'&&id.length>0&&id.length<=512&&!id.includes('/')&&id!=='.'&&id!=='..';
const fields=admin.firestore.FieldValue;

function scope(path:string){
  const parts=path.split('/');
  if(!parts.every(validId))return;
  if(parts[0]==='avatars' && parts.length>=3)return {avatarId:parts[1],uid:''};
  if(parts[0]==='users' && parts[2]==='uploads' && parts.length>=4)return {avatarId:'',uid:parts[1]};
  return undefined;
}

type ObjectVersion={path:string; generation:string; size:number; deleted:boolean; claim?:string};
// Finalize/delete notifications can arrive out of order, including during the initial inventory.
async function observeObjects(uid:string, files:ObjectVersion[]) {
  if(!files.length)return;
  const root=store(uid);
  const entries=files.map(file=>{
    const key=hash(file.path);
    return {file,item:fileRef(key),hold:root.collection('reservations').doc(key)};
  });
  await root.firestore.runTransaction(async tx=>{
    const snapshots=await tx.getAll(...entries.flatMap(({file,item,hold})=>file.claim?[item,hold]:[item]));
    const current=new Map(snapshots.map(doc=>[doc.ref.path,doc]));
    const changes=new Map<string,number>();
    for(const {file,item,hold} of entries) {
      const old=current.get(item.path)!;
      if(old.exists) {
        const saved=BigInt(old.get('generation')), incoming=BigInt(file.generation);
        if(saved>incoming || (saved===incoming && (old.get('deleted')||!file.deleted)))continue;
        const owner=old.get('uid');
        changes.set(owner,(changes.get(owner)??0)-old.get('bytes'));
      }
      const bytes=file.deleted?0:file.size;
      changes.set(uid,(changes.get(uid)??0)+bytes);
      tx.set(item,{uid,path:file.path,generation:file.generation,bytes,deleted:file.deleted});
      const claim=current.get(hold.path);
      if(!file.deleted && claim?.exists && file.claim===claim.get('token') && file.size===claim.get('size'))tx.delete(hold);
    }
    for(const [owner,delta] of changes) if(delta)tx.set(store(owner),{bytes:fields.increment(delta)},{merge:true});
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
          [{path:file.name,generation:String(m.generation),size:Number(m.size),deleted:false,claim:String(m.metadata?.storageToken??'')}];
      }));
      page=next?.pageToken;
    }while(page);
  }
  await root.set({initialized:true},{merge:true});
  return root.get();
}

async function recordObject(event:{data:{bucket:string;name:string;generation?:string|number;size?:string|number;metadata?:Record<string,string>}},deleted:boolean){
  const {name,generation,size,metadata,bucket}=event.data, owner=scope(name);
  if(!owner||!generation||admin.storage().bucket().name!==bucket)return;
  let uid=owner.uid;
  if(!uid){
    const [avatar,known]=await Promise.all([admin.firestore().collection('avatars').doc(owner.avatarId).get(),fileRef(hash(name)).get()]);
    uid=avatar.get('userId')||known.get('uid')||'';
    if(!uid && metadata?.storageOwner && validId(metadata.storageOwner)){
      const legacy=await admin.firestore().doc('users/'+metadata.storageOwner+'/avatars/'+owner.avatarId).get();
      if(legacy.get('userId')===metadata.storageOwner)uid=metadata.storageOwner;
    }
  }
  if(uid) await observeObjects(uid,[{path:name,generation:String(generation),size:Number(size??0),deleted,claim:metadata?.storageToken}]);
}
export const ownerObjectFinalized=onObjectFinalized({region:'us-central1',retry:true},e=>recordObject(e,false));
export const ownerObjectDeleted=onObjectDeleted({region:'us-central1',retry:true},e=>recordObject(e,true));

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
  await storageUsage(uid);
  // A lost client releases its reservation after resumable uploads have expired.
  const expired=await reservations.where('until','<=',Date.now()).get();
  for(const doc of expired.docs){
    const file=admin.storage().bucket().file(doc.get('path'));
    try{
      const [m]=await file.getMetadata();
      await observeObjects(uid,[{path:file.name,generation:String(m.generation),size:Number(m.size),deleted:false,claim:String(m.metadata?.storageToken??'')}]);
    }catch(e){if((e as {code?:number}).code!==404)throw e;}
    await root.firestore.runTransaction(async tx=>{
      const old=await tx.get(doc.ref);
      if(old.exists && old.get('until')===doc.get('until'))tx.delete(doc.ref);
    });
  }
  return root.firestore.runTransaction(async tx=>{
    if(avatar){
      const primary=await tx.get(avatar);
      const account=primary.exists?primary:await tx.get(admin.firestore().doc('users/'+uid+'/avatars/'+avatar.id));
      if(account.get('userId')!==uid||account.get('deleting')===true)throw new HttpsError('permission-denied','Avatar ownership changed.');
    }
    const [usage,original,prior]=await tx.getAll(root,item,ref);
    const active=await tx.get(reservations);
    const intent=job?await tx.get(job):undefined;
    if(job && (!intent?.exists||intent.get('ownerUid')!==uid||intent.get('state')!=='pending'||
        (revision?!(intent.get('paths') as unknown[])?.includes(path):intent.get('storagePath')!==path||intent.get('byteLength')!==size)))
      throw new HttpsError('failed-precondition','Upload reservation changed.');
    if(prior.exists && prior.get('size')!==size)throw new HttpsError('aborted','Upload already reserved.');
    const already=Number(original.get('bytes')??0);
    const additional=Math.max(0,size-already);
    const reserved=active.docs.reduce((sum,d)=>sum+(d.id===key?0:d.get('additional')),0);
    if(additional>0 && Number(usage.get('bytes')??0)+reserved+additional>galleryCapacity(usage.data()))
      throw new HttpsError('resource-exhausted','Storage quota reached.');
    const token:string=prior.get('token')??root.collection('tokens').doc().id;
    const now=Date.now(),writeUntil=admin.firestore.Timestamp.fromMillis(now+60*60*1000);
    tx.set(ref,{path,size,additional,token,uid,ownerUid:uid,writeUntil,until:now+8*86400000});
    // Force conflicting simultaneous reservations for different new files to retry.
    tx.set(root,{reservationRevision:fields.increment(1)},{merge:true});
    if(job){
      const permit={path,size,token,writeUntil};
      if(revision)tx.update(job,{['storagePermits.'+key]:permit});
      else tx.update(job,{storagePermit:permit});
    }
    return {key,token};
  });
});
