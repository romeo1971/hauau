import * as admin from 'firebase-admin';
import {createHash, randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {onDocumentCreated} from 'firebase-functions/v2/firestore';
import {onSchedule} from 'firebase-functions/v2/scheduler';
import {defineSecret} from 'firebase-functions/params';
import {warn} from 'firebase-functions/logger';
import {company, type InvoiceBasis} from './invoiceBasis';

type Data=FirebaseFirestore.DocumentData;
type Party={name:string;street?:string;postalCode?:string;city?:string;country?:string;email?:string;phone?:string;register?:string};
type Entry={seller:Party;sellerId?:string;title:string;amount:number;consent?:{text:string;at:number};members?:string[]};
type Contract={terms:string;sha256:string;orderEmail?:string};
type Confirmation={order:string;delivery?:{download:string;invoiceTransaction:string};orderedAt?:number;paidAt:number;method:'stripe'|'credits';currency:string;total:number;entries:Entry[];uid:string|null;checkoutEmail?:string;contract?:Contract};
type Message={from:string;to:string;subject:string;text:string};
type Transport={from:string;simulation?:true;send:(id:string,message:Message,idempotencyKey:string,attachment?:{name:string;content:string})=>Promise<string>};
const queue='purchaseConfirmationMail';
const mailSecret=defineSecret('BREVO_API_KEY');
const senderEmail='struppihauau@gmail.com';
const leaseMs=120000;
// Allow time for the network request inside Brevo's deduplication window.
const retryWindow=14*60000;
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const clean=(value:unknown)=>typeof value==='string'?value.replace(/[\x00-\x1f\x7f]+/g,' ').trim():'';
const address=(v:unknown)=>typeof v==='string'&&v.length<=254&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v)?v:undefined;
export function confirmedOrderAddress(token?:{email?:unknown;email_verified?:unknown}){
  return token?.email_verified===true?address(token.email):undefined;
}
let publishedTerms:Omit<Contract,'orderEmail'>|undefined;
export function purchaseContract(orderEmail?:string):Contract{
  if(!publishedTerms){
    const terms=readFileSync(join(__dirname,'../purchase-terms.txt'),'utf8');
    publishedTerms={terms,sha256:hash(terms)};
  }
  return {...publishedTerms,...(orderEmail&&{orderEmail})};
}
function enqueue(tx:FirebaseFirestore.Transaction,ref:FirebaseFirestore.DocumentReference,confirmation:Confirmation){
  if(confirmation.total<=0)return;
  tx.create(ref.firestore.collection(queue).doc(confirmationId(ref)),{state:'pending',nextAttemptAt:Date.now(),attempts:0,confirmation});
}
export const confirmationId=(ref:FirebaseFirestore.DocumentReference)=>hash(ref.path);
export async function confirmedTerms(id:string){
  if(!/^[a-f0-9]{64}$/.test(id))throw Error('Ungültiger Bestellbeleg.');
  const contract=(await admin.firestore().collection(queue).doc(id).get()).get('confirmation.contract') as Contract|undefined;
  if(!contract||hash(contract.terms)!==contract.sha256)throw Error('Vertragsfassung der Bestellung fehlt.');
  return contract.terms;
}

export function queueCartConfirmation(tx:FirebaseFirestore.Transaction,ref:FirebaseFirestore.DocumentReference,cart:Data,paidAt:number,checkoutEmail?:string|null){
  if(!cart.total||cart.basketId&&!cart.platformPrice)return;
  const entries:Entry[]=[],bundles=new Map<number,Entry>();
  const parties=new Map<string,Party>();
  for(const line of cart.lines)if(line.consent?.seller)parties.set(line.sellerId,line.consent.seller);
  for(const line of cart.lines){
    if(line.bundle&&line.bundle.index>0){
      bundles.get(line.bundle.inputIndex)?.members?.push(line.mediaName);
      continue;
    }
    const item:Entry={title:line.bundle?.title??line.mediaName,amount:line.unit,sellerId:line.sellerId,seller:line.consent?.seller??parties.get(line.sellerId)??{name:line.publicName||line.sellerId}};
    if(line.consent)item.consent={text:line.consent.text,at:line.consent.acceptedAt.toMillis()};
    if(line.bundle){item.members=[line.mediaName];bundles.set(line.bundle.inputIndex,item);}
    entries.push(item);
  }
  const email=address(checkoutEmail);
  const orderedAt=cart.createdAt?.toMillis?.();
  enqueue(tx,ref,{order:ref.id,paidAt,...(Number.isSafeInteger(orderedAt)&&{orderedAt}),method:cart.method,currency:cart.currency,total:cart.total,entries,uid:cart.uid??null,
    ...(cart.contractSnapshot&&{contract:cart.contractSnapshot}),...(email&&{checkoutEmail:email})});
}

