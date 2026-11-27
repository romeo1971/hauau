import * as admin from 'firebase-admin';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {appointAdmin,campaignRole,catalogPage} from './campaignCatalog';
import {setPrices,prices} from './campaignPrices';
import {campaigns,campaignRef,createOffer,inviteMore,currentItems,design,isLandingLive,mayPreview,problem,stamp,summary,consent} from './campaignOffers';
import {baseUrl,chatSponsor,promotionCheckout,sponsors,sponsorOffer,confirmPromotionReturn} from './campaignPayments';
import {mediaKey,validMediaId} from './mediaPricing';
import {payoutTariff,setPayoutTariff} from './sellerWithdrawal';
import {projectPublicAvatar} from './publicAvatarDirectory';
import {publicSeller} from './sellerDisclosure';
import {sellerReadyForSales,separatePreviewUrl} from './mediaTimeline';
import {normalizeWallet} from './centWallet';
import {grantCreditGift} from './creditGifts';
import {applyForCampaign,listApplications,withdrawApplication,participation} from './campaignApplications';
import {artistPage,startCampaignArtistIndex} from './campaignArtistIndex';
import {myAvatars,avatarMedia,avatarSearch,availablePool,bookmark,savedMedia} from './campaignDiscovery';
import {candidatesOf,isRound,mySeat,seatsOf} from './campaignSeats';

