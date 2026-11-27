const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const {memorySourceId, visibleAvatarMemory} = require('../lib/memorySourceVisibility');

assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^127\.0\.0\.1:\d+$/);
admin.initializeApp({projectId:'demo-hauau-memory-lease'});
after(() => admin.app().delete());

test('raw deletion fences reject old and filename-only results while accepting the reimport', async () => {
  const uid = 'local-owner', path = 'folder1/diary.txt', name = 'diary.txt';
  const avatar = admin.firestore().collection('avatars').doc();
  const docs = avatar.collection('memorySources');
  const key = memorySourceId('raw origin and path');
  await Promise.all([
    docs.doc(key).set({uid,revision:'r2'}),
    docs.doc('rawFile-path-'+memorySourceId(path)).set({uid,epoch:4}),
    docs.doc('rawFile-nameOnly-'+memorySourceId(name)).set({uid,epoch:4}),
    docs.doc('rawFile-name-'+memorySourceId(name)).set({uid,epoch:2}),
  ]);
  const raw = {source_id:key,revision:'r2',file_name:name,file_path:path};
  const rows = [
    {id:'old',metadata:{...raw}},
    {id:'earlier',metadata:{...raw,raw_generation:3}},
    {id:'reimport',metadata:{...raw,raw_generation:4}},
    {id:'legacy',metadata:{file_name:name}},
    {id:'different-path',metadata:{file_name:name,file_path:'folder2/diary.txt',raw_generation:2}},
    {id:'unrelated',metadata:{type:'approved_fact'}},
  ];
  assert.deepEqual((await visibleAvatarMemory(uid,avatar.id,rows)).map(row=>row.id),
    ['reimport','different-path','unrelated']);
});
