const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../web/private-gallery-cache.js'), 'utf8');

for (const video of [false, true]) {
  test('private swipe keeps its preview until the ' + (video ? 'first video frame' : 'photo decode') +
      ' and ignores a late frame after leaving', async () => {
    const script = fs.readFileSync(require.resolve('../web/private-gallery-start.js'), 'utf8');
    let attach, finish, current;
    class ResizeObserver {
      constructor(callback) { attach = callback; }
      observe() {}
      disconnect() {}
    }
    const slot = {isConnected:true, clientWidth:320, clientHeight:640,
      append(el) { current = el; el.parentNode = slot; }};
    const document = {
      getElementById:() => ({textContent:'{"options":{"projectId":"demo"}}'}),
      createElement:() => ({
        style:{}, addEventListener(){}, remove(){ this.parentNode = null; },
        play:async()=>{}, pause(){}, decode:()=>new Promise(resolve => { finish = resolve; }),
        requestVideoFrameCallback(callback) { finish = callback; },
      }),
    };
    const window = {addEventListener(){}, hauauPrivateGalleryConnection:{owns:()=>false}};
    const storage = {getItem:()=>null, removeItem(){}, setItem(){}};
    vm.runInNewContext(script,{window,document,ResizeObserver,AbortController,SharedWorker:class {},
      navigator:{onLine:true},sessionStorage:storage,localStorage:storage});
    let presented = 0;
    const mount = () => window.hauauPrivateGalleryStart.mount(slot,'scope','file','1','blob:verified',
      video,{},()=>{},()=>assert.fail('unexpected media error'),()=>presented++);
    const release = mount();
    attach();
    assert.equal(presented,0);
    current.naturalWidth = 320;
    current.readyState = 4;
    finish();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(presented,1);
    release();
    const leave = mount();
    attach();
    leave();
    finish();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(presented,1);
  });
}

test('Home lookahead can resume the same private file after reload without replacing another scope', async () => {
  const viewer = {project:'demo', uid:'member', login:7};
  const scope = JSON.stringify(['demo','member',7,'private','v1']);
  const other = JSON.stringify(['demo','member',7,'other','v1']);
  const marker = JSON.stringify({scope,name:'retained-worker'});
  const opened = [];
  const window = {addEventListener(){}, hauauAvatarViewer:()=>JSON.stringify(viewer)};
  const document = {baseURI:'https://example.test/',getElementById:()=>null};
  const file = {url:'blob:retained',generation:'g1'};
  class SharedWorker {
    constructor(url,{name}) {
      opened.push(name);
      this.port = {postMessage:(_message,[reply])=>reply.postMessage(file)};
    }
  }
  vm.runInNewContext(source,{window,document,URL,SharedWorker,MessageChannel,setTimeout,clearTimeout,
    sessionStorage:{getItem:()=>marker,setItem(){}}
  });
  const peek = scope => window.hauauPrivateGalleryFile(scope,'video',null,null,null,true);
  assert.equal(await peek(other),'');
  assert.deepEqual(opened,[]);
  assert.deepEqual(JSON.parse(await peek(scope)),file);
  assert.equal(await peek(other),'');
  assert.deepEqual(opened,['retained-worker']);
});

test('private gallery reuses bytes only in its worker and releases files when replaced, evicted or cleared', () => {
  const self = {};
  const released = [];
  let serial = 0;
  // Model the sizes and object URL lifetime without allocating 50 MiB per test.
  class SizedBlob {
    constructor([bytes]) { this.size = bytes.byteLength; }
  }
  vm.runInNewContext(source, {self, Blob:SizedBlob, URL:{
    createObjectURL:() => 'blob:' + ++serial,
    revokeObjectURL:url => released.push(url),
  }});
  const port = {};
  self.onconnect({ports:[port]});
  function message(data) {
    let response;
    port.onmessage({data, ports:[{postMessage:value => { response = value; }}]});
    return response;
  }
  const put = (key, generation, mib) =>
    message({key, generation, mime:'video/mp4', bytes:{byteLength:mib * 1024 * 1024}});
  const old = put('a', '1', 12);
  assert.equal(message({key:'a'}).url, old.url);
  assert.equal(put('a', '1', 12).url, old.url);
  const current = put('a', '2', 16);
  assert.equal(message({key:'a'}).generation, '2');
  const leastRecent = put('b', '1', 20);
  message({key:'a'});
  const last = put('c', '1', 25);
  assert.equal(message({key:'b'}), null);
  assert.equal(put('oversized', '1', 51), null);
  assert.deepEqual(released, [old.url, leastRecent.url]);
  message({clear:true});
  assert.deepEqual(released, [old.url, leastRecent.url, current.url, last.url]);
  assert.equal(message({key:'c'}), null);
});

