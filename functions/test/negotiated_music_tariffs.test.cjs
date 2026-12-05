const {after, test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const admin = require('firebase-admin');
const {
  adminMusicLicensing, bookMusicLicense, publicMusicOffer, quoteMusicLicense,
  recordMusicDownload, roundMusicSale, settleMusicLicense,
} = require('../lib/mediaMusicLicense');

assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^127\.0\.0\.1:\d+$/);
assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST || '', /^127\.0\.0\.1:\d+$/);
const project = 'demo-hauau-tariffs';
admin.initializeApp({projectId:project, storageBucket:project + '.appspot.com'});
const db = admin.firestore();
after(() => admin.app().delete());

const operator = 'test-operator';
const checkedAt = Date.now();
const reportMonth = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Berlin'}).format(checkedAt).slice(0, 7);
const baseTariff = {
  active:true, usage:'audioDownload', country:'DE', validFrom:'2000-01-01', validUntil:'2099-12-31',
  contractReference:'Testvertrag 1', taxCode:'txcd_12345678', rateBps:500, minimumMicros:0, fixedMicros:10000, basis:'net',
};
const licenseError = err => err.details?.reason === 'music_license';
const reviewError = err => err.details?.reason === 'music_review';
const save = (terms, revision = null) => adminMusicLicensing(operator, {operation:'tariffSave', terms, revision});
const quote = (offer, extra = {}) => db.runTransaction(tx => quoteMusicLicense(tx, [offer], {
  buyerId:'buyer', method:'stripe', currency:'eur', bundle:false, grossCents:1000,
  sellerAccount:'acct_test', generation:offer.musicRights.sourceGeneration, ...extra,
}));
const publicOffer = offer => db.runTransaction(tx => publicMusicOffer(tx, offer));
const session = country => ({
  id:'cs_local_'+randomUUID(), currency:'eur', payment_status:'paid', status:'complete', amount_total:1000,
  customer_details:{address:{country}}, automatic_tax:{enabled:true, status:'complete', liability:{type:'account', account:'acct_test'}},
  total_details:{amount_tax:200, amount_shipping:0, amount_discount:0},
});
const allocations = quote => Object.fromEntries(quote.allocations.map(row => [row.society, row.royaltyMicros]));

test('a seller declaration of no society for direct rights or media without music carries zero collective licence fees', async () => {
  const {musicClaim} = require('../lib/musicRightsDeclaration');
  for(const claim of [{kind:'noMusic'}, {kind:'direct', territories:['WORLD']}]){
    const rights = musicClaim({...claim, societyRegistered:false}, 'audio');
    const offer = {mediaType:'audio', avatarId:'avatar', documentId:'track', sellerId:'test',
      mediaUrl:'https://example.invalid/original', cents:1000, currency:'eur', saleRights:true,
      musicRights:{...rights, sourceVersion:'v1', receiptId:'test'}};
    assert.equal(await quote(offer), null);
    assert.equal(await quote(offer, {method:'credits'}), null);
  }
  const {directSaleTerritories,checkDirectSaleCountry}=require('../lib/mediaMusicLicense');
  for(const kind of ['noMusic','direct']){
    const image=musicClaim({kind,societyRegistered:false,territories:['AT','DE']},'image');
    assert.deepEqual(directSaleTerritories(image),['AT','DE']);
    assert.throws(()=>checkDirectSaleCountry(directSaleTerritories(image),'FR'),reviewError);
    assert.doesNotThrow(()=>checkDirectSaleCountry(directSaleTerritories(musicClaim({...image,territories:['WORLD']},'image')),'FR'));
  }
  const registered = musicClaim({kind:'collective', societyRegistered:true, societies:['ASCAP'], territories:['US']}, 'audio');
  assert.deepEqual(registered.societies, ['ASCAP']);
  assert.throws(() => musicClaim({kind:'collective', societyRegistered:false, societies:['ASCAP'], territories:['US']}, 'audio'),
    {code:'invalid-argument'});
});

