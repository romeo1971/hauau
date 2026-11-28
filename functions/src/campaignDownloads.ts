import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions/v1';
import {randomUUID} from 'crypto';

const chunkSize=1024*1024;
const invalid=()=>new functions.https.HttpsError('permission-denied','Download für dieses Konto nicht verfügbar.');
type Download={attempt:string;next:number;size:number;generation:string;expires:number;completed:boolean;count:number};
export async function campaignFile(uid:string,data:any){
  if(!/^[a-f0-9]{64}$/.test(data.order)||!Number.isInteger(data.index)||data.index<0||data.index>3)throw invalid();
  const db=admin.firestore(),order=db.collection('campaignMediaOrders').doc(data.order);
  const delivery=order.collection('downloads').doc(String(data.index));
  const stored=await order.get(),line=stored.data()?.lines[data.index];
  if(stored.get('state')!=='paid'||stored.get('claimedBy')!==uid||!line)throw invalid();
  const file=admin.storage().bucket().file('protectedMediaCheckout/'+line.stage+'/original');
  if(data.action==='begin'){
    const [meta]=await file.getMetadata();
    const size=Number(meta.size),generation=String(meta.generation);
    if(!Number.isSafeInteger(size)||size<0||!meta.generation)throw invalid();
    return db.runTransaction(async tx=>{
      const previous=(await tx.get(delivery)).data() as Download|undefined;
      const count=previous?.count||0;
      if(count>=5)throw new functions.https.HttpsError('resource-exhausted','Downloadlimit erreicht.');
      const attempt=randomUUID();
      tx.set(delivery,{uid,count,attempt,generation,size,next:0,expires:Date.now()+3600000,completed:false});
      return {attempt,size,chunkSize,name:line.mediaName,mime:String(meta.contentType||'application/octet-stream')};
    });
  }
  const assertActive=(d:Download|undefined)=>{
    if(!d||d.attempt!==data.attempt||d.expires<Date.now())throw invalid();
    return d;
  };
  const d=assertActive((await delivery.get()).data() as Download|undefined);
  if(data.action==='finish'){
    const [meta]=await file.getMetadata();
    if(String(meta.generation)!==d.generation||!meta.crc32c||meta.crc32c!==data.crc32c)throw invalid();
    return db.runTransaction(async tx=>{
      const state=assertActive((await tx.get(delivery)).data() as Download|undefined);
      if(state.next!==state.size)throw invalid();
      if(!state.completed){
        const moment=db.doc('users/'+uid+'/moments/'+data.order+'_'+data.index),exists=await tx.get(moment);
        tx.update(delivery,{completed:true,count:state.count+1});
        tx.create(delivery.collection('receipts').doc(state.attempt),{uid,bytes:state.size,generation:state.generation,
          crc32c:meta.crc32c,receivedAt:admin.firestore.FieldValue.serverTimestamp()});
        if(exists.exists)tx.update(moment,{downloadCount:state.count+1});
      }
      return {ok:true};
    });
  }
  const offset=data.offset;
  if(data.action!=='chunk'||d.completed||!Number.isSafeInteger(offset)||offset<0||offset>=d.size||offset%chunkSize||
     (offset!==d.next&&Math.min(offset+chunkSize,d.size)!==d.next))throw invalid();
  const end=Math.min(d.size,offset+chunkSize);
  const [bytes]=await file.bucket.file(file.name,{generation:d.generation}).download({start:offset,end:end-1,validation:false});
  if(bytes.length!==end-offset)throw Error('Unvollständiger Download.');
  await db.runTransaction(async tx=>{
    const state=assertActive((await tx.get(delivery)).data() as Download|undefined);
    if(state.completed||state.next!==offset&&state.next!==end)throw invalid();
    if(state.next===offset)tx.update(delivery,{next:end,expires:Date.now()+3600000});
  });
  return {bytes:bytes.toString('base64')};
}
export const campaignMediaDownload=functions.https.onCall((data,ctx)=>{
  if(!ctx.auth)throw invalid();
  return campaignFile(ctx.auth.uid,data);
});
