import * as admin from 'firebase-admin';
import {randomUUID} from 'node:crypto';
import {getAutomaticConnection,getAutomaticRevision} from './adConnections';
import {Channel,creativeVersion,readAd} from './adPlatforms';
import {AdPlan,bookingChannels,bookingProvider,BookingChannel,ProvisionStep,RejectedAdWrite} from './adProvisionTypes';
import {adAsset,releaseAdAssets} from './campaignAdMedia';
import {matchesAdPage} from './creatorAdvertising';
import {campaignRef,campaigns,currentItems,problem,stamp} from './campaignOffers';
import {baseUrl,expireOffer} from './campaignPayments';
import {Candidate,ownerQuote} from './campaignSeats';
import {activeProjectId} from './config';
import {getMediaStripe} from './mediaCheckout';
import {mediaKey} from './mediaPricing';
import {provisionMetaCampaign} from './metaCampaignProvision';
import {provisionTikTokCampaign} from './tiktokCampaignProvision';

type Doc=FirebaseFirestore.DocumentReference;
type Snap=FirebaseFirestore.DocumentSnapshot;
type SwitchAd=(campaign:Snap,channel:BookingChannel,enable:boolean,forcePause?:boolean)=>Promise<void>;
const minutes=(n:number)=>n*60000;
const del=()=>admin.firestore.FieldValue.delete();
export const adJobs=()=>admin.firestore().collection('campaignAdJobs');

async function checkedAdItems(tx:FirebaseFirestore.Transaction,c:Snap,items:Candidate[]=c.get('items')){
  if(c.get('creatorLandingId')&&!matchesAdPage(c,await tx.get(campaignRef(c.get('creatorLandingId')))))
    throw problem('Die beworbene Landingpage wurde geändert oder zurückgezogen.');
  return currentItems(tx,c,true,items,true);
}

// Only the admin callable serves the private rendition. No public Storage token is issued.
export async function readCampaignClip(ref:Doc,index:number,knownKey?:string,offset=0,partKey?:string) {
  const job=adJobs().doc(ref.id);
  const key=await ref.firestore.runTransaction(async tx=>{
    const [c,state]=await tx.getAll(ref,job);
    if(!c.exists||c.get('adMode')!=='automatic'||!c.get('paid')||
       !['funded','submitted'].includes(c.get('status'))||Date.now()>=c.get('end'))
      throw problem('Für diese Kampagne ist keine Videoanzeige verfügbar.');
    const items=c.get('items') as Candidate[], item=items[index];
    if(!Number.isInteger(index)||!item||!c.get('confirmed').includes(item.ownerId))throw problem('Unbekannter Kampagnenplatz.');
    await checkedAdItems(tx,c,[item]);
    const clip=state.get('clips')?.[index];
    if(!clip){
      if(c.get('adBooking')==='attention')throw problem(c.get('deliveryError')||'Die Vorbereitung der Videoanzeigen ist noch offen.');
      if(c.get('status')==='submitted')throw problem('Für diese frühere Buchung ist keine Videokopie hinterlegt.');
      // Test rounds processed by the previous worker were parked until their end without a render.
      if(c.get('adBooking')==='test' && state.get('nextAttemptAt')===c.get('end') && !(state.get('leaseUntil')>Date.now()))
        tx.update(job,{nextAttemptAt:Date.now()});
      return null;
    }
    if(clip.version!==item.version||!/^[0-9a-f]{64}$/.test(clip.key))
      throw problem('Die Videoanzeige passt nicht mehr zum bestätigten Medium.');
    return String(clip.key);
  });
  if(!key)return {preparing:true};
  if(knownKey===key)return {key,unchanged:true};
  if(!Number.isSafeInteger(offset)||offset<0||(offset>0&&partKey!==key))throw problem('Ungültiger Videoabschnitt.');
  const file=admin.storage().bucket().file('campaignAdRenditions/'+ref.id+'/'+key+'/clip.mp4');
  const [metadata]=await file.getMetadata();
  const size=Number(metadata.size);
  if(!Number.isSafeInteger(size)||offset>=size||metadata.contentType!=='video/mp4')throw problem('Videoanzeige nicht lesbar.');
  // Bound each callable response, including previously created high-bitrate clips.
  const end=Math.min(size,offset+2*1024*1024)-1;
  const [bytes]=await file.bucket.file(file.name,{generation:metadata.generation}).download({start:offset,end});
  if(bytes.length!==end-offset+1)throw problem('Videoanzeige unvollständig geladen.');
  return {key,data:bytes.toString('base64'),next:end+1<size?end+1:null};
}

