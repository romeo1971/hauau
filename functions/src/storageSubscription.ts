import * as admin from 'firebase-admin';
import type Stripe from 'stripe';
import {CallableRequest, HttpsError, onCall} from 'firebase-functions/v2/https';
import {getMediaStripe} from './mediaCheckout';
import {accountDeletionPending,customerForUser} from './stripeAccountOwner';
import {recoverShopCheckout} from './shopCheckoutRecovery';
import {appOrigin} from './sellerOnboarding';
import {galleryCapacity, storageUsage} from './ownerStorage';
import {billingUntil} from './premiumGift';
import {tierUsage} from './galleryStorageTier';
import {classifyLegacyGallery} from './galleryStorage';

export const storagePlans = {
  month: {cents:199, bytes:5_000_000_000},
  year: {cents:2388, bytes:10_000_000_000},
} as const;
type Plan = keyof typeof storagePlans;
const validPlan = (plan:unknown):plan is Plan => plan==='month'||plan==='year';
const invalid = () => new HttpsError('failed-precondition','Storage subscription details changed.');
const rootFor = (uid:string) => admin.firestore().collection('storageSubscriptions').doc(uid);
const refId = (value: string|{id:string}|null|undefined) => typeof value==='string'?value:value?.id;
const stamp = () => admin.firestore.FieldValue.serverTimestamp();

async function releaseOrder(order:FirebaseFirestore.DocumentSnapshot, expired?:Stripe.Checkout.Session|null) {
  const slot=order.ref.parent.parent!;
  return slot.firestore.runTransaction(async tx=>{
    const current=(await tx.get(slot)).get('orderId');
    if(current && current!==order.id)return false;
    // Only an expired, unpaid draft can be removed along with the reservation.
    // Ended subscriptions and paid orders remain available for invoices and refunds.
    if(current && expired?.status==='expired' && expired.payment_status==='unpaid' &&
        !expired.subscription && !expired.payment_intent && !expired.invoice){
      const saved=await tx.get(order.ref);
      if(saved.get('sessionId')!==expired.id || saved.get('uid')!==slot.id)throw invalid();
      if(!saved.get('cancelInvoiceId') && !saved.get('scheduledEndMs') && !saved.get('endedAtMs') &&
          (await tx.get(order.ref.collection('invoices').limit(1))).empty)tx.delete(order.ref);
    }
    if(current)tx.delete(slot);
    return true;
  });
}

async function sessionFor(stripe:Stripe, order:FirebaseFirestore.DocumentSnapshot, allowCreate=false){
  const {uid,plan,customer,returnBase}=order.data()!;
  if(!validPlan(plan))throw invalid();
  // A retry must reproduce the checkout the buyer actually chose, including legacy one-off years.
  const oneTime=plan==='year' && order.get('annualSubscription')!==true;
  const mode=oneTime?'payment':'subscription';
  const metadata={type:'storage_subscription',userId:uid,orderId:order.id,plan};
  // Preserve the original URL when recovering a checkout that predates the subscription page.
  const subscriptionPage=order.get('subscriptionPage')===true;
  const url=returnBase+(subscriptionPage?'/#/subscription':'/#/payment-overview');
  const session=await recoverShopCheckout(stripe,order,{
    mode,customer,client_reference_id:uid,metadata,
    ...(oneTime?{payment_intent_data:{metadata}}:{subscription_data:{metadata}}),
    adaptive_pricing:{enabled:false},payment_method_types:['card'],
    line_items:[{quantity:1,price_data:{currency:'eur',unit_amount:storagePlans[plan].cents,
      tax_behavior:'inclusive',...(!oneTime&&{recurring:{interval:plan}}),
      product_data:{name:oneTime?'hauau Premium · 10 GB für 12 Monate (Einmalzahlung)':
        subscriptionPage?`hauau Premium · ${storagePlans[plan].bytes/1e9} GB Gesamtspeicher`:
        plan==='year'?'hauau Premium · 10 GB':'hauau Premium · 5 GB pro Monat'}}}],
    success_url:url,
    // Preserve Stripe's original idempotency parameters when recovering an older order.
    cancel_url:order.get('cancelReturn')===true ? returnBase+'/?premium_cancel='+order.id+'#/subscription' : url,
  },'storage-subscription-'+order.id,allowCreate);
  if(!session)return null;
  if(session.customer!==customer||session.client_reference_id!==uid||session.mode!==mode||
      session.metadata?.type!==metadata.type||session.metadata?.orderId!==order.id||session.metadata?.userId!==uid||session.metadata?.plan!==plan||
      session.currency!=='eur'||session.amount_total!==storagePlans[plan].cents)throw invalid();
  if(!order.get('sessionId'))await order.ref.update({sessionId:session.id});
  return session;
}

