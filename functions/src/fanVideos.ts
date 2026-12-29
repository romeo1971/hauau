import * as admin from 'firebase-admin';
import {requirePrincipal} from './campaignCatalog';
import {FieldValue,FieldPath} from 'firebase-admin/firestore';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {onSchedule} from 'firebase-functions/v2/scheduler';
import {createDecipheriv} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,readFile,writeFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import ffmpeg from 'ffmpeg-static';
import {validMediaId,mediaKey} from './mediaPricing';
import {fanPostAccess} from './circles';
import {assertCanParticipate} from './avatarAccess';
import {inspectTrackFile} from './trackDuration';

type Tx=FirebaseFirestore.Transaction;
type Doc=FirebaseFirestore.DocumentSnapshot;
type Ref=FirebaseFirestore.DocumentReference;
const db=()=>admin.firestore();
const bucket=()=>admin.storage().bucket();
const policy=()=>db().doc('campaignSettings/fanVideos');
const del=FieldValue.delete;
const day=86400000, chunkSize=2*1024*1024;
const denied=()=>new HttpsError('permission-denied','Fan video unavailable.');
const invalid=()=>new HttpsError('invalid-argument','Invalid fan video.');
const inRange=(n:unknown,max:number)=>typeof n==='number' && Number.isSafeInteger(n) && n>0 && n<=max;
const run=promisify(execFile);
const settings=(doc:Doc)=>({seconds:doc.get('seconds')??7,days:doc.get('days')??14});
export async function fanVideoSettings(data:any,uid:string) {
  return db().runTransaction(async tx=>{
    const doc=await tx.get(policy()),old=settings(doc);
    if(data.action==='setFanVideoSettings'){
      await requirePrincipal(tx,uid);
      if(!inRange(data.seconds,600)||!inRange(data.days,365)||old.seconds!==data.previous?.seconds||old.days!==data.previous?.days)throw invalid();
      tx.set(doc.ref,{seconds:data.seconds,days:data.days});
      return {seconds:data.seconds,days:data.days};
    }
    return old;
  });
}
async function scope(tx:Tx,avatar:Doc,uid:string,data:any){
  await assertCanParticipate(tx,avatar,uid);
  if(data.circleId==null){
    if(data.index!=null||data.revision!=null)throw invalid();
    return {feed:mediaKey([avatar.get('userId'),'avatar']),circleId:null,index:null,revision:null,version:null,title:null};
  }
  const post=await fanPostAccess(tx,avatar,uid,data.circleId,data.index,data.revision);
  return {feed:mediaKey([avatar.get('userId'),data.circleId,data.revision,String(data.index),post.version]),
    circleId:data.circleId,index:data.index,revision:data.revision,version:post.version,title:post.title};
}
function owner(avatar:Doc,row:Doc,uid:string) {
  return avatar.exists && !avatar.get('deleting') && avatar.get('userId')===uid && row.get('owner')===uid;
}
function summary(row:Doc,thumbnail:boolean){
  const r=row.data()!;
  return {id:row.id,state:r.state,name:r.name,duration:r.duration??0,title:r.title,circleId:r.circleId,index:r.index,
    ...(thumbnail && {thumb:r.thumb??null})};
}
async function browse(tx:Tx,avatar:Doc,uid:string,data:any){
  const ref=avatar.ref.collection('fanVideos');
  let q:FirebaseFirestore.Query;
  let change:Record<string,unknown>={};
  if(data.action==='review'){
    await assertCanParticipate(tx,avatar,uid);
    if(!avatar.exists||avatar.get('userId')!==uid||avatar.get('deleting'))throw denied();
    q=ref.where('queue','==',mediaKey([uid,data.approved===true?'approved':'pending']));
  }else if(data.action==='mine'){
    await assertCanParticipate(tx,avatar,uid);
    q=ref.where('sender','==',uid);
  }else{
    const target=await scope(tx,avatar,uid,data);
    const signal=await tx.get(avatar.ref.collection('fanFeeds').doc(target.feed));
    change={feed:target.feed,sequence:signal.get('sequence')??0};
    q=ref.where('publishedFeed','==',target.feed);
  }
  q=q.orderBy(FieldPath.documentId());
  if(data.after!=null){if(!validMediaId(data.after))throw invalid();q=q.startAfter(data.after);}
  const page=await tx.get(q.limit(25));
  return {...change,items:page.docs.slice(0,24).map(d=>summary(d,data.action!=='mine')),after:page.size>24?page.docs[23].id:null};
}
const uploadPath=(ref:Ref)=>'fanUploads/'+ref.parent.parent!.id+'/'+ref.id;
const videoPath=(ref:Ref)=>'fanMedia/'+ref.parent.parent!.id+'/'+ref.id;
async function erase(ref:Ref){
  await Promise.all([uploadPath(ref),videoPath(ref)].map(p=>bucket().file(p).delete({ignoreNotFound:true})));
  await ref.update({expires:del()});
}
async function finish(ref:Ref,avatarRef:Ref,uid:string){
  const row=await ref.get();
  if(row.get('sender')!==uid)throw denied();
  if(row.get('state')!=='uploading'){
    if(['pending','approved'].includes(row.get('state'))){
      await bucket().file(uploadPath(ref)).delete({ignoreNotFound:true});
      return {state:row.get('state')};
    }
    throw denied();
  }
  const source=bucket().file(uploadPath(ref)),target=bucket().file(videoPath(ref));
  const [metadata]=await source.getMetadata();
  if(Number(metadata.size)!==row.get('size')+16 || Number(metadata.size)>=50*1024*1024+16)throw invalid();
  const dir=await mkdtemp(join(tmpdir(),'hauau-fan-'));
  const input=join(dir,'input'),output=join(dir,'clip.mp4'),cover=join(dir,'cover.jpg');
  try{
    const [ciphertext]=await bucket().file(source.name,{generation:metadata.generation}).download();
    const decipher=createDecipheriv('aes-256-gcm',Buffer.from(row.get('key'),'base64'),Buffer.from(row.get('iv'),'base64'));
    decipher.setAuthTag(ciphertext.subarray(-16));
    await writeFile(input,Buffer.concat([decipher.update(ciphertext.subarray(0,-16)),decipher.final()]));
    const duration=await inspectTrackFile(input,true,true);
    if(duration>settings(await policy().get()).seconds*1000)throw new HttpsError('invalid-argument','Video too long.');
    if(!ffmpeg)throw new Error('Missing encoder');
    const args=['-nostdin','-v','error','-xerror','-max_alloc','67108864','-protocol_whitelist','file','-format_whitelist','mov,matroska,webm,avi,mpeg,mpegts,asf','-threads','2','-i',input];
    await run(ffmpeg,[...args,'-map','0:V:0','-map','0:a:0?','-map_metadata','-1','-map_chapters','-1','-vf',
      "fps=30,scale='min(720,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",'-c:v','libx264','-pix_fmt','yuv420p','-threads','2','-preset','veryfast',
      '-c:a','aac','-movflags','faststart',output,'-map','0:V:0','-frames:v','1','-vf','scale=120:214:force_original_aspect_ratio=decrease',cover],
      {timeout:170000,maxBuffer:262144});
    const thumb=(await readFile(cover)).toString('base64'),length=(await stat(output)).size;
    // Concurrent retries may perform the conversion, but only one may install the object.
    try{await bucket().upload(output,{destination:target.name,metadata:{contentType:'video/mp4',cacheControl:'private,no-store'},
      preconditionOpts:{ifGenerationMatch:0}});}catch(e){if(Number((e as any).code)!==412)throw e;}
    await db().runTransaction(async tx=>{
      const [current,avatar,config]=await tx.getAll(ref,avatarRef,policy());
      await assertCanParticipate(tx,avatar,uid);
      if(current.get('state')==='pending'||current.get('state')==='approved')return;
      if(current.get('state')!=='uploading'||current.get('expires')<=Date.now()||current.get('owner')!==avatar.get('userId'))throw denied();
      await scope(tx,avatar,uid,current.data());
      const limits=settings(config);
      if(duration>limits.seconds*1000)throw invalid();
      tx.update(ref,{state:'pending',duration,thumb,length,key:del(),iv:del(),queue:mediaKey([avatar.get('userId'),'pending']),expires:Date.now()+day*limits.days});
      tx.set(ref.collection('access').doc('state'),{state:'pending'});
    });
    await source.delete({ignoreNotFound:true});
    return {state:'pending'};
  }catch(error){
    // Cleanup can win the race while the encoder is writing. Terminal rows
    // cannot be resubmitted under the same ID.
    const current=await ref.get();
    if(!current.exists || ['expired','removed','rejected'].includes(current.get('state'))){
      await target.delete({ignoreNotFound:true});
    }
    throw error;
  }finally{await rm(dir,{recursive:true,force:true});}
}
export const fanVideoAction=onCall({region:'us-central1',memory:'1GiB',concurrency:1,timeoutSeconds:300},async ({data,auth})=>{
  const uid=auth?.uid;
  if(!uid||auth.token.firebase?.sign_in_provider==='anonymous')throw new HttpsError('unauthenticated','Sign in.');
  if(!validMediaId(data.avatarId))throw invalid();
  const avatar=db().doc('avatars/'+data.avatarId);
  if(data.action==='limits')return settings(await policy().get());
  if(['review','mine','feed'].includes(data.action))return db().runTransaction(async tx=>browse(tx,await tx.get(avatar),uid,data),{readOnly:true});
  if(!validMediaId(data.id))throw invalid();
  const ref=avatar.collection('fanVideos').doc(data.id);
  if(data.action==='finish')return finish(ref,avatar,uid);
  const result=await db().runTransaction(async tx=>{
    const [a,r]=await tx.getAll(avatar,ref);
    if(data.action==='begin'){
      const target=await scope(tx,a,uid,data);
      if(!inRange(data.size,50*1024*1024-1)||typeof data.key!=='string'||Buffer.from(data.key,'base64').length!==32||
          typeof data.iv!=='string'||Buffer.from(data.iv,'base64').length!==12)throw invalid();
      if(r.exists){
        if(r.get('sender')!==uid||r.get('feed')!==target.feed||r.get('state')!=='uploading'||r.get('key')!==data.key)throw denied();
      }else tx.create(ref,{...target,state:'uploading',size:data.size,key:data.key,iv:data.iv,sender:uid,
        name:typeof auth.token.name==='string'?auth.token.name:uid,owner:a.get('userId'),expires:Date.now()+day});
      return {path:uploadPath(ref)};
    }
    if(!r.exists)throw denied();
    const state=r.get('state');
    if(data.action==='read'){
      if(!owner(a,r,uid)){
        if(state!=='approved'||r.get('owner')!==a.get('userId'))throw denied();
        await scope(tx,a,uid,r.data());
      }
      if(!['pending','approved','held'].includes(state))throw denied();
      if(data.validateOnly===true)return {state};
      const offset=data.offset??0,length=r.get('length');
      if(!Number.isSafeInteger(offset)||offset<0||offset>=length)throw invalid();
      const [bytes]=await bucket().file(videoPath(ref)).download({start:offset,end:Math.min(length,offset+chunkSize)-1,validation:false});
      return {bytes:bytes.toString('base64'),length};
    }
    if(!owner(a,r,uid))throw denied();
    const approve=data.action==='approve',remove=data.action==='remove';
    if(!approve&&!remove&&data.action!=='reject')throw invalid();
    const next=approve?'approved':remove?'removed':'rejected';
    if(state===next)return {state:next};
    if(state!==(remove?'approved':'pending'))throw denied();
    if(r.get('circleId')){
      const circle=avatar.collection('circles').doc(r.get('circleId')),c=await tx.get(circle);
      if(approve && (!c.get('active')||c.get('ownerId')!==uid||c.get('revision')!==r.get('revision')||
          c.get('posts')[r.get('index')]?.version!==r.get('version')))throw denied();
    }
    tx.update(ref,{state:next,queue:approve?mediaKey([uid,next]):del(),publishedFeed:approve?r.get('feed'):del(),
      expires:approve?del():Date.now(),...(!approve && {thumb:del()})});
    if(approve)tx.set(ref.collection('access').doc('state'),{state:next});
    else tx.delete(ref.collection('access').doc('state'));
    if(approve||remove)tx.set(avatar.collection('fanFeeds').doc(r.get('feed')),{
      owner:uid,circleId:r.get('circleId'),index:r.get('index'),revision:r.get('revision'),version:r.get('version'),
      sequence:FieldValue.increment(1),count:FieldValue.increment(approve?1:-1)},{merge:true});
    return {state:next};
  });
  if(result.state==='removed'||result.state==='rejected')await erase(ref);
  return result;
});

export const expireFanVideos=onSchedule({schedule:'every 60 minutes',region:'us-central1'},async()=>{
  const page=await db().collectionGroup('fanVideos').where('expires','<=',Date.now()).limit(100).get();
  for(const d of page.docs){
    const cleanup=await db().runTransaction(async tx=>{
      const row=await tx.get(d.ref);
      if(!row.get('expires')||row.get('expires')>Date.now()||row.get('state')==='approved')return false;
      tx.update(row.ref,{state:['pending','uploading'].includes(row.get('state'))?'expired':row.get('state'),queue:del(),key:del(),iv:del(),thumb:del()});
      tx.delete(row.ref.collection('access').doc('state'));
      return true;
    });
    if(cleanup)await erase(d.ref);
  }
});
