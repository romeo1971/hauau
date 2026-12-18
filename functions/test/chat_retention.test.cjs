const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const {Pinecone} = require('@pinecone-database/pinecone');
const {randomUUID} = require('node:crypto');
assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^127\.0\.0\.1:\d+$/);
const app = admin.initializeApp({projectId:'demo-hauau-audit'});
after(() => app.delete());
const {removeChatMessageMemory} = require('../lib/avatarChat');
const {updateAvatarFact} = require('../lib/factReview');
const {visibleAvatarMemory} = require('../lib/memorySourceVisibility');
const {RAGService} = require('../lib/rag_service');

test('message deletion is source-bound, retryable and safe after a new conversation', async t => {
  const db = app.firestore(), uid = randomUUID(), aid = randomUUID(), id = 'u-' + randomUUID();
  const chat = db.doc('avatarUserChats/' + uid + '_' + aid);
  const source = chat.collection('messages').doc(id);
  const owner = db.doc('avatars/' + aid);
  const days = db.collection('users/' + uid + '/avatars/' + aid + '/dailySummaries');
  const queue = db.collection('avatarFactsQueue');
  const pending = queue.doc(), confirmed = queue.doc(), other = queue.doc();
  const key = process.env.PINECONE_API_KEY;
  process.env.PINECONE_API_KEY = 'fixture';
  t.after(async () => {
    if (key === undefined) delete process.env.PINECONE_API_KEY;
    else process.env.PINECONE_API_KEY = key;
    await Promise.all([db.recursiveDelete(chat), owner.delete(), db.recursiveDelete(days),
      pending.delete(), confirmed.delete(), other.delete()]);
  });
  const identity = {user_id:uid, avatar_id:aid};
  const fact = {...identity, fact_text:'fixture', source_message_id:id, source_chat_id:chat.id, status:'pending'};
  const message = {...identity, sender:'user', content:'fixture', message_id:id};
  await Promise.all([owner.set({userId:uid}), chat.set({userId:uid, avatarId:aid, nameSource:id}),
    source.set(message), pending.set(fact), confirmed.set({...fact,status:'approved'}),
    other.set({...fact,source_chat_id:'other'})]);
  const old = await source.get();
  await days.doc('20261212').set({source_message_ids:[id],source_created:[old.createTime]});
  await source.delete();
  const run = () => removeChatMessageMemory.run({data:old, params:{chatId:chat.id,messageId:id}});
  await assert.rejects(updateAvatarFact.run({auth:{uid}, data:{avatar_id:aid, fact_id:pending.id,
    new_status:'approved'}}), {code:'failed-precondition'});
  const base = process.env.PINECONE_INDEX || 'avatars-index';
  const filters = [];
  t.mock.method(Pinecone.prototype, 'listIndexes', async () => ({indexes:[{name:base},{name:'unrelated'}]}));
  t.mock.method(Pinecone.prototype, 'index', name => ({namespace:ns => ({deleteMany:async filter => {
    assert.equal(name,base);
    assert.equal(ns,chat.id);
    filters.push(filter);
    if (filters.length === 1) throw Error('fixture retry');
  }})}));
  await assert.rejects(run(), /fixture retry/);
  assert.equal((await chat.get()).get('nameSource'),undefined);
  assert.equal((await days.doc('20261212').get()).exists,false);
  assert.equal((await pending.get()).exists,false);
  assert.equal((await confirmed.get()).get('status'),'approved');
  assert.equal((await other.get()).exists,true);
  await chat.update({nameSource:'newer'});
  await days.doc('20261212').set({source_message_ids:['newer']});
  await run();
  assert.equal((await chat.get()).get('nameSource'),'newer');
  assert.equal((await days.doc('20261212').get()).exists,true);
  assert.equal(filters.length,2);
  assert.deepEqual(filters[1],filters[0]);
  const [user, avatar, kinds] = filters[0].$and;
  assert.deepEqual([user, avatar],[{user_id:{$eq:uid}}, {avatar_id:{$eq:aid}}]);
  assert.deepEqual(kinds.$or[0].$and[1].$or,[{question_id:{$eq:id}}, {reply_id:{$eq:id}}]);
  assert.deepEqual(kinds.$or[1].$and[1],{source_message_ids:{$in:[id]}});
  await source.set(message);
  await chat.update({nameSource:id});
  await run();
  assert.equal((await chat.get()).get('nameSource'),id);
  assert.equal(filters.length,2);
  // A legacy user-owned row is deletable without an avatar_id. A mismatch
  // on the protected parent must never redirect cleanup to a different chat.
  await source.set({sender:'user',user_id:uid,content:'legacy'});
  const legacy = await source.get();
  await days.doc('20261212').set({source_message_ids:[id],source_created:[legacy.createTime]});
  await source.delete();
  const legacyEvent = () => removeChatMessageMemory.run({data:legacy, params:{chatId:chat.id,messageId:id}});
  await chat.update({userId:'other'});
  await legacyEvent();
  assert.equal(filters.length,2);
  assert.equal((await days.doc('20261212').get()).exists,true);
  await chat.update({userId:uid});
  await legacyEvent();
  assert.equal(filters.length,3);
  assert.deepEqual(filters[2], filters[0]);
  assert.equal((await days.doc('20261212').get()).exists,false);
  assert.equal((await chat.get()).get('nameSource'),undefined);
});

test('private profile files and revoked or user-scoped facts cannot enter a visitor prompt', async t => {
  const db = app.firestore(), uid = randomUUID(), avatar = db.collection('avatars').doc();
  const row = db.collection('avatarFactsQueue').doc();
  t.after(() => Promise.all([avatar.delete(),row.delete()]));
  const identity = {user_id:uid,avatar_id:avatar.id};
  await avatar.set({userId:uid});
  await row.set({...identity,status:'approved',scope:'user',fact_text:'fixture'});
  const profile = {metadata:{source:'profile',text:'private'}};
  const fact = {metadata:{...identity,type:'approved_fact',fact_id:row.id,text:'fixture'}};
  const hits = [profile, fact, {metadata:{type:'chat_conversation',text:'old'}},
    {metadata:{type:'user_daily_summary',text:'old'}}];
  const visible = viewer => visibleAvatarMemory(viewer,avatar.id,hits);
  assert.deepEqual(await visible(uid),[profile,fact]);
  assert.deepEqual(await visible('guest'),[]);
  await row.update({scope:'avatar'});
  assert.deepEqual(await visible('guest'),[fact]);
  await row.update({status:'deleted'});
  // Revoking this fact leaves the owner's independent profile intact.
  assert.deepEqual(await visible(uid),[profile]);
  assert.deepEqual(await visible('guest'),[]);
  await avatar.update({deleting:true});
  assert.deepEqual(await visible(uid),[]);
});

test('a removal while classifying a question prevents the answer request', async t => {
  const key = process.env.MISTRAL_API_KEY;
  process.env.MISTRAL_API_KEY = 'fixture';
  t.after(() => {
    if (key === undefined) delete process.env.MISTRAL_API_KEY;
    else process.env.MISTRAL_API_KEY = key;
  });
  const rag = Object.create(RAGService.prototype);
  rag.pineconeService = {searchChatContext: async () => [[],[]]};
  let requests = 0;
  t.mock.method(globalThis,'fetch',async () => {
    requests++;
    return Response.json({choices:[{message:{content:'1'}}]});
  });
  await assert.rejects(rag.generateAvatarResponse({query:'fixture', userId:'fixture',
    requireQuestion:async () => {throw Error('removed');}}), /removed/);
  assert.equal(requests,1);
});
