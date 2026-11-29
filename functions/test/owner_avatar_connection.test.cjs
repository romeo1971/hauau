const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const script = file => fs.readFileSync(path.join(__dirname, '../../web', file), 'utf8');
const binding = {build:'release-test', sdk:'12.19.0', options:{projectId:'test', appId:'app'}};
const scope = {project:'test', uid:'owner', login:1000};

function page() {
  const ports = [];
  const context = {
    URL, crypto, document:{baseURI:'https://example.invalid/'}, setTimeout, clearTimeout,
    SharedWorker: class {
      constructor() {
        this.port = {sent:[], postMessage(m){ this.sent.push(m); }, close(){}};
        ports.push(this.port);
      }
    }
  };
  context.window = context;
  vm.runInNewContext(script('owner-avatar-connection.js'), context);
  return {bridge:context.hauauAvatarConnection, ports};
}

test('reload and UI share one listener, release it, and never replay the last response into a new page', () => {
  const {bridge, ports} = page();
  bridge.prepare(binding, scope, '12345678-1234-4123-8123-123456789abc');
  const updates = [];
  ports[0].onmessage({data:'listening'});
  ports[0].onmessage({data:{rows:'[{"id":"confirmed"}]'}});
  const release = bridge.listen(binding, scope, (...v) => updates.push(v));
  assert.equal(ports.length, 1);
  assert.deepEqual(updates, [['rows','[{"id":"confirmed"}]']]);
  release();
  assert.equal(ports[0].sent.at(-1), 'stop');
  const next = bridge.listen(binding, scope, (...v) => updates.push(v));
  ports[0].onmessage({data:{rows:'[{"id":"stale"}]'}});
  assert.equal(ports.length, 2);
  assert.equal(updates.length, 1);
  ports[1].onmessage({data:{rows:'[]'}});
  assert.deepEqual(updates.at(-1), ['rows','[]']);
  next();
});

test('permission errors and unsupported worker sessions before UI attachment do not start another worker query', () => {
  for (const reason of ['fallback', {error:'permission-denied'}]) {
    const {bridge, ports} = page();
    bridge.prepare(binding, scope);
    ports[0].onmessage({data:reason});
    const events = [];
    const result = bridge.listen(binding, scope, (...v) => events.push(v));
    assert.equal(ports.length, 1);
    if (reason === 'fallback') assert.equal(result, null);
    else assert.deepEqual(events, [['error','permission-denied']]);
  }
});

test('worker requests a new server snapshot and rejects cache, pending writes and stale owner callbacks', () => {
  const user = {uid:scope.uid,metadata:{lastSignInTime:new Date(scope.login).toISOString()}};
  const auth = {currentUser:user,onAuthStateChanged(fn){this.notify=fn;return ()=>{};}};
  const listeners = [];
  const query = {
    where(field,op,uid){assert.deepEqual([field,op,uid],['userId','==',scope.uid]);return this;},
    orderBy(field,dir){assert.deepEqual([field,dir],['createdAt','desc']);return this;},
    onSnapshot(_,fn){const item={fn,closed:false};listeners.push(item);return ()=>{item.closed=true;};}
  };
  const db = {collection(name){assert.equal(name,'avatars');return query;}};
  const context = {URL,importScripts(){},location:{href:'https://example.invalid/worker?sdk=12.19.0'},
    firebase:{initializeApp:options=>({options,auth:()=>auth,firestore:()=>db})}};
  context.self=context;
  vm.runInNewContext(script('owner-avatar-worker.js'),context);
  function open() {
    const port = {messages:[],postMessage(msg){this.messages.push(msg);},close(){}};
    context.onconnect({ports:[port]});
    port.onmessage({data:{warm:true,options:binding.options}});
    assert.equal(port.messages.length,0);
    port.onmessage({data:{...scope,options:binding.options}});
    auth.notify(user);
    return port;
  }
  const first = open(), second = open();
  assert.equal(listeners[0].closed,true);
  const snap = {metadata:{fromCache:false,hasPendingWrites:false},docs:[]};
  listeners[0].fn(snap);
  assert.equal(first.messages.at(-1),'fallback');
  const active = listeners[1];
  active.fn({...snap,metadata:{fromCache:true}});
  active.fn({...snap,metadata:{hasPendingWrites:true}});
  assert.equal(second.messages.at(-1),null);
  active.fn(snap);
  assert.equal(second.messages.at(-1).rows,'[]');
  for (const count of [2, 3]) {
    const docs = Array.from({length: count}, (_, i) => ({
      id: 'avatar-' + i, data: () => ({name:'Avatar ' + i})
    }));
    active.fn({...snap, docs});
    assert.deepEqual(JSON.parse(second.messages.at(-1).rows),
      docs.map(doc => ({...doc.data(), id:doc.id})));
    assert.equal(listeners.length, 2); // One subscription per document, regardless of row count.
  }
  auth.currentUser = null;
  active.fn(snap);
  assert.equal(active.closed,true);
  assert.equal(second.messages.at(-1),'fallback');
});

