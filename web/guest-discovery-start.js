// Start at document load. Flutter adopts the playing element on a video reload.
(() => {
  const binding = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null');
  if (!binding) return;
  const project = binding.options.projectId;
  const key = 'hauau.guest.discovery.v1.' + project;
  const listeners = new Map(), requests = new Map();
  let port, worker, state, media, resume, failed = false, number = 0, poster, localPoster, startupTimer;
  let thumb, earlyImage, reloadPlayer, mediaOwner, shareReturn;
  const isFrame = value => typeof value === 'string' && /^data:image\/(?:webp|jpeg);base64,/.test(value);
  const allowed = () => !['hauau.de', 'www.hauau.de'].includes(location.hostname) ||
    localStorage.getItem('flutter.web_password_verified') === 'true';
  function store(value) {
    try {
      if (value) sessionStorage.setItem(key, JSON.stringify(value));
      else sessionStorage.removeItem(key);
    } catch (_) {}
  }
  function shell() {
    return location.hash.split('?')[0] === '#/explore' && document.getElementById('home-start');
  }
  function restoredMedia(row) {
    return row && resume?.id === row.id && state?.active &&
      resume.revision === state.revision &&
      (state.revision || (resume.video && resume.video === row.feedVideoUrl)) ? resume : null;
  }
  const navType = performance.getEntriesByType('navigation')[0]?.type;
  const backToFeed = navType === 'back_forward' && location.hash.split('?')[0] === '#/explore';
  const restoring = navType === 'reload' || backToFeed;
  function resumeVideo(row) {
    if (!row?.hasFeedVideo) return false;
    const saved = restoredMedia(row);
    if (typeof saved?.photos === 'boolean') return !saved.photos;
    if (saved?.video) return true;
    try {
      return localStorage.getItem('flutter.hauau.guestHeroPhotos.' + JSON.stringify([project, row.id])) !== 'true';
    } catch (_) { return false; }
  }
  function remember(savedMedia) {
    if (!state?.active) return store(null);
    store({revision:state.revision, pivot:state.pivot, selected:state.selected,
      active:state.active, thumb, media:savedMedia});
  }
  async function prepareThumb(blob, url, revision) {
    try {
      const bitmap = await createImageBitmap(blob);
      const scale = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      if (poster !== url || state?.revision !== revision) return;
      thumb = {url, revision, frame:canvas.toDataURL('image/webp', .8)};
      remember(resume);
    } catch (_) { /* The full cached picture remains available. */ }
  }
  function releasePlayer() {
    if (!reloadPlayer) return;
    const video = reloadPlayer;
    reloadPlayer = null;
    video.onplaying = video.onloadeddata = video.onloadedmetadata = video.onerror = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
    if (video.dataset.objectUrl) URL.revokeObjectURL(video.dataset.objectUrl);
  }
  function playerFor(id, url) {
    return reloadPlayer?.dataset.avatar === id && reloadPlayer.dataset.source === url
      ? reloadPlayer : null;
  }
  window.hauauGuestReloadPlayer = playerFor;
  function preparePlayer(row, panel) {
    let video = playerFor(row.id, row.feedVideoUrl);
    if (!video) {
      releasePlayer();
      video = reloadPlayer = document.createElement('video');
      video.dataset.avatar = row.id;
      video.dataset.source = row.feedVideoUrl;
      if (navType === 'reload') video.dataset.feedReload = 'true';
      video.defaultMuted = video.muted = true;
      video.loop = video.playsInline = true;
      video.preload = 'auto';
      // Keep using anonymous Storage requests for the public streaming source.
      if (new URL(row.feedVideoUrl).hostname === 'firebasestorage.googleapis.com') {
        video.crossOrigin = 'anonymous';
      }
      if (state.clipBytes) video.dataset.objectUrl = URL.createObjectURL(state.clipBytes);
      const source = new URL(video.dataset.objectUrl || row.feedVideoUrl);
      const saved = restoredMedia(row);
      const seconds = saved?.video === row.feedVideoUrl && Number.isFinite(saved.seconds) ? saved.seconds : 0;
      // Some HTTP media responses ignore a time fragment. Seek the actual
      // decoder as soon as its metadata is available, also on a URL retry.
      if (seconds > 0 && !backToFeed) source.hash = 't=' + seconds;
      if (backToFeed && seconds > 0) video.onloadedmetadata = () => {
        if (reloadPlayer === video && seconds < video.duration &&
            Math.abs(video.currentTime - seconds) > .035) video.currentTime = seconds;
      };
      video.onloadeddata = video.onplaying = () => {
        if (reloadPlayer !== video) return;
        const preview = video.closest('[data-guest-preview]');
        if (preview) { preview.hidden = false; window.hauauHeroMedia?.reveal(); }
      };
      video.onerror = () => {
        if (video.dataset.objectUrl) {
          URL.revokeObjectURL(video.dataset.objectUrl);
          delete video.dataset.objectUrl;
        } else if (video.crossOrigin === 'anonymous') {
          video.removeAttribute('crossorigin');
        } else { window.hauauHeroMedia?.reveal(); return; }
        const retry = new URL(row.feedVideoUrl);
        retry.hash = source.hash;
        video.src = retry.href;
        if (backToFeed && seconds > 0) video.currentTime = seconds;
      };
      video.src = source.href;
      if (backToFeed && seconds > 0) video.currentTime = seconds;
    }
    if (panel && !video.isConnected) {
      video.autoplay = true;
      panel.prepend(video);
      video.play().catch(() => {});
    }
    return video;
  }
  function redraw() {
    const host = shell();
    if (!host) return;
    const items = state?.active?.page.items;
    const row = items?.find(item => item.id === state.selected) || items?.[0];
    const url = row?.avatarImageUrl || row?.imageUrls?.[0];
    const panel = host.querySelector('[data-guest-preview]');
    if (!row || !panel) {
      if (panel) {
        panel.hidden = true;
        releasePlayer();
      }
      return;
    }
    let img = panel.querySelector('img');
    const saved = restoredMedia(row);
    const videoMode = resumeVideo(row);
    panel.querySelector('strong').textContent = row.nickname || row.firstName;
    panel.querySelector('span').textContent = row.shortBio || '';
    if (videoMode) {
      img.hidden = true;
      img.onload = null;
      if (!row.feedVideoUrl) { panel.hidden = true; return; }
      const player = preparePlayer(row, panel);
      panel.hidden = player.readyState < 2;
      if (!panel.hidden) window.hauauHeroMedia?.reveal();
      return;
    }
    if (row.feedVideoUrl) {
      const prepared = preparePlayer(row);
      if (panel.contains(prepared)) prepared.remove();
      if (!prepared.isConnected) prepared.pause();
    } else releasePlayer();
    img.hidden = false;
    const photo = saved?.photo && row.imageUrls?.includes(saved.photo) ? saved.photo : url;
    const preview = thumb?.url === url && thumb.revision === state.revision ? thumb.frame : null;
    const source = (photo === url && preview) || (photo === poster && localPoster) || (photo !== url && photo);
    if (earlyImage && earlyImage.getAttribute('src') === source && earlyImage !== img) {
      img.replaceWith(earlyImage);
      img = earlyImage;
    }
    if (source && img.getAttribute('src') !== source) img.src = source;
    panel.hidden = !(source && img.complete && img.naturalWidth);
    if (!panel.hidden) window.hauauHeroMedia?.reveal();
    img.onload = () => {
      if (state?.active && img.getAttribute('src') === source) {
        panel.hidden = false;
        window.hauauHeroMedia?.reveal();
      }
    };
  }
  function clearPoster() {
    if (localPoster?.startsWith('blob:')) URL.revokeObjectURL(localPoster);
    localPoster = poster = undefined;
  }
  function watchClip(id, url, version) {
    mediaOwner = 'guest/' + version + '/' + id;
    const row = state.active?.page.items.find(item => item.id === id);
    const saved = restoredMedia(row);
    window.hauauHeroMedia?.watch(mediaOwner, url, blob => {
      port?.postMessage({type:'clipBytes', version, id, url, blob});
    }, backToFeed && saved?.video === url && saved.seconds > 0);
  }
  function disconnect(returningFromShare = false) {
    if (mediaOwner) window.hauauHeroMedia?.watch(mediaOwner, null);
    mediaOwner = null;
    releasePlayer();
    clearTimeout(startupTimer);
    if (port) { port.postMessage({type:'close', returningFromShare}); port.close(); }
    port = worker = null;
    clearPoster();
    for (const wait of requests.values()) wait.reject(Error('Guest visit ended'));
    requests.clear();
    state = media = null;
    redraw();
  }
  function fallback() {
    window.hauauHeroMedia?.reveal();
    failed = true;
    disconnect();
    store(null);
    for (const fn of listeners.keys()) fn('fallback');
  }
  function open() {
    if (port || failed || !allowed() || !navigator.onLine) return !!port;
    try {
      let saved, name;
      try {
        saved = JSON.parse(sessionStorage.getItem(key));
        resume = saved?.media;
        thumb = saved?.thumb;
        // Decode while the worker confirms publication. The panel stays hidden until confirmed.
        const early = !resume?.video && thumb?.frame;
        if (location.hash.split('?')[0] === '#/explore' && isFrame(early)) {
          earlyImage = new Image();
          earlyImage.alt = '';
          earlyImage.decoding = 'sync';
          earlyImage.src = early;
          earlyImage.decode().catch(() => {});
        }
        name = sessionStorage.getItem(key + '.tab') || crypto.randomUUID();
        sessionStorage.setItem(key + '.tab', name);
      } catch (_) {}
      const script = new URL('guest-discovery-worker.js', document.baseURI);
      script.searchParams.set('sdk', binding.sdk);
      script.searchParams.set('build', binding.build);
      if (typeof SharedWorker === 'function') {
        worker = new SharedWorker(script, {name:name || crypto.randomUUID(), extendedLifetime:true});
        port = worker.port;
      } else {
        worker = new Worker(script);
        const channel = new MessageChannel();
        port = channel.port1;
        worker.postMessage(null, [channel.port2]);
      }
      worker.onerror = fallback;
      port.onmessageerror = fallback;
      port.onmessage = ({data}) => {
        if (data.type === 'fallback' || data.type === 'unavailable') return fallback();
        if (data.type === 'page') {
          const wait = requests.get(data.request);
          if (!wait) return;
          requests.delete(data.request);
          if (data.error) wait.reject(Error('Could not read the public feed'));
          else wait.resolve(JSON.stringify(data.page));
          return;
        }
        clearTimeout(startupTimer);
        const hadResult = !!state?.active;
        if (!hadResult && data.active && data.localCounts) {
          console.debug('Hauau Gast-Feed', JSON.stringify(data.localCounts));
        }
        const changed = state?.version !== data.version;
        if (changed) releasePlayer();
        if (changed || (data.photo && data.photo !== poster)) clearPoster();
        if (data.photo && !localPoster) {
          poster = data.photo;
          localPoster = data.blob ? URL.createObjectURL(data.blob) : data.photo;
        }
        state = data;
        const selected = data.active?.page.items.find(row => row.id === data.selected);
        if (selected?.feedVideoUrl && ['', '#', '#/', '#/explore'].includes(location.hash.split('?')[0])) {
          watchClip(selected.id, selected.feedVideoUrl, data.version);
          if (['', '#', '#/'].includes(location.hash) && !returningOwnerShell) {
            preparePlayer(selected);
          }
        } else if (mediaOwner) {
          window.hauauHeroMedia?.watch(mediaOwner, null);
          mediaOwner = null;
        }
        if (thumb && thumb.revision !== data.revision) thumb = null;
        if (data.blob && (thumb?.url !== poster || thumb?.revision !== data.revision)) {
          prepareThumb(data.blob, poster, data.revision);
        }
        remember(resume);
        redraw();
        if (data.active || (changed && hadResult)) {
          for (const [fn, seen] of listeners) {
            if (seen === data.version) continue;
            listeners.set(fn, data.version);
            fn('revision');
          }
        }
      };
      port.start();
      const reloadClip = restoring && resume?.video ? {id:resume.id, url:resume.video} : null;
      port.postMessage({type:'open', binding, saved, reloadClip, explore:location.hash.split('?')[0] === '#/explore'});
      startupTimer = setTimeout(fallback, 9000);
      return true;
    } catch (_) { fallback(); return false; }
  }
  window.hauauGuestShellReady = redraw;
  // The plug-in attaches its platform view after Flutter paints the card.
  // Release the reload cover only when that player's own frame is presentable.
  let pendingPlayer;
  window.hauauGuestWaitForVideo = (url, done) => {
    const host = shell();
    if (!host) { done(); return; }
    if (pendingPlayer?.url === url) return;
    pendingPlayer?.stop();
    let player, frameId;
    const observer = new MutationObserver(attach);
    function stop() {
      observer.disconnect();
      if (frameId != null) player?.cancelVideoFrameCallback?.(frameId);
      player?.removeEventListener('playing', presented);
      pendingPlayer = null;
    }
    function presented() {
      if (!host.isConnected || !player?.isConnected) { stop(); return; }
      if (player.seeking || player.paused || player.readyState < 2) {
        if (player.requestVideoFrameCallback) frameId = player.requestVideoFrameCallback(presented);
        return;
      }
      stop();
      done();
    }
    function attach() {
      if (!host.isConnected) { stop(); return; }
      if (player?.isConnected) return;
      player = [...document.querySelectorAll('video')].find(v =>
        !host.contains(v) && (v.dataset.source === url || v.currentSrc === url || v.src === url) && v.getBoundingClientRect().height);
      if (!player) return;
      if (player.requestVideoFrameCallback) frameId = player.requestVideoFrameCallback(presented);
      else if (!player.paused && player.readyState >= 2) requestAnimationFrame(presented);
      else player.addEventListener('playing', presented);
    }
    pendingPlayer = {url, stop};
    observer.observe(document.body, {subtree:true, childList:true});
    attach();
  };
  window.hauauGuestMedia = (id, photo, video, photos) => {
    if (typeof photos === 'boolean') media = {id, photo, video, photos};
  };
  window.hauauGuestResume = id => {
    const row = state?.active?.page.items.find(item => item.id === id);
    const saved = restoredMedia(row);
    if (!saved) return '';
    return JSON.stringify({
      photo:row.imageUrls?.includes(saved.photo) ? saved.photo : null,
      video:row.feedVideoUrl === saved.video ? saved.video : null, seconds:saved.seconds
    });
  };
  window.hauauGuestInitial = () => state?.active ? JSON.stringify(state.active.page) : '';
  window.hauauGuestSelected = () => state?.selected || '';
  window.hauauGuestPoster = url => url === poster && localPoster || url;
  window.hauauGuestSelect = id => { if (state?.selected !== id) port?.postMessage({type:'select',id}); };
  window.hauauGuestClip = (id,url) => {
    if (id === state?.selected && url) {
      watchClip(id, url, state.version);
      const row = state.active?.page.items.find(item => item.id === id);
      if (row && ['', '#', '#/'].includes(location.hash) && !returningOwnerShell) {
        preparePlayer({...row, feedVideoUrl:url});
      }
    }
    port?.postMessage({type:'clip',id,url});
  };
  window.hauauGuestWatch = (id, fn) => {
    if (id !== project || !open()) return null;
    listeners.set(fn, state?.active ? state.version : 0);
    if (state?.active) fn('revision');
    return () => {
      listeners.delete(fn);
      if (!listeners.size) { disconnect(); store(null); }
    };
  };
  window.hauauGuestRead = after => {
    const cursor = after ?? state?.active?.cursor ?? '';
    if (state?.active?.cursor === cursor) return Promise.resolve(JSON.stringify(state.active.page));
    if (!port) return Promise.reject(Error('Guest feed unavailable'));
    return new Promise((resolve,reject) => {
      requests.set(++number,{resolve,reject});
      port.postMessage({type:'read', cursor, request:number});
    });
  };
  // Both return paths require confirmation of the public directory revision.
  try {
    if (!restoring) {
      store(null);
      sessionStorage.removeItem(key + '.tab');
    }
    const route = location.hash.split('?')[0];
    if (route === '#/explore' || (['', '#', '#/'].includes(route) && !returningOwnerShell)) open();
  } catch (_) {}
  window.hauauGuestOpenShare = (id, url, returned) => {
    if (location.hash.split('?')[0] !== '#/explore' || !listeners.size ||
        !state?.active || state.selected !== id) return false;
    if (shareReturn) return true;
    shareReturn = returned;
    saveVisibleMedia();
    try { location.assign(url); }
    catch (error) { shareReturn = null; throw error; }
    return true;
  };
  function saveVisibleMedia() {
    const activeMedia = media || (reloadPlayer && shell() ?
      {id:reloadPlayer.dataset.avatar, video:reloadPlayer.dataset.source} : null);
    if (state?.active && activeMedia && activeMedia.id === state.selected && location.hash.split('?')[0] === '#/explore') {
      const row = state.active.page.items.find(item => item.id === activeMedia.id);
      if (row) {
        const saved = {...activeMedia, revision:state.revision};
        if (saved.photos === false) saved.video ||= row.feedVideoUrl;
        if (row.feedVideoUrl && saved.video === row.feedVideoUrl) {
          const previous = restoredMedia(row);
          const element = playerFor(row.id, saved.video) || [...document.querySelectorAll('video')].find(v =>
            (v.currentSrc === saved.video || v.src === saved.video) && v.getBoundingClientRect().height);
          if (element?.readyState >= 2) saved.seconds = element.currentTime;
          else if (previous?.video === saved.video) saved.seconds = previous.seconds;
        }
        resume = saved;
        remember(saved);
      }
    }
  }
  window.addEventListener('pagehide', event => {
    saveVisibleMedia();
    if (!(event.persisted && shareReturn)) disconnect(!!shareReturn);
  }, {capture:true});
  window.addEventListener('offline', fallback);
  window.addEventListener('storage', event => { if (!allowed()) fallback(); });
  // Release speculative work when the landing route resolves to a member area.
  setTimeout(() => { if (!listeners.size && port && !shell()) { disconnect(); store(null); } }, 30000);
  window.addEventListener('online', () => { failed = false; });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    const returned = shareReturn;
    shareReturn = null;
    if (returned) {
      if (!allowed() || !navigator.onLine) fallback();
      returned();
    } else if (listeners.size) fallback();
  });
})();
