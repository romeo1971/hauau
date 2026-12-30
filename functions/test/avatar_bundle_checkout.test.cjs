const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');
const admin=require('firebase-admin');
const {startCampaignCart,settleCampaignCart,claimCart,campaignMediaCheckout}=require('../lib/campaignCart');
const {checkoutBasket}=require('../lib/mediaCheckoutBasket');
const {listAvatarBundles}=require('../lib/avatarBundleOffers');
const {sourceVersion}=require('../lib/campaignSeats');
const {mediaKey,readMediaOffer}=require('../lib/mediaPricing');
const {campaignFile}=require('../lib/campaignDownloads');
const {startMediaCheckout}=require('../lib/mediaCheckout');
const {buyMediaWithCredits}=require('../lib/mediaPurchase');
const {localSaleRights,localMediaSeller,localMediaStripe}=require('./localMediaStripe.cjs');

for(const name of ['FIRESTORE_EMULATOR_HOST','FIREBASE_STORAGE_EMULATOR_HOST'])assert.match(process.env[name]||'',/^127\.0\.0\.1:\d+$/);
admin.initializeApp({projectId:'demo-hauau-bundles',storageBucket:'demo-hauau-bundles.appspot.com'});
const db=admin.firestore(),bucket=admin.storage().bucket();
before(()=>require('./localMediaStripe.cjs').seedLocalReferenceRates(1190000));
after(()=>admin.app().delete());

test('seller minimum uses the frozen ECB valuation even when Stripe settles EUR sales in USD',()=>{
  const {nativeSellerPayouts,splitSellerAmount}=require('../lib/mediaPlatformCartAmounts');
  const payouts=nativeSellerPayouts([{id:'sale',sellerId:'A',gross:65,royaltyMicros:0}],'usd',1.30,[3],1.19);
  assert.deepEqual(payouts.get('sale'),{currency:'usd',unitsPerEuro:1.30,gross:65,commission:9,license:0,processing:3,net:53});
  const sellers=['A','A','B','B'];
  const fees=splitSellerAmount(2,sellers.map(sellerId=>({sellerId,unit:1})));
  assert.equal(fees[0]+fees[1],1);
  assert.equal(fees[2]+fees[3],1);
});

test('checkout expiration only closes the exact session bound by the platform order',async()=>{
  const key=mediaKey([randomUUID()]),ref=db.doc('campaignMediaOrders/'+key);
  const session={id:'cs_expected',status:'expired',payment_status:'unpaid',metadata:{type:'campaign_cart',orderKey:key}};
  await ref.create({state:'open',lines:[],platformPrice:{chargeCurrency:'eur'}});
  await assert.rejects(settleCampaignCart(session,localMediaStripe().adapter),/Awaiting session binding/);
  await ref.update({session:session.id});
  await assert.rejects(settleCampaignCart({...session,payment_status:'paid'},localMediaStripe().adapter),/geprüft/);
  await settleCampaignCart({...session,id:'cs_other'},localMediaStripe().adapter);
  assert.equal((await ref.get()).get('state'),'open');
  await settleCampaignCart(session,localMediaStripe().adapter);
  assert.equal((await ref.get()).get('state'),'expired');
});

const {declareFixtureMusicRights}=require('./music_rights_fixture.cjs');
async function setup(){
  const seller=db.collection('users').doc(),avatar=db.collection('avatars').doc(),bundle=avatar.collection('bundles').doc();
  const profile=localMediaSeller(),items=[];
  await Promise.all([seller.set(profile),avatar.set({userId:seller.id,isPublic:true})]);
  const playlist=avatar.collection('playlists').doc('public');
  await playlist.set({weeklySchedules:Array.from({length:7},(_,i)=>({weekday:i+1}))});
  for(const [index,type] of ['audio','image','video','document','audio'].entries()){
    const id='file'+index,object=bucket.file('avatars/'+avatar.id+'/'+type+'s/'+id);
    await object.save('original '+id,{resumable:false});
    const input={avatarId:avatar.id,mediaId:id,mediaType:type,documentId:id};
    await avatar.collection(type+'s').doc(id).set({...localSaleRights(seller.id),url:'gs://'+bucket.name+'/'+object.name,
      originalFileName:id,price:0,explicitContent:index===4,bundleOnlyIds:index===4?[bundle.id]:[]});
    await declareFixtureMusicRights({...input,expectedUrl:'gs://'+bucket.name+'/'+object.name,sellerId:seller.id},
      type==='audio'?{kind:'direct',territories:['WORLD']}:{kind:'noMusic'});
    const offer=await db.runTransaction(tx=>readMediaOffer(tx,input));
    items.push({...input,version:sourceVersion(offer),bundleOnly:index===4});
    await playlist.collection('timelineAssets').doc(id).set({type,mediaDocumentId:id});
    await playlist.collection('timelineItems').doc(id).set({assetId:id,order:index,activity:true});
  }
  await bundle.set({title:'Album',sellerId:seller.id,revision:1,items,price:3.49,currency:'EUR',creditPriceEurCents:190,releaseDate:'2026-09-10'});
  const quote={action:'startAvatarBundle',avatarId:avatar.id,bundleId:bundle.id,revision:1,amount:349,currency:'eur',
    expectedCredits:190,sellerRevision:profile.sellerDisclosure.revision,deliveryConsent:'digital-media-v1',requestId:randomUUID()};
  return {avatar,bundle,seller,items,quote};
}

const uncovered=error=>error.code==='failed-precondition'&&error.details?.reason==='credit_sale_unavailable';
const fundedBuyer=async()=>{
  const buyer=db.collection('users').doc();
  await buyer.set({walletVersion:2,credits:500});
  return buyer;
};
async function smallOffer(data,index,credits){
  const item=data.items[index];
  await data.avatar.collection(item.mediaType+'s').doc(item.documentId).update({price:credits/100,currency:'eur'});
  return {...item,playlistId:'public',itemId:item.documentId,price:credits/100,amount:credits,currency:'eur',expectedCredits:credits,
    sellerRevision:data.quote.sellerRevision,deliveryConsent:data.quote.deliveryConsent};
}

test('credit coverage prevents a new single-sale debt before charging and preserves paid delivery',async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const data=await setup(),offer=await smallOffer(data,1,1),buyer=await fundedBuyer(),stripe=localMediaStripe();
  const buy=()=>buyMediaWithCredits(buyer.id,offer,stripe.client);
  await data.seller.update({walletVersion:2,credits:100,redeemableCredits:0});
  await assert.rejects(buy(),uncovered);
  assert.equal((await buyer.get()).get('credits'),500);
  assert.equal((await buyer.collection('transactions').get()).size,0);
  assert.equal((await buyer.collection('moments').get()).size,0);
  assert.equal((await data.seller.collection('sales').get()).size,0);
  await data.seller.update({redeemableCredits:6});
  const media=require('../lib/mediaMoment'),stage=media.stageCheckoutOriginal;
  let staged;
  const change=t.mock.method(media,'stageCheckoutOriginal',async(...args)=>{
    staged=args[1];const saved=await stage(...args);
    await data.seller.update({redeemableCredits:0});
    return saved;
  });
  await assert.rejects(buy(),uncovered);
  change.mock.restore();
  assert.ok(staged);
  assert.equal((await bucket.file('protectedMediaCheckout/'+staged+'/original').exists())[0],false);
  assert.equal((await buyer.get()).get('credits'),500);
  await data.seller.update({redeemableCredits:6});
  const purchase=await buy();
  assert.equal(purchase.ok,true);
  assert.equal((await buy()).transactionId,purchase.transactionId);
  assert.equal((await buyer.get()).get('credits'),499);
  assert.equal((await data.seller.get()).get('sellerDebtCents'),0);
  assert.equal((await data.seller.get()).get('redeemableCredits'),0);
  assert.equal((await data.seller.collection('sales').get()).size,1);
});

