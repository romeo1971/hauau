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

function coldHome(t, autoGrant = false, photo = false) {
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
  send({resume:{key,generation,ownerHint:true,home:true,reportHomeMiss:true,transfer:true,photo}},[port1]);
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

test('Safari Home photo requires the selected image in a fresh grant', {timeout:2000}, async t => {
  const picture = {...file,photo:true,blob:new Blob(['original'],{type:'image/jpeg'})};
  for (const media of [null,[{key,type:'video'}],[{key:'other',type:'image'}],[{key,type:'image'}]]) {
    const home = coldHome(t,false,true);
    home.transfer(picture);
    const decide = await home.decision();
    assert.equal(await home.cached(),null);
    assert.deepEqual(home.replies,[]);
    decide(media && {...profile,media});
    const reply = await home.result;
    if (media?.[0].key !== key || media[0].type !== 'image') {
      assert.equal(reply.stop,true);
      assert.equal(await home.cached(),null);
      continue;
    }
    assert.equal(await resolveObjectURL(reply.url).text(),'original');
    decide(null);
    assert.equal(await home.cached(),null);
    assert.equal(resolveObjectURL(reply.url),undefined);
  }
});

for (const [reason,payload] of [
  ['photo instead of video',{...file,photo:true,blob:new Blob(['photo'],{type:'image/jpeg'})}],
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

test('Mac Safari Home decodes the standby photo before layout without presenting it', async () => {
  for (const action of ['select','leave','other browser']) {
    let resize, decodes = 0, frames = 0;
    const image = Object.assign(new EventTarget(), {
      style:{}, async decode(){ decodes++; }, remove(){ this.parentNode = null; }
    });
    const document = {
      getElementById:()=>({textContent:'{"options":{"projectId":"demo"}}'}), createElement:()=>image,
    };
    const window = {addEventListener(){},privateHomeAvatar:()=>'private',
      hauauAvatarViewer:()=>JSON.stringify({project:'demo',uid:'owner',login:7}),
      hauauPrivateGalleryConnection:{owns:value=>value===scope}};
    vm.runInNewContext(start,{window,document,URL,location:new URL('https://demo.test/'),
      avatarPlayback:{desktopSafari:action!=='other browser'},navigator:{onLine:true},SharedWorker:class {},AbortController,
      sessionStorage:{getItem:()=>null,setItem(){},removeItem(){}},requestAnimationFrame:fn=>fn(),
      ResizeObserver:class {constructor(fn){resize=fn;} observe(){} disconnect(){}}});
    const slot = {isConnected:true,clientWidth:0,clientHeight:0,append(el){el.parentNode=this;}};
    const release = window.hauauPrivateGalleryStart.mount(slot,scope,'photo',generation,'blob:verified',false,{},
      ()=>{},()=>assert.fail('photo error'),()=>frames++,null,false,false,1);
    resize();
    await nextTurn();
    assert.equal(decodes,action==='other browser'?0:1);
    assert.equal(frames,0);
    assert.equal(image.parentNode,undefined);
    if (action==='leave') release();
    else release(true);
    slot.clientWidth=320;
    slot.clientHeight=640;
    resize();
    await nextTurn();
    assert.equal(decodes,1);
    assert.equal(frames,action==='leave'?0:1);
    if (action!=='leave') release();
  }
});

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
for (const scenario of ['photo reload','photo prefix','photo immediate','photo wrong URL','photo standby','reload','upgrade v16','late controller','navigate','changed login','leaveHome','other browser','scroll back',
  'fast reload','cold then fast','cold then owner','cold then reread','cold before frame','cold preload','generation mismatch',
  'neighbor','neighbor immediate','neighbor startup','neighbor startup detour','neighbor logout pending','neighbor clear pending',
  'neighbor login','neighbor clear','neighbor version','neighbor prefix']) {
  test('private Home media across documents: ' + scenario, {timeout:2000}, async t => {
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
        const parked = messages.findLast(item => item.type === 'gallery-park' && !!item.neighbors===!!message.neighbors);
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
            publish(scenario.startsWith('photo') ? {...profile,media:[{key:id,type:'image'}]} : profile,'current-source');
          },
        })};
        vm.runInNewContext(source,{self,URL,Blob,MessageChannel,setTimeout,clearTimeout});
        const endpoint = {postMessage:data => this.port.onmessage?.({data})};
        self.onconnect({ports:[endpoint]});
        this.port = {
          close(){},
          postMessage(data,ports=[]) {
            requests.push(data);
            if ((scenario.startsWith('cold then ') || ['photo immediate','photo wrong URL','photo standby'].includes(scenario)) && data.trackHome) {
              // Keep the worker's additional live check pending until reload.
              t.after(()=>ports[0]?.close());
              return;
            }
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
      const context = vm.createContext({window,document,URL,URLSearchParams,crypto,SharedWorker,MessageChannel,Blob,
        setTimeout,clearTimeout,sessionStorage,avatarPlayback:{desktopSafari},
        navigator:{onLine:true,serviceWorker},performance:{getEntriesByType:() => [{type}],now:()=>200,mark(){}}});
      vm.runInContext(source,context);
      if (mount) {
        Object.assign(context,{location:new URL(baseURI),innerHeight:640,localStorage:{getItem:()=>null,setItem(){}},
          AbortController,requestAnimationFrame:fn=>frames.push(fn),ResizeObserver:class {
            constructor(layout) { this.layout = layout; }
            observe() { this.layout(); }
            disconnect() {}
          }});
        if (type==='reload' && ['photo reload','photo immediate'].includes(scenario)) {
          window.hauauGalleryVideoSource=()=>assert.fail('a photo must not enter the video reader');
          const panel={querySelector:()=>({replaceWith:el=>{document.image=el;}})};
          const host={isConnected:true,dataset:{privateHomeStart:'private'},remove(){},
            querySelector:s=>s==='[data-guest-preview]'?panel:{}};
          const config=document.getElementById;
          document.getElementById=id=>id==='home-start'?host:config(id);
          document.body={};
          document.querySelector=()=>null;
          document.createElement=tag=>{
            assert.equal(tag,'img');
            return {style:{},addEventListener(){},closest:()=>null,remove(){},
              async decode(){this.decoded=true;}};
          };
          window.hauauFeedControls=()=>({drawRail(...args){document.marks=args[4];}});
          window.hauauReloadCard={
            draw(host,panel,row,controls,video,active,drawRail){assert.equal(video,false);drawRail(panel,row);},
            present(panel,video,wait,valid,done){
              assert.equal(valid(),true);
              assert.equal(document.image.decoded,true);
              done();
            }
          };
        }
        vm.runInContext(start,context);
      }
      const fire = (type,event={type}) => events[type]?.forEach(fn => fn(event));
      return {window,document,api:window.hauauPrivateGalleryConnection,fire,frames,serviceWorker};
    }
    const first = openDocument('navigate',true);
    if (scenario.startsWith('photo')) {
      const {window,api} = first;
      const saved = await window.hauauPrivateGalleryFile(scope,key,generation,'image/jpeg',
        new Uint8Array([5,4,3]),false,scenario==='photo prefix',scenario==='photo standby');
      assert.ok(JSON.parse(saved).url);
      assert.equal(JSON.parse(saved).blob,undefined);
      api.presentRail('private',viewer,JSON.stringify({...rail,privateVisitor:true,signedIn:true,heartConfirmed:true}));
      window.hauauPrivateGalleryStart.rememberOwner(scope);
      window.hauauPrivateGalleryStart.selectHomePreview({scope,key,generation,video:false,labels:{}});
      api.trackHome(scope,key,generation,true,scenario==='photo wrong URL'?'blob:other':JSON.parse(saved).url);
      await nextTurn();
      await nextTurn();
      first.document.querySelector = () => null;
      assert.equal(api.hasParkedHomeFile,false);
      first.fire('beforeunload');
      const offered = ['photo reload','photo immediate'].includes(scenario);
      assert.equal(api.hasParkedHomeFile,offered);
      first.fire('pagehide');
      assert.equal(api.hasParkedHomeFile,false);
      if (!offered) return assert.equal(messages.length,0);
      assert.deepEqual(messages.map(x=>x.type),['gallery-park']);
      assert.equal(messages[0].photo,true);
      assert.equal(messages[0].blob.type,'image/jpeg');
      assert.ok(![...values.values()].some(value=>value.includes('blob:')));
      for (const repeat of [true,false]) {
        const next = openDocument('reload',true);
        assert.equal(next.api.transferring,true);
        await next.window.hauauPrivateGalleryStart.homeFrame;
        assert.equal(messages.at(-1).type,'gallery-take');
        assert.equal(messages.at(-1).photo,true);
        const {image,marks} = next.document;
        assert.deepEqual([marks.liked,marks.hearts,marks.count],[true,1,2]);
        const original = resolveObjectURL(image.src);
        assert.equal(original.type,'image/jpeg');
        assert.deepEqual([...new Uint8Array(await original.arrayBuffer())],[5,4,3]);
        if (repeat) {
          next.fire('beforeunload');
          next.fire('pagehide');
          assert.equal(messages.at(-1).type,'gallery-park');
        } else {
          const again = await next.window.hauauPrivateGalleryFile(scope,key,generation,'',null,true);
          assert.equal(JSON.parse(again).url,image.src);
        }
      }
      return;
    }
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
    let exitFrame, departing = false;
    const slot = {isConnected:true,clientWidth:320,clientHeight:640,append(el) { el.parentNode=this; }};
    const video = {style:{},readyState:4,isConnected:true,videoWidth:320,videoHeight:640,currentTime:1,paused:false,
      getBoundingClientRect:()=>({width:320,height:640,top:0,bottom:640}),
      addEventListener(){},async play(){this.paused=false;},pause(){this.paused=true;},requestVideoFrameCallback(fn) { this.frame=fn; },
      after(frame) { assert.ok(departing); exitFrame = frame; }};
    first.document.querySelector = () => null;
    first.document.createElement = tag => {
      created.push(tag);
      if (tag==='canvas' && departing) return {
        style:{}, remove(){exitFrame=null;},
        getContext(){return {drawImage:el=>{this.source=el;}};}
      };
      assert.equal(tag,'video');
      return video;
    };
    const bytes = new Uint8Array(await file.blob.arrayBuffer());
    const cold = scenario.startsWith('cold ') || scenario === 'generation mismatch';
    const blocked = cold && !scenario.startsWith('cold then ');
    if (cold) {
      const marker='hauau.privateGallery.connection.v1';
      values.set(marker,JSON.stringify({name:'resume',protocol:17,scope}));
      if (scenario === 'generation mismatch') {
        await first.window.hauauPrivateGalleryFile(scope,key,'older',file.blob.type,bytes);
      }
      let stopped = false;
      assert.equal(first.api.resume(scope,'resume',key,generation,message=>{
        stopped=message.stop;
        first.api.end();
      },false,true,true),true);
      assert.equal(stopped,true);
    }
    const saved = await first.window.hauauPrivateGalleryFile(scope,key,generation,file.blob.type,bytes,
      false,false,scenario === 'cold preload');
    assert.ok(JSON.parse(saved).url);
    const {name} = JSON.parse(sessionStorage.getItem('hauau.privateGallery.connection.v1'));
    first.api.presentRail('private',viewer,JSON.stringify({...rail,privateVisitor:true,signedIn:true,heartConfirmed:true}));
    const gallery = first.window.hauauPrivateGalleryStart;
    if (scenario !== 'cold then owner') gallery.rememberOwner(scope);
    first.api.trackHome(scope,key,generation,scenario !== 'cold then owner');
    assert.equal(!!requests.at(-1).trackHome.offer,desktopSafari);
    const activate=gallery.mount(slot,scope,key,generation,JSON.parse(saved).url,true,{},()=>{},()=>assert.fail('video error'),()=>{},
      null,true,true,scenario === 'scroll back' ? 7 : null);
    if (desktopSafari) {
      assert.equal(first.frames.length,1);
      video.pause();
      if (scenario==='leaveHome') activate(false);
      first.frames.shift()();
      assert.equal(video.paused,scenario==='leaveHome','only the active slot may resume after a late WebKit pause');
    } else assert.equal(first.frames.length,0);
    // Exercise both orders: grant before the first frame and frame before grant.
    if (scenario === 'reload') { await nextTurn(); await nextTurn(); }
    if (scenario !== 'cold before frame') video.frame();
    if (scenario === 'scroll back') {
      activate(false);
      assert.equal(video.paused,true);
      const other = JSON.stringify(['demo','owner',7,'other','version']);
      first.window.privateHomeAvatar = () => 'other';
      await first.window.hauauPrivateGalleryFile(other,'photo','p','image/jpeg',new Uint8Array([9]));
      assert.ok(first.api.owns(other));
      first.window.privateHomeAvatar = () => 'private';
      activate(true);
      assert.equal(gallery.soundVideo('private'),video);
      assert.equal(video.parentNode,slot);
      assert.equal(video.paused,false);
      assert.equal(video.currentTime,1);
      assert.deepEqual(created,['video']);
      assert.equal(name,JSON.parse(sessionStorage.getItem('hauau.privateGallery.connection.v1')).name);
      first.fire('pagehide');
      return;
    }
    if (scenario === 'cold then owner') gallery.rememberOwner(scope);
    if (scenario === 'cold then reread') {
      const read=await first.window.hauauPrivateGalleryFile(scope,key,generation,'',null,true);
      assert.equal(JSON.parse(read).url,JSON.parse(saved).url);
    }
    const fast = scenario === 'fast reload' || cold;
    if (!fast) { await nextTurn(); await nextTurn(); }
    assert.deepEqual(created,['video']);
    assert.equal(video.parentNode,slot);
    assert.equal(video.src,JSON.parse(saved).url);
    assert.equal(messages.length,0);
    // The service worker may claim a playing tab long after trackHome.
    // Reload must still transfer the original without another mount.
    if (scenario === 'late controller') first.serviceWorker.controller = controller;
    departing = true;
    if (scenario === 'reload') {
      const event = {type:'beforeunload',defaultPrevented:false};
      first.fire('beforeunload',event);
      assert.equal(exitFrame.source,video);
      event.defaultPrevented = true;
      await nextTurn();
      assert.equal(first.api.hasParkedHomeFile,false);
      assert.equal(exitFrame,null);
      assert.equal(video.paused,false);
      assert.equal(video.parentNode,slot);
      assert.deepEqual(messages.splice(0).map(m=>m.type),['gallery-park','gallery-forget']);
      assert.equal(created.pop(),'canvas');
    }
    first.fire('beforeunload');
    const held = desktopSafari && !blocked && scenario!=='leaveHome';
    assert.deepEqual(created,held ? ['video','canvas'] : ['video']);
    if (held) {
      assert.equal(exitFrame.source,video);
      assert.deepEqual([exitFrame.width,exitFrame.height],[320,640]);
    }
    assert.equal(first.api.hasParkedHomeFile,desktopSafari && !blocked);
    const types = () => messages.map(item => item.type);
    if (blocked) {
      assert.deepEqual(types(),[]);
      first.fire('pagehide');
      assert.deepEqual(types(),[]);
      return;
    }
    assert.deepEqual(types(),desktopSafari ? ['gallery-park'] : []);
    if (desktopSafari) {
      assert.equal(messages[0].ownerPath,fast ? undefined : ownerPath);
      assert.ok(![...values.values()].some(value=>value.includes(ownerPath)));
      assert.equal(requests.some(data=>data.checkNavigation),false);
      assert.equal(messages[0].identity,file.identity);
      assert.deepEqual(messages[0].rail,cold ? null : rail);
      assert.equal(await messages[0].blob.text(),'private fixture');
    }
    const cancelled = scenario === 'changed login' || scenario === 'leaveHome';
    if (scenario === 'changed login') {
      viewer = JSON.stringify({project:'demo',uid:'other',login:8});
      first.fire('hauau-avatar-viewer');
    }
    if (scenario === 'leaveHome') first.api.leaveHome(scope);
    if (cancelled) assert.equal(first.api.hasParkedHomeFile,false);
    first.fire('pagehide');
    assert.equal(!!exitFrame,held && !cancelled);
    assert.deepEqual(created,held ? ['video','canvas'] : ['video']);
    if (cancelled) {
      assert.deepEqual(types(),['gallery-park','gallery-forget']);
      assert.equal(messages[1].ticket,messages[0].ticket);
    } else assert.deepEqual(types(),desktopSafari ? ['gallery-park'] : []);

    if (scenario === 'upgrade v16') {
      const marker = 'hauau.privateGallery.connection.v1';
      values.set(marker,JSON.stringify({...JSON.parse(values.get(marker)),protocol:16}));
    }
    const second = openDocument(scenario === 'navigate' ? 'navigate' : 'reload');
    const result = Promise.withResolvers();
    const resumed = second.api.resume(scope,name,key,generation,message => {
      if (message.url || message.stop) result.resolve(message);
    },false,true,true);
    assert.equal(resumed,scenario !== 'changed login');
    const expected = fast || scenario === 'reload' || scenario === 'late controller' || scenario === 'upgrade v16';
    assert.equal(types().filter(type => type === 'gallery-take').length,Number(expected));
    assert.equal(requests.some(data => data.resume?.transfer),expected);
    if (!resumed) return;
    const reply = await result.promise;
    if (!expected) return assert.equal(reply.stop,true);
    assert.deepEqual(requests.filter(data=>data.path),fast ? [] : [{path:ownerPath}]);
    assert.deepEqual({...reply.rail},cold ? {} : rail);
    assert.equal(await resolveObjectURL(reply.url).text(),'private fixture');
  });
}

