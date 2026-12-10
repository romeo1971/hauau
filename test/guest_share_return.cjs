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

test('Home paints the incoming avatar’s confirmed counts until its live values arrive', () => {
  const panel = fs.readFileSync(require.resolve('../assets/community/avatar_panel_v3.html'), 'utf8');
  const shared = panel.split('// BEGIN shared feed paint')[1].split('// END shared feed paint')[0];
  const paint = vm.runInNewContext(shared + '\npaintFeedRail');
  const buttons = new Map();
  const rail = {
    classList: {toggle() {}},
    querySelector(selector) {
      if (!buttons.has(selector)) {
        const label = {};
        buttons.set(selector, {classList: this.classList, style: {setProperty() {}},
          setAttribute() {}, querySelector: () => label});
      }
      return buttons.get(selector);
    },
  };
  function counts(state) {
    paint(rail, {ready: true, signedIn: true, visible: true, ...state});
    return ['like', 'comments'].map(action =>
      rail.querySelector('[data-act=' + action + ']').querySelector('.card-side-count').textContent);
  }
  assert.deepEqual(counts({hearts: 17, count: 3}), ['17', '3']);
  assert.deepEqual(counts({previewOnly: true, swipeCounts: {hearts: 2, comments: 8}}), ['2', '8']);
  assert.deepEqual(counts({hearts: 2, count: 9}), ['2', '9']);
  assert.deepEqual(counts({previewOnly: true, swipeCounts: {hearts: 17, comments: 3}}), ['17', '3']);
  assert.deepEqual(counts({previewOnly: true, swipeCounts: {hearts: 0, comments: null}}), ['0', '']);
  assert.deepEqual(counts({previewOnly: true}), ['', '']);
});

test('Home distinguishes two active wheel strokes from momentum and small continuous packets', () => {
  const script = html.match(/<script id="avatar-wheel-input">([\s\S]*?)<\/script>/)[1];
  let handle;
  const window = {addEventListener:(_, fn) => { handle = fn; }};
  vm.runInNewContext(script, {window});
  function wheel(timeStamp, deltaY, momentum, wheelDeltaY = -3 * deltaY) {
    handle({timeStamp, deltaY, momentum, deltaX:0, deltaMode:0, wheelDeltaY});
    return window.hauauAvatarWheelPhase(timeStamp);
  }
  assert.equal(wheel(100, 555, false), 'start');
  assert.equal(wheel(167, 555, false), 'start');
  assert.equal(wheel(174, 555, false, -120), 'start');
  assert.equal(wheel(180, 32, false), '');
  assert.equal(wheel(197, 40, false), '');
  assert.equal(wheel(206, 85.4, false, -120), 'start');
  assert.equal(wheel(240, 85.4, false, -120), 'start');
  assert.equal(wheel(260, 12, true), 'momentum');
  assert.equal(wheel(420, 3, true), 'momentum');
  assert.equal(wheel(430, -38, false), 'start');
  assert.equal(window.hauauAvatarWheelPhase(260), '');
  assert.equal(wheel(500, -555, undefined, 120), 'start');
});

test('avatar-chat links use the same public feed start as the Flutter route', () => {
  const route = html.slice(html.indexOf('    function publicAvatarVisit()'), html.indexOf('    function memberHomeLogin()'));
  const resolve = hash => vm.runInNewContext(route + '\npublicAvatarVisit()', {location:{hash}, URLSearchParams});
  assert.equal(resolve('#/avatar-chat?avatarId=p'), 'p');
  assert.equal(resolve('#/avatar-chat?avatarId=p&mode=private'), 'p');
  assert.equal(resolve('#/feed/p?view=owner'), '');
  assert.equal(resolve('#/avatar-chat?avatarId=a%2Fb'), '');
});

test('confirmed counts and favorite survive a pending personal heart, and later confirmed changes win', () => {
  const project = visit('reload',{signedIn:true,directAvatar:true}).window.hauauConfirmedFeedControls;
  const initial = project(null,{ready:true,hearts:1,count:1,visible:true,
    heartConfirmed:false,favoriteConfirmed:true,favoriteSelected:true});
  assert.deepEqual({...initial},{hearts:1,count:1,visible:true,favoriteSelected:true});
  const pending = project(initial,{ready:false,favoriteConfirmed:false,favoriteSelected:false});
  assert.deepEqual({...pending},{...initial});
  const changed = project(pending,{ready:true,hearts:0,count:0,visible:false,heartConfirmed:true,liked:false,
    favoriteConfirmed:true,favoriteSelected:false});
  assert.deepEqual({...changed},{hearts:0,count:0,visible:false,liked:false,favoriteSelected:false});
});

