const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../web/guest-discovery-worker.js'), 'utf8');
const binding = {options:{projectId:'demo-guest-feed',appId:'local'}};
const row = id => ({id,isPublic:true,avatarImageUrl:'https://example.test/' + id});
const flush = () => new Promise(resolve => setImmediate(resolve));

function worker(load, query = '', loadPoster = async () => ({size:100}), revisionFetch) {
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
    URL, Blob, AbortSignal, AbortController, setTimeout, clearTimeout, importScripts() {},
    firebase:{initializeApp:() => ({options:binding.options, firestore:() => db})},
    fetch:async (url, init) => {
      if (url.includes('/publicAvatarDirectory/changes')) return revisionFetch();
      if (init.method === 'POST') {
        calls.pages++;
        const data = JSON.parse(init.body).data;
        const result = await load(data.after, data);
        return {ok:true, json:async () => ({result})};
      }
      calls.posters++;
      return {ok:true, blob:loadPoster};
    }
  });
  return {
    calls,
    cached() { onRevision({metadata:{fromCache:true}}); },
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

test('a guest sees the confirmed photo page while the original image is still loading', async () => {
  let finish;
  const picture = new Promise(resolve => {finish = resolve;});
  const card = row('A');
  const w = worker(() => ({items:[card]}), '', () => picture);
  const tab = w.open(null, {explore:true});
  w.revision(12);
  await flush();
  assert.equal(tab.ready().selected, card.id);
  assert.equal(tab.ready().blob, undefined);
  w.revision(13);
  finish({size:100});
  await flush();
  assert.equal(tab.ready().revision, '13:0');
  assert.ok(!tab.events.some(event => event.revision === '12:0' && event.blob));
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

test('discovery rejects private hints from both a legacy checkpoint and the server', async () => {
  const hint = {id:'private', isPublic:false, guestVisible:true};
  const saved = {revision:'12:0',pivot:'pivot',selected:hint.id,active:{cursor:'',page:{items:[hint]}}};
  const w = worker((_,request) => {
    assert.deepEqual(request,{discoverFrom:'pivot'});
    return {items:[hint, row('public')],next:null};
  });
  const landing = w.open(saved);
  w.revision(12);
  await flush();
  assert.equal(landing.ready().selected,'public');
  assert.deepEqual(landing.ready().active.page.items.map(item => item.id),['public']);
  assert.equal(w.calls.pages,1);
});

test('Home and direct reads include only server-listed passwordless gallery hints alongside public cards', async () => {
  const hint = {id:'private', isPublic:false, guestVisible:true};
  const closed = {id:'closed', isPublic:false};
  for (const scope of ['&home=1','&avatar=private']) {
    const w = worker((_,request) => ({items:request.feedVideo ? [] :
      scope.includes('home') ? [row('A'),hint,closed] : [hint,closed],next:null}),scope);
    const visit = w.open(null,{account:'member'});
    w.revision(12);
    await flush();
    assert.deepEqual(visit.ready().active.page.items.map(item => item.id),
      scope.includes('home') ? ['A','private'] : ['private']);
    assert.equal(visit.ready().active.page.items.find(item => item.id === 'private').isPublic,false);
  }
});

test('a running member Home worker adopts the reloaded tab selection only for the same login and public revision', async () => {
  const w = worker(() => ({items:['A','B'].map(row),next:null}),'&home=2');
  const options = {account:'member',explore:true};
  const initial = w.open(null,options);
  w.revision(12);
  await flush();
  assert.equal(initial.ready().selected,'A');
  function reload(id,revision='12:0',account='member') {
    return w.open({selected:id,revision,account},{...options,homeReload:true});
  }
  for (const [id,revision,account] of [['B','11:0','member'],['B','12:0','another'],['private-card','12:0','member']]) {
    assert.equal(reload(id,revision,account).ready().selected,'A');
  }
  assert.equal(reload('B').ready().selected,'B');
  assert.equal(reload('A').ready().selected,'A');
  assert.equal(w.calls.pages,1);
});

test('a direct member photo refresh receives the confirmed row before any clip lookup completes', () => {
  const card = {...row('A'),hasFeedVideo:true,feedVideoUrl:'https://example.test/A.mp4'};
  const saved = {revision:'12:0',selected:'A',active:{cursor:'',page:{items:[card]}}};
  const w = worker(() => { throw Error('unexpected directory request'); },'&avatar=A');
  const tab = w.open(saved,{account:'member',explore:true,photoAvatar:'A'});
  assert.equal(tab.ready(),undefined);
  w.revision(12);
  assert.deepEqual(tab.ready().active.page.items,[card]);
  assert.equal(w.calls.pages,0);
});

test('sign-in adopts one ordered public page while the next page is still loading', async () => {
  let finishSecond;
  const w = worker((after, query) => {
    assert.equal(query.memberHome, true);
    if (after) return new Promise(resolve => { finishSecond = resolve; });
    return {items:[{...row('private'),isPublic:false}, ...Array.from('ABCDE',row)],next:'E'};
  }, '&home=2');
  const form = w.open(null,{type:'prepareLogin'});
  w.revision(17);
  await flush();
  assert.deepEqual(form.ready().active.page.items.map(item => item.id), Array.from('ABCDE'));
  assert.equal(w.calls.pages,2);
  assert.equal(typeof finishSecond,'function');
  await form.send({type:'open', binding, account:'new-login', explore:true});
  const next = form.send({type:'read', cursor:'E', request:1});
  assert.equal(form.ready().selected,'A');
  assert.equal(w.calls.subscriptions,1);
  assert.equal(w.calls.pages,2);
  finishSecond({items:Array.from('FGHIJ',row),next:'J'});
  await next;
  assert.equal(form.events.at(-1).page.items[0].id,'F');
  w.revision(18);
  assert.equal(form.events.at(-1).active,null);
});

test('Home reuses the publicly resolved neighbour clip without repeating the request on selection', async () => {
  const clip = 'https://example.test/clip.mp4', latest = 'https://example.test/new.mp4';
  const w = worker((_, query) => {
    if (query.id) return {items:[{...row(query.id),feedVideoUrl:latest}]};
    return {items:[row('A'),{...row('B'),hasFeedVideo:true},{...row('C'),hasFeedVideo:true,feedVideoUrl:latest}]};
  },'&home=2');
  const tab = w.open(null,{account:'member',explore:true});
  w.revision(12);
  await flush();
  const hint = {type:'prepareClip',id:'B',url:clip,version:tab.ready().version};
  const before = tab.events.length;
  await tab.send(hint);
  assert.equal(tab.events.length,before);
  await tab.send({type:'select',id:'B'});
  await flush();
  assert.equal(tab.ready().active.page.items[1].feedVideoUrl,clip);
  assert.equal(w.calls.pages,1);
  await tab.send({...hint,id:'C'});
  await tab.send({type:'select',id:'C'});
  await flush();
  assert.equal(tab.ready().active.page.items[2].feedVideoUrl,latest);
  w.revision(13);
  await flush();
  await tab.send(hint);
  await tab.send({type:'select',id:'B'});
  await flush();
  assert.equal(tab.ready().active.page.items[1].feedVideoUrl,latest);
  assert.equal(w.calls.pages,3);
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
  assert.deepEqual(requests, [{memberHome:true},{id:'A',feedVideo:true}]);
  assert.deepEqual(second.ready().active.page.items.map(item => item.id), ['A','B']);
  await first.send({type:'select',id:'B'});
  await flush();
  assert.equal(first.ready().selected, 'B');
  assert.equal(first.ready().active.page.items[1].feedVideoUrl, 'https://example.test/B.mp4');
  const reloaded = w.open();
  await flush();
  assert.equal(reloaded.ready().selected, 'B');
  assert.deepEqual(requests, [{memberHome:true},{id:'A',feedVideo:true},{id:'B',feedVideo:true}]);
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

test('a cache notification keeps the current hero and confirms a returning tab before reusing it', async () => {
  let reply;
  const response = new Promise(resolve => { reply = resolve; });
  let requested;
  const started = new Promise(resolve => { requested = resolve; });
  const w = worker(() => ({items:[row('A'),row('B')]}), '&home=1', undefined,
    () => { requested(); return response; });
  const tab = w.open();
  w.revision(12);
  await flush();
  await tab.send({type:'select',id:'B'});
  w.cached();
  const returning = w.open();
  assert.equal(returning.ready(), undefined);
  await started;
  reply({ok:true,json:async () => ({fields:{revision:{timestampValue:'1970-01-01T00:00:12Z'}}})});
  await flush();
  assert.equal(returning.ready().selected,'B');
  assert.equal(w.calls.pages,1);
  assert.ok(!tab.events.some(event => event.type === 'unavailable'));
  w.revision(13);
  await flush();
  assert.equal(tab.ready().selected,'B');
});

test('a denied public revision never restores the old card, and a missing revision reads a fresh page', async () => {
  const saved = {revision:'12:0',selected:'old',active:{cursor:'',page:{items:[row('old')]}}};
  for (const status of [403,404]) {
    const w = worker(() => ({items:[row('current')]}), '&home=1', undefined, async () => ({status}));
    const tab = w.open(saved);
    const read = tab.send({type:'read',cursor:'',request:1});
    await read;
    await flush();
    assert.ok(!tab.events.some(event => event.active?.page.items.some(item => item.id === 'old')));
    if (status === 403) {
      assert.equal(w.calls.pages,0);
      assert.ok(tab.events.some(event => event.type === 'unavailable'));
    } else {
      assert.equal(w.calls.pages,1);
      assert.equal(tab.ready().selected,'current');
    }
  }
});
