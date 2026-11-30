const test = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {beginChatTurn} = require('../lib/chatTurn');
const {PineconeService} = require('../lib/pinecone_service');
const {RAGService} = require('../lib/rag_service');

test('simultaneous chat claims, replay, highlights, expired lease and access revocation', {
  skip: !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || ''),
}, async () => {
  const {Firestore} = require('@google-cloud/firestore');
  const db = new Firestore({projectId:'demo-hauau-audit'});
  const id = randomUUID();
  const uid = 'chat-owner-' + id;
  const aid = 'chat-avatar-' + id;
  const avatar = db.doc('avatars/' + aid);
  const chat = db.doc('avatarUserChats/' + uid + '_' + aid);
  const receipt = chat.collection('turns').doc(id);
  const question = chat.collection('messages').doc('u-' + id);
  const answer = chat.collection('messages').doc('a-' + id);
  const start = (message = 'synthetische Frage') => beginChatTurn(chat, uid, aid, id, message);
  try {
    await avatar.set({userId:uid});
    const claims = await Promise.allSettled([start(), start()]);
    const winner = claims.find(result => result.status === 'fulfilled').value;
    assert.equal(claims.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(claims.find(result => result.status === 'rejected').reason.status, 202);
    await assert.rejects(start('andere Frage'), {status:409});
    await question.update({icon:'heart'});
    await receipt.update({leaseUntil:0});
    const recovered = await start();
    await assert.rejects(winner.finish('stale', [], 0), {status:409});
    await winner.release();
    await assert.rejects(start(), {status:202});
    await recovered.release();
    const retry = await start();
    await retry.finish('Antwort', ['Quelle'], 0.8, true);
    await assert.rejects(start(), {status:202});
    await winner.confirmSpeech('rejected');
    await assert.rejects(start(), {status:202});
    await receipt.update({speechPendingUntil:Date.now()-1});
    assert.equal((await start()).replay.speechStatus,'unknown');
    await retry.confirmSpeech('accepted');
    await retry.confirmSpeech('unknown');
    assert.deepEqual((await start()).replay, {answer:'Antwort',sources:['Quelle'],confidence:0.8,speechStatus:'accepted',speakTriggered:true});
    assert.equal((await question.get()).get('icon'),'heart');
    assert.equal((await chat.collection('messages').get()).size, 2);
    await avatar.update({deleting:true});
    await assert.rejects(start(), {status:403});
    await avatar.update({deleting:false});
    await answer.delete();
    await assert.rejects(start(), {status:410});
  } finally {
    await Promise.all([avatar, chat, receipt, question, answer].map(ref => ref.delete()));
    await db.terminate();
  }
});

test('two independent namespace queries share an embedding and an index list', async () => {
  const service = Object.create(PineconeService.prototype);
  const globalIndex = process.env.PINECONE_GLOBAL_INDEX || 'sunriza26-avatar-data';
  const indexes = new Set(['personal', globalIndex]);
  const vector = [1,2];
  let embeddings = 0, listings = 0;
  const active = [];
  const releases = [];
  service.indexName = 'personal';
  service.indexNames = async () => { listings++; return indexes; };
  service.generateTextEmbedding = async () => { embeddings++; return vector; };
  service.ensureIndexExists = async (index,names) => assert.equal(names,indexes);
  service.queryNamespace = async (index, namespace, values) => {
    assert.equal(values,vector);
    active.push(namespace);
    await new Promise(resolve => releases.push(resolve));
    if (index === globalIndex) throw Error('simulated shared-index outage');
    return [{id:'personal-result'}];
  };
  const pending = service.searchChatContext('test', 'user');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(active.sort(),['global','user']);
  releases.forEach(resolve => resolve());
  assert.deepEqual(await pending, [[{id:'personal-result'}],[]]);
  assert.equal(listings,1);
  assert.equal(embeddings,1);
});

test('an avatar chat only retrieves personal and global knowledge even with file FAQs', async () => {
  const service = Object.create(PineconeService.prototype);
  const globalIndex = process.env.PINECONE_GLOBAL_INDEX || 'sunriza26-avatar-data';
  service.indexName = 'personal';
  service.indexNames = async () => new Set(['personal', globalIndex]);
  service.generateTextEmbedding = async () => [1, 2];
  const queries = [];
  service.personalMemory = async (_, uid, avatarId) => {
    queries.push([uid, avatarId]);
    return [{id:'avatar-memory'}];
  };
  service.queryNamespace = async (index, namespace) => {
    queries.push([index, namespace]);
    return [{id:'shared-memory'}];
  };
  service.preparedMatches = async () => {
    queries.push(['file-faq']);
    return [{id:'landing-page-only'}];
  };
  assert.deepEqual(await service.searchChatContext('Was ist los?', 'owner', 'avatar'),
    [[{id:'avatar-memory'}], [{id:'shared-memory'}]]);
  assert.deepEqual(queries, [['owner','avatar'], [globalIndex,'global']]);
});

test('a chat with empty retrieval sends no queries to a public search service', async t => {
  const service = Object.create(RAGService.prototype);
  service.pineconeService = {searchChatContext:async () => [[],[]]};
  const requests = [];
  t.mock.method(globalThis,'fetch',async url => {
    requests.push(String(url));
    return {ok:true,json:async () => ({choices:[{message:{content:'Antwort'}}]})};
  });
  const original = process.env.MISTRAL_API_KEY;
  process.env.MISTRAL_API_KEY = 'test-fixture';
  try {
    const reply = await service.generateAvatarResponse({query:'synthetische private Frage',userId:'test'});
    assert.equal(reply.response,'Antwort');
    assert.deepEqual(requests,['https://api.mistral.ai/v1/chat/completions']);
  } finally {
    if (original === undefined) delete process.env.MISTRAL_API_KEY;
    else process.env.MISTRAL_API_KEY = original;
  }
});