test('refresh prepares the returning player before the guest landing can paint', () => {
  const [head, body] = html.split('</head>');
  const cacheScript = head.indexOf('<script src="avatar-playback-v1.js"');
  const warmPlayer = head.indexOf('let warmHomeClip = preloadHomeClip()');
  const paintGuard = head.indexOf('<script src="hero-media-start.js');
  assert.ok(cacheScript >= 0 && cacheScript < warmPlayer && warmPlayer < paintGuard);
  const landingScript = body.indexOf('<script src="guest-landing.js"');
  const discoveryScript = body.indexOf('<script src="guest-discovery-start.js');
  assert.ok(landingScript >= 0 && landingScript < discoveryScript);
});

test('only a matching guest clip or selected public photo can hold the first paint for decoded media', () => {
  const guard = fs.readFileSync(require.resolve('../web/hero-media-start.js'), 'utf8');
  for (const [media, shouldBlock] of [
    [undefined, false],
    [{...checkpoint, photos:true}, false],
    [{...checkpoint, photos:true, photo:'public-photo'}, true],
    [{...checkpoint, photos:true, photo:'old-photo'}, false],
    [{...checkpoint, id:'other'}, false],
    [{...checkpoint, revision:'old'}, false],
    [checkpoint, true],
  ]) {
    const scripts = [];
    vm.runInNewContext(guard, {
      URL, window:{}, location:{hash:'#/explore'}, crypto:{randomUUID:()=> 'paint'},
      performance:{getEntriesByType:()=>[{type:'reload'}]},
      sessionStorage:{getItem:()=> 'returning-tab'},
      avatarPlayback:{login:()=>null, read:()=>({...confirmed, media,active:{page:{items:[{...row,avatarImageUrl:'public-photo'}]}}})},
      publicAvatarVisit:()=>'', avatarStartupScope:()=>'',
      navigator:{onLine:true, serviceWorker:{controller:{scriptURL:'https://example.test/hero-media-worker.js'},
        addEventListener(){}, register:async()=>{}}},
      document:{baseURI:'https://example.test/', getElementById:()=>({textContent:JSON.stringify(binding)}),
        documentElement:{classList:{add(){}}}, head:{append:script=>scripts.push(script)},
        createElement:()=>({setAttribute(key,value){this[key]=value;}})},
    });
    assert.equal(scripts.some(script => script.blocking === 'render'), shouldBlock);
  }
});

