const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('Home video ranges stay local and stop when the supplying window releases the file', async () => {
  const handlers = {}, scope = 'https://demo.test/';
  let available = true;
  const client = {type:'window',postMessage(message,[port]) {
    assert.equal(message.type,'home-local-video');
    port.postMessage(available ? new Blob(['abcdef'],{type:'video/mp4'}) : null);
    port.close();
  }};
  const self = {registration:{scope},clients:{get:async id=>id==='active'?client:null},
    addEventListener:(name,fn)=>{handlers[name]=fn;}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/hero-media-worker.js'),'utf8'),
    {self,URL,Blob,Response,MessageChannel,setTimeout,clearTimeout,fetch:()=>assert.fail('no network')});
  function read(clientId='active',range='bytes=0-1') {
    let response;
    handlers.fetch({clientId,request:{url:scope+'home-local-video/11111111-2222-4333-8444-555555555555',
      method:'GET',destination:'video',headers:new Headers({range})},respondWith:p=>{response=p;}});
    return response;
  }
  const first = await read();
  assert.equal(first.status,206);
  assert.equal(first.headers.get('cache-control'),'private, no-store');
  assert.equal(first.headers.get('content-range'),'bytes 0-1/6');
  assert.equal(await first.text(),'ab');
  assert.equal(await (await read('active','bytes=-2')).text(),'ef');
  assert.equal((await read('other')).status,404);
  available = false;
  assert.equal((await read()).status,404);
});

test('only supported desktop engines can prepare a unique guest reload', async () => {
  const handlers = {};
  const scope = 'https://demo.test/';
  const browser = {mobile:false,brands:[{brand:'Google Chrome'}]};
  let probes = 0, requests = 0;
  const guest = {id:'guest',url:scope+'#/explore',frameType:'top-level',focused:true,visibilityState:'visible',
    postMessage(data,[port]) {
      assert.equal(data.type,'guest-reload');
      assert.equal(data.requireReload,probes===3);
      assert.equal(data.restore,probes===0);
      assert.equal(data.context,probes===0?undefined:'visit');
      probes++;
      port.postMessage(null);
      port.close();
    }};
  const clients = [guest];
  const self = {registration:{scope},navigator:{userAgentData:browser},clients:{matchAll:async()=>clients},
    addEventListener:(name,fn)=>{handlers[name]=fn;}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/hero-media-worker.js'),'utf8'), {
    self, URL, Blob, MessageChannel, AbortController, setTimeout, clearTimeout,
    fetch:async()=>{requests++;return 'original document';}
  });
  function navigate(options) {
    let response;
    handlers.fetch({request:{mode:'navigate',url:scope,isReloadNavigation:true,destination:'document',...options},
      respondWith:value=>{response=value;}});
    return response;
  }
  assert.equal(navigate({destination:'iframe'}),undefined);
  assert.equal(navigate({isReloadNavigation:false}),undefined);
  browser.mobile=true;
  assert.equal(navigate(),undefined);
  browser.mobile=false;
  browser.brands=[{brand:'Chromium'}];
  assert.equal(navigate(),undefined);
  self.navigator.userAgentData=undefined;
  assert.equal(navigate(),undefined);
  self.navigator.userAgentData={mobile:false,brands:[{brand:'Google Chrome'}]};
  clients.push({id:'other',frameType:'top-level'});
  assert.equal(await navigate(),'original document');
  assert.equal(probes,0);
  clients.pop();
  guest.url=scope+'#/home';
  assert.equal(await navigate(),'original document');
  guest.url=scope+'#/explore';
  guest.focused=false;
  assert.equal(await navigate(),'original document');
  assert.equal(probes,0);
  guest.focused=true;
  // The first manual reload after worker suspension has no hero-watch.
  assert.equal(await navigate(),'original document');
  assert.equal(probes,1);
  handlers.message({source:guest,data:{type:'hero-watch',owner:'guest//1/A',bucket:'demo',context:'visit',
    url:'https://firebasestorage.googleapis.com/v0/b/demo/o/hero'}});
  assert.equal(await navigate(),'original document');
  assert.equal(probes,2);
  assert.equal(requests,5);
  self.navigator.userAgentData={mobile:false,brands:[{brand:'Opera'}]};
  assert.equal(navigate({isReloadNavigation:false}),undefined);
  assert.equal(await navigate(),'original document');
  assert.equal(probes,3);
  self.navigator.userAgentData.mobile=true;
  assert.equal(navigate(),undefined);
  const safari='Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15';
  self.navigator={userAgent:safari};
  assert.equal(await navigate({isReloadNavigation:undefined}),'original document');
  assert.equal(probes,4);
  self.navigator.userAgent+=' Mobile/15';
  assert.equal(navigate(),undefined);

  // The unbranded Mac engine requires a registered public video as well
  // as a real top-level reload. Never guess after a worker restart.
  self.navigator={userAgentData:{platform:'macOS',mobile:false,brands:[{brand:'Chromium'}]}};
  assert.equal(navigate({isReloadNavigation:false}),undefined);
  self.navigator.userAgentData.mobile=true;
  assert.equal(navigate(),undefined);
  self.navigator.userAgentData.mobile=false;
  assert.equal(await navigate(),'original document');
  assert.equal(probes,5);
  clients[0]={...guest,id:'different'};
  assert.equal(await navigate(),'original document');
  assert.equal(probes,5);
  handlers.message({source:guest,data:{type:'hero-watch'}});
  assert.equal(navigate(),undefined);

  // Signed-in Home also has a guest// prefix, but no guest-reload listener.
  const messages=[];
  clients[0]={...guest,url:scope,postMessage(data,[port]) {
    messages.push(data.type);
    port.postMessage(null);
    port.close();
  }};
  handlers.message({source:clients[0],data:{type:'hero-watch',owner:'guest//home/1/A',bucket:'demo',context:'visit',
    url:'https://firebasestorage.googleapis.com/v0/b/demo/o/hero'}});
  self.navigator={userAgent:safari};
  assert.equal(await navigate({isReloadNavigation:undefined}),'original document');
  assert.deepEqual(messages,[],'Safari Home must not wait for a guest reply');
  clients[0].url=scope+'#/home';
  for (const brand of ['Google Chrome','Opera']) {
    self.navigator={userAgentData:{mobile:false,brands:[{brand}]}};
    assert.equal(await navigate(),'original document');
    assert.deepEqual(messages,[],brand);
  }
  self.navigator={userAgentData:{platform:'macOS',mobile:false,brands:[{brand:'Chromium'}]}};
  assert.equal(navigate(),undefined);
  self.navigator={userAgent:'Mozilla/5.0 (Macintosh) Gecko/20100101 Firefox/145.0'};
  assert.equal(navigate(),undefined);
  assert.deepEqual(messages,[]);

  // The active Home page may have a public photo and no video URL.
  self.navigator={userAgentData:{platform:'macOS',mobile:false,brands:[{brand:'Chromium'}]}};
  handlers.message({source:clients[0],data:{type:'hero-watch',owner:'guest//home/1/A',
    bucket:'demo',context:'visit',homeReload:true}});
  assert.equal(navigate({isReloadNavigation:false}),undefined);
  assert.equal(await navigate(),'original document');
  assert.deepEqual(messages,['home-reload']);
  clients.push({id:'another',frameType:'top-level'});
  assert.equal(await navigate(),'original document');
  assert.deepEqual(messages,['home-reload']);
  handlers.message({source:clients[0],data:{type:'hero-watch'}});
  assert.equal(navigate(),undefined);
});

function homePhotoReload() {
  const handlers={},scope='https://demo.test/',messages=[];
  const client={id:'active',url:scope+'#/home',frameType:'top-level',focused:false,visibilityState:'visible',
    postMessage(data,[port]){messages.push([data.type,data.context,data.restore]);port.postMessage(null);port.close();}};
  const windows=[client];
  const self={registration:{scope},clients:{matchAll:async()=>windows},
    navigator:{userAgentData:{mobile:false,platform:'macOS',brands:[{brand:'Chromium'}]}},
    addEventListener:(name,fn)=>{handlers[name]=fn;}};
  const source=fs.readFileSync(require.resolve('../web/hero-media-worker.js'),'utf8');
  const startWorker=()=>vm.runInNewContext(source,{
    self,URL,Blob,MessageChannel,AbortController,setTimeout,clearTimeout,fetch:async()=> 'document'
  });
  startWorker();
  function reload(replacesClientId,real=true,signal){
    let response;
    handlers.fetch({request:{mode:'navigate',url:scope,isReloadNavigation:real,destination:'document',signal},
      replacesClientId,respondWith:p=>{response=p;}});
    return response;
  }
  return {scope,client,windows,messages,handlers,self,startWorker,reload};
}

test('after sleep only the exact outgoing visible Home tab can recover a Mac Chromium photo check',async()=>{
  const {scope,client,windows,messages,reload}=homePhotoReload();
  client.focused=true;
  await reload('');
  await reload('active',false);
  await reload('other');
  client.focused=false;
  client.visibilityState='hidden';
  await reload('active');
  client.visibilityState='visible';
  windows.push({...client,id:'other'});
  await reload('active');
  windows.pop();
  client.url=scope+'#/avatar-list';
  await reload('active');
  assert.deepEqual(messages,[]);
  client.url=scope+'#/home';
  assert.equal(await reload('active'),'document');
  assert.deepEqual(messages,[['home-reload',undefined,true]],'a visible embedded view can lack keyboard focus after a window switch');
  messages.length=0;
  client.focused=true;
  assert.equal(await reload('active'),'document');
  assert.deepEqual(messages,[['home-reload',undefined,true]]);
});

