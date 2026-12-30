import { invoiceBasis } from './invoiceBasis';
import {discountCents,prices} from './campaignPrices';
import {walletChanges} from './centWallet';
import {settlePromotion} from './campaignPayments';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as functions from 'firebase-functions/v1';
import Stripe from 'stripe';
import * as admin from 'firebase-admin';
import {settleCampaignCart} from './campaignCart';
import { expireMediaCheckout, handleMediaPurchaseWebhook } from './mediaCheckout';
import {reconcileSaleEvent} from './mediaSettlementAdjustments';

import {mediaKey,runMediaTransaction} from './mediaPricing';
import {recoverShopCheckout} from './shopCheckoutRecovery';
import {accountDeletionPending,customerForUser} from './stripeAccountOwner';
import {activeProjectId} from './config';
import {ownsStripeSession, signingSecret, stripeKey, stripeModeMatches} from './stripeEnvironment';
import {manageCreditPlan, settleCreditSubscriptionInvoice} from './creditSubscriptions';
import {reconcileStorageEnd,settleStorageInvoice,settleStorageYear} from './storageSubscription';

// Stripe nur initialisieren wenn Secret Key vorhanden (env)
const getStripe = () => {
  return new Stripe(stripeKey());
};

// Prices already offered by the shop, including its 25-cent fee and USD rounding.
const creditPackages = new Map([[50, 5], [100, 10], [250, 25], [500, 50], [1000, 100], [1200, 108]]);

export function creditsShopQuote(credits: unknown, currency: unknown, amount: unknown) {
  const base = typeof credits === 'number' && creditPackages.get(credits);
  if (!base || (currency !== 'eur' && currency !== 'usd')) {
    throw new HttpsError('invalid-argument', 'Unbekanntes Credit-Paket');
  }
  const cents = Math.floor((base * 100 + 25) * (currency === 'usd' ? 110 : 100) / 100);
  if (amount !== cents) throw new HttpsError('invalid-argument', 'Preis und Credit-Paket passen nicht zusammen');
  return {credits: credits as number, currency, amount: cents};
}

