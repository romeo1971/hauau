const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../web/guest-discovery-worker.js'), 'utf8');
const binding = {options:{projectId:'demo-guest-feed',appId:'local'}};
const row = id => ({id,isPublic:true,avatarImageUrl:'https://example.test/' + id});
const flush = () => new Promise(resolve => setImmediate(resolve));

function worker(load, query = '', loadPoster = async () => ({size:100}), revisionFetch, media = {}) {
  const calls = {pages:0, posters:0, subscriptions:0};
  let onRevision, failWatch, live = 0;
  const db = {
    collection:() => ({doc:() => ({id:'pivot'})}),
    doc:() => ({onSnapshot:(_, next, error) => {
      if (media.registrationError) throw Error('registration failed');
      calls.subscriptions++;
      live++;
      failWatch = error;
      onRevision = next;
      return () => { live--; };
    }}),
  };
  const self = {onconnect:null, close() {}, crypto:require('node:crypto').webcrypto};
  vm.runInNewContext(source + (media.modules ? '\nloadFeedModules = modules;' : ''), {
    ...media, self, location:{href:'https://example.test/worker.js?sdk=1.2.3' + query},
    URL:media.URL || URL, Blob, AbortSignal, AbortController, setTimeout, clearTimeout, importScripts:media.importScripts || (()=>{}),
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
    failWatch:()=>failWatch(Error('listen ended')),
    get live(){return live;},
    cached() { onRevision({metadata:{fromCache:true}}); },
    revision(id, fields = {}) { onRevision({metadata:{}, data:() => ({revision:{seconds:id,nanoseconds:0}, ...fields})}); },
    open(saved, options = {}, pingOnly = false) {
      const events = [];
      const port = {postMessage(m) {
        media.checkMessage?.(m);
        events.push(structuredClone(m));
      }, start(){}, close(){}};
      self.onconnect({ports:[port]});
      const send = data => port.onmessage({data});
      send(pingOnly ? {type:'ping'} : {type:'open', binding, saved, ...options});
      return {events,send, ready:() => events.filter(e => e.active).at(-1)};
    }
  };
}

test('direct card and video use one authorized snapshot',async()=>{
  const requests=[];
  const w=worker((_,request)=>{
    requests.push(request);
    return {items:[{...row('A'),mediaVersion:'7:1',hasFeedVideo:true,
      feedVideoUrl:request.feedVideo?'wrong':'https://example.test/a.mp4'}]};
  },'&avatar=A');
  const visit=w.open(null);
  w.revision(12);
  await flush();
  assert.deepEqual(requests,[{checkpointVersion:1,id:'A'}]);
  assert.equal(visit.ready().active.page.items[0].feedVideoUrl,'https://example.test/a.mp4');
});

test('direct visits keep the authorized card only across consecutive unrelated profile edits',async()=>{
  const edit = (n,profileGroup,prior=n-1,stamp=n) => ({
    previousRevision:{seconds:prior,nanoseconds:0},profileRevision:{seconds:stamp,nanoseconds:0},profileGroup,
  });
  let visible=true;
  const w=worker(()=>({items:visible?[row('A')]:[]}),'&avatar=A');
  const tab=w.open(null);
  w.revision(12);
  await flush();
  const initial=tab.events.length;
  w.revision(13,edit(13,66));
  w.revision(14,edit(14,67));
  w.revision(14,edit(14,67));
  await flush();
  assert.equal(w.calls.pages,1);
  assert.equal(tab.events.length,initial);
  assert.equal(tab.ready().selected,'A');
  for (const [next,fields] of [[15,edit(15,65)],[17,edit(17,66)],[18,edit(18,66,17,17)],[19,edit(19,-1)],[20,{}]]) {
    const old=w.calls.pages;
    w.revision(next,fields);
    await flush();
    assert.equal(w.calls.pages,old+1);
    assert.equal(tab.ready().revision,next+':0');
  }
  visible=false;
  w.revision(21);
  await flush();
  assert.equal(tab.events.at(-1).selected,undefined);
  assert.equal(w.calls.pages,7);
});

test('cold Explore obtains its confirmed public page while SDK startup is blocked',async()=>{
  const w=worker((_,request)=>{
    assert.match(request.discoverFrom,/^[A-Za-z0-9]{20}$/);
    return {items:[row('A')]};
  },'',undefined,async()=>({ok:true,json:async()=>({fields:{revision:{timestampValue:'1970-01-01T00:00:12Z'}}})}),
  {modules:()=>new Promise(()=>{})});
  const first=w.open(null,{coldExplore:true,explore:true,account:null});
  assert.equal(first.ready(),undefined);
  await flush();
  assert.equal(first.ready().selected,'A');
  assert.equal(w.calls.pages,1);
  await first.send({type:'close',abandon:true});
});

test('checking a shared port starts no subscription, page or media read', () => {
  const w = worker(()=>({items:[row('A')]}));
  assert.deepEqual(w.open(null,{},true).events,[{type:'pong'}]);
  assert.deepEqual(w.calls,{pages:0,posters:0,subscriptions:0});
});

test('a fresh worker starts a single public verification in the same turn as a warm ping', async () => {
  const card={...row('A'),hasFeedVideo:true,feedVideoUrl:'https://example.test/a.mp4'};
  const saved={account:null,revision:'12:0',pivot:'seed',until:Date.now()+60000,selected:'A',
    active:{cursor:'',page:{items:[card]}}};
  let probes=0;
  const w=worker(()=>assert.fail('duplicate page load'),'',undefined,async()=>{
    probes++;
    return {ok:true,json:async()=>({fields:{revision:{timestampValue:'1970-01-01T00:00:12Z'}}})};
  });
  const port=w.open(null,{},true);
  const reloadClip={id:card.id,url:card.feedVideoUrl,frameRevision:saved.revision};
  const opening={type:'open',binding,account:null,saved,explore:true,reloadClip};
  const ping={type:'ping',account:null,project:binding.options.projectId,revision:saved.revision,...reloadClip,opening};
  await port.send({...ping,openBefore:Date.now()-1});
  assert.deepEqual(port.events.at(-1),{type:'pong'});
  assert.equal(probes,0,'a late ping must not race the replacement reader');
  const sent=port.send({...ping,openBefore:Date.now()+250});
  assert.deepEqual(port.events.at(-1),{type:'pong',opened:true});
  assert.equal(probes,1);
  assert.equal(port.ready(),undefined);
  await sent;
  await flush();
  assert.equal(port.ready().selected,'A');
  assert.equal(w.calls.pages,0);
  await port.send({type:'close',abandon:true});
});

test('a shared port can answer the reload ping without blocking on the storage helper', () => {
  const imports = [];
  const w = worker(()=>({items:[row('A')]}),'',undefined,undefined,{importScripts:url=>imports.push(url)});
  assert.deepEqual(w.open(null,{},true).events,[{type:'pong'}]);
  assert.deepEqual(imports,[]);
});

test('a synchronous listener failure also answers the next port before close', () => {
  const w = worker(()=>({items:[row('A')]}),'',undefined,undefined,{registrationError:true});
  for (let i=0; i<2; ++i) assert.equal(w.open().events.at(-1)?.type,'fallback');
  assert.equal(w.live,0);
});

test('a failed subscription or first page never leaves the next open waiting silently', async () => {
  for (const reason of ['unavailable','fallback']) {
    const w=worker(()=>{throw Error('page failed');});
    const tab=w.open();
    if (reason==='unavailable') w.failWatch();
    else w.revision(12);
    await flush();
    assert.equal(tab.events.at(-1).type,reason);
    const again=w.open();
    await flush();
    assert.equal(again.events.at(-1)?.type,reason);
    assert.equal(w.live,0);
    assert.equal(w.calls.subscriptions,1);
  }
});

test('abandoning a failed or cancelled visit releases only the last subscription', async () => {
  const w=worker(()=>({items:[row('A')]}));
  const tab=w.open(), other=w.open();
  assert.equal(w.live,1);
  await tab.send({type:'close',abandon:true});
  assert.equal(w.live,1);
  w.revision(12);
  await flush();
  assert.equal(other.ready().selected,'A');
  await other.send({type:'close'});
  assert.equal(w.live,1,'normal reload retains the shared watch');
  const restored=w.open();
  await restored.send({type:'close',abandon:true});
  assert.equal(w.live,0);
});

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

test('warm discovery checks public rows even when the owner PATCH precedes the directory trigger',async()=>{
  const saved={revision:'12:0',pivot:'pivot',selected:'I',active:{cursor:'',page:{items:[row('I')],checkpointVersion:1}}};
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  let checks=0;
  const w=worker(async(_,data)=>{
    if (!data.checkpointIds) return {items:[row('new')],checkpointVersion:1};
    assert.deepEqual(data.checkpointIds,['I']);
    if (++checks===1) return pending;
    return {revision:'12:0',items:[]};
  });
  const first=w.open(saved);
  w.revision(12);
  await flush();
  assert.equal(first.ready(),undefined);
  release({revision:'12:0',items:[row('I')]});
  await flush();
  assert.equal(first.ready().selected,'I');
  const second=w.open(saved);
  await flush();
  assert.equal(second.ready().selected,'new');
  assert.equal(second.events.some(event=>event.selected==='I'),false);
  assert.equal(checks,2);
  assert.equal(w.calls.pages,3);
});

test('only the matching navigation consumes a live guest video check once',async()=>{
  const clip = {...row('I'),hasFeedVideo:true,feedVideoUrl:'https://example.test/clip.mp4'};
  const saved = {revision:'12:0',pivot:'pivot',selected:clip.id,account:null,
    until:Date.now()+60000,active:{cursor:'',page:{items:[clip]}}};
  for (const outcome of ['confirmed','newer','different','revoked','overlap']) {
    let checks = 0, closed = 0;
    const stale = Promise.withResolvers();
    const w = worker((_,data)=>{
      if (!data.checkpointIds) return {items:[row('new')]};
      if (data.checkpointIds[0]==='new') return {revision:saved.revision,items:[row('new')]};
      checks++;
      if (outcome==='overlap' && checks===2) return stale.promise;
      return {revision:saved.revision,items:checks===1 || checks===2 && outcome!=='revoked' ? [clip] : []};
    },'&checkpointVersion=1',undefined,async()=>({ok:true,json:async()=>({
      fields:{revision:{timestampValue:'1970-01-01T00:00:12Z'}}
    })}));
    const guest = w.open(saved);
    await flush();
    w.revision(12);
    await flush();
    const navigationStart = Date.now();
    const first = guest.send({type:'guestReload',ticket:'A',version:guest.ready().version,id:clip.id,
      reply:{postMessage(){},close(){closed++;}}});
    if (outcome!=='overlap') await first;
    const opening = {ticket:['different','overlap'].includes(outcome) ? 'B' : 'A',
      navigationStart:outcome==='newer' ? Date.now()+1 : navigationStart,
      reloadClip:{id:clip.id,url:clip.feedVideoUrl}};
    const reload = w.open(saved,opening);
    if (outcome==='overlap') stale.resolve({revision:saved.revision,items:[clip]});
    await first;
    await flush();
    assert.equal(closed,1);
    if (outcome==='confirmed') {
      assert.equal(checks,2,'no second check for the same reload');
      assert.equal(reload.ready().selected,clip.id);
      const replay = w.open(saved,opening);
      await flush();
      assert.equal(replay.ready().selected,'new');
    } else {
      assert.equal(reload.events.some(m=>m.selected===clip.id),false,outcome);
      assert.equal(reload.ready()?.selected,'new',outcome);
    }
  }
});

test('the checkpoint response can replace a renamed card but cannot authorize another media edition',async()=>{
  for (const changed of [false,true]) {
    const old = {...row('I'),firstName:'old',hasFeedVideo:true,feedVideoUrl:'https://example.test/video',publicationEpoch:1};
    const updated = {...old,firstName:'new',publicationEpoch:changed?2:1};
    const saved={revision:'12:0',pivot:'pivot',selected:'I',active:{cursor:'',page:{items:[old]}}};
    const w=worker((_,data)=>data.checkpointIds ? {revision:'12:0',items:[updated]} :
      {items:[row('replacement')]},'&checkpointVersion=1');
    const tab=w.open(saved);
    await flush();
    assert.equal(w.calls.pages,changed?2:1);
    assert.deepEqual(tab.ready().active.page.items,[changed?row('replacement'):updated]);
    await tab.send({type:'close',abandon:true});
  }
});

test('current clients recheck legacy pages before showing a just revoked public card', async () => {
  const saved = {revision:'12:0',selected:'I',active:{cursor:'',page:{items:[row('I')]}}};
  const w = worker((_,data) => data.checkpointIds
    ? {revision:'12:0',items:[]} : {items:[row('new')]}, '&checkpointVersion=1');
  const port = w.open(saved);
  w.revision(12);
  await flush();
  assert.equal(port.ready().selected,'new');
  assert.equal(port.events.some(event=>event.selected==='I'),false);
});

test('discovery rejects private hints from both a legacy checkpoint and the server', async () => {
  const hint = {id:'private', isPublic:false, guestVisible:true};
  const saved = {revision:'12:0',pivot:'pivot',selected:hint.id,active:{cursor:'',page:{items:[hint]}}};
  const w = worker((_,request) => {
    assert.deepEqual(request,{discoverFrom:'pivot',checkpointVersion:1});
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

test('a guest swipe interrupted by reload supersedes the older worker selection only on the verified page', async()=>{
  for (const change of ['none','epoch','url','revision','expiry','account','chrome','safari','legacySafari','mobile']) {
    const cards=['A','B'].map(id=>({...row(id),hasFeedVideo:true,publicationEpoch:7,
      feedVideoUrl:'https://example.test/'+id+'.mp4'}));
    const saved={revision:'12:0',account:null,selected:'A',until:Date.now()+60000,
      active:{cursor:'',page:{items:cards}}};
    const protocol = ({chrome:22,safari:26,legacySafari:25,mobile:21})[change] ?? 23;
    const w=worker(()=>({items:cards,revision:'12:0'}),'&checkpointVersion=1&protocol=guest-public-v'+protocol);
    const first=w.open(saved,{explore:true});
    await flush();
    assert.equal(first.ready().selected,'A');
    const media={id:'B',video:cards[1].feedVideoUrl,photos:false,account:null,revision:saved.revision,visibleEpoch:7};
    const next={...saved,selected:'B',media};
    if(change==='epoch')media.visibleEpoch=6;
    if(change==='url')media.video+='?old';
    if(change==='revision')next.revision=media.revision='11:0';
    if(change==='expiry')next.until=Date.now()-1;
    if(change==='account')next.account='member';
    const reload=w.open(next,{explore:true,reloadClip:{id:'B',url:media.video}});
    await flush();
    assert.equal(reload.ready().selected,['none','safari'].includes(change)?'B':'A',change);
  }
});

test('a guest reload verifies the next page before showing the visible swipe destination',async()=>{
  for (const revoked of [false,true]) {
    const [a,b]=['A','B'].map(id=>({...row(id),hasFeedVideo:true,feedVideoUrl:'https://example.test/'+id+'.mp4'}));
    const saved={revision:'12:0',account:null,selected:'A',until:Date.now()+60000,
      active:{cursor:'',page:{items:[a],next:'next'}}};
    const pending=Promise.withResolvers();
    const checks=[];
    const w=worker((cursor,data)=>{
      if (data.checkpointIds) {
        checks.push(data.checkpointIds);
        if (data.checkpointIds.includes('B')) return pending.promise;
        return {revision:'12:0',items:[a]};
      }
      return {items:cursor==='next'?[b]:[a]};
    },'&checkpointVersion=1&protocol=guest-public-v23');
    const initial=w.open(saved,{explore:true});
    await flush();
    await initial.send({type:'read',cursor:'next'});
    const media={id:b.id,video:b.feedVideoUrl,account:null,photos:false,revision:saved.revision,visibleEpoch:0};
    const tab=w.open({...saved,selected:b.id,media,active:{cursor:'next',page:{items:[b]}}},
      {explore:true,reloadClip:{id:b.id,url:b.feedVideoUrl}});
    await flush();
    assert.deepEqual(checks,[['A'],['B']]);
    assert.equal(tab.ready(),undefined);
    pending.resolve({revision:'12:0',items:revoked?[]:[b]});
    await flush();
    assert.equal(tab.ready().selected,revoked?'A':'B');
    if (revoked) assert.equal(tab.events.some(event=>event.selected==='B'),false);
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

test('a Home video swipe reuses its prepared portrait only for the current public edition', async () => {
  for (const reason of ['same','epoch','revision','url','photo']) {
    const next = {...row('B'),publicationEpoch:7,hasFeedVideo:true,feedVideoUrl:'https://example.test/B.mp4'};
    if (reason === 'photo') { delete next.feedVideoUrl; delete next.hasFeedVideo; }
    const w=worker(()=>({items:[row('A'),next]}),'&home=2');
    const tab=w.open(null,{account:'member',explore:true});
    w.revision(12);
    await flush();
    const before=w.calls.posters;
    const portraitCached={url:next.avatarImageUrl,epoch:7,revision:'12:0'};
    if (reason==='epoch') portraitCached.epoch++;
    if (reason==='revision') portraitCached.revision='11:0';
    if (reason==='url') portraitCached.url+='?other';
    await tab.send({type:'select',id:'B',portraitCached});
    await flush();
    assert.equal(tab.ready().selected,'B');
    assert.equal(w.calls.posters-before,reason==='same'?0:1,reason);
    if (reason==='same') assert.equal(tab.ready().blob,undefined);
  }
});

test('a saved rail portrait cannot skip loading a changed publication on video reload', async () => {
  const card={...row('A'),hasFeedVideo:true,feedVideoUrl:'https://example.test/a.mp4',publicationEpoch:7};
  for (const epoch of [7,6]) {
    const w=worker(()=>({items:[card]}),'&home=2');
    const port=w.open(null,{account:'member',explore:true,reloadClip:{id:'A',url:card.feedVideoUrl},
      portraitCached:{url:card.avatarImageUrl,revision:'12:0',epoch}});
    w.revision(12);
    await flush();
    assert.equal(port.ready().selected,'A');
    assert.equal(w.calls.posters,epoch===7?0:1);
  }
});

test('a photo gets the paused clip after local lookup even while the portrait is pending', async () => {
  const card = {...row('A'),hasFeedVideo:true,feedVideoUrl:'https://example.test/A.mp4'};
  const saved = {revision:'12:0',selected:'A',active:{cursor:'',page:{items:[card]}}};
  for (const query of ['', '&home=1','&avatar=A']) {
    let finish;
    const picture = new Promise(resolve => {finish = resolve;});
    const w = worker(() => { throw Error('unexpected directory request'); },query,()=>picture);
    const tab = w.open(saved,{account:query ? 'member' : null,explore:true,photoAvatar:'A'});
    w.revision(12);
    const immediate = tab.ready();
    await flush();
    const afterLookup = tab.ready();
    finish({size:100});
    await flush();
    assert.equal(immediate?.pendingPhotoClip,true);
    assert.equal(afterLookup.pendingPhotoClip,undefined);
    assert.equal(afterLookup.clipBytes,null);
    assert.equal(tab.ready().blob.size,100);
    assert.equal(w.calls.pages,0);
    assert.equal(w.calls.posters,1);
  }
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

test('legacy Home discards clip-only hints and obtains the full current projection', async () => {
  const clip = 'https://example.test/clip.mp4', latest = 'https://example.test/new.mp4';
  const w = worker((_, query) => {
    if (query.id) return {items:[{...row(query.id),firstName:'New',hasFeedVideo:true,feedVideoUrl:latest}]};
    return {items:[row('A'),{...row('B'),hasFeedVideo:true,oldCaption:'Old'},{...row('C'),hasFeedVideo:true,feedVideoUrl:latest}]};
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
  assert.equal(tab.ready().active.page.items[1].feedVideoUrl,latest);
  assert.equal(tab.ready().active.page.items[1].firstName,'New');
  assert.equal(tab.ready().active.page.items[1].oldCaption,undefined);
  assert.equal(w.calls.pages,2);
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
  assert.equal(w.calls.pages,4);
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
    if (query.id) return {items:[{id:query.id,isPublic:true,hasFeedVideo:true,feedVideoUrl:'https://example.test/' + query.id + '.mp4'}]};
    return {items:['A','B'].map(id => ({...row(id),hasFeedVideo:true})),next:null};
  }, '&home=1');
  const first = w.open();
  const second = w.open();
  w.revision(12);
  await flush();
  assert.deepEqual(requests, [{memberHome:true,checkpointVersion:1},{id:'A',checkpointVersion:1}]);
  assert.deepEqual(second.ready().active.page.items.map(item => item.id), ['A','B']);
  await first.send({type:'select',id:'B'});
  await flush();
  assert.equal(first.ready().selected, 'B');
  assert.equal(first.ready().active.page.items[1].feedVideoUrl, 'https://example.test/B.mp4');
  const reloaded = w.open();
  await flush();
  assert.equal(reloaded.ready().selected, 'B');
  assert.deepEqual(requests, [{memberHome:true,checkpointVersion:1},{id:'A',checkpointVersion:1},{id:'B',checkpointVersion:1}]);
});

test('a second port retries a failed SDK import in the same worker',async () => {
  let first=true;
  const w=worker(()=>({items:[row('A')]}),'',undefined,undefined,{
    importScripts(url) { if (first && url.includes('firebase-app')) { first=false; throw Error('import'); } }
  });
  assert.deepEqual(w.open().events.at(-1),{type:'fallback',startup:true});
  const retry=w.open();
  assert.equal(w.calls.subscriptions,1);
  w.revision(12);
  await flush();
  assert.equal(retry.ready().selected,'A');
});

test('a new worker checks the warm public revision during SDK startup and ignores a late result',async () => {
  const steps=[];
  let accept;
  const w=worker(()=>({items:[row('B')]}),'&home=2',undefined,()=>{
    steps.push('revision');
    return new Promise(resolve=>{accept=resolve;});
  },{importScripts(url) { if (url.includes('firebase-app')) steps.push('sdk'); }});
  const card={...row('A'),hasFeedVideo:true,feedVideoUrl:'https://example.test/a.mp4'};
  const saved={account:'member',until:Date.now()+60000,revision:'12:0',selected:'A',active:{cursor:'',page:{items:[card]}}};
  const p=w.open(saved,{homeReload:true,account:'member'});
  const early=p.ready();
  w.cached();
  w.revision(13);
  accept?.({ok:true,json:async()=>({fields:{revision:{timestampValue:'1970-01-01T00:00:12Z'}}})});
  await flush();
  w.open(saved,{homeReload:true,account:'member'});
  await flush();
  assert.deepEqual(steps,['revision','sdk']);
  assert.equal(early,undefined);
  assert.equal(p.ready().selected,'B');
  assert.ok(!p.events.some(event=>event.selected==='A'));
});

test('a warm public reload reads local bytes once in parallel but waits for fresh permission', async () => {
  for (const query of ['', '&home=2','&avatar=A']) {
    for (const outcome of ['same','changed','expired','private']) {
      const card = {...row('A'),publicationEpoch:7,isPublic:outcome!=='private',hasFeedVideo:true,feedVideoUrl:'https://example.test/a.mp4'};
      const account = query ? 'viewer' : null;
      const saved = {account,until:Date.now()+60000,revision:'12:0',selected:'A',active:{cursor:'',page:{items:[card]}}};
      const reads=[];
      let now=Date.now();
      const result = value => {
        const request={result:value};
        queueMicrotask(()=>request.onsuccess?.());
        return request;
      };
      const db={transaction:()=>({objectStore:()=>({get(key) {
        reads.push(JSON.parse(key));
        return result({key,until:now+1000,blob:new Blob(['clip'])});
      }})})};
      const w=worker(()=>({items:[row('B')]}),query,undefined,undefined,
        {indexedDB:{open:()=>result(db)},Date:{now:()=>now}});
      const port=w.open(saved,{account,explore:true,...(query==='&home=2'
        ? {homeReload:true} : {reloadClip:{id:'A',url:card.feedVideoUrl}})});
      await flush();
      const early=port.ready(), count=reads.length;
      if (outcome==='expired') now+=1100;
      w.revision(outcome==='same'||outcome==='expired'?12:13);
      await flush();
      assert.equal(early,undefined);
      assert.equal(count,outcome==='private'?0:1);
      if (outcome==='same' || outcome==='expired') {
        assert.deepEqual(reads.filter(read=>read[0]!=='guest-photo'),[[binding.options.projectId,account,'A','12:0',card.feedVideoUrl,card.publicationEpoch ?? 0]]);
        assert.ok(port.events.find(event=>event.active).clipBytes,'first video response must already carry the local bytes');
        assert.equal(await port.ready().clipBytes.text(),'clip');
      } else assert.ok(!port.events.some(e=>e.clipBytes));
    }
  }
});

test('a new Home visit and later selections wait for the local original before starting a player',async()=>{
  const cards = Array.from('ABC',id=>({...row(id),hasFeedVideo:true,feedVideoUrl:'https://example.test/'+id+'.mp4'}));
  const reads = new Map();
  const db = {transaction:()=>({objectStore:()=>({get(key){
    const request = {}, id = JSON.parse(key)[2];
    reads.set(id,hit=>{
      if (hit) request.result={key,blob:new Blob([id],{type:'video/mp4'})};
      request.onsuccess();
    });
    return request;
  }})})};
  const w = worker(()=>({items:cards}),'&home=2',()=>new Promise(()=>{}),undefined,{
    indexedDB:{open(){
      const request={result:db};
      queueMicrotask(()=>request.onsuccess());
      return request;
    }}
  });
  const tab = w.open(null,{account:'member',explore:true});
  w.revision(12);
  for (const id of 'ABC') {
    if (id!=='A') await tab.send({type:'select',id});
    await flush();
    assert.ok(reads.has(id));
    const playable = () => tab.events.filter(event=>event.active && event.selected===id);
    assert.equal(playable().length,0,id+' must not start an HTTPS player while its cache lookup runs');
    reads.get(id)(id!=='C');
    await flush();
    assert.equal(playable().length,1,id+' does not wait for the separate portrait');
    if (id==='C') assert.equal(playable()[0].clipBytes,null);
    else assert.equal(await playable()[0].clipBytes.text(),id);
  }
});

test('a cold Home acknowledges the worker connection and starts the page during SDK loading', async () => {
  let release,checks=0;
  const w=worker(()=>({items:[row('A')]}),'&home=2',undefined,async()=>{
    checks++;
    return {ok:true,json:async()=>({fields:{revision:{timestampValue:'1970-01-01T00:00:12Z'}}})};
  },{modules:()=>new Promise((_,reject)=>{release=reject;})});
  const tab=w.open(null,{account:'member',coldHome:true});
  assert.deepEqual(tab.events,[{type:'opening'}]);
  assert.equal(w.calls.pages,0);
  await flush();
  assert.equal(checks,1);
  assert.equal(tab.ready().selected,'A');
  assert.equal(w.live,0);
  release(Error('no imports'));
  await flush();
  w.revision(12);
  assert.equal(w.live,1);
  assert.equal(w.calls.pages,1);
  await tab.send({type:'close',abandon:true});
});

test('a live public worker confirms the exact reload frame before handing off even a hot clip',async () => {
  const card = {...row('A'),feedVideoUrl:'https://example.test/a.mp4'};
  const w = worker(()=>({items:[card]}));
  const first = w.open(null,{explore:true});
  w.revision(12);
  await flush();
  const saved = first.ready();
  await first.send({type:'clipBytes',version:saved.version,id:'A',url:card.feedVideoUrl,blob:new Blob(['clip'])});
  for (const [id,url,frameRevision] of [['B',card.feedVideoUrl,'12:0'],['A','old','12:0'],
      ['A',card.feedVideoUrl,'11:0'],['A',card.feedVideoUrl,'12:0']]) {
    const next = w.open(saved,{explore:true,reloadClip:{id,url,frameRevision}});
    await flush();
    const exact = id==='A' && url===card.feedVideoUrl && frameRevision==='12:0';
    assert.equal(next.events.filter(e=>e.pendingVideoClip).length,exact ? 1 : 0);
    if (exact) {
      assert.equal(next.events[0].pendingVideoClip,true);
      assert.equal(next.events[0].clipBytes,undefined);
      assert.equal(next.ready().clipBytes.size,4);
    }
    await next.send({type:'close',abandon:true});
  }
  assert.deepEqual(w.calls,{pages:1,posters:1,subscriptions:1});
  await first.send({type:'close',abandon:true});
});

test('only the authorized reload frame can be shown before a pending IndexedDB clip read', async () => {
  for (const revision of [12,13]) {
    let get;
    const result={transaction:()=>({objectStore:()=>({get(key){return get={key};}})})};
    const w=worker(()=>({items:[row('B')]}),'&home=2',undefined,undefined,{
      indexedDB:{open(){const req={result};queueMicrotask(()=>req.onsuccess());return req;}}
    });
    const card={...row('A'),hasFeedVideo:true,feedVideoUrl:'https://example.test/a.mp4'};
    const saved={account:'member',until:Date.now()+60000,revision:'12:0',selected:'A',
      active:{cursor:'',page:{items:[card]}}};
    const tab=w.open(saved,{account:'member',homeReload:true,explore:true,
      reloadClip:{id:'A',url:card.feedVideoUrl,frameRevision:'12:0'}});
    await flush();
    assert.equal(tab.ready(),undefined);
    w.revision(revision);
    await flush();
    assert.equal(!!tab.ready()?.pendingVideoClip,revision===12);
    get.result={key:get.key,until:saved.until,blob:new Blob(['clip'])};
    get.onsuccess();
    await flush();
    assert.equal(tab.ready().selected,revision===12?'A':'B');
    assert.equal(!!tab.ready().clipBytes,revision===12);
    assert.ok(!tab.ready().pendingVideoClip);
    await tab.send({type:'close',abandon:true});
  }
});

test('a second port rechecks publication if the live SDK has not connected yet',async () => {
  const card={...row('A'),hasFeedVideo:true,feedVideoUrl:'https://example.test/a.mp4'};
  const saved={account:'member',until:Date.now()+60000,pivot:'seed',revision:'12:0',selected:'A',
    active:{cursor:'',page:{items:[card]}}};
  let checks=0;
  const w=worker(()=>({items:[]}),'&home=2',undefined,async()=>++checks===1
    ? {ok:true,json:async()=>({fields:{revision:{timestampValue:'1970-01-01T00:00:12Z'}}})}
    : {status:403},{modules:()=>new Promise(()=>{})});
  const first=w.open(saved,{account:'member',homeReload:true});
  await flush();
  assert.equal(first.ready().selected,'A');
  const second=w.open(saved,{account:'member',homeReload:true});
  await flush();
  assert.equal(second.ready(),undefined);
  assert.equal(second.events.at(-1).type,'unavailable');
  assert.equal(checks,2);
});

test('a confirmed feed reload can start playback while SDK modules are still loading',async () => {
  for (const outcome of ['live','offline','unavailable','close']) {
    const card = {...row('A'),hasFeedVideo:true,feedVideoUrl:'https://example.test/a.mp4'};
    const saved = {account:'member',until:Date.now()+60000,pivot:'seed',revision:'12:0',selected:'A',
      active:{cursor:'',page:{items:[card]}}};
    let resolve, reject, imports = 0, classic = 0, live = 0, next;
    const modules = () => { imports++; return new Promise((ok,fail)=>{resolve=ok;reject=fail;}); };
    const w = worker(()=>({items:[row('B')]}),'&home=2',undefined,async()=> outcome==='unavailable'
      ? {status:403} : {ok:true,json:async()=>({fields:{revision:{timestampValue:'1970-01-01T00:00:12Z'}}})},
      {modules,importScripts(url){if(url.includes('firebase-app')) classic++;}});
    const tab = w.open(saved,{account:'member',homeReload:true,explore:true,reloadClip:{id:'A',url:card.feedVideoUrl}});
    assert.equal(tab.ready(),undefined);
    await flush();
    assert.equal(classic,0);
    assert.equal(imports,1);
    assert.equal(w.calls.pages,0);
    assert.equal(tab.ready()?.selected,outcome==='unavailable'?undefined:'A');
    if (outcome==='close') await tab.send({type:'close',abandon:true});
    if (outcome==='offline') reject(Error('module unavailable'));
    else resolve([{initializeApp:opts=>({options:opts})},{
      getFirestore:app=>app.options.projectId, doc:(project,path)=>[project,path],
      onSnapshot(ref,options,callback){
        assert.deepEqual(ref,[binding.options.projectId,'publicAvatarDirectory/changes']);
        assert.equal(options.includeMetadataChanges,true);
        next=callback;
        live++;
        return ()=>live--;
      }
    }]);
    await flush();
    assert.equal(live,outcome==='live'?1:0);
    assert.equal(w.live,outcome==='offline'?1:0);
    if (outcome==='live') {
      next({metadata:{},data:()=>({revision:{seconds:13,nanoseconds:0}})});
      await flush();
      assert.equal(tab.ready().revision,'13:0');
    }
    if (outcome!=='close') await tab.send({type:'close',abandon:true});
    assert.equal(live+w.live,0);
  }
});

test('a rejected worker module cannot block an in-flight public check with synchronous SDK imports',async()=>{
  const card={...row('A'),hasFeedVideo:true,feedVideoUrl:'https://example.test/a.mp4'};
  const saved={account:null,until:Date.now()+60000,pivot:'seed',revision:'12:0',selected:'A',
    active:{cursor:'',page:{items:[card]}}};
  for (const ok of [true,false]) {
    let reply,classic=0;
    const w=worker(()=>assert.fail('duplicate read'),'',undefined,()=>new Promise(resolve=>{reply=resolve;}),{
      modules:async()=>{throw Error('module unsupported');},
      importScripts(){classic++;}
    });
    const p=w.open(saved,{explore:true,reloadClip:{id:'A',url:card.feedVideoUrl,frameRevision:'12:0'}});
    await flush();
    assert.equal(classic,0);
    reply({ok,status:ok?200:503,json:async()=>({fields:{revision:{timestampValue:'1970-01-01T00:00:12Z'}}})});
    await flush();
    assert.equal(classic,1);
    assert.equal(w.live,1);
    assert.equal(!!p.ready(),ok);
    if(ok) assert.equal(p.events[0].pendingVideoClip,true);
    await p.send({type:'close',abandon:true});
  }
});

test('a synchronous SDK import cannot consume the local clip read deadline', async () => {
  const card = {...row('A'),hasFeedVideo:true,feedVideoUrl:'https://example.test/a.mp4'};
  const saved = {account:'member',until:Date.now()+60000,revision:'12:0',selected:'A',active:{cursor:'',page:{items:[card]}}};
  const steps = [];
  function result(value) {
    const request = {result:value};
    setTimeout(()=>request.onsuccess(),1);
    return request;
  }
  const db = {transaction:()=>({objectStore:()=>({get(key){
    steps.push('get');
    return result({key,until:saved.until,blob:new Blob(['clip'])});
  }})})};
  const w = worker(()=>({items:[]}),'&home=2',undefined,undefined,{
    indexedDB:{open(){steps.push('open');return result(db);}},
    importScripts(url){
      if (!url.includes('firebase-app')) return;
      steps.push('sdk');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,430);
    }
  });
  const p = w.open(saved,{account:'member',homeReload:true,explore:true,reloadClip:{id:'A',url:card.feedVideoUrl}});
  assert.equal(p.ready(),undefined);
  w.revision(12);
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.deepEqual(steps,['open','sdk','get']);
  assert.equal(await p.events.find(e=>e.active)?.clipBytes?.text(),'clip');
  assert.equal(w.calls.pages,0);
});

for (const failure of ['throw','error','blocked then error']) {
  test('Home retries the local database on the next selection after an open '+failure,async () => {
    const cards=Array.from('AB',id=>({id,isPublic:true,hasFeedVideo:true,feedVideoUrl:'https://example.test/'+id+'.mp4'}));
    function success(result) {
      const request={result};
      queueMicrotask(()=>request.onsuccess());
      return request;
    }
    const db={transaction:()=>({objectStore:()=>({get:key=>success({key,blob:new Blob(['warm'],{type:'video/mp4'})})})})};
    let opens=0;
    const first={};
    const w=worker(()=>({items:cards}),'&home=2',undefined,undefined,{
      indexedDB:{open() {
        if (++opens>1) return success(db);
        if (failure==='throw') throw Error('temporary failure');
        queueMicrotask(()=>failure==='error' ? first.onerror() : first.onblocked());
        return first;
      }}
    });
    const p=w.open(null,{account:'member',explore:true});
    w.revision(12);
    await flush();
    assert.equal(p.ready().selected,'A');
    assert.ok(!p.ready().clipBytes);
    if (failure==='blocked then error') first.onerror();
    const id=failure==='throw'?'A':'B';
    await p.send({type:'select',id});
    await flush();
    assert.equal(opens,2);
    assert.equal(p.ready().selected,id);
    assert.equal(await p.ready().clipBytes.text(),'warm');
  });
}

test('a blocked database or aborted local read cannot hold an authorized video page until fallback',async () => {
  for (const failure of ['blocked','aborted']) {
    const card={...row('A'),hasFeedVideo:true,feedVideoUrl:'https://example.test/a.mp4'};
    const db={transaction() {
      const tx={objectStore:()=>({get:()=>({})})};
      queueMicrotask(()=>tx.onabort?.());
      return tx;
    }};
    const w=worker(()=>({items:[card]}),'&home=2',undefined,undefined,{
      indexedDB:{open() {
        const request={result:db};
        queueMicrotask(()=>failure==='blocked' ? request.onblocked?.() : request.onsuccess?.());
        return request;
      }}
    });
    const saved={account:'member',until:Date.now()+60000,revision:'12:0',selected:'A',active:{cursor:'',page:{items:[card]}}};
    const p=w.open(saved,{account:'member',homeReload:true,explore:true,reloadClip:{id:'A',url:card.feedVideoUrl}});
    w.revision(12);
    await flush();
    assert.equal(p.ready()?.selected,'A',failure);
    assert.ok(!p.ready().clipBytes);
    assert.equal(w.calls.pages,0);
  }
});

for (const failure of ['silent open','silent get','unreadable record','object URL','clone']) {
  test('a responsive worker returns the confirmed card despite a broken local clip: '+failure,async () => {
    const card = {...row('A'),hasFeedVideo:true,feedVideoUrl:'https://example.test/a.mp4'};
    const saved = {account:'member',until:Date.now()+60000,revision:'12:0',selected:'A',active:{cursor:'',page:{items:[card]}}};
    let late;
    function result(value,step) {
      const request = {get result() {
        if (step==='get' && failure==='unreadable record') throw Error('cannot deserialize');
        return value;
      }};
      const finish = () => request.onsuccess();
      if (failure==='silent '+step) late=finish;
      else queueMicrotask(finish);
      return request;
    }
    const db = {transaction:()=>({objectStore:()=>({get:key=>result({key,until:saved.until,blob:new Blob(['clip'])},'get')})})};
    const w=worker(()=>{throw Error('unexpected page read');},'&home=1',undefined,async()=>({
      ok:true,json:async()=>({fields:{revision:{timestampValue:'1970-01-01T00:00:12Z'}}})
    }),{
      indexedDB:{open:()=>result(db,'open')},
      URL:class extends URL {
        static createObjectURL(blob) {
          if (failure==='object URL') throw Error('unsupported');
          return super.createObjectURL(blob);
        }
      },
      checkMessage(m) {
        if (failure==='clone' && m.clipBytes) throw new DOMException('unavailable','DataCloneError');
      }
    });
    const tab=w.open(null,{},true);
    await tab.send({type:'open',binding,saved,account:saved.account,homeReload:true,explore:true,
      reloadClip:{id:'A',url:card.feedVideoUrl},portraitCached:{url:card.avatarImageUrl,revision:saved.revision}});
    await flush();
    if (late) await new Promise(resolve=>setTimeout(resolve,550));
    await tab.send({type:'ping'});
    assert.equal(tab.events.filter(e=>e.type==='pong').length,2);
    assert.equal(tab.ready()?.selected,'A');
    assert.equal(!!tab.ready().clipBytes,failure==='object URL');
    late?.();
    await flush();
    assert.equal(tab.events.filter(e=>e.active).length,1);
    assert.equal(w.calls.pages,0);
  });
}

test('a stale, repeated or private clip hint cannot replace the confirmed public clip', async () => {
  const clip='https://example.test/current.mp4';
  const w=worker(()=>({items:[{...row('A'),hasFeedVideo:true,feedVideoUrl:clip},
    {id:'B',isPublic:false,guestVisible:true},{...row('C'),hasFeedVideo:true}]}),'&home=2');
  const p=w.open(null,{account:'member',explore:true});
  w.revision(12);
  await flush();
  const {version}=p.ready();
  await p.send({type:'clipBytes',version,id:'A',url:clip,blob:new Blob(['warm'])});
  const before=p.events.length;
  for(const [id,url,v] of [['A',clip,version],['A',clip+'?other',version],['B',clip,version],['C',clip,version-1]]) {
    await p.send({type:'clip',id,url,version:v});
  }
  await flush();
  assert.equal(p.events.length,before);
  await p.send({type:'clip',version,id:'C',url:clip+'?neighbor'});
  await p.send({type:'select',id:'A'});
  await flush();
  const [a,b,c]=p.ready().active.page.items;
  assert.equal(a.feedVideoUrl,clip);
  assert.equal(b.feedVideoUrl,undefined);
  assert.equal(c.feedVideoUrl,undefined,'URL-only hints do not authorize a Home clip');
  assert.equal(await p.ready().clipBytes.text(),'warm');
});

test('an unrelated directory change reuses only the freshly authorized media version', async () => {
  const card={...row('A'),mediaVersion:'10:1',hasFeedVideo:true,feedVideoUrl:'https://example.test/a.mp4'};
  const w=worker(()=>({items:[{...card}]}),'&home=2');
  const p=w.open(null,{account:'member',explore:true});
  w.revision(12);
  await flush();
  await p.send({type:'clipBytes',version:p.ready().version,id:'A',url:card.feedVideoUrl,blob:new Blob(['warm'])});
  w.revision(13);
  await flush();
  assert.equal(await p.ready().clipBytes.text(),'warm');
  card.mediaVersion='11:1';
  w.revision(14);
  await flush();
  assert.ok(!p.ready().clipBytes);
});

for (const home of [true,false]) {
  test((home?'Home':'Explore')+' rechecks the selected later page directly after a directory change',async()=>{
    const card={...row('I'),mediaVersion:'10:1',hasFeedVideo:true,feedVideoUrl:'https://example.test/i.mp4'};
    const requests=[];
    let later=[card];
    const w=worker(after=>{
      requests.push(after);
      return after==='E' ? {items:later} : {items:[row('A')],next:'E'};
    },home?'&home=2':'');
    const p=w.open(null,{account:home?'member':null,explore:true});
    w.revision(12);
    await flush();
    await p.send({type:'read',cursor:'E',request:1});
    await p.send({type:'select',id:'I'});
    await flush();
    assert.equal(p.ready().selected,'I');
    await p.send({type:'clipBytes',version:p.ready().version,id:'I',url:card.feedVideoUrl,blob:new Blob(['warm'])});
    requests.length=0;
    later=[{...card,firstName:'new'}];
    w.revision(13);
    assert.equal(p.events.at(-1).active,null);
    await flush();
    assert.deepEqual(requests,['E']);
    assert.equal(p.ready().active.cursor,'E');
    assert.equal(p.ready().selected,'I');
    assert.equal(p.ready().active.page.items[0].firstName,'new');
    assert.equal(await p.ready().clipBytes.text(),'warm');
    later=[{...card,isPublic:false}];
    w.revision(14);
    await flush();
    assert.equal(p.ready().selected,'A');
    assert.ok(!p.ready().clipBytes);
    assert.deepEqual(requests,['E','E',undefined]);
  });
}

test('a later Home page is re-read only for a current viewer and a still confirmed selection',async()=>{
  for (const reason of ['neighbor','revoked','expired','another viewer']) {
    const saved={revision:'12:0',account:reason==='another viewer'?'other':'member',selected:'I',
      until:reason==='expired'?0:Date.now()+60000,active:{cursor:'E',page:{items:[row('I'),row('J')]}}};
    const requests=[];
    const w=worker((after,data)=>{
      if (data.checkpointIds) return {revision:'13:0',items:reason==='revoked'?[]:[row('I')]};
      requests.push(after);
      return {items:after==='E'?[row('I')]:[row('A')]};
    },'&home=2&checkpointVersion=1');
    const p=w.open(saved,{account:'member',explore:true});
    await flush();
    assert.deepEqual(requests,[reason==='neighbor'?'E':undefined],reason);
    assert.equal(p.ready().selected,reason==='neighbor'?'I':'A',reason);
    assert.ok(!p.ready().active.page.items.some(item=>item.id==='J'));
  }
});

test('a missing legacy Home card cannot inherit its old clip',async()=>{
  const w=worker((_,q)=>({items:q.id?[]:[{...row('A'),hasFeedVideo:true}]}),'&home=2');
  const p=w.open(null,{account:'member'});
  w.revision(12);
  await flush();
  assert.equal(p.events.at(-1).type,'fallback');
  assert.equal(p.ready(),undefined);
});

test('a stalled local cache does not queue one full video per swipe', async () => {
  for (const stall of ['open','blocked','write','revision','abort','close']) {
    const waiting = stall === 'open' || stall === 'blocked';
    const writes = [], opening = {}, cards = Array.from('ABCDEF', id =>
      ({id,isPublic:true,feedVideoUrl:'https://example.test/' + id + '.mp4'}));
    let resume;
    opening.result = {transaction() {
      const tx = {objectStore:() => ({
        get:() => { const r = {}; queueMicrotask(() => r.onsuccess()); return r; },
        put:entry => {
          writes.push(entry.blob);
          if (writes.length === 1 && !waiting) resume = () =>
            stall === 'abort' ? tx.onabort() : tx.oncomplete();
          else queueMicrotask(() => tx.oncomplete());
        },
        openKeyCursor:() => ({}), index:() => ({openKeyCursor:() => ({})})
      })};
      return tx;
    }};
    const w = worker(() => ({items:[row('photo'),...cards]}), '&home=2', undefined, undefined, {
      indexedDB:{open() {
        if (stall === 'blocked') queueMicrotask(() => opening.onblocked());
        if (!waiting) queueMicrotask(() => opening.onsuccess());
        return opening;
      }}, IDBKeyRange:{upperBound:x=>x,bound:()=>null}, avatarPlayback:{lifetime:60000}
    });
    const p = w.open(null,{account:'member',explore:true});
    w.revision(12);
    await flush();
    const {version} = p.ready();
    for (let i=0; i<30; ++i) {
      const {id,feedVideoUrl:url} = cards[i%cards.length];
      await p.send({type:'select',id});
      await p.send({type:'clipBytes',version,id,url,blob:new Blob([String(i)])});
      await flush();
    }
    assert.equal(writes.length,waiting ? 0 : 1,stall);
    if (stall === 'write') {
      // Reversing course before the DB commits must not start another stream.
      for (const [id,bytes] of [['E','28'],['D','27'],['A','0']]) {
        await p.send({type:'select',id});
        await flush();
        assert.equal(p.ready().selected,id);
        assert.equal(await p.ready().clipBytes.text(),bytes);
      }
    }
    if (stall === 'revision' || stall === 'abort') w.revision(13);
    if (stall === 'close') await p.send({type:'close',abandon:true});
    if (waiting) opening.onsuccess();
    else resume();
    await flush();
    assert.deepEqual(await Promise.all(writes.map(blob => blob.text())),
      waiting ? ['27','28','29'] : stall === 'write' ? ['0','27','28','29'] : ['0'],stall);
  }
});

test('Safari checks either confirmed adjacent guest original without selecting it',async()=>{
  for(const action of ['hit','miss','expiry','version','revision','source','epoch','sourceEpoch','url',
    'project','pivot','account','chrome','next','closed','changed','selected','budget','memberBudget','clone']){
    const cards=['A','B','C'].map(id=>({id,isPublic:true,hasFeedVideo:true,publicationEpoch:7,
      feedVideoUrl:'https://example.test/'+id+'.mp4'}));
    const [a,b,c]=cards, account=['account','memberBudget'].includes(action)?'member':null;
    const saved={revision:'12:0',account,selected:b.id,until:Date.now()+60000,active:{cursor:'',page:{items:cards}}};
    const result=value=>{
      const request={result:value};
      queueMicrotask(()=>request.onsuccess?.());
      return request;
    };
    const reads=[];
    let finish;
    const db={transaction:()=>({objectStore:()=>({get(key){
      const identity=JSON.parse(key);
      reads.push(identity);
      const blob=new Blob([identity[2]],{type:'video/mp4'});
      const entry={key,blob,until:Date.now()+60000};
      if(identity[2]!==a.id){
        if(action==='budget'||action==='memberBudget')Object.defineProperty(blob,'size',{value:50*1024*1024-1});
        return result(entry);
      }
      if(action==='expiry')entry.until=Date.now()-1;
      if(action==='budget'||action==='memberBudget')Object.defineProperty(blob,'size',{value:2});
      const request={result:action==='miss'?null:entry};
      finish=()=>request.onsuccess();
      return request;
    }})})};
    const query='&checkpointVersion=1&protocol=guest-public-v'+(action==='chrome'?22:25)+(action==='memberBudget'?'&home=2':'');
    const w=worker(()=>({items:cards,revision:saved.revision}),query,undefined,undefined,{
      indexedDB:{open:()=>result(db)},checkMessage(m){
        if(action==='clone'&&m.type==='guestReturnClip')throw Error('cannot transfer');
      }});
    const port=w.open(saved,{explore:true,account,reloadClip:{id:b.id,url:b.feedVideoUrl}});
    await flush();
    const before=port.ready();
    assert.equal(before.selected,b.id,action);
    const read={type:'guestReturnClip',project:binding.options.projectId,pivot:before.pivot,request:1,version:before.version,
      revision:before.revision,selected:b.id,source:b.feedVideoUrl,sourceEpoch:7,id:a.id,url:a.feedVideoUrl,epoch:7};
    if(action==='memberBudget')read.account=account;
    if(['version','epoch','sourceEpoch'].includes(action))read[action]++;
    if(['revision','project','pivot','source','url'].includes(action))read[action]+='-old';
    if(action==='next')Object.assign(read,{id:c.id,url:c.feedVideoUrl});
    const count=w.calls.pages;
    const lookup=port.send(read);
    await flush();
    const valid=['hit','miss','expiry','closed','changed','selected','budget','memberBudget','clone'].includes(action);
    assert.equal(!!finish,valid,action);
    assert.equal(w.calls.pages,count);
    if(valid){
      assert.deepEqual(reads.at(-1),[binding.options.projectId,account,a.id,before.revision,a.feedVideoUrl,7]);
      await port.send({...read,request:2});
    }
    if(action==='closed')await port.send({type:'close',abandon:true});
    if(action==='changed')w.revision(13);
    if(action==='selected')await port.send({type:'select',id:c.id});
    finish?.();
    await lookup;
    const replies=port.events.filter(m=>m.type==='guestReturnClip');
    const miss=action==='miss';
    assert.equal(replies.length,action==='hit'||action==='next'||action==='expiry'||action==='memberBudget'||miss?1:0,action);
    if(action==='expiry')assert.equal(await replies[0].blob.text(),a.id);
    if(action==='next')assert.equal(await replies[0].blob.text(),c.id);
    if(miss){
      assert.equal(replies[0].miss,true);
      assert.equal(replies[0].blob,undefined);
    }
    assert.equal(port.events.some(m=>m.type==='fallback'),false,action);
    if(action==='hit'){
      assert.equal(await replies[0].blob.text(),a.id);
      assert.equal(replies[0].request,read.request);
      assert.equal(port.ready(),before);
      assert.equal(await before.clipBytes.text(),b.id);
    }
  }
});

test('a verified Home neighbor reuses its initial prefix after reload without mistaking it for the original',async()=>{
  const rows=new Map(),adds=[];
  const result=value=>{
    const request={result:value};
    queueMicrotask(()=>request.onsuccess?.());
    return request;
  };
  const db={transaction(){
    const tx={objectStore:()=>({
      get:key=>result(rows.get(key)),
      add(entry){
        if (entry.prefix.bytes instanceof Blob) throw new DOMException('WebKit Blob write','UnknownError');
        adds.push(entry.key);
        if(rows.has(entry.key))throw Error('already stored');
        rows.set(entry.key,structuredClone(entry));
        queueMicrotask(()=>tx.oncomplete?.());
        return result(entry.key);
      },
      put(entry){rows.set(entry.key,structuredClone(entry));queueMicrotask(()=>tx.oncomplete?.());},
      openKeyCursor:()=>result(null)
    })};
    return tx;
  }};
  const media={ArrayBuffer,indexedDB:{open:()=>result(db)},IDBKeyRange:{bound:()=>null}};
  async function visit(account='member',epoch=7,home=true,mediaVersion='m1',safari=false){
    const items=['D','E','F'].map(id=>({id,isPublic:true,hasFeedVideo:true,publicationEpoch:epoch,mediaVersion,
      feedVideoUrl:'https://example.test/'+id+'.mp4'}));
    const [d,e,f]=items;
    const saved={revision:'12:0',account,selected:e.id,until:Date.now()+60000,active:{cursor:'',page:{items}}};
    const query='&checkpointVersion=1'+(safari?'&home=home-safari-v13':home?'&home=2':'&protocol=guest-public-v26');
    const w=worker(()=>({items,revision:saved.revision}),query,undefined,undefined,media);
    const p=w.open(saved,{explore:true,account,reloadClip:{id:e.id,url:e.feedVideoUrl}});
    await flush();
    const before=p.ready();
    const read={type:'guestReturnClip',project:binding.options.projectId,pivot:before.pivot,request:1,version:before.version,
      revision:before.revision,selected:e.id,source:e.feedVideoUrl,sourceEpoch:epoch,account,id:f.id,url:f.feedVideoUrl,epoch};
    return {p,read,lookup:async()=>{
      await p.send(read);
      return p.events.filter(m=>m.type==='guestReturnClip').at(-1);
    },save:(prefix,change={})=>p.send({...read,type:'guestReturnPrefix',prefix,...change}),
      leave:()=>p.send({type:'select',id:d.id})};
  }
  const video=text=>new Blob([text],{type:'video/mp4'});
  const prefix={bytes:video('abc'),offset:0,end:2,total:8,etag:'v1'};
  const first=await visit();
  await first.save(prefix);
  assert.equal(adds.length,0,'a write requires a prior miss');
  assert.equal((await first.lookup()).miss,true);
  for(const change of [{account:'other'},{request:2},{url:'wrong'},{epoch:8},{sourceEpoch:8},{revision:'13:0'}]){
    await first.save(prefix,change);
  }
  for(const bad of [{offset:1},{end:3},{total:2},{total:50*1024*1024+1},{total:3.5},{etag:5},
    {bytes:new Blob(['abc'],{type:'image/png'})},{bytes:video(''),end:-1},
    {bytes:new Blob(['abc'],{type:'video/'})},{bytes:new Blob(['abc'],{type:'video/mp4 bad'})},
    {bytes:video('x'.repeat(1024*1024+1)),end:1024*1024,total:2000000}]){
    await first.save({...prefix,...bad});
  }
  assert.equal(adds.length,0,'reject malformed or unconfirmed prefixes');
  for(const home of [true,false]){
    const guest=await visit(null,7,home);
    await guest.lookup();
    await guest.save(prefix);
  }
  assert.equal(adds.length,0,'no anonymous persistence');
  const legacy=await visit('member',7,true,null);
  await legacy.lookup();
  await legacy.save(prefix);
  assert.equal(adds.length,0,'a directory revision is not a media version');
  const late=await visit();
  await late.lookup();
  const pending=late.save(prefix);
  await late.leave();
  await pending;
  assert.equal(adds.length,0,'selection changed before the write');
  const racing=await visit();
  await racing.lookup();
  await first.save(prefix);
  assert.equal(adds.length,1);
  const key=adds[0];
  assert.deepEqual(JSON.parse(key),[binding.options.projectId,'member','F','doc:m1',first.read.url,7]);
  assert.equal(rows.get(key).until[1],3);
  assert.equal(rows.get(key).prefix.bytes.byteLength,3);
  const old=key.replace('doc:m1','12:0');
  rows.set(old,{...rows.get(key),key:old});
  assert.equal((await legacy.lookup()).prefix,undefined);
  assert.equal((await (await visit('member',7,true,'m2')).lookup()).prefix,undefined);
  assert.equal((await (await visit('other')).lookup()).prefix,undefined);
  assert.equal((await (await visit('member',8)).lookup()).prefix,undefined);
  const reloaded=await visit();
  const hit=await reloaded.lookup();
  assert.equal(hit.miss,true);
  assert.equal(hit.blob,undefined);
  assert.equal(await hit.prefix.bytes.text(),'abc');
  assert.equal(hit.prefix.etag,'v1');
  const entry=rows.get(key);
  rows.set(key,{...entry,prefix:{...entry.prefix,type:'video/'}});
  assert.equal((await (await visit()).lookup()).prefix,undefined);
  rows.set(key,{...entry,prefix:{...entry.prefix,end:4}});
  assert.equal((await (await visit()).lookup()).prefix,undefined);
  rows.set(key,entry);
  const {p,read}=reloaded;
  await p.send({type:'select',id:read.id});
  await flush();
  assert.equal(p.ready().selected,read.id);
  assert.ok(!p.ready().clipBytes);
  await p.send({type:'clipBytes',version:read.version,id:read.id,url:read.url,blob:video('abcdefgh')});
  await flush();
  await racing.save(prefix);
  assert.equal(rows.get(key).prefix,undefined);
  const full=await (await visit()).lookup();
  assert.equal(await full.blob.text(),'abcdefgh');
  assert.equal(full.prefix,undefined);
  const mac=await visit('member',7,true,'long',true);
  const large=new Blob([new Uint8Array(1048588)],{type:'video/mp4'});
  const range={bytes:large,offset:0,end:large.size-1,total:2000000,etag:'v2',seconds:5};
  await mac.lookup();
  await mac.save(range);
  const restored=await (await visit('member',7,true,'long',true)).lookup();
  assert.equal(restored.prefix.seconds,5);
  assert.equal(restored.prefix.bytes.size,large.size);
  assert.equal(restored.blob,undefined);
  assert.equal((await (await visit('member',7,true,'long')).lookup()).prefix,undefined);
});

test('a fresh worker recovers public video after a rejected Blob write only for the same viewer and revision', async () => {
  for (const failure of ['throw','abort','none','quota']) {
    const rows = new Map(), writes = [];
    const result = value => {
      const request = {result:value};
      queueMicrotask(() => request.onsuccess?.());
      return request;
    };
    const db = {transaction() {
      const tx = {objectStore:() => ({
        get:key => result(rows.get(key)),
        put:entry => {
          writes.push(entry.blob ? 'blob' : 'bytes');
          if (entry.blob && failure !== 'none') {
            tx.error = Error('cannot store blob');
            tx.error.name = failure === 'quota' ? 'QuotaExceededError' : 'DataCloneError';
            if (failure === 'throw') throw tx.error;
            queueMicrotask(() => tx.onabort?.());
          } else {
            rows.set(entry.key,structuredClone(entry));
            queueMicrotask(() => tx.oncomplete?.());
          }
        },
        openKeyCursor:() => result(null),
        index:() => ({openKeyCursor:() => {queueMicrotask(()=>tx.oncomplete());return result(null);}})
      })};
      return tx;
    }};
    const media = {indexedDB:{open:() => result(db)}, IDBKeyRange:{upperBound:x=>x,bound:()=>null},
      avatarPlayback:{lifetime:60000}, ArrayBuffer};
    const card = {...row('A'),avatarImageUrl:null,feedVideoUrl:'https://example.test/clip.mp4'};
    const fresh = () => worker(() => ({items:[card]}),'',undefined,undefined,media);
    const open = async (version, account = null) => {
      const w = fresh();
      const p = w.open(undefined,{account});
      w.revision(version);
      await flush();
      return p;
    };
    const p = await open(12);
    await p.send({type:'clipBytes',version:p.ready().version,id:card.id,url:card.feedVideoUrl,
      blob:new Blob(['clip'],{type:'video/mp4'})});
    await flush();
    assert.deepEqual(writes, failure === 'none' || failure === 'quota' ? ['blob'] : ['blob','bytes']);
    const same = (await open(12)).ready();
    if (failure === 'quota') { assert.ok(!same.clipBytes); continue; }
    assert.equal(await same.clipBytes.text(),'clip');
    assert.equal(same.clipBytes.type,'video/mp4');
    assert.ok(!(await open(13)).ready().clipBytes);
    assert.ok(!(await open(12,'other')).ready().clipBytes);
    for (const entry of rows.values()) {
      assert.equal(entry.until[1],4);
      entry.until = Date.now()-14*86400000;
    }
    assert.equal(await (await open(12)).ready().clipBytes.text(),'clip');
    for (const entry of rows.values()) entry.key += 'invalid';
    assert.ok(!(await open(12)).ready().clipBytes);
  }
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
  const ping = {type:'ping', project:binding.options.projectId, account:null, revision:'12:0',
    id:card.id, url:card.feedVideoUrl, decoderUrl:warm.objectUrl};
  await page.send(ping);
  assert.equal(page.events.at(-1).decoderUrl,warm.objectUrl);
  for (const change of [{project:'other'},{account:'other'},{id:'B'},{url:'other'},
      {revision:'11:0'},{decoderUrl:'blob:expired'}]) {
    await page.send({...ping,...change});
    assert.deepEqual(page.events.at(-1),{type:'pong'});
  }
  const reopened = w.open();
  await flush();
  assert.equal(reopened.ready().clipObjectUrl, warm.objectUrl);
  const {resolveObjectURL} = require('node:buffer');
  assert.equal(resolveObjectURL(warm.objectUrl).size, 4);
  w.revision(13);
  await flush();
  assert.equal(resolveObjectURL(warm.objectUrl), undefined);
  await page.send(ping);
  assert.deepEqual(page.events.at(-1),{type:'pong'});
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
  const third=w.open();
  assert.equal(third.ready(),undefined,'a REST result cannot act as a live subscription for a later reader');
  await flush();
  assert.equal(third.ready().selected,'B');
  w.revision(13);
  await flush();
  assert.equal(tab.ready().selected,'B');
});

test('an in-flight page cannot announce to a returning tab awaiting confirmation', async () => {
  let finish;
  const w = worker(() => new Promise(resolve => { finish = resolve; }), '&home=1');
  const first = w.open();
  w.revision(12);
  await flush();
  w.cached();
  const returning = w.open();
  finish({items:[row('A')]});
  await flush();
  const beforeConfirmation = returning.ready();
  w.revision(12);
  assert.equal(first.ready().selected, 'A');
  assert.equal(beforeConfirmation, undefined);
  await flush();
  assert.equal(returning.ready().selected, 'A');
  assert.equal(w.calls.pages, 1);
});

test('a failed revision probe between tabs is resumed once, only after reconnect', async () => {
  for (const query of ['&home=1', '&avatar=A', '']) {
    const attempts = [];
    let started;
    const pending = new Promise(resolve => { started = resolve; });
    const w = worker(() => ({items:[row('A')]}), query, undefined, () =>
      new Promise((resolve, reject) => {
        attempts.push({resolve, reject});
        started();
      }));
    const previous = w.open();
    w.revision(12);
    await flush();
    assert.equal(previous.ready().selected, 'A');
    const before = {...w.calls};
    w.cached();
    await pending;
    assert.equal(attempts.length, 1);
    await previous.send({type:'close'});
    attempts[0].reject(Error('connection interrupted during reload'));
    await flush();
    assert.equal(attempts.length, 1);
    const returning = w.open();
    const concurrent = w.open();
    assert.equal(returning.ready(), undefined);
    assert.equal(concurrent.ready(), undefined);
    await flush();
    assert.equal(attempts.length, 2, 'a page must not wait on a probe that no longer exists');
    attempts[1].resolve({ok:true,json:async () => ({fields:{revision:{timestampValue:'1970-01-01T00:00:12Z'}}})});
    await flush();
    assert.equal(returning.ready().selected, 'A');
    assert.equal(concurrent.ready().selected, 'A');
    assert.deepEqual(w.calls, before, 'reuse the confirmed page, portrait and subscription');
  }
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

test('Safari Home checks the selected public card before SDK startup even with a private neighbour', async () => {
  const card={...row('A'),hasFeedVideo:true,feedVideoUrl:'https://example.test/a.mp4'};
  const saved={revision:'12:0',pivot:'pivot',selected:'A',account:'member',until:Date.now()+60000,
    active:{cursor:'',page:{items:[card,{id:'B',isPublic:false}],checkpointVersion:1}}};
  let release, rejectModules, imports=0;
  const pending=new Promise(resolve=>{release=resolve;});
  const w=worker((_,data)=>{
    assert.deepEqual(data.checkpointIds,['A']);
    return pending;
  },'&home=home-safari-v12&checkpointVersion=1',undefined,undefined,{
    modules:()=>new Promise((_,reject)=>{rejectModules=reject;}),
    importScripts:()=>imports++,
  });
  const tab=w.open(saved,{account:'member',homeReload:true});
  await flush();
  assert.equal(tab.ready(),undefined);
  release({revision:'12:0',items:[card]});
  await flush();
  assert.equal(tab.ready()?.selected,'A');
  assert.equal(imports,0);
  rejectModules(Error('no imports'));
  await flush();
  assert.equal(w.live,1);
  await tab.send({type:'close',abandon:true});
});

test('Mac Safari Home hands off only the live poster before a refreshed page or clip',async()=>{
  const url='https://example.test/a.mp4';
  const item={...row('A'),hasFeedVideo:true,feedVideoUrl:url};
  const card={...item,feedVideoPoster:{source:url,url:'https://example.test/live.jpg'}};
  for(const changed of [false,true,'revision']){
    const saved={revision:'12:0',pivot:'pivot',selected:'A',account:'member',until:Date.now()+60000,
      active:{cursor:'',page:{items:[changed===true?item:card],checkpointVersion:1}}};
    let confirm,finish;
    const w=worker((_,request)=>new Promise(resolve=>{
      if(request.checkpointIds) confirm=resolve;
      else finish=resolve;
    }),'&home=home-safari-v14&checkpointVersion=1');
    const tab=w.open(saved,{account:'member',homeReload:true,reloadClip:{id:'A',url}});
    await flush();
    assert.equal(tab.ready(),undefined);
    confirm({revision:changed==='revision'?'13:0':'12:0',items:[card]});
    await flush();
    const first=tab.events.find(event=>event.active);
    assert.equal(first.pendingVideoClip,true);
    assert.equal(first.active.page.items[0].feedVideoPoster.url,card.feedVideoPoster.url);
    if(changed) {
      assert.equal(tab.ready(),first);
      finish({items:[card]});
      await flush();
    }
    assert.ok(!tab.ready().pendingVideoClip);
    await tab.send({type:'close',abandon:true});
  }
});

test('Mac Safari Home delivers the first authorized page before blocking SDK imports',async()=>{
  let resolvePage;
  const page=new Promise(resolve=>{resolvePage=resolve;});
  const steps=[];
  const w=worker(()=>{steps.push('page');return page;},'&home=home-safari-v12',undefined,
    async()=>({ok:true,json:async()=>({fields:{revision:{timestampValue:'1970-01-01T00:00:12Z'}}})}),
    {modules:async()=>{throw Error('unsupported');},importScripts(){steps.push('sdk');}});
  const tab=w.open(null,{account:'member',coldHome:true});
  await flush();
  const during=[...steps];
  resolvePage({items:[row('A')]});
  await flush();
  assert.deepEqual(during,['page']);
  assert.equal(tab.ready()?.selected,'A');
  assert.equal(w.live,1);
  assert.equal(w.calls.pages,1);
  await tab.send({type:'close',abandon:true});
});

test('only an actual Home publication check signals progress to its own reload',async()=>{
  for(const photoOnly of [true,false]){
    const card={...row('A'),...(!photoOnly && {hasFeedVideo:true,feedVideoUrl:'https://example.test/a.mp4'})};
    const saved={revision:'12:0',pivot:'pivot',selected:'A',account:'member',until:Date.now()+60000,
      active:{cursor:'',page:{items:[card]}},
      media:{account:'member',id:'A',photos:photoOnly,revision:'12:0',
        ...(photoOnly ? {photo:card.avatarImageUrl} : {video:card.feedVideoUrl})}};
    let release,checks=0,now=Date.now();
    const page={revision:'12:0',items:[card]};
    const w=worker(()=>++checks===1 ? page : new Promise(resolve=>{release=resolve;}),
      '&home=home-reload-v13&checkpointVersion=1',undefined,undefined,{Date:{now:()=>now}});
    const opts={account:'member',homeReload:true,...(photoOnly ? {photoAvatar:'A'} :
      {reloadClip:{id:'A',url:card.feedVideoUrl}})};
    const first=w.open(saved,opts);
    await flush();
    w.revision(12);
    await flush();
    const replies=[];
    const message={type:'guestReload',ticket:'one',id:'A',account:'member',photoOnly,
      version:first.ready().version,reply:{postMessage:value=>replies.push(value?.type ?? null),close(){}}};
    await first.send({...message,account:'other'});
    assert.deepEqual(replies,[null]);
    replies.length=0;
    const navigationStart=now;
    const pending=first.send(message);
    await flush();
    try {assert.deepEqual(replies,['home-check']);}
    finally {
      // The response can take longer than the old navigation deadline.
      // It still belongs to this one reload, never to the next reader.
      now+=1500;
      release?.(page);
    }
    await pending;
    assert.deepEqual(replies,['home-check',null]);
    const next=w.open(saved,{...opts,navigationStart,ticket:'one'});
    await flush();
    assert.equal(next.ready()?.selected,'A');
    assert.equal(checks,2);
    const repeat=w.open(saved,{...opts,navigationStart,ticket:'one'});
    await flush();
    assert.equal(repeat.ready(),undefined);
    assert.equal(checks,3);
    release(page);
    await flush();
    await repeat.send({type:'close',abandon:true});
    await first.send({type:'close',abandon:true});
    await next.send({type:'close',abandon:true});
  }
});

test('Home photo reload uses only its own public revision check once',async()=>{
  for (const change of ['none','ticket','photo','account','revoked','selection','revision']) {
    const card=row('A');
    const saved={revision:'12:0',pivot:'pivot',selected:'A',account:'member',until:Date.now()+60000,
      active:{cursor:'',page:{items:[card]}},
      media:{account:'member',id:'A',photos:true,photo:card.avatarImageUrl,revision:'12:0'}};
    let checks=0;
    const w=worker((_,data)=>{
      if(!data.checkpointIds) return {items:[row('B')]};
      checks++;
      return {revision:'12:0',items:checks===1 || (checks===2 && change!=='revoked') ? [card] : [row('B')]};
    },'&home=home-reload-v12&checkpointVersion=1');
    const opts={account:'member',homeReload:true,photoAvatar:'A'};
    const first=w.open(saved,opts);
    await flush();
    w.revision(12);
    await flush();
    const navigationStart=Date.now();
    await first.send({type:'guestReload',ticket:'one',id:'A',account:'member',photoOnly:true,
      version:first.ready().version,reply:{postMessage(){},close(){}}});
    const opening={...opts,navigationStart,ticket:change==='ticket'?'other':'one'};
    if(change==='photo')saved.media.photo='other';
    if(change==='account')saved.media.account='other';
    if(change==='selection')opening.photoAvatar='B';
    if(change==='revision')saved.media.revision='old';
    const next=w.open(saved,opening);
    await flush();
    if(change==='none'){
      assert.equal(checks,2);
      assert.equal(next.ready()?.selected,'A');
      const repeat=w.open(saved,opening);
      await flush();
      assert.ok(!repeat.events.some(e=>e.selected==='A'));
    }else assert.ok(!next.events.some(e=>e.selected==='A'),change);
    await first.send({type:'close',abandon:true});
    await next.send({type:'close',abandon:true});
  }
});
