import * as admin from 'firebase-admin';
import {requirePrincipal} from './campaignCatalog';
import {FieldValue} from 'firebase-admin/firestore';
import {randomUUID} from 'crypto';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {onSchedule} from 'firebase-functions/v2/scheduler';
import {isLiveAvatar} from './avatarPublication';
import {circleCreative} from './circles';
import {memberRef} from './avatarAccess';
import {campaignRef,currentItems,isLandingLive,problem,stamp} from './campaignOffers';
import {campaignSampleVersion,legacyOwnership,mediaKey,offerPreviewPath,readMediaOffer,scopedReceipt,validMediaId} from './mediaPricing';
import {sourcePath} from './mediaMoment';
import {permitsMusicSample} from './mediaMusicLicense';
import {debitWallet,postSellerFunds} from './marketWallet';
import {walletChanges} from './centWallet';
import {refundWalletAction} from './accountPrivacy';
import {zeroGhostAmounts} from './ghostWallet';
import {publicSeller} from './sellerDisclosure';
import {separatePreviewUrl,timelineCoverImages} from './mediaTimeline';
import {projectPublicAvatar} from './publicAvatarDirectory';
import {profileForViewer} from './profileStorageTier';
import {runMediaTransaction} from './mediaPricing';
import {accountDeletionPending,activeAccountOwners} from './stripeAccountOwner';
import {purchaseContract,confirmedOrderAddress,queueTimelineBookingConfirmation} from './purchaseConfirmation';

type Tx=FirebaseFirestore.Transaction;
type Doc=FirebaseFirestore.DocumentSnapshot;
const db=()=>admin.firestore();
const ads=()=>db().collection('timelineAds');
const settings = () => db().doc('campaignSettings/timelineAdPackage');
const impressions = 1000;
const visibleMs = 1000;
const inc=FieldValue.increment;
const del=FieldValue.delete;
const positive=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
const key=(n:unknown)=>{if(typeof n!=='string'||!/^[-\w]{1,100}$/.test(n))throw new HttpsError('invalid-argument','Invalid ID');return n;};
const deny=()=>new HttpsError('permission-denied','Kein Zugriff.');
function tariff(doc: Doc) {
  if (!doc.exists) return {unit:'package',cents:1500,version:'initial-eur-1500',impressions,visibleMs};
  const value = doc.data();
  if (!value || !positive(value.cents) || !validMediaId(value.version)) return null;
  return {unit: 'package', cents: value.cents as number, version: value.version, impressions, visibleMs};
}