export async function settleCreditsShopSession(session: Stripe.Checkout.Session) {
  const md = session.metadata;
  if (md?.type !== 'credits_purchase' || session.payment_status !== 'paid' || session.mode !== 'payment') return;
  if (!/^cs_[A-Za-z0-9_]+$/.test(session.id) || !md.userId || md.userId.includes('/') ||
      session.client_reference_id !== md.userId || !/^\d+$/.test(md.credits || '')) {
    throw new HttpsError('failed-precondition', 'Ungültige Credit-Bestellung');
  }
  const centUnit = md.bookingVersion === '3';
  if (centUnit && (!md.orderId || !session.amount_total || !session.currency)) throw new HttpsError('failed-precondition','Package missing');
  const quote = centUnit ? {credits:Number(md.credits),currency:session.currency!,amount:session.amount_total!} : creditsShopQuote(Number(md.credits), session.currency, session.amount_total);
  const user = admin.firestore().collection('users').doc(md.userId);
  const transactions = user.collection('transactions');
  const receipt = transactions.doc(session.id);
  await runMediaTransaction(user.firestore,async tx => {
    const adjustment = transactions.doc('adj_refund_'+session.id);
    const refundReview = user.firestore.collection('creditBookingReviews').doc(adjustment.id);
    const [existing,refund] = await tx.getAll(receipt,refundReview);
    if (existing.exists) {
      if (existing.get('type') !== 'credit_purchase' || existing.get('stripeSessionId') !== session.id) {
        throw new HttpsError('failed-precondition', 'Buchungs-ID bereits belegt');
      }
      return;
    }
    if (!centUnit && md.bookingVersion !== '2') {
      const legacy = await tx.get(transactions.where('stripeSessionId', '==', session.id));
      if (legacy.docs.some(doc => doc.get('type') === 'credit_purchase' && doc.get('status') === 'completed')) return;
      // Before atomic booking, the balance may have been incremented without a receipt.
      // Persist an explicit reconciliation case once; never guess whether to credit again.
      const review = user.firestore.collection('creditBookingReviews').doc(session.id);
      if (!(await tx.get(review)).exists) {
        tx.create(review, {userId: user.id, sessionId: session.id, ...quote,
          reason: 'legacy_balance_unconfirmed', createdAt: admin.firestore.FieldValue.serverTimestamp()});
      }
      return;
    }
    const profile = (await tx.get(user)).data();
    const erasure = await tx.get(user.firestore.doc('accountErasures/'+user.id));
    if (erasure.exists || !profile) {
      // A console deletion may race a paid webhook. Hold the payment for
      // reconciliation without recreating the account or crediting a tombstone.
      const review = user.firestore.collection('creditBookingReviews').doc(session.id);
      if (!(await tx.get(review)).exists) tx.create(review, {userId:user.id,sessionId:session.id,...quote,
        reason:'account_unavailable',createdAt:admin.firestore.FieldValue.serverTimestamp()});
      return;
    }
    const earlyRefund=refund.exists && refund.get('reason')==='refund_before_booking';
    const intent=typeof session.payment_intent==='string'?session.payment_intent:session.payment_intent?.id;
    if (refund.exists && (!earlyRefund || refund.get('userId')!==user.id || refund.get('stripeSessionId')!==session.id ||
        !intent || refund.get('paymentIntent')!==intent || !refund.get('chargeId') ||
        refund.get('amount')!==quote.amount || refund.get('currency')!==quote.currency)) {
      throw new HttpsError('failed-precondition','Package refund does not match the order');
    }
    if (md.orderId) {
      if (!/^[A-Za-z0-9]{20}$/.test(md.orderId)) throw new HttpsError('failed-precondition','Invalid package order');
      const root = user.firestore.collection('creditPackageOrders').doc(user.id);
      const order = await tx.get(root.collection('orders').doc(md.orderId));
      const slot = await tx.get(root.collection('slots').doc(centUnit ? order.get('slot') : quote.currency+'-'+quote.credits));
      if (order.get('uid') !== user.id || order.get('amount') !== quote.amount || order.get('credits') !== quote.credits ||
          order.get('currency') !== quote.currency || (order.get('sessionId') && order.get('sessionId') !== session.id) ||
          (order.get('requiresCustomer') && (!order.get('customerId') || order.get('customerId') !== session.customer))) {
        throw new HttpsError('failed-precondition','Package order mismatch');
      }
      if (slot.get('orderId') === order.id) tx.delete(slot.ref);
      tx.set(root,{pending:admin.firestore.FieldValue.arrayRemove(order.id)},{merge:true});
      tx.update(order.ref,{closed:'complete',sessionId:session.id});
    }
    const number = 'D-' + mediaKey([session.id]).slice(0,24);
    const credited=centUnit?quote.credits:quote.credits*10;
    const basis = invoiceBasis({...quote, credits:credited, type:'credit_purchase'}, number, Date.now(), user.id, profile);
    const stamp=admin.firestore.FieldValue.serverTimestamp();
    if (earlyRefund) {
      // Preserve the invoice and its reversal without any spendable interval.
      tx.create(adjustment,{userId:user.id,stripeSessionId:session.id,chargeId:refund.get('chargeId'),createdAt:stamp,
        type:'wallet_adjustment',action:'package_refund',status:'refunded',credits:-credited,creditUnit:'cent'});
      tx.update(refundReview,{resolvedAt:stamp});
    } else tx.update(user,walletChanges(profile,{credits:credited,creditsPurchased:credited}));
    tx.create(receipt, {userId: user.id, type: 'credit_purchase', ...quote, ...(centUnit && {creditUnit:'cent'}),
      stripeSessionId: session.id, paymentIntent: intent ?? null, status: 'completed',
      ...(earlyRefund && {packageRefundStatus:'refunded',refundAdjustment:adjustment.id,refundedAt:stamp}),
      invoiceNumber: number, invoiceBasis:basis, priceIncludesVat:true, createdAt:stamp});
  });
}

