const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const {Pinecone} = require('@pinecone-database/pinecone');
const {PineconeService} = require('../lib/pinecone_service');
const {manageAvatarMemoryFiles, fileChunks, importSettings} = require('../lib/avatarMemoryFiles');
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
  // Direct/worker imports of this text have different source IDs. Their
  // previous targets are absent from both the file and provider inventories.
  await avatar.collection('memorySources').doc('partial').set({uid:owner,
    pending:{index:'old-fallback',indexes:['old-primary','old-fallback']}});
  await avatar.collection('memorySources').doc('worker').set({uid:owner,index:'old-worker'});
  await avatar.collection('memorySources').doc('foreign').set({uid:'visitor',index:'foreign'});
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
  assert.deepEqual(new Set(deleted.map(entry=>entry.name)), new Set([historical,'sunriza','sunriza26-avatar-data',
    'old-primary','old-fallback','old-worker']));
  for (const index of ['old-primary','old-fallback','old-worker']) {
    assert.ok(deleted.some(({name,filter})=>name===index &&
        filter.$and?.[2]?.$or?.[0]?.file_path?.$eq===diary.name && filter.$and[0].$or[1].raw_generation.$lt>0));
  }
  assert.ok(deleted.some(({name,filter}) => name === historical &&
    filter.source_id?.$eq === active.id && [first, second].every(revision => filter.revision.$in.includes(revision))));
  assert.equal((await active.get()).get('cleanup'),undefined);
  const remaining = await visibleAvatarMemory(owner,avatar.id,hits);
  assert.ok(remaining.some(x=>x.id==='manual-fact'));
  assert.ok(remaining.some(x=>x.metadata.file_path===survivor.name));
  await run('delete',{url:url(legacy)});
  assert.deepEqual((await avatar.get()).get('textFileUrls'), [url(survivor)]);
  assert.ok((await legacy.exists())[0]);
  const old=bucket.file('users/'+owner+'/uploads/texts/old-'+avatar.id+'.txt');
  await old.save('legacy only');
  const legacyProfile=db.collection('users').doc(owner).collection('avatars').doc();
  await legacyProfile.set({userId:owner,id:legacyProfile.id,textFileUrls:[
    'https://firebasestorage.googleapis.com/v0/b/'+bucket.name+'/o/'+encodeURIComponent(old.name)+'?alt=media',
  ]});
  await avatar.update({textFileUrls:[url(survivor),url(old)]});
  await run('delete',{url:url(old)});
  assert.equal((await old.exists())[0],true);
  assert.deepEqual((await avatar.get()).get('textFileUrls'),[url(survivor)]);
  await avatar.collection('documents').doc().set({type:'document',storagePath:survivor.name});
  await run('delete',{url:url(survivor)});
  assert.equal((await survivor.exists())[0],true);
  assert.deepEqual((await avatar.get()).get('textFileUrls'),[]);
  await assert.rejects(run('delete',{url:'gs://'+bucket.name+'/users/not-the-owner/uploads/texts/name.txt'}),
    {code:'failed-precondition'});
});

test('full memory sync moves unchanged FAQ vectors after an index switch without a write event',async t=>{
  process.env.PINECONE_API_KEY='local-fixture';
  const original=process.env.PINECONE_INDEX;
  t.after(()=>{if(original===undefined)delete process.env.PINECONE_INDEX;else process.env.PINECONE_INDEX=original;});
  const avatar=admin.firestore().collection('avatars').doc(),uid='faq-owner',stores=[],removals=[];
  await avatar.set({userId:uid});
  await avatar.collection('preparedAnswers').doc('faq').set({ownerId:uid,question:'Question',answer:'Reply',
    revision:1,scopeKey:'avatar',updatedAt:admin.firestore.Timestamp.now()});
  t.mock.method(PineconeService.prototype,'storeDocumentWithIndex',async(index,id)=>stores.push([index,id]));
  t.mock.method(PineconeService.prototype,'deleteFactVector',async(index,ns,id)=>removals.push([index,ns,id]));
  const run=()=>manageAvatarMemoryFiles.run({auth:{uid},data:{avatarId:avatar.id,action:'syncAll',changedUrls:[]}});
  process.env.PINECONE_INDEX='old';await run();
  process.env.PINECONE_INDEX='new';await run();await run();
  assert.deepEqual(stores,[['old','faq'],['new','faq']]);
  assert.deepEqual(removals,[['old','prepared/v1/'+avatar.id,'faq']]);
});