test('a live Home check keeps the old document through the first attempt, never through an abort',async()=>{
  await Promise.all(['active','cancel','silent'].map(async kind=>{
    const {client,reload}=homePhotoReload();
    const abort=new AbortController();
    let reply,done=false;
    client.postMessage=(data,[port])=>{
      reply=port;
      if(kind!=='silent')port.postMessage({type:'home-check',started:Date.now()});
    };
    const result=reload('active',true,abort.signal).then(value=>{done=true;return value;});
    try {
      await new Promise(resolve=>setTimeout(resolve,80));
      if(kind==='cancel')abort.abort();
      await new Promise(resolve=>setTimeout(resolve,510));
      assert.equal(done,kind==='silent'||kind==='cancel',kind);
      reply.postMessage(null);
      assert.equal(await result,'document');
    } finally {abort.abort();reply?.close();}
  }));
});

test('visible Home video can verify its own reload without keyboard focus',async()=>{
  for(const branded of [false,true]){
    const {self,client,messages,handlers,reload}=homePhotoReload();
    if(branded)self.navigator.userAgentData.brands.push({brand:'Google Chrome'});
    const watch={type:'hero-watch',bucket:'demo',owner:'guest//home/1/A',homeReload:true,context:'visit',
      url:'https://firebasestorage.googleapis.com/v0/b/demo/o/hero'};
    handlers.message({source:client,data:watch});
    await reload('active');
    await reload('');
    await reload('other');
    await reload('active',false);
    client.visibilityState='hidden';
    await reload('active');
    assert.deepEqual(messages,Array(2).fill(['home-reload','visit',false]));
  }
});

test('a branded Mac Chromium window keeps its Home photo preflight after losing focus',async()=>{
  for(const brand of ['Google Chrome','Opera']){
    const {scope,client,messages,self,handlers,windows,reload}=homePhotoReload();
    self.navigator.userAgentData.brands.push({brand});
    await reload('active');
    await reload('');
    await reload('other');
    assert.deepEqual(messages,[['home-reload',undefined,true]]);
    client.url=scope+'#/explore';
    client.focused=true;
    await reload('active');
    assert.deepEqual(messages.at(-1),['guest-reload',undefined,true]);
    client.url=scope+'#/home';
    client.focused=false;
    messages.length=0;
    const watch={type:'hero-watch',bucket:'demo',owner:'guest//home/1/A',homeReload:true,context:'visit'};
    handlers.message({source:client,data:watch});
    await reload('active');
    await reload('');
    await reload('other');
    await reload('active',false);
    windows.push({...client,id:'other'});
    await reload('active');
    windows.pop();
    client.visibilityState='hidden';
    await reload('active');
    assert.deepEqual(messages,Array(2).fill(['home-reload','visit',false]));
    client.visibilityState='visible';
    handlers.message({source:client,data:{...watch,url:'https://firebasestorage.googleapis.com/v0/b/demo/o/hero'}});
    await reload('active');
    assert.deepEqual(messages,Array(3).fill(['home-reload','visit',false]));
  }
});

test('a registered visible Mac Home photo survives repeated reloads without keyboard focus',async()=>{
  const {client,messages,handlers,reload}=homePhotoReload();
  const watch={type:'hero-watch',bucket:'demo',owner:'guest//home/1/A',homeReload:true,context:'visit'};
  handlers.message({source:client,data:watch});
  for (const id of ['active','',undefined,'active']) {
    assert.equal(await reload(id),'document');
  }
  assert.deepEqual(messages,Array(4).fill(['home-reload','visit',false]));
  messages.length=0;
  await reload('other');
  client.visibilityState='hidden';
  await reload('active');
  assert.deepEqual(messages,[],'no other tab or hidden view can request a check');
  client.visibilityState='visible';
  const url='https://firebasestorage.googleapis.com/v0/b/demo/o/hero';
  handlers.message({source:client,data:{...watch,url}});
  await reload('active');
  assert.deepEqual(messages,[['home-reload','visit',false]]);
  messages.length=0;
  handlers.message({source:client,data:{...watch,url,owner:'guest//1/A',homeReload:false}});
  await reload('active');
  assert.deepEqual(messages,[],'a guest cannot inherit the Home exception');
});

test('after worker sleep a real reload can reidentify its visible Home photo without a replacement id',async()=>{
  const {scope,client,messages,handlers,self,startWorker,reload}=homePhotoReload();
  const events={};
  const location={hash:'#/home',href:scope+'#/home'};
  const controller={scriptURL:scope+'hero-media-worker.js',postMessage:data=>handlers.message({source:client,data})};
  const document={baseURI:scope,hidden:false,addEventListener:(type,fn)=>{events[type]=fn;},
    getElementById:()=>({textContent:'{"options":{"storageBucket":"demo"}}'})};
  const listen=(type,fn)=>{events[type]=fn;};
  const window={addEventListener:listen,navigation:{addEventListener:listen}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/hero-media-start.js'),'utf8'),{
    window,document,URL,location,avatarPlayback:{macChromium:true},publicAvatarVisit:()=>'',
    navigator:{...self.navigator,onLine:true,serviceWorker:{controller,register:async()=>null,addEventListener(){}}},
    performance:{getEntriesByType:()=>[{type:'navigate'}]}
  });
  const owner='guest//home/1/A';
  window.hauauHeroMedia.watch(owner,null,()=>{},false,false,false,null,null,'visit');
  startWorker();
  const nav={navigationType:'reload',destination:{url:location.href}};
  events.navigate?.({...nav,navigationType:'push'});
  events.navigate?.({...nav,defaultPrevented:true});
  events.navigate?.({...nav,destination:{url:scope+'#/avatar-list'}});
  document.hidden=true;
  events.visibilitychange?.();
  events.navigate?.(nav);
  document.hidden=false;
  window.privateHomeAvatar=()=>'protected';
  events.visibilitychange?.();
  window.privateHomeAvatar=()=>null;
  location.hash='#/avatar-list';
  events.visibilitychange?.();
  location.hash='#/home';
  assert.equal(reload(),undefined,'no guessing after a restart');
  events.navigate?.(nav);
  assert.equal(await reload(),'document');
  assert.deepEqual(messages,[['home-reload','visit',false]]);
  startWorker();
  events.visibilitychange();
  assert.equal(await reload(),'document');
  // Changing windows can leave the embedded page visible throughout.
  startWorker();
  events.focus?.();
  assert.equal(await reload(),'document');
  assert.deepEqual(messages,Array(3).fill(['home-reload','visit',false]));
  window.hauauHeroMedia.watch(owner,null);
  events.visibilitychange();
  events.focus();
  events.navigate?.(nav);
  assert.equal(reload(),undefined,'a released selection cannot be revived');
  const url='https://firebasestorage.googleapis.com/v0/b/demo/o/hero';
  window.hauauHeroMedia.watch(owner,url,()=>{},false,false,false,null,null,'video');
  for (const notify of [events.focus,events.visibilitychange,()=>events.navigate(nav)]) {
    startWorker();
    notify();
    assert.equal(await reload(),'document');
    assert.deepEqual(messages.at(-1),['home-reload','video',false]);
  }
  assert.equal(messages.length,6);
});

function galleryHandoff() {
  const handlers={}, timers=new Map(), scope='https://demo.test/';
  const page=id=>({id,type:'window',frameType:'top-level',url:scope,
    postMessage(){assert.fail('the private file must only go to the supplied port');}});
  const owner=page('old'), next=page('new'), third=page('other');
  const clients=[owner,next,third];
  const self={registration:{scope},navigator:{userAgent:'Mozilla/5.0 (Macintosh) AppleWebKit/605 Version/26.0 Safari/605'},
    addEventListener(name,fn){handlers[name]=fn;},clients:{matchAll:async options=>{
      assert.equal(options.type,'window');
      return options.includeUncontrolled?[...clients,page('uncontrolled')]:clients;
    }}};
  const requests=[];
  let now=0;
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/hero-media-worker.js'),'utf8'),{
    self,URL,Blob,AbortController,performance:{now:()=>now},
    fetch:async request=>{requests.push(request);return 'original document';},
    setTimeout(fn,ms){timers.set(fn,ms);return fn;},
    clearTimeout(fn){timers.delete(fn);}
  });
  const login=JSON.stringify(['demo','owner',1000,'private','version']);
  const identity=JSON.stringify([login,'file','generation']),ticket='7510ae0c-a5c6-4d61-9a9c-f64f76dbe942';
  const blob=new Blob(['clip'],{type:'video/quicktime'});
  const rail={liked:false,hearts:0,count:1};
  function send(source,data,ports=[]) {
    const waits=[];
    handlers.message({source,data,ports,waitUntil:p=>waits.push(p)});
    return Promise.all(waits);
  }
  const park=(extra={},source=owner,ports=[])=>send(source,{type:'gallery-park',ticket,identity,blob,rail,...extra},ports);
  function navigate() {
    let response;
    handlers.fetch({request:{mode:'navigate',url:scope,destination:'document'},
      resultingClientId:next.id,replacesClientId:owner.id,respondWith:value=>{response=value;}});
    return response;
  }
  const forget=(source,extra={})=>send(source,{type:'gallery-forget',ticket,...extra});
  async function take(extra={},source=next) {
    const replies=[];
    await send(source,{type:'gallery-take',ticket,identity,...extra},[
      {postMessage:value=>replies.push(value),close(){}}
    ]);
    assert.equal(replies.length,1);
    return replies[0];
  }
  return {self,owner,next,third,clients,requests,navigate,send,park,forget,take,blob,rail,identity,ticket,timers,
    advance:ms=>{now+=ms;}};
}

test('a v12 gallery port closes at park without blocking navigation or forwarding a grant',async()=>{
  for (const invalid of [false,true]) {
    const h=galleryHandoff();
    let closed=0;
    const port={close(){closed++;},postMessage(){assert.fail('unexpected old-page check');}};
    const verified={profile:{state:'granted',isOwner:true},at:10000};
    const parked=h.park({verified,...(invalid?{ticket:'invalid'}:{})},h.owner,[port]);
    assert.equal(closed,1);
    assert.equal(await h.navigate(),'original document');
    assert.equal(h.requests.length,1);
    assert.deepEqual([...h.timers.values()],invalid?[]:[2500]);
    const file=await h.take({verified,ownerPath:'avatars/private/injected.mp4'});
    if (invalid) assert.equal(file,null);
    else {
      assert.equal(file.blob,h.blob);
      assert.deepEqual(Object.keys(file).sort(),['blob','identity','rail']);
    }
    await parked;
    assert.equal(h.timers.size,0);
  }
});

