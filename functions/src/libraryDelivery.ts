import * as admin from 'firebase-admin';
import {FileMetadata} from '@google-cloud/storage';
import {storageObjectPath} from './mediaDeletion';
import {mediaKey,validMediaId} from './mediaPricing';

const collection='mediaLibraryDeliveries';
export const libraryRef=(uid:string,moment:string)=>admin.firestore().collection(collection)
  .doc(mediaKey(['library-original',uid,moment]));
export function libraryPage(id:string){return '/promotion.html?order='+id+'&file=0';}
export async function savedLibraryOriginal(uid:string,moment:string){return (await libraryRef(uid,moment).get()).data();}

export async function registerLibraryOriginal(uid:string,momentId:string,path:string,meta:FileMetadata,name:string,
  basis:'checkout_original'|'historical_copy',priorCount=0,maxDownloads=5,receiptId?:string){
  if(!meta.generation||!meta.crc32c||!Number.isSafeInteger(Number(meta.size)))throw Error('Unvollständige Dateiinformationen.');
  const ref=libraryRef(uid,momentId);
  await ref.firestore.runTransaction(async tx=>{
    const saved=await tx.get(ref);
    if(saved.exists){
      if(saved.get('uid')!==uid||saved.get('path')!==path||saved.get('crc32c')!==meta.crc32c||saved.get('size')!==Number(meta.size)||
          saved.get('md5Hash')&&saved.get('md5Hash')!==meta.md5Hash)
        throw Error('Gesicherte Originaldatei hat sich geändert.');
      // A byte-identical repair of the buyer's copy can create a new GCS generation.
      if(saved.get('generation')!==String(meta.generation))tx.update(ref,{generation:String(meta.generation)});
      return;
    }
    tx.create(ref,{uid,momentId,path,generation:String(meta.generation),size:Number(meta.size),crc32c:meta.crc32c,...(meta.md5Hash&&{md5Hash:meta.md5Hash}),name,
      basis,priorCount,maxDownloads,...(receiptId&&{receiptId})});
  });
  return ref.id;
}

export async function libraryClaim(uid:string,id:string){
  const row=await admin.firestore().collection(collection).doc(id).get();
  return row.get('uid')===uid?{order:id,items:[{index:0,name:row.get('name'),...(row.get('musicLicense.schema')==='gema-single-v1'&&{musicTdmReserved:true})}]}:null;
}
export async function resolveLibraryFile(uid:string,data:{id?:unknown;collection?:unknown}){
  if(!validMediaId(data.id)||!['moments','purchased_media'].includes(String(data.collection)))return null;
  const buyer=admin.firestore().collection('users').doc(uid),receipts=buyer.collection('purchased_media');
  let receipt=await receipts.doc(data.id).get();
  if(data.collection==='moments'&&(!receipt.exists||receipt.get('momentId')&&receipt.get('momentId')!==data.id)){
    const matching=await receipts.where('momentId','==',data.id).limit(2).get();
    if(matching.size===1)receipt=matching.docs[0];
    else{
      if(!matching.empty)return null;
      const m=(await buyer.collection('moments').doc(data.id).get()).data();
      const id=m?.receiptId??m?.mediaId;
      if(!m||!validMediaId(id))return null;
      receipt=await receipts.doc(id).get();
      if(!receipt.exists||receipt.get('momentId')||receipt.get('avatarId')!==m.avatarId||
        (receipt.get('type')??'image')!==(m.type??'image')||!receipt.get('mediaUrl')||receipt.get('mediaUrl')!==m.originalUrl||
        (receipt.get('documentId')&&m.documentId&&receipt.get('documentId')!==m.documentId))return null;
    }
  }
  if(!receipt.exists)return null;
  const r=receipt.data()!,momentId=r.momentId??(data.collection==='moments'?data.id:r.stripeSessionId??receipt.id);
  if(!validMediaId(momentId))return null;
  const existing=await libraryRef(uid,momentId).get();
  if(existing.exists)return libraryPage(existing.id);
  if(r.deliveryEvidenceVersion===1)throw Error('Die gesicherte Originaldatei wird bereitgestellt.');
  if(r.cartOrder){
    const cart=await buyer.firestore.collection('campaignMediaOrders').doc(r.cartOrder).get();
    if(cart.exists){
      const key=r.cartOrder+'_';
      const index=momentId.startsWith(key)?Number(momentId.slice(key.length)):NaN;
      if(!Number.isSafeInteger(index)||index<0||!cart.get('lines')?.[index]||cart.get('claimedBy')!==uid||
          cart.get('state')!=='paid'||cart.get('revokedFileIndexes')?.includes(index))throw Error('Download für diese Bestellung nicht verfügbar.');
    }
    try{
      const link=new URL(r.storedUrl||r.mediaUrl,'https://local.invalid');
      if(link.pathname==='/promotion.html'&&link.searchParams.get('order')===r.cartOrder&&/^\d+$/.test(link.searchParams.get('file')||''))
        return link.pathname+link.search;
    }catch{}
    return null;
  }
  const moment=await buyer.collection('moments').doc(momentId).get(),m=moment.data()||{},bucket=admin.storage().bucket();
  // Earlier receipts can point at a buyer copy or at a versioned original. A
  // client-editable Moment never grants access to another user's storage.
  const path=[r.storedUrl,m.storedUrl,r.mediaUrl].map(url=>storageObjectPath(url,bucket.name)).find(p=>p&&
    (p.startsWith('users/'+uid+'/moments/'+r.avatarId+'/')||r.delivery?.sourceGeneration&&storageObjectPath(r.delivery.mediaUrl,bucket.name)===p));
  if(!path)return null;
  const buyerCopy=path.startsWith('users/'+uid+'/moments/'+r.avatarId+'/');
  const version=r.delivery?.sourceGeneration;
  if(!buyerCopy&&(!version||storageObjectPath(r.delivery?.mediaUrl,bucket.name)!==path))return null;
  const [meta]=await bucket.file(path).getMetadata();
  if(!buyerCopy&&String(meta.generation)!==String(version))return null;
  const count=[r.downloadCount,m.downloadCount].filter(n=>Number.isSafeInteger(n)&&n>=0);
  const max=Number.isSafeInteger(r.maxDownloads)&&r.maxDownloads>0?r.maxDownloads:5;
  return libraryPage(await registerLibraryOriginal(uid,momentId,path,meta,r.mediaName||'Media','historical_copy',Math.max(0,...count),max,receipt.id));
}