test('Mac Safari resumes a verified private Home file before metadata and skips only transient black frames',()=>{
  for (const mode of ['transient','long transient','black scene','changed generation','other browser','left','lost callback','hidden','revoked']) {
    let frames=0, samples=0, seeks=0, granted=true;
    const player=Object.assign(new EventTarget(),{
      style:{},readyState:0,currentTime:0,duration:20,paused:true,seeking:false,videoWidth:320,videoHeight:640,
      async play(){this.paused=false;},pause(){this.paused=true;},
      requestVideoFrameCallback(fn){this.frame=fn;},
      remove(){this.parentNode=null;},removeAttribute(){},load(){}
    });
    const ctx={drawImage(){},getImageData(){samples++;return {data:[mode==='black scene'||(mode==='long transient' && samples<9)||samples<3?0:80,0,0,255]};}};
    const document=Object.assign(new EventTarget(),{
      getElementById:()=>({textContent:'{"options":{"projectId":"demo"}}'}),
      createElement:tag=>tag==='canvas'?{getContext:()=>ctx}:player,
    });
    const window={addEventListener(){},privateHomeAvatar:()=>'private',
      hauauAvatarViewer:()=>JSON.stringify({project:'demo',uid:'owner',login:7}),
      hauauPrivateGalleryConnection:{owns:value=>granted && value===scope}};
    const storage={getItem:k=>k.startsWith('private.video.')?JSON.stringify([mode==='changed generation'?'old':generation,4100,true]):null,setItem(){},removeItem(){}};
    vm.runInNewContext(start,{window,document,URL,location:new URL('https://demo.test/#/home'),
      performance:{getEntriesByType:()=>[{type:'reload'}]},
      avatarPlayback:{desktopSafari:mode!=='other browser',startGuestClip(el,url,seconds){seeks++;el.src=url;el.currentTime=seconds;}},
      navigator:{onLine:true},SharedWorker:class {},AbortController,
      sessionStorage:storage,requestAnimationFrame:fn=>fn(),
      ResizeObserver:class {constructor(fn){this.observe=fn;} disconnect(){}}});
    const slot={isConnected:true,clientWidth:320,clientHeight:640,append(el){el.parentNode=this;}};
    const release=window.hauauPrivateGalleryStart.mount(slot,scope,key,generation,'blob:verified',true,{},
      ()=>{},()=>assert.fail('video error'),()=>frames++,null,true);
    const resume=mode!=='other browser' && mode!=='changed generation';
    assert.equal(seeks,Number(resume),mode);
    assert.equal(player.currentTime,resume?4.1:0);
    player.readyState=4;
    player.dispatchEvent(new Event('loadedmetadata'));
    if(['lost callback','hidden','revoked'].includes(mode)) {
      document.hidden=mode==='hidden';
      granted=mode!=='revoked';
      samples=2;
      for(const time of [4.1,4.1,4.25]){
        player.currentTime=time;
        player.dispatchEvent(new Event('timeupdate'));
        if(time===4.1)assert.equal(frames,0);
      }
      assert.equal(frames, mode==='lost callback'?1:0,mode);
      if(mode==='lost callback'){player.frame();assert.equal(frames,1);}
      release();
      continue;
    }
    if(mode==='long transient') {
      for(let i=0;i<8;i++){
        player.currentTime=4.1+i/30;
        player.frame();
        assert.equal(frames,0);
      }
      player.frame();
      assert.equal(frames,1);
      release();
      continue;
    }
    player.frame();
    if(mode==='other browser')assert.equal(frames,1);
    else {
      assert.equal(frames,0);
      if(mode==='left')release();
      player.frame();
      player.frame();
      if(mode==='black scene'){assert.equal(frames,0);player.currentTime+=.6;player.frame();}
      assert.equal(frames,mode==='left'?0:1);
    }
    if(mode!=='left')release();
  }
});

