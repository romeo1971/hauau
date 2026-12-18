import * as admin from 'firebase-admin';
import Stripe from 'stripe';
import {walletChanges} from './centWallet';
import {HttpsError} from 'firebase-functions/v2/https';

import {invoiceBasis} from './invoiceBasis';
import {mediaKey,runMediaTransaction} from './mediaPricing';

import {recoverShopCheckout} from './shopCheckoutRecovery';

const plans = {month:{credits:100, amount:1000}, year:{credits:1200, amount:10800}};
type Plan = keyof typeof plans;
type Order = FirebaseFirestore.DocumentSnapshot;
const stamp = () => admin.firestore.FieldValue.serverTimestamp();
const subscriptionType = 'credit_subscription';
const refFor = (uid: string) => admin.firestore().collection('creditSubscriptions').doc(uid);
const idOf = (value: string | {id:string} | null | undefined) => typeof value === 'string' ? value : value?.id;
const invalid = () => new HttpsError('failed-precondition','Subscription order mismatch');
const isPlan = (value: unknown): value is Plan => value === 'month' || value === 'year';

async function getOrder(uid: string) {
  const slot=refFor(uid);
  const id=(await slot.get()).get('orderId');
  return id ? slot.collection('orders').doc(id).get() : null;
}

async function verifyOrderCustomer(stripe: Stripe, order: Order, uid: string) {
  if (!order.exists || order.get('uid') !== uid || !order.get('customer')) throw invalid();
  const customer = await stripe.customers.retrieve(order.get('customer'));
  if (customer.deleted || customer.id !== order.get('customer') || customer.metadata.userId !== uid) {
    throw new HttpsError('permission-denied','Subscription customer mismatch');
  }
  return customer;
}

function bookedInvoice(receipt: Order, invoiceId: string, subscriptionId: string) {
  if (!receipt.exists) return false;
  if (receipt.get('stripeInvoiceId') !== invoiceId || receipt.get('stripeSubscriptionId') !== subscriptionId ||
      receipt.get('type') !== 'credit_purchase' || receipt.get('status') !== 'completed') throw invalid();
  return true;
}

async function release(order: Order) {
  const slot = order.ref.parent.parent!;
  await runMediaTransaction(slot.firestore,async tx => {
    if ((await tx.get(slot)).get('orderId') === order.id) tx.delete(slot);
  });
}

async function checkout(stripe: Stripe, order: Order) {
  const plan: Plan = order.get('plan'), uid = order.get('uid'), customer = order.get('customer');
  const metadata = {type:subscriptionType, userId:uid, orderId:order.id, plan, credits:String(plans[plan].credits)};
  const session = await recoverShopCheckout(stripe,order,{mode:'subscription', customer, client_reference_id:uid, metadata,
    subscription_data:{metadata}, payment_method_types:['card'],
    adaptive_pricing:{enabled:false}, automatic_tax:{enabled:false},
    line_items:[{quantity:1,price_data:{currency:'eur',unit_amount:plans[plan].amount,recurring:{interval:plan},
      product_data:{name:plans[plan].credits+' Credits'}}}],
    success_url:order.get('returnBase')+'/?success=true&session_id={CHECKOUT_SESSION_ID}#/credits-shop',
    cancel_url:order.get('returnBase')+'/?cancelled=true#/credits-shop'},'credit-subscription-'+order.id,false);
  if (!session) return null;
  if (session.mode !== 'subscription' || session.client_reference_id !== uid || session.customer !== customer ||
      session.metadata?.type !== subscriptionType || session.metadata.orderId !== order.id || session.metadata.plan !== plan) throw invalid();
  if (!order.get('sessionId')) await order.ref.update({sessionId:session.id});
  return session;
}

