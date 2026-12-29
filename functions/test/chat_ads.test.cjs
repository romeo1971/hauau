const {test} = require('node:test');
const assert = require('node:assert/strict');
const {reserveChatAd, reportDisplayedChatAd} = require('../lib/chatAdProvider');

test('the published profile contains the short bio and keeps targeting fields private', () => {
  const {projectPublicAvatar} = require('../lib/publicAvatarDirectory');
  const data = {isPublic:true, shortBio:'Eine Fotografin aus Berlin.', chatAdTopics:{sport:'Tennis'}};
  const published = projectPublicAvatar('fixture', data);
  assert.equal(published.shortBio, data.shortBio);
  assert.equal('chatAdTopics' in published, false);
  assert.equal(projectPublicAvatar('fixture', {...data, isPublic:false}), null);
  assert.equal('shortBio' in projectPublicAvatar('fixture', {...data, shortBio:''}), false);
});

function mockKey(t, name, value = 'local-fixture') {
  const prior = process.env[name];
  process.env[name] = value;
  t.after(() => {
    if (prior === undefined) delete process.env[name];
    else process.env[name] = prior;
  });
}

test('the bid preserves the exact question and reply, and only a displayed ad sends an impression', async t => {
  const bids = [], displays = [];
  const ad = {headline:'Golf', cta:'Open', description:'Equipment', clickUrl:'https://example.invalid/ad', trackingId:'reserved'};
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = JSON.parse(init.body);
    assert.equal(init.headers.Authorization,'Bearer fixture');
    if (url === 'https://api.tryagentads.com/v1/events') { displays.push(body); return new Response(); }
    assert.equal(url,'https://api.tryagentads.com/v1/bid');
    bids.push(body);
    return Response.json({filled:true,ad});
  });
  const context = {query:'Welche Golfschläger kaufen?', response:'  **Driver** oder Eisen?\n' + 'Probier einen Schläger aus. '.repeat(24)};
  const result = await reserveChatAd('fixture',context,'opaque');
  assert.equal(result.creative.headline,'Golf');
  assert.equal(result.trackingId,'reserved');
  assert.equal(bids.length,1);
  assert.equal(bids[0].query,context.query);
  assert.equal(bids[0].response,context.response);
  assert.equal(bids[0].format,'suffix');
  assert.equal(bids[0].context.responseLength,bids[0].response.length);
  assert.equal(displays.length,0);
  await reportDisplayedChatAd('fixture',result.trackingId);
  assert.deepEqual(displays,[{type:'impression',trackingId:'reserved'}]);
  fetch.mock.mockImplementation(async () => Response.json({filled:true,ad:{...ad,trackingId:undefined}}));
  assert.equal((await reserveChatAd('fixture',context,'opaque')).trackingId,null);
  fetch.mock.mockImplementation(async () => Response.json({filled:true,ad:{...ad,clickUrl:'javascript:invalid'}}));
  assert.equal((await reserveChatAd('fixture',context,'opaque')).creative,undefined);
  fetch.mock.mockImplementation(async () => new Response('',{status:403}));
  await assert.rejects(reportDisplayedChatAd('fixture','reserved'));
});


test('timeouts, network, HTTP and malformed responses are distinguishable from explicit no-fill', async t => {
  const context = {query:'q',response:'a'};
  const reserve = () => reserveChatAd('fixture', context, 'opaque');
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('', {status:403}));
  await assert.rejects(reserve, {kind:'http', httpStatus:403});
  for (const payload of [null, {}, [], {error:'wrong envelope'}, {filled:'false'}]) {
    fetch.mock.mockImplementation(async () => Response.json(payload));
    await assert.rejects(reserve, {kind:'invalidResponse', httpStatus:200});
  }
  fetch.mock.mockImplementation(async () => new Response('<html>'));
  await assert.rejects(reserve, {kind:'invalidResponse', httpStatus:200});
  fetch.mock.mockImplementation(async () => { throw new DOMException('timed out', 'TimeoutError'); });
  await assert.rejects(reserve, {kind:'timeout'});
  fetch.mock.mockImplementation(async () => { throw new TypeError('offline'); });
  await assert.rejects(reserve, {kind:'network'});
});

