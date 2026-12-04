import {privateChatDeadline} from './avatarPublication';
import * as admin from 'firebase-admin';
import Stripe from 'stripe';
import {HttpsError} from 'firebase-functions/v2/https';
import {getMediaStripe} from './mediaCheckout';
import {mediaKey,validMediaId} from './mediaPricing';
import {activeProjectId} from './config';
import {recoverShopCheckout} from './shopCheckoutRecovery';
import {matchesAdPage} from './creatorAdvertising';
import {campaignRef,problem,stamp,currentItems} from './campaignOffers';
import {clean} from './campaignCatalog';
import {prices} from './campaignPrices';
import {isRound,mySeat,seatsOf,candidatesOf,ownerQuote,writeSeats} from './campaignSeats';

export const sponsors=()=>admin.firestore().collection('chatSponsorships');
const orders=()=>admin.firestore().collection('promotionPayments');
export const baseUrl=()=>new URL(process.env.APP_URL||'https://'+activeProjectId()+'.web.app').origin;

export async function sponsorOffer(uid:string,d:any){
  if(!validMediaId(d.avatarId)||!clean(d.partner)||!validMediaId(d.id)) throw problem('Select chat and sponsor.');
  const ref=sponsors().doc(d.id),db=ref.firestore;
  return db.runTransaction(async tx=>{
    const avatar=await tx.get(db.collection('avatars').doc(d.avatarId));
    if(!(await privateChatDeadline(avatar,tx))) throw problem('Select a public chat.');
    const amount=(await prices(tx)).values.sponsor, old=await tx.get(ref);
    if(old.exists){
      if(old.get('createdBy')!==uid||old.get('partner')!==clean(d.partner)||old.get('avatarId')!==d.avatarId) throw problem('Offer changed.');
    }else tx.create(ref,{createdBy:uid,avatarId:d.avatarId,partner:clean(d.partner),amount,limit:100,count:0,status:'offered',createdAt:stamp()});
    return {id:ref.id};
  });
}

