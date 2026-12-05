const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const source = fs.readFileSync(require.resolve('../web/guest-discovery-start.js'), 'utf8');
const cache = fs.readFileSync(require.resolve('../web/avatar-playback-v1.js'), 'utf8');
const html = fs.readFileSync(require.resolve('../web/index.html'), 'utf8');
const homePreload = html.slice(html.indexOf('    function homePlaybackSeconds('), html.indexOf('    let warmHomeClip ='));
const binding = {options:{projectId:'demo-guest'}, build:'test', sdk:'1.2.3'};
const key = 'hauau.guest.discovery.v1.demo-guest';
const row = {id:'p', isPublic:true, hasFeedVideo:true, feedVideoUrl:'https://example.test/clip.mp4'};
const confirmed = {revision:'9:0', version:2, selected:row.id,
  active:{cursor:'',page:{items:[row]}}};
const checkpoint = {id:row.id, video:row.feedVideoUrl, seconds:3.38, photos:false, revision:'9:0'};

function visit(type, {withShareTab = false, fromFavorites = false, fromSignIn = false, memberHome = false, signedIn = fromFavorites || memberHome, storage} = {}) {
  const saved = storage ?? new Map([[key, JSON.stringify({...confirmed, media:checkpoint})], [key+'.tab', 'visit']]);
  const events = {}, sent = [], navigation = [], shareTabs = [], channels = [], timers = new Map();
  const port = {postMessage:m=>sent.push(m), start(){}, close(){}};
  const handlers = {addEventListener:(name, fn)=>{events[name] = fn;}, removeEventListener:name=>delete events[name]};
  const window = {...handlers, open:(...args)=>shareTabs.push(args)};
  const videos = [];
  const img = {dataset:{}, complete:true, naturalWidth:100, getAttribute(name){return this[name];}};
  const footer = {dataset:{}, contains:node=>node === footer.child, replaceChildren:node=>{footer.child=node;}};
  const panel = {closest:()=>null, querySelector:selector=>selector === 'footer' ? footer : selector === 'img' ? img :
    selector === 'img[data-video-frame]' ? ('videoFrame' in img.dataset ? img : null) : {},
    prepend:v=>{v.isConnected = true;}, append:rail=>{panel.rail=rail;panel.portrait=rail.querySelector('img');}};
  const home = {dataset:{}, querySelector:selector=>selector === '[data-guest-preview]' ? panel : null};
  const document = {...handlers, baseURI:'https://example.test/', documentElement:{lang:'de'},
    createElement(tag) {
      if (tag === 'aside') {
        return {dataset:{}, append(controls){this.controls=controls;}, contains(el){return this.controls.iframe === el;},
          querySelector(tag){return this.controls[tag];}, addEventListener(name,fn){this[name]=fn;}};
      }
      if (tag === 'img') return {dataset:{}, parentElement:{setAttribute(){}}, getAttribute(name){return this[name];},
        removeAttribute(name){delete this[name];}};
      if (tag === 'iframe') return {dataset:{}, setAttribute(){}, addEventListener(){}};
      if (tag === 'canvas') return {getContext:()=>({drawImage(){}}), toDataURL:()=> 'data:image/webp;base64,YQ=='};
      assert.equal(tag, 'video');
      const video = {dataset:{}, duration:15, currentTime:0, readyState:4, videoWidth:100, videoHeight:100,
        closest:()=>panel, getBoundingClientRect:()=>({height:100}),
        play:()=>Promise.resolve(), pause(){}, removeAttribute(){}, load(){}, remove(){}};
      videos.push(video);
      return video;
    },
    querySelectorAll:()=>videos.filter(v=>v.isConnected),
    getElementById:id=>id === 'home-start'
      ? (fromFavorites || fromSignIn ? null : home)
      : id === 'avatar-rail-start' ? {content:{cloneNode:()=>({
        img:document.createElement('img'),iframe:document.createElement('iframe')
      })}} : {textContent:JSON.stringify(binding)}};
  const location = {hash:memberHome ? '' : fromFavorites ? '#/favorites' : fromSignIn ? '#/sign-in' : '#/explore',
    hostname:'example.test', assign:url=>navigation.push(url)};
  const login = JSON.stringify({project:binding.options.projectId, uid:'viewer', login:1});
  vm.runInNewContext(cache + '\n' + source, {
    window, document, URL, AbortController, crypto:{randomUUID:()=> 'fresh'},
    publicAvatarVisit:()=>location.hash.startsWith('#/feed/') ? location.hash.slice(7) : '',
    avatarStartupScope:()=>location.hash.startsWith('#/feed/') ? location.hash.slice(7) : memberHome && !location.hash ? '/home' : '',
    returningAvatarMember:()=>signedIn,
    fetch:async()=>({ok:true,text:async()=>''}),
    performance:{getEntriesByType:()=>[{type}]}, navigator:{onLine:true},
    location,
    SharedWorker:class {constructor(){this.port = port;}},
    BroadcastChannel:withShareTab ? class {
      constructor(){ channels.push(this); this.messages=[]; }
      postMessage(data){ this.messages.push(data); }
      close(){ this.closed=true; }
    } : undefined,
    localStorage:{getItem:k=>signedIn && k==='hauau.profile.login.'+binding.options.projectId ? login : null,
      setItem(){}},
    sessionStorage:{getItem:k=>saved.get(k), setItem:(k,v)=>saved.set(k,v), removeItem:k=>saved.delete(k)},
    setTimeout(fn,ms){timers.set(fn,ms);return fn;}, clearTimeout(fn){timers.delete(fn);},
  });
  return {window, get video(){return videos[0];}, videos, img, panel, footer, saved, sent, navigation, events, shareTabs, channels, timers, location, login,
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

test('signed-in home reload resumes one confirmed video only for the matching account and revision', () => {
  const login = JSON.stringify({project:binding.options.projectId,uid:'viewer',login:1});
  const scopedKey = key + '.' + binding.build + './home';
  for (const [account, revision, expected] of [
    [login, confirmed.revision, checkpoint.seconds],
    ['other-login', confirmed.revision, 0],
    [login, '10:0', 0],
  ]) {
    const saved = {...confirmed, account, media:{...checkpoint,account}};
    const v = visit('reload', {memberHome:true, storage:new Map([[scopedKey,JSON.stringify(saved)]])});
    assert.equal(v.sent[0].explore,true);
    assert.equal(Boolean(v.sent[0].saved),account === login);
    assert.equal(v.videos.length,0);
    v.confirm({...confirmed,revision});
    const player = v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,'/home');
    assert.equal(player,v.video);
    assert.equal(player.isConnected,true);
    player.onloadedmetadata?.();
    assert.equal(player.currentTime,expected);
    v.confirm({...confirmed,revision});
    assert.equal(v.videos.length,1);
  }
});

test('warm home decoder seeks once at metadata, using the running clock across a loop', () => {
  const account = 'member', objectUrl = 'blob:https://example.test/clip';
  const media = {...checkpoint, account, playingAt:1000, duration:15, rate:1, seconds:14.98, decoderUrl:objectUrl};
  let now = 1010, seek;
  const v = {play:async()=>{},addEventListener:(type, fn) => {assert.equal(type,'loadedmetadata'); seek=fn;}};
  const saved = {...confirmed, account, media};
  const ctx = vm.createContext({Date:{now:()=>now}, performance:{getEntriesByType:()=>[{type:'reload'}]},
    avatarStartupScope:()=>'/home', avatarPlayback:{login:()=>account,read:()=>saved}, location:{origin:'https://example.test'},
    sessionStorage:{getItem:()=>JSON.stringify(saved)},
    document:{getElementById:()=>({textContent:JSON.stringify(binding)}), createElement:()=>v}});
  const prime = vm.runInContext(homePreload + '\npreloadHomeClip', ctx);
  assert.equal(prime().video, v);
  assert.equal(v.src, objectUrl);
  now = 1080;
  seek();
  assert.ok(Math.abs(v.currentTime - 0.06) < 0.00001);
  for (const change of [{account:'different'}, {photos:true}, {revision:'old'}, {id:'other'},
      {decoderUrl:'https://example.test/clip.mp4'}, {playingAt:undefined}]) {
    saved.media = {...media, ...change};
    assert.equal(prime(), undefined);
  }
  saved.media = media;
  now = 3000;
  assert.equal(prime(), undefined);
});

test('signed-out discovery preloads on /sign-in and resumes the decoder without a still on its first reload', () => {
  const entry = visit('navigate', {fromSignIn:true});
  assert.equal(entry.sent[0].type, 'open');
  entry.window.hauauGuestWatch(binding.options.projectId, ()=>{});
  entry.confirm(confirmed);
  assert.equal(entry.video.preload, 'auto');
  assert.equal(entry.video.dataset.avatar, row.id);
  entry.location.hash = '#/explore';
  const playing = entry.window.hauauGuestReloadPlayer(row.id, row.feedVideoUrl);
  assert.equal(playing, entry.video);
  playing.isConnected = true;
  playing.currentTime = 7.25;
  entry.window.hauauGuestMedia(row.id, null, row.feedVideoUrl, false);
  entry.events.pagehide({persisted:false});
  const saved = JSON.parse(entry.saved.get(key)).media;
  assert.equal(saved.seconds, 7.25);
  assert.equal(saved.frame, undefined);
  const reload = visit('reload', {storage:entry.saved});
  assert.equal(reload.videos.length, 0);
  reload.confirm(confirmed);
  reload.video.onloadedmetadata();
  assert.equal(reload.video.currentTime, 7.25);
  assert.equal(reload.video.poster, undefined);
  assert.equal(reload.img.hidden, true);
  reload.video.onplaying();
  reload.confirm(confirmed); // The worker can redraw while Flutter is starting.
  assert.equal(reload.img.hidden, true);
  assert.equal(reload.videos.length, 1);
  assert.equal(reload.window.hauauGuestReloadPlayer(row.id, row.feedVideoUrl), reload.video);
  // A different avatar can use the very same clip URL.
  const other = {...row, id:'other'};
  reload.window.hauauGuestSelect(other.id);
  reload.confirm({...confirmed, selected:other.id, active:{page:{items:[other]}}});
  const next = reload.window.hauauGuestReloadPlayer(other.id, row.feedVideoUrl);
  assert.notEqual(next, reload.video);
  assert.equal(next.poster, undefined);
  assert.equal(next.currentTime, 0);
  assert.equal(reload.img.hidden, true);
});

test('a signed-in explore reload ignores a previous guest poster', () => {
  const media = {...checkpoint, account:null, build:binding.build, frame:'data:image/webp;base64,YQ=='};
  const storage = new Map([[key, JSON.stringify({...confirmed,media})]]);
  const member = visit('reload', {signedIn:true,storage});
  member.confirm(confirmed);
  assert.equal(member.video.poster, undefined);
  assert.equal(member.img.hidden, true);
});

test('a warm guest reload keeps one local portrait, ignores a legacy still, and reserves full-sized photos for the gallery', () => {
  const url = 'https://example.test/portrait.jpg';
  const card = {...row, avatarImageUrl:url};
  const state = {...confirmed, active:{page:{items:[card]}}};
  const thumb = {url, revision:state.revision, frame:'data:image/webp;base64,Yg=='};
  const media = {...checkpoint, account:null, build:binding.build, frame:'data:image/webp;base64,YQ=='};
  const guest = visit('reload', {storage:new Map([[key, JSON.stringify({...state, thumb, media})]])});
  guest.confirm(state);
  const portrait = guest.panel.portrait;
  assert.equal(portrait.src, thumb.frame);
  assert.equal(portrait.dataset.avatarPortrait, card.id);
  const rail = guest.panel.rail;
  const controls = rail.querySelector('iframe');
  assert.equal(controls.dataset.avatarRail, card.id);
  rail.click({target:{closest:()=>({dataset:{shortcut:'fanclub'}})}});
  assert.deepEqual(JSON.parse(controls.dataset.railIntent), {action:'fanclub',request:-1});
  assert.equal(guest.window.hauauGuestPoster(url, true), thumb.frame);
  assert.equal(guest.window.hauauGuestPoster(url), url);
  assert.equal(guest.video.poster, undefined);
  guest.confirm(state);
  assert.equal(guest.panel.portrait, portrait);
  guest.confirm({...state, version:state.version+1, revision:'new'});
  assert.equal(guest.window.hauauGuestPoster(url, true), url);
  assert.equal(portrait.src, undefined);
});

test('after a build update the confirmed guest clip keeps its time and drops its outdated poster', () => {
  const media = {...checkpoint, account:null, build:'older', frame:'data:image/webp;base64,YQ=='};
  const storage = new Map([[key, JSON.stringify({...confirmed,media})]]);
  const guest = visit('reload', {storage});
  guest.confirm(confirmed);
  guest.video.onloadedmetadata();
  assert.equal(guest.video.currentTime, checkpoint.seconds);
  assert.equal(guest.video.poster, undefined);
  assert.equal(guest.img.hidden, true);
});

test('guest discovery uses one adoptable avatar caption while its live video is already playing', () => {
  const guest = visit('reload');
  const card = {...row, nickname:'Struppi', shortBio:'Eine Beschreibung'};
  const data = {...confirmed, active:{page:{items:[card]}}};
  guest.confirm(data);
  const frame = guest.footer.child;
  assert.equal(frame.dataset.avatarCaption, card.id);
  assert.equal(guest.footer.hidden, false);
  guest.video.onplaying();
  guest.confirm(data);
  assert.equal(guest.footer.child, frame);
  assert.equal(guest.img.hidden, true);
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
  const v = visit('reload', {withShareTab:true});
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

test('opening a favorite prepares one confirmed video and only uses a matching video frame as its poster', () => {
  const hero = 'https://example.test/hero.jpg';
  const frame = 'data:image/webp;base64,dmlkZW8=';
  const card = {...row, avatarImageUrl:hero, imageUrls:[hero]};
  const state = {...confirmed, photo:hero, active:{cursor:'',page:{items:[card]}}};
  for (const source of [undefined, row.feedVideoUrl, 'https://example.test/previous.mp4']) {
    const v = visit('navigate', {fromFavorites:true});
    if (source) {
      const media = {...checkpoint, account:v.login, video:source, frame};
      v.saved.set(key+'.'+binding.build+'.'+row.id, JSON.stringify({...state, media}));
    }
    v.location.hash = '#/feed/'+row.id;
    v.window.hauauGuestWatch(binding.options.projectId, ()=>{}, row.id);
    assert.equal(v.videos.length, 0);
    v.confirm(state);
    const player = v.window.hauauGuestReloadPlayer(row.id, row.feedVideoUrl);
    assert.ok(player);
    assert.equal(player, v.video);
    assert.equal(player.src.split('#')[0], row.feedVideoUrl);
    assert.equal(player.poster, source === row.feedVideoUrl ? frame : undefined);
    v.confirm({...state});
    assert.equal(v.window.hauauGuestReloadPlayer(row.id, row.feedVideoUrl), player);
    assert.equal(v.videos.length, 1);
  }
});
