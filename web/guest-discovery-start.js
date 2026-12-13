// Start at document load. Flutter adopts the playing element on a video reload.
(() => {
  // The startup card and the interactive feed pass their current state and
  // action owner to the same control. An early click is delivered only once.
  window.hauauRenderAvatarToolbar = (tools, id, photos, switchable, ready, labels, count, act) => {
    tools.dataset.toolbarAvatar = id;
    tools.hidden = false;
    tools.toggleAttribute('data-photos', photos);
    for (const name of ['mode','media','search','cart']) {
      const button = tools.querySelector('[data-tool=' + name + ']');
      button.hidden = name === 'mode' || (name === 'media' && !switchable);
      button.disabled = button.hidden || (name === 'media' && !ready);
      if (labels?.[name]) {
        button.title = labels[name];
        button.setAttribute('aria-label', labels[name]);
      }
    }
    if (count != null) tools.querySelector('[data-cart-count]').textContent = '(' + count + ')';
    tools.onclick = event => {
      const button = event.target.closest('button[data-tool]');
      if (!button || button.hidden || button.disabled || tools.inert) return;
      const name = button.dataset.tool;
      act(name === 'media' ? (tools.hasAttribute('data-photos') ? 'video' : 'photos') : name);
    };
  };
  // The directory and the protected media reader supply already authorized
  // rows to the same card. A media source never decides its layout.
  function drawFeedCard(host, panel, row, controls, video, toolbar, drawRail, canSwitch) {
    if (toolbar) controls.drawToolbar(host, row, video, canSwitch);
    controls.drawCaption(panel, row);
    drawRail(panel, row);
  }
  function decodedFrame(player, ready) {
    if (!player || typeof createImageBitmap !== 'function') { ready(); return; }
    // A render-blocked document cannot wait for a compositor callback.
    createImageBitmap(player,{resizeWidth:1,resizeHeight:1}).then(frame => {
      frame.close();
      ready();
    },ready);
  }
  function presentFeedCard(panel, player, verifyFrame, current, onReady) {
    decodedFrame(verifyFrame ? player : null, () => {
      if (!current()) return;
      panel.hidden = false;
      onReady?.();
      window.hauauHeroMedia?.reveal(player);
    });
  }
  window.hauauReloadCard = {draw:drawFeedCard, present:presentFeedCard, decodedFrame};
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

  // The startup card and Flutter mount the same controls. Transferring a host
  // replaces its input owner and keeps the rendered content in its shadow root.
  const feedControlOwners = new WeakMap();
  function mountControl(kind, host, value, act) {
    feedControlOwners.get(host)?.dispose();
    let root = host.shadowRoot;
    if (!root) {
      root = host.attachShadow({mode:'open'});
      const template = document.getElementById('first-feed-panel').content;
      const view = template.querySelector('#'+kind).cloneNode(true);
      view.hidden = false;
      root.append(template.querySelector('style').cloneNode(true),view);
    }
    const view = root.getElementById(kind);
    let state, layout;
    function update(value) {
      if (feedControlOwners.get(host) !== control) return;
      state = JSON.parse(value);
      host.dir = state.rtl ? 'rtl' : 'ltr';
      host.lang = state.lang;
      host.classList.toggle('compact-type',!!state.compactType);
      if (kind === 'caption') paintCaption(root,state);
      else window.hauauFirstPanel.paintFeedRail(view,state.ready ? state :
        {...state,ready:true,visible:state.signedIn,previewOnly:true});
    }
    const control = {update, dispose() {
      if (feedControlOwners.get(host) !== control) return;
      feedControlOwners.delete(host);
      view.onclick = null;
      layout?.disconnect();
    }};
    feedControlOwners.set(host,control);
    view.onclick = event => {
      const button = event.target.closest('button');
      if (button && !button.disabled) act(button.dataset.act);
    };
    update(value);
    if (kind === 'caption') {
      layout = new ResizeObserver(() => paintCaption(root,state));
      layout.observe(host);
    }
    return control;
  }
  window.hauauMountHomeCaption = (host,value,open) => mountControl('caption',host,value,open);
  window.hauauMountFeedRail = (host,value,act) => mountControl('rail',host,value,act);

  function feedControls({rich, signal, account, portrait, onTool}) {
    let caption, rail, railHost, railState, captionView, railView;
    signal?.addEventListener('abort',() => {
      captionView?.dispose();
      railView?.dispose();
    },{once:true});
    function drawCaption(panel, row) {
      const heading = row.nickname || row.firstName;
      const bio = row.shortBio?.trim() || '';
      if (!rich) {
        panel.querySelector('strong').textContent = heading;
        panel.querySelector('span').textContent = bio;
        return;
      }
      const footer = panel.querySelector('footer');
      footer.dataset.avatarCaptionHost = '';
      footer.hidden = !bio && !heading;
      if (footer.hidden) return;
      if (caption && !footer.contains(caption)) {
        // Flutter can adopt the previous caption while the next card is
        // entering. Leave its live host in place and bind this card's footer.
        if (caption.isConnected && caption.dataset.avatarCaption === row.id &&
            caption.dataset.controlLogin === (account() || '')) return;
        captionView?.dispose();
        caption = captionView = null;
      }
      let labels;
      try { labels = JSON.parse(sessionStorage.getItem('hauau.start.labels.v2')); } catch (_) {}
      const state = JSON.stringify({captionOnly:true, heading, bio, lang:labels?.code || document.documentElement.lang || 'de',
        rtl:panel.closest('[dir]')?.dir === 'rtl', compactType:window.innerWidth > 600,
        labels:{captionMore:labels?.labels?.captionMore || ''}});
      if (!caption) {
        caption = document.createElement('div');
        caption.dataset.panelPaint = 'caption';
        footer.replaceChildren(caption);
        captionView = window.hauauMountHomeCaption(caption,state,() => { caption.dataset.openCaption = 'true'; });
      } else captionView.update(state);
      if (caption.dataset.avatarCaption !== row.id || caption.dataset.controlLogin !== (account() || '')) delete caption.dataset.openCaption;
      caption.dataset.avatarCaption = row.id;
      caption.dataset.controlLogin = account() || '';
    }
    function railIntent(intent) {
      if (!rail?.contains(railHost) || railHost.dataset.railIntent) return;
      railHost.dataset.railIntent = JSON.stringify({request:-1,...intent});
      railHost.dataset.intentLogin = account() || '';
    }
    function drawRail(panel, row, id, member, saved, selectedFavorite) {
      if (!rich) return;
      if (!rail) {
        rail = document.createElement('aside');
        rail.dataset.startRail = '';
        rail.append(document.getElementById('avatar-rail-start').content.cloneNode(true));
        railHost = rail.querySelector('[data-panel-paint=rail]');
        rail.addEventListener('click', e => {
          const button = e.target.closest('button[data-shortcut]');
          if (button) railIntent({action:button.dataset.shortcut});
        });
        panel.append(rail);
      }
      if (!rail.contains(railHost)) return;
      if (railHost.dataset.avatarRail !== id || railHost.dataset.controlLogin !== (account() || '')) delete railHost.dataset.railIntent;
      railHost.dataset.avatarRail = id;
      railHost.dataset.controlLogin = account() || '';
      const lang = document.documentElement.lang || 'de';
      railState = {signedIn:member, visible:member, ready:true, previewOnly:!Number.isFinite(saved?.hearts),
        favoriteEnabled:true, favoriteStart:'#e91e63', favoriteEnd:'#8ab4f8', lang,
        rtl:panel.closest('[dir]')?.dir === 'rtl', ...saved,
        ...(selectedFavorite && typeof saved?.favoriteSelected !== 'boolean' && {favoriteSelected:true})};
      const value = () => {
        const queued = railHost.dataset.railIntent && JSON.parse(railHost.dataset.railIntent);
        return JSON.stringify(railState.privateVisitor && queued?.action === 'heart' && typeof queued.liked === 'boolean'
          ? {...railState,pendingHeart:queued.liked} : railState);
      };
      if (!railView) railView = window.hauauMountFeedRail(railHost,value(),action => {
        if (action === 'like') {
          const known = !railState.privateVisitor || railState.heartKnown;
          railIntent(railState.signedIn ? {action:'heart',row:'entry',...(known && {liked:!railState.liked})} :
            {action:'login',reason:'heart'});
          if (railState.privateVisitor && railView) railView.update(value());
        }
        else railIntent({action:action === 'comments' ? (railState.signedIn ? 'open' : 'login') : action});
      });
      else railView.update(value());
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
      window.hauauRenderAvatarToolbar(tools, row.id, !videoMode, !!canSwitchMedia, true, null, null, onTool);
    }
    return {drawCaption, drawRail, drawToolbar, whenReady:fn => fn()};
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
    } else if (Number.isFinite(live.swipeCounts?.hearts)) {
      value.hearts = live.swipeCounts.hearts;
      value.count = live.swipeCounts.comments;
    }
    if (live.heartConfirmed) value.liked = live.liked;
    if (!live.favoriteSaving && (live.favoriteConfirmed ?? live.railConfirmed) &&
        typeof live.favoriteSelected === 'boolean') value.favoriteSelected = live.favoriteSelected;
    return value;
  }
  window.hauauConfirmedFeedControls = confirmedControls;
  const visits = new Map();
  let readPublicFavoriteMarks;
  window.hauauBindPublicFavoriteMarks = read => {
    readPublicFavoriteMarks = read;
    return () => { if (readPublicFavoriteMarks === read) readPublicFavoriteMarks = null; };
  };
  const homePageReaders = new Map();
  window.hauauBindHomeReloadPage = (read, marks) => {
    homePageReaders.set(read, marks);
    return () => homePageReaders.delete(read);
  };
  window.hauauMarkVisibleHomePage = (sessionKey,publicId) => {
    const owner = memberLogin();
    if (owner && sessionKey === 'hauau.home.private.'+owner && visibleScope() === '/home') {
      visits.get('/home')?.MarkVisibleHomePage(owner,publicId);
    }
  };
  let loginFeed;
  // A SharedWorker can survive a reload and continue running the previous
  // protocol. Reuse it only if it understands the visible-page checkpoint.
  const homeWorkerProtocol = 'home-reload-v4';
  function workerUrl(scope) {
    const url = new URL('guest-discovery-worker.js', document.baseURI);
    url.searchParams.set('sdk', binding.sdk);
    url.searchParams.set('protocol', !scope ? 'guest-public-v3' : 'playback-v2');
    if (scope === '/home') url.searchParams.set('home', homeWorkerProtocol);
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
  function prepareFirstFrame(video, owns) {
    // Metadata alone need not decode pixels. Seek only the first frame and
    // only while this paused decoder is still the requested neighbor.
    const seek = () => {
      if (owns() && video.paused && video.currentTime === 0 && video.readyState < 2 && video.duration > 0) {
        video.currentTime = Math.min(0.001, video.duration / 2);
      }
    };
    if (video.readyState >= 1) seek();
    else video.addEventListener('loadedmetadata',seek,{once:true});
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
  function discardFeedUpcoming(visit, revision) {
    for (const [key,entry] of upcomingVideos) {
      if (entry.revision !== revision || entry.visit !== visit) continue;
      upcomingVideos.delete(key);
      if (!entry.video.isConnected) releasePreparedVideo(entry.video);
    }
  }
  window.hauauPrepareUpcomingVideo = (id, url) => {
    const feed = visits.get(!visibleScope() && !memberLogin() ? '' : '/home');
    const revision = feed?.NoteUpcomingClip(id,url);
    if (feed?.BufferedVideo(id, url)) return () => {};
    const key = upcomingKey(id, url);
    let entry = upcomingVideos.get(key);
    if (!entry) {
      // Preload the original and prime its first frame. Promote
      // this same paused element to the player when its card is selected.
      const video = feed?.TakePreparedVideo(id, url) || preloadVideo({id, feedVideoUrl:url});
      video.dataset.feedReload = 'true';
      entry = {video, refs:0};
      upcomingVideos.set(key, entry);
      prepareFirstFrame(video, () => upcomingVideos.get(key) === entry);
    }
    if (revision) {
      entry.revision = revision;
      entry.visit = feed;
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
  // Keep the list visible while the destination confirms the card and its
  // prepared player decodes a frame, preserving its playback position.
  window.hauauWaitForUpcomingVideo = async (id,url,scope) => {
    const viewer = memberLogin();
    const list = location.hash.split('?')[0];
    const fromList = viewer && (list === '#/avatar-list' || list === '#/favorites');
    // The Home tab commits its address while the Favorites list still owns the screen.
    const homeTab = scope === '/home' && viewer && ['', '#', '#/', '#/home'].includes(list);
    const detail = scope === id && list === '#/favorites' && warmFavorite === id;
    if ((scope === id && !detail) || (scope === '/home' && !homeTab && !fromList)) return null;
    const feed = detail ? visits.get(id) : fromList || homeTab ? visit('/home') : visits.get('/home');
    const directory = (fromList || homeTab) && feed?.WaitForListPage(viewer);
    if (detail) await directory;
    const video = detail ? feed?.FavoritePlayer(viewer,url) :
      feed?.BufferedVideo(id,url) || feed?.PreparedVideo(id,url) || upcomingVideos.get(upcomingKey(id,url))?.video;
    if (!video || video.error) return null;
    const decoded = () => video.readyState >= 2 && !video.seeking && video.videoWidth > 0;
    const frame = decoded() || new Promise(resolve => {
      const events = new AbortController();
      const done = () => { events.abort(); clearTimeout(timer); resolve(); };
      const ready = () => { if (decoded()) done(); };
      const timer = setTimeout(done,8000);
      for (const type of ['loadeddata','seeked','canplay']) video.addEventListener(type,ready,{signal:events.signal});
      for (const type of ['error','emptied']) video.addEventListener(type,done,{signal:events.signal});
      video.preload = 'auto';
      ready();
    });
    await Promise.all([frame,directory]);
    return decoded() && !video.error && feed?.AcceptListClip(viewer,id,url) ? video : null;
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
      return avatarPlayback.login(project);
    } catch (_) { return null; }
  }
  const foreground = () => scope === visibleScope();
  // The account's Home reader stays mounted behind both lists. A list can
  // use its confirmed media without claiming playback or changing selection.
  const preparingHome = () => memberHome && owner && owner === memberLogin() &&
    owner === account() && navigator.onLine && allowed() &&
    ['#/avatar-list','#/favorites'].includes(location.hash.split('?')[0]);
  api.PreparingHome = preparingHome;
  const avatarRoute = () => foreground() && (!!scope || location.hash.split('?')[0] === '#/explore');
  const events = scope ? new AbortController() : null;
  const listeners = new Map(), requests = new Map();
  let port, worker, successor, state, media, resume, failed = false, number = 0, poster, localPoster, startupTimer;
  const homePortraits = new Map();
  let earlyRailImage;
  let thumb, galleryThumb, earlyImage, reloadPlayer, mediaOwner, shareReturn, previousClip, favoriteCover, swipeSlot, swipePhoto;
  const gallery = new Map();
  const recentVideos = new Map();
  let guestPlayerRevision;
  const guestDirectory = () => !scope && !owner && !account() && !memberLogin() && avatarRoute();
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
  let visibleHomePage;
  function verifiedHomePage(id, active) {
    return id && [active,nextPage].find(entry =>
      entry?.page.items.some(row => row.id === id && row.isPublic === true));
  }
  api.MarkVisibleHomePage = (login,id) => {
    if (!memberHome || owner !== login || owner !== account() || !allowed()) return;
    visibleHomePage = {login,id};
    if (id && state?.revision && verifiedHomePage(id,state.active)) {
      // The next document may open before scroll-end or the final pagehide.
      // Keep the worker's current playback running until the swipe settles.
      remember(media || restoredMedia(state.active?.page.items.find(row => row.id === id)));
      for (const readMarks of [...homePageReaders.values()].reverse()) {
        if (api.CaptureHomeMarks(id,readMarks)) break;
      }
    }
  };
  function store(value) {
    try {
      if (value) {
        if (owner !== account()) return;
        const id = memberHome && foreground() && visibleHomePage?.login === owner && visibleHomePage.id;
        const active = id && value.revision === state?.revision && verifiedHomePage(id,value.active);
        if (active && (value.selected !== id || value.media?.id !== id)) {
          const row = active.page.items.find(item => item.id === id);
          const medium = value.media?.id === id ? value.media : {
            id, account:owner, revision:value.revision, photos:!resumeVideo(row),
            photo:row.imageUrls?.[0] || row.avatarImageUrl, video:row.feedVideoUrl,
          };
          value = {...value,selected:id,active,media:medium,
            thumb:value.thumb?.url === row.avatarImageUrl ? value.thumb : null,
            galleryThumb:value.galleryThumb?.id === id ? value.galleryThumb : null};
        }
        if (memberHome) {
          const row = value.active?.page.items.find(item => item.id === value.selected);
          const portrait = homePortrait(row);
          if (portrait) value = {...value,railPortrait:portrait};
        }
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
    const host = avatarRoute() && document.getElementById('home-start');
    if (!host || host.dataset.ownerAvatar !== undefined || host.dataset.privateHomeStart || host.dataset.galleryAvatar) return null;
    if (scope && !memberHome && host.dataset.publicAvatar && host.dataset.publicAvatar !== scope) return null;
    return host;
  }
  function restoredMedia(row) {
    return row && resume?.id === row.id && state?.active &&
      resume.revision === state.revision &&
      (state.revision || (resume.video && resume.video === row.feedVideoUrl)) ? resume : null;
  }
  let pendingHomeMedia;
  function matchesHomeMedia(intent, row) {
    return (memberHome || (scope && scope === row?.id)) && intent && row?.isPublic === true && row.feedVideoUrl && state?.revision &&
      (intent.action === 'photos' || intent.action === 'video') &&
      row.id === state.selected && intent.id === row.id && intent.source === row.feedVideoUrl &&
      intent.revision === state.revision && owner && intent.login === owner && owner === account() &&
      foreground() && allowed() && navigator.onLine;
  }
  // The viewer's mode belongs to the avatar. Only the media URLs, frames and
  // playback position depend on the directory revision.
  function scopedPhotoMode(row) {
    if (!scope || !row || owner !== account()) return;
    const choice = pendingHomeMedia || toolbarIntent || reloadIntent;
    if (matchesHomeMedia(choice, row)) return choice.action === 'photos';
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
  const coldGuest = !scope && navType === 'navigate' && avatarRoute() && !account();
  const movingReload = (!!scope && scope === initialScope && navType === 'reload') || guestReload;
  const guestLanding = () => !scope && !owner &&
    ['', '#', '#/', '#/home'].includes(location.hash.split('?')[0]) && !account() && !memberLogin();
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
  async function thumbnail(blob, maxEdge = 480) {
    const bitmap = await createImageBitmap(blob);
    try {
      const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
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
    delete video.dataset.homeLoginVideo;
    firstFramePlayer = null;
    reloadPlayer = null;
    video.onplaying = video.onloadeddata = video.onloadedmetadata = video.onseeked = video.onerror = null;
    video.pause();
    video.remove();
    const publicGuest = guestDirectory() && guestPlayerRevision && guestPlayerRevision === state?.revision;
    guestPlayerRevision = null;
    if (keep && (memberHome || publicGuest) && !video.error && owner === account() && state?.active) {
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
  const preparedNeighbors = new Map();
  function preparedFor(id, url) {
    const video = preparedVideo?.dataset.avatar === id && preparedVideo.dataset.source === url
      ? preparedVideo : preparedNeighbors.get(id);
    return video?.dataset.source === url && !video.error ? video : null;
  }
  function clearPreparedNeighbors() {
    for (const video of preparedNeighbors.values()) releasePreparedVideo(video);
    preparedNeighbors.clear();
  }
  function recentFor(id, url) {
    const video = recentVideos.get(id);
    return (memberHome || guestDirectory()) && owner === account() && video?.dataset.source === url && !video.error ? video : null;
  }
  api.BufferedVideo = (id, url) => owner === account() ? playerFor(id, url) || recentFor(id, url) : null;
  api.PreparedVideo = (id, url) => owner === account() ? preparedFor(id, url) : null;
  api.TakePreparedVideo = (id, url) => {
    const video = preparedFor(id, url);
    if (video === preparedVideo) preparedVideo = null;
    if (video === preparedNeighbors.get(id)) preparedNeighbors.delete(id);
    return video;
  };
  function homeRow(id) {
    return state?.active?.page.items.find(item => item.id === id) || nextPage?.page.items.find(item => item.id === id);
  }
  api.NoteUpcomingClip = (id,url) => {
    if (!state?.revision || !(foreground() || preparingHome()) || !(guestDirectory() || guestLanding() ||
        (memberHome && owner && owner === memberLogin()))) return;
    const row = homeRow(id);
    prepareHomePortrait(row);
    if (row?.isPublic !== true || !row.hasFeedVideo || ('feedVideoUrl' in row && row.feedVideoUrl !== url)) return;
    if (!('feedVideoUrl' in row)) {
      // Flutter already resolved this public row's clip for its swipe window.
      row.feedVideoUrl = url;
      if (memberHome) port?.postMessage({type:'prepareClip',id,url,version:state.version});
    }
    return state.revision;
  };
  api.ReloadPlayer = (id, url) => {
    if (owner !== account() || (!scope && !owner && memberLogin())) return null;
    const existing = playerFor(id, url) || preparedFor(id, url);
    const row = homeRow(id);
    if (existing) {
      if (guestDirectory()) {
        if (row?.isPublic === true && row.feedVideoUrl === url) {
          // The guest landing can have prepared this player before Explore opened.
          guestPlayerRevision = state.revision;
          existing.dataset.feedReload = 'true';
        } else if (row || !guestPlayerRevision || guestPlayerRevision !== state?.revision) return null;
      }
      return existing;
    }
    if (!state?.active) return null;
    const entry = upcomingVideos.get(upcomingKey(id,url));
    const recent = recentFor(id,url);
    if (!row && guestDirectory() && recent) return recent;
    const knownClip = (memberHome || guestDirectory()) && state.revision &&
      (recent || (entry?.visit === api && entry.revision === state.revision));
    if (row?.isPublic !== true || (row.feedVideoUrl !== url &&
        !(knownClip && row.hasFeedVideo && !('feedVideoUrl' in row)))) return null;
    const buffered = recent || entry?.video;
    return buffered && state.selected === id ? preparePlayer({...row,feedVideoUrl:url}) : buffered || null;
  };
  api.ReadyHomeClip = (id,epoch) => {
    if (!memberHome || !(foreground() || preparingHome()) || !state?.revision || !owner ||
        owner !== memberLogin() || owner !== account() || !allowed() || !navigator.onLine) return null;
    const row = homeRow(id);
    if (row?.isPublic !== true || (row.publicationEpoch ?? 0) !== epoch || !row.feedVideoUrl) return null;
    const url = row.feedVideoUrl;
    const video = playerFor(id,url) || recentFor(id,url) || preparedFor(id,url) ||
      upcomingVideos.get(upcomingKey(id,url))?.video;
    return video && !video.error && !video.seeking && video.videoWidth > 0 && video.readyState >= 2 ? url : null;
  };
  function neighborRows(id, active) {
    if (!active) return [];
    const {items, next} = active.page;
    const index = items.findIndex(row => row.id === id);
    if (index < 0) return [];
    const ahead = items.slice(index + 1).concat(next && nextPage?.cursor === next ? nextPage.page.items : []);
    return [...ahead, ...items.slice(0,index).reverse()].slice(0,4).filter(row => row?.isPublic === true);
  }
  function preloadNeighbors() {
    if (memberHome && state?.active && (foreground() || preparingHome())) {
      for (const row of neighborRows(state.selected,state.active)) prepareHomePortrait(row);
    }
    if (!state?.active || !(foreground() || preparingHome())) return;
    const landing = guestLanding();
    if (!landing && (!memberHome || !state.revision || !owner || owner !== account() || document.querySelector('flutter-view'))) return;
    // The landing and the swipe feed use the very same paused video elements.
    const neighbors = neighborRows(state.selected,state.active);
    const rows = neighbors.filter(row => row.feedVideoUrl && (!landing || resumeVideo(row)));
    for (const [id,video] of preparedNeighbors) {
      if (state.selected === id && homeRow(id)?.feedVideoUrl === video.dataset.source) continue;
      if (rows.some(row => row.id === id && row.feedVideoUrl === video.dataset.source)) continue;
      preparedNeighbors.delete(id);
      releasePreparedVideo(video);
    }
    for (const row of rows) {
      const url = row.feedVideoUrl;
      if (playerFor(row.id,url) || recentFor(row.id,url) || preparedFor(row.id,url) ||
          upcomingVideos.has(upcomingKey(row.id,url))) continue;
      const video = preloadVideo(row);
      preparedNeighbors.set(row.id,video);
      video.dataset.feedReload = 'true';
      prepareFirstFrame(video, () => preparedNeighbors.get(row.id) === video);
    }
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
      const prepared = recent || api.TakePreparedVideo(row.id, row.feedVideoUrl) || takeUpcomingVideo(row.id, row.feedVideoUrl);
      video = reloadPlayer = warm?.video || prepared || document.createElement('video');
      if (prepared) {
        if (video !== prepared) discardVideo(prepared);
      }
      video.dataset.avatar = row.id;
      video.dataset.source = row.feedVideoUrl;
      if (scope || navType === 'reload' || coldGuest) video.dataset.feedReload = 'true';
      video.defaultMuted = video.muted = true;
      video.loop = video.playsInline = true;
      video.preload = 'auto';
      // Keep using anonymous Storage requests for the public streaming source.
      if (!warm && !prepared && new URL(row.feedVideoUrl).hostname === 'firebasestorage.googleapis.com') {
        video.crossOrigin = 'anonymous';
      }
      if (!warm && !prepared && state.clipBytes) video.dataset.objectUrl = URL.createObjectURL(state.clipBytes);
      const source = new URL(warm?.objectUrl || video.dataset.objectUrl || row.feedVideoUrl);
      const saved = restoredMedia(row);
      let seconds = saved?.video === row.feedVideoUrl && Number.isFinite(saved.seconds) ? saved.seconds : 0;
      if (saved?.photos && saved.pausedClip?.url === row.feedVideoUrl) seconds = saved.pausedClip.seconds;
      if (warm) seconds = warm.seconds;
      else if (movingReload && saved?.video === row.feedVideoUrl && saved.playingAt) seconds = homePlaybackSeconds(saved);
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
          revealFeed(preview, video);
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
        } else {
          const host = shell();
          if (host?.dataset.coldGuestVideo === row.id) delete host.dataset.coldGuestVideo;
          if (foreground()) window.hauauHeroMedia?.reveal();
          return;
        }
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
    if (guestDirectory() && row.isPublic === true && row.feedVideoUrl === video.dataset.source) {
      guestPlayerRevision = state?.revision;
      video.dataset.feedReload = 'true';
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
  const railKey = 'hauau.avatar.rail.' + project + (scope && !memberHome ? '.detail' : '');
  let confirmedRail, viewerPort, unavailableRailLogin, favoriteRailReceipt, favoriteListMarks;
  if (memberHome) {
    // The incoming Flutter card can paint before the directory worker receives
    // its selection. Match its own public row, not the outgoing selection.
    const key = railKey + '.homeMarks';
    const limit = 32;
    const marks = new Map();
    let revision, handoff;
    try {
      const saved = navType === 'reload' && JSON.parse(sessionStorage.getItem(key));
      if (saved?.login === owner && saved.date <= Date.now() && saved.date > Date.now() - 5000 &&
          Array.isArray(saved.cards) && saved.cards.length <= limit) handoff = saved;
    } catch (_) {}
    api.HomeMarksViewer = () => handoff?.viewerWorker;
    api.watchDiscussion = (login, id, epoch, limit, emit) => {
      const row = homeRow(id);
      if (!foreground() || !allowed() || !navigator.onLine || login !== owner ||
          login !== window.hauauAvatarViewer?.() || row?.isPublic !== true ||
          (row.publicationEpoch ?? 0) !== epoch || typeof MessageChannel !== 'function') return null;
      watchRailViewer(login);
      const reader = viewerPort;
      if (!reader || reader.confirmed === false) return null;
      const {port1,port2} = new MessageChannel();
      const {uid,login:stamp} = JSON.parse(login);
      let stopped = false;
      const stop = (mode = 'stop') => {
        if (stopped) return;
        stopped = true;
        clearTimeout(deadline);
        window.removeEventListener('pagehide',detach);
        reader.worker.removeEventListener('error',fail);
        port1.postMessage(mode);
        port1.close();
      };
      const detach = event => {
        if (!event.persisted) stop(foreground() && selectedId() === id ? 'detach' : 'stop');
      };
      const fail = () => { if (!stopped) { stop(); emit('fallback'); } };
      const deadline = setTimeout(fail,2500);
      port1.onmessage = ({data}) => {
        if (stopped) return;
        if (login !== window.hauauAvatarViewer?.() || !allowed()) return fail();
        if (data !== 'pending') clearTimeout(deadline);
        emit(data);
      };
      port1.onmessageerror = fail;
      reader.worker.addEventListener('error',fail);
      window.addEventListener('pagehide',detach);
      try {
        reader.port.postMessage({homeComments:{project,uid,login:stamp,id,epoch,limit}},[port2]);
      } catch (_) {
        stop();
        return null;
      }
      return () => stop();
    };
    api.ClearHomeMarks = () => {
      marks.clear();
      handoff = null;
      try { sessionStorage.removeItem(key); } catch (_) {}
    };
    function homeCard(id) {
      if (!foreground() || !owner || owner !== account() || !state?.active || !state.revision ||
          !navigator.onLine || !allowed()) return null;
      if (revision !== state.revision) {
        marks.clear();
        revision = state.revision;
        if (handoff?.revision === revision && handoff.login === owner) {
          for (const card of handoff.cards) if (card && typeof card.id === 'string') marks.set(card.id,card);
        }
        handoff = null;
      }
      const row = homeRow(id);
      if (!row) return null;
      if (row.isPublic !== true) { marks.delete(id); return null; }
      const epoch = row.publicationEpoch ?? 0;
      const previous = marks.get(id);
      return previous?.epoch === epoch ? previous : {id,epoch};
    }
    api.StartHomeMarks = (id, viewer) => {
      const card = homeCard(id);
      if (!card) return null;
      const favorite = viewer === owner ? profileFavorite(id,viewer,null,card.favoriteSelected) : null;
      return {
        ...(Number.isFinite(card.hearts) && {hearts:card.hearts}),
        ...(Number.isFinite(card.comments) && {count:card.comments}),
        ...(viewer === owner && typeof card.liked === 'boolean' && {liked:card.liked}),
        ...(typeof favorite === 'boolean' && {favoriteSelected:favorite})
      };
    };
    api.PresentHomeMarks = (id, login, raw, presented) => {
      if (!login || login !== owner || login !== window.hauauAvatarViewer?.()) return presented;
      const live = JSON.parse(raw);
      if (live.panel || live.privateChat || live.privateVisitor || !live.signedIn) return presented;
      if (live.readError) {
        if (marks.delete(id)) api.HandoffHomeMarks();
        return presented;
      }
      const card = homeCard(id);
      if (!card) return presented;
      const priorHeart = card.liked, priorFavorite = card.favoriteSelected, priorCount = card.hearts, priorComments = card.comments;
      const hearts = live.swipeCounts?.hearts ?? (live.ready && !live.previewOnly ? live.hearts : null);
      const comments = live.swipeCounts?.comments ?? (live.ready && !live.previewOnly ? live.count : null);
      if (Number.isFinite(comments)) card.comments = comments;
      if (Number.isFinite(hearts)) card.hearts = hearts;
      if (live.heartConfirmed && typeof live.liked === 'boolean') card.liked = live.liked;
      card.favoriteSelected = profileFavorite(id,login,
        live.favoriteConfirmed && !live.favoriteSaving ? live.favoriteSelected : null,card.favoriteSelected);
      marks.delete(id);
      if (!Number.isFinite(card.hearts) && !Number.isFinite(card.comments) && typeof card.liked !== 'boolean' && typeof card.favoriteSelected !== 'boolean') return presented;
      marks.set(id,card);
      if (typeof card.liked === 'boolean' || typeof card.favoriteSelected === 'boolean') watchRailViewer(login);
      if (marks.size > limit) marks.delete(marks.keys().next().value);
      if (visibleHomePage?.id === id && (card.liked !== priorHeart || card.favoriteSelected !== priorFavorite ||
          card.hearts !== priorCount || card.comments !== priorComments)) api.HandoffHomeMarks();
      const restoreHeart = !live.heartConfirmed && typeof card.liked === 'boolean';
      const restoreFavorite = !live.favoriteConfirmed && !live.favoriteSaving && typeof card.favoriteSelected === 'boolean';
      const restoreCount = !Number.isFinite(hearts) && Number.isFinite(card.hearts);
      const restoreComments = !Number.isFinite(comments) && Number.isFinite(card.comments);
      if (!restoreHeart && !restoreFavorite && !restoreCount && !restoreComments) return presented;
      const value = JSON.parse(presented);
      if (restoreHeart) { value.liked = card.liked; value.heartKnown = true; }
      if (restoreCount || restoreComments) value.swipeCounts = {
        hearts:restoreCount ? card.hearts : (value.swipeCounts?.hearts ?? value.hearts),
        comments:restoreComments ? card.comments : (value.swipeCounts?.comments ?? value.count),
      };
      if (restoreFavorite) value.favoriteSelected = card.favoriteSelected;
      return JSON.stringify(value);
    };
    api.CaptureHomeMarks = (id,readMarks) => {
      const row = homeRow(id);
      if (!readMarks || row?.isPublic !== true) return false;
      const raw = readMarks(id,row.publicationEpoch ?? 0,owner);
      if (!raw) return false;
      const marks = JSON.parse(raw);
      const live = JSON.stringify({...marks,signedIn:true,ready:true,
        heartConfirmed:typeof marks.liked === 'boolean',favoriteConfirmed:typeof marks.favoriteSelected === 'boolean'});
      api.PresentHomeMarks(id,owner,live,live);
      return true;
    };
    api.HandoffHomeMarks = () => {
      try {
        if (marks.size && revision === state?.revision && owner && owner === window.hauauAvatarViewer?.() &&
            allowed() && navigator.onLine) {
          sessionStorage.setItem(key,JSON.stringify({login:owner,revision,date:Date.now(),cards:[...marks.values()],
            ...(viewerPort?.login === owner && viewerPort.confirmed !== false && {viewerWorker:viewerPort.name})}));
        } else sessionStorage.removeItem(key);
      } catch (_) {}
    };
  }
  // This port only confirms the viewer of a public card. No media, access
  // rights or writes are restored from the rail checkpoint.
  function closeRailViewer() {
    if (!viewerPort) return;
    clearTimeout(viewerPort.deadline);
    viewerPort.port.postMessage('stop');
    viewerPort.port.close();
    viewerPort = null;
  }
  function watchRailViewer(login, name) {
    if (!scope || !login || !binding.options.appId || typeof SharedWorker !== 'function') return;
    if (viewerPort?.login === login || (!name && unavailableRailLogin === login)) return;
    closeRailViewer();
    try {
      const url = new URL('owner-avatar-worker.js', document.baseURI);
      url.searchParams.set('sdk',binding.sdk);
      url.searchParams.set('rail',binding.ownerFeedWorker || binding.build);
      const workerName = name || crypto.randomUUID();
      const worker = new SharedWorker(url,{name:workerName,extendedLifetime:true});
      const {port} = worker;
      const entry = viewerPort = {login,name:workerName,worker,port,confirmed:null,resuming:!!name};
      if (entry.resuming) {
        entry.deadline = setTimeout(() => {
          if (viewerPort !== entry) return;
          entry.resuming = false;
          if (foreground()) redraw();
        }, 500);
      }
      const {uid,login:stamp} = JSON.parse(login);
      port.onmessage = ({data}) => {
        if (viewerPort !== entry) return;
        clearTimeout(entry.deadline);
        entry.resuming = false;
        if (data === 'fallback') {
          if (!name) unavailableRailLogin = login;
          closeRailViewer();
        }
        else entry.confirmed = data?.sameViewer === true;
        if (window.hauauAvatarViewer?.() === undefined && foreground()) redraw();
      };
      worker.onerror = port.onmessageerror = () => {
        if (viewerPort === entry) {
          if (!name) unavailableRailLogin = login;
          closeRailViewer();
          if (foreground()) redraw();
        }
      };
      port.postMessage({railViewer:name ? 'resume' : 'warm',options:binding.options,uid,login:stamp});
    } catch (_) {
      if (!name) unavailableRailLogin = login;
      closeRailViewer();
    }
  }
  function confirmedRailViewer() {
    const login = window.hauauAvatarViewer?.();
    if (login !== undefined) return login;
    if (viewerPort?.confirmed === false) return null;
    return memberLogin() || (viewerPort?.confirmed ? viewerPort.login : null);
  }
  function recentRail(login) {
    if (login === undefined || !state?.revision) return null;
    try {
      const saved = JSON.parse(sessionStorage.getItem(railKey));
      const row = scope && homeRow(selectedId());
      if (scope && (row?.isPublic !== true || (saved?.epoch ?? 0) !== (row.publicationEpoch ?? 0))) return null;
      if (saved?.login === login && saved.id === selectedId() && (saved.schema === 1 ||
          (saved.schema === undefined && saved.build === binding.build)) &&
          (saved.revision === state.revision || (saved.fromPublicRow === true && scope === row?.id)) &&
          saved.date <= Date.now() && (saved.date > Date.now() - 5000 ||
            (favoriteRailReceipt !== undefined && saved.date === favoriteRailReceipt))) return saved.value;
    } catch (_) {}
    return null;
  }
  function favoriteMarks(row,viewer) {
    if (!scope || memberHome || row?.id !== scope || row.isPublic !== true ||
        !viewer || viewer !== owner || viewer !== confirmedRailViewer() ||
        !state?.revision || !allowed() || !navigator.onLine) return;
    const epoch = row.publicationEpoch ?? 0;
    const prior = favoriteListMarks;
    if (prior && (prior.login !== viewer || prior.id !== row.id || prior.epoch !== epoch ||
        !Number.isSafeInteger(prior.at) || prior.at > Date.now() || Date.now() - prior.at >= 5000)) {
      favoriteListMarks = null;
    }
    const raw = readPublicFavoriteMarks?.(row.id,epoch,viewer);
    if (!raw && !favoriteListMarks) return;
    const marks = {...favoriteListMarks,...(raw && JSON.parse(raw))};
    const checked = {
      ...(Number.isFinite(marks.hearts) && {hearts:marks.hearts}),
      ...(typeof marks.liked === 'boolean' && {liked:marks.liked}),
      ...(typeof marks.favoriteSelected === 'boolean' && {favoriteSelected:marks.favoriteSelected})
    };
    if (Object.keys(checked).length) return checked;
  }
  function profileFavorite(id,viewer,current,previous) {
    if (typeof current === 'boolean') return current;
    if (!viewer || viewer !== owner || viewer !== confirmedRailViewer() || !allowed() || !navigator.onLine) return previous;
    return window.hauauLastFavoriteSelection?.(viewer,id) ?? previous;
  }
  function publicRailValues(row,viewer,session,current,warm) {
    const values = {...session,...warm,...current};
    if (row?.isPublic === true) {
      const favorite = profileFavorite(row.id,viewer,warm?.favoriteSelected,values.favoriteSelected);
      if (typeof favorite === 'boolean') values.favoriteSelected = favorite;
    }
    return values;
  }
  api.PresentRail = (login, raw, checkpointOnly = false) => {
    const live = JSON.parse(raw);
    if (live.panel || live.privateChat || live.privateVisitor) return raw;
    const row = homeRow(selectedId());
    // Flutter can paint a favorite's incoming controls before the gesture commits
    // its URL. Keep that confirmed public paint in this bounded preview only.
    if (!avatarRoute() && !(swipeSlot && row?.isPublic === true && live.signedIn &&
        login && login === owner && login === account() && allowed() && navigator.onLine &&
        live.publicationEpoch === (row.publicationEpoch ?? 0) &&
        /[?&]from=favorites(?:&|$)/.test(location.hash))) return raw;
    // A favorite can be on screen from Flutter's published list row before
    // the detail's own directory worker receives its first server response.
    const fromPublicRow = !state?.active && scope && !memberHome && live.signedIn &&
      Number.isSafeInteger(live.publicationEpoch) && live.publicationEpoch >= 0 &&
      login && login === owner && owner === account() && allowed() && navigator.onLine;
    if (!fromPublicRow && (!state?.active || (scope && row?.isPublic !== true))) return raw;
    const viewer = confirmedRailViewer();
    if (live.readError) {
      favoriteListMarks = null;
      confirmedRail = null;
      try {
        if (foreground() || JSON.parse(sessionStorage.getItem(railKey))?.id === scope) sessionStorage.removeItem(railKey);
      } catch (_) {}
      return raw;
    }
    // The original controls and their surrounding layout are public UI. Only
    // render viewer-specific values after auth agrees with Flutter.
    const pending = !live.ready ? {...live,ready:true,visible:live.signedIn,previewOnly:true} : live;
    if (!live.signedIn && !login && window.hauauAvatarViewer?.() === null) {
      if (Number.isFinite(live.hearts)) {
        confirmedRail = {login:null,id:selectedId(),epoch:scope ? homeRow(selectedId()).publicationEpoch ?? 0 : undefined,
          revision:state.revision,build:binding.build,
          value:{hearts:live.hearts}};
        return raw;
      }
      const saved = recentRail(null);
      return Number.isFinite(saved?.hearts) ? JSON.stringify({...pending,hearts:saved.hearts,previewOnly:false}) : raw;
    }
    if (!login || viewer !== login) return JSON.stringify(pending);
    if (live.signedIn) {
      watchRailViewer(login);
      const {signedIn,favoriteStart,favoriteEnd,lang,rtl} = live;
      const labels = Object.fromEntries(['likeListing','unlikeListing','commentsTitle','favorite','shareListing']
        .map(k => [k,live.labels?.[k] || '']));
      const epoch = fromPublicRow ? live.publicationEpoch : scope ? row.publicationEpoch ?? 0 : undefined;
      const same = confirmedRail?.login === login && confirmedRail.id === selectedId() &&
        (confirmedRail.fromPublicRow || confirmedRail.revision === state?.revision) && confirmedRail.epoch === epoch;
      const values = confirmedControls(publicRailValues(row,viewer,recentRail(login),
        same && confirmedRail.value,favoriteMarks(row,viewer)),live);
      confirmedRail = {login, id:selectedId(), epoch, revision:state?.revision, build:binding.build,
        ...(fromPublicRow && {fromPublicRow:true}),
        value:checkpointOnly ? {...(same && confirmedRail.value),...values} :
          {...values,signedIn,favoriteStart,favoriteEnd,lang,rtl,labels}};
      return JSON.stringify({...pending,...values,heartKnown:typeof values.liked === 'boolean',previewOnly:!Number.isFinite(values.hearts),
        ...(live.favoriteSaving && {favoriteSelected:live.favoriteSelected})});
    }
    return JSON.stringify(pending);
  };
  api.CommitFavoriteSwipe = (login,raw) => {
    if (!scope || memberHome || !foreground() || !/[?&]from=favorites(?:&|$)/.test(location.hash) ||
        !login || login !== owner || login !== account() || login !== confirmedRailViewer() ||
        !allowed() || !navigator.onLine) return;
    const marks = JSON.parse(raw), row = homeRow(scope);
    if (state?.active && (row?.isPublic !== true ||
        (marks.publicationEpoch != null && marks.publicationEpoch !== (row.publicationEpoch ?? 0)))) return;
    if (!state?.active && !(Number.isSafeInteger(marks.publicationEpoch) && marks.publicationEpoch >= 0)) return;
    api.PresentRail(login, JSON.stringify({...marks,signedIn:true}), true);
    handoffRail();
  };
  function handoffRail() {
    try {
      const row = homeRow(selectedId());
      const samePublicRow = confirmedRail?.fromPublicRow && scope === confirmedRail.id &&
        (!state?.active || (row?.isPublic === true && (row.publicationEpoch ?? 0) === confirmedRail.epoch));
      if (foreground() && confirmedRail && confirmedRail.id === selectedId() &&
          (samePublicRow || (!confirmedRail.fromPublicRow && confirmedRail.revision === state?.revision)) && allowed() && navigator.onLine &&
          confirmedRail.login === confirmedRailViewer() && confirmedRail.login === account()) {
        sessionStorage.setItem(railKey, JSON.stringify({...confirmedRail,schema:1,date:Date.now(),
          ...(viewerPort && viewerPort.confirmed !== false && viewerPort.login === confirmedRail.login && {viewerWorker:viewerPort.name})}));
      }
    } catch (_) {}
  }
  let guestPortrait;
  function publicPortraitUrl(row) {
    return row?.isPublic === true && (row.avatarImageUrl || row.imageUrls?.find(Boolean));
  }
  function homePortrait(row) {
    const url = publicPortraitUrl(row);
    const entry = url && homePortraits.get(row.id);
    return memberHome && owner && owner === account() && entry && entry.url === url &&
      entry.epoch === (row.publicationEpoch ?? 0) && entry.revision === state?.revision &&
      entry.login === owner && entry.frame ? entry : null;
  }
  // Flutter already warms the public neighbors. A compact copy follows only the
  // selected card across the document boundary; a full-size hero uses its own source.
  function prepareHomePortrait(row) {
    const url = publicPortraitUrl(row);
    if (!memberHome || !url || !state?.revision || !(foreground() || preparingHome()) || !owner ||
        owner !== account() || !allowed() || !navigator.onLine) return;
    const existing = homePortraits.get(row.id);
    const epoch = row.publicationEpoch ?? 0;
    if (existing?.login === owner && existing.epoch === epoch && existing.url === url &&
        existing.revision === state.revision) return;
    const entry = {id:row.id,url,epoch,revision:state.revision,login:owner};
    homePortraits.delete(row.id);
    homePortraits.set(row.id,entry);
    if (homePortraits.size > 6) homePortraits.delete(homePortraits.keys().next().value);
    const current = () => homePortraits.get(row.id) === entry && state?.revision === entry.revision &&
      owner === entry.login && owner === account() && homeRow(row.id)?.isPublic === true &&
      publicPortraitUrl(homeRow(row.id)) === url && (homeRow(row.id).publicationEpoch ?? 0) === epoch;
    (async () => {
      const known = window.hauauFavoritePortraitSource?.(owner,row.id,url) ||
        await window.hauauPrepareOwnerPortrait?.(JSON.parse(owner),row.id,url,current,true);
      if (!current()) return;
      if (known && /^data:image\/(?:webp|png|jpeg);base64,/.test(known)) entry.frame = known;
      else {
        const response = await fetch(url,{cache:'force-cache',signal:AbortSignal.timeout(6000)});
        if (!response.ok || /no-store/i.test(response.headers.get('cache-control') || '') || !current()) return;
        const frame = await thumbnail(await response.blob(),72);
        if (current()) entry.frame = frame;
      }
    })().catch(() => {});
  }
  function cachedPortrait(url) {
    return url && thumb?.url === url && thumb.revision === state?.revision && isFrame(thumb.frame)
      ? thumb.frame : null;
  }
  function favoritePortrait(url, fromPublicCard = false) {
    if (!url || !scope || memberHome || !owner || owner !== account() ||
        (!favoriteCover && !/[?&]from=favorites(?:&|$)/.test(location.hash))) return null;
    const page = state?.active?.page;
    if (page || !fromPublicCard) {
      const row = page?.items.find(item => item.id === scope && item.isPublic === true);
      if (!row || url !== (row.avatarImageUrl || row.imageUrls?.find(Boolean))) return null;
    }
    return window.hauauFavoritePortraitSource?.(owner, scope, url);
  }
  function updateGuestPortrait() {
    if (!guestPortrait || guestPortrait.dataset.avatarPortrait !== state?.selected) return;
    const url = guestPortrait.dataset.photoUrl;
    const source = cachedPortrait(url) || (url === poster && localPoster);
    if (source && guestPortrait.getAttribute('src') !== source) guestPortrait.src = source;
    if (!source) guestPortrait.removeAttribute('src');
  }
  if (!scope && !owner) window.addEventListener('hauau-avatar-viewer', () => {
    if (!memberLogin()) return;
    if (state?.revision) discardFeedUpcoming(api,state.revision);
    releasePlayer();
    clearRecentVideos();
    clearPreparedNeighbors();
  });
  if (scope) window.addEventListener('hauau-avatar-viewer', () => {
    const current = account();
    if (viewerPort && viewerPort.login !== current) closeRailViewer();
    if (owner !== current) {
      favoriteRailReceipt = favoriteListMarks = undefined;
      api.ClearHomeMarks?.();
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
        const held = memberHome && homePortrait(homeRow(image.dataset.avatarPortrait));
        const source = (held?.url === url && held?.frame) ||
          favoritePortrait(url) || cachedPortrait(url) || (url && url === poster && localPoster) || url;
        image.decoding = 'sync';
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
  let awaitingRailViewer = false;
  function drawRail(panel, row) {
    awaitingRailViewer = false;
    const login = scope ? window.hauauAvatarViewer?.() : null;
    const viewer = scope ? confirmedRailViewer() : null;
    const member = login === undefined ? !!viewer || returningAvatarMember() : !!login;
    let saved = recentRail(login);
    if (!saved && login === undefined && navType === 'reload') {
      const prior = recentRail(member ? account() : null);
      // The former document stays on screen during the warm worker handoff.
      // A slow or unavailable worker releases the media independently.
      const favoriteDetail = /[?&]from=favorites(?:&|$)/.test(location.hash);
      const home = memberHome && row.isPublic && api.StartHomeMarks(row.id,owner);
      if (scope && !viewer && viewerPort?.confirmed !== false &&
          (viewerPort?.resuming || favoriteDetail) && (!row.id ||
          typeof prior?.liked === 'boolean' || typeof prior?.favoriteSelected === 'boolean' ||
          typeof home?.liked === 'boolean' || typeof home?.favoriteSelected === 'boolean')) {
        awaitingRailViewer = !!viewerPort?.resuming;
        return;
      }
      if (prior && member && row.isPublic === true && viewer && viewer === account()) saved = prior;
      else if (prior) saved = member
        ? {hearts:prior.hearts,count:prior.count,visible:prior.visible,labels:prior.labels}
        : {hearts:prior.hearts};
    }
    const id = selectedId() || row.id;
    if (memberHome && row.isPublic === true) {
      saved = {...saved,...api.StartHomeMarks(id,viewer)};
    } else if (row.isPublic === true && viewer && viewer === owner) {
      const warm = favoriteMarks(row,viewer);
      const same = confirmedRail?.login === viewer && confirmedRail.id === id &&
        confirmedRail.epoch === (row.publicationEpoch ?? 0) &&
        (confirmedRail.fromPublicRow || confirmedRail.revision === state?.revision);
      saved = publicRailValues(row,viewer,saved,same && confirmedRail.value,warm);
      if (same) confirmedRail.value = saved;
      else if (warm) confirmedRail = {login:viewer,id,epoch:row.publicationEpoch ?? 0,
        revision:state.revision,build:binding.build,value:saved};
    }
    if (scope && row.isPublic === true && member) saved = {...saved,heartKnown:typeof saved?.liked === 'boolean'};
    controls.drawRail(panel, row, id, member, saved, favoriteCover?.contains(panel) && !!viewer && viewer === owner);
  }
  let firstFramePlayer, coldGuestPlayer;
  function waitForColdGuestFrame(host, player, id) {
    if (!coldGuest || coldGuestPlayer === player) return;
    coldGuestPlayer = player;
    host.dataset.coldGuestVideo = id;
    const presented = () => {
      if (coldGuestPlayer === player && host.dataset.coldGuestVideo === id) delete host.dataset.coldGuestVideo;
    };
    if (player.requestVideoFrameCallback) player.requestVideoFrameCallback(presented);
    else if (!player.paused && player.readyState >= 2) requestAnimationFrame(presented);
    else player.addEventListener('playing', () => requestAnimationFrame(presented), {once:true});
  }
  function revealFeed(panel, player) {
    if (awaitingRailViewer) return;
    // The directory has confirmed the public card. drawRail restores personal
    // marks separately when Firebase confirms the viewer.
    const verify = movingReload && !!player && typeof createImageBitmap === 'function';
    if (verify && firstFramePlayer === player) return;
    if (verify) firstFramePlayer = player;
    controls.whenReady(() => presentFeedCard(panel, player, verify, () => {
      if (verify && firstFramePlayer !== player) return false;
      if (!panel.isConnected || panel.hidden || (verify && (player !== reloadPlayer ||
          !player.isConnected || player.closest('[data-guest-preview]') !== panel ||
          player.paused || player.seeking || player.readyState < 2))) {
        if (verify) firstFramePlayer = null;
        return false;
      }
      return true;
    }));
  }
  api.TakeToolbarAction = (mediaReady,mediaOnly) => {
    if (!toolbarIntent && reloadIntent && scope) {
      const row = state?.active?.page.items.find(item => item.id === state.selected);
      if (matchesHomeMedia(reloadIntent, row) && restoredMedia(row)) {
        toolbarIntent = reloadIntent;
        reloadIntent = null;
      }
    }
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
    if (memberHome && movingReload && row && owner === account()) {
      try {
        const selected = sessionStorage.getItem('hauau.home.private.' + owner + '.public');
        if (selected && selected !== row.id) return;
      } catch (_) {}
    }
    const url = row?.avatarImageUrl || row?.imageUrls?.[0];
    const panel = host.querySelector('[data-guest-preview]');
    if (favoriteCover && host === favoriteCover && (!row?.isPublic || row.id !== scope)) {
      panel.hidden = true;
      return;
    }
    if (!row || !panel) {
      delete host.dataset.coldGuestVideo;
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
    drawFeedCard(host, panel, row, controls, videoMode, (scope || guestReload) && row.id === selectedId(), drawRail);
    if (videoMode) {
      // The loop can briefly seek while a portrait or the viewer state arrives.
      // Only a player already displayed in this public card can keep its frame.
      const visiblePlayer = memberHome && row.isPublic && !panel.hidden && img.hidden &&
        reloadPlayer && panel.contains(reloadPlayer) && !reloadPlayer.error &&
        owner === account() && allowed() && navigator.onLine ? reloadPlayer : null;
      delete img.dataset.heroPhoto;
      img.hidden = true;
      img.onload = null;
      if (!row.feedVideoUrl) { panel.hidden = true; return; }
      const player = preparePlayer(row, panel);
      delete player.dataset.awaitingPhoto;
      waitForColdGuestFrame(host,player,row.id);
      if (choice === 'video' && player.paused) player.play().catch(() => {});
      if (choice === 'video' && player.readyState < 2 && img.complete && img.naturalWidth) {
        img.dataset.videoFrame = '';
        img.hidden = panel.hidden = false;
        return;
      }
      const ready = player.readyState >= 2 && (!movingReload || (!player.seeking && !player.paused));
      panel.hidden = !ready && player !== visiblePlayer;
      if (ready) revealFeed(panel, player);
      return;
    }
    delete host.dataset.coldGuestVideo;
    takeHomeClip(null);
    let outgoingVideo;
    if (row.feedVideoUrl) {
      const prepared = preparePlayer(row);
      if (panel.contains(prepared)) {
        outgoingVideo = prepared;
        // Flutter may mount its video slot before its media-choice callback.
        // This decoded frame still belongs to the cover until the photo replaces it.
        prepared.dataset.awaitingPhoto = '';
      }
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
    const fullHero = (movingReload || memberHome) && avatarRoute() && row.isPublic && photo;
    const restoringPhoto = fullHero && reloadPhoto?.id === row.id &&
      reloadPhoto.revision === state.revision && reloadPhoto.url === photo;
    if (restoringPhoto && !reloadPhoto.source) {
      img.hidden = !!outgoingVideo;
      panel.hidden = !outgoingVideo;
      return;
    }
    const source = (samePhoto && img.getAttribute('src')) || (restoringPhoto && reloadPhoto.source) ||
      (fullHero && (gallery.get(photo)?.objectUrl || (photo === poster && localPoster) || photo)) ||
      galleryPreview(photo) ||
      (photo === url && preview) || (photo === poster && localPoster) ||
      ((scope || !owner || photo !== url) && photo);
    if (earlyImage && earlyImage.getAttribute('src') === source && earlyImage !== img) {
      img.replaceWith(earlyImage);
      img = earlyImage;
    }
    if (source && img.getAttribute('src') !== source) {
      img.decoding = 'sync';
      img.src = source;
    }
    if ((scope || guestReload) && source) {
      img.dataset.heroPhoto = photo;
      img.dataset.heroRevision = state.revision;
      img.dataset.heroAvatar = row.id;
    }
    const photoReady = source && img.complete && img.naturalWidth;
    function releaseOutgoing() {
      if (!outgoingVideo || !panel.contains(outgoingVideo)) return;
      delete outgoingVideo.dataset.awaitingPhoto;
      outgoingVideo.remove();
    }
    if (photoReady) releaseOutgoing();
    else if (outgoingVideo) img.hidden = true;
    panel.hidden = !photoReady && !outgoingVideo;
    if (!panel.hidden) revealFeed(panel);
    img.onload = () => {
      if (state?.active && img.getAttribute('src') === source &&
          (!(scope || guestReload) || (img.dataset.heroAvatar === row.id && img.dataset.heroPhoto === photo))) {
        releaseOutgoing();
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
    // A guest reloading in photo mode also needs a seekable video response.
    const resuming = (saved?.video === url && saved.seconds > 0) ||
      (guestReload && saved?.photos === true && saved.pausedClip?.url === url && saved.pausedClip.seconds > 0);
    window.hauauHeroMedia?.watch(mediaOwner, url, blob => {
      port?.postMessage({type:'clipBytes', version, id, url, blob});
      if (successor?.revision === state?.revision && successor.id === id) {
        successor.port.postMessage({type:'clipBytes',version:successor.version,id,url,blob});
      }
    }, !!(scope || backToFeed || guestReload) && resuming,
      !!scope && previousClip?.revision === state.revision && previousClip.url === url,
      movingReload && resuming);
  }
  function disconnect(returningFromShare = false) {
    if (state?.revision) discardFeedUpcoming(api,state.revision);
    swipeSlot?.replaceChildren();
    swipePhoto = null;
    favoriteCover?.remove();
    favoriteCover = null;
    toolbarIntent = pendingHomeMedia = null;
    takeHomeClip(null);
    if (mediaOwner) window.hauauHeroMedia?.watch(mediaOwner, null);
    mediaOwner = null;
    releasePlayer();
    clearRecentVideos();
    clearPreparedNeighbors();
    homePortraits.clear();
    earlyRailImage = null;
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
    if (foreground()) window.hauauHeroMedia?.reveal();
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
        const portrait = saved?.railPortrait;
        if (memberHome && portrait && previousRow?.id === portrait.id && portrait.login === owner &&
            portrait.revision === saved.revision && portrait.epoch === (previousRow.publicationEpoch ?? 0) &&
            portrait.url === publicPortraitUrl(previousRow) && /^data:image\/(?:webp|png|jpeg);base64,/.test(portrait.frame)) {
          homePortraits.set(previousRow.id,portrait);
          earlyRailImage = new Image();
          earlyRailImage.decoding = 'sync';
          earlyRailImage.src = portrait.frame;
          earlyRailImage.decode().catch(() => {});
        }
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
        } else if (!memberHome && avatarRoute() && isFrame(early)) {
          earlyImage = new Image();
          earlyImage.alt = '';
          earlyImage.decoding = 'sync';
          earlyImage.src = early;
          earlyImage.decode().catch(() => {});
        }
        const tabKey = key + '.tab' + (memberHome ? '.' + homeWorkerProtocol + '.' + owner : !scope ? '.public' : '');
        if (memberHome && loginFeed && !saved) {
          prepared = loginFeed;
          loginFeed = null;
          clearTimeout(prepared.timer);
        } else if (memberHome && loginFeed) discardLoginFeed();
        name = prepared?.name || sessionStorage.getItem(tabKey) || crypto.randomUUID();
        sessionStorage.setItem(tabKey, name);
        if (scope && !memberHome && restoring && !prepared) upgrade = JSON.parse(sessionStorage.getItem(key+'.upgradeWorker') || 'null');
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
        startupScript.searchParams.set('avatar',scope);
      }
      ({worker, port} = prepared || connectWorker(startupScript, upgrade?.worker || name || crypto.randomUUID()));
      preparedVideo = prepared?.video;
      let firstLoginVideo = !!prepared;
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
            if ((memberHome || guestDirectory()) && wait.cursor && wait.version === state?.version) {
              nextPage = {cursor:wait.cursor, page:data.page};
              preloadNeighbors();
            }
            wait.resolve(JSON.stringify(data.page));
          }
          return;
        }
        if (data.active) clearTimeout(startupTimer);
        const hadResult = !!state?.active;
        if (!hadResult && data.active && data.localCounts) {
          console.debug('Hauau Gast-Feed', JSON.stringify(data.localCounts));
        }
        const changed = state?.version !== data.version;
        if (state?.revision && state.revision !== data.revision) discardFeedUpcoming(api,state.revision);
        if (reloadPhoto && (!data.active || data.revision !== reloadPhoto.revision || data.selected !== reloadPhoto.id)) {
          clearReloadPhoto();
        }
        if (changed || state?.revision !== data.revision || (!memberHome && state?.selected !== data.selected)) {
          for (const url of gallery.keys()) dropPhoto(url);
        }
        if (changed) {
          releasePlayer();
          clearRecentVideos();
          if (state) {
            clearPreparedNeighbors();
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
        // Before Flutter mounts, start the same public cover requests it will
        // decode. The worker already fetches the selected card's portrait.
        if (selected && !hadResult && guestLanding() && !document.querySelector('flutter-view')) {
          for (const neighbor of neighborRows(selected.id, data.active)) {
            const url = publicPortraitUrl(neighbor);
            if (!url) continue;
            const image = new Image();
            image.crossOrigin = 'anonymous';
            image.src = url;
          }
        }
        if (pendingHomeMedia && !matchesHomeMedia(pendingHomeMedia, selected)) pendingHomeMedia = null;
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
        const guestCard = selected && guestDirectory() && !shell();
        const guestVideo = guestCard && selected.isPublic === true && selected.feedVideoUrl && resumeVideo(selected);
        if (guestCard && !guestVideo && reloadPlayer?.dataset.avatar !== selected.id) releasePlayer(true);
        if (selected?.feedVideoUrl && foreground() && (scope || guestLanding() || avatarRoute())) {
          watchClip(selected.id, selected.feedVideoUrl, data.version);
          if ((movingReload && resumeVideo(selected)) ||
              guestVideo ||
              (scope && selectedId() === selected.id && !shell()) || guestLanding()) {
            const player = preparePlayer(selected);
            if (firstLoginVideo && !shell()) {
              // This player has no visible startup cover. Flutter must attach
              // it to its laid-out Home slot before starting playback.
              player.dataset.homeLoginVideo = 'true';
              firstLoginVideo = false;
            }
          }
        } else if (mediaOwner) {
          window.hauauHeroMedia?.watch(mediaOwner, null);
          mediaOwner = null;
        }
        preloadNeighbors();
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
        homeReload:memberHome && movingReload,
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
      if (host.dataset.mediaChoice === 'photos' || player.dataset.awaitingPhoto !== undefined) {
        stop();
        return;
      }
      if (player.seeking || player.paused || player.readyState < 2) {
        if (player.requestVideoFrameCallback) frameId = player.requestVideoFrameCallback(presented);
        return;
      }
      stop();
      if (movingReload) window.hauauHeroMedia?.reveal();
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
    if (typeof photos !== 'boolean') return;
    if (pendingHomeMedia?.settled && pendingHomeMedia.id === id &&
        (pendingHomeMedia.action === 'photos') !== photos) pendingHomeMedia = null;
    media = {id, photo, video, photos};
  };
  api.PendingHomeMedia = (id, photos, settled = false) => {
    if (photos === null) {
      if (pendingHomeMedia?.id === id) pendingHomeMedia = null;
      return;
    }
    if (typeof photos !== 'boolean' || memberLogin() !== owner) return;
    const row = state?.active?.page.items.find(item => item.id === id);
    const intent = {id, login:owner, revision:state?.revision, source:row?.feedVideoUrl, settled,
      action:photos ? 'photos' : 'video'};
    if (!matchesHomeMedia(intent, row)) return;
    pendingHomeMedia = intent;
    const host = shell();
    if (host?.dataset.mediaAvatar === id) delete host.dataset.mediaChoice;
    saveVisibleMedia();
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
  api.FavoritePortrait = url => favoritePortrait(url, true);
  api.Poster = (url, portraitOnly) => ((movingReload || memberHome || (!scope && !owner)) && portraitOnly && (cachedPortrait(url) || galleryPreview(url))) ||
    (reloadPhoto && reloadPhoto.url === url && reloadPhoto.id === state?.selected &&
      reloadPhoto.revision === state?.revision && owner === account() && reloadPhoto.source) ||
    gallery.get(url)?.objectUrl || (url === poster && localPoster) || url;
  api.Select = id => {
    if ((!scope || memberHome) && resume && resume.id !== id) resume = null;
    if (state?.selected === id) return;
    const row = homeRow(id);
    if (!preparedVideo && owner === account() && row?.isPublic === true && row.feedVideoUrl) {
      const entry = upcomingVideos.get(upcomingKey(id,row.feedVideoUrl));
      if (entry?.visit === api && entry.revision === state.revision && entry.video.isConnected) {
        // Flutter selected this visible player. It must outlive the neighbor
        // lease even if the worker has not confirmed the new selection yet.
        preparedVideo = takeUpcomingVideo(id,row.feedVideoUrl);
      }
    }
    port?.postMessage({type:'select',id});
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
  api.AcceptListClip = (viewer,id,url) => {
    const row = homeRow(id);
    if ((!memberHome && scope !== id) || !viewer || viewer !== owner || viewer !== memberLogin() || !allowed() ||
        !navigator.onLine || !state?.revision || row?.isPublic !== true || !row.hasFeedVideo) return false;
    if (!memberHome || 'feedVideoUrl' in row) return row.feedVideoUrl === url;
    // Older directory responses confirm the clip but omit its public URL.
    row.feedVideoUrl = url;
    port?.postMessage({type:'prepareClip',id,url,version:state.version});
    return true;
  };
  api.WaitForListPage = viewer => {
    if ((!memberHome && scope !== warmFavorite) || !viewer || viewer !== owner || viewer !== memberLogin() || !open() || state?.active) return;
    return new Promise(resolve => {
      const done = () => {
        listeners.delete(done);
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done,8000);
      listeners.set(done,0);
    });
  };
  api.WarmFavorite = () => api.Watch(project, () => {
    const row = state?.active?.page.items.find(item => item.id === scope && item.isPublic);
    if (row && owner && memberLogin() === owner) watchRailViewer(owner);
    if (row?.feedVideoUrl && resumeVideo(row)) preparePlayer(row);
  });
  api.FavoritePlayer = (viewer,url) => {
    if (scope !== warmFavorite || !api.AcceptListClip(viewer,scope,url)) return null;
    const player = preparePlayer(homeRow(scope));
    prepareFirstFrame(player, () => player === reloadPlayer && viewer === memberLogin());
    return player;
  };
  api.ReadySwipePhoto = (login,url) => {
    const row = state?.active?.page.items.find(item => item.id === scope && item.isPublic === true);
    if (!row || !state.revision || !login || login !== owner || login !== account() || !allowed() || !navigator.onLine ||
        swipePhoto?.revision !== state.revision || swipePhoto?.url !== url ||
        !(row.imageUrls?.includes(url) || row.avatarImageUrl === url)) return null;
    const image = swipePhoto.element;
    return image.complete && image.naturalWidth > 0 ? image : null;
  };
  api.SwipePreview = (slot, login, photos, handoffPhoto) => {
    swipeSlot = slot;
    slot.style.cssText = 'height:100%;width:100%;pointer-events:none;overflow:hidden';
    // The active card paints its own photo shade after it takes this slot.
    slot.toggleAttribute('data-avatar-swipe-preview', !handoffPhoto);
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
        swipePhoto = null;
        slot.replaceChildren();
        return;
      }
      // The URL may already identify this card while Flutter is still
      // displaying its swipe slot. Only the slot's handoff ends its lease.
      if (swipeSlot !== slot) return;
      let element;
      if (handoffPhoto) {
        element = api.ReadySwipePhoto(login,handoffPhoto);
        if (!element) { slot.replaceChildren(); return; }
      } else if ((row.hasFeedVideo || row.feedVideoUrl) && (photos == null ? resumeVideo(row) : !photos)) {
        if (!row.feedVideoUrl) { slot.replaceChildren(); return; }
        element = preparePlayer(row);
        if (element.isConnected && element.parentElement !== slot) return;
        element.removeAttribute('poster');
      } else {
        const selected = restoredMedia(row)?.photo;
        const url = selected && row.imageUrls?.includes(selected) ? selected : row.imageUrls?.[0] || row.avatarImageUrl;
        if (!url) { swipePhoto = null; slot.replaceChildren(); return; }
        element = api.ReadySwipePhoto(login,url) || slot.querySelector('img') || new Image();
        if (element.getAttribute('src') !== url) element.src = url;
        swipePhoto = {element,url,revision:state.revision};
      }
      if (slot.firstElementChild !== element) slot.replaceChildren(element);
      element.style.width = element.style.height = '100%';
      element.style.objectFit = 'cover';
      syncPlayback();
    });
    return (keepSlot = false) => {
      visibility.disconnect();
      document.removeEventListener('visibilitychange', syncPlayback);
      slot.removeAttribute('data-avatar-swipe-preview');
      if (swipeSlot === slot) swipeSlot = null;
      if (!keepSlot) slot.replaceChildren();
      stop?.();
    };
  };
  api.OpenFavoriteCover = (section,marks) => {
    if (!port || !section?.isConnected || !owner || owner !== account() ||
        !allowed() || !navigator.onLine || location.hash.split('?')[0] !== '#/favorites') return;
    favoriteListMarks = marks?.login === owner && marks.id === scope ? marks : null;
    if (!favoriteCover?.isConnected) {
      favoriteCover = document.createElement('div');
      favoriteCover.id = 'home-start';
      favoriteCover.dataset.publicAvatar = scope;
      favoriteCover.dataset.favoriteCover = '';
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
  if (scope && movingReload && owner && foreground()) {
    try {
      const last = JSON.parse(sessionStorage.getItem(railKey) || 'null');
      // Judge the handoff when this document arrived. Publication and Firebase
      // Auth can take longer. Their checks still apply before any mark paints.
      if (!memberHome && /[?&]from=favorites(?:&|$)/.test(location.hash) &&
          last?.id === scope && last.login === owner && Number.isFinite(last.date) &&
          last.date <= Date.now() && last.date > (performance.timeOrigin ?? Date.now()) - 5000) {
        favoriteRailReceipt = last.date;
      }
      const name = api.HomeMarksViewer?.() || (last?.login === owner && (memberHome || last.id === scope) &&
        last.date <= Date.now() && (last.date > Date.now() - 5000 ||
          (favoriteRailReceipt !== undefined && favoriteRailReceipt === last.date)) && last.viewerWorker);
      if (typeof name === 'string' && /^[a-f0-9-]{36}$/.test(name)) watchRailViewer(owner,name);
    } catch (_) {}
  }
  try {
    if (!restoring && !scope) {
      store(null);
      sessionStorage.removeItem(key + '.tab.public');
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
    if (leavingDocument && memberHome && foreground() && state?.revision &&
        owner && owner === memberLogin() && owner === account() && allowed()) {
      for (const [read,readMarks] of [...homePageReaders].reverse()) {
        const id = read(owner);
        if (id == null) continue;
        visibleHomePage = {login:owner,id};
        if (id) {
          api.CaptureHomeMarks(id,readMarks);
          const active = verifiedHomePage(id,state.active);
          for (const neighbor of neighborRows(id,active)) api.CaptureHomeMarks(neighbor.id,readMarks);
        } else {
          // Private owner cards have no public directory position. Flutter's
          // bounded swipe window knows their actual neighbors and returns only
          // marks for the current login, public row and publication epoch.
          const seen = new Set();
          for (const page of [state.active?.page,nextPage?.page]) {
            for (const row of page?.items ?? []) {
              if (row.isPublic !== true || seen.has(row.id)) continue;
              seen.add(row.id);
              api.CaptureHomeMarks(row.id,readMarks);
            }
          }
        }
        break;
      }
      const id = visibleHomePage?.login === owner && visibleHomePage.id;
      const active = verifiedHomePage(id,state.active);
      if (active && (state.selected !== id || (media && media.id !== id))) {
        const row = active.page.items.find(row => row.id === id);
        // The layout is already on this page. Its worker acknowledgement may
        // still be queued when the browser discards the outgoing document.
        if (state.selected !== id) {
          state = {...state,selected:id,active,clipObjectUrl:null,clipBytes:null};
          if (thumb?.url !== row.avatarImageUrl) thumb = null;
        }
        if (media?.id !== id) {
          media = {id, photos:!resumeVideo(row), photo:row.imageUrls?.[0] || row.avatarImageUrl,
            video:row.feedVideoUrl};
        }
      }
    }
    const host = (scope || guestReload) && shell();
    const row = state?.active?.page.items.find(item => item.id === state.selected);
    const intent = pendingHomeMedia || toolbarIntent || reloadIntent;
    const choice = matchesHomeMedia(intent, row) ? intent.action :
      row?.isPublic && row.id === host?.dataset?.mediaAvatar && owner === account() &&
      String(state.revision) === host.dataset.mediaRevision && host.dataset.mediaChoice;
    const activeMedia = choice
      ? {id:row.id, photos:choice === 'photos', photo:host?.querySelector('[data-guest-preview] img')?.dataset.heroPhoto ||
        (media?.id === row.id && media.photo) || restoredMedia(row)?.photo || row.imageUrls?.[0] || row.avatarImageUrl}
      : media || (reloadPlayer?.isConnected ?
      {id:reloadPlayer.dataset.avatar, video:reloadPlayer.dataset.source} : null);
    if (state?.active && activeMedia && activeMedia.id === state.selected && avatarRoute()) {
      const row = state.active.page.items.find(item => item.id === activeMedia.id);
      if (row) {
        // Flutter may already own the paused decoder behind the photo. A
        // second reload before it reports its mode must keep the photo choice.
        if (!media && !choice && !resumeVideo(row)) return;
        const saved = {...activeMedia, revision:state.revision, account:owner, ...(scope && {memberNav:!!document.querySelector('.hauau-start-nav:not([hidden])')})};
        if (choice && leavingDocument) {
          try { sessionStorage.setItem(key+'.mediaClick',JSON.stringify({id:row.id,login:owner,
            action:choice,revision:state.revision,source:row.feedVideoUrl,at:Date.now()})); } catch (_) {}
        }
        if (saved.photos && row.feedVideoUrl) {
          const player = playerFor(row.id,row.feedVideoUrl) || [...document.querySelectorAll('video')].find(v =>
            (!v.dataset.avatar || v.dataset.avatar === row.id) &&
            (v.dataset.source === row.feedVideoUrl || v.currentSrc === row.feedVideoUrl));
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
    if (!event.persisted && foreground()) api.HandoffHomeMarks?.();
    if (scope || avatarRoute()) handoffRail();
    closeRailViewer();
    if ((scope || avatarRoute()) && !event.persisted) {
      events?.abort(); // visibilitychange can fire after pagehide.
      // The browser releases the outgoing document. Tearing down its visible
      // decoder here would blank the last frame before the new document paints.
      port?.postMessage({type:'close', returningFromShare:!!shareReturn});
      port?.close();
      releaseSuccessor();
    } else if (!(event.persisted && shareReturn)) disconnect(!!shareReturn);
  }, {capture:!scope, signal:events?.signal});
  if (scope) window.addEventListener('storage', event => {
    if (viewerPort && (!event.key || event.key === 'hauau.profile.login.' + project) &&
        avatarPlayback.login(project) !== viewerPort.login) {
      closeRailViewer();
      if (foreground()) redraw();
    }
  }, {signal:events.signal});
  if (scope) window.addEventListener('hashchange', () => {
    if (!foreground()) closeRailViewer();
  }, {signal:events.signal});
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
  function favoriteResume(id) {
    const owner = memberLogin();
    if (!owner || !navigator.onLine || !id || id.includes('/')) return '';
    try {
      const saved = avatarPlayback.read(binding,id,owner), media = saved?.media;
      const row = saved?.active?.page?.items?.find(item => item.id === id && item.isPublic === true);
      if (saved?.selected === id && media?.id === id && media.account === owner &&
          saved.revision && media.revision === saved.revision && row?.imageUrls?.includes(media.photo)) {
        return JSON.stringify({photo:media.photo});
      }
    } catch (_) {}
    return '';
  }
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
            const {id, publicationEpoch, firstName, firstNamePublic, nickname, nicknamePublic, lastName,
              lastNamePublic, avatarImageUrl, imageUrls, hasFeedVideo, shortBio} = row;
            rows.push({id, publicationEpoch, isPublic:true, firstName, firstNamePublic, nickname,
              nicknamePublic, lastName, lastNamePublic, avatarImageUrl, imageUrls, hasFeedVideo, shortBio});
          }
        }
      }
      take('/home');
      for (const id of missing) take(id);
      return JSON.stringify(rows);
    } catch (_) { return ''; }
  };
  window.hauauCommitPublicFavoriteSwipe = (id,login,marks) => {
    if (id && visibleScope() === id) visit(id).CommitFavoriteSwipe(login,marks);
  };
  window.hauauWarmFavorite = id => {
    if (id === warmFavorite && (!id || stopFavorite)) return;
    stopFavorite?.();
    stopFavorite = null;
    warmFavorite = id;
    if (id) stopFavorite = visit(id).WarmFavorite();
  };
  window.hauauWaitForFavoritePage = async id => {
    if (id === warmFavorite && location.hash.split('?')[0] === '#/favorites') {
      await visits.get(id)?.WaitForListPage(memberLogin());
    }
  };
  window.hauauOpenFavoriteCover = (id,section,marks) => {
    window.hauauWarmFavorite(id);
    if (stopFavorite) visits.get(id)?.OpenFavoriteCover(section,marks);
  };
  window.hauauAdoptFavoriteCover = id => visits.get(id)?.AdoptFavoriteCover();
  window.hauauPublicFavoritePortrait = (id,url) =>
    id === visibleScope() ? visit(id).FavoritePortrait(url) : null;
  window.hauauReadyFavoritePhoto = (id, login, url) =>
    visibleScope() === id && login === memberLogin() ? visits.get(id)?.ReadySwipePhoto(login,url) : null;
  window.hauauFavoriteSwipePreview = (id, slot, login, photos, handoffPhoto) =>
    login && login === memberLogin() ? visit(id).SwipePreview(slot, login, photos, handoffPhoto) : null;
  window.hauauWatchHomeComments = (...args) => visits.get('/home')?.watchDiscussion?.(...args) ?? null;
  window.hauauPresentAvatarRail = (id, login, value) => {
    const owned = window.hauauOwnerPhoto?.rail?.(id, login, value);
    if (owned) return owned;
    const presented = currentVisit(id)?.PresentRail(login, value) || value;
    return visits.get('/home')?.PresentHomeMarks(id,login,value,presented) || presented;
  };
  window.hauauTakeAvatarToolbarAction = (id, ready) => window.hauauOwnerPhoto?.takeMedia?.(id,ready) ||
    currentVisit(id)?.TakeToolbarAction(ready,!!document.querySelector('#home-start:not([data-owner-avatar])')) || '';
  window.hauauPendingHomeMedia = (id, photos, scope = '/home', settled = false) =>
    visits.get(scope)?.PendingHomeMedia(id, photos, settled);
  window.hauauReadyHomeClip = (id, epoch) => visits.get('/home')?.ReadyHomeClip(id,epoch) || null;
  window.hauauAcceptedOwnerListVideo = (viewer,id,url,scope,preparedScope) => {
    if (scope !== visibleScope() || (scope !== '/home' && scope !== id) || (preparedScope && preparedScope !== scope)) return false;
    return visits.get(preparedScope === id ? id : '/home')?.AcceptListClip(viewer,id,url) === true;
  };
  window.hauauGuestReloadPlayer = (id,url,scope) => {
    if (scope && scope !== visibleScope()) {
      const home = visits.get('/home');
      if (scope !== '/home' || !home?.PreparingHome()) return null;
      return home.BufferedVideo(id,url) || home.PreparedVideo(id,url);
    }
    const active = visits.get(scope || visibleScope())?.ReloadPlayer(id,url);
    if (active) return active;
    const publicPlayer = visits.get(id)?.ReloadPlayer(id,url);
    return publicPlayer?.isConnected ? publicPlayer : null;
  };
  window.hauauPrepareGuestPhoto = async (id,url) => {
    const home = visits.get('/home');
    await (home?.PreparingHome() ? home : visits.get(visibleScope()))?.PreparePhoto(id,url);
  };
  for (const method of ['ShellReady','WaitForVideo','OpenShare']) {
    window['hauauGuest' + method] = (...args) => visit(visibleScope())[method](...args);
  }
  for (const [method, count] of Object.entries({Media:4, Poster:2, Resume:1, Select:1, Clip:2})) {
    window['hauauGuest' + method] = (...args) => {
      const visible = visibleScope(), explicit = args[count];
      if (explicit && explicit !== visible) {
        if (explicit === '/home' && (method === 'Poster' || method === 'Resume')) {
          const home = visits.get(explicit);
          if (home?.PreparingHome()) return home[method](...args.slice(0,count));
        }
        if (method === 'Poster') return args[0];
        if (method === 'Resume') {
          return explicit === args[0] && location.hash.split('?')[0] === '#/favorites'
            ? favoriteResume(explicit) : '';
        }
        return;
      }
      if (method === 'Resume' && explicit && explicit === args[0] &&
          location.hash.split('?')[1]?.split('&').includes('from=favorites') &&
          !visits.get(explicit)?.Initial()) {
        return favoriteResume(explicit);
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
