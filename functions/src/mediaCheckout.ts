import {accountDeletionPending} from './stripeAccountOwner';
import {assertAvatarViewer} from './avatarAccess';
import {authenticateMediaCheckout} from './mediaCardAuthentication';
import {bookMediaSale, digitalConsent} from './marketWallet';
import {invoiceBasis} from './invoiceBasis';
import * as functions from 'firebase-functions/v1';
import {revokedPurchase} from './mediaBuyerAccess';
import Stripe from 'stripe';
import * as admin from 'firebase-admin';
import {settleCampaignCart} from './campaignCart';
import { checkMediaQuote,currentMediaCurrency,mediaCurrency,historicalMatch, legacyOwnership, MediaOffer, mediaKey, readMediaOffer, readMediaSource, requireGalleryMedia, requireSingleOffer, runMediaTransaction, scopedReceipt, stripeUnitAmount } from './mediaPricing';
import { copyPurchasedAsset, invoicePreviewPath, managedOriginal,missingPaidOriginal,purchasedMoment, releaseCheckoutFiles, sourcePath } from './mediaMoment';
import { closeOrder, currentOrder, markExpired, orderRef, prepareOrder, reserveOrder, stripeSession, StripeClient, withCartCheck } from './mediaCheckoutReservation';
import { publishedItems, requireReadySeller } from './mediaTimeline';
import {quotedSeller} from './sellerDisclosure';
import {confirmationId,confirmedOrderAddress,purchaseContract,queueSingleConfirmation} from './purchaseConfirmation';
import {campaignAccess,campaignRef} from './campaignOffers';
import { storageObjectPath } from './mediaDeletion';
import { refundDuplicate,refundMusicCheckout,refundInProgress } from './mediaDuplicatePayment';
import {appOrigin} from './sellerOnboarding';
import {reconcileSaleEvent} from './mediaSettlementAdjustments';
import {checkDirectSaleCountry,directSaleTerritories,needsMusicTariff,permitsMusicSample,quoteMusicLicense,settleMusicLicense} from './mediaMusicLicense';
import {checkoutScope,matchesCheckoutScope,sellerCheckoutAccount} from './mediaCheckoutScope';
import {settleDirectFees,consumeDirectFees,releaseDirectFees,DirectFeeSettlement} from './mediaDirectFees';
import {ownsStripeSession, stripeKey, stripeModeMatches} from './stripeEnvironment';

// Stripe nur initialisieren wenn Secret Key vorhanden
export const getMediaStripe = (testOnly = false) => {
  return new Stripe(stripeKey(testOnly));
};

/**
 * Cloud Function: Stripe Checkout Session für Media-Kauf
 */
export const createMediaCheckoutSession = functions
  .region('us-central1')
  .https.onCall(async (data: any, context: functions.https.CallableContext) => {
    if (!context.auth || context.auth.token?.firebase?.sign_in_provider === 'anonymous') {
      throw new functions.https.HttpsError('unauthenticated', 'Nutzer muss angemeldet sein');
    }

    if (data?.expectedBuyerId !== undefined && data.expectedBuyerId !== context.auth.uid)
      throw new functions.https.HttpsError('permission-denied', 'Account changed');
    return startMediaCheckout(context.auth.uid, data, getMediaStripe,confirmedOrderAddress(context.auth.token),
      context.rawRequest?.get?.('origin'));
  });

// Older return links have no buyer binding on this device. Only confirm
// a relationship with the caller's own order or ledger, without touching Stripe.
export const verifyMediaCheckoutReturn = functions.region('us-central1').https.onCall(async (data,context)=>{
  const uid=context.auth?.uid, id=data?.sessionId;
  if(!uid || context.auth?.token?.firebase?.sign_in_provider==='anonymous' || data?.expectedBuyerId!==uid)
    throw new functions.https.HttpsError('permission-denied','Account changed');
  if(typeof id!=='string' || !/^cs_[A-Za-z0-9_]{1,250}$/.test(id))
    throw new functions.https.HttpsError('invalid-argument','Invalid checkout');
  const db=admin.firestore();
  const owned=await db.runTransaction(async tx=>{
    if(await accountDeletionPending(tx,uid))return false;
    const receipt=await tx.get(db.collection('users').doc(uid).collection('transactions').doc(id));
    if(receipt.exists)return receipt.get('stripeSessionId')===id &&
      (receipt.get('userId')==null || receipt.get('userId')===uid) &&
      ['media_purchase','media_payment_declined','media_purchase_duplicate','media_purchase_refund'].includes(receipt.get('type'));
    const orders=await tx.get(db.collection('mediaCheckoutOrders').where('sessionId','==',id)
      .where('userId','==',uid).select('expired').limit(1));
    return !orders.empty && !orders.docs[0].get('expired');
  },{readOnly:true});
  return {owned};
});

