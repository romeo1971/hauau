import * as admin from 'firebase-admin';
import {HttpsError} from 'firebase-functions/v1/https';
import type Stripe from 'stripe';
import type {MediaOffer} from './mediaPricing';
import {isVerifiedStillImage} from './verifiedStillImage';
import {sourcePath} from './mediaMoment';
import {hasNegotiatedFeeConsent} from './sellerFees';
import {storageObjectPath} from './mediaDeletion';
import {maxSingleMs} from './trackDuration';
import {createHash} from 'node:crypto';
import {adminTariffs,CountryRates,downloadUsage,isLicenseDate,licenseDay,negotiatedCountries,tariffAmounts,TariffVersion} from './negotiatedTariffs';

// Published single-download terms. Enabling them requires the operator's contract.
export const musicTariffSource = 'https://www.gema.de/de/musiknutzer/tarifuebersicht/tarif-vr-od-7';
const microsPerCent = 10000;
const singleMinimumMicros = 91000;
const singleRateBps = 1025;
const validId = (id:unknown):id is string => typeof id==='string' && id.length>0 && id.length<=512 && !id.includes('/');
const denied = (text:string) => new HttpsError('failed-precondition',text,{reason:'music_license'});
const review = () => new HttpsError('failed-precondition','Gebiet, Zahlungs- oder Steuernachweis der Musiklizenz prüfen.',{reason:'music_review'});
const contracts = () => admin.firestore().collection('musicLicenseSettings').doc('contract');
const sales = (month:string) => admin.firestore().collection('musicLicenseReports').doc(month).collection('sales');
type Contract = {active:true;tariff:'VR-OD7';territory:'DE';contractReference:string;validFrom:string;validUntil:string;
  taxLiability:'seller';audioTaxCode:string;musicVideoTaxCode:string;priceOnlyBasisConfirmed:true;
  territoryControlConfirmed:true;standardSingleRatesConfirmed:true};

const isDay=isLicenseDate;

export function validatedMusicContract(input:any):Contract|{active:false} {
  if(input?.active===false)return {active:false};
  if(input?.active!==true || input.tariff!=='VR-OD7'||input.territory!=='DE'||
    typeof input.contractReference!=='string'||!input.contractReference.trim()||input.contractReference.length>300||
    !isDay(input.validFrom)||!isDay(input.validUntil)||input.validFrom>input.validUntil||
    input.taxLiability!=='seller'||
    ![input.audioTaxCode,input.musicVideoTaxCode].every(code=>typeof code==='string'&&/^txcd_\d{8}$/.test(code))||
    input.priceOnlyBasisConfirmed!==true||input.territoryControlConfirmed!==true||input.standardSingleRatesConfirmed!==true)
    throw new HttpsError('invalid-argument','Vertragsdaten, Gebietsprüfung und Steuerkonfiguration vollständig angeben.');
  return {active:true,tariff:'VR-OD7',territory:'DE',contractReference:input.contractReference.trim(),
    validFrom:input.validFrom,validUntil:input.validUntil,taxLiability:input.taxLiability,audioTaxCode:input.audioTaxCode,
    musicVideoTaxCode:input.musicVideoTaxCode,priceOnlyBasisConfirmed:true,territoryControlConfirmed:true,standardSingleRatesConfirmed:true};
}

export type MusicLicenseTerms = {schema:'gema-single-v1'|'society-download-v1';contractRevision:string;contractReference:string;tariff:string;
  territory:string;validFrom:string;validUntil:string;avatarId:string;mediaType:string;documentId:string;sellerId:string;mediaName:string;
  declarationId:string;sourceVersion:string;workReference:string;societies?:string[];durationMs:number;grossCents:number;taxAccount:string|null;taxCode:string;
  rateBps:number;minimumMicros:number;countryRates?:CountryRates;rates?:TariffVersion[];legacyGermany?:MusicLicenseTerms};
