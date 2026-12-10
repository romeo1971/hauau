const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../web/owner-avatar-worker.js'), 'utf8');
const options = {projectId:'demo-owner', appId:'owner-test'};
const owner = {uid:'owner', metadata:{lastSignInTime:new Date(1000).toUTCString()}};

function fixture(initial = owner) {
  const listeners = new Map(), errors = new Map(), opens = [];
  let authListener;
  const auth = {
    currentUser:initial,
    onAuthStateChanged(callback) {
      authListener = callback;
      queueMicrotask(() => { if (authListener === callback) callback(auth.currentUser); });
      return () => { authListener = null; };
    },
  };
  const db = {collection: group => ({doc: id => ({
    onSnapshot(_options, next, error) {
      const path = group + '/' + id;
      opens.push(path);
      listeners.set(path,next);
      errors.set(path,error);
      return () => listeners.delete(path);
    }
  })})};
  const self = {location:{href:'https://example.test/owner-avatar-worker.js?sdk=1.2.3'}};
  const firebase = {
    initializeApp:() => ({options, auth:() => auth, firestore:() => db}),
    firestore:{}
  };
  vm.runInNewContext(source,{self,URL,firebase,importScripts(){},setTimeout,clearTimeout});
  function connect() {
    const port = {messages:[],postMessage(data){this.messages.push(data);},close(){}};
    self.onconnect({ports:[port]});
    port.onmessage({data:{ownerFeedId:'avatar',options,uid:owner.uid,login:1000}});
    return port;
  }
  return {
    connect, opens,
    revoke() { errors.get('avatars/avatar')({code:'permission-denied'}); },
    row(data,metadata = {}) { listeners.get('avatars/avatar')({data:()=>data, metadata}); },
    mode(photos) { listeners.get('users/owner')({data:()=>({chatHeroPhotos:{avatar:photos}}),metadata:{}}); },
    signOut() { auth.currentUser = null; authListener?.(null); },
  };
}
const turn = () => new Promise(resolve => setImmediate(resolve));
const photo = {userId:'owner',isPublic:false,avatarImageUrl:'original.jpg'};

test('a favorite reload reuses the live owner query and drops rows invalidated during the reload',async () => {
  const self = {location:{href:'https://example.test/owner-avatar-worker.js?sdk=1.2.3'}};
  let update, count = 0;
  const query = {orderBy(){return this;},onSnapshot(_,notify){count++; update = notify; return () => {};}};
  const db = {collection:() => ({where:() => query})};
  const auth = {currentUser:owner,onAuthStateChanged(fn){queueMicrotask(() => fn(this.currentUser));return () => {};}};
  const firebase = {initializeApp:() => ({options,auth:() => auth,firestore:() => db}),firestore:{}};
  vm.runInNewContext(source,{self,URL,firebase,importScripts(){},setTimeout,clearTimeout});
  const connect = (uid = owner.uid) => {
    const port = {messages:[],postMessage(value){this.messages.push(value);},close(){}};
    self.onconnect({ports:[port]});
    port.onmessage({data:{options,uid,login:1000}});
    return port;
  };
  const first = connect();
  await turn();
  update({docs:[{id:'one',data:() => ({userId:'owner',firstName:'visible'})}],metadata:{}});
  first.onmessage({data:'retainFavorites'});
  const second = connect();
  assert.equal(count,1);
  assert.equal(JSON.parse(second.messages.at(-1).rows)[0].firstName,'visible');
  second.onmessage({data:'retainFavorites'});
  update({docs:[],metadata:{}});
  const third = connect();
  assert.equal(third.messages.at(-1).rows,'[]');
  third.onmessage({data:'retainFavorites'});
  const other = connect('another-member');
  await turn();
  assert.deepEqual(other.messages,['fallback']);
  assert.equal(count,1);
});

test('warm owner reload keeps the single authorized row and confirmed media mode',async () => {
  const worker = fixture(), first = worker.connect();
  await turn();
  worker.row(photo);
  worker.mode(true);
  first.onmessage({data:{rail:{hearts:4,count:2,favoriteSelected:true}}});
  first.onmessage({data:'detach'});
  const second = worker.connect();
  assert.deepEqual(worker.opens,['avatars/avatar','users/owner']);
  const latest = second.messages.at(-1);
  assert.equal(latest.photos,true);
  assert.equal(latest.rail.hearts,4);
  assert.equal(JSON.parse(latest.rows)[0].avatarImageUrl,'original.jpg');
  worker.mode(false);
  assert.equal(second.messages.at(-1).photos,false);
  second.onmessage({data:'stop'});
});

