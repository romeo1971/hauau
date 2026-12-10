// Start at document load. Flutter adopts the playing element on a video reload.
(() => {
  const binding = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null');
  if (!binding) return;
  const project = binding.options.projectId;
  const panelUrl = 'assets/assets/community/avatar_panel_v3.html?release=' + encodeURIComponent(binding.build);
  let panelRequest;
  window.hauauCommunityDocument = () => panelRequest ??= fetch(panelUrl).then(response =>
    response.ok ? response.text() : null).catch(() => null);
  function paintCaption(root, state) {
    root.querySelector('.card-media-title-line').textContent = state.heading;
    const text = root.querySelector('.card-media-caption-text');
    text.textContent = state.bio;
    root.querySelector('button').setAttribute('aria-label', [state.heading, state.bio].filter(Boolean).join('. '));
    const flow = text.parentElement;
    window.hauauFirstPanel.fitFeedCaption(flow, text, flow.lastElementChild, state);
  }

  // The Home caption belongs to the selected card. Paint it in the parent
  // document in the same frame as the card, including the first post-reload swipe.
  window.hauauMountHomeCaption = (host, value, open) => {
    const template = document.getElementById('first-feed-panel').content;
    const root = host.attachShadow({mode:'open'});
    const caption = template.querySelector('#caption').cloneNode(true);
    root.append(template.querySelector('style').cloneNode(true), caption);
    host.style.cssText = 'display:block;position:relative;width:100%;height:100%;font:16px system-ui,sans-serif';
    caption.hidden = false;
    caption.querySelector('button').onclick = open;
    let state;
    function update(value) {
      state = JSON.parse(value);
      host.dir = state.rtl ? 'rtl' : 'ltr';
      host.lang = state.lang;
      host.classList.toggle('compact-type', !!state.compactType);
      paintCaption(root, state);
    }
    update(value);
    const layout = new ResizeObserver(() => paintCaption(root, state));
    layout.observe(host);
    return {update, dispose:() => layout.disconnect()};
  };
  // The collapsed public rail must paint with the card. Only an opened panel
  // needs a separate browsing context and its own document load.
  window.hauauMountFeedRail = (host, value, act) => {
    const template = document.getElementById('first-feed-panel').content;
    const root = host.attachShadow({mode:'open'});
    const rail = template.querySelector('#rail').cloneNode(true);
    root.append(template.querySelector('style').cloneNode(true), rail);
    host.style.cssText = 'display:block;position:relative;width:100%;height:100%;color:white;font:16px system-ui,sans-serif';
    rail.hidden = false;
    function update(value) {
      const state = JSON.parse(value);
      host.dir = state.rtl ? 'rtl' : 'ltr';
      host.lang = state.lang;
      host.classList.toggle('compact-type', !!state.compactType);
      window.hauauFirstPanel.paintFeedRail(rail, state.ready ? state :
        {...state, ready:true, visible:state.signedIn, previewOnly:true});
    }
    rail.onclick = event => {
      const button = event.target.closest('button');
      if (button && !button.disabled) act(button.dataset.act);
    };
    update(value);
    return {update, dispose:() => { rail.onclick = null; }};
  };
  function feedControls({rich, signal, account, portrait, onTool}) {
    const panelDocument = rich && window.hauauCommunityDocument();
    const panels = [];
    const firstViews = new Map();
    function firstView(frame, state, kind) {
      let host = firstViews.get(frame);
      if (!window.hauauFirstPanel || (!host && frame.dataset.panelReady)) return;
      if (!host) {
        host = document.createElement('div');
        host.dataset.panelPaint = kind;
        const root = host.attachShadow({mode:'open'});
        root.append(document.getElementById('first-feed-panel').content.cloneNode(true));
        root.getElementById(kind === 'rail' ? 'caption' : 'rail').remove();
        root.getElementById(kind).hidden = false;
        root.addEventListener('click', event => {
          const button = event.target.closest('button');
          if (!button || button.disabled) return;
          if (kind === 'caption') { frame.dataset.openCaption = 'true'; return; }
          const action = button.dataset.act;
          if (action === 'like') {
            railIntent(railState.signedIn ? {action:'heart',row:'entry',liked:!railState.liked} : {action:'login',reason:'heart'});
          } else railIntent({action:action === 'comments' ? 'open' : action});
        });
        frame.after(host);
        firstViews.set(frame,host);
      }
      host.dir = state.rtl ? 'rtl' : 'ltr';
      host.classList.toggle('compact-type',!!state.compactType);
      const root = host.shadowRoot;
      if (kind === 'rail') window.hauauFirstPanel.paintFeedRail(root.getElementById(kind),state);
      else paintCaption(root, state);
    }
    function loadPanel(frame, initialState) {
      panels.push(new Promise(resolve => {
        function ready(event) {
          if (event.origin !== 'null' || event.source !== frame.contentWindow) return;
          try { if (JSON.parse(event.data).action !== 'ready') return; } catch (_) { return; }
          window.removeEventListener('message', ready);
          frame.dataset.panelReady = 'true';
          // Keep the first controls until the child has had a paint opportunity.
          requestAnimationFrame(() => requestAnimationFrame(() => {
            firstViews.get(frame)?.remove();
            firstViews.delete(frame);
          }));
          resolve();
        }
        window.addEventListener('message', ready, {signal});
      }));
      panelDocument.then(html => {
        if (html) {
          const json = JSON.stringify(initialState()).replace(/</g, '\\u003c');
          frame.srcdoc = html.replace('</head>', () =>
            '<script type="application/json" id="hauau-start-state">'+json+'</script></head>');
        }
        else frame.src = panelUrl;
      });
    }
    let caption, captionState;
    function drawCaption(panel, row, showName = false) {
      const heading = row.nickname || row.firstName;
      const bio = row.shortBio?.trim() || '';
      if (!rich) {
        panel.querySelector('strong').textContent = heading;
        panel.querySelector('span').textContent = bio;
        return;
      }
      const footer = panel.querySelector('footer');
      footer.dataset.avatarCaptionHost = '';
      footer.hidden = !bio && !showName;
      if (footer.hidden) return;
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
          firstView(caption,captionState,'caption');
        }
        return;
      }
      // Render the same caption document that Flutter uses, with its own typography and line fitting.
      caption = document.createElement('iframe');
      caption.title = heading;
      caption.dataset.avatarCaption = row.id;
      caption.setAttribute('sandbox','allow-scripts');
      loadPanel(caption, () => captionState);
      caption.addEventListener('load', () => {
        if (footer.contains(caption)) caption.contentWindow?.postMessage(JSON.stringify(captionState), '*');
      });
      window.addEventListener('message', event => {
        if (event.origin !== 'null' || event.source !== caption.contentWindow || !footer.contains(caption)) return;
        try {
          if (JSON.parse(event.data).action === 'caption') caption.dataset.openCaption = 'true';
        } catch (_) {}
      }, {signal});
      footer.replaceChildren(caption);
      firstView(caption,captionState,'caption');
    }
    let rail, railFrame, railState;
    function railIntent(intent) {
      if (!rail?.contains(railFrame) || railFrame.dataset.railIntent) return;
      railFrame.dataset.railIntent = JSON.stringify({request:-1,...intent});
      railFrame.dataset.intentLogin = account() || '';
    }
    function drawRail(panel, row, id, member, saved, selectedFavorite) {
      if (!rich) return;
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
        }, {signal});
        rail.addEventListener('click', e => {
          const button = e.target.closest('button[data-shortcut]');
          if (button) railIntent({action:button.dataset.shortcut,request:-1});
        });
        loadPanel(railFrame, () => railState);
        panel.append(rail);
      }
      if (!rail.contains(railFrame)) return;
      if (railFrame.dataset.avatarRail !== id) {
        delete railFrame.dataset.railIntent;
        railFrame.dataset.avatarRail = id;
      }
      const lang = document.documentElement.lang || 'de';
      railState = {signedIn:member, visible:member, ready:true, previewOnly:!Number.isFinite(saved?.hearts),
        favoriteEnabled:true, favoriteStart:'#e91e63', favoriteEnd:'#8ab4f8', lang,
        rtl:panel.closest('[dir]')?.dir === 'rtl', ...saved,
        ...(selectedFavorite && {favoriteSelected:true})};
      railFrame.height = 178;
      firstView(railFrame,railState,'rail');
      railFrame.contentWindow?.postMessage(JSON.stringify(railState),'*');
      const image = rail.querySelector('img');
      if (image) {
        const url = row.avatarImageUrl || row.imageUrls?.find(Boolean);
        image.dataset.avatarPortrait = id;
        image.dataset.photoUrl = url || '';
        portrait(image, url);
        if (row.nickname || row.firstName) image.parentElement.setAttribute('aria-label', row.nickname || row.firstName);
      }
    }
    function drawToolbar(host, row, videoMode, canSwitchMedia = row.hasFeedVideo && row.feedVideoUrl &&
      (row.avatarImageUrl || row.imageUrls?.some(Boolean))) {
      const tools = host.querySelector('[data-avatar-tools]');
      if (!tools) return;
      tools.hidden = false;
      tools.querySelector('[data-tool=mode]').hidden = true;
      tools.toggleAttribute('data-photos', !videoMode);
      tools.querySelector('[data-tool=media]').hidden = !canSwitchMedia;
      // A document reload starts a new, empty Dart TimelineCart. Flutter owns
      // the count and all three actions once the startup cover has gone.
      tools.onclick = event => {
        const button = event.target.closest('button[data-tool]');
        if (!button || button.hidden) return;
        const tool = button.dataset.tool;
        onTool(tool === 'media' ? (tools.hasAttribute('data-photos') ? 'video' : 'photos') : tool);
      };
    }
    return {drawCaption, drawRail, drawToolbar, whenReady:fn =>
      window.hauauFirstPanel ? fn() : Promise.all(panels).then(fn)};
  }
  window.hauauFeedControls = feedControls;
  // Counts, the personal heart and the favorite arrive on separate subscriptions.
  // Preserve each confirmed value independently while another subscription starts.
  function confirmedControls(previous, live) {
    const value = {};
    for (const key of ['hearts','count','visible','liked','favoriteSelected']) {
      if (previous?.[key] !== undefined) value[key] = previous[key];
    }
    if (live.ready && Number.isFinite(live.hearts)) {
      Object.assign(value,{hearts:live.hearts,count:live.count,visible:live.visible});
    }
    if (live.heartConfirmed) value.liked = live.liked;
    if (live.favoriteConfirmed || live.railConfirmed) value.favoriteSelected = live.favoriteSelected;
    return value;
  }
  window.hauauConfirmedFeedControls = confirmedControls;
  const visits = new Map();
  let loginFeed;
  function workerUrl(scope) {
    const url = new URL('guest-discovery-worker.js', document.baseURI);
    url.searchParams.set('sdk', binding.sdk);
    url.searchParams.set('protocol', !scope ? 'guest-photos-v2' : 'playback-v1');
    if (scope === '/home') url.searchParams.set('home', '2');
    else if (scope) url.searchParams.set('avatar', scope);
    return url;
  }
  function connectWorker(url, name) {
    if (typeof SharedWorker === 'function') {
      const worker = new SharedWorker(url, {name, extendedLifetime:true});
      return {worker, port:worker.port};
    }
    const worker = new Worker(url);
    const channel = new MessageChannel();
    worker.postMessage(null, [channel.port2]);
    return {worker, port:channel.port1};
  }
  function discardLoginFeed() {
    const feed = loginFeed;
    loginFeed = null;
    if (!feed) return;
    clearTimeout(feed.timer);
    feed.port.postMessage({type:'close'});
    feed.port.close();
    releasePreparedVideo(feed.video);
  }
  function releasePreparedVideo(video) {
    if (!video) return;
    video.removeAttribute('src');
    video.load();
  }
  function preloadVideo(row, preload = 'auto') {
    const video = document.createElement('video');
    video.dataset.avatar = row.id;
    video.dataset.source = row.feedVideoUrl;
    video.muted = video.playsInline = true;
    video.preload = preload;
    if (new URL(row.feedVideoUrl).hostname === 'firebasestorage.googleapis.com') video.crossOrigin = 'anonymous';
    video.src = row.feedVideoUrl;
    return video;
  }
  // The actual swipe order and media choice come from Flutter, including
  // public Home cards that the viewer has never marked as a favorite.
  const upcomingVideos = new Map();
  function upcomingKey(id, url) {
    return JSON.stringify([memberLogin(), id, url]);
  }
  function takeUpcomingVideo(id, url) {
    const key = upcomingKey(id, url);
    const entry = upcomingVideos.get(key);
    if (!entry) return null;
    upcomingVideos.delete(key);
    if (!entry.video.error) return entry.video;
    releasePreparedVideo(entry.video);
    return null;
  }
  window.hauauPrepareUpcomingVideo = (id, url) => {
    if (visits.get('/home')?.HasBufferedVideo(id, url)) return () => {};
    const key = upcomingKey(id, url);
    let entry = upcomingVideos.get(key);
    if (!entry) {
      // Metadata plus a seek requests a decodable frame near zero. Promote
      // this same paused element to the player when its card is selected.
      const video = visits.get('/home')?.TakePreparedVideo(id, url) || preloadVideo({id, feedVideoUrl:url}, 'metadata');
      video.dataset.feedReload = 'true';
      video.addEventListener('loadedmetadata', () => {
        if (upcomingVideos.get(key) === entry && video.readyState < 2 && video.duration > 0) {
          video.currentTime = Math.min(0.001, video.duration / 2);
        }
      }, {once:true});
      entry = {video, refs:0};
      upcomingVideos.set(key, entry);
    }
    entry.refs++;
    return () => {
      if (--entry.refs) return;
      // The outgoing route can dispose just before the incoming visit adopts it.
      setTimeout(() => {
        if (entry.refs || upcomingVideos.get(key) !== entry) return;
        upcomingVideos.delete(key);
        if (!entry.video.isConnected) releasePreparedVideo(entry.video);
      }, 1000);
    };
  };
  // Only the ordered public directory crosses sign-in. Account data and
  // selection are attached later by the regular Home visit.
  window.hauauHomeLoginForm = (opened, signedIn) => {
    if (!opened) {
      if (!signedIn) discardLoginFeed();
      else if (loginFeed) {
        clearTimeout(loginFeed.timer);
        loginFeed.timer = setTimeout(discardLoginFeed, 30000);
      }
      return;
    }
    if (loginFeed || !navigator.onLine || window.hauauAvatarViewer?.() ||
        !['', '#', '#/', '#/home', '#/sign-in'].includes(location.hash.split('?')[0])) return;
    try {
      const name = crypto.randomUUID();
      const feed = loginFeed = {...connectWorker(workerUrl('/home'), name), name};
      const fail = () => { if (loginFeed === feed) discardLoginFeed(); };
      feed.worker.onerror = feed.port.onmessageerror = fail;
      feed.port.onmessage = ({data}) => {
        if (loginFeed !== feed) return;
        if (data.type !== 'state') return fail();
        feed.state = data;
        const row = data.active?.page.items.find(item => item.id === data.selected);
        if (feed.video && (feed.version !== data.version || feed.video.dataset.source !== row?.feedVideoUrl)) {
          releasePreparedVideo(feed.video);
          feed.video = null;
        }
        if (row?.feedVideoUrl && !feed.video) {
          feed.video = preloadVideo(row);
          feed.version = data.version;
        }
      };
      feed.port.start();
      feed.port.postMessage({type:'prepareLogin', binding});
    } catch (_) { discardLoginFeed(); }
  };
  window.addEventListener('offline', discardLoginFeed);
  window.addEventListener('pagehide', discardLoginFeed);
  let warmFavorite, stopFavorite;
  function memberLogin() {
    const viewer = window.hauauAvatarViewer?.();
    if (viewer) return viewer;
    const app = window.firebase_core?.getApps().find(app =>
      app.name === '[DEFAULT]' && app.options.projectId === project);
    const user = app && window.firebase_auth?.getAuth(app).currentUser;
    const login = Date.parse(user?.metadata.lastSignInTime);
    return user && !user.isAnonymous && Number.isFinite(login)
      ? JSON.stringify({project,uid:user.uid,login}) : null;
  }
  function visibleScope() {
    const scope = typeof avatarStartupScope === 'function' ? avatarStartupScope() :
      (typeof publicAvatarVisit === 'function' ? publicAvatarVisit() : '');
    if (!scope && visits.has('/home') && ['', '#', '#/', '#/home'].includes(location.hash.split('?')[0]) &&
        memberLogin()) return '/home';
    return scope;
  }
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
  const selectedId = () => !scope || memberHome ? state?.selected : scope;
  let owner = account();
  let key = scope ? avatarPlayback.key(project,scope,owner) : 'hauau.guest.discovery.v1.' + project;
  const lastAvatar = 'hauau.publicAvatar.last.' + project;
  function account() {
    try {
      const current = window.hauauAvatarViewer?.();
      if (scope && current !== undefined) return current;
      if (memberHome) {
        const viewer = memberLogin();
        if (viewer) return viewer;
      }
      const login = JSON.parse(localStorage.getItem('hauau.profile.login.' + project));
      return login ? JSON.stringify({project:login.project, uid:login.uid, login:login.login}) : null;
    } catch (_) { return null; }
  }
  const foreground = () => scope === visibleScope();
  const avatarRoute = () => foreground() && (!!scope || location.hash.split('?')[0] === '#/explore');
  const events = scope ? new AbortController() : null;
  const listeners = new Map(), requests = new Map();
  let port, worker, successor, state, media, resume, failed = false, number = 0, poster, localPoster, startupTimer;
  let thumb, galleryThumb, earlyImage, reloadPlayer, mediaOwner, shareReturn, previousClip, favoriteCover, swipeSlot;
  const gallery = new Map();
  const recentVideos = new Map();
  // The full-size copy belongs to this visit, account and public edition.
  let reloadPhoto;
  function clearReloadPhoto() {
    if (reloadPhoto?.source?.startsWith('blob:')) URL.revokeObjectURL(reloadPhoto.source);
    if (reloadPhoto) earlyImage = null;
    reloadPhoto = null;
  }
  async function prepareReloadPhoto(entry) {
    const url = entry.url;
    try {
      // A normal image request can revalidate on browser reload. Use the same
      // HTTP cache and full-size bytes as the gallery when it preloads a slide.
      const response = await fetch(url, {cache:'force-cache', signal:AbortSignal.timeout(6000)});
      if (!response.ok) throw Error('Photo unavailable');
      const bytes = await response.blob();
      if (reloadPhoto !== entry) return;
      entry.source = URL.createObjectURL(bytes);
    } catch (_) {
      if (reloadPhoto !== entry) return;
      entry.source = url;
    }
    earlyImage = new Image();
    earlyImage.alt = '';
    earlyImage.decoding = 'sync';
    earlyImage.src = entry.source;
    earlyImage.decode().catch(() => {});
    redraw();
  }
  let preparedVideo, nextPage;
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
    if (favoriteCover?.isConnected && location.hash.split('?')[0] === '#/favorites' &&
        owner === account() && allowed() && navigator.onLine) return favoriteCover;
    return avatarRoute() && document.getElementById('home-start');
  }
  function restoredMedia(row) {
    return row && resume?.id === row.id && state?.active &&
      resume.revision === state.revision &&
      (state.revision || (resume.video && resume.video === row.feedVideoUrl)) ? resume : null;
  }
  // The viewer's mode belongs to the avatar. Only the media URLs, frames and
  // playback position depend on the directory revision.
  function scopedPhotoMode(row) {
    if (!scope || !row || owner !== account()) return;
    if (owner) {
      try {
        const viewer = JSON.parse(owner);
        const saved = JSON.parse(sessionStorage.getItem('owner.start.v1.' + project + '.heroPhotoIds'));
        if (viewer.project === project && saved?.uid === viewer.uid &&
            saved.login === viewer.login && Array.isArray(saved.data)) return saved.data.includes(row.id);
      } catch (_) {}
    }
    if (row.id !== state?.selected) return;
    if (media?.id === row.id && typeof media.photos === 'boolean') return media.photos;
    if (resume?.id === row.id && resume.account === owner && typeof resume.photos === 'boolean') return resume.photos;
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
    const photos = scopedPhotoMode(row);
    if (typeof photos === 'boolean') return !photos;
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
    const url = savedMedia?.photos && savedMedia.photo;
    const preview = url && galleryPreview(url);
    store({revision:state.revision, pivot:state.pivot, selected:state.selected, ...(memberHome && {account:account()}),
      active:state.active, thumb, media:savedMedia,
      ...(preview && {galleryThumb:{id:state.selected,url,revision:state.revision,frame:preview}})});
  }
  async function thumbnail(blob) {
    const bitmap = await createImageBitmap(blob);
    try {
      const scale = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/webp', .8);
    } finally { bitmap.close(); }
  }
  async function prepareThumb(blob, url, revision) {
    try {
      const frame = await thumbnail(blob);
      if (poster !== url || state?.revision !== revision) return;
      thumb = {url, revision, frame};
      remember(resume);
      updateGuestPortrait();
    } catch (_) { /* The full cached picture remains available. */ }
  }
  function galleryPreview(url) {
    if ((!scope && owner) || !url) return null;
    return gallery.get(url)?.frame || (galleryThumb?.url === url && galleryThumb.id === state?.selected &&
      galleryThumb.revision === state?.revision && isFrame(galleryThumb.frame) && galleryThumb.frame);
  }
  function dropPhoto(url) {
    const entry = gallery.get(url);
    if (entry?.objectUrl) URL.revokeObjectURL(entry.objectUrl);
    gallery.delete(url);
  }
  // Flutter preloads the next slide through this same blob that its Image uses.
  // Keep the current and upcoming slides, plus one preceding slide for quick returns.
  api.PreparePhoto = (id, url) => {
    const row = state?.active?.page.items.find(item => item.id === id);
    if ((!scope && owner) || !state?.revision || id !== state.selected || !row?.isPublic ||
        !row.imageUrls?.includes(url) || url === (row.avatarImageUrl || row.imageUrls[0])) return;
    if (reloadPhoto && reloadPhoto.id === id && reloadPhoto.revision === state.revision &&
        reloadPhoto.url === url) return reloadPhoto.ready;
    const previous = gallery.get(url);
    if (previous) return previous.ready;
    if (gallery.size >= 3) dropPhoto(gallery.keys().next().value);
    const entry = {};
    gallery.set(url, entry);
    entry.ready = (async () => {
      const response = await fetch(url, {cache:'force-cache', signal:AbortSignal.timeout(6000)});
      if (!response.ok) throw Error('Photo unavailable');
      const bytes = await response.blob();
      if (gallery.get(url) !== entry) return;
      entry.objectUrl = URL.createObjectURL(bytes);
      if (!/no-store/i.test(response.headers.get('cache-control') || '')) {
        thumbnail(bytes).then(frame => { entry.frame = frame; }).catch(() => {});
      }
    })().catch(() => { if (gallery.get(url) === entry) dropPhoto(url); });
    return entry.ready;
  };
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
  function discardVideo(video) {
    releasePreparedVideo(video);
    if (video.dataset.objectUrl) URL.revokeObjectURL(video.dataset.objectUrl);
  }
  function clearRecentVideos() {
    for (const video of recentVideos.values()) discardVideo(video);
    recentVideos.clear();
  }
  function releasePlayer(keep = false) {
    if (!reloadPlayer) return;
    const video = reloadPlayer;
    reloadPlayer = null;
    video.onplaying = video.onloadeddata = video.onloadedmetadata = video.onseeked = video.onerror = null;
    video.pause();
    video.remove();
    if (keep && memberHome && !video.error && owner === account() && state?.active) {
      recentVideos.set(video.dataset.avatar, video);
      if (recentVideos.size > 5) {
        const oldest = recentVideos.keys().next().value;
        discardVideo(recentVideos.get(oldest));
        recentVideos.delete(oldest);
      }
    } else discardVideo(video);
  }
  function playerFor(id, url) {
    return reloadPlayer?.dataset.avatar === id && reloadPlayer.dataset.source === url
      ? reloadPlayer : null;
  }
  function preparedFor(id, url) {
    return preparedVideo?.dataset.avatar === id && preparedVideo.dataset.source === url && !preparedVideo.error
      ? preparedVideo : null;
  }
  function recentFor(id, url) {
    const video = recentVideos.get(id);
    return memberHome && owner === account() && video?.dataset.source === url && !video.error ? video : null;
  }
  api.HasBufferedVideo = (id, url) => owner === account() && !!(playerFor(id, url) || recentFor(id, url));
  api.TakePreparedVideo = (id, url) => {
    const video = preparedFor(id, url);
    if (video) preparedVideo = null;
    return video;
  };
  api.ReloadPlayer = (id, url) => {
    const existing = playerFor(id, url) || preparedFor(id, url);
    if (existing) return existing;
    const row = state?.active?.page.items.find(item => item.id === id && item.isPublic && item.feedVideoUrl === url);
    if (!row || owner !== account()) return null;
    const buffered = recentFor(id, url) || upcomingVideos.get(upcomingKey(id, url))?.video;
    return buffered && state.selected === id ? preparePlayer(row) : buffered || null;
  };
  function preloadNeighbor() {
    if (!memberHome || !state?.active || !foreground() || document.querySelector('flutter-view')) return;
    const {items, next} = state.active.page;
    const index = items.findIndex(row => row.id === state.selected);
    if (index < 0) return;
    const row = items[index + 1] || (next && nextPage?.cursor === next ? nextPage.first : null);
    if (row?.feedVideoUrl && (recentFor(row.id, row.feedVideoUrl) || preparedFor(row.id, row.feedVideoUrl) ||
        upcomingVideos.has(upcomingKey(row.id, row.feedVideoUrl)))) return;
    releasePreparedVideo(preparedVideo);
    preparedVideo = row?.feedVideoUrl && resumeVideo(row) ? preloadVideo(row, 'metadata') : null;
    if (preparedVideo) preparedVideo.dataset.feedReload = 'true';
  }
  function preparePlayer(row, panel) {
    let video = playerFor(row.id, row.feedVideoUrl);
    if (!video) {
      releasePlayer(true);
      const warm = takeHomeClip(row);
      const recent = recentFor(row.id, row.feedVideoUrl);
      if (recentVideos.has(row.id)) {
        if (!recent) discardVideo(recentVideos.get(row.id));
        recentVideos.delete(row.id);
      }
      const prepared = recent || preparedFor(row.id, row.feedVideoUrl) || takeUpcomingVideo(row.id, row.feedVideoUrl);
      video = reloadPlayer = warm?.video || prepared || document.createElement('video');
      if (prepared) {
        if (video !== prepared) discardVideo(prepared);
        if (prepared === preparedVideo) preparedVideo = null;
      }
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
      if (!warm && !prepared && state.clipBytes) video.dataset.objectUrl = URL.createObjectURL(state.clipBytes);
      const source = new URL(warm?.objectUrl || video.dataset.objectUrl || row.feedVideoUrl);
      const saved = restoredMedia(row);
      let seconds = saved?.video === row.feedVideoUrl && Number.isFinite(saved.seconds) ? saved.seconds : 0;
      if (saved?.photos && saved.pausedClip?.url === row.feedVideoUrl) seconds = saved.pausedClip.seconds;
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
          revealFeed(preview);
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
      if (!warm && !prepared) video.src = source.href;
      if (!warm && !recent && prepared && seconds > 0) {
        const seek = () => {
          if (reloadPlayer === video && seconds < video.duration && Math.abs(video.currentTime - seconds) > .035) {
            video.currentTime = seconds;
          }
        };
        if (video.readyState >= 1) seek();
        else video.addEventListener('loadedmetadata', seek, {once:true});
      }
      if (backToFeed && seconds > 0) video.currentTime = seconds;
    }
    if (panel && !video.isConnected) {
      video.autoplay = true;
      panel.prepend(video);
      video.play().catch(() => {});
    }
    return video;
  }
  // Only the confirmed, collapsed controls may cross a reload. The account's
  // protected discussion, input and action permissions stay in Flutter.
  const railKey = 'hauau.avatar.rail.' + project;
  let confirmedRail;
  function recentRail(login) {
    if (login === undefined || !state?.revision) return null;
    try {
      const saved = JSON.parse(sessionStorage.getItem(railKey));
      if (saved?.login === login && saved.id === selectedId() && (saved.schema === 1 ||
          (saved.schema === undefined && saved.build === binding.build)) &&
          saved.revision === state.revision && saved.date <= Date.now() && saved.date > Date.now() - 5000) return saved.value;
    } catch (_) {}
    return null;
  }
  api.PresentRail = (login, raw) => {
    if (!avatarRoute() || !state?.active) return raw;
    const live = JSON.parse(raw);
    if (live.panel || live.privateChat) return raw;
    const viewer = window.hauauAvatarViewer?.();
    if (live.readError) {
      confirmedRail = null;
      try { sessionStorage.removeItem(railKey); } catch (_) {}
      return raw;
    }
    // The original controls and their surrounding layout are public UI. Only
    // render viewer-specific values after auth agrees with Flutter.
    const pending = !live.ready ? {...live,ready:true,visible:live.signedIn,previewOnly:true} : live;
    if (!live.signedIn && !login && viewer === null) {
      if (Number.isFinite(live.hearts)) {
        confirmedRail = {login:null,id:selectedId(),revision:state.revision,build:binding.build,
          value:{hearts:live.hearts}};
        return raw;
      }
      const saved = recentRail(null);
      return Number.isFinite(saved?.hearts) ? JSON.stringify({...pending,hearts:saved.hearts,previewOnly:false}) : raw;
    }
    if (!login || viewer !== login) return JSON.stringify(pending);
    if (live.signedIn) {
      const {signedIn,favoriteStart,favoriteEnd,lang,rtl} = live;
      const labels = Object.fromEntries(['likeListing','unlikeListing','commentsTitle','favorite','shareListing']
        .map(k => [k,live.labels?.[k] || '']));
      const same = confirmedRail?.login === login && confirmedRail.id === selectedId() &&
        confirmedRail.revision === state.revision;
      const values = confirmedControls((same && confirmedRail.value) || recentRail(login),live);
      confirmedRail = {login, id:selectedId(), revision:state.revision, build:binding.build,
        value:{...values,signedIn,favoriteStart,favoriteEnd,lang,rtl,labels}};
      return JSON.stringify({...pending,...values,previewOnly:!Number.isFinite(values.hearts),
        ...(live.favoriteSaving && {favoriteSelected:live.favoriteSelected})});
    }
    return JSON.stringify(pending);
  };
  function handoffRail() {
    try {
      if (confirmedRail && confirmedRail.revision === state?.revision &&
          confirmedRail.login === window.hauauAvatarViewer?.() && confirmedRail.login === account()) {
        sessionStorage.setItem(railKey, JSON.stringify({...confirmedRail,schema:1,date:Date.now()}));
      }
    } catch (_) {}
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
    const current = account();
    if (owner !== current) {
      disconnect();
      owner = current;
      key = avatarPlayback.key(project,scope,owner);
      resume = previousClip = confirmedRail = reloadIntent = null;
      failed = false;
      for (const fn of listeners.keys()) listeners.set(fn,0);
      if (foreground() || listeners.size) open();
    }
    if (confirmedRail?.login !== window.hauauAvatarViewer?.()) confirmedRail = null;
    redraw();
  }, {signal:events.signal});
  let toolbarIntent, reloadIntent;
  const controls = feedControls({
    rich:!!scope || guestReload, signal:events?.signal, account,
    portrait(image, url) {
      if (guestReload) {
        guestPortrait = image;
        updateGuestPortrait();
      } else {
        const source = cachedPortrait(url) || (url && url === poster && localPoster) || url;
        if (source && image.getAttribute('src') !== source) image.src = source;
        if (!source) image.removeAttribute('src');
      }
    },
    onTool(action) {
      const mediaChoice = action === 'video' || action === 'photos';
      if (toolbarIntent && !(mediaChoice && ['video','photos'].includes(toolbarIntent.action))) return;
      toolbarIntent = {action, id:selectedId(), login:account(), revision:state?.revision};
      const host = shell();
      if (mediaChoice &&
          host && foreground() && state?.active && owner === account() && allowed() && navigator.onLine) {
        host.dataset.mediaChoice = action;
        host.dataset.mediaRevision = state.revision;
        host.dataset.mediaAvatar = selectedId();
        redraw();
      }
    }
  });
  function drawRail(panel, row) {
    const login = scope ? window.hauauAvatarViewer?.() : null;
    const member = login === undefined ? returningAvatarMember() : !!login;
    let saved = recentRail(login);
    if (!saved && login === undefined && navType === 'reload') {
      const prior = recentRail(member ? account() : null);
      if (prior) saved = member
        ? {hearts:prior.hearts,count:prior.count,visible:prior.visible,labels:prior.labels}
        : {hearts:prior.hearts};
    }
    controls.drawRail(panel, row, selectedId() || row.id, member, saved, favoriteCover?.contains(panel) && member);
  }
  function revealFeed(panel) {
    // The outgoing member's marked star can only enter a new document after
    // Firebase restores the same account. Its auth callback redraws the rail.
    if (scope && navType === 'reload' && account() && window.hauauAvatarViewer?.() === undefined &&
        recentRail(account())?.signedIn) return;
    controls.whenReady(() => {
      if (panel.isConnected && !panel.hidden) window.hauauHeroMedia?.reveal();
    });
  }
  api.TakeToolbarAction = (mediaReady,mediaOnly) => {
    if (!toolbarIntent) return '';
    const {action, id, login, revision} = toolbarIntent;
    if (!foreground() || id !== selectedId() || login !== account() || revision !== state?.revision) {
      toolbarIntent = null;
      return '';
    }
    const isMedia = action === 'photos' || action === 'video';
    if ((isMedia && !mediaReady) || (!isMedia && mediaOnly)) return '';
    toolbarIntent = null;
    return action;
  };
  function redraw() {
    const host = shell();
    if (!host || (memberHome && host.dataset.privateHomeStart)) return;
    const items = state?.active?.page.items;
    const row = items?.find(item => item.id === state.selected) || items?.[0];
    const url = row?.avatarImageUrl || row?.imageUrls?.[0];
    const panel = host.querySelector('[data-guest-preview]');
    if (favoriteCover && host === favoriteCover && (!row?.isPublic || row.id !== scope)) {
      panel.hidden = true;
      return;
    }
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
    if (reloadIntent && row.feedVideoUrl) {
      const intent = reloadIntent;
      reloadIntent = null;
      if (saved && row.isPublic && intent.id === row.id && intent.login === account() &&
          intent.revision === state.revision && intent.source === row.feedVideoUrl &&
          (intent.action === 'photos' || intent.action === 'video')) {
        toolbarIntent = intent;
        host.dataset.mediaChoice = intent.action;
        host.dataset.mediaAvatar = row.id;
        host.dataset.mediaRevision = state.revision;
      }
    }
    if (memberHome) host.dataset.publicAvatar = row.id;
    if (host.dataset.mediaChoice && (row.id !== host.dataset.mediaAvatar || owner !== account() ||
        String(state.revision) !== host.dataset.mediaRevision ||
        !row.isPublic || !foreground() || !allowed() || !navigator.onLine)) delete host.dataset.mediaChoice;
    const choice = host.dataset.mediaChoice;
    const videoMode = choice ? choice === 'video' : resumeVideo(row);
    if ((scope || guestReload) && row.id === selectedId()) controls.drawToolbar(host, row, videoMode);
    controls.drawCaption(panel, row);
    drawRail(panel, row);
    if (videoMode) {
      delete img.dataset.heroPhoto;
      img.hidden = true;
      img.onload = null;
      if (!row.feedVideoUrl) { panel.hidden = true; return; }
      const player = preparePlayer(row, panel);
      if (choice === 'video' && player.paused) player.play().catch(() => {});
      if (choice === 'video' && player.readyState < 2 && img.complete && img.naturalWidth) {
        img.dataset.videoFrame = '';
        img.hidden = panel.hidden = false;
        return;
      }
      // A favorite can reuse its poster on navigation. Refresh reveals the running decoder.
      const poster = scope && !movingReload && saved?.account === account() && saved?.video === row.feedVideoUrl && isFrame(saved?.frame) ? saved.frame : null;
      if (poster && player.readyState < 2) {
        player.poster = poster;
        img.dataset.videoFrame = '';
        img.hidden = false;
        if (img.getAttribute('src') !== poster) img.src = poster;
        img.onload = () => {
          if (playerFor(row.id,row.feedVideoUrl) === player && img.isConnected && !img.hidden) {
            panel.hidden = false;
            revealFeed(panel);
          }
        };
      }
      panel.hidden = (player.readyState < 2 || (movingReload && (player.seeking || player.paused))) &&
        !(poster && img.complete && img.naturalWidth);
      if (!panel.hidden) revealFeed(panel);
      return;
    }
    takeHomeClip(null);
    let outgoingVideo;
    if (row.feedVideoUrl) {
      const prepared = preparePlayer(row);
      if (panel.contains(prepared)) outgoingVideo = prepared;
      if (outgoingVideo || !prepared.isConnected) prepared.pause();
    } else releasePlayer(true);
    img.hidden = false;
    delete img.dataset.videoFrame;
    const photo = saved?.photo && row.imageUrls?.includes(saved.photo)
      ? saved.photo : (scope && row.imageUrls?.[0]) || url;
    const preview = url && thumb?.url === url && thumb.revision === state.revision ? thumb.frame : null;
    // Keep the decoded photo when the portrait worker sends a second source
    // for the same image. Changing src here can blank an already visible cover.
    const samePhoto = (scope || guestReload) && photo && (!img.complete || img.naturalWidth > 0) && img.dataset.heroPhoto === photo &&
      img.dataset.heroRevision === state.revision && img.dataset.heroAvatar === row.id;
    // On a direct feed refresh this image fills the screen until Flutter has painted
    // the original. Use those same pixels on the first frame as well.
    const fullHero = movingReload && avatarRoute() && row.isPublic && photo;
    const restoringPhoto = fullHero && reloadPhoto?.id === row.id &&
      reloadPhoto.revision === state.revision && reloadPhoto.url === photo;
    if (restoringPhoto && !reloadPhoto.source) { panel.hidden = true; return; }
    const source = (samePhoto && img.getAttribute('src')) || (restoringPhoto && reloadPhoto.source) ||
      fullHero || galleryPreview(photo) ||
      (photo === url && preview) || (photo === poster && localPoster) ||
      ((scope || !owner || photo !== url) && photo);
    if (earlyImage && earlyImage.getAttribute('src') === source && earlyImage !== img) {
      img.replaceWith(earlyImage);
      img = earlyImage;
    }
    if (source && img.getAttribute('src') !== source) img.src = source;
    if ((scope || guestReload) && source) {
      img.dataset.heroPhoto = photo;
      img.dataset.heroRevision = state.revision;
      img.dataset.heroAvatar = row.id;
    }
    const photoReady = source && img.complete && img.naturalWidth;
    if (photoReady) outgoingVideo?.remove();
    else if (outgoingVideo) img.hidden = true;
    panel.hidden = !photoReady && !outgoingVideo;
    if (!panel.hidden) revealFeed(panel);
    img.onload = () => {
      if (state?.active && img.getAttribute('src') === source) {
        if (outgoingVideo && panel.contains(outgoingVideo)) outgoingVideo.remove();
        img.hidden = false;
        panel.hidden = false;
        revealFeed(panel);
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
    swipeSlot?.replaceChildren();
    favoriteCover?.remove();
    favoriteCover = null;
    toolbarIntent = null;
    takeHomeClip(null);
    if (mediaOwner) window.hauauHeroMedia?.watch(mediaOwner, null);
    mediaOwner = null;
    releasePlayer();
    clearRecentVideos();
    releasePreparedVideo(preparedVideo);
    preparedVideo = nextPage = null;
    clearTimeout(startupTimer);
    if (port) { port.onmessage = port.onmessageerror = null; port.postMessage({type:'close', returningFromShare}); port.close(); }
    if (worker) worker.onerror = null;
    releaseSuccessor();
    port = worker = null;
    for (const url of gallery.keys()) dropPhoto(url);
    galleryThumb = null;
    clearReloadPhoto();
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
      let saved, name, upgrade, prepared;
      try {
        saved = (scope || restoring) ? avatarPlayback.read(binding,scope,account()) : undefined;
        if (scope || guestReload) {
          const intent = JSON.parse(sessionStorage.getItem(key+'.mediaClick') || 'null');
          sessionStorage.removeItem(key+'.mediaClick');
          if (navType === 'reload' && intent && Date.now() >= intent.at && Date.now()-intent.at < 5000) reloadIntent = intent;
        }
        const previousRow = (scope || guestReload) && saved?.active?.page?.items?.find(row =>
          row.id === (!scope || memberHome ? saved.selected : scope));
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
        galleryThumb = scope || !owner ? saved?.galleryThumb : null;
        // Decode while the worker confirms publication. The panel stays hidden until confirmed.
        const early = !resume?.video && (resume?.photos && galleryThumb && galleryThumb.url === resume.photo &&
          galleryThumb.id === resume.id && galleryThumb.revision === resume.revision && galleryThumb.frame ||
          (!resume?.photo || resume.photo === thumb?.url) && thumb?.frame);
        const cachedPhoto = movingReload && previousRow?.isPublic && resume?.photos &&
          resume.id === previousRow.id && resume.revision === saved.revision &&
          (previousRow.imageUrls?.includes(resume.photo) || previousRow.avatarImageUrl === resume.photo)
          ? resume.photo : null;
        if (avatarRoute() && cachedPhoto) {
          reloadPhoto = {id:previousRow.id, revision:saved.revision, url:cachedPhoto};
          reloadPhoto.ready = prepareReloadPhoto(reloadPhoto);
        } else if (avatarRoute() && isFrame(early)) {
          earlyImage = new Image();
          earlyImage.alt = '';
          earlyImage.decoding = 'sync';
          earlyImage.src = early;
          earlyImage.decode().catch(() => {});
        }
        const tabKey = key + '.tab' + (memberHome ? '.' + owner : '');
        if (memberHome && loginFeed && !saved) {
          prepared = loginFeed;
          loginFeed = null;
          clearTimeout(prepared.timer);
        } else if (memberHome && loginFeed) discardLoginFeed();
        name = prepared?.name || sessionStorage.getItem(tabKey) || crypto.randomUUID();
        sessionStorage.setItem(tabKey, name);
        if (scope && restoring && !prepared) upgrade = JSON.parse(sessionStorage.getItem(key+'.upgradeWorker') || 'null');
        if (scope) sessionStorage.removeItem(key+'.upgradeWorker');
      } catch (_) {}
      const script = workerUrl(scope);
      const startupScript = new URL(script);
      if (upgrade && !prepared && typeof SharedWorker === 'function') {
        // Reconnect to the outgoing release's still-live publication listener and clip.
        // SharedWorker identity includes both the complete URL and the name.
        startupScript.search = '';
        startupScript.searchParams.set('sdk',binding.sdk);
        startupScript.searchParams.set('build',upgrade.build);
        if (memberHome) startupScript.searchParams.set('home','2');
        else startupScript.searchParams.set('avatar',scope);
      }
      ({worker, port} = prepared || connectWorker(startupScript, upgrade?.worker || name || crypto.randomUUID()));
      preparedVideo = prepared?.video;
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
          else {
            if (memberHome && wait.cursor && wait.version === state?.version) {
              nextPage = {cursor:wait.cursor, first:data.page.items[0]};
              preloadNeighbor();
            }
            wait.resolve(JSON.stringify(data.page));
          }
          return;
        }
        clearTimeout(startupTimer);
        const hadResult = !!state?.active;
        if (!hadResult && data.active && data.localCounts) {
          console.debug('Hauau Gast-Feed', JSON.stringify(data.localCounts));
        }
        const changed = state?.version !== data.version;
        if (reloadPhoto && (!data.active || data.revision !== reloadPhoto.revision || data.selected !== reloadPhoto.id)) {
          clearReloadPhoto();
        }
        if (changed || state?.selected !== data.selected) {
          for (const url of gallery.keys()) dropPhoto(url);
        }
        if (changed) {
          releasePlayer();
          clearRecentVideos();
          if (state) {
            releasePreparedVideo(preparedVideo);
            preparedVideo = nextPage = null;
          }
        }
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
        preloadNeighbor();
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
      port.postMessage({type:'open', binding, account:owner, saved, reloadClip,
        photoAvatar:(scope || !owner) && resume?.photos === true ? resume.id : null, explore:avatarRoute() || scope === warmFavorite,
        portraitCached:(guestReload || memberHome) && isFrame(thumb?.frame) ? {url:thumb.url, revision:thumb.revision} : null});
      // With no Home card to restore, Flutter can read the live public directory
      // itself if the browser worker stalls on its first server subscription.
      const coldHome = memberHome && !saved?.active && !prepared?.state?.active &&
        !window.privateHomeAvatar?.();
      startupTimer = setTimeout(fallback, coldHome ? 700 : 9000);
      if (prepared?.state) port.onmessage({data:prepared.state});
      return true;
    } catch (_) { fallback(); return false; }
  }
  api.ShellReady = () => {
    const host = scope && shell();
    const panel = host && host.querySelector('[data-guest-preview]');
    // Start the authentic controls in parallel with the publication check.
    // The media shell stays hidden until the worker confirms its row.
    if (scope && !memberHome && panel && !panel.querySelector('[data-start-rail]')) drawRail(panel, {});
    redraw();
  };
  // The plug-in attaches its platform view after Flutter paints the card.
  // Release the reload cover only when that player's own frame is presentable.
  let pendingPlayer;
  api.WaitForVideo = (url, done) => {
    const host = shell();
    if (!host) { done(); return; }
    const expected = guestReload || favoriteCover ? playerFor(state?.selected, url) : null;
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
    const photos = scopedPhotoMode(row);
    if (!saved) return typeof photos === 'boolean' ? JSON.stringify({photos}) : '';
    return JSON.stringify({
      photo:row.imageUrls?.includes(saved.photo) ? saved.photo : null,
      video:row.feedVideoUrl === saved.video ? saved.video : null, seconds:saved.seconds, photos:photos ?? saved.photos
    });
  };
  api.Initial = () => state?.active ? JSON.stringify(state.active.page) : '';
  api.Selected = () => state?.selected || '';
  api.Poster = (url, portraitOnly) => ((movingReload || memberHome || (!scope && !owner)) && portraitOnly && (cachedPortrait(url) || galleryPreview(url))) ||
    (reloadPhoto && reloadPhoto.url === url && reloadPhoto.id === state?.selected &&
      reloadPhoto.revision === state?.revision && owner === account() && reloadPhoto.source) ||
    gallery.get(url)?.objectUrl || (url === poster && localPoster) || url;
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
  api.WarmFavorite = () => api.Watch(project, () => {
    const row = state?.active?.page.items.find(item => item.id === scope && item.isPublic);
    if (row?.feedVideoUrl && resumeVideo(row)) preparePlayer(row);
  });
  api.SwipePreview = (slot, login, photos) => {
    swipeSlot = slot;
    slot.style.cssText = 'height:100%;width:100%;pointer-events:none;overflow:hidden';
    let visible = false;
    function syncPlayback() {
      const video = slot.firstElementChild;
      if (!video || video !== reloadPlayer) return;
      if (visible && !document.hidden && owner === login && account() === login) {
        if (video.paused) video.play().catch(() => {});
      } else if (!video.paused) video.pause();
    }
    const visibility = new IntersectionObserver(entries => {
      const entry = entries[entries.length - 1];
      visible = entry.isIntersecting && entry.intersectionRatio > 0;
      syncPlayback();
    }, {threshold:[0, 0.001]});
    visibility.observe(slot);
    document.addEventListener('visibilitychange', syncPlayback);
    const stop = api.Watch(project, () => {
      const row = state?.active?.page.items.find(item => item.id === scope && item.isPublic);
      if (login !== owner || login !== account() || !row || !allowed() || !navigator.onLine) {
        slot.replaceChildren();
        return;
      }
      if (foreground()) return;
      let element;
      if ((row.hasFeedVideo || row.feedVideoUrl) && (photos == null ? resumeVideo(row) : !photos)) {
        if (!row.feedVideoUrl) { slot.replaceChildren(); return; }
        element = preparePlayer(row);
        if (element.isConnected && element.parentElement !== slot) return;
        element.removeAttribute('poster');
      } else {
        const url = row.imageUrls?.[0] || row.avatarImageUrl;
        if (!url) { slot.replaceChildren(); return; }
        element = slot.querySelector('img') || new Image();
        if (element.getAttribute('src') !== url) element.src = url;
      }
      if (slot.firstElementChild !== element) slot.replaceChildren(element);
      element.style.width = element.style.height = '100%';
      element.style.objectFit = 'cover';
      syncPlayback();
    });
    return (keepVideoSlot = false) => {
      visibility.disconnect();
      document.removeEventListener('visibilitychange', syncPlayback);
      if (swipeSlot === slot) swipeSlot = null;
      if (!keepVideoSlot) slot.replaceChildren();
      stop?.();
    };
  };
  api.OpenFavoriteCover = section => {
    if (!port || !section?.isConnected || !owner || owner !== account() ||
        !allowed() || !navigator.onLine || location.hash.split('?')[0] !== '#/favorites') return;
    if (!favoriteCover?.isConnected) {
      favoriteCover = document.createElement('div');
      favoriteCover.id = 'home-start';
      favoriteCover.dataset.publicAvatar = scope;
      favoriteCover.dataset.discovery = '';
      favoriteCover.append(document.getElementById('home-intro').content.cloneNode(true));
      section.append(favoriteCover);
    }
    redraw();
  };
  api.AdoptFavoriteCover = () => {
    if (!favoriteCover || !state?.active?.page.items.some(row => row.id === scope && row.isPublic) ||
        owner !== account() || !allowed() || !navigator.onLine || favoriteCover.parentNode === document.body) return;
    if (favoriteCover.isConnected && document.body.moveBefore) document.body.moveBefore(favoriteCover, null);
    else document.body.append(favoriteCover);
  };
  api.Read = after => {
    const cursor = after ?? state?.active?.cursor ?? '';
    if (state?.active?.cursor === cursor) return Promise.resolve(JSON.stringify(state.active.page));
    if (!port) return Promise.reject(Error('Guest feed unavailable'));
    return new Promise((resolve,reject) => {
      requests.set(++number,{resolve,reject,cursor,version:state?.version});
      port.postMessage({type:'read', cursor, request:number});
    });
  };
  // Both return paths require confirmation of the public directory revision.
  try {
    if (!restoring && !scope) {
      store(null);
      sessionStorage.removeItem(key + '.tab');
    }
    if (avatarRoute() || (foreground() && guestLanding()) || (memberHome && loginFeed)) open();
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
    const host = (scope || guestReload) && shell();
    const choice = host?.dataset?.mediaChoice;
    const selected = choice && state?.active?.page.items.find(row => row.id === host.dataset.mediaAvatar);
    const activeMedia = selected && selected.isPublic && selected.id === state.selected &&
      owner === account() && String(state.revision) === host.dataset.mediaRevision
      ? {id:selected.id, photos:choice === 'photos', photo:host.querySelector('[data-guest-preview] img')?.dataset.heroPhoto ||
        media?.photo || restoredMedia(selected)?.photo || selected.imageUrls?.[0] || selected.avatarImageUrl}
      : media || (reloadPlayer?.isConnected ?
      {id:reloadPlayer.dataset.avatar, video:reloadPlayer.dataset.source} : null);
    if (state?.active && activeMedia && activeMedia.id === state.selected && avatarRoute()) {
      const row = state.active.page.items.find(item => item.id === activeMedia.id);
      if (row) {
        // Flutter may already own the paused decoder behind the photo. A
        // second reload before it reports its mode must keep the photo choice.
        if (!media && !selected && !resumeVideo(row)) return;
        const saved = {...activeMedia, revision:state.revision, account:owner, ...(scope && {memberNav:!!document.querySelector('.hauau-start-nav:not([hidden])')})};
        if (selected && leavingDocument) {
          try { sessionStorage.setItem(key+'.mediaClick',JSON.stringify({id:row.id,login:owner,
            action:choice,revision:state.revision,source:row.feedVideoUrl,at:Date.now()})); } catch (_) {}
        }
        if (saved.photos && row.feedVideoUrl) {
          const player = playerFor(row.id,row.feedVideoUrl) || [...document.querySelectorAll('video')].find(v =>
            v.dataset.source === row.feedVideoUrl || v.currentSrc === row.feedVideoUrl);
          const previous = restoredMedia(row);
          if (player?.readyState >= 2) saved.pausedClip = {url:row.feedVideoUrl,seconds:player.currentTime};
          else if (previous?.pausedClip?.url === row.feedVideoUrl) saved.pausedClip = previous.pausedClip;
        }
        if (saved.photos === false) saved.video ||= row.feedVideoUrl;
        if (row.feedVideoUrl && saved.video === row.feedVideoUrl) {
          const previous = restoredMedia(row);
          const prepared = playerFor(row.id, saved.video);
          const element = ((scope && !memberHome) || prepared?.isConnected ? prepared : null) || [...document.querySelectorAll('video')].find(v =>
            (!v.dataset.avatar || v.dataset.avatar === row.id) &&
            (v.dataset.source === saved.video || v.currentSrc === saved.video || v.src === saved.video) &&
            v.getBoundingClientRect().height) || (memberHome ? prepared : null);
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
    if (!event.persisted && scope && foreground() && owner && state?.active &&
        owner === window.hauauAvatarViewer?.() && owner === account() && allowed() && navigator.onLine) {
      try {
        const name = 'hauau.profile.login.'+project;
        if (!localStorage.getItem(name)) localStorage.setItem(name,JSON.stringify({...JSON.parse(owner),member:true}));
      } catch (_) {}
    }
    saveVisibleMedia(!event.persisted);
    if (scope || avatarRoute()) handoffRail();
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
    return (!scope || scope === '/home') && visits.get(scope)?.Selected() === id ? visits.get(scope) : visits.get(id);
  };
  window.hauauFavoriteFeedRows = (projectId, uid, login, revision, ids) => {
    const owner = JSON.stringify({project, uid, login});
    if (projectId !== project || memberLogin() !== owner || !revision) return '';
    try {
      const missing = new Set(JSON.parse(ids)), rows = [];
      function take(scope) {
        const saved = avatarPlayback.read(binding, scope, owner);
        if (saved?.revision !== revision) return;
        for (const row of saved.active?.page?.items || []) {
          if (row.isPublic === true && missing.delete(row.id)) {
            const {id, firstName, firstNamePublic, nickname, nicknamePublic, lastName,
              lastNamePublic, avatarImageUrl, hasFeedVideo, shortBio} = row;
            rows.push({id, isPublic:true, firstName, firstNamePublic, nickname,
              nicknamePublic, lastName, lastNamePublic, avatarImageUrl, hasFeedVideo, shortBio});
          }
        }
      }
      take('/home');
      for (const id of missing) take(id);
      return JSON.stringify(rows);
    } catch (_) { return ''; }
  };
  window.hauauWarmFavorite = id => {
    if (id === warmFavorite && (!id || stopFavorite)) return;
    stopFavorite?.();
    stopFavorite = null;
    warmFavorite = id;
    if (id) stopFavorite = visit(id).WarmFavorite();
  };
  window.hauauOpenFavoriteCover = (id,section) => {
    window.hauauWarmFavorite(id);
    if (stopFavorite) visits.get(id)?.OpenFavoriteCover(section);
  };
  window.hauauAdoptFavoriteCover = id => visits.get(id)?.AdoptFavoriteCover();
  window.hauauFavoriteSwipePreview = (id, slot, login, photos) =>
    login && login === memberLogin() ? visit(id).SwipePreview(slot, login, photos) : null;
  window.hauauPresentAvatarRail = (id, login, value) => {
    return window.hauauOwnerPhoto?.rail?.(id, login, value) ||
      currentVisit(id)?.PresentRail(login, value) || value;
  };
  window.hauauTakeAvatarToolbarAction = (id, ready) => window.hauauOwnerPhoto?.takeMedia?.(id,ready) ||
    currentVisit(id)?.TakeToolbarAction(ready,!!document.querySelector('#home-start:not([data-owner-avatar])')) || '';
  window.hauauGuestReloadPlayer = (id,url,scope) => {
    if (scope && scope !== visibleScope()) return null;
    const active = visits.get(scope || visibleScope())?.ReloadPlayer(id,url);
    if (active) return active;
    const publicPlayer = visits.get(id)?.ReloadPlayer(id,url);
    return publicPlayer?.isConnected ? publicPlayer : null;
  };
  window.hauauPrepareGuestPhoto = async (id,url) => {
    await visits.get(visibleScope())?.PreparePhoto(id,url);
  };
  for (const method of ['ShellReady','WaitForVideo','OpenShare']) {
    window['hauauGuest' + method] = (...args) => visit(visibleScope())[method](...args);
  }
  for (const [method, count] of Object.entries({Media:4, Poster:2, Resume:1, Select:1, Clip:2})) {
    window['hauauGuest' + method] = (...args) => {
      const visible = visibleScope(), explicit = args[count];
      if (explicit && explicit !== visible) {
        if (method === 'Poster') return args[0];
        if (method === 'Resume') return '';
        return;
      }
      const scope = explicit || (method === 'Media' || method === 'Poster' || visible === '/home' || args[0] === visible ? visible : '');
      return visit(scope)[method](...args.slice(0,count));
    };
  }
  for (const [method, count] of Object.entries({Initial:0,Selected:0,Watch:2,Read:1})) {
    window['hauauGuest' + method] = (...args) => {
      const scope = args[count] || '';
      const result = visit(scope)[method](...args.slice(0, count));
      if (method === 'Watch' && scope && scope === warmFavorite && result) {
        visit(scope).AdoptFavoriteCover();
        window.hauauWarmFavorite('');
      }
      return result;
    };
  }
  visit(visibleScope());
})();
