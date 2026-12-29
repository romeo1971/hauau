import * as admin from 'firebase-admin';
import { https } from 'firebase-functions/v1';
import Stripe from 'stripe';
import { currentMediaCurrency,MediaOffer, mediaKey, runMediaTransaction } from './mediaPricing';
import {activeProjectId} from './config';
import { managedOriginal, releaseCheckoutFiles, stageCheckoutOriginal } from './mediaMoment';

import {digitalConsent, mediaMinimumFeeCents, mediaCommissionBps} from './marketWallet';
import {directSaleTerritories,MusicLicenseTerms,musicCheckoutOptions,musicPriceOptions,musicProductOptions} from './mediaMusicLicense';
import {DirectFeeReservation,reserveDirectFees,releaseDirectFees} from './mediaDirectFees';
import {assertSellerCanCharge,checkoutScope} from './mediaCheckoutScope';
import {mediaCardOptions} from './mediaCardAuthentication';
import type {purchaseContract} from './purchaseConfirmation';

export type StripeClient = () => Stripe;
export type CheckoutOrder = Omit<MediaOffer, 'avatar'> & {
  minimumFeeCents?: number; deliveryConsent?:ReturnType<typeof digitalConsent>; userId: string; orderKey: string; amount: number; managed: boolean; campaignId?:string; returnToLanding?:boolean;
  connectDestination?:string; commissionBps?:number; musicLicense?:MusicLicenseTerms|null;
  stripeAccount?:string;directFees?:DirectFeeReservation;
  started: number; expires: number; returnBase: string;
  legacySession?: boolean; requireCardChallenge?: boolean;
  sessionId?: string; prepared?: boolean; staged?: boolean; closing?: boolean; expired?: boolean; fulfilled?: boolean;
};
const db = () => admin.firestore();
export const orderRef = (key: string) => db().collection('mediaCheckoutOrders').doc(key);
const slotRef = (uid: string, key: string) => db().collection('mediaCheckoutReservations').doc(mediaKey([uid, key]));

// Older single-item orders have neither status flag until they settle. A
// comparison against false would miss exactly those still payable orders.
export async function openBuyerCheckouts(uid:string,tx?:FirebaseFirestore.Transaction) {
  const single=db().collection('mediaCheckoutOrders').where('userId','==',uid)
    .select('expired','fulfilled','expires','sessionId','stripeAccount');
  const carts=db().collection('campaignMediaOrders').where('uid','==',uid)
    .where('method','==','stripe').where('state','==','open')
    .select('expires','session','stripeAccount','state');
  const [orders,baskets]=await Promise.all([tx?tx.get(single):single.get(),tx?tx.get(carts):carts.get()]);
  return [...orders.docs.filter(row=>!row.get('expired')&&!row.get('fulfilled')),...baskets.docs];
}

// A failed staging request or lost provider response may leave no webhook.
// Reconcile strictly after expiry, without creating, cancelling or capturing.
export async function checkExpiredBuyerCheckouts(uid:string,client:StripeClient) {
  await checkExpiredCheckouts(await openBuyerCheckouts(uid),client);
}

export async function checkExpiredCheckouts(orders:FirebaseFirestore.DocumentSnapshot[],client:StripeClient) {
  for(const row of orders) {
    if(!row.exists||!row.updateTime||!row.createTime)continue;
    const version=row.updateTime;
    const single=row.ref.parent.id==='mediaCheckoutOrders';
    if(single?row.get('expired')||row.get('fulfilled'):row.get('state')!=='open')continue;
    // Legacy orders use the same 24-hour window as currentOrder.
    const expires=row.get('expires') ?? Math.floor(row.createTime.toMillis()/1000)+86400;
    const id=row.get(single?'sessionId':'session');
    if(!Number.isSafeInteger(expires)||expires*1000>Date.now())continue;
    const type=single?'media_purchase':'campaign_cart';
    const sessions=client().checkout.sessions,scope=checkoutScope(row.get('stripeAccount'));
    let found:Stripe.Checkout.Session|undefined;
    if(id)found=await sessions.retrieve(id,{},scope);
    else {
      for await(const candidate of sessions.list({created:{gte:expires-86405,lte:expires},limit:100},scope)){
        if(candidate.metadata?.orderKey===row.id){found=candidate;break;}
      }
    }
    if(found && (found.metadata?.type!==type||found.metadata.orderKey!==row.id||
        found.status!=='expired'||found.payment_status!=='unpaid'||id&&found.id!==id))continue;
    if(single){
      await markExpired(row.id,found?.id,undefined,row.updateTime);
      continue;
    }
    const stages=await db().runTransaction(async tx=>{
      const cart=await tx.get(row.ref);
      if(!cart.updateTime?.isEqual(version))return [];
      if(cart.get('directFees'))await releaseDirectFees(tx,row.id);
      tx.update(row.ref,{state:'expired',...(found&&{session:found.id})});
      return (cart.get('lines') as {externalOriginal?:boolean;stage:string}[]).filter(l=>!l.externalOriginal).map(l=>l.stage);
    });
    await Promise.all([...new Set(stages)].map(releaseCheckoutFiles));
  }
}