function verifySubscription(subscription: Stripe.Subscription, order: Order) {
  const plan: Plan = order.get('plan'), item = subscription.items.data[0];
  const md = subscription.metadata;
  if (!item || subscription.items.has_more || subscription.items.data.length !== 1 || item.quantity !== 1 ||
      !isPlan(plan) || item.price.unit_amount !== plans[plan].amount || item.price.currency !== 'eur' ||
      item.price.recurring?.interval !== plan || item.price.recurring.interval_count !== 1 ||
      subscription.customer !== order.get('customer') || md.type !== subscriptionType ||
      md.orderId !== order.id || md.userId !== order.get('uid') || md.plan !== plan) throw invalid();
  return item;
}

export async function manageCreditPlan(stripe: Stripe, uid: string, action: 'status' | 'start' | 'cancel', selected?: unknown, expectedOrder?: unknown) {
  if (action === 'start' && !isPlan(selected)) throw new HttpsError('invalid-argument','Unknown subscription');
  for (let retry=0; retry<3; retry++) {
    const order = await getOrder(uid);
    if (!order && action === 'start' && isPlan(selected)) {
      throw new HttpsError('failed-precondition','Credit subscriptions are closed to new bookings.');
    }
    if (!order) return {status:'none'};
    // Existing commitments survive a legacy profile deletion. Their server-
    // owned order and the provider's UID binding still authorize cancellation.
    await verifyOrderCustomer(stripe,order,uid);
    if (action === 'cancel' && expectedOrder !== order.id) throw new HttpsError('aborted','Subscription changed');
    const session = await checkout(stripe,order);
    const plan: Plan = order.get('plan');
    if (session?.status === 'open') {
      // The retired plan may still have an unfinished Checkout URL.
      await stripe.checkout.sessions.expire(session.id);
      await release(order);
      return {status:'none'};
    }
    if (session?.status === 'complete') {
      const id = idOf(session.subscription);
      if (!id) throw new HttpsError('unavailable','Awaiting subscription');
      let subscription = await stripe.subscriptions.retrieve(id);
      const item = verifySubscription(subscription,order);
      if (!['canceled','incomplete_expired'].includes(subscription.status)) {
        if (action === 'cancel' && !subscription.cancel_at_period_end) {
          subscription = await stripe.subscriptions.update(id,{cancel_at_period_end:true},
            {idempotencyKey:'cancel-credit-subscription-'+order.id});
        }
        const paymentPending = !['active','trialing'].includes(subscription.status);
        return {status:subscription.cancel_at_period_end ? 'ending' : paymentPending ? 'paymentPending' : 'active',
          paymentPending,plan,orderId:order.id,periodEnd:item.current_period_end};
      }
      // A paid invoice can precede its webhook. Finish any such credits before
      // releasing the profile. An outstanding collectible invoice still needs it.
      for await (const invoice of stripe.invoices.list({subscription:id,limit:100})) {
        if (!['subscription_create','subscription_cycle'].includes(invoice.billing_reason || '') || invoice.status === 'void') continue;
        if (invoice.status !== 'paid') return {status:'paymentPending',paymentPending:true,plan,orderId:order.id};
        if (!invoice.id) throw invalid();
        const receipt = order.ref.firestore.collection('users').doc(uid).collection('transactions').doc(invoice.id);
        if (bookedInvoice(await receipt.get(),invoice.id,id)) continue;
        await settleCreditSubscriptionInvoice(stripe,invoice);
        if (!bookedInvoice(await receipt.get(),invoice.id,id)) throw invalid();
      }
    } else if (session && session.status !== 'expired') {
      throw new HttpsError('unavailable','Awaiting checkout status');
    }
    await release(order);
    if (action !== 'start') return {status:'none'};
  }
  throw new HttpsError('aborted','Subscription changed');
}

