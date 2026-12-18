const {test} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const {createMockUserToken} = require('@firebase/util');
const {manageCreditPlan,settleCreditSubscriptionInvoice} = require('../lib/creditSubscriptions');

test('recurring credits checkout, reconciliation and cancellation', {skip:!process.env.FIRESTORE_EMULATOR_HOST}, async t => {
  assert.match(process.env.FIRESTORE_EMULATOR_HOST,/^(localhost|127\.0\.0\.1):\d+$/);
  const app = admin.initializeApp({projectId:'demo-shop-subscriptions'});
  t.after(() => app.delete());
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const db = app.firestore();
  async function fixture() {
    const user=db.collection('users').doc(), customer={id:'cus_'+user.id,metadata:{userId:user.id}};
    await user.set({credits:13,stripeCustomerId:customer.id});
    const sessions=new Map(), subs=new Map(), keys=new Map(), updates=[];
    const invoices=[];
    let loseResponse=false;
    const stripe={
      customers:{retrieve:async id=>{assert.equal(id,customer.id);return customer;}},
      checkout:{sessions:{
        create:async (params,{idempotencyKey})=>{
          assert.equal(params.mode,'subscription');
          assert.equal(params.customer,customer.id);
          assert.equal(params.adaptive_pricing.enabled,false);
          const plan=params.metadata.plan, price=params.line_items[0].price_data;
          assert.equal(price.currency,'eur');assert.equal(price.unit_amount,plan==='month'?1000:10800);
          assert.deepEqual(price.recurring,{interval:plan});
          if (keys.has(idempotencyKey)) return sessions.get(keys.get(idempotencyKey));
          const session={...params,id:'cs_'+sessions.size,status:'open',url:'https://checkout.invalid/order'};
          sessions.set(session.id,session);keys.set(idempotencyKey,session.id);
          if (loseResponse) { loseResponse=false;throw Error('lost response'); }
          return session;
        },
        retrieve:async id=>sessions.get(id),
        list:async function*(){yield* sessions.values();},
        expire:async id=>{const s=sessions.get(id);assert.equal(s.status,'open');s.status='expired';return s;},
      }},
      subscriptions:{
        retrieve:async id=>subs.get(id),
        update:async (id,values)=>{updates.push(id);return Object.assign(subs.get(id),values);},
      },
      invoices:{list:async function*({subscription}){
        yield* invoices.filter(row => row.parent.subscription_details.subscription===subscription);
      }},
    };
    const manage=(action,plan,orderId)=>manageCreditPlan(stripe,user.id,action,plan,orderId);
    // Recreate the persisted checkout from before credit subscriptions were retired.
    async function legacyOrder(plan) {
      const slot=db.doc('creditSubscriptions/'+user.id),order=slot.collection('orders').doc();
      const sessionId='cs_'+sessions.size;
      const metadata={type:'credit_subscription',userId:user.id,orderId:order.id,plan,credits:plan==='month'?'100':'1200'};
      const batch=db.batch();
      batch.set(slot,{orderId:order.id});
      batch.set(order,{uid:user.id,customer:customer.id,started:Math.floor(Date.now()/1000),plan,sessionId});
      await batch.commit();
      sessions.set(sessionId,{id:sessionId,mode:'subscription',status:'open',customer:customer.id,client_reference_id:user.id,metadata,subscription_data:{metadata}});
      return {orderId:order.id};
    }
    function complete() {
      const session=[...sessions.values()].at(-1), plan=session.metadata.plan;
      session.status='complete';session.subscription='sub_'+session.id;
      const item={quantity:1,current_period_end:1999000000,price:{id:'price_'+plan,currency:'eur',unit_amount:plan==='month'?1000:10800,
        recurring:{interval:plan,interval_count:1}}};
      const sub={id:session.subscription,status:'active',customer:customer.id,metadata:session.subscription_data.metadata,
        items:{data:[item],has_more:false}};
      subs.set(sub.id,sub);
      let count=0;
      function invoice(reason='subscription_cycle') {
        return {id:'in_'+user.id+'_'+(++count),status:'paid',billing_reason:reason,parent:{subscription_details:{subscription:sub.id,metadata:sub.metadata}},
          customer:customer.id,currency:'eur',amount_paid:item.price.unit_amount,total:item.price.unit_amount,
          created:1750000000,status_transitions:{paid_at:1750000000},
          lines:{data:[{quantity:1,amount:item.price.unit_amount,currency:'eur',pricing:{price_details:{price:item.price.id}},
            parent:{subscription_item_details:{proration:false}}}],has_more:false}};
      }
      return {sub,invoice};
    }
    const settle=i=>settleCreditSubscriptionInvoice(stripe,i);
    // Use the emulator's client identity so deletes exercise the deployed rules contract.
    const token=createMockUserToken({sub:user.id},app.options.projectId);
    const documents='http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/projects/'+app.options.projectId+
      '/databases/(default)/documents/';
    const deleteAsUser=async path=>(await fetch(documents+path,{method:'DELETE',
      headers:{authorization:'Bearer '+token}})).status;
    const deleteProfileAndSlot=async()=>{
      const prefix='projects/'+app.options.projectId+'/databases/(default)/documents/';
      return (await fetch(documents.slice(0,-1)+':commit',{method:'POST',
        headers:{authorization:'Bearer '+token,'content-type':'application/json'},
        body:JSON.stringify({writes:[{delete:prefix+user.path},{delete:prefix+'creditSubscriptions/'+user.id}]})})).status;
    };
    return {user,customer,manage,legacyOrder,sessions,updates,complete,settle,stripe,invoices,
      preflight:async()=>(await fetch(documents+user.path+'/accountChecks/deletion',
        {headers:{authorization:'Bearer '+token}})).status,
      deleteProfile:()=>deleteAsUser(user.path),deleteSlot:()=>deleteAsUser('creditSubscriptions/'+user.id),deleteProfileAndSlot,
      lost:()=>{loseResponse=true;}};
  }
  for (const [plan,credits] of [['month',100],['year',1200]]) {
    await t.test(plan+' bills the advertised EUR total once per paid invoice',async()=>{
      const f=await fixture();
      assert.deepEqual(await f.manage('status'),{status:'none'});
      await assert.rejects(f.manage('start',plan),{code:'failed-precondition'});
      assert.equal(f.sessions.size,0);
      const first=await f.legacyOrder(plan);
      const {sub,invoice}=f.complete();
      const initial=invoice('subscription_create'), renewal=invoice();
      const {confirmedCheckoutDetails}=require('../lib/stripeCheckout');
      const details={...f.sessions.get('cs_0'),payment_status:'paid',invoice:initial.id,amount_total:initial.total,currency:'eur'};
      await assert.rejects(confirmedCheckoutDetails(details,f.user.id),{code:'unavailable'});
      await assert.rejects(confirmedCheckoutDetails(details,'other'),{code:'permission-denied'});
      await Promise.all([f.settle(initial),f.settle(initial)]);
      await f.settle(renewal);await f.settle(initial);
      assert.equal((await confirmedCheckoutDetails(details,f.user.id)).credits,credits*10);
      await assert.rejects(confirmedCheckoutDetails({...details,invoice:'in_not_booked'},f.user.id),{code:'unavailable'});
      const profile=await f.user.get(), receipts=await f.user.collection('transactions').get();
      assert.equal(profile.get('credits'),(13+2*credits)*10);assert.equal(profile.get('creditsPurchased'),20*credits);
      assert.equal(receipts.size,2);
      for (const r of receipts.docs) {
        assert.equal(r.get('invoiceBasis.totalCents'),credits===100?1000:10800);
        assert.equal(r.get('invoiceBasis.dateMs'),1750000000000);assert.equal(r.get('stripeSubscriptionId'),sub.id);
        assert.equal(r.get('stripeInvoiceId'),r.id);assert.equal(r.get('credits'),credits);
      }
      assert.equal((await f.manage('status')).status,'active');
      for (const pending of ['past_due','unpaid','incomplete','paused']) {
        sub.status=pending;
        assert.equal((await f.manage('status')).status,'paymentPending');
        assert.equal((await f.manage('start',plan)).url,undefined);
      }
      sub.status='active';
      await assert.rejects(f.manage('cancel',null,'stale'),{code:'aborted'});
      assert.equal((await f.manage('cancel',null,first.orderId)).status,'ending');
      await f.manage('cancel',null,first.orderId);
      assert.equal(f.updates.length,1);
      assert.equal((await f.manage('start',plan)).status,'ending');
      sub.status='canceled';
      assert.equal((await f.manage('status')).status,'none');
      await assert.rejects(f.manage('start',plan),{code:'failed-precondition'});
      // A retry from the old contract remains bound to its invoice.
      await f.settle(initial);
      assert.equal((await f.user.get()).get('credits'),(13+2*credits)*10);
    });
  }
  await t.test('incomplete, unrelated or mismatched invoices never grant credits',async()=>{
    const f=await fixture();
    const pending=await f.legacyOrder('year');
    assert.equal((await f.manage('cancel',null,pending.orderId)).status,'none');
    await f.legacyOrder('month');
    const {invoice}=f.complete();
    for (const fields of [{status:'open'},{billing_reason:'subscription_update'},{parent:null}]) {
      await f.settle({...invoice(),...fields});
    }
    for (const fields of [{amount_paid:0},{total:1025},{currency:'usd'},{customer:'cus_other'}]) {
      await assert.rejects(f.settle({...invoice(),...fields}));
    }
    const wrong=invoice();
    wrong.parent.subscription_details.subscription='sub_unrelated';
    await assert.rejects(f.settle(wrong));
    const badLine=invoice();badLine.lines.data[0].pricing.price_details.price='price_other';
    await assert.rejects(f.settle(badLine));
    f.customer.metadata.userId='other';
    await assert.rejects(f.manage('status'),{code:'permission-denied'});
    await assert.rejects(f.settle(invoice()),{code:'permission-denied'});
    assert.equal((await f.user.get()).get('credits'),13);
    assert.equal((await f.user.collection('transactions').get()).size,0);
  });
  await t.test('profile locks cover checkout, renewal, scheduled cancellation and a delayed invoice',async()=>{
    const f=await fixture();
    const pending=await f.legacyOrder('month');
    assert.equal(await f.deleteProfile(),403);
    assert.equal(await f.preflight(),403);
    assert.equal(await f.deleteSlot(),403);
    assert.equal(await f.deleteProfileAndSlot(),403);
    assert.equal((await f.manage('cancel',null,pending.orderId)).status,'none');
    const active=await f.legacyOrder('year');
    const {sub,invoice}=f.complete();
    assert.equal(await f.deleteProfile(),403);
    assert.equal((await f.manage('cancel',null,active.orderId)).status,'ending');
    assert.equal(await f.deleteProfile(),403);
    sub.status='canceled';
    const delayed=invoice();
    delayed.status='open';
    f.invoices.push(delayed);
    assert.equal((await f.manage('status')).status,'paymentPending');
    assert.equal(await f.deleteProfile(),403);
    delayed.status='paid';
    assert.equal((await f.manage('status')).status,'none');
    assert.equal((await f.user.get()).get('credits'),12130);
    assert.equal(await f.preflight(),404);
    assert.equal(await f.deleteProfile(),403);
    assert.equal((await f.user.get()).get('credits'),12130);
    assert.equal((await f.user.get()).get('stripeCustomerId'),f.customer.id);
    // Simulate a historical removal by the server, then replay the invoice.
    await f.user.delete();
    await f.settle(delayed);
    assert.equal((await f.user.get()).exists,false);
    assert.equal((await f.user.collection('transactions').get()).size,1);
  });
  await t.test('expired and provider-voided orders allow deletion without cancelling a new contract',async()=>{
    const f=await fixture();
    await f.legacyOrder('month');
    f.sessions.get('cs_0').status='expired';
    assert.equal((await f.manage('status')).status,'none');
    await f.legacyOrder('month');
    const {sub,invoice}=f.complete();
    sub.status='incomplete_expired';
    f.invoices.push({...invoice(),status:'void'});
    assert.equal((await f.manage('status')).status,'none');
    assert.equal(await f.preflight(),404);
    assert.equal(await f.deleteProfile(),403);
    assert.equal((await f.user.get()).get('stripeCustomerId'),f.customer.id);
  });
  await t.test('a profile deletion that wins before reservation creates no Stripe checkout',async()=>{
    const f=await fixture();
    await f.user.delete();
    await assert.rejects(f.manage('start','month'),{code:'failed-precondition'});
    assert.equal(f.sessions.size,0);
    assert.equal((await db.doc('creditSubscriptions/'+f.user.id).get()).exists,false);
  });
  await t.test('legacy missing profiles keep cancellation and a recoverable payment with exact-once credits',async()=>{
    const f=await fixture();
    const active=await f.legacyOrder('month');
    const {invoice}=f.complete(), delayed=invoice();
    await f.user.delete(); // Pre-guard data.
    assert.equal((await f.manage('status')).status,'active');
    assert.equal((await f.manage('cancel',null,active.orderId)).status,'ending');
    const review=db.doc('creditBookingReviews/'+delayed.id);
    for(let retry=0; retry<2; retry++) await assert.rejects(f.settle(delayed),{code:'unavailable'});
    assert.equal((await review.get()).get('reason'),'subscription_profile_unavailable');
    assert.equal((await f.user.get()).exists,false);
    await f.user.set({credits:0,stripeCustomerId:'different_customer'});
    await assert.rejects(f.settle(delayed),{code:'unavailable'});
    assert.equal((await f.user.get()).get('credits'),0);
    await f.user.set({credits:0});
    await Promise.all([f.settle(delayed),f.settle(delayed)]);
    const profile=await f.user.get();
    assert.equal(profile.get('stripeCustomerId'),f.customer.id);
    assert.equal(profile.get('credits'),1000);
    assert.ok((await review.get()).get('resolvedAt'));
  });
});
