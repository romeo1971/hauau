import * as admin from 'firebase-admin';
import {HttpsError} from 'firebase-functions/v2/https';
import type {SellerDisclosure} from './sellerDisclosure';
import {walletAmount, walletChanges} from './centWallet';
import {queueConnectSale} from './mediaConnectSettlement';
import {allocateMusicReserve,bookMusicLicense,MusicLicenseQuote,roundMusicSale} from './mediaMusicLicense';
import {DirectFeeLine,roundedSaleFees} from './mediaDirectFees';
import type {PlatformPayout} from './mediaPlatformCartAmounts';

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

// Refund purchased credit in full. Only the earned part can offset a
// seller liability created between the debit and the failed generation.
export function refundServiceFunds(profile: Profile | undefined, amount: number, earned: number) {
  if (!profile || !Number.isSafeInteger(amount) || !Number.isSafeInteger(earned) ||
      amount <= 0 || earned < 0 || earned > amount) throw Error('Invalid service refund');
  const settled = postSellerFunds(profile, earned);
  return {
    ...settled.changes,
    ...walletChanges(profile, {credits: amount - earned + settled.walletDelta, creditsSpent: -amount}),
  };
}

// Record the debt actually cleared in the same transaction. The original
// service amount stays in the receipt's credit unit, the offset is in cents.
export function serviceRefundPosting(profile:Profile|undefined,amount:number,earned:number){
  const changes=refundServiceFunds(profile,amount,earned);
  const debtOffsetCents=(profile?.sellerDebtCents??0)-changes.sellerDebtCents;
  return {changes,debtOffsetCents};
}

export const mediaMinimumFeeCents = 7;

// Amounts are EUR cents, including credit sales. A fully reversed sale has no commission.
export const mediaCommissionBps=1000;

export function creditSaleUnavailable(){
  return new HttpsError('failed-precondition',
    'Diese Auswahl kann gerade nicht mit Credits gekauft werden. Es wurden keine Credits abgebucht.',
    {reason:'credit_sale_unavailable'});
}

// Use the very same balance rules as posting the sale. Existing debt may
// remain or decrease. Purchased or gifted credits never cover a shortfall.
export function creditSaleCovered(profile:Profile,net:number){
  // Only a new sale that draws on existing proceeds requires an unfrozen wallet.
  if(profile.creditsFrozen&&net<0)return false;
  return postSellerFunds(profile,net).changes.sellerDebtCents <= (profile.sellerDebtCents??0);
}

export function creditSaleProceeds(gross:number,fee:ReturnType<typeof roundedSaleFees>){
  return gross-fee.commissionCents-fee.licenseCents;
}

export function mediaCommission(grossCents: number, minimumCents: number, basisPoints=mediaCommissionBps) {
  return grossCents === 0 ? 0 : Math.max(minimumCents, Math.round(grossCents*basisPoints/10000));
}