test('a matching private path is only a hint on the original, one-use gallery ticket',async()=>{
  const h=galleryHandoff();
  const ownerPath='avatars/private/videos/clip.mp4';
  const parked=h.park({ownerPath,profile:{state:'granted'},verified:{isOwner:true},sourceRevision:'rev'});
  assert.equal(await h.take({identity:h.identity.replace('generation','other')}),null);
  assert.equal(await h.take({identity:h.identity.replace('owner','another')}),null);
  assert.equal(await h.take({ticket:'other'}),null);
  h.advance(2499);
  const file=await h.take({ownerPath:'avatars/private/substitute.mp4'});
  assert.deepEqual(Object.keys(file).sort(),['blob','identity','ownerPath','rail']);
  assert.equal(file.ownerPath,ownerPath);
  assert.equal(file.blob,h.blob);
  assert.equal(await h.take(),null);
  await parked;
  assert.equal(h.timers.size,0);
});

test('invalid path hints and legacy identities never disclose a path or block a valid blob',async()=>{
  const h=galleryHandoff();
  const path='avatars/private/clip.mp4';
  for (const ownerPath of [null,42,[path],{fullPath:path},'','avatars/private','avatars/private/',
      'avatars/private2/clip','avatars/other/clip','/avatars/private/clip','gs://bucket/'+path,
      'https://example.test/'+path,path+'?alt=media',path+'#time',path+'%3Fquery','avatars/private/../other/clip',
      'avatars/private/%2e%2e/other/clip','avatars/private//clip','avatars/private/./clip',
      'avatars/private/folder\\clip','avatars/private/\nclip','avatars/private/https://example.test/clip']) {
    const parked=h.park({ownerPath});
    const file=await h.take();
    assert.equal(file.blob,h.blob);
    assert.equal('ownerPath' in file,false);
    await parked;
  }
  for (const identity of ['legacy','["scope","file","generation"]',h.identity.replace('private','other'),
      JSON.stringify([JSON.stringify(['demo',null,null,'private','version']),'file','generation'])]) {
    const parked=h.park({identity,ownerPath:path});
    const file=await h.take({identity});
    assert.equal(file.blob,h.blob);
    assert.equal('ownerPath' in file,false);
    await parked;
  }
});

test('a delayed window lookup cannot extend or restore a gallery transfer',async()=>{
  for (const reason of ['expired','cancelled','replaced']) {
    const h=galleryHandoff();
    const parked=h.park({ownerPath:'avatars/private/video.mp4'});
    let resume;
    const lookup=h.self.clients.matchAll;
    h.self.clients.matchAll=()=>new Promise(resolve=>{resume=()=>resolve(h.clients);});
    const taking=h.take();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(typeof resume,'function');
    h.self.clients.matchAll=lookup;
    let replacement;
    if (reason==='expired') h.advance(2500);
    if (reason==='cancelled') await h.forget(h.owner);
    if (reason==='replaced') replacement=h.park();
    resume();
    assert.equal(await taking,null,reason);
    await parked;
    if (replacement) {
      const file=await h.take();
      assert.equal(file.blob,h.blob);
      assert.equal('ownerPath' in file,false);
      await replacement;
    }
    assert.equal(h.timers.size,0);
  }
});

test('private gallery handoff sends the original video to the worker port without a page reply',{timeout:1500},async()=>{
  const h=galleryHandoff();
  const parked=h.park({rail:null});
  const {port1,port2}=new MessageChannel();
  try {
    const response=new Promise(resolve=>{port1.onmessage=event=>resolve(event.data);});
    await h.send(h.next,{type:'gallery-take',ticket:h.ticket,identity:h.identity},[port2]);
    const file=await response;
    assert.equal(file.identity,h.identity);
    assert.equal(file.rail,null);
    assert.equal(file.blob.type,'video/quicktime');
    assert.equal(await file.blob.text(),'clip');
    await parked;
    assert.equal(await h.take(),null);
  } finally { port1.close(); port2.close(); }
});

test('one-use private neighbor handoff is separate from Home and bounded',async()=>{
  const h=galleryHandoff();
  const item={blob:h.blob,scope:JSON.parse(h.identity)[0],key:'clip',generation:'1'};
  const home=h.park(), adjacent=h.park({neighbors:[item]});
  assert.equal(await h.take({neighbors:true},h.owner),null);
  assert.equal(await h.take({neighbors:true,ticket:'wrong'}),null);
  assert.equal((await h.take({neighbors:true})).neighbors[0].blob,h.blob);
  assert.equal((await h.take()).blob,h.blob);
  assert.equal(await h.take({neighbors:true}),null);
  await Promise.all([home,adjacent]);
  await h.park({neighbors:Array(5).fill(item)});
  assert.equal(h.timers.size,0);
});

test('private gallery handoff is one-use and bound to the exact ticket, file and new window',async()=>{
  const h=galleryHandoff();
  const parked=h.park({rail:{...h.rail,extra:h.blob}});
  assert.equal(await h.take({},h.owner),null);
  assert.equal(await h.take({ticket:'f01350ab-3184-4887-b302-322a2b36fb22'}),null);
  assert.equal(await h.take({identity:h.identity+'x'}),null);
  for (const invalid of [{frameType:'nested'},{url:'https://demo.test/detail'},{url:'https://other.test/'},
      {id:'uncontrolled'}]) {
    assert.equal(await h.take({},{...h.next,...invalid}),null);
  }
  await h.forget(h.third);
  await h.forget(h.owner,{ticket:'wrong'});
  const [file,duplicate]=await Promise.all([h.take(),h.take({},h.third)]);
  assert.equal(file.blob,h.blob);
  assert.equal(file.identity,h.identity);
  assert.deepEqual({...file.rail},h.rail);
  assert.equal(duplicate,null);
  assert.equal(await h.take(),null);
  await parked;
  assert.equal(h.timers.size,0);
});

test('private gallery handoff expires at 2500 ms and releases on replacement, cancellation or consumption',async()=>{
  const h=galleryHandoff();
  const first=h.park();
  const ticket='f01350ab-3184-4887-b302-322a2b36fb22';
  const replacement=h.park({ticket});
  await first;
  assert.deepEqual([...h.timers.values()],[2500]);
  assert.equal(await h.take(),null);
  h.advance(2499);
  assert.equal((await h.take({ticket})).blob,h.blob);
  await replacement;
  const overdue=h.park();
  h.advance(2500);
  assert.equal(await h.take(),null,'a suspended timer must not extend the grant');
  await overdue;
  const expired=h.park();
  const [timer]=h.timers.keys();
  timer();
  await expired;
  assert.equal(await h.take(),null);
  const cancelled=h.park();
  await h.forget(h.owner);
  await cancelled;
  assert.equal(await h.take(),null);
  const parked=h.park();
  const taking=h.take();
  await h.forget(h.next,{identity:h.identity});
  assert.equal(await taking,null);
  await parked;
  assert.equal(h.timers.size,0);
});

test('only an explicit single-photo handoff can take a private raster image once',async()=>{
  const h=galleryHandoff();
  const blob=new Blob(['original'],{type:'image/jpeg'});
  const parked=h.park({blob,photo:true});
  assert.equal(await h.take(),null);
  const result=await h.take({photo:true});
  assert.equal(result?.photo,true);
  assert.equal(await result.blob.text(),'original');
  assert.equal(await h.take({photo:true}),null);
  await parked;
  for (const invalid of [h.blob,new Blob(['svg'],{type:'image/svg+xml'}),new Blob([],{type:'image/png'})]) {
    await h.park({blob:invalid,photo:true});
    assert.equal(await h.take({photo:true}),null);
  }
  assert.equal(h.timers.size,0);
});

test('private gallery handoff rejects unsupported browsers, uncontrolled pages and invalid media',async()=>{
  for (const ua of ['Macintosh AppleWebKit Chrome/147 Safari/605','Macintosh AppleWebKit Mobile Safari/605',
      'Macintosh Firefox/145']) {
    const h=galleryHandoff();
    h.self.navigator.userAgent=ua;
    await h.park();
    assert.equal(await h.take(),null);
  }
  const h=galleryHandoff();
  for (const change of [{id:'uncontrolled'},{frameType:'nested'},{url:'https://demo.test/detail'},
      {url:'https://other.test/'}]) {
    await h.park({},{...h.owner,...change});
    assert.equal(await h.take(),null);
  }
  const part=new Blob([new Uint8Array(1024*1024)]);
  const oversized=new Blob([...Array(50).fill(part),'x'],{type:'video/mp4'});
  for (const data of [{ticket:'not-a-uuid'},{identity:''},{identity:1},{blob:oversized},
      {blob:new Blob([],{type:'video/mp4'})},{blob:new Blob(['photo'],{type:'image/jpeg'})},
      {blob:{size:2,type:'video/mp4'}}]) {
    await h.park(data);
    assert.equal(await h.take(data),null);
  }
  assert.equal(h.timers.size,0);
});

