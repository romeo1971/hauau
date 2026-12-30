import {Timestamp} from 'firebase-admin/firestore';
import {mediaKey,validMediaId} from './mediaPricing';

type Data = FirebaseFirestore.DocumentData;
type Profile = FirebaseFirestore.DocumentReference;
type Contact = {name?:string;email?:string;phone?:string};
export type DeletedAccountBusiness = Contact & {
  role:'buyer'|'seller';
  reference:string;
  transactionAtMs:number;
  expiresAtMs:number;
};

// The year of the receipt controls the deadline, never the date of erasure,
// a repeated repair or the date of the other party's last transaction.
const yearInBerlin=new Intl.DateTimeFormat('en',{timeZone:'Europe/Berlin',year:'numeric'});
const year=(ms:number)=>Number(yearInBerlin.format(ms));
// Midnight on January 1st in Berlin is 23:00 UTC on December 31st.
const firstOfYear=(y:number)=>Date.UTC(y,0,1)-3600000;

function text(value:unknown,limit:number) {
  if(typeof value!=='string' || value.length>limit || /[\u0000-\u001f\u007f]/.test(value))return;
  return value.trim() || undefined;
}

// Only project the party named in the immutable receipt. In particular,
// invoiceBasis uses the UID as a placeholder when the buyer has no name.
function contact(party:Data|undefined,uid:string):Contact {
  const name=text(party?.name,150),email=text(party?.email,254),phone=text(party?.phone,50);
  return {
    ...(name && name!==uid && {name}),
    ...(email && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) && {email}),
    ...(phone && /^\+?[0-9 ()/.-]{4,50}$/.test(phone) && /\d/.test(phone) && {phone}),
  };
}

function positive(value:unknown):value is number {
  return typeof value==='number' && Number.isSafeInteger(value) && value>0;
}

const purchases=['credit_purchase','media_purchase','credit_spent'];
const invoiceFields=['type','status','userId','amount','invoiceNumber','invoiceBasis.invoiceNumber',
  'invoiceBasis.dateMs','invoiceBasis.totalCents'];
const buyerFields=['invoiceBasis.buyer.name','invoiceBasis.buyer.email','invoiceBasis.buyer.phone'];
const saleFields=['status','sellerId','buyerId','transactionId','createdAt','grossCents','method',
  'transferId','credits','creditUnit'];
const sellerFields=['avatarId','mediaId'];
function paidInvoice(row:Data,uid:string) {
  const basis=row.invoiceBasis;
  if(row.userId!==uid || row.status!=='completed' || !purchases.includes(row.type) ||
      !positive(row.amount) || row.amount!==basis?.totalCents || !positive(basis.dateMs) ||
      !validMediaId(row.invoiceNumber) || row.invoiceNumber!==basis.invoiceNumber)return;
  return basis;
}

// A sales row has no personal fields. Resolve the matching seller on the
// paid cart line or single purchase, never the buyer or the invoice issuer.
async function sellerContact(profile:Profile,sale:Data,from:number,now:number):Promise<Contact> {
  const db=profile.firestore,uid=profile.id;
  if(!validMediaId(sale.avatarId) || !validMediaId(sale.mediaId))return {};
  const cart=/^([a-f0-9]{64})_(0|[1-9]\d*)$/.exec(sale.transactionId);
  if(cart) {
    const [order]=await db.getAll(db.collection('campaignMediaOrders').doc(cart[1]),
      {fieldMask:['state','paidAt','method','uid','claimedBy','lines']});
    const lines=order.get('lines'),line=Array.isArray(lines)?lines[Number(cart[2])]:undefined;
    // A guest may claim a paid order later. That must not change its seller.
    const purchaser=order.get('uid'),claimed=order.get('claimedBy'),paidAt=order.get('paidAt');
    const guest=!purchaser && sale.buyerId==='guest_'+cart[1];
    if(order.get('state')!=='paid' || order.get('method')!==sale.method ||
        !positive(paidAt) || paidAt<from || paidAt>now ||
        (!guest && ((purchaser||claimed)!==sale.buyerId || (claimed && claimed!==sale.buyerId))) ||
        line?.sellerId!==uid || line.avatarId!==sale.avatarId ||
        (line.bundle?.id??line.mediaId)!==sale.mediaId || !positive(line.unit))return {};
    return contact(line.consent?.seller,uid);
  }
  const transaction=db.collection('users').doc(sale.buyerId).collection('transactions').doc(sale.transactionId);
  const [purchase]=await db.getAll(transaction,{fieldMask:[...invoiceFields,'sellerId','avatarId','mediaId',
    'stripeSessionId','deliveryConsent.seller.name','deliveryConsent.seller.email','deliveryConsent.seller.phone']});
  const row=purchase.data(),invoice=row && paidInvoice(row,sale.buyerId);
  // A delayed payout cannot extend the lifetime of an older contact source.
  if(!row || !invoice || invoice.dateMs<from || invoice.dateMs>now ||
      row.avatarId!==sale.avatarId || row.mediaId!==sale.mediaId)return {};
  // Single card checkouts store the seller ID on the sale and use the same
  // Stripe session as both document keys. Credit purchases name both parties.
  if(sale.method==='stripe') {
    if(row.type!=='media_purchase' || row.stripeSessionId!==sale.transactionId ||
        (row.sellerId!=null && row.sellerId!==uid))return {};
  } else if(row.type!=='credit_spent' || row.sellerId!==uid)return {};
  return contact(row.deliveryConsent?.seller,uid);
}

