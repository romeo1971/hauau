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
    const events = {};
    const preview = {readyState:4, seeking:false, currentTime:1.25};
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
        style:{}, duration:8, currentTime:0,
        addEventListener(name, callback) { events[name] = callback; },
        remove(){ this.parentNode = null; },
        play:async()=>{}, pause(){}, decode:()=>new Promise(resolve => { finish = resolve; }),
        requestVideoFrameCallback(callback) { finish = callback; },
      }),
    };
    const window = {addEventListener(){}, hauauPrivateGalleryConnection:{owns:()=>false}};
    const storage = {getItem:()=>null, removeItem(){}, setItem(){}};
    vm.runInNewContext(script,{window,document,ResizeObserver,AbortController,SharedWorker:class {},
      requestAnimationFrame: callback => callback(), navigator:{onLine:true},sessionStorage:storage,localStorage:storage});
    let presented = 0;
    const mount = () => window.hauauPrivateGalleryStart.mount(slot,'scope','file','1','blob:verified',
      video,{},()=>{},()=>assert.fail('unexpected media error'),()=>presented++,video ? preview : null);
    const release = mount();
    attach();
    assert.equal(presented,0);
    current.naturalWidth = 320;
    current.readyState = 4;
    if (video) {
      // The selected prefix kept playing while the original file was read.
      preview.currentTime = 3.75;
      events.loadedmetadata();
      assert.equal(current.currentTime,3.75);
      current.seeking = true;
      finish();
      assert.equal(presented,0);
      current.seeking = false;
      events.seeked();
    }
    finish();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(presented,1);
    release();
    const leave = mount();
    attach();
    if (video) {
      preview.currentTime = current.duration - .003;
      events.loadedmetadata();
      assert.equal(current.currentTime,0,'a rounded last frame resumes at loop start');
    }
    leave();
    finish();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(presented,1);
  });
}

for (const video of [false,true]) {
  test('a returning Home swipe transfers the identical ' + (video ? 'decoder' : 'photo') +
      ' under the same live grant and does not reload the adopted source', async () => {
    const script = fs.readFileSync(require.resolve('../web/private-gallery-start.js'), 'utf8');
    const storage = {getItem:()=>null,removeItem(){},setItem(){}};
    let created = 0, owns = true;
    const navigator = {onLine:true};
    const window = {addEventListener(){},hauauPrivateGalleryConnection:{owns:scope => owns && scope === 'scope'}};
    const document = {getElementById:()=>({textContent:'{"options":{"projectId":"demo"}}'}),
      createElement(tag) {
        created++;
        return {tagName:tag.toUpperCase(),style:{},duration:10,currentTime:2,
          naturalWidth:320,readyState:4,paused:true,loadCalls:0,
          play(){ this.paused=false; return Promise.resolve(); },pause(){ this.paused=true; },
          remove(){ this.parentNode=null; },removeAttribute(name){ if (name==='src') this.src=''; },
          load(){ this.loadCalls++; },decode:async()=>{},addEventListener(){},
          requestVideoFrameCallback(callback){ callback(); }};
      }};
    class ResizeObserver {
      constructor(layout){this.layout=layout;}
      observe(slot){slot.layout=this.layout;}
      disconnect(){}
    }
    const slot = () => ({isConnected:true,clientWidth:320,clientHeight:640,
      append(el){ el.parentNode=this; this.element=el; }});
    vm.runInNewContext(script,{window,document,ResizeObserver,AbortController,SharedWorker:class {},
      navigator,sessionStorage:storage,requestAnimationFrame:cb=>cb()});
    const gallery=window.hauauPrivateGalleryStart;
    const mount=(slot,preview=null) => gallery.mount(slot,'scope','key','7','blob:verified',
      video,{},()=>{},()=>{},()=>{},preview,false,true,43);
    const first=slot(), leave=mount(first);
    first.layout();
    const element=first.element;
    leave();
    assert.equal(gallery.takeSwipe('scope','key',42), null, 'changed access or source revision');
    assert.equal(gallery.takeSwipe('scope','another-key',43), null);
    owns=false;
    assert.equal(gallery.takeSwipe('scope','key',43),null);
    owns=true; navigator.onLine=false;
    assert.equal(gallery.takeSwipe('scope','key',43),null);
    navigator.onLine=true;
    const returned=gallery.takeSwipe('scope','key',43);
    assert.equal(returned.element,element);
    assert.equal(returned.generation,'7');
    assert.equal(gallery.takeSwipe('scope','key',43),null,'single owner');
    assert.equal(gallery.ownsSwipe(element),true);
    const next=slot(), release=mount(next,element);
    next.layout();
    gallery.releaseSwipe(element);
    assert.equal(gallery.ownsSwipe(element),false);
    assert.equal(next.element,element);
    assert.equal(element.parentNode,next);
    assert.equal(element.src,'blob:verified');
    assert.equal(element.loadCalls,0);
    assert.equal(created,1);
    release();
    gallery.dropVideo('scope');
    assert.equal(gallery.takeSwipe('scope','key',43),null);
  });
}

