import {accountDeletionPending} from './stripeAccountOwner';
import {revokedPurchase} from './mediaBuyerAccess';
import {bookMediaSale, creditSaleCovered, creditSaleProceeds, creditSaleUnavailable, debitWallet, digitalConsent, mediaMinimumFeeCents, mediaCommissionBps} from './marketWallet';
import {roundedSaleFees} from './mediaDirectFees';
import {quoteMusicLicense} from './mediaMusicLicense';
import {invoiceBasis} from './invoiceBasis';
import {confirmationId,confirmedOrderAddress,purchaseContract,queueSingleConfirmation} from './purchaseConfirmation';
import {walletAmount} from './centWallet';
import {ghostOffer} from './circles';
import {redeemWhiteLabel} from './ghostLabels';
import {prepareGhostEntry,syncGhostWallet,zeroGhostAmounts} from './ghostWallet';
import {quotedSeller} from './sellerDisclosure';
import {campaignAccess,campaignRef} from './campaignOffers';
import * as functions from 'firebase-functions/v1';
import * as admin from 'firebase-admin';
import { requireCreditStage, reserveCreditStage } from './mediaCreditStaging';
import { checkMediaQuote, checkedCreditPrice, legacyOwnership, MediaOffer, mediaKey, readMediaSource, requireGalleryMedia, requireSingleOffer, runMediaTransaction, scopedReceipt, sourceVersion, validMediaId } from './mediaPricing';
import { copyPurchasedAsset, invoicePreviewPath, creditSourceMetadata, creditSourcePath, missingPaidOriginal,PurchasedAsset, purchasedMoment, recoverRetiredLink, releaseCheckoutFiles, sourcePath, stageCheckoutOriginal } from './mediaMoment';
import { publishedItems, requireReadySeller } from './mediaTimeline';
import { closeOrder, currentOrder, orderRef, StripeClient, withCartCheck } from './mediaCheckoutReservation';
import { getMediaStripe, handleMediaPurchaseWebhook } from './mediaCheckout';

export const purchaseMediaWithCredits = functions.https.onCall(async (data, context) => {
  const uid = context.auth?.uid;
  if (!uid || context.auth?.token?.firebase?.sign_in_provider === 'anonymous') {
    throw new functions.https.HttpsError('unauthenticated', 'User must be authenticated');
  }
  if (data?.expectedBuyerId !== undefined && data.expectedBuyerId !== uid)
    throw new functions.https.HttpsError('permission-denied', 'Account changed');
  if(data?.whiteLabelId != null)return redeemWhiteLabel(uid,data);
  return buyMediaWithCredits(uid,data,getMediaStripe,confirmedOrderAddress(context.auth?.token));
});

export const recordMomentDownload = functions.https.onCall(async (data, context) => {
  const uid = context.auth?.uid;
  if (!uid || uid !== data?.userId) throw new functions.https.HttpsError('permission-denied', 'Account changed');
  const {collection, id, avatarId, mediaType, mediaId} = data;
  if (!['moments', 'purchased_media'].includes(collection) || !validMediaId(id) || !validMediaId(avatarId)) {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid library entry');
  }
  const ref = admin.firestore().collection('users').doc(uid).collection(collection).doc(id);
  return ref.firestore.runTransaction(async tx => {
    const row = (await tx.get(ref)).data();
    const logicalId = row?.mediaId ?? (collection === 'purchased_media' ? id : null);
    if (!row || row.avatarId !== avatarId || (row.type ?? 'image') !== mediaType || (mediaId ?? null) !== logicalId) {
      throw new functions.https.HttpsError('not-found', 'Library entry changed');
    }
    const source=collection==='moments'?{momentId:id}:row;
    if(await revokedPurchase(tx,source,id,undefined,uid))throw new functions.https.HttpsError('permission-denied','purchase-revoked');
    const current = row.downloadCount ?? 0, maximum = row.maxDownloads ?? 5;
    if (!Number.isSafeInteger(current) || current < 0 || !Number.isSafeInteger(maximum) || current >= maximum) {
      throw new functions.https.HttpsError('failed-precondition', 'Download limit reached');
    }
    tx.update(ref, {downloadCount:current + 1});
    return {remaining:maximum - current - 1};
  });
});