export type MusicLicenseQuote = MusicLicenseTerms & {paidAt:number;sessionId:string;taxCents:number;netBasisCents:number;taxCalculationId?:string;
  invoiceTaxAmounts?:Stripe.InvoiceAddLinesParams.Line.TaxAmount[];allocations?:ReturnType<typeof tariffAmounts>;
  royaltyMicros:number;reserveCents:number;surplusMicros:number;previousSurplusMicros:number;allocationPolicy?:'ceil-v1'|'basket-ceil-v2'|'seller-basket-ceil-v1';stripeLineId?:string};
export const isMusicLicenseSchema=(schema:unknown)=>schema==='gema-single-v1'||schema==='society-download-v1';
export const needsMusicTariff=(kind:unknown)=>kind==='gemaFull'||kind==='gemaPartial'||kind==='collective';
export function directSaleTerritories(rights?:{kind?:string;societyRegistered?:boolean;territories?:string[]}|null){
  if((rights?.kind==='direct'||rights?.kind==='noMusic')&&rights.societyRegistered===false&&rights.territories?.length&&
    !rights.territories.includes('WORLD'))return rights.territories;
  return undefined;
}
export function checkDirectSaleCountry(territories:string[]|undefined,country:unknown){
  if(territories&&(typeof country!=='string'||!territories.includes(country)))throw review();
}
export const isGemaReservation=(t?:MusicLicenseTerms|null)=>t?.schema==='gema-single-v1'||!!t?.legacyGermany;
type Context = {buyerId:string|null;grossCents:number;currency:string;method:'stripe'|'credits'|'free';bundle:boolean;
  sellerAccount?:string;sellerProfile?:FirebaseFirestore.DocumentData;generation?:string;platformMerchant?:boolean};

