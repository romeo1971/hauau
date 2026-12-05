import * as admin from 'firebase-admin';
import {createHash} from 'node:crypto';
import {HttpsError} from 'firebase-functions/v1/https';
import {territoryCodes} from './musicRightsDeclaration';
import {runMediaTransaction} from './mediaPricing';

export const downloadUsage={audio:'audioDownload',video:'videoDownload',image:'imageDownload',document:'documentDownload'} as const;
type Usage=typeof downloadUsage[keyof typeof downloadUsage];
export type Tariff={society:string;usage:Usage;country:string;active:boolean;contractReference:string;
  validFrom:string;validUntil:string;taxCode:string;basis:'net'|'gross';rateBps:number;minimumMicros:number;fixedMicros:number};
export type TariffVersion={terms:Tariff;revision:string};
export type CountryRates=Record<string,TariffVersion[]>;
const db=()=>admin.firestore();
const entries=()=>db().collection('musicLicenseSettings').doc('tariffs').collection('countries');
const dayFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'});
export const licenseDay=(time:number)=>dayFormat.format(time);
export const isLicenseDate=(s:unknown):s is string=>{
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
  const t=new Date(s+'T00:00:00Z');return Number.isFinite(t.getTime())&&t.toISOString().slice(0,10)===s;
};
const scopeKey=(society:string,usage:Usage)=>createHash('sha256').update(JSON.stringify([society,usage])).digest('hex');
const fail=(msg:string)=>new HttpsError('invalid-argument',msg);
const validKey=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{64}_[A-Z]{2}$/.test(s);

function validated(raw:Tariff):Tariff{
  if(!raw||typeof raw.society!=='string'||!raw.society.trim()||raw.society.length>120||/[,;\x00-\x1f\x7f]/.test(raw.society)||
    !Object.values(downloadUsage).includes(raw.usage)||!territoryCodes.has(raw.country)||typeof raw.active!=='boolean'||
    !isLicenseDate(raw.validFrom)||!isLicenseDate(raw.validUntil)||raw.validFrom>raw.validUntil||
    typeof raw.contractReference!=='string'||!raw.contractReference.trim()||raw.contractReference.length>300||
    !/^txcd_\d{8}$/.test(raw.taxCode)||!['gross','net'].includes(raw.basis)||
    ![raw.minimumMicros,raw.fixedMicros,raw.rateBps].every(n=>Number.isSafeInteger(n)&&n>=0)||
    raw.rateBps>10000||!Number.isSafeInteger(raw.minimumMicros+raw.fixedMicros))
    throw fail('Gesellschaft, Downloadart, Land und vollständige gültige Vertragskonditionen angeben.');
  return {society:raw.society.trim().normalize('NFC').replace(/\s+/g,' ').toUpperCase(),usage:raw.usage,country:raw.country,
    active:raw.active,contractReference:raw.contractReference.trim(),validFrom:raw.validFrom,validUntil:raw.validUntil,
    taxCode:raw.taxCode,basis:raw.basis,rateBps:raw.rateBps,minimumMicros:raw.minimumMicros,fixedMicros:raw.fixedMicros};
}

export async function adminTariffs(uid:string,input:any){
  if(input.operation==='tariffList'){
    if(input.after!=null&&!validKey(input.after))throw fail('Ungültige Tarifseite.');
    let q=entries().orderBy(admin.firestore.FieldPath.documentId());
    if(input.after)q=q.startAfter(input.after);
    const page=await q.limit(101).get(),rows=page.docs.slice(0,100).map(d=>({id:d.id,...d.data()}));
    return {rows,next:page.size>100?rows[99].id:null};
  }
  const terms=validated(input.terms),key=scopeKey(terms.society,terms.usage)+'_'+terms.country,ref=entries().doc(key);
  if(input.id!=null&&input.id!==key)throw fail('Gesellschaft, Downloadart und Land bilden den festen Schlüssel dieses Tarifs.');
  const rev=ref.collection('versions').doc();
  return runMediaTransaction(db(),async tx=>{
    const current=await tx.get(ref);
    if(current.exists&&JSON.stringify(validated(current.get('terms')))===JSON.stringify(terms))return {id:key,...current.data()};
    if((input.revision??null)!==(current.get('revision')??null))throw new HttpsError('aborted','Der Tarif wurde zwischenzeitlich geändert. Bitte neu laden.');
    // Stripe uses one product tax classification for the item before learning the customer's billing country.
    const usageRef=db().collection('musicLicenseSettings').doc('tariffs').collection('downloadUsages').doc(terms.usage);
    if(terms.active){
      await tx.get(usageRef);
      const others=await tx.get(entries().where('terms.usage','==',terms.usage).select('terms'));
      if(others.docs.some(d=>{
        const t=d.get('terms') as Tariff;
        return d.id!==key&&t.active&&t.taxCode!==terms.taxCode&&terms.validFrom<=t.validUntil&&t.validFrom<=terms.validUntil;
      }))throw fail('Für dieselbe Downloadart muss der Stripe-Produktsteuercode im gemeinsamen Gültigkeitszeitraum übereinstimmen.');
      // Keep the set check serialized, including concurrent additions and future-dated changes.
      tx.set(usageRef,{taxCode:terms.taxCode,revision:rev.id});
    }
    const record={terms,revision:rev.id,updatedBy:uid,updatedAt:Date.now()};
    tx.create(rev,record);tx.set(ref,record);return {id:key,...record};
  });
}

// A country is available only if every required society covers this download there.
export async function negotiatedCountries(tx:FirebaseFirestore.Transaction,societies:string[],usage:Usage,territories:string[],day:string):Promise<CountryRates>{
  const countries:CountryRates={};
  const prefixes=societies.map(society=>scopeKey(society,usage)+'_');
  // Named territories have deterministic references. Only a worldwide declaration needs a range query.
  const pages=territories.includes('WORLD')
    ?await Promise.all(prefixes.map(async prefix=>(await tx.get(entries().orderBy(admin.firestore.FieldPath.documentId())
      .startAt(prefix+'AA').endAt(prefix+'ZZ'))).docs))
    :await Promise.all(prefixes.map(prefix=>territories.length?tx.getAll(...territories.map(c=>entries().doc(prefix+c))):Promise.resolve([])));
  for(const page of pages)for(const doc of page){
    if(!doc.exists)continue;
    const terms=doc.get('terms') as Tariff;
    if(terms.active&&terms.validFrom<=day&&day<=terms.validUntil&&(territories.includes('WORLD')||territories.includes(terms.country))){
      (countries[terms.country]??=[]).push({revision:doc.get('revision'),terms});
    }
  }
  for(const [country,rates] of Object.entries(countries)){
    if(rates.length!==societies.length||new Set(rates.map(r=>r.terms.taxCode)).size!==1)delete countries[country];
  }
  return countries;
}

export function tariffAmounts(rates:TariffVersion[],gross:number,tax:number){
  return rates.map(({terms:t,revision})=>{
    const basisCents=t.basis==='gross'?gross:gross-tax;
    const royaltyMicros=t.fixedMicros+Math.max(t.minimumMicros,basisCents*t.rateBps);
    if(!Number.isSafeInteger(royaltyMicros)||royaltyMicros<0)throw Error('Invalid license amount');
    return {society:t.society,contractReference:t.contractReference,revision,usage:t.usage,country:t.country,
      basis:t.basis,basisCents,rateBps:t.rateBps,minimumMicros:t.minimumMicros,fixedMicros:t.fixedMicros,royaltyMicros};
  });
}
