const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const {Pinecone} = require('@pinecone-database/pinecone');
const {deleteOwnedAvatar} = require('../lib/avatarDeletion');
const {authorizeAvatar} = require('../lib/avatarHttpAccess');
for (const key of ['FIRESTORE_EMULATOR_HOST','FIREBASE_STORAGE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST']) {
  assert.match(process.env[key] || '', /^127\.0\.0\.1:\d+$/);
}
const project = 'demo-hauau-media-delete', bucketName = project + '.appspot.com';
admin.initializeApp({projectId:project, storageBucket:bucketName});
const db = admin.firestore(), bucket = admin.storage().bucket();
after(() => admin.app().delete());

test('a failed private-data cleanup is retryable, protects purchases and preserves unrelated records', async t => {
  const owner = 'delete-owner', visitor = 'delete-reader';
  const avatar = db.collection('avatars').doc(), id = avatar.id;
  const remove = uid => deleteOwnedAvatar.run({auth:{uid}, data:{avatarId:id}});
  const chat = db.collection('avatarUserChats').doc(visitor + '_' + id);
  const fact = db.collection('avatarFactsQueue').doc();
  const receipt = db.doc('users/' + visitor + '/purchased_media/' + id);
  const related = db.doc('users/' + visitor + '/avatars/' + id);
  const original = bucket.file('avatars/' + id + '/images/original.jpg');
  const url = 'gs://' + bucketName + '/' + original.name;
  await original.save('purchased-image');
  await Promise.all([
    avatar.set({userId:owner, isPublic:true}), avatar.collection('images').doc('photo').set({url}),
    chat.collection('messages').doc('first').set({user_id:visitor,avatar_id:id}),
    related.set({retained:true}), fact.set({user_id:visitor,avatar_id:id}),
    receipt.set({avatarId:id, mediaUrl:url, type:'image', mediaName:'photo.jpg'}),
  ]);
  await assert.rejects(remove(visitor), e => e.code === 'permission-denied');
  assert.equal((await avatar.get()).get('isPublic'), true);
  // A buyer-edited file must not let a third party strand seller deletion.
  const damaged=bucket.file('users/'+visitor+'/moments/'+id+'/old.jpg');
  await damaged.save('changed');
  const storedUrl='gs://'+bucketName+'/'+damaged.name;
  await receipt.update({storedUrl});
  const moment=db.doc('users/'+visitor+'/moments/'+id);
  await moment.set({avatarId:id,originalUrl:url,storedUrl});
  const {libraryRef}=require('../lib/libraryDelivery');
  const library=libraryRef(visitor,id);
  const [proof]=await original.getMetadata();
  await library.set({uid:visitor,momentId:id,path:damaged.name,basis:'checkout_original',generation:'prior',
    crc32c:proof.crc32c,size:Number(proof.size),priorCount:2,maxDownloads:5});
  process.env.PINECONE_API_KEY = 'local-offline-fixture';
  let online = false;
  t.mock.method(Pinecone.prototype, 'listIndexes', async () => {
    if (!online) throw Error('fixture unavailable');
    return {indexes:[]};
  });
  await assert.rejects(remove(owner), /fixture unavailable/);
  assert.equal((await avatar.get()).get('deleting'), true);
  assert.ok((await original.exists())[0]);
  online = true;
  assert.deepEqual(await remove(owner), {deleted:true});
  assert.deepEqual(await remove(owner), {deleted:true});
  assert.deepEqual((await avatar.get()).get('userId'), undefined);
  assert.equal((await original.exists())[0], false);
  assert.equal((await fact.get()).exists, false);
  assert.equal((await chat.collection('messages').get()).empty, true);
  assert.equal((await related.get()).get('retained'), true);
  assert.ok((await receipt.get()).get('storedUrl'));
  const [files] = await bucket.getFiles({prefix:'users/' + visitor + '/moments/' + id + '/'});
  assert.equal((await damaged.download())[0].toString(),'changed');
  const repaired=files.filter(file=>file.name.includes('/verified/'));
  assert.equal(repaired.length,1);
  assert.equal((await repaired[0].download())[0].toString(), 'purchased-image');
  assert.equal((await library.get()).get('path'),repaired[0].name);
  assert.equal((await library.get()).get('priorCount'),2);
  assert.equal((await moment.get()).get('storedUrl'),(await receipt.get()).get('storedUrl'));
  assert.notEqual((await receipt.get()).get('storedUrl'),storedUrl);
});

