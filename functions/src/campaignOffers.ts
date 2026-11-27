import * as admin from 'firebase-admin';
import {requireReadySeller} from './mediaTimeline';
import {publicSeller} from './sellerDisclosure';
import {publicationDeadline} from './avatarPublication';
import {HttpsError} from 'firebase-functions/v2/https';
import {clean} from './campaignCatalog';
import {prices,discountCents} from './campaignPrices';
import {mediaKey,MediaOffer,readMediaOffer,validMediaId} from './mediaPricing';
import {openApplications,inviteApplicants,requestItem} from './campaignApplications';
import {sourceVersion,capacity,candidatesOf,initialSeat,isRound,poolCollection,randomPreset,reservationDay,seatsOf,updatePoolChoice,writeSeats} from './campaignSeats';
import {getAutomaticRevision} from './adConnections';

export const campaigns=()=>admin.firestore().collection('ownerCampaigns');
export const stamp=()=>admin.firestore.FieldValue.serverTimestamp();
export const problem=(message:string)=>new HttpsError('failed-precondition',message);
export function campaignRef(id:unknown) {
  if (!validMediaId(id) || !/^[\w-]{1,100}$/.test(id)) throw new HttpsError('invalid-argument','Invalid campaign.');
  return campaigns().doc(id);
}
export function design(input:any) {
  const title=clean(input?.title), description=clean(input?.description,1600);
  const color=clean(input?.color,7), layout=input?.layout;
  if (!title || !/^#[0-9a-f]{6}$/i.test(color) || !['grid','editorial'].includes(layout))
    throw new HttpsError('invalid-argument','Invalid landing page.');
  const preset = input?.preset;
  if (preset != null && !/^(pop|hiphop|electronic|rock|jazz|classical)-(sleeve|poster|notes)$/.test(typeof preset === 'string' ? preset : ''))
    throw new HttpsError('invalid-argument','Unbekannte Musikvorlage.');
  return {title,description,color,layout,...(preset && {preset})};
}
export {sourceVersion} from './campaignSeats';
export async function createOffer(uid:string,data:any,creativeVersions?:{meta:string;tiktok:string}) {
  const ref=campaignRef(data.id),page=design(data.design), db=ref.firestore;
  const round=data.seatLimit!==undefined,limit=round?capacity(data.seatLimit):4;
  const preset=round?randomPreset(data.genre):null;
  if (!Array.isArray(data.items)||data.items.length<1||data.items.length>(round?10:4)) throw problem('Kandidatenauswahl prüfen.');
  const paid=data.paid===true;
  if(paid && (!round||data.meta||data.tiktok) && (!creativeVersions?.meta||!creativeVersions.tiktok)) throw problem('Verify advertisements before inviting owners.');
  const deadline=Number(data.deadline),start=Number(data.start),end=Number(data.end);
  if (![deadline,start,end].every(Number.isSafeInteger)||start<deadline||end<=start)
    throw problem('Check the invitation deadline and campaign dates.');
  return db.runTransaction(async tx=>{
    const existing=await tx.get(ref);
    const signature=mediaKey([JSON.stringify({page,items:data.items,paid,start,end,deadline,meta:data.meta,tiktok:data.tiktok,metaBudget:data.metaBudget,creative:data.creative,feeDiscount:data.feeDiscount,...(round&&{limit,genre:data.genre})})]);
    if(existing.exists) {
      if(existing.get('creator')!==uid || existing.get('signature')!==signature) throw problem('Campaign already exists.');
      return {id:ref.id};
    }
    if(deadline<=Date.now())throw problem('Die Einladungsfrist ist abgelaufen.');
    let adConnections;
    if(round && paid && !creativeVersions) {
      const [meta,tiktok]=await Promise.all([getAutomaticRevision('meta'),getAutomaticRevision('tiktok')]);
      adConnections={meta,tiktok};
    }
    if(round && paid && start-deadline<reservationDay)throw problem('Zwischen Zusagefrist und Start müssen mindestens 24 Stunden für die Zahlung liegen.');
    const offers=await Promise.all(data.items.map((item:any)=>readMediaOffer(tx,item))) as MediaOffer[];
    if(new Set(offers.map(o=>o.key)).size!==offers.length) throw problem('Duplicate media.');
    const owners=[...new Set(offers.map(o=>o.sellerId))];
    if(round && owners.length!==offers.length)throw problem('Pro Owner ist ein Medium möglich.');
    if(!round && paid && owners.length!==4) throw problem('Four different owners are required.');
    const tariff=await prices(tx);
    if (paid && data.priceRevision !== tariff.revision) throw problem('Prices changed. Reload the offer before inviting owners.');
    const discount=data.feeDiscount==null ? tariff.values.feeDiscount : Number(data.feeDiscount);
    if(!Number.isInteger(discount)||discount<0||discount>100) throw problem('Invalid discount.');
    const budget=paid?tariff.values.ownerBudget:0,fee=paid?discountCents(tariff.values.ownerFee,discount):0;
    const meta=clean(data.meta),tiktok=clean(data.tiktok),metaBudget=Number(data.metaBudget??0);
    const creative=clean(data.creative,2000);
    if(paid && ((!round||meta||tiktok)&&(!/^\d+$/.test(meta)||!/^\d+$/.test(tiktok))||(!round||creative)&&!/^https:\/\//.test(creative)||
      !Number.isInteger(metaBudget)||metaBudget<=0||metaBudget>=budget*limit)) throw problem('Anzeigenvorschau, pausierte Anzeigen und Budgetaufteilung prüfen.');
    const items=offers.map(o=>({avatarId:o.avatarId,mediaId:o.mediaId,mediaType:o.mediaType,documentId:o.documentId,
      name:o.mediaName,owner:clean(o.avatar.get('name'))||clean([o.avatar.get('firstName'),o.avatar.get('lastName')].filter(Boolean).join(' '))||clean(o.avatar.get('nickname'))||o.avatarId,
      ownerId:o.sellerId,version:sourceVersion(o),...(round&&{picture:clean(o.avatar.get('avatarImageUrl'),3000)||clean(o.avatar.get('imageUrls')?.[0],3000),tags:o.tags.filter((t:unknown)=>typeof t==='string').slice(0,20)})}));
    if(round){
      const applications=await openApplications(tx,offers,data.genre,data.items);
      const releases:FirebaseFirestore.DocumentReference[]=[];
      for(const [n,item] of data.items.entries()){
        if(!item.poolId)continue;
        if(!validMediaId(item.poolId))throw problem('Ungültiger Poolkandidat.');
        const row=await tx.get(poolCollection().doc(item.poolId));
        if(row.get('availableGenre')!==data.genre||row.get('item.version')!==items[n].version)
          throw problem('Poolauswahl inzwischen verwendet oder Medium geändert.');
        releases.push(row.ref);
      }
      inviteApplicants(tx,applications,ref.id);
      for(const o of offers)tx.set(db.collection('campaignBookmarks').doc(uid).collection('media').doc(o.key),{available:false,usedBy:ref.id},{merge:true});
      for(const row of releases)tx.update(row,{availableGenre:admin.firestore.FieldValue.delete(),usedBy:ref.id});
    }
    if(paid&&creativeVersions) for(const [provider,id] of Object.entries({meta,tiktok})){
      tx.create(db.collection('campaignProviderBindings').doc(provider+'_'+id),{campaignId:ref.id});
    }
    for (const owner of owners) {
      tx.create(db.collection('users').doc(owner).collection('campaignInvitations').doc(ref.id), {
        title: round?'Hi '+items.find(i=>i.ownerId===owner)!.owner+' – möchtest du einen Kampagnenplatz?':page.title,
        media: items.filter(i=>i.ownerId===owner).map(i=>i.name), deadline, createdAt: stamp(),
      });
    }
    tx.create(ref,{creator:uid,signature,page,items:round?[]:items,owners,paid,deadline,start,end,creative,...(creativeVersions && {creativeVersions}),
      ...(adConnections&&{adMode:'automatic',adConnections,adBooking:'waiting'}),
      ownerBudget:budget,ownerFee:fee,feeDiscount:discount,net:fee+budget,meta,tiktok,metaBudget,tiktokBudget:budget*limit-metaBudget,
      ...(round&&{seatLimit:limit,seats:owners.map(initialSeat),candidates:items,genre:data.genre,finalPreset:preset,nextSeatAt:start}),
      status:round?'recruiting':'invited',confirmed:[],createdAt:stamp(),priceRevision:tariff.revision});
    return {id:ref.id};
  });
}
export async function inviteMore(uid:string,data:any){
  const ref=campaignRef(data.id);
  if(!Array.isArray(data.items)||!data.items.length||data.items.length>10)throw problem('Ein bis zehn Kandidaten auswählen.');
  return ref.firestore.runTransaction(async tx=>{
    const c=await tx.get(ref);
    if(!c.exists||!isRound(c)||c.get('status')!=='recruiting'||Date.now()>=c.get('deadline'))throw problem('Einladungsrunde geschlossen.');
    const previous=candidatesOf(c),seats=seatsOf(c);
    const offers:MediaOffer[]=await Promise.all(data.items.map((i:any)=>readMediaOffer(tx,i)));
    if(new Set(offers.map(o=>o.sellerId)).size!==offers.length)throw problem('Pro Owner ein Medium auswählen.');
    const additions=offers.filter(o=>{
      const prior=previous.find(p=>p.ownerId===o.sellerId);
      if(prior&&prior.version!==sourceVersion(o))throw problem('Dieser Owner wurde mit einem anderen Medium eingeladen.');
      return !prior;
    });
    const applications=await openApplications(tx,additions,c.get('genre'),additions.map(o=>data.items[offers.indexOf(o)]));
    if(previous.length+additions.length>10)throw problem('Pro Kampagne sind bis zu zehn Kandidaten möglich.');
    const candidates=additions.map(requestItem);
    inviteApplicants(tx,applications,ref.id);
    for(const item of candidates){
      tx.create(ref.firestore.doc('users/'+item.ownerId+'/campaignInvitations/'+ref.id),{title:'Hi '+item.owner+' – möchtest du einen Kampagnenplatz?',media:[item.name],deadline:c.get('deadline'),createdAt:stamp()});
      tx.set(ref.firestore.collection('campaignBookmarks').doc(uid).collection('media').doc(mediaKey([item.avatarId,item.mediaType,item.documentId])),{available:false,usedBy:ref.id},{merge:true});
    }
    if(candidates.length)tx.update(ref,{candidates:previous.concat(candidates),owners:[...c.get('owners'),...candidates.map(i=>i.ownerId)],seats:[...seats,...candidates.map(i=>initialSeat(i.ownerId))]});
    return {added:candidates.length};
  });
}

export async function currentItems(tx:FirebaseFirestore.Transaction,c:FirebaseFirestore.DocumentSnapshot, publicRelease=true,items:any[]=c.get('items'),checkSeller=false) {
  const offers=await Promise.all(items.map(i=>readMediaOffer(tx,i)));
  if(offers.some((o,i)=>sourceVersion(o)!==items[i].version || o.avatar.get('deleting'))) throw problem('Selected media changed.');
  if(publicRelease && (await Promise.all(offers.map(o=>publicationDeadline(o.avatar,tx)))).some(until=>!until))
    throw problem('Premium ist für die Veröffentlichung erforderlich.');
  if(checkSeller){
    for(const offer of offers.filter(o=>o.cents>0)){
      const profile=(await tx.get(c.ref.firestore.doc('users/'+offer.sellerId))).data();
      requireReadySeller(profile);
      if(!publicSeller(profile?.sellerDisclosure))throw problem('Für den Sofortkauf müssen die Verkäuferangaben vollständig sein.');
    }
  }
  return offers;
}
export function isLandingLive(c: FirebaseFirestore.DocumentSnapshot, now = Date.now()) {
  if (!c.exists || c.get('published') !== true) return false;
  const start=c.get('start'), end=c.get('end');
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || now < start || now >= end) return false;
  const owners: string[] = c.get('owners'), confirmed: string[] = c.get('confirmed');
  return (c.get('paid') ? ['funded','submitted'] : ['published']).includes(c.get('status')) &&
    (isRound(c)?confirmed.length===c.get('seatLimit')&&c.get('items').length===confirmed.length&&c.get('items').every((i:any)=>confirmed.includes(i.ownerId)):
      (!c.get('paid') || owners.length === 4) && owners.every(id=>confirmed.includes(id)));
}
export function mayPreview(c: FirebaseFirestore.DocumentSnapshot, uid?: string, now = Date.now()) {
  if(uid && c.exists && isRound(c) && c.get('status')==='recruiting')
    return c.get('owners').includes(uid) && now<c.get('start');
  return !!uid && c.exists && (isRound(c)?c.get('confirmed'):c.get('owners')).includes(uid) &&
    ((c.get('status') === 'invited' && now < c.get('deadline')) ||
     (['funded','published','submitted'].includes(c.get('status')) && now < c.get('start')));
}
export async function campaignAccess(tx:FirebaseFirestore.Transaction,campaignId:unknown,offer:MediaOffer,previewUid?:string) {
  if(!campaignId) return false;
  const c=await tx.get(campaignRef(campaignId));
  return c.exists && (mayPreview(c,previewUid) || (isLandingLive(c) && await publicationDeadline(offer.avatar,tx))) && !offer.avatar.get('deleting') &&
    (isRound(c)&&c.get('status')==='recruiting'?candidatesOf(c).filter(i=>i.ownerId===previewUid):c.get('items')).some((i:any)=>i.version===sourceVersion(offer));
}
export function summary(c:FirebaseFirestore.DocumentSnapshot) {
  const x=c.data()!;
  return {id:c.id,page:x.page,items:x.items.map(({version,ownerId,...item}:any)=>item),status:x.status,
    paid:x.paid,ownerBudget:x.ownerBudget,ownerFee:x.ownerFee,net:x.net,deadline:x.deadline,start:x.start,end:x.end,
    creative:x.creative,metaBudget:x.metaBudget,tiktokBudget:x.tiktokBudget,confirmed:x.confirmed.length,
    ...(isRound(c)&&{seatLimit:x.seatLimit,genre:x.genre,invitedCount:x.owners.length})};
}
export async function consent(uid:string,id:string,signature:string,reply:'accept'|'decline'|'pool'='accept',nextRound=false) {
  const ref=campaignRef(id);
  return ref.firestore.runTransaction(async tx=>{
    const c=await tx.get(ref);
    if(!c.exists||!c.get('owners').includes(uid)) throw new HttpsError('permission-denied','Invitation required.');
    if(isRound(c)){
      if(c.get('signature')!==signature)throw problem('Das Angebot hat sich geändert.');
      const now=Date.now(), seats=seatsOf(c),seat=seats.find(s=>s.uid===uid)!;
      if(seat.state==='pool'){
        if(reply==='accept')throw problem('Die Plätze sind inzwischen belegt. Bitte die Vormerkung wählen.');
        return updatePoolChoice(uid,c,tx,reply==='pool');
      }
      if(c.get('status')!=='recruiting')throw problem('Die Runde ist geschlossen.');
      if(reply==='decline'){
        if(seat.state==='declined')return {state:'declined'};
        if(!['invited','waiting'].includes(seat.state))throw problem('Dieser Platz ist bereits verbindlich reserviert.');
        seat.state='declined';seat.nextRound=false;
      }else{
        if(reply!=='accept')throw problem('Ungültige Antwort.');
        if(['paid','reserved','waiting'].includes(seat.state))return {state:seat.state,until:seat.until,paid:c.get('paid')};
        if(seat.state!=='invited'||now>=c.get('deadline'))throw problem('Die Zusagefrist ist abgelaufen.');
        await currentItems(tx,c,true,candidatesOf(c).filter(i=>i.ownerId===uid),true);
        seat.state='waiting';seat.sequence=1+Math.max(0,...seats.map(s=>s.sequence));seat.nextRound=nextRound;
        tx.create(ref.collection('consents').doc(uid),{uid,signature,acceptedAt:stamp(),net:c.get('net'),mediaVersion:candidatesOf(c).find(i=>i.ownerId===uid)!.version,nextRound});
      }
      writeSeats(tx,c,seats,now);
      return {state:seat.state,until:seat.until,paid:c.get('paid')};
    }
    if(reply!=='accept')throw problem('Für dieses Angebot nicht verfügbar.');
    if(c.get('status')!=='invited'||Date.now()>=c.get('deadline')||c.get('signature')!==signature) throw problem('Offer expired or changed.');
    await currentItems(tx,c);
    const receipt=ref.collection('consents').doc(uid),saved=await tx.get(receipt);
    if(!saved.exists) tx.create(receipt,{uid,signature,acceptedAt:stamp(),net:c.get('net')});
    if(!c.get('paid')){
      const confirmed=[...new Set([...c.get('confirmed'),uid])];
      tx.update(ref,{confirmed,...(confirmed.length===c.get('owners').length && {published:true,status:'published'})});
    }
    return {paid:c.get('paid')===true};
  });
}
