import * as admin from 'firebase-admin';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {campaignRole,catalogPage,clean} from './campaignCatalog';
import {currentSelections,participation,requestItem} from './campaignApplications';
import {activeAccountOwners} from './stripeAccountOwner';
import {sourceVersion,campaignGenres,campaignGenreTerms,poolCollection} from './campaignSeats';
import {identityUrl,mediaKey,mediaFolders,validMediaId,MediaType,readMediaOffer} from './mediaPricing';

import {artistPicture,avatarRow,eligible} from './campaignArtistIndex';
import {usableGalleryMedia} from './galleryStorageTier';
import {storedVideoPreview} from './storedVideoPreview';

const kinds=Object.keys(mediaFolders) as MediaType[];
async function publicRow(avatar:FirebaseFirestore.DocumentSnapshot){
  return {...avatarRow(avatar),picture:await artistPicture(avatar)};
}
const words=(value:unknown)=>Array.isArray(value)?value.filter((s):s is string=>typeof s==='string').slice(0,32):[];
const fold=(s:string)=>s.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('de');
export async function avatarSearch(d:any){
  const db=admin.firestore(),search=clean(d.query,140),terms=fold(search).split(/\s+/).filter(Boolean);
  if(!terms.length)return {items:[],next:null};
  if(d.cursor?.media){
    const page=await catalogPage({kind:'all',query:search,cursor:d.cursor.media});
    const ids=[...new Set(page.items.map(i=>i.avatarId))];
    const avatars=ids.length?await db.getAll(...ids.map(id=>db.doc('avatars/'+id))):[];
    return {items:await Promise.all(avatars.filter(eligible).map(publicRow)),next:page.next?{media:page.next}:null};
  }
  let query=db.collection('avatars').orderBy(admin.firestore.FieldPath.documentId()).limit(25);
  if(d.cursor?.after){if(!validMediaId(d.cursor.after))throw new HttpsError('invalid-argument','Ungültige Seite.');query=query.startAfter(d.cursor.after);}
  const page=await query.get(), avatars=page.docs.filter(eligible);
  const uids=[...new Set(avatars.map(a=>a.get('userId') as string))];
  const profiles=terms.length&&uids.length?await db.getAll(...uids.map(uid=>db.doc('users/'+uid))):[];
  const users=new Map(profiles.map(u=>[u.id,u]));
  const items=avatars.flatMap(a=>{
    const row=avatarRow(a),owner=users.get(row.ownerId);
    const fields=[row.owner,a.get('firstName'),a.get('lastName'),a.get('nickname'),owner?.get('displayName'),owner?.get('email'),...row.tags].filter(Boolean).join(' ');
    return terms.every(term=>fold(fields).includes(term))?[publicRow(a)]:[];
  });
  return {items:await Promise.all(items),next:page.size===25?{after:page.docs[24].id}:terms.length&&!search.includes('@')?{media:{group:0}}:null};
}
export async function myAvatars(uid:string,after?:string){
  if(after&&!validMediaId(after))throw new HttpsError('invalid-argument','Ungültige Seite.');
  let q=admin.firestore().collection('avatars').where('userId','==',uid).orderBy(admin.firestore.FieldPath.documentId()).limit(40);
  if(after)q=q.startAfter(after);
  const p=await q.get();return {items:p.docs.filter(eligible).map(avatarRow),next:p.size===40?p.docs[39].id:null};
}
export async function avatarMedia(d:any,ownerId?:string){
  if(!validMediaId(d.avatarId))throw new HttpsError('invalid-argument','Avatar auswählen.');
  const avatar=await admin.firestore().doc('avatars/'+d.avatarId).get();
  if(!eligible(avatar)||!(await activeAccountOwners(avatar.ref.firestore,[avatar.get('userId')])).size)
    throw new HttpsError('not-found','Avatar nicht verfügbar.');
  if(ownerId&&avatar.get('userId')!==ownerId)throw new HttpsError('permission-denied','Eigener Avatar erforderlich.');
  const index=d.cursor?.group??0;
  if(!Number.isInteger(index)||index<0||index>=kinds.length)throw new HttpsError('invalid-argument','Ungültige Seite.');
  const mediaType=kinds[index],row=ownerId?avatarRow(avatar):await publicRow(avatar);
  let query=avatar.ref.collection(mediaFolders[mediaType]).orderBy(admin.firestore.FieldPath.documentId()).limit(32);
  if(d.cursor?.after){if(!validMediaId(d.cursor.after))throw new HttpsError('invalid-argument','Ungültige Seite.');query=query.startAfter(d.cursor.after);}
  const docs=await query.get();
  const videosRequested = mediaType === 'video' && ownerId === undefined && d.prepareVideo === true;
  const media = await usableGalleryMedia(docs.docs.filter(v=>typeof v.get('url')==='string'&&v.get('url')));
  const [items, videoPreviews] = await Promise.all([participation(media.map(v=>({...row,mediaType,documentId:v.id,
    mediaId:v.get('id')||v.id,name:clean(v.get('originalFileName'))||v.id,tags:words(v.get('tags')),category:clean(v.get('category')),
    version:sourceVersion({key:mediaKey([avatar.id,mediaType,v.id]),sellerId:row.ownerId,mediaUrl:identityUrl(v.data()),sourceCreatedAt:v.createTime})}))),
    videosRequested ? Promise.all(media.map(video=>storedVideoPreview(avatar,video))) : []]);
  return {items, ...(videosRequested && {videoPreviews:videoPreviews.filter(Boolean)}),
    next:docs.size===32?{group:index,after:docs.docs[31].id}:index+1<kinds.length?{group:index+1}:null};
}
export async function availablePool(genre:string,after?:string){
  if(genre!=='all'&&!campaignGenres.includes(genre)||after&&!validMediaId(after))throw new HttpsError('invalid-argument','Auswahl oder Seite ungültig.');
  const available=genre==='all'?poolCollection().where('availableGenre','in',campaignGenres):poolCollection().where('availableGenre','==',genre);
  let q=available.orderBy(admin.firestore.FieldPath.documentId()).limit(40);
  if(after)q=q.startAfter(after);
  const page=await q.get();
  return {items:await participation(await currentSelections(page.docs.map(d=>({...d.get('item'),poolId:d.id,genre:d.get('availableGenre'),interested:d.get('interested')===true})))),
    next:page.size===40?page.docs[39].id:null};
}

