const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const {creditsShopQuote, settleCreditsShopSession} = require('../lib/stripeCheckout');
const {payConfirmedCredits} = require('../lib/creditPayout');

assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^127\.0\.0\.1:\d+$/);
admin.initializeApp({projectId:'demo-hauau-credit-booking'});
const db = admin.firestore();
after(() => admin.app().delete());

test('historical package receipts retain their original quote', () => {
  for (const [credits, eur, usd] of [[50,525,577],[100,1025,1127],[250,2525,2777],[500,5025,5527],[1000,10025,11027],[1200,10825,11907]]) {
    for (const [currency,amount] of [['eur',eur],['usd',usd]]) {
      assert.deepEqual(creditsShopQuote(credits,currency,amount),{credits,currency,amount});
      assert.throws(() => creditsShopQuote(credits,currency,amount-1));
    }
  }
  for (const invalid of [[1200,'eur',525],[5,'eur',525],[50,'gbp',525],['50','eur',525]]) assert.throws(() => creditsShopQuote(...invalid));
});

test('package retries, multiple tabs and ambiguous old Stripe responses share one payment', async t=>{
  const {startCreditsPackage}=require('../lib/stripeCheckout');
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const user=db.collection('users').doc();await user.set({credits:10,creditsPurchased:0});
  const sessions=new Map(), byKey=new Map();let lost=true;
  const customer={id:'cus_'+user.id,metadata:{userId:user.id}};
  const stripe={customers:{create:async()=>customer,retrieve:async()=>customer},checkout:{sessions:{
    create:async(params,{idempotencyKey})=>{
      if (byKey.has(idempotencyKey)) return byKey.get(idempotencyKey);
      const s={...params,id:'cs_'+user.id+'_'+sessions.size,status:'open',payment_status:'unpaid',payment_intent:'pi_local',
        currency:'eur',amount_total:125,url:'https://checkout.invalid/package'};
      assert.equal(params.line_items[0].price_data.unit_amount,125);
      assert.equal(params.customer,customer.id);
      byKey.set(idempotencyKey,s);sessions.set(s.id,s);
      if (lost) {lost=false;throw Error('lost response');}
      return s;
    },
    retrieve:async id=>sessions.get(id),
    list:async function*(query){assert.equal(query.customer,customer.id);yield* sessions.values();},
  }}};
  const start=requestId=>startCreditsPackage(stripe,user.id,{credits:100,currency:'eur',amount:125,requestId});
  await assert.rejects(start('first'),/lost response/);
  const [a,b]=await Promise.all([start('first'),start('other-tab')]);
  assert.equal(a.sessionId,b.sessionId);assert.equal(sessions.size,1);
  const s=sessions.get(a.sessionId);
  // The recorded Stripe ID can be missing after a network interruption. Past the key's
  // retained window recover the exact session from the provider before checking out again.
  const order=db.doc('creditPackageOrders/'+user.id+'/orders/'+s.metadata.orderId);
  await order.update({sessionId:admin.firestore.FieldValue.delete(),started:Math.floor(Date.now()/1000)-25*3600});
  assert.equal((await start('first')).sessionId,a.sessionId);
  s.status='complete';assert.equal((await start('other-tab')).status,'pending');
  assert.equal((await user.get()).get('credits'),10);s.payment_status='paid';
  const {confirmedCheckoutDetails}=require('../lib/stripeCheckout');
  const [details]=await Promise.all([confirmedCheckoutDetails(s,user.id),start('other-tab')]);
  assert.deepEqual(details,{credits:100,amountTotal:125,currency:'eur'});
  assert.equal((await start('first')).status,'complete');
  assert.equal((await user.get()).get('credits'),200);assert.equal((await user.collection('transactions').get()).size,1);
  const next=await start('fresh');
  assert.notEqual(a.sessionId,next.sessionId);
  sessions.get(next.sessionId).status='expired';
  assert.equal((await start('fresh')).status,'expired');
  assert.notEqual((await start('after-expiry')).sessionId,next.sessionId);
});

