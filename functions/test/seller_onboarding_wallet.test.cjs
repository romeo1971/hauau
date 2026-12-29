const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const admin = require('firebase-admin');
const {startSellerOnboarding} = require('../lib/sellerOnboarding');
const {sellerUidForStripeAccount,stripeAccountBelongsTo} = require('../lib/stripeAccountOwner');
const {grantCreditGift} = require('../lib/creditGifts');
const {normalizeWallet} = require('../lib/centWallet');

assert.match(process.env.FIRESTORE_EMULATOR_HOST || '',/^127\.0\.0\.1:\d+$/);
admin.initializeApp({projectId:'demo-media-actions'});
after(()=>admin.app().delete());

test('direct card capability requires both Stripe controller properties; Standard dashboards and disconnects use their own APIs',async()=>{
  const {isDirectChargeAccount,sellerAccountStatus,sellerDashboardUrl,disconnectConnectedAccount}=require('../lib/directChargeAccount');
  const full={type:'standard',id:'acct_full',details_submitted:true,charges_enabled:true,payouts_enabled:true,
    controller:{fees:{payer:'account'},losses:{payments:'stripe'},stripe_dashboard:{type:'full'}}};
  assert.equal(sellerAccountStatus(full),'active');
  assert.equal(isDirectChargeAccount({...full,controller:{}}),false);
  assert.equal(isDirectChargeAccount({...full,controller:{...full.controller,fees:{payer:'application'}}}),false);
  assert.equal(isDirectChargeAccount({...full,controller:{...full.controller,losses:{payments:'application'}}}),false);
  const revoked=[],stripe={oauth:{deauthorize:async request=>revoked.push(request)}};
  assert.equal(await sellerDashboardUrl(stripe,full),'https://dashboard.stripe.com/');
  await assert.rejects(disconnectConnectedAccount(stripe,full,'unlink'),/Client-ID/);
  await disconnectConnectedAccount(stripe,full,'unlink','ca_example');
  assert.deepEqual(revoked,[{stripe_user_id:'acct_full',client_id:'ca_example'}]);
});

