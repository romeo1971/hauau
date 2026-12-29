const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const admin=require('firebase-admin');
const {submitLegalDeclaration,manageLegalDeclarations}=require('../lib/legalDeclarations');
const {nextStorageYear,storagePeriodChanges,manageStorageSubscription,settleStorageYear,settleStorageInvoice,reconcileStorageEnd}=require('../lib/storageSubscription');
const {galleryCapacity,reserveOwnerStorage,reserveHeroReplacement,storageUsage,ownerObjectFinalized,ownerObjectDeleted}=require('../lib/ownerStorage');
const {manageCreditPlan}=require('../lib/creditSubscriptions');
const media=require('../lib/mediaCheckout');
const catalog=require('../lib/campaignCatalog');
const local=/^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||'');
if(local)admin.initializeApp({projectId:'demo-hauau-offers',storageBucket:'demo-hauau-offers.appspot.com'});
after(async()=>{if(local)await admin.app().delete();});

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

test('separate storage Checkout: annual payment never creates a subscription, monthly paid invoice extends storage only', {skip:!local},async t=>{
  const db=admin.firestore();
  for(const [plan,withGift] of [['year',false],['year',true],['month',false]]){
    const uid=db.collection('users').doc().id,customer='cus_'+uid;
    const root=db.doc('ownerStorage/'+uid);
    await root.set({initialized:true,bytes:249999000});
    await db.doc('users/'+uid).set({stripeCustomerId:customer,credits:1000});
    let session, params;
    const charge={id:'ch_'+uid,paid:true,created:Math.floor(Date.now()/1000),payment_intent:'pi_'+uid};
    const stripe={customers:{retrieve:async()=>({id:customer,metadata:{userId:uid}})},checkout:{sessions:{
      create:async p=>{params=p;const price=p.line_items[0].price_data;session={...p,id:'cs_'+uid,status:'open',amount_total:price.unit_amount,currency:'eur',url:'https://checkout.invalid/'};return session;},
      retrieve:async()=>session}},paymentIntents:{retrieve:async()=>({id:charge.payment_intent,customer,
        status:'succeeded',latest_charge:charge.id,metadata:session.metadata,amount_received:2388,currency:'eur'})},
      charges:{retrieve:async()=>charge}};
    const mock=t.mock.method(media,'getMediaStripe',()=>stripe);
    const cfg=t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
    const call=action=>manageStorageSubscription.run({auth:{uid},data:{action,plan}});
    await assert.rejects(manageCreditPlan(stripe,uid,'start',plan));
    const guard=db.doc('creditPackageOrders/'+uid);
    await guard.set({deletionUntil:Date.now()+60000});
    await assert.rejects(call('start'),{code:'failed-precondition'});
    assert.equal((await db.doc('storageSubscriptions/'+uid).get()).exists,false);
    assert.equal(session,undefined);
    await guard.delete();
    const order=await call('start');
    assert.equal(order.status,'open');
    assert.equal(order.returnOrigin,new URL(params.success_url).origin);
    assert.equal(params.cancel_url,params.success_url);
    assert.equal((await call('start')).returnOrigin,order.returnOrigin);
    assert.equal(params.mode,plan==='year'?'payment':'subscription');
    session.status='complete';session.payment_status='paid';
    if(plan==='year'){
      assert.equal(params.subscription_data,undefined);assert.equal(params.line_items[0].price_data.recurring,undefined);
      session.payment_intent=charge.payment_intent;
      await Promise.all([settleStorageYear(stripe,session),settleStorageYear(stripe,session)]);
      const status=await call('status');assert.equal(status.status,'ending');assert.equal(status.limitBytes,10e9);
      assert.equal(status.periodEnd*1000,nextStorageYear(charge.created*1000));
      assert.equal((await db.doc('users/'+uid).get()).get('credits'),1000);
      assert.equal((await call('accountDeletion')).status,'none');
      assert.equal((await db.doc('storageSubscriptions/'+uid).get()).get('accountDeletionReady'),true);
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
      assert.deepEqual(params.line_items[0].price_data.recurring,{interval:'month'});
      session.subscription='sub_'+uid;
      const invoice=(start,end,id,reason)=>({id,status:'paid',billing_reason:reason,currency:'eur',customer,amount_paid:199,total:199,
        parent:{subscription_details:{subscription:session.subscription,metadata:session.metadata}},lines:{has_more:false,data:[{amount:199,quantity:1,period:{start,end}}]}});
      await settleStorageInvoice(stripe,invoice(1000,2000,'initial','subscription_create'));
      await settleStorageInvoice(stripe,invoice(2000,3000,'renewal','subscription_cycle'));
      assert.equal((await root.get()).get('publicationEpoch'),1000000);
      await settleStorageInvoice(stripe,invoice(3010,4000,'again','subscription_cycle'));
      assert.equal((await root.get()).get('publicationEpoch'),3010000);
      let updates=0;
      const current={customer,metadata:session.metadata,status:'active',cancel_at_period_end:false,
        items:{data:[{current_period_end:4000}]}};
      stripe.subscriptions={retrieve:async()=>current,update:async(id,change)=>{
        assert.equal(id,session.subscription);
        assert.deepEqual(change,{cancel_at_period_end:true});
        updates++;
        return Object.assign(current,change);
      }};
      const cancel=(action,orderId=order.orderId)=>manageStorageSubscription.run({auth:{uid},data:{action,orderId}});
      assert.equal((await cancel('cancel')).status,'active');
      await assert.rejects(cancel('cancelSubscription','stale'),{code:'failed-precondition'});
      assert.equal(updates,0);
      assert.equal((await cancel('cancelSubscription')).status,'ending');
      assert.equal((await cancel('cancelSubscription')).status,'ending');
      assert.equal(updates,1);
    }
    mock.mock.restore();cfg.mock.restore();
  }
});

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
