import * as admin from 'firebase-admin';
import {randomUUID} from 'node:crypto';
import {FileMetadata} from '@google-cloud/storage';
import {storageObjectPath} from './mediaDeletion';
import {mediaKey,validMediaId} from './mediaPricing';
import {ghostAccessRevoked,revokedPurchase} from './mediaBuyerAccess';

const collection='mediaLibraryDeliveries';
export const libraryRef=(uid:string,moment:string)=>admin.firestore().collection(collection)
  .doc(mediaKey(['library-original',uid,moment]));
export function libraryPage(id:string){return '/promotion.html?order='+id+'&file=0';}
export async function savedLibraryOriginal(uid:string,moment:string){return (await libraryRef(uid,moment).get()).data();}

// A direct checkout owns a separate, server-registered original. Invalidate
// its old bearer URL as well as future owner reads, even on webhook replay.
export async function revokeCheckoutOriginal(uid:string,momentId:string,orderKey:string){
  const row=await savedLibraryOriginal(uid,momentId);
  if(!row||row.basis!=='checkout_original'||(!row.path &&
      (await admin.firestore().doc('accountErasures/'+uid).get()).get('erasePersonalData')===true))return;
  const prefix='users/'+uid+'/moments/';
  const parts=String(row.path).slice(prefix.length).split('/');
  if(row.uid!==uid||row.momentId!==momentId||row.stagedOrderKey&&row.stagedOrderKey!==orderKey||
    !row.path.startsWith(prefix)||parts.length!==2||!parts[1].startsWith(momentId+'_original_')||!row.generation)
    throw Error('Checkout copy mismatch');
  const file=admin.storage().bucket().file(row.path,{generation:row.generation});
  try{
    const [meta]=await file.getMetadata();
    if(String(meta.generation)!==row.generation||meta.crc32c!==row.crc32c)throw Error('Checkout generation mismatch');
    const tokens=(m:FileMetadata)=>String(m.metadata?.firebaseStorageDownloadTokens||'').split(',').filter(Boolean);
    if(meta.metadata?.hauauAccessRevoked==='true'&&tokens(meta).length<=1)return;
    const token=randomUUID();
    const [updated]=await file.setMetadata({metadata:{firebaseStorageDownloadTokens:token,hauauAccessRevoked:'true'}});
    if(tokens(updated).some(value=>value!==token)){
      // Some storage implementations append tokens on PATCH. Reapply the
      // metadata on the exact same bytes without an intervening delete.
      const current=file.bucket.file(row.path);
      await file.copy(current,{preconditionOpts:{ifGenerationMatch:row.generation},
        metadata:{...meta.metadata,firebaseStorageDownloadTokens:token,hauauAccessRevoked:'true'}});
      const [copy]=await current.getMetadata();
      if(copy.crc32c!==row.crc32c||tokens(copy).some(value=>value!==token))throw Error('Checkout link still active');
      await libraryRef(uid,momentId).update({generation:String(copy.generation)});
    }
  }catch(error){
    if(Number((error as {code?:number}).code)!==404)throw error;
  }
}