export function nextStorageYear(start:number) {
  const next=new Date(start), month=next.getUTCMonth();
  next.setUTCFullYear(next.getUTCFullYear()+1);
  if(next.getUTCMonth()!==month)next.setUTCDate(0);
  return next.getTime();
}

// One calendar month ends on the matching day in Berlin, or on the last day
// of a shorter month. Local noon avoids the clock changes on DST Sundays.
const berlin=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Berlin',
  year:'numeric',month:'numeric',day:'numeric',hour:'numeric',hourCycle:'h23'});
export function renewalCancellationAt(nowSeconds:number,periodEndSeconds:number) {
  const parts=berlin.formatToParts(nowSeconds*1000);
  const number=(field:string)=>Number(parts.find(p=>p.type===field)?.value);
  const year=number('year'),month=number('month');
  const lastDay=new Date(Date.UTC(year,month+1,0)).getUTCDate();
  const noon=Date.UTC(year,month,Math.min(number('day'),lastDay),12);
  const hour=Number(berlin.formatToParts(noon).find(p=>p.type==='hour')?.value);
  return Math.min(periodEndSeconds,noon/1000+(24-hour)*3600-1);
}

export function storagePeriodChanges(data:FirebaseFirestore.DocumentData|undefined,plan:Plan,start:number,until:number,binding:string){
  if(billingUntil(data)>=until)return null;
  const publicationEpoch=data && start<=Number(data.paidUntil??0) ? data.publicationEpoch??0 : start;
  return {plan,paidUntil:Math.max(until,data?.giftUntil??0),billingUntil:until,publicationEpoch,subscriptionId:binding};
}

async function recordStoragePeriod(order:FirebaseFirestore.DocumentSnapshot,reference:string,plan:Plan,
    amount:number,start:number,until:number,binding:string){
  const entitlement=admin.firestore().collection('ownerStorage').doc(order.get('uid'));
  const receipt=order.ref.collection('invoices').doc(reference);
  return entitlement.firestore.runTransaction(async tx=>{
    const [paid,prior,state,erasure]=await tx.getAll(receipt,entitlement,order.ref,
      entitlement.firestore.collection('accountErasures').doc(entitlement.id));
    if(paid.exists)return state;
    tx.create(receipt,{amount,currency:'eur',plan,start,until,at:stamp(),subscriptionId:binding});
    // A delayed invoice remains a business record. It cannot grant an
    // entitlement or republish content after the owner has erased the account.
    if(erasure.get('erasePersonalData')===true)return state;
    const accessibleUntil=Math.min(until,state.get('scheduledEndMs')??until,state.get('endedAtMs')??until);
    if(accessibleUntil<=start)return state;
    const changes=storagePeriodChanges(prior.data(),plan,start,accessibleUntil,binding);
    if(changes){
      tx.set(entitlement,changes,{merge:true});
      tx.set(entitlement.firestore.doc('publicAvatarDirectory/changes'),{revision:stamp()},{merge:true});
    }
    return state;
  });
}

async function endStoragePeriod(order:FirebaseFirestore.DocumentSnapshot,binding:string,until:number,scheduled=false) {
  const entitlement=admin.firestore().collection('ownerStorage').doc(order.get('uid'));
  return entitlement.firestore.runTransaction(async tx=>{
    const [current,active]=await tx.getAll(order.ref,entitlement);
    const field=scheduled?'scheduledEndMs':'endedAtMs';
    const ended=Math.min(until,current.get('scheduledEndMs')??until,current.get('endedAtMs')??until);
    if(current.get(field)!==ended)tx.update(order.ref,{[field]:ended});
    if(active.get('subscriptionId')===binding && billingUntil(active.data())>ended){
      tx.update(entitlement,{billingUntil:ended,paidUntil:Math.max(ended,active.get('giftUntil')??0)});
      tx.set(entitlement.firestore.doc('publicAvatarDirectory/changes'),{revision:stamp()},{merge:true});
    }
    return ended;
  });
}

