import {HttpsError} from 'firebase-functions/v1/https';
import {mediaKey} from './mediaPricing';
import {mediaReferenceRate} from './mediaReferenceRates';

export type CartPriceQuote = {
  quoteId:string; chargeCurrency:string; chargeTotalMinor:number; expiresAt:number;
  items:{index:number;currency:string;amountMinor:number;chargeMinor:number}[];
  reference?:{date:string;usdPerEur:number};
};
type Item=Record<string,string|number>;
const lifetime=15*60*1000;
const quoteError=(reason:string)=>new HttpsError('failed-precondition','Bitte den aktuellen Warenkorbpreis erneut bestätigen.',{reason});

export async function makeCartPriceQuote(items:Item[],scope:string,target?:unknown,suppliedId?:unknown):Promise<CartPriceQuote>{
  const chargeCurrency=target??items.find(item=>Number(item.amount)>0)?.currency;
  if(chargeCurrency!=='eur'&&chargeCurrency!=='usd')throw quoteError('quote_changed');
  const mixed=items.some(i=>Number(i.amount)>0&&i.currency!==chargeCurrency);
  const rate=mixed?await mediaReferenceRate('usd'):undefined;
  const result=items.map((item,index)=>{
    const currency=String(item.currency),amountMinor=Number(item.amount);
    if(!['eur','usd'].includes(currency)||!Number.isSafeInteger(amountMinor)||amountMinor<0)throw quoteError('quote_changed');
    let chargeMinor=amountMinor;
    if(amountMinor&&currency!==chargeCurrency){
      const numerator=BigInt(chargeCurrency==='eur'?1000000:rate!.unitsPerEuroMicros);
      const denominator=BigInt(chargeCurrency==='eur'?rate!.unitsPerEuroMicros:1000000);
      chargeMinor=Number((BigInt(amountMinor)*numerator+denominator/BigInt(2))/denominator);
      if(chargeMinor<1||!Number.isSafeInteger(chargeMinor))throw quoteError('quote_changed');
    }
    return {index,currency,amountMinor,chargeMinor};
  });
  const now=Date.now(),slot=Math.floor(now/lifetime),expiresAt=(slot+1)*lifetime;
  const withoutConsent=items.map(({deliveryConsent:ignored,...item})=>item);
  const fingerprint=(n:number)=>mediaKey([scope,chargeCurrency,JSON.stringify(withoutConsent),rate?.date??'',String(rate?.unitsPerEuroMicros??''),String(n)]);
  const quoteId=fingerprint(slot);
  if(suppliedId!=null&&suppliedId!==quoteId)
    throw quoteError(suppliedId===fingerprint(slot-1)?'quote_expired':'quote_changed');
  const chargeTotalMinor=result.reduce((sum,row)=>sum+row.chargeMinor,0);
  if(!Number.isSafeInteger(chargeTotalMinor)||chargeTotalMinor<50)throw new HttpsError('failed-precondition','Der Gesamtbetrag ist für eine Kartenzahlung zu klein.');
  return {quoteId,chargeCurrency,chargeTotalMinor,expiresAt,items:result,...(rate&&{reference:{date:rate.date,usdPerEur:rate.unitsPerEuroMicros/1000000}})};
}
