const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const admin = require('firebase-admin');
const {startSellerOnboarding} = require('../lib/sellerOnboarding');
const {grantCreditGift} = require('../lib/creditGifts');
const {normalizeWallet} = require('../lib/centWallet');

assert.match(process.env.FIRESTORE_EMULATOR_HOST || '',/^127\.0\.0\.1:\d+$/);
admin.initializeApp({projectId:'demo-media-actions'});
after(()=>admin.app().delete());

test('Express onboarding sends approved profile fields and retries the same account', async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const db=admin.firestore(),user=db.collection('users').doc();
  await user.set({firstName:'Jane',lastName:'Example',street:'Street 1',postalCode:'10001',city:'Berlin',iban:'DO_NOT_FORWARD'});
  const accounts=new Map(), links=[];
  let loseResponse=true;
  const stripe={
    accounts:{
      create:async (data, options)=>{
        if(!accounts.has(options.idempotencyKey)) accounts.set(options.idempotencyKey,{...data,id:'acct_local',payouts_enabled:false,charges_enabled:false});
        if(loseResponse){loseResponse=false;throw Error('Network timeout');}
        return accounts.get(options.idempotencyKey);
      },
      retrieve: async ()=>[...accounts.values()][0],
    },
    accountLinks:{create: async link=>{links.push(link);return {url:'https://connect.stripe.test/link'};}},
  };
  const data={country:'DE',email:'seller@example.test',businessType:'individual',consent:'stripe-profile-v1',origin:'http://localhost:53722'};
  await assert.rejects(startSellerOnboarding(stripe,user.id,{...data,consent:null}),/bestätigen/);
  assert.equal(accounts.size,0);
  await assert.rejects(startSellerOnboarding(stripe,user.id,data,data.origin),/timeout/);
  const result=await startSellerOnboarding(stripe,user.id,data,data.origin);
  assert.equal(result.accountId,'acct_local');
  assert.equal(accounts.size,1);
  assert.equal((await user.get()).get('stripeConnectAccountId'),'acct_local');
  const account=[...accounts.values()][0];
  assert.equal(account.individual.first_name,'Jane');
  assert.equal(account.individual.address.city,'Berlin');
  assert.equal(account.individual.address.line1,'Street 1');
  assert.equal(JSON.stringify(account).includes('DO_NOT_FORWARD'),false);
  assert.match(links[0].return_url,/^http:\/\/localhost:53722\/.*seller-onboarding/);
  await startSellerOnboarding(stripe,user.id,{origin:'https://example.org'},'https://example.org');
  assert.equal(accounts.size,1);
  assert.match(links[1].refresh_url,/^https:\/\/hauau-dev.web.app\//);
  const company=db.collection('users').doc();
  await company.set({businessStreet:'Office 5',businessCity:'Bonn'});
  await startSellerOnboarding(stripe,company.id,{...data,businessType:'company',companyName:'Example GmbH'},data.origin);
  assert.equal([...accounts.values()][1].company.name,'Example GmbH');
  assert.equal([...accounts.values()][1].company.address.city,'Bonn');
});

test('gift, administrative debit and holds are auditable and exactly once',async ()=>{
  const db=admin.firestore(),user=db.collection('users').doc(),email='wallet@example.test';
  await user.set({credits:0});
  const auth={getUserByEmail:async()=>({uid:user.id})};
  const input={email,id:randomUUID(),credits:1000};
  await Promise.all([grantCreditGift(db,auth,'principal',input),grantCreditGift(db,auth,'principal',input)]);
  assert.equal((await normalizeWallet(user)).credits,1000);
  assert.equal((await user.get()).get('credits'),1000);
  assert.equal((await user.collection('transactions').get()).size,1);
  const debit={email,id:randomUUID(),action:'debit',credits:100,reason:'Korrektur'};
  await grantCreditGift(db,auth,'principal',debit);
  await grantCreditGift(db,auth,'principal',debit);
  await grantCreditGift(db,auth,'principal',{email,id:randomUUID(),action:'holdPayout',credits:0,reason:'Prüfung'});
  const status=await normalizeWallet(user);
  assert.equal(status.credits,900);
  assert.equal(status.withdrawable,0);
  assert.equal(status.payoutHold,true);
  const receipt=await db.doc('adminCreditGifts/'+input.id).get();
  assert.equal(receipt.get('balanceAfter'),1000);
  assert.ok(receipt.get('createdAt').toMillis());
});