test('a different sign-in cannot receive a prepared response for the previous owner', () => {
  const {bridge, ports} = page();
  bridge.prepare(binding, scope);
  ports[0].onmessage({data:{rows:'[{"id":"private"}]'}});
  const next = [];
  const cancel = bridge.listen(binding, {...scope,login:2000}, (...m)=>next.push(m));
  ports[0].onmessage({data:{rows:'[{"id":"late"}]'}});
  assert.deepEqual(next, []);
  assert.equal(ports.length, 2);
  assert.equal(ports[0].sent.at(-1), 'stop');
  cancel();
});

test('Firestore timestamps and a user field with the transport tag survive serialization', () => {
  const context={URL,importScripts(){},location:{href:'https://example.invalid/worker?sdk=12.19.0'}};
  context.self=context;
  vm.runInNewContext(script('owner-avatar-worker.js'), context);
  const record=JSON.parse(vm.runInNewContext(`
    class Timestamp { constructor(seconds,nanoseconds){Object.assign(this,{seconds,nanoseconds});} }
    const firebase = {firestore:{Timestamp}};
    JSON.stringify({date:new Timestamp(1,123),training:{'$hauau.firestore':'user value'}}, transportValue)
  `,context));
  assert.deepEqual(record.date, {'$hauau.firestore':['time',1,123]});
  assert.deepEqual(record.training, {'$hauau.firestore':['map',[['$hauau.firestore','user value']]]});
});

test('cold authentication setup creates no query until the signed-in page supplies its owner', () => {
  const {bridge, ports} = page();
  bridge.warm(binding);
  assert.equal(ports[0].sent.length,1);
  assert.equal(ports[0].sent[0].warm,true);
  const stop = bridge.listen(binding, scope, ()=>{});
  assert.equal(ports.length,1);
  assert.equal(ports[0].sent.length,2);
  assert.equal(ports[0].sent[1].uid,scope.uid);
  stop();
});

test('cold startup promotes the warm connection once, then Flutter adopts the same query', () => {
  for (const pageFirst of [true, false]) {
    const {bridge, ports} = page();
    const events = [];
    bridge.warm(binding);
    if (pageFirst) bridge.prepare(binding, scope);
    const stop = bridge.listen(binding, scope, (...v) => events.push(v));
    bridge.prepare(binding, scope);
    assert.equal(ports.length, 1);
    assert.equal(ports[0].sent.filter(message => message.uid === scope.uid).length, 1);
    ports[0].onmessage({data:{rows:'[{"id":"one"},{"id":"two"},{"id":"three"}]'}});
    assert.deepEqual(JSON.parse(events[0][1]).map(row => row.id), ['one','two','three']);
    stop();
  }
});

