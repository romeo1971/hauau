import * as admin from 'firebase-admin';
import type Stripe from 'stripe';
import {HttpsError, onCall} from 'firebase-functions/v2/https';
import {getMediaStripe} from './mediaCheckout';
import {accountDeletionPending,customerForUser} from './stripeAccountOwner';
import {recoverShopCheckout} from './shopCheckoutRecovery';
import {activeProjectId} from './config';
import {galleryCapacity, storageUsage} from './ownerStorage';
import {billingUntil} from './premiumGift';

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

async function releaseOrder(order:FirebaseFirestore.DocumentSnapshot) {
  const slot=order.ref.parent.parent!;
  await slot.firestore.runTransaction(async tx=>{
    if((await tx.get(slot)).get('orderId')===order.id)tx.delete(slot);
  });
}

async function sessionFor(stripe:Stripe, order:FirebaseFirestore.DocumentSnapshot){
  const {uid,plan,customer,returnBase}=order.data()!;
  if(!validPlan(plan))throw invalid();
  const metadata={type:'storage_subscription',userId:uid,orderId:order.id,plan};
  const url=returnBase+'/#/payment-overview';
  const session=await recoverShopCheckout(stripe,order,{
    mode:plan==='year'?'payment':'subscription',customer,client_reference_id:uid,metadata,
    ...(plan==='year'?{payment_intent_data:{metadata}}:{subscription_data:{metadata}}),
    adaptive_pricing:{enabled:false},payment_method_types:['card'],
    line_items:[{quantity:1,price_data:{currency:'eur',unit_amount:storagePlans[plan].cents,
      tax_behavior:'inclusive',...(plan==='month'&&{recurring:{interval:'month' as const}}),
      product_data:{name:plan==='year'?'hauau Premium · 10 GB für 12 Monate (Einmalzahlung)':'hauau Premium · 5 GB pro Monat'}}}],
    success_url:url,cancel_url:url,
  },'storage-subscription-'+order.id);
  if(!session)return null;
  if(session.customer!==customer||session.client_reference_id!==uid||session.mode!==(plan==='year'?'payment':'subscription')||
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

export function storagePeriodChanges(data:FirebaseFirestore.DocumentData|undefined,plan:Plan,start:number,until:number,binding:string){
  if(billingUntil(data)>=until)return null;
  const publicationEpoch=data && start<=Number(data.paidUntil??0) ? data.publicationEpoch??0 : start;
  return {plan,paidUntil:Math.max(until,data?.giftUntil??0),billingUntil:until,publicationEpoch,subscriptionId:binding};
}

async function recordStoragePeriod(order:FirebaseFirestore.DocumentSnapshot,reference:string,plan:Plan,
    amount:number,start:number,until:number,binding:string){
  const entitlement=admin.firestore().collection('ownerStorage').doc(order.get('uid'));
  const receipt=order.ref.collection('invoices').doc(reference);
  await entitlement.firestore.runTransaction(async tx=>{
    const [paid,prior,state]=await tx.getAll(receipt,entitlement,order.ref);
    if(paid.exists)return;
    tx.create(receipt,{amount,currency:'eur',plan,start,until,at:stamp(),subscriptionId:binding});
    const accessibleUntil=Math.min(until,state.get('endedAtMs')??until);
    if(accessibleUntil<=start)return;
    const changes=storagePeriodChanges(prior.data(),plan,start,accessibleUntil,binding);
    if(changes){
      tx.set(entitlement,changes,{merge:true});
      tx.set(entitlement.firestore.doc('publicAvatarDirectory/changes'),{revision:stamp()},{merge:true});
    }
  });
}

async function endStoragePeriod(order:FirebaseFirestore.DocumentSnapshot,binding:string,until:number) {
  const entitlement=admin.firestore().collection('ownerStorage').doc(order.get('uid'));
  return entitlement.firestore.runTransaction(async tx=>{
    const [current,active]=await tx.getAll(order.ref,entitlement);
    const ended=Math.min(until,current.get('endedAtMs')??until);
    if(current.get('endedAtMs')!==ended)tx.update(order.ref,{endedAtMs:ended});
    if(active.get('subscriptionId')===binding && billingUntil(active.data())>ended){
      tx.update(entitlement,{billingUntil:ended,paidUntil:Math.max(ended,active.get('giftUntil')??0)});
      tx.set(entitlement.firestore.doc('publicAvatarDirectory/changes'),{revision:stamp()},{merge:true});
    }
    return ended;
  });
}

export async function reconcileStorageEnd(stripe:Stripe,event:Stripe.Event){
  const source=event.type==='customer.subscription.deleted'?event.data.object:
    event.type==='charge.refunded' && event.data.object.refunded?event.data.object:null;
  if(!source || source.metadata?.type!=='storage_subscription')return;
  const {userId:uid,orderId,plan}=source.metadata;
  if(!uid || uid.includes('/') || !/^[A-Za-z0-9]{20}$/.test(orderId))throw invalid();
  const order=await rootFor(uid).collection('orders').doc(orderId).get();
  if(!order.exists)return;
  if(order.get('customer')!==refId(source.customer)||order.get('plan')!==plan)throw invalid();
  const session=await sessionFor(stripe,order);
  if(!session)throw invalid();
  if(source.object==='subscription' && plan==='month' && refId(session.subscription)===source.id)
    await endStoragePeriod(order,source.id,(source.ended_at??event.created)*1000);
  else if(source.object==='charge' && plan==='year' && refId(session.payment_intent)===refId(source.payment_intent))
    await endStoragePeriod(order,session.id,event.created*1000);
}

export async function settleStorageYear(stripe:Stripe,session:Stripe.Checkout.Session) {
  if(session.metadata?.type!=='storage_subscription'||session.metadata.plan!=='year')return;
  const {userId:uid,orderId}=session.metadata;
  if(!uid||uid.includes('/')||!/^[A-Za-z0-9]{20}$/.test(orderId))throw invalid();
  const order=await rootFor(uid).collection('orders').doc(orderId).get();
  if(!order.exists||order.get('uid')!==uid||order.get('plan')!=='year')throw invalid();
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
  if(invoice.status!=='paid'||!invoice.id||plan!=='month'||!uid||uid.includes('/')||
      !/^[A-Za-z0-9]{20}$/.test(orderId)||!['subscription_create','subscription_cycle'].includes(invoice.billing_reason||''))throw invalid();
  const order=await rootFor(uid).collection('orders').doc(orderId).get();
  const line=invoice.lines.data[0];
  if(!order.exists)return;
  if(order.get('uid')!==uid||order.get('plan')!==plan||invoice.customer!==order.get('customer')||
      invoice.currency!=='eur'||invoice.amount_paid!==storagePlans[plan].cents||invoice.total!==invoice.amount_paid||
      invoice.lines.has_more||invoice.lines.data.length!==1||line.amount!==invoice.total||line.quantity!==1||
      !Number.isSafeInteger(line.period.end)||line.period.end<=line.period.start)throw invalid();
  const session=await sessionFor(stripe,order);
  if(session?.status!=='complete'||!detail.subscription||refId(session.subscription)!==refId(detail.subscription))throw invalid();
  await recordStoragePeriod(order,invoice.id,plan,invoice.total,line.period.start*1000,line.period.end*1000,refId(detail.subscription)!);
}

export const manageStorageSubscription=onCall({region:'us-central1',timeoutSeconds:300},async req=>{
  const uid=req.auth?.uid;
  if(!uid)throw new HttpsError('unauthenticated','Sign in.');
  if(req.data?.expectedUserId !== undefined && req.data.expectedUserId !== uid)
    throw new HttpsError('permission-denied','Account changed.');
  const {action,plan}=req.data??{};
  if(!['status','start','cancel','cancelSubscription','accountDeletion'].includes(action)||(action==='start'&&!validPlan(plan)))throw invalid();
  const slot=rootFor(uid);
  const summary=async()=>{
    if(action==='accountDeletion')return {};
    const usage=await storageUsage(uid);
    const giftUntil = usage.get('giftUntil');
    return {usedBytes:usage.get('bytes')??0,limitBytes:galleryCapacity(usage.data()),plans:storagePlans,
      ...(giftUntil > Date.now() && {giftUntil})};
  };
  if(action==='start' && await slot.firestore.runTransaction(tx=>accountDeletionPending(tx,uid)))throw invalid();
  let orderId=(await slot.get()).get('orderId');
  if(!orderId && action!=='start')return {status:'none',...await summary()};
  const stripe=getMediaStripe();
  if(!orderId){
    const customer=await customerForUser(stripe,uid,true);
    const newOrder=slot.collection('orders').doc();
    orderId=await slot.firestore.runTransaction(async tx=>{
      if(await accountDeletionPending(tx,uid))throw invalid();
      const [active,profile]=await tx.getAll(slot,admin.firestore().collection('users').doc(uid));
      if(!profile.exists||profile.get('stripeCustomerId')!==customer.id)throw invalid();
      if(active.get('orderId'))return active.get('orderId');
      tx.create(newOrder,{uid,plan,customer:customer.id,started:Math.floor(Date.now()/1000),
        returnBase:new URL(process.env.APP_URL||'https://'+activeProjectId()+'.web.app').origin});
      tx.set(slot,{orderId:newOrder.id});
      return newOrder.id;
    });
  }
  const order=await slot.collection('orders').doc(orderId).get();
  if(!order.exists||order.get('uid')!==uid||(action==='start'&&plan!==order.get('plan'))||
      ((action==='cancel'||action==='cancelSubscription')&&req.data.orderId!==orderId))throw invalid();
  const session=await sessionFor(stripe,order);
  if(!session||session.status==='expired'){
    await releaseOrder(order);
    return {status:'none',...await summary()};
  }
  if(session.status==='open'){
    if(action==='cancel'){
      await stripe.checkout.sessions.expire(session.id);
      await releaseOrder(order);
      return {status:'none',...await summary()};
    }
    return {status:'open',plan:order.get('plan'),orderId,...(action==='start'&&{
      url:session.url,
      // A resumed order can have a different return host from the open editor.
      returnOrigin:new URL(session.success_url || order.get('returnBase')).origin,
    }),...await summary()};
  }
  if(order.get('plan')==='year'){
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
    return {status:'ending',plan:'year',orderId,periodEnd:until/1000,...await summary()};
  }
  const subscriptionId=refId(session.subscription);
  if(session.status!=='complete'||!subscriptionId)throw invalid();
  let subscription=await stripe.subscriptions.retrieve(subscriptionId,{expand:['latest_invoice']});
  if(subscription.customer!==order.get('customer')||subscription.metadata.orderId!==order.id||
     subscription.metadata.userId!==uid||subscription.metadata.type!=='storage_subscription')throw invalid();
  if(subscription.latest_invoice && typeof subscription.latest_invoice!=='string' && subscription.latest_invoice.status==='paid')
    await settleStorageInvoice(stripe,subscription.latest_invoice);
  if(['canceled','incomplete_expired'].includes(subscription.status)){
    await releaseOrder(order);
    return {status:'none',...await summary()};
  }
  // An old "cancel" confirms only the open checkout, even if another tab paid.
  const before = subscription.latest_invoice;
  if(action==='cancelSubscription'&&!subscription.cancel_at_period_end)
    subscription=await stripe.subscriptions.update(subscriptionId,{cancel_at_period_end:true},{idempotencyKey:'end-storage-'+order.id});
  const latest = typeof subscription.latest_invoice==='string' && refId(before)===subscription.latest_invoice
    ? before : subscription.latest_invoice;
  const paymentPending = subscription.status!=='active' ||
    (!!latest && typeof latest!=='string' && latest.status==='open' && latest.amount_remaining>0);
  return {status:subscription.cancel_at_period_end?'ending':paymentPending?'paymentPending':'active',paymentPending,
    plan:order.get('plan'),orderId,periodEnd:subscription.items.data[0]?.current_period_end,...await summary()};
});
