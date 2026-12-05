import * as admin from 'firebase-admin';
import {HttpsError} from 'firebase-functions/v2/https';
import type Stripe from 'stripe';
import {splitCartAmount} from './campaignCartAmounts';
import {isMusicLicenseSchema,maxMusicRoyaltyMicros,MusicLicenseQuote,MusicLicenseTerms} from './mediaMusicLicense';
import {fxFeeBasis,mediaReferenceRate,ReferenceRate} from './mediaReferenceRates';
import {allocateBasketUnits,basketGroupFees,BasketProgress,initialBasketProgress} from './mediaBasketAmounts';

type Tx=FirebaseFirestore.Transaction;
const ref=(key:string)=>admin.firestore().collection('mediaDirectFeeReservations').doc(key);
const ticks=10000; // millionths of a euro per cent
const now=()=>admin.firestore.FieldValue.serverTimestamp();
const objectId=(value:string|{id:string}|null)=>typeof value==='string'?value:value?.id;

export function roundedSaleFees(gross:number,liability=0,minimum=7,bps=1000){
  const commissionExactMicros=gross===0?0:Math.max(minimum*ticks,gross*bps);
  if([gross,liability,minimum,bps,commissionExactMicros].some(v=>!Number.isSafeInteger(v)||v<0))throw Error('Invalid fee basis');
  const commissionCents=Math.ceil(commissionExactMicros/ticks),licenseCents=Math.ceil(liability/ticks);
  const commissionRoundingMicros=commissionCents*ticks-commissionExactMicros,licenseRoundingMicros=licenseCents*ticks-liability;
  return {commissionCents,licenseCents,commissionExactMicros,licenseLiabilityMicros:liability,commissionRoundingMicros,
    licenseRoundingMicros,roundingRevenueMicros:commissionRoundingMicros+licenseRoundingMicros};
}
export function allocatedFeeBreakdown(basis:number,commissionMinor:number,royaltyMicros:number,licenseCents:number,euroCentsPerUnit:number){
  const commissionExactMicros=Math.round(basis/100000000*euroCentsPerUnit*ticks);
  const commissionRoundingMicros=Math.round(commissionMinor*euroCentsPerUnit*ticks)-commissionExactMicros;
  const licenseRoundingMicros=licenseCents*ticks-royaltyMicros;
  return {commissionCents:Math.round(commissionMinor*euroCentsPerUnit),licenseCents,commissionExactMicros,licenseLiabilityMicros:royaltyMicros,
    commissionRoundingMicros,licenseRoundingMicros,roundingRevenueMicros:commissionRoundingMicros+licenseRoundingMicros};
}
export function allocateCreditCartFees(lines:{id:string;amountMinor:number}[]){
  const group=basketGroupFees(initialBasketProgress(),'eur',lines,lines.map(()=>0));
  return new Map(lines.map((l,i)=>[l.id,allocatedFeeBreakdown(group.basis[i],group.commission[i],0,0,1)]));
}

type FeeInput={id:string;amountMinor:number;musicLicense?:MusicLicenseTerms|null};
export type BasketGroup={id:string;sellerId:string;account:string;currency:string;lines:{id:string;amountMinor:number}[]};
type GroupLink={id:string;group:string};
const basketRef=(id:string)=>admin.firestore().collection('mediaDirectFeeBaskets').doc(id);
export async function registerDirectFeeBasket(tx:Tx,id:string,input:{groups:BasketGroup[]}){
  if(!/^[a-f0-9]{64}$/.test(id)||!input.groups.length||new Set(input.groups.map(g=>g.id)).size!==input.groups.length)
    throw Error('Invalid checkout basket');
  const saved=await tx.get(basketRef(id));
  if(saved.exists){
    if(JSON.stringify(saved.get('groups').map((g:BasketGroup)=>[g.id,g.sellerId,g.account,g.currency,g.lines.map(l=>[l.id,l.amountMinor])]))!==
       JSON.stringify(input.groups.map(g=>[g.id,g.sellerId,g.account,g.currency,g.lines.map(l=>[l.id,l.amountMinor])])))
      throw Error('Basket quote changed');
    return;
  }
  const currencies=[...new Set(input.groups.map(g=>g.currency))].filter(c=>c!=='eur');
  const referenceRates=Object.fromEntries(await Promise.all(currencies.map(async c=>[c,await mediaReferenceRate(c)])));
  tx.create(saved.ref,{groups:input.groups,referenceRates,completed:0,progress:initialBasketProgress(),paid:[],createdAt:now()});
}
type FrozenLine={id:string;amountMinor:number;commissionMinor:number;licenseMinor:number;maxRoyaltyMicros:number;
  declarationId?:string;sourceVersion?:string};