test('a resumed player owns its range requests and a fresh player still fills the hero cache', async () => {
  const handlers = {}, saved = [], pending = [], guestRanges = [];
  const url = 'https://firebasestorage.googleapis.com/v0/b/demo/o/hero';
  const client = {id:'tab', postMessage:message=>saved.push(message)};
  const self = {registration:{scope:'https://demo.test/'}, clients:{get:async()=>client},
    addEventListener:(name, fn)=>{handlers[name] = fn;}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/hero-media-worker.js'),'utf8'), {
    self, URL, Headers, Request, Response, Blob, AbortController, TransformStream,
    fetch:async req=>{
      if (req.cache !== 'force-cache' && req.headers.has('range')) {
        const first = req.headers.get('range') === 'bytes=0-';
        return new Response(first ? '123' : '456',{status:206,headers:{
          'content-length':'3','content-type':'video/mp4','content-range':first ? 'bytes 0-2/6' : 'bytes 3-5/6'}});
      }
      if (req.cache === 'force-cache') {
        const range = req.headers.get('range');
        guestRanges.push(range);
        if (!range) return new Response('123456', {headers:{'content-length':'6','content-type':'video/mp4'}});
        const split = range === 'bytes=0-';
        return new Response(split ? '123' : '456', {status:206, headers:{
          'content-length':'3','content-type':'video/mp4',
          'content-range':split ? 'bytes 0-2/6' : 'bytes 3-5/6'}});
      }
      assert.equal(req.headers.has('range'), false);
      return new Response('123456', {headers:{'content-length':'6','content-type':'video/mp4'}});
    },
  });
  const watch = (resuming, warmGuestResume = false)=>handlers.message({source:client, data:{type:'hero-watch',
    owner:warmGuestResume ? 'guest-resume' : 'guest', bucket:'demo', url, resuming, warmGuestResume}});
  const requestRange = range=>{
    const request = new Request(url, {headers:{range}});
    Object.defineProperty(request, 'destination', {value:'video'});
    let reply;
    handlers.fetch({request, clientId:'tab', respondWith:p=>{reply = p;}, waitUntil:p=>pending.push(p)});
    return reply;
  };
  watch(true);
  assert.equal(requestRange('bytes=0-'), undefined);
  assert.equal(requestRange('bytes=32000-'), undefined);
  watch(false);
  const response = await requestRange('bytes=0-');
  assert.equal(await response.text(), '123456');
  await Promise.all(pending);
  assert.equal(saved.length, 1);
  assert.equal(await saved[0].blob.text(), '123456');
  watch(true, true);
  const probe = await requestRange('bytes=0-');
  assert.equal(probe.status, 206);
  assert.equal(probe.headers.get('content-range'), 'bytes 0-5/6');
  assert.equal(await probe.text(), '123456');
  await Promise.all(pending);
  assert.deepEqual(guestRanges, [null]);
  assert.equal(saved.length, 2);
  assert.equal(await saved[1].blob.text(), '123456');
  handlers.message({source:client,data:{type:'hero-watch',owner:'guest/p/1/p',bucket:'demo',url,resuming:true}});
  const beginning = await requestRange('bytes=0-');
  const end = await requestRange('bytes=3-');
  assert.equal(beginning.headers.get('content-range'),'bytes 0-2/6');
  assert.equal(end.headers.get('content-range'),'bytes 3-5/6');
  await Promise.all(pending);
  assert.equal(await saved[2].blob.text(),'123456');
});

function publicRanges(fetch, resume = true, timers = {setTimeout,clearTimeout}, firefox=false, safari=false) {
  const handlers = {}, saved = [], pending = [];
  const url = 'https://firebasestorage.googleapis.com/v0/b/demo/o/hero';
  const client = {id:'tab',postMessage:message=>saved.push(message)};
  const self = {navigator:{userAgent:firefox?'Firefox/162':safari?'Macintosh AppleWebKit Safari/605':''},registration:{scope:'https://demo.test/'}, clients:{get:async()=>client},
    addEventListener:(name, fn)=>{handlers[name] = fn;}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/hero-media-worker.js'),'utf8'), {
    self, URL, Headers, Request, Response, Blob, AbortController, ...timers, ReadableStream, TransformStream, fetch
  });
  const watch = (owner, cached, warmGuestResume=resume, neighbors, source=url, context='visit', id=client.id, prefix) => handlers.message({source:{id}, waitUntil:p=>pending.push(p), data:{type:'hero-watch', owner, cached, neighbors, context, prefix,
    bucket:'demo', url:owner ? source : null, resuming:resume, warmGuestResume, localRanges:!firefox}});
  watch('guest//home/1/active');
  function read(range, signal, source=url, clientId=client.id,extra={}) {
    const request = new Request(source, {headers:{...(range!=null && {range}),'x-playback-session-id':'browser-only',...extra},signal});
    Object.defineProperty(request,'destination',{value:'video'});
    let result;
    handlers.fetch({request,clientId,respondWith:r=>{result=r;},waitUntil:p=>pending.push(p)});
    return result;
  }
  function paint(query) {
    let result;
    handlers.fetch({request:new Request('https://demo.test/hero-first-paint.js?ticket=t&'+query),
      clientId:client.id,respondWith:r=>{result=r;}});
    return result;
  }
  const cancel = (owner,context='visit') =>
    handlers.message({source:client,data:{type:'hero-cancel-wheel',owner,context,url}});
  const warm = (url,context='visit',prefix,port,id=client.id)=>handlers.message({source:{id},ports:port && [port],
    data:{type:'hero-prefix',url,context,prefix},waitUntil:p=>pending.push(p)});
  const neighbor = (url,blob,until,context='visit') => handlers.message({source:client,
    data:{type:'hero-guest-neighbor',url,blob,until,context}});
  const homeNeighbor = (url,blob,until,context,ack) => handlers.message({source:client,
    ports:[{postMessage:ack,close(){}}],data:{type:'hero-home-neighbor',url,blob,until,context}});
  return {watch,read,saved,pending,paint,cancel,warm,neighbor,homeNeighbor};
}

test('a lost paint message cannot keep the public feed blocked for nine seconds',async () => {
  for(const [query,ms] of [['guestVideo=1&nativeVideo=1',4500],['guestVideo=1',1200],['feedReload=1',500],['publicReload=1',9000],['',1000]]) {
    let fire, delay;
    const h=publicRanges(null,true,{setTimeout(fn,t){fire=fn;delay=t;},clearTimeout(){}});
    const response=h.paint(query);
    assert.equal(delay,ms);
    fire();
    assert.equal((await response).status,200);
  }
});

test('only a confirmed public neighbor in the same tab gets a bounded start, never the active seek', async () => {
  const next = 'https://firebasestorage.googleapis.com/v0/b/demo/o/next.mov';
  const owner = 'guest//home/1/active';
  const requests = [];
  const h = publicRanges(async req => {
    if (req.headers.get('range') === 'bytes=0-1') return videoRange(0,1);
    requests.push([req.headers.get('range'),req.cache]);
    assert.ok(!req.headers.has('x-playback-session-id'));
    return new Response(new Uint8Array(1048576),{status:206,headers:{
      'content-type':'video/quicktime','content-range':'bytes 0-1048575/3300000','content-length':'1048576'}});
  });
  const read = (range, url=next, tab) => h.read(range, undefined, url, tab);
  const other = next.replace('/demo/', '/other/');
  const active = new Blob(['abcdefgh'],{type:'video/mp4'});
  h.watch(owner,active,true,[next,other]);
  assert.equal(await (await read('bytes=0-1')).text(),'12');
  assert.equal(read('bytes=3270000-3299999'),undefined);
  assert.equal(read('bytes=0-',next,'other tab'),undefined);
  assert.equal(read('bytes=0-',other),undefined);
  const start = await read('bytes=0-3299999');
  assert.equal(start?.status,206);
  assert.equal(start.headers.get('content-range'),'bytes 0-1048575/3300000');
  assert.equal((await start.blob()).size,1048576);
  const overlap = await read('bytes=32768-3299999');
  assert.equal(overlap.headers.get('content-range'),'bytes 32768-1048575/3300000');
  assert.equal((await overlap.blob()).size,1048576-32768);
  assert.equal(await (await h.read('bytes=3-')).text(),'defgh');
  assert.deepEqual(requests,[['bytes=0-1048575','default']]);
  h.watch(owner,active,true,[]);
  assert.equal(read('bytes=0-'),undefined);
  h.watch('private',null,true,[next]);
  assert.equal(read('bytes=0-'),undefined);
  assert.equal(h.saved.length,0);
});

test('Safari warms only a bounded neighbor prefix and saves the full original after selection',async()=>{
  const next = 'https://firebasestorage.googleapis.com/v0/b/demo/o/hero2';
  const ranges=[];
  const h=publicRanges(async req=>{
    ranges.push(req.headers.get('range'));
    return ranges.length===1 ? videoRange(0,4) : videoRange(5,7);
  });
  h.watch('guest//home/1/active',null,true,[next]);
  h.warm(next,'old');
  h.warm(next+'-other');
  assert.equal(ranges.length,0);
  h.warm(next);
  h.warm(next);
  await Promise.all(h.pending);
  assert.deepEqual(ranges,['bytes=0-1048575']);
  assert.equal(h.saved.length,0);
  h.watch('guest//home/1/next',null,true,[],next);
  assert.equal(await (await h.read('bytes=0-1',undefined,next)).text(),'12');
  assert.equal(await (await h.read('bytes=5-7',undefined,next)).text(),'678');
  await Promise.all(h.pending);
  assert.equal(await h.saved[0].blob.text(),'12345678');
});

test('Home and guest promotion join an in-flight prefix for both probe and playback',async()=>{
  const next = 'https://firebasestorage.googleapis.com/v0/b/demo/o/hero2';
  for (const scope of ['guest//home/1/','guest//1/']) {
    const calls=[];
    let finish;
    const h=publicRanges(async req=>{
      calls.push(req.headers.get('range'));
      if (calls.length===1) {
        await new Promise(resolve=>{finish=resolve;});
        return videoRange(0,4);
      }
      return videoRange(5,7);
    });
    h.watch(scope+'a',null,true,[next]);
    h.warm(next);
    h.watch(scope+'b',null,true,[],next);
    const probe=h.read('bytes=0-1',undefined,next);
    const first=h.read('bytes=0-',undefined,next);
    finish();
    assert.deepEqual(calls,['bytes=0-1048575'],scope);
    const result=await probe;
    assert.equal(result.headers.get('content-range'),'bytes 0-1/8');
    assert.equal(await result.text(),'12');
    assert.equal(await (await first).text(),'12345');
    assert.equal(await (await h.read('bytes=5-7',undefined,next)).text(),'678');
    await Promise.all(h.pending);
    assert.deepEqual(calls,['bytes=0-1048575','bytes=5-7']);
    assert.equal(await h.saved[0].blob.text(),'12345678');
  }
});