test('a download becomes available automatically only where every declared society has a matching contract', async () => {
  const id = randomUUID().toUpperCase();
  const first = 'A-'+id, second = 'B-'+id;
  const seller = db.collection('users').doc(), avatar = db.collection('avatars').doc();
  const feeVersion=require('../lib/sellerFees').sellerFeeVersion;
  await seller.set({stripeConnectAccountId:'acct_test',sellerDeclaration:{feeVersion}});
  const file = admin.storage().bucket().file(avatar.path+'/audio/original');
  await file.save(Buffer.from('local original'));
  const generation = String((await file.getMetadata())[0].generation);
  const rights = {kind:'collective', societies:[first,second], territories:['DE','AT'],
    sourceVersion:'v1', receiptId:'declaration1', workReference:'work1', sourceGeneration:generation};
  const offer = {mediaType:'audio', avatarId:avatar.id, documentId:'title', mediaName:'Werk', sellerId:seller.id,
    avatar:{ref:avatar}, mediaUrl:'gs://'+file.bucket.name+'/'+file.name,
    cents:1000, currency:'eur', saleRights:true, musicRights:rights};
  await assert.rejects(quote(offer), licenseError);
  assert.equal(await publicOffer(offer), null);
  const firstDe = await save({...baseTariff, society:first});
  await save({...baseTariff, society:second, usage:'videoDownload'});
  await save({...baseTariff, society:second, country:'FR'});
  await save({...baseTariff, society:first, country:'FR'});
  assert.equal(await publicOffer(offer), null);
  const secondDe = await save({...baseTariff, society:second, basis:'gross', rateBps:100, minimumMicros:150000, fixedMicros:20000});
  await save({...baseTariff, society:first, country:'AT', rateBps:100, fixedMicros:0});
  await seller.update({'sellerDeclaration.feeVersion':'seller-fees-v4'});
  assert.equal(await publicOffer(offer),null);
  await assert.rejects(quote(offer),licenseError);
  await seller.update({'sellerDeclaration.feeVersion':feeVersion});
  const frozenDe = await quote(offer);
  assert.ok(await publicOffer(offer));
  assert.throws(() => settleMusicLicense(frozenDe, session('AT'), checkedAt), reviewError);
  assert.throws(() => settleMusicLicense(frozenDe, session('FR'), checkedAt), reviewError);
  await save({...baseTariff, society:second, country:'AT', rateBps:100, fixedMicros:0, basis:'gross'});
  const both = await quote(offer);
  const at = settleMusicLicense(both, session('AT'), checkedAt);
  assert.deepEqual(allocations(at), {[first]:80000, [second]:100000});
  assert.equal(at.territory, 'AT');
  assert.equal(at.royaltyMicros, 180000);
  assert.throws(() => settleMusicLicense(both, session('FR'), checkedAt), reviewError);
  assert.throws(() => settleMusicLicense(both, session('DE'), Date.UTC(2100, 0, 1)), reviewError);
  await assert.rejects(quote({...offer, saleRights:false}), licenseError);
  await assert.rejects(quote(offer, {generation:'different'}), licenseError);

  await save({...firstDe.terms, basis:'gross', rateBps:250}, firstDe.revision);
  await save({...secondDe.terms, active:false}, secondDe.revision);
  const updated = await quote(offer);
  assert.throws(() => settleMusicLicense(updated, session('DE'), checkedAt), reviewError);
  const de = roundMusicSale(settleMusicLicense(both, session('DE'), checkedAt));
  assert.equal(de.territory, 'DE');
  assert.deepEqual(allocations(de), {[first]:410000, [second]:170000});
  assert.deepEqual([de.netBasisCents,de.royaltyMicros,de.reserveCents], [800,580000,58]);
  const saleId = 'sale_'+id;
  await db.runTransaction(async tx => bookMusicLicense(tx, saleId, seller.id, de));
  await assert.rejects(db.runTransaction(async tx => bookMusicLicense(tx, saleId, seller.id, de)));
  const report = await adminMusicLicensing(operator, {operation:'report',month:reportMonth});
  const sale = report.rows.filter(row => row.saleId === saleId);
  assert.equal(sale.length, 1);
  assert.deepEqual(allocations(sale[0]), allocations(de));
  assert.equal(sale[0].royaltyMicros, 580000);
  const attempt = 'download_'+id;
  for(const confirmed of [false,true,true]){
    await db.runTransaction(async tx => recordMusicDownload(tx, de, saleId, attempt, 72, checkedAt, confirmed));
  }
  const usage = await adminMusicLicensing(operator, {operation:'usage',month:reportMonth});
  const receipt = usage.rows.filter(row => row.attempt === attempt);
  assert.equal(receipt.length, 1);
  assert.equal(receipt[0].territory, 'DE');
  assert.equal(receipt[0].kind, 'completed_download');
});