test('owner handoff invalidates revoked, unpublished-to-public, deleted and unconfirmed rows',async () => {
  const worker = fixture(), port = worker.connect();
  await turn();
  for (const metadata of [{fromCache:true},{hasPendingWrites:true}]) {
    worker.row(photo,metadata);
    assert.equal(port.messages.at(-1).rows,null);
  }
  for (const invalid of [undefined,{...photo,userId:'other'},{...photo,isPublic:true},{...photo,deleting:true}]) {
    worker.row(photo);
    port.onmessage({data:{rail:{hearts:2}}});
    worker.row(invalid);
    assert.deepEqual(JSON.parse(port.messages.at(-1).rows),[]);
    assert.equal(port.messages.at(-1).rail,undefined);
  }
  worker.row(photo);
  port.onmessage({data:{rail:{hearts:2}}});
  worker.row(photo,{fromCache:true});
  assert.equal(port.messages.at(-1).rail,undefined);
  worker.row(photo);
  assert.equal(port.messages.at(-1).rail.hearts,2);
  worker.row({...photo,updatedAt:2});
  assert.equal(port.messages.at(-1).rail,undefined);
  worker.revoke();
  assert.equal(port.messages.at(-1).rows,'[]');
  assert.equal(port.messages.at(-1).rail,undefined);
  port.onmessage({data:'detach'});
  worker.signOut();
  const next = worker.connect();
  await turn();
  assert.deepEqual(next.messages,['fallback']);
});

for (const [label,account] of [
  ['signed out',null],['anonymous',{...owner,isAnonymous:true}],
  ['another account',{...owner,uid:'other'}],
  ['a new sign-in',{...owner,metadata:{lastSignInTime:new Date(2000).toUTCString()}}],
]) {
  test(label + ' cannot open the private owner stream',async () => {
    const worker = fixture(account), port = worker.connect();
    await turn();
    assert.deepEqual(port.messages,['fallback']);
    assert.deepEqual(worker.opens,[]);
  });
}

const startup = fs.readFileSync(require.resolve('../web/owner-hero-start.js'), 'utf8');
const imageUrl = 'https://media.example/selected-original.jpg';
const login = {project:options.projectId, uid:owner.uid, login:1000};

test('the Fanclub button reuses the saved card thumbnail only for the same login, avatar and photo', async () => {
  const cards = fs.readFileSync(require.resolve('../web/avatar-list-start.js'),'utf8');
  const storage = new Map(), downloads = [];
  const window = {};
  const crypto = require('node:crypto');
  const revision = crypto.createHash('sha256').update(JSON.stringify(['avatar',imageUrl])).digest('hex');
  const key = 'owner.portrait.v1.'+JSON.stringify([login.project,login.uid,login.login])+'.'+revision;
  const thumbnail='data:image/webp;base64,Zm9v';
  storage.set(key,thumbnail);
  vm.runInNewContext(cards.slice(cards.indexOf('  const isPortrait ='),cards.indexOf('  function rememberPortrait(')),{
    window,crypto:crypto.webcrypto,TextEncoder,storage:(area,k)=>area==='localStorage' ? storage.get(k) : null,
    fetch:async url=>{downloads.push(url);return {ok:false};}
  });
  const read = window.hauauPrepareOwnerPortrait;
  assert.equal(await read(login,'avatar',imageUrl,()=>true),thumbnail);
  assert.equal(await read(login,'avatar',imageUrl,()=>false),null);
  assert.deepEqual(downloads,[]);
  for (const [user,id,url] of [[{...login,login:2000},'avatar',imageUrl],[login,'other',imageUrl],[login,'avatar','new.jpg']]) {
    assert.equal(await read(user,id,url,()=>true),null);
  }
  assert.deepEqual(downloads,[imageUrl,imageUrl,'new.jpg']);
});

