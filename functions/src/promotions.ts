import {needsMusicTariff,publicMusicOffer} from './mediaMusicLicense';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {accountDeletionPending} from './stripeAccountOwner';
import * as admin from 'firebase-admin';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {appointAdmin,campaignRole,catalogPage,clean,requirePrincipal} from './campaignCatalog';
import {chatAdReport, reconcileChatAdReport} from './chatAds';
import {translateLanding} from './campaignTranslation';
import {creatorPages,creatorMedia,creatorDraft,saveCreatorDraft,publishCreator,withdrawCreator,creatorPreviewTranslation,landingThumbnail} from './creatorLandingPages';
import {setPrices,prices} from './campaignPrices';
import {campaigns,campaignRef,createOffer,inviteMore,currentItems,design,isEditorialCampaign,isLandingLive,mayPreview,ownerInvitation,problem,stamp,summary,consent,campaignAccess} from './campaignOffers';
import {baseUrl,chatSponsor,promotionCheckout,sponsors,sponsorOffer,confirmPromotionReturn,sponsorDetails} from './campaignPayments';
import {currentMediaCurrency,mediaKey,validMediaId,readMediaOffer} from './mediaPricing';
import {adminMusicLicensing} from './mediaMusicLicense';
import {payoutTariff,setPayoutTariff} from './sellerWithdrawal';
import {timelinePackagePrice} from './timelineAds';
import {fanVideoSettings} from './fanVideos';
import {projectPublicAvatar,releasedAvatarName} from './publicAvatarDirectory';
import {publicSeller} from './sellerDisclosure';
import {sellerReadyForSales,separatePreviewUrl} from './mediaTimeline';
import {landingPhotoPreview} from './mediaOfferPreview';
import {isDirectChargeProfile} from './directChargeAccount';
import {normalizeWallet} from './centWallet';
import {grantCreditGift,walletOperations} from './creditGifts';
import {premiumGiftFields} from './premiumGift';
import {applyForCampaign,listApplications,withdrawApplication,participation} from './campaignApplications';
import {productQuestions,readableScope,approvedRecording} from './preparedContent';
import {artistPage,startCampaignArtistIndex} from './campaignArtistIndex';
import {myAvatars,avatarMedia,avatarSearch,availablePool,bookmark,savedMedia} from './campaignDiscovery';
import {candidatesOf,isRound,mySeat,seatsOf} from './campaignSeats';
import {activeProjectId} from './config';
import {getMediaStripe} from './mediaCheckout';
import {campaignTestCheckout} from './campaignTestCheckout';

// Stored diagnostics include historical messages and raw provider errors.
// Only send the corresponding catalogue keys to the dashboard.
function dashboardErrors(c:FirebaseFirestore.DocumentSnapshot){
  const issues=new Set<string>();
  const delivery=c.get('deliveryError');
  if(delivery){
    switch(delivery){
      case 'Die Anzeigenbuchung ist noch offen. hauau gleicht sie erneut ab.': issues.add('recheckAds');break;
      case 'Die Finanzierung der Kampagne wird geprüft.': issues.add('fundingReview');break;
      case 'Ohne bestätigte Anzeigenbuchung abgelaufen. Die Erstattung wird abgeglichen.': issues.add('refundReview');break;
      case 'Ein gebuchtes Angebot ist nicht mehr verfügbar. Anzeigen gestoppt. Abrechnung prüfen.':
        issues.add('adStopped');issues.add('reviewBilling');break;
      case 'Teilweise oder unbestätigte Schaltung. Plattformabrechnungen prüfen.': issues.add('reviewBilling');break;
      default: issues.add('attention');
    }
  }
  for(const channel of ['facebook','instagram','meta','tiktok']){
    if(c.get(channel+'Error'))issues.add('reviewBilling');
  }
  return [...issues];
}

// A revision only saves transfer after the normal account and page checks.
function formPage<T>(data:{formCopy?:unknown;knownRevision?:unknown},page:{items:T[];next:unknown},select:(row:T)=>object){
  if(data.formCopy!==true)return page;
  const items=page.items.map(select);
  const revision=createHash('sha256').update(JSON.stringify(items)).digest('hex');
  return {items:data.knownRevision===revision?null:items,revision,next:page.next};
}

