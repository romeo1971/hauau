const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const admin=require('firebase-admin');
const {randomUUID}=require('node:crypto');
assert.match(process.env.FIRESTORE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
admin.initializeApp({projectId:'demo-hauau-stripe-recovery'});
const db=admin.firestore();
after(()=>admin.app().delete());
const {sellerWithdrawal,setPayoutTariff,reconcileSellerWithdrawals}=require('../lib/sellerWithdrawal');
const {processConnectSale}=require('../lib/mediaConnectSettlement');
const {disconnectSellerAccount}=require('../lib/stripeConnect');
const {settleCampaignCart}=require('../lib/campaignCart');
const {settleCreditsShopSession}=require('../lib/stripeCheckout');
const {reconcilePackageRefund,reconcileSaleEvent}=require('../lib/mediaSettlementAdjustments');
const {mediaKey,scopedReceipt}=require('../lib/mediaPricing');
const {ghostAccessRevoked}=require('../lib/mediaBuyerAccess');

test('lost account creation with changed email resumes only the original account and return origin',async t=>{
  const {startSellerOnboarding}=require('../lib/sellerOnboarding');
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-prod');
  let email='first@example.invalid',calls=0,external;
  t.mock.method(admin.auth(),'getUser',async uid=>({uid,email,emailVerified:true,disabled:false}));
  const user=db.collection('users').doc(),links=[],origin='https://www.hauau.de';
  await user.set({sellerDeclaration:{version:'seller-professional-v1',feeVersion:'seller-fees-v5'}});
  const stripe={accounts:{
    create:async payload=>{
      calls++;
      external={...payload,id:'acct_'+user.id,controller:{fees:{payer:'account'},losses:{payments:'stripe'}}};
      throw Error('lost response');
    },
    list:async function*(){yield external;},retrieve:async()=>external,
  },accountLinks:{create:async link=>{links.push(link);return {url:'https://connect.example.invalid'};}}};
  const start=(extra={})=>startSellerOnboarding(stripe,user.id,{email,origin,expectedUserId:user.id,
    consent:'stripe-email-v1',...extra},origin);
  await assert.rejects(start(),/lost response/);
  email='changed@example.invalid';
  assert.equal((await start()).accountId,external.id);
  assert.equal(calls,1);
  assert.equal(new URL(links[0].return_url).origin,origin);
  const refreshKey=new URL(links[0].refresh_url).searchParams.get('seller_link');
  assert.ok(refreshKey);
  await start({refreshKey,resumeAccount:external.id});
  await assert.rejects(start({refreshKey:'outdated'}),{code:'aborted'});
  assert.equal(links.length,2);
  assert.equal(calls,1);
});

test('account created during erasure stays unlinked with one durable case',async t=>{
  const {startSellerOnboarding}=require('../lib/sellerOnboarding');
  const user=db.collection('users').doc(),email='seller@example.invalid';
  t.mock.method(admin.auth(),'getUser',async uid=>({uid,email,emailVerified:true,disabled:false}));
  await user.set({sellerDeclaration:{version:'seller-professional-v1',feeVersion:'seller-fees-v5'}});
  let key;
  const stripe={accounts:{create:async data=>{
    key=data.metadata.onboardingId;
    await db.doc('accountErasures/'+user.id).set({state:'running'});
    return {...data,id:'acct_external'};
  }}};
  await assert.rejects(startSellerOnboarding(stripe,user.id,{email,consent:'stripe-email-v1'}),{code:'aborted'});
  const record=await db.doc('stripeOnboardingReviews/'+key).get();
  assert.equal(record.get('accountId'),'acct_external');
  assert.equal(record.get('state'),'unlinked');
  assert.equal((await user.get()).get('stripeConnectAccountId'),undefined);
});

test('disconnect is blocked by a payable cart, delayed transfer or pending GHOST order before Stripe access',async t=>{
  t.mock.method(require('../lib/stripeEnvironment'),'stripeKey',()=> 'sk_test_local_fixture');
  const user=db.collection('users').doc(),destination='acct_'+user.id;
  await user.set({stripeConnectAccountId:destination});
  const stop=()=>disconnectSellerAccount.run({accountId:destination,confirmation:'unlink',expectedUserId:user.id},{auth:{uid:user.id}});
  const cart=db.collection('campaignMediaOrders').doc();
  await cart.set({sellerDestinations:[destination],state:'open'});
  await assert.rejects(stop(),e=>e.details?.reason==='open_sales');
  await cart.update({state:'expired'});
  const ghost=db.collection('ghostCashOrders').doc();
  await ghost.set({state:'pending',destination});
  await assert.rejects(stop(),e=>e.details?.reason==='open_sales');
  await ghost.update({state:'paid'});
  const sale=user.collection('sales').doc(),job=db.collection('mediaSellerTransfers').doc();
  await sale.set({transferStatus:'pending'});
  await job.set({destination,saleId:sale.id,sellerId:user.id,targetNet:100,transferredCents:0,amounts:{},
    nextAttemptAt:Date.now()+86400000,notBefore:Date.now()+86400000});
  await assert.rejects(stop(),e=>e.details?.reason==='open_sales');
  assert.equal((await user.get()).get('sellerDisconnecting'),undefined);
  await db.doc('stripeSellerBindings/'+destination).set({uid:user.id,status:'disconnected'});
  await processConnectSale(job,{},false);
  assert.equal((await sale.get()).get('transferStatus'),'review');
  assert.equal((await job.get()).get('nextAttemptAt'),undefined);
});

test('a disconnected seller on a legacy platform cart stops capture before any payment',async()=>{
  const key=mediaKey([randomUUID()]),issuer='acct_'+key,sellerId=randomUUID();
  const ref=db.doc('campaignMediaOrders/'+key),intent='pi_'+key;
  const session={id:'cs_'+key,status:'complete',payment_status:'unpaid',payment_intent:intent,amount_total:500,
    currency:'eur',mode:'payment',metadata:{type:'campaign_cart',orderKey:key}};
  await db.doc('stripeSellerBindings/'+issuer).set({uid:sellerId,status:'disconnected'});
  await ref.set({state:'open',platformPrice:{},session:session.id,total:500,currency:'eur',lines:[{sellerId,unit:500,issuer,externalOriginal:true}]});
  const charge={payment_intent:intent,amount:500,currency:'eur',created:123,
    payment_method_details:{type:'card',card:{three_d_secure:{result:'authenticated',authentication_flow:'challenge'}}}};
  let cancelled=0;
  const stripe={paymentIntents:{retrieve:async()=>({id:intent,status:'requires_capture',amount:500,amount_capturable:500,
    currency:'eur',capture_method:'manual',latest_charge:charge}),cancel:async()=>{cancelled++;}}};
  await settleCampaignCart(session,stripe);
  assert.equal(cancelled,1);
  assert.equal((await ref.get()).get('reason'),'seller_account_unavailable');
});

test('old quote cannot follow an account switch and a revoked seller can complete a lost transfer once',async t=>{
  const user=db.collection('users').doc(),uid=user.id,context={auth:{uid}};
  await user.set({walletVersion:2,credits:500,redeemableCredits:500,payoutsEnabled:true,stripeConnectAccountId:'acct_first'});
  t.mock.method(require('../lib/campaignCatalog'),'requirePrincipal',async(tx,issuer)=>{
    assert.equal(typeof tx.get,'function');assert.equal(issuer,uid);
  });
  await setPayoutTariff(uid,{fixedCents:10,basisPoints:0,direct:false});
  const transfers=[];
  t.mock.method(require('../lib/mediaCheckout'),'getMediaStripe',()=>({
    accounts:{retrieve:async id=>({id,metadata:{userId:uid},payouts_enabled:true,capabilities:{transfers:'active'}})},
    transfers:{create:async values=>{transfers.push({id:'tr_local',...values});throw Error('response lost');},
      list:async()=>({data:transfers})}
  }));
  const quote=()=>sellerWithdrawal.run({action:'quote'},context);
  const confirm=q=>sellerWithdrawal.run({...q,action:'confirm'},context);
  const old=await quote();
  await user.update({stripeConnectAccountId:'acct_second'});
  await assert.rejects(confirm(old),e=>e.details?.reason==='quote_changed');
  await assert.rejects(confirm({...old,destination:'acct_second'}),e=>e.details?.reason==='quote_changed');
  assert.equal(transfers.length,0);
  const current=await quote();
  await assert.rejects(confirm(current),{code:'unavailable'});
  await user.update({stripeConnectAccountId:null,isSeller:false,payoutsEnabled:false});
  await reconcileSellerWithdrawals.run({});
  await reconcileSellerWithdrawals.run({});
  assert.equal(transfers.length,1);
  assert.equal(transfers[0].destination,'acct_second');
  assert.equal((await user.get()).get('pendingWithdrawal'),undefined);
  assert.equal((await user.collection('transactions').get()).size,1);
});

test('full external refund stops the paid sponsor and cannot be undone by a late checkout',async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const uid=randomUUID(),id=randomUUID(),orderId=mediaKey(['sponsor',id,uid]),intent='pi_'+id,charge='ch_'+id;
  const ref=db.doc('promotionPayments/'+orderId),offer=db.doc('chatSponsorships/'+id);
  const session={id:'cs_'+id,mode:'payment',currency:'eur',amount_total:1000,amount_subtotal:1000,
    client_reference_id:uid,metadata:{type:'hauau_promotion',orderId,checkoutProject:'hauau-dev'},
    payment_intent:intent,payment_status:'paid',livemode:false,automatic_tax:{status:'complete'},
    success_url:'https://hauau-dev.web.app/promotion.html'};
  await offer.set({status:'active',buyer:uid,count:5});
  await ref.set({state:'paid',uid,sponsor:true,offerId:id,budget:1000,fee:0,sessionId:session.id,intent,livePayment:false});
  const refund={id:'re_'+id,object:'refund',payment_intent:intent,charge,currency:'eur',amount:1000,status:'succeeded'};
  const stripe={checkout:{sessions:{list:async()=>({data:[session]})}},refunds:{list:async function*(){yield refund;}},
    charges:{retrieve:async()=>({id:charge,payment_intent:intent,currency:'eur',amount:1000,amount_refunded:1000,
      paid:true,captured:true,refunded:true,created:123,livemode:false})}};
  const event={type:'refund.updated',id:'evt_'+id,livemode:false,data:{object:refund}};
  await reconcileSaleEvent(event,stripe);
  await reconcileSaleEvent(event,stripe);
  await require('../lib/campaignPayments').settlePromotion(session);
  assert.equal((await ref.get()).get('state'),'refunded');
  assert.equal((await offer.get()).get('status'),'unavailable');
  assert.equal((await offer.get()).get('count'),5);
});