test('credit coverage groups the real cart per seller, keeping zero net and free files',async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const [left,right]=await Promise.all([setup(),setup()]),buyer=await fundedBuyer(),stripe=localMediaStripe();
  const small=await smallOffer(left,1,6),extra=await smallOffer(left,3,1),large=await smallOffer(right,1,8);
  const free=await smallOffer(right,3,0);
  const buy=items=>startCampaignCart(buyer.id,{action:'startAvatarCart',method:'credits',items,requestId:randomUUID(),
    expectedTotal:items.reduce((sum,item)=>sum+item.expectedCredits,0)},stripe.client);
  await assert.rejects(buy([small,large]),uncovered);
  assert.equal((await buyer.get()).get('credits'),500);
  assert.equal((await buyer.collection('moments').get()).size,0);
  for(const s of [left,right])assert.equal((await s.seller.collection('sales').get()).size,0);
  assert.equal((await buy([small,extra,large,free])).ok,true);
  assert.equal((await buyer.get()).get('credits'),485);
  assert.equal((await buyer.collection('moments').get()).size,4);
  assert.equal((await left.seller.get()).get('sellerDebtCents'),0);
  assert.equal((await left.seller.get()).get('redeemableCredits'),0);
  assert.equal((await right.seller.get()).get('redeemableCredits'),1);
});

test('credit coverage rechecks bundle funds after staging and cleans every declined copy',async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const {seller,bundle,quote}=await setup(),buyer=await fundedBuyer(),stripe=localMediaStripe();
  await bundle.update({creditPriceEurCents:6});
  const request={...quote,method:'credits',expectedTotal:6,expectedCredits:6};
  const buy=(requestId=request.requestId)=>startCampaignCart(buyer.id,{...request,requestId},stripe.client);
  const order=db.doc('campaignMediaOrders/'+mediaKey(['cart',buyer.id,request.requestId]));
  await assert.rejects(buy(),uncovered);
  assert.equal((await order.get()).exists,false);
  await seller.update({walletVersion:2,credits:1,redeemableCredits:1});
  const media=require('../lib/mediaMoment'),stage=media.stageCheckoutOriginal;
  const change=t.mock.method(media,'stageCheckoutOriginal',async(...args)=>{
    const saved=await stage(...args);
    await seller.update({redeemableCredits:0});
    return saved;
  });
  await assert.rejects(buy(),uncovered);
  change.mock.restore();
  await assert.rejects(buy(),uncovered);
  const declined=await order.get();
  assert.equal(declined.get('state'),'expired');
  assert.equal(declined.get('reason'),'credit_sale_unavailable');
  for(const line of declined.get('lines')){
    assert.equal((await bucket.file('protectedMediaCheckout/'+line.stage+'/original').exists())[0],false);
    assert.equal((await db.doc('creditMediaStages/'+line.stage).get()).get('receipt').path,order.path);
  }
  assert.equal((await buyer.get()).get('credits'),500);
  assert.equal((await buyer.collection('moments').get()).size,0);
  assert.equal((await seller.collection('sales').get()).size,0);
  await seller.update({redeemableCredits:1});
  assert.equal((await buy(randomUUID())).ok,true);
  assert.equal((await buyer.get()).get('credits'),494);
  assert.equal((await seller.get()).get('sellerDebtCents'),0);
  assert.equal((await seller.collection('sales').get()).size,1);
});

test('Premium can end while the server stages a credit original, a signed cart or a bundle',async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const data=await setup(),offer=await smallOffer(data,1,100),stripe=localMediaStripe();
  const term=db.doc('ownerStorage/'+data.seller.id);
  await data.avatar.collection('images').doc(offer.documentId).update({storageTier:'premium',storageTierOwner:data.seller.id});
  const media=require('../lib/mediaMoment'),stage=media.stageCheckoutOriginal;
  t.mock.method(media,'stageCheckoutOriginal',async(...args)=>{
    const saved=await stage(...args);
    await term.update({paidUntil:Date.now()-1});
    return saved;
  });
  for(const path of ['single','cart','bundle']){
    const buyer=await fundedBuyer(),next=await fundedBuyer();
    const request=path==='bundle'?{...data.quote,method:'credits',expectedTotal:190}:
      {action:'startAvatarCart',method:'credits',items:[offer],requestId:randomUUID(),expectedTotal:100};
    const buy=uid=>path==='single'?buyMediaWithCredits(uid,offer,stripe.client):startCampaignCart(uid,request,stripe.client);
    await term.set({plan:'month',paidUntil:Date.now()+86400000});
    assert.equal((await buy(buyer.id)).ok,true);
    assert.equal((await buy(buyer.id)).ok,true);
    assert.equal((await buyer.get()).get('credits'),500-request.expectedTotal);
    assert.equal((await buyer.collection('moments').get()).size,path==='bundle'?data.items.length:1);
    await assert.rejects(buy(next.id),err=>path==='bundle'?err.code==='failed-precondition':err.details?.reason==='gallery_media_unavailable');
    assert.equal((await next.get()).get('credits'),500);
  }
});

test('a late cart charge wins before a credit purchase even after losing its session binding',async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const {avatar,items,quote,seller}=await setup(),stripe=localMediaStripe();
  const item=items[1],origin='http://127.0.0.1:19471';
  const term=db.doc('ownerStorage/'+seller.id);
  await avatar.collection('images').doc(item.documentId).update({price:3,currency:'eur',storageTier:'premium',storageTierOwner:seller.id});
  const offer={...item,playlistId:'public',itemId:item.documentId,amount:300,currency:'eur',expectedCredits:300,
    sellerRevision:quote.sellerRevision,deliveryConsent:quote.deliveryConsent};
  for(const unbound of [false,true]){
    const buyer=db.collection('users').doc();
    await buyer.set({walletVersion:2,credits:500});
    const start={action:'startAvatarCart',method:'stripe',requestId:randomUUID(),items:[offer],expectedTotal:300,origin};
    await term.set({plan:'month',paidUntil:Date.now()+86400000});
    const checkout=await startCampaignCart(buyer.id,start,stripe.client,'local',origin);
    await term.update({paidUntil:Date.now()-1});
    const ref=db.doc('campaignMediaOrders/'+checkout.order);
    await ref.update({expires:Math.floor(Date.now()/1000),...(unbound&&{session:admin.firestore.FieldValue.delete()})});
    const credit=()=>buyMediaWithCredits(buyer.id,{...offer,price:3},stripe.client);
    if(unbound){
      const session=stripe.sessions.get(checkout.session);
      session.metadata.type='other';
      await assert.rejects(credit(),/geprüft/);
      assert.equal((await ref.get()).get('state'),'open');
      session.metadata.type='campaign_cart';
      const resumed=await startCampaignCart(buyer.id,start,stripe.client,'local',origin);
      assert.equal(resumed.session,checkout.session);
    }
    await assert.rejects(credit(),/geprüft/);
    assert.equal((await buyer.get()).get('credits'),500);
    const paid=stripe.pay(checkout.session);
    if(unbound)await ref.update({session:admin.firestore.FieldValue.delete()});
    assert.equal((await credit()).momentCreated,false);
    await settleCampaignCart(paid,stripe.adapter);
    assert.equal((await ref.get()).get('state'),'paid');
    assert.equal((await buyer.get()).get('credits'),500);
    assert.equal((await buyer.collection('transactions').get()).size,1);
    assert.equal((await buyer.collection('moments').get()).size,1);
  }
});

test('basket refresh recovers a successful refund without a webhook and keeps access scoped',async()=>{
  const uid=randomUUID(),basket=mediaKey([uid]),order=mediaKey([basket]),stripe=localMediaStripe();
  const session='cs_test',intent='pi_test',amount=300,currency='eur';
  stripe.sessions.set(session,{id:session,status:'complete',payment_status:'paid',payment_intent:intent,
    amount_total:amount,currency,metadata:{type:'campaign_cart',orderKey:order}});
  const refund={id:'re_test',payment_intent:intent,status:'pending',amount,currency,metadata:{musicSessionId:session}};
  stripe.refunds.set('existing',refund);
  await db.doc('mediaCheckoutBaskets/'+basket).set({uid,groups:[{order}],origin:'http://localhost'});
  await db.doc('campaignMediaOrders/'+order).set({uid,basketId:basket,state:'review',reason:'music_review',
    session,intent,total:amount,currency,refundStatus:'pending',lines:[]});
  const check=user=>checkoutBasket(user,{action:'basketNext',basket},stripe.client,'local',undefined,startCampaignCart);
  await assert.rejects(check(randomUUID()),e=>e.code==='permission-denied');
  assert.equal((await check(uid)).refundStatus,'pending');
  refund.status='succeeded';
  assert.equal((await check(uid)).refundStatus,'succeeded');
  assert.equal((await check(uid)).refundStatus,'succeeded');
  assert.equal(stripe.refunds.size,1);
});

