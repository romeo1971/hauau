import * as admin from 'firebase-admin';
import type Stripe from 'stripe';
import {recoverShopCheckout} from './shopCheckoutRecovery';

type Purchase = {
  product:'credits_purchase'|'credit_subscription'|'storage_subscription';
  userId:string; sessionId:string; orderId:string|null; amount:number; currency:string;
  stripeInvoiceId?:string; stripeSubscriptionId?:string; plan?:string;
  periodStart?:number; periodEnd?:number;
};
const idOf=(value:string|{id:string}|null|undefined)=>typeof value==='string'?value:value?.id;
const stamp=()=>admin.firestore.FieldValue.serverTimestamp();

// A confirmed refund for a self-service cancellation is already reflected in the entitlement.
// Keep unrelated refunds in review, even on the same invoice.
async function isCancellationRefund(stripe:Stripe,purchase:Purchase,refund:Stripe.Refund) {
  const {orderId,stripeInvoiceId:invoice,plan,product,userId}=purchase;
  if(product!=='storage_subscription'||plan!=='year'||!invoice||!orderId)return false;
  const order=admin.firestore().collection('storageSubscriptions').doc(userId).collection('orders').doc(orderId);
  const receipt=await order.collection('invoices').doc(invoice).get();
  if(receipt.get('refundId'))return receipt.get('refundId')===refund.id && receipt.get('refundAmount')===refund.amount;
  if((await order.get()).get('cancelInvoiceId')!==invoice)return false;
  // Stripe may deliver the event before the callable saves the credit note.
  for await(const note of stripe.creditNotes.list({invoice,limit:100})){
    if(note.metadata?.storageCancellation===orderId && idOf(note.invoice)===invoice &&
       note.status==='issued' && note.amount===refund.amount && note.refunds.length===1 &&
       idOf(note.refunds[0].refund)===refund.id)return true;
  }
  return false;
}

// Keep the initial invoice and entitlement intact. A dispute is not a second
// refund. Give its provider ID one case with an append-only status history.
async function review(stripe:Stripe,event:Stripe.Event,purchase:Purchase,charge:Stripe.Charge,
    kind:'dispute'|'refund',sourceId:string) {
  const db=admin.firestore();
  const table=purchase.product==='storage_subscription'?'storageBookingReviews':'creditBookingReviews';
  const ref=db.collection(table).doc([kind,purchase.stripeInvoiceId??purchase.sessionId,sourceId].join('_'));
  const intent=idOf(charge.payment_intent);
  if(!intent||!charge.paid||charge.currency!==purchase.currency||charge.livemode!==event.livemode)
    throw Error('Billing charge mismatch');
  for(let turn=0;turn<3;turn++){
    const snapshot=await ref.get();
    const source=kind==='dispute'?await stripe.disputes.retrieve(sourceId):await stripe.refunds.retrieve(sourceId);
    if(source.id!==sourceId||idOf(source.charge)!==charge.id||idOf(source.payment_intent)!==intent||
        source.currency!==charge.currency||!Number.isSafeInteger(source.amount)||source.amount<=0||
        (source.object==='dispute'&&source.livemode!==event.livemode))throw Error('Billing movement mismatch');
    const status=source.status??'pending';
    const automatic=source.object==='refund' && await isCancellationRefund(stripe,purchase,source);
    const state=kind==='dispute'?(status==='lost'?'review':['won','warning_closed','prevented'].includes(status)?'released':'pending'):
      automatic?(status==='succeeded'?'released':['failed','canceled'].includes(status)?'review':'pending'):
      status==='succeeded'?'review':['failed','canceled'].includes(status)?'released':'pending';
    const committed=await db.runTransaction(async tx=>{
      const current=await tx.get(ref);
      if(current.exists&&(current.get('chargeId')!==charge.id||current.get('paymentIntent')!==intent||
          current.get('userId')!==purchase.userId||current.get('sessionId')!==purchase.sessionId||
          current.get('product')!==purchase.product))throw Error('Billing case belongs to another order');
      // Reload the provider if another delivery committed during the request.
      if(current.get('revision')!==snapshot.get('revision'))return false;
      if(current.get('providerStatus')===status&&current.get('movementAmount')===source.amount&&current.get('state')===state)return true;
      const revision=(current.get('revision')??0)+1;
      const change={providerStatus:status,state,revision,movementAmount:source.amount,
        eventId:event.id,eventType:event.type,observedAt:stamp()};
      tx.create(ref.collection('observations').doc(String(revision)),change);
      if(current.exists)tx.update(ref,change);
      else tx.create(ref,{...purchase,...change,chargeId:charge.id,paymentIntent:intent,sourceId,
        reason:purchase.product+'_'+kind,createdAt:stamp()});
      return true;
    });
    if(committed)return;
  }
  throw Error('Concurrent billing adjustment');
}

export async function reviewPackageDispute(stripe:Stripe,event:Stripe.Event,session:Stripe.Checkout.Session,chargeId:string) {
  const source=event.data.object,md=session.metadata;
  if(source.object!=='dispute'||md?.type!=='credits_purchase')return;
  const charge=await stripe.charges.retrieve(chargeId);
  if(!md.userId||md.userId.includes('/')||session.mode!=='payment'||session.client_reference_id!==md.userId||
      charge.id!==chargeId||idOf(charge.payment_intent)!==idOf(session.payment_intent)||
      charge.amount!==session.amount_total||charge.currency!==session.currency||
      idOf(charge.customer)!==idOf(session.customer))throw Error('Disputed package mismatch');
  await review(stripe,event,{product:'credits_purchase',userId:md.userId,sessionId:session.id,orderId:md.orderId??null,
    amount:charge.amount,currency:charge.currency},charge,'dispute',source.id);
}