function windowFor(profile:Profile,now:number) {
  if(profile.parent.path!=='users' || profile.id==='global' || !positive(now))throw Error('Invalid business lookup');
  return {from:firstOfYear(year(now)-8),now};
}

async function evidence(profile:Profile,doc:FirebaseFirestore.DocumentSnapshot,
  {from,now}:ReturnType<typeof windowFor>,contacts:boolean):Promise<DeletedAccountBusiness|undefined> {
  const uid=profile.id,row=doc.data();
  if(!row)return;
  const collection=doc.ref.parent.id,role=collection==='transactions'?'buyer':'seller';
  let transactionAtMs:number;
  if(role==='buyer') {
    const invoice=paidInvoice(row,uid);
    if(!invoice)return;
    transactionAtMs=invoice.dateMs;
  } else {
    if(row.status!=='completed' || row.sellerId!==uid || row.buyerId===uid ||
        !validMediaId(row.buyerId) || !validMediaId(row.transactionId) || !(row.createdAt instanceof Timestamp))return;
    const sale=doc.id===row.transactionId && positive(row.grossCents) && ['stripe','credits'].includes(row.method);
    // Historical paid-out credit sales used a distinct transfer receipt.
    const transfer=row.creditUnit==='cent' && positive(row.credits) && validMediaId(row.transferId) &&
      doc.id==='credit-payout-'+mediaKey([row.buyerId,row.transactionId]);
    if(!sale && !transfer)return;
    transactionAtMs=Math.floor(row.createdAt.toMillis());
  }
  if(transactionAtMs<from || transactionAtMs>now)return;
  const party=!contacts?{}:role==='buyer'?contact(row.invoiceBasis.buyer,uid):await sellerContact(profile,row,from,now);
  return {role,reference:collection+'/'+doc.id,transactionAtMs,expiresAtMs:firstOfYear(year(transactionAtMs)+9),...party};
}

async function latest(profile:Profile,collection:'transactions'|'sales',range:ReturnType<typeof windowFor>,contacts:boolean) {
  const buyer=collection==='transactions',{from,now}=range;
  const date=buyer?'invoiceBasis.dateMs':'createdAt';
  const fields=buyer?[...invoiceFields,...(contacts?buyerFields:[])]:[...saleFields,...(contacts?sellerFields:[])];
  const query=profile.collection(collection)
    .where(date,'>=',buyer?from:Timestamp.fromMillis(from))
    .where(date,'<',buyer?now+1:Timestamp.fromMillis(now+1))
    .orderBy(date,'desc').select(...fields);
  // Skip free, unfinished or mismatched rows without loading the complete ledger.
  let page=query;
  for(;;) {
    const rows=await page.limit(16).get();
    for(const doc of rows.docs) {
      const entry=await evidence(profile,doc,range,contacts);
      if(entry)return entry;
    }
    if(rows.size<16)return;
    page=query.startAfter(rows.docs[rows.size-1]);
  }
}

// Server-only, read-only. Receipts outlive their parent profile document.
export async function readDeletedAccountBusiness(profile:Profile,nowMs:number,contacts=true):Promise<DeletedAccountBusiness[]> {
  const range=windowFor(profile,nowMs);
  const rows=await Promise.all([latest(profile,'transactions',range,contacts),latest(profile,'sales',range,contacts)]);
  return rows.filter((entry):entry is DeletedAccountBusiness=>!!entry);
}

// Resolve only the saved, relative receipt numbers. A missing or expired
// receipt cannot redirect a lookup to another bill, role or account.
export async function resolveDeletedAccountBusiness(profile:Profile,references:string[],nowMs:number):Promise<DeletedAccountBusiness[]> {
  const range=windowFor(profile,nowMs);
  if(!Array.isArray(references) || !references.length || references.length>2)return [];
  const refs=new Map<string,Profile>();
  for(const reference of references) {
    if(typeof reference!=='string')return [];
    const [collection,id,...rest]=reference.split('/');
    if(rest.length || !['transactions','sales'].includes(collection) || refs.has(collection) || !validMediaId(id))return [];
    refs.set(collection,profile.collection(collection).doc(id));
  }
  const docs=await profile.firestore.getAll(...Array.from(refs.values()),
    {fieldMask:[...new Set([...invoiceFields,...buyerFields,...saleFields,...sellerFields])]});
  const rows=await Promise.all(docs.map(doc=>evidence(profile,doc,range,true)));
  return rows.filter((entry):entry is DeletedAccountBusiness=>!!entry);
}
