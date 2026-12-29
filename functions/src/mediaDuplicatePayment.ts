import Stripe from 'stripe';
import * as admin from 'firebase-admin';
import {StripeClient} from './mediaCheckoutReservation';
import {checkoutScope,matchesCheckoutScope} from './mediaCheckoutScope';
import {releaseDirectFees} from './mediaDirectFees';
import {runMediaTransaction} from './mediaPricing';

export function refundInProgress(status:Stripe.Refund['status']|undefined) {
  return status==='pending'||status==='requires_action';
}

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
    const state=refund.status==='succeeded'?'refunded':refundInProgress(refund.status)?'pending':'review';
    const details={refundId:refund.id,refundStatus:refund.status};
    if(order&&account&&state==='refunded')await releaseDirectFees(tx,order.id);
    if(order)tx.update(order,{musicRefundState:state,...details});
    tx.update(ledger,{status:state==='refunded'?'refunded':state==='pending'?'refund_pending':'refund_review',...details});
  });
  return undefined;
}

// Both the checkout retry and a later signed refund notification settle the
// same duplicate. Only a full refund of this buyer's second payment qualifies.
async function applyDuplicateRefund(ref:FirebaseFirestore.DocumentReference,refund:Stripe.Refund,account?:string) {
  const intent=typeof refund.payment_intent==='string'?refund.payment_intent:refund.payment_intent?.id;
  return runMediaTransaction(ref.firestore,async tx=>{
    const stored=await tx.get(ref);
    if(!stored.exists || stored.get('type')!=='media_purchase_duplicate' ||
        stored.get('userId')!==ref.parent.parent?.id || stored.get('stripeSessionId')!==ref.id ||
        !matchesCheckoutScope(stored.data(),account) || !intent || stored.get('paymentIntent')!==intent ||
        refund.metadata?.mediaSessionId!==ref.id || !refund.id ||
        (stored.get('refundId') && stored.get('refundId')!==refund.id))return;
    const retryAction=stored.get('status')==='duplicate_review' && stored.get('refundStatus')==='requires_action' &&
      stored.get('refundId')===refund.id;
    if(stored.get('status')!=='duplicate_refund_pending'&&!retryAction)return;
    const full=refund.currency===stored.get('currency') && refund.amount>0 &&
      refund.amount*(refund.currency==='jpy'?100:1)===stored.get('amount');
    const status=!full?'duplicate_review':refund.status==='succeeded'?'duplicate_refunded':
      refundInProgress(refund.status)?'duplicate_refund_pending':'duplicate_review';
    if(account&&stored.get('directFeeOrder')&&status==='duplicate_refunded')
      await releaseDirectFees(tx,stored.get('directFeeOrder'));
    // A provider action on a mismatched amount cannot complete this full refund.
    // Keep the provider evidence but route the purchase to manual review.
    tx.update(ref,{refundId:refund.id,status,refundStatus:full?(refund.status??null):'manual_review',
      ...(!full && {providerRefundStatus:refund.status??null,refundReviewReason:'amount_or_currency'}),
      updatedAt:admin.firestore.FieldValue.serverTimestamp()});
    return status;
  });
}

export async function syncDuplicateRefund(stripe:Stripe,session:Stripe.Checkout.Session,notification:Stripe.Refund,account?:string) {
  const uid=session.metadata?.userId;
  if(!uid || uid.includes('/') || notification.metadata?.mediaSessionId!==session.id)return;
  const ref=admin.firestore().collection('users').doc(uid).collection('transactions').doc(session.id);
  const current=await stripe.refunds.retrieve(notification.id,{},checkoutScope(account));
  if(current.id===notification.id)await applyDuplicateRefund(ref,current,account);
}

// A recorded request can outlive Stripe's idempotency-key retention. Recover the
// specific refund from the intent before asking Stripe to issue it again.
export async function refundDuplicate(ref: FirebaseFirestore.DocumentReference, client: StripeClient) {
  const record = (await ref.get()).data()!;
  if (record.status !== 'duplicate_refund_pending') return;
  const stripe = client();
  const account=record.stripeAccount,scope=checkoutScope(account);
  let refund: Stripe.Refund | undefined=record.refundId?
    await stripe.refunds.retrieve(record.refundId,{},scope):undefined;
  if (!refund) for await (const row of stripe.refunds.list({payment_intent:record.paymentIntent, limit:100},scope)) {
    if (row.metadata?.mediaSessionId === ref.id) {refund = row; break;}
    if (row.status !== 'failed' && row.status !== 'canceled') {
      // An unrelated partial or manual refund changes the refundable amount.
      await ref.firestore.runTransaction(async tx=>{
        const latest=await tx.get(ref);
        if(latest.get('status')==='duplicate_refund_pending'&&!latest.get('refundId'))
          tx.update(ref,{status:'duplicate_review'});
      });
      return;
    }
  }
  if (!refund) {
    refund = await stripe.refunds.create({payment_intent:record.paymentIntent, reason:'duplicate',
      ...(account&&{refund_application_fee:true}),metadata:{mediaSessionId:ref.id}}, {...scope,idempotencyKey:'duplicate-media-' + ref.id});
  }
  const status=await applyDuplicateRefund(ref,refund,account);
  // Keep webhook delivery retries active while Stripe is processing.
  if (status==='duplicate_refund_pending') throw new Error('Refund pending');
}