function requireLease(job:Snap,lease:string) {
  if(job.get('lease')!==lease||job.get('leaseUntil')<=Date.now())throw problem('Anzeigenbuchung wird bereits verarbeitet.');
}

// Persist an intent before every POST. An ambiguous result permits only a lookup
// by the same provider object name. Even a lost HTTP response cannot double-book a budget.
export function provisionJournal(job:Doc,lease:string,channel:BookingChannel):ProvisionStep {
  return async (key,find,create)=>{
    const ref=job.collection('operations').doc(mediaKey([channel,key]));
    const initial=await ref.get();
    if(initial.get('remoteId'))return String(initial.get('remoteId'));
    const found=await find();
    const claim=await job.firestore.runTransaction(async tx=>{
      const [lock,op]=await tx.getAll(job,ref);
      requireLease(lock,lease);
      if(op.get('remoteId'))return String(op.get('remoteId'));
      if(found){tx.set(ref,{key,channel,remoteId:found,state:'done',updatedAt:stamp()});return found;}
      if(op.get('state')==='pending')throw problem('Die Plattformbestätigung steht aus. hauau gleicht die bestehende Buchung erneut ab.');
      tx.set(ref,{key,channel,state:'pending',updatedAt:stamp()});
      return null;
    });
    if(claim)return claim;
    let remoteId:string;
    try{remoteId=await create();}
    catch(error){
      if(error instanceof RejectedAdWrite)await ref.update({state:'rejected',updatedAt:stamp()});
      throw error;
    }
    if(!remoteId)throw problem('Plattformbestätigung ausstehend.');
    await ref.update({remoteId,state:'done',updatedAt:stamp()});
    return remoteId;
  };
}

export async function verifyFunding(c:Snap) {
  const items=c.get('items') as Candidate[],confirmed=c.get('confirmed') as string[];
  // The original manually linked format always had four different owners.
  const seats=c.get('seatLimit')??(c.get('adMode')!=='automatic'?4:undefined);
  if(c.get('paid')!==true || c.get('fundingHolds')?.length || !Array.isArray(items) || !Array.isArray(confirmed)||items.length!==seats ||
     items.length<1||items.length>4||new Set(confirmed).size!==confirmed.length||new Set(items.map(i=>i.ownerId)).size!==confirmed.length||
     !confirmed.every(uid=>items.some(i=>i.ownerId===uid)))throw problem('Die bezahlte Besetzung ist unvollständig.');
  const db=c.ref.firestore,orders=await db.getAll(...confirmed.map(uid=>db.doc('promotionPayments/'+mediaKey(['owner',c.id,uid]))));
  const consents=await db.getAll(...confirmed.map(uid=>c.ref.collection('consents').doc(uid)));
  const modes=new Set<boolean>();
  for(const [i,o] of orders.entries()){
    const quote=ownerQuote(c,confirmed[i]);
    if(o.get('state')!=='paid'||o.get('uid')!==confirmed[i]||o.get('offerId')!==c.id||o.get('sponsor')===true||
      o.get('budget')!==quote.ownerBudget||(c.get('positioned')&&(o.get('fee')!==quote.ownerFee||consents[i].get('net')!==quote.net))||!o.get('intent')||consents[i].get('signature')!==c.get('signature'))
      throw problem('Zahlung oder Werbefreigabe eines Platzes fehlt.');
    let live=o.get('livePayment');
    if(typeof live!=='boolean'){
      // Orders settled before this release did not record Stripe's mode.
      const session=await getMediaStripe().checkout.sessions.retrieve(o.get('sessionId'));
      if(session.id!==o.get('sessionId')||session.metadata?.orderId!==o.id||session.payment_status!=='paid'||
          session.payment_intent!==o.get('intent')||typeof session.livemode!=='boolean')
        throw problem('Zahlung konnte bei Stripe nicht zugeordnet werden.');
      live=session.livemode;await o.ref.update({livePayment:live});
    }
    modes.add(live);
  }
  const meta=c.get('metaBudget'),tiktok=c.get('tiktokBudget');
  if(c.get('facebookBudget')!=null){
    const amounts=[c.get('facebookBudget'),c.get('instagramBudget')];
    if(!amounts.every(n=>Number.isSafeInteger(n)&&n>=0)||amounts[0]+amounts[1]!==meta)throw problem('Die Budgets für Facebook und Instagram stimmen nicht mit der Finanzierung überein.');
  }
  if(![meta,tiktok].every(n=>Number.isSafeInteger(n)&&(c.get('creatorLandingId')?n>=0:n>0))||meta+tiktok!==items.length*c.get('ownerBudget')||modes.size!==1)
    throw problem('Budgetaufteilung oder Zahlungsmodus ist inkonsistent.');
  return modes.has(true);
}

