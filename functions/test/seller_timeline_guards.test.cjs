const {test,after} = require('node:test');
const assert = require('node:assert/strict');
process.env.FIREBASE_CONFIG=JSON.stringify({projectId:'demo-seller-timeline',storageBucket:'demo-seller-timeline.invalid'});
const admin = require('firebase-admin');
const {sellerDisconnectAction,disconnectConnectedAccount} = require('../lib/directChargeAccount');
const {timelineScheduleActive,publishedItems} = require('../lib/mediaTimeline');
const {startSellerOnboarding} = require('../lib/sellerOnboarding');

// Use document references only. Every database read and provider is simulated.
const app = admin.initializeApp({projectId:'demo-seller-timeline'});
after(()=>app.delete());

test('the disconnect callable rejects old, mixed or cross-user requests before provider access',async t=>{
  const {disconnectSellerAccount}=require('../lib/stripeConnect');
  const key=t.mock.method(require('../lib/stripeEnvironment'),'stripeKey',()=>assert.fail('provider access'));
  const context={auth:{uid:'seller'}};
  for(const payload of [
    {accountId:'acct_test'},
    {accountId:'acct_test',expectedUserId:'seller'},
    {accountId:'acct_test',previewAccountId:'acct_test',expectedUserId:'seller'},
    {accountId:'acct_test',expectedUserId:'other',confirmation:'delete'},
  ]) await assert.rejects(disconnectSellerAccount.run(payload,context),{code:'failed-precondition'});
  assert.equal(key.mock.callCount(),0);
});

test('card actions reject stale or absent account confirmations before provider access',async t=>{
  const {deletePaymentMethod,setDefaultPaymentMethod}=require('../lib/paymentMethods');
  const key=t.mock.method(require('../lib/stripeEnvironment'),'stripeKey',()=>assert.fail('provider access'));
  for (const action of [deletePaymentMethod,setDefaultPaymentMethod]) {
    for (const expectedUserId of [undefined, 'other']) {
      await assert.rejects(action.run({expectedUserId,paymentMethodId:'pm_test'},{auth:{uid:'seller'}}),
        {code:'failed-precondition'});
    }
  }
  assert.equal(key.mock.callCount(),0);
});

test('disconnect requests recheck erasure and seller identity across both provider calls',async t=>{
  const {requestSellerDisconnect}=require('../lib/stripeConnect');
  const db=app.firestore(),context={auth:{uid:'seller'}};
  let phase,erasing,createdAt,events;
  const tx={
    async get(ref){
      assert.equal(ref.path,'users/seller');
      return {exists:true,createTime:createdAt,get:key=>key==='stripeConnectAccountId'?'acct_test':undefined};
    },
    async getAll(job,guard){
      assert.equal(job.path,'accountErasures/seller');
      assert.equal(guard.path,'creditPackageOrders/seller');
      return [{exists:erasing},{get:()=>phase==='reserved'?Date.now()+60000:0}];
    },
    update(ref,data){
      assert.equal(ref.path,'users/seller');
      assert.equal(data.sellerDisconnectRequested,true);
      assert.equal(data.sellerDisconnectRequestedAccountId,'acct_test');
      assert.ok(data.sellerDisconnectRequestedAt);
      events.push('local');
    }
  };
  t.mock.method(db,'runTransaction',async fn=>fn(tx));
  t.mock.method(require('../lib/stripeEnvironment'),'stripeKey',()=>undefined);
  t.mock.method(require('../lib/stripeAccountOwner'),'ownedStripeAccount',async()=>{
    events.push('lookup');
    if(phase==='during lookup')erasing=true;
    if(phase==='recreated')createdAt=admin.firestore.Timestamp.fromMillis(2000);
  });
  require('stripe');
  t.mock.method(require.cache[require.resolve('stripe')],'exports',function(){
    return {accounts:{async update(id,data){
      events.push('metadata');
      if(phase==='during metadata')erasing=true;
    }}};
  });
  for(const [name,expected] of [
    ['missing',[]],['wrong user',[]],['wrong account',[]],
    ['reserved',[]],['erasing',[]],['during lookup',['lookup']],['recreated',['lookup']],
    ['during metadata',['lookup','metadata']],['active',['lookup','metadata','local']]
  ]){
    phase=name;erasing=name==='erasing';createdAt=admin.firestore.Timestamp.fromMillis(1000);events=[];
    const request=requestSellerDisconnect.run(phase==='missing'?{}:{
      expectedUserId:phase==='wrong user'?'other':'seller',
      accountId:phase==='wrong account'?'acct_old':'acct_test',
    },context);
    if(phase==='active')assert.deepEqual(await request,{ok:true});
    else await assert.rejects(request,{code:'failed-precondition'});
    assert.deepEqual(events,expected,phase);
  }
});