test('a short pending prefix saves the whole clip and respects cancelled or changed clients',async()=>{
  const next='https://firebasestorage.googleapis.com/v0/b/demo/o/hero2';
  for (const mode of ['same','abort','context','no-store','conditional']) {
    const calls=[];
    let finish;
    const h=publicRanges(async req=>{
      calls.push(req.headers.get('range'));
      if (calls.length>1) return new Response('XY',{status:206,headers:videoRange(0,1).headers});
      await new Promise(resolve=>{finish=resolve;});
      return videoRange(0,7,mode==='no-store'?{'cache-control':'no-store'}:{});
    });
    h.watch('guest//home/1/a',null,true,[next]);
    h.warm(next);
    h.watch('guest//home/1/b',null,true,[],next);
    const request=new AbortController();
    const probe=h.read('bytes=0-1',request.signal,next,'tab',mode==='conditional'?{'if-match':'"v1"'}:{});
    if (mode==='abort') request.abort();
    if (mode==='context') h.watch('guest//home/1/b',null,true,[],next,'other');
    finish();
    const result=await probe;
    if (mode==='abort'||mode==='context') assert.equal(result.type,'error',mode);
    else assert.equal(await result.text(),mode==='same'?'12':'XY',mode);
    await Promise.all(h.pending);
    const bypass=mode==='conditional'||mode==='no-store';
    assert.deepEqual(calls,bypass?['bytes=0-1048575','bytes=0-1']:['bytes=0-1048575'],mode);
    if (mode==='context'||mode==='no-store') assert.equal(h.saved.length,0,mode);
    else {
      assert.equal(h.saved.length,1,mode);
      assert.equal(await h.saved[0].blob.text(),'12345678');
    }
  }
});

test('Home extends the first range to five seconds once and rejects a different edition',async()=>{
  const first=1024*1024, target=first+173, total=target+21;
  const next='https://firebasestorage.googleapis.com/v0/b/demo/o/hero2';
  for (const change of [false,true]) {
    const calls=[], replies=[];
    const h=publicRanges(async request=>{
      const range=request.headers.get('range');
      calls.push(range);
      const [,from,to]=range.match(/^bytes=(\d+)-(\d+)$/).map(Number);
      const length=to-from+1;
      return new Response(new Uint8Array(length).fill(from===0?1:2),{status:206,headers:{
        'content-type':'video/mp4','content-range':'bytes '+from+'-'+to+'/'+total,
        'content-length':String(length),etag:change && from ? 'changed':'original'}});
    },true,{setTimeout,clearTimeout,hauauHomeVideo:{seconds:5,prefixLength:()=>target}});
    h.watch('guest//home/1/active',null,true,[next]);
    h.warm(next,'visit',null,{postMessage:value=>replies.push(value),close(){}});
    await Promise.all(h.pending);
    assert.deepEqual(calls,['bytes=0-1048575','bytes='+first+'-'+(target-1)]);
    const part=replies[0];
    assert.equal(part.bytes.size,change?first:target);
    assert.equal(part.seconds,change?undefined:5);
    h.watch('guest//home/1/selected',null,true,[],next);
    const response=await h.read('bytes=0-',undefined,next);
    assert.equal((await response.arrayBuffer()).byteLength,part.bytes.size);
    assert.equal(calls.length,2);
    if (!change) {
      await h.read('bytes='+target+'-'+(total-1),undefined,next);
      await Promise.all(h.pending);
      assert.equal(h.saved[0].blob.size,total);
      assert.equal(calls[2],'bytes='+target+'-'+(total-1));
    }
  }
});

test('Home keeps a previous one MiB range and extends it without downloading the start again',async()=>{
  const first=1048576, target=first+4, total=target+88;
  const next='https://firebasestorage.googleapis.com/v0/b/demo/o/hero2';
  const calls=[], replies=[];
  const h=publicRanges(async request=>{
    calls.push(request.headers.get('range'));
    return new Response('tail',{status:206,headers:{'content-type':'video/mp4',
      'content-range':'bytes '+first+'-'+(target-1)+'/'+total,'content-length':'4',etag:'v1'}});
  },true,{setTimeout,clearTimeout,hauauHomeVideo:{seconds:5,prefixLength:()=>target}});
  const prior={bytes:new Blob([new Uint8Array(first)],{type:'video/mp4'}),offset:0,end:first-1,total,etag:'v1'};
  h.watch('guest//home/1/active',null,true,[next]);
  h.warm(next,'visit',prior,{postMessage:value=>replies.push(value),close(){}});
  await Promise.all(h.pending);
  assert.deepEqual(calls,['bytes=1048576-1048579']);
  assert.equal(replies[0].bytes.size,target);
  assert.equal(replies[0].seconds,5);
});

test('Home restores a verified neighbor prefix and only reads the tail after promotion',async()=>{
  const next = 'https://firebasestorage.googleapis.com/v0/b/demo/o/hero2';
  for (const etag of [null,'v1']) {
    const calls=[], replies=[];
    let closed=0;
    const h=publicRanges(async req=>{
      calls.push(req.headers.get('range'));
      return calls.length===1 ? videoRange(0,4,etag?{etag}:{}) : videoRange(5,7,etag?{etag}:{});
    });
    h.watch('guest//home/1/d',null,true,[next]);
    h.warm(next,'visit',null,{postMessage:value=>replies.push(value),close:()=>closed++});
    await Promise.all(h.pending);
    assert.equal(closed,1);
    assert.equal(replies.length,1);
    const prefix=replies[0];
    assert.deepEqual({...prefix},{bytes:prefix.bytes,offset:0,end:4,total:8,etag});
    assert.equal(await prefix.bytes.text(),'12345');
    assert.equal(h.saved.length,0);
    h.watch(null);
    h.watch('guest//home/1/e',null,true,[next],undefined,'new');
    h.warm(next,'new',prefix);
    assert.equal(await (await h.read('bytes=0-',undefined,next)).text(),'12345');
    assert.deepEqual(calls,['bytes=0-1048575']);
    h.watch('guest//home/1/f',null,true,[],next,'new');
    assert.equal(await (await h.read('bytes=2-4',undefined,next)).text(),'345');
    assert.equal(h.saved.length,0);
    assert.equal(await (await h.read('bytes=5-7',undefined,next)).text(),'678');
    await Promise.all(h.pending);
    assert.equal(await h.saved[0].blob.text(),'12345678');
    assert.deepEqual(calls,['bytes=0-1048575','bytes=5-7']);
  }
});

test('only a restarted Home worker takes the active prefix, keeping it partial until the matching tail',async()=>{
  const prefix={bytes:new Blob(['12345'],{type:'video/mp4'}),offset:0,end:4,total:8,etag:'v1'};
  for (const mode of ['restart','changed','guest','existing']) {
    const calls=[];
    const h=publicRanges(async req=>{
      calls.push(req.headers.get('range'));
      return calls.at(-1)==='bytes=5-7' ? videoRange(5,7,{etag:mode==='changed'?'v2':'v1'}) :
        videoRange(0,1,{etag:'v2'});
    });
    if (mode!=='existing') h.watch(null);
    h.watch(mode==='guest'?'guest//1/f':'guest//home/1/f',null,true,[],undefined,'visit','tab',prefix);
    assert.equal(await (await h.read('bytes=0-1')).text(),'12');
    if (mode==='existing' || mode==='guest') {
      assert.deepEqual(calls,['bytes=0-1'],mode);
      continue;
    }
    assert.equal(h.saved.length,0);
    assert.equal(await (await h.read('bytes=5-7')).text(),'678');
    await Promise.all(h.pending);
    assert.deepEqual(calls,['bytes=5-7']);
    if (mode==='changed') assert.equal(h.saved.length,0);
    else assert.equal(await h.saved[0].blob.text(),'12345678');
  }
});

test('Home rejects invalid or incompatible prefix handoffs without starting a download',async()=>{
  const next='https://firebasestorage.googleapis.com/v0/b/demo/o/hero2';
  const prefix={bytes:new Blob(['12345'],{type:'video/mp4'}),offset:0,end:4,total:8,etag:'v1'};
  for (const change of [{offset:1},{end:5},{total:4},{total:8.5},{total:52428801},{etag:42},
    {bytes:'12345'},{bytes:new Blob(['12345'],{type:'image/png'})},
    {bytes:new Blob([],{type:'video/mp4'}),end:-1},
    {bytes:new Blob([new Uint8Array(1048577)],{type:'video/mp4'}),end:1048576,total:2000000},
    'other tab','wrong context','guest','probe']) {
    const calls=[];
    const h=publicRanges(async req=>{
      calls.push(req.headers.get('range'));
      return videoRange(0,1,{etag:'v2'});
    });
    h.watch(change==='guest'?'guest//1/d':'guest//home/1/d',null,true,[next]);
    if (change==='probe') {
      await h.read('bytes=0-1',undefined,next);
      await Promise.all(h.pending);
    }
    h.warm(next,change==='wrong context'?'old':'visit',typeof change==='string'?prefix:{...prefix,...change},
      undefined,change==='other tab'?'other':'tab');
    await Promise.all(h.pending);
    assert.equal(h.read('bytes=2-4',undefined,next),undefined);
    assert.deepEqual(calls,change==='probe'?['bytes=0-1']:[]);
  }
});