test('one credit payment unlocks every original, protects exclusive free singles and keeps historical ownership',async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const {avatar,bundle,seller,items,quote}=await setup();
  const only=items.at(-1),buyer=db.collection('users').doc(),stripe=localMediaStripe();
  await buyer.set({credits:500,walletVersion:2});
  const result=await listAvatarBundles({avatarId:avatar.id});
  assert.deepEqual(result.items.map(b=>[b.title,b.cents,b.creditPriceEurCents,b.releaseDate,b.explicitContent,b.items.length]),[['Album',349,190,'2026-09-10',true,5]]);
  assert.equal(result.items[0].items.at(-1).bundleOnly,true);
  const timeline=await require('../lib/mediaTimeline').getMediaTimelineOffers.run({avatarId:avatar.id},{});
  const entry=timeline.find(i=>i.documentId===only.documentId);
  assert.equal(entry.bundleOnly,true);assert.equal(entry.media.url,'');assert.equal(entry.sellerReady,false);
  const single={...only,playlistId:'public',itemId:only.documentId,price:0,amount:0,currency:'eur',expectedCredits:0};
  await assert.rejects(buyMediaWithCredits(buyer.id,single,stripe.client),/nur im Bundle/);
  await assert.rejects(startMediaCheckout(buyer.id,single,stripe.client),/nur im Bundle/);
  const campaign=db.collection('ownerCampaigns').doc();
  await campaign.set({published:true,status:'published',paid:false,start:Date.now()-10000,end:Date.now()+86400000,
    owners:[seller.id],confirmed:[seller.id],items:[{...only,ownerId:seller.id}],page:{title:'Album'}});
  await assert.rejects(startCampaignCart(buyer.id,{campaignId:campaign.id,method:'credits',requestId:randomUUID(),items:[single]},stripe.client),/nur im Bundle/);
  const prior=buyer.collection('purchased_media').doc('media_'+mediaKey([avatar.id,items[0].mediaType,items[0].documentId]));
  await prior.set({avatarId:avatar.id,type:items[0].mediaType,mediaId:items[0].mediaId,documentId:items[0].documentId,mediaUrl:'https://example.invalid/earlier',purchasedAt:new Date()});
  const request={...quote,method:'credits',expectedTotal:190};
  const buy=overrides=>startCampaignCart(buyer.id,{...request,...overrides},stripe.client);
  await assert.rejects(buy({amount:1}),/PRICE_CHANGED/);await assert.rejects(buy({revision:2}),/geändert/);
  const paid=await buy({});
  assert.equal((await buy({})).order,paid.order);
  await assert.rejects(buy({requestId:randomUUID()}),/bereits/);
  assert.equal((await buyer.get()).get('credits'),310);
  assert.equal((await seller.collection('sales').get()).size,1);
  assert.equal((await buyer.collection('transactions').get()).size,1);
  assert.equal((await buyer.collection('moments').get()).size,5);
  assert.equal((await listAvatarBundles({avatarId:avatar.id},buyer.id)).items.length,0);
  assert.equal((await prior.get()).get('mediaUrl'),'https://example.invalid/earlier');
  await bundle.delete();await avatar.collection('audios').doc(only.documentId).delete();
  const {attempt}=await campaignFile(buyer.id,{order:paid.order,index:4,action:'begin'});
  const chunk=await campaignFile(buyer.id,{order:paid.order,index:4,action:'chunk',attempt,offset:0});
  assert.equal(Buffer.from(chunk.bytes,'base64').toString(),'original '+only.mediaId);
  assert.equal(stripe.sessions.size,0);
});

test('one challenged card payment settles two sellers separately and includes a third seller’s free file',async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const [a,b,free]=await Promise.all([setup(),setup(),setup()]),buyer=db.collection('users').doc();
  await buyer.set({walletVersion:2,credits:500});
  const sources=[a,b,free],offers=[];
  for(const [index,s] of sources.entries()){
    const item=s.items[1],amount=index===2?0:201;
    await s.avatar.collection('images').doc(item.documentId).update({price:amount/100,currency:'eur'});
    offers.push({...item,playlistId:'public',itemId:item.documentId,amount,currency:'eur',expectedCredits:amount,
      sellerRevision:s.quote.sellerRevision,deliveryConsent:s.quote.deliveryConsent});
  }
  const origin='http://127.0.0.1:19471',token=randomBytes(32).toString('hex'),stripe=localMediaStripe(),returnUrls=[];
  const create=stripe.adapter.checkout.sessions.create;
  stripe.adapter.checkout.sessions.create=(params,options)=>{returnUrls.push([params.success_url,params.cancel_url]);return create(params,options);};
  const start={action:'basketStart',source:'avatars',requestId:randomUUID(),resumeToken:token,
    origin,items:[offers[2],offers[0],offers[1]],expectedTotals:{eur:402}};
  const call=(cmd,user)=>checkoutBasket(user,cmd,stripe.client,'127.0.0.1',origin,startCampaignCart);
  await assert.rejects(call({...start,expectedTotals:{eur:401}},buyer.id),/Gesamtpreis/);
  const [first,parallel]=await Promise.all([call(start,buyer.id),call(start,buyer.id)]);
  assert.deepEqual(first,parallel);
  const next={action:'basketNext',basket:first.basket,resumeToken:token};
  assert.equal(first.state,'open');assert.equal(first.totalGroups,1);assert.equal(stripe.sessions.size,1);
  assert.equal(first.resumePage,origin+'/promotion.html?basket='+first.basket+'#resume='+token);
  for(const collection of ['mediaCheckoutBaskets','mediaDirectFeeBaskets']){
    const url='http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/projects/'+admin.app().options.projectId+
      '/databases/(default)/documents/'+collection+'/'+first.basket;
    assert.equal((await fetch(url)).status,403);
  }
  assert.equal(returnUrls[0][0],origin+'/promotion.html?basket='+first.basket+'&order='+first.order+'&checkout={CHECKOUT_SESSION_ID}');
  assert.equal(returnUrls[0][1],origin+'/promotion.html?basket='+first.basket+'&cancelled=true');
  await assert.rejects(call({...next,resumeToken:'0'.repeat(64)}),e=>e.code==='permission-denied');
  await assert.rejects(call(next,'another-account'),e=>e.code==='permission-denied');
  assert.deepEqual(await call(next),first);
  assert.equal((await call(start,buyer.id)).session,first.session);
  const pending=stripe.sessions.get(first.session);
  assert.equal(pending.stripeAccount,undefined);assert.equal(pending.applicationFeeAmount,0);
  assert.equal(pending.amount_total,402);assert.equal(pending.captureMethod,'manual');assert.equal(pending.challenge,'challenge');
  stripe.authorize(first.session);
  const done=await call(next);
  assert.equal(done.state,'paid');assert.deepEqual([...done.paidItemIndexes].sort(),[0,1,2]);
  assert.deepEqual(done.paidOrders,[first.order]);assert.equal(done.purchasePages.length,1);
  assert.deepEqual(await call(start,buyer.id),done);assert.equal(stripe.sessions.size,1);
  const sales=await Promise.all([a,b].map(async s=>(await s.seller.collection('sales').get()).docs[0]));
  assert.deepEqual(sales.map(s=>s.get('platformFeeCents')),[21,21]);
  assert.equal(sales.reduce((n,s)=>n+s.get('stripeFeeCents'),0),31);
  assert.ok(sales.every(s=>s.get('payoutMethod')==='stripe_connect'));
  const route=db.doc('mediaChargeSettlements/ch_'+first.session),parts=(await route.get()).get('cartLines');
  const target=parts.find(p=>p.sellerId===a.seller.id);
  const event={object:'refund',id:'re_target',charge:route.id,currency:'eur',amount:201,status:'succeeded',metadata:{hauau_line:target.id},
    balance_transaction:{id:'txn_target',currency:'eur',amount:-201,fee:0}};
  const reconcile=require('../lib/mediaSettlementAdjustments').reconcileSaleEvent;
  t.mock.method(stripe.adapter.refunds,'retrieve',async()=>event);
  await reconcile({type:'refund.updated',data:{object:event}},stripe.adapter);
  await reconcile({type:'refund.updated',data:{object:event}},stripe.adapter);
  assert.equal((await sales[0].ref.get()).get('reversedGrossCents'),201);
  assert.equal((await sales[1].ref.get()).get('reversedGrossCents'),undefined);
  assert.equal((await route.collection('platformRefunds').doc(event.id).get()).get('lines')[0].cumulativeRefundedMinor,201);
  assert.equal((await buyer.collection('moments').count().get()).data().count,3);
  await assert.rejects(claimCart('unrelated',first.order),e=>e.code==='permission-denied');
  const guest=await call({...start,requestId:randomUUID()});
  const guestNext={action:'basketNext',basket:guest.basket,resumeToken:token};
  stripe.sessions.get(guest.session).customer_details={email:'demo-basket@example.invalid'};
  stripe.sessions.get(guest.session).authenticationFlow='frictionless';
  stripe.authorize(guest.session);
  const partial=await call(guestNext);
  assert.equal(partial.state,'expired');assert.deepEqual(partial.paidOrders,[]);
  assert.deepEqual(partial.paidItemIndexes,[]);assert.equal(stripe.sessions.get(guest.session).intentStatus,'canceled');
  assert.deepEqual(await call(guestNext),partial);
  const creditBuyer=db.collection('users').doc();
  await creditBuyer.set({walletVersion:2,credits:500});
  const credit={action:'startAvatarCart',method:'credits',items:offers,requestId:randomUUID(),expectedTotal:402};
  const paidCredit=await startCampaignCart(creditBuyer.id,credit,stripe.client);
  assert.equal((await startCampaignCart(creditBuyer.id,credit,stripe.client)).order,paidCredit.order);
  assert.equal((await creditBuyer.get()).get('credits'),98);
  const creditSales=await Promise.all([a,b].map(async s=>(await s.seller.collection('sales').where('method','==','credits').get()).docs[0]));
  assert.equal(creditSales.reduce((n,row)=>n+row.get('platformFeeCents'),0),42);
});