function visit(type, {withShareTab = false, fromFavorites = false, fromSignIn = false, guestHome = false, memberHome = false, directAvatar = false, signedIn = fromFavorites || memberHome || directAvatar, storage, fetchPhoto} = {}) {
  const saved = storage ?? new Map([[key, JSON.stringify({...confirmed, media:checkpoint})], [key+'.tab', 'visit']]);
  const events = {}, sent = [], navigation = [], shareTabs = [], channels = [], timers = new Map();
  const ports = [];
  const handlers = {addEventListener:(name, fn)=>{events[name] = fn;}, removeEventListener:name=>delete events[name]};
  const window = {...handlers, open:(...args)=>shareTabs.push(args)};
  const videos = [], intersections = new Map();
  class TestImage {
    style = {};
    dataset = {};
    complete = true;
    naturalWidth = 100;
    getAttribute(name) { return this[name]; }
    decode() { return Promise.resolve(); }
    replaceWith(other) { img = other; }
  }
  let img = new TestImage();
  const footer = {dataset:{}, contains:node=>node === footer.child, replaceChildren:node=>{footer.child=node;}};
  const panel = {closest:()=>null, querySelector:selector=>selector === 'footer' ? footer : selector === 'img' ? img :
    selector === 'img[data-video-frame]' ? ('videoFrame' in img.dataset ? img : null) : {},
    prepend:v=>{v.isConnected = true;}, append:rail=>{panel.rail=rail;panel.portrait=rail.querySelector('img');}};
  const home = {dataset:{}, querySelector:selector=>selector === '[data-guest-preview]' ? panel : null};
  const document = {...handlers, baseURI:'https://example.test/', documentElement:{lang:'de'},
    body:{append(element){element.isConnected=true; element.parentNode=this;}},
    createElement(tag) {
      if (tag === 'div') return {dataset:{}, querySelector:home.querySelector, contains:el=>el===panel,
        append(){}, remove(){this.isConnected=false;}};
      if (tag === 'aside') {
        return {dataset:{}, append(controls){this.controls=controls;}, contains(el){return this.controls.iframe === el;},
          querySelector(tag){return this.controls[tag];}, addEventListener(name,fn){this[name]=fn;}};
      }
      if (tag === 'img') return {dataset:{}, parentElement:{setAttribute(){}}, getAttribute(name){return this[name];},
        removeAttribute(name){delete this[name];}};
      if (tag === 'iframe') {
        const frame = {dataset:{}, setAttribute(){}, addEventListener(){}};
        frame.contentWindow = {postMessage:raw=>{frame.state=JSON.parse(raw);}};
        return frame;
      }
      if (tag === 'canvas') return {getContext:()=>({drawImage(){}}), toDataURL:()=> 'data:image/webp;base64,YQ=='};
      assert.equal(tag, 'video');
      const video = {dataset:{}, style:{}, duration:15, currentTime:0, readyState:4, videoWidth:100, videoHeight:100,
        closest:()=>panel, getBoundingClientRect:()=>({height:100}),
        paused:true, play(){this.paused=false; return Promise.resolve();}, pause(){this.paused=true;},
        removeAttribute(name){delete this[name];}, load(){}, remove(){}};
      videos.push(video);
      return video;
    },
    querySelector:selector=>selector === '.hauau-start-nav:not([hidden])' && signedIn ? {} : null,
    querySelectorAll:()=>videos.filter(v=>v.isConnected),
    getElementById:id=>id === 'home-start'
      ? (fromFavorites || fromSignIn || guestHome ? null : home)
      : id === 'home-intro' ? {content:{cloneNode:()=>({})}} : id === 'avatar-rail-start' ? {content:{cloneNode:()=>({
        img:document.createElement('img'),iframe:document.createElement('iframe')
      })}} : {textContent:JSON.stringify(binding)}};
  const location = {hash:directAvatar ? '#/feed/' + row.id : memberHome || guestHome ? '' : fromFavorites ? '#/favorites' : fromSignIn ? '#/sign-in' : '#/explore',
    hostname:'example.test', assign:url=>navigation.push(url)};
  const login = JSON.stringify({project:binding.options.projectId, uid:'viewer', login:1});
  vm.runInNewContext(cache + '\n' + source, {
    window, document, URL, Image:TestImage, AbortController, AbortSignal, crypto:{randomUUID:()=> 'fresh'},
    IntersectionObserver:class {
      constructor(notify){this.notify=notify;}
      observe(slot){this.slot=slot; intersections.set(slot,this.notify);}
      disconnect(){intersections.delete(this.slot);}
    },
    createImageBitmap:async()=>({width:200,height:200,close(){}}),
    publicAvatarVisit:()=>location.hash.startsWith('#/feed/') ? location.hash.slice(7) : '',
    avatarStartupScope:()=>location.hash.startsWith('#/feed/') ? location.hash.slice(7) : memberHome && !location.hash ? '/home' : '',
    returningAvatarMember:()=>signedIn, returningOwnerShell:false,
    fetch:(url,options)=>options?.cache === 'force-cache' && fetchPhoto
      ? fetchPhoto(url) : Promise.resolve({ok:true,text:async()=>''}),
    performance:{getEntriesByType:()=>[{type}]}, navigator:{onLine:true},
    location,
    SharedWorker:class {constructor(){this.port = {postMessage:m=>sent.push(m), start(){}, close(){}}; ports.push(this.port);}},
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
  return {window, get video(){return videos[0];}, videos, get img(){return img;}, panel, footer, saved, sent, navigation, events, shareTabs, channels, timers, location, login,
    ports, intersections, signIn:()=>{
      signedIn = true;
      window.hauauAvatarViewer = () => login;
      location.hash = '';
    },
    confirm:data=>ports.at(-1).onmessage({data:{type:'state',...data}})};
}

test('a direct avatar opened before Auth resolves checkpoints its video under the confirmed member', () => {
  const v = visit('navigate',{directAvatar:true,signedIn:false});
  v.confirm(confirmed);
  v.signIn();
  v.location.hash = '#/feed/'+row.id;
  v.events['hauau-avatar-viewer']();
  assert.equal(v.sent.at(-1).account,v.login);
  v.confirm(confirmed);
  v.window.hauauGuestMedia(row.id,'photo',row.feedVideoUrl,false,row.id);
  v.events.pagehide({persisted:false});
  const name = 'hauau.playback.v1.'+JSON.stringify([binding.options.projectId,row.id,v.login]);
  const checkpoint = JSON.parse(v.saved.get(name));
  assert.equal(checkpoint.account,v.login);
  assert.equal(checkpoint.media.photos,false);
  assert.equal(checkpoint.media.video,row.feedVideoUrl);
});

test('the login form, Home and the next swipe use their prepared video elements', () => {
  const v = visit('navigate',{guestHome:true});
  assert.equal(v.window.hauauGuestResume(row.id,'/home'),'');
  v.window.hauauHomeLoginForm(true,false);
  const port = v.ports.at(-1);
  assert.equal(v.sent.at(-1).type,'prepareLogin');
  const second = {...row,id:'second',feedVideoUrl:'https://example.test/second.mp4'};
  const page = {items:[row,second],next:null};
  v.confirm({...confirmed,active:{cursor:'',page}});
  const decoder = v.video;
  v.signIn();
  const data = JSON.parse(v.window.hauauGuestInitial('/home'));
  assert.equal(data.items[0].id,row.id);
  assert.equal(v.ports.at(-1),port);
  assert.equal(v.sent.at(-1).account,v.login);
  assert.equal(v.window.hauauGuestResume(second.id,'/home'),'');
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,'/home'),decoder);
  const neighbor = v.window.hauauGuestReloadPlayer(second.id,second.feedVideoUrl,'/home');
  assert.ok(neighbor && neighbor !== decoder);
  decoder.currentTime = 2.5;
  v.confirm({...confirmed,selected:second.id,active:{cursor:'',page}});
  assert.equal(v.window.hauauGuestReloadPlayer(second.id,second.feedVideoUrl,'/home'),neighbor);
  const release = v.window.hauauPrepareUpcomingVideo(row.id,row.feedVideoUrl);
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,'/home'),decoder);
  v.confirm({...confirmed,active:{cursor:'',page}});
  release();
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,'/home'),decoder);
  assert.equal(decoder.currentTime,2.5);
  assert.equal(v.videos.length,2);
  v.confirm({...confirmed,version:3,revision:'10:0',active:{cursor:'',page}});
  assert.notEqual(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,'/home'),decoder);
});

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

