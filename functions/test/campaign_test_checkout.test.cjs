const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {campaignTestCheckout} = require('../lib/campaignTestCheckout');
const {getMediaStripe} = require('../lib/mediaCheckout');
const {checkoutBelongsHere, stripeKey, stripeModeMatches} = require('../lib/stripeEnvironment');

test('admin draft uses a test session for four placements and verifies the paid return', async () => {
  const origin = 'http://localhost:53722', id = randomUUID();
  const items = ['Foto A', 'Foto A', 'Foto B', 'Foto B'].map((name, i) => ({name, position:i + 1, cents:29, currency:'eur'}));
  let saved, requestKey;
  const sessionId = 'cs_test_fixture', url = 'https://checkout.stripe.com/c/pay/' + sessionId;
  const stripe = {checkout:{sessions:{
    async create(params, options) {
      assert.deepEqual(params.line_items.map(line=>line.price_data.unit_amount), [29,29,29,29,27]);
      assert.equal(params.invoice_creation.enabled,true);
      assert.equal(params.cancel_url, origin + '/kasse.html?preview=' + id);
      assert.equal(params.success_url, params.cancel_url + '&test_session={CHECKOUT_SESSION_ID}');
      assert.equal(params.metadata.type, 'hauau_admin_test');
      if(requestKey)assert.equal(options.idempotencyKey, requestKey);
      requestKey = options.idempotencyKey;
      saved = {metadata:params.metadata, livemode:false, status:'open', payment_status:'unpaid', amount_total:143, currency:'eur', url,invoice_creation:params.invoice_creation};
      return saved;
    },
    async retrieve(key) { assert.equal(key,sessionId); return saved; }
  }}};
  const run = (changes={}, uid='admin') => campaignTestCheckout(stripe,uid,origin,{id,items,expectedTotal:143,...changes},'hauau-dev');
  await assert.rejects(run({expectedTotal:116}));
  assert.deepEqual(await run(), {url,quotedTotal:143});
  assert.deepEqual(await run(), {url,quotedTotal:143});
  const back = {session:sessionId};
  await assert.rejects(run(back));
  Object.assign(saved, {status:'complete', payment_status:'paid'});
  assert.deepEqual(await run(back), {paid:true,pending:true,amountTotal:143,currency:'eur'});
  const pdf='https://pay.stripe.com/invoice/test-only/pdf',receipt='https://pay.stripe.com/receipts/test-only';
  saved.invoice={status:'paid',invoice_pdf:pdf};
  assert.deepEqual(await run(back), {paid:true,documents:[{kind:'invoice',url:pdf}],amountTotal:143,currency:'eur'});
  delete saved.metadata.pricing;
  Object.assign(saved,{amount_total:116,invoice:null,invoice_creation:null,payment_intent:{latest_charge:{paid:true,receipt_url:receipt}}});
  assert.deepEqual(await run(back),{paid:true,documents:[{kind:'receipt',url:receipt}],amountTotal:116,currency:'eur'});
  await assert.rejects(run(back,'another-admin'));
  await assert.rejects(run({...back,items:items.slice(1)}));
  await assert.rejects(run({session:''}));
  await assert.rejects(run({items:[items[0],items[0]]}));
  await assert.rejects(campaignTestCheckout(stripe,'admin','https://example.org',{id,items},'hauau-dev'));
  saved.livemode = true;
  await assert.rejects(run(back));
});

test('a live credential cannot start an admin test checkout', t => {
  const old = process.env.STRIPE_SECRET_KEY;
  t.after(() => { if(old === undefined)delete process.env.STRIPE_SECRET_KEY;else process.env.STRIPE_SECRET_KEY = old; });
  process.env.STRIPE_SECRET_KEY = 'sk_live_fixture';
  assert.throws(()=>getMediaStripe(true), /Testschlüssel/);
});

test('Dev and Prod route only their own Stripe return URLs, even in a shared sandbox', async () => {
  for (const project of ['hauau-dev','hauau-prod']) {
    const other = project === 'hauau-dev' ? 'hauau-prod' : 'hauau-dev';
    for (const domain of ['web.app','firebaseapp.com']) {
      const origin = 'https://' + project + '.' + domain;
      assert.equal(checkoutBelongsHere(origin + '/?success=true',project),true);
      assert.equal(checkoutBelongsHere(origin + '/?success=true',other),false);
      const id=randomUUID(), items=[{name:'Foto',position:1,cents:58,currency:'eur'}];
      const stripe = {checkout:{sessions:{create:async p => {
        assert.equal(p.cancel_url,origin+'/kasse.html?preview='+id);
        return {livemode:false,metadata:p.metadata,amount_total:84,currency:'eur',status:'open',url:'https://checkout.stripe.com/test'};
      }}}};
      assert.ok((await campaignTestCheckout(stripe,'admin',origin,{id,items,expectedTotal:84},project)).url);
      await assert.rejects(campaignTestCheckout(stripe,'admin',origin,{id,items},other));
    }
    assert.equal(checkoutBelongsHere('https://hauau-dev.web.app.example.org/pay',project),false);
    assert.equal(checkoutBelongsHere('http://localhost:53722/pay',project),project==='hauau-dev');
  }
});

test('Prod can use live commerce and an independent admin test key, Dev rejects live commerce', t => {
  const keys=['GCLOUD_PROJECT','STRIPE_SECRET_KEY','HAUAU_STRIPE_ADMIN_TEST_KEY'];
  const prior = keys.map(k=>process.env[k]);
  t.after(()=>keys.forEach((k,i)=>{if(prior[i]===undefined)delete process.env[k];else process.env[k]=prior[i];}));
  Object.assign(process.env,{GCLOUD_PROJECT:'hauau-prod',STRIPE_SECRET_KEY:'sk_live_fixture',HAUAU_STRIPE_ADMIN_TEST_KEY:'rk_test_fixture'});
  assert.equal(stripeKey(true),'rk_test_fixture');
  assert.equal(stripeModeMatches(false),false);
  assert.equal(stripeModeMatches(true),true);
  process.env.GCLOUD_PROJECT='hauau-dev';
  assert.throws(()=>stripeKey(),/Testschlüssel/);
});
