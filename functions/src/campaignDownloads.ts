import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions/v1';
import {isGemaReservation,musicTermsForCountry,recordMusicDownload} from './mediaMusicLicense';
import {randomUUID} from 'crypto';
import {resolveLibraryFile} from './libraryDelivery';

const chunkSize=1024*1024;
const invalid=()=>new functions.https.HttpsError('permission-denied','Download für dieses Konto nicht verfügbar.');
type Download={attempt:string;next:number;size:number;generation:string;expires:number;completed:boolean;count:number;issuedAt?:number};
export async function campaignFile(uid:string,data:any, reserveTdm?:()=>void){
  if(data.action==='resolve')return {page:await resolveLibraryFile(uid,data)};
  if(!/^[a-f0-9]{64}$/.test(data.order)||!Number.isSafeInteger(data.index)||data.index<0)throw invalid();
  const db=admin.firestore();
  let order=db.collection('campaignMediaOrders').doc(data.order);
  const stored=await order.get();
  const checkClaim=(cart:FirebaseFirestore.DocumentSnapshot)=>{
    if(cart.get('state')!=='paid'||cart.get('claimedBy')!==uid||cart.get('revokedFileIndexes')?.includes(data.index))throw invalid();
  };
  let saleId=order.id+'_'+data.index, momentId=saleId;
  let licenseCountry=stored.get('licenseCountry'),licensePaidAt=stored.get('paidAt');
  let line=stored.data()?.lines?.[data.index],source:FirebaseFirestore.DocumentData|undefined;
  if(stored.exists){
    checkClaim(stored);
    if(!line)throw invalid();
  }else{
    order=db.collection('mediaCheckoutOrders').doc(data.order);
    const single=(await order.get()).data();
    if(!single){
      order=db.collection('mediaLibraryDeliveries').doc(data.order);
      source=(await order.get()).data();
      if(!source||source.uid!==uid||data.index!==0)throw invalid();
      momentId=source.momentId;saleId=source.saleId??order.id;
      line={mediaName:source.name,musicLicense:source.musicLicense};
    }else{
      if(data.index!==0||single.userId!==uid||single.fulfilled!==true||single.staged!==true||
          single.managed!==true||!single.musicLicense||single.duplicate||single.settlementReview||single.musicRefundState||
          typeof single.sessionId!=='string'||!single.sessionId.startsWith('cs_'))throw invalid();
      const payment=await db.doc('users/'+uid+'/transactions/'+single.sessionId).get();
      if(payment.get('type')!=='media_purchase'||payment.get('status')!=='completed'||
         payment.get('stripeSessionId')!==single.sessionId)throw invalid();
      saleId=single.sessionId; momentId=single.sessionId;
      licenseCountry=single.licenseCountry;licensePaidAt=single.licensePaidAt;
      line={stage:order.id,mediaName:single.mediaName,musicLicense:single.musicLicense};
    }
  }
  const license=!source&&line.musicLicense?.schema==='society-download-v1'
    ? musicTermsForCountry(line.musicLicense,licenseCountry,licensePaidAt) : line.musicLicense;
  if(isGemaReservation(license))reserveTdm?.();
  const delivery=order.collection('downloads').doc(String(data.index));
  const file=admin.storage().bucket().file(source?.path??'protectedMediaCheckout/'+line.stage+'/original');
  if(data.action==='begin'){
    const [meta]=await file.getMetadata();
    const size=Number(meta.size),generation=String(meta.generation);
    if(!Number.isSafeInteger(size)||size<0||!meta.generation)throw invalid();
    if(source&&(generation!==source.generation||meta.crc32c!==source.crc32c||source.md5Hash&&meta.md5Hash!==source.md5Hash||size!==source.size))throw invalid();
    return db.runTransaction(async tx=>{
      if(stored.exists)checkClaim(await tx.get(order));
      const previous=(await tx.get(delivery)).data() as Download|undefined;
      const count=previous?.count??source?.priorCount??0;
      if(previous&&previous.generation!==generation&&!source)throw invalid();
      if(count>=(source?.maxDownloads??5))throw new functions.https.HttpsError('resource-exhausted','Downloadlimit erreicht.');
      const attempt=randomUUID();
      tx.set(delivery,{uid,count,attempt,generation,size,next:0,expires:Date.now()+3600000,completed:false});
      return {attempt,size,chunkSize,name:line.mediaName,mime:String(meta.contentType||'application/octet-stream')};
    });
  }
  const assertActive=(d:Download|undefined)=>{
    if(!d||d.attempt!==data.attempt||d.expires<Date.now())throw invalid();
    return d;
  };
  if(data.action==='finish'){
    if(typeof data.attempt!=='string'||!/^[a-f0-9-]{36}$/.test(data.attempt))throw invalid();
    const completed=delivery.collection('receipts').doc(data.attempt);
    const existing=await completed.get();
    if(existing.exists){
      if(existing.get('uid')!==uid||existing.get('crc32c')!==data.crc32c)throw invalid();
      return {ok:true};
    }
    const d=assertActive((await delivery.get()).data() as Download|undefined);
    const [meta]=await file.getMetadata();
    if(String(meta.generation)!==d.generation||!meta.crc32c||meta.crc32c!==data.crc32c)throw invalid();
    return db.runTransaction(async tx=>{
      if(stored.exists)checkClaim(await tx.get(order));
      const receipt=await tx.get(completed);
      if(receipt.exists){if(receipt.get('uid')!==uid||receipt.get('crc32c')!==data.crc32c)throw invalid();return {ok:true};}
      const state=assertActive((await tx.get(delivery)).data() as Download|undefined);
      if(state.next!==state.size)throw invalid();
      if(!state.completed){
        const moment=db.doc('users/'+uid+'/moments/'+momentId),exists=await tx.get(moment);
        const receipt=source?.receiptId?await tx.get(db.doc('users/'+uid+'/purchased_media/'+source.receiptId)):null;
        if(license)recordMusicDownload(tx,license,saleId,state.attempt,state.size,state.issuedAt??Date.now(),true);
        tx.update(delivery,{completed:true,count:state.count+1});
        tx.create(completed,{uid,order:order.id,index:data.index,saleId,momentId,name:line.mediaName,
          path:file.name,bytes:state.size,generation:state.generation,basis:source?.basis??'checkout_original',
          crc32c:meta.crc32c,...(meta.md5Hash&&{md5Hash:meta.md5Hash}),receivedAt:admin.firestore.FieldValue.serverTimestamp()});
        if(exists.exists)tx.update(moment,{downloadCount:state.count+1});
        if(receipt?.exists)tx.update(receipt.ref,{downloadCount:state.count+1});
      }
      return {ok:true};
    });
  }
  const d=assertActive((await delivery.get()).data() as Download|undefined);
  const offset=data.offset;
  if(data.action!=='chunk'||d.completed||!Number.isSafeInteger(offset)||offset<0||offset>=d.size||offset%chunkSize||
     (offset!==d.next&&Math.min(offset+chunkSize,d.size)!==d.next))throw invalid();
  const end=Math.min(d.size,offset+chunkSize);
  const [bytes]=await file.bucket.file(file.name,{generation:d.generation}).download({start:offset,end:end-1,validation:false});
  if(bytes.length!==end-offset)throw Error('Unvollständiger Download.');
  await db.runTransaction(async tx=>{
    if(stored.exists)checkClaim(await tx.get(order));
    const state=assertActive((await tx.get(delivery)).data() as Download|undefined);
    if(state.completed||state.next!==offset&&state.next!==end)throw invalid();
    if(state.next===offset){
      const now=Date.now();
      const issued=!!license&&end===state.size;
      if(issued)recordMusicDownload(tx,license,saleId,state.attempt,state.size,now,false);
      tx.update(delivery,{next:end,expires:now+3600000,...(issued&&{issuedAt:now})});
    }
  });
  return {bytes:bytes.toString('base64')};
}
export const campaignMediaDownload=functions.https.onCall((data,ctx)=>{
  if(!ctx.auth)throw invalid();
  return campaignFile(ctx.auth.uid,data,()=>{
    ctx.rawRequest.res?.setHeader('TDM-Reservation','1');
    ctx.rawRequest.res?.setHeader('TDM-Policy','https://www.gema.de/de/w/text-and-data-mining-vorbehalt-ki');
  });
});