test('a verified session books once, historical random receipts survive and incomplete past bookings are held', async () => {
  const user = db.collection('users').doc();
  await user.set({credits:7, creditsPurchased:0});
  const session = {id:'cs_' + user.id, client_reference_id:user.id, payment_status:'paid', mode:'payment', currency:'eur', amount_total:525,
    payment_intent:'pi_demo', metadata:{type:'credits_purchase', userId:user.id, credits:'50', bookingVersion:'2'}};
  await settleCreditsShopSession({...session,payment_status:'unpaid'});
  await assert.rejects(settleCreditsShopSession({...session,amount_total:300}));
  await Promise.all([settleCreditsShopSession(session),settleCreditsShopSession(session)]);
  const rows = user.collection('transactions');
  assert.equal((await user.get()).get('credits'),570);
  assert.equal((await rows.get()).size,1);
  assert.equal((await rows.doc(session.id).get()).get('amount'),525);
  const old = {...session,id:session.id+'_old',metadata:{...session.metadata,bookingVersion:undefined}};
  await rows.doc('random-old-record').set({type:'credit_purchase',status:'completed',stripeSessionId:old.id});
  await settleCreditsShopSession(old);
  const unknown = {...old,id:session.id+'_partial'};
  await Promise.all([settleCreditsShopSession(unknown),settleCreditsShopSession(unknown)]);
  assert.equal((await db.collection('creditBookingReviews').doc(unknown.id).get()).get('reason'),'legacy_balance_unconfirmed');
  assert.equal((await user.get()).get('credits'),570);
  assert.equal((await user.get()).get('creditsPurchased'),500);
  assert.equal((await rows.get()).size,2);
});

test('a signed Stripe callback credits only its own project, once, and rejects a wrong signature', async t => {
  const Stripe = require('stripe');
  const {stripeWebhook} = require('../lib/stripeCheckout');
  const client = new Stripe('sk_test_fixture');
  const key = 'HAUAU_STRIPE_CHECKOUT_SIGNING_SECRET';
  const prior = [process.env[key],process.env.STRIPE_SECRET_KEY];
  t.after(()=>[key,'STRIPE_SECRET_KEY'].forEach((k,i)=>{
    if(prior[i]===undefined)delete process.env[k];else process.env[k]=prior[i];
  }));
  process.env[key]=JSON.stringify({endpoint:'we_fixture',secret:'whsec_fixture'});
  process.env.STRIPE_SECRET_KEY='sk_test_fixture';
  const project=t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const user=db.collection('users').doc();
  await user.set({credits:0,creditUnit:'cent',creditsPurchased:0});
  const order=db.collection('creditPackageOrders').doc(user.id).collection('orders').doc();
  const session={object:'checkout.session',id:'cs_test_'+order.id,mode:'payment',client_reference_id:user.id,
    metadata:{type:'credits_purchase',userId:user.id,bookingVersion:'3',credits:'100',orderId:order.id},
    amount_total:125,payment_status:'paid',currency:'eur',payment_intent:'pi_local',customer:'cus_local',
    success_url:'https://hauau-prod.web.app/?success=true'};
  await order.set({uid:user.id,amount:125,credits:100,currency:'eur',slot:'package',customerId:'cus_local',requiresCustomer:true});
  const {ownsStripeSession}=require('../lib/stripeEnvironment');
  const oldDomain={...session,success_url:'https://old.example/pay'};
  assert.equal(await ownsStripeSession(oldDomain,client),true);
  assert.equal(await ownsStripeSession({...oldDomain,metadata:{...session.metadata,orderId:'absent'}},client),false);
  async function deliver(live=false,secret='whsec_fixture'){
    const payload=JSON.stringify({type:'checkout.session.completed',livemode:live,data:{object:session}});
    const sig=client.webhooks.generateTestHeaderString({payload,secret});
    const res={code:200,status(code){this.code=code;return this;},send(){},json(){}};
    await stripeWebhook({headers:{'stripe-signature':sig},rawBody:Buffer.from(payload)},res);
    return res.code;
  }
  assert.equal(await deliver(),200);
  assert.equal((await user.get()).get('credits'),0);
  project.mock.mockImplementation(()=> 'hauau-prod');
  assert.equal(await deliver(true),200);
  assert.equal(await deliver(false,'whsec_another'),400);
  assert.equal((await user.get()).get('credits'),0);
  assert.equal(await deliver(),200);
  assert.equal(await deliver(),200);
  assert.equal((await user.get()).get('credits'),100);
  assert.equal((await user.collection('transactions').get()).size,1);
});

