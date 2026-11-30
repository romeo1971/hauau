const {test} = require('node:test');
const assert = require('node:assert/strict');
const {chatAdContext, reserveChatAd, reportDisplayedChatAd} = require('../lib/chatAdProvider');

test('the published profile contains the short bio and keeps targeting fields private', () => {
  const {projectPublicAvatar} = require('../lib/publicAvatarDirectory');
  const data = {isPublic:true, shortBio:'Eine Fotografin aus Berlin.', chatAdTopics:{sport:'Tennis'}};
  const published = projectPublicAvatar('fixture', data);
  assert.equal(published.shortBio, data.shortBio);
  assert.equal('chatAdTopics' in published, false);
  assert.equal(projectPublicAvatar('fixture', {...data, isPublic:false}), null);
  assert.equal('shortBio' in projectPublicAvatar('fixture', {...data, shortBio:''}), false);
});

test('a reservation does not send an impression or disclose the entire conversation', async t => {
  const calls = [];
  const ad = {headline:'Walks', cta:'Open', description:'Outdoors', clickUrl:'https://example.invalid/ad', trackingId:'reserved'};
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({url, body: JSON.parse(init.body), authorization:init.headers.Authorization});
    return {ok:true, json:async () => ({filled:true, ad})};
  });
  const pool = {sport:'Tennis', animal:'Fuchs', future:'Raumfahrt', charity:'Tierheim',
    favorites:['DIY', 'Healthy Food', 'not an option']};
  const reserve = (question, answer, topics) => reserveChatAd('fixture', chatAdContext(question, answer, topics), 'opaque');
  const result = await reserve('Laufschuhe? fan@example.invalid ' + 'x'.repeat(600),
    'Beim Joggen ist die Passform wichtig.', pool);
  assert.equal(result.creative.headline, 'Walks');
  assert.equal(result.trackingId, 'reserved');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.query, 'laufschuhe, Tennis, Fuchs, Raumfahrt, Tierheim, Healthy Food, DIY');
  assert.equal(calls[0].body.format, 'suffix');
  assert.equal(calls[0].authorization, 'Bearer fixture');
  assert.equal(calls[0].body.response, 'laufschuhe');
  assert.match(calls[0].url, /\/v1\/bid$/);
  await reportDisplayedChatAd('fixture', result.trackingId);
  assert.match(calls[1].url, /\/v1\/events$/);
  assert.deepEqual(calls[1].body, {type:'impression', trackingId:'reserved'});
  await reserve('Hallo!', 'Hallo, wie geht es dir?', pool);
  assert.equal(calls[2].body.query, 'Tennis, Fuchs, Raumfahrt, Tierheim, Healthy Food, DIY');
  await reserve('Kennst du Sternkarten?', 'Sternkarten zeigen den Nachthimmel.');
  assert.equal(calls[3].body.query, 'sternkarten');
  fetch.mock.mockImplementation(async () => ({ok:true, json:async () => ({filled:true, ad:{...ad, trackingId:undefined}})}));
  const untracked = await reserve('q','a');
  assert.equal(untracked.creative.headline, ad.headline);
  assert.equal(untracked.trackingId, null);
  fetch.mock.mockImplementation(async () => Response.json({filled:false, requestId:'test-request'}));
  assert.deepEqual(await reserve('q','a'), {delivered:false, providerRequestId:'test-request'});
  fetch.mock.mockImplementation(async () => ({ok:true, json:async () => ({filled:true, ad:{...ad, clickUrl:'javascript:invalid'}})}));
  assert.deepEqual(await reserve('q','a'), {delivered:true});
  fetch.mock.mockImplementation(async () => ({ok:false}));
  await assert.rejects(reportDisplayedChatAd('fixture','reserved'));
});

