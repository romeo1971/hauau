import {privateChatDeadline} from './avatarPublication';
import {accountDeletionPending} from './stripeAccountOwner';
import {availableCircleChat,requireCircleChat} from './circles';
import * as admin from 'firebase-admin';
import Stripe from 'stripe';
import {HttpsError} from 'firebase-functions/v2/https';
import {getMediaStripe} from './mediaCheckout';
import {ownsStripeSession} from './stripeEnvironment';
import {mediaKey,validMediaId} from './mediaPricing';
import {activeProjectId} from './config';
import {recoverShopCheckout} from './shopCheckoutRecovery';
import {matchesAdPage} from './creatorAdvertising';
import {campaignRef,problem,stamp,currentItems,isEditorialCampaign} from './campaignOffers';
import {clean} from './campaignCatalog';
import {prices} from './campaignPrices';
import {bookingChannels} from './adProvisionTypes';
import {promotionCoverage} from './promotionCoverage';
import {isRound,mySeat,seatsOf,candidatesOf,ownerQuote,writeSeats,invitationRecipients} from './campaignSeats';

export const sponsors=()=>admin.firestore().collection('chatSponsorships');
const orders=()=>admin.firestore().collection('promotionPayments');
export const baseUrl=()=>new URL(process.env.APP_URL||'https://'+activeProjectId()+'.web.app').origin;

async function bookableChat(tx:FirebaseFirestore.Transaction,avatar:FirebaseFirestore.DocumentSnapshot){
  return !!await privateChatDeadline(avatar,tx)&&!await accountDeletionPending(tx,avatar.get('userId'))&&
    availableCircleChat(tx,avatar);
}

export async function sponsorOffer(uid:string,d:any){
  if(!validMediaId(d.avatarId)||!clean(d.partner)||!validMediaId(d.id)) throw problem('Select chat and sponsor.');
  const ref=sponsors().doc(d.id),db=ref.firestore;
  return db.runTransaction(async tx=>{
    const avatar=await tx.get(db.collection('avatars').doc(d.avatarId));
    if(!await bookableChat(tx,avatar)) throw problem('Select a public chat.');
    const amount=(await prices(tx)).values.sponsor, old=await tx.get(ref);
    if(old.exists){
      if(old.get('createdBy')!==uid||old.get('partner')!==clean(d.partner)||old.get('avatarId')!==d.avatarId) throw problem('Offer changed.');
    }else tx.create(ref,{createdBy:uid,avatarId:d.avatarId,partner:clean(d.partner),amount,limit:100,count:0,status:'offered',createdAt:stamp()});
    return {id:ref.id};
  });
}

async function availableChat(tx:FirebaseFirestore.Transaction,offer:FirebaseFirestore.DocumentSnapshot){
  const id=offer.get('avatarId');
  if(!validMediaId(id))return false;
  const avatar=await tx.get(offer.ref.firestore.collection('avatars').doc(id));
  return bookableChat(tx,avatar);
}

// A temporarily private chat can resume. A deleted one can never finish
// delivery. Never guess a pro-rata refund for impressions already delivered.
export async function retireChatSponsors(avatarId:string){
  const offers=await sponsors().where('avatarId','==',avatarId).get();
  const pending=offers.docs.filter(row=>['active','offered'].includes(row.get('status')));
  const results=await Promise.allSettled(pending.map(row=>retireSponsor(row,avatarId)));
  for(const result of results)if(result.status==='rejected')throw result.reason;
}

async function retireSponsor(row:FirebaseFirestore.DocumentSnapshot,avatarId:string){
  await row.ref.firestore.runTransaction(async tx=>{
      const [avatar,offer]=await tx.getAll(row.ref.firestore.collection('avatars').doc(avatarId),row.ref);
      if(offer.get('avatarId')!==avatarId)return;
      if(avatar.exists&&!avatar.get('deletionReceipt')){
        // A temporary interruption does not consume any impressions or
        // authorize a second charge. Surface it for operator review until a
        // valid chat reopens. Only a final deletion initiates settlement.
        if(offer.get('status')==='active'){
          const paused=!await bookableChat(tx,avatar);
          if(paused!==(offer.get('chatPaused')===true))
            tx.update(row.ref,{chatPaused:paused,chatCheckedAt:stamp()});
        }
        return;
      }
      if(offer.get('status')==='offered'){
        tx.update(row.ref,{status:'unavailable'});
        return;
      }
      if(offer.get('status')!=='active')return;
      const buyer=offer.get('buyer');
      if(!validMediaId(buyer)){
        tx.update(row.ref,{status:'unavailable',reviewRequired:true});
        return;
      }
      const order=await tx.get(orders().doc(mediaKey(['sponsor',row.id,buyer])));
      if(order.get('uid')!==buyer||order.get('offerId')!==row.id||order.get('sponsor')!==true||
         order.get('state')!=='paid'||!order.get('intent')){
        tx.update(row.ref,{status:'unavailable',reviewRequired:true});
        return;
      }
      const state=offer.get('count')===0?'refundPending':'refundReview';
      tx.update(row.ref,{status:'unavailable'});
      tx.update(order.ref,{state,reason:'chat_deleted'});
  });
}

