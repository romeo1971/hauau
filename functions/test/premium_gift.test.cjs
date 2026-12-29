const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const admin=require('firebase-admin');
const {premiumGiftPeriod}=require('../lib/premiumGift');
const {manageStorageSubscription,storagePeriodChanges}=require('../lib/storageSubscription');
const {galleryCapacity}=require('../lib/ownerStorage');
const {promotionAction}=require('../lib/promotions');
const {privateChatDeadline}=require('../lib/avatarPublication');

test('Premium gift months clamp to the last calendar day and retain the annual quota only for paid time',()=>{
  const start=Date.UTC(2028,0,31,17),feb=Date.UTC(2028,1,29,17);
  const gift=premiumGiftPeriod({plan:'year',paidUntil:start,publicationEpoch:25},1,start-100).entitlement;
  assert.equal(gift.paidUntil,feb);
  assert.equal(gift.publicationEpoch,25);
  assert.equal(galleryCapacity(gift,start-1),10e9);
  assert.equal(galleryCapacity(gift,start),5e9);
  assert.equal(galleryCapacity(gift,feb),250e6);
  const renewal=storagePeriodChanges(gift,'month',start,start+1000,'renewed');
  assert.equal(renewal.billingUntil,start+1000);
  assert.equal(renewal.paidUntil,feb);
  assert.throws(()=>premiumGiftPeriod(undefined,Number.MAX_SAFE_INTEGER,start));
});

test('admin gifts support 31 days, 24 weeks and 12 calendar months',()=>{
  const start=Date.UTC(2028,0,31,17),now=start-1000;
  for(const [unit,max,end] of [
    ['days',31,Date.UTC(2028,2,2,17)],
    ['weeks',24,Date.UTC(2028,6,17,17)],
    ['months',12,Date.UTC(2029,0,31,17)],
  ]){
    const gift=premiumGiftPeriod({paidUntil:start},max,now,unit);
    assert.equal(gift.start,start);
    assert.equal(gift.entitlement.paidUntil,end);
    assert.equal(premiumGiftPeriod({paidUntil:now-1},1,now,unit).start,now);
    for(const invalid of [0,1.5,max+1]){
      assert.throws(()=>premiumGiftPeriod(undefined,invalid,now,unit),{code:'invalid-argument'});
    }
  }
});

const local=/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||'');
if(local)admin.initializeApp({projectId:'demo-premium-'+Date.now().toString(36)});
after(async()=>{if(local)await admin.app().delete();});

