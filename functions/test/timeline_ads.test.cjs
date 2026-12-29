const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const admin=require('firebase-admin');
const {timelineAdAction,closeTimelineAds,timelinePackagePrice}=require('../lib/timelineAds');
const {purchaseContract,confirmationId}=require('../lib/purchaseConfirmation');
const {sourceVersion,mediaKey}=require('../lib/mediaPricing');
const {getMediaOfferPreview}=require('../lib/mediaOfferPreview');
const {localMediaSeller,localSaleRights}=require('./localMediaStripe.cjs');
const {declareFixtureMusicRights,silentWav}=require('./music_rights_fixture.cjs');

test('book 1,000 foreign timeline impressions, deduplicate members and browsers, retain paused units and report zero-euro redemptions',async t=>{
  for(const v of ['FIRESTORE_EMULATOR_HOST','FIREBASE_STORAGE_EMULATOR_HOST'])assert.match(process.env[v]||'',/^127\.0\.0\.1:\d+$/);
  const projectId='demo-hauau-circles',app=admin.initializeApp({projectId,storageBucket:projectId+'.appspot.com'});
  t.after(()=>app.delete());
  const db=admin.firestore(),owner=randomUUID(),viewer=randomUUID(),aid=randomUUID(),host=randomUUID(),pageId=randomUUID(),id=randomUUID();
  t.mock.method(require('../lib/campaignCatalog'),'requirePrincipal',async(tx,issuer)=>{
    assert.equal(typeof tx.get,'function');assert.equal(issuer,'admin');
  });
  const hostOwner=randomUUID();
  const artist=db.collection('avatars').doc(aid),user=db.collection('users').doc(owner),price=db.doc('campaignSettings/timelineAdTariff');
  const media=artist.collection('audios').doc('track'),file=admin.storage().bucket().file('avatars/'+aid+'/audios/track.wav');
  const mediaUrl='gs://'+file.bucket.name+'/'+file.name;
  const hero='https://art.invalid/artist',cover='https://art.invalid/cover';
  await Promise.all([user.set({...localMediaSeller(),credits:100,redeemableCredits:95,walletVersion:2}),
    artist.set({userId:owner,isPublic:true,avatarImageUrl:hero}),db.doc('avatars/'+host).set({userId:hostOwner,isPublic:true}),
    file.save(silentWav(1000),{metadata:{contentType:'audio/wav'}}),
    media.set({...localSaleRights(owner),url:mediaUrl,originalFileName:'Fixture.wav',price:1,
      coverImages:[{url:cover,index:0},{url:mediaUrl,index:1}]})]);
  const itemKey=mediaKey([aid,'audio',media.id]),version=sourceVersion({key:itemKey,sellerId:owner,mediaUrl,sourceCreatedAt:(await media.get()).createTime});
  await declareFixtureMusicRights({sellerId:owner,avatarId:aid,documentId:media.id,mediaType:'audio',expectedUrl:mediaUrl},{kind:'direct',territories:['WORLD']});
  const page=db.collection('ownerCampaigns').doc(pageId);
  const item={ownerId:owner,owner:'Artist',avatarId:aid,mediaId:media.id,documentId:media.id,mediaType:'audio',name:'Fixture.wav',version};
  await page.set({pageKind:'creator',status:'creatorPublished',creator:owner,avatarId:aid,publishedRevision:2,published:true,items:[item]});
  const visit=randomUUID();
  const call=(uid,action,fields={})=>timelineAdAction.run({auth:{uid,token:{firebase:{sign_in_provider:'password'}}},data:{id,pageId,visit,action,...fields}});
  const pick=async(uid,host)=>{
    let next={};
    do{const r=await call(uid,'deliver',{host,...next});if(r.ad)return r.ad;next=r.next;}while(next);
    return null;
  };
  const data={revision:2,slot:0,packageSize:1000,followUp:false};
  const {signature}=await call(owner,'save',data);
  const ad=db.doc('timelineAds/'+id);
  const initial=(await call(owner,'list')).quote;
  assert.equal(initial.cents,1500);
  assert.equal(initial.impressions,1000);
  await assert.rejects(call(owner,'fund',{signature,approved:true}));
  const quoteFor=async()=> (await call(owner,'list')).quote;
  await timelinePackagePrice('admin',{action:'setTimelinePackagePrice',previous:initial.version,cents:12});
  const quote=await quoteFor();
  await assert.rejects(timelinePackagePrice('admin',{action:'setTimelinePackagePrice',previous:null,cents:14}));
  assert.equal(quote.contractHash,purchaseContract().sha256);
  const fund={signature,approved:true,quote};
  await assert.rejects(call(viewer,'fund',fund));
  await assert.rejects(call(owner,'fund',{...fund,quote:{...quote,cents:1}}));
  await Promise.all([call(owner,'fund',fund),call(owner,'fund',fund)]);
  assert.equal((await user.get()).get('credits'),88);
  const booking=(await db.collection('purchaseConfirmationMail').doc(confirmationId(ad)).get()).get('confirmation');
  assert.equal(booking.contract.sha256,quote.contractHash);
  assert.equal(booking.total,12);
  assert.match(booking.entries[0].consent.text,/sofortigen Start/);
  assert.equal((await ad.get()).get('remaining'),1000);
  await timelinePackagePrice('admin',{action:'setTimelinePackagePrice',previous:quote.version,cents:20});
  assert.equal((await ad.get()).get('quote.cents'),12);
  await closeTimelineAds.run({});
  assert.equal((await ad.get()).get('state'),'active');
  assert.equal(await pick(owner,host),null);
  assert.equal(await pick(viewer,aid),null);
  assert.equal((await pick(viewer,host)).id,id);
  const event=(who,event,values={})=>call(who,'event',{host,event,...values});
  const clicked=await event(viewer,'click');
  assert.equal(clicked.available,true);
  assert.equal(clicked.occurrence.media.avatarId,aid);
  assert.equal(clicked.occurrence.avatarHeroImageUrl,hero);
  assert.deepEqual(clicked.occurrence.media.coverImages.map(c=>c.url),[cover]);
  assert.equal(clicked.occurrence.campaignId,pageId);
  assert.equal(clicked.occurrence.timelineGeneration,clicked.item.timelineGeneration);
  assert.equal((await ad.get()).get('remaining'),1000);
  assert.equal((await event(viewer,'view')).available,false);
  await new Promise(res=>setTimeout(res,1050));
  await Promise.all([event(viewer,'view'),event(viewer,'view')]);
  assert.equal((await ad.get()).get('remaining'),999);
  assert.equal((await getMediaOfferPreview.run(clicked.item,{auth:{uid:viewer,token:{firebase:{sign_in_provider:'password'}}}})).url.startsWith('http://127.0.0.1:'),true);
  const secondHost=randomUUID();
  await db.doc('avatars/'+secondHost).set({isPublic:true,userId:randomUUID()});
  assert.equal((await pick(viewer,secondHost)).id,id);
  const guest=(action,fields)=>timelineAdAction.run({data:{action,host,...fields}});
  const deliverGuest=async (v,repeat=false)=>{
    let next={};
    do{const r=await guest('deliver',{visit:v,...(repeat&&{repeatId:id}),...next});if(r.ad)return r.ad;next=r.next;}while(next);
  };
  const v1=randomUUID(),v2=randomUUID(),repeat=randomUUID();
  const browser=require('node:crypto').randomBytes(24).toString('base64url');
  const guestTicket=v=>db.collection('timelineAdPlacements').doc(mediaKey(['guest-visit:'+v,host,id])).collection('visits').doc(v);
  const memberTicket=await db.collection('timelineAdPlacements').doc(mediaKey([viewer,host,id])).collection('visits').doc(visit).get();
  assert.equal(memberTicket.get('billed'),true);
  assert.equal(memberTicket.get('expiresAt'),undefined);
  const before=(await ad.get()).get('metrics');
  const unmeasured=randomUUID(),guestAd=await deliverGuest(unmeasured);
  const fields={visit:unmeasured,id,presentation:guestAd.presentation,replay:guestAd.replay};
  assert.equal((await guest('event',{...fields,event:'click'})).item.mediaId,item.mediaId);
  assert.equal((await guest('event',{...fields,event:'click',visit:randomUUID()})).available,false);
  await assert.rejects(guest('event',{...fields,event:'measure'}));
  assert.equal((await guest('event',{...fields,event:'view',browser})).available,false);
  assert.equal((await guestTicket(unmeasured).get()).exists,false);
  assert.deepEqual((await ad.get()).get('metrics'),before);
  const measure=async(v,replay=false)=>{
    const row=await deliverGuest(v,replay);
    assert.equal((await guestTicket(v).get()).exists,false);
    const delivery={visit:v,id,presentation:row.presentation,replay:row.replay};
    assert.equal((await guest('event',{...delivery,event:'measure',browser})).available,true);
    const saved=await guestTicket(v).get();
    assert.equal(saved.get('expiresAt').toMillis(),saved.get('delivered')+60*60_000);
    return delivery;
  };
  const [delivery]=await Promise.all([measure(v1),measure(v2),measure(repeat,true)]);
  assert.equal((await guest('event',{...delivery,event:'measure',browser})).available,true);
  assert.equal((await ad.get()).get('metrics.delivered'),before.delivered+3);
  // Withdrawing measurement must not record a click on an existing visit.
  assert.equal((await guest('event',{...delivery,event:'click'})).available,true);
  assert.equal((await guestTicket(v1).get()).get('click'),undefined);
  assert.equal((await guest('event',{...delivery,event:'click',browser})).available,true);
  assert.ok((await guestTicket(v1).get()).get('click'));
  const otherAccount=randomUUID();
  assert.equal((await pick(otherAccount,host)).id,id);
  await new Promise(res=>setTimeout(res,1050));
  // Both the member and the opted-in guest now have a billable first view.
  // Losing the host after prefetch must affect neither the package nor other hosts.
  const prior=(await ad.get()).get('metrics');
  for(const [marker,data] of [[db.doc('creditPackageOrders/'+hostOwner),{deletionUntil:Date.now()+60000}],
    [db.doc('accountErasures/'+hostOwner),{phase:'avatars'}]]){
    await marker.set(data);
    try{
      assert.equal(await pick(randomUUID(),host),null);
      assert.equal(await deliverGuest(randomUUID()),undefined);
      assert.equal((await event(otherAccount,'view')).available,false);
      assert.equal((await event(otherAccount,'click')).available,false);
      assert.equal((await guest('event',{...fields,event:'click'})).available,false);
      assert.equal((await guest('event',{...fields,event:'measure',browser})).available,false);
      assert.equal((await guest('event',{...delivery,event:'view',browser})).available,false);
      assert.equal((await guestTicket(unmeasured).get()).exists,false);
      assert.equal((await pick(viewer,secondHost)).id,id);
      const current=await ad.get();
      assert.deepEqual(current.get('metrics'),prior);
      assert.equal(current.get('remaining'),999);
      assert.equal(current.get('state'),'active');
    }finally{await marker.delete();}
  }
  assert.equal((await guest('event',{...fields,event:'click'})).available,true);
  await event(viewer,'view',{host:secondHost});
  assert.equal((await ad.get()).get('remaining'),999);
  await guest('event',{visit:repeat,id,event:'view',browser});
  assert.equal((await ad.get()).get('remaining'),999);
  await Promise.all([v1,v2].map(v=>guest('event',{visit:v,id,event:'view',browser})));
  assert.equal((await ad.get()).get('remaining'),998);
  const tickets=await Promise.all([v1,v2,repeat].map(v=>guestTicket(v).get()));
  assert.equal(tickets.filter(row=>row.get('billed')).length,1);
  for(const row of tickets){
    if(row.get('billed'))assert.equal(row.get('expiresAt'),undefined);
    else assert.equal(row.get('expiresAt').toMillis(),row.get('delivered')+60*60_000);
  }
  await call(owner,'pause');assert.equal(await pick(randomUUID(),host),null);
  await call(owner,'resume');assert.equal((await ad.get()).get('remaining'),998);
  const guard=db.doc('creditPackageOrders/'+owner);
  await guard.set({deletionUntil:Date.now()+60000});
  const erasure=db.doc('accountErasures/'+owner);
  try{
    await assert.rejects(call(viewer,'offer'),{code:'unavailable'});
    await erasure.set({phase:'avatars'});
    await assert.rejects(call(viewer,'offer'),{code:'permission-denied'});
  }finally{await guard.delete();await erasure.delete();}
  assert.equal((await call(viewer,'offer')).media.id,item.mediaId);
  const signedGuest=randomUUID();
  await Promise.all([pick(signedGuest,host),pick(otherAccount,host)]);
  await new Promise(res=>setTimeout(res,1050));
  await event(signedGuest,'view',{browser});
  assert.equal((await ad.get()).get('remaining'),998);
  await event(otherAccount,'view',{browser});
  assert.equal((await ad.get()).get('remaining'),997);
  // A change in publication interrupts the paid package. Previously served tickets cannot
  // click or debit the replacement, and previous viewers still count once per campaign.
  const replacement=artist.collection('audios').doc('replacement');
  await replacement.set({...localSaleRights(owner),url:mediaUrl,originalFileName:'Replacement.wav',price:1});
  const replacementKey=mediaKey([aid,'audio',replacement.id]);
  const replacementVersion=sourceVersion({key:replacementKey,sellerId:owner,mediaUrl,sourceCreatedAt:(await replacement.get()).createTime});
  const newItem={...item,mediaId:replacement.id,documentId:replacement.id,name:'Replacement.wav',version:replacementVersion};
  await page.update({publishedRevision:3,items:[item,newItem]});
  assert.equal(await pick(randomUUID(),host),null);
  assert.equal((await ad.get()).get('state'),'blocked');
  const repair={revision:3,previous:0,slot:1,version:replacementVersion};
  await assert.rejects(call(owner,'reactivate',repair));
  assert.equal((await ad.get()).get('state'),'blocked');
  await declareFixtureMusicRights({sellerId:owner,avatarId:aid,documentId:replacement.id,mediaType:'audio',expectedUrl:mediaUrl},{kind:'direct',territories:['WORLD']});
  await assert.rejects(call(viewer,'reactivate',repair));
  await assert.rejects(call(owner,'reactivate',{...repair,revision:2}));
  await assert.rejects(call(owner,'reactivate',{...repair,version}));
  await Promise.all([call(owner,'reactivate',repair),call(owner,'reactivate',repair)]);
  const repaired=await ad.get();
  assert.deepEqual([repaired.get('state'),repaired.get('remaining'),repaired.get('quote.cents'),repaired.get('creativeRevision')],['active',997,12,1]);
  assert.equal((await user.collection('transactions').get()).size,1);
  assert.equal((await event(viewer,'click')).available,false);
  assert.equal((await guest('event',{...fields,event:'click'})).available,false);
  assert.equal((await guest('event',{...fields,event:'measure',browser})).available,false);
  assert.equal((await guestTicket(unmeasured).get()).exists,false);
  const thirdHost=randomUUID();
  await db.doc('avatars/'+thirdHost).set({isPublic:true,userId:randomUUID()});
  assert.equal((await pick(viewer,thirdHost)).occurrence.media.id,replacement.id);
  await new Promise(res=>setTimeout(res,1050));
  await event(viewer,'view',{host:thirdHost});
  assert.equal((await ad.get()).get('remaining'),997);
  const second=randomUUID(),third=randomUUID();
  await Promise.all([pick(second,host),pick(third,host)]);
  await ad.update({remaining:1});
  await new Promise(res=>setTimeout(res,1050));
  const results=await Promise.all([event(second,'view'),event(third,'view')]);
  assert.equal(results.filter(r=>r.available).length,1);
  assert.equal((await ad.get()).get('remaining'),0);
  assert.equal((await ad.get()).get('state'),'exhausted');
  assert.equal(await pick(randomUUID(),host),null);
  assert.equal((await user.get()).get('credits'),88);
  const row=await ad.get();
  await user.collection('ghostRedemptions').add({trackVersion:version,ghostPoints:6000,at:row.get('approvedAt'),grossCents:0,sellerNetCents:0,platformFeeCents:0});
  const report=await call(owner,'report');
  assert.deepEqual([report.ghostCount,report.ghostRevenueCents,report.ghostSellerCents,report.ghostCommissionCents],[1,0,0,0]);
});