function stripeFixture(sellerId) {
  const issued = new Map();
  return {issued, accounts:{retrieve:async id => ({id,metadata:{userId:sellerId}})}, transfers:{
    list:async query => ({data:[...issued.values()].filter(t => !query.transfer_group || t.transfer_group === query.transfer_group),has_more:false}),
    create:async (params,options) => {
      const key = options.idempotencyKey;
      if (!issued.has(key)) issued.set(key,{...params,id:'tr_'+issued.size,reversed:false,amount_reversed:0});
      return issued.get(key);
    },
  }};
}

async function purchase(historical) {
  const seller = db.collection('users').doc(), buyer = db.collection('users').doc();
  const debit = buyer.collection('transactions').doc();
  const avatarId = 'a', mediaId = 'logical';
  const request = {mediaId,credits:37,sellerId:seller.id,platformFeePercent:0.1};
  await Promise.all([seller.set({stripeConnectAccountId:'acct_seller'}),buyer.set({credits:0}),
    debit.set({type:'credit_spent',status:'completed',userId:buyer.id,sellerId:seller.id,avatarId,mediaId,
      mediaType:'video',mediaName:'old video',credits:37,...(!historical && {creditPayoutVersion:1})})]);
  const receipt = buyer.collection('purchased_media').doc(historical ? mediaId : 'modern');
  await receipt.set({type:'video',avatarId,credits:37,...(!historical && {paymentMethod:'credits',mediaId,transactionId:debit.id})});
  return {seller,buyer,debit,receipt,request};
}

test('only a purchase with an actual completed matching debit can cause a transfer; retries and recovery settle once', async () => {
  const f = await purchase(false), stripe = stripeFixture(f.seller.id);
  await assert.rejects(payConfirmedCredits('other', f.request, 20, stripe));
  await assert.rejects(payConfirmedCredits(f.buyer.id, {...f.request,credits:999}, 20, stripe));
  await f.receipt.update({paymentMethod:'stripe'});
  await assert.rejects(payConfirmedCredits(f.buyer.id, f.request, 20, stripe));
  assert.equal(stripe.issued.size,0);
  await f.receipt.update({paymentMethod:'credits'});
  const create = stripe.transfers.create;
  let interrupt = true;
  stripe.transfers.create = async (...args) => {
    const saved = await create(...args);
    if (interrupt) {interrupt=false;throw Error('lost Stripe response');}
    return saved;
  };
  await assert.rejects(payConfirmedCredits(f.buyer.id, f.request, 20, stripe),/lost Stripe/);
  await Promise.all([payConfirmedCredits(f.buyer.id, f.request, 20, stripe),payConfirmedCredits(f.buyer.id, f.request, 20, stripe)]);
  assert.equal(stripe.issued.size,1);
  assert.equal([...stripe.issued.values()][0].amount,296);
  assert.equal((await f.seller.collection('sales').get()).size,1);
  assert.equal((await f.seller.get()).get('pendingEarnings'),2.96);
});

test('legacy receipt and unkeyed prior transfer never pay again, and historical unmatched debits are held', async () => {
  const f = await purchase(true), stripe = stripeFixture(f.seller.id);
  stripe.issued.set('legacy',{id:'tr_old',amount:296,currency:'eur',metadata:{sellerId:f.seller.id,buyerId:f.buyer.id,mediaId:'logical'}});
  await payConfirmedCredits(f.buyer.id,f.request,20,stripe);
  assert.equal(stripe.issued.size,1);
  assert.equal((await f.seller.collection('sales').get()).size,0);
  const g = await purchase(true);
  await g.receipt.delete();
  await assert.rejects(payConfirmedCredits(g.buyer.id,g.request,20,stripe));
  assert.equal(stripe.issued.size,1);
});