// Check active contracts even if the deletion event was missed. One bounded
// page per scheduler pass, independent of visits to the affected chats.
export async function checkActiveSponsors(){
  const cursor=admin.firestore().doc('campaignMaintenance/activeSponsors');
  const after=(await cursor.get()).get('after'),limit=25;
  const active=sponsors().where('status','==','active').orderBy(admin.firestore.FieldPath.documentId());
  const page=await (after?active.startAfter(after):active).limit(limit).get();
  const results=await Promise.allSettled(page.docs.map(row=>{
    const id=row.get('avatarId');
    if(validMediaId(id))return retireSponsor(row,id);
    return row.ref.update({status:'unavailable',reviewRequired:true},{lastUpdateTime:row.updateTime});
  }));
  const next=page.size===limit?page.docs[limit-1].id:null;
  if((after??null)!==next)await cursor.set({after:next});
  for(const result of results)if(result.status==='rejected')throw result.reason;
}

async function matchesPromotion(session:Stripe.Checkout.Session,order:FirebaseFirestore.DocumentSnapshot,stripe:Stripe){
  if(session.metadata?.type!=='hauau_promotion'||session.metadata.orderId!==order.id||
      session.metadata.attempt!==String(order.get('attempt'))||session.client_reference_id!==order.get('uid')||
      (order.get('sessionId')&&session.id!==order.get('sessionId'))||
      (order.get('checkoutProject')&&session.metadata.checkoutProject!==order.get('checkoutProject')))return false;
  const base=order.get('returnBase');
  if(!session.success_url||!base||!session.success_url.startsWith(base+'/'))return false;
  requirePromotionOrigin(session,order);
  return ownsStripeSession(session,stripe);
}

function requirePromotionOrigin(session:Stripe.Checkout.Session,order:FirebaseFirestore.DocumentSnapshot){
  const base=order.get('returnBase');
  if(!base)return;
  if(session.success_url&&!session.success_url.startsWith(base+'/'))throw problem('Payment unavailable.');
  // An old custom domain can move between projects. An unbound legacy
  // session there must not be expired, charged or silently skipped.
  if(!order.get('sessionId')&&!session.metadata?.checkoutProject&&
      !/^https:\/\/hauau-(dev|prod)\.(web\.app|firebaseapp\.com)$/.test(base)&&
      !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(base))
    throw problem('Payment unavailable.');
}

export async function promotionCheckout(uid:string,id:string,sponsor:boolean) {
  const c=sponsor?sponsors().doc(campaignRef(id).id):campaignRef(id);
  const ref=orders().doc(mediaKey([sponsor?'sponsor':'owner',id,uid]));
  const order=await ref.firestore.runTransaction(async tx=>{
    const offer=await tx.get(c), old=await tx.get(ref);
    if(await accountDeletionPending(tx,uid))throw problem('Booking unavailable.');
    if(!offer.exists) throw problem('Offer unavailable.');
    if(!sponsor&&offer.get('fundingHolds')?.length)throw problem('Die Finanzierung dieser Kampagne wird geprüft.');
    if(old.exists && old.get('uid')!==uid) throw problem('Booking already reserved.');
    if(offer.get('creatorLandingId')&&!matchesAdPage(offer,await tx.get(campaignRef(offer.get('creatorLandingId')))))
      throw problem('Die beworbene Landingpage hat sich geändert.');
    if(sponsor){
      if(offer.get('status')!=='offered'||!await availableChat(tx,offer)) throw problem('Sponsorship unavailable.');
    }else{
      const accepted=await tx.get(c.collection('consents').doc(uid));
      if(!offer.get('paid')||!offer.get('owners').includes(uid)||!accepted.exists||accepted.get('signature')!==offer.get('signature'))
        throw problem('Bitte zuerst die Einladung bestätigen.');
      if(isRound(offer)){
        const seat=mySeat(offer,uid);
        if(offer.get('status')!=='recruiting'||seat?.state!=='reserved'||seat.until<=Date.now())
          throw problem('Kein reservierter Platz verfügbar.');
        await currentItems(tx,offer,true,candidatesOf(offer).filter(i=>i.ownerId===uid),true);
        if(seat.onDeadline){
          const recipients=await invitationRecipients(tx,c.firestore,offer.get('owners'));
          const now=Date.now();
          if(!recipients.has(uid)||seat.until<=now)throw problem('Kein reservierter Platz verfügbar.');
          writeSeats(tx,offer,seatsOf(offer,now),now,recipients);
        }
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
      state:'open',returnBase:baseUrl(),checkoutProject:activeProjectId()});
    return ref;
  });
  const o=await order.get();
  if(o.get('state')!=='open') return {state:o.get('state')};
  const stripe=getMediaStripe(), project=o.get('checkoutProject');
  if(project&&project!==activeProjectId())throw problem('Payment unavailable.');
  // A retry of an existing attempt must keep its original idempotency key.
  const key=(project?project+'_':'')+'promotion_'+ref.id+'_'+o.get('attempt');
  const line=(cents:number,name:string)=>({quantity:1,price_data:{currency:'eur',unit_amount:cents,tax_behavior:'exclusive' as const,product_data:{name}}});
  const items=sponsor?[line(o.get('fee'),'hauau · 100 Sponsoreneinblendungen')]:
    [line(o.get('budget'),'hauau · Werbebudget'),...(o.get('fee')?[line(o.get('fee'),'hauau · Kampagnengebühr')]:[])];
  const returnUrl=o.get('returnBase')+(o.get('creatorLandingId')?'/creator-landing.html?page='+encodeURIComponent(o.get('creatorLandingId')):
    '/promotion.html?'+(sponsor?'sponsor':'offer')+'='+encodeURIComponent(id));
  const session=await recoverShopCheckout(stripe,o,{mode:'payment',client_reference_id:uid,payment_method_types:['card'],
    ...(o.get('seatUntil')&&{expires_at:Math.min(o.get('started')+86400,Math.max(o.get('started')+1920,Math.floor(o.get('seatUntil')/1000)))}),
    line_items:items,automatic_tax:{enabled:true},billing_address_collection:'required',tax_id_collection:{enabled:true},
    adaptive_pricing:{enabled:false},success_url:returnUrl+'&session_id={CHECKOUT_SESSION_ID}',cancel_url:returnUrl,
    metadata:{type:'hauau_promotion',orderId:ref.id,attempt:String(o.get('attempt')),...(project&&{checkoutProject:project})}},key,true,
    candidate=>matchesPromotion(candidate,o,stripe));
  if(session&&!await matchesPromotion(session,o,stripe))throw problem('Payment unavailable.');
  if(!session || session.status==='expired'){
    await ref.firestore.runTransaction(async tx=>{
      const latest=await tx.get(ref);
      if(latest.get('attempt')===o.get('attempt') && latest.get('state')==='open')
        tx.update(ref,{attempt:o.get('attempt')+1,started:Math.floor(Date.now()/1000),sessionId:admin.firestore.FieldValue.delete(),
          ...(!project&&{checkoutProject:activeProjectId(),projectFromAttempt:o.get('attempt')+1})});
    });
    throw problem('Checkout expired. Retry.');
  }
  if(session.status==='complete'){
    return promotionResult(uid,id,session,sponsor,o.get('creatorLandingId')??undefined);
  }
  await ref.firestore.runTransaction(async tx=>{
    const latest=await tx.get(ref);
    if(await accountDeletionPending(tx,uid))throw problem('Booking unavailable.');
    if(sponsor){
      const current=await tx.get(c);
      if(current.get('status')!=='offered'||!await availableChat(tx,current))throw problem('Sponsorship unavailable.');
    }
    if(latest.get('state')==='open' && latest.get('attempt')===o.get('attempt')) tx.update(ref,{sessionId:session.id});
  });
  return {url:session.url};
}

