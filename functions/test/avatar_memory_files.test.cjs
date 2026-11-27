const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const {Pinecone} = require('@pinecone-database/pinecone');
const {PineconeService} = require('../lib/pinecone_service');
const {manageAvatarMemoryFiles, fileChunks} = require('../lib/avatarMemoryFiles');
const {visibleAvatarMemory, memorySourceId} = require('../lib/memorySourceVisibility');

for (const key of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_STORAGE_EMULATOR_HOST']) {
  assert.match(process.env[key] || '', /^127\.0\.0\.1:\d+$/);
}
const project = 'demo-hauau-audit', bucketName = project + '.appspot.com';
admin.initializeApp({projectId:project, storageBucket:bucketName});
after(() => admin.app().delete());

test('retry keeps the confirmed file revision, and confirmed removal cleans historical indexes and mixed sources', async t => {
  process.env.PINECONE_API_KEY = 'local-fixture';
  const db = admin.firestore(), bucket = admin.storage().bucket();
  const avatar = db.collection('avatars').doc(), owner = 'memory-owner';
  const prefix = 'avatars/' + avatar.id + '/texts/';
  const diary = bucket.file(prefix + 'diary.txt'), survivor = bucket.file(prefix + 'other.txt');
  const legacy = bucket.file('users/' + owner + '/uploads/texts/legacy-' + avatar.id + '.txt');
  const url = file => 'gs://' + bucket.name + '/' + file.name;
  await Promise.all([diary.save('first revision'), survivor.save('independent source'),
    bucket.file(prefix + 'profile.txt').save('public profile fixture'),
    legacy.save('shared legacy source'), db.collection('avatars').doc().set({userId:owner,textFileUrls:[url(legacy)]}),
    avatar.set({userId:owner, textFileUrls:[url(diary),url(survivor),url(legacy)]})]);
  const run = (action, data={}, uid=owner) => manageAvatarMemoryFiles.run({auth:{uid},
    data:{avatarId:avatar.id, action, ...data}});
  const active = avatar.collection('memorySources').doc(memorySourceId(diary.name));
  const uploaded = [], deleted = [];
  let failText = '', failCleanup = false, failRetired = false;
  t.mock.method(PineconeService.prototype, 'memoryNamespace', async () => ({
    upsert:async rows=>uploaded.push(...rows), fetch:async ids=>({records:Object.fromEntries(uploaded.filter(row=>ids.includes(row.id)).map(row=>[row.id,row]))}),
    deleteMany:async()=>{ if (failRetired) throw Error('retired revision unavailable'); },
  }));
  t.mock.method(PineconeService.prototype, 'generateTextEmbeddings', async texts=>{
    if (texts.includes(failText)) throw Error('fixture failure');
    return texts.map(()=>[1,2]);
  });
  const historical = 'avatars-index';
  t.mock.method(Pinecone.prototype, 'listIndexes', async () => ({
    indexes:[{name:historical},{name:'sunriza'},{name:'sunriza26-avatar-data'}],
  }));
  t.mock.method(Pinecone.prototype, 'index', name => ({
    describeIndexStats:async()=>({namespaces:{[owner+'_'+avatar.id]:{recordCount:1}}}),
    namespace:()=>({deleteMany:async filter=>{
      if (failCleanup) throw Error('fixture cleanup unavailable');
      deleted.push({name, filter});
    }}),
  }));

  await assert.rejects(run('syncAll', {}, 'other'), {code:'permission-denied'});
  await run('syncAll');
  const first = (await active.get()).get('revision');
  const initialCount = uploaded.length;
  await run('syncAll');
  assert.equal(uploaded.length, initialCount);
  await diary.save('second revision');
  failText = 'second revision';
  await assert.rejects(run('syncAll'), /fixture failure/);
  assert.equal((await active.get()).get('revision'), first);
  failText = '';
  failRetired = true;
  await assert.rejects(run('syncAll'), /retired revision unavailable/);
  const second = (await active.get()).get('revision');
  assert.notEqual(second, first);
  const hits = uploaded.map(x => ({id:x.id, metadata:x.metadata}));
  hits.push({id:'mixed',metadata:{source:'app',doc_id:'mixed'}},{id:'manual-fact',metadata:{type:'approved_fact'}});
  const visible = await visibleAvatarMemory(owner, avatar.id, hits);
  assert.ok(visible.some(x => x.metadata.text === 'second revision'));
  assert.ok(!visible.some(x => x.metadata.text === 'first revision' || x.id === 'mixed'));
  failCleanup = true;
  await assert.rejects(run('delete',{url:url(diary)}), /fixture cleanup unavailable/);
  assert.ok((await diary.exists())[0]);
  assert.ok((await avatar.get()).get('textFileUrls').includes(url(diary)));
  assert.ok(!(await visibleAvatarMemory(owner,avatar.id,hits)).some(x => x.metadata.file_path === diary.name));
  failCleanup = false;
  assert.deepEqual(await run('delete',{url:url(diary)}),{complete:true});
  assert.deepEqual(await run('delete',{url:url(diary)}),{complete:true});
  assert.deepEqual((await avatar.get()).get('textFileUrls'), [url(survivor),url(legacy)]);
  assert.ok(!(await diary.exists())[0]);
  assert.ok((await survivor.exists())[0]);
  assert.deepEqual(new Set(deleted.map(entry=>entry.name)), new Set([historical,'sunriza','sunriza26-avatar-data']));
  assert.ok(deleted.some(({name,filter}) => name === historical &&
    filter.source_id?.$eq === active.id && [first, second].every(revision => filter.revision.$in.includes(revision))));
  assert.equal((await active.get()).get('cleanup'),undefined);
  const remaining = await visibleAvatarMemory(owner,avatar.id,hits);
  assert.ok(remaining.some(x=>x.id==='manual-fact'));
  assert.ok(remaining.some(x=>x.metadata.file_path===survivor.name));
  await run('delete',{url:url(legacy)});
  assert.deepEqual((await avatar.get()).get('textFileUrls'), [url(survivor)]);
  assert.ok((await legacy.exists())[0]);
  await assert.rejects(run('delete',{url:'gs://'+bucket.name+'/users/not-the-owner/uploads/texts/name.txt'}),
    {code:'failed-precondition'});
});