test('only the verified bound principal can grant registered members Premium, atomically and once per booking', {skip:!local},async t=>{
  const db=admin.firestore(),auth=admin.auth(),email='member@example.test';
  const member=db.collection('users').doc(),owner=db.doc('ownerStorage/'+member.id);
  const root='struppilog@gmail.com', users={
    principal:{email:root,emailVerified:true},replacement:{email:root,emailVerified:true},
    unverified:{email:root,emailVerified:false},assistant:{email:'other@example.test',emailVerified:true},
  };
  t.mock.method(auth,'getUser',async id=>users[id]);
  t.mock.method(auth,'getUserByEmail',async address=>{
    if(address==='role-change@example.test'){
      await db.doc('campaignSettings/principal').set({uid:'replacement'});
      return {uid:member.id,email:address,emailVerified:true};
    }
    if(address===email)return {uid:member.id};
    if(address==='reassigned@example.test')return {uid:recipient};
    if(address==='disabled@example.test')return {uid:member.id,disabled:true};
    throw Object.assign(Error(),{code:'auth/user-not-found'});
  });
  let recipient=member.id;
  const input={action:'giftCredits',operation:'premium',email,months:2,credits:0,id:randomUUID()};
  const call=(uid,data=input)=>promotionAction.run({auth:uid?{uid}:undefined,data});
  await Promise.all([db.doc('campaignSettings/principal').set({uid:'principal'}),db.doc('campaignAdmins/assistant').set({}),
    member.set({credits:123}),owner.set({initialized:true,bytes:17})]);
  for(const uid of [undefined,'unverified','replacement','assistant'])await assert.rejects(call(uid));
  for(const months of [0,-1,1.5,'1'])await assert.rejects(call('principal',{...input,months}),{code:'invalid-argument'});
  await assert.rejects(call('principal',{...input,email:'unknown@example.test'}),{code:'not-found'});
  await assert.rejects(call('principal',{...input,email:'disabled@example.test'}),{code:'failed-precondition'});
  for(const operation of ['premium','gift','debit','freeze','holdPayout']){
    const id=randomUUID();
    await assert.rejects(call('principal',{action:'giftCredits',operation,id,email:'role-change@example.test',
      reason:'test',credits:['gift','debit'].includes(operation)?1:0,...(operation==='premium'&&{months:1})}),{code:'permission-denied'});
    assert.equal((await db.doc('adminCreditGifts/'+id).get()).exists,false);
    await db.doc('campaignSettings/principal').set({uid:'principal'});
  }
  await assert.rejects(call('principal',{action:'appoint',email:'role-change@example.test'}),{code:'permission-denied'});
  assert.equal((await db.doc('campaignAdmins/'+member.id).get()).exists,false);
  await db.doc('campaignSettings/principal').set({uid:'principal'});
  await assert.rejects(call('principal',{action:'walletStatus',email:'role-change@example.test'}),{code:'permission-denied'});
  assert.deepEqual((await member.get()).data(),{credits:123});
  const fee={direct:false,fixedCents:7,basisPoints:5};
  const policy=db.doc('campaignSettings/payoutFees');
  const write=()=>require('../lib/sellerWithdrawal').setPayoutTariff('principal',fee);
  await assert.rejects(write(),{code:'permission-denied'});
  await assert.rejects(require('../lib/timelineAds').timelinePackagePrice('principal',{action:'setTimelinePackagePrice',cents:100}),{code:'permission-denied'});
  await assert.rejects(require('../lib/fanVideos').fanVideoSettings({action:'setFanVideoSettings'},'principal'),{code:'permission-denied'});
  assert.equal((await policy.get()).exists,false);
  assert.equal((await policy.collection('changes').get()).size,0);
  await db.doc('campaignSettings/principal').set({uid:'principal'});
  await write();
  assert.equal((await policy.get()).get('fixedCents'),7);
  assert.equal((await policy.collection('changes').get()).size,1);
  assert.equal((await owner.get()).get('paidUntil'),undefined);
  const address='reassigned@example.test';
  const binding=await call('principal',{action:'walletStatus',email:address,recipientOnly:true});
  assert.ok(binding.recipientKey);
  const retry={...input,...binding,id:randomUUID(),email:address};
  recipient=db.collection('users').doc().id;
  await db.doc('users/'+recipient).set({credits:0});
  await assert.rejects(call('principal',retry),{code:'failed-precondition'});
  assert.equal((await db.doc('adminCreditGifts/'+retry.id).get()).exists,false);
  const [a,b]=await Promise.all([call('principal'),call('principal')]);
  assert.deepEqual(a,b);
  await assert.rejects(call('principal',{...input,months:1}),{code:'already-exists'});
  const more={...input,months:1,id:randomUUID()};
  const extra={...more,id:randomUUID()};
  await Promise.all([call('principal',more),call('principal',extra)]);
  const {items}=await call('principal',{action:'walletHistory'});
  assert.equal(items.length,3);
  const first=(await db.doc('adminCreditGifts/'+input.id).get()).data();
  assert.equal(first.userId,member.id);
  assert.equal(items.find(row=>row.id===input.id).start,first.start);
  assert.equal(first.giftUntil,premiumGiftPeriod(undefined,2,first.start).entitlement.paidUntil);
  const {giftUntil}=await manageStorageSubscription.run({auth:{uid:member.id},data:{action:'status'}});
  const next=premiumGiftPeriod(undefined,1,first.giftUntil).entitlement.paidUntil;
  assert.equal(giftUntil,premiumGiftPeriod(undefined,1,next).entitlement.paidUntil);
  assert.equal((await member.get()).get('credits'),123);
  assert.equal((await owner.get()).get('bytes'),17);
  assert.equal((await db.doc('storageSubscriptions/'+member.id).get()).exists,false);
  assert.ok((await db.doc('publicAvatarDirectory/changes').get()).exists);
  const avatar=db.collection('avatars').doc();
  await avatar.set({userId:member.id,isPublic:true});
  assert.equal(await privateChatDeadline(await avatar.get()),giftUntil);

  const {months,...base}=input;
  let deadline=giftUntil;
  for(const [unit,count,days] of [['days',31,31],['weeks',24,168]]){
    const request={...base,id:randomUUID(),[unit]:count};
    const [receipt,retry]=await Promise.all([call('principal',request),call('principal',request)]);
    deadline+=days*86400000;
    assert.deepEqual(receipt,{id:request.id,[unit]:count,giftUntil:deadline});
    assert.deepEqual(retry,receipt);
    await assert.rejects(call('principal',{...request,months:1}),{code:'invalid-argument'});
    await assert.rejects(call('principal',{...base,id:request.id,months:1}),{code:'already-exists'});
    const history=await call('principal',{action:'walletHistory'});
    const row=history.items.find(row=>row.id===request.id);
    assert.equal(row[unit],count);
    assert.equal(row.start,deadline-days*86400000);
    assert.equal(row.months,undefined);
  }
  assert.equal((await owner.get()).get('paidUntil'),deadline);

  const from=Date.parse('2026-03-29T00:00:00+01:00'),until=Date.parse('2026-03-30T00:00:00+02:00');
  const batch=db.batch(),log=db.collection('adminCreditGifts');
  for(const time of [from-1,...Array(101).fill(from),until-1,until]){
    batch.create(log.doc(),{email,issuer:'principal',action:'gift',credits:1,balanceAfter:1,
      createdAt:admin.firestore.Timestamp.fromMillis(time)});
  }
  await batch.commit();
  for(const pageSize of [25,50,100]){
    const query={action:'walletHistory',from,until,pageSize};
    let page=await call('principal',query);
    assert.equal(page.items.length,pageSize);
    assert.equal(page.items[0].at,until-1);
    const seen=new Set();
    for(;;){
      for(const row of page.items){
        assert.ok(row.at>=from&&row.at<until&&!seen.has(row.id));
        seen.add(row.id);
      }
      if(!page.more)break;
      page=await call('principal',{...query,after:page.items.at(-1).id});
    }
    assert.equal(seen.size,102);
  }
  assert.equal((await call('principal',{action:'walletHistory',until:from})).items.length,1);
  await assert.rejects(call('principal',{action:'walletHistory',from:until,until:from}),{code:'invalid-argument'});
  await assert.rejects(call('principal',{action:'walletHistory',pageSize:26}),{code:'invalid-argument'});
  const kindsBatch=db.batch(),start=Date.UTC(2001,3,1),legacy=log.doc();
  const seed=(ref,offset,fields)=>kindsBatch.create(ref,{email,issuer:'principal',credits:0,balanceAfter:0,
    createdAt:admin.firestore.Timestamp.fromMillis(start+offset),...fields});
  seed(legacy,0,{credits:250});
  for(let i=1;i<=26;i++)seed(log.doc(),i,{action:'gift',credits:100});
  for(let i=27;i<60;i++)seed(log.doc(),i,{action:'debit',credits:15});
  const states=['freeze','unfreeze','holdPayout','releasePayout'];
  states.forEach(action=>seed(log.doc(),60,{action}));
  seed(log.doc(),61,{action:'premium',days:2,start,giftUntil:start+2*86400000});
  await kindsBatch.commit();
  const historyFor=(operation,after=null)=>call('principal',{action:'walletHistory',operation,pageSize:25,
    from:start,until:start+62,after});
  for(const [operation,total] of [['gift',27],['debit',33],['premium',1],...states.map(s=>[s,1])]){
    let page=await historyFor(operation);
    const records=[...page.items];
    if(page.more){page=await historyFor(operation,records.at(-1).id);records.push(...page.items);}
    assert.equal(page.more,false);
    assert.equal(records.length,total);
    assert.equal(new Set(records.map(r=>r.id)).size,total);
    assert.ok(records.every(row=>row.action===operation));
    assert.ok(records.every(row=>!['issuer','reason','balanceAfter','userId'].some(key=>key in row)));
    if(operation==='gift')assert.equal(records.at(-1).id,legacy.id);
  }
  await assert.rejects(historyFor('other'),{code:'invalid-argument'});
});
