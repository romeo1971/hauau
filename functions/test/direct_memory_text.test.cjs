const assert = require('node:assert/strict');
const test = require('node:test');
const {randomUUID} = require('node:crypto');
const {EventEmitter} = require('node:events');
const admin = require('firebase-admin');
const {avatarMemoryInsert} = require('../lib/memoryApi');
const {PineconeService} = require('../lib/pinecone_service');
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
