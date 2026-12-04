import {HttpsError} from 'firebase-functions/v1/https';
import type Stripe from 'stripe';
import {checkoutScope} from './mediaCheckoutScope';
import {MusicLicenseTerms,MusicLicenseQuote,settleMusicLicenseLine} from './mediaMusicLicense';

type CartProduct = {unit:number;bundle?:{index:number};musicLicense?:MusicLicenseTerms};
export type TaxLineBinding = {index:number;line:string;price:string;product:string};
const mismatch=()=>new HttpsError('failed-precondition','Die Steuerpositionen stimmen nicht mit der Bestellung überein.',{reason:'music_review'});

function stripeItems(stripe:Stripe,session:string,account:string){
  return stripe.checkout.sessions.listLineItems(session,{limit:100,expand:['data.price.product']},checkoutScope(account));
}

// Inline Stripe prices and products get their permanent IDs on creation. Bind them before returning the URL.
export async function bindCartTaxLines(stripe:Stripe,session:string,account:string,order:string,lines:CartProduct[],omitFree=false){
  const expected=lines.filter(line=>(!line.bundle||line.bundle.index===0)&&(!omitFree||line.unit>0)).length;
  const bindings=new Map<number,TaxLineBinding>();
  for await(const row of stripeItems(stripe,session,account)){
    const price=row.price,product=price?.product;
    if(!price||!product||typeof product==='string'||product.deleted)throw mismatch();
    const key=product.metadata.hauau_line;
    if(product.metadata.hauau_order!==order||!/^\d+$/.test(key))throw mismatch();
    const index=Number(key),line=lines[index];
    if(!line||String(index)!==key||line.bundle&&line.bundle.index!==0||omitFree&&line.unit===0||bindings.has(index)||
      row.currency!=='eur'||price.currency!=='eur'||row.quantity!==1||price.unit_amount!==line.unit)throw mismatch();
    bindings.set(index,{index,line:row.id,price:price.id,product:product.id});
  }
  if(bindings.size!==expected)throw mismatch();
  return [...bindings.values()];
}

export async function cartMusicQuotes(stripe:Stripe,session:Stripe.Checkout.Session,account:string,
  lines:CartProduct[],bindings:TaxLineBinding[],paidAt:number){
  const expected=new Map(bindings.map(binding=>[binding.line,binding]));
  const quotes:Record<string,MusicLicenseQuote>={};
  let tax=0,gross=0;
  for await(const row of stripeItems(stripe,session.id,account)){
    const bound=expected.get(row.id),price=row.price,product=price?.product;
    if(!bound||!price||!product||typeof product==='string'||product.deleted||bound.price!==price.id||
       bound.product!==product.id||row.quantity!==1||price.unit_amount!==lines[bound.index].unit||
       row.amount_discount!==0||row.amount_total!==lines[bound.index].unit||row.currency!==session.currency||
       !Number.isSafeInteger(row.amount_tax)||row.amount_tax<0||row.amount_tax>row.amount_total)throw mismatch();
    expected.delete(row.id);tax+=row.amount_tax;gross+=row.amount_total;
    const terms=lines[bound.index].musicLicense;
    if(terms)quotes[String(bound.index)]=settleMusicLicenseLine(terms,session,row,paidAt,account);
  }
  if(expected.size||gross!==session.amount_total||tax!==session.total_details?.amount_tax)throw mismatch();
  return quotes;
}
