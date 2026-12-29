import {onSchedule} from 'firebase-functions/v2/scheduler';
import {FieldValue} from 'firebase-admin/firestore';
import {onDocumentCreated,onDocumentWritten} from 'firebase-functions/v2/firestore';
import {isDeepStrictEqual} from 'node:util';
import {activateChannel,adJobs,claimActivation,confirmSubmission,continueBooking,finishWindow,readCampaignClip,reviewAutomaticBooking,runAdJob,stopIfWithdrawn,verifyFunding} from './campaignAdBooking';
import {mediaFolders} from './mediaPricing';
import {getAutomaticConnection} from './adConnections';
import {campaigns,problem} from './campaignOffers';
import {advanceCampaign,expireOffer,promotionCheckout,reconcilePromotionRefunds,retireChatSponsors,checkActiveSponsors,rotateCampaignWork} from './campaignPayments';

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
    if(c.get('adMode')==='automatic')throw problem('Für diese Kampagne bucht hauau die Anzeigen automatisch.');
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

async function provider(c:FirebaseFirestore.DocumentSnapshot,channel:BookingChannel,enable:boolean,forcePause=false){
  const backend=bookingProvider(channel);
  const id=c.get(channel);
  if(typeof id!=='string'||!/^\d+$/.test(id))throw problem('Invalid advertising campaign ID.');
  const account=c.get('adMode')==='automatic' ? await getAutomaticConnection(backend,c.get('adConnections.'+backend))
    :await loadAdAccount(backend);
  if(!enable){
    // Both manual and automatic bindings are exclusive and were created
    // after account verification. A failing read API (including the separate
    // currency lookup) must not prevent a pause of that exact bound ID.
    const binding=await c.ref.firestore.doc('campaignProviderBindings/'+backend+'_'+id).get();
    const placement=channel==='facebook'||channel==='instagram'?channel:undefined;
    if(binding.exists&&(binding.get('campaignId')!==c.id||binding.get('placement')!==placement))
      throw problem('Diese Anzeigen gehören zu einer anderen Buchung.');
    const watching=c.get(channel+'State')==='stopped'&&!forcePause;
    const inFlight=c.get(channel+'ActivatingUntil')>Date.now();
    let activeBefore:Promise<boolean>|undefined;
    if(!binding.exists||watching){
      // Older records without a binding still require a matching remote account.
      const state=await readAd(account,id).catch(error=>{if(!binding.exists)throw error;return null;});
      if(state?.state==='paused'&&watching)return;
      if(!binding.exists&&state?.state==='unavailable')throw problem('Platform campaign unavailable.');
      activeBefore=Promise.resolve(state?.state==='active');
    }
    // Send PAUSE now, even when an enable request is still in flight. Its
    // eventual response or timeout requires a second, ordered confirmation.
    if(inFlight)activeBefore??=readAd(account,id).then(r=>r.state==='active',()=>false);
    let pauseError:unknown;
    try{await changeAdState(account,id,false);}catch(error){pauseError=error;}
    // A lost POST response is ambiguous. A separate read may still confirm
    // completion and avoids depending on a second write being accepted.
    if((await readAd(account,id)).state!=='paused')throw pauseError??problem('Plattformstopp noch nicht bestätigt.');
    if(inFlight&&!await activeBefore)throw problem('Aktivierungsantwort steht noch aus.');
    return;
  }
  const remote=await readAd(account,id);
  if(remote.state==='unavailable')throw problem('Platform campaign unavailable.');
  if(remote.budget!==c.get(channel+'Budget') || await creativeVersion(account,id,c.get('creatorLandingId')||c.id,c.get('adMode')==='automatic',channel==='facebook'||channel==='instagram'?channel:undefined)!==c.get('creativeVersions.'+channel))
    throw problem('Approved budget or advertisement changed.');
  if(remote.state==='active'){
    if(c.get(channel+'State')!=='submitting')throw problem('Campaign was already active before booking.');
    return;
  }
  const until=await claimActivation(c,channel);
  // A delayed transaction receipt can arrive after a withdrawal has already
  // stopped this claim. Never send an expired or superseded activation.
  const claim=await c.ref.get();
  if(claim.get(channel+'ActivatingUntil')!==until||claim.get(channel+'State')!=='submitting'||
     claim.get('status')!=='funded'||claim.get('withdrawalPending')||claim.get('fundingHolds')?.length||claim.get('published')===false||
     claim.get(channel)!==id||Date.now()>=Math.min(until,claim.get('end')))throw problem('Anzeigenauftrag hat sich geändert.');
  await changeAdState(account,id,true);
}

