// Run explicitly against the local dev preview with a new guest profile.
// HAUAU_LOCAL_OPERA=1 HAUAU_SWIPE=1 node --test test/guest_chrome_reload.cjs
// Record compositor output before triggering reload, including the first swap.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {spawn} = require('node:child_process');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const opera = process.env.HAUAU_LOCAL_OPERA === '1';
const swipe = process.env.HAUAU_SWIPE === '1';
const early = swipe && process.env.HAUAU_EARLY === '1';
const wide = process.env.HAUAU_WIDE === '1';
const background = process.env.HAUAU_BACKGROUND === '1';
const delayGuestVideo = process.env.HAUAU_DELAY_GUEST_VIDEO === '1';
const delayNeighbor = swipe && process.env.HAUAU_DELAY_NEIGHBOR === '1';

// Keep diagnostics independent of the app. Never record URLs, account IDs,
// error messages or a browser command line.
function observeOperaVideo() {
  const errors = [];
  document.addEventListener('error',e=>{
    if (e.target.tagName==='VIDEO') errors.push(e.target.error?.code ?? 0);
  },true);
  function sample() {
    return {ms:Math.round(performance.now()),visible:!document.hidden,focused:document.hasFocus(),
      videos:[...document.querySelectorAll('video')].filter(v=>{
        const r=v.getBoundingClientRect();
        return r.top<innerHeight/2 && r.bottom>innerHeight/2;
      }).map(v=>({readyState:v.readyState,networkState:v.networkState,paused:v.paused,
        error:v.error?.code ?? 0,hasSource:!!(v.currentSrc||v.src),width:v.videoWidth,height:v.videoHeight,
        frames:v.getVideoPlaybackQuality().totalVideoFrames,time:v.currentTime}))};
  }
  let at385;
  if (performance.getEntriesByType('navigation')[0]?.type==='reload')
    setTimeout(()=>{at385=sample();},Math.max(0,385-performance.now()));
  window.testOperaVideo = ()=>{
    const video = document.createElement('video');
    return {at385,current:sample(),errors,h264:video.canPlayType('video/mp4; codecs="avc1.42E01E"'),
      vp9:video.canPlayType('video/webm; codecs="vp9"')};
  };
}

// Hold one native decoder assignment on reload. Preserve the src getter
// used to hand a detached player to its card.
function delayGuestSource(card,ms,neighbor) {
  if (window!==top || location.origin!=='http://127.0.0.1:8080' || location.hash!=='#/explore' ||
      performance.getEntriesByType('navigation')[0]?.type!=='reload') return;
  const proto = HTMLMediaElement.prototype;
  const src = Object.getOwnPropertyDescriptor(proto,'src');
  const timing = {};
  let delayed, startOnWheel;
  window.testGuestDelay = video => ({...timing,samePlayer:delayed?.deref()===video});
  if (neighbor) {
    timing.path = [];
    timing.held = 0;
    const active = () => [...document.querySelectorAll('video')].find(v=>{
      const r=v.getBoundingClientRect();
      return !v.paused && r.top<innerHeight/2 && r.bottom>innerHeight/2 && getComputedStyle(v).visibility==='visible';
    });
    window.addEventListener('wheel',event=>{
      timing.path.push(event.deltaY>0?'down':'up');
      if (timing.wheel!=null) return;
      timing.wheel = performance.now();
      startOnWheel?.();
      const original = active(), top = original?.getBoundingClientRect().top;
      let last;
      function observe() {
        const current = active(), next = delayed?.deref();
        // The preloaded neighbor is detached. Its first decoded frame is
        // available before it can present a frame in the compositor.
        if (next?.readyState>=2 && next.videoWidth && !next.seeking) timing.frame ??= performance.now();
        if (timing.frame==null) {
          timing.held++;
          if (!current || current!==original || current.dataset.avatar!==card ||
              Math.abs(current.getBoundingClientRect().top-top)>1) timing.leftEarly = true;
        }
        if (current && current!==last) {
          timing.path.push(current===original?'original':current===next?'neighbor':'other');
          last = current;
        }
        requestAnimationFrame(observe);
      }
      observe();
    },true);
  }
  Object.defineProperty(proto,'src',{...src,set(value) {
    const id = this.dataset.avatar;
    // A verified guest can start from either cached bytes or a direct stream.
    const blob = String(value).startsWith('blob:'+location.origin+'/');
    const direct = this.dataset.source && String(value).split('#')[0]===this.dataset.source;
    const matches = neighbor ? id && id!==card && direct :
      (blob && (!id || id===card)) || (id===card && direct);
    if (!(this instanceof HTMLVideoElement) || !matches) return src.set.call(this,value);
    Object.defineProperty(proto,'src',src);
    delayed = new WeakRef(this);
    timing.requested = performance.now();
    timing.local = blob;
    this.addEventListener('loadedmetadata',()=>{timing.metadata=performance.now();},{once:true});
    let timer;
    const startDelay = () => { timer = setTimeout(()=>{
      restore();
      timing.readyBeforeRelease = this.readyState;
      timing.released = performance.now();
      src.set.call(this,value);
    },ms); };
    if (neighbor && timing.wheel==null) startOnWheel = startDelay;
    else startDelay();
    // Never resurrect a source the page has replaced or discarded.
    const restore = () => {
      startOnWheel = null;
      clearTimeout(timer);
      delete this.src;
      delete this.removeAttribute;
    };
    const remove = this.removeAttribute;
    this.removeAttribute = name => {
      if (name==='src') restore();
      return remove.call(this,name);
    };
    Object.defineProperty(this,'src',{configurable:true,get:()=>value,set:next=>{
      restore();
      src.set.call(this,next);
    }});
  }});
}