test('Standard onboarding only sends the verified email, retries once and preserves legacy ownership on explicit replacement', async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  t.mock.method(admin.auth(),'getUser',async uid=>({uid,email:'seller@example.test',emailVerified:true,disabled:false}));
  const db=admin.firestore(),user=db.collection('users').doc();
  await user.set({firstName:'Jane',lastName:'Example',street:'Street 1',postalCode:'10001',city:'Berlin',iban:'DO_NOT_FORWARD'});
  const accounts=new Map(), links=[], requests=[];
  let loseResponse=true;
  const stripe={
    accounts:{
      create:async (data, options)=>{
        requests.push(data);
        if(!accounts.has(options.idempotencyKey)) accounts.set(options.idempotencyKey,{...data,id:'acct_'+accounts.size,
          controller:{fees:{payer:'account'},losses:{payments:'stripe'},stripe_dashboard:{type:'full'}},payouts_enabled:false,charges_enabled:false});
        if(loseResponse){loseResponse=false;throw Error('Network timeout');}
        return accounts.get(options.idempotencyKey);
      },
      retrieve: async id=>[...accounts.values()].find(account=>account.id===id),
      list: async function*(){yield* accounts.values();},
    },
    accountLinks:{create: async link=>{links.push(link);return {url:'https://connect.stripe.test/link'};}},
  };
  const data={email:'seller@example.test',consent:'stripe-email-v1',origin:'http://localhost:53722'};
  await assert.rejects(startSellerOnboarding(stripe,user.id,data),/Verkäufererklärung/);
  assert.equal(requests.length,0);
  const party={kind:'trader',name:'Jane Example',street:'Street 1',postalCode:'10001',city:'Berlin',country:'DE',
    email:'seller@example.test',phone:'+49 123456'};
  const declare=(uid,extra={})=>require('../lib/sellerDisclosure').setSellerDisclosure.run({
    auth:{uid},data:{party,publish:true,fees:{accepted:true,version:'seller-fees-v5',locale:'de',
      text:['seller.feeConsent','seller.gemaRate','seller.feeExample'].map(key=>require('../../assets/lang/de.json')[key]).join('\n')},declaration:{accepted:true,version:'seller-professional-v1',
      text:require('../../assets/lang/en.json')['seller.professionalDeclaration'],locale:'en'},...extra}});
  await assert.rejects(declare(user.id,{fees:undefined}),/Verkaufsgebühren/);
  const {sellerFeeTextLocale,hasSellerFeeConsent,hasNegotiatedFeeConsent}=require('../lib/sellerFees');
  for(const locale of Object.keys(require('../src/negotiatedSellerFeeHashes.json'))){
    const catalog=require('../../assets/lang/'+locale+'.json');
    const displayed=['seller.feeConsent','seller.gemaRate','seller.feeExample'].map(key=>catalog[key]).join('\n');
    assert.equal(sellerFeeTextLocale(locale,displayed),locale);
    if(locale==='de')assert.equal(sellerFeeTextLocale('de-DE',displayed),'de');
  }
  const german=require('../../assets/lang/de.json');
  const previousExample='Rechenbeispiel in Euro bei 1,21 € Nettopreis und angenommenen Stripe-Gebühren · 1,44 − 0,15 Hauau − 0,25 Stripe − 0,13 (0,124025 GEMA + 0,005975 Hauau) = 0,91 €\n2 × 1,44 € = 2,88 € · Hauau 0,288 → 0,29 € · Musiklizenz (inkl. Rundung): 0,248050 € GEMA + 0,001950 € Hauau = 0,25 €';
  assert.equal(sellerFeeTextLocale('de',[german['seller.feeConsent'],german['seller.gemaRate'],previousExample].join('\n')),undefined);
  await assert.rejects(declare(user.id,{fees:{accepted:true,version:'seller-fees-v5',locale:'de',
    text:'Ich akzeptiere einen Verkauf ohne Gebühren.'}}),/Verkaufsgebühren/);
  assert.equal((await user.collection('sellerFeeDeclarations').get()).empty,true);
  await declare(user.id);
  await declare(user.id);
  assert.equal((await user.collection('sellerDeclarations').get()).size,1);
  const feeReceipt=user.collection('sellerFeeDeclarations').doc('seller-fees-v5');
  const confirmedFees=await feeReceipt.get();
  assert.equal(confirmedFees.get('uid'),user.id);
  assert.equal(confirmedFees.get('at').toMillis()>0,true);
  assert.equal(confirmedFees.get('minimumScope'),'seller_subtotal');
  assert.equal(confirmedFees.get('commissionRounding'),'ceil_minor_unit_per_seller_basket');
  assert.equal(confirmedFees.get('licenseRounding'),'sum_exact_work_royalties_then_ceil_per_seller');
  assert.match(confirmedFees.get('text'),/2 × 1,19 € = 2,38 €/);
  assert.match(confirmedFees.get('text'),/0,205 € GEMA \+ 0,005 € hauau = 0,21 €/);
  // An older client can still accept the old terms. The same text never authorizes a negotiated rate.
  const legacy=db.collection('users').doc();
  await legacy.set({});
  const oldConsent=german['seller.feeConsent'].split('\n').slice(0,-1).join('\n')
    .replace('Jeder zuständigen Verwertungsgesellschaft wird ihr vertraglicher Lizenzbetrag zugeordnet','Die GEMA erhält den exakten Lizenzbetrag');
  const oldText=[oldConsent,german['seller.gemaRate'],german['seller.feeExample']].join('\n');
  const oldFees={accepted:true,version:'seller-fees-v4',locale:'de',text:oldText};
  const {revision}=await declare(legacy.id,{fees:oldFees});
  const legacyReceipt=legacy.collection('sellerFeeDeclarations').doc('seller-fees-v4');
  const historical=(await legacyReceipt.get()).data();
  assert.equal(historical.text,oldText);
  await declare(legacy.id,{fees:undefined,previousRevision:revision});
  assert.equal(hasSellerFeeConsent((await legacy.get()).data()),true);
  assert.equal(hasNegotiatedFeeConsent((await legacy.get()).data()),false);
  await assert.rejects(declare(legacy.id,{fees:{...oldFees,version:'seller-fees-v5'},previousRevision:revision}),/Verkaufsgebühren/);
  await declare(legacy.id,{previousRevision:revision});
  assert.equal(hasNegotiatedFeeConsent((await legacy.get()).data()),true);
  assert.deepEqual((await legacyReceipt.get()).data(),historical);
  assert.equal((await legacy.collection('sellerFeeDeclarations').get()).size,2);
  const existing=db.collection('users').doc();
  const existingProfile=(await user.get()).data();
  existingProfile.sellerDeclaration.feeVersion='seller-fees-v3';
  await existing.set(existingProfile);
  const firstVersion={version:'seller-fees-v1',uid:existing.id,text:'Original fee statement'};
  await existing.collection('sellerFeeDeclarations').doc('seller-fees-v1').set(firstVersion);
  const secondVersion={version:'seller-fees-v2',uid:existing.id,commissionRounding:'ceil_minor_unit_per_item'};
  await existing.collection('sellerFeeDeclarations').doc('seller-fees-v2').set(secondVersion);
  const previousFees={version:'seller-fees-v3',uid:existing.id,minimumScope:'basket'};
  await existing.collection('sellerFeeDeclarations').doc(previousFees.version).set(previousFees);
  await assert.rejects(startSellerOnboarding(stripe,existing.id,data),/Verkaufsgebühren/);
  const edit={previousRevision:existingProfile.sellerDisclosure.revision,declaration:undefined};
  await assert.rejects(declare(existing.id,{...edit,fees:undefined}),/Verkaufsgebühren/);
  await declare(existing.id,edit);
  assert.equal((await existing.get()).get('sellerDeclaration.receipt'),existingProfile.sellerDeclaration.receipt);
  assert.equal((await existing.collection('sellerFeeDeclarations').get()).size,4);
  assert.deepEqual((await existing.collection('sellerFeeDeclarations').doc(previousFees.version).get()).data(),previousFees);
  assert.deepEqual((await existing.collection('sellerFeeDeclarations').doc('seller-fees-v1').get()).data(),firstVersion);
  assert.deepEqual((await existing.collection('sellerFeeDeclarations').doc('seller-fees-v2').get()).data(),secondVersion);
  await assert.rejects(startSellerOnboarding(stripe,user.id,{...data,consent:null}),/bestätigen/);
  await assert.rejects(startSellerOnboarding(stripe,user.id,{...data,consent:'stripe-profile-v1'}),/bestätigen/);
  await assert.rejects(startSellerOnboarding(stripe,user.id,{...data,email:'other@example.test'}),
    error=>error.details?.reason==='email_changed');
  assert.equal((await user.collection('sellerOnboarding').doc('current').get()).exists,false);
  assert.equal(accounts.size,0);
  await user.update({sellerDisconnectRequested:true,sellerDisconnectRequestedAt:admin.firestore.Timestamp.now(),
    sellerDisconnectRequestedAccountId:'acct_previous'});
  await assert.rejects(startSellerOnboarding(stripe,user.id,data,data.origin),/timeout/);
  const result=await startSellerOnboarding(stripe,user.id,data,data.origin);
  assert.equal(result.accountId,'acct_0');
  assert.equal(accounts.size,1);
  assert.equal((await user.get()).get('stripeConnectAccountId'),'acct_0');
  const linkedProfile=await user.get();
  for(const field of ['sellerDisconnectRequested','sellerDisconnectRequestedAt','sellerDisconnectRequestedAccountId']) {
    assert.equal(linkedProfile.get(field),undefined);
  }
  assert.equal((await user.get()).get('businessType'),undefined);
  const account=[...accounts.values()][0];
  assert.equal(await sellerUidForStripeAccount(account),user.id);
  assert.equal(await stripeAccountBelongsTo(account,'another-owner'),false);
  assert.equal(await sellerUidForStripeAccount({...account,metadata:{onboardingId:randomUUID(),userId:'another-owner'}}),user.id);
  assert.equal(await sellerUidForStripeAccount({...account,id:'acct_unbound',metadata:{userId:user.id}}),null);
  assert.equal((await user.get()).get('stripeDirectChargeAccountId'),account.id);
  assert.match(links[0].return_url,/^http:\/\/localhost:53722\/.*seller-onboarding/);
  account.email='existing-stripe-address@example.test';
  account.country='AT';
  await startSellerOnboarding(stripe,user.id,{country:'AX',origin:'https://example.org'},'https://example.org');
  assert.equal(accounts.size,1);
  assert.equal(account.email,'existing-stripe-address@example.test');
  assert.equal(account.country,'AT');
  assert.equal((await user.get()).get('sellerDisclosure.country'),'DE');
  assert.match(links[1].refresh_url,/^https:\/\/hauau-dev.web.app\//);
  const company=db.collection('users').doc();
  await company.set({businessType:'company',businessName:'Stored GmbH',businessStreet:'Office 5',businessCity:'Bonn'});
  const operation=randomUUID();
  await declare(company.id);
  await company.collection('sellerOnboarding').doc('current').set({id:operation,started:Date.now(),state:'creating',
    consent:'stripe-profile-v1',details:{country:'DE',business_type:'company',company:{name:'Stored GmbH'}}});
  await startSellerOnboarding(stripe,company.id,{...data,businessType:'company',companyName:'Example GmbH'},data.origin);
  assert.equal((await company.get()).get('businessName'),'Stored GmbH');
  const linked=await company.collection('sellerOnboarding').doc('current').get();
  assert.equal(linked.get('consent'),data.consent);
  assert.equal(linked.get('country'),undefined);
  assert.equal(linked.get('details'),undefined);
  assert.equal(requests[2].metadata.onboardingId,operation);
  assert.equal(requests.length,3);
  for (const payload of requests) {
    assert.match(payload.metadata.onboardingId,/^[0-9a-f-]{36}$/);
    assert.deepEqual(payload,{
      type:'standard', email:'seller@example.test',
      metadata:{onboardingId:payload.metadata.onboardingId},
    });
  }
  const pending=db.collection('users').doc(), pendingId=randomUUID();
  await pending.set({});
  await declare(pending.id);
  await pending.collection('sellerOnboarding').doc('current').set({id:pendingId,state:'creating',
    started:Date.now(),country:'DE',consent:'stripe-country-email-v1'});
  accounts.set('seller-'+pendingId,{id:'acct_preexisting',metadata:{onboardingId:pendingId},
    country:'AT',email:'another-stripe-address@example.test'});
  const recovered=await startSellerOnboarding(stripe,pending.id,{...data,country:'AX'},data.origin);
  assert.equal(recovered.accountId,'acct_preexisting');
  assert.equal(recovered.status,'reconnect_required');
  assert.equal(requests.length,3);
  assert.equal((await startSellerOnboarding(stripe,pending.id,data)).status,'reconnect_required');
  assert.equal((await startSellerOnboarding(stripe,pending.id,{...data,replaceAccount:'another-account'})).status,'reconnect_required');
  await assert.rejects(startSellerOnboarding(stripe,pending.id,{...data,email:'unconfirmed@example.test',replaceAccount:recovered.accountId}),
    err=>err.details?.reason==='email_changed');
  const replace={...data,replaceAccount:recovered.accountId};
  loseResponse=true;
  await assert.rejects(startSellerOnboarding(stripe,pending.id,replace),/timeout/);
  assert.equal((await pending.get()).get('stripeConnectAccountId'),recovered.accountId);
  const replacement=await startSellerOnboarding(stripe,pending.id,replace);
  assert.notEqual(replacement.accountId,recovered.accountId);
  assert.equal((await startSellerOnboarding(stripe,pending.id,replace)).accountId,replacement.accountId);
  const {isHistoricalSellerAccount}=require('../lib/stripeAccountOwner');
  assert.equal(await db.runTransaction(tx=>isHistoricalSellerAccount(tx,pending.id,recovered.accountId)),true);
  assert.equal(await db.runTransaction(tx=>isHistoricalSellerAccount(tx,user.id,recovered.accountId)),false);
  assert.equal(await sellerUidForStripeAccount(await stripe.accounts.retrieve(recovered.accountId)),null);
  assert.equal((await pending.get()).get('stripeDirectChargeAccountId'),replacement.accountId);
});

