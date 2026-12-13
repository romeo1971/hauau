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

test('one Home reload wheel survives the router replacing its Home hash before Flutter mounts', () => {
  const capture = html.slice(html.indexOf('      const startHash = location.hash;'),html.indexOf('      const home = !!avatar'));
  for (const [hash,login,queued] of [['','#owner',true],['#/','#owner',true],['#/favorites','#owner',false],['','#other',false]]) {
    const root={dataset:{}}, events={}, historyEvents={}, timers=new Map(), messages=[];
    const location={hash:'#/home',origin:'https://example.test'};
    let active='#owner';
    const window={addEventListener:(type,fn)=>{events[type]=fn;},dispatchEvent:event=>messages.push(event.type),
      navigation:{addEventListener:(type,fn)=>{historyEvents[type]=fn;}},hauauAvatarWheelPhase:()=>''};
    vm.runInNewContext(capture,{window,location,URL,AbortController,Event,initialRoute:'#/home',homeLogin:active,
      startupMemberLogin:()=>active,memberHomeLogin:()=>['','#/','#/home'].includes(location.hash)?active:'',
      nav:{getBoundingClientRect:()=>({top:700})},document:{documentElement:root,querySelector:()=>({dataset:{publicAvatar:'shown'}})},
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

test('public Home releases the document if the card stalls and cancels that deadline on a fast reload', () => {
  const script = fs.readFileSync(require.resolve('../web/hero-media-start.js'),'utf8');
  for (const fast of [false,true]) {
    const timers = new Map(), elements = new Map(), messages = [];
    const window = {addEventListener(){},removeEventListener(){}};
    const controller = {scriptURL:'https://example.test/hero-media-worker.js',postMessage:msg=>messages.push(msg)};
    vm.runInNewContext(script,{window,URL,location:{hash:'#/home'},crypto:{randomUUID:()=>'ticket'},
      performance:{getEntriesByType:()=>[{type:'reload'}]},
      navigator:{onLine:true,serviceWorker:{controller,addEventListener(){},register:async()=>null}},
      publicAvatarVisit:()=>'',avatarStartupScope:()=>'/home',avatarPlayback:{login:()=> 'viewer',read:()=>confirmed},
      setTimeout:(fn,ms)=>{timers.set(ms,fn);return ms;},clearTimeout:id=>timers.delete(id),
      document:{baseURI:'https://example.test/',
        getElementById:id=>id==='hauau-firebase-release'?{textContent:JSON.stringify(binding)}:elements.get(id),
        head:{append:node=>elements.set(node.id,node)},createElement:()=>({setAttribute(k,v){this[k]=v;},remove(){elements.delete(this.id);}})}});
    assert.equal(elements.get('ticket')?.blocking,'render');
    if (fast) window.hauauHeroMedia.reveal();
    else timers.get(500)();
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
  for (const outcome of ['present','miss','revoked','deadline','slow local decoder']) {
    const {promise,resolve} = Promise.withResolvers();
    const timers = new Map(), elements = new Map(), messages = [];
    const start = {homeFrame:promise,pending:true};
    const window = {hauauPrivateGalleryStart:start,privateHomeAvatar:()=>'selected',addEventListener(){},removeEventListener(){}};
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
    if (outcome === 'slow local decoder') {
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

function visit(type, {withShareTab = false, fromFavorites = false, fromSignIn = false, guestHome = false, memberHome = false, directAvatar = false, directFavorite = false, signedIn = fromFavorites || memberHome || directAvatar || directFavorite, storage, fetchPhoto, prepareWarmClip, createBitmap, railWorkers, configureVideo, build = binding.build, clock = Date} = {}) {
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
  const panel = {isConnected:true, contains:video=>video.parentNode === panel, closest:()=>null, querySelector:selector=>selector === 'footer' ? footer : selector === 'img' ? img :
    selector === 'img[data-video-frame]' ? ('videoFrame' in img.dataset ? img : null) : {},
    prepend:v=>{v.isConnected = true;v.parentNode = panel;}, append:rail=>{panel.rail=rail;panel.portrait=rail.querySelector('img');}};
  const home = {dataset:{}, querySelector:selector=>selector === '[data-guest-preview]' ? panel : null};
  let homeMounted = true;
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
        closest:()=>panel, getBoundingClientRect:()=>({height:100}),
        paused:true, play(){this.paused=false; return Promise.resolve();}, pause(){this.paused=true;},
        removeAttribute(name){delete this[name];}, load(){}, remove(){}};
      configureVideo?.(video);
      videos.push(video);
      return video;
    },
    querySelector:selector=>selector === '.hauau-start-nav:not([hidden])' && signedIn ? {} : null,
    querySelectorAll:()=>videos.filter(v=>v.isConnected),
    getElementById:id=>id === 'home-start'
      ? (!homeMounted || fromFavorites || fromSignIn || guestHome ? null : home)
      : id === 'home-intro' ? {content:{cloneNode:()=>({})}} : id === 'avatar-rail-start' ? {content:{cloneNode:()=>({
        img:document.createElement('img'),'[data-panel-paint=rail]':document.createElement('div')
      })}} : {textContent:JSON.stringify({...binding,build,...(railWorkers && {options:{...binding.options,appId:'test-app'}})})}};
  const location = {hash:directFavorite ? '#/feed/' + row.id + '?from=favorites' : directAvatar ? '#/feed/' + row.id : memberHome || guestHome ? '' : fromFavorites ? '#/favorites' : fromSignIn ? '#/sign-in' : '#/explore',
    hostname:'example.test', assign:url=>navigation.push(url)};
  const login = JSON.stringify({project:binding.options.projectId, uid:'viewer', login:1});
  vm.runInNewContext(cache + '\n' + source, {
    window, document, URL, Date:clock, Image:TestImage, AbortController, AbortSignal, crypto:{randomUUID:()=> railWorkers ? '10000000-0000-4000-8000-000000000001' : 'fresh'},
    warmHomeClip:prepareWarmClip?.(document.createElement, signedIn ? login : null),
    requestAnimationFrame:fn=>fn(),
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
    performance:{getEntriesByType:()=>[{type}]}, navigator:{onLine:true},
    location,
    SharedWorker:class {
      constructor(url, options) {
        this.port = {workerUrl:url.href,workerName:options.name,postMessage:m=>sent.push(m),start(){},close(){}};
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
  return {window, get video(){return videos[0];}, videos, get img(){return img;}, home, panel, footer, saved, sent, navigation, events, shareTabs, channels, timers, location, login,
    ports, intersections, dismissHome:()=>{homeMounted=false;}, signIn:()=>{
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

test('a guest keeps the visible decoder when worker selection arrives after the swipe lease expires', () => {
  const second = {...row,id:'second',feedVideoUrl:'https://example.test/second.mp4'};
  const v = visit('navigate',{storage:new Map()});
  const page = {items:[row,second]};
  v.confirm({...confirmed,selected:row.id,active:{page}});
  v.dismissHome();
  const release = v.window.hauauPrepareUpcomingVideo(second.id,second.feedVideoUrl);
  const decoder = v.window.hauauGuestReloadPlayer(second.id,second.feedVideoUrl);
  decoder.isConnected = true;
  decoder.play();
  decoder.currentTime = 1.5;
  v.window.hauauGuestSelect(second.id);
  release();
  for (const [run, delay] of v.timers) if (delay === 1000) run();
  assert.equal(v.window.hauauGuestReloadPlayer(second.id,second.feedVideoUrl),decoder);
  v.confirm({...confirmed,selected:second.id,active:{page}});
  assert.equal(v.window.hauauGuestReloadPlayer(second.id,second.feedVideoUrl),decoder);
  assert.equal(decoder.currentTime,1.5);
  assert.equal(v.videos.length,2);
});

test('Home uses the resolved neighbour clip before worker selection on a directory page without clip URLs', () => {
  const album = {id:'album',isPublic:true,avatarImageUrl:'https://example.test/album.jpg'};
  const items = () => [album,{id:row.id,isPublic:true,hasFeedVideo:true}];
  const v = visit('navigate',{memberHome:true,storage:new Map()});
  v.window.hauauAvatarViewer = () => v.login;
  const state = {...confirmed,selected:album.id};
  v.confirm({...state,active:{page:{items:items()}}});
  v.window.hauauPrepareUpcomingVideo(row.id,row.feedVideoUrl);
  assert.equal(v.sent.filter(data=>data.type==='prepareClip').length,1);
  const original = v.video;
  original.currentTime = 3.4;
  v.confirm({...state,active:{page:{items:items()}}}); // The previous worker reply is still in transit.
  assert.equal(v.window.hauauGuestReloadPlayer(row.id,row.feedVideoUrl,'/home'),original);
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

test('member Home never paints the gallery portrait as the poster for a selected video', () => {
  const v = visit('navigate',{memberHome:true,storage:new Map(),configureVideo(video){video.readyState=1;}});
  const card = {...row,avatarImageUrl:'https://example.test/portrait.jpg'};
  v.confirm({...confirmed,active:{page:{items:[card]}}});
  assert.equal(v.video.poster,undefined);
  assert.equal(v.img.hidden,true);
});

test('a fresh guest tab keeps the loader over the selected video until its first presented frame', () => {
  const frames = [];
  const visitOptions = {storage:new Map(),configureVideo(video) {
    video.readyState = 0;
    video.requestVideoFrameCallback = fn => frames.push(fn);
  }};
  const v = visit('navigate',visitOptions);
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
  frames[0]();
  assert.equal(v.home.dataset.coldGuestVideo,undefined);
  assert.equal(v.window.hauauGuestReloadPlayer(card.id,card.feedVideoUrl),v.video);
  const failed = visit('navigate',visitOptions);
  failed.confirm(confirmed);
  failed.video.onerror();
  assert.equal(failed.home.dataset.coldGuestVideo,undefined);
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
        decoder.src = objectUrl;
        decoder.currentTime = checkpoint.seconds;
        decoder.paused = false;
        // The compositor cannot present a video frame while the initial paint is blocked.
        decoder.requestVideoFrameCallback = () => 1;
        return {video:decoder, login, id:row.id, url:row.feedVideoUrl, revision:confirmed.revision,
          objectUrl, seconds:checkpoint.seconds};
      },
    });
    v.window.hauauHeroMedia = {watch(){}, reveal(){reveals++;}};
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

test('a public Home redraw keeps the same visible player during a loop, never an unready replacement', () => {
  const v = visit('reload',{memberHome:true,storage:new Map(),configureVideo(video){video.readyState=1;}});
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
  assert.equal(new URL(worker.workerUrl).searchParams.get('home'),'home-reload-v4');
  assert.equal(opened.sent.find(m=>m.type === 'open').saved.selected,row.id);
  const again = visit('reload',{memberHome:true,storage});
  assert.equal(again.ports[0].workerUrl,worker.workerUrl);
  assert.equal(again.ports[0].workerName,worker.workerName);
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

test('a late public favorite photo paints in the committed swipe slot without borrowing another card', () => {
  const v = visit('navigate',{directFavorite:true});
  v.window.hauauAvatarViewer = () => v.login;
  v.location.hash = '#/feed/private?view=owner&from=favorites';
  v.home.dataset.ownerAvatar = 'private';
  const slot = {style:{}, querySelector:()=>null, replaceChildren(element){this.firstElementChild = element;}};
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
  const slot = () => ({style:{}, querySelector:()=>null,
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
  const slot = {style:{},replaceChildren(element){this.firstElementChild=element;}};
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
    session.window.hauauMarkVisibleHomePage('hauau.home.private.'+session.login,target.id);
    session.events.pagehide({persisted:false});
    const playback = 'hauau.playback.v1.'+JSON.stringify([binding.options.projectId,'/home',session.login]);
    const saved = JSON.parse(options.storage.get(playback));
    assert.equal(saved.selected,target.id);
    assert.equal(saved.railPortrait.frame,portraits[target.id]);
    assert.equal(saved.railPortrait.id,target.id);
    const snapshot = new Map(options.storage);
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
