const {randomUUID} = require('node:crypto');

function localMediaStripe() {
  const sessions = new Map(), keys = new Map(), refunds = new Map(), fees=new Map(), feeRefunds=new Map();
  const invoices=new Map(),prepayments=new Map(),taxCalculations=new Map(),transfers=new Map(),reversals=new Map();
  const scope=(row,options)=>{if(!row||row.stripeAccount!==options?.stripeAccount)throw Error('Unknown resource in this Stripe account');return row;};
  const adapter = {
    accounts:{async retrieve(id){
      const users=await require('firebase-admin').firestore().collection('users').where('stripeConnectAccountId','==',id).limit(2).get();
      if(users.size!==1)throw Error('Unknown fixture seller account');
      return {id,type:'standard',charges_enabled:true,payouts_enabled:true,capabilities:{transfers:'active'},metadata:{userId:users.docs[0].id},
        controller:{fees:{payer:'account'},losses:{payments:'stripe'}}};
    }},
    checkout:{sessions:{
      async create(params, options) {
        if (keys.has(options.idempotencyKey)) return {...sessions.get(keys.get(options.idempotencyKey))};
        const id = 'cs_local_' + randomUUID();
        const price = params.line_items[0].price_data;
        const row = {id, url:'https://checkout.invalid/' + id, metadata:params.metadata,livemode:false,mode:params.mode,
          ...(params.metadata?.type==='hauau_promotion'&&{client_reference_id:params.client_reference_id,success_url:params.success_url}),
          captureMethod:params.payment_intent_data?.capture_method??'automatic',challenge:params.payment_method_options?.card?.request_three_d_secure,
          customer_creation:params.customer_creation,customer:params.customer_creation==='always'?'cus_'+id:null,
          total_details:{amount_discount:0,amount_shipping:0,amount_tax:0},
          stripeAccount:options?.stripeAccount,applicationFeeAmount:params.payment_intent_data?.application_fee_amount??0,
          amount_total:params.line_items.reduce((total,line)=>total+line.price_data.unit_amount*line.quantity,0), currency:price.currency, status:'open', payment_status:'unpaid',
          created:Math.floor(Date.now()/1000), expires_at:params.expires_at};
        keys.set(options.idempotencyKey,id);
        sessions.set(id,row);
        return {...row};
      },
      async retrieve(id,params,options) {return {...scope(sessions.get(id),options??params)};},
      async expire(id,params,options) {
        const row = scope(sessions.get(id),options??params);
        if (row.status !== 'open') throw Error('Session already closed');
        Object.assign(row,{status:'expired',url:null});
        return {...row};
      },
      list({created,payment_intent},options) {
        const data=[...sessions.values()].filter(r=>r.stripeAccount===options?.stripeAccount&&(!payment_intent||r.payment_intent===payment_intent)&&
          (!created||r.created>=created.gte&&r.created<=created.lte));
        return {data,async *[Symbol.asyncIterator](){yield*data;}};
      },
    }},
    paymentIntents:{async retrieve(intent,params,options) {
      const row=scope([...sessions.values()].find(s=>s.payment_intent===intent),options??params);
      const fee=row.applicationFeeAmount;
      return {id:intent,status:row.intentStatus,amount_capturable:row.intentStatus==='requires_capture'?row.amount_total:0,
        amount_received:row.intentStatus==='succeeded'?row.amount_total:0,amount:row.amount_total,currency:row.currency,capture_method:row.captureMethod,
        latest_charge:{id:'ch_'+row.id,created:row.created,payment_intent:intent,captured:row.intentStatus==='succeeded',
        payment_method_details:{type:'card',card:{three_d_secure:{result:'authenticated',authentication_flow:row.authenticationFlow??'challenge'}}},
        paid:true,livemode:false,amount:row.amount_total,currency:row.currency,
        application_fee:fee?'fee_'+row.id:null,application_fee_amount:fee||null,
        balance_transaction:{id:'txn_'+row.id,amount:row.balanceAmount??row.amount_total,currency:row.balanceCurrency??'eur',fee:31+fee,
          fee_details:[{type:'stripe_fee',amount:31,currency:'eur'},...(fee?[{type:'application_fee',amount:fee,currency:'eur'}]:[])]}}};
    },async capture(intent,data,options){
      const row=scope([...sessions.values()].find(s=>s.payment_intent===intent),options);
      if(row.captureMethod!=='manual'||row.intentStatus==='canceled'||data.amount_to_capture!==row.amount_total)throw Error('Invalid capture');
      Object.assign(row,{intentStatus:'succeeded',payment_status:'paid'});
      return {status:'succeeded',amount_received:row.amount_total};
    },async cancel(intent,data,options){
      const row=scope([...sessions.values()].find(s=>s.payment_intent===intent),options);
      if(row.intentStatus==='succeeded')throw Error('Cannot cancel captured payment');
      row.intentStatus='canceled';return {id:intent,status:'canceled'};
    }},
    transfers:{
      async list({transfer_group,limit}){return {data:[...transfers.values()].filter(t=>t.transfer_group===transfer_group).slice(0,limit)};},
      async create(data,{idempotencyKey}){if(!transfers.has(idempotencyKey))transfers.set(idempotencyKey,{...data,id:'tr_'+randomUUID()});return transfers.get(idempotencyKey);},
      async createReversal(id,data,{idempotencyKey}){
        const transfer=[...transfers.values()].find(t=>t.id===id);
        if(!transfer)throw Error('Missing original transfer');
        if(!reversals.has(idempotencyKey))reversals.set(idempotencyKey,{...data,id:'trr_'+randomUUID(),transfer:id,currency:transfer.currency});
        return reversals.get(idempotencyKey);
      }
    },
    customers:{async *listBalanceTransactions(id){if(prepayments.has(id))yield prepayments.get(id);},
      async createBalanceTransaction(id,data){prepayments.set(id,{...data,type:'adjustment'});return prepayments.get(id);}},
    invoices:{async *list({customer}){yield*[...invoices.values()].filter(i=>i.customer===customer);},
      async create(data){const id='in_'+randomUUID();invoices.set(id,{...data,id,status:'draft',total:0,lines:{data:[]}});return invoices.get(id);},
      async addLines(id,{lines}){const inv=invoices.get(id);inv.lines.data=lines;inv.total=lines.reduce((n,l)=>n+l.amount,0);return inv;},
      async finalizeInvoice(id){const inv=invoices.get(id);if(!prepayments.has(inv.customer))throw Error('No prepaid balance');
        return Object.assign(inv,{status:'paid',amount_due:0,amount_remaining:0,invoice_pdf:'https://invoice.invalid/'+id});},
      async retrieve(id){return invoices.get(id);}},
    tax:{calculations:{async create(data,opts){
      if(!opts.stripeAccount)throw Error('Missing seller for tax');
      const id='calc_'+opts.idempotencyKey;
      const items=data.line_items.map(l=>{
        const percentage=l.tax_code==='txcd_23456789'?7:19,amount=Math.round(l.amount*percentage/(100+percentage));
        return {...l,id:'tax_'+l.reference,amount_tax:amount,tax_breakdown:[{amount,taxable_amount:l.amount-amount,
          jurisdiction:{country:'DE'},taxability_reason:'standard_rated',tax_rate_details:{country:'DE',display_name:'USt',tax_type:'vat',percentage_decimal:String(percentage)}}]};
      });
      const calc={id,currency:data.currency,amount_total:items.reduce((n,l)=>n+l.amount,0),customer_details:data.customer_details,
        tax_amount_exclusive:0,tax_amount_inclusive:items.reduce((n,l)=>n+l.amount_tax,0),line_items:{data:items,has_more:false}};
      taxCalculations.set(id,{...calc,account:opts.stripeAccount});return calc;
    }},transactions:{async createFromCalculation(data,opts){
      if(taxCalculations.get(data.calculation)?.account!==opts.stripeAccount)throw Error('Wrong tax owner');
      return {id:'tax_'+data.calculation,type:'transaction',reference:data.reference};
    }}},
    applicationFees:{
      async retrieve(id,params,opts){if(opts?.stripeAccount||!fees.has(id))throw Error('Unknown platform fee');return {...fees.get(id)};},
      async *listRefunds(id){for(const row of feeRefunds.values())if(row.fee===id)yield {...row};},
      async createRefund(id,params,opts){
        const key=opts.idempotencyKey;
        if(feeRefunds.has(key))return feeRefunds.get(key);
        const fee=fees.get(id);
        if(!fee||opts.stripeAccount||params.amount+fee.amount_refunded>fee.amount)throw Error('Invalid platform fee refund');
        const row={...params,fee:id,id:'fr_'+randomUUID(),object:'fee_refund',currency:fee.currency};
        feeRefunds.set(key,row);fee.amount_refunded+=params.amount;return {...row};
      },
    },
    refunds:{
      async *list({payment_intent,charge},options) {for (const row of refunds.values()) if (row.stripeAccount===options?.stripeAccount&&
        (!payment_intent||row.payment_intent===payment_intent)&&(!charge||row.charge===charge))yield {...row};},
      async retrieve(id,params,opts){return {...scope([...refunds.values()].find(r=>r.id===id),opts??params)};},
      async create(data, options) {
        const session=scope([...sessions.values()].find(s=>s.payment_intent&&s.payment_intent===data.payment_intent||'ch_'+s.id===data.charge),options);
        if (!refunds.has(options.idempotencyKey)){
          if(data.refund_application_fee&&session.applicationFeeAmount)fees.get('fee_'+session.id).amount_refunded=session.applicationFeeAmount;
          refunds.set(options.idempotencyKey,{...data,amount:data.amount??session.amount_total,object:'refund',charge:'ch_'+session.id,currency:session.currency,
            stripeAccount:session.stripeAccount,id:'re_'+randomUUID(),status:'succeeded'});
        }
        return {...refunds.get(options.idempotencyKey)};
      },
    },
  };
  function pay(id,authorizeOnly=false) {
    const row = sessions.get(id);
    if (row.status !== 'open') throw Error('Session already closed');
    if(authorizeOnly&&row.captureMethod!=='manual')throw Error('Checkout is not authorized for manual capture');
    Object.assign(row,{status:'complete',payment_status:authorizeOnly?'unpaid':'paid',intentStatus:authorizeOnly?'requires_capture':'succeeded',payment_intent:'pi_'+randomUUID(),url:null});
    if(row.applicationFeeAmount)fees.set('fee_'+id,{id:'fee_'+id,object:'application_fee',account:row.stripeAccount,charge:'ch_'+id,
      amount:row.applicationFeeAmount,amount_refunded:0,livemode:false,currency:row.currency,balance_transaction:null});
    return {...row};
  }
  return {adapter,client:()=>adapter,sessions,keys,refunds,fees,feeRefunds,transfers,reversals,pay,authorize:id=>pay(id,true)};
}
function localMediaSeller() {
  const {publicSeller} = require('../lib/sellerDisclosure');
  const sellerDisclosure = publicSeller({kind:'trader',name:'Demo',street:'Ring 1',postalCode:'53111',
    city:'Bonn',country:'DE',email:'shop@example.invalid',phone:'+49228123'});
  const account='acct_'+randomUUID().replaceAll('-','');
  return {sellerDisclosure,sellerDeclaration:{version:'seller-professional-v1',feeVersion:require('../lib/sellerFees').sellerFeeVersion},
    payoutsEnabled:true,stripeConnectStatus:'active',stripeConnectAccountId:account,stripeDirectChargeAccountId:account,displayName:sellerDisclosure.name,
    address:{street:sellerDisclosure.street,postalCode:sellerDisclosure.postalCode,city:sellerDisclosure.city,country:sellerDisclosure.country}};
}
function localSaleRights(uid) {
  return {rightsUid:uid,rightsReceipt:randomUUID(),rightsMode:'paid',rightsAt:new Date()};
}
async function seedLocalReferenceRates(usd=1000000) {
  if(!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||''))throw Error('Local emulator required');
  const day=new Date().toISOString().slice(0,10);
  await require('firebase-admin').firestore().doc('mediaReferenceRates/ecb').set({date:day,checked:day,rates:{usd,gbp:830000,jpy:166000000,chf:950000}});
}
module.exports = {localMediaStripe,localMediaSeller,localSaleRights,seedLocalReferenceRates};