export class PendingCart extends Error {
  constructor(readonly cart:FirebaseFirestore.DocumentSnapshot){super('Pending card checkout');}
}

// Expiry ends the payment window, not a payment already made. Resolve the
// specific prior cart outside Firestore, then repeat all ownership checks.
export async function withCartCheck<T>(client:StripeClient,attempt:()=>Promise<T>):Promise<T>{
  const checked=new Set<string>();
  for(;;){
    try{return await attempt();}
    catch(error){
      if(!(error instanceof PendingCart))throw error;
      const {cart}=error;
      if(checked.has(cart.id))throw new https.HttpsError('failed-precondition','Diese Kartenzahlung wird noch geprüft.');
      checked.add(cart.id);
      await (await import('./campaignCart')).reconcileBuyerCart(cart,client());
    }
  }
}

export async function currentOrder(tx: FirebaseFirestore.Transaction, uid: string, offer: MediaOffer) {
  const cartLock=await tx.get(db().collection('campaignBuyerReservations').doc(mediaKey([uid,offer.key])));
  if(cartLock.exists){
    const cart=await tx.get(db().collection('campaignMediaOrders').doc(cartLock.get('order')));
    if(cart.get('state')==='open'){
      if(cart.get('uid')===uid&&cart.get('method')==='stripe'&&cart.get('expires')<=Date.now()/1000)
        throw new PendingCart(cart);
      throw new https.HttpsError('failed-precondition','Für diese Datei ist ein Warenkorb-Checkout offen.');
    }
    if(cart.get('state')==='review'&&cart.get('refundStatus')!=='succeeded')
      throw new https.HttpsError('failed-precondition','Diese Kartenzahlung wird noch geprüft.');
  }
  const slot = await tx.get(slotRef(uid, offer.key));
  if (slot.exists) {
    const order = (await tx.get(orderRef(slot.get('orderKey')))).data() as CheckoutOrder | undefined;
    return order && !order.expired && !order.fulfilled ? order : null;
  }
  // Earlier versions had no per-buyer reservation. Drain any still-open
  // orders for this exact asset before allowing a new payment method.
  const matches = await tx.get(db().collection('mediaCheckoutOrders').where('userId','==',uid)
    .where('avatarId','==',offer.avatarId).where('mediaType','==',offer.mediaType)
    .where('documentId','==',offer.documentId));
  const legacy = matches.docs.find(doc => (!doc.get('started') || doc.get('legacySession')) &&
    !doc.get('expired') && !doc.get('fulfilled'));
  if (!legacy) return null;
  const started = Math.floor(legacy.createTime.toMillis()/1000);
  const fields = {orderKey:legacy.id, legacySession:true, closing:true, prepared:true,
    started, expires:started+24*3600};
  tx.update(legacy.ref, fields);
  return {...legacy.data(), ...fields} as CheckoutOrder;
}

