const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const {getPublicAvatars} = require('../lib/publicAvatarDirectory');

assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^127\.0\.0\.1:\d+$/);
admin.initializeApp({projectId: 'demo-hauau-feed-' + Date.now().toString(36)});
after(() => admin.app().delete());

test('guest discovery wraps once, respects publication and serves five cards per page', async () => {
  const db = admin.firestore();
  const discover = (discoverFrom, after) => getPublicAvatars.run({data: {discoverFrom, after}});
  assert.deepEqual(await discover('M'), {items: [], next: null});
  const ids = Array.from('ABCDEFGHIJKLMNOPQ');
  const seed = db.batch();
  for (const id of ids) {
    seed.set(db.collection('avatars').doc(id), {
      userId: 'creator', isPublic: id !== 'K', deleting: id === 'L',
      lastName: 'hidden', lastNamePublic: false,
      training: {heroVideoUrl: 'https://example.org/public.mp4', voiceId: 'private'},
    });
  }
  await seed.commit();
  const memberPage = after => getPublicAvatars.run({data:{memberHome:true, after}});
  const home = await memberPage();
  assert.deepEqual(home.items.map(card => card.id), Array.from('ABCDE'));
  assert.equal(home.next, 'E');
  assert.ok(home.items.every(card => card.feedVideoUrl === 'https://example.org/public.mp4' && !card.training));
  assert.deepEqual((await memberPage(home.next)).items.map(card => card.id), Array.from('FGHIJ'));
  const third = await memberPage('J');
  assert.deepEqual(third.items.find(card=>card.id==='K'),{id:'K',isPublic:false,guestVisible:true});
  const legacyDiscovery = await getPublicAvatars.run({data:{discoverFrom:'J',guestGalleries:true}});
  assert.ok(legacyDiscovery.items.every(card => card.isPublic === true && card.id !== 'K'));
  await db.doc('avatars/K/privateAccess/password').set({hash:'protected-fixture'});
  assert.equal((await memberPage('J')).items.some(card=>card.id==='K'),false);
  const first = await discover('E');
  assert.deepEqual(first.items.map(card => card.id), Array.from('FGHIJ'));
  for (const pivot of ['0', 'E', 'O', 'Z']) {
    const seen = [];
    let cursor;
    do {
      const page = await discover(pivot, cursor);
      assert.ok(page.items.length <= 5);
      for (const card of page.items) {
        assert.ok(!seen.includes(card.id));
        assert.equal(card.lastName, null);
        assert.equal(card.feedVideoUrl, 'https://example.org/public.mp4');
        assert.equal(card.training, undefined);
        seen.push(card.id);
      }
      cursor = page.next;
    } while (cursor);
    assert.deepEqual(seen.sort(), ids.filter(id => id !== 'K' && id !== 'L'));
  }
  await db.doc('avatars/F').update({isPublic: false});
  const confirmed=await getPublicAvatars.run({data:{checkpointIds:['F','G','K','L']}});
  assert.deepEqual(confirmed.items.map(card=>card.id),['G']);
  assert.equal(confirmed.items[0].training,undefined);
  await assert.rejects(getPublicAvatars.run({data:{checkpointIds:Array.from('ABCDEF')}}),{code:'invalid-argument'});
  assert.ok(!(await discover('E')).items.some(card => card.id === 'F'));
});

test('only Home includes passwordless galleries, even with a legacy discovery cursor', async () => {
  const db = admin.firestore();
  const id = number => '0-sparse-' + String(number).padStart(2, '0');
  const seed = db.batch();
  for (let n = 1; n <= 30; n++) {
    const ref = db.collection('avatars').doc(id(n));
    // Older galleries can have neither an isPublic field nor a password document.
    seed.set(ref, {userId:'creator', ...(n === 18 ? {avatarImageUrl:'legacy.jpg'} : {isPublic:n === 22})});
    if (n !== 18 && n !== 22) seed.set(ref.collection('privateAccess').doc('password'),{hash:'protected-fixture'});
  }
  await seed.commit();
  const guest = after => getPublicAvatars.run({data:{discoverFrom:'Z',guestGalleries:true,after}});
  const home = after => getPublicAvatars.run({data:{memberHome:true,after}});
  const ids = result => result.items.map(card => card.id);
  const empty = await home();
  assert.deepEqual(empty,{items:[],next:id(15)});
  const legacy = await home(empty.next);
  assert.deepEqual(legacy,{items:[{id:id(18),isPublic:false,guestVisible:true}],next:id(20)});
  const released = await home(legacy.next);
  assert.deepEqual(ids(released),[id(22)]);
  assert.equal(released.next,id(25));
  const continued = await guest(id(7)); // A cursor issued by an older, single-page reader.
  assert.equal(continued.items[0].id,id(22));
  assert.equal(continued.items.length,5);
  assert.ok(continued.items.every(card=>card.isPublic === true));
  assert.equal(continued.next,continued.items.at(-1).id);
  const secret = db.doc('avatars/'+id(18)+'/privateAccess/password');
  await secret.set({hash:'now-protected'});
  assert.deepEqual(ids(await home(id(15))),[id(22)]);
  assert.deepEqual(ids(await guest(id(15))),ids(continued));
  await secret.delete();
  const wrapped = [];
  let after;
  const pivot = id(20);
  do {
    const result = await getPublicAvatars.run({data:{discoverFrom:pivot, guestGalleries:true, after}});
    wrapped.push(...ids(result));
    after = result.next;
  } while (after);
  assert.deepEqual(wrapped.filter(value => value.startsWith('0-sparse-')),[id(22)]);
  assert.equal(wrapped.length,new Set(wrapped).size);
});
