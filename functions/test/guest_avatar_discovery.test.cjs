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
  assert.ok(!(await discover('E')).items.some(card => card.id === 'F'));
});

test('empty discovery pages stop at the scan budget and continue in order across the guest pivot', async () => {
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
  for (const read of [guest,home]) {
    const empty = await read();
    assert.deepEqual(empty,{items:[],next:id(15)});
    const legacy = await read(empty.next);
    assert.deepEqual(legacy,{items:[{id:id(18),isPublic:false,guestVisible:true}],next:id(20)});
    const released = await read(legacy.next);
    assert.deepEqual(ids(released),[id(22)]);
    assert.equal(released.next,id(25));
  }
  const continued = await guest(id(7)); // A cursor issued by an older, single-page reader.
  assert.deepEqual(ids(continued),[id(18),id(22)]);
  assert.equal(continued.next,id(22));
  const secret = db.doc('avatars/'+id(18)+'/privateAccess/password');
  await secret.set({hash:'now-protected'});
  for (const read of [guest,home]) assert.deepEqual(ids(await read(id(15))),[id(22)]);
  await secret.delete();
  const wrapped = [];
  let after;
  const pivot = id(20);
  do {
    const result = await getPublicAvatars.run({data:{discoverFrom:pivot, guestGalleries:true, after}});
    wrapped.push(...ids(result));
    after = result.next;
  } while (after);
  assert.deepEqual(wrapped.filter(value => value.startsWith('0-sparse-')),[id(22),id(18)]);
  assert.equal(wrapped.length,new Set(wrapped).size);
});