async function currentMusicSource(offer:MediaOffer,generation?:string) {
  const expected=offer.musicRights?.sourceGeneration;
  if(!expected){
    const r=offer.musicRights;
    if((r?.kind!=='noMusic'&&r?.kind!=='direct')||!/^https?:\/\//i.test(offer.mediaUrl))return false;
    let url:URL;
    try {url=new URL(offer.mediaUrl);} catch {return false;}
    if(!admin.app().options.storageBucket)return !url.hostname.endsWith('.googleapis.com')&&
      !['localhost','127.0.0.1','[::1]'].includes(url.hostname);
    return storageObjectPath(offer.mediaUrl,admin.storage().bucket().name)===null;
  }
  if(generation!==undefined)return generation===expected;
  const path=sourcePath(offer,offer.mediaUrl);
  if(!path)return false;
  try {return String((await admin.storage().bucket().file(path).getMetadata())[0].generation)===expected;}
  catch(error){if(Number((error as {code?:number}).code)===404)return false;throw error;}
}

/** Downloads, public samples and use in advertising have separate rights. */
export async function permitsMusicSample(offer:MediaOffer,generation?:string) {
  const rights=offer.musicRights;
  if(!rights)return offer.mediaType==='image'&&!!admin.app().options.storageBucket&&isVerifiedStillImage(offer,generation);
  return (rights.kind==='noMusic'&&(!rights.territories?.length||rights.territories.includes('WORLD'))||
    rights.kind==='direct'&&rights.territories?.includes('WORLD')===true)
    && await currentMusicSource(offer,generation);
}

export async function publicMusicOffer(tx:FirebaseFirestore.Transaction,offer:MediaOffer,bundle=false) {
  if(offer.musicRights?.societyRegistered===false&&await permitsMusicSample(offer))return {musicTdmReserved:false,licensedDownload:false};
  if(directSaleTerritories(offer.musicRights)){
    return !bundle&&offer.saleRights&&offer.cents>0&&await currentMusicSource(offer)?{musicTdmReserved:false,licensedDownload:true}:null;
  }
  if(!needsMusicTariff(offer.musicRights?.kind))return null;
  // Only test whether an offer can be advertised as available. Checkout freezes the actual seller / tax account.
  try {
    const profile=await tx.get(offer.avatar.ref.firestore.collection('users').doc(offer.sellerId));
    const license=await quoteMusicLicense(tx,[offer],{buyerId:null,method:'stripe',currency:offer.currency,
      grossCents:offer.cents,bundle,sellerAccount:profile.get('stripeConnectAccountId'),sellerProfile:profile.data()});
    return {musicTdmReserved:isGemaReservation(license),licensedDownload:!!license};
  } catch(error) {
    if((error as {details?:{reason?:string}}).details?.reason==='music_license')return null;
    throw error;
  }
}

export async function quoteMusicLicense(tx:FirebaseFirestore.Transaction,offers:MediaOffer[],context:Context):Promise<MusicLicenseTerms|null> {
  if(!offers.length)throw denied('Angaben zum Inhalt fehlen.');
  let music:MediaOffer|undefined;
  for(const offer of offers){
    const r=offer.musicRights;
    if(r?.societyRegistered===false&&await permitsMusicSample(offer,context.generation))continue;
    if(!r||r.kind==='unknown')throw denied('Der Anbieter muss die Rechte dieser Datei angeben.');
    if(!await currentMusicSource(offer,context.generation))throw denied('Die Erklärung muss zur aktuellen Originaldatei gehören.');
    if(directSaleTerritories(r)&&offer.saleRights&&offers.length===1&&!context.bundle&&context.method==='stripe'&&context.grossCents>0)continue;
    if(!needsMusicTariff(r.kind)||!offer.saleRights)throw denied('Für diese Rechteerklärung ist der Download nicht freigegeben.');
    music=offer;
  }
  if(!music)return null;
  if(context.bundle||offers.length!==1)
    throw denied('Für Musikpakete ist noch kein Tarif eingerichtet.');
  if(context.method!=='stripe'||context.currency!=='eur'||!Number.isSafeInteger(context.grossCents)||context.grossCents<=0)
    throw denied('Für diesen Titel ist eine Euro-Kartenzahlung mit Gebietsnachweis erforderlich.');
  const r=music.musicRights!;
  const today=licenseDay(Date.now());
  const taxAccount=context.platformMerchant?null:context.sellerAccount;
  if(!context.platformMerchant&&(typeof taxAccount!=='string'||!/^acct_[a-zA-Z0-9_]+$/.test(taxAccount)))
    throw denied('Für die Steuerberechnung fehlt das bestätigte Verkäuferkonto.');
  const common={avatarId:music.avatarId,documentId:music.documentId,mediaType:music.mediaType,sellerId:music.sellerId,mediaName:music.mediaName,
    sourceVersion:r.sourceVersion,declarationId:r.receiptId,workReference:r.workReference??'',societies:r.societies??['GEMA'],
    durationMs:r.durationMs??0,grossCents:context.grossCents,taxAccount:taxAccount??null};
  const required=r.kind==='gemaFull'?['GEMA']:[...new Set(r.societies??['GEMA'])].sort();
  if(!required.length||r.kind==='gemaPartial'&&required.length===1)throw denied('Für die übrigen Werkrechte fehlt die Zuordnung.');
  let countries=await negotiatedCountries(tx,required,downloadUsage[music.mediaType],r.territories??[],today);
  if(Object.keys(countries).length){
    const profile=context.sellerProfile??(await tx.get(admin.firestore().collection('users').doc(music.sellerId))).data();
    if(!hasNegotiatedFeeConsent(profile))countries={};
  }
  let legacy:MusicLicenseTerms|undefined;
  if(r.kind==='gemaFull'&&!countries.DE&&r.territories?.some(t=>t==='WORLD'||t==='DE')&&r.workCount===1&&
    r.workReference&&r.durationMs&&r.durationMs<=maxSingleMs&&
    (music.mediaType==='audio'&&r.usage==='musicTrack'||music.mediaType==='video'&&r.usage==='musicVideo')){
    const config=await tx.get(contracts());
    if(config.get('terms.active')===true&&validId(config.get('revision'))){
      const terms=validatedMusicContract(config.get('terms'));
      if(terms.active&&terms.validFrom<=today&&today<=terms.validUntil)legacy={...common,schema:'gema-single-v1',tariff:'VR-OD7',
        contractRevision:config.get('revision'),contractReference:terms.contractReference,territory:'DE',
        validFrom:terms.validFrom,validUntil:terms.validUntil,rateBps:singleRateBps,minimumMicros:singleMinimumMicros,
        taxCode:music.mediaType==='audio'?terms.audioTaxCode:terms.musicVideoTaxCode};
    }
  }
  const eligible=Object.keys(countries).sort();
  if(!eligible.length){
    if(legacy)return legacy;
    throw denied('Für diese Downloadart und die angegebenen Gesellschaften ist im Lizenzgebiet kein vollständiger Tarif aktiv.');
  }
  const first=countries[eligible[0]][0].terms;
  if(legacy&&legacy.taxCode!==first.taxCode)throw denied('Die hinterlegten Produktsteuercodes für denselben Download widersprechen sich.');
  const revisions=eligible.flatMap(c=>countries[c].map(v=>[c,v.revision]));
  if(legacy)revisions.push(['DE',legacy.contractRevision]);
  const contractRevision=createHash('sha256').update(JSON.stringify(revisions)).digest('hex');
  const windows=Object.values(countries).map(rates=>({
    from:rates.map(r=>r.terms.validFrom).sort()[rates.length-1],until:rates.map(r=>r.terms.validUntil).sort()[0]
  }));
  if(legacy)windows.push({from:legacy.validFrom,until:legacy.validUntil});
  return {...common,schema:'society-download-v1',tariff:'negotiated',contractRevision,contractReference:first.contractReference,
    territory:eligible.length===1&&!legacy?eligible[0]:'MULTI',validFrom:windows.map(w=>w.from).sort()[0],
    validUntil:windows.map(w=>w.until).sort()[windows.length-1],rateBps:0,minimumMicros:0,
    taxCode:first.taxCode,countryRates:countries,...(legacy&&{legacyGermany:legacy})};
}

// Work from the immutable quote captured when the buyer entered checkout.
export function musicTermsForCountry(t:MusicLicenseTerms,country:unknown,paidAt:number):MusicLicenseTerms{
  if(typeof country!=='string'||!Number.isSafeInteger(paidAt)||paidAt<=0||!isMusicLicenseSchema(t.schema))throw review();
  const day=licenseDay(paidAt);
  if(t.schema==='society-download-v1'&&t.countryRates){
    const rates=t.countryRates[country];
    if((!Array.isArray(rates)||!rates.length)&&country==='DE'&&t.legacyGermany)return musicTermsForCountry(t.legacyGermany,country,paidAt);
    if(!Array.isArray(rates)||!rates.length||rates.some(r=>r.terms.country!==country||day<r.terms.validFrom||day>r.terms.validUntil))throw review();
    const {countryRates,legacyGermany,...common}=t;
    return {...common,territory:country,contractReference:rates.map(r=>r.terms.contractReference).join(' / '),
      taxCode:rates[0].terms.taxCode,validFrom:rates.map(r=>r.terms.validFrom).sort()[rates.length-1],
      validUntil:rates.map(r=>r.terms.validUntil).sort()[0],rates};
  }
  if(country!==t.territory||day<t.validFrom||day>t.validUntil||t.schema==='society-download-v1'&&!t.rates?.length)throw review();
  return t;
}

export function maxMusicRoyaltyMicros(t:MusicLicenseTerms,gross:number):number{
  const maximum=(rates:TariffVersion[])=>tariffAmounts(rates,gross,0).reduce((s,v)=>s+v.royaltyMicros,0);
  const value=t.countryRates?Math.max(0,...Object.values(t.countryRates).map(maximum),t.legacyGermany?maxMusicRoyaltyMicros(t.legacyGermany,gross):0):
    t.rates?maximum(t.rates):Math.max(t.minimumMicros,gross*t.rateBps);
  if(!Number.isSafeInteger(value))throw review();
  return value;
}

export function musicCheckoutOptions(t?:MusicLicenseTerms|null,account?:string):Stripe.Checkout.SessionCreateParams {
  if(t&&account&&t.taxAccount!==account)throw review();
  return t?{billing_address_collection:'required',adaptive_pricing:{enabled:false},automatic_tax:{enabled:true,
    liability:t.taxAccount&&!account?{type:'account',account:t.taxAccount}:{type:'self'}}}:{};
}
export const musicProductOptions = (t?:MusicLicenseTerms|null) => t?{tax_code:t.taxCode}:{};
export const musicPriceOptions = (t?:MusicLicenseTerms|null) => t?{tax_behavior:'inclusive' as const}:{};

export function settleMusicLicense(t:MusicLicenseTerms|null|undefined,session:Stripe.Checkout.Session,paidAt?:number,account?:string):MusicLicenseQuote|null {
  if(!t)return null;
  return settleEvidence(t,session,session.amount_total,session.total_details?.amount_tax,paidAt,account);
}

export function settleMusicLicenseLine(t:MusicLicenseTerms,session:Stripe.Checkout.Session,line:Stripe.LineItem,paidAt:number,account:string):MusicLicenseQuote {
  const product=line.price?.product;
  const taxCode=product&&typeof product==='object'&&!product.deleted?product.tax_code:null;
  const taxCodeId=typeof taxCode==='string'?taxCode:taxCode?.id;
  if(!account||!line.id||line.quantity!==1||line.currency!=='eur'||line.amount_discount!==0||
     line.price?.unit_amount!==t.grossCents||line.price?.tax_behavior!=='inclusive'||taxCodeId!==t.taxCode)throw review();
  return {...settleEvidence(t,session,line.amount_total,line.amount_tax,paidAt,account),stripeLineId:line.id};
}

function settleEvidence(t:MusicLicenseTerms,session:Stripe.Checkout.Session,gross:number|null,tax:number|null|undefined,paidAt?:number,account?:string):MusicLicenseQuote {
  t=musicTermsForCountry(t,session.customer_details?.address?.country,paidAt??0);
  const liability=session.automatic_tax?.liability;
  const liableAccount=typeof liability?.account==='string'?liability.account:liability?.account?.id;
  if(!isMusicLicenseSchema(t.schema)||typeof paidAt!=='number'||!Number.isSafeInteger(paidAt)||paidAt<=0||
     licenseDay(paidAt)<t.validFrom||licenseDay(paidAt)>t.validUntil||
     session.payment_status!=='paid'||session.status!=='complete'||session.currency!=='eur'||gross!==t.grossCents||
     !Number.isSafeInteger(gross)||gross<=0||session.customer_details?.address?.country!==t.territory||
     session.automatic_tax?.enabled!==true||session.automatic_tax.status!=='complete'||
     (account?t.taxAccount!==account||liability?.type!=='self':t.taxAccount?liability?.type!=='account'||liableAccount!==t.taxAccount:liability?.type!=='self')||
     typeof tax!=='number'||!Number.isSafeInteger(tax)||tax<0||tax>gross||
     session.total_details?.amount_discount!==0||(session.total_details?.amount_shipping??0)!==0)
    throw review();
  const quote=musicQuoteFromTaxAmounts(t,gross,tax,session.id,paidAt);
  return account?roundMusicSale(quote):allocateMusicReserve(quote,0);
}

export function musicQuoteFromTaxAmounts(t:MusicLicenseTerms,gross:number,tax:number,sessionId:string,paidAt:number):MusicLicenseQuote {
  if(!isMusicLicenseSchema(t.schema)||t.schema==='society-download-v1'&&(!t.rates?.length||t.countryRates)||
     !Number.isSafeInteger(paidAt)||paidAt<=0||licenseDay(paidAt)<t.validFrom||
     licenseDay(paidAt)>t.validUntil||gross!==t.grossCents||!Number.isSafeInteger(gross)||gross<=0||
     !Number.isSafeInteger(tax)||tax<0||tax>gross)throw review();
  const netBasisCents=gross-tax;
  const allocations=t.rates?tariffAmounts(t.rates,gross,tax):undefined;
  const royaltyMicros=allocations?allocations.reduce((sum,row)=>sum+row.royaltyMicros,0):Math.max(t.minimumMicros,netBasisCents*t.rateBps);
  if(!Number.isSafeInteger(royaltyMicros))throw review();
  return {...t,paidAt,sessionId,taxCents:tax,netBasisCents,royaltyMicros,...(allocations&&{allocations}),
    reserveCents:0,previousSurplusMicros:0,surplusMicros:0};
}

export function roundMusicSale(q:MusicLicenseQuote):MusicLicenseQuote {
  if(!Number.isSafeInteger(q.royaltyMicros)||q.royaltyMicros<0)throw Error('Invalid music liability');
  const reserveCents=Math.ceil(q.royaltyMicros/microsPerCent);
  return {...q,allocationPolicy:'ceil-v1',reserveCents,previousSurplusMicros:0,surplusMicros:reserveCents*microsPerCent-q.royaltyMicros};
}

/** Reproduce the original carry policy for checkouts that predate Direct Charges. */
export function allocateMusicReserve(q:MusicLicenseQuote,previous:unknown):MusicLicenseQuote {
  const carry=previous===undefined?0:previous;
  if(typeof carry!=='number'||!Number.isSafeInteger(carry)||carry<=-microsPerCent||carry>=microsPerCent||
     !Number.isSafeInteger(q.royaltyMicros)||q.royaltyMicros<0)throw Error('Invalid music reserve balance');
  const required=q.royaltyMicros-carry;
  const reserveCents=Math.max(0,Math.round(required/microsPerCent));
  const surplusMicros=reserveCents*microsPerCent-required;
  return {...q,previousSurplusMicros:carry,reserveCents,surplusMicros};
}

export function bookMusicLicense(tx:FirebaseFirestore.Transaction,saleId:string,sellerId:string,q:MusicLicenseQuote) {
  if(sellerId!==q.sellerId)throw Error('Invalid music reserve owner');
  const period=licenseDay(q.paidAt).slice(0,7);
  tx.create(sales(period).doc(saleId),{...q,saleId,kind:'download_sale_reserve',period,currency:'eur',
    ...(q.allocationPolicy&&{licenseRoundingRevenueMicros:q.surplusMicros})});
  if(!q.allocationPolicy)tx.update(admin.firestore().collection('users').doc(sellerId),{musicReserveSurplusMicros:q.surplusMicros});
}

export function recordMusicDownload(tx:FirebaseFirestore.Transaction,terms:MusicLicenseTerms,saleId:string,
  attempt:string,bytes:number,issuedAt:number,confirmed:boolean) {
  const period=licenseDay(issuedAt).slice(0,7);
  if(!validId(saleId)||!validId(attempt)||!Number.isSafeInteger(bytes)||bytes<0)throw Error('Invalid music download receipt');
  const receipt=admin.firestore().collection('musicLicenseReports').doc(period).collection('downloads').doc(attempt);
  tx.set(receipt,{
    attempt,saleId,bytes,issuedAt,period,kind:confirmed?'completed_download':'download_issued',
    ...(confirmed&&{completedAt:Date.now()}),territory:terms.territory,tariff:terms.tariff,
    contractRevision:terms.contractRevision,workReference:terms.workReference,societies:terms.societies??['GEMA'],mediaName:terms.mediaName,sellerId:terms.sellerId,
    ...(terms.rates&&{tariffRevisions:terms.rates.map(r=>({society:r.terms.society,revision:r.revision,usage:r.terms.usage}))}),
    avatarId:terms.avatarId,documentId:terms.documentId,sourceVersion:terms.sourceVersion,declarationId:terms.declarationId});
}

// Called only by the authenticated operator route. Historical versions and the accounting entries are private.
export async function adminMusicLicensing(uid:string,input:any) {
  if(input?.operation==='tariffSave'||input?.operation==='tariffList')return adminTariffs(uid,input);
  const ref=contracts();
  const view=(data:FirebaseFirestore.DocumentData|undefined)=>({terms:data?.terms??null,revision:data?.revision??null,
    updatedBy:data?.updatedBy??null,updatedAt:data?.updatedAt??null});
  if(input?.operation==='get')return view((await ref.get()).data());
  if(input?.operation==='save'){
    const terms=validatedMusicContract(input.terms),rev=ref.collection('versions').doc();
    return ref.firestore.runTransaction(async tx=>{
      const current=await tx.get(ref);
      if((input.revision??null)!==(current.get('revision')??null))
        throw new HttpsError('aborted','Vertragsstand wurde geändert. Bitte neu laden.');
      const record={terms,revision:rev.id,updatedAt:Date.now(),updatedBy:uid};
      tx.create(rev,record);tx.set(ref,record);return record;
    });
  }
  if(input?.operation==='societies'){
    const db=admin.firestore(),folders=['audios','videos','images','documents'];
    const cursor=typeof input.after==='string'?/^avatars\/([^/]+)\/(audios|videos|images|documents)\/([^/]+)$/.exec(input.after):null;
    if(input.after!=null&&!cursor)throw new HttpsError('invalid-argument','Ungültige Berichtsseite.');
    const rows=[];
    for(const folder of folders.slice(cursor?folders.indexOf(cursor[2]):0)){
      let q=db.collectionGroup(folder).where('musicRights.kind','in',['gemaFull','gemaPartial','collective'])
        .orderBy(admin.firestore.FieldPath.documentId()).select('musicRights','originalFileName');
      if(cursor && folder===cursor[2])q=q.startAfter(db.doc(input.after));
      const page=await q.limit(101-rows.length).get();
      for(const doc of page.docs){
        if(doc.ref.parent.parent?.parent.path!=='avatars')continue;
        if(rows.length===100)return {rows,next:rows[99].mediaPath};
        const rights=doc.get('musicRights');
        rows.push({mediaPath:doc.ref.path,mediaName:doc.get('originalFileName')||doc.id,sellerId:rights.uid,
          societies:rights.societies??['GEMA'],workReference:rights.workReference??'',evidenceReference:rights.evidenceReference??'',territories:rights.territories});
      }
    }
    return {rows,next:null};
  }
  if(['usage','report'].includes(input?.operation)&&typeof input.month==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month)&&
      (input.after==null||validId(input.after))){
    const collection=input.operation==='usage'?admin.firestore().collection('musicLicenseReports').doc(input.month).collection('downloads'):sales(input.month);
    const base=collection.orderBy(admin.firestore.FieldPath.documentId());
    const page=await (input.after?base.startAfter(input.after):base).limit(101).get();
    const rows=page.docs.slice(0,100).map(s=>s.data());
    const next=page.size>100?page.docs[99].id:null;
    if(input.operation==='usage'){
      const bytes=rows.reduce((n,r)=>n+r.bytes,0);
      if(!Number.isSafeInteger(bytes))throw Error('Invalid usage report');
      const downloads=rows.filter(row=>row.kind==='completed_download').length;
      return {month:input.month,rows,totals:{downloads,issued:rows.length,bytes},next};
    }
    const totals={royaltyMicros:0,reserveCents:0,netBasisCents:0,licenseRoundingRevenueMicros:0};
    for(const row of rows)for(const key of ['royaltyMicros','reserveCents','netBasisCents','licenseRoundingRevenueMicros'] as const){
      totals[key]+=row[key]??0;if(!Number.isSafeInteger(totals[key]))throw Error('Invalid music report amount');
    }
    return {month:input.month,rows,totals,next};
  }
  throw new HttpsError('invalid-argument','Unbekannte Lizenzaktion oder ungültiger Berichtszeitraum.');
}