// All new rounds pin their advertising accounts before sending invitations.
// An unbound edition already collecting payments pins them upon first delivery.
async function pinnedAccounts(c:Snap) {
  if(c.get('adConnections'))return c.get('adConnections') as Record<Channel,string>;
  const [meta,tiktok]=await Promise.all([getAutomaticRevision('meta'),getAutomaticRevision('tiktok')]);
  await c.ref.update({adConnections:{meta,tiktok}});
  return {meta,tiktok};
}

async function prepareClips(c:Snap,job:Doc,lease:string) {
  const freshItems=()=>c.ref.firestore.runTransaction(tx=>checkedAdItems(tx,c),{readOnly:true});
  const offers=await freshItems(), items=c.get('items') as Candidate[];
  const assets:AdPlan['assets']=[];
  for(const [i,offer] of offers.entries()){
    const prior=items.findIndex(item=>item.version===items[i].version);
    assets.push(prior<i?assets[prior]:await adAsset(c.id,items[i],offer,c.get('page.color'),async()=>(await freshItems())[i]));
  }
  await job.firestore.runTransaction(async tx=>{
    const [lock,latest]=await tx.getAll(job,c.ref);
    requireLease(lock,lease);
    const lineup=latest.get('items') as Candidate[];
    if(latest.get('status')!=='funded'||latest.get('fundingHolds')?.length||latest.get('signature')!==c.get('signature')||Date.now()>=latest.get('end')||
       lineup.length!==items.length||lineup.some((item,i)=>item.version!==items[i].version))
      throw problem('Die bestätigte Besetzung hat sich geändert.');
    await checkedAdItems(tx,latest,lineup);
    const clips=assets.map((asset,i)=>({key:asset.key,version:items[i].version}));
    const prior=lock.get('clips') as typeof clips|undefined;
    if(prior && clips.some((clip,i)=>prior[i]?.key!==clip.key))throw problem('Die freigegebenen Anzeigenmedien haben sich geändert.');
    tx.update(job,{clips});
  });
  return [...new Map(assets.map(asset=>[asset.key,asset])).values()];
}

