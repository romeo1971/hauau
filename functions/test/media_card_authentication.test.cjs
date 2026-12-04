'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {authenticateMediaCheckout,mediaCardOptions}=require('../lib/mediaCardAuthentication');
const {calculateCartMusicTax,refundedLineTax,recordCartMusicTax,reverseCartMusicTax}=require('../lib/mediaSellerTax');

function card(flow='challenge',result='authenticated'){
  const expected={orderKey:'order',amount:357,currency:'eur'};
  const session={id:'cs_local',status:'complete',payment_status:'unpaid',mode:'payment',metadata:{orderKey:'order'},
    payment_intent:'pi_local',currency:'eur',amount_total:357};
  const charge={id:'ch_local',payment_intent:'pi_local',amount:357,currency:'eur',created:1760000000,
    payment_method_details:{type:'card',card:{three_d_secure:{authentication_flow:flow,result}}}};
  const intent={id:'pi_local',status:'requires_capture',capture_method:'manual',amount:357,
    amount_capturable:357,currency:'eur',latest_charge:charge};
  const calls=[];
  const stripe={paymentIntents:{retrieve:async()=>intent,
    capture:async(id,body,options)=>{calls.push(['capture',id,body,options]);charge.captured=true;intent.status='succeeded';
      intent.amount_received=body.amount_to_capture;return intent;},
    cancel:async()=>{calls.push(['cancel']);intent.status='canceled';}},
    refunds:{create:async()=>{calls.push(['refund']);charge.refunded=true;return {status:'succeeded'};},
      async *list(){yield {status:'succeeded',amount:357};}}};
  return {stripe,session,expected,intent,charge,calls,run:(cb)=>authenticateMediaCheckout(stripe,session,expected,cb)};
}

test('capture the challenged total once and recover an already captured payment',async()=>{
  assert.deepEqual(mediaCardOptions.payment_method_types,['card']);
  assert.equal(mediaCardOptions.payment_method_options.card.request_three_d_secure,'challenge');
  const c=card();let taxDate;
  assert.equal(await c.run(async ms=>{taxDate=ms;}),'paid');
  assert.equal(taxDate,c.charge.created*1000);
  assert.equal(await c.run(),'paid');
  assert.deepEqual(c.calls,[['capture','pi_local',{amount_to_capture:357},{idempotencyKey:'media-capture-pi_local'}]]);
});

for(const [flow,result] of [['frictionless','authenticated'],['challenge','attempt_acknowledged'],['challenge','failed']]){
  test('release authorization for '+flow+' / '+result,async()=>{
    const c=card(flow,result);assert.equal(await c.run(),'declined');assert.equal(await c.run(),'declined');
    assert.deepEqual(c.calls,[['cancel']]);
  });
}
test('a refused single checkout notifies only its buyer once without granting a purchase or booking a sale',
  {skip:!process.env.FIRESTORE_EMULATOR_HOST},async t=>{
  assert.match(process.env.FIRESTORE_EMULATOR_HOST,/^127\.0\.0\.1:\d+$/);
  const admin=require('firebase-admin');
  admin.initializeApp({projectId:'demo-media-actions'});
  t.after(()=>admin.app().delete());
  const {handleMediaPurchaseWebhook,cancelReservedCheckout}=require('../lib/mediaCheckout');
  const {markExpired}=require('../lib/mediaCheckoutReservation');
  const db=admin.firestore(),buyer=db.collection('users').doc(),seller=db.collection('users').doc();
  const key=require('node:crypto').randomBytes(32).toString('hex');
  const order=db.collection('mediaCheckoutOrders').doc(key),account='acct_local';
  const c=card('frictionless');
  c.session.id='cs_'+key;
  c.session.metadata={orderKey:key,userId:buyer.id,avatarId:'avatar',mediaId:'file',mediaType:'audio'};
  const outcome=buyer.collection('transactions').doc(c.session.id);
  await order.set({...c.session.metadata,sellerId:seller.id,requireCardChallenge:true,amount:357,currency:'eur',
    sessionId:c.session.id,stripeAccount:account,managed:false});
  const webhook=scope=>handleMediaPurchaseWebhook(c.session,admin,()=>c.stripe,scope);
  await webhook('acct_unrelated');
  assert.equal((await outcome.get()).exists,false);
  await webhook(account);
  const observed=await outcome.get();
  assert.deepEqual([observed.get('type'),observed.get('status'),observed.get('userId'),observed.get('orderKey')],
    ['media_payment_declined','card_authorization_declined',buyer.id,key]);
  assert.equal(observed.get('amount'),undefined);
  assert.equal(observed.get('createdAt'),undefined);
  await webhook(account);
  assert.deepEqual(c.calls,[['cancel']]);
  assert.ok(observed.updateTime.isEqual((await outcome.get()).updateTime));
  assert.deepEqual(await cancelReservedCheckout(buyer.id,{orderKey:key,sessionId:c.session.id},()=>c.stripe),
    {paid:false,reason:'card_authorization_declined'});
  assert.equal((await buyer.collection('moments').get()).empty,true);
  assert.equal((await buyer.collection('purchased_media').get()).empty,true);
  assert.equal((await seller.collection('sales').get()).empty,true);
  const historical=db.collection('mediaCheckoutOrders').doc();
  const settled=buyer.collection('transactions').doc('cs_'+historical.id);
  await historical.set({userId:buyer.id,fulfilled:true,sessionId:settled.id});
  await settled.set({type:'media_purchase',status:'completed',amount:357});
  await markExpired(historical.id,settled.id,'card_authorization_declined');
  assert.equal((await settled.get()).get('status'),'completed');
});

