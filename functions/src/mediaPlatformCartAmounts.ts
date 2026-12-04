import {allocateBasketUnits} from './mediaBasketAmounts';
import {roundedSaleFees} from './mediaDirectFees';
import {HttpsError} from 'firebase-functions/v1/https';

type Entry={id:string;sellerId:string;gross:number;royaltyMicros:number};
export type PlatformPayout={currency:'eur'|'usd';gross:number;processing:number;commission:number;license:number;net:number;unitsPerEuro:number};

export function checkSellerFeeCoverage(lines:{sellerId:string;gross:number;royaltyMicros:number}[],unitsPerEuro:number){
  const grouped=new Map<string,{gross:number;royalty:number}>();
  for(const l of lines){
    if(!l.gross)continue;
    const seller=grouped.get(l.sellerId)??{gross:0,royalty:0};
    seller.gross+=l.gross;seller.royalty+=l.royaltyMicros;grouped.set(l.sellerId,seller);
  }
  for(const {gross,royalty} of grouped.values()){
    const commission=Math.ceil(Math.max(7*unitsPerEuro,gross/10)),license=Math.ceil(royalty/10000);
    if(commission+license>=gross)throw new HttpsError('failed-precondition','Der Kaufpreis deckt die Gebühren dieses Verkäufers nicht.',{reason:'seller_fee_coverage'});
  }
}

/** Split the charge first among sellers, then allocate each seller's share among its items. */
export function splitSellerAmount(total:number,lines:{sellerId:string;unit:number}[]){
  const groups=new Map<string,number[]>(),out=lines.map(()=>0);
  lines.forEach((l,i)=>{if(l.unit){const idx=groups.get(l.sellerId)??[];idx.push(i);groups.set(l.sellerId,idx);}});
  const sellers=[...groups.keys()],indexes=[...groups.values()];
  const shares=allocateBasketUnits(total,indexes.map(idx=>idx.reduce((sum,i)=>sum+lines[i].unit,0)),sellers);
  indexes.forEach((idx,g)=>{
    const amounts=allocateBasketUnits(shares[g],idx.map(i=>lines[i].unit),idx.map(String));
    idx.forEach((i,j)=>{out[i]=amounts[j];});
  });
  return out;
}

/** EUR ledger amounts. Allocate each seller's independently rounded totals back
 * to their works; a buyer's single processing fee is split across the whole charge. */
export function sellerCartFees(entries:Entry[]){
  const result=new Map<string,ReturnType<typeof roundedSaleFees>>();
  const sellers=new Map<string,Entry[]>();
  for(const entry of entries){
    if(!entry.sellerId||[entry.gross,entry.royaltyMicros].some(n=>!Number.isSafeInteger(n)||n<0))throw Error('Invalid seller fee basis');
    let rows=sellers.get(entry.sellerId);
    if(!rows){rows=[];sellers.set(entry.sellerId,rows);}
    rows.push(entry);
  }
  for(const rows of sellers.values()){
    const gross=rows.map(r=>r.gross),royalties=rows.map(r=>r.royaltyMicros),ids=rows.map(r=>r.id);
    const total=roundedSaleFees(gross.reduce((a,b)=>a+b,0),royalties.reduce((a,b)=>a+b,0));
    const fee=allocateBasketUnits(total.commissionCents,gross,ids);
    const exact=allocateBasketUnits(total.commissionExactMicros,gross,ids);
    const reserve=allocateBasketUnits(total.licenseCents,royalties,ids);
    rows.forEach((row,i)=>{
      if(result.has(row.id))throw Error('Duplicate seller fee position');
      const commissionRoundingMicros=fee[i]*10000-exact[i],licenseRoundingMicros=reserve[i]*10000-royalties[i];
      result.set(row.id,{commissionCents:fee[i],commissionExactMicros:exact[i],licenseCents:reserve[i],
        licenseLiabilityMicros:royalties[i],commissionRoundingMicros,licenseRoundingMicros,
        roundingRevenueMicros:commissionRoundingMicros+licenseRoundingMicros});
    });
  }
  return result;
}

/** When Stripe keeps dollars, sellers receive those dollars. The EUR valuation
 * is for the EUR ledger; it never invents an actual exchange of Stripe funds. */
export function nativeSellerPayouts(entries:Entry[],currency:'eur'|'usd',unitsPerEuro:number,processing:number[],minimumUnitsPerEuro=unitsPerEuro){
  if(!(unitsPerEuro>0)||!Number.isFinite(unitsPerEuro)||entries.length!==processing.length)throw Error('Missing settlement valuation');
  const grouped=new Map<string,number[]>(),out=new Map<string,PlatformPayout>();
  entries.forEach((e,i)=>{const group=grouped.get(e.sellerId)??[];group.push(i);grouped.set(e.sellerId,group);});
  for(const idx of grouped.values()){
    const weights=idx.map(i=>entries[i].gross),ids=idx.map(i=>entries[i].id),royalties=idx.map(i=>entries[i].royaltyMicros);
    const gross=weights.reduce((a,b)=>a+b,0),reserve=Math.ceil(royalties.reduce((a,b)=>a+b,0)/10000);
    const cents=allocateBasketUnits(gross?Math.ceil(Math.max(7*minimumUnitsPerEuro,gross/10)):0,weights,ids);
    const licenses=allocateBasketUnits(Math.round(reserve*unitsPerEuro),royalties,ids);
    idx.forEach((i,j)=>{
      const {id,gross}=entries[i],fee=processing[i];
      out.set(id,{currency,unitsPerEuro,gross,commission:cents[j],license:licenses[j],processing:fee,net:gross-fee-cents[j]-licenses[j]});
    });
  }
  return out;
}