export function bookMediaSale(tx: FirebaseFirestore.Transaction, seller: FirebaseFirestore.DocumentSnapshot,
    input: {id:string; buyerId:string; avatarId:string; mediaId:string; mediaName:string; gross:number;
      stripeFee:number; minimumFeeCents?:number; commissionBps?:number; method:'stripe'|'credits'; position?:number; balanceTransaction?:string;
      merchantTaxCents?:number;notBefore?:number; chargeId?:string; destination?:string; chargeCurrency?:string;chargeAmountMinor?:number; liveMode?:boolean; exchangeRate?:number|null; musicLicense?:MusicLicenseQuote|null;directFee?:DirectFeeLine;creditFee?:ReturnType<typeof roundedSaleFees>;sellerCartFee?:ReturnType<typeof roundedSaleFees>;payout?:PlatformPayout}, balances?:Map<string,Profile>, route?:FirebaseFirestore.DocumentReference) {
  const {id, buyerId, avatarId, mediaId, mediaName, gross, stripeFee, method} = input;
  if (!seller.exists || seller.id === buyerId || !Number.isSafeInteger(gross) || gross < 0 || !gross&&!input.sellerCartFee ||
      !Number.isSafeInteger(stripeFee) || stripeFee < 0) throw Error('Invalid sale');
  const minimumFeeCents = input.minimumFeeCents ?? mediaMinimumFeeCents;
  const commissionBps=input.commissionBps??mediaCommissionBps;
  const direct=input.directFee,rounded=direct!==undefined||method==='credits';
  const profile=balances?.get(seller.id)??seller.data()!;
  const feePolicy=input.sellerCartFee?'seller-basket-ceil-v1':direct?.feePolicy??(method==='credits'?'basket-ceil-v2':'ceil-v1');
  const license=input.musicLicense?(input.sellerCartFee?
    {...input.musicLicense,allocationPolicy:'seller-basket-ceil-v1' as const,reserveCents:input.sellerCartFee.licenseCents,surplusMicros:input.sellerCartFee.licenseRoundingMicros,previousSurplusMicros:0}:direct?.feePolicy==='basket-ceil-v2'?
    {...input.musicLicense,allocationPolicy:direct.feePolicy,reserveCents:direct.licenseCents,surplusMicros:direct.licenseRoundingMicros,previousSurplusMicros:0}:
    rounded?roundMusicSale(input.musicLicense):allocateMusicReserve(input.musicLicense,profile.musicReserveSurplusMicros)):null;
  const breakdown=direct??input.sellerCartFee??input.creditFee??(rounded?roundedSaleFees(gross,license?.royaltyMicros??0,minimumFeeCents,commissionBps):undefined);
  const fee=breakdown?.commissionCents??mediaCommission(gross,minimumFeeCents,commissionBps);
  const reserve=license?.reserveCents??0;
  if(!Number.isSafeInteger(reserve)||reserve<0)throw Error('Invalid music license reserve');
  if(direct&&(method!=='stripe'||!input.chargeId||direct.grossCents!==gross||direct.stripeFeeCents!==stripeFee||
      direct.commissionCents!==fee||direct.licenseCents!==reserve))throw Error('Invalid direct sale');
  const applicationFeeCents=direct?.applicationFeeCents??fee+reserve;
  const merchantTax=input.merchantTaxCents??0;
  if(!Number.isSafeInteger(merchantTax)||merchantTax<0||merchantTax>gross)throw Error('Invalid merchant tax');
  const net = gross - applicationFeeCents - stripeFee - merchantTax;
  const connect=!direct&&input.destination!==undefined;
  if(connect&&(method!=='stripe'||!input.chargeId||!input.chargeCurrency))throw Error('Invalid transfer basis');
  const funds = connect||direct?null:postSellerFunds(profile, net, net);
  if(funds)balances?.set(seller.id,{...profile,...funds.changes});
  const createdAt = admin.firestore.FieldValue.serverTimestamp();
  const fields = {sellerId:seller.id, buyerId, avatarId, mediaId, mediaName, transactionId:id, method,...(input.position&&{position:input.position}),
    grossCents:gross, minimumFeeCents, commissionBps, platformFeeCents:fee, stripeFeeCents:stripeFee, licenseReserveCents:reserve, originalNetCents:net, netCents:net, creditUnit:'cent',
    ...(input.notBefore&&{availableAt:input.notBefore,merchantTaxCents:merchantTax}),
    ...(breakdown&&{...breakdown,feePolicy,applicationFeeCents}),...(input.payout&&{payout:input.payout}),
    ...(direct&&{payoutMethod:'stripe_direct',stripeAccount:direct.account,applicationFeeId:direct.applicationFeeId,
      directFeeOrder:direct.orderKey,feeCurrencyAdjustmentCents:direct.feeCurrencyAdjustmentCents,
      feeCurrencyAdjustmentMicros:direct.feeCurrencyAdjustmentMicros}),
    currency:'eur', createdAt, status:'completed', ...(input.balanceTransaction && {balanceTransaction:input.balanceTransaction, chargeId:input.chargeId})};
  tx.create(seller.ref.collection('sales').doc(id), {...fields, amount:gross/100, platformFee:fee/100,
    ...(license?.schema==='society-download-v1'&&{licenseSocieties:license.allocations!.map(a=>a.society)}),
    sellerEarnings:net/100, credits:connect||direct?0:net,...(connect&&{payoutMethod:'stripe_connect',transferStatus:net>0?'pending':net===0?'no_transfer':'uncovered',
      transferredCents:0,uncoveredCents:Math.max(0,-net),destination:input.destination,chargeCurrency:input.chargeCurrency,
      ...(input.chargeAmountMinor!=null&&{chargeAmountMinor:input.chargeAmountMinor}),exchangeRate:input.exchangeRate??null})});
  tx.create(seller.ref.collection('transactions').doc('sale_'+id), {...fields, userId:seller.id,
    type:direct?'media_direct_sale':connect?'media_connect_sale':'credit_earned', credits:funds?.walletDelta??0});
  tx.update(seller.ref, {...funds?.changes, totalEarnings:admin.firestore.FieldValue.increment(net/100)});
  if(license)bookMusicLicense(tx,id,seller.id,license);
  if(connect&&!input.payout)queueConnectSale(tx,seller.id,id,input.destination!,input.chargeId!,input.chargeCurrency!,
    {grossCents:gross,platformFeeCents:fee,stripeFeeCents:stripeFee,licenseReserveCents:reserve,originalNetCents:net},input.liveMode===true,undefined,input.notBefore);
  if (input.chargeId) {
    tx.create(route ?? seller.ref.firestore.collection('mediaChargeSettlements').doc(input.chargeId),
      {sellerId:seller.id, saleId:id, gross, minimumFeeCents, commissionBps, saleFee:stripeFee, grossChange:0, refundFee:0, net,...(input.notBefore&&{notBefore:input.notBefore,merchantTaxCents:merchantTax}),
        licenseReserveCents:reserve,...(input.payout&&{payout:input.payout}),...(input.sellerCartFee&&{feePolicy,originalCommissionCents:fee}),...(connect&&{payoutMethod:'stripe_connect'}),...(direct&&{payoutMethod:'stripe_direct',
          stripeAccount:direct.account,feePolicy,directFeeOrder:direct.orderKey,applicationFeeId:direct.applicationFeeId,
          directLine:direct.id,applicationFeeCents,liabilityMicros:direct.licenseLiabilityMicros})});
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