test('file chunking merges the final overlap once, including Unicode text', () => {
  const text = '🎵'.repeat(2050);
  assert.deepEqual(fileChunks(text, {size:500, overlap:100, minimum:200}), [text]);
  const many='🎵'.repeat(5_000_000);
  const settings=importSettings({target_tokens:500,overlap:200,min_chunk_tokens:1});
  const parts=fileChunks(many,settings);
  assert.ok(parts.length<=5120);
  assert.equal(parts[0].length,4000);
  assert.equal(parts[0]+parts.slice(1).map(value=>value.slice(1600)).join(''),many);
  assert.throws(()=>fileChunks('a'+many,settings),{code:'resource-exhausted'});
  for (const invalid of [{overlap:201},{overlap:500},{size:199},{size:2001},{minimum:501},{minimum:1.5}]) {
    assert.throws(()=>fileChunks('x',{...settings,...invalid}),{code:'invalid-argument'});
  }
});

test('imported profile.txt survives sync, removal and regeneration under a different system path',async t=>{
  process.env.PINECONE_API_KEY='local-fixture';
  const db=admin.firestore(), avatar=db.collection('avatars').doc(), uid='profile-'+avatar.id;
  const bucket=admin.storage().bucket(),prefix=avatar.path+'/texts/';
  const original=bucket.file(prefix+'profile.txt'),generated=bucket.file(prefix+'system/profile.txt');
  const sameName=bucket.file(prefix+'import_12345678901234567890_profile.txt');
  const url=file=>'gs://'+bucket.name+'/'+file.name;
  await Promise.all([db.doc('ownerStorage/'+uid).set({initialized:true}),original.save('diary'),sameName.save('notes'),
    avatar.set({userId:uid,firstName:'A',textFileUrls:[url(sameName)]})]);
  const run=data=>manageAvatarMemoryFiles.run({auth:{uid},data:{avatarId:avatar.id,action:'syncAll',profileDateOffsets:[0,0],...data}});
  const content=async file=>(await file.download())[0].toString();
  const indexed=new Set();
  t.mock.method(PineconeService.prototype,'generateTextEmbeddings',async texts=>texts.map(()=>[1,2]));
  t.mock.method(PineconeService.prototype,'memoryNamespace',async()=>({
    upsert:async rows=>rows.forEach(row=>indexed.add(row.metadata.file_path)),deleteMany:async()=>{},
  }));
  t.mock.method(Pinecone.prototype,'listIndexes',async()=>({indexes:[]}));
  t.mock.method(Pinecone.prototype,'index',()=>({namespace:()=>({deleteMany:async()=>{}})}));
  await run();
  assert.equal(await content(original),'diary');
  assert.equal(await content(generated),'Name: A');
  assert.deepEqual(indexed,new Set([sameName.name,generated.name]));
  await avatar.update({textFileUrls:[url(original),url(sameName)]});
  await run({changedUrls:[url(original)]});
  assert.deepEqual(indexed,new Set([original.name,sameName.name,generated.name]));
  await run({action:'delete',url:url(original)});
  await run({action:'delete',url:url(original)});
  await avatar.update({firstName:'B'});
  await run();
  assert.equal((await original.exists())[0],false);
  assert.equal(await content(generated),'Name: B');
  assert.equal(await content(sameName),'notes');
  assert.deepEqual((await avatar.get()).get('textFileUrls'),[url(sameName)]);
});