test('generic turns use the whole avatar pool; a named sport supplements it', () => {
  const pool = {sport:'Golf', animal:'Gorilla', future:'Roboter', charity:'Tierschutz'};
  for (const question of ['sehr cool', 'Hast Du hobies was findest du gut?']) {
    const context = chatAdContext(question, 'Cool, was findest du gut?', pool);
    assert.equal(context.query, 'Golf, Gorilla, Roboter, Tierschutz');
    assert.equal(context.response, context.query);
    assert.equal(context.avatarTopicCount, 4);
    assert.equal(context.chatTopicCount, 0);
  }
  const tennis = chatAdContext('Spielst du Tennis?', 'Das macht Spaß.', pool);
  assert.equal(tennis.query, 'tennis, Golf, Gorilla, Roboter, Tierschutz');
  assert.equal(tennis.response, 'tennis');
  assert.equal(tennis.chatTopicCount, 1);
  assert.equal(chatAdContext('Tennis?', 'Ja.', {sport:'Tennis'}).query, 'Tennis');
  for (const word of ['Golf', 'Gorillas', 'Roboter']) {
    const result = chatAdContext(word + '?', 'Ja!', {sport:'Tennis'});
    assert.equal(result.query, word.toLowerCase() + ', Tennis');
    assert.equal(result.chatTopicCount, 1);
  }
});

test('timeouts, network, HTTP and malformed responses are distinguishable from explicit no-fill', async t => {
  const context = chatAdContext('q', 'a');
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
  const bids = [], displays = [];
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = JSON.parse(init.body);
    if (url.endsWith('/v1/events')) { displays.push(body); return {ok:true}; }
    assert.equal(new URL(url).pathname, '/v1/bid');
    bids.push(body);
    return {ok:true, json:async () => ({filled:true, ad:{headline:'Example', description:'', cta:'Open',
      clickUrl:'https://example.invalid/', trackingId:turnId}})};
  });
  process.env.AGENTADS_PUBLISHER_KEY = 'local-fixture';
  const chat = db.collection('avatarUserChats').doc(uid + '_' + avatarId);
  await db.collection('avatars').doc(avatarId).set({userId:uid, chatAdTopics:{sport:'Tennis'}});
  await db.collection('avatars').doc(randomUUID()).set({userId:uid, chatAdTopics:{sport:'Volleyball'}});
  assert.deepEqual(await run(), {});
  const turn = await beginChatTurn(chat, uid, avatarId, turnId, 'Actual fixture question');
  assert.deepEqual(await run(), {});
  await turn.finish('Actual fixture answer', [], 1, false);
  assert.deepEqual(await run({}, {uid:'different-user'}), {});
  const period = new Date().toISOString().slice(0,7);
  const before = await chatAdReport(period);
  const responses = await Promise.all([run(), run()]);
  const ticket = responses.find(r => r.ticket)?.ticket;
  assert.ok(ticket);
  assert.equal(bids.length, 1);
  assert.match(bids[0].query, /Tennis/);
  assert.doesNotMatch(bids[0].query, /Volleyball/);
  assert.equal(displays.length, 0);
  await run({action:'displayed', ticket:'f'.repeat(36)});
  assert.equal(displays.length, 0);
  await Promise.all([run({action:'displayed', ticket}),run({action:'displayed', ticket})]);
  assert.equal(displays.length, 1);
  const after = await chatAdReport(period);
  for (const metric of ['requests','delivered','displayed']) assert.equal(after[metric]-before[metric], 1);
  assert.deepEqual(before.statement, after.statement);
  for (const [response, status, expected] of [
    [Response.json({filled:false, requestId:'known-request'}), 'noFill', {providerRequestId:'known-request'}],
    [Response.json({}), 'unconfirmed', {bidError:'invalidResponse', providerHttpStatus:200}],
    [new Response('', {status:401}), 'unconfirmed', {bidError:'http', providerHttpStatus:401}],
  ]) {
    const nextId = randomUUID();
    const nextTurn = await beginChatTurn(chat, uid, avatarId, nextId, 'Hallo');
    await nextTurn.finish('Hallo', [], 1, false);
    fetch.mock.mockImplementationOnce(async () => response);
    assert.deepEqual(await run({turnId:nextId}), {});
    const {mediaKey} = require('../lib/mediaPricing');
    const row = await db.collection('agentAdsMonths').doc(period).collection('turns')
      .doc(mediaKey([uid, avatarId, nextId])).get();
    assert.equal(row.get('bidStatus'), status);
    assert.equal(row.get('delivered'), false);
    assert.equal(row.get('displayed'), false);
    assert.equal(row.get('avatarTopicCount'), 1);
    assert.equal(row.get('chatTopicCount'), 0);
    for (const [field, value] of Object.entries(expected)) assert.equal(row.get(field), value);
  }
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
