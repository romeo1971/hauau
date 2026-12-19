const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {resolveObjectURL} = require('node:buffer');
const {setImmediate: nextTurn} = require('node:timers/promises');

const source = fs.readFileSync(require.resolve('../web/private-gallery-cache.js'), 'utf8');
const start = fs.readFileSync(require.resolve('../web/private-gallery-start.js'), 'utf8');
const loginScope = login => JSON.stringify(['demo','owner',login,'private','version']);
const scope = loginScope(7);
const key = 'clip', generation = 'g1';
const rail = {liked:true,hearts:1,count:2};
const file = {
  identity:JSON.stringify([scope,key,generation]),
  blob:new Blob(['private fixture'], {type:'video/mp4'}),
  rail,
};
const profile = {state:'granted',version:'version',confirmedKey:key,generation,isOwner:true};
const ownerPath = 'avatars/private/clip.mp4';

function coldHome(t, autoGrant = false) {
  const {port1,port2} = new MessageChannel();
  const replies = [];
  const check = Promise.withResolvers(), result = Promise.withResolvers();
  let granted = false;
  const self = {hauauGalleryAuthorization:config => ({
    end(){}, clear(){},
    resume(id,version,publish,neighbor,ownerHint,home) {
      assert.deepEqual([config.scope,id,version,neighbor,ownerHint,home],
        [scope,key,generation,true,true,true]);
      const decide = value => {
        granted = !!value;
        publish(value,'current-source');
      };
      check.resolve(decide);
      if (autoGrant) decide(profile);
    },
  })};
  vm.runInNewContext(source,{self,URL,Blob,MessageChannel,setTimeout,clearTimeout});
  const port = {postMessage(message) {
    replies.push({message,granted});
    if (message.url || message.stop) result.resolve(message);
  }};
  self.onconnect({ports:[port]});
  const send = (data,ports=[]) => port.onmessage({data,ports});
  t.after(() => {
    send({clear:true});
    port1.close();
    port2.close();
  });
  send({prepare:{scope}});
  send({resume:{key,generation,ownerHint:true,home:true,reportHomeMiss:true,transfer:true}},[port1]);
  return {
    clear:() => send({clear:true}),
    cached:() => new Promise(resolve => send({key,generation},[{postMessage:resolve}])),
    replies, result:result.promise,
    transfer:payload => port2.postMessage(payload),
    async decision() {
      const decide = await Promise.race([check.promise,result.promise]);
      assert.equal(typeof decide,'function','a fresh Home grant must be requested');
      return decide;
    },
  };
}

for (const allow of [true,false]) {
  test('Safari Home transfer ' + (allow ? 'waits for a fresh grant' : 'rejects revoked access'),
    {timeout:2000}, async t => {
      const home = coldHome(t);
      home.transfer(file);
      const decide = await home.decision();
      await nextTurn();
      assert.ok(!home.replies.some(({message}) => message.url || message.profile));
      assert.equal(await home.cached(),null,'an unconfirmed file must not enter the cache');
      decide(allow ? profile : null);
      const reply = await home.result;
      assert.ok(!home.replies.some(({message,granted}) => message.url && !granted));
      if (!allow) {
        assert.equal(reply.stop,true);
        assert.equal(reply.url,undefined);
        assert.equal(await home.cached(),null);
        return;
      }
      assert.deepEqual(reply.profile,profile);
      assert.deepEqual(reply.rail,rail);
      assert.equal(reply.sourceRevision,'current-source');
      const blob = resolveObjectURL(reply.url);
      assert.equal(blob.type,'video/mp4');
      assert.equal(await blob.text(),'private fixture');
      decide(null);
      await nextTurn();
      assert.equal(home.replies.at(-1).message.stop,true,'live revocation stops the displayed file');
      assert.equal(await home.cached(),null,'a revoked transfer cannot supply the foreground cache');
      assert.equal(resolveObjectURL(reply.url),undefined,'the issued URL must also be retired');
      assert.ok(!home.replies.some(({message,granted}) => message.url && !granted));
    });
}

for (const [reason,payload] of [
  ['different login',{...file,identity:JSON.stringify([loginScope(8),key,generation])}],
  ['different file',{...file,identity:JSON.stringify([scope,'other',generation])}],
  ['different generation',{...file,identity:JSON.stringify([scope,key,'g2'])}],
  ['missing file',null],
]) {
  test('Safari Home transfer rejects a ' + reason, {timeout:2000}, async t => {
    const home = coldHome(t,true);
    home.transfer(payload);
    assert.equal((await home.result).stop,true);
    await nextTurn();
    assert.ok(!home.replies.some(({message}) => message.url || message.profile));
    assert.equal(await home.cached(),null);
  });
}

