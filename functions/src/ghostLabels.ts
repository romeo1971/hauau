import * as admin from 'firebase-admin';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {onSchedule} from 'firebase-functions/v2/scheduler';
import {campaignRole} from './campaignCatalog';
import {isLiveAvatar} from './avatarPublication';
import {accountDeletionPending} from './stripeAccountOwner';
import {identityUrl,mediaFolders,mediaKey,MediaType,readMediaOffer,runMediaTransaction,sourceVersion,validMediaId} from './mediaPricing';
import {directSaleTerritories,needsMusicTariff,quoteMusicLicense} from './mediaMusicLicense';
import {sourcePath,purchasedMoment} from './mediaMoment';
import {publishedItems,requireReadySeller} from './mediaTimeline';
import {GhostAsset,ghostSampleUrl,stageGhostMedia} from './ghostMedia';
import {libraryPage,libraryRef} from './libraryDelivery';
import {prepareGhostEntry,syncGhostWallet,zeroGhostAmounts} from './ghostWallet';
import {invoiceBasis} from './invoiceBasis';
import {ghostAccessRevoked} from './mediaBuyerAccess';
import {galleryMediaUsable} from './galleryStorageTier';

const db=()=>admin.firestore();
const config=()=>db().doc('campaignSettings/ghostAvatar');
const labels=()=>db().collection('ghostSubmissions');
const listings=()=>db().collection('ghostListings');
const queue=()=>db().collection('ghostRevealQueue');
const invalid=()=>new HttpsError('invalid-argument','Ungültige White-Label-Angaben.');
const unavailable=()=>new HttpsError('failed-precondition','White Label nicht verfügbar.');
const denied=()=>new HttpsError('permission-denied','Keine Berechtigung.');
const nowStamp=()=>admin.firestore.FieldValue.serverTimestamp();
const documentOrder=()=>admin.firestore.FieldPath.documentId();
export const neutralName=(id:string)=>'GHOST – White Label #'+id;
function id(value:unknown){if(!validMediaId(value))throw invalid();return value;}
function privateText(value:unknown){if(typeof value!=='string'||!value.trim()||value.length>250)throw invalid();return value.trim();}
async function live(tx:FirebaseFirestore.Transaction,avatarId:string){
  const [setting,avatar]=await tx.getAll(config(),db().collection('avatars').doc(id(avatarId)));
  if(setting.get('avatarId')!==avatar.id || setting.get('ownerId')!==avatar.get('userId') ||
    !avatar.get('ghostGallery')||!isLiveAvatar(avatar))throw unavailable();
}