export const promotionAction=onCall({region:'us-central1'},async({auth,data,rawRequest})=>{
  const action=data?.action;
  if(action==='prices')return prices();
  if(action==='landing'){
    const c=await campaignRef(data.id).get();
    const live=isLandingLive(c), invited=mayPreview(c,auth?.uid);
    if(!live&&!invited && c.exists && c.get('adMode')==='automatic' && c.get('published') &&
      ['funded','submitted'].includes(c.get('status')) && Date.now()<c.get('start')){
      return {upcoming:true,page:c.get('page'),start:c.get('start'),id:c.id};
    }
    if(!live&&!invited) throw new HttpsError('not-found','Diese Kampagne ist zurzeit nicht öffentlich.');
    const lineup=isRound(c)&&c.get('status')==='recruiting'?candidatesOf(c).filter(i=>i.ownerId===auth?.uid):c.get('items');
    const offers=await c.ref.firestore.runTransaction(tx=>currentItems(tx,c,!invited,lineup),{readOnly:true});
    const profiles=await c.ref.firestore.getAll(...offers.map(o=>c.ref.firestore.collection('users').doc(o.sellerId)));
    const items=lineup.map((stored:any,i:number)=>{
      const {version,ownerId,picture,tags,...item}=stored;
      const profile=profiles[i].data(),sellerDisclosure=publicSeller(profile?.sellerDisclosure);
      const avatar=offers[i].avatar;
      const publicName=projectPublicAvatar(avatar.id,avatar.data());
      const thumb=separatePreviewUrl(offers[i].thumbUrl,offers[i].mediaUrl);
      return {...item,...(thumb?.startsWith('https://') && {thumbnail:thumb}),owner:sellerDisclosure?.name || publicName?.nickname || publicName?.firstName || 'Avatar',cents:offers[i].cents,currency:offers[i].currency,creditPriceEurCents:offers[i].credits,
        sellerReady:sellerReadyForSales(profile)&&!!sellerDisclosure,...(offers[i].cents>0&&sellerDisclosure&&{sellerDisclosure})};
    });
    return {page:c.get('page'),published:live,items,id:c.id,seatLimit:c.get('seatLimit')??4};
  }
  if(!auth)throw new HttpsError('unauthenticated','Sign in.');
  const uid=auth.uid,db=admin.firestore();
  if(action==='sponsor'||action==='impression'){
    if(auth.token.firebase?.sign_in_provider==='anonymous'||!auth.token.email_verified||
        /bot\b|crawler|spider|headless/i.test(String(rawRequest.headers['user-agent']??'')))return {};
    return chatSponsor(uid,data);
  }
  if(action==='sponsorDetails'){
    const c=await sponsors().doc(campaignRef(data.id).id).get();
    if(!c.exists)throw problem('Offer unavailable.');
    return {partner:c.get('partner'),net:c.get('amount'),status:c.get('status'),limit:c.get('limit'),count:c.get('count')};
  }
  if(action==='sponsorCheckout')return promotionCheckout(uid,data.id,true);
  if(action==='confirmReturn')return confirmPromotionReturn(uid,data.sessionId);
  if(action==='hasInvitations'){
    const own=await db.collection('avatars').where('userId','==',uid).limit(1).get();
    return {available:!own.empty||!(await campaigns().where('owners','array-contains',uid).limit(1).get()).empty};
  }
  if(action==='myAvatars')return myAvatars(uid,data.after);
  if(action==='myCampaignMedia')return avatarMedia(data,uid);
  if(action==='applyForCampaign')return applyForCampaign(uid,data.genre,data.item);
  if(action==='myApplications')return listApplications(uid,data.after);
  if(action==='withdrawApplication')return withdrawApplication(uid,data.id);
  if(action==='invitations'){
    const mine=await campaigns().where('owners','array-contains',uid).get();
    return {items:await Promise.all(mine.docs.map(async c=>{
      const confirmedByMe=c.get('confirmed').includes(uid);
      if(isRound(c)){
        const seat=mySeat(c,uid)!, item=candidatesOf(c).find(i=>i.ownerId===uid)!;
        return {...summary(c),items:[{name:item.name,owner:item.owner}],signature:c.get('signature'),confirmedByMe,
          seat:{state:seat.state,until:seat.until,nextRound:seat.nextRound},acceptedByMe:seat.sequence>0};
      }
      const acceptedByMe=confirmedByMe || (c.get('status')==='invited' && (await c.ref.collection('consents').doc(uid).get()).exists);
      return {...summary(c),signature:c.get('signature'),confirmedByMe,acceptedByMe};
    }))};
  }
  if(action==='consent')return consent(uid,data.id,data.signature,'accept',data.nextRound===true);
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
    case 'payoutTariff':
    case 'setPayoutTariff':
      if(role!=='principal')throw new HttpsError('permission-denied','Hauptadmin erforderlich.');
      if(action==='setPayoutTariff')await setPayoutTariff(uid,data);
      return {tariff:(await payoutTariff())??null};
    case 'walletStatus': {
      if (role!=='principal') throw new HttpsError('permission-denied','Hauptadmin erforderlich.');
      const email=typeof data.email==='string' ? data.email.trim().toLowerCase() : '';
      if (!email || email.length>254) throw problem('Ungültige E-Mail-Adresse.');
      const account=await admin.auth().getUserByEmail(email);
      const status=await normalizeWallet(db.collection('users').doc(account.uid));
      if (!status) throw new HttpsError('not-found','Profil fehlt.');
      return status;
    }
    case 'walletHistory':{
      if(role!=='principal')throw new HttpsError('permission-denied','Hauptadmin erforderlich.');
      let q=db.collection('adminCreditGifts').orderBy('createdAt','desc').limit(51);
      if(data.after){
        if(!validMediaId(data.after))throw problem('Ungültige Buchungsnummer.');
        const cursor=await db.collection('adminCreditGifts').doc(data.after).get();
        if(!cursor.exists)throw problem('Unbekannte Buchungsnummer.');
        q=q.startAfter(cursor);
      }
      const rows=(await q.get()).docs;
      return {items:rows.slice(0,50).map(d=>({id:d.id,email:d.get('email'),action:d.get('action')??'gift',reason:d.get('reason')??'',
        issuer:d.get('issuer'),credits:d.get('credits'),balanceAfter:d.get('balanceAfter'),at:d.get('createdAt').toMillis()})),more:rows.length>50};
    }
    case 'giftCredits':
      if(role!=='principal')throw new HttpsError('permission-denied','Hauptadmin erforderlich.');
      return grantCreditGift(db,admin.auth(),uid,{id:data.id,email:data.email,credits:data.credits,action:data.operation,reason:data.reason});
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
    case 'create':return createOffer(uid,data);
    case 'bookSponsor':return sponsorOffer(uid,data);
    case 'templates':return {publicOrigin:baseUrl(),items:(await db.collection('campaignTemplates').get()).docs.map(d=>({id:d.id,...d.data()}))};
    case 'saveTemplate':{
      if(!validMediaId(data.id))throw problem('Invalid template.');
      await db.collection('campaignTemplates').doc(data.id).set({page:design(data.page),by:uid,updatedAt:stamp()});
      return {ok:true};
    }
    case 'placements': {
      const ref=campaignRef(data.id), c=await ref.get();
      if(!c.exists)throw problem('Kampagne nicht gefunden.');
      const owners: string[]=c.get('owners');
      const receipts=await db.getAll(...owners.flatMap(uid=>[
        ref.collection('consents').doc(uid),db.collection('promotionPayments').doc(mediaKey(['owner',ref.id,uid]))
      ]));
      return {items:owners.map((uid,i)=>{
        const receipt=receipts[2*i], payment=receipts[2*i+1];
        const seat=isRound(c)?mySeat(c,uid):undefined;
        return {ownerId:uid,...(seat&&{state:seat.state,until:seat.until}),media:(isRound(c)?candidatesOf(c):c.get('items')).filter((item:any)=>item.ownerId===uid).map((item:any)=>({owner:item.owner,name:item.name})),
          acceptedAt:receipt.get('acceptedAt')?.toMillis()??null, payment:c.get('paid')?(payment.get('state')??'outstanding'):'free',
          paidAt:payment.get('paidAt')?.toMillis()??null};
      })};
    }
    case 'dashboard':{
      const [groups,pilots]=await Promise.all([campaigns().orderBy('createdAt','desc').limit(100).get(),sponsors().orderBy('createdAt','desc').limit(100).get()]);
      return {campaigns:groups.docs.map(c=>({ ...summary(c),...(isRound(c)&&{adsBound:!!c.get('creativeVersions'),reserved:seatsOf(c).filter(s=>s.state==='reserved').length,waiting:seatsOf(c).filter(s=>s.state==='waiting').length}),
        live:isLandingLive(c),adMode:c.get('adMode')??null,adBooking:c.get('adBooking')??null,metaState:c.get('metaState')??null,tiktokState:c.get('tiktokState')??null,
        errors:[c.get('deliveryError'),c.get('metaError'),c.get('tiktokError')].filter(Boolean)})),sponsors:pilots.docs.map(c=>({id:c.id,partner:c.get('partner'),status:c.get('status'),count:c.get('count')}))};
    }

    default:throw new HttpsError('invalid-argument','Unknown action.');
  }
});