// Both the callable and the Stripe webhook can arrive first, including after a lost response.
// Refund the unused portion of a paid renewal only after the subscription actually ends.
async function refundRenewal(stripe:Stripe,order:FirebaseFirestore.DocumentSnapshot,subscriptionId:string,
    invoiceId:string,ended:number) {
  const receipt=await order.ref.collection('invoices').doc(invoiceId).get();
  if(!receipt.exists||receipt.get('creditNoteId'))return; // A late paid invoice also runs this step.
  const {start,until,amount,plan,subscriptionId:binding}=receipt.data()!;
  if(binding!==subscriptionId||plan!=='year'||amount!==storagePlans.year.cents||!(until>start))throw invalid();
  const refund=Math.round(amount*Math.max(0,until-Math.max(start,ended))/(until-start));
  if(!refund)return;
  // Stripe can forget idempotency keys. Recover a previously issued credit before retrying.
  let note:Stripe.CreditNote|undefined;
  for await(const prior of stripe.creditNotes.list({invoice:invoiceId,limit:100})){
    if(prior.metadata?.storageCancellation===order.id){
      note=prior;
      break;
    }
  }
  note??=await stripe.creditNotes.create({
    invoice:invoiceId,amount:refund,refund_amount:refund,metadata:{storageCancellation:order.id},
  },{idempotencyKey:'storage-renewal-refund-'+invoiceId});
  if(note.status!=='issued'||refId(note.invoice)!==invoiceId||note.amount!==refund||
      note.refunds.length!==1||!refId(note.refunds[0].refund))throw invalid();
  await receipt.ref.update({creditNoteId:note.id,refundId:refId(note.refunds[0].refund),refundAmount:refund});
}

async function finishSubscription(stripe:Stripe,order:FirebaseFirestore.DocumentSnapshot,
    subscriptionId:string,endedAt:number) {
  const ended=await endStoragePeriod(order,subscriptionId,endedAt*1000);
  if(order.get('annualSubscription')===true){
    const invoiceId=(await order.ref.get()).get('cancelInvoiceId');
    if(invoiceId)await refundRenewal(stripe,order,subscriptionId,invoiceId,ended);
  }
  await releaseOrder(order);
}

export async function reconcileStorageEnd(stripe:Stripe,event:Stripe.Event){
  const source=event.type==='customer.subscription.deleted'||event.type==='checkout.session.expired'?event.data.object:
    event.type==='charge.refunded' && event.data.object.refunded?event.data.object:null;
  if(!source || source.metadata?.type!=='storage_subscription')return;
  const {userId:uid,orderId,plan}=source.metadata;
  if(!uid || uid.includes('/') || !/^[A-Za-z0-9]{20}$/.test(orderId))throw invalid();
  const order=await rootFor(uid).collection('orders').doc(orderId).get();
  if(!order.exists)return;
  if(order.get('uid')!==uid||order.get('customer')!==refId(source.customer)||order.get('plan')!==plan)throw invalid();
  const session=await sessionFor(stripe,order);
  if(!session)throw invalid();
  // A closed Stripe tab may never return to the app. Use the same cleanup
  // when Stripe reports expiration, scoped to the verified session.
  if(source.object==='checkout.session'){
    if(session.id!==source.id || session.status!=='expired')throw invalid();
    await releaseOrder(order,session);
    return;
  }
  if(source.object==='subscription' && session.mode==='subscription' && refId(session.subscription)===source.id)
    await finishSubscription(stripe,order,source.id,source.ended_at??event.created);
  else if(source.object==='charge' && session.mode==='payment' && session.payment_intent && refId(session.payment_intent)===refId(source.payment_intent))
    await endStoragePeriod(order,session.id,event.created*1000);
}