test('only the requesting Home port gets a cacheable prefix for its still registered neighbor',async()=>{
  const next='https://firebasestorage.googleapis.com/v0/b/demo/o/hero2';
  for (const mode of ['no-store','guest','changed','removed','offline','oversized','invalid response','same']) {
    const replies=[];
    let closed=0;
    const h=publicRanges(async ()=>{
      if (mode==='offline') throw new Error('offline');
      if (mode==='invalid response') return new Response('12345');
      return videoRange(0,4,mode==='no-store'?{'cache-control':'private, no-store'}:
        mode==='oversized'?{'content-range':'bytes 0-4/52428801'}:{});
    });
    h.watch(mode==='guest'?'guest//1/d':'guest//home/1/d',null,true,[next]);
    h.warm(next,'visit',undefined,{postMessage:value=>replies.push(value),close:()=>closed++});
    if (mode==='changed' || mode==='removed' || mode==='same') {
      h.watch('guest//home/1/e',null,true,mode==='removed'?[]:[next],undefined,mode==='changed'?'other':'visit');
    }
    await Promise.all(h.pending);
    assert.equal(closed,1,mode);
    if (mode==='same') assert.equal(await replies[0].bytes.text(),'12345');
    else assert.deepEqual(replies,[null],mode);
    assert.equal(h.saved.length,0,mode);
  }
});

test('parallel neighbor requests join one prefix after a two byte probe, including promotion', async () => {
  const next = 'https://firebasestorage.googleapis.com/v0/b/demo/o/hero2';
  const requests = [];
  let release;
  const h = publicRanges(async req => {
    requests.push(req.headers.get('range'));
    const body = new ReadableStream({start(c) {release=()=>{c.enqueue(new Uint8Array(1048574)); c.close();};}});
    return new Response(body,{status:206,headers:{'content-type':'video/mp4',
      'content-range':'bytes 2-1048575/3300000','content-length':'1048574'}});
  });
  h.watch('guest//home/1/active',null,true,[next]);
  const first = h.read('bytes=2-3299999',undefined,next);
  const second = h.read('bytes=32768-3299999',undefined,next);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(requests,['bytes=2-1048575']);
  release();
  assert.equal((await first).headers.get('content-range'),'bytes 2-1048575/3300000');
  assert.equal((await second).headers.get('content-range'),'bytes 32768-1048575/3300000');
  h.watch('guest//home/1/next',null,true,[],next);
  const replay = await h.read('bytes=100-199',undefined,next);
  assert.equal((await replay.blob()).size,100);
  assert.equal(requests.length,1);
});

test('photo to only video promotes the verified prefix and completes a cache entry with the tail', async () => {
  const next = 'https://firebasestorage.googleapis.com/v0/b/demo/o/hero2';
  const calls = [];
  const h = publicRanges(async req => {
    calls.push(req.headers.get('range'));
    return calls.length === 1 ? videoRange(0,4) : videoRange(5,7);
  });
  h.watch('guest//home/1/photo',null,true,[next],null);
  assert.equal(await (await h.read('bytes=0-',undefined,next)).text(),'12345');
  await Promise.all(h.pending);
  h.watch('guest//home/1/active',null,true,undefined,next);
  assert.equal(await (await h.read('bytes=0-4',undefined,next)).text(),'12345');
  assert.equal(await (await h.read('bytes=5-7',undefined,next)).text(),'678');
  await Promise.all(h.pending);
  assert.equal(await h.saved[0]?.blob.text(),'12345678');
  assert.equal(h.saved[0].context,'visit');
  const loop = await h.read('bytes=0-7',undefined,next);
  assert.equal(await loop?.text(),'12345678');
  assert.equal(await (await h.read('bytes=3-',undefined,next))?.text(),'45678');
  assert.equal(h.saved.length,1);
  assert.deepEqual(calls,['bytes=0-1048575','bytes=5-7']);
});

test('a late prefix after a native 2-byte probe completes the tail without mixing validators or cancelling playback', async () => {
  for (const mode of ['same','timeout','new etag','new size','no-store','context','version','scope']) {
    let finish,expire,signal;
    const next = 'https://firebasestorage.googleapis.com/v0/b/demo/o/hero2';
    const h = publicRanges(async req => {
      if (req.headers.get('range') === 'bytes=0-1') return videoRange(0,1,{etag:'v1'});
      const current = {etag:mode==='new etag'?'v2':'v1'};
      const total = mode==='new size'?9:8;
      if (req.headers.get('range') === 'bytes=5-7') return videoRange(5,7,{...current,'content-range':'bytes 5-7/'+total});
      if (req.headers.get('range') === 'bytes=2-4') return new Response('XYZ',{status:206,
        headers:videoRange(2,4,{...current,'content-range':'bytes 2-4/'+total}).headers});
      const body = new ReadableStream({start(c) {
        finish = () => { c.enqueue(new TextEncoder().encode('345')); c.close(); };
      }});
      signal = req.signal;
      return new Response(body,{status:206,headers:videoRange(2,4,{
        etag:'v1','cache-control':mode==='no-store'?'no-store':'public'
      }).headers});
    },true,{setTimeout(fn){expire=fn;},clearTimeout(){}});
    h.watch('guest//home/1/active',null,true,[next]);
    assert.equal(await (await h.read('bytes=0-1',undefined,next)).text(),'12');
    const first = await h.read('bytes=2-',undefined,next);
    const waiting = mode === 'same' && h.read('bytes=3-',undefined,next);
    h.watch(mode==='version'?'guest//home/2/b':mode==='scope'?'guest//1/b':'guest//home/1/b',
      null,true,[],next,mode==='context'?'new visit':'visit');
    assert.equal(await (await h.read('bytes=5-7',undefined,next)).text(),'678');
    if (mode==='timeout') expire();
    assert.equal(signal.aborted,false,mode);
    finish();
    assert.equal(await first.text(),'345');
    if (waiting) assert.equal(await (await waiting).text(),'45');
    await Promise.all(h.pending);
    if (mode==='same') assert.equal(await h.saved[0]?.blob.text(),'12345678');
    else assert.equal(h.saved.length,0,mode);
    if (mode==='new etag'||mode==='new size') {
      assert.equal(await (await h.read('bytes=2-4',undefined,next)).text(),'XYZ',mode);
    }
  }
});

test('a new registration drops only vanished WebKit clients after a missed pagehide', async () => {
  const handlers={},pending=[],live=new Set(['other','new']);
  const self={registration:{scope:'https://demo.test/'},clients:{get:async id=>live.has(id)?{id}:null},
    addEventListener:(name,fn)=>{handlers[name]=fn;}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/hero-media-worker.js'),'utf8'),
    {self,URL,Headers,Request,Response,Blob,AbortController,fetch:async()=>videoRange(0,1)});
  const url='https://firebasestorage.googleapis.com/v0/b/demo/o/hero';
  for (const id of ['other','gone','new']) {
    handlers.message({source:{id},waitUntil:p=>pending.push(p),data:{type:'hero-watch',bucket:'demo',url,
      owner:'guest//home/1/active',localRanges:true,context:id}});
  }
  await Promise.all(pending);
  for (const clientId of ['gone','other','new']) {
    const request=new Request(url,{headers:{range:'bytes=0-1'}});
    Object.defineProperty(request,'destination',{value:'video'});
    let response;
    handlers.fetch({request,clientId,respondWith:r=>{response=r;},waitUntil:p=>pending.push(p)});
    assert.equal(!!response,clientId!=='gone');
    if (response) assert.equal(await (await response).text(),'12');
  }
  await Promise.all(pending);
});

test('a direct avatar drops cached bytes after a context change with the same worker version', async () => {
  const h=publicRanges(async()=>videoRange(0,1));
  h.watch('guest/id/1/id',new Blob(['abcdefgh'],{type:'video/mp4'}));
  h.watch('guest/id/1/id',null,true,[],undefined,'another visit');
  assert.equal(await (await h.read('bytes=0-1')).text(),'12');
});

test('a confirmed local video serves full GET, open, oversized and suffix ranges without network', async () => {
  const requests = [];
  const h = publicRanges(async req=>{ requests.push(req.headers.get('range')); return new Response('network'); });
  h.watch('guest//home/1/active',new Blob(['abcdefgh'],{type:'video/mp4'}));
  for (const [range,status,body,extent] of [
    [null,200,'abcdefgh',null],
    ['bytes=0-4095',206,'abcdefgh','bytes 0-7/8'],
    ['bytes=3-999999999999999999999',206,'defgh','bytes 3-7/8'],
    ['bytes=3-',206,'defgh','bytes 3-7/8'],
    ['Bytes=-3',206,'fgh','bytes 5-7/8'],
    ['bytes=-9',206,'abcdefgh','bytes 0-7/8'],
    ['bytes=-0',416,'','bytes */8'],
    ['bytes=8-',416,'','bytes */8'],
  ]) {
    const response = await h.read(range);
    assert.equal(response.status,status,range);
    assert.equal(response.headers.get('content-range'),extent,range);
    assert.equal(response.headers.get('accept-ranges'),'bytes',range);
    assert.equal(response.headers.get('content-length'),String(body.length),range);
    assert.equal(await response.text(),body,range);
  }
  assert.deepEqual(requests,[]);
  for (const [range,extra] of [
    ['bytes=3-1'],['bytes=0-1,4-6'],['bytes=-'],['bytes=0-1',{'if-range':'"old"'}],
    [null,{'if-none-match':'"old"'}],
  ]) assert.equal(await (await h.read(range,undefined,undefined,undefined,extra)).text(),'network');
  assert.equal(requests.length,5);
});

test('the last authorized local video belongs to its own client through concurrent tab activity', async () => {
  const h=publicRanges(async()=>new Response('network'));
  const owner='guest//home/1/active';
  const clip=s=>new Blob([s],{type:'video/mp4'});
  const other=file=>h.watch(owner,file,true,[],undefined,'another visit','other tab');
  h.watch(owner,clip('abcdefgh'));
  other(clip('12345678'));
  assert.equal(await (await h.read('bytes=0-1',undefined,undefined,'other tab')).text(),'12');
  assert.equal(await (await h.read('bytes=0-1')).text(),'ab');
  h.watch(null);
  assert.equal(h.read('bytes=0-1'),undefined);
  assert.equal(await (await h.read('bytes=0-1',undefined,undefined,'other tab')).text(),'12');
  other(null);
  h.watch(owner,null,true,[],undefined,'new login','other tab');
  assert.equal(await (await h.read('bytes=0-1',undefined,undefined,'other tab')).text(),'network');
});

