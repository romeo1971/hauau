const assert = require('node:assert/strict');
const test = require('node:test');
const {randomUUID} = require('node:crypto');
const {EventEmitter} = require('node:events');
const admin = require('firebase-admin');
const {avatarMemoryInsert} = require('../lib/memoryApi');
const {PineconeService} = require('../lib/pinecone_service');
const {Pinecone} = require('@pinecone-database/pinecone');
const {RAGService} = require('../lib/rag_service');
const {visibleAvatarMemory, memorySourceId} = require('../lib/memorySourceVisibility');

test('the owner can reimport readable text and the real RAG prompt uses its contents', {
  skip: !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || ''),
}, async t => {
  const app = admin.initializeApp({projectId:'demo-hauau-media'});
  t.after(() => app.delete());
  const uid = 'memory-owner', aid = 'direct-' + randomUUID();
  const root = admin.firestore().collection('avatars').doc(aid);
  await root.set({userId:uid});
  process.env.PINECONE_API_KEY = 'fixture';
  process.env.MISTRAL_API_KEY = 'fixture';
  t.mock.method(admin.auth(), 'verifyIdToken', async () => ({uid}));
  const rows = new Map();
  let paid = 0;
  let started, resume;
  const starting = new Promise(resolve => { started = resolve; });
  const pause = new Promise(resolve => { resume = resolve; });
  t.mock.method(PineconeService.prototype, 'memoryNamespace', async () => ({
    upsert: async batch => { for (const row of batch) rows.set(row.id, row); },
  }));
  t.mock.method(PineconeService.prototype, 'generateTextEmbeddings', async batch => {
    paid += batch.length;
    started();
    await pause;
    return batch.map(() => [1]);
  });
  const body = {user_id:uid, avatar_id:aid, source:'insight', file_name:'fixture.txt',
    full_text:'Lighthouse sample. ' + 'long input '.repeat(350)};
  async function post() {
    const res = Object.assign(new EventEmitter(), {getHeader() {}, setHeader() {}, set() {return this;},
      status(code) { this.code = code; return this; }, json(data) { this.data = data; this.emit('finish'); }});
    await avatarMemoryInsert({method:'POST', headers:{}, get:()=>'Bearer fixture', body}, res);
    return res;
  }
  const original=body.full_text;
  body.full_text='a'.repeat(5_000_001);
  assert.equal((await post()).code,413);
  body.full_text=original;
  body.overlap=201;
  assert.equal((await post()).code,400);
  delete body.overlap;
  assert.equal(paid,0);
  const pending = post();
  await starting;
  try {
    const [stage]=(await root.collection('memorySources').where('uid','==',uid).get()).docs;
    assert.deepEqual(stage.get('removeIndexes'),[process.env.PINECONE_INDEX || 'avatars-index']);
    assert.equal(stage.get('revision'),undefined);
    const retry = await post();
    assert.equal(retry.code, 202);
    assert.equal(retry.data.ok, false);
  } finally { resume(); }
  const first = await pending;
  assert.equal(first.code, 200);
  assert.ok(first.data.inserted > 1);
  const visible = () => visibleAvatarMemory(uid, aid, Array.from(rows.values()));
  assert.equal((await visible()).map(row=>row.metadata.text).join(''), body.full_text.trim());
  await root.collection('memorySources').doc('rawFile-name-' + memorySourceId(body.file_name)).set({uid, epoch:3});
  assert.deepEqual(await visible(), []);
  assert.equal((await post()).code, 200);
  assert.ok((await visible()).every(row => row.metadata.raw_generation === 3));
  await post();
  assert.equal(paid, 2*first.data.inserted);
  t.mock.method(PineconeService.prototype, 'searchChatContext', async () => [await visible(), []]);
  const prompts = [];
  t.mock.method(globalThis, 'fetch', async (_url, {body}) => {
    prompts.push(JSON.parse(body).messages);
    return {ok:true, json:async () => ({choices:[{message:{content:'fixture reply'}}]})};
  });
  const result = await new RAGService().generateAvatarResponse({query:'fixture', userId:uid, avatarId:aid});
  assert.equal(result.response, 'fixture reply');
  const [system, user] = prompts.at(-1);
  assert.equal(system.role, 'system');
  assert.doesNotMatch(system.content, /Lighthouse sample/);
  assert.equal(user.role, 'user');
  const data = JSON.parse(user.content);
  assert.match(data.personalMemory, /Lighthouse sample/);
  assert.equal(data.question, 'fixture');
  assert.doesNotMatch(data.generalKnowledge, /Lighthouse sample/);
});

