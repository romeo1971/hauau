const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const admin=require('firebase-admin');
const {paidPromotion,startCampaignAdBooking}=require('../lib/campaignDelivery');
const {isLandingLive}=require('../lib/campaignOffers');
const {readMediaOffer,mediaKey}=require('../lib/mediaPricing');
const {sourceVersion}=require('../lib/campaignSeats');
const payments=require('../lib/campaignPayments');
const {localMediaSeller,localMediaStripe,localSaleRights}=require('./localMediaStripe.cjs');
const {declareFixtureMusicRights}=require('./music_rights_fixture.cjs');

assert.match(process.env.FIRESTORE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
const app=admin.initializeApp({projectId:'demo-hauau-campaigns'}),db=app.firestore();
after(()=>app.delete());

test('owner advertising pins the public page, charges once per placement, keeps shares live and sends no invitations',async t=>{
  const now=Date.now(),day=86400000,uid=randomUUID(),id=randomUUID(),aid=randomUUID();
  const source=db.doc('ownerCampaigns/'+id),seller=db.doc('users/'+uid),avatar=db.doc('avatars/'+aid);
  await seller.set(localMediaSeller());
  await avatar.set({userId:uid,isPublic:true,name:'Creator'});
  await db.doc('ownerStorage/'+uid).set({plan:'month',paidUntil:now+20*day});
  const medium={avatarId:aid,mediaId:'track',documentId:'track',mediaType:'audio'};
  await avatar.collection('audios').doc('track').set({...localSaleRights(uid),price:2,currency:'eur',url:'https://example.invalid/track',originalFileName:'Track'});
  await declareFixtureMusicRights({...medium,sellerId:uid,expectedUrl:'https://example.invalid/track'},{kind:'direct',territories:['WORLD']});
  const item=await db.runTransaction(async tx=>({...medium,owner:'Creator',ownerId:uid,name:'Track',version:sourceVersion(await readMediaOffer(tx,medium))}));
  await source.set({pageKind:'creator',published:true,status:'creatorPublished',creator:uid,avatarId:aid,publishedRevision:7,
    items:[item,item],owners:[],confirmed:[],page:{title:'Meine Aufnahmen',description:'Meine Auswahl',color:'#bb4466',layout:'grid'}});
  t.mock.method(require('../lib/adConnections'),'getAutomaticRevision',async key=>'pin-'+key);
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const stripe=localMediaStripe();t.mock.method(require('../lib/mediaCheckout'),'getMediaStripe',stripe.client);
  const create=stripe.adapter.checkout.sessions.create;
  let returnUrl;
  stripe.adapter.checkout.sessions.create=async(params,options)=>{returnUrl=params.success_url;return create(params,options);};
  const act=(action,extra={},user=uid)=>paidPromotion.run({auth:user?{uid:user}:null,data:{action,id,...extra}});
  await assert.rejects(act('creatorAdStatus',{},null));await assert.rejects(act('creatorAdStatus',{},'not-owner'));
  const {price,booking}=await act('creatorAdStatus');
  assert.deepEqual([price.count,price.budget,price.net,booking],[2,50000,53800,null]);
  const terms={requestId:randomUUID(),confirmed:true,priceRevision:price.revision,net:price.net,publishedRevision:7,start:now+3*day,end:now+9*day,
    facebookBudget:12500,instagramBudget:12500,tiktokBudget:25000};
  for(const mismatch of [{confirmed:false},{publishedRevision:6},{net:1},{tiktokBudget:0},{start:now-1}]){
    await assert.rejects(act('creatorAdBook',{...terms,...mismatch}));
  }
  assert.equal(stripe.sessions.size,0);
  const [a,b]=await Promise.all([act('creatorAdBook',terms),act('creatorAdBook',terms)]);
  assert.equal(a.url,b.url);assert.equal(stripe.sessions.size,1);
  assert.ok(returnUrl.includes('/creator-landing.html?page='+id+'&session_id='));
  const pending=(await act('creatorAdStatus')).booking,ref=db.doc('ownerCampaigns/'+pending.id),job=db.doc('campaignAdJobs/'+pending.id);
  assert.equal(pending.payable,true);assert.equal(pending.net,53800);assert.ok(pending.active);
  assert.equal((await act('creatorAdPay',{orderId:pending.id})).url,a.url);
  await assert.rejects(act('creatorAdPay',{orderId:pending.id},'stranger'));
  await assert.rejects(act('creatorAdBook',{...terms,requestId:randomUUID()}));
  const session=stripe.pay(a.url.split('/').pop());
  Object.assign(session,{id:session.id.replaceAll('-',''),success_url:returnUrl,mode:'payment',amount_subtotal:price.net,client_reference_id:uid,automatic_tax:{status:'complete'},livemode:false});
  stripe.sessions.set(session.id,session);
  assert.equal((await job.get()).exists,false);
  await payments.settlePromotion(session);await payments.settlePromotion(session);
  const confirm=(sessionId,page=id)=>require('../lib/promotions').promotionAction.run({auth:{uid},data:{action:'confirmReturn',creatorLandingId:page,sessionId}});
  await assert.rejects(confirm(session.id,randomUUID()),/unavailable/);
  assert.deepEqual(await confirm(session.id),{state:'paid',offerId:pending.id,sessionId:session.id});
  const duplicate={...session,id:'cs_extra',payment_intent:'pi_extra'};
  stripe.sessions.set(duplicate.id,duplicate);
  stripe.adapter.refunds.list=async()=>({data:[...stripe.refunds.values()]});
  assert.deepEqual(await confirm(duplicate.id),{state:'refunded',offerId:pending.id,sessionId:duplicate.id});
  assert.equal((await confirm(duplicate.id)).state,'refunded');
  assert.equal((await confirm(session.id)).state,'paid');
  assert.equal(stripe.refunds.size,1);
  assert.equal((await job.get()).exists,true);
  assert.equal((await source.get()).get('creatorAdUntil'),terms.end);assert.ok(isLandingLive(await source.get()));
  assert.equal(isLandingLive(await ref.get()),false);
  assert.deepEqual((await ref.get()).get('items').map(i=>i.version),[item.version,item.version]);
  assert.equal((await seller.collection('campaignInvitations').get()).size,0);
  const adAsset=t.mock.method(require('../lib/campaignAdMedia'),'adAsset',async()=>({key:'testkey',title:'Track',owner:'Creator',video:Buffer.alloc(1),cover:Buffer.alloc(1)}));
  await startCampaignAdBooking.run({data:await job.get()});
  assert.equal(adAsset.mock.callCount(),1);
  assert.equal((await act('creatorAdStatus')).booking.delivery,'test');assert.ok(isLandingLive(await source.get()));
  await assert.rejects(act('creatorAdBook',{...terms,requestId:randomUUID()}));

  // When an abandoned checkout reports payment after the lock expired, a later published version cannot be advertised.
  const staleId=randomUUID(),later=db.doc('ownerCampaigns/'+staleId);
  await later.set({...((await source.get()).data()),creatorAdId:null,creatorAdUntil:0});
  const stale=await act('creatorAdBook',{...terms,id:staleId,requestId:randomUUID(),facebookBudget:0,instagramBudget:0,tiktokBudget:price.budget});
  const orderId=(await later.get()).get('creatorAdId');
  const previous=db.doc('ownerCampaigns/'+orderId),sub=await previous.get();
  await later.update({creatorAdId:null,creatorAdUntil:0,publishedRevision:8});
  assert.deepEqual(sub.get('adConnections'),{tiktok:'pin-tiktok'});
  const oldPay=stripe.pay(stale.url.split('/').pop());
  Object.assign(oldPay,{mode:'payment',amount_subtotal:price.net,client_reference_id:uid,automatic_tax:{status:'complete'},livemode:false});
  stripe.adapter.refunds.list=async()=>({data:[]});
  await payments.settlePromotion(oldPay);
  const payment=await db.doc('promotionPayments/'+mediaKey(['owner',orderId,uid])).get();
  assert.equal(payment.get('state'),'refunded');
  assert.equal((await db.doc('campaignAdJobs/'+orderId).get()).exists,false);
});