test('a late gallery grant cannot publish after a block, a login change or a new request', async () => {
  const self = {};
  const memberListeners = new Set(), authListeners = new Set(), pending = [];
  const user = {uid:'member', metadata:{lastSignInTime:new Date(1000).toUTCString()}};
  const auth = {
    currentUser:user,
    onAuthStateChanged(fn) {
      authListeners.add(fn);
      queueMicrotask(() => { if (authListeners.has(fn)) fn(auth.currentUser); });
      return () => authListeners.delete(fn);
    }
  };
  const feed = {collection:path => ({doc:() => ({onSnapshot:(_, fn) => {
    if (path === 'avatarMembers') memberListeners.add(fn);
    return () => memberListeners.delete(fn);
  }})})};
  const options = {projectId:'demo',appId:'demo-gallery'};
  const app = {options, auth:() => auth, firestore:() => ({collection:() => ({doc:() => feed})}),
    functions:() => ({httpsCallable:() => () => new Promise(resolve => pending.push(resolve))})};
  const script = fs.readFileSync(require.resolve('../web/private-gallery-authorization.js'),'utf8');
  vm.runInNewContext(script,{self,importScripts:() => {},firebase:{initializeApp:() => app}});
  const guard = self.hauauGalleryAuthorization({scope:JSON.stringify(['demo','member',1000,'avatar','v']),
    options,sdk:'12.0.0'});
  const output = [];
  const granted = {state:'granted',version:'v',confirmedKey:'photo',generation:'1',media:[{key:'photo'}]};
  async function begin() {
    const done = guard.resume('photo','1',result => output.push(result));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(pending.length,1);
    const reply = pending.shift();
    return async data => { reply({data}); await done; };
  }
  const blocked = await begin();
  for (const fn of memberListeners) fn({data:() => ({blocked:true}),metadata:{}});
  await blocked(granted);
  assert.deepEqual(output.splice(0),[null]);
  const stale = await begin(), current = await begin();
  await stale(granted);
  assert.equal(output.length,0);
  await current({...granted,generation:'2'});
  assert.deepEqual(output.splice(0),[null]);
  const accepted = await begin();
  await accepted(granted);
  assert.deepEqual(output.splice(0),[granted]);
  auth.currentUser = null;
  for (const notify of authListeners) notify(null);
  assert.deepEqual(output,[null]);
});

test('a late verified private file paints the role-appropriate rail for owners and visitors', async () => {
  const script = fs.readFileSync(require.resolve('../web/private-gallery-start.js'), 'utf8');
  const scope = JSON.stringify(['demo','owner',7,'avatar','v1']);
  for (const [isOwner,ownerFrame] of [[true,true],[true,false],[false,false]]) {
    const hash = isOwner ? '#/feed/avatar?view=owner' : '#/feed/avatar?from=favorites';
    const saved = {scope,hash,at:Date.now(),layout:{bottom:64},labels:{icons:{favorite:0xe838,selected:0xe838}},key:'photo',generation:'1'};
    const timers = [];
    let grant, mountedInOwner = false, mountedInGallery = false, caption, railVisible = false;
    const photo = {style:{}, addEventListener(){}, remove(){}, decode:async()=>{},
      closest:()=>mountedInOwner ? ownerShell : null};
    const timeline = {};
    const panel = {querySelector:selector=>selector==='[data-shortcut=timeline]' ? timeline :
      {replaceWith:el=>assert.equal(el,photo)}};
    const ownerShell = {style:{},dataset:{},append(){}, remove(){},setAttribute(){},
      querySelector:selector=>selector==='[data-guest-preview]' ? panel : {}};
    const window = {
      addEventListener(){},
      hauauAvatarViewer:()=>JSON.stringify({project:'demo',uid:'owner',login:7}),
      hauauPrivateGalleryConnection:{resume(_scope,_name,_key,_generation,receive){ grant=receive;return true; },end(){}},
      hauauOwnerPhoto:{storageSurface(_scope,el){
        assert.equal(el,photo);
        if (!ownerFrame) return null;
        mountedInOwner=true;
        return () => {};
      }},
      hauauFeedControls:()=>({drawToolbar(){},drawCaption(_,row){caption=row.firstName;},
        drawRail(target,row,id,member,state) {
          railVisible = true;
          assert.equal(target,panel);
          assert.equal(id,'avatar');
          assert.equal(member,true);
          assert.notEqual(state.discussionReadOnly,true);
          assert.equal(state.favoriteSelected,true);
        }}),
    };
    const document = {readyState:'complete',head:{append(){}},fonts:{load:async()=>{}},
      body:{append:()=>{mountedInGallery=true;}},
      getElementById:id=>id==='hauau-firebase-release' ? {textContent:'{"options":{"projectId":"demo"}}'} :
        {content:{cloneNode:()=>({})}},
      createElement:tag=>tag==='img' ? photo : tag==='section' ? ownerShell : {setAttribute(){}},
    };
    vm.runInNewContext(script,{window,document,URL,URLSearchParams,AbortController,SharedWorker:class {},
      sessionStorage:{getItem:key=>key==='hauau.privateGallery.reload.v1' ? JSON.stringify(saved) : null,removeItem(){}},
      localStorage:{getItem:()=>null},navigator:{onLine:true},location:{origin:'https://example.test',hash},
      performance:{getEntriesByType:()=>[{type:'reload'}],mark(){}},setTimeout:fn=>timers.push(fn)});
    for (const fn of timers) fn();
    assert.equal(window.hauauPrivateGalleryStart.pending,true);
    assert.equal(mountedInOwner || mountedInGallery,false);
    grant({url:'blob:confirmed-photo',profile:{isOwner,favorite:true,name:'Mein Avatar',media:[{type:'image'}]}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(mountedInOwner,ownerFrame);
    assert.equal(mountedInGallery,!ownerFrame);
    assert.equal(railVisible,!ownerFrame);
    if (!ownerFrame) {
      assert.equal(caption,'Mein Avatar');
      assert.notEqual(timeline.disabled,true);
    }
    assert.equal(window.hauauPrivateGalleryStart.pending,false);
    grant({stop:true});
    assert.equal(window.hauauPrivateGalleryStart.pending,false);
  }
});
