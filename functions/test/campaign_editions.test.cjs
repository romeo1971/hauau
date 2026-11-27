const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const admin=require('firebase-admin');
const {createOffer,consent,design,isLandingLive}=require('../lib/campaignOffers');
const {mediaKey}=require('../lib/mediaPricing');
const catalog=require('../lib/campaignCatalog');
const {promotionAction}=require('../lib/promotions');
const {settlePromotion}=require('../lib/campaignPayments');

assert.match(process.env.FIRESTORE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
admin.initializeApp({projectId:'demo-hauau-campaigns',storageBucket:'demo-hauau-campaigns.appspot.com'});
const db=admin.firestore();
after(()=>admin.app().delete());

test('every genre has three validated editions and old custom templates remain usable',async()=>{
  const {genres,presets}=await import('../../web/campaign-templates.js');
  assert.equal(new Set(presets.map(p=>p.id)).size,18);
  for(const genre of genres){
    const entries=presets.filter(p=>p.genre===genre);
    assert.equal(new Set(entries.map(p=>p.format)).size,3);
    for(const p of entries)assert.deepEqual(design(p.page),p.page);
  }
  const legacy={title:'Custom',description:'',color:'#626262',layout:'editorial'};
  assert.deepEqual(design(legacy),legacy);
  assert.throws(()=>design({...legacy,preset:'missing'}));
});

test('four owner messages, consent, separate payment states, timed publication and idempotent retries',async t=>{
  const ref=db.collection('ownerCampaigns').doc(),now=Date.now(),id=ref.id;
  const owners=Array.from({length:4},()=>randomUUID());
  const items=owners.map(avatarId=>({avatarId,mediaId:'single',documentId:'single',mediaType:'audio'}));
  const {localMediaSeller,localMediaStripe}=require('./localMediaStripe.cjs');
  const seller=localMediaSeller(),fan=db.collection('users').doc();
  const seed=db.batch();
  seed.set(fan,{walletVersion:2,credits:1000});

  for(const [index,uid] of owners.entries()){
    seed.set(db.doc('users/'+uid),seller);
    seed.set(db.doc('avatars/'+uid),{userId:uid,isPublic:true,name:'Artist '+index});
    seed.set(db.doc('avatars/'+uid+'/audios/single'),{url:'https://example.invalid/'+uid,originalFileName:'Single '+index,price:3,currency:'EUR'});
    seed.set(db.doc('ownerStorage/'+uid),{plan:'month',paidUntil:now+86400000});
  }
  await seed.commit();
  t.mock.method(catalog,'campaignRole',async uid=>uid==='curator'?'admin':'none');
  const act=(action,uid)=>promotionAction.run({data:{action,id},auth:uid?{uid}:undefined});
  const input={id,items,paid:true,design:{preset:'jazz-notes',title:'Session',description:'Live',color:'#ffc630',layout:'grid'},
    deadline:now+3600000,start:now+7200000,end:now+10800000,meta:String(now),tiktok:String(now+1),
    metaBudget:50000,priceRevision:0,creative:'https://example.invalid/ad'};
  const creatives={meta:'meta-version',tiktok:'tt-version'};
  await assert.rejects(createOffer('curator',{...input,items:items.slice(0,3)},creatives));
  await createOffer('curator',input,creatives);
  await createOffer('curator',input,creatives);
  const signature=(await ref.get()).get('signature');
  await assert.rejects(act('landing'));
  await assert.rejects(act('landing','stranger'));
  await assert.rejects(act('placements',owners[0]));
  assert.equal((await act('landing',owners[0])).published,false);
  for(const [i,uid] of owners.entries()){
    const messages=await db.collection('users/'+uid+'/campaignInvitations').get();
    assert.equal(messages.size,1);
    assert.equal(messages.docs[0].id,id);
    assert.deepEqual(messages.docs[0].get('media'),['Single '+i]);
    await consent(uid,id,signature);
    await consent(uid,id,signature);
  }
  const pending=await act('placements','curator');
  assert.ok(pending.items.every(row=>row.acceptedAt && row.payment==='outstanding'));
  for(const [i,uid] of owners.entries()){
    const order=db.collection('promotionPayments').doc(mediaKey(['owner',id,uid]));
    await order.set({uid,offerId:id,sponsor:false,budget:25000,fee:1900,state:'open'});
    const session={id:'session-'+i,client_reference_id:uid,mode:'payment',currency:'eur',payment_status:'paid',
      amount_subtotal:26900,amount_total:32011,automatic_tax:{status:'complete'},payment_intent:'intent-'+i,
      metadata:{type:'hauau_promotion',orderId:order.id}};
    await settlePromotion(session);await settlePromotion(session);
    assert.equal((await ref.get()).get('confirmed').length,i+1);
    await assert.rejects(act('landing'));
  }
  const funded=await ref.get();
  assert.equal(funded.get('status'),'funded');
  assert.equal(isLandingLive(funded,input.start-1),false);
  assert.equal(isLandingLive(funded,input.start),true);
  assert.equal(isLandingLive(funded,input.end),false);
  assert.ok((await act('placements','curator')).items.every(row=>row.payment==='paid' && row.paidAt));
  assert.equal((await act('landing',owners[0])).published,false);
  await ref.update({start:Date.now()-1000});
  const live=await act('landing');
  assert.equal(live.published,true);assert.equal(live.items.length,4);assert.equal(live.page.preset,'jazz-notes');
  assert.ok(live.items.every(row=>!('ownerId' in row)&&!('mediaUrl' in row)));
  const buyerInput=item=>({avatarId:item.avatarId,mediaType:item.mediaType,mediaId:item.mediaId,documentId:item.documentId,
    currency:item.currency,campaignId:id,sellerRevision:item.sellerDisclosure.revision,deliveryConsent:'digital-media-v1'});
  const credit=require('../lib/mediaPurchase').purchaseMediaWithCredits;
  const buy=()=>credit.run({...buyerInput(live.items[0]),price:3,expectedCredits:300},{auth:{uid:fan.id}});
  assert.ok((await buy()).ok);assert.ok((await buy()).ok);
  assert.equal((await fan.get()).get('credits'),700);
  const stripe=localMediaStripe(), checkout=require('../lib/mediaCheckout');
  let cardParams;
  const createSession=stripe.adapter.checkout.sessions.create;
  stripe.adapter.checkout.sessions.create=(params,options)=>{cardParams=params;return createSession(params,options);};
  process.env.APP_URL='http://127.0.0.1:53841';
  const card=await checkout.startMediaCheckout(fan.id,{...buyerInput(live.items[1]),amount:300,returnToLanding:true},stripe.client);
  assert.equal(new URL(cardParams.success_url).searchParams.get('campaign'),id);
  assert.ok(cardParams.success_url.includes('media_session={CHECKOUT_SESSION_ID}'));
  assert.equal(cardParams.expires_at,Math.floor(input.end/1000));
  await checkout.handleMediaPurchaseWebhook(stripe.pay(card.sessionId),admin,stripe.client);
  assert.equal((await fan.collection('moments').get()).size,2);
  assert.equal((await ref.collection('sales').get()).size,2);
  await ref.update({end:Date.now()-1});
  await assert.rejects(act('landing',owners[0]));
  await assert.rejects(credit.run({...buyerInput(live.items[2]),price:3,expectedCredits:300},{auth:{uid:fan.id}}),/Kampagnenangebot/);
});

test('curation, actual recipients, 24-hour FIFO replacement, paid lineup and reusable pool',async t=>{
  const {avatarSearch,avatarMedia,savedMedia,bookmark,availablePool,rankedOwners}=require('../lib/campaignDiscovery');
  const {advanceCampaign,promotionCheckout}=require('../lib/campaignPayments');
  const {inviteMore}=require('../lib/campaignOffers');
  const {localMediaSeller}=require('./localMediaStripe.cjs');
  const {capacity}=require('../lib/campaignSeats');
  const accounts=require('../lib/adConnections');
  const {adJobs,runAdJob}=require('../lib/campaignAdBooking');
  t.mock.method(accounts,'getAutomaticRevision',async channel=>'test-account-'+channel);
  const loadConnection=t.mock.method(accounts,'getAutomaticConnection',()=>assert.fail('Testzahlung darf kein Werbekonto abrufen'));
  for(const n of [1,2,3,4])assert.equal(capacity(n),n);
  for(const n of [0,5,'4',1.5])assert.throws(()=>capacity(n));
  const adminId=randomUUID(),now=Date.now(),day=86400000,id=randomUUID(),ref=db.doc('ownerCampaigns/'+id);
  const owners=Array.from({length:10},()=>randomUUID()),avatarIds=owners.map(()=>randomUUID());
  const items=avatarIds.map(avatarId=>({avatarId,documentId:'track',mediaId:'track',mediaType:'audio'}));
  const storageHost=process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  if(storageHost)assert.match(storageHost,/^127\.0\.0\.1:\d+$/);
  const trackUrl=i=>'gs://demo-hauau-campaigns.appspot.com/avatars/'+avatarIds[i]+'/track.mp3';
  const batch=db.batch();
  for(const [n,uid] of owners.entries()){
    batch.set(db.doc('users/'+uid),{...localMediaSeller(),email:uid+'@example.invalid'});
    batch.set(db.doc('ownerStorage/'+uid),{plan:'month',paidUntil:now+60*day});
    batch.set(db.doc('avatars/'+avatarIds[n]),{userId:uid,firstName:'Pia',lastName:'Stahl',nickname:'Stage'+n,isPublic:true,avatarImageUrl:'https://example.invalid/avatar'});
    batch.set(db.doc('avatars/'+avatarIds[n]+'/audios/track'),{originalFileName:'Track '+n,price:3,currency:'EUR',url:trackUrl(n),tags:['RareJazz'+n]});
  }
  await batch.commit();
  t.mock.method(catalog,'campaignRole',async uid=>uid===adminId?'admin':'none');
  const act=(action,uid,extra={})=>promotionAction.run({data:{id,action,...extra},auth:uid?{uid}:undefined});
  const search=async query=>{
    let cursor,found=[];do{const page=await avatarSearch({query,cursor});found.push(...page.items);cursor=page.next;}while(cursor);
    return found;
  };
  for(const q of ['Stahl',owners[2]+'@example.invalid','RareJazz2'])assert.ok((await search(q)).some(a=>a.avatarId===avatarIds[2]&&a.picture));
  let cursor,media=[];
  do{const p=await avatarMedia({avatarId:avatarIds[2],cursor});media.push(...p.items);cursor=p.next;}while(cursor);
  assert.equal(media.length,1);assert.equal(media[0].documentId,'track');
  assert.deepEqual(rankedOwners([{ownerId:'a'},{ownerId:'a'},{ownerId:'b'}],[1,0,-1,2,99],2),[{ownerId:'a'},{ownerId:'b'}]);
  await assert.rejects(act('bookmarks',owners[0]));await bookmark(adminId,items[0],true);
  assert.equal((await savedMedia(adminId)).items.length,1);
  const input={id,seatLimit:2,genre:'jazz',items:items.slice(0,6),paid:true,metaBudget:25000,priceRevision:0,
    design:{title:'Jazzrunde',color:'#cab690',layout:'grid'},deadline:now+3*day,start:now+10*day,end:now+17*day};
  await assert.rejects(act('myCampaignMedia',owners[1],{avatarId:avatarIds[0]}),/Eigener Avatar/);
  await assert.rejects(act('applyForCampaign',owners[1],{genre:'jazz',item:items[0]}),/eigenes Medium/);
  const submit=()=>act('applyForCampaign',owners[0],{genre:'jazz',item:items[0]});
  const application=await submit();assert.deepEqual(await submit(),application);
  await assert.rejects(act('applications',owners[0]));
  assert.ok((await act('applications',adminId)).items.some(i=>i.requestId===application.id));
  await assert.rejects(act('withdrawApplication',owners[1],{id:application.id}));
  await act('withdrawApplication',owners[0],{id:application.id});
  assert.equal((await act('myApplications',owners[0])).items[0].state,'withdrawn');
  input.items[0]={...items[0],requestId:application.id};
  await assert.rejects(createOffer(adminId,input),/nicht mehr offen/);
  await submit();
  await createOffer(adminId,input);await createOffer(adminId,input);
  assert.equal((await act('myApplications',owners[0])).items[0].campaignId,id);
  assert.equal((await submit()).state,'invited');
  assert.equal((await act('applications',adminId)).items.some(i=>i.requestId===application.id),false);
  assert.equal((await ref.get()).get('owners').length,6);assert.equal((await savedMedia(adminId)).items.length,0);
  await inviteMore(adminId,{id,items:items.slice(6)});await inviteMore(adminId,{id,items:items.slice(6)});
  assert.equal((await ref.get()).get('owners').length,10);
  await assert.rejects(act('landing'));const signature=(await ref.get()).get('signature');
  const accept=u=>consent(u,id,signature,'accept',true);
  const first=await Promise.all(owners.slice(0,2).map(accept));assert.ok(first.every(s=>s.state==='reserved'));
  for(const uid of owners.slice(2,5)){assert.equal((await accept(uid)).state,'waiting');}
  assert.equal((await accept(owners[0])).until,first[0].until);
  assert.ok(first[0].until>=now+day&&first[0].until<now+day+60000);
  await consent(owners[9],id,signature,'decline');
  await assert.rejects(promotionCheckout(owners[2],id,false),/reservierter Platz/);
  assert.equal((await act('landing',owners[3])).items.length,1);
  await advanceCampaign(ref,Math.max(...first.map(s=>s.until))+1);
  let doc=await ref.get();const seat=i=>doc.get('seats').find(s=>s.uid===owners[i]);
  assert.equal(seat(0).state,'expired');assert.equal(seat(2).state,'reserved');assert.equal(seat(3).state,'reserved');assert.equal(seat(4).state,'waiting');
  assert.equal((await db.doc('users/'+owners[2]+'/campaignInvitations/'+id).get()).get('state'),'reserved');
  const job=adJobs().doc(id);
  assert.equal((await job.get()).exists,false);
  for(const n of [2,3]){
    const uid=owners[n],order=db.collection('promotionPayments').doc(mediaKey(['owner',id,uid]));
    await order.set({uid,offerId:id,sponsor:false,budget:25000,fee:1900,state:'open',seatUntil:seat(n).until});
    const session={id:'session-'+uid,mode:'payment',client_reference_id:uid,currency:'eur',payment_status:'paid',amount_subtotal:26900,
      amount_total:32011,automatic_tax:{status:'complete'},payment_intent:'intent-'+uid,livemode:false,metadata:{type:'hauau_promotion',orderId:order.id}};
    await settlePromotion(session);
    const booked=await job.get();
    assert.equal(booked.exists,n===3);
    await settlePromotion(session);
    if(booked.exists)assert.ok(booked.updateTime.isEqual((await job.get()).updateTime));
    doc=await ref.get();assert.equal(doc.get('items').length,n===2?0:2);
  }
  assert.equal(doc.get('status'),'funded');assert.match(doc.get('page.preset'),/^jazz-(poster|sleeve|notes)$/);
  assert.deepEqual(doc.get('items').map(i=>i.ownerId),owners.slice(2,4));assert.ok(isLandingLive(doc,input.start));
  assert.deepEqual(doc.get('adConnections'),{meta:'test-account-meta',tiktok:'test-account-tiktok'});
  if(storageHost){
    const {execFileSync}=require('node:child_process');
    const track=execFileSync(require('ffmpeg-static'),['-loglevel','error','-f','lavfi','-i','sine=frequency=523:duration=8','-f','mp3','pipe:1']);
    for(const i of [2,3])await admin.storage().bucket().file('avatars/'+avatarIds[i]+'/track.mp3').save(track,{contentType:'audio/mpeg'});
  }else{
    t.mock.method(require('../lib/campaignAdMedia'),'adAsset',async(_id,item)=>({key:mediaKey([item.version]),title:item.name,owner:item.owner}));
  }
  const {paidPromotion}=require('../lib/campaignDelivery');
  const clip=(uid,index=0,extra={})=>paidPromotion.run({auth:{uid},data:{id,action:'adPreview',index,...extra}});
  await assert.rejects(clip(owners[2]),/Admin required/);
  assert.deepEqual(await clip(adminId),{preparing:true});
  assert.ok((await job.get()).get('nextAttemptAt')<=Date.now());
  let activations=0;
  await runAdJob(job,async()=>{activations++;});
  const rendered=await ref.get();
  assert.equal(rendered.get('adBooking'),'test',rendered.get('deliveryError'));
  const clips=(await job.get()).get('clips');
  assert.deepEqual(clips.map(i=>i.version),doc.get('items').map(i=>i.version));
  // A test round parked by the previous release can still prepare its approved lineup.
  await job.update({clips:admin.firestore.FieldValue.delete(),testOnly:admin.firestore.FieldValue.delete()});
  assert.deepEqual(await clip(adminId),{preparing:true});
  assert.ok((await job.get()).get('nextAttemptAt')<=Date.now());
  await runAdJob(job,async()=>{activations++;});
  assert.deepEqual((await job.get()).get('clips'),clips);
  await assert.rejects(clip(adminId,2),/Kampagnenplatz/);
  if(storageHost){
    for(const [index,entry] of clips.entries()){
      const result=await clip(adminId,index);
      const [stored]=await admin.storage().bucket().file('campaignAdRenditions/'+id+'/'+entry.key+'/clip.mp4').download();
      assert.equal(stored.toString('ascii',4,8),'ftyp');
      assert.deepEqual(Buffer.from(result.data,'base64'),stored);
      const last=await clip(adminId,index,{offset:stored.length-64,partKey:entry.key});
      assert.deepEqual(Buffer.from(last.data,'base64'),stored.subarray(-64));
      await assert.rejects(clip(adminId,index,{offset:32,partKey:'obsolete'}),/Videoabschnitt/);
      assert.deepEqual(await clip(adminId,index,{knownKey:entry.key}),{key:entry.key,unchanged:true});
    }
    const sellerPlan=db.doc('ownerStorage/'+owners[2]);
    await sellerPlan.update({paidUntil:Date.now()-1});
    try{await assert.rejects(clip(adminId,0,{knownKey:clips[0].key}),/Premium/);}
    finally{await sellerPlan.update({paidUntil:now+60*day});}
  }
  assert.equal((await job.get()).get('nextAttemptAt'),input.end);
  assert.equal((await job.collection('operations').get()).empty,true);
  assert.equal(loadConnection.mock.callCount(),0);
  assert.equal(activations,0);
  const {participation}=require('../lib/campaignApplications');
  const history=await participation(doc.get('candidates'));
  assert.equal(history.filter(i=>i.history.some(h=>h.title==='Jazzrunde')).length,2);
  assert.equal(history.find(i=>i.ownerId===owners[0]).history.length,0);
  assert.equal((await participation([{...history[2],version:'different-recording'}]))[0].history.length,0);
  const pool=(await availablePool('jazz')).items.filter(i=>owners.includes(i.ownerId));
  assert.equal(pool.length,7);assert.ok(pool.some(i=>i.ownerId===owners[4]&&i.interested));assert.equal(pool.some(i=>i.ownerId===owners[9]),false);
  const chosen=pool.find(i=>i.ownerId===owners[4]);
  const again={...input,id:randomUUID(),seatLimit:1,items:[chosen],metaBudget:12500};
  await createOffer(adminId,again);await createOffer(adminId,again);
  await assert.rejects(createOffer(adminId,{...again,id:randomUUID()}));
  assert.equal((await db.doc('ownerCampaigns/'+again.id).get()).get('seats')[0].state,'invited');
  const suggest=require('../lib/campaignDiscovery').suggestCampaignCandidates;
  const api=t.mock.method(global,'fetch',async(url,options)=>{
    assert.equal(url,'https://api.openai.com/v1/chat/completions');
    const {messages}=JSON.parse(options.body);
    const {records}=JSON.parse(messages[1].content);
    assert.ok(records.length>0);assert.ok(records.every(r=>!r.ownerId&&!r.email));
    return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({ranking:records.map(r=>r.n)})}}]})};
  });
  try{
    await assert.rejects(suggest.run({data:{genre:'jazz',exclude:[]},auth:{uid:owners[0]}}));
    const suggestions=await suggest.run({data:{genre:'jazz',exclude:[owners[0]]},auth:{uid:adminId}});
    assert.equal(new Set(suggestions.items.map(i=>i.ownerId)).size,9);
    assert.equal(suggestions.items.some(i=>i.ownerId===owners[0]),false);
  }finally{api.mock.restore();}
  await ref.update({start:now-1000});
  const live=await act('landing');assert.equal(live.items.length,2);assert.ok(live.items.every(i=>i.sellerReady&&!i.ownerId));
  await ref.update({end:Date.now()-1});await job.update({nextAttemptAt:Date.now()});
  await runAdJob(job,()=>assert.fail('Testanzeigen dürfen nicht geschaltet werden'));
  await assert.rejects(clip(adminId),/keine Videoanzeige/);
  if(storageHost)assert.equal((await admin.storage().bucket().getFiles({prefix:'campaignAdRenditions/'+id+'/'}))[0].length,0);
});