export async function settleCreditSubscriptionInvoice(stripe: Stripe, invoice: Stripe.Invoice): Promise<void> {
  if (invoice.status !== 'paid' || !invoice.id || !['subscription_create','subscription_cycle'].includes(invoice.billing_reason || '')) return;
  const detail = invoice.parent?.subscription_details;
  // Older webhook endpoint versions use a different shape. Normalize those invoices through the server SDK.
  if (!detail && (invoice as Stripe.Invoice & {subscription?:unknown}).subscription) {
    const current = await stripe.invoices.retrieve(invoice.id);
    if (!current.parent?.subscription_details) return;
    return settleCreditSubscriptionInvoice(stripe,current);
  }
  if (detail?.metadata?.type !== subscriptionType) return;
  const md = detail.metadata, uid = md.userId, plan = md.plan;
  if (!uid || uid.includes('/') || !/^[A-Za-z0-9]{20}$/.test(md.orderId) || !isPlan(plan)) throw invalid();
  const order = await refFor(uid).collection('orders').doc(md.orderId).get();
  // Orders exist before Stripe creates a subscription. A shared sandbox also delivers the other project's invoices.
  if (!order.exists) return;
  if (order.get('uid') !== uid || order.get('plan') !== plan || invoice.customer !== order.get('customer')) throw invalid();
  const subscriptionId = idOf(detail.subscription);
  if (!subscriptionId) throw invalid();
  const customer = await verifyOrderCustomer(stripe,order,uid);
  const session = await checkout(stripe,order);
  if (session?.status !== 'complete' || idOf(session.subscription) !== subscriptionId) throw new HttpsError('unavailable','Awaiting subscription binding');
  const item = verifySubscription(await stripe.subscriptions.retrieve(subscriptionId),order);
  const line = invoice.lines.data[0], {credits,amount} = plans[plan];
  if (invoice.currency !== 'eur' || invoice.amount_paid !== amount || invoice.total !== amount || invoice.lines.has_more ||
      invoice.lines.data.length !== 1 || line.quantity !== 1 || line.currency !== 'eur' || line.amount !== amount ||
      line.parent?.subscription_item_details?.proration !== false || line.pricing?.price_details?.price !== item.price.id) throw invalid();
  const user = admin.firestore().collection('users').doc(uid), receipt = user.collection('transactions').doc(invoice.id);
  const review = user.firestore.collection('creditBookingReviews').doc(invoice.id);
  const delivered = await runMediaTransaction(user.firestore,async tx => {
    const existing = await tx.get(receipt);
    if (bookedInvoice(existing,receipt.id,subscriptionId)) return true;
    const profile = await tx.get(user);
    const previousReview = await tx.get(review);
    const restoreBinding = profile.exists && !profile.get('stripeCustomerId') &&
      (await tx.get(refFor(uid))).get('orderId') === order.id;
    if (!restoreBinding && profile.get('stripeCustomerId') !== customer.id) {
      // Pre-guard deletions and conflicting reincarnations need a durable,
      // idempotent record even if Stripe's webhook retry window expires.
      if (!previousReview.exists) tx.create(review,{userId:uid,orderId:order.id,stripeInvoiceId:invoice.id,
        stripeSubscriptionId:subscriptionId,customer:customer.id,currency:'eur',amount,credits,
        reason:'subscription_profile_unavailable',createdAt:stamp()});
      return false;
    }
    const date = (invoice.status_transitions.paid_at ?? invoice.created)*1000;
    const invoiceNumber = 'D-'+mediaKey([invoice.id!]).slice(0,24);
    const row = {type:'credit_purchase',currency:'eur',amount,credits};
    tx.update(user,{...(restoreBinding && {stripeCustomerId:customer.id}),
      ...walletChanges(profile.data(),{credits:credits*10,creditsPurchased:credits*10})});
    tx.create(receipt,{...row,userId:uid,plan,orderId:order.id,stripeInvoiceId:invoice.id,stripeSubscriptionId:subscriptionId,
      invoiceNumber,invoiceBasis:invoiceBasis({...row,credits:credits*10},invoiceNumber,date,uid,profile.data()),priceIncludesVat:true,status:'completed',createdAt:stamp()});
    if (previousReview.exists) tx.update(review,{resolvedAt:stamp()});
    return true;
  });
  if (!delivered) throw new HttpsError('unavailable','Subscription payment awaiting profile reconciliation');
}