test('a retained Safari Home original with a transfer waits for the pending live check', () => {
  for (const photo of [false,true]) {
    const replies=[];
    let grant;
    const self={hauauGalleryAuthorization:()=>({end(){},resume(k,g,send){grant=send;}})};
    vm.runInNewContext(source,{self,URL,Blob,setTimeout,clearTimeout});
    const connect = () => {
      const port={postMessage:msg=>replies.push(msg)};
      self.onconnect({ports:[port]});
      const send=(data,ports=[])=>port.onmessage({data,ports});
      send({prepare:{scope}});
      return send;
    };
    const old=connect();
    old({key,generation,mime:photo?'image/jpeg':'video/mp4',bytes:new Uint8Array([5])},[{postMessage(){}}]);
    old({trackHome:{key,generation}});
    old({end:true,pagehide:true});
    const next=connect();
    next({resume:{home:true,transfer:true,photo,key,generation,reportHomeMiss:true}},[{close(){}}]);
    assert.deepEqual(replies,[],'the file is present, do not release an empty Home card');
    grant({...profile,media:[{key,type:photo?'image':'video'}]},'current-source');
    assert.ok(resolveObjectURL(replies[0].url));
    next({clear:true});
    assert.equal(resolveObjectURL(replies[0].url),undefined);
  }
});

