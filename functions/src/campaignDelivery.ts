import {onSchedule} from 'firebase-functions/v2/scheduler';
import {onDocumentCreated} from 'firebase-functions/v2/firestore';
import {adJobs,readCampaignClip,runAdJob} from './campaignAdBooking';
import {getAutomaticConnection} from './adConnections';
import {campaigns,currentItems,problem,stamp} from './campaignOffers';
import {advanceCampaign,expireOffer,promotionCheckout,reconcilePromotionRefunds} from './campaignPayments';

import {loadAdAccount,changeAdState,creativeVersion,readAd,adMetrics} from './adPlatforms';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {campaignRole} from './campaignCatalog';
import {campaignRef,createOffer} from './campaignOffers';
import {prices} from './campaignPrices';
import {capacity} from './campaignSeats';
import {creatorAdStatus,reserveCreatorAd} from './creatorAdvertising';
import {bookingChannels,bookingProvider,BookingChannel} from './adProvisionTypes';

export const paidPromotion=onCall({region:'us-central1',timeoutSeconds:120},async({auth,data})=>{
  if(!auth)throw new HttpsError('unauthenticated','Sign in.');
  const ref=campaignRef(data.id);
  if(data.action==='creatorAdStatus')return creatorAdStatus(auth.uid,ref.id);
  if(data.action==='creatorAdBook'){
    const order=await reserveCreatorAd(auth.uid,data);
    return promotionCheckout(auth.uid,order.id,false);
  }
  if(data.action==='creatorAdPay'){
    const {booking}=await creatorAdStatus(auth.uid,ref.id);
    if(!booking?.payable||booking.id!==data.orderId)throw problem('Dieser Auftrag ist nicht mehr zur Zahlung offen.');
    return promotionCheckout(auth.uid,booking.id,false);
  }
  const role=await campaignRole(auth.uid);
  if(data.action==='adPreview'){
    if(role==='none')throw new HttpsError('permission-denied','Admin required.');
    return readCampaignClip(ref,data.index,data.knownKey,data.offset,data.partKey);
  }
  const c=await ref.get();
  if(data.action==='metrics'){
    if(!c.exists||!c.get('paid')||(role==='none'&&!c.get('owners').includes(auth.uid)))throw problem('Campaign access required.');
    const channels=bookingChannels(c);
    const result=await Promise.allSettled(channels.map(k=>{
      const provider=bookingProvider(k);
      return c.get(k)?adMetrics(provider,c.get(k),c.get('start'),c.get('end'),c.get('adConnections.'+provider)):null;
    }));
    return Object.fromEntries(result.map((row,i)=>[channels[i],row.status==='fulfilled'?row.value:null]));
  }
  const attaching=data.action==='bindAds';
  if(role==='none'||(!attaching&&(!['create','createWithPlacements','createWithPlatformBudgets'].includes(data.action)||data.paid!==true)))throw new HttpsError('permission-denied','Admin required.');
  if(attaching){
    if(!c.exists||!c.get('seatLimit')||!c.get('paid')||!['recruiting','funded'].includes(c.get('status')))throw problem('Keine offene Anzeigenplanung.');
    if(c.get('adMode')==='automatic')throw problem('Für diese Kampagne bucht Hauau die Anzeigen automatisch.');
    if(c.get('creativeVersions')){
      if(c.get('meta')===data.meta&&c.get('tiktok')===data.tiktok)return {ok:true};
      throw problem('Die Anzeigen sind bereits verbunden.');
    }
  }else{
    if(c.exists)return createOffer(auth.uid,data,c.get('creativeVersions'));
    if(data.action==='createWithPlatformBudgets'||(data.seatLimit!==undefined&&!data.meta&&!data.tiktok))return createOffer(auth.uid,data);
  }
  const seats=attaching?capacity(c.get('seatLimit')):data.seatLimit===undefined?4:capacity(data.seatLimit);
  const metaBudget=attaching?c.get('metaBudget'):data.metaBudget;
  const rest=attaching?c.get('tiktokBudget'):(await prices()).values.ownerBudget*seats-metaBudget;
  const [meta,tiktok]=await Promise.all((['meta','tiktok'] as const).map(async channel=>{
    const account=await loadAdAccount(channel);
    const state=await readAd(account,data[channel]);
    if(state.state!=='paused'||state.budget!==(channel==='meta'?metaBudget:rest))throw problem('Prepare both paused campaigns with the agreed lifetime budgets.');
    return creativeVersion(account,data[channel],ref.id);
  }));
  if(attaching){
    return ref.firestore.runTransaction(async tx=>{
      const latest=await tx.get(ref);
      if(latest.get('creativeVersions')&&latest.get('meta')===data.meta&&latest.get('tiktok')===data.tiktok)return {ok:true};
      if(latest.get('adMode')==='automatic'||latest.get('creativeVersions')||!['recruiting','funded'].includes(latest.get('status'))||Date.now()>=latest.get('end'))throw problem('Die Anzeigenplanung hat sich geändert.');
      for(const channel of ['meta','tiktok'])tx.create(ref.firestore.doc('campaignProviderBindings/'+channel+'_'+data[channel]),{campaignId:ref.id});
      tx.update(ref,{meta:data.meta,tiktok:data.tiktok,creativeVersions:{meta,tiktok},deliveryError:null});return {ok:true};
    });
  }
  return createOffer(auth.uid,data,{meta,tiktok});
});