test('four mixed-currency titles produce one buyer charge, three native USD transfers and one targeted reversal',async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  await require('./localMediaStripe.cjs').seedLocalReferenceRates(1190000);
  const [a,b,c]=await Promise.all([setup(),setup(),setup()]);
  const recipient=new Map(await Promise.all([a,b,c].map(async shop=>
    [shop.seller.id,(await shop.seller.get()).get('stripeConnectAccountId')])));
  const stripe=localMediaStripe(),buyer=db.collection('users').doc();await buyer.set({});
  const items=[];
  for(const [shop,index,currency,amount] of [[a,0,'usd',119],[a,1,'usd',119],[b,2,'usd',119],[c,3,'eur',100]]){
    const item=shop.items[index];
    await shop.avatar.collection(item.mediaType+'s').doc(item.documentId).update({price:amount/100,currency});
    items.push({...item,playlistId:'public',itemId:item.documentId,amount,currency,sellerRevision:shop.quote.sellerRevision});
  }
  const call=data=>checkoutBasket(buyer.id,data,stripe.client,'local',undefined,startCampaignCart);
  const quoteRequest={action:'basketQuote',source:'avatars',items,expectedTotals:{eur:100,usd:357}};
  const tiny=c.avatar.collection(items[3].mediaType+'s').doc(items[3].documentId);
  await tiny.update({price:0.01});
  await assert.rejects(call({...quoteRequest,items:[...items.slice(0,3),{...items[3],amount:1}],expectedTotals:{eur:1,usd:357}}),
    e=>e.details?.reason==='seller_fee_coverage');
  await tiny.update({price:1});
  const price=await call(quoteRequest);
  assert.equal(price.chargeCurrency,'usd');assert.equal(price.reference.usdPerEur,1.19);
  assert.equal(price.chargeTotalMinor,476);assert.equal(price.items[3].chargeMinor,119);
  const start={...quoteRequest,action:'basketStart',requestId:randomUUID(),items:items.map(i=>({...i,deliveryConsent:'digital-media-v1'}))};
  await assert.rejects(call(start),e=>e.details?.reason==='quote_changed');
  const order=await call({...start,quoteId:price.quoteId}),next={action:'basketNext',basket:order.basket};
  const session=stripe.sessions.get(order.session);session.balanceCurrency='usd';
  stripe.authorize(session.id);
  assert.equal((await call(next)).state,'paid');assert.equal(stripe.sessions.size,1);
  const route=db.doc('mediaChargeSettlements/ch_'+session.id),settled=await route.get();
  assert.equal(settled.get('balanceAmount'),476);assert.equal(settled.get('balanceFee'),31);
  const {processConnectSale,connectTransferRef}=require('../lib/mediaConnectSettlement');
  const parts=settled.get('cartLines'),jobs=[];
  const outstanding={id:'re_unassigned',object:'refund',charge:route.id,currency:'usd',amount:17,status:'pending',metadata:{}};
  const refunds=new Map([[outstanding.id,outstanding]]);
  t.mock.method(stripe.adapter.refunds,'retrieve',async id=>refunds.get(id));
  const handle=source=>require('../lib/mediaSettlementAdjustments').reconcileSaleEvent({type:'refund.updated',data:{object:source}},stripe.adapter);
  const first=connectTransferRef(a.seller.id,parts.find(p=>p.sellerId===a.seller.id).id);
  await handle(outstanding);
  await processConnectSale(first,stripe.adapter,false);
  assert.equal(stripe.transfers.size,0);
  assert.match((await first.get()).get('lastError'),/assignment/);
  outstanding.status='canceled';await handle(outstanding);
  for(const shop of [a,b,c]){
    const lines=parts.filter(p=>p.sellerId===shop.seller.id),ref=connectTransferRef(shop.seller.id,lines[0].id);
    jobs.push(ref);await processConnectSale(ref,stripe.adapter,false);await processConnectSale(ref,stripe.adapter,false);
    const money=(await ref.get()).get('amounts.payout');
    assert.equal(money.currency,'usd');assert.equal(money.commission,shop===a?24:12);
    assert.equal((await ref.get()).get('transferredCents'),money.net);
  }
  assert.equal(stripe.transfers.size,3);
  const movements=[...stripe.transfers.values()];
  assert.equal(new Set(movements.map(m=>m.destination)).size,3);
  for(const [seller,account] of recipient){
    const movement=movements.find(m=>m.destination===account);
    assert.ok(movement);
    assert.equal(movement.metadata.sellerId,seller);
    const sale=parts.find(p=>p.sellerId===seller);
    assert.equal(movement.metadata.settlementId,connectTransferRef(seller,sale.id).id);
  }
  assert.ok(movements.every(m=>m.currency==='usd'&&m.source_transaction===route.id));
  assert.equal(movements.reduce((n,m)=>n+m.amount,0),476-48-31);
  const target=parts.find(p=>p.sellerId===b.seller.id);
  const refund={id:'re_usd',object:'refund',charge:route.id,currency:'usd',amount:119,status:'succeeded',metadata:{},
    balance_transaction:{id:'txn_usd_refund',amount:-119,fee:0,currency:'usd'}};
  refunds.set(refund.id,refund);
  const otherPending={...outstanding,id:'re_other',status:'pending'};refunds.set(otherPending.id,otherPending);
  await handle(otherPending);await handle(refund);
  assert.equal((await route.collection('adjustmentReviews').doc(refund.id).get()).get('state'),'needs_line_assignment');
  refund.metadata.hauau_line=target.id;
  await handle(refund);await handle(refund);
  for(const ref of jobs)await processConnectSale(ref,stripe.adapter,false);
  assert.equal(stripe.reversals.size,1);
  const reversal=[...stripe.reversals.values()][0];
  assert.equal(reversal.currency,'usd');assert.equal(reversal.transfer,movements.find(m=>m.destination===recipient.get(b.seller.id)).id);
  assert.deepEqual((await db.doc('campaignMediaOrders/'+order.order).get()).get('revokedFileIndexes'),[Number(target.id.split('_').at(-1))]);
});