type CreditSnapshot = {offer: MediaOffer; key: string; generation: string};

async function previousDelivery(tx: FirebaseFirestore.Transaction, buyer: FirebaseFirestore.DocumentReference,
    receipt: FirebaseFirestore.DocumentSnapshot, offer: PurchasedAsset) {
  const moment = buyer.collection('moments').doc(receipt.data()?.momentId ?? receipt.id);
  const saved = await tx.get(moment);
  return {action: 'deliver' as const, offer, moment, momentId:saved.exists ? moment.id : undefined,
    transactionId:receipt.get('transactionId') as string | undefined, created:false, copy:saved.exists && saved.get('copyPending') === true,
    receipt, downloadUrl:receipt.get('storedUrl') ?? saved.data()?.storedUrl ?? offer.mediaUrl, staged:receipt.data()?.stagedOrderKey};
}

async function historicalDelivery(tx: FirebaseFirestore.Transaction, buyer: FirebaseFirestore.DocumentReference,
    receipt: FirebaseFirestore.DocumentSnapshot, mediaId: string) {
  const row = receipt.data()!;
  if(await revokedPurchase(tx,row,receipt.id,undefined,buyer.id))throw new functions.https.HttpsError('permission-denied','Diese Bestellung wurde erstattet.');
  if (row.delivery) return previousDelivery(tx, buyer, receipt, row.delivery);
  const moments = buyer.collection('moments');
  const original = row.mediaUrl || row.originalUrl;
  const direct = await tx.get(moments.doc(validMediaId(row.momentId) ? row.momentId : receipt.id));
  const matches = (doc: FirebaseFirestore.DocumentSnapshot) => doc.exists && doc.get('avatarId') === row.avatarId &&
    doc.get('type') === row.type && (!doc.get('mediaId') || doc.get('mediaId') === mediaId) &&
    (!doc.get('documentId') || !row.documentId || doc.get('documentId') === row.documentId) &&
    (!doc.get('receiptId') || doc.get('receiptId') === receipt.id) &&
    (!original || !doc.get('originalUrl') || original === doc.get('originalUrl')) &&
    (!doc.get('sourceCreatedAt') || row.purchasedAt == null ||
      (row.purchasedAt.toMillis?.() ?? row.purchasedAt) >= doc.get('sourceCreatedAt').toMillis());
  let saved = matches(direct) && (row.momentId === direct.id || direct.get('receiptId') === receipt.id ||
    (original && direct.get('originalUrl') === original) || direct.get('mediaId') === mediaId) ? direct : undefined;
  if (!saved) {
    const scope = moments.where('avatarId', '==', row.avatarId).where('type', '==', row.type);
    // Some older Moments have a random key and only carry the original URL.
    if (original) {
      const candidates = (await tx.get(scope.where('originalUrl', '==', original).limit(2))).docs.filter(matches);
      if (candidates.length === 1) saved = candidates[0];
    }
    if (!saved) {
      const candidates = (await tx.get(scope.where('mediaId', '==', mediaId).limit(2))).docs.filter(matches);
      if (candidates.length === 1 && (!original || !candidates[0].get('originalUrl') ||
          candidates[0].get('originalUrl') === original)) saved = candidates[0];
    }
  }
  const stored = saved?.get('storedUrl');
  const momentOriginal = saved?.get('originalUrl');
  const buyerCopy = stored && stored !== (momentOriginal || original) ? stored : row.storedUrl;
  let url = buyerCopy || stored || original || momentOriginal;
  if (!url) {
    const ledger = await tx.get(buyer.collection('transactions').where('avatarId', '==', row.avatarId)
      .where('mediaType', '==', row.type).where('mediaId', '==', mediaId));
    const urls = new Set(ledger.docs.filter(doc => doc.get('status') === 'completed' &&
      ['media_purchase', 'credit_spent'].includes(doc.get('type')) &&
      (!doc.get('receiptId') || doc.get('receiptId') === receipt.id) &&
      (!row.transactionId || doc.id === row.transactionId) &&
      (!row.documentId || !doc.get('documentId') ||
        doc.get('documentId') === row.documentId)).map(doc => doc.get('mediaUrl')).filter(Boolean));
    if (urls.size === 1) url = urls.values().next().value;
  }
  if (!url) throw new functions.https.HttpsError('failed-precondition', 'Historical media delivery unavailable');
  return {action:'historical' as const, receipt, momentId:saved?.id, downloadUrl:url, transactionId:row.transactionId as string | undefined};
}