async function reviewSources(stripe:Stripe,event:Stripe.Event,purchase:Purchase,charge:Stripe.Charge){
  const source=event.data.object;
  const oneTimeYear=purchase.product==='storage_subscription' && purchase.plan==='year' && !purchase.stripeInvoiceId;
  if(source.object==='refund'||source.object==='dispute'){
    if(oneTimeYear && source.object==='refund' && source.amount===charge.amount)return;
    await review(stripe,event,purchase,charge,source.object,source.id);
  }else if(event.type==='charge.refunded'){
    let found=false;
    for await(const part of stripe.refunds.list({charge:charge.id,limit:100})){
      found=true;
      if(oneTimeYear && part.amount===charge.amount)continue;
      await review(stripe,event,purchase,charge,'refund',part.id);
    }
    if(!found)throw Error('Awaiting subscription refund');
  }
}

// The existing full-year refund path ends billing and preserves gift time.
// Partial refunds and disputes require a separate decision about the period.
export async function reviewYearAdjustment(stripe:Stripe,event:Stripe.Event,session:Stripe.Checkout.Session,chargeId:string) {
  const md=session.metadata;
  if(md?.type!=='storage_subscription'||md.plan!=='year'||session.mode!=='payment')return;
  if(event.type==='charge.refunded'&&event.data.object.refunded)return;
  if(!md.userId||md.userId.includes('/')||!/^[a-zA-Z0-9]{20}$/.test(md.orderId))throw Error('Missing annual order');
  const order=await admin.firestore().collection('storageSubscriptions').doc(md.userId).collection('orders').doc(md.orderId).get();
  if(!order.exists)return;
  const charge=await stripe.charges.retrieve(chargeId);
  if(order.get('uid')!==md.userId||order.get('plan')!=='year'||order.get('customer')!==idOf(session.customer)||
      (order.get('sessionId') && order.get('sessionId')!==session.id)||session.client_reference_id!==md.userId||
      charge.id!==chargeId||idOf(charge.payment_intent)!==idOf(session.payment_intent)||idOf(charge.customer)!==idOf(session.customer)||
      charge.amount!==session.amount_total||charge.currency!==session.currency)throw Error('Annual charge mismatch');
  await reviewSources(stripe,event,{product:'storage_subscription',userId:md.userId,sessionId:session.id,
    orderId:order.id,plan:'year',amount:charge.amount,currency:charge.currency},charge);
}

// A recurring payment does not have to be the payment of the original
// Checkout Session. Resolve the specific invoice by its paid PaymentIntent.
export async function reviewInvoiceAdjustment(stripe:Stripe,event:Stripe.Event,intent:string,chargeId:string) {
  const source=event.data.object;
  if(source.object!=='refund'&&source.object!=='dispute'&&event.type!=='charge.refunded')return;
  for await(const payment of stripe.invoicePayments.list({payment:{type:'payment_intent',payment_intent:intent},status:'paid',limit:100})){
    if(payment.status!=='paid'||idOf(payment.payment.payment_intent)!==intent)continue;
    const invoice=await stripe.invoices.retrieve(idOf(payment.invoice)!);
    const details=invoice.parent?.subscription_details,md=details?.metadata;
    if(md?.type!=='credit_subscription'&&md?.type!=='storage_subscription')continue;
    const uid=md.userId,subscription=idOf(details?.subscription);
    if(!uid||uid.includes('/')||!/^[a-zA-Z0-9]{20}$/.test(md.orderId)||!invoice.id||!subscription)
      throw Error('Subscription invoice binding missing');
    const group=md.type==='storage_subscription'?'storageSubscriptions':'creditSubscriptions';
    const order=await admin.firestore().collection(group).doc(uid).collection('orders').doc(md.orderId).get();
    if(!order.exists)continue; // Shared Stripe sandbox, another Firebase project.
    const customer=order.get('customer');
    if(!customer||order.get('uid')!==uid||order.get('plan')!==md.plan||idOf(invoice.customer)!==customer||
        invoice.currency!==payment.currency||invoice.livemode!==event.livemode)throw Error('Subscription invoice mismatch');
    // Read-only recovery also handles the loss of the original checkout response.
    const session=await recoverShopCheckout(stripe,order,{customer},'',false);
    if(!session||session.mode!=='subscription'||session.status!=='complete'||session.client_reference_id!==uid||
        idOf(session.customer)!==customer||idOf(session.subscription)!==subscription||
        session.metadata?.orderId!==order.id||session.metadata.type!==md.type||session.metadata.plan!==md.plan)
      throw Error('Subscription checkout mismatch');
    const charge=await stripe.charges.retrieve(chargeId);
    if(charge.id!==chargeId||idOf(charge.payment_intent)!==intent||idOf(charge.customer)!==customer)
      throw Error('Subscription charge mismatch');
    const period=invoice.lines.data[0]?.period;
    const purchase:Purchase={product:md.type,userId:uid,sessionId:session.id,orderId:order.id,plan:md.plan,
      stripeInvoiceId:invoice.id,stripeSubscriptionId:subscription,amount:invoice.amount_paid,currency:invoice.currency,
      ...(period&&{periodStart:period.start,periodEnd:period.end})};
    await reviewSources(stripe,event,purchase,charge);
  }
}