export async function reserveOrder(tx: FirebaseFirestore.Transaction, uid: string, offer: MediaOffer, amount: number, campaignEndsAt: number | undefined, campaignId:string|undefined, deliveryConsent:ReturnType<typeof digitalConsent>, returnToLanding:boolean, connect:{stripeAccount:string;musicLicense:MusicLicenseTerms|null;contractSnapshot:ReturnType<typeof purchaseContract>},returnOrigin?:string): Promise<CheckoutOrder> {
  const {avatar, ...snapshot} = offer;
  const started = Math.floor(Date.now() / 1000);
  const expires = campaignEndsAt === undefined ? started + 86400 : Math.min(started + 86400, Math.floor(campaignEndsAt / 1000));
  // Stripe requires at least 30 minutes for a new hosted card checkout. An
  // existing shorter-lived checkout can still be resumed until its deadline.
  if (expires <= started + 1800) throw new https.HttpsError('failed-precondition','The offer ends in less than 30 minutes. You can still pay with credits.', {reason:'card_window'});
  const orderKey = mediaKey([uid, offer.key, db().collection('mediaCheckoutOrders').doc().id]);
  const directFees=await reserveDirectFees(tx,{orderKey,sellerId:offer.sellerId,account:connect.stripeAccount,currency:offer.currency,
    lines:[{id:'single',amountMinor:amount,...(connect.musicLicense&&{musicLicense:connect.musicLicense})}]});
  const order = {...snapshot, minimumFeeCents:mediaMinimumFeeCents,...connect,directFees,commissionBps:mediaCommissionBps, userId:uid, orderKey, amount, managed:managedOriginal(offer),
    started, expires, requireCardChallenge:true, returnBase:returnOrigin || process.env.APP_URL || 'https://'+activeProjectId()+'.web.app',
    ...(campaignId && {campaignId}), ...(campaignId && returnToLanding && {returnToLanding:true}), ...(deliveryConsent && {deliveryConsent})};
  tx.create(orderRef(orderKey), {...order, createdAt:admin.firestore.FieldValue.serverTimestamp()});
  tx.set(slotRef(uid, offer.key), {orderKey});
  return order;
}

export async function prepareOrder(order: CheckoutOrder) {
  if (order.prepared) return;
  const staged = await stageCheckoutOriginal(order, order.orderKey);
  const open = await runMediaTransaction(db(), async tx => {
    const ref = orderRef(order.orderKey);
    const current = (await tx.get(ref)).data()!;
    if (current.closing || current.expired || current.fulfilled) return false;
    tx.update(ref, {prepared:true, staged});
    return true;
  });
  if (!open) {
    // Another invocation may have prepared this same order before it closed.
    // Paid orders retain staged content until fulfillment confirms delivery.
    const current = (await orderRef(order.orderKey).get()).data()!;
    if (staged && current.expired) await releaseCheckoutFiles(order.orderKey);
    throw new https.HttpsError('aborted', 'Checkout changed');
  }
}

function params(order: CheckoutOrder): Stripe.Checkout.SessionCreateParams {
  const {avatarId,mediaId,mediaName,mediaType,mediaUrl,documentId,orderKey} = order;
  const landing=order.returnToLanding && order.campaignId ? order.returnBase+'/promotion.html?campaign='+encodeURIComponent(order.campaignId) : null;
  const ref=order.stripeAccount?'&order='+orderKey:'';
  return {...musicCheckoutOptions(order.musicLicense,order.stripeAccount),...(directSaleTerritories(order.musicRights)&&{billing_address_collection:'required'}),mode:'payment', payment_method_types:['card'], expires_at:order.expires,
    ...(order.requireCardChallenge&&mediaCardOptions),
    ...(order.directFees&&{payment_intent_data:{...(order.requireCardChallenge&&mediaCardOptions.payment_intent_data),application_fee_amount:order.directFees.applicationFeeAmount},invoice_creation:{enabled:true},adaptive_pricing:{enabled:false}}),
    line_items:[{quantity:1,price_data:{...musicPriceOptions(order.musicLicense),currency:order.currency,unit_amount:order.amount,
      product_data:{...musicProductOptions(order.musicLicense),name:mediaName,description:'Type: '+mediaType}}}],
    success_url:landing?landing+'&media_session={CHECKOUT_SESSION_ID}'+ref:`${order.returnBase}/stripe_success.html?avatarId=${encodeURIComponent(avatarId)}&mediaId=${encodeURIComponent(mediaId)}&mediaName=${encodeURIComponent(mediaName)}&session_id={CHECKOUT_SESSION_ID}${ref}`,
    cancel_url:landing?landing+'&cancelled=true':order.returnBase+'/stripe_success.html?cancelled=true',
    metadata:{type:'media_purchase',userId:order.userId,avatarId,mediaId,documentId,mediaType,
      mediaName:mediaName.slice(0,500),mediaUrl:!order.musicLicense && mediaUrl.length <= 500 ? mediaUrl : '',orderKey}};
}