test('gift, administrative debit and holds are auditable and exactly once',async t=>{
  t.mock.method(require('../lib/campaignCatalog'),'campaignRole',async (uid,tx)=>{
    assert.ok(tx);return uid==='principal'?'principal':'none';
  });
  const db=admin.firestore(),user=db.collection('users').doc(),email='wallet@example.test';
  await user.set({credits:0});
  const auth={getUserByEmail:async()=>({uid:user.id})};
  const input={email,id:randomUUID(),credits:1000};
  await Promise.all([grantCreditGift(db,auth,'principal',input),grantCreditGift(db,auth,'principal',input)]);
  assert.equal((await normalizeWallet(user)).credits,1000);
  assert.equal((await user.get()).get('credits'),1000);
  assert.equal((await user.collection('transactions').get()).size,1);
  for(const [path,value] of [['creditPackageOrders/',{deletionUntil:Date.now()+60000}],['accountErasures/',{phase:'authentication'}]]){
    const guard=db.doc(path+user.id);
    await guard.set(value);
    await grantCreditGift(db,auth,'principal',input); // an existing receipt can still be replayed
    for(const change of [{credits:1},{action:'premium',credits:0,months:1},{action:'debit',credits:10,reason:'Korrektur'},
      {action:'freeze',credits:0,reason:'test'},{action:'holdPayout',credits:0,reason:'test'}]){
      const id=randomUUID();
      await assert.rejects(grantCreditGift(db,auth,'principal',{email,id,...change}),{code:'failed-precondition'});
      assert.equal((await db.doc('adminCreditGifts/'+id).get()).exists,false);
    }
    assert.equal((await user.get()).get('credits'),1000);
    await guard.delete();
  }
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