// A Stripe payment can be successful even though another person won the
// sponsorship. Resolve this exact session, including a second charge by the
// same buyer, instead of treating the global campaign status as a receipt.
async function promotionResult(uid:string,id:string,session:Stripe.Checkout.Session,sponsor:boolean,creatorPage?:string){
  const ref=orders().doc(mediaKey([sponsor?'sponsor':'owner',id,uid]));
  if(session.client_reference_id!==uid||session.metadata?.type!=='hauau_promotion'||
     session.metadata.orderId!==ref.id)throw problem('Payment unavailable.');
  const original=await ref.get();
  if(original.get('uid')!==uid||original.get('sponsor')!==sponsor||original.get('offerId')!==id||
      (!sponsor&&(original.get('creatorLandingId')??undefined)!==creatorPage))throw problem('Payment unavailable.');
  const receipt=sponsor?{}:{offerId:id,sessionId:session.id};
  if(session.payment_status!=='paid')return {state:session.payment_status,...receipt};
  const intent=typeof session.payment_intent==='string'?session.payment_intent:session.payment_intent?.id;
  if(!intent)throw problem('Payment missing.');
  await settlePromotion(session,true);
  const order=await ref.get();
  if(order.get('uid')!==uid||order.get('sponsor')!==sponsor||order.get('offerId')!==id||
      (!sponsor&&(order.get('creatorLandingId')??undefined)!==creatorPage))throw problem('Payment unavailable.');
  const duplicate=order.get('intent')!==intent;
  const payment=duplicate?await orders().doc(mediaKey(['duplicate',ref.id,intent])).get():order;
  if(payment.get('sessionId')!==session.id||payment.get('intent')!==intent||
     (duplicate&&payment.get('originalOrder')!==ref.id))throw problem('Payment unavailable.');
  return {state:payment.get('state'),...receipt,...(duplicate&&!sponsor&&!creatorPage&&{duplicate:true})};
}

export async function sponsorDetails(uid:string,id:string){
  const ref=sponsors().doc(campaignRef(id).id);
  const payment=orders().doc(mediaKey(['sponsor',ref.id,uid]));
  return ref.firestore.runTransaction(async tx=>{
    const [offer,order]=await tx.getAll(ref,payment);
    if(!offer.exists)throw problem('Offer unavailable.');
    const state=order.get('uid')===uid&&order.get('offerId')===ref.id&&order.get('sponsor')===true?
      order.get('state'):null;
    const mine=state==='paid'&&offer.get('buyer')===uid;
    const visible=offer.get('status')==='complete'||await availableChat(tx,offer);
    const status=!visible?(mine&&offer.get('status')==='active'?'paused':'unavailable'):
      mine?offer.get('status'):offer.get('status')==='offered'?'offered':'unavailable';
    return {partner:offer.get('partner'),net:offer.get('amount'),limit:offer.get('limit'),
      status,paymentState:state,...(mine&&{count:offer.get('count')})};
  },{readOnly:true});
}