async function provider(c:FirebaseFirestore.DocumentSnapshot,channel:BookingChannel,enable:boolean){
  const backend=bookingProvider(channel);
  const account=c.get('adMode')==='automatic' ? await getAutomaticConnection(backend,c.get('adConnections.'+backend))
    :await loadAdAccount(backend);
  const id=c.get(channel), remote=await readAd(account,id);
  if(remote.state==='unavailable')throw problem('Platform campaign unavailable.');
  if(!enable){
    if(remote.state!=='paused')await changeAdState(account,id,false);
    return;
  }
  if(remote.budget!==c.get(channel+'Budget') || await creativeVersion(account,id,c.get('creatorLandingId')||c.id,c.get('adMode')==='automatic',channel==='facebook'||channel==='instagram'?channel:undefined)!==c.get('creativeVersions.'+channel))
    throw problem('Approved budget or advertisement changed.');
  if(remote.state==='active'){
    if(c.get(channel+'State')!=='submitting')throw problem('Campaign was already active before booking.');
    return;
  }
  await c.ref.update({[channel+'State']:'submitting'});
  await changeAdState(account,id,true);
}

async function deliver(c:FirebaseFirestore.DocumentSnapshot) {
  if(c.get('adMode')==='automatic')return;
  const now=Date.now();
  if(c.get('start')>now)return;
  const enable=now<c.get('end');
  if(enable&&c.get('seatLimit')&&!c.get('creativeVersions'))return;
  if(enable)await c.ref.firestore.runTransaction(tx=>currentItems(tx,c),{readOnly:true});
  // A fully funded group can miss its window before either provider accepted a booking.
  // A stored "submitting" state is ambiguous and must be reconciled with that provider.
  if(!enable && !c.get('metaState') && !c.get('tiktokState')){
    await c.ref.update({status:'expired',published:false,deliveryError:'Booking window elapsed before submission.'});
    await expireOffer(c.ref);
    return;
  }
  for(const channel of ['meta','tiktok'] as const){
    const goal=enable?'submitted':'stopped';
    if(c.get(channel+'State')===goal)continue;
    // A retry sets the same status on the same bound, budget-capped provider ID.
    try {
      await provider(c,channel,enable);
      await c.ref.update({[channel+'State']:goal,[channel+'Error']:null,deliveryError:null,updatedAt:stamp()});
    }catch(e){
      await c.ref.update({[channel+'Error']:e instanceof Error?e.message:'Delivery failed'});
    }
  }
  const latest=await c.ref.get(), target=enable?'submitted':'stopped';
  if(['meta','tiktok'].every(k=>latest.get(k+'State')===target))
    await c.ref.update({status:enable?'submitted':'finished'});
}

// A real booking uses the credentials of this Firebase project only. Local
// emulators can exercise checkout and review without spending advertising funds.
export const processPromotionCampaigns=onSchedule({schedule:'every 5 minutes',region:'us-central1',maxInstances:1,concurrency:1},async()=>{
  if(process.env.FUNCTIONS_EMULATOR==='true')return;
  const db=campaigns();
  await reconcilePromotionRefunds();
  const rounds=await db.where('nextSeatAt','<=',Date.now()).orderBy('nextSeatAt').limit(100).get();
  for(const round of rounds.docs){
    try{await advanceCampaign(round.ref);}catch(e){await round.ref.update({deliveryError:e instanceof Error?e.name:'Reservierung wird geprüft.'});}
  }
  const expired=await db.where('status','==','invited').where('deadline','<=',Date.now()).limit(40).get();
  const unfinished=await db.where('status','==','expired').limit(40).get();
  for(const c of [...expired.docs,...unfinished.docs]) {
    try {await expireOffer(c.ref);}
    catch(e){await c.ref.update({deliveryError:e instanceof Error?e.message:'Refund could not be completed.'});}
  }
  const due=await db.where('status','==','funded').get();
  const ending=await db.where('status','==','submitted').where('end','<=',Date.now()).get();
  for(const c of [...due.docs,...ending.docs]){
    try{
      if(c.get('adMode')!=='automatic' && c.get('status')==='funded' && c.get('seatLimit')&&!c.get('creativeVersions')&&!c.get('meta')&&!c.get('tiktok')){
        await c.ref.firestore.runTransaction(async tx=>{
          const [latest,job]=await tx.getAll(c.ref,adJobs().doc(c.id));
          if(latest.get('status')!=='funded'||latest.get('creativeVersions')||job.exists)return;
          tx.update(c.ref,{adMode:'automatic',adBooking:'preparing'});
          tx.create(job.ref,{nextAttemptAt:Date.now(),attempt:0});
        });
      }else await deliver(c);
    }
    catch(e){await c.ref.update({deliveryError:e instanceof Error?e.message:'Campaign unavailable.'});}
  }
});

// The last paid seat writes the job in its transaction. A periodic read catches
// interrupted invocations as well as delayed platform media processing.
export const startCampaignAdBooking=onDocumentCreated({
  document:'campaignAdJobs/{id}',region:'us-central1',memory:'2GiB',timeoutSeconds:540,concurrency:1,maxInstances:4,
},async event=>{if(event.data)await runAdJob(event.data.ref,provider);});

export const retryCampaignAdBookings=onSchedule({
  schedule:'every 2 minutes',region:'us-central1',memory:'2GiB',timeoutSeconds:540,maxInstances:1,concurrency:1,
},async()=>{
  const due=await adJobs().where('nextAttemptAt','<=',Date.now()).orderBy('nextAttemptAt').limit(2).get();
  await Promise.all(due.docs.map(job=>runAdJob(job.ref,provider)));
});
