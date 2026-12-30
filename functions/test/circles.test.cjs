const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const admin = require('firebase-admin');
const {circleAction} = require('../lib/circles');
const {ghostAvatarShare} = require('../lib/ghostAvatarShare');
const {beginChatTurn} = require('../lib/chatTurn');
const {syncGhostWallet,prepareGhostEntry}=require('../lib/ghostWallet');
const {getPublicAvatars} = require('../lib/publicAvatarDirectory');
const {buyMediaWithCredits} = require('../lib/mediaPurchase');
const {localSaleRights,localMediaStripe} = require('./localMediaStripe.cjs');
const {silentWav,declareFixtureMusicRights} = require('./music_rights_fixture.cjs');

test('published Circle, two ordered posts, five answers, one free redemption and withdrawal', {
  skip: !process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_STORAGE_EMULATOR_HOST,
}, async t => {
  for (const host of [process.env.FIRESTORE_EMULATOR_HOST,process.env.FIREBASE_STORAGE_EMULATOR_HOST])
    assert.match(host,/^127\.0\.0\.1:\d+$/);
  const projectId='demo-hauau-circles';
  admin.initializeApp({projectId,storageBucket:projectId+'.appspot.com'});
  t.after(()=>admin.app().delete());
  const db=admin.firestore(),bucket=admin.storage().bucket();
  const owner=randomUUID(),uid=randomUUID(),aid=randomUUID(),cid=randomUUID();
  const historic=db.doc('ghostWallets/'+randomUUID());
  await Promise.all([historic.set({balance:13}),
    historic.collection('entries').doc('old-a').set({avatarId:'A',points:9}),
    historic.collection('entries').doc('old-b').set({avatarId:'B',points:4})]);
  await Promise.all([syncGhostWallet(historic.id),syncGhostWallet(historic.id)]);
  assert.equal((await historic.collection('avatars').doc('A').get()).get('balance'),9);
  assert.equal((await historic.collection('avatars').doc('B').get()).get('balance'),4);
  const debit=(avatarId,n)=>db.runTransaction(async tx=>(await prepareGhostEntry(tx,historic.id,'spend',-n,'redeem',{avatarId}))());
  await assert.rejects(debit('B',5));await debit('A',9);
  assert.equal((await historic.collection('avatars').doc('A').get()).exists,false);
  assert.equal((await historic.collection('avatars').doc('B').get()).get('balance'),4);
  const mixed=db.doc('ghostWallets/'+randomUUID());
  await Promise.all([mixed.set({balance:6}),mixed.collection('entries').doc('old-a').set({avatarId:'A',points:9}),
    mixed.collection('entries').doc('old-b').set({avatarId:'B',points:-3})]);
  assert.equal(await syncGhostWallet(mixed.id),'review');
  assert.equal((await mixed.get()).get('balance'),6);
  assert.equal((await mixed.collection('avatars').get()).empty,true);
  const avatar=db.doc('avatars/'+aid), buyer=db.doc('users/'+uid), seller=db.doc('users/'+owner);
  const journal=db.doc('ghostWallets/'+uid),wallet=journal.collection('avatars').doc(aid),chat=db.doc('avatarUserChats/'+uid+'_'+aid);
  const invoke=(actor,action,extra={})=>circleAction.run({auth:actor ? {uid:actor,token:{firebase:{sign_in_provider:'password'}}}:undefined,
    data:{avatarId:aid,circleId:cid,action,...extra}});
  const visibleIcon=async ()=>(await getPublicAvatars.run({data:{id:aid}})).items[0]?.hasCircles===true;
  const posts=[];
  await Promise.all([avatar.set({userId:owner,isPublic:true}), db.doc('ownerStorage/'+owner).set({plan:'month',paidUntil:Date.now()+86400000}),
    buyer.set({credits:399,walletVersion:2}),seller.set({credits:55,walletVersion:2})]);
  await t.test('first real visit earns five scoped credits for the sender, including guest browsers', async () => {
    const browser = () => require('node:crypto').randomBytes(24).toString('base64url');
    const sender = randomUUID(), anotherSender = randomUUID(), recipient = randomUUID();
    const ownBrowser = browser(), guest = browser(), otherAvatar = randomUUID();
    const share = (viewer, action, device, avatarId, token) => ghostAvatarShare.run({
      auth: viewer ? {uid: viewer, token: {firebase: {sign_in_provider: 'password'}}} : undefined,
      data: {viewer, action, browser: device, avatarId, token},
    });
    const {token} = await share(sender, 'link', ownBrowser, aid);
    assert.equal((await share(sender, 'link', ownBrowser, aid)).token, token);
    assert.equal((await share(null, 'open', ownBrowser, aid, token)).credited, false);
    assert.equal((await share(sender, 'open', browser(), aid, token)).credited, false);
    const journal = db.doc('ghostWallets/' + sender);
    const balance = async id => (await journal.collection('avatars').doc(id).get()).get('balance');
    assert.equal(await balance(aid), undefined);
    const opens = await Promise.all([share(null, 'open', guest, aid, token), share(null, 'open', guest, aid, token)]);
    assert.equal(opens.filter(r => r.credited).length, 1);
    assert.equal((await share(recipient, 'open', guest, aid, token)).credited, false);
    assert.equal((await share(recipient, 'open', browser(), aid, token)).credited, false);
    const second = await share(anotherSender, 'link', browser(), aid);
    assert.equal((await share(null, 'open', guest, aid, second.token)).credited, false);
    for (let i = 0; i < 4; i++) assert.equal((await share(null, 'open', browser(), aid, token)).credited, true);
    assert.equal(await balance(aid), 25);
    await db.doc('avatars/' + otherAvatar).set({userId: owner, isPublic: true});
    await assert.rejects(share(null, 'open', guest, otherAvatar, token), {code: 'not-found'});
    const forB = await share(sender, 'link', ownBrowser, otherAvatar);
    assert.equal((await share(null, 'open', guest, otherAvatar, forB.token)).credited, true);
    assert.equal(await balance(otherAvatar), 5);
    assert.equal(await balance(aid), 25);
    for (const entry of (await journal.collection('entries').get()).docs) {
      assert.deepEqual(['reason','points','grossCents','platformFeeCents','sellerNetCents'].map(k=>entry.get(k)), ['share',5,0,0,0]);
    }
    await db.doc('avatars/' + otherAvatar).update({isPublic: false});
    // Unlisted shares remain readable without a password, even for a guest.
    assert.equal((await share(null, 'open', guest, otherAvatar, forB.token)).credited, false);
    await db.doc('avatars/' + otherAvatar + '/privateAccess/password').set({hash:'fixture',version:'protected'});
    await assert.rejects(share(null, 'open', browser(), otherAvatar, forB.token), {code:'permission-denied'});
    assert.equal(await balance(otherAvatar), 5);
    await assert.rejects(share(null, 'link', guest, aid), {code: 'unauthenticated'});
  });
  for(const [i,reward] of [6,9].entries()){
    const type=i===0?'video':'audio', name=i===0?'clip.mp4':'track.wav';
    const bytes=i===0?require('node:child_process').execFileSync(require('ffmpeg-static'),
      ['-loglevel','error','-f','lavfi','-i','color=c=blue:size=32x24:duration=1.8','-c:v','libx264','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1']):silentWav(1800);
    const file=bucket.file('avatars/'+aid+'/'+type+'s/'+name);
    await file.save(bytes,{metadata:{contentType:type==='video'?'video/mp4':'audio/wav',metadata:{firebaseStorageDownloadTokens:randomUUID()}}});
    const ref=avatar.collection(type+'s').doc(String(i));
    const url='gs://'+bucket.name+'/'+file.name;
    await ref.set({...localSaleRights(owner),id:ref.id,url,originalFileName:name,price:3});
    await declareFixtureMusicRights({sellerId:owner,avatarId:aid,documentId:ref.id,mediaType:type,expectedUrl:url},{kind:'direct',territories:['WORLD']});
    posts.push({type,documentId:ref.id,title:'Post '+i,caption:'Circle context',points:reward,redeemPoints:12});
  }
  const rightsTerms='circle-post-rights-v1';
  const input={posts,title:'My circle',edit:0,rightsTerms};
  await assert.rejects(invoke(uid,'publish',input));
  await assert.rejects(invoke(owner,'draft',input),{code:'invalid-argument'});
  await assert.rejects(invoke(owner,'publish',input),{code:'invalid-argument'});
  // An audio post from an older saved draft remains editable and playable.
  await avatar.collection('circleDrafts').doc(cid).set({edit:0,posts});
  await invoke(owner,'draft',input);
  assert.equal(await visibleIcon(),false);
  await assert.rejects(invoke(null,'list'),{code:'unauthenticated'});
  await assert.rejects(invoke(owner,'publish',{...input,edit:1,rightsTerms:null}),{code:'invalid-argument'});
  await invoke(owner,'publish',{...input,edit:1});
  const accepted=(await avatar.collection('circleDrafts').doc(cid).collection('publicationRights').doc('2').get()).data();
  assert.equal(accepted.terms,rightsTerms);
  assert.equal(accepted.uid,owner);
  assert.equal(accepted.revision,(await avatar.collection('circles').doc(cid).get()).get('revision'));
  assert.equal((await avatar.get()).get('publishedCircleCount'),1);
  await assert.rejects(circleAction.run({auth:{uid:'guest',token:{firebase:{sign_in_provider:'anonymous'}}},
    data:{avatarId:aid,action:'list'}}),{code:'unauthenticated'});
  const [published]=(await invoke(uid,'list')).items;
  const revision=published.revision;
  assert.equal(await visibleIcon(),true);
  const request={paymentMethod:'ghost',avatarId:aid,mediaType:'audio',documentId:'1',mediaId:'1',circleId:cid,revision,expectedGhostPoints:12};
  const acquire=()=>buyMediaWithCredits(uid,request,localMediaStripe().client);
  const action=(name,extra)=>invoke(uid,name,{revision,...extra});
  assert.equal(published.seen,0);
  assert.deepEqual(published.posts.map(p=>p.index),[0]);
  await assert.rejects(action('open',{postIndex:1}),{code:'permission-denied'});
  await t.test('Premium expiry blocks new views, cached replays and publication but keeps the draft',async()=>{
    const clip=avatar.collection('videos').doc('0'),subscription=db.doc('ownerStorage/'+owner);
    await clip.update({storageTier:'premium',storageTierOwner:owner});
    await subscription.update({paidUntil:Date.now()-1});
    assert.deepEqual((await action('fanDetail')).posts,[]);
    assert.equal((await action('detail')).posts[0].cover,null);
    await assert.rejects(action('open',{knownVersion:published.posts[0].version,use:'reserved'}),{code:'failed-precondition'});
    await assert.rejects(invoke(owner,'publish',{...input,edit:2}),{code:'failed-precondition'});
    assert.equal((await invoke(owner,'manageList')).items[0].edit,2);
    await subscription.update({paidUntil:Date.now()+86400000});
  });
  // Before openedIndex existed, the member document itself recorded the first
  // opening. A later post can be distinguished from an unopened next step by
  // its playback checkpoint.
  const legacy=randomUUID(),legacyMember=avatar.collection('circles').doc(cid).collection('members').doc(legacy);
  const previous=(name, extra={})=>invoke(legacy,name,{revision,...extra});
  await legacyMember.set({revision,next:0,position:0,play:''});
  assert.equal((await previous('detail')).seen,1);
  await legacyMember.update({next:1});
  assert.equal((await previous('detail')).seen,1);
  await legacyMember.update({position:350});
  const history=await previous('detail');
  assert.deepEqual(history.posts.slice(0,history.seen).map(p=>p.index),[0,1]);
  assert.equal((await previous('open',{postIndex:1})).position,350);
  assert.equal((await previous('open',{postIndex:0})).replay,true);
  await assert.rejects(previous('claim',{index:0}));
  assert.equal((await db.doc('ghostWallets/'+legacy).collection('entries').get()).size,0);
  const ask=(key)=>beginChatTurn(chat,uid,aid,key,'Circle?',cid,revision);
  await assert.rejects(ask(randomUUID()));
  for(let index=0;index<posts.length;index++){
    const post=await action('open');
    assert.equal(post.index,index);
    assert.equal(post.type,posts[index].type);
    assert.ok(post.duration >= 1700 && post.duration <= 2050);
    assert.equal((await fetch(post.url)).status,200);
    assert.equal(post.owned,false);
    if(index===0) {
      await assert.rejects(acquire(),{code:'permission-denied'});
      await assert.rejects(buyMediaWithCredits(uid,{...request,mediaType:'video',documentId:'0',mediaId:'0'},localMediaStripe().client),{code:'failed-precondition'});
      assert.equal((await buyer.collection('purchased_media').get()).size,0);
    }
    const {play}=await action('start',{index});
    assert.equal((await action('detail')).seen,index+1);
    await assert.rejects(action('progress',{index,play,position:post.duration}));
    await assert.rejects(action('claim',{index}));
    await new Promise(resolve=>setTimeout(resolve,post.duration+30));
    assert.equal((await action('progress',{index,play,position:post.duration})).position,post.duration);
    assert.equal((await action('open')).position,post.duration);
    assert.equal((await action('open',{postIndex:index})).position,post.duration);
    await Promise.allSettled([action('claim',{index}),action('claim',{index})]);
    assert.equal((await wallet.get()).get('balance'),index===0?6:15);
    const replay=await action('open',{postIndex:index});
    assert.equal(replay.index,index);assert.equal(replay.replay,true);assert.equal(replay.points,0);
    await assert.rejects(action('claim',{index}));
    assert.equal((await wallet.get()).get('balance'),index===0?6:15);
    if(index===0) await assert.rejects(ask(randomUUID()));
  }
  const completed=await action('open');
  assert.equal(completed.chatReady,true);
  assert.ok(completed.privateChatForMs>0);
  await db.doc('ownerStorage/'+owner).update({paidUntil:Date.now()-1});
  const expired=await action('open',{knownVersion:completed.version});
  assert.equal(expired.chatReady,false);
  assert.equal(expired.privateChatForMs,0);
  await assert.rejects(ask(randomUUID()),{code:'permission-denied'});
  await db.doc('ownerStorage/'+owner).update({paidUntil:Date.now()+86400000});
  assert.equal((await action('open',{knownVersion:completed.version})).chatReady,true);
  for(let n=0;n<5;n++){
    const key=randomUUID(),turn=await ask(key);
    assert.match(turn.context,/Circle context/);
    await assert.rejects(ask(randomUUID()));
    await turn.finish('Answer',[],1,false);
    assert.equal((await ask(key)).replay.answer,'Answer');
  }
  await assert.rejects(ask(randomUUID()));
  assert.equal((await wallet.get()).get('balance'),40);
  const racing=await Promise.allSettled([acquire(),acquire()]);
  assert.ok(racing.some(r=>r.status==='fulfilled'));
  await acquire();
  assert.equal((await action('open')).owned,true);
  assert.equal((await wallet.get()).get('balance'),28);
  assert.equal((await buyer.get()).get('credits'),399);
  assert.equal((await seller.get()).get('credits'),55);
  for(const coll of ['sales','transactions']) assert.equal((await seller.collection(coll).get()).size,0);
  const [entry]=(await seller.collection('ghostRedemptions').get()).docs;
  assert.deepEqual(['grossCents','platformFeeCents','sellerNetCents','ghostPoints'].map(k=>entry.get(k)),[0,0,0,12]);
  assert.equal((await journal.collection('entries').get()).size,4);
  const [receipt]=(await buyer.collection('purchased_media').get()).docs;
  const [transaction]=(await buyer.collection('transactions').get()).docs;
  for(const row of [receipt,transaction]){
    assert.deepEqual(['currency','price','credits','grossCents','sellerNetCents','platformFeeCents','ghostPoints'].map(k=>row.get(k)),
      ['eur',0,0,0,0,0,12]);
  }
  assert.equal(transaction.get('invoiceBasis.totalCents'),0);
  assert.equal(transaction.get('invoiceBasis.vatCents'),0);
  assert.equal(receipt.get('delivery.price'),0);
  assert.equal(receipt.get('delivery.cents'),0);
  const [moment]=(await buyer.collection('moments').get()).docs;
  assert.equal(moment.get('price'),0); assert.equal(moment.get('paymentMethod'),'ghost');
  assert.equal(moment.get('copyPending'),false);
  await invoke(owner,'publish',{...input,title:'Updated Circle',edit:2});
  const updated=(await invoke(uid,'list')).items[0];
  const reopened=await invoke(uid,'open',{revision:updated.revision});
  assert.equal(reopened.next,0); assert.equal(reopened.points,0); assert.equal(reopened.chatReady,false);
  assert.equal((await wallet.get()).get('balance'),28);
  await assert.rejects(ask(randomUUID()));
  await invoke(owner,'withdraw',{edit:3});
  assert.equal(await visibleIcon(),false);
  assert.deepEqual((await invoke(uid,'list')).items,[]);
  assert.equal((await avatar.get()).get('publishedCircleCount'),0);
  await assert.rejects(action('open'));await assert.rejects(ask(randomUUID()));
  const staticPosts=[];
  for(const type of ['image','document']){
    const folder=type==='image'?'images':'documents',doc=avatar.collection(folder).doc(type);
    const file=bucket.file('avatars/'+aid+'/'+folder+'/circle.'+(type==='image'?'png':'txt'));
    const bytes=type==='image'?await require('sharp')({create:{width:4,height:4,channels:3,background:'red'}}).png().toBuffer():Buffer.from('Circle document');
    await file.save(bytes,{metadata:{contentType:type==='image'?'image/png':'text/plain',metadata:{firebaseStorageDownloadTokens:randomUUID()}}});
    const url='gs://'+bucket.name+'/'+file.name;
    await doc.set({...localSaleRights(owner),id:type,url,originalFileName:file.name.split('/').pop(),price:1});
    await declareFixtureMusicRights({sellerId:owner,avatarId:aid,mediaType:type,documentId:type,expectedUrl:url},{kind:'noMusic'});
    staticPosts.push({type,documentId:type,title:type,caption:'',points:5,redeemPoints:0});
  }
  await invoke(owner,'publish',{title:'Read and view',posts:staticPosts,edit:4,rightsTerms});
  const nextRevision=(await invoke(uid,'list')).items[0].revision;
  const read=(action,input={})=>invoke(uid,action,{revision:nextRevision,...input});
  for(let index=0;index<2;index++){
    const post=await read('open');
    assert.equal(post.index,index);assert.equal(post.readyAt,null);assert.equal(post.chatReady,false);
    assert.equal((await fetch(post.url)).status,200);
    await assert.rejects(read('claim',{index}));
    await assert.rejects(read('start',{index}));
    const start=await read('presented',{index,version:post.version});
    assert.equal(start.readyAt-(await read('open')).readyAt,0);
    await assert.rejects(read('claim',{index}));
    await new Promise(resolve=>setTimeout(resolve,10020));
    await Promise.allSettled([read('claim',{index}),read('claim',{index})]);
    assert.equal((await read('open')).next,index+1);
  }
  assert.equal((await read('open')).chatReady,true);
});

