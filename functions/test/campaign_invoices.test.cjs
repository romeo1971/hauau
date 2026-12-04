const {test}=require('node:test');
const assert=require('node:assert/strict');
const {invoiceOptions,prepareSellerInvoices,sessionDocument}=require('../lib/campaignInvoices');
const {euroProcessingCents}=require('../lib/campaignCartAmounts');

const lines=Array.from({length:4},(_,i)=>({sellerId:'seller'+i,issuer:'acct_'+i,mediaName:'Bild',position:i+1,
  unit:29,consent:{seller:{name:'Avatar '+(i+1)}}}));
const session={id:'cs_example',status:'complete',payment_status:'paid',currency:'eur',amount_total:143,
  customer:'cus_dedicated',customer_creation:'always',metadata:{orderKey:'order'}};

test('EUR offer for four positions, one seller, multiple sellers and historic checkout',async()=>{
  const {euroOrder}=await import('../../web/campaign-euro-price.js');
  for(const subtotal of [0,29,49,50,58,116,199,1000,89199]){
    const fee=euroProcessingCents(subtotal,'eur');
    const ui=euroOrder([{cents:subtotal,currency:'eur'}]);
    assert.equal(ui?.total,subtotal>=50?subtotal:undefined);
    if(fee)assert.equal(Math.round((subtotal+fee)*.015)+25,fee);
  }
  assert.equal(euroProcessingCents(116,'eur'),27);
  assert.equal(euroProcessingCents(116,'usd'),0);
  assert.ok(invoiceOptions(lines.map(l=>({...l,sellerId:'s',issuer:'acct_only'}))).invoice_creation.enabled);
  assert.equal(invoiceOptions(lines).customer_creation,'always');
  assert.deepEqual(invoiceOptions(lines.map(l=>({...l,issuer:undefined}))),{});
  assert.equal(sessionDocument({...session,status:'open',invoice:{status:'paid',invoice_pdf:'url'}}),undefined);
});

test('four issuers share one paid order and one processing component, including webhook retry',async()=>{
  const invoices=[],adjustments=[];
  let balance=0,interrupted=false;
  const stripe={
    customers:{listBalanceTransactions:()=>adjustments,
      async createBalanceTransaction(customer,data){assert.equal(customer,session.customer);
        adjustments.push({...data,type:'adjustment'});balance+=data.amount;}},
    invoices:{list:()=>invoices,
      async create(data){
        assert.equal(data.customer,session.customer);assert.equal(data.auto_advance,false);
        const i={...data,id:'in_'+invoices.length,status:'draft',lines:{data:[]},total:0};
        invoices.push(i);return i;
      },
      async addLines(id,{lines:items}){
        const i=invoices.find(row=>row.id===id);assert.equal(i.lines.data.length,0);
        i.lines={data:items};i.total=items.reduce((sum,p)=>sum+p.amount,0);return i;
      },
      async finalizeInvoice(id){
        const i=invoices.find(row=>row.id===id);balance+=i.total;assert.ok(balance<=0);
        Object.assign(i,{status:'paid',amount_due:0,amount_remaining:0});
        if(!interrupted){interrupted=true;throw Error('network interruption after finalizing');}
        return i;
      }}
  };
  await assert.rejects(prepareSellerInvoices(stripe,{...session,amount_total:116},'order',lines,27),/Unconfirmed/);
  assert.equal(adjustments.length,0);
  await assert.rejects(prepareSellerInvoices(stripe,session,'order',lines,27),/interruption/);
  const docs=await prepareSellerInvoices(stripe,session,'order',lines,27);
  assert.deepEqual(await prepareSellerInvoices(stripe,session,'order',lines,27),docs);
  assert.equal(docs.length,4);assert.equal(balance,0);assert.equal(adjustments.length,1);
  assert.deepEqual(invoices.map(i=>i.issuer.account),lines.map(l=>l.issuer));
  assert.deepEqual(invoices.map(i=>i.lines.data[0].amount),[29,29,29,29]);
  assert.equal(invoices.reduce((sum,i)=>sum+i.total,0),143);
});

test('seller invoice shows the tax included in the authorized price, including one-seller music baskets',async()=>{
  const music=[{...lines[0],unit:119,mediaName:'Titel'}];
  assert.equal(invoiceOptions(music,true).customer_creation,'always');
  const tax=[{amount:19,taxable_amount:100,taxability_reason:'standard_rated',
    tax_rate_data:{country:'DE',display_name:'USt.',inclusive:true,percentage:19}}];
  const paid={...session,amount_total:119};
  const quote={0:{sessionId:paid.id,taxAccount:music[0].issuer,grossCents:119,invoiceTaxAmounts:tax}};
  const stripe={customers:{listBalanceTransactions:()=>[],createBalanceTransaction:async()=>{}},
    invoices:{list:()=>[],create:async p=>({...p,id:'in_1',status:'draft',lines:{data:[]}}),
      addLines:async(id,{lines:items})=>{
        assert.deepEqual(items[0].tax_amounts,tax);assert.equal(items[0].amount,119);
        return {id,status:'draft',currency:'eur',total:119,issuer:{type:'account',account:music[0].issuer},lines:{data:items}};
      },finalizeInvoice:async id=>({id,status:'paid',amount_due:0,amount_remaining:0})}};
  assert.deepEqual(await prepareSellerInvoices(stripe,paid,'order',music,0,quote),[{id:'in_1',seller:'Avatar 1'}]);
});