// An unpaid order created before music-rights classification may still point to
// a staged older file. Check the original it will actually deliver.
async function mayDeliverEarlierSingle(tx:FirebaseFirestore.Transaction,saved:FirebaseFirestore.DocumentData,known?:MediaOffer) {
  try {
    const offer=known??await readMediaOffer(tx,saved,'historical');
    if(!saved.sourceCreatedAt||offer.sellerId!==saved.sellerId||
       (offer.sourceIdentityUrl ?? offer.mediaUrl)!==(saved.sourceIdentityUrl ?? saved.mediaUrl)||
       !offer.sourceCreatedAt.isEqual(saved.sourceCreatedAt)||!await permitsMusicSample(offer))return false;
    if(!saved.staged)return true;
    const path=sourcePath(offer,offer.mediaUrl);
    if(!path)return false;
    const bucket=admin.storage().bucket();
    const [[current],[staged]]=await Promise.all([bucket.file(path).getMetadata(),
      bucket.file('protectedMediaCheckout/'+saved.orderKey+'/original').getMetadata()]);
    return !!current.md5Hash&&current.md5Hash===staged.md5Hash&&current.size===staged.size&&
      await permitsMusicSample(offer,String(current.generation));
  } catch(error) {
    const code=(error as {code?:string|number}).code;
    if(code===404||['not-found','failed-precondition','invalid-argument'].includes(String(code)))return false;
    throw error;
  }
}

// A refund may still be pending after the duplicate receipt was committed.
// Only the interactive return can use that receipt. The Stripe webhook must
// keep failing and retrying until the refund has actually been reconciled.
async function settleReturnedSession(uid:string, session:Stripe.Checkout.Session, client:StripeClient, account?:string) {
  try {
    await handleMediaPurchaseWebhook(session, admin, client, account);
  } catch (error) {
    const receipt = await admin.firestore().collection('users').doc(uid)
      .collection('transactions').doc(session.id).get();
    if (receipt.get('type') !== 'media_purchase_duplicate' || receipt.get('userId') !== uid ||
        receipt.get('stripeSessionId') !== session.id || !matchesCheckoutScope(receipt.data(), account)) throw error;
  }
}

