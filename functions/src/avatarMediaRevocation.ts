import * as admin from 'firebase-admin';
import type {File} from '@google-cloud/storage';
import {createHmac,randomUUID} from 'node:crypto';
import {onDocumentCreated} from 'firebase-functions/v2/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {storageObjectPath} from './mediaDeletion';
import {identityUrl,mediaKey} from './mediaPricing';
import {assertTrainingIdle} from './avatarTraining';

type Doc = FirebaseFirestore.DocumentSnapshot;
type Ref = FirebaseFirestore.DocumentReference;
type Tx = FirebaseFirestore.Transaction;
type Row = FirebaseFirestore.DocumentData;
type Change = {path:string; generation:string; metageneration:string; previous:string; token:string};
const collections = ['videos','images','audios','documents','playlists','media'];
const pageSize = 24;
const linkFields = ['url','thumbUrl','coverImageUrl','coverThumbUrl'];
const profileFields = ['avatarImageUrl','training.heroImageUrl','training.heroVideoUrl',
  ...['idleVideoUrl','video_url','heroImageChunkUrl','idleChunk1Url','idleChunk2Url','idleChunk3Url'].map(k=>'dynamics.basic.'+k)];
const lists = ['imageUrls','videoUrls'];
const jobRef = (avatar:Ref) => avatar.collection('privateAccess').doc('mediaRevocation');
const status = (error:unknown) => Number((error as {code?:number}).code);
const tokens = (raw:unknown) => String(raw ?? '').split(',').map(t=>t.trim()).filter(Boolean);

function downloadUrl(file:File, token:string) {
  const origin = process.env.FIREBASE_STORAGE_EMULATOR_HOST
    ? 'http://'+process.env.FIREBASE_STORAGE_EMULATOR_HOST : 'https://firebasestorage.googleapis.com';
  const url = new URL('/v0/b/'+file.bucket.name+'/o/'+encodeURIComponent(file.name),origin);
  url.searchParams.set('alt','media');
  url.searchParams.set('token',token);
  return url.toString();
}

// Repair a selected cover with a revocable link instead of issuing a year-long signature.
export async function repairDownloadUrl(file:File) {
  const [meta] = await file.getMetadata();
  const current = tokens(meta.metadata?.firebaseStorageDownloadTokens)[0];
  if (current) return downloadUrl(file,current);
  if (!meta.generation || !meta.metageneration) throw Error('Missing media generation');
  const token = randomUUID();
  await file.bucket.file(file.name,{preconditionOpts:{
    ifGenerationMatch:meta.generation,ifMetagenerationMatch:meta.metageneration,
  }}).setMetadata({metadata:{firebaseStorageDownloadTokens:token}});
  return downloadUrl(file,token);
}

async function bounded<T>(items:T[], action:(item:T)=>Promise<void>) {
  for (let i=0;i<items.length;i+=8) await Promise.all(items.slice(i,i+8).map(action));
}