test('a confirmed local hero answers WebKit probes and seeks without downloading or saving the file again', async () => {
  let fetches = 0;
  const h = publicRanges(async () => { fetches++; return videoRange(0,1); });
  const cached = new Blob(['abcdefgh'], {type:'video/quicktime'});
  h.watch('guest//home/1/active',cached);
  const probe = await h.read('bytes=0-1');
  assert.equal(probe.headers.get('content-type'),'video/quicktime');
  assert.equal(probe.headers.get('content-range'),'bytes 0-1/8');
  assert.equal(await probe.text(),'ab');
  assert.equal(await (await h.read('bytes=4-')).text(),'efgh');
  assert.equal(await (await h.read('bytes=0-7')).text(),'abcdefgh');
  assert.equal(fetches,0);
  assert.equal(h.saved.length,0);
  h.watch('guest//home/1/other');
  h.watch('guest//home/1/active',cached,false);
  assert.equal(await (await h.read('bytes=2-5')).text(),'cdef');
  assert.equal(fetches,0);
  h.watch(null);
  assert.equal(h.read('bytes=0-1'),undefined);
  h.watch('guest//home/2/active');
  assert.equal(await (await h.read('bytes=0-1')).text(),'12');
  assert.equal(fetches,1);
});

function videoRange(start,end,extra = {}) {
  return new Response('12345678'.slice(start,end+1),{status:206,headers:{
    'content-length':String(end-start+1),'content-type':'video/mp4',
    'content-range':'bytes '+start+'-'+end+'/8',...extra}});
}

test('a successful retry can replace a stalled partial response before it fails', async () => {
  let blocked;
  const h=publicRanges(async req => {
    if (req.headers.get('range') === 'bytes=4-7') return videoRange(4,7);
    if (blocked) return videoRange(0,3);
    return new Response(new ReadableStream({start(c){blocked=c;}}),
      {status:206,headers:videoRange(0,3).headers});
  });
  const first=await h.read('bytes=0-3');
  assert.equal(await (await h.read('bytes=0-3')).text(),'1234');
  assert.equal(await (await h.read('bytes=4-7')).text(),'5678');
  blocked.error(Error('connection interrupted'));
  await assert.rejects(first.text());
  await Promise.all(h.pending);
  assert.equal(h.saved.length,1);
  assert.equal(await h.saved[0].blob.text(),'12345678');
});

test('a retry of only the missing suffix replaces a stalled overlapping response', async () => {
  let blocked;
  const h=publicRanges(async request => {
    const range=request.headers.get('range');
    if (range==='bytes=0-3') return videoRange(0,3);
    if (range==='bytes=4-7') return videoRange(4,7);
    return new Response(new ReadableStream({start(c){blocked=c;}}),
      {status:206,headers:videoRange(2,7).headers});
  });
  assert.equal(await (await h.read('bytes=0-3')).text(),'1234');
  await Promise.all(h.pending);
  const interrupted=await h.read('bytes=2-7');
  assert.equal(await (await h.read('bytes=4-7')).text(),'5678');
  blocked.error(Error('connection interrupted'));
  await assert.rejects(interrupted.text());
  await Promise.all(h.pending);
  assert.equal(h.saved.length,1);
  assert.equal(await h.saved[0].blob.text(),'12345678');
});

test('overlapping partial responses complete one cache entry in either finish order', async () => {
  for (const first of [true,false]) {
    let blocked;
    const h=publicRanges(async req => {
      const start=req.headers.get('range') === 'bytes=0-4' ? 0 : 3;
      if ((start===0)!==first) return videoRange(start,start+4);
      return new Response(new ReadableStream({start(c){blocked=c;}}),
        {status:206,headers:videoRange(start,start+4).headers});
    });
    const left=await h.read('bytes=0-4');
    const right=await h.read('bytes=3-7');
    blocked.enqueue(new TextEncoder().encode(first?'12345':'45678'));
    blocked.close();
    assert.equal(await left.text(),'12345');
    assert.equal(await right.text(),'45678');
    await Promise.all(h.pending);
    assert.equal(h.saved.length,1);
    assert.equal(await h.saved[0].blob.text(),'12345678');
  }
});

test('repeated open ranges cannot accumulate ten stalled cache readers for a single clip', async () => {
  const streams=[];
  const h=publicRanges(async () => new Response(new ReadableStream({start(c){
    streams.push(c);
    c.enqueue(new TextEncoder().encode('1234'));
  }}),{headers:{'content-type':'video/mp4','content-length':'8'}}));
  const players=[];
  let pending=0;
  for (let i=0;i<10;i++) {
    players.push(await h.read('bytes=0-'));
    pending++;
    h.pending.at(-1).then(()=>pending--);
  }
  await new Promise(resolve=>setImmediate(resolve));
  const open=pending;
  for (const stream of streams) {stream.enqueue(new TextEncoder().encode('5678'));stream.close();}
  await Promise.all(h.pending);
  assert.equal(open,1);
  assert.equal(h.saved.length,1);
  for (const player of players) assert.equal(await player.text(),'12345678');
});

test('a complete clip ends older cache reads of the same URL without cancelling playback', async () => {
  let blocked;
  const h=publicRanges(async () => blocked ? videoRange(0,7) :
    new Response(new ReadableStream({start(c){blocked=c;}}),
      {headers:{'content-type':'video/mp4','content-length':'8'}}));
  const first=await h.read('bytes=0-');
  const next=await h.read('bytes=0-');
  assert.equal(await next.text(),'12345678');
  await h.pending[1];
  let ended=false;
  h.pending[0].then(()=>{ended=true;});
  await new Promise(resolve=>setImmediate(resolve));
  blocked.enqueue(new TextEncoder().encode('12345678'));
  blocked.close();
  assert.equal(ended,true);
  assert.equal(await first.text(),'12345678');
  assert.equal(h.saved.length,1);
});

test('a swipe cancels a blocked cache copy but leaves the decoder stream readable', {timeout:1500}, async () => {
  for (const range of ['bytes=0-','bytes=4-7']) {
    const streams=[];
    const h=publicRanges(async () => new Response(new ReadableStream({start(c){streams.push(c);}}),
      range==='bytes=0-' ? {headers:{'content-type':'video/mp4','content-length':'8'}} :
        {status:206,headers:{'content-type':'video/mp4','content-length':'4','content-range':'bytes 4-7/8'}}));
    const players=[];
    for (const owner of ['B','C']) {
      players.push(await h.read(range));
      h.watch('guest//home/1/'+owner);
    }
    let finished=false;
    Promise.all(h.pending).then(()=>{finished=true;});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(h.pending.length,2);
    assert.equal(finished,true);
    const content=range==='bytes=0-'?'12345678':'5678';
    for (const c of streams) { c.enqueue(new TextEncoder().encode(content)); c.close(); }
    for (const player of players) assert.equal(await player.text(),content);
    assert.equal(h.saved.length,0);
  }
});

test('a two-byte probe followed by the full bounded range keeps one seekable public clip', async () => {
  const requests = [];
  let fullSignal;
  const h = publicRanges(async req => {
    const range = req.headers.get('range');
    requests.push(range);
    if (range === 'bytes=0-1') return videoRange(0,1);
    fullSignal = req.signal;
    if (range) return videoRange(0,7);
    return new Response('12345678',{headers:{'content-type':'video/mp4','content-length':'8'}});
  });
  const probe = await h.read('bytes=0-1');
  assert.equal(await probe.text(),'12');
  const controller = new AbortController();
  const full = await h.read('bytes=0-7',controller.signal);
  assert.equal(full.status,206);
  assert.equal(full.headers.get('content-range'),'bytes 0-7/8');
  controller.abort();
  assert.equal(fullSignal.aborted,false);
  await Promise.all(h.pending);
  const seek = await h.read('bytes=4-7');
  assert.equal(seek.headers.get('content-range'),'bytes 4-7/8');
  assert.equal(await seek.text(),'5678');
  assert.equal(await full.text(),'12345678');
  await Promise.all(h.pending);
  assert.equal(h.saved.length,1);
  assert.equal(await h.saved[0].blob.text(),'12345678');
  const overlap = await h.read('bytes=2-5');
  assert.equal(await overlap.text(),'3456');
  assert.equal(overlap.headers.get('content-length'),'4');
  for (const start of [4,0]) {
    const tail = await h.read('bytes='+start+'-');
    assert.equal(tail.headers.get('content-range'),'bytes '+start+'-7/8');
    assert.equal(await tail.text(),'12345678'.slice(start));
  }
  assert.deepEqual(requests,['bytes=0-1',null]);
  h.watch(null);
  assert.equal(h.read('bytes=2-5'),undefined);
});

test('a hidden Content-Range uses the actual 200 length and never treats a prefix as the entire clip', async () => {
  for (const end of [7,3,9]) {
    const requests = [];
    const h = publicRanges(async req => {
      const range = req.headers.get('range');
      requests.push(range);
      if (range === 'bytes=0-1') return videoRange(0,1,{'content-range':''});
      if (req.headers.has('x-playback-session-id')) throw TypeError('CORS preflight denied');
      return new Response('12345678',{headers:{'content-type':'video/mp4','content-length':'8'}});
    });
    const probe = await h.read('bytes=0-1');
    assert.equal(await probe.text(),'12');
    const reply = await h.read('bytes=0-'+end);
    assert.equal(reply.status,206);
    assert.equal(reply.headers.get('content-range'),'bytes 0-'+Math.min(7,end)+'/8');
    assert.equal(await reply.text(),'12345678'.slice(0,end+1));
    await Promise.all(h.pending);
    assert.deepEqual(requests,['bytes=0-1',null]);
    assert.equal(h.saved.length,end === 7 ? 1 : 0);
    if (end === 7) assert.equal(await h.saved[0].blob.text(),'12345678');
  }
});

