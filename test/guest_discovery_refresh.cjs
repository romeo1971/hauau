const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../web/guest-discovery-worker.js'), 'utf8');
const binding = {options:{projectId:'demo-guest-feed',appId:'local'}};
const row = id => ({id,isPublic:true,avatarImageUrl:'https://example.test/' + id});
const flush = () => new Promise(resolve => setImmediate(resolve));

function worker(load, query = '') {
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
    self, location:{href:'https://example.test/worker.js?sdk=1.2.3' + query},
    URL, Blob, AbortSignal, setTimeout, clearTimeout, importScripts() {},
    firebase:{initializeApp:() => ({options:binding.options, firestore:() => db})},
    fetch:async (url, init) => {
      if (init.method === 'POST') {
        calls.pages++;
        const data = JSON.parse(init.body).data;
        const result = await load(data.after, data);
        return {ok:true, json:async () => ({result})};
      }
      calls.posters++;
      return {ok:true, blob:async () => ({size:100})};
    }
  });
  return {
    calls,
    revision(id) { onRevision({metadata:{}, data:() => ({revision:{seconds:id,nanoseconds:0}})}); },
    open(saved, options = {}) {
      const events = [];
      const port = {postMessage:m => events.push(structuredClone(m)), start(){}, close(){}};
      self.onconnect({ports:[port]});
      const send = data => port.onmessage({data});
      send({type:'open', binding, saved, ...options});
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

test('a guest video reload reuses its revision-matched portrait and fills a missing portrait once', async () => {
  const card = {...row('A'), feedVideoUrl:'https://example.test/clip.mp4'};
  const saved = {revision:'12:0',pivot:'pivot',selected:card.id,active:{cursor:'',page:{items:[card]}}};
  const w = worker(() => ({items:[card]}));
  const options = {explore:true, reloadClip:{id:card.id,url:card.feedVideoUrl}};
  const cached = w.open(saved, {...options, portraitCached:{url:card.avatarImageUrl,revision:saved.revision}});
  w.revision(12);
  await flush();
  assert.equal(cached.ready().selected,card.id);
  assert.equal(w.calls.posters,0);
  const first = w.open(saved, {...options, portraitCached:{url:card.avatarImageUrl,revision:'old'}});
  await flush();
  assert.equal(first.ready().selected,card.id);
  assert.equal(first.ready().blob.size,100);
  const second = w.open(saved, options);
  await flush();
  assert.equal(second.ready().blob.size,100);
  assert.equal(w.calls.posters,1);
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

test('the member home resolves one clip per selected avatar and keeps the directory order', async () => {
  const requests = [];
  const w = worker((_after, query) => {
    requests.push(query);
    if (query.feedVideo) return {items:[{id:query.id,feedVideoUrl:'https://example.test/' + query.id + '.mp4'}]};
    return {items:['A','B'].map(id => ({...row(id),hasFeedVideo:true})),next:null};
  }, '&home=1');
  const first = w.open();
  const second = w.open();
  w.revision(12);
  await flush();
  assert.deepEqual(requests, [{},{id:'A',feedVideo:true}]);
  assert.deepEqual(second.ready().active.page.items.map(item => item.id), ['A','B']);
  await first.send({type:'select',id:'B'});
  await flush();
  assert.equal(first.ready().selected, 'B');
  assert.equal(first.ready().active.page.items[1].feedVideoUrl, 'https://example.test/B.mp4');
  const reloaded = w.open();
  await flush();
  assert.equal(reloaded.ready().selected, 'B');
  assert.deepEqual(requests, [{},{id:'A',feedVideo:true},{id:'B',feedVideo:true}]);
});

test('the home worker releases the shared decoder URL when publication changes', async () => {
  const card = {...row('A'), hasFeedVideo:true, feedVideoUrl:'https://example.test/clip.mp4'};
  const w = worker(() => ({items:[card]}), '&home=2');
  const page = w.open();
  w.revision(12);
  await flush();
  await page.send({type:'clipBytes',version:page.ready().version,id:card.id,url:card.feedVideoUrl,blob:new Blob(['clip'])});
  const warm = page.events.at(-1);
  assert.equal(warm.type, 'warmClip');
  const reopened = w.open();
  await flush();
  assert.equal(reopened.ready().clipObjectUrl, warm.objectUrl);
  const {resolveObjectURL} = require('node:buffer');
  assert.equal(resolveObjectURL(warm.objectUrl).size, 4);
  w.revision(13);
  await flush();
  assert.equal(resolveObjectURL(warm.objectUrl), undefined);
  assert.ok(!reopened.ready().clipObjectUrl);
});