test('Safari private Home reports a cold file miss before importing the worker SDK', () => {
  for (const transfer of [false,true]) {
    const replies=[];
    let imports=0;
    const self={location:{search:'?v=17'}};
    vm.runInNewContext(source,{self,URL,Blob,setTimeout,clearTimeout,importScripts(script){
      assert.equal(script,'private-gallery-authorization.js?v=10');
      imports++;
      self.hauauGalleryAuthorization=()=>({end(){},warm(){}});
    }});
    const port={postMessage:m=>replies.push(m)};
    self.onconnect({ports:[port]});
    const send=(data,ports=[])=>port.onmessage({data,ports});
    send({prepare:{scope},deferHomeGuard:true});
    const channel={close(){}};
    send({resume:{home:true,transfer,key,generation}},transfer?[channel]:[]);
    if(transfer)channel.onmessage({data:null});
    assert.equal(replies[0]?.stop,true);
    assert.equal(!!replies[0].emptyHome,!transfer);
    assert.equal(imports,0);
    send({warmOwner:true});
    assert.equal(imports,1);
    send({end:true});
  }
});

test('Mac Safari exposes a single disk hint only on a matching private reload after a worker miss',()=>{
  for (const mode of ['reload','guest','account','changed','navigate','photo','transfer','blink']) {
    const viewer=JSON.stringify({project:'demo',uid:'owner',login:7});
    let current=viewer;
    const window={addEventListener(){},privateHomeAvatar:()=>mode==='guest'?null:'private',
      hauauAvatarViewer:()=>current,
      hauauPrivateGalleryConnection:{resume:()=>mode==='transfer',transferring:mode==='transfer'}};
    const saved={scope,key,generation,video:mode!=='photo',labels:{},hash:'#/home',layout:{},at:Date.now()};
    const sessionStorage={removeItem(){},getItem:k=>k==='hauau.privateGallery.reload.v1'?JSON.stringify(saved):null};
    vm.runInNewContext(start,{window,document:{getElementById:()=>({textContent:'{"options":{"projectId":"demo"}}'})},
      URL,location:new URL('https://demo.test/#/home'),SharedWorker:class {},navigator:{onLine:true},sessionStorage,
      performance:{getEntriesByType:()=>[{type:mode==='navigate'?'navigate':'reload'}]},
      avatarPlayback:{desktopSafari:mode!=='blink'}});
    if (mode==='changed') current=null;
    const hint=window.hauauTakeHomeDiskHint?.(mode==='account'?'other':viewer,'private');
    assert.equal(hint||'',mode==='reload'?JSON.stringify([scope,key,generation]):'',mode);
    assert.equal(window.hauauTakeHomeDiskHint,undefined);
  }
});