test('real-turn gate, duplicate callbacks and monthly statement reconciliation', {
  skip: !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || ''),
}, async t => {
  const admin = require('firebase-admin');
  const {randomUUID} = require('node:crypto');
  const {beginChatTurn} = require('../lib/chatTurn');
  const {chatAdPlacement, chatAdReport, reconcileChatAdReport} = require('../lib/chatAds');
  const app = admin.initializeApp({projectId:'demo-hauau-ad-report'});
  t.after(() => app.delete());
  const db = app.firestore(), uid = randomUUID(), avatarId = randomUUID(), turnId = randomUUID();
  const auth = {uid}, data = {avatarId, turnId, action:'reserve', session:randomUUID()};
  const run = (extra = {}, user = auth) => chatAdPlacement.run({auth:user, data:{...data, ...extra}});
  mockKey(t,'AGENTADS_PUBLISHER_KEY');
  mockKey(t,'HAUAU_AGENTADS_ENABLED','true');
  mockKey(t,'FUNCTIONS_EMULATOR','false');
  const bids = [], displays = [];
  let nextBid;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = JSON.parse(init.body);
    if (url.endsWith('/v1/events')) { displays.push(body); return {ok:true}; }
    assert.equal(new URL(url).pathname, '/v1/bid');
    bids.push(body);
    if (nextBid) return nextBid;
    return Response.json({filled:true, ad:{headline:'Example', description:'', cta:'Open',
      clickUrl:'https://example.invalid/', trackingId:turnId}});
  });
  const chat = db.collection('avatarUserChats').doc(uid + '_' + avatarId);
  const avatar=db.collection('avatars').doc(avatarId);
  await avatar.set({userId:uid,isPublic:true,chatAdTopics:{sport:'Tennis'}});
  await db.doc('ownerStorage/'+uid).set({plan:'month',paidUntil:Date.now()+86400000});
  async function completeCircle(id){
    const circle=avatar.collection('circles').doc(id);
    await circle.set({active:true,revision:'v1',title:'Circle',ownerId:uid,posts:[{title:'Post',caption:''}]});
    await circle.collection('members').doc(uid).set({revision:'v1',next:1,answers:0});
  }
  await completeCircle('first');
  await db.collection('avatars').doc(randomUUID()).set({userId:uid, chatAdTopics:{sport:'Volleyball'}});
  assert.deepEqual(await run(), {});
  const question = 'Welche Golfschläger kaufen?';
  const answer = 'Für den Einstieg empfehle ich ein **Eisen-Set** und einen Putter.';
  const turn = await beginChatTurn(chat, uid, avatarId, turnId, question,'first','v1');
  assert.deepEqual(await run(), {});
  await turn.finish(answer, [], 1, false);
  assert.deepEqual(await run({}, {uid:'different-user'}), {});
  const period = new Date().toISOString().slice(0,7);
  const before = await chatAdReport(period);
  const responses = await Promise.all([run(), run()]);
  const ticket = responses.find(r => r.ticket)?.ticket;
  assert.ok(ticket);
  assert.equal(bids.length, 1);
  assert.equal(bids[0].query, question);
  assert.equal(bids[0].response, answer);
  assert.equal(displays.length, 0);
  await run({action:'displayed', ticket:'f'.repeat(36)});
  assert.equal(displays.length, 0);
  await Promise.all([run({action:'displayed', ticket}),run({action:'displayed', ticket})]);
  assert.equal(displays.length, 1);
  const after = await chatAdReport(period);
  for (const metric of ['requests','delivered','displayed']) assert.equal(after[metric]-before[metric], 1);
  assert.deepEqual(before.statement, after.statement);
  for (const [response, status, expected] of [
    [Response.json({filled:false, requestId:'known-request'}), 'noFill', {providerRequestId:'known-request',providerHttpStatus:200,providerFilled:false}],
    [Response.json({}), 'unconfirmed', {bidError:'invalidResponse', providerHttpStatus:200}],
    [new Response('', {status:401}), 'unconfirmed', {bidError:'http', providerHttpStatus:401}],
  ]) {
    const nextId = randomUUID();
    const nextTurn = await beginChatTurn(chat, uid, avatarId, nextId, 'Hallo','first','v1');
    await nextTurn.finish('Hallo', [], 1, false);
    nextBid = response;
    assert.deepEqual(await run({turnId:nextId}), {});
    const {mediaKey} = require('../lib/mediaPricing');
    const row = await db.collection('agentAdsMonths').doc(period).collection('turns')
      .doc(mediaKey([uid, avatarId, nextId])).get();
    assert.equal(row.get('bidStatus'), status);
    assert.equal(row.get('delivered'), false);
    assert.equal(row.get('displayed'), false);
    assert.equal(row.get('providerAttempted'), true);
    for (const [field, value] of Object.entries(expected)) assert.equal(row.get(field), value);
  }
  nextBid = undefined;
  const lastId = randomUUID();
  const last = await beginChatTurn(chat, uid, avatarId, lastId, question, 'first', 'v1');
  await last.finish(answer, [], 1, false);
  const first = avatar.collection('circles').doc('first');
  const revocations = [
    [first, {active:false}],
    [first, {revision:'v2'}],
    [first.collection('members').doc(uid), {next:0}],
    [avatar.collection('avatarMembers').doc(uid), {blocked:true}],
    [db.doc('ownerStorage/'+uid), {paidUntil:0}],
    [db.doc('creditPackageOrders/'+uid), {deletionUntil:Date.now()+60_000}],
    [db.doc('accountErasures/'+uid), {pending:true}],
  ];
  async function checkRevoked(extra) {
    const attempts = [bids.length, displays.length];
    for (const [ref, patch] of revocations) {
      const old = await ref.get();
      await ref.set(patch, {merge:true});
      assert.deepEqual(await run({turnId:lastId,...extra}), {});
      assert.deepEqual([bids.length, displays.length], attempts, ref.path);
      if (old.exists) await ref.set(old.data());
      else await ref.delete();
    }
  }
  await checkRevoked({});
  const fifth = await run({turnId:lastId});
  assert.ok(fifth.ticket);
  const impression = {action:'displayed',ticket:fifth.ticket};
  await checkRevoked(impression);
  await run({turnId:lastId,...impression});
  assert.equal(displays.length, 2);
  const requestsBefore = (await chatAdReport(period)).requests;
  const bidCount = bids.length;
  await completeCircle('second');
  for (const change of ['editReply','removeReply','revokeAvatar']) {
    const id = randomUUID();
    const turn = await beginChatTurn(chat,uid,avatarId,id,question,'second','v1');
    await turn.finish(answer,[],1,false);
    const reply = chat.collection('messages').doc('a-' + id);
    if (change === 'editReply') await reply.update({content:'Manually edited answer'});
    if (change === 'removeReply') await reply.delete();
    if (change === 'revokeAvatar') await db.collection('avatars').doc(avatarId).update({deleting:true});
    assert.deepEqual(await run({turnId:id}),{});
  }
  assert.equal(bids.length,bidCount);
  assert.equal((await chatAdReport(period)).requests,requestsBefore);
  const statement = {period:'2000-01', micros:0, reference:'Local fixture', revision:0};
  await reconcileChatAdReport(uid, statement);
  await reconcileChatAdReport(uid, statement);
  const report = await chatAdReport(statement.period);
  assert.equal(report.statement.micros, 0);
  assert.equal(report.statement.revision, 1);
  await assert.rejects(reconcileChatAdReport(uid, {...statement, micros:1234}), {code:'aborted'});
  await reconcileChatAdReport(uid, {...statement, micros:1234, revision:1});
  assert.equal((await chatAdReport(statement.period)).statement.micros, 1234);
});
