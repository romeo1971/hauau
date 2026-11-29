const { test } = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const { spendServiceCredits, generationRef } = require('../lib/serviceCredits');
const { createPaidLiveAvatar, getPaidLiveAvatarStatus, reconcileLiveAvatarPayments } = require('../lib/liveAvatarGeneration');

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
  async function fixture(quote={credits:250,creditUnit:'cent'}) {
    const user = db.collection('users').doc(), avatar = db.collection('avatars').doc(), requestId = 'request';
    // A historical wallet is migrated on the first charge. Its 40 old units are 400 cent credits.
    await Promise.all([user.set({credits:40}), avatar.set({userId:user.id})]);
    const call = data => ({data,auth:{uid:user.id}});
    const asset = 'https://storage.googleapis.com/demo-avatar-handoff.appspot.com/avatars/' + avatar.id + '/';
    const payment = generationRef(user.id, requestId);
    const spend = () => spendServiceCredits.run(call({...quote, service:'liveAvatar', avatarId:avatar.id,
      metadata:{model:'expressive'}, generationRequestId:requestId}));
    await spend();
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