async function supply(c:Snap,job:Doc,lease:string,assets:AdPlan['assets']) {
  const revisions=await pinnedAccounts(c);
  const landingId=c.get('creatorLandingId')||c.id;
  const landing=new URL('/promotion.html',baseUrl());landing.searchParams.set('campaign',landingId);
  if(landing.protocol!=='https:')throw problem('Eine öffentliche HTTPS-Onepager-URL ist erforderlich.');
  const planKey=mediaKey([activeProjectId(),c.id,c.get('signature'),landing.href,revisions.meta||'',revisions.tiktok||'',...assets.map(a=>a.key)]);
  await job.firestore.runTransaction(async tx=>{
    const lock=await tx.get(job);requireLease(lock,lease);
    if(lock.get('planKey')&&lock.get('planKey')!==planKey)throw problem('Die freigegebenen Anzeigenmedien haben sich während der Buchung geändert.');
    tx.update(job,{planKey});
  });
  const prepared=await Promise.allSettled(bookingChannels(c).map(async channel=>{
    if(c.get(channel)&&c.get('creativeVersions.'+channel))return;
    const provider=bookingProvider(channel);
    const placement=channel==='facebook'||channel==='instagram'?channel:undefined;
    const plan:AdPlan={key:placement?mediaKey([planKey,placement]):planKey,placement,title:c.get('page.title'),message:c.get('page.description')||c.get('page.title'),
      landingUrl:landing.href,start:c.get('start'),end:c.get('end'),budgetCents:c.get(channel+'Budget'),assets};
    if(Date.now()>=plan.end)throw problem('Die Kampagnenlaufzeit ist beendet.');
    const journal=provisionJournal(job,lease,channel);
    const account=await getAutomaticConnection(provider,revisions[provider]);
    const id=account.channel==='meta'?await provisionMetaCampaign(plan,account,journal):await provisionTikTokCampaign(plan,account,journal);
    const remote=await readAd(account,id);
    if(remote.state!=='paused'||remote.budget!==plan.budgetCents)throw problem('Anzeigenbudget oder Plattformstatus weicht vom Auftrag ab.');
    const version=await creativeVersion(account,id,landingId,true,placement);
    await job.firestore.runTransaction(async tx=>{
      const binding=c.ref.firestore.doc('campaignProviderBindings/'+provider+'_'+id);
      const [lock,latest,prior]=await tx.getAll(job,c.ref,binding);requireLease(lock,lease);
      if(latest.get('status')!=='funded'||latest.get('fundingHolds')?.length||(latest.get(channel)&&latest.get(channel)!==id)||(prior.exists&&(prior.get('campaignId')!==c.id||(placement&&prior.get('placement')!==placement))))
        throw problem('Diese Anzeigen gehören zu einer anderen Buchung.');
      tx.set(binding,{campaignId:c.id,...(placement&&{placement})});
      tx.update(c.ref,{[channel]:id,['creativeVersions.'+channel]:version,[channel+'Error']:null});
    });
  }));
  for(const result of prepared)if(result.status==='rejected')throw result.reason;
}

// A lost acknowledgement can conceal spend. Reconcile 'submitting' as well
// as confirmed placements, including older bookings with only a global state.
function bookedChannels(c:Snap){
  return bookingChannels(c).filter(ch=>c.get('status')==='submitted'||c.get(ch+'State'));
}

async function stopBooked(c:Snap,switchAd:SwitchAd){
  const booked=bookedChannels(c);
  const results=await Promise.allSettled(booked.map(async channel=>{
    if(c.get(channel+'State')==='stopped'){
      // Another placement may still be blocking completion of this stop.
      if(c.get('withdrawalWatchUntil')>Date.now())await switchAd(c,channel,false);
      return;
    }
    await switchAd(c,channel,false);
    await c.ref.update({[channel+'State']:'stopped',[channel+'Error']:null,[channel+'ActivatingUntil']:del()});
  }));
  for(const result of results)if(result.status==='rejected')throw result.reason;
  return booked.length;
}

// Only an actual withdrawal, version change or loss of eligibility triggers a
// stop. A transient Firestore error must not be interpreted as a withdrawal.
async function approved(c:Snap){
  if(c.get('withdrawalPending')||c.get('fundingHolds')?.length)return false;
  try{
    if(c.get('published')===false)throw problem('Die beworbene Seite wurde zurückgezogen.');
    await c.ref.firestore.runTransaction(tx=>checkedAdItems(tx,c),{readOnly:true});
    return true;
  }catch(error){
    if(!['failed-precondition','not-found','permission-denied'].includes(String((error as {code?:string}).code))||
        !bookedChannels(c).length)throw error;
    return false;
  }
}

const withdrawal={withdrawalPending:true,published:false,adBooking:'attention'};

function freezeBooking(c:Snap){
  // An activation that the provider hasn't acknowledged can surface after an
  // apparently successful stop. Keep checking those IDs for the booked window.
  const uncertain=bookedChannels(c).some(k=>c.get(k+'State')==='submitting');
  return {...withdrawal,...(uncertain&&{withdrawalWatchUntil:Math.max(c.get('end'),Date.now()+30000)})};
}

// The event handler can interrupt an active worker. Freeze the campaign first,
// then include every channel claimed up to that write, even on a stale read.
export async function continueBooking(c:Snap,switchAd:SwitchAd){
  if(!['funded','submitted'].includes(c.get('status')))return false;
  if(c.get('fundingHolds')?.length&&!bookedChannels(c).length&&!c.get('withdrawalPending'))return false;
  if(await approved(c))return true;
  if(!c.get('withdrawalPending'))await c.ref.firestore.runTransaction(async tx=>{
    const latest=await tx.get(c.ref);
    if(['funded','submitted'].includes(latest.get('status'))&&!latest.get('withdrawalPending'))tx.update(c.ref,freezeBooking(latest));
  });
  c=await c.ref.get();
  if(!c.get('withdrawalPending'))return false;
  await stopBooked(c,switchAd);
  await c.ref.update({status:'finished',published:false,withdrawalPending:del(),adBooking:'attention',
    deliveryError:'Ein gebuchtes Angebot ist nicht mehr verfügbar. Anzeigen gestoppt. Abrechnung prüfen.'});
  return false;
}