export async function startCreditsPackage(stripe: Stripe, uid: string, data: {credits: unknown; currency: unknown; amount: unknown; requestId?: string}) {
  const tariff=await prices();
  const pack=tariff.values.packages.find(p=>p.credits===data.credits);
  if (!pack || !['eur','usd'].includes(String(data.currency))) throw new HttpsError('invalid-argument','Invalid package');
  const amount=Math.round(discountCents(pack.cents,pack.discount)*(data.currency==='usd'?1.1:1));
  if (data.amount!==amount) throw new HttpsError('failed-precondition','Package price changed.');
  const quote={credits:pack.credits,currency:String(data.currency),amount};
  if (data.requestId !== undefined && (typeof data.requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(data.requestId))) {
    throw new HttpsError('invalid-argument','Invalid request');
  }
  const db = admin.firestore(), root = db.collection('creditPackageOrders').doc(uid);
  const slot = root.collection('slots').doc(['cent',quote.currency,quote.credits,quote.amount].join('-'));
  const alias = data.requestId ? root.collection('requests').doc(data.requestId) : null;
  const ref = await runMediaTransaction(db,async tx => {
    if (await accountDeletionPending(tx,uid)) {
      throw new HttpsError('failed-precondition','Account unavailable');
    }
    const prior = alias && await tx.get(alias);
    if (prior?.exists) {
      if (prior.get('package') !== slot.id) throw new HttpsError('already-exists','Different package');
      return root.collection('orders').doc(prior.get('orderId'));
    }
    const pending = (await tx.get(slot)).get('orderId');
    const ref = root.collection('orders').doc(pending || root.collection('orders').doc().id);
    if (!pending) {
      tx.create(ref,{uid,...quote,slot:slot.id,creditUnit:'cent',priceRevision:tariff.revision,requiresCustomer:true,started:Math.floor(Date.now()/1000),returnBase:new URL(process.env.APP_URL || 'https://'+activeProjectId()+'.web.app').origin});
      tx.set(slot,{orderId:ref.id});
      tx.set(root,{pending:admin.firestore.FieldValue.arrayUnion(ref.id)},{merge:true});
    }
    if (alias) tx.create(alias,{orderId:ref.id,package:slot.id});
    return ref;
  });
  const order = await ref.get();
  if (order.get('closed')) return {status:order.get('closed'),sessionId:order.get('sessionId') ?? null};
  let customer = order.get('customerId') as string | undefined;
  if (!customer && order.get('requiresCustomer')) {
    const owned = await customerForUser(stripe, uid, true);
    customer = await runMediaTransaction(db,async tx => {
      const pinned = (await tx.get(ref)).get('customerId');
      if (pinned) return pinned as string;
      tx.update(ref,{customerId:owned.id});
      return owned.id;
    });
  }
  const session = await recoverShopCheckout(stripe,order,{mode:'payment',client_reference_id:uid,...(customer && {customer}),payment_method_types:['card'],
    adaptive_pricing:{enabled:false},line_items:[{price_data:{currency:quote.currency,unit_amount:quote.amount,
      product_data:{name:quote.credits+' Credits'}},quantity:1}],
    success_url:order.get('returnBase')+'/?success=true&session_id={CHECKOUT_SESSION_ID}#/payment-overview',
    cancel_url:order.get('returnBase')+'/?cancelled=true#/credits-shop',
    metadata:{userId:uid,credits:String(quote.credits),type:'credits_purchase',bookingVersion:'3',orderId:ref.id}},
    'credit-package-'+ref.id);
  if (session && (session.mode !== 'payment' || session.client_reference_id !== uid || session.metadata?.orderId !== ref.id ||
      session.amount_total !== quote.amount || session.currency !== quote.currency || (customer && session.customer !== customer))) {
    throw new HttpsError('failed-precondition','Package mismatch');
  }
  if (session?.status === 'complete' && session.payment_status !== 'paid') return {status:'pending',sessionId:session.id};
  if (!session || session.status === 'expired' || session.status === 'complete') {
    if (session?.status === 'complete') await settleCreditsShopSession(session);
    await runMediaTransaction(db,async tx => {
      if ((await tx.get(slot)).get('orderId') === ref.id) tx.delete(slot);
      tx.set(root,{pending:admin.firestore.FieldValue.arrayRemove(ref.id)},{merge:true});
      tx.update(ref,{closed:session?.status ?? 'expired',sessionId:session?.id ?? null});
    });
    return {status:session?.status ?? 'expired',sessionId:session?.id ?? null};
  }
  if (!order.get('sessionId')) await ref.update({sessionId:session.id});
  return {status:'open',sessionId:session.id,url:session.url};
}