export async function registerLibraryOriginal(uid:string,momentId:string,path:string,meta:FileMetadata,name:string,
  basis:'checkout_original'|'historical_copy',priorCount=0,maxDownloads=5,receiptId?:string,stagedOrderKey?:string){
  if(!meta.generation||!meta.crc32c||!Number.isSafeInteger(Number(meta.size)))throw Error('Unvollständige Dateiinformationen.');
  const ref=libraryRef(uid,momentId);
  const direct=basis==='checkout_original'&&stagedOrderKey&&momentId.startsWith('cs_')?stagedOrderKey:undefined;
  const revoked=await ref.firestore.runTransaction(async tx=>{
    const erasure=await tx.get(ref.firestore.doc('accountErasures/'+uid));
    if (erasure.get('erasePersonalData')===true || (basis==='historical_copy' && erasure.exists)) {
      throw Error('Account unavailable');
    }
    const withdrawn=!!direct&&await revokedPurchase(tx,{momentId,stagedOrderKey:direct},momentId,undefined,uid);
    if (basis === 'historical_copy') {
      // An editable Moment cannot adopt an uncommitted recovery file.
      if (path.startsWith('users/'+uid+'/moments/') && path.includes('/verified/recovery-')) {
        if (!receiptId) throw Error('Missing historical receipt');
        const receipt = await tx.get(ref.firestore.doc('users/'+uid+'/purchased_media/'+receiptId));
        if (storageObjectPath(receipt.get('storedUrl'),admin.storage().bucket().name) !== path) {
          throw Error('Historical recovery unavailable');
        }
      }
    }
    const saved=await tx.get(ref);
    if(saved.exists){
      if(saved.get('uid')!==uid||saved.get('path')!==path||saved.get('crc32c')!==meta.crc32c||saved.get('size')!==Number(meta.size)||
          saved.get('md5Hash')&&saved.get('md5Hash')!==meta.md5Hash)
        throw Error('Gesicherte Originaldatei hat sich geändert.');
      // A byte-identical repair of the buyer's copy can create a new GCS generation.
      if(saved.get('generation')!==String(meta.generation))tx.update(ref,{generation:String(meta.generation)});
      return withdrawn;
    }
    if (basis === 'historical_copy' && !path.startsWith('users/'+uid+'/moments/')) {
      if (!receiptId) throw Error('Missing historical receipt');
      const receipt = await tx.get(ref.firestore.doc('users/'+uid+'/purchased_media/'+receiptId));
      const avatarId = receipt.get('avatarId');
      if (!validMediaId(avatarId)) throw Error('Invalid historical avatar');
      const avatar = await tx.get(ref.firestore.doc('avatars/'+avatarId));
      if (!avatar.exists || avatar.get('deleting') || avatar.get('deletionReceipt') ||
          String(receipt.get('restoredSourceGeneration') ?? receipt.get('delivery.sourceGeneration')) !== String(meta.generation) ||
          storageObjectPath(receipt.get('delivery.mediaUrl'),admin.storage().bucket().name) !== path) {
        throw Error('Historical original unavailable');
      }
    }
    tx.create(ref,{uid,momentId,path,generation:String(meta.generation),size:Number(meta.size),crc32c:meta.crc32c,...(meta.md5Hash&&{md5Hash:meta.md5Hash}),name,
      basis,priorCount,maxDownloads,...(receiptId&&{receiptId}),...(direct&&{stagedOrderKey:direct})});
    return withdrawn;
  });
  if(revoked&&direct){
    await revokeCheckoutOriginal(uid,momentId,direct);
    throw Error('purchase-revoked');
  }
  return ref.id;
}

// Resolve every historical Moment associated with this receipt, including
// legacy IDs which differ from both the checkout session and the receipt ID.
export async function preserveHistoricalCopies(uid:string, receiptId:string, avatarId:string,
    original:string, generation:unknown, copy:string) {
  if (!copy.startsWith('users/'+uid+'/moments/'+avatarId+'/')) throw Error('Invalid buyer copy');
  const db = admin.firestore();
  const records = await db.collection(collection).where('uid','==',uid)
    .where('receiptId','==',receiptId).get();
  const matches = records.docs.filter(row => row.get('uid') === uid &&
    row.get('basis') === 'historical_copy' && row.get('path') === original);
  if (!matches.length) return;
  const [meta] = await admin.storage().bucket().file(copy).getMetadata();
  if (!meta.generation || !meta.crc32c || !generation) throw Error('Missing historical file evidence');
  await db.runTransaction(async tx => {
    if ((await tx.get(db.doc('accountErasures/'+uid))).get('erasePersonalData')===true) return;
    const current = await tx.getAll(...matches.map(row => row.ref));
    for (const row of current) {
      if (row.get('uid') !== uid || row.get('receiptId') !== receiptId ||
          row.get('basis') !== 'historical_copy' || !validMediaId(row.get('momentId')) ||
          row.id !== libraryRef(uid,row.get('momentId')).id || row.get('size') !== Number(meta.size) ||
          row.get('crc32c') !== meta.crc32c || row.get('md5Hash') && row.get('md5Hash') !== meta.md5Hash) {
        throw Error('Historical buyer copy mismatch');
      }
      if (row.get('path') === copy && row.get('generation') === String(meta.generation)) continue;
      if (row.get('path') !== original || row.get('generation') !== String(generation)) {
        throw Error('Historical source changed');
      }
      tx.update(row.ref, {path:copy, generation:String(meta.generation)});
    }
  });
}