export async function startMediaCheckout(uid: string, data: any, client: StripeClient,orderEmail?:string,origin?:string) {
  const db = admin.firestore();
  for (let attempt = 0; attempt < 5; attempt++) {
    const action = await withCartCheck(client,()=>runMediaTransaction(db, async tx => {
      const {offer,medium} = await readMediaSource(tx,data ?? {});
      const promoted=await campaignAccess(tx,data.campaignId,offer);
      if (data.campaignId && !promoted) throw new functions.https.HttpsError('failed-precondition','Kampagnenangebot nicht verfügbar.');
      // Check the gallery tier below only for new reservations. A genuine
      // in-flight Stripe payment can still be recovered after Premium ends.
      if (offer.sellerId !== uid && !promoted && !(await publishedItems(tx, uid, offer.avatar, data, offer, undefined, 'reserved')).length) {
        throw new functions.https.HttpsError('permission-denied', 'Media is not published');
      }
      const purchases = db.collection('users').doc(uid).collection('purchased_media');
      const [receipt, legacy] = await Promise.all([scopedReceipt(tx, purchases, offer.key, offer.documentId, offer.sourceCreated,
        [offer.mediaUrl, ...offer.historicalUrls], offer.sourceCreatedAt), tx.get(purchases.doc(offer.mediaId))]);
      if (receipt.exists || await legacyOwnership(tx, legacy, offer, true)) {
        const paidSession = receipt.data()?.stripeSessionId;
        if (paidSession) return {paid:paidSession as string} as const;
        throw new functions.https.HttpsError('already-exists', 'Media already purchased');
      }
      requireSingleOffer(offer);
      if(!currentMediaCurrency(offer.currency)){
        const old=await currentOrder(tx,uid,offer);
        if(old){tx.update(orderRef(old.orderKey),{closing:true});return {close:old.orderKey} as const;}
      }
      checkMediaQuote(offer, data.amount, data.currency);
      if(uid===offer.sellerId) throw new functions.https.HttpsError('failed-precondition','Keine Eigenkäufe.');
      const seller=(await tx.get(db.collection('users').doc(offer.sellerId))).data();
      requireReadySeller(seller,offer);
      const consent=digitalConsent(data,quotedSeller(seller,data.sellerRevision));
      const amount = stripeUnitAmount(offer, offer.currency==='eur'&&(promoted||needsMusicTariff(offer.musicRights?.kind)||directSaleTerritories(offer.musicRights)) ? 50 : 200);
      if (promoted) await assertAvatarViewer(tx, offer.avatar, uid);
      const campaignEndsAt = promoted ? (await tx.get(campaignRef(data.campaignId))).get('end') as number : undefined;
      if (await accountDeletionPending(tx,uid)) throw new functions.https.HttpsError('failed-precondition','Account unavailable');
      const active = await currentOrder(tx, uid, offer);
      if (!active) {
        await requireGalleryMedia(tx,medium);
        const musicLicense=await quoteMusicLicense(tx,[offer],{buyerId:uid,grossCents:offer.cents,currency:offer.currency,method:'stripe',bundle:false,sellerAccount:seller!.stripeConnectAccountId});
        if(!managedOriginal(offer))throw new functions.https.HttpsError('failed-precondition',missingPaidOriginal);
        const order=await reserveOrder(tx,uid,offer,amount,campaignEndsAt,promoted?data.campaignId:undefined,consent,data.returnToLanding===true,
          {stripeAccount:sellerCheckoutAccount(seller),musicLicense,contractSnapshot:purchaseContract(orderEmail)},
          typeof data.origin==='string'?appOrigin(data.origin,origin,'mediaCheckout'):undefined);
        return {open:order} as const;
      }
      if (active.campaignId !== (promoted ? data.campaignId : undefined) || !!active.returnToLanding !== (promoted && data.returnToLanding===true) ||
          (!active.requireCardChallenge || !active.directFees||active.stripeAccount!==seller?.stripeDirectChargeAccountId) ||
          (!('musicLicense' in active)&&!await mayDeliverEarlierSingle(tx,active,offer)) || active.musicRights?.receiptId!==offer.musicRights?.receiptId ||
          (campaignEndsAt !== undefined && active.expires > Math.floor(campaignEndsAt / 1000)) || active.deliveryConsent?.seller?.revision!==consent.seller.revision || active.closing || active.amount !== amount || active.currency !== offer.currency ||
          (active.sourceIdentityUrl ?? active.mediaUrl) !== (offer.sourceIdentityUrl ?? offer.mediaUrl) || active.sourceCreated !== offer.sourceCreated ||
          (active.sourceCreatedAt && !offer.sourceCreatedAt.isEqual(active.sourceCreatedAt)) ||
          active.mediaId !== offer.mediaId || active.sellerId !== offer.sellerId) {
        tx.update(orderRef(active.orderKey), {closing:true});
        return {close:active.orderKey} as const;
      }
      return {open:active} as const;
    }));
    if (action.paid) return {sessionId:action.paid, url:null, alreadyPaid:true, orderKey:null};
    if (action.close) {
      await closeOrder(action.close, client, (session,account) => handleMediaPurchaseWebhook(session, admin, client,account));
      continue;
    }
    const order = action.open!;
    await prepareOrder(order);
    const session = await stripeSession(order, client());
    if (!session || session.status === 'expired') {
      await markExpired(order.orderKey, session?.id);
      continue;
    }
    if (session.payment_status === 'paid' || order.requireCardChallenge && session.status==='complete') {
      await settleReturnedSession(uid, session, client, order.stripeAccount);
      const completed=await orderRef(order.orderKey).get();
      if(completed.get('expired')&&completed.get('reason')==='seller_tax_review')throw new functions.https.HttpsError('failed-precondition',
        'Für dieses Rechnungsland oder diese Steuerangaben ist der Download nicht verfügbar.',{reason:'seller_tax_review'});
      if(completed.get('expired'))throw new functions.https.HttpsError('failed-precondition',
        'Für diesen Kauf ist eine interaktive Kartenfreigabe deiner Bank erforderlich.',{reason:'card_authentication'});
      const refundState=completed.get('musicRefundState');
      if(refundState)throw new functions.https.HttpsError('failed-precondition',
        refundState==='refunded'?'Die Zahlung wurde vollständig erstattet.':'Die Erstattung deiner Zahlung wird bearbeitet.',{reason:'music_refund',status:refundState});
      if(!completed.get('fulfilled'))throw new functions.https.HttpsError('unavailable','Zahlung wird bestätigt.');
      return {sessionId:session.id, url:null, alreadyPaid:true, orderKey:order.orderKey};
    }
    const state = (await orderRef(order.orderKey).get()).data()!;
    if (state.closing || state.expired || state.fulfilled || !session.url) {
      throw new functions.https.HttpsError('aborted', 'Checkout changed');
    }
    return {sessionId:session.id, url:session.url, alreadyPaid:false, orderKey:order.orderKey};
  }
  throw new functions.https.HttpsError('aborted', 'Checkout changed, please retry');
}

export async function cancelReservedCheckout(uid: string, data: any, client: StripeClient) {
  if (typeof data?.orderKey !== 'string' || !/^[a-f0-9]{64}$/.test(data.orderKey)) {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid checkout');
  }
  const order = orderRef(data.orderKey);
  const row = (await order.get()).data();
  if (!row || row.userId !== uid || !data.sessionId || row.sessionId !== data.sessionId) {
    throw new functions.https.HttpsError('permission-denied', 'Unknown checkout');
  }
  await closeOrder(order.id, client, (session,account) => settleReturnedSession(uid, session, client, account));
  const final = (await order.get()).data();
  if (!final || final.userId !== uid || final.sessionId !== data.sessionId) {
    throw new functions.https.HttpsError('permission-denied', 'Checkout changed');
  }
  if (final.duplicate === true) return {paid:false, duplicate:true};
  return {paid:final.fulfilled === true && final.duplicate !== true && !final.musicRefundState,
    ...(final.expired && ['card_authorization_declined','seller_tax_review'].includes(final.reason) && {reason:final.reason})};
}

