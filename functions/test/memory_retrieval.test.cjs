const test = require('node:test');
const assert = require('node:assert/strict');
const {PineconeService} = require('../lib/pinecone_service');
const visibility = require('../lib/memorySourceVisibility');

test('missing index and optional query failure emit sanitized warnings without losing legacy hits', async t => {
  const service = Object.create(PineconeService.prototype);
  service.indexName = 'primary';
  const warnings = [];
  t.mock.method(console, 'warn', (...args) => warnings.push(args.join(' ')));
  t.mock.method(visibility, 'visibleAvatarMemory', async (_, __, rows) => rows);
  service.indexNames = async () => new Set(['primary-u-a',process.env.PINECONE_GLOBAL_INDEX || 'sunriza26-avatar-data']);
  service.generateTextEmbedding = async () => [1];
  service.queryNamespace = async (name, ns) => {
    if (ns === 'global') throw Error('private error');
    return name === 'primary-u-a' ? [{id:'legacy'}] : [];
  };
  assert.deepEqual(await service.searchChatContext('text','u','a'), [[{id:'legacy'}],[]]);
  assert.deepEqual(warnings.sort(), ['Memory search partial: index not found',
    'Memory search partial: shared query unavailable']);
});

test('only visible chunks occupy a slot, regardless of vector ID or index', async t => {
  const service = Object.create(PineconeService.prototype);
  service.indexName = 'primary';
  t.mock.method(visibility, 'visibleAvatarMemory', async (_, __, rows) =>
    rows.filter(row => row.id !== 'revoked'));
  const row = (id,score,chunk_index) => ({id,score,metadata:{doc_id:'doc',chunk_index}});
  service.queryNamespace = async name => name === 'primary'
    ? [row('revoked',1,0),row('best',.9,0)] : [row('copy',.8,0),row('next',.7,1)];
  const names = new Set(['primary','primary-u-a']);
  const found = await service.personalMemory(names,'u','a',[1],2);
  assert.deepEqual(found.map(r => r.id), ['best','next']);
  service.indexNames = async () => names;
  service.generateTextEmbedding = async () => [1];
  service.queryNamespace = async name => {
    if (name === 'primary') throw Error('provider unavailable');
    return [];
  };
  await assert.rejects(service.searchChatContext('text','u','a'), {code:'unavailable'});
  service.queryNamespace = async () => [];
  assert.deepEqual(await service.searchChatContext('text','u','a'), [[],[]]);
});