test('a late profile upload cannot replace the new text or publish an older revision', {timeout:20000}, async t=>{
  process.env.PINECONE_API_KEY='local-fixture';
  const db=admin.firestore(), avatar=db.collection('avatars').doc(), uid='profile-'+avatar.id;
  const file=admin.storage().bucket().file('avatars/'+avatar.id+'/texts/profile.txt');
  await db.doc('ownerStorage/'+uid).set({initialized:true});
  await avatar.set({userId:uid, firstName:'old', birthDate:Date.UTC(2001,0,1,23)});
  const sync=()=>manageAvatarMemoryFiles.run({auth:{uid},data:{
    avatarId:avatar.id, action:'syncAll', profileDateOffsets:[60,0],
  }});
  const embedded=[];
  t.mock.method(PineconeService.prototype,'generateTextEmbeddings',async texts=>{
    embedded.push(...texts);
    return texts.map(()=>[1,2]);
  });
  t.mock.method(PineconeService.prototype,'memoryNamespace',async()=>({upsert:async()=>{}}));
  const prototype=Object.getPrototypeOf(file), save=prototype.save, metadata=prototype.getMetadata;
  let release, enter;
  const pause=new Promise(resolve=>{release=resolve;});
  const started=new Promise(resolve=>{enter=resolve;});
  t.after(release);
  let first=true;
  t.mock.method(prototype,'getMetadata',async function (...args) {
    if (first && this.name===file.name) {
      first=false;
      enter();
      await pause;
    }
    return metadata.apply(this,args);
  });
  t.mock.method(prototype,'save',async function (bytes,options) {
    assert.ok(options.metadata.metadata.storageToken);
    assert.equal(options.preconditionOpts.ifGenerationMatch,0);
    assert.ok(bytes.toString().startsWith('Name: new'));
    return save.call(this,bytes,options);
  });
  const old=sync();
  await Promise.race([started,old]);
  await avatar.update({firstName:'new'});
  try {await sync();} finally {release();}
  await assert.rejects(old,{code:'aborted'});
  const expected='Name: new\nGeburtsdatum: 02.01.2001';
  assert.equal((await file.download())[0].toString(),expected);
  await sync();
  assert.deepEqual(embedded,[expected]);
  assert.equal((await avatar.collection('imports').get()).size,0);
});