test('a refund before delivery creates no spendable credits even without redelivery',async()=>{
  const user=db.collection('users').doc(),uid=user.id;
  await user.set({walletVersion:2,credits:50,creditsPurchased:50});
  const session={id:'cs_'+uid,mode:'payment',client_reference_id:uid,payment_intent:'pi_'+uid,
    amount_total:525,currency:'eur',status:'complete',payment_status:'paid',
    metadata:{userId:uid,type:'credits_purchase',credits:'50',bookingVersion:'2'}};
  const charge={id:'ch_'+uid,amount:525,amount_refunded:525,currency:'eur',paid:true,refunded:true,payment_intent:session.payment_intent};
  await reconcilePackageRefund(session,charge);
  await settleCreditsShopSession(session);
  assert.equal((await user.get()).get('credits'),50);
  assert.equal((await user.collection('transactions').get()).size,2);
  assert.equal((await user.collection('transactions').doc(session.id).get()).get('packageRefundStatus'),'refunded');
});

test('a repeated pre-capture event must load the paid session even after the local cart was committed',async()=>{
  const key=mediaKey([randomUUID()]),id='cs_'+key;
  const session={id,amount_total:500,currency:'eur',metadata:{type:'campaign_cart',orderKey:key},status:'complete',payment_status:'unpaid'};
  await db.doc('campaignMediaOrders/'+key).set({state:'paid',session:id,platformPrice:{},currency:'eur',total:500,lines:[]});
  let reads=0;
  const stripe={checkout:{sessions:{retrieve:async()=>{reads++;return {...session,payment_status:reads===1?'unpaid':'paid'};}}}};
  await assert.rejects(settleCampaignCart(session,stripe),/paid cart/);
  await settleCampaignCart(session,stripe);
  assert.equal(reads,2);
});