test('a retired offer currency prevents a new bundle or free order and closes an unpaid historical reservation',async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const {avatar,bundle,quote,items}=await setup(),buyer=db.collection('users').doc(),stripe=localMediaStripe();
  t.mock.method(require('../lib/mediaCheckout'),'getMediaStripe',()=>stripe.adapter);
  await buyer.set({walletVersion:2,credits:500});
  const start=()=>startCampaignCart(buyer.id,{...quote,method:'stripe',expectedTotal:349},stripe.client);
  const guard=db.doc('creditPackageOrders/'+buyer.id);
  await guard.set({deletionUntil:Date.now()+60000});
  await assert.rejects(start(),{code:'failed-precondition'});
  assert.equal(stripe.sessions.size,0);
  await guard.delete();
  const open=await start();
  const {assertDeletableAccount}=require('../lib/avatarDeletion');
  const check=()=>db.runTransaction(tx=>assertDeletableAccount(tx,buyer.id));
  await assert.rejects(check(),{code:'failed-precondition'});
  const reserved=db.doc('campaignMediaOrders/'+open.order),prior=await reserved.get();
  await reserved.update({currency:'gbp',lines:prior.get('lines').map(l=>({...l,currency:'gbp'}))});
  stripe.sessions.get(open.session).currency='gbp';
  const status=await campaignMediaCheckout.run({action:'avatarOrderStatus',order:open.order},{auth:{uid:buyer.id}});
  assert.equal(status.expired,true);assert.equal(stripe.sessions.get(open.session).status,'expired');
  await check();
  await bundle.update({currency:'CHF'});
  assert.deepEqual((await listAvatarBundles({avatarId:avatar.id})).items,[]);
  for(const method of ['stripe','credits'])await assert.rejects(startCampaignCart(buyer.id,{...quote,method,currency:'chf',
    requestId:randomUUID(),expectedTotal:method==='credits'?190:349},stripe.client),/EUR oder USD/);
  const single=items[1];
  await avatar.collection('images').doc(single.documentId).update({currency:'GBP',isFree:true});
  await assert.rejects(buyMediaWithCredits(buyer.id,{...single,playlistId:'public',itemId:single.documentId,currency:'gbp',price:0,expectedCredits:0},stripe.client),/EUR oder USD/);
  assert.equal((await buyer.get()).get('credits'),500);assert.equal(stripe.sessions.size,1);
  await require('./localMediaStripe.cjs').seedLocalReferenceRates();
  await bundle.update({currency:'USD'});
  const dollar=await startCampaignCart(buyer.id,{...quote,method:'stripe',currency:'usd',requestId:randomUUID(),expectedTotal:349},stripe.client);
  assert.equal(stripe.sessions.get(dollar.session).currency,'usd');assert.equal(stripe.sessions.get(dollar.session).amount_total,349);
});

test('five files share a checkout after the seller supplies the external title as a protected original',async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const {avatar,seller,items,quote}=await setup(),buyer=db.collection('users').doc(),stripe=localMediaStripe();
  await buyer.set({});
  const offers=items.filter(item=>!item.bundleOnly).map(item=>({...item,playlistId:'public',itemId:item.documentId,
    amount:200,currency:'eur',sellerRevision:quote.sellerRevision,deliveryConsent:quote.deliveryConsent}));
  await Promise.all(offers.map(i=>avatar.collection(i.mediaType+'s').doc(i.documentId).update({price:2,currency:'eur'})));
  const externalUrl='https://media.example.invalid/author-copy.pdf',externalId='archive';
  const external={...offers[0],documentId:externalId,mediaId:externalId,itemId:externalId,mediaType:'document'};
  const playlist=avatar.collection('playlists').doc('public');
  await Promise.all([avatar.collection('documents').doc(externalId).set({...localSaleRights(seller.id),url:externalUrl,price:2,currency:'eur'}),
    playlist.collection('timelineItems').doc(externalId).set({assetId:externalId,order:8,activity:true}),
    playlist.collection('timelineAssets').doc(externalId).set({type:'document',mediaDocumentId:externalId})]);
  await declareFixtureMusicRights({...external,sellerId:seller.id,expectedUrl:externalUrl},{kind:'noMusic'});
  const request={action:'startAvatarCart',method:'stripe',requestId:randomUUID(),items:[...offers,external],expectedTotal:1000};
  await assert.rejects(startCampaignCart(undefined,{...request,action:'startAvatarGuest'},stripe.client),/Ungültiger Warenkorb/);
  await assert.rejects(startCampaignCart(buyer.id,request,stripe.client),/Originaldatei fehlt/);
  const stored=bucket.file('avatars/'+avatar.id+'/documents/'+externalId);
  await stored.save('protected PDF',{resumable:false});
  const url='gs://'+bucket.name+'/'+stored.name;
  await avatar.collection('documents').doc(externalId).update({url});
  await declareFixtureMusicRights({...external,sellerId:seller.id,expectedUrl:url},{kind:'noMusic'});
  const start=await startCampaignCart(buyer.id,request,stripe.client);
  assert.deepEqual(await startCampaignCart(buyer.id,request,stripe.client),start);
  assert.equal(stripe.sessions.size,1);
  const paid=stripe.pay(start.session);
  assert.equal(stripe.sessions.get(start.session).stripeAccount,undefined);
  await settleCampaignCart(paid,stripe.adapter,true,'acct_unrelated');
  assert.equal((await buyer.collection('transactions').get()).size,0);
  await settleCampaignCart(paid,stripe.adapter,true);
  await settleCampaignCart(paid,stripe.adapter,true);
  const result=await campaignMediaCheckout.run({action:'avatarOrderStatus',order:start.order},{auth:{uid:buyer.id}});
  assert.equal(result.paid,true);assert.equal(result.purchasePage,start.purchasePage);
  const claimed=await claimCart(buyer.id,start.order);
  assert.equal(claimed.items.length,5);assert.equal(claimed.items.filter(i=>i.externalUrl).length,0);
  await assert.rejects(claimCart('unrelated',start.order),e=>e.code==='permission-denied');
  assert.equal((await buyer.collection('transactions').count().get()).data().count,5);
  assert.equal((await seller.collection('sales').count().get()).data().count,5);
  assert.equal((await seller.collection('sales').get()).docs.reduce((n,s)=>n+s.get('platformFeeCents'),0),100);
});