function checkReloadPosition(before,after) {
  const elapsed = (after.sampledAt-before.sampledAt)/1000;
  const tolerance = .08; // Allow two 25 fps frames of decoder rounding.
  assert.ok(Number.isFinite(before.duration) && before.duration>0 && before.rate>0 && elapsed>=0);
  const difference = after.time-before.time;
  // Loading may pause the decoder. A rewind can only be a real loop if
  // there was enough time to play to the end and then reach this position.
  const advance = difference < -tolerance && before.loop && after.loop
    ? difference+before.duration : difference;
  assert.ok(advance>=-tolerance && advance<=elapsed*before.rate+tolerance,
    `Invalid reload position: ${before.time}s → ${after.time}s in ${elapsed}s (duration ${before.duration}s)`);
  return {elapsed,advance};
}

test('reload position accepts a pause or a reachable loop but rejects a restart and an excessive jump', () => {
  const before = {time:1.2,duration:2.1,rate:1,loop:true,sampledAt:1000};
  const after = {...before,sampledAt:1200};
  checkReloadPosition(before,after);
  checkReloadPosition({...before,time:2},{...after,time:.08});
  assert.throws(()=>checkReloadPosition(before,{...after,time:.08}),/Invalid reload position/);
  assert.throws(()=>checkReloadPosition({...before,time:2,loop:false},{...after,time:.08}),/Invalid reload position/);
  assert.throws(()=>checkReloadPosition(before,{...after,time:1.7}),/Invalid reload position/);
});

