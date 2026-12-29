const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const {avatarProfileFacts} = require('../lib/avatarProfileFacts');
const {syncAvatarProfileKnowledge} = require('../lib/avatarProfileIndex');
const {visibleAvatarMemory} = require('../lib/memorySourceVisibility');
const {PineconeService} = require('../lib/pinecone_service');

assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^127\.0\.0\.1:\d+$/);
const app = admin.initializeApp({projectId:'demo-hauau-profile'});
after(() => app.delete());

test('the profile indexes only editable avatar knowledge within the form limits', () => {
  const profile = {
    shortBio: '🙂'.repeat(2501), email: 'private@example.invalid',
    chatAdTopics: {sport:' Golf ', animal:'Gorilla', future:'🤖'.repeat(49), charity:'Tierschutz',
      favorites:['DIY', 'Fashion', 'unknown', 'DIY'], privateNote:'private'},
  };
  assert.deepEqual(JSON.parse(avatarProfileFacts(profile)), {
    bio:'🙂'.repeat(2500), favoriteSport:'Golf', favoriteAnimal:'Gorilla',
    futureInterests:'🤖'.repeat(48), supportedCause:'Tierschutz', interests:['Fashion', 'DIY'],
  });
  assert.equal(avatarProfileFacts({shortBio:' ', chatAdTopics:{sport:1, favorites:['unknown']}}), '');
  assert.equal(avatarProfileFacts({...profile, deleting:true}), '');
});

test('a delayed profile event converges after another save, clearing, deletion and recreation', async t => {
  const db = app.firestore(), ref = db.collection('avatars').doc();
  const owner = 'profile-owner', target = owner + '_' + ref.id;
  const vectors = new Map(), writes = [];
  const key = process.env.PINECONE_API_KEY;
  process.env.PINECONE_API_KEY = 'fixture';
  t.after(() => {if (key === undefined) delete process.env.PINECONE_API_KEY; else process.env.PINECONE_API_KEY = key;});
  let duringWrite;
  t.mock.method(PineconeService.prototype, 'storeDocumentWithIndex', async (_index, id, text, metadata, ns) => {
    const action = duringWrite;
    duringWrite = undefined;
    if (action) await action();
    writes.push({id, ns});
    vectors.set(ns, {id, metadata});
    assert.equal(metadata.text, text);
  });
  t.mock.method(PineconeService.prototype, 'deleteFactVector', async (_index, ns, id) => {
    writes.push({id, ns});
    vectors.delete(ns);
  });
  const sync = (before, after) => syncAvatarProfileKnowledge.run({params:{avatarId:ref.id}, data:{before, after}});
  const missing = await ref.get();
  await ref.set({userId:owner, shortBio:'Profil A', chatAdTopics:{sport:'Golf'}});
  const first = await ref.get();
  duringWrite = async () => {
    await ref.update({'chatAdTopics.sport':'Tennis'});
    await sync(first, await ref.get());
  };
  await sync(missing, first);
  assert.equal(JSON.parse(vectors.get(target).metadata.text).favoriteSport, 'Tennis');
  await Promise.all([sync(missing, first),sync(missing, first)]);
  assert.equal(writes.length,2,'only one paid write per profile version');
  assert.equal(new Set(writes.map(w => w.id)).size, 1);
  const oldHit = vectors.get(target), unrelated = {id:'normal-memory', metadata:{text:'unrelated'}};
  assert.deepEqual(await visibleAvatarMemory(owner, ref.id, [oldHit, unrelated]), [oldHit, unrelated]);

  const second = await ref.get(), count = writes.length;
  await ref.update({nickname:'renamed'});
  await sync(second, await ref.get());
  assert.equal(writes.length, count);
  await ref.update({shortBio:'', chatAdTopics:{}});
  const cleared = await ref.get();
  assert.deepEqual(await visibleAvatarMemory(owner, ref.id, [oldHit, unrelated]), [unrelated]);
  await sync(second, cleared);
  await sync(missing, first);
  assert.equal(vectors.size, 0);

  await ref.set({userId:owner, shortBio:'Profil B'});
  const restored = await ref.get();
  duringWrite = async () => {
    await ref.delete();
    await sync(restored, await ref.get());
    await ref.set({userId:'second-owner', chatAdTopics:{animal:'Katze'}});
    await sync(missing, await ref.get());
  };
  await Promise.all([sync(cleared,restored),sync(cleared,restored)]);
  assert.equal(vectors.has(target), false);
  assert.equal(JSON.parse(vectors.get('second-owner_' + ref.id).metadata.text).favoriteAnimal, 'Katze');
  assert.equal(writes.filter(w=>w.ns==='second-owner_'+ref.id).length,1);
  assert.deepEqual(await visibleAvatarMemory(owner, ref.id, [oldHit]), []);
});