async function purchaseAction(uid: string, data: any, snapshot?: CreditSnapshot,orderEmail?:string) {
  const db = admin.firestore();
  const buyer = db.collection('users').doc(uid);
  return runMediaTransaction(db, async tx => {
    if (await accountDeletionPending(tx,uid)) throw new functions.https.HttpsError('failed-precondition','Account unavailable');
    // Delivery must also be recoverable if the seller has since renamed or removed the media row.
    const key = [data?.avatarId, data?.mediaType, data?.documentId ?? snapshot?.offer.documentId ?? data?.mediaId];
    const owned = buyer.collection('purchased_media');
    const scoped = owned.doc('media_' + mediaKey(key));
    let offer: MediaOffer;
    let medium: FirebaseFirestore.DocumentSnapshot;
    try {
      if (data?.deliveryOnly === true) throw new functions.https.HttpsError('not-found', 'No existing delivery');
      ({offer,medium}=await readMediaSource(tx,data ?? {}));
    } catch (error) {
      // Older clients can retry with a logical ID alone, even after the offer
      // row has gone. Recover only one unambiguous, server-issued receipt.
      if (!(error instanceof functions.https.HttpsError) || error.code !== 'not-found' ||
          !validMediaId(data?.mediaId) || !validMediaId(data?.avatarId) || !validMediaId(data?.mediaType)) throw error;
      // New clients send the exact receipt key when repairing a saved Moment.
      if (data.receiptId != null || data.momentId != null) {
        const exactId = data.receiptId ?? data.momentId;
        if (!validMediaId(exactId)) throw error;
        let exact = await tx.get(owned.doc(exactId));
        if (!data.receiptId) {
          const linked = await tx.get(owned.where('momentId', '==', exactId).limit(2));
          if (linked.size === 1) exact = linked.docs[0];
          else if (linked.size > 1) throw error;
        }
        if (exact.exists && exact.get('avatarId') === data.avatarId && exact.get('type') === data.mediaType &&
            (exact.get('mediaId') || exact.id) === data.mediaId &&
            (!data.documentId || !exact.get('documentId') || exact.get('documentId') === data.documentId)) {
          return historicalDelivery(tx, buyer, exact, data.mediaId);
        }
        if (data.receiptId != null) throw error;
      }
      const previous = await tx.get(scoped);
      if (previous.exists && previous.get('mediaId') === data.mediaId && previous.get('avatarId') === data.avatarId &&
          previous.get('type') === data.mediaType) return historicalDelivery(tx, buyer, previous, data.mediaId);
      const legacy = await tx.get(owned.doc(data.mediaId));
      if (legacy.exists && legacy.get('avatarId') === data.avatarId && legacy.get('type') === data.mediaType &&
          (!data.documentId || !legacy.get('documentId') || legacy.get('documentId') === data.documentId)) {
        return historicalDelivery(tx, buyer, legacy, data.mediaId);
      }
      if (data.documentId != null) throw error;
      const matches = await tx.get(owned.where('avatarId', '==', data.avatarId).where('type', '==', data.mediaType)
        .where('mediaId', '==', data.mediaId).limit(2));
      if (matches.size !== 1 || !matches.docs[0].get('delivery')) throw error;
      return historicalDelivery(tx,buyer,matches.docs[0],data.mediaId);
    }
    const existing = await scopedReceipt(tx, owned, offer.key, offer.documentId, offer.sourceCreated, [offer.mediaUrl, ...offer.historicalUrls], offer.sourceCreatedAt);
    const receipt = existing.ref;
    const [legacy, account] = await tx.getAll(owned.doc(offer.mediaId), buyer);
    if (existing.exists) return historicalDelivery(tx, buyer, existing, offer.mediaId);
    if (await legacyOwnership(tx, legacy, offer, true)) {
      return historicalDelivery(tx, buyer, legacy, offer.mediaId);
    }
    requireSingleOffer(offer);
    const ghostPoints=data.paymentMethod==='ghost' ? await ghostOffer(tx,uid,offer,data,snapshot?'reserved':undefined) : 0;
    const promoted=!ghostPoints && await campaignAccess(tx,data.campaignId,offer);
    if(data.campaignId && !promoted) throw new functions.https.HttpsError('failed-precondition','Kampagnenangebot nicht verfügbar.');
    if (!ghostPoints && offer.sellerId !== uid && !promoted && !(await publishedItems(tx, uid, offer.avatar, data, offer, undefined, 'reserved')).length) {
      throw new functions.https.HttpsError('permission-denied', 'Media is not published');
    }
    if (!ghostPoints) checkMediaQuote(offer, typeof data.price === 'number' ? Math.round(data.price * 100) : null, data.currency);
    if (!account.exists) throw new functions.https.HttpsError('not-found', 'Buyer user not found');
    const credits = ghostPoints ? 0 : checkedCreditPrice(offer, data.expectedCredits);
    if (credits && uid === offer.sellerId) throw new functions.https.HttpsError('failed-precondition','Keine Eigenkäufe.');
    const sellerProfile = offer.sellerId === uid ? account : await tx.get(db.collection('users').doc(offer.sellerId));
    if (credits) requireReadySeller(sellerProfile.data(),offer);
    const consent = credits ? digitalConsent(data,quotedSeller(sellerProfile.data(),data.sellerRevision)) : null;
    const ghostDebit=ghostPoints ? await prepareGhostEntry(tx,uid,'redeem_'+receipt.id,-ghostPoints,'redeem',
      {avatarId:offer.avatarId,circleId:data.circleId,documentId:offer.documentId,receiptId:receipt.id}) : null;
    const balance = ghostPoints ? 0 : walletAmount(account.data());
    if (!Number.isSafeInteger(balance) || balance < credits) {
      throw new functions.https.HttpsError('failed-precondition', 'NOT_ENOUGH_CREDITS');
    }
    const active = await currentOrder(tx, uid, offer);
    if (active) {
      tx.update(orderRef(active.orderKey), {closing:true});
      return {action: 'close' as const, orderKey:active.orderKey};
    }
    // Let an earlier card payment reconcile first. Only the server can
    // supply the staged original on the second pass, checked again below.
    if(!snapshot)await requireGalleryMedia(tx,medium);
    const path = creditSourcePath(offer);
    if((credits || ghostPoints)&&!path)throw new functions.https.HttpsError('failed-precondition',missingPaidOriginal);
    if (snapshot) {
      const prior = snapshot.offer;
      const priorPoster = prior.thumbUrl && sourcePath(prior,prior.thumbUrl);
      if (!path || prior.key !== offer.key || prior.mediaId !== offer.mediaId || prior.sellerId !== offer.sellerId ||
          !prior.sourceCreatedAt.isEqual(offer.sourceCreatedAt) || sourceVersion(prior)!==sourceVersion(offer) ||
          (prior.thumbUrl !== offer.thumbUrl && (!priorPoster || !offer.thumbUrl || priorPoster!==sourcePath(offer,offer.thumbUrl)))) {
        throw new functions.https.HttpsError('failed-precondition', 'Media offer changed');
      }
      await requireCreditStage(tx, receipt, snapshot.key);
    }
    const metadata = path ? await creditSourceMetadata(path, snapshot?.generation) : undefined;
    await quoteMusicLicense(tx,[offer],{buyerId:uid,grossCents:credits,currency:'eur',method:credits?'credits':'free',
      bundle:false,generation:metadata?String(metadata.generation):undefined});
    // Tariff-bearing downloads already require a card. Check before staging,
    // then again with the current seller snapshot in the debit transaction.
    const creditFee=credits?roundedSaleFees(credits,0,mediaMinimumFeeCents,mediaCommissionBps):undefined;
    if(creditFee&&!creditSaleCovered(sellerProfile.data()!,creditSaleProceeds(credits,creditFee)))
      throw creditSaleUnavailable();
    if (!snapshot && metadata) {
      return {action: 'prepare' as const, offer, metadata, key:reserveCreditStage(tx, receipt)};
    }
    const method = ghostPoints ? 'ghost' : credits > 0 ? 'credits' : 'free';
    const timestamp = admin.firestore.FieldValue.serverTimestamp();
    const fields = {explicitContent:offer.explicitContent===true,mediaId: offer.mediaId, documentId: offer.documentId, avatarId: offer.avatarId,
      mediaUrl: offer.mediaUrl, mediaName: offer.mediaName, currency: offer.currency};
    const paidAmounts = {price:credits / 100, currency:'eur', credits, offerCents:offer.cents, offerCurrency:offer.currency,
      ...(ghostPoints && {ghostPoints,paymentMethod:method,...zeroGhostAmounts,offerCents:0,offerCurrency:'eur'})};
    const {avatar,musicRights:privateDeclaration,...fieldsForDelivery} = offer;
    const deliverySnapshot = {...fieldsForDelivery, ...(snapshot && {sourceGeneration:snapshot.generation}),
      ...(ghostPoints && {price:0,cents:0,credits:0,currency:'eur',paymentMethod:'ghost'})};
    const buyerTx = buyer.collection('transactions').doc();
    const moment = buyer.collection('moments').doc(receipt.id);
    const invoice = invoiceBasis({...fields, ...(consent && {deliveryConsent:consent}), currency:'eur', amount:credits, credits,
      previewStoragePath:invoicePreviewPath(uid, moment.id, deliverySnapshot, snapshot?.key)},
      `D-${buyerTx.id}`, Date.now(), uid, account.data(), sellerProfile.data());
    if(credits>0)invoice.confirmationId=confirmationId(buyerTx);
    tx.create(receipt, {...fields, ...paidAmounts, type: offer.mediaType, purchasedAt: timestamp,
      paymentMethod:method, transactionId:buyerTx.id, momentId:moment.id, delivery:deliverySnapshot,
      ...(snapshot && {stagedOrderKey:snapshot.key,...(credits>0&&{deliveryEvidenceVersion:1})})});
    tx.create(moment, {...purchasedMoment(uid, moment.id, offer, method), ...paidAmounts, receiptId:receipt.id});
    const ledger = {...fields, ...paidAmounts, receiptId:receipt.id, amount:credits, priceIncludesVat: true, status: 'completed', mediaType: offer.mediaType, createdAt: timestamp};
    if(promoted && credits>0) tx.create(campaignRef(data.campaignId).collection('sales').doc(buyerTx.id),{ownerId:offer.sellerId,item:offer.key,cents:credits,currency:'eur',at:timestamp});
    tx.create(buyerTx, {...ledger, userId: uid, sellerId: offer.sellerId, credits,
      type: credits > 0 ? 'credit_spent' : 'media_purchase',
      ...(consent && {creditPayoutVersion: 2,creditUnit:'cent',deliveryConsent:consent}),
      invoiceNumber: invoice.invoiceNumber, invoiceBasis:invoice});
    if (ghostDebit) {
      ghostDebit();
      tx.create(sellerProfile.ref.collection('ghostRedemptions').doc(buyerTx.id),{
        ...zeroGhostAmounts,ghostPoints,avatarId:offer.avatarId,trackVersion:sourceVersion(offer),mediaName:offer.mediaName,at:timestamp});
    }
    if (credits > 0) {
      queueSingleConfirmation(tx,buyerTx,uid,invoice,'credits',offer.mediaName,purchaseContract(orderEmail));
      tx.update(buyer,debitWallet(account.data()!,credits));
      bookMediaSale(tx,sellerProfile,{id:buyerTx.id,buyerId:uid,avatarId:offer.avatarId,mediaId:offer.mediaId,
        mediaName:offer.mediaName,gross:credits,stripeFee:0,method:'credits',creditFee});
    }
    return {action: 'deliver' as const, offer:deliverySnapshot, moment, momentId:moment.id, transactionId:buyerTx.id, created: true, copy: true as const, downloadUrl: offer.mediaUrl, staged:snapshot?.key};
  });
}

