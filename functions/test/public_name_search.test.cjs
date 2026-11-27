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
  for (const id of ids.slice(1)) await avatars.doc(id).update({isPublic:false});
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
  const directoryTime = (await changes.get()).updateTime;
  await profile.update({'dynamics.basic.idleVideoUrl':'playback-fixture'});
  await changed(latest, await profile.get());
  assert.ok((await nameRef.get()).updateTime.isEqual(nameIndexTime));
  assert.ok(!(await changes.get()).updateTime.isEqual(directoryTime));
  await profile.update({isPublic:false});
  await changed(latest, await profile.get());
  await changed(old, latest); // old deliveries cannot bring the previous name back
  assert.deepEqual((await query('named')).items, []);
  assert.equal((await db.collection('publicAvatarNameSearch').doc(profile.id).get()).exists,false);
});

test('public reads and chat depend on the owner paid term; fans and private drafts need no subscription', async () => {
  const db=admin.firestore(), owner='publishing-owner', fan='free-fan';
  const avatar=db.doc('avatars/term-test'), term=db.doc('ownerStorage/'+owner);
  const read=async()=> (await getPublicAvatars.run({data:{id:avatar.id}})).items.length;
  const {beginChatTurn}=require('../lib/chatTurn');
  const chat=uid=>beginChatTurn(db.doc('avatarUserChats/'+uid+'_'+avatar.id),uid,avatar.id,
    'term-test-question-001','Hi');
  await avatar.set({userId:owner,isPublic:true});
  assert.equal(await read(),0);
  await assert.rejects(chat(fan),{status:403});
  const draft=await chat(owner);await draft.finish('Hi',[],0);
  await term.set({plan:'year',paidUntil:Date.now()+60000});
  assert.equal(await read(),1);
  const turn=await chat(fan);
  await term.update({paidUntil:Date.now()-1});
  assert.equal(await read(),0);
  await assert.rejects(turn.finish('Old result',[],0),{status:403});
  await term.update({paidUntil:Date.now()+60000,publicationEpoch:1234});
  assert.equal(await read(),0,'a new term cannot republish an avatar');
  await assert.rejects(chat(fan),{status:403});
  const sibling=db.doc('avatars/other-term-test');
  await sibling.set({userId:owner,isPublic:true,publicationEpoch:1234});
  const directory=()=>getPublicAvatars.run({data:{}});
  const sameOwner=(await directory()).items.filter(x=>[sibling.id,avatar.id].includes(x.id));
  // The first directory page may contain historical fixtures. Check per avatar as well.
  assert.ok(!sameOwner.some(x=>x.id===avatar.id));
  assert.equal((await getPublicAvatars.run({data:{id:sibling.id}})).items.length,1);
  await avatar.update({publicationEpoch:1234});
  assert.equal(await read(),1);
  await avatar.update({isPublic:false});
  assert.equal(await read(),0);
  await assert.rejects(chat(fan),{status:403});
});

test('explicit seller identity stays independent of Stripe legal form and is snapshotted at checkout',async () => {
  const {publicSeller,setSellerDisclosure,quotedSeller}=require('../lib/sellerDisclosure');
  const {invoiceBasis,invoiceXml}=require('../lib/invoiceBasis');
  const {digitalConsent}=require('../lib/marketWallet');
  const profile=admin.firestore().collection('users').doc();
  await profile.set({businessType:'individual',email:'private@example.invalid',address:{street:'Private Address'}});
  const save=(party,previousRevision=null)=>setSellerDisclosure.run({auth:{uid:profile.id},data:{party,publish:true,previousRevision}});
  const privateParty={kind:'private',name:'Privat',phone:'+49000',street:'Private Address',email:'private@example.invalid'};
  const previous=await save(privateParty);
  assert.equal((await profile.get()).get('sellerDisclosure.street'),undefined);
  const trader={kind:'trader',name:'Einzelunternehmen',street:'Business 1',city:'Bonn',country:'DE',postalCode:'53111',
    email:'shop@example.invalid',phone:'+4922812345',register:'Reg 123'};
  const published=await save(trader,previous.revision);
  await assert.rejects(save({...trader,name:'Obsolete'},previous.revision),{code:'aborted'});
  const user=(await profile.get()).data();
  assert.equal(user.businessType,'individual');
  const seller=quotedSeller(user,published.revision);
  assert.throws(()=>digitalConsent({deliveryConsent:'digital-private-v1'},seller));
  const deliveryConsent=digitalConsent({deliveryConsent:'digital-media-v1'},seller);
  await save({kind:'private',name:'Updated'},published.revision);
  const basis=invoiceBasis({amount:150,deliveryConsent},'demo',Date.now(),'buyer',{},(await profile.get()).data());
  assert.equal(basis.seller.street,'Business 1');
  assert.equal(basis.seller.email,trader.email);
  assert.equal(basis.seller.kind,'trader');
  assert.ok(invoiceXml(basis).includes('Reg 123'));
  assert.ok(!invoiceXml(basis).includes('Private Address'));
  assert.equal(publicSeller({...trader,email:''}),null);
});