test('individual deletion withdraws only matching creator pages, including during an interruption, and releases only unshared uploads',async t=>{
  process.env.PINECONE_API_KEY='local-offline-fixture';
  let outage=true;
  t.mock.method(Pinecone.prototype,'listIndexes',async()=>{
    if(outage)throw Error('offline test');
    return {indexes:[]};
  });
  const avatar=db.collection('avatars').doc(),other=db.collection('avatars').doc(),id=avatar.id;
  const owner='creator-'+id, stranger='other-'+id;
  const purchase=db.doc('users/'+stranger+'/purchased_media/'+id);
  const profiles=db.collection('users').doc(owner).collection('creatorLandingPages');
  const page=db.collection('ownerCampaigns').doc(),sibling=page.parent.doc(),unrelated=page.parent.doc(),editorial=page.parent.doc();
  const draft=profiles.doc(page.id),privateDraft=profiles.doc(),status=db.doc('creatorLandingStatus/'+page.id);
  const cached=draft.collection('landingTranslations').doc('fr'), publicCopy=page.collection('landingTranslations').doc('fr');
  const live={creator:owner,avatarId:id,pageKind:'creator',published:true,publishedRevision:4,status:'creatorPublished',page:{title:'gone'},items:[{avatarId:id}]};
  const file=path=>bucket.file('users/'+owner+'/uploads/'+path),url=object=>'gs://'+bucket.name+'/'+object.name;
  const hero=file('images/photo.jpg'),clip=file('videos/movie.mp4'),text=file('texts/document.pdf');
  const shared=file('images/common.jpg'),linked=file('videos/shared.mp4'),unused=file('images/keep.jpg');
  const foreign=bucket.file('users/'+stranger+'/uploads/images/keep.jpg');
  await Promise.all([hero,clip,text,shared,linked,unused,foreign].map(object=>object.save(object.name)));
  await Promise.all([
    avatar.set({userId:owner,isPublic:true,avatarImageUrl:url(hero),imageUrls:[url(hero),url(shared),url(foreign)],
      textFileUrls:[url(text)],videoUrls:[url(clip),url(linked)]}),
    other.set({userId:owner,isPublic:false,imageUrls:[url(shared)]}),other.collection('videos').doc('clip').set({url:url(linked)}),
    page.set(live),sibling.set({...live,avatarId:other.id}),unrelated.set({...live,creator:stranger}),editorial.set({...live,pageKind:'editorial'}),
    draft.set({avatarId:id,revision:6}),privateDraft.set({avatarId:id}),profiles.doc(sibling.id).set({avatarId:other.id}),
    publicCopy.set({text:'gone'}),cached.set({text:'gone'}),status.set({state:'live',revision:4}),
    purchase.set({avatarId:id,mediaUrl:url(hero),type:'image',mediaName:'photo.jpg',price:5}),
  ]);
  const remove=uid=>deleteOwnedAvatar.run({auth:{uid},data:{avatarId:id}});
  await assert.rejects(remove(stranger),{code:'permission-denied'});
  assert.equal((await draft.get()).exists,true);
  assert.equal((await status.get()).get('state'),'live');
  await assert.rejects(remove(owner),/offline test/);
  assert.deepEqual((await status.get()).data(),{state:'deleted',revision:5});
  const retired=await page.get();
  assert.equal(retired.get('status'),'creatorDeleted');
  assert.equal(retired.get('published'),false);
  assert.equal(retired.get('page'),undefined);
  assert.deepEqual(retired.get('items'),[]);
  for(const entry of [draft,privateDraft,cached,publicCopy])assert.equal((await entry.get()).exists,false);
  for(const entry of [sibling,unrelated,editorial])assert.equal((await entry.get()).get('published'),true);
  assert.equal((await profiles.doc(sibling.id).get()).exists,true);
  assert.ok((await text.exists())[0]);
  // The same account can replace an upload before retrying deletion. The new
  // generation is outside the original avatar's recorded lifetime.
  await clip.save('new recording');
  outage=false;
  await remove(owner);
  await remove(owner);
  for(const entry of [hero,text])assert.equal((await entry.exists())[0],false,entry.name);
  const [delivered]=await bucket.getFiles({prefix:'users/'+stranger+'/moments/'+id+'/'});
  assert.equal(delivered.length,1);
  assert.equal((await delivered[0].download())[0].toString(),hero.name);
  assert.ok((await purchase.get()).get('storedUrl'));
  for(const entry of [shared,linked,unused,foreign])assert.equal((await entry.exists())[0],true,entry.name);
  assert.equal((await clip.download())[0].toString(),'new recording');
  assert.deepEqual((await status.get()).data(),{state:'deleted',revision:5});
});