test('a disconnect confirmation cannot authorize permanent deletion, or vice versa', async()=>{
  const calls=[];
  const stripe={accounts:{del:async id=>calls.push(['delete',id])},
    oauth:{deauthorize:async request=>calls.push(['unlink',request.stripe_user_id])}};
  const standard={type:'standard',id:'acct_standard'};
  const express={type:'express',id:'acct_express'};
  assert.equal(sellerDisconnectAction(standard),'unlink');
  assert.equal(sellerDisconnectAction(express),'delete');
  assert.equal(sellerDisconnectAction({...express,controller:{stripe_dashboard:{type:'full'}}}),'unlink');
  for(const [account,wrong] of [[standard,'delete'],[express,'unlink']]){
    for (const confirmation of [undefined,true,wrong]) {
      await assert.rejects(disconnectConnectedAccount(stripe,account,confirmation,'ca_test'),{code:'failed-precondition'});
    }
  }
  assert.deepEqual(calls,[]);
  await disconnectConnectedAccount(stripe,standard,'unlink','ca_test');
  await disconnectConnectedAccount(stripe,express,'delete');
  assert.deepEqual(calls,[['unlink',standard.id],['delete',express.id]]);
});

for (const phase of ['reservation','erasing','during link','same profile']) {
  test('seller onboarding respects account erasure at '+phase,async t=>{
    const db=app.firestore();
    const profile={stripeConnectAccountId:'acct_test',sellerDeclaration:{
      version:'seller-professional-v1',feeVersion:'seller-fees-v5'}};
    const snapshot={exists:true,createTime:admin.firestore.Timestamp.now(),data:()=>profile,
      get:key=>key.split('.').reduce((value,k)=>value?.[k],profile)};
    let erasing=phase==='erasing', links=0, lookups=0;
    const tx={get:async()=>snapshot,getAll:async (first,second)=>{
      if(first.path==='users/test')return [snapshot,{}];
      assert.equal(first.path,'accountErasures/test');
      assert.equal(second.path,'creditPackageOrders/test');
      return [{exists:erasing},{get:()=>phase==='reservation'?Date.now()+60000:0}];
    }};
    t.mock.method(db,'runTransaction',async fn=>fn(tx));
    t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
    t.mock.method(require('../lib/stripeAccountOwner'),'ownedStripeAccount',async ()=>{
      lookups++;
      return {id:profile.stripeConnectAccountId,controller:{fees:{payer:'account'},losses:{payments:'stripe'}}};
    });
    const stripe={accountLinks:{create:async ()=>{
      links++;
      if(phase==='during link')erasing=true;
      return {url:'https://example.invalid/link'};
    }}};
    const outcome=startSellerOnboarding(stripe,'test',{});
    if(phase==='same profile')assert.equal((await outcome).url,'https://example.invalid/link');
    else await assert.rejects(outcome,{code:'failed-precondition'});
    const started=phase==='same profile'||phase==='during link';
    assert.equal(lookups,started?1:0);
    assert.equal(links,started?1:0);
  });
}

test('birthday targeting uses the tagged local day and preserves historical UTC behavior',()=>{
  const playlist={targeting:{matchUserDob:true},weeklySchedules:Array.from({length:7},(_,i)=>({weekday:i+1}))};
  const utcDay=Date.UTC(2000,1,29);
  const source=utcDay-9*3600000;
  const tagged={dob:source,dobCalendar:{source,utcDay}};
  const now=Date.UTC(2024,1,28,21);
  assert.equal(timelineScheduleActive(playlist,tagged,180,now),true);
  assert.equal(timelineScheduleActive(playlist,tagged,0,now),false);
  for(const legacy of [{dob:source},{dob:source+1,dobCalendar:tagged.dobCalendar},{birthDate:source}]){
    assert.equal(timelineScheduleActive(playlist,legacy,180,now),false);
    assert.equal(timelineScheduleActive(playlist,legacy,0,now),true);
  }
});

test('bounded playlist queries include the last batch in the global page cursor', async t=>{
  t.mock.method(require('../lib/avatarAccess'),'assertAvatarViewer',async()=> 'public');
  const data={weeklySchedules:Array.from({length:7},(_,i)=>({weekday:i+1}))};
  const batches=[];
  let running=0, peak=0, reads=0;
  function query(kind,index=0) {
    return {kind,index,orderBy(){return this;},select(){return this;},
      limit(count){return {...this,count};},startAfter(last){return query(kind,last.index+1);}};
  }
  const playlists=Array.from({length:109},(_,index)=>({
    id:String(index).padStart(3,'0'),index,data:()=>data,get:key=>key==='priority'?index:null,
    ref:{collection:kind=>query(kind,index)},
  }));
  const avatar={id:'avatar',exists:true,get:key=>key==='userId'?'seller':false,data:()=>({firstName:'Name'}),
    ref:{collection:kind=>query(kind),firestore:{collection:()=>({doc:()=>({kind:'seller'})})}}};
  const tx={get:async q=>{
    if(q.kind==='seller')return {data:()=>({})};
    if(q.kind==='playlists'){
      assert.equal(q.count,100);
      const docs=playlists.slice(q.index,q.index+q.count);
      batches.push(docs.length);
      return {size:docs.length,docs};
    }
    assert.equal(q.kind,'timelineItems');
    assert.equal(q.count,9);
    reads++;
    running++;
    peak=Math.max(peak,running);
    await Promise.resolve();
    running--;
    return {docs:[{id:'item',get:()=>1,data:()=>({activity:false})}]};
  }};
  const page={};
  await publishedItems(tx,null,avatar,{},undefined,page);
  assert.deepEqual(batches,[100,9]);
  assert.equal(reads,109);
  assert.equal(peak,8);
  assert.deepEqual(page.next,{order:1,playlistId:'101',itemId:'item'});
});