test('a guest buys a bundle with a separate track and claims all files with the checkout email',async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const {avatar,bundle,items,quote,seller}=await setup(),stripe=localMediaStripe(),buyer=db.collection('users').doc();
  const start=(lines,total,requestId=randomUUID())=>startCampaignCart(undefined,{action:'startAvatarGuest',method:'stripe',items:lines,requestId,expectedTotal:total},stripe.client);
  const individual={...items[0],playlistId:'public',itemId:items[0].documentId,amount:0,currency:'eur'};
  await assert.rejects(start([quote,individual],349),/mehrfach/);
  const extraId='zz-extra',original=bucket.file('avatars/'+avatar.id+'/audios/'+extraId);
  await original.save('extra track',{resumable:false});
  const list=avatar.collection('playlists').doc('public');
  await Promise.all([
    avatar.collection('audios').doc(extraId).set({...localSaleRights(seller.id),
      url:'gs://'+bucket.name+'/'+original.name,originalFileName:'Extra song',price:2,currency:'EUR'}),
    list.collection('timelineItems').doc(extraId).set({assetId:extraId,order:10,activity:true}),
    list.collection('timelineAssets').doc(extraId).set({type:'audio',mediaDocumentId:extraId}),
  ]);
  const extra={...individual,mediaId:extraId,documentId:extraId,itemId:extraId,amount:200,
    sellerRevision:quote.sellerRevision,deliveryConsent:quote.deliveryConsent};
  await declareFixtureMusicRights({...extra,expectedUrl:'gs://'+bucket.name+'/'+original.name,sellerId:seller.id},{kind:'direct',territories:['WORLD']});
  const term=db.doc('ownerStorage/'+seller.id);
  await avatar.collection('audios').doc(extraId).update({storageTier:'premium',storageTierOwner:seller.id});
  await assert.rejects(start([extra],200),err=>err.details?.reason==='gallery_media_unavailable');
  assert.equal(stripe.sessions.size,0);
  await term.set({plan:'month',paidUntil:Date.now()+86400000});
  let invoice;
  const realCreate=stripe.adapter.checkout.sessions.create;
  t.mock.method(stripe.adapter.checkout.sessions,'create',async(params,options)=>{invoice=params.line_items;return realCreate(params,options);});
  const id=randomUUID(),order=await start([quote,extra],549,id);
  await term.update({paidUntil:Date.now()-1});
  await assert.rejects(start([extra],200),err=>err.details?.reason==='gallery_media_unavailable');
  assert.deepEqual(await start([quote,extra],549,id),order);
  assert.deepEqual(invoice.map(i=>[i.price_data.product_data.name,i.price_data.unit_amount]).sort(),[['Album',349],['Extra song',200]]);
  t.mock.method(admin.auth(),'getUserByEmail',async()=>{throw Object.assign(Error('guest'),{code:'auth/user-not-found'});});
  stripe.sessions.get(order.session).customer_details={email:'demo@example.invalid'};
  const session=stripe.pay(order.session);
  await settleCampaignCart(session,stripe.adapter,true);await settleCampaignCart(session,stripe.adapter,true);
  await assert.rejects(claimCart(buyer.id,order.order,'another@example.invalid'),/Konto/);
  await buyer.set({credits:0});
  const owned=await claimCart(buyer.id,order.order,'demo@example.invalid');
  assert.equal(owned.items.length,6);assert.equal((await buyer.collection('moments').get()).size,6);
  const lines=(await db.doc('campaignMediaOrders/'+order.order).get()).get('lines');
  const file={order:order.order,index:lines.findIndex(line=>line.documentId===extraId)};
  // A buyer can wait two days. The short download window starts on request.
  const twoDaysLater=Date.now()+2*86400000;
  const clock=t.mock.method(Date,'now',()=>twoDaysLater);
  const {attempt}=await campaignFile(buyer.id,{...file,action:'begin'});
  const chunk=await campaignFile(buyer.id,{...file,action:'chunk',attempt,offset:0});
  clock.mock.restore();
  assert.equal(Buffer.from(chunk.bytes,'base64').toString(),'extra track');
  await bundle.update({price:0,revision:2});
  const freeBuyer=db.collection('users').doc();await freeBuyer.set({});
  const free=await startCampaignCart(freeBuyer.id,{...quote,avatarId:avatar.id,revision:2,requestId:randomUUID(),method:'credits',amount:0,expectedTotal:0,expectedCredits:0},()=>{throw Error('Unexpected Stripe call');});
  assert.equal(free.ok,true);assert.equal((await freeBuyer.collection('moments').get()).size,5);
});

test('public catalog paginates by member count and keeps a private avatar private',async()=>{
  const {avatar,bundle}=await setup(),row=(await bundle.get()).data();
  const batch=db.batch();
  for(let n=0;n<9;n++)batch.set(avatar.collection('bundles').doc('album-'+n),row);
  await batch.commit();
  const first=await listAvatarBundles({avatarId:avatar.id});
  const next=await listAvatarBundles({avatarId:avatar.id,after:first.next});
  assert.equal(first.items.length,8);assert.equal(next.items.length,2);
  assert.equal(next.next,null);assert.equal(new Set([...first.items,...next.items].map(i=>i.bundleId)).size,10);
  await avatar.update({isPublic:false});
  assert.deepEqual(await listAvatarBundles({avatarId:avatar.id}),{items:[],next:null});
});

test('authenticated card orders confirm on return, safely renew an expired session, and keep their original delivery',async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const {bundle,quote}=await setup(),buyer=db.collection('users').doc(),stripe=localMediaStripe();
  await buyer.set({walletVersion:2,credits:0});
  t.mock.method(require('../lib/mediaCheckout'),'getMediaStripe',stripe.client);
  const request={...quote,method:'stripe',expectedTotal:349,origin:'http://127.0.0.1:19471'};
  const start=r=>startCampaignCart(buyer.id,r,stripe.client,'local',r.origin);
  const status=(order,uid=buyer.id)=>campaignMediaCheckout.run({action:'avatarOrderStatus',order},{auth:{uid}});
  const first=await start(request);
  assert.equal((await status(first.order)).paid,false);
  await assert.rejects(status(first.order,randomUUID()),/Zugriff/);
  const firstSession=[...stripe.sessions.values()][0];
  await stripe.adapter.checkout.sessions.expire(firstSession.id,{}, {stripeAccount:firstSession.stripeAccount});
  await assert.rejects(start(request),err=>err.details?.reason==='checkout_expired');
  assert.equal((await status(first.order)).expired,true);
  const next=await start({...request,requestId:randomUUID()});
  assert.equal(next.purchasePage,request.origin+'/promotion.html?order='+next.order);
  await bundle.delete();
  stripe.pay([...stripe.sessions.keys()][1]);
  assert.equal((await status(next.order)).paid,true);
  assert.equal((await status(next.order)).purchasePage,next.purchasePage);
  assert.equal((await buyer.collection('moments').get()).size,5);
  assert.equal((await buyer.collection('transactions').get()).size,1);
});

test('a full-size album completes in one purchase and the final file is downloadable',async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const {maxBundleFiles}=require('../lib/avatarBundleLimits');
  const {avatar,bundle,seller,items,quote}=await setup(),buyer=db.collection('users').doc();
  const original=(await avatar.collection('audios').doc(items[0].documentId).get()).get('url');
  const batch=db.batch(),refs=[];
  for(let i=items.length;i<maxBundleFiles;i++){
    const ref=avatar.collection('audios').doc('extra-'+i);
    batch.create(ref,{...localSaleRights(seller.id),url:original,originalFileName:'Track '+i,price:0});
    refs.push(ref);
  }
  await batch.commit();
  for(let i=0;i<refs.length;i+=8)await Promise.all(refs.slice(i,i+8).map(ref=>declareFixtureMusicRights({
    avatarId:avatar.id,documentId:ref.id,mediaType:'audio',expectedUrl:original,sellerId:seller.id},{kind:'direct',territories:['WORLD']})));
  for(const doc of await db.getAll(...refs)){
    items.push({mediaType:'audio',mediaId:doc.id,documentId:doc.id,bundleOnly:false,
      version:sourceVersion({key:mediaKey([avatar.id,'audio',doc.id]),sellerId:seller.id,mediaUrl:original,sourceCreatedAt:doc.createTime})});
  }
  await bundle.update({items});await buyer.set({credits:200,walletVersion:2});
  const purchase=await startCampaignCart(buyer.id,{...quote,method:'credits',expectedTotal:190},()=>{throw Error('Unexpected Stripe call');});
  assert.equal((await buyer.collection('moments').count().get()).data().count,maxBundleFiles);
  assert.equal((await buyer.get()).get('credits'),10);
  const args={index:maxBundleFiles-1,order:purchase.order};
  const {attempt}=await campaignFile(buyer.id,{...args,action:'begin'});
  const chunk=await campaignFile(buyer.id,{...args,attempt,action:'chunk',offset:0});
  assert.equal(Buffer.from(chunk.bytes,'base64').toString(),'original file0');
});