test('only a verified Safari Home disk miss can start the callable before Flutter and hand it off once',async()=>{
  const viewer=JSON.stringify({project:'demo',uid:'owner',login:7});
  const options={projectId:'demo',appId:'test-app'};
  for (const mode of ['ready','late reply','late SDK','not signed in','other app','guest','transfer',
      'worker pending','other browser','new generation','revoked','left','network failure','wrong file']) {
    let current=mode==='not signed in'?undefined:viewer;
    const calls=[],response=Promise.withResolvers(),sdk=Promise.withResolvers();
    const location=new URL('https://demo.test/#/home');
    const window={addEventListener(){},privateHomeAvatar:()=>mode==='guest'?null:'private',
      hauauAvatarViewer:()=>current,
      hauauVideoGeneration:async()=>mode==='new generation'?'other':generation,
      hauauPrivateGalleryConnection:{resume:()=>['transfer','worker pending'].includes(mode),transferring:mode==='transfer'}};
    const saved={scope,key,generation,video:true,labels:{},hash:'#/home',layout:{},at:Date.now()};
    const sessionStorage={removeItem(){},getItem:k=>k==='hauau.privateGallery.reload.v1'?JSON.stringify(saved):null};
    vm.runInNewContext(start,{window,location,URL,SharedWorker:class {},navigator:{onLine:true},sessionStorage,
      localStorage:{getItem:()=>JSON.stringify({...JSON.parse(viewer),member:true})},
      document:{getElementById:()=>({textContent:JSON.stringify({options})})},setTimeout,clearTimeout,
      performance:{getEntriesByType:()=>[{type:'reload'}]},avatarPlayback:{desktopSafari:mode!=='other browser'}});
    const app={name:'[DEFAULT]',options:mode==='other app'?{...options,appId:'other'}:options};
    const functions={getFunctions:(a,region)=>({a,region}),httpsCallable:(f,name)=>data=>{
      calls.push({f,name,data:{...data}});
      return response.promise;
    }};
    const run=()=>window.hauauPrepareHomeMedia?.(app,()=>sdk.promise);
    run();run();
    if(mode!=='late SDK')sdk.resolve(functions);
    await nextTurn();
    const early=['ready','late reply','revoked','left','network failure','wrong file'].includes(mode);
    assert.equal(calls.length,Number(early),mode);
    const hint=window.hauauTakeHomeDiskHint?.(viewer,'private');
    if(mode==='late SDK')assert.ok(!window.hauauTakeHomeMedia?.(scope,key,generation));
    sdk.resolve(functions);
    await nextTurn();
    const started=early || mode==='worker pending';
    assert.equal(calls.length,Number(started),'only a real foreground reader may overtake a pending worker');
    if(!started)continue;
    assert.ok(hint);
    assert.deepEqual(calls,[{f:{a:app,region:'us-central1'},name:'avatarAccess',
      data:{avatarId:'private',action:'media',key,offset:0,videoCache:true,knownGeneration:generation}}]);
    const take=(id=key)=>window.hauauTakeHomeMedia?.(scope,id,generation);
    if(mode==='wrong file')assert.equal(take('different'),null);
    const data={unchanged:true,generation,mime:'video/mp4',length:10};
    if(mode==='ready')response.resolve({data});
    const reply=take();
    assert.equal(take(),undefined);
    if(mode==='revoked')current=null;
    if(mode==='left')location.hash='#/explore';
    if(mode==='network failure')response.reject(new Error('offline'));
    else response.resolve({data});
    assert.equal(await reply,['revoked','left','network failure'].includes(mode)?null:data,mode);
  }
});