export type DirectFeeReservation={orderKey:string;sellerId:string;account:string;currency:string;
  applicationFeeAmount:number;lines:FrozenLine[];feePolicy:'ceil-v1'|'basket-ceil-v2';referenceRate?:ReferenceRate;
  basket?:GroupLink;before?:BasketProgress};
export type DirectFeeLine=ReturnType<typeof roundedSaleFees>&{id:string;grossCents:number;stripeFeeCents:number;
  feePolicy?:DirectFeeReservation['feePolicy'];
  applicationFeeCents:number;feeCurrencyAdjustmentCents:number;feeCurrencyAdjustmentMicros:number;applicationFeeId:string;account:string;orderKey:string;
  chargeAmountMinor:number;commissionMinor:number;chargeCurrency:string;referenceRate?:ReferenceRate;valuation:string};
export type DirectFeeSettlement={chargeId:string;feeId:string;feeCurrency:string;initialFeeMinor:number;retainedFeeMinor:number;
  grossCents:number;chargeMinor:number;feeMinorPerEuroCent:number;balanceCurrency:string;balanceMinor:number;lines:DirectFeeLine[];progress?:BasketProgress};

/** Freeze the quote in the same transaction that opens the checkout. No cross-sale carry exists. */
export async function reserveDirectFees(tx:Tx,input:{orderKey:string;sellerId:string;account:string;currency:string;lines:FeeInput[];basket?:GroupLink}){
  const {orderKey,sellerId,account,currency}=input;
  if(!/^[a-f0-9]{64}$/.test(orderKey)||!/^acct_[a-z\d_]+$/i.test(account)||!sellerId||!input.lines.length||
     !/^[a-z]{3}$/.test(currency)||new Set(input.lines.map(l=>l.id)).size!==input.lines.length)throw Error('Invalid direct checkout');
  const doc=await tx.get(ref(orderKey));
  const prior=doc.data();
  const basket=input.basket?await tx.get(basketRef(input.basket.id)):null;
  if(basket){
    const group=(basket.get('groups') as BasketGroup[])?.[basket.get('completed')];
    if(!group||group.id!==orderKey||input.basket!.group!==group.id||group.sellerId!==sellerId||group.account!==account||
      group.currency!==currency||group.lines.length!==input.lines.length||group.lines.some((l,i)=>l.id!==input.lines[i].id||l.amountMinor!==input.lines[i].amountMinor))
      throw new HttpsError('failed-precondition','Warenkorb oder Zahlungsreihenfolge hat sich geändert.');
  }
  const before=(basket?.get('progress') as BasketProgress|undefined)??initialBasketProgress();
  const frozenRate:ReferenceRate|undefined=prior?.referenceRate??basket?.get('referenceRates')?.[currency];
  const rate=currency==='eur'?undefined:frozenRate??await mediaReferenceRate(currency);
  const lines=input.lines.map(({id,amountMinor,musicLicense})=>{
    if(!Number.isSafeInteger(amountMinor)||amountMinor<=0||!id)throw Error('Invalid direct line');
    if(musicLicense&&(currency!=='eur'||musicLicense.grossCents!==amountMinor||musicLicense.sellerId!==sellerId))
      throw Error('Music terms do not match fee quote');
    // Tax-inclusive gross gives the upper limit before Checkout learns the billing address.
    const maxRoyaltyMicros=musicLicense?maxMusicRoyaltyMicros(musicLicense,amountMinor):0;
    const fee=roundedSaleFees(amountMinor,maxRoyaltyMicros);
    return {id,amountMinor,maxRoyaltyMicros,licenseMinor:fee.licenseCents,commissionMinor:rate?fxFeeBasis(amountMinor,rate).minor:fee.commissionCents,
      ...(musicLicense&&{declarationId:musicLicense.declarationId,sourceVersion:musicLicense.sourceVersion})};
  });
  const usesBasket=prior?.feePolicy!=='ceil-v1';
  if(usesBasket){
    const shares=basketGroupFees(before,currency,lines,lines.map(l=>l.maxRoyaltyMicros),rate);
    lines.forEach((l,i)=>{l.commissionMinor=shares.commission[i];l.licenseMinor=shares.license[i];});
  }
  const total=lines.reduce((n,l)=>n+l.amountMinor,0);
  const applicationFeeAmount=lines.reduce((n,l)=>n+l.commissionMinor+l.licenseMinor,0);
  if(applicationFeeAmount<0||applicationFeeAmount>=total)throw new HttpsError('failed-precondition','Der Kaufpreis deckt die Gebühren nicht.');
  const quote:DirectFeeReservation={orderKey,sellerId,account,currency,lines,applicationFeeAmount,feePolicy:usesBasket?'basket-ceil-v2':'ceil-v1',
    ...(usesBasket&&{before}),...(input.basket&&{basket:input.basket}),...(rate&&{referenceRate:rate})};
  if(doc.exists){
    const old=doc.data()!;
    if(old.state!=='reserved'||old.account!==account||old.sellerId!==sellerId||old.currency!==currency||
       old.lines.length!==lines.length||lines.some((l,i)=>Object.entries(l).some(([k,v])=>old.lines[i][k]!==v)))
      throw Error('Direct fee reservation changed');
    return quote;
  }
  tx.create(doc.ref,{...quote,state:'reserved',createdAt:now()});
  return quote;
}