for (const late of ['transfer','grant']) {
  test('clearing Safari Home before a late ' + late + ' prevents publication and cache refill',
    {timeout:2000}, async t => {
      const home = coldHome(t,late === 'transfer');
      if (late === 'transfer') {
        home.clear();
        home.transfer(file);
      } else {
        home.transfer(file);
        const decide = await home.decision();
        home.clear();
        decide(profile);
      }
      await nextTurn();
      await nextTurn();
      assert.ok(!home.replies.some(({message}) => message.url || message.profile));
      assert.equal(await home.cached(),null);
    });
}

test('only the live Safari Home video can recover a late pause before its first frame', () => {
  for (const cause of ['late pause','tab return','released','revoked','deactivated','other browser']) {
    const url = 'blob:verified';
    const player = Object.assign(new EventTarget(), {
      style:{},duration:10,currentTime:3,readyState:4,paused:true,seeking:false,
      async play(){this.paused=false;}, pause(){this.paused=true;},
      requestVideoFrameCallback(fn){this.frame=fn;},
      remove(){this.parentNode=null;},removeAttribute(){},load(){}
    });
    const document = Object.assign(new EventTarget(), {
      getElementById:()=>({textContent:'{"options":{"projectId":"demo"}}'}), createElement:()=>player,
    });
    let owns=true, frames=0;
    const window = {addEventListener(){},privateHomeAvatar:()=>'private',
      hauauAvatarViewer:()=>JSON.stringify({project:'demo',uid:'owner',login:7}),
      hauauPrivateGalleryConnection:{owns:value=>owns && value===scope}};
    vm.runInNewContext(start,{window,document,URL,location:new URL('https://demo.test/'),
      avatarPlayback:{desktopSafari:cause!=='other browser'},navigator:{onLine:true},SharedWorker:class {},AbortController,
      sessionStorage:{getItem:()=>null,setItem(){},removeItem(){}},requestAnimationFrame:fn=>fn(),
      ResizeObserver:class {constructor(fn){this.observe=fn;} disconnect(){}}});
    const slot = {isConnected:true,clientWidth:320,clientHeight:640,append(el){el.parentNode=this;}};
    const release = window.hauauPrivateGalleryStart.mount(slot,scope,key,generation,url,true,{},
      ()=>{},()=>assert.fail('video error'),()=>frames++,null,true);
    assert.equal(player.style.opacity,'0');
    if (cause==='released') release();
    if (cause==='revoked') owns=false;
    if (cause==='deactivated') release(false);
    document.hidden=cause==='tab return';
    player.pause();
    player.dispatchEvent(new Event('pause'));
    if (document.hidden) {
      assert.equal(player.paused,true);
      document.hidden=false;
      document.dispatchEvent(new Event('visibilitychange'));
    }
    const resumed = cause==='late pause' || cause==='tab return';
    assert.equal(player.paused,!resumed,cause);
    assert.equal(frames,0);
    if (resumed) {
      assert.equal(player.currentTime,3);
      player.frame();
      assert.equal(frames,1);
      assert.equal(player.style.opacity,'');
    }
    release();
  }
});

