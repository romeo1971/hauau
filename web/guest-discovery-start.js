// Start at document load. Flutter adopts the playing element on a video reload.
(() => {
  const binding = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null');
  if (!binding) return;
  const project = binding.options.projectId;
  const panelUrl = 'assets/assets/community/avatar_panel_v3.html?release=' + encodeURIComponent(binding.build);
  let panelRequest;
  window.hauauCommunityDocument = () => panelRequest ??= fetch(panelUrl).then(response =>
    response.ok ? response.text() : null).catch(() => null);
  const visits = new Map();
  const visibleScope = () => typeof avatarStartupScope === 'function' ? avatarStartupScope() :
    (typeof publicAvatarVisit === 'function' ? publicAvatarVisit() : '');
  const initialScope = visibleScope();
  function visit(scope = '') {
    if (visits.has(scope)) return visits.get(scope);
    const api = {};
    visits.set(scope, api);
    start(api, scope);
    return api;
  }
  function start(api, scope) {
  const memberHome = scope === '/home';
  const selectedId = () => memberHome ? state?.selected : scope;
  const owner = account();
  const key = scope ? avatarPlayback.key(project,scope,owner) : 'hauau.guest.discovery.v1.' + project;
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
  let port, worker, successor, state, media, resume, failed = false, number = 0, poster, localPoster, startupTimer;
  let thumb, earlyImage, reloadPlayer, mediaOwner, shareReturn, previousClip;
  const isFrame = value => typeof value === 'string' && /^data:image\/(?:webp|jpeg);base64,/.test(value);
  const allowed = () => !['hauau.de', 'www.hauau.de'].includes(location.hostname) ||
    localStorage.getItem('flutter.web_password_verified') === 'true';
  function store(value) {
    try {
      if (value) {
        if (owner !== account()) return;
        avatarPlayback.write(project,scope,owner,value);
        if (!scope) sessionStorage.setItem(key, JSON.stringify({...value, account:owner, until:Date.now()+avatarPlayback.lifetime}));
        if (scope && !memberHome && value.active?.page?.items?.some(row => row.id === scope)) {
          localStorage.setItem(lastAvatar, JSON.stringify({id:scope, build:binding.build, migrated:true,
            revision:value.revision, active:value.active, selected:scope, thumb:value.thumb, media:value.media && {...value.media,frame:undefined}}));
        }
      }
      else if (!scope) sessionStorage.removeItem(key);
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
  const guestReload = !scope && navType === 'reload' && avatarRoute() && !account();
  const movingReload = (!!scope && scope === initialScope && navType === 'reload') || guestReload;
  const guestLanding = () => !scope &&
    ['', '#', '#/'].includes(location.hash) && !returningOwnerShell;
  const backToFeed = navType === 'back_forward' && location.hash.split('?')[0] === '#/explore';
  const restoring = navType === 'reload' || backToFeed;
  function resumeVideo(row) {
    if (!row?.hasFeedVideo) return false;
    const saved = restoredMedia(row);
    if (typeof saved?.photos === 'boolean') return !saved.photos;
    if (saved?.video) return true;
    if (memberHome) return true;
    try {
      return localStorage.getItem('flutter.hauau.guestHeroPhotos.' + JSON.stringify([project, row.id])) !== 'true';
    } catch (_) { return false; }
  }
  function remember(savedMedia) {
    if (!state?.active) return store(null);
    store({revision:state.revision, pivot:state.pivot, selected:state.selected, ...(memberHome && {account:account()}),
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
  function takeHomeClip(row) {
    if (!foreground() || typeof warmHomeClip === 'undefined' || !warmHomeClip) return null;
    const warm = warmHomeClip;
    warmHomeClip = null;
    if (row && warm.login === account() && warm.id === row.id && warm.url === row.feedVideoUrl && !warm.video.error &&
        warm.revision === state.revision && warm.objectUrl === state.clipObjectUrl) return warm;
    warm.video.pause();
    warm.video.removeAttribute('src');
    warm.video.load();
    return null;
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
      const warm = takeHomeClip(row);
      video = reloadPlayer = warm?.video || document.createElement('video');
      video.dataset.avatar = row.id;
      video.dataset.source = row.feedVideoUrl;
      if (scope || navType === 'reload') video.dataset.feedReload = 'true';
      video.defaultMuted = video.muted = true;
      video.loop = video.playsInline = true;
      video.preload = 'auto';
      // Keep using anonymous Storage requests for the public streaming source.
      if (!warm && new URL(row.feedVideoUrl).hostname === 'firebasestorage.googleapis.com') {
        video.crossOrigin = 'anonymous';
      }
      if (!warm && state.clipBytes) video.dataset.objectUrl = URL.createObjectURL(state.clipBytes);
      const source = new URL(warm?.objectUrl || video.dataset.objectUrl || row.feedVideoUrl);
      const saved = restoredMedia(row);
      let seconds = saved?.video === row.feedVideoUrl && Number.isFinite(saved.seconds) ? saved.seconds : 0;
      if (warm) seconds = warm.seconds;
      else if (movingReload && saved?.video === row.feedVideoUrl && saved.playingAt) seconds = homePlaybackSeconds(saved);
      if (scope && !movingReload && saved?.account === account() && saved.video === row.feedVideoUrl && isFrame(saved.frame)) {
        video.poster = saved.frame;
      }
      // Some HTTP media responses ignore a time fragment. Seek the actual
      // decoder as soon as its metadata is available, also on a URL retry.
      if (seconds > 0 && !backToFeed) source.hash = 't=' + seconds;
      if (!warm && (scope || backToFeed || guestReload) && seconds > 0) video.onloadedmetadata = () => {
        if (reloadPlayer === video && seconds < video.duration &&
            Math.abs(video.currentTime - seconds) > .035) video.currentTime = seconds;
      };
      video.onloadeddata = video.onplaying = video.onseeked = () => {
        if (reloadPlayer !== video) return;
        if (movingReload && (video.seeking || video.paused || video.readyState < 2)) return;
        const preview = video.closest('[data-guest-preview]');
        if (preview) {
          const previous = preview.querySelector('img[data-video-frame]');
          if (previous) { previous.hidden = true; previous.onload = null; delete previous.dataset.videoFrame; }
          preview.hidden = false;
          window.hauauHeroMedia?.reveal();
        }
      };
      let workerSource = !!warm;
      video.onerror = () => {
        if (video.dataset.objectUrl) {
          URL.revokeObjectURL(video.dataset.objectUrl);
          delete video.dataset.objectUrl;
        } else if (workerSource) {
          workerSource = false;
        } else if (video.crossOrigin === 'anonymous') {
          video.removeAttribute('crossorigin');
        } else { window.hauauHeroMedia?.reveal(); return; }
        const retry = new URL(row.feedVideoUrl);
        retry.hash = source.hash;
        video.src = retry.href;
        if (backToFeed && seconds > 0) video.currentTime = seconds;
      };
      if (!warm) video.src = source.href;
      if (backToFeed && seconds > 0) video.currentTime = seconds;
    }
    if (panel && !video.isConnected) {
      video.autoplay = true;
      panel.prepend(video);
      video.play().catch(() => {});
    }
    return video;
  }
  const panelDocument = (scope || guestReload) && window.hauauCommunityDocument();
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
    if (!scope && !guestReload) {
      panel.querySelector('strong').textContent = heading;
      panel.querySelector('span').textContent = bio;
      return;
    }
    const footer = panel.querySelector('footer');
    footer.dataset.avatarCaptionHost = '';
    footer.hidden = !bio;
    if (!bio) return;
    let labels;
    try { labels = JSON.parse(sessionStorage.getItem('hauau.start.labels.v2')); } catch (_) {}
    captionState = {captionOnly:true, heading, bio, lang:labels?.code || document.documentElement.lang || 'de',
      rtl:panel.closest('[dir]')?.dir === 'rtl', compactType:window.innerWidth > 600,
      labels:{captionMore:labels?.labels?.captionMore || ''}};
    if (caption) {
      if (footer.contains(caption)) {
        caption.dataset.avatarCaption = row.id;
        caption.title = heading;
        caption.contentWindow?.postMessage(JSON.stringify(captionState), '*');
      }
      return;
    }
    // Render the same caption document that Flutter uses, with its own typography and line fitting.
    caption = document.createElement('iframe');
    caption.title = heading;
    caption.dataset.avatarCaption = row.id;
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
    }, {signal:events?.signal});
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
      if (saved?.login === login && saved.id === selectedId() && saved.build === binding.build &&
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
      confirmedRail = {login, id:selectedId(), revision:state.revision, build:binding.build,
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
    if (!scope && !guestReload) return;
    const id = selectedId() || row.id;
    const login = scope ? window.hauauAvatarViewer?.() : null;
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
      const sync = () => railFrame.contentWindow?.postMessage(JSON.stringify(railState),'*');
      railFrame.addEventListener('load', () => { if (rail.contains(railFrame)) sync(); });
      window.addEventListener('message', e => {
        if (e.origin !== 'null' || e.source !== railFrame.contentWindow || !rail.contains(railFrame)) return;
        let msg;
        try { msg = JSON.parse(e.data); } catch (_) { return; }
        if (msg.action === 'ready') { sync(); return; }
        if (['open','share','heart','favorite','login'].includes(msg.action)) railIntent(msg);
      }, {signal:events?.signal});
      rail.addEventListener('click', e => {
        const button = e.target.closest('button[data-shortcut]');
        if (button) railIntent({action:button.dataset.shortcut,request:-1});
      });
      loadPanel(railFrame);
      panel.append(rail);
    }
    if (!rail.contains(railFrame)) return;
    if (railFrame.dataset.avatarRail !== id) {
      delete railFrame.dataset.railIntent;
      railFrame.dataset.avatarRail = id;
    }
    const lang = document.documentElement.lang || 'de';
    railState = {signedIn:member, visible:member, ready:true, previewOnly:!saved,
      favoriteEnabled:true, favoriteStart:'#e91e63', favoriteEnd:'#8ab4f8', lang,
      rtl:panel.closest('[dir]')?.dir === 'rtl', ...saved};
    railFrame.height = 178;
    railFrame.contentWindow?.postMessage(JSON.stringify(railState),'*');
    const image = rail.querySelector('img');
    if (image) {
      const url = row.avatarImageUrl || row.imageUrls?.find(Boolean);
      image.dataset.avatarPortrait = id;
      image.dataset.photoUrl = url || '';
      if (guestReload) {
        guestPortrait = image;
        updateGuestPortrait();
      } else {
        const source = cachedPortrait(url) || url;
        if (source && image.getAttribute('src') !== source) image.src = source;
        if (!source) image.removeAttribute('src');
      }
      if (row.nickname || row.firstName) image.parentElement.setAttribute('aria-label', row.nickname || row.firstName);
    }
  }
  let guestPortrait;
  function cachedPortrait(url) {
    return url && thumb?.url === url && thumb.revision === state?.revision && isFrame(thumb.frame)
      ? thumb.frame : null;
  }
  function updateGuestPortrait() {
    if (!guestPortrait || guestPortrait.dataset.avatarPortrait !== state?.selected) return;
    const url = guestPortrait.dataset.photoUrl;
    const source = cachedPortrait(url) || (url === poster && localPoster);
    if (source && guestPortrait.getAttribute('src') !== source) guestPortrait.src = source;
    if (!source) guestPortrait.removeAttribute('src');
  }
  if (scope) window.addEventListener('hauau-avatar-viewer', () => {
    if (confirmedRail?.login !== window.hauauAvatarViewer?.()) confirmedRail = null;
    redraw();
  }, {signal:events.signal});
  let toolbarIntent;
  function drawToolbar(host, row, videoMode) {
    if (!scope || row.id !== selectedId()) return;
    const tools = host.querySelector('[data-avatar-tools]');
    if (!tools) return;
    tools.hidden = false;
    tools.querySelector('[data-tool=mode]').hidden = true;
    tools.toggleAttribute('data-photos', !videoMode);
    tools.querySelector('[data-tool=media]').hidden = !(row.hasFeedVideo && row.feedVideoUrl &&
      (row.avatarImageUrl || row.imageUrls?.some(Boolean)));
    // A document reload starts a new, empty Dart TimelineCart. Flutter owns
    // the count and all three actions once the startup cover has gone.
    tools.onclick = event => {
      const button = event.target.closest('button[data-tool]');
      if (!button || button.hidden || toolbarIntent) return;
      const tool = button.dataset.tool;
      toolbarIntent = {action:tool === 'media' ? (videoMode ? 'photos' : 'video') : tool,
        login:account(), revision:state?.revision};
    };
  }
  api.TakeToolbarAction = mediaReady => {
    if (!toolbarIntent) return '';
    const {action, login, revision} = toolbarIntent;
    if (!foreground() || login !== account() || revision !== state?.revision) {
      toolbarIntent = null;
      return '';
    }
    if (!mediaReady && (action === 'photos' || action === 'video')) return '';
    toolbarIntent = null;
    return action;
  };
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
    if (memberHome) host.dataset.publicAvatar = row.id;
    const videoMode = resumeVideo(row);
    drawToolbar(host, row, videoMode);
    drawCaption(panel, row);
    drawRail(panel, row);
    if (videoMode) {
      img.hidden = true;
      img.onload = null;
      if (!row.feedVideoUrl) { panel.hidden = true; return; }
      const player = preparePlayer(row, panel);
      // A favorite can reuse its poster on navigation. Refresh reveals the running decoder.
      const poster = scope && !movingReload && saved?.video === row.feedVideoUrl && isFrame(saved?.frame) ? saved.frame : null;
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
      panel.hidden = (player.readyState < 2 || (movingReload && (player.seeking || player.paused))) &&
        !(poster && img.complete && img.naturalWidth);
      if (!panel.hidden) window.hauauHeroMedia?.reveal();
      return;
    }
    takeHomeClip(null);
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
      if (successor?.revision === state?.revision && successor.id === id) {
        successor.port.postMessage({type:'clipBytes',version:successor.version,id,url,blob});
      }
    }, !!(scope || backToFeed || guestReload) && saved?.video === url && saved.seconds > 0,
      !!scope && previousClip?.revision === state.revision && previousClip.url === url,
      movingReload && saved?.video === url && saved.seconds > 0);
  }
  function disconnect(returningFromShare = false) {
    toolbarIntent = null;
    takeHomeClip(null);
    if (mediaOwner) window.hauauHeroMedia?.watch(mediaOwner, null);
    mediaOwner = null;
    releasePlayer();
    clearTimeout(startupTimer);
    if (port) { port.postMessage({type:'close', returningFromShare}); port.close(); }
    releaseSuccessor();
    port = worker = null;
    clearPoster();
    for (const wait of requests.values()) wait.reject(Error('Guest visit ended'));
    requests.clear();
    state = media = null;
    redraw();
  }
  function releaseSuccessor() {
    if (!successor) return;
    successor.port.postMessage({type:'close'});
    successor.port.close();
    successor = null;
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
      let saved, name, upgrade;
      try {
        saved = (scope || restoring) ? avatarPlayback.read(binding,scope,account()) : undefined;
        const previousRow = scope && saved?.active?.page?.items?.find(row => row.id === (memberHome ? saved.selected : scope));
        if (previousRow?.feedVideoUrl && saved.revision) {
          previousClip = {url:previousRow.feedVideoUrl, revision:saved.revision};
        }
        resume = saved?.media;
        if ((scope || resume?.frame) && resume?.account !== account()) resume = null;
        // A new app build invalidates the cached picture. The media position
        // still belongs to the same confirmed public revision and clip.
        if (!scope && resume?.frame && resume.build !== binding.build) {
          resume = {...resume, frame:undefined};
        }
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
        const tabKey = key + '.tab' + (memberHome ? '.' + account() : '');
        name = sessionStorage.getItem(tabKey) || crypto.randomUUID();
        sessionStorage.setItem(tabKey, name);
        if (scope && restoring) upgrade = JSON.parse(sessionStorage.getItem(key+'.upgradeWorker') || 'null');
        if (scope) sessionStorage.removeItem(key+'.upgradeWorker');
      } catch (_) {}
      const script = new URL('guest-discovery-worker.js', document.baseURI);
      script.searchParams.set('sdk', binding.sdk);
      script.searchParams.set('protocol', 'playback-v1');
      if (memberHome) script.searchParams.set('home', '2');
      else if (scope) script.searchParams.set('avatar', scope);
      if (typeof SharedWorker === 'function') {
        const startupScript = new URL(script);
        if (upgrade) {
          // Reconnect to the outgoing release's still-live publication listener and clip.
          // SharedWorker identity includes both the complete URL and the name.
          startupScript.search = '';
          startupScript.searchParams.set('sdk',binding.sdk);
          startupScript.searchParams.set('build',upgrade.build);
          if (memberHome) startupScript.searchParams.set('home','2');
          else startupScript.searchParams.set('avatar',scope);
        }
        worker = new SharedWorker(startupScript, {name:upgrade?.worker || name || crypto.randomUUID(), extendedLifetime:true});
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
        if (data.type === 'warmClip') {
          const row = state?.active?.page.items.find(row => row.id === state.selected);
          if (state?.version === data.version && row?.id === data.id &&
              row.feedVideoUrl === data.url) state.clipObjectUrl = data.objectUrl;
          return;
        }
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
        if (upgrade && !successor && selected?.feedVideoUrl && data.revision) {
          // Prime the build-independent owner after the old one confirms publication.
          // It accepts bytes only for its own confirmed edition and selected row.
          successor = new SharedWorker(script,{name,extendedLifetime:true});
          const next = successor.port;
          next.onmessage = ({data:current}) => {
            if (successor?.port !== next) return;
            if (current.type === 'warmClip' && successor.revision === state?.revision &&
                current.id === state.selected && current.url === selected.feedVideoUrl) {
              state.clipObjectUrl = current.objectUrl;
              return;
            }
            if (current.type !== 'state' || !current.active || state?.revision !== current.revision ||
                state?.selected !== current.selected) return;
            Object.assign(successor,{revision:current.revision,version:current.version,id:current.selected});
            if (current.clipObjectUrl) state.clipObjectUrl = current.clipObjectUrl;
            else if (state.clipBytes) next.postMessage({type:'clipBytes',version:current.version,
              id:current.selected,url:selected.feedVideoUrl,blob:state.clipBytes});
          };
          next.start();
          next.postMessage({type:'open',binding,account:owner,saved:data,explore:true,
            reloadClip:{id:selected.id,url:selected.feedVideoUrl}});
        }
        if (selected?.feedVideoUrl && foreground() && (scope || guestLanding() || avatarRoute())) {
          watchClip(selected.id, selected.feedVideoUrl, data.version);
          if ((movingReload && resumeVideo(selected)) ||
              (scope && selectedId() === selected.id && !shell()) || guestLanding()) {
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
        updateGuestPortrait();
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
      port.postMessage({type:'open', binding, account:owner, saved, reloadClip, explore:avatarRoute(),
        portraitCached:(guestReload || memberHome) && isFrame(thumb?.frame) ? {url:thumb.url, revision:thumb.revision} : null});
      startupTimer = setTimeout(fallback, 9000);
      return true;
    } catch (_) { fallback(); return false; }
  }
  api.ShellReady = () => {
    const host = scope && shell();
    const panel = host && host.querySelector('[data-guest-preview]');
    // Start the authentic controls in parallel with the publication check.
    // The media shell stays hidden until the worker confirms its row.
    if (scope && !memberHome && panel && !rail) drawRail(panel, {});
    redraw();
  };
  // The plug-in attaches its platform view after Flutter paints the card.
  // Release the reload cover only when that player's own frame is presentable.
  let pendingPlayer;
  api.WaitForVideo = (url, done) => {
    const host = shell();
    if (!host) { done(); return; }
    const expected = guestReload ? playerFor(state?.selected, url) : null;
    if (pendingPlayer?.url === url && pendingPlayer.expected === expected) return;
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
        !host.contains(v) && (!expected || v === expected) &&
        (v.dataset.source === url || v.currentSrc === url || v.src === url) && v.getBoundingClientRect().height);
      if (!player) return;
      if (player.requestVideoFrameCallback) frameId = player.requestVideoFrameCallback(presented);
      else if (!player.paused && player.readyState >= 2) requestAnimationFrame(presented);
      else player.addEventListener('playing', presented);
    }
    pendingPlayer = {url, expected, stop};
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
  api.Poster = (url, portraitOnly) => ((movingReload || memberHome) && portraitOnly && cachedPortrait(url)) ||
    (url === poster && localPoster) || url;
  api.Select = id => {
    if ((!scope || memberHome) && resume && resume.id !== id) resume = null;
    if (state?.selected !== id) port?.postMessage({type:'select',id});
  };
  api.Clip = (id,url) => {
    if (id === state?.selected && url) {
      watchClip(id, url, state.version);
      const row = state.active?.page.items.find(item => item.id === id);
      if (row && guestLanding()) {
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
    if (avatarRoute() || (foreground() && guestLanding())) open();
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
  function saveVisibleMedia(leavingDocument = false) {
    const activeMedia = media || (reloadPlayer?.isConnected ?
      {id:reloadPlayer.dataset.avatar, video:reloadPlayer.dataset.source} : null);
    if (state?.active && activeMedia && activeMedia.id === state.selected && avatarRoute()) {
      const row = state.active.page.items.find(item => item.id === activeMedia.id);
      if (row) {
        const saved = {...activeMedia, revision:state.revision, account:owner, ...(scope && {memberNav:!!document.querySelector('.hauau-start-nav:not([hidden])')})};
        if (saved.photos === false) saved.video ||= row.feedVideoUrl;
        if (row.feedVideoUrl && saved.video === row.feedVideoUrl) {
          const previous = restoredMedia(row);
          const prepared = playerFor(row.id, saved.video);
          const element = (scope || prepared?.isConnected ? prepared : null) || [...document.querySelectorAll('video')].find(v =>
            (!v.dataset.avatar || v.dataset.avatar === row.id) &&
            (v.dataset.source === saved.video || v.currentSrc === saved.video || v.src === saved.video) &&
            v.getBoundingClientRect().height);
          if (element?.readyState >= 2) {
            saved.seconds = element.currentTime;
            if (!saved.photos && leavingDocument && !element.paused && !element.seeking &&
                Number.isFinite(element.duration) && element.duration > 0 && element.playbackRate > 0) {
              saved.decoderUrl = state.clipObjectUrl;
              saved.playingAt = Date.now();
              saved.duration = element.duration;
              saved.rate = element.playbackRate;
            } else if (!leavingDocument && !document.hidden && !saved.photos && scope && !memberHome) {
              saved.frame = visibleFrame(element);
            }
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
    saveVisibleMedia(!event.persisted);
    if (scope) handoffRail();
    if ((scope || guestReload) && !event.persisted) {
      events?.abort(); // visibilitychange can fire after pagehide.
      // The browser releases the outgoing document. Tearing down its visible
      // decoder here would blank the last frame before the new document paints.
      port?.postMessage({type:'close'});
      port?.close();
      releaseSuccessor();
    } else if (!(event.persisted && shareReturn)) disconnect(!!shareReturn);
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
  const currentVisit = id => {
    const scope = visibleScope();
    return scope === '/home' && visits.get(scope)?.Selected() === id ? visits.get(scope) : visits.get(id);
  };
  window.hauauPresentAvatarRail = (id, login, value) => currentVisit(id)?.PresentRail(login, value) || value;
  window.hauauTakeAvatarToolbarAction = (id, ready) => currentVisit(id)?.TakeToolbarAction(ready) || '';
  window.hauauGuestReloadPlayer = (id,url,scope) => {
    if (scope && scope !== visibleScope()) return null;
    const active = visits.get(scope || visibleScope())?.ReloadPlayer(id,url);
    if (active) return active;
    const publicPlayer = visits.get(id)?.ReloadPlayer(id,url);
    return publicPlayer?.isConnected ? publicPlayer : null;
  };
  for (const method of ['ShellReady','WaitForVideo','OpenShare']) {
    window['hauauGuest' + method] = (...args) => visit(visibleScope())[method](...args);
  }
  for (const [method, count] of Object.entries({Media:4, Poster:2, Resume:1, Select:1, Clip:2})) {
    window['hauauGuest' + method] = (...args) => {
      const visible = visibleScope(), explicit = args[count];
      if (explicit && explicit !== visible) return method === 'Poster' ? args[0] : undefined;
      const scope = explicit || (method === 'Media' || method === 'Poster' || visible === '/home' || args[0] === visible ? visible : '');
      return visit(scope)[method](...args.slice(0,count));
    };
  }
  for (const [method, count] of Object.entries({Initial:0,Selected:0,Watch:2,Read:1})) {
    window['hauauGuest' + method] = (...args) => visit(args[count] || '')[method](...args.slice(0, count));
  }
  visit(visibleScope());
})();
