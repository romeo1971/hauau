const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const admin=require('firebase-admin');
const {submitLegalDeclaration,manageLegalDeclarations}=require('../lib/legalDeclarations');
const {nextStorageYear,renewalCancellationAt,storagePeriodChanges,manageStorageSubscription,settleStorageYear,settleStorageInvoice,reconcileStorageEnd}=require('../lib/storageSubscription');
const {galleryCapacity,reserveOwnerStorage,reserveHeroReplacement,storageUsage,ownerObjectFinalized,ownerObjectDeleted}=require('../lib/ownerStorage');
const {manageCreditPlan}=require('../lib/creditSubscriptions');
const media=require('../lib/mediaCheckout');
const catalog=require('../lib/campaignCatalog');
const local=/^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||'');
if(local)admin.initializeApp({projectId:'demo-hauau-offers',storageBucket:'demo-hauau-offers.appspot.com'});
after(async()=>{if(local)await admin.app().delete();});

const {manageGalleryStorage}=require('../lib/galleryStorage');
const {galleryMediaUsable}=require('../lib/galleryStorageTier');
const {hash,fileRef}=require('../lib/ownerStorage');

async function galleryFixture(initial) {
  const db=admin.firestore(),uid=randomUUID(),avatar=db.collection('avatars').doc(),usage=db.doc('ownerStorage/'+uid);
  await usage.set({initialized:true,plan:'year',paidUntil:Date.now()+86400000,...initial});
  await avatar.create({userId:uid});
  async function add(id,bytes,tier,owner=avatar) {
    const path='avatars/'+owner.id+'/images/'+id+'.jpg';
    const url='gs://'+admin.storage().bucket().name+'/'+path;
    const row=owner.collection('images').doc(id);
    const object=fileRef(hash(path));
    await row.create({storagePath:path,url,...(tier&&{storageTier:tier,storageTierOwner:uid})});
    await object.create({bytes,path,uid,generation:'1',deleted:false,...(tier&&{storageTier:tier})});
    return {path,row,object,url};
  }
  const call=(data={})=>manageGalleryStorage.run({auth:{uid},data:{action:'status',avatarId:avatar.id,expectedUserId:uid,...data}});
  const assign=(file,currentTier,tier)=>call({action:'assign',collection:'images',mediaId:file.row.id,
    storagePath:file.path,currentTier,tier,bytes:0});
  return {uid,avatar,usage,add,call,assign};
}

test('Personal storage is movable without changing files, including after expiry and renewal',{skip:!local},async()=>{
  const {uid,avatar,usage,add,call,assign}=await galleryFixture({bytes:50e6});
  const photo=await add('first',50e6);
  await avatar.update({avatarImageUrl:photo.url});
  await assert.rejects(call({expectedUserId:'someone-else'}),{code:'permission-denied'});
  await assert.rejects(call({avatarId:'another-avatar'}),{code:'permission-denied'});
  await assert.rejects(assign({...photo,path:'users/'+uid+'/uploads/other'},'basic','premium'),{code:'aborted'});
  const initial=await call();
  assert.equal(initial.basicBytes,50e6);
  assert.equal(initial.premiumLimitBytes,9750e6);
  const moved=await assign(photo,'basic','premium');
  assert.equal(moved.basicBytes,0);
  assert.equal(moved.premiumBytes,50e6);
  assert.equal(moved.items['images/first'].locked,false);
  assert.deepEqual((await avatar.get()).get('storagePremiumUrls'),[photo.url]);
  assert.equal((await assign(photo,'basic','premium')).storageTierRevision,moved.storageTierRevision);
  await usage.update({paidUntil:1});
  assert.equal((await call()).items['images/first'].locked,true);
  assert.equal(await galleryMediaUsable(await photo.row.get()),false);
  await usage.update({paidUntil:Date.now()+86400000});
  assert.equal(await galleryMediaUsable(await photo.row.get()),true);
  await usage.update({paidUntil:1});
  const basic=await assign(photo,'premium','basic');
  assert.equal(basic.basicBytes,50e6);
  assert.equal(basic.premiumBytes,0);
  assert.equal((await photo.row.get()).get('url'),photo.url);
  assert.deepEqual((await avatar.get()).get('storagePremiumUrls'),[]);
  await assert.rejects(assign(photo,'basic','premium'),{code:'failed-precondition'});
  assert.equal(await galleryMediaUsable(await photo.row.get()),true);
  await usage.firestore.doc('accountErasures/'+uid).set({erasePersonalData:true});
  await assert.rejects(call(),{code:'permission-denied'});
});

test('Two moves race for the last Basic space after an 8 GB subscription ends',{skip:!local},async()=>{
  const {usage,add,call,assign}=await galleryFixture({bytes:8e9,premiumBytes:7800e6,paidUntil:1});
  const a=await add('a',40e6,'premium'),b=await add('b',40e6,'premium');
  const results=await Promise.allSettled([a,b].map(file=>assign(file,'premium','basic')));
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(results.find(x=>x.status==='rejected').reason.code,'resource-exhausted');
  const state=await call();
  assert.equal(state.basicBytes,240e6);
  assert.equal(state.premiumBytes,7760e6);
  assert.equal(state.premiumLimitBytes,0);
  const locked=state.items['images/a'].locked?a:b;
  await ownerObjectDeleted.run({data:{bucket:admin.storage().bucket().name,name:locked.path,generation:'1'}});
  const stored=await usage.get();
  assert.equal(stored.get('bytes'),7960e6);
  assert.equal(stored.get('premiumBytes'),7720e6);
});

