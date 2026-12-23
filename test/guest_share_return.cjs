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
const guestPlaybackKey = 'hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'',null]);
const row = {id:'p', isPublic:true, hasFeedVideo:true, feedVideoUrl:'https://example.test/clip.mp4'};
const confirmed = {revision:'9:0', version:2, selected:row.id,
  active:{cursor:'',page:{items:[row]}}};
const checkpoint = {id:row.id, video:row.feedVideoUrl, seconds:3.38, photos:false, revision:'9:0'};

test('WebKit closes the existing listener before pagehide and reconnects only on return or cancelled exit', async () => {
  const lifecycle = html.match(/<script id="feed-connection">([\s\S]*?)<\/script>/);
  assert.ok(lifecycle);
  const setup = (vendor = 'Apple Computer, Inc.') => {
    const calls = [], events = {}, timers = new Set(), db = {};
    let written = Promise.resolve();
    const window = {
      addEventListener:(name, fn) => {events[name]=fn;},
      firebase_firestore:{
        getFirestore:() => db,
        waitForPendingWrites:value => {assert.equal(value,db);return written;},
        disableNetwork:async value => {assert.equal(value,db);calls.push('stop');},
        enableNetwork:async value => {assert.equal(value,db);calls.push('start');},
      }
    };
    const location = {hash:'#/explore'}, auth = {currentUser:null};
    vm.runInNewContext(lifecycle[1], {window, navigator:{vendor}, location, feedAuth:() => auth,
      setTimeout:fn => {timers.add(fn);return fn;}, clearTimeout:id => timers.delete(id)});
    events['flutter-first-frame']?.();
    return {window,events,calls,location,auth, timeout:() => {for (const fn of timers) fn();timers.clear();},
      pending:promise => {written=promise;}};
  };
  const flush = () => new Promise(resolve => setImmediate(resolve));
  for (const vendor of ['Google Inc.', '']) assert.equal(setup(vendor).events.beforeunload, undefined);
  const home = setup();
  home.location.hash = '';
  const transfer = home.window.hauauPrivateGalleryConnection = {hasParkedHomeFile:false};
  const exit = home.events.beforeunload({});
  transfer.hasParkedHomeFile = true;
  await exit;
  home.events.pagehide({persisted:false});
  home.timeout();
  home.events.pageshow({persisted:false});
  assert.deepEqual(home.calls,[], 'no cache-only snapshot between parking the Home file and pagehide');
  transfer.hasParkedHomeFile = false;
  await home.events.beforeunload({});
  assert.deepEqual(home.calls,['stop']);
  const t = setup();
  t.events.beforeunload({defaultPrevented:true});
  t.events.pageshow({persisted:false});
  await flush();
  assert.deepEqual(t.calls,[]);
  t.events.beforeunload({});
  await flush();
  assert.deepEqual(t.calls,['stop']);
  t.events.pagehide({persisted:true});
  t.timeout();
  assert.deepEqual(t.calls,['stop']);
  t.events.pageshow({persisted:true});
  t.events.pageshow({persisted:true});
  await flush();
  assert.deepEqual(t.calls,['stop','start']);
  t.location.hash='#/home';
  t.events.beforeunload({});
  await flush();
  t.timeout();
  await flush();
  assert.deepEqual(t.calls,['stop','start','stop','start']);
  let resolveWrite;
  t.pending(new Promise(resolve => {resolveWrite=resolve;}));
  t.events.beforeunload({});
  await flush();
  t.timeout();
  resolveWrite();
  await flush();
  assert.deepEqual(t.calls,['stop','start','stop','start']);
  t.location.hash='#/payment';
  t.events.beforeunload({});
  await flush();
  assert.equal(t.calls.length,4);
  for (const change of ['user','route','cancelled']) {
    const testPage = setup();
    if (change === 'cancelled') testPage.pending(Promise.reject({code:'cancelled'}));
    const first = testPage.events.beforeunload({});
    if (change === 'user') testPage.auth.currentUser = {};
    if (change === 'route') testPage.location.hash = '#/home';
    await first;
    assert.deepEqual(testPage.calls,[]);
    testPage.pending(Promise.resolve());
    await testPage.events.beforeunload({});
    testPage.events.pagehide({persisted:false});
    testPage.timeout();
    assert.deepEqual(testPage.calls,['stop']);
  }
});

test('Home refresh uses the live login after sign-in and only resumes its selected destination', () => {
  const head = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g))
    .find(([, body]) => body.includes('const initialRoute ='))[1];
  const project = binding.options.projectId;
  const login = Date.UTC(2026, 11, 1, 12);
  const key = 'hauau.profile.login.' + project;
  function storage() {
    const data = new Map();
    return {getItem:k => data.get(k) ?? null, setItem:(k,v) => data.set(k,v), removeItem:k => data.delete(k)};
  }
  const sessionStorage = storage(), localStorage = storage();
  const app = {name:'[DEFAULT]', options:{projectId:project}};
  const auth = {app, currentUser:null};
  let onAccount;
  function load(hash) {
    const events = {};
    const context = {location:{hash}, navigator:{}, sessionStorage, localStorage,
      document:{getElementById:() => ({textContent:JSON.stringify(binding)})},
      window:{addEventListener:(name, fn) => { events[name] = fn; },
        firebase_core:{getApps:() => [app]}, firebase_auth:{getAuth:() => auth,
          onAuthStateChanged:(active, listener) => { assert.equal(active, auth); onAccount = listener; }},
        hauauAvatarViewer:() => null}};
    vm.runInNewContext(head, context);
    return {events, context, member:context.memberHomeLogin(), hold:context.holdFeedStartup()};
  }
  function signIn(uid, at) {
    auth.currentUser = {uid, isAnonymous:false, metadata:{lastSignInTime:new Date(at).toUTCString()}};
  }
  // The short-lived startup listener last saw the guest before Flutter logged the member in.
  localStorage.setItem(key, JSON.stringify({project, uid:'guest', login:login-1000, member:false}));
  const open = load('#/home');
  open.events['flutter-first-frame']();
  signIn('member', login);
  onAccount(auth.currentUser);
  assert.equal(JSON.parse(localStorage.getItem(key)).uid, 'member');
  sessionStorage.setItem('hauau.memberStart.' + project, 'member.' + login);
  open.events.pagehide();
  assert.deepEqual(JSON.parse(load('#/home').member), {project, uid:'member', login});
  assert.equal(load('#/explore').hold, true);

  signIn('admin', login);
  open.events.pagehide();
  assert.equal(load('#/home').hold, true);
  assert.equal(load('#/home').member, '');
  const userView = 'hauau.userView.' + project + '.admin.' + login / 1000;
  for (const mode of ['1', 'create']) {
    sessionStorage.setItem(userView, mode);
    assert.deepEqual(JSON.parse(load('#/home').member), {project, uid:'admin', login});
    assert.equal(load('#/explore').hold, true);
  }
  sessionStorage.removeItem(userView);
  assert.equal(load('#/home').hold, true);
  sessionStorage.setItem(userView, '1');
  signIn('admin', login + 5000);
  open.events.pagehide();
  assert.equal(load('#/home').hold, true);
  const explore = load('#/explore');
  explore.events['flutter-first-frame']();
  const previous = auth.currentUser;
  auth.currentUser = null;
  onAccount(null);
  onAccount(previous);
  assert.equal(localStorage.getItem(key), null);
  const playbackLogin = () => vm.runInNewContext(cache + '\navatarPlayback.login(project)', {localStorage, project});
  assert.equal(playbackLogin(), null);
  localStorage.setItem(key, JSON.stringify({project, uid:'anonymous', login, member:false}));
  assert.equal(playbackLogin(), null);
  localStorage.setItem(key, JSON.stringify({project, uid:'stale', login, member:true}));
  explore.events.pagehide();
  assert.equal(playbackLogin(), null);
  localStorage.setItem(key, JSON.stringify({project, uid:'stale', login, member:true}));
  auth.currentUser = {uid:'anonymous', isAnonymous:true, metadata:{lastSignInTime:new Date(login).toUTCString()}};
  onAccount(auth.currentUser);
  assert.equal(playbackLogin(), null);
  localStorage.setItem(key, JSON.stringify({project, uid:'stale', login, member:true}));
  explore.events.pagehide();
  assert.equal(playbackLogin(), null);
  assert.equal(load('#/explore').hold, false);
  assert.equal(load('#/home').member, '');
});

test('a new member tab can start the app before the destination is known without requesting avatar media', () => {
  const preload = html.slice(html.indexOf('    const avatarStartup ='),html.indexOf("    if (avatarStartupScope() || initialRoute === '#/explore')"));
  const classes = new Set(), links = [], events = {};
  vm.runInNewContext(preload,{
    initialRoute:'#/home',holdInitialFeed:true,avatarStartupScope:()=>'',
    window:{addEventListener:(name,fn)=>{events[name]=fn;}},
    document:{
      documentElement:{classList:{add:name=>classes.add(name),remove:name=>classes.delete(name)}},
      getElementById:()=>({textContent:JSON.stringify({...binding,build:'release-102'})}),
      createElement:()=>({}),head:{append:link=>links.push(link)}
    }
  });
  assert.ok(classes.has('hauau-home-pending'));
  assert.deepEqual(links.filter(link=>link.rel==='preload').map(link=>link.href),['main.dart.js?v=102']);
  assert.ok(links.some(link=>link.rel==='modulepreload' && link.href.endsWith('/firebase-auth.js')));
  events['flutter-first-frame']();
  assert.equal(classes.size,0);
});

test('an unchanged Flutter entry keeps one URL across releases, with fresh labels and matching preloads', () => {
  const preload = html.slice(html.indexOf('    const avatarStartup ='),html.indexOf("    if (avatarStartupScope() || initialRoute === '#/explore')"));
  const loader = fs.readFileSync(require.resolve('../web/flutter_bootstrap.js'),'utf8').split('{{flutter_build_config}}')[1];
  for (const [release,hash,expected] of [
    ['101','aa1234567890abcd','aa1234567890abcd'],
    ['102','aa1234567890abcd','aa1234567890abcd'],
    ['103','bb1234567890abcd','bb1234567890abcd'],
    ['104',undefined,'104'],
  ]) {
    const links = [], dataset = {}, build = {compileTarget:'dart2js',mainJsPath:'main.dart.js'};
    const document = {documentElement:{dataset,classList:{add(){}}},
      getElementById:()=>({textContent:JSON.stringify({...binding,build:'release-'+release,entryVersion:hash})}),
      createElement:()=>({}),head:{append:link=>links.push(link)}};
    vm.runInNewContext(preload,{initialRoute:'#/home',holdInitialFeed:true,avatarStartupScope:()=>'',
      window:{addEventListener(){}},document});
    vm.runInNewContext(loader.replace('{{flutter_service_worker_version}}',JSON.stringify(release)),{
      document,_flutter:{buildConfig:{builds:[build]},loader:{load(){}}}});
    assert.equal(build.mainJsPath,'main.dart.js?v='+expected);
    assert.deepEqual(links.filter(link=>link.rel==='preload').map(link=>link.href),[build.mainJsPath]);
    assert.equal(dataset.hauauRelease,release);
  }
});

test('one Home panel response serves startup and Flutter even when link preloads are not reused', async () => {
  const preload = html.slice(html.indexOf('    const avatarStartup ='),html.indexOf("    if (avatarStartupScope() || initialRoute === '#/explore')"));
  for (const failed of [false,true]) {
    const requests=[],window={};
    vm.runInNewContext(preload,{window,initialRoute:'#/home',holdInitialFeed:false,avatarStartupScope:()=>'/home',
      fetch:async url=>{requests.push(url);if(failed)throw Error('offline');return {ok:true,text:async()=>'panel'};},
      document:{getElementById:()=>({textContent:JSON.stringify(binding)}),createElement:()=>({}),
        head:{append:link=>{if(link.as==='fetch')requests.push(link.href);}}}});
    const first = window.hauauCommunityDocument();
    assert.equal(first,window.hauauCommunityDocument());
    assert.equal(await first,failed?null:'panel');
    assert.deepEqual(requests,['assets/assets/community/avatar_panel_v3.html?release='+binding.build]);
  }
});

test('one Home reload wheel survives the router replacing its Home hash before Flutter mounts', () => {
  const capture = html.match(/<script id="startup-swipe-input">([\s\S]*?)<\/script>/)[1];
  for (const [hash,login,queued] of [['','#owner',true],['#/','#owner',true],['#/favorites','#owner',false],['','#other',false]]) {
    const root={dataset:{}}, events={}, historyEvents={}, timers=new Map(), messages=[];
    const location={hash:'#/home',origin:'https://example.test'};
    let active='#owner';
    const window={addEventListener:(type,fn)=>{events[type]=fn;},dispatchEvent:event=>messages.push(event.type),
      navigation:{addEventListener:(type,fn)=>{historyEvents[type]=fn;}},hauauAvatarWheelPhase:()=>''};
    const nav = {getBoundingClientRect:()=>({top:700})};
    vm.runInNewContext(capture,{window,location,URL,AbortController,Event,initialRoute:'#/home',holdInitialFeed:false,
      navigator:{vendor:'Apple Computer, Inc.',userAgent:'Macintosh Safari',maxTouchPoints:0},
      startupMemberLogin:()=>active,memberHomeLogin:()=>['','#/','#/home'].includes(location.hash)?active:'',
      document:{documentElement:root,querySelector:s=>s==='.hauau-start-nav'?nav:{dataset:{publicAvatar:'shown'}}},
      setTimeout:(fn,delay)=>{timers.set(fn,delay);return fn;},clearTimeout:fn=>timers.delete(fn)});
    let consumed=0;
    events.wheel({target:{closest:query=>query==='#home-start[data-home-login]'},deltaMode:0,deltaY:96,deltaX:0,
      timeStamp:250,preventDefault:()=>consumed++,stopPropagation(){}});
    assert.equal(consumed,1);
    location.hash=hash;
    active=login;
    historyEvents.currententrychange({navigationType:'replace'});
    for (const [fn] of [...timers].sort((a,b)=>a[1]-b[1])) if(timers.has(fn)) {timers.delete(fn);fn();}
    assert.deepEqual(messages,queued?['hauau-home-swipe']:[]);
    assert.deepEqual(JSON.parse(root.dataset.homeSwipe ?? 'null'),
      queued?{login:'#owner',avatar:'shown',favoriteId:null,steps:[1]}:null);
  }
});

test('Safari releases a fading startup wheel when Flutter owns the next push',()=>{
  const capture=html.match(/<script id="startup-swipe-input">([\s\S]*?)<\/script>/)[1];
  const root={dataset:{},hasAttribute:()=>Object.hasOwn(root.dataset,'homeSwipeStart')};
  const events={},timers=new Set();
  const window={addEventListener:(type,fn)=>{events[type]=fn;},dispatchEvent(){},hauauAvatarWheelPhase:()=>''};
  vm.runInNewContext(capture,{window,location:{hash:'#/home',origin:'https://example.test'},URL,AbortController,Event,
    innerWidth:1200,innerHeight:900,initialRoute:'#/home',holdInitialFeed:false,
    navigator:{vendor:'Apple Computer, Inc.',userAgent:'Macintosh Safari',maxTouchPoints:0},
    startupMemberLogin:()=>'viewer',memberHomeLogin:()=>'viewer',
    document:{documentElement:root,querySelector:()=>({dataset:{publicAvatar:'A'},getBoundingClientRect:()=>({top:800})})},
    setTimeout:fn=>{timers.add(fn);return fn;},clearTimeout:fn=>timers.delete(fn)});
  let consumed=0;
  let timeStamp=0;
  const send=deltaY=>events.wheel({target:{},timeStamp:timeStamp+=12,deltaMode:0,deltaY,deltaX:0,clientX:600,clientY:360,
    preventDefault:()=>consumed++,stopPropagation(){}});
  [25,9,4,2,1].forEach(send);
  delete root.dataset.homeSwipeStart;
  send(12);
  assert.equal(consumed,5);
  assert.equal(timers.size,0);
  assert.deepEqual(JSON.parse(root.dataset.homeSwipe).steps,[1]);
});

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
          setAttribute(name, value) { this[name] = value; }, querySelector: () => label});
      }
      return buttons.get(selector);
    },
  };
  function counts(state) {
    paint(rail, {ready: true, signedIn: true, visible: true, ...state});
    return ['like', 'comments'].map(action =>
      rail.querySelector('[data-act=' + action + ']').querySelector('.card-side-count').textContent);
  }
  const selected = () => ['[data-act=like]', '#railFavorite'].map(key => rail.querySelector(key)['aria-pressed']);
  assert.deepEqual(counts({hearts: 17, count: 3, liked:true, favoriteSelected:true}), ['17', '3']);
  assert.deepEqual(selected(), ['true','true']);
  assert.deepEqual(counts({previewOnly: true, swipeCounts: {hearts: 2, comments: 8}}), ['2', '8']);
  assert.deepEqual(counts({hearts: 2, count: 9}), ['2', '9']);
  assert.deepEqual(selected(), ['mixed','false']);
  assert.deepEqual(counts({hearts:0,liked:false,heartConfirmed:false}), ['0','']);
  assert.deepEqual(selected(), ['mixed','false']);
  counts({privateVisitor:true,liked:false,heartConfirmed:false,swipeCounts:{hearts:1,comments:0}});
  assert.deepEqual(selected(), ['mixed','false']);
  assert.deepEqual(counts({privateVisitor:true,liked:true,heartConfirmed:true,swipeCounts:{hearts:1,comments:0}}), ['1','0']);
  assert.deepEqual(selected(), ['true','false']);
  counts({hearts:0,liked:false,heartConfirmed:true});
  assert.deepEqual(selected(), ['false','false']);
  assert.deepEqual(counts({previewOnly:true,heartKnown:false}), ['…','']);
  assert.deepEqual(counts({previewOnly: true, swipeCounts: {hearts: 17, comments: 3},
    liked:true, favoriteSelected:true}), ['17', '3']);
  assert.deepEqual(selected(), ['true','true']);
  assert.deepEqual(counts({previewOnly: true, swipeCounts: {hearts: 0, comments: null}}), ['0', '']);
  assert.deepEqual(counts({previewOnly: true}), ['', '']);
});

test('an early heart click keeps its target and locks the panel until the write settles', async () => {
  const panel = fs.readFileSync(require.resolve('../assets/community/avatar_panel_v3.html'), 'utf8');
  const paint = panel.split('// BEGIN shared feed paint')[1].split('// END shared feed paint')[0];
  const heart = panel.slice(panel.indexOf('async function heart(id,liked)'), panel.indexOf('function toggleLikeComment'));
  const click = panel.slice(panel.indexOf('rail.onclick=ev=>'), panel.indexOf('function closeSheet()'));
  const buttons = new Map(), writes = [];
  const rail = {
    classList: {toggle() {}},
    querySelector(selector) {
      if (!buttons.has(selector)) {
        buttons.set(selector, {classList: this.classList, style: {setProperty() {}},
          setAttribute(name, value) { this[name] = value; }, querySelector: () => ({})});
      }
      return buttons.get(selector);
    },
  };
  let release;
  const local = vm.createContext({rail, writes: new Set(), state: {ready:false, signedIn:true, liked:false},
    currentUserUid:'member', rpc(action, intent) {
      writes.push([action, intent.row, intent.liked]);
      return new Promise(resolve => { release = resolve; });
    }});
  vm.runInContext([paint, heart, click].join('\n'), local);
  const like = rail.querySelector('[data-act=like]');
  like.dataset = {act:'like'};
  const tap = () => rail.onclick({target:{closest:() => like}});
  const render = () => vm.runInContext('paintFeedRail(rail,state)', local);
  render();
  tap();
  tap();
  assert.deepEqual(writes, [['heart','entry',true]]);
  local.state.pendingHeart = true;
  render();
  assert.equal(like['aria-pressed'], 'true');
  assert.equal(like['aria-busy'], 'true');
  assert.equal(like.disabled, true);
  release();
  await new Promise(setImmediate);
  tap();
  assert.equal(writes.length, 1);
  Object.assign(local.state, {pendingHeart:null, liked:true});
  render();
  assert.equal(like['aria-busy'], 'false');
  assert.equal(like.disabled, false);
  tap();
  assert.deepEqual(writes[1], ['heart','entry',false]);
  local.state.pendingHeart = false;
  render();
  assert.equal(like['aria-pressed'], 'false');
  assert.equal(like.disabled, true);
  release();
});

function safariScrollWindow() {
  return macScrollWindow('Apple Computer, Inc.');
}

function macScrollWindow(vendor) {
  const script = html.match(/<script id="home-native-scroll">([\s\S]*?)<\/script>/)[1];
  const node = () => ({
    style:{}, isConnected:true, clientHeight:790, setAttribute(){}, removeAttribute(){}, remove(){},
    append(child) { this.child = child; },
    addEventListener(name,fn,options) { this[name] = fn; this[name+'Options'] = options; },
  });
  const window = node(), host = node(), document = Object.assign(node(),{createElement:node,
    documentElement:{onscrollend:null}});
  const frames = [];
  window.requestAnimationFrame = fn=>frames.push(fn);
  window.paint = () => frames.splice(0).forEach(fn=>fn());
  vm.runInNewContext(script,{window,document,AbortController,CSS:{supports:()=>true},
    navigator:{userAgent:'Macintosh', vendor},
    ResizeObserver:class {disconnect() {}}});
  return {window,host};
}

test('Mac Chromium Home keeps a decreasing pixel tail on the same card across scrollend and handoff', () => {
  for (const sign of [-1,1]) for (const handoff of [false,true]) {
    const {window,host} = macScrollWindow('Google Inc.');
    const steps = [];
    let distance = 0;
    const bind = () => window.hauauBindHomeScroll(host, dy=>{ distance+=dy; }, quick=>{
      if (quick && distance) steps.push(Math.sign(distance));
      distance = 0;
    });
    let detach = bind();
    const packet = (timeStamp, pixels, deltaMode=0) => {
      const area = host.child, deltaY = pixels * sign;
      window.wheel({target:area,deltaX:0,deltaY,deltaMode,timeStamp,
        // Codex reports the same legacy wheel units for different pixel deltas.
        wheelDeltaY:handoff ? -120*Math.sign(deltaY) : -3*deltaY,
        momentum:handoff ? false : undefined,stopImmediatePropagation(){}});
      area.scrollTop += deltaY;
      area.scroll({timeStamp:timeStamp+1});
      area.scrollend({timeStamp:timeStamp+2});
    };
    packet(100,120);
    if (handoff) { detach(); detach=bind(); }
    packet(133,60);
    packet(160,20);
    packet(190,7);
    packet(207,7);
    assert.deepEqual(steps,[sign]);
    // A real increase, a second equal stroke, a reversal and an isolated
    // lighter stroke all move. Line-based wheel steps remain independent.
    packet(230,60);
    packet(262,60);
    packet(285,-12);
    packet(490,-4);
    packet(510,-2,1);
    assert.deepEqual(steps,[sign,sign,sign,-sign,-sign,-sign]);
    detach();
  }
});

test('Mac Safari Home holds until native return and accepts the next stroke during snap', () => {
  const {window,host} = safariScrollWindow();
  let distance = 0;
  const releases = [];
  const detach = window.hauauBindHomeScroll(host,dy => { distance += dy; },short => {
    releases.push([distance,short]);
    distance = 0;
  });
  const area = host.child, origin = area.scrollTop;
  assert.equal(area.style.scrollSnapType,'y mandatory');
  assert.equal(area.wheelOptions.passive,false);
  const wheel = (timeStamp,deltaY,momentum) => area.wheel({target:area,deltaX:0,deltaY,momentum,
    timeStamp,stopImmediatePropagation(){}});
  const scroll = (timeStamp,offset) => {
    area.scrollTop = origin + offset;
    area.scroll({timeStamp});
  };
  wheel(1,410); scroll(2,410);
  wheel(2000,-30); scroll(2001,380);
  assert.deepEqual(releases,[]);
  assert.equal(distance,380);
  scroll(2010,300);
  window.paint();
  assert.deepEqual(releases,[[380,false]]);
  wheel(2011,-6); scroll(2012,294);
  scroll(2013,250);
  window.paint();
  assert.deepEqual(releases.at(-1),[-6,true]);
  // The old scrollend arrives between the next wheel and its scroll.
  wheel(2014,8); area.scrollend({timeStamp:2015}); scroll(2016,258);
  scroll(2017,120); scroll(2018,0); area.scrollend({timeStamp:2019});
  assert.deepEqual(releases,[[380,false],[-6,true],[8,true]]);
  // WebKit can fold a complete short snap into one rendering frame.
  wheel(2020,2); area.scrollend({timeStamp:2021});
  wheel(2022,7); scroll(2023,7);
  wheel(2024,200,true); wheel(2025,120,true); scroll(2026,0);
  area.scrollend({timeStamp:2027});
  assert.deepEqual(releases.slice(3),[[2,true],[7,true]]);
  wheel(2030,400); scroll(2031,400);
  window.blur(); area.scrollend({timeStamp:2032});
  assert.deepEqual(releases.slice(5),[[400,null]]);
  detach();
});

test('Mac Safari Home tracks slow direct pixels before a batched scroll and holds through reversal', () => {
  const {window,host} = safariScrollWindow();
  const moves = [], ends = [];
  const detach = window.hauauBindHomeScroll(host, dy=>moves.push(dy), quick=>ends.push(quick));
  const area = host.child, origin = area.scrollTop;
  const wheel = (timeStamp,deltaY,cancelable=false) => area.wheel({target:area,deltaX:0,deltaY,
    cancelable,timeStamp,stopImmediatePropagation(){}});
  wheel(1,1,true);
  wheel(20,.5);
  wheel(38,1.25);
  assert.deepEqual(moves,[1,.5,1.25]);
  area.scrollTop = origin + 3;
  area.scroll({timeStamp:41});
  wheel(2040,-1);
  area.scrollTop = origin + 2;
  area.scroll({timeStamp:2042});
  assert.deepEqual(moves,[1,.5,1.25,-1]);
  assert.deepEqual(ends,[]);
  area.scrollTop = origin;
  area.scroll({timeStamp:2050});
  area.scrollend({timeStamp:2060});
  assert.deepEqual(ends,[false]);
  detach();
});

test('Mac Safari Home keeps a diagonal start through the previous return in either direction', () => {
  for (const sign of [-1,1]) {
    const {window,host} = safariScrollWindow();
    const moves = [], ends = [];
    const detach = window.hauauBindHomeScroll(host,dy=>moves.push(dy),quick=>ends.push(quick));
    const area = host.child, origin = area.scrollTop;
    const wheel = (timeStamp,deltaY,cancelable=false,deltaX=0) => area.wheel({target:area,
      deltaX,deltaY,cancelable,timeStamp,stopImmediatePropagation(){assert.equal(deltaX,0);}});
    const scroll = (timeStamp,y) => { area.scrollTop=origin+y; area.scroll({timeStamp}); };
    wheel(1,20,true); scroll(2,20); scroll(3,10);
    wheel(4,sign,true,2);
    wheel(5,sign);
    window.paint();
    scroll(5.5,4);
    scroll(6,0);
    area.scrollend({timeStamp:7});
    assert.deepEqual(ends,[true]);
    wheel(8,sign);
    scroll(9,2*sign);
    assert.deepEqual(moves,[20,sign,sign]);
    assert.deepEqual(ends,[true]);
    wheel(2000,sign); scroll(2001,3*sign);
    scroll(2002,0); area.scrollend({timeStamp:2003});
    assert.deepEqual(moves,[20,sign,sign,sign]);
    assert.deepEqual(ends,[true,false]);
    detach();
  }
});

test('Mac Safari Home follows native travel during a slow hold without counting late wheel pixels twice', () => {
  for (const sign of [-1,1]) {
    const {window,host} = safariScrollWindow();
    const ends = [];
    let pixels = 0;
    const detach = window.hauauBindHomeScroll(host, dy=>pixels+=dy, quick=>ends.push(quick));
    const area = host.child, origin = area.scrollTop;
    const scroll = (timeStamp,y) => { area.scrollTop=origin+sign*y;area.scroll({timeStamp}); };
    const wheel = (timeStamp,y,x=0) => area.wheel({target:area,deltaX:x,deltaY:sign*y,
      timeStamp,cancelable:timeStamp===1,stopImmediatePropagation(){}});
    wheel(1,2); scroll(4,2);
    scroll(120,20); scroll(200,40);
    assert.equal(pixels,sign*40);
    wheel(sign === 1 ? 200 : 201,38);
    window.paint();
    assert.equal(pixels,sign*40);
    scroll(300,45); window.paint();
    wheel(400,5); scroll(401,50);
    assert.equal(pixels,sign*50);
    wheel(500,-10); scroll(501,40);
    wheel(2200,-2,2); scroll(2201,38);
    assert.equal(pixels,sign*38);
    assert.deepEqual(ends,[]);
    wheel(2300,2); scroll(2301,40);
    scroll(2320,0); area.scrollend({timeStamp:2340});
    assert.equal(pixels,sign*40);
    assert.deepEqual(ends,[false]);
    detach();
  }
});

test('Mac Safari Home ignores a trailing wheel while the native position is already returning', () => {
  for (const sign of [-1,1]) {
    const {window,host} = safariScrollWindow();
    const moves = [], ends = [];
    const detach = window.hauauBindHomeScroll(host, dy=>moves.push(dy), quick=>ends.push(quick));
    const area = host.child, origin = area.scrollTop;
    const wheel = (timeStamp,y) => area.wheel({target:area,deltaX:0,deltaY:sign*y,
      timeStamp,cancelable:timeStamp===1,stopImmediatePropagation(){}});
    wheel(1,40);
    area.scrollTop = origin + sign*40;
    area.scroll({timeStamp:2});
    area.scrollTop = origin + sign*32;
    wheel(300,8);
    area.scroll({timeStamp:301});
    window.paint();
    area.scrollTop = origin;
    area.scroll({timeStamp:302});
    area.scrollend({timeStamp:303});
    assert.deepEqual(moves,[sign*40]);
    assert.deepEqual(ends,[false]);
    detach();
  }
});

test('Mac Safari Home keeps a held reversal when scroll reaches the page before wheel', () => {
  for (const sign of [-1,1]) {
    const {window,host} = safariScrollWindow();
    const ends = [], paint = window.paint;
    let pixels = 0;
    const detach = window.hauauBindHomeScroll(host, dy=>pixels+=dy, quick=>ends.push(quick));
    const area = host.child, origin = area.scrollTop;
    const scroll = (timeStamp,y) => { area.scrollTop=origin+sign*y;area.scroll({timeStamp}); };
    const wheel = (timeStamp,y) => area.wheel({target:area,deltaX:0,deltaY:sign*y,
      timeStamp,cancelable:timeStamp===1,stopImmediatePropagation(){}});
    wheel(1,40); scroll(2,40); paint();
    scroll(301,34); wheel(sign === 1 ? 300 : 302,-6); paint();
    assert.deepEqual(ends,[]);
    assert.equal(pixels,sign*34);
    wheel(2300,10); scroll(2301,44); paint();
    assert.equal(pixels,sign*44);
    assert.deepEqual(ends,[]);
    scroll(2400,30); paint();
    assert.deepEqual(ends,[false]);
    scroll(2401,0); area.scrollend({timeStamp:2402}); paint();
    assert.deepEqual(ends,[false]);
    detach();
  }
});

test('Mac Safari Home never passes the middle of three cards on the same wheel sequence', () => {
  for (const direction of [1,-1]) for (const handoff of [false,true]) {
    const {window,host} = safariScrollWindow();
    const cards = [direction === 1 ? 0 : 2];
    let distance = 0, time = 0;
    const bind = () => window.hauauBindHomeScroll(host, dy=>{distance+=dy;}, quick=>{
      if (quick && distance) cards.push(cards.at(-1)+Math.sign(distance));
      distance = 0;
    });
    let detach = bind();
    const origin = host.child.scrollTop;
    const wheel = (dy,cancelable) => {
      const area = host.child;
      area.wheel({target:area,deltaX:0,deltaY:dy*direction,cancelable,
        timeStamp:++time,stopImmediatePropagation(){}});
    };
    const scroll = offset => {
      host.child.scrollTop = origin + offset*direction;
      host.child.scroll({timeStamp:++time});
    };
    const end = () => host.child.scrollend({timeStamp:++time});
    wheel(15,true); scroll(15);
    wheel(10,false); scroll(25);
    scroll(14);
    window.paint();
    assert.deepEqual(cards,[1-direction,1]);
    if (handoff) { detach(); detach=bind(); }
    // Same physical gesture, including a late delta after native scrollend.
    wheel(6,false); scroll(20); scroll(0); end();
    wheel(3,false); scroll(3); scroll(0); end();
    wheel(2,false); end();
    assert.deepEqual(cards,[1-direction,1]);
    // Same direction and amplitude, but the browser starts a new gesture.
    wheel(3,true); scroll(3); scroll(0); end();
    assert.deepEqual(cards,[1-direction,1,1+direction]);
    detach();
  }
});

test('Mac Safari Home accepts a second light stroke while the previous snap is still moving', () => {
  for (const flags of [[true,false],[true,true],[false,false]]) {
    const {window,host} = safariScrollWindow();
    const releases = [];
    let distance = 0;
    const detach = window.hauauBindHomeScroll(host, dy=>{distance+=dy;}, quick=>{
      releases.push([distance,quick]);
      distance = 0;
    });
    const area = host.child, origin = area.scrollTop;
    const wheel = (timeStamp,deltaY,cancelable) => area.wheel({target:area,deltaX:0,deltaY,
      cancelable,timeStamp,stopImmediatePropagation(){}});
    const scroll = (timeStamp,offset) => {
      area.scrollTop = origin + offset;
      area.scroll({timeStamp});
    };
    wheel(1,8,flags[0]); scroll(2,8);
    wheel(3,4,flags[1]); scroll(4,12);
    scroll(5,7);
    window.paint();
    wheel(6,3,flags[0]);
    scroll(7,0); // Last frame of the old return, after the new input.
    area.scrollend({timeStamp:8});
    scroll(9,3); scroll(10,0);
    area.scrollend({timeStamp:11});
    assert.deepEqual(releases,[[12,true],[3,true]]);
    detach();
  }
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
  const route = html.slice(html.indexOf('    function feedAvatarId('), html.indexOf('    function memberHomeLogin()'));
  const resolve = hash => vm.runInNewContext(route + '\npublicAvatarVisit()', {location:{hash}, URLSearchParams});
  assert.equal(resolve('#/avatar-chat?avatarId=p'), 'p');
  assert.equal(resolve('#/avatar-chat?avatarId=p&mode=private'), 'p');
  assert.equal(resolve('#/feed/p?view=owner'), '');
  assert.equal(vm.runInNewContext(route + '\nfeedAvatarId()', {
    location:{hash:'#/feed/p?view=owner&from=favorites'}, URLSearchParams}), 'p');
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
      URL, window:{addEventListener(){}}, location:{hash:'#/explore'}, crypto:{randomUUID:()=> 'paint'},
      setTimeout:()=>1,clearTimeout(){},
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

const guestBrowsers = [
  {vendor:'Google Inc.',userAgent:'Chrome/143.0.0.0 Safari/537.36'},
  {vendor:'Google Inc.',userAgent:'Chrome/143.0.0.0 Safari/537.36 OPR/126.0.0.0'},
  {userAgent:'Firefox/145.0'}, {vendor:'Apple Computer, Inc.'},
];

test('the transparent guest shell on reload stays limited to Firefox and WebKit', () => {
  const start = html.indexOf("    if (avatarStartupScope() || initialRoute === '#/explore')");
  const preload = html.slice(start,html.indexOf('</script>',start));
  for (const browser of guestBrowsers) {
    const classes = new Set();
    vm.runInNewContext(preload,{
      initialRoute:'#/explore',holdInitialFeed:false,avatarStartupScope:()=>'',
      navigator:{...browser,onLine:true},performance:{getEntriesByType:()=>[{type:'reload'}]},
      document:{documentElement:{style:{},classList:{add:name=>classes.add(name)}},
        getElementById:()=>({textContent:JSON.stringify(binding)}),
        createElement:()=>({}),head:{append(){}}}
    });
    const native = browser.vendor!=='Google Inc.';
    assert.equal(classes.has('hauau-guest-start'),native);
    assert.equal(classes.has('hauau-guest-reload'),native);
  }
});

test('a guest video reload releases the first paint at its real frame, on exit or on failure', async () => {
  const script=fs.readFileSync(require.resolve('../web/hero-media-start.js'),'utf8');
  const desktop = (brand,mobile=false) => ({vendor:'Google Inc.',userAgentData:{
    brands:[{brand}],mobile,platform:'macOS'}});
  for (const browser of [...guestBrowsers,desktop('Google Chrome'),desktop('Opera'),
    desktop('Chromium'),desktop('Google Chrome',true)]) for (const outcome of ['frame','offline','stall','changed','decoded']) {
    const native = browser.vendor!=='Google Inc.';
    const blink = browser.userAgentData?.mobile === false;
    const timers=new Map(), listeners=new Map(), messages=[];
    const window={addEventListener:(name,fn)=>listeners.set(name,fn), removeEventListener:name=>listeners.delete(name)};
    const controller={scriptURL:'https://example.test/hero-media-worker.js',postMessage:msg=>messages.push(msg)};
    const saved={...confirmed,pivot:'a',until:Date.now()+60000,account:null,media:{...checkpoint,account:null},
      active:{page:{items:[{...row,id:checkpoint.id,hasFeedVideo:true,
        feedVideoUrl:outcome==='changed'?'different':checkpoint.video}]}}};
    let fence;
    vm.runInNewContext(script,{window,URL,location:{hash:'#/explore'},crypto:{randomUUID:()=>'ticket'},
      performance:{getEntriesByType:()=>[{type:'reload'}]},sessionStorage:{getItem:()=> 'tab'},
      navigator:{...browser,onLine:true,serviceWorker:{controller,addEventListener(){},register:async()=>null}},
      publicAvatarVisit:()=>'',avatarStartupScope:()=>'',avatarPlayback:{login:()=>null,read:()=>saved},
      Request:{prototype:{isReloadNavigation:false}},
      setTimeout:(fn,ms)=>{timers.set(ms,fn);return ms;},clearTimeout:id=>timers.delete(id),
      document:{baseURI:'https://example.test/',documentElement:{classList:{contains:name=>native && name==='hauau-guest-reload'}},
        getElementById:id=>id==='hauau-firebase-release'?{textContent:JSON.stringify(binding)}:fence,
        head:{append:node=>fence=node},createElement:()=>({setAttribute(k,v){this[k]=v;},remove(){fence=null;}})}});
    if ((!native && !blink) || outcome==='changed') {
      assert.equal(window.hauauHeroMedia.guestPaintBlocked(),false);
      assert.equal(timers.has(1200),false);
      assert.match(fence.src,/feedReload=1/);
      timers.get(500)();
    } else {
      assert.match(fence.src,/guestVideo=1/);
      assert.equal(timers.has(500),false);
      if (outcome==='decoded' && blink) {
        assert.ok(timers.has(1200));
        window.hauauHeroMedia.reveal();
      } else if (outcome==='decoded') {
        // With rendering blocked there can be no compositor callback yet.
        let reads=0, closed=0;
        const storage=new Map([[guestPlaybackKey,JSON.stringify(saved)],[key+'.tab.public','fixture']]);
        const v=visit('reload',{...browser,storage,head:true,
          createBitmap:async()=>{reads++;return {close(){closed++;}};},
          configureVideo(video){video.readyState=0;video.requestVideoFrameCallback=()=>1;}});
        v.window.hauauHeroMedia=window.hauauHeroMedia;
        v.confirm(confirmed);
        const player=v.video;
        player.readyState=2;
        player.onloadedmetadata();
        player.currentTime=0;
        player.onplaying();
        await new Promise(resolve=>setImmediate(resolve));
        assert.ok(fence);
        assert.equal(player.dataset.guestSeeking,'true');
        player.currentTime=checkpoint.seconds;
        player.onseeked();
        await new Promise(resolve=>setImmediate(resolve));
        assert.equal(player.dataset.guestSeeking,undefined);
        assert.equal(reads,1);
        assert.equal(closed,1);
      }
      if (outcome==='frame') window.hauauHeroMedia.reveal();
      if (outcome==='offline') listeners.get('offline')();
      if (outcome==='stall') timers.get(1200)();
    }
    assert.equal(fence,null);
    assert.equal(timers.size,0);
    assert.equal(messages.filter(m=>m.type==='hero-paint').length,1);
    assert.equal(messages.filter(m=>m.type==='hero-watch').length,native && outcome==='decoded'?1:0);
  }
});

test('Mac Chromium Home decodes one detached photo and transfers it only to its matching reader',async()=>{
  const script=fs.readFileSync(require.resolve('../web/hero-media-start.js'),'utf8');
  const project=binding.options.projectId;
  const login=JSON.stringify({project,uid:'first',login:1});
  const photo='https://example.test/selected.jpg';
  const active={page:{items:[{id:row.id,isPublic:true,avatarImageUrl:photo}]}};
  const media={id:row.id,photos:true,photo,account:login,revision:confirmed.revision};
  for(const mode of ['same','account','id','revision','url','private','cancel','chrome','nonMac','blocked']){
    const saved={...confirmed,active,media,account:login,until:Date.now()+60000};
    const requests=[],decoded=[],appended=[];
    const window={memberHomeLogin:()=>login,addEventListener(){},removeEventListener(){}};
    const controller={scriptURL:'https://example.test/hero-media-worker.js',postMessage(){}};
    const context={window,URL,AbortSignal,crypto:{randomUUID:()=>'ticket'},
      location:{hash:'#/home',hostname:mode==='blocked'?'hauau.de':'example.test'},
      performance:{getEntriesByType:()=>[{type:'reload'}]},
      navigator:{onLine:true,userAgentData:{mobile:false,platform:mode==='nonMac'?'Windows':'macOS',
        brands:[{brand:'Chromium'},...(mode==='chrome'?[{brand:'Google Chrome'}]:[])]},
        serviceWorker:{controller,addEventListener(){},register:async()=>null}},
      Request:{prototype:{isReloadNavigation:false}},publicAvatarVisit:()=>'',avatarStartupScope:()=>'/home',
      localStorage:{getItem:k=>k==='hauau.profile.login.'+project?login:null},
      sessionStorage:{getItem:k=>k.startsWith('hauau.playback.v1.')?JSON.stringify(saved):null},
      setTimeout(){},clearTimeout(){},
      fetch:async(url,options)=>{requests.push([url,options.cache]);return {ok:true,blob:async()=>new Blob(['photo'])};},
      Image:class{async decode(){decoded.push(this);}},
      document:{baseURI:'https://example.test/',documentElement:{classList:{add(){}}},
        getElementById:id=>id==='hauau-firebase-release'?{textContent:JSON.stringify(binding)}:null,
        head:{append:node=>appended.push(node)},createElement:tag=>({tag,setAttribute(){}})}};
    vm.runInNewContext(cache+'\n'+script,context);
    const hero=window.hauauHeroMedia;
    if(mode==='cancel')hero.reveal();
    await new Promise(resolve=>setImmediate(resolve));
    const skip=['nonMac','blocked'].includes(mode);
    assert.deepEqual(requests,skip?[]:[[photo,'force-cache']],mode);
    assert.equal(decoded.length,skip||mode==='cancel'?0:1,mode);
    assert.ok(appended.every(node=>node.tag==='script'));
    if(mode==='private')window.privateHomeAvatar=()=>'protected';
    const result=hero.takeHomePhoto(mode==='account'?'other':login,mode==='id'?'other':row.id,
      mode==='revision'?'new':confirmed.revision,mode==='url'?'different':photo);
    assert.equal(!!result,mode==='same'||mode==='chrome',mode);
    assert.equal(hero.takeHomePhoto(login,row.id,confirmed.revision,photo),undefined);
    if(result){
      assert.equal(result.image,decoded[0]);
      assert.match(result.image.src,/^blob:/);
      URL.revokeObjectURL(result.source);
    }
  }
});

test('public Home releases the document if the card stalls and cancels that deadline on a fast reload', async () => {
  const script = fs.readFileSync(require.resolve('../web/hero-media-start.js'),'utf8');
  for (const mode of ['blink','safari','macVideo','macPhoto','firefox','safariPhoto','photo','changed','otherViewer','otherVideo','private','noController','wrongController',
    'leaveHome','changeLogin','logout','lateController','lateOtherLogin']) for (const fast of [false,true]) {
    const saved = {...confirmed,account:'viewer',media:{account:mode==='otherViewer'?'other':'viewer',
      id:row.id,video:row.feedVideoUrl,revision:mode==='changed'?'10:0':confirmed.revision,photos:mode==='photo'}};
    if (mode==='otherVideo') saved.media.video+='?new';
    const macChromium = mode.startsWith('mac');
    if (mode.endsWith('Photo')) {
      saved.media.photos = true;
      saved.media.photo = 'https://example.test/selected.jpg';
      saved.active = {page:{items:[{...row,imageUrls:[saved.media.photo]}]}};
    }
    if (mode==='private') saved.active={page:{items:[{...row,isPublic:false}]}};
    const timers = new Map(), elements = new Map(), messages = [], handlers = new Map();
    const location = {hash:'#/home'};
    let login = 'viewer', viewer;
    const window = {memberHomeLogin:()=>login,hauauAvatarViewer:()=>viewer,
      navigation:{addEventListener:(name,fn)=>handlers.set(name,fn),removeEventListener:name=>handlers.delete(name)},
      addEventListener(name,fn,options) {
        handlers.set(name,event=>{ if (options?.once) handlers.delete(name); fn(event); });
      },removeEventListener:name=>handlers.delete(name)};
    const late = mode==='lateController' || mode==='lateOtherLogin';
    const controller = {
      scriptURL:mode==='wrongController'?'https://example.test/other.js':'https://example.test/hero-media-worker.js',
      postMessage:msg=>messages.push(msg)};
    const serviceWorker = {controller:mode==='noController' || late ? null : controller,
      addEventListener:(name,fn)=>handlers.set(name,fn),register:async()=>null};
    vm.runInNewContext(script,{window,URL,location,crypto:{randomUUID:()=>'ticket'},
      performance:{getEntriesByType:()=>[{type:'reload'}]},
      navigator:{onLine:true,serviceWorker},
      publicAvatarVisit:()=>'',avatarStartupScope:()=>'/home',
      avatarPlayback:{macChromium,firefoxDesktop:mode==='firefox',
        desktopSafari:!macChromium && !['blink','firefox'].includes(mode),login:()=>login,read:()=>saved},
      setTimeout:(fn,ms)=>{timers.set(ms,fn);return ms;},clearTimeout:id=>timers.delete(id),
      document:{baseURI:'https://example.test/',documentElement:{classList:{add(){}}},
        getElementById:id=>id==='hauau-firebase-release'?{textContent:JSON.stringify(binding)}:elements.get(id),
        head:{append:node=>elements.set(node.id,node)},createElement:()=>({setAttribute(k,v){this[k]=v;},remove(){elements.delete(this.id);}})}});
    const ready = window.hauauHeroMedia.homeVideoReady;
    let settled = false;
    const guarded = ['safari','macVideo','macPhoto','firefox','safariPhoto','leaveHome','changeLogin','logout'].includes(mode);
    if (guarded) {
      assert.equal(Object.prototype.toString.call(ready),'[object Promise]');
      ready.then(()=>{settled=true;});
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(settled,false,'the controller alone has not presented the matching clip');
    } else assert.ok(ready==null,mode);
    if (guarded || late || mode==='noController' || mode==='wrongController') {
      if (!guarded) assert.equal(elements.get(undefined).href,'#home-start');
      location.hash = '';
      if (fast) {
        handlers.get('currententrychange')({navigationType:'replace'});
        const check = timers.get(0);
        timers.delete(0);
        check();
      } else handlers.get('hashchange')();
      assert.ok(timers.has(guarded ? 6000 : 500),'the publication deadline is separate from the decoder');
      if (guarded) assert.equal(window.hauauHeroMedia.guestPaintBlocked(),true);
      if (late) {
        if (mode==='lateOtherLogin') login='other';
        serviceWorker.controller=controller;
        handlers.get('controllerchange')();
        if (mode==='lateOtherLogin') {
          assert.equal(elements.size,0);
          assert.equal(timers.size,0);
          continue;
        }
      }
    }
    if (mode==='noController' || mode==='wrongController') {
      assert.equal(elements.has('ticket'),false);
      window.hauauHeroMedia.reveal();
      assert.equal(messages.length,0);
      assert.equal(elements.size,0);
      assert.equal(timers.size,0);
      serviceWorker.controller=controller;
      handlers.get('controllerchange')();
      assert.equal(elements.size,0,'a late controller cannot arm a released gate');
      continue;
    }
    assert.equal(elements.get('ticket')?.blocking,'render');
    assert.match(elements.get('ticket').src,guarded || late ? /publicReload=1/ : /feedReload=1/);
    if (guarded || late) {
      viewer=login;
      location.hash='#/';
      handlers.get('hashchange')();
      assert.equal(window.hauauHeroMedia.guestPaintBlocked(),true);
    }
    if (mode==='leaveHome' || mode==='changeLogin') {
      if (mode==='changeLogin') login='other';
      location.hash=mode==='leaveHome' ? '#/favorites' : '#/home';
      handlers.get('hashchange')();
    } else if (mode==='logout') {
      viewer=null;
      handlers.get('hauau-avatar-viewer')();
    } else if (fast) window.hauauHeroMedia.reveal();
    else if (guarded || late) {
      if (guarded) {
        timers.get(180)();
        await new Promise(resolve=>setImmediate(resolve));
        assert.ok(settled && elements.has('ticket'));
        window.hauauHeroMedia.homeConfirmed();
        assert.equal(window.hauauHeroMedia.homeConfirmed,undefined);
        assert.equal(timers.has(6000),false);
      }
      timers.get(500)();
    } else timers.get(500)();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(settled,guarded,mode);
    assert.equal(handlers.has('hashchange'),false);
    assert.equal(handlers.has('currententrychange'),false);
    assert.equal(handlers.has('hauau-avatar-viewer'),false);
    assert.equal(elements.size,0);
    assert.equal(timers.size,0);
    window.hauauHeroMedia.reveal();
    assert.equal(messages.filter(m=>m.type==='hero-paint').length,1);
  }
});

test('a Home reload can paint independently of pending private media', () => {
  const script=fs.readFileSync(require.resolve('../web/hero-media-start.js'),'utf8');
  const worker={scriptURL:'https://example.test/hero-media-worker.js'};
  const window={privateHomeAvatar:()=>'current',hauauPrivateGalleryStart:{pending:true}};
  vm.runInNewContext(script,{window,URL,location:{hash:'#/home'},performance:{getEntriesByType:()=>[{type:'reload'}]},
    navigator:{onLine:true,serviceWorker:{controller:worker,addEventListener(){},register:async()=>null}},
    publicAvatarVisit:()=>'',avatarStartupScope:()=>'/home',
    document:{baseURI:'https://example.test/',getElementById:()=>({textContent:JSON.stringify(binding)}),
      createElement:()=>assert.fail('Private media blocked the document')}});
});

test('a guarded Home file shares the public paint handoff and releases Flutter on a miss, revocation or deadline', async () => {
  const coordinator = html.match(/<script id="home-media-start">([\s\S]*?)<\/script>/)[1];
  const hero = fs.readFileSync(require.resolve('../web/hero-media-start.js'),'utf8');
  for (const outcome of ['present','miss','revoked','deadline','slow local decoder','late grant','no grant','leave Home','decoder timeout']) {
    const {promise,resolve} = Promise.withResolvers();
    const timers = new Map(), elements = new Map(), messages = [];
    const start = {homeFrame:promise,pending:true};
    const handlers = {};
    const window = {hauauPrivateGalleryStart:start,privateHomeAvatar:()=>'selected',
      addEventListener:(name,fn)=>handlers[name]=fn,removeEventListener(){}};
    const transfer = ['late grant','no grant','leave Home','decoder timeout'].includes(outcome);
    if (transfer) window.hauauPrivateGalleryConnection = {transferring:true};
    const controller = {scriptURL:'https://example.test/hero-media-worker.js',postMessage:msg=>messages.push(msg)};
    const ctx = vm.createContext({window,warmHomeClip:null,URL,location:{hash:'#/home'},
      navigator:{onLine:true,serviceWorker:{controller,addEventListener(){},register:async()=>null}},
      publicAvatarVisit:()=>'',avatarStartupScope:()=>'/home',crypto:{randomUUID:()=>'ticket'},
      performance:{getEntriesByType:()=>[{type:'reload'}]},setTimeout:(fn,ms)=>{timers.set(ms,fn);return ms;},
      clearTimeout:id=>timers.delete(id),document:{baseURI:'https://example.test/',
        getElementById:id=>id==='hauau-firebase-release'?{textContent:JSON.stringify(binding)}:elements.get(id),
        head:{append:node=>elements.set(node.id,node)},createElement:()=>({setAttribute(k,v){this[k]=v;},remove(){elements.delete(this.id);}})}});
    vm.runInContext(coordinator,ctx);
    vm.runInContext(hero,ctx);
    assert.equal(elements.get('ticket')?.blocking,'render');
    window.hauauHeroMedia.reveal();
    assert.equal(elements.size,1,'an unrelated renderer cannot present this card');
    if (transfer) {
      timers.get(180)();
      await vm.runInContext('homeVideoStarting',ctx);
      ctx.location.hash='';
      handlers.hashchange();
      assert.equal(elements.size,1,'normalizing Home keeps the pending authorized transition');
      if (outcome === 'leave Home') {
        ctx.location.hash='#/favorites';
        handlers.hashchange();
      } else {
        start.transferDecodeRemaining = outcome==='no grant'?0:1020;
        timers.get(2500)();
        if (outcome!=='no grant') {
          assert.equal(elements.size,1,'the transfer deadline cannot expose an empty slot during decode');
          if (outcome==='decoder timeout') timers.get(1020)();
          else resolve();
        }
      }
    } else if (outcome === 'slow local decoder') {
      start.hasLiveHomeFile = true;
      timers.get(180)();
      await vm.runInContext('homeVideoStarting',ctx);
      assert.equal(elements.size,1,'Flutter starts while the same public transition waits for the local decoder');
      resolve();
    } else if (outcome === 'deadline') timers.get(180)();
    else resolve();
    await vm.runInContext('homeVideoStarting',ctx);
    assert.equal(elements.size,0,outcome);
    assert.equal(messages.filter(m=>m.type==='hero-paint').length,1,outcome);
  }
});

test('a warm private favorite keeps the render fence through worker activation until the live grant presents', async () => {
  const script=fs.readFileSync(require.resolve('../web/hero-media-start.js'),'utf8');
  const handlers={}, elements=[], messages=[];
  const location={hash:'#/feed/private?view=owner&from=favorites'};
  const worker={scriptURL:'https://example.test/hero-media-worker.js',postMessage:msg=>messages.push(msg)};
  const workers={controller:null,addEventListener:(event,fn)=>handlers[event]=fn,register:async()=>({active:worker})};
  const window={hauauPrivateGalleryStart:{pending:true},addEventListener:(event,fn)=>handlers[event]=fn};
  vm.runInNewContext(script,{window,URL,location,navigator:{onLine:true,serviceWorker:workers},
    publicAvatarVisit:()=>'',avatarStartupScope:()=>'',performance:{getEntriesByType:()=>[{type:'reload'}]},
    crypto:{randomUUID:()=>'ticket'},
    document:{baseURI:'https://example.test/',head:{append:element=>elements.push(element)},
      getElementById:id=>id==='hauau-firebase-release'?{textContent:JSON.stringify(binding)}:elements.find(e=>e.id===id),
      createElement:tag=>{
        assert.ok(['link','script'].includes(tag),'reload must display the original video directly');
        return {setAttribute(k,v){this[k]=v;},remove(){this.removed=true;}};
      }}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(messages[0].type,'hero-claim');
  workers.controller=worker;
  handlers.controllerchange();
  const native=elements.find(e=>e.id==='ticket');
  assert.match(native.src,/publicReload=1/,'the private grant gets the same bounded wait as public Home');
  assert.equal(native.blocking,'render');
  window.hauauHeroMedia.reveal();
  assert.ok(!native.removed,'a different renderer may settle before the private file');
  window.hauauPrivateGalleryStart.pending=false;
  window.hauauHeroMedia.reveal({parentElement:{matches:()=>true},isConnected:true,readyState:4,
    videoWidth:1920,videoHeight:1080});
  assert.equal(native.removed,true);
  assert.equal(messages.at(-1).type,'hero-paint');
});

test('a favorite render wait releases on a real logout or when its worker deadline expires', async () => {
  const startup=fs.readFileSync(require.resolve('../web/avatar-list-start.js'),'utf8');
  const scope={project:'fixture',uid:'reader',login:1000,requestFavoritePage:true};
  const auth={currentUser:null};
  let accountChange,released=0,painted;
  const context=vm.createContext({window:{dispatchEvent(){},hauauHeroMedia:{favoriteRowsReady(){released++;}}},
    Event,localStorage:{removeItem(){}},json:JSON.parse,storage:()=>JSON.stringify(scope),
    profileLoginKey:()=>'account',initializeAuth:()=>auth,accountScope:()=>null,
    sameScope:(a,b)=>a?.uid===b?.uid&&a?.login===b?.login,reloadOwner:scope,
    favoriteEntry:scope,favoriteReload:{...scope,favorites:{rows:[{id:'one'}]}},
    observedAuth:null,user:null,host:null,unsubscribe:null,authResolved:false,reloadTimer:null,
    pendingFavoriteOwnerPaint:true,finishFavoriteSection:null,clearTimeout,
    route:()=>'#/favorites',renderOwner:()=>{painted=context.favoriteReload;}});
  vm.runInContext(startup.slice(startup.indexOf('  function finishFavoriteOwnerPaint()'),
    startup.indexOf('  window.hauauFavoritePagePainted'))+
    startup.slice(startup.indexOf('  function observeAuth('),startup.indexOf('  function watchFavoriteStart(')),context);
  context.observeAuth({options:{projectId:scope.project}},{onAuthStateChanged(_,callback){accountChange=callback;return ()=>{};}},{});
  accountChange(null);
  assert.equal(released,1);
  assert.equal(painted,null,'the new frame contains no membership from the signed-out viewer');

  const service=fs.readFileSync(require.resolve('../web/hero-media-worker.js'),'utf8');
  const handlers={};
  let timeout,response;
  vm.runInNewContext(service,{URL,Response,self:{registration:{scope:'https://example.test/'},
    addEventListener(type,listener){handlers[type]=listener;}},
    setTimeout(fn,delay){timeout={fn,delay};return timeout;},clearTimeout(){}});
  handlers.fetch({clientId:'tab',request:{url:'https://example.test/hero-first-paint.js?ticket=page&publicReload=1'},
    respondWith(result){response=result;}});
  assert.equal(timeout.delay,9000,'a silent worker gets a bounded wait');
  timeout.fn();
  assert.equal(await (await response).text(),'','an unavailable page cannot hold the browser paint indefinitely');
});

test('a fresh favorite page waits for its existing worker and an approved list waits for its real name and portrait', () => {
  const script=fs.readFileSync(require.resolve('../web/hero-media-start.js'),'utf8');
  const startup=fs.readFileSync(require.resolve('../web/avatar-list-start.js'),'utf8');
  const elements=[], messages=[];
  let changed, ready=0, removed=0, names=[], portraits=[];
  const section={remove(){removed++;},querySelector:selector=>selector==='[data-favorite-rows]'?{}:null};
  const location={hash:'#/favorites'},window={innerHeight:900,addEventListener(){},removeEventListener(){}};
  const worker={scriptURL:'https://example.test/hero-media-worker.js',postMessage:msg=>messages.push(msg)};
  const context=vm.createContext({window,location,URL,route:()=>location.hash,
    navigator:{onLine:true,serviceWorker:{controller:worker,addEventListener(){},register:async()=>({active:worker})}},
    heroWorkerRegistration:undefined,publicAvatarVisit:()=>'',avatarStartupScope:()=>'',performance:{getEntriesByType:()=>[{type:'reload'}]},
    warmFavoriteReload:()=>({requestFavoritePage:true}),crypto:{randomUUID:()=>'ticket'},
    json:JSON.parse,passwordAccepted:()=>true,authResolved:false,activeScope:()=>({uid:'reader'}),sameScope:(a,b)=>a?.uid===b?.uid,
    MutationObserver:class {constructor(fn){changed=fn;}observe(){}disconnect(){}},
    document:{body:{},baseURI:'https://example.test/',head:{append:element=>elements.push(element)},
      addEventListener(){},removeEventListener(){},querySelectorAll:s=>s.includes('name')?names:portraits,
      getElementById:id=>id==='hauau-firebase-release'?{textContent:JSON.stringify(binding)}:id==='section-start'?section:elements.find(e=>e.id===id),
      createElement:()=>({setAttribute(k,v){this[k]=v;},remove(){this.removed=true;}})}});
  vm.runInContext(script,context);
  assert.match(elements.find(e=>e.id==='ticket').src,/publicReload=1/,
    'the scoped request can finish the first content from its worker without waiting for Flutter');
  context.warmFavoriteReload=()=>({uid:'reader',favorites:{rows:[{id:'struppi',isPublic:true,avatarImageUrl:'portrait'}]}});
  window.hauauHeroMedia.favoriteRowsReady=()=>ready++;
  vm.runInContext(startup.slice(startup.indexOf('  const favoriteEntry ='),startup.indexOf('  function ownedFavorites(')),context);
  vm.runInContext('let favoriteOpen;' + startup.slice(startup.indexOf('  let pressedSection'),
    startup.indexOf('  window.hauauBindFavoriteReload')),context);
  window.hauauFinishSection();
  assert.equal(removed,0,'the header cannot remove the approved HTML list');
  location.hash='#/home';
  window.hauauFavoritePagePainted('{"struppi":true}');
  assert.equal(ready,0,'an offscreen page does not finish the returning list');
  location.hash='#/favorites';
  window.hauauFavoritePagePainted('{"struppi":true}');
  assert.equal(ready,0,'the star and row background are not the finished row');
  const getBoundingClientRect=()=>({top:12,bottom:48,height:36,width:36});
  names=[{dataset:{favoriteName:'struppi'},textContent:'Struppi',getBoundingClientRect}];
  const img={complete:false,naturalWidth:0};
  portraits=[{dataset:{favoritePortrait:'struppi'},getBoundingClientRect,querySelector:t=>t==='img'?img:null}];
  changed();
  assert.equal(ready,0,'a platform view with a pending portrait has not painted the image');
  img.complete=true; img.naturalWidth=72;
  changed();
  assert.equal(ready,1);
  assert.equal(removed,1,'the actual visible row replaces the HTML list once');
  vm.runInContext('awaitingFavoritePage = true',context);
  portraits[0].querySelector=t=>t==='svg'?{}:null;
  window.hauauFavoritePagePainted('{"struppi":true}');
  assert.equal(ready,2,'a genuine image error uses the existing replacement icon');
  vm.runInContext('awaitingFavoritePage = true',context);
  portraits=[];
  window.hauauFavoritePagePainted('{"struppi":false}');
  assert.equal(ready,3,'no portrait URL needs only the actual name');
});


test('a startup rail transfers the same controls and retires the previous input and paint owner', () => {
  const window = {hauauFirstPanel:{paintFeedRail(view,state){view.state=state;}}};
  const template = {querySelector:id=>({cloneNode:()=>({id})})};
  const document = {getElementById:()=>({content:template})};
  const host = {classList:{toggle(){}},attachShadow(){
    assert.equal(this.shadowRoot,undefined,'there is only one shadow root');
    return this.shadowRoot={children:[],append(...elements){this.children.push(...elements);},
      getElementById(id){return this.children.find(el=>el.id==='#'+id);}};
  }};
  vm.runInNewContext(source.slice(source.indexOf('  function paintCaption('),
    source.indexOf('  function feedControls(')),{window,document});
  const actions=[];
  const first=window.hauauMountFeedRail(host,'{"ready":true,"liked":false}',a=>actions.push('startup '+a));
  const buttons=host.shadowRoot.getElementById('rail');
  const tap=()=>buttons.onclick({target:{closest:()=>({dataset:{act:'like'}})}});
  tap();
  const live=window.hauauMountFeedRail(host,'{"ready":true,"liked":true}',a=>actions.push('flutter '+a));
  first.dispose();
  first.update('{"ready":true,"liked":false}');
  assert.equal(host.shadowRoot.getElementById('rail'),buttons);
  assert.equal(host.shadowRoot.children.length,2,'one stylesheet and one rail');
  assert.equal(buttons.state.liked,true);
  tap();
  assert.deepEqual(actions,['startup like','flutter like']);
  live.dispose();
  assert.equal(buttons.onclick,null);
});

function visit(type, {head = false, sharedFailure, flutterMounted = false, withShareTab = false, fromFavorites = false, fromSignIn = false, guestHome = false, memberHome = false, directAvatar = false, directFavorite = false, signedIn = fromFavorites || memberHome || directAvatar || directFavorite, storage, fetchPhoto, prepareWarmClip, createBitmap, railWorkers, configureVideo, build = binding.build, clock = Date, vendor, userAgent, userAgentData, maxTouchPoints, serviceWorker, navigationEvents, requestApi} = {}) {
  const saved = storage ?? new Map([[key, JSON.stringify({...confirmed, media:checkpoint})], [key+'.tab', 'visit']]);
  const events = {}, sent = [], navigation = [], shareTabs = [], channels = [], timers = new Map();
  const ports = [];
  const signals = {};
  const handlers = {addEventListener:(name, fn, options)=>{events[name] = fn;signals[name] = options?.signal;}, removeEventListener:name=>delete events[name]};
  const window = {...handlers,navigation:navigationEvents,open:(...args)=>shareTabs.push(args)};
  const videos = [], images = [], intersections = new Map();
  const observers = new Set(), sizes = new Map();
  class TestImage {
    constructor() { images.push(this); }
    style = {};
    dataset = {};
    complete = true;
    naturalWidth = 100;
    getAttribute(name) { return this[name]; }
    decode() {
      if (this.src === 'data:image/jpeg;base64,/9j/2Q==') {
        this.naturalWidth=0;
        return Promise.reject(Error('truncated JPEG'));
      }
      return Promise.resolve();
    }
    replaceWith(other) { img = other; }
  }
  let img = new TestImage();
  const footer = {dataset:{}, contains:node=>node === footer.child, replaceChildren:node=>{footer.child=node;}};
  const panel = {isConnected:true, contains:video=>video.parentNode === panel, closest:()=>null, querySelector:selector=>selector === 'footer' ? footer : selector === 'img' ? img :
    selector === 'img[data-video-frame]' ? ('videoFrame' in img.dataset ? img : null) : {},
    prepend:v=>{v.isConnected = true;v.parentNode = panel;}, append:rail=>{panel.rail=rail;panel.portrait=rail.querySelector('img');}};
  const home = {dataset:{}, querySelector:selector=>selector === '[data-guest-preview]' ? panel : null};
  // The actual head can deliver the grant before the home template exists.
  let homeMounted = !sharedFailure?.startsWith('granted');
  const document = {...handlers, baseURI:'https://example.test/', documentElement:{lang:'de'},
    body:{append(element){element.isConnected=true; element.parentNode=this;}},
    createElement(tag) {
      if (tag === 'div') return {dataset:{}, querySelector:home.querySelector, contains:el=>el===panel,
        append(){}, remove(){this.isConnected=false;}};
      if (tag === 'aside') {
        return {dataset:{}, append(controls){this.controls=controls;}, contains(el){return this.controls['[data-panel-paint=rail]'] === el;},
          querySelector(tag){return this.controls[tag];}, addEventListener(name,fn){this[name]=fn;}};
      }
      if (tag === 'img') return {dataset:{}, parentElement:{setAttribute(){}}, getAttribute(name){return this[name];},
        removeAttribute(name){delete this[name];}};
      if (tag === 'canvas') return {getContext:()=>({drawImage(){}}), toDataURL:()=> 'data:image/webp;base64,YQ=='};
      assert.equal(tag, 'video');
      const video = {dataset:{}, style:{}, duration:15, currentTime:0, readyState:4, videoWidth:100, videoHeight:100,
        closest:()=>panel, getBoundingClientRect:()=>({width:100,height:100}),
        paused:true, play(){this.paused=false; return Promise.resolve();}, pause(){this.paused=true;},
        removeAttribute(name){delete this[name];}, load(){}, remove(){}};
      configureVideo?.(video);
      videos.push(video);
      return video;
    },
    querySelector:selector=>selector === 'flutter-view' && flutterMounted ? {} :
      selector === '.hauau-start-nav:not([hidden])' && signedIn ? {} : null,
    querySelectorAll:()=>videos.filter(v=>v.isConnected),
    getElementById:id=>id === 'home-start'
      ? (!homeMounted || fromFavorites || fromSignIn || guestHome ? null : home)
      : id === 'home-intro' ? {content:{cloneNode:()=>({})}} : id === 'avatar-rail-start' ? {content:{cloneNode:()=>({
        img:document.createElement('img'),'[data-panel-paint=rail]':document.createElement('div')
      })}} : {textContent:JSON.stringify({...binding,build,...(railWorkers && {options:{...binding.options,appId:'test-app'}}),
        ...(sharedFailure?.startsWith('granted') && {options:{...binding.options,storageBucket:'demo.test'}})})}};
  const location = {hash:directFavorite ? '#/feed/' + row.id + '?from=favorites' : directAvatar ? '#/feed/' + row.id : memberHome || guestHome ? '' : fromFavorites ? '#/favorites' : fromSignIn ? '#/sign-in' : '#/explore',
    hostname:'example.test', assign:url=>navigation.push(url)};
  const login = JSON.stringify({project:binding.options.projectId, uid:'viewer', login:1});
  const prepare=head?'warmHomeClip=preloadHomeClip();window.headPorts=countPorts();':'';
  // Each document starts its own monotonic clock on the simulated timeline.
  const timeOrigin = clock.now();
  vm.runInNewContext(cache + '\n' + homePreload + '\n'+prepare+'\n' + source, {
    countPorts:()=>ports.length,initialRoute:location.hash,holdInitialFeed:false,
    window, document, URL, Date:clock, Image:TestImage, AbortController, AbortSignal, crypto:{randomUUID:()=> railWorkers ? '10000000-0000-4000-8000-000000000001' : 'fresh'},
    privateHomeAvatar:()=>window.privateHomeAvatar?.(),
    Request:requestApi, Blob,
    warmHomeClip:prepareWarmClip?.(document.createElement, signedIn ? login : null),
    requestAnimationFrame:fn=>fn(),
    ResizeObserver:class {
      constructor(notify){this.notify=notify;}
      observe(node){sizes.set(node,this.notify);}
      disconnect(){for (const [node,notify] of sizes) if (notify===this.notify) sizes.delete(node);}
    },
    MutationObserver:class {
      constructor(notify){this.notify=notify;}
      observe(){observers.add(this);}
      disconnect(){observers.delete(this);}
    },
    IntersectionObserver:class {
      constructor(notify){this.notify=notify;}
      observe(slot){this.slot=slot; intersections.set(slot,this.notify);}
      disconnect(){intersections.delete(this.slot);}
    },
    createImageBitmap:createBitmap ?? (async()=>({width:200,height:200,close(){}})),
    publicAvatarVisit:()=>location.hash.startsWith('#/feed/') ? location.hash.slice(7).split('?')[0] : '',
    avatarStartupScope:()=>location.hash.startsWith('#/feed/') ? location.hash.slice(7).split('?')[0] : memberHome && !location.hash ? '/home' : '',
    returningAvatarMember:()=>signedIn, returningOwnerShell:false,
    fetch:(url,options)=>options?.cache === 'force-cache' && fetchPhoto
      ? fetchPhoto(url) : Promise.resolve({ok:true,text:async()=>''}),
    performance:{now:()=>clock.now()-timeOrigin,timeOrigin,getEntriesByType:()=>[{type}]}, navigator:{onLine:true,vendor,userAgent,userAgentData,maxTouchPoints,serviceWorker},
    location:Object.assign(location,{origin:'https://example.test'}),
    MessageChannel:class {
      constructor() {
        this.port1 = {dedicated:true,postMessage:m=>sent.push(m),start(){},close(){}};
        this.port2 = {};
        ports.push(this.port1);
      }
    },
    Worker:class {
      postMessage(){window.testDedicated=this;}
      terminate(){this.terminated=true;}
    },
    SharedWorker:class {
      constructor(url, options) {
        if (sharedFailure==='construct') throw Error('shared connection unavailable');
        this.port = {workerUrl:url.href,workerName:options.name,postMessage(m) {
          if (m.type==='ping') {
            this.ping = m;
            this.pings=(this.pings||0)+1;
            if (sharedFailure==='silent') return;
            const opened=!!m.opening && sharedFailure!=='send' && sharedFailure!=='legacy';
            this.onmessage({data:{type:'pong',decoderUrl:m.decoderUrl,opened}});
            if (opened) this.postMessage(m.opening);
          } else if (sharedFailure==='send' && m.type==='open') throw Error('closed port');
          else {
            sent.push(m);
            if (sharedFailure==='revokedInHead' && m.type==='open') {
              this.onmessage({data:{type:'state',...confirmed}});
              this.onmessage({data:{type:'unavailable'}});
            }
            if (sharedFailure?.startsWith('granted') && m.type==='open') {
              this.onmessage({data:{type:'state',...confirmed,active:m.saved.active}});
              window.earlyVideo = videos[0];
              if (sharedFailure==='grantedRevoked') this.onmessage({data:{type:'unavailable'}});
            }
          }
        },start(){},close(){}};
        if (railWorkers && url.pathname.endsWith('/owner-avatar-worker.js')) railWorkers.push(this.port);
        else ports.push(this.port);
      }
    },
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
  // The worker harness inspects the exact state sent to the component. The
  // component's real DOM and input transfer are covered by the browser test.
  const receive = (host,value,act) => {
    host.clickControl = act;
    const update = next => { host.state = JSON.parse(next); };
    update(value);
    return {update,dispose(){}};
  };
  window.hauauMountFeedRail = window.hauauMountHomeCaption = receive;
  if (!homeMounted) {
    homeMounted = true;
    window.hauauGuestShellReady();
  }
  return {window, get video(){return videos[0];}, videos, get img(){return img;}, home, panel, footer, saved, sent, navigation, events, shareTabs, channels, timers, location, login,
    document, signals, ports, images, intersections, observers, sizes, dismissHome:()=>{homeMounted=false;}, signIn:()=>{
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

function publicWindow(ids) {
  const items = Array.from(ids, id => ({...row,id,feedVideoUrl:'https://example.test/'+id+'.mp4'}));
  return {...confirmed,selected:items[0].id,active:{cursor:'',page:{items,next:null}}};
}

test('Flutter owns the feed window alone after a failed handoff, list previews stay independent', () => {
  for (const memberHome of [false,true]) {
    const v = visit('reload',{memberHome,flutterMounted:true});
    const stop = v.window.hauauGuestWatch(binding.options.projectId,()=>{},memberHome ? '/home' : '');
    v.confirm({type:'unavailable'});
    assert.ok(v.sent.some(m=>m.type==='close' && m.abandon));
    const items = publicWindow('ABCDE').active.page.items;
    for (const item of items) {
      assert.equal(v.window.hauauPrepareUpcomingVideo(item.id,item.feedVideoUrl,true),null);
    }
    stop();
    assert.equal(v.window.hauauPrepareUpcomingVideo(items[0].id,items[0].feedVideoUrl,true),null);
    assert.equal(v.videos.length,0);
    const release = v.window.hauauPrepareUpcomingVideo(items[0].id,items[0].feedVideoUrl,false);
    assert.equal(v.videos.length,1);
    release();
  }
});

test('ending a feed releases a still-mounted unclaimed neighbor and cancels its pending metadata', () => {
  for (const end of ['sign-in','offline','unsubscribe','revision','lease']) {
    const listeners = new Set();
    const v = visit('navigate',{storage:new Map(),vendor:'Apple Computer, Inc.'});
    const stop = v.window.hauauGuestWatch(binding.options.projectId,()=>{});
    const page = publicWindow('AB');
    v.confirm(page);
    v.dismissHome();
    const next = page.active.page.items[1];
    const create = v.document.createElement;
    v.document.createElement = tag => {
      const element = create(tag);
      if (tag === 'video') Object.assign(element,{readyState:0,
        addEventListener(name,fn){if (name === 'loadedmetadata') listeners.add(fn);},
        removeEventListener(name,fn){if (name === 'loadedmetadata') listeners.delete(fn);}});
      return element;
    };
    const release = v.window.hauauPrepareUpcomingVideo(next.id,next.feedVideoUrl,true);
    const video = v.window.hauauGuestReloadPlayer(next.id,next.feedVideoUrl);
    assert.ok(video.src);
    assert.equal(listeners.size,1);
    video.isConnected = true;
    video.play();
    if (end === 'sign-in') { v.signIn(); v.events['hauau-avatar-viewer'](); }
    if (end === 'offline') v.events.offline();
    if (end === 'unsubscribe') stop();
    if (end === 'revision') v.confirm({...page,version:3,revision:'10:0'});
    if (end === 'lease') {
      release();
      for (const [run,delay] of v.timers) if (delay === 1000) run();
    }
    assert.equal(video.src,undefined,end);
    assert.equal(video.paused,true,end);
    assert.equal(listeners.size,0,end);
    if (end !== 'lease') release();
  }
});

test('a renewed feed preload gets its own handoff interval and cancels the previous timer', () => {
  const v=visit('navigate',{storage:new Map()});
  const page=publicWindow('AB');
  v.confirm(page);
  const card=page.active.page.items[1];
  const prepare=()=>v.window.hauauPrepareUpcomingVideo(card.id,card.feedVideoUrl,true);
  const deadlines=()=>[...v.timers].filter(([,delay])=>delay===1000).map(([fn])=>fn);
  const release=prepare();
  const video=v.window.hauauGuestReloadPlayer(card.id,card.feedVideoUrl);
  release();
  const [first]=deadlines();
  assert.ok(first);
  const again=prepare();
  assert.ok(!v.timers.has(first));
  again();
  assert.equal(deadlines().length,1);
  assert.equal(v.window.hauauGuestReloadPlayer(card.id,card.feedVideoUrl),video);
  v.events.offline();
  assert.equal(deadlines().length,0);
  assert.equal(video.src,undefined);
});

test('30 reverse swipes reuse both Safari guest players and final exit releases them and the pending read', {timeout:1500}, async () => {
  const v=visit('navigate',{vendor:'Apple Computer, Inc.',storage:new Map()});
  const page=publicWindow('AB');
  v.confirm(page);
  v.dismissHome();
  const players = new Map();
  for (let i=0;i<=30;i++) {
    const card=page.active.page.items[i%2];
    v.window.hauauGuestSelect(card.id);
    v.confirm({...page,selected:card.id});
    const video=v.window.hauauGuestReloadPlayer(card.id,card.feedVideoUrl);
    if (!players.has(card.id)) {
      players.set(card.id,video);
      video.isConnected=true;
      video.currentTime=i+2;
    }
    assert.equal(video,players.get(card.id));
    assert.equal(video.currentTime,i%2+2);
    video.play();
    assert.equal(v.videos.filter(v=>!v.paused).length,1);
  }
  assert.equal(v.videos.length,2);
  const read=v.window.hauauGuestRead('next');
  v.document.hidden=true;
  v.events.pagehide({persisted:false});
  assert.ok(v.videos.every(video=>video.paused && !video.src && video.preload==='none'));
  await assert.rejects(read,/Guest visit ended/);
});

test('final pagehide stops the worker and releases detached players without blanking the active video', () => {
  for (const memberHome of [false,true]) {
    const v = visit('reload',{memberHome});
    const watches = [];
    v.window.hauauHeroMedia = {watch(owner,url){watches.push(url);},reveal(){}};
    const page = publicWindow('ABCDE');
    v.confirm(page);
    const [active,...neighbors] = page.active.page.items;
    if (!memberHome) {
      for (const item of neighbors) {
        assert.equal(typeof v.window.hauauPrepareUpcomingVideo(item.id,item.feedVideoUrl,true),'function');
      }
    }
    assert.equal(v.videos.length,5);
    assert.equal(watches.at(-1),active.feedVideoUrl);
    const current = v.videos.find(video=>video.dataset.avatar===active.id);
    const connected = v.videos.find(video=>video.dataset.avatar===neighbors[0].id);
    connected.isConnected = true;
    v.events.pagehide({persisted:false});
    assert.equal(watches.at(-1),null);
    assert.equal(current.src,active.feedVideoUrl);
    assert.equal(connected.src,neighbors[0].feedVideoUrl);
    assert.equal(v.videos.filter(video=>video.src).length,2);
  }
});

test('final pagehide cancels unfinished frame callbacks and guest listeners after preserving the player position', () => {
  for (const [type,memberHome] of [['navigate',false],['reload',false],['reload',true]]) {
    const storage = new Map(), frames = new Set();
    const v = visit(type,{memberHome,storage,vendor:'Apple Computer, Inc.',configureVideo(video){
      video.requestVideoFrameCallback = fn => {frames.add(fn);return fn;};
      video.cancelVideoFrameCallback = fn => frames.delete(fn);
    }});
    v.confirm(confirmed);
    const video = v.video, source = video.src;
    video.currentTime = 3.25;
    video.onplaying();
    assert.ok(frames.size);
    const lateFrames = [...frames];
    const visibilitySignal = v.signals.visibilitychange;
    v.events.pagehide({persisted:false});
    assert.equal(frames.size,0);
    assert.equal(visibilitySignal.aborted,true);
    assert.equal(v.signals['hauau-avatar-viewer'].aborted,true);
    assert.equal(video.onplaying,null);
    assert.equal(video.onerror,null);
    assert.equal(video.src,source);
    assert.equal(video.isConnected,true);
    const name = 'hauau.playback.v1.'+JSON.stringify([binding.options.projectId,memberHome ? '/home' : '',memberHome ? v.login : null]);
    video.currentTime = 6;
    for (const fn of lateFrames) fn();
    assert.equal(JSON.parse(storage.get(name)).media.seconds,3.25);
  }
});

test('a discarded Safari page releases its decoder only after the last visible frame', () => {
  for (const hidden of [true,false]) {
    const storage = new Map();
    const v = visit('reload',{storage,vendor:'Apple Computer, Inc.'});
    v.confirm(confirmed);
    const video = v.video;
    video.currentTime = 3.125;
    v.document.hidden = hidden;
    v.events.pagehide({persisted:false});
    if (!hidden) {
      assert.ok(video.src);
      v.document.hidden = true;
      v.events.visibilitychange();
    }
    assert.equal(video.src,undefined);
    assert.equal(video.paused,true);
    const key = 'hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'',null]);
    assert.equal(JSON.parse(storage.get(key)).media.seconds,3.125);
  }
});

test('WebKit releases the guest decoder without a canvas and retains the member Home layer', () => {
  for (const memberHome of [false,true]) for (const mac of [false,true]) {
    const v = visit('reload',{memberHome,vendor:'Apple Computer, Inc.',
      ...(mac && {userAgent:'Macintosh AppleWebKit Safari/605'})});
    v.confirm(confirmed);
    const video = v.video;
    const calls = [];
    v.dismissHome();
    video.videoWidth = 1080;
    video.videoHeight = 1920;
    video.parentElement = {firstElementChild:video};
    video.closest = () => null;
    video.after = frame => {frame.parentElement=video.parentElement;calls.push([frame.width,frame.height]);};
    video.load = () => calls.push('reset');
    video.remove = () => calls.push('detach');
    video.currentTime = 3.125;
    video.paused = false;
    const create = v.document.createElement;
    v.document.createElement = tag => tag === 'canvas' ? {style:{},remove(){},getContext:()=>({
      drawImage(source,x,y,...scaled){if(scaled.length)return;assert.equal(source,video);assert.equal(x+y,0);calls.push('frame');}
    }),toDataURL:()=>''} : create(tag);
    video.onplaying();
    v.events.beforeunload?.({defaultPrevented:true});
    assert.deepEqual(calls,memberHome && !mac ? [[1080,1920],'frame'] : []);
    v.events.beforeunload?.({});
    assert.deepEqual(calls,!memberHome ? [] : mac ? [[1080,1920],'frame'] : [[1080,1920],'frame','frame']);
    v.events.pagehide({persisted:false});
    v.document.hidden = true;
    v.events.visibilitychange();
    assert.equal(video.paused,true);
    assert.equal(video.src,undefined);
    assert.equal(video.onplaying,null);
    assert.deepEqual(calls.slice(-2),['detach','reset']);
  }
});

test('a public WebKit frame ends with its selection, source, permission or photo mode', () => {
  for (const change of ['select','source','private','revision','photo','offline','account','route']) {
    const memberHome = change==='private';
    const v = visit('reload',{memberHome,vendor:'Apple Computer, Inc.'});
    v.confirm(confirmed);
    v.dismissHome();
    const video = v.video, frames = [];
    video.parentElement = {firstElementChild:video};
    video.closest = () => null;
    video.after = frame => {frame.parentElement=video.parentElement;frames.push(frame);};
    const create = v.document.createElement;
    v.document.createElement = tag => tag === 'canvas' ? {style:{},remove(){this.removed=true;},
      getContext:()=>({drawImage(){}}),toDataURL:()=>''} : create(tag);
    video.paused = false;
    const played = video.onplaying;
    played();
    assert.equal(frames.length,memberHome?1:0,change);
    if (change==='select') v.window.hauauGuestSelect('q');
    if (change==='source') v.window.hauauGuestMedia(row.id,'','https://example.test/other.mp4',false);
    if (change==='private') {
      v.window.hauauAvatarViewer = () => v.login;
      v.window.hauauMarkVisibleHomePage('hauau.home.private.'+v.login,null);
    }
    if (change==='revision') v.confirm({...confirmed,revision:'10:0',version:3});
    if (change==='photo') v.window.hauauGuestMedia(row.id,'photo',row.feedVideoUrl,true);
    if (change==='offline') v.events.offline();
    if (change==='account') { v.signIn();v.events['hauau-avatar-viewer'](); }
    if (change==='route') {v.location.hash='#/favorites';v.events.hashchange();}
    if (memberHome) {
      assert.equal(frames[0].removed,true,change);
      assert.equal(frames[0].width+frames[0].height,0,change);
    }
    played();
    assert.equal(frames.length,memberHome?1:0,change);
  }
});

test('late Home visibility confirms only its already playing public source', () => {
  const v = visit('reload',{memberHome:true,vendor:'Apple Computer, Inc.'});
  v.window.hauauAvatarViewer = () => v.login;
  v.confirm(confirmed);
  v.dismissHome();
  const video = v.video, layers = [];
  video.parentElement = {firstElementChild:video};
  video.closest = () => null;
  video.after = layer => {layer.parentElement=video.parentElement;layers.push(layer);};
  const create = v.document.createElement;
  v.document.createElement = tag => tag==='canvas' ? {...create(tag),style:{},remove(){}} : create(tag);
  const mark = id => v.window.hauauMarkVisibleHomePage('hauau.home.private.'+v.login,id);
  mark(null);
  video.paused = false;
  video.play = () => assert.fail('must not restart');
  v.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,'/home');
  video.onplaying();
  assert.equal(layers.length,0);
  mark(row.id);
  assert.equal(layers.length,1);
  mark(null);
  assert.equal(layers[0].width,0);
});

test('a persisted guest visit restores its confirmed position before Flutter attaches', () => {
  for (const type of ['navigate','reload']) {
    for (const changed of [false,true]) {
      const v = visit(type,{storage:new Map()});
      v.confirm(confirmed);
      v.video.currentTime = 3.125;
      v.events.pagehide({persisted:true});
      assert.equal(v.signals.visibilitychange.aborted,false);
      assert.equal(v.signals.pageshow.aborted,false);
      v.events.pageshow({persisted:true});
      assert.equal(v.ports.length,2);
      assert.equal(v.sent.filter(m=>m.type==='open').at(-1).saved?.media?.seconds,3.125);
      v.confirm(changed ? {...confirmed,revision:'other',version:7} : confirmed);
      const video = v.videos.at(-1);
      video.onloadedmetadata?.();
      assert.equal(video.paused,false);
      assert.equal(video.isConnected,true);
      assert.equal(video.currentTime,changed ? 0 : 3.125);
    }
  }
});

test('final hidden WebKit release includes a connected feed neighbor during a swipe', () => {
  for (const memberHome of [false,true]) {
    const v = visit('reload',{memberHome,vendor:'Apple Computer, Inc.'});
    const page = publicWindow('ABCDE');
    v.confirm(page);
    const next = page.active.page.items[1];
    if (!memberHome) v.window.hauauPrepareUpcomingVideo(next.id,next.feedVideoUrl,true);
    const neighbor = v.videos.find(video=>video.dataset.avatar===next.id);
    neighbor.isConnected = true;
    v.document.hidden = true;
    v.events.pagehide({persisted:false});
    assert.equal(neighbor.src,undefined);
  }
});

test('a late hide releases all connected Safari players except a replaced source', () => {
  const v = visit('reload',{memberHome:true,vendor:'Apple Computer, Inc.'});
  const page = publicWindow('ABCDE');
  v.confirm(page);
  const lookup = i => v.videos.find(video=>video.dataset.avatar===page.active.page.items[i].id);
  const current=lookup(0), neighbor=lookup(1), replaced=lookup(2);
  neighbor.isConnected = replaced.isConnected = true;
  const callbacks = [];
  v.document.addEventListener = (name,fn,options) => {
    if (name==='visibilitychange' && options.once) callbacks.push(fn);
  };
  v.events.pagehide({persisted:false});
  assert.ok(current.src && neighbor.src && replaced.src);
  replaced.src='https://example.test/other.mp4';
  v.document.hidden = true;
  for (const fn of callbacks) fn();
  assert.equal(current.src,undefined);
  assert.equal(neighbor.src,undefined);
  assert.equal(replaced.src,'https://example.test/other.mp4');
});

test('a cold guest surrendering the player to a different account cancels outstanding frame work', () => {
  const frames = new Set();
  const v = visit('navigate',{storage:new Map(),configureVideo(video){
    video.requestVideoFrameCallback = fn => {frames.add(fn);return fn;};
    video.cancelVideoFrameCallback = fn => frames.delete(fn);
  }});
  v.confirm(confirmed);
  assert.ok(frames.size);
  v.signIn();
  v.events['hauau-avatar-viewer']();
  assert.equal(frames.size,0);
});

test('a discarded document detaches its feed port and ends only its dedicated fallback', () => {
  for (const sharedFailure of [undefined,'construct']) {
    const savedKey='hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'',null]);
    const saved={...confirmed,account:null,until:Date.now()+60000,media:checkpoint};
    const v=visit('reload',{sharedFailure,storage:new Map([[savedKey,JSON.stringify(saved)]])});
    const port=v.ports.at(-1);
    assert.equal(typeof port.onmessage,'function');
    v.confirm(confirmed);
    v.events.pagehide({persisted:false});
    assert.equal(port.onmessage,null);
    assert.equal(port.onmessageerror,null);
    if (sharedFailure) assert.equal(v.window.testDedicated.terminated,true);
    else assert.equal(v.window.testDedicated,undefined);
  }
});

test('a guest upgrades the old checkpoint once and saves only one session copy', () => {
  const v=visit('reload');
  v.confirm(confirmed);
  v.events.pagehide({persisted:false});
  assert.equal(v.saved.has(key),false);
  assert.equal(JSON.parse(v.saved.get(guestPlaybackKey)).selected,row.id);
});

test('home selects the playing destination over a paused duplicate', () => {
  const v=visit('reload',{memberHome:true});
  v.confirm(confirmed);
  let frame, calls=0;
  Object.assign(v.home,{isConnected:true,contains:()=>false});
  Object.assign(v.video,{isConnected:true,paused:true,removeEventListener(){},
    requestVideoFrameCallback(){assert.fail('paused duplicate');}});
  v.videos.push({...v.video,paused:false,requestVideoFrameCallback(fn){frame=fn;}});
  v.window.hauauGuestWaitForVideo(row.feedVideoUrl,()=>calls++);
  frame();
  assert.equal(calls,1);
});

test('home can hand off the selected player before the worker confirms a fast swipe', () => {
  const v=visit('reload',{memberHome:true});
  const second={...row,id:'q',feedVideoUrl:'https://example.test/second.mp4'};
  const page={items:[row,second]};
  v.confirm({...confirmed,active:{cursor:'',page}});
  let frame,calls=0;
  Object.assign(v.home,{isConnected:true,contains:()=>false});
  v.window.hauauGuestSelect(second.id);
  v.videos.push({...v.video,isConnected:true,paused:false,readyState:3,removeEventListener(){},
    dataset:{avatar:second.id,source:second.feedVideoUrl},requestVideoFrameCallback(fn){frame=fn;}});
  v.window.hauauGuestWaitForVideo(second.feedVideoUrl,()=>calls++);
  v.confirm({...confirmed,selected:second.id,active:{cursor:'',page}});
  frame();
  assert.equal(calls,1);
});

test('last reader stops the viewer worker even before hashchange', () => {
  const railWorkers=[];
  const v=visit('navigate',{directFavorite:true,storage:new Map(),railWorkers});
  v.window.hauauAvatarViewer=()=>v.login;
  const stop=()=>v.window.hauauGuestWatch(binding.options.projectId,()=>{},row.id);
  const a=stop(),b=stop();
  v.confirm(confirmed);
  v.window.hauauPresentAvatarRail(row.id,v.login,JSON.stringify({signedIn:true,ready:true,
    hearts:1,count:0,visible:true,heartConfirmed:true,liked:true,favoriteConfirmed:true,favoriteSelected:true}));
  const port=railWorkers.at(-1);
  let closed=0;
  port.close=()=>closed++;
  a();
  assert.equal(closed,0);
  b();
  assert.equal(closed,1);
  assert.ok(v.sent.includes('stop'));
});

test('a late layout without a DOM mutation still waits for the selected video frame', () => {
  for (const cancel of [false,true]) {
    const v=visit('reload',{memberHome:true});
    const leave=v.window.hauauGuestWatch(binding.options.projectId,()=>{},'/home');
    v.confirm(confirmed);
    let width=0, height=0, frame, done=0;
    Object.assign(v.home,{isConnected:true,contains:()=>false});
    Object.assign(v.video,{isConnected:true,paused:false,readyState:3,removeEventListener(){},
      getBoundingClientRect:()=>({width,height}),
      requestVideoFrameCallback(fn){frame=fn;return 1;},cancelVideoFrameCallback(){}});
    v.window.hauauGuestWaitForVideo(row.feedVideoUrl,()=>done++);
    const layout=v.sizes.get(v.video);
    assert.equal(typeof layout,'function');
    if (cancel) leave();
    height=700;
    layout([{target:v.video}]);
    assert.equal(frame,undefined);
    width=390;
    layout([{target:v.video}]);
    assert.equal(done,0);
    assert.equal(v.sizes.size,0);
    if (cancel) assert.equal(frame,undefined);
    else { frame(); assert.equal(done,1); }
    assert.equal(v.observers.size,0);
  }
});

test('a rebuilt card takes over the pending frame and waits for layout at presentation', () => {
  const v=visit('reload',{memberHome:true});
  v.confirm(confirmed);
  const frames=new Set(), calls=[];
  let width=390;
  Object.assign(v.home,{isConnected:true,contains:()=>false});
  Object.assign(v.video,{isConnected:true,paused:false,removeEventListener(){},
    getBoundingClientRect:()=>({width,height:700}),
    requestVideoFrameCallback(fn){frames.add(fn);return fn;},
    cancelVideoFrameCallback(fn){frames.delete(fn);}});
  const present=()=>{ const [callback]=frames; frames.delete(callback); callback(); };
  v.window.hauauGuestWaitForVideo(row.feedVideoUrl,()=>calls.push('old'));
  v.window.hauauGuestWaitForVideo(row.feedVideoUrl,()=>calls.push('current'));
  assert.equal(frames.size,1);
  width=0;
  present();
  assert.deepEqual(calls,[]);
  assert.equal(frames.size,0);
  width=390;
  v.sizes.get(v.video)([{target:v.video}]);
  assert.equal(frames.size,1);
  present();
  assert.deepEqual(calls,['current']);
  assert.equal(v.sizes.size+v.observers.size+frames.size,0);
});

test('ending a visit cancels its pending first frame and DOM observer', () => {
  const v=visit('reload',{memberHome:true});
  const leave=v.window.hauauGuestWatch(binding.options.projectId,()=>{},'/home');
  v.confirm(confirmed);
  const frames=new Set();
  Object.assign(v.home,{isConnected:true,contains:()=>false});
  Object.assign(v.video,{isConnected:true,removeEventListener(){},
    requestVideoFrameCallback(fn){frames.add(fn);return fn;},
    cancelVideoFrameCallback(fn){frames.delete(fn);}});
  v.window.hauauGuestWaitForVideo(row.feedVideoUrl,()=>assert.fail('stale handoff'));
  assert.equal(v.observers.size,1);
  assert.equal(frames.size,1);
  leave();
  assert.equal(v.observers.size,0);
  assert.equal(frames.size,0);
});

test('a replaced decoder cannot release the new player and final pagehide cancels its frame', () => {
  const v=visit('reload',{memberHome:true});
  v.confirm(confirmed);
  const frames=new Set();
  Object.assign(v.home,{isConnected:true,contains:()=>false});
  const callbacks={isConnected:true,paused:false,removeEventListener(){},
    requestVideoFrameCallback(fn){frames.add(fn);return fn;},
    cancelVideoFrameCallback(fn){frames.delete(fn);}};
  Object.assign(v.video,callbacks);
  v.window.hauauGuestWaitForVideo(row.feedVideoUrl,()=>assert.fail('stale handoff'));
  const [old]=frames;
  const [observer]=v.observers;
  v.video.isConnected=false;
  observer.notify();
  assert.equal(frames.size,0);
  Object.assign(v.document.createElement('video'),callbacks,{src:row.feedVideoUrl});
  observer.notify();
  assert.equal(frames.size,1);
  old();
  assert.equal(frames.size,1);
  v.events.pagehide({persisted:false});
  assert.equal(frames.size,0);
  assert.equal(v.observers.size,0);
});

test('Flutter taking over and moving past the startup page retires only detached preloads', () => {
  const v=visit('reload',{memberHome:true});
  v.confirm(publicWindow('ABCDE'));
  const before=new Map(v.videos.map(video=>[video.dataset.avatar,video]));
  assert.equal(before.size,5);
  v.dismissHome();
  const query=v.document.querySelector;
  v.document.querySelector=s=>s==='flutter-view' ? {} : query(s);
  before.get('B').isConnected=true;
  v.confirm(publicWindow('FGHIJ'));
  assert.ok(before.get('B').src);
  for (const id of 'CDE') assert.equal(before.get(id).src,undefined);
  assert.equal(v.videos.filter(video=>/^[G-J]$/.test(video.dataset.avatar)).length,0);
  before.get('B').isConnected=false;
  v.confirm(publicWindow('GHIJK'));
  assert.equal(before.get('B').src,undefined);
});

test('the login form prepares five public players before sign-in with Flutter mounted', () => {
  for (const landing of [false,true]) {
    const v = visit('navigate',{guestHome:true,flutterMounted:true});
    const directory = publicWindow('ABCDE');
    if (landing) v.confirm(publicWindow('EDCBA'));
    v.window.hauauHomeLoginForm(true,false);
    v.confirm(directory);
    v.confirm(directory);
    const before = new Map(v.videos.map(video => [video.dataset.avatar,video]));
    assert.equal(before.size,5);
    assert.equal(v.videos.length,5);
    v.signIn();
    if (landing) v.events['hauau-avatar-viewer']();
    assert.equal(v.window.hauauGuestInitial('/home'),'');
    assert.equal(v.window.hauauGuestReloadPlayer('A',before.get('A').src,'/home'),null);
    v.confirm({...directory,preparingLogin:true});
    assert.equal(v.window.hauauGuestInitial('/home'),'');
    v.confirm(directory);
    assert.ok(v.window.hauauGuestInitial('/home'));
    for (const item of directory.active.page.items) {
      const player = v.window.hauauGuestReloadPlayer(item.id,item.feedVideoUrl,'/home');
      assert.equal(player,before.get(item.id),item.id);
      assert.equal(player.src,item.feedVideoUrl);
    }
    assert.equal(v.videos.length,5);
  }
});

test('a mixed login page prepares public photo originals once and skips private references', () => {
  const v=visit('navigate',{guestHome:true,flutterMounted:true});
  v.window.hauauHomeLoginForm(true,false);
  const page=publicWindow('ABCDE');
  for (const card of page.active.page.items.slice(2)) {
    card.hasFeedVideo=false;
    delete card.feedVideoUrl;
    card.imageUrls=['https://example.test/'+card.id+'.jpg'];
  }
  page.active.page.items[4].isPublic=false;
  v.confirm(page);
  v.confirm(page);
  assert.equal(v.videos.length,2);
  assert.deepEqual(v.images.map(image=>image.src).filter(Boolean),
    ['https://example.test/C.jpg','https://example.test/D.jpg']);
});

test('a fast sign-in before the form response waits for real confirmation and adopts only matching guest players', () => {
  for (const empty of [false,true]) {
    const v=visit('navigate',{guestHome:true,flutterMounted:true});
    const page=publicWindow('ABCDE');
    v.confirm(page);
    const before=v.videos.slice();
    v.window.hauauHomeLoginForm(true,false);
    if (empty) v.confirm({...page,active:null});
    v.signIn();
    v.events['hauau-avatar-viewer']();
    assert.equal(v.window.hauauGuestInitial('/home'),'');
    assert.equal(v.window.hauauGuestReloadPlayer('A',page.active.page.items[0].feedVideoUrl,'/home'),null);
    v.confirm({...page,active:null});
    const home=publicWindow('ABCDE');
    home.active.page.items[4].publicationEpoch=2;
    v.confirm(home);
    for (const video of before.slice(0,4)) {
      assert.ok(video.src);
      assert.equal(v.window.hauauGuestReloadPlayer(video.dataset.avatar,video.src,'/home'),video);
    }
    assert.equal(before[4].src,undefined);
    assert.equal(v.videos.length,6);
  }
});

test('a late form state between the viewer change and Home keeps matching candidates', () => {
  for (const late of [false,true,'empty']) {
    const v=visit('navigate',{guestHome:true,flutterMounted:true});
    const page=publicWindow('ABCDE');
    v.confirm({...page,version:page.version+1});
    const before=v.videos.slice();
    v.window.hauauHomeLoginForm(true,false);
    v.signIn();
    v.events['hauau-avatar-viewer']();
    if (late) v.confirm({...page,preparingLogin:true,...(late==='empty'?{active:null}:{})});
    assert.equal(v.window.hauauGuestInitial('/home'),'');
    v.confirm(page);
    assert.equal(v.videos.length,5);
    for (const video of before) {
      assert.equal(v.window.hauauGuestReloadPlayer(video.dataset.avatar,video.src,'/home'),video);
    }
  }
});

test('a guest opening the form from Explore keeps its Flutter neighbors through dismissal', () => {
  const v=visit('navigate',{flutterMounted:true});
  const page=publicWindow('ABCDE');
  v.confirm(page);
  const release=page.active.page.items.slice(1).map(item=>v.window.hauauPrepareUpcomingVideo(item.id,item.feedVideoUrl));
  const before=v.videos.slice();
  assert.equal(before.length,5);
  v.location.hash='#/sign-in';
  v.window.hauauHomeLoginForm(true,false);
  release.forEach(stop=>stop());
  v.confirm(page);
  for (const [fn,ms] of v.timers) if (ms===1000) fn();
  assert.equal(v.videos.length,5);
  v.window.hauauHomeLoginForm(false,false);
  v.location.hash='#/explore';
  for(const video of before) {
    assert.ok(video.src);
    assert.equal(v.window.hauauGuestReloadPlayer(video.dataset.avatar,video.src),video);
  }
});

test('disjoint Home and guest pages never transfer a wrong player or request ten before sign-in', () => {
  const v=visit('navigate',{guestHome:true,flutterMounted:true});
  v.confirm(publicWindow('ABCDE'));
  v.window.hauauHomeLoginForm(true,false);
  const home=publicWindow('FGHIJ');
  v.confirm(home);
  assert.equal(v.videos.length,5);
  v.signIn();
  v.events['hauau-avatar-viewer']();
  assert.ok(v.videos.every(player=>!player.src));
  assert.equal(v.window.hauauGuestInitial('/home'),'');
  v.confirm(home);
  assert.equal(v.videos.filter(player=>player.src).length,5);
  for (const item of home.active.page.items) {
    assert.equal(v.window.hauauGuestReloadPlayer(item.id,item.feedVideoUrl,'/home')?.src,item.feedVideoUrl);
  }
});

test('a late landing response shares the form budget and keeps the guest choice on cancellation', () => {
  for (const guestIds of ['EDCBA','FGHIJ']) {
    for (const login of [false,true]) {
      const v=visit('navigate',{guestHome:true,flutterMounted:true});
      const guest=v.ports[0];
      v.window.hauauHomeLoginForm(true,false);
      const form=publicWindow('ABCDE');
      v.confirm(form);
      const players=v.videos.slice();
      guest.onmessage({data:{type:'state',...publicWindow(guestIds)}});
      assert.equal(v.videos.length,5);
      if (login) {
        v.signIn();
        v.window.hauauGuestInitial('/home');
        v.confirm(form);
        assert.equal(v.videos.length,5);
        assert.equal(v.window.hauauGuestReloadPlayer('A',players[0].src,'/home'),players[0]);
      } else {
        v.window.hauauHomeLoginForm(false,false);
        v.location.hash='#/explore';
        assert.equal(v.window.hauauGuestSelected(),guestIds[0]);
        assert.equal(v.videos.filter(video=>video.src).length,5);
        if (guestIds==='EDCBA') assert.equal(v.videos.length,5);
      }
    }
  }
});

test('cancelling the form cannot restore a queued landing after both revisions were withdrawn', () => {
  const v=visit('navigate',{guestHome:true,flutterMounted:true});
  const guest=v.ports[0];
  v.window.hauauHomeLoginForm(true,false);
  v.confirm(publicWindow('ABCDE'));
  guest.onmessage({data:{type:'state',...publicWindow('EDCBA')}});
  const withdrawn={type:'state',version:3,revision:'new',active:null};
  v.confirm(withdrawn);
  guest.onmessage({data:withdrawn});
  v.window.hauauHomeLoginForm(false,false);
  assert.equal(v.window.hauauGuestInitial(),'');
  assert.equal(v.videos.filter(video=>video.src).length,0);
});

test('Home waits for the worker and rejects withdrawn or replaced login media', () => {
  for (const reason of ['source','private','revision','version','epoch']) {
    const v=visit('navigate',{guestHome:true,flutterMounted:true});
    v.window.hauauHomeLoginForm(true,false);
    const form=publicWindow('AB');
    v.confirm(form);
    const old=v.videos[1], url=old.src;
    v.signIn();
    assert.equal(v.window.hauauGuestInitial('/home'),'');
    const next=publicWindow('AB');
    const b=next.active.page.items[1];
    if (reason==='source') b.feedVideoUrl+='?new';
    if (reason==='private') b.isPublic=false;
    if (reason==='revision') next.revision='10:0';
    if (reason==='version') next.version++;
    if (reason==='epoch') b.publicationEpoch=1;
    v.confirm(next);
    assert.equal(old.src,undefined,reason);
    assert.notEqual(v.window.hauauGuestReloadPlayer('B',url,'/home'),old);
  }
});

test('cancelled login releases only its own window, limited to five including the selected card', () => {
  for (const landing of [false,true]) {
    const v = visit('navigate',{guestHome:true,flutterMounted:true});
    if (landing) v.confirm(publicWindow('ABCDE'));
    v.window.hauauHomeLoginForm(true,false);
    const late = v.ports.at(-1).onmessage;
    const data = publicWindow('FGHIJK');
    v.confirm(data);
    assert.equal(v.videos.length,5);
    v.window.hauauHomeLoginForm(false,false);
    late({data:{...data,type:'state'}});
    assert.equal(v.videos.filter(video=>video.src).length,landing ? 5 : 0);
    if (landing) {
      v.location.hash='#/explore';
      for (const video of v.videos) assert.equal(v.window.hauauGuestReloadPlayer(video.dataset.avatar,video.src),video);
    }
  }
});

test('prepared login clips are bound to public edition, avatar, epoch and source', () => {
  const v=visit('navigate',{guestHome:true,flutterMounted:true});
  v.window.hauauHomeLoginForm(true,false);
  const data=publicWindow('ABCDE');
  v.confirm(data);
  const before=v.videos.slice();
  const replacement=publicWindow('ABCDE');
  const [a,b,c,d]=replacement.active.page.items;
  a.feedVideoUrl+='?replacement';
  b.publicationEpoch=3;
  c.isPublic=false;
  d.feedVideoUrl='malformed';
  v.confirm(replacement);
  assert.equal(before.length,5);
  for (const player of before.slice(0,4)) assert.equal(player.src,undefined);
  assert.equal(v.videos.filter(video=>video.src).length,3);
  const old=v.videos.slice();
  v.confirm({...replacement,revision:'next',version:3});
  assert.ok(old.every(player=>!player.src));
  v.signIn();
  v.window.hauauGuestInitial('/home');
  v.confirm({...replacement,revision:'next',version:3});
  assert.equal(v.window.hauauGuestReloadPlayer(c.id,c.feedVideoUrl,'/home'),null);
  assert.equal(v.window.hauauGuestReloadPlayer(a.id,data.active.page.items[0].feedVideoUrl,'/home'),null);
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
  assert.equal(v.window.hauauGuestInitial('/home'),'');
  v.confirm({...confirmed,active:{cursor:'',page}});
  const data = JSON.parse(v.window.hauauGuestInitial('/home'));
  assert.equal(data.items[0].id,row.id);
  assert.equal(v.ports.at(-1),port);
  assert.equal(v.sent.at(-1).account,v.login);
  assert.equal(v.window.hauauGuestResume(second.id,'/home'),'');
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,'/home'),decoder);
  assert.equal(decoder.dataset.homeLoginVideo,'true');
  const neighbor = v.window.hauauGuestReloadPlayer(second.id,second.feedVideoUrl,'/home');
  assert.ok(neighbor && neighbor !== decoder);
  assert.equal(neighbor.dataset.homeLoginVideo,undefined);
  decoder.currentTime = 2.5;
  v.confirm({...confirmed,selected:second.id,active:{cursor:'',page}});
  assert.equal(decoder.dataset.homeLoginVideo,undefined);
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
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,'/home').dataset.homeLoginVideo,undefined);
});

test('a middle owner portrait waits for its own decoded clip and Home adopts that exact player', async () => {
  const members = ['first','middle','last'].map(id=>({...row,id,feedVideoUrl:'https://example.test/'+id+'.mp4'}));
  const v=visit('navigate',{memberHome:true,storage:new Map(),configureVideo(video){
    video.readyState=1;
    video.events=new Map();
    video.addEventListener=(type,fn)=>video.events.set(type,fn);
  }});
  v.window.hauauAvatarViewer=()=>v.login;
  v.location.hash='#/avatar-list';
  const releases=members.map(item=>v.window.hauauPrepareUpcomingVideo(item.id,item.feedVideoUrl));
  const middle=members[1], player=v.videos.find(item=>item.dataset.avatar===middle.id);
  let ready=false;
  const waiting=v.window.hauauWaitForUpcomingVideo(middle.id,middle.feedVideoUrl).then(video=>{ready=true;return video;});
  await Promise.resolve();
  assert.equal(ready,false);
  assert.equal(player.preload,'auto');
  player.currentTime=1.75;
  player.readyState=4;
  player.seeking=true;
  player.events.get('loadeddata')();
  await Promise.resolve();
  assert.equal(ready,false);
  player.seeking=false;
  player.events.get('seeked')();
  await Promise.resolve();
  assert.equal(ready,false);
  v.confirm({...confirmed,selected:middle.id,active:{page:{items:members}}});
  assert.equal(await waiting,player);
  v.location.hash='';
  assert.equal(v.window.hauauAcceptedOwnerListVideo(v.login,middle.id,middle.feedVideoUrl,'/home'),true);
  assert.equal(v.window.hauauAcceptedOwnerListVideo('other',middle.id,middle.feedVideoUrl,'/home'),false);
  assert.equal(v.window.hauauAcceptedOwnerListVideo(v.login,middle.id,members[0].feedVideoUrl,'/home'),false);
  assert.equal(v.window.hauauGuestReloadPlayer(middle.id,middle.feedVideoUrl,'/home'),player);
  assert.equal(player.currentTime,1.75);
  assert.equal(v.videos.filter(el=>el.dataset.avatar===middle.id).length,1);
  releases.forEach(release=>release());
});

test('the Home tab waits for publication after Favorites already changed the address',async () => {
  const v=visit('reload',{fromFavorites:true,storage:new Map()});
  v.window.hauauAvatarViewer=()=>v.login;
  assert.equal(v.ports.length,0);
  v.location.hash='#/home';
  const release=v.window.hauauPrepareUpcomingVideo(row.id,row.feedVideoUrl);
  const player=v.video;
  player.currentTime=2.25;
  let ready=false;
  const wait=v.window.hauauWaitForUpcomingVideo(row.id,row.feedVideoUrl,'/home').then(video=>{ready=true;return video;});
  assert.equal(v.sent.filter(message=>message.type==='open').length,1);
  await Promise.resolve();
  assert.equal(ready,false);
  v.confirm(confirmed);
  assert.equal(await wait,player);
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,'/home'),player);
  assert.equal(player.currentTime,2.25);
  const allowed=()=>v.window.hauauAcceptedOwnerListVideo(v.login,row.id,row.feedVideoUrl,'/home','/home');
  assert.equal(allowed(),true);
  v.location.hash='#/feed/'+row.id;
  assert.equal(v.window.hauauAcceptedOwnerListVideo(v.login,row.id,row.feedVideoUrl,row.id,'/home'),false);
  v.location.hash='#/home';
  v.confirm({...confirmed,revision:'withdrawn',version:3,active:{page:{items:[]}}});
  assert.equal(allowed(),false);
  release();
});

test('a favorite tap transfers its own confirmed video and waits for the selected decoder',async () => {
  const v=visit('navigate',{fromFavorites:true,storage:new Map(),configureVideo(video) {
    video.readyState=1;
    video.events=new Map();
    video.addEventListener=(type,fn)=>video.events.set(type,fn);
  }});
  v.window.hauauAvatarViewer=()=>v.login;
  v.window.hauauWarmFavorite(row.id);
  const header=v.window.hauauWaitForFavoritePage(row.id);
  v.confirm(confirmed);
  await header;
  const player=v.video;
  const wait=v.window.hauauWaitForUpcomingVideo(row.id,row.feedVideoUrl,row.id);
  await Promise.resolve();
  player.readyState=4;
  player.currentTime=1.5;
  player.events.get('seeked')();
  assert.equal(await wait,player);
  assert.equal(v.videos.length,1);
  v.location.hash='#/feed/'+row.id+'?from=favorites';
  v.window.hauauGuestWatch(binding.options.projectId,()=>{},row.id);
  const allowed=()=>v.window.hauauAcceptedOwnerListVideo(v.login,row.id,row.feedVideoUrl,row.id,row.id);
  assert.equal(allowed(),true);
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,row.id),player);
  assert.equal(player.currentTime,1.5);
  assert.equal(v.window.hauauAcceptedOwnerListVideo('other',row.id,row.feedVideoUrl,row.id,row.id),false);
  v.confirm({...confirmed,revision:'revoked',version:3,active:{page:{items:[]}}});
  assert.equal(allowed(),false);
});

test('Home warms an album neighbour after metadata already arrived and reuses its playing decoder', () => {
  const photo = {id:'album',isPublic:true,avatarImageUrl:'https://example.test/album.jpg'};
  const v = visit('navigate',{memberHome:true,storage:new Map(),configureVideo(video) {
    video.readyState = 1;
    video.currentTime = 0;
    video.remove = () => { video.isConnected = false;video.parentNode = null; };
  }});
  v.window.hauauAvatarViewer = () => v.login;
  const state = {...confirmed,selected:photo.id,active:{page:{items:[photo,row]}}};
  v.confirm(state);
  const initial = v.video;
  // The head starts this frame before Flutter's swipe lookahead takes over.
  assert.equal(initial.currentTime,0.001);
  v.window.hauauPrepareUpcomingVideo(row.id,row.feedVideoUrl);
  assert.equal(initial.currentTime,0.001);
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,'/home'),initial);
  initial.readyState = 4;
  initial.currentTime = 4.7;
  v.confirm({...state,selected:row.id});
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,'/home'),initial);
  assert.equal(initial.currentTime,4.7);
  assert.equal(initial.paused,false);
  initial.currentTime = 7.3;
  v.confirm(state);
  assert.equal(initial.paused,true);
  v.confirm({...state,selected:row.id});
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,'/home'),initial);
  assert.equal(initial.currentTime,7.3);
  assert.equal(initial.paused,false);
  assert.equal(v.videos.length,1);
});

test('a Home reload warms both public swipe directions and hands Flutter the same paused decoders', () => {
  const middle = {id:'middle',isPublic:true,avatarImageUrl:'https://example.test/middle.jpg'};
  const other = {...row,id:'other',feedVideoUrl:'https://example.test/other.mp4'};
  const v = visit('reload',{memberHome:true,storage:new Map(),configureVideo(video) {
    video.readyState = 1;
    video.remove = () => { video.isConnected = false;video.parentNode = null; };
  }});
  v.window.hauauAvatarViewer = () => v.login;
  const state = {...confirmed,selected:middle.id,active:{page:{items:[row,middle,other]}}};
  v.confirm(state);
  assert.equal(v.videos.length,2);
  for (const neighbor of [row,other]) {
    const video = v.videos.find(item => item.dataset.avatar === neighbor.id);
    assert.ok(video);
    assert.equal(video.paused,true);
    assert.equal(video.currentTime,0.001);
    v.window.hauauPrepareUpcomingVideo(neighbor.id,neighbor.feedVideoUrl);
    assert.equal(v.window.hauauGuestReloadPlayer(neighbor.id,neighbor.feedVideoUrl,'/home'),video);
    assert.equal(v.window.hauauReadyHomeClip(neighbor.id,0),null);
    video.readyState = 4;
    assert.equal(v.window.hauauReadyHomeClip(neighbor.id,0),neighbor.feedVideoUrl);
    assert.equal(v.window.hauauReadyHomeClip(neighbor.id,1),null);
    video.seeking = true;
    assert.equal(v.window.hauauReadyHomeClip(neighbor.id,0),null);
    video.seeking = false;
  }
  v.confirm({...state,selected:row.id});
  const first = v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,'/home');
  assert.equal(first,v.videos.find(item => item.dataset.avatar === row.id));
  assert.equal(v.videos.length,2);
  v.confirm({...state,version:3,revision:'10:0',active:{page:{items:[middle]}}});
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,'/home'),null);
  assert.equal(v.window.hauauReadyHomeClip(row.id,0),null);
});

test('immediately reloading Home carries a confirmed preceding heart even before that neighbor was opened', () => {
  const options = {memberHome:true,storage:new Map(),railWorkers:[]};
  const neighbor = {...row,id:'earlier',publicationEpoch:7};
  const privateCard = {id:'private',isPublic:false};
  const first = visit('navigate',options);
  first.window.hauauAvatarViewer = () => first.login;
  const directory = {...confirmed,active:{page:{items:[neighbor,row,privateCard]}}};
  first.confirm(directory);
  const read = [];
  first.window.hauauBindHomeReloadPage(() => row.id,(id,epoch,login) => {
    read.push(id);
    return id === neighbor.id && epoch === 7 && login === first.login
      ? JSON.stringify({hearts:1,count:3,liked:true}) : '';
  });
  first.events.pagehide({persisted:false});
  assert.deepEqual(read,[row.id,neighbor.id]);
  const next = visit('reload',options);
  next.window.hauauAvatarViewer = () => next.login;
  next.confirm(directory);
  const painted = JSON.parse(next.window.hauauPresentAvatarRail(neighbor.id,next.login,
    JSON.stringify({signedIn:true,ready:false})));
  assert.equal(painted.liked,true);
  assert.equal(painted.swipeCounts.hearts,1);
  assert.equal(painted.swipeCounts.comments,3);
  const updated = JSON.parse(next.window.hauauPresentAvatarRail(neighbor.id,next.login,
    JSON.stringify({signedIn:true,ready:true,count:0,hearts:1})));
  assert.equal(updated.count,0);
  assert.equal(updated.swipeCounts?.comments,undefined);
});

test('the first public swipe after reloading a private owner-only Home card already paints its confirmed heart', () => {
  const options = {memberHome:true,storage:new Map(),railWorkers:[]};
  const target = {...row,id:'public-neighbor',publicationEpoch:7};
  const unrelated = {...row,id:'other'};
  // The actual owner's private card is inserted by Flutter and has no row
  // in the public directory. The last selected directory ID is unrelated.
  const directory = {...confirmed,selected:unrelated.id,active:{page:{items:[unrelated,target]}}};
  const first = visit('navigate',options);
  first.window.hauauAvatarViewer = () => first.login;
  first.confirm(directory);
  first.window.hauauMarkVisibleHomePage('hauau.home.private.'+first.login,'');
  first.window.hauauBindHomeReloadPage(() => '',(id,epoch,login) =>
    id === target.id && epoch === 7 && login === first.login
      ? JSON.stringify({liked:true,hearts:1,count:0}) : '');
  first.events.pagehide({persisted:false});
  const next = visit('reload',options);
  next.window.hauauAvatarViewer = () => next.login;
  next.confirm(directory);
  const firstPaint = (id,epoch,login=next.login) => JSON.parse(next.window.hauauPresentAvatarRail(id,login,
    JSON.stringify({signedIn:true,ready:false,publicationEpoch:epoch,liked:false,heartConfirmed:false})));
  assert.equal(firstPaint(unrelated.id,0).heartKnown ?? false,false);
  const incoming = firstPaint(target.id,7);
  assert.equal(incoming.heartKnown,true);
  assert.equal(incoming.liked,true);
  assert.equal(incoming.swipeCounts.hearts,1);
  assert.equal(incoming.swipeCounts.comments,0);
  assert.notEqual(firstPaint(target.id,7,'other-login').liked,true);
  next.confirm({...directory,active:{page:{items:[unrelated,{...target,publicationEpoch:8}]}}});
  assert.notEqual(firstPaint(target.id,8).liked,true);
});

test('a quick reverse swipe sends the final selection even before the first reply', () => {
  for (const memberHome of [false,true]) {
    const v=visit('navigate',{memberHome,storage:new Map()});
    const scope=memberHome ? '/home' : undefined;
    v.confirm(publicWindow('AB'));
    v.dismissHome();
    for (const id of 'ABBAA') v.window.hauauGuestSelect(id,scope);
    assert.deepEqual(v.sent.filter(data=>data.type==='select').map(data=>data.id),['B','A']);
  }
});

test('a late selection cannot pause or checkpoint the player already chosen again', () => {
  const v=visit('navigate',{storage:new Map()});
  const directory=publicWindow('AB');
  v.confirm(directory);
  v.dismissHome();
  const first=v.video;
  first.isConnected=true;
  first.currentTime=3.38;
  first.play();
  v.window.hauauGuestSelect('B');
  v.window.hauauGuestSelect('A');
  v.confirm({...directory,selected:'B'});
  assert.equal(first.paused,false);
  assert.equal(v.window.hauauGuestSelected(),'A');
  v.confirm({...directory,revision:'10:0',version:3,selected:'B'});
  assert.equal(first.src,undefined);
  assert.equal(v.window.hauauGuestSelected(),'B');
});

test('a late selection across pages or after an old portrait cannot overwrite a guest reload', () => {
  for (const otherPage of [false,true]) {
    const v=visit('navigate',{storage:new Map()});
    const directory=publicWindow('AB');
    v.confirm(directory);
    v.dismissHome();
    const first=v.video;
    first.isConnected=true;
    first.currentTime=3.38;
    first.play();
    v.window.hauauGuestSelect('B');
    v.window.hauauGuestSelect('A');
    if (!otherPage) v.confirm({...directory,photo:'https://example.test/a.jpg'});
    v.confirm(otherPage ? publicWindow('B') : {...directory,selected:'B'});
    assert.equal(first.paused,false);
    v.events.pagehide({persisted:false});
    const saved=JSON.parse(v.saved.get(guestPlaybackKey));
    assert.equal(saved.selected,'A');
    assert.equal(saved.media.seconds,3.38);
    const reload=visit('reload',{storage:v.saved});
    assert.equal(reload.sent.find(data=>data.type==='open').saved.selected,'A');
    reload.confirm(directory);
    reload.video.onloadedmetadata();
    assert.equal(reload.video.dataset.avatar,'A');
    assert.equal(reload.video.currentTime,3.38);
  }
});

test('a skipped worker reply does not cost the next swipe its already mounted player', () => {
  const v=visit('navigate',{storage:new Map()});
  const directory=publicWindow('ABC');
  v.confirm(directory);
  v.dismissHome();
  for (const card of directory.active.page.items.slice(1)) {
    const release=v.window.hauauPrepareUpcomingVideo(card.id,card.feedVideoUrl,true);
    const video=v.window.hauauGuestReloadPlayer(card.id,card.feedVideoUrl);
    video.isConnected=true;
    video.currentTime=1.5;
    v.window.hauauGuestSelect(card.id);
    release();
    if (card.id==='B') {
      v.window.hauauGuestSelect('A');
      v.confirm(directory);
    }
    for (const [run,delay] of v.timers) if (delay===1000) run();
    assert.equal(v.window.hauauGuestReloadPlayer(card.id,card.feedVideoUrl),video);
  }
  v.confirm({...directory,selected:'C'});
  assert.equal(v.videos.length,3);
  assert.equal(v.window.hauauGuestReloadPlayer('C',directory.active.page.items[2].feedVideoUrl).currentTime,1.5);
  const previous=v.window.hauauGuestReloadPlayer('B',directory.active.page.items[1].feedVideoUrl);
  assert.ok(previous.src);
  v.signIn();
  v.events['hauau-avatar-viewer']();
  assert.equal(previous.src,undefined);
  assert.equal(v.window.hauauGuestReloadPlayer('B',directory.active.page.items[1].feedVideoUrl),null);
});

test('a replaced source for the same card cannot enter the return cache', () => {
  const v=visit('navigate',{storage:new Map()});
  v.confirm(confirmed);
  v.dismissHome();
  const previous=v.video;
  const changed={...row,feedVideoUrl:'https://example.test/changed.mp4'};
  v.confirm({...confirmed,active:{page:{items:[changed]}}});
  assert.equal(previous.src,undefined);
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl),null);
  const replacement=v.window.hauauGuestReloadPlayer(row.id,changed.feedVideoUrl);
  assert.notEqual(replacement,previous);
  assert.equal(replacement.src,changed.feedVideoUrl);
});

for (const vendor of ['Apple Computer, Inc.', 'Google Inc.', '']) test('five recent clips stay reusable before a reverse swipe, vendor ' + vendor, () => {
  const v=visit('navigate',{vendor,storage:new Map()});
  const directory=publicWindow('ABCDEF');
  v.confirm(directory);
  v.dismissHome();
  const original=v.video;
  original.currentTime=3.38;
  for (const selected of 'BCDEFEDCBA') {
    if (selected==='A') assert.equal(v.window.hauauGuestReloadPlayer('A',directory.active.page.items[0].feedVideoUrl),original);
    v.window.hauauGuestSelect(selected);
    v.confirm({...directory,selected});
  }
  assert.equal(v.videos.length,6);
  assert.equal(v.window.hauauGuestReloadPlayer('A',directory.active.page.items[0].feedVideoUrl),original);
  assert.equal(original.currentTime,3.38);
});

test('a swipe back keeps the retained Flutter video in its slot until the worker replies', () => {
  const second = {...row,id:'second',feedVideoUrl:'https://example.test/second.mp4'};
  const v = visit('navigate',{storage:new Map()});
  const active = {page:{items:[row,second]}};
  v.confirm({...confirmed,active});
  v.dismissHome();
  const slot = {};
  const first = v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl);
  Object.assign(first,{isConnected:true, parentNode:slot, currentTime:3.38,
    closest:selector=>selector==='flutter-view' ? slot : null,
    remove(){this.isConnected=false;this.parentNode=null;}});
  first.play();
  v.window.hauauGuestSelect(second.id);
  v.confirm({...confirmed,selected:second.id,active});
  assert.equal(first.paused,true);
  v.window.hauauGuestSelect(row.id);
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl),first);
  assert.equal(first.parentNode,slot);
  assert.equal(first.currentTime,3.38);
  v.confirm({...confirmed,active});
  assert.equal(first.parentNode,slot);
  assert.equal(v.videos.length,2);
  v.confirm({...confirmed,version:3,revision:'10:0',active});
  assert.equal(first.parentNode,null);
  assert.equal(first.src,undefined);
});

test('Firefox and Mac Safari checkpoint the visible public card before Select or Media', () => {
  for (const browser of [{userAgent:'Firefox/145.0'},{vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'}])
  for (const phase of ['crossed','settled','reversed','new version','sign in']) {
    const v = visit('navigate',{storage:new Map(),...browser});
    const directory = publicWindow('AB');
    const [a,b] = directory.active.page.items;
    v.confirm(directory);
    v.dismissHome();
    v.window.hauauGuestMedia(a.id,null,a.feedVideoUrl,false);
    v.window.hauauPrepareUpcomingVideo(b.id,b.feedVideoUrl,true);
    const decoder = v.window.hauauGuestReloadPlayer(b.id,b.feedVideoUrl);
    Object.assign(decoder,{isConnected:true,currentTime:0.04});
    decoder.play();
    v.window.hauauMarkVisibleGuestPage(b.id);
    if (phase==='settled' || phase==='reversed') v.window.hauauGuestSelect(b.id);
    if (phase==='reversed') v.window.hauauMarkVisibleGuestPage(a.id);
    if (phase==='crossed') {
      v.events.beforeunload({});
      Object.assign(decoder,{readyState:0,currentTime:0});
    }
    if (phase==='new version') v.confirm({...directory,version:17,revision:'68:0'});
    if (phase==='sign in') v.signIn();
    v.events.pagehide({persisted:false});
    const saved = JSON.parse(v.saved.get(guestPlaybackKey));
    if (phase==='crossed' || phase==='settled') {
      assert.equal(saved.selected,b.id,phase);
      assert.equal(saved.media.video,b.feedVideoUrl,phase);
      assert.equal(saved.media.seconds,0.04,phase);
      assert.equal(saved.media.visibleEpoch,b.publicationEpoch ?? 0);
    } else assert.equal(saved.selected,a.id,phase);
    if (phase==='reversed') assert.equal(saved.media.visibleEpoch,a.publicationEpoch ?? 0);
  }
  for (const vendor of ['Google Inc.','Apple Computer, Inc.']) {
    assert.equal(visit('navigate',{vendor}).window.hauauMarkVisibleGuestPage,undefined);
  }
});

test('Mac Safari uses only the live guest video during reload, abort, handoff and early retry', async () => {
  for (const stage of ['start','flutter','mobile','photo','offline','account','back','leave']) {
    let navigate, presented, retry, now=1000;
    const storage=new Map(),layers=[];
    const v=visit('reload',{vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605',
      storage,clock:class extends Date {static now(){return now;}},maxTouchPoints:stage==='mobile'?5:0,
      navigationEvents:{addEventListener:(type,fn)=>{if(type==='navigate')navigate=fn;}}});
    v.confirm(confirmed);
    v.location.href='https://example.test/#/explore';
    const video=v.video, panel=v.panel;
    const create=v.document.createElement;
    v.document.createElement=tag=>tag==='canvas' ? {style:{},dataset:{},remove(){this.removed=true;},
      getContext:()=>({drawImage(){}})} : create(tag);
    panel.firstElementChild=video;
    Object.assign(video,{parentElement:panel,paused:false,currentTime:4.2,closest:()=>panel,removeEventListener(){},
      requestVideoFrameCallback(fn){presented=fn;return 101;},cancelVideoFrameCallback(){presented=null;},
      after(frame){layers.push(frame);frame.parentElement=video.parentElement;}});
    v.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false);
    video.onplaying();
    await new Promise(resolve=>setImmediate(resolve));
    const reload=()=>{
      const controller=new AbortController();
      navigate?.({navigationType:'reload',signal:controller.signal,destination:{url:v.location.href}});
      return controller;
    };
    const first=reload();
    if(stage==='flutter') {
      Object.assign(v.home,{isConnected:true,contains:()=>false});
      const slot={firstElementChild:video,style:{},closest:s=>s==='flt-platform-view'?{}:null};
      Object.assign(video,{parentElement:slot,closest:()=>null,
        addEventListener(type,fn){if(type==='timeupdate')retry=fn;},
        removeEventListener(type){if(type==='timeupdate')retry=null;}});
      let done=false;
      v.window.hauauGuestWaitForVideo(row.feedVideoUrl,()=>done=true);
      now+=300;
      retry();
      assert.equal(done,false);
      presented();
      assert.ok(done);
      assert.equal(retry,null);
    }
    first.abort();
    reload();
    assert.equal(layers.length,0,stage);
    assert.equal(video.poster,undefined);
    assert.equal(video.paused,false);
    assert.equal(video.currentTime,4.2);
    if(stage==='photo')v.window.hauauGuestMedia(row.id,'photo',row.feedVideoUrl,true);
    if(stage==='offline')v.events.offline();
    if(stage==='account'){v.signIn();v.events['hauau-avatar-viewer']();}
    if(stage==='back')v.events.pagehide({persisted:true});
    if(stage==='leave'){
      v.events.beforeunload({});
      v.events.pagehide({persisted:false});
      const saved=JSON.parse(storage.get(guestPlaybackKey));
      assert.equal(saved.media.seconds,4.2);
      assert.equal(saved.media.frame,undefined);
      assert.ok(video.src);
      v.document.hidden=true;
      v.events.visibilitychange();
      assert.equal(video.src,undefined);
    }
    assert.equal(layers.length,0,stage);
  }
});

test('Safari keeps a single native guest video through navigation and releases it on exit', () => {
  for (const change of ['reload','abort','push','mobile','source','offline','photo','switch','persisted','paused','seeking','reparent','beforeunload']) {
    let navigate;
    const storage=new Map(), copies=[];
    const v=visit('reload',{vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605',
      storage,maxTouchPoints:change==='mobile'?5:0,
      navigationEvents:{addEventListener:(type,fn)=>{if(type==='navigate')navigate=fn;}}});
    v.confirm(confirmed);
    v.dismissHome();
    v.location.href='https://example.test/#/explore';
    const video=v.video,create=v.document.createElement;
    Object.assign(video,{videoWidth:1080,videoHeight:1920,parentElement:{firstElementChild:video},
      paused:false,currentTime:1.5,closest:()=>null,
      requestVideoFrameCallback(){return 102;},cancelVideoFrameCallback(){},
      after(frame){copies.push(frame);}});
    v.document.createElement=tag=>{if(tag==='canvas')copies.push(tag);return create(tag);};
    v.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false);
    video.onplaying();
    const signal=new AbortController();
    navigate?.({navigationType:change==='push'?'push':'reload',signal:signal.signal,destination:{url:v.location.href}});
    if(change==='abort')signal.abort();
    if(change==='paused'||change==='seeking')video[change]=true;
    if(change==='reparent'||change==='beforeunload')video.parentElement={firstElementChild:video};
    if(change==='source')v.window.hauauGuestMedia(row.id,null,'new.mp4',false);
    if(change==='photo')v.window.hauauGuestMedia(row.id,'photo',row.feedVideoUrl,true);
    if(change==='switch')v.window.hauauGuestSelect('q');
    if(change==='offline')v.events.offline();
    if(change==='persisted')v.events.pagehide({persisted:true});
    if(change==='beforeunload')v.events.beforeunload({});
    if(change==='reload'){
      video.currentTime=1.7;
      v.events.beforeunload({});
      v.events.pagehide({persisted:false});
      v.document.hidden=true;
      v.events.visibilitychange();
      assert.equal(video.src,undefined);
      const media=JSON.parse(storage.get(guestPlaybackKey)).media;
      assert.equal(media.frame,undefined);
      assert.equal(media.seconds,1.7);
    }
    assert.deepEqual(copies,[],change);
    assert.equal(video.poster,undefined);
  }
});

test('Safari only prepares the actual outgoing Explore reload once', () => {
  for (const change of ['reload','push','aborted','stale','wrong worker','photo','account']) {
    const controller = {};
    let notify, navigate, replies=0;
    const v=visit('reload',{vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605',
      serviceWorker:{controller,addEventListener:(type,fn)=>{if(type==='message')notify=fn;}},
      navigationEvents:{addEventListener:(type,fn)=>{if(type==='navigate')navigate=fn;}}});
    v.confirm(confirmed);
    v.location.href='https://example.test/#/explore';
    v.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,change==='photo');
    const signal=new AbortController();
    navigate({navigationType:change==='push'?'push':'reload',signal:signal.signal,destination:{url:v.location.href}});
    if(change==='aborted')signal.abort();
    if(change==='account')v.signIn();
    const probe = ()=>notify({source:change==='wrong worker'?{}:controller,
      data:{type:'guest-reload',requireReload:true,restore:change!=='stale'},
      ports:[{postMessage(){replies++;},close(){}}]});
    probe();
    probe();
    assert.equal(v.sent.filter(m=>m.type==='guestReload').length,change==='reload'?1:0,change);
    assert.equal(replies,change==='reload'?1:change==='wrong worker'?0:2,change);
  }
});

test('a registered Mac Chromium guest uses the existing reload check without priming a second decoder', () => {
  for (const [platform,mobile,support,expected] of [
    ['macOS',false,true,true],['macOS',true,true,false],['macOS',false,false,false],['Android',false,true,false]
  ]) {
    let notify;
    const controller={};
    const v=visit('reload',{vendor:'Google Inc.',userAgentData:{platform,mobile,brands:[{brand:'Chromium'}]},
      requestApi:support?{prototype:{isReloadNavigation:false}}:undefined,
      serviceWorker:{controller,addEventListener:(type,fn)=>{if(type==='message')notify=fn;}}});
    assert.equal(!!notify,expected);
    assert.equal(new URL(v.ports[0].workerUrl).searchParams.get('protocol'),expected?'guest-public-v22':'guest-public-v21');
    if (!expected) continue;
    v.confirm(confirmed);
    v.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false);
    notify({source:controller,data:{type:'guest-reload',requireReload:false,restore:true},
      ports:[{postMessage(){},close(){}}]});
    assert.equal(v.sent.filter(m=>m.type==='guestReload').length,1);
  }
});

test('returning from My Avatars restores the visible Home photo watch without reselecting',()=>{
  for (const change of ['prepared','updated','unchanged','retained','private','login','other']) {
    let notify, current;
    const controller={}, watches=[];
    const v=visit('reload',{memberHome:true,storage:new Map(),vendor:'Google Inc.',
      userAgentData:{platform:'macOS',mobile:false,brands:[{brand:'Chromium'}]},
      requestApi:{prototype:{isReloadNavigation:false}},
      serviceWorker:{controller,addEventListener:(type,fn)=>{if(type==='message')notify=fn;}}});
    v.window.hauauAvatarViewer=()=>v.login;
    v.window.hauauHeroMedia={watch:(owner,url,cb,r,rc,w,c,n,ctx)=>{
      current=ctx;
      if(ctx)watches.push(owner);
    },reveal(){}};
    const card={id:'p',isPublic:true,avatarImageUrl:'https://example.test/a.jpg'};
    const data={...confirmed,active:{page:{items:[card]}}};
    if(change!=='prepared')v.confirm(data);
    if(change==='retained')v.window.hauauMarkVisibleHomePage('hauau.home.private.'+v.login,'p');
    v.location.hash='#/avatar-list';
    v.events.hashchange?.();
    if(change!=='unchanged')v.confirm(data);
    if(change!=='unchanged')assert.ok(!current);
    if(change==='private')v.window.privateHomeAvatar=()=>'protected';
    if(change==='login')v.window.hauauAvatarViewer=()=>'other';
    v.location.hash='#/home';
    v.events.hashchange?.();
    const before=v.sent.length;
    v.window.hauauGuestSelect('p','/home');
    if(change!=='retained')for(let i=0;i<2;i++)v.window.hauauMarkVisibleHomePage('hauau.home.private.'+v.login,change==='other'?'q':'p');
    assert.ok(!v.sent.slice(before).some(m=>m.type==='select'),change);
    const expected=['prepared','updated','unchanged','retained'].includes(change);
    assert.equal(!!current,expected,change);
    assert.equal(watches.length,['updated','retained'].includes(change)?2:1,change);
    notify({source:controller,data:{type:'home-reload',restore:true,requireReload:false},
      ports:[{postMessage(){},close(){}}]});
    assert.equal(v.sent.filter(m=>m.type==='guestReload'&&m.photoOnly).length,Number(expected),change);
  }
});

test('visible public Home video can finish the same reload across late auth or a worker restart',()=>{
  for (const change of ['live','late','restore','both','other','logout','route','selection','version',
    'controller','hidden','private','closed','error','detached','changed-source','exit']) {
    let notify,context,closed;
    const controller={}, replies=[];
    const serviceWorker={controller,addEventListener:(type,fn)=>{if(type==='message')notify=fn;}};
    const v=visit('reload',{memberHome:true,storage:new Map(),vendor:'Google Inc.',
      userAgentData:{platform:'macOS',mobile:false,brands:[{brand:'Chromium'},{brand:'Google Chrome'}]},
      requestApi:{prototype:{isReloadNavigation:false}},serviceWorker});
    v.window.hauauHeroMedia={watch(...args){context=args[8];},reveal(){}};
    const ready=change==='live'||change==='restore';
    if(ready)v.window.hauauAvatarViewer=()=>v.login;
    v.confirm(confirmed);
    assert.ok(context && v.video.isConnected);
    const restore=change==='restore'||change==='both';
    const checks=()=>v.sent.filter(m=>m.type==='guestReload');
    notify({source:controller,data:{type:'home-reload',restore,context:restore?undefined:context,requireReload:false},
      ports:[{postMessage:value=>replies.push(value),close(){},start(){},addEventListener(_,fn){closed=fn;}}]});
    assert.equal(checks().length,Number(ready),change);
    assert.deepEqual(replies,[],change);
    if(change==='other')v.window.hauauAvatarViewer=()=>'other';
    else v.window.hauauAvatarViewer=()=>change==='logout'?null:v.login;
    if(change==='route')v.location.hash='#/avatar-list';
    if(change==='selection')v.window.hauauMarkVisibleHomePage('hauau.home.private.'+v.login,'another');
    if(change==='controller')serviceWorker.controller={};
    if(change==='private')v.window.privateHomeAvatar=()=>'protected';
    if(change==='version')v.confirm({...confirmed,version:3,revision:'10:0'});
    if(change==='hidden')v.document.hidden=true;
    if(change==='closed')closed();
    if(change==='error')v.video.error={};
    if(change==='detached')v.video.isConnected=false;
    if(change==='changed-source')v.video.dataset.source='different';
    if(change==='exit')v.events.pagehide({persisted:false});
    v.events['hauau-avatar-viewer']?.({});
    v.events['hauau-avatar-viewer']?.({});
    const accepted=ready||change==='late'||change==='both';
    assert.equal(checks().length,Number(accepted),change);
    if(accepted)assert.equal(checks()[0].photoOnly,false);
    assert.deepEqual(replies,accepted||change==='closed'?[]:[null],change);
  }
});

test('a second embedded photo reload can finish a pending viewer check only for its original visit',()=>{
  for(const change of ['confirmed','other','logout','route','controller','private','revision','hidden','exit']){
    const controller={}, replies=[];
    let notify;
    const serviceWorker={controller,addEventListener:(type,fn)=>{if(type==='message')notify=fn;}};
    const v=visit('reload',{memberHome:true,storage:new Map(),vendor:'Google Inc.',
      userAgentData:{platform:'macOS',mobile:false,brands:[{brand:'Chromium'}]},
      requestApi:{prototype:{isReloadNavigation:false}},serviceWorker});
    const card={id:row.id,isPublic:true,avatarImageUrl:'https://example.test/a.jpg'};
    const data={...confirmed,active:{page:{items:[card]}}};
    v.confirm(data);
    const checks=()=>v.sent.filter(m=>m.type==='guestReload'&&m.photoOnly);
    notify({source:controller,data:{type:'home-reload',restore:true,requireReload:false},
      ports:[{postMessage:value=>replies.push(value),close(){}}]});
    assert.equal(checks().length,0);
    assert.deepEqual(replies,[],change);
    if(change==='route')v.location.hash='#/avatar-list';
    if(change==='private')v.window.privateHomeAvatar=()=>'protected';
    if(change==='controller')serviceWorker.controller={};
    if(change==='revision')v.confirm({...data,version:3,revision:'10:0'});
    if(change==='hidden')v.document.hidden=true;
    if(change==='exit')v.events.pagehide({persisted:false});
    v.window.hauauAvatarViewer=()=>change==='logout'?null:change==='other'?'other':v.login;
    v.events['hauau-avatar-viewer']?.({});
    v.events['hauau-avatar-viewer']?.({});
    assert.equal(checks().length,change==='confirmed'?1:0,change);
    assert.deepEqual(replies,change==='confirmed'?[]:[null],change);
  }
});

test('a restored Home reload requires the same active public photo, login and controller',()=>{
  for(const change of ['none','private','login','controller','route','video']){
    let notify;
    const controller={};
    const v=visit('reload',{memberHome:true,storage:new Map(),vendor:'Google Inc.',
      userAgentData:{platform:'macOS',mobile:false,brands:[{brand:'Chromium'}]},
      requestApi:{prototype:{isReloadNavigation:false}},
      serviceWorker:{controller,addEventListener:(type,fn)=>{if(type==='message')notify=fn;}}});
    v.window.hauauAvatarViewer=()=>v.login;
    const card=change==='video'?row:{id:row.id,isPublic:true,avatarImageUrl:'https://example.test/a.jpg'};
    v.confirm({...confirmed,active:{page:{items:[card]}}});
    if(change==='login')v.window.hauauAvatarViewer=()=>'other';
    if(change==='private')v.window.privateHomeAvatar=()=>'protected';
    if(change==='route')v.location.hash='#/avatar-list';
    notify({source:change==='controller'?{}:controller,data:{type:'home-reload',restore:true,requireReload:false},
      ports:[{postMessage(){},close(){}}]});
    assert.equal(v.sent.filter(m=>m.type==='guestReload'&&m.photoOnly).length,change==='none'?1:0,change);
  }
});

test('only desktop Safari passes a reload ticket to the head reader', () => {
  const apple = {vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'};
  const blink = (brand,mobile=false) => ({vendor:'Google Inc.',userAgentData:{mobile,brands:[{brand}]}});
  for (const [browser,protocol,consume] of [
    [apple,26,true],[blink('Google Chrome'),21,false],[blink('Opera'),21,false],
    [{...apple,maxTouchPoints:5},21,false],[{...apple,userAgent:'iPhone Mobile Safari/605'},21,false],
    [blink('Google Chrome',true),21,false],[{userAgent:'Firefox/145'},23,false],
    [{userAgent:'Android Mobile Firefox/145'},21,false]
  ]) {
    const saved={...confirmed,account:null,pivot:'a',until:Date.now()+60000,media:{...checkpoint,account:null}};
    const storage=new Map([[guestPlaybackKey,JSON.stringify(saved)],[key+'.tab.public','fixture'],[key+'.reload','one']]);
    const v=visit('reload',{...browser,head:true,storage});
    const openings=v.sent.filter(m=>m.type==='open');
    assert.equal(openings.length,1);
    assert.equal(new URL(v.ports[0].workerUrl).searchParams.get('protocol'),'guest-public-v'+protocol);
    assert.equal(openings[0].ticket,consume?'one':undefined);
    assert.equal(storage.has(key+'.reload'),!consume);
    assert.equal(typeof v.window.hauauMarkVisibleGuestPage,[23,26].includes(protocol)?'function':'undefined');
  }
});

test('Firefox samples the departing decoder after its last timeupdate and respects a loop', () => {
  for (const loop of [true,false]) {
    const v=visit('reload',{userAgent:'Firefox/145.0',storage:new Map()});
    v.confirm(confirmed);
    v.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false);
    v.video.currentTime=8.5;
    v.video.ontimeupdate();
    v.video.currentTime=8.73;
    v.events.beforeunload({});
    v.video.readyState=loop?4:0;
    v.video.currentTime=0;
    v.events.pagehide({persisted:false});
    assert.equal(JSON.parse(v.saved.get(guestPlaybackKey)).media.seconds,loop?0:8.73);
  }
});

test('a guest reload immediately after a settled swipe saves the confirmed page before the worker reply', () => {
  const second = {...row,id:'second',feedVideoUrl:'https://example.test/second.mp4'};
  const v = visit('navigate',{storage:new Map()});
  v.confirm({...confirmed,active:{page:{items:[row,second]}}});
  v.dismissHome();
  v.window.hauauPrepareUpcomingVideo(second.id,second.feedVideoUrl,true);
  const decoder = v.window.hauauGuestReloadPlayer(second.id,second.feedVideoUrl);
  decoder.isConnected = true;
  decoder.play();
  decoder.currentTime = 1.5;
  v.window.hauauGuestSelect(second.id);
  v.window.hauauGuestMedia(second.id,null,second.feedVideoUrl,false);
  v.events.pagehide({persisted:false});
  const saved = JSON.parse(v.saved.get(guestPlaybackKey));
  assert.equal(saved.selected,second.id);
  assert.equal(saved.media.seconds,1.5);
});

test('desktop guest hands off the first wheel only once and only on the same live card', () => {
  for (const phase of ['live','tap','route','offline','epoch','other','handoff','outside','control','reverse']) {
    const v=visit('reload',{vendor:'Google Inc.',userAgentData:{
      platform:'macOS',mobile:false,brands:[{brand:'Google Chrome'}]},
      requestApi:{prototype:{isReloadNavigation:false}}});
    const page=publicWindow('AB');
    v.confirm(page);
    const current=page.active.page.items[0];
    const player=v.window.hauauGuestReloadPlayer(current.id,current.feedVideoUrl);
    player.play();
    player.closest=selector=>selector==='#home-start'?v.home:v.panel;
    player.getBoundingClientRect=()=>({left:34,right:464,top:0,bottom:854,height:854});
    if (phase==='handoff') v.home.dataset.handoff='';
    let captured=0;
    const packet=deltaY=>v.events.wheel({target:{closest:()=>phase==='control'},
      clientX:phase==='outside'?10:220,clientY:440,deltaX:0,deltaY,
      preventDefault(){captured++;},stopPropagation(){}});
    packet(60);
    packet(phase==='reverse'?-60:40);
    assert.equal(captured,['handoff','outside','control'].includes(phase)?0:2,phase);
    if(phase==='tap')v.events.pointerdown();
    if(phase==='route')v.location.hash='#/other';
    if(phase==='offline')v.events.offline();
    const take=()=>v.window.hauauTakeGuestWheel(phase==='other'?'B':current.id,
      phase==='epoch'?999:current.publicationEpoch ?? 0);
    assert.equal(take(),phase==='live'?100:0,phase);
    assert.equal(take(),0);
    assert.equal(v.events.wheel,undefined);
  }
});

test('Mac Safari wheel waits for motion on the requested decoder and cancels abandoned playback', async () => {
  for (const action of ['select','reverse','hidden','expired','revision','denied','abort','loop','cancel','epoch',
      'paused','metadata','quick-return','download','late-ready','no-callback','first-frame']) {
    const v=visit('reload',{vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605',
      storage:new Map()});
    const page=publicWindow('ABC'),[a,b,c]=page.active.page.items;
    v.confirm(page);
    v.dismissHome();
    const first=v.video;
    first.currentTime=3.25;
    const ready=row=>v.window.hauauGuestWheelReady(row.id,row.publicationEpoch ?? 0,row.feedVideoUrl);
    const prepare=row=>{
      v.window.hauauPrepareUpcomingVideo(row.id,row.feedVideoUrl,true);
      return v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl);
    };
    const next=prepare(b), other=prepare(c);
    let callback,plays=0;
    Object.assign(next,{readyState:4,preload:'auto',currentTime:action==='loop'?2.09:0,duration:2.1,loop:true,
      requestVideoFrameCallback(fn){callback=(...args)=>{callback=null;fn(...args);};return 7;},
      cancelVideoFrameCallback(handle){assert.equal(handle,7);callback=null;},
      play(){
        assert.ok(this.muted);
        plays++;
        if(action==='denied')return Promise.reject({name:'NotAllowedError'});
        if(action==='abort'&&plays===1)return Promise.reject({name:'AbortError'});
        this.paused=false;
        return Promise.resolve();
      }});
    if(action==='metadata') Object.assign(next,{readyState:1,preload:'metadata',videoWidth:0});
    if(action==='download'||action==='first-frame') Object.assign(next,{readyState:1,networkState:2,videoWidth:0});
    if(action==='no-callback') Object.assign(next,{readyState:1,requestVideoFrameCallback:undefined});
    assert.equal(ready(b),false,action);
    if(action==='first-frame'){
      const expiry=[...v.timers].find(([,delay])=>delay===3000)[0];
      // The request finished before the deadline. The compositor has
      // not delivered the first advancing frame to the pager yet.
      Object.assign(next,{readyState:4,networkState:1,videoWidth:400});
      assert.equal(v.window.hauauWheelVideoLoading(b.id),true);
      v.timers.delete(expiry);
      expiry();
      next.currentTime=.05;
      callback(50,{mediaTime:.05});
      assert.equal(ready(b),true);
      assert.equal(v.window.hauauWheelVideoLoading(b.id),false);
      v.window.hauauGuestSelect(b.id);
      assert.equal(next.paused,false);
      continue;
    }
    if(action==='no-callback'){
      const expiry=[...v.timers].find(([,delay])=>delay===3000)[0];
      next.readyState=4;
      assert.equal(ready(b),true);
      assert.equal(v.timers.has(expiry),false);
      const handoff=[...v.timers].find(([,delay])=>delay===3000)[0];
      expiry();
      assert.equal(ready(b),true);
      assert.equal(v.timers.has(handoff),true);
      assert.equal(next.dataset.guestVideoResume,undefined);
      v.window.hauauCancelGuestWheel();
      assert.equal(v.timers.has(handoff),false);
      continue;
    }
    if(action==='download'||action==='late-ready'){
      const expiry=[...v.timers].find(([,delay])=>delay===3000)[0];
      if(action==='download'){
        const loading=v.window.hauauWheelVideoLoading;
        assert.equal(loading(b.id),true);
        assert.equal(loading(c.id),false);
        assert.equal(loading(b.id,'another-session'),false);
        next.networkState=1;
        assert.equal(loading(b.id),false);
        next.networkState=2;
        v.timers.delete(expiry);
        expiry();
        assert.equal(next.paused,false);
        [...v.timers].find(([,delay])=>delay===5000)[0]();
        assert.equal(next.paused,true);
        assert.equal(loading(b.id),false);
      }else{
        next.currentTime=.06;
        callback(60,{mediaTime:.06});
        assert.equal(ready(b),true);
        assert.equal(v.timers.has(expiry),false);
        expiry(); // Already queued at the start of the page animation.
        assert.equal(next.paused,false);
        assert.equal(next.currentTime,.06);
        v.window.hauauGuestSelect(b.id);
        assert.equal(next.paused,false);
      }
      continue;
    }
    if(action==='metadata'){
      assert.equal(next.currentTime,0);
      assert.equal(plays,1);
      assert.equal(next.preload,'auto');
      assert.equal(ready(b),false);
      Object.assign(next,{readyState:3,videoWidth:400,currentTime:.05});
      callback(50,{mediaTime:.05});
      assert.equal(ready(b),true);
      v.window.hauauCancelGuestWheel();
      assert.equal(next.currentTime,0);
      assert.equal(next.paused,true);
      assert.equal(next.preload,'metadata');
      continue;
    }
    assert.equal(ready(b),false);
    assert.equal(plays,1);
    assert.ok(other.paused);
    const initial=callback;
    const late=(...args)=>{const current=callback;initial(...args);callback=current;};
    if(action==='denied'){
      await Promise.resolve();
      const expiry=[...v.timers].find(([,delay])=>delay===3000)[0];
      assert.equal(ready(b),true); // the mounted player can retry
      assert.equal(v.timers.has(expiry),false);
      expiry();
      assert.equal(ready(b),true);
      assert.equal(plays,1);
      assert.equal(next.dataset.guestVideoResume,undefined);
    }else if(action==='abort'||action==='paused'){
      if(action==='paused')next.pause();
      await Promise.resolve();
      assert.equal(ready(b),false);
      assert.equal(plays,2);
      late(40,{mediaTime:.04});
      assert.equal(ready(b),false);
      callback(80,{mediaTime:.08});
      assert.equal(ready(b),true);
      v.window.hauauCancelGuestWheel();
      assert.equal(next.paused,true);
      continue;
    }else if(action==='loop'){
      callback(10,{mediaTime:.01});
      assert.equal(ready(b),false);
      callback(50,{mediaTime:.05});
      assert.equal(ready(b),true);
      v.window.hauauCancelGuestWheel();
    }else if(action==='quick-return'){
      callback(50,{mediaTime:.05});
      assert.equal(ready(b),true);
      v.window.hauauGuestSelect(b.id);
      first.pause();
      first.requestVideoFrameCallback=fn=>{callback=fn;return 9;};
      first.cancelVideoFrameCallback=()=>{callback=null;};
      assert.equal(ready(a),false);
      callback(100,{mediaTime:3.3});
      assert.equal(ready(a),true);
      v.window.hauauCancelGuestWheel();
      assert.ok(first.paused);
      continue;
    }else if(action==='select'){
      callback(0,{mediaTime:0});
      assert.equal(ready(b),false);
      next.currentTime=.042;
      callback(42,{mediaTime:next.currentTime});
      assert.equal(ready(b),true);
      assert.equal(next.dataset.guestVideoResume,'true');
      v.window.hauauGuestSelect(b.id);
      v.confirm({...page,selected:b.id});
      assert.equal(v.window.hauauGuestReloadPlayer(b.id,b.feedVideoUrl),next);
      assert.equal(next.paused,false);
      assert.ok(first.paused);
      assert.equal(v.videos.length,3);
      // A suspended decoder may have forgotten its time. Restore before
      // releasing the reverse gesture, even before Flutter asks for the slot.
      let time=0;
      Object.defineProperty(first,'currentTime',{get:()=>time,set:value=>{time=value;first.seeking=true;}});
      assert.equal(ready(a),false);
      assert.equal(time,3.25);
      first.seeking=false;
      assert.equal(ready(a),true);
      continue;
    }else if(action==='reverse')ready(c);
    else if(action==='cancel')v.window.hauauCancelGuestWheel();
    else if(action==='epoch')v.confirm({...page,active:{...page.active,page:{...page.active.page,
      items:[a,{...b,publicationEpoch:99},c]}}});
    else if(action==='hidden'){v.document.hidden=true;v.events.visibilitychange();}
    else if(action==='expired')[...v.timers].find(([,delay])=>delay===3000)[0]();
    else v.confirm({...page,version:17,revision:'68:0'});
    assert.equal(callback,null,action);
    assert.ok(next.paused,action);
    late(60,{mediaTime:.06});
    assert.equal(next.dataset.guestVideoResume,undefined);
    assert.equal(plays,1);
  }
});

function mountHomeWheelVideo(video) {
  const slot = {hasAttribute:name => name === 'data-home-wheel-slot'};
  Object.assign(video,{isConnected:true,parentElement:slot,parentNode:slot,
    clientWidth:360,clientHeight:640,closest:()=>null});
}

test('Mac Safari Home rechecks prepared neighbors when login resolves after reload', () => {
  const v=visit('reload',{memberHome:true,storage:new Map(),
    vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605',
    configureVideo(video){video.requestVideoFrameCallback=()=>1;video.cancelVideoFrameCallback=()=>{};}});
  const page=publicWindow('ABCDEFGH'),[,,previous,current,next]=page.active.page.items;
  page.selected=current.id;
  v.window.hauauHeroMedia={localRanges:()=>true,preview:url=>url!==current.feedVideoUrl,watch(){},reveal(){}};
  v.confirm(page);
  const reads=()=>v.sent.filter(m=>m.type==='guestReturnClip').map(m=>m.id);
  assert.deepEqual(reads(),[]);
  v.window.hauauAvatarViewer=()=>v.login;
  v.events['hauau-avatar-viewer']();
  v.events['hauau-avatar-viewer']();
  assert.deepEqual(reads(),[next.id,previous.id,page.active.page.items[5].id]);
});

test('Mac Safari Home respects private positions between verified public neighbors',()=>{
  const v=visit('reload',{memberHome:true,storage:new Map(),vendor:'Apple Computer, Inc.',
    userAgent:'Macintosh AppleWebKit Safari/605',
    configureVideo(video){video.requestVideoFrameCallback=()=>1;video.cancelVideoFrameCallback=()=>{};}});
  v.window.hauauAvatarViewer=()=>v.login;
  const page=publicWindow('ABCDE');
  page.selected='B';
  let controlled=false;
  v.window.hauauHeroMedia={localRanges:()=>controlled,preview:()=>controlled,watch(){},reveal(){}};
  v.confirm(page);
  controlled=true;
  // A, B, private, C, D. The inserted private card occupies one of the two forward slots.
  v.window.hauauHomeVideoWindow(v.login,'B',['A','C']);
  const reads=()=>v.sent.filter(m=>m.type==='guestReturnClip').map(m=>m.id);
  assert.deepEqual(reads(),['A','C']);
  v.window.hauauHomeVideoWindow('stale','B',['D']);
  assert.deepEqual(reads(),['A','C']);
  v.window.hauauHomeVideoWindow(v.login,'',['C','B','D']);
  assert.deepEqual(reads(),['A','C','D']);
});

test('Mac Safari Home primes only confirmed local neighbors after range registration',()=>{
  for(const mode of ['live','expired','logout','hidden','late']){
    let metadata;
    const v=visit('reload',{memberHome:true,storage:new Map(),
      vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605',
      configureVideo(video){
        Object.assign(video,{readyState:0,currentTime:0,duration:12,
          requestVideoFrameCallback:()=>1,cancelVideoFrameCallback(){},
          addEventListener(type,listener){if(type==='loadedmetadata')metadata=listener;},
          removeEventListener(){}});
      }});
    const page=publicWindow('ABC'),[,b]=page.active.page.items;
    let accept;
    v.window.hauauAvatarViewer=()=>v.login;
    v.window.hauauHeroMedia={localRanges:()=>true,preview:()=>true,watch(){},reveal(){},
      homeNeighbor(url,context,blob,until,ready){assert.equal(url,b.feedVideoUrl);accept=ready;}};
    v.confirm(page);
    const read=v.sent.find(m=>m.type==='guestReturnClip' && m.id===b.id);
    const video=v.window.hauauGuestReloadPlayer(b.id,b.feedVideoUrl,'/home');
    v.confirm({...read,blob:new Blob(['cached'],{type:'video/mp4'}),until:Date.now()+(mode==='expired'?-1:60000)});
    assert.equal(video.preload,'none');
    if(mode==='expired'){assert.equal(accept,undefined);continue;}
    if(mode==='logout')v.window.hauauAvatarViewer=()=>null;
    if(mode==='hidden')v.document.hidden=true;
    if(mode==='late')v.window.hauauGuestSelect(b.id,'/home');
    const before=video.preload;
    accept();
    assert.equal(video.preload,mode==='live'?'metadata':before,mode);
    if(mode==='live'){
      video.readyState=1;
      metadata();
      assert.equal(video.currentTime,.001);
      assert.ok(video.paused);
      assert.equal(v.sent.some(m=>m.type==='select'),false);
    }
  }
});

test('Mac Safari Home gives an early reverse slot the same paused HTML player before Select', () => {
  const v=visit('reload',{memberHome:true,flutterMounted:true,storage:new Map(),
    vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605',
    configureVideo(video){video.requestVideoFrameCallback=()=>1;video.cancelVideoFrameCallback=()=>{};}});
  const page=publicWindow('ABCDEFGH'),early=page.active.page.items[1];
  page.selected='D';
  v.window.hauauHeroMedia={localRanges:()=>true,preview:()=>false,watch(){},reveal(){}};
  v.window.hauauAvatarViewer=()=>v.login;
  v.confirm(page);
  v.dismissHome();
  const player=(mount,url=early.feedVideoUrl)=>v.window.hauauGuestReloadPlayer(early.id,url,'/home',mount);
  assert.equal(player(false),null);
  assert.equal(player(true,'https://wrong.test/clip.mp4'),null);
  const paused=player(true);
  assert.equal(paused.preload,'none');
  assert.equal(paused.paused,true);
  assert.equal(v.sent.some(m=>m.type==='guestReturnClip' && m.id===early.id),false);
  const release=v.window.hauauPrepareUpcomingVideo(early.id,early.feedVideoUrl,true);
  assert.equal(player(false),paused);
  release();
});

test('Mac Safari Home waits for worker control before preloading one back and two ahead', () => {
  let controlled=false;
  const changes=[];
  const v=visit('reload',{memberHome:true,storage:new Map(),
    vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605',
    serviceWorker:{addEventListener(type,fn){if(type==='controllerchange')changes.push(fn);}},
    configureVideo(video){video.requestVideoFrameCallback=()=>1;video.cancelVideoFrameCallback=()=>{};}});
  v.window.hauauAvatarViewer=()=>v.login;
  const page=publicWindow('ABCDEFGH'),items=page.active.page.items;
  page.selected='D';
  v.window.hauauHeroMedia={localRanges:()=>controlled,preview:()=>controlled,watch(){},reveal(){}};
  v.confirm(page);
  const player=clip=>v.window.hauauGuestReloadPlayer(clip.id,clip.feedVideoUrl,'/home',true);
  for (const i of [2,4,5,6,1]) assert.equal(player(items[i])?.preload,'none',items[i].id);
  const reads=()=>v.sent.filter(m=>m.type==='guestReturnClip').map(m=>m.id);
  assert.deepEqual(reads(),[]);
  controlled=true;
  for (const change of changes) change();
  assert.deepEqual(reads(),['E','C','F']);
});

test('Mac Safari Home reuses the verified local original when swiping before worker control', () => {
  const v=visit('reload',{memberHome:true,storage:new Map(),
    vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605',
    configureVideo(video){video.requestVideoFrameCallback=()=>1;video.cancelVideoFrameCallback=()=>{};}});
  v.window.hauauAvatarViewer=()=>v.login;
  const page=publicWindow('AB'), b=page.active.page.items[1];
  v.window.hauauHeroMedia={localRanges:()=>false,preview:()=>false,watch(){},reveal(){}};
  v.confirm(page);
  v.dismissHome();
  const video=v.window.hauauGuestReloadPlayer(b.id,b.feedVideoUrl,'/home');
  Object.assign(video,{readyState:0,paused:true,play(){this.paused=false;return Promise.resolve();}});
  const ready=()=>v.window.hauauHomeWheelReady(b.id,0,b.feedVideoUrl,v.login);
  ready();
  assert.equal(video.paused,true);
  const read=v.sent.find(m=>m.type==='guestReturnClip'&&m.id===b.id);
  assert.ok(read);
  v.confirm({...read,blob:new Blob(['cached'],{type:'video/mp4'}),until:Date.now()+60000});
  ready();
  assert.match(video.src,/^blob:/);
  assert.equal(video.paused,false);
  assert.equal(video.dataset.source,b.feedVideoUrl);
});

test('Mac Safari Home keeps partial neighbors out of the full-video path and rejects late writes',()=>{
  for (const mode of ['save','restore','viewer','revision','private']) {
    const v=visit('reload',{memberHome:true,storage:new Map(),
      vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605',
      configureVideo(video){video.requestVideoFrameCallback=()=>1;video.cancelVideoFrameCallback=()=>{};}});
    v.window.hauauAvatarViewer=()=>v.login;
    const page=publicWindow('ABC'), b=page.active.page.items[1], calls=[];
    b.mediaVersion='m1';
    v.window.hauauHeroMedia={localRanges:()=>true,preview:url=>url===b.feedVideoUrl,watch(){},reveal(){},
      warmPrefix(...args){calls.push(args);}};
    v.confirm(page);
    v.dismissHome();
    v.window.hauauPrepareUpcomingVideo(b.id,b.feedVideoUrl,true);
    v.window.hauauGuestReloadPlayer(b.id,b.feedVideoUrl,'/home');
    const read=v.sent.find(m=>m.type==='guestReturnClip' && m.id===b.id);
    assert.ok(read);
    const prefix={bytes:new Blob(['abc'],{type:'video/mp4'}),offset:0,end:2,total:12,etag:null,seconds:5};
    v.confirm({...read,miss:true,...(mode==='restore' && {prefix})});
    assert.equal(calls.length,1);
    const [url,,prior,store]=calls[0];
    assert.equal(url,b.feedVideoUrl);
    assert.equal(prior,mode==='restore'?prefix:undefined);
    if(mode==='viewer')v.window.hauauAvatarViewer=()=>null;
    if(mode==='revision')v.confirm({...page,revision:'9:0',version:page.version+1});
    if(mode==='private')b.isPublic=false;
    const video=v.window.hauauGuestReloadPlayer(b.id,b.feedVideoUrl,'/home');
    if (video) Object.assign(video,{paused:true,readyState:1,duration:12,currentTime:0});
    store(prefix);
    if (mode==='restore' || mode==='save') {
      assert.equal(video.currentTime,.001);
      assert.equal(video.paused,true);
    }
    const saved=v.sent.filter(m=>m.type==='guestReturnPrefix');
    assert.equal(saved.length,mode==='save'?1:0,mode);
    if(saved.length) {
      assert.equal(saved[0].request,read.request);
      assert.equal(saved[0].prefix,prefix);
    }
    assert.equal(v.sent.some(m=>m.type==='clipBytes'),false);
  }
});

test('Mac Safari Home checks a retained previous decoder only when its buffer was lost', () => {
  const v=visit('reload',{memberHome:true,storage:new Map(),
    vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605',
    configureVideo(video){video.requestVideoFrameCallback=()=>1;video.cancelVideoFrameCallback=()=>{};}});
  v.window.hauauAvatarViewer=()=>v.login;
  const page=publicWindow('AB'), [a,b]=page.active.page.items,watches=[];
  v.window.hauauHeroMedia={localRanges:()=>true,preview:()=>true,reveal(){},
    watch(owner,url,receive,resuming,reuse,warm,cached){watches.push({url,cached});return !!cached;}};
  v.confirm(page);
  v.dismissHome();
  const first=v.window.hauauGuestReloadPlayer(a.id,a.feedVideoUrl,'/home');
  first.readyState=4;
  v.window.hauauGuestSelect(b.id,'/home');
  v.confirm({...page,selected:b.id});
  const read=()=>v.sent.find(m=>m.type==='guestReturnClip' && m.id===a.id);
  assert.equal(read(),undefined);
  first.readyState=0;
  const ready=()=>v.window.hauauHomeWheelReady(a.id,0,a.feedVideoUrl,v.login);
  ready();
  assert.ok(read());
  const original=new Blob(['original'],{type:'video/mp4'});
  v.confirm({...read(),blob:original,until:Date.now()+60000});
  ready();
  assert.equal(watches.at(-1).cached,original);
});

test('Mac Safari Home defers distant feed videos and lets a pending disk hit win the first swipe', () => {
  let now=Date.now();
  const v=visit('reload',{memberHome:true,flutterMounted:true,storage:new Map(),
    vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605',
    clock:class extends Date {static now(){return now;}},
    configureVideo(video){video.requestVideoFrameCallback=()=>1;video.cancelVideoFrameCallback=()=>{};}});
  v.window.hauauAvatarViewer=()=>v.login;
  const page=publicWindow('ABCDEFGH'),items=page.active.page.items,watches=[];
  page.selected='D';
  const next=items[4],far=items[7];
  v.window.hauauHeroMedia={localRanges:()=>true,preview:url=>url===next.feedVideoUrl,
    watch(owner,url,receive,resuming,reuse,warm,cached){watches.push({url,cached});return !!cached;},reveal(){}};
  v.confirm(page);
  v.dismissHome();
  for (const clip of [next,far]) v.window.hauauPrepareUpcomingVideo(clip.id,clip.feedVideoUrl,true);
  const video=v.window.hauauGuestReloadPlayer(next.id,next.feedVideoUrl,'/home');
  assert.equal(v.window.hauauGuestReloadPlayer(far.id,far.feedVideoUrl,'/home').preload,'none');
  const read=v.sent.find(m=>m.type==='guestReturnClip' && m.id===next.id);
  assert.ok(read);
  const ready=()=>v.window.hauauHomeWheelReady(next.id,0,next.feedVideoUrl,v.login);
  Object.assign(video,{readyState:0,paused:true,play(){this.paused=false;return Promise.resolve();}});
  now+=95;
  assert.equal(ready(),false);
  assert.equal(video.preload,'none');
  assert.equal(watches.some(w=>w.url===next.feedVideoUrl),false);
  const blob=new Blob(['cached'],{type:'video/mp4'});
  v.confirm({...read,blob,until:now+60000});
  ready();
  assert.equal(watches.at(-1).cached,blob);
});

test('Mac Safari Home keeps the original for C after A→B with a Flutter lease or HTML player', () => {
  for (const leased of [false,true]) {
    const v=visit('reload',{memberHome:true,storage:new Map(),vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605',
      configureVideo(video){video.requestVideoFrameCallback=()=>1;video.cancelVideoFrameCallback=()=>{};}});
    v.window.hauauAvatarViewer=()=>v.login;
    const page=publicWindow('ABC'),[a,b,c]=page.active.page.items,watches=[];
    v.window.hauauHeroMedia={localRanges:()=>true,preview:url=>url!==a.feedVideoUrl,
      watch(owner,url,receive,resuming,reuse,warm,cached){watches.push({url,cached});return !!cached;},reveal(){}};
    v.confirm(page);
    v.dismissHome();
    if (leased) for(const row of [b,c])v.window.hauauPrepareUpcomingVideo(row.id,row.feedVideoUrl,true);
    const reads=()=>v.sent.filter(m=>m.type==='guestReturnClip').map(m=>m.id);
    assert.deepEqual(reads(),['B','C']);
    const read=v.sent.find(m=>m.type==='guestReturnClip'&&m.id===c.id);
    const blob=new Blob(['cached'],{type:'video/mp4'});
    v.confirm({...read,blob,until:Date.now()+60000});
    v.window.hauauGuestSelect(b.id,'/home');
    v.confirm({...page,selected:b.id,clipBytes:{size:50*1024*1024}});
    assert.deepEqual(reads(),['B','C']);
    const video=v.window.hauauGuestReloadPlayer(c.id,c.feedVideoUrl,'/home');
    Object.assign(video,{readyState:0,paused:true,play(){this.paused=false;return Promise.resolve();}});
    v.window.hauauHomeWheelReady(c.id,0,c.feedVideoUrl,v.login);
    assert.equal(watches.at(-1).cached,blob);
  }
});

test('Mac Safari Home registers the chosen stream before playback and rolls back an interrupted gesture', () => {
  for (const action of ['commit','cancel','epoch','leave']) {
    let now=Date.now();
    const v = visit('reload',{memberHome:true,storage:new Map(),
      clock:class extends Date {static now(){return now;}},vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605',
      configureVideo(video) {
        video.requestVideoFrameCallback = fn => { video.frame = fn; return 1; };
        video.cancelVideoFrameCallback = () => { video.frame = null; };
      }});
    v.window.hauauAvatarViewer = () => v.login;
    const page = publicWindow('AB'), [a,b] = page.active.page.items, watches = [];
    v.window.hauauHeroMedia = {localRanges:()=>true,preview:url=>url===b.feedVideoUrl,
      watch(owner,url,receive,resuming,reuse,warm,cached){watches.push({owner,url,receive,cached});},reveal(){},
      cancelWheel(owner){assert.equal(owner,watches.at(-1).owner);}};
    v.confirm(page);
    v.dismissHome();
    v.window.hauauPrepareUpcomingVideo(b.id,b.feedVideoUrl,true);
    const video = v.window.hauauGuestReloadPlayer(b.id,b.feedVideoUrl,'/home');
    assert.equal(video.preload,'none');
    const read = v.sent.find(m=>m.type==='guestReturnClip');
    assert.equal(read.account,v.login);
    const cached = new Blob(['cached'],{type:'video/mp4'});
    v.confirm({...read,blob:cached,until:Date.now()+60000,account:action==='commit'?v.login:'wrong'});
    mountHomeWheelVideo(video);
    Object.assign(video,{readyState:0,paused:true,play(){
      assert.equal(watches.at(-1).url,b.feedVideoUrl);
      this.paused = false;
      return Promise.resolve();
    }});
    const ready = () => v.window.hauauHomeWheelReady(b.id,b.publicationEpoch ?? 0,b.feedVideoUrl,v.login);
    now += action==='commit' ? 33 : 401;
    assert.equal(ready(),false);
    assert.equal(watches.at(-1).cached,action==='commit'?cached:null);
    const deliver = watches.at(-1).receive;
    const blob = new Blob(['original'],{type:'video/mp4'});
    deliver(blob);
    assert.equal(v.sent.some(m=>m.type==='clipBytes'||m.type==='select'),false);
    if (action==='commit') {
      Object.assign(video,{readyState:4,currentTime:.05});
      assert.equal(ready(),false);
      const create=v.document.createElement;
      let level=0;
      v.document.createElement=tag=>tag==='canvas' ? {getContext:()=>({
        drawImage(){},getImageData:()=>({data:[level,level,level,255]})
      })} : create(tag);
      video.frame(50,{mediaTime:video.currentTime});
      assert.equal(ready(),false,'a black decoder surface is not a usable preview');
      level=120;
      video.frame(90,{mediaTime:.09});
      assert.equal(ready(),true);
      v.window.hauauGuestSelect(b.id,'/home');
      assert.deepEqual(v.sent.slice(-2).map(m=>m.type),['select','clipBytes']);
      assert.equal(v.sent.at(-1).blob,blob);
    } else {
      if (action==='epoch') {
        const updated = structuredClone(page);
        updated.active.page.items[1].publicationEpoch = 8;
        v.confirm(updated);
      } else if (action==='leave') {
        v.location.hash='#/favorites';
        v.events.hashchange();
      } else v.window.hauauCancelHomeWheel();
      assert.equal(watches.at(-1).url,action==='leave' ? null : a.feedVideoUrl);
      deliver(blob);
      assert.equal(v.sent.some(m=>m.type==='clipBytes'||m.type==='select'),false);
      assert.ok(video.paused);
    }
  }
});

test('live desktop Safari leases probe both adjacent clips and isolate replies', () => {
  for (const action of ['hit','miss','late','cancel','release','expiry','epoch','source','revision','request','url','budget','leave','navigate','ipad']) {
    const page=publicWindow('ABC'),[a,b,c]=page.active.page.items;
    page.selected=b.id;
    a.publicationEpoch=7;
    b.publicationEpoch=9;
    let now=Date.now();
    const saved={...page,account:null,until:now+60000,media:{...checkpoint,id:b.id,video:b.feedVideoUrl}};
    const v=visit(action==='navigate' ? 'navigate' : 'reload',{
      vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605',maxTouchPoints:action==='ipad'?5:0,
      clock:class extends Date {static now(){return now;}},
      storage:new Map([[guestPlaybackKey,JSON.stringify(saved)]]),configureVideo(video){
        video.requestVideoFrameCallback=()=>1;
        video.cancelVideoFrameCallback=()=>{};
      }});
    const watches=[];
    v.window.hauauHeroMedia={localRanges:()=>true,preview:url=>url!==b.feedVideoUrl,reveal(){},
      watch(owner,url,receive,resuming,reuse,warm,cached){watches.push({url,cached});return !!cached;}};
    if(action==='budget')page.clipBytes={size:50*1024*1024};
    v.confirm(page);
    v.dismissHome();
    const prepare=row=>v.window.hauauPrepareUpcomingVideo(row.id,row.feedVideoUrl,true);
    prepare(c);
    const reads=()=>v.sent.filter(m=>m.type==='guestReturnClip');
    const release=prepare(a);
    if(action==='ipad'){assert.equal(reads().length,0);continue;}
    assert.deepEqual(reads().map(m=>m.id),[c.id,a.id]);
    const [,read]=reads();
    assert.equal(read.id,a.id);
    assert.equal(read.selected,b.id);
    const blob=new Blob(['earlier original'],{type:'video/mp4'});
    const result={...read,blob,until:now+100};
    if(action==='cancel')v.window.hauauCancelGuestWheel();
    if(action==='release'){release();prepare(a);}
    if(action==='request')result.request++;
    if(action==='url')result.url=c.feedVideoUrl;
    if(!['miss','late'].includes(action))v.confirm(result);
    if(action==='miss')v.confirm({...read,miss:true});
    if(action==='expiry')now+=101;
    if(action==='leave'){v.location.hash='#/login';v.events.hashchange();v.location.hash='#/explore';v.events.hashchange();}
    if(['epoch','source','revision'].includes(action)){
      const update=structuredClone(page);
      if(action==='revision')update.revision='10:0';
      else update.active.page.items[action==='epoch'?0:1].publicationEpoch++;
      v.confirm(update);
      prepare(a);
    }
    const video=v.window.hauauGuestReloadPlayer(a.id,a.feedVideoUrl);
    assert.equal(video.preload,'none',action);
    let played=false;
    Object.assign(video,{readyState:0,paused:true,play(){
      played=true;
      this.paused=false;
      return Promise.resolve();
    }});
    const ready=()=>v.window.hauauGuestWheelReady(a.id,a.publicationEpoch+(action==='epoch'?1:0),a.feedVideoUrl);
    assert.equal(ready(),false,action);
    if(!played) {
      if(action==='late'){
        now+=33;
        assert.equal(ready(),false);
        assert.equal(played,false,'an outstanding disk read must not start another stream');
        v.confirm(result);
      }else now+=401;
      ready();
    }
    assert.ok(played,action);
    assert.equal(watches.at(-1).url,a.feedVideoUrl,action);
    assert.equal(watches.at(-1).cached,['hit','navigate','late','cancel'].includes(action)?blob:null,action);
    assert.ok(reads().length>=2 && reads().length<=3);
    assert.equal(v.sent.some(m=>m.type==='select'||m.type==='clipBytes'),false);
  }
});

test('Mac Safari registers the wheel stream before playback and commits bytes only on selection', () => {
  for (const action of ['commit','cancel','revision','leave']) {
    let now=Date.now();
    const v=visit('navigate',{clock:class extends Date {static now(){return now;}},vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605',
      storage:new Map(),configureVideo(video){
        video.requestVideoFrameCallback=()=>1;
        video.cancelVideoFrameCallback=()=>{};
      }});
    const page=publicWindow('AB'),[a,b]=page.active.page.items, watches=[];
    v.window.hauauHeroMedia={localRanges:()=>true,preview:url=>url===b.feedVideoUrl,
      watch(owner,url,receive){watches.push({url,receive});},reveal(){},
      cancelWheel(owner){assert.ok(owner.endsWith('/B'));}};
    v.confirm(page);
    v.dismissHome();
    v.window.hauauPrepareUpcomingVideo(b.id,b.feedVideoUrl,true);
    const video=v.window.hauauGuestReloadPlayer(b.id,b.feedVideoUrl);
    assert.equal(video.preload,'none');
    Object.assign(video,{readyState:0,paused:true,play(){
      assert.equal(watches.at(-1).url,b.feedVideoUrl);
      this.paused=false;
      return Promise.resolve();
    }});
    const ready=()=>v.window.hauauGuestWheelReady(b.id,b.publicationEpoch ?? 0,b.feedVideoUrl);
    now += 401;
    assert.equal(ready(),false);
    const blob=new Blob(['original'],{type:'video/mp4'});
    const deliver=watches.at(-1).receive;
    deliver(blob);
    assert.equal(v.sent.filter(m=>m.type==='clipBytes'||m.type==='select').length,0);
    if(action==='commit'){
      v.window.hauauGuestSelect(b.id);
      assert.deepEqual(v.sent.slice(-2).map(m=>m.type),['select','clipBytes']);
      assert.equal(v.sent.at(-1).blob,blob);
    }else{
      if(action==='revision')v.confirm({...page,version:17,revision:'68:0'});
      else if(action==='leave'){
        v.location.hash='#/login';
        v.events.hashchange();
        assert.equal(watches.at(-1).url,null);
        v.location.hash='#/explore';
        v.events.hashchange();
      }else v.window.hauauCancelGuestWheel();
      assert.equal(watches.at(-1).url,a.feedVideoUrl);
      deliver(blob);
      assert.equal(v.sent.filter(m=>m.type==='clipBytes'||m.type==='select').length,0);
      assert.ok(video.paused);
    }
  }
});

test('Mac Safari wheel decodes only the requested guest preview before switching cards', () => {
  const apple = {vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'};
  for (const browser of [{...apple,maxTouchPoints:5},{...apple,userAgent:'iPhone Mobile Safari/605'},
      {userAgent:'Firefox/145'}]) {
    assert.equal(visit('reload',browser).window.hauauGuestWheelReady,undefined);
  }
  for (const navigation of ['reload','navigate']) {
    let now = 1000;
    const v = visit(navigation,{...apple,storage:new Map(),clock:class extends Date {static now(){return now;}}});
    const page = publicWindow('ABC');
    const [current,next,later] = page.active.page.items;
    v.window.hauauHeroMedia = {
      localRanges:()=>true,watch(){},reveal(){},preview:url=>url!==current.feedVideoUrl
    };
    v.confirm(page);
    v.dismissHome();
    const prepare = row => {
      v.window.hauauPrepareUpcomingVideo(row.id,row.feedVideoUrl,true);
      return v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl);
    };
    const player = prepare(next), other = prepare(later);
    const ready = (epoch=next.publicationEpoch ?? 0) =>
      v.window.hauauGuestWheelReady(next.id,epoch,next.feedVideoUrl);
    player.readyState = 1;
    assert.equal(ready(999),null);
    assert.equal(player.preload,'metadata');
    assert.equal(ready(),false);
    assert.equal(player.preload,'auto');
    assert.equal(other.preload,'metadata');
    assert.equal(player.paused,true);
    assert.equal(player.currentTime,.001);
    const expire = [...v.timers].find(([,delay])=>delay===3000);
    assert.ok(expire);
    expire[0]();
    assert.equal(player.preload,'metadata');
    assert.equal(ready(),false);
    assert.equal(player.preload,'auto');
    player.readyState=2;
    player.seeking=true;
    assert.equal(ready(),false);
    player.seeking=false;
    // A single decodable image does not mean Safari can advance to the next.
    assert.equal(ready(),false);
    player.readyState=3;
    assert.equal(ready(),true);
    v.window.hauauGuestSelect(next.id);
    assert.equal(v.window.hauauGuestReloadPlayer(next.id,next.feedVideoUrl),player);
    assert.equal(v.videos.filter(video=>video.dataset.avatar===next.id).length,1);
    v.confirm({...page,selected:next.id});
    const back=v.window.hauauGuestReloadPlayer(current.id,current.feedVideoUrl);
    assert.equal(back,v.video);
    assert.equal(back.preload,'metadata');
    back.readyState=1;
    assert.equal(v.window.hauauGuestWheelReady(current.id,current.publicationEpoch ?? 0,current.feedVideoUrl),false);
    assert.equal(back.currentTime,.001);
    assert.equal(player.preload,'auto');
    other.readyState=2;
    other.currentTime=1.5;
    const laterReady=()=>v.window.hauauGuestWheelReady(later.id,later.publicationEpoch ?? 0,later.feedVideoUrl);
    assert.equal(laterReady(),false);
    assert.equal(back.preload,'metadata');
    assert.equal(other.preload,'auto');
    assert.equal(other.currentTime,1.5);
    assert.equal(other.paused,true);
    now+=150;
    assert.equal(laterReady(),true); // A paused decoder can stay at HAVE_CURRENT_DATA.
    other.seeking=true;
    assert.equal(laterReady(),false);
    other.seeking=false;
    other.readyState=1;
    assert.equal(laterReady(),false);
    v.events.offline();
    assert.equal(other.src,undefined);
  }
});

test('desktop Blink reload prepares only direct guest neighbors and adopts their original players', () => {
  for (const phase of ['start','middle','mobile','mounted','private','revision','offline','account','new tab']) {
    const v=visit(phase==='new tab'?'navigate':'reload',{vendor:'Google Inc.',flutterMounted:phase==='mounted',
      userAgentData:{platform:'macOS',mobile:phase==='mobile',brands:[{brand:'Google Chrome'}]},
      requestApi:{prototype:{isReloadNavigation:false}}});
    const page=publicWindow('ABCDE');
    if(phase==='middle')page.selected='C';
    if(phase==='private')page.active.page.items[1].isPublic=false;
    v.confirm(page);
    const prepared=()=>v.videos.filter(video=>video.src && video.dataset.avatar!==page.selected);
    if(['mobile','mounted','private','new tab'].includes(phase)){
      assert.equal(prepared().length,0,phase);
      continue;
    }
    const originals=prepared();
    assert.deepEqual(originals.map(v=>v.dataset.avatar).sort(),phase==='middle'?['B','D']:['B']);
    assert.ok(originals.every(v=>v.paused));
    v.confirm(page);
    assert.deepEqual(prepared(),originals);
    const next=page.active.page.items[1];
    const player=()=>v.window.hauauGuestReloadPlayer(next.id,next.feedVideoUrl);
    assert.equal(player(),originals.find(video=>video.dataset.avatar==='B'));
    const ready = (epoch=next.publicationEpoch ?? 0,url=next.feedVideoUrl) =>
      v.window.hauauGuestWheelReady(next.id,epoch,url);
    assert.equal(ready(),true);
    player().readyState=0;
    assert.equal(ready(),false);
    assert.equal(ready(999),null);
    assert.equal(ready(undefined,'https://example.test/other.mp4'),null);
    player().readyState=2;
    player().seeking=true;
    assert.equal(ready(),false);
    player().seeking=false;
    assert.equal(ready(),true);
    v.dismissHome();
    if(phase==='revision')v.confirm({...page,revision:'10:0',version:3});
    else if(phase==='offline')v.events.offline();
    else if(phase==='account'){v.signIn();v.events['hauau-avatar-viewer']();}
    else {
      const current=player();
      current.isConnected=true;
      current.play();
      current.currentTime=.33;
      v.window.hauauGuestSelect(next.id);
      v.confirm({...page,selected:next.id});
      assert.equal(player(),current);
      assert.equal(player().currentTime,.33);
      assert.equal(v.videos.filter(video=>video.dataset.avatar==='B').length,1);
      continue;
    }
    assert.ok(originals.every(video=>!video.src && video.paused),phase);
  }
});

for (const selectFirst of [true,false]) test(
    'guest decoder survives a late worker reply with Select ' + (selectFirst?'before':'after') + ' DOM attachment', () => {
  const second = {...row,id:'second',feedVideoUrl:'https://example.test/second.mp4'};
  const v = visit('navigate',{storage:new Map()});
  const page = {items:[row,second]};
  v.confirm({...confirmed,selected:row.id,active:{page}});
  v.dismissHome();
  const release = v.window.hauauPrepareUpcomingVideo(second.id,second.feedVideoUrl);
  const decoder = v.window.hauauGuestReloadPlayer(second.id,second.feedVideoUrl);
  if (selectFirst) v.window.hauauGuestSelect(second.id);
  decoder.isConnected = true;
  decoder.play();
  decoder.currentTime = 1.5;
  if (!selectFirst) v.window.hauauGuestSelect(second.id);
  release();
  for (const [run, delay] of v.timers) if (delay === 1000) run();
  assert.equal(v.window.hauauGuestReloadPlayer(second.id,second.feedVideoUrl),decoder);
  v.confirm({...confirmed,selected:second.id,active:{page}});
  assert.equal(v.window.hauauGuestReloadPlayer(second.id,second.feedVideoUrl),decoder);
  assert.equal(decoder.currentTime,1.5);
  assert.equal(v.videos.length,2);
});

test('Home waits for a complete projection before preparing a legacy neighbour', () => {
  const album = {id:'album',isPublic:true,avatarImageUrl:'https://example.test/album.jpg'};
  const items = () => [album,{id:row.id,isPublic:true,hasFeedVideo:true}];
  const v = visit('navigate',{memberHome:true,storage:new Map()});
  v.window.hauauAvatarViewer = () => v.login;
  const state = {...confirmed,selected:album.id};
  v.confirm({...state,active:{page:{items:items()}}});
  v.window.hauauPrepareUpcomingVideo(row.id,row.feedVideoUrl);
  assert.equal(v.sent.filter(data=>data.type==='prepareClip').length,0);
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,'/home'),null);
  v.confirm({...state,active:{page:{items:[album,{...row,feedVideoUrl:'https://example.test/replaced.mp4'}]}}});
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,'/home'),null);
  v.confirm({...state,revision:'10:0',version:3,active:{page:{items:items()}}});
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,'/home'),null);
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

test('a synchronous error opening a warm shared worker keeps the original startup request', () => {
  for (const sharedFailure of ['construct','send']) {
    const savedKey='hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'',null]);
    const saved={...confirmed,account:null,until:Date.now()+60000,media:checkpoint};
    const v=visit('reload',{sharedFailure,storage:new Map([[savedKey,JSON.stringify(saved)]])});
    assert.ok(v.ports.at(-1)?.dedicated);
    assert.equal(v.sent.filter(event=>event.type==='open').length,1);
    assert.equal(v.sent.at(-1).saved.media.seconds,checkpoint.seconds);
    v.confirm({...confirmed,clipBytes:new Blob(['clip'])});
    assert.match(v.video.src,/^blob:/);
  }
});

test('a failed warm shared connection keeps the same checkpoint for one dedicated retry before Flutter fallback', () => {
  for (const memberHome of [false,true]) {
    const account=memberHome ? JSON.stringify({project:binding.options.projectId,uid:'viewer',login:1}) : null;
    const scope=memberHome ? '/home' : '';
    const savedKey='hauau.playback.v1.'+JSON.stringify([binding.options.projectId,scope,account]);
    const saved={...confirmed,account,until:Date.now()+60000,media:{...checkpoint,account}};
    const storage=new Map([[savedKey,JSON.stringify(saved)]]);
    for (const failure of ['message','init','denied','second','expired']) {
      let now=Date.now();
      const v=visit('reload',{memberHome,storage:new Map(storage),clock:class extends Date {static now(){return now;}}});
      const events=[];
      v.window.hauauGuestWatch(binding.options.projectId,event=>events.push(event),scope);
      const original=v.ports[0], late=original.onmessage;
      if (failure==='expired') now+=61000;
      if (failure==='message') original.onmessageerror();
      else v.confirm({type:failure==='denied'?'unavailable':'fallback',startup:true});
      if (failure==='denied'||failure==='expired') {
        assert.deepEqual(events,['fallback']);
        assert.equal(v.ports.length,1);
        continue;
      }
      assert.deepEqual(events,[]);
      assert.equal(v.ports.length,2);
      assert.ok(v.ports[1].dedicated);
      assert.deepEqual(v.sent[0],v.sent.at(-1));
      late({data:{...confirmed,type:'state'}});
      assert.equal(v.videos.length,0);
      if (failure==='second') {
        v.ports[1].onmessageerror();
        assert.deepEqual(events,['fallback']);
        assert.equal(v.ports.length,2);
        continue;
      }
      v.confirm({...confirmed,clipBytes:new Blob(['clip'])});
      assert.deepEqual(events,['revision']);
      assert.match(v.video.src,/^blob:/);
      v.video.onloadedmetadata();
      assert.equal(v.video.currentTime,checkpoint.seconds);
    }
  }
});

test('a silent warm port cannot delay the only open request or start a duplicate read on a late reply', () => {
  for (const scope of ['', '/home', row.id]) {
    const account=scope ? JSON.stringify({project:binding.options.projectId,uid:'viewer',login:1}) : null;
    const savedKey='hauau.playback.v1.'+JSON.stringify([binding.options.projectId,scope,account]);
    const saved={...confirmed,account,until:Date.now()+60000,media:{...checkpoint,account}};
    for (const outcome of ['silent','responsive','left']) {
      const v=visit('reload',{memberHome:scope==='/home',directAvatar:scope===row.id,sharedFailure:'silent',
        storage:new Map([[savedKey,JSON.stringify(saved)]])});
      const events=[];
      const stop=v.window.hauauGuestWatch(binding.options.projectId,event=>events.push(event),scope);
      const late=v.ports[0].onmessage;
      const deadline=[...v.timers].find(([,delay])=>delay===300)?.[0];
      assert.equal(v.sent.filter(e=>e.type==='open').length,0);
      assert.ok(deadline);
      if (outcome==='left') {
        stop();
        assert.ok(!v.timers.has(deadline));
        late({data:{type:'pong'}});
        assert.ok(!v.sent.some(e=>e.type==='open'));
        continue;
      }
      if (outcome==='silent') deadline();
      late({data:{type:'pong'}});
      late({data:{type:'pong'}});
      assert.equal(v.ports.length,outcome==='silent'?2:1);
      assert.equal(!!v.ports.at(-1).dedicated,outcome==='silent');
      assert.equal(v.sent.filter(e=>e.type==='open').length,1);
      assert.deepEqual(events,[]);
      v.confirm({...confirmed,clipBytes:new Blob(['clip'])});
      assert.deepEqual(events,['revision']);
      v.video.onloadedmetadata();
      assert.equal(v.video.currentTime,checkpoint.seconds);
      assert.match(v.video.src,/^blob:/);
    }
  }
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

test('a cold Home keeps one responsive reader past the port deadline until the first page arrives', () => {
  const home = visit('reload',{memberHome:true,storage:new Map()});
  const events=[];
  home.window.hauauGuestWatch(binding.options.projectId,e=>events.push(e),'/home');
  home.ports[0].onmessage({data:{type:'opening'}});
  for (const [fn,ms] of home.timers) if (ms===700) fn();
  assert.deepEqual(events,[]);
  assert.equal(home.sent.filter(message=>message.type==='open').length,1);
  assert.equal(home.window.hauauGuestInitial('/home'),'');
  home.confirm(confirmed);
  assert.deepEqual(events,['revision']);
  assert.equal(home.video.dataset.avatar,row.id);
  assert.ok(![...home.timers.values()].includes(2500));
});

test('a confirmed video reload mounts the real card while the decoder is still seeking', () => {
  for (const scope of ['/home', '']) {
    const account = scope ? JSON.stringify({project:binding.options.projectId,uid:'viewer',login:1}) : null;
    const savedKey = 'hauau.playback.v1.'+JSON.stringify([binding.options.projectId,scope,account]);
    const saved = {...confirmed, account, until:Date.now()+60000, media:{...checkpoint,account}};
    for (const variant of ['same','revision','source','private','login','expired']) {
      const card = {...row};
      const revision = variant === 'revision' ? '10:0' : confirmed.revision;
      if (variant === 'source') card.feedVideoUrl += '?updated';
      if (variant === 'private') card.isPublic = false;
      const entry = {...saved};
      if (variant === 'login') entry.account = 'another';
      if (variant === 'expired') entry.until = 0;
      const v = visit('reload',{memberHome:!!scope, storage:new Map([[savedKey,JSON.stringify(entry)]]),
        configureVideo(video){video.readyState=1;video.seeking=true;}});
      let revealed = 0;
      v.window.hauauHeroMedia = {watch(){},reveal(){revealed++;}};
      assert.equal(v.videos.length,0);
      v.confirm({...confirmed,revision,active:{page:{items:[card]}}});
      assert.equal(v.panel.hidden,variant !== 'same',scope+' '+variant);
      assert.equal(revealed,0);
      if (variant !== 'same') continue;
      assert.ok(v.panel.contains(v.video));
      assert.equal(v.img.hidden,true);
      assert.equal(v.videos.length,1);
      v.video.onloadedmetadata();
      assert.equal(v.video.currentTime,checkpoint.seconds);
      v.video.seeking=false;
      v.video.readyState=4;
      v.video.onplaying();
      assert.equal(v.panel.hidden,false);
    }
  }
});

test('a matching PNG canvas fallback is a cached portrait on Home and guest reloads', () => {
  for (const scope of ['/home', '']) {
    const account = scope ? JSON.stringify({project:binding.options.projectId,uid:'viewer',login:1}) : null;
    const savedKey = 'hauau.playback.v1.'+JSON.stringify([binding.options.projectId,scope,account]);
    const url = 'https://example.test/portrait.jpg';
    const card = {...row,avatarImageUrl:url};
    for (const kind of ['png','webp','jpeg','svg+xml']) {
      const thumb = {url, revision:confirmed.revision,frame:'data:image/'+kind+';base64,YQ=='};
      const entry = {...confirmed,account,until:Date.now()+60000,media:{...checkpoint,account},thumb,
        active:{page:{items:[card]}}};
      const v = visit('reload',{memberHome:!!scope,storage:new Map([[savedKey,JSON.stringify(entry)]])});
      assert.equal(v.sent.find(m=>m.type==='open').portraitCached?.url,kind === 'svg+xml' ? undefined : url);
      v.confirm(entry);
      if (kind !== 'svg+xml') assert.equal(v.panel.portrait.src,thumb.frame);
    }
  }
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

test('only Firefox and WebKit prime guest video, Chrome and Opera keep their original startup across releases', () => {
  for (const ready of [0,4]) for (const browser of guestBrowsers) {
    const saved={...confirmed,account:null,pivot:'a',until:Date.now()+60000,
      media:{...checkpoint,build:'release-414271085',frameVersion:1,frameEpoch:0,account:null,frame:'data:image/jpeg;base64,YQ=='}};
    const storage=new Map([[guestPlaybackKey,JSON.stringify(saved)],[key+'.tab.public','fixture']]);
    let reads=0;
    const get=storage.get.bind(storage);
    storage.get=k=>{if(k===guestPlaybackKey)reads++;return get(k);};
    const v=visit('reload',{...browser,storage,head:true,build:'release-414271086',
      configureVideo(video){video.readyState=ready;}});
    const early=browser.vendor!=='Google Inc.';
    v.window.hauauGuestShellReady();
    if (!early) assert.equal(v.home.dataset.guestOpening,undefined);
    assert.equal(v.window.headPorts,early?1:0);
    assert.equal(v.ports.length,1);
    // Both entry points must agree on the same worker after a release change.
    const protocol = /Firefox\//.test(browser.userAgent) ? 'guest-public-v23' : 'guest-public-v21';
    assert.equal(new URL(v.ports[0].workerUrl).searchParams.get('protocol'),protocol);
    assert.equal(v.ports[0].pings,1);
    const openings=v.sent.filter(m=>m.type==='open');
    assert.equal(openings.length,1);
    assert.equal(openings[0].saved.media.frame,undefined);
    assert.equal(openings[0].reloadClip.frameRevision,undefined);
    if (early) {
      assert.equal(reads,1);
      assert.equal(v.ports[0].ping.opening,openings[0]);
      assert.ok(Number.isFinite(v.ports[0].ping.openBefore));
    }
    assert.equal(v.videos.length,0);
    v.confirm(confirmed);
    assert.equal(v.videos.length,1);
    v.video.onloadedmetadata();
    assert.equal(v.video.currentTime,checkpoint.seconds);
    assert.equal(v.video.poster,undefined);
    assert.equal(v.video.dataset.guestVideoResume,early?'true':undefined);
    assert.equal(v.img.hidden,true);
  }
});

test('a guest reload seeks before metadata and skips the queued frame at zero across a second reload', () => {
  for (const reloadAgain of [false,'video','photos']) for (const browser of [{userAgent:'Firefox/145.0'},{vendor:'Apple Computer, Inc.'}]) {
    const saved={...confirmed,account:null,pivot:'a',until:Date.now()+60000,media:{...checkpoint,account:null}};
    const storage=new Map([[guestPlaybackKey,JSON.stringify(saved)],[key+'.tab.public','fixture']]);
    const frames=[];
    const v=visit('reload',{...browser,storage,head:true,configureVideo(video){
      video.readyState=0;
      video.requestVideoFrameCallback=fn=>frames.push(fn);
    }});
    v.confirm(confirmed);
    const player=v.video;
    assert.equal(player.currentTime,checkpoint.seconds);
    player.currentTime=0;
    player.readyState=2;
    player.seeking=true;
    if (reloadAgain) {
      if (reloadAgain==='photos') {
        Object.assign(v.home.dataset,{mediaChoice:'photos',mediaAvatar:row.id,mediaRevision:confirmed.revision});
      }
      v.events.pagehide({persisted:false});
      const after=JSON.parse(storage.get(guestPlaybackKey)).media;
      if (reloadAgain==='photos') {
        assert.equal(after.photos,true);
        assert.deepEqual(after.pausedClip,{url:row.feedVideoUrl,seconds:checkpoint.seconds});
      } else assert.equal(after.seconds,checkpoint.seconds);
      continue;
    }
    player.onloadedmetadata();
    player.seeking=false;
    player.paused=false;
    Object.assign(v.home,{isConnected:true,contains:()=>false});
    player.removeEventListener=()=>{};
    let handoffs=0;
    player.onplaying();
    v.window.hauauGuestWaitForVideo(row.feedVideoUrl,()=>handoffs++);
    frames.shift()(0,{mediaTime:0});
    assert.equal(player.dataset.guestSeeking,'true');
    frames.shift()(0,{mediaTime:0});
    assert.equal(handoffs,0);
    frames.shift()(1,{mediaTime:checkpoint.seconds});
    assert.equal(player.dataset.guestSeeking,undefined);
    frames.shift()(1,{mediaTime:checkpoint.seconds});
    assert.equal(handoffs,1);
    assert.equal(frames.length,0);
    assert.equal(v.videos.length,1);
    assert.equal(v.img.hidden,true);
  }
});

test('a running guest decoder releases a blocked reload without another playing event',async()=>{
  const objectUrl='blob:https://example.test/playing';
  const saved={...confirmed,pivot:'a',account:null,until:Date.now()+60000,
    media:{...checkpoint,account:null,decoderUrl:objectUrl}};
  const storage=new Map([[guestPlaybackKey,JSON.stringify(saved)],[key+'.tab.public','fixture']]);
  let decoder, releases=0;
  const v=visit('reload',{userAgent:'Firefox/145.0',storage,prepareWarmClip(createVideo,login){
    decoder=createVideo('video');
    decoder.currentTime=checkpoint.seconds;
    decoder.paused=false;
    decoder.requestVideoFrameCallback=()=>1;
    return {video:decoder,login,id:row.id,url:row.feedVideoUrl,revision:confirmed.revision,
      objectUrl,seconds:checkpoint.seconds};
  }});
  v.window.hauauHeroMedia={watch(){},guestPaintBlocked:()=>true,reveal(video){
    assert.equal(video,decoder);
    assert.equal(video.dataset.guestSeeking,undefined);
    releases++;
  }};
  v.confirm({...confirmed,clipObjectUrl:objectUrl});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(releases,1);
  assert.equal(v.videos.length,1);
});

test('Mac Safari resumes observing a seek interrupted by the Flutter slot handoff',()=>{
  const saved={...confirmed,account:null,pivot:'a',until:Date.now()+60000,media:{...checkpoint,account:null}};
  const storage=new Map([[guestPlaybackKey,JSON.stringify(saved)],[key+'.tab.public','fixture']]);
  const frames=[];
  const v=visit('reload',{vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605',
    storage,head:true,configureVideo(video){
      video.readyState=0;
      video.requestVideoFrameCallback=fn=>frames.push(fn);
    }});
  v.confirm(confirmed);
  const player=v.video;
  player.seeking=true;
  frames.shift()(0,{mediaTime:0});
  assert.equal(player.dataset.guestSeeking,'true');
  Object.assign(player,{readyState:4,seeking:false,paused:false,currentTime:checkpoint.seconds,
    closest:()=>null});
  player.ontimeupdate();
  player.ontimeupdate();
  assert.equal(frames.length,1);
  assert.equal(player.dataset.guestSeeking,'true');
  frames.shift()(1,{mediaTime:0});
  assert.equal(player.dataset.guestSeeking,'true');
  frames.shift()(2,{mediaTime:checkpoint.seconds});
  assert.equal(player.dataset.guestSeeking,undefined);
});

test('a guest seek cannot release the first paint while the video is transparent',async()=>{
  for (const browser of [{userAgent:'Firefox/145.0'}, {vendor:'Apple Computer, Inc.'}]) {
    const saved={...confirmed,account:null,pivot:'a',until:Date.now()+60000,media:{...checkpoint,account:null}};
    const storage=new Map([[guestPlaybackKey,JSON.stringify(saved)],[key+'.tab.public','fixture']]);
    const frames=[], shown=[];
    const v=visit('reload',{...browser,storage,head:true,configureVideo(video){
      video.readyState=0;
      video.requestVideoFrameCallback=fn=>frames.push(fn);
    }});
    v.window.hauauHeroMedia={localRanges:()=>false,watch(){},reveal(video){shown.push(video?.dataset.guestSeeking || 'visible');}};
    v.confirm(confirmed);
    const player=v.video;
    assert.equal(frames.length,1,'observe before the decoder fires playing');
    player.readyState=2;
    player.onloadedmetadata();
    player.onplaying();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(shown,[]);
    player.currentTime=0;
    player.ontimeupdate();
    frames.shift()(0,{mediaTime:0});
    player.currentTime=.02;
    player.ontimeupdate();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(shown,[]);
    assert.equal(player.dataset.guestSeeking,'true');
    player.currentTime=checkpoint.seconds;
    frames.shift()(1,{mediaTime:checkpoint.seconds});
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(shown,['visible']);
    assert.equal(player.dataset.guestSeeking,undefined);
    assert.equal(v.img.hidden,true);
    assert.equal(v.videos.length,1);
  }
});

test('Firefox skips the directory spinner only for a matching guest video reload', () => {
  for (const [changes,expected] of [
    [{},'video'], [{photos:true},''], [{revision:'8:0'},''], [{id:'other'},''],
    [{video:'https://example.test/other.mp4'},''], [{account:'another'},''],
  ]) {
    const saved={...confirmed,account:null,pivot:'a',until:Date.now()+60000,
      media:{...checkpoint,account:null,...changes}};
    const storage=new Map([[guestPlaybackKey,JSON.stringify(saved)],[key+'.tab.public','fixture']]);
    const v=visit('reload',{head:true,storage,userAgent:'Firefox/145.0',sharedFailure:'construct'});
    v.window.hauauGuestShellReady();
    assert.equal(v.home.dataset.guestOpening,expected);
    assert.equal(v.videos.length,0);
    assert.equal(v.panel.hidden,true);
    assert.equal(v.img.src,undefined);
    v.ports[0].onmessage({data:{type:'unavailable'}});
    assert.equal(v.home.dataset.guestOpening,undefined);
    assert.equal(v.videos.length,0);
  }
});

test('a cold private Firefox visit uses the dedicated reader when SharedWorker is denied', () => {
  const v=visit('navigate',{sharedFailure:'construct',userAgent:'Firefox/145.0',storage:new Map()});
  v.window.hauauGuestShellReady();
  assert.equal(v.home.dataset.guestOpening,'');
  assert.equal(v.ports.length,1);
  assert.equal(v.ports[0].dedicated,true);
  assert.equal(v.sent.filter(e=>e.type==='open' && e.coldExplore).length,1);
  v.confirm(confirmed);
  assert.equal(v.home.dataset.guestOpening,undefined);
  assert.equal(v.videos.length,1);
});

test('a denied public read releases loading and preserves another account’s legacy checkpoint', () => {
  const legacy=JSON.stringify({...confirmed,account:'previous',media:checkpoint,until:Date.now()+60000});
  const storage=new Map([[key,legacy]]);
  const v=visit('reload',{userAgent:'Firefox/145.0',storage});
  v.window.hauauGuestShellReady();
  assert.equal(v.home.dataset.guestOpening,'');
  v.confirm(confirmed);
  assert.equal(storage.get(key),legacy);
  v.ports[0].onmessage({data:{type:'unavailable'}});
  assert.equal(v.home.dataset.guestOpening,undefined);
  assert.equal(storage.get(key),legacy);
  assert.equal(v.window.hauauGuestInitial(''),'');
});

test('a revocation already queued behind a head grant never creates a decoder', () => {
  const saved={...confirmed,account:null,pivot:'a',until:Date.now()+60000,
    media:{...checkpoint,account:null}};
  const storage=new Map([[guestPlaybackKey,JSON.stringify(saved)],[key+'.tab.public','fixture']]);
  const v=visit('reload',{head:true,storage,userAgent:'Firefox/145.0',sharedFailure:'revokedInHead'});
  assert.equal(v.window.headPorts,1);
  assert.equal(v.sent.filter(e=>e.type==='open').length,1);
  assert.equal(v.videos.length,0);
  assert.equal(v.window.hauauGuestInitial(''),'');
});

test('Firefox without a controller adopts the authorized head request and cancels it on revocation', () => {
  for (const revoked of [false,true]) {
    const video = 'https://firebasestorage.googleapis.com/v0/b/demo.test/o/public.mp4?alt=media';
    const saved={...confirmed,account:null,pivot:'a',until:Date.now()+60000,
      active:{cursor:'',page:{items:[{...row,feedVideoUrl:video}]}},media:{...checkpoint,video,account:null}};
    const storage=new Map([[guestPlaybackKey,JSON.stringify(saved)],[key+'.tab.public','fixture']]);
    const v=visit('reload',{head:true,storage,userAgent:'Firefox/145.0',
      sharedFailure:revoked?'grantedRevoked':'grantedInHead'});
    assert.equal(v.videos.length,1);
    assert.equal(v.window.earlyVideo,v.video);
    assert.equal(v.video.poster,undefined);
    if (revoked) {
      assert.equal(v.video.src,undefined);
      assert.ok(!v.video.isConnected);
    } else {
      assert.equal(v.video.src,video+'#t='+checkpoint.seconds);
      assert.equal(v.video.currentTime,checkpoint.seconds);
      assert.equal(v.video.isConnected,true);
    }
  }
});

test('private Firefox starts its dedicated reader in the head once when SharedWorker is denied', () => {
  const saved={...confirmed,account:null,pivot:'a',until:Date.now()+60000,
    media:{...checkpoint,account:null}};
  const storage=new Map([[guestPlaybackKey,JSON.stringify(saved)],[key+'.tab.public','fixture']]);
  const v=visit('reload',{head:true,storage,userAgent:'Firefox/145.0',sharedFailure:'construct'});
  assert.equal(v.window.headPorts,1);
  v.window.hauauGuestShellReady();
  assert.equal(v.home.dataset.guestOpening,'video');
  assert.equal(v.ports.length,1);
  assert.equal(v.ports[0].dedicated,true);
  assert.equal(v.sent.filter(e=>e.type==='open').length,1);
  assert.equal(v.videos.length,0);
  v.confirm(confirmed);
  assert.equal(v.home.dataset.guestOpening,undefined);
  v.video.onloadedmetadata();
  assert.equal(v.video.currentTime,checkpoint.seconds);
});

test('a late head pong starts no second read and a stale frame never starts a preview', () => {
  for (const reason of ['late','oldEpoch','valid','tooLarge','wrongBuild']) {
    const media={...checkpoint,frameVersion:1,frameEpoch:reason==='oldEpoch'?1:0,account:null,
      build:reason==='wrongBuild'?'unpublished':binding.build,frame:'data:image/jpeg;base64,'+
        (reason==='tooLarge'?'a'.repeat(1536*1024):'YQ==')};
    const entry={...confirmed,account:null,pivot:'a',until:Date.now()+60000,media};
    const storage=new Map([[guestPlaybackKey,JSON.stringify(entry)],[key+'.tab.public','fixture']]);
    const v=visit('reload',{head:true,storage,userAgent:'Firefox/145.0',
      sharedFailure:reason==='late'?'silent':undefined});
    assert.equal(v.window.headPorts,1);
    if (reason==='late') {
      const late=v.ports[0].onmessage;
      assert.equal(v.sent.filter(e=>e.type==='open').length,0);
      const deadline=[...v.timers].find(([,delay])=>delay===300)[0];
      deadline();
      late({data:{type:'pong'}});
      assert.equal(v.ports.length,2);
      assert.equal(v.ports.at(-1).dedicated,true);
    }
    const opened=v.sent.filter(e=>e.type==='open');
    assert.equal(opened.length,1);
    assert.equal(opened[0].reloadClip.frameRevision,undefined,reason);
    assert.equal(v.videos.length,0);
    v.confirm(confirmed);
    v.video.onloadedmetadata();
    assert.equal(v.video.currentTime,checkpoint.seconds);
  }
});

test('Mac Chromium Home waits for the selected photo to decode and drops late results',async()=>{
  const project=binding.options.projectId;
  const account=JSON.stringify({project,uid:'viewer',login:1});
  const name='hauau.playback.v1.'+JSON.stringify([project,'/home',account]);
  const photo='https://example.test/selected.jpg';
  const card={id:row.id,isPublic:true,avatarImageUrl:photo};
  const state={...confirmed,active:{page:{items:[card]}}};
  const media={id:row.id,photos:true,photo,account,revision:state.revision};
  const saved={...state,media,account,until:Date.now()+60000};
  for(const mode of ['same','replaced','failed','otherLogin']){
    let finish,decoded,reads=0;
    const v=visit('reload',{memberHome:true,storage:new Map([[name,JSON.stringify(saved)]]),
      vendor:'Google Inc.',userAgentData:{platform:'macOS',mobile:false,brands:[{brand:'Chromium'}]},
      requestApi:{prototype:{isReloadNavigation:false}},fetchPhoto:async()=>{
        reads++;
        return {ok:true,blob:async()=>new Blob(['selected photo'])};
      }});
    // Each visit has its own Image class. Dimensions and complete can
    // already be set when the detached decoder has not finished yet.
    Object.getPrototypeOf(v.img).decode=function(){
      decoded=this;
      return new Promise((resolve,reject)=>{finish=mode==='failed'?()=>reject(Error('decode')):resolve;});
    };
    v.confirm(state);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(decoded.complete,true);
    assert.equal(v.panel.hidden,true);
    v.confirm(state);
    assert.equal(v.panel.hidden,true);
    if(mode==='replaced')v.confirm({...state,version:3,revision:'10:0',
      active:{page:{items:[{...card,avatarImageUrl:'replacement.jpg'}]}}});
    if(mode==='failed')decoded.naturalWidth=0;
    if(mode==='otherLogin')v.window.hauauAvatarViewer=()=>'other';
    finish();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(reads,1);
    if(mode==='same'){
      assert.equal(v.img,decoded);
      assert.equal(v.panel.hidden,false);
    }else if(mode==='replaced')assert.equal(v.img.src,'replacement.jpg');
    else assert.equal(v.panel.hidden,true);
  }
});

test('Mac Chromium Home chooses one local video position even when metadata arrives late',()=>{
  const account=JSON.stringify({project:binding.options.projectId,uid:'viewer',login:1});
  const name='hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'/home',account]);
  const decoderUrl='blob:https://example.test/clip';
  for(const ignored of [false,true]){
    let now=1010,position=0,loaded;
    const seeks=[];
    const media={...checkpoint,account,decoderUrl,playingAt:1000,rate:1,duration:15};
    const saved={...confirmed,account,until:61000,media};
    const v=visit('reload',{memberHome:true,head:true,storage:new Map([[name,JSON.stringify(saved)]]),
      clock:class extends Date {static now(){return now;}},vendor:'Google Inc.',
      userAgentData:{platform:'macOS',mobile:false,brands:[{brand:'Chromium'}]},
      requestApi:{prototype:{isReloadNavigation:false}},configureVideo(video){
        video.readyState=0;
        video.addEventListener=(type,fn)=>{if(type==='loadedmetadata')loaded=fn;};
        Object.defineProperty(video,'currentTime',{get:()=>position,set:value=>{
          seeks.push(value);
          if(!ignored||video.readyState>0)position=value;
        }});
      }});
    assert.equal(v.video.src,decoderUrl);
    assert.equal(seeks.length,1);
    now+=140;
    v.video.readyState=1;
    loaded();
    assert.equal(seeks.length,ignored?2:1);
    assert.equal(position,seeks[0]);
  }
});

test('warm home decoder seeks once at metadata, using the running clock across a loop', () => {
  const account = 'member', objectUrl = 'blob:https://example.test/clip';
  const media = {...checkpoint, account, playingAt:1000, duration:15, rate:1, seconds:14.98, decoderUrl:objectUrl};
  let now = 1010, seek, privateHome = null;
  const v = {play:async()=>{},addEventListener:(type, fn) => {assert.equal(type,'loadedmetadata'); seek=fn;}};
  const saved = {...confirmed, account, media};
  const ctx = vm.createContext({holdInitialFeed:true, Date:{now:()=>now}, performance:{getEntriesByType:()=>[{type:'reload'}]},
    avatarStartupScope:()=>'/home', privateHomeAvatar:()=>privateHome, avatarPlayback:{login:()=>account,read:()=>saved}, location:{origin:'https://example.test'},
    sessionStorage:{getItem:()=>JSON.stringify(saved)},
    document:{getElementById:()=>({textContent:JSON.stringify(binding)}), createElement:()=>v}});
  const prime = vm.runInContext(homePreload + '\npreloadHomeClip', ctx);
  assert.equal(prime(), undefined);
  ctx.holdInitialFeed = false;
  privateHome = 'private-favorite';
  assert.equal(prime(), undefined);
  privateHome = null;
  ctx.navigator = {vendor:'Apple Computer, Inc.',serviceWorker:{controller:{scriptURL:'https://example.test/hero-media-worker.js'}}};
  ctx.document.baseURI = 'https://example.test/';
  ctx.URL = URL;
  assert.equal(prime(),undefined,'the range player never consumes a warm blob decoder');
  ctx.navigator.serviceWorker.controller = null;
  assert.equal(prime().video, v);
  assert.equal(v.src, undefined, 'the previous worker may have died during reload');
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

for(const engine of ['Safari','Chromium']) test('Mac '+engine+' Home checks startup and Flutter separately, with bounded retries for a black scene',async()=>{
  for (const scene of ['brief','sustained','unreadable','offline','otherLogin','route']) {
    const v=visit('reload',{memberHome:true,storage:new Map(),
      ...(engine==='Safari' ? {vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'} :
        {vendor:'Google Inc.',userAgentData:{platform:'macOS',mobile:false,brands:[{brand:'Chromium'}]},
          requestApi:{prototype:{isReloadNavigation:false}}})});
    v.window.hauauAvatarViewer=()=>v.login;
    let level=0, shown=0, done=0, frame;
    const create=v.document.createElement;
    v.document.createElement=tag=>tag==='canvas' ? {getContext:()=>({
      drawImage(){},getImageData(){
        if(scene==='unreadable')throw Error('SecurityError');
        return {data:[level,level,level,255]};
      }
    })} : create(tag);
    v.window.hauauHeroMedia={watch(){},localRanges:()=>engine==='Safari',reveal(){shown++;}};
    v.confirm(confirmed);
    const video=v.video;
    video.onplaying();
    await new Promise(resolve=>setImmediate(resolve));
    if(scene!=='unreadable'){
      assert.equal(shown,0);
      if(scene==='brief') level=110;
      const retry=[...v.timers].find(([,ms])=>ms===50)?.[0];
      assert.ok(retry);
      if(scene==='offline'){
        v.events.offline();
        assert.equal(v.timers.has(retry),false);
        continue;
      }
      if(scene==='otherLogin'||scene==='route'){
        if(scene==='route')v.location.hash='#/avatar-list';
        else v.window.hauauAvatarViewer=()=>'other';
        level=110;
        retry();
        await new Promise(resolve=>setImmediate(resolve));
        assert.equal(shown,0);
        continue;
      }
      for(let i=0;i<3 && !shown;i++){
        const timer=[...v.timers].find(([,ms])=>ms===50)?.[0];
        if(!timer)break;
        v.timers.delete(timer);
        timer();
        await new Promise(resolve=>setImmediate(resolve));
      }
    }
    assert.ok(shown,scene);
    level=0;
    Object.assign(v.home,{isConnected:true,contains:()=>false});
    Object.assign(video,{addEventListener(){},removeEventListener(){},
      requestVideoFrameCallback(fn){frame=fn;return 1;},cancelVideoFrameCallback(){}});
    v.window.hauauGuestWaitForVideo(row.feedVideoUrl,()=>done++);
    frame();
    if(scene!=='unreadable'){
      assert.equal(done,0);
      level=160;
      frame();
    }
    assert.equal(done,1);
    assert.equal(v.videos.length,1);
  }
});

test('Mac Safari Home retains one live public MOV poster across reloads, independent of the departing time',()=>{
  const storage=new Map(), browser={memberHome:true,storage,
    vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'};
  const page=publicWindow('A'),card=page.active.page.items[0];
  card.mediaVersion='m1';
  card.feedVideoUrl='https://example.test/clip.MOV';
  const image='data:image/jpeg;base64,YQ==';
  let captures=0, presented;
  const v=visit('reload',{...browser,configureVideo(video){
    video.videoWidth=1080;
    video.videoHeight=1920;
    video.requestVideoFrameCallback=fn=>{presented=fn;return 1;};
  }});
  const create=v.document.createElement;
  v.document.createElement=tag=>tag==='canvas' ? {getContext:()=>({
    drawImage(){},getImageData(){return {data:[120,100,80,255]};}
  }),toDataURL(type,quality){
    assert.deepEqual([this.width,this.height,type,quality],[900,1600,'image/jpeg',.92]);
    captures++;
    return image;
  }}:create(tag);
  v.window.hauauAvatarViewer=()=>v.login;
  v.confirm(page);
  v.window.hauauGuestMedia(card.id,null,card.feedVideoUrl,false,'/home');
  v.video.currentTime=.5;
  v.video.onplaying();
  presented();
  const key='hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'/home',v.login]);
  assert.equal(JSON.parse(storage.get(key)).media.frame,image);
  assert.notEqual(v.video.poster,image,'saving a reload still must not change the playing surface');
  v.video.currentTime=7;
  v.video.onplaying();
  v.window.hauauMarkVisibleHomePage('hauau.home.private.'+v.login,card.id);
  assert.equal(JSON.parse(storage.get(key)).media.frame,image);
  v.events.pagehide({persisted:false});
  const saved=JSON.parse(storage.get(key));
  assert.equal(captures,1);
  assert.equal(saved.media.seconds,7);
  assert.equal(saved.media.frame,image);
  for(const change of ['none','version','epoch','private','revision','source','poster']) {
    const copy=new Map(storage);
    const next=visit('reload',{...browser,storage:copy,configureVideo(video){video.readyState=0;}});
    const sent=next.sent.find(m=>m.type==='open');
    assert.equal(sent.saved.media.frame,undefined);
    assert.equal(sent.reloadClip.frameRevision,page.revision);
    assert.notEqual(next.img.src,image);
    const fresh=structuredClone(page),live=fresh.active.page.items[0];
    if(change==='version')live.mediaVersion='m2';
    if(change==='epoch')live.publicationEpoch=1;
    if(change==='private')live.isPublic=false;
    if(change==='revision')fresh.revision='99:1';
    if(change==='source')live.feedVideoUrl+='?new';
    if(change==='poster')live.feedVideoPoster={source:live.feedVideoUrl,url:'https://example.test/poster.jpg'};
    next.confirm({...fresh,pendingVideoClip:true});
    assert.equal(next.img.src===image && !next.panel.hidden,change==='none',change);
    if(change==='poster')assert.equal(next.img.src,live.feedVideoPoster.url);
    next.confirm(fresh);
    assert.equal(next.video?.poster===image,change==='none',change);
    if(change==='none'){
      next.events.pagehide({persisted:false});
      assert.equal(JSON.parse(copy.get(key)).media.frame,image);
    }
  }
});

test('a black startup frame cannot prevent poster capture at the Mac Safari Flutter handoff',()=>{
  const storage=new Map();
  const v=visit('reload',{memberHome:true,storage,
    vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'});
  const page=publicWindow('A'),card=page.active.page.items[0];
  card.mediaVersion='m1';
  v.window.hauauAvatarViewer=()=>v.login;
  const create=v.document.createElement;
  let level=0,frame,done=0;
  v.document.createElement=tag=>tag==='canvas' ? {getContext:()=>({
    drawImage(){},getImageData(){return {data:[level,level,level,255]};}
  }),toDataURL:()=>'data:image/jpeg;base64,YQ=='}:create(tag);
  v.confirm(page);
  const video=v.video;
  video.onplaying();
  const key='hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'/home',v.login]);
  assert.equal(JSON.parse(storage.get(key)).media.frame,undefined);
  Object.assign(v.home,{isConnected:true,contains:()=>false});
  Object.assign(video,{addEventListener(){},removeEventListener(){},
    requestVideoFrameCallback(fn){frame=fn;return 1;},cancelVideoFrameCallback(){}});
  v.window.hauauGuestWaitForVideo(card.feedVideoUrl,()=>done++);
  level=140;
  frame();
  assert.equal(done,1);
  assert.equal(JSON.parse(storage.get(key)).media.frame,'data:image/jpeg;base64,YQ==');
});

test('Mac Safari Home keeps the departing time and ignores even a matching legacy still',()=>{
  const storage=new Map(), browser={memberHome:true,storage,
    vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'};
  const v=visit('reload',browser),page=publicWindow('A'),card=page.active.page.items[0];
  card.mediaVersion='m1';
  v.window.hauauAvatarViewer=()=>v.login;
  v.confirm(page);
  v.dismissHome();
  const video=v.video, image='data:image/jpeg;base64,YQ==';
  Object.assign(video,{videoWidth:360,videoHeight:640,parentElement:{firstElementChild:video},
    paused:false,currentTime:1.75,closest:()=>null,after(frame){frame.parentElement=this.parentElement;}});
  const create=v.document.createElement, captured=[];
  v.document.createElement=tag=>tag==='canvas' ? {style:{},remove(){},getContext:()=>({
    drawImage(source){captured.push(source.currentTime);}
  }),toDataURL:()=>image} : create(tag);
  v.window.hauauGuestMedia(card.id,null,card.feedVideoUrl,false,'/home');
  v.events.beforeunload({});
  // Playback can continue while the incoming document loads.
  video.currentTime=1.94;
  v.events.pagehide({persisted:false});
  assert.deepEqual(captured,[1.75],'only the outgoing document keeps its transient backing layer');
  const name='hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'/home',v.login]);
  const saved=JSON.parse(storage.get(name));
  assert.equal(saved.media.frame,undefined);
  assert.equal(saved.media.seconds,1.94);
  Object.assign(saved.media,{frame:image,frameSeconds:1.94,frameMediaVersion:'m1',
    frameVersion:1,frameEpoch:card.publicationEpoch ?? 0,build:binding.build});
  storage.set(name,JSON.stringify(saved));
  for(const change of ['none','version','epoch','private','revision']){
    const next=visit('reload',{...browser,storage:new Map(storage),configureVideo(video){video.readyState=0;}});
    assert.notEqual(next.img.src,image);
    const fresh=structuredClone(page),live=fresh.active.page.items[0];
    if(change==='version')live.mediaVersion='m2';
    if(change==='epoch')live.publicationEpoch=1;
    if(change==='private')live.isPublic=false;
    if(change==='revision')fresh.revision='99:1';
    next.confirm(fresh);
    assert.notEqual(next.img.src,image,change);
    assert.equal(next.images.some(img=>img.src===image),false,change);
    assert.equal(next.video?.poster,undefined);
  }
});

test('Mac Safari Home never serializes a video still on pagehide, even during startup',()=>{
  for(const change of ['hidden','no-beforeunload','private','reader-private','photo','seeking','bfcache','account',
      'startup','startup-hidden','startup-wrong-card','startup-private','startup-handoff','startup-paused','startup-version']){
    const storage=new Map(), browser={memberHome:true,storage,
      vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'};
    const v=visit('reload',browser), page=publicWindow('A'), card=page.active.page.items[0];
    v.window.hauauAvatarViewer=()=>v.login;
    v.confirm(page);
    const video=v.video, image='data:image/jpeg;base64,YQ==';
    Object.assign(video,{videoWidth:360,videoHeight:640,paused:false,currentTime:1.75});
    if(change.startsWith('startup')){
      video.parentElement=v.panel;
      if(change==='startup-hidden')v.panel.hidden=true;
      if(change==='startup-wrong-card')v.home.dataset.publicAvatar='other';
      if(change==='startup-private')v.window.privateHomeAvatar=()=> 'other';
      if(change==='startup-handoff')v.home.dataset.handoff='';
      if(change==='startup-paused')video.paused=true;
      if(change==='startup-version')card.mediaVersion='changed';
    }else{
      v.dismissHome();
      Object.assign(video,{parentElement:{firstElementChild:video},closest:()=>null,
        after(frame){frame.parentElement=this.parentElement;}});
    }
    const create=v.document.createElement, captured=[];
    v.document.createElement=tag=>tag==='canvas' ? {style:{},remove(){},getContext:()=>({
      drawImage(source){captured.push(source.currentTime);}
    }),toDataURL:()=>image} : create(tag);
    if(!change.startsWith('startup'))v.window.hauauGuestMedia(card.id,null,card.feedVideoUrl,false,'/home');
    v.document.hidden=true;
    v.events.visibilitychange();
    assert.deepEqual(captured,[],'tab switch alone');
    if(change==='hidden')v.events.beforeunload({});
    if(change==='private')v.window.privateHomeAvatar=()=> 'other';
    if(change==='reader-private')v.window.hauauBindHomeReloadPage(()=>'',()=>null);
    if(change==='photo')v.window.hauauGuestMedia(card.id,'photo',card.feedVideoUrl,true,'/home');
    if(change==='seeking')video.seeking=true;
    if(change==='account')v.window.hauauAvatarViewer=()=> 'other';
    v.events.pagehide({persisted:change==='bfcache'});
    assert.deepEqual(captured,[],change);
    const name='hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'/home',v.login]);
    const media=JSON.parse(storage.get(name)||'{}').media;
    assert.equal(media?.frame,undefined,change);
    if(['hidden','no-beforeunload','startup'].includes(change)) assert.equal(media.seconds,1.75,change);
  }
});

test('Mac Safari Home resumes the same public decoder time without saving or restoring a still', () => {
  const storage = new Map(), browser = {memberHome:true,storage,
    vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'};
  const v = visit('reload',browser);
  v.confirm(confirmed);
  v.video.currentTime = 2.5;
  v.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,'/home');
  v.events.pagehide({persisted:false});
  const name = 'hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'/home',v.login]);
  const saved = JSON.parse(storage.get(name));
  assert.equal(saved.media.seconds,2.5);
  assert.equal(saved.media.frame,undefined);
  Object.assign(saved.media,{frame:'data:image/jpeg;base64,YQ==',frameVersion:1,
    frameSeconds:2.5,frameEpoch:row.publicationEpoch ?? 0,build:binding.build});
  storage.set(name,JSON.stringify(saved));
  const next = visit('reload',{...browser,configureVideo(video){video.readyState=0;}});
  assert.equal(next.sent.find(m=>m.type==='open').reloadClip?.frameRevision,undefined);
  next.confirm(confirmed);
  assert.equal(next.videos.length,1);
  assert.equal(next.video.src,row.feedVideoUrl,'the saved time is applied once at metadata, without a #t= fragment');
  next.video.onloadedmetadata();
  assert.equal(next.video.currentTime,2.5);
  assert.equal(next.video.poster,undefined);
  assert.equal(next.images.some(img=>img.src===saved.media.frame),false);
  assert.notEqual(next.img.src,saved.media.frame);
});

test('only Safari member Home can show a confirmed frame on reload, Firefox restores the video directly', () => {
  for (const firefox of [false,true]) for (const memberHome of [true,false]) {
    const storage = new Map(), scope = memberHome ? '/home' : '';
    const browser = firefox ? {userAgent:'Mozilla/5.0 Gecko/20100101 Firefox/145.0'} : {vendor:'Apple Computer, Inc.'};
    const v = visit('reload',{memberHome,storage,...browser});
    const rangeMedia = {localRanges:()=>!firefox,watch(){},reveal(){}};
    v.window.hauauHeroMedia=rangeMedia;
    v.confirm(confirmed);
    v.video.currentTime=2.5;
    v.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,scope);
    v.events.pagehide({persisted:false});
    const name='hauau.playback.v1.'+JSON.stringify([binding.options.projectId,scope,memberHome?v.login:null]);
    const saved=JSON.parse(storage.get(name));
    assert.equal(!!saved.media.frame,memberHome);
    assert.equal(saved.media.seconds,2.5);
    // Even a previous build's valid JPEG must never replace a guest video.
    if (!memberHome) Object.assign(saved.media,{frame:'data:image/jpeg;base64,YQ==',
      frameVersion:1,frameEpoch:0,build:binding.build});
    for (const reason of ['same','source','revision','login','build','photo','private','html']) {
      const card = {...row}, entry = structuredClone(saved);
      if (reason==='login') entry.media.account='another';
      if (reason==='build') entry.media.build='another';
      if (reason==='photo') entry.media.photos=true;
      if (reason==='html') entry.media.frame='data:text/html;base64,YQ==';
      if (reason==='source') card.feedVideoUrl+='?new';
      if (reason==='private') card.isPublic=false;
      const frames=[];
      const next = visit('reload',{memberHome,...browser,storage:new Map([[name,JSON.stringify(entry)]]),
        configureVideo(video){video.readyState=0;video.requestVideoFrameCallback=fn=>frames.push(fn);}});
      let revealed = 0;
      next.window.hauauHeroMedia={...rangeMedia,reveal(){revealed++;}};
      assert.equal(next.videos.length,0);
      assert.notEqual(next.img.src,saved.media.frame,'no unconfirmed image in the panel');
      const decoded = next.images.find(img=>img.src===saved.media.frame);
      if (!memberHome || firefox) {
        assert.equal(decoded,undefined);
        assert.equal(next.sent.find(m=>m.type==='open').reloadClip?.frameRevision,undefined);
        next.confirm({...confirmed,revision:reason==='revision'?'99:0':confirmed.revision,active:{page:{items:[card]}}});
        assert.equal(next.video?.poster,undefined);
        assert.notEqual(next.img.src,saved.media.frame);
        if (reason==='same') {
          assert.equal(next.videos.length,1);
          next.video.onloadedmetadata();
          assert.equal(next.video.currentTime,2.5);
          assert.equal(next.img.hidden,true);
        }
        continue;
      }
      if (reason==='same') {
        const opening=next.sent.find(m=>m.type==='open');
        assert.equal(opening.reloadClip.frameRevision,confirmed.revision);
        assert.equal(opening.saved.media.frame,undefined);
        decoded.complete=false;
        next.confirm({...confirmed,pendingVideoClip:true});
        assert.equal(revealed,0);
        decoded.complete=true;
        decoded.onload();
        assert.ok(revealed);
        assert.equal(next.img.hidden,false);
        assert.equal(next.img.src,saved.media.frame);
        assert.equal(next.videos.length,0,'no competing network decoder while IndexedDB is reading');
        assert.equal(next.window.hauauGuestInitial(scope),'');
        Object.assign(next.home.dataset,{mediaChoice:'photos',mediaAvatar:row.id,mediaRevision:confirmed.revision});
        next.window.hauauGuestShellReady();
        assert.equal(next.panel.hidden,false,'an early photo tap keeps the outgoing frame');
        assert.equal(next.videos.length,0);
        delete next.home.dataset.mediaChoice;
      }
      next.confirm({...confirmed,revision:reason==='revision'?'99:0':confirmed.revision,active:{page:{items:[card]}}});
      assert.equal(next.video?.poster,reason==='same'?saved.media.frame:undefined,reason);
      assert.equal(next.img.src===saved.media.frame && !next.img.hidden,reason==='same',reason);
      if (reason==='same') {
        assert.ok(revealed,'release paint with the confirmed image while the decoder is still seeking');
        assert.equal(next.img,decoded,'use the image decoded in parallel with the directory check');
        next.video.readyState=3;
        next.video.onplaying();
        assert.equal(next.img.hidden,false,'playing alone is not a presented frame');
        const slot = {};
        next.video.parentNode = slot;
        next.video.isConnected = false;
        next.confirm(confirmed);
        assert.equal(next.video.parentNode,slot);
        assert.equal(next.img.hidden,false,'the replacement slot has no pixels during remount');
        assert.equal(next.panel.hidden,false,'controls and reload frame stay together');
        next.video.isConnected = true;
        next.video.parentNode = next.panel;
        for (const frame of frames.splice(0)) frame();
        next.confirm(confirmed);
        assert.equal(next.img.hidden,false,'a frame in the old panel cannot confirm the Flutter slot');
        assert.equal(next.img.dataset.videoFrame,'reload');
        assert.equal(next.img.src,saved.media.frame);
        assert.ok(html.includes('[data-guest-preview]:has(> img[data-video-frame="reload"]) { isolation:isolate; }'));
        assert.ok(html.includes('img[data-video-frame="reload"] { z-index:-1; }'));
        next.video.readyState=0;
        next.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,scope);
        next.events.pagehide({persisted:false});
        assert.equal(JSON.parse(next.saved.get(name)).media.frame,saved.media.frame);
      }
    }
  }
});

test('Safari carries the guest position and member Home frame across releases only after confirmation', () => {
  const vendor = 'Apple Computer, Inc.';
  // Decodable 16 × 16 JPEG, independent of the canvas stub.
  const frame = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYyLjExLjEwMAD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABMAAEBAAAAAAAAAAAAAAAAAAAABwEBAQAAAAAAAAAAAAAAAAAABQcQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCAAQABADASIAAhEAAxEA/9oADAMBAAIRAxEAPwCOAL+Kf//Z';
  const previous = 'release-4045213398';
  const card = {...row,publicationEpoch:7};
  const page = {...confirmed,active:{cursor:'',page:{items:[card]}}};
  for (const memberHome of [false,true]) {
    const scope = memberHome ? '/home' : '';
    const account = memberHome ? JSON.stringify({project:binding.options.projectId,uid:'viewer',login:1}) : null;
    const name = 'hauau.playback.v1.'+JSON.stringify([binding.options.projectId,scope,account]);
    const options = {vendor,memberHome,build:'release-4045213399',configureVideo(video){video.readyState=0;}};
    for (const reason of ['same','account','selected','oldPrivate','revoked','source','revision','epoch','expired',
        'photo','format','schema','oversize','chrome']) {
      const entry = structuredClone({...page,account,until:Date.now()+60000,
        media:{...checkpoint,frame,build:previous,account}});
      const live = structuredClone(page);
      if (reason==='account') entry.media.account='another';
      if (reason==='selected') entry.selected='other';
      if (reason==='oldPrivate') entry.active.page.items[0].isPublic=false;
      if (reason==='revoked') live.active.page.items[0].isPublic=false;
      if (reason==='source') live.active.page.items[0].feedVideoUrl+='?v=2';
      if (reason==='revision') live.revision='10:0';
      if (reason==='epoch') live.active.page.items[0].publicationEpoch++;
      if (reason==='expired') entry.until=Date.now()-1;
      if (reason==='photo') entry.media.photos=true;
      if (reason==='format') entry.media.frame='data:image/webp;base64,YQ==';
      if (reason==='schema') entry.media.frameVersion=99;
      if (reason==='oversize') entry.media.frame='data:image/jpeg;base64,'+'A'.repeat(96000);
      const storage = new Map([[name,JSON.stringify(entry)]]);
      const next = visit('reload',{...options,storage,vendor:reason==='chrome'?'Google Inc.':vendor});
      assert.equal(next.videos.length,0);
      assert.notEqual(next.img.src,entry.media.frame);
      if (!memberHome) {
        next.confirm(live);
        assert.equal(next.video?.poster,undefined);
        assert.notEqual(next.img.src,frame);
        if (reason==='same') {
          next.video.onloadedmetadata();
          assert.equal(next.video.currentTime,checkpoint.seconds);
          next.events.pagehide({persisted:false});
          const again=visit('reload',{...options,storage,build:'release-4045213400'});
          again.confirm(page);
          assert.equal(again.video.poster,undefined);
          again.video.onloadedmetadata();
          assert.equal(again.video.currentTime,checkpoint.seconds);
        }
        continue;
      }
      if (reason==='same') {
        assert.equal(next.sent.find(m=>m.type==='open').reloadClip.frameRevision,page.revision);
        if (memberHome) next.confirm({...live,pendingVideoClip:true});
        else next.confirm(live);
        assert.equal(next.img.src,frame);
        assert.equal(next.img.hidden,false);
        assert.equal(next.videos.length,memberHome?0:1);
      }
      next.confirm(live);
      assert.equal(next.video?.poster,reason==='same'?frame:undefined,reason);
      assert.equal(next.img.src===entry.media.frame && !next.img.hidden,reason==='same',reason);
      if (reason!=='same') continue;
      assert.equal(next.videos.length,1);
      next.video.onloadedmetadata();
      assert.equal(next.video.currentTime,checkpoint.seconds);
      next.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,scope);
      next.events.pagehide({persisted:false});
      const saved = JSON.parse(storage.get(name)).media;
      assert.equal(saved.frame,frame);
      assert.equal(saved.frameEpoch,7);
      assert.equal(saved.frameVersion,1);
      const again = visit('reload',{...options,storage,build:'release-4045213400'});
      again.confirm(page);
      assert.equal(again.video.poster,frame);
      assert.equal(again.videos.length,1);
      assert.ok(again.window.hauauGuestInitial(scope),'ready before the late hint');
      // A warm worker can emit its startup hint late when swiping back.
      again.confirm({...page,pendingVideoClip:true});
      assert.ok(again.window.hauauGuestInitial(scope),'a late loading hint must not replace the ready page');
    }
  }
});

test('a broken JPEG on upgrade cannot hold the player or reset its position', async () => {
  const name = 'hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'',null]);
  const media = {...checkpoint,build:'release-4045213398',account:null,frame:'data:image/jpeg;base64,/9j/2Q=='};
  for (const early of [false,true]) {
    const saved = {...confirmed,media,account:null,until:Date.now()+60000};
    const next = visit('reload',{vendor:'Apple Computer, Inc.',build:'release-4045213399',
      storage:new Map([[name,JSON.stringify(saved)]]),configureVideo(video){video.readyState=0;}});
    if (early) next.confirm({...confirmed,pendingVideoClip:true});
    else next.confirm(confirmed);
    await new Promise(resolve=>setImmediate(resolve));
    next.confirm(confirmed);
    assert.equal(next.videos.length,1);
    assert.equal(next.video.poster,undefined);
    assert.equal(next.img.hidden,true);
    next.video.onloadedmetadata();
    assert.equal(next.video.currentTime,checkpoint.seconds);
    assert.ok(next.window.hauauGuestInitial(''));
  }
});

test('a photo tap and immediate reload before local video bytes arrive preserve the paused position', () => {
  const options={memberHome:true,storage:new Map(),vendor:'Apple Computer, Inc.'};
  const first=visit('reload',options);
  first.confirm(confirmed);
  first.video.currentTime=4.25;
  first.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,'/home');
  first.events.pagehide({persisted:false});
  const next=visit('reload',options);
  next.confirm({...confirmed,pendingVideoClip:true});
  Object.assign(next.home.dataset,{mediaChoice:'photos',mediaAvatar:row.id,mediaRevision:confirmed.revision});
  next.window.hauauGuestShellReady();
  next.events.pagehide({persisted:false});
  const name='hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'/home',first.login]);
  const saved=JSON.parse(options.storage.get(name));
  assert.equal(saved.media.photos,true);
  assert.deepEqual(saved.media.pausedClip,{url:row.feedVideoUrl,seconds:4.25});
});

test('a WebKit seek at pagehide keeps the playhead without replaying an unrelated still', () => {
  for (const memberHome of [true,false]) {
    const storage = new Map(), scope = memberHome ? '/home' : '';
    const v = visit('reload',{memberHome,storage});
    v.window.hauauHeroMedia={localRanges:()=>true,watch(){},reveal(){}};
    const create = v.document.createElement;
    let captures=0;
    v.document.createElement = tag => {
      if (tag !== 'canvas') return create(tag);
      return {getContext:()=>({drawImage(){}}),toDataURL(type) {
        assert.equal(type,'image/jpeg');
        captures++;
        return 'data:image/jpeg;base64,YQ==';
      }};
    };
    v.confirm(confirmed);
    v.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,scope);
    v.video.currentTime=1.5;
    v.video.onplaying();
    v.video.onplaying();
    assert.equal(captures,memberHome?1:0);
    v.video.seeking=true;
    v.video.currentTime=2.3;
    v.events.pagehide({persisted:false});
    const name='hauau.playback.v1.'+JSON.stringify([binding.options.projectId,scope,memberHome?v.login:null]);
    const saved=JSON.parse(storage.get(name)).media;
    assert.equal(saved.frame,undefined);
    assert.equal(saved.seconds,2.3);
    assert.equal(captures,memberHome?1:0);
  }
});

test('guest refresh after decoder suspension remembers progress without replaying the first picture', () => {
  for (const browser of [{vendor:'Apple Computer, Inc.'},{userAgent:'Firefox/145.0'}]) {
    const storage=new Map(), first=visit('reload',{storage,...browser});
    first.confirm(confirmed);
    first.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,'');
    first.video.currentTime=1.5;
    first.video.onplaying();
    first.video.currentTime=8.75;
    first.video.ontimeupdate();
    first.video.readyState=0;
    first.video.currentTime=0;
    first.events.pagehide({persisted:false});
    const media=JSON.parse(storage.get(guestPlaybackKey)).media;
    assert.equal(media.seconds,8.75);
    assert.equal(media.frame,undefined);
    const next=visit('reload',{storage,...browser});
    next.confirm(confirmed);
    next.video.onloadedmetadata();
    assert.equal(next.video.currentTime,8.75);
    assert.equal(next.video.poster,undefined);
  }
});

test('the last outgoing member Home layer supersedes the first backup and is released on hidden', () => {
  const storage=new Map();
  const v=visit('reload',{memberHome:true,storage,vendor:'Apple Computer, Inc.'});
  v.confirm(confirmed);
  v.dismissHome();
  const video=v.video, create=v.document.createElement;
  let layer;
  video.parentElement={firstElementChild:video};
  video.closest=()=>null;
  video.after=canvas=>{canvas.parentElement=video.parentElement;layer=canvas;};
  v.document.createElement=tag=>tag!=='canvas'?create(tag):{
    style:{},remove(){this.removed=true;},
    getContext(){return {drawImage:source=>{this.time=source.currentTime;}};},
    toDataURL(){return this.time===8?'data:image/jpeg;base64,OA==':'data:image/jpeg;base64,MQ==';}
  };
  video.paused=false;
  video.currentTime=1;
  v.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,'/home');
  video.onplaying();
  video.currentTime=8;
  v.events.beforeunload({});
  video.readyState=1;
  v.document.hidden=true;
  v.events.pagehide({persisted:false});
  const media=JSON.parse(storage.get('hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'/home',v.login]))).media;
  assert.equal(media.seconds,8);
  assert.equal(media.frame,'data:image/jpeg;base64,OA==');
  assert.equal(layer.width+layer.height,0);
  assert.ok(layer.removed);
});

test('WebKit keeps the presented video resolution before pagehide and survives decoder suspension', () => {
  for (const memberHome of [true,false]) {
    const storage = new Map(), scope = memberHome ? '/home' : '';
    const frames = [];
    const v = visit('reload',{memberHome,storage,
      configureVideo(video){video.requestVideoFrameCallback = fn => frames.push(fn);}});
    v.window.hauauHeroMedia={localRanges:()=>true,watch(){},reveal(){}};
    const create = v.document.createElement;
    const sizes = [];
    const full = 'data:image/jpeg;base64,'+'a'.repeat(250000);
    v.document.createElement = tag => tag !== 'canvas' ? create(tag) : {
      getContext:()=>({drawImage(){}}),
      toDataURL(type,quality) {
        sizes.push([this.width,this.height,type,quality]);
        return full;
      }
    };
    v.confirm(confirmed);
    v.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,scope);
    v.video.videoWidth=1080;
    v.video.videoHeight=1920;
    v.video.currentTime=1.5;
    const name='hauau.playback.v1.'+JSON.stringify([binding.options.projectId,scope,memberHome?v.login:null]);
    v.video.onplaying({type:'playing'});
    assert.equal(sizes.length,0);
    frames.shift()();
    assert.deepEqual(sizes,memberHome?[[1080,1920,'image/jpeg',.96]]:[]);
    assert.equal(JSON.parse(storage.get(name)).media.frame,memberHome?full:undefined);
    v.video.readyState=1;
    v.events.pagehide({persisted:false});
    const restored=JSON.parse(storage.get(name)).media;
    assert.equal(restored.frame,memberHome?full:undefined);
    assert.equal(restored.seconds,1.5);
  }
});

test('WebKit captures a playing decoder after a startup seek without waiting for another playing event', () => {
  for (const memberHome of [true,false]) {
    for (const ready of ['onseeked','onloadeddata']) {
      const storage=new Map(), frames=[], scope=memberHome?'/home':'';
      const v=visit('reload',{memberHome,storage,configureVideo(video){
        video.requestVideoFrameCallback=fn=>frames.push(fn);
      }});
      v.window.hauauHeroMedia={localRanges:()=>true,watch(){},reveal(){}};
      v.confirm(confirmed);
      v.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,scope);
      const name='hauau.playback.v1.'+JSON.stringify([binding.options.projectId,scope,memberHome?v.login:null]);
      v.video.currentTime=2;
      v.video.seeking=true;
      v.video.onplaying({type:'playing'});
      v.video.seeking=false;
      v.video[ready]({type:ready.slice(2)});
      assert.equal(frames.length,1,ready);
      frames.shift()();
      v.video.readyState=1;
      v.events.pagehide({persisted:false});
      const stored=JSON.parse(storage.get(name)).media;
      assert.equal(!!stored.frame,memberHome);
      assert.equal(stored.seconds,2);
    }
  }
});

for (const late of [false,true]) test('WebKit adopts a playing neighbor without restart, late media = '+late, () => {
  const second={...row,id:'second',feedVideoUrl:'https://example.test/second.mp4'};
  const page={items:[row,second]}, storage=new Map(), frames=[];
  const v=visit('navigate',{storage,configureVideo(video){
    video.requestVideoFrameCallback=fn=>{if(video.dataset.avatar===second.id)frames.push(fn);};
  }});
  v.window.hauauHeroMedia={localRanges:()=>true,watch(){},reveal(){}};
  const select=selected=>v.confirm({...confirmed,selected,active:{page}});
  select(row.id);
  v.dismissHome();
  const release=v.window.hauauPrepareUpcomingVideo(second.id,second.feedVideoUrl);
  const video=v.window.hauauGuestReloadPlayer(second.id,second.feedVideoUrl);
  const layers=[];
  const create=v.document.createElement;
  v.document.createElement=tag=>tag==='canvas' ?
    {...create(tag),style:{},remove(){}} : create(tag);
  video.parentNode=video.parentElement={firstElementChild:video};
  video.after=element=>{element.parentElement=video.parentNode;layers.push(element);};
  video.closest=()=>null;
  video.isConnected=true;
  video.currentTime=1.2;
  video.play();
  video.play=()=>assert.fail('restarted');
  const notify=card=>v.window.hauauGuestMedia(card.id,null,card.feedVideoUrl,false,'');
  notify(late ? row : second);
  select(second.id);
  if(late) {
    assert.equal(layers.length,0);
    notify(second);
  }
  assert.equal(layers.length,0);
  release();
  assert.equal(frames.length,1);
  frames.shift()();
  const saved=JSON.parse(storage.get(guestPlaybackKey)).media;
  assert.equal(saved.id,second.id);
  assert.equal(saved.seconds,1.2);
  assert.equal(saved.frame,undefined);
});

test('playback preserves every preview byte across tabs without repeating images for position updates', () => {
  const session=new Map(), durable=new Map(), writes=[];
  let serial=0;
  const storage = map => ({
    setItem(k,v) {
      if(map===durable) writes.push({old:map.get(k)||'',value:v});
      map.set(k,v);
    },
    getItem:k=>map.get(k)??null,removeItem:k=>map.delete(k)
  });
  const playback=vm.runInNewContext(cache+';avatarPlayback',{
    sessionStorage:storage(session),localStorage:storage(durable),crypto:{randomUUID:()=>String(++serial)}
  });
  const large = 'data:image/png;base64,'+'a'.repeat(473000);
  const small = 'data:image/jpeg;base64,'+'b'.repeat(18000);
  const thumb = {url:'https://example.test/a.jpg',revision:confirmed.revision,frame:large};
  const railPortrait = {...thumb,frame:small,id:row.id};
  const galleryThumb = {...thumb,frame:small,id:row.id};
  const project=binding.options.projectId;
  for (const [scope,account] of [['',null],['/home','signed'],[row.id,'signed']]) {
    for (let seconds=1;seconds<=6;seconds++) {
      playback.write(project,scope,account,{...confirmed,thumb,railPortrait,galleryThumb,
        neighborPortraits:{items:[railPortrait]},media:{...checkpoint,seconds,frame:large}});
      const current=playback.read(binding,scope,account);
      assert.equal(current.media.frame,large);
      assert.equal(current.thumb.frame,large);
      assert.equal(current.galleryThumb.frame,small);
      assert.equal(current.railPortrait.frame,small);
      const {old,value}=writes.at(-1);
      const stored=JSON.parse(value);
      assert.equal(stored.media.seconds,seconds);
      assert.equal(stored.media.frame,undefined);
      assert.equal(stored.neighborPortraits,undefined);
      if (seconds===1) assert.equal(stored.thumb.frame,large);
      else assert.ok(old.length+value.length<1024);
    }
    session.clear();
    const restored=playback.read(binding,scope,account);
    assert.equal(restored.media.seconds,6);
    assert.equal(restored.thumb.frame,large);
    assert.equal(restored.railPortrait.frame,small);
    assert.equal(restored.galleryThumb.frame,small);
    assert.equal(playback.read(binding,scope,'unrelated'),undefined);
    const progressKey=[...durable.keys()].find(k=>k.startsWith(playback.key(project,scope,account)+'.progress'));
    const late=durable.get(progressKey);
    playback.write(project,scope,account,{...confirmed,revision:'changed',thumb,media:{...checkpoint,seconds:0}});
    playback.write(project,scope,account,{...confirmed,revision:'changed',thumb,media:{...checkpoint,seconds:7}});
    durable.set(progressKey,late);
    session.clear();
    assert.equal(playback.read(binding,scope,account).media.seconds,7);
    playback.write(project,scope,account,{...confirmed,thumb:{...thumb,frame:small}});
    assert.equal(JSON.parse(writes.at(-1).value).thumb.frame,small);
  }
});

test('portrait encoding stays unchanged for JPEG and transparent images on WebKit and Chrome', async () => {
  for (const [type,vendor,expected] of [
    ['image/jpeg','Apple Computer, Inc.','image/webp'],
    ['image/png','Apple Computer, Inc.','image/webp'],
    ['image/jpeg','Google Inc.','image/webp']
  ]) {
    const v=visit('reload',{vendor,storage:new Map()});
    const create=v.document.createElement;
    const formats=[];
    v.document.createElement=tag=>tag!=='canvas'?create(tag):{
      getContext:()=>({drawImage(){}}),
      toDataURL(format){formats.push(format);return 'data:'+format+';base64,YQ==';}
    };
    const url = 'https://example.test/portrait';
    v.confirm({...confirmed,photo:url,blob:new Blob(['image'],{type})});
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(formats,[expected]);
    assert.equal(JSON.parse(v.saved.get(guestPlaybackKey)).thumb.frame,'data:'+expected+';base64,YQ==');
    v.events.pagehide({persisted:true});
  }
});

test('a failed persistent checkpoint does not erase the valid WebKit session frame', () => {
  const session=new Map(), name='hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'',null]);
  const context=vm.createContext({
    sessionStorage:{setItem:(k,v)=>session.set(k,v)},
    localStorage:{setItem(){throw Error('quota');}}
  });
  const write=vm.runInContext(cache+';avatarPlayback.write',context);
  const frame='data:image/jpeg;base64,YQ==';
  write(binding.options.projectId,'',null,{...confirmed,media:{...checkpoint,frame}});
  assert.equal(JSON.parse(session.get(name)).media.frame,frame);
});

test('the confirmed upload poster stays on its public player through handoff and replacement', () => {
  for (const memberHome of [true,false]) {
    const v = visit('navigate',{memberHome,storage:new Map(),configureVideo(video){
      video.readyState=1;
      video.requestVideoFrameCallback=()=>1;
    }});
    const poster = {source:row.feedVideoUrl,url:'https://example.test/clip.jpg'};
    const show = (feedVideoUrl,feedVideoPoster,version) => v.confirm({...confirmed,version,
      active:{page:{items:[{...row,feedVideoUrl,feedVideoPoster}]}}});
    show(row.feedVideoUrl,poster,2);
    const first = v.video;
    assert.equal(first.poster,poster.url);
    first.currentTime = 2.5;
    const next = {...poster,url:'https://example.test/custom.jpg'};
    show(row.feedVideoUrl,next,2);
    assert.equal(v.videos.at(-1),first);
    assert.equal(first.currentTime,2.5);
    assert.equal(first.poster,next.url);
    show('https://example.test/other.mp4',next,4);
    assert.notEqual(v.videos.at(-1),first);
    assert.equal(v.videos.at(-1).poster,undefined);
    v.events.pagehide({persisted:true});
  }
});

test('only signed-in Mac Safari Home paints the confirmed upload poster before the decoder', () => {
  const poster = {source:row.feedVideoUrl,url:'https://example.test/clip.jpg'};
  for (const mode of ['home','guest','other browser','macChromium','private','mismatch','missing']) {
    const mac=mode!=='other browser' && mode!=='macChromium';
    const options={memberHome:mode!=='guest',storage:new Map(),vendor:mac?'Apple Computer, Inc.':'Google Inc.',
      ...(mode==='macChromium' && {userAgentData:{platform:'macOS',mobile:false,brands:[{brand:'Chromium'}]},
        requestApi:{prototype:{isReloadNavigation:false}}}),
      userAgent:mac?'Macintosh AppleWebKit Safari/605':'Chrome',
      configureVideo(video){video.readyState=0;video.requestVideoFrameCallback=()=>1;}};
    const v=visit('reload',options);
    if(options.memberHome)v.window.hauauAvatarViewer=()=>v.login;
    const card={...row,isPublic:mode!=='private',feedVideoPoster:mode==='missing'?null:
      mode==='mismatch'?{...poster,source:'https://example.test/old.mp4'}:poster};
    const page={...confirmed,active:{page:{items:[card]}}};
    assert.notEqual(v.img.src,poster.url);
    v.img.complete=false;
    v.img.naturalWidth=0;
    v.confirm({...page,pendingVideoClip:true});
    assert.equal(v.videos.length,0);
    if(mode==='home'){
      assert.equal(v.panel.hidden,true);
      v.img.complete=true;
      v.img.naturalWidth=360;
      v.img.onload();
    }
    assert.equal(v.img.src===poster.url && !v.img.hidden && !v.panel.hidden,mode==='home',mode);
    if (mode==='macChromium' || mode==='other browser') {
      v.confirm(page);
      assert.equal(v.videos.length,1);
      assert.equal(v.img.hidden,true);
      assert.equal(v.video.poster,undefined);
    }
    if (mode!=='home') continue;
    v.confirm(page);
    assert.equal(v.img.src,poster.url);
    assert.equal(v.img.hidden,false);
    assert.equal(v.panel.hidden,false);
    assert.equal(v.videos.length,1);
    assert.equal(v.video.poster,poster.url);
    v.confirm({...confirmed,version:3,revision:'10:0'});
    assert.ok(v.img.hidden || v.img.src!==poster.url);
  }
});

test('a second Safari reload while Home shows the public poster preserves the real page and time',()=>{
  const storage=new Map(), browser={memberHome:true,storage,
    vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'};
  const page=publicWindow('ABC'),card=page.active.page.items[0];
  card.feedVideoPoster={source:card.feedVideoUrl,url:'https://example.test/a.jpg'};
  const first=visit('reload',browser);
  first.window.hauauAvatarViewer=()=>first.login;
  first.confirm(page);
  first.video.currentTime=2.75;
  first.window.hauauGuestMedia(card.id,null,card.feedVideoUrl,false,'/home');
  first.events.pagehide({persisted:false});
  const key='hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'/home',first.login]);
  assert.equal(JSON.parse(storage.get(key)).media.seconds,2.75);
  const waiting=visit('reload',browser);
  // The account's Home route is known, but viewer-specific actions are still pending.
  waiting.confirm({...page,pendingVideoClip:true,active:{cursor:'',page:{items:[card]}}});
  assert.equal(waiting.img.src,card.feedVideoPoster.url);
  assert.equal(waiting.videos.length,0);
  waiting.events.pagehide({persisted:false});
  const again=visit('reload',browser);
  const saved=again.sent.find(message=>message.type==='open').saved;
  assert.equal(saved.active.page.items.length,3);
  assert.equal(saved.media.seconds,2.75);
  again.window.hauauAvatarViewer=()=>null;
  again.confirm({...page,pendingVideoClip:true});
  assert.ok(again.panel.hidden || again.img.src!==card.feedVideoPoster.url);
});

test('member Home never paints the gallery portrait as the poster for a selected video', () => {
  const v = visit('navigate',{memberHome:true,storage:new Map(),configureVideo(video){video.readyState=1;}});
  const card = {...row,avatarImageUrl:'https://example.test/portrait.jpg'};
  v.confirm({...confirmed,active:{page:{items:[card]}}});
  assert.equal(v.video.poster,undefined);
  assert.equal(v.img.hidden,true);
});

test('a fresh guest tab keeps the loader over the selected video until its first presented frame', async () => {
  const frames = [];
  const shown = [];
  const visitOptions = {storage:new Map(),configureVideo(video) {
    video.readyState = 0;
    video.requestVideoFrameCallback = fn => frames.push(fn);
    const play = video.play;
    video.play = function() {
      assert.ok(frames.length,'observe before the first play call');
      return play.call(this);
    };
  }};
  const v = visit('navigate',visitOptions);
  v.window.hauauHeroMedia = {watch(){},reveal(video){shown.push(video);}};
  const card = {...row,avatarImageUrl:'https://example.test/portrait.jpg'};
  v.confirm({...confirmed,active:{page:{items:[card]}}});
  assert.equal(v.home.dataset.coldGuestVideo,card.id);
  assert.equal(v.video.poster,undefined);
  assert.equal(v.img.hidden,true);
  assert.equal(v.video.dataset.feedReload,'true');
  v.video.readyState = 2;
  v.video.onloadeddata();
  v.video.onplaying();
  assert.equal(v.home.dataset.coldGuestVideo,card.id);
  assert.equal(frames.length,1);
  assert.equal(shown.length,0);
  assert.equal(v.panel.hidden,true);
  frames[0]();
  assert.equal(v.panel.hidden,false);
  assert.equal(shown.length,1);
  assert.equal(shown[0],v.video);
  assert.equal(v.videos.length,1);
  assert.equal(v.home.dataset.coldGuestVideo,undefined);
  assert.equal(v.window.hauauGuestReloadPlayer(card.id,card.feedVideoUrl),v.video);
  const failed = visit('navigate',visitOptions);
  failed.confirm(confirmed);
  failed.video.onerror();
  assert.equal(failed.home.dataset.coldGuestVideo,undefined);
  const denied = visit('navigate',{storage:new Map(),configureVideo(video){
    video.requestVideoFrameCallback=()=>1;
    video.play=async()=>{throw new DOMException('Denied','NotAllowedError');};
  }});
  denied.confirm(confirmed);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(denied.home.dataset.coldGuestVideo,undefined);
  assert.equal(denied.panel.hidden,false);
  // The portrait arrives separately with the same worker version.
  denied.confirm({...confirmed,photo:'https://example.test/portrait.jpg',blob:new Blob(['portrait'])});
  assert.equal(denied.home.dataset.coldGuestVideo,undefined);
  assert.equal(denied.panel.hidden,false);
  assert.equal(denied.videos.length,1);
  // A new directory version replaces the decoder, whose play can fail too.
  denied.confirm({...confirmed,version:confirmed.version+1});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(denied.home.dataset.coldGuestVideo,undefined);
  assert.equal(denied.panel.hidden,false);
  const photo = visit('navigate',visitOptions);
  photo.confirm({...confirmed,active:{page:{items:[{...card,hasFeedVideo:false,feedVideoUrl:null}]}}});
  assert.equal(photo.home.dataset.coldGuestVideo,undefined);
});

for (const scenario of ['guest discovery','member Home','public favorite']) {
  const memberHome = scenario === 'member Home', directFavorite = scenario === 'public favorite';
  test(`warm ${scenario} reload releases first paint once its attached video has a decoded frame`, async () => {
    const account = memberHome || directFavorite ? JSON.stringify({project:binding.options.projectId,uid:'viewer',login:1}) : null;
    const scope = memberHome ? '/home' : directFavorite ? row.id : '';
    const objectUrl = 'blob:https://example.test/playing';
    const savedKey = 'hauau.playback.v1.' + JSON.stringify([binding.options.projectId,scope,account]);
    const saved = {...confirmed, account, until:Date.now()+60000, media:{...checkpoint, account, decoderUrl:objectUrl}};
    let decoder, resolveBitmap, bitmapReads = 0, closedBitmaps = 0, reveals = 0;
    const v = visit('reload',{
      memberHome, directFavorite, storage:new Map([[savedKey, JSON.stringify(saved)], [key+'.tab','visit']]),
      createBitmap(source, options) {
        assert.equal(source, decoder);
        assert.ok(source.isConnected);
        assert.equal(options.resizeWidth, 1);
        assert.equal(options.resizeHeight, 1);
        bitmapReads++;
        return new Promise(resolve => { resolveBitmap = resolve; });
      },
      prepareWarmClip(createVideo, login) {
        decoder = createVideo('video');
        decoder.currentTime = checkpoint.seconds;
        decoder.paused = false;
        // The compositor cannot present a video frame while the initial paint is blocked.
        decoder.requestVideoFrameCallback = () => 1;
        return {video:decoder, login, id:row.id, url:row.feedVideoUrl, revision:confirmed.revision,
          objectUrl, seconds:checkpoint.seconds};
      },
    });
    v.window.hauauHeroMedia = {watch(){}, reveal(){reveals++;}};
    assert.equal(decoder.src,objectUrl);
    const result = {...confirmed, clipObjectUrl:objectUrl};
    v.confirm(result);
    assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,scope), decoder);
    assert.ok(v.panel.contains(decoder));
    const railFrame = v.panel.rail.querySelector('[data-panel-paint=rail]');
    assert.equal(railFrame.state.ready,true);
    decoder.onloadeddata();
    decoder.onseeked();
    decoder.onplaying();
    v.confirm(result);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(reveals, 0, 'media events and a worker redraw must keep the render blocker');
    assert.equal(bitmapReads, 1, 'repeated media events must share the pending decode');
    resolveBitmap({width:1,height:1,close(){closedBitmaps++;}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(closedBitmaps, 1);
    assert.equal(reveals, 1, 'the decoder has a frame even while initial paint is blocked');
  });
}

test('only controlled WebKit can forward a matching video to the range handler, including late bytes', () => {
  const script = fs.readFileSync(require.resolve('../web/hero-media-start.js'),'utf8');
  for (const mode of ['apple','chromium','no controller','clone error','other bucket']) {
    const sent = [], window = {};
    const controller = {scriptURL:'https://example.test/hero-media-worker.js',postMessage(m){
      if (mode === 'clone error' && m.cached) throw new DOMException('unavailable','DataCloneError');
      sent.push(m);
    }};
    const config = {options:{storageBucket:'demo'}};
    vm.runInNewContext(script,{window,URL,location:{hash:'#/explore'},publicAvatarVisit:()=>'',
      performance:{getEntriesByType:()=>[{type:'navigate'}]},
      navigator:{vendor:mode==='chromium'?'Google Inc.':'Apple Computer, Inc.',onLine:true,
        serviceWorker:{controller:mode==='no controller'?null:controller,addEventListener(){},register:async()=>null}},
      document:{baseURI:'https://example.test/',getElementById:()=>({textContent:JSON.stringify(config)})}});
    const args = ['guest//home/1/active','https://firebasestorage.googleapis.com/v0/b/'+
      (mode==='other bucket'?'another':'demo')+'/o/video',()=>{},true,false,false];
    const bytes = new Blob(['clip'],{type:'video/mp4'});
    const media = window.hauauHeroMedia;
    assert.equal(media.watch(...args),false);
    assert.equal(media.watch(...args,bytes),mode==='apple');
    assert.equal(sent.filter(m=>m.cached===bytes).length,mode==='apple'?1:0);
    media.watch(args[0],null);
    if (sent.length) assert.equal(sent.at(-1).url,undefined);
    if (mode==='apple') {
      media.watch(args[0],null,()=>{},false,false,false,null,[args[1]],'visit');
      assert.equal(sent.at(-1).url,undefined);
      assert.equal(sent.at(-1).localRanges,true,'release previews even when the visible card is a photo');
      assert.deepEqual(Array.from(sent.at(-1).neighbors),[args[1]]);
    }
  }
});

test('Home retains an authorized prefix across worker restarts and drops it on a new login',()=>{
  const script=fs.readFileSync(require.resolve('../web/hero-media-start.js'),'utf8');
  const window={}, sent=[], events={}, saved=[];
  const controller={scriptURL:'https://example.test/hero-media-worker.js',
    postMessage(message,ports){sent.push({message,reply:ports?.[0]});}};
  class MessageChannel {
    constructor(){
      this.port1={close(){}};
      this.port2=data=>this.port1.onmessage({data});
    }
  }
  vm.runInNewContext(script,{window,URL,Blob,MessageChannel,setTimeout,clearTimeout,
    location:{hash:'#/home'},publicAvatarVisit:()=>'',
    performance:{getEntriesByType:()=>[{type:'navigate'}]},
    navigator:{vendor:'Apple Computer, Inc.',onLine:true,serviceWorker:{controller,
      addEventListener:(name,fn)=>{events[name]=fn;},register:async()=>null}},
    document:{baseURI:'https://example.test/',getElementById:()=>({textContent:'{"options":{"storageBucket":"demo"}}'})}});
  const media=window.hauauHeroMedia, root='https://firebasestorage.googleapis.com/v0/b/demo/o/';
  const a=root+'A',b=root+'B',c=root+'C',full=new Blob(['123456'],{type:'video/mp4'});
  const part={bytes:full.slice(0,3,full.type),offset:0,end:2,total:6,etag:null};
  const watch=(id,context,file,neighbors)=>media.watch('guest//home/1/'+id,root+id,()=>{},false,false,false,file,neighbors,context);
  watch('A','one',full,[b,c]);
  media.warmPrefix(b,'one',undefined,data=>saved.push(data));
  sent.at(-1).reply(part);
  assert.deepEqual(saved,[part]);
  events.controllerchange();
  assert.equal(sent.at(-2).message.cached,full);
  assert.equal(sent.at(-1).message.prefix,part);
  watch('B','one',null,[c]);
  events.message({source:controller,data:{type:'hero-restore'}});
  assert.equal(sent.at(-1).message.prefix,part);
  assert.equal(sent.at(-1).message.cached,undefined);
  media.warmPrefix(c,'one',undefined,data=>saved.push(data));
  const old=sent.at(-1).reply;
  let primed=0;
  media.homeNeighbor(c,'one',full,Date.now()+60000,()=>primed++);
  assert.equal(sent.at(-1).message.type,'hero-home-neighbor');
  const lateRegistration=sent.at(-1).reply;
  assert.equal(primed,0);
  watch('B','two',null,[c]);
  lateRegistration(true);
  assert.equal(primed,0,'previous account cannot promote a decoder');
  media.homeNeighbor(c,'two',full,Date.now()+60000,()=>primed++);
  sent.at(-1).reply(true);
  assert.equal(primed,1);
  old(part);
  assert.equal(saved.length,1);
  events.controllerchange();
  assert.equal(sent.at(-1).message.type,'hero-watch');
  assert.equal(sent.at(-1).message.prefix,undefined);
});

test('a late hero message from a previous visit cannot supply the same URL to a new login', () => {
  const script = fs.readFileSync(require.resolve('../web/hero-media-start.js'),'utf8');
  const window = {}, saved = [], sent = [], events = {};
  const controller = {scriptURL:'https://example.test/hero-media-worker.js',postMessage:m=>sent.push(m)};
  vm.runInNewContext(script,{window,URL,Blob,location:{hash:'#/explore'},publicAvatarVisit:()=>'',
    performance:{getEntriesByType:()=>[{type:'navigate'}]},
    navigator:{vendor:'Apple Computer, Inc.',onLine:true,serviceWorker:{controller,
      addEventListener:(name,fn)=>{events[name]=fn;},register:async()=>null}},
    document:{baseURI:'https://example.test/',getElementById:()=>({textContent:'{"options":{"storageBucket":"demo"}}'})}});
  const owner='guest//home/1/active', url='https://firebasestorage.googleapis.com/v0/b/demo/o/hero';
  for (const context of ['A','B']) {
    window.hauauHeroMedia.watch(owner,url,blob=>saved.push(blob),false,false,false,null,[],context);
  }
  assert.equal(sent.length,2);
  for (const context of ['A','B']) {
    events.message({source:controller,data:{type:'hero-bytes',url,owner,context,blob:new Blob([context])}});
  }
  assert.equal(saved.length,1);
});

test('a WebKit reload limits its preview window to the other confirmed public videos, reusing the decoder on swipe', () => {
  for (const memberHome of [true,false]) {
    const v = visit('reload',{memberHome,storage:new Map()});
    const calls = [];
    v.window.hauauHeroMedia = {
      localRanges:()=>true, watch(...args){calls.push(args);},reveal(){},
      preview:url=>calls.at(-1)?.[7]?.includes(url)
    };
    const state = publicWindow('ABCDE');
    const [active,next,locked,photo,last] = state.active.page.items;
    locked.isPublic=false;
    photo.hasFeedVideo=false;
    v.confirm(state);
    assert.deepEqual(Array.from(calls.at(-1)[7]||[]),[next.feedVideoUrl,last.feedVideoUrl]);
    assert.equal(v.video.preload,'auto');
    const prepared=v.window.hauauGuestReloadPlayer(next.id,next.feedVideoUrl,memberHome?'/home':'');
    if (memberHome) assert.equal(prepared.preload,'metadata');
    v.confirm({...state,selected:next.id});
    assert.ok(!calls.at(-1)[7].includes(next.feedVideoUrl));
    if (memberHome) {
      assert.equal(v.window.hauauGuestReloadPlayer(next.id,next.feedVideoUrl,'/home'),prepared);
      assert.equal(prepared.preload,'auto');
    }
  }
});

test('a local range owner receives only the current public video and keeps the original playback URL', () => {
  for (const options of [{memberHome:true},{directAvatar:true},{}]) {
    const v = visit('reload',options);
    const bytes = new Blob(['clip'],{type:'video/mp4'});
    const data = {...row,feedVideoUrl:'https://firebasestorage.googleapis.com/v0/b/demo/o/hero'};
    const watches = [];
    v.window.hauauHeroMedia = {
      watch(owner,url,save,resume,reuse,warm,cached){ watches.push({owner,url,cached}); return !!cached; },
      reveal(){}
    };
    v.confirm({...confirmed,active:{cursor:'',page:{items:[data]}},clipBytes:bytes});
    assert.equal(watches.at(-1).cached,bytes);
    assert.equal(v.video.src,data.feedVideoUrl);
    assert.equal(v.video.dataset.objectUrl,undefined);
    v.video.onerror();
    assert.equal(watches.at(-1).url,null);
    assert.equal(watches.at(-1).owner,watches[0].owner);
    assert.equal(v.video.src,data.feedVideoUrl);
    assert.equal(v.video.crossOrigin,'anonymous');
  }
});

test('a late worker URL failure uses the confirmed bytes once before retrying HTTPS', () => {
  for (const options of [{memberHome:true},{directAvatar:true},{}]) {
    const objectUrl='blob:https://example.test/worker';
    const v=visit('reload',{...options,prepareWarmClip(createVideo,login) {
      const video=createVideo('video');
      video.src=objectUrl;
      return {video,login,id:row.id,url:row.feedVideoUrl,revision:confirmed.revision,objectUrl,seconds:4.5};
    }});
    v.confirm({...confirmed,clipObjectUrl:objectUrl,clipBytes:new Blob(['clip'])});
    const player=v.video;
    assert.equal(player.src,objectUrl);
    player.onerror();
    assert.match(player.src,/^blob:.*#t=4.5$/);
    assert.ok(player.dataset.objectUrl);
    player.onerror();
    assert.equal(player.src,row.feedVideoUrl+'#t=4.5');
    assert.equal(player.dataset.objectUrl,undefined);
  }
});

test('only the live worker can start the detached decoder before the directory reply', () => {
  for (const options of [{memberHome:true},{directAvatar:true},{},
    {memberHome:true,vendor:'Google Inc.',requestApi:{prototype:{isReloadNavigation:false}},
      userAgentData:{platform:'macOS',mobile:false,brands:[{brand:'Chromium'}]}}]) {
    const scope = options.memberHome ? '/home' : options.directAvatar ? row.id : '';
    const account = scope ? JSON.stringify({project:binding.options.projectId,uid:'viewer',login:1}) : null;
    const name = 'hauau.playback.v1.'+JSON.stringify([binding.options.projectId,scope,account]);
    const objectUrl = 'blob:https://example.test/previous';
    const saved = {...confirmed,account,until:Date.now()+60000,media:{...checkpoint,account,decoderUrl:objectUrl}};
    for (const live of [false,true]) {
      const storage = new Map([[name,JSON.stringify(saved)]]);
      let candidate;
      const v = visit('reload',{...options,storage,sharedFailure:'silent',prepareWarmClip(create,login) {
        candidate = create('video');
        if (options.userAgentData) candidate.readyState=0;
        return {video:candidate,login,id:row.id,url:row.feedVideoUrl,revision:saved.revision,objectUrl,seconds:checkpoint.seconds};
      }});
      const port = v.ports[0];
      assert.equal(port.ping.decoderUrl,objectUrl);
      assert.equal(port.ping.account,account);
      assert.equal(port.ping.url,row.feedVideoUrl);
      assert.equal(candidate.src,undefined);
      port.onmessage({data:{type:'pong',decoderUrl:live ? objectUrl : undefined}});
      assert.equal(candidate.src,live ? objectUrl : undefined);
      if (options.userAgentData) {
        assert.equal(candidate.currentTime,live ? checkpoint.seconds : 0);
        candidate.readyState=4;
      }
      const current = live ? objectUrl : 'blob:https://example.test/new';
      v.confirm({...confirmed,clipObjectUrl:current,clipBytes:new Blob(['clip'])});
      const player = v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,scope);
      assert.equal(player===candidate,live);
      if (!live) assert.match(player.src,/^blob:.*#t=3.38$/);
      player.currentTime = 6.5;
      player.playbackRate = 1;
      v.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,scope);
      v.document.hidden = true;
      v.events.visibilitychange();
      v.events.pagehide({persisted:false});
      const media = JSON.parse(storage.get(name)).media;
      assert.equal(media.seconds,6.5);
      assert.equal(media.decoderUrl,current);
    }
  }
});

test('a decoder paused by a source retry restarts only in its own active startup panel', () => {
  for (const options of [{memberHome:true},{directAvatar:true},{}]) {
    for (const covered of ['active','photos','flutter','hidden','other account','handoff']) {
      const v = visit('reload',{...options,configureVideo(video) {
        Object.defineProperty(video,'src',{get(){return this.url;},set(url){this.url=url;this.paused=true;}});
      }});
      v.confirm({...confirmed,clipBytes:new Blob(['clip'])});
      const player = v.video;
      assert.equal(player.paused,false);
      if (covered === 'handoff') v.home.dataset.handoff = '';
      if (covered === 'photos') Object.assign(v.home.dataset,{
        mediaChoice:'photos',mediaAvatar:row.id,mediaRevision:confirmed.revision
      });
      if (covered === 'flutter') player.parentNode = {};
      if (covered === 'hidden') v.document.hidden = true;
      if (covered === 'other account') v.window.hauauAvatarViewer = () => 'different';
      player.onerror();
      if (options.memberHome && covered !== 'other account') {
        assert.equal(player.paused,true);
        v.window.hauauAvatarViewer = () => v.login;
        v.events['hauau-avatar-viewer']();
      }
      assert.equal(player.paused,covered !== 'active',JSON.stringify({options,covered}));
    }
  }
});

test('only the currently confirmed public player may return to an empty slot', () => {
  for (const options of [{memberHome:true}, {directAvatar:true}, {}]) {
    const v = visit('reload',options);
    v.confirm(confirmed);
    v.dismissHome();
    const video = v.video;
    if (options.memberHome || options.directAvatar) v.window.hauauAvatarViewer = () => v.login;
    const mayResume = v.window.hauauCanResumePlayer;
    const sent = v.sent.length;
    assert.equal(mayResume(video),true,JSON.stringify(options));
    assert.equal(mayResume({...video}),false);
    assert.equal(v.sent.length,sent);
    assert.equal(v.videos.length,1);
    const route = v.location.hash;
    v.location.hash = '#/favorites';
    assert.equal(mayResume(video),false);
    v.location.hash = route;
    v.window.hauauAvatarViewer = () => 'different login';
    assert.equal(mayResume(video),false);
    delete v.window.hauauAvatarViewer;
    v.confirm({...confirmed,revision:'10:0',version:3});
    assert.equal(mayResume(video),false);
  }
});

test('a late directory redraw cannot take a video out of a remounting Flutter slot', () => {
  for (const options of [{memberHome:true}, {directAvatar:true}, {}]) {
    for (const handedOff of [false,true]) {
      const v = visit('reload',options);
      v.confirm(confirmed);
      const video = v.video;
      assert.ok(v.panel.contains(video));
      const slot = {};
      video.parentNode = slot;
      video.currentTime = 3.25;
      if (handedOff) v.home.dataset.handoff = '';
      else video.pause();
      // Flutter replaces its first view as the remaining Home cards arrive.
      // The slot and its player are disconnected together for one frame.
      video.isConnected = false;
      v.confirm(confirmed);
      assert.equal(video.parentNode,slot);
      v.dismissHome();
      video.isConnected = true;
      assert.equal(video.currentTime,3.25);
      assert.equal(v.videos.length,1);
      assert.equal(video.paused,!handedOff);
    }
  }
});

for (const options of [{memberHome:true},{directAvatar:true},{}]) {
test('a public redraw during a loop keeps only the same visible player '+JSON.stringify(options), () => {
  const v = visit('reload',{...options,storage:new Map(),configureVideo(video){video.readyState=1;}});
  v.confirm(confirmed);
  assert.equal(v.panel.hidden,true);
  const video = v.video;
  video.readyState = 4;
  video.onplaying();
  assert.equal(v.panel.hidden,false);
  video.seeking = true;
  video.readyState = 1;
  v.confirm(confirmed);
  assert.equal(v.panel.hidden,false,'a delayed portrait must not hide an already visible card');
  assert.equal(v.videos.length,1);
  v.confirm({...confirmed,revision:'10:0',version:3});
  assert.equal(v.panel.hidden,true,'the new edition must have its own frame');
  assert.equal(v.videos.length,2);
});
}

test('a second guest reload before the Flutter media callback retains the explicit video choice', () => {
  const first = visit('reload');
  first.confirm(confirmed);
  first.video.currentTime=4.75;
  first.video.onplaying();
  first.events.pagehide({persisted:false});
  const second=visit('reload',{storage:first.saved});
  const {media}=second.sent.find(message=>message.type==='open').saved;
  assert.equal(media.photos,false);
  assert.equal(media.seconds,4.75);
  assert.equal(media.video,row.feedVideoUrl);
});

test('a withdrawn revision cannot leave the new feed waiting on a stalled previous page', async () => {
  const v=visit('reload');
  v.confirm(confirmed);
  const pending=v.window.hauauGuestRead('next');
  const id=v.sent.at(-1).request;
  v.confirm({active:null,revision:'10:0',version:3});
  const result=await Promise.race([pending.then(()=>false,()=>true),new Promise(resolve=>setImmediate(()=>resolve(false)))]);
  assert.equal(result,true);
  v.confirm({...confirmed,revision:'10:0',version:3});
  v.ports[0].onmessage({data:{type:'page',request:id,page:{items:[]}}});
  assert.equal(JSON.parse(v.window.hauauGuestInitial()).items[0].id,row.id);
});

test('a malformed selected clip preserves the card and its own public photo', () => {
  const v=visit('reload',{storage:new Map()});
  const card={...row,avatarImageUrl:'https://example.test/first.jpg',feedVideoUrl:'broken'};
  v.confirm({...confirmed,active:{page:{items:[card]}}});
  assert.equal(v.panel.hidden,false);
  assert.equal(v.img.src,card.avatarImageUrl);
  assert.equal(v.videos.length,0);
});

for (const navigation of ['navigate','reload']) test('foregrounding before metadata revives only the pending startup decoder on '+navigation, () => {
  const v=visit(navigation);
  v.confirm(confirmed);
  const player=v.video;
  player.readyState=1;
  player.pause();
  v.events.visibilitychange();
  player.readyState=4;
  player.onloadeddata();
  assert.equal(player.paused,false);
  assert.equal(v.videos.length,1);
});

test('foregrounding resumes a paused buffered public startup video only in its own panel', () => {
  for (const options of [{memberHome:true},{directAvatar:true},{},{cold:true}]) {
    const v=visit(options.cold?'navigate':'reload',options);
    v.confirm(confirmed);
    const player=v.video;
    player.currentTime=5.75;
    player.pause();
    if (options.memberHome || options.directAvatar) v.window.hauauAvatarViewer=()=>v.login;
    v.events.visibilitychange?.();
    assert.equal(player.paused,false,JSON.stringify(options));
    assert.equal(player.currentTime,5.75);
    player.pause();
    v.home.dataset.mediaChoice='photos';
    v.events.visibilitychange();
    assert.equal(player.paused,true);
    delete v.home.dataset.mediaChoice;
    v.window.hauauAvatarViewer=()=>'other';
    v.events.visibilitychange();
    assert.equal(player.paused,true);
    delete v.window.hauauAvatarViewer;
    player.parentNode={};
    v.events.visibilitychange?.();
    assert.equal(player.paused,true);
    assert.equal(v.videos.length,1);
  }
});

test('an invalid neighbor cannot interrupt publication of the visible guest page', () => {
  const v=visit('navigate',{guestHome:true});
  const data=publicWindow('ABCDE');
  data.active.page.items[2].feedVideoUrl='not a media URL';
  v.confirm(data);
  assert.equal(v.videos.length,4);
  assert.equal(JSON.parse(v.window.hauauGuestInitial()).items.length,5);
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
  playing.paused = false;
  playing.remove = () => { playing.isConnected = false; };
  playing.currentTime = 7.25;
  entry.window.hauauGuestMedia(row.id, null, row.feedVideoUrl, false);
  entry.events.pagehide({persisted:false});
  assert.equal(playing.isConnected, true);
  assert.equal(playing.paused, false);
  const saved = JSON.parse(entry.saved.get(guestPlaybackKey)).media;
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

test('landing warms five random public players once and Explore adopts the same elements', () => {
  const guest = visit('navigate',{guestHome:true});
  const items = Array.from('ABCDE', id => ({...row,id,feedVideoUrl:'https://example.test/'+id+'.mp4'}));
  const state = {...confirmed,selected:'A',active:{cursor:'',page:{items,next:null}}};
  guest.confirm(state);
  guest.confirm(state);
  assert.equal(guest.videos.length,5);
  guest.location.hash = '#/explore';
  for (const [i,card] of items.entries()) {
    assert.equal(guest.window.hauauGuestReloadPlayer(card.id,card.feedVideoUrl),guest.videos[i]);
  }
  assert.equal(guest.videos.length,5);
});

test('guest discovery adopts the public neighbor warmed on the landing page before its first swipe', () => {
  const guest = visit('navigate',{guestHome:true});
  const neighbor = {...row,id:'neighbor'};
  delete neighbor.feedVideoUrl;
  const url = 'https://example.test/neighbor.mp4';
  const page = {items:[row,neighbor]};
  guest.confirm({...confirmed,selected:row.id,active:{page}});
  const release = guest.window.hauauPrepareUpcomingVideo(neighbor.id,url);
  const prepared = guest.videos.find(video => video.dataset.avatar === neighbor.id);
  assert.ok(prepared);
  guest.location.hash = '#/explore';
  assert.equal(guest.window.hauauGuestReloadPlayer(neighbor.id,url),prepared);
  assert.equal(guest.window.hauauGuestReloadPlayer(neighbor.id,row.feedVideoUrl),null);
  release();
});

test('Explore guests return to the same paused public decoder during a reverse swipe after Flutter takes over', () => {
  const park = {...row,id:'park'}, second = {...row,id:'second',feedVideoUrl:'https://example.test/second.mp4'};
  const locked = {...park,id:'private',isPublic:false,guestVisible:true};
  const page = {items:[park,second,locked]};
  const v = visit('navigate',{storage:new Map(),configureVideo(video) {
    video.remove = () => { video.isConnected = false;video.parentNode = null; };
  }});
  const select = id => v.confirm({...confirmed,selected:id,active:{page}});
  const player = card => v.window.hauauGuestReloadPlayer(card.id,card.feedVideoUrl);
  select(park.id);
  const original = player(park);
  v.dismissHome();
  original.currentTime = 6.75;
  const release = v.window.hauauPrepareUpcomingVideo(second.id,second.feedVideoUrl);
  const incoming = player(second);
  select(second.id);
  release();
  assert.equal(original.paused,true);
  assert.equal(player(second),incoming);
  incoming.play();
  incoming.currentTime = 1.8;
  const releaseBack = v.window.hauauPrepareUpcomingVideo(park.id,park.feedVideoUrl);
  // The incoming card is visible while the worker still selects the outgoing card.
  assert.equal(player(park),original);
  assert.equal(original.currentTime,6.75);
  select(park.id);
  releaseBack();
  original.play();
  assert.equal(player(park),original);
  assert.equal(original.currentTime,6.75);
  assert.equal(incoming.paused,true);
  assert.equal(incoming.currentTime,1.8);
  assert.equal(v.videos.length,2);
  select(locked.id);
  assert.equal(player(locked),null);
  v.confirm({...confirmed,revision:'10:0',version:3,selected:locked.id,active:{page}});
  assert.equal(original.src,undefined);
  assert.equal(incoming.src,undefined);
  assert.equal(player(park),null);
});

test('Safari Explore A B A B keeps the second guest clip warm and restores a lost playhead before the worker reply', () => {
  for (const reason of ['warm','reset','drag','dragMetadata','metadata','error','advanced','revision','source','epoch','lateEpoch','private']) {
    const b={...row,id:'second',publicationEpoch:7,feedVideoUrl:'https://example.test/second.mov'};
    const v=visit('navigate',{vendor:'Apple Computer, Inc.',storage:new Map(),configureVideo(video){
      video.closest=()=>null;
      video.remove=()=>{video.isConnected=false;video.parentNode=null;};
    }});
    v.window.hauauHeroMedia={localRanges:()=>true,watch(){},preview:()=>true,reveal(){}};
    const confirm=(card,second=b,fields={})=>v.confirm({...confirmed,selected:card.id,
      active:{page:{items:[row,second]}},...fields});
    const play=(card,seconds)=>{
      const video=v.window.hauauGuestReloadPlayer(card.id,card.feedVideoUrl);
      Object.assign(video,{isConnected:true,parentNode:{},currentTime:seconds});
      video.play();
      v.window.hauauGuestMedia(card.id,null,card.feedVideoUrl,false);
      return video;
    };
    confirm(row);
    v.dismissHome();
    const first=play(row,3.8);
    const release=v.window.hauauPrepareUpcomingVideo(b.id,b.feedVideoUrl,true);
    const second=play(b,0.2);
    v.window.hauauGuestSelect(b.id);
    confirm(b);
    release();
    second.currentTime=5.75;
    v.window.hauauGuestSelect(row.id);
    confirm(row);
    assert.equal(first.currentTime,3.8);
    assert.equal(second.paused,true);
    if (reason==='warm') assert.equal(second.preload,'auto','do not downgrade a played decoder');
    if (reason==='error') second.error={code:2};
    if (reason==='metadata'||reason==='dragMetadata') second.readyState=0;
    if (reason==='advanced') second.currentTime=6.1;
    else if (reason!=='warm') second.currentTime=0;
    const changed={...b};
    if (reason==='source') changed.feedVideoUrl+='?replacement';
    if (reason==='epoch') changed.publicationEpoch++;
    if (reason==='private') changed.isPublic=false;
    const invalid=['source','revision','epoch','private'].includes(reason);
    const version=reason==='revision'?{revision:'changed',version:confirmed.version+1}:{};
    if (invalid) confirm(row,changed,version);
    if (reason==='drag'||reason==='dragMetadata') {
      // Flutter can unpause the incoming slot before the pager settles.
      assert.equal(v.window.hauauGuestReloadPlayer(b.id,b.feedVideoUrl),second);
      if (reason==='dragMetadata') {
        const pending = second.onloadedmetadata;
        assert.equal(v.window.hauauGuestReloadPlayer(b.id,b.feedVideoUrl),second);
        assert.equal(second.onloadedmetadata,pending);
        second.readyState=1;
        second.onloadedmetadata?.();
      }
      assert.equal(second.currentTime,5.75,'the entering card must be ready before Select');
      second.play();
    }
    v.window.hauauGuestSelect(b.id);
    const saved=JSON.parse(v.window.hauauGuestResume(b.id)||'{}');
    if (invalid) {
      assert.equal(saved.seconds,undefined,reason);
      continue;
    }
    assert.equal(saved.seconds,reason==='advanced'?6.1:5.75,reason);
    if (reason==='lateEpoch') {
      changed.publicationEpoch++;
      confirm(changed,changed);
      assert.equal(JSON.parse(v.window.hauauGuestResume(b.id)||'{}').seconds,undefined,reason);
      const current=v.window.hauauGuestReloadPlayer(b.id,b.feedVideoUrl);
      assert.notEqual(current,second,reason);
      assert.equal(current.currentTime,0,reason);
      continue;
    }
    if (reason==='reset') assert.equal(second.currentTime,5.75,'restore before the worker replies');
    confirm(b);
    const back=v.window.hauauGuestReloadPlayer(b.id,b.feedVideoUrl);
    if (reason!=='error') assert.equal(back,second);
    if (reason==='metadata'||reason==='error') {
      back.readyState=1;
      back.onloadedmetadata?.();
    }
    assert.equal(back.currentTime,reason==='advanced'?6.1:5.75,reason);
    assert.equal(v.videos.length,reason==='error'?3:2,reason);
  }
});

test('Explore returns to a 2.10s MOV before and after a loop in either order in Safari and Firefox', () => {
  const short={...row,id:'short',feedVideoUrl:'https://example.test/short.mov'};
  for (const safari of [true,false]) for (const items of [[row,short],[short,row]]) {
    const v=visit('navigate',{vendor:safari?'Apple Computer, Inc.':'',userAgent:safari?'Safari/605':'Firefox/142',
      storage:new Map(),configureVideo(video){video.closest=()=>null;}});
    v.window.hauauHeroMedia={localRanges:()=>safari,watch(){},preview:()=>safari,reveal(){}};
    const confirm=card=>v.confirm({...confirmed,selected:card.id,active:{page:{items}}});
    const player=card=>v.window.hauauGuestReloadPlayer(card.id,card.feedVideoUrl);
    const select=card=>{
      v.window.hauauGuestSelect(card.id);
      confirm(card);
      const video=player(card);
      video.isConnected=true;
      video.play();
      v.window.hauauGuestMedia(card.id,null,card.feedVideoUrl,false);
      return video;
    };
    confirm(items[0]);
    v.dismissHome();
    const first=select(items[0]);
    first.currentTime=.72;
    const second=select(items[1]);
    second.currentTime=1.28;
    const mov=player(short),mp4=player(row);
    mov.duration=2.101667;
    assert.equal(mov.loop,true);
    if (items[1]!==short) select(short);
    for (const time of [1.88,.18,0]) {
      mov.currentTime=time;
      const url=mov.src;
      select(row);
      assert.equal(mov.paused,true);
      const position=mp4.currentTime;
      mov.currentTime=0;
      assert.equal(select(short),mov);
      assert.equal(mov.currentTime,time,'resume within the current loop');
      assert.equal(mov.paused,false);
      assert.equal(mov.src,url);
      assert.equal(mp4.currentTime,position);
      assert.equal(mp4.paused,true);
    }
    mov.currentTime=2.06;
    select(row);
    player(short).play();
    mov.currentTime=.004;
    assert.equal(select(short).currentTime,.004,'a playing decoder already entered the next loop');
    assert.equal(v.videos.length,2);
  }
});

test('Explore guests keep at most five previous public videos and drop them at sign-in', () => {
  const cards = Array.from({length:8},(_,id)=>({...row,id:'p'+id,feedVideoUrl:'https://example.test/'+id+'.mp4'}));
  const v = visit('navigate',{storage:new Map()});
  v.dismissHome();
  for (const card of cards) v.confirm({...confirmed,selected:card.id,active:{page:{items:cards}}});
  assert.equal(v.videos.length,8);
  assert.equal(v.videos.filter(video=>video.src).length,6);
  assert.equal(v.window.hauauGuestReloadPlayer(cards[0].id,cards[0].feedVideoUrl),null);
  v.signIn();
  v.events['hauau-avatar-viewer']();
  assert.equal(v.videos.some(video=>video.src),false);
});

test('a guest reload keeps its recovery timer until the first directory page arrives', () => {
  const guest = visit('reload');
  const events = [];
  guest.window.hauauGuestWatch(binding.options.projectId, kind => events.push(kind));
  guest.confirm({...confirmed, active:null});
  const recovery = [...guest.timers].find(([,delay]) => delay === 9000);
  assert.ok(recovery);
  recovery[0]();
  assert.deepEqual(events, ['fallback']);
});

test('a signed-in explore reload ignores a previous guest poster', () => {
  const media = {...checkpoint, account:null, build:binding.build, frame:'data:image/webp;base64,YQ=='};
  const storage = new Map([[key, JSON.stringify({...confirmed,media})]]);
  const member = visit('reload', {signedIn:true,storage});
  member.confirm(confirmed);
  assert.equal(member.video.poster, undefined);
  assert.equal(member.img.hidden, true);
});

test('a confirmed photo draws before its paused video reuses the saved clip', async () => {
  const photo = 'https://example.test/portrait.jpg';
  const card = {...row,avatarImageUrl:photo,imageUrls:[photo]};
  const state = {...confirmed,active:{page:{items:[card]}}};
  const media = {id:card.id,account:null,revision:state.revision,photo,photos:true,
    pausedClip:{url:card.feedVideoUrl,seconds:9.53}};
  const guest = visit('reload',{storage:new Map([[key,JSON.stringify({...state,media})]])});
  const events = [];
  guest.window.hauauGuestWatch(binding.options.projectId, event => events.push(event));
  guest.confirm({...state,pendingPhotoClip:true});
  guest.window.hauauGuestWatch(binding.options.projectId, event => events.push(event));
  assert.equal(guest.window.hauauGuestInitial(),'');
  assert.deepEqual(events,[]);
  await guest.window.hauauPrepareGuestPhoto(card.id,photo);
  assert.equal(guest.panel.hidden,false);
  assert.equal(guest.img.src,photo);
  assert.equal(guest.videos.length,0);
  guest.confirm({...state,clipBytes:new Blob(['clip'],{type:'video/mp4'})});
  assert.equal(JSON.parse(guest.window.hauauGuestInitial()).items[0].id,card.id);
  assert.deepEqual(events,['revision','revision']);
  assert.equal(guest.videos.length,1);
  assert.match(guest.video.src,/^blob:/);
  guest.video.onloadedmetadata();
  assert.equal(guest.video.currentTime,9.53);
  assert.equal(guest.video.paused,true);
  assert.equal(guest.img.hidden,false);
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

test('a photo tap on the playing Home reload cover holds its decoder until the matching image loads', () => {
  const card = {...row, avatarImageUrl:'portrait', imageUrls:['photo']};
  const state = {...confirmed,active:{page:{items:[card]}}};
  const v = visit('reload',{memberHome:true,storage:new Map(),configureVideo(video) {
    video.remove = () => { video.isConnected = false;video.parentNode = null; };
  }});
  const query = v.home.querySelector;
  v.home.querySelector = s => s === '[data-avatar-tools]' ? {} : query(s);
  let action;
  v.window.hauauRenderAvatarToolbar = (...args) => { action = args.at(-1); };
  v.window.hauauAvatarViewer = () => v.login;
  v.confirm(state);
  const video = v.video;
  assert.equal(v.panel.contains(video),true);
  assert.equal(video.paused,false);
  v.img.complete = false;
  v.img.naturalWidth = 0;
  action('photos');
  assert.equal(v.panel.contains(video),true);
  assert.equal(video.dataset.awaitingPhoto,'');
  assert.equal(video.paused,true);
  assert.equal(v.panel.hidden,false);
  assert.equal(v.img.hidden,true);
  // Flutter accepted the click, but neither its own photo nor the cover photo is ready yet.
  v.window.hauauPendingHomeMedia(card.id,true,'/home');
  assert.equal(video.dataset.awaitingPhoto,'');
  const previousLoad = v.img.onload;
  action('video');
  previousLoad();
  assert.equal(v.panel.contains(video),true);
  assert.equal(video.dataset.awaitingPhoto,undefined);
  action('photos');
  v.img.complete = true;
  v.img.naturalWidth = 100;
  v.img.onload();
  assert.equal(v.img.hidden,false);
  assert.equal(v.panel.hidden,false);
  assert.equal(v.panel.contains(video),false);
  assert.equal(video.dataset.awaitingPhoto,undefined);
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
    // The revision arrives on the live page. The old port is already closed.
    const changed = {...state, version:3, revision:'10:0'};
    again.confirm(changed);
    assert.deepEqual(JSON.parse(again.window.hauauGuestResume(row.id,scope)),{photos:true});
    assert.equal(again.img.src,first);
    assert.equal(again.img.hidden,false);
    assert.ok(again.videos.every(video=>!video.isConnected));
    again.confirm({...changed,photo:portrait});
    assert.equal(again.img.src,first);
    assert.equal(again.panel.hidden,false);
    again.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,scope);
    again.confirm(changed);
    assert.equal(again.img.hidden,true);
    assert.ok(again.videos.at(-1).isConnected);
  }
});

test('Home reload saves the fully visible public card in either swipe direction before the worker acknowledges it', () => {
  const project = binding.options.projectId;
  const other = {...row,id:'other',feedVideoUrl:'https://example.test/other.mp4'};
  for (const [from,to] of [[row,other],[other,row]]) {
    const storage = new Map();
    const home = visit('navigate',{memberHome:true,fromSignIn:true,storage});
    home.window.hauauAvatarViewer = () => home.login;
    home.confirm({...confirmed,selected:from.id,clipObjectUrl:'blob:outgoing',active:{cursor:'',page:{items:[row,other]}}});
    home.window.hauauGuestMedia(from.id,null,from.feedVideoUrl,false,'/home');
    home.videos.push({dataset:{avatar:to.id,source:to.feedVideoUrl},readyState:4,isConnected:true,
      getBoundingClientRect:()=>({height:100}),currentTime:3.25,duration:12,playbackRate:1,paused:false});
    home.window.hauauBindHomeReloadPage(login => {
      assert.equal(login,home.login);
      return to.id;
    });
    home.events.pagehide({persisted:false});
    const saved = JSON.parse(storage.get('hauau.playback.v1.'+JSON.stringify([project,'/home',home.login])));
    assert.equal(saved.selected,to.id);
    assert.equal(saved.media.id,to.id);
    assert.equal(saved.media.seconds,3.25);
    assert.equal(saved.media.video,to.feedVideoUrl);
    assert.notEqual(saved.media.decoderUrl,'blob:outgoing');
    const next = visit('reload',{memberHome:true,storage});
    assert.equal(next.sent.find(m=>m.type === 'open').homeReload,true);
    assert.equal(next.sent.find(m=>m.type === 'open').saved.selected,to.id);
  }
});

test('a tab upgraded from an older Home worker retains its card and uses the new protocol across refreshes', () => {
  const project = binding.options.projectId;
  const account = JSON.stringify({project,uid:'viewer',login:1});
  const name = 'hauau.playback.v1.'+JSON.stringify([project,'/home',account]);
  const saved = {...confirmed,account,until:Date.now()+60000,media:{...checkpoint,account}};
  const storage = new Map([
    [name,JSON.stringify(saved)],
    [name+'.tab.'+account,'legacy-worker'],
    [name+'.upgradeWorker',JSON.stringify({build:'release-1',worker:'legacy-worker'})],
  ]);
  const opened = visit('reload',{memberHome:true,storage});
  const worker = opened.ports[0];
  assert.notEqual(worker.workerName,'legacy-worker');
  assert.equal(new URL(worker.workerUrl).searchParams.get('home'),'home-reload-v10');
  assert.equal(opened.sent.find(m=>m.type === 'open').saved.selected,row.id);
  const again = visit('reload',{memberHome:true,storage});
  assert.equal(again.ports[0].workerUrl,worker.workerUrl);
  assert.equal(again.ports[0].workerName,worker.workerName);
  const mac=visit('reload',{memberHome:true,storage,vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'});
  assert.equal(new URL(mac.ports[0].workerUrl).searchParams.get('home'),'home-safari-v15');
  assert.equal(mac.sent.find(m=>m.type==='open').saved.selected,row.id);
});

test('a same-card Home visibility update preserves the confirmed position and image before pagehide', () => {
  const storage=new Map(), options={memberHome:true,storage,vendor:'Apple Computer, Inc.'};
  const initial=visit('reload',options);
  initial.confirm(confirmed);
  initial.video.currentTime=5.75;
  initial.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,'/home');
  initial.events.pagehide({persisted:false});
  const name='hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'/home',initial.login]);
  const before=JSON.parse(storage.get(name)).media;
  assert.ok(before.frame);
  const again=visit('reload',{...options,configureVideo:v=>{v.readyState=0;}});
  again.window.hauauAvatarViewer=()=>again.login;
  again.confirm(confirmed);
  const mark=()=>again.window.hauauMarkVisibleHomePage('hauau.home.private.'+again.login,row.id);
  again.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,'/home');
  mark();
  const current=JSON.parse(storage.get(name)).media;
  assert.equal(current.seconds,5.75);
  assert.equal(current.frame,before.frame);
  assert.equal(current.account,again.login);
  assert.equal(current.revision,confirmed.revision);
  again.video.currentTime=7.6;
  again.video.readyState=3;
  mark();
  again.confirm(confirmed);
  assert.equal(JSON.parse(storage.get(name)).media.seconds,7.6);
  again.window.hauauGuestMedia(row.id,'photo',row.feedVideoUrl,true,'/home');
  mark();
  assert.equal(JSON.parse(storage.get(name)).media.frame,undefined);
  assert.equal(JSON.parse(storage.get(name)).media.photos,true);
});

test('Home saves the centered public neighbor before scroll-end, keeps it through a late worker reply and reverses a withdrawn drag', () => {
  const other = {...row,id:'other',feedVideoUrl:'https://example.test/other.mp4'};
  const storage = new Map(), home = visit('navigate',{memberHome:true,fromSignIn:true,storage});
  home.window.hauauAvatarViewer = () => home.login;
  const from = {...confirmed,selected:row.id,active:{cursor:'',page:{items:[row,other]}}};
  const key = 'hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'/home',home.login]);
  const mark = id => home.window.hauauMarkVisibleHomePage('hauau.home.private.'+home.login,id);
  home.confirm(from);
  home.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,'/home');
  mark(other.id);
  assert.equal(JSON.parse(storage.get(key)).selected,other.id);
  home.confirm(from);
  assert.equal(JSON.parse(storage.get(key)).media.id,other.id);
  mark(row.id);
  assert.equal(JSON.parse(storage.get(key)).selected,row.id);
  mark(other.id);
  home.window.hauauBindHomeReloadPage(() => null); // Detached pager at pagehide.
  home.events.pagehide({persisted:false});
  assert.equal(JSON.parse(storage.get(key)).selected,other.id);
  const next = visit('reload',{memberHome:true,storage});
  assert.equal(next.sent.find(m=>m.type === 'open').saved.selected,other.id);
});

test('Home reload retains the settled card for an incomplete swipe and ignores an unknown/private target', () => {
  for (const target of [row.id,'private-card']) {
    const storage = new Map();
    const home = visit('navigate',{memberHome:true,fromSignIn:true,storage});
    home.window.hauauAvatarViewer = () => home.login;
    home.confirm(confirmed);
    home.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,'/home');
    home.window.hauauBindHomeReloadPage(() => target);
    home.events.pagehide({persisted:false});
    const name = 'hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'/home',home.login]);
    assert.equal(JSON.parse(storage.get(name)).selected,row.id);
    assert.ok(!storage.get(name).includes('private-card'));
  }
});

test('an immediate Home refresh checkpoints and replays the last interactive media choice before Flutter paints or saves', () => {
  const project = binding.options.projectId;
  const card = {...row, imageUrls:['photo'], avatarImageUrl:'portrait'};
  const state = {...confirmed,active:{page:{items:[card]}}};
  for (const photos of [true,false]) {
    const storage = new Map([['owner.start.v1.'+project+'.heroPhotoIds',
      JSON.stringify({uid:'viewer',login:1,data:photos ? [] : [row.id]})]]);
    // The startup shell is already gone, and Flutter last reported the opposite mode.
    const home = visit('navigate',{memberHome:true,fromSignIn:true,storage});
    home.window.hauauAvatarViewer = () => home.login;
    home.confirm(state);
    home.window.hauauGuestMedia(row.id,'photo',row.feedVideoUrl,!photos,'/home');
    home.window.hauauPendingHomeMedia(row.id,!photos);
    home.window.hauauPendingHomeMedia(row.id,photos);
    home.window.hauauPendingHomeMedia('other',null);
    assert.equal(JSON.parse(home.window.hauauGuestResume(row.id,'/home')).photos,photos);
    assert.equal(home.window.hauauTakeAvatarToolbarAction(row.id,true),'');
    home.events.pagehide({persisted:false});
    const name = 'hauau.playback.v1.'+JSON.stringify([project,'/home',home.login]);
    assert.equal(JSON.parse(storage.get(name)).media.photos,photos);
    const action = photos ? 'photos' : 'video';
    assert.equal(JSON.parse(storage.get(name+'.mediaClick')).action,action);

    for (const withShell of [true,false]) {
      const again = visit('reload',{memberHome:true,fromSignIn:!withShell,storage:new Map(storage)});
      again.confirm(state);
      if (withShell) assert.equal(again.img.hidden,!photos);
      assert.equal(JSON.parse(again.window.hauauGuestResume(row.id,'/home')).photos,photos);
      assert.equal(again.window.hauauTakeAvatarToolbarAction(row.id,false),'');
      assert.equal(again.window.hauauTakeAvatarToolbarAction(row.id,true),action);
      assert.equal(again.window.hauauTakeAvatarToolbarAction(row.id,true),'');
      assert.ok(!again.saved.has(name+'.mediaClick'));
    }
  }
});

test('a completed, superseded or unconfirmed Home media write creates no reload action', () => {
  for (const discard of ['completed','changed clip','changed revision','private','another account']) {
    const storage = new Map();
    const v = visit('navigate',{memberHome:true,storage});
    v.window.hauauAvatarViewer = () => v.login;
    const card = {...row,isPublic:discard !== 'private'};
    v.confirm({...confirmed,active:{page:{items:[card]}}});
    v.window.hauauPendingHomeMedia(row.id,true);
    if (discard === 'completed') v.window.hauauPendingHomeMedia(row.id,null);
    if (discard === 'changed clip') {
      v.confirm({...confirmed,active:{page:{items:[{...row,feedVideoUrl:'https://example.test/next.mp4'}]}}});
    }
    if (discard === 'changed revision') v.confirm({...confirmed,revision:'10:0'});
    if (discard === 'another account') v.window.hauauAvatarViewer = () => 'another account';
    v.events.pagehide({persisted:false});
    assert.ok(![...storage.keys()].some(key => key.endsWith('.mediaClick')),discard);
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

test('Favorites and its opening detail select the same released gallery slide for the authenticated viewer', () => {
  const v = visit('navigate',{fromFavorites:true});
  v.window.hauauAvatarViewer = () => v.login;
  const project = binding.options.projectId, urls = ['cover','selected'];
  const name = 'hauau.playback.v1.'+JSON.stringify([project,row.id,v.login]);
  const card = {...row,avatarImageUrl:'portrait',imageUrls:urls};
  const media = {id:row.id,revision:'v1',account:v.login,photo:'selected',photos:true};
  const state = {revision:'v1',selected:row.id,account:v.login,until:Date.now()+10000,active:{page:{items:[card]}},media};
  const read = () => v.window.hauauGuestResume(row.id,row.id);
  v.saved.set(name,JSON.stringify(state));
  assert.deepEqual(JSON.parse(read()),{photo:'selected'});
  assert.deepEqual(JSON.parse(v.window.hauauFavoriteFeedRows(project,'viewer',1,'v1',JSON.stringify([row.id])))[0].imageUrls, urls);
  v.location.hash = '#/feed/'+row.id+'?from=favorites';
  assert.deepEqual(JSON.parse(read()),{photo:'selected'});
  for (const invalid of [{...state,media:{...media,revision:'before'}},
    {...state,active:{page:{items:[{...card,isPublic:false}]}}},
    {...state,active:{page:{items:[{...card,imageUrls:['cover']}]}}}]) {
    v.saved.set(name,JSON.stringify(invalid));
    assert.equal(read(),'');
  }
  v.saved.set(name,JSON.stringify(state));
  v.window.hauauAvatarViewer = () => null;
  assert.equal(read(),'');
});

test('a favorite swipe previews only the confirmed public neighbor in its selected medium', () => {
  for (const photos of [true,false]) {
    const v = visit('navigate',{fromFavorites:true});
    v.window.hauauAvatarViewer = () => v.login;
    const media = {...checkpoint,account:v.login,frame:'data:image/webp;base64,dmlkZW8='};
    v.saved.set(key+'.'+binding.build+'.'+row.id,JSON.stringify({...confirmed,media}));
    const slot = {style:{}, toggleAttribute(name,value){this[name]=value;}, removeAttribute(name){delete this[name];}, querySelector:()=>null, replaceChildren(element){this.firstElementChild = element;}};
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

test('a late public favorite photo paints in the committed swipe slot without borrowing another card', () => {
  const v = visit('navigate',{directFavorite:true});
  v.window.hauauAvatarViewer = () => v.login;
  v.location.hash = '#/feed/private?view=owner&from=favorites';
  v.home.dataset.ownerAvatar = 'private';
  const slot = {style:{}, toggleAttribute(name,value){this[name]=value;}, removeAttribute(name){delete this[name];}, querySelector:()=>null, replaceChildren(element){this.firstElementChild = element;}};
  const stop = v.window.hauauFavoriteSwipePreview(row.id,slot,v.login,true);
  v.location.hash = '#/feed/'+row.id+'?from=favorites';
  const card = {...row, avatarImageUrl:'portrait', imageUrls:['confirmed-photo']};
  const confirm = (items,version) => v.confirm({...confirmed,version,active:{page:{items}}});
  confirm([card],3);
  assert.equal(slot.firstElementChild?.src,'confirmed-photo');
  assert.equal(v.panel.rail,undefined,'the private predecessor must keep its own caption and rail');
  v.home.dataset = {publicAvatar:'other'};
  confirm([card],4);
  assert.equal(v.panel.rail,undefined,'another public address cannot own this card either');
  confirm([],5);
  assert.equal(slot.firstElementChild,undefined);
  stop();
});

test('the public favorite route keeps its decoded swipe photo until Flutter takes over', () => {
  const v = visit('navigate',{directFavorite:true});
  v.window.hauauAvatarViewer = () => v.login;
  v.location.hash = '#/feed/private?view=owner&from=favorites';
  const slot = () => ({style:{}, toggleAttribute(name,value){this[name]=value;}, removeAttribute(name){delete this[name];}, querySelector:()=>null,
    replaceChildren(child){this.firstElementChild = child;}});
  const swipe = slot(), target = slot();
  const url = 'confirmed-photo';
  const card = {...row, avatarImageUrl:'portrait', imageUrls:[url]};
  const confirm = (items,version) => v.confirm({...confirmed,version,active:{page:{items}}});
  const stop = v.window.hauauFavoriteSwipePreview(row.id,swipe,v.login,true);
  confirm([card],3);
  const photo = swipe.firstElementChild;
  const ready = (login = v.login, image = url) => v.window.hauauReadyFavoritePhoto(row.id,login,image);
  assert.equal(ready(),null,'a neighbor cannot replace the current medium');
  v.window.hauauWarmFavorite(row.id);
  v.location.hash = '#/feed/'+row.id+'?from=favorites';
  assert.equal(ready(),photo);
  assert.equal(ready('different-login'),null);
  assert.equal(ready(v.login,'portrait'),null);
  photo.complete = false;
  assert.equal(ready(),null);
  photo.complete = true;
  stop();
  const detach = v.window.hauauFavoriteSwipePreview(row.id,target,v.login,true,url);
  assert.equal(target.firstElementChild,photo,'reuse the decoded element across route replacement');
  confirm([],4);
  assert.equal(ready(),null);
  assert.equal(target.firstElementChild,undefined,'withdrawal also clears the mounted handoff');
  detach();
});

test('the selected favorite takes the playing preview and its slot together', () => {
  const v = visit('navigate',{fromFavorites:true});
  v.window.hauauAvatarViewer = () => v.login;
  v.window.hauauWarmFavorite(row.id);
  const slot = {style:{}, toggleAttribute(name,value){this[name]=value;}, removeAttribute(name){delete this[name];},replaceChildren(child){this.firstElementChild = child;}};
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
  const state = next.panel.rail.querySelector('[data-panel-paint=rail]').state;
  assert.equal(state.hearts,4);
  assert.equal(state.previewOnly,false);
  assert.equal(state.signedIn,false);
  assert.equal(state.favoriteSelected,undefined);
});

test('a public avatar paints during sign-in restoration and its marked star waits for the same login', async () => {
  const options = {directAvatar:true, signedIn:true, storage:new Map()};
  const first = visit('navigate',options);
  first.window.hauauAvatarViewer = () => first.login;
  first.confirm(confirmed);
  first.window.hauauPresentAvatarRail(row.id,first.login,JSON.stringify({signedIn:true,ready:true,
    hearts:0,count:0,visible:true,favoriteConfirmed:true,favoriteSelected:true}));
  first.events.pagehide({persisted:false});
  const railKey = 'hauau.avatar.rail.' + binding.options.projectId + '.detail';
  const saved = JSON.parse(options.storage.get(railKey));
  options.storage.set(railKey,JSON.stringify({...saved,build:'previous-compatible-release'}));
  const next = visit('reload',options);
  let painted = false;
  next.window.hauauHeroMedia = {watch(){}, reveal(){ painted = true; }};
  next.confirm(confirmed);
  const rail = next.panel.rail.querySelector('[data-panel-paint=rail]');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(painted,true);
  assert.notEqual(rail.state.favoriteSelected,true);
  next.window.hauauAvatarViewer = () => next.login;
  next.events['hauau-avatar-viewer']();
  assert.equal(rail.state.favoriteSelected,true);
  assert.equal(rail.state.hearts,0);
  assert.equal(rail.state.count,0);
  next.window.hauauPresentAvatarRail(row.id,next.login,JSON.stringify({signedIn:true,readError:true}));
  next.events.pagehide({persisted:false});
  assert.equal(options.storage.has(railKey),false);
});

test('a reloaded public favorite paints its first personal controls with the verified heart and star', () => {
  const options = {directFavorite:true,storage:new Map(),railWorkers:[]};
  const state = {...confirmed, active:{page:{items:[{...row, publicationEpoch:7}]}}};
  const first = visit('navigate',options);
  first.window.hauauAvatarViewer = () => first.login;
  first.confirm(state);
  const present = (v, fields) => JSON.parse(v.window.hauauPresentAvatarRail(row.id,v.login,
    JSON.stringify({signedIn:true,ready:true,hearts:1,count:0,visible:true,...fields})));
  present(first,{heartConfirmed:true,liked:true,favoriteConfirmed:true,favoriteSelected:true});
  options.railWorkers.at(-1).onmessage({data:{sameViewer:true}});
  first.events.pagehide({persisted:false});
  const fresh = () => visit('reload',{...options,storage:new Map(options.storage)});
  const next = fresh();
  next.confirm(state);
  assert.equal(next.panel.rail, undefined);
  const viewer = options.railWorkers.at(-1);
  viewer.onmessage({data:{sameViewer:true}});
  const firstRail = next.panel.rail.querySelector('[data-panel-paint=rail]').state;
  assert.equal(firstRail.hearts,1);
  assert.equal(firstRail.liked,true);
  assert.equal(firstRail.favoriteSelected,true);
  // Flutter can mount before its page-level Auth observer and independent marks.
  const pending = {heartConfirmed:false,liked:false,favoriteConfirmed:false,favoriteSelected:false};
  assert.equal(present(next,pending).liked,true);
  assert.equal(present(next,pending).favoriteSelected,true);
  viewer.onmessage({data:{sameViewer:false}});
  assert.notEqual(next.panel.rail.querySelector('[data-panel-paint=rail]').state.liked,true);
  assert.notEqual(next.panel.rail.querySelector('[data-panel-paint=rail]').state.favoriteSelected,true);
  for (const avatar of [{...row,publicationEpoch:8},{...row,isPublic:false,publicationEpoch:7}]) {
    const changed = fresh();
    options.railWorkers.at(-1).onmessage({data:{sameViewer:true}});
    changed.confirm({...state,active:{page:{items:[avatar]}}});
    assert.notEqual(changed.panel.rail.querySelector('[data-panel-paint=rail]').state.liked,true);
    assert.notEqual(present(changed,{...pending,privateVisitor:!avatar.isPublic}).favoriteSelected,true);
  }
});

test('a committed public favorite swipe preserves the destination rail through an immediate reload', () => {
  const options = {directFavorite:true,storage:new Map(),railWorkers:[]};
  const key = 'hauau.avatar.rail.'+binding.options.projectId+'.detail';
  const state = {...confirmed,active:{page:{items:[{...row,publicationEpoch:7}]}}};
  const first = visit('reload',{...options,fromFavorites:true,directFavorite:false});
  first.window.hauauAvatarViewer = () => first.login;
  first.location.hash = '#/feed/private?view=owner&from=favorites';
  const slot = {style:{}, toggleAttribute(name,value){this[name]=value;}, removeAttribute(name){delete this[name];},replaceChildren(element){this.firstElementChild=element;}};
  first.window.hauauFavoriteSwipePreview(row.id,slot,first.login,false);
  first.confirm(state);
  // Flutter already painted the target heart over the media drag. Its route
  // is still private, so a withdrawn gesture cannot publish this checkpoint.
  first.window.hauauPresentAvatarRail(row.id,first.login,JSON.stringify({signedIn:true,ready:false,
    publicationEpoch:7,heartConfirmed:true,liked:true}));
  first.window.hauauCommitPublicFavoriteSwipe(row.id,first.login,'{}');
  assert.equal(first.saved.has(key),false);
  first.location.hash = '#/feed/'+row.id+'?from=favorites';
  const marks = {publicationEpoch:7,swipeCounts:{hearts:1,comments:1},favoriteConfirmed:true,favoriteSelected:true};
  first.window.hauauCommitPublicFavoriteSwipe(row.id,'another login',JSON.stringify(marks));
  first.window.hauauCommitPublicFavoriteSwipe(row.id,first.login,JSON.stringify({...marks,publicationEpoch:8}));
  assert.equal(first.saved.has(key),false);
  first.window.hauauCommitPublicFavoriteSwipe(row.id,first.login,JSON.stringify(marks));
  assert.equal(JSON.parse(first.saved.get(key)).id,row.id);
  // No completed navigation, widget rebuild or late target read before reload.
  first.events.pagehide({persisted:false});
  const next = visit('reload',options);
  next.confirm(state);
  options.railWorkers.at(-1).onmessage({data:{sameViewer:true}});
  const values = next.panel.rail.querySelector('[data-panel-paint=rail]').state;
  assert.equal(values.heartKnown,true);
  assert.equal(values.liked,true);
  assert.equal(values.hearts,1);
  assert.equal(values.count,1);
  assert.equal(values.favoriteSelected,true);
  const old = new Map(options.storage);
  next.window.hauauAvatarViewer = () => next.login;
  next.window.hauauCommitPublicFavoriteSwipe(row.id,next.login,JSON.stringify({...marks,
    swipeCounts:{hearts:0,comments:0},heartConfirmed:true,liked:false,favoriteSelected:false}));
  assert.equal(JSON.parse(next.saved.get(key)).value.count,0);
  assert.equal(JSON.parse(next.saved.get(key)).value.liked,false);
  assert.equal(JSON.parse(next.saved.get(key)).value.favoriteSelected,false);
  for (const changed of [{...row,publicationEpoch:8},{...row,isPublic:false,publicationEpoch:7}]) {
    const reload = visit('reload',{...options,storage:new Map(old)});
    options.railWorkers.at(-1).onmessage({data:{sameViewer:true}});
    reload.confirm({...state,active:{page:{items:[changed]}}});
    const rejected = reload.panel.rail.querySelector('[data-panel-paint=rail]').state;
    assert.notEqual(rejected.liked,true);
    assert.notEqual(rejected.count,1);
  }
});

test('a fresh favorite handoff keeps the active slide and marks through delayed confirmation; expired marks stay unavailable', async () => {
  let time = Date.now();
  class Clock extends Date { static now() { return time; } }
  const options = {directFavorite:true,storage:new Map(),railWorkers:[],clock:Clock};
  const card = {...row,avatarImageUrl:'portrait.jpg',imageUrls:['first.jpg','last.jpg']};
  const state = {...confirmed,active:{page:{items:[card]}}};
  const first = visit('navigate',options);
  first.window.hauauAvatarViewer = () => first.login;
  first.window.hauauGuestWatch(binding.options.projectId,()=>{},row.id);
  first.confirm(state);
  first.window.hauauPresentAvatarRail(row.id,first.login,JSON.stringify({signedIn:true,ready:true,
    hearts:1,count:0,heartConfirmed:true,liked:true,favoriteConfirmed:true,favoriteSelected:true}));
  options.railWorkers.at(-1).onmessage({data:{sameViewer:true}});
  first.dismissHome();
  first.window.hauauGuestMedia(row.id,'first.jpg',null,true,row.id);
  [...first.timers].find(([,delay]) => delay === 30000)[0]();
  time += 60 * 60 * 1000;
  first.window.hauauGuestMedia(row.id,'last.jpg',null,true,row.id);
  first.events.pagehide({persisted:false});
  const receipt = new Map(options.storage);
  const savedAt = time;
  const next = visit('reload',{...options,storage:new Map(receipt)});
  time += 6100;
  options.railWorkers.at(-1).onmessage({data:{sameViewer:true}});
  next.confirm(state);
  await next.window.hauauPrepareGuestPhoto(row.id,'last.jpg');
  assert.equal(next.img.dataset.heroPhoto,'last.jpg');
  const frame = next.panel.rail.querySelector('[data-panel-paint=rail]');
  assert.equal(frame.state.liked,true);
  assert.equal(frame.state.favoriteSelected,true);
  assert.equal(frame.state.hearts,1);
  next.panel.rail.click({target:{closest:()=>({dataset:{shortcut:'fanclub'}})}});
  assert.equal(JSON.parse(frame.dataset.railIntent).action,'fanclub');
  assert.equal(frame.dataset.intentLogin,next.login);
  const expired = visit('reload',{...options,storage:receipt});
  expired.window.hauauAvatarViewer = () => expired.login;
  expired.confirm(state);
  assert.notEqual(expired.panel.rail.querySelector('[data-panel-paint=rail]').state.liked,true);
  for (const age of [4999,5000]) {
    class Arrival extends Date { static now() { return savedAt + age; } }
    const visitAtLimit = visit('reload',{...options,storage:new Map(receipt),clock:Arrival});
    visitAtLimit.window.hauauAvatarViewer = () => visitAtLimit.login;
    visitAtLimit.confirm(state);
    const marks = visitAtLimit.panel.rail.querySelector('[data-panel-paint=rail]').state;
    assert.equal(marks.liked === true,age < 5000);
    assert.equal(marks.favoriteSelected === true,age < 5000);
  }
});

test('a favorite checkpoints the last photo toggle synchronously and reloads that photo before the save returns', async () => {
  const project = binding.options.projectId, epoch = 7;
  const card = {...row,publicationEpoch:epoch,imageUrls:['dog.jpg'],avatarImageUrl:'portrait.jpg'};
  const confirmedCard = {...confirmed,active:{page:{items:[card]}}};
  const storage = new Map([['owner.start.v1.'+project+'.heroPhotoIds',
    JSON.stringify({uid:'viewer',login:1,data:[]})]]);
  const tab = visit('navigate',{directFavorite:true,fromSignIn:true,storage});
  tab.window.hauauAvatarViewer = () => tab.login;
  tab.confirm(confirmedCard);
  const playbackKey = 'hauau.playback.v1.'+JSON.stringify([project,row.id,tab.login]);
  tab.window.hauauGuestMedia(row.id,'dog.jpg',row.feedVideoUrl,true,row.id);
  for (const photos of [false,true]) {
    tab.window.hauauPendingHomeMedia(row.id,photos,row.id);
    assert.equal(JSON.parse(storage.get(playbackKey)).media.photos,photos);
  }
  tab.events.pagehide({persisted:false});
  const next = visit('reload',{directFavorite:true,storage});
  next.confirm(confirmedCard);
  assert.equal(next.img.hidden,false);
  assert.equal(next.videos.some(video => video.isConnected && !video.paused),false);
  await next.window.hauauPrepareGuestPhoto(row.id,'dog.jpg');
  assert.equal(next.img.src,'dog.jpg');
  assert.equal(next.window.hauauTakeAvatarToolbarAction(row.id,true),'photos');
});

test('a favorite opened from Flutter before its directory arrives carries its verified marks past an unrelated Home checkpoint', () => {
  const options = {directFavorite:true,storage:new Map(),railWorkers:[]};
  const otherKey = 'hauau.avatar.rail.'+binding.options.projectId;
  options.storage.set(otherKey,JSON.stringify({id:'another-avatar',date:Date.now()-60000}));
  const detail = visit('navigate',options);
  detail.window.hauauAvatarViewer = () => detail.login;
  const input = {signedIn:true,ready:true,publicationEpoch:7,hearts:1,liked:true,
    heartConfirmed:true,favoriteSelected:true,favoriteConfirmed:true};
  detail.window.hauauPresentAvatarRail(row.id,detail.login,JSON.stringify(input));
  detail.events.pagehide({persisted:false});
  const fresh = new Map(options.storage);
  const state = {...confirmed,active:{page:{items:[{...row,publicationEpoch:7}]}}};
  const next = visit('reload',options);
  next.confirm(state);
  assert.equal(next.panel.rail,undefined);
  options.railWorkers.at(-1).onmessage({data:{sameViewer:true}});
  const rail = next.panel.rail.querySelector('[data-panel-paint=rail]').state;
  assert.equal(rail.hearts,1);
  assert.equal(rail.liked,true);
  assert.equal(rail.favoriteSelected,true);
  for (const changed of [{...row,publicationEpoch:8},{...row,isPublic:false,publicationEpoch:7}]) {
    const reload = visit('reload',{...options,storage:new Map(fresh)});
    options.railWorkers.at(-1).onmessage({data:{sameViewer:true}});
    reload.confirm({...state,active:{page:{items:[changed]}}});
    assert.notEqual(reload.panel.rail.querySelector('[data-panel-paint=rail]').state.liked,true);
  }
});

test('the first tap on a warm public favorite uses the current session and publication for its heart and star', () => {
  const v = visit('navigate',{fromFavorites:true,storage:new Map(),railWorkers:[]});
  const epoch = 7, card = {...row,publicationEpoch:epoch};
  v.window.hauauAvatarViewer = () => v.login;
  v.window.hauauBindPublicFavoriteMarks((id,publication,viewer) =>
    id === row.id && viewer === v.login && publication === epoch
      ? JSON.stringify({hearts:1,liked:true,favoriteSelected:true}) : '');
  v.window.hauauWarmFavorite(row.id);
  v.confirm({...confirmed,active:{page:{items:[card]}}});
  const section = {isConnected:true,append(cover){cover.isConnected=true;cover.parentNode=this;}};
  v.window.hauauOpenFavoriteCover(row.id,section);
  const frame = v.panel.rail.querySelector('[data-panel-paint=rail]');
  assert.equal(frame.state.liked,true);
  assert.equal(frame.state.heartKnown,true);
  assert.equal(frame.state.hearts,1);
  assert.equal(frame.state.favoriteSelected,true);
  v.confirm({...confirmed,version:3,revision:'10:0',active:{page:{items:[{...card,publicationEpoch:8}]}}});
  assert.notEqual(frame.state.liked,true);
});

test('the early public favorite cover restores only same-login and same-publication marks from the list reload', () => {
  function open(epoch, handoff, live) {
    const v = visit('reload',{fromFavorites:true,storage:new Map()});
    v.window.hauauAvatarViewer = () => v.login;
    if (live) v.window.hauauBindPublicFavoriteMarks(()=>JSON.stringify(live));
    v.window.hauauWarmFavorite(row.id);
    v.confirm({...confirmed,active:{page:{items:[{...row,publicationEpoch:epoch}]}}});
    const section = {isConnected:true,append(cover){cover.isConnected=true;cover.parentNode=this;}};
    v.window.hauauOpenFavoriteCover(row.id,section,{
      login:v.login,id:row.id,epoch:7,at:Date.now(),hearts:1,liked:true,...handoff
    });
    return v.panel.rail.querySelector('[data-panel-paint=rail]').state;
  }
  const first = open(7,{});
  assert.equal(first.hearts,1);
  assert.equal(first.liked,true);
  assert.equal(first.heartKnown,true);
  assert.equal(open(7,{}, {hearts:0,liked:false}).liked,false);
  for (const [epoch, handoff] of [[8,{}],[7,{login:'different'}],[7,{id:'different'}],
    [7,{at:Date.now()-5100}],[7,{at:Date.now()+1000}]]) {
    const rejected = open(epoch,handoff);
    assert.notEqual(rejected.liked,true);
    assert.notEqual(rejected.hearts,1);
  }
});

test('Home paints remembered marks only for the public card and the same live Firebase session', () => {
  const options = {memberHome:true,storage:new Map(),railWorkers:[]};
  const first = visit('navigate',options);
  first.window.hauauAvatarViewer = () => first.login;
  first.confirm(confirmed);
  first.window.hauauPresentAvatarRail(row.id,first.login,JSON.stringify({signedIn:true,ready:true,
    hearts:1,count:0,visible:true,heartConfirmed:true,liked:true,favoriteConfirmed:true,favoriteSelected:true}));
  options.railWorkers.at(-1).onmessage({data:{sameViewer:true}});
  first.events.pagehide({persisted:false});
  const next = visit('reload',options);
  next.confirm(confirmed);
  assert.equal(next.panel.rail,undefined);
  options.railWorkers.at(-1).onmessage({data:{sameViewer:true}});
  const rail = next.panel.rail.querySelector('[data-panel-paint=rail]');
  assert.equal(rail.state.liked,true);
  assert.equal(rail.state.favoriteSelected,true);
  options.railWorkers.at(-1).onmessage({data:{sameViewer:false}});
  assert.notEqual(rail.state.liked,true);
  assert.notEqual(rail.state.favoriteSelected,true);
});

test('a removed favorite stays unselected in the opening list cover and its detail despite an older selected rail', () => {
  const v = visit('navigate',{fromFavorites:true,storage:new Map()});
  v.window.hauauAvatarViewer = () => v.login;
  const state = {...confirmed,active:{page:{items:[{...row,publicationEpoch:7}]}}};
  let liveFavorite = true, lastFavorite = true;
  v.window.hauauBindPublicFavoriteMarks((id,epoch,login) =>
    id === row.id && epoch === 7 && login === v.login ? JSON.stringify({favoriteSelected:liveFavorite}) : '');
  v.window.hauauLastFavoriteSelection = (login,id) => login === v.login && id === row.id ? lastFavorite : null;
  v.window.hauauWarmFavorite(row.id);
  v.confirm(state);
  const section = {isConnected:true,append(cover){cover.isConnected=true;cover.parentNode=this;}};
  v.window.hauauOpenFavoriteCover(row.id,section);
  const rail = v.panel.rail.querySelector('[data-panel-paint=rail]');
  assert.equal(rail.state.favoriteSelected,true);
  liveFavorite = false;
  v.confirm(state);
  assert.equal(rail.state.favoriteSelected,false);
  v.location.hash = '#/feed/'+row.id+'?from=favorites';
  const present = fields => JSON.parse(v.window.hauauPresentAvatarRail(row.id,v.login,
    JSON.stringify({signedIn:true,ready:true,...fields}))).favoriteSelected;
  assert.equal(present({}),false);
  liveFavorite = undefined;
  lastFavorite = false;
  assert.equal(present({favoriteSelected:true,favoriteSaving:true}),true);
  assert.equal(present({}),false);
  assert.equal(present({favoriteSelected:true,favoriteConfirmed:true}),true);
  assert.equal(present({}),false);
  v.events.pagehide({persisted:false});
  const saved = JSON.parse(v.saved.get('hauau.avatar.rail.'+binding.options.projectId+'.detail'));
  assert.equal(saved.value.favoriteSelected,false);
});

test('Home immediately restores confirmed marks on a different public card after reload', () => {
  const options = {memberHome:true,storage:new Map()};
  const other = {id:'other',isPublic:true}, locked = {id:'private',isPublic:false};
  const state = {...confirmed,active:{page:{items:[row,other,locked]}}};
  const pending = {signedIn:true,ready:false,liked:false,favoriteSelected:false};
  const checked = {...pending,heartConfirmed:true,liked:true,favoriteConfirmed:true,favoriteSelected:true};
  const present = (v, id, fields) => JSON.parse(v.window.hauauPresentAvatarRail(id,v.login,JSON.stringify(fields)));
  const first = visit('navigate',options);
  first.window.hauauAvatarViewer = () => first.login;
  first.confirm(state);
  present(first,row.id,checked);
  present(first,locked.id,checked);
  first.confirm({...state,selected:other.id});
  present(first,other.id,{...pending,heartConfirmed:true,favoriteConfirmed:true});
  first.events.pagehide({persisted:false});
  const stored = JSON.parse(options.storage.get('hauau.avatar.rail.'+binding.options.projectId+'.homeMarks'));
  assert.deepEqual(stored.cards.map(card=>card.id),[row.id,other.id]);
  assert.deepEqual(Object.keys(stored.cards[0]).sort(),['id','epoch','liked','favoriteSelected'].sort());
  function reload(edition) {
    const v = visit('reload',{...options,storage:new Map(options.storage)});
    v.confirm({...edition,selected:other.id});
    return v;
  }
  const next = reload(state);
  assert.equal(present(next,row.id,pending).liked,false);
  next.window.hauauAvatarViewer = () => next.login;
  // Flutter already paints the incoming card; the worker still selects the outgoing card.
  const incoming = present(next,row.id,pending);
  assert.equal(incoming.liked,true);
  assert.equal(incoming.favoriteSelected,true);
  assert.equal(incoming.heartConfirmed,undefined);
  const privateStart = visit('reload',{...options,storage:new Map(options.storage)});
  privateStart.window.hauauAvatarViewer = () => privateStart.login;
  privateStart.confirm({...state,selected:locked.id});
  assert.equal(present(privateStart,locked.id,{...pending,privateVisitor:true}).liked,false);
  assert.equal(present(privateStart,row.id,pending).liked,true);
  assert.equal(present(next,other.id,pending).liked,false);
  assert.equal(present(next,locked.id,pending).liked,false);
  assert.equal(present(next,row.id,{...pending,privateVisitor:true}).liked,false);
  const saving = present(next,row.id,{...pending,pendingHeart:false,favoriteSaving:true});
  assert.equal(saving.pendingHeart,false);
  assert.equal(saving.favoriteSelected,false);
  present(next,row.id,{...pending,heartConfirmed:true,favoriteConfirmed:true});
  assert.equal(present(next,row.id,pending).liked,false);
  assert.equal(present(next,row.id,pending).favoriteSelected,false);
  for (const edition of [{...state,revision:'10:0'},
      {...state,active:{page:{items:[{...row,publicationEpoch:7},other]}}}]) {
    const v = reload(edition);
    v.window.hauauAvatarViewer = () => v.login;
    assert.equal(present(v,row.id,pending).liked,false);
  }
  const stale = reload(state);
  const renewed = JSON.stringify({...JSON.parse(stale.login),login:2});
  stale.window.hauauAvatarViewer = () => renewed;
  assert.equal(JSON.parse(stale.window.hauauPresentAvatarRail(row.id,renewed,JSON.stringify(pending))).liked,false);
});

test('after a build change the first Home rail uses the selected public card’s count and verified heart', () => {
  const options = {memberHome:true,storage:new Map(),railWorkers:[]};
  const other = {id:'other',isPublic:true};
  const state = {...confirmed,active:{page:{items:[row,other]}}};
  const first = visit('navigate',options);
  first.window.hauauAvatarViewer = () => first.login;
  first.confirm(state);
  const present = (v, id, fields) => JSON.parse(v.window.hauauPresentAvatarRail(id,v.login,JSON.stringify({signedIn:true,...fields})));
  present(first,row.id,{ready:true,hearts:1,count:0,liked:true,heartConfirmed:true,favoriteSelected:true,favoriteConfirmed:true});
  // The outgoing directory worker last selected a different card.
  first.confirm({...state,selected:other.id});
  present(first,other.id,{ready:true,hearts:0,count:0,liked:false,heartConfirmed:true});
  options.railWorkers.at(-1).onmessage({data:{sameViewer:true}});
  first.events.pagehide({persisted:false});
  const next = visit('reload',{...options,build:'new-compatible-build'});
  next.confirm(state);
  assert.equal(next.panel.rail,undefined);
  options.railWorkers.at(-1).onmessage({data:{sameViewer:true}});
  const rail = next.panel.rail.querySelector('[data-panel-paint=rail]');
  assert.equal(rail.state.hearts,1);
  assert.equal(rail.state.previewOnly,false);
  assert.equal(rail.state.liked,true);
  assert.equal(rail.state.heartKnown,true);
  assert.equal(rail.state.favoriteSelected,true);
  next.window.hauauAvatarViewer = () => next.login;
  const pending = present(next,row.id,{ready:false,liked:false,heartConfirmed:false});
  assert.equal(pending.liked,true);
  assert.equal(pending.heartKnown,true);
  assert.equal(pending.swipeCounts.hearts,1);
  const refreshed = present(next,row.id,{ready:true,hearts:0,count:0,liked:false,heartConfirmed:true});
  assert.equal(refreshed.liked,false);
  assert.equal(refreshed.hearts,0);
  const edited = visit('reload',{...options,build:'new-compatible-build'});
  edited.window.hauauAvatarViewer = () => edited.login;
  edited.confirm({...state,active:{page:{items:[{...row,publicationEpoch:7},other]}}});
  assert.equal(edited.panel.rail.querySelector('[data-panel-paint=rail]').state.hearts,undefined);
});

test('Mac Chromium Home warms the confirmed neighboring photo original once before selection',async()=>{
  const url='https://example.test/park.jpg';
  const neighbor={id:'park',isPublic:true,avatarImageUrl:url,publicationEpoch:7};
  const page=(item,revision=confirmed.revision)=>({...confirmed,revision,active:{page:{items:[row,item]}}});
  for(const mode of ['same','cachedPortrait','private','revision','otherLogin','epoch','noStore','video']){
    const v=visit('reload',{memberHome:true,storage:new Map(),vendor:'Google Inc.',
      userAgentData:{platform:'macOS',mobile:false,brands:[{brand:'Chromium'}]},
      requestApi:{prototype:{isReloadNavigation:false}},fetchPhoto:async source=>{
        reads.push(source);
        return {ok:true,headers:new Headers({'cache-control':mode==='noStore'?'no-store':'public'}),
          blob:async()=>new Blob(['original'])};
      }});
    const reads=[];
    const item={...neighbor,isPublic:mode!=='private',
      ...(mode==='video'?{hasFeedVideo:true,feedVideoUrl:'https://example.test/v.mp4'}:{})};
    if(mode!=='same')v.window.hauauPrepareOwnerPortrait=async()=> 'data:image/webp;base64,cGFyaw==';
    const original=()=>v.window.hauauGuestPoster(url,false,'/home');
    assert.equal(original(),url);
    v.confirm(page(item));
    await v.window.hauauPrepareGuestPhoto(item.id,url);
    await new Promise(resolve=>setImmediate(resolve));
    const expected=mode!=='private'&&mode!=='video';
    assert.deepEqual(reads,expected?[url]:[],mode);
    if(!expected||mode==='noStore'){assert.equal(original(),url);continue;}
    const source=original();
    assert.match(source,/^blob:/,mode);
    if(mode==='otherLogin')v.window.hauauAvatarViewer=()=>'other';
    if(mode==='epoch')v.confirm(page({...item,publicationEpoch:8}));
    if(mode==='revision')v.confirm(page({...item,isPublic:false},'10:0'));
    if(mode==='same'||mode==='cachedPortrait'){
      v.confirm({...page(item),selected:item.id});
      assert.equal(original(),source);
      assert.deepEqual(reads,[url]);
    }else assert.notEqual(original(),source,mode);
    v.events.pagehide({persisted:false});
  }
});

test('a WebKit Home reload reuses small public neighbor portraits only for the confirmed card edition', async () => {
  const options = {memberHome:true,storage:new Map(),vendor:'Apple Computer, Inc.'};
  const next = {...row,id:'park',avatarImageUrl:'https://example.test/park.jpg',publicationEpoch:7};
  const page = (item,revision=confirmed.revision)=>({...confirmed,revision,active:{page:{items:[row,item]}}});
  const first = visit('navigate',options);
  const frame = 'data:image/jpeg;base64,cGFyaw==';
  first.window.hauauPrepareOwnerPortrait = async ()=>frame;
  first.confirm(page(next));
  await new Promise(resolve=>setImmediate(resolve));
  first.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,'/home');
  first.events.pagehide({persisted:false});
  for (const reason of ['same','revoked','epoch','source','revision','build']) {
    let reads = 0;
    const item = {...next};
    if (reason==='epoch') item.publicationEpoch++;
    if (reason==='revoked') item.isPublic=false;
    if (reason==='source') item.avatarImageUrl+='?v=2';
    const session = visit('reload',{...options,storage:new Map(options.storage),
      build:reason==='build'?'new':binding.build,fetchPhoto:async()=>{reads++;return {ok:false};}});
    const portrait = ()=>session.window.hauauGuestPoster(item.avatarImageUrl,true,'/home');
    assert.equal(portrait(),item.avatarImageUrl,'wait for public directory');
    session.confirm(page(item,reason==='revision'?'10:0':confirmed.revision));
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(portrait(),reason==='same'?frame:item.avatarImageUrl,reason);
    assert.equal(reads,reason==='same'||reason==='revoked'?0:1,reason);
    assert.equal(session.window.hauauGuestPoster(item.avatarImageUrl,false,'/home'),item.avatarImageUrl);
    session.window.hauauAvatarViewer = () => session.login;
    session.window.hauauGuestSelect(item.id,'/home');
    const hint = session.sent.find(data=>data.type==='select')?.portraitCached;
    if (reason==='same') {
      assert.equal(hint?.url,item.avatarImageUrl);
      assert.equal(hint.revision,confirmed.revision);
      assert.equal(hint.epoch,7);
      assert.equal(hint.frame,undefined);
    } else assert.equal(hint,undefined,reason);
  }
});

test('a public Home swipe checkpoints its prepared portrait before the previous worker selects the new card', async () => {
  const options = {memberHome:true,storage:new Map()};
  const locked = {id:'private',isPublic:false,avatarImageUrl:'https://example.test/hidden.jpg'};
  const first = {...row,avatarImageUrl:'https://example.test/dog.jpg',publicationEpoch:3};
  const park = {...row,id:'park',avatarImageUrl:null,imageUrls:['https://example.test/park.jpg'],publicationEpoch:7};
  const directory = {...confirmed,selected:locked.id,active:{page:{items:[locked,first,park]}}};
  const portraits = {[first.id]:'data:image/webp;base64,ZG9n',park:'data:image/webp;base64,cGFyaw=='};
  for (const [from,target] of [[locked,first],[first,park]]) {
    const session = visit('navigate',options);
    const prepared = [];
    session.window.hauauPrepareOwnerPortrait = async (viewer,id,url,current,cachedOnly) => {
      assert.equal(JSON.stringify(viewer),session.login);
      assert.equal(current(),true);
      assert.equal(cachedOnly,true);
      prepared.push(id);
      return portraits[id];
    };
    session.window.hauauAvatarViewer = () => session.login;
    session.confirm({...directory,selected:from.id});
    await new Promise(resolve=>setImmediate(resolve));
    assert.ok(prepared.includes(target.id));
    assert.equal(prepared.includes(locked.id),false);
    const url = target.avatarImageUrl || target.imageUrls[0];
    assert.equal(session.window.hauauGuestPoster(url,true,'/home'), portraits[target.id]);
    assert.equal(session.window.hauauGuestPoster(url,false,'/home'), url);
    assert.equal(session.window.hauauGuestPoster(locked.avatarImageUrl,true,'/home'),locked.avatarImageUrl);
    session.window.hauauMarkVisibleHomePage('hauau.home.private.'+session.login,target.id);
    session.events.pagehide({persisted:false});
    const playback = 'hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'/home',session.login]);
    const saved = JSON.parse(options.storage.get(playback));
    assert.equal(saved.selected,target.id);
    assert.equal(saved.railPortrait.frame,portraits[target.id]);
    assert.equal(saved.railPortrait.id,target.id);
    const snapshot = new Map(options.storage);
    const warm=visit('reload',{...options,storage:new Map(snapshot)});
    const open=warm.sent.find(event=>event.type==='open');
    assert.equal(open.portraitCached?.url,url);
    assert.equal(open.portraitCached?.epoch,target.publicationEpoch);
    assert.equal(open.portraitCached?.revision,directory.revision);
    assert.equal(open.portraitCached?.frame,undefined);
    const load = (item,rev=directory.revision,modify) => {
      const storage = new Map(snapshot);
      if (modify) {
        const changed = JSON.parse(storage.get(playback));
        modify(changed.railPortrait);
        storage.set(playback,JSON.stringify(changed));
      }
      const reload = visit('reload',{...options,storage});
      reload.window.hauauAvatarViewer = () => reload.login;
      reload.confirm({...directory,revision:rev,selected:item.id,
        active:{page:{items:[item]}}});
      return reload.panel.portrait?.src;
    };
    assert.equal(load(target),portraits[target.id]);
    assert.notEqual(load({...target,publicationEpoch:100}),portraits[target.id]);
    assert.notEqual(load({...target,avatarImageUrl:'https://example.test/new.jpg'}),portraits[target.id]);
    assert.notEqual(load(target,'another-revision'),portraits[target.id]);
    assert.notEqual(load(target,directory.revision,portrait=>{portrait.login='another-login';}),portraits[target.id]);
    assert.notEqual(load({...target,isPublic:false}),portraits[target.id]);
  }
});

test('private Home reload then two public swipes restores the visible nonfavorite heart on the first rail', () => {
  const options = {memberHome:true,storage:new Map(),railWorkers:[]};
  const locked = {id:'private',isPublic:false};
  const target = {...row,id:'last',publicationEpoch:7};
  const directory = {...confirmed,selected:locked.id,active:{page:{items:[locked,row,target]}}};
  const first = visit('reload',options);
  first.window.hauauAvatarViewer = () => first.login;
  first.confirm(directory);
  const mark = id => first.window.hauauMarkVisibleHomePage('hauau.home.private.'+first.login,id);
  mark('');
  mark(row.id);
  first.confirm({...directory,selected:row.id});
  first.window.hauauPresentAvatarRail(row.id,first.login,JSON.stringify({signedIn:true,ready:true,
    hearts:1,liked:true,heartConfirmed:true,favoriteSelected:true,favoriteConfirmed:true}));
  options.railWorkers.at(-1).onmessage({data:{sameViewer:true}});
  // Flutter already has the destination's Firestore snapshots in its swipe
  // window. Its foreground panel and the worker still belong to the old card.
  first.window.hauauBindHomeReloadPage(() => target.id,(id,epoch,login) => {
    if (id !== target.id) return '';
    assert.equal(epoch,7);
    assert.equal(login,first.login);
    return JSON.stringify({hearts:1, liked:true, favoriteSelected:false});
  });
  mark(target.id);
  const early = new Map(options.storage);
  const key = 'hauau.avatar.rail.'+binding.options.projectId+'.homeMarks';
  const visible = JSON.parse(early.get(key)).cards.find(card => card.id === target.id);
  assert.equal(visible.liked,true);
  assert.equal(visible.favoriteSelected,false);
  first.events.pagehide({persisted:false});
  const next = visit('reload',options);
  next.confirm({...directory,selected:target.id});
  assert.equal(next.panel.rail,undefined);
  options.railWorkers.at(-1).onmessage({data:{sameViewer:true}});
  const paint = next.panel.rail.querySelector('[data-panel-paint=rail]').state;
  assert.equal(paint.hearts,1);
  assert.equal(paint.liked,true);
  assert.equal(paint.heartKnown,true);
  assert.equal(paint.favoriteSelected,false);
});

test('Home bounds the public mark handoff and drops failed or superseded reads', () => {
  const options = {memberHome:true,storage:new Map()};
  const first = visit('navigate',options);
  first.window.hauauAvatarViewer = () => first.login;
  const items = Array.from({length:36},(_,index) => ({id:'p'+index,isPublic:true}));
  const state = {...confirmed,selected:items[0].id,active:{page:{items}}};
  first.confirm(state);
  const draw = (id, fields) => first.window.hauauPresentAvatarRail(id,first.login,
    JSON.stringify({signedIn:true,ready:true,...fields}));
  for (const card of items) draw(card.id,{heartConfirmed:true,liked:true});
  draw('p34',{readError:true});
  draw('p35',{heartConfirmed:true,liked:false});
  first.events.pagehide({persisted:false});
  const key = 'hauau.avatar.rail.'+binding.options.projectId+'.homeMarks';
  const saved = JSON.parse(options.storage.get(key));
  assert.equal(saved.cards.length,31);
  assert.equal(saved.cards[0].id,'p4');
  assert.equal(saved.cards.some(card=>card.id==='p34'),false);
  assert.equal(saved.cards.at(-1).liked,false);
  options.storage.set(key,JSON.stringify({...saved,date:Date.now()-6000}));
  const next = visit('reload',options);
  next.confirm(state);
  next.window.hauauAvatarViewer = () => next.login;
  const incoming = next.window.hauauPresentAvatarRail('p4',next.login,JSON.stringify({signedIn:true,liked:false}));
  assert.equal(JSON.parse(incoming).liked,false);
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
  const controls = rail.querySelector('[data-panel-paint=rail]');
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
  assert.equal(JSON.parse(v.saved.get(guestPlaybackKey)).media.seconds, 3.38);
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

test('opening a public video favorite reuses its list portrait on the first rail and Flutter handoff', () => {
  const url = 'https://example.test/artist.jpg', thumb = 'data:image/webp;base64,ZmF2';
  const v = visit('reload',{fromFavorites:true});
  const card = {...row, avatarImageUrl:url};
  v.window.hauauFavoritePortraitSource = (login,id,photo) =>
    login === v.login && id === card.id && photo === url ? thumb : null;
  const show = item => v.confirm({...confirmed,active:{cursor:'',page:{items:[item]}}});
  v.window.hauauOpenFavoriteCover(card.id,{isConnected:true,append(cover){cover.isConnected=true;}});
  show(card);
  assert.equal(v.panel.portrait.src,thumb);
  assert.equal(v.panel.portrait.dataset.photoUrl,url);
  assert.equal(v.video.src,card.feedVideoUrl);
  assert.equal(v.video.poster,undefined);
  v.location.hash = '#/feed/' + card.id + '?from=favorites';
  assert.equal(v.window.hauauPublicFavoritePortrait(card.id,url),thumb);
  assert.equal(v.window.hauauGuestPoster(url,true,card.id),url);
  assert.equal(v.window.hauauGuestPoster(url,false,card.id),url);
  show({...card,avatarImageUrl:url+'?v=2'});
  assert.equal(v.window.hauauPublicFavoritePortrait(card.id,url),null);
  show({...card,isPublic:false});
  assert.equal(v.window.hauauPublicFavoritePortrait(card.id,url),null);
});

test('an early favorite click waits for publication and clears the cover on withdrawal', () => {
  const v = visit('reload', {fromFavorites:true});
  let cover;
  const section = {isConnected:true, append(node){cover=node;node.isConnected=true;}};
  v.window.hauauOpenFavoriteCover(row.id, section);
  assert.equal(cover.dataset.favoriteCover,'');
  // The cover can move from the list to document.body before its image arrives.
  assert.match(html,/^\s*#home-start\[data-favorite-cover\]:has\(\[data-guest-preview\]\[hidden\]\)\s*\{\s*visibility:hidden;/m);
  assert.equal(v.panel.hidden, true);
  assert.equal(v.videos.length, 0);
  v.confirm(confirmed);
  assert.equal(v.panel.hidden, false);
  v.confirm({...confirmed, version:3, active:{cursor:'',page:{items:[]}}});
  assert.equal(v.panel.hidden, true);
});

test('opening a favorite uses one confirmed original video even with a legacy saved frame', () => {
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
    assert.equal(player.poster, undefined);
    v.confirm({...state});
    assert.equal(v.window.hauauGuestReloadPlayer(row.id, row.feedVideoUrl), player);
    assert.equal(v.videos.length, 1);
  }
});

test('Mac Safari Home rechecks the public player when returning from a private gallery', () => {
  const v = visit('reload',{memberHome:true,storage:new Map(),
    vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'});
  v.window.hauauAvatarViewer = () => v.login;
  const page = publicWindow('AB'), [a] = page.active.page.items;
  v.confirm(page);
  v.dismissHome();
  const video = v.window.hauauGuestReloadPlayer(a.id,a.feedVideoUrl,'/home');
  const ready = () => v.window.hauauHomeWheelReady(a.id,a.publicationEpoch ?? 0,a.feedVideoUrl,v.login);
  const mark = id => v.window.hauauMarkVisibleHomePage('hauau.home.private.'+v.login,id);
  mountHomeWheelVideo(video);
  let frame;
  Object.assign(video,{currentTime:3,paused:true,
    play(){this.paused=false;return Promise.resolve();},
    requestVideoFrameCallback(fn){frame=fn;return 7;},
    cancelVideoFrameCallback(){frame=null;}});
  // The public feed still names A while the actual page is private.
  mark('');
  assert.equal(ready(),false);
  assert.equal(video.paused,false);
  video.currentTime = 3.04;
  frame(40,{mediaTime:3.04});
  assert.equal(ready(),true);
  v.window.hauauCancelHomeWheel();
  assert.ok(video.paused);
  assert.equal(video.currentTime,3);
  assert.equal(ready(),false);
  video.currentTime = 3.07;
  frame(70,{mediaTime:3.07});
  assert.equal(ready(),true);
  // Flutter still names A and skips a duplicate public Select on this path.
  mark(a.id);
  assert.equal(video.dataset.guestWheelPreview,undefined);
  mark('');
  v.window.hauauCancelHomeWheel();
  assert.equal(video.paused,false);
  assert.equal(video.currentTime,3.07);
  assert.equal(v.sent.some(m=>m.type==='select'),false);
});

test('Mac Safari Home saves early and late public bytes once on a confirmed private return', () => {
  for (const action of ['early','late','duplicateSelect','cancel','viewer','epoch','source','edition','revision','privateAgain','other']) {
    const v=visit('reload',{memberHome:true,storage:new Map(),
      vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'});
    v.window.hauauAvatarViewer=()=>v.login;
    const page=publicWindow('AB'), [a,b]=page.active.page.items, watches=[];
    v.window.hauauHeroMedia={localRanges:()=>true,preview:()=>true,reveal(){},
      watch(owner,url,receive){watches.push({url,receive});}};
    v.confirm(page);
    v.dismissHome();
    const mark=id=>v.window.hauauMarkVisibleHomePage('hauau.home.private.'+v.login,id);
    const video=v.window.hauauGuestReloadPlayer(a.id,a.feedVideoUrl,'/home');
    mountHomeWheelVideo(video);
    let frame;
    Object.assign(video,{preload:'metadata',readyState:0,paused:true,currentTime:1,
      play(){this.paused=false;return Promise.resolve();},
      requestVideoFrameCallback(fn){frame=fn;return 3;},cancelVideoFrameCallback(){}});
    mark('');
    const ready=()=>v.window.hauauHomeWheelReady(a.id,a.publicationEpoch ?? 0,a.feedVideoUrl,v.login);
    const prior=watches.length;
    assert.equal(ready(),false);
    assert.equal(watches.length,prior+1);
    const deliver=watches.at(-1).receive;
    const bytes=()=>v.sent.filter(m=>m.type==='clipBytes');
    const blob=new Blob(['original'],{type:'video/mp4'});
    Object.assign(video,{readyState:4,currentTime:1.04});
    frame(40,{mediaTime:video.currentTime});
    assert.equal(ready(),true);
    if(action==='early'||action==='cancel'||action==='duplicateSelect')deliver(blob);
    if(action==='duplicateSelect')v.window.hauauGuestSelect(a.id,'/home');
    assert.equal(bytes().length,0,action);
    if(action==='cancel')v.window.hauauCancelHomeWheel();
    else mark(a.id);
    const queued=action==='early'||action==='duplicateSelect';
    assert.equal(bytes().length,queued?1:0,action);
    assert.equal(v.sent.some(m=>m.type==='select'),false,action);
    if(action==='viewer')v.window.hauauAvatarViewer=()=>null;
    if(action==='epoch')a.publicationEpoch=9;
    if(action==='source')a.feedVideoUrl+='?new';
    if(action==='edition')a.mediaVersion='changed';
    if(action==='revision')v.confirm({...page,revision:'100:1'});
    if(action==='other')v.window.hauauGuestSelect(b.id,'/home');
    if(action==='privateAgain')mark('');
    deliver(blob);
    assert.equal(bytes().length,queued||action==='late'?1:0,action);
    if(bytes().length)assert.equal(bytes()[0].blob,blob);
  }
});

test('Mac Safari Home returns on a previously played, drawable frame in the correct slot', () => {
  for (const mode of ['warm','cold','unreadable','black','detached','seeking','wrong range','paused','hidden','revoked']) {
    const v = visit('reload',{memberHome:true,storage:new Map(),
      vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'});
    v.window.hauauAvatarViewer = () => v.login;
    const page = publicWindow('AB'), b = page.active.page.items[1];
    v.confirm(page);
    v.dismissHome();
    const video = v.window.hauauGuestReloadPlayer(b.id,b.feedVideoUrl,'/home');
    mountHomeWheelVideo(video);
    const create = v.document.createElement;
    let reads = 0;
    v.document.createElement = tag => tag !== 'canvas' ? create(tag) : {getContext:()=>({
      drawImage(){},getImageData(){
        reads++;
        if(mode==='unreadable')throw Error('opaque');
        return {data:[mode==='black'?0:80,0,0,255]};
      }})};
    Object.assign(video,{currentTime:3,readyState:4,paused:true,isConnected:mode!=='detached',
      played:{length:mode==='cold'?0:1,start:()=>0,end:()=>mode==='wrong range'?1:3},
      seeking:mode==='seeking',requestVideoFrameCallback:()=>1,cancelVideoFrameCallback(){},
      play(){this.paused=mode==='paused';return Promise.resolve();}});
    if(mode==='hidden')v.document.hidden=true;
    if(mode==='revoked')v.window.hauauAvatarViewer=()=>null;
    const ready=()=>v.window.hauauHomeWheelReady(b.id,0,b.feedVideoUrl,v.login);
    assert.equal(ready()===true,mode==='warm',mode);
    ready();
    assert.ok(reads<=1);
    assert.equal(video.currentTime,3);
    v.window.hauauCancelHomeWheel();
    assert.ok(video.paused);
  }
});

test('Mac Safari Home wheel waits for motion and hands off or cancels the same signed-in decoder', () => {
  for (const action of ['select','cancel']) {
    const v = visit('reload',{memberHome:true,storage:new Map(),
      vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'});
    v.window.hauauAvatarViewer = () => v.login;
    const page = publicWindow('ABC'), [a,b,c] = page.active.page.items;
    b.publicationEpoch = 7;
    v.confirm(page);
    v.dismissHome();
    const player = row => v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,'/home');
    const first = player(a), next = player(b), other = player(c);
    const ready = () => v.window.hauauHomeWheelReady(b.id,b.publicationEpoch,b.feedVideoUrl,v.login);
    mountHomeWheelVideo(first);
    mountHomeWheelVideo(next);
    let frame, plays = 0;
    const callbacks = {
      requestVideoFrameCallback(fn) { frame = fn; return 7; },
      cancelVideoFrameCallback() { frame = null; },
    };
    Object.assign(first,callbacks,{currentTime:3.25});
    Object.assign(next,callbacks,{
      currentTime:action === 'cancel' ? 1.75 : 0,
      play() {
        assert.ok(this.muted);
        assert.equal(this.dataset.guestWheelPreview,'true');
        plays++;
        this.paused = false;
        return Promise.resolve();
      }
    });
    const start = next.currentTime;
    assert.ok(next.paused);
    assert.equal(next.dataset.guestWheelPreview,undefined);
    assert.equal(ready(),false);
    assert.equal(next.paused,false);
    frame(0,{mediaTime:start});
    assert.equal(ready(),false,'one still frame is insufficient');
    assert.equal(plays,1);
    next.currentTime = start + .05;
    frame(50,{mediaTime:next.currentTime});
    assert.equal(ready(),true);
    assert.equal(next.dataset.guestWheelPreview,'true');
    assert.equal(next.dataset.guestVideoResume,undefined);
    assert.ok(other.paused);
    assert.equal(v.sent.some(m => m.type === 'select'),false);
    if (action === 'select') {
      v.window.hauauGuestSelect(b.id,'/home');
      assert.equal(next.dataset.guestWheelPreview,undefined);
      assert.deepEqual(v.sent.filter(m => m.type === 'select').map(m => m.id),[b.id]);
      v.confirm({...page,selected:b.id});
      assert.equal(player(b),next);
      assert.equal(next.paused,false);
      assert.equal(next.currentTime,start + .05);
      assert.ok(first.paused);
      // A suspended WebKit slot can lose its decoder time before return.
      first.currentTime = 0;
      const back = () => v.window.hauauHomeWheelReady(a.id,0,a.feedVideoUrl,v.login);
      assert.equal(back(),false);
      assert.equal(first.dataset.guestWheelPreview,'true');
      assert.equal(first.currentTime,3.25);
      first.currentTime = 3.3;
      frame(100,{mediaTime:first.currentTime});
      assert.equal(back(),true);
      v.window.hauauGuestSelect(a.id,'/home');
      assert.equal(first.dataset.guestWheelPreview,undefined);
      v.confirm(page);
      assert.equal(player(a),first);
      assert.equal(first.currentTime,3.3);
      assert.equal(first.paused,false);
      assert.ok(next.paused);
    } else {
      v.window.hauauCancelHomeWheel();
      assert.equal(next.dataset.guestWheelPreview,undefined);
      assert.ok(next.paused);
      assert.equal(next.currentTime,start);
      assert.equal(player(a),first);
      assert.equal(v.sent.some(m => m.type === 'select'),false);
    }
    assert.equal(player(b),next);
    assert.equal(v.videos.filter(video => video.dataset.avatar === b.id).length,1);
  }
});

test('Mac Safari Home wheel only accepts a moving frame presented in the mounted Home slot', () => {
  for (const action of ['present','cancel','no callback']) {
    const v = visit('reload',{memberHome:true,storage:new Map(),
      vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'});
    v.window.hauauAvatarViewer = () => v.login;
    const page = publicWindow('AB'), b = page.active.page.items[1];
    v.confirm(page);
    v.dismissHome();
    const video = v.window.hauauGuestReloadPlayer(b.id,b.feedVideoUrl,'/home');
    const ready = () => v.window.hauauHomeWheelReady(b.id,0,b.feedVideoUrl,v.login);
    let frame;
    if (action !== 'no callback') {
      video.requestVideoFrameCallback = fn => { frame = fn; return 7; };
      video.cancelVideoFrameCallback = () => { frame = null; };
    }
    const present = time => {
      video.currentTime = time;
      const callback = frame;
      frame = null;
      callback?.(time*1000,{mediaTime:time});
    };
    assert.equal(ready(),false,'detached');
    present(.05);
    assert.equal(ready(),false,'a detached decoder can advance');
    mountHomeWheelVideo(video);
    video.isConnected = false;
    present(.08);
    assert.equal(ready(),false,'the slot itself is detached');
    video.isConnected = true;
    const slot = video.parentElement;
    video.parentElement = video.parentNode = {hasAttribute:()=>false};
    present(.10);
    assert.equal(ready(),false,'wrong slot');
    video.parentElement = video.parentNode = slot;
    video.clientWidth = 0;
    present(.15);
    assert.equal(ready(),false,'zero width');
    video.clientWidth = 360;
    video.clientHeight = 0;
    present(.20);
    assert.equal(ready(),false,'zero height');
    video.clientHeight = 640;
    if (action === 'no callback') {
      assert.equal(ready(),true);
      v.window.hauauCancelHomeWheel();
      continue;
    }
    video.currentTime = .25;
    const detachedFrame=frame;
    assert.equal(ready(),false,'no frame in this slot yet');
    assert.notEqual(frame,detachedFrame,'re-arm the callback when Flutter mounts the wheel slot');
    detachedFrame(260,{mediaTime:.26});
    assert.equal(ready(),false,'a delayed callback from the previous surface cannot release the wheel');
    assert.equal(typeof frame,'function');
    const late = frame;
    if (action === 'present') {
      present(.30);
      assert.equal(ready(),true);
      mountHomeWheelVideo(video);
      assert.equal(ready(),false,'a replacement slot needs its own frame');
      present(.35);
      assert.equal(ready(),true);
    }
    v.window.hauauCancelHomeWheel();
    assert.equal(frame,null);
    if (action === 'cancel') late(300,{mediaTime:.30});
    assert.ok(video.paused);
    assert.equal(video.dataset.guestWheelPreview,undefined);
    assert.equal(v.sent.some(m => m.type === 'select'),false);
  }
});

test('Mac Safari Home wheel requires desktop Safari and the confirmed viewer, card, epoch and URL', () => {
  const apple = {vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'};
  const blink = {vendor:'Google Inc.',requestApi:{prototype:{isReloadNavigation:false}},
    userAgentData:{platform:'macOS',mobile:false,brands:[{brand:'Google Chrome'}]}};
  for (const browser of [...guestBrowsers,blink,{...apple,maxTouchPoints:5},{...apple,userAgent:'iPhone Mobile Safari/605'}]) {
    const {window} = visit('reload',{...browser,memberHome:true,storage:new Map()});
    assert.equal(window.hauauHomeWheelReady,undefined);
    assert.equal(window.hauauCancelHomeWheel,undefined);
  }
  const v = visit('reload',{...apple,memberHome:true,storage:new Map()});
  v.window.hauauAvatarViewer = () => v.login;
  const page = publicWindow('AB'), [a,b] = page.active.page.items;
  b.publicationEpoch = 7;
  const guest = visit('reload',{...apple,storage:new Map()});
  guest.confirm(page);
  assert.equal(guest.window.hauauHomeWheelReady?.(b.id,7,b.feedVideoUrl,v.login) ?? null,null);
  const ready = v.window.hauauHomeWheelReady;
  assert.equal(ready(b.id,7,b.feedVideoUrl,v.login),null);
  v.confirm(page);
  const next = v.window.hauauGuestReloadPlayer(b.id,b.feedVideoUrl,'/home');
  const other = JSON.stringify({...JSON.parse(v.login),login:2});
  assert.equal(ready('unknown',7,b.feedVideoUrl,v.login),null);
  assert.equal(ready(b.id,8,b.feedVideoUrl,v.login),null);
  assert.equal(ready(b.id,7,a.feedVideoUrl,v.login),null);
  assert.equal(ready(b.id,7,b.feedVideoUrl,other),null);
  v.window.hauauAvatarViewer = () => other;
  assert.equal(ready(b.id,7,b.feedVideoUrl,v.login),null);
  assert.equal(ready(b.id,7,b.feedVideoUrl,other),null);
  assert.ok(next.paused);
  assert.equal(next.dataset.guestWheelPreview,undefined);
});

test('Safari Home backs the outgoing Mac layer only on navigation and never serializes a poster', async () => {
  for (const device of ['Macintosh AppleWebKit Safari/605','iPhone AppleWebKit Version/18 Mobile/15 Safari/604']) {
    for (const change of ['reload','photo','private','cancel','parent','hidden','persisted']) {
      const storage=new Map(), copies=[];
      const v=visit('reload',{memberHome:true,storage,
        vendor:'Apple Computer, Inc.',userAgent:device});
      v.window.hauauAvatarViewer=()=>v.login;
      v.confirm(confirmed);
      v.dismissHome();
      const video=v.video,create=v.document.createElement;
      Object.assign(video,{videoWidth:1080,videoHeight:1920,parentElement:{firstElementChild:video},
        paused:false,currentTime:1.5,closest:()=>null,
        requestVideoFrameCallback(){return 102;},cancelVideoFrameCallback(){},
        after(frame){copies.push(frame);}});
      v.document.createElement=tag=>tag==='canvas' ? {style:{},remove(){this.removed=true;},
        getContext:()=>({drawImage(){}}),toDataURL(){throw Error('unexpected serialization');}} : create(tag);
      v.window.hauauGuestMedia(row.id,null,row.feedVideoUrl,false,'/home');
      video.onplaying();
      if(change==='photo')v.window.hauauGuestMedia(row.id,'photo',row.feedVideoUrl,true,'/home');
      if(change==='private')v.window.hauauMarkVisibleHomePage('hauau.home.private.'+v.login,'');
      if(change==='parent')video.parentElement={firstElementChild:video};
      if(change==='hidden'){v.document.hidden=true;v.events.visibilitychange();}
      if(change==='persisted')v.events.pagehide({persisted:true});
      if(change==='cancel'||change==='parent'){
        v.events.beforeunload({defaultPrevented:change==='cancel'});
        await Promise.resolve();
        assert.equal(video.paused,false);
      }
      if(change==='reload'){
        video.currentTime=1.7;
        v.events.beforeunload({});
        v.document.hidden=true;
        v.events.pagehide({persisted:false});
        assert.equal(video.src,undefined);
        const media=JSON.parse(storage.get('hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'/home',v.login]))).media;
        assert.equal(media.frame,undefined);
        assert.equal(media.seconds,1.7);
      }
      assert.equal(video.poster,undefined);
      const exitingMac=device.startsWith('Macintosh') && ['reload','parent'].includes(change);
      assert.equal(copies.length,exitingMac?1:0,device+' '+change);
      if(exitingMac && change==='reload'){
        assert.equal(copies[0].style.zIndex,'1');
        assert.ok(!copies[0].removed);
      }
    }
  }
});

test('public Home video position survives two weeks only for its own account',()=>{
  let now=Date.now();
  const storage=new Map();
  const store={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  const api=vm.runInNewContext(cache+'\navatarPlayback',{sessionStorage:store,localStorage:store,
    Date:class extends Date {static now(){return now;}}});
  const project=binding.options.projectId;
  const login=JSON.stringify({project,uid:'first',login:1});
  api.write(project,'/home',login,{...confirmed,media:{...checkpoint,account:login}});
  now+=14*86400000;
  assert.equal(api.read(binding,'/home',login).media.seconds,checkpoint.seconds);
  assert.equal(api.read(binding,'/home',login+'new'),undefined);
  api.write(project,'/home',login,{...confirmed,media:{...checkpoint,account:login,photos:true}});
  now+=14*86400000;
  assert.equal(api.read(binding,'/home',login),undefined);
});

test('guest reload preserves a parked clock only for the same confirmed public clip', () => {
  for (const change of ['none','epoch','source','version','revision','private']) {
    const storage=new Map();
    const page=publicWindow('AB');
    const [a,b]=page.active.page.items;
    const options={vendor:'Apple Computer, Inc.',storage};
    const v=visit('navigate',options);
    v.confirm(page);
    v.dismissHome();
    const first=v.window.hauauGuestReloadPlayer(a.id,a.feedVideoUrl);
    first.play();
    first.currentTime=3.8;
    v.window.hauauGuestSelect(b.id);
    v.confirm({...page,selected:b.id});
    v.window.hauauGuestMedia(b.id,null,b.feedVideoUrl,false);
    v.events.pagehide({persisted:false});
    const next=visit('reload',options);
    if(change==='epoch')a.publicationEpoch=(a.publicationEpoch||0)+1;
    if(change==='source')a.feedVideoUrl+='?new';
    if(change==='version')a.mediaVersion='replacement';
    if(change==='revision')page.revision='changed';
    if(change==='private')a.isPublic=false;
    next.confirm({...page,selected:b.id});
    next.window.hauauGuestSelect(a.id);
    const media=JSON.parse(next.window.hauauGuestResume(a.id)||'{}');
    assert.equal(media.seconds,change==='none'?3.8:undefined,change);
  }
});

test('Mac Safari hands the first guest scroll to Flutter before playback starts',()=>{
  const v=visit('reload',{vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'});
  const page=publicWindow('AB'),row=page.active.page.items[0];
  v.confirm(page);
  const player=v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl);
  player.pause();
  player.closest=selector=>selector==='#home-start'?v.home:v.panel;
  player.getBoundingClientRect=()=>({left:34,right:464,top:0,bottom:854,height:854});
  v.events.wheel({target:{closest:()=>false},clientX:220,clientY:440,deltaX:0,deltaY:166,
    preventDefault(){},stopPropagation(){}});
  assert.equal(v.window.hauauTakeGuestWheel(row.id,row.publicationEpoch??0),166);
  assert.equal(v.window.hauauTakeGuestWheel(row.id,row.publicationEpoch??0),0);
});

test('public Home photo selection survives idle cleanup and reload beyond 48 hours only for the matching member and edition',()=>{
  const project=binding.options.projectId;
  const login=JSON.stringify({project,uid:'first',login:1});
  const photo='https://example.test/card.jpg';
  const active={page:{items:[{id:row.id,isPublic:true,avatarImageUrl:photo}]}};
  const media={id:row.id,photos:true,photo,account:login,revision:confirmed.revision};
  const value={...confirmed,active,media,account:login};
  const cases={correct:value,preference:{...value,media:{...media,photos:false}},
    private:{...value,active:{page:{items:[{...active.page.items[0],isPublic:false}]}}},
    missing:{...value,active:{page:{items:[]}}},otherLogin:{...value,media:{...media,account:'other'}},
    replaced:{...value,media:{...media,photo:'other'}},revision:{...value,media:{...media,revision:'old'}},
    otherCard:{...value,selected:'different'},otherScope:value};
  for(const [label,saved] of Object.entries(cases)){
    const scope=label==='otherScope'?row.id:'/home';
    const expected=label==='correct'||label==='preference';
    const makeStore=()=>{
      const m=new Map();
      return {get length(){return m.size;},key:i=>[...m.keys()][i],getItem:k=>m.get(k)??null,
        setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};
    };
    const sessionStorage=makeStore(),localStorage=makeStore();
    localStorage.setItem('hauau.profile.login.'+project,login);
    let now=Date.now(),sweep;
    const api=vm.runInNewContext(cache+'\navatarPlayback',{sessionStorage,localStorage,
      Date:{now:()=>now},requestIdleCallback:f=>{sweep=f;}});
    const name=api.key(project,scope,login);
    api.write(project,scope,login,saved);
    now+=49*60*60*1000;
    assert.equal(!!api.read(binding,scope,login),expected,label+' session');
    sessionStorage.removeItem(name);
    assert.equal(!!api.read(binding,scope,login),expected,label+' durable');
    assert.equal(api.read(binding,scope,'other'),undefined);
    // A previous release wrote a numeric deadline. An unrelated idle sweep
    // must not delete the current member's otherwise exact photo selection.
    localStorage.setItem(name,JSON.stringify({...saved,until:now-3600000}));
    sweep();
    const restored=api.read(binding,scope,login);
    assert.equal(!!restored,expected,label+' upgrade');
    if(expected){
      assert.equal(restored.media.photos,true);
      assert.equal(restored.media.photo,photo);
      assert.ok(restored.until>now);
    }
  }
});

test('Home restores a matching public photo-only card despite a video preference',()=>{
  const project=binding.options.projectId;
  const login=JSON.stringify({project,uid:'first',login:1});
  const photo='https://example.test/card.jpg';
  for(const change of ['none','video','private','revision','photo','login','otherScope']){
    const storage=new Map();
    const store={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
    const api=vm.runInNewContext(cache+'\navatarPlayback',{sessionStorage:store,localStorage:store});
    const scope=change==='otherScope'?row.id:'/home';
    const item={id:row.id,isPublic:change!=='private',avatarImageUrl:photo,
      ...(change==='video'?row:{})};
    const media={id:row.id,photos:false,account:change==='login'?'other':login,
      photo:change==='photo'?'other':photo,revision:change==='revision'?'older':confirmed.revision};
    const value={...confirmed,active:{page:{items:[item]}},media,account:login,until:Date.now()+60000};
    const name=api.key(project,scope,login);
    store.setItem(name,JSON.stringify(value));
    assert.equal(api.read(binding,scope,login).media.photos,change==='none',change);
    api.write(project,scope,login,value);
    assert.equal(JSON.parse(store.getItem(name)).media.photos,change==='none',change);
    assert.equal(media.photos,false);
  }
});