function page({checkpoint, build = 'release-1', workerVersion = 'same-worker', route = 'owner',
    account = login, current = login, online = true} = {}) {
  const events = {}, images = [], workers = [], requests = [], writes = [], paint = [];
  const nav = {hidden:true, firstElementChild:{setAttribute(){}},addEventListener(){},hasAttribute:()=>false};
  const menu = {toggleAttribute(){}};
  const players = [];
  const panel = {contains:img=>img === panel.image,querySelector:()=>({replaceWith(img){panel.image=img;}})};
  const shell = {dataset:{},append(){},contains:node=>panel.image === node,
    querySelector:key=>key === '[data-guest-preview]' ? panel : menu,
    remove(){this.isConnected=false;if(panel.image)panel.image.isConnected=false;},dispatchEvent(){}};
  const actions = [], rendered = new Set();
  let tools, paintedRail;
  const config = {options, build, sdk:'1.2.3', ownerFeedWorker:workerVersion};
  const window = {
    addEventListener(name, callback) { events[name] = callback; },
    hauauAvatarViewer: () => account === 'starting' ? undefined : JSON.stringify(account),
    hauauConfirmedFeedControls(previous, live) { return {...previous, hearts:live.hearts,count:live.count,favoriteSelected:live.favoriteSelected}; },
    hauauFeedControls(options) {
      tools=options;
      return {drawCaption(_p,row){rendered.add('caption'); assert.equal(row.firstName,'Avatar');},
        drawRail(_panel,_row,_id,_member,state){
          paintedRail = state;
          rendered.add('rail');
          assert.notEqual(state?.discussionReadOnly,true);
        },drawToolbar(){rendered.add('toolbar');},whenReady(fn){fn();}};
    },
  };
  const context = {
    window, URL, URLSearchParams, AbortController, Event,
    document:{
      baseURI:'https://app.example/',
      getElementById:id => id === 'home-intro' ? {content:{cloneNode:()=>({})}} : {textContent:JSON.stringify(config)},
      createElement(tag) {
        if (tag !== 'video') return shell;
        const player = {dataset:{}, readyState:2, paused:true, currentTime:0, duration:15, playbackRate:1,
          play(){ this.paused=false; return Promise.resolve(); }, pause(){ this.paused=true; },
          removeAttribute(){}, load(){}, remove(){}};
        players.push(player);
        return player;
      }, querySelector:()=>nav, querySelectorAll:()=>players,
      body:{append(surface) {
        assert.equal(surface,shell);
        assert.equal(nav.hidden,false);
        assert.deepEqual([...rendered].sort(),['caption','rail','toolbar']);
        surface.isConnected=panel.image.isConnected=true;
        images.push(panel.image);
      }},
    },
    location:{hash:'#/feed/avatar?view=' + route, hostname:'app.example'},
    navigator:{onLine:online},
    crypto:{randomUUID:() => require('node:crypto').randomUUID()},
    performance:{getEntriesByType:() => [{type:'reload'}], now:() => 5, mark:() => ({startTime:8})},
    sessionStorage:{getItem:() => checkpoint, removeItem(){}, setItem(k,v) { writes.push(JSON.parse(v)); }},
    localStorage:{getItem:() => JSON.stringify({...current,member:true})},
    setTimeout:() => 1, clearTimeout(){}, requestAnimationFrame:fn => paint.push(fn),
    SharedWorker:class {
      constructor(url,{name}) {
        this.port = {postMessage(){},close(){}};
        workers.push({url:url.href,name,port:this.port});
      }
    },
    homePlaybackSeconds:state=>state.seconds,
    Image:class {
      set src(value) { this.complete=true; this.naturalWidth=400; this.onload(); }
      remove() { this.isConnected = false; }
    },
    fetch:(url,opts) => new Promise(resolve => requests.push({url,opts,resolve})),
  };
  vm.runInNewContext(startup,context);
  return {
    worker:() => workers.at(-1), images, requests, writes, actions, nav, players,
    media:() => panel.image, rail:() => paintedRail,
    storageSurface:(scope,element,video) => window.hauauOwnerPhoto.storageSurface(scope,element,video),
    presentRail:live => window.hauauOwnerPhoto.rail('avatar',JSON.stringify(login),JSON.stringify(live)),
    takeMedia:() => window.hauauOwnerPhoto.takeMedia('avatar',true),
    preference:photos => window.hauauOwnerPhoto.preference('avatar',photos),
    frame:() => window.hauauOwnerPhoto.frame('avatar',imageUrl,action=>actions.push(action)),
    tool:action=>tools.onTool(action),
    unload:() => events.pagehide({persisted:false}),
    deliver:(rows,photos,rail) => workers.at(-1).port.onmessage({data:{rows:rows && JSON.stringify(rows),photos,rail}}),
    paint:() => paint.shift()?.(),
  };
}
function previousFrame() {
  const first = page();
  first.frame();
  first.unload();
  return {worker:first.worker(), checkpoint:JSON.stringify(first.writes[0])};
}
const originalRow = {...photo, avatarImageUrl:imageUrl, training:{heroVideoUrl:'hero.mp4'}};
const replyWithPhoto = request => request.resolve({ok:true, blob:async () => new Blob(['image'])});

