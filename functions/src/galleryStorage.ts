import * as admin from 'firebase-admin';
import {FieldValue} from 'firebase-admin/firestore';
import {HttpsError, onCall} from 'firebase-functions/v2/https';
import {allocateTier,freeBytes,StorageTier,tierUsage} from './galleryStorageTier';
import {fileRef,hash,storageUsage} from './ownerStorage';
import {storageObjectPath} from './mediaDeletion';
import {profileStoragePatch} from './profileStorageTier';

const collections=['images','videos','audios','documents'];
const validId=(id:unknown):id is string=>typeof id==='string' && id.length>0 && id.length<=512 &&
  !id.includes('/') && id!=='.' && id!=='..';
type Doc=FirebaseFirestore.DocumentSnapshot;
type Tx=FirebaseFirestore.Transaction;
type Ref=FirebaseFirestore.DocumentReference;
type MediaGroup={path:string; rows:Doc[]};
const conflict=()=>new HttpsError('aborted','Gallery changed. Refresh the selection.');
const denied=()=>new HttpsError('permission-denied','Gallery unavailable.');
const tierOf=(doc:Doc):StorageTier=>doc.get('storageTier')==='premium'?'premium':'basic';

function pathOf(row:Doc,uid:string) {
  const avatar=row.ref.parent.parent!;
  const bucket=admin.app().options.storageBucket??'';
  const raw=row.get('storagePath');
  const source=bucket && storageObjectPath(row.get('url'),bucket);
  const path=(bucket && storageObjectPath(raw,bucket)) || raw || source;
  if(typeof path!=='string' || (source && path!==source) || !path.split('/').every(validId))return;
  if(path.startsWith('avatars/'+avatar.id+'/')||path.startsWith('users/'+uid+'/uploads/'))return path;
  return undefined;
}

async function groups(avatar:Ref,uid:string,tx?:Tx) {
  const pages=await Promise.all(collections.map(name=>{
    const query=avatar.collection(name).select('storagePath','url','storageTier','storageTierOwner');
    return tx ? tx.get(query) : query.get();
  }));
  const files=new Map<string,MediaGroup>();
  for(const page of pages)for(const row of page.docs){
    const path=pathOf(row,uid);
    if(!path)continue;
    if(!files.has(path))files.set(path,{path,rows:[]});
    files.get(path)!.rows.push(row);
  }
  return [...files.values()];
}

async function inventory(tx:Tx,files:MediaGroup[],uid:string) {
  const objects=new Map<string,Doc>();
  for(let i=0;i<files.length;i+=200){
    const batch=files.slice(i,i+200);
    const docs=await tx.getAll(...batch.map(file=>fileRef(hash(file.path))));
    docs.forEach((doc,index)=>{
      const path=batch[index].path;
      if(doc.get('uid')===uid && doc.get('path')===path && !doc.get('deleted') &&
          Number.isSafeInteger(doc.get('bytes')) && doc.get('bytes')>=0)objects.set(path,doc);
    });
  }
  return objects;
}

// Only classifications change. No object is moved, copied or renamed, so
// checkout references and the owner's existing downloads remain valid.
function writeTiers(tx:Tx,usage:Doc,avatars:Doc[],items:{file:MediaGroup;object:Doc;tier:StorageTier}[]){
  let delta=0;
  const links=new Map<string,{url:string;storageTier:StorageTier}[]>();
  for(const {file,object,tier} of items){
    if(tierOf(object)!==tier){
      delta+=tier==='premium'?object.get('bytes'):-object.get('bytes');
      tx.update(object.ref,{storageTier:tier});
    }
    for(const row of file.rows){
      tx.update(row.ref,{storageTier:tier,storageTierOwner:usage.id});
      const id=row.ref.parent.parent!.id;
      if(!links.has(id))links.set(id,[]);
      if(typeof row.get('url')==='string')links.get(id)!.push({url:row.get('url'),storageTier:tier});
    }
  }
  if(items.length){
    const premiumBytes=Number(usage.get('premiumBytes')??0)+delta;
    if(premiumBytes<0||premiumBytes>Number(usage.get('bytes')??0))throw conflict();
    tx.update(usage.ref,{premiumBytes,storageTierRevision:FieldValue.increment(1)});
    for(const avatar of avatars){
      const changed=links.get(avatar.id);
      if(!changed)continue;
      const patch=profileStoragePatch(avatar,changed);
      if(patch)tx.update(avatar.ref,patch);
    }
    tx.set(usage.ref.firestore.doc('publicAvatarDirectory/changes'),{revision:FieldValue.serverTimestamp()},{merge:true});
  }
  return delta;
}