test('profile and FAQ moves retain ambiguous targets and resume cleanup without duplicating an embedding',async t=>{
  const {syncPreparedAnswer}=require('../lib/preparedAnswerIndex');
  const {createHash}=require('node:crypto');
  const key=process.env.PINECONE_API_KEY, previous=process.env.PINECONE_INDEX;
  process.env.PINECONE_API_KEY='local-fixture';
  t.after(()=>{
    if(key===undefined)delete process.env.PINECONE_API_KEY;else process.env.PINECONE_API_KEY=key;
    if(previous===undefined)delete process.env.PINECONE_INDEX;else process.env.PINECONE_INDEX=previous;
  });
  const root=app.firestore().collection('avatars').doc(), uid='test-owner';
  const answer=root.collection('preparedAnswers').doc('sample');
  const missing=await root.get();
  await root.set({userId:uid,shortBio:'A'});
  const profile=await root.get();
  await answer.set({ownerId:uid,question:'Who?',answer:'Someone',revision:1,scopeKey:'avatar',
    updatedAt:admin.firestore.Timestamp.now()});
  const row=await answer.get();
  const stores=[],removals=[];
  let outage;
  t.mock.method(PineconeService.prototype,'indexNames',async()=>new Set(['old-static','unrelated','first']));
  t.mock.method(PineconeService.prototype,'storeDocumentWithIndex',async(index,id)=>{
    stores.push([index,id]);
    if(index===outage)throw Error('ack lost');
  });
  t.mock.method(PineconeService.prototype,'deleteFactVector',async(index,namespace,id)=>{
    removals.push([index,namespace,id]);
    if(index===outage)throw Error('cleanup interrupted');
  });
  const syncProfile=()=>syncAvatarProfileKnowledge.run({data:{before:missing,after:profile}});
  const syncAnswer=()=>syncPreparedAnswer.run({params:{avatarId:root.id},data:{after:row}});
  const personal=uid+'_'+root.id, faq='prepared/v1/'+root.id, profileId='avatar-profile-v1';
  const legacy='knowledge-'+createHash('sha256').update(JSON.stringify(['old-static',personal,profileId])).digest('hex');
  await root.collection('imports').doc(legacy).set({complete:'old'});
  process.env.PINECONE_INDEX='first';
  await syncProfile();
  assert.deepEqual(removals,[['old-static',personal,profileId]]);
  assert.equal((await root.collection('imports').doc(legacy).get()).exists,false);
  await syncAnswer();
  process.env.PINECONE_INDEX='second';
  outage='first';
  await assert.rejects(syncProfile(),/cleanup interrupted/);
  outage='second';
  await assert.rejects(syncAnswer(),/ack lost/);
  outage=null;
  await syncProfile();
  assert.deepEqual(stores,[['first',profileId],['first',row.id],['second',profileId],['second',row.id]]);
  process.env.PINECONE_INDEX='third';
  await root.update({shortBio:''});await answer.delete();
  removals.length=0;
  await syncProfile();await syncAnswer();
  assert.deepEqual(removals,[['second',personal,profileId],['third',personal,profileId],
    ['first',faq,row.id],['second',faq,row.id],['third',faq,row.id]]);
  assert.ok((await root.collection('imports').get()).empty);
});