export async function deliver(c:FirebaseFirestore.DocumentSnapshot) {
  if(process.env.FUNCTIONS_EMULATOR==='true'||!['funded','submitted'].includes(c.get('status')))return;
  if(c.get('adMode')==='automatic')return reviewAutomaticBooking(c,provider);
  const now=Date.now();
  if(now>=c.get('end'))return finishWindow(c,provider);
  if(c.get('withdrawalPending')||c.get('status')==='submitted'||c.get('metaState')||c.get('tiktokState')){
    if(!await continueBooking(c,provider)||c.get('status')==='submitted')return;
  }
  if(c.get('start')>now)return;
  if(c.get('seatLimit')&&!c.get('creativeVersions'))return;
  // A manually linked provider ID can be real even for a test checkout.
  // Stopping a placement must remain possible without a payment lookup.
  if(!await verifyFunding(c)){
    if(c.get('adBooking')!=='test'&&!c.get('metaState')&&!c.get('tiktokState'))
      await c.ref.update({adBooking:'test',deliveryError:null},{lastUpdateTime:c.updateTime!});
    return;
  }
  for(const channel of ['meta','tiktok'] as const){
    c=await c.ref.get();
    if(c.get(channel+'State')==='submitted')continue;
    if(c.get('status')!=='funded'||Date.now()>=c.get('end')||!await continueBooking(c,provider))return;
    // A retry sets the same status on the same bound, budget-capped provider ID.
    try {
      if(!await activateChannel(c,channel,provider))return;
    }catch(e){
      await c.ref.update({[channel+'Error']:e instanceof Error?e.message:'Delivery failed'});
    }
  }
  await confirmSubmission(c.ref,false);
}

// Use the original seller to find only their own bookings. Re-read eligibility
// before stopping so a delayed notification cannot cancel an unrelated edition.
type Snapshot=FirebaseFirestore.DocumentSnapshot;
const stopOptions={region:'us-central1',retry:true,timeoutSeconds:120};
const lostSource=(before:Snapshot,after:Snapshot,fields:string[])=>before.exists&&
  (!after.exists||fields.some(key=>!isDeepStrictEqual(before.get(key),after.get(key))));

async function checkSellerBookings(uid:string,avatarId?:string,kind?:string,documentId?:string){
  if(!uid)return;
  const rows=await campaigns().where('confirmed','array-contains',uid).get();
  const affected=rows.docs.filter(c=>['funded','submitted'].includes(c.get('status'))&&(!avatarId||
    c.get('items')?.some((item:{avatarId:string;mediaType:string;documentId:string})=>item.avatarId===avatarId&&
      (!kind||item.mediaType===kind&&item.documentId===documentId))));
  const results=await Promise.allSettled(affected.map(c=>stopIfWithdrawn(c,provider)));
  for(const result of results)if(result.status==='rejected')throw result.reason;
}

function mediaWithdrawal(kind:keyof typeof mediaFolders){
  return onDocumentWritten({...stopOptions,document:'avatars/{avatarId}/'+mediaFolders[kind]+'/{documentId}'},async event=>{
    if(!event.data||process.env.FUNCTIONS_EMULATOR==='true')return;
    const {before,after}=event.data;
    if(!lostSource(before,after,['id','url','downloadRotation','storagePath','musicRights','rightsMode','rightsReceipt',
      'rightsAt','rightsUid','saleSuspended','price','isFree','useGlobalPrice','currency','creditPriceEurCents']))return;
    const avatar=await before.ref.parent.parent!.get();
    // Avatar removals and ownership changes have their own notification.
    await checkSellerBookings(avatar.get('userId'),avatar.id,kind,before.id);
  });
}

