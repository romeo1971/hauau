const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const {getPublicAvatars, notifyPublicAvatarChange, publicNameGrams} = require('../lib/publicAvatarDirectory');

assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^127\.0\.0\.1:\d+$/);
const project = 'demo-hauau-search-' + Date.now().toString(36);
admin.initializeApp({projectId:project,storageBucket:project+'.appspot.com'});
after(() => admin.app().delete());

test('name search uses real cursors, indexes legacy pages once and honors current public fields', async () => {
  const db = admin.firestore(), avatars = db.collection('avatars'), progress = db.doc('publicAvatarDirectory/nameSearchCoverage');
  const ids = Array.from({length:123}, (_, i) => 'legacy-' + String(i).padStart(3, '0'));
  const seed = db.batch();
  seed.set(db.doc('ownerStorage/owner'),{plan:'month',paidUntil:Date.now()+86400000});
  for (const id of ids) {
    seed.set(avatars.doc(id),{userId:'owner',isPublic:true, firstName:'Müller', firstNamePublic:true,
      lastName:'Hidden', lastNamePublic:false, nickname:'Name', nicknamePublic:true});
  }
  await seed.commit();
  const query = (search, after) => getPublicAvatars.run({data:{search, after}});
  const pages = [];
  const insertedId = 'a-new-profile';
  let cursor;
  do {
    const page = await query('  ÜLL  ',cursor);
    if (!cursor) {
      const added = avatars.doc(insertedId);
      const before = await added.get();
      await added.set({userId:'owner',isPublic:true,firstNamePublic:true,firstName:'Newly Visible'});
      await notifyPublicAvatarChange.run({params:{avatarId:insertedId},data:{before,after:await added.get()}});
      assert.equal((await query('ly vis')).items[0].id, insertedId);
      assert.equal((await progress.get()).get('complete'), false);
    }
    pages.push(...page.items.map(x => x.id));
    if (cursor && page.next) assert.ok(cursor < page.next);
    cursor = page.next;
  } while (cursor);
  assert.deepEqual(pages, ids);
  const covered = await progress.get();
  assert.equal(covered.get('complete'), true);
  assert.deepEqual(await query('Hidden'), {items:[], next:null});
  assert.ok((await progress.get()).updateTime.isEqual(covered.updateTime));
  const protect=db.batch();
  for (const id of ids.slice(1)) {
    protect.update(avatars.doc(id),{isPublic:false});
    protect.set(avatars.doc(id).collection('privateAccess').doc('password'),{hash:'protected-fixture'});
  }
  await protect.commit();
  const profile = avatars.doc(ids[0]);
  const old = await profile.get();
  await profile.update({firstName:'Renamed'});
  const latest = await profile.get();
  const changed = (before, after) => notifyPublicAvatarChange.run({
    params:{avatarId:profile.id}, data:{before,after},
  });
  // The index still knows the old name, but it cannot return a revoked name.
  assert.deepEqual((await query('üll')).items, []);
  await changed(old, latest);
  assert.equal((await query('NAMED')).items[0].id, profile.id);
  const nameRef = db.collection('publicAvatarNameSearch').doc(profile.id);
  const nameIndexTime = (await nameRef.get()).updateTime;
  const changes = db.doc('publicAvatarDirectory/changes');
  const firstMarker = await changes.get();
  const directoryTime = firstMarker.updateTime;
  await profile.update({'dynamics.basic.idleVideoUrl':'playback-fixture'});
  await changed(latest, await profile.get());
  assert.ok((await nameRef.get()).updateTime.isEqual(nameIndexTime));
  const secondMarker = await changes.get();
  assert.ok(!secondMarker.updateTime.isEqual(directoryTime));
  assert.equal(secondMarker.get('profileGroup'),44); // legacy-000, shared with the Dart consumer
  assert.ok(secondMarker.get('previousRevision').isEqual(firstMarker.get('revision')));
  assert.ok(secondMarker.get('profileRevision').isEqual(secondMarker.get('revision')));
  // An older event for a different group still has to notify its listeners.
  const other=avatars.doc(insertedId);
  const earlier=await other.get();
  await other.update({firstName:'Visible Other'});
  const later=await other.get();
  await profile.update({'dynamics.basic.idleVideoUrl':'updated-playback-fixture'});
  await changed(latest, await profile.get());
  const thirdMarker=await changes.get();
  await notifyPublicAvatarChange.run({params:{avatarId:other.id},data:{before:earlier,after:later}});
  const fourthMarker=await changes.get();
  assert.notEqual(fourthMarker.get('profileGroup'),44);
  assert.ok(fourthMarker.get('previousRevision').isEqual(thirdMarker.get('revision')));
  await profile.update({isPublic:false});
  await changed(latest, await profile.get());
  assert.equal((await changes.get()).get('profileGroup'),undefined);
  await changed(old, latest); // old deliveries cannot bring the previous name back
  const visible = (await query('named')).items;
  assert.deepEqual(visible,[{id:profile.id,isPublic:false,guestVisible:true,firstName:'Renamed Name',firstNamePublic:true}]);
  await profile.collection('privateAccess').doc('password').set({hash:'protected-fixture'});
  assert.deepEqual((await query('named')).items, []);
  assert.deepEqual((await query('Hidden')).items,[]);
});