test('direct import scopes progress, publication and delayed cleanup to the actual index', {
  skip: !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || ''),
  timeout: 30000,
}, async t => {
  const app = admin.initializeApp({projectId:'demo-hauau-media'});
  t.after(() => app.delete());
  const previous = process.env.PINECONE_INDEX;
  t.after(() => {
    if (previous === undefined) delete process.env.PINECONE_INDEX;
    else process.env.PINECONE_INDEX = previous;
  });
  process.env.PINECONE_API_KEY = 'fixture';
  const uid = 'memory-owner', root = admin.firestore().collection('avatars').doc();
  await root.set({userId:uid});
  t.mock.method(admin.auth(), 'verifyIdToken', async () => ({uid}));
  const body = {user_id:uid, avatar_id:root.id, source:'insight', file_name:'notes.txt',
    full_text:Array.from({length:10},(_,i)=>String(i).repeat(2000)).join('')};
  const post = async index => {
    process.env.PINECONE_INDEX = index;
    const res = Object.assign(new EventEmitter(), {getHeader(){},setHeader(){},set(){return this;},
      status(code){this.code=code;return this;},json(data){this.data=data;this.emit('finish');}});
    await avatarMemoryInsert({method:'POST',headers:{},get:()=>'Bearer fixture',body},res);
    return res;
  };
  const vectors = new Map(), batches = [];
  let interrupt = true, failCleanup = false, delayed, resume;
  const waiting = new Promise(resolve=>{ delayed=resolve; });
  const pause = new Promise(resolve=>{ resume=resolve; });
  t.after(resume);
  const namespace = index => ({
    upsert:async batch=>{
      batches.push([index,batch.length]);
      if (index==='late') { delayed(); await pause; }
      batch.forEach(row=>vectors.set(index+':'+row.id,{index,...row}));
      if (interrupt && batch.length===2) throw Error('ack lost');
    },
    deleteMany:async filter=>{
      if (failCleanup) throw Error('cleanup unavailable');
      for (const [id,row] of vectors) {
        if (row.index===index && row.metadata.source_id===filter.source_id.$eq &&
            row.metadata.revision===filter.revision.$eq) vectors.delete(id);
      }
    },
  });
  t.mock.method(PineconeService.prototype,'memoryNamespace',async function () {return namespace(this.indexName);});
  t.mock.method(PineconeService.prototype,'generateTextEmbeddings',async batch=>batch.map(()=>[1]));
  t.mock.method(Pinecone.prototype,'index',index=>({namespace:ns=>{
    assert.equal(ns,uid+'_'+root.id);
    return namespace(index);
  }}));
  assert.equal((await post('first')).code,503);
  const [initial]=(await root.collection('memorySources').get()).docs;
  const ledger=initial.ref;
  assert.equal(initial.get('offset'),8);
  assert.equal(initial.get('stagingIndex'),'first');
  assert.deepEqual(await visibleAvatarMemory(uid,root.id,[...vectors.values()]),[]);
  assert.equal((await post('second')).code,503);
  const partial=await ledger.get();
  assert.notEqual(partial.get('staging'),initial.get('staging'));
  assert.deepEqual(partial.get('removeIndexes'),['first','second']);
  interrupt=false;
  failCleanup=true;
  assert.equal((await post('second')).code,503);
  const accepted=await ledger.get();
  assert.equal(accepted.get('revision'),partial.get('staging'));
  assert.equal(accepted.get('index'),'second');
  assert.equal(accepted.get('count'),10);
  assert.deepEqual(accepted.get('cleanup'),[{index:'first',revision:initial.get('staging')}]);
  failCleanup=false;
  assert.equal((await post('second')).code,200);
  assert.deepEqual(batches,[['first',8],['first',2],['second',8],['second',2],['second',2]]);
  assert.equal(vectors.size,10);
  assert.equal((await post('first')).data.index_name,'first');
  assert.equal(vectors.size,10);
  assert.deepEqual(batches.slice(-2),[['first',8],['first',2]]);
  const late = post('late');
  await Promise.race([waiting,late]);
  try {
    assert.equal((await post('other')).code,202);
    await ledger.update({leaseUntil:0});
    assert.equal((await post('other')).code,200);
  } finally { resume(); }
  assert.equal((await late).code,409);
  assert.deepEqual((await ledger.get()).get('removeIndexes'),['first','second','late','other']);
  assert.equal((await root.collection('imports').get()).size,0);
  assert.equal(vectors.size,10);
  assert.ok([...vectors.values()].every(row=>row.index==='other'));
  const visible=await visibleAvatarMemory(uid,root.id,[...vectors.values()]);
  assert.equal(visible.map(row=>row.metadata.text).join(''),body.full_text);
});