test('Legacy gallery retains the Basic allowance across avatars and protects deliberate choices',{skip:!local},async()=>{
  const {uid,usage,add,call}=await galleryFixture({bytes:280e6,paidUntil:1});
  const other=usage.firestore.collection('avatars').doc();
  await other.create({userId:uid});
  const a=await add('old',40e6,undefined,other);
  const b=await add('new',40e6);
  const chosen=await add('chosen',40e6,'basic');
  const state=await call();
  assert.equal(state.basicBytes,240e6);
  assert.equal(state.premiumBytes,40e6);
  assert.equal((await chosen.row.get()).get('storageTier'),'basic');
  assert.equal((await b.row.get()).get('storageTier'),'premium');
  assert.equal(await galleryMediaUsable(await a.row.get()),true);
  assert.equal((await call()).storageTierRevision,state.storageTierRevision);
});

test('Subscription errors expose only a customer-facing reason and no Stripe details',{skip:!local},async t=>{
  const uid=randomUUID(),slot=admin.firestore().doc('storageSubscriptions/'+uid);
  await slot.set({orderId:'existing'});
  await slot.collection('orders').doc('existing').set({uid,plan:'month',sessionId:'test',returnBase:'https://checkout.invalid'});
  let failure;
  t.mock.method(media,'getMediaStripe',()=>({checkout:{sessions:{retrieve:async()=>{throw failure;}}}}));
  for(const [type,reason] of [['StripeConnectionError','stripeUnavailable'],['StripeCardError','cardDeclined']]){
    failure=Object.assign(new Error('private-provider-data'),{type,code:'card_declined'});
    await assert.rejects(manageStorageSubscription.run({auth:{uid},data:{action:'status'}}),err=>{
      assert.deepEqual(err.details,{reason});
      assert.ok(!err.message.includes('private-provider-data'));
      return true;
    });
  }
});

test('One user upload shared between avatars moves once, including both profile references',{skip:!local},async()=>{
  const {uid,avatar,usage,assign}=await galleryFixture({bytes:14e6});
  const other=usage.firestore.collection('avatars').doc();
  const path='users/'+uid+'/uploads/example.jpg',url='gs://'+admin.storage().bucket().name+'/'+path;
  const row=avatar.collection('images').doc('profile'),copy=other.collection('images').doc('older');
  await other.create({userId:uid,avatarImageUrl:url});
  await avatar.update({avatarImageUrl:url});
  await row.create({storagePath:path,url});
  await copy.create({url});
  await fileRef(hash(path)).create({uid,path,bytes:14e6,generation:'1'});
  const moved=await assign({row,path},'basic','premium');
  assert.equal(moved.premiumBytes,14e6);
  assert.deepEqual(Object.keys(moved.items),['images/profile']);
  assert.equal((await copy.get()).get('storageTier'),'premium');
  assert.deepEqual((await other.get()).get('storagePremiumUrls'),[url]);
  await usage.update({paidUntil:1});
  assert.equal(await galleryMediaUsable(await copy.get()),false);
  assert.equal((await assign({row,path},'premium','basic')).premiumBytes,0);
  assert.equal(await galleryMediaUsable(await copy.get()),true);
});

test('A delayed upload retains its Premium tier when the same upload lease is renewed',{skip:!local},async()=>{
  const {uid,usage}=await galleryFixture({bytes:250e6});
  const name='users/'+uid+'/uploads/same.jpg',size=20e6;
  const reserve=()=>reserveOwnerStorage.run({auth:{uid},data:{path:name,size}});
  const first=await reserve(),hold=usage.collection('reservations').doc(first.key);
  assert.equal((await reserve()).token,first.token);
  const event={bucket:admin.storage().bucket().name,name,size,generation:'3',
    timeCreated:new Date((await hold.get()).get('issuedAt').toMillis()-1000),metadata:{storageToken:first.token}};
  await ownerObjectFinalized.run({data:event});
  assert.equal((await usage.get()).get('premiumBytes'),size);
  assert.equal((await hold.get()).get('additional'),0);
  await ownerObjectDeleted.run({data:{...event,metadata:{}}});
  assert.equal((await usage.get()).get('premiumBytes'),0);
  assert.equal((await hold.get()).get('additional'),size);
});

test('Premium requests reject a changed login before reading the plan or booking',async()=>{
  for(const action of ['status','start','cancel','cancelSubscription']){
    await assert.rejects(manageStorageSubscription.run({
      auth:{uid:'replacement'},data:{expectedUserId:'first',action,plan:'month'},
    }),{code:'permission-denied'});
  }
});

test('Premium expires at the paid boundary, annual leap day and continuous publication epochs',()=>{
  const first=storagePeriodChanges(null,'month',1000,2000,'sub');
  assert.equal(first.publicationEpoch,1000);
  assert.equal(galleryCapacity(first,1999),5e9);assert.equal(galleryCapacity(first,2000),250e6);
  const next=storagePeriodChanges(first,'month',2000,3000,'sub');
  assert.equal(next.publicationEpoch,1000);assert.equal(storagePeriodChanges(next,'month',1000,2000,'sub'),null);
  assert.equal(storagePeriodChanges(next,'year',3010,5000,'cs').publicationEpoch,3010);
  assert.equal(nextStorageYear(Date.UTC(2028,1,29)),Date.UTC(2029,1,28));
});

