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
  await sync(cleared, restored);
  assert.equal(vectors.has(target), false);
  assert.equal(JSON.parse(vectors.get('second-owner_' + ref.id).metadata.text).favoriteAnimal, 'Katze');
  assert.deepEqual(await visibleAvatarMemory(owner, ref.id, [oldHit]), []);
});