// Accounts predating separate quotas: retain older files in Basic. Only
// unassigned originals are eligible. Explicit choices survive retries.
export async function classifyLegacyGallery(usage:Doc) {
  if(!usage.get('initialized') || tierUsage(usage).basicBytes<=freeBytes)return;
  const db=usage.ref.firestore,uid=usage.id;
  const avatars=await db.collection('avatars').where('userId','==',uid).select('deleting').get();
  const byPath=new Map<string,MediaGroup>();
  for(const avatar of avatars.docs)if(!avatar.get('deleting')){
    for(const file of await groups(avatar.ref,uid)){
      const existing=byPath.get(file.path);
      if(existing)existing.rows.push(...file.rows);
      else byPath.set(file.path,file);
    }
  }
  const candidates=[...byPath.values()].filter(file=>file.rows.every(d=>!d.get('storageTier')));
  candidates.sort((a,b)=>b.rows[0].createTime!.toMillis()-a.rows[0].createTime!.toMillis() ||
    a.path.localeCompare(b.path));
  for(let i=0;i<candidates.length;i+=80){
    const batch=candidates.slice(i,i+80);
    const parents=new Map(batch.flatMap(file=>file.rows.map(r=>[r.ref.parent.parent!.id,r.ref.parent.parent!] as const)));
    const done=await db.runTransaction(async tx=>{
      const [current,erase,...profiles]=await tx.getAll(usage.ref,db.doc('accountErasures/'+uid),...parents.values());
      let excess=tierUsage(current).basicBytes-freeBytes;
      if(erase.exists || excess<=0)return true;
      if(profiles.some(a=>a.get('userId')!==uid||a.get('deleting')))throw conflict();
      const refs=batch.flatMap(file=>file.rows.map(row=>row.ref));
      const rows=await tx.getAll(...refs,{fieldMask:['storagePath','url','storageTier']});
      const objects=await inventory(tx,batch,uid);
      const changes:{file:MediaGroup;object:Doc;tier:StorageTier}[]=[];
      let offset=0;
      for(const file of batch){
        const currentRows=rows.slice(offset,offset+file.rows.length);
        offset+=file.rows.length;
        const object=objects.get(file.path);
        if(currentRows.some(row=>!row.exists||pathOf(row,uid)!==file.path||row.get('storageTier')))continue;
        if(!object)continue;
        changes.push({file:{...file,rows:currentRows},object,tier:'premium'});
        if(tierOf(object)==='basic')excess-=object.get('bytes');
        if(excess<=0)break;
      }
      writeTiers(tx,current,profiles,changes);
      return excess<=0;
    });
    if(done)return;
  }
}