test('a private video pauses in its visible slot until the selected photo has decoded and paints', async () => {
  const script = fs.readFileSync(require.resolve('../web/private-gallery-start.js'), 'utf8');
  let firstVideo, decodePhoto, paint;
  const slot = () => ({isConnected:true,clientWidth:320,clientHeight:640,
    append(element) { this.element=element; element.parentNode=this; }});
  class ResizeObserver {
    constructor(callback) { this.layout=callback; }
    observe(slot) { slot.layout=this.layout; }
    disconnect() {}
  }
  const document = {getElementById:()=>({textContent:'{"options":{"projectId":"demo"}}'}),
    createElement:()=>({style:{},duration:3.633,currentTime:1.75,readyState:4,
      paused:true,addEventListener(){}, remove(){this.parentNode=null;},
      play(){this.paused=false;return Promise.resolve();}, pause(){this.paused=true;},
      decode:()=>new Promise(resolve=>{decodePhoto=resolve;}),
      requestVideoFrameCallback(callback){firstVideo=callback;}})};
  const window={addEventListener(){},hauauPrivateGalleryConnection:{owns:()=>false}};
  const marker = 'hauau.privateGallery.connection.v1';
  const values = new Map([[marker, JSON.stringify({scope:'scope',homeFile:{key:'p'}})]]);
  const storage = {getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
  vm.runInNewContext(script,{window,document,ResizeObserver,AbortController,location:{hash:'#/home'},SharedWorker:class {},
    requestAnimationFrame:callback=>{paint=callback;},navigator:{onLine:true},localStorage:storage,sessionStorage:storage});
  const mount=window.hauauPrivateGalleryStart.mount;
  const bottom=slot(), top=slot();
  let active='pending';
  const keep=mount(bottom,'scope','v','1','blob:video',true,{},()=>{},()=>{},()=>{active='video';},null,false,false);
  bottom.layout();
  const video=bottom.element;
  assert.equal(video.autoplay,false);
  assert.equal(video.paused,true);
  assert.equal(JSON.parse(values.get(marker)).homeFile.key,'p');
  keep(true);
  firstVideo();
  assert.equal(active,'video');
  assert.equal(JSON.parse(values.get(marker)).homeFile.key,'v');
  assert.equal(video.paused,false);
  keep(false);
  assert.equal(video.paused,true);
  assert.equal(video.parentNode,bottom);
  keep(true); // A reversal must reuse this exact decoder.
  assert.equal(bottom.element,video);
  assert.equal(video.paused,false);
  keep(false);
  const close=mount(top,'scope','p','1','blob:photo',false,{},()=>{},()=>{},()=>{active='photo';keep();},null,true);
  top.layout();
  assert.equal(top.element.style.opacity,'0');
  assert.equal(video.parentNode,bottom);
  decodePhoto();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(active,'video');
  assert.equal(video.parentNode,bottom);
  assert.equal(video.currentTime,1.75);
  paint();
  assert.equal(active,'photo');
  assert.equal(video.parentNode,null);
  assert.equal(top.element.style.opacity,'');
  close();
});

for (const hash of ['#/home','#/feed/avatar?view=owner&from=favorites']) {
  test('a selected private preview survives immediate refresh on '+hash, () => {
    const scope = JSON.stringify(['demo','owner',7,'avatar','v1']);
    const marker = 'hauau.privateGallery.connection.v1', checkpoint = 'hauau.privateGallery.reload.v1';
    const values = new Map([[marker,JSON.stringify({scope,name:'worker'})]]);
    let markerWrites = 0;
    const storage = {getItem:k=>values.get(k),setItem:(k,v)=>{
      if (k === marker) markerWrites++;
      values.set(k,v);
    },removeItem:k=>values.delete(k)};
    const selected = {scope,key:'selected-photo',generation:'g1',video:false,labels:{rtl:false}};
    const events = {}, viewer = JSON.stringify({project:'demo',uid:'owner',login:7});
    let login = viewer;
    const window = {hauauPrivateGalleryConnection:{},privateHomeAvatar:()=>values.get('hauau.home.private.'+viewer),
      memberHomeLogin:()=>login,hauauAvatarViewer:()=>login,
      addEventListener:(name,fn)=>{(events[name] ??= []).push(fn);}};
    const document = {getElementById:()=>({textContent:'{"options":{"projectId":"demo"}}'}),
      querySelector:()=>null};
    const location = {hash,origin:'https://demo.test'};
    const script = fs.readFileSync(require.resolve('../web/private-gallery-start.js'),'utf8');
    const context = {
      window,document,URL,location,SharedWorker:class {},
      localStorage:storage,sessionStorage:storage,performance:{getEntriesByType:()=>[{type:'navigate'}]},
      navigator:{onLine:true},innerHeight:560};
    vm.runInNewContext(script,context);
    values.set('hauau.home.private.'+viewer,'avatar');
    const portraitMarker='hauau.privateGallery.ownerPortrait.v1', cover='c'.repeat(64), revision='d'.repeat(64);
    assert.equal(window.hauauPrivateGalleryStart.rememberPortrait(scope,'4.17',cover,revision),true);
    assert.deepEqual(JSON.parse(values.get(portraitMarker)),{scope,source:'4.17',cover,revision});
    // Returning to favorites uses the already granted neighbor's scope and
    // cover even though the current location was the public favorite.
    const lookup = window.hauauPrivateGalleryStart.portraitRevision;
    assert.equal(lookup(scope,'4.17',cover),revision);
    assert.equal(lookup(scope,'4.18',cover),null);
    assert.equal(lookup(scope,'4.17','e'.repeat(64)),null);
    assert.equal(lookup(JSON.stringify(['demo','other',1000,'avatar','v1']),'4.17',cover),null);
    assert.equal(window.hauauPrivateGalleryStart.rememberPortrait(scope,'4.18','other',revision),false);
    window.hauauPrivateGalleryStart.selectHomePreview(selected);
    window.hauauPrivateGalleryStart.selectHomePreview(selected);
    assert.equal(markerWrites,1);
    const hide = () => events.pagehide.forEach(fn=>fn({persisted:false}));
    hide();
    const saved = JSON.parse(values.get(checkpoint));
    assert.deepEqual([saved.scope,saved.key,saved.generation,saved.video,saved.hash],[scope,'selected-photo','g1',false,hash]);
    const clip = {...selected,key:'selected-video',video:true,generation:'g2'};
    const player = {readyState:2,currentTime:1,paused:false,seeking:false,isConnected:true,
      style:{},getBoundingClientRect:()=>({width:320,height:560,top:0,bottom:560})};
    window.hauauPrivateGalleryStart.selectHomePreview(clip,player);
    player.currentTime = 3.25;
    hide();
    const positionKey = 'private.video.' + scope + '.selected-video';
    assert.deepEqual(JSON.parse(values.get(positionKey)),['g2',3250,true]);
    assert.deepEqual(Object.keys(JSON.parse(values.get(marker)).homeFile).sort(),
      ['scope','key','generation','video','labels','hash'].sort());
    player.isConnected = false;
    player.currentTime = 0;
    hide();
    assert.deepEqual(JSON.parse(values.get(positionKey)),['g2',3250,true], 'detached video cannot replace the last position');
    window.hauauPrivateGalleryStart.selectHomePreview(selected);
    values.delete(checkpoint);
    location.hash = '#/favorites';
    hide();
    assert.equal(values.has(checkpoint),false);
    location.hash = hash;
    login=null;
    hide();
    assert.equal(values.has(checkpoint),false);
    login=viewer;
    let resumed;
    window.hauauPrivateGalleryConnection.resume=(...args)=>{resumed=args;return false;};
    context.performance.getEntriesByType=()=>[{type:'reload'}];
    vm.runInNewContext(script,context);
    assert.deepEqual(resumed.slice(0,4),[scope,'worker','selected-photo','g1']);
    if (hash === '#/home') {
      for (const unusable of [{at:Date.now()-6000},{scope:JSON.stringify(['demo','owner',7,'previous-avatar','v1'])}]) {
        values.set(checkpoint,JSON.stringify({...saved,key:'stale',...unusable}));
        resumed = null;
        vm.runInNewContext(script,context);
        assert.deepEqual(resumed.slice(0,4),[scope,'worker','selected-photo','g1']);
      }
    }
    // A real direct visit can authorize a file without selecting it on Home.
    if (hash.startsWith('#/feed/')) {
      resumed = null;
      location.hash = '#/home';
      vm.runInNewContext(script,context);
      assert.equal(resumed,null);
    }
  });
}

test('a private Home reload without a checkpoint distinguishes an empty hash from a legacy marker', () => {
  const script = fs.readFileSync(require.resolve('../web/private-gallery-start.js'),'utf8');
  const viewer = JSON.stringify({project:'demo',uid:'owner',login:7});
  const scope = JSON.stringify(['demo','owner',7,'avatar','v1']);
  const file = {scope,key:'selected-video',generation:'g1',video:true,labels:{rtl:false}};
  for (const [hash,route,expected] of [
    ['', '', true],
    ['', '#/home', false],
    ['', '#/feed/avatar?view=owner&from=favorites', false],
    [undefined, '', false],
    [undefined, '#/home', true],
  ]) {
    const location = new URL('http://localhost:8080/' + route);
    const marker = {scope,name:'worker',key:file.key,generation:file.generation,homeFile:{...file,hash}};
    const storage = {
      getItem:key => key === 'hauau.privateGallery.connection.v1' ? JSON.stringify(marker) : null,
      removeItem(){},
    };
    const checks = [];
    const window = {addEventListener(){},hauauAvatarViewer:()=>viewer,
      privateHomeAvatar:()=>route.startsWith('#/feed/') ? null : 'avatar',
      hauauPrivateGalleryConnection:{resume(...args){checks.push(args);return true;}}};
    vm.runInNewContext(script,{window,URL,location,SharedWorker:class {},
      document:{addEventListener(){},getElementById:()=>({textContent:'{"options":{"projectId":"demo"}}'})},
      sessionStorage:storage,localStorage:storage,performance:{getEntriesByType:()=>[{type:'reload'}],now:()=>0},
      navigator:{onLine:true,vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'}});
    assert.equal(checks.length,expected ? 1 : 0,location.href);
    if (expected) {
      assert.deepEqual(checks[0].slice(0,4),[scope,'worker',file.key,file.generation]);
      assert.equal(checks[0][7],true,'request verification of the private Home file');
    }
    assert.equal(window.hauauPrivateGalleryStart.pending,expected);
  }
});

test('a pending Safari Home transfer shares only the confirmed file with Flutter',async()=>{
  const script=fs.readFileSync(require.resolve('../web/private-gallery-start.js'),'utf8');
  const scope=JSON.stringify(['demo','owner',7,'avatar','v1']);
  const file={scope,key:'clip',generation:'g1',video:true,labels:{rtl:false},hash:''};
  const viewer=JSON.stringify({project:'demo',uid:'owner',login:7});
  for (const action of ['grant','checking','revoked','deadline','login','source','miss','other browser']) {
    let receive, timer, account=viewer;
    const storage={getItem:k=>k==='hauau.privateGallery.connection.v1' ?
      JSON.stringify({...file,name:'worker',homeFile:file}) : null,removeItem(){},setItem(){}};
    const window={addEventListener(){},privateHomeAvatar:()=>'avatar',hauauAvatarViewer:()=>account,
      hauauPrivateGalleryConnection:{transferring:action!=='other browser',end(){},owns:()=>true,
        resume(...args){receive=args[4];return true;}}};
    const document={addEventListener(){},getElementById:id=>id==='hauau-firebase-release'?
      {textContent:'{"options":{"projectId":"demo"}}'}:null,
      createElement:()=>({style:{},play:async()=>{},pause(){},remove(){},addEventListener(){}})};
    vm.runInNewContext(script,{window,document,URL,AbortController,SharedWorker:class {},
      location:new URL('http://localhost:8080/'),sessionStorage:storage,localStorage:storage,
      setTimeout(fn,ms){assert.equal(ms,1128);return timer=fn;},clearTimeout(){timer=null;},navigator:{onLine:true},
      performance:{now:()=>1372,getEntriesByType:()=>[{type:'reload'}]}});
    const take=window.hauauPrivateGalleryStart.takeNeighbor;
    const profile={isOwner:true,media:[{type:'video'}],confirmedKey:'clip',generation:'g1',state:'granted'};
    const grant={url:'blob:verified',sourceRevision:'source',profile};
    assert.equal(await take(viewer,'other','v1','source'),'');
    let settled=false;
    const result=take(viewer,'avatar','v1',action==='source'?'different':'source').then(r=>{settled=true;return r;});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(settled,action==='other browser',action);
    if (action==='checking') {
      receive({...grant,homeCheck:'checking'});
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(settled,false);
      receive({...grant,homeCheck:'confirmed'});
    } else if (action==='deadline') timer();
    else if (action==='miss') receive({homeWaiting:true});
    else if (action==='revoked') receive({stop:true});
    else {
      receive(grant);
      if (action==='login') account=null;
    }
    assert.equal(await result,['grant','checking'].includes(action)?JSON.stringify(profile):'',action);
    assert.ok(!timer);
  }
});

test('Safari private Home transfer waits for moving frames and cancels the active callback on revocation',async t=>{
  const script=fs.readFileSync(require.resolve('../web/private-gallery-start.js'),'utf8');
  const card=fs.readFileSync(require.resolve('../web/guest-discovery-start.js'),'utf8');
  const scope=JSON.stringify(['demo','owner',7,'avatar','v1']);
  const file={scope,key:'clip',generation:'g1',video:true,labels:{rtl:false},hash:''};
  for (const action of ['present','revoke','adopt','adopt Home alias','revoke after adoption','autoplay denied','render blocked']) await t.test(action,async()=>{
    const location=new URL('http://localhost:8080/');
    const denied=action==='autoplay denied';
    const values=new Map([
      ['hauau.privateGallery.connection.v1',JSON.stringify({...file,name:'worker',homeFile:file})],
      ['private.video.'+scope+'.clip',JSON.stringify(['g1',2400,true])],
    ]);
    const storage={getItem:key=>values.get(key)??null,setItem:(key,v)=>values.set(key,v),removeItem:key=>values.delete(key)};
    const frames=new Map(), cancelled=[], timers=new Map(), events={}, main={style:{opacity:''}}, marks=[];
    let receive, serial=0, bitmaps=0, settled=false, revealed=0, adopted=0, playCalls=0;
    const video={style:{opacity:''},duration:8,currentTime:0,readyState:4,paused:denied,seeking:false,
      closest:()=>null,remove(){this.parentNode=null;},pause(){this.paused=true;},
      async play(){
        playCalls++;
        if (denied) throw Object.assign(new Error('Autoplay denied'),{name:'NotAllowedError'});
      },
      addEventListener(name,fn){events[name]=fn;},
      requestVideoFrameCallback(fn){frames.set(++serial,fn);return serial;},
      cancelVideoFrameCallback(id){cancelled.push(id);frames.delete(id);}};
    const panel={hidden:true,querySelector:()=>({replaceWith(el){assert.equal(el,video);el.parentNode=panel;}})};
    const shell={isConnected:true,dataset:{privateHomeStart:'avatar'},remove(){this.isConnected=false;},
      querySelector:selector=>selector==='main'?main:selector==='[data-guest-preview]'?panel:{},
      setAttribute(){},dispatchEvent(){}};
    const document={body:{},readyState:'complete',
      addEventListener(name,fn){if(name==='visibilitychange')events.visibility=fn;},
      getElementById:id=>id==='home-start'?shell:id==='home-intro'?{}:{textContent:'{"options":{"projectId":"demo"}}'},
      createElement(tag){
        if (tag==='canvas' && action==='render blocked') return {getContext:()=>({
          drawImage(){},getImageData(){return {data:[video.currentTime<2.6 ? 0 : 90,0,0,255]};}
        })};
        assert.equal(tag,'video');return video;
      }};
    const window={addEventListener(){},privateHomeAvatar:()=>'avatar',
      hauauAvatarViewer:()=>JSON.stringify({project:'demo',uid:'owner',login:7}),
      hauauPrivateGalleryConnection:{transferring:true,end(){},owns:()=>true,
        resume(...args){receive=args[4];return true;}},
      hauauHeroMedia:{privatePaintBlocked:()=>action==='render blocked',reveal(element){if(element===video) revealed++;}},
      hauauFeedControls:()=>({drawToolbar(){},drawCaption(){},drawRail(){}})};
    class ResizeObserver {
      constructor(fn){this.layout=fn;}
      observe(slot){slot.layout=this.layout;}
      disconnect(){}
    }
    const createImageBitmap=async()=>{bitmaps++;return {close(){}};};
    vm.runInNewContext(card,{window,document:{getElementById:()=>null},createImageBitmap});
    vm.runInNewContext(script,{window,document,URL,URLSearchParams,Event,AbortController,ResizeObserver,
      setTimeout(fn,ms){timers.set(fn,ms);return fn;},clearTimeout(fn){timers.delete(fn);},
      createImageBitmap,SharedWorker:class {},localStorage:storage,sessionStorage:storage,
      location,performance:{now:()=>2320,getEntriesByType:()=>[{type:'reload'}],mark:name=>marks.push(name)},
      navigator:{onLine:true,vendor:'Apple Computer, Inc.',userAgent:'Macintosh AppleWebKit Safari/605'}});
    const start=window.hauauPrivateGalleryStart;
    start.homeFrame.then(()=>{settled=true;});
    receive({url:'blob:verified',homeCheck:'confirmed',profile:{isOwner:true,media:[{type:'video'}]}});
    await new Promise(resolve=>setImmediate(resolve));
    events.loadedmetadata();
    assert.equal(video.currentTime,2.4);
    if (denied) {
      events.loadeddata?.();
      await new Promise(resolve=>setImmediate(resolve));
      assert.ok(playCalls>0);
      assert.equal(video.paused,true);
      assert.equal(video.parentNode,panel);
      assert.equal(video.src,'blob:verified');
      assert.equal(panel.hidden,false);
      assert.notEqual(video.style.opacity,'0');
      assert.equal(main.style.opacity,'','show the paused original when Safari refuses autoplay');
      assert.equal(revealed,1);
      assert.equal(settled,true);
      assert.equal(start.pending,false);
      assert.equal(frames.size,0);
      return;
    }
    assert.equal(panel.hidden,false,'the decoder must be able to receive compositor frames');
    assert.equal(shell.dataset.privateDecoding,'1','an unhidden decoder is not yet a visible Home card');
    assert.equal(start.transferDecodeRemaining,1200);
    function frame(mediaTime) {
      assert.equal(frames.size,1);
      const callback=frames.get(serial);
      frames.delete(serial);
      callback(0,{mediaTime});
    }
    async function stillWaiting() {
      await Promise.resolve();
      assert.equal(main.style.opacity,'0');
      assert.equal(start.pending,true);
      assert.equal(settled,false);
      assert.equal(revealed+adopted+bitmaps,0);
      assert.deepEqual(marks,[]);
    }
    await stillWaiting();
    if (action==='render blocked') {
      video.videoWidth=1080;
      video.videoHeight=1920;
      video.played={length:0,start:()=>2.4,end:()=>video.currentTime};
      events.seeking();
      assert.equal(timers.size,0);
      events.playing();
      video.currentTime=2.5;
      events.timeupdate();
      await stillWaiting();
      video.played.length=1;
      video.seeking=true;
      events.timeupdate();
      await stillWaiting();
      video.seeking=false;
      events.playing();
      events.timeupdate();
      await stillWaiting();
      video.currentTime=2.55;
      assert.deepEqual([...timers.values()],[20]);
      const sample=timers.keys().next().value;
      timers.delete(sample);
      sample();
      await stillWaiting();
      video.currentTime=2.61;
      events.timeupdate();
      await Promise.resolve();
      assert.equal(timers.size,0);
      assert.equal(revealed,1);
      assert.equal(settled,true);
      assert.equal(frames.size,0);
      assert.equal(main.style.opacity,'');
      return;
    }
    video.seeking=true;
    frame(0);
    video.seeking=false;
    frame(2.4);
    await stillWaiting();
    video.currentTime=2.46;
    frame(2.4);
    await stillWaiting();
    if (action==='present') {
      const before=serial;
      document.hidden=true;
      events.visibility();
      assert.equal(serial,before);
      document.hidden=false;
      events.visibility();
      assert.ok(cancelled.includes(before));
      assert.equal(frames.size,1);
      frame(2.46);
      await stillWaiting();
      assert.equal(video.currentTime,2.46);
    }
    if (action!=='present') {
      const id=serial, late=frames.get(id);
      if (action==='revoke') receive({stop:true});
      else {
        const slot={isConnected:true,clientWidth:320,clientHeight:640,
          append(el){assert.equal(el,video);el.parentNode=this;}};
        const mounted=start.mount(slot,scope,file.key,file.generation,'blob:verified',true,{},()=>{},()=>assert.fail(),()=>{
          assert.equal(video.style.opacity,'','onFrame must receive the visible player');
          adopted++;
        });
        slot.layout();
        assert.equal(video.style.opacity,'0','the adopted player must not expose the seek target');
        if (action==='adopt Home alias') location.hash='#/home';
        if (action==='revoke after adoption') {
          const delayed=frames.get(serial);
          receive({stop:true});
          delayed(0,{mediaTime:2.48});
          frames.get(serial)?.(0,{mediaTime:2.52});
          mounted(true);
          await Promise.resolve();
          assert.equal(revealed+adopted,0);
          assert.equal(video.paused,true);
          assert.equal(video.parentNode,null);
          assert.equal(frames.size,0);
          assert.equal(settled,true);
          mounted();
          return;
        }
      }
      assert.deepEqual(cancelled,[id]);
      late(1,{mediaTime:2.44});
      await Promise.resolve();
      assert.equal(revealed+adopted+bitmaps,0);
      assert.deepEqual(marks,[]);
      assert.equal(main.style.opacity,'0');
      if (action==='revoke') {
        assert.equal(frames.size,0);
        assert.equal(shell.isConnected,false);
        assert.equal(video.paused,true);
        assert.equal(settled,true,'revocation unblocks startup without showing the video');
        return;
      }
      frame(2.44);
      assert.equal(video.style.opacity,'0');
      frame(2.44);
      await stillWaiting();
      assert.equal(video.style.opacity,'0','a repeated media timestamp cannot reveal the player');
    }
    frame(2.48);
    await Promise.resolve();
    assert.equal(bitmaps,0);
    assert.equal(frames.size,0);
    assert.equal(settled,true);
    assert.equal(start.pending,false);
    assert.equal(revealed,action==='present'?1:0);
    assert.equal(adopted,action.startsWith('adopt')?1:0);
    if (adopted) assert.ok(video.parentNode && !video.paused);
    if (action==='present') {
      assert.equal(main.style.opacity,'');
      assert.equal(shell.dataset.privateDecoding,undefined);
      assert.deepEqual(marks,['hauau-private-gallery-ready']);
    } else assert.equal(video.style.opacity,'','only forward motion reveals the adopted player');
  });
});

test('Home lookahead can resume the same private file after reload without replacing another scope', async () => {
  const viewer = {project:'demo', uid:'member', login:7};
  const scope = JSON.stringify(['demo','member',7,'private','v1']);
  const other = JSON.stringify(['demo','member',7,'other','v1']);
  const marker = JSON.stringify({scope,name:'retained-worker',protocol:3});
  const opened = [];
  const window = {addEventListener(){}, hauauAvatarViewer:()=>JSON.stringify(viewer)};
  const document = {baseURI:'https://example.test/',getElementById:()=>null};
  const file = {url:'blob:retained',generation:'g1'};
  class SharedWorker {
    constructor(url,{name}) {
      opened.push(name);
      this.port = {postMessage:(message,ports)=>{
        if (message.key) ports[0].postMessage(file);
      }};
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
  assert.deepEqual(opened,['retained-worker.v11','retained-worker','retained-worker.rail']);
});

test('a returning private tab adopts only its own confirmed heart and counters after its media grant', async () => {
  const account = JSON.stringify({project:'demo',uid:'owner',login:7});
  const scope = JSON.stringify(['demo','owner',7,'private','v1']);
  for (const protocol of [2,3,4,5,6,7,8,9,10]) {
    let rail, receive, filePort, marker = JSON.stringify({scope,name:'old',...(protocol >= 3 && {protocol})});
    const listeners = {};
    const window = {hauauAvatarViewer:()=>account,addEventListener:(key,fn)=>{listeners[key]=fn;}};
    class SharedWorker {
      constructor(_url,{name}) {
        this.port = {postMessage:(data,ports)=>{
          if (data.end && 'rail' in data) rail = data.rail;
          if (data.readRail) ports[0].postMessage(rail);
          if (data.resume) filePort=this.port;
        },close(){}};
      }
    }
    const document = {baseURI:'https://demo.test/',getElementById:()=>({textContent:JSON.stringify({options:{projectId:'demo'}})})};
    const storage = {getItem:()=>marker,setItem:(_,data)=>{marker=data;}};
    vm.runInNewContext(source,{window,document,URL,SharedWorker,MessageChannel,setTimeout,clearTimeout,sessionStorage:storage});
    const api = window.hauauPrivateGalleryConnection;
    const resume = () => api.resume(scope,'old','clip','g',value=>{receive=value;});
    if (protocol === 2) assert.equal(api.resume(scope,'old','clip','g',()=>{},true),true);
    assert.equal(resume(),true);
    const state = {privateVisitor:true,signedIn:true,heartConfirmed:true,liked:true,hearts:1,count:0};
    api.presentRail('private',account,JSON.stringify(state));
    api.presentRail('another',account,JSON.stringify({...state,liked:false}));
    listeners.pagehide();
    assert.deepEqual(JSON.parse(JSON.stringify(rail)),{hearts:1,count:0,liked:true});
    assert.equal(resume(),true);
    await filePort.onmessage({data:{stop:true}});
    assert.equal(receive.rail,undefined);
    await filePort.onmessage({data:{profile:{isOwner:true},rail}});
    assert.equal(receive.rail.liked,true);
    const live=JSON.stringify({...state,liked:false,heartConfirmed:false,hearts:null,count:null,previewOnly:true});
    assert.equal(JSON.parse(api.presentRail('private',account,live)).liked,true);
    assert.equal(api.presentRail('another',account,live),live);
    assert.equal(api.presentRail('private','other-account',live),live);
  }
});

test('a private reload merges live and retained field confirmations and captures the last account-bound tap state', async () => {
  const script=fs.readFileSync(require.resolve('../web/private-gallery-cache.js'),'utf8');
  const scope=JSON.stringify(['demo','owner',3,'mine','rev']), account=JSON.stringify({project:'demo',uid:'owner',login:3});
  for (const liked of [true,false]) {
    const listeners = {};
    let file, first, saved, markRead, marker=JSON.stringify({scope,name:'worker',protocol:6});
    const receipt = {liked,hearts:1};
    const window={hauauAvatarViewer:()=>account,addEventListener:(type,fn)=>listeners[type]=fn,
      hauauReadPrivateFeedMarks:(...args)=>{markRead=args; return JSON.stringify(receipt);}};
    class SharedWorker {
      constructor() {
        this.port={postMessage:(data)=>{
          if (data.resume) file=this.port;
          if (data.end && 'rail' in data) saved=data.rail;
        },close(){}};
      }
    }
    const document={baseURI:'https://demo.test/',getElementById:()=>({textContent:JSON.stringify({options:{projectId:'demo'}})})};
    vm.runInNewContext(script,{window,document,URL,SharedWorker,MessageChannel,setTimeout,clearTimeout,
      sessionStorage:{getItem:()=>marker,setItem:(_,value)=>marker=value}});
    const api=window.hauauPrivateGalleryConnection;
    assert.ok(api.resume(scope,'worker','clip','g',value=>first=value));
    const present=values=>JSON.parse(api.presentRail('mine',account,JSON.stringify({privateVisitor:true,signedIn:true,...values})));
    present({hearts:0,heartConfirmed:false,liked:false});
    await file.onmessage({data:{profile:{isOwner:true},rail:{hearts:9,count:2,liked}}});
    assert.deepEqual({...first.rail},{hearts:0,count:2,liked});
    assert.equal(present({heartConfirmed:false,liked:false}).liked,liked);
    present({liked:!liked,heartConfirmed:true});
    await file.onmessage({data:{profile:{isOwner:true},rail:{liked}}});
    assert.equal(first.rail.liked,!liked,'a fresh personal response beats an old worker snapshot');
    listeners.pagehide();
    assert.deepEqual(markRead,[account,'mine','rev']);
    assert.equal(saved.liked,liked,'checkpoint includes a newer confirmation before widget repaint');
    assert.ok(api.resume(scope,'worker','clip','g',value=>first=value));
    present({hearts:0,heartConfirmed:false,liked:false});
    await file.onmessage({data:{profile:{isOwner:true}}});
    assert.equal(first.rail.hearts,0);
    assert.ok(!('liked' in first.rail),'a zero total does not invent the viewer mark');
    present({hearts:0,liked,heartConfirmed:true,pendingHeart:!liked});
    await file.onmessage({data:{profile:{isOwner:true},rail:{liked}}});
    assert.ok(!('liked' in first.rail),'an in-flight write cannot restore stale personal state');
    await file.onmessage({data:{stop:true,rail:{liked,hearts:9}}});
    assert.equal(first.rail,undefined);
  }
});

test('Home keeps only its own live photo check across a swipe back and releases it on exit', async () => {
  const script=fs.readFileSync(require.resolve('../web/private-gallery-start.js'),'utf8');
  const account=JSON.stringify({project:'p',uid:'u',login:7});
  const scope=JSON.stringify(['p','u',7,'b','v']);
  const file={scope,key:'photo',generation:'g',video:false};
  const marker={...file,name:'worker',homeFile:file};
  for(const action of ['back','exit','offline','account','source','denied','video','other viewer','Safari']){
    const calls=[],events={};
    let viewer=account,selected=null,reply;
    const storage=new Map([
      ['hauau.privateGallery.connection.v1',JSON.stringify({...marker,homeFile:{...file,video:action==='video'}})],
      ['hauau.privateGallery.ownerScope.v1',JSON.stringify(scope)]
    ]);
    const location={hash:'#/home',origin:'https://demo.test'};
    const navigator={onLine:true};
    const window={addEventListener:(name,fn)=>events[name]=fn,
      hauauAvatarViewer:()=>viewer,memberHomeLogin:()=>location.hash==='#/home'?viewer:'',
      privateHomeAvatar:()=>selected,
      hauauPrivateGalleryConnection:{owns:s=>s===scope,
        resume(s,name,key,g,fn,neighbor,owner,home,photo){
          reply=fn;
          calls.push(home && photo ? 'follow':'once');
          return true;
        },
        end:keep=>calls.push(keep?'keep':'end'),leaveHome:()=>calls.push('leave'),
        trackHome:()=>calls.push('track')}};
    vm.runInNewContext(script,{window,location,navigator,URL,SharedWorker:class {},
      document:{getElementById:()=>({textContent:'{"options":{"projectId":"p"}}'})},
      sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},localStorage:{},
      avatarPlayback:{macChromium:action!=='Safari',desktopSafari:action==='Safari'},
      performance:{getEntriesByType:()=>[{type:'reload'}]},setTimeout,clearTimeout});
    const start=window.hauauPrivateGalleryStart;
    const response={url:'blob:private',sourceRevision:'src',profile:{state:'granted',version:'v',
      isOwner:action!=='other viewer',generation:'g',confirmedKey:file.key,media:[{type:'image',key:file.key}]}};
    const pending=start.takeNeighbor(account,'b','v','src');
    const single=action==='video'||action==='Safari';
    if(!single){
      let answered=false;
      pending.then(()=>{answered=true;});
      reply({homeWaiting:true});
      reply({...response,homeCheck:'checking'});
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(answered,false,'a pending file check does not authorize the neighbor');
    }
    reply(action==='denied'?{stop:true}:{...response,sourceRevision:action==='source'?'different':'src'});
    const valid=!['denied','source'].includes(action);
    assert.equal(!!await pending,valid,action);
    assert.equal(selected,null);
    const keep=!single && valid && action!=='other viewer';
    assert.deepEqual(calls,[single?'once':'follow',keep?'keep':'end'],action);
    if(!keep) continue;
    if(action==='back'){
      selected='b';
      start.rememberOwner(scope);
      start.selectHomePreview(file,{});
      selected=null;
      start.dismiss('b',true);
      assert.deepEqual(calls,['follow','keep','track','keep']);
    }
    if(action==='account') viewer='another';
    else if(action==='offline') navigator.onLine=false;
    else location.hash='#/avatar-list';
    events[action==='offline'?'offline':action==='account'?'hauau-avatar-viewer':'hashchange']();
    assert.equal(calls.at(-1),'leave',action);
    assert.equal(await start.takeNeighbor(account,'b','v','src'),'');
  }
});

test('public Home checks its private worker during reload and hands the exact live grant to Flutter once', async () => {
  const script = fs.readFileSync(require.resolve('../web/private-gallery-start.js'), 'utf8');
  const viewer = JSON.stringify({project:'demo',uid:'owner',login:7});
  const scope = JSON.stringify(['demo','owner',7,'private','v1']);
  const hint = {scope, name:'worker', key:'clip', generation:'g1', protocol:3};
  const profile = {state:'granted',isOwner:true,media:[{key:'clip',type:'video'}],
    version:'v1',confirmedKey:'clip',generation:'g1'};
  for (const [hash,safari,change] of [
    ['#/home',false,'normalize'],['#/home',false,'normalizeLogin'],
    ...['none','revision','source','blocked','account','file','route'].map(change=>['#/home',false,change]),
    ['',true,'none'],['#/',true,'none'],['',true,'route'],['',true,'account'],
    ['',true,'login'],['',true,'private'],['',false,'skip'],['#/explore',true,'skip']
  ]) {
    let reply, checks=0, releases=0, account=viewer;
    let login=viewer, selected=null;
    const window = {addEventListener(){},hauauAvatarViewer:()=>account,privateHomeAvatar:()=>selected,
      memberHomeLogin:()=>['','#/','#/home'].includes(location.hash) ? login : '',
      hauauPrivateGalleryConnection:{
        owns:()=>true,end:()=>{releases++;},
        resume(received,name,key,generation,send,neighbor) {
          checks++;
          assert.deepEqual([received,name,key,generation,neighbor],[scope,'worker','clip','g1',true]);
          reply = send;
          return true;
        }
      }};
    const storage = {getItem:key=>key==='hauau.privateGallery.connection.v1'?JSON.stringify(hint):null,
      removeItem(){},setItem(){throw Error('warm check must not write');}};
    const location = {hash,origin:'https://demo.test'};
    vm.runInNewContext(script,{window,URL,location,avatarPlayback:{desktopSafari:safari,macChromium:change.startsWith('normalize')},
      document:{getElementById:()=>({textContent:'{"options":{"projectId":"demo"}}'})},
      performance:{getEntriesByType:()=>[{type:'reload'}]},navigator:{onLine:true},SharedWorker:class {},
      localStorage:storage,sessionStorage:storage,setTimeout,clearTimeout});
    if (change==='skip') { assert.equal(checks,0); continue; }
    assert.equal(checks,1);
    const take = window.hauauPrivateGalleryStart.takeNeighbor;
    assert.equal(await take(viewer,'other','v1','src'),'');
    const pending = take(viewer,'private','v1','src');
    if(change.startsWith('normalize')) location.hash='';
    if(change==='normalizeLogin') login='';
    if (change==='account') account = null;
    if (change==='login') login = '';
    if (change==='private') selected = 'other';
    if (change==='route') location.hash = '#/avatar-list';
    reply(change==='blocked' ? {stop:true} : {profile:{...profile,
      version:change==='revision'?'v2':'v1',generation:change==='file'?'g2':'g1'},
      url:'blob:private',sourceRevision:change==='source'?'new':'src'});
    const result = await pending;
    if (change==='none' || change==='normalize') assert.deepEqual(JSON.parse(result),profile);
    else assert.equal(result,'');
    assert.equal(await take(viewer,'private','v1','src'),'');
    assert.equal(releases,1);
  }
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

test('only the active exact login can warm a private owner connection once per attachment', () => {
  const scope=JSON.stringify(['demo','owner',7,'private','version']);
  const account=JSON.stringify({project:'demo',uid:'owner',login:7});
  const stored=new Map([['hauau.privateGallery.connection.v1',JSON.stringify({name:'worker',scope,protocol:11})]]);
  const events={}, calls=[];
  let viewer=account;
  const window={hauauAvatarViewer:()=>viewer,addEventListener:(name,fn)=>{events[name]=fn;}};
  const document={baseURI:'https://demo.test/',getElementById:()=>({textContent:JSON.stringify({options:{projectId:'demo'}})})};
  class SharedWorker {
    constructor() { this.port={postMessage:msg=>calls.push(Object.keys(msg)[0]),close(){}}; }
  }
  vm.runInNewContext(source,{window,document,URL,SharedWorker,
    sessionStorage:{getItem:k=>stored.get(k),setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)},
    localStorage:{getItem:()=>account}});
  const api=window.hauauPrivateGalleryConnection;
  api.warmOwner(scope);
  assert.deepEqual(calls,[]);
  assert.equal(api.resume(scope,'worker','clip','g',()=>{}),true);
  api.warmOwner(JSON.stringify(['demo','owner',7,'another','version']));
  for (const other of [null,JSON.stringify({project:'demo',uid:'owner',login:8}),JSON.stringify({project:'other',uid:'owner',login:7})]) {
    viewer=other;api.warmOwner(scope);
  }
  assert.deepEqual(calls,['prepare','resume']);
  viewer=account;
  api.warmOwner(scope);api.warmOwner(scope);
  api.end();api.warmOwner(scope);
  assert.deepEqual(calls,['prepare','resume','warmOwner','end','warmOwner']);
  viewer=null;events['hauau-avatar-viewer']();
  api.warmOwner(scope);
  assert.deepEqual(calls.slice(5),['clear','end']);
});

test('Home transfers a continuously authorized file before the background generation check and revokes it immediately', () => {
  const checks = [], replies = [];
  const self = {hauauGalleryAuthorization:() => ({
    end(){}, resume(key,generation,publish,neighbor,ownerHint,home) {
      assert.deepEqual([key,generation,neighbor,ownerHint,home],['clip','g',true,true,true]);
      checks.push(publish);
    }
  })};
  vm.runInNewContext(source,{self,URL,Blob,setTimeout,clearTimeout});
  function attach(scope) {
    const port = {postMessage:message => replies.push(message)};
    self.onconnect({ports:[port]});
    const send = (data,ports=[]) => port.onmessage({data,ports});
    send({prepare:{scope}});
    return send;
  }
  const visible = attach('login A');
  const file = {key:'clip',generation:'g',ownerHint:true};
  visible({...file,mime:'video/mp4',bytes:new Uint8Array([0])},[{postMessage(){}}]);
  visible({trackHome:file});
  const profile = {state:'granted'};
  checks[0](profile,'s1');
  visible({end:true,pagehide:true,rail:{hearts:0}});
  const next = attach('login A');
  next({resume:{...file,home:true,reportHomeMiss:true}});
  assert.equal(checks.length,2);
  assert.equal(replies.length,1);
  assert.equal(replies[0].profile,profile);
  assert.match(replies[0].url,/^blob:/);
  checks[0](null);
  assert.equal(replies.at(-1).stop,true);
  checks[1](profile,'s1');
  assert.equal(replies.length,2,'a late Storage response cannot reopen the card');
  let cached;
  next({key:file.key,generation:file.generation},[{postMessage:value=>{cached=value;}}]);
  assert.equal(cached,null,'a revoked file no longer belongs to the live cache');
  // A new foreground grant can supply the file again after a revocation.
  next({...file,mime:'video/mp4',bytes:new Uint8Array([0])},[{postMessage(){}}]);
  next({resume:{...file,home:true,reportHomeMiss:true}});
  assert.equal(replies.length,3);
  assert.equal(replies.at(-1).homeWaiting,true,'let Home start immediately while waiting for a new grant');
  assert.equal(replies.at(-1).url,undefined);
  checks[2](profile,'s1');
  const other = attach('login B');
  other({resume:{...file,home:true}});
  assert.equal(replies.at(-1).stop,true);
  assert.equal(replies.filter(message => message.profile).length,2);
  other({clear:true});
});

test('worker warms a prepared guard once, detaches for handoff, and clears even from a new port', () => {
  const calls=[];
  const self={hauauGalleryAuthorization:({scope})=>({
    warm:()=>calls.push('warm '+scope),end:()=>calls.push('end '+scope),
    clear:()=>calls.push('clear '+scope),resume(){assert.fail('Warm requested a media grant');}
  })};
  vm.runInNewContext(source,{self});
  function attach() {
    const port={postMessage:()=>assert.fail('Warm published a media grant')};
    self.onconnect({ports:[port]});
    return data=>port.onmessage({data,ports:[]});
  }
  const first=attach();
  first({warmOwner:true});first({prepare:{scope:'first'}});first({warmOwner:true});first({warmOwner:true});
  first({end:true});
  const next=attach();
  next({prepare:{scope:'next'}});next({warmOwner:true});
  next({prepare:{scope:'replacement'}});next({warmOwner:true});next({end:true});
  attach()({clear:true});
  assert.deepEqual(calls,['warm first','end first','warm next','end next','warm replacement','end replacement','clear replacement']);
});

test('Chrome migrates v2–v10 blobs through a private port and authorizes visible and neighbor frames in v11', {
  skip:!fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),timeout:22000
},async t=>{
  const http=require('node:http'),path=require('node:path'),os=require('node:os');
  const {spawn}=require('node:child_process');
  const done=Promise.withResolvers(),imports=[];
  function ask(port,data) {
    return new Promise(resolve=>{
      const channel=new MessageChannel();
      channel.port1.onmessage=e=>{channel.port1.close();resolve(e.data);};
      port.postMessage(data,[channel.port2]);
    });
  }
  async function drive() {
    for (const protocol of [2,3,4,5,6,7,8,9,10]) {
      const old=new SharedWorker('/private-gallery-cache.js?v='+protocol,{name:'old-'+protocol,extendedLifetime:true});
      await ask(old.port,{seed:true});
      const scope=JSON.stringify(['demo','owner',7,'private','version']);
      sessionStorage.setItem('hauau.privateGallery.connection.v1',JSON.stringify({scope,name:'old-'+protocol,protocol,...(protocol===7&&{legacy:{name:'older',protocol:6}})}));
      const frame=document.createElement('iframe');
      const result=new Promise(resolve=>{
        function hear(e){if(e.source===frame.contentWindow){removeEventListener('message',hear);resolve(e.data);}}
        addEventListener('message',hear);
      });
      frame.src='/current?protocol='+protocol;document.body.append(frame);
      const detail=await result;
      if(detail!=='ok')throw Error('v'+protocol+': '+detail);
      const stats=await ask(old.port,{stats:true});
      if(stats.grants || stats.fullReads!==1)throw Error('Unexpected legacy reads '+JSON.stringify(stats));
      frame.remove();old.port.close();
    }
  }
  async function verify() {
    const protocol=Number(new URL(location.href).searchParams.get('protocol'));
    const scope=JSON.stringify(['demo','owner',7,'private','version']);
    const marker=()=>JSON.parse(sessionStorage.getItem('hauau.privateGallery.connection.v1'));
    const api=window.hauauPrivateGalleryConnection;
    const resume=(key,generation,neighbor,ownerHint)=>new Promise((resolve,reject)=>{
      if(!api.resume(scope,marker().name,key,generation,resolve,neighbor,ownerHint))reject(Error('resume rejected'));
    });
    const get=(key,generation,previewOnly=false)=>window.hauauPrivateGalleryFile(scope,key,generation,null,null,true,previewOnly);
    const wrong=await resume('stale','different-generation',true,true);
    if(!wrong.stop || wrong.url)throw Error('Legacy generation accepted');
    const first=await resume('full','generation',protocol%2===0,true);
    if(!first.profile?.granted || first.profile.neighbor!==(protocol%2===0) || first.profile.ownerHint!==true ||
        first.sourceRevision!=='current-source' || marker().protocol!==11 || marker().name==='old-'+protocol)throw Error('Wrong authority or marker');
    if (marker().legacy?.name!=='old-'+protocol || marker().legacy.protocol!==protocol || marker().legacy.legacy)throw Error('Incorrect predecessor chain');
    const retained=JSON.parse(await get('full','generation'));
    if(retained.url!==first.url || await(await fetch(first.url)).text()!=='private fixture')throw Error('Wrong blob');
    if(await get('full','other-generation'))throw Error('Wrong generation accepted');
    const neighbor=await resume('full','generation',true,false);
    if(neighbor.url!==first.url || neighbor.profile.ownerHint || !neighbor.profile.neighbor)throw Error('Neighbor bypass');
    const denied=await resume('denied','generation',true,true);
    if(!denied.stop || denied.url)throw Error('Denied bytes exposed');
    if(protocol===6) {
      const prefix=await resume('prefix','generation',true,false);
      if(!prefix.url || await get('prefix','generation') || !await get('prefix','generation',true))throw Error('Prefix became a full file');
    }
    api.end();
  }
  const predecessor=`let files=new Map(),fullReads=0,grants=0;
    onconnect=({ports:[port]})=>port.onmessage=({data,ports:[reply]})=>{
      if(data.seed){for(const key of ['full','denied','prefix','stale'])files.set(key,URL.createObjectURL(new Blob(['private fixture'],{type:'video/mp4'})));reply.postMessage(true);return;}
      if(data.stats){reply.postMessage({fullReads,grants});return;}
      if(data.prepare||data.resume){grants++;return;}
      if(data.readRail){reply.postMessage(null);return;}
      if(data.clear){files.clear();return;}if(data.end)return;
      if(data.key==='full')fullReads++;
      const url=files.get(data.key);
      reply.postMessage(url&&(data.key!=='prefix'||data.previewOnly)?{url,generation:'generation',mime:'video/mp4'}:null);
    };`;
  const authorization=`self.hauauGalleryAuthorization=()=>({end(){},resume(key,generation,send,neighbor,ownerHint){
    send(key==='denied'?null:{granted:true,neighbor,ownerHint},'current-source');
  }});`;
  const server=http.createServer(async(req,res)=>{
    const url=new URL(req.url,'http://localhost');
    if(url.pathname==='/result'){
      let raw='';for await(const chunk of req)raw+=chunk;
      res.writeHead(204).end();if(raw==='ok')done.resolve();else done.reject(Error(raw));return;
    }
    if(url.pathname==='/private-gallery-cache.js'){
      res.writeHead(200,{'Content-Type':'text/javascript'}).end(url.searchParams.get('v')==='11'?source:predecessor);return;
    }
    if(url.pathname==='/private-gallery-authorization.js'){
      imports.push(url.searchParams.get('v'));
      res.writeHead(200,{'Content-Type':'text/javascript'}).end(authorization);return;
    }
    res.writeHead(200,{'Content-Type':'text/html'});
    if(url.pathname==='/current')return res.end('<script type="application/json" id="hauau-firebase-release">{"options":{"projectId":"demo"},"sdk":"1.0.0"}</script>'+
      '<script>window.hauauAvatarViewer=()=>JSON.stringify({project:"demo",uid:"owner",login:7});</script>'+
      '<script src="/private-gallery-cache.js?v=11"></script><script>('+verify.toString()+')().then(()=>parent.postMessage("ok",location.origin),e=>parent.postMessage(e.message,location.origin));</script>');
    res.end('<body><script>'+ask.toString()+';('+drive.toString()+')().then(()=> "ok",e=>e.message).then(body=>fetch("/result",{method:"POST",body}));</script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'hauau-private-worker-upgrade-'));
  const chrome=spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless','--disable-extensions',
    '--no-first-run','--disable-background-networking','--user-data-dir='+dir,'http://127.0.0.1:'+server.address().port],{stdio:'ignore'});
  const exit=new Promise(resolve=>chrome.once('exit',resolve));chrome.once('error',done.reject);
  const timer=setTimeout(()=>done.reject(Error('No browser migration result; imports '+JSON.stringify(imports))),17000);
  t.after(async()=>{clearTimeout(timer);if(chrome.exitCode===null&&chrome.signalCode===null)chrome.kill();
    await exit;server.close();await fs.promises.rm(dir,{recursive:true,force:true,maxRetries:3});});
  await done.promise;
  assert.ok(imports.length&&imports.every(version=>version==='8'));
});

test('a list-selected playable prefix supplies only the authorized reload frame before the full file arrives', () => {
  let authorize, url = 0;
  const self = {hauauGalleryAuthorization:() => ({end(){},resume(key,generation,send) {
    assert.equal(key,'selected'); assert.equal(generation,'g1'); authorize = send;
  }})};
  class SizedBlob { constructor([bytes]) { this.size = bytes.byteLength; } }
  vm.runInNewContext(source,{self,Blob:SizedBlob,URL:{createObjectURL:()=>'blob:'+ ++url,revokeObjectURL(){}}});
  const answers = [];
  const port = {postMessage: value => answers.push(value)};
  self.onconnect({ports:[port]});
  const send = data => {
    let reply;
    port.onmessage({data,ports:[{postMessage:value => reply = value}]});
    return reply;
  };
  const file = {key:'selected',generation:'g1',mime:'video/mp4'};
  const prefix = send({...file,bytes:new Uint8Array(2),previewOnly:true});
  assert.equal(send({...file,bytes:{byteLength:51*1024*1024}}),null);
  assert.equal(send({...file,generation:'other',previewOnly:true}),null);
  assert.equal(send({...file,previewOnly:true}).url,prefix.url);
  assert.equal(send({key:file.key}),null);
  send({prepare:{}});
  send({resume:file});
  assert.equal(answers.length,0);
  authorize({state:'granted'});
  assert.equal(answers.pop().url,prefix.url);
  send({resume:file});
  const full = send({...file,bytes:new Uint8Array(4)});
  authorize({state:'granted'});
  assert.equal(answers.pop().url,full.url);
  assert.notEqual(full.url,prefix.url);
  assert.equal(send({key:file.key}).url,full.url);
  send({resume:file});
  authorize(null);
  assert.equal(answers.pop().stop,true);
  send({resume:file});
  const secondPort = {};
  self.onconnect({ports:[secondPort]});
  secondPort.onmessage({data:{clear:true},ports:[]});
  secondPort.onmessage({data:{...file,bytes:new Uint8Array(4)},ports:[{postMessage(){}}]});
  authorize({state:'granted'});
  assert.equal(answers.pop().stop,true,'clearing another port invalidates a late grant even for the same generation');
  send({clear:true});
  send({resume:file});
  assert.equal(answers.pop().stop,true);
});

test('a late gallery grant cannot publish after a block, a login change or a new request', async () => {
  const self = {};
  const memberListeners = new Set(), revisionListeners = new Set(), authListeners = new Set(), pending = [];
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
    const listeners = path === 'avatarMembers' ? memberListeners : revisionListeners;
    listeners.add(fn);
    return () => listeners.delete(fn);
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

  const flush = () => new Promise(resolve => setImmediate(resolve));
  const snapshot = (listeners,data) => {
    for (const fn of listeners) fn({data:()=>data, metadata:{fromCache:false,hasPendingWrites:false}});
  };
  for (const change of ['password','block','protected','source']) {
    const finish = await begin();
    snapshot(memberListeners,{});
    snapshot(revisionListeners,{revision:'v'});
    const result = change === 'protected' ? granted : {...granted,passwordless:true,isOwner:false};
    await finish(result);
    if (change === 'protected') {
      assert.deepEqual(output.splice(0),[null], 'no server passwordless grant or membership');
      continue;
    }
    assert.deepEqual(output.splice(0),[result], 'read without joining');
    snapshot(memberListeners,{following:false});
    assert.deepEqual(output,[]);
    if (change === 'source') snapshot(revisionListeners,{revision:'v',sourceRevision:'removed-file'});
    else if (change === 'password') snapshot(revisionListeners,{revision:'new-password'});
    else snapshot(memberListeners,{blocked:true});
    assert.deepEqual(output.splice(0),[null]);
  }
  for (const order of ['grant first','source changed during RPC','snapshots first']) {
    const checked = guard.resume('photo','1',(profile,revision)=>output.push([profile,revision]),true);
    await flush();
    assert.equal(pending.length,1,'gallery check starts concurrently with both watches');
    const reply = pending.shift();
    if (order === 'grant first') {
      reply({data:granted});
      await checked;
      assert.deepEqual(output,[]);
    }
    snapshot(memberListeners,{joined:true,version:'v'});
    assert.deepEqual(output,[],'one confirmed listener is not enough');
    snapshot(revisionListeners,{revision:'v',sourceRevision:{seconds:4,nanoseconds:17}});
    if (order !== 'grant first') {
      assert.deepEqual(output,[],'both listeners still need the exact gallery grant');
      if (order === 'source changed during RPC') snapshot(revisionListeners,{revision:'v',sourceRevision:{seconds:4,nanoseconds:18}});
      reply({data:granted});
      await checked;
    }
    assert.deepEqual(output.splice(0),order === 'source changed during RPC' ? [[null,undefined]] : [[granted,'4.17']]);
  }
  auth.currentUser = null;
  for (const notify of authListeners) notify(null);
  assert.deepEqual(output,[[null,undefined]]);
});

for (const fallback of ['worker failed','foreground file presented']) {
  test('a pending private Home reload drops late replies once ' + fallback, async () => {
    const account = JSON.stringify({project:'demo',uid:'owner',login:7});
    const scope = JSON.stringify(['demo','owner',7,'private','v1']);
    const values = new Map([
      ['hauau.privateGallery.connection.v1', JSON.stringify({scope,name:'worker',protocol:4})],
      ['hauau.privateGallery.reload.v1', JSON.stringify({scope,name:'worker',key:'photo',generation:'g1',
        hash:'#/home',at:Date.now(),layout:{bottom:64},labels:{},video:false})]
    ]);
    let worker, revealed=0;
    const window = {addEventListener(){},hauauAvatarViewer:()=>account,privateHomeAvatar:()=>'private',
      hauauHeroMedia:{reveal(){revealed++;}}};
    const storage = {getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
    class SharedWorker {
      constructor(url){if (new URL(url).searchParams.get('v')==='11') worker=this;this.port={postMessage(){},close(){}};}
    }
    const document = {baseURI:'https://demo.test/',readyState:'complete',
      getElementById:()=>({textContent:'{"options":{"projectId":"demo"}}'}),head:{append(){}},
      createElement:()=>({}),fonts:{load:async()=>{}}};
    const context = vm.createContext({window,document,URL,SharedWorker,MessageChannel,AbortController,
      sessionStorage:storage,localStorage:storage,navigator:{onLine:true},location:{hash:'#/home',origin:'https://demo.test'},
      performance:{getEntriesByType:()=>[{type:'reload'}]},setTimeout,clearTimeout});
    vm.runInContext(source,context);
    vm.runInContext(fs.readFileSync(require.resolve('../web/private-gallery-start.js'),'utf8'),context);
    assert.equal(window.hauauPrivateGalleryStart.pending,true);
    context.location.hash = '#/feed/private?view=owner&from=favorites';
    window.hauauPrivateGalleryStart.dismiss('private',true);
    assert.equal(window.hauauPrivateGalleryStart.pending,true,'the background Home cannot dismiss the active detail');
    context.location.hash = '#/home';
    window.hauauPrivateGalleryStart.dismiss('other');
    assert.equal(window.hauauPrivateGalleryStart.pending,true);
    if (fallback === 'worker failed') worker.onerror();
    else window.hauauPrivateGalleryStart.dismiss('private');
    assert.equal(window.hauauPrivateGalleryStart.pending,false);
    assert.equal(revealed,1);
    await worker.port.onmessage({data:{url:'blob:old',profile:{isOwner:true}}});
    assert.equal(revealed,1);
  });
}

test('a late verified private file paints the role-appropriate rail for owners and visitors', async () => {
  const script = fs.readFileSync(require.resolve('../web/private-gallery-start.js'), 'utf8');
  const scope = JSON.stringify(['demo','owner',7,'avatar','v1']);
  for (const {firstConfirmation,frameDelay, isOwner,ownerFrame=false,home=false,favorite=true,passwordless=false,video=false,paused=false,withdrawPortrait=false,portraitMode,oldGrant,handoff,preferPhoto=false,parsing=false} of [
    {isOwner:true,ownerFrame:true}, {isOwner:true,parsing:true,video:true}, {isOwner:true}, {isOwner:false}, {isOwner:true,withdrawPortrait:true},
    {isOwner:true,parsing:true,video:true,portraitMode:'firstFrame'},
    {home:true,isOwner:true,video:true,firstConfirmation:true},
    {home:true,isOwner:true,video:true,frameDelay:'wait'}, {home:true,isOwner:true,video:true,frameDelay:'revoked'},
    {home:true,isOwner:true,favorite:false}, {home:true,isOwner:true,favorite:false,video:true},
    {home:true,isOwner:true,favorite:false,video:true,paused:true},
    {home:true,isOwner:true,portraitMode:'confirmed'}, {home:true,isOwner:true,portraitMode:'removed'},
    {home:true,isOwner:true,portraitMode:'miss'}, {isOwner:true,portraitMode:'availableLater'}, {home:true,isOwner:false,portraitMode:'confirmed'},
    {home:true,isOwner:true,portraitMode:'late'}, {home:true,isOwner:true,portraitMode:'homeReader'},
    ...['same','source changed','cover changed','missing source','login changed','role changed'].map(oldGrant =>
      ({home:true,isOwner:oldGrant !== 'role changed',video:true,oldGrant})),
    {home:true,isOwner:false}, {home:true,isOwner:false,favorite:false},
    {home:true,isOwner:false,favorite:false,passwordless:true},
    {isOwner:false,favorite:false}, {isOwner:false,favorite:false,passwordless:true},
    {isOwner:true,video:true,handoff:'photos'}, {isOwner:true,ownerFrame:true,video:true,handoff:'photos'},
    {isOwner:false,home:true,handoff:'video'}, {isOwner:true,video:true,handoff:'new grant'},
    {isOwner:true,ownerFrame:true,video:true,handoff:'reload',preferPhoto:true},
  ]) {
    const firstFrame = portraitMode === 'firstFrame';
    const hash = home ? '#/home' : isOwner && (handoff || firstFrame) ? '#/feed/avatar?view=owner&from=favorites' :
      isOwner ? '#/feed/avatar?view=owner' : favorite ? '#/feed/avatar?from=favorites' : '#/feed/avatar';
    const saved = {scope,hash,at:Date.now(),layout:{bottom:64},labels:{icons:{favorite:0xe838,selected:0xe838}},key:video?'clip':'photo',video,generation:'1'};
    const delegateOwner = ownerFrame && !handoff;
    const showGallery = !delegateOwner && !preferPhoto && (!home || isOwner || favorite || passwordless);
    const timers = [];
    let decodedFrames = 0, portraitReads = 0, digestReads = 0, allowedPortrait = !['late','homeReader'].includes(portraitMode);
    const portraitImage = {dataset:{},removeAttribute(name){delete this[name];}};
    const thumbnail = 'data:image/webp;base64,AA==', digest = 'a'.repeat(64), photo = 'b'.repeat(64);
    if (oldGrant) allowedPortrait = false;
    const revisionProvided = portraitMode && !['late','homeReader'].includes(portraitMode);
    let resolvePortrait;
    const canonicalPortrait = 'https://example.test/owner-portrait.webp';
    let grant, mountedInOwner = false, mountedInGallery = false, caption, railVisible = false;
    const events = {}, historyEvents = {};
    let pressTool, handoffEvent=0, claimedScope, mode=preferPhoto ? 'photo' : null;
    let pausedOnLeave = false, warmOwner = false;
    const medium = {style:{}, addEventListener(){}, remove(){}, decode:async()=>{},
      readyState:2, paused, seeking:false, play:async()=>{if(paused)throw Error('autoplay unavailable');}, pause(){pausedOnLeave=true;},
      closest:()=>mountedInOwner ? ownerShell : null};
    const timeline = {};
    const panel = {hidden:true,querySelector:selector=>selector==='[data-shortcut=timeline]' ? timeline :
      {replaceWith:el=>assert.equal(el,medium)}};
    const existingCard = home || !isOwner;
    const delayedHome = home && !!frameDelay;
    const ownerShell = {id:'home-start',get isConnected(){return existingCard || mountedInGallery;},style:{},dataset:home ? {privateHomeStart:"avatar"} : {},append(){}, remove(){mountedInGallery=false;},setAttribute(){},
      dispatchEvent(event){assert.equal(event.type,'hauau-avatar-handoff');handoffEvent++;},
      querySelector:selector=>selector==='[data-guest-preview]' ? panel : {}};
    const window = {
      addEventListener(name,fn){events[name]=fn;},
      navigation:{addEventListener(name,fn){historyEvents[name]=fn;}},
      privateHomeAvatar:()=>location.hash === '#/home' ? 'avatar' : null,
      hauauAvatarViewer:()=>JSON.stringify({project:'demo',uid:'owner',login:7}),
      hauauOwnedFavoriteRows(project,uid,login,id) {
        assert.deepEqual([project,uid,login,id],['demo','owner',7,'avatar']);
        assert.equal(isOwner,true);
        return JSON.stringify(allowedPortrait ? [{id,userId:uid,isPublic:false,avatarImageUrl:canonicalPortrait}] : []);
      },
      hauauCachedOwnerPortrait(owner,revision) {
        assert.deepEqual([owner.project,owner.uid,owner.login],['demo','owner',7]);
        assert.ok(revision === null || revision === digest);
        digestReads++;
        return revision && portraitMode !== 'miss' && (portraitMode !== 'availableLater' || digestReads > 1) ? thumbnail : null;
      },
      hauauPrepareOwnerPortrait(owner,id,url,valid,cachedOnly) {
        assert.equal(owner.uid,'owner');
        assert.equal(id,'avatar');
        assert.equal(url,canonicalPortrait);
        assert.equal(valid(),true);
        assert.equal(cachedOnly,true);
        portraitReads++;
        return new Promise(resolve=>{resolvePortrait=resolve;});
      },
      hauauPrivateGalleryConnection:{resume(_scope,_name,_key,_generation,receive,waitForSource){
        if (oldGrant) assert.equal(waitForSource,oldGrant !== 'login changed');
        grant=receive;return true;
      },end(){warmOwner=false;},owns:current=>current===scope,warmOwner(current){assert.equal(current,scope);warmOwner=true;}},
      hauauOwnerPhoto:{usePrivateFavorite(s){claimedScope=s;},storageSurface(_scope,el){
        assert.equal(el,medium);
        if (!delegateOwner) return null;
        mountedInOwner=true;
        return adopted => {mountedInOwner=false;return adopted ? 'photos' : null;};
      }},
      hauauFeedControls:({onTool,portrait})=>{pressTool=onTool;return {drawToolbar(){},drawCaption(_,row){caption=row.firstName;},
        drawRail(target,row,id,member,state) {
          railVisible = true;
          portrait(portraitImage,row.avatarImageUrl);
          assert.equal(target,panel);
          assert.equal(id,'avatar');
          assert.equal(member,true);
          assert.notEqual(state.discussionReadOnly,true);
          assert.equal(state.favoriteSelected,favorite);
          assert.equal(state.heartKnown,true);
          assert.equal(state.liked,false);
          assert.equal(state.hearts,0);
          assert.equal(state.count,2);
        }};},
    };
    const document = {readyState:parsing?'loading':'complete',addEventListener(){},head:{append(){}},
      fonts:{load(){throw Error('the shared card must render without a private font wait');}},
      body:{append:node=>{assert.equal(existingCard,false,'the existing feed card must be reused');assert.equal(node.id,'home-start');mountedInGallery=true;}},
      getElementById:id=>id==='home-start' ? (existingCard || mountedInGallery ? ownerShell : null) : id==='hauau-firebase-release' ? {textContent:'{"options":{"projectId":"demo"}}'} :
        {content:{cloneNode:()=>({})}},
      createElement:tag=>tag===(video?'video':'img') ? medium : tag==='div' ? ownerShell : {setAttribute(){}},
    };
    const location = {origin:'https://example.test',hash};
    let finishBitmap;
    const bitmap = async el => {
      assert.equal(el,medium);
      if (frameDelay) await new Promise(resolve => {finishBitmap=resolve;});
      return {close(){decodedFrames++;}};
    };
    vm.runInNewContext(fs.readFileSync(require.resolve('../web/guest-discovery-start.js'),'utf8'),
      {window,document:{getElementById:()=>null},createImageBitmap:bitmap});
    let firstPicture;
    window.hauauHeroMedia = {reveal(){
      if (firstFrame && !panel.hidden && !firstPicture) firstPicture = {src:portraitImage.src,hidden:portraitImage.hidden};
      if (existingCard && !panel.hidden && ownerShell.dataset.galleryAvatar === 'avatar' && !removed) mountedInGallery=true;
    }};
    let removed = false;
    ownerShell.remove = () => {removed=true;mountedInGallery=false;};
    const localStorage = {getItem:()=>null};
    if (firstFrame) {
      // Run the deployed reader in parser order. No deferred list, owner rows,
      // manual refresh or second paint can supply the image for this assertion.
      delete window.hauauCachedOwnerPortrait;
      delete window.hauauOwnedFavoriteRows;
      delete window.hauauPrepareOwnerPortrait;
      const html = fs.readFileSync(require.resolve('../web/index.html'),'utf8');
      const head = html.slice(0,html.indexOf('<script src="private-gallery-start.js'));
      const reader = head.match(/<script id="hauau-owner-portrait-cache">([\s\S]*?)<\/script>/);
      localStorage.getItem = key => {
        assert.equal(key,'owner.portrait.v1.["demo","owner",7].'+digest);
        digestReads++;
        return thumbnail;
      };
      if (reader) vm.runInNewContext(reader[1],{window,localStorage});
    }
    vm.runInNewContext(script,{window,document,URL,URLSearchParams,Event,AbortController,SharedWorker:class {},
      sessionStorage:{getItem:key=>{
        if (oldGrant && key === 'hauau.privateGallery.ownerPortrait.v1') return JSON.stringify({
          scope:oldGrant === 'login changed' ? JSON.stringify(['demo','owner',8,'avatar','v1']) : scope,
          source:'4.17',cover:photo,revision:digest
        });
        if (key==='private.mode.'+scope) return mode;
        if (key==='hauau.privateGallery.reload.v1') return video ? null : JSON.stringify(saved);
        if (video && key==='hauau.privateGallery.connection.v1') return JSON.stringify({
          scope,name:'worker',key:saved.key,generation:saved.generation,homeFile:saved
        });
        return null;
      },removeItem(){},setItem(key,value){if(key==='private.mode.'+scope)mode=value;}},
      createImageBitmap:async el=>{assert.equal(el,medium);return {close(){decodedFrames++;}};},
      localStorage,navigator:{onLine:true},location,
      performance:{getEntriesByType:()=>[{type:'reload'}],mark(){}},setTimeout:fn=>timers.push(fn)});
    for (const fn of timers) fn();
    assert.equal(window.hauauPrivateGalleryStart.pending,true);
    let frameFinished = false;
    if (delayedHome) {
      window.hauauPrivateGalleryStart.homeFrame.then(()=>{frameFinished=true;});
      assert.equal(ownerShell.isConnected,true);
    }
    if (isOwner && handoff) assert.equal(claimedScope,scope);
    assert.equal(mountedInOwner || mountedInGallery,false);
    if (firstFrame) assert.equal(digestReads,0,'no portrait read before the current grant');
    const firstGrant = {url:'blob:confirmed-file',...(firstConfirmation && {homeCheck:'confirmed'}),rail:{liked:false,hearts:0,count:2},
      sourceRevision:oldGrant === 'missing source' ? undefined : oldGrant === 'source changed' ? '4.18' : '4.17',
      profile:{isOwner,favorite,passwordless,...(revisionProvided && {ownerPortraitRevision:portraitMode === 'removed' ? null : digest}),
        name:'Mein Avatar',media:oldGrant ? [{type:'image',key:oldGrant === 'cover changed' ? 'new' : photo},{type:'video'}] :
          handoff ? [{type:'video'},{type:'image'}] : [{type:video?'video':'image'}]}};
    grant(firstGrant);
    await new Promise(resolve=>setImmediate(resolve));
    if (firstConfirmation) {
      assert.equal(decodedFrames,1,'confirmed can be the first file reply after a legacy rail import');
      grant(firstGrant);
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(decodedFrames,1,'confirmation of the same file retains its decoder');
    }
    if (frameDelay) {
      assert.equal(caption,'Mein Avatar','the granted row mounts in the same Home card before video decode');
      assert.equal(panel.hidden,true);
      assert.equal(window.hauauPrivateGalleryStart.pending,true);
      assert.equal(frameFinished,false,'the original decoder is still preparing its first frame');
      if (frameDelay === 'revoked') {
        grant({stop:true});
        await Promise.resolve();
        assert.equal(frameFinished,true,'withdrawal immediately releases startup');
      }
      finishBitmap();
      await new Promise(resolve=>setImmediate(resolve));
      if (frameDelay === 'revoked') {
        assert.equal(mountedInGallery,false);
        assert.equal(panel.hidden,true,'the late decoded frame cannot display a revoked card');
        continue;
      }
    }
    if (parsing) {
      assert.equal(mountedInGallery,false,'the card markup is not yet available');
      window.hauauPrivateGalleryStart.shellReady();
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(document.readyState,'loading','unrelated deferred scripts need not have run');
    }
    if (delayedHome) assert.equal(frameFinished,true,'presenting the selected file releases Home');
    assert.equal(mountedInOwner,delegateOwner);
    assert.equal(mountedInGallery,showGallery);
    assert.equal(railVisible,showGallery);
    assert.equal(decodedFrames,video && !preferPhoto && (delegateOwner || showGallery) ? 1 : 0);
    if (firstFrame) {
      assert.deepEqual(firstPicture,{src:thumbnail,hidden:false},'first presentation of the favorite video includes its portrait');
      assert.equal(digestReads,1);
      grant({stop:true});
      assert.equal(mountedInGallery,false);
      continue;
    }
    if (oldGrant) {
      assert.equal(portraitReads,0);
      assert.equal(portraitImage.src,oldGrant === 'same' ? thumbnail : undefined,oldGrant);
      assert.equal(digestReads,oldGrant === 'same' ? 1 : 0);
      grant({stop:true});
      assert.equal(mountedInGallery,false);
      continue;
    }
    assert.equal(portraitReads,showGallery && isOwner && !portraitMode ? 1 : 0);
    assert.equal(digestReads,showGallery && isOwner && revisionProvided ? 1 : 0);
    if (portraitMode === 'homeReader') {
      const publish = window.hauauPrivateGalleryStart.ownerHomePortrait, viewer = window.hauauAvatarViewer();
      publish(JSON.stringify({project:'demo',uid:'owner',login:6}),'avatar',digest,false);
      publish(viewer,'another',digest,false);
      publish(viewer,'avatar',null,true);
      assert.equal(digestReads,0);
      publish(viewer,'avatar',digest,false);
      assert.equal(portraitImage.src,thumbnail);
      assert.equal(portraitImage.hidden,false);
      publish(viewer,'avatar',null,true);
      assert.equal(portraitImage.src,undefined,'an uncertain owner snapshot clears its confirmed photo');
      publish(viewer,'avatar',digest,false);
      assert.equal(portraitImage.src,thumbnail);
      publish(viewer,'avatar',null,false);
      assert.equal(portraitImage.src,undefined,'removed or reclassified source avatar');
      grant({stop:true});
      publish(viewer,'avatar',digest,false);
      assert.equal(portraitImage.src,undefined,'late owner reply cannot revive a revoked card');
      continue;
    }
    if (showGallery && portraitMode === 'availableLater') {
      assert.equal(portraitImage.hidden,true);
      window.hauauPrivateGalleryStart.refreshOwnerPortrait();
      assert.equal(portraitImage.src,thumbnail,'the same authorized revision is retried when the cache becomes available');
      assert.equal(portraitImage.hidden,false);
      grant({stop:true});
      continue;
    }
    if (showGallery && revisionProvided) {
      assert.equal(portraitImage.hidden,!isOwner || portraitMode !== 'confirmed');
      assert.equal(portraitImage.src,isOwner && portraitMode === 'confirmed' ? thumbnail : undefined);
      grant({stop:true});
      assert.equal(mountedInGallery,false,'revocation removes the complete private frame immediately');
      continue;
    }
    if (showGallery) {
      assert.equal(portraitImage.hidden,true);
      if (portraitMode === 'late') {
        allowedPortrait = true;
        events['hauau-avatar-viewer']();
        window.hauauPrivateGalleryStart.refreshOwnerPortrait();
        assert.equal(portraitReads,1,'an existing authenticated row is adopted once');
      }
      if (withdrawPortrait) allowedPortrait = false;
      resolvePortrait?.('data:image/webp;base64,AA==');
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(portraitImage.hidden,!isOwner || withdrawPortrait);
      assert.equal(portraitImage.src,isOwner && !withdrawPortrait ? 'data:image/webp;base64,AA==' : undefined);
      if (portraitMode === 'late') {
        allowedPortrait = false;
        window.hauauPrivateGalleryStart.refreshOwnerPortrait();
        assert.equal(portraitImage.hidden,true,'the live owner reader withdrew the row');
        assert.equal(portraitImage.src,undefined);
      }
    }
    if (showGallery) {
      assert.equal(caption,'Mein Avatar');
      assert.notEqual(timeline.disabled,true);
    }
    assert.equal(window.hauauPrivateGalleryStart.pending,false);
    if (handoff && !preferPhoto) {
      // Flutter can present its own authorized image or video, without ever
      // mounting the old DOM element. The clicked toolbar action still belongs
      // to that route and live grant exactly once.
      const start=window.hauauPrivateGalleryStart;
      pressTool(handoff==='new grant' ? 'photos' : handoff);
      assert.equal(mode,handoff==='video' ? 'video' : 'photo');
      assert.equal(start.finishForeground(JSON.stringify(['demo','owner',7,'other','v1'])),'');
      assert.ok(mountedInOwner || mountedInGallery);
      const selectedScope=handoff==='new grant' ? JSON.stringify(['demo','owner',7,'avatar','v2']) : scope;
      assert.equal(start.finishForeground(selectedScope),handoff==='new grant' ? '' : handoff);
      assert.equal(warmOwner,isOwner && handoff!=='new grant',
        'only the same confirmed owner keeps the file watchers after Flutter takes over');
      assert.equal(mountedInOwner || mountedInGallery,false);
      assert.equal(handoffEvent,handoff!=='new grant' ? 1 : 0);
      assert.equal(start.finishForeground(selectedScope),'');
      if (video) assert.equal(pausedOnLeave,true);
      location.hash = '#/favorites';
      historyEvents.currententrychange();
      assert.equal(warmOwner,false,'the retained owner listeners end when Flutter leaves this card');
    } else if (showGallery || delegateOwner) {
      // Flutter's pushState/replaceState does not emit hashchange. Also
      // exercise the shared footer fallback in browsers without Navigation API.
      if (home) {
        location.hash = '#/avatar-list';
        historyEvents.currententrychange();
      } else {
        events['hauau-start-tab']();
        location.hash = '#/favorites';
      }
      assert.equal(mountedInOwner || mountedInGallery,false);
      if (video) assert.equal(pausedOnLeave,true);
      assert.equal(warmOwner,false,'leaving the avatar releases the startup owner watches');
      grant({url:'blob:late',profile:{isOwner,favorite,name:'Late',media:[]}});
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(mountedInOwner || mountedInGallery,false);
    }
    grant({stop:true});
    assert.equal(window.hauauPrivateGalleryStart.pending,false);
  }
});
