const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const admin=require('firebase-admin');
const {paidPromotion,startCampaignAdBooking}=require('../lib/campaignDelivery');
const {consent,isLandingLive}=require('../lib/campaignOffers');
const payments=require('../lib/campaignPayments');
const accounts=require('../lib/adConnections');
const platforms=require('../lib/adPlatforms');
const {mediaKey}=require('../lib/mediaPricing');
const {localMediaSeller}=require('./localMediaStripe.cjs');

assert.match(process.env.FIRESTORE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
const app=admin.initializeApp({projectId:'demo-hauau-campaigns'});
const db=admin.firestore();
after(()=>app.delete());

test('paid edition schedules both providers before start and reconciles lost create and activation responses',async t=>{
  const now=Date.now(),day=86400000,id=randomUUID(),creator=randomUUID();
  const ref=db.doc('ownerCampaigns/'+id),job=db.doc('campaignAdJobs/'+id);
  const owners=[randomUUID(),randomUUID()];
  const start=now+4*day,end=start+7*day,metaBudget=24000,tiktokBudget=26000;
  const items=owners.map(avatarId=>({avatarId,mediaType:'audio',mediaId:'track',documentId:'track'}));
  const expectedAssets=owners.map((uid,i)=>({
    key:'render-'+uid,title:'Track '+i,owner:'Artist '+i,video:Buffer.from('clip-'+i),cover:Buffer.from('poster-'+i),
  }));
  // Isolate every outbound dependency before enabling the coordinator's live-payment branch.
  const external=t.mock.method(global,'fetch',async()=>assert.fail('Unexpected network request'));
  t.mock.method(require('../lib/config'),'activeProjectId',()=>'demo-hauau-campaigns');
  t.mock.method(payments,'baseUrl',()=>'https://landing.example.invalid');
  t.mock.method(require('../lib/campaignCatalog'),'campaignRole',async uid=>uid===creator?'admin':'none');
  t.mock.method(accounts,'getAutomaticRevision',async channel=>'verified-'+channel);
  t.mock.method(accounts,'getAutomaticConnection',async (channel,revision)=>{
    assert.equal(revision,'verified-'+channel);
    return {channel,revision};
  });
  const asset=t.mock.method(require('../lib/campaignAdMedia'),'adAsset',async (campaignId,item,offer,color,recheck)=>{
    assert.equal(campaignId,id);
    assert.equal(color,'#cab690');
    assert.equal((await recheck()).key,offer.key);
    const i=owners.indexOf(item.ownerId);
    assert.ok(i>=0);
    return expectedAssets[i];
  });
  const idPrefix=BigInt('0x'+id.replaceAll('-','').slice(0,16)).toString();
  const ids={meta:idPrefix+'0',tiktok:idPrefix+'1'};
  const objects={},creates={meta:0,tiktok:0},enableCalls={meta:0,tiktok:0},disableCalls={meta:0,tiktok:0};
  let tiktokVisible=false,versionKey;
  const provision=async (plan,account,step)=>{
    const channel=account.channel;
    if(versionKey===undefined)versionKey=plan.key;
    assert.equal(plan.key,versionKey);
    assert.equal(plan.budgetCents,channel==='meta'?metaBudget:tiktokBudget);
    assert.equal(plan.landingUrl,'https://landing.example.invalid/promotion.html?campaign='+id);
    assert.equal(plan.title,'Die Live-Runde');assert.equal(plan.message,'Zwei neue Titel');
    assert.equal(plan.start,start);assert.equal(plan.end,end);
    assert.deepEqual(plan.assets,expectedAssets);
    return step('campaign',async()=>channel==='tiktok'&&!tiktokVisible?undefined:objects[channel]?.id,async()=>{
      creates[channel]++;
      assert.equal(creates[channel],1,'an accepted budget must never be created a second time');
      objects[channel]={id:ids[channel],budget:plan.budgetCents,state:'paused'};
      if(channel==='tiktok')throw new Error('fixture: accepted, response lost');
      return ids[channel];
    });
  };
  const meta=t.mock.method(require('../lib/metaCampaignProvision'),'provisionMetaCampaign',provision);
  const tiktok=t.mock.method(require('../lib/tiktokCampaignProvision'),'provisionTikTokCampaign',provision);
  t.mock.method(platforms,'readAd',async ({channel},remoteId)=>{
    assert.equal(remoteId,objects[channel].id);
    return {...objects[channel]};
  });
  t.mock.method(platforms,'creativeVersion',async ({channel},remoteId,edition,automatic)=>{
    assert.equal(edition,id);assert.equal(remoteId,ids[channel]);assert.equal(automatic,true);
    return 'approved-'+channel;
  });
  t.mock.method(platforms,'changeAdState',async ({channel},remoteId,enable)=>{
    assert.equal(remoteId,ids[channel]);
    if(!enable){disableCalls[channel]++;objects[channel].state='paused';return;}
    assert.ok(Date.now()<start,'providers must receive the native schedule before the window opens');
    enableCalls[channel]++;
    objects[channel].state='active';
    if(channel==='tiktok'&&enableCalls[channel]===1)throw new Error('fixture: activation accepted, response lost');
  });
  const originalGuard=process.env.FUNCTIONS_EMULATOR;
  delete process.env.FUNCTIONS_EMULATOR;
  t.after(()=>{if(originalGuard!==undefined)process.env.FUNCTIONS_EMULATOR=originalGuard;});

  const batch=db.batch();
  for(const [i,uid] of owners.entries()){
    batch.set(db.doc('users/'+uid),localMediaSeller());
    batch.set(db.doc('ownerStorage/'+uid),{plan:'month',paidUntil:end+day});
    batch.set(db.doc('avatars/'+uid),{userId:uid,isPublic:true,name:'Artist '+i});
    batch.set(db.doc('avatars/'+uid+'/audios/track'),{url:'https://example.invalid/'+uid,originalFileName:'Track '+i,price:3,currency:'EUR'});
  }
  await batch.commit();
  await paidPromotion.run({auth:{uid:creator},data:{action:'create',id,paid:true,seatLimit:2,genre:'jazz',priceRevision:0,
    items,deadline:now+day,start,end,metaBudget,design:{title:'Die Live-Runde',description:'Zwei neue Titel',layout:'grid',color:'#cab690'}}});
  const signature=(await ref.get()).get('signature');
  for(const uid of owners){
    await consent(uid,id,signature);
    const order=db.doc('promotionPayments/'+mediaKey(['owner',id,uid]));
    await order.set({uid,offerId:id,sponsor:false,budget:25000,fee:1900,state:'open'});
    assert.equal((await job.get()).exists,false);
    await payments.settlePromotion({id:'cs_'+uid,client_reference_id:uid,livemode:true,mode:'payment',currency:'eur',
      payment_status:'paid',payment_intent:'pi_'+uid,amount_subtotal:26900,amount_total:32011,
      automatic_tax:{status:'complete'},metadata:{type:'hauau_promotion',orderId:order.id}});
  }
  const run=async()=>startCampaignAdBooking.run({data:await job.get()});
  const due=async()=>{await job.update({nextAttemptAt:Date.now()-1});await run();};
  const states=async()=>Object.fromEntries((await job.collection('operations').get()).docs.map(op=>[op.get('channel'),op.get('state')]));
  await Promise.all([run(),run()]);
  assert.equal((await job.get()).get('attempt'),1);
  assert.equal((await ref.get()).get('adBooking'),'attention');
  assert.equal((await ref.get()).get('meta'),ids.meta);
  assert.equal((await ref.get()).get('tiktok'),'');
  assert.deepEqual(await states(),{meta:'done',tiktok:'pending'});
  assert.deepEqual(enableCalls,{meta:0,tiktok:0});
  await due();
  assert.deepEqual(creates,{meta:1,tiktok:1});
  assert.deepEqual(await states(),{meta:'done',tiktok:'pending'});
  assert.equal(meta.mock.callCount(),1);

  tiktokVisible=true;
  await due();
  let c=await ref.get();
  assert.deepEqual(await states(),{meta:'done',tiktok:'done'});
  assert.equal(c.get('metaState'),'submitted');assert.equal(c.get('tiktokState'),'submitting');
  assert.equal(c.get('status'),'funded');
  assert.deepEqual(enableCalls,{meta:1,tiktok:1});
  await due();
  c=await ref.get();
  assert.equal(c.get('status'),'submitted');assert.equal(c.get('adBooking'),'scheduled');
  assert.equal(c.get('tiktokState'),'submitted');assert.deepEqual(c.get('creativeVersions'),{meta:'approved-meta',tiktok:'approved-tiktok'});
  assert.equal((await job.get()).get('nextAttemptAt'),start);
  assert.equal(isLandingLive(c,now),false);assert.equal(isLandingLive(c,start),true);
  for(const [channel,remoteId] of Object.entries(ids))assert.equal((await db.doc('campaignProviderBindings/'+channel+'_'+remoteId).get()).get('campaignId'),id);
  await run();
  assert.equal((await job.get()).get('attempt'),4);
  assert.deepEqual(creates,{meta:1,tiktok:1});assert.deepEqual(enableCalls,{meta:1,tiktok:1});
  assert.equal(tiktok.mock.callCount(),3);assert.ok(asset.mock.callCount()>=owners.length);

  const launchClock=t.mock.method(Date,'now',()=>start+1);
  try{await run();}finally{launchClock.mock.restore();}
  assert.equal((await job.get()).get('nextAttemptAt'),end);
  assert.deepEqual(enableCalls,{meta:1,tiktok:1});
  // At the end the scheduled worker closes the same two provider objects.
  const clock=t.mock.method(Date,'now',()=>end+1);
  try{await run();}finally{clock.mock.restore();}
  c=await ref.get();
  assert.equal(c.get('status'),'finished');assert.equal(c.get('published'),false);
  assert.deepEqual(disableCalls,{meta:1,tiktok:1});assert.equal((await job.get()).get('nextAttemptAt'),undefined);
  assert.equal(external.mock.callCount(),0);
});