test('checkout uses the billing country for seller proceeds, sale and delivery receipts, including webhook retries', async t => {
  t.mock.method(require('../lib/config'), 'activeProjectId', () => 'hauau-dev');
  const {startCampaignCart,settleCampaignCart,claimCart} = require('../lib/campaignCart');
  const {campaignFile} = require('../lib/campaignDownloads');
  const {readMediaOffer,sourceVersion,mediaKey} = require('../lib/mediaPricing');
  const {localMediaStripe,localMediaSeller,localSaleRights,seedLocalReferenceRates} = require('./localMediaStripe.cjs');
  const {declareFixtureMusicRights,silentWav} = require('./music_rights_fixture.cjs');
  const society = 'CART-'+randomUUID().toUpperCase();
  const de = {...baseTariff, society, basis:'gross', fixedMicros:20000, rateBps:500};
  await save({...de, country:'AT'});
  await save({...de, country:'DE', rateBps:100});
  await seedLocalReferenceRates();
  const seller = db.collection('users').doc(), buyer = db.collection('users').doc(), avatar = db.collection('avatars').doc();
  const page = db.collection('ownerCampaigns').doc(), song = avatar.collection('audios').doc('song');
  const file = admin.storage().bucket().file(song.path);
  const url = 'gs://'+file.bucket.name+'/'+file.name, party = localMediaSeller(), original = silentWav(500);
  await Promise.all([seller.set(party),buyer.set({walletVersion:2,credits:0}),avatar.set({userId:seller.id,isPublic:true}),
    file.save(original,{resumable:false}),song.set({...localSaleRights(seller.id), url,storagePath:file.name,originalFileName:'Test.wav',price:10,currency:'EUR'})]);
  const item = {avatarId:avatar.id,mediaType:'audio',documentId:song.id,mediaId:song.id};
  await declareFixtureMusicRights({...item,expectedUrl:url,sellerId:seller.id},
    {kind:'collective',societyRegistered:true,societies:[society],territories:['DE','AT'],workReference:'W-CART'});
  const offer = await db.runTransaction(tx => readMediaOffer(tx, item));
  await page.set({published:true,status:'published',paid:false,start:checkedAt-10000,end:checkedAt+86400000,owners:[seller.id],
    confirmed:[seller.id],items:[{...item,ownerId:seller.id,version:sourceVersion(offer)}],page:{title:'Tariftest'}});
  const stripe = localMediaStripe(), request = {campaignId:page.id,method:'stripe',requestId:randomUUID(),expectedTotal:1000,
    items:[{...item,amount:1000,currency:'eur',sellerRevision:party.sellerDisclosure.revision,deliveryConsent:'digital-media-v1'}]};
  const opened = await startCampaignCart(buyer.id,request,stripe.client);
  const order = db.doc('campaignMediaOrders/'+opened.order);
  const paid = stripe.pay((await order.get()).get('session'));
  paid.customer_details = {address:{country:'AT',postal_code:'1010',city:'Wien',line1:'Platz 1'}};
  await settleCampaignCart(paid,stripe.adapter,false);
  await settleCampaignCart(paid,stripe.adapter,false);
  const saleId = opened.order+'_0';
  const sellerSale = await seller.collection('sales').doc(saleId).get();
  assert.equal(sellerSale.get('licenseReserveCents'),52);
  const net = sellerSale.get('grossCents')-sellerSale.get('stripeFeeCents')-sellerSale.get('platformFeeCents')-52;
  assert.equal(sellerSale.get('netCents'),net);
  assert.equal((await db.doc('mediaSellerTransfers/'+mediaKey([seller.id,saleId])).get()).get('targetNet'),net);
  const report = await adminMusicLicensing(operator,{operation:'report',month:reportMonth});
  const entries = report.rows.filter(r => r.saleId===saleId);
  assert.equal(entries.length,1);
  assert.deepEqual([entries[0].territory,allocations(entries[0])],['AT',{[society]:520000}]);
  const claimed = await claimCart(buyer.id,opened.order);
  assert.equal(claimed.items.length,1);
  assert.notEqual(claimed.items[0].musicTdmReserved,true);
  const source = (await order.get()).get('lines')[0], stage = admin.storage().bucket().file('protectedMediaCheckout/'+source.stage+'/original');
  const [meta] = await stage.getMetadata();
  assert.notEqual(meta.metadata?.['TDM-Reservation'],'1');
  const args = {index:0,order:opened.order}, begin = await campaignFile(buyer.id,{...args,action:'begin'});
  const part = await campaignFile(buyer.id,{...args,action:'chunk',offset:0,attempt:begin.attempt});
  assert.deepEqual(Buffer.from(part.bytes,'base64'),original);
  await campaignFile(buyer.id,{...args,action:'finish',crc32c:meta.crc32c,attempt:begin.attempt});
  const usage = await adminMusicLicensing(operator,{operation:'usage',month:reportMonth});
  const delivery = usage.rows.find(row=>row.attempt===begin.attempt);
  assert.deepEqual([delivery.territory,delivery.societies,delivery.kind],['AT',[society],'completed_download']);

  // Same original, seller, price and payment fees. Only the confirmed rights declaration changes.
  await declareFixtureMusicRights({...item,expectedUrl:url,sellerId:seller.id},
    {kind:'direct',societyRegistered:false,territories:['DE','AT']});
  assert.deepEqual([sellerSale.get('grossCents'),sellerSale.get('platformFeeCents'),sellerSale.get('stripeFeeCents'),net],[1000,100,31,817]);
  for(const [country,worldwide] of [['DE',false],['AT',false],['FR',false],['FR',true]]){
    if(worldwide)await declareFixtureMusicRights({...item,expectedUrl:url,sellerId:seller.id},
      {kind:'direct',societyRegistered:false,territories:['WORLD']});
    const account=db.collection('users').doc();
    await account.set({walletVersion:2,credits:0});
    const direct=await startCampaignCart(account.id,{...request,requestId:randomUUID()},stripe.client);
    const directOrder=db.doc('campaignMediaOrders/'+direct.order);
    const sid=(await directOrder.get()).get('session');
    stripe.sessions.get(sid).customer_details={address:{country,postal_code:country==='AT'?'1010':country==='DE'?'10115':'75001'}};
    const authorization=stripe.authorize(sid);
    await settleCampaignCart(authorization,stripe.adapter,false);
    await settleCampaignCart(authorization,stripe.adapter,false);
    const directId=direct.order+'_0', sale=await seller.collection('sales').doc(directId).get();
    if(country==='FR'&&!worldwide){
      assert.equal(stripe.sessions.get(sid).intentStatus,'canceled');
      assert.equal(stripe.sessions.get(sid).payment_status,'unpaid');
      assert.equal(sale.exists,false);
      assert.equal((await db.doc('mediaSellerTransfers/'+mediaKey([seller.id,directId])).get()).exists,false);
      await assert.rejects(claimCart(account.id,direct.order));
      continue;
    }
    assert.equal(stripe.sessions.get(sid).intentStatus,'succeeded');
    assert.deepEqual(['grossCents','platformFeeCents','stripeFeeCents','licenseReserveCents','netCents'].map(k=>sale.get(k)),[1000,100,31,0,869]);
    assert.equal(sale.get('netCents')-net,52);
    assert.equal((await db.doc('mediaSellerTransfers/'+mediaKey([seller.id,directId])).get()).get('targetNet'),869);
    assert.equal((await claimCart(account.id,direct.order)).items.length,1);
    const currentReport=await adminMusicLicensing(operator,{operation:'report',month:reportMonth});
    assert.ok(currentReport.rows.filter(r=>r.saleId===directId).every(r=>r.royaltyMicros===0));
  }
});