// Check old reservations against their original order, independent of the
// current package catalogue. This path may never create a checkout.
export async function checkCreditPackages(uid:string, client?:Stripe) {
  const root = admin.firestore().collection('creditPackageOrders').doc(uid);
  const slots = await root.collection('slots').get();
  for (const slot of slots.docs) {
    const order = await root.collection('orders').doc(slot.get('orderId')).get();
    const started = order.get('started');
    if (!order.exists || order.get('uid') !== uid || !Number.isSafeInteger(started) ||
        (order.get('slot') && order.get('slot') !== slot.id) ||
        Date.now() < (started + 86400) * 1000) continue;
    const customer = order.get('customerId');
    const session = order.get('requiresCustomer') && !customer && !order.get('sessionId') ? null :
      await recoverShopCheckout(client ?? getStripe(), order, {customer}, '', false);
    if (session) {
      if (session.client_reference_id !== uid || session.metadata?.orderId !== order.id ||
          session.metadata.userId !== uid || session.metadata.type !== 'credits_purchase') continue;
      if (session.status === 'expired') await expireCreditsPackage(session);
      else if (session.status === 'complete' && session.payment_status === 'paid') {
        await settleCreditsShopSession(session);
      }
      continue;
    }
    await runMediaTransaction(root.firestore,async tx => {
      const [current, reservation] = await tx.getAll(order.ref,slot.ref);
      if (reservation.get('orderId') !== order.id || !current.updateTime?.isEqual(order.updateTime!)) return;
      tx.delete(slot.ref);
      tx.set(root,{pending:admin.firestore.FieldValue.arrayRemove(order.id)},{merge:true});
      tx.update(order.ref,{closed:'expired'});
    });
  }
}

export async function expireCreditsPackage(session: Stripe.Checkout.Session) {
  const uid = session.client_reference_id, id = session.metadata?.orderId;
  if (!uid || uid.includes('/') || !id || !/^[A-Za-z0-9]{20}$/.test(id) ||
      session.metadata?.userId !== uid || session.metadata.type !== 'credits_purchase' ||
      session.mode !== 'payment' || session.status !== 'expired' || session.payment_status !== 'unpaid') return;
  const root = admin.firestore().collection('creditPackageOrders').doc(uid);
  await runMediaTransaction(root.firestore,async tx => {
    const order = await tx.get(root.collection('orders').doc(id));
    if (!order.exists || order.get('closed') || order.get('uid') !== uid ||
        (order.get('sessionId') && order.get('sessionId') !== session.id) ||
        (order.get('requiresCustomer') && order.get('customerId') !== session.customer) ||
        order.get('currency') !== session.currency || order.get('amount') !== session.amount_total) return;
    const key = order.get('slot') ?? order.get('currency')+'-'+order.get('credits');
    const slot = await tx.get(root.collection('slots').doc(key));
    if (slot.get('orderId') === id) tx.delete(slot.ref);
    tx.set(root,{pending:admin.firestore.FieldValue.arrayRemove(id)},{merge:true});
    tx.update(order.ref,{closed:'expired',sessionId:session.id});
  });
}