test('Live stays public while embeds, private playback and visitor chat follow the owner subscription', async () => {
  const db=admin.firestore(), owner='publishing-owner', fan='free-fan';
  const avatar=db.doc('avatars/term-test'), term=db.doc('ownerStorage/'+owner);
  const read=async (options={},auth)=> (await getPublicAvatars.run({auth,data:{id:avatar.id,...options}})).items;
  const visitor={uid:fan,token:{firebase:{sign_in_provider:'password'}}};
  const {beginChatTurn}=require('../lib/chatTurn');
  const chat=uid=>beginChatTurn(db.doc('avatarUserChats/'+uid+'_'+avatar.id),uid,avatar.id,
    'term-test-question-001','Hi','circle','v1');
  await avatar.set({userId:owner,isPublic:true,training:{heroVideoUrl:'example.mp4'},publicationEpoch:7});
  await db.doc('ownerStorage/'+fan).set({plan:'year',paidUntil:Date.now()+60000});
  assert.deepEqual(await read({embed:true},visitor),[]);
  await assert.rejects(read({embed:true,playback:true},visitor),{code:'invalid-argument'});
  await assert.rejects(read({embed:true,favorite:true},visitor),{code:'invalid-argument'});
  assert.equal((await read())[0].privateChatForMs,0);
  assert.deepEqual(await read({playback:true},visitor),[]);
  assert.deepEqual(await read({feedVideo:true}),[{id:avatar.id,feedVideoUrl:'example.mp4'}]);
  const circle=avatar.collection('circles').doc('circle');
  await circle.set({ownerId:owner,active:true,title:'Circle',revision:'v1',posts:[{title:'Post',caption:''}]});
  await circle.collection('members').doc(fan).set({revision:'v1',answers:0,next:1});
  await assert.rejects(chat(fan),{code:'permission-denied'});
  await assert.rejects(chat(owner),{code:'permission-denied'});
  await term.set({plan:'year',paidUntil:Date.now()+60000});
  const [embedded]=await read({embed:true});
  assert.equal(embedded.id,avatar.id);
  assert.ok(embedded.privateChatForMs>0);
  assert.equal(embedded.feedVideoUrl,'example.mp4');
  assert.equal(embedded.playback,undefined);
  assert.ok((await read())[0].privateChatForMs>0);
  assert.ok((await read({playback:true},visitor))[0].playback);
  const guest={uid:'guest-fixture',token:{firebase:{sign_in_provider:'anonymous'}}};
  await assert.rejects(read({playback:true},guest), e=>e.code==='unauthenticated');
  const {avatarPreparedContent}=require('../lib/preparedContent');
  await assert.rejects(avatarPreparedContent.run({data:{avatarId:avatar.id,action:'list'},auth:guest}),e=>e.code==='unauthenticated');
  await assert.rejects(read({playback:true}),e=>e.code==='unauthenticated');
  const turn=await chat(fan);
  await term.update({paidUntil:Date.now()-1});
  assert.deepEqual(await read({embed:true},visitor),[]);
  assert.equal((await read())[0].privateChatForMs,0);
  assert.deepEqual(await read({playback:true},visitor),[]);
  await assert.rejects(turn.finish('Old result',[],0),{code:'permission-denied'});
  await turn.release();
  await term.update({paidUntil:Date.now()+60000,publicationEpoch:1234});
  assert.equal((await read({embed:true}))[0].id,avatar.id);
  assert.ok((await read())[0].privateChatForMs>0);
  const next=await beginChatTurn(db.doc('avatarUserChats/'+fan+'_'+avatar.id),fan,avatar.id,'renewed-question-0001','Hello','circle','v1');
  await next.finish('Hello',[],0);
  await avatar.update({isPublic:false});
  assert.deepEqual(await read({embed:true}),[]);
  assert.deepEqual(await read(),[{id:avatar.id,isPublic:false,guestVisible:true}]);
  assert.deepEqual(await read({feedVideo:true}),[]);
  await assert.rejects(chat(fan),{code:'permission-denied'});
});

