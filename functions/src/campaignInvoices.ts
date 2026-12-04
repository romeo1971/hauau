import type Stripe from 'stripe';
import type {MusicLicenseQuote} from './mediaMusicLicense';
import {processingDescription,splitCartAmount} from './campaignCartAmounts';

export type CheckoutDocument = {kind:'invoice'|'receipt'; url:string; seller?:string};
type OrderLine = {sellerId:string; issuer?:string; mediaName:string; position?:number; unit:number;
  consent:{seller:{name:string}}|null;bundle?:{title:string}};

export const documentExpansions = ['invoice','payment_intent.latest_charge'];

export function sessionDocument(session:Stripe.Checkout.Session):CheckoutDocument|undefined {
  if(session.status!=='complete'||session.payment_status!=='paid')return;
  const invoice=session.invoice;
  if(invoice && typeof invoice==='object' && invoice.status==='paid' && invoice.invoice_pdf)
    return {kind:'invoice',url:invoice.invoice_pdf};
  if(session.invoice_creation?.enabled || invoice)return;
  const intent=session.payment_intent;
  const charge=intent && typeof intent==='object' && intent.latest_charge;
  if(charge && typeof charge==='object' && charge.paid && charge.receipt_url)
    return {kind:'receipt',url:charge.receipt_url};
  return undefined;
}

function bySeller(lines:OrderLine[]){
  const groups=new Map<string,OrderLine[]>();
  for(const line of lines){
    if(!line.unit)continue;
    const group=groups.get(line.sellerId);
    if(group)group.push(line);else groups.set(line.sellerId,[line]);
  }
  return groups;
}

export function invoiceOptions(lines:OrderLine[],sellerTax=false):Stripe.Checkout.SessionCreateParams {
  const groups=bySeller(lines);
  // A persisted checkout from before invoice support keeps its original Stripe parameters.
  if(!lines.some(line=>line.issuer))return {};
  const accounts=new Set<string>();
  for(const group of groups.values()){
    const issuer=group[0].issuer;
    if(!issuer || accounts.has(issuer) || group.some(line=>line.issuer!==issuer))
      throw Error('Invalid invoice issuer');
    accounts.add(issuer);
  }
  return groups.size===1&&!sellerTax ? {invoice_creation:{enabled:true,invoice_data:{
    issuer:{type:'account',account:[...accounts][0]}}},adaptive_pricing:{enabled:false}} :
    {customer_creation:'always',adaptive_pricing:{enabled:false}};
}

// A Checkout invoice has a single issuer. For a mixed basket the one card
// payment is settled first, then each seller documents only their paid items.
export async function prepareSellerInvoices(stripe:Stripe,session:Stripe.Checkout.Session, order:string,lines:OrderLine[],processingCents=0,
    quotes?:Record<string,MusicLicenseQuote>) {
  const groups=bySeller(lines);
  if(groups.size<2&&!quotes || !lines.some(line=>line.issuer))return;
  const customer=typeof session.customer==='string'?session.customer:session.customer?.id;
  if(!customer || session.customer_creation!=='always' || !session.currency || session.status!=='complete'||session.payment_status!=='paid' ||
      session.metadata?.orderKey!==order || session.amount_total!==lines.reduce((sum,l)=>sum+l.unit,processingCents))
    throw Error('Unconfirmed invoice payment');
  // This customer belongs to this checkout. Looking up its invoices also
  // recovers a successful write after the Stripe idempotency window expires.
  const existing:Stripe.Invoice[]=[];
  for await(const invoice of stripe.invoices.list({customer,limit:10})){
    if(invoice.metadata?.checkout!==session.id)throw Error('Unexpected invoice on checkout customer');
    existing.push(invoice);
  }
  // Apply the already received card payment to the dedicated invoice balance.
  // Otherwise Stripe can carry sub-minimum seller amounts into the next invoice.
  let prepaid=false;
  for await(const entry of stripe.customers.listBalanceTransactions(customer,{limit:10})){
    if(entry.type!=='adjustment')continue;
    if(prepaid || entry.metadata?.checkout!==session.id || entry.amount!==-session.amount_total ||
        entry.currency!==session.currency)throw Error('Unexpected checkout invoice balance');
    prepaid=true;
  }
  if(!prepaid)await stripe.customers.createBalanceTransaction(customer,{amount:-session.amount_total,
    currency:session.currency,metadata:{checkout:session.id,order},description:'Stripe Checkout'},
  {idempotencyKey:'media-prepaid-'+session.id});
  const result:{id:string;seller:string}[]=[];
  const sellerAmounts=[...groups.values()].map(group=>group.reduce((sum,l)=>sum+l.unit,0));
  const processing=splitCartAmount(processingCents,sellerAmounts);
  for(const [seller,group] of groups){
    const issuer=group[0].issuer!;
    const key='media-invoice-'+session.id+'-'+issuer;
    const matches=existing.filter(i=>i.metadata?.seller===seller);
    if(matches.length>1)throw Error('Ambiguous seller invoice');
    let invoice:Stripe.Invoice=matches[0]||await stripe.invoices.create({customer,currency:session.currency,
      issuer:{type:'account',account:issuer},collection_method:'send_invoice',days_until_due:1,auto_advance:false,
      pending_invoice_items_behavior:'exclude',discounts:[],metadata:{order,checkout:session.id,seller}},
    {idempotencyKey:key});
    const share=processing[result.length];
    const entries:Stripe.InvoiceAddLinesParams.Line[]=group.map(l=>{
      const q=quotes?.[String(lines.indexOf(l))];
      if(q&&(q.taxAccount!==issuer||q.grossCents!==l.unit||q.sessionId!==session.id))throw Error('Incorrect seller invoice tax scope');
      return {amount:l.unit,discountable:false,description:l.bundle?.title??(l.position?'Platz '+l.position+' · '+l.mediaName:l.mediaName),
        ...(q?.invoiceTaxAmounts?.length&&{tax_amounts:q.invoiceTaxAmounts})};
    });
    if(share)entries.push({amount:share,discountable:false,description:processingDescription});
    if(invoice.status==='draft' && !invoice.lines.data.length){
      invoice=await stripe.invoices.addLines(invoice.id,{lines:entries},{idempotencyKey:key+'-lines'});
    }
    const amount=sellerAmounts[result.length]+share;
    const invoiceLineCount=invoice.lines.has_more?
      (await stripe.invoices.listLineItems(invoice.id,{limit:100}).autoPagingToArray({limit:entries.length+1})).length:invoice.lines.data.length;
    if(invoice.currency!==session.currency || invoice.total!==amount || invoiceLineCount!==entries.length ||
        invoice.issuer?.type!=='account'||invoice.issuer.account!==issuer)
      throw Error('Seller invoice amount mismatch');
    if(invoice.status==='draft')invoice=await stripe.invoices.finalizeInvoice(invoice.id,{auto_advance:false},{idempotencyKey:key+'-final'});
    if(invoice.status!=='paid'||invoice.amount_remaining!==0||invoice.amount_due!==0)
      throw Error('Seller invoice prepayment pending');
    result.push({id:invoice.id,seller:group[0].consent?.seller.name||''});
  }
  return result;
}