test('revoked copies permit a repurchase only after the last valid copy, preserving both receipts',async()=>{
  const receipts=db.collection('users').doc().collection('purchased_media');
  const key=mediaKey([randomUUID()]),order=mediaKey([randomUUID()]);
  const row={avatarId:'avatar',documentId:'file',type:'audio',cartOrder:order};
  await receipts.doc('media_'+key).set({...row,momentId:order+'_0'});
  await receipts.doc('second').set({...row,momentId:order+'_1'});
  const cart=db.doc('campaignMediaOrders/'+order);
  await cart.set({revokedFileIndexes:[0]});
  const check=()=>db.runTransaction(tx=>scopedReceipt(tx,receipts,key,'file',undefined,[]));
  assert.equal((await check()).id,'second');
  await cart.update({revokedFileIndexes:[0,1]});
  const replacement=await check();
  assert.equal(replacement.exists,false);
  await replacement.ref.create({avatarId:'avatar',documentId:'file',type:'audio'});
  assert.equal((await check()).id,replacement.id);
  assert.equal((await receipts.get()).size,3);
});

test('paid GHOST recovery records a deletion conflict, never charges again and closes a confirmed refund',async t=>{
  const {checkExpiredGhostOrders}=require('../lib/ghostCash');
  t.mock.method(require('../lib/stripeEnvironment'),'stripeModeMatches',live=>live===false);
  const uid=randomUUID(),labelId=randomUUID(),key=mediaKey([uid,labelId]),id='cs_'+key,origin='https://hauau-dev.web.app';
  const ref=db.doc('ghostCashOrders/'+key),lock=db.doc('ghostSubmissions/'+labelId+'/cashReservations/'+uid);
  await ref.set({uid,labelId,sellerId:'seller',origin,state:'pending',amount:500,acceptedAt:10000,expires:100,session:id});
  await lock.set({order:key,pending:true});
  await db.doc('users/'+uid).set({credits:0});
  await db.doc('accountErasures/'+uid).set({state:'done'});
  const charge={id:'ch_'+key,captured:true,paid:true,created:21,balance_transaction:{created:22,currency:'eur',amount:500}};
  const session={id,metadata:{type:'ghost_cash',orderKey:key},success_url:origin+'/ghost-return.html?order='+key,
    livemode:false,status:'complete',payment_status:'paid',currency:'eur',amount_total:500,
    payment_intent:{status:'succeeded',amount_received:500,capture_method:'manual',latest_charge:charge},
    total_details:{amount_tax:0,breakdown:{taxes:[]}}};
  const stripe={checkout:{sessions:{retrieve:async()=>session}},refunds:{list:async function*(){
    yield {id:'re_'+key,charge:charge.id,status:'succeeded',amount:500,currency:'eur'};
  }}};
  await checkExpiredGhostOrders(uid,stripe);
  assert.equal((await ref.get()).get('paymentReview'),'missing_capture_approval');
  await ref.update({approvedSession:id});
  await checkExpiredGhostOrders(uid,stripe);
  assert.equal((await ref.get()).get('paymentReview'),'buyer_unavailable');
  assert.equal((await lock.get()).exists,true);
  Object.assign(charge,{refunded:true,amount_refunded:500});
  await checkExpiredGhostOrders(uid,stripe);
  assert.equal((await ref.get()).get('state'),'refunded');
  assert.equal((await lock.get()).exists,false);
  assert.equal((await db.collection('users/'+uid+'/transactions').get()).size,0);
});