async function source(tx:FirebaseFirestore.Transaction,ref:any,uid:string,expected?:FirebaseFirestore.DocumentData,exclusive=true,cash=expected?.cashCents??0,forPublication=false,use?:'reserved'){
  const offer=await readMediaOffer(tx,ref,use);
  if(offer.sellerId!==uid || offer.avatar.get('deleting') || !offer.releaseRights || offer.bundleOnly)throw unavailable();
  const path=sourcePath(offer,offer.mediaUrl);
  if(!path)throw unavailable();
  const generation=String((await admin.storage().bucket().file(path).getMetadata())[0].generation);
  const version=sourceVersion(offer);
  if(expected && (expected.version!==version||expected.generation!==generation))throw unavailable();
  if(cash){
    if(offer.currency!=='eur'||offer.cents!==cash||cash<50) throw unavailable();
    requireReadySeller((await tx.get(db().doc('users/'+uid))).data(),offer);
  }
  const directCountries=directSaleTerritories(offer.musicRights);
  const licensedDownload=!!directCountries||needsMusicTariff(offer.musicRights?.kind);
  let license=null;
  try{
    license=await quoteMusicLicense(tx,[offer],{buyerId:null,grossCents:cash,currency:'eur',method:cash?'stripe':'free',bundle:false,generation,platformMerchant:!!cash});
  }catch(error){
    // Editorial approval may precede the tariff. Public availability and every purchase recheck the actual rights.
    if(!forPublication||!cash||!licensedDownload||!offer.saleRights||
      (error as {details?:{reason?:string}}).details?.reason!=='music_license')throw error;
  }
  const checked={generation,version,path,name:offer.mediaName,type:offer.mediaType,license,licensedDownload,directCountries,declarationId:offer.musicRights?.receiptId,explicitContent:offer.explicitContent===true};
  if(!exclusive)return checked;
  const campaigns=await tx.get(db().collection('ownerCampaigns').where('owners','array-contains',uid).select('items','candidates','published','confirmed'));
  if(campaigns.docs.some(c=>(c.get('published') || c.get('confirmed')?.includes(uid)) &&
      [...(c.get('items')??[]),...(c.get('candidates')??[])].some(item=>item.version===version)))throw unavailable();
  const circles=await tx.get(offer.avatar.ref.collection('circles').where('active','==',true).select('posts'));
  if(circles.docs.some(c=>c.get('posts')?.some((p:any)=>p.type===offer.mediaType&&p.documentId===offer.documentId)))throw unavailable();
  if(isLiveAvatar(offer.avatar)){
    const profile=offer.avatar.data()!;
    if([profile.avatarImageUrl,profile.training?.heroVideoUrl,...(Array.isArray(profile.imageUrls)?profile.imageUrls:[]).filter((url:string)=>profile.imageTimeline?.explorerVisible?.[url])].includes(offer.mediaUrl) ||
       (await publishedItems(tx,null,offer.avatar,{},offer)).length)throw unavailable();
  }
  return checked;
}

async function submit(uid:string,d:any){
  if(!/^[a-zA-Z0-9-]{16,80}$/.test(d.requestId)||d.rights!==true||
    !Number.isSafeInteger(d.points)||d.points<1||!Number.isInteger(d.weeks)||d.weeks<1||d.weeks>4||
    !Number.isSafeInteger(d.releaseAt)||d.releaseAt<Date.now()||
    !Number.isInteger(d.offset)||Math.abs(d.offset)>840)throw invalid();
  const artist=privateText(d.artist),title=privateText(d.title);
  const neutralText=d.neutralText??'';
  if(typeof neutralText!=='string'||neutralText.length>130000)throw invalid();
  const input={avatarId:id(d.avatarId),documentId:id(d.documentId),mediaId:id(d.mediaId),mediaType:d.mediaType};
  const row=labels().doc(mediaKey([uid,d.requestId]).slice(0,24));
  return db().runTransaction(async tx=>{
    const prior=await tx.get(row);
    if(prior.exists)return {id:row.id};
    const cashCents=d.cashRights===true?d.expectedCents:0;
    if(d.cashRights===true&&(!Number.isSafeInteger(cashCents)||cashCents<50))throw invalid();
    const file=await source(tx,input,uid,undefined,true,cashCents,true);
    tx.create(row,{input,sellerId:uid,artist,title,neutralText,releaseAt:d.releaseAt,offset:d.offset,
      startAt:d.releaseAt-d.weeks*7*86400000,points:d.points,version:file.version,generation:file.generation,
      ...(cashCents&&{cashCents,creditEligible:!file.licensedDownload}),state:'submitted',rights:{uid,version:file.version,generation:file.generation,acceptedAt:nowStamp(),terms:cashCents?'ghost-platform-resale-v1':'ghost-exclusive-free-v1'},createdAt:Date.now()});
    return {id:row.id};
  });
}