test('licensed signed card checkout keeps the original behind five counted downloads and refunds an unsupported buyer once',async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const {handleMediaPurchaseWebhook}=require('../lib/mediaCheckout');
  const {adminMusicLicensing}=require('../lib/mediaMusicLicense');
  const {avatar,seller,items,quote}=await setup(),source=avatar.collection('audios').doc(items[0].documentId);
  const sellerAccount=(await seller.get()).get('stripeConnectAccountId'),raw=(await source.get()).get('url');
  const durationMs=1000, original=require('./music_rights_fixture.cjs').silentWav(durationMs);
  await Promise.all([bucket.file(source.path).save(original,{resumable:false,contentType:'audio/wav'}),
    source.update({price:1.44,currency:'EUR'})]);
  await declareFixtureMusicRights({...items[0],expectedUrl:raw,sellerId:seller.id},{kind:'gemaFull',territories:['DE'],workReference:'Testwerk',
    durationMs,workCount:1,usage:'musicTrack'});
  const before=await adminMusicLicensing('example-admin',{operation:'get'});
  await adminMusicLicensing('example-admin',{operation:'save',revision:before.revision,terms:{
    active:true,tariff:'VR-OD7',territory:'DE',contractReference:'synthetischer Testvertrag',validFrom:'2000-01-01',validUntil:'2099-12-31',
    taxLiability:'seller',audioTaxCode:'txcd_12345678',musicVideoTaxCode:'txcd_23456789',priceOnlyBasisConfirmed:true,
    territoryControlConfirmed:true,standardSingleRatesConfirmed:true}});
  const stripe=localMediaStripe(),input={...items[0],amount:144,currency:'eur',sellerRevision:quote.sellerRevision,
    deliveryConsent:quote.deliveryConsent,playlistId:'public',itemId:items[0].documentId};
  const offers=await require('../lib/mediaTimeline').getMediaTimelineOffers.run({avatarId:avatar.id},{});
  assert.equal(offers.find(r=>r.documentId===source.id).musicTdmReserved,true);
  await source.update({price:.49});
  await assert.rejects(startMediaCheckout(db.collection('users').doc().id,{...input,amount:49},stripe.client),/unavailable for this amount/);
  assert.equal(stripe.sessions.size,0);
  await source.update({price:1.44});
  const guest=await startCampaignCart(undefined,{action:'startAvatarGuest',method:'stripe',items:[input],expectedTotal:144,requestId:randomUUID()},stripe.client);
  assert.equal(guest.quotedTotal,144);
  async function purchase(country){
    const user=db.collection('users').doc();await user.set({});
    const start=await startMediaCheckout(user.id,input,stripe.client);
    const session={...stripe.pay(start.sessionId),customer_details:{address:{country}},
      automatic_tax:{enabled:true,status:'complete',liability:{type:'self'}},
      total_details:{amount_tax:23,amount_discount:0,amount_shipping:null}};
    return {user,session,order:start.orderKey};
  }
  const accepted=await purchase('DE');
  await handleMediaPurchaseWebhook(accepted.session,admin,stripe.client,sellerAccount);
  await handleMediaPurchaseWebhook(accepted.session,admin,stripe.client,sellerAccount);
  const sale=await seller.collection('sales').doc(accepted.session.id).get();
  assert.deepEqual(['grossCents','platformFeeCents','stripeFeeCents','licenseReserveCents','netCents','payoutMethod'].map(k=>sale.get(k)),
    [144,15,31,13,85,'stripe_direct']);
  const fee=stripe.fees.get(sale.get('applicationFeeId'));
  assert.deepEqual([fee.account,fee.amount,fee.amount_refunded],[sellerAccount,30,2]);
  assert.equal((await require('../lib/mediaConnectSettlement').connectTransferRef(seller.id,accepted.session.id).get()).exists,false);
  const moment=await accepted.user.collection('moments').doc(accepted.session.id).get();
  const receipt=(await accepted.user.collection('purchased_media').get()).docs[0];
  const ledger=await accepted.user.collection('transactions').doc(accepted.session.id).get();
  assert.equal(moment.get('copyPending'),false);
  for(const record of [receipt,moment,ledger])assert.ok(!JSON.stringify(record.data()).includes(raw));
  assert.equal(new URL(moment.get('storedUrl')).searchParams.get('order'),accepted.order);
  const restored=await buyMediaWithCredits(accepted.user.id,{...input,receiptId:receipt.id,deliveryOnly:true},stripe.client);
  assert.equal(restored.downloadUrl,moment.get('storedUrl'));
  await assert.rejects(require('../lib/mediaCheckout').copyMediaToMoments.run({mediaUrl:raw,avatarId:avatar.id},{auth:{uid:accepted.user.id}}));
  const args={index:0,order:accepted.order};
  const hash=new (require('@google-cloud/storage').CRC32C)();hash.update(original);
  for(let n=0;n<5;n++){
    const {attempt}=await campaignFile(accepted.user.id,{...args,action:'begin'});
    const chunk=await campaignFile(accepted.user.id,{...args,attempt,action:'chunk',offset:0});
    assert.deepEqual(Buffer.from(chunk.bytes,'base64'),original);
    await campaignFile(accepted.user.id,{...args,attempt,action:'finish',crc32c:hash.toString()});
  }
  await assert.rejects(campaignFile(accepted.user.id,{...args,action:'begin'}));
  await t.test('two direct refunds withdraw the licensed download only at the full amount and keep the original receipt',async()=>{
    const paid=await purchase('DE');
    await handleMediaPurchaseWebhook(paid.session,admin,stripe.client,sellerAccount);
    const user=paid.user,order=db.doc('mediaCheckoutOrders/'+paid.order);
    const sold=await seller.collection('sales').doc(paid.session.id).get();
    const originalReceipt=(await user.collection('purchased_media').get()).docs[0];
    const request={index:0,order:paid.order,action:'begin'};
    const apply=async(i,amount)=>{
      const charge=sold.get('chargeId'),id='re_'+paid.order+'_'+i;
      assert.ok(charge);
      const refund={id,object:'refund',charge,amount,status:'succeeded',currency:'eur',balance_transaction:{
        id:'txn_'+id,type:'refund',currency:'eur',amount:-amount,fee:0,fee_details:[]}};
      const client={...stripe.adapter,refunds:{retrieve:async()=>refund}};
      const event={id:'evt_'+id,type:'refund.updated',account:sellerAccount,data:{object:refund}};
      await require('../lib/mediaSettlementAdjustments').reconcileSaleEvent(event,client);
    };
    await apply(1,44);
    await apply(1,44);
    assert.ok((await campaignFile(user.id,request)).attempt);
    await apply(2,100);
    assert.equal((await order.get()).get('buyerAccessRevoked'),true);
    await assert.rejects(campaignFile(user.id,request));
    await assert.rejects(buyMediaWithCredits(user.id,{...input,receiptId:originalReceipt.id,deliveryOnly:true},stripe.client));
    assert.deepEqual((await originalReceipt.ref.get()).data(),originalReceipt.data());
  });
  const rejected=await purchase('AT');
  const create=stripe.adapter.refunds.create;
  stripe.adapter.refunds.create=async(...args)=>{
    await create(...args);
    Object.assign(stripe.refunds.get(args[1].idempotencyKey),{object:'refund',status:'pending',currency:'eur'});
    throw Error('refund response lost');
  };
  await assert.rejects(handleMediaPurchaseWebhook(rejected.session,admin,stripe.client,sellerAccount),/response lost/);
  await assert.rejects(handleMediaPurchaseWebhook(rejected.session,admin,stripe.client,sellerAccount),/Refund pending/i);
  const refund=[...stripe.refunds.values()][0];
  refund.status='succeeded';
  stripe.adapter.refunds.retrieve=async id=>{assert.equal(id,refund.id);return refund;};
  await require('../lib/mediaSettlementAdjustments').reconcileSaleEvent({type:'refund.updated',account:sellerAccount,data:{object:refund}},stripe.adapter);
  await handleMediaPurchaseWebhook(rejected.session,admin,stripe.client,sellerAccount);
  assert.equal(stripe.refunds.size,1);assert.equal((await rejected.user.collection('moments').get()).empty,true);
  assert.equal((await rejected.user.collection('purchased_media').get()).empty,true);
  assert.equal((await seller.collection('sales').doc(rejected.session.id).get()).exists,false);
  const refused=await rejected.user.collection('transactions').doc(rejected.session.id).get();
  assert.equal(refused.get('status'),'refunded');assert.equal(refused.get('mediaUrl'),undefined);
  await assert.rejects(campaignFile(rejected.user.id,{index:0,order:rejected.order,action:'begin'}));

  const groupedStripe=localMediaStripe();
  const calculate=groupedStripe.adapter.tax.calculations.create;
  let badReference=false;
  groupedStripe.adapter.tax.calculations.create=async(params,scope)=>{
    assert.equal(scope.stripeAccount,sellerAccount);
    const result=await calculate(params,scope);
    result.line_items.data.reverse();
    if(badReference)result.line_items.data[0].reference='unrelated';
    return result;
  };
  const video=items[2],plain=items[3],vid=avatar.collection('videos').doc(video.documentId);
  const movie=require('node:child_process').execFileSync(require('ffmpeg-static'),[
    '-nostdin','-v','error','-f','lavfi','-i','color=c=blue:size=32x24:rate=10:duration=1',
    '-f','lavfi','-i','sine=frequency=440:duration=1','-c:v','ffv1','-c:a','pcm_s16le','-f','matroska','pipe:1']);
  await bucket.file(vid.path).save(movie,{resumable:false,contentType:'video/x-matroska'});
  await Promise.all([source.update({originalFileName:'Gleichnamig'}),vid.update({price:1.44,currency:'eur',originalFileName:'Gleichnamig'}),
    avatar.collection('documents').doc(plain.documentId).update({price:2,currency:'eur'})]);
  await declareFixtureMusicRights({...video,expectedUrl:(await vid.get()).get('url'),sellerId:seller.id},
    {kind:'gemaFull',territories:['DE'],workReference:'Videotest',durationMs,workCount:1,usage:'musicVideo'});
  const lines=[{...input,...plain,itemId:plain.documentId,amount:200},{...input,...video,itemId:video.documentId},input];
  for(const changedLine of [false,true]){
    const user=db.collection('users').doc();await user.set({});
    const start=await startCampaignCart(user.id,{action:'startAvatarCart',method:'stripe',requestId:randomUUID(),
      expectedTotal:488,items:lines},groupedStripe.client);
    const stored=await db.doc('campaignMediaOrders/'+start.order).get();
    assert.equal(stored.get('lines').length,3);
    groupedStripe.sessions.get(start.session).customer_details={address:{country:'DE'}};
    badReference=changedLine;
    const session=groupedStripe.authorize(start.session);
    await settleCampaignCart(session,groupedStripe.adapter,false);
    await settleCampaignCart(groupedStripe.sessions.get(start.session),groupedStripe.adapter,false);
    if(changedLine){
      assert.equal((await user.collection('purchased_media').get()).size,0);
      assert.equal(groupedStripe.sessions.get(start.session).intentStatus,'canceled');
      assert.equal(groupedStripe.refunds.size,0);
    }else{
      assert.equal((await user.collection('purchased_media').get()).size,3);
      const sales=await Promise.all(stored.get('lines').map((_,i)=>seller.collection('sales').doc(start.order+'_'+i).get()));
      assert.equal(sales.reduce((sum,s)=>sum+s.get('licenseReserveCents'),0),Math.ceil(sales.reduce((s,l)=>s+(l.get('licenseLiabilityMicros')||0),0)/10000));
      assert.equal(groupedStripe.refunds.size,0);
    }
  }
  const secondShop=await setup(),secondItem=secondShop.items[0],audio=secondShop.avatar.collection('audios').doc(secondItem.documentId);
  await Promise.all([bucket.file(audio.path).save(original,{resumable:false,contentType:'audio/wav'}),
    audio.update({price:1.44,currency:'eur'})]);
  await declareFixtureMusicRights({...secondItem,sellerId:secondShop.seller.id,expectedUrl:(await audio.get()).get('url')},
    {kind:'gemaFull',territories:['DE'],workReference:'Zweites Werk',durationMs,workCount:1,usage:'musicTrack'});
  const crossStripe=localMediaStripe(),crossBuyer=db.collection('users').doc();await crossBuyer.set({});
  const crossStart={action:'basketStart',source:'avatars',requestId:randomUUID(),expectedTotals:{eur:288},
    items:[input,{...input,...secondItem,sellerRevision:secondShop.quote.sellerRevision,itemId:secondItem.documentId}]};
  const callBasket=command=>checkoutBasket(crossBuyer.id,command,crossStripe.client,'local',undefined,startCampaignCart);
  const first=await callBasket(crossStart),next={action:'basketNext',basket:first.basket};
  function payLicensed(id){
    Object.assign(crossStripe.sessions.get(id),{customer_details:{address:{country:'DE'}},
      automatic_tax:{enabled:true,status:'complete',liability:{type:'self'}},total_details:{amount_tax:23,amount_shipping:0,amount_discount:0}});
    crossStripe.pay(id);
  }
  payLicensed(first.session);
  assert.equal((await callBasket(next)).state,'paid');
  assert.equal(crossStripe.sessions.size,1);
  const saleA=await seller.collection('sales').doc(first.order+'_0').get(), saleB=await secondShop.seller.collection('sales').doc(first.order+'_1').get();
  assert.deepEqual([saleA.get('licenseReserveCents'),saleB.get('licenseReserveCents')],[13,13]);
  assert.deepEqual([saleA.get('platformFeeCents'),saleB.get('platformFeeCents')],[15,15]);
  assert.deepEqual([saleA.get('licenseLiabilityMicros'),saleB.get('licenseLiabilityMicros')],[124025,124025]);
});

