import Stripe from 'stripe';
import * as admin from 'firebase-admin';
import {StripeClient} from './mediaCheckoutReservation';
import {checkoutScope,matchesCheckoutScope} from './mediaCheckoutScope';
import {releaseDirectFees} from './mediaDirectFees';

/** Reconcile the original intent before repeating a territory/tax-related full refund. */
export async function refundMusicCheckout(stripe:Stripe,sessionId:string,paymentIntent:string,amount:number,currency:string,account?:string){
  if(!paymentIntent||!sessionId||!Number.isSafeInteger(amount)||amount<=0)throw Error('Missing music payment');
  const key='music-refund-'+sessionId;
  const scope=checkoutScope(account);
  for await(const row of stripe.refunds.list({payment_intent:paymentIntent,limit:100},scope)){
    if(row.metadata?.musicSessionId===sessionId){
      if(row.amount!==amount||row.currency!==currency)throw Error('Music refund amount does not match');
      return row;
    }
    if(row.status!=='failed'&&row.status!=='canceled')throw Object.assign(Error('External refund requires reconciliation'),{code:'music_refund_review'});
  }
  return stripe.refunds.create({payment_intent:paymentIntent,amount,...(account&&{refund_application_fee:true}),metadata:{musicSessionId:sessionId}},
    {...scope,idempotencyKey:key});
}

// Refunds can finish after the checkout webhook's own retry window.
export async function syncSignedMusicRefund(stripe:Stripe,notification:Stripe.Refund,account?:string){
  const sessionId=notification.metadata?.musicSessionId;
  if(!sessionId)return;
  const scope=checkoutScope(account),session=await stripe.checkout.sessions.retrieve(sessionId,{},scope);
  const md=session.metadata;
  if(md?.type==='campaign_cart')return session;
  if(md?.type!=='media_purchase'||!md.userId)return;
  const db=admin.firestore(),order=md.orderKey?db.collection('mediaCheckoutOrders').doc(md.orderKey):null;
  const ledger=db.collection('users').doc(md.userId).collection('transactions').doc(sessionId);
  const refund=await stripe.refunds.retrieve(notification.id,{},scope);
  const intent=typeof refund.payment_intent==='string'?refund.payment_intent:refund.payment_intent?.id;
  if(!intent||refund.metadata?.musicSessionId!==sessionId||refund.amount!==session.amount_total||refund.currency!==session.currency)return;
  await db.runTransaction(async tx=>{
    const [purchase,saved]=await tx.getAll(ledger,...(order?[order]:[]));
    if(!matchesCheckoutScope(saved?.data(),account)||!matchesCheckoutScope(purchase.data(),account)||
        saved&&(saved.get('sessionId')!==sessionId||saved.get('settlementReview')!=='music_review')||
        purchase.get('type')!=='media_purchase_refund'||purchase.get('reason')!=='music_review'||purchase.get('paymentIntent')!==intent||purchase.get('status')==='refunded'||
        purchase.get('refundId')&&purchase.get('refundId')!==refund.id)return;
    const state=refund.status==='succeeded'?'refunded':refund.status==='pending'?'pending':'review';
    const details={refundId:refund.id,refundStatus:refund.status};
    if(order&&account&&state==='refunded')await releaseDirectFees(tx,order.id);
    if(order)tx.update(order,{musicRefundState:state,...details});
    tx.update(ledger,{status:state==='refunded'?'refunded':state==='pending'?'refund_pending':'refund_review',...details});
  });
  return undefined;
}

// A recorded request can outlive Stripe's idempotency-key retention. Recover the
// specific refund from the intent before asking Stripe to issue it again.
export async function refundDuplicate(ref: FirebaseFirestore.DocumentReference, client: StripeClient) {
  const record = (await ref.get()).data()!;
  if (record.status !== 'duplicate_refund_pending') return;
  const stripe = client();
  let refund: Stripe.Refund | undefined;
  const account=record.stripeAccount,scope=checkoutScope(account);
  for await (const row of stripe.refunds.list({payment_intent:record.paymentIntent, limit:100},scope)) {
    if (row.metadata?.mediaSessionId === ref.id) {refund = row; break;}
    if (row.status !== 'failed' && row.status !== 'canceled') {
      // An unrelated partial or manual refund changes the refundable amount.
      await ref.update({status:'duplicate_review'});
      return;
    }
  }
  if (!refund) {
    refund = await stripe.refunds.create({payment_intent:record.paymentIntent, reason:'duplicate',
      ...(account&&{refund_application_fee:true}),metadata:{mediaSessionId:ref.id}}, {...scope,idempotencyKey:'duplicate-media-' + ref.id});
  }
  const completedRefund=refund;
  await ref.firestore.runTransaction(async tx=>{
    const stored=await tx.get(ref);
    if(stored.get('status')!=='duplicate_refund_pending')return;
    if(account&&record.directFeeOrder&&completedRefund.status==='succeeded')
      await releaseDirectFees(tx,record.directFeeOrder);
    tx.update(ref,{refundId:completedRefund.id, refundStatus:completedRefund.status,
      status:completedRefund.status === 'succeeded' ? 'duplicate_refunded' :
        completedRefund.status === 'pending' ? 'duplicate_refund_pending' : 'duplicate_review',
      updatedAt:admin.firestore.FieldValue.serverTimestamp()});
  });
  // Keep webhook delivery retries active while Stripe is processing.
  if (refund.status === 'pending') throw new Error('Refund pending');
}