export function queueSingleConfirmation(tx:FirebaseFirestore.Transaction,ref:FirebaseFirestore.DocumentReference,uid:string,invoice:InvoiceBasis,method:'stripe'|'credits',title:string,contract?:Contract,delivery?:Confirmation['delivery'],checkoutEmail?:string|null){
  if(!invoice.totalCents)return;
  const consent=invoice.deliveryConsent;
  const total=method==='stripe'&&invoice.currency==='JPY'?invoice.totalCents/100:invoice.totalCents;
  const item:Entry={seller:invoice.seller,title,amount:total,...(consent&&{consent:{text:consent.text,at:consent.acceptedMs}})};
  const email=address(checkoutEmail);
  enqueue(tx,ref,{order:invoice.invoiceNumber,uid,paidAt:invoice.dateMs,method,currency:invoice.currency,total,entries:[item],...(contract&&{contract}),...(delivery&&{delivery}),...(email&&{checkoutEmail:email})});
}

export function queueTimelineBookingConfirmation(tx:FirebaseFirestore.Transaction,ref:FirebaseFirestore.DocumentReference,uid:string,
  total:number,track:string,paidAt:number,contract:Contract){
  const title='Timeline-Werbung · 1.000 Einblendungen · '+track+' · Paketpreis '+(total/100).toFixed(2)+' EUR';
  const consent={text:'Ich akzeptiere die AGB und beauftrage den sofortigen Start der Werbung.',at:paidAt};
  enqueue(tx,ref,{order:ref.id,uid,orderedAt:paidAt,paidAt,method:'credits',currency:'EUR',total,contract,
    entries:[{seller:company(),title,amount:total,consent}]});
}

export function confirmationMessage(c:Confirmation,to:string,from:string):Message{
  const currency=c.currency.toUpperCase(),formatter=new Intl.NumberFormat('de-DE',{style:'currency',currency});
  const amount=(value:number)=>c.method==='credits'?value+' Credits':formatter.format(value/(currency==='JPY'?1:100));
  const date=(ms:number)=>new Date(ms).toISOString();
  const consentTimes=c.entries.flatMap(e=>e.consent?[e.consent.at]:[]);
  const orderedAt=c.orderedAt??(consentTimes.length?Math.min(...consentTimes):undefined);
  const lines=['Kaufbestätigung '+c.order,...(orderedAt!==undefined?['Bestellzeitpunkt (UTC): '+date(orderedAt)]:[]),
    'Zahlung bestätigt (UTC): '+date(c.paidAt),'Gesamtbetrag: '+amount(c.total),''];
  const sellers=new Map<string,Entry[]>();
  for(const entry of c.entries){const key=entry.sellerId??JSON.stringify(entry.seller);const group=sellers.get(key)??[];group.push(entry);sellers.set(key,group);}
  for(const entries of sellers.values()){
    const s=entries[0].seller;
    lines.push('Verkäufer: '+clean(s.name),...[s.street,[s.postalCode,s.city,s.country].filter(Boolean).join(' '),s.email,s.phone,s.register].filter(Boolean).map(clean));
    for(const entry of entries){
      lines.push(clean(entry.title)+' — '+amount(entry.amount));
      if(entry.members)for(const member of entry.members)lines.push('  • '+clean(member));
    }
    const declarations=new Set(entries.filter(e=>e.consent).map(e=>'Am '+date(e.consent!.at)+' (UTC) bestätigt: '+clean(e.consent!.text)));
    lines.push(...declarations,'');
  }
  if(c.delivery)lines.push('Dein White Label: '+c.delivery.download,'Deine Rechnung findest du im Anhang. Titel, Künstler und offizieller Download stehen ab dem VÖ-Termin unter Momente → GHOST REVEAL bereit.','');
  if(c.contract)lines.push('Vertragsbedingungen bei der Bestellung',c.contract.terms);
  return {from,to,subject:'hauau – Kaufbestätigung '+c.order,text:lines.join('\n')};
}

function provider():Transport{
  if(process.env.FUNCTIONS_EMULATOR==='true'||process.env.FIRESTORE_EMULATOR_HOST){
    return {from:'simulation@hauau.invalid',simulation:true,async send(id){return 'simulation_'+id;}};
  }
  const apiKey=mailSecret.value();
  if(!apiKey)throw Error('Brevo-Schlüssel fehlt.');
  return {from:senderEmail,async send(_id,message,idempotencyKey,attachment){
    const response=await fetch('https://api.brevo.com/v3/smtp/email',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
      headers:{'api-key':apiKey,'Content-Type':'application/json','Accept':'application/json'},
      body:JSON.stringify({
        sender:{name:'hauau',email:message.from},replyTo:{email:message.from},to:[{email:message.to}],
        subject:message.subject,textContent:message.text,headers:{IdempotencyKey:idempotencyKey},...(attachment&&{attachment:[attachment]}),
      }),
    });
    if(!response.ok){
      warn('Brevo hat die Kaufbestätigung abgelehnt.',{httpStatus:response.status});
      throw Error('Mailprovider HTTP '+response.status);
    }
    const data=await response.json() as {messageId?:string};
    if(typeof data.messageId!=='string'||!data.messageId)throw Error('Brevo ohne Versandbeleg.');
    return data.messageId;
  }};
}