test('keep a transient tax failure retryable, release a permanent territory rejection',async()=>{
  const c=card();
  await assert.rejects(c.run(async()=>{throw Error('timeout');}),/timeout/);
  assert.deepEqual(c.calls,[]);
  assert.equal(await c.run(async()=>{throw Object.assign(Error('territory'),{details:{reason:'music_review'}});}),'declined');
  assert.deepEqual(c.calls,[['cancel']]);
});
test('out-of-band capture without issuer challenge is refunded, wrong order never captured',async()=>{
  const c=card('frictionless');c.intent.status='succeeded';c.charge.captured=true;
  assert.equal(await c.run(),'declined');assert.equal(await c.run(),'declined');assert.deepEqual(c.calls,[['refund']]);
  const wrong=card();wrong.session.amount_total=119;
  await assert.rejects(wrong.run(),/differs/);assert.deepEqual(wrong.calls,[]);
});

test('three sellers, three independent tax calculations with exact royalty amounts',async()=>{
  const c=card(), calls=[];
  Object.assign(c.session,{customer_details:{address:{country:'DE',postal_code:'10115'}},total_details:{amount_discount:0}});
  const lines=['acct_a','acct_b','acct_c'].map(issuer=>({unit:119,issuer,musicLicense:{schema:'gema-single-v1',territory:'DE',
    validFrom:'2020-01-01',validUntil:'2030-01-01',taxAccount:issuer,taxCode:'txcd_10000000',grossCents:119,
    minimumMicros:91000,rateBps:1025}}));
  const stripe={tax:{calculations:{async create(p,scope){
    calls.push(scope.stripeAccount);return {id:'calc_'+scope.stripeAccount,currency:'eur',amount_total:119,
      customer_details:p.customer_details,tax_amount_exclusive:0,tax_amount_inclusive:19,
      line_items:{data:p.line_items.map(item=>({...item,amount_tax:19,tax_breakdown:[{amount:19,taxable_amount:100,
        jurisdiction:{country:'DE'},taxability_reason:'standard_rated',tax_rate_details:{display_name:'USt.',percentage_decimal:'19'}}]})),has_more:false}};
  }}}};
  const quotes=await calculateCartMusicTax(stripe,c.session,lines,c.charge.created*1000);
  assert.deepEqual(calls,['acct_a','acct_b','acct_c']);
  assert.deepEqual(Object.values(quotes).map(q=>[q.taxCents,q.netBasisCents,q.royaltyMicros]),
    [[19,100,102500],[19,100,102500],[19,100,102500]]);
  c.session.customer_details.address.country='FR';
  await assert.rejects(calculateCartMusicTax(stripe,c.session,lines,c.charge.created*1000),e=>e.details.reason==='music_review');
  assert.equal(calls.length,3);
  const tax=amount=>refundedLineTax(quotes[0],{chargeAmountMinor:119,...amount});
  assert.equal(tax({refundedMinor:40,cumulativeRefundedMinor:40})+
    tax({refundedMinor:39,cumulativeRefundedMinor:79})+tax({refundedMinor:40,cumulativeRefundedMinor:119}),19);
});

test('paid seller tax bookings and a partial refund are recorded once',{skip:!process.env.FIRESTORE_EMULATOR_HOST},async t=>{
  assert.match(process.env.FIRESTORE_EMULATOR_HOST,/^127\.0\.0\.1:\d+$/);
  const admin=require('firebase-admin');
  admin.initializeApp({projectId:'demo-hauau-tax'});
  t.after(()=>admin.app().delete());
  const db=admin.firestore(),order=db.collection('campaignMediaOrders').doc(),session=card().session;
  const quotes={},calls=[],reversals=[];
  for(const [index,seller] of ['acct_a','acct_b','acct_c'].entries())quotes[index]={sessionId:session.id,paidAt:1760000000000,
    taxAccount:seller,taxCalculationId:order.id+index,grossCents:119,taxCents:19};
  const stripe={tax:{transactions:{
    createFromCalculation:async (params,opts)=>{calls.push(opts.stripeAccount);return {id:params.calculation,
      reference:params.reference,type:'transaction'};},
    listLineItems:(id,params,scope)=>({autoPagingToArray:async()=>{
      assert.equal(scope.stripeAccount,'acct_b');return [{reference:'1',id:'txli',amount:119,amount_tax:19,tax_behavior:'inclusive'}];}}),
    createReversal:async (params,scope)=>{reversals.push({params,scope});return {id:'tax_rev',reference:params.reference,type:'reversal'};}
  }}};
  await assert.rejects(recordCartMusicTax(stripe,session,quotes),/not settled/);
  session.payment_status='paid';
  await recordCartMusicTax(stripe,session,quotes);await recordCartMusicTax(stripe,session,quotes);
  assert.deepEqual(calls.sort(),['acct_a','acct_b','acct_c']);
  await order.set({session:session.id,sellerMusicQuotes:quotes});
  const refund=db.collection('mediaChargeSettlements').doc(order.id).collection('platformRefunds').doc('re_b');
  await refund.set({status:'succeeded',refundId:refund.id,sessionId:session.id,
    orderKey:order.id,chargeCurrency:'eur',lines:[{index:1,chargeAmountMinor:119,refundedMinor:40,cumulativeRefundedMinor:40}]});
  await reverseCartMusicTax(stripe,await refund.get());await reverseCartMusicTax(stripe,await refund.get());
  assert.equal(reversals.length,1);assert.equal(reversals[0].scope.stripeAccount,'acct_b');
  assert.deepEqual(reversals[0].params.line_items,[{original_line_item:'txli',reference:'re_b-1',amount:-40,amount_tax:-6}]);
});