test('audio product sales stop at expiration and stay closed after a new term until the owner republishes', async t => {
  const originalUrl=process.env.APP_URL;
  process.env.APP_URL='http://localhost';
  t.after(()=>{if(originalUrl==null) delete process.env.APP_URL; else process.env.APP_URL=originalUrl;});
  const db=admin.firestore(), seller=db.collection('users').doc(), buyer=db.collection('users').doc();
  const avatar=db.collection('avatars').doc(), song=avatar.collection('audios').doc('song');
  const term=db.doc('ownerStorage/'+seller.id), list=avatar.collection('playlists').doc('songs');
  const party=require('../lib/sellerDisclosure').publicSeller({kind:'private',name:'Singer', email:'never-publish@example.invalid'});
  const deadline=Date.now()+7200000, input={avatarId:avatar.id,mediaType:'audio',documentId:song.id,
    mediaId:song.id,price:3,currency:'eur',amount:300,sellerRevision:party.revision,deliveryConsent:'digital-private-v1'};
  await Promise.all([seller.set({sellerDisclosure:party,payoutsEnabled:true,stripeConnectAccountId:'acct_demo', displayName:'Demo',
    address:{street:'Ring',city:'Bonn',postalCode:'53111',country:'DE'}}),buyer.set({walletVersion:2,credits:500}),
    term.set({plan:'year',paidUntil:deadline,publicationEpoch:1}),avatar.set({userId:seller.id,isPublic:true,publicationEpoch:1}),
    song.set({id:song.id,url:'https://media.invalid/test-song',price:3,currency:'eur'}),
    list.set({weeklySchedules:[{weekday:new Date().getUTCDay()||7}]}),
    list.collection('timelineAssets').doc(song.id).set({type:'audio',mediaId:song.id,mediaDocumentId:song.id}),
    list.collection('timelineItems').doc(song.id).set({type:'audio',assetId:song.id,mediaId:song.id,mediaDocumentId:song.id,order:0})]);
  const {startMediaCheckout}=require('../lib/mediaCheckout');
  const {buyMediaWithCredits}=require('../lib/mediaPurchase');
  const local=require('./localMediaStripe.cjs').localMediaStripe();
  const card=()=>startMediaCheckout(buyer.id,input,local.client);
  const buy=(uid)=>buyMediaWithCredits(uid,input,local.client);
  const timeline=await require('../lib/mediaTimeline').getMediaTimelineOffers.run({avatarId:avatar.id},{auth:{uid:buyer.id}});
  assert.deepEqual(timeline[0].sellerDisclosure,{kind:'private',name:'Singer',revision:party.revision});
  await assert.rejects(startMediaCheckout(buyer.id,{...input,sellerRevision:'obsolete'},local.client),/Seller details changed/);
  const session=await card();
  assert.equal(local.sessions.get(session.sessionId).expires_at,Math.floor(deadline/1000));
  await term.update({paidUntil:Date.now()-100});
  await assert.rejects(card(),/private|published/);
  await assert.rejects(buy(buyer.id),/private|published/);
  await term.update({paidUntil:deadline,publicationEpoch:2});
  await assert.rejects(card(),/private|published/);
  await assert.rejects(buy(buyer.id),/private|published/);
  await avatar.update({publicationEpoch:2});
  await buy(buyer.id);
  const [receipt]=(await buyer.collection('transactions').get()).docs;
  assert.equal(receipt.get('invoiceBasis.seller.name'),'Singer');
  assert.equal(receipt.get('invoiceBasis.seller.street'),undefined);
  assert.equal(receipt.get('invoiceBasis.seller.email'),undefined);
  assert.equal(receipt.get('deliveryConsent.version'),'digital-private-v1');
  assert.equal((await buyer.get()).get('credits'),200);
  await term.update({paidUntil:Date.now()-100});
  assert.equal((await buy(buyer.id)).ok,true,'previously purchased song remains available');
  assert.equal((await buyer.get()).get('credits'),200);
});

test('Unicode grams cover one-, two- and multi-character names without splitting emoji', () => {
  const grams = publicNameGrams('𠮷子羊');
  assert.ok(grams.includes('𠮷'));
  assert.ok(grams.includes('𠮷子'));
  assert.ok(grams.includes('𠮷子羊'));
});