export const createCreditsCheckoutSession = onCall({region:'us-central1'}, async req => {
  if (!req.auth) throw new HttpsError('unauthenticated','Sign in to purchase credits');
  if (req.data?.expectedBuyerId !== undefined && req.data.expectedBuyerId !== req.auth.uid)
    throw new HttpsError('permission-denied','Account changed');
  return startCreditsPackage(getStripe(),req.auth.uid,req.data ?? {});
});


export const manageCreditSubscription = onCall({region:'us-central1'}, async req => {
  if (!req.auth) throw new HttpsError('unauthenticated','Sign in to manage your subscription');
  if (req.data?.expectedUserId !== undefined && req.data.expectedUserId !== req.auth.uid)
    throw new HttpsError('permission-denied','Account changed');
  const {action,plan,orderId} = req.data ?? {};
  if (!['start','status','cancel'].includes(action)) throw new HttpsError('invalid-argument','Unknown action');
  if (action === 'status' && req.data.accountDeletion === true) await checkCreditPackages(req.auth.uid);
  return manageCreditPlan(getStripe(),req.auth.uid,action,plan,orderId);
});

export async function confirmedCheckoutDetails(session: Stripe.Checkout.Session, uid: string) {
  const md = session.metadata;
  if (session.client_reference_id !== uid || md?.userId !== uid) throw new HttpsError('permission-denied','Checkout access denied');
  if (session.status !== 'complete' || session.payment_status !== 'paid' ||
      !['credits_purchase','credit_subscription'].includes(md.type)) {
    throw new HttpsError('failed-precondition','Checkout has no confirmed credit payment');
  }
  const ledger = admin.firestore().collection('users').doc(uid).collection('transactions');
  let receipt: FirebaseFirestore.DocumentSnapshot | undefined;
  if (md.type === 'credits_purchase' && session.mode === 'payment') {
    await settleCreditsShopSession(session);
    receipt = await ledger.doc(session.id).get();
    if (!receipt.exists && md.bookingVersion !== '2') {
      const legacy = await ledger.where('stripeSessionId','==',session.id).get();
      receipt = legacy.docs.find(row => row.get('type') === 'credit_purchase' && row.get('status') === 'completed');
    }
    if (receipt?.get('stripeSessionId') !== session.id) receipt = undefined;
  } else if (md.type === 'credit_subscription' && session.mode === 'subscription') {
    const invoice = typeof session.invoice === 'string' ? session.invoice : session.invoice?.id;
    const subscription = typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
    if (invoice && subscription) {
      receipt = await ledger.doc(invoice).get();
      if (receipt.get('stripeSubscriptionId') !== subscription || receipt.get('stripeInvoiceId') !== invoice) receipt = undefined;
    }
  }
  if (!receipt?.exists || receipt.get('type') !== 'credit_purchase' || receipt.get('status') !== 'completed') {
    throw new HttpsError('unavailable','Awaiting confirmed credit booking');
  }
  const refund = receipt.get('packageRefundStatus');
  if (refund === 'refunded' || refund === 'refund_review') return {packageRefundStatus:refund};
  return {credits:receipt.get('credits')*(receipt.get('creditUnit')==='cent'?1:10),amountTotal:session.amount_total,currency:session.currency};
}

// Liefert Checkout‑Details (Credits/Amount/Currency) nach Stripe‑Redirect
export const getCreditsCheckoutDetails = onCall({ region: 'us-central1' }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated','Sign in to view checkout');
  const sessionId = String((req.data as any)?.sessionId || '').trim();
  if (!sessionId) throw new HttpsError('invalid-argument', 'sessionId fehlt');
  try {
    const stripe = getStripe();
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    return await confirmedCheckoutDetails(session,req.auth!.uid);
  } catch (e: any) {
    if (e instanceof HttpsError) throw e;
    throw new HttpsError('internal', 'Stripe Fehler');
  }
});