export async function promotionCheckout(uid:string,id:string,sponsor:boolean) {
  const c=sponsor?sponsors().doc(campaignRef(id).id):campaignRef(id);
  const ref=orders().doc(mediaKey([sponsor?'sponsor':'owner',id,uid]));
  const order=await ref.firestore.runTransaction(async tx=>{
    const offer=await tx.get(c), old=await tx.get(ref);
    if(!offer.exists) throw problem('Offer unavailable.');
    if(old.exists && old.get('uid')!==uid) throw problem('Booking already reserved.');
    if(offer.get('creatorLandingId')&&!matchesAdPage(offer,await tx.get(campaignRef(offer.get('creatorLandingId')))))
      throw problem('Die beworbene Landingpage hat sich geändert.');
    if(sponsor){
      if(offer.get('status')!=='offered') throw problem('Sponsorship unavailable.');
    }else{
      const accepted=await tx.get(c.collection('consents').doc(uid));
      if(!offer.get('paid')||!offer.get('owners').includes(uid)||!accepted.exists||accepted.get('signature')!==offer.get('signature'))
        throw problem('Bitte zuerst die Einladung bestätigen.');
      if(isRound(offer)){
        const seat=mySeat(offer,uid);
        if(offer.get('status')!=='recruiting'||seat?.state!=='reserved'||seat.until<=Date.now())
          throw problem('Kein reservierter Platz verfügbar.');
        await currentItems(tx,offer,true,candidatesOf(offer).filter(i=>i.ownerId===uid),true);
      }else{
        if(offer.get('deadline')<=Date.now()||offer.get('status')!=='invited')throw problem('Offer expired.');
        await currentItems(tx,offer);
      }
    }
    const quote=sponsor?{ownerBudget:0,ownerFee:offer.get('amount')}:ownerQuote(offer,uid);
    if(!old.exists) tx.create(ref,{uid,offerId:id,sponsor,started:Math.floor(Date.now()/1000),attempt:0,
      ...(!sponsor&&isRound(offer)&&{seatUntil:mySeat(offer,uid)!.until}),
      ...(offer.get('creatorLandingId')&&{creatorLandingId:offer.get('creatorLandingId')}),
      budget:quote.ownerBudget,fee:quote.ownerFee,
      state:'open',returnBase:baseUrl()});
    return ref;
  });
  const o=await order.get();
  if(o.get('state')!=='open') return {state:o.get('state')};
  const stripe=getMediaStripe(), key=ref.id+'_'+o.get('attempt');
  const line=(cents:number,name:string)=>({quantity:1,price_data:{currency:'eur',unit_amount:cents,tax_behavior:'exclusive' as const,product_data:{name}}});
  const items=sponsor?[line(o.get('fee'),'hauau · 100 Sponsoreneinblendungen')]:
    [line(o.get('budget'),'hauau · Werbebudget'),...(o.get('fee')?[line(o.get('fee'),'hauau · Kampagnengebühr')]:[])];
  const returnUrl=o.get('returnBase')+(o.get('creatorLandingId')?'/creator-landing.html?page='+encodeURIComponent(o.get('creatorLandingId')):
    '/promotion.html?'+(sponsor?'sponsor':'offer')+'='+encodeURIComponent(id));
  const session=await recoverShopCheckout(stripe,o,{mode:'payment',client_reference_id:uid,payment_method_types:['card'],
    ...(o.get('seatUntil')&&{expires_at:Math.min(o.get('started')+86400,Math.max(o.get('started')+1920,Math.floor(o.get('seatUntil')/1000)))}),
    line_items:items,automatic_tax:{enabled:true},billing_address_collection:'required',tax_id_collection:{enabled:true},
    adaptive_pricing:{enabled:false},success_url:returnUrl+'&session_id={CHECKOUT_SESSION_ID}',cancel_url:returnUrl,
    metadata:{type:'hauau_promotion',orderId:ref.id,attempt:String(o.get('attempt'))}},'promotion_'+key);
  if(!session || session.status==='expired'){
    await ref.firestore.runTransaction(async tx=>{
      const latest=await tx.get(ref);
      if(latest.get('attempt')===o.get('attempt') && latest.get('state')==='open')
        tx.update(ref,{attempt:o.get('attempt')+1,started:Math.floor(Date.now()/1000),sessionId:admin.firestore.FieldValue.delete()});
    });
    throw problem('Checkout expired. Retry.');
  }
  if(session.status==='complete') {await settlePromotion(session);return {state:'complete'};}
  await ref.firestore.runTransaction(async tx=>{
    const latest=await tx.get(ref);
    if(latest.get('state')==='open' && latest.get('attempt')===o.get('attempt')) tx.update(ref,{sessionId:session.id});
  });
  return {url:session.url};
}

export async function confirmPromotionReturn(uid:string,id:unknown){
  if(typeof id!=='string'||!/^cs_[A-Za-z0-9_]{1,240}$/.test(id))throw problem('Invalid checkout.');
  const session=await getMediaStripe().checkout.sessions.retrieve(id);
  if(session.client_reference_id!==uid||session.metadata?.type!=='hauau_promotion')throw problem('Payment unavailable.');
  await settlePromotion(session);
  return {state:session.payment_status};
}