test('Premium gallery links expire in discovery, private access and campaigns, including pending profile updates',async()=>{
  const {avatarAccess}=require('../lib/avatarAccess');
  const {profileStoragePatch}=require('../lib/profileStorageTier');
  const {avatarMedia}=require('../lib/campaignDiscovery');
  const {getMomentAvatarLabels}=require('../lib/momentAvatarLabels');
  const {mediaKey}=require('../lib/mediaPricing');
  const db=admin.firestore(),avatar=db.collection('avatars').doc(),owner='profile-storage-owner';
  const subscription=db.doc('ownerStorage/'+owner);
  const path=name=>avatar.path+'/'+name, url=name=>'gs://'+project+'.appspot.com/'+path(name);
  const cover=url('images/cover.jpg'),hidden=url('images/hidden.jpg'),basic=url('images/public.jpg'),hero=url('videos/clip.mp4');
  const premium={storageTier:'premium',storageTierOwner:owner};
  const photo=avatar.collection('images').doc('cover');
  const before=await avatar.get();
  await db.batch()
    .set(photo,{...premium,url:cover,storagePath:path('images/cover.jpg')})
    .set(avatar.collection('images').doc('basic'),{url:basic})
    .set(avatar.collection('videos').doc('clip'),{...premium,url:hero,storagePath:path('videos/clip.mp4')})
    .set(avatar,{userId:owner,isPublic:true,avatarImageUrl:cover,imageUrls:[cover,hidden,basic],
      imageTimeline:{explorerVisible:{[basic]:true}},training:{heroVideoUrl:hero}})
    .commit();
  const read=async(extra={})=>(await getPublicAvatars.run({data:{id:avatar.id,...extra}})).items;
  const checkpoint=async()=>(await getPublicAvatars.run({data:{checkpointIds:[avatar.id]}})).items[0];
  const label=async uid=>(await getMomentAvatarLabels.run({auth:{uid},data:{ids:[avatar.id]}}))[0].image;
  const changed=async(before,after)=>notifyPublicAvatarChange.run({params:{avatarId:avatar.id},data:{before,after}});
  const created=await avatar.get();
  assert.deepEqual((await read())[0].imageUrls,[basic]);
  assert.deepEqual(await read({feedVideo:true}),[]);
  await changed(before,created);
  const indexed=await avatar.get();
  assert.deepEqual(indexed.get('storagePremiumUrls'),[cover,hero]);
  assert.deepEqual((await checkpoint()).imageUrls,[basic]);
  assert.equal((await checkpoint()).feedVideoUrl,undefined);
  assert.equal(await label('visitor'),null);
  assert.equal(await label(owner),cover);
  assert.deepEqual((await avatarMedia({avatarId:avatar.id})).items.map(item=>item.documentId),['basic']);
  await subscription.set({plan:'year',paidUntil:Date.now()+86400000});
  assert.deepEqual((await read())[0].imageUrls,[cover,basic]);
  assert.equal((await checkpoint()).feedVideoUrl,hero);
  assert.equal(await label('visitor'),cover);
  await subscription.update({paidUntil:Date.now()-1});
  assert.deepEqual((await read())[0].imageUrls,[basic]);
  await avatar.update({isPublic:false});
  const access=(action,auth,fields={})=>avatarAccess.run({auth,data:{avatarId:avatar.id,action,...fields}});
  const guest=await access('open');
  assert.deepEqual(guest.media.map(row=>row.type),['image']);
  assert.equal(guest.media[0].key,mediaKey([path('images/public.jpg')]));
  await assert.rejects(access('media',undefined,{accessVersion:guest.version,key:mediaKey([path('images/cover.jpg')])}),
    {code:'permission-denied'});
  const own=await access('open',{uid:owner,token:{firebase:{sign_in_provider:'password'}}});
  assert.deepEqual(own.media.map(row=>row.type),['image','image','video']);
  await db.runTransaction(async tx=>{
    const root=await tx.get(avatar);
    tx.update(avatar,profileStoragePatch(root,[{url:cover,storageTier:'basic'}]));
    tx.update(photo,{storageTier:'basic'});
  });
  assert.equal((await access('open')).media.length,2);
  await avatar.update({avatarImageUrl:basic,imageUrls:[basic],'training.heroVideoUrl':admin.firestore.FieldValue.delete()});
  await changed(before,created); // A delayed event reconciles the current document.
  assert.deepEqual((await avatar.get()).get('storagePremiumUrls'),[]);
});