test('file chunking merges the final overlap once, including Unicode text', () => {
  const text = '🎵'.repeat(2050);
  assert.deepEqual(fileChunks(text, {size:500, overlap:100, minimum:200}), [text]);
});

test('published profile retries failed cleanup without embedding and keeps newer revisions safe', {timeout:20000}, async t => {
  process.env.PINECONE_API_KEY = 'local-fixture';
  const oldIndex = 'fixture-profile-before', nextIndex = 'fixture-profile-after';
  const previousIndex = process.env.PINECONE_INDEX;
  process.env.PINECONE_INDEX = oldIndex;
  t.after(() => {
    if (previousIndex === undefined) delete process.env.PINECONE_INDEX;
    else process.env.PINECONE_INDEX = previousIndex;
  });
  const owner = 'local-profile-owner', avatar = admin.firestore().collection('avatars').doc();
  const file = admin.storage().bucket().file('avatars/'+avatar.id+'/texts/profile.txt');
  const sourceId = memorySourceId(file.name), ledger = avatar.collection('memorySources').doc(sourceId);
  await avatar.set({userId:owner});
  t.after(async () => {
    await Promise.all([file.delete({ignoreNotFound:true}), ledger.delete(), avatar.delete()]);
  });
  const sync = () => manageAvatarMemoryFiles.run({auth:{uid:owner},data:{action:'sync',avatarId:avatar.id}});
  const vectors = new Map(), embedded = [];
  let failRevision, delayRevision, release, entered;
  const started = new Promise(resolve => { entered = resolve; });
  const hold = new Promise(resolve => { release = resolve; });
  t.after(release);
  const namespace = index => ({
    upsert:async rows => {
      for (const row of rows) vectors.set(row.id,{index, ...row.metadata});
    },
    deleteMany:async filter => {
      assert.equal(filter.source_id.$eq,sourceId);
      const revision = filter.revision.$eq;
      if (revision === failRevision) throw Error('fixture delete unavailable');
      if (revision === delayRevision) {
        delayRevision = undefined;
        entered();
        await hold;
      }
      for (const [id,row] of vectors) {
        if (row.index === index && row.revision === revision) vectors.delete(id);
      }
    },
  });
  t.mock.method(PineconeService.prototype,'generateTextEmbeddings',async texts=>{
    embedded.push(...texts);
    return texts.map(()=>[1,2]);
  });
  t.mock.method(PineconeService.prototype,'memoryNamespace',async()=>namespace(process.env.PINECONE_INDEX));
  t.mock.method(Pinecone.prototype,'index',index=>({namespace:scope=>{
    assert.equal(scope,owner+'_'+avatar.id);
    return namespace(index);
  }}));
  await file.save('first profile');
  await sync();
  const first = (await ledger.get()).get('revision');
  process.env.PINECONE_INDEX = nextIndex;
  await file.save('second profile');
  failRevision = first;
  await assert.rejects(sync(), /fixture delete unavailable/);
  const published = await ledger.get(), second = published.get('revision');
  assert.notEqual(second,first);
  assert.equal(published.get('pending'),undefined);
  assert.deepEqual(published.get('cleanup'),[{revision:first,index:oldIndex}]);
  assert.deepEqual(embedded,['first profile','second profile']);

  // The unchanged retry is still deleting the first revision when its original
  // content is published again; it may only acknowledge its own retired UUID.
  failRevision = second;
  delayRevision = first;
  const retry = sync();
  try {
    await started;
    assert.deepEqual(embedded,['first profile','second profile']);
    await file.save('first profile');
    await assert.rejects(sync(), /fixture delete unavailable/);
  } finally {
    release();
    await retry;
  }
  const current = await ledger.get(), third = current.get('revision');
  assert.notEqual(third,first);
  assert.deepEqual(current.get('cleanup'),[{revision:second,index:nextIndex}]);
  assert.ok(vectors.has(third+'-0'));
  failRevision = undefined;
  await sync();
  assert.deepEqual((await ledger.get()).get('cleanup'),[]);
  assert.deepEqual([...vectors.keys()],[third+'-0']);
  assert.deepEqual(embedded,['first profile','second profile','first profile']);
});