test('cold query seeds the live watch with the server read time and all returned documents', async () => {
  const parent = 'projects/test/databases/(default)/documents';
  const first = '2026-01-01T00:00:00.000001Z';
  const last = '2026-01-01T00:00:00.000002Z';
  const user = {uid: scope.uid, getIdToken: async () => 'fixture'};
  for (const count of [0, 1, 2, 3]) {
    const docs = Array.from({length:count}, (_, i) => ({
      name: parent + '/avatars/' + i, fields: {userId:{stringValue:user.uid}, nickname:{stringValue:'Bär 🐾'}}
    }));
    const result = docs.map((document, i) => ({document, readTime:i === count - 1 ? last : first}));
    if (!count) result.push({readTime:last});
    let reads = 0;
    const ctx = {URL, TextEncoder, AbortController, importScripts(){},
      location:{href:'https://example.invalid/worker?sdk=12.19.0'},
      async fetch(url, options) {
        reads++;
        assert.equal(new URL(url).host, 'firestore.googleapis.com');
        assert.equal(options.method, 'POST');
        assert.equal(options.cache ?? 'default', 'default');
        assert.equal(options.headers.Authorization, 'Bearer fixture');
        const {structuredQuery:q} = JSON.parse(options.body);
        assert.equal(q.where.fieldFilter.value.stringValue, user.uid);
        assert.deepEqual(q.orderBy, [{field:{fieldPath:'createdAt'},direction:'DESCENDING'}]);
        return {ok:true, json:async () => result};
      }};
    ctx.self = ctx;
    vm.runInNewContext(script('owner-avatar-worker.js'),ctx);
    const snapshot = {get size(){return this.docs.length;}, metadata:{hasPendingWrites:false},
      docs:docs.map(d => ({ref:{path:d.name.slice(parent.length+1)}}))};
    const named = {get:async options => {assert.equal(options.source,'cache');return snapshot;}};
    const db = {app:{options:binding.options},
      async loadBundle(encoded) {
        let bytes = Buffer.from(encoded);
        const frames = [];
        while (bytes.length) {
          const start = bytes.indexOf(123);
          const end = start + Number(bytes.subarray(0,start).toString());
          frames.push(JSON.parse(bytes.subarray(start,end)));
          bytes = bytes.subarray(end);
        }
        assert.equal(frames[0].metadata.totalDocuments,count);
        assert.equal(frames[1].namedQuery.readTime,last);
        assert.deepEqual(frames.filter(f=>f.document).map(f=>f.document), docs);
        assert.ok(frames.filter(f=>f.documentMetadata).every(f=>f.documentMetadata.readTime===last));
      },
      async namedQuery(name){assert.equal(name,'owner-avatars');return named;}
    };
    const got = await ctx.readInitialOwnerList(db,user,new AbortController().signal);
    assert.equal(got.snapshot,snapshot);
    assert.equal(got.query,named);
    assert.equal(reads,1);
    if (count) {
      snapshot.docs.pop();
      await assert.rejects(ctx.readInitialOwnerList(db,user,new AbortController().signal),/Incomplete/);
    }
  }
});

test('a denied or cancelled initial read cannot seed the listener or confirm cached rows', async () => {
  const controller = new AbortController();
  let status = 403;
  const ctx = {URL, importScripts(){}, location:{href:'https://example.invalid/worker?sdk=12.19.0'},
    fetch:async () => ({status,ok:status===200,json:async () => {controller.abort();return [];}})};
  ctx.self=ctx;
  vm.runInNewContext(script('owner-avatar-worker.js'),ctx);
  const db = {app:{options:binding.options},loadBundle(){assert.fail('unexpected bundle');}};
  const read=()=>ctx.readInitialOwnerList(db,{uid:scope.uid,getIdToken:async()=>'fixture'},controller.signal);
  await assert.rejects(read(), {code:'permission-denied'});
  status=200;
  await assert.rejects(read(), {name:'AbortError'});
});