test('seller contact uses the verified account email and is snapshotted at checkout',async t => {
  const {publicSeller,setSellerDisclosure,quotedSeller}=require('../lib/sellerDisclosure');
  const {invoiceBasis,invoiceXml}=require('../lib/invoiceBasis');
  const {digitalConsent}=require('../lib/marketWallet');
  const profile=admin.firestore().collection('users').doc();
  const account={uid:profile.id,email:'shop@example.invalid',emailVerified:true,disabled:false};
  t.mock.method(admin.auth(),'getUser',async uid=>{
    assert.equal(uid,profile.id);
    return account;
  });
  await profile.set({businessType:'individual',email:'private@example.invalid',address:{street:'Private Address'}});
  const declaration={accepted:true,version:'seller-professional-v1',locale:'de',
    text:require('../../assets/lang/de.json')['seller.professionalDeclaration']};
  const save=(party,previousRevision=null,confirm=false)=>setSellerDisclosure.run({auth:{uid:profile.id},
    data:{party,publish:true,previousRevision,...(confirm&&{declaration,fees:{accepted:true,
      version:'seller-fees-v5',locale:'de',text:['seller.feeConsent','seller.gemaRate','seller.feeExample'].map(key=>require('../../assets/lang/de.json')[key]).join('\n')}})}});
  const privateParty={kind:'private',name:'Privat',phone:'+49000',street:'Private Address',email:'private@example.invalid'};
  await assert.rejects(save(privateParty,null,true),{code:'invalid-argument'});
  assert.equal(publicSeller(privateParty).street,undefined);
  const trader={kind:'trader',name:'Einzelunternehmen',street:'Business 1',city:'Bonn',country:'DE',postalCode:'53111',
    email:'shop@example.invalid',phone:'+4922812345',register:'Reg 123'};
  await assert.rejects(save(trader),{code:'failed-precondition'});
  const published=await save(trader,null,true);
  await assert.rejects(save({...trader,email:'other@example.invalid'},published.revision),
    error=>error.details?.reason==='email_changed');
  await assert.rejects(save({...trader,city:'Berlin'},null),{code:'aborted'});
  const user=(await profile.get()).data();
  assert.equal(user.businessType,'individual');
  const seller=quotedSeller(user,published.revision);
  assert.throws(()=>digitalConsent({deliveryConsent:'digital-private-v1'},seller));
  const deliveryConsent=digitalConsent({deliveryConsent:'digital-media-v1'},seller);
  await assert.rejects(save({...trader,name:'Updated'},published.revision,true),{code:'failed-precondition'});
  await assert.rejects(save({...trader,register:'Updated'},published.revision,true),{code:'failed-precondition'});
  account.email='updated@example.invalid';
  account.emailVerified=false;
  await assert.rejects(save({...trader,email:account.email},published.revision),
    error=>error.details?.reason==='unverified_email');
  account.emailVerified=true;
  await assert.rejects(save(trader,published.revision),error=>error.details?.reason==='email_changed');
  await save({...trader,email:account.email,street:'New Business 5'},published.revision);
  assert.equal((await profile.get()).get('sellerDisclosure.email'),account.email);
  assert.equal((await profile.collection('sellerDeclarations').get()).size,1);
  assert.equal((await profile.get()).get('sellerDeclaration.receipt'),user.sellerDeclaration.receipt);
  const basis=invoiceBasis({amount:150,deliveryConsent},'demo',Date.now(),'buyer',{},(await profile.get()).data());
  assert.equal(basis.seller.street,'Business 1');
  assert.equal(basis.seller.email,trader.email);
  assert.equal(basis.seller.kind,'trader');
  assert.ok(invoiceXml(basis).includes('Reg 123'));
  assert.ok(!invoiceXml(basis).includes('Private Address'));
  assert.equal(publicSeller({...trader,email:''}),null);
  await profile.set({businessType:'individual'});
  await assert.rejects(save({...trader,email:account.email,name:'Other Seller'},null,true),{code:'failed-precondition'});
  await save({...trader,email:account.email});
  assert.equal((await profile.get()).get('sellerDeclaration.receipt'),user.sellerDeclaration.receipt);
  assert.equal((await profile.collection('sellerDeclarations').get()).size,1);
});