async function manage(uid:string,d:any) {
  if(await campaignRole(uid)!=='principal')throw denied();
  if(d.action==='desk'){
    const [owned,setting]=await Promise.all([db().collection('avatars').where('userId','==',uid).get(),config().get()]);
    let q=labels().orderBy(documentOrder()).limit(31);
    if(d.after)q=q.startAfter(id(d.after));
    const rows=(await q.get()).docs;
    return {avatarId:setting.get('avatarId')??null,avatars:owned.docs.filter(s=>!s.get('deleting')).map(s=>({id:s.id,name:s.get('nickname')||s.get('firstName')||'Avatar',live:isLiveAvatar(s)})),
      next:rows.length>30?rows[29].id:null,rows:rows.slice(0,30).map(s=>({id:s.id,artist:s.get('artist'),title:s.get('title'),state:s.get('state'),points:s.get('points'),cashCents:s.get('cashCents')??null,creditEligible:s.get('creditEligible')!==false,releaseAt:s.get('releaseAt')}))};
  }
  if(d.action==='activate'){
    const avatar=db().collection('avatars').doc(id(d.avatarId));
    return db().runTransaction(async tx=>{
      const [a,c]=await tx.getAll(avatar,config());
      if(!a.exists||a.get('userId')!==uid||a.get('deleting'))throw denied();
      if(c.exists && c.get('avatarId')!==avatar.id){
        if((await tx.get(db().collection('avatars').doc(c.get('avatarId')))).exists)throw unavailable();
      }
      tx.set(config(),{ownerId:uid,avatarId:avatar.id});
      tx.update(avatar,{ghostGallery:true,updatedAt:Date.now()});
      return {avatarId:avatar.id};
    });
  }
  const row=labels().doc(id(d.id));
  if(d.action==='review'){
    const r=(await row.get()).data();
    if(!r||!['submitted','reviewed'].includes(r.state))throw unavailable();
    const file=await db().runTransaction(tx=>source(tx,r.input,r.sellerId,r,true,r.cashCents??0,true));
    if(!r.assets){
      const assets=await stageGhostMedia(row.id,file.path,file.generation,file.type,file.name,r.neutralText);
      const kept=await db().runTransaction(async tx=>{
        const actual=await tx.get(row);
        if(actual.get('state')!=='submitted'||actual.get('assets'))return false;
        tx.update(row,{state:'reviewed',assets});return true;
      });
      if(!kept)await Promise.all(Object.values(assets).map(f=>admin.storage().bucket().file(f.path,{generation:f.generation}).delete({ignoreNotFound:true})));
    }
    const current=await row.get();
    if(current.get('state')!=='reviewed')throw unavailable();
    const fileToReview=current.get('assets.neutral');
    const [url,previewUrl]=await Promise.all([ghostSampleUrl(fileToReview),ghostSampleUrl(current.get('assets.preview'))]);
    return {url,previewUrl,version:mediaKey([fileToReview.path,fileToReview.generation])};
  }
  return db().runTransaction(async tx=>{
    const r=(await tx.get(row)).data();if(!r)throw unavailable();
    if(d.action==='withdraw'){
      tx.update(row,{state:'withdrawn',withdrawnBy:uid,withdrawnAt:nowStamp()});tx.delete(listings().doc(row.id));return {ok:true};
    }
    if(d.action!=='publish'||d.reviewed!==true||!Number.isSafeInteger(d.points)||d.points<1||!r.assets||
       d.version!==mediaKey([r.assets.neutral.path,r.assets.neutral.generation]))throw invalid();
    if(r.state==='active'&&d.points===r.points)return {ok:true};
    if(r.state!=='reviewed'||r.releaseAt<=Date.now())throw unavailable();
    const setting=await tx.get(config()),avatarId=setting.get('avatarId');if(!avatarId)throw unavailable();
    await live(tx,avatarId);
    const {explicitContent,licensedDownload}=await source(tx,r.input,r.sellerId,r,true,r.cashCents??0,true);
    tx.update(row,{state:'active',points:d.points,reviewedBy:uid,reviewedAt:nowStamp(),avatarId,explicitContent,...(r.cashCents&&{creditEligible:!licensedDownload})});
    tx.create(listings().doc(row.id),{avatarId,type:r.input.mediaType,points:d.points,startAt:r.startAt,releaseAt:r.releaseAt});
    tx.create(queue().doc(row.id),{dueAt:r.releaseAt});
    return {ok:true};
  });
}