export async function timelinePackagePrice(uid: string, data: any) {
  const ref = settings();
  return db().runTransaction(async tx => {
    const previous = tariff(await tx.get(ref));
    if (data.action === 'timelinePackagePrice') return {quote: previous};
    await requirePrincipal(tx,uid);
    if (!positive(data.cents)) throw problem('Paketpreis prüfen.');
    if (previous?.cents === data.cents) return {quote: previous};
    if ((previous?.version ?? null) !== data.previous) throw problem('Der Preis wurde inzwischen geändert.');
    const quote = {unit: 'package', version: randomUUID(), cents: data.cents, impressions, visibleMs};
    const change = {...quote, updatedAt: stamp(), issuer: uid};
    tx.set(ref, change);
    tx.create(ref.collection('changes').doc(quote.version), change);
    return {quote};
  });
}
async function track(tx:Tx,page:Doc,slot:number,owner:string,withArtwork=false){
  const row=page.get('items')?.[slot];
  if(!isLandingLive(page)||page.get('pageKind')!=='creator'||page.get('creator')!==owner||
    row?.ownerId!==owner||row.mediaType!=='audio')throw problem('Veröffentlichten eigenen Track auswählen.');
  const restricted=await tx.get(db().collection('ghostSubmissions').where('version','==',row.version).select('state','releaseAt'));
  if(restricted.docs.some(d=>d.get('state')!=='withdrawn'&&d.get('releaseAt')>Date.now()))
    throw problem('Der Track befindet sich vor seiner Veröffentlichung im GHOST-Programm.');
  const [offer]=await currentItems(tx,page,true,[row],true);
  if(offer.sellerId!==owner||offer.bundleOnly||!offer.releaseRights||(offer.cents>0&&!offer.saleRights)||
    !offer.musicRights?.sourceGeneration||!await permitsMusicSample(offer))throw problem('Werbe- oder Hörprobenrechte fehlen.');
  const path=sourcePath(offer,offer.mediaUrl);
  if(!path)throw problem('Keine verfügbare Hörprobe.');
  const profile = await tx.get(db().doc('users/'+owner));
  const seller = publicSeller(profile.get('sellerDisclosure'));
  const thumb = separatePreviewUrl(row.thumbnail || offer.thumbUrl, offer.mediaUrl);
  const artwork = withArtwork ? await tx.get(offer.avatar.ref.collection('audios').doc(offer.documentId)) : null;
  const occurrence = {documentId:offer.documentId, campaignId:page.id, avatarName:row.owner, sellerKey:mediaKey(['storefront',owner]),
    ...(artwork && {avatarHeroImageUrl:projectPublicAvatar(offer.avatarId,await profileForViewer(offer.avatar,tx))?.avatarImageUrl ?? null}),
    sellerReady:offer.cents===0 || !!seller, sellerDisclosure:seller??null, musicTdmReserved:offer.musicRights.kind==='gemaFull',
    media:{id:offer.mediaId, avatarId:offer.avatarId, type:'audio', originalFileName:offer.mediaName,explicitContent:offer.explicitContent===true,
      ...(artwork && {coverImages:timelineCoverImages(artwork.get('coverImages'),offer.mediaUrl,true)}),
      url:'', thumbUrl:thumb, price:offer.cents/100, currency:offer.currency, creditPriceEurCents:offer.credits??null}};
  return {slot,occurrence,name:offer.mediaName,artist:row.owner,avatarId:offer.avatarId,mediaId:offer.mediaId,documentId:offer.documentId,
    sampleVersion:campaignSampleVersion(path,offer.musicRights.sourceGeneration,row.version),
    mediaType:'audio',version:row.version,generation:offer.musicRights.sourceGeneration,rights:offer.musicRights.receiptId};
}
async function verify(tx:Tx,ad:Doc,withArtwork=false){
  const page=await tx.get(campaignRef(ad.get('pageId')));
  if(page.get('publishedRevision')!==ad.get('revision'))throw problem('Die Veröffentlichung hat sich geändert.');
  const item=await track(tx,page,ad.get('item.slot'),ad.get('owner'),withArtwork);
  if(item.version!==ad.get('item.version')||item.generation!==ad.get('item.generation')||item.rights!==ad.get('item.rights'))
    throw problem('Die Trackfreigabe hat sich geändert.');
  return item;
}
function ownerRow(ad:Doc){
  const d=ad.data()!;
  return {id:ad.id,revision:d.revision,item:d.item.name,slot:d.item.slot,target:d.target,start:d.start,end:d.end??null,
    packageSize:d.packageSize??null, remaining:d.remaining??null, creativeRevision:d.creativeRevision??0,
    budget:d.budget,followUp:d.followUp===true,state:d.state,quote:d.quote??null,spent:d.spent??0,metrics:d.metrics??{},returned:d.returned??0};
}
// Old Circle packages have no back-reference on the Circle. Read a bounded
// owner-only page, without loading artwork or historical purchase contracts.
async function circlePackages(tx:Tx,uid:string,avatar:string,id:string,after:unknown){
  const scope=ads().where('owner','==',uid).where('pageId','==',avatar).where('circleId','==',id);
  const pages=await Promise.all(['blocked','paused','active'].map(state=>{
    const q=scope.where('state','==',state).orderBy(admin.firestore.FieldPath.documentId())
      .select('kind','state','approvedAt','remaining','packageSize','revision','creativeRevision','item.name');
    return tx.get((after?q.startAfter(key(after)):q).limit(11));
  }));
  const rows=pages.flatMap(page=>page.docs).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  return {packages:rows.slice(0,10).filter(row=>row.get('kind')==='circle'&&row.get('approvedAt')&&
      row.get('packageSize')===impressions&&positive(row.get('remaining')))
    .map(row=>({id:row.id,title:row.get('item.name'),state:row.get('state'),remaining:row.get('remaining'),
      revision:row.get('revision'),previous:row.get('creativeRevision')??0})),
    next:rows.length>10?rows[9].id:null};
}
async function manage(uid:string,data:any,orderEmail?:string){
  const circle=data.kind==='circle';
  const ref=ads().doc(key(data.id)),pageRef=circle?db().collection('avatars').doc(key(data.avatarId)):campaignRef(data.pageId);
  return db().runTransaction(async tx=>{
    const [ad,page]=await tx.getAll(ref,pageRef);
    if(ad.exists&&(ad.get('owner')!==uid||ad.get('pageId')!==page.id||(ad.get('kind')==='circle')!==circle))throw deny();
    if(circle && (page.get('userId')!==uid||ad.exists&&ad.get('circleId')!==data.circleId))throw deny();
    if(['save','fund','reactivate','resume'].includes(data.action)&&await accountDeletionPending(tx,uid))throw deny();
    if(circle && data.action==='save'){
      if(ad.get('approvedAt'))return {id:ref.id,approved:true,state:ad.get('state')};
      if(ad.exists&&ad.get('state')!=='draft')throw problem('Paket bereits gebucht.');
      const {postTitles,...item}=await circleCreative(tx,page,data.circleId,uid);
      const contracts=await circlePackages(tx,uid,page.id,item.circle.id,data.after);
      const quote=tariff(await tx.get(settings()));
      if(!quote&&!contracts.packages.length&&!contracts.next)throw problem('Paketpreis prüfen.');
      const signature=mediaKey([uid,page.id,item.circle.id,item.circle.revision]);
      // Requote a changed publication under the same unpaid request ID. A
      // delayed fund with the previous signature will fail, never double debit.
      if(!ad.exists||ad.get('signature')!==signature)tx.set(ref,{kind:'circle',owner:uid,pageId:page.id,circleId:item.circle.id,revision:item.circle.revision,item,
        signature,packageSize:impressions,start:Date.now(),state:'draft',target:'',followUp:false});
      return {id:ref.id,signature,publication:{...item.circle,postTitles},...contracts,
        quote:quote?{...quote,contractHash:purchaseContract().sha256}:null};
    }
    if(data.action==='save'){
      if(page.get('creator')!==uid||page.get('publishedRevision')!==data.revision)throw deny();
      if (!Number.isInteger(data.slot) || data.slot < 0 || data.packageSize !== impressions) throw problem('Paket und Track prüfen.');
      const item = await track(tx,page,data.slot,uid);
      const draft = {owner:uid, pageId:page.id, revision:data.revision, item, target:'', packageSize:impressions,
        followUp:data.followUp===true};

      const signature=mediaKey([JSON.stringify(draft)]);
      if(ad.exists&&ad.get('signature')===signature)return {id:ad.id,signature};
      if(ad.exists&&(ad.get('state')!=='draft'||data.previous!==ad.get('signature')))throw problem('Entwurf wurde geändert.');
      tx.set(ref,{...draft,start:Date.now(),state:'draft',signature});
      return {id:ref.id,signature};
    }
    if(!ad.exists)throw deny();
    const state=ad.get('state');
    if(data.action==='fund'&&data.approved===true&&ad.get('signature')===data.signature&&ad.get('approvedAt'))return {state};
    if(data.action==='resume'&&state==='active')return {state};
    const isPackage = ad.get('packageSize') === impressions;
    if(data.action==='reactivate'){
      const revision=ad.get('creativeRevision')??0;
      if(circle){
        if(!isPackage||!ad.get('approvedAt')||!positive(ad.get('remaining'))||data.approved!==true||
          !validMediaId(data.revision)||!Number.isSafeInteger(data.previous)||data.previous<0)throw deny();
        const {postTitles:_,...item}=await circleCreative(tx,page,ad.get('circleId'),uid,data.revision);
        const same=ad.get('revision')===data.revision;
        if(state==='active'&&same&&(revision===data.previous||revision===data.previous+1))return {state};
        // A republish can precede the next delivery that would set blocked.
        if(revision!==data.previous||!['active','blocked','paused'].includes(state))
          throw problem('Die Veröffentlichung hat sich geändert.');
        const now=Date.now();
        tx.create(ref.collection('creativeHistory').doc(String(revision)),{
          revision,circleRevision:ad.get('revision'),trackVersion:ad.get('item.version'),title:ad.get('item.name'),
          from:ad.get('creativeFrom')??ad.get('start'),until:ad.get('stoppedAt')??now,changedBy:uid,changedAt:now,
        });
        tx.update(ref,{item,revision:data.revision,creativeRevision:revision+1,creativeFrom:now,
          state:'active',serving:true,stoppedAt:del(),closeAt:del()});
        return {state:'active'};
      }
      if(!isPackage||!ad.get('approvedAt')||!positive(ad.get('remaining'))||page.get('creator')!==uid)throw deny();
      if(!Number.isSafeInteger(data.previous)||data.previous<0||!Number.isSafeInteger(data.slot)||data.slot<0||
        !validMediaId(data.version)||page.get('publishedRevision')!==data.revision)throw problem('Veröffentlichung und Werbedatei erneut auswählen.');
      if(data.previous!==revision){
        if(state==='active'&&revision===data.previous+1&&ad.get('revision')===data.revision&&
          ad.get('item.slot')===data.slot&&ad.get('item.version')===data.version)return {state};
        throw problem('Die Werbedatei wurde inzwischen geändert.');
      }
      if(state==='active'&&ad.get('revision')===data.revision&&ad.get('item.slot')===data.slot&&
        ad.get('item.version')===data.version)return {state};
      if(state!=='paused'&&state!=='blocked')throw problem('Das Paket ist bereits aktiv oder abgeschlossen.');
      const item=await track(tx,page,data.slot,uid);
      if(item.version!==data.version)throw problem('Die ausgewählte Werbedatei hat sich geändert.');
      if(state==='paused'&&ad.get('revision')===data.revision&&ad.get('item.slot')===data.slot&&
        ad.get('item.version')===item.version&&ad.get('item.generation')===item.generation&&ad.get('item.rights')===item.rights){
        tx.update(ref,{state:'active',serving:true});
        return {state:'active'};
      }
      const now=Date.now(),from=ad.get('creativeFrom')??ad.get('start');
      const through=ad.get('stoppedAt')??now;
      tx.create(ref.collection('creativeHistory').doc(String(revision)),{
        revision,trackVersion:ad.get('item.version'),from,until:through,changedBy:uid,changedAt:now,
      });
      tx.update(ref,{revision:data.revision,item,creativeRevision:revision+1,creativeFrom:now,
        state:'active',serving:true,stoppedAt:del(),closeAt:del()});
      return {state:'active'};
    }
    if(data.action==='stop'){
      if (isPackage && state !== 'draft') throw problem('Ein gebuchtes Paket kann pausiert werden.');
      if(['active','paused','exhausted','blocked','draft'].includes(state))await close(tx,ad,'closed');
      return {};
    }
    if(data.action==='pause'){
      if(state==='active')tx.update(ref,{state:'paused',serving:del()});
      return {};
    }
    if (!isPackage) throw problem('Bitte den Entwurf als Einblendungspaket neu speichern.');
    if(circle){
      await circleCreative(tx,page,ad.get('circleId'),uid,ad.get('revision'),ad.get('item.cover'));
      if(data.action==='fund'&&data.revision!==ad.get('revision')){
        // Older dialogs used the draft title. Only honor them when it still
        // represents the published version and no newer draft exists.
        const draft=await tx.get(page.ref.collection('circleDrafts').doc(ad.get('circleId')));
        const rights=await tx.get(draft.ref.collection('publicationRights').doc(String(draft.get('edit'))));
        if(data.revision!==undefined||rights.get('revision')!==ad.get('revision'))
          throw problem('Die Veröffentlichung hat sich geändert.');
      }
    }
    else await verify(tx,ad);
    if(data.action==='resume'&&state==='paused'){tx.update(ref,{state:'active',serving:true});return {};}
    if(data.action!=='fund'||ad.get('signature')!==data.signature||data.approved!==true)throw problem('Buchung prüfen.');
    if(state!=='draft')throw problem('Kampagne geschlossen.');
    const user=db().collection('users').doc(uid);
    const [price,profile]=await tx.getAll(settings(),user);
    const quote = tariff(price);
    const contract=purchaseContract(orderEmail);
    if (!quote || quote.version !== data.quote?.version || quote.cents !== data.quote?.cents ||
        contract.sha256!==data.quote?.contractHash) throw problem('Paketpreis und Bedingungen erneut bestätigen.');
    const balance = profile.data();
    if (!balance) throw deny();
    const amount = quote.cents;
    tx.update(user, debitWallet(balance, amount));
    tx.create(user.collection('transactions').doc('timeline_ad_'+ref.id), {userId:uid,type:'wallet_adjustment',
      action:'timeline_ad_package', campaignId:ref.id, credits:-amount, creditUnit:'cent', packageSize:impressions,
      status:'completed',createdAt:stamp()});
    const paidAt=Date.now();
    queueTimelineBookingConfirmation(tx,ref,uid,amount,ad.get('item.name'),paidAt,contract);
    tx.update(ref,{quote,contract,approvedAt:stamp(),start:paidAt,state:'active',serving:true,budget:amount,spent:amount,remaining:impressions});
    return {};
  });
}
// Return exactly the unused part, including its original withdrawal rights.
async function close(tx:Tx,ad:Doc,state:string,scheduled=false){
  if (ad.get('packageSize') === impressions) {
    tx.update(ad.ref,{state,serving:del(),stoppedAt:Date.now()});
    return;
  }
  const amount=(ad.get('reserved')??0)-(ad.get('spent')??0)-(ad.get('returned')??0);
  if(amount>0){
    const user=db().collection('users').doc(ad.get('owner')),wallet=await tx.get(user);
    const profile=wallet.data();
    if(!profile){
      if(scheduled)return;
      throw problem('Guthabenkonto fehlt.');
    }
    const earned=Math.min(amount,ad.get('reservedEarned')??0);
    const action=await refundWalletAction(tx,wallet,ad,earned);
    if(action==='hold'){
      if(scheduled)return;
      throw deny();
    }
    const funds=postSellerFunds(profile,earned);
    const changes={...funds.changes,...walletChanges(profile,{credits:amount-earned+funds.walletDelta,creditsSpent:-amount})};
    // Commit the refund receipt and final wallet removal together. Returning
    // earned funds can create a withdrawable balance even on a zero wallet.
    if(action==='remove')tx.delete(user);
    else tx.update(user,changes);
    tx.create(user.collection('transactions').doc('timeline_ad_return_'+ad.id),{userId:user.id,campaignId:ad.id,
      type:'wallet_adjustment',action:'timeline_ad_return',credits:amount-earned+funds.walletDelta,returnedCents:amount,creditUnit:'cent',status:'completed',createdAt:stamp()});
  }
  tx.update(ad.ref,{state,returned:inc(amount),serving:del(),stoppedAt:ad.get('stoppedAt')??Date.now(),closeAt:del()});
}
async function list(uid:string,data:any){
  const page=await campaignRef(data.pageId).get();
  if(page.get('creator')!==uid||page.get('pageKind')!=='creator')throw deny();
  let q=ads().where('pageId','==',page.id).orderBy(admin.firestore.FieldPath.documentId());
  if(data.after)q=q.startAfter(key(data.after));
  const [rows,price]=await Promise.all([q.limit(21).get(),settings().get()]);
  const items=page.get('items') as any[];
  return {revision:page.get('publishedRevision'),tracks:items.flatMap((i,slot)=>i.mediaType==='audio'&&i.ownerId===uid?[{slot,name:i.name,version:i.version}]:[]),
    quote:tariff(price)?{...tariff(price),contractHash:purchaseContract().sha256}:null,rows:rows.docs.slice(0,20).filter(d=>d.get('owner')===uid).map(d=>({...ownerRow(d),signature:d.get('signature')})),
    next:rows.size>20?rows.docs[19].id:null};
}
async function eligible(tx:Tx,ad:Doc,host:Doc,uid:string,now:number){
  if(!(isLiveAvatar(host)&&uid!==ad.get('owner')&&host.get('userId')!==ad.get('owner')&&
      (!ad.get('target')||ad.get('target')===host.id)&&ad.get('start')<=now&&
      (ad.get('packageSize')===impressions || now<ad.get('end'))))return false;
  // The host can enter deletion after prefetch. Read all involved accounts
  // together again in the same transaction that may record or bill the event.
  const accounts=[host.get('userId'),ad.get('owner')];
  if(!isGuest(uid))accounts.push(uid);
  const active=await activeAccountOwners(db(),accounts,tx);
  return accounts.every(id=>active.has(id));
}
const consentRef=(uid:string)=>db().collection('timelineAdConsent').doc(uid);
async function preference(uid:string,data:any){
  const ref=consentRef(uid);
  return db().runTransaction(async tx=>{
    if(await accountDeletionPending(tx,uid))throw deny();
    const prev=await tx.get(ref),enabled=prev.get('enabled')===true,revision=prev.get('revision')??null;
    if(data.action==='preference'||data.enabled===enabled)return {enabled,revision};
    if(typeof data.enabled!=='boolean'||data.previous!==revision)throw problem('Werbeeinstellung erneut öffnen.');
    const next={enabled:data.enabled,revision:randomUUID()};
    tx.set(ref,{...next,updatedAt:stamp(),terms:'timeline-completed-unowned-v1'});return next;
  });
}
async function inAudience(tx:Tx,ad:Doc,uid:string){
  if(ad.get('followUp')!==true)return true;
  const ref=consentRef(uid),item=ad.get('item');
  const [pref,listener]=await tx.getAll(ref,ref.collection('tracks').doc(item.version));
  if(pref.get('enabled')!==true||!listener.exists||pref.get('revision')!==listener.get('revision'))return false;
  const purchases=db().collection('users').doc(uid).collection('purchased_media');
  try{
    const offer=await readMediaOffer(tx,item);
    const owned=await scopedReceipt(tx,purchases,offer.key,offer.documentId,offer.sourceCreated,[offer.mediaUrl,...offer.historicalUrls],offer.sourceCreatedAt);
    if(owned.exists||await legacyOwnership(tx,await tx.get(purchases.doc(offer.mediaId)),offer,true))return false;
    const labels=await tx.get(db().collection('ghostSubmissions').where('version','==',item.version).select());
    if(labels.size&&(await tx.getAll(...labels.docs.map(d=>d.ref.collection('holders').doc(uid)))).some(d=>d.exists))return false;
    return true;
  }catch(e){if(knownUnavailable(e))return false;throw e;}
}
function knownUnavailable(e:any){return ['not-found','failed-precondition','permission-denied'].includes(e?.code);}
async function validTrack(tx:Tx,ad:Doc,uid:string,withArtwork=false){
  // A personal block only prevents this delivery.
  try{
    if(ad.get('kind')==='circle'){
      const avatar=await tx.get(db().collection('avatars').doc(ad.get('pageId')));
      if(!isGuest(uid)&&(await tx.get(memberRef(avatar,uid))).get('blocked')===true)return null;
      return await circleCreative(tx,avatar,ad.get('circleId'),ad.get('owner'),ad.get('revision'),ad.get('item.cover'));
    }
    return await verify(tx,ad,withArtwork);
  }
  catch(e){if(!knownUnavailable(e))throw e;await close(tx,ad,'blocked');return null;}
}
function daily(ad:FirebaseFirestore.DocumentReference,now:number){
  return ad.collection('days').doc(new Date(now).toISOString().slice(0,10));
}
const memberAudienceId=(uid:string)=>mediaKey(['member',uid]);

