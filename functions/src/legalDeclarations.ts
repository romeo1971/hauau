import * as admin from 'firebase-admin';
import {createHash} from 'node:crypto';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {campaignRole} from './campaignCatalog';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const invalid = () => new HttpsError('invalid-argument','Bitte die Angaben zur Erklärung prüfen.');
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

const dateTime = (ms:number) => new Intl.DateTimeFormat('de-DE',{
  dateStyle:'long',timeStyle:'long',timeZone:'Europe/Berlin',
}).format(ms);
export function declarationReceipt(id:string, data:ReturnType<typeof declarationInput>, at:number) {
  const withdrawal = data.kind === 'withdrawal';
  return [
    'Hauau · Eingangsbestätigung', 'Vorgang '+id, 'Eingegangen am '+dateTime(at),
    '', withdrawal ? 'Hiermit widerrufe ich meinen Vertrag.' :
      'Hiermit kündige ich meinen Vertrag '+(data.extraordinary?'außerordentlich.':'ordentlich.'),
    'Vertrag / Bestellung: '+data.contract, 'Erklärende Person: '+data.name,
    ...(data.email ? ['E-Mail für Rückfragen: '+data.email] : []),
    'Bestätigt über die Schaltfläche am angegebenen Zeitpunkt. Zustellung: persönliche Textdatei in diesem Browser.',
    ...(!withdrawal ? ['Gewünschtes Vertragsende: '+(data.requestedDate || 'zum nächstmöglichen Zeitpunkt'),
      ...(data.reason ? ['Begründung: '+data.reason] : [])] : []),
    '', 'Hauau hat diese Erklärung zum angegebenen Zeitpunkt erhalten. Bitte bewahre die Bestätigung auf.',
    'Rückfragen: support@hauau.de',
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
      return {id,receivedAt:at,text:declarationReceipt(id,data,at)};
    }
    const count=visits.get('bucket')===bucket ? Number(visits.get('count') || 0) : 0;
    if (count>=60) throw new HttpsError('resource-exhausted','Bitte später erneut versuchen oder den Support kontaktieren.');
    tx.create(ref,{...data,receivedAt:admin.firestore.Timestamp.fromMillis(now),handled:false});
    tx.set(rate,{bucket,count:count+1,expiresAt:admin.firestore.Timestamp.fromMillis((bucket+2)*3_600_000)});
    return {id,receivedAt:now,text:declarationReceipt(id,data,now)};
  });
});

export const manageLegalDeclarations = onCall({region:'us-central1'},async req=>{
  if (!req.auth?.uid || await campaignRole(req.auth.uid)!=='principal') throw new HttpsError('permission-denied','Hauptadministrator erforderlich.');
  const declarations=admin.firestore().collection('legalDeclarations');
  if (req.data?.action==='handled' && uuid.test(String(req.data.id))) {
    const ref=declarations.doc(req.data.id);
    await declarations.firestore.runTransaction(async tx=>{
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
  return {items:docs.slice(0,30).map(d=>({id:d.id,text:declarationReceipt(d.id,d.data() as ReturnType<typeof declarationInput>,d.get('receivedAt').toMillis()),handled:d.get('handled')===true})),more:docs.length>30};
});