test('renewal notice uses the corresponding Berlin calendar day and stops at the paid boundary',()=>{
  const seconds=date=>Date.parse(date)/1000;
  const end=seconds('2029-01-01T00:00:00Z');
  for(const [clicked,stop] of [
    ['2027-01-31T12:00:00+01:00','2027-02-28T23:59:59+01:00'],
    ['2028-01-31T12:00:00+01:00','2028-02-29T23:59:59+01:00'],
    ['2028-02-29T00:15:00+01:00','2028-03-29T23:59:59+02:00'],
    ['2028-09-30T23:59:59+02:00','2028-10-30T23:59:59+01:00'],
    ['2027-12-31T10:00:00+01:00','2028-01-31T23:59:59+01:00'],
  ])assert.equal(renewalCancellationAt(seconds(clicked),end),seconds(stop),clicked);
  const early=seconds('2028-02-15T10:13:00+01:00');
  assert.equal(renewalCancellationAt(seconds('2028-01-31T12:00:00+01:00'),early),early);
});

test('anonymous withdrawal/cancellation accepted once with dated downloadable text; role-gated handling', {skip:!local},async t=>{
  const request=data=>submitLegalDeclaration.run({data,rawRequest:{ip:'127.0.0.1'}});
  const uid='testAdmin',db=admin.firestore();
  t.mock.method(catalog,'campaignRole',async id=>id===uid?'principal':'none');
  for(const kind of ['withdrawal','cancellation']){
    const input={id:randomUUID(),kind,name:'Prüfung',email:'test@example.invalid',contract:'Bestellung Beispiel',receiptChannel:'browser-file',
      ...(kind==='cancellation'&&{extraordinary:true,requestedDate:'2026-12-31',reason:'Vertragsverstoß'})};
    const receipts=await Promise.all([request(input),request(input)]);
    assert.deepEqual(receipts[0],receipts[1]);
    assert.deepEqual(await request({...input,lang:'fr'}),receipts[0]);
    const stored=await db.doc('legalDeclarations/'+input.id).get();
    assert.equal(receipts[0].receivedAt,stored.get('receivedAt').toMillis());
    assert.match(receipts[0].text,/(widerrufe|kündige)/);assert.ok(receipts[0].text.includes(input.contract));
    if(kind==='cancellation')assert.ok(receipts[0].text.includes(input.requestedDate));
    await assert.rejects(request({...input,name:'Anderer Name'}));
    await assert.rejects(manageLegalDeclarations.run({auth:{uid:'other'},data:{action:'list'}}));
    const box=await manageLegalDeclarations.run({auth:{uid},data:{action:'list'}});
    assert.equal(box.items.find(x=>x.id===input.id).text,receipts[0].text);
    const translated=await manageLegalDeclarations.run({auth:{uid},data:{action:'list',lang:'fr'}});
    const text=translated.items.find(x=>x.id===input.id).text;
    assert.ok(text.includes(require('../../assets/lang/fr.json')[kind==='cancellation'?'contract.extraordinaryText':'contract.withdrawText']));
    assert.ok(text.includes(input.contract)&&text.includes(input.name));
    await manageLegalDeclarations.run({auth:{uid},data:{action:'handled',id:input.id}});
    assert.equal((await stored.ref.get()).get('handledBy'),uid);
  }
});

