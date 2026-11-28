import * as admin from 'firebase-admin';
import {HttpsError} from 'firebase-functions/v2/https';
import type {SellerDisclosure} from './sellerDisclosure';
import {walletAmount, walletChanges} from './centWallet';

type Profile = FirebaseFirestore.DocumentData;
export function earnedBalance(profile: Profile) {
  const value = profile.redeemableCredits ?? 0;
  if (!Number.isSafeInteger(value) || value < 0 || value > walletAmount(profile))
    throw Error('Invalid withdrawable balance');
  return value as number;
}
export function debitWallet(profile: Profile, cents: number, adjustment = false) {
  if (!adjustment && profile.creditsFrozen) throw new HttpsError('failed-precondition','Das Creditguthaben ist gesperrt.');
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > walletAmount(profile))
    throw new HttpsError('failed-precondition','Nicht genügend Credits.');
  const remaining = walletAmount(profile) - cents;
  const earned = earnedBalance(profile);
  return {...walletChanges(profile,{credits:-cents,...(!adjustment && {creditsSpent:cents})}), redeemableCredits:Math.min(earned,remaining)};
}

/** Only seller proceeds can cover a reversed sale or repay a previously withdrawn sale.
 * Purchased and gifted credits keep their original spending rights. */
export function postSellerFunds(profile: Profile, cents: number, earned = 0) {
  const current = earnedBalance(profile);
  const debt = profile.sellerDebtCents ?? 0;
  if (!Number.isSafeInteger(cents) || !Number.isSafeInteger(debt) || debt < 0)
    throw Error('Invalid settlement');
  const available = current + cents - debt;
  if (!Number.isSafeInteger(available)) throw Error('Invalid settlement balance');
  const redeemableCredits = Math.max(0, available);
  const walletDelta = redeemableCredits - current;
  return {
    walletDelta,
    changes: {
      ...walletChanges(profile, {credits: walletDelta, ...(earned > 0 && {creditsEarned: earned})}),
      redeemableCredits,
      sellerDebtCents: Math.max(0, -available),
    },
  };
}

export const mediaMinimumFeeCents = 7;

// Amounts are EUR cents, including credit sales. A fully reversed sale has no commission.
export function mediaCommission(grossCents: number, minimumCents: number) {
  return grossCents === 0 ? 0 : Math.max(minimumCents, Math.round(grossCents / 10));
}

export function bookMediaSale(tx: FirebaseFirestore.Transaction, seller: FirebaseFirestore.DocumentSnapshot,
    input: {id:string; buyerId:string; avatarId:string; mediaId:string; mediaName:string; gross:number;
      stripeFee:number; minimumFeeCents?:number; method:'stripe'|'credits'; position?:number; balanceTransaction?:string; chargeId?:string}, balances?:Map<string,Profile>, route?:FirebaseFirestore.DocumentReference) {
  const {id, buyerId, avatarId, mediaId, mediaName, gross, stripeFee, method} = input;
  if (!seller.exists || seller.id === buyerId || !Number.isSafeInteger(gross) || gross <= 0 ||
      !Number.isSafeInteger(stripeFee) || stripeFee < 0) throw Error('Invalid sale');
  const minimumFeeCents = input.minimumFeeCents ?? mediaMinimumFeeCents;
  const fee = mediaCommission(gross, minimumFeeCents);
  const net = gross - fee - stripeFee;
  const profile=balances?.get(seller.id)??seller.data()!;
  const funds = postSellerFunds(profile, net, net);
  balances?.set(seller.id,{...profile,...funds.changes});
  const createdAt = admin.firestore.FieldValue.serverTimestamp();
  const fields = {sellerId:seller.id, buyerId, avatarId, mediaId, mediaName, transactionId:id, method,...(input.position&&{position:input.position}),
    grossCents:gross, minimumFeeCents, platformFeeCents:fee, stripeFeeCents:stripeFee, netCents:net, creditUnit:'cent',
    currency:'eur', createdAt, status:'completed', ...(input.balanceTransaction && {balanceTransaction:input.balanceTransaction, chargeId:input.chargeId})};
  tx.create(seller.ref.collection('sales').doc(id), {...fields, amount:gross/100, platformFee:fee/100,
    sellerEarnings:net/100, credits:net});
  tx.create(seller.ref.collection('transactions').doc('sale_'+id), {...fields, userId:seller.id,
    type:'credit_earned', credits:funds.walletDelta});
  tx.update(seller.ref, {...funds.changes, totalEarnings:admin.firestore.FieldValue.increment(net/100)});
  if (input.chargeId) {
    tx.create(route ?? seller.ref.firestore.collection('mediaChargeSettlements').doc(input.chargeId),
      {sellerId:seller.id, saleId:id, gross, minimumFeeCents, saleFee:stripeFee, grossChange:0, refundFee:0, net});
  }
}

export const consentVersion='digital-media-v1';
export const consentText='Ich stimme ausdrücklich zu, dass der Anbieter den digitalen Inhalt vor Ablauf der Widerrufsfrist bereitstellt. Mir ist bekannt, dass ich mit Beginn der Bereitstellung mein Widerrufsrecht verliere.';
export function digitalConsent(input: {deliveryConsent?:unknown}, seller: SellerDisclosure) {
  const privateSale=seller.kind==='private';
  const version=privateSale?'digital-private-v1':consentVersion;
  if(input.deliveryConsent!==version)throw new HttpsError('failed-precondition','Bitte die sofortige Bereitstellung und, bei einem gewerblichen Anbieter, die Widerrufsbelehrung bestätigen.');
  return {version,seller,text:privateSale?'Ich möchte den digitalen Inhalt sofort erhalten.':consentText,acceptedAt:admin.firestore.Timestamp.now()};
}