// Frozen editions keep the publication label if their original has since been replaced.
async function editionAdvisory(tx:FirebaseFirestore.Transaction,r:FirebaseFirestore.DocumentData,publicListing=false){
  const {avatarId,mediaType,documentId}=r.input;
  const original=await tx.get(db().collection('avatars').doc(avatarId).collection(mediaFolders[mediaType as MediaType]).doc(documentId));
  if(publicListing && original.exists && !await galleryMediaUsable(original,tx))return null;
  if(original.exists && sourceVersion({key:mediaKey([avatarId,mediaType,documentId]),sellerId:r.sellerId,
    mediaUrl:identityUrl(original.data()!),sourceCreatedAt:original.createTime!})===r.version)return original.get('explicitContent')===true;
  return r.explicitContent===true;
}
async function catalog(d:any,uid?:string){
  return db().runTransaction(async tx=>{
    await live(tx,d.avatarId);
    const now=Date.now();
    let q=listings().where('startAt','<=',now).orderBy('startAt','desc').orderBy(documentOrder(),'desc').limit(21);
    if(d.after){if(!Number.isSafeInteger(d.after.time))throw invalid();q=q.startAfter(d.after.time,id(d.after.id));}
    const page=(await tx.get(q)).docs, list=page.slice(0,20);
    const rows=[];
    for(const item of list){
      const x=item.data();if(x.avatarId!==d.avatarId)continue;
      const revealed=x.releaseAt<=now;
      const privateRow=await tx.get(labels().doc(item.id)),r=privateRow.data();
      if(!r||r.state!=='active')continue;
      const holder=uid?await tx.get(labels().doc(item.id).collection('holders').doc(uid)):null;
      if(holder?.exists&&await ghostAccessRevoked(tx,uid!,holder.data()!))continue;
      let cashCents=r.cashCents,explicitContent,creditEligible=r.creditEligible;
      if(!revealed && !holder?.exists){
        try{
          const current=await source(tx,r.input,r.sellerId,r,false);
          explicitContent=current.explicitContent;
          if(current.licensedDownload)creditEligible=false;
        }catch(error){
          if(!['not-found','failed-precondition','permission-denied',404].includes((error as {code:string|number}).code))throw error;
          if(!cashCents||!r.creditEligible)continue;
          try{explicitContent=(await source(tx,r.input,r.sellerId,r,false,0)).explicitContent;}catch(freeError){
            if(!['not-found','failed-precondition','permission-denied',404].includes((freeError as {code:string|number}).code))throw freeError;
            continue;
          }
          cashCents=0;
        }
      }else{
        explicitContent=await editionAdvisory(tx,r,!holder?.exists);
        if(explicitContent===null)continue;
      }
      rows.push({id:item.id,name:neutralName(item.id),releaseAt:x.releaseAt,points:x.points,type:x.type,revealed,explicitContent,
        ...(cashCents&&{cashCents,creditEligible,previewAllowed:creditEligible}),
        ...(holder?.exists&&{page:libraryPage(libraryRef(uid!,holder.get('receiptId')).id)}),
        ...(revealed&&{artist:r.artist,title:r.title})});
    }
    return {now,rows,next:page.length>20?{time:list[19].get('startAt'),id:list[19].id}:null};
  });
}

export async function cashWhiteLabel(tx:FirebaseFirestore.Transaction,labelId:string,uid:string,amount:number,at=Date.now(),reservedTariff=false,use?:'reserved'){
  const row=labels().doc(id(labelId));
  const data=(await tx.get(row)).data();
  if(!data||data.state!=='active'||data.rights?.terms!=='ghost-platform-resale-v1'||data.cashCents!==amount||
    data.sellerId===uid||!Number.isSafeInteger(amount)||amount<50||data.startAt>at||data.releaseAt<=at)throw unavailable();
  await live(tx,data.avatarId);
  const checked=await source(tx,data.input,data.sellerId,data,Date.now()<data.releaseAt,amount,reservedTariff,use);
  return {row,data,license:checked.license,directCountries:checked.directCountries,declarationId:checked.declarationId,explicitContent:checked.explicitContent};
}