export async function libraryRevoked(tx:FirebaseFirestore.Transaction,uid:string,row:FirebaseFirestore.DocumentData){
  return await revokedPurchase(tx,row,row.momentId,undefined,uid)||await ghostAccessRevoked(tx,uid,row);
}

export async function libraryClaim(uid:string,id:string){
  const row=await admin.firestore().collection(collection).doc(id).get();
  if(!row.get('path'))return null;
  if(row.get('uid')===uid&&await row.ref.firestore.runTransaction(tx=>libraryRevoked(tx,uid,row.data()!),{readOnly:true}))return null;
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
      const original=receipt.get('mediaUrl')||receipt.get('originalUrl');
      if(!receipt.exists||receipt.get('momentId')||receipt.get('avatarId')!==m.avatarId||
        (receipt.get('type')??'image')!==(m.type??'image')||!original||original!==m.originalUrl||
        (receipt.get('documentId')&&m.documentId&&receipt.get('documentId')!==m.documentId))return null;
    }
  }
  if(!receipt.exists)return null;
  const r=receipt.data()!,momentId=r.momentId??(data.collection==='moments'?data.id:r.stripeSessionId??receipt.id);
  if(!validMediaId(momentId))return null;
  const existing=await libraryRef(uid,momentId).get();
  if(existing.exists){
    if(existing.get('uid')!==uid||existing.get('momentId')!==momentId||
      await buyer.firestore.runTransaction(tx=>libraryRevoked(tx,uid,existing.data()!),{readOnly:true}))
      throw Error('purchase-revoked');
    return libraryPage(existing.id);
  }
  if(await buyer.firestore.runTransaction(tx=>revokedPurchase(tx,r,momentId,undefined,uid),{readOnly:true}))
    throw Error('purchase-revoked');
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
  let path=[r.storedUrl,m.storedUrl,r.mediaUrl||r.originalUrl,r.delivery?.mediaUrl].map(url=>storageObjectPath(url,bucket.name)).find(p=>p&&
    (p.startsWith('users/'+uid+'/moments/'+r.avatarId+'/')||r.delivery?.sourceGeneration&&storageObjectPath(r.delivery.mediaUrl,bucket.name)===p));
  if (!path) {
    const {recoverRetiredLink}=await import('./mediaMoment');
    const restored=await recoverRetiredLink(receipt,r.delivery?.mediaUrl || r.mediaUrl || r.originalUrl);
    path=storageObjectPath(restored,bucket.name);
  }
  if(!path)return null;
  const buyerCopy=path.startsWith('users/'+uid+'/moments/'+r.avatarId+'/');
  const version=r.restoredSourceGeneration??r.delivery?.sourceGeneration;
  if(!buyerCopy&&(!version||storageObjectPath(r.delivery?.mediaUrl,bucket.name)!==path))return null;
  const [meta]=await bucket.file(path).getMetadata();
  if(!buyerCopy&&String(meta.generation)!==String(version))return null;
  if (buyerCopy) {
    const source = storageObjectPath(r.delivery?.mediaUrl || r.mediaUrl || r.originalUrl, bucket.name);
    if (source && (source.startsWith('avatars/'+r.avatarId+'/') ||
        r.delivery?.sellerId && source.startsWith('users/'+r.delivery.sellerId+'/uploads/'))) {
      const original = await bucket.file(source).getMetadata().then(([info])=>info).catch(error=>{
        // Some historical receipts outlive their seller. This buyer-only
        // fallback must never serve as independent proof during deletion.
        if (Number((error as {code?:number}).code) !== 404) throw error;
        return null;
      });
      if (original && ((version ? String(original.generation) !== String(version) :
          !(Date.parse(original.timeCreated || '') <= receipt.createTime!.toMillis())) ||
          !original.crc32c || original.crc32c !== meta.crc32c || Number(original.size) !== Number(meta.size) ||
          original.md5Hash && original.md5Hash !== meta.md5Hash)) {
        throw Error('Historical buyer copy mismatch');
      }
    }
  }
  const count=[r.downloadCount,m.downloadCount].filter(n=>Number.isSafeInteger(n)&&n>=0);
  const max=Number.isSafeInteger(r.maxDownloads)&&r.maxDownloads>0?r.maxDownloads:5;
  return libraryPage(await registerLibraryOriginal(uid,momentId,path,meta,r.mediaName||'Media','historical_copy',Math.max(0,...count),max,receipt.id));
}