test('avatar and account erasure replay recorded memory indexes before removing source records',async t=>{
  const {processAccountErasure}=require('../lib/accountErasure');
  process.env.PINECONE_API_KEY='local-offline-fixture';
  const targets=['old-published','old-partial','old-retired','old-removal','old-direct','old-primary','old-job'];
  const calls=[];
  let outage;
  t.mock.method(Pinecone.prototype,'listIndexes',async()=>outage==='list' ? {} :
    {indexes:[...targets.slice(1),'other-owner','unrelated'].map(name=>({name}))});
  t.mock.method(Pinecone.prototype,'index',name=>({
    describeIndexStats:async()=>({namespaces:{}}), // deliberately stale
    namespace:ns=>({deleteMany:async filter=>{
      const uid=filter.$or[0].userId.$eq,id=filter.$or[1].$and[1].avatar_id.$eq;
      assert.equal(ns,uid+'_'+id);
      assert.equal(filter.$or[1].$and[0].user_id.$eq,uid);
      if(outage===name) throw Error('provider interruption');
      calls.push([name,ns]);
    }}),
  }));
  for(const viaAccount of [false,true]) {
    const after=db.collection('avatars').doc().id, id=after+'x', uid='owner-'+id;
    const avatar=db.collection('avatars').doc(id), sources=avatar.collection('memorySources');
    const job=db.collection('accountErasures').doc(uid), file=bucket.file(avatar.path+'/texts/file.txt');
    const visitor='reader-'+id, chat=db.collection('avatarUserChats').doc(visitor+'_'+id);
    await Promise.all([
      avatar.set({userId:uid}), file.save('original'), chat.set({userId:visitor,avatarId:id}),
      sources.doc('file').set({uid,index:targets[0],pending:{index:targets[1],indexes:[targets[5],targets[1]]},
        cleanup:[{index:targets[2],revision:'aborted'}],removeIndexes:[targets[0],targets[3]]}),
      sources.doc('direct').set({uid,removeIndexes:[targets[4]],remaining:[targets[6]]}),
      sources.doc('foreign').set({uid:visitor,index:'other-owner'}),
    ]);
    if(viaAccount) await job.set({phase:'avatars',step:4,after,uploadsRevoked:true});
    const snapshot=await job.get();
    const remove=()=>viaAccount ? processAccountErasure.run({params:{uid},data:{after:snapshot}})
      : deleteOwnedAvatar.run({auth:{uid},data:{avatarId:id}});
    outage='list';
    await assert.rejects(remove(),/Memory index list incomplete/);
    outage=targets[2];
    await assert.rejects(remove(),/provider interruption/);
    assert.equal((await avatar.get()).get('deleting'),true);
    assert.equal((await avatar.get()).get('buyerCopiesConfirmed'),undefined);
    assert.equal((await sources.get()).size,3);
    assert.ok((await file.exists())[0]);
    assert.ok((await chat.get()).exists);
    if(viaAccount) assert.equal((await job.get()).get('step'),4);
    outage=null;
    calls.length=0;
    await remove();
    await remove();
    assert.deepEqual(calls.sort(),targets.map(name=>[name,uid+'_'+id]).sort());
    assert.equal((await sources.get()).size,0);
    assert.equal((await file.exists())[0],false);
    assert.equal((await avatar.get()).get('userId'),undefined);
    if(viaAccount) assert.equal((await job.get()).get('phase'),'feeds');
  }
});