export const manageGalleryStorage=onCall({region:'us-central1',timeoutSeconds:300},async req=>{
  const uid=req.auth?.uid;
  if(!uid)throw new HttpsError('unauthenticated','Sign in.');
  const {action,expectedUserId,avatarId,collection,mediaId,tier,storagePath,currentTier}=req.data??{};
  if(expectedUserId!==uid)throw denied();
  if(!validId(avatarId) || !['status','assign'].includes(action) || (action==='assign'&&
      (!collections.includes(collection)||!validId(mediaId)||!['basic','premium'].includes(tier)||
        typeof storagePath!=='string'||!['basic','premium'].includes(currentTier))))
    throw new HttpsError('invalid-argument','Invalid gallery selection.');
  const db=admin.firestore(),ref=db.collection('avatars').doc(avatarId),erase=db.doc('accountErasures/'+uid);
  function check(avatar:Doc,erasure:Doc){
    if(erasure.exists||avatar.get('userId')!==uid||avatar.get('deleting'))throw denied();
  }
  const [owner,erasure]=await db.getAll(ref,erase,{fieldMask:['userId','deleting']});
  check(owner,erasure);
  const root=await storageUsage(uid);
  await classifyLegacyGallery(root);
  return db.runTransaction(async tx=>{
    const [avatar,deletion,usage]=await tx.getAll(ref,erase,root.ref);
    check(avatar,deletion);
    if(!usage.get('initialized'))throw conflict();
    const totals=tierUsage(usage);
    const files=await groups(ref,uid,tx);
    const objects=await inventory(tx,files,uid);
    if(action==='assign'){
      const file=files.find(f=>f.path===storagePath && f.rows.some(r=>r.id===mediaId && r.ref.parent.id===collection));
      const object=objects.get(storagePath);
      if(!file||!object)throw conflict();
      const previous=tierOf(object);
      if(previous!==tier || file.rows.some(r=>tierOf(r)!==tier)){
        if(previous!==tier && previous!==currentTier)throw conflict();
        const profiles=[avatar];
        const rows=[...file.rows];
        // Legacy user uploads can be shared by multiple avatars of this
        // account. Never move a physical object without updating its aliases.
        if(file.path.startsWith('users/')){
          const all=await tx.get(db.collection('avatars').where('userId','==',uid));
          for(const other of all.docs){
            if(other.id===avatar.id||other.get('deleting'))continue;
            const alias=(await groups(other.ref,uid,tx)).find(f=>f.path===file.path);
            if(alias){profiles.push(other);rows.push(...alias.rows);}
          }
        }
        const holds=await tx.get(root.ref.collection('reservations'));
        if(holds.docs.some(h=>h.id===object.id && h.get('writeUntil')?.toMillis()>Date.now()))throw conflict();
        if(tier==='premium'&&!totals.paidUntil)throw new HttpsError('failed-precondition','Premium inactive.');
        if(previous!==tier)allocateTier(usage,holds.docs,object.get('bytes'),tier);
        const delta=writeTiers(tx,usage,profiles,[{file:{path:file.path,rows},object,tier}]);
        totals.premiumBytes+=delta;
        totals.basicBytes-=delta;
        totals.storageTierRevision++;
      }
    }
    const items:Record<string,{tier:StorageTier;storagePath:string;bytes:number;locked:boolean}>={};
    for(const file of files){
      const object=objects.get(file.path);
      for(const row of file.rows){
        const assigned=action==='assign'&&file.path===storagePath?tier:tierOf(row);
        items[row.ref.parent.id+'/'+row.id]={tier:assigned,storagePath:file.path,
          bytes:object?.get('bytes')??0,locked:assigned==='premium' && !totals.paidUntil};
      }
    }
    return {...totals,items};
  });
});

// Legacy media can predate the first gallery visit. Walk existing account
// inventories in bounded pages via the daily maintenance job.
export async function reconcileGalleryTiers(){
  const db=admin.firestore(),cursor=db.doc('maintenance/galleryTiers');
  const last=await cursor.get();
  const base=db.collection('ownerStorage').where('bytes','>',freeBytes).orderBy('bytes')
    .orderBy(admin.firestore.FieldPath.documentId()).limit(50);
  const page=await (last.exists?base.startAfter(last.get('bytes'),last.get('id')):base).get();
  for(const usage of page.docs)await classifyLegacyGallery(usage);
  const tail=page.docs[page.size-1];
  if(page.size===50)await cursor.set({bytes:tail.get('bytes'),id:tail.id});
  else if(last.exists)await cursor.delete();
}
