import * as admin from 'firebase-admin';
import {HttpsError} from 'firebase-functions/v1/https';
import type Stripe from 'stripe';
import type {MediaOffer} from './mediaPricing';
import {isVerifiedStillImage} from './verifiedStillImage';
import {sourcePath} from './mediaMoment';
import {storageObjectPath} from './mediaDeletion';
import {maxSingleMs} from './trackDuration';

// Published single-download terms. Enabling them requires the operator's contract.
export const musicTariffSource = 'https://www.gema.de/de/musiknutzer/tarifuebersicht/tarif-vr-od-7';
const microsPerCent = 10000;
const singleMinimumMicros = 91000;
const singleRateBps = 1025;
const dayFormat = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'});
const validId = (id:unknown):id is string => typeof id==='string' && id.length>0 && id.length<=512 && !id.includes('/');
const denied = (text:string) => new HttpsError('failed-precondition',text,{reason:'music_license'});
const review = () => new HttpsError('failed-precondition','Gebiet, Zahlungs- oder Steuernachweis der Musiklizenz prüfen.',{reason:'music_review'});
const contracts = () => admin.firestore().collection('musicLicenseSettings').doc('contract');
const sales = (month:string) => admin.firestore().collection('musicLicenseReports').doc(month).collection('sales');
type Contract = {active:true;tariff:'VR-OD7';territory:'DE';contractReference:string;validFrom:string;validUntil:string;
  taxLiability:'seller';audioTaxCode:string;musicVideoTaxCode:string;priceOnlyBasisConfirmed:true;
  territoryControlConfirmed:true;standardSingleRatesConfirmed:true};

function isDay(value:unknown):value is string {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date = new Date(value+'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10)===value;
}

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

export type MusicLicenseTerms = {schema:'gema-single-v1';contractRevision:string;contractReference:string;tariff:'VR-OD7';
  territory:'DE';validFrom:string;validUntil:string;avatarId:string;mediaType:string;documentId:string;sellerId:string;mediaName:string;
  declarationId:string;sourceVersion:string;workReference:string;durationMs:number;grossCents:number;taxAccount:string|null;taxCode:string;
  rateBps:number;minimumMicros:number};
export type MusicLicenseQuote = MusicLicenseTerms & {paidAt:number;sessionId:string;taxCents:number;netBasisCents:number;taxCalculationId?:string;
  invoiceTaxAmounts?:Stripe.InvoiceAddLinesParams.Line.TaxAmount[];
  royaltyMicros:number;reserveCents:number;surplusMicros:number;previousSurplusMicros:number;allocationPolicy?:'ceil-v1'|'basket-ceil-v2'|'seller-basket-ceil-v1';stripeLineId?:string};
type Context = {buyerId:string|null;grossCents:number;currency:string;method:'stripe'|'credits'|'free';bundle:boolean;
  sellerAccount?:string;generation?:string};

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
  return (rights.kind==='noMusic'||rights.kind==='direct'&&rights.territories?.includes('WORLD')===true)
    && await currentMusicSource(offer,generation);
}