export async function settleStorageYear(stripe:Stripe,session:Stripe.Checkout.Session) {
  if(session.mode!=='payment'||session.metadata?.type!=='storage_subscription'||session.metadata.plan!=='year')return;
  const {userId:uid,orderId}=session.metadata;
  if(!uid||uid.includes('/')||!/^[A-Za-z0-9]{20}$/.test(orderId))throw invalid();
  const order=await rootFor(uid).collection('orders').doc(orderId).get();
  if(!order.exists||order.get('uid')!==uid||order.get('plan')!=='year'||order.get('annualSubscription')===true)throw invalid();
  const saved=await sessionFor(stripe,order);
  if(!saved||saved.id!==session.id||saved.status!=='complete'||saved.payment_status!=='paid'||!saved.payment_intent)throw invalid();
  const payment=await stripe.paymentIntents.retrieve(refId(saved.payment_intent)!);
  if(payment.status!=='succeeded'||payment.customer!==saved.customer||payment.metadata.orderId!==orderId||
     payment.metadata.userId!==uid||payment.amount_received!==storagePlans.year.cents||payment.currency!=='eur'||!payment.latest_charge)throw invalid();
  const charge=await stripe.charges.retrieve(refId(payment.latest_charge)!);
  if(!charge.paid||refId(charge.payment_intent)!==payment.id||!charge.created)throw invalid();
  const start=charge.created*1000,until=nextStorageYear(start);
  if(charge.refunded)return endStoragePeriod(order,session.id,Date.now());
  await recordStoragePeriod(order,payment.id,'year',payment.amount_received,start,until,session.id);
  return Math.min(until,order.get('endedAtMs')??until);
}

export async function settleStorageInvoice(stripe:Stripe, incoming:Stripe.Invoice) {
  let invoice=incoming;
  if(!invoice.parent?.subscription_details && invoice.id && (invoice as Stripe.Invoice & {subscription?:unknown}).subscription)
    invoice=await stripe.invoices.retrieve(invoice.id);
  const detail=invoice.parent?.subscription_details;
  if(detail?.metadata?.type!=='storage_subscription')return;
  const {userId:uid,orderId,plan}=detail.metadata;
  if(invoice.status!=='paid'||!invoice.id||!validPlan(plan)||!uid||uid.includes('/')||
      !/^[A-Za-z0-9]{20}$/.test(orderId)||!['subscription_create','subscription_cycle'].includes(invoice.billing_reason||''))throw invalid();
  const order=await rootFor(uid).collection('orders').doc(orderId).get();
  const line=invoice.lines.data[0];
  if(!order.exists)return;
  if(order.get('uid')!==uid||order.get('plan')!==plan||invoice.customer!==order.get('customer')||
      invoice.currency!=='eur'||invoice.amount_paid!==storagePlans[plan].cents||invoice.total!==invoice.amount_paid||
      invoice.lines.has_more||invoice.lines.data.length!==1||line.amount!==invoice.total||line.quantity!==1||
      !Number.isSafeInteger(line.period.start)||!Number.isSafeInteger(line.period.end)||line.period.end<=line.period.start)throw invalid();
  const session=await sessionFor(stripe,order);
  if(session?.mode!=='subscription'||session.status!=='complete'||!detail.subscription||refId(session.subscription)!==refId(detail.subscription))throw invalid();
  const subscriptionId=refId(detail.subscription)!;
  const state=await recordStoragePeriod(order,invoice.id,plan,invoice.total,line.period.start*1000,line.period.end*1000,subscriptionId);
  if(plan==='year' && invoice.billing_reason==='subscription_cycle' &&
      state.get('cancelInvoiceId')===invoice.id && state.get('endedAtMs'))
    await refundRenewal(stripe,state,subscriptionId,invoice.id,state.get('endedAtMs'));
}

export const manageStorageSubscription=onCall({region:'us-central1',timeoutSeconds:300},async req=>{
  try {
    return await handleStorageSubscription(req);
  } catch(error) {
    // Stripe Checkout displays payment details itself. Only expose known,
    // translatable outcomes from API errors, never provider diagnostics.
    const failure=error as {type?:string;code?:string};
    if(failure?.type==='StripeCardError'&&failure.code==='card_declined')
      throw new HttpsError('failed-precondition','Payment declined.',{reason:'cardDeclined'});
    if(['StripeConnectionError','StripeAPIError','StripeRateLimitError'].includes(failure?.type??''))
      throw new HttpsError('unavailable','Stripe unavailable.',{reason:'stripeUnavailable'});
    throw error;
  }
});