export async function confirmPromotionReturn(uid:string,id:unknown,sponsor?:string,creatorPage?:string,offer?:string){
  if(typeof id!=='string'||!/^cs_[A-Za-z0-9_]{1,240}$/.test(id))throw problem('Invalid checkout.');
  const stripe=getMediaStripe(),session=await stripe.checkout.sessions.retrieve(id);
  if(session.id!==id||session.client_reference_id!==uid||session.metadata?.type!=='hauau_promotion'||
     !/^[a-f0-9]{64}$/.test(session.metadata.orderId)||!await ownsStripeSession(session,stripe))throw problem('Payment unavailable.');
  if([sponsor,creatorPage,offer].filter(x=>x!==undefined).length>1)throw problem('Payment unavailable.');
  if(sponsor!==undefined)return promotionResult(uid,campaignRef(sponsor).id,session,true);
  if(offer!==undefined)return promotionResult(uid,campaignRef(offer).id,session,false);
  const order=await orders().doc(session.metadata.orderId).get();
  if(creatorPage!==undefined||order.get('creatorLandingId'))
    return promotionResult(uid,order.get('offerId'),session,false,campaignRef(creatorPage??order.get('creatorLandingId')).id);
  return promotionResult(uid,order.get('offerId'),session,order.get('sponsor')===true);
}

// Refunds can change after the campaign itself has closed. Wake only the
// original owner's live card. A duplicate has a separate session receipt.
async function notifyOwnerRefund(tx:FirebaseFirestore.Transaction,order:FirebaseFirestore.DocumentSnapshot){
  const uid=order.get('uid');
  if(!uid||order.get('sponsor')||order.get('originalOrder')||order.get('creatorLandingId'))return;
  const campaign=await tx.get(campaignRef(order.get('offerId')));
  const db=order.ref.firestore;
  if(isEditorialCampaign(campaign)&&campaign.get('owners')?.includes(uid)&&
      (await invitationRecipients(tx,db,[uid])).has(uid))
    tx.set(db.doc('users/'+uid+'/campaignInvitations/'+campaign.id),{paymentChange:stamp()},{merge:true});
}

// A change of coverage and the right to deliver must commit together. Once
// an external activation was possible, its pause requires provider confirmation.
async function updateFundedOffer(tx:FirebaseFirestore.Transaction,order:FirebaseFirestore.DocumentSnapshot,hold:boolean,full:boolean){
  const sponsor=order.get('sponsor'),uid=order.get('uid'),id=order.get('offerId');
  const ref=sponsor?sponsors().doc(id):campaignRef(id);
  const c=await tx.get(ref);
  if(!c.exists)return null;
  if(sponsor){
    if(c.get('buyer')!==uid)return null;
    if(c.get('status')==='complete')return ()=>tx.update(ref,{paymentCheckedAt:stamp()});
    if(hold&&c.get('status')==='active'){
      return ()=>tx.update(ref,{status:'unavailable',paymentHold:order.id});
    }
    if(!hold&&c.get('status')==='unavailable'&&c.get('paymentHold')===order.id){
      // Reinstatement must neither reset impressions nor reopen deleted chats.
      const avatar=await tx.get(ref.firestore.doc('avatars/'+c.get('avatarId')));
      if(!avatar.exists||avatar.get('deletionReceipt')||await accountDeletionPending(tx,uid))return null;
      const chatPaused=!await bookableChat(tx,avatar);
      return ()=>tx.update(ref,{status:'active',chatPaused,paymentHold:admin.firestore.FieldValue.delete()});
    }
    return null;
  }
  if(!c.get('paid')||!c.get('confirmed')?.includes(uid))return null;
  const holds=new Set<string>(c.get('fundingHolds')??[]);
  if(hold)holds.add(order.id);else holds.delete(order.id);
  const active=c.get('status')==='submitted'||bookingChannels(c).some(k=>c.get(k+'State'));
  if(full&&!active&&isRound(c)&&c.get('status')==='recruiting'&&!c.get('creatorLandingId')){
    // The lineup is not final yet. Return only this paid position to the
    // existing waitlist. Do not clear other owners' holds or reservations.
    const seats=seatsOf(c),seat=seats.find(s=>s.uid===uid);
    if(seat?.state==='paid'){
      const recipients=await invitationRecipients(tx,ref.firestore,c.get('owners'));
      seat.state='expired';seat.until=0;
      holds.delete(order.id);
      return ()=>{
        writeSeats(tx,c,seats,Date.now(),recipients,true);
        tx.update(ref,{fundingHolds:holds.size?[...holds]:admin.firestore.FieldValue.delete(),
          ...(!holds.size&&c.get('deliveryError')==='Die Finanzierung der Kampagne wird geprüft.'&&{deliveryError:admin.firestore.FieldValue.delete()})});
      };
    }
  }
  if(full&&!active&&c.get('creatorLandingId')&&c.get('status')==='funded'){
    const page=await tx.get(campaignRef(c.get('creatorLandingId')));
    return ()=>{
      tx.update(ref,{status:'expired',published:false,fundingHolds:[...holds]});
      if(page.get('creatorAdId')===id)tx.update(page.ref,{creatorAdUntil:Date.now()});
    };
  }
  const changes:FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>={
    fundingHolds:holds.size?[...holds]:admin.firestore.FieldValue.delete(),
  };
  if(hold){
    changes.deliveryError='Die Finanzierung der Kampagne wird geprüft.';
    if(active)changes.published=false;
  }else if(!holds.size&&!active&&c.get('deliveryError')==='Die Finanzierung der Kampagne wird geprüft.'){
    changes.deliveryError=admin.firestore.FieldValue.delete();
  }
  return ()=>tx.update(ref,changes);
}

