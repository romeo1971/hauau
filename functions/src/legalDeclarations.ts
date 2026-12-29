import * as admin from 'firebase-admin';
import {createHash} from 'node:crypto';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {campaignRole} from './campaignCatalog';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const invalid = () => new HttpsError('invalid-argument','invalid-declaration');
function field(value: unknown, max: number, required = false): string {
  if (value == null && !required) return '';
  if (typeof value !== 'string') throw invalid();
  const s = value.trim();
  if (s.length > max || (required && !s) || /[\u0000-\u001f\u007f]/u.test(s)) throw invalid();
  return s;
}
export function declarationInput(data: Record<string,unknown>) {
  const {kind} = data;
  if (kind !== 'cancellation' && kind !== 'withdrawal' || !uuid.test(String(data.id))) throw invalid();
  const name = field(data.name,150,true), email = field(data.email,254).toLowerCase();
  if (data.receiptChannel!=='browser-file'||(email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw invalid();
  const contract = field(data.contract,300,true);
  const requestedDate = kind === 'cancellation' ? field(data.requestedDate,10) : '';
  if (requestedDate && (!/^\d{4}-\d{2}-\d{2}$/.test(requestedDate) ||
      !Number.isFinite(Date.parse(requestedDate)) || new Date(requestedDate).toISOString().slice(0,10)!==requestedDate)) throw invalid();
  const reason = kind === 'cancellation' ? field(data.reason,500) : '';
  const extraordinary = kind === 'cancellation' && data.extraordinary === true;
  return {kind,name,email,contract,requestedDate,extraordinary,reason,receiptChannel:'browser-file'};
}

const catalogs:Record<string,Record<string,string>> = require('./contract-labels.json');
function receiptLanguage(locale:unknown) {
  return typeof locale==='string' && Object.prototype.hasOwnProperty.call(catalogs,locale) ? locale : 'de';
}
export function declarationReceipt(id:string, data:ReturnType<typeof declarationInput>, at:number, locale?:unknown) {
  const language=receiptLanguage(locale);
  const t=catalogs[language];
  const date=new Intl.DateTimeFormat(language,{dateStyle:'long',timeStyle:'long',timeZone:'Europe/Berlin'}).format(at);
  const withdrawal=data.kind==='withdrawal';
  return [
    'hauau · '+t.receipt, t.case+' '+id, t.received+' '+date,
    '', withdrawal?t.withdrawText:data.extraordinary?t.extraordinaryText:t.standardText,
    t.reference+': '+data.contract, t.person+': '+data.name,
    ...(data.email?[t.contactEmail+': '+data.email]:[]),
    t.viaBrowser,
    ...(!withdrawal?[t.requested+': '+(data.requestedDate || t.soonest),
      ...(data.reason?[t.grounds+': '+data.reason]:[])]:[]),
    '', t.keep, t.contact+': support@hauau.de',
  ].join('\n');
}

// Submission is open without login. An unverified declaration must not itself
// cancel someone else's payments or reveal whether an order/account exists.
export const submitLegalDeclaration = onCall({region:'us-central1'},async req=>{
  const data = declarationInput(req.data || {}), id = req.data.id as string;
  const db=admin.firestore(), ref=db.collection('legalDeclarations').doc(id);
  const now=Date.now(), bucket=Math.floor(now/3_600_000);
  const key=createHash('sha256').update(req.rawRequest.ip || 'unknown').digest('hex');
  const rate=db.collection('legalDeclarationLimits').doc(key);
  return db.runTransaction(async tx=>{
    const [prior,visits]=await tx.getAll(ref,rate);
    if (prior.exists) {
      if (Object.entries(data).some(([k,v])=>prior.get(k)!==v)) throw invalid();
      const at=prior.get('receivedAt').toMillis();
      return {id,receivedAt:at,text:prior.get('receipt') ?? declarationReceipt(id,data,at,prior.get('language'))};
    }
    const count=visits.get('bucket')===bucket ? Number(visits.get('count') || 0) : 0;
    if (count>=60) throw new HttpsError('resource-exhausted','declaration-rate-limit');
    const language=receiptLanguage(req.data.lang);
    const receipt=declarationReceipt(id,data,now,language);
    tx.create(ref,{...data,language,receipt,receivedAt:admin.firestore.Timestamp.fromMillis(now),handled:false});
    tx.set(rate,{bucket,count:count+1,expiresAt:admin.firestore.Timestamp.fromMillis((bucket+2)*3_600_000)});
    return {id,receivedAt:now,text:receipt};
  });
});

export const manageLegalDeclarations = onCall({region:'us-central1'},async req=>{
  if (!req.auth?.uid || await campaignRole(req.auth.uid)!=='principal') throw new HttpsError('permission-denied','principal-required');
  const declarations=admin.firestore().collection('legalDeclarations');
  if (req.data?.action==='handled' && uuid.test(String(req.data.id))) {
    const ref=declarations.doc(req.data.id);
    await declarations.firestore.runTransaction(async tx=>{
      if(await campaignRole(req.auth!.uid,tx)!=='principal')throw new HttpsError('permission-denied','principal-required');
      const prior=await tx.get(ref);
      if(!prior.exists)throw invalid();
      if(!prior.get('handled'))tx.update(ref,{handled:true,handledAt:admin.firestore.FieldValue.serverTimestamp(),handledBy:req.auth!.uid});
    });
    return {ok:true};
  }
  if(req.data?.action!=='list')throw invalid();
  let query=declarations.orderBy('receivedAt','desc').orderBy(admin.firestore.FieldPath.documentId(),'desc').limit(31);
  if(req.data.after){
    if(!uuid.test(String(req.data.after)))throw invalid();
    const after=await declarations.doc(req.data.after).get();
    if(!after.exists)throw invalid();
    query=query.startAfter(after);
  }
  const docs=(await query.get()).docs;
  const language=receiptLanguage(req.data.lang);
  return {items:docs.slice(0,30).map(d=>({
    id:d.id,handled:d.get('handled')===true,
    text:d.get('language')===language && d.get('receipt') ? d.get('receipt') :
      declarationReceipt(d.id,d.data() as ReturnType<typeof declarationInput>,d.get('receivedAt').toMillis(),language),
  })),more:docs.length>30};
});
