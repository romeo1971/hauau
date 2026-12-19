// Opt-in local test. No image, URL, identifier or account value leaves this tab.
(() => {
  if (top !== self || !['localhost','127.0.0.1'].includes(location.hostname) ||
      location.port !== '8080' || !/^\/safari-check-[\w-]+\/$/.test(location.pathname) ||
      navigator.vendor !== 'Apple Computer, Inc.' || !/Macintosh.*Safari\//.test(navigator.userAgent)) return;
  const runId = /^\?check=private-home-(\d{2,8})$/.exec(location.search)?.[1];
  const key = 'hauau.check.' + location.pathname + (runId || '');
  if (runId) {
    // Let the background launcher recognize and close only its own tab.
    const title='Hauau · Safari-Test '+runId;
    const mark=()=>{if(document.title!==title)document.title=title;};
    addEventListener('DOMContentLoaded',()=>{
      mark();
      new MutationObserver(mark).observe(document.head,{childList:true,subtree:true,characterData:true});
    },{once:true});
  }
  const saved = JSON.parse(sessionStorage.getItem(key) || 'null');
  // A dedicated private run goes directly to the private card. Reloading
  // the public card here can cancel the private preload we want to measure.
  const plan = (saved && Date.now()-saved.at<150000 && saved) ||
    {checkedPublic:!!runId,checkedPrivate:false,steps:0,back:false};
  const reloaded=performance.getEntriesByType('navigation')[0]?.type==='reload';
  let activeTime=0, previousTime=performance.now(), hidden=document.hidden;
  let canMeasure=false, lastBackground=0, visibleSince=0;
  const m = {signed:0,controlled:0,public:0,private:0,ready:0,moving:0,dark:0,empty:0,hidden:0,
    footerOnly:0,guarded:0,still:0,firstActive:0,unreadable:0,first:0,ms:0,privateRead:0,privateBytes:0,privateGrant:0,privateUnknown:0,
    privateFrames:0,privateDark:0,privateMoving:0,privateReadsMiss:0,privateKeyed:0,privateNoKey:0,
    privateRepeatBytes:0,privateOtherBytes:0,privateSame:0,privateReturn:0,privateReload:0,
    privateFirst:0,privateGap:0,photo:0,publicFrames:0,lastPrivate:0,
    privateSelected:0,mounted:0,pendingRequests:0,targetBytes:0,privateChanges:0,
    flutter:0,cover:0,capture:0,queued:0,raf:0,drags:0,wheels:0,
    ticket:Number(!!sessionStorage.getItem('hauau.privateGallery.neighbors.v1')),neighborTake:0,
    neighborReply:0,neighborMiss:0,neighborLoad:0,videoSaved:0,videoMiss:0,sharedVideoHit:0,lostOwner:0,lostReader:0,
    readCandidate:0,readMissing:0,readTimeout:0,readRejected:0,readOther:0,readNoPort:0,readFail:0,forgotten:0,
    mediaRequest:0,localRange:0,storageFetch:0,passthrough:0,hit:0};
  plan.ranges ??= {};
  plan.salt ??= crypto.randomUUID();
  const pending=new Set();
  // Compare only within this test. Never log the input, digest or video data.
  async function identity(viewer,id,file,generation) {
    const data=new TextEncoder().encode(JSON.stringify([plan.salt,viewer,id,file,String(generation)]));
    const digest=await crypto.subtle.digest('SHA-256',data);
    return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  }
  let stopped=false, timer, last=null, lastTime, lastKey, started=0, reloadPending=false, inFlight=0;
  let passive=false, pendingDirection, reportedKey, motionAtChange=0;
  const cancel = new AbortController();
  const options = {capture:true,signal:cancel.signal};
  addEventListener('test-neighbor-take',()=>m.neighborTake++,options);
  addEventListener('test-neighbor-load',()=>m.neighborLoad++,options);
  for (const k of ['readCandidate','readMissing','readTimeout','readRejected','readOther','readNoPort','readFail','forgotten'])
    addEventListener('test-'+k,()=>m[k]++,options);
  const delay = n => new Promise(resolve => setTimeout(resolve,n));
  function report(event) {
    m.ms=Math.round(performance.now());
    m.pendingRequests=inFlight+pending.size;
    m.flutter=Number(!!document.querySelector('flutter-view'));
    m.cover=Number(!!document.getElementById('home-start'));
    m.capture=Number(document.documentElement.hasAttribute('data-home-swipe-start'));
    m.queued=Number(document.documentElement.hasAttribute('data-home-swipe'));
    return fetch('PROBE_RECEIVER',{method:'POST',credentials:'omit',referrerPolicy:'no-referrer',
      body:JSON.stringify({event,...m}),keepalive:true}).catch(()=>{});
  }
  async function finish(reason) {
    if (stopped) return;
    stopped=true;
    clearInterval(timer);
    cancel.abort();
    if (window.fetch===measuredFetch) window.fetch=originalFetch;
    if (XMLHttpRequest.prototype.open===measuredOpen) XMLHttpRequest.prototype.open=open;
    if (XMLHttpRequest.prototype.send===measuredSend) XMLHttpRequest.prototype.send=send;
    for (const restore of resetHooks) restore();
    if (reason==='manual' && m.signed) {
      sessionStorage.setItem(key,JSON.stringify({...plan,at:Date.now(),steps:0,back:false,checkedPrivate:false,
        pendingReload:!!plan.target}));
    } else sessionStorage.removeItem(key);
    await report(reason);
    if (reason==='manual') return;
    const reg = await navigator.serviceWorker?.getRegistration(location.href);
    if (reg && reg.scope === location.origin + location.pathname) await reg.unregister();
  }
  // A real wheel takes precedence. Keep observing the requested playback
  // while disabling all further synthetic actions in this document.
  addEventListener('wheel',e=>{
    if (!e.isTrusted || !e.deltaY || e.ctrlKey) return;
    passive=true;
    pendingDirection=e.deltaY>0?'down':'up';
  },options);
  for (const type of ['pointerdown','keydown']) {
    addEventListener(type,e=>{
      if (!e.isTrusted) return;
      if (e.key==='Escape') return finish('manual');
      if (type==='pointerdown' || !e.metaKey && !e.ctrlKey && !e.altKey) passive=true;
    },options);
  }
  addEventListener('pagehide',()=>{if(!reloadPending)finish('manual');},options);
  navigator.serviceWorker?.addEventListener('message',e=>{
    if (e.source === navigator.serviceWorker.controller &&
        ['mediaRequest','localRange','storageFetch','passthrough','neighborReply','neighborMiss',
          'lostOwner','lostReader'].includes(e.data?.hauauTest)) m[e.data.hauauTest]++;
  },options);
  const api = /^https:\/\/us-central1-hauau-dev\.cloudfunctions\.net\/avatarAccess(?:\?|$)/;
  function payload(body) {
    try {
      if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) body=new TextDecoder().decode(body);
      const request=JSON.parse(body).data;
      if (request?.action==='media') return request;
    } catch { /* An unknown payload must never count as a cache hit. */ }
  }
  async function mediaResult(value,request,viewer) {
    if (stopped) return;
    const r=value?.result || value?.data;
    if (!r?.mime?.startsWith('video/')) return;
    if (request?.videoCache && !request.offset) {
      if (typeof r.videoCacheKey==='string') m.privateKeyed++;
      else m.privateNoKey++;
    }
    if (r.unchanged) { m.privateGrant++; return; }
    if (typeof r.bytes!=='string') { m.privateUnknown++; return; }
    const size=Math.floor(r.bytes.length*3/4)-(r.bytes.endsWith('==')?2:r.bytes.endsWith('=')?1:0);
    m.privateBytes+=size;
    if (!viewer || !request?.avatarId || !request.key || !r.generation ||
        viewer!==window.memberHomeLogin?.()) { m.privateUnknown++; return; }
    if (request.avatarId!==window.privateHomeAvatar?.()) m.privateOtherBytes+=size;
    const slot=await identity(viewer,request.avatarId,request.key,r.generation);
    if (slot===plan.target) m.targetBytes+=size;
    const start=request.offset??0,end=start+size;
    if (!Number.isSafeInteger(start) || start<0 || end>r.length) {m.privateUnknown++;return;}
    const seen=plan.ranges[slot]??[];
    for (const [a,b] of seen) m.privateRepeatBytes+=Math.max(0,Math.min(end,b)-Math.max(start,a));
    const merged=[];
    for(const [a,b] of [...seen,[start,end]].sort((x,y)=>x[0]-y[0])) {
      const prior=merged.at(-1);
      if (prior && prior[1]>=a) prior[1]=Math.max(prior[1],b);
      else merged.push([a,b]);
    }
    plan.ranges[slot]=merged;
  }
  function observe(promise) {
    pending.add(promise);
    promise.catch(()=>m.privateUnknown++).finally(()=>pending.delete(promise));
  }
  const originalFetch=window.fetch;
  const measuredFetch=window.fetch=function(input,...args){
    const measure=!stopped && api.test(input?.url || input);
    const viewer=measure && window.memberHomeLogin?.();
    let body;
    if(measure) {
      try {body=args[0]?.body ?? input.clone().text().catch(()=>null);} catch {}
    }
    const res=originalFetch.call(this,input,...args);
    if (measure) observe(res.then(response=>response.clone().json())
      .then(async value=>mediaResult(value,payload(await body),viewer)));
    return res;
  };
  const tracked=new WeakSet();
  const open=XMLHttpRequest.prototype.open;
  const measuredOpen=XMLHttpRequest.prototype.open=function(method,url,...args){
    if (!stopped && api.test(url)) tracked.add(this);
    else tracked.delete(this);
    return open.call(this,method,url,...args);
  };
  const send=XMLHttpRequest.prototype.send;
  const measuredSend=XMLHttpRequest.prototype.send=function(body){
    if (tracked.has(this)) {
      inFlight++;
      const viewer=window.memberHomeLogin?.(),request=payload(body);
      this.addEventListener('loadend',()=>{
        inFlight--;
        try {observe(mediaResult(this.responseType==='json'?this.response:JSON.parse(this.responseText),request,viewer));}
        catch {m.privateUnknown++;}
      },{once:true});
    }
    return send.apply(this,arguments);
  };
  const canvas=document.createElement('canvas');
  canvas.width=16;canvas.height=24;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  let shownFrames=0, frameVideo, currentFile, currentStamp, seenTarget=false;
  let previousPixels, previousClock, changedFrames=0;
  function watchFrames(video) {
    if (frameVideo===video) return;
    frameVideo=video;
    shownFrames=0;
    previousPixels=null;
    changedFrames=0;
    let prior;
    function frame(_,metadata) {
      if (stopped || frameVideo!==video) return;
      if (prior!==metadata.mediaTime && video===last && m.private && !video.paused) {
        shownFrames++;
        m.privateMoving++;
        prior=metadata.mediaTime;
      }
      video.requestVideoFrameCallback(frame);
    }
    video?.requestVideoFrameCallback?.(frame);
  }
  function cardFile(id) {
    try {
      const file=JSON.parse(sessionStorage.getItem('hauau.privateGallery.connection.v1'))?.homeFile;
      const [project,uid,login,avatar]=JSON.parse(file.scope);
      if (id===avatar && file.video && file.key && file.generation &&
          JSON.stringify({project,uid,login})===window.memberHomeLogin?.()) return file;
    } catch {}
  }
  function centered(el) {
    const b=el.getBoundingClientRect();
    for (let node=el;node;node=node.parentElement || node.getRootNode()?.host) {
      const style=getComputedStyle(node);
      if (style.visibility!=='visible' || style.display==='none' || Number(style.opacity)===0) return false;
    }
    return b.width>80 && b.height>80 && b.left<innerWidth/2 && b.right>innerWidth/2 &&
      b.top<innerHeight/2 && b.bottom>innerHeight/2;
  }
  function sample() {
    if (stopped) return;
    const now=performance.now();
    if (!document.hidden && !hidden) activeTime+=Math.min(now-previousTime,1500);
    previousTime=now;
    // A covered Safari window can spend hours without a single paint.
    // Charge only actual observation time, never elapsed hidden time.
    if (activeTime>150000) return finish('timeout');
    if (!['','#','#/','#/home'].includes(location.hash.split('?')[0])) return finish('route');
    m.signed=Number(!!window.hauauAvatarViewer?.() && !!window.memberHomeLogin?.() &&
      window.hauauAvatarViewer?.()===window.memberHomeLogin?.());
    m.controlled=Number(!!window.hauauHeroMedia?.localRanges?.());
    if (document.hidden) {
      if (!hidden || !m.hidden) report('hidden');
      hidden=true;
      m.hidden++;
      // Do not change visibility. An inactive full-screen Safari window can
      // still present new frames. Observe them separately from foreground time.
      if (now-lastBackground>2500 && m.hidden<=24) {
        lastBackground=now;
        report('sampling');
      }
    }
    if (hidden && !document.hidden) {
      visibleSince=now;
      report('visible');
    }
    hidden=document.hidden;
    canMeasure=false;
    const privateId=window.privateHomeAvatar?.();
    const active=privateId && window.hauauPrivateGalleryStart?.soundVideo?.(privateId);
    m.privateSelected=Number(!!privateId);
    m.mounted=Number(!!active);
    const v=active && !active.paused && centered(active) ? active :
      [...document.querySelectorAll('video')].find(v=>!v.paused && centered(v));
    const file=privateId && active && active===v && cardFile(privateId);
    const frame=document.querySelector('#home-start main [data-guest-preview] img[data-video-frame=reload]');
    const restored=!!frame?.naturalWidth && centered(frame);
    if (restored) m.still++;
    m.private=m.public=m.photo=0;
    if (!v || v.readyState<2 || !v.videoWidth || v.seeking) {
      const photo=m.signed && [...document.images].find(img=>img.naturalWidth &&
        !img.hasAttribute('data-video-frame') && centered(img));
      const selected=photo && (privateId || sessionStorage.getItem('hauau.home.private.'+window.memberHomeLogin()+'.public'));
      if (selected) {
        m.photo=1;
        canMeasure=!!photo;
        if (seenTarget && selected!==lastKey) plan.leftPrivate=true;
        if (last!==photo || lastKey!==selected) {
          last=photo; lastKey=selected; started=now;
        }
        watchFrames(null);
        return;
      }
      m.empty++;
      // Distinguish an unavailable decoder from a missing card. These
      // DOM counters do not claim that Safari composited a particular pixel.
      const shown=el=>!!el?.getClientRects().length && getComputedStyle(el).visibility==='visible';
      const nav=document.querySelector('.hauau-start-nav:not([hidden])');
      const main=document.querySelector('#home-start main');
      if (!restored && shown(nav) && main && !shown(main)) {
        if (window.hauauHeroMedia?.guestPaintBlocked?.() || window.hauauHeroMedia?.privatePaintBlocked?.()) m.guarded++;
        else m.footerOnly++;
      }
      if (privateId && !restored &&
          !window.hauauHeroMedia?.privatePaintBlocked?.()) m.privateGap++;
      return;
    }
    const id=privateId ? (file && privateId) : v.dataset.avatar;
    if (!id || !m.signed) return;
    m.private=Number(!!privateId);m.public=1-m.private;
    if (file) {
      if (!m.privateFirst) m.privateFirst=Math.round(now);
      if (!currentFile || currentFile.scope!==file.scope || currentFile.key!==file.key ||
          currentFile.generation!==file.generation) {
        currentFile=file;
        currentStamp=null;
        observe(identity(window.memberHomeLogin(),id,file.key,file.generation).then(stamp=>{
          if(currentFile===file)currentStamp=stamp;
        }));
      }
    }
    if (!m.first) {
      m.first=Math.round(performance.now());
      m.firstActive=Math.round(activeTime);
      if (reloaded && !m.private) plan.checkedPublic=true;
    }
    if (v!==last || lastKey!==id) {
      last=v;lastKey=id;started=performance.now();motionAtChange=m.moving;
    } else if(v.currentTime!==lastTime)m.moving++;
    lastTime=v.currentTime;
    m.ready++;
    canMeasure=true;
    watchFrames(file?v:null);
    try {
      ctx.drawImage(v,0,0,16,24);
      const rgba=ctx.getImageData(0,0,16,24).data;
      const dark=rgba.every((x,i)=>i%4===3 || x<12);
      if (dark) m.dark++;
      if (file) {
        m.privateFrames++;
        if (dark) m.privateDark++;
        if (!dark && previousPixels && previousClock!==v.currentTime &&
            rgba.some((x,i)=>Math.abs(x-previousPixels[i])>4)) {
          m.privateChanges++;
          changedFrames++;
        }
        previousPixels=dark?null:rgba;
        previousClock=v.currentTime;
        if ((shownFrames>=2 || changedFrames>=2) && currentStamp) {
          m.lastPrivate=1;
          if (plan.target===currentStamp) {
            m.privateSame=1;
            if (!seenTarget && plan.pendingReload && reloaded && !m.publicFrames) m.privateReload=1;
            if (seenTarget && plan.leftPrivate) m.privateReturn=1;
            seenTarget=true;
            plan.leftPrivate=false;
          } else if (seenTarget) plan.leftPrivate=true;
        }
      } else {
        m.publicFrames++;
        if(seenTarget)plan.leftPrivate=true;
      }
    } catch {m.unreadable++;canvas.width=16;}
    if (passive && reportedKey!==id && m.moving-motionAtChange>=2 &&
        (!file || currentStamp && (shownFrames>=2 || changedFrames>=2))) {
      if (file && !plan.target) plan.target=currentStamp;
      reportedKey=id;
      report(pendingDirection || 'sampling');
      pendingDirection=null;
    }
  }
  const resetHooks=[];
  function hooks() {
    if (window.hauauPrivateGalleryFile && !window.hauauPrivateGalleryFile.probe) {
      const read=window.hauauPrivateGalleryFile;
      const wrapped=window.hauauPrivateGalleryFile=async function(...args) {
        const reply=await read.apply(this,args);
        if (args[3]?.startsWith('video/') && args[4]?.length && !args[6]) {
          if (reply) m.videoSaved++;
          else m.videoMiss++;
        } else if (args[5] && reply && JSON.parse(reply).mime?.startsWith('video/')) m.sharedVideoHit++;
        return reply;
      };
      wrapped.probe=true;
      resetHooks.push(()=>{if(window.hauauPrivateGalleryFile===wrapped)window.hauauPrivateGalleryFile=read;});
    }
    const media=window.hauauHeroMedia;
    if (media && !media.watch.probe) {
      const watch=media.watch;
      media.watch=function(...args){
        const used=watch.apply(this,args);
        if(used && args[6]?.size)m.hit++;
        return used;
      };
      const wrapped=media.watch;
      wrapped.probe=true;
      resetHooks.push(()=>{if(media.watch===wrapped)media.watch=watch;});
    }
    if (window.hauauVideoRead && !window.hauauVideoRead.probe) {
      const read=window.hauauVideoRead;
      window.hauauVideoRead=async function(...args) {
        const bytes=await read.apply(this,args);
        if(bytes?.length)m.privateRead++;
        else m.privateReadsMiss++;
        return bytes;
      };
      const wrapped=window.hauauVideoRead;
      wrapped.probe=true;
      resetHooks.push(()=>{if(window.hauauVideoRead===wrapped)window.hauauVideoRead=read;});
    }
  }
  // Keep the gesture inside the test document. Do not send OS input or
  // change focus. Once Flutter owns the deck, a drag exercises the same
  // normal PageView that a mouse uses, independently of wheel preloading.
  function drag(target,sign,x) {
    const y=f=>Math.round(innerHeight*(sign===1?f:1-f));
    const point=(type,f,button,buttons)=>target.dispatchEvent(new PointerEvent(type,{
      view:window,clientX:x,clientY:y(f),pointerId:1,pointerType:'mouse',
      isPrimary:true,bubbles:true,cancelable:true,composed:true,button,buttons
    }));
    point('pointerdown',.72,0,1);
    for (const f of [.65,.49,.33,.22]) point('pointermove',f,-1,1);
    point('pointerup',.22,0,0);
  }
  document.addEventListener('visibilitychange',sample,options);
  let lastPaint=-Infinity;
  function raf() {
    if (stopped || passive) return;
    lastPaint=performance.now();
    m.raf++;
    requestAnimationFrame(raf);
  }
  const deckRendering = () => performance.now()-lastPaint<500 &&
    (!document.hidden || !document.getElementById('home-start'));
  requestAnimationFrame(raf);
  timer=setInterval(()=>{hooks();sample();},100);
  report('start');
  async function run() {
    let before, wait=activeTime, sentHidden=false;
    while (!stopped) {
      await delay(250);
      if (stopped || passive) break;
      if (activeTime-wait>18000) return finish(!m.signed?'unauthenticated':'stalled');
      // Safari can keep the HTML player running while the covered Flutter
      // view receives no animation frames. Never leave a wheel event queued
      // for when the user eventually returns to that window.
      if (!canMeasure || !deckRendering()) continue;
      if (sentHidden && !document.hidden && before===lastKey && performance.now()-visibleSince>2000 &&
          !document.documentElement.hasAttribute('data-home-swipe')) {
        plan.steps+=plan.back?1:-1;
        sentHidden=false;
        before=null;
      }
      // A deck can end before six steps. Count only completed changes
      // and test the reverse direction from the last reachable card.
      if (before && before===lastKey && !plan.back && plan.steps>1 &&
          activeTime-wait>9500 && last?.isConnected && !last.paused) {
        plan.steps--;
        plan.back=true;
        before=null;
        wait=activeTime;
      }
      if (!m.signed || !m.controlled || !lastKey || lastKey===before || last?.paused ||
          !last?.isConnected || (!m.photo && (!m.public && !m.private || m.moving-motionAtChange<3)) ||
          (m.private && (!currentStamp || (shownFrames<2 && changedFrames<2))) || performance.now()-started<550 ||
          !document.querySelector('flutter-view')) continue;
      const observed=lastKey;
      if (pending.size) await Promise.race([Promise.allSettled([...pending]),delay(250)]);
      if (stopped || passive || !canMeasure) continue;
      await report('sampling');
      if(stopped || passive || !canMeasure || observed!==lastKey || !deckRendering()) continue;
      const check=m.private?'checkedPrivate':'checkedPublic';
      if (!m.photo && !plan[check]) {
        // Never count an aborted download as a warm refresh.
        if (inFlight || pending.size) continue;
        if (m.private && (!currentStamp || (shownFrames<2 && changedFrames<2))) continue;
        if (m.private) {
          plan.target=currentStamp;
          plan.pendingReload=true;
          plan.privateIndex=plan.steps;
        }
        plan[check]=true;
        sessionStorage.setItem(key,JSON.stringify({...plan,at:Date.now()}));
        reloadPending=true;
        // report() uses keepalive. Don't yield between committing the
        // measured card and its reload, even on a slow diagnostic server.
        report('reload');
        location.reload();
        return;
      }
      if (plan.pendingReload && !m.privateReload) continue;
      if (plan.steps>=6 || (plan.checkedPrivate && plan.steps>plan.privateIndex)) plan.back=true;
      if (plan.back && !plan.steps) return finish('end');
      const sign=plan.back?-1:1;
      const x=Math.floor(innerWidth/2),y=Math.floor(innerHeight/2);
      let target=document.elementFromPoint(x,y);
      const inner=target?.shadowRoot?.elementFromPoint?.(x,y);
      if (inner) target=inner;
      if (!target || !m.signed || !canMeasure || stopped) continue;
      if (document.documentElement.hasAttribute('data-home-swipe') ||
          target.closest?.('button,a,input,iframe,[data-panel-paint],.hauau-start-nav')) continue;
      const useDrag=document.hidden && !document.getElementById('home-start') &&
        !document.documentElement.hasAttribute('data-home-swipe-start') &&
        target.getRootNode({composed:true})===document;
      before=lastKey;wait=activeTime;sentHidden=document.hidden;
      plan.steps+=sign;
      if (useDrag) m.drags++; else m.wheels++;
      report(sign===1?'down':'up');
      if(useDrag)drag(target,sign,x);
      else target.dispatchEvent(new WheelEvent('wheel',{view:window,clientX:x,clientY:y,
        bubbles:true,cancelable:true,composed:true,deltaY:sign*(innerHeight+3),deltaMode:0}));
    }
  }
  run().catch(()=>finish('error'));
})();