export async function redeemWhiteLabel(uid:string,d:any){
  if(d.paymentMethod!=='ghost'||!Number.isSafeInteger(d.expectedPoints))throw invalid();
  await syncGhostWallet(uid);
  const row=labels().doc(id(d.whiteLabelId)), buyer=db().collection('users').doc(uid);
  const receiptId='ghost_'+row.id, library=libraryRef(uid,receiptId);
  return runMediaTransaction(db(),async tx=>{
    const holder=row.collection('holders').doc(uid);
    const existing=await tx.get(holder);
    if(existing.exists&&await ghostAccessRevoked(tx,uid,existing.data()!))throw unavailable();
    if(existing.exists)return {page:libraryPage(library.id),created:false,...(existing.get('paymentMethod')!=='stripe'&&{amount:0})};
    if(await accountDeletionPending(tx,uid))throw unavailable();
    const job=queue().doc(row.id);
    const [saved,listing,profile,reveal]=await tx.getAll(row,listings().doc(row.id),buyer,job);
    const r=saved.data(),now=Date.now();
    if(!r||r.creditEligible===false||!listing.exists||!reveal.exists||r.state!=='active'||r.points!==d.expectedPoints||now<r.startAt||now>=r.releaseAt)throw unavailable();
    const lock=await tx.get(row.collection('cashReservations').doc(uid));
    if(lock.get('pending')) throw new HttpsError('failed-precondition','Für dieses White Label ist eine Kartenzahlung offen.');
    await live(tx,r.avatarId);
    let explicitContent;
    try{explicitContent=(await source(tx,r.input,r.sellerId,r,true,0)).explicitContent;}catch{throw unavailable();}
    const debit=await prepareGhostEntry(tx,uid,'redeem_'+receiptId,-r.points,'redeem',{avatarId:r.avatarId,documentId:row.id,receiptId});
    if(Date.now()>=r.releaseAt)throw unavailable();
    const mediaName=neutralName(row.id),page=libraryPage(library.id),file=r.assets.neutral as GhostAsset;
    const shared={avatarId:r.avatarId,documentId:row.id,mediaId:row.id,mediaName,mediaUrl:page,storedUrl:page,ghostPoints:r.points,explicitContent,
      price:0,amount:0,credits:0,paymentMethod:'ghost',...zeroGhostAmounts};
    const stamp=nowStamp();
    const basis={...invoiceBasis(shared,'G-'+receiptId,now,uid,profile.data()),confirmationOnly:true};
    debit();
    tx.create(library,{...file,uid,momentId:receiptId,receiptId,basis:'ghost_neutral',name:mediaName+'.'+file.extension,priorCount:0,maxDownloads:5});
    tx.create(buyer.collection('purchased_media').doc(receiptId),{...shared,type:r.input.mediaType,purchasedAt:stamp,momentId:receiptId,transactionId:receiptId,downloadPage:page});
    tx.create(buyer.collection('moments').doc(receiptId),{...purchasedMoment(uid,receiptId,{...shared,mediaType:r.input.mediaType},'ghost'),
      ...shared,copyPending:false,receiptId,downloadPage:page});
    tx.create(buyer.collection('transactions').doc(receiptId),{...shared,userId:uid,type:'media_purchase',mediaType:r.input.mediaType,status:'completed',
      receiptId,invoiceNumber:basis.invoiceNumber,invoiceBasis:basis,createdAt:stamp});
    tx.create(db().collection('users').doc(r.sellerId).collection('ghostRedemptions').doc(mediaKey([uid,receiptId])),
      {...zeroGhostAmounts,ghostPoints:r.points,avatarId:r.input.avatarId,trackVersion:r.version,mediaName,at:stamp});
    tx.update(job,{holders:admin.firestore.FieldValue.increment(1)});
    tx.create(holder,{receiptId,redeemedAt:stamp,revealed:false});
    return {page,amount:0,created:true};
  });
}