// Read the actual sources in the same transaction that authorizes the POST.
// A change while the provider was validating the creative invalidates the claim.
export async function claimActivation(c:Snap,channel:BookingChannel){
  return c.ref.firestore.runTransaction(async tx=>{
    const current=await tx.get(c.ref);
    if(!current.updateTime?.isEqual(c.updateTime!)||current.get('status')!=='funded'||current.get('withdrawalPending')||current.get('fundingHolds')?.length||
        current.get('published')===false||current.get(channel+'ActivatingUntil')>Date.now()||Date.now()>=current.get('end'))
      throw problem('Anzeigenauftrag hat sich geändert.');
    await checkedAdItems(tx,current);
    // The provider request has a 15 second timeout. Keep a recovery margin.
    const until=Date.now()+30000;
    tx.update(c.ref,{[channel+'State']:'submitting',[channel+'ActivatingUntil']:until});
    return until;
  });
}

export async function activateChannel(c:Snap,channel:BookingChannel,switchAd:SwitchAd){
  let failure:unknown,accepted=false;
  try{await switchAd(c,channel,true);accepted=true;}catch(error){failure=error;}
  const late=await c.ref.firestore.runTransaction(async tx=>{
    const current=await tx.get(c.ref);
    if(!current.exists||!current.createTime?.isEqual(c.createTime!)||current.get(channel)!==c.get(channel))return null;
    const ended=Date.now()>=current.get('end');
    if((current.get('status')==='finished'||current.get('withdrawalPending')||ended)&&current.get(channel+'State')==='stopped'){
      // The stop may already have finished (even the final scheduled check).
      // Re-arm the durable watch before sending a corrective pause, including
      // after a transport failure that hid an accepted activation.
      tx.update(c.ref,{withdrawalWatchUntil:Math.max(current.get('end'),Date.now()+30000)});
      return current;
    }
    const allowed=!ended&&current.get('status')==='funded'&&!current.get('withdrawalPending')&&!current.get('fundingHolds')?.length&&current.get('published')!==false;
    if(accepted&&allowed)tx.update(c.ref,{[channel+'State']:'submitted',[channel+'Error']:null,
      [channel+'ActivatingUntil']:del(),deliveryError:null});
    // A timeout is not proof of rejection. Leave the claim in place until the
    // provider confirms the transition or recovery can re-read the placement.
    else if(accepted&&current.get(channel+'ActivatingUntil'))tx.update(c.ref,{[channel+'ActivatingUntil']:del()});
    return null;
  });
  if(late){await switchAd(late,channel,false,true);return false;}
  // This includes a lost HTTP response after the platform accepted the POST.
  const latest=await c.ref.get();
  if(Date.now()>=latest.get('end')){await finishWindow(latest,switchAd);return false;}
  if(!await continueBooking(latest,switchAd))return false;
  if(!accepted)throw failure;
  return true;
}

export async function confirmSubmission(ref:Doc,automatic:boolean){
  return ref.firestore.runTransaction(async tx=>{
    const c=await tx.get(ref);
    if(c.get('status')!=='funded'||c.get('withdrawalPending')||c.get('fundingHolds')?.length||c.get('published')===false||
        !bookingChannels(c).every(k=>c.get(k+'State')==='submitted'))return false;
    tx.update(ref,{status:'submitted',...(automatic&&{adBooking:'scheduled',deliveryError:null,updatedAt:stamp()})});
    return true;
  });
}