test('a cold Home opens the live directory promptly if its startup worker stays silent', () => {
  const home = () => visit('navigate',{memberHome:true,storage:new Map()});
  const slow = home();
  const events = [];
  slow.window.hauauGuestWatch(binding.options.projectId, event => events.push(event), '/home');
  const deadline = [...slow.timers].find(([,delay]) => delay === 700);
  assert.ok(deadline);
  deadline[0]();
  assert.deepEqual(events, ['fallback']);
  const ready = home();
  ready.confirm(confirmed);
  assert.ok(![...ready.timers.values()].includes(700));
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
  let now = 1010, seek, privateHome = null;
  const v = {play:async()=>{},addEventListener:(type, fn) => {assert.equal(type,'loadedmetadata'); seek=fn;}};
  const saved = {...confirmed, account, media};
  const ctx = vm.createContext({Date:{now:()=>now}, performance:{getEntriesByType:()=>[{type:'reload'}]},
    avatarStartupScope:()=>'/home', privateHomeAvatar:()=>privateHome, avatarPlayback:{login:()=>account,read:()=>saved}, location:{origin:'https://example.test'},
    sessionStorage:{getItem:()=>JSON.stringify(saved)},
    document:{getElementById:()=>({textContent:JSON.stringify(binding)}), createElement:()=>v}});
  const prime = vm.runInContext(homePreload + '\npreloadHomeClip', ctx);
  privateHome = 'private-favorite';
  assert.equal(prime(), undefined);
  privateHome = null;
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

test('refresh resumes the public video on home and direct links without displaying or capturing a still', () => {
  const account = JSON.stringify({project:binding.options.projectId,uid:'viewer',login:1});
  const frame = 'data:image/webp;base64,YQ==';
  const previous = {...confirmed, account, media:{...checkpoint, account, frame}};
  for (const scope of ['/home', row.id]) {
    const name = 'hauau.playback.v1.' + JSON.stringify([binding.options.projectId,scope,account]);
    const storage = new Map([[name,JSON.stringify({...previous,until:Date.now()+60000})]]);
    const v = visit('reload',{memberHome:scope === '/home',directAvatar:scope === row.id,storage});
    v.confirm(confirmed);
    assert.equal(v.video.poster,undefined);
    assert.equal(v.img.hidden,true);
    v.video.currentTime = 7.25;
    v.window.hauauGuestMedia(row.id, null, row.feedVideoUrl, false, scope);
    v.events.pagehide({persisted:false});
    const media = JSON.parse(storage.get(name)).media;
    assert.equal(media.seconds,7.25);
    assert.equal(media.frame,undefined);
  }
});

test('Home refresh saves the displayed swipe video when another decoder is parked', () => {
  const v = visit('reload',{memberHome:true});
  v.confirm(confirmed);
  const parked = v.video;
  parked.isConnected = false;
  parked.currentTime = 0;
  v.videos.push({...parked,dataset:{},isConnected:true,src:row.feedVideoUrl,currentTime:4.25});
  v.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,'/home');
  v.events.pagehide({persisted:false});
  const savedKey = 'hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'/home',v.login]);
  assert.equal(JSON.parse(v.saved.get(savedKey)).media.seconds,4.25);
});

test('signed-out discovery preloads on the guest landing and resumes the decoder without a still on its first reload', () => {
  assert.equal(visit('navigate', {fromSignIn:true}).sent.length, 0);
  const entry = visit('navigate', {guestHome:true});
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

test('guest photo refresh shows the confirmed selected gallery image before the worker sends the portrait', async () => {
  const hero = 'https://example.test/hero.jpg', next = 'https://example.test/next.jpg';
  const card = {id:row.id,isPublic:true,avatarImageUrl:hero,imageUrls:[hero,next]};
  const state = {...confirmed,active:{page:{items:[card]}}};
  for (const [saved, expected] of [[hero,hero],[next,next],['removed',hero]]) {
    const media = {id:card.id,account:null,revision:state.revision,photo:saved,photos:true};
    const guest = visit('reload',{storage:new Map([[key,JSON.stringify({...state,media})]])});
    assert.equal(guest.img.src,undefined);
    guest.confirm(state);
    await guest.window.hauauPrepareGuestPhoto(card.id,expected);
    assert.equal(guest.img.src,expected);
    assert.equal(guest.panel.hidden,false);
    assert.equal(guest.videos.length,0);
  }
});

test('a member photo refresh keeps its mode across a directory update and a late portrait', async () => {
  const account = JSON.stringify({project:binding.options.projectId,uid:'viewer',login:1});
  const portrait = 'https://example.test/portrait.jpg', first = 'https://example.test/first.jpg';
  const second = 'https://example.test/second.jpg';
  const card = {...row, avatarImageUrl:portrait, imageUrls:[first,second]};
  const state = {...confirmed,active:{page:{items:[card]}}};
  for (const scope of [row.id, '/home']) {
    const name = 'hauau.playback.v1.' + JSON.stringify([binding.options.projectId,scope,account]);
    const media = {id:row.id, account, photos:true, photo:second, revision:state.revision};
    const entry = {...state, account, media, until:Date.now()+60000};
    const v = visit('reload',{memberHome:scope === '/home',directAvatar:scope === row.id,
      storage:new Map([[name, JSON.stringify(entry)]])});
    v.panel.contains = video => video.isConnected === true;
    v.confirm(state);
    await v.window.hauauPrepareGuestPhoto(row.id,second);
    assert.equal(v.img.src,second);
    assert.equal(v.panel.hidden,false);
    assert.ok(!v.video.isConnected);
    // The Flutter slot mounts the paused decoder before the profile arrives.
    // Refresh again while the browser cover still owns the selected photo.
    v.video.isConnected = true;
    v.video.paused = true;
    v.video.currentTime = 4.12;
    v.window.hauauGuestMedia(row.id, second, null, true, scope);
    v.events.pagehide({persisted:false});
    const afterHide = JSON.parse(v.saved.get(name)).media;
    assert.equal(afterHide.photos,true);
    assert.equal(afterHide.photo,second);
    assert.deepEqual(afterHide.pausedClip,{url:row.feedVideoUrl,seconds:4.12});
    const again = visit('reload',{memberHome:scope === '/home',directAvatar:scope === row.id,storage:v.saved});
    again.panel.contains = video => video.isConnected === true;
    again.confirm(state);
    await again.window.hauauPrepareGuestPhoto(row.id,second);
    assert.equal(again.img.src,second);
    assert.ok(!again.video.isConnected);
    again.video.onloadedmetadata();
    assert.equal(again.video.currentTime,4.12);
    v.video.isConnected = false;
    const changed = {...state, version:3, revision:'10:0'};
    v.confirm(changed);
    assert.deepEqual(JSON.parse(v.window.hauauGuestResume(row.id,scope)),{photos:true});
    assert.equal(v.img.src,first);
    assert.equal(v.img.hidden,false);
    assert.ok(v.videos.every(video=>!video.isConnected));
    v.confirm({...changed,photo:portrait});
    assert.equal(v.img.src,first);
    assert.equal(v.panel.hidden,false);
    v.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,scope);
    v.confirm(changed);
    assert.equal(v.img.hidden,true);
    assert.ok(v.videos.at(-1).isConnected);
  }
});

test('Home and a favorite open with the current member’s choice even when their own checkpoint is older', () => {
  const project = binding.options.projectId;
  const account = JSON.stringify({project,uid:'viewer',login:1});
  const card = {...row, avatarImageUrl:'portrait', imageUrls:['portrait']};
  const state = {...confirmed,active:{page:{items:[card]}}};
  for (const scope of ['/home',row.id]) {
    for (const photos of [true,false]) {
      const saved = {...checkpoint,photos:!photos,account};
      const storage = new Map([
        ['hauau.playback.v1.'+JSON.stringify([project,scope,account]),
          JSON.stringify({...state,media:saved,account,until:Date.now()+60000})],
        ['owner.start.v1.'+project+'.heroPhotoIds',
          JSON.stringify({uid:'viewer',login:1,data:photos ? [row.id] : []})],
      ]);
      const v = visit('reload',{memberHome:scope==='/home',directAvatar:scope===row.id,storage});
      v.panel.contains = video => video.isConnected === true;
      v.confirm(state);
      assert.equal(JSON.parse(v.window.hauauGuestResume(row.id,scope)).photos,photos);
      assert.equal(v.img.hidden,!photos);
      storage.set('owner.start.v1.'+project+'.heroPhotoIds',
        JSON.stringify({uid:'viewer',login:2,data:photos ? [row.id] : []}));
      assert.equal(JSON.parse(v.window.hauauGuestResume(row.id,scope)).photos,!photos);
    }
  }
});

test('a favorite swipe previews only the confirmed public neighbor in its selected medium', () => {
  for (const photos of [true,false]) {
    const v = visit('navigate',{fromFavorites:true});
    v.window.hauauAvatarViewer = () => v.login;
    const media = {...checkpoint,account:v.login,frame:'data:image/webp;base64,dmlkZW8='};
    v.saved.set(key+'.'+binding.build+'.'+row.id,JSON.stringify({...confirmed,media}));
    const slot = {style:{}, querySelector:()=>null, replaceChildren(element){this.firstElementChild = element;}};
    const stop = v.window.hauauFavoriteSwipePreview(row.id,slot,v.login,photos);
    assert.ok(stop);
    assert.equal(slot.firstElementChild,undefined);
    const card = {...row,avatarImageUrl:'portrait',imageUrls:['original']};
    v.confirm({...confirmed,active:{page:{items:[{...card,feedVideoUrl:undefined}]}}});
    if (!photos) assert.equal(slot.firstElementChild,undefined);
    v.confirm({...confirmed,version:3,active:{page:{items:[card]}}});
    if (photos) assert.equal(slot.firstElementChild.src,'original');
    else {
      const video = slot.firstElementChild;
      assert.equal(video.dataset.source,row.feedVideoUrl);
      assert.equal(video.paused,true);
      const visibility = v.intersections.get(slot);
      visibility([{isIntersecting:true,intersectionRatio:0.1}]);
      assert.equal(video.paused,false);
      assert.equal(video.poster,undefined);
      visibility([{isIntersecting:false,intersectionRatio:0}]);
      assert.equal(video.paused,true);
    }
    v.confirm({...confirmed,version:4,active:{page:{items:[]}}});
    assert.equal(slot.firstElementChild,undefined);
    stop();
    assert.equal(v.intersections.has(slot),false);
    assert.equal(v.window.hauauFavoriteSwipePreview(row.id,slot,'another member',photos),null);
  }
});

test('the selected favorite takes the playing preview and its slot together', () => {
  const v = visit('navigate',{fromFavorites:true});
  v.window.hauauAvatarViewer = () => v.login;
  v.window.hauauWarmFavorite(row.id);
  const slot = {style:{},replaceChildren(child){this.firstElementChild = child;}};
  const stop = v.window.hauauFavoriteSwipePreview(row.id,slot,v.login,false);
  v.confirm(confirmed);
  const video = slot.firstElementChild;
  v.intersections.get(slot)([{isIntersecting:true,intersectionRatio:1}]);
  stop(true);
  assert.equal(slot.firstElementChild,video);
  assert.equal(video.paused,false);
  assert.equal(v.intersections.has(slot),false);
});

test('guest discovery restores the original gallery slide only for the confirmed revision', async () => {
  const first = 'https://example.test/first', next = 'https://example.test/next';
  const card = {id:row.id,isPublic:true,avatarImageUrl:first,imageUrls:[first,next]};
  const state = {...confirmed,active:{page:{items:[card]}}};
  const calls = [];
  const storage = new Map();
  const guest = visit('reload',{storage, fetchPhoto:url => {
    calls.push(url);
    return new Response(new Blob(['picture']));
  }});
  guest.confirm(state);
  const prepare = () => guest.window.hauauPrepareGuestPhoto(card.id,next);
  await Promise.all([prepare(),prepare()]);
  assert.deepEqual(calls,[next]);
  assert.match(guest.window.hauauGuestPoster(next),/^blob:/);
  guest.window.hauauGuestMedia(card.id,next,null,true);
  guest.events.pagehide({persisted:false});
  const reload = visit('reload',{storage});
  assert.equal(reload.img.src,undefined);
  reload.confirm(state);
  await reload.window.hauauPrepareGuestPhoto(card.id,next);
  assert.equal(reload.img.src,next);
  reload.confirm({...state,version:3,revision:'10:0'});
  assert.equal(reload.img.src,first);
});

for (const signedIn of [true, false]) {
  test((signedIn ? 'member' : 'guest') + ' refresh uses the exact cached slide on the first confirmed photo frame', async () => {
    const first = 'https://example.test/portrait.jpg', second = 'https://example.test/gallery.jpg';
    const card = {...row, avatarImageUrl:first, imageUrls:[first,second]};
    const state = {...confirmed,active:{cursor:'',page:{items:[card]}}};
    const storage = new Map(), requests = [];
    const options = {directAvatar:true, signedIn, storage, fetchPhoto:url => {
      requests.push(url);
      return {ok:true,headers:new Headers(),blob:async () => new Blob(['second slide'])};
    }};
    const original = visit('navigate',options);
    original.panel.contains = () => false;
    original.confirm(state);
    await Promise.all([0,1].map(() => original.window.hauauPrepareGuestPhoto(card.id,second)));
    assert.deepEqual(requests,[second]);
    original.window.hauauGuestMedia(card.id,second,null,true,card.id);
    original.events.pagehide({persisted:false});
    const savedBeforeRefresh = new Map(storage);
    const refresh = visit('reload',options);
    refresh.panel.contains = () => false;
    assert.equal(refresh.img.src,undefined);
    assert.equal(refresh.sent[0].photoAvatar,card.id);
    refresh.confirm(state);
    await refresh.window.hauauPrepareGuestPhoto(card.id,second);
    assert.equal(refresh.panel.hidden,false);
    assert.equal(refresh.img.dataset.heroPhoto,second);
    const full = refresh.img.src;
    assert.match(full,/^blob:/);
    assert.equal(full,refresh.window.hauauGuestPoster(second,false,card.id));
    assert.equal(refresh.window.hauauGuestPoster(second,true,card.id),'data:image/webp;base64,YQ==');
    refresh.confirm({...state, photo:first});
    assert.equal(refresh.img.src,full);
    refresh.confirm({...state,version:3,revision:'10:0'});
    assert.equal(refresh.img.src,first);
    assert.deepEqual(requests,[second,second]);

    // An old full-size image can finish reading after the avatar was edited.
    let finish;
    const delayed = visit('reload',{...options,storage:savedBeforeRefresh,
      fetchPhoto:() => new Promise(resolve => {finish = resolve;})});
    delayed.panel.contains = () => false;
    delayed.confirm(state);
    assert.equal(delayed.panel.hidden,true);
    const pending = delayed.window.hauauPrepareGuestPhoto(card.id,second);
    delayed.confirm({...state,version:3,revision:'10:0'});
    finish({ok:true,blob:async () => new Blob(['old slide'])});
    await pending;
    assert.equal(delayed.img.src,first);
    assert.equal(delayed.window.hauauGuestPoster(second,false,card.id),second);
  });
}

test('a guest reload restores its public heart count while auth starts', () => {
  const storage = new Map(), options = {directAvatar:true,signedIn:false,storage};
  const first = visit('navigate',options);
  first.window.hauauAvatarViewer = () => null;
  first.confirm(confirmed);
  first.window.hauauPresentAvatarRail(row.id,'',JSON.stringify({signedIn:false,ready:true,hearts:4}));
  first.events.pagehide({persisted:false});
  const next = visit('reload',options);
  next.confirm(confirmed);
  const state = next.panel.rail.querySelector('iframe').state;
  assert.equal(state.hearts,4);
  assert.equal(state.previewOnly,false);
  assert.equal(state.signedIn,false);
  assert.equal(state.favoriteSelected,undefined);
});

test('a public member rail restores its marked star only after Firebase confirms the same login', () => {
  const options = {directAvatar:true, signedIn:true, storage:new Map()};
  const first = visit('navigate',options);
  first.window.hauauAvatarViewer = () => first.login;
  first.confirm(confirmed);
  first.window.hauauPresentAvatarRail(row.id,first.login,JSON.stringify({signedIn:true,ready:true,
    hearts:0,count:0,visible:true,favoriteConfirmed:true,favoriteSelected:true}));
  first.events.pagehide({persisted:false});
  const railKey = 'hauau.avatar.rail.' + binding.options.projectId;
  const saved = JSON.parse(options.storage.get(railKey));
  options.storage.set(railKey,JSON.stringify({...saved,build:'previous-compatible-release'}));
  const next = visit('reload',options);
  next.confirm(confirmed);
  const rail = next.panel.rail.querySelector('iframe');
  assert.notEqual(rail.state.favoriteSelected,true);
  next.window.hauauAvatarViewer = () => next.login;
  next.events['hauau-avatar-viewer']();
  assert.equal(rail.state.favoriteSelected,true);
  assert.equal(rail.state.hearts,0);
  assert.equal(rail.state.count,0);
  next.window.hauauPresentAvatarRail(row.id,next.login,JSON.stringify({signedIn:true,readError:true}));
  next.events.pagehide({persisted:false});
  assert.equal(options.storage.has('hauau.avatar.rail.'+binding.options.projectId),false);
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

test('a favorite survives the list reload and first detail tap with the same prepared decoder', () => {
  const v = visit('reload', {fromFavorites:true});
  v.window.hauauWarmFavorite(row.id);
  assert.equal(v.videos.length, 0);
  v.confirm(confirmed);
  const prepared = v.video;
  assert.equal(prepared.src, row.feedVideoUrl);
  assert.equal(Boolean(prepared.isConnected), false);
  const opens = v.sent.filter(m => m.type === 'open').length;
  let visibleCover;
  const section = {isConnected:true, append(cover){
    visibleCover = cover;
    cover.isConnected = true;
    cover.parentNode = this;
  }};
  v.window.hauauOpenFavoriteCover(row.id, section);
  assert.equal(prepared.isConnected, true);
  assert.equal(v.panel.hidden, false);
  v.window.hauauAdoptFavoriteCover(row.id);
  assert.notEqual(visibleCover.parentNode, section);
  v.location.hash = '#/feed/' + row.id;
  v.window.hauauGuestWatch(binding.options.projectId, ()=>{}, row.id);
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl), prepared);
  assert.equal(v.videos.length, 1);
  assert.equal(v.sent.filter(m => m.type === 'open').length, opens);
  assert.equal(v.sent.some(m => m.type === 'close'), false);
});

test('an early favorite click waits for publication and clears the cover on withdrawal', () => {
  const v = visit('reload', {fromFavorites:true});
  const section = {isConnected:true, append(cover){cover.isConnected=true;}};
  v.window.hauauOpenFavoriteCover(row.id, section);
  assert.equal(v.panel.hidden, true);
  assert.equal(v.videos.length, 0);
  v.confirm(confirmed);
  assert.equal(v.panel.hidden, false);
  v.confirm({...confirmed, version:3, active:{cursor:'',page:{items:[]}}});
  assert.equal(v.panel.hidden, true);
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
