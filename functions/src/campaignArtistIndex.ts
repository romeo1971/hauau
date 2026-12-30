import {projectFavoriteMember} from './avatarFavoriteMembers';
import {createHash} from 'crypto';
import * as admin from 'firebase-admin';
import {onDocumentWritten} from 'firebase-functions/v2/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {clean} from './campaignCatalog';
import {mediaFolders,validMediaId} from './mediaPricing';
import {profileForViewer} from './profileStorageTier';

const db=()=>admin.firestore();
const directory=()=>db().collection('campaignArtistDirectory');
const coverage=()=>db().doc('campaignArtistIndex/coverage');
const idField=admin.firestore.FieldPath.documentId();
const increment=admin.firestore.FieldValue.increment;
const options={region:'us-central1',retry:true};
const folders=Object.entries(mediaFolders);
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const fold=(s:string)=>s.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const words=(v:unknown):string[]=>Array.isArray(v)?v.filter(s=>typeof s==='string'):[];
export const eligible=(a:FirebaseFirestore.DocumentSnapshot)=>a.exists&&!a.get('deleting')&&validMediaId(a.get('userId'));
export async function artistPicture(avatar:FirebaseFirestore.DocumentSnapshot,tx?:FirebaseFirestore.Transaction){
  if(!eligible(avatar))return '';
  const data=await profileForViewer(avatar,tx);
  return clean(data.avatarImageUrl,3000)||clean(data.imageUrls?.[0],3000);
}
export function avatarRow(a:FirebaseFirestore.DocumentSnapshot){
  const name=clean(a.get('name'))||[clean(a.get('firstName')),clean(a.get('lastName'))].filter(Boolean).join(' ')||clean(a.get('nickname'))||'Avatar';
  return {avatarId:a.id,ownerId:a.get('userId') as string,owner:name,
    picture:clean(a.get('avatarImageUrl'),3000)||clean(a.get('imageUrls')?.[0],3000),
    tags:[...new Set([...words(a.get('tags')).slice(0,32),...words(a.get('musicTags')).slice(0,32)])]};
}

// Each source owns its contribution. A shared tag disappears only when the last
// avatar or medium carrying it removes it. Old events re-read the current source.
async function projectTags(tx:FirebaseFirestore.Transaction,artist:FirebaseFirestore.DocumentReference,
    source:string,tags:string[],prior:FirebaseFirestore.DocumentSnapshot){
  const ref=artist.collection('artistTagSources').doc(source),old=await tx.get(ref);
  const before=new Set(words(old.get('keys'))),after=new Set(tags.map(s=>fold(s.trim())).filter(Boolean).map(hash));
  const removed=[...before].filter(k=>!after.has(k)),added=[...after].filter(k=>!before.has(k));
  if(!removed.length&&!added.length)return;
  const keys=new Set(words(prior.get('tagKeys')));
  for(const key of removed){
    const others=await tx.get(ref.parent.where('keys','array-contains',key).select().limit(2));
    if(!others.docs.some(doc=>doc.id!==source))keys.delete(key);
  }
  for(const key of added)keys.add(key);
  if(after.size)tx.set(ref,{keys:[...after]});else tx.delete(ref);
  tx.set(artist,{tagKeys:[...keys]},{merge:true});
}
function loginMillis(value:any){
  const n=typeof value==='number'?value:value?.toMillis?.();
  return Number.isSafeInteger(n)&&n>0?n:0;
}
export async function projectArtist(id:string){
  const root=db().doc('avatars/'+id),out=directory().doc(id);
  await db().runTransaction(async tx=>{
    const [avatar,prior]=await tx.getAll(root,out);
    if(!eligible(avatar)){
      await projectTags(tx,out,'avatar',[],prior);
      if(prior.get('avatar')){
        const drop=admin.firestore.FieldValue.delete();
        tx.update(out,{avatar:drop,nameKey:drop,first:drop,last:drop,nick:drop,email:drop,login:drop});
      }
      return;
    }
    const row=avatarRow(avatar),profile=await tx.get(db().doc('users/'+row.ownerId));
    await projectTags(tx,out,'avatar',[...words(avatar.get('tags')),...words(avatar.get('musicTags'))],prior);
    const nameKey=fold(row.owner)+'\u0001'+hash(id);
    tx.set(out,{avatar:row,nameKey,first:fold(clean(avatar.get('firstName'))),last:fold(clean(avatar.get('lastName'))),
      nick:fold(clean(avatar.get('nickname'))),email:fold(clean(profile.get('email'),320)),
      login:loginMillis(profile.get('lastLoginAt')),hearts:increment(0)},{merge:true});
  });
}
export async function projectArtistMedium(ref:FirebaseFirestore.DocumentReference){
  const path=ref.path.split('/'),kind=folders.find(([,folder])=>folder===path[2])?.[0];
  if(path.length!==4||path[0]!=='avatars'||!kind)return;
  const artist=directory().doc(path[1]);
  await db().runTransaction(async tx=>{
    const [src,prior]=await tx.getAll(ref,artist);
    await projectTags(tx,artist,hash(JSON.stringify([kind,ref.id])),src.exists&&src.get('url')?words(src.get('tags')):[],prior);
  });
}

