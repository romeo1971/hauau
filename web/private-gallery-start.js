// The tab stores layout and playback, never the private picture or its URL.
// The old worker returns those only after this reload's access and file check.
(() => {
  const marker = 'hauau.privateGallery.connection.v1', checkpoint = 'hauau.privateGallery.reload.v1';
  const config = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null');
  if (!window.hauauPrivateGalleryConnection || !config || typeof SharedWorker !== 'function') return;
  const read = (storage,key) => {
    try { return JSON.parse(storage.getItem(key)); } catch (_) { return null; }
  };
  const route = () => {
    const url = new URL(location.hash.slice(1) || '/',location.origin);
    if (url.pathname === '/' || url.pathname === '/home') return window.privateHomeAvatar?.() || null;
    if (url.pathname === '/avatar-chat') return url.searchParams.get('avatarId');
    try { return /^\/feed\/[^/]+$/.test(url.pathname) ? decodeURIComponent(url.pathname.slice(6)) : null; }
    catch (_) { return null; }
  };
  function current(scope) {
    const [project,uid,login,id] = JSON.parse(scope);
    if (!navigator.onLine || id !== route() || project !== config.options.projectId ||
        (['www.hauau.de','hauau.de'].includes(location.hostname) &&
          localStorage.getItem('flutter.web_password_verified') !== 'true')) return false;
    const viewer = window.hauauAvatarViewer?.();
    const account = viewer === undefined ? read(localStorage,'hauau.profile.login.'+project) : JSON.parse(viewer);
    return account?.uid === uid && account.login === login && account.project === project &&
      (viewer !== undefined || account.member === true);
  }
  let saved = read(sessionStorage,checkpoint), early, live, shell, controlsReady;
  let pausedVideo;
  function dropVideo(scope) {
    if (!pausedVideo || (scope && pausedVideo.scope !== scope)) return;
    const el = pausedVideo.element;
    pausedVideo = null;
    el.removeAttribute('src');
    el.load();
  }
  sessionStorage.removeItem(checkpoint);
  const stateKey = file => 'private.video.'+file.scope+'.'+file.key;
  function saveVideo(file) {
    const el = file?.element;
    if (file?.video && el.readyState >= 2 && !el.seeking) {
      sessionStorage.setItem(stateKey(file),JSON.stringify([file.generation,Math.round(el.currentTime*1000),!el.paused]));
    }
  }
  function stop() {
    if (early) {
      early.ownerHandoff?.(false);
      early.events?.abort();
      if (early.video) early.element.pause();
      early.element.remove();
    }
    early = saved = null;
    shell?.remove(); shell = null;
    window.hauauPrivateGalleryConnection.end();
    window.hauauHeroMedia?.reveal();
  }
  function medium(scope,key,generation,url,video) {
    const element = document.createElement(video ? 'video' : 'img');
    const file = {scope,key,generation,url,video,element};
    element.style.cssText = 'display:block;width:100%;height:100%;object-fit:cover;pointer-events:none';
    if (video) {
      element.autoplay = element.loop = element.playsInline = true;
      element.defaultMuted = element.muted = true;
      element.preload = 'auto';
      const position = read(sessionStorage,stateKey(file));
      if (position?.[0] === generation && Number.isFinite(position[1]) && position[1] > 0) {
        element.addEventListener('loadedmetadata',() => {
          const seconds = position[1] / 1000;
          if (seconds < element.duration) element.currentTime = seconds;
        },{once:true});
      }
    } else element.alt = '';
    element.src = url;
    if (video) element.play().catch(() => {});
    return file;
  }
  function show(file, profile) {
    if (!document.body || !window.hauauFeedControls || !document.getElementById('home-intro') || early !== file || !saved || !current(file.scope) || shell) return;
    if (file.ownerHandoff) return;
    if (profile.isOwner && new URLSearchParams(location.hash.split('?')[1]).get('view') === 'owner') {
      file.ownerHandoff = window.hauauOwnerPhoto?.storageSurface(file.scope,file.element,file.video);
      if (file.ownerHandoff) return;
      // The file grant can outlive the separate owner directory connection.
      // Its verified frame and caption can already serve the returning owner.
    }
    const {layout,labels} = saved;
    const outer = shell = document.createElement('section');
    outer.id = 'private-gallery-start';
    const homeId = window.privateHomeAvatar?.();
    if (homeId) outer.dataset.privateHomeStart = homeId;
    outer.dir = labels.rtl ? 'rtl' : 'ltr';
    outer.style.bottom = layout.bottom+'px';
    outer.append(document.getElementById('home-intro').content.cloneNode(true));
    const panel = outer.querySelector('[data-guest-preview]');
    panel.hidden = false;
    panel.querySelector('img').replaceWith(file.element);
    function onTool(action) {
      if (early !== file || !current(file.scope)) return stop();
      file.action ??= action;
    }
    const [project,uid,login,id] = JSON.parse(file.scope);
    const controls = window.hauauFeedControls({
      rich:true, signal:file.events.signal, onTool,
      account:() => JSON.stringify({project,uid,login}),
      portrait:image => { image.hidden = true; }
    });
    const row = {id,firstName:profile.name,shortBio:[profile.bio,profile.greeting].filter(Boolean).join('\n')};
    controls.drawCaption(panel,row,true);
    controls.drawToolbar(outer,row,file.video,
      profile.media.some(item=>item.type==='image') && profile.media.some(item=>item.type==='video'));
    outer.querySelector('[data-home-menu]').onclick = () => onTool('menu');
    controls.drawRail(panel,row,id,true,{
      favoriteSelected:profile.favorite === true,
      labels:{...labels, likeListing:labels.likeListing || '', unlikeListing:labels.likeListing || ''}
    },false);
    document.body.append(outer);
    performance.mark('hauau-private-gallery-ready');
    window.hauauHeroMedia?.reveal();
  }
  function resume(data) {
    if (!saved) return;
    if (data.stop || !current(saved.scope) || !data.profile ||
        (window.privateHomeAvatar?.() && data.profile.favorite !== true)) return stop();
    const file = early = medium(saved.scope,saved.key,saved.generation,data.url,saved.video);
    file.events = new AbortController();
    const ready = () => {
      if (!file.video || (file.element.readyState>=2 && !file.element.seeking && !file.element.paused)) {
        controlsReady.then(() => show(file,data.profile));
      }
    };
    file.element.addEventListener('error',()=>{if (early===file) stop();},{once:true,signal:file.events.signal});
    if (file.video) {
      for (const event of ['loadeddata','seeked','playing']) file.element.addEventListener(event,ready,{signal:file.events.signal});
    } else file.element.decode().then(ready,()=>{if (early===file) stop();});
    if (file.video) ready();
  }
  function mount(slot,scope,key,generation,url,video,labels,onAction,onError,onFrame) {
    const reuse = early && early.scope===scope && early.key===key && early.generation===generation && early.url===url;
    // mount receives the URL only after the foreground grant and file check.
    const returning = video && pausedVideo?.scope === scope && pausedVideo.key === key &&
      pausedVideo.generation === generation && pausedVideo.url === url && !pausedVideo.element.error;
    const file = reuse ? early : returning ? pausedVideo : medium(scope,key,generation,url,video);
    if (file === pausedVideo) pausedVideo = null;
    else if (video) dropVideo();
    file.labels = labels;
    const el = file.element, listeners = new AbortController();
    el.addEventListener('error',onError,{signal:listeners.signal});
    const observer = new ResizeObserver(() => {
      if (!slot.isConnected || slot.clientWidth === 0 || slot.clientHeight === 0) return;
      observer.disconnect();
      if (reuse && early !== file) return;
      if (live && live !== file && live.video) live.element.pause();
      if (reuse && shell) {
        shell.setAttribute('data-handoff','');
        shell.dispatchEvent(new Event('hauau-avatar-handoff'));
      }
      live = file;
      if (early === file) { file.events.abort(); early = null; }
      if (el.isConnected && slot.moveBefore) slot.moveBefore(el,null);
      else slot.append(el);
      if (video && el.paused) el.play().catch(() => {});
      if (onFrame) {
        const presented = () => {
          if (listeners.signal.aborted || el.parentNode !== slot) return;
          el.style.opacity = '';
          onFrame();
        };
        // The authorized swipe frame underneath stays visible until this
        // element has actually presented, including a buffered video.
        el.style.opacity = '0';
        if (!video) el.decode().then(presented, () => {});
        else if (el.requestVideoFrameCallback) el.requestVideoFrameCallback(presented);
        else if (el.readyState >= 2 && !el.seeking) requestAnimationFrame(presented);
        else el.addEventListener('loadeddata',presented,{once:true,signal:listeners.signal});
      }
      if (file.ownerHandoff) file.action = file.ownerHandoff(true);
      if (saved) stop();
      if (video ? el.error : el.complete && !el.naturalWidth) onError();
      if (file.action && current(scope)) onAction(file.action);
    });
    observer.observe(slot);
    return () => {
      observer.disconnect();
      listeners.abort();
      el.style.opacity = '';
      if (live === file) { saveVideo(file); live = null; }
      if (video) el.pause();
      el.remove();
      if (video && !el.error && navigator.onLine && window.hauauPrivateGalleryConnection.owns(scope)) {
        dropVideo();
        pausedVideo = file;
      }
    };
  }
  window.hauauPrivateGalleryStart = {
    mount,dropVideo,
    dismiss(id) { if (saved && JSON.parse(saved.scope)[3] === id) stop(); },
    get pending() {
      // The owner renderer mounts the same verified file in its own shell.
      // Let that complete frame release the paint fence before Flutter adopts it.
      return !!saved && !shell && !early?.element.closest('#home-start[data-owner-avatar]');
    }
  };
  window.addEventListener('offline', () => dropVideo());
  window.addEventListener('pagehide', () => dropVideo());
  function invalidate() { if (saved && !current(saved.scope)) stop(); }
  for (const event of ['hashchange','storage','offline','hauau-avatar-viewer']) window.addEventListener(event,invalidate);
  window.addEventListener('pagehide',event => {
    const file = live || early, markerData = read(sessionStorage,marker);
    if (!event.persisted && !file && saved && current(saved.scope)) {
      sessionStorage.setItem(checkpoint,JSON.stringify(saved));
      return;
    }
    if (event.persisted || !file || !markerData || markerData.scope!==file.scope || !current(file.scope)) return;
    const el = file.element, rect = el.getBoundingClientRect();
    if (!el.isConnected || !rect.width || !rect.height || rect.bottom<=0 || rect.top>=innerHeight ||
        (file.video ? el.readyState<2 : !el.naturalWidth)) return;
    // The profile view may have released its own navigation hint. Record only
    // the still signed-in viewer that actually presented this private file.
    const viewer = JSON.parse(window.hauauAvatarViewer?.() || 'null');
    if (viewer) {
      const loginKey = 'hauau.profile.login.'+viewer.project;
      const prior = read(localStorage,loginKey);
      if (prior && (prior.uid !== viewer.uid || prior.login !== viewer.login)) return;
      localStorage.setItem(loginKey,JSON.stringify({...viewer,member:true}));
    }
    saveVideo(file);
    const nav = document.querySelector('.hauau-start-nav');
    const bottom = nav?.getBoundingClientRect().height || 0;
    const {scope,key,generation,video} = file;
    sessionStorage.setItem(checkpoint,JSON.stringify({scope,key,generation,video,name:markerData.name,
      hash:location.hash,labels:file.labels || saved?.labels,layout:{bottom},at:Date.now()}));
  });
  try {
    if (!saved || performance.getEntriesByType('navigation')[0]?.type !== 'reload' || !saved.layout || !saved.labels || saved.hash !== location.hash ||
        Date.now()-saved.at < 0 || Date.now()-saved.at > 5000 || !current(saved.scope) ||
        !window.hauauPrivateGalleryConnection.resume(saved.scope,saved.name,saved.key,saved.generation,resume)) {
      saved = null;
    } else {
      // Start the existing control font while the server checks the grant.
      // A decoded photo with invisible navigation is not a complete frame.
      const font = document.createElement('link');
      font.rel = 'preload';
      font.as = 'font';
      font.crossOrigin = 'anonymous';
      font.href = 'assets/fonts/MaterialIcons-Regular.otf';
      document.head.append(font);
      controlsReady = new Promise(resolve => {
        const load = () => Promise.allSettled([
          document.fonts.load('24px HauauMaterial'),
          document.fonts.load('14px "Plus Jakarta Sans"')
        ]).then(resolve);
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',load,{once:true});
        else load();
      });
      // The live grant or the Flutter gate settles this request. A slow
      // confirmation must still be able to publish the authorized first frame.
    }
  } catch (_) { saved=null; }
})();