export async function publicMusicOffer(tx:FirebaseFirestore.Transaction,offer:MediaOffer,bundle=false) {
  if(await permitsMusicSample(offer))return {musicTdmReserved:false};
  if(offer.musicRights?.kind!=='gemaFull')return null;
  // Only test whether an offer can be advertised as available. Checkout freezes the actual seller / tax account.
  try {
    const profile=await tx.get(offer.avatar.ref.firestore.collection('users').doc(offer.sellerId));
    const license=await quoteMusicLicense(tx,[offer],{buyerId:null,method:'stripe',currency:offer.currency,
      grossCents:offer.cents,bundle,sellerAccount:profile.get('stripeConnectAccountId')});
    return {musicTdmReserved:!!license};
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
    if(await permitsMusicSample(offer,context.generation))continue;
    if(!r||r.kind==='unknown')throw denied('Der Anbieter muss die Musikrechte dieser Datei angeben.');
    if(!await currentMusicSource(offer,context.generation))throw denied('Die Erklärung muss zur aktuellen Originaldatei gehören.');
    if(r.kind==='direct')throw denied('Die räumlich eingeschränkten Direktrechte sind für diesen Download noch nicht eingerichtet.');
    if(r.kind!=='gemaFull'||!offer.saleRights||!r.territories?.some(t=>t==='DE'||t==='WORLD')||r.workCount!==1||
       !r.workReference||!r.durationMs||r.durationMs>maxSingleMs||
       !(offer.mediaType==='audio'&&r.usage==='musicTrack'||offer.mediaType==='video'&&r.usage==='musicVideo'))
      throw denied('Für diese Rechtenutzung ist die Musiklizenz noch nicht eingerichtet.');
    music=offer;
  }
  if(!music)return null;
  if(context.bundle||offers.length!==1)
    throw denied('Für Musikpakete ist noch kein Tarif eingerichtet.');
  if(context.method!=='stripe'||context.currency!=='eur'||!Number.isSafeInteger(context.grossCents)||context.grossCents<=0)
    throw denied('Für diesen Titel ist eine Euro-Kartenzahlung mit Gebietsnachweis erforderlich.');
  const config=await tx.get(contracts());
  if(!config.exists||config.get('terms.active')!==true)throw denied('Für diesen Titel ist kein aktiver GEMA-Vertrag hinterlegt.');
  const terms=validatedMusicContract(config.get('terms')), today=dayFormat.format(Date.now());
  if(!terms.active||today<terms.validFrom||today>terms.validUntil||!validId(config.get('revision')))
    throw denied('Der hinterlegte Musiklizenzvertrag ist derzeit nicht gültig.');
  const taxAccount=terms.taxLiability==='seller'?context.sellerAccount:null;
  if(terms.taxLiability==='seller'&&(typeof taxAccount!=='string'||!/^acct_[a-zA-Z0-9_]+$/.test(taxAccount)))
    throw denied('Für die Steuerberechnung fehlt das bestätigte Verkäuferkonto.');
  const r=music.musicRights!;
  return {schema:'gema-single-v1',tariff:'VR-OD7',contractRevision:config.get('revision'),contractReference:terms.contractReference,
    territory:terms.territory,validFrom:terms.validFrom,validUntil:terms.validUntil,rateBps:singleRateBps,minimumMicros:singleMinimumMicros,
    avatarId:music.avatarId,documentId:music.documentId,mediaType:music.mediaType,sellerId:music.sellerId,mediaName:music.mediaName,
    sourceVersion:r.sourceVersion,declarationId:r.receiptId,workReference:r.workReference!,durationMs:r.durationMs!,
    grossCents:context.grossCents,taxCode:music.mediaType==='audio'?terms.audioTaxCode:terms.musicVideoTaxCode,taxAccount:taxAccount??null};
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
  const liability=session.automatic_tax?.liability;
  const liableAccount=typeof liability?.account==='string'?liability.account:liability?.account?.id;
  if(t.schema!=='gema-single-v1'||typeof paidAt!=='number'||!Number.isSafeInteger(paidAt)||paidAt<=0||
     dayFormat.format(paidAt)<t.validFrom||dayFormat.format(paidAt)>t.validUntil||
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
  if(t.schema!=='gema-single-v1'||!Number.isSafeInteger(paidAt)||paidAt<=0||dayFormat.format(paidAt)<t.validFrom||
     dayFormat.format(paidAt)>t.validUntil||gross!==t.grossCents||!Number.isSafeInteger(gross)||gross<=0||
     !Number.isSafeInteger(tax)||tax<0||tax>gross)throw review();
  const netBasisCents=gross-tax;
  const royaltyMicros=Math.max(t.minimumMicros,netBasisCents*t.rateBps);
  if(!Number.isSafeInteger(royaltyMicros))throw review();
  return {...t,paidAt,sessionId,taxCents:tax,netBasisCents,royaltyMicros,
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
  const period=dayFormat.format(q.paidAt).slice(0,7);
  tx.create(sales(period).doc(saleId),{...q,saleId,kind:'download_sale_reserve',period,currency:'eur',
    ...(q.allocationPolicy&&{licenseRoundingRevenueMicros:q.surplusMicros})});
  if(!q.allocationPolicy)tx.update(admin.firestore().collection('users').doc(sellerId),{musicReserveSurplusMicros:q.surplusMicros});
}

export function recordMusicDownload(tx:FirebaseFirestore.Transaction,terms:MusicLicenseTerms,saleId:string,
  attempt:string,bytes:number,issuedAt:number,confirmed:boolean) {
  const period=dayFormat.format(issuedAt).slice(0,7);
  if(!validId(saleId)||!validId(attempt)||!Number.isSafeInteger(bytes)||bytes<0)throw Error('Invalid music download receipt');
  const receipt=admin.firestore().collection('musicLicenseReports').doc(period).collection('downloads').doc(attempt);
  tx.set(receipt,{
    attempt,saleId,bytes,issuedAt,period,kind:confirmed?'completed_download':'download_issued',
    ...(confirmed&&{completedAt:Date.now()}),territory:terms.territory,tariff:terms.tariff,
    contractRevision:terms.contractRevision,workReference:terms.workReference,mediaName:terms.mediaName,sellerId:terms.sellerId,
    avatarId:terms.avatarId,documentId:terms.documentId,sourceVersion:terms.sourceVersion,declarationId:terms.declarationId});
}

// Called only by the authenticated operator route. Historical versions and the accounting entries are private.
export async function adminMusicLicensing(uid:string,input:any) {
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
