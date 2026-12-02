const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../web/guest-discovery-worker.js'), 'utf8');
const binding = {options:{projectId:'demo-guest-feed',appId:'local'}};
const row = id => ({id,isPublic:true,avatarImageUrl:'https://example.test/' + id});
const flush = () => new Promise(resolve => setImmediate(resolve));

function worker(load) {
  const calls = {pages:0, posters:0, subscriptions:0};
  let onRevision;
  const db = {
    collection:() => ({doc:() => ({id:'pivot'})}),
    doc:() => ({onSnapshot:(_, next) => {
      calls.subscriptions++;
      onRevision = next;
      return () => {};
    }}),
  };
  const self = {onconnect:null, close() {}};
  vm.runInNewContext(source, {
    self, location:{href:'https://example.test/worker.js?sdk=1.2.3'},
    URL, AbortSignal, setTimeout, clearTimeout, importScripts() {},
    firebase:{initializeApp:() => ({options:binding.options, firestore:() => db})},
    fetch:async (url, init) => {
      if (init.method === 'POST') {
        calls.pages++;
        const result = await load(JSON.parse(init.body).data.after);
        return {ok:true, json:async () => ({result})};
      }
      calls.posters++;
      return {ok:true, blob:async () => ({size:100})};
    }
  });
  return {
    calls,
    revision(id) { onRevision({metadata:{}, data:() => ({revision:{seconds:id,nanoseconds:0}})}); },
    open(saved) {
      const events = [];
      const port = {postMessage:m => events.push(structuredClone(m)), start(){}, close(){}};
      self.onconnect({ports:[port]});
      const send = data => port.onmessage({data});
      send({type:'open', binding, saved});
      return {events,send, ready:() => events.filter(e => e.active).at(-1)};
    }
  };
}

test('first click, concurrent readers and a tab refresh share one page and one poster', async () => {
  let complete;
  const w = worker(() => new Promise(resolve => {complete = resolve;}));
  const landing = w.open();
  w.revision(12);
  const feed = w.open();
  const reading = feed.send({type:'read',cursor:'',request:1});
  complete({items:Array.from('ABCDE',row),next:'E'});
  await reading;
  await flush();
  assert.equal(landing.ready().active.page.items.length,5);
  assert.deepEqual(w.calls,{pages:1,posters:1,subscriptions:1});
  const refresh = w.open();
  await flush();
  assert.equal(refresh.ready().selected,landing.ready().selected);
  assert.equal(refresh.ready().blob.size,100);
  assert.deepEqual(w.calls,{pages:1,posters:1,subscriptions:1});
});

test('worker restart restores the selected page only after matching the server revision', async () => {
  const saved = {revision:'12:0',pivot:'pivot',selected:'I',active:{cursor:'E',page:{items:[row('I')],next:'J'}}};
  const w = worker(() => ({items:[row('new')],next:null}));
  const tab = w.open(saved);
  assert.equal(tab.ready(),undefined);
  w.revision(12);
  await flush();
  assert.equal(tab.ready().selected,'I');
  assert.equal(w.calls.pages,0);
  w.revision(13);
  assert.equal(tab.events.at(-1).active,null);
  await flush();
  assert.equal(tab.ready().selected,'new');
  assert.equal(w.calls.pages,1);
});

test('a late response cannot restore an avatar after its publication changed', async () => {
  const inflight = [];
  const w = worker(() => new Promise(resolve => inflight.push(resolve)));
  const tab = w.open();
  w.revision(14);
  w.revision(15);
  inflight[1]({items:[],next:null});
  await flush();
  inflight[0]({items:[row('revoked')],next:null});
  await flush();
  assert.equal(tab.ready().active.page.items.length,0);
  assert.ok(!tab.events.some(event => event.selected === 'revoked'));
});