export async function deliverConfirmation(ref:FirebaseFirestore.DocumentReference,transport?:Transport){
  const db=ref.firestore,now=Date.now();
  const claimed=await db.runTransaction(async tx=>{
    const doc=await tx.get(ref),job=doc.data();
    if(!job||!['pending','sending'].includes(job.state)||job.nextAttemptAt>now)return;
    if((job.firstDispatchAt||job.message)&&!job.brevoIdempotencyKey){
      // An earlier transport may already have accepted this order.
      tx.update(ref,{state:'review',reason:'previous_provider_dispatch',nextAttemptAt:admin.firestore.FieldValue.delete()});return;
    }
    if(job.firstDispatchAt&&job.firstDispatchAt+retryWindow<=now){
      tx.update(ref,{state:'review',reason:'provider_idempotency_window',nextAttemptAt:admin.firestore.FieldValue.delete()});return;
    }
    // Cover crashes during recipient lookup or preparation of an attachment.
    // Keep this separate from the provider's window after a possible delivery.
    if(!job.firstDispatchAt && job.preparationStartedAt!=null && job.preparationStartedAt+retryWindow<=now){
      tx.update(ref,{state:'review',reason:'preparation_failed',nextAttemptAt:admin.firestore.FieldValue.delete()});return;
    }
    const attempts=job.attempts+1;
    const idempotencyKey=job.brevoIdempotencyKey??randomUUID();
    tx.update(ref,{state:'sending',attempts,brevoIdempotencyKey:idempotencyKey,nextAttemptAt:now+leaseMs,
      preparationStartedAt:job.preparationStartedAt??now});
    return {confirmation:job.confirmation as Confirmation,message:job.message as Message|undefined,attempts,idempotencyKey,firstDispatchAt:job.firstDispatchAt as number|undefined};
  });
  if(!claimed)return;
  try{
    const adapter=transport??provider();
    let message=claimed.message;
    if(!message){
      const {confirmation}=claimed;
      const recipient=(confirmation.uid?address(confirmation.contract?.orderEmail):undefined)??address(confirmation.checkoutEmail);
      const user=confirmation.uid&&!recipient?await admin.auth().getUser(confirmation.uid):null;
      const email=recipient??(user?.emailVerified&&!user.disabled?address(user.email):undefined);
      if(!email)throw Error('Verifizierte Bestelladresse fehlt.');
      message=confirmationMessage(confirmation,email,adapter.from);
    }
    let attachment;
    const order=claimed.confirmation;
    if(order.delivery && order.uid){
      const {ensurePurchaseInvoice}=await import('./invoiceGenerator');
      const invoice=await ensurePurchaseInvoice(order.uid,order.delivery.invoiceTransaction);
      const [pdf]=await admin.storage().bucket().file(invoice.invoicePdfPath).download();
      attachment={name:invoice.invoiceNumber+'.pdf',content:pdf.toString('base64')};
    }
    const frozen=message;
    const ready=await db.runTransaction(async tx=>{
      const job=(await tx.get(ref)).data();
      if(job?.state!=='sending'||job.attempts!==claimed.attempts)return false;
      if(job.firstDispatchAt && Date.now()>=job.firstDispatchAt+retryWindow){
        tx.update(ref,{state:'review',reason:'provider_idempotency_window',nextAttemptAt:admin.firestore.FieldValue.delete()});return false;
      }
      tx.update(ref,{message:frozen,firstDispatchAt:job.firstDispatchAt??Date.now()});return true;
    });
    if(!ready)return;
    const id=await adapter.send(ref.id,message,claimed.idempotencyKey,attachment);
    await db.runTransaction(async tx=>{
      const job=(await tx.get(ref)).data();
      if(job?.state!=='sending'||job.attempts!==claimed.attempts)return;
      tx.update(ref,{state:adapter.simulation?'simulated':'accepted',providerId:id,acceptedAt:admin.firestore.FieldValue.serverTimestamp(),nextAttemptAt:admin.firestore.FieldValue.delete()});
    });
  }catch{
    await db.runTransaction(async tx=>{
      const job=(await tx.get(ref)).data();
      if(job?.state!=='sending'||job.attempts!==claimed.attempts)return;
      tx.update(ref,{state:'pending',nextAttemptAt:Date.now()+Math.min(3600000,15000*2**Math.min(claimed.attempts,8))});
    });
  }
}
export const sendPurchaseConfirmation=onDocumentCreated({document:queue+'/{id}',region:'us-central1',secrets:[mailSecret]},async event=>{
  if(event.data)await deliverConfirmation(event.data.ref);
});
export const retryPurchaseConfirmations=onSchedule({schedule:'every 5 minutes',region:'us-central1',secrets:[mailSecret],maxInstances:1,timeoutSeconds:300},async()=>{
  const deadline=Date.now()+240000;
  const due=await admin.firestore().collection(queue).where('nextAttemptAt','<=',Date.now()).orderBy('nextAttemptAt').limit(50).get();
  for(const doc of due.docs){if(Date.now()>=deadline)break;await deliverConfirmation(doc.ref);}
});