// Event handlers must never enter a path capable of activating an ad or wait
// for the scheduled worker's lease. A failed stop is retried by Firestore.
export async function stopIfWithdrawn(c:Snap,switchAd:SwitchAd){
  if(!c.exists||!c.get('paid')||!['funded','submitted'].includes(c.get('status'))||
      c.get('adBooking')==='test'||!bookedChannels(c).length)return;
  const job=c.get('adMode')==='automatic'?adJobs().doc(c.id):null;
  if(job&&(await job.get()).get('testOnly'))return;
  if(!await continueBooking(c,switchAd)&&job){
    // Wake the existing worker for rendition cleanup only.
    await job.firestore.runTransaction(async tx=>{
      const state=await tx.get(job);
      if(state.exists&&!(state.get('leaseUntil')>Date.now()))tx.update(job,{nextAttemptAt:Date.now()});
    });
  }
}

// Native schedules otherwise sleep until launch or the end of the campaign.
// Wake only withdrawn bookings, without bypassing a running provider job.
export async function reviewAutomaticBooking(c:Snap,switchAd:SwitchAd){
  if(c.get('adBooking')==='test'||!bookedChannels(c).length||await approved(c))return;
  const job=adJobs().doc(c.id);
  const wake=await c.ref.firestore.runTransaction(async tx=>{
    const [latest,lock]=await tx.getAll(c.ref,job);
    if(latest.get('adMode')!=='automatic'||!['funded','submitted'].includes(latest.get('status'))||
        latest.get('adBooking')==='test'||lock.get('testOnly'))return 'skip';
    if(!latest.get('withdrawalPending'))tx.update(c.ref,freezeBooking(latest));
    if(lock.get('leaseUntil')>Date.now())return 'stop';
    tx.set(job,{nextAttemptAt:Date.now()},{merge:true});
    return 'wake';
  });
  if(wake==='wake')await runAdJob(job,switchAd);
  if(wake==='stop')await continueBooking(await c.ref.get(),switchAd);
}

export async function finishWindow(c:Snap,switchAd:SwitchAd) {
  // A scheduler snapshot can predate an activation claim made just before the
  // deadline. Decide "never submitted" in the same transaction that expires
  // the booking. Otherwise an active placement could be refunded and forgotten.
  const closing=await c.ref.firestore.runTransaction(async tx=>{
    const latest=await tx.get(c.ref);
    if(!latest.createTime?.isEqual(c.createTime!)||!['funded','submitted'].includes(latest.get('status'))||
      Date.now()<latest.get('end')||latest.get('adMode')!==c.get('adMode'))return null;
    const booked=bookedChannels(latest);
    // At normal expiry we may never get another activation callback. Persist
    // the final check before the first pause can overwrite "submitting".
    if(booked.some(k=>latest.get(k+'State')==='submitting')){
      tx.update(c.ref,{withdrawalWatchUntil:Math.max(latest.get('withdrawalWatchUntil')||0,Date.now()+30000)});
    }
    if(booked.length||latest.get('withdrawalPending'))return latest;
    tx.update(c.ref,{status:'expired',published:false,adBooking:'attention',
      deliveryError:'Ohne bestätigte Anzeigenbuchung abgelaufen. Die Erstattung wird abgeglichen.'});
    return 'refund';
  });
  if(!closing)return;
  if(closing==='refund'){await expireOffer(c.ref);return;}
  if(closing.get('withdrawalPending')){await continueBooking(closing,switchAd);return;}
  await stopBooked(closing,switchAd);
  await c.ref.firestore.runTransaction(async tx=>{
    const latest=await tx.get(c.ref);
    if(!latest.createTime?.isEqual(c.createTime!)||!['funded','submitted'].includes(latest.get('status'))||
      latest.get('withdrawalPending')||!bookedChannels(latest).every(k=>latest.get(k+'State')==='stopped'))return;
    const partial=latest.get('status')!=='submitted';
    tx.update(c.ref,{status:'finished',published:false,adBooking:partial?'attention':'finished',
      deliveryError:partial?'Teilweise oder unbestätigte Schaltung. Plattformabrechnungen prüfen.':null});
  });
}