export const cancelMediaCheckout = functions.region('us-central1').https.onCall((data, context) => {
  if (!context.auth) throw new functions.https.HttpsError('unauthenticated', 'Sign in required');
  return cancelReservedCheckout(context.auth.uid, data, getMediaStripe);
});

/**
 * Webhook-Handler für Media-Kauf (optional)
 */
export const mediaCheckoutWebhook = functions
  .region('us-central1')
  .https.onRequest(async (req: functions.https.Request, res: functions.Response<any>) => {
    const sig = req.headers['stripe-signature'] as string;
    const webhookSecret = (process.env.STRIPE_WEBHOOK_SECRET || functions.config().stripe?.webhook_secret || '').trim();
    if (!webhookSecret) {
      res.status(500).send('Webhook Secret nicht konfiguriert');
      return;
    }

    const stripe = getMediaStripe();
    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(req.rawBody, sig, webhookSecret);
    } catch (err: any) {
      res.status(400).send(`Webhook Error: ${err.message}`);
      return;
    }

    if (event.account || !stripeModeMatches(event.livemode) ||
        (event.data.object.object === 'checkout.session' && !(await ownsStripeSession(event.data.object,stripe)))) {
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
    try { await reconcileSaleEvent(event, stripe); }
    catch { res.status(500).send('Seller settlement pending'); return; }
    if ((event.type === 'checkout.session.completed' || event.type === 'checkout.session.expired') && event.data.object.metadata?.type === 'media_purchase') {
      try {
        if (event.type === 'checkout.session.expired') await expireMediaCheckout(event.data.object);
        else await handleMediaPurchaseWebhook(event.data.object);
      } catch {
        res.status(500).send('Media fulfillment pending');
        return;
      }
    }
    res.json({ received: true });
  });

export async function expireMediaCheckout(session: Stripe.Checkout.Session,account?:string) {
  const md = session.metadata;
  if (session.status !== 'expired' || !md?.orderKey || !/^[a-f0-9]{64}$/.test(md.orderKey)) return;
  const state = await orderRef(md.orderKey).get();
  if (state.exists && matchesCheckoutScope(state.data(),account)&&(!account||state.get('sessionId')===session.id)&&state.get('userId') === md.userId) await markExpired(md.orderKey, session.id);
}

