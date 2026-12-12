const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const script = file => fs.readFileSync(path.join(__dirname, '../../web', file), 'utf8');
const binding = {build:'release-test', sdk:'12.19.0', options:{projectId:'test', appId:'app'}};
const scope = {project:'test', uid:'owner', login:1000};

function page(storage = new Map()) {
  const ports = [];
  const context = {
    URL, crypto, document:{baseURI:'https://example.invalid/'}, setTimeout, clearTimeout,
    localStorage:{getItem:key=>storage.get(key) ?? null,setItem:(key,value)=>storage.set(key,value)},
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

test('Flutter adopts the confirmed favorite page after its header removes the HTML view', () => {
  const {bridge,ports} = page();
  const selected = {...scope,favoriteIds:['on-page']};
  const releaseHtml = bridge.listen(binding,selected,()=>{});
  ports[0].onmessage({data:{rows:'[{"id":"on-page"}]'}});
  releaseHtml(1000);
  assert.notEqual(ports[0].sent.at(-1),'stop');
  const rows = [];
  const releaseFlutter = bridge.listen(binding,selected,(kind,data)=>rows.push([kind,data]));
  assert.deepEqual(rows,[['rows','[{"id":"on-page"}]']]);
  assert.equal(ports.length,1);
  releaseFlutter();
  assert.equal(ports[0].sent.at(-1),'stop');
});

test('a favorite-only owner worker watches the selected IDs and resumes the same bounded page', () => {
  const user = {uid:scope.uid,metadata:{lastSignInTime:new Date(scope.login).toISOString()}};
  const auth = {currentUser:user,onAuthStateChanged(fn){fn(this.currentUser);return ()=>{};}};
  const lists = [], shape = [];
  const query = {where(field,op,value){shape.push([field,op,value]);return this;},
    orderBy(){assert.fail('favorite pages must not start the management-list query');},
    onSnapshot(_,deliver){lists.push(deliver);return ()=>{};}};
  const db = {collection:()=>query,loadBundle(){assert.fail('full management bundle requested');}};
  const context = {URL,setTimeout,clearTimeout,importScripts(){},location:{href:'https://example.invalid/worker?sdk=12.19.0'},
    firebase:{initializeApp:options=>({options,auth:()=>auth,firestore:()=>db}),
      firestore:{FieldPath:{documentId:()=>'__name__'}}}};
  context.self = context;
  vm.runInNewContext(script('owner-avatar-worker.js'),context);
  function connect(ids, field = 'favoriteIds') {
    const port={messages:[],postMessage(m){this.messages.push(m);},close(){}};
    context.onconnect({ports:[port]});
    port.onmessage({data:{...scope,options:binding.options,[field]:ids}});
    return port;
  }
  const first = connect(['mine','another']);
  assert.deepEqual(shape,[['userId','==',scope.uid],['__name__','in',['mine','another']]]);
  lists[0]({docs:[{id:'mine',data:()=>({userId:scope.uid,firstName:'Only me'})}],metadata:{}});
  first.onmessage({data:'retainFavorites'});
  const reload = connect(['mine','another']);
  assert.equal(lists.length,1);
  assert.equal(JSON.parse(reload.messages.at(-1).rows)[0].id,'mine');
  reload.onmessage({data:'retainFavorites'});
  const replaced = connect(['second-page']);
  assert.equal(lists.length,2);
  assert.equal(replaced.messages.some(msg=>msg?.rows),false);
  lists[1]({docs:[],metadata:{}});
  assert.equal(replaced.messages.at(-1).rows,'[]');
  replaced.onmessage({data:'stop'});
  assert.deepEqual(connect(Array.from({length:11},(_,i)=>'id'+i)).messages,['fallback']);
  assert.equal(lists.length,2);
  assert.deepEqual(connect(['1','2','3','4','5'],'ownerPageIds').messages,['fallback']);
  const page = connect(['3','9'],'ownerPageIds');
  assert.equal(lists.length,3);
  assert.deepEqual(shape.at(-1),['__name__','in',['3','9']]);
  lists[2]({docs:[],metadata:{}});
  page.onmessage({data:'retainFavorites'});
  const resumed = connect(['3','9'],'ownerPageIds');
  assert.equal(lists.length,3);
  assert.equal(resumed.messages.at(-1).rows,'[]');
  resumed.onmessage({data:'stop'});
});

test('worker requests a new server snapshot and rejects cache, pending writes and stale owner callbacks', () => {
  const user = {uid:scope.uid,metadata:{lastSignInTime:new Date(scope.login).toISOString()}};
  const auth = {currentUser:user,onAuthStateChanged(fn){this.notify=fn;return ()=>{};}};
  const listeners = [];
  const query = {
    where(field,op,uid){assert.deepEqual([field,op,uid],['userId','==',scope.uid]);return this;},
    orderBy(field,dir){assert.deepEqual([field,dir],['createdAt','desc']);return this;},
    limit(n){assert.equal(n,5);return this;},
    onSnapshot(_,fn){const item={fn,closed:false};listeners.push(item);return ()=>{item.closed=true;};}
  };
  const db = {collection(name){assert.equal(name,'avatars');return query;}};
  const context = {URL,setTimeout,clearTimeout,importScripts(){},location:{href:'https://example.invalid/worker?sdk=12.19.0'},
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

test('only the requesting head ports receive a page of confirmed favorites from the same live profile', () => {
  const user = {uid:scope.uid,metadata:{lastSignInTime:new Date(scope.login).toISOString()}};
  const auth = {currentUser:user,onAuthStateChanged(fn){this.changed=fn;fn(user);return ()=>{};}};
  let profile,rows,profileReads=0,rowReads=0,stops=0;
  const query = {where(){return this;},orderBy(){return this;},limit(n){assert.equal(n,5);return this;},
    onSnapshot(_,fn){rowReads++;rows=fn;return ()=>stops++;}};
  const db = {collection:name=>name==='avatars' ? query : {doc(uid){assert.equal(uid,scope.uid);return {
    onSnapshot(_,fn){profileReads++;profile=fn;return ()=>stops++;}
  };}}};
  const ctx = {URL,setTimeout,clearTimeout,importScripts(){},location:{href:'https://example.invalid/worker?sdk=12.19.0'},
    firebase:{initializeApp:options=>({options,auth:()=>auth,firestore:()=>db}),firestore:{}}};
  ctx.self=ctx;
  vm.runInNewContext(script('owner-avatar-worker.js'),ctx);
  const connect = (extra={})=>{
    const port={messages:[],postMessage(m){this.messages.push(m);},close(){}};
    ctx.onconnect({ports:[port]});
    port.onmessage({data:{...scope,sharedHead:true,options:binding.options,...extra}});
    return port;
  };
  const head=connect(), first=connect({includeOwnerProfile:true,favoritePage:0});
  const selection=port=>JSON.parse(JSON.stringify(port.messages.at(-1)?.favoritePage ?? null));
  const names=['z','a','dup','dup','/invalid','','\u{10000}','\uE000','one','two',false,'last','end'];
  const publish=(ids,metadata={})=>profile({metadata,data:()=>({favoriteAvatarIds:ids,isOnboarded:true})});
  publish(names);
  assert.deepEqual(selection(first),{page:0,pages:2,ids:['a','dup','one','two','z','\uE000','\u{10000}']});
  assert.equal(first.messages.at(-1).rows,undefined);
  assert.equal(selection(head),null);
  const last=connect({includeOwnerProfile:true,favoritePage:25});
  assert.deepEqual(selection(last),{page:1,pages:2,ids:['end','last']});
  rows({docs:[],metadata:{}});
  assert.equal(first.messages.at(-1).rows,'[]');
  for (const metadata of [{fromCache:true},{hasPendingWrites:true}]) {
    publish(['unconfirmed'],metadata);
    for (const reader of [first,last]) assert.equal(selection(reader),null);
    assert.equal(head.messages.at(-1).rows,'[]');
  }
  publish(['left']);
  assert.deepEqual(selection(last),{page:0,pages:1,ids:['left']});
  last.onmessage({data:{needOwnerProfile:true,favoritePage:null}});
  publish([]);
  assert.deepEqual(selection(first),{page:0,pages:0,ids:[]});
  assert.equal(selection(last),null);
  assert.equal(head.messages.some(m=>m?.favoritePage),false);
  for (const changed of [{login:2000},{uid:'other'}]) {
    assert.deepEqual(connect({...changed,includeOwnerProfile:true,favoritePage:0}).messages,['fallback']);
  }
  auth.currentUser=null;
  auth.changed(null);
  publish(['late']);
  for (const reader of [head,first,last]) assert.equal(reader.messages.at(-1),'fallback');
  assert.deepEqual([profileReads,rowReads,stops],[1,1,2]);
});

test('favorite page interest upgrades the current port and is removed when its last requesting reader leaves', () => {
  const {bridge,ports}=page();
  const hold=bridge.listen(binding,scope,()=>{});
  ports[0].onmessage({data:{rows:'[]',ownerProfile:{onboarded:true}}});
  const asked={...scope,includeOwnerProfile:true,favoritePage:2}, received=[];
  const visible=bridge.listen(binding,asked,(state)=>received.push(state));
  const incoming=(request,selection,rows)=>ports[0].onmessage({data:{ownerProfile:{onboarded:true},rows,
    favoritePageRequest:request,favoritePage:selection}});
  assert.equal(ports.length,1);
  assert.equal(ports[0].sent.at(-1).favoritePage,2);
  const selected={page:0,pages:1,ids:['a']};
  incoming(1,selected);
  assert.equal(bridge.favoritePage(scope),undefined);
  assert.equal(received.at(-1),'pending');
  incoming(2,selected);
  assert.equal(received.at(-1),'page');
  assert.deepEqual(bridge.favoritePage(scope),selected);
  assert.equal(bridge.favoritePage({...scope,login:2000}),undefined);
  incoming(2,selected,'[]');
  assert.equal(received.at(-1),'rows');
  visible();
  assert.equal(ports[0].sent.at(-1).favoritePage,null);
  incoming(2,selected,'[]');
  assert.equal(bridge.favoritePage(scope),undefined);
  hold();
  assert.equal(ports[0].sent.at(-1),'stop');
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
  for (const remembered of [false,true]) {
    const storage = new Map();
    if (remembered) storage.set('hauau.profile.login.'+scope.project,JSON.stringify({...scope,member:true}));
    const {bridge, ports} = page(storage);
    bridge.warm(binding);
    assert.equal(ports.length,remembered ? 1 : 0);
    if (remembered) {
      assert.equal(ports[0].sent.length,1);
      assert.equal(ports[0].sent[0].warm,true);
      assert.equal(ports[0].sent[0].uid,undefined);
    }
    const stop = bridge.listen(binding, scope, ()=>{});
    assert.equal(ports.length,1);
    assert.equal(ports[0].sent.filter(m=>m.uid===scope.uid).length,1);
    stop();
  }
});

test('pressing My Avatars after a Favorites reload shares current rows with Flutter and releases a cancelled press', () => {
  const start = script('avatar-list-start.js');
  for (const adopt of [true,false]) {
    const {bridge,ports} = page();
    const nav = {}, timers = [];
    let viewer = null;
    const ctx = {nav,document:{},route:()=>'#/favorites',navigator:{onLine:true},passwordAccepted:()=>true,
      window:{hauauAvatarViewer:()=>JSON.stringify(viewer),hauauAvatarConnection:bridge},
      releaseConfig:binding,json:JSON.parse,cachedPart:()=>({onboarded:true}),reloadWindowMs:5000,
      setTimeout:fn=>timers.push(fn),clearTimeout(){},queueMicrotask:fn=>fn()};
    const sameScope=start.match(/^  const sameScope = .*;$/m)[0];
    vm.runInNewContext('let ownerTabPreview,ownerFavoriteEntry,host,liveListRequired;\n'+sameScope+'\n'+
      start.slice(start.indexOf('  function stopOwnerTabPreview('),start.indexOf('  nav.onclick')),ctx);
    const press = hash => nav.onpointerdown({target:{closest:()=>({hash})}});
    press('#/avatar-list');
    viewer=scope;
    press('#/home');
    assert.equal(ports.length,0);
    press('#/avatar-list');
    assert.equal(ports.length,1);
    assert.equal(ports[0].sent[0].uid,scope.uid);
    ports[0].onmessage({data:{rows:'[{"id":"current"}]'}});
    ctx.prepareOwnerTab({hash:'#/avatar-list'});
    assert.equal(ports[0].sent.length,1);
    let stop;
    if (adopt) {
      const received=[];
      stop=bridge.listen(binding,scope,(state,rows)=>received.push([state,rows]));
      assert.deepEqual(received,[['rows','[{"id":"current"}]']]);
      ports[0].onmessage({data:{rows:'[]'}});
      assert.deepEqual(received.at(-1),['rows','[]']);
    }
    timers.forEach(fn=>fn());
    assert.equal(bridge.rows(scope),adopt ? '[]' : undefined);
    stop?.();
    assert.equal(ports[0].sent.at(-1),'stop');
  }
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
        assert.equal(q.limit,5);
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