test('audio product sales and public offers on a live avatar are independent of owner premium', async t => {
  const originalUrl=process.env.APP_URL;
  process.env.APP_URL='http://localhost';
  t.after(()=>{if(originalUrl==null) delete process.env.APP_URL; else process.env.APP_URL=originalUrl;});
  const db=admin.firestore(), seller=db.collection('users').doc(), buyer=db.collection('users').doc();
  const avatar=db.collection('avatars').doc(), song=avatar.collection('audios').doc('song');
  const term=db.doc('ownerStorage/'+seller.id), list=avatar.collection('playlists').doc('songs');
  const {localMediaSeller,localSaleRights}=require('./localMediaStripe.cjs');
  const sellerProfile=localMediaSeller(),party=sellerProfile.sellerDisclosure;
  assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST || '',/^127\.0\.0\.1:\d+$/);
  const original=admin.storage().bucket().file('avatars/'+avatar.id+'/audios/song.mp3');
  await original.save('local test audio',{resumable:false,contentType:'audio/mpeg'});
  const audioUrl='gs://'+original.bucket.name+'/'+original.name;
  const deadline=Date.now()+7200000, input={avatarId:avatar.id,mediaType:'audio',documentId:song.id,
    mediaId:song.id,price:3,currency:'eur',amount:300,sellerRevision:party.revision,deliveryConsent:'digital-media-v1'};
  await Promise.all([seller.set(sellerProfile),buyer.set({walletVersion:2,credits:500}),
    avatar.set({userId:seller.id,isPublic:true,publicationEpoch:1}),
    song.set({id:song.id,url:audioUrl,originalFileName:'Song.mp3',price:3,currency:'eur',...localSaleRights(seller.id)}),
    list.set({weeklySchedules:[{weekday:new Date().getUTCDay()||7}]}),
    list.collection('timelineAssets').doc(song.id).set({type:'audio',mediaId:song.id,mediaDocumentId:song.id}),
    list.collection('timelineItems').doc(song.id).set({type:'audio',assetId:song.id,mediaId:song.id,mediaDocumentId:song.id,order:0})]);
  await require('./music_rights_fixture.cjs').declareFixtureMusicRights({sellerId:seller.id,avatarId:avatar.id,documentId:song.id,mediaType:'audio',expectedUrl:audioUrl},{kind:'direct',territories:['WORLD']});
  const {startMediaCheckout,createMediaCheckoutSession,copyMediaToMoments}=require('../lib/mediaCheckout');
  const {buyMediaWithCredits,purchaseMediaWithCredits}=require('../lib/mediaPurchase');
  const local=require('./localMediaStripe.cjs').localMediaStripe();
  const card=()=>startMediaCheckout(buyer.id,input,local.client);
  const buy=(uid)=>buyMediaWithCredits(uid,input,local.client);
  const offers=(context={})=>require('../lib/mediaTimeline').getMediaTimelineOffers.run({avatarId:avatar.id},context);
  const timeline=await offers();
  assert.deepEqual(timeline[0].sellerDisclosure,party);
  assert.equal(timeline[0].media.url,'');
  const signedIn={auth:{uid:buyer.id}};
  assert.deepEqual(await offers(signedIn),timeline);
  for (const context of [{},{auth:{uid:buyer.id,token:{firebase:{sign_in_provider:'anonymous'}}}}]) {
    await assert.rejects(createMediaCheckoutSession.run(input,context), e=>e.code==='unauthenticated');
    await assert.rejects(purchaseMediaWithCredits.run(input,context), e=>e.code==='unauthenticated');
    await assert.rejects(copyMediaToMoments.run(input,context), e=>e.code==='unauthenticated');
  }
  await list.update({targeting:{gender:'female'}});
  assert.deepEqual(await offers(),[]);
  await buyer.update({gender:'female'});
  assert.equal((await offers(signedIn)).length,1);
  await list.update({targeting:{}});
  await assert.rejects(startMediaCheckout(buyer.id,{...input,sellerRevision:'obsolete'},local.client),/Seller details changed/);
  const earliestExpiry=Math.floor(Date.now()/1000)+86400;
  const session=await card();
  const expires=local.sessions.get(session.sessionId).expires_at;
  assert.ok(expires>=earliestExpiry && expires<=Math.floor(Date.now()/1000)+86400);
  await term.set({plan:'year',paidUntil:Date.now()-100,publicationEpoch:1});
  assert.equal((await card()).sessionId,session.sessionId);
  await term.update({paidUntil:deadline,publicationEpoch:2});
  assert.equal((await card()).sessionId,session.sessionId);
  await avatar.update({isPublic:false});
  const openOffers=await offers(signedIn);
  assert.equal(openOffers.length,1);
  assert.equal(openOffers[0].media.url,'');
  assert.deepEqual(await offers(),openOffers);
  await avatar.collection('privateAccess').doc('password').set({hash:'protected-fixture'});
  await assert.rejects(offers(),e=>e.code==='permission-denied');
  await assert.rejects(card(),{code:'permission-denied'});
  await assert.rejects(buy(buyer.id),{code:'permission-denied'});
  await avatar.update({isPublic:true});
  await term.update({paidUntil:Date.now()-100});
  await buy(buyer.id);
  const [receipt]=(await buyer.collection('transactions').get()).docs;
  assert.equal(receipt.get('invoiceBasis.seller.name'),party.name);
  assert.equal(receipt.get('invoiceBasis.seller.street'),party.street);
  assert.equal(receipt.get('invoiceBasis.seller.email'),party.email);
  assert.equal(receipt.get('deliveryConsent.version'),'digital-media-v1');
  assert.equal((await buyer.get()).get('credits'),200);
  await avatar.update({isPublic:false});
  assert.equal((await buy(buyer.id)).ok,true,'previously purchased song remains available');
  assert.equal((await buyer.get()).get('credits'),200);
});

test('Unicode grams cover one-, two- and multi-character names without splitting emoji', () => {
  const grams = publicNameGrams('𠮷子羊');
  assert.ok(grams.includes('𠮷'));
  assert.ok(grams.includes('𠮷子'));
  assert.ok(grams.includes('𠮷子羊'));
});