export async function refundPayment(order:FirebaseFirestore.DocumentReference,intent:string) {
  const stored=await order.get();
  if(stored.get('state')==='refunded')return;
  const stripe=getMediaStripe();
  const known=stored.get('refundId');
  // Recover a successful refund even if the function stopped before saving its ID.
  let refund=known?await stripe.refunds.retrieve(known):
    (await stripe.refunds.list({payment_intent:intent,limit:100})).data.find(r=>r.metadata?.hauauOrder===order.path);
  if(!refund)refund=await stripe.refunds.create({payment_intent:intent,metadata:{hauauOrder:order.path}},
    {idempotencyKey:'promotion-refund-'+intent});
  const state=refund.status==='succeeded'?'refunded':refund.status==='failed'||refund.status==='canceled'?'refundReview':'refundPending';
  const result={state,refundId:refund.id,refundStatus:refund.status??'pending',...(state==='refunded' && {refundedAt:stamp()})};
  await order.firestore.runTransaction(async tx=>{
    const latest=await tx.get(order);
    if(latest.get('state')!=='refunded') tx.update(order,result);
  });
}
export async function settlePromotion(session:Stripe.Checkout.Session) {
  if(session.metadata?.type!=='hauau_promotion'||session.payment_status!=='paid') return;
  const order=orders().doc(session.metadata.orderId);
  const intent=typeof session.payment_intent==='string'?session.payment_intent:session.payment_intent?.id;
  if(!intent) throw problem('Payment missing.');
  const before=await order.get();
  let paidAt=Date.now();
  if(before.get('seatUntil')&&paidAt>=before.get('seatUntil')&&!before.get('intent')){
    const payment=await getMediaStripe().paymentIntents.retrieve(intent,{expand:['latest_charge']});
    const charge=payment.latest_charge;
    if(!charge||typeof charge==='string')throw problem('Zeitpunkt der Kartenzahlung wird geprüft.');
    paidAt=charge.created*1000;
  }
  const refund=await order.firestore.runTransaction(async tx=>{
    const o=await tx.get(order);
    if(!o.exists||o.get('uid')!==session.client_reference_id||session.mode!=='payment'||session.currency!=='eur'||
      session.amount_subtotal!==o.get('budget')+o.get('fee')||session.automatic_tax.status!=='complete') throw problem('Payment mismatch.');
    if(o.get('intent')===intent && o.get('state')!=='open') return o.get('state')==='refundPending';
    if(o.get('intent')&&o.get('intent')!==intent) {
      const duplicate=orders().doc(mediaKey(['duplicate',order.id,intent]));
      const saved=await tx.get(duplicate);
      if(saved.get('state')==='refunded') return false;
      if(!saved.exists) tx.create(duplicate,{state:'refundPending',originalOrder:order.id,offerId:o.get('offerId'),sponsor:o.get('sponsor'),sessionId:session.id,intent,paidAt:stamp()});
      return duplicate;
    }
    const sponsor=o.get('sponsor'), offer=sponsor?sponsors().doc(o.get('offerId')):campaignRef(o.get('offerId'));
    const c=await tx.get(offer),uid=o.get('uid');
    const round=!sponsor&&c.exists&&isRound(c);
    const seat=round?mySeat(c,uid):undefined;
    const available=round?c.get('status')==='recruiting'&&seat?.state==='reserved'&&paidAt<seat.until:
      c.exists&&c.get('status')==='invited'&&Date.now()<c.get('deadline');
    const landing=c.get('creatorLandingId')?await tx.get(campaignRef(c.get('creatorLandingId'))):null;
    const sameLanding=!landing||matchesAdPage(c,landing);
    const accept=c.exists && sameLanding && (sponsor ? c.get('status')==='offered' :
      available&&c.get('owners').includes(uid) && (await tx.get(offer.collection('consents').doc(uid))).get('signature')===c.get('signature'));
    tx.update(order,{state:accept?'paid':'refundPending',sessionId:session.id,intent,paidAt:stamp(),gross:session.amount_total,livePayment:session.livemode===true});
    if(!accept) return true;
    if(landing)tx.update(landing.ref,{creatorAdUntil:c.get('end')});
    if(sponsor) tx.update(offer,{status:'active',buyer:uid});
    else if(round){
      const seats=seatsOf(c),paid=seats.find(s=>s.uid===uid)!;
      paid.state='paid';paid.until=0;writeSeats(tx,c,seats,Date.now());
    }else {
      const confirmed=[...new Set<string>([...c.get('confirmed'),uid])];
      tx.update(offer,{confirmed,...(confirmed.length===4&&{status:'funded',published:true})});
    }
    return false;
  });
  if(refund) await refundPayment(refund===true?order:refund,intent);
}
// Before reassigning a seat, reconcile Stripe even if its webhook or the write of the session ID was delayed.
export async function advanceCampaign(ref:FirebaseFirestore.DocumentReference,now=Date.now()){
  const before=await ref.get();
  if(!before.exists||before.get('status')!=='recruiting')return;
  const expired=seatsOf(before).filter(s=>s.state==='reserved'&&s.until<=now);
  const releasable=new Set<string>();
  for(const seat of expired){
    const order=await orders().doc(mediaKey(['owner',ref.id,seat.uid])).get();
    if(order.exists&&order.get('state')==='open'){
      const stripe=getMediaStripe(),sessions=stripe.checkout.sessions;
      let session:Stripe.Checkout.Session|undefined;
      if(order.get('sessionId'))session=await sessions.retrieve(order.get('sessionId'));
      else {
        for await(const candidate of sessions.list({created:{gte:order.get('started')-5,lte:Math.ceil(now/1000)},limit:100})){
          if(candidate.metadata?.orderId===order.id&&candidate.metadata?.attempt===String(order.get('attempt'))){session=candidate;break;}
        }
      }
      if(session?.status==='open'){
        try{session=await sessions.expire(session.id);}catch{session=await sessions.retrieve(session.id);}
      }
      if(session?.payment_status==='paid')await settlePromotion(session);
      else if(session&&session.status!=='expired')continue;
    }
    releasable.add(seat.uid);
  }
  await ref.firestore.runTransaction(async tx=>{
    const c=await tx.get(ref);
    if(c.get('status')!=='recruiting')return;
    const seats=seatsOf(c);
    for(const s of seats)if(s.state==='reserved'&&s.until<=now&&releasable.has(s.uid)){s.state='expired';s.until=0;}
    writeSeats(tx,c,seats,now,true);
  });
}