export async function revealGhostLabels(){
  const due=await queue().where('dueAt','<=',Date.now()).limit(50).get();
  for(const job of due.docs){
    const row=labels().doc(job.id);
    // Each committed holder leaves this query, so retries need no mutable cursor.
    const holders=await row.collection('holders').where('revealed','==',false).limit(50).get();
    for(const holder of holders.docs){
      await db().runTransaction(async tx=>{
        const [s,h]=await tx.getAll(row,holder.ref),r=s.data();
        if(!r||r.releaseAt>Date.now()||!h.exists||h.get('revealed'))return;
        const uid=holder.id,receiptId=h.get('receiptId'),buyer=db().collection('users').doc(uid);
        if(await ghostAccessRevoked(tx,uid,h.data()!)){
          tx.update(holder.ref,{revealed:true,withheldAfterRefund:true});
          return;
        }
        const [moment,erasure]=await tx.getAll(buyer.collection('moments').doc(receiptId),db().collection('accountErasures').doc(uid));
        if(erasure.get('erasePersonalData')===true) {
          tx.update(holder.ref,{revealed:true,withheldAfterErasure:true});
          return;
        }
        const explicitContent=await editionAdvisory(tx,r);
        const official=libraryRef(uid,'official_'+receiptId),file=r.assets.official as GhostAsset;
        const name=r.artist+' – '+r.title,page=libraryPage(official.id);
        tx.create(official,{...file,uid,momentId:'official_'+receiptId,basis:'ghost_official',...(h.get('chargeId')&&{chargeId:h.get('chargeId')}),...(h.get('musicLicense')&&{musicLicense:h.get('musicLicense'),saleId:h.get('saleId')}),
          name:name.replace(/[\\/\r\n]/g,'_')+'.'+file.extension,priorCount:0,maxDownloads:5});
        if(!erasure.exists)tx.create(buyer.collection('ghostReveals').doc(row.id),{artist:r.artist,title:r.title,releaseAt:r.releaseAt,name:neutralName(row.id),officialPage:page,explicitContent});
        if(moment.exists)tx.update(moment.ref,{originalFileName:name,officialPage:page,explicitContent});
        tx.update(holder.ref,{revealed:true});
      });
    }
    if(holders.size<50)await db().runTransaction(async tx=>{
      const current=await tx.get(job.ref);
      if(!current.exists||current.get('dueAt')>Date.now())return;
      const rest=await tx.get(row.collection('holders').where('revealed','==',false).limit(1));
      if(rest.empty)tx.delete(job.ref);
    });
  }
}
export const ghostRelease=onSchedule({schedule:'* * * * *',region:'us-central1',timeZone:'UTC',retryCount:3},revealGhostLabels);
export const ghostLabelAction=onCall({region:'us-central1',memory:'2GiB',concurrency:1,timeoutSeconds:540},async req=>{
  const d=req.data??{};
  if(d.action==='list')return catalog(d,req.auth?.uid);
  if(d.action==='preview'){
    const file=await db().runTransaction(async tx=>{
      const row=await tx.get(labels().doc(id(d.id))),r=row.data();
      if(!r||r.creditEligible===false||r.state!=='active'||r.startAt>Date.now())throw unavailable();
      await live(tx,r.avatarId);
      try{await source(tx,r.input,r.sellerId,r,Date.now()<r.releaseAt,0);}catch{throw unavailable();}
      return r.assets.preview;
    });
    return {url:await ghostSampleUrl(file)};
  }
  if(!req.auth||req.auth.token.firebase?.sign_in_provider==='anonymous')throw denied();
  if(d.action==='submit')return submit(req.auth.uid,d);
  return manage(req.auth.uid,d);
});

