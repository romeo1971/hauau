const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const admin = require('firebase-admin');
const {startCardSetup} = require('../lib/cardSetup');
const {savedCardIntent} = require('../lib/savedCardIntent');
const {authorizedMaintenance} = require('../lib/avatarHttpAccess');
const {scheduledStorageClean, advanceWeeklyMediaMaintenance, retryWeeklyMediaMaintenance} = require('../lib/weeklyMediaMaintenance');

test('card entry opens hosted setup, binds the customer and reuses the request on retry', async () => {
  const calls = [];
  const stripe = {checkout:{sessions:{create:async (params, key) => {
    calls.push({params,key}); return {url:'https://checkout.stripe.test/setup'};
  }}}};
  const request = 'one_card_setup_attempt';
  for (const [uid,customer] of [['alice','cus_a'],['alice','cus_a'],['bob','cus_b']]) {
    const result = await startCardSetup(stripe,uid,customer,request,'https://app.example');
    assert.match(result.url,/^https:/);
  }
  const {params} = calls[0];
  assert.equal(params.mode,'setup');
  assert.equal(params.customer,'cus_a');
  assert.equal(params.client_reference_id,'alice');
  assert.equal(params.success_url,'https://app.example/#/payment-methods');
  assert.equal(params.cancel_url,'https://app.example/?card_setup=cancelled#/payment-methods');
  assert.equal(params.line_items,undefined);
  assert.deepEqual(calls[0].key,calls[1].key);
  assert.notDeepEqual(calls[0].key,calls[2].key);
  await assert.rejects(startCardSetup(stripe,'alice','cus_a','bad','https://app.example'),{code:'invalid-argument'});
  assert.equal(calls.length,3);
  stripe.checkout.sessions.create = async () => ({url:null});
  await assert.rejects(startCardSetup(stripe,'alice','cus_a',request,'https://app.example'),{code:'unavailable'});
});

test('maintenance uses verified admin claims and resumes weekly work without replaying completed pages', {
  skip: !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || ''),
}, async t => {
  const projectId = 'demo-audit-' + randomUUID().slice(0,8);
  const app = admin.initializeApp({projectId, storageBucket:projectId+'.appspot.com'});
  t.after(() => app.delete());
  const intents = new Map();
  const stripe = {
    paymentMethods:{retrieve:async id => ({id,type:'card',customer:'cus_a'})},
    paymentIntents:{
      create:async (params,options) => {
        if (!intents.has(options.idempotencyKey)) intents.set(options.idempotencyKey,
          {id:'pi_test',customer:params.customer,metadata:params.metadata,status:'succeeded'});
        return intents.get(options.idempotencyKey);
      },
      retrieve:async id => [...intents.values()].find(intent => intent.id === id),
      list:async function* () {yield* intents.values();},
    },
  };
  const pay = {amount:5025,currency:'EUR',paymentMethodId:'pm_fixture', requestId:'known_card_payment_001'};
  const charge = overrides => savedCardIntent(stripe,'owner','cus_a',{...pay,...overrides});
  await assert.rejects(charge({requestId:null}),{code:'invalid-argument'});
  const firstCharges = await Promise.all([charge({}),charge({})]);
  assert.equal(firstCharges[0].id, firstCharges[1].id);
  assert.equal(intents.size,1);
  await assert.rejects(charge({amount:600}),{code:'already-exists'});
  const paymentRow = (await app.firestore().collection('savedCardPaymentOrders').get()).docs[0];
  await paymentRow.ref.update({started:Math.floor(Date.now()/1000)-25*3600,intent:admin.firestore.FieldValue.delete()});
  assert.equal((await charge({})).id,'pi_test');
  assert.equal(intents.size,1);
  t.mock.method(admin.auth(),'verifyIdToken',async (token,checkRevoked) => {
    assert.equal(checkRevoked,true);
    if (token === 'invalid') throw new Error('invalid fixture token');
    return {uid:token, isAdmin: token === 'member' ? 'true' : true};
  });
  t.mock.method(admin.auth(),'getUser',async uid => ({
    uid,disabled:uid==='disabled',customClaims:{isAdmin:uid!=='demoted'},
  }));
  await app.firestore().doc('accountErasures/erasing').set({phase:'authentication'});
  for (const [token,allowed,expected] of [['',false,401],['invalid',false,401],['member',false,403],
      ['demoted',false,403],['disabled',false,403],['erasing',false,403],['admin',true,200]]) {
    let status = 200;
    assert.equal(await authorizedMaintenance({get:() => token && 'Bearer '+token}, {sendStatus:code => {status=code;}}),allowed);
    assert.equal(status,expected);
  }
  const db = app.firestore();
  const avatars = db.collection('avatars'), state = db.doc('maintenanceJobs/weeklyMedia');
  const batch = db.batch();
  for (let n=0;n<21;n++) batch.set(avatars.doc(String(n).padStart(2,'0')),{});
  const image = avatars.doc('20').collection('images').doc('pic');
  const audio = avatars.doc('00').collection('audios').doc('track');
  batch.set(image,{url:'image'}); batch.set(audio,{url:'sound'});
  // Force one repair to fail independently. The real Firestore persists its retry.
  const doc = avatars.doc('00').collection('documents').doc('manual');
  batch.set(doc,{url:'document'});
  await batch.commit();
  let offline = true;
  t.mock.method(admin.storage(),'bucket',() => ({name:'test',getFiles:async () => {
    if (offline) throw new Error('fixture outage');
    return [[]];
  }}));
  await scheduledStorageClean.run({timestamp:'2026-11-22T03:30:00Z'});
  const first = await state.get();
  await advanceWeeklyMediaMaintenance.run({after:first});
  const second = await state.get();
  assert.equal(second.get('after'),'19');
  await advanceWeeklyMediaMaintenance.run({after:first});
  assert.ok(second.updateTime.isEqual((await state.get()).updateTime));
  await advanceWeeklyMediaMaintenance.run({after:second});
  assert.equal((await state.get()).get('done'),true);
  assert.equal((await image.get()).get('thumbUrl'),undefined,'never substitute an unverifiable original for a thumbnail');
  const retry = state.collection('retries').doc('00');
  const attempt = await retry.get();
  assert.equal(attempt.exists,true);
  offline = false;
  await retryWeeklyMediaMaintenance.run({after:attempt});
  assert.equal((await audio.get()).get('thumbUrl'),'sound');
  assert.equal((await retry.get()).exists,false);
  await scheduledStorageClean.run({timestamp:'2026-11-22T03:30:00Z'});
  assert.equal((await state.get()).get('done'),true);
});
