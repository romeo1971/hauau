// Start at document load. Flutter adopts the playing element on a video reload.
(() => {
  const binding = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null');
  if (!binding) return;
  const project = binding.options.projectId;
  const visits = new Map();
  const visibleScope = () => typeof publicAvatarVisit === 'function' ? publicAvatarVisit() : '';
  function visit(scope = '') {
    if (visits.has(scope)) return visits.get(scope);
    const api = {};
    visits.set(scope, api);
    start(api, scope);
    return api;
  }
  function start(api, scope) {
  const key = 'hauau.guest.discovery.v1.' + project + (scope ? '.' + binding.build + '.' + scope : '');
  const lastAvatar = 'hauau.publicAvatar.last.' + project;
  function account() {
    try {
      const login = JSON.parse(localStorage.getItem('hauau.profile.login.' + project));
      return login ? JSON.stringify({project:login.project, uid:login.uid, login:login.login}) : null;
    } catch (_) { return null; }
  }
  const foreground = () => scope === visibleScope();
  const avatarRoute = () => foreground() && (!!scope || location.hash.split('?')[0] === '#/explore');
  const events = scope ? new AbortController() : null;
  const listeners = new Map(), requests = new Map();
  let port, worker, state, media, resume, failed = false, number = 0, poster, localPoster, startupTimer;
  let thumb, earlyImage, reloadPlayer, mediaOwner, shareReturn, previousClip;
  const isFrame = value => typeof value === 'string' && /^data:image\/(?:webp|jpeg);base64,/.test(value);
  const allowed = () => !['hauau.de', 'www.hauau.de'].includes(location.hostname) ||
    localStorage.getItem('flutter.web_password_verified') === 'true';
  function store(value) {
    try {
      if (value) {
        sessionStorage.setItem(key, JSON.stringify(value));
        if (scope && value.active?.page?.items?.some(row => row.id === scope)) {
          localStorage.setItem(lastAvatar, JSON.stringify({id:scope, build:binding.build,
            revision:value.revision, active:value.active, selected:scope, thumb:value.thumb, media:value.media && {...value.media,frame:undefined}}));
        }
      }
      else sessionStorage.removeItem(key);
    } catch (_) {}
  }
  function shell() {
    return avatarRoute() && document.getElementById('home-start');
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
  function visibleFrame(video) {
    try {
      if (!video.videoWidth || !video.videoHeight || video.readyState < 2) return null;
      const scale = Math.min(1, 800 / Math.max(video.videoWidth,video.videoHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1,Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1,Math.round(video.videoHeight * scale));
      canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);
      return canvas.toDataURL('image/webp',.8);
    } catch (_) { return null; }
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
  api.ReloadPlayer = playerFor;
  function preparePlayer(row, panel) {
    let video = playerFor(row.id, row.feedVideoUrl);
    if (!video) {
      releasePlayer();
      video = reloadPlayer = document.createElement('video');
      video.dataset.avatar = row.id;
      video.dataset.source = row.feedVideoUrl;
      if (scope || navType === 'reload') video.dataset.feedReload = 'true';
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
      if ((scope || backToFeed) && seconds > 0) video.onloadedmetadata = () => {
        if (reloadPlayer === video && seconds < video.duration &&
            Math.abs(video.currentTime - seconds) > .035) video.currentTime = seconds;
      };
      video.onloadeddata = video.onplaying = () => {
        if (reloadPlayer !== video) return;
        const preview = video.closest('[data-guest-preview]');
        if (preview) {
          const previous = preview.querySelector('img[data-video-frame]');
          if (previous) { previous.hidden = true; previous.onload = null; delete previous.dataset.videoFrame; }
          preview.hidden = false;
          window.hauauHeroMedia?.reveal();
        }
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
  const panelUrl = 'assets/assets/community/avatar_panel_v3.html?release=' + encodeURIComponent(binding.build);
  const panelDocument = scope && fetch(panelUrl).then(response =>
    response.ok ? response.text() : null).catch(() => null);
  function loadPanel(frame) {
    panelDocument.then(html => {
      if (html) frame.srcdoc = html;
      else frame.src = panelUrl;
    });
  }
  let caption, captionState;
  function drawCaption(panel, row) {
    const heading = row.nickname || row.firstName;
    const bio = row.shortBio?.trim() || '';
    if (!scope) {
      panel.querySelector('strong').textContent = heading;
      panel.querySelector('span').textContent = bio;
      return;
    }
    const footer = panel.querySelector('footer');
    footer.hidden = !bio;
    if (!bio) return;
    let labels;
    try { labels = JSON.parse(sessionStorage.getItem('hauau.start.labels.v2')); } catch (_) {}
    captionState = {captionOnly:true, heading, bio, lang:labels?.code || document.documentElement.lang || 'de',
      rtl:panel.closest('[dir]')?.dir === 'rtl', compactType:window.innerWidth > 600,
      labels:{captionMore:labels?.labels?.captionMore || ''}};
    if (caption) {
      if (footer.contains(caption)) caption.contentWindow?.postMessage(JSON.stringify(captionState), '*');
      return;
    }
    // Render the same caption document that Flutter uses, with its own typography and line fitting.
    caption = document.createElement('iframe');
    caption.title = heading;
    caption.dataset.avatarCaption = scope;
    caption.setAttribute('sandbox','allow-scripts');
    loadPanel(caption);
    caption.addEventListener('load', () => {
      if (footer.contains(caption)) caption.contentWindow?.postMessage(JSON.stringify(captionState), '*');
    });
    window.addEventListener('message', event => {
      if (event.origin !== 'null' || event.source !== caption.contentWindow || !footer.contains(caption)) return;
      try {
        if (JSON.parse(event.data).action === 'caption') caption.dataset.openCaption = 'true';
      } catch (_) {}
    }, {signal:events.signal});
    footer.replaceChildren(caption);
  }
  // Only the confirmed, collapsed controls may cross a reload. The account's
  // protected discussion, input and action permissions stay in Flutter.
  const railKey = 'hauau.avatar.rail.' + project;
  let rail, railFrame, railState, confirmedRail;
  function recentRail(login) {
    if (!login || !state?.revision) return null;
    try {
      const saved = JSON.parse(sessionStorage.getItem(railKey));
      if (saved?.login === login && saved.id === scope && saved.build === binding.build &&
          saved.revision === state.revision && saved.date > Date.now() - 5000) return saved.value;
    } catch (_) {}
    return null;
  }
  api.PresentRail = (login, raw) => {
    if (!scope || !foreground() || !state?.active) return raw;
    const live = JSON.parse(raw);
    if (live.panel || live.privateChat) return raw;
    const viewer = window.hauauAvatarViewer?.();
    // The original controls and their surrounding layout are public UI. Only
    // render viewer-specific values after auth agrees with Flutter.
    const pending = !live.ready ? {...live,ready:true,visible:live.signedIn,previewOnly:true} : live;
    if (!login || viewer !== login) return JSON.stringify(pending);
    if (live.railConfirmed) {
      const {signedIn,visible,hearts,count,liked,favoriteSelected,favoriteStart,favoriteEnd,lang,rtl} = live;
      const labels = Object.fromEntries(['likeListing','unlikeListing','commentsTitle','favorite','shareListing']
        .map(k => [k,live.labels?.[k] || '']));
      confirmedRail = {login, id:scope, revision:state.revision, build:binding.build,
        value:{signedIn,visible,hearts,count,liked,favoriteSelected,favoriteStart,favoriteEnd,lang,rtl,labels}};
      return raw;
    }
    const saved = recentRail(login);
    if (!saved || !live.signedIn) return JSON.stringify(pending);
    return JSON.stringify({...live, ready:true, visible:live.ready ? live.visible : saved.visible,
      hearts:live.ready ? live.hearts : saved.hearts, count:live.ready ? live.count : saved.count,
      liked:live.heartConfirmed ? live.liked : saved.liked,
      favoriteSelected:live.favoriteEnabled ? live.favoriteSelected : saved.favoriteSelected});
  };
  function handoffRail() {
    try {
      if (confirmedRail && confirmedRail.revision === state?.revision &&
          confirmedRail.login === window.hauauAvatarViewer?.() && confirmedRail.login === account()) {
        sessionStorage.setItem(railKey, JSON.stringify({...confirmedRail,date:Date.now()}));
      }
    } catch (_) {}
  }
  function railIntent(intent) {
    if (!rail?.contains(railFrame) || railFrame.dataset.railIntent) return;
    railFrame.dataset.railIntent = JSON.stringify(intent);
    railFrame.dataset.intentLogin = account() || '';
  }
  function drawRail(panel, row) {
    if (!scope) return;
    const login = window.hauauAvatarViewer?.();
    const member = login === undefined ? returningAvatarMember() : !!login;
    let saved = recentRail(login);
    if (!saved && login === undefined && navType === 'reload' && member) {
      const prior = recentRail(account());
      if (prior) saved = {hearts:prior.hearts,count:prior.count,visible:prior.visible,labels:prior.labels};
    }
    if (!rail) {
      rail = document.createElement('aside');
      rail.dataset.startRail = '';
      const controls = document.getElementById('avatar-rail-start');
      rail.append(controls.content.cloneNode(true));
      railFrame = rail.querySelector('iframe');
      railFrame.dataset.avatarRail = scope;
      const sync = () => railFrame.contentWindow?.postMessage(JSON.stringify(railState),'*');
      railFrame.addEventListener('load', () => { if (rail.contains(railFrame)) sync(); });
      window.addEventListener('message', e => {
        if (e.origin !== 'null' || e.source !== railFrame.contentWindow || !rail.contains(railFrame)) return;
        let msg;
        try { msg = JSON.parse(e.data); } catch (_) { return; }
        if (msg.action === 'ready') { sync(); return; }
        if (['open','share','heart','favorite','login'].includes(msg.action)) railIntent(msg);
      }, {signal:events.signal});
      rail.addEventListener('click', e => {
        const button = e.target.closest('button[data-shortcut]');
        if (button) railIntent({action:button.dataset.shortcut,request:-1});
      });
      loadPanel(railFrame);
      panel.append(rail);
    }
    if (!rail.contains(railFrame)) return;
    const lang = document.documentElement.lang || 'de';
    railState = {signedIn:member, visible:member, ready:true, previewOnly:!saved,
      favoriteEnabled:true, favoriteStart:'#e91e63', favoriteEnd:'#8ab4f8', lang,
      rtl:panel.closest('[dir]')?.dir === 'rtl', ...saved};
    railFrame.height = member ? 178 : 52;
    railFrame.contentWindow?.postMessage(JSON.stringify(railState),'*');
    const image = rail.querySelector('img');
    if (image) {
      const url = row.avatarImageUrl || row.imageUrls?.[0];
      const source = url && thumb?.url === url && thumb.revision === state?.revision && isFrame(thumb.frame)
        ? thumb.frame : url;
      if (source && image.getAttribute('src') !== source) image.src = source;
      if (!source) image.removeAttribute('src');
      image.dataset.avatarPortrait = scope;
      image.dataset.photoUrl = url || '';
      if (row.nickname || row.firstName) image.parentElement.setAttribute('aria-label', row.nickname || row.firstName);
    }
  }
  if (scope) window.addEventListener('hauau-avatar-viewer', () => {
    if (confirmedRail?.login !== window.hauauAvatarViewer?.()) confirmedRail = null;
    redraw();
  }, {signal:events.signal});
  function redraw() {
    const host = shell();
    if (!host) return;
    const items = state?.active?.page.items;
    const row = items?.find(item => item.id === state.selected) || items?.[0];
    const url = row?.avatarImageUrl || row?.imageUrls?.[0];
    const panel = host.querySelector('[data-guest-preview]');
    if (!row || !panel) {
      if (state?.active && !row) window.hauauHeroMedia?.reveal();
      if (panel) {
        panel.hidden = true;
        releasePlayer();
      }
      return;
    }
    let img = panel.querySelector('img');
    const saved = restoredMedia(row);
    const videoMode = resumeVideo(row);
    drawCaption(panel, row);
    drawRail(panel, row);
    if (videoMode) {
      img.hidden = true;
      img.onload = null;
      if (!row.feedVideoUrl) { panel.hidden = true; return; }
      const player = preparePlayer(row, panel);
      const poster = saved?.video === row.feedVideoUrl && isFrame(saved?.frame) ? saved.frame : null;
      if (poster && player.readyState < 2) {
        player.poster = poster;
        img.dataset.videoFrame = '';
        img.hidden = false;
        if (img.getAttribute('src') !== poster) img.src = poster;
        img.onload = () => {
          if (playerFor(row.id,row.feedVideoUrl) === player && img.isConnected && !img.hidden) {
            panel.hidden = false;
            window.hauauHeroMedia?.reveal();
          }
        };
      }
      panel.hidden = player.readyState < 2 && !(poster && img.complete && img.naturalWidth);
      if (!panel.hidden) window.hauauHeroMedia?.reveal();
      return;
    }
    if (row.feedVideoUrl) {
      const prepared = preparePlayer(row);
      if (panel.contains(prepared)) prepared.remove();
      if (!prepared.isConnected) prepared.pause();
    } else releasePlayer();
    img.hidden = false;
    delete img.dataset.videoFrame;
    const photo = saved?.photo && row.imageUrls?.includes(saved.photo) ? saved.photo : url;
    const preview = url && thumb?.url === url && thumb.revision === state.revision ? thumb.frame : null;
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
    if (!foreground()) return;
    mediaOwner = 'guest/' + scope + '/' + version + '/' + id;
    const row = state.active?.page.items.find(item => item.id === id);
    const saved = restoredMedia(row);
    window.hauauHeroMedia?.watch(mediaOwner, url, blob => {
      port?.postMessage({type:'clipBytes', version, id, url, blob});
    }, !!(scope || backToFeed) && saved?.video === url && saved.seconds > 0,
      !!scope && previousClip?.revision === state.revision && previousClip.url === url);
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
    if (port) return true;
    if (failed || !allowed() || !navigator.onLine) {
      if (foreground()) window.hauauHeroMedia?.reveal();
      return false;
    }
    try {
      let saved, name;
      try {
        saved = JSON.parse(sessionStorage.getItem(key));
        if (scope && !saved) {
          const recent = JSON.parse(localStorage.getItem(lastAvatar));
          if (recent?.id === scope && recent.build === binding.build) saved = recent;
        }
        const previousRow = scope && saved?.active?.page?.items?.find(row => row.id === scope);
        if (previousRow?.feedVideoUrl && saved.revision) {
          previousClip = {url:previousRow.feedVideoUrl, revision:saved.revision};
        }
        resume = saved?.media;
        if (scope && resume?.account !== account()) resume = null;
        thumb = saved?.thumb;
        // Decode while the worker confirms publication. The panel stays hidden until confirmed.
        const early = !resume?.video && thumb?.frame;
        if (avatarRoute() && isFrame(early)) {
          earlyImage = new Image();
          earlyImage.alt = '';
          earlyImage.decoding = 'sync';
          earlyImage.src = early;
          earlyImage.decode().catch(() => {});
        }
        name = scope ? 'public-avatar-' + project + '-' + binding.build + '-' + scope :
          sessionStorage.getItem(key + '.tab') || crypto.randomUUID();
        sessionStorage.setItem(key + '.tab', name);
      } catch (_) {}
      const script = new URL('guest-discovery-worker.js', document.baseURI);
      script.searchParams.set('sdk', binding.sdk);
      script.searchParams.set('build', binding.build);
      if (scope) script.searchParams.set('avatar', scope);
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
        if (selected?.feedVideoUrl && foreground() && (scope || ['', '#', '#/', '#/explore'].includes(location.hash.split('?')[0]))) {
          watchClip(selected.id, selected.feedVideoUrl, data.version);
          if (!scope && ['', '#', '#/'].includes(location.hash) && !returningOwnerShell) {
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
      const reloadClip = (scope || restoring) && resume?.video ? {id:resume.id, url:resume.video} : null;
      port.postMessage({type:'open', binding, saved, reloadClip, explore:avatarRoute()});
      startupTimer = setTimeout(fallback, 9000);
      return true;
    } catch (_) { fallback(); return false; }
  }
  api.ShellReady = () => {
    const host = scope && shell();
    const panel = host && host.querySelector('[data-guest-preview]');
    // Start the authentic controls in parallel with the publication check.
    // The media shell stays hidden until the worker confirms its row.
    if (scope && panel && !rail) drawRail(panel, {});
    redraw();
  };
  // The plug-in attaches its platform view after Flutter paints the card.
  // Release the reload cover only when that player's own frame is presentable.
  let pendingPlayer;
  api.WaitForVideo = (url, done) => {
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
  api.Media = (id, photo, video, photos) => {
    if (typeof photos === 'boolean') media = {id, photo, video, photos};
  };
  api.Resume = id => {
    const row = state?.active?.page.items.find(item => item.id === id);
    const saved = restoredMedia(row);
    if (!saved) return '';
    return JSON.stringify({
      photo:row.imageUrls?.includes(saved.photo) ? saved.photo : null,
      video:row.feedVideoUrl === saved.video ? saved.video : null, seconds:saved.seconds, photos:saved.photos
    });
  };
  api.Initial = () => state?.active ? JSON.stringify(state.active.page) : '';
  api.Selected = () => state?.selected || '';
  api.Poster = url => url === poster && localPoster || url;
  api.Select = id => { if (state?.selected !== id) port?.postMessage({type:'select',id}); };
  api.Clip = (id,url) => {
    if (id === state?.selected && url) {
      watchClip(id, url, state.version);
      const row = state.active?.page.items.find(item => item.id === id);
      if (row && ['', '#', '#/'].includes(location.hash) && !returningOwnerShell) {
        preparePlayer({...row, feedVideoUrl:url});
      }
    }
    port?.postMessage({type:'clip',id,url});
  };
  api.Watch = (id, fn) => {
    if (id !== project || !open()) return null;
    listeners.set(fn, state?.active ? state.version : 0);
    if (state?.active) fn('revision');
    return () => {
      listeners.delete(fn);
      if (!listeners.size) {
        if (scope) saveVisibleMedia();
        disconnect();
        if (scope) { events.abort(); visits.delete(scope); }
        else store(null);
      }
    };
  };
  api.Read = after => {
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
    if (!restoring && !scope) {
      store(null);
      sessionStorage.removeItem(key + '.tab');
    }
    const route = location.hash.split('?')[0];
    if (avatarRoute() || (!scope && foreground() && ['', '#', '#/'].includes(route) && !returningOwnerShell)) open();
  } catch (_) {}
  api.OpenShare = (id, url, returned) => {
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
    const activeMedia = media || (reloadPlayer?.isConnected ?
      {id:reloadPlayer.dataset.avatar, video:reloadPlayer.dataset.source} : null);
    if (state?.active && activeMedia && activeMedia.id === state.selected && avatarRoute()) {
      const row = state.active.page.items.find(item => item.id === activeMedia.id);
      if (row) {
        const saved = {...activeMedia, revision:state.revision, ...(scope && {account:account(), memberNav:!!document.querySelector('.hauau-start-nav:not([hidden])')})};
        if (saved.photos === false) saved.video ||= row.feedVideoUrl;
        if (row.feedVideoUrl && saved.video === row.feedVideoUrl) {
          const previous = restoredMedia(row);
          const element = playerFor(row.id, saved.video) || [...document.querySelectorAll('video')].find(v =>
            (v.currentSrc === saved.video || v.src === saved.video) && v.getBoundingClientRect().height);
          if (element?.readyState >= 2) {
            saved.seconds = element.currentTime;
            if (scope && !saved.photos) saved.frame = visibleFrame(element);
          }
          else if (previous?.video === saved.video) saved.seconds = previous.seconds;
        }
        resume = saved;
        remember(saved);
      }
    }
  }
  if (scope) document.addEventListener('visibilitychange', () => {
    if (document.hidden) saveVisibleMedia();
  }, {signal:events.signal});
  window.addEventListener('pagehide', event => {
    saveVisibleMedia();
    if (scope) handoffRail();
    if (!(event.persisted && shareReturn)) disconnect(!!shareReturn);
  }, {capture:!scope, signal:events?.signal});
  window.addEventListener('offline', fallback, {signal:events?.signal});
  window.addEventListener('storage', event => { if (!allowed()) fallback(); }, {signal:events?.signal});
  // Release speculative work when the landing route resolves to a member area.
  setTimeout(() => { if (!listeners.size && port && !shell()) { disconnect(); store(null); } }, 30000);
  window.addEventListener('online', () => { failed = false; }, {signal:events?.signal});
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    const returned = shareReturn;
    shareReturn = null;
    if (returned) {
      if (!allowed() || !navigator.onLine) fallback();
      returned();
    } else if (listeners.size) fallback();
  }, {signal:events?.signal});
  }
  window.hauauPresentAvatarRail = (id, login, value) => visits.get(id)?.PresentRail(login, value) || value;
  window.hauauGuestReloadPlayer = (id,url) => {
    const active = visits.get(visibleScope())?.ReloadPlayer(id,url);
    if (active) return active;
    const publicPlayer = visits.get(id)?.ReloadPlayer(id,url);
    return publicPlayer?.isConnected ? publicPlayer : null;
  };
  for (const method of ['ShellReady','WaitForVideo','Media','Poster','OpenShare']) {
    window['hauauGuest' + method] = (...args) => visit(visibleScope())[method](...args);
  }
  for (const method of ['Resume','Select','Clip']) {
    window['hauauGuest' + method] = (id,...args) =>
      visit(id === visibleScope() ? id : '')[method](id,...args);
  }
  for (const [method, count] of Object.entries({Initial:0,Selected:0,Watch:2,Read:1})) {
    window['hauauGuest' + method] = (...args) => visit(args[count] || '')[method](...args.slice(0, count));
  }
  visit(visibleScope());
})();