// Only references in the avatar's own media namespaces are eligible. In particular,
// a pasted URL must not authorize changes to a different avatar or buyer copy.
function managedLink(value:unknown, avatar:Doc, bucket:string) {
  if (typeof value!=='string') return;
  const path = storageObjectPath(value,bucket);
  if (!path || path.split('/').some(s=>!s || s==='.' || s==='..')) return;
  const prefix = avatar.ref.path+'/';
  if (!(path.startsWith(prefix) && /^(images|videos|audio|audios|documents|playlists|dynamics)\//.test(path.slice(prefix.length))) &&
      !path.startsWith('users/'+avatar.get('userId')+'/uploads/')) return;
  const url = new URL(value);
  // A protected thumbnail is a callable locator and never a download token.
  const token = url.searchParams.get('token');
  if (!token || !url.pathname.startsWith('/v0/b/'+bucket+'/o/')) return;
  return {path,token,url};
}

// One secret per access change gives the same replacement for repeated references
// across pages, including recovery after a lost Storage or Firestore response.
async function plan(avatar:Doc, rows:Doc[], secret:string, profile:boolean) {
  const bucket = admin.storage().bucket();
  const links = new Map<string,Set<string>>();
  function add(value:unknown) {
    const link = managedLink(value,avatar,bucket.name);
    if (!link) return;
    if (!links.has(link.path)) links.set(link.path,new Set());
    links.get(link.path)!.add(link.token);
  }
  for (const row of rows) {
    for (const field of profile ? profileFields : linkFields) add(row.get(field));
    if (profile) {
      for (const field of lists) if (Array.isArray(row.get(field))) row.get(field).forEach(add);
    } else if (Array.isArray(row.get('coverImages'))) {
      for (const cover of row.get('coverImages')) { add(cover?.url); add(cover?.thumbUrl); }
    }
  }
  const pending:Change[] = [];
  const replacements = new Map<string,string>();
  await bounded([...links],async ([path,known])=>{
    const file = bucket.file(path);
    const meta = await file.getMetadata().then(([m])=>m).catch(error=>{
      if (status(error)!==404) throw error;
      return null;
    });
    if (!meta) return;
    if (!meta.generation || !meta.metageneration) throw Error('Missing media generation');
    const generation = String(meta.generation);
    const token = createHmac('sha256',secret).update(JSON.stringify([path,generation])).digest('hex');
    const current = tokens(meta.metadata?.firebaseStorageDownloadTokens);
    if (!current.includes(token) && !current.some(t=>known.has(t))) return;
    replacements.set(path,token);
    if (current.length!==1 || current[0]!==token) {
      pending.push({path,generation,metageneration:String(meta.metageneration),token,previous:mediaKey(current)});
    }
  });
  const replace = (value:unknown) => {
    const link = managedLink(value,avatar,bucket.name);
    const token = link && replacements.get(link.path);
    if (!link || !token || link.token===token) return value;
    link.url.searchParams.set('token',token);
    return link.url.toString();
  };
  const writes = new Map<Ref,Row>();
  for (const doc of rows) {
    const patch:Row = {};
    for (const field of profile ? profileFields : linkFields) {
      const old = doc.get(field), next = replace(old);
      if (next!==old) patch[field]=next;
    }
    if (profile) {
      for (const field of lists) {
        const old = doc.get(field);
        if (Array.isArray(old) && old.some(v=>replace(v)!==v)) patch[field]=old.map(replace);
      }
      for (const key of ['durations','explorerVisible']) {
        const field = 'imageTimeline.'+key, map = doc.get(field);
        if (map && typeof map==='object' && Object.keys(map).some(k=>replace(k)!==k)) {
          patch[field]=Object.fromEntries(Object.entries(map).map(([k,v])=>[String(replace(k)),v]));
        }
      }
    } else {
      const row = doc.data()!;
      if (patch.url) {
        patch.downloadRotation={original:identityUrl(row),current:patch.url};
        if (row.thumbnailSource===row.url) patch.thumbnailSource=patch.url;
      }
      if ((patch.url || patch.thumbUrl) && row.url && row.thumbUrl && row.posterRevision===mediaKey([row.url,row.thumbUrl])) {
        patch.posterRevision=mediaKey([patch.url ?? row.url,patch.thumbUrl ?? row.thumbUrl]);
      }
      if (Array.isArray(row.coverImages)) {
        const covers = row.coverImages.map(c=>{
          if (!c || (replace(c.url)===c.url && replace(c.thumbUrl)===c.thumbUrl)) return c;
          return {...c,...(c.url && {url:replace(c.url)}),...(c.thumbUrl && {thumbUrl:replace(c.thumbUrl)})};
        });
        if (covers.some((c,i)=>c!==row.coverImages[i])) patch.coverImages=covers;
      }
    }
    if (Object.keys(patch).length) writes.set(doc.ref,patch);
  }
  return {pending,writes};
}

// Stage the pointers and the durable retry record in the same commit that removes
// public access. Never perform a Storage mutation inside a retryable transaction.
export async function stageRevocation(tx:Tx,avatar:Doc,restrict:boolean) {
  const job = jobRef(avatar.ref);
  if ((await tx.get(job)).exists) throw new HttpsError('aborted','Media access change in progress.');
  if (!restrict) return;
  const uid=avatar.get('userId'), secret=randomUUID();
  const {pending,writes}=await plan(avatar,[avatar],secret,true);
  if (writes.size) await assertTrainingIdle(tx,uid,avatar.id);
  for (const [ref,patch] of writes) tx.update(ref,patch);
  tx.create(job,{uid,secret,pending,group:0,after:null});
}

async function applyChange(change:Change) {
  const bucket=admin.storage().bucket();
  let version=change.metageneration;
  for (let attempt=0;attempt<3;attempt++) {
    try {
      await bucket.file(change.path,{preconditionOpts:{
        ifGenerationMatch:change.generation,ifMetagenerationMatch:version,
      }}).setMetadata({metadata:{firebaseStorageDownloadTokens:change.token}});
      return;
    } catch (error) {
      if (status(error)===404) return;
      if (status(error)!==412) throw error;
      const [meta]=await bucket.file(change.path).getMetadata();
      if (String(meta.generation)!==change.generation) return;
      const current=tokens(meta.metadata?.firebaseStorageDownloadTokens);
      if (current.length===1 && current[0]===change.token) return;
      if (!meta.metageneration || mediaKey(current)!==change.previous) throw Error('Media metadata changed');
      version=String(meta.metageneration);
    }
  }
  throw Error('Media access change conflicted');
}

// A caller may yield between pages. The durable creation trigger has no
// foreground deadline and also resumes work after interrupted transactions.
export async function finishRevocation(ref:Ref,uid:string,expected?:string,deadline=Infinity):Promise<boolean> {
  const job=jobRef(ref);
  for (;;) {
    const state=await job.get();
    if (!state.exists) return true;
    if (state.get('uid')!==uid || Date.now()>=deadline) return false;
    expected ??= state.get('secret');
    if (state.get('secret')!==expected) return false;
    await bounded<Change>(state.get('pending'),applyChange);
    const done=await ref.firestore.runTransaction(async tx=>{
      const [current,avatar]=await tx.getAll(job,ref);
      if (!current.exists || current.get('secret')!==expected) return true;
      if (!current.updateTime!.isEqual(state.updateTime!)) return false;
      const group=current.get('group'), after=current.get('after');
      if (!avatar.exists || avatar.get('userId')!==uid || avatar.get('deleting') || group>=collections.length) {
        tx.delete(job);
        return true;
      }
      if (avatar.get('isPublic')===true) throw Error('Publication changed during revocation');
      let query=ref.collection(collections[group]).orderBy(admin.firestore.FieldPath.documentId()).limit(pageSize)
        .select(...linkFields,'coverImages','posterRevision','thumbnailSource','downloadRotation');
      if (after) query=query.startAfter(after);
      const page=await tx.get(query);
      const {pending,writes}=await plan(avatar,page.docs,current.get('secret'),false);
      for (const [target,patch] of writes) tx.update(target,patch);
      const more=page.size===pageSize;
      tx.update(job,{pending,group:more ? group : group+1,after:more ? page.docs[page.size-1].id : null});
      return false;
    });
    if (done) return true;
  }
}

export const resumeAvatarMediaRevocation=onDocumentCreated({
  document:'avatars/{avatarId}/privateAccess/mediaRevocation',region:'us-central1',retry:true,timeoutSeconds:540,
},async event=>{
  const job=event.data;
  if (job) await finishRevocation(job.ref.parent.parent!,job.get('uid'),job.get('secret'));
});