export const campaignWithdrawal={
  image:mediaWithdrawal('image'),video:mediaWithdrawal('video'),audio:mediaWithdrawal('audio'),document:mediaWithdrawal('document'),
  avatar:onDocumentWritten({...stopOptions,document:'avatars/{avatarId}'},async event=>{
    if(!event.data||process.env.FUNCTIONS_EMULATOR==='true')return;
    const {before,after}=event.data;
    const actions:Promise<void>[]=[];
    if(lostSource(before,after,['isPublic','userId','deleting','globalPricing']))
      actions.push(checkSellerBookings(before.get('userId'),before.id));
    if(before.exists&&(!after.exists||after.get('deletionReceipt')))actions.push(retireChatSponsors(before.id));
    for(const result of await Promise.allSettled(actions))if(result.status==='rejected')throw result.reason;
  }),
  seller:onDocumentWritten({...stopOptions,document:'users/{uid}'},async event=>{
    if(!event.data||process.env.FUNCTIONS_EMULATOR==='true')return;
    const {before,after}=event.data;
    if(lostSource(before,after,['sellerDeclaration','payoutsEnabled','sellerDisconnecting','stripeConnectAccountId','sellerDisclosure']))
      await checkSellerBookings(before.id);
  }),
  page:onDocumentWritten({...stopOptions,document:'ownerCampaigns/{id}'},async event=>{
    if(!event.data||process.env.FUNCTIONS_EMULATOR==='true')return;
    const {before,after}=event.data;
    if(before.get('pageKind')==='creator'&&before.get('creatorAdId')&&
        lostSource(before,after,['published','publishedRevision','creatorAdId','status','creator','avatarId','pageKind','items'])){
      await stopIfWithdrawn(await campaignRef(before.get('creatorAdId')).get(),provider);
    }else if(before.get('paid')&&after.exists&&!after.get('withdrawalPending')&&
        (before.get('published')!==false&&after.get('published')===false||lostSource(before,after,['creatorLandingId','creatorLandingRevision','fundingHolds']))){
      await stopIfWithdrawn(await after.ref.get(),provider);
    }
  }),
};

// A real booking uses the credentials of this Firebase project only. Local
// emulators can exercise checkout and review without spending advertising funds.
export const processPromotionCampaigns=onSchedule({schedule:'every 5 minutes',region:'us-central1',maxInstances:1,concurrency:1,timeoutSeconds:270},async()=>{
  if(process.env.FUNCTIONS_EMULATOR==='true')return;
  // A slow refund provider must not block checking already running ads.
  const results=await Promise.allSettled([reviewBookings(),checkLateActivations(),reconcileOffers(),checkActiveSponsors()]);
  for(const result of results)if(result.status==='rejected')throw result.reason;
});

async function checkStoppedChannels(c:Snapshot){
  if(c.get('adBooking')==='test'||!(c.get('withdrawalPending')||c.get('status')==='finished'))return;
  const final=c.get('status')==='finished'&&Date.now()>=c.get('withdrawalWatchUntil');
  const stopped=bookingChannels(c).filter(k=>c.get(k+'State')==='stopped');
  const checks=await Promise.allSettled(stopped.map(k=>provider(c,k,false)));
  for(const result of checks)if(result.status==='rejected')throw result.reason;
  // An outage or a late enable in the last minutes must survive the end
  // boundary. Retire the watch only after a successful final read of every
  // stopped channel, and never retire a newer watch from a stale snapshot.
  if(final&&stopped.length)await c.ref.firestore.runTransaction(async tx=>{
    const latest=await tx.get(c.ref);
    if(latest.updateTime?.isEqual(c.updateTime!))tx.update(c.ref,{withdrawalWatchUntil:FieldValue.delete()});
  });
}

export async function checkLateActivations(){
  // Two campaigns at a time, each with at most three independently paused
  // placements. Reserve time for the last provider read, write and read-back.
  const watched=campaigns().where('withdrawalWatchUntil','>',0)
    .select('withdrawalWatchUntil','withdrawalPending','adMode','adBooking',
      'adConnections','status',...['facebook','instagram','meta','tiktok'].flatMap(k=>[k,k+'Budget',k+'State',k+'ActivatingUntil']));
  await rotateCampaignWork('campaignWithdrawalWatch',watched,'withdrawalWatchUntil',checkStoppedChannels);
}

export async function reconcileOffers(){
  const db=campaigns(),now=Date.now();
  // Expiry only queues refunds. Neither it nor a new reservation waits on
  // unrelated Stripe calls. Each queue has its own persistent position.
  const expire=(c:Snapshot)=>expireOffer(c.ref,true);
  const results=await Promise.allSettled([
    rotateCampaignWork('campaignSeats',db.where('nextSeatAt','<=',now).select('nextSeatAt'),'nextSeatAt',async round=>{
      try{await advanceCampaign(round.ref);}
      catch(e){await round.ref.update({deliveryError:e instanceof Error?e.name:'Reservierung wird geprüft.'});}
    }),
    rotateCampaignWork('campaignExpiry',db.where('status','==','invited').where('deadline','<=',now).select('deadline'),'deadline',expire),
    rotateCampaignWork('campaignClosing',db.where('status','==','expired').select(),null,expire),
    reconcilePromotionRefunds(),
  ]);
  for(const result of results)if(result.status==='rejected')throw result.reason;
}

async function reviewBookings(){
  const due=await campaigns().where('status','in',['funded','submitted']).get();
  for(const c of due.docs){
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
}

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