test('a concurrent transfer cannot start while the prior profile is in flight, then retries cleanly',async t=>{
  process.env.PINECONE_API_KEY='local-fixture';
  const db=admin.firestore(), avatar=db.collection('avatars').doc(), uid='profile-'+avatar.id;
  const file=admin.storage().bucket().file('avatars/'+avatar.id+'/texts/profile.txt');
  await db.doc('ownerStorage/'+uid).set({initialized:true});
  await avatar.set({userId:uid, firstName:'old'});
  const sync=()=>manageAvatarMemoryFiles.run({auth:{uid},data:{
    avatarId:avatar.id, action:'syncAll', profileDateOffsets:[0,0],
  }});
  const embedded=[];
  t.mock.method(PineconeService.prototype,'generateTextEmbeddings',async texts=>{
    embedded.push(...texts);
    return texts.map(()=>[1,2]);
  });
  t.mock.method(PineconeService.prototype,'memoryNamespace',async()=>({upsert:async()=>{}}));
  const prototype=Object.getPrototypeOf(file), save=prototype.save;
  t.mock.method(prototype,'save',async function(bytes,options) {
    if (bytes.toString()==='Name: old') {
      await avatar.update({firstName:'new'});
      await assert.rejects(sync(),{code:'aborted'});
    } else assert.notEqual(options.preconditionOpts.ifGenerationMatch,0);
    return save.call(this,bytes,options);
  });
  await assert.rejects(sync(),{code:'aborted'});
  await sync();
  assert.equal((await file.download())[0].toString(),'Name: new');
  assert.deepEqual(embedded,['Name: new']);
  assert.equal((await avatar.collection('imports').get()).size,0);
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

test('mixed text files finish independently, extract RTF and identify only the failed source',async t=>{
  process.env.PINECONE_API_KEY='local-fixture';
  const avatar=admin.firestore().collection('avatars').doc(), bucket=admin.storage().bucket(), owner='mixed-owner';
  const file=name=>bucket.file(avatar.path+'/texts/import_01234567890123456789_'+name);
  const url=f=>'gs://'+bucket.name+'/'+f.name;
  const bad=file('bad.txt'), ansi=file('old.md.txt'), rtf=file('report.rtf.txt'), plain=file('simple.txt');
  await Promise.all([bad.save(Buffer.from([0,24,0,254])),ansi.save(Buffer.from('Grüße','latin1')),
    rtf.save("{\\rtf1\\ansi\\ansicpg1252{\\fonttbl{\\f0 Arial;}}{\\*\\generator private;}Hallo \\b Welt\\b0\\par \\'e4\\u246?\\u252? {\\v geheim}}"),
    plain.save('after invalid file'),avatar.set({userId:owner,textFileUrls:[bad,ansi,rtf,plain].map(url)})]);
  const run=()=>manageAvatarMemoryFiles.run({auth:{uid:owner},data:{avatarId:avatar.id,action:'syncAll',changedUrls:[]}});
  const texts=[];
  t.mock.method(PineconeService.prototype,'memoryNamespace',async()=>({upsert:async()=>{},deleteMany:async()=>{}}));
  t.mock.method(PineconeService.prototype,'generateTextEmbeddings',async input=>{
    texts.push(...input);
    return input.map(()=>[1,2]);
  });
  for(let i=0;i<2;i++) await assert.rejects(run(),error=>{
    assert.equal(error.code,'invalid-argument');
    assert.deepEqual(error.details,{reason:'text-import',files:['bad.txt']});
    return true;
  });
  assert.deepEqual(texts,['Grüße','Hallo Welt\näöü','after invalid file']);
  await bad.save('fixed');
  await run();
  assert.deepEqual(texts,['Grüße','Hallo Welt\näöü','after invalid file','fixed']);
});

test('deleting a mixed source confirms removal separately from an interrupted rebuild and retries only missing files',async t=>{
  process.env.PINECONE_API_KEY='local-fixture';
  const avatar=admin.firestore().collection('avatars').doc(),bucket=admin.storage().bucket(),owner='legacy-owner';
  const url=file=>'gs://'+bucket.name+'/'+file.name;
  const [removed,invalid,valid]=['removed','broken','kept'].map(name=>bucket.file(avatar.path+'/texts/'+name+'.txt'));
  await Promise.all([removed.save('remove'),invalid.save(Buffer.from([0,24,0,254])),valid.save('preserve'),
    avatar.set({userId:owner,textFileUrls:[removed,invalid,valid].map(url)})]);
  const run=data=>manageAvatarMemoryFiles.run({auth:{uid:owner},data:{avatarId:avatar.id,...data}});
  const texts=[];
  t.mock.method(PineconeService.prototype,'memoryNamespace',async()=>({upsert:async()=>{},deleteMany:async()=>{}}));
  t.mock.method(PineconeService.prototype,'generateTextEmbeddings',async batch=>{texts.push(...batch);return batch.map(()=>[1,2]);});
  t.mock.method(Pinecone.prototype,'listIndexes',async()=>({indexes:[]}));
  t.mock.method(Pinecone.prototype,'index',()=>({namespace:()=>({deleteMany:async()=>{}})}));
  const remove=()=>run({action:'delete',url:url(removed)});
  assert.deepEqual(await remove(),{complete:false,removed:true,reason:'text-import',files:['broken.txt']});
  assert.equal((await removed.exists())[0],false);
  assert.deepEqual((await avatar.get()).get('textFileUrls'),[invalid,valid].map(url));
  assert.deepEqual(texts,['preserve']);
  assert.equal((await remove()).complete,false);
  await invalid.save('repaired');
  assert.deepEqual(await run({action:'syncAll',changedUrls:[]}),{complete:true});
  assert.deepEqual(texts,['preserve','repaired']);
  assert.deepEqual(await remove(),{complete:true});
});

test('interrupted import survives an index change until every displaced fragment is removed', async t=>{
  process.env.PINECONE_API_KEY='local-fixture';
  const configured=process.env.PINECONE_INDEX, old='before-abort', next='after-abort';
  t.after(()=>{if(configured===undefined) delete process.env.PINECONE_INDEX; else process.env.PINECONE_INDEX=configured;});
  const avatar=admin.firestore().collection('avatars').doc(), bucket=admin.storage().bucket(), owner='partial-owner';
  const file=bucket.file(avatar.path+'/texts/story.txt');
  const companion=bucket.file('users/'+owner+'/uploads/texts/story.txt');
  const url=f=>'gs://'+bucket.name+'/'+f.name;
  await Promise.all([file.save('x'.repeat(32000)),companion.save('keep'),
    avatar.set({userId:owner,textFileUrls:[url(file),url(companion)]})]);
  const run=data=>manageAvatarMemoryFiles.run({auth:{uid:owner},data:{avatarId:avatar.id,action:'syncAll',...data}});
  const records=new Map(), id=memorySourceId(file.name), source=avatar.collection('memorySources').doc(id);
  let batch=0, cleanupFails=true;
  const namespace=index=>({
    upsert:async rows=>{for(const row of rows) records.set(row.id,{...row.metadata,index});},
    deleteMany:async filter=>{
      if(cleanupFails) throw Error('cleanup interrupted');
      const source=filter.source_id?.$eq ?? filter.$and?.[0]?.source_id?.$eq;
      if(!source) return;
      const cutoff=filter.$and?.[1]?.$or?.[1]?.managed_epoch?.$lt;
      for (const [key,row] of records) if(row.index===index && row.source_id===source &&
          (filter.revision?.$in?.includes(row.revision) || filter.revision?.$eq===row.revision ||
           cutoff!==undefined && (row.managed_epoch===undefined || row.managed_epoch<cutoff))) records.delete(key);
    },
  });
  t.mock.method(PineconeService.prototype,'memoryNamespace',async()=>namespace(process.env.PINECONE_INDEX));
  t.mock.method(PineconeService.prototype,'generateTextEmbeddings',async texts=>{
    if(++batch===2) throw Error('provider interrupted');
    return texts.map(()=>[1,2]);
  });
  let invalidInventory=false;
  t.mock.method(Pinecone.prototype,'listIndexes',async()=>invalidInventory?{}:{indexes:[{name:next}]});
  t.mock.method(Pinecone.prototype,'index',index=>({namespace:()=>namespace(index),
    describeIndexStats:async()=>({namespaces:{[owner+'_'+avatar.id]:{recordCount:1}}})}));
  process.env.PINECONE_INDEX=old;
  await assert.rejects(run({target_tokens:500}),/provider interrupted/);
  const pending=(await source.get()).get('pending');
  assert.equal(pending.confirmed,8);
  assert.equal(records.size,8);
  process.env.PINECONE_INDEX=next;
  await assert.rejects(run({target_tokens:750}),/cleanup interrupted/);
  assert.deepEqual((await source.get()).get('cleanup'),[{index:old,revision:pending.revision}]);
  records.set('forgotten',{source_id:id,index:old,revision:'untracked'});
  records.set('future',{source_id:id,index:next,managed_epoch:99,revision:'later'});
  const remove=()=>run({action:'delete',url:url(file)});
  invalidInventory=true;
  await assert.rejects(remove(),/Memory index list incomplete/);
  assert.equal((await source.get()).get('removalComplete'),false);
  assert.equal((await file.exists())[0],true);
  invalidInventory=false;
  await assert.rejects(remove(),/cleanup interrupted/);
  cleanupFails=false;
  await remove();
  assert.equal([...records.values()].filter(r=>r.source_id===id).length,1);
  assert.ok(records.has('future'));
  assert.ok([...records.values()].some(r=>r.file_path===companion.name));
  assert.equal((await companion.exists())[0],true);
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
