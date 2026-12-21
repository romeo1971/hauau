const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../web/owner-avatar-worker.js'), 'utf8');
const options = {projectId:'demo-owner', appId:'owner-test'};
const owner = {uid:'owner', metadata:{lastSignInTime:new Date(1000).toUTCString()}};

function fixture(initial = owner, ownerPoster) {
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
  const self = {location:{href:'https://example.test/owner-avatar-worker.js?sdk=1.2.3'},hauauOwnerVideoPoster:ownerPoster};
  const firebase = {
    initializeApp:() => ({options, auth:() => auth, firestore:() => db}),
    firestore:{}
  };
  vm.runInNewContext(source,{self,URL,firebase,importScripts(){},setTimeout,clearTimeout});
  function connect(data = {ownerFeedId:'avatar',options,uid:owner.uid,login:1000}) {
    const port = {messages:[],postMessage(data){this.messages.push(data);},close(){}};
    self.onconnect({ports:[port]});
    port.onmessage({data});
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

test('a warm public rail checks the active Firebase login without opening an avatar query', async () => {
  const worker = fixture();
  const request = {options,uid:owner.uid,login:1000};
  const attach = (railViewer, other) => worker.connect({...request,railViewer,...other});
  assert.equal(attach('resume').messages[0],'fallback');
  const first = attach('warm');
  await turn();
  assert.equal(first.messages.at(-1).sameViewer,true);
  first.onmessage({data:'stop'});
  const next = attach('resume');
  await turn();
  assert.equal(next.messages.at(-1).sameViewer,true);
  worker.signOut();
  assert.equal(next.messages.at(-1).sameViewer,false);
  assert.deepEqual(worker.opens,[]);
  for (const other of [{uid:'another'},{login:2000}]) {
    const tab = fixture();
    const port = tab.connect({...request,railViewer:'warm',...other});
    await turn();
    assert.equal(port.messages.at(-1).sameViewer,false);
  }
});

test('a favorite reload reuses the live owner query and drops rows invalidated during the reload',async () => {
  const self = {location:{href:'https://example.test/owner-avatar-worker.js?sdk=1.2.3'}};
  let now = 0, serial = 0;
  const timers = new Map();
  function advance(ms) {
    now += ms;
    for (const [id, timer] of timers) {
      if (timer.at <= now) { timers.delete(id); timer.callback(); }
    }
  }
  let update, count = 0;
  const query = {orderBy(){return this;},limit(n){assert.equal(n,5);return this;},onSnapshot(_,notify){count++; update = notify; return () => {};}};
  const db = {collection:() => ({where:() => query})};
  const auth = {currentUser:owner,onAuthStateChanged(fn){queueMicrotask(() => fn(this.currentUser));return () => {};}};
  const firebase = {initializeApp:() => ({options,auth:() => auth,firestore:() => db}),firestore:{}};
  vm.runInNewContext(source,{self,URL,firebase,importScripts(){},
    setTimeout(callback,delay){timers.set(++serial,{callback,at:now+delay});return serial;},
    clearTimeout(id){timers.delete(id);}});
  const connect = (uid = owner.uid) => {
    const port = {messages:[],postMessage(value){this.messages.push(value);},close(){}};
    self.onconnect({ports:[port]});
    port.onmessage({data:{options,uid,login:1000}});
    return port;
  };
  const first = connect();
  await turn();
  update({docs:[{id:'one',data:() => ({userId:'owner',firstName:'visible'})}],metadata:{}});
  for (const interval of [299000,1000,60000]) {
    advance(interval);
    assert.equal(timers.size,0,'the active page has no idle deadline');
    assert.equal(count,1);
    assert.equal(JSON.parse(first.messages.at(-1).rows)[0].firstName,'visible');
  }
  first.onmessage({data:'retainFavorites'});
  advance(4999);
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
  const fresh = connect();
  await turn();
  update({docs:[{id:'two',data:() => ({userId:'owner',firstName:'current'})}],metadata:{}});
  fresh.onmessage({data:'retainFavorites'});
  advance(5000);
  const expired = connect();
  await turn();
  assert.equal(count,3,'expired handoff requests a new confirmed snapshot');
  assert.equal(expired.messages.some(value => value?.rows), false);
});

test('active owner tabs share a bounded head and lose revoked, offline or signed-out rows together',async () => {
  for (const ending of ['revoked','logout']) {
    let update, deny, profile, authChanged, rowWatches=0, profileWatches=0, closedWatches=0;
    const self={location:{href:'https://example.test/owner-avatar-worker.js?sdk=1.2.3'}};
    const auth={currentUser:owner,onAuthStateChanged(fn){authChanged=fn;queueMicrotask(()=>fn(this.currentUser));return ()=>{};}};
    const query={
      where(field,op,uid){assert.deepEqual([field,op,uid],['userId','==',owner.uid]);return this;},
      orderBy(){return this;},limit(n){assert.equal(n,5);return this;},
      onSnapshot(_,fn,fail){rowWatches++;update=fn;deny=fail;return ()=>closedWatches++;}
    };
    const db={collection:name=>name==='avatars'?query:{doc:()=>({
      onSnapshot(_,fn){profileWatches++;profile=fn;return ()=>closedWatches++;}
    })}};
    const firebase={initializeApp:()=>({options,auth:()=>auth,firestore:()=>db}),firestore:{}};
    vm.runInNewContext(source,{self,URL,firebase,importScripts(){},setTimeout,clearTimeout});
    const connect = (extra={})=>{
      const port={messages:[],postMessage(value){this.messages.push(value);},close(){}};
      self.onconnect({ports:[port]});
      port.onmessage({data:{sharedHead:true,options,uid:owner.uid,login:1000,...extra}});
      return port;
    };
    const first=connect();
    await turn();
    const snapshot=(ids,metadata={})=>update({metadata,docs:ids.map(id=>({id,data:()=>({userId:owner.uid})}))});
    snapshot(['private','public']);
    const second=connect({includeOwnerProfile:true});
    assert.equal(second.messages.at(-1),null,'new tab waits for the unresolved guide');
    profile({metadata:{},data:()=>({isOnboarded:true,activeAvatarGuideId:'draft'})});
    const rows=port=>JSON.parse(port.messages.at(-1).rows).map(row=>row.id);
    for (const client of [first,second]) assert.deepEqual(rows(client),['private','public']);
    for (const other of [{uid:'another'},{login:2000},{options:{...options,projectId:'another'}}]) {
      assert.deepEqual(connect(other).messages,['fallback']);
    }
    snapshot(['private'],{fromCache:true});
    for (const client of [first,second]) assert.equal(client.messages.at(-1),null);
    snapshot(['public']);
    for (const client of [first,second]) assert.deepEqual(rows(client),['public']);
    const third=connect();
    first.onmessage({data:'stop'});
    snapshot(['next']);
    for (const client of [second,third]) assert.deepEqual(rows(client),['next']);
    assert.equal(closedWatches,0);
    if (ending==='revoked') deny({code:'permission-denied'});
    else {auth.currentUser=null;authChanged(null);}
    for (const client of [second,third]) {
      const last=client.messages.at(-1);
      assert.equal(last?.error || last,ending==='revoked'?'permission-denied':'fallback');
    }
    assert.deepEqual([rowWatches,profileWatches,closedWatches],[1,1,2]);
  }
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

test('a late owner poster cannot cross a video or access change',async () => {
  const posterFor = 'https://media.example/hero.mp4', poster = 'https://media.example/hero.jpg';
  for (const change of ['none','video','access']) {
    const reading = Promise.withResolvers();
    const worker = fixture(owner,()=>reading.promise), port = worker.connect();
    await turn();
    worker.row({...photo,training:{__proto__:null,heroVideoUrl:posterFor}});
    port.onmessage({data:{posterFor}});
    if (change === 'video') worker.row({...photo,training:{__proto__:null,heroVideoUrl:posterFor+'2'}});
    if (change === 'access') worker.revoke();
    reading.resolve(poster);
    await turn();
    assert.equal(port.messages.at(-1).poster,change === 'none' ? poster : undefined);
    port.onmessage({data:'stop'});
  }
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

test('favorite rows survive a same-login Auth confirmation before reload validation finishes', async () => {
  const script = fs.readFileSync(require.resolve('../web/avatar-list-start.js'),'utf8');
  const restore = script.slice(script.indexOf('  async function restoreAuth()'),
    script.indexOf("    const base = 'https://www.gstatic.com/firebasejs/'")) + '}';
  async function race(current, {age=100, type='reload', build='current', online=true, marker=login, ownerList=false}={}) {
    const now = 700000;
    const route = ownerList ? '#/avatar-list' : '#/favorites';
    const handoff = {...login,at:now-age,build,worker:'test-list', ...(ownerList ?
      {workerOnly:true,retainList:true} : {route,favorites:{
        rows:[{id:'public',isPublic:true,firstName:'Public'}, {id:'private',owned:true}]}})};
    let bind;
    const painted = [], watches = [];
    const ctx = {authResolved:false,previewTitles:null,previewGlyphs:null,
      window:{hauauAvatarViewer:()=>JSON.stringify(current), hauauAvatarConnection:{
        prepare(_config,owner,worker){if (worker) watches.push(worker);else assert.deepEqual(owner,current);},listen(){},warm(){}}},
      performance:{getEntriesByType:()=>[{type}]}, Date:{now:()=>now},navigator:{onLine:online},
      sessionStorage:{removeItem(){}},reloadKey:'reload',reloadWindowMs:5000,releaseConfig:{build:'current',sdk:'1.2.3',options},
      json:JSON.parse,storage:(store,key)=>key==='reload'?JSON.stringify(handoff):
        key==='profile'?JSON.stringify(marker):null,profileLoginKey:()=>'profile',
      passwordAccepted:()=>true,isProfileRoute:()=>false,route:()=>route,
      sameScope:(a,b)=>a&&b&&a.uid===b.uid&&a.project===b.project&&a.login===b.login,
      pageBinding:()=>new Promise(resolve=>{bind=resolve;}),setTimeout(){},
      renderOwner:()=>painted.push(ownerList ? 'confirmed owner query' :
        ctx.favoriteReload.favorites.rows.map(row=>row.id).join('/'))};
    ctx.warmFavoriteReload = () => handoff;
    vm.runInNewContext(script.slice(script.indexOf('  const favoriteEntry ='),
      script.indexOf('  window.hauauFavoritePagePainted')) + restore,ctx);
    const pending = ctx.restoreAuth();
    ctx.authResolved = true;
    bind({build:'current',project:options.projectId});
    await pending;
    return {painted,watches};
  }
  assert.deepEqual(await race(login),{painted:['public/private'],watches:['test-list']});
  assert.deepEqual(await race(login,{ownerList:true}),{painted:['confirmed owner query'],watches:['test-list']});
  for (const [identity, settings] of [[null,{}],[{...login,uid:'other'},{}],
    [login,{age:5000}],[login,{online:false}],[login,{build:'different'}]]) {
    assert.deepEqual(await race(identity,{...settings,ownerList:true}),{painted:[],watches:[]});
  }
  for (const [identity, settings] of [[null,{}],[{...login,uid:'other'},{}],
    [{...login,login:2000},{}],[login,{marker:null}],[login,{age:5000}],
    [login,{type:'navigate'}],[login,{build:'previous'}],[login,{online:false}]]) {
    assert.deepEqual(await race(identity,settings),{painted:[],watches:[]});
  }
});

test('a quick public favorite visit retains live owner names and portraits from the visible list', () => {
  const script = fs.readFileSync(require.resolve('../web/avatar-list-start.js'),'utf8');
  const connection = fs.readFileSync(require.resolve('../web/owner-avatar-connection.js'),'utf8');
  const window = {hauauAvatarViewer:() => JSON.stringify(login)};
  const ports = [];
  class SharedWorker {
    constructor() {
      this.port = {postMessage(){},close(){}};
      ports.push(this.port);
    }
  }
  const context = {window,SharedWorker,URL,document:{baseURI:'https://example.test'},
    crypto:{randomUUID:() => 'test-worker'},setTimeout,clearTimeout,
    json:value => value ? JSON.parse(value) : null,
    sameScope:(a,b) => !!b && a.project===b.project && a.uid===b.uid && a.login===b.login,
    navigator:{onLine:true},passwordAccepted:() => true,route:()=>'#/favorites',reloadWindowMs:5000};
  vm.runInNewContext(connection,context);
  vm.runInNewContext(script.slice(script.indexOf('  function favoriteOwnerSource('),
    script.indexOf('  let pressedSection')),context);
  const scope = {...login,favoriteIds:['omi','private']};
  const source = window.hauauFavoriteOwnerConnection;
  const updates = [];
  window.hauauPrivateGalleryStart = {refreshOwnerPortrait:() => updates.push(source.rows(scope))};
  const binding = {sdk:'1.2.3',build:'current',options};
  const stopList = source.listen(binding,scope,() => {});
  const hold = (...ids) => window.hauauHoldFavoriteOwners(login.project,login.uid,login.login,ids);
  const rows = () => JSON.parse(window.hauauOwnedFavoriteRows(login.project,login.uid,login.login));
  assert.equal(hold('private'),null,'no display proof before the server row');
  const publish = row => ports[0].onmessage({data:row && {rows:JSON.stringify(row)}});
  const privateRow = {id:'private',userId:login.uid,isPublic:false,firstName:'Private',avatarImageUrl:'portrait'};
  publish([privateRow]);
  assert.equal(hold('different-page'),null);
  assert.equal(window.hauauHoldFavoriteOwners(login.project,login.uid,2000,['private']),null);
  const leaveDetail = hold('omi','private');
  stopList();
  assert.equal(rows()[0].firstName,'Private');
  assert.equal(rows()[0].avatarImageUrl,'portrait');
  publish(null);
  assert.deepEqual(rows(),[],'pending or invalidated work authorizes no portrait');
  publish([{...privateRow,firstName:'Edited',avatarImageUrl:'updated'}]);
  leaveDetail();
  const back = source.listen(binding,scope,() => {});
  assert.equal(rows()[0].firstName,'Edited');
  assert.equal(rows()[0].avatarImageUrl,'updated');
  assert.equal(ports.length,1,'return and handoff use exactly the existing worker');
  publish([]);
  assert.deepEqual(rows(),[],'revoked ownership disappears on return');
  back();
  assert.ok(updates.includes(undefined),'the private startup receives row invalidation');
  assert.ok(updates.includes(JSON.stringify([privateRow])),'the private startup receives the existing worker result');
});

test('disposing the previous favorite view cannot discard three newly displayed favorites on immediate reload', () => {
  const script = fs.readFileSync(require.resolve('../web/avatar-list-start.js'),'utf8');
  let hide, saved;
  const rows = [{id:'first',isPublic:true},{id:'mine',owned:true},{id:'new',isPublic:true}];
  const ctx = {window:{addEventListener(_,fn){hide=fn;}},
    sessionStorage:{removeItem(){saved=null;},setItem(_,v){saved=JSON.parse(v);}},
    storage:()=>JSON.stringify({...login,member:true}), releaseConfig:{build:'current',options},
    json:value=>value?JSON.parse(value):null, Date:{now:()=>4000},
    profileLoginKey:()=>'profile',isProfileRoute:()=>false,route:()=>'#/favorites',
    navigator:{onLine:true},passwordAccepted:()=>true,
    sameScope:(a,b)=>a&&b&&a.uid===b.uid&&a.login===b.login&&a.project===b.project,
    favoriteEntry:null,favoriteReload:null,reloadKey:'reload',authResolved:false,reloadOwner:null,boundFavorites:null,returningFavorites:null};
  vm.runInNewContext(script.slice(script.indexOf('  window.hauauBindFavoriteReload ='),
    script.indexOf('  window.hauauFavoriteReload =')),ctx);
  vm.runInNewContext(script.slice(script.lastIndexOf("  window.addEventListener('pagehide'"),
    script.indexOf('  window.hauauSubscribeAvatarRows')),ctx);
  const bind = read => ctx.window.hauauBindFavoriteReload(login.project,login.uid,login.login,read);
  const stopPrevious = bind(()=> '');
  const stopCurrent = bind(()=>JSON.stringify({page:0,pages:1,rows}));
  if (stopPrevious) stopPrevious(); else bind(null);
  hide({persisted:false});
  assert.deepEqual(saved?.favorites.rows,rows);
  stopCurrent();
  hide({persisted:false});
  assert.equal(saved,null);
  let liveRow = {id:'public',firstName:'Struppi',avatarImageUrl:'https://test/portrait',isPublic:true};
  const release = ctx.window.hauauBindFavoriteReload(login.project,login.uid,login.login,
    ()=>liveRow ? JSON.stringify({page:0,pages:1,rows:[liveRow]}) : '',null,true);
  const warming = bind(()=> '');
  hide({persisted:false});
  assert.deepEqual(saved?.favorites.rows,[liveRow],'the retained detail fills the return before the list paints');
  ctx.storage=()=>JSON.stringify({...login,login:login.login+1,member:true});
  hide({persisted:false});
  assert.equal(saved,null,'another sign-in cannot inherit the public favorites page');
  ctx.storage=()=>JSON.stringify({...login,member:true});
  liveRow=null;
  hide({persisted:false});
  assert.equal(saved,null,'the live detail revoked its public row');
  warming(); release();
});

test('a rapid favorites reload after a release change uses the confirmed membership of this tab', () => {
  const html = fs.readFileSync(require.resolve('../web/index.html'),'utf8');
  const implementation = html.slice(html.indexOf('    function warmFavoriteReload()'),
    html.indexOf('    function warmOwnerListReload()'));
  const now=10000, id='favorite', member={...login,member:true};
  const membership={uid:login.uid,login:login.login,at:1,data:[id]};
  const row={id,firstName:'Struppi',isPublic:true,publicationEpoch:7,liked:true};
  const saved={...login,at:now-50,build:'older',route:'#/favorites',favorites:{page:0,pages:1,rows:[row]}};
  function start({account=member,ids=membership,receipt=saved,build='new',navigation='reload'}={}) {
    const values=new Map([['hauau.avatarList.reload',receipt],
      ['owner.start.v1.'+login.project+'.favoriteIds',ids]]);
    const result=vm.runInNewContext(implementation+';warmFavoriteReload()',{
      initialRoute:'#/favorites',navigator:{onLine:true},performance:{getEntriesByType:()=>[{type:navigation}]},
      location:{hostname:'localhost'},document:{getElementById:()=>({textContent:JSON.stringify({options,build})})},
      Date:{now:()=>now},localStorage:{getItem:()=>JSON.stringify(account)},
      sessionStorage:{getItem:name=>JSON.stringify(values.get(name)??null)}
    });
    return result && JSON.parse(JSON.stringify(result));
  }
  assert.deepEqual(start({build:'older'}),saved);
  const migrated=start();
  assert.equal(migrated.build,'new');
  assert.equal(migrated.at,saved.at);
  assert.deepEqual(migrated.favorites.rows,[{id,firstName:'Struppi',publicationEpoch:7,isPublic:true}]);
  for (const receipt of [null,{...saved,at:50},
      {...saved,favorites:{...saved.favorites,rows:[{...row,isPublic:false,owned:true}]}},
      {...saved,favorites:{...saved.favorites,rows:[{...row,id:'removed'}]}}]) {
    const pending=start({receipt});
    assert.equal(pending.requestFavoritePage,true);
    assert.equal(pending.favorites,undefined,'unconfirmed details never paint from the old build');
  }
  for(const settings of [{ids:null},{ids:{...membership,data:[]}},{ids:{...membership,uid:'other'}},
      {account:{...member,login:2000}},{navigation:'navigate'}]) {
    const pending = start(settings);
    assert.equal(pending.requestFavoritePage,true);
    assert.equal(pending.favorites,undefined,'the current scope only requests an authenticated page');
    assert.equal(pending.login,(settings.account || member).login);
  }
  for(const settings of [{account:null},{account:{...member,member:false}},{navigation:'back_forward'}]) {
    assert.equal(start(settings),null,'no member page for guests and unrelated history');
  }
});

test('a mixed favorite reload waits for its own private row and decoded picture before handing over to Flutter', async () => {
  const script = fs.readFileSync(require.resolve('../web/avatar-list-start.js'),'utf8');
  const scope = {...login,worker:'list',favoriteIds:['private'],favorites:{rows:[
    {id:'one',firstName:'One',isPublic:true},{id:'two',firstName:'Two',isPublic:true},
    {id:'private',firstName:'Avatar',owned:true}]}};
  function element(tag) {
    const node = {tag,dataset:{},children:[],isConnected:true,textContent:'',getBoundingClientRect:()=>({width:50,height:30,top:5,bottom:35}),
      setAttribute(){},hasAttribute(name){return this[name] !== undefined;},
      append(...children){this.children.push(...children);},replaceChildren(...children){this.children=children;},
      querySelectorAll(selector) {
        const links = this.children.filter(child => child.dataset?.ownedFavorite);
        if (selector === '[data-owned-favorite]') return links;
        if (selector === '[data-owned-favorite] img') return links.flatMap(link => link.children[0].children);
        return [];
      },
      querySelector(selector) {return this.children.find(child => child.tag === selector ||
        selector === '[data-favorite-rows]' && 'favoriteRows' in child.dataset);}};
    return node;
  }
  for (const allowed of [true,false]) {
    const main=element('main'),section=element('section'),names=[];
    let rows, pictures=0, ready=0, removed=0;
    section.querySelector = s => s === 'main' ? main : main.querySelector(s);
    section.querySelectorAll = s => main.children[0].querySelectorAll(s);
    section.remove = () => {removed++;};
    const ctx = vm.createContext({window:{innerHeight:900,addEventListener(){},removeEventListener(){},
      hauauAvatarConnection:{rows:()=>JSON.stringify([{id:'different',userId:login.uid,isPublic:false}])},
      hauauFavoriteOwnerConnection:{rows:()=>rows && JSON.stringify(rows),favoriteIds:()=>scope.favoriteIds},
      hauauHeroMedia:{favoriteRowsReady(){ready++;}},hauauPrepareOwnerPortrait:async()=>{pictures++;return 'data:image/png;base64,example';}},
      document:{body:{},createElement:element,getElementById:()=>section,
        querySelectorAll:s=>s.includes('name')?names:[],addEventListener(){},removeEventListener(){}},
      navigator:{onLine:true},passwordAccepted:()=>true,json:v=>v&&JSON.parse(v),activeScope:()=>scope,
      sameScope:(a,b)=>a?.uid===b?.uid&&a?.login===b?.login&&a?.project===b?.project,
      route:()=>'#/favorites',authResolved:false,disconnected:false,host:section,favoriteReload:scope,
      favoriteOpen:null,authReady:true,warmFavoriteReload:()=>scope,putText:(el,text)=>{el.textContent=text;},symbol:()=>''});
    vm.runInContext(script.slice(script.indexOf('  const favoriteEntry ='),script.indexOf('  window.hauauHoldFavoriteOwners')),ctx);
    vm.runInContext(script.slice(script.indexOf('  let pressedSection'),script.indexOf('  window.hauauBindFavoriteReload')),ctx);
    vm.runInContext(script.slice(script.indexOf('  function renderFavoritePreview('),script.indexOf('  function renderNavigation(')),ctx);
    ctx.renderFavoritePreview(scope);
    assert.equal(ready,0,'a confirmed but unrelated owner-head row cannot release this favorite');
    ctx.window.hauauFinishSection();
    assert.equal(removed,0,'Flutter may finish its header while the private row is pending');
    rows = allowed ? [{id:'private',userId:login.uid,isPublic:false,nickname:'Private owner',
      imageUrls:['https://example.test/actual-photo']}] : [];
    ctx.renderFavoritePreview(scope);
    await Promise.resolve();
    const link=section.querySelectorAll('[data-owned-favorite]')[0];
    assert.equal(link.querySelector('b').textContent,allowed?'Private owner':'Avatar');
    assert.equal(pictures,allowed?1:0);
    if (allowed) {
      assert.equal(ready,0,'a prepared URL has not yet painted any pixels');
      const photo=link.querySelector('span').children[0];
      photo.complete=true;
      photo.onload();
      ctx.favoriteReload = {...scope,favorites:{...scope.favorites,rows:scope.favorites.rows.map(row=>({...row,hearts:1}))}};
      ctx.renderFavoritePreview(scope);
      assert.equal(link.querySelector('span').children[0],photo);
      assert.equal(pictures,1,'a counts update reuses the already displayed portrait');
    }
    assert.equal(ready,1,'an actual image or a definitive absent owner row completes the paint');
    for (const row of scope.favorites.rows) {
      const name=element('b'); name.dataset.favoriteName=row.id; name.textContent=row.firstName; names.push(name);
    }
    vm.runInContext("expectedRows={one:false,two:false,private:false}; checkRowPaint()",ctx);
    if (allowed) {
      assert.equal(removed,0,'the confirmed owner name cannot be replaced by a Flutter placeholder');
      names[2].textContent='Private owner';
      vm.runInContext('checkRowPaint()',ctx);
    }
    assert.equal(removed,1);
  }
});

test('a second favorite reload before Flutter paints keeps only the same still-visible page with current membership', () => {
  const script = fs.readFileSync(require.resolve('../web/avatar-list-start.js'),'utf8');
  const previous = {...login,at:4000,build:'current',route:'#/favorites',worker:'test-list',
    favorites:{page:0,pages:1,rows:[{id:'one',owned:true}]}};
  function unload({read='',preview=true,account=login,marker=login,ids=['one'],page=0,
    pendingOpen=null,age=3999,resolved=true,build='current',bound=login,handoff=previous}={}) {
    let hide, saved = null, kept;
    const ctx = {window:{addEventListener(_,fn){hide=fn;},hauauAvatarViewer:()=>JSON.stringify(account),
      hauauAvatarConnection:{name:()=>null,suspend(_,retain){kept=retain;}}},
      sessionStorage:{removeItem(){saved=null;},setItem(_,v){saved=JSON.parse(v);}},
      storage:(_,key)=> JSON.stringify(key==='profile'?marker:saved), releaseConfig:{build,options},
      json:value=>value?JSON.parse(value):null, Date:{now:()=>previous.at+age},
      cachedPart:part=>part==='favoriteIds'?ids:page,profileLoginKey:()=>'profile',
      isProfileRoute:()=>false,route:()=>'#/favorites',navigator:{onLine:true},passwordAccepted:()=>true,
      sameScope:(a,b)=>a&&b&&a.uid===b.uid&&a.login===b.login&&a.project===b.project,
      host:{isConnected:preview,hidden:false,querySelector:()=>preview},reloadWindowMs:5000,
      favoriteEntry:handoff,favoriteReload:handoff,reloadKey:'reload',authResolved:resolved,reloadOwner:account,
      favoriteOpen:pendingOpen,boundFavorites:bound&&{scope:bound,read:()=>read},returningFavorites:null};
    vm.runInNewContext(script.slice(script.lastIndexOf("  window.addEventListener('pagehide'"),
      script.indexOf('  window.hauauSubscribeAvatarRows')),ctx);
    hide({persisted:false});
    return {saved,kept};
  }
  for (const settings of [{},{resolved:false,bound:null}]) {
    assert.deepEqual(unload(settings),{saved:previous,kept:true},'preserves original expiry and worker');
  }
  for (const settings of [{preview:false},{account:null},{account:{...login,uid:'other'}},
    {marker:null},{ids:[]},{ids:null},{ids:['one','new']},{page:1},{pendingOpen:{page:1}},
    {age:5000},{build:'new'},{bound:{...login,login:2000}}]) {
    assert.deepEqual(unload(settings),{saved:null,kept:false});
  }
  const empty = {page:0,pages:0,rows:[]};
  const actual = unload({read:JSON.stringify(empty),ids:[]});
  assert.deepEqual(actual.saved.favorites,empty);
  assert.equal(actual.kept,false);

  const tapped = {id:'public',isPublic:true,firstName:'Card',publicationEpoch:7,hearts:1,liked:true};
  const page = {page:0,pages:1,rows:[{id:'one',owned:true,firstName:'Avatar'},tapped]};
  const ids = page.rows.map(row=>row.id);
  const initial = unload({read:JSON.stringify(page),ids,age:10}).saved;
  const second = unload({handoff:initial,ids,age:200,bound:null,resolved:false}).saved;
  assert.deepEqual(second,initial);
  const removed = unload({handoff:initial,ids:['public'],age:200,bound:null,resolved:false}).saved;
  assert.deepEqual(removed.favorites.rows,[tapped],'removing the private star keeps the verified public row');
  assert.equal(removed.at,initial.at,'returning does not renew the authority of the displayed page');
  assert.equal(removed.worker,undefined);
  function element() {
    return {dataset:{},children:[],setAttribute(){},querySelector(){},querySelectorAll(){return [];},
      append(...children){this.children.push(...children);}};
  }
  const main = element();
  const opening = {window:{},favoriteOpen:null,queueMicrotask,
    storage:()=>JSON.stringify(login),profileLoginKey:()=>'profile',json:JSON.parse,
    navigator:{onLine:true},passwordAccepted:()=>true,holdFavoritesForHome(){},
    checkRowPaint(){},holdingFavoritesForHome:()=>true,
    document:{createElement:element},host:{querySelector:()=>main},
    disconnected:false,route:()=>'#/favorites',favoriteReload:second,
    sameScope:(a,b)=>a?.uid===b?.uid&&a?.project===b?.project&&a?.login===b?.login,
    activeScope:()=>login,favoriteOwnerSource:()=>null,ownedFavorites:()=>[],symbol:()=>'',boundFavorites:null,currentLabels:null};
  vm.runInNewContext(script.slice(script.indexOf('  function renderFavoritePreview('),
    script.indexOf('  function renderNavigation(')),opening);
  opening.renderFavoritePreview(login);
  vm.runInNewContext(script.slice(script.indexOf('  window.hauauFavoriteReload ='),
    script.indexOf('  window.hauauTakeFavoritePage =')),opening);
  const link = main.children[0].children.find(node=>node.children?.[1]?.textContent==='Card');
  assert.equal(link.href,'#/home');
  link.onclick({preventDefault(){}});
  opening.boundFavorites={scope:login};
  const selected=opening.window.hauauTakeFavoriteOpen();
  assert.equal(selected,'public');
  assert.equal(opening.window.hauauTakeFavoriteOpen(),'');
  const reload=JSON.parse(opening.window.hauauFavoriteReload(login.project,login.uid,login.login));
  assert.deepEqual(reload.rows.find(row=>row.id===selected),tapped);
  assert.equal(opening.favoriteReload.at,initial.at);
  assert.equal(opening.window.hauauFavoriteReload(login.project,login.uid,login.login+1),'');

  opening.favoriteReload = {...login, requestFavoritePage:true, favorites:empty};
  opening.finishFavoriteOwnerPaint = () => {};
  opening.currentLabels = {labels:{'favorites.empty':'No favorites yet'}};
  opening.renderFavoritePreview(login);
  const notice = main.children.at(-1).children.at(-1);
  assert.equal(notice.dataset.label, 'favorites.empty');
  assert.equal(notice.textContent, 'No favorites yet');
});

test('all locale catalogs include the empty favorite, checkout and seller actions', () => {
  const directory = __dirname + '/../assets/lang/';
  for (const file of fs.readdirSync(directory).filter(name => name.endsWith('.json'))) {
    const labels = JSON.parse(fs.readFileSync(directory + file, 'utf8'));
    for (const key of ['favorites.empty', 'media.payCard', 'media.payCredits', 'media.purchasing',
      'media.price', 'media.required', 'media.available', 'media.purchaseFailed', 'media.wholeYen',
      'media.creditsMissing', 'media.creditsOnlyBelow', 'campaignShop.creditUnit',
      'campaignShop.buyCredits', 'buttons.cancel', 'seller.unlink', 'seller.unlinkPrompt',
      'seller.deleteAccountPrompt', 'avatars.details.delete']) {
      assert.ok(labels[key]?.trim(), file + ' missing ' + key);
    }
    assert.deepEqual(labels['media.creditsMissing'].match(/\{\w+\}/g), ['{count}'], file);
    assert.deepEqual(labels['media.creditsOnlyBelow'].match(/\{\w+\}/g)?.sort(), ['{amount}', '{currency}'], file);
  }
});

function ownerListStartup() {
  const script = fs.readFileSync(require.resolve('../web/avatar-list-start.js'), 'utf8');
  const rows = Array.from({length:10}, (_, i) => ({
    id:String(i), preview:{name:'Avatar ' + i, nickname:'Name ' + i, public:false}
  }));
  const cache = {position:{search:'Avatar', page:1}, profile:{onboarded:true, guide:'guide'}, list:rows};
  const connection = {};
  const field = {dataset:{}, value:'', matches:tag => tag === 'input'};
  const view = {querySelector:() => field};
  const ctx = {liveListRequired:null,cachedPart:(part,scope) => scope === login ? cache[part] : null,
    json:value => value ? JSON.parse(value) : null, window:{hauauAvatarConnection:connection},
    passwordAccepted:() => true, navigator:{onLine:true}, sameScope:(a,b) => a === b};
  vm.runInNewContext(script.slice(script.indexOf('  function startupListPosition'), script.indexOf('  function putText')), ctx);
  vm.runInNewContext(script.slice(script.indexOf('  function wireList('), script.indexOf('  function cachedPart')), ctx);
  ctx.renderOwner = () => ctx.startupListPosition(view, login);
  ctx.wireList(view);
  return {ctx, cache, rows, connection, view, field,
    ids:(term,page) => Array.from(ctx.cachedCards(login, term, page), row => row.id)};
}

test('immediate Home to owner list reload reattaches only a confirmed owner query before its first button', () => {
  const script = fs.readFileSync(require.resolve('../web/avatar-list-start.js'), 'utf8');
  const app = {options}, user = {uid:login.uid,isAnonymous:false};
  const rows = [{id:'0',userId:login.uid,firstName:'confirmed',avatarImageUrl:'photo'}];
  let visibleRows = JSON.stringify(rows), hidden, saved, retained = false;
  const connection = {name:scope => scope?.uid === login.uid ? 'worker-name' : null,
    rows:scope => scope?.uid === login.uid ? visibleRows : undefined,
    suspend(_persisted,keep){retained=keep;}};
  const storage = {removeItem(){saved=null;},setItem(_,v){saved=v;},getItem(){return saved;}};
  const context = {ownerTabPreview:null,reloadOwner:null,window:{addEventListener(_,fn){hidden=fn;},hauauAvatarConnection:connection},
    sessionStorage:storage,storage:()=>saved,releaseConfig:{build:'same-build',options},
    observedAuth:{app,currentUser:user},document:{querySelector:()=>null},navigator:{onLine:true},
    accountScope:person=> person ? {...login,uid:person.uid} : null,
    reloadKey:'reload',isProfileRoute:()=>false,route:()=>'#/avatar-list',passwordAccepted:()=>true,
    json:value=>value ? JSON.parse(value) : null, cachedPart:()=>null};
  vm.runInNewContext(script.slice(script.lastIndexOf("  window.addEventListener('pagehide'"),
    script.indexOf('  window.hauauSubscribeAvatarRows')),context);
  hidden({persisted:false});
  assert.equal(retained,true);
  const marker = JSON.parse(saved);
  assert.equal(marker.worker,'worker-name');
  assert.equal(marker.workerOnly,true);
  assert.equal(JSON.stringify(marker).includes('confirmed'),false);
  const {ctx,cache,connection:reload} = ownerListStartup();
  ctx.cachedPart = (part,scope)=>scope?.uid === login.uid ? cache[part] : null;
  assert.equal(ctx.cachedCards(marker,'').length,0,'stored rows alone do not release an unseen list');
  reload.rows=()=>JSON.stringify(rows);
  assert.deepEqual(Array.from(ctx.cachedCards(marker,''),card=>card.name),['confirmed']);
  reload.rows=()=>'[]';
  assert.equal(ctx.cachedCards(marker,'').length,0,'removed while changing documents');
  for (const reason of ['pending','different account','offline','anonymous']) {
    visibleRows = reason === 'pending' ? undefined : JSON.stringify(rows);
    context.observedAuth.currentUser = {...user,uid:reason === 'different account'?'other':user.uid,
      isAnonymous:reason==='anonymous'};
    context.navigator.onLine = reason !== 'offline';
    hidden({persisted:false});
    assert.equal(saved,null,reason);
    assert.equal(retained,false,reason);
  }
});

test('a double reload within its original deadline retains only the authenticated owner page workers', () => {
  const script=fs.readFileSync(require.resolve('../web/avatar-list-start.js'),'utf8');
  const marker={...login,build:'release',at:100,worker:'live',retainList:true,pageWorker:'later',ownerPageIds:['b']};
  let hidden,written,now=220,live='[]',validLogin=true;
  const context={ownerTabPreview:null,window:{addEventListener(_,fn){hidden=fn;},
      hauauAvatarConnection:{name:()=> 'live',rows:()=>live,suspend(){}},
      hauauOwnerPageConnection:{suspend(){}}},
    Date:{now:()=>now},reloadOwner:marker,reloadWindowMs:5000,host:{id:'avatar-list-start',hidden:false,isConnected:true},
    authResolved:false,observedAuth:null,sessionStorage:{removeItem(){written=null;},setItem(_,v){written=JSON.parse(v);}},
    storage:store=>store==='localStorage' ? JSON.stringify(validLogin?login:null):JSON.stringify(written),
    json:JSON.parse,sameScope:(a,b)=>a?.uid===b?.uid&&a?.login===b?.login,profileLoginKey:()=> 'owner',
    releaseConfig:{build:'release',options},reloadKey:'reload',isProfileRoute:()=>false,route:()=>'#/avatar-list',
    passwordAccepted:()=>true,navigator:{onLine:true}};
  vm.runInNewContext(script.slice(script.lastIndexOf("  window.addEventListener('pagehide'"),
    script.indexOf('  window.hauauSubscribeAvatarRows')),context);
  hidden({persisted:false});
  assert.deepEqual(written,marker);
  validLogin=false;
  hidden({persisted:false});
  assert.equal(written,null);
  validLogin=true;
  live=null;
  hidden({persisted:false});
  assert.equal(written,null);
  live='[]';
  now=5100;
  hidden({persisted:false});
  assert.equal(written,null);
});

test('owner list restores the untouched query and second page; real typing and clearing override it', () => {
  const {ctx, view, field, ids} = ownerListStartup();
  const position = () => ({...ctx.startupListPosition(view, login)});
  assert.deepEqual(position(), {search:'Avatar', page:1});
  assert.equal(field.dataset.searchEdited, undefined);
  assert.deepEqual(ids('Avatar', 1), ['4','5','6','7']);
  const state = {term:'Avatar', previewOwner:login};
  field.value = '';
  assert.equal(ctx.takeListSearch(view, state), null);
  assert.equal(field.value, 'Avatar');
  field.value = 'Name 2';
  view.oninput({target:field});
  assert.deepEqual(position(), {search:'Name 2', page:0});
  assert.deepEqual(ids(field.value, 0), ['2']);
  field.value = '';
  view.oninput({target:field});
  assert.equal(field.dataset.searchEdited, 'true');
  assert.deepEqual(position(), {search:'', page:0});
  assert.equal(ctx.takeListSearch(view, state), '');
  assert.equal(ctx.takeListSearch(view, state), null);
  assert.deepEqual(ids('', 2), ['8','9']);
  assert.deepEqual({...ctx.startupListPosition(view, {...login,login:2000})}, {search:'',page:0});
  assert.equal(field.dataset.searchEdited, undefined);
});

test('owner list uses exact authorized address matches; the name-only projection makes no guesses', () => {
  const {rows, cache, connection, ids} = ownerListStartup();
  assert.deepEqual(ids('Berlin', 0), []);
  assert.deepEqual(ids('0 Name', 0), []); // Full name and nickname are not adjacent in the live query.
  rows[8].preview.nickname = 'Berlin';
  assert.deepEqual(ids('Berlin', 0), []); // Earlier unknown addresses might fill page one.
  connection.rows = scope => scope === login ? JSON.stringify(rows.toReversed().map((entry,i) => ({
    id:entry.id, userId:scope.uid, firstName:'Avatar', lastName:entry.id, nickname:entry.preview.nickname,
    city:i < 8 ? 'Berlin' : '', postalCode:'12345', country:'DE', imageUrls:['photo'], isPublic:false
  }))) : undefined;
  cache.listPage={search:'Berlin',page:1,ids:['5','4','3','2']};
  assert.deepEqual(ids('Berlin', 1), ['5','4','3','2']);
  assert.deepEqual(ids('12345 de', 0), ['9','8','7','6']);
  connection.rows = () => '[]';
  assert.deepEqual(ids('', 0), []);
});

test('HTML paging stays operable with a yet unknown search total and remembers one early click', () => {
  const {ctx}=ownerListStartup();
  const label={}, previous={dataset:{listAction:'previous'}}, next={dataset:{listAction:'next'}};
  const controls={querySelector:q=>q==='span'?label:q.includes('previous')?previous:next};
  const view={dataset:{},querySelector:()=>controls};
  ctx.putText=(node,s)=>node.textContent=s;
  ctx.previewPages=new Set();
  ctx.wireList(view);
  for(const button of [previous,next]){
    button.closest=q=>q==='button, nav a'?button:null;
    button.matches=()=>false;
    button.hasAttribute=()=>false;
  }
  ctx.drawListPages(view,0,null,true);
  assert.equal(controls.hidden,false);
  assert.equal(label.textContent,'1');
  assert.equal(previous.disabled,true);
  assert.equal(next.disabled,false);
  view.onclick({target:next});
  assert.equal(view.dataset.listAction,'next');
  assert.equal(next.disabled,true);
  ctx.drawListPages(view,1,2,false);
  assert.equal(label.textContent,'2 / 2');
  assert.equal(previous.disabled,false);
  assert.equal(next.disabled,true);
  let live;
  view.onAvatarAction=action=>live=action;
  view.onclick({target:previous});
  assert.equal(live,'previous');
  ctx.drawListPages(view,0,1,false);
  assert.equal(controls.hidden,true);
});

test('a filtered first page reflects new head matches, leaves deleted IDs out and never reads favorite rows', () => {
  const {ctx,cache,connection,ids} = ownerListStartup();
  const row = (id,city) => ({id, userId:login.uid,city,avatarImageUrl:'photo',firstName:'available'});
  let first = [row('new','Berlin'),row('other','Kiel')];
  let selected = [row('later','Berlin'),row('delisted','Kiel')];
  connection.rows=()=>JSON.stringify(first);
  ctx.window.hauauOwnerPageConnection={rows:()=>JSON.stringify(selected)};
  ctx.window.hauauFavoriteOwnerConnection={rows(){assert.fail('favorite rows do not belong to the owner page');}};
  cache.listPage={search:'Berlin',page:0,ids:['deleted','later','delisted']};
  assert.deepEqual(ids('Berlin',0),['new','later']);
  assert.deepEqual(ids('Berlin',1),[]);
  assert.deepEqual(ids('Kiel',0),['other']);
  assert.deepEqual(ids('Kiel',1),[]);
  selected = [];
  assert.deepEqual(ids('Berlin',0),['new']);
  first = [];
  assert.deepEqual(ids('Berlin',0),[]);
});

test('a late owner page resumes its four IDs without reading the whole account or slicing that page twice', () => {
  const {ctx,cache,connection,ids} = ownerListStartup();
  cache.list = null;
  const row = i => ({userId:login.uid,id:'row'+i, firstName:i===99999?'Last card':'Card',
    isPublic:i%2===0,avatarImageUrl:'photo'+i});
  connection.rows = scope => scope === login ? JSON.stringify([0,1,2,3,4].map(row)) : undefined;
  assert.deepEqual(ids('',0),['row0','row1','row2','row3']);
  assert.deepEqual(ids('',24999),[]);
  let pageRows = [99999,99997,99996,99998].map(row);
  ctx.window.hauauOwnerPageConnection={rows:()=>JSON.stringify(pageRows)};
  cache.listPage={search:'',page:24999,pages:25000,hasNext:false,
    ids:['row99996','row99997','row99998','row99999']};
  assert.deepEqual(ids('',24999),cache.listPage.ids);
  const [published,privateCard] = ctx.cachedCards(login,'',24999);
  assert.equal(published.public,true);
  assert.equal(privateCard.public,false);
  assert.equal(privateCard.confirmedPhoto,'photo99997');
  pageRows = pageRows.filter(row => row.id !== 'row99997');
  assert.deepEqual(ids('',24999),['row99996','row99998','row99999']);
  assert.deepEqual(ids('last card',0),[],'a different visible page cannot supply a new search');
  cache.listPage={search:'last card',page:0,pages:1,hasNext:false,ids:['row99999']};
  assert.deepEqual(ids('last card',0),['row99999']);
  ctx.window.hauauOwnerPageConnection=undefined;
  connection.rows = () => '[]';
  assert.deepEqual(ids('',0),[]);
  cache.list = [{id:'revoked',preview:{name:'Revoked',public:false}}];
  ctx.liveListRequired = login;
  connection.rows = () => undefined;
  assert.deepEqual(ids('',0),[]);
});

test('a single early owner portrait click waits for its real destination when the stored row is missing', () => {
  const script = fs.readFileSync(require.resolve('../web/avatar-list-start.js'),'utf8');
  const dispatch = script.slice(script.indexOf('  function dispatchPreviewOpen()'),script.indexOf('  let reloadTimer'));
  for (const published of [true,false]) {
    const calls = [], card = {dataset:{row:'new'}};
    const ctx = {activeScope:()=>login, pendingOpen:{scope:login,card,action:'chat'},
      cachedPart:()=>null, route:()=>'#/avatar-list', host:{hidden:false,contains:()=>true},
      sameScope:(a,b)=>a===b,disconnected:false, startupListPosition:()=>({search:'',page:0}),
      cachedCards:()=>[{id:'new',public:published}],
      previewReceiver:{owner:login,ready:false,open:(...args)=>calls.push(args)}};
    vm.runInNewContext(dispatch,ctx);
    ctx.dispatchPreviewOpen();
    assert.equal(calls.length,0);
    assert.ok(ctx.pendingOpen);
    ctx.previewReceiver.ready = true;
    ctx.dispatchPreviewOpen();
    ctx.dispatchPreviewOpen();
    assert.deepEqual(calls,[['open:chat','new']]);
    ctx.pendingOpen = {scope:login,card,action:'chat'};
    ctx.cachedCards = () => [];
    ctx.dispatchPreviewOpen();
    assert.equal(calls.length,1,'an avatar removed from the live query cannot be opened');
    assert.equal(ctx.pendingOpen,null);
  }
});

test('only the tapped private favorite can carry its live owner media into this sign-in’s detail', () => {
  const script = fs.readFileSync(require.resolve('../web/avatar-list-start.js'), 'utf8');
  const row = {id:'private',userId:login.uid,isPublic:false,firstName:'hidden',firstNamePublic:false,
    training:{heroVideoUrl:'gs://bucket/clip',privateSetting:'hidden'},writtenTexts:['private text']};
  const window = {hauauAvatarViewer:() => JSON.stringify(login),hauauAvatarConnection:{rows:() => JSON.stringify([row])}};
  const ctx = {window, navigator:{onLine:true}, passwordAccepted:()=>true,json:JSON.parse,
    sameScope:(a,b)=>a?.uid === b?.uid && a?.login === b?.login && a?.project === b?.project};
  vm.runInNewContext(script.slice(script.indexOf('  function favoriteOwnerSource('),script.indexOf('  let pressedSection')),ctx);
  const take = (id,stamp=login.login) => JSON.parse(window.hauauOwnedFavoriteRows(login.project,login.uid,stamp,id));
  assert.equal(take()[0].training,undefined);
  assert.deepEqual(take(row.id)[0].training,{heroVideoUrl:'gs://bucket/clip'});
  assert.equal(take(row.id)[0].firstNamePublic,false);
  assert.equal(take(row.id)[0].writtenTexts,undefined);
  assert.deepEqual(take('other'),[]);
  assert.deepEqual(take(row.id,2000),[]);
  ctx.navigator.onLine = false;
  assert.deepEqual(take(row.id),[]);
});

const portraitCache = fs.readFileSync(require.resolve('../web/index.html'),'utf8')
  .match(/<script id="hauau-owner-portrait-cache">([\s\S]*?)<\/script>/)[1];

test('the Fanclub button reuses the saved card thumbnail only for the same login, avatar and photo', async () => {
  const cards = fs.readFileSync(require.resolve('../web/avatar-list-start.js'),'utf8');
  const storage = new Map(), downloads = [];
  const window = {};
  const crypto = require('node:crypto');
  const revision = crypto.createHash('sha256').update(JSON.stringify(['avatar',imageUrl])).digest('hex');
  const key = 'owner.portrait.v1.'+JSON.stringify([login.project,login.uid,login.login])+'.'+revision;
  const thumbnail='data:image/webp;base64,Zm9v';
  storage.set(key,thumbnail);
  vm.runInNewContext(portraitCache + cards.slice(cards.indexOf('  const {cachedPortrait,'),cards.indexOf('  function rememberPortrait(')),{
    window,favoritePortraitThumb:()=>null,crypto:crypto.webcrypto,TextEncoder,localStorage:{getItem:k=>storage.get(k)},
    sessionStorage:{getItem:()=>null},
    fetch:async url=>{downloads.push(url);return {ok:false};}
  });
  const read = window.hauauPrepareOwnerPortrait;
  assert.equal(await read(login,'avatar',imageUrl,()=>true),thumbnail);
  assert.equal(window.hauauCachedOwnerPortrait(login,revision),thumbnail);
  assert.equal(window.hauauCachedOwnerPortrait({...login,login:2000},revision),null);
  assert.equal(window.hauauCachedOwnerPortrait(login,'no revision'),null);
  assert.equal(await read(login,'avatar','changed.jpg',()=>true,true),null);
  assert.equal(await read(login,'avatar',imageUrl,()=>false),null);
  assert.deepEqual(downloads,[]);
  for (const [user,id,url] of [[{...login,login:2000},'avatar',imageUrl],[login,'other',imageUrl],[login,'avatar','new.jpg']]) {
    assert.equal(await read(user,id,url,()=>true),null);
  }
  assert.deepEqual(downloads,[imageUrl,imageUrl,'new.jpg']);
});

test('a confirmed private favorite keeps the thumbnail from its one visible image load', () => {
  const script=fs.readFileSync(require.resolve('../web/avatar-list-start.js'),'utf8');
  const local=new Map(), sources=[], thumb='data:image/webp;base64,Zm9v';
  let viewer=login;
  const window={hauauAvatarViewer:()=>JSON.stringify(viewer)};
  class Image {
    dataset={}; naturalWidth=100; naturalHeight=100;
    set src(value){this.value=value; sources.push(value);}
    get src(){return this.value;}
  }
  const context={window,Image,observedAuth:{app:{options},get currentUser(){return {...viewer,isAnonymous:false};}},
    accountScope:person=>person,json:JSON.parse,sameScope:(a,b)=>a.project===b.project && a.uid===b.uid && a.login===b.login,
    document:{createElement:()=>({getContext:()=>({drawImage(){}}),toDataURL:()=>thumb})},
    localStorage:{getItem:key=>local.get(key),setItem:(key,value)=>local.set(key,value)},
    sessionStorage:{getItem:()=>null},
    navigator:{onLine:true},passwordAccepted:()=>true};
  vm.runInNewContext(portraitCache + script.slice(script.indexOf('  const {cachedPortrait,'),script.indexOf('  const listTemplate =')),context);
  vm.runInNewContext(script.slice(script.indexOf('  window.hauauShowFavoritePortrait'),script.indexOf('  function renderFavoritePreview')),context);
  const revision='b'.repeat(64), key='owner.portrait.v1.'+JSON.stringify([login.project,login.uid,login.login])+'.'+revision;
  const mount=()=> {
    const slot={dataset:{},isConnected:true,querySelector:()=>null,append(image){this.image=image;image.parentElement=this;}};
    window.hauauShowFavoritePortrait(slot,login.project,login.uid,login.login,'avatar',imageUrl,key);
    return slot.image;
  };
  mount().onload();
  assert.deepEqual(sources,[imageUrl,thumb]);
  assert.equal(window.hauauCachedOwnerPortrait(login,revision),thumb);
  assert.equal(mount().src,thumb);
  assert.equal(sources.filter(url=>url===imageUrl).length,1);
  local.clear(); const pending=mount();
  viewer={...login,login:login.login+1}; pending.onload();
  assert.equal(local.size,0,'a late image from the previous login cannot be saved');
});

function bindHtmlNavigation(nav, location, currentLogin) {
  const html = fs.readFileSync(require.resolve('../web/index.html'),'utf8');
  const routes = html.slice(html.indexOf('    function feedAvatarId('), html.indexOf('    function memberHomeLogin()'));
  const bind = html.slice(html.indexOf('    function bindStartNavigation('), html.indexOf("    window.addEventListener('popstate'", html.indexOf('    function bindStartNavigation(')));
  vm.runInNewContext(routes + bind + '\nbindStartNavigation(nav,null,feedAvatarId(),null);',
    {nav,location,URLSearchParams,initialRoute:location.hash.split('?')[0],returningAvatarMember:()=>!!currentLogin(),
      startupMemberLogin:currentLogin,startupTabs:['#/home','#/avatar-list','#/favorites','#/moments']});
}

for (const stage of ['html', 'deferred script']) {
  test('public and owner favorite routes share the footer and deliver a click once during ' + stage, () => {
    const script = fs.readFileSync(require.resolve('../web/avatar-list-start.js'),'utf8');
    const body = script.slice(script.indexOf('  const nav = document.querySelector'),script.indexOf('  window.hauauReleaseNavigation'));
    for (const hash of ['#/home','#/avatar-list','#/favorites','#/moments']) {
      for (const change of ['none','login','route']) {
        const links = ['#/home','#/avatar-list','#/favorites','#/moments'].map(hash => ({
          hash,setAttribute(){},removeAttribute(){},lastElementChild:{dataset:{}},
        }));
        for (const address of ['#/feed/p?from=favorites','#/feed/private?view=owner&from=favorites']) {
          const nav = {children:links,firstElementChild:links[0]}, location = {hash:address};
          const document = {querySelector:()=>nav, getElementById:()=>null}, frames = [], actions = [];
          const window = {dispatchEvent:event => actions.push(event.type)};
          let login = 'one';
          bindHtmlNavigation(nav,location,()=>login);
          assert.equal(nav.hidden,false);
          const click = () => nav.onclick({target:{closest:()=>links.find(link=>link.hash===hash)},preventDefault(){}});
          if (stage === 'html') click();
          vm.runInNewContext(body,{window,document,location,Event,host:null,pendingOpen:null,
            startupMemberLogin:()=>login,route:()=>location.hash.split('?')[0],requestAnimationFrame:cb=>frames.push(cb)});
          if (stage === 'deferred script') click();
          assert.deepEqual(actions,[]);
          if (change==='login') login='two';
          if (change==='route') location.hash='#/feed/other?view=owner&from=favorites';
          const owner = index => actions.push(links[index].hash);
          window.hauauUpdateNavigation(owner,null,{active:true});
          window.hauauUpdateNavigation(owner,null,{active:true});
          for (const cb of frames) cb();
          assert.deepEqual(actions,change==='none' ? ['hauau-start-tab',hash] : []);
        }
      }
    }
  });
}

test('owner-list footer keeps a restored detail until the selected list reader answers', async () => {
  const script = fs.readFileSync(require.resolve('../web/avatar-list-start.js'),'utf8');
  const body = script.slice(script.indexOf('  let tabRequest ='),script.indexOf('  function startNav('));
  for (const change of ['none','route','login','tab']) {
    const links = ['#/home','#/avatar-list','#/favorites'].map(hash => ({hash}));
    const owner = {project:'demo',uid:'owner',login:123};
    const location = {hash:'#/feed/example?view=owner&from=favorites',pathname:'/',search:''};
    let viewer = owner, release, joined = 0;
    const actions = [];
    const go = index => actions.push(index);
    const context = {
      links,location,navOwner:go, Event, json:JSON.parse,
      window:{dispatchEvent(){},hauauAvatarViewer:() => JSON.stringify(viewer)},
      sameScope:(a,b) => a.login === b.login && a.uid === b.uid && a.project === b.project,
      history:{replaceState(_,__,url){ location.hash = url.slice(url.indexOf('#')); }},
      route:() => location.hash.split('?')[0],
      prepareOwnerTab:() => { joined++; return {owner,ready:new Promise(resolve => { release = resolve; })}; }
    };
    vm.runInNewContext(body+';this.select=selectTab;',context);
    context.select(go,1);
    context.select(go,1);
    assert.deepEqual(actions,[]);
    assert.equal(joined,1);
    assert.equal(location.hash,'#/avatar-list');
    if (change === 'route') location.hash = '#/home';
    if (change === 'login') viewer = {...owner,login:124};
    if (change === 'tab') context.select(go,2);
    release();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(actions,change === 'none' ? [1] : change === 'tab' ? [2] : []);
  }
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
  let tools, paintedRail, heading;
  const config = {options, build, sdk:'1.2.3', ownerFeedWorker:workerVersion};
  const window = {
    addEventListener(name, callback) { events[name] = callback; },
    hauauAvatarViewer: () => account === 'starting' ? undefined : JSON.stringify(account),
    hauauConfirmedFeedControls(previous, live) { return {...previous, hearts:live.hearts,count:live.count,favoriteSelected:live.favoriteSelected}; },
    hauauFeedControls(options) {
      tools=options;
      return {drawCaption(_p,row){rendered.add('caption'); heading = row.nickname || row.firstName;},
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
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/guest-discovery-start.js'),'utf8'),
    {window,document:{getElementById:()=>null}});
  bindHtmlNavigation(nav,context.location,()=>current?.uid);
  vm.runInNewContext(startup,context);
  return {
    worker:() => workers.at(-1), images, requests, writes, actions, nav, players,
    media:() => panel.image, rail:() => paintedRail,
    heading:() => heading,
    storageSurface:(...fields) => window.hauauOwnerPhoto.storageSurface(...fields),
    usePrivateFavorite:scope => window.hauauOwnerPhoto.usePrivateFavorite(scope),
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
function startupSwipeScripts() {
  const index=fs.readFileSync(require.resolve('../web/index.html'),'utf8');
  const wheel = index.match(/<script id="avatar-wheel-input">([\s\S]*?)<\/script>/)[1];
  const swipe = index.match(/<script id="startup-swipe-input">([\s\S]*?)<\/script>/)[1];
  const startup = [...index.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1])
    .find(text=>text.includes('function bindStartNavigation'));
  assert.ok(index.indexOf(swipe) < index.indexOf('<script src="avatar-playback-v1.js"'));
  return {wheel,swipe,startup};
}

test('Mac Safari collects a single Home gesture across the parser gap before the card and navigation exist', () => {
  const {wheel,swipe,startup} = startupSwipeScripts();
  const listeners = {}, emitted = [], timers = new Map(), account = JSON.stringify(login);
  const root = {dataset:{},hasAttribute:()=>Object.hasOwn(root.dataset,'homeSwipeStart')};
  const location = {hash:'#/home',origin:'https://example.test'};
  const window = {
    addEventListener(name,fn) { (listeners[name] ??= []).push(fn); },
    dispatchEvent(e) { emitted.push(e.type); }
  };
  const ctx=vm.createContext({window,location,URL,Event,AbortController,initialRoute:'#/home',
    document:{documentElement:root,querySelector:()=>null},innerWidth:1000,innerHeight:900,
    navigator:{vendor:'Apple Computer, Inc.',userAgent:'Macintosh Safari',maxTouchPoints:0},
    holdInitialFeed:false,startupMemberLogin:()=>account,memberHomeLogin:()=>account,
    privateHomeAvatar:login=>login===account ? 'private' : null,
    setTimeout:fn=>{timers.set(fn,fn);return fn;},clearTimeout:fn=>timers.delete(fn)});
  vm.runInContext(wheel+swipe,ctx);
  const packet = (timeStamp,deltaY,momentum=false) => {
    let captured=0;
    for (const fn of listeners.wheel) fn({target:{},deltaY,deltaX:0,deltaMode:0,timeStamp,momentum,
      clientX:500,clientY:410,preventDefault(){captured++;},stopPropagation(){}});
    return captured;
  };
  assert.equal(packet(10,14),1);
  location.hash = '';
  const bind = startup.slice(startup.indexOf('      const homeLogin = memberHomeLogin();'),
    startup.indexOf('      const home = !!avatar'));
  vm.runInContext('const nav = {};\n'+bind,ctx);
  assert.equal(listeners.wheel.length,2,'one phase observer and one gesture owner');
  assert.equal(packet(25,14),1);
  assert.equal(packet(32,18,true),1);
  assert.equal(timers.size,0);
  assert.deepEqual(emitted,['hauau-home-swipe']);
  assert.deepEqual(JSON.parse(root.dataset.homeSwipe),{login:account,favoriteId:null,avatar:'private',steps:[1]});
  delete root.dataset.homeSwipeStart;
  assert.equal(packet(160,-120),0,'Flutter owns the next gesture');
  delete root.dataset.homeSwipe;
  root.dataset.homeSwipeStart = '';
  listeners.pointerdown[0]({isPrimary:true,button:0,target:{},pointerId:1,clientX:500,
    clientY:410,timeStamp:180,stopPropagation(){}});
  listeners.pointerup[0]({pointerId:1,clientX:500,clientY:490,timeStamp:240});
  assert.equal(packet(260,30),1);
  assert.equal(packet(277,9,true),1);
  assert.deepEqual(JSON.parse(root.dataset.homeSwipe),
    {login:account,favoriteId:null,avatar:'private',steps:[-1,1],hasDrag:true},
    'a mixed queue must stay with the fully interactive pager');
});

test('only confirmed Mac Safari Home starts collecting before the controls exist', () => {
  const {swipe}=startupSwipeScripts();
  for (const [vendor,userAgent,touch,hold,login] of [
    ['Google Inc.','Macintosh Chrome',0,false,'account'],
    ['Apple Computer, Inc.','Macintosh Mobile',5,false,'account'],
    ['Apple Computer, Inc.','Macintosh Safari',0,true,'account'],
    ['Apple Computer, Inc.','Macintosh Safari',0,false,''],
  ]) {
    const root={dataset:{}};
    vm.runInNewContext(swipe,{navigator:{vendor,userAgent,maxTouchPoints:touch},
      document:{documentElement:root},holdInitialFeed:hold,memberHomeLogin:()=>login});
    assert.deepEqual(root.dataset,{});
  }
});

test('one early scroll on the private favorite is replayable and its listener releases a History API route change', () => {
  const {swipe,startup} = startupSwipeScripts();
  const events={}, navigation={}, emitted=[], later=[];
  const root={dataset:{}}, nav={hidden:true,children:[],firstElementChild:{setAttribute(){}},getBoundingClientRect:()=>({top:790})};
  const account=JSON.stringify(login);
  const location={hash:'#/feed/avatar?view=owner&from=favorites',origin:'https://example.test'};
  const window={addEventListener:(name,fn)=>{events[name]=fn;},dispatchEvent:e=>emitted.push(e.type),
    navigation:{addEventListener:(name,fn)=>{navigation[name]=fn;}},
    hauauAvatarWheelPhase:()=> 'start'};
  vm.runInNewContext(swipe+startup,{window,navigator:{},document:{documentElement:root,querySelector:s=>s==='.hauau-start-nav' ? nav : null},
    URL,Event,AbortController,location,holdInitialFeed:false,initialRoute:'#/feed/avatar',sectionLabels:{},
    startupMemberLogin:()=>account,memberHomeLogin:()=>'',publicAvatarVisit:()=>'',feedAvatarId:()=>'avatar',returningAvatarMember:()=>true,
    setTimeout:fn=>{later.push(fn);return later.length;},clearTimeout(){}});
  assert.equal(nav.hidden,false,'a signed-in owner favorite gets the same start navigation');
  let intercepted=0;
  const event={target:{closest:s=>s==='#home-start' ? {} : null},
    deltaY:120,deltaX:0,deltaMode:0,timeStamp:50,
    preventDefault(){intercepted++;},stopPropagation(){}};
  events.wheel(event);
  later.pop()();
  assert.equal(intercepted,1);
  assert.deepEqual(emitted,['hauau-home-swipe']);
  assert.deepEqual(JSON.parse(root.dataset.homeSwipe),{login:account,favoriteId:'avatar',avatar:'avatar',steps:[1]});
  location.hash='#/feed/next?from=favorites';
  navigation.currententrychange();
  // Even an event already dispatched to the obsolete handler must pass through.
  events.wheel(event);
  assert.equal(intercepted,1);
  assert.equal(root.dataset.favoriteSwipeStart,undefined);
  assert.equal(root.dataset.homeSwipe,undefined);
});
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

test('a private favorite gives its one start surface to the matching gallery before the owner can paint', async () => {
  const {checkpoint}=previousFrame();
  const scope=JSON.stringify([login.project,login.uid,login.login,'avatar','revision']);
  const favorite=page({checkpoint,route:'owner&from=favorites'});
  favorite.usePrivateFavorite(scope);
  favorite.deliver([originalRow],true);
  favorite.deliver([originalRow],false);
  favorite.frame();
  assert.equal(favorite.requests.length,0);
  assert.equal(favorite.images.length,0);
  for (const [route,scopeToClaim] of [
    ['owner',scope],
    ['owner&from=favorites',JSON.stringify([login.project,login.uid,login.login+1,'avatar','revision'])],
  ]) {
    const owner=page({checkpoint,route});
    owner.usePrivateFavorite(scopeToClaim);
    owner.deliver([originalRow],true);
    assert.equal(owner.requests.length,1);
    replyWithPhoto(owner.requests[0]);
    await turn();
    assert.equal(owner.images.length,1);
  }
});

test('a storage frame keeps its granted caption and rail when the owner renderer takes it', () => {
  const row = {...photo,training:{heroVideoUrl:'gs://bucket/avatars/avatar/video'}};
  const scope = JSON.stringify([login.project,login.uid,login.login,'avatar','revision']);
  const first = page({route:'owner&from=favorites'});
  first.frame();
  first.deliver([row],false);
  first.unload();
  const next = page({checkpoint:JSON.stringify(first.writes[0]),route:'owner&from=favorites'});
  const frame = {};
  next.storageSurface(scope,frame,true,'Galeriename',{liked:true,hearts:7,count:3,favoriteSelected:true});
  next.deliver([row],false);
  assert.equal(next.media(),frame);
  assert.equal(next.heading(),'Galeriename');
  assert.equal(next.rail().liked,true);
  assert.equal(next.rail().heartKnown,true);
  assert.equal(next.rail().hearts,7);
  assert.equal(next.rail().favoriteSelected,true);
  assert.equal(next.requests.length,0);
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
  const poster = 'https://media.example/hero.jpg';
  first.worker().port.onmessage({data:{posterFor:row.training.heroVideoUrl,poster}});
  first.worker().port.onmessage({data:{posterFor:'https://media.example/old.mp4',poster:'stale.jpg'}});
  assert.equal(playing.poster,poster);
  assert.equal(playing.currentTime,6.25);
  assert.equal(first.players.length,1);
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
  assert.equal(next.heading(),'Avatar');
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