async function processJob(job:Doc,lease:string,switchAd:SwitchAd):Promise<number|null>{
  const ref=campaigns().doc(job.id);
  let c=await ref.get();
  if(!c.exists||c.get('adMode')!=='automatic')return null;
  if(c.get('status')==='expired'){
    if(process.env.FUNCTIONS_EMULATOR!=='true')await expireOffer(ref);
    return null;
  }
  if(!['funded','submitted'].includes(c.get('status')))return null;
  const end=c.get('end');
  const jobState=await job.get();
  const testOnly=c.get('adBooking')==='test'||jobState.get('testOnly')===true||process.env.FUNCTIONS_EMULATOR==='true';
  if(testOnly && Date.now()>=end){
    await ref.update({status:'finished',published:false,adBooking:'test'});return null;
  }
  if(c.get('adBooking')==='test' && jobState.get('clips'))return end;
  if(!testOnly&&c.get('withdrawalPending')){await continueBooking(c,switchAd);return null;}
  if(Date.now()>=end){await finishWindow(c,switchAd);return null;}
  if(c.get('fundingHolds')?.length&&!bookedChannels(c).length)return Math.min(Date.now()+minutes(5),end);
  if(!testOnly&&bookedChannels(c).length&&!await continueBooking(c,switchAd))return null;
  if(c.get('status')==='submitted'){
    return Date.now()<c.get('start')?c.get('start'):end;
  }
  const live=await verifyFunding(c);
  if(!live||testOnly){
    await job.update({testOnly:true});
    if(!jobState.get('clips'))await prepareClips(c,job,lease);
    await ref.update({adBooking:'test',deliveryError:null});return end;
  }
  if(!bookingChannels(c).every(ch=>c.get(ch)&&c.get('creativeVersions.'+ch))){
    await supply(c,job,lease,await prepareClips(c,job,lease));
    c=await ref.get();
  }
  for(const channel of bookingChannels(c)){
    c=await ref.get();
    if(Date.now()>=end)throw problem('Die Kampagnenlaufzeit ist beendet.');
    if(c.get(channel+'State')==='submitted')continue;
    if(!await continueBooking(c,switchAd))return null;
    if(!await activateChannel(c,channel,switchAd))return null;
  }
  if(!await confirmSubmission(ref,true))return Date.now();
  return Date.now()<c.get('start')?c.get('start'):end;
}

export async function runAdJob(job:Doc,switchAd:SwitchAd){
  const lease=randomUUID(),now=Date.now(),leaseUntil=now+minutes(12);
  const attempt=await job.firestore.runTransaction(async tx=>{
    const prior=await tx.get(job);
    if(!prior.exists||prior.get('nextAttemptAt')==null||prior.get('nextAttemptAt')>now||prior.get('leaseUntil')>now)return 0;
    const next=Number(prior.get('attempt')||0)+1;
    tx.update(job,{lease,leaseUntil,nextAttemptAt:leaseUntil,attempt:next});return next;
  });
  if(!attempt)return;
  let next:number|null, failure:string|null=null;
  try{next=await processJob(job,lease,switchAd);}
  catch(error){
    const message=error instanceof Error?error.message:'';
    // Native encoders, HTTP libraries and storage errors can include sensitive paths.
    failure=error instanceof RejectedAdWrite||/^(Meta[: ]|TikTok[: ])/i.test(message)||('code' in Object(error)&& (error as {code?:string}).code==='failed-precondition')
      ?message.slice(0,350):'Die Anzeigenbuchung ist noch offen. hauau gleicht sie erneut ab.';
    next=Date.now()+minutes(Math.min(30,2**Math.min(attempt,5)));
  }
  if(!failure && next===null && (await job.get()).get('renditionsStored')){
    try{
      await releaseAdAssets(job.id);await job.update({renditionsStored:del(),clips:del()});
    }catch{
      // Media cleanup must not change an already accepted advertising booking.
      next=Math.min(next??Infinity,Date.now()+minutes(30));
    }
  }
  await job.firestore.runTransaction(async tx=>{
    const current=await tx.get(job);
    if(current.get('lease')!==lease)return;
    const campaign=campaigns().doc(job.id);
    const latest=await tx.get(campaign);
    const withdrawn=latest.get('withdrawalPending')||next!==null&&latest.get('status')==='finished'&&current.get('renditionsStored');
    if(!withdrawn&&latest.get('status')==='funded'&&latest.get('fundingHolds')?.length&&latest.get('end')>Date.now())
      next=Math.min(Date.now()+minutes(5),latest.get('end'));
    if(failure&&latest.get('status')!=='finished')tx.update(campaign,{adBooking:'attention',deliveryError:failure});
    tx.update(job,{nextAttemptAt:withdrawn?Date.now():next??del(),lease:del(),leaseUntil:del(),checkedAt:stamp()});
  });
}