export async function reconcilePromotionEvent(event:Stripe.Event,stripe:Stripe,session:Stripe.Checkout.Session,charge:string):Promise<void>{
  const md=session.metadata;
  if(event.account||md?.type!=='hauau_promotion'||!/^[a-f0-9]{64}$/.test(md.orderId)||
     session.livemode!==event.livemode||!await ownsStripeSession(session,stripe))return;
  const intent=typeof session.payment_intent==='string'?session.payment_intent:session.payment_intent?.id;
  if(!intent||session.mode!=='payment'||session.currency!=='eur'||!session.amount_total||session.payment_status!=='paid')
    throw problem('Payment unavailable.');
  const main=orders().doc(md.orderId),other=orders().doc(mediaKey(['duplicate',main.id,intent]));
  const [original,extra]=await main.firestore.getAll(main,other);
  if(!original.exists||original.get('uid')!==session.client_reference_id||
     original.get('budget')+original.get('fee')!==session.amount_subtotal||
     original.get('checkoutProject')&&original.get('checkoutProject')!==md.checkoutProject&&
       !(Number(md.attempt)<original.get('projectFromAttempt')))return;
  requirePromotionOrigin(session,original);
  const duplicate=extra.exists||!!original.get('intent')&&original.get('intent')!==intent||
    !original.get('intent')&&(!!original.get('sessionId')&&original.get('sessionId')!==session.id||
      original.get('attempt')!=null&&md.attempt!==String(original.get('attempt')));
  const receipt=duplicate?extra:original;
  if(receipt.exists&&(duplicate&&receipt.get('originalOrder')!==main.id||
      receipt.get('intent')&&receipt.get('intent')!==intent||
      receipt.get('sessionId')&&receipt.get('sessionId')!==session.id||
      receipt.get('gross')&&receipt.get('gross')!==session.amount_total||
      typeof receipt.get('livePayment')==='boolean'&&receipt.get('livePayment')!==event.livemode))
    throw problem('Payment mismatch.');
  const coverage=await promotionCoverage(stripe,event,charge,intent,session.amount_total,
    Object.keys(receipt.get('coverage.disputes')??{}).length>0);
  const retry=await main.firestore.runTransaction(async tx=>{
    const [order,second]=await tx.getAll(main,other);
    // Do not write a stale Stripe result over a later webhook, checkout or
    // local refund. A retry rereads the charge and both sets of movements.
    if(!order.updateTime?.isEqual(original.updateTime!)||second.exists!==extra.exists||
       extra.exists&&!second.updateTime?.isEqual(extra.updateTime!))throw Error('Promotion changed during reconciliation');
    const target=duplicate?second:order;
    const state=target.get('state')??'refundPending';
    const prior=target.get('beforePaymentHold')??state;
    const covered=coverage.reason==='covered',full=coverage.reason==='full_refund';
    if(state==='refunded')return false;
    // Keep an ordinary, internally requested refund on its existing retry
    // path. An external partial refund must never trigger a second refund.
    const internal=event.data.object.object==='refund'&&event.data.object.metadata?.hauauOrder===target.ref.path;
    if(state==='refundPending'&&internal&&coverage.reason==='refund_pending'&&target.exists)return false;
    let next=full?'refunded':covered?prior:'refundReview';
    let delivery:Awaited<ReturnType<typeof updateFundedOffer>>=null;
    if(!duplicate&&prior==='paid'&&(!covered||target.get('beforePaymentHold'))){
      delivery=await updateFundedOffer(tx,order,!covered,full);
      if(covered&&!delivery)next='refundReview';
      if(covered&&!order.get('sponsor')){
        const c=await tx.get(campaignRef(order.get('offerId')));
        if(['closed','expired'].includes(c.get('status')))next='refundPending';
      }
    }
    if(next!==state&&!duplicate)await notifyOwnerRefund(tx,order);
    delivery?.();
    const data={state:next,coverage,coverageCheckedAt:stamp(),sessionId:session.id,intent,gross:session.amount_total,
      livePayment:session.livemode,...(!target.get('paidAt')&&{paidAt:stamp()}),...(full&&{refundedAt:stamp()})};
    if(target.exists)tx.update(target.ref,{...data,beforePaymentHold:covered||full?admin.firestore.FieldValue.delete():prior});
    else tx.create(other,{...data,originalOrder:main.id,sponsor:order.get('sponsor'),offerId:order.get('offerId'),
      ...(!covered&&!full&&{beforePaymentHold:prior})});
    return covered&&next==='open';
  });
  if(retry)await settlePromotion(session);
}

