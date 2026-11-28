import * as admin from 'firebase-admin';
import {HttpsError} from 'firebase-functions/v2/https';
import {Candidate,campaignGenres,sourceVersion} from './campaignSeats';
import {clean} from './campaignCatalog';
import {mediaKey,MediaOffer,readMediaOffer,validMediaId} from './mediaPricing';

const requests=()=>admin.firestore().collection('campaignApplications');
const refFor=(offer:MediaOffer,genre:string)=>requests().doc(mediaKey([offer.sellerId,sourceVersion(offer),genre]));
export function requestItem(offer:MediaOffer){
  const a=offer.avatar;
  return {avatarId:a.id,mediaType:offer.mediaType,mediaId:offer.mediaId,documentId:offer.documentId,
    ownerId:offer.sellerId,owner:clean(a.get('name'))||clean([a.get('firstName'),a.get('lastName')].filter(Boolean).join(' '))||clean(a.get('nickname'))||'Avatar',
    name:offer.mediaName,version:sourceVersion(offer),tags:offer.tags.filter((t:unknown)=>typeof t==='string').slice(0,20),
    picture:clean(a.get('avatarImageUrl'),3000)||clean(a.get('imageUrls')?.[0],3000)};
}
export async function applyForCampaign(uid:string,genre:string,input:any){
  if(!campaignGenres.includes(genre))throw new HttpsError('invalid-argument','Musikstil auswählen.');
  return admin.firestore().runTransaction(async tx=>{
    const offer=await readMediaOffer(tx,input);
    if(offer.sellerId!==uid||offer.avatar.get('deleting'))throw new HttpsError('permission-denied','Wähle ein eigenes Medium.');
    const ref=refFor(offer,genre),prior=await tx.get(ref);
    if(prior.get('state')==='open')return {id:ref.id,state:'open'};
    if(prior.get('state')==='invited'){
      const c=await tx.get(ref.firestore.doc('ownerCampaigns/'+prior.get('campaignId')));
      if(c.exists&&c.get('end')>Date.now()&&!['expired','closed','finished'].includes(c.get('status')))return {id:ref.id,state:'invited'};
    }
    tx.set(ref,{uid,genre,item:requestItem(offer),state:'open',requestedAt:admin.firestore.FieldValue.serverTimestamp()});
    return {id:ref.id,state:'open'};
  });
}
export async function openApplications(tx:FirebaseFirestore.Transaction,offers:MediaOffer[],genre:string,items:any[]){
  const refs=offers.map(o=>refFor(o,genre));
  const docs=refs.length?await tx.getAll(...refs):[];
  for(const [n,row] of docs.entries()){
    if(items[n].requestId&&(items[n].requestId!==row.id||row.get('state')!=='open'))
      throw new HttpsError('failed-precondition','Die Kampagnenanfrage ist nicht mehr offen.');
  }
  return docs.filter(d=>d.get('state')==='open').map(d=>d.ref);
}
export function inviteApplicants(tx:FirebaseFirestore.Transaction,refs:FirebaseFirestore.DocumentReference[],campaignId:string){
  for(const ref of refs){
    tx.update(ref,{state:'invited',campaignId});
    tx.create(ref.collection('invitations').doc(campaignId),{campaignId,createdAt:admin.firestore.FieldValue.serverTimestamp()});
  }
}
export async function listApplications(uid?:string,after?:string){
  if(after&&!validMediaId(after))throw new HttpsError('invalid-argument','Ungültige Seite.');
  let q=(uid?requests().where('uid','==',uid):requests().where('state','==','open')).orderBy(admin.firestore.FieldPath.documentId()).limit(40);
  if(after)q=q.startAfter(after);
  const page=await q.get();
  return {items:page.docs.map(d=>({...d.get('item'),requestId:d.id,genre:d.get('genre'),state:d.get('state'),
    at:d.get('requestedAt')?.toMillis(),campaignId:d.get('campaignId')??null})),next:page.size===40?page.docs[39].id:null};
}
export async function withdrawApplication(uid:string,id:unknown){
  if(!validMediaId(id))throw new HttpsError('invalid-argument','Ungültige Anfrage.');
  return requests().firestore.runTransaction(async tx=>{
    const ref=requests().doc(id),row=await tx.get(ref);
    if(row.get('uid')!==uid)throw new HttpsError('permission-denied','Eigene Anfrage erforderlich.');
    if(row.get('state')==='withdrawn')return {ok:true};
    if(row.get('state')!=='open')throw new HttpsError('failed-precondition','Zu dieser Anfrage liegt bereits eine Einladung vor.');
    tx.update(ref,{state:'withdrawn',withdrawnAt:admin.firestore.FieldValue.serverTimestamp()});return {ok:true};
  });
}
export async function participation<T extends {ownerId:string;avatarId:string;documentId:string;mediaType:string;version?:string}>(rows:T[]){
  const owners=[...new Set(rows.map(i=>i.ownerId))],byMedium=new Map<string,{title:string;start:number;end:number}[]>();
  for(let offset=0;offset<owners.length;offset+=30){
    const group=owners.slice(offset,offset+30);
    const page=await admin.firestore().collection('ownerCampaigns').where('confirmed','array-contains-any',group).select('page.title','start','end','items','confirmed','published','status').get();
    for(const c of page.docs){
      if(c.get('published')!==true||!['published','funded','submitted','finished'].includes(c.get('status')))continue;
      const lineup=c.get('items') as Candidate[],seen=new Set<string>();
      for(const i of lineup){
        if(!group.includes(i.ownerId)||!c.get('confirmed').includes(i.ownerId))continue;
        const k=mediaKey([i.ownerId,i.avatarId,i.mediaType,i.documentId,i.version]);
        if(seen.has(k))continue;
        seen.add(k);const history=byMedium.get(k)??[];
        history.push({title:c.get('page').title,start:c.get('start'),end:c.get('end')});byMedium.set(k,history);
      }
    }
  }
  return rows.map(i=>({...i,history:(byMedium.get(mediaKey([i.ownerId,i.avatarId,i.mediaType,i.documentId,i.version||'']))??[]).sort((a,b)=>b.start-a.start)}));
}