export async function handleMediaPurchaseWebhook(session: Stripe.Checkout.Session, firebase = admin,
    client: StripeClient = getMediaStripe,account?:string) {
  if (session.payment_status !== 'paid' && session.status!=='complete') return;
  const md = session.metadata;
  if (!md?.userId || !md.avatarId || !md.mediaId || !md.mediaType) throw new Error('Incomplete paid session');
  const db = firebase.firestore();
  const buyer = db.collection('users').doc(md.userId);
  const txRef = buyer.collection('transactions').doc(session.id);
  const moment = buyer.collection('moments').doc(session.id);
  const currency = (session.currency ?? 'eur').toLowerCase();
  const amount = (session.amount_total ?? 0) * (currency === 'jpy' ? 100 : 1);
  const order = md.orderKey ? db.collection('mediaCheckoutOrders').doc(md.orderKey) : null;
  // Stripe can attach the balance transaction after checkout completes. Retry the
  // webhook when it is pending. Never estimate the seller's processing fee.
  const snapshot = order ? await order.get() : undefined;
  if(!matchesCheckoutScope(snapshot?.data(),account)||account&&snapshot?.get('sessionId')!==session.id)return;
  const scope=checkoutScope(account);
  if(snapshot?.get('requireCardChallenge')&&snapshot.get('fulfilled')&&
      snapshot.get('sessionId')===session.id&&session.status==='complete'&&session.payment_status!=='paid'){
    const paid=await client().checkout.sessions.retrieve(session.id,{},scope);
    if(paid.id!==session.id||paid.metadata?.orderKey!==md.orderKey||paid.metadata?.type!=='media_purchase'||
        paid.payment_status!=='paid'||paid.currency!==currency||paid.amount_total!==session.amount_total)
      throw Error('Awaiting matching paid media checkout for completion');
    session=paid;
  }
  if(snapshot?.get('requireCardChallenge') && !snapshot.get('fulfilled')){
    if(snapshot.get('sessionId')!==session.id || snapshot.get('userId')!==md.userId ||
        snapshot.get('avatarId')!==md.avatarId || snapshot.get('mediaId')!==md.mediaId)throw Error('Mismatched media authorization');
    const license=snapshot.get('musicLicense'),directCountries=directSaleTerritories(snapshot.get('musicRights'));
    let reason:'card_authorization_declined'|'seller_tax_review'='card_authorization_declined';
    const result=await authenticateMediaCheckout(client(),session,{orderKey:snapshot.id,amount:snapshot.get('amount'),
      currency:snapshot.get('currency'),account},license?.schema==='society-download-v1'||directCountries?async at=>{
        try{
          checkDirectSaleCountry(directCountries,session.customer_details?.address?.country);
          settleMusicLicense(license,{...session,payment_status:'paid'},at,account);
        }
        catch(error){reason='seller_tax_review';throw error;}
      }:undefined);
    if(result==='declined'){await markExpired(snapshot.id,session.id,reason);return;}
    if(result!=='paid')throw Error('Pending bank authorization');
    if(session.payment_status!=='paid')session=await client().checkout.sessions.retrieve(session.id,{},scope);
    if(session.payment_status!=='paid')throw Error('Awaiting paid checkout after capture');
  }
  if(session.payment_status!=='paid')return;
  const intent = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
  let paymentDate=Date.now();
  let confirmedPaymentDate:number|undefined;
  let settlement: {gross:number; stripeFee:number; balanceTransaction:string; chargeId:string;chargeCurrency:string;exchangeRate:number|null} | undefined;
  let directSettlement:DirectFeeSettlement|undefined;
  if(snapshot?.get('deliveryConsent') && !snapshot.get('fulfilled')){
    if(!intent)throw Error('Missing media payment intent');
    const payment=await client().paymentIntents.retrieve(intent,{expand:['latest_charge.balance_transaction']},scope);
    const charge=payment.latest_charge;
    const balance=charge && typeof charge==='object' ? charge.balance_transaction : null;
    if(!charge || typeof charge==='string' || !balance || typeof balance==='string' || !account&&balance.currency!=='eur' ||
        !charge.paid || charge.amount!==session.amount_total || charge.currency!==currency)
      throw Error('Awaiting confirmed EUR settlement');
    if(Number.isSafeInteger(charge.created))paymentDate=confirmedPaymentDate=charge.created*1000;
    settlement={gross:balance.amount,stripeFee:balance.fee,balanceTransaction:balance.id,chargeId:charge.id,
      chargeCurrency:charge.currency,exchangeRate:balance.exchange_rate??null};
    if(account){
      try{
        const music=settleMusicLicense(snapshot.get('musicLicense'),session,confirmedPaymentDate,account);
        directSettlement=await settleDirectFees(client(),snapshot.get('directFees'),charge,balance,music);
      }catch(error){if((error as {details?:{reason?:string}}).details?.reason!=='music_review')throw error;}
    }
  }
  const result = await runMediaTransaction(db, async tx => {
    const saved = order ? (await tx.get(order)).data() : undefined;
    if (!matchesCheckoutScope(saved,account)||order && (!saved || saved.userId !== md.userId || saved.avatarId !== md.avatarId ||
        saved.mediaId !== md.mediaId || saved.mediaType !== md.mediaType ||
        (saved.sessionId && saved.sessionId !== session.id) ||
        saved.amount !== session.amount_total || saved.currency !== currency)) throw new Error('Paid checkout differs from stored order');
    const documentId = saved?.documentId ?? md.documentId ?? md.mediaId;
    const asset = {avatarId:md.avatarId, mediaId:md.mediaId, mediaType:md.mediaType, documentId,
      mediaUrl:saved?.mediaUrl ?? md.mediaUrl ?? '', mediaName:saved?.mediaName ?? md.mediaName ?? 'Media',
      ...(saved?.sourceCreatedAt && {sourceCreatedAt:saved.sourceCreatedAt}),
      thumbUrl:saved?.thumbUrl ?? null, tags:saved?.tags ?? [], sellerId:saved?.sellerId ?? null,explicitContent:saved?.explicitContent===true,
      price:amount / 100, currency};
    const staged = saved?.staged ? md.orderKey : undefined;
    const gateway=saved?.musicLicense?new URL('/promotion.html',saved.returnBase).toString()+'?order='+md.orderKey+'&file=0':null;
    const delivery=gateway?{...asset,mediaUrl:gateway,thumbUrl:null}:asset;
    // A delayed charge can still require settlement after the buyer has left.
    // Keep its evidence without reopening the personal library.
    const [previous,erasure] = await tx.getAll(txRef,db.collection('accountErasures').doc(md.userId));
    const erased=erasure.get('erasePersonalData')===true;
    if (previous.exists) {
      if(previous.get('type')==='media_purchase_refund'&&previous.get('reason')==='music_review')return {musicRefund:true,staged} as const;
      if (previous.get('type') === 'media_purchase_duplicate') return {duplicate:true, staged} as const;
      if (previous.get('type') !== 'media_purchase' || previous.get('stripeSessionId') !== session.id) {
        throw new Error('Unrecognized existing payment ledger');
      }
      const existingMoment = await tx.get(moment);
      if (order) tx.update(order, {fulfilled:true, sessionId:session.id});
      if(erased)return {staged};
      if(gateway)return {};
      if(saved?.buyerAccessRevoked)return {staged};
      return {asset:existingMoment.data()?.copyPending ? asset : undefined, staged} as const;
    }
    const purchases = buyer.collection('purchased_media');
    const owned = await scopedReceipt(tx, purchases, mediaKey([md.avatarId, md.mediaType, documentId]), documentId,
      saved?.sourceCreated, [asset.mediaUrl, ...(saved?.historicalUrls || [])], saved?.sourceCreatedAt);
    const ref = owned.ref;
    const legacy = await tx.get(purchases.doc(md.mediaId));
    const old = legacy.data();
    const oldMatch = old && old.avatarId === md.avatarId && old.type === md.mediaType &&
      historicalMatch({...old, recordedAt:legacy.createTime}, documentId, saved?.sourceCreated, [asset.mediaUrl, ...(saved?.historicalUrls || [])], saved?.sourceCreatedAt) !== false &&
      (old.documentId || !old.mediaUrl || old.mediaUrl === asset.mediaUrl || (saved?.historicalUrls || []).includes(old.mediaUrl) ||
        (saved?.sourceCreated != null && old.purchasedAt != null));
    const prior = owned.data() ?? (oldMatch && !await revokedPurchase(tx,old!,legacy.id,undefined,md.userId) ? old : undefined);
    const timestamp = firebase.firestore.FieldValue.serverTimestamp();
    const {mediaUrl,thumbUrl:_thumbnail,tags:_tags,...evidence}=delivery;
    const ledger = {userId:md.userId, receiptId:ref.id, amount, currency, priceIncludesVat:true, createdAt:timestamp,
      mediaId:md.mediaId, documentId, mediaType:md.mediaType, ...(!erased&&{mediaUrl}), mediaName:asset.mediaName,
      avatarId:md.avatarId, stripeSessionId:session.id, paymentIntent:intent ?? null,...(account&&{stripeAccount:account})};
    if (prior && prior.stripeSessionId !== session.id) {
      const exact = Boolean(saved?.documentId || md.documentId) && prior.documentId === documentId &&
        prior.avatarId === md.avatarId && prior.type === md.mediaType;
      const priorId = prior.stripeSessionId ?? prior.transactionId;
      const priorLedger = typeof priorId === 'string' && priorId && !priorId.includes('/') ?
        (await tx.get(buyer.collection('transactions').doc(priorId))).data() : undefined;
      const matchingLedger = priorLedger?.status === 'completed' && priorLedger.userId === md.userId &&
        priorLedger.avatarId === md.avatarId && priorLedger.mediaType === md.mediaType &&
        priorLedger.documentId === documentId;
      const otherMethod = (prior.paymentMethod === 'credits' && priorLedger?.type === 'credit_spent') ||
        (prior.paymentMethod === 'free' && priorLedger?.type === 'media_purchase' && priorLedger?.amount === 0);
      const otherCard = priorLedger?.type === 'media_purchase' && priorLedger?.stripeSessionId === prior.stripeSessionId &&
        typeof priorLedger.paymentIntent === 'string' && priorLedger.paymentIntent !== intent;
      const proven = exact && intent && matchingLedger && (otherMethod || otherCard);
      tx.create(txRef, {...ledger, type:'media_purchase_duplicate', status:proven ? 'duplicate_refund_pending' : 'duplicate_review',
        ...(saved?.directFees&&order&&{directFeeOrder:order.id}),priorReceiptId:owned.exists ? ref.id : legacy.id});
      if (order) tx.update(order, {fulfilled:true, duplicate:true, sessionId:session.id});
      return {duplicate:true, staged} as const;
    }
    const [savedMoment, buyerProfile] = await tx.getAll(moment, buyer);
    const sellerProfile = asset.sellerId ? await tx.get(db.collection('users').doc(asset.sellerId)) : undefined;
    const number = 'D-' + mediaKey([session.id]).slice(0,24);
    const invoice = invoiceBasis({...ledger, ...(saved?.deliveryConsent && {deliveryConsent:saved.deliveryConsent}), previewStoragePath:gateway||erased?undefined:invoicePreviewPath(md.userId, moment.id, asset, staged)}, number, paymentDate, md.userId, buyerProfile.data(), sellerProfile?.data());
    if(saved?.contractSnapshot)invoice.confirmationId=confirmationId(txRef);
    let musicLicense;
    try {
      const needsEarlierCheck=!prior&&!saved?.fulfilled&&(!saved||!('musicLicense' in saved));
      if(needsEarlierCheck&&(!saved||!await mayDeliverEarlierSingle(tx,{...saved,orderKey:order?.id}))){
        throw new functions.https.HttpsError('failed-precondition','Musikrechte für den früheren Checkout sind nicht belegt.',{reason:'music_review'});
      }
      musicLicense=settleMusicLicense(saved?.musicLicense,session,confirmedPaymentDate,account);
      if(musicLicense&&!staged)throw new functions.https.HttpsError('failed-precondition','Geschützte Originaldatei fehlt.',{reason:'music_review'});
    } catch(error) {
      const cause=error as {details?:{reason?:string};message?:string};
      if(cause.details?.reason!=='music_review'||!intent)throw error;
      if(order)tx.update(order,{settlementReview:'music_review',musicRefundState:'pending',settlementReviewReason:cause.message||'music_review',
        fulfilled:true,sessionId:session.id});
      tx.create(txRef,{userId:md.userId,avatarId:md.avatarId,mediaId:md.mediaId,mediaType:md.mediaType,mediaName:asset.mediaName,
        stripeSessionId:session.id,paymentIntent:intent,amount,currency,...(account&&{stripeAccount:account}),createdAt:timestamp,type:'media_purchase_refund',status:'refund_pending',reason:'music_review'});
      return {musicRefund:true,staged} as const;
    }
    if(saved?.deliveryConsent){
      if(!settlement || !sellerProfile)throw Error('Missing seller settlement');
      const direct=directSettlement?.lines.find(l=>l.id==='single');
      if(account&&(!direct||!directSettlement))throw Error('Missing seller direct fee settlement');
      if(directSettlement)await consumeDirectFees(tx,saved.directFees,directSettlement);
      bookMediaSale(tx,sellerProfile,{...settlement,...(direct&&{directFee:direct,gross:direct.grossCents,stripeFee:direct.stripeFeeCents}),minimumFeeCents:saved.minimumFeeCents??0,commissionBps:saved.commissionBps,
        destination:saved.connectDestination,chargeAmountMinor:saved.amount,liveMode:session.livemode,musicLicense,id:session.id,buyerId:md.userId,avatarId:md.avatarId,
        mediaId:md.mediaId,mediaName:asset.mediaName,method:'stripe'});
    }
    if(saved?.campaignId) tx.create(campaignRef(saved.campaignId).collection('sales').doc(session.id),{ownerId:asset.sellerId,cents:amount,currency,at:timestamp});
    tx.create(txRef, {...ledger, type:'media_purchase', status:'completed',
      invoiceNumber:number, invoiceBasis:invoice, ...(saved?.deliveryConsent && {deliveryConsent:saved.deliveryConsent})});
    queueSingleConfirmation(tx,txRef,md.userId,invoice,'stripe',asset.mediaName,saved?.contractSnapshot,undefined,session.customer_details?.email);
    if (!owned.exists) tx.create(ref, {avatarId:md.avatarId, mediaId:md.mediaId, documentId, type:md.mediaType,
      price:asset.price, currency, ...(!erased&&{mediaUrl}), mediaName:asset.mediaName, purchasedAt:timestamp,explicitContent:asset.explicitContent,
      paymentMethod:'stripe', stripeSessionId:session.id, paymentIntent:intent ?? null, momentId:moment.id,
      ...(saved?.sourceCreated != null && {sourceCreated:saved.sourceCreated}),
      ...(gateway?{cartOrder:md.orderKey,...(!erased&&{storedUrl:gateway})}:{stagedOrderKey:staged??null,...(staged&&{deliveryEvidenceVersion:1})}),
      delivery:erased?evidence:delivery});
    if (!erased && !savedMoment.exists) tx.create(moment, {...purchasedMoment(md.userId, moment.id, delivery, 'stripe'),
      ...(gateway?{copyPending:false,cartOrder:md.orderKey}:staged?{stagedOrderKey:staged}:{}),receiptId:ref.id});
    if (order) tx.update(order, {fulfilled:true, sessionId:session.id,...(musicLicense&&saved?.musicLicense?.schema==='society-download-v1'&&
      {licenseCountry:musicLicense.territory,licensePaidAt:musicLicense.paidAt})});
    return erased?{staged}:gateway?{}:{asset,staged} as const;
  });
  if(result.musicRefund&&intent){
    if((await txRef.get()).get('status')!=='refunded'){
      let refund:Stripe.Refund|undefined;
      try{refund=await refundMusicCheckout(client(),session.id,intent,session.amount_total!,currency,account);}
      catch(error){if((error as {code?:string}).code!=='music_refund_review')throw error;}
      const state=refund?.status==='succeeded'?'refunded':refundInProgress(refund?.status)?'pending':'review';
      await db.runTransaction(async tx=>{
        const current=await tx.get(txRef);
        if(current.get('status')==='refunded')return;
        const fields=refund?{refundId:refund.id,refundStatus:refund.status}:{};
        if(order&&account&&state==='refunded')await releaseDirectFees(tx,order.id);
        if(order)tx.update(order,{musicRefundState:state,...fields});
        tx.update(txRef,{status:state==='refunded'?'refunded':state==='pending'?'refund_pending':'refund_review',...fields});
      });
      if(state==='pending')throw Error('Music refund pending');
    }
  }
  if (result.duplicate) await refundDuplicate(txRef, client);
  if (result.asset) await copyPurchasedAsset(moment, md.userId, result.asset, result.staged);
  if (result.staged) await releaseCheckoutFiles(result.staged);
}