const changed=(before:FirebaseFirestore.DocumentSnapshot,after:FirebaseFirestore.DocumentSnapshot,fields:string[])=>
  before.exists!==after.exists||fields.some(k=>JSON.stringify(before.get(k))!==JSON.stringify(after.get(k)));

// Reconcile against the current user and their last applied set in the same transaction.
// Duplicate events, removals, account deletion and bootstrap can arrive in any order.
export async function projectArtistFavorites(uid:string, touched: string[] = []){
  const source=db().doc('users/'+uid),state=db().doc('campaignArtistFavoriteState/'+uid);
  const pending=new Set(touched.filter(validMediaId));
  for(;;){
    const done=await db().runTransaction(async tx=>{
      const [profile,old,erasure]=await tx.getAll(source,state,db().doc('accountErasures/'+uid));
      const wanted=new Set(words(profile.get('favoriteAvatarIds')).filter(validMediaId));
      const applied=new Set(words(old.get('ids')));
      const changedIds=[...new Set([...wanted,...applied])].filter(id=>wanted.has(id)!==applied.has(id));
      const page=[...new Set([...pending,...changedIds])].slice(0,200);
      if(!page.length)return [];
      const refs=page.map(id=>db().collection('avatars').doc(id));
      const members=await tx.getAll(...refs.map(ref=>ref.collection('avatarMembers').doc(uid)));
      // A late unfavorite can arrive after the directory row was purged.
      // Read the retirement marker in the same transaction as the counter.
      const roots=await tx.getAll(...refs,{fieldMask:['userId','deleting','deletionReceipt']});
      const retired=roots.filter(doc=>wanted.has(doc.id) && (doc.get('deleting') || doc.get('deletionReceipt'))).map(doc=>doc.id);
      if (retired.length) {
        tx.update(source,{favoriteAvatarIds:admin.firestore.FieldValue.arrayRemove(...retired)});
        for (const id of retired) wanted.delete(id);
      }
      const existing=new Set(roots.filter(eligible).map(doc=>doc.id));
      let countsChanged=false;
      for(const [index,id] of page.entries()){
        const add=wanted.has(id);
        if(!erasure.exists) projectFavoriteMember(tx,members[index],profile,add && existing.has(id));
        if(add===applied.has(id))continue;
        countsChanged=true;
        if(!roots[index].get('deletionReceipt'))tx.set(directory().doc(id),{hearts:increment(add?1:-1)},{merge:true});
        if(add)applied.add(id);else applied.delete(id);
      }
      if(countsChanged){
        if(applied.size)tx.set(state,{ids:[...applied]});else tx.delete(state);
      }
      return page;
    });
    for(const id of done)pending.delete(id);
    if(done.length<200)return;
  }
}
// The checkpoint is durable. Each warm instance only has to confirm it once.
let coverageStarted:ReturnType<typeof startCampaignArtistIndex>|undefined;
const syncCampaignArtist=onDocumentWritten({...options,document:'avatars/{id}'},async e=>{
  if(!e.data||!changed(e.data.before,e.data.after,['userId','deleting','name','firstName','lastName','nickname','tags','musicTags','avatarImageUrl','imageUrls']))return;
  await projectArtist(e.params.id);
  if(eligible(e.data.after)){
    coverageStarted??=startCampaignArtistIndex().catch(error=>{coverageStarted=undefined;throw error;});
    await coverageStarted;
  }
});
function syncFolder(folder:string){
  return onDocumentWritten({...options,document:'avatars/{id}/'+folder+'/{media}'},async e=>{
    if(e.data&&changed(e.data.before,e.data.after,['url','tags']))await projectArtistMedium(e.data.after.ref);
  });
}
const syncCampaignArtistImages=syncFolder(mediaFolders.image);
const syncCampaignArtistVideos=syncFolder(mediaFolders.video);
const syncCampaignArtistAudios=syncFolder(mediaFolders.audio);
const syncCampaignArtistDocuments=syncFolder(mediaFolders.document);
const syncCampaignArtistUser=onDocumentWritten({...options,document:'users/{uid}'},async e=>{
  if(!e.data)return;
  const {before,after}=e.data;
  if(changed(before,after,['favoriteAvatarIds','displayName'])){
    const previous=new Set(words(before.get('favoriteAvatarIds'))), next=new Set(words(after.get('favoriteAvatarIds')));
    const renamed=before.get('displayName')!==after.get('displayName');
    const touched=[...new Set([...previous,...next])].filter(id=>renamed || previous.has(id)!==next.has(id));
    await projectArtistFavorites(e.params.uid,touched);
  }
  if(!changed(before,after,['lastLoginAt','email']))return;
  const query=db().collection('avatars').where('userId','==',e.params.uid).orderBy(idField).select().limit(50);
  let afterId:string|undefined;
  for(;;){
    const page=await (afterId?query.startAfter(afterId):query).get();
    await projectPage(page.docs,doc=>projectArtist(doc.id));
    if(page.size<50)return;
    afterId=page.docs[page.size-1].id;
  }
});
async function projectPage(rows:FirebaseFirestore.QueryDocumentSnapshot[],apply:(row:FirebaseFirestore.QueryDocumentSnapshot)=>Promise<void>){
  for(let n=0;n<rows.length;n+=4)await Promise.all(rows.slice(n,n+4).map(apply));
}