export async function refundPayment(order:FirebaseFirestore.DocumentReference,intent:string) {
  const stored=await order.get();
  if(stored.get('state')!=='refundPending'||stored.get('intent')!==intent)return;
  const stripe=getMediaStripe();
  const known=stored.get('refundId');
  // Recover a successful refund even if the function stopped before saving its ID.
  let refund:Stripe.Refund|undefined=known?await stripe.refunds.retrieve(known):undefined;
  if(!refund){
    const page=await stripe.refunds.list({payment_intent:intent,limit:100});
    const relevant=page.data.filter(r=>(typeof r.payment_intent==='string'?r.payment_intent:r.payment_intent?.id)===intent);
    refund=relevant.find(r=>r.metadata?.hauauOrder===order.path);
    if(!refund&&(page.has_more||relevant.some(r=>r.status!=='failed'&&r.status!=='canceled'))){
      // An unrecognized refund predates its webhook. Reconcile rather than
      // automatically refunding the remaining balance.
      await order.firestore.runTransaction(async tx=>{
        const latest=await tx.get(order);
        if(latest.get('state')!=='refundPending'||latest.get('intent')!==intent)return;
        await notifyOwnerRefund(tx,latest);
        tx.update(order,{state:'refundReview',beforePaymentHold:'refundPending',reason:'external_refund'});
      });
      return;
    }
  }
  if(!refund){
    const current=await order.get();
    if(current.get('state')!=='refundPending'||current.get('intent')!==intent)return;
    // Pin the original total. A concurrent external partial refund must make
    // this request fail, not turn it into a refund of the remaining balance.
    const amount=current.get('gross')??(await stripe.paymentIntents.retrieve(intent)).amount_received;
    if(!Number.isSafeInteger(amount)||amount<=0)throw problem('Refund amount unavailable.');
    refund=await stripe.refunds.create({payment_intent:intent,amount,metadata:{hauauOrder:order.path}},
      {idempotencyKey:'promotion-refund-'+intent});
  }
  const refundedIntent=typeof refund.payment_intent==='string'?refund.payment_intent:refund.payment_intent?.id;
  if(refund.metadata?.hauauOrder!==order.path||refundedIntent!==intent||known&&refund.id!==known||
      stored.get('gross')&&refund.amount!==stored.get('gross'))throw problem('Refund mismatch.');
  const state=refund.status==='succeeded'?'refunded':refund.status==='failed'||refund.status==='canceled'?'refundReview':'refundPending';
  const result={state,refundId:refund.id,refundStatus:refund.status??'pending',...(state==='refunded' && {refundedAt:stamp()})};
  await order.firestore.runTransaction(async tx=>{
    const latest=await tx.get(order);
    if(latest.get('state')!=='refundPending'||latest.get('intent')!==intent)return;
    if(latest.get('state')!==state)await notifyOwnerRefund(tx,latest);
    tx.update(order,result);
  });
}
export async function settlePromotion(session:Stripe.Checkout.Session,checkingReturn=false) {
  if(session.metadata?.type!=='hauau_promotion'||session.payment_status!=='paid') return;
  const order=orders().doc(session.metadata.orderId);
  const intent=typeof session.payment_intent==='string'?session.payment_intent:session.payment_intent?.id;
  if(!intent) throw problem('Payment missing.');
  const before=await order.get();
  requirePromotionOrigin(session,before);
  if((session.metadata.checkoutProject&&session.metadata.checkoutProject!==activeProjectId())||
      (before.get('checkoutProject')&&session.metadata.checkoutProject!==before.get('checkoutProject')&&
        !(Number(session.metadata.attempt)<before.get('projectFromAttempt'))))
    throw problem('Payment unavailable.');
  let paidAt=before.get('intent')===intent?before.get('coverage.paidAt')??Date.now():Date.now();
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
    if(o.get('intent')!==intent) {
      const duplicate=orders().doc(mediaKey(['duplicate',order.id,intent]));
      const saved=await tx.get(duplicate);
      if(saved.exists)return saved.get('state')==='refundPending'?duplicate:false;
      if(o.get('intent')){
        tx.create(duplicate,{state:'refundPending',originalOrder:order.id,offerId:o.get('offerId'),sponsor:o.get('sponsor'),sessionId:session.id,intent,gross:session.amount_total,paidAt:stamp()});
        return duplicate;
      }
    }
    const sponsor=o.get('sponsor'), offer=sponsor?sponsors().doc(o.get('offerId')):campaignRef(o.get('offerId'));
    const c=await tx.get(offer),uid=o.get('uid');
    const round=!sponsor&&c.exists&&isRound(c);
    const seat=round?mySeat(c,uid):undefined;
    const available=round?c.get('status')==='recruiting'&&seat?.state==='reserved'&&paidAt<seat.until:
      c.exists&&c.get('status')==='invited'&&Date.now()<c.get('deadline');
    const landing=c.get('creatorLandingId')?await tx.get(campaignRef(c.get('creatorLandingId'))):null;
    const sameLanding=!landing||matchesAdPage(c,landing);
    // Both the pre-Auth deletion reservation and the durable erasure marker
    // must conflict with accepting a new charge. Already settled orders above
    // keep their original result when a webhook arrives again after deletion.
    const accept=c.exists && !c.get('fundingHolds')?.length && sameLanding && !await accountDeletionPending(tx,uid) && (sponsor ? c.get('status')==='offered'&&await availableChat(tx,c) :
      available&&c.get('owners').includes(uid) && (await tx.get(offer.collection('consents').doc(uid))).get('signature')===c.get('signature'));
    const recipients=accept&&round?await invitationRecipients(tx,c.ref.firestore,c.get('owners')):new Set<string>();
    if(!accept)await notifyOwnerRefund(tx,o);
    tx.update(order,{state:accept?'paid':'refundPending',sessionId:session.id,intent,paidAt:stamp(),gross:session.amount_total,livePayment:session.livemode===true});
    if(!accept) return true;
    if(landing)tx.update(landing.ref,{creatorAdUntil:c.get('end')});
    if(sponsor) tx.update(offer,{status:'active',buyer:uid});
    else if(round){
      const seats=seatsOf(c),paid=seats.find(s=>s.uid===uid)!;
      paid.state='paid';paid.until=0;writeSeats(tx,c,seats,Date.now(),recipients);
    }else {
      const confirmed=[...new Set<string>([...c.get('confirmed'),uid])];
      tx.update(offer,{confirmed,...(confirmed.length===4&&{status:'funded',published:true})});
    }
    return false;
  });
  if(refund){
    const target=refund===true?order:refund;
    try{await refundPayment(target,intent);}
    catch(error){
      // The buyer can see the committed pending state during an outage.
      // The webhook and scheduled reconciliation still retry the refund.
      if(!checkingReturn||(await target.get()).get('state')!=='refundPending')throw error;
    }
  }
}
// Before reassigning a seat, reconcile Stripe even if its webhook or the write of the session ID was delayed.
export async function advanceCampaign(ref:FirebaseFirestore.DocumentReference,now=Date.now()){
  const before=await ref.get();
  if(!before.exists||before.get('status')!=='recruiting')return;
  const expired=seatsOf(before,now).filter(s=>s.state==='reserved'&&s.until<=now);
  const releasable=new Map<string,number>();
  for(const seat of expired){
    const order=await orders().doc(mediaKey(['owner',ref.id,seat.uid])).get();
    if(order.exists&&order.get('state')==='open'){
      const stripe=getMediaStripe(),sessions=stripe.checkout.sessions;
      let session:Stripe.Checkout.Session|undefined;
      if(order.get('sessionId')){
        session=await sessions.retrieve(order.get('sessionId'));
        if(!await matchesPromotion(session,order,stripe))throw problem('Payment unavailable.');
      }
      else {
        for await(const candidate of sessions.list({created:{gte:order.get('started')-5,lte:Math.ceil(now/1000)},limit:100})){
          if(await matchesPromotion(candidate,order,stripe)){session=candidate;break;}
        }
      }
      if(session?.status==='open'){
        const id=session.id;
        try{session=await sessions.expire(id);}catch{session=await sessions.retrieve(id);}
        if(session.id!==id||!await matchesPromotion(session,order,stripe))throw problem('Payment unavailable.');
      }
      if(session?.payment_status==='paid')await settlePromotion(session);
      else if(session&&session.status!=='expired')continue;
    }
    releasable.set(seat.uid,seat.until);
  }
  await ref.firestore.runTransaction(async tx=>{
    const c=await tx.get(ref);
    if(c.get('status')!=='recruiting')return;
    const recipients=await invitationRecipients(tx,c.ref.firestore,c.get('owners'));
    // A provider lookup may take us beyond the last full payment day.
    const checkedAt=Math.max(now,Date.now()),seats=seatsOf(c,checkedAt);
    for(const s of seats)if(s.state==='reserved'&&releasable.get(s.uid)===s.until){s.state='expired';s.until=0;}
    writeSeats(tx,c,seats,checkedAt,recipients,true);
  });
}