test('a package dispute keeps one case and separates loss and reinstatement',async()=>{
  const {reviewPackageDispute}=require('../lib/billingAdjustmentReviews');
  const uid=randomUUID(),id='cs_'+uid,charge={id:'ch_'+uid,amount:400,currency:'eur',paid:true,livemode:false,payment_intent:'pi_'+uid};
  const session={id,mode:'payment',client_reference_id:uid,metadata:{type:'credits_purchase',userId:uid},
    payment_intent:charge.payment_intent,amount_total:400,currency:'eur'};
  const source={...charge,id:'dp_'+uid,object:'dispute',charge:charge.id,status:'lost'};
  const stripe={charges:{retrieve:async()=>charge},disputes:{retrieve:async()=>source}};
  const event={id:'evt_'+uid,type:'charge.dispute.closed',livemode:false,data:{object:source}};
  const retry=()=>reviewPackageDispute(stripe,event,session,charge.id);
  await Promise.all([retry(),retry()]);
  const ref=db.doc('creditBookingReviews/dispute_'+id+'_'+source.id);
  assert.equal((await ref.get()).get('state'),'review');
  source.status='won';
  await retry();
  assert.equal((await ref.get()).get('state'),'released');
  assert.equal((await ref.collection('observations').get()).size,2);
});