test('separate storage Checkout: legacy one-time years, annual subscriptions and monthly subscriptions stay distinct', {skip:!local},async t=>{
  const db=admin.firestore();
  for(const [plan,withGift,abandon] of [['year',false],['year',true],['annual',false],['month',false],
    ['month',false,true],['annual',false,true]]){
    const annual=plan==='annual',legacy=plan==='year',storedPlan=annual?'year':plan;
    const uid=db.collection('users').doc().id,customer='cus_'+uid;
    const root=db.doc('ownerStorage/'+uid),slot=db.doc('storageSubscriptions/'+uid);
    await root.set({initialized:true,bytes:249999000});
    await db.doc('users/'+uid).set({stripeCustomerId:customer,credits:1000});
    let session, params, checkouts=0;
    const charge={id:'ch_'+uid,paid:true,created:Math.floor(Date.now()/1000),payment_intent:'pi_'+uid};
    const stripe={customers:{retrieve:async()=>({id:customer,metadata:{userId:uid}})},checkout:{sessions:{
      create:async p=>{checkouts++;params=p;const price=p.line_items[0].price_data;session={...p,id:'cs_'+uid,status:'open',payment_status:'unpaid',amount_total:price.unit_amount,currency:'eur',url:'https://checkout.invalid/'};return session;},
      retrieve:async()=>session,list:async function*(){if(session)yield session;}}},paymentIntents:{retrieve:async()=>({id:charge.payment_intent,customer,
        status:'succeeded',latest_charge:charge.id,metadata:session.metadata,amount_received:2388,currency:'eur'})},
      charges:{retrieve:async()=>charge}};
    const mock=t.mock.method(media,'getMediaStripe',()=>stripe);
    const cfg=t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
    const origin='http://localhost:8080';
    const call=(action,requestedPlan=plan)=>manageStorageSubscription.run({auth:{uid},
      rawRequest:{get:key=>key==='origin'?origin:undefined},data:{action,plan:requestedPlan,origin}});
    await assert.rejects(manageCreditPlan(stripe,uid,'start',storedPlan));
    const guard=db.doc('creditPackageOrders/'+uid);
    await guard.set({deletionUntil:Date.now()+60000});
    await assert.rejects(call('start'),{code:'failed-precondition'});
    assert.equal((await slot.get()).exists,false);
    assert.equal(session,undefined);
    await guard.delete();
    if(legacy){
      // Old clients never consented to auto-renewal. Only an existing one-time order may resume.
      await assert.rejects(call('start'),{code:'failed-precondition'});
      assert.equal((await slot.get()).exists,false);
      assert.equal((await slot.collection('orders').get()).empty,true);
      const previous=slot.collection('orders').doc();
      await previous.create({uid,plan:'year',customer,started:charge.created,returnBase:'https://checkout.invalid'});
      await slot.create({orderId:previous.id});
      await assert.rejects(call('start','annual'),{code:'failed-precondition'});
      assert.equal(checkouts,0);
    }
    const order=await call('start');
    assert.equal(order.status,'open');
    assert.equal(order.plan,storedPlan);
    assert.equal(order.oneTimeYear===true,legacy);
    const saved=await slot.collection('orders').doc(order.orderId).get();
    assert.equal(saved.get('plan'),storedPlan);
    assert.equal(saved.get('annualSubscription')===true,annual);
    assert.equal(params.expires_at,saved.get('started')+24*3600);
    if(abandon){
      // Recover a lost create response by lookup only. Opening the picker cannot create a checkout.
      await saved.ref.update({sessionId:admin.firestore.FieldValue.delete()});
      const created=session;
      session=null;
      await assert.rejects(call('status'),{code:'unavailable'});
      assert.equal((await slot.get()).get('orderId'),order.orderId);
      assert.equal(checkouts,1);
      session=created;
    }
    const open=await call('status');
    assert.equal(checkouts,1);
    assert.equal(open.status,'open');
    assert.equal(open.orderId,order.orderId);
    assert.equal(open.oneTimeYear===true,legacy);
    assert.equal(open.limitBytes,open.basicBytes);
    assert.equal(open.url,undefined);
    if(annual||legacy){
      await assert.rejects(call('start',annual?'year':'annual'),{code:'failed-precondition'});
    }
    assert.equal(order.returnOrigin,new URL(params.success_url).origin);
    assert.equal(new URL(params.success_url).hash,legacy?'#/payment-overview':'#/subscription');
    assert.equal(params.cancel_url,legacy?params.success_url:origin+'/?premium_cancel='+order.orderId+'#/subscription');
    assert.equal(order.basicBytes,250_000_000);
    if(!legacy){
      const price=params.line_items[0].price_data;
      assert.equal(price.product_data.name,annual?'hauau Premium · 10 GB Gesamtspeicher':'hauau Premium · 5 GB Gesamtspeicher');
      assert.equal(price.recurring.interval,storedPlan);
    }
    const resumed=await call('start');
    assert.equal(resumed.returnOrigin,order.returnOrigin);
    assert.equal(resumed.orderId,order.orderId);
    assert.equal(checkouts,1);
    assert.equal(params.mode,legacy?'payment':'subscription');
    if(abandon){
      const abort=(id,expectedUserId=uid)=>manageStorageSubscription.run({auth:{uid},
        data:{action:'cancel',orderId:id,expectedUserId}});
      const id=new URL(params.cancel_url).searchParams.get('premium_cancel');
      let attempts=0;
      stripe.checkout.sessions.expire=async key=>{
        assert.equal(key,session.id);
        attempts++;
        if(attempts===1)throw {type:'StripeConnectionError'};
        session.status='expired';
        if(annual)throw {type:'StripeConnectionError'}; // Stripe committed, reply lost.
        return session;
      };
      await assert.rejects(abort(id,'another'),{code:'permission-denied'});
      await assert.rejects(abort('stale'),{code:'failed-precondition'});
      assert.equal(attempts,0);
      await assert.rejects(abort(id),{code:'unavailable'});
      assert.equal((await call('status')).status,'open');
      const basic=await abort(id);
      assert.equal(basic.status,'none');
      assert.equal(basic.limitBytes,250_000_000);
      assert.equal((await slot.get()).exists,false);
      assert.equal((await saved.ref.get()).exists,false);
      assert.equal((await abort(id)).status,'none');
      assert.equal(attempts,2);
      assert.equal(checkouts,1);
      const next=await call('start');
      assert.notEqual(next.orderId,id);
      await assert.rejects(abort(id),{code:'failed-precondition'});
      assert.equal((await call('status')).orderId,next.orderId);
      assert.equal(attempts,2);

      // Closing the Stripe tab without returning still has a final cleanup path.
      const draft=slot.collection('orders').doc(next.orderId);
      if(annual)await draft.collection('invoices').doc('protected').create({amount:2388});
      session.status='expired';
      const expiry={type:'checkout.session.expired',data:{object:{...session,object:'checkout.session'}}};
      await reconcileStorageEnd(stripe,expiry);
      await reconcileStorageEnd(stripe,expiry);
      assert.equal((await slot.get()).exists,false);
      assert.equal((await draft.get()).exists,annual);
      if(annual)assert.equal((await draft.collection('invoices').doc('protected').get()).exists,true);
      mock.mock.restore();cfg.mock.restore();
      continue;
    }
    session.status='complete';session.payment_status='paid';
    if(legacy){
      assert.equal(params.subscription_data,undefined);assert.equal(params.line_items[0].price_data.recurring,undefined);
      session.payment_intent=charge.payment_intent;
      await Promise.all([settleStorageYear(stripe,session),settleStorageYear(stripe,session)]);
      const status=await call('status');assert.equal(status.status,'ending');assert.equal(status.limitBytes,10e9);
      assert.equal(status.oneTimeYear,true);
      assert.equal(status.periodEnd*1000,nextStorageYear(charge.created*1000));
      assert.equal((await db.doc('users/'+uid).get()).get('credits'),1000);
      assert.equal((await call('accountDeletion')).status,'none');
      assert.equal((await slot.get()).get('accountDeletionReady'),true);
      const {premiumGiftPeriod}=require('../lib/premiumGift');
      const gift=withGift?premiumGiftPeriod((await root.get()).data(),2,Date.now()).entitlement:null;
      if(gift)await root.set(gift,{merge:true});
      Object.assign(charge,{refunded:true,metadata:session.metadata,customer,object:'charge'});
      await reconcileStorageEnd(stripe,{type:'charge.refunded',created:charge.created,data:{object:charge}});
      assert.equal((await call('status')).status,'none');
      assert.equal((await call('status')).giftUntil,gift?.giftUntil);
      const afterRefund=(await root.get()).data();
      assert.equal(galleryCapacity(afterRefund),withGift?5e9:250e6);
      if(gift){
        assert.equal(afterRefund.paidUntil,gift.giftUntil);
        assert.equal(galleryCapacity(afterRefund,gift.giftUntil),250e6);
      }
    }else{
      const amount=annual?2388:199;
      assert.equal(params.payment_intent_data,undefined);
      assert.equal(params.line_items[0].price_data.unit_amount,amount);
      assert.deepEqual(params.line_items[0].price_data.recurring,{interval:storedPlan});
      session.subscription='sub_'+uid;
      const {metadata}=params.subscription_data;
      const invoice=(start,end,id,reason)=>({id,status:'paid',billing_reason:reason,currency:'eur',customer,amount_paid:amount,total:amount,
        parent:{subscription_details:{subscription:session.subscription,metadata}},lines:{has_more:false,data:[{amount,quantity:1,period:{start,end}}]}});
      const start=annual?charge.created:1000,end=annual?nextStorageYear(start*1000)/1000:4000;
      const initial=invoice(start,annual?end:2000,'initial','subscription_create');
      await settleStorageInvoice(stripe,initial);
      if(annual){
        await settleStorageInvoice(stripe,initial);
        const usage=await root.get();
        assert.equal(usage.get('subscriptionId'),session.subscription);
        assert.equal(usage.get('billingUntil'),end*1000);
        const receipt=await saved.ref.collection('invoices').doc(initial.id).get();
        assert.equal(receipt.get('plan'),'year');
        assert.equal(receipt.get('amount'),amount);
        assert.equal((await db.doc('users/'+uid).get()).get('credits'),1000);
      }else{
        await settleStorageInvoice(stripe,invoice(2000,3000,'renewal','subscription_cycle'));
        assert.equal((await root.get()).get('publicationEpoch'),1000000);
        await settleStorageInvoice(stripe,invoice(3010,4000,'again','subscription_cycle'));
        assert.equal((await root.get()).get('publicationEpoch'),3010000);
      }
      let updates=0;
      const current={id:session.subscription,customer,metadata,status:'active',cancel_at_period_end:false,
        start_date:start,...(annual&&{latest_invoice:initial}),
        items:{data:[{current_period_start:annual?start:3010,current_period_end:end}]}};
      stripe.subscriptions={retrieve:async()=>current,update:async(id,change)=>{
        assert.equal(id,session.subscription);
        assert.deepEqual(change,{cancel_at_period_end:true});
        updates++;
        return Object.assign(current,change);
      }};
      const cancel=(action,orderId=order.orderId)=>manageStorageSubscription.run({auth:{uid},data:{action,orderId}});
      assert.equal((await cancel('cancel')).status,'active');
      // Payment wins between retrieval and the explicit Stripe return.
      let firstRead=true;
      stripe.checkout.sessions.retrieve=async()=>{
        if(!firstRead)return session;
        firstRead=false;
        return {...session,status:'open',payment_status:'unpaid',subscription:null};
      };
      stripe.checkout.sessions.expire=async()=>{throw {type:'StripeInvalidRequestError'};};
      assert.equal((await cancel('cancel')).status,'active');
      assert.equal((await slot.get()).get('orderId'),order.orderId);
      assert.equal((await saved.ref.get()).exists,true);
      await assert.rejects(cancel('cancelSubscription','stale'),{code:'failed-precondition'});
      assert.equal(updates,0);
      const ending=await cancel('cancelSubscription');
      assert.equal(ending.status,'ending');
      assert.equal((await cancel('cancelSubscription')).status,'ending');
      assert.equal(updates,1);
      if(annual){
        assert.notEqual(ending.oneTimeYear,true);
        assert.equal(ending.periodEnd,end);
        assert.equal(ending.limitBytes,10e9);
        await assert.rejects(call('start','year'),{code:'failed-precondition'});
        assert.equal((await call('status')).status,'ending');
        assert.equal((await saved.ref.collection('invoices').get()).size,1);
      }
    }
    assert.equal(checkouts,1);
    assert.equal((await slot.collection('orders').get()).size,1);
    mock.mock.restore();cfg.mock.restore();
  }
});

