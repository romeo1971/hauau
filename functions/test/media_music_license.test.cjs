const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const admin=require('firebase-admin');
const {quoteMusicLicense,publicMusicOffer,permitsMusicSample,settleMusicLicense,musicCheckoutOptions,musicPriceOptions,musicProductOptions,
  allocateMusicReserve,bookMusicLicense,recordMusicDownload,adminMusicLicensing}=require('../lib/mediaMusicLicense');
const {updateCartMusicRefund,claimCart}=require('../lib/campaignCart');

assert.match(process.env.FIRESTORE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
admin.initializeApp({projectId:'demo-hauau-music-license',storageBucket:'demo-hauau-music-license.appspot.com'});
const db=admin.firestore();
after(()=>admin.app().delete());
const payTime=Date.UTC(2026,8,2,12);
const terms={active:true,tariff:'VR-OD7',territory:'DE',contractReference:'synthetischer Testvertrag',
  validFrom:'2000-01-01',validUntil:'2099-12-31',taxLiability:'seller',audioTaxCode:'txcd_12345678',musicVideoTaxCode:'txcd_23456789',
  priceOnlyBasisConfirmed:true,territoryControlConfirmed:true,standardSingleRatesConfirmed:true};
const rights={kind:'gemaFull',schema:'music-rights-v1',uid:'creator',sourceVersion:'v1',sourceGeneration:'7',receiptId:'r1',territories:['DE'],
  usage:'musicTrack',workCount:1,durationMs:180000,workReference:'Testwerk'};
const offer={mediaType:'audio',avatarId:'artist',documentId:'file',mediaName:'Titel',sellerId:'creator',musicRights:rights,
  cents:144,currency:'eur',saleRights:true};
const ctx={buyerId:'buyer',grossCents:144,currency:'eur',method:'stripe',bundle:false,sellerAccount:'acct_demo',generation:'7'};
const session={id:'cs_test_music',currency:'eur',status:'complete',payment_status:'paid',amount_total:144,
  customer_details:{address:{country:'DE'}},automatic_tax:{enabled:true,status:'complete',liability:{type:'account',account:'acct_demo'}},
  total_details:{amount_tax:23,amount_discount:0,amount_shipping:null}};

test('only covered use can leave checkout, based on a real configured contract and bound declaration',async()=>{
  const quote=(o=offer,c=ctx)=>db.runTransaction(tx=>quoteMusicLicense(tx,[o],c));
  const config0=await adminMusicLicensing('operator',{operation:'get'});
  const inactive=await adminMusicLicensing('operator',{operation:'save',revision:config0.revision,terms:{active:false}});
  await assert.rejects(quote(),e=>e.details.reason==='music_license');
  for(const kind of ['unknown','gemaPartial','direct']){
    const unlicensed={...offer,musicRights:{...rights,kind}};
    await assert.rejects(quote(unlicensed));
    assert.equal(await permitsMusicSample(unlicensed,'7'),false);
  }
  for(const r of [{kind:'noMusic',territories:['WORLD']},{kind:'direct',territories:['WORLD']}]){
    const o={...offer,musicRights:{...rights,...r,societyRegistered:false}};
    assert.equal(await quote(o,{...ctx,method:'credits',bundle:true}),null);
    assert.equal(await permitsMusicSample(o,'7'),true);
    await assert.rejects(quote(o,{...ctx,generation:'8'}));
    const external={...o,musicRights:{...o.musicRights,sourceGeneration:undefined}};
    assert.equal(await permitsMusicSample({...external,mediaUrl:'https://example.invalid/original'}),true);
    for(const mediaUrl of ['https://','https://storage.googleapis.com/'+admin.storage().bucket().name+'/secret/other-creator'])
      assert.equal(await permitsMusicSample({...external,mediaUrl}),false);
  }
  await assert.rejects(adminMusicLicensing('operator',{operation:'save',revision:inactive.revision,terms:{...terms,taxLiability:'platform'}}));
  const enabled=await adminMusicLicensing('operator',{operation:'save',revision:inactive.revision,terms});
  await assert.rejects(adminMusicLicensing('operator',{operation:'save',revision:inactive.revision,terms:{active:false}}),e=>e.code==='aborted');
  for(const c of [{method:'credits'},{method:'free'},{currency:'usd'},{bundle:true},{sellerAccount:'unknown'}])
    await assert.rejects(quote(offer,{...ctx,...c}),e=>e.details.reason==='music_license');
  await assert.rejects(db.runTransaction(tx=>quoteMusicLicense(tx,[offer,offer],ctx)),e=>e.details.reason==='music_license');
  for(const r of [{durationMs:600001},{workCount:2},{usage:'other'},{workReference:''},{territories:['AT']}]){
    await assert.rejects(quote({...offer,musicRights:{...rights,...r}}));
  }
  const t=await quote();
  await assert.rejects(quote({...offer,saleRights:false}),e=>e.details.reason==='music_license');
  assert.equal(t.contractRevision,enabled.revision);
  assert.deepEqual(musicCheckoutOptions(t).automatic_tax,{enabled:true,liability:{type:'account',account:'acct_demo'}});
  assert.equal(musicPriceOptions(t).tax_behavior,'inclusive');assert.equal(musicProductOptions(t).tax_code,terms.audioTaxCode);
  assert.equal(await permitsMusicSample(offer),false);

  const config=await adminMusicLicensing('operator',{operation:'save',revision:enabled.revision,terms:{active:false}});
  assert.equal(config.terms.active,false);
  for(const changed of [{amount_total:143},{currency:'usd'},{customer_details:{address:{country:'AT'}}},
    {automatic_tax:{...session.automatic_tax,status:'failed'}},{automatic_tax:{...session.automatic_tax,liability:{type:'self'}}},
    {total_details:null},{total_details:{...session.total_details,amount_tax:undefined}},{total_details:{...session.total_details,amount_shipping:50}}])
    assert.throws(()=>settleMusicLicense(t,{...session,...changed},payTime),e=>e.details.reason==='music_review');
  assert.throws(()=>settleMusicLicense(t,session,Date.UTC(2101,0)),e=>e.details.reason==='music_review');
  const q=settleMusicLicense(t,session,payTime);
  assert.deepEqual([q.netBasisCents,q.royaltyMicros,q.reserveCents,q.surplusMicros],[121,124025,12,-4025]);
  const minimum=settleMusicLicense({...t,grossCents:60},{...session,amount_total:60},payTime);
  let carry=0,sum=0;
  for(let i=0;i<10;i++){const a=allocateMusicReserve(minimum,carry);carry=a.surplusMicros;sum+=a.reserveCents;}
  assert.deepEqual([minimum.royaltyMicros,sum,carry],[91000,91,0]);

  const seller=db.doc('users/creator');
  await seller.set({});
  const id='sale_'+db.collection('ids').doc().id;
  await db.runTransaction(async tx=>{bookMusicLicense(tx,id,seller.id,allocateMusicReserve(q,(await tx.get(seller)).get('musicReserveSurplusMicros')));});
  assert.equal((await seller.get()).get('musicReserveSurplusMicros'),-4025);
  const report=await adminMusicLicensing('operator',{operation:'report',month:'2026-09'});
  assert.ok(report.rows.some(row=>row.saleId===id && row.netBasisCents===121 && row.reserveCents===12 && row.taxCents===23));
  const now=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin'}).format(Date.now()).slice(0,7);
  const attempt=db.collection('ids').doc().id;
  await db.runTransaction(async tx=>{recordMusicDownload(tx,t,id,attempt,321,Date.now(),true);});
  const usage=await adminMusicLicensing('operator',{operation:'usage',month:now});
  assert.ok(usage.rows.some(row=>row.saleId===id&&row.bytes===321&&row.attempt===attempt));
  const candidate={...offer,mediaUrl:'https://example.invalid/replaced',avatar:{ref:db.doc('avatars/artist')}};
  assert.equal(await db.runTransaction(tx=>publicMusicOffer(tx,candidate)),null);
});

test('refunding a rejected paid cart is tied to its paid session, recovers a lost write, and grants no download',async()=>{
  const {createHash}=require('node:crypto'),id=createHash('sha256').update(db.collection('ids').doc().id).digest('hex');
  const ref=db.doc('campaignMediaOrders/'+id);
  const checkout={...session,id:'cs_'+id,payment_intent:'pi_'+id,metadata:{type:'campaign_cart',orderKey:id}};
  await ref.create({state:'review',reason:'music_review',session:checkout.id,intent:checkout.payment_intent,total:144,currency:'eur',lines:[]});
  const rows=[];let calls=0;
  const stripe={refunds:{async *list(){yield* rows;},async create(params){
    calls++;rows.push({...params,id:'re_'+id,currency:'eur',status:'succeeded'});throw Error('response lost');
  }}};
  await updateCartMusicRefund({...checkout,id:'cs_elsewhere'},stripe);assert.equal(calls,0);
  await assert.rejects(updateCartMusicRefund(checkout,stripe),/response lost/);
  await updateCartMusicRefund(checkout,stripe);await updateCartMusicRefund(checkout,stripe);
  assert.equal(calls,1);assert.equal((await ref.get()).get('refundStatus'),'succeeded');
  await assert.rejects(claimCart('user',id),e=>e.code==='permission-denied');
});

test('a campaign music purchase through tax-inclusive checkout funds the seller once and records verified downloads separately',async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
  const {randomUUID}=require('node:crypto');
  const {startCampaignCart,settleCampaignCart}=require('../lib/campaignCart');
  const {campaignFile}=require('../lib/campaignDownloads');
  const {mediaKey,sourceVersion,readMediaOffer}=require('../lib/mediaPricing');
  const {localMediaStripe,localMediaSeller,localSaleRights}=require('./localMediaStripe.cjs');
  await require('./localMediaStripe.cjs').seedLocalReferenceRates();
  const {declareFixtureMusicRights}=require('./music_rights_fixture.cjs');
  const seller=db.collection('users').doc(),buyer=db.collection('users').doc(),avatar=db.collection('avatars').doc();
  const campaign=db.collection('ownerCampaigns').doc(),song=avatar.collection('audios').doc('demo');
  const file=admin.storage().bucket().file(song.path),original=require('./music_rights_fixture.cjs').silentWav(rights.durationMs),url='gs://'+file.bucket.name+'/'+file.name;
  const party=localMediaSeller(),input={avatarId:avatar.id,mediaType:'audio',documentId:song.id,mediaId:song.id};
  await Promise.all([seller.set(party),buyer.set({credits:0,walletVersion:2}),avatar.set({userId:seller.id,isPublic:true}),
    file.save(original,{resumable:false}),song.set({...localSaleRights(seller.id),url,storagePath:file.name,
      originalFileName:'Demo',price:1.44,currency:'EUR'})]);
  await declareFixtureMusicRights({...input,expectedUrl:url,sellerId:seller.id},rights);
  const o=await db.runTransaction(tx=>readMediaOffer(tx,input));
  await campaign.set({published:true,status:'published',paid:false,start:Date.now()-10000,end:Date.now()+86400000,
    owners:[seller.id],confirmed:[seller.id],items:[{...input,ownerId:seller.id,version:sourceVersion(o)}],page:{title:'Dokumentierter Test'}});
  const settings=await adminMusicLicensing('operator',{operation:'get'});
  await adminMusicLicensing('operator',{operation:'save',revision:settings.revision,terms});
  const stripe=localMediaStripe(), request={campaignId:campaign.id,method:'stripe',requestId:randomUUID(),expectedTotal:144,
    items:[{...input,amount:144,currency:'eur',sellerRevision:party.sellerDisclosure.revision,deliveryConsent:'digital-media-v1'}]};
  let createParams;
  const create=stripe.adapter.checkout.sessions.create;
  stripe.adapter.checkout.sessions.create=(params,options)=>{createParams=params;return create(params,options);};
  const started=await startCampaignCart(buyer.id,request,stripe.client);
  assert.equal(createParams.automatic_tax,undefined);
  assert.equal(createParams.billing_address_collection,'required');
  assert.equal(createParams.line_items[0].price_data.tax_behavior,'inclusive');
  const legacyRequest={...request,requestId:randomUUID()},legacy=await startCampaignCart(undefined,legacyRequest,stripe.client);
  const oldOrder=db.doc('campaignMediaOrders/'+legacy.order),old=(await oldOrder.get()).data();
  const legacyLines=old.lines.map(({musicLicense,...line})=>line);
  await oldOrder.update({musicRightsChecked:admin.firestore.FieldValue.delete(),platformPrice:admin.firestore.FieldValue.delete(),lines:legacyLines});
  await assert.rejects(startCampaignCart(undefined,legacyRequest,stripe.client),e=>e.details?.reason==='checkout_expired');
  assert.equal((await oldOrder.get()).get('state'),'expired');assert.equal(stripe.sessions.get(old.session).status,'expired');
  const s=stripe.pay([...stripe.sessions.keys()][0]);
  Object.assign(s,{livemode:false,customer_details:session.customer_details,total_details:session.total_details,
    automatic_tax:{enabled:true,status:'complete',liability:{type:'self'}}});
  const fakeIntent=stripe.adapter.paymentIntents.retrieve;
  stripe.adapter.paymentIntents.retrieve=async (...args)=>{
    const pi=await fakeIntent(...args),balance=pi.latest_charge.balance_transaction;
    const stripeFee=balance.fee_details.find(f=>f.type==='stripe_fee');
    balance.fee+=25-stripeFee.amount;stripeFee.amount=25;return pi;
  };
  await settleCampaignCart(s,stripe.adapter,false);await settleCampaignCart(s,stripe.adapter,false);
  const saleId=started.order+'_0',sale=await seller.collection('sales').doc(saleId).get();
  assert.deepEqual(['grossCents','stripeFeeCents','platformFeeCents','licenseReserveCents','netCents'].map(f=>sale.get(f)),[144,25,15,13,91]);
  const job=await db.doc('mediaSellerTransfers/'+mediaKey([seller.id,saleId])).get();
  assert.equal(job.get('targetNet'),91);
  assert.equal(job.get('destination'),party.stripeConnectAccountId);
  assert.equal(sale.get('payoutMethod'),'stripe_connect');
  const claimed=await claimCart(buyer.id,started.order);assert.equal(claimed.items[0].musicTdmReserved,true);
  const month=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin'}).format(Date.now()).slice(0,7);
  const downloads=async()=> (await adminMusicLicensing('operator',{operation:'usage',month})).rows.filter(row=>row.saleId===saleId);
  assert.equal((await downloads()).length,0);
  const line=(await db.doc('campaignMediaOrders/'+started.order).get()).get('lines')[0];
  const stage=admin.storage().bucket().file('protectedMediaCheckout/'+line.stage+'/original'),[meta]=await stage.getMetadata();
  assert.equal(meta.metadata['TDM-Reservation'],'1');
  assert.match(meta.metadata['TDM-Policy'],/^https:\/\/www\.gema\.de\//);
  for(let i=0;i<2;i++){
    const args={index:0,order:started.order},begin=await campaignFile(buyer.id,{...args,action:'begin'});
    const part=await campaignFile(buyer.id,{...args,attempt:begin.attempt,action:'chunk',offset:0});
    assert.deepEqual(Buffer.from(part.bytes,'base64'),original);
    const issued=(await downloads()).find(row=>row.attempt===begin.attempt);
    assert.equal(issued.kind,'download_issued');
    assert.equal(issued.completedAt,undefined);
    const finish={...args,action:'finish',attempt:begin.attempt,crc32c:meta.crc32c};
    await campaignFile(buyer.id,finish);await campaignFile(buyer.id,finish);
    assert.equal((await downloads()).find(row=>row.attempt===begin.attempt).kind,'completed_download');
  }
  assert.equal((await downloads()).length,2);

  const {startMediaCheckout,handleMediaPurchaseWebhook}=require('../lib/mediaCheckout');
  await song.update({price:2.44});
  for(const country of ['DE','AT']){
    const user=db.collection('users').doc();await user.set({walletVersion:2,credits:0});
    const single=await startMediaCheckout(user.id,{...request.items[0],amount:244,campaignId:campaign.id},stripe.client);
    const paid=stripe.pay(single.sessionId);
    Object.assign(paid,{livemode:false,customer_details:{address:{country}},automatic_tax:s.automatic_tax,
      total_details:{...session.total_details,amount_tax:39}});
    await handleMediaPurchaseWebhook(paid,admin,stripe.client,party.stripeConnectAccountId);
    await handleMediaPurchaseWebhook(paid,admin,stripe.client,party.stripeConnectAccountId);
    const key=single.orderKey,receipt=await user.collection('purchased_media').get();
    if(country==='AT'){
      assert.equal(receipt.size,0);assert.equal(stripe.refunds.size,1);
      assert.equal((await db.doc('mediaCheckoutOrders/'+key).get()).get('musicRefundState'),'refunded');
      await assert.rejects(claimCart(user.id,key));continue;
    }
    assert.equal(receipt.size,1);assert.equal(receipt.docs[0].get('cartOrder'),key);
    assert.equal(JSON.stringify(receipt.docs[0].data()).includes(url),false);
    assert.equal((await claimCart(user.id,key)).items[0].musicTdmReserved,true);
    const args={index:0,order:key};let reservations=0;
    const begin=await campaignFile(user.id,{...args,action:'begin'},()=>reservations++);
    await campaignFile(user.id,{...args,attempt:begin.attempt,action:'chunk',offset:0});
    await campaignFile(user.id,{...args,attempt:begin.attempt,action:'finish',crc32c:meta.crc32c});
    assert.equal(reservations,1);
    const usage=await adminMusicLicensing('operator',{operation:'usage',month});
    assert.equal(usage.rows.filter(row=>row.saleId===paid.id).length,1);
  }
  // A buyer can still have an old external Stripe tab without revisiting Hauau.
  const savedLink=await startCampaignCart(undefined,{...request,requestId:randomUUID(),expectedTotal:244,
    items:[{...request.items[0],amount:244}]},stripe.client);
  const stale=db.doc('campaignMediaOrders/'+savedLink.order),before=(await stale.get()).data();
  await stale.update({musicRightsChecked:admin.firestore.FieldValue.delete(),platformPrice:admin.firestore.FieldValue.delete(),directFees:admin.firestore.FieldValue.delete(),stripeAccount:admin.firestore.FieldValue.delete(),
    lines:before.lines.map(({musicLicense,...line})=>line)});
  const earlierSession=stripe.sessions.get(before.session);
  delete earlierSession.stripeAccount;
  earlierSession.applicationFeeAmount=0;
  const oldPayment=stripe.pay(before.session);
  oldPayment.customer_details={email:'old-link@example.invalid'};
  await settleCampaignCart(oldPayment,stripe.adapter,false);await settleCampaignCart(oldPayment,stripe.adapter,false);
  assert.equal((await stale.get()).get('refundStatus'),'succeeded');
  await assert.rejects(claimCart(buyer.id,stale.id,'old-link@example.invalid'));
});