test('eight chunks per provider call, durable resume and incremental editor saves', async t => {
  process.env.PINECONE_API_KEY = 'local-fixture';
  const db = admin.firestore(), bucket = admin.storage().bucket();
  const avatar = db.collection('avatars').doc(), owner = 'batch-owner';
  const file = bucket.file('avatars/'+avatar.id+'/texts/notes.txt');
  const other = bucket.file('avatars/'+avatar.id+'/texts/other.txt');
  const url = source => 'gs://'+bucket.name+'/'+source.name;
  const body = {avatarId:avatar.id,action:'syncAll',target_tokens:500,overlap:0,min_chunk_tokens:1};
  const run = extra => manageAvatarMemoryFiles.run({auth:{uid:owner},data:{...body,...extra}});
  const chunks = Array.from({length:20},(_,i)=>String.fromCodePoint(65+i).repeat(2000));
  await file.save(chunks.join(''));
  await other.save('still selected');
  await avatar.set({userId:owner,textFileUrls:[url(file),url(other)]});
  const records = new Map(), embedded = [], uploads = [];
  let interrupt = true;
  t.mock.method(PineconeService.prototype, 'generateTextEmbeddings', async texts=>{
    embedded.push(texts);
    return texts.map(()=>[1,2]);
  });
  t.mock.method(PineconeService.prototype, 'memoryNamespace', async()=>({
    upsert:async rows=>{
      uploads.push(rows.length);
      rows.forEach(row => records.set(row.id,row));
      // Second write reached the provider; the network lost its acknowledgement.
      if (interrupt && uploads.length === 2) throw Error('network interruption');
    },
    fetch:async ids=>({records:Object.fromEntries(ids.filter(id=>records.has(id)).map(id=>[id,records.get(id)]))}),
    deleteMany:async()=>{},
  }));
  await assert.rejects(run({changedUrls:[url(file)]}), /network interruption/);
  const ledger = avatar.collection('memorySources').doc(memorySourceId(file.name));
  assert.equal((await ledger.get()).get('pending.confirmed'), 8);
  assert.equal((await ledger.get()).get('revision'),undefined);
  interrupt=false;
  await run({changedUrls:[]});  // an interrupted editor save repairs pending work
  assert.deepEqual(embedded.map(x=>x.length),[8,8,4,1]);
  assert.deepEqual(uploads,[8,8,4,1]);
  assert.equal(new Set(embedded.flat()).size,21);
  assert.equal((await ledger.get()).get('pending'),undefined);

  // One unmodified source becomes temporarily unavailable. A selective save can
  // process the overwritten file; explicit repair still checks the entire manifest.
  await other.delete();
  await file.save('replacement');
  await run({changedUrls:[url(file)]});
  assert.equal(embedded.at(-1)[0],'replacement');
  await assert.rejects(run({}));
  await other.save('restored');
  const added = bucket.file('avatars/'+avatar.id+'/texts/added.txt');
  await added.save('linked source');
  await avatar.update({textFileUrls:[url(file),url(other),url(added)]});
  await run({changedUrls:[]});
  assert.ok(embedded.flat().includes('linked source'));
});

test('provider batch validates indices and maps out-of-order embeddings to original chunks', async t => {
  process.env.PINECONE_API_KEY='local-fixture';
  process.env.MISTRAL_API_KEY='local-fixture';
  const service = new PineconeService();
  let data = [{index:1,embedding:[2]},{index:0,embedding:[1]}];
  t.mock.method(globalThis,'fetch',async (uri,options)=>{
    assert.deepEqual(JSON.parse(options.body).input,['left','right']);
    return {ok:true,json:async()=>({data})};
  });
  assert.deepEqual((await service.generateTextEmbeddings(['left','right'])).map(v=>v[0]),[1,2]);
  data = [data[0],data[0]];
  await assert.rejects(service.generateTextEmbeddings(['left','right']), /Invalid text embedding/);
});