test('an avatar cannot erase a second account using the same composite key',async t=>{
  const uid=db.collection('users').doc().id, id='b_c', peer=uid+'_b', key=uid+'_'+id;
  const avatar=db.collection('avatars').doc(id), chat=db.collection('avatarUserChats').doc(key);
  const message=chat.collection('messages').doc('foreign'),turn=chat.collection('turns').doc('keep');
  await Promise.all([avatar.set({userId:uid}),chat.set({userId:peer,avatarId:'c'}),
    message.set({user_id:peer,avatar_id:'c',content:'Other user'}),turn.set({state:'done'})]);
  process.env.PINECONE_API_KEY='local-offline-fixture';
  const base=process.env.PINECONE_INDEX||'avatars-index',calls=[];
  t.mock.method(Pinecone.prototype,'listIndexes',async()=>({indexes:[{name:base}]}));
  t.mock.method(Pinecone.prototype,'index',()=>({
    describeIndexStats:async()=>({namespaces:{[key]:{recordCount:3}}}),
    namespace:ns=>({deleteMany:async filter=>calls.push([ns,filter])}),
  }));
  await deleteOwnedAvatar.run({auth:{uid},data:{avatarId:id}});
  assert.deepEqual(calls,[[key,{$or:[
    {userId:{$eq:uid}},{$and:[{user_id:{$eq:uid}},{avatar_id:{$eq:id}}]},
  ]}]]);
  assert.equal((await chat.get()).get('userId'),peer);
  assert.equal((await message.get()).get('content'),'Other user');
  assert.equal((await turn.get()).get('state'),'done');
});

test('account deletion waits for an unpaid expiry even on orders without a saved deadline',async()=>{
  const {checkExpiredBuyerCheckouts}=require('../lib/mediaCheckoutReservation');
  const {assertDeletableAccount}=require('../lib/avatarDeletion');
  const uid=db.collection('users').doc().id;
  const single=db.collection('mediaCheckoutOrders').doc(),cart=db.collection('campaignMediaOrders').doc();
  await single.set({userId:uid,sessionId:'old'});
  await cart.set({uid,method:'stripe',state:'open',lines:[],expires:Math.floor(Date.now()/1000)-10});
  const check=()=>db.runTransaction(tx=>assertDeletableAccount(tx,uid));
  const now=Date.now,seen=[];
  let status='complete';
  const client=()=>({checkout:{sessions:{
    async retrieve(id){seen.push(id);return {id,status,payment_status:status==='expired'?'unpaid':'paid',
      metadata:{type:'media_purchase',orderKey:single.id}};},
    async *list(){seen.push('list');},
  }}});
  await assert.rejects(check(),{code:'failed-precondition'});
  await checkExpiredBuyerCheckouts(uid,client);
  assert.deepEqual(seen,['list']);
  assert.equal((await cart.get()).get('state'),'expired');
  try {
    Date.now=()=>now()+86460000;
    await checkExpiredBuyerCheckouts(uid,client);
    await assert.rejects(check(),{code:'failed-precondition'});
    status='expired';
    await checkExpiredBuyerCheckouts(uid,client);
    await check();
    assert.equal((await single.get()).get('expired'),true);
  } finally {Date.now=now;}
});