test('recurring refunds bind to the exact credit or storage invoice, with no silent cancellation',async()=>{
  const {reviewInvoiceAdjustment}=require('../lib/billingAdjustmentReviews');
  for(const [type,group,plan] of [['storage_subscription','storage','month'],['credit_subscription','credit','month'],
    ['storage_subscription','storage','year']]){
    const uid=randomUUID(),customer='cus_'+uid,intent='pi_'+uid,subscription='sub_'+uid,id='in_'+uid;
    const order=db.collection(group+'Subscriptions/'+uid+'/orders').doc();
    const metadata={userId:uid,orderId:order.id,plan,type};
    await order.set({uid,customer,sessionId:'cs_'+uid,plan,state:'active',...(plan==='year'&&{annualSubscription:true})});
    const session={id:'cs_'+uid,subscription,client_reference_id:uid,metadata,status:'complete',mode:'subscription',customer};
    const charge={id:'ch_'+uid,payment_intent:intent,paid:true,amount:990,customer,currency:'eur',livemode:false};
    const source={object:'refund',id:'re_'+uid,payment_intent:intent,charge:charge.id,status:'succeeded',amount:990,currency:'eur'};
    const stripe={checkout:{sessions:{retrieve:async()=>session}},charges:{retrieve:async()=>charge},refunds:{retrieve:async()=>source},
      invoicePayments:{list:async function*(){yield {status:'paid',payment:{payment_intent:intent},invoice:id,currency:'eur'};}},
      invoices:{retrieve:async()=>({id,customer,livemode:false,currency:'eur',amount_paid:990,
        parent:{subscription_details:{subscription,metadata}},lines:{data:[{period:{start:10,end:30}}]}})}};
    const event={id:'evt_'+uid,type:'refund.updated',livemode:false,data:{object:source}};
    await reviewInvoiceAdjustment(stripe,event,intent,charge.id);
    await reviewInvoiceAdjustment(stripe,event,intent,charge.id);
    const row=await db.doc(group+'BookingReviews/refund_'+id+'_'+source.id).get();
    assert.equal(row.get('revision'),1);
    assert.equal(row.get('periodStart'),10);
    assert.equal(row.get('state'),'review');
    if(plan==='year'){
      await order.update({cancelInvoiceId:id});
      source.id='re_cancel_'+uid;
      source.amount=495;
      await order.collection('invoices').doc(id).set({refundId:source.id,refundAmount:495,creditNoteId:'cn_'+uid});
      const automatic=db.doc('storageBookingReviews/refund_'+id+'_'+source.id);
      await reviewInvoiceAdjustment(stripe,event,intent,charge.id);
      assert.equal((await automatic.get()).get('state'),'released');
      source.status='failed';
      await reviewInvoiceAdjustment(stripe,event,intent,charge.id);
      assert.equal((await automatic.get()).get('state'),'review');
    }
    assert.equal((await order.get()).get('state'),'active');
  }
});

test('both editions of an older GHOST purchase consult its exact confirmed charge',async()=>{
  const uid=randomUUID(),labelId=randomUUID(),charge='ch_'+randomUUID();
  await db.collection('ghostCashOrders').add({uid,labelId,charge,state:'paid'});
  const route=db.doc('mediaChargeSettlements/'+charge);
  await route.set({buyerAccessRevoked:true});
  for(const [basis,prefix] of [['ghost_neutral',''],['ghost_official','official_']]){
    const row={basis,momentId:prefix+'ghost_'+labelId};
    assert.equal(await db.runTransaction(tx=>ghostAccessRevoked(tx,uid,row)),true);
    assert.equal(await db.runTransaction(tx=>ghostAccessRevoked(tx,'other',row)),false);
  }
});