// null denotes the legacy campaign-wide consent. A missing or mismatched
// receipt on a page with individual switches never grants that fallback.
function slotFaqIds(c:FirebaseFirestore.DocumentSnapshot,receipt:FirebaseFirestore.DocumentSnapshot,position:number):string[]|null{
  if(c.get('slotControls')!==true)return null;
  const ids=receipt.get('faqBySlot')?.[position-1]?.ids;
  return receipt.get('signature')===c.get('signature')&&Array.isArray(ids)?ids:[];
}

export const promotionAction=onCall({region:'us-central1',secrets:['HAUAU_STRIPE_ADMIN_TEST_KEY','AGENTADS_PUBLISHER_KEY']},async({auth,data,rawRequest})=>{
  const action=data?.action;
  if(action==='prices')return prices();
  if(action==='campaignAnswerAudio'){
    const ref=campaignRef(data.id);
    const expiresIn=5*60000;
    const source=await ref.firestore.runTransaction(async tx=>{
      const c=await tx.get(ref),offer=await readMediaOffer(tx,data.item);
      const position=c.get('slotControls')===true?data.item.position:undefined;
      if((c.get('slotControls')===true&&!Number.isInteger(position))||
        !await campaignAccess(tx,ref.id,offer,auth?.uid,position))throw problem('Diese Aufnahme ist nicht verfügbar.');
      const receipt=await tx.get(ref.collection('consents').doc(offer.sellerId));
      const preview=!isLandingLive(c)&&mayPreview(c,auth?.uid)&&auth?.uid===offer.sellerId;
      const approved=receipt.get('includeQuestions')===true&&receipt.get('acceptedAt');
      const ids=slotFaqIds(c,receipt,position);
      if(!preview&&(!approved||ids&&!ids.includes(data.answerId)))throw problem('Diese Aufnahme ist nicht freigegeben.');
      const questions=await productQuestions(tx,offer,preview?undefined:approved);
      const answer=questions.find(q=>q.id===data.answerId&&q.revision===data.revision&&q.audio);
      if(!answer)throw problem('Diese Aufnahme ist nicht verfügbar.');
      const clip=await approvedRecording(tx,offer.avatar,answer.id,answer.answer);
      return {path:clip.get('path') as string,expires:Math.min(c.get('end'),Date.now()+expiresIn)};
    },{readOnly:true});
    const file=admin.storage().bucket().file(source.path);
    const [meta]=await file.getMetadata();
    if(Number(meta.size)>0&&Number(meta.size)<=2*1024*1024){
      const [bytes]=await file.bucket.file(file.name,{generation:meta.generation}).download();
      return {url:'data:audio/mpeg;base64,'+bytes.toString('base64'),expires:source.expires};
    }
    const [url]=await file.getSignedUrl({action:'read',version:'v4',expires:source.expires,queryParams:{generation:String(meta.generation)}});
    return {url,expires:source.expires};
  }
  if(action==='landing'||action==='landingTranslation'){
    const ref=campaignRef(data.id);
    // Authorize and render the very same snapshot. The page can contain
    // several large backgrounds and must only be read once.
    const snapshot=await ref.firestore.runTransaction(async tx=>{
      const c=await tx.get(ref);
      const live=isLandingLive(c),invited=mayPreview(c,auth?.uid);
      if(!live&&!invited&&isEditorialCampaign(c)&&c.get('adMode')==='automatic'&&c.get('published')&&
        ['funded','submitted'].includes(c.get('status'))&&Date.now()<c.get('start')){
        return {upcoming:true as const,page:{title:c.get('page').title},start:c.get('start'),id:c.id};
      }
      if(c.get('pageKind')==='creator'&&c.get('status')==='creatorDeleted')throw new HttpsError('not-found','Landingpage gelöscht.',{reason:'creator_deleted'});
      if(!live&&!invited)throw new HttpsError('not-found','Diese Kampagne ist zurzeit nicht öffentlich.');
      const lineup=isRound(c)&&c.get('status')==='recruiting'?candidatesOf(c).filter(i=>i.ownerId===auth?.uid):c.get('items');
      const publicLicenses=new Map<string,Awaited<ReturnType<typeof publicMusicOffer>>>();
      const [offers,creatorReceipt]=await Promise.all([
        currentItems(tx,c,live||!invited,lineup,false,true,publicLicenses),
        live&&c.get('pageKind')==='creator'?tx.get(ref.collection('consents').doc(c.get('creator'))):null
      ]);
      const byFile=new Map<string,Awaited<ReturnType<typeof productQuestions>>>();
      const questions=new Map<number,Awaited<ReturnType<typeof productQuestions>>>();
      const consents=new Map<string,FirebaseFirestore.DocumentSnapshot>();
      if(creatorReceipt)consents.set(creatorReceipt.id,creatorReceipt);
      const covers=new Map<string,string|null>();
      for(const [i,offer] of offers.entries()){
        if(!currentMediaCurrency(offer.currency)||publicLicenses.get(offer.key)===null)continue;
        let receipt=consents.get(offer.sellerId);
        if(!receipt){receipt=await tx.get(c.ref.collection('consents').doc(offer.sellerId));consents.set(offer.sellerId,receipt);}
        const ownPreview=!live && invited && auth?.uid===offer.sellerId;
        const approved=receipt.get('includeQuestions')===true && receipt.get('acceptedAt');
        if(action==='landing'&&c.get('pageKind')==='creator'&&offer.mediaType==='audio'&&!lineup[i].poster&&!covers.has(offer.key))
          covers.set(offer.key,await landingThumbnail(tx,offer));
        const ids=slotFaqIds(c,receipt,i+1);
        if((!approved&&!ownPreview)||ids?.length===0){questions.set(i,[]);continue;}
        if(!byFile.has(offer.key))byFile.set(offer.key,await productQuestions(tx,offer,ownPreview?undefined:approved));
        const rows=byFile.get(offer.key)!;
        questions.set(i,ids?rows.filter(q=>ids.includes(q.id)):rows);
      }
      return {c,live,lineup,offers,questions,publicLicenses,covers};
    },{readOnly:true});
    if(snapshot.upcoming)return snapshot;
    const {c,live,lineup,offers,questions,publicLicenses,covers}=snapshot;
    if(action==='landingTranslation'){
      const page=c.get('page'),allowed=new Set<string>([page.look?.lead,page.look?.accentText,page.description,page.title].filter(Boolean));
      for(const rows of questions.values())for(const row of rows){allowed.add(row.question);allowed.add(row.answer);}
      lineup.forEach((row:any,i:number)=>{if(row.caption&&questions.has(i))allowed.add(row.caption);});
      return translateLanding(c.ref,data.language,data.texts,allowed);
    }
    const sellers=[...new Set(offers.filter(o=>currentMediaCurrency(o.currency)).map(o=>o.sellerId))];
    // The storefront requests up to four public previews. Checkout and
    // translations don't need them. Multiple positions can share one file.
    const pictures=new Map<string,ReturnType<typeof landingPhotoPreview>>();
    if(live&&c.get('pageKind')==='creator'&&data.knownPhotos){
      const versions=data.knownPhotos.revision===c.get('publishedRevision')?data.knownPhotos.versions:null;
      offers.forEach((offer,i)=>{
        if(offer.mediaType!=='image'||!currentMediaCurrency(offer.currency)||!publicLicenses.get(offer.key))return;
        const key=lineup[i].version;
        if(!pictures.has(key))pictures.set(key,landingPhotoPreview(offer,c.id,versions?.[key]));
      });
    }
    const [profiles,results]=await Promise.all([
      sellers.length?c.ref.firestore.getAll(...sellers.map(uid=>c.ref.firestore.collection('users').doc(uid))):[],
      Promise.allSettled(pictures.values())
    ]);
    const sellersById=new Map(profiles.map(doc=>[doc.id,doc.data()]));
    // A failed file keeps the existing individual authorization/retry path.
    const photos:Record<string,Awaited<ReturnType<typeof landingPhotoPreview>>>={};
    [...pictures.keys()].forEach((key,i)=>{
      const result=results[i];
      if(result.status==='fulfilled')photos[key]=result.value;
    });
    const items=lineup.map((stored:any,i:number)=>{
      const rights=publicLicenses.get(offers[i].key);
      if(!currentMediaCurrency(offers[i].currency)||rights===null)return null;
      const licensed=rights?.licensedDownload??needsMusicTariff(offers[i].musicRights?.kind);
      const {version,ownerId,picture,tags,poster,...item}=stored;
      const profile=sellersById.get(offers[i].sellerId),sellerDisclosure=publicSeller(profile?.sellerDisclosure);
      const avatar=offers[i].avatar;
      const publicName=projectPublicAvatar(avatar.id,avatar.data());
      const thumb=covers.get(offers[i].key)||separatePreviewUrl(offers[i].thumbUrl,offers[i].mediaUrl);
      return {...item,explicitContent:offers[i].explicitContent===true,...(live&&{position:i+1,version}),questions:questions.get(i),...(poster?{thumbnail:poster}:thumb?.startsWith('https://')&&{thumbnail:thumb}),owner:releasedAvatarName(publicName),publicName:releasedAvatarName(publicName),cents:offers[i].cents,currency:offers[i].currency,creditPriceEurCents:licensed?null:offers[i].credits,
        sellerKey:mediaKey(['storefront',offers[i].sellerId]),...(licensed&&{licensedDownload:true}),...(rights?.musicTdmReserved&&{musicTdmReserved:true}),...(offers[i].bundleOnly&&{bundleOnly:true}),sellerReady:!offers[i].bundleOnly && (offers[i].cents===0 || (sellerReadyForSales(profile)&&!!sellerDisclosure&&offers[i].saleRights)),
        cardSellerReady:!offers[i].bundleOnly&&offers[i].saleRights&&sellerReadyForSales(profile)&&isDirectChargeProfile(profile)&&profile?.stripeConnectStatus==='active',...(offers[i].cents>0&&sellerDisclosure&&{sellerDisclosure})};
    });
    let preview=items.filter(Boolean);
    if(data.includeDraftSlots===true&&c.get('positioned')&&c.get('status')==='recruiting'){
      const seat=mySeat(c,auth!.uid)!,slots=Array(c.get('seatLimit')).fill(null);
      lineup.forEach((file: {positions?:number[]},i:number)=>{
        const positions=file.positions?.length?file.positions:seat.positions;
        for(const n of positions||[])slots[n-1]=items[i];
      });
      if(slots.some(Boolean))preview=slots;
    }
    return {page:c.get('page'),published:live,items:preview,id:c.id,...(pictures.size&&{photos}),seatLimit:c.get('pageKind')==='creator'?items.length:c.get('seatLimit')??4,
      ...(c.get('pageKind')==='creator'&&{pageKind:'creator',publishedRevision:c.get('publishedRevision'),creatorName:preview.find((row:any)=>row)?.publicName??''})};
  }
  if(!auth)throw new HttpsError('unauthenticated','Sign in.');
  const uid=auth.uid,db=admin.firestore();
  if(action==='sponsor'||action==='impression'){
    if(auth.token.firebase?.sign_in_provider==='anonymous'||!auth.token.email_verified||
        /bot\b|crawler|spider|headless/i.test(String(rawRequest.headers['user-agent']??'')))return {};
    return chatSponsor(uid,data);
  }
  if(action==='sponsorDetails')return sponsorDetails(uid,data.id);
  if(action==='sponsorCheckout')return promotionCheckout(uid,data.id,true);
  if(action==='confirmReturn')return confirmPromotionReturn(uid,data.sessionId,data.sponsor,data.creatorLandingId,data.offer);
  if(action==='hasInvitations'){
    const own=await db.collection('avatars').where('userId','==',uid).limit(1).get();
    return {available:!own.empty||!(await campaigns().where('owners','array-contains',uid).limit(1).get()).empty};
  }
  if(action==='creatorPages')return creatorPages(uid,data.after);
  if(action==='creatorMedia')return creatorMedia(uid,data);
  if(action==='creatorDraft')return creatorDraft(uid,data.id);
  if(action==='saveCreatorDraft')return saveCreatorDraft(uid,data);
  if(action==='publishCreator')return publishCreator(uid,data);
  if(action==='pauseCreator'||action==='deleteCreator')return withdrawCreator(uid,data,action==='deleteCreator');
  if(action==='creatorPreviewTranslation')return creatorPreviewTranslation(uid,data);
  if(action==='myAvatars')return formPage(data,await myAvatars(uid,data.after),({avatarId,owner})=>({avatarId,owner}));
  if(action==='myCampaignMedia')return formPage(data,await avatarMedia(data,uid),
    ({avatarId,mediaId,documentId,mediaType,name,version,history})=>({avatarId,mediaId,documentId,mediaType,name,version,
      history:history.map(({title,start,end})=>({title,start,end}))}));
  if(action==='applyForCampaign')return applyForCampaign(uid,data.genre,data.item);
  if(action==='myApplications')return formPage(data,await listApplications(uid,data.after),
    ({requestId,genre,state,at,campaignId,name,owner,version})=>({requestId,genre,state,at,campaignId,name,owner,version}));
  if(action==='withdrawApplication')return withdrawApplication(uid,data.id);
  if(action==='invitations'){
    const docs=data.id===undefined?(await campaigns().where('owners','array-contains',uid).get()).docs:[await campaignRef(data.id).get()];
    const paid=docs.filter(c=>isEditorialCampaign(c)&&c.get('paid')&&c.get('owners')?.includes(uid));
    const states=new Map<string,string>();
    for(let i=0;i<paid.length;i+=100){
      const batch=paid.slice(i,i+100);
      const orders=await db.getAll(...batch.map(c=>db.doc('promotionPayments/'+mediaKey(['owner',c.id,uid]))),
        {fieldMask:['uid','offerId','sponsor','state']});
      orders.forEach((order,j)=>{
        if(order.get('uid')===uid&&order.get('offerId')===batch[j].id&&order.get('sponsor')===false)
          states.set(batch[j].id,order.get('state'));
      });
    }
    const items=await Promise.all(docs.map(async c=>{
      const offer=ownerInvitation(c,uid);
      const paymentState=states.get(c.id);
      const payment=paymentState?{paymentState}:{};
      if(offer&&!isRound(c)&&!offer.confirmedByMe&&offer.status==='invited'){
        offer.acceptedByMe=(await c.ref.collection('consents').doc(uid).get()).exists;
      }
      if(offer&&data.cardCopy===true){
        const {page,items,...state}=offer;
        const copy=JSON.stringify({page:{title:page.title,description:page.description||''},
          items:items.map(({owner,name,positions}:any)=>({owner,name,...(positions&&{positions})}))});
        const revision=mediaKey([copy]);
        return {...state,...payment,copyRevision:revision,cardCopy:data.knownCopy?.[c.id]===revision?null:copy};
      }
      return offer&&{...offer,...payment};
    }));
    return {items:items.filter(Boolean)};
  }
  if(action==='consent'||action==='consentWithPlacements')return consent(uid,data.id,data.signature,'accept',data.nextRound===true,action==='consentWithPlacements',data.includeQuestions===true);
  if(action==='decline'||action==='poolOptIn')return consent(uid,data.id,data.signature,action==='decline'?'decline':'pool');
  if(action==='checkout')return promotionCheckout(uid,data.id,false);
  if(action==='productView'){
    const c=await campaignRef(data.id).get();
    if(!isLandingLive(c)||!Number.isInteger(data.index)||!c.get('items')[data.index])throw problem('Unavailable.');
    const item=c.get('items')[data.index],view=c.ref.collection('views').doc(mediaKey([uid,item.version]));
    await db.runTransaction(async tx=>{
      const old=await tx.get(view);
      if(!old.exists)tx.create(view,{uid,version:item.version,ownerId:item.ownerId,at:stamp()});
    });
    return {ok:true};
  }
  if(action==='report'){
    const ref=campaignRef(data.id), c=await ref.get();
    if(!c.exists)throw problem('Campaign unavailable.');
    const adminView=await campaignRole(uid)!=='none';
    if(!adminView&&!c.get('owners').includes(uid))throw new HttpsError('permission-denied','Invitation required.');
    const owners:Record<string,{visits:number;sales:number}>={};
    await Promise.all((adminView?c.get('owners'):[uid]).map(async(ownerId:string)=>{
      const [visits,sales]=await Promise.all(['views','sales'].map(key=>ref.collection(key).where('ownerId','==',ownerId).count().get()));
      owners[ownerId]={visits:visits.data().count,sales:sales.data().count};
    }));
    return {owners};
  }
  const role=await campaignRole(uid);
  if(action==='role')return {role};
  if(role==='none')throw new HttpsError('permission-denied','Admin required.');
  switch(action){
    case 'chatAdReport': return chatAdReport(data.period);
    case 'reconcileChatAdReport': return reconcileChatAdReport(uid, data);
    case 'adminLandingDesign':
    case 'saveAdminLandingDesign':{
      const owner=db.collection('campaignDesignDrafts').doc(uid);
      const saving=action==='saveAdminLandingDesign';
      const page=saving?{...design({...data.page,title:data.page?.title||'Entwurf'}),title:clean(data.page?.title)}:undefined;
      if(saving&&(!page?.look||!Number.isSafeInteger(data.revision)||data.revision<0||
        typeof data.edit!=='string'||!/^[a-f0-9-]{36}$/i.test(data.edit)))throw problem('Ungültiger Gestaltungsentwurf.');
      return db.runTransaction(async tx=>{
        const id=data.id??(!saving&&(await tx.get(owner)).get('active'));
        if(!id&&!saving)return {draft:null};
        const campaign=campaignRef(id),ref=owner.collection('pages').doc(campaign.id);
        const [existing,live]=await tx.getAll(ref,campaign);
        if(live.exists){
          if(saving)throw problem('Die Kampagne wurde bereits angelegt.');
          return {draft:null,closed:true};
        }
        const revision=existing.get('revision')??0;
        if(!saving)return {draft:existing.exists?{id,revision,page:existing.get('page'),edit:existing.get('edit')}:null};
        if(existing.exists&&existing.get('edit')===data.edit)return {revision};
        if(revision!==data.revision)throw new HttpsError('aborted','Die Gestaltung wurde inzwischen geändert.',{revision});
        tx.set(ref,{page,revision:revision+1,edit:data.edit,updatedAt:stamp()});
        tx.set(owner,{active:id},{merge:true});
        return {revision:revision+1};
      });
    }
    case 'testCardCheckout':
      return campaignTestCheckout(getMediaStripe(true),uid,rawRequest.get('origin')||'',data,activeProjectId());
    case 'previewTranslation':return translateLanding(db.collection('campaignTranslationPreviews').doc(uid),data.language,data.texts);
    case 'previewMediaPrices':{
      if(!Array.isArray(data.items)||data.items.length>4)throw problem('Ungültige Auswahl.');
      return db.runTransaction(async tx=>Promise.all(data.items.map(async(input:unknown)=>{
        const offer=await readMediaOffer(tx,input);
        const permitted=await readableScope(tx,offer.avatar,uid,offer);
        return {explicitContent:permitted&&offer.explicitContent===true,questions:permitted?await productQuestions(tx,offer):[],publicName:releasedAvatarName(projectPublicAvatar(offer.avatarId,offer.avatar.data())),avatarId:offer.avatarId,documentId:offer.documentId,mediaType:offer.mediaType,cents:offer.cents,currency:offer.currency,creditPriceEurCents:offer.credits,bundleOnly:offer.bundleOnly===true};
      })),{readOnly:true});
    }
    case 'musicLicensing':
      if(role!=='principal')throw new HttpsError('permission-denied','Hauptadmin erforderlich.');
      return adminMusicLicensing(uid,data);
    case 'timelinePackagePrice':
    case 'fanVideoSettings':
    case 'setFanVideoSettings':
    case 'setTimelinePackagePrice':
      if (role !== 'principal') throw new HttpsError('permission-denied','Hauptadmin erforderlich.');
      if(data.action==='fanVideoSettings'||data.action==='setFanVideoSettings')return fanVideoSettings(data,uid);
      return timelinePackagePrice(uid, data);
    case 'payoutTariff':
    case 'setPayoutTariff':
      if(role!=='principal')throw new HttpsError('permission-denied','Hauptadmin erforderlich.');
      if(action==='setPayoutTariff')await setPayoutTariff(uid,data);
      return {tariff:(await payoutTariff())??null};
    case 'walletStatus': {
      if (role!=='principal') throw new HttpsError('permission-denied','Hauptadmin erforderlich.');
      const email=typeof data.email==='string' ? data.email.trim().toLowerCase() : '';
      if (!email || email.length>254) throw problem('Ungültige E-Mail-Adresse.');
      const account=await admin.auth().getUserByEmail(email).catch(error=>{
        if(['auth/user-not-found','auth/invalid-email'].includes(error.code))throw new HttpsError('not-found','Profil fehlt.');
        throw error;
      });
      if(data.recipientOnly===true){
        await db.runTransaction(tx=>requirePrincipal(tx,uid),{readOnly:true});
        return {recipientKey:mediaKey([account.uid,email])};
      }
      const status=await normalizeWallet(db.collection('users').doc(account.uid),tx=>requirePrincipal(tx,uid));
      if (!status) throw new HttpsError('not-found','Profil fehlt.');
      return status;
    }
    case 'walletHistory':{
      if(role!=='principal')throw new HttpsError('permission-denied','Hauptadmin erforderlich.');
      const {from,until,operation}=data;
      if(operation!=null&&!walletOperations.includes(operation))throw new HttpsError('invalid-argument','Ungültige Buchungsaktion.');
      const pageSize=data.pageSize??50;
      if(![25,50,100].includes(pageSize))throw new HttpsError('invalid-argument','Ungültige Seitengröße.');
      for(const date of [from,until]){
        if(date!=null&&(!Number.isSafeInteger(date)||date< -62135596800000||date>253402300799999))
          throw new HttpsError('invalid-argument','Ungültiges Buchungsdatum.');
      }
      if(from!=null&&until!=null&&from>=until)throw new HttpsError('invalid-argument','Ungültiger Buchungszeitraum.');
      let q=db.collection('adminCreditGifts').orderBy('createdAt','desc').limit(pageSize+1);
      // Old credit gifts have a positive amount and no action field. An action
      // equality query would omit them. Debits also store positive amounts.
      if(operation==='gift')q=q.where('credits','>',0).orderBy('credits','desc');
      else if(operation!=null)q=q.where('action','==',operation);
      if(from!=null||operation==='gift')q=q.where('createdAt','>=',admin.firestore.Timestamp.fromMillis(from??-62135596800000));
      if(until!=null)q=q.where('createdAt','<',admin.firestore.Timestamp.fromMillis(until));
      if(data.after){
        if(!validMediaId(data.after))throw problem('Ungültige Buchungsnummer.');
        const cursor=await db.collection('adminCreditGifts').doc(data.after).get();
        if(!cursor.exists || cursor.get('retired')===true)throw problem('Unbekannte Buchungsnummer.');
        q=q.startAfter(cursor);
      }
      const rows:FirebaseFirestore.QueryDocumentSnapshot[]=[];
      while(rows.length<=pageSize){
        const batch=(await q.get()).docs;
        rows.push(...(operation==='gift'?batch.filter(d=>(d.get('action')??'gift')==='gift'):batch));
        if(batch.length<=pageSize||rows.length>pageSize)break;
        q=q.startAfter(batch[batch.length-1]);
      }
      return {pageSize,operation:operation??null,items:rows.slice(0,pageSize).map(d=>({id:d.id,email:d.get('email')??'',action:d.get('action')??'gift',
        at:d.get('createdAt').toMillis(),...(d.get('action')==='premium'
          ? {...premiumGiftFields(d.data()),start:d.get('start')??null,giftUntil:d.get('giftUntil')}
          : {credits:d.get('credits')})})),more:rows.length>pageSize};
    }
    case 'giftCredits':
      if(role!=='principal')throw new HttpsError('permission-denied','Hauptadmin erforderlich.');
      return grantCreditGift(db,admin.auth(),uid,{id:data.id,email:data.email,recipientKey:data.recipientKey,credits:data.credits,action:data.operation,reason:data.reason,...premiumGiftFields(data)});
    case 'appoint':return appointAdmin(uid,data.email);
    case 'search':return catalogPage(data);
    case 'applications':{const p=await listApplications(undefined,data.after);return {...p,items:await participation(p.items)};}
    case 'avatarSearch':return data.facets!==undefined?artistPage(data):avatarSearch(data);
    case 'startArtistIndex':return startCampaignArtistIndex();
    case 'avatarMedia':return avatarMedia(data);
    case 'bookmarks':return savedMedia(uid,data.after);
    case 'bookmark':return bookmark(uid,data.item,data.available!==false);
    case 'candidatePool':return availablePool(data.genre,data.after);
    case 'setPrices':return setPrices(uid,data.values,data.revision);
    case 'inviteMore':return inviteMore(uid,data);
    case 'createWithPlacements':
    case 'create':return createOffer(uid,data);
    case 'bookSponsor':return sponsorOffer(uid,data);
    case 'templates':return {publicOrigin:baseUrl(),items:(await db.collection('campaignTemplates').get()).docs.map(d=>({id:d.id,...d.data()}))};
    case 'saveTemplate':{
      if(!validMediaId(data.id))throw problem('Invalid template.');
      const page=design(data.page),ref=db.collection('campaignTemplates').doc(data.id);
      const master=data.id==='showcase-master-text-v1';
      if(master&&(!page.look?.lead||!page.look.accentText||!page.description))throw problem('Alle drei Mastertexte werden benötigt.');
      return db.runTransaction(async tx=>{
        if(await accountDeletionPending(tx,uid)||await campaignRole(uid,tx)==='none')
          throw new HttpsError('permission-denied','Admin required.');
        const doc=await tx.get(ref),revision=doc.get('revision')||0;
        const expected=data.revision??(!doc.exists&&!master?0:undefined);
        if(revision!==expected){
          if(!master&&revision===expected+1&&doc.get('by')===uid&&isDeepStrictEqual(doc.get('page'),page))
            return {ok:true,revision};
          throw new HttpsError('aborted','template-changed');
        }
        tx.set(ref,{page,revision:revision+1,by:uid,updatedAt:stamp()});
        return {ok:true,revision:revision+1};
      });
    }
    case 'placements': {
      const ref=campaignRef(data.id), c=await ref.get();
      if(!isEditorialCampaign(c))throw problem('Keine redaktionelle Kampagne gefunden.');
      const owners: string[]=c.get('owners');
      const receipts=await db.getAll(...owners.flatMap(uid=>[
        ref.collection('consents').doc(uid),db.collection('promotionPayments').doc(mediaKey(['owner',ref.id,uid]))
      ]));
      return {items:owners.map((uid,i)=>{
        const receipt=receipts[2*i], payment=receipts[2*i+1];
        const seat=isRound(c)?mySeat(c,uid):undefined;
        return {ownerId:uid,...(seat&&{state:seat.state,until:seat.until}),media:(isRound(c)?candidatesOf(c):c.get('items')).filter((item:any)=>item.ownerId===uid).map((item:any)=>({owner:item.owner,name:item.name,...(c.get('positioned')&&{positions:item.positions?.length?item.positions:seat?.positions||[]})})),
          acceptedAt:receipt.get('acceptedAt')?.toMillis()??null, payment:c.get('paid')?(payment.get('state')??'outstanding'):'free',
          paidAt:payment.get('paidAt')?.toMillis()??null};
      })};
    }
    case 'dashboard':{
      // The two collections can finish on different pages. Advance past the
      // last raw row even when every row on this page is a creator page.
      async function page(collection:FirebaseFirestore.CollectionReference,after:unknown){
        if(after===null)return {docs:[],next:null};
        let query=collection.orderBy('createdAt','desc');
        if(after!==undefined){
          if(!validMediaId(after))throw problem('Ungültige Seite.');
          const anchor=await collection.doc(after).get();
          if(!anchor.exists||!anchor.get('createdAt'))throw problem('Ungültige Seite.');
          query=query.startAfter(anchor);
        }
        const result=await query.limit(101).get();
        return {docs:result.docs.slice(0,100),next:result.size>100?result.docs[99].id:null};
      }
      const [groups,pilots]=await Promise.all([
        data.id!==undefined?{docs:[await campaignRef(data.id).get()],next:null}:page(campaigns(),data.after?.campaigns),
        page(sponsors(),data.id!==undefined?null:data.after?.sponsors)]);
      const retired=pilots.docs.filter(c=>c.get('status')==='unavailable'&&validMediaId(c.get('buyer'))&&!c.get('reviewRequired'));
      const payments=retired.length?await admin.firestore().getAll(...retired.map(c=>
        admin.firestore().doc('promotionPayments/'+mediaKey(['sponsor',c.id,c.get('buyer')]))),{fieldMask:['state']}):[];
      const paymentByOffer=new Map(retired.map((c,i)=>[c.id,payments[i].get('state')??'refundReview']));
      return {next:groups.next||pilots.next?{campaigns:groups.next,sponsors:pilots.next}:null,
        campaigns:groups.docs.filter(isEditorialCampaign).map(c=>({ ...summary(c),...(isRound(c)&&{adsBound:!!c.get('creativeVersions'),reserved:seatsOf(c).filter(s=>s.state==='reserved').reduce((n,s)=>n+(s.positions?.length||1),0),waiting:seatsOf(c).filter(s=>s.state==='waiting').length}),
        live:isLandingLive(c),adMode:c.get('adMode')??null,adBooking:c.get('adBooking')??null,metaState:c.get('metaState')??null,tiktokState:c.get('tiktokState')??null,
        facebookState:c.get('facebookState')??null,instagramState:c.get('instagramState')??null,
        errors:dashboardErrors(c)})),sponsors:pilots.docs.map(c=>({id:c.id,partner:c.get('partner'),status:c.get('status')==='active'&&c.get('chatPaused')?'paused':c.get('status'),count:c.get('count'),
          payment:c.get('reviewRequired')?'refundReview':paymentByOffer.get(c.id)??null}))};
    }

    default:throw new HttpsError('invalid-argument','Unknown action.');
  }
});