test('reading the Safari disk hint does not cancel a generation lookup in progress',async()=>{
  const viewer=JSON.stringify({project:'demo',uid:'owner',login:7});
  const options={projectId:'demo',appId:'test-app'};
  for(const mode of ['version pending','Dart first','worker miss','transfer miss','left','wrong version']){
    const miss = mode==='worker miss'||mode==='transfer miss';
    const disk=Promise.withResolvers(),calls=[];
    let receive;
    const location=new URL('https://demo.test/#/home');
    const saved={scope,key,generation,video:true,labels:{},hash:'#/home',layout:{},at:Date.now()};
    const window={addEventListener(){},privateHomeAvatar:()=>'private',hauauAvatarViewer:()=>viewer,
      hauauVideoGeneration:()=>disk.promise,hauauPrivateGalleryConnection:{
        transferring:mode==='transfer miss',
        resume(...args){receive=args[4];return miss;},end(){}}};
    vm.runInNewContext(start,{window,location,URL,SharedWorker:class {},navigator:{onLine:true},
      sessionStorage:{removeItem(){},getItem:k=>k==='hauau.privateGallery.reload.v1'?JSON.stringify(saved):null},
      document:{getElementById:k=>k==='hauau-firebase-release'?{textContent:JSON.stringify({options})}:null},
      setTimeout,clearTimeout,performance:{getEntriesByType:()=>[{type:'reload'}]},avatarPlayback:{desktopSafari:true}});
    const prepare=window.hauauPrepareHomeMedia({name:'[DEFAULT]',options},async()=>({
      getFunctions:()=>({}),httpsCallable:()=>async data=>{
        calls.push(data.action);
        return {data:{unchanged:true,generation}};
      }}));
    const hint=()=>window.hauauTakeHomeDiskHint(viewer,'private');
    const take=()=>window.hauauTakeHomeMedia?.(scope,key,generation);
    if(!miss)assert.ok(hint());
    if(mode==='Dart first')assert.ok(!take());
    if(mode==='left')location.hash='#/explore';
    disk.resolve(mode==='wrong version'?'other':generation);
    await prepare;
    if(miss){
      assert.equal(calls.length,0);
      receive({stop:true,emptyHome:true});
      await nextTurn();
      assert.deepEqual(calls,['media']);
      assert.ok(hint());
    }
    const expected=miss || mode==='version pending';
    assert.equal(calls.length,Number(expected),mode);
    if(expected)assert.equal((await take()).generation,generation);
    assert.ok(!take());
  }
});

test('Safari reload after swiping to a decoded neighbour checks its disk identity without using the previous worker',()=>{
  const viewer=JSON.stringify({project:'demo',uid:'owner',login:7});
  for(const mode of ['selected','discarded','other login','other route','photo','guest','other browser']){
    const values=new Map([['hauau.privateGallery.connection.v1',JSON.stringify({
      scope:JSON.stringify(['demo','owner',7,'previous','version']),name:'other-worker'
    })]]);
    const sessionStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
    const events={};
    const context=type=>{
      const location=new URL('https://demo.test/#/home');
      if(type==='reload' && mode==='other route')location.hash='#/explore';
      const window={addEventListener:(k,fn)=>events[k]=fn,privateHomeAvatar:()=>mode==='guest'?null:'private',
        hauauAvatarViewer:()=>type==='reload' && mode==='other login'?null:viewer,
        hauauPrivateGalleryConnection:{resume(){assert.fail('wrong worker');}}};
      vm.runInNewContext(start,{window,location,URL,SharedWorker:class {},navigator:{onLine:true},sessionStorage,
        document:{getElementById:()=>({textContent:'{"options":{"projectId":"demo"}}'}),querySelector:()=>null},
        performance:{getEntriesByType:()=>[{type}]},avatarPlayback:{desktopSafari:mode!=='other browser'}});
      return window;
    };
    const first=context('navigate');
    const player={readyState:4,currentTime:1.75,paused:false};
    first.hauauPrivateGalleryStart.selectHomePreview({scope,key,generation,video:mode!=='photo',labels:{}},player);
    if(mode!=='discarded')events.pagehide({persisted:false});
    if(mode==='selected'||mode==='discarded'){
      const stored=JSON.parse(values.get('hauau.privateGallery.reload.v1'));
      assert.equal(stored.name,undefined);
      assert.equal(stored.diskOnly,true);
      assert.deepEqual(JSON.parse(values.get('private.video.'+scope+'.'+key)),[generation,1750,true]);
    }
    const next=context('reload');
    assert.equal(next.hauauTakeHomeDiskHint?.(viewer,'private')||'',['selected','discarded'].includes(mode)?JSON.stringify([scope,key,generation]):'',mode);
  }
});

test('a late promotion can supply the exact Home worker after a discarded page',()=>{
  const viewer=JSON.stringify({project:'demo',uid:'owner',login:7});
  for(const mode of ['same','different generation','different file','photo','different route']){
    const disk={scope,key,generation,video:true,hash:'#/home',diskOnly:true,at:Date.now()};
    const homeFile={scope,key,generation,video:true,hash:'#/home',labels:{}};
    if(mode==='different generation')homeFile.generation='g2';
    if(mode==='different file')homeFile.key='other';
    if(mode==='different route')homeFile.hash='#/favorites';
    if(mode==='photo')homeFile.video=false;
    const values=new Map([['hauau.privateGallery.reload.v1',JSON.stringify(disk)],
      ['hauau.privateGallery.connection.v1',JSON.stringify({...homeFile,homeFile,name:'current'})]]);
    let resumes=0;
    const window={addEventListener(){},privateHomeAvatar:()=>'private',hauauAvatarViewer:()=>viewer,
      hauauPrivateGalleryConnection:{resume(s,n,k,g){
        resumes++;
        assert.deepEqual([s,n,k,g],[scope,'current',key,generation]);
        return false;
      }}};
    vm.runInNewContext(start,{window,URL,location:new URL('https://demo.test/#/home'),SharedWorker:class {},
      navigator:{onLine:true},sessionStorage:{getItem:k=>values.get(k),removeItem:k=>values.delete(k)},
      document:{getElementById:()=>({textContent:'{"options":{"projectId":"demo"}}'})},
      performance:{getEntriesByType:()=>[{type:'reload'}]},avatarPlayback:{desktopSafari:true}});
    assert.equal(resumes,Number(mode==='same'),mode);
    assert.equal(window.hauauTakeHomeDiskHint(viewer,'private'),JSON.stringify([scope,key,generation]));
  }
});