for(const scenario of ['paid','lost Stripe response','payment pending','paid year ends first']){
test('renewed Premium schedules notice and credits only unused paid time after termination: '+scenario, {skip:!local},async t=>{
  const db=admin.firestore(),uid=db.collection('users').doc().id,customer='cus_'+uid;
  const slot=db.doc('storageSubscriptions/'+uid),order=slot.collection('orders').doc();
  const id='sub_'+uid,invoiceId='in_'+uid,sessionId='cs_'+uid;
  const metadata={type:'storage_subscription',userId:uid,orderId:order.id,plan:'year'};
  const session={id:sessionId,mode:'subscription',status:'complete',customer,client_reference_id:uid,metadata,
    amount_total:2388,currency:'eur',subscription:id};
  const short=scenario==='paid year ends first';
  const start=Date.parse(short?'2027-02-15T10:13:00Z':'2027-06-30T22:59:59Z')/1000;
  const end=Date.parse(short?'2028-02-15T10:13:00Z':'2028-06-30T22:59:59Z')/1000;
  const stop=short?end:Date.parse('2028-02-29T23:59:59+01:00')/1000;
  // 122 unused days of a paid 366-day year.
  const refund=short?0:796;
  let now=Date.parse('2028-01-31T12:00:00+01:00')/1000;
  t.mock.method(Date,'now',()=>now*1000);
  const invoice={id:invoiceId,status:'paid',billing_reason:'subscription_cycle',customer,currency:'eur',
    parent:{subscription_details:{subscription:id,metadata}},amount_paid:2388,total:2388,
    lines:{has_more:false,data:[{amount:2388,quantity:1,period:{start,end}}]}};
  const sub={object:'subscription',id,customer,metadata,status:'active',latest_invoice:invoice,cancel_at:null,cancel_at_period_end:false,
    items:{data:[{current_period_start:start,current_period_end:end}]}};
  const pending=scenario==='payment pending';
  if(pending)Object.assign(invoice,{status:'open',amount_paid:0,amount_remaining:2388});
  const notes=[];
  let updates=0,credits=0;
  const stripe={
    checkout:{sessions:{retrieve:async()=>session}},
    subscriptions:{retrieve:async()=>sub,update:async(key,params,options)=>{
      assert.equal(key,id);
      assert.deepEqual(params,short?{cancel_at_period_end:true}:{cancel_at:stop,proration_behavior:'none'});
      assert.ok(options.idempotencyKey);
      updates++;
      return Object.assign(sub,params);
    }},
    creditNotes:{
      list:async function*({invoice}){assert.equal(invoice,invoiceId);yield* notes;},
      create:async(params,options)=>{
        credits++;
        assert.equal(params.invoice,invoiceId);
        assert.equal(sub.status,'canceled');
        assert.equal(invoice.status,'paid');
        assert.equal(params.amount,refund);
        assert.equal(params.refund_amount,refund);
        assert.equal(options.idempotencyKey,'storage-renewal-refund-'+invoiceId);
        notes.push({...params,id:'cn_'+uid,status:'issued',refunds:[{refund:'re_'+uid}]});
        if(scenario==='lost Stripe response')throw Error('lost Stripe response');
        return notes[0];
      },
    },
  };
  t.mock.method(media,'getMediaStripe',()=>stripe);
  await slot.create({orderId:order.id});
  await order.create({uid,customer,plan:'year',annualSubscription:true,sessionId,returnBase:'https://checkout.invalid'});
  const entitlement=db.doc('ownerStorage/'+uid);
  await entitlement.create({initialized:true,bytes:0});
  const call=(action,renewedYear=false)=>manageStorageSubscription.run({
    auth:{uid},data:{action,expectedUserId:uid,orderId:order.id,renewedYear},
  });
  assert.equal((await call('status')).renewedYear,true);
  assert.equal((await call('accountDeletion')).status,pending?'paymentPending':'active');
  assert.notEqual((await slot.get()).get('accountDeletionReady'),true);
  await assert.rejects(call('cancelSubscription'),{code:'failed-precondition'});
  assert.equal(updates,0);
  assert.equal(await settleStorageYear(stripe,session),undefined);
  for(const action of ['cancelSubscription','status','cancelSubscription']){
    const result=await call(action,true);
    assert.equal(result.status,'ending');
    assert.equal(result.periodEnd,stop);
    assert.equal(updates,1);
    assert.equal(credits,0);
    if(!pending)assert.equal(result.limitBytes,10e9);
    now+=86400;
  }
  assert.equal((await slot.get()).get('orderId'),order.id);
  if(!pending)assert.equal(galleryCapacity((await entitlement.get()).data(),stop*1000-1),10e9);
  now=stop+5;
  Object.assign(sub,{status:'canceled',ended_at:stop});
  const event={type:'customer.subscription.deleted',created:now,data:{object:sub}};
  if(scenario==='lost Stripe response'){
    await assert.rejects(reconcileStorageEnd(stripe,event),/lost Stripe response/);
    assert.equal(credits,1);
  }
  await reconcileStorageEnd(stripe,event);
  assert.equal((await call('status')).status,'none');
  if(pending){
    assert.equal(credits,0);
    Object.assign(invoice,{status:'paid',amount_paid:2388,amount_remaining:0});
    await settleStorageInvoice(stripe,invoice);
  }
  const receipt=await order.collection('invoices').doc(invoiceId).get();
  assert.equal(receipt.get('amount'),2388);
  assert.equal(receipt.get('refundAmount'),short?undefined:refund);
  assert.equal(receipt.get('refundId'),short?undefined:'re_'+uid);
  assert.equal(receipt.get('creditNoteId'),short?undefined:'cn_'+uid);
  assert.equal((await entitlement.get()).get('billingUntil'),stop*1000);
  assert.equal(galleryCapacity((await entitlement.get()).data(),stop*1000),250e6);
  await slot.set({orderId:'replacement'});
  await reconcileStorageEnd(stripe,event);
  await settleStorageInvoice(stripe,invoice);
  assert.equal((await slot.get()).get('orderId'),'replacement');
  assert.equal((await entitlement.get()).get('billingUntil'),stop*1000);
  assert.equal(credits,short?0:1);
  assert.equal(updates,1);
});
}