export async function expireOffer(ref:FirebaseFirestore.DocumentReference) {
  const expired=await ref.firestore.runTransaction(async tx=>{
    const c=await tx.get(ref);
    if(c.get('status')==='expired') return true;
    if(c.get('status')!=='invited'||Date.now()<c.get('deadline')) return false;
    tx.update(ref,{status:'expired',published:false});return true;
  });
  if(!expired)return;
  const paid=await orders().where('offerId','==',ref.id).get();
  for(const doc of paid.docs) if(!doc.get('sponsor')&&['paid','refundPending'].includes(doc.get('state'))) await refundPayment(doc.ref,doc.get('intent'));
  await ref.update({status:'closed'});
}
export async function reconcilePromotionRefunds(){
  const pending=await orders().where('state','==','refundPending').orderBy(admin.firestore.FieldPath.documentId()).get();
  for(const payment of pending.docs){
    try{await refundPayment(payment.ref,payment.get('intent'));}
    catch(e){await payment.ref.update({refundError:e instanceof Error?e.name:'StripeError',checkedAt:stamp()});}
  }
}

export async function chatSponsor(uid:string,d:any){
  if(!validMediaId(d.avatarId)) throw new HttpsError('invalid-argument','Invalid chat.');
  const db=admin.firestore(), avatar=db.collection('avatars').doc(d.avatarId);
  return db.runTransaction(async tx=>{
    const a=await tx.get(avatar);
    if(a.get('userId')===uid||!(await privateChatDeadline(a,tx))) return {};
    const mark=d.action==='impression';
    const visit=db.collection('chatSponsorVisits').doc(mediaKey([uid,d.avatarId]));
    const previous=await tx.get(visit), now=Date.now();
    if(mark){
      if(!previous.exists||previous.get('counted')||previous.get('sponsorId')!==d.id||previous.get('nonce')!==d.nonce||
        now-previous.get('started')<1000 || now-previous.get('started')>30*60000) return {};
      const offer=await tx.get(sponsors().doc(previous.get('sponsorId')));
      if(!offer.exists||offer.get('status')!=='active'||offer.get('buyer')===uid||offer.get('count')>=offer.get('limit')) return {};
      const count=offer.get('count')+1;
      tx.update(offer.ref,{count,...(count===offer.get('limit')&&{status:'complete'})});
      tx.update(visit,{counted:true});return {};
    }
    if(previous.exists&&now-previous.get('started')<30*60000){
      if(previous.get('counted')) return {};
      const s=await tx.get(sponsors().doc(previous.get('sponsorId')));
      return s.get('status')==='active'?{id:s.id,partner:s.get('partner'),nonce:previous.get('nonce')}:{};
    }
    const candidates=await tx.get(sponsors().where('avatarId','==',d.avatarId).where('status','==','active').limit(10));
    const s=candidates.docs.find(doc=>doc.get('buyer')!==uid);if(!s)return {};
    const nonce=visit.collection('nonces').doc().id;
    tx.set(visit,{started:now,counted:false,nonce,sponsorId:s.id});return {id:s.id,partner:s.get('partner'),nonce};
  });
}