// If the creating process died before recording Stripe's response, retry the
// immutable request. Past its creation window, look up that single attempt,
// including a payment whose completion webhook has not arrived yet.
export async function stripeSession(order: CheckoutOrder, stripe: Stripe) {
  const sessions = stripe.checkout.sessions;
  const scope=checkoutScope(order.stripeAccount);
  if(!!order.directFees!==!!order.stripeAccount)throw Error('Incomplete direct charge reservation');
  if (order.sessionId) return sessions.retrieve(order.sessionId,{},scope);
  let session: Stripe.Checkout.Session | undefined;
  const platformOrder=!order.directFees&&!order.stripeAccount;
  const retiredCurrency=!currentMediaCurrency(order.currency);
  if (platformOrder || order.legacySession || retiredCurrency || Math.floor(Date.now()/1000) + 1800 >= order.expires) {
    for await (const s of sessions.list({created:{gte:order.started-5,lte:order.expires},limit:100},scope)) {
      if (s.metadata?.orderKey === order.orderKey) {session = s; break;}
    }
    const safeAfter = order.legacySession||platformOrder||retiredCurrency ? order.started+300 : order.expires;
    if (!session && Date.now()/1000 < safeAfter) {
      throw new https.HttpsError('unavailable', 'Verifying checkout expiration');
    }
    if (!session) return null;
  } else {
    if(order.stripeAccount)await assertSellerCanCharge(stripe,order.stripeAccount,order.sellerId);
    session = await sessions.create(params(order), {...scope,idempotencyKey:order.orderKey});
  }
  await orderRef(order.orderKey).update({sessionId:session.id});
  return session;
}

export async function markExpired(key: string, expectedSession?: string,
    reason?: 'card_authorization_declined'|'seller_tax_review', checkedVersion?:FirebaseFirestore.Timestamp) {
  const release = await runMediaTransaction(db(), async tx => {
    const ref = orderRef(key);
    const snapshot = await tx.get(ref);
    // A session binding or settlement may have arrived during provider lookup.
    if (checkedVersion && !snapshot.updateTime?.isEqual(checkedVersion)) return false;
    const order = snapshot.data();
    if (!order || order.fulfilled || (expectedSession && order.sessionId && expectedSession !== order.sessionId)) return false;
    const outcome = reason && expectedSession
      ? await tx.get(db().collection('users').doc(order.userId).collection('transactions').doc(expectedSession))
      : null;
    if (outcome?.exists && (outcome.get('type') !== 'media_payment_declined' || outcome.get('orderKey') !== key)) {
      throw Error('Checkout already has a different buyer outcome');
    }
    if(order.directFees)await releaseDirectFees(tx,key);
    if (outcome && !outcome.exists) {
      // The buyer's checkout listener also receives declines. Only completed
      // ledger entries have an amount, invoice data and a booking timestamp.
      tx.create(outcome.ref, {
        type:'media_payment_declined', status:reason, orderKey:key, stripeSessionId:expectedSession,
        userId:order.userId, resolvedAt:admin.firestore.FieldValue.serverTimestamp(),
      });
    }
    tx.update(ref, {expired:true, ...(reason && {reason}), ...(expectedSession ? {sessionId:expectedSession} : {})});
    return order.managed === true;
  });
  if (release) await releaseCheckoutFiles(key);
}

// Free/credit purchases and price changes use the same Stripe close path.
// Once 'closing' is set, no invocation may return this checkout URL anymore.
export async function closeOrder(key: string, client: StripeClient,
    fulfill: (session: Stripe.Checkout.Session,account?:string) => Promise<void>) {
  const order = await runMediaTransaction(db(), async tx => {
    const ref = orderRef(key);
    const current = (await tx.get(ref)).data() as CheckoutOrder;
    if (current.expired || current.fulfilled) return null;
    if (!current.prepared) {
      if(current.directFees)await releaseDirectFees(tx,key);
      tx.update(ref, {closing:true, expired:true});
      return null;
    }
    tx.update(ref, {closing:true});
    return current;
  });
  if (!order) {
    const state = (await orderRef(key).get()).data()!;
    if (state.expired && state.managed) await releaseCheckoutFiles(key);
    return;
  }
  const stripe = client();
  let session = await stripeSession(order, stripe);
  if (session?.status==='complete' && order.requireCardChallenge){
    await fulfill(session,order.stripeAccount);
    return;
  }
  if (session && session.status !== 'expired' && session.payment_status !== 'paid') {
    try { session = await stripe.checkout.sessions.expire(session.id,{},checkoutScope(order.stripeAccount)); }
    catch (error) {
      session = await stripe.checkout.sessions.retrieve(session.id,{},checkoutScope(order.stripeAccount));
      if(session.status==='complete' && order.requireCardChallenge){await fulfill(session,order.stripeAccount);return;}
      if (session.status !== 'expired' && session.payment_status !== 'paid') throw error;
    }
  }
  if (session?.payment_status === 'paid') {await fulfill(session,order.stripeAccount); return;}
  if (session && session.status !== 'expired') throw new https.HttpsError('unavailable', 'Checkout pending');
  await markExpired(key, session?.id);
}