export async function expireOffer(ref:FirebaseFirestore.DocumentReference,queueOnly=false) {
  const pending=await ref.firestore.runTransaction(async tx=>{
    const c=await tx.get(ref);
    if(c.get('status')!=='expired'&&(c.get('status')!=='invited'||Date.now()<c.get('deadline')))return null;
    // Queue every affected owner before contacting Stripe. A provider outage
    // on the first refund must not leave the other receipts marked paid.
    const ordersForOffer=await tx.get(orders().where('offerId','==',ref.id));
    const affected=ordersForOffer.docs.filter(d=>!d.get('sponsor')&&['paid','refundPending'].includes(d.get('state')));
    const paid=affected.filter(d=>d.get('state')==='paid');
    const owners=isEditorialCampaign(c)?paid.map(d=>d.get('uid')).filter(uid=>uid&&c.get('owners')?.includes(uid)):[];
    const recipients=await invitationRecipients(tx,ref.firestore,owners);
    if(queueOnly&&!affected.length)tx.update(ref,{status:'closed',published:false});
    else if(c.get('status')!=='expired')tx.update(ref,{status:'expired',published:false});
    for(const doc of paid)tx.update(doc.ref,{state:'refundPending'});
    for(const uid of recipients)
      tx.set(ref.firestore.doc('users/'+uid+'/campaignInvitations/'+ref.id),{paymentChange:stamp()},{merge:true});
    return affected;
  });
  if(!pending||queueOnly)return;
  for(const doc of pending)await refundPayment(doc.ref,doc.get('intent'));
  await ref.update({status:'closed'});
}
// Checkpoint before external work. A hard timeout leaves the affected rows in
// the source query and starts the next pass after them, wrapping once.
export async function rotateCampaignWork(name:string,source:FirebaseFirestore.Query,field:string|null,
  run:(row:FirebaseFirestore.QueryDocumentSnapshot)=>Promise<void>){
  const deadline=Date.now()+180000;
  const cursor=source.firestore.doc('maintenanceJobs/'+name);
  const prior=await cursor.get();
  const key=field?[prior.get('until'),prior.get('id')]:[prior.get('id')];
  const ordered=(field?source.orderBy(field):source).orderBy(admin.firestore.FieldPath.documentId());
  const ranges=prior.exists?[ordered.startAfter(...key),ordered.endAt(...key)]:[ordered];
  let failure:unknown,checkpoint=prior.exists;
  for(let range of ranges){
    for(;;){
      const page=await range.limit(2).get();
      if(page.empty)break;
      const last=page.docs[page.size-1];
      if(page.size===2||prior.exists){
        await cursor.set({...(field&&{until:last.get(field)}),id:last.id});
        checkpoint=true;
      }
      const results=await Promise.allSettled(page.docs.map(run));
      for(const result of results)if(result.status==='rejected')failure??=result.reason;
      if(Date.now()>=deadline){
        if(failure)throw failure;
        return;
      }
      if(page.size<2)break;
      range=range.startAfter(last);
    }
  }
  if(checkpoint)await cursor.delete();
  if(failure)throw failure;
}