export async function releaseDirectFees(tx:Tx,orderKey:string) {
  const doc=await tx.get(ref(orderKey));
  if(doc.get('state')==='reserved')tx.update(doc.ref,{state:'released',releasedAt:now()});
}

export async function consumeDirectFees(tx:Tx,quote:DirectFeeReservation,settled:DirectFeeSettlement) {
  const doc=await tx.get(ref(quote.orderKey));
  if(doc.get('state')==='settled'&&doc.get('settlement.chargeId')===settled.chargeId)return;
  if(doc.get('state')!=='reserved'||doc.get('account')!==quote.account||doc.get('applicationFeeAmount')!==quote.applicationFeeAmount)
    throw Error('Direct fee reservation unavailable');
  if(quote.basket){
    const basket=await tx.get(basketRef(quote.basket.id)),index=basket.get('completed'),group=basket.get('groups')?.[index];
    if(!settled.progress||group?.id!==quote.orderKey)throw Error('Basket settlement out of sequence');
    tx.update(basket.ref,{completed:index+1,progress:settled.progress,paid:[...basket.get('paid'),{orderKey:quote.orderKey,chargeId:settled.chargeId}]});
  }
  tx.update(doc.ref,{state:'settled',settledAt:now(),settlement:settled});
}

// Each action requests a cumulative amount. Persist the one outstanding Stripe request so two
// simultaneous refunds can never both send the same difference with different idempotency keys.
export async function refundApplicationFeeTo(stripe:Stripe,feeId:string,targetRefund:number){
  if(!feeId&&!targetRefund)return 0;
  const db=admin.firestore(),lock=db.collection('mediaDirectFeeCorrections').doc(feeId);
  for(let turn=0;turn<6;turn++){
    const fee=await stripe.applicationFees.retrieve(feeId);
    if(!Number.isSafeInteger(targetRefund)||targetRefund<0||targetRefund>fee.amount)throw Error('Invalid application-fee correction');
    const plan=await db.runTransaction(async tx=>{
      const state=await tx.get(lock);
      if(state.get('pending'))return state.get('pending') as {from:number;to:number;key:string};
      if(fee.amount_refunded>=targetRefund)return null;
      const pending={from:fee.amount_refunded,to:targetRefund,key:'media-app-fee-'+feeId+'-'+fee.amount_refunded+'-'+targetRefund};
      tx.set(lock,{pending},{merge:true});
      return pending;
    });
    if(!plan)return fee.amount_refunded;
    let row:Stripe.FeeRefund|undefined;
    for await(const previous of stripe.applicationFees.listRefunds(feeId,{limit:100})){
      if(previous.metadata?.correction===plan.key){row=previous;break;}
    }
    if(!row){
      const latest=await stripe.applicationFees.retrieve(feeId);
      if(latest.amount_refunded===plan.from)row=await stripe.applicationFees.createRefund(feeId,{amount:plan.to-plan.from,
        metadata:{correction:plan.key}},{idempotencyKey:plan.key});
      else if(latest.amount_refunded<plan.to)throw Error('Concurrent external application-fee refund requires reconciliation');
    }
    if(row&&(objectId(row.fee)!==feeId||row.currency!==fee.currency||row.amount!==plan.to-plan.from))throw Error('Mismatched fee refund');
    await db.runTransaction(async tx=>{
      const doc=await tx.get(lock);
      if(doc.get('pending.key')===plan.key)tx.update(lock,{pending:admin.firestore.FieldValue.delete(),updatedAt:now()});
    });
  }
  throw Error('Application-fee reconciliation pending');
}

