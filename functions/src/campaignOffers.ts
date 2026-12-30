import * as admin from 'firebase-admin';
import {requireReadySeller} from './mediaTimeline';
import {publicSeller} from './sellerDisclosure';
import {isLiveAvatar} from './avatarPublication';
import {HttpsError} from 'firebase-functions/v2/https';
import {clean} from './campaignCatalog';
import {prices,discountCents} from './campaignPrices';
import {currentMediaCurrency,mediaKey,MediaOffer,readMediaOffer,validMediaId} from './mediaPricing';
import {openApplications,inviteApplicants,requestItem} from './campaignApplications';
import {sourceVersion,campaignGenres,capacity,candidatesOf,initialSeat,invitationMedia,invitationRecipients,mySeat,ownerQuote,validatePositions,isRound,poolCollection,randomPreset,reservationDay,seatsOf,updatePoolChoice,writeSeats} from './campaignSeats';
import {getAutomaticRevision} from './adConnections';
import {activeAccountOwners} from './stripeAccountOwner';

export const campaigns=()=>admin.firestore().collection('ownerCampaigns');
export const stamp=()=>admin.firestore.FieldValue.serverTimestamp();
export const problem=(message:string)=>new HttpsError('failed-precondition',message);
export function campaignRef(id:unknown) {
  if (!validMediaId(id) || !/^[\w-]{1,100}$/.test(id)) throw new HttpsError('invalid-argument','Invalid campaign.');
  return campaigns().doc(id);
}
function landingLook(input:any,creator:boolean) {
  if(input==null)return undefined;
  const invalid=()=>new HttpsError('invalid-argument','Ungültige Gestaltung der Landingpage.');
  if(typeof input!=='object'||Array.isArray(input)||(input.master!=null&&input.master!=='showcase-v1'))throw invalid();
  const scene=input.scene??'coast';
  if(!['coast','forest','city','blossoms','countryside','studio','pop'].includes(scene))throw invalid();
  function headline(value:unknown){
    if(typeof value!=='string'||value.length>120)throw invalid();
    return value.trim();
  }
  function raster(value:unknown){
    if(typeof value!=='string'||value.length>180000||!/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(value))throw invalid();
    const data=Buffer.from(value.slice(23),'base64');
    if(data.length<20||data.toString('ascii',0,4)!=='RIFF'||data.toString('ascii',8,12)!=='WEBP'||data.readUInt32LE(4)+8!==data.length)throw invalid();
    return value;
  }
  const colors=input.colors;
  if(colors!==undefined&&(!Array.isArray(colors)||colors.length!==6||colors.some(c=>typeof c!=='string'||!/^#[a-f0-9]{6}$/i.test(c))))throw invalid();
  function textPalette(palette:unknown){
    if(!palette||typeof palette!=='object'||Array.isArray(palette))throw invalid();
    const result:Record<string,string|number>={};
    const roles=['lead','accent','subline'];
    if(creator)roles.push('accentEnd');
    for(const [key,value] of Object.entries(palette)){
      if(creator&&['leadLightness','accentLightness','sublineLightness'].includes(key)){
        if(typeof value!=='number'||!Number.isInteger(value)||Math.abs(value)>100)throw invalid();
        result[key]=value;
        continue;
      }
      if(!roles.includes(key)||typeof value!=='string'||!/^#[a-f0-9]{6}$/i.test(value))throw invalid();
      result[key]=value.toLowerCase();
    }
    if(result.accentEnd!==undefined&&result.accent===undefined)throw invalid();
    return result;
  }
  const textColors=input.textColors===undefined?{}:textPalette(input.textColors);
  return {master:'showcase-v1',scene,...(colors&&{colors}),...(input.lead!==undefined&&{lead:headline(input.lead)}),
    ...(Object.keys(textColors).length&&{textColors}),
    // Missing inherits portrait colors. An explicit {} restores the default landscape gradient.
    ...(creator&&input.landscapeTextColors!==undefined&&{landscapeTextColors:textPalette(input.landscapeTextColors)}),
    ...(input.accentText!==undefined&&{accentText:headline(input.accentText)}),...(input.artist&&{artist:raster(input.artist)}),
    ...(input.background&&{background:raster(input.background)}),
    ...(creator&&input.landscapeBackground!==undefined&&{landscapeBackground:raster(input.landscapeBackground)})};
}

export function design(input:any,pageKind?:'creator') {
  const title=clean(input?.title), description=clean(input?.description,1600);
  const color=clean(input?.color,7), layout=input?.layout;
  if (!title || !/^#[0-9a-f]{6}$/i.test(color) || !['grid','editorial'].includes(layout))
    throw new HttpsError('invalid-argument','Invalid landing page.');
  const preset = input?.preset;
  const theme=typeof preset==='string' && /^thema1~(sleeve|poster|notes|neon)~[a-f0-9]{8}(?:~[\p{L}\p{N}][\p{L}\p{N} -]{0,31}){1,8}$/u.test(preset);
  const genrePreset=typeof preset==='string' && /^([a-z]+)-(sleeve|poster|notes)$/.exec(preset);
  if (preset != null && !theme && !(genrePreset && campaignGenres.includes(genrePreset[1])))
    throw new HttpsError('invalid-argument','Unbekannte Landingpage-Vorlage.');
  const look=landingLook(input?.look,pageKind==='creator');
  return {title,description,color,layout,...(look&&{look}),...(preset && {preset})};
}
export {sourceVersion} from './campaignSeats';
export async function createOffer(uid:string,data:any,creativeVersions?:{meta:string;tiktok:string}) {
  const ref=campaignRef(data.id),page=design(data.design), db=ref.firestore;
  const round=data.seatLimit!==undefined,limit=round?capacity(data.seatLimit):4;
  const preset=round?randomPreset(data.genre):null;
  const separate=data.action==='createWithPlatformBudgets';
  const positioned=separate||data.action==='createWithPlacements';
  if(positioned&&!round)throw problem('Anzahl der Plätze fehlt.');
  if (!Array.isArray(data.items)||data.items.length<1||data.items.length>(positioned?10+limit-1:round?10:4)) throw problem('Kandidatenauswahl prüfen.');
  const paid=data.paid===true;
  if(paid && (!round||data.meta||data.tiktok) && (!creativeVersions?.meta||!creativeVersions.tiktok)) throw problem('Verify advertisements before inviting owners.');
  if(separate&&(!paid||!round||data.meta||data.tiktok||data.metaBudget!=null))throw problem('Separate Kanalbudgets benötigen eine automatische Werbebuchung.');
  const split=separate?{facebookBudget:data.facebookBudget,instagramBudget:data.instagramBudget,tiktokBudget:data.tiktokBudget}:null;
  if(split&&(!Object.values(split).every(n=>Number.isSafeInteger(n)&&n>=0)||split.tiktokBudget===0||split.facebookBudget+split.instagramBudget===0))
    throw problem('Bitte die Budgets aller drei Kanäle prüfen.');
  const deadline=Number(data.deadline),start=Number(data.start),end=Number(data.end);
  if (![deadline,start,end].every(Number.isSafeInteger)||start<deadline||end<=start)
    throw problem('Check the invitation deadline and campaign dates.');
  return db.runTransaction(async tx=>{
    const existing=await tx.get(ref);
    const signature=mediaKey([JSON.stringify({page,items:data.items,paid,start,end,deadline,meta:data.meta,tiktok:data.tiktok,metaBudget:data.metaBudget,...split,creative:data.creative,feeDiscount:data.feeDiscount,...(round&&{limit,genre:data.genre}),...(positioned&&{positioned:true})})]);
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
    if(owners.length>10)throw problem('Bis zu zehn Owner pro Kampagne.');
    if(offers.some(o=>o.avatar.get('deleting'))||(await activeAccountOwners(db,owners,tx)).size!==owners.length)
      throw problem('Owner nicht mehr verfügbar.');
    if(round && !positioned && owners.length!==offers.length)throw problem('Pro Owner ist ein Medium möglich.');
    if(!round && paid && owners.length!==4) throw problem('Four different owners are required.');
    const tariff=await prices(tx);
    if (paid && data.priceRevision !== tariff.revision) throw problem('Prices changed. Reload the offer before inviting owners.');
    const discount=data.feeDiscount==null ? tariff.values.feeDiscount : Number(data.feeDiscount);
    if(!Number.isInteger(discount)||discount<0||discount>100) throw problem('Invalid discount.');
    const budget=paid?tariff.values.ownerBudget:0,fee=paid?discountCents(tariff.values.ownerFee,discount):0;
    const meta=clean(data.meta),tiktok=clean(data.tiktok),metaBudget=split?split.facebookBudget+split.instagramBudget:Number(data.metaBudget??0);
    if(split&&metaBudget+split.tiktokBudget!==budget*limit)throw problem('Die Kanalbudgets müssen zusammen das Werbebudget ergeben.');
    const creative=clean(data.creative,2000);
    if(paid && ((!round||meta||tiktok)&&(!/^\d+$/.test(meta)||!/^\d+$/.test(tiktok))||(!round||creative)&&!/^https:\/\//.test(creative)||
      !Number.isInteger(metaBudget)||metaBudget<=0||metaBudget>=budget*limit)) throw problem('Anzeigenvorschau, pausierte Anzeigen und Budgetaufteilung prüfen.');
    const items=offers.map((o,index)=>({...(positioned&&{positions:data.items[index].positions}),avatarId:o.avatarId,mediaId:o.mediaId,mediaType:o.mediaType,documentId:o.documentId,
      name:o.mediaName,owner:clean(o.avatar.get('name'))||clean([o.avatar.get('firstName'),o.avatar.get('lastName')].filter(Boolean).join(' '))||clean(o.avatar.get('nickname'))||o.avatarId,
      ownerId:o.sellerId,version:sourceVersion(o),...(round&&{picture:clean(o.avatar.get('avatarImageUrl'),3000)||clean(o.avatar.get('imageUrls')?.[0],3000),tags:o.tags.filter((t:unknown)=>typeof t==='string').slice(0,20)})}));
    if(positioned){
      validatePositions(items,limit);
      if(items.some((item,index)=>{
        const selected=data.items[index];
        return selected.expectedOwnerId!==item.ownerId || (selected.expectedVersion!=null && selected.expectedVersion!==item.version);
      }))throw problem('Owner oder Medium hat sich geändert. Bitte die betroffenen Plätze erneut belegen.');
    }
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
      // A prior withdrawal may have left a content-free inbox signal here.
      tx.set(db.collection('users').doc(owner).collection('campaignInvitations').doc(ref.id), {
        title: positioned?page.title:round?'Hi '+items.find(i=>i.ownerId===owner)!.owner+' – möchtest du einen Kampagnenplatz?':page.title,
        media: invitationMedia(items.filter(i=>i.ownerId===owner)), deadline, createdAt: stamp(),
      });
    }
    tx.create(ref,{creator:uid,signature,page,items:round?[]:items,owners,paid,deadline,start,end,creative,...(creativeVersions && {creativeVersions}),
      ...(adConnections&&{adMode:'automatic',adConnections,adBooking:'waiting'}),
      ownerBudget:budget,ownerFee:fee,feeDiscount:discount,net:fee+budget,meta,tiktok,metaBudget,tiktokBudget:budget*limit-metaBudget,...split,
      ...(positioned&&{positioned:true}),...(round&&{seatLimit:limit,seats:owners.map(initialSeat),candidates:items,genre:data.genre,finalPreset:page.preset?.startsWith('thema1~')?page.preset:preset,nextSeatAt:start}),
      status:round?'recruiting':'invited',confirmed:[],createdAt:stamp(),priceRevision:tariff.revision});
    return {id:ref.id};
  });
}
export async function inviteMore(uid:string,data:any){
  const ref=campaignRef(data.id);
  if(!Array.isArray(data.items)||!data.items.length||data.items.length>10)throw problem('Ein bis zehn Kandidaten auswählen.');
  return ref.firestore.runTransaction(async tx=>{
    const c=await tx.get(ref);
    if(!isEditorialCampaign(c)||!isRound(c)||c.get('status')!=='recruiting'||Date.now()>=c.get('deadline'))throw problem('Einladungsrunde geschlossen.');
    const previous=candidatesOf(c),seats=seatsOf(c);
    const offers:MediaOffer[]=await Promise.all(data.items.map((i:any)=>readMediaOffer(tx,i)));
    if(new Set(offers.map(o=>o.sellerId)).size!==offers.length)throw problem('Pro Owner ein Medium auswählen.');
    const additions=offers.filter(o=>{
      const prior=previous.filter(p=>p.ownerId===o.sellerId);
      if(prior.length&&!prior.some(p=>p.version===sourceVersion(o)))throw problem('Dieser Owner wurde mit einem anderen Medium eingeladen.');
      return !prior.length;
    });
    const applications=await openApplications(tx,additions,c.get('genre'),additions.map(o=>data.items[offers.indexOf(o)]));
    if(seats.length+additions.length>10)throw problem('Pro Kampagne sind bis zu zehn Kandidaten möglich.');
    const candidates=additions.map(requestItem);
    if(additions.some(o=>o.avatar.get('deleting'))||
      (await activeAccountOwners(ref.firestore,candidates.map(item=>item.ownerId),tx)).size!==candidates.length)
      throw problem('Owner nicht mehr verfügbar.');
    inviteApplicants(tx,applications,ref.id);
    for(const item of candidates){
      tx.set(ref.firestore.doc('users/'+item.ownerId+'/campaignInvitations/'+ref.id),{title:'Hi '+item.owner+' – möchtest du einen Kampagnenplatz?',media:[item.name],deadline:c.get('deadline'),createdAt:stamp()});
      tx.set(ref.firestore.collection('campaignBookmarks').doc(uid).collection('media').doc(mediaKey([item.avatarId,item.mediaType,item.documentId])),{available:false,usedBy:ref.id},{merge:true});
    }
    if(candidates.length)tx.update(ref,{candidates:previous.concat(candidates),owners:[...c.get('owners'),...candidates.map(i=>i.ownerId)],seats:[...seats,...candidates.map(i=>initialSeat(i.ownerId))]});
    return {added:candidates.length};
  });
}

export async function currentItems(tx:FirebaseFirestore.Transaction,c:FirebaseFirestore.DocumentSnapshot, publicRelease=true,items:any[]=c.get('items'),checkSeller=false,displayPublished=false,
  publicLicenses?:Map<string,Awaited<ReturnType<typeof publicMusicOffer>>>) {
  const offers=await Promise.all(items.map(i=>readMediaOffer(tx,i,displayPublished?'published':'offer')));
  const available=offers.filter(o=>currentMediaCurrency(o.currency));
  if(offers.some((o,i)=>currentMediaCurrency(o.currency)&&(sourceVersion(o)!==items[i].version || o.avatar.get('deleting')))) throw problem('Selected media changed.');
  if(publicRelease && available.some(o=>!isLiveAvatar(o.avatar)))
    throw problem('Die ausgewählten Avatare müssen live sein.');
  if(publicRelease){
    const rights=await Promise.all(available.map(o=>publicMusicOffer(tx,o)));
    if(publicLicenses)available.forEach((offer,i)=>publicLicenses.set(offer.key,rights[i]));
    else if(rights.some(r=>!r))throw problem('Die Musikrechte eines ausgewählten Angebots sind noch nicht für die Veröffentlichung geklärt.');
  }
  if(checkSeller){
    for(const offer of offers.filter(o=>o.cents>0)){
      const profile=(await tx.get(c.ref.firestore.doc('users/'+offer.sellerId))).data();
      requireReadySeller(profile,offer);
      if(!publicSeller(profile?.sellerDisclosure))throw problem('Für den Sofortkauf müssen die Verkäuferangaben vollständig sein.');
    }
  }
  return offers;
}
export function isEditorialCampaign(c: FirebaseFirestore.DocumentSnapshot) {
  return c.exists && !c.get('creatorLandingId') && c.get('pageKind')!=='creator';
}
export function isLandingLive(c: FirebaseFirestore.DocumentSnapshot, now = Date.now()) {
  if (!c.exists || c.get('published') !== true || c.get('creatorLandingId') || c.get('fundingHolds')?.length) return false;
  if(c.get('pageKind')==='creator'){
    const items=c.get('items');
    return c.get('status')==='creatorPublished'&&Array.isArray(items)&&items.length>=1&&items.length<=4&&
      items.every(i=>i.ownerId===c.get('creator')&&i.avatarId===c.get('avatarId'));
  }
  const start=c.get('start'), end=c.get('end');
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || now < start || now >= end) return false;
  const owners: string[] = c.get('owners'), confirmed: string[] = c.get('confirmed');
  return (c.get('paid') ? ['funded','submitted'] : ['published']).includes(c.get('status')) &&
    (isRound(c)?c.get('items').length===c.get('seatLimit')&&(c.get('positioned')||confirmed.length===c.get('seatLimit'))&&c.get('items').every((i:any)=>confirmed.includes(i.ownerId)):
      (!c.get('paid') || owners.length === 4) && owners.every(id=>confirmed.includes(id)));
}
export function mayPreview(c: FirebaseFirestore.DocumentSnapshot, uid?: string, now = Date.now()) {
  if(!isEditorialCampaign(c))return false;
  if(uid && c.exists && isRound(c) && c.get('status')==='recruiting')
    return c.get('owners').includes(uid) && now<c.get('start');
  return !!uid && c.exists && (isRound(c)?c.get('confirmed'):c.get('owners')).includes(uid) &&
    ((c.get('status') === 'invited' && now < c.get('deadline')) ||
     (['funded','published','submitted'].includes(c.get('status')) && now < c.get('start')));
}
export async function campaignAccess(tx:FirebaseFirestore.Transaction,campaignId:unknown,offer:MediaOffer,previewUid?:string,position?:number) {
  return !!await accessibleCampaign(tx,campaignId,offer,previewUid,position);
}
export async function accessibleCampaign(tx:FirebaseFirestore.Transaction,campaignId:unknown,offer:MediaOffer,previewUid?:string,position?:number) {
  if(!campaignId||offer.avatar.get('deleting'))return null;
  const c=await tx.get(campaignRef(campaignId));
  if(!c.exists||!(mayPreview(c,previewUid)||(isLandingLive(c)&&isLiveAvatar(offer.avatar))))return null;
  const lineup=isRound(c)&&c.get('status')==='recruiting'?candidatesOf(c).filter(i=>i.ownerId===previewUid):c.get('items');
  const version=sourceVersion(offer);
  const found=position===undefined?lineup.some((i:any)=>i.version===version):
    Number.isInteger(position)&&position>=1&&position<=4&&lineup[position-1]?.version===version;
  return found?c:null;
}
export function summary(c:FirebaseFirestore.DocumentSnapshot) {
  const x=c.data()!;
  const covered=(uid:string)=>!x.fundingHolds?.includes(mediaKey(['owner',c.id,uid]));
  const confirmed=x.positioned?seatsOf(c).filter(s=>s.state==='paid'&&covered(s.uid)).reduce((n,s)=>n+(s.positions?.length||0),0):
    x.confirmed.filter(covered).length;
  return {id:c.id,page:x.page,items:x.items.map(({version,ownerId,picture,...item}:any)=>item),status:x.status,
    paid:x.paid,ownerBudget:x.ownerBudget,ownerFee:x.ownerFee,net:x.net,deadline:x.deadline,start:x.start,end:x.end,
    creative:x.creative,metaBudget:x.metaBudget,tiktokBudget:x.tiktokBudget,...(x.facebookBudget!=null&&{facebookBudget:x.facebookBudget,instagramBudget:x.instagramBudget}),confirmed,...(x.fundingHolds?.length&&{fundingReview:true}),...(x.positioned&&{positioned:true}),
    ...(isRound(c)&&{seatLimit:x.seatLimit,genre:x.genre,invitedCount:x.owners.length})};
}
export function ownerInvitation(c:FirebaseFirestore.DocumentSnapshot,uid:string){
  if(!isEditorialCampaign(c)||!c.get('owners')?.includes(uid))return null;
  const confirmedByMe=c.get('confirmed').includes(uid);
  const common={...summary(c),signature:c.get('signature'),confirmedByMe};
  if(!isRound(c))return {...common,acceptedByMe:confirmedByMe};
  const seat=mySeat(c,uid)!, own=candidatesOf(c).filter(i=>i.ownerId===uid);
  return {...common,...ownerQuote(c,uid),items:own.map(i=>({name:i.name,owner:i.owner,...(c.get('positioned')&&{positions:i.positions?.length?i.positions:seat.positions||[]})})),
    seat:{state:seat.state,until:seat.until,nextRound:seat.nextRound},acceptedByMe:seat.sequence>0};
}
export async function consent(uid:string,id:string,signature:string,reply:'accept'|'decline'|'pool'='accept',nextRound=false,withPlacements=false,includeQuestions=false) {
  const ref=campaignRef(id);
  return ref.firestore.runTransaction(async tx=>{
    const c=await tx.get(ref);
    if(!isEditorialCampaign(c)||!c.get('owners').includes(uid)) throw new HttpsError('permission-denied','Invitation required.');
    const recipients=await invitationRecipients(tx,ref.firestore,c.get('owners'));
    if(!recipients.has(uid))throw new HttpsError('permission-denied','Invitation required.');
    if(isRound(c)){
      if(reply==='accept'&&c.get('positioned')===true&&!withPlacements)throw problem('Bitte die Einladung mit allen Plätzen neu öffnen.');
      if(c.get('signature')!==signature)throw problem('Das Angebot hat sich geändert.');
      const now=Date.now(), seats=seatsOf(c),seat=seats.find(s=>s.uid===uid)!;
      if(seat.state==='pool'){
        if(reply==='accept')throw problem('Die Plätze sind inzwischen belegt. Bitte die Vormerkung wählen.');
        return updatePoolChoice(uid,c,tx,reply==='pool');
      }
      if(reply==='accept'&&['paid','reserved','waiting'].includes(seat.state))return {state:seat.state,until:seat.until,paid:c.get('paid')};
      if(c.get('status')!=='recruiting')throw problem('Die Runde ist geschlossen.');
      if(reply==='decline'){
        if(seat.state==='declined')return {state:'declined'};
        if(!['invited','waiting'].includes(seat.state))throw problem('Dieser Platz ist bereits verbindlich reserviert.');
        seat.state='declined';seat.nextRound=false;
      }else{
        if(reply!=='accept')throw problem('Ungültige Antwort.');
        if(seat.state!=='invited'||now>=c.get('deadline'))throw problem('Die Zusagefrist ist abgelaufen.');
        await currentItems(tx,c,true,candidatesOf(c).filter(i=>i.ownerId===uid),true);
        seat.state='waiting';seat.sequence=1+Math.max(0,...seats.map(s=>s.sequence));seat.nextRound=nextRound;
        tx.create(ref.collection('consents').doc(uid),{uid,signature,includeQuestions,acceptedAt:stamp(),net:ownerQuote(c,uid).net,mediaVersion:candidatesOf(c).find(i=>i.ownerId===uid)!.version,
          ...(c.get('positioned')&&{placements:candidatesOf(c).filter(i=>i.ownerId===uid).map(i=>({version:i.version,positions:i.positions||[]}))}),nextRound});
      }
      writeSeats(tx,c,seats,now,recipients);
      return {state:seat.state,until:seat.until,paid:c.get('paid')};
    }
    if(reply!=='accept')throw problem('Für dieses Angebot nicht verfügbar.');
    if(c.get('status')!=='invited'||Date.now()>=c.get('deadline')||c.get('signature')!==signature) throw problem('Offer expired or changed.');
    await currentItems(tx,c);
    const receipt=ref.collection('consents').doc(uid),saved=await tx.get(receipt);
    if(!saved.exists) tx.create(receipt,{uid,signature,includeQuestions,acceptedAt:stamp(),net:c.get('net')});
    if(!c.get('paid')){
      const confirmed=[...new Set([...c.get('confirmed'),uid])];
      tx.update(ref,{confirmed,...(confirmed.length===c.get('owners').length && {published:true,status:'published'})});
    }
    return {paid:c.get('paid')===true};
  });
}
import {publicMusicOffer} from './mediaMusicLicense';