test('earlier single sessions retain a proven original and refund changed or unclassified files before first delivery',async t=>{
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const {avatar,seller,items,quote}=await setup(),stripe=localMediaStripe(),item=items[0];
  const source=avatar.collection('audios').doc(item.documentId),raw=(await source.get()).get('url');
  const object=bucket.file('avatars/'+avatar.id+'/audios/'+item.documentId);
  const input={...item,amount:250,currency:'eur',sellerRevision:quote.sellerRevision,
    deliveryConsent:quote.deliveryConsent,playlistId:'public',itemId:item.documentId};
  await source.update({price:2.5,currency:'EUR'});
  const {handleMediaPurchaseWebhook}=require('../lib/mediaCheckout');
  async function earlierOrder(){
    const user=db.collection('users').doc();await user.set({});
    const result=await startMediaCheckout(user.id,input,stripe.client);
    const stagedSession=stripe.sessions.get(result.sessionId);
    delete stagedSession.stripeAccount;
    stagedSession.applicationFeeAmount=0;
    await db.collection('mediaCheckoutOrders').doc(result.orderKey).update({musicLicense:admin.firestore.FieldValue.delete(),
      directFees:admin.firestore.FieldValue.delete(),stripeAccount:admin.firestore.FieldValue.delete(),
      connectDestination:admin.firestore.FieldValue.delete(),musicRights:admin.firestore.FieldValue.delete()});
    return {user,session:result.sessionId};
  }
  const same=await earlierOrder(),changed=await earlierOrder(),unclassified=await earlierOrder(),reopen=await earlierOrder(),withoutOrder=await earlierOrder();
  const completed=stripe.pay(same.session);
  await handleMediaPurchaseWebhook(completed,admin,stripe.client);
  assert.equal((await same.user.collection('purchased_media').get()).size,1);
  const originalSale=await seller.collection('sales').doc(same.session).get();
  assert.equal(originalSale.get('credits'),originalSale.get('netCents'));
  await object.save('different track',{resumable:false});
  await declareFixtureMusicRights({...item,expectedUrl:raw,sellerId:seller.id},{kind:'direct',territories:['WORLD']});
  await handleMediaPurchaseWebhook(stripe.pay(changed.session),admin,stripe.client);
  assert.equal((await changed.user.collection('transactions').doc(changed.session).get()).get('status'),'refunded');
  await source.update({musicRights:admin.firestore.FieldValue.delete()});
  await assert.rejects(startMediaCheckout(reopen.user.id,input,stripe.client));
  assert.equal(stripe.sessions.get(reopen.session).status,'expired');
  await handleMediaPurchaseWebhook(stripe.pay(unclassified.session),admin,stripe.client);
  assert.equal((await unclassified.user.collection('purchased_media').get()).empty,true);
  assert.equal((await unclassified.user.collection('transactions').doc(unclassified.session).get()).get('status'),'refunded');
  const missing=stripe.pay(withoutOrder.session);
  delete missing.metadata.orderKey;
  await handleMediaPurchaseWebhook(missing,admin,stripe.client);
  await handleMediaPurchaseWebhook(missing,admin,stripe.client);
  assert.equal((await withoutOrder.user.collection('transactions').doc(missing.id).get()).get('status'),'refunded');
  assert.equal((await withoutOrder.user.collection('moments').get()).empty,true);
  assert.equal(stripe.refunds.size,3);
  await handleMediaPurchaseWebhook(completed,admin,stripe.client);
  assert.equal((await same.user.collection('purchased_media').get()).size,1);
});