test('opening from a list keeps controls that Flutter confirmed before the owner document arrived',() => {
  const first = page();
  first.presentRail({signedIn:true,ready:true,hearts:1,count:1,favoriteSelected:true});
  first.deliver([originalRow],true);
  first.frame();
  first.unload();
  assert.equal(first.writes[0].controls.value.favoriteSelected,true);
  assert.equal(first.writes[0].controls.value.count,1);
});

test('a private storage frame keeps owner controls and the first click in either media mode', () => {
  const row = {...photo,avatarImageUrl:'gs://bucket/avatars/avatar/photo',
    training:{heroVideoUrl:'gs://bucket/avatars/avatar/video'}};
  const rail = {signedIn:true,ready:true,hearts:3,count:4,visible:true,favoriteSelected:true};
  const scope = JSON.stringify([login.project,login.uid,login.login,'avatar','revision']);
  for (const photos of [true,false]) {
    const first = page();
    first.presentRail(rail);
    first.deliver([row],photos,rail);
    first.unload();
    const checkpoint = JSON.stringify(first.writes[0]);
    assert.ok(first.writes[0].storageRow);
    const next = page({checkpoint});
    const frame = {};
    const handoff = next.storageSurface(scope,frame,!photos);
    assert.equal(next.images.length,0);
    next.deliver([row],!photos,rail);
    assert.equal(next.images.length,0);
    next.deliver([row],photos,rail);
    assert.equal(next.media(),frame);
    assert.equal(next.rail().count,4);
    assert.equal(next.nav.hidden,false);
    next.tool(photos ? 'video' : 'photos');
    assert.equal(handoff(true),photos ? 'video' : 'photos');
    assert.equal(next.requests.length,0);
  }
});

test('a storage hero replays a pending owner preference only against the same confirmed row', () => {
  const row = {...photo,avatarImageUrl:'gs://bucket/avatars/avatar/photo',
    training:{heroVideoUrl:'gs://bucket/avatars/avatar/video'}};
  const first = page();
  first.presentRail({signedIn:true,ready:true,hearts:0,count:0,visible:true});
  first.deliver([row],false);
  first.preference(true);
  first.unload();
  const checkpoint = JSON.stringify(first.writes[0]);
  const next = page({checkpoint});
  next.deliver([row],false);
  assert.equal(next.takeMedia(),'photos');
  assert.equal(next.takeMedia(),'');
  const changed = page({checkpoint});
  changed.deliver([{...row,updatedAt:2}],false);
  assert.equal(changed.takeMedia(),'');
});

test('a newly attached owner worker restores counts and star only for the same confirmed private row',async () => {
  const first = page({checkpoint:previousFrame().checkpoint});
  first.deliver([originalRow],true,{hearts:1,count:1,visible:true,favoriteSelected:true});
  replyWithPhoto(first.requests[0]);
  await turn();
  first.unload();
  const checkpoint = JSON.stringify(first.writes[0]);
  for (const [row,expected] of [[originalRow,true],[{...originalRow,updatedAt:2},undefined]]) {
    const next = page({checkpoint,build:'release-2',workerVersion:'replacement'});
    const reordered = Object.fromEntries(Object.entries(row).reverse());
    next.deliver([reordered],undefined);
    next.deliver(null,undefined);
    assert.equal(next.images.length,0);
    next.deliver([reordered],true);
    replyWithPhoto(next.requests[0]);
    await turn();
    assert.equal(next.rail().favoriteSelected,expected);
    assert.equal(next.rail().count,expected ? 1 : undefined);
  }
});