test(`local ${opera?'Opera':'Chrome'} keeps the public Explore video visible on warm reload`, {
  timeout: process.env.HAUAU_ALL_GUESTS === '1' ? 900000 : background ? 170000 : process.env.HAUAU_LOOP === '1' ? 45000 : 25000,
  skip:!opera && process.env.HAUAU_LOCAL_CHROME !== '1'
}, async t => {
  assert.ok(!(delayGuestVideo && delayNeighbor),'Delay the initial video and the neighbor in separate runs');
  const sharp = require(require.resolve('sharp',{paths:[join(__dirname,'../functions')]}));
  const url = 'http://127.0.0.1:8080/#/explore';
  const page = await (await fetch(url)).text();
  const config = JSON.parse(page.match(/<script[^>]+id="hauau-firebase-release"[^>]*>([^<]+)<\/script>/)[1]);
  assert.equal(config.options.projectId, 'hauau-dev');
  const binary = opera ? '/Applications/Opera.app/Contents/MacOS/Opera' :
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  await fs.access(binary,fs.constants.X_OK);
  const profile = await fs.mkdtemp(join(tmpdir(),opera?'hauau-guest-opera-':'hauau-guest-chrome-'));
  const dataDir = '--user-data-dir='+(opera?join(profile,'browser'):profile);
  const child = spawn(binary, [
    '--disable-extensions','--no-first-run','--disable-background-networking',dataDir,'--remote-debugging-pipe',
    ...(opera ? ['--headless=new','--no-startup-window','--enable-automation','--no-default-browser-check',
      '--use-mock-keychain','--disable-sync','--disable-background-mode','--disable-component-update'] :
      ['--headless','about:blank'])
  ], {stdio:['ignore','ignore','ignore','pipe','pipe'],
    env:opera?{...process.env,HOME:profile,CFFIXED_USER_HOME:profile}:process.env});
  const exit = new Promise(resolve => child.once('close',resolve));
  t.after(async () => {
    if (child.exitCode == null) child.kill();
    await exit;
    await fs.rm(profile,{recursive:true,force:true,maxRetries:3});
  });
  let observe;
  const calls = new Map(), frames = [], decoders = new Set();
  let id = 0, sessionId, buffer = '', start;
  function send(method,params={},channel=sessionId) {
    const call = Promise.withResolvers();
    calls.set(++id,call);
    child.stdio[3].write(JSON.stringify({id,method,params,sessionId:channel??undefined})+'\0');
    return call.promise;
  }
  child.stdio[4].setEncoding('utf8').on('data', chunk => {
    const packets = (buffer+chunk).split('\0');
    buffer = packets.pop();
    for (const packet of packets) {
      const msg = JSON.parse(packet);
      observe?.(msg);
      if (msg.id) {
        const call = calls.get(msg.id);
        calls.delete(msg.id);
        if (msg.error) call.reject(Error(opera?'Opera protocol error '+msg.error.code:msg.error.message));
        else call.resolve(msg.result);
      } else if (opera && msg.method==='Media.playerPropertiesChanged') {
        for (const {name,value} of msg.params.properties)
          if (name==='kVideoDecoderName' && /^[a-zA-Z0-9_]{1,60}$/.test(value)) decoders.add(value);
      } else if (msg.method==='Page.screencastFrame') {
        const {metadata,sessionId:frameId,data} = msg.params;
        send('Page.screencastFrameAck',{sessionId:frameId});
        frames.push({timestamp:metadata.timestamp,data});
      }
    }
  });
  let target;
  if (opera) {
    // No target or navigation until the private pipe proves both launch options.
    const disconnected = new Promise(resolve=>{
      child.once('error',()=>resolve(null));
      child.stdio[3].on('error',()=>resolve(null));
    });
    const proof = await Promise.race([
      Promise.all([send('Browser.getVersion'),send('Browser.getBrowserCommandLine')]),
      disconnected,exit.then(()=>null),delay(5000,null,{ref:false})
    ]);
    assert.ok(proof,'Opera headless debugging pipe unavailable');
    assert.ok(proof[0].userAgent.includes('HeadlessChrome/') && proof[1].arguments.includes('--headless=new'),
      'Opera headless mode could not be verified');
    const profiles = proof[1].arguments.filter(arg=>arg.startsWith('--user-data-dir='));
    assert.ok(profiles.length===1 && profiles[0]===dataDir,'Opera isolated profile could not be verified');
    const privateContext = process.env.HAUAU_PRIVATE === '1'
      ? await send('Target.createBrowserContext',{disposeOnDetach:true}) : {};
    target = await send('Target.createTarget',{url:'about:blank',...privateContext});
  } else {
    target = (await send('Target.getTargets')).targetInfos.find(t=>t.type==='page');
  }
  sessionId = (await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId;
  t.diagnostic(config.build+' '+(await send('Browser.getVersion')).product);
  await send('Page.enable');
  if(process.env.HAUAU_ALL_GUESTS==='1')
    return require('./support/guest_directory.cjs')(t,url,send,fn=>observe=fn);
  await send('Page.bringToFront');
  if (opera) {
    await send('Media.enable').catch(()=>t.diagnostic('Media decoder inspection unavailable'));
    await send('Page.addScriptToEvaluateOnNewDocument',{source:`(${observeOperaVideo})()`});
  }
  async function reportOpera() {
    const {result} = await send('Runtime.evaluate',{returnByValue:true,expression:'window.testOperaVideo?.()'});
    t.diagnostic(JSON.stringify({decoders:[...decoders],...result.value}));
  }
  const width = wide ? 1150 : swipe ? 498 : 913;
  const height = wide ? 798 : swipe ? 855 : 824;
  await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  await send('Page.addScriptToEvaluateOnNewDocument',{source:`
    for(const name of ['loadstart','loadedmetadata','playing','seeked']) document.addEventListener(name,e=>{
      if(e.target.tagName==='VIDEO')
        performance.mark('guest-'+name);
    },true);
  `});
  async function running(after,otherCard,settled=false,checkpoint=false,cover=false) {
    for(let i=0;i<100;i++){
      await delay(cover?12:80);
      const {result} = await send('Runtime.evaluate',{returnByValue:true,expression:`(()=>{
        if(performance.timeOrigin<=${after} || !!document.getElementById('home-start')!==${cover})return;
        const v=Array.from(document.querySelectorAll('video')).find(v=>{
          const r=v.getBoundingClientRect();
          return !v.paused && !v.seeking && v.readyState>=2 && r.top<innerHeight/2 && r.bottom>innerHeight/2;
        });
        if(v && v.currentTime>0 && (!${cover} || v.closest('#home-start')) && (!${settled} || (Math.abs(v.getBoundingClientRect().top)<1 &&
          !Array.from(document.querySelectorAll('video')).some(other=>other!==v&&!other.paused))))
          return {card:v.dataset.avatar,source:v.dataset.source,
          origin:performance.timeOrigin,time:v.currentTime,duration:v.duration,
          sampledAt:performance.timeOrigin+performance.now(),rate:v.playbackRate,loop:v.loop,
          decoderDelay:window.testGuestDelay?.(v),
          local:v.currentSrc.startsWith('blob:'),width:v.videoWidth,height:v.videoHeight,playing:Array.from(document.querySelectorAll('video')).filter(v=>!v.paused).length,
          swap:Math.round(performance.getEntriesByType('navigation')[0].responseStart),
          timings:performance.getEntries().filter(e=>e.entryType==='paint'||e.name.startsWith('guest-')||
          e.name.includes('hero-first-paint.js')).map(e=>[e.name.includes('hero-first-paint.js')? (e.name.includes('guestVideo=1')?'guest-fence':'fence'):e.name,
            Math.round(e.startTime),Math.round(e.duration)])};
      })()`});
      const sample = result.value;
      if (!sample || sample.card===otherCard) continue;
      // Avoid a zero restart looking like a valid pause or a loop at reload.
      if (checkpoint && (sample.time<Math.min(.5,sample.duration/3) ||
          sample.duration-sample.time<Math.min(1,sample.duration/2))) continue;
      return sample;
    }
    if (opera) await reportOpera();
    assert.fail('No visible playing video in the guest tab');
  }
  if (process.env.HAUAU_SECOND_TAB === '1') {
    // A second document on the local origin makes a tab-only match unsafe.
    await send('Target.createTarget',{url:new URL('favicon.png',url).href,background:true});
    await send('Page.bringToFront');
  }
  await send('Page.navigate',{url});
  await running(0);
  await delay(1100);
  if (process.env.HAUAU_LOOP === '1') {
    const probe = require('./support/hero_loop_probe.cjs');
    const {result} = await send('Runtime.evaluate',{awaitPromise:true,returnByValue:true,
      expression:`(${probe})()`});
    t.diagnostic('Loop '+JSON.stringify(result.value));
  }
  if (process.env.HAUAU_SOUND === '1') {
    // Click through Flutter. A direct call to the sound helper would miss
    // covered buttons, a mismatched player or a lost user gesture.
    const sound = async () => (await send('Runtime.evaluate',{returnByValue:true,expression:`(() => {
      const playing = [...document.querySelectorAll('video')].filter(v=>!v.paused);
      if (playing.length !== 1) return null;
      const video = playing[0], rect = video.getBoundingClientRect();
      window.firstSoundPlayer ??= new WeakRef(video);
      return {same:window.firstSoundPlayer.deref() === video, muted:video.muted,
        audible:[...document.querySelectorAll('video')].filter(v=>!v.muted && v.volume>0 && !v.paused).length,
        loads:performance.getEntriesByName('guest-loadstart').length,
        x:rect.left + 32, y:rect.bottom - 106};
    })()`})).result.value;
    const initial = await sound();
    assert.ok(initial?.muted);
    for (const muted of [false,true]) {
      for (const type of ['mousePressed','mouseReleased']) {
        await send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,x:initial.x,y:initial.y});
      }
      await delay(160);
      const result = await sound();
      assert.equal(result?.same,true,'speaker must keep the active video');
      assert.equal(result.muted,muted,'speaker tap');
      assert.equal(result.audible,muted?0:1);
      assert.equal(result.loads,initial.loads,'no additional video request during a sound change');
    }
    t.diagnostic('Speaker off/on/off on the same playing video');
  }
  if (background) {
    const active = await running(0);
    const inspect = async expression => (await send('Runtime.evaluate',{expression,returnByValue:true})).result.value;
    await inspect('window.testVideo = new WeakRef(Array.from(document.querySelectorAll("video")).find(v=>!v.paused))');
    const {targetId} = await send('Target.createTarget',{url:'about:blank',background:false});
    try {
      await delay(250);
      assert.equal(await inspect('document.hidden'),true);
      await delay(135000);
      assert.equal(await inspect('document.hidden'),true);
    } finally {
      await send('Target.closeTarget',{targetId});
      await send('Page.bringToFront');
    }
    const resumed = await running(active.origin-1);
    const sameVideo = await inspect('window.testVideo?.deref() === Array.from(document.querySelectorAll("video")).find(v=>!v.paused)');
    const loads = state => state.timings.filter(([name])=>name==='guest-loadstart').length;
    t.diagnostic(JSON.stringify({hiddenSeconds:135,sameDocument:resumed.origin===active.origin,
      sameVideo,loadStarts:[loads(active),loads(resumed)],seconds:[active.time,resumed.time],playing:resumed.playing}));
    assert.equal(resumed.origin,active.origin);
    assert.equal(sameVideo,true);
    assert.equal(resumed.playing,1);
    assert.equal(loads(resumed),loads(active));
  }
  await send('Page.startScreencast',{format:'jpeg',quality:90,maxWidth:260,maxHeight:240,everyNthFrame:1});
  await delay(160);
  const before = await running(0,undefined,false,true);
  const workerRunning = (await send('Target.getTargets')).targetInfos.some(info=>info.type==='service_worker');
  const delayMs = delayNeighbor ? 1200 : 800;
  if (delayGuestVideo || delayNeighbor) await send('Page.addScriptToEvaluateOnNewDocument',{
    source:`(${delayGuestSource})(${JSON.stringify(before.card)},${delayMs},${delayNeighbor})`
  });
  start=Date.now();
  await send('Page.reload',{ignoreCache:false});
  const after = await running(before.origin,undefined,false,false,early);
  let probe = after.decoderDelay;
  if (swipe) {
    // At handoff the guest can already scroll. Do not warm the neighbor
    // artificially by waiting for a later network or idle signal.
    const wheel = deltaY => send('Input.dispatchMouseEvent',{type:'mouseWheel',
      x:wide?width/2:240,y:wide?height/2:410,deltaX:0,deltaY});
    const states = async () => (await send('Runtime.evaluate',{returnByValue:true,expression:`[...document.querySelectorAll('video')].map(v=>[
      Math.round(v.getBoundingClientRect().top),v.readyState,v.paused,Math.round(v.currentTime*1000),v.preload,
      getComputedStyle(v).visibility])`})).result.value;
    const startState=await states();
    const at = Date.now()-start;
    await wheel(height+3);
    if(early)t.diagnostic('First wheel over live guest cover at '+at+' ms');
    const target = await running(before.origin,after.card,true);
    if (delayNeighbor) probe = target.decoderDelay;
    const middle=await states();
    await wheel(-(height+3));
    const back = await running(before.origin,target.card,true);
    t.diagnostic(JSON.stringify({at,startState,middle,back:await states()}));
    assert.ok(target.card && target.card!==after.card);
    assert.ok(back.card===after.card,'Active card changed on swipe back');
    assert.ok(back.source===after.source,'Active media changed on swipe back');
    assert.equal(back.origin,after.origin);
    assert.equal(back.width,after.width);
  }
  await delay(300);
  await send('Page.stopScreencast');
  if (opera) await reportOpera();
  // Sample the central image only. A black surface and an empty gradient
  // both have little local detail, even with controls at the edges.
  const samples = [], changes = [];
  let previous;
  for(const {timestamp,data} of frames) {
    const ms=Math.round(timestamp*1000-start);
    const pixels = await sharp(Buffer.from(data,'base64')).resize(128,128,{fit:'fill'}).greyscale().raw().toBuffer();
    let edges=0, motion=0;
    for(let y=32;y<96;y++) for(let x=45;x<83;x++){
      const i=y*128+x;
      if(Math.abs(pixels[i]-pixels[i-1])>6) edges++;
      if(previous && Math.abs(pixels[i]-previous[i])>8) motion++;
    }
    if(!previous || motion>=20) changes.push(ms);
    previous=pixels;
    samples.push([ms,edges]);
  }
  const gaps=samples.slice(1).map(([time],i)=> time-samples[i][0]);
  const motionGaps=changes.slice(1).map((time,i)=>time-changes[i]);
  assert.ok(before.card && before.card===after.card,'Active card changed');
  assert.ok(before.source && before.source===after.source,'Active media changed');
  const {card,source,...timing}=after;
  t.diagnostic(JSON.stringify({before:before.time,workerRunning,after:timing,frames:samples.length,first:samples[0],maxGap:Math.max(...gaps),
    maxMotionGap:Math.max(...motionGaps),movement:changes.length,
    blank:samples.filter(([,edges])=>edges<12).map(([ms])=>ms)}));
  assert.equal(after.width,before.width);
  assert.equal(after.height,before.height);
  assert.equal(after.duration,before.duration);
  assert.equal(after.playing,1);
  if (delayGuestVideo || delayNeighbor) {
    assert.ok(probe?.samePlayer && (delayNeighbor || probe.local===after.local),'Did not delay the intended guest player');
    assert.equal(probe.readyBeforeRelease,0,'Decoder received metadata before release');
    const started = delayNeighbor ? Math.max(probe.requested,probe.wheel) : probe.requested;
    assert.ok(probe.released-started>=delayMs-1 && probe.metadata>=probe.released,
      'Delayed metadata was not observed on the guest player');
    if (delayNeighbor) {
      const path = (await send('Runtime.evaluate',{returnByValue:true,expression:'window.testGuestDelay().path'})).result.value;
      t.diagnostic(JSON.stringify({neighbor:probe,path}));
      assert.ok(probe.held>1 && !probe.leftEarly && probe.frame>=probe.metadata,
        'Original guest player did not stay in place until the first decoded neighbor frame');
      assert.deepEqual(path,['down','original','neighbor','up','original']);
    }
  }
  t.diagnostic(JSON.stringify({width,height,...checkReloadPosition(before,after)}));
  assert.ok(samples.length>=3 && samples[0][0]<0,'Capture must begin before reload');
  assert.ok(changes.some(time=>time>after.swap) && changes.some(time=>time<0),'Missing video motion');
  assert.ok(samples.every(([,edges])=>edges>=12),'Empty feed frame');
});