test('a session bound during the provider search keeps all three purchases open',async()=>{
  const {checkExpiredBuyerCheckouts}=require('../lib/mediaCheckoutReservation');
  const {checkExpiredGhostOrders}=require('../lib/ghostCash');
  const uid=db.collection('users').doc().id,expires=Math.floor(Date.now()/1000)-60;
  const single=db.collection('mediaCheckoutOrders').doc(),cart=db.collection('campaignMediaOrders').doc();
  const ghost=db.collection('ghostCashOrders').doc();
  await single.set({userId:uid,expires});
  await cart.set({uid,method:'stripe',state:'open',lines:[],expires});
  await ghost.set({uid,state:'pending',labelId:'fixture',expires,acceptedAt:(expires-3600)*1000});
  const provider=(ref,field)=>({checkout:{sessions:{async *list(){await ref.update({[field]:'late'});}}}});
  const clients=[provider(single,'sessionId'),provider(cart,'session')];
  await checkExpiredBuyerCheckouts(uid,()=>clients.shift());
  await checkExpiredGhostOrders(uid,provider(ghost,'session'));
  assert.equal((await single.get()).get('expired'),undefined);
  assert.equal((await cart.get()).get('state'),'open');
  assert.equal((await ghost.get()).get('state'),'pending');
  assert.equal((await single.get()).get('sessionId'),'late');
  assert.equal((await cart.get()).get('session'),'late');
  assert.equal((await ghost.get()).get('session'),'late');
});