// A checkpoint write schedules the next bounded batch. Searches read the directory
// once coverage includes the records that predate the change triggers.
const stages=['avatars','users',...folders.map(([,folder])=>folder)];
export async function advanceArtistIndex(){
  const ref=coverage(),state=await ref.get();
  if(!state.exists||state.get('ready'))return;
  const stage:number=state.get('stage'),name=stages[stage],after=state.get('after');
  const root=stage<2;
  let q=(root?db().collection(name):db().collectionGroup(name)).orderBy(idField).limit(48).select(...(stage===1?['favoriteAvatarIds']:[]));
  if(after)q=q.startAfter(root?after:db().doc(after));
  const page=await q.get();
  await projectPage(stage===1?page.docs.filter(doc=>words(doc.get('favoriteAvatarIds')).length):page.docs,doc=>stage===0?projectArtist(doc.id):stage===1?projectArtistFavorites(doc.id):projectArtistMedium(doc.ref));
  const next=page.size<48?stage+1:stage;
  const cursor=next===stage?(root?page.docs[47].id:page.docs[47].ref.path):null;
  await db().runTransaction(async tx=>{
    const latest=await tx.get(ref);
    if(!latest.updateTime?.isEqual(state.updateTime!))return;
    tx.set(ref,{stage:next,after:cursor,ready:next===stages.length});
  });
}
const buildCampaignArtistIndex=onDocumentWritten({...options,timeoutSeconds:300,document:'campaignArtistIndex/coverage'},async e=>{
  if(e.data?.after.exists&&!e.data.after.get('ready'))await advanceArtistIndex();
});
export async function startCampaignArtistIndex(){
  const ref=coverage();
  await db().runTransaction(async tx=>{
    if(!(await tx.get(ref)).exists)tx.create(ref,{stage:0,after:null,ready:false});
  });
  return {ok:true};
}

