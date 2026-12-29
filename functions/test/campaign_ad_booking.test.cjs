const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const admin=require('firebase-admin');
const {paidPromotion,startCampaignAdBooking,deliver,campaignWithdrawal,checkLateActivations}=require('../lib/campaignDelivery');
const {consent,isLandingLive}=require('../lib/campaignOffers');
const payments=require('../lib/campaignPayments');
const accounts=require('../lib/adConnections');
const platforms=require('../lib/adPlatforms');
const {mediaKey}=require('../lib/mediaPricing');
const {localMediaSeller,localSaleRights}=require('./localMediaStripe.cjs');
const {declareFixtureMusicRights}=require('./music_rights_fixture.cjs');

assert.match(process.env.FIRESTORE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
const app=admin.initializeApp({projectId:'demo-hauau-campaigns'});
const db=admin.firestore();
after(()=>app.delete());

test('manual funding rejects test, mixed and unverified legacy payments before accessing providers',async t=>{
  const ref=db.collection('ownerCampaigns').doc(),owners=Array.from({length:4},()=>randomUUID());
  const provider=t.mock.method(platforms,'loadAdAccount',async()=>assert.fail('provider called'));
  t.mock.method(global,'fetch',async()=>assert.fail('Unexpected network request'));
  t.mock.method(require('../lib/mediaCheckout'),'getMediaStripe',()=>({checkout:{sessions:{retrieve:async()=>({})}}}));
  const original=process.env.FUNCTIONS_EMULATOR;
  delete process.env.FUNCTIONS_EMULATOR;
  t.after(()=>{if(original!==undefined)process.env.FUNCTIONS_EMULATOR=original;});
  const batch=db.batch(),orders=owners.map(uid=>db.doc('promotionPayments/'+mediaKey(['owner',ref.id,uid])));
  batch.set(ref,{adMode:'manual',status:'funded',paid:true,confirmed:owners,items:owners.map(ownerId=>({ownerId})),
    start:Date.now()-1000,end:Date.now()+86400000,ownerBudget:25000,ownerFee:1900,signature:'accepted',
    metaBudget:50000,tiktokBudget:50000,meta:'123',tiktok:'456'});
  owners.forEach((uid,i)=>{
    batch.set(ref.collection('consents').doc(uid),{signature:'accepted'});
    batch.set(orders[i],{state:'paid',offerId:ref.id,uid,budget:25000,intent:'pi_'+uid,sessionId:'cs_'+uid,livePayment:false});
  });
  await batch.commit();
  await deliver(await ref.get());
  assert.equal((await ref.get()).get('adBooking'),'test');
  await orders[0].update({livePayment:true});
  await assert.rejects(deliver(await ref.get()),/inkonsistent/);
  await orders[0].update({livePayment:admin.firestore.FieldValue.delete()});
  await assert.rejects(deliver(await ref.get()),/zugeordnet/);
  assert.equal(provider.mock.callCount(),0);
});

test('bounded withdrawal watch continues past one timeout, wraps equal deadlines and retries only outstanding campaigns',async t=>{
  const rows=db.collection('ownerCampaigns'),prefix=randomUUID(),batch=db.batch(),until=Date.now()-1;
  const cursor=db.doc('maintenanceJobs/campaignWithdrawalWatch');
  const refs=Array.from({length:9},(_,i)=>rows.doc(prefix+i));
  const ids=refs.map((_,i)=>({facebook:'771'+i,instagram:'772'+i,tiktok:'773'+i}));
  refs.forEach((ref,i)=>{
    batch.create(ref,{...ids[i],facebookBudget:5,instagramBudget:5,tiktokBudget:5,
      facebookState:'stopped',instagramState:'stopped',tiktokState:'stopped',
      status:'finished',adMode:'manual',withdrawalWatchUntil:until});
    for(const [ch,id] of Object.entries(ids[i])){
      const backend=ch==='tiktok'?'tiktok':'meta';
      batch.set(db.doc('campaignProviderBindings/'+backend+'_'+id),{campaignId:ref.id,...(backend==='meta'&&{placement:ch})});
    }
  });
  await batch.commit();
  const network=t.mock.method(global,'fetch',async()=>assert.fail('Unexpected network request'));
  t.mock.method(platforms,'loadAdAccount',async channel=>({channel}));
  let active=0,peak=0,clock=Date.now(),outage=true;
  const changed=new Set(),probed=new Set();
  t.mock.method(platforms,'readAd',async(_,id)=>{
    peak=Math.max(peak,++active);
    probed.add(id);
    await new Promise(resolve=>setTimeout(resolve,5));
    active--;
    if(outage&&id===ids[0].facebook)throw Error('fixture: timeout');
    return {state:changed.has(id)?'paused':'active'};
  });
  t.mock.method(platforms,'changeAdState',async(_,id,enable)=>{
    assert.equal(enable,false);changed.add(id);
    if(id===ids[0].facebook)clock+=181000;
  });
  const timer=t.mock.method(Date,'now',()=>clock);
  try{await assert.rejects(checkLateActivations(),/timeout/);}finally{timer.mock.restore();}
  assert.equal((await cursor.get()).get('id'),refs[1].id);
  assert.equal((await refs[0].get()).get('withdrawalWatchUntil'),until);
  assert.equal((await refs[1].get()).get('withdrawalWatchUntil'),undefined);
  assert.ok(changed.has(ids[0].tiktok));
  await assert.rejects(checkLateActivations(),/timeout/);
  assert.ok(peak<=6);
  assert.equal(probed.size,refs.length*3);
  const waiting=await db.getAll(...refs);
  assert.deepEqual(waiting.filter(r=>r.get('withdrawalWatchUntil')).map(r=>r.id),[refs[0].id]);
  outage=false;
  probed.clear();
  await checkLateActivations();
  assert.deepEqual([...probed].sort(),Object.values(ids[0]).sort());
  assert.equal((await refs[0].get()).get('withdrawalWatchUntil'),undefined);
  assert.equal((await cursor.get()).exists,false);
  assert.equal(network.mock.callCount(),0);
});

test('manual expiry catches a late partial claim and verifies a lost pause response without touching the other channel',async t=>{
  const ref=db.collection('ownerCampaigns').doc(),meta=String(Date.now()),tiktok=meta+'1';
  const original=process.env.FUNCTIONS_EMULATOR;
  delete process.env.FUNCTIONS_EMULATOR;
  t.after(()=>{if(original!==undefined)process.env.FUNCTIONS_EMULATOR=original;});
  const network=t.mock.method(global,'fetch',async()=>assert.fail('Unexpected network request'));
  const refunds=t.mock.method(payments,'expireOffer',async()=>assert.fail('Partial delivery must be reconciled'));
  const account=t.mock.method(platforms,'loadAdAccount',async channel=>({channel}));
  const pauses=t.mock.method(platforms,'changeAdState',async()=>{throw Error('fixture: pause accepted but response lost');});
  const reads=t.mock.method(platforms,'readAd',async()=>({state:'paused'}));
  await ref.set({adMode:'manual',status:'funded',paid:true,published:true,meta,tiktok,
    start:Date.now()-10000,end:Date.now()-1});
  await db.doc('campaignProviderBindings/meta_'+meta).set({campaignId:ref.id});
  const stale=await ref.get();
  await ref.update({metaState:'submitting',metaActivatingUntil:Date.now()-1});
  await deliver(stale);
  const stored=await ref.get();
  assert.equal(stored.get('status'),'finished');
  assert.equal(stored.get('adBooking'),'attention');
  assert.equal(stored.get('metaState'),'stopped');
  assert.equal(stored.get('tiktokState'),undefined);
  assert.deepEqual(account.mock.calls.map(c=>c.arguments[0]),['meta']);
  assert.deepEqual(pauses.mock.calls.map(c=>c.arguments.slice(1)),[[meta,false]]);
  assert.deepEqual(reads.mock.calls.map(c=>c.arguments[1]),[meta]);
  // The missing activation response never returns to our worker. The remote
  // state only becomes active after the first confirmed PAUSE at expiry.
  const watch=stored.get('withdrawalWatchUntil');
  assert.ok(watch>stored.get('end'));
  const clock=t.mock.method(Date,'now',()=>watch+1);
  try{
    reads.mock.mockImplementationOnce(async()=>({state:'active'}));
    await checkLateActivations();
    assert.deepEqual(pauses.mock.calls.map(c=>c.arguments.slice(1)),[[meta,false],[meta,false]]);
    assert.deepEqual(reads.mock.calls.map(c=>c.arguments[1]),[meta,meta,meta]);
    assert.equal((await ref.get()).get('withdrawalWatchUntil'),undefined);
  }finally{clock.mock.restore();}
  assert.equal(refunds.mock.callCount(),0);
  assert.equal(network.mock.callCount(),0);
});

for(const [split,withdraw] of [[false,'late timeout'],[true,'late after final stop'],[false,'read outage'],[true,'lease'],[true,'binding conflict'],
  [false,null],[true,null],[true,'partial'],[false,'before launch'],[true,'running'],[false,'manual partial'],[false,'manual running'],
  [true,'late approval'],[false,'late lost response'],[false,'manual event'],[true,'media event'],[false,'seller event'],[true,'page event']])
test((split?'separate Facebook, Instagram and TikTok':'legacy Meta and TikTok')+
    (withdraw?' stop after withdrawal '+withdraw:' budgets survive booking, retries and shutdown'),async t=>{
  const now=Date.now(),day=86400000,id=randomUUID(),creator=randomUUID();
  const ref=db.doc('ownerCampaigns/'+id),job=db.doc('campaignAdJobs/'+id);
  t.after(()=>ref.update({withdrawalWatchUntil:admin.firestore.FieldValue.delete()}));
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
  t.mock.method(platforms,'loadAdAccount',async channel=>({channel}));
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
  const ids=split?{facebook:idPrefix+'2',instagram:idPrefix+'3',tiktok:idPrefix+'1'}:{meta:idPrefix+'0',tiktok:idPrefix+'1'};
  const channels=Object.keys(ids),counts=n=>Object.fromEntries(channels.map(ch=>[ch,n])),byId=id=>channels.find(ch=>ids[ch]===id);
  const objects={},creates=counts(0),enableCalls=counts(0),disableCalls=counts(0);
  const late=withdraw?.startsWith('late');
  let tiktokVisible=false,readOutage=false;const planKeys=new Map();
  const provision=async (plan,account,step)=>{
    const channel=plan.placement||account.channel;
    assert.equal(account.channel,channel==='tiktok'?'tiktok':'meta');
    assert.equal(plan.key,planKeys.get(channel)||plan.key);planKeys.set(channel,plan.key);
    assert.equal(plan.budgetCents,{meta:metaBudget,tiktok:tiktokBudget,facebook:11001,instagram:12999}[channel]);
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
  t.mock.method(platforms,'readAd',async (_account,remoteId)=>{
    const channel=byId(remoteId);
    assert.equal(remoteId,objects[channel].id);
    if(readOutage)throw Error('fixture: reads unavailable');
    return {...objects[channel]};
  });
  t.mock.method(platforms,'creativeVersion',async (_account,remoteId,edition,automatic,placement)=>{
    const channel=byId(remoteId);
    assert.equal(placement,split&&channel!=='tiktok'?channel:undefined);
    assert.equal(edition,id);assert.equal(remoteId,ids[channel]);assert.equal(automatic,true);
    return 'approved-'+channel;
  });
  t.mock.method(platforms,'changeAdState',async (_account,remoteId,enable)=>{
    const channel=byId(remoteId);
    assert.equal(remoteId,ids[channel]);
    if(!enable){
      disableCalls[channel]++;
      if(withdraw&&!late&&!['read outage','lease','binding conflict'].includes(withdraw)&&channel===channels[0]&&disableCalls[channel]===1){
        if(withdraw==='running')return; // Acknowledged, but the platform is still active.
        throw Error('fixture: temporary outage');
      }
      objects[channel].state='paused';return;
    }
    assert.ok(Date.now()<start,'providers must receive the native schedule before the window opens');
    enableCalls[channel]++;
    if(late&&channel==='tiktok'){
      const avatar=db.doc('avatars/'+owners[0]),before=await avatar.get();
      await avatar.update({isPublic:false});
      const event={data:{before,after:await avatar.get()}};
      // The booking job still holds its lease. The other channels must already
      // stop even though TikTok still reports PAUSED until this method returns.
      await assert.rejects(campaignWithdrawal.avatar.run(event),/Aktivierungsantwort/);
      assert.equal((await ref.get()).get('withdrawalPending'),true);
      assert.ok(channels.every(k=>objects[k].state==='paused'));
      assert.equal(disableCalls.tiktok,1,'an in-flight activation also receives PAUSE immediately');
      if(withdraw==='late after final stop'){
        const clock=t.mock.method(Date,'now',()=>end+1);
        try{
          await campaignWithdrawal.avatar.run(event);
          await checkLateActivations();
          const stopped=await ref.get();
          assert.equal(stopped.get('status'),'finished');
          assert.equal(stopped.get('withdrawalWatchUntil'),undefined);
        }finally{clock.mock.restore();}
      }
      if(withdraw==='late timeout')throw Error('fixture: still PAUSED when activation times out');
      objects[channel].state='active';
      if(withdraw==='late lost response')throw Error('fixture: response lost during withdrawal');
      return;
    }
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
    batch.set(db.doc('avatars/'+uid+'/audios/track'),{...localSaleRights(uid),url:'https://example.invalid/'+uid,originalFileName:'Track '+i,price:3,currency:'EUR'});
  }
  await batch.commit();
  await Promise.all(owners.map(uid=>declareFixtureMusicRights({sellerId:uid,avatarId:uid,documentId:'track',
    mediaType:'audio',expectedUrl:'https://example.invalid/'+uid},{kind:'direct',territories:['WORLD']})));
  await paidPromotion.run({auth:{uid:creator},data:{action:split?'createWithPlatformBudgets':'create',id,paid:true,seatLimit:2,genre:'jazz',priceRevision:0,
    items:items.map((item,i)=>split?{...item,positions:[i+1],expectedOwnerId:owners[i]}:item),deadline:now+day,start,end,...(split?{facebookBudget:11001,instagramBudget:12999,tiktokBudget}:{metaBudget}),design:{title:'Die Live-Runde',description:'Zwei neue Titel',layout:'grid',color:'#cab690'}}});
  const signature=(await ref.get()).get('signature');
  for(const uid of owners){
    await consent(uid,id,signature,'accept',false,split);
    const order=db.doc('promotionPayments/'+mediaKey(['owner',id,uid]));
    await order.set({uid,offerId:id,sponsor:false,budget:25000,fee:1900,state:'open'});
    assert.equal((await job.get()).exists,false);
    await payments.settlePromotion({id:'cs_'+uid,client_reference_id:uid,livemode:true,mode:'payment',currency:'eur',
      payment_status:'paid',payment_intent:'pi_'+uid,amount_subtotal:26900,amount_total:32011,
      automatic_tax:{status:'complete'},metadata:{type:'hauau_promotion',orderId:order.id}});
  }
  const run=async()=>startCampaignAdBooking.run({data:await job.get()});
  const due=async()=>{await job.update({nextAttemptAt:Date.now()-1});await run();};
  async function withdrawAndRetry(){
    const manual=withdraw.startsWith('manual');
    const avatar=db.doc('avatars/'+owners[0]);
    if(manual)await ref.update({adMode:'manual',start:now-1000});
    if(['read outage','lease','binding conflict'].includes(withdraw)){
      const before=await avatar.get();
      await avatar.update({isPublic:false});
      const event={data:{before,after:await avatar.get()}};
      if(withdraw==='lease'){
        await job.update({lease:'running',leaseUntil:Date.now()+600000});
        await deliver(await ref.get());
      }else if(withdraw==='binding conflict'){
        const binding=db.doc('campaignProviderBindings/meta_'+ids.facebook);
        await binding.update({campaignId:randomUUID()});
        await assert.rejects(campaignWithdrawal.avatar.run(event),/anderen Buchung/);
        assert.deepEqual(disableCalls,{...counts(1),facebook:0});
        assert.equal(objects.facebook.state,'active');
        await binding.update({campaignId:id});
        await campaignWithdrawal.avatar.run(event);
      }else{
        readOutage=true;
        await assert.rejects(campaignWithdrawal.avatar.run(event),/reads unavailable/);
        assert.deepEqual(disableCalls,counts(1));
        assert.ok(channels.every(k=>objects[k].state==='paused'));
        assert.equal((await ref.get()).get('withdrawalPending'),true);
        readOutage=false;
        await campaignWithdrawal.avatar.run(event);
      }
      assert.equal((await ref.get()).get('status'),'finished');
      assert.ok(channels.every(k=>objects[k].state==='paused'));
      assert.deepEqual(enableCalls,counts(1));
      assert.equal(external.mock.callCount(),0);
      return;
    }
    if(withdraw.endsWith('event')){
      const [handler,source,change]={
        'manual event':[campaignWithdrawal.avatar,avatar,{isPublic:false}],
        'media event':[campaignWithdrawal.audio,avatar.collection('audios').doc('track'),{saleSuspended:true}],
        'seller event':[campaignWithdrawal.seller,db.doc('users/'+owners[0]),{payoutsEnabled:false}],
        'page event':[campaignWithdrawal.page,ref,{published:false}],
      }[withdraw];
      const before=await source.get();
      await source.update(change);
      const event={data:{before,after:await source.get()}};
      await assert.rejects(handler.run(event),/temporary outage/);
      assert.deepEqual(disableCalls,counts(1));
      assert.equal((await ref.get()).get('withdrawalPending'),true);
      await handler.run(event);
      await handler.run(event);
      assert.equal((await ref.get()).get('status'),'finished');
      assert.deepEqual(disableCalls,{...counts(1),[channels[0]]:2});
      assert.deepEqual(enableCalls,counts(1));
      assert.ok(channels.every(k=>objects[k].state==='paused'));
      assert.equal(external.mock.callCount(),0);
      return;
    }
    if(withdraw==='before launch')await ref.update({published:false});
    else if(withdraw==='running')await ref.update({creatorLandingId:randomUUID()});
    else await avatar.update({isPublic:false});
    const check=async()=>deliver(await ref.get());
    if(manual)await assert.rejects(check(),/temporary outage/);
    else if(withdraw==='partial')await due();
    else await check();
    assert.deepEqual(disableCalls,counts(1));
    assert.equal((await ref.get()).get('withdrawalPending'),true);
    // Restoration of the original media cannot undo a half-completed stop.
    await avatar.update({isPublic:true});
    await ref.update({published:true,creatorLandingId:admin.firestore.FieldValue.delete()});
    await check();
    const stopped=await ref.get();
    assert.equal(stopped.get('status'),'finished');
    assert.equal(stopped.get('adBooking'),'attention');
    assert.equal(stopped.get('published'),false);
    assert.equal(stopped.get('withdrawalPending'),undefined);
    assert.deepEqual(disableCalls,{...counts(1),[channels[0]]:2});
    assert.deepEqual(enableCalls,counts(1));
    for(const channel of channels)assert.equal(objects[channel].state,'paused');
    if(!manual)assert.equal((await job.get()).get('nextAttemptAt'),undefined);
    assert.equal(external.mock.callCount(),0);
  }
  const states=async()=>Object.fromEntries((await job.collection('operations').get()).docs.map(op=>[op.get('channel'),op.get('state')]));
  await Promise.all([run(),run()]);
  assert.equal((await job.get()).get('attempt'),1);
  assert.equal((await ref.get()).get('adBooking'),'attention');
  for(const k of channels.filter(k=>k!=='tiktok'))assert.equal((await ref.get()).get(k),ids[k]);
  assert.equal((await ref.get()).get('tiktok'),'');
  assert.deepEqual(await states(),{...counts('done'),tiktok:'pending'});
  assert.deepEqual(enableCalls,counts(0));
  await due();
  assert.deepEqual(creates,counts(1));
  assert.deepEqual(await states(),{...counts('done'),tiktok:'pending'});
  assert.equal(meta.mock.callCount(),channels.length-1);

  tiktokVisible=true;
  await due();
  let c=await ref.get();
  if(late){
    if(withdraw==='late timeout'){
      assert.equal(c.get('withdrawalPending'),true);
      assert.equal(c.get('tiktokState'),'submitting');
      assert.equal(c.get('withdrawalWatchUntil'),end);
      assert.ok(c.get('tiktokActivatingUntil')>Date.now());
      // Even if TikTok is still pending, a late Meta activation must be paused.
      objects.meta.state='active';
      await checkLateActivations();
      assert.equal(objects.meta.state,'paused');
      assert.equal((await ref.get()).get('withdrawalPending'),true);
      const afterTimeout=c.get('tiktokActivatingUntil')+1;
      const clock=t.mock.method(Date,'now',()=>afterTimeout);
      try{await due();}finally{clock.mock.restore();}
      c=await ref.get();
    }
    assert.equal(c.get('status'),'finished');
    assert.equal(c.get('published'),false);
    assert.equal(c.get('withdrawalPending'),undefined);
    assert.equal(c.get('tiktokActivatingUntil'),undefined);
    assert.deepEqual(enableCalls,counts(1));
    assert.deepEqual(disableCalls,withdraw==='late timeout'?{meta:2,tiktok:3}:
      {...counts(1),tiktok:withdraw==='late after final stop'?3:2});
    for(const k of channels){
      assert.equal(c.get(k+'State'),'stopped');
      assert.equal(objects[k].state,'paused');
    }
    if(withdraw==='late timeout'){
      objects.tiktok.state='active';
      await checkLateActivations();
      assert.equal(objects.tiktok.state,'paused');
      assert.deepEqual(disableCalls,{meta:2,tiktok:4});
      // The final confirmation cannot disappear just because the campaign
      // ended during a provider outage.
      const clock=t.mock.method(Date,'now',()=>end+1);
      try{
        readOutage=true;
        objects.meta.state='active';
        await assert.rejects(checkLateActivations(),/reads unavailable/);
        assert.equal(objects.meta.state,'paused');
        assert.equal((await ref.get()).get('withdrawalWatchUntil'),end);
        readOutage=false;
        await checkLateActivations();
        assert.equal((await ref.get()).get('withdrawalWatchUntil'),undefined);
      }finally{clock.mock.restore();}
    }
    assert.equal(external.mock.callCount(),0);
    return;
  }
  assert.deepEqual(await states(),counts('done'));
  for(const k of channels.filter(k=>k!=='tiktok'))assert.equal(c.get(k+'State'),'submitted');assert.equal(c.get('tiktokState'),'submitting');
  assert.equal(c.get('status'),'funded');
  assert.deepEqual(enableCalls,counts(1));
  if(withdraw==='partial'||withdraw==='manual partial')return withdrawAndRetry();
  await due();
  c=await ref.get();
  assert.equal(c.get('status'),'submitted');assert.equal(c.get('adBooking'),'scheduled');
  assert.equal(c.get('tiktokState'),'submitted');assert.deepEqual(c.get('creativeVersions'),Object.fromEntries(channels.map(ch=>[ch,'approved-'+ch])));
  assert.equal((await job.get()).get('nextAttemptAt'),start);
  assert.equal(isLandingLive(c,now),false);assert.equal(isLandingLive(c,start),true);
  for(const [channel,remoteId] of Object.entries(ids))assert.equal((await db.doc('campaignProviderBindings/'+(channel==='tiktok'?channel:'meta')+'_'+remoteId).get()).get('campaignId'),id);
  await run();
  assert.equal((await job.get()).get('attempt'),4);
  assert.deepEqual(creates,counts(1));assert.deepEqual(enableCalls,counts(1));
  assert.equal(tiktok.mock.callCount(),3);assert.ok(asset.mock.callCount()>=owners.length);
  if(withdraw==='before launch')return withdrawAndRetry();

  const launchClock=t.mock.method(Date,'now',()=>start+1);
  try{await run();}finally{launchClock.mock.restore();}
  assert.equal((await job.get()).get('nextAttemptAt'),end);
  assert.deepEqual(enableCalls,counts(1));
  if(withdraw){
    await ref.update({start:now-1000});
    return withdrawAndRetry();
  }
  // At the end the scheduled worker closes every booked platform campaign.
  const clock=t.mock.method(Date,'now',()=>end+1);
  try{await run();}finally{clock.mock.restore();}
  c=await ref.get();
  assert.equal(c.get('status'),'finished');assert.equal(c.get('published'),false);
  assert.deepEqual(disableCalls,counts(1));assert.equal((await job.get()).get('nextAttemptAt'),undefined);
  if(split)assert.notEqual(planKeys.get('facebook'),planKeys.get('instagram'));
  assert.equal(external.mock.callCount(),0);
});