/**
 * Kopiert eine vorhandene Datei im Firebase Storage in den Moments‑Ordner des Nutzers.
 * Vermeidet Client‑Download/CORS‑Probleme.
 */
export const copyMediaToMoments = functions
  .region('us-central1')
  .https.onCall(async (data: any, context: functions.https.CallableContext) => {
    if (!context.auth || context.auth.token?.firebase?.sign_in_provider === 'anonymous') {
      throw new functions.https.HttpsError('unauthenticated', 'Nicht angemeldet');
    }
    const userId = context.auth.uid;
    const mediaUrl: string = (data?.mediaUrl || '').toString();
    const avatarId: string = (data?.avatarId || '').toString();
    const fileName: string | undefined = (data?.fileName || '').toString() || undefined;
    if (!mediaUrl || !avatarId) {
      throw new functions.https.HttpsError('invalid-argument', 'mediaUrl und avatarId erforderlich');
    }
    if (avatarId.includes('/') || avatarId === '.' || avatarId === '..') {
      throw new functions.https.HttpsError('invalid-argument', 'Invalid avatar');
    }
    const sellerId = await admin.firestore().runTransaction(async tx => {
      if (await accountDeletionPending(tx,userId)) {
        throw new functions.https.HttpsError('permission-denied','Account unavailable');
      }
      const avatar = admin.firestore().collection('avatars').doc(avatarId);
      const matches = await Promise.all((['image','video','audio','document'] as const).map(async type => {
        const docs = await tx.get(avatar.collection(type + 's').where('url', '==', mediaUrl).limit(2));
        return docs.docs.map(doc => ({mediaId: doc.get('id') || doc.id, documentId: doc.id, mediaType: type}));
      }));
      const rows = matches.flat();
      if (rows.length !== 1) throw new functions.https.HttpsError('not-found', 'Media not found');
      const offer = await readMediaOffer(tx, {...rows[0], avatarId},'historical');
      if (offer.sellerId !== userId) {
        const purchases = admin.firestore().collection('users').doc(userId).collection('purchased_media');
        const [receipt, legacy] = await Promise.all([scopedReceipt(tx, purchases, offer.key, offer.documentId, offer.sourceCreated,
        [offer.mediaUrl, ...offer.historicalUrls], offer.sourceCreatedAt), tx.get(purchases.doc(offer.mediaId))]);
        if(receipt.get('cartOrder'))throw new functions.https.HttpsError('failed-precondition','Bitte die Datei über den geschützten Kampagnenkauf abrufen.');
        const owned = receipt.exists || await legacyOwnership(tx, legacy, offer);
        if (!owned && (offer.bundleOnly || offer.cents > 0 || !(await publishedItems(tx, userId, offer.avatar, {}, offer)).length)) {
          throw new functions.https.HttpsError('permission-denied', 'Media is not available');
        }
        if(!owned){mediaCurrency(offer.currency);await quoteMusicLicense(tx,[offer],{buyerId:userId,grossCents:0,currency:offer.currency,method:'free',bundle:false});}
      }
      return offer.sellerId;
    });

    const bucket = admin.storage().bucket();
    const srcPath = storageObjectPath(mediaUrl, bucket.name);
    if (!srcPath || (!srcPath.startsWith(`avatars/${avatarId}/`) && !srcPath.startsWith(`users/${sellerId}/uploads/`))) {
      throw new functions.https.HttpsError('permission-denied', 'Invalid source');
    }

    const ts = Date.now();
    const baseName = (fileName || srcPath.split('/').pop() || `moment_${ts}`).replace(/[/\\"]/g, '_');
    const destPath = `users/${userId}/moments/${avatarId}/${ts}_${baseName}`;

    try {
      await bucket.file(srcPath).copy(bucket.file(destPath));
      // Signierte URL für direkten Download erzeugen (30 Tage gültig)
      const [signedUrl] = await bucket.file(destPath).getSignedUrl({
        action: 'read',
        expires: Date.now() + 30 * 24 * 3600 * 1000,
        responseDisposition: `attachment; filename="${baseName}"`,
      } as any);
      if ((await admin.firestore().doc('accountErasures/'+userId).get()).exists) {
        throw new functions.https.HttpsError('permission-denied','Account unavailable');
      }
      return { storagePath: destPath, downloadUrl: signedUrl };
    } catch (e: any) {
      if (e instanceof functions.https.HttpsError) throw e;
      throw new functions.https.HttpsError('internal', e?.message || 'Copy fehlgeschlagen');
    }
  });