const prefixFields=['first','last','nick','email'] as const;
type Field=typeof prefixFields[number];
const natural=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
function prefixEnd(s:string){
  const points=Array.from(s);
  while(points.length){
    const last=points.pop()!.codePointAt(0)!;
    if(last<0x10ffff)return points.join('')+String.fromCodePoint(last===0xd7ff?0xe000:last+1);
  }
  return null;
}
export async function artistPage(d:any){
  const size=d.pageSize??25,since=d.loginSince??0,min=d.minHearts??0,facets=d.facets??{};
  const invalid=()=>new HttpsError('invalid-argument','Ungültige Suchfilter oder Seite.');
  if(![25,50,100].includes(size)||!natural(since)||!natural(min)||!facets||typeof facets!=='object'||
      Array.isArray(facets)||Object.entries(facets).some(([k,v])=>!['tag',...prefixFields].includes(k)||
        typeof v!=='string'||!v.trim()||v.length>320))throw invalid();
  const status=await coverage().get();
  if(!Object.keys(facets).length&&!since&&!min)return {searchVersion:2,items:[],total:0};
  if(!status.get('ready'))return {searchVersion:2,items:[],needsIndex:!status.exists,indexing:status.exists};
  const tag=fold(clean(facets.tag,320));
  const terms=Object.fromEntries(prefixFields.map(f=>[f,fold(clean(facets[f],320))])) as Record<Field,string>;
  // Put a constrained name field first when available. The unique name key
  // precedes both numeric metrics so favorites never rank results.
  const lead=(['email','last','first','nick'] as const).find(f=>terms[f]);
  const order=[...(lead?[lead]:[]),'nameKey',...prefixFields.filter(f=>f!==lead),'login','hearts'];
  let q:FirebaseFirestore.Query=directory().where('nameKey','>=','');
  if(tag)q=q.where('tagKeys','array-contains',hash(tag));
  for(const f of prefixFields)if(terms[f]){
    q=q.where(f,'>=',terms[f]);
    const until=prefixEnd(terms[f]);if(until)q=q.where(f,'<',until);
  }
  if(since)q=q.where('login','>=',since);
  if(min)q=q.where('hearts','>=',min);
  for(const field of order)q=q.orderBy(field);
  const scope=JSON.stringify([terms,tag,since,min,size]),cursor=d.cursor;
  if(cursor&&(cursor.scope!==scope||!Array.isArray(cursor.values)||cursor.values.length!==(lead?2:1)||
      cursor.values.some((k:any)=>typeof k!=='string'||k.length>700)))throw invalid();
  if(d.edge!==undefined&&!['first','last','before','after'].includes(d.edge))throw invalid();
  const edge=d.edge??'first';
  if((edge==='before'||edge==='after')!==!!cursor)throw invalid();
  return db().runTransaction(async tx=>{
    const total=(!cursor||d.count===true)?(await tx.get(q.count())).data().count:null;
    let query=q;
    if(edge==='before')query=q.endBefore(...cursor.values);
    if(edge==='after')query=q.startAfter(...cursor.values);
    const lastSize=total===null?size:total%size||size;
    const snap=await tx.get(edge==='before'||edge==='last'?query.limitToLast(edge==='last'?lastSize:size):query.limit(size));
    const key=(row:FirebaseFirestore.QueryDocumentSnapshot)=>({scope,values:order.slice(0,lead?2:1).map(f=>row.get(f))});
    // The search index can outlive a subscription or a selected profile photo.
    const pictures=snap.docs.filter(row=>row.get('avatar.picture')).map(row=>db().collection('avatars').doc(row.id));
    const profiles=pictures.length?await tx.getAll(...pictures,{fieldMask:['userId','deleting','avatarImageUrl','imageUrls',
      'training.heroVideoUrl','storagePremiumUrls','storageProfileRevision']}):[];
    const fresh=new Map(await Promise.all(profiles.map(async a=>[a.id,await artistPicture(a,tx)] as const)));
    return {searchVersion:2,total,items:snap.docs.map(doc=>({...doc.get('avatar'),picture:fresh.get(doc.id)??'',
      hearts:doc.get('hearts'),lastLoginAt:doc.get('login')||null})),
      first:snap.empty?null:key(snap.docs[0]),last:snap.empty?null:key(snap.docs[snap.size-1])};
  },{readOnly:true});
}

export const artistIndex={
  avatar:syncCampaignArtist,owner:syncCampaignArtistUser,images:syncCampaignArtistImages,
  videos:syncCampaignArtistVideos,audios:syncCampaignArtistAudios,documents:syncCampaignArtistDocuments,
  build:buildCampaignArtistIndex
};