test('a second reload preserves the visible early choice and paused time until Flutter saves it',async () => {
  const row = {...originalRow,training:{heroVideoUrl:'https://media.example/hero.mp4'}};
  const first = page({checkpoint:previousFrame().checkpoint});
  first.deliver([row],true);
  replyWithPhoto(first.requests[0]);
  await turn();
  first.tool('video');
  const playing = first.players[0];
  assert.equal(first.media(),playing);
  playing.currentTime = 6.25;
  first.unload();
  const videoReload = page({checkpoint:JSON.stringify(first.writes[0])});
  videoReload.deliver([row],true); // The earlier profile still says photos.
  const player = videoReload.players[0];
  player.onloadedmetadata();
  assert.equal(videoReload.takeMedia(),'video');
  assert.equal(videoReload.media(),player);
  assert.equal(player.currentTime,6.25);
  videoReload.deliver([row],false);
  videoReload.tool('photos');
  replyWithPhoto(videoReload.requests[0]);
  await turn();
  assert.notEqual(videoReload.media(),player);
  assert.ok(player.paused);
  videoReload.unload();
  const checkpoint = JSON.stringify(videoReload.writes[0]);
  const photoReload = page({checkpoint});
  photoReload.deliver([row],false); // Flutter has not written the second choice yet.
  assert.equal(photoReload.requests[0].url,imageUrl);
  replyWithPhoto(photoReload.requests[0]);
  await turn();
  assert.equal(photoReload.takeMedia(),'photos');
  assert.equal(photoReload.media(),photoReload.images[0]);
  photoReload.players[0].onloadedmetadata();
  assert.ok(photoReload.players[0].paused);
  assert.equal(photoReload.players[0].currentTime,6.25);
  photoReload.frame();
  photoReload.paint();
  photoReload.paint();
  photoReload.players[0].readyState = 0;
  photoReload.unload();
  assert.equal(photoReload.writes[0].pausedClip.seconds,6.25);
  const changed = page({checkpoint});
  changed.deliver([{...row,training:{heroVideoUrl:'https://media.example/replacement.mp4'}}],false);
  assert.equal(changed.requests.length,0);
  assert.equal(changed.takeMedia(),'');
});

test('a compatible app release reuses the live worker and last original through the Flutter paint',async () => {
  const previous = previousFrame();
  assert.ok(!previous.checkpoint.includes(imageUrl));
  const next = page({checkpoint:previous.checkpoint,build:'release-2'});
  assert.equal(next.worker().name,previous.worker.name);
  assert.equal(next.worker().url,previous.worker.url);
  next.deliver([originalRow],true);
  assert.equal(next.requests[0].url,imageUrl);
  assert.equal(next.requests[0].opts.cache,'force-cache');
  replyWithPhoto(next.requests[0]);
  await turn();
  assert.equal(next.images[0].isConnected,true);
  next.tool('search');
  next.tool('cart');
  next.frame();
  next.paint();
  assert.equal(next.images[0].isConnected,true);
  next.paint();
  assert.equal(next.images[0].isConnected,false);
  assert.deepEqual(next.actions,['search']);
  assert.equal(next.nav.hidden,false);
  const changed = page({checkpoint:previous.checkpoint,workerVersion:'updated-worker'});
  assert.notEqual(changed.worker().name,previous.worker.name);
  assert.notEqual(changed.worker().url,previous.worker.url);
});

test('revoking access drops the visible owner controls and an unhandled click',async () => {
  const next=page({checkpoint:previousFrame().checkpoint});
  next.deliver([originalRow],true);
  replyWithPhoto(next.requests[0]);
  await turn();
  next.tool('search');
  next.deliver([],true);
  next.frame();
  next.paint();
  next.paint();
  assert.equal(next.images[0].isConnected,false);
  assert.equal(next.nav.hidden,true);
  assert.deepEqual(next.actions,[]);
});

test('a late photo cannot appear after revocation, a photo change or a switch to video',async () => {
  for (const [rows,photos] of [[[],true],[[originalRow],false],[[{...originalRow,avatarImageUrl:'new.jpg'}],true]]) {
    const next = page({checkpoint:previousFrame().checkpoint,account:'starting'});
    next.deliver([originalRow],true);
    next.deliver(rows,photos);
    assert.ok(next.requests[0].opts.signal.aborted);
    replyWithPhoto(next.requests[0]);
    await turn();
    assert.deepEqual(next.images,[]);
  }
});

test('no private startup on visitor routes, offline, after logout or a different login',() => {
  const {checkpoint} = previousFrame();
  for (const settings of [{route:'visitor'},{online:false},{account:null},
    {account:{...login,uid:'other'}},{account:'starting',current:{...login,login:2000}}]) {
    const next = page({checkpoint,...settings});
    assert.equal(next.worker(),undefined);
    assert.deepEqual(next.requests,[]);
  }
});