async function handleStorageSubscription(req:CallableRequest){
  const uid=req.auth?.uid;
  if(!uid)throw new HttpsError('unauthenticated','Sign in.');
  if(req.data?.expectedUserId !== undefined && req.data.expectedUserId !== uid)
    throw new HttpsError('permission-denied','Account changed.');
  const {action,plan:requestedPlan}=req.data??{};
  // Old clients explicitly advertised a one-time purchase. Never enroll them in an auto-renewal.
  const annualSubscription=requestedPlan==='annual';
  const plan=annualSubscription?'year':requestedPlan;
  if(!['status','start','cancel','cancelSubscription','accountDeletion'].includes(action)||(action==='start'&&!validPlan(plan)))throw invalid();
  const slot=rootFor(uid);
  const summary=async()=>{
    if(action==='accountDeletion')return {};
    let usage=await storageUsage(uid);
    if(tierUsage(usage).basicBytes>galleryCapacity()){
      await classifyLegacyGallery(usage);
      usage=await usage.ref.get();
    }
    const space=tierUsage(usage);
    const giftUntil = usage.get('giftUntil');
    return {usedBytes:usage.get('bytes')??0,limitBytes:galleryCapacity(usage.data()),basicBytes:galleryCapacity(),plans:storagePlans,
      basicUsedBytes:space.basicBytes,premiumUsedBytes:space.premiumBytes,
      ...(giftUntil > Date.now() && {giftUntil})};
  };
  if(action==='start' && await slot.firestore.runTransaction(tx=>accountDeletionPending(tx,uid)))throw invalid();
  let orderId=(await slot.get()).get('orderId');
  if(!orderId && action!=='start')return {status:'none',...await summary()};
  if(!orderId && requestedPlan==='year')throw invalid();
  const stripe=getMediaStripe();
  if(!orderId){
    const customer=await customerForUser(stripe,uid,true);
    const newOrder=slot.collection('orders').doc();
    const returnBase=appOrigin(req.data.origin,req.rawRequest?.get?.('origin'),'storageSubscription');
    orderId=await slot.firestore.runTransaction(async tx=>{
      if(await accountDeletionPending(tx,uid))throw invalid();
      const [active,profile]=await tx.getAll(slot,admin.firestore().collection('users').doc(uid));
      if(!profile.exists||profile.get('stripeCustomerId')!==customer.id)throw invalid();
      if(active.get('orderId'))return active.get('orderId');
      tx.create(newOrder,{uid,plan,subscriptionPage:true,...(annualSubscription&&{annualSubscription}),customer:customer.id,started:Math.floor(Date.now()/1000),
        returnBase,cancelReturn:true});
      tx.set(slot,{orderId:newOrder.id});
      return newOrder.id;
    });
  }
  const order=await slot.collection('orders').doc(orderId).get();
  if(!order.exists||order.get('uid')!==uid||(action==='start'&&
      (plan!==order.get('plan')||annualSubscription!==(order.get('annualSubscription')===true)))||
      ((action==='cancel'||action==='cancelSubscription')&&req.data.orderId!==orderId))throw invalid();
  let session=await sessionFor(stripe,order,action==='start');
  if(action==='cancel' && session?.status==='open'){
    try {
      const expired=await stripe.checkout.sessions.expire(session.id);
      if(expired.id!==session.id || expired.status!=='expired')throw invalid();
      session=expired;
    } catch (error) {
      // Another tab may already have expired or paid this exact checkout.
      session=await sessionFor(stripe,order);
      if(session?.status==='open')throw error;
    }
  }
  if(!session||session.status==='expired'){
    if(!await releaseOrder(order,session))throw invalid();
    return {status:'none',...await summary()};
  }
  if(session.status==='open'){
    return {status:'open',plan:order.get('plan'),orderId,oneTimeYear:session.mode==='payment',...(action==='start'&&{
      url:session.url,
      // A resumed order can have a different return host from the open editor.
      returnOrigin:new URL(session.success_url || order.get('returnBase')).origin,
    }),...await summary()};
  }
  if(session.mode==='payment'){
    const until=await settleStorageYear(stripe,session);
    if(!until)throw invalid();
    if(until<=Date.now()){
      await releaseOrder(order);
      return {status:'none',...await summary()};
    }
    if(action==='accountDeletion'){
      // A one-time paid year has no future payment to guard. Keep the paid
      // order for receipts and refunds, while permitting the confirmed deletion.
      await slot.firestore.runTransaction(async tx=>{
        if((await tx.get(slot)).get('orderId')!==orderId)throw invalid();
        tx.update(slot,{accountDeletionReady:true});
      });
      return {status:'none'};
    }
    return {status:'ending',plan:'year',oneTimeYear:true,orderId,periodEnd:until/1000,...await summary()};
  }
  const subscriptionId=refId(session.subscription);
  if(session.status!=='complete'||!subscriptionId)throw invalid();
  let subscription=await stripe.subscriptions.retrieve(subscriptionId,{expand:['latest_invoice']});
  if(subscription.id!==subscriptionId||subscription.customer!==order.get('customer')||subscription.metadata.orderId!==order.id||
     subscription.metadata.plan!==order.get('plan')||
     subscription.metadata.userId!==uid||subscription.metadata.type!=='storage_subscription')throw invalid();
  if(subscription.latest_invoice && typeof subscription.latest_invoice!=='string' && subscription.latest_invoice.status==='paid')
    await settleStorageInvoice(stripe,subscription.latest_invoice);
  if(['canceled','incomplete_expired'].includes(subscription.status)){
    if(subscription.status==='canceled' && subscription.ended_at)
      await finishSubscription(stripe,order,subscriptionId,subscription.ended_at);
    else await releaseOrder(order);
    return {status:'none',...await summary()};
  }
  const before=subscription.latest_invoice;
  const annual=order.get('annualSubscription')===true;
  if(annual && (!before||typeof before==='string'||!before.id||refId(before.customer)!==order.get('customer')||
      before.parent?.subscription_details?.metadata?.orderId!==order.id||
      refId(before.parent?.subscription_details?.subscription)!==subscriptionId||
      !['subscription_create','subscription_cycle'].includes(before.billing_reason??'')))throw invalid();
  const renewedYear=annual && typeof before==='object' && before?.billing_reason==='subscription_cycle';
  // A stale confirmation from the initial term must not change the terms of a paid renewal.
  if(action==='cancelSubscription'&&!subscription.cancel_at_period_end&&!subscription.cancel_at){
    if((req.data.renewedYear===true)!==renewedYear)throw invalid();
    const periodEnd=subscription.items.data[0]?.current_period_end;
    let change:Stripe.SubscriptionUpdateParams={cancel_at_period_end:true};
    if(renewedYear && before?.id){
      const now=Math.floor(Date.now()/1000);
      if(!Number.isSafeInteger(periodEnd)||periodEnd<=now)throw invalid();
      const until=renewalCancellationAt(now,periodEnd);
      if(until<periodEnd){
        // No Stripe proration here. The end webhook credits the original paid invoice.
        change={cancel_at:until,proration_behavior:'none'};
        await order.ref.update({cancelInvoiceId:before.id});
      }
    }
    subscription=await stripe.subscriptions.update(subscriptionId,change,{
      idempotencyKey:'end-storage-'+order.id+(change.cancel_at?'-'+change.cancel_at:''),
    });
    if(subscription.id!==subscriptionId||(!subscription.cancel_at_period_end&&!subscription.cancel_at))throw invalid();
  }
  const ending=subscription.cancel_at_period_end||!!subscription.cancel_at;
  const periodEnd=subscription.cancel_at??subscription.items.data[0]?.current_period_end;
  if(renewedYear && ending && periodEnd && order.get('scheduledEndMs')!==periodEnd*1000)
    await endStoragePeriod(order,subscriptionId,periodEnd*1000,true);
  const latest = typeof subscription.latest_invoice==='string' && refId(before)===subscription.latest_invoice
    ? before : subscription.latest_invoice;
  const paymentPending = subscription.status!=='active' ||
    (!!latest && typeof latest!=='string' && latest.status==='open' && latest.amount_remaining>0);
  return {status:ending?'ending':paymentPending?'paymentPending':'active',paymentPending,renewedYear,oneTimeYear:false,
    plan:order.get('plan'),orderId,periodEnd,...await summary()};
}