test('only Safari Home adopts the already playing preview over a parked decoder of the same file', () => {
  for (const scenario of ['moving','other browser','paused','seeking','detached','no pixels','other URL','no proof']) {
    const desktopSafari = scenario !== 'other browser';
    const url = 'blob:verified', proof = 43;
    const slot = () => ({isConnected:true,clientWidth:320,clientHeight:640,
      append(el) { this.element=el; el.parentNode=this; el.isConnected=true; }});
    const video = () => ({tagName:'VIDEO',style:{},duration:10,currentTime:1,readyState:4,
      paused:true,seeking:false,loads:0,addEventListener(){},requestVideoFrameCallback(fn){fn();},
      async play(){this.paused=false;},pause(){this.paused=true;},load(){this.loads++;},
      remove(){this.parentNode=null; this.isConnected=false;},removeAttribute(name){if (name==='src') this.src='';}});
    const window = {addEventListener(){},privateHomeAvatar:()=>'private',
      hauauAvatarViewer:()=>JSON.stringify({project:'demo',uid:'owner',login:7}),
      hauauPrivateGalleryConnection:{owns:value=>value===scope}};
    const document = {getElementById:()=>({textContent:'{"options":{"projectId":"demo"}}'}),createElement:video};
    vm.runInNewContext(start,{window,document,URL,location:new URL('https://demo.test/#/home'),
      avatarPlayback:{desktopSafari},navigator:{onLine:true},SharedWorker:class {},AbortController,
      sessionStorage:{getItem:()=>null,setItem(){},removeItem(){}},requestAnimationFrame:fn=>fn(),
      ResizeObserver:class {constructor(fn){this.observe=fn;} disconnect(){}}});
    const gallery = window.hauauPrivateGalleryStart;
    const mount = (target,preview,grant,claim) => gallery.mount(target,scope,key,generation,url,
      true,{},()=>{},()=>assert.fail('video error'),()=>{},preview,!!preview,true,grant,claim);
    const first = slot(), leave = mount(first,null,proof);
    const old = first.element;
    assert.equal(gallery.soundVideo('private'),old);
    assert.equal(gallery.soundVideo('different'),null);
    leave();
    assert.equal(gallery.soundVideo('private'),null);
    assert.equal(old.paused,true);
    // Flutter cannot borrow a seeking player, so it prepares the same Blob in its own slot.
    old.seeking=true;
    assert.equal(gallery.takeSwipe(scope,key,proof),null);
    old.seeking=false;
    const preview = video(), target = slot();
    slot().append(preview);
    Object.assign(preview,{src:scenario==='other URL'?'blob:different':url,currentTime:3,
      paused:scenario==='paused',seeking:scenario==='seeking',isConnected:scenario!=='detached',
      readyState:scenario==='no pixels'?1:4});
    let claims = 0;
    const release = mount(target,preview,scenario==='no proof'?null:proof,()=>{claims++; return true;});
    const adopted = scenario === 'moving';
    assert.equal(target.element,adopted?preview:old,scenario);
    assert.equal(gallery.soundVideo('private'),target.element,scenario);
    assert.equal(claims,Number(adopted),scenario);
    assert.equal(old.src,adopted?'':url,scenario);
    assert.equal(old.loads,Number(adopted),scenario);
    assert.equal(preview.loads,0);
    assert.equal(preview.currentTime,3);
    if (adopted) assert.equal(preview.paused,false);
    window.hauauPrivateGalleryConnection.owns = () => false;
    assert.equal(gallery.soundVideo('private'),null);
    release();
    gallery.dropVideo(scope);
  }
});