test('seeks before headers and during a stalled public stream do not wait for the full clip', {timeout:1500}, async () => {
  let reply, body;
  const requests = [];
  const h = publicRanges(async req => {
    const range = req.headers.get('range');
    requests.push(range);
    if (range === 'bytes=0-1') return videoRange(0,1,{'content-range':''});
    if (range) return videoRange(4,7);
    return new Promise(resolve => { reply = resolve; });
  });
  await h.read('bytes=0-1');
  const first = h.read('bytes=0-7');
  assert.equal(await (await h.read('bytes=4-7')).text(),'5678');
  reply(new Response(new ReadableStream({start(controller) { body = controller; }}),
    {headers:{'content-type':'video/mp4','content-length':'8'}}));
  const live = await first;
  const saves = h.pending.length;
  assert.equal(await (await h.read('bytes=4-7')).text(),'5678');
  assert.equal(h.pending.length,saves);
  assert.equal(h.saved.length,0);
  body.enqueue(new TextEncoder().encode('12345678'));
  body.close();
  assert.equal(await live.text(),'12345678');
  await Promise.all(h.pending);
  for (let i=0; i<21; ++i) {
    const start = i%6;
    assert.equal(await (await h.read('bytes='+start+'-7')).text(),'12345678'.slice(start));
  }
  assert.equal(h.saved.length,1);
  assert.deepEqual(requests,['bytes=0-1',null,'bytes=4-7','bytes=4-7']);
});

test('a public swipe preserves the pending decoder stream only inside the same confirmed window', async () => {
  const first='https://firebasestorage.googleapis.com/v0/b/demo/o/hero';
  const second=first+'2';
  for (const reason of ['swipe','return','version','scope','removed','account','withdraw','cancel']) {
    let signal,body;
    const h=publicRanges(async req=>{
      if (req.headers.has('range')) return videoRange(0,1,{'content-range':''});
      signal=req.signal;
      return new Response(new ReadableStream({start(controller){body=controller;}}),
        {headers:{'content-type':'video/quicktime','content-length':'8'}});
    },false);
    h.watch('guest//1/a',null,false,[second]);
    await (await h.read('bytes=0-1')).text();
    const stream=await h.read('bytes=0-7');
    body.enqueue(new TextEncoder().encode('1234'));
    h.cancel('guest//1/a','different');
    h.cancel('guest//1/b');
    assert.equal(signal.aborted,false);
    if(reason==='cancel') h.cancel('guest//1/a');
    h.watch(reason==='version'?'guest//2/b':reason==='scope'?'guest//home/1/b':'guest//1/b',
      null,false,reason==='removed'?[]:[first],second,reason==='account'?'other':'visit');
    if (reason==='return') h.watch('guest//1/a',null,false,[second]);
    if (reason==='withdraw') h.watch(null);
    assert.equal(signal.aborted,!['swipe','return'].includes(reason),reason);
    body.enqueue(new TextEncoder().encode('5678'));
    body.close();
    if (!signal.aborted) assert.equal(await stream.text(),'12345678');
    await Promise.all(h.pending);
    assert.equal(h.saved.length,0,'no cache update from the outgoing player');
  }
});

test('withdrawing a public player cancels its pending stream and discards late bytes', async () => {
  let signal, body;
  const h = publicRanges(async req => {
    if (req.headers.has('range')) return videoRange(0,1,{'content-range':''});
    signal = req.signal;
    return new Response(new ReadableStream({start(controller) { body = controller; }}),
      {headers:{'content-type':'video/mp4','content-length':'8'}});
  });
  await h.read('bytes=0-1');
  await h.read('bytes=0-7');
  h.watch('guest//home/2/other');
  assert.equal(signal.aborted,true);
  body.enqueue(new TextEncoder().encode('12345678'));
  body.close();
  await Promise.all(h.pending);
  assert.equal(h.saved.length,0);
});

test('a first unpaused public visit captures the same bounded stream without forcing a cached response', async () => {
  const calls = [];
  const h = publicRanges(async req => {
    calls.push([req.headers.get('range'), req.cache]);
    if (req.headers.has('range')) return videoRange(0,1,{'content-range':''});
    return new Response('12345678',{headers:{'content-type':'video/mp4','content-length':'8'}});
  }, false);
  await h.read('bytes=0-1');
  const media = await h.read('bytes=0-7');
  assert.equal(await media.text(),'12345678');
  assert.equal(media.status,206);
  await Promise.all(h.pending);
  assert.equal(h.saved.length,1);
  assert.deepEqual(calls,[['bytes=0-1','default'],[null,'default']]);
});

test('a known short range or non-cacheable probe keeps the original range', async () => {
  for (const extra of [{},{'cache-control':'no-store'}]) {
    const requests = [];
    const h = publicRanges(async req => {
      const range = req.headers.get('range');
      requests.push(range);
      return range === 'bytes=0-1' ? videoRange(0,1,extra) : videoRange(0,3);
    });
    const requested = Object.keys(extra).length ? 'bytes=0-7' : 'bytes=0-3';
    await h.read('bytes=0-1');
    await h.read(requested);
    await Promise.all(h.pending);
    assert.deepEqual(requests,['bytes=0-1',requested]);
    assert.equal(h.saved.length,0);
  }
});

test('Firefox retains a complete guest neighbor only on promotion in the same visit',async()=>{
  for(const mode of ['same','changed','private','partial','no-store']){
    const next='https://firebasestorage.googleapis.com/v0/b/demo/o/next';
    let requests=0;
    const h=publicRanges(async request=>{
      requests++;
      assert.equal(request.cache,'default');
      assert.equal(request.credentials,'omit');
      return new Response('12345678',{headers:{'content-type':'video/mp4',
        'content-length':mode==='partial'?'12':'8','cache-control':mode==='no-store'?'no-store':'public'}});
    },false,undefined,true);
    h.watch('guest//1/A',null,false,[next]);
    assert.equal(h.read('bytes=0-',undefined,next,'other'),undefined);
    assert.equal(h.read('bytes=0-',undefined,next,'tab',{'if-range':'old'}),undefined);
    const response=await h.read('bytes=0-',undefined,next);
    assert.equal(response.status,206);
    assert.equal(await response.text(),'12345678');
    await Promise.all(h.pending);
    assert.equal(h.saved.length,0);
    h.watch(mode==='private'?'private':'guest//1/B',null,false,[],next,mode==='changed'?'other':'visit');
    await Promise.all(h.pending);
    assert.equal(h.saved.length,mode==='same'?1:0,mode);
    assert.equal(requests,1);
  }
});

test('Mac Safari retains a complete guest clip through a wheel reversal only in its confirmed window',async()=>{
  for(const change of ['same','context','version','removed','other tab','conditional']){
    const h=publicRanges(()=>{throw Error('unexpected network')},true,undefined,false,true);
    const a='https://firebasestorage.googleapis.com/v0/b/demo/o/hero', b=a+'2';
    const file=new Blob(['123456'],{type:'video/quicktime'});
    h.watch('guest//1/A',file,true,[b],a);
    h.watch(change==='version'?'guest//2/B':'guest//1/B',null,true,change==='removed'?[]:[a],b,change==='context'?'new':'visit');
    const result=await h.read('bytes=2-4',undefined,a,change==='other tab'?'other':'tab',change==='conditional'?{'If-Range':'other'}:{});
    if(change!=='same'){assert.equal(result,undefined,change);continue;}
    assert.equal(await result.text(),'345');
    assert.equal(await (await h.read(null,undefined,a)).text(),'123456');
    h.watch('guest//1/A',null,true,[b],a);
    assert.equal(await (await h.read('bytes=-2',undefined,a)).text(),'56');
  }
});

test('Safari Home acknowledges a cached neighbor only inside the same signed-in window',async()=>{
  for(const mode of ['live','guest','expired','context','mobile','wrong URL','other tab']){
    const h=publicRanges(()=>{throw Error('network')},true,undefined,false,mode!=='mobile');
    const url='https://firebasestorage.googleapis.com/v0/b/demo/o/side';
    h.watch(mode==='guest'?'guest//1/A':'guest//home/1/A',null,true,[url]);
    let accepted=false;
    const file=new Blob(['abcdef'],{type:'video/mp4'});
    h.homeNeighbor(mode==='wrong URL'?url+'2':url,file,Date.now()+(mode==='expired'?-1:60000),
      mode==='context'?'other':'visit',value=>accepted=value);
    assert.equal(accepted,mode==='live'||mode==='other tab',mode);
    const response=await h.read('bytes=2-3',undefined,url,mode==='other tab'?'other':'tab');
    if(mode==='live')assert.equal(await response.text(),'cd');
    else assert.equal(response,undefined,mode);
  }
});

test('Safari guest neighbor accepts only live complete clips from its own public visit',async()=>{
  for(const mode of ['live','expired','context','mobile','wrong MIME','wrong URL']){
    const h=publicRanges(()=>{throw Error('network')},true,undefined,false,mode!=='mobile');
    const url='https://firebasestorage.googleapis.com/v0/b/demo/o/side';
    h.watch('guest//1/A',null,true,[url]);
    const file=new Blob(['abcdef'],{type:mode==='wrong MIME'?'text/plain':'video/mp4'});
    h.neighbor(mode==='wrong URL'?url+'2':url,file,Date.now()+(mode==='expired'?-1:60000),mode==='context'?'other':'visit');
    const response=await h.read('bytes=2-3',undefined,url);
    if(mode==='live')assert.equal(await response.text(),'cd');
    else assert.equal(response,undefined,mode);
  }
});
