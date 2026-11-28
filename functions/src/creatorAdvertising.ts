import {HttpsError} from 'firebase-functions/v2/https';
import {campaignRef,currentItems,isLandingLive,problem,stamp} from './campaignOffers';
import {capacity,Candidate,reservationDay} from './campaignSeats';
import {discountCents,prices} from './campaignPrices';
import {getAutomaticRevision} from './adConnections';
import {mediaKey} from './mediaPricing';

const channels=['facebookBudget','instagramBudget','tiktokBudget'] as const;
type Snap=FirebaseFirestore.DocumentSnapshot;
export function matchesAdPage(order:Snap,page:Snap){
  return isLandingLive(page)&&page.get('pageKind')==='creator'&&page.get('creator')===order.get('creator')&&
    page.get('creatorAdId')===order.id&&page.get('publishedRevision')===order.get('creatorLandingRevision');
}
function ownPublishedPage(page:Snap,uid:string){
  if(!page.exists||page.get('pageKind')!=='creator'||page.get('creator')!==uid)
    throw new HttpsError('permission-denied','Nur eigene veröffentlichte Landingpages können beworben werden.');
  if(!isLandingLive(page))throw problem('Bitte die Landingpage zuerst veröffentlichen.');
}
function tariffFor(page:Snap,tariff:Awaited<ReturnType<typeof prices>>){
  const count=capacity(page.get('items').length);
  const ownerFee=discountCents(tariff.values.ownerFee,tariff.values.feeDiscount);
  return {count,budget:count*tariff.values.ownerBudget,fee:count*ownerFee,net:count*(tariff.values.ownerBudget+ownerFee),
    revision:tariff.revision,ownerBudget:tariff.values.ownerBudget,ownerFee,discount:tariff.values.feeDiscount};
}
export async function creatorAdStatus(uid:string,pageId:unknown){
  const pageRef=campaignRef(pageId);
  return pageRef.firestore.runTransaction(async tx=>{
    const page=await tx.get(pageRef);ownPublishedPage(page,uid);
    const price=tariffFor(page,await prices(tx));
    const prior=page.get('creatorAdId')?await tx.get(campaignRef(page.get('creatorAdId'))):null;
    const order=prior?.exists?await tx.get(pageRef.firestore.doc('promotionPayments/'+mediaKey(['owner',prior.id,uid]))):null;
    const active=!!prior?.exists&&page.get('creatorAdUntil')>Date.now();
    return {price,publishedRevision:page.get('publishedRevision'),booking:prior?.exists?{
      id:prior.id,status:prior.get('status'),payment:order?.get('state')||'open',delivery:prior.get('adBooking'),
      net:prior.get('net')*prior.get('seatLimit'),start:prior.get('start'),end:prior.get('end'),
      budgets:channels.map(key=>prior.get(key)),active,
      payable:active&&prior.get('status')==='recruiting'&&prior.get('deadline')>Date.now()
    }:null};
  },{readOnly:true});
}

async function revisionForBooking(channel:'meta'|'tiktok'){
  try{return await getAutomaticRevision(channel);}
  catch(error){
    if(error instanceof HttpsError&&error.code==='failed-precondition')
      throw problem('Hauaus Werbekonto für '+(channel==='meta'?'Facebook und Instagram':'TikTok')+' ist derzeit nicht verfügbar.');
    throw error;
  }
}

// The paid order owns its own schedule and payment. Anonymous shares keep using the creator page ID.
export async function reserveCreatorAd(uid:string,data:any){
  const parent=campaignRef(data.id);
  if(data.confirmed!==true||typeof data.requestId!=='string'||
     !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(data.requestId))throw problem('Werbeauftrag bitte ausdrücklich bestätigen.');
  const ref=campaignRef(mediaKey(['creator-ad',parent.id,uid,data.requestId]));
  const start=data.start,end=data.end,budgets=channels.map(key=>data[key]);
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end<=start||!budgets.every(n=>Number.isSafeInteger(n)&&n>=0))throw problem('Zeitraum und Kanalbudgets prüfen.');
  const signature=mediaKey([parent.id,uid,JSON.stringify([data.publishedRevision,data.priceRevision,data.net,start,end,...budgets])]);
  return parent.firestore.runTransaction(async tx=>{
    const [page,existing]=await tx.getAll(parent,ref);
    ownPublishedPage(page,uid);
    if(existing.exists){
      if(existing.get('signature')!==signature||existing.get('creatorLandingId')!==page.id)throw problem('Dieser Werbeauftrag wurde bereits mit anderen Konditionen angelegt.');
      return {id:ref.id};
    }
    const now=Date.now(),deadline=now+reservationDay;
    if(page.get('creatorAdUntil')>now)throw problem('Für diese Landingpage besteht bereits ein offener Werbeauftrag.');
    if(page.get('publishedRevision')!==data.publishedRevision)throw problem('Die veröffentlichte Landingpage wurde geändert. Bitte das Angebot neu öffnen.');
    if(start<deadline)throw problem('Der Anzeigenstart muss mindestens 24 Stunden in der Zukunft liegen.');
    const price=tariffFor(page,await prices(tx));
    if(data.priceRevision!==price.revision||data.net!==price.net||budgets.reduce((a,b)=>a+b,0)!==price.budget)
      throw problem('Budget oder Tarif wurde geändert. Bitte das Angebot erneut prüfen.');
    const lineup=page.get('items') as Candidate[];
    const offers=await currentItems(tx,page,true,lineup,true);
    if(offers.some(o=>o.sellerId!==uid||o.avatarId!==page.get('avatarId'))||lineup.some(i=>i.ownerId!==uid))
      throw problem('Die Auswahl muss zum eigenen Avatar gehören.');
    const candidates:Candidate[]=[];
    lineup.forEach((file,i)=>{
      const prior=candidates.find(row=>row.version===file.version);
      if(prior)prior.positions!.push(i+1);
      else candidates.push({...file,positions:[i+1]});
    });
    const [facebookBudget,instagramBudget,tiktokBudget]=budgets,metaBudget=facebookBudget+instagramBudget;
    const [meta,tiktok]=await Promise.all([metaBudget?revisionForBooking('meta'):null,tiktokBudget?revisionForBooking('tiktok'):null]);
    const positions=lineup.map((_,i)=>i+1);
    tx.create(ref,{creatorLandingId:page.id,creatorLandingRevision:data.publishedRevision,creator:uid,owners:[uid],confirmed:[],signature,
      page:page.get('page'),items:[],candidates,seats:[{uid,state:'reserved',until:deadline,sequence:1,nextRound:false,positions}],
      seatLimit:price.count,positioned:true,paid:true,status:'recruiting',published:false,start,end,deadline,nextSeatAt:deadline,
      adMode:'automatic',adBooking:'waiting',adConnections:{...(meta&&{meta}),...(tiktok&&{tiktok})},
      facebookBudget,instagramBudget,metaBudget,tiktokBudget,priceRevision:price.revision,ownerBudget:price.ownerBudget,ownerFee:price.ownerFee,
      feeDiscount:price.discount,net:price.ownerBudget+price.ownerFee,creatorAdCreatedAt:stamp()});
    tx.create(ref.collection('consents').doc(uid),{uid,signature,net:price.net,placements:candidates.map(c=>({version:c.version,positions:c.positions})),
      landingId:page.id,publishedRevision:data.publishedRevision,facebookBudget,instagramBudget,tiktokBudget,start,end,acceptedAt:stamp()});
    tx.update(parent,{creatorAdId:ref.id,creatorAdUntil:deadline});
    return {id:ref.id};
  });
}
