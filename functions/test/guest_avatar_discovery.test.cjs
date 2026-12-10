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
