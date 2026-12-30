import * as admin from 'firebase-admin';
import {randomUUID} from 'node:crypto';
import {HttpsError} from 'firebase-functions/v2/https';
import {Candidate,campaignGenres,sourceVersion} from './campaignSeats';
import {clean} from './campaignCatalog';
import {identityUrl,mediaFolders,mediaKey,MediaOffer,MediaType,readMediaOffer,validMediaId} from './mediaPricing';
import {accountDeletionPending,activeAccountOwners} from './stripeAccountOwner';
import {artistPicture} from './campaignArtistIndex';
import {usableGalleryMedia} from './galleryStorageTier';

const requests=()=>admin.firestore().collection('campaignApplications');
const refFor=(offer:MediaOffer,genre:string)=>requests().doc(mediaKey([offer.sellerId,sourceVersion(offer),genre]));
// One document prevents duplicate applications. Its public ID identifies just
// one submission, so a previous tab cannot withdraw or invite its replacement.
function requestId(row:FirebaseFirestore.DocumentSnapshot){
  const at=row.get('requestedAt')??row.createTime;
  return row.id+'_'+(row.get('submission')??(at.seconds+'-'+at.nanoseconds));
}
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
    if(offer.sellerId!==uid||offer.avatar.get('deleting')||await accountDeletionPending(tx,uid))throw new HttpsError('permission-denied','Wähle ein eigenes Medium.');
    if(input.version!=null&&input.version!==sourceVersion(offer))throw new HttpsError('aborted','offer.changed');
    const ref=refFor(offer,genre),prior=await tx.get(ref);
    if(prior.get('state')==='open')return {id:requestId(prior),state:'open'};
    if(prior.get('state')==='invited'){
      const c=await tx.get(ref.firestore.doc('ownerCampaigns/'+prior.get('campaignId')));
      if(c.exists&&c.get('end')>Date.now()&&!['expired','closed','finished'].includes(c.get('status')))return {id:requestId(prior),state:'invited'};
    }
    const submission=randomUUID();
    tx.set(ref,{uid,genre,item:requestItem(offer),state:'open',submission,requestedAt:admin.firestore.FieldValue.serverTimestamp()});
    return {id:ref.id+'_'+submission,state:'open'};
  });
}
export async function openApplications(tx:FirebaseFirestore.Transaction,offers:MediaOffer[],genre:string,items:any[]){
  const refs=offers.map(o=>refFor(o,genre));
  const docs=refs.length?await tx.getAll(...refs):[];
  for(const [n,row] of docs.entries()){
    if(items[n].requestId&&(row.get('state')!=='open'||items[n].requestId!==requestId(row)))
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
// Applications, future rounds and bookmarks are snapshots. Revalidate each
// distinct owner, avatar and source in batches before returning any snapshot.
export async function currentSelections<T extends Candidate>(items:T[]){
  const db=admin.firestore();
  const candidates=items.filter(i=>validMediaId(i?.ownerId)&&validMediaId(i.avatarId)&&validMediaId(i.documentId)&&
    Object.prototype.hasOwnProperty.call(mediaFolders,i.mediaType));
  if(!candidates.length)return [];
  const refs=new Map<string,FirebaseFirestore.DocumentReference>();
  const pairs=candidates.map(i=>{
    const avatar=db.collection('avatars').doc(i.avatarId);
    const file=avatar.collection(mediaFolders[i.mediaType as MediaType]).doc(i.documentId);
    refs.set(avatar.path,avatar);refs.set(file.path,file);
    return {i,avatar,file};
  });
  const [accounts,documents]=await Promise.all([
    activeAccountOwners(db,candidates.map(i=>i.ownerId)),
    db.getAll(...refs.values(),{fieldMask:['userId','deleting','id','url','downloadRotation','storageTier','storageTierOwner',
      'avatarImageUrl','imageUrls','training.heroVideoUrl','storagePremiumUrls','storageProfileRevision']}),
  ]);
  const byPath=new Map((await usableGalleryMedia(documents)).map(doc=>[doc.ref.path,doc]));
  const pictures=new Map<string,Promise<string>>();
  const current=pairs.flatMap(({i,avatar,file})=>{
    const owner=byPath.get(avatar.path),source=byPath.get(file.path);
    if(!accounts.has(i.ownerId)||!owner||owner.get('userId')!==i.ownerId||owner.get('deleting')||
       !source||!source.get('url')||(source.get('id')||source.id)!==i.mediaId)return [];
    const version=sourceVersion({key:mediaKey([i.avatarId,i.mediaType,i.documentId]),sellerId:i.ownerId,
      mediaUrl:identityUrl(source.data()!),sourceCreatedAt:source.createTime!});
    if(version!==i.version)return [];
    if(!pictures.has(avatar.id))pictures.set(avatar.id,artistPicture(owner));
    return [i];
  });
  return Promise.all(current.map(async i=>({...i,picture:await pictures.get(i.avatarId)!})));
}
export async function listApplications(uid?:string,after?:string){
  if(after&&!validMediaId(after))throw new HttpsError('invalid-argument','Ungültige Seite.');
  let q=(uid?requests().where('uid','==',uid):requests().where('state','==','open')).orderBy(admin.firestore.FieldPath.documentId()).limit(40);
  if(after)q=q.startAfter(after);
  const page=await q.get();
  const items=page.docs.map(d=>({...d.get('item'),requestId:requestId(d),genre:d.get('genre'),state:d.get('state'),
    at:d.get('requestedAt')?.toMillis(),campaignId:d.get('campaignId')??null}));
  return {items:await currentSelections(items),next:page.size===40?page.docs[39].id:null};
}
export async function withdrawApplication(uid:string,id:unknown){
  if(!validMediaId(id)||!/^[a-f0-9]{64}(?:_[a-f0-9-]+)?$/.test(id))throw new HttpsError('invalid-argument','Ungültige Anfrage.');
  return requests().firestore.runTransaction(async tx=>{
    const ref=requests().doc(id.split('_')[0]),row=await tx.get(ref);
    if(row.get('uid')!==uid||await accountDeletionPending(tx,uid))throw new HttpsError('permission-denied','Eigene Anfrage erforderlich.');
    if(requestId(row)!==id)throw new HttpsError('aborted','offer.changed');
    if(row.get('state')==='withdrawn')return {ok:true};
    if(row.get('state')!=='open')throw new HttpsError('failed-precondition','Zu dieser Anfrage liegt bereits eine Einladung vor.');
    tx.update(ref,{state:'withdrawn',withdrawnAt:admin.firestore.FieldValue.serverTimestamp()});return {ok:true};
  });
}
export async function participation<T extends {ownerId:string;avatarId:string;documentId:string;mediaType:string;version?:string}>(rows:T[]){
  const owners=[...new Set(rows.map(i=>i.ownerId))],byMedium=new Map<string,{title:string;start:number;end:number}[]>();
  for(let offset=0;offset<owners.length;offset+=30){
    const group=owners.slice(offset,offset+30);
    const page=await admin.firestore().collection('ownerCampaigns').where('confirmed','array-contains-any',group).select('page.title','start','end','items','confirmed','published','status','paid').get();
    for(const c of page.docs){
      // Finalizing a paid booking takes the page offline. Its confirmed
      // lineup still belongs in the history of the exact media versions.
      if(c.get('status')==='finished'){
        if(!c.get('published')&&(!c.get('paid')||c.get('start')>Date.now()))continue;
      }else if(c.get('published')!==true||!['published','funded','submitted'].includes(c.get('status')))continue;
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