test('only the verified user can use their chat and only the avatar owner can import memory', async () => {
  const signup = async data => {
    const res = await fetch('http://' + process.env.FIREBASE_AUTH_EMULATOR_HOST +
      '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo', {method:'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,returnSecureToken:true})});
    assert.equal(res.status,200);
    return res.json();
  };
  const anonymous = await signup({});
  const {idToken,localId} = await signup({
    email:crypto.randomUUID()+'@example.invalid',password:crypto.randomUUID(),
  });
  const req = {get:()=>'Bearer ' + idToken}, http = {sendStatus(code) {this.status = code;}};
  const avatar = db.collection('avatars').doc();
  const owner=avatar.id+'-owner', publicationEpoch=Date.now();
  await avatar.set({userId:owner,isPublic:true,publicationEpoch});
  assert.equal(await authorizeAvatar(req,http,localId,avatar.id,true),null);
  await db.doc('ownerStorage/'+owner).set({plan:'month',paidUntil:publicationEpoch+86400000,publicationEpoch});
  assert.equal(await authorizeAvatar({get:()=>'Bearer '+anonymous.idToken},http,anonymous.localId,avatar.id,true),null);
  assert.equal(http.status,403);
  assert.equal((await authorizeAvatar(req,http,localId,avatar.id,true)).uid,localId);
  assert.equal(await authorizeAvatar(req,http,owner,avatar.id,true),null);
  assert.equal(await authorizeAvatar(req,http,localId,avatar.id,false),null);
  await avatar.update({isPublic:false});
  assert.equal(await authorizeAvatar(req,http,localId,avatar.id,true),null);
  await avatar.update({userId:localId});
  assert.equal((await authorizeAvatar(req,http,localId,avatar.id,false)).uid,localId);
  await admin.auth().updateUser(localId,{disabled:true});
  assert.equal(await authorizeAvatar(req,http,localId,avatar.id,false),null);
  assert.equal(http.status,401);
});

test('avatar erasure also cleans prepared answers, profiles, and an interrupted private upload after switching index', async t=>{
  const {runAccountDocumentImport}=require('../lib/accountErasure');
  const avatar=db.collection('avatars').doc(), aid=avatar.id, uid=aid+'-owner';
  const faq='prepared/v1/'+aid, personal=uid+'_'+aid;
  const marker=avatar.collection('imports'), calls=[];
  await Promise.all([avatar.set({userId:uid}),
    marker.doc('vector-faq').set({namespace:faq,indexes:['retired','new']}),
    marker.doc('knowledge-'+require('node:crypto').createHash('sha256').update(
      JSON.stringify(['forgotten',faq,'deleted-question'])).digest('hex')).set({complete:'legacy'}),
    marker.doc('vector-profile').set({namespace:personal,indexes:['old-profile']}),
    marker.doc('vector-elsewhere').set({namespace:'other',indexes:['unrelated']})]);
  const previous=process.env.PINECONE_INDEX;
  t.after(()=>{if(previous===undefined)delete process.env.PINECONE_INDEX;else process.env.PINECONE_INDEX=previous;});
  process.env.PINECONE_API_KEY='local-offline-fixture';
  process.env.PINECONE_INDEX='old-private';
  await assert.rejects(runAccountDocumentImport(uid,async()=>{throw Error('lost receipt');},aid),/lost receipt/);
  process.env.PINECONE_INDEX='new';
  let outage=true;
  t.mock.method(Pinecone.prototype,'listIndexes',async()=>({indexes:[{name:'forgotten'},{name:'unrelated'}]}));
  t.mock.method(Pinecone.prototype,'index',name=>({
    describeIndexStats:async()=>({namespaces:{[name==='forgotten'?faq:faq+'-different']:{recordCount:1}}}),
    namespace:ns=>({
      deleteAll:async()=>{
        assert.equal(ns,faq);
        if(name==='retired'&&outage)throw Error('cleanup interrupted');
        calls.push([name,ns]);
      },
      deleteMany:async filter=>{
        assert.equal(ns,personal);
        assert.equal(filter.$or[0].userId.$eq,uid);
        calls.push([name,ns]);
      },
    })}));
  const remove=()=>deleteOwnedAvatar.run({auth:{uid},data:{avatarId:aid}});
  await assert.rejects(remove(),/cleanup interrupted/);
  assert.ok((await marker.doc('vector-faq').get()).exists);
  outage=false;
  await remove();
  assert.deepEqual(calls.sort(),[['retired',faq],['new',faq],['forgotten',faq],['old-profile',personal],['old-private',personal]].sort());
  assert.ok((await marker.get()).empty);
});

test('UID-only personal imports clean lost replies and pre-ledger namespaces with an exact owner filter',async t=>{
  const {PineconeService}=require('../lib/pinecone_service');
  const {runAccountDocumentImport}=require('../lib/accountErasure');
  const uid=db.collection('accountErasures').doc().id, previous=process.env.PINECONE_INDEX;
  t.after(()=>{if(previous===undefined)delete process.env.PINECONE_INDEX;else process.env.PINECONE_INDEX=previous;});
  process.env.PINECONE_API_KEY='local-offline-fixture';
  process.env.PINECONE_INDEX='old';
  await assert.rejects(runAccountDocumentImport(uid,async()=>{throw Error('lost receipt');}),/lost receipt/);
  const record=await db.doc('accountErasures/'+uid+'/imports/personal-targets').get();
  assert.deepEqual(record.get('indexes'),['old']);
  process.env.PINECONE_INDEX='new';
  const calls=[];
  t.mock.method(Pinecone.prototype,'listIndexes',async()=>({indexes:[{name:'unrelated'},{name:'legacy'},{name:'new'}]}));
  t.mock.method(Pinecone.prototype,'index',name=>({
    describeIndexStats:async()=>({namespaces:{[name==='legacy'?uid:uid+'-another']: {recordCount:1}}}),
    namespace:ns=>({deleteMany:async filter=>{
      assert.equal(ns,uid);assert.deepEqual(filter,{userId:{$eq:uid}});calls.push(name);
    }}),
  }));
  await assert.rejects(new PineconeService().deleteAccountImports('global'),/Invalid personal document owner/);
  await new PineconeService().deleteAccountImports(uid,record.get('indexes'));
  assert.deepEqual(calls.sort(),['legacy','new','old']);
});