/** Here only the actual connected charge, balance transaction and the platform's own ApplicationFee are accepted. */
export async function settleDirectFees(stripe:Stripe,quote:DirectFeeReservation,charge:Stripe.Charge,balance:Stripe.BalanceTransaction,
    evidence?:MusicLicenseQuote|Record<string,MusicLicenseQuote>|null):Promise<DirectFeeSettlement>{
  const feeId=objectId(charge.application_fee);
  const total=quote.lines.reduce((n,l)=>n+l.amountMinor,0);
  if(!!feeId!==!!quote.applicationFeeAmount||!charge.paid||charge.amount!==total||charge.currency!==quote.currency||(charge.application_fee_amount??0)!==quote.applicationFeeAmount||
     objectId(charge.balance_transaction)!==balance.id||balance.amount<=0)throw Error('Awaiting confirmed direct charge and application fee');
  const fee=feeId?await stripe.applicationFees.retrieve(feeId,{expand:['balance_transaction']}):
    {id:'',currency:charge.currency,amount:0,charge:charge.id,account:quote.account,livemode:charge.livemode};
  if(objectId(fee.charge)!==charge.id||objectId(fee.account)!==quote.account||fee.livemode!==charge.livemode||fee.amount<0||
     fee.currency===quote.currency&&fee.amount!==quote.applicationFeeAmount)throw Error('Application fee differs from checkout');
  const rate=quote.referenceRate;
  const euroCharge=charge.currency==='eur'?total:balance.currency==='eur'?balance.amount:
    rate?Math.round(total*100/rate.minorUnits*1000000/rate.unitsPerEuroMicros):0;
  if(!Number.isSafeInteger(euroCharge)||euroCharge<=0)throw Error('Awaiting an executed EUR conversion for the direct charge');
  const weights=quote.lines.map(l=>l.amountMinor),gross=splitCartAmount(euroCharge,weights);
  const appCosts=balance.fee_details.filter(f=>f.type==='application_fee');
  if(quote.applicationFeeAmount&&!appCosts.length||balance.fee_details.some(f=>f.currency!==balance.currency)||
     balance.fee_details.reduce((sum,f)=>sum+f.amount,0)!==balance.fee)throw Error('Awaiting direct charge fee breakdown');
  const providerFee=balance.fee-appCosts.reduce((n,f)=>n+f.amount,0);
  if(!Number.isSafeInteger(providerFee)||providerFee<0)throw Error('Invalid payment processing fee');
  const stripeFees=splitCartAmount(Math.round(providerFee*euroCharge/balance.amount),weights);
  const feeMinorPerEuroCent=fee.currency==='eur'?1:fee.currency===charge.currency?total/euroCharge:
    fee.currency===balance.currency?balance.amount/euroCharge:fee.amount/(quote.applicationFeeAmount*euroCharge/total);
  const royalties=quote.lines.map(l=>{
    const music=evidence&&('schema' in evidence&&isMusicLicenseSchema(evidence.schema)?evidence as MusicLicenseQuote:
      (evidence as Record<string,MusicLicenseQuote>)[l.id]);
    if(l.maxRoyaltyMicros>0&&(!music||music.sellerId!==quote.sellerId||music.grossCents!==l.amountMinor||
       music.declarationId!==l.declarationId||music.sourceVersion!==l.sourceVersion||music.royaltyMicros>l.maxRoyaltyMicros))
      throw Error('Awaiting confirmed royalty');
    return l.maxRoyaltyMicros?music!.royaltyMicros:0;
  });
  const shares=quote.feePolicy==='basket-ceil-v2'?basketGroupFees(quote.before!,quote.currency,quote.lines,royalties,rate):undefined;
  const lines=quote.lines.map((l,i)=>{
    const fees=shares?allocatedFeeBreakdown(shares.basis[i],shares.commission[i],royalties[i],shares.license[i],euroCharge/total):
      rate?foreignSaleFees(l.amountMinor,rate,euroCharge/total):roundedSaleFees(gross[i],royalties[i]);
    return {...fees,feePolicy:quote.feePolicy,id:l.id,grossCents:gross[i],stripeFeeCents:stripeFees[i],applicationFeeCents:fees.commissionCents+fees.licenseCents,
      feeCurrencyAdjustmentCents:0,feeCurrencyAdjustmentMicros:0,applicationFeeId:fee.id,orderKey:quote.orderKey,account:quote.account,
      chargeAmountMinor:l.amountMinor,chargeCurrency:charge.currency,commissionMinor:l.commissionMinor,...(rate&&{referenceRate:rate}),
      valuation:charge.currency==='eur'?'presentment_eur':balance.currency==='eur'?'executed_stripe_rate':'ecb_reference'};
  });
  const expected=lines.reduce((n,l)=>n+l.applicationFeeCents,0);
  const target=rate?fee.amount:Math.min(fee.amount,Math.round(expected*feeMinorPerEuroCent));
  const refunded=await refundApplicationFeeTo(stripe,fee.id,fee.amount-target);
  const retainedFeeMinor=fee.amount-refunded;
  const actual=allocateBasketUnits(Math.round(retainedFeeMinor/feeMinorPerEuroCent),lines.map(l=>l.applicationFeeCents).some(Boolean)?lines.map(l=>l.applicationFeeCents):weights,quote.lines.map(l=>l.id));
  lines.forEach((l,i)=>{l.feeCurrencyAdjustmentCents=actual[i]-l.applicationFeeCents;l.applicationFeeCents=actual[i];
    l.feeCurrencyAdjustmentMicros=actual[i]*ticks-l.commissionExactMicros-l.licenseLiabilityMicros-l.roundingRevenueMicros;});
  return {feeId:fee.id,chargeId:charge.id,feeCurrency:fee.currency,initialFeeMinor:fee.amount,retainedFeeMinor,grossCents:euroCharge,
    feeMinorPerEuroCent,chargeMinor:total,balanceCurrency:balance.currency,balanceMinor:balance.amount,lines,...(shares&&{progress:shares.next})};
}

export function foreignSaleFees(minor:number,rate:ReferenceRate,eurCentsPerMinor:number){
  const {basis,minor:fee}=fxFeeBasis(minor,rate),commissionExactMicros=Math.round(basis/100000000*eurCentsPerMinor*ticks);
  const commissionRoundingMicros=Math.round((fee-basis/100000000)*eurCentsPerMinor*ticks);
  return {commissionCents:Math.round(fee*eurCentsPerMinor),licenseCents:0,commissionExactMicros,licenseLiabilityMicros:0,
    commissionRoundingMicros,licenseRoundingMicros:0,roundingRevenueMicros:commissionRoundingMicros};
}