const homeModules=fs.readFileSync(require.resolve('../web/index.html'),'utf8')
  .split('<script id="private-home-modules">')[1].split('</script>')[0].replaceAll('import(','load(');
test('only a bound Safari disk reload starts restoring the session before the deferred scripts',async()=>{
  for (const [host,project,mode] of [
    ['localhost','hauau-dev','early'],['127.0.0.1','hauau-dev','early'],
    ['hauau-dev.web.app','hauau-dev','early'],['www.hauau.de','hauau-prod','early'],
    ['hauau-dev.web.app','hauau-prod','mismatch'],['hauau.de','hauau-dev','mismatch'],
    ['example.test','hauau-prod','unknown'],['hauau.de','hauau-prod','password'],
    ['localhost','hauau-dev','transfer'],['localhost','hauau-dev','guest'],
    ['localhost','hauau-dev','app changed'],['localhost','hauau-dev','left']
  ]) {
    let restored=0;
    const config={sdk:'1.2.3',build:'release-1',options:{projectId:project,appId:'test-app'}};
    const app={name:'[DEFAULT]',options:mode==='app changed'?{...config.options,appId:'new'}:config.options};
    const sdk={getApps:()=>[app],initializeAuth(target,options){
      assert.equal(target,app);
      assert.equal(options.persistence.length,3);
      restored++;
      return {app};
    }};
    const window={hauauPrepareHomeMedia:mode==='guest'?undefined:()=>assert.fail('premature request'),
      hauauPrivateGalleryConnection:{transferring:mode==='transfer'},privateHomeAvatar:()=>'private'};
    const context={window,location:new URL('https://'+host+'/#/home'),load:async()=>sdk,
      localStorage:{getItem:()=>mode==='password'?null:'true'},navigator:{onLine:true},
      document:{getElementById:()=>({textContent:JSON.stringify(config)})}};
    vm.runInNewContext(homeModules,context);
    if(mode==='left')window.privateHomeAvatar=()=>null;
    await nextTurn();
    assert.equal(restored,Number(mode==='early'),host+' '+mode);
  }
});

test('the existing Firebase auth observer starts the Safari check before Dart, once for the restored member',async()=>{
  const script=fs.readFileSync(require.resolve('../web/avatar-list-start.js'),'utf8');
  const observer=script.slice(script.indexOf('  function initializeAuth('),script.indexOf('  function watchFavoriteStart('));
  const account=script.slice(script.indexOf('  function accountScope('),script.indexOf('  // Capture the exact FlutterFire'));
  const viewer={project:'demo',uid:'owner',login:7};
  const config={sdk:'1.2.3',options:{projectId:viewer.project,appId:'test-app'}};
  const saved={scope,key,generation,video:true,labels:{},hash:'#/home',layout:{},at:Date.now()};
  const sessionStorage={removeItem(){},getItem:k=>k==='hauau.privateGallery.reload.v1'?JSON.stringify(saved):null};
  const localStorage={getItem:()=>JSON.stringify({...viewer,member:true}),setItem(){},removeItem(){}};
  const window=Object.assign(new EventTarget(),{privateHomeAvatar:()=>'private',hauauVideoGeneration:async()=>generation,
    hauauPrivateGalleryConnection:{resume:()=>false}});
  const app={name:'[DEFAULT]',options:config.options};
  const auth={app,currentUser:null};
  const calls=[];
  let notify;
  const ctx=vm.createContext({window,location:new URL('http://localhost/#/home'),URL,Event,SharedWorker:class {},
    navigator:{onLine:true},sessionStorage,localStorage,document:{getElementById:()=>({textContent:JSON.stringify(config)})},
    setTimeout,clearTimeout,performance:{getEntriesByType:()=>[{type:'reload'}]},avatarPlayback:{desktopSafari:true},
    authResolved:false,observedAuth:null,user:null,host:null,unsubscribe:null,reloadOwner:null,favoriteEntry:null,
    finishFavoriteSection:null,favoriteReload:null,project:null,reloadTimer:null,releaseConfig:config,
    storage:()=>null,json:JSON.parse,profileLoginKey:()=>'',renderOwner(){},route:()=>'#/home',
    load:async url=>{
      calls.push(url);
      return {getFunctions:()=>app,httpsCallable:()=>async data=>{
        calls.push(data.action);
        return {data:{unchanged:true,generation}};
      }};
    }});
  vm.runInContext(start,ctx);
  vm.runInContext(account+observer.replace('import(','load('),ctx);
  ctx.observeAuth(app,{initializeAuth:()=>auth,onAuthStateChanged:(_,listener)=>{notify=listener;}},config);
  assert.deepEqual(calls,['https://www.gstatic.com/firebasejs/1.2.3/firebase-functions.js']);
  auth.currentUser={uid:'owner',isAnonymous:false,metadata:{lastSignInTime:new Date(7).toISOString()}};
  notify(auth.currentUser);
  await nextTurn();
  assert.deepEqual(calls,['https://www.gstatic.com/firebasejs/1.2.3/firebase-functions.js','media']);
  assert.ok(window.hauauTakeHomeDiskHint(JSON.stringify(viewer),'private'));
  assert.equal((await window.hauauTakeHomeMedia(scope,key,generation)).generation,generation);
});

test('Safari disk reload starts Flutter alongside the worker, guest and transfer keep their handoff',async()=>{
  const boot=fs.readFileSync(require.resolve('../web/flutter_bootstrap.js'),'utf8');
  for(const mode of ['disk','guest','transfer']){
    const wait=Promise.withResolvers();
    let starts=0;
    vm.runInNewContext(boot.slice(boot.indexOf('const firstHomeVideo =')),{
      homeVideoStarting:wait.promise,_flutter:{loader:{load(){starts++;}}},
      hauauTakeHomeDiskHint:mode==='guest'?undefined:()=>{},
      hauauPrivateGalleryConnection:{transferring:mode==='transfer'}
    });
    assert.equal(starts,Number(mode==='disk'));
    wait.resolve();
    await nextTurn();
    assert.equal(starts,1);
  }
});