export async function reconcilePromotionRefunds(){
  const pending=orders().where('state','==','refundPending').select('intent');
  await rotateCampaignWork('promotionRefunds',pending,null,async payment=>{
    try{await refundPayment(payment.ref,payment.get('intent'));}
    catch(e){
      await payment.ref.firestore.runTransaction(async tx=>{
        const latest=await tx.get(payment.ref);
        if(latest.get('state')==='refundPending'&&latest.get('intent')===payment.get('intent'))
          tx.update(payment.ref,{refundError:e instanceof Error?e.name:'StripeError',checkedAt:stamp()});
      });
    }
  });
}

export async function chatSponsor(uid:string,d:any){
  if(!validMediaId(d.avatarId)) throw new HttpsError('invalid-argument','Invalid chat.');
  const db=admin.firestore(), avatar=db.collection('avatars').doc(d.avatarId);
  return db.runTransaction(async tx=>{
    const a=await tx.get(avatar);
    if(a.get('userId')===uid)return {};
    // Both steps need a real chat, not just a public avatar with Premium.
    // Recheck the membership on acknowledgement after the visibility timer.
    const membership=await requireCircleChat(tx,a,uid).catch(error=>{
      if(error instanceof HttpsError&&['permission-denied','failed-precondition'].includes(error.code))return null;
      throw error;
    });
    if(!membership)return {};
    const circleId=membership.member.ref.parent.parent!.id,revision=membership.member.get('revision');
    const mark=d.action==='impression';
    const visit=db.collection('chatSponsorVisits').doc(mediaKey([uid,d.avatarId]));
    const previous=await tx.get(visit), now=Date.now();
    const sameCircle=previous.get('circleId')===circleId&&previous.get('revision')===revision;
    if(mark){
      if(!previous.exists||!sameCircle||previous.get('counted')||previous.get('sponsorId')!==d.id||previous.get('nonce')!==d.nonce||
        now-previous.get('started')<1000 || now-previous.get('started')>30*60000) return {};
      const offer=await tx.get(sponsors().doc(previous.get('sponsorId')));
      if(!offer.exists||offer.get('avatarId')!==d.avatarId||offer.get('status')!=='active'||offer.get('buyer')===uid||offer.get('count')>=offer.get('limit')) return {};
      if(offer.get('chatPaused')&&!await availableCircleChat(tx,a))return {};
      const count=offer.get('count')+1;
      tx.update(offer.ref,{count,...(offer.get('chatPaused')&&{chatPaused:false}),...(count===offer.get('limit')&&{status:'complete'})});
      tx.update(visit,{counted:true});return {};
    }
    const recent=previous.exists&&now-previous.get('started')<30*60000;
    if(recent&&previous.get('counted'))return {};
    if(recent&&sameCircle){
      const s=await tx.get(sponsors().doc(previous.get('sponsorId')));
      if(s.get('chatPaused')&&!await availableCircleChat(tx,a))return {};
      return s.get('avatarId')===d.avatarId&&s.get('status')==='active'&&s.get('buyer')!==uid?{id:s.id,partner:s.get('partner'),nonce:previous.get('nonce')}:{};
    }
    const candidates=await tx.get(sponsors().where('avatarId','==',d.avatarId).where('status','==','active').limit(10));
    const s=candidates.docs.find(doc=>doc.get('buyer')!==uid);if(!s)return {};
    if(s.get('chatPaused')&&!await availableCircleChat(tx,a))return {};
    const nonce=visit.collection('nonces').doc().id;
    tx.set(visit,{started:now,counted:false,nonce,sponsorId:s.id,circleId,revision});return {id:s.id,partner:s.get('partner'),nonce};
  });
}
