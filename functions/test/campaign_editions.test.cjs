const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const admin=require('firebase-admin');
const {createOffer,consent,design,isLandingLive}=require('../lib/campaignOffers');
const {mediaKey}=require('../lib/mediaPricing');
const {localSaleRights}=require('./localMediaStripe.cjs');
const {declareFixtureMusicRights}=require('./music_rights_fixture.cjs');
const catalog=require('../lib/campaignCatalog');
const {promotionAction}=require('../lib/promotions');
const {settlePromotion}=require('../lib/campaignPayments');

assert.match(process.env.FIRESTORE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
admin.initializeApp({projectId:'demo-hauau-campaigns',storageBucket:'demo-hauau-campaigns.appspot.com'});
const db=admin.firestore();
before(()=>require('./localMediaStripe.cjs').seedLocalReferenceRates());
after(()=>admin.app().delete());

const {notifyCampaignInvitationChange,notifyCampaignConsentChange}=require('../lib/campaignInvitationChanges');
const campaignChange=(before,after)=>notifyCampaignInvitationChange.run({id:randomUUID(),data:{before,after},params:{campaignId:after.id}});

test('legacy campaign and consent changes invalidate just the authorized owner views, including a missing inbox',async()=>{
  const first=randomUUID(),second=randomUUID(),other=randomUUID();
  const ref=db.collection('ownerCampaigns').doc(),inbox=uid=>db.doc('users/'+uid+'/campaignInvitations/'+ref.id);
  const mine=(uid,extra={})=>promotionAction.run({auth:{uid},data:{action:'invitations',id:ref.id,...extra}});
  const receipt=data=>notifyCampaignConsentChange.run({id:randomUUID(),data,params:{campaignId:ref.id,uid:first}});
  const missing=await ref.get();
  await ref.set({page:{title:'Erste Fassung',look:{background:'x'.repeat(32000)}},signature:'terms',items:[{name:'Stück',owner:'Artist',ownerId:first,version:'original'}],
    paid:true,owners:[first,second],confirmed:[],status:'invited',privateNote:'Admin'});
  const original=await ref.get();
  await inbox(first).set({title:'Nachricht',media:['Stück'],deadline:Date.now()+10000,createdAt:new Date()});
  assert.equal((await inbox(second).get()).exists,false);
  await ref.update({'page.title':'Aktuelle Fassung'});
  const edited=await ref.get();
  await campaignChange(original,edited);
  const message=await inbox(first).get(),marker=await inbox(second).get();
  assert.equal(typeof message.get('offerChange'),'string');
  assert.equal(message.get('title'),'Nachricht');
  assert.deepEqual(Object.keys(marker.data()),['offerChange']);
  assert.equal((await mine(first)).items[0].page.title,'Aktuelle Fassung');
  assert.equal((await inbox(other).get()).exists,false);
  assert.deepEqual((await mine(other)).items,[]);
  const full=(await mine(first)).items[0],card=(await mine(first,{cardCopy:true})).items[0];
  assert.deepEqual(JSON.parse(card.cardCopy),{page:{title:'Aktuelle Fassung',description:''},items:[{name:'Stück',owner:'Artist'}]});
  assert.ok(JSON.stringify(card).length*10<JSON.stringify(full).length);
  const known={cardCopy:true,knownCopy:{[ref.id]:card.copyRevision}};
  assert.equal((await mine(first,known)).items[0].cardCopy,null);
  await ref.update({privateNote:'Betrieb'});
  await campaignChange(edited,await ref.get());
  assert.equal((await inbox(second).get()).get('offerChange'),marker.get('offerChange'));
  const consent=ref.collection('consents').doc(first),absent=await consent.get();
  await consent.set({signature:'terms',includeQuestions:true});
  await receipt({before:absent,after:await consent.get()});
  assert.equal(typeof (await inbox(first).get()).get('consentChange'),'string');
  assert.equal((await inbox(second).get()).get('consentChange'),undefined);
  assert.equal((await mine(first)).items[0].acceptedByMe,true);
  const approved=(await mine(first,known)).items[0];
  assert.equal(approved.acceptedByMe,true);assert.equal(approved.cardCopy,null);
  assert.equal((await mine(second)).items[0].acceptedByMe,false);
  await ref.update({status:'closed',owners:[second]});
  const closed=await ref.get();
  await campaignChange(edited,closed);
  await campaignChange(missing,original); // delayed delivery never reissues an old offer
  assert.deepEqual((await mine(first)).items,[]);
  assert.deepEqual((await mine(first,known)).items,[]);
  assert.deepEqual(Object.keys((await inbox(first).get()).data()),['offerChange']);
  const {createMockUserToken}=require('@firebase/util'),project=admin.app().options.projectId;
  const url='http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/projects/'+project+'/databases/(default)/documents/'+inbox(first).path;
  const readAs=uid=>fetch(url,{headers:{Authorization:'Bearer '+createMockUserToken({sub:uid},project)}});
  const own=await readAs(first);
  assert.equal(own.status,200);
  assert.deepEqual(Object.keys((await own.json()).fields),['offerChange']);
  assert.equal((await readAs(other)).status,403);
  assert.equal((await mine(second)).items[0].status,'closed');
  const newMessage={title:'Neue Einladung',media:['Neues Stück'],deadline:Date.now()+20000,createdAt:new Date()};
  const issue=db.batch();
  issue.update(ref,{owners:[first,second],status:'invited','page.title':'Wiedereinladung'});
  issue.set(inbox(first),newMessage);
  await issue.commit();
  const rejoined=await ref.get(),issued=await inbox(first).get();
  await campaignChange(edited,closed); // late revocation after re-inviting the same owner
  await campaignChange(closed,rejoined);
  assert.ok(issued.updateTime.isEqual((await inbox(first).get()).updateTime));
  assert.equal((await mine(first)).items[0].page.title,'Wiedereinladung');
  const revised=(await mine(first,known)).items[0];
  assert.notEqual(revised.copyRevision,card.copyRevision);
  assert.equal(JSON.parse(revised.cardCopy).page.title,'Wiedereinladung');
  // A historical owner can have the card open despite a missing inbox record.
  await inbox(second).delete();
  await ref.delete();
  await campaignChange(rejoined,await ref.get());
  assert.deepEqual(Object.keys((await inbox(first).get()).data()),['offerChange']);
  assert.deepEqual(Object.keys((await inbox(second).get()).data()),['offerChange']);
  assert.deepEqual((await mine(second)).items,[]);
  const creator=db.collection('ownerCampaigns').doc(),before=await creator.get();
  await creator.set({pageKind:'creator',owners:[first]});
  await campaignChange(before,await creator.get());
  assert.equal((await db.doc('users/'+first+'/campaignInvitations/'+creator.id).get()).exists,false);
});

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

test('master copy saves once per revision and rejects a stale change',async t=>{
  t.mock.method(catalog,'campaignRole',async uid=>uid==='editor'?'admin':'none');
  const id='showcase-master-text-v1',ref=db.collection('campaignTemplates').doc(id);
  const change=(revision,uid='editor')=>promotionAction.run({auth:{uid},data:{action:'saveTemplate',id,revision,
    page:{title:'Master',description:'Unterzeile',color:'#ee3388',layout:'grid',look:{lead:'Lead',accentText:'Akzent'}}}});
  await assert.rejects(change(0,'buyer'));
  const revision=(await ref.get()).get('revision')||0;
  const results=await Promise.allSettled([change(revision),change(revision)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  const saved=await ref.get();assert.equal(saved.get('revision'),revision+1);assert.equal(saved.get('page.description'),'Unterzeile');
});

test('admin colour drafts belong to the page and admin, with safe retries and revision conflicts',async t=>{
  t.mock.method(catalog,'campaignRole',async uid=>uid==='guest'?'none':'admin');
  const uid=randomUUID(),id=randomUUID(),other=randomUUID();
  const call=(user,action,input={})=>promotionAction.run({auth:{uid:user},data:{action,...input}});
  const colors=['#012345','#123456','#234567','#345678','#456789','#567890'];
  const textColors={lead:'#334455',accent:'#445566',subline:'#556677'};
  const page={title:'Entwurf',color:'#123456',description:'',layout:'grid',look:{scene:'city',colors,textColors}};
  const save={id,revision:0,edit:randomUUID(),page};
  await assert.rejects(call('guest','saveAdminLandingDesign',save));
  await assert.rejects(call(uid,'saveAdminLandingDesign',{...save,page:{...page,look:{colors:['invalid']}}}));
  assert.deepEqual(await call(uid,'saveAdminLandingDesign',save),{revision:1});
  assert.deepEqual(await call(uid,'saveAdminLandingDesign',save),{revision:1});
  assert.deepEqual((await call(uid,'adminLandingDesign')).draft.page.look.textColors,textColors);
  assert.equal((await call(randomUUID(),'adminLandingDesign',{id})).draft,null);
  await call(uid,'saveAdminLandingDesign',{...save,id:other,edit:randomUUID()});
  assert.equal((await call(uid,'adminLandingDesign')).draft.id,other);
  assert.deepEqual((await call(uid,'adminLandingDesign',{id})).draft.page.look.colors,colors);
  await assert.rejects(call(uid,'saveAdminLandingDesign',{...save,edit:randomUUID()}),{code:'aborted'});
  await db.collection('ownerCampaigns').doc(id).set({creator:uid});
  assert.equal((await call(uid,'adminLandingDesign',{id})).closed,true);
  await assert.rejects(call(uid,'saveAdminLandingDesign',{...save,revision:1,edit:randomUUID()}));
});

test('four owner messages, consent, separate payment states, timed publication and idempotent retries',async t=>{
  const ref=db.collection('ownerCampaigns').doc(),now=Date.now(),id=ref.id;
  const owners=Array.from({length:4},()=>randomUUID());
  const items=owners.map(avatarId=>({avatarId,mediaId:'single',documentId:'single',mediaType:'audio'}));
  const {localMediaSeller,localMediaStripe}=require('./localMediaStripe.cjs');
  const fan=db.collection('users').doc();
  const bucket=admin.storage().bucket();
  const url=uid=>'gs://'+bucket.name+'/avatars/'+uid+'/audios/single';
  const seed=db.batch();
  seed.set(fan,{walletVersion:2,credits:1000});

  for(const [index,uid] of owners.entries()){
    seed.set(db.doc('users/'+uid),localMediaSeller());
    seed.set(db.doc('avatars/'+uid),{userId:uid,isPublic:true,name:'Artist '+index});
    await bucket.file('avatars/'+uid+'/audios/single').save('local song '+index,{resumable:false});
    seed.set(db.doc('avatars/'+uid+'/audios/single'),{...localSaleRights(uid),url:url(uid),originalFileName:'Single '+index,price:3,currency:'EUR'});
  }
  await seed.commit();
  await Promise.all(owners.map(uid=>declareFixtureMusicRights({sellerId:uid,avatarId:uid,documentId:'single',
    mediaType:'audio',expectedUrl:url(uid)},{kind:'direct',territories:['WORLD']})));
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
  const paidCard=stripe.pay(card.sessionId);
  await checkout.handleMediaPurchaseWebhook(paidCard,admin,stripe.client,paidCard.stripeAccount);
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
  const trackUrl=i=>storageHost?'gs://demo-hauau-campaigns.appspot.com/avatars/'+avatarIds[i]+'/track.mp3':'https://example.invalid/'+avatarIds[i]+'/track.mp3';
  const batch=db.batch();
  for(const [n,uid] of owners.entries()){
    batch.set(db.doc('users/'+uid),{...localMediaSeller(),email:uid+'@example.invalid'});
    batch.set(db.doc('ownerStorage/'+uid),{plan:'month',paidUntil:now+60*day});
    batch.set(db.doc('avatars/'+avatarIds[n]),{userId:uid,firstName:'Pia',lastName:'Stahl',nickname:'Stage'+n,isPublic:true,avatarImageUrl:'https://example.invalid/avatar'});
    batch.set(db.doc('avatars/'+avatarIds[n]+'/audios/track'),{...localSaleRights(uid),originalFileName:'Track '+n,price:3,currency:'EUR',url:trackUrl(n),tags:['RareJazz'+n]});
  }
  await batch.commit();
  if(storageHost){
    const {execFileSync}=require('node:child_process');
    const track=execFileSync(require('ffmpeg-static'),['-loglevel','error','-f','lavfi','-i','sine=frequency=523:duration=8','-f','mp3','pipe:1']);
    await Promise.all(avatarIds.map(id=>admin.storage().bucket().file('avatars/'+id+'/track.mp3').save(track,{resumable:false,contentType:'audio/mpeg'})));
  }
  await Promise.all(owners.map((uid,n)=>declareFixtureMusicRights({sellerId:uid,avatarId:avatarIds[n],documentId:'track',
    mediaType:'audio',expectedUrl:trackUrl(n)},{kind:'direct',territories:['WORLD']})));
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
  if(!storageHost){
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
    await db.doc('ownerStorage/'+owners[2]).update({paidUntil:Date.now()-1});
    assert.deepEqual(await clip(adminId,0,{knownKey:clips[0].key}),{key:clips[0].key,unchanged:true});
    const sourceAvatar=db.doc('avatars/'+avatarIds[2]);
    await sourceAvatar.update({isPublic:false});
    try{await assert.rejects(clip(adminId,0,{knownKey:clips[0].key}),/live/);}
    finally{await sourceAvatar.update({isPublic:true});}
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

test('one invitation and one per-slot checkout cover repeated files in their exact positions',async t=>{
  const {paidPromotion}=require('../lib/campaignDelivery');
  const {promotionCheckout}=require('../lib/campaignPayments');
  const {localMediaSeller,localMediaStripe}=require('./localMediaStripe.cjs');
  const accounts=require('../lib/adConnections'),stripe=localMediaStripe();
  const uid=randomUUID(),curator=randomUUID(),id=randomUUID(),now=Date.now(),day=86400000;
  const ref=db.doc('ownerCampaigns/'+id),batch=db.batch();
  t.mock.method(catalog,'campaignRole',async who=>who===curator?'admin':'none');
  t.mock.method(accounts,'getAutomaticRevision',async c=>'local-'+c);
  t.mock.method(require('../lib/mediaCheckout'),'getMediaStripe',()=>stripe.adapter);
  const pay=stripe.adapter.checkout.sessions.create,charges=[];
  stripe.adapter.checkout.sessions.create=(params,options)=>{
    charges.push(params.line_items.map(i=>i.price_data.unit_amount));
    return pay(params,options);
  };
  const files=['A.jpg','B.jpg'].map((name,i)=>({avatarId:uid,expectedOwnerId:uid,mediaType:'image',documentId:name,mediaId:name,positions:i?[3,4]:[1,2]}));
  batch.set(db.doc('users/'+uid),localMediaSeller());
  batch.set(db.doc('ownerStorage/'+uid),{plan:'month',paidUntil:now+30*day});
  batch.set(db.doc('avatars/'+uid),{userId:uid,name:'Testavatar',isPublic:true});
  for(const f of files)batch.set(db.doc('avatars/'+uid+'/images/'+f.documentId),{url:'https://example.invalid/'+f.documentId,originalFileName:f.documentId,price:0});
  await batch.commit();
  await Promise.all(files.map(f=>declareFixtureMusicRights({...f,sellerId:uid,expectedUrl:'https://example.invalid/'+f.documentId},{kind:'noMusic'})));
  const input={action:'createWithPlatformBudgets',id,seatLimit:4,items:files,genre:'pop',paid:true,priceRevision:0,facebookBudget:25000,instagramBudget:25000,tiktokBudget:50000,
    design:{title:'Platzprüfung',color:'#885577',layout:'grid'},deadline:now+day,start:now+4*day,end:now+11*day};
  const issue=(data,who=curator)=>paidPromotion.run({auth:{uid:who},data});
  const act=(action,who,extra={})=>promotionAction.run({auth:who?{uid:who}:undefined,data:{action,id,...extra}});
  await assert.rejects(issue(input,uid));
  for(const invalid of [{facebookBudget:-1},{instagramBudget:1.5},{tiktokBudget:null},{tiktokBudget:0},{tiktokBudget:49999},{metaBudget:50000}])
    await assert.rejects(issue({...input,...invalid}));
  for(const changed of [{expectedOwnerId:randomUUID()},{expectedVersion:'stale'}])
    await assert.rejects(issue({...input,items:[{...files[0],...changed},files[1]]}),/erneut belegen/);
  for(const positions of [[1,4],[5],[],['3'],[3,3]])await assert.rejects(issue({...input,items:[files[0],{...files[1],positions}]}));
  const beforeIssue=await ref.get(),mail=db.doc('users/'+uid+'/campaignInvitations/'+id);
  await mail.set({offerChange:'prior-withdrawal'});
  await issue(input);await issue(input);
  const issued=await ref.get(),signature=issued.get('signature'),notification=await mail.get();
  await campaignChange(beforeIssue,issued);
  assert.ok(notification.updateTime.isEqual((await mail.get()).updateTime));
  assert.equal(notification.get('offerChange'),undefined);
  await assert.rejects(issue({...input,facebookBudget:24999,instagramBudget:25001}),/already exists/);
  await assert.rejects(issue({...input,items:[{...files[0],positions:[3,4]},{...files[1],positions:[1,2]}]}));
  const inbox=await db.collection('users/'+uid+'/campaignInvitations').get();
  assert.equal(inbox.size,1);assert.deepEqual(inbox.docs[0].get('media'),['A.jpg · Platz 1, Platz 2','B.jpg · Platz 3, Platz 4']);
  const offer=(await act('invitations',uid)).items.find(c=>c.id===id);
  assert.deepEqual(offer.items.map(i=>[i.name,i.positions]),[['A.jpg',[1,2]],['B.jpg',[3,4]]]);
  assert.deepEqual([offer.quantity,offer.ownerBudget,offer.ownerFee,offer.net],[4,100000,7600,107600]);
  assert.deepEqual([offer.facebookBudget,offer.instagramBudget,offer.tiktokBudget],[25000,25000,50000]);
  const lineup=['A.jpg','A.jpg','B.jpg','B.jpg'];
  assert.deepEqual((await act('landing',uid,{includeDraftSlots:true})).items.map(i=>i.name),lineup);
  await assert.rejects(act('consent',uid,{signature}));
  await assert.rejects(act('consentWithPlacements',randomUUID(),{signature}));
  const accept=()=>act('consentWithPlacements',uid,{signature});
  assert.equal((await accept()).state,'reserved');await accept();
  const reservation=await mail.get();
  await campaignChange(issued,await ref.get());
  assert.ok(reservation.updateTime.isEqual((await mail.get()).updateTime));
  const receipt=await ref.collection('consents').doc(uid).get();
  assert.deepEqual(receipt.get('placements').map(i=>i.positions),[[1,2],[3,4]]);assert.equal(receipt.get('net'),107600);
  assert.deepEqual((await ref.get()).get('seats')[0].positions,[1,2,3,4]);
  const checkout=await promotionCheckout(uid,id,false);assert.deepEqual(await promotionCheckout(uid,id,false),checkout);
  assert.deepEqual(charges,[[100000,7600]]);assert.equal(stripe.sessions.size,1);
  const sess={...stripe.pay([...stripe.sessions.keys()][0]),mode:'payment',client_reference_id:uid,currency:'eur',amount_subtotal:107600,
    amount_total:128044,automatic_tax:{status:'complete'},livemode:false};
  await settlePromotion(sess);await settlePromotion(sess);assert.equal((await accept()).state,'paid');
  const campaign=await ref.get();assert.deepEqual(campaign.get('confirmed'),[uid]);assert.equal(campaign.get('status'),'funded');
  assert.deepEqual(campaign.get('items').map(i=>i.name),lineup);assert.equal(isLandingLive(campaign,input.start),true);
  const job=db.doc('campaignAdJobs/'+id);
  const asset=t.mock.method(require('../lib/campaignAdMedia'),'adAsset',async(_id,i)=>({key:mediaKey([i.version]),title:i.name,owner:i.owner}));
  await require('../lib/campaignAdBooking').runAdJob(job,()=>assert.fail('external ad activation'));
  assert.equal((await ref.get()).get('adBooking'),'test');assert.equal(asset.mock.callCount(),2);
  assert.equal((await job.get()).get('clips').length,4);
  await ref.update({start:now-1000});assert.deepEqual((await act('landing')).items.map(i=>i.name),lineup);
});

test('a standby owner cannot take a proposed position before its owner answers',()=>{
  const {initialSeat,occupyPositions,confirmedLineup}=require('../lib/campaignSeats');
  const a=initialSeat('a'),b=initialSeat('b'),standby=initialSeat('w');
  const files=[{ownerId:'a',name:'A',positions:[1,4]},{ownerId:'b',name:'B',positions:[2,3]},{ownerId:'w',name:'W',positions:[]}];
  const seats=[a,b,standby],allocate=()=>occupyPositions(seats,files,4,10,false,100,50);
  standby.state='waiting';standby.sequence=1;allocate();assert.equal(standby.state,'waiting');
  b.state='waiting';b.sequence=2;allocate();assert.deepEqual(b.positions,[2,3]);assert.equal(standby.state,'waiting');
  a.state='declined';allocate();assert.deepEqual(standby.positions,[1]);
  assert.deepEqual(confirmedLineup(seats,files,4).map(f=>f.name),['W','B','B']);
});

test('two owners confirm disjoint slot groups in reverse order without checkout',async t=>{
  const now=Date.now(),day=86400000,id=randomUUID(),curator=randomUUID(),a=randomUUID(),b=randomUUID();
  const items=[],seed=db.batch(),ref=db.doc('ownerCampaigns/'+id);
  t.mock.method(catalog,'campaignRole',async uid=>uid===curator?'admin':'none');
  for(const [uid,positions] of [[a,[1,4]],[b,[2,3]]]){
    seed.set(db.doc('users/'+uid),require('./localMediaStripe.cjs').localMediaSeller());
    seed.set(db.doc('ownerStorage/'+uid),{plan:'month',paidUntil:now+30*day});
    seed.set(db.doc('avatars/'+uid),{userId:uid,name:'Avatar',isPublic:true});
    for(const n of positions){
      const name='Bild '+n;
      seed.set(db.doc('avatars/'+uid+'/images/'+name),{url:'https://example.invalid/'+n,originalFileName:name,price:0});
      items.push({avatarId:uid,mediaId:name,documentId:name,mediaType:'image',expectedOwnerId:uid,positions:[n]});
    }
  }
  await seed.commit();
  await Promise.all(items.map(item=>declareFixtureMusicRights({...item,sellerId:item.expectedOwnerId,
    expectedUrl:'https://example.invalid/'+item.positions[0]},{kind:'noMusic'})));
  const act=(action,uid,extra={})=>promotionAction.run({data:{id,action,...extra},auth:uid?{uid}:undefined});
  await act('createWithPlacements',curator,{seatLimit:4,items,genre:'pop',paid:false,
    design:{title:'Freie Plätze',color:'#885577',layout:'grid'},deadline:now+day,start:now+2*day,end:now+4*day});
  const signature=(await ref.get()).get('signature');
  for(const [uid,positions] of [[a,[1,4]],[b,[2,3]]]){
    const inbox=await db.collection('users/'+uid+'/campaignInvitations').get();
    assert.equal(inbox.size,1);assert.deepEqual(inbox.docs[0].get('media'),positions.map(n=>'Bild '+n+' · Platz '+n));
    const own=(await act('landing',uid,{includeDraftSlots:true})).items;
    assert.deepEqual((await act('landing',uid)).items.map(i=>i.name),positions.map(n=>'Bild '+n));
    assert.deepEqual(own.map(i=>i?.name??null),[1,2,3,4].map(n=>positions.includes(n)?'Bild '+n:null));
  }
  await act('consentWithPlacements',b,{signature});
  assert.deepEqual((await ref.get()).get('confirmed'),[b]);await assert.rejects(act('landing'));
  await Promise.all([act('consentWithPlacements',a,{signature}),act('consentWithPlacements',a,{signature})]);
  const final=await ref.get();assert.equal(final.get('status'),'published');
  assert.equal((await ref.collection('consents').get()).size,2);
  assert.equal((await db.collection('promotionPayments').where('offerId','==',id).get()).size,0);
  await ref.update({start:now-1000});assert.deepEqual((await act('landing')).items.map(i=>i.name),['Bild 1','Bild 2','Bild 3','Bild 4']);
});

test('campaign interview shows up to five approved answers and plays the stored recording only',async t=>{
  assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
  const {scopeKey,recordingRef}=require('../lib/preparedContent');
  const id=randomUUID(),uid=randomUUID(),avatar=db.collection('avatars').doc(),now=Date.now(),day=86400000;
  const media={avatarId:avatar.id,documentId:'photo',mediaId:'photo',mediaType:'image'};
  const campaign=db.doc('ownerCampaigns/'+id);
  await db.doc('users/'+uid).set(require('./localMediaStripe.cjs').localMediaSeller());
  await db.doc('ownerStorage/'+uid).set({plan:'month',paidUntil:now+10*day});
  await avatar.set({userId:uid,isPublic:true,nickname:'M',nicknamePublic:true,training:{voice:{cloneVoiceId:'existing-voice'}}});
  const file=avatar.collection('images').doc('photo');
  await file.set({url:'https://example.invalid/photo',originalFileName:'Photo',isFree:true});
  await declareFixtureMusicRights({...media,sellerId:uid,expectedUrl:'https://example.invalid/photo'},{kind:'noMusic'});
  const stamp=(await file.get()).createTime,version=stamp.seconds+'.'+stamp.nanoseconds;
  const answers=avatar.collection('preparedAnswers');
  const base={ownerId:uid,scopeKey:scopeKey(media),sourceVersion:version,revision:1};
  const batch=db.batch();
  batch.set(answers.doc('product'),{...base,question:'Product?',answer:'Product answer'});
  for(let i=0;i<5;i++){
    batch.set(answers.doc('product'+i),{...base,question:'Product question '+i,answer:'Product answer '+i});
  }
  for(let i=0;i<5;i++)batch.set(answers.doc('profile'+i),{...base,scopeKey:'avatar',sourceVersion:'avatar',question:'Profile '+i,answer:'Profile answer'});
  batch.set(answers.doc('stale'),{...base,sourceVersion:'older',question:'Old',answer:'Private'});
  batch.set(answers.doc('foreign'),{...base,ownerId:'elsewhere',question:'Foreign',answer:'Private'});
  const path='avatars/'+avatar.id+'/voice_previews/test.mp3';
  batch.set(recordingRef(await avatar.get(),'product','Product answer','existing-voice'),{path});
  await batch.commit();
  const stored=Buffer.from('recorded-audio-fixture');
  await admin.storage().bucket().file(path).save(stored,{resumable:false,contentType:'audio/mpeg'});
  t.mock.method(catalog,'campaignRole',async u=>u==='curator'||u===uid?'admin':'none');
  const act=(action,user,extra={})=>promotionAction.run({data:{action,id,...extra},auth:user?{uid:user}:undefined});
  const quotes=user=>act('previewMediaPrices',user,{items:[media]});
  const {avatarPreparedContent}=require('../lib/preparedContent');
  const previewAudio=user=>avatarPreparedContent.run({auth:{uid:user},data:{avatarId:avatar.id,scope:media,action:'audio',answerId:'product'}});
  assert.equal((await quotes(uid))[0].questions.find(q=>q.id==='product').audio,true);
  assert.deepEqual((await quotes('curator'))[0].questions,[]);
  await assert.rejects(quotes('guest'),/Admin required/);
  assert.equal((await previewAudio(uid)).url,'data:audio/mpeg;base64,'+stored.toString('base64'));
  await assert.rejects(previewAudio('curator'),/Unavailable/);
  await act('createWithPlacements','curator',{seatLimit:2,items:[{...media,expectedOwnerId:uid,positions:[1,2]}],genre:'pop',paid:false,
    design:{title:'Interview',preset:'thema1~neon~12345678~modern',color:'#ff3497',layout:'grid'},deadline:now+day,start:now+2*day,end:now+4*day});
  const audio={item:media,answerId:'product',revision:1};
  await assert.rejects(act('campaignAnswerAudio',null,audio));
  const preview=await act('landing',uid,{includeDraftSlots:true});
  assert.equal(preview.items.length,2);
  assert.deepEqual(preview.items[0].questions.map(q=>q.id),['product','product0','product1','product2','product3']);
  assert.deepEqual(preview.items.map(i=>[i.cents,i.currency,i.creditPriceEurCents]),[[0,'eur',0],[0,'eur',0]]);
  assert.equal(preview.items[0].questions[0].id,'product');assert.equal(preview.items[0].publicName,'M');
  assert.equal(preview.items[0].questions[0].audio,true);assert.equal(preview.items[0].questions[1].audio,false);
  const signature=(await campaign.get()).get('signature');
  await act('consentWithPlacements',uid,{signature,includeQuestions:true});
  await campaign.update({start:now-1000});
  assert.deepEqual((await act('landing')).items[0].questions,preview.items[0].questions);
  assert.equal((await act('campaignAnswerAudio',null,audio)).url,'data:audio/mpeg;base64,'+stored.toString('base64'));
  await assert.rejects(act('campaignAnswerAudio',null,{...audio,answerId:'foreign'}));
  const receipt=campaign.collection('consents').doc(uid);
  const translation={language:'fr',texts:['Product?','Product answer']};
  const originalFetch=global.fetch;
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'demo-hauau-campaigns');
  t.mock.method(admin.app().options.credential,'getAccessToken',async()=>({access_token:'local-test',expires_in:60}));
  let calls=0;
  const targets=[];
  t.mock.method(global,'fetch',async(url,options)=>{
    if(!String(url).startsWith('https://translation.googleapis.com/'))return originalFetch(url,options);
    const translated=JSON.parse(options.body);targets.push(translated.targetLanguageCode);
    assert.deepEqual(translated.contents,translation.texts);calls++;
    return {ok:true,json:async()=>({translations:[{translatedText:'Produit ?'},{translatedText:'Réponse'}]})};
  });
  assert.deepEqual((await act('landingTranslation',null,translation)).translations,['Produit ?','Réponse']);
  await act('landingTranslation',null,translation);assert.equal(calls,1);
  await assert.rejects(act('landingTranslation',null,{language:'fr',texts:['Private']}));
  await receipt.update({includeQuestions:false});
  await assert.rejects(act('landingTranslation',null,translation));assert.equal(calls,1);
  assert.deepEqual((await act('landing')).items[0].questions,[]);
  await assert.rejects(act('campaignAnswerAudio',null,audio));
  await receipt.update({includeQuestions:true});
  for(const [language,expected] of [['zh-Hant','zh-TW'],['zh-Hans','zh-CN'],['ta','ta'],['he','iw']]){
    await act('landingTranslation',null,{...translation,language});assert.equal(targets.at(-1),expected);
  }
  await answers.doc('product').update({answer:'Edited',revision:2});
  assert.ok(!(await act('landing')).items[0].questions.some(q=>q.id==='product'));
  await assert.rejects(act('campaignAnswerAudio',null,audio));
});

test('public avatar audio guest checkout and recovery with a verified checkout address',async t=>{
  assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
  const {startCampaignCart,settleCampaignCart,campaignMediaCheckout}=require('../lib/campaignCart');
  const {localMediaSeller,localMediaStripe}=require('./localMediaStripe.cjs');
  const stripe=localMediaStripe(),seller=localMediaSeller(),artist=randomUUID(),buyer=randomUUID();
  const email=buyer+'@example.invalid',avatar=db.collection('avatars').doc();
  const object=admin.storage().bucket().file('avatars/'+avatar.id+'/audios/song.mp3');
  await object.save('local audio fixture',{resumable:false,contentType:'audio/mpeg'});
  const playlist=avatar.collection('playlists').doc('public'),entry=playlist.collection('timelineItems').doc('song');
  await Promise.all([
    avatar.set({userId:artist,isPublic:true}),
    db.doc('users/'+artist).set(seller),
    db.doc('ownerStorage/'+artist).set({plan:'month',paidUntil:Date.now()+86400000}),
    avatar.collection('audios').doc('song').set({...localSaleRights(artist),url:'gs://'+object.bucket.name+'/'+object.name,originalFileName:'Song.mp3',price:2.99,currency:'EUR'}),
    playlist.set({weeklySchedules:Array.from({length:7},(_,i)=>({weekday:i+1}))}),
    playlist.collection('timelineAssets').doc('song').set({type:'audio',mediaDocumentId:'song'}),
    entry.set({assetId:'song',order:0,activity:true}),
  ]);
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  await declareFixtureMusicRights({sellerId:artist,avatarId:avatar.id,mediaType:'audio',documentId:'song',
    expectedUrl:'gs://'+object.bucket.name+'/'+object.name},{kind:'direct',territories:['WORLD']});
  const line={avatarId:avatar.id,mediaId:'song',documentId:'song',mediaType:'audio',playlistId:'public',itemId:'song',
    currency:'eur',amount:299,sellerRevision:seller.sellerDisclosure.revision,deliveryConsent:'digital-media-v1'};
  const origin='http://127.0.0.1:19471',request={action:'startAvatarGuest',requestId:randomUUID(),
    items:[line],method:'stripe',origin,expectedTotal:299};
  const start=(overrides={})=>startCampaignCart(undefined,{...request,...overrides},stripe.client,'local',origin);
  await assert.rejects(start({expectedTotal:298}),/Gesamtpreis/);
  await assert.rejects(start({items:[{...line,itemId:'unpublished'}]}),/nicht mehr verfügbar/);
  const first=await start();
  assert.deepEqual(await start(),first);
  assert.equal(first.quotedTotal,299);
  assert.equal(stripe.sessions.size,1);
  const session={...stripe.pay([...stripe.sessions.keys()][0]),customer_details:{email}};
  t.mock.method(admin.auth(),'getUserByEmail',async()=>{throw Object.assign(Error('guest'),{code:'auth/user-not-found'});});
  await settleCampaignCart(session,stripe.adapter,true);
  await settleCampaignCart(session,stripe.adapter,true);
  const order=db.doc('campaignMediaOrders/'+first.order);
  assert.equal((await order.get()).get('claimedBy'),undefined);
  assert.equal((await order.get()).get('returnBase'),origin);
  const account={uid:buyer,email,emailVerified:false};
  t.mock.method(admin.auth(),'getUser',async()=>account);
  const recover=()=>campaignMediaCheckout.run({action:'recoverGuests'},{auth:{uid:buyer}});
  const moments=db.collection('users/'+buyer+'/moments');
  assert.equal((await recover()).verified,false);
  account.emailVerified=true;
  account.email='wrong@example.invalid';
  assert.equal((await recover()).recovered,false);
  assert.equal((await moments.get()).empty,true);
  account.email=email;
  assert.equal((await recover()).recovered,true);
  assert.equal((await recover()).recovered,false);
  assert.equal((await moments.get()).size,1);
  assert.equal((await order.get()).get('claimedBy'),buyer);
});

test('a free product is available on its landing page without seller onboarding, Stripe or credits',async()=>{
  const {startCampaignCart}=require('../lib/campaignCart');
  const {readMediaOffer}=require('../lib/mediaPricing');
  const {sourceVersion}=require('../lib/campaignSeats');
  const avatar=db.collection('avatars').doc(),artist=db.collection('users').doc(),fan=db.collection('users').doc();
  const campaign=db.collection('ownerCampaigns').doc(),file=avatar.collection('audios').doc('demo');
  const asset=admin.storage().bucket().file(avatar.path+'/audio/demo.wav');
  await asset.save('test song',{resumable:false,contentType:'audio/wav'});
  const input={avatarId:avatar.id,mediaId:file.id,documentId:file.id,mediaType:'audio'};
  await Promise.all([artist.set({}),fan.set({credits:0,walletVersion:2}),avatar.set({userId:artist.id,isPublic:true}),
    db.doc('ownerStorage/'+artist.id).set({plan:'month',paidUntil:Date.now()+86400000}),
    file.set({url:'gs://'+asset.bucket.name+'/'+asset.name,originalFileName:'Demo',isFree:true})]);
  await declareFixtureMusicRights({...input,sellerId:artist.id,expectedUrl:'gs://'+asset.bucket.name+'/'+asset.name},
    {kind:'direct',territories:['WORLD']});
  const offer=await db.runTransaction(tx=>readMediaOffer(tx,input));
  await campaign.set({published:true,status:'published',paid:false,start:Date.now()-1000,end:Date.now()+86400000,
    owners:[artist.id],confirmed:[artist.id],items:[{...input,ownerId:artist.id,name:'Demo',version:sourceVersion(offer)}],page:{title:'Demo'}});
  const landing=async()=>(await promotionAction.run({data:{action:'landing',id:campaign.id}})).items[0];
  const free=await landing();
  assert.deepEqual([free.cents,free.creditPriceEurCents,free.sellerReady],[0,0,true]);
  const result=await startCampaignCart(fan.id,{campaignId:campaign.id,method:'credits',requestId:randomUUID(),
    items:[{...input,amount:0,expectedCredits:0,currency:'eur'}]},()=>assert.fail('Free download must not contact Stripe'));
  assert.ok(result.ok);
  assert.equal((await fan.collection('moments').get()).size,1);
  assert.equal((await fan.get()).get('credits'),0);
  assert.equal((await artist.collection('sales').get()).size,0);
  await file.update({isFree:false,price:0.13,currency:'EUR'});
  const changed=await landing();
  assert.deepEqual([changed.cents,changed.creditPriceEurCents,changed.sellerReady],[13,13,false]);
});

test('campaign media charge 19 community credits or the cash price with a 50-cent cart minimum',async t=>{
  assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
  const {startCampaignCart,settleCampaignCart}=require('../lib/campaignCart');
  const {readMediaOffer}=require('../lib/mediaPricing');
  const {sourceVersion}=require('../lib/campaignSeats');
  const {localMediaSeller,localMediaStripe}=require('./localMediaStripe.cjs');
  const stripe=localMediaStripe(),seller=localMediaSeller(),owner=randomUUID(),buyer=randomUUID(),id=randomUUID();
  const bucket=admin.storage().bucket(),avatar=db.collection('avatars').doc(),now=Date.now();
  await avatar.set({userId:owner,isPublic:true});
  await db.doc('users/'+owner).set({...seller,walletVersion:2,credits:0});
  await db.doc('users/'+buyer).set({walletVersion:2,credits:100});
  await db.doc('ownerStorage/'+owner).set({plan:'month',paidUntil:now+86400000});
  const inputs=[],items=[];
  for(const name of ['first','second']){
    const object=bucket.file('avatars/'+avatar.id+'/images/'+name+'.jpg');
    await object.save('local test image',{resumable:false,contentType:'image/jpeg'});
    const input={avatarId:avatar.id,mediaId:name,documentId:name,mediaType:'image'};
    await avatar.collection('images').doc(name).set({url:'gs://'+bucket.name+'/'+object.name,originalFileName:name+'.jpg',
      ...localSaleRights(owner),price:0.29,...(name==='first'&&{creditPriceEurCents:19})});
    await declareFixtureMusicRights({...input,sellerId:owner,expectedUrl:'gs://'+bucket.name+'/'+object.name},{kind:'noMusic'});
    const offer=await db.runTransaction(tx=>readMediaOffer(tx,input));
    items.push({...input,ownerId:owner,name,version:sourceVersion(offer)});
    inputs.push({...input,amount:29,currency:'eur',expectedCredits:name==='first'?19:29,sellerRevision:seller.sellerDisclosure.revision,deliveryConsent:'digital-media-v1'});
  }
  await db.doc('ownerCampaigns/'+id).set({published:true,status:'published',paid:false,start:now-1000,end:now+86400000,owners:[owner],confirmed:[owner],items,page:{title:'Shop'}});
  const shop=await promotionAction.run({data:{action:'landing',id}});
  assert.deepEqual(shop.items.map(i=>[i.cents,i.creditPriceEurCents]),[[29,19],[29,29]]);
  const buy=(uid,method,lines,requestId=randomUUID())=>startCampaignCart(uid,{campaignId:id,method,items:lines,requestId,
    expectedTotal:lines.reduce((sum,l)=>sum+l.amount,0)},stripe.client);
  await assert.rejects(buy(undefined,'credits',[inputs[0]]));
  await assert.rejects(buy(buyer,'credits',[{...inputs[0],expectedCredits:29}]),/MEDIA_PRICE_CHANGED/);
  await assert.rejects(buy(undefined,'stripe',[inputs[0]]),/0,50/);
  assert.equal(stripe.sessions.size,0);
  const request=randomUUID(),paid=await buy(buyer,'credits',[inputs[0]],request);
  assert.deepEqual(await buy(buyer,'credits',[inputs[0]],request),paid);
  assert.equal((await db.doc('users/'+buyer).get()).get('credits'),81);
  const sales=db.collection('users/'+owner+'/sales');
  const sale=(await sales.get()).docs[0].data();
  assert.deepEqual([sale.grossCents,sale.platformFeeCents,sale.netCents],[19,7,12]);
  const guestRequest=randomUUID();
  await buy(undefined,'stripe',inputs,guestRequest);
  const session={...stripe.pay([...stripe.sessions.keys()][0]),customer_details:{email:'guest@example.invalid'}};
  t.mock.method(admin.auth(),'getUserByEmail',async()=>{throw Object.assign(new Error('Local guest'),{code:'auth/user-not-found'});});
  assert.equal(session.amount_total,58);
  await settleCampaignCart(session,stripe.adapter,true);
  await settleCampaignCart(session,stripe.adapter,true);
  const cash=(await sales.where('method','==','stripe').get()).docs.map(d=>d.data());
  assert.equal(cash.length,2);
  assert.ok(cash.every(s=>s.grossCents===29));
  assert.deepEqual(cash.map(s=>s.platformFeeCents).sort(),[3,4]);
  assert.equal(cash.reduce((sum,s)=>sum+s.stripeFeeCents,0),31);
  assert.equal(cash.reduce((sum,s)=>sum+s.netCents,0),20);
  const settlement=await db.doc('mediaChargeSettlements/ch_'+session.id).get();
  assert.equal(settlement.get('processingCents'),undefined);
  assert.equal(settlement.get('actualStripeFeeCents'),undefined);

  const {campaignMediaCheckout}=require('../lib/campaignCart');
  const {campaignFile}=require('../lib/campaignDownloads');
  const {CRC32C}=require('@google-cloud/storage');
  const guest=randomUUID(), order=session.metadata.orderKey;
  const documentRequest={action:'documents',order,session:session.id,requestId:guestRequest};
  const pdf='https://pay.stripe.com/invoice/local-test/pdf';
  Object.assign(stripe.sessions.get(session.id),{invoice:{status:'paid',invoice_pdf:pdf}});
  t.mock.method(require('../lib/mediaCheckout'),'getMediaStripe',()=>stripe.adapter);
  assert.deepEqual((await campaignMediaCheckout.run(documentRequest,{})).documents,[{kind:'invoice',url:pdf}]);
  await assert.rejects(campaignMediaCheckout.run({...documentRequest,requestId:randomUUID()},{}),/Zugriff/);
  await assert.rejects(campaignMediaCheckout.run({action:'documents',order},{auth:{uid:buyer}}),/Zugriff/);
  const account={uid:guest,email:'guest@example.invalid',emailVerified:false};
  t.mock.method(admin.auth(),'getUser',async()=>account);
  const claim=()=>campaignMediaCheckout.run({action:'claim',order},{auth:{uid:guest}});
  await assert.rejects(claim(),/Konto/);
  account.emailVerified=true;
  assert.equal((await claim()).items.length,2);
  assert.equal((await campaignMediaCheckout.run({action:'documents',order},{auth:{uid:guest}})).documents[0].url,pdf);
  await assert.rejects(campaignMediaCheckout.run(documentRequest,{auth:{uid:buyer}}),/Zugriff/);
  assert.equal((await claim()).items.length,2);
  await assert.rejects(campaignFile(buyer,{action:'begin',order,index:0}),/Konto/);
  for(const index of [0,1]){
    const request={order,index};
    const {attempt}=await campaignFile(guest,{...request,action:'begin'});
    const args={...request,attempt};
    const {bytes}=await campaignFile(guest,{...args,action:'chunk',offset:0});
    const content=Buffer.from(bytes,'base64');
    assert.equal(content.toString(),'local test image');
    const crc=new CRC32C();crc.update(content);
    await assert.rejects(campaignFile(guest,{...args,action:'finish',crc32c:'invalid'}));
    const finish={...args,action:'finish',crc32c:crc.toString()};
    await campaignFile(guest,finish);await campaignFile(guest,finish);
    const delivery=db.doc('campaignMediaOrders/'+order+'/downloads/'+index);
    assert.equal((await delivery.get()).get('count'),1);
    assert.equal((await delivery.collection('receipts').get()).size,1);
  }
  await avatar.collection('images').doc('first').update({currency:'CHF'});
  const partial=await promotionAction.run({data:{action:'landing',id}});
  assert.deepEqual(partial.items.map(i=>[i.documentId,i.position,i.cents,i.currency]),[['second',2,29,'eur']]);
  await avatar.collection('images').doc('first').update({price:0.50,currency:'EUR'});
  const updated=await promotionAction.run({data:{action:'landing',id}});
  assert.equal(updated.items[0].cents,50);
  assert.equal(updated.items[0].creditPriceEurCents,19);
  await buy(undefined,'stripe',[{...inputs[0],amount:50}]);
  assert.equal([...stripe.sessions.values()].at(-1).amount_total,50);
  const {reconcileSaleEvent}=require('../lib/mediaSettlementAdjustments');
  const charge='ch_'+session.id;
  for(const [i,amount] of [-1,-57].entries()){
    const id='re_local_'+i;
    const event={id:'evt_'+id,type:'refund.updated',data:{object:{object:'refund',id,charge}}};
    stripe.refunds.set(id,{id,object:'refund',charge,currency:'eur',metadata:i?{}:{hauau_line:'0'},amount:-amount,status:'succeeded',balance_transaction:{
      id:'balance_'+id,amount,currency:'eur',fee:0,fee_details:[],source:id,type:'refund'}});
    await reconcileSaleEvent(event,stripe.adapter);
    await reconcileSaleEvent(event,stripe.adapter);
  }
  const reversed=(await sales.where('method','==','stripe').get()).docs;
  assert.ok(reversed.every(doc=>doc.get('reversedGrossCents')===29));
  assert.equal(reversed.reduce((total,doc)=>total+doc.get('netCents'),0),-31);
  assert.equal((await settlement.ref.get()).get('processingChange')??0,0);
});

test('campaign checkout rejects an account switch before starting any payment or claim',async()=>{
  const {campaignMediaCheckout}=require('../lib/campaignCart');
  for(const action of ['start','basketQuote','basketStart','claim','library','basketNext']){
    const data={action,source:'campaign',expectedBuyer:'first'};
    await assert.rejects(campaignMediaCheckout.run(data,{auth:{uid:'second'}}),{code:'permission-denied'});
    await assert.rejects(campaignMediaCheckout.run(data,{}),{code:'permission-denied'});
    await assert.rejects(campaignMediaCheckout.run({...data,expectedBuyer:null},{auth:{uid:'second'}}),{code:'permission-denied'});
  }
});

test('campaign library pages through overlapping ownership, empty pages and verified guest receipts',async t=>{
  const {campaignMediaCheckout}=require('../lib/campaignCart');
  const uid=randomUUID(),email=uid+'@example.invalid',emailKey=mediaKey(['checkout-email',email]);
  const user={uid,email,emailVerified:true};
  t.mock.method(admin.auth(),'getUser',async id=>{assert.equal(id,uid);return user;});
  const batch=db.batch(),ids=[],prefix=mediaKey([uid]).slice(0,60);
  for(let i=0;i<54;i++){
    const key=prefix+i.toString(16).padStart(4,'0');
    const paid=i>=25,owner=i<50?{uid,claimedBy:uid}:i===50?{claimedBy:randomUUID()}:{};
    batch.set(db.doc('campaignMediaOrders/'+key),{...owner,emailKey,state:paid?'paid':'expired',
      lines:i<50?[{mediaName:'file'}]:[],method:'credits'});
    if(paid&&i!==50)ids.push(key);
  }
  await batch.commit();
  const load=after=>campaignMediaCheckout.run({action:'library',after,expectedBuyer:uid},{auth:{uid}});
  await assert.rejects(load('../bad'),/Seite/);
  const first=await load();
  assert.deepEqual(first.orders,[]);assert.ok(first.after);
  const second=await load(first.after);
  assert.equal(second.orders.length,25);assert.ok(second.after);
  user.emailVerified=false;
  assert.deepEqual(await load(second.after),{orders:[],after:null});
  user.emailVerified=true;
  const last=await load(second.after);
  assert.equal(last.after,null);
  assert.deepEqual([...second.orders,...last.orders].map(o=>o.order),ids);
  assert.deepEqual(await load(second.after),last);
  assert.equal((await db.doc('campaignMediaOrders/'+ids.at(-1)).get()).get('claimedBy'),uid);
});

test('each published position is a separately billable and downloadable product even with repeated files',async t=>{
  const storageHost=process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  if(!storageHost)return t.skip('Storage emulator required.');
  assert.match(storageHost,/^127\.0\.0\.1:\d+$/);
  const {startCampaignCart,settleCampaignCart,claimCart}=require('../lib/campaignCart');
  const {campaignFile}=require('../lib/campaignDownloads');
  const {CRC32C}=require('@google-cloud/storage');
  const {readMediaOffer}=require('../lib/mediaPricing');
  const {sourceVersion}=require('../lib/campaignSeats');
  const {localMediaSeller,localMediaStripe}=require('./localMediaStripe.cjs');
  const owner=randomUUID(),buyer=randomUUID(),guest=randomUUID(),avatar=db.collection('avatars').doc();
  const campaign=db.collection('ownerCampaigns').doc(),bucket=admin.storage().bucket(),stripe=localMediaStripe(),seller=localMediaSeller();
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'demo-hauau-campaigns');
  const b=db.batch();
  b.set(avatar,{userId:owner,isPublic:true});
  b.set(db.doc('users/'+owner),{...seller,walletVersion:2,credits:0});
  b.set(db.doc('users/'+buyer),{walletVersion:2,credits:250});
  b.set(db.doc('ownerStorage/'+owner),{plan:'month',paidUntil:Date.now()+86400000});
  for(const name of ['a','b']){
    const file=bucket.file('avatars/'+avatar.id+'/images/'+name+'.jpg');
    await file.save('original '+name,{resumable:false,contentType:'image/jpeg'});
    b.set(avatar.collection('images').doc(name),{...localSaleRights(owner),originalFileName:name+'.jpg',url:'gs://'+bucket.name+'/'+file.name,price:.29,creditPriceEurCents:19});
  }
  await b.commit();
  const products=await Promise.all(['a','b'].map(async name=>{
    const ref={avatarId:avatar.id,mediaType:'image',documentId:name,mediaId:name};
    await declareFixtureMusicRights({...ref,sellerId:owner,expectedUrl:'gs://'+bucket.name+'/avatars/'+avatar.id+'/images/'+name+'.jpg'},{kind:'noMusic'});
    const o=await db.runTransaction(tx=>readMediaOffer(tx,ref));
    return {...ref,version:sourceVersion(o),ownerId:owner,name:name+'.jpg'};
  }));
  const lineup=[products[0],products[0],products[1],products[1]];
  await campaign.set({published:true,paid:false,start:Date.now()-1000,end:Date.now()+86400000,status:'published',
    owners:[owner],confirmed:[owner],items:lineup,page:{title:'Vier Plätze'}});
  const publicPage=await promotionAction.run({data:{action:'landing',id:campaign.id}});
  const entries=publicPage.items.map(i=>({...i,amount:i.cents,expectedCredits:i.creditPriceEurCents,
    sellerRevision:i.sellerDisclosure.revision,deliveryConsent:'digital-media-v1'}));
  assert.deepEqual(entries.map(i=>[i.position,i.version]),lineup.map((item,i)=>[i+1,item.version]));
  const start=(uid,method,items,requestId=randomUUID(),extra={})=>startCampaignCart(uid,
    {campaignId:campaign.id,requestId,items,method,...extra,expectedTotal:items.reduce((sum,item)=>sum+item.amount,0)},stripe.client);
  await assert.rejects(start(buyer,'credits',[entries[0],entries[0]]),/mehrfach/);
  await assert.rejects(start(buyer,'credits',[entries[0],{...entries[1],position:undefined}]),/Platzzuordnung/);
  await assert.rejects(start(buyer,'credits',[{...entries[0],position:3}]),/Platz/);
  await assert.rejects(start(buyer,'credits',[{...entries[0],version:entries[2].version}]),/geändert/);
  await assert.rejects(start(buyer,'credits',[{...entries[0],position:4.5}]),/Platzzuordnung/);
  const old=entries.map(({position,version,...rest})=>rest);
  await assert.rejects(start(buyer,'credits',[old[0],old[1]]),/mehrfach/);
  await campaign.update({items:[products[1],products[1],products[0],products[0]]});
  await assert.rejects(start(buyer,'credits',[entries[0]]),/Platz/);
  await campaign.update({items:lineup});
  const request=randomUUID(),credits=await start(buyer,'credits',[...entries].reverse(),request);
  assert.deepEqual(await start(buyer,'credits',entries,request),credits);
  await assert.rejects(start(buyer,'credits',entries.slice(0,3),request),/geändert/);
  assert.equal((await db.doc('users/'+buyer).get()).get('credits'),174);
  await assert.rejects(start(buyer,'credits',[entries[1]]),e=>e.details?.reason==='recent_purchase');
  async function checkGrants(uid,positions,order,fees){
    const buyerRef=db.doc('users/'+uid),receiptIds=new Set();
    for(const [index,position] of positions.entries()){
      const lineId=order+'_'+index,moment=await buyerRef.collection('moments').doc(lineId).get();
      const receipt=await buyerRef.collection('purchased_media').doc(moment.get('receiptId')).get();
      const tr=await buyerRef.collection('transactions').doc(lineId).get(),sale=await campaign.collection('sales').doc(lineId).get();
      assert.deepEqual([moment.get('position'),receipt.get('position'),tr.get('position'),sale.get('position')],Array(4).fill(position));
      assert.equal(receipt.get('momentId'),lineId);
      receiptIds.add(receipt.id);
      const sellerSale=await db.doc('users/'+owner+'/sales/'+lineId).get();
      assert.deepEqual([sellerSale.get('position'),sellerSale.get('platformFeeCents')],[position,fees[index]]);
    }
    assert.equal(receiptIds.size,positions.length);
  }
  await checkGrants(buyer,[1,2,3,4],credits.order,[2,2,2,2]);
  const cardId=randomUUID(),chosen=[entries[1],entries[0]];
  const card=await start(undefined,'stripe',chosen,cardId);
  assert.deepEqual(await start(undefined,'stripe',chosen.reverse(),cardId),card);
  const session={...stripe.pay([...stripe.sessions.keys()][0]),customer_details:{email:'slot-buyer@example.invalid'}};
  assert.equal(session.amount_total,58);
  t.mock.method(admin.auth(),'getUserByEmail',async()=>{throw Object.assign(Error('Guest'),{code:'auth/user-not-found'});});
  await settleCampaignCart(session,stripe.adapter,true);
  await settleCampaignCart(session,stripe.adapter,true);
  const claim=()=>claimCart(guest,card.order,'slot-buyer@example.invalid');
  const items=(await claim()).items;
  assert.deepEqual(items.map(i=>[i.index,i.position]),[[0,1],[1,2]]);
  assert.deepEqual((await claim()).items,items);
  await checkGrants(guest,[1,2],card.order,[4,3]);
  const member=randomUUID();
  await db.doc('users/'+member).set({walletVersion:2,credits:0});
  const memberCart=await start(member,'stripe',entries.slice(2));
  const memberSession=stripe.pay([...stripe.sessions.keys()].at(-1));
  await settleCampaignCart(memberSession,stripe.adapter,true);
  await settleCampaignCart(memberSession,stripe.adapter,true);
  await checkGrants(member,[3,4],memberCart.order,[4,3]);
  async function challenges(pending,positions,currency,unit){
    let lines;
    await assert.rejects(pending,error=>{
      lines=error.details?.lines;
      return error.details?.reason==='recent_purchase';
    });
    assert.deepEqual(lines.map(l=>l.position),positions);
    for(const l of lines){
      assert.equal(l.currency,currency);assert.equal(l.unit,unit);assert.ok(l.paidAt>0);
      assert.equal(l.version,entries[l.position-1].version);
    }
    return lines.map(l=>l.confirmation);
  }
  const retry=randomUUID(),again=entries.slice(0,2);
  const confirmations=await challenges(start(buyer,'credits',again,retry,{confirmRepeat:true}),[1,2],'credits',19);
  assert.notEqual(confirmations[0],confirmations[1]);
  await challenges(start(buyer,'credits',again,retry,{repeatConfirmations:confirmations.slice(0,1)}),[2],'credits',19);
  const another=randomUUID(),single=[entries[1]];
  const singleConsent=await challenges(start(buyer,'credits',single,another,{repeatConfirmations:[confirmations[1]]}),[2],'credits',19);
  const repeats=await start(buyer,'credits',single,another,{repeatConfirmations:singleConsent});
  assert.deepEqual(await start(buyer,'credits',single,another),repeats);
  await checkGrants(buyer,[2],repeats.order,[7]);
  const refreshed=await challenges(start(buyer,'credits',again,retry,{repeatConfirmations:confirmations}),[1,2],'credits',19);
  assert.notEqual(refreshed[0],confirmations[0]);
  assert.equal((await db.doc('users/'+buyer).get()).get('credits'),155);
  const {checkoutBasket}=require('../lib/mediaCheckoutBasket');
  const plan={source:'campaign',campaignId:campaign.id,action:'basketStart',items:again,requestId:randomUUID(),expectedTotals:{eur:58}};
  const basket=(uid,data)=>checkoutBasket(uid,data,stripe.client,'local',undefined,startCampaignCart);
  const proof=await challenges(basket(buyer,{...plan,confirmRepeat:true}),[1,2],'eur',29);
  await challenges(basket(buyer,{...plan,repeatConfirmations:[proof[1]]}),[1],'eur',29);
  const paidBefore=stripe.sessions.size;
  const open=await basket(buyer,{...plan,repeatConfirmations:proof});
  assert.equal(open.state,'open');
  assert.deepEqual(await basket(buyer,plan),open);
  const guestPlan={...plan,requestId:randomUUID(),resumeToken:mediaKey([randomUUID()])};
  const guestBasket=await basket(undefined,guestPlan);
  assert.deepEqual(await basket(undefined,guestPlan),guestBasket);
  const {campaignMediaCheckout}=require('../lib/campaignCart');
  t.mock.method(require('../lib/mediaCheckout'),'getMediaStripe',()=>stripe.adapter);
  const rawRequest={ip:'local',get:()=>undefined};
  assert.deepEqual(await campaignMediaCheckout.run({...plan,expectedBuyer:buyer},{auth:{uid:buyer,token:{}},rawRequest}),open);
  const anonymous={uid:randomUUID(),token:{firebase:{sign_in_provider:'anonymous'}}};
  assert.deepEqual(await campaignMediaCheckout.run({...guestPlan,expectedBuyer:null},{auth:anonymous,rawRequest}),guestBasket);
  assert.equal(stripe.sessions.size,paidBefore+2);
  for(const index of [0,1]){
    const args={order:card.order,index};
    const {attempt}=await campaignFile(guest,{...args,action:'begin'});
    const {bytes}=await campaignFile(guest,{...args,attempt,action:'chunk',offset:0});
    const content=Buffer.from(bytes,'base64'),crc=new CRC32C();crc.update(content);
    assert.equal(content.toString(),'original a');
    const finish={...args,action:'finish',attempt,crc32c:crc.toString()};
    await campaignFile(guest,finish);await campaignFile(guest,finish);
    assert.equal((await db.doc('users/'+guest+'/moments/'+card.order+'_'+index).get()).get('downloadCount'),1);
    if(index===0)assert.equal((await db.doc('users/'+guest+'/moments/'+card.order+'_1').get()).get('downloadCount'),0);
  }
});