// Webhook auf v1 wegen besserer Raw Body Support
export const stripeWebhook = functions
  .runWith({secrets:['HAUAU_STRIPE_CHECKOUT_SIGNING_SECRET']})
  .region('us-central1')
  .https.onRequest(async (req, res) => {
    const sig = req.headers['stripe-signature'] as string;
    const webhookSecret = signingSecret(process.env.HAUAU_STRIPE_CHECKOUT_SIGNING_SECRET,
      () => process.env.STRIPE_WEBHOOK_SECRET || functions.config().stripe?.webhook_secret);
    if (!webhookSecret) { res.status(500).send('Webhook Secret nicht konfiguriert'); return; }
    const stripe = getStripe();
    let event: Stripe.Event;
    try {
      // v1 hat rawBody automatisch
      event = stripe.webhooks.constructEvent((req as any).rawBody, sig, webhookSecret);
    } catch (err: any) {
      console.warn('Stripe webhook signature check failed');
      res.status(400).send('Invalid webhook signature');
      return;
    }
    if (event.account || !stripeModeMatches(event.livemode) || (event.data.object.object === 'checkout.session' &&
        !(await ownsStripeSession(event.data.object,stripe)))) {
      res.json({received:true}); return;
    }
    if ((event.type==='checkout.session.completed'||event.type==='checkout.session.expired')&&event.data.object.metadata?.type==='ghost_cash'){
      try {const {settleGhostCash}=await import('./ghostCash');await settleGhostCash(stripe,event.data.object);res.json({received:true});}
      catch {res.status(500).send('GHOST settlement pending');}return;
    }
    if ((event.type==='checkout.session.completed'||event.type==='checkout.session.expired')&&event.data.object.metadata?.type==='campaign_cart'){
      try {await settleCampaignCart(event.data.object,stripe);res.json({received:true});}
      catch {res.status(500).send('Cart settlement pending');}
      return;
    }
    try { await reconcileSaleEvent(event, stripe); await reconcileStorageEnd(stripe,event); }
    catch { res.status(500).send('Seller settlement pending'); return; }
    if (event.type === 'invoice.payment_succeeded') {
      try { await settleCreditSubscriptionInvoice(stripe, event.data.object); await settleStorageInvoice(stripe, event.data.object); }
      catch { res.status(500).send('Subscription invoice pending'); return; }
    }
    if (event.type === 'checkout.session.expired' && event.data.object.metadata?.type === 'credits_purchase') {
      try { await expireCreditsPackage(event.data.object); }
      catch { res.status(500).send('Package reconciliation pending'); return; }
    }
    if (event.type === 'checkout.session.expired' && event.data.object.metadata?.type === 'media_purchase') {
      try { await expireMediaCheckout(event.data.object); }
      catch { res.status(500).send('Media checkout cleanup pending'); return; }
    }
    if (event.type === 'checkout.session.completed' ||
        (event.type === 'checkout.session.async_payment_succeeded' && event.data.object.metadata?.type === 'credits_purchase')) {
      const session = event.data.object as Stripe.Checkout.Session;
      const md: any = session.metadata || {};
      if (md.type === 'storage_subscription') {
        // Recurring Premium is granted only by the paid invoice, never by checkout completion.
        if (session.mode === 'payment' && md.plan === 'year') {
          try { await settleStorageYear(stripe,session); } catch { res.status(500).send('Yearly storage payment pending'); return; }
        }
        res.json({received:true}); return;
      }
      if (md.type === 'hauau_promotion') {
        try { await settlePromotion(session); } catch { res.status(500).send('Promotion payment pending'); return; }
        res.json({received:true}); return;
      }
      if (md.type === 'media_purchase') {
        try {
          await handleMediaPurchaseWebhook(session);
        } catch {
          res.status(500).send('Media fulfillment pending');
          return;
        }
        res.json({ received: true });
        return;
      }
      try {
        await settleCreditsShopSession(session);
      } catch (error) {
        const invalid = error instanceof HttpsError && ['invalid-argument', 'failed-precondition'].includes(error.code);
        res.status(invalid ? 400 : 500).send(invalid ? 'Ungültige Credit-Bestellung' : 'Buchung ausstehend');
        return;
      }
    }
    res.json({ received: true });
  });

