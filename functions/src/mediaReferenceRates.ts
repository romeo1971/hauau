import * as admin from 'firebase-admin';
import {HttpsError} from 'firebase-functions/v2/https';

const source='https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const currencies=['usd','gbp','chf','jpy'];
const dayMs=86400000;
type Rates={date:string;checked:string;rates:Record<string,number>};
export type ReferenceRate={source:'ECB';date:string;currency:string;unitsPerEuroMicros:number;minorUnits:number};
let memory:Rates|undefined,inflight:Promise<Rates>|undefined;
let retryAfter=0;

function usable(rates:Rates|undefined,at:number){
  if(!rates||!/^\d{4}-\d{2}-\d{2}$/.test(rates.date))return false;
  const delta=Math.floor(at/dayMs)*dayMs-Date.parse(rates.date+'T00:00:00Z');
  return delta>=0&&delta<=7*dayMs&&Number.isSafeInteger(rates.rates?.usd)&&rates.rates.usd>0;
}
export function parseMediaRates(xml:string,at:number):Rates {
  const date=/<Cube\s+time=['"](\d{4}-\d\d-\d\d)['"]\s*>/.exec(xml)?.[1];
  if(!date||!xml.includes('European Central Bank'))throw Error('Invalid ECB response');
  const rates:Record<string,number>={};
  for(const entry of xml.matchAll(/<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"](\d+(?:\.\d{1,6})?)['"]\s*\/>/g)){
    const c=entry[1].toLowerCase();
    if(currencies.includes(c)){
      if(rates[c])throw Error('Duplicate ECB rate');
      const [whole,fraction='']=entry[2].split('.');
      rates[c]=Number(whole)*1000000+Number(fraction.padEnd(6,'0'));
    }
  }
  const result={date,rates,checked:new Date(at).toISOString().slice(0,10)};
  if(!usable(result,at))throw Error('Stale or incomplete ECB rates');
  return result;
}
async function load(at:number,day:string):Promise<Rates>{
  const doc=admin.firestore().doc('mediaReferenceRates/ecb'),saved=(await doc.get()).data() as Rates|undefined;
  if(usable(saved,at)&&saved!.checked===day)return saved!;
  try{
    const response=await fetch(source,{signal:AbortSignal.timeout(3500),redirect:'error'});
    if(!response.ok||!response.body)throw Error('ECB unavailable');
    const reader=response.body.getReader(),pieces:Uint8Array[]=[];let n=0;
    for(;;){
      const {value,done}=await reader.read();if(done)break;
      n+=value.length;
      if(n>32768){await reader.cancel();throw Error('Invalid ECB response size');}
      pieces.push(value);
    }
    const latest=parseMediaRates(Buffer.concat(pieces).toString('utf8'),at);
    if(saved&&usable(saved,at)&&latest.date<saved.date)throw Error('ECB data moved backwards');
    await doc.set(latest);return latest;
  }catch{
    if(saved&&usable(saved,at))return saved;
    throw new HttpsError('unavailable','Der Referenzkurs für diese Währung ist derzeit nicht verfügbar.');
  }
}
export async function mediaReferenceRate(currency:string):Promise<ReferenceRate>{
  if(!currencies.includes(currency))throw new HttpsError('failed-precondition','Währung nicht unterstützt.');
  const at=Date.now(),day=new Date(at).toISOString().slice(0,10);
  if((memory?.checked!==day||!usable(memory,at))&&at>=retryAfter){
    inflight??=load(at,day).then(rates=>{
      retryAfter=rates.checked===day?0:at+300000;
      return rates;
    }).catch(error=>{retryAfter=at+300000;throw error;}).finally(()=>{inflight=undefined;});
    memory=await inflight;
  }
  if(!memory||!usable(memory,at)||!Number.isSafeInteger(memory.rates[currency])||memory.rates[currency]<=0)
    throw new HttpsError('unavailable','Der Referenzkurs für diese Währung ist derzeit nicht verfügbar.');
  return {source:'ECB',date:memory.date,currency,unitsPerEuroMicros:memory.rates[currency],minorUnits:currency==='jpy'?1:100};
}

/** Unrounded commission in 10^-8 units of the presentment currency's smallest unit. */
export function fxFeeBasis(amountMinor:number,rate:ReferenceRate){
  if(!Number.isSafeInteger(amountMinor)||amountMinor<0)throw Error('Invalid foreign sale amount');
  const basis=amountMinor===0?0:Math.max(amountMinor*10000000,7*rate.unitsPerEuroMicros*rate.minorUnits);
  if(!Number.isSafeInteger(basis))throw Error('Foreign sale amount out of range');
  return {basis,minor:Math.ceil(basis/100000000)};
}