test('tariff updates validate the contract and reject conflicting admin edits; all download media types are addressable', async () => {
  const society = 'TEST-'+randomUUID().toUpperCase();
  await db.doc('users/seller').set({sellerDeclaration:{feeVersion:require('../lib/sellerFees').sellerFeeVersion}});
  const initial = {...baseTariff, society};
  const saved = await save(initial);
  assert.ok(saved.revision);
  await assert.rejects(save({...initial, country:'ZZ'}), {code:'invalid-argument'});
  await assert.rejects(save({...initial, validUntil:'2000-02-30'}), {code:'invalid-argument'});
  await assert.rejects(save({...initial, rateBps:-1}), {code:'invalid-argument'});
  const competing = await Promise.allSettled([100,200].map(rateBps => save({...initial, rateBps}, saved.revision)));
  assert.equal(competing.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(competing.find(r => r.status === 'rejected').reason.code, 'aborted');
  const updated = competing.find(r => r.status === 'fulfilled').value;
  let after, listed;
  do {
    const page = await adminMusicLicensing(operator, {operation:'tariffList', ...(after && {after})});
    listed = page.rows.find(row => row.id === saved.id);
    after = page.next;
  } while (after && !listed);
  assert.equal(listed.revision, updated.revision);
  assert.equal(listed.terms.rateBps, updated.terms.rateBps);
  for(const [mediaType,usage] of [['video','videoDownload'],['image','imageDownload'],['document','documentDownload']]){
    const offer = {avatarId:'avatar', documentId:'file', mediaName:'Werk', sellerId:'seller', mediaType,
      cents:1000, currency:'eur', saleRights:true, musicRights:{kind:'collective', societies:[society], territories:['WORLD'],
        sourceVersion:'version', receiptId:'receipt', sourceGeneration:'7'}};
    await assert.rejects(quote(offer), licenseError);
    await save({...initial, usage, validFrom:'2000-01-01', validUntil:'2000-01-02'});
    await assert.rejects(quote(offer), licenseError);
    const live = await save({...initial, usage, country:'AT', rateBps:250, basis:'gross', fixedMicros:0});
    const purchase = settleMusicLicense(await quote(offer), session('AT'), checkedAt);
    assert.deepEqual(allocations(purchase), {[society]:250000});
    await save({...live.terms, active:false}, live.revision);
    await assert.rejects(quote(offer), licenseError);
  }
});