export async function buyMediaWithCredits(uid: string, data: any, client: StripeClient = getMediaStripe,orderEmail?:string) {
  if(data?.paymentMethod==='ghost')await syncGhostWallet(uid);
  let snapshot: CreditSnapshot | undefined;
  for (let attempt = 0; attempt < 5; attempt++) {
    let result;
    try {
      result = await withCartCheck(client,()=>purchaseAction(uid, data, snapshot,orderEmail));
    } catch (error) {
      // Application-level validation precedes any debit. A transport failure,
      // on the other hand, may conceal a committed receipt that needs its copy.
      if (snapshot && error instanceof functions.https.HttpsError) await releaseCheckoutFiles(snapshot.key);
      throw error;
    }
    if (result.action === 'prepare') {
      const {metadata, offer, key} = result;
      try {
        await stageCheckoutOriginal(offer, key, metadata);
      } catch (error) {
        await releaseCheckoutFiles(key);
        throw error;
      }
      snapshot = {offer, key, generation:String(metadata.generation)};
      continue;
    }
    if (result.action === 'close') {
      try {
        await closeOrder(result.orderKey, client, (session,account) => handleMediaPurchaseWebhook(session, admin, client,account));
      } catch (error) {
        if (snapshot) await releaseCheckoutFiles(snapshot.key);
        throw error;
      }
      continue;
    }
    if (result.action === 'historical') {
      if (snapshot) await releaseCheckoutFiles(snapshot.key);
      const restored=await recoverRetiredLink(result.receipt,result.downloadUrl);
      return {ok:true, momentCreated:false, ...(result.momentId&&{momentId:result.momentId}),
        downloadUrl:restored ?? result.downloadUrl, transactionId:result.transactionId ?? null};
    }
    if (snapshot && snapshot.key !== result.staged) await releaseCheckoutFiles(snapshot.key);
    const downloadUrl = result.copy
      ? await copyPurchasedAsset(result.moment, uid, result.offer, result.staged)
      : await recoverRetiredLink(result.receipt,result.downloadUrl) ?? result.downloadUrl;
    const saved=result.transactionId&&(result.offer.price>0 || result.offer.paymentMethod==='ghost')?(await result.moment.get()).get('downloadPage'):undefined;
    return {ok:true,momentCreated:result.created,...(result.momentId&&{momentId:result.momentId}),
      downloadUrl,...(saved&&{downloadPage:saved}),transactionId:result.transactionId??null};
  }
  if (snapshot) await releaseCheckoutFiles(snapshot.key);
  throw new functions.https.HttpsError('aborted', 'Checkout changed, please retry');
}