test('concurrent uploads cannot both take the last space on an existing free gallery', {skip:!local},async()=>{
  const db=admin.firestore(),uid=db.collection('users').doc().id;
  await db.doc('ownerStorage/'+uid).set({initialized:true,bytes:250e6-100});
  const reserve=path=>reserveOwnerStorage.run({auth:{uid},data:{path:'users/'+uid+'/uploads/'+path,size:90}});
  const results=await Promise.allSettled([reserve('a'),reserve('b')]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(results.find(x=>x.status==='rejected').reason.code,'resource-exhausted');
});

test('delete before finalize frees the matching hold without counting the deleted bytes again',{skip:!local},async()=>{
  const db=admin.firestore(),size=90,bytes=250e6-size,bucket=admin.storage().bucket().name;
  for(const withProof of [true,false]){
    const uid=db.collection('users').doc().id,root=db.doc('ownerStorage/'+uid);
    await root.set({initialized:true,bytes});
    const name='users/'+uid+'/uploads/first';
    const reserve=path=>reserveOwnerStorage.run({auth:{uid},data:{path,size}});
    const permit=await reserve(name),hold=root.collection('reservations').doc(permit.key);
    const data={bucket,name,size,generation:'9007199254740993',metadata:{storageToken:permit.token}};
    await ownerObjectDeleted.run({data:withProof?data:{bucket,name,generation:data.generation}});
    const object=db.doc('ownerStorageObjects/'+permit.key);
    assert.equal((await object.get()).get('path'),undefined);
    if(!withProof){
      await ownerObjectFinalized.run({data:{...data,metadata:{storageToken:'wrong'}}});
      await ownerObjectFinalized.run({data:{...data,size:size-1}});
      assert.equal((await hold.get()).exists,true);
      await assert.rejects(reserve(name+'-next'),{code:'resource-exhausted'});
      await ownerObjectFinalized.run({data});
    }
    assert.equal((await hold.get()).exists,false);
    await reserve(name+'-next');
    await object.update({path:name}); // Replay against a historical tombstone.
    await ownerObjectDeleted.run({data});
    await ownerObjectFinalized.run({data});
    assert.equal((await root.get()).get('bytes'),bytes);
    const deleted=await object.get();
    assert.equal(deleted.get('deleted'),true);
    assert.equal(deleted.get('path'),undefined);
  }
});

test('late events cannot consume a renewed hold at the same path even with the same token and size',{skip:!local},async()=>{
  const db=admin.firestore(),uid=db.collection('users').doc().id,root=db.doc('ownerStorage/'+uid);
  await root.set({initialized:true,bytes:0});
  const name='users/'+uid+'/uploads/same',size=90,bucket=admin.storage().bucket().name;
  const reserve=()=>reserveOwnerStorage.run({auth:{uid},data:{path:name,size}});
  const first=await reserve(),hold=root.collection('reservations').doc(first.key);
  const data={bucket,name,size,generation:'9007199254740992',metadata:{storageToken:first.token}};
  await ownerObjectDeleted.run({data:{...data,metadata:{}}});
  const second=await reserve();
  assert.equal(second.token,first.token);
  await ownerObjectFinalized.run({data});
  await ownerObjectDeleted.run({data});
  assert.equal((await hold.get()).exists,true);
  const issued=(await hold.get()).get('issuedAt').toMillis();
  const delayed={...data,generation:'9007199254740993',timeCreated:new Date(issued-1000).toISOString()};
  await ownerObjectDeleted.run({data:delayed});
  await ownerObjectFinalized.run({data:delayed});
  assert.equal((await hold.get()).exists,true);
  const undated={...data,generation:'9007199254740994'};
  await ownerObjectDeleted.run({data:undated});
  await ownerObjectFinalized.run({data:undated});
  assert.equal((await hold.get()).exists,true);
  const fresh={...data,generation:'9007199254740995',timeCreated:new Date(issued+1000)};
  await ownerObjectFinalized.run({data:fresh});
  assert.equal((await hold.get()).exists,false);
  await ownerObjectDeleted.run({data});
  await ownerObjectFinalized.run({data});
  assert.equal((await db.doc('ownerStorageObjects/'+first.key).get()).get('path'),name);
  assert.equal((await root.get()).get('bytes'),size);
  await ownerObjectDeleted.run({data:fresh});
  assert.equal((await db.doc('ownerStorageObjects/'+first.key).get()).get('path'),undefined);
  assert.equal((await root.get()).get('bytes'),0);
});

test('a same-size Hero conversion keeps its hold through late source events',{skip:!local},async()=>{
  const db=admin.firestore(),uid=db.collection('users').doc().id,root=db.doc('ownerStorage/'+uid);
  const avatar=db.collection('avatars').doc(),size=90,name=avatar.path+'/videos/hero.mp4';
  await root.set({initialized:true,bytes:0});
  await avatar.set({userId:uid});
  const {key,token}=await reserveOwnerStorage.run({auth:{uid},data:{path:name,size}});
  const hold=root.collection('reservations').doc(key);
  await db.runTransaction(tx=>reserveHeroReplacement(tx,uid,name,size,token));
  const data={bucket:admin.storage().bucket().name,name,size,generation:'101',metadata:{storageToken:token}};
  await ownerObjectFinalized.run({data});
  await ownerObjectDeleted.run({data});
  assert.equal((await hold.get()).exists,true);
  const converted={...data,generation:'102',metadata:{storageToken:token,heroSourceMd5:'source'}};
  await ownerObjectDeleted.run({data:converted});
  await ownerObjectFinalized.run({data:converted});
  assert.equal((await hold.get()).exists,false);
  assert.equal((await root.get()).get('bytes'),0);
});

test('Storage Rules accept a bound permit, reject absent/wrong ones; inventory, finalize and delete count once', {
  skip:!local || !/^127\.0\.0\.1:\d+$/.test(process.env.FIREBASE_STORAGE_EMULATOR_HOST||'')
}, async()=>{
  const db=admin.firestore(),uid=db.collection('users').doc().id,avatar=db.collection('avatars').doc();
  await avatar.set({id:avatar.id,userId:uid});
  const bucket=admin.storage().bucket(), persisted=bucket.file(avatar.path+'/images/existing.jpg');
  await persisted.save(Buffer.from('12345'));
  assert.equal((await storageUsage(uid)).get('bytes'),5);
  const project=admin.app().options.projectId;
  const token=require('@firebase/util').createMockUserToken({sub:uid},project);
  const path=avatar.path+'/images/new.jpg', data=Buffer.from('abcd');
  const reserve=await reserveOwnerStorage.run({auth:{uid},data:{path,size:data.length}});
  const withPermit={storageKey:reserve.key,storageToken:reserve.token,storageOwner:uid};
  async function upload(custom,target=path,type='image/jpeg'){
    const boundary='hauau-test',meta=JSON.stringify({name:target,contentType:type,metadata:custom});
    const body='--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+meta+
      '\r\n--'+boundary+'\r\nContent-Type: '+type+'\r\n\r\n'+data+'\r\n--'+boundary+'--\r\n';
    const response=await fetch('http://'+process.env.FIREBASE_STORAGE_EMULATOR_HOST+'/v0/b/'+bucket.name+'/o?name='+encodeURIComponent(target),
      {method:'POST',headers:{authorization:'Firebase '+token,'x-goog-upload-protocol':'multipart','content-type':'multipart/related; boundary='+boundary},body});
    return response.status;
  }
  const profile='users/'+uid+'/images/profileImage/';
  assert.equal(await upload({},profile+'invalid.jpg','text/plain'),403);
  assert.equal(await upload({profileUpload:'pending-v1'},profile+'photo.jpg'),200);
  const moment='users/'+uid+'/moments/'+avatar.id+'/';
  assert.equal(await upload({},moment+'verified/receipt'),403);
  assert.equal(await upload({},moment+'personal.jpg'),200);
  assert.equal(await upload({},moment+'personal.jpg'),403);
  const original=moment+'server-original.jpg';
  await bucket.file(original).save(data);
  const read=async name=>(await fetch('http://'+process.env.FIREBASE_STORAGE_EMULATOR_HOST+'/v0/b/'+bucket.name+
    '/o/'+encodeURIComponent(name)+'?alt=media',{headers:{authorization:'Firebase '+token}})).status;
  assert.equal(await read(original),200);
  await bucket.file(original).setMetadata({metadata:{hauauAccessRevoked:'true'}});
  assert.equal(await read(original),403);
  assert.equal(await read(moment+'personal.jpg'),200);
  assert.equal(await upload({}),403);
  assert.equal(await upload({...withPermit,storageToken:'different'}),403);
  assert.equal(await upload(withPermit),200);
  const [m]=await bucket.file(path).getMetadata();
  const event={data:{bucket:bucket.name,name:path,generation:m.generation,size:m.size,metadata:withPermit}};
  await ownerObjectFinalized.run(event);await ownerObjectFinalized.run(event);
  assert.equal((await storageUsage(uid)).get('bytes'),9);
  await ownerObjectDeleted.run(event);await ownerObjectFinalized.run(event);
  assert.equal((await storageUsage(uid)).get('bytes'),5);
});