test('private Safari reload starts exactly once in the connected, sized Flutter slot',async()=>{
  for(const mode of ['ready','detached','zero size','disposed','revoked','late auth','upload',
    'poster','poster late','poster revoked','poster hidden','poster superseded']){
    const viewer=JSON.stringify({project:'demo',uid:'owner',login:7});
    let current=mode==='late auth'?undefined:viewer;
    const players=[],poster=Promise.withResolvers();
    let layout,still;
    const window=Object.assign(new EventTarget(),{privateHomeAvatar:()=>'private',
      hauauAvatarViewer:()=>current,
      hauauTakeVideoPoster:(s,k,g)=>{
        assert.notEqual(mode,'upload','the stored upload poster needs no temporary still');
        assert.deepEqual([s,k,g],[scope,key,generation]);
        if(mode.startsWith('poster'))return {read:poster.promise,save:()=>assert.fail()};
      },
      hauauPrivateGalleryConnection:{resume:()=>false,owns:s=>s===scope}});
    const saved={scope,key,generation,video:true,labels:{},hash:'#/home',layout:{},at:Date.now()};
    const sessionStorage={removeItem(){},setItem(){},getItem:k=>k==='hauau.privateGallery.reload.v1'?JSON.stringify(saved):null};
    const document=Object.assign(new EventTarget(),{hidden:false,
      getElementById:()=>({textContent:'{"options":{"projectId":"demo"}}'}),
      createElement(tag){
        if(tag==='img')return {style:{},dataset:{},remove(){still=null;}};
        assert.equal(tag,'video');
        const el=Object.assign(new EventTarget(),{style:{},readyState:0,paused:true,plays:0,
          play(){
            this.plays++;
            assert.ok(this.parentNode?.isConnected && this.parentNode.clientHeight && this.parentNode.clientWidth);
            assert.equal(this.muted,true);
            this.paused=false;
            return Promise.resolve();
          },pause(){this.paused=true;},remove(){},load(){},
          removeAttribute(name){this[name]='';},requestVideoFrameCallback(fn){this.frame=fn;}});
        players.push(el);
        return el;
      }});
    vm.runInNewContext(start,{window,document,URL,location:new URL('https://demo.test/#/home'),
      navigator:{onLine:true},localStorage:{getItem:()=>JSON.stringify({...JSON.parse(viewer),member:true})},
      SharedWorker:class {},sessionStorage,AbortController,setTimeout,clearTimeout,
      ResizeObserver:class {observe(){layout=this.fn;}constructor(fn){this.fn=fn;}disconnect(){layout=null;}},
      performance:{getEntriesByType:()=>[{type:'reload'}]},avatarPlayback:{desktopSafari:true}});
    if(mode==='late auth'){
      assert.equal(window.hauauTakeHomeDiskHint(viewer,'private'),'');
      current=viewer;
    }
    assert.ok(window.hauauTakeHomeDiskHint(viewer,'private'));
    const api=window.hauauPrivateGalleryStart;
    const slot={isConnected:!['detached','disposed','revoked'].includes(mode),clientWidth:320,
      clientHeight:mode==='zero size'?0:640,append(el){
        if(el.dataset)still=el;else this.child=el;
        el.parentNode=this;
      }};
    let presented=0;
    const upload=mode==='upload'?'data:image/jpeg;base64,/9j/2Q==':null;
    const release=api.mount(slot,scope,key,generation,'blob:verified',true,{},
      ()=>{},()=>assert.fail(),()=>presented++,null,false,true,7,null,true,upload);
    assert.equal(players.length,1);
    if(!slot.isConnected || !slot.clientHeight){
      layout();
      assert.equal(players[0].plays,0);
      assert.equal(players[0].autoplay,false);
      if(mode==='disposed'){
        release();
        assert.equal(layout,null);
        assert.equal(presented,0);
        continue;
      }
      slot.isConnected=true;
      slot.clientHeight=640;
      if(mode==='revoked') current=null;
      layout();
      if(mode==='revoked'){
        assert.equal(slot.child,undefined);
        assert.equal(players[0].plays,0);
        assert.equal(players[0].src,'');
        release();
        continue;
      }
    }
    assert.equal(slot.child,players[0]);
    assert.equal(layout,null);
    assert.equal(slot.child.plays,1);
    if(upload){
      assert.equal(slot.child.poster,upload);
      assert.notEqual(slot.child.style.opacity,'0');
      slot.child.currentTime=1.5;
      release(false,upload);
      release(true,upload);
      assert.equal(slot.child.poster,upload);
      assert.equal(slot.child.currentTime,1.5);
      assert.equal(slot.child.src,'blob:verified');
    }
    assert.equal(presented,0);
    let posterUrl;
    if(mode.startsWith('poster')){
      assert.equal(slot.child.style.opacity,'0');
      if(mode==='poster late')release();
      if(mode==='poster superseded')current=null;
      poster.resolve(new Blob(['still'],{type:'image/jpeg'}));
      await nextTurn();
      if(mode==='poster late'||mode==='poster superseded'){
        assert.ok(!still);
        release();
        continue;
      }
      posterUrl=still.src;
      assert.equal(await resolveObjectURL(posterUrl).text(),'still');
      assert.equal(presented,0);
      if(mode==='poster hidden'||mode==='poster revoked'){
        if(mode==='poster hidden')release(false);
        else {current=null;window.dispatchEvent(new Event('hauau-avatar-viewer'));}
        assert.equal(still,null);
        assert.equal(resolveObjectURL(posterUrl),undefined);
        release();
        continue;
      }
    }
    slot.child.readyState=4;
    slot.child.frame();
    if(upload)assert.equal(slot.child.poster,upload);
    if(posterUrl){
      assert.equal(slot.child.style.opacity,'');
      assert.equal(still,null);
      assert.equal(resolveObjectURL(posterUrl),undefined);
    }
    assert.equal(presented,1);
    release();
    assert.equal(slot.child.paused,true);
  }
});
