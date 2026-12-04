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
type SwitchAd=(campaign:Snap,channel:BookingChannel,enable:boolean)=>Promise<void>;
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

async function verifyFunding(c:Snap) {
  const items=c.get('items') as Candidate[],confirmed=c.get('confirmed') as string[];
  if(c.get('paid')!==true || !Array.isArray(items) || items.length!==c.get('seatLimit') ||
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
      if(session.metadata?.orderId!==o.id||session.payment_status!=='paid'||session.payment_intent!==o.get('intent'))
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
    if(latest.get('status')!=='funded'||latest.get('signature')!==c.get('signature')||Date.now()>=latest.get('end')||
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
      if(latest.get('status')!=='funded'||(latest.get(channel)&&latest.get(channel)!==id)||(prior.exists&&(prior.get('campaignId')!==c.id||(placement&&prior.get('placement')!==placement))))
        throw problem('Diese Anzeigen gehören zu einer anderen Buchung.');
      tx.set(binding,{campaignId:c.id,...(placement&&{placement})});
      tx.update(c.ref,{[channel]:id,['creativeVersions.'+channel]:version,[channel+'Error']:null});
    });
  }));
  for(const result of prepared)if(result.status==='rejected')throw result.reason;
}

async function finishWindow(c:Snap,switchAd:SwitchAd) {
  let activated=0;
  for(const channel of bookingChannels(c)){
    if(!c.get(channel+'State'))continue;
    // A lost acknowledgement can conceal spend. Keep its payment for review.
    activated++;
    if(c.get(channel+'State')!=='stopped'){
      await switchAd(c,channel,false);
      await c.ref.update({[channel+'State']:'stopped'});
    }
  }
  if(!activated){
    await c.ref.update({status:'expired',published:false,adBooking:'attention',deliveryError:'Ohne bestätigte Anzeigenbuchung abgelaufen. Die Erstattung wird abgeglichen.'});
    await expireOffer(c.ref);
  }else{
    const partial=c.get('status')!=='submitted';
    await c.ref.update({status:'finished',published:false,adBooking:partial?'attention':'finished',
      deliveryError:partial?'Teilweise oder unbestätigte Schaltung. Plattformabrechnungen prüfen.':null});
  }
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
  if(Date.now()>=end){await finishWindow(c,switchAd);return null;}
  if(c.get('status')==='submitted'){
    if(Date.now()<c.get('start'))return c.get('start');
    // Native scheduling was accepted before launch. Check that a medium or
    // seller has not been withdrawn in the intervening days.
    try{await ref.firestore.runTransaction(tx=>checkedAdItems(tx,c),{readOnly:true});}
    catch(error){
      if(!['failed-precondition','not-found','permission-denied'].includes(String((error as {code?:string}).code)))throw error;
      for(const channel of bookingChannels(c)){
        await switchAd(c,channel,false);
        await ref.update({[channel+'State']:'stopped'});
      }
      await ref.update({status:'finished',published:false,adBooking:'attention',
        deliveryError:'Ein gebuchtes Angebot ist zum Start nicht mehr verfügbar. Anzeigen gestoppt. Abrechnung prüfen.'});
      return null;
    }
    return end;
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
  await ref.firestore.runTransaction(tx=>checkedAdItems(tx,c),{readOnly:true});
  for(const channel of bookingChannels(c)){
    c=await ref.get();
    if(Date.now()>=end)throw problem('Die Kampagnenlaufzeit ist beendet.');
    if(c.get(channel+'State')==='submitted')continue;
    await switchAd(c,channel,true);
    await ref.update({[channel+'State']:'submitted',[channel+'Error']:null});
  }
  await ref.update({status:'submitted',adBooking:'scheduled',deliveryError:null,updatedAt:stamp()});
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
    if(failure)tx.update(campaigns().doc(job.id),{adBooking:'attention',deliveryError:failure});
    tx.update(job,{nextAttemptAt:next??del(),lease:del(),leaseUntil:del(),checkedAt:stamp()});
  });
}