// Keep the tab's session, but discard its entire SharedWorker between documents.
// Both documents and both worker instances run the actual cache script.
for (const scenario of ['reload','late controller','navigate','changed login','leaveHome','other browser',
  'fast reload','neighbor','neighbor immediate','neighbor startup','neighbor startup detour','neighbor logout pending','neighbor clear pending',
  'neighbor login','neighbor clear','neighbor version','neighbor prefix']) {
  test('private Home video across documents: ' + scenario, {timeout:2000}, async t => {
    const desktopSafari = scenario !== 'other browser';
    const baseURI = 'https://demo.test/';
    const publicHome = scenario.startsWith('neighbor startup');
    const values = new Map(), messages = [], requests = [];
    const sessionStorage = {
      getItem:key => values.get(key) ?? null,
      setItem:(key,value) => values.set(key,value),
      removeItem:key => values.delete(key),
    };
    let viewer = JSON.stringify({project:'demo',uid:'owner',login:7});
    const controller = {
      scriptURL:new URL('hero-media-worker.js',baseURI).href,
      postMessage(message,ports) {
        messages.push(structuredClone(message));
        if (message.type !== 'gallery-take') return;
        const parked = messages.find(item => item.type === 'gallery-park' && !!item.neighbors===!!message.neighbors);
        assert.equal(message.ticket,parked.ticket);
        assert.equal(message.identity,parked.identity);
        ports[0].postMessage(parked);
        ports[0].close();
      },
    };
    class SharedWorker {
      constructor() {
        const self = {hauauGalleryAuthorization:() => ({
          end(){},clear(){},
          ownerPath:id => id === key ? ownerPath : null,
          resume(id,version,publish,neighbor,hint,home,path) {
            if (path) requests.push({path});
            publish(profile,'current-source');
          },
        })};
        vm.runInNewContext(source,{self,URL,Blob,MessageChannel,setTimeout,clearTimeout});
        const endpoint = {postMessage:data => this.port.onmessage?.({data})};
        self.onconnect({ports:[endpoint]});
        this.port = {
          close(){},
          postMessage(data,ports=[]) {
            requests.push(data);
            endpoint.onmessage({data,ports});
          },
        };
        t.after(() => this.port.postMessage({clear:true}));
      }
    }
    function openDocument(type, mount = false) {
      const events = {}, frames = [];
      const window = {
        addEventListener:(name,fn) => (events[name] ??= []).push(fn),
        hauauAvatarViewer:() => viewer, privateHomeAvatar:() => publicHome ? null : 'private',
        memberHomeLogin:() => viewer,
      };
      const document = {baseURI,getElementById:() => ({textContent:'{"options":{"projectId":"demo"}}'})};
      const serviceWorker = {controller:type === 'navigate' && scenario === 'late controller' ? null : controller};
      const context = vm.createContext({window,document,URL,crypto,SharedWorker,MessageChannel,
        setTimeout,clearTimeout,sessionStorage,avatarPlayback:{desktopSafari},
        navigator:{onLine:true,serviceWorker},performance:{getEntriesByType:() => [{type}]}});
      vm.runInContext(source,context);
      if (mount) {
        Object.assign(context,{location:new URL(baseURI),innerHeight:640,localStorage:{getItem:()=>null,setItem(){}},
          AbortController,requestAnimationFrame:fn=>frames.push(fn),ResizeObserver:class {
            constructor(layout) { this.layout = layout; }
            observe() { this.layout(); }
            disconnect() {}
          }});
        vm.runInContext(start,context);
      }
      const fire = type => events[type]?.forEach(fn => fn({type}));
      return {window,document,api:window.hauauPrivateGalleryConnection,fire,frames,serviceWorker};
    }
    const first = openDocument('navigate',true);
    if (scenario.startsWith('neighbor')) {
      const {window}=first, bytes=new Uint8Array([5,4,3]);
      const sent=await window.hauauPrivateGalleryFile(scope,key,generation,'video/mp4',bytes,
        false,scenario==='neighbor prefix',!publicHome);
      assert.ok(sent);
      assert.equal(JSON.parse(sent).blob,undefined);
      if (publicHome) {
        // A prior private selection remains the last worker hint even when
        // the selected card at reload is a public one.
        const marker='hauau.privateGallery.connection.v1';
        values.set(marker,JSON.stringify({...JSON.parse(values.get(marker)),key,generation}));
      }
      first.fire('pagehide');
      if(scenario==='neighbor login')viewer=JSON.stringify({project:'demo',uid:'owner',login:8});
      const second=openDocument('reload',publicHome);
      if(scenario==='neighbor startup detour'){
        const other=JSON.stringify(['demo','owner',7,'other','version']);
        assert.ok(await second.window.hauauPrivateGalleryFile(other,'photo','p','image/jpeg',new Uint8Array([9])));
      }
      if(scenario==='neighbor clear')second.window.hauauClearPrivateGallery(scope);
      if (!/immediate|pending/.test(scenario)) { await nextTurn(); await nextTurn(); }
      const read=second.window.hauauPrivateGalleryFile(scope,key,
        scenario==='neighbor version'?'g2':null,null,null,true,false,true);
      if (scenario==='neighbor clear pending') second.window.hauauClearPrivateGallery(scope);
      if (scenario==='neighbor logout pending') {
        viewer=null;
        second.fire('hauau-avatar-viewer');
      }
      const candidate=await read;
      if(!publicHome && !['neighbor','neighbor immediate'].includes(scenario))return assert.equal(candidate,'');
      assert.ok(candidate,'the foreground grant needs the retained generation');
      const {url,generation:version}=JSON.parse(candidate);
      assert.equal(version,generation);
      assert.deepEqual(new Uint8Array(await resolveObjectURL(url).arrayBuffer()),bytes);
      if (scenario==='neighbor') {
        // The server can start issuing keys after the original download.
        // Only a matching complete retained file can seed the encrypted cache.
        const api=second.window, writes=[];
        api.hauauVideoGeneration=async()=>generation;
        api.hauauVideoWrite=async(...args)=>writes.push(args);
        const save=(id=key,version=generation,type='video/mp4',length=3)=>
          api.hauauVideoRetain(scope,id,version,type,'test-key',length);
        await save();
        api.hauauVideoGeneration=async()=>'';
        await save('other');
        await save(key,'other');
        await save(key,generation,'video/webm');
        await save(key,generation,'video/mp4',4);
        assert.equal(writes.length,0);
        await save();
        assert.equal(writes.length,1);
        assert.deepEqual(writes[0].slice(0,5),[scope,key,generation,'video/mp4','test-key']);
        assert.deepEqual([...writes[0][5]],[...bytes]);
        const pending=save();
        api.hauauClearPrivateGallery(scope);
        await pending;
        assert.equal(writes.length,1,'an invalidated RAM entry cannot be restored');
      }
      return;
    }
    // Neither a grant nor the first frame may introduce a second layer.
    const created = [];
    const slot = {isConnected:true,clientWidth:320,clientHeight:640,append(el) { el.parentNode=this; }};
    const video = {style:{},readyState:4,isConnected:true,videoWidth:320,videoHeight:640,currentTime:1,paused:false,
      getBoundingClientRect:()=>({width:320,height:640,top:0,bottom:640}),
      addEventListener(){},async play(){this.paused=false;},pause(){this.paused=true;},requestVideoFrameCallback(fn) { this.frame=fn; },
      after() { assert.fail('native video must stay in front'); }};
    first.document.querySelector = () => null;
    first.document.createElement = tag => {
      created.push(tag);
      assert.equal(tag,'video');
      return video;
    };
    const bytes = new Uint8Array(await file.blob.arrayBuffer());
    const saved = await first.window.hauauPrivateGalleryFile(scope,key,generation,file.blob.type,bytes);
    assert.ok(JSON.parse(saved).url);
    const {name} = JSON.parse(sessionStorage.getItem('hauau.privateGallery.connection.v1'));
    first.api.presentRail('private',viewer,JSON.stringify({...rail,privateVisitor:true,signedIn:true,heartConfirmed:true}));
    const gallery = first.window.hauauPrivateGalleryStart;
    gallery.rememberOwner(scope);
    first.api.trackHome(scope,key,generation,true);
    assert.equal(!!requests.at(-1).trackHome.offer,desktopSafari);
    const activate=gallery.mount(slot,scope,key,generation,JSON.parse(saved).url,true,{},()=>{},()=>assert.fail('video error'),()=>{});
    if (desktopSafari) {
      assert.equal(first.frames.length,1);
      video.pause();
      if (scenario==='leaveHome') activate(false);
      first.frames.shift()();
      assert.equal(video.paused,scenario==='leaveHome','only the active slot may resume after a late WebKit pause');
    } else assert.equal(first.frames.length,0);
    // Exercise both orders: grant before the first frame and frame before grant.
    if (scenario === 'reload') { await nextTurn(); await nextTurn(); }
    video.frame();
    const fast = scenario === 'fast reload';
    if (!fast) { await nextTurn(); await nextTurn(); }
    assert.deepEqual(created,['video']);
    assert.equal(video.parentNode,slot);
    assert.equal(video.src,JSON.parse(saved).url);
    assert.equal(messages.length,0);
    // The service worker may claim a playing tab long after trackHome.
    // Reload must still transfer the original without another mount.
    if (scenario === 'late controller') first.serviceWorker.controller = controller;
    first.fire('beforeunload');
    const types = () => messages.map(item => item.type);
    assert.deepEqual(types(),desktopSafari ? ['gallery-park'] : []);
    if (desktopSafari) {
      assert.equal(messages[0].ownerPath,fast ? undefined : ownerPath);
      assert.ok(![...values.values()].some(value=>value.includes(ownerPath)));
      assert.equal(requests.some(data=>data.checkNavigation),false);
      assert.equal(messages[0].identity,file.identity);
      assert.deepEqual(messages[0].rail,rail);
      assert.equal(await messages[0].blob.text(),'private fixture');
    }
    const cancelled = scenario === 'changed login' || scenario === 'leaveHome';
    if (scenario === 'changed login') {
      viewer = JSON.stringify({project:'demo',uid:'other',login:8});
      first.fire('hauau-avatar-viewer');
    }
    if (scenario === 'leaveHome') first.api.leaveHome(scope);
    first.fire('pagehide');
    assert.deepEqual(created,['video']);
    if (cancelled) {
      assert.deepEqual(types(),['gallery-park','gallery-forget']);
      assert.equal(messages[1].ticket,messages[0].ticket);
    } else assert.deepEqual(types(),desktopSafari ? ['gallery-park'] : []);

    const second = openDocument(scenario === 'navigate' ? 'navigate' : 'reload');
    const result = Promise.withResolvers();
    const resumed = second.api.resume(scope,name,key,generation,message => {
      if (message.url || message.stop) result.resolve(message);
    },false,true,true);
    assert.equal(resumed,scenario !== 'changed login');
    const expected = fast || scenario === 'reload' || scenario === 'late controller';
    assert.equal(types().filter(type => type === 'gallery-take').length,Number(expected));
    assert.equal(requests.some(data => data.resume?.transfer),expected);
    if (!resumed) return;
    const reply = await result.promise;
    if (!expected) return assert.equal(reply.stop,true);
    assert.deepEqual(requests.filter(data=>data.path),fast ? [] : [{path:ownerPath}]);
    assert.deepEqual({...reply.rail},rail);
    assert.equal(await resolveObjectURL(reply.url).text(),'private fixture');
  });
}