const bookmarks=(uid:string)=>admin.firestore().collection('campaignBookmarks').doc(uid).collection('media');
export async function savedMedia(uid:string,after?:string){
  if(after&&!validMediaId(after))throw new HttpsError('invalid-argument','Ungültige Seite.');
  let query=bookmarks(uid).where('available','==',true).orderBy(admin.firestore.FieldPath.documentId()).limit(40);
  if(after)query=query.startAfter(after);
  const page=await query.get();
  return {items:await participation(await currentSelections(page.docs.map(d=>d.get('item')))),next:page.size===40?page.docs[39].id:null};
}
export async function bookmark(uid:string,input:any,available:boolean){
  const db=admin.firestore();
  return db.runTransaction(async tx=>{
    const o=await readMediaOffer(tx,input);
    const accounts=await activeAccountOwners(db,[uid,o.sellerId],tx);
    if(!eligible(o.avatar)||!accounts.has(uid)||!accounts.has(o.sellerId))throw new HttpsError('not-found','Avatar nicht verfügbar.');
    const item={...requestItem(o),picture:await artistPicture(o.avatar,tx)};
    tx.set(bookmarks(uid).doc(o.key),{available,item,at:admin.firestore.FieldValue.serverTimestamp()});
    return {item};
  });
}

export function rankedOwners<T extends {ownerId:string}>(rows:T[],order:unknown,limit:number){
  if(!Array.isArray(order))throw new HttpsError('unavailable','KI-Auswahl konnte nicht gelesen werden.');
  const chosen:T[]=[],owners=new Set<string>();
  for(const n of order){
    if(!Number.isInteger(n)||n<0||n>=rows.length)continue;
    const item=rows[n];if(owners.has(item.ownerId))continue;
    chosen.push(item);owners.add(item.ownerId);if(chosen.length===limit)break;
  }
  return chosen;
}
export const suggestCampaignCandidates=onCall({region:'us-central1',timeoutSeconds:90,secrets:['OPENAI_API_KEY']},async({auth,data})=>{
  if(!auth||await campaignRole(auth.uid)==='none')throw new HttpsError('permission-denied','Admin erforderlich.');
  const selectedKinds=data.kind===undefined||data.kind==='all'?kinds:kinds.filter(kind=>kind===data.kind);
  if(!selectedKinds.length||(data.genre!==undefined&&!campaignGenres.includes(data.genre))||!Array.isArray(data.exclude)||data.exclude.length>=10||!data.exclude.every(validMediaId))
    throw new HttpsError('invalid-argument','Kandidatenauswahl prüfen.');
  const exclude=new Set<string>(data.exclude);
  const parts=await Promise.all(selectedKinds.map(async kind=>{
    const collected:Awaited<ReturnType<typeof catalogPage>>['items']=[];
    let cursor:any=null;
    for(let n=0;n<3;n++){
      const page=await catalogPage({kind,cursor,publicOnly:true});
      collected.push(...page.items);cursor=page.next;if(!cursor)break;
    }
    return collected;
  }));
  // An invitation is not permission to send media descriptions to a provider.
  // Match text locally. Only fixed catalogue enums and request-local ordinal
  // numbers can leave the service, never a filename, tag, identifier or URL.
  const matches=new Map<typeof parts[number][number],string[]>();
  const styles=(i:typeof parts[number][number])=>{
    const known=matches.get(i);
    if(known)return known;
    const text=' '+fold([i.name,...i.tags,i.category].join('  ')).replace(/[^\p{L}\p{N}]+/gu,' ')+' ';
    const values=campaignGenres.filter(genre=>campaignGenreTerms[genre].some(term=>text.includes(' '+term+' ')));
    if (!values.length) values.push('other');
    matches.set(i,values);
    return values;
  };
  const score=(i:typeof parts[number][number])=>Number(data.genre!==undefined&&styles(i).includes(data.genre));
  // Interleave types before applying the catalogue sample and per-owner limits.
  const sample=Array.from({length:Math.max(...parts.map(part=>part.length))},(_,n)=>parts.flatMap(part=>part[n]?[part[n]]:[])).flat();
  const byOwner=new Map<string,typeof parts[number]>();
  for(const i of sample.filter(i=>!exclude.has(i.ownerId)).sort((a,b)=>score(b)-score(a))){
    const group=byOwner.get(i.ownerId)??[];if(group.length<2)group.push(i);byOwner.set(i.ownerId,group);
  }
  const distinct=[...byOwner.values()].sort((a,b)=>score(b[0])-score(a[0])).slice(0,60);
  const rows=distinct.flat(),limit=Math.min(10-exclude.size,distinct.length);
  if(!limit)return {items:[]};
  const records=rows.map((i,n)=>({n,type:i.mediaType,styles:styles(i),artist:distinct.findIndex(v=>v[0].ownerId===i.ownerId)}));
  const response=await fetch('https://api.openai.com/v1/chat/completions',{method:'POST',signal:AbortSignal.timeout(30000),
    headers:{Authorization:'Bearer '+process.env.OPENAI_API_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({model:'gpt-4o-mini',response_format:{type:'json_object'},max_tokens:450,messages:[
      {role:'system',content:'Suggest campaign media using only the supplied file types and genre matches. Consider images, video, audio and documents. Prioritize the optional style if supplied. Return JSON {"ranking":[numeric n values]} with one suitable file per distinct artist in relevance order. Never invent entries.'},
      {role:'user',content:JSON.stringify({style:data.genre,records})}]})});
  if(!response.ok)throw new HttpsError('unavailable','KI-Auswahl momentan nicht verfügbar. Bitte erneut versuchen.');
  const result=await response.json() as any;
  let ranking:unknown;
  try{ranking=JSON.parse(result.choices[0].message.content).ranking;}catch{throw new HttpsError('unavailable','KI-Antwort unvollständig.');}
  const picks=rankedOwners(rows,ranking,limit);
  if(picks.length!==limit)throw new HttpsError('unavailable','KI-Auswahl war unvollständig. Bitte erneut versuchen.');
  return {items:await participation(await currentSelections(picks))};
});