// Signed-in visits use one campaign marker and UTC-day markers. A view and
// play on the same visit can fall on different days. Never infer an account
// from a browser key, or modify aggregate delivery and billing counters.
export async function eraseAdAudience(tx:Tx,uid:string,visits:Doc[]) {
  const member=memberAudienceId(uid);
  const refs=new Map<string,FirebaseFirestore.DocumentReference>();
  for(const visit of visits) {
    const campaign=visit.get('campaignId');
    if(visit.get('uid')!==uid || !validMediaId(campaign))continue;
    const ad=ads().doc(campaign);
    const viewer=ad.collection('audience').doc(member);
    refs.set(viewer.path,viewer);
    for(const field of ['view','play']) {
      const time=visit.get(field);
      if(!Number.isSafeInteger(time)||time<0||!Number.isFinite(new Date(time).getTime()))continue;
      const day=daily(ad,time).collection('audience').doc(member);
      refs.set(day.path,day);
    }
  }
  if(!refs.size)return;
  for(const person of await tx.getAll(...refs.values())) {
    if(!person.exists)continue;
    const {listened,reached,...evidence}=person.data()!;
    if(listened===undefined && reached===undefined)continue;
    // Preserve the one-charge guard, including the case where a prior
    // guest visit was billed. The browser's own marker stays untouched.
    if(Object.keys(evidence).length)tx.update(person.ref,{listened:del(),reached:del()});
    else tx.delete(person.ref);
  }
}
const placement=(uid:string,host:string,id:string)=>db().collection('timelineAdPlacements').doc(mediaKey([uid,host,id]));
// Identifies the presentation, not a permission or a billable delivery. Every
// opening still checks the current audience, rights, host and publication.
function guestPresentation(ad:Doc,host:Doc,uid:string,replay:boolean){
  return mediaKey([ad.id,host.id,uid,String(ad.get('creativeRevision')??0),String(replay)]);
}
function recordDelivery(tx:Tx,ticket:FirebaseFirestore.DocumentReference,ad:Doc,host:Doc,uid:string,replay:boolean){
  const delivered=Date.now();
  // Only provisional guest events expire. The campaign's browser marker
  // and a billed ticket remain the evidence for the single-charge rule.
  tx.create(ticket,{campaignId:ad.id,host:host.id,uid,creativeRevision:ad.get('creativeRevision')??0,replay,delivered,
    ...(isGuest(uid)&&{expiresAt:admin.firestore.Timestamp.fromMillis(delivered+60*60_000)})});
  tx.update(ad.ref,{'metrics.delivered':inc(1)});
  tx.set(daily(ad.ref,delivered),{delivered:inc(1)},{merge:true});
}
async function deliver(uid:string,data:any){
  if(!validMediaId(data.host))throw deny();
  const hostRef=db().collection('avatars').doc(data.host);
  const pivot=mediaKey([key(data.visit),data.host]);
  const repeated = data.repeatId ? key(data.repeatId) : null;
  let q=ads().where('serving','==',true).orderBy(admin.firestore.FieldPath.documentId());
  const wrapped=data.wrapped===true;
  if(wrapped)q=q.endBefore(pivot);
  if(data.after||!wrapped)q=q.startAfter(data.after?key(data.after):pivot);
  const batch=repeated?null:await q.limit(10).get();
  const candidates=batch?.docs??[await ads().doc(repeated!).get()];
  for(const candidate of candidates){
    const now=Date.now();
    if(!candidate.exists||candidate.get('packageSize')!==impressions||candidate.get('owner')===uid||candidate.get('start')>now||
      candidate.get('target')&&candidate.get('target')!==hostRef.id)continue;
    const result=await db().runTransaction(async tx=>{
      const ticket=placement(uid,hostRef.id,candidate.id).collection('visits').doc(key(data.visit));
      const [ad,host,existing]=await tx.getAll(candidate.ref,hostRef,ticket);
      if(ad.get('state')!=='active'||(isGuest(uid)&&ad.get('followUp'))||!await eligible(tx,ad,host,uid,Date.now()))return null;
      const item=await validTrack(tx,ad,uid);
      if(!item||!await inAudience(tx,ad,uid))return null;
      const creativeRevision=ad.get('creativeRevision')??0;
      if(existing.exists&&(existing.get('creativeRevision')??0)!==creativeRevision)return null;
      // Guest prefetches are stateless, even if an ad never reaches the screen.
      if(!existing.exists&&!isGuest(uid))recordDelivery(tx,ticket,ad,host,uid,!!repeated);
      return {id:ad.id,artist:item.artist,name:item.name,...('circle' in item?{circle:item.circle,cover:item.cover}:{occurrence:item.occurrence}),visibleMs,
        ...(isGuest(uid)&&{presentation:guestPresentation(ad,host,uid,!!repeated),replay:!!repeated})};
    });
    if(result)return {ad:result};
  }
  return {next:!batch?null:batch.size===10?{after:batch.docs[9].id,wrapped}:!wrapped?{wrapped:true}:null};
}
const isGuest = (uid:string) => uid.startsWith('guest-visit:');
function clickTarget(ad:Doc,item:NonNullable<Awaited<ReturnType<typeof validTrack>>>){
  if('circle' in item)return {circle:item.circle};
  return {item:{mediaId:item.mediaId,documentId:item.documentId,avatarId:item.avatarId,mediaType:'audio',campaignId:ad.get('pageId'),timelineVersion:item.version,timelineGeneration:item.generation},
    occurrence:{...item.occurrence,timelineAdId:ad.id,timelineVersion:item.version,timelineGeneration:item.generation},page:ad.get('pageId'),slot:item.slot,version:item.version};
}
async function event(uid:string,data:any){
  if(!validMediaId(data.host))throw deny();
  const ref=ads().doc(key(data.id)),contact=placement(uid,data.host,ref.id);
  const ticket=contact.collection('visits').doc(key(data.visit));
  const guest = isGuest(uid);
  const browser = data.browser;
  const measured=typeof browser==='string' && /^[A-Za-z0-9_-]{32}$/.test(browser);
  if(guest&&!measured&&data.event!=='click')throw deny();
  // An unmeasured guest may open the current offer without a persistent
  // visit or click. Only opt-in starts the server-side visibility clock.
  if(guest&&(!measured||data.event==='measure')){
    return runMediaTransaction(db(),async tx=>{
      const [ad,host,seen]=await tx.getAll(ref,db().collection('avatars').doc(data.host),ticket);
      const replay=data.replay===true;
      if(ad.get('packageSize')!==impressions||ad.get('followUp')||!await eligible(tx,ad,host,uid,Date.now())||
        !(ad.get('state')==='active'||ad.get('state')==='exhausted'&&seen.get('view')))return {available:false};
      if(seen.exists&&(seen.get('creativeRevision')??0)!==(ad.get('creativeRevision')??0))return {available:false};
      if((!seen.exists||data.presentation!=null)&&data.presentation!==guestPresentation(ad,host,uid,replay))return {available:false};
      const item=await validTrack(tx,ad,uid,!measured);
      if(!item)return {available:false};
      if(!measured)return {available:true,...clickTarget(ad,item)};
      if(!seen.exists)recordDelivery(tx,ticket,ad,host,uid,replay);
      return {available:true};
    });
  }
  const viewer=ref.collection('audience').doc(guest?mediaKey(['browser', browser??uid]):memberAudienceId(uid));
  const browserRef = !guest && measured
    ? ref.collection('audience').doc(mediaKey(['browser', browser])) : null;
  return runMediaTransaction(db(),async tx=>{
    const now=Date.now(),type=data.event;
    const dayRef=daily(ref,now);
    const dayPerson=dayRef.collection('audience').doc(viewer.id);
    const [ad,seen,host,person,seenToday]=await tx.getAll(ref,ticket,db().collection('avatars').doc(data.host),viewer,dayPerson);
    if(!seen.exists||(seen.get('creativeRevision')??0)!==(ad.get('creativeRevision')??0)||
      ad.get('packageSize')!==impressions||!await eligible(tx,ad,host,uid,now)||
      !(ad.get('state')==='active'||ad.get('state')==='exhausted'&&seen.get('view')))return {available:false};
    const sameBrowser = browserRef ? await tx.get(browserRef) : null;
    const browserMember = sameBrowser?.get('member');
    const linkedGuest = sameBrowser?.get('billed') && (!browserMember || browserMember === viewer.id);
    if(!await inAudience(tx,ad,uid))return {available:false};
    const item=await validTrack(tx,ad,uid,type==='click');
    if(!item)return {available:false};
    const started=seen.get('play');
    if('circle' in item && type!=='view' && type!=='click')return {available:false};
    if(!['view','click','play','progress','complete'].includes(type)||
      type==='view' && now-seen.get('delivered')<visibleMs || type==='play'&&!seen.get('click')||
      ['progress','complete'].includes(type)&&!started)return {available:false};
    const delta:Record<string,any>={},mark:Record<string,any>={},audience:Record<string,boolean>={};
    if(!seen.get(type)&&type!=='progress'){
      if(type==='play'){
        if('circle' in item)return {available:false};
        const sample=admin.storage().bucket().file(offerPreviewPath(item.avatarId,'audio',item.documentId,'campaign-audio'));
        try{
          const [meta]=await sample.getMetadata(),ms=Number(meta.metadata?.sampleDurationMs);
          if(meta.metadata?.previewVersion!==item.sampleVersion||!positive(ms)||ms>20000)return {available:false};
          mark.sampleMs=ms;
        }catch(e){if(Number((e as {code?:number}).code)===404)return {available:false};throw e;}
      }
      mark[type]=now;
      if(type!=='view')delta['metrics.'+type]=inc(1);
      if(type==='view'&&!person.get('reached')){audience.reached=true;delta['metrics.reach']=inc(1);}
      if(type==='play'&&!person.get('listened')){audience.listened=true;delta['metrics.listeners']=inc(1);}
      if(type==='view'){
        if (!seen.get('replay') && !person.get('billed') && !linkedGuest) {
          const left=ad.get('remaining');
          if(!positive(left))return {available:false};
          delta.remaining=left-1;
          delta['metrics.view']=inc(1);
          delta['metrics.billed']=inc(1);
          mark.billed=true;
          if(guest)mark.expiresAt=del();
          if(left===1){delta.state='exhausted';delta.serving=del();delta.stoppedAt=now;}
        }
        if(!seen.get('replay'))audience.billed=true;
      }
    }
    if(type==='progress'||type==='complete'){
      const length=seen.get('sampleMs');
      if(!positive(length)||!Number.isSafeInteger(data.ms)||data.ms<0)return {available:false};
      const elapsed=Math.min(length,data.ms,now-started);
      const minimum=length-Math.min(250,length*0.05);
      if(type==='complete'&&elapsed<minimum)return data.ms>=minimum?{available:true,retryMs:Math.ceil(minimum-elapsed)}:{available:false};
      const increase=elapsed-(seen.get('listenedMs')??0);
      if(increase>0){mark.listenedMs=elapsed;delta['metrics.listenedMs']=inc(increase);}
    }
    if(type==='complete'&&mark.complete){
      const ref=consentRef(uid),preference=await tx.get(ref);
      if(!guest && preference.get('enabled')===true)tx.set(ref.collection('tracks').doc(item.version),{revision:preference.get('revision')});
    }
    if(audience.billed && browserRef && !browserMember)tx.set(browserRef,{billed:true,member:viewer.id},{merge:true});
    if(Object.keys(mark).length)tx.update(ticket,mark);
    if(Object.keys(delta).length){
      tx.update(ref,delta);
      const day:Record<string,any>={};
      for(const [k,v] of Object.entries(delta)){
        if(k.startsWith('metrics.')&&k!=='metrics.reach'&&k!=='metrics.listeners')day[k.slice(8)]=v;
        if(k==='spent')day.spent=v;
      }
      const dailyAudience:Record<string,boolean>={};
      if(mark.view&&!seenToday.get('reached')){day.reach=inc(1);dailyAudience.reached=true;}
      if(mark.play&&!seenToday.get('listened')){day.listeners=inc(1);dailyAudience.listened=true;}
      if(Object.keys(dailyAudience).length)tx.set(dayPerson,dailyAudience,{merge:true});
      if(Object.keys(day).length)tx.set(dayRef,day,{merge:true});
    }
    if(Object.keys(audience).length)tx.set(viewer,audience,{merge:true});
    return {available:true,...(type==='click'&&clickTarget(ad,item))};
  });
}
async function report(uid:string,data:any){
  const ad=await ads().doc(key(data.id)).get();
  if(ad.get('owner')!==uid)throw deny();
  // Redemption counts describe this track within the booked dates. Never infer an ad conversion.
  const ledger=db().collection('users').doc(uid).collection('ghostRedemptions');
  const ts=admin.firestore.Timestamp;
  const date=(value:unknown,fallback:number)=>{
    if(value==null)return new Date(fallback).toISOString().slice(0,10);
    if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||
      new Date(value).toISOString().slice(0,10)!==value)throw problem('Ungültiger Berichtstag.');
    return value;
  };
  const end = ad.get('end') ?? ad.get('stoppedAt') ?? Date.now()+1;
  const first=date(data.from,ad.get('start')),last=date(data.to,end-1);
  if(last<first)throw problem('Berichtszeitraum prüfen.');
  const dayKey=admin.firestore.FieldPath.documentId();
  let days=ad.ref.collection('days').where(dayKey,'>=',first).where(dayKey,'<=',last).orderBy(dayKey);
  if(data.before)days=days.startAfter(key(data.before));
  const from=Math.max(Date.parse(first),ad.get('start'),ad.get('approvedAt')?.toMillis()??Infinity);
  const until=Math.min(Date.parse(last)+86400000,end,ad.get('stoppedAt')??Date.now());
  const countDuring=async(version:string,start:number,stop:number)=>{
    const lower=Math.max(from,start),upper=Math.min(until,stop);
    if(lower>=upper)return 0;
    return (await ledger.where('trackVersion','==',version).where('at','>=',ts.fromMillis(lower))
      .where('at','<',ts.fromMillis(upper)).count().get()).data().count;
  };
  async function countEarlierTracks(){
    if(!ad.get('creativeRevision')||from>=until||from>=ad.get('creativeFrom'))return 0;
    const history=ad.ref.collection('creativeHistory').orderBy('until').where('until','>',from);
    let query=history.limit(50),count=0;
    for(;;){
      const entries=await query.get();
      const periods=entries.docs.filter(doc=>doc.get('from')<until);
      const counts=await Promise.all(periods.map(doc=>countDuring(doc.get('trackVersion'),doc.get('from'),doc.get('until'))));
      count+=counts.reduce((sum,n)=>sum+n,0);
      if(entries.size<50||periods.length<entries.size)return count;
      query=history.startAfter(entries.docs[entries.size-1]).limit(50);
    }
  }
  const [currentCount,earlierCount,rows]=await Promise.all([countDuring(ad.get('item.version'),ad.get('creativeFrom')??from,until),
    countEarlierTracks(),days.limit(32).get()]);
  const count=currentCount+earlierCount;
  return {ghostCount:count,ghostRevenueCents:zeroGhostAmounts.grossCents,ghostSellerCents:zeroGhostAmounts.sellerNetCents,ghostCommissionCents:zeroGhostAmounts.platformFeeCents,
    attributedRevenueCents:null,attributedSales:null,days:rows.docs.slice(0,31).map(d=>({date:d.id,...d.data()})),
    next:rows.size>31?rows.docs[30].id:null};
}
export const timelineAdAction=onCall({region:'us-central1'},async req=>{
  const data=req.data;
  if(data?.action==='offer')return db().runTransaction(async tx=>{
    const ad=await tx.get(ads().doc(key(data.id)));
    if(!ad.exists || !ad.get('approvedAt') || ad.get('kind')==='circle')throw deny();
    if(await accountDeletionPending(tx,ad.get('owner'))){
      if((await tx.get(db().collection('accountErasures').doc(ad.get('owner')))).exists)throw deny();
      // The cart removes definitively unavailable offers. Keep the selection
      // retryable when a temporary reservation might still be released.
      throw new HttpsError('unavailable','Angebot vorübergehend nicht verfügbar.');
    }
    const item=await verify(tx,ad);
    return {...item.occurrence,timelineAdId:ad.id,timelineVersion:item.version,timelineGeneration:item.generation};
  },{readOnly:true});
  let uid=req.auth?.token.firebase?.sign_in_provider==='anonymous'?undefined:req.auth?.uid;
  if(!uid && (data?.action==='deliver'||data?.action==='event'))uid='guest-visit:'+key(data.visit);
  if(!uid)throw new HttpsError('unauthenticated','Anmeldung erforderlich.');
  switch(data?.action){
    case 'list':return list(uid,data);
    case 'report':return report(uid,data);
    case 'preference':case 'setPreference':return preference(uid,data);
    case 'save':case 'fund':case 'pause':case 'resume':case 'reactivate':case 'stop':return manage(uid,data,confirmedOrderAddress(req.auth?.token));
    case 'deliver':return deliver(uid,data);
    case 'event':return event(uid,data);
    default:throw new HttpsError('invalid-argument','Unbekannte Aktion.');
  }
});
export const closeTimelineAds=onSchedule({region:'us-central1',schedule:'every 15 minutes',timeZone:'UTC'},async()=>{
  // Leave ownership conflicts due for a later run. A page of held refunds
  // must not prevent the next owner from receiving their settlement.
  const query=ads().where('closeAt','<=',Date.now()).orderBy('closeAt').limit(40);
  let page=query;
  for(;;){
    const due=await page.get();
    if(due.empty)return;
    await Promise.all(due.docs.map(row=>runMediaTransaction(db(),async tx=>{
      const ad=await tx.get(row.ref);
      if(typeof ad.get('closeAt')!=='number'||ad.get('closeAt')>Date.now())return;
      if(ad.get('packageSize')===impressions){tx.update(ad.ref,{closeAt:del()});return;}
      await close(tx,ad,ad.get('state')==='exhausted'?'exhausted':'ended',true);
    })));
    if(due.size<40)return;
    page=query.startAfter(due.docs[due.size-1]);
  }
});

