const { test } = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const { spendServiceCredits, generationRef, livePlaybackModel } = require('../lib/serviceCredits');
const { createPaidLiveAvatar, getPaidLiveAvatarStatus, reconcileLiveAvatarPayments } = require('../lib/liveAvatarGeneration');

test('live playback selects only an authorized session model',()=>{
  assert.equal(livePlaybackModel('essence',[]),undefined);
  assert.equal(livePlaybackModel('essence',['expression']),undefined);
  assert.equal(livePlaybackModel('unknown',['unknown']),undefined);
  assert.equal(livePlaybackModel(undefined,['expression','essence']),undefined);
  assert.equal(livePlaybackModel(undefined,['expression']),'expression');
  assert.equal(livePlaybackModel(undefined,[undefined]),'essence');
  assert.equal(livePlaybackModel('expression',['expression']),'expression');
});

test('paid LiveAvatar handoff with simulated provider', {skip:!process.env.FIRESTORE_EMULATOR_HOST}, async t => {
  assert.match(process.env.FIRESTORE_EMULATOR_HOST, /^(localhost|127\.0\.0\.1):\d+$/);
  const app = admin.initializeApp({projectId:'demo-avatar-handoff', storageBucket:'demo-avatar-handoff.appspot.com'});
  t.after(() => app.delete());
  const db = app.firestore();
  const original=process.env.LIVE_VOICE_CHAT;
  t.after(()=>{if(original===undefined)delete process.env.LIVE_VOICE_CHAT;else process.env.LIVE_VOICE_CHAT=original;});
  delete process.env.LIVE_VOICE_CHAT;
  await assert.rejects(spendServiceCredits.run({auth:{uid:'paused'},data:{service:'liveAvatar'}}),{code:'unavailable'});
  await assert.rejects(createPaidLiveAvatar.run({auth:{uid:'paused'},data:{}}),{code:'unavailable'});
  process.env.LIVE_VOICE_CHAT='1';
  async function fixture(quote={credits:250,creditUnit:'cent'}, pay=true,model='expression') {
    const user = db.collection('users').doc(), avatar = db.collection('avatars').doc(), requestId = 'request';
    // A historical wallet is migrated on the first charge. Its 40 old units are 400 cent credits.
    await Promise.all([user.set({credits:40}), avatar.set({userId:user.id})]);
    const call = data => ({data,auth:{uid:user.id}});
    const asset = 'https://storage.googleapis.com/demo-avatar-handoff.appspot.com/avatars/' + avatar.id + '/';
    const payment = generationRef(user.id, requestId);
    const spend = () => spendServiceCredits.run(call({...quote, service:'liveAvatar', avatarId:avatar.id,
      metadata:{model}, generationRequestId:requestId}));
    if (pay) await spend();
    return {user, avatar, payment, spend,
      create: () => createPaidLiveAvatar.run(call({avatarId:avatar.id, requestId, imageUrl:asset+'image', audioUrl:asset+'audio'})),
      status: () => getPaidLiveAvatarStatus.run(call({avatarId:avatar.id, requestId})),
    };
  }
  function provider(t, mock) {
    return t.mock.method(global, 'fetch', async (url, options) => {
      assert.match(url, /^https:\/\/public\.api\.bithuman\.ai\/v1\/agent\/(generate|status\/)/);
      return mock(url, options);
    });
  }
  const reply = (data, status=200) => new Response(JSON.stringify(data), {status});
  async function refunded(f) {
    const user = await f.user.get(), receipt = await f.payment.get();
    assert.equal(receipt.get('state'), 'refunded');
    assert.equal(user.get('walletVersion'), 2);
    assert.equal(user.get('credits'), 400);
    assert.equal(user.get('creditsSpent'), 0);
    const txs = await f.user.collection('transactions').get();
    assert.equal(txs.size, 2);
    const refund = txs.docs.find(d => d.get('type') === 'service_refund');
    assert.equal(refund.get('credits'), 250);
    assert.equal(refund.get('creditUnit'), 'cent');
    assert.equal(refund.id, receipt.get('refundTransactionId'));
    assert.equal(refund.get('originalTransactionId'), receipt.get('transactionId'));
    assert.equal(txs.docs.find(d => d.id !== refund.id).get('status'),'refunded');
  }
  await t.test('a model is chosen for LiveKit and unsupported jobs never reach generation',async t=>{
    const invalid=await fixture(undefined,false,'expressive');
    await assert.rejects(invalid.spend(),{code:'invalid-argument'});
    assert.equal((await invalid.user.get()).get('credits'),40);
    assert.equal((await invalid.payment.get()).exists,false);
    const calls=provider(t,(_,options)=>options.method==='POST'?reply({agent_id:'live'}):reply({data:{status:'ready'}}));
    const old=await fixture();
    await old.payment.update({model:'other'});
    assert.equal((await old.create()).status,'refunded');
    assert.equal(calls.mock.callCount(),0);
    await refunded(old);
    for (const model of ['essence','expression']){
      const f=await fixture(undefined,true,model);
      assert.equal((await f.create()).status,'submitted');
      assert.equal((await f.status()).status,'ready');
      assert.equal((await f.avatar.get()).get('liveAvatar.model'),model);
      assert.equal((await f.payment.get()).get('model'),model);
      const request=calls.mock.calls.at(-2).arguments[1];
      assert.deepEqual(Object.keys(JSON.parse(request.body)).sort(),['audio','image','prompt']);
    }
  });
  await t.test('deletion preflight and erasure block new debits and provider claims', async t => {
    const calls = provider(t, () => { throw Error('unexpected provider request'); });
    const unpaid = await fixture(undefined,false), paid = await fixture();
    for (const [collection,data] of [['creditPackageOrders',{deletionUntil:Date.now()+60_000}],
      ['accountErasures',{phase:'authentication'}]]) {
      for (const f of [unpaid,paid]) await db.collection(collection).doc(f.user.id).set(data);
      await assert.rejects(unpaid.spend(),{code:'failed-precondition'});
      await assert.rejects(paid.create(),{code:'failed-precondition'});
      assert.equal((await unpaid.payment.get()).exists,false);
      assert.equal((await unpaid.user.collection('transactions').get()).size,0);
      assert.equal((await unpaid.user.get()).get('credits'),40);
      await reconcileLiveAvatarPayments(Date.now());
      if (collection === 'creditPackageOrders') {
        assert.equal((await paid.payment.get()).get('state'),'paid');
        for (const f of [unpaid,paid]) await db.collection(collection).doc(f.user.id).delete();
      }
    }
    await refunded(paid);
    assert.equal(calls.mock.callCount(),0);
  });
  for (const step of ['submit','ready']) {
    await t.test('erasure during ' + step + ' refunds once without publishing a late agent', async t => {
      const f=await fixture();
      if (step === 'ready') await f.payment.update({state:'submitted',agentId:'delayed'});
      const calls=provider(t,async()=>{
        await db.doc('accountErasures/'+f.user.id).set({phase:'authentication'});
        return reply(step === 'ready' ? {data:{status:'ready'}} : {agent_id:'delayed'});
      });
      assert.deepEqual(await (step === 'ready' ? f.status() : f.create()),{status:'refunded'});
      await assert.rejects(f.status(),{code:'failed-precondition'});
      await reconcileLiveAvatarPayments(Date.now());
      assert.equal((await f.avatar.get()).get('liveAvatar'),undefined);
      if (step === 'submit') assert.equal((await f.payment.get()).get('agentId'),undefined);
      assert.equal(calls.mock.callCount(),1);
      await refunded(f);
    });
  }
  await t.test('reconciliation skips erased accounts and an erasure blocks legacy ready publication',async t=>{
    const running=await fixture(), old=await fixture();
    await running.payment.update({state:'submitted',agentId:'active'});
    await old.payment.update({state:'ready',agentId:'legacy'});
    for (const f of [running,old]) await db.doc('accountErasures/'+f.user.id).set({phase:'done'});
    const calls=provider(t,()=>{throw Error('unexpected provider request');});
    await assert.rejects(old.status(),{code:'failed-precondition'});
    await Promise.all([reconcileLiveAvatarPayments(Date.now()),reconcileLiveAvatarPayments(Date.now())]);
    assert.equal(calls.mock.callCount(),0);
    assert.equal((await old.avatar.get()).get('liveAvatar'),undefined);
    await refunded(running);
  });
  await t.test('a temporary deletion preflight does not refund a completed job',async t=>{
    const f=await fixture();
    await f.payment.update({state:'submitted',agentId:'active'});
    await db.doc('creditPackageOrders/'+f.user.id).set({deletionUntil:Date.now()+60_000});
    provider(t,()=>reply({data:{status:'ready'}}));
    assert.deepEqual(await f.status(),{status:'ready',agentId:'active'});
    assert.equal((await f.avatar.get()).get('liveAvatar.agentId'),'active');
    assert.equal((await f.user.get()).get('credits'),150);
  });
  for (const error of ['lost response', 'HTTP error', 'missing id']) {
    await t.test(error + ' refunds the single debit and replays never send', async t => {
      const f = await fixture();
      const calls = provider(t, () => {
        if (error === 'lost response') throw Error('connection closed');
        return reply({}, error === 'HTTP error' ? 503 : 200);
      });
      assert.equal((await f.create()).status, 'refunded');
      await f.spend();
      await Promise.all([f.create(), f.status(), f.create()]);
      assert.equal(calls.mock.callCount(), 1);
      await refunded(f);
    });
  }
  await t.test('concurrent retries share one claim and the same ready agent', async t => {
    const f = await fixture();
    let release, start;
    const pending = new Promise(resolve => { release = resolve; });
    const claimed = new Promise(resolve => { start = resolve; });
    let submissions = 0, polls = 0;
    provider(t, async (url, options) => {
      if (options.method === 'POST') {
        submissions++;
        start();
        await pending;
        return reply({agent_id:'provider-id'});
      }
      polls++;
      return reply({data:{status:'ready'}});
    });
    const first = f.create();
    await claimed;
    assert.equal((await f.create()).status,'submitting');
    assert.equal((await f.status()).status,'submitting');
    release();
    assert.equal((await first).agentId, 'provider-id');
    assert.equal((await f.status()).status, 'ready');
    assert.equal((await f.status()).agentId, 'provider-id');
    await Promise.all([f.create(),f.spend()]);
    assert.deepEqual([submissions,polls],[1,1]);
    assert.equal((await f.user.get()).get('credits'),150);
    assert.equal((await f.user.collection('transactions').get()).size,1);
  });
  await t.test('concurrent status calls never return an agent replaced by a newer request', async t => {
    const f = await fixture();
    await f.payment.update({state:'submitted',agentId:'older'});
    await f.avatar.update({liveAvatar:{agentId:'newer',createdAt:admin.firestore.Timestamp.fromMillis(Date.now()+60_000)}});
    let responses = 0, release;
    const both = new Promise(resolve => { release = resolve; });
    provider(t, async () => {
      if (++responses === 2) release();
      await both;
      return reply({data:{status:'ready'}});
    });
    const results = await Promise.all([f.status(),f.status()]);
    for (const result of [...results,await f.status()]) assert.deepEqual(result,{status:'superseded'});
    assert.equal((await f.avatar.get()).get('liveAvatar.agentId'),'newer');
    assert.equal((await f.payment.get()).get('avatarPublished'),false);
  });
  await t.test('submitted orders publish or refund after the app closes', async t => {
    const ok = await fixture(), bad = await fixture(), old = await fixture(), gone = await fixture();
    await Promise.all([ok,bad,old,gone].map((f,i) => f.payment.update({state:'submitted', agentId:'job-'+i})));
    await old.avatar.set({liveAvatar:{agentId:'newer',createdAt:admin.firestore.Timestamp.fromMillis(Date.now()+60_000)}},{merge:true});
    await gone.avatar.delete();
    provider(t, url => reply({data:{status:url.endsWith('job-1') ? 'failed' : 'ready'}}));
    await reconcileLiveAvatarPayments(Date.now());
    await reconcileLiveAvatarPayments(Date.now());
    assert.equal((await ok.avatar.get()).get('liveAvatar.agentId'),'job-0');
    assert.equal((await ok.payment.get()).get('state'),'ready');
    assert.equal((await ok.user.get()).get('credits'),150);
    assert.equal((await old.avatar.get()).get('liveAvatar.agentId'),'newer');
    assert.equal((await gone.avatar.get()).exists,false);
    await refunded(bad);
    await refunded(gone);
  });
  await t.test('a legacy ready receipt can publish on replay', async () => {
    const f = await fixture({credits:25});
    await f.payment.update({state:'ready',agentId:'older-client',credits:25,creditUnit:admin.firestore.FieldValue.delete()});
    await f.status();
    await f.create();
    assert.equal((await f.avatar.get()).get('liveAvatar.agentId'),'older-client');
    assert.equal((await f.payment.get()).get('avatarPublished'),true);
  });
  await t.test('known failed agent yields one refund across status checks', async t => {
    const f = await fixture();
    provider(t, (url, options) => options.method === 'POST' ? reply({agent_id:'broken'}) : reply({data:{status:'failed'}}));
    await f.create();
    const responses = await Promise.all([f.status(), f.status()]);
    assert(responses.every(row => row.status === 'refunded'));
    await refunded(f);
  });
  await t.test('unconfirmed submitted jobs expire even when the provider stays unavailable',async t=>{
    const f=await fixture();
    await f.payment.update({state:'submitted',agentId:'never-ready',submittedAt:admin.firestore.Timestamp.now()});
    const calls=provider(t,()=>reply({},503));
    await assert.rejects(f.status(),{code:'unavailable'});
    const future=Date.now()+31*60_000;
    await reconcileLiveAvatarPayments(future);
    await reconcileLiveAvatarPayments(future);
    assert.equal(calls.mock.callCount(),1);
    assert.equal((await f.status()).status,'refunded');
    await refunded(f);
  });
  await t.test('a late ready response cannot overwrite a refunded submitted job',async t=>{
    const f=await fixture();
    await f.payment.update({state:'submitted',agentId:'slow',submittedAt:admin.firestore.Timestamp.now()});
    let began,release;
    const waiting=new Promise(resolve=>{began=resolve;});
    const proceed=new Promise(resolve=>{release=resolve;});
    provider(t,async()=>{began();await proceed;return reply({data:{status:'ready'}});});
    const status=f.status();
    await waiting;
    await reconcileLiveAvatarPayments(Date.now()+31*60_000);
    release();
    assert.equal((await status).status,'refunded');
    assert.equal((await f.avatar.get()).get('liveAvatar'),undefined);
    await refunded(f);
  });
  await t.test('crashed legacy claims and abandoned payments settle without a client', async t => {
    const abandoned = await fixture(), claimed = await fixture();
    await claimed.payment.update({state:'submitting'});
    const future = Date.now()+31*60_000;
    const calls = provider(t, () => { throw Error('unexpected provider request'); });
    await Promise.all([reconcileLiveAvatarPayments(future),reconcileLiveAvatarPayments(future)]);
    await refunded(abandoned);
    await refunded(claimed);
    assert.equal((await claimed.create()).status,'refunded');
    assert.equal(calls.mock.callCount(),0);
  });
  await t.test('slow status checks leave refunds independent and resume after the last group', async t => {
    const jobs = await Promise.all(Array.from({length:9}, () => fixture()));
    const abandoned = await fixture();
    const now = Date.now();
    await abandoned.payment.update({state:'submitting',
      submittingAt:admin.firestore.Timestamp.fromMillis(now - 6*60_000)});
    await Promise.all(jobs.map((job, i) => job.payment.update({state:'submitted', agentId:'resume-'+i,
      submittedAt:admin.firestore.Timestamp.fromMillis(now)})));
    let time = now;
    const polled = [];
    provider(t, url => {
      time = now + 251_000;
      polled.push(url.split('/').pop());
      return reply({data:{status:'pending'}});
    });
    await reconcileLiveAvatarPayments(now, () => time);
    await refunded(abandoned);
    assert.equal(polled.length,8);
    const checkpoint = db.doc('paymentReconciliation/poll');
    assert.equal((await checkpoint.get()).exists,true);
    await reconcileLiveAvatarPayments(time, () => time);
    assert.equal(polled.length,9);
    assert.equal(new Set(polled).size,9);
    assert.equal((await checkpoint.get()).exists,false);
    await reconcileLiveAvatarPayments(now + 31*60_000);
    await Promise.all(jobs.map(refunded));
  });
  await t.test('a late confirmation cannot revive an already refunded claim', async t => {
    const f = await fixture();
    let release, start;
    const pending = new Promise(resolve => { release=resolve; });
    const claimed = new Promise(resolve => { start=resolve; });
    provider(t, async () => { start(); await pending; return reply({agent_id:'too-late'}); });
    const first = f.create();
    await claimed;
    await reconcileLiveAvatarPayments(Date.now()+6*60_000);
    release();
    assert.equal((await first).status,'refunded');
    assert.equal((await f.payment.get()).get('agentId'),undefined);
    await refunded(f);
  });
});
