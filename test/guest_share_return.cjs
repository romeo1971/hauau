const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const source = fs.readFileSync(require.resolve('../web/guest-discovery-start.js'), 'utf8');
const binding = {options:{projectId:'demo-guest'}, build:'test', sdk:'1.2.3'};
const key = 'hauau.guest.discovery.v1.demo-guest';
const row = {id:'p', isPublic:true, hasFeedVideo:true, feedVideoUrl:'https://example.test/clip.mp4'};
const confirmed = {revision:'9:0', version:2, selected:row.id,
  active:{cursor:'',page:{items:[row]}}};
const checkpoint = {id:row.id, video:row.feedVideoUrl, seconds:3.38, photos:false, revision:'9:0'};

function visit(type, withShareTab = false) {
  const saved = new Map([[key, JSON.stringify({...confirmed, media:checkpoint})], [key+'.tab', 'visit']]);
  const events = {}, sent = [], navigation = [], shareTabs = [], channels = [], timers = new Map();
  const port = {postMessage:m=>sent.push(m), start(){}, close(){}};
  const handlers = {addEventListener:(name, fn)=>{events[name] = fn;}, removeEventListener:name=>delete events[name]};
  const window = {...handlers, open:(...args)=>shareTabs.push(args)};
  const video = {dataset:{}, duration:15, currentTime:0, readyState:4,
    play:()=>Promise.resolve(), pause(){}, removeAttribute(){}, load(){}, remove(){}};
  const panel = {querySelector:()=>({}), prepend:v=>{v.isConnected = true;}};
  const document = {...handlers, baseURI:'https://example.test/', createElement:()=>video,
    getElementById:id=>id === 'home-start' ? {querySelector:()=>panel} : {textContent:JSON.stringify(binding)}};
  vm.runInNewContext(source, {
    window, document, URL, crypto:{randomUUID:()=> 'fresh'},
    performance:{getEntriesByType:()=>[{type}]}, navigator:{onLine:true},
    location:{hash:'#/explore', hostname:'example.test', assign:url=>navigation.push(url)},
    SharedWorker:class {constructor(){this.port = port;}},
    BroadcastChannel:withShareTab ? class {
      constructor(){ channels.push(this); this.messages=[]; }
      postMessage(data){ this.messages.push(data); }
      close(){ this.closed=true; }
    } : undefined,
    localStorage:{getItem:()=>null},
    sessionStorage:{getItem:k=>saved.get(k), setItem:(k,v)=>saved.set(k,v), removeItem:k=>saved.delete(k)},
    setTimeout(fn,ms){timers.set(fn,ms);return fn;}, clearTimeout(fn){timers.delete(fn);},
  });
  return {window, video, saved, sent, navigation, events, shareTabs, channels, timers,
    confirm:data=>port.onmessage({data:{type:'state',...data}})};
}

test('Back restores the selected clip at 3.38s only after the matching public revision', () => {
  const v = visit('back_forward');
  assert.equal(v.sent[0].saved.media.seconds, 3.38);
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl), null);
  v.confirm(confirmed);
  assert.equal(v.video.currentTime, 3.38);
  v.video.currentTime = 0; // A streaming source can reset the initial seek at metadata load.
  v.video.onloadedmetadata();
  assert.equal(v.video.currentTime, 3.38);

  const changed = visit('back_forward');
  changed.confirm({...confirmed,revision:'10:0'});
  assert.equal(changed.video.currentTime, 0);
  assert.equal(changed.video.poster, undefined);
  assert.equal(visit('navigate').sent[0].saved, undefined);
});

test('a guest share returns to its existing panel owner when the browser preserves the page', () => {
  const v = visit('reload');
  v.confirm(confirmed);
  v.window.hauauGuestWatch(binding.options.projectId, ()=>{});
  let returns = 0;
  const share = id=>v.window.hauauGuestOpenShare(id, 'https://wa.me/', ()=>returns++);
  assert.equal(share('another-avatar'), false);
  assert.equal(share(row.id), true);
  assert.equal(share(row.id), true);
  assert.equal(v.navigation.length, 1);
  v.window.hauauGuestMedia(row.id, null, row.feedVideoUrl, false);
  v.events.pagehide({persisted:true});
  assert.equal(v.sent.some(m=>m.type === 'close'), false);
  v.events.pageshow({persisted:true});
  assert.equal(returns, 1);
  assert.equal(share(row.id), true);
  assert.equal(v.navigation.length, 2);
});

test('WhatsApp uses one native history entry in the avatar tab even when popups are available', () => {
  const v = visit('reload', true);
  v.confirm(confirmed);
  v.video.currentTime = 3.38; // Current frame when the viewer taps Share.
  v.window.hauauGuestWatch(binding.options.projectId, ()=>{});
  v.window.hauauGuestMedia(row.id, null, row.feedVideoUrl, false);
  const url = 'https://wa.me/?text=Struppi';
  v.window.hauauGuestOpenShare(row.id, url, ()=>{});
  v.window.hauauGuestOpenShare(row.id, url, ()=>{});
  assert.deepEqual(v.navigation, [url]);
  assert.equal(v.shareTabs.length, 0);
  assert.equal(JSON.parse(v.saved.get(key)).media.seconds, 3.38);
});
