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
  function decodedFrame(player, ready, failed = ready) {
    if (!player || typeof createImageBitmap !== 'function') { ready(); return; }
    // A render-blocked document cannot wait for a compositor callback.
    createImageBitmap(player,{resizeWidth:1,resizeHeight:1}).then(frame => {
      frame.close();
      ready();
    },failed);
  }
  function presentFeedCard(panel, player, verifyFrame, current, onReady, failed) {
    decodedFrame(verifyFrame ? player : null, () => {
      if (!current()) return;
      panel.hidden = false;
      onReady?.();
      window.hauauHeroMedia?.reveal(player);
    },failed);
  }
  window.hauauReloadCard = {draw:drawFeedCard, present:presentFeedCard, decodedFrame};
  const binding = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null');
  if (!binding) return;
  const project = binding.options.projectId;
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
      let width;
      layout = new ResizeObserver(entries => {
        if (!avatarPlayback.desktopSafari) return paintCaption(root,state);
        const [entry] = entries;
        const next = entry.contentRect.width;
        if (!next || next === width) return;
        width = next;
        requestAnimationFrame(() => {
          if (width === next && feedControlOwners.get(host) === control && host.isConnected)
            paintCaption(root,state);
        });
      });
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
  const feedHeroCardCount = 5; // Shared window size with feed_hero_lookahead.dart.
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
  const homeWorkerProtocol = avatarPlayback.desktopSafari ? 'home-safari-v15' :
    avatarPlayback.macChromium ? 'home-reload-v13' : 'home-reload-v10';
  const desktopBlinkReload = navigator.userAgentData?.mobile === false &&
    navigator.userAgentData.brands.some(item => item.brand === 'Google Chrome' || item.brand === 'Opera' ||
      (navigator.userAgentData.platform === 'macOS' && item.brand === 'Chromium')) &&
    typeof Request !== 'undefined' && 'isReloadNavigation' in Request.prototype;
  const prepareReload = desktopBlinkReload || avatarPlayback.desktopSafari;
  function workerUrl(scope) {
    const url = new URL('guest-discovery-worker.js', document.baseURI);
    url.searchParams.set('sdk', binding.sdk);
    url.searchParams.set('checkpointVersion', '1');
    url.searchParams.set('videoCache','2');
    const guestProtocol = desktopBlinkReload ? 'guest-public-v22' : avatarPlayback.guestProtocol;
    url.searchParams.set('protocol', !scope ? guestProtocol : 'playback-v18');
    if (scope === '/home') url.searchParams.set('home', homeWorkerProtocol);
    else if (scope) url.searchParams.set('avatar', scope);
    return url;
  }
  function sharedFeedWorker(url, name) {
    // A previous page can still hold the old script under the same tab name.
    const protocol = url.searchParams.get('protocol');
    return new SharedWorker(url, {name:protocol ? protocol + ':video2:' + name : name, extendedLifetime:true});
  }
  function connectWorker(url, name, dedicated = false) {
    if (!dedicated && typeof SharedWorker === 'function') {
      const worker = sharedFeedWorker(url, name);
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
    feed.port.postMessage({type:'close',abandon:true});
    feed.port.close();
    feed.resumeGuest?.();
    releaseLoginVideos(feed);
  }
  function releaseLoginVideos(feed) {
    if (!feed) return;
    for (const video of feed.videos.values()) releasePreparedVideo(video);
    feed.videos.clear();
    feed.photos?.clear();
  }
  const firstFrameSeeks = new WeakMap();
  function cancelFirstFrameSeek(video) {
    const seek = firstFrameSeeks.get(video);
    if (!seek) return;
    video.removeEventListener('loadedmetadata',seek);
    firstFrameSeeks.delete(video);
  }
  function releasePreparedVideo(video) {
    if (!video) return;
    cancelFirstFrameSeek(video);
    video.onloadedmetadata = null;
    if (!video.paused) video.pause();
    video.preload = 'none';
    video.removeAttribute('src');
    video.load();
    if (video.dataset.objectUrl) {
      URL.revokeObjectURL(video.dataset.objectUrl);
      delete video.dataset.objectUrl;
    }
  }
  function publicClip(row) {
    if (row?.isPublic !== true || !row.hasFeedVideo || typeof row.feedVideoUrl !== 'string') return false;
    try { return ['http:','https:'].includes(new URL(row.feedVideoUrl).protocol); }
    catch (_) { return false; }
  }
  function uploadPoster(row) {
    const poster = row?.feedVideoPoster;
    return publicClip(row) && poster?.source === row.feedVideoUrl && /^https?:\/\//.test(poster.url) ? poster.url : null;
  }
  function applyVideoPoster(video,row) {
    if (!publicClip(row) || video.dataset.avatar !== row.id || video.dataset.source !== row.feedVideoUrl) return;
    // On a direct Home reload the same playing element moves into Flutter.
    // A native upload poster would flash even without the separate image.
    const poster = video.dataset.directHomeReload ? null : uploadPoster(row);
    if (poster) {
      if (video.poster !== poster) video.poster = poster;
    } else if (video.poster && !video.poster.startsWith('data:')) {
      video.removeAttribute('poster');
    }
  }
  function preloadVideo(row, preload = 'auto', guestWheel = false, homeNeighbor = false) {
    const video = document.createElement('video');
    video.dataset.avatar = row.id;
    video.dataset.source = row.feedVideoUrl;
    video.muted = video.playsInline = true;
    // A metadata-only range can consume the start of the response before
    // the selected stream is registered. Keep the same element and let
    // the first real Mac wheel gesture start its single cacheable request.
    const preview = window.hauauHeroMedia?.preview?.(row.feedVideoUrl);
    // Flutter can prepare a later neighbor before the range window moves.
    // A Home tab can regain worker control after its players have mounted.
    // Even metadata preload can already fetch the whole MP4 in that gap.
    const deferred = avatarPlayback.desktopSafari && video.requestVideoFrameCallback &&
      video.cancelVideoFrameCallback && (homeNeighbor ||
        (preview && guestWheel && window.hauauHeroMedia?.localRanges?.()));
    video.preload = deferred ? 'none' : preview ? 'metadata' : preload;
    if (new URL(row.feedVideoUrl).hostname === 'firebasestorage.googleapis.com') video.crossOrigin = 'anonymous';
    applyVideoPoster(video,row);
    video.src = row.feedVideoUrl;
    return video;
  }
  function prepareFirstFrame(video, owns, localStart = false) {
    if (video.preload === 'metadata' && !localStart) return;
    cancelFirstFrameSeek(video);
    if (video.preload === 'none') return;
    // Metadata alone need not decode pixels. Seek only the first frame and
    // only while this paused decoder is still the requested neighbor.
    const seek = () => {
      firstFrameSeeks.delete(video);
      if (owns() && video.paused && video.currentTime === 0 && video.readyState < 2 && video.duration > 0) {
        video.currentTime = Math.min(0.001, video.duration / 2);
      }
    };
    if (video.readyState >= 1) seek();
    else {
      firstFrameSeeks.set(video,seek);
      video.addEventListener('loadedmetadata',seek,{once:true});
    }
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
    entry.cancelReturn?.();
    clearTimeout(entry.retire);
    upcomingVideos.delete(key);
    if (!entry.video.error) return entry.video;
    releasePreparedVideo(entry.video);
    return null;
  }
  function discardFeedUpcoming(visit, revision, releaseConnected) {
    for (const [key,entry] of upcomingVideos) {
      if (entry.revision !== revision || entry.visit !== visit) continue;
      entry.cancelReturn?.();
      clearTimeout(entry.retire);
      upcomingVideos.delete(key);
      // Adopted players leave upcomingVideos before the handoff. A stale
      // neighbor can still be in Flutter's slot when its visit ends.
      if (entry.video.isConnected && releaseConnected) releaseConnected(entry.video);
      else releasePreparedVideo(entry.video);
    }
  }
  window.hauauPrepareUpcomingVideo = (id, url, inFeed) => {
    const feed = visits.get(!visibleScope() && !memberLogin() ? '' : '/home');
    const revision = feed?.NoteUpcomingClip(id,url);
    // Without a matching feed revision ReloadPlayer cannot adopt this clip.
    if (inFeed && !revision) return null;
    if (feed?.BufferedVideo(id, url)) return () => {};
    const key = upcomingKey(id, url);
    let entry = upcomingVideos.get(key);
    if (!entry) {
      // Preload the original and prime its first frame. Promote
      // this same paused element to the player when its card is selected.
      const video = feed?.TakePreparedVideo(id, url) ||
        preloadVideo({id, feedVideoUrl:url},'auto',inFeed && !!revision && feed === visits.get(''),
          inFeed && !!revision && feed?.DeferHomeNeighbor?.(id));
      video.dataset.feedReload = 'true';
      entry = {video, refs:0};
      upcomingVideos.set(key, entry);
      prepareFirstFrame(video, () => upcomingVideos.get(key) === entry);
    }
    if (revision) {
      entry.revision = revision;
      entry.visit = feed;
      feed?.RestoreUpcomingClock(id,entry.video);
    }
    // A quick reversal can re-acquire and release the same neighbor twice.
    // Only the most recent release owns the grace period.
    clearTimeout(entry.retire);
    entry.retire = null;
    entry.refs++;
    if (inFeed && revision && entry.video.preload === 'none') feed.PrepareGuestReturn?.(id,url,entry);
    return () => {
      if (--entry.refs || upcomingVideos.get(key) !== entry) return;
      entry.cancelReturn?.();
      // The outgoing route can dispose just before the incoming visit adopts it.
      entry.retire = setTimeout(() => {
        if (entry.refs || upcomingVideos.get(key) !== entry) return;
        upcomingVideos.delete(key);
        // Select takes an adopted feed player out of this map synchronously.
        // List handoffs without a feed visit can own a connected player directly.
        if (entry.visit || !entry.video.isConnected) releasePreparedVideo(entry.video);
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
  // Keep the landing visit intact on cancel. Only its unused, matching public
  // decoders can change hands when the member session is actually established.
  function prepareLoginWindow(feed, data) {
    const previous = feed.state;
    const previousRows = feed.rows;
    feed.state = data;
    if (!data.active && !previous?.active && feed.guestRevision && data.revision === feed.guestRevision &&
        (!previous || previous.version === data.version)) return;
    const items = data.active?.page.items || [];
    const selected = items.find(row => row.id === data.selected);
    const rows = new Map(), photos = new Map();
    if (data.revision && selected) {
      for (const row of [selected,...items.filter(row => row !== selected)].slice(0,feedHeroCardCount)) {
        if (publicClip(row)) rows.set(row.id,row);
        else if (row.isPublic === true && !row.hasFeedVideo) {
          // Home uses the first gallery original. Its portrait may differ.
          const url = row.imageUrls?.[0] || row.avatarImageUrl;
          if (/^https?:\/\//i.test(url) && (row !== selected || url !== (row.avatarImageUrl || row.imageUrls?.[0]))) {
            photos.set(row.id,url);
          }
        }
      }
    }
    feed.rows = rows;
    for (const [id,video] of feed.videos) {
      const old = previousRows?.get(id);
      const row = rows.get(id);
      if (row && old && !video.error && (!previous || previous.version === data.version) &&
          (previous?.revision || feed.guestRevision) === data.revision &&
          old.publicationEpoch === row.publicationEpoch && video.dataset.source === row.feedVideoUrl) continue;
      feed.videos.delete(id);
      releasePreparedVideo(video);
    }
    const guest = visits.get('')?.LoginClips(feed,false);
    const available = feedHeroCardCount - (guest?.size || 0);
    for (const [id,row] of rows) {
      if (feed.videos.size >= available) break;
      if (guest?.has(id) || feed.videos.has(id)) continue;
      const video = preloadVideo(row, (window.hauauHeroMedia?.localRanges?.() || navigator.vendor === 'Apple Computer, Inc.') ? 'metadata' : 'auto');
      feed.videos.set(id,video);
      prepareFirstFrame(video, () => feed.videos.get(id) === video);
    }
    const remaining = available - feed.videos.size;
    const ready = new Map();
    for (const [id,url] of photos) {
      if (ready.size >= remaining) break;
      const image = feed.photos?.get(id);
      if (image?.src === url && previous?.revision === data.revision && previous.version === data.version) {
        ready.set(id,image);
      } else {
        const original = new Image();
        original.crossOrigin = 'anonymous';
        original.src = url;
        ready.set(id,original);
      }
    }
    feed.photos = ready;
  }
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
      const feed = loginFeed = {...connectWorker(workerUrl('/home'), name), name, videos:new Map()};
      visits.get('')?.LoginClips(feed,false);
      const fail = () => { if (loginFeed === feed) discardLoginFeed(); };
      feed.worker.onerror = feed.port.onmessageerror = fail;
      feed.port.onmessage = ({data}) => {
        if (loginFeed !== feed) return;
        if (data.type !== 'state') return fail();
        prepareLoginWindow(feed,data);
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
  const safariHome = memberHome && avatarPlayback.desktopSafari;
  // Keep the native video on Safari, including iPhone and iPad. Desktop
  // gesture, range and worker protocols stay specific to their platforms.
  const nativeSafari = avatarPlayback.desktopSafari ||
    (navigator.vendor === 'Apple Computer, Inc.' && /Mobile\//.test(navigator.userAgent) &&
      /Version\/.*Safari\//.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(navigator.userAgent));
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
  const events = new AbortController();
  const listeners = new Map(), requests = new Map();
  let port, worker, state, media, resume, failed = false, number = 0, poster, localPoster, startupTimer;
  const homePortraits = new Map();
  const homePhotos = new Map();
  let earlyRailImage;
  let thumb, galleryThumb, earlyImage, reloadPlayer, mediaOwner, shareReturn, previousClip, favoriteCover, swipeSlot, swipePhoto;
  const gallery = new Map();
  const recentVideos = new Map();
  // Keep the time of each played public clip without retaining extra media.
  const guestPositions = new Map();
  let guestPlayerRevision, connectionTimer;
  const guestDirectory = () => !scope && !owner && !account() && !memberLogin() && avatarRoute();
  const safariGuest = () => avatarPlayback.desktopSafari && guestDirectory();
  const activeSafariHome = () => safariHome && owner && owner === memberLogin() && owner === account() && foreground();
  if (safariHome) api.DeferHomeNeighbor = id => id !== state?.selected;
  // Engines without a reload flag on Request must identify the navigation
  // in the outgoing document. Never prepare on links, Back or a new tab.
  let reloadNavigation;
  if (!scope && avatarPlayback.desktopSafari) window.navigation?.addEventListener?.('navigate', event => {
    reloadNavigation = event.navigationType === 'reload' && !event.defaultPrevented && event.destination.url === location.href
      ? {signal:event.signal,started:performance.now()} : null;
  },{signal:events.signal});
  const prepareHome = memberHome && avatarPlayback.macChromium;
  let pendingHomeReload;
  function finishHomeReload(confirmed = false) {
    const pending = pendingHomeReload;
    pendingHomeReload = null;
    if (!pending) return;
    if (confirmed && pending.event.source === navigator.serviceWorker.controller &&
        pending.context === previewContext && pending.login === owner && pending.port === port &&
        pending.revision === state?.revision && pending.version === state?.version &&
        pending.id === state?.selected && pending.url === homeRow(pending.id)?.feedVideoUrl &&
        (!pending.player || pending.player === reloadPlayer)) {
      return prepareVisitReload(pending.event,false);
    }
    pending.event.ports[0].postMessage(null);
    pending.event.ports[0].close();
  }
  function prepareVisitReload(event, allowPending = true) {
    if (event.data?.type !== (prepareHome ? 'home-reload' : 'guest-reload') ||
        event.source !== navigator.serviceWorker.controller) return;
    const reply = event.ports[0];
    if (!reply) return;
    finishHomeReload();
    try {
      const navigation = reloadNavigation;
      reloadNavigation = null;
      const reloading = !event.data.requireReload || (navigation && !navigation.signal.aborted &&
        performance.now() - navigation.started < 1000);
      const row = prepareHome && homeRow(state?.selected);
      const photoOnly = row?.isPublic === true && !row.hasFeedVideo && !row.feedVideoUrl &&
        !!(row.avatarImageUrl || row.imageUrls?.[0]);
      const currentVisit = reloading && previewContext && (event.data.restore === true
        ? mediaOwner === 'guest/' + scope + '/' + state?.version + '/' + state?.selected
        : event.data.context === previewContext);
      const login = prepareHome && memberLogin();
      const eligible = prepareHome ? foreground() && owner && owner === account() &&
        !window.privateHomeAvatar?.() && (!visibleHomePage || visibleHomePage.id === row?.id) &&
        (photoOnly || (!media?.photos && publicClip(row))) : guestDirectory();
      if (currentVisit && (!avatarPlayback.desktopSafari || !media?.photos) && worker?.port === port && port &&
          eligible && allowed() && navigator.onLine && state?.revision &&
          (!selectedByFlutter || selectedByFlutter === state.selected) &&
          (photoOnly || (reloadPlayer?.isConnected && (prepareHome || !reloadPlayer.paused) && !reloadPlayer.error &&
          reloadPlayer.dataset.avatar === state.selected &&
          reloadPlayer.dataset.source === homeRow(state.selected)?.feedVideoUrl)) && !document.hidden) {
        if (prepareHome && owner !== login) {
          // A second reload can precede Firebase's viewer event. Keep just
          // this request inside the existing navigation check. Never issue
          // a ticket from a remembered login or transfer it to a new visit.
          if (allowPending && !login && window.hauauAvatarViewer?.() === undefined) {
            pendingHomeReload = {event,port,login:owner,context:previewContext,version:state.version,
              revision:state.revision,id:state.selected,url:row.feedVideoUrl,player:photoOnly ? null : reloadPlayer};
            reply.addEventListener?.('close', () => {
              if (pendingHomeReload?.event === event) pendingHomeReload = null;
            },{once:true});
            reply.start?.();
            return;
          }
        } else {
          const ticket = crypto.randomUUID();
          sessionStorage.setItem(key+'.reload',ticket);
          port.postMessage({type:'guestReload',ticket,version:state.version,id:state.selected,reply,
            ...(prepareHome && {account:owner,photoOnly})},[reply]);
          return;
        }
      }
    } catch (_) { /* The new page will perform the check itself. */ }
    reply.postMessage(null);
    reply.close();
  }
  if ((!scope && prepareReload) || prepareHome) navigator.serviceWorker?.addEventListener('message',prepareVisitReload,{signal:events.signal});
  // The full-size copy belongs to this visit, account and public edition.
  let reloadPhoto;
  function clearReloadPhoto() {
    avatarPlayback.discardPhoto(reloadPhoto);
    if (reloadPhoto) earlyImage = null;
    reloadPhoto = null;
  }
  let selectedByFlutter, nextPage, pendingLogin, guestWheel;
  // Canvas falls back to PNG when the browser has no WebP encoder.
  const isFrame = value => typeof value === 'string' && /^data:image\/(?:webp|png|jpeg);base64,/.test(value);
  const allowed = () => !['hauau.de', 'www.hauau.de'].includes(location.hostname) ||
    localStorage.getItem('flutter.web_password_verified') === 'true';
  let visibleHomePage;
  // The reader can receive a new edition while another route is in front.
  // On return Flutter may retain both its selection and its visible page.
  function restoreVisibleHomeWatch() {
    const id = visibleHomePage?.id;
    if (!prepareHome || !id || !foreground() || !navigator.onLine || !previewContext ||
        !owner || visibleHomePage.login !== owner || owner !== memberLogin() || owner !== account() ||
        !allowed() || window.privateHomeAvatar?.() || !state?.revision || id !== state.selected ||
        (selectedByFlutter && selectedByFlutter !== id) ||
        mediaOwner === 'guest/' + scope + '/' + state.version + '/' + id) return;
    const row = state.active?.page.items.find(item => item.id === id);
    if (publicClip(row) && !media?.photos && playerFor(id,row.feedVideoUrl)?.isConnected) {
      watchClip(id,row.feedVideoUrl,state.version);
    } else if (row?.isPublic === true && !row.hasFeedVideo && !row.feedVideoUrl &&
        (row.avatarImageUrl || row.imageUrls?.[0])) watchClip(id,null,state.version);
  }
  function verifiedHomePage(id, active) {
    return id && [active,nextPage].find(entry =>
      entry?.page.items.some(row => row.id === id && row.isPublic === true));
  }
  api.MarkVisibleHomePage = (login,id) => {
    if (!memberHome || owner !== login || owner !== account() || !allowed()) return;
    if (outgoing && outgoing.video.dataset.avatar !== id) dropOutgoing();
    // A private page does not select a public row. Returning to the same
    // public video skips Select in Flutter, so settle its preview here.
    const privateReturn = safariHome && id && visibleHomePage?.id === '' &&
        id === (selectedByFlutter ?? state?.selected) && wheelPreview?.video.dataset.avatar === id;
    visibleHomePage = {login,id};
    restoreVisibleHomeWatch();
    if (privateReturn) {
      const preview = finishWheelPreview(id);
      preview.privateReturn = true;
      commitWheelPreview(preview);
    }
    const active = id && state?.revision && verifiedHomePage(id,state.active);
    if (active) {
      // The next document may open before scroll-end or the final pagehide.
      // Keep the worker's current playback running until the swipe settles.
      const row = active.page.items.find(row => row.id === id);
      const previous = restoredMedia(row);
      // Flutter reports only the mode and URLs here. A second reload can
      // read this checkpoint before pagehide supplies a fresh timestamp.
      if (media?.id === id && media.video === row.feedVideoUrl) {
        const same = previous?.account === login && previous.video === media.video &&
          previous.photos === media.photos && (!media.photos || previous.photo === media.photo);
        const current = {...(same && previous),...media,account:login,revision:state.revision};
        const player = !media.photos && row.feedVideoUrl && playerFor(id,row.feedVideoUrl);
        if (player && !player.paused && !outgoing) retainOutgoing(player);
        if (player?.readyState >= 2 && !player.seeking && Number.isFinite(player.currentTime)) {
          if (current.frame && (safariHome ? !matchingFrame(row,current) :
              !Number.isFinite(current.frameSeconds ?? current.seconds) ||
              Math.abs((current.frameSeconds ?? current.seconds) - player.currentTime) > .035)) delete current.frame;
          current.seconds = player.currentTime;
          delete current.playingAt;
        }
        if (state.selected === id) resume = current;
        remember(current);
      } else remember(previous);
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
        try { avatarPlayback.write(project,scope,owner,value); }
        catch (error) {
          if (!value.media?.frame) throw error;
          value = {...value,media:{...value.media,frame:undefined}};
          avatarPlayback.write(project,scope,owner,value);
        }
        if (scope && !memberHome && value.active?.page?.items?.some(row => row.id === scope)) {
          // Legacy navigation reads the viewer and route. The sole copy of
          // the full thumbnail is already in this avatar's playback record.
          localStorage.setItem(lastAvatar, JSON.stringify({migrated:true,until:Date.now()+avatarPlayback.lifetime,
            media:{account:owner,memberNav:value.media?.memberNav === true}}));
        }
      }
      else if (!scope) avatarPlayback.removeLegacyGuest(project,owner);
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
    if (resume?.swipeEpoch !== undefined && !sameGuestClip(row,resume)) return null;
    return row && resume?.id === row.id && state?.active &&
      resume.revision === state.revision &&
      (state.revision || (resume.video && resume.video === row.feedVideoUrl)) ? resume : null;
  }
  // A release can change without changing the public video. Bind the picture
  // to the publication that supplied its pixels, including on an early reload.
  const frameIdentity = row => ({build:binding.build,frameVersion:1,frameEpoch:row.publicationEpoch ?? 0});
  // Only the current tab keeps one full-resolution video still. A legacy
  // checkpoint without a frame schema remains subject to its original bound.
  const frameLimit = saved => saved.frameVersion === 2 ? 1024 * 1024 :
    saved.frameVersion === 1 ? 1536 * 1024 : 96000;
  // Keep a single local still for this verified clip and poster version.
  const posterEdge = 1600;
  const posterIdentity = row => ({...frameIdentity(row),frameVersion:2,frameMediaVersion:row.mediaVersion,
    framePoster:uploadPoster(row)});
  function matchingFrame(row,saved,revision = state?.revision) {
    return memberHome && usesNativeResume() && publicClip(row) && revision &&
      saved?.id === row.id && saved.revision === revision &&
      saved.frameEpoch === (row.publicationEpoch ?? 0) &&
      (safariHome ? saved.frameVersion === 2 && !!row.mediaVersion && saved.frameMediaVersion === row.mediaVersion &&
          (saved.framePoster ?? null) === uploadPoster(row) && !window.privateHomeAvatar?.() :
        !nativeSafari && saved.frameVersion === 1 &&
          (saved.frameSeconds === undefined || Math.abs(saved.frameSeconds - saved.seconds) <= .035)) &&
      saved.account === owner && owner === account() &&
      saved.photos === false && saved.video === row.feedVideoUrl && isFrame(saved.frame) &&
      saved.frame.length <= frameLimit(saved) && allowed() && navigator.onLine;
  }
  // A suspended decoder may lose its surface before pagehide. A fallback
  // image is usable only at the playhead at which it was captured.
  const webKitFrame = () => (memberHome || !scope) &&
    (window.hauauHeroMedia?.localRanges?.() || navigator.vendor === 'Apple Computer, Inc.');
  const usesNativeResume = () => webKitFrame() ||
    (memberHome || !scope) && /Firefox\//.test(navigator.userAgent);
  const firefoxGuest = !scope && avatarPlayback.firefoxDesktop;
  const tracksGuestPage = firefoxGuest || (!scope && avatarPlayback.desktopSafari);
  let visibleGuest;
  if (tracksGuestPage) window.hauauMarkVisibleGuestPage = id => {
    // The card crosses the centre before Flutter commits the swipe. Record
    // only its identity. Do not select, download or play a neighbour here.
    visibleGuest = guestDirectory() && state?.revision && allowed() && navigator.onLine &&
      homeRow(id)?.isPublic === true ? id : null;
  };
  let pendingFrame, coldFrameId, guestSeekTarget, homeFrameRetry;
  function reachedGuestPosition(video, seconds = video.currentTime) {
    // A time-zero frame and a decoder clock at zero can agree before
    // metadata has applied the resume position. Check both against it.
    return video === reloadPlayer && Number.isFinite(seconds) &&
      (seconds + .15 >= guestSeekTarget || guestSeekTarget >= video.duration ||
        (video.loop && guestSeekTarget + .15 >= video.duration && seconds <= .15));
  }
  function cancelFrameCapture() {
    const request = pendingFrame;
    pendingFrame = null;
    if (request?.id != null) request.video.cancelVideoFrameCallback?.(request.id);
  }
  function captureFrame(row,video) {
    if (!memberHome || nativeSafari || !usesNativeResume() || !avatarRoute() || !state?.revision || state.selected !== row.id ||
        row.isPublic !== true || !row.feedVideoUrl || !video?.isConnected || video.readyState < 2 ||
        video.seeking || video.error || !video.videoWidth || !video.videoHeight ||
        owner !== account() || !allowed() || !navigator.onLine) return;
    try {
      const {videoWidth:width,videoHeight:height} = video;
      if (width * height > 3840 * 2160) return;
      const frame = scaledImage(video,width,height,Math.max(width,height),'image/jpeg',.96);
      if (frame.length <= frameLimit(frameIdentity(row)) && isFrame(frame)) return frame;
    } catch (_) { /* A non-CORS decoder can still save its playback position. */ }
  }
  function showGuestFrame(video) {
    if (!video.dataset.guestSeeking || video !== reloadPlayer || !video.isConnected ||
        owner !== account() || !allowed() || !navigator.onLine || video.error) return;
    delete video.dataset.guestSeeking;
    const panel = video.closest('[data-guest-preview]');
    if (panel && !panel.hidden) revealFeed(panel,video);
  }
  function rememberPlayingFrame(row,video,atHandoff = false) {
    // WebKit can strand a callback when the player moves to Flutter.
    // Its destination has just confirmed this exact frame.
    if (atHandoff && pendingFrame?.video === video) cancelFrameCapture();
    // Listen before play() can queue its first frame, even before metadata.
    if (!usesNativeResume() || (!video.dataset.guestSeeking && (video.paused || video.seeking || video.readyState < 2)) ||
        !video.isConnected || pendingFrame ||
        (matchingFrame(row,resume) && (!safariHome || resume.frameEdge === posterEdge)) ||
        (!memberHome && owner) ||
        (!atHandoff && (!memberHome || nativeSafari) && lastGuestTime.has(video) && !video.dataset.guestSeeking)) return;
    const revision = state?.revision;
    const request = pendingFrame = {video};
    const presented = (_,frameInfo) => {
      if (pendingFrame !== request) return;
      pendingFrame = null;
      if (video.dataset.guestSeeking) {
        if (video.seeking || video.readyState < 2 || video.paused || state?.revision !== revision ||
            state?.selected !== row.id || !resumeVideo(row) || video !== reloadPlayer) return;
        // A decoded frame at zero can still be queued when seeked fires.
        // Compare with the running media clock, including after a loop.
        if (!reachedGuestPosition(video) || !reachedGuestPosition(video,frameInfo?.mediaTime) ||
            (Number.isFinite(frameInfo?.mediaTime) && Math.abs(frameInfo.mediaTime - video.currentTime) > .15)) {
          rememberPlayingFrame(row,video);
          return;
        }
        showGuestFrame(video);
      }
      if (state?.revision !== revision || video.paused || !resumeVideo(row) ||
          playerFor(row.id,row.feedVideoUrl) !== video || selectedByFlutter && selectedByFlutter !== row.id) return;
      if (!memberHome || nativeSafari) {
        if (!avatarRoute() || !revision || state?.selected !== row.id || !publicClip(row) ||
            video.seeking || !video.isConnected || video.readyState < 2 || video.error ||
            owner !== account() || !allowed() || !navigator.onLine || !Number.isFinite(video.currentTime)) return;
        lastGuestTime.set(video,video.currentTime);
        resume = {id:row.id,video:row.feedVideoUrl,photos:false,seconds:video.currentTime,account:owner,revision};
        // A 720px portrait still is only ~405px wide. Keep one card-sized
        // frame for the next reload, never upscale the original video.
        if (safariHome && row.mediaVersion && !window.privateHomeAvatar?.() &&
            video.videoWidth && video.videoHeight && homeFrameReady(video,{},true)) {
          try {
            const frame = scaledImage(video,video.videoWidth,video.videoHeight,posterEdge,'image/jpeg',.92);
            if (isFrame(frame) && frame.length <= frameLimit(posterIdentity(row))) {
              Object.assign(resume,posterIdentity(row),{frame,frameEdge:posterEdge});
              // Only the next document needs this still. Changing the poster
              // here also changes the live Safari player during a swipe.
              // Flutter moves this very element out of the cover. Keep
              // its validated picture in the old slot until the handoff.
              const panel = video.closest('[data-guest-preview]');
              const image = panel?.querySelector('img');
              if (movingReload && image && !panel.hidden && panel.closest('#home-start') === shell() &&
                  matchingFrame(row,resume)) showReloadFrame(panel,image,row,resume,frame);
            }
          } catch (_) { /* Playback and the saved clock remain independent of JPEG encoding. */ }
        }
        remember(resume);
        return;
      }
      const frame = captureFrame(row,video);
      if (!frame) return;
      // Commit while the decoder is live. A subsequent pagehide can still
      // refine the timestamp or replace this image with the final frame.
      resume = {frame,frameSeconds:video.currentTime,id:row.id,video:row.feedVideoUrl,photos:false,seconds:video.currentTime,
        account:owner,revision,...frameIdentity(row)};
      remember(resume);
    };
    if (!atHandoff && video.requestVideoFrameCallback) request.id = video.requestVideoFrameCallback(presented);
    else presented();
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
  const reloadEntry = (!!scope && scope === initialScope && navType === 'reload') || guestReload;
  const directHomeReload = memberHome && reloadEntry && navigator.vendor !== 'Apple Computer, Inc.';
  const macHomeReload = prepareHome && directHomeReload;
  const homeNavigation = memberHome && navType === 'navigate' &&
    (safariHome || (typeof publicHomePreview !== 'undefined' && !!owner && publicHomePreview === owner));
  let movingReload = reloadEntry;
  // Share only a transient public poster. Each recipient must independently
  // verify publication and the media version before the image can be drawn.
  let posterChannel;
  if (safariHome && typeof BroadcastChannel === 'function') {
    try {
      posterChannel = new BroadcastChannel('hauau.home.poster.' + project);
      events.signal.addEventListener('abort', () => posterChannel.close(), {once:true});
      posterChannel.onmessage = ({data}) => {
        if (!owner || owner !== account() || !allowed() || !navigator.onLine ||
            !resume || resume.account !== owner || data?.account !== owner ||
            data.id !== resume.id || data.revision !== resume.revision ||
            data.video !== resume.video || resume.photos !== false || window.privateHomeAvatar?.()) return;
        const row = homeRow(data.id);
        if (data.request) {
          if (state?.selected === data.id && matchingFrame(row,resume)) {
            posterChannel.postMessage({...data,request:false,...posterIdentity(row),frame:resume.frame,frameEdge:resume.frameEdge});
          }
          return;
        }
        if (!homeNavigation || !foreground() || resume.frame || !isFrame(data.frame) ||
            data.frame.length > frameLimit(data) || data.frameVersion !== 2) return;
        const candidate = {...resume,frame:data.frame,frameVersion:2,frameEpoch:data.frameEpoch,
          frameMediaVersion:data.frameMediaVersion,framePoster:data.framePoster,frameEdge:data.frameEdge};
        if (row && !matchingFrame(row,candidate)) return;
        resume = candidate;
        if (row && state?.selected === data.id && (!reloadPlayer || reloadPlayer.dataset.homeDecoding)) redraw();
      };
    } catch (_) { /* A tab may still use the local video without a peer. */ }
  }
  const guestLanding = () => !scope && !owner &&
    ['', '#', '#/', '#/home'].includes(location.hash.split('?')[0]) && !account() && !memberLogin();
  const backToFeed = navType === 'back_forward' && location.hash.split('?')[0] === '#/explore';
  const restoring = navType === 'reload' || backToFeed;
  let interruptedGuestStart = false;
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
  function remember(savedMedia,leavingDocument = false) {
    if (!state?.active) return store(null);
    const url = savedMedia?.photos && savedMedia.photo;
    const preview = url && galleryPreview(url);
    // Keep only small, already decoded portraits for the current swipe window.
    // No original, additional read or persistent storage on exit.
    const neighbors = leavingDocument && memberHome && webKitFrame() && allowed() && navigator.onLine
      ? neighborRows(state.selected,state.active).map(homePortrait).filter(smallPortrait) : [];
    // Carry only times for clips already identified by this tab's page.
    const guestClocks = guestDirectory() && guestPositions.size ? state.active.page.items.flatMap(row => {
      const clock = guestPositions.get(row.id);
      return row.id !== state.selected && clock && sameGuestClip(row,clock)
        ? [{id:row.id,seconds:clock.seconds}] : [];
    }) : [];
    store({revision:state.revision, pivot:state.pivot, selected:state.selected,
      ...(guestClocks.length && {guestClocks}), ...(memberHome && {account:account()}),
      active:state.active, thumb, media:savedMedia,
      ...(neighbors.length && {neighborPortraits:{build:binding.build,items:neighbors}}),
      ...(preview && {galleryThumb:{id:state.selected,url,revision:state.revision,frame:preview}})});
  }
  function scaledImage(source, width, height, maxEdge, type, quality = .8) {
    const scale = Math.min(1, maxEdge / Math.max(width,height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    try {
      canvas.getContext('2d').drawImage(source,0,0,canvas.width,canvas.height);
      return canvas.toDataURL(type,quality);
    } finally { canvas.width = canvas.height = 0; }
  }
  async function thumbnail(blob, maxEdge = 480) {
    const bitmap = await createImageBitmap(blob);
    try {
      return scaledImage(bitmap,bitmap.width,bitmap.height,maxEdge,'image/webp');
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
    const photo = homeOriginal(url);
    if (photo?.id === id) return photo.ready;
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
    if (row && warm.video.src && warm.login === account() && warm.id === row.id && warm.url === row.feedVideoUrl && !warm.video.error &&
        warm.revision === state.revision && warm.objectUrl === state.clipObjectUrl) return warm;
    warm.finish?.();
    warm.video.pause();
    warm.video.removeAttribute('src');
    warm.video.load();
    return null;
  }
  function discardVideo(video) {
    video.remove();
    releasePreparedVideo(video);
  }
  function clearRecentVideos() {
    guestPositions.clear();
    for (const video of recentVideos.values()) discardVideo(video);
    recentVideos.clear();
  }
  function detachPlayer() {
    cancelFrameCapture();
    if (homeFrameRetry !== undefined) clearTimeout(homeFrameRetry);
    homeFrameRetry = undefined;
    const video = reloadPlayer;
    if (video === coldGuestPlayer) cancelColdFrame();
    firstFramePlayer = null;
    reloadPlayer = null;
    guestSeekTarget = undefined;
    delete video.dataset.guestSeeking;
    video.ontimeupdate = null;
    delete video.dataset.homeDecoding;
    video.onplaying = video.onloadeddata = video.onloadedmetadata = video.onseeked = video.onerror = null;
    return video;
  }
  function releasePlayer(keep = false) {
    dropOutgoing();
    if (!reloadPlayer) return;
    if (pendingPlayer?.expected === reloadPlayer) pendingPlayer.stop();
    const video = detachPlayer();
    delete video.dataset.homeLoginVideo;
    video.pause();
    const publicGuest = guestDirectory() && guestPlayerRevision && guestPlayerRevision === state?.revision;
    guestPlayerRevision = null;
    if (keep && (memberHome || publicGuest) && !video.error && owner === account() && state?.active) {
      // Flutter can retain the previous card and reuse its slot before the
      // worker confirms a reverse swipe. Detach only our own startup panel.
      if (video.closest('[data-guest-preview]')) video.remove();
      if (window.hauauHeroMedia?.localRanges?.() && !(publicGuest && video.currentTime > .01)) {
        video.preload = 'metadata';
      }
      recentVideos.set(video.dataset.avatar, video);
      // Keep Flutter's leased cards reusable until its window moves.
      if (recentVideos.size > feedHeroCardCount) {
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
  function adoptLoginVideos(feed, data) {
    // Version is a counter local to one worker. Across two workers only
    // the directory revision, row epoch, ID and complete source identify the clip.
    const revision = feed.state ? feed.state.revision : feed.guestRevision;
    if (revision && revision === data.revision &&
        (!memberHome || ((!feed.state || feed.state.version === data.version) && owner && owner === memberLogin())) &&
        owner === account() && allowed() && navigator.onLine) {
      for (const row of data.active?.page.items || []) {
        const video = feed.videos.get(row.id);
        if (!video || video.error || !publicClip(row) || video.dataset.source !== row.feedVideoUrl ||
            feed.rows.get(row.id)?.publicationEpoch !== row.publicationEpoch) continue;
        feed.videos.delete(row.id);
        video.dataset.feedReload = 'true';
        preparedNeighbors.set(row.id,video);
        prepareFirstFrame(video, () => preparedNeighbors.get(row.id) === video);
      }
    }
    releaseLoginVideos(feed);
  }
  if (!scope && !owner) api.LoginClips = (feed, transfer) => {
    if (!state?.active || !state.revision || !allowed() || !navigator.onLine) return;
    const videos = new Map(preparedNeighbors);
    if (reloadPlayer) videos.set(reloadPlayer.dataset.avatar,reloadPlayer);
    // The form can outlive Explore's outgoing Flutter leases. Keep the
    // detached decoders in the same guest visit until sign-in or return.
    for (const [key,entry] of upcomingVideos) {
      if (entry.visit !== api || entry.revision !== state.revision) continue;
      const video = entry.video, id = video.dataset.avatar;
      const row = homeRow(id);
      if (videos.has(id) || video.error || !publicClip(row) || video.dataset.source !== row.feedVideoUrl) continue;
      videos.set(id,video);
      if (video.isConnected || video.parentNode || !video.paused) continue;
      clearTimeout(entry.retire);
      upcomingVideos.delete(key);
      preparedNeighbors.set(id,video);
      prepareFirstFrame(video, () => preparedNeighbors.get(id) === video);
    }
    if (!transfer || !feed || !memberLogin() || (feed.state && state.revision !== feed.state.revision)) return videos;
    // Login may finish before the first Home page. Retain only candidates,
    // never expose a guest page or its selection as a member response.
    if (!feed.state?.active) {
      feed.guestRevision = state.revision;
      feed.rows = new Map(state.active.page.items.filter(publicClip).map(row => [row.id,row]));
    }
    for (const [id,video] of videos) {
      if (feed.videos.size >= feedHeroCardCount) break;
      const row = homeRow(id), target = feed.rows.get(id);
      if (!target || !publicClip(row) || video.error || video.isConnected || video.parentNode ||
          !video.paused || video.currentTime > 0.001 || video.dataset.objectUrl || feed.videos.has(id) ||
          row.publicationEpoch !== target.publicationEpoch || row.feedVideoUrl !== target.feedVideoUrl ||
          video.dataset.source !== target.feedVideoUrl) continue;
      if (video === reloadPlayer) {
        detachPlayer();
        guestPlayerRevision = null;
      } else preparedNeighbors.delete(id);
      feed.videos.set(id,video);
    }
    return videos;
  };
  function preparedFor(id, url) {
    const video = preparedNeighbors.get(id);
    return video && video.dataset.source === url && !video.error ? video : null;
  }
  function clearPreparedNeighbors() {
    for (const video of preparedNeighbors.values()) discardVideo(video);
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
    if (video) preparedNeighbors.delete(id);
    return video;
  };
  function homeRow(id) {
    return state?.active?.page.items.find(item => item.id === id) || nextPage?.page.items.find(item => item.id === id);
  }
  function sameGuestClip(row,saved) {
    return (guestDirectory() || activeSafariHome()) && saved.account === owner &&
      publicClip(row) && allowed() && navigator.onLine && saved.swipeVersion === row.mediaVersion &&
      saved.id === row.id && saved.video === row.feedVideoUrl && saved.revision === state?.revision &&
      saved.swipeEpoch === (row.publicationEpoch ?? 0);
  }
  const keepSwipeTime = () => usesNativeResume() || (desktopBlinkReload && guestDirectory());
  function guestPosition(id, leaving, expected) {
    if (!keepSwipeTime() || !(guestDirectory() || activeSafariHome()) || !state?.revision ||
        !allowed() || !navigator.onLine) return;
    const row = homeRow(id);
    const saved = guestPositions.get(id);
    if (!publicClip(row) || (saved && !sameGuestClip(row,saved))) {
      guestPositions.delete(id);
      return;
    }
    const url = row.feedVideoUrl;
    const entry = upcomingVideos.get(upcomingKey(id,url));
    const video = playerFor(id,url) || recentFor(id,url) || preparedFor(id,url) ||
      (entry?.visit === api && entry.revision === state.revision && entry.video);
    if (expected && expected !== video) return;
    if (video && !video.error && video.readyState >= 1 && Number.isFinite(video.currentTime) &&
        video.currentTime >= 0 && video.currentTime < video.duration &&
        (leaving || !video.paused || video.currentTime > .01)) {
      // Zero on departure is a valid new loop, not a lost decoder.
      const position = {id,video:url,seconds:video.currentTime,account:owner,revision:state.revision,
        swipeVersion:row.mediaVersion,
        swipeEpoch:row.publicationEpoch ?? 0};
      if (leaving) {
        guestPositions.delete(id);
        guestPositions.set(id,position);
        if (guestPositions.size > feedHeroCardCount) guestPositions.delete(guestPositions.keys().next().value);
      }
      return position;
    }
    if (!leaving && saved && video && !video.error && saved.seconds > .01) {
      if (!video.readyState && !video.onloadedmetadata) {
        // Flutter may start this element during a drag, before Select.
        video.onloadedmetadata = function restore() {
          if (video.onloadedmetadata !== restore) return;
          video.onloadedmetadata = null;
          if (guestPositions.get(id) === saved) guestPosition(id,false,video);
        };
      } else if (video.readyState >= 1 && !video.seeking && video.currentTime <= .01 &&
          saved.seconds < video.duration) {
        try { video.currentTime = saved.seconds; } catch (_) { /* Native playback remains available. */ }
      }
    }
    return saved;
  }
  api.RestoreUpcomingClock = (id,video) => {
    applyVideoPoster(video,homeRow(id));
    if (guestReload && guestPositions.has(id) && video.paused && id !== state?.selected) {
      // The first-frame seek otherwise wins loadedmetadata and leaves
      // Firefox seeking to 0.001 while the saved time is being restored.
      cancelFirstFrameSeek(video);
      guestPosition(id,false,video);
    }
  };
  api.NoteUpcomingClip = (id,url) => {
    if (!state?.revision || !(foreground() || preparingHome()) || !(guestDirectory() || guestLanding() ||
        (memberHome && owner && owner === memberLogin()))) return;
    const row = homeRow(id);
    prepareHomePortrait(row);
    if (row?.isPublic !== true || !row.hasFeedVideo || ('feedVideoUrl' in row && row.feedVideoUrl !== url)) return;
    if (!('feedVideoUrl' in row)) {
      if (memberHome) return;
      row.feedVideoUrl = url;
      updatePreviews();
    }
    return state.revision;
  };
  api.ReloadPlayer = (id, url, mountNeighbor) => {
    if (owner !== account() || (!scope && !owner && memberLogin())) return null;
    const existing = playerFor(id, url) || preparedFor(id, url);
    const row = homeRow(id);
    // The incoming Flutter slot can play during the drag, before Select.
    if (guestPositions.has(id) && row?.feedVideoUrl === url && id !== (selectedByFlutter ?? state.selected)) {
      guestPosition(id,false);
    }
    if (existing) {
      if (guestDirectory()) {
        if (row?.isPublic === true && row.feedVideoUrl === url) {
          // The guest landing can have prepared this player before Explore opened.
          guestPlayerRevision = state.revision;
          existing.dataset.feedReload = 'true';
        } else if (row || !guestPlayerRevision || guestPlayerRevision !== state?.revision) return null;
      }
      applyVideoPoster(existing,row);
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
    if (buffered) applyVideoPoster(buffered,row);
    // PageView can mount the next slot before Select updates the feed window.
    // Hand it a paused HTML element now. Otherwise the fallback starts its
    // own GET before the asynchronous lookahead can acquire this same clip.
    if (!buffered && mountNeighbor && id !== state.selected && activeSafariHome() &&
        state.revision && !document.hidden && allowed() && navigator.onLine &&
        publicClip(row)) {
      const video = preloadVideo(row,'none',false,true);
      video.dataset.feedReload = 'true';
      preparedNeighbors.set(id,video);
      probeHomeNeighbors();
      return video;
    }
    return buffered && state.selected === id ? preparePlayer({...row,feedVideoUrl:url}) : buffered || null;
  };
  // A suspended document can return with an empty Flutter slot. Only the
  // selected decoder of the live visit may move back there, never a neighbor.
  api.CanResumePlayer = video => {
    if (!video || video !== reloadPlayer || !avatarRoute() || !state?.revision ||
        !allowed() || !navigator.onLine || owner !== account() || video.error) return false;
    const viewer = window.hauauAvatarViewer?.();
    if ((viewer !== undefined && viewer !== owner) || (memberHome && (!owner || owner !== memberLogin()))) return false;
    const row = homeRow(state.selected);
    return row?.isPublic === true && !!row.feedVideoUrl && resumeVideo(row) &&
      playerFor(row.id,row.feedVideoUrl) === video;
  };
  if (prepareReload && guestReload) {
    // The guest video is interactive before Flutter installs its wheel listener.
    // Hand off one displacement, scoped to this visible card and its revision.
    const options = {capture:true, signal:events.signal};
    const cancelWheel = () => { guestWheel = null; };
    const captureWheel = event => {
      const host = shell();
      if (!host || 'handoff' in host.dataset || document.hidden || !guestDirectory() ||
          !state?.revision || !allowed() || !navigator.onLine || event.ctrlKey ||
          Math.abs(event.deltaY) <= Math.abs(event.deltaX) ||
          event.target.closest('button,a,input,iframe,[data-panel-paint],.hauau-start-nav') ||
          window.hauauAvatarWheelPhase?.(event.timeStamp) === 'momentum') return;
      const row = homeRow(state.selected);
      if (!publicClip(row) || reloadPlayer?.closest('#home-start') !== host ||
          playerFor(row.id,row.feedVideoUrl) !== reloadPlayer || (reloadPlayer.paused && !safariGuest())) return;
      const r = reloadPlayer.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX >= r.right ||
          event.clientY < r.top || event.clientY >= r.bottom) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? r.height : 1;
      const previous = guestWheel?.id === row.id && guestWheel.revision === state.revision
        ? guestWheel.distance : 0;
      guestWheel = {id:row.id,epoch:row.publicationEpoch ?? 0,revision:state.revision,
        distance:previous + event.deltaY * unit};
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('wheel',captureWheel,{...options,passive:false});
    window.addEventListener('pointerdown',cancelWheel,options);
    api.TakeGuestWheel = (id,epoch) => {
      window.removeEventListener('wheel',captureWheel,true);
      window.removeEventListener('pointerdown',cancelWheel,true);
      const pending = guestWheel;
      cancelWheel();
      return pending && pending.id === id && pending.epoch === epoch && pending.revision === state?.revision &&
        state.selected === id && guestDirectory() && !document.hidden && allowed() && navigator.onLine
        ? pending.distance : 0;
    };
  }
  let wheelPreview;
  const returns = new Map();
  let homeWindow;
  if (safariHome) api.HomeVideoWindow = (viewer,current,ids) => {
    if (!activeSafariHome() || viewer !== owner || !Array.isArray(ids) || ids.length > 3) return;
    if (homeWindow?.current === current && homeWindow.ids.length === ids.length &&
        ids.every((id,i)=>homeWindow.ids[i] === id)) return;
    homeWindow = {current,ids};
    for (const id of returns.keys()) if (!ids.includes(id)) cancelGuestReturn(id);
    if (current && state?.selected !== current) return;
    updatePreviews();
    probeHomeNeighbors();
  };
  function publicWindowIds(id) {
    if (homeWindow && (!homeWindow.current || homeWindow.current === id)) return homeWindow.ids;
  }
  function cancelGuestReturn(id) {
    for (const [key,pending] of returns) {
      if (id !== undefined && key !== id) continue;
      delete pending.entry.cancelReturn;
      returns.delete(key);
    }
  }
  function matchesGuestReturn(data,entry) {
    // Flutter reuses an existing startup player without acquiring another
    // upcoming lease. A lease can also take over that same decoder later.
    const lease = upcomingVideos.get(upcomingKey(data.id,data.url));
    const leased = lease?.visit === api && lease.revision === data.revision &&
      lease.refs && lease.video === entry.video;
    const prepared = safariHome && preparedFor(data.id,data.url) === entry.video;
    const hit = safariHome && returns.get(data.id);
    const primed = hit?.primed && hit.entry.video === entry.video &&
      hit.data === data && entry.video.preload === 'metadata';
    const retained = safariHome && recentFor(data.id,data.url) === entry.video &&
      entry.video.preload === 'metadata' && entry.video.readyState < 3 && !entry.video.dataset.objectUrl;
    if (!(guestDirectory() || (activeSafariHome() && data.account === owner)) || !allowed() || !navigator.onLine || document.hidden || !port || !previewContext ||
        (!safariHome && !window.hauauHeroMedia?.localRanges?.()) || !state?.active || !state.revision ||
        state.pendingVideoClip || state.pendingPhotoClip || state.version !== data.version ||
        state.revision !== data.revision || state.selected !== data.selected || data.project !== project ||
        state.pivot !== data.pivot ||
        (selectedByFlutter && selectedByFlutter !== data.selected) ||
        entry.video.error || (!retained && ((!leased && !prepared) || (!primed && entry.video.preload !== 'none')))) return false;
    const items = state.active.page.items, index = items.findIndex(row => row.id === data.selected);
    if (index < 0) return false;
    const ids = publicWindowIds(state.selected);
    const current = items[index], row = ids ? ids.includes(data.id) && homeRow(data.id) :
      items[index-1]?.id === data.id ? items[index-1] :
      safariHome && items[index+2]?.id === data.id ? items[index+2] : items[index+1];
    return (publicClip(current) || (ids && current.isPublic === true)) && current.feedVideoUrl === data.source &&
      (current.publicationEpoch ?? 0) === data.sourceEpoch && publicClip(row) && row.id === data.id &&
      row.feedVideoUrl === data.url && (row.publicationEpoch ?? 0) === data.epoch && resumeVideo(row);
  }
  // Probe both directions without opening a network stream on a disk hit.
  if (avatarPlayback.desktopSafari) api.PrepareGuestReturn = (id,url,entry) => {
    if (wheelPreview || !state?.active) return;
    const prior = returns.get(id);
    if (prior && prior.entry !== entry) {
      if (prior.entry.video === entry.video && matchesGuestReturn(prior.data,entry)) {
        delete prior.entry.cancelReturn;
        prior.entry = entry;
        entry.cancelReturn = () => cancelGuestReturn(id);
        return;
      }
      cancelGuestReturn(id);
    }
    if (returns.has(id) || returns.size >= (safariHome ? 3 : 2)) return;
    const source = homeRow(state.selected);
    const data = {type:'guestReturnClip', project, pivot:state.pivot, version:state.version, revision:state.revision,
      selected:state.selected, source:source?.feedVideoUrl, sourceEpoch:source?.publicationEpoch ?? 0,
      ...(safariHome && {account:owner,windowIds:publicWindowIds(state.selected)}),id,url,epoch:homeRow(id)?.publicationEpoch ?? 0};
    if (!matchesGuestReturn(data,entry)) return;
    data.request = ++number;
    returns.set(id,{entry,data,context:previewContext,started:performance.now()});
    entry.cancelReturn = () => cancelGuestReturn(id);
    try { port.postMessage(data); } catch (_) { cancelGuestReturn(id); }
  };
  // A reload can prepare the HTML players before Firebase restores the
  // viewer. The same players stay mounted, so no new Flutter lease follows.
  function probeHomeNeighbors(onGesture = false) {
    if (!activeSafariHome() || !state?.active || document.hidden ||
        (!onGesture && !window.hauauHeroMedia?.localRanges?.())) return;
    const items = state.active.page.items;
    const index = items.findIndex(row => row.id === state.selected);
    if (items[index]?.isPublic !== true) return;
    for (const row of neighborRows(state.selected,state.active)) {
      if (!publicClip(row)) continue;
      const url = row.feedVideoUrl;
      const retained = preparedFor(row.id,url) || recentFor(row.id,url);
      const entry = retained ? {video:retained} : upcomingVideos.get(upcomingKey(row.id,url));
      if (entry) api.PrepareGuestReturn(row.id,url,entry);
    }
  }
  function usableGuestReturn(pending) {
    return pending.context === previewContext && matchesGuestReturn(pending.data,pending.entry) &&
      pending.until > Date.now() && pending.blob?.size > 0 &&
      (safariHome ? pending.blob.size : pending.blob.size + [...returns.values()].reduce((sum,item) =>
        sum + (item.entry === pending.entry ? 0 : item.blob?.size ?? 0), state.clipBytes?.size ?? 0)) <= 50 * 1024 * 1024;
  }
  function primeHomeVideo(id,hit) {
    const video = hit.entry.video;
    if (returns.get(id) !== hit || wheelPreview || !video.paused || video.preload !== 'none') return;
    hit.primed = true;
    video.preload = 'metadata';
    // Only after the range worker confirms this source. Metadata alone
    // leaves WebKit at HAVE_METADATA, with no image to show during the drag.
    prepareFirstFrame(video, () => returns.get(id) === hit && !wheelPreview &&
      hit.context === previewContext && matchesGuestReturn(hit.data,hit.entry) &&
      !guestPositions.has(id),true);
  }
  // A decoder can report a presented frame while the surface still reads black.
  // Sample only at a Mac Home transition. A real black scene or an unreadable
  // cross-origin video must never hold the gesture or reload indefinitely.
  function homeFrameReady(video,transition,requirePixels = false) {
    if (transition.checked || transition.dark >= 3) return true;
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 24;
    try {
      const ctx = canvas.getContext('2d',{willReadFrequently:true});
      ctx.drawImage(video,0,0,16,24);
      const pixels = ctx.getImageData(0,0,16,24).data;
      if (pixels.every((value,i) => i % 4 === 3 || value < 12)) {
        transition.dark = (transition.dark || 0) + 1;
        return false;
      }
    } catch (_) {
      if (requirePixels) return false;
      // Keep native frame checks for non-readable sources.
    }
    finally { canvas.width = canvas.height = 0; }
    transition.checked = true;
    return true;
  }
  // A detached WebKit decoder can advance before Flutter has a drawable
  // layer. Only the destination slot can confirm a Home wheel transition.
  function homeWheelSlot(video) {
    const slot = video.parentElement;
    return video.isConnected && slot?.hasAttribute('data-home-wheel-slot') &&
      video.clientWidth > 0 && video.clientHeight > 0 ? slot : null;
  }
  // A return to a paused HTML video can use its actual last picture while
  // playback resumes. A metadata preload or a seek alone cannot qualify.
  function playedHomeFrame(video) {
    if (!activeSafariHome() || document.hidden || !navigator.onLine || !allowed() ||
        !video.isConnected || video.paused || video.ended || video.error || video.seeking ||
        video.readyState < 3 || !video.videoWidth || !video.videoHeight ||
        !video.clientWidth || !video.clientHeight) return false;
    const time = video.currentTime, ranges = video.played;
    for (let i=0; i<ranges?.length; ++i) {
      if (time > ranges.start(i) && time <= ranges.end(i)+.01) {
        return homeFrameReady(video,{},true);
      }
    }
    return false;
  }
  if (safariHome) api.PlayedHomeFrame = playedHomeFrame;
  function currentWheelPlayer(video) {
    // A private page has no public Select. While it is visible the last
    // public decoder is a paused neighbor, even if the worker still names it.
    const current = safariHome && visibleHomePage?.login === owner
      ? visibleHomePage.id : selectedByFlutter ?? state?.selected;
    return video === reloadPlayer && video.dataset.avatar === current;
  }
  // Select and a private-to-public return authorize the same delivery.
  // Recheck the original visit on both early and late completions.
  function commitWheelPreview(preview, message = preview?.bytes) {
    if (!preview?.watching || preview.sent || !port || port !== preview.port ||
        previewContext !== preview.context || mediaOwner !== preview.owner ||
        state?.version !== preview.version || state?.revision !== preview.revision ||
        (selectedByFlutter ?? state?.selected) !== preview.id ||
        (preview.privateReturn && visibleHomePage?.id !== preview.id) ||
        owner !== preview.login || !(guestDirectory() || activeSafariHome()) ||
        !allowed() || !navigator.onLine) return;
    const row = homeRow(preview.id);
    if (!publicClip(row) || row.feedVideoUrl !== preview.url || row.mediaVersion !== preview.mediaVersion ||
        (row.publicationEpoch ?? 0) !== preview.epoch || preview.video.dataset.source !== preview.url) return;
    preview.committed = true;
    if (message) {
      preview.bytes = null;
      preview.sent = true;
      port.postMessage(message);
    }
  }
  function finishWheelPreview(selected) {
    if (!wheelPreview) return;
    const preview = wheelPreview;
    const {video,timer,frame,startedPlayback,promoted,marked,originalTime} = preview;
    wheelPreview = null;
    clearTimeout(timer);
    if (frame != null) video.cancelVideoFrameCallback(frame);
    delete video.dataset.guestWheelPreview;
    if (video.dataset.avatar === selected) return preview;
    if (currentWheelPlayer(video)) return;
    if (preview.watching && preview.owner === mediaOwner) {
      preview.bytes = null;
      window.hauauHeroMedia?.cancelWheel?.(mediaOwner,previewContext);
      if (foreground() && owner === account() && (guestDirectory() || activeSafariHome()) && allowed() && navigator.onLine) {
        updatePreviews();
      } else {
        window.hauauHeroMedia?.watch(mediaOwner,null);
        mediaOwner = null;
      }
    }
    if (marked) delete video.dataset.guestVideoResume;
    if (startedPlayback && !video.paused) video.pause();
    cancelFirstFrameSeek(video);
    if (startedPlayback && video.readyState && !video.error && !video.seeking &&
        originalTime >= 0 && video.currentTime !== originalTime) {
      try { video.currentTime = originalTime; } catch (_) { /* Source already released. */ }
    }
    if (promoted && video.paused && video.preload === 'auto') {
      video.preload = promoted;
      // A discarded, still streaming request may otherwise leave a failed
      // source in the lease. A fully buffered visit remains reusable.
      if (preview.watching && video.networkState === 2) video.load();
    }
  }
  // Let the page animation complete even when the first usable frame
  // arrives just before the download deadline. Repeated polls never extend it.
  function allowWheelHandoff(preview) {
    if (preview.released) return;
    preview.released = true;
    clearTimeout(preview.timer);
    preview.timer = setTimeout(() => {
      if (wheelPreview === preview) finishWheelPreview();
    },3000);
  }
  if ((!scope || memberHome) && avatarPlayback.desktopSafari) {
    api.CancelGuestWheel = () => {
      if (wheelPreview) cancelGuestReturn(wheelPreview.video.dataset.avatar);
      finishWheelPreview();
    };
    api.WheelVideoLoading = (id,viewer) => {
      const preview = wheelPreview, video = preview?.video;
      if (!video || preview.released || preview.denied || video.error ||
          video.dataset.avatar !== id || document.hidden || !navigator.onLine ||
          !foreground() || !allowed() || !(safariHome
            ? activeSafariHome() && viewer === owner : guestDirectory())) return false;
      const row = homeRow(id);
      if (!publicClip(row) || row.feedVideoUrl !== video.dataset.source ||
          (row.publicationEpoch ?? 0) !== preview.epoch) return false;
      if (video.networkState === 2 && video.readyState < 3) return true;
      // NETWORK_IDLE can precede the very first frame callback. Keep the
      // same cold decoder until the pager can observe that frame.
      return preview.waitedForData && !video.paused && video.readyState >= 2 &&
        (preview.frame != null || preview.moving === true);
    };
  }
  if (safariHome || (!scope && (avatarPlayback.desktopSafari || (desktopBlinkReload && guestReload)))) {
    // Check the exact decoder the incoming slot will adopt. Selection and
    // ownership stay with the visible card until its neighbor has pixels.
    api.GuestWheelReady = (id,epoch,source,viewer) => {
      if (wheelPreview && wheelPreview.video.dataset.avatar !== id) finishWheelPreview();
      const eligible = () => safariHome
        ? activeSafariHome() && viewer === owner && source && !document.hidden
        : guestDirectory();
      const row = homeRow(id);
      if (!eligible() || !foreground() || !state?.revision || !allowed() || !navigator.onLine ||
          !publicClip(row) || (row.publicationEpoch ?? 0) !== epoch ||
          (source && row.feedVideoUrl !== source) || !resumeVideo(row)) {
        if (safariHome) finishWheelPreview();
        return null;
      }
      const url = row.feedVideoUrl;
      const entry = upcomingVideos.get(upcomingKey(id,url));
      const retained = safariHome ? playerFor(id,url) || preparedFor(id,url) || recentFor(id,url)
        : api.BufferedVideo(id,url) || preparedFor(id,url);
      const video = retained || (entry?.visit === api && entry.revision === state.revision && entry.video);
      if (!video || video.error) {
        if (safariHome) finishWheelPreview();
        return null;
      }
      const decoded = () => !video.seeking && video.videoWidth > 0 && video.readyState >= 2;
      if (!avatarPlayback.desktopSafari || currentWheelPlayer(video)) return decoded();
      const canPrime = video.requestVideoFrameCallback && video.cancelVideoFrameCallback;
      if (wheelPreview?.video !== video) {
        finishWheelPreview();
        // The worker allows 400 ms for an IndexedDB read. A guest gesture
        // proceeds independently while the selected card acquires the file.
        if (safariHome && !returns.has(id) && video.readyState < 3) probeHomeNeighbors(true);
        const reading = returns.get(id);
        if (reading?.entry.video === video && !reading.blob && !reading.miss &&
            performance.now()-reading.started < 400 && matchesGuestReturn(reading.data,reading.entry)) return false;
        const promoted = (video.preload === 'metadata' || video.preload === 'none') &&
          video.readyState < 3 && video.preload;
        const pending = wheelPreview = {video,promoted,epoch,started:performance.now(),
          waitedForData:video.readyState < 3};
        // Match the pager's 3 s deadline. Only a download for this exact
        // target can use the remaining 5 s. Selection owns the decoder next.
        const expire = () => {
          if (wheelPreview === pending && !pending.released) finishWheelPreview();
        };
        pending.timer = setTimeout(() => {
          if (wheelPreview !== pending || pending.released) return;
          if (api.WheelVideoLoading(id,viewer)) pending.timer = setTimeout(expire,5000);
          else expire();
        },3000);
        if (safariHome) video.dataset.guestWheelPreview = 'true';
        const guestReturn = returns.get(id);
        const cached = guestReturn?.entry.video === video && usableGuestReturn(guestReturn)
          ? guestReturn.blob : null;
        if ((promoted === 'none' || (safariHome && promoted === 'metadata') ||
            (guestReturn?.entry.video === video && guestReturn.miss)) &&
            window.hauauHeroMedia?.localRanges?.() && previewContext) {
          Object.assign(wheelPreview,{watching:true,id,url,port,login:owner,context:previewContext,
            revision:state.revision,version:state.version,mediaVersion:row.mediaVersion});
          watchClip(id,url,state.version,wheelPreview,cached);
          wheelPreview.owner = mediaOwner;
        } else if (safariHome && cached && promoted && !video.dataset.objectUrl && video.readyState < 2) {
          // IndexedDB is available before the range worker owns this tab.
          // Bind the checked original before WebKit can promote the HTTPS URL.
          video.dataset.objectUrl = URL.createObjectURL(cached);
          video.src = video.dataset.objectUrl;
        }
        cancelGuestReturn(id);
        if (promoted) video.preload = 'auto';
        // A metadata seek stalls the very first swipe on WebKit. Let the
        // requested decoder fetch the first frame directly through play().
        if (canPrime) cancelFirstFrameSeek(video);
        else if (promoted) {
          prepareFirstFrame(video, () => wheelPreview?.video === video && eligible() && foreground() &&
            (recentFor(id,url) === video || preparedFor(id,url) === video ||
              (entry?.visit === api && entry.revision === state?.revision &&
                upcomingVideos.get(upcomingKey(id,url))?.video === video)));
        }
      }
      // Resolve a reverse swipe before testing the frame. Selecting first
      // would expose the beginning of a discarded clip during the seek.
      if (guestPositions.has(id) && video.paused) {
        guestPosition(id,false,video);
        if (!video.readyState) return false;
      }
      if (video.seeking) return false;
      const preview = wheelPreview;
      if (!canPrime || preview.denied) {
        const ready = (!safariHome || !!homeWheelSlot(video)) && decoded() &&
          (!preview.promoted || video.readyState >= 3 || performance.now() - preview.started >= 120);
        if (ready) allowWheelHandoff(preview);
        return ready;
      }
      // A paused Safari preload can report enough data while still showing
      // poster pixels. Prime just the requested muted decoder, including on
      // return. Flutter adopts this element and its advancing playback.
      if (video.paused && preview.start != null && preview.starting) return false;
      if (safariHome && preview.start != null && preview.slot !== homeWheelSlot(video)) {
        // The first callback may still belong to a detached surface. Re-arm
        // on mount as well as replacement, even before the first motion.
        preview.start = null;
        preview.retried = false;
      }
      if (preview.start == null || video.paused) {
        // Flutter can pause the element once during layout. Retry the
        // interrupted start once, ignoring its late callback and promise.
        if (preview.retried) return false;
        preview.retried = preview.start != null;
        if (preview.frame != null) video.cancelVideoFrameCallback(preview.frame);
        preview.originalTime ??= video.currentTime;
        preview.start = video.currentTime;
        preview.moving = false;
        if (safariHome) preview.slot = homeWheelSlot(video);
        const surface = {};
        let last = preview.start;
        const presented = (_, {mediaTime}) => {
          if (wheelPreview !== preview || preview.presented !== presented) return;
          preview.frame = null;
          const slot = safariHome ? homeWheelSlot(video) : null;
          if (!video.paused && decoded() && mediaTime > last &&
              (!safariHome || (slot && homeFrameReady(video,surface)))) {
            preview.moving = true;
            preview.slot = slot;
          } else {
            // At a loop boundary compare consecutive presented frames.
            if (video.loop && last > video.duration / 2 && mediaTime < video.duration / 2) last = mediaTime;
            preview.frame = video.requestVideoFrameCallback(presented);
          }
        };
        preview.presented = presented;
        preview.frame = video.requestVideoFrameCallback(presented);
        if (video.paused) {
          video.dataset.guestWheelPreview = 'true';
          preview.startedPlayback = preview.starting = true;
          video.muted = true;
          video.play().then(() => {
            if (preview.presented === presented) preview.starting = false;
          }, error => {
            if (wheelPreview !== preview || preview.presented !== presented) return;
            preview.starting = false;
            if (preview.frame != null) video.cancelVideoFrameCallback(preview.frame);
            preview.frame = preview.presented = null;
            preview.denied = error?.name !== 'AbortError';
            if (preview.denied) delete video.dataset.guestWheelPreview;
          });
        }
      }
      // Detached WebKit players can withhold compositor callbacks until
      // insertion. Check that the clock actually advanced across any loop.
      if (!decoded() || video.paused) return false;
      if (safariHome && !preview.moving && preview.slot && preview.checkedSlot !== preview.slot) {
        preview.checkedSlot = preview.slot;
        if (playedHomeFrame(video)) {
          preview.moving = true;
          if (preview.frame != null) video.cancelVideoFrameCallback(preview.frame);
          preview.frame = preview.presented = null;
        }
      }
      const elapsed = video.currentTime - preview.start;
      const progress = elapsed < 0 && video.loop ? elapsed + video.duration : elapsed;
      if (!preview.moving) {
        if (safariHome || video.readyState < 3 || !(progress > .035)) return false;
        if (video.isConnected) {
          const rect = video.getBoundingClientRect();
          if (rect.height && rect.width && !(rect.bottom <= 0 || rect.top >= window.innerHeight)) return false;
        }
      }
      allowWheelHandoff(preview);
      if (!safariHome && !video.dataset.guestVideoResume) {
        video.dataset.guestVideoResume = 'true';
        preview.marked = true;
      }
      return true;
    };
  }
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
    const ids = publicWindowIds(id);
    if (ids) return ids.map(homeRow).filter(row => row?.isPublic === true && row.id !== id);
    const ahead = items.slice(index + 1).concat(next && nextPage?.cursor === next ? nextPage.page.items : []);
    const behind = items.slice(0,index).reverse();
    if (safariHome) return [ahead[0],behind[0],ahead[1]].filter(row => row?.isPublic === true);
    // Reserve the reverse slot while login is being restored. Reading its
    // bytes still requires the live viewer in matchesGuestReturn.
    const nearby = avatarPlayback.desktopSafari && behind.length && (guestDirectory() || safariHome)
      ? [...ahead.slice(0,1),behind[0],...ahead.slice(1),...behind.slice(1)] : [...ahead,...behind];
    return nearby.slice(0,feedHeroCardCount-1).filter(row => row?.isPublic === true);
  }
  function preloadNeighbors(afterLogin = false) {
    if (!state?.active || !(foreground() || preparingHome())) return;
    const landing = guestLanding();
    if (!landing && !memberHome && !guestDirectory()) return;
    const neighbors = neighborRows(state.selected,state.active);
    if (memberHome) {
      if (macHomeReload) warmHomePhotos(neighbors);
      for (const row of neighbors) prepareHomePortrait(row);
    }
    const rows = neighbors.filter(row => publicClip(row) && (!landing || resumeVideo(row)));
    for (const [id,video] of preparedNeighbors) {
      if (video.isConnected) continue;
      if (state.selected === id && homeRow(id)?.feedVideoUrl === video.dataset.source) continue;
      if (rows.some(row => row.id === id && row.feedVideoUrl === video.dataset.source)) continue;
      preparedNeighbors.delete(id);
      discardVideo(video);
    }
    // Flutter owns future preloads, but the startup page still owns any
    // unclaimed players it created before Flutter mounted.
    const guestStart = desktopBlinkReload && guestReload && guestDirectory() &&
      state.revision && navigator.onLine && allowed() && !document.querySelector('flutter-view');
    if (!guestStart && !landing && (!memberHome || !state.revision || !owner || owner !== account() ||
        (!afterLogin && document.querySelector('flutter-view')))) return;
    // At the first wheel event Flutter may only have mounted the current
    // slot. Start the adjacent public originals from this verified page now.
    // ReloadPlayer hands precisely these elements to the pager.
    const items = state.active.page.items;
    const index = guestStart ? items.findIndex(row => row.id === state.selected) : -1;
    for (const row of rows) {
      if (guestStart && ((row !== items[index+1] && row !== items[index-1]) || !resumeVideo(row))) continue;
      const url = row.feedVideoUrl;
      if (playerFor(row.id,url) || recentFor(row.id,url) || preparedFor(row.id,url) ||
          upcomingVideos.has(upcomingKey(row.id,url))) continue;
      const video = preloadVideo(row, webKitFrame() ? 'metadata' : 'auto',guestDirectory(),safariHome);
      preparedNeighbors.set(row.id,video);
      video.dataset.feedReload = 'true';
      prepareFirstFrame(video, () => preparedNeighbors.get(row.id) === video);
      api.RestoreUpcomingClock(row.id,video);
    }
  }
  function preparePlayer(row, panel, host) {
    let video = playerFor(row.id, row.feedVideoUrl);
    if (video) applyVideoPoster(video,row);
    if (!video) {
      const recent = recentFor(row.id, row.feedVideoUrl);
      if (recentVideos.has(row.id)) {
        if (!recent) discardVideo(recentVideos.get(row.id));
        recentVideos.delete(row.id);
      }
      // Replacing a clip on the same card invalidates its old source.
      releasePlayer(reloadPlayer?.dataset.avatar !== row.id);
      const warm = takeHomeClip(row);
      const prepared = recent || api.TakePreparedVideo(row.id, row.feedVideoUrl) || takeUpcomingVideo(row.id, row.feedVideoUrl);
      video = reloadPlayer = warm?.video || prepared || document.createElement('video');
      cancelFirstFrameSeek(video);
      if (prepared) {
        if (video !== prepared) discardVideo(prepared);
      }
      video.dataset.avatar = row.id;
      video.dataset.source = row.feedVideoUrl;
      if (directHomeReload && row.id === state?.selected && shell()) {
        video.dataset.directHomeReload = 'true';
      }
      applyVideoPoster(video,row);
      if (scope || navType === 'reload' || coldGuest) video.dataset.feedReload = 'true';
      video.defaultMuted = video.muted = true;
      video.loop = video.playsInline = true;
      window.hauauHeroSound?.prepare(video);
      if (safariHome && prepared && !warm && !video.dataset.objectUrl && video.readyState < 2 &&
          video.paused && video.preload === 'none' && !ranged.has(state) && state.clipBytes instanceof Blob &&
          state.selected === row.id && activeSafariHome() && allowed() && navigator.onLine) {
        video.dataset.objectUrl = URL.createObjectURL(state.clipBytes);
        video.src = video.dataset.objectUrl;
      }
      if (video.preload !== 'auto') video.preload = 'auto';
      // Keep using anonymous Storage requests for the public streaming source.
      if (!warm && !prepared && new URL(row.feedVideoUrl).hostname === 'firebasestorage.googleapis.com') {
        video.crossOrigin = 'anonymous';
      }
      let localOwner = !warm && !prepared && ranged.has(state) ? mediaOwner : null;
      if (!warm && !prepared && state.clipBytes && !localOwner) {
        video.dataset.objectUrl = URL.createObjectURL(state.clipBytes);
      }
      const source = new URL(warm?.objectUrl || video.dataset.objectUrl || row.feedVideoUrl);
      const saved = restoredMedia(row);
      // The native poster follows this decoder through the Flutter handoff.
      // Only a freshly confirmed public video may use its own last frame.
      if (!directHomeReload && !video.poster && movingReload && memberHome && video.readyState < 2 && matchingFrame(row,saved)) {
        video.poster = saved.frame;
      }
      let seconds = saved?.video === row.feedVideoUrl && Number.isFinite(saved.seconds) ? saved.seconds : 0;
      if (saved?.photos && saved.pausedClip?.url === row.feedVideoUrl) seconds = saved.pausedClip.seconds;
      if (warm) seconds = warm.seconds;
      else if (movingReload && saved?.video === row.feedVideoUrl && saved.playingAt) seconds = homePlaybackSeconds(saved);
      // Some HTTP media responses ignore a time fragment. Seek the actual
      // decoder as soon as its metadata is available, also on a URL retry.
      if (seconds > 0 && !backToFeed) source.hash = 't=' + seconds;
      const swipe = saved?.swipeEpoch !== undefined;
      if (!warm && (scope || backToFeed || guestReload || coldGuest || swipe || (prepared && !recent)) && seconds > 0) video.onloadedmetadata = () => {
        if (swipe && (!sameGuestClip(homeRow(row.id),saved) || video.currentTime > .01 || video.seeking ||
            (prepared && !video.paused))) return;
        if (reloadPlayer === video && seconds < video.duration &&
            Math.abs(video.currentTime - seconds) > .035) video.currentTime = seconds;
      };
      if (!scope && !owner && usesNativeResume()) {
        // Guest Explore resumes the decoder itself, even when WebKit has
        // already suspended its surface by the time pagehide runs.
        if (guestReload && !saved?.photos && resumeVideo(row)) {
          video.dataset.guestVideoResume = 'true';
          if (!recent && !swipe && seconds > 0 && video.requestVideoFrameCallback) {
            guestSeekTarget = seconds;
            video.dataset.guestSeeking = 'true';
          }
        }
        video.ontimeupdate = () => {
          if (reloadPlayer === video && video.readyState >= 2 && !video.seeking && !video.error &&
              Number.isFinite(video.currentTime)) {
            // A clock tick alone does not establish that the video is visible.
            if (video.dataset.guestSeeking) {
              const panel = video.closest('[data-guest-preview]');
              // A frame arriving during seek can consume the one-shot
              // callback before Flutter moves this player out of the panel.
              // Rearm it, but never reveal a clock tick without actual pixels.
              if (avatarPlayback.desktopSafari && !video.paused && reachedGuestPosition(video)) {
                rememberPlayingFrame(row,video);
              }
              if (panel && !panel.hidden && reachedGuestPosition(video)) revealFeed(panel,video);
            } else lastGuestTime.set(video,video.currentTime);
          }
        };
      }
      video.onloadeddata = video.onplaying = video.onseeked = () => {
        if (reloadPlayer !== video) return;
        if (movingReload && (video.seeking || video.paused || video.readyState < 2)) return;
        // A seek can finish after playing without a second playing event.
        rememberPlayingFrame(row,video);
        if (!video.paused) retainOutgoing(video);
        const preview = video.closest('[data-guest-preview]');
        if (preview) {
          const previous = preview.querySelector('img[data-video-frame]');
          if (previous && previous.dataset.videoFrame !== 'reload') {
            previous.hidden = true;
            previous.onload = null;
            delete previous.dataset.videoFrame;
          }
          if (waitingForColdFrame(video)) return;
          if (!video.dataset.homeDecoding) preview.hidden = false;
          revealFeed(preview, video);
        }
      };
      let workerSource = !!warm;
      video.onerror = () => {
        if (localOwner) {
          // A decoder error must retry Storage, not the same cached bytes.
          window.hauauHeroMedia?.watch(localOwner,null);
          localOwner = null;
        } else if (video.dataset.objectUrl) {
          URL.revokeObjectURL(video.dataset.objectUrl);
          delete video.dataset.objectUrl;
        } else if (workerSource) {
          workerSource = false;
          // A worker URL can expire after adoption. Reopen its confirmed
          // bytes in this document once before falling back to the network.
          if (reloadPlayer === video && state?.selected === row.id && state.revision === warm.revision &&
              state.clipObjectUrl === warm.objectUrl && state.clipBytes && owner === account() && allowed()) {
            video.dataset.objectUrl = URL.createObjectURL(state.clipBytes);
            video.src = video.dataset.objectUrl + source.hash;
            resumeStartupPlayer(video);
            return;
          }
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
        resumeStartupPlayer(video);
      };
      if (!warm && !prepared) {
        // Set the playhead before WebKit can present a time-zero frame.
        const resumeHome = nativeSafari && memberHome && movingReload && !saved?.photos && saved?.video === row.feedVideoUrl;
        if ((video.dataset.guestVideoResume || resumeHome) && !swipe) {
          // Safari applies a media fragment again after the explicit seek,
          // interrupting a decoder that is already playing at the saved time.
          if (nativeSafari) source.hash = '';
          avatarPlayback.startGuestClip(video,source.href,seconds);
        } else video.src = source.href;
      }
      if (!warm && !recent && prepared && !swipe && seconds > 0 && video.readyState >= 1) {
        video.onloadedmetadata();
      }
      if (backToFeed && !swipe && seconds > 0) video.currentTime = seconds;
      // Flutter may already have started this neighbor before selection
      // was acknowledged. Do not restart it to provoke another event.
      if (prepared && video === prepared) {
        rememberPlayingFrame(row,video);
        if (!video.paused && memberHome) retainOutgoing(video);
      }
    }
    if (guestDirectory() && row.isPublic === true && row.feedVideoUrl === video.dataset.source) {
      guestPlayerRevision = state?.revision;
      video.dataset.feedReload = 'true';
    }
    // A Flutter slot can be disconnected between layout passes. A late
    // redraw must not pull its player back into the retiring startup panel.
    // A cached source can already have a frame when autoplay starts.
    if (host && video.requestVideoFrameCallback) waitForColdGuestFrame(host,video,row.id);
    if (panel && !video.parentNode) {
      if (safariHome && movingReload && publicClip(row) && resumeVideo(row)) video.dataset.homeDecoding = 'true';
      video.autoplay = true;
      panel.prepend(video);
      if (video.dataset.guestSeeking) rememberPlayingFrame(row,video);
      video.play().catch(error => {
        if (error?.name !== 'NotAllowedError' || !waitingForColdFrame(video)) return;
        // A user gesture is required. Leave the same decoder available
        // for the interactive player, without a perpetual loading cover.
        // A portrait update can redraw this same player without play().
        cancelColdFrame(video);
        delete host.dataset.coldGuestVideo;
        if (video === reloadPlayer && panel.contains(video) && video.readyState >= 2 &&
            owner === account() && foreground() && allowed() && navigator.onLine) panel.hidden = false;
      });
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
    const {port} = viewerPort;
    viewerPort = null;
    port.onmessage = port.onmessageerror = null;
    try { port.postMessage('stop'); } finally { port.close(); }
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
  // Flutter needs the original at the first wheel step, before the worker
  // receives Select. Keep it only for the confirmed public Home window.
  function homeOriginal(url) {
    const entry = homePhotos.get(url);
    if (!entry || !owner || owner !== account() || !allowed() || !navigator.onLine ||
        entry.revision !== state?.revision || entry.login !== owner) return;
    const row = homeRow(entry.id);
    if (row?.isPublic === true && !row.hasFeedVideo && !row.feedVideoUrl &&
        (row.publicationEpoch ?? 0) === entry.epoch &&
        (row.imageUrls?.[0] || row.avatarImageUrl) === url) return entry;
  }
  function pruneHomePhotos(keep) {
    for (const [url,entry] of homePhotos) {
      if (keep?.has(entry.id) && homeOriginal(url) === entry) continue;
      homePhotos.delete(url);
      if (entry.source) URL.revokeObjectURL(entry.source);
    }
  }
  function warmHomePhotos(neighbors) {
    pruneHomePhotos(new Set([state.selected,...neighbors.map(row=>row.id)]));
    if (!owner || owner !== account() || !state.revision || !allowed() || !navigator.onLine) return;
    for (const row of neighbors) {
      const url = row.imageUrls?.[0] || row.avatarImageUrl;
      if (row.isPublic !== true || row.hasFeedVideo || row.feedVideoUrl || !/^https?:\/\//.test(url) ||
          homePhotos.has(url) || gallery.has(url)) continue;
      const entry = {id:row.id,login:owner,epoch:row.publicationEpoch ?? 0,revision:state.revision};
      homePhotos.set(url,entry);
      entry.ready = (async () => {
        const response = await fetch(url,{cache:'force-cache',signal:AbortSignal.timeout(6000)});
        if (!response.ok || /no-store/i.test(response.headers.get('cache-control') || '')) return;
        const bytes = await response.blob();
        if (homeOriginal(url) !== entry || !bytes.size) return;
        entry.source = URL.createObjectURL(bytes);
        return bytes;
      })().catch(() => undefined);
    }
  }
  function homePortrait(row) {
    const url = publicPortraitUrl(row);
    const entry = url && homePortraits.get(row.id);
    return memberHome && owner && owner === account() && entry && entry.url === url &&
      entry.epoch === (row.publicationEpoch ?? 0) && entry.revision === state?.revision &&
      entry.login === owner && entry.frame ? entry : null;
  }
  function smallPortrait(entry) {
    return isFrame(entry?.frame) && entry.frame.length <= 32768;
  }
  function portraitHint(entry) {
    if (smallPortrait(entry)) return {url:entry.url,revision:entry.revision,epoch:entry.epoch};
  }
  // Full-size gallery photos always use their own source.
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
        const original = homeOriginal(url);
        if (original) {
          const bytes = await original.ready;
          if (bytes && current()) {
            const frame = await thumbnail(bytes,72);
            if (current()) entry.frame = frame;
          }
          return;
        }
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
    if (mediaOwner) window.hauauHeroMedia?.watch(mediaOwner,null);
    mediaOwner = null;
    api.LoginClips(loginFeed,true);
    if (state?.revision) discardFeedUpcoming(api,state.revision);
    releasePlayer();
    clearRecentVideos();
    clearPreparedNeighbors();
  }, {signal:events.signal});
  if (scope) window.addEventListener('hauau-avatar-viewer', () => {
    finishHomeReload(true);
    const current = account();
    if (viewerPort && viewerPort.login !== current) closeRailViewer();
    if (owner !== current) {
      favoriteRailReceipt = favoriteListMarks = undefined;
      api.ClearHomeMarks?.();
      disconnect();
      homeWindow = undefined;
      owner = current;
      key = avatarPlayback.key(project,scope,owner);
      resume = previousClip = confirmedRail = reloadIntent = null;
      failed = false;
      for (const fn of listeners.keys()) listeners.set(fn,0);
      if (foreground() || listeners.size) open();
    }
    if (confirmedRail?.login !== window.hauauAvatarViewer?.()) confirmedRail = null;
    redraw();
    // A source retry can precede the member confirmation required to play.
    if (memberHome && current) {
      probeHomeNeighbors();
      resumeStartupPlayer(reloadPlayer);
    }
  }, {signal:events.signal});
  let toolbarIntent, reloadIntent;
  const controls = feedControls({
    rich:!!scope || guestReload, signal:events.signal, account,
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
  const lastGuestTime = new WeakMap();
  let firstFramePlayer, coldGuestPlayer, outgoing;
  function homeUploadPoster(row) {
    // The public row is already verified. Only personal marks need the viewer worker.
    return safariHome && (movingReload || homeNavigation) && state?.revision && state.selected === row?.id &&
      owner && owner === account() && foreground() && allowed() && navigator.onLine &&
      !window.privateHomeAvatar?.() && ((matchingFrame(row,resume) && resume.frame) || uploadPoster(row));
  }
  function showReloadFrame(panel,img,row,saved,upload) {
    // The decoder moves to Flutter. Its last image stays behind it in the
    // original panel until WaitForVideo confirms a frame at the destination.
    const source = upload || saved.frame;
    if (earlyImage?.src === source) {
      img.replaceWith(earlyImage);
      img = earlyImage;
      earlyImage = null;
    }
    img.dataset.videoFrame = 'reload';
    img.decoding = 'sync';
    const ready = () => {
      img.onload = null;
      if (panel.querySelector('img') === img && img.dataset.videoFrame === 'reload' &&
          img.src === source && !img.hidden && state?.selected === row.id &&
          foreground() && (upload ? homeUploadPoster(homeRow(row.id)) === source : matchingFrame(row,saved))) {
        panel.hidden = false;
        revealFeed(panel,undefined,undefined,!!upload);
      }
    };
    img.onload = ready;
    if (img.src !== source) img.src = source;
    img.hidden = false;
    if (img.complete && img.naturalWidth) ready();
  }
  function cancelColdFrame(handledPlayer = null) {
    if (coldFrameId != null) coldGuestPlayer?.cancelVideoFrameCallback?.(coldFrameId);
    coldFrameId = null;
    coldGuestPlayer = handledPlayer;
  }
  function waitingForColdFrame(player) {
    return !!player && player === coldGuestPlayer && shell()?.dataset.coldGuestVideo === player.dataset.avatar;
  }
  function waitForColdGuestFrame(host, player, id) {
    if (!coldGuest || coldGuestPlayer === player) return;
    cancelColdFrame();
    coldGuestPlayer = player;
    host.dataset.coldGuestVideo = id;
    const presented = () => {
      if (coldGuestPlayer !== player) return;
      coldFrameId = null;
      if (host.dataset.coldGuestVideo !== id) return;
      delete host.dataset.coldGuestVideo;
      if (player !== reloadPlayer || player.error || state?.selected !== id ||
          owner !== account() || !foreground() || !allowed() || !navigator.onLine) return;
      const panel = player.closest('[data-guest-preview]');
      if (panel && player.isConnected && panel.contains(player) && host.dataset.mediaChoice !== 'photos') {
        panel.hidden = false;
        revealFeed(panel,player);
      }
    };
    if (player.requestVideoFrameCallback) coldFrameId = player.requestVideoFrameCallback(presented);
    else if (!player.paused && player.readyState >= 2) requestAnimationFrame(presented);
    else player.addEventListener('playing', () => requestAnimationFrame(presented), {once:true,signal:events.signal});
  }
  function revealFeed(panel, player, surface, confirmedPoster = false) {
    const decodingHome = safariHome && player?.dataset.homeDecoding &&
      player === reloadPlayer && player.dataset.avatar === state?.selected && foreground() &&
      owner === account() && allowed() && navigator.onLine && publicClip(homeRow(state.selected));
    if ((awaitingRailViewer && !confirmedPoster && !decodingHome) || waitingForColdFrame(player)) return;
    // A render-blocking script can suspend compositor callbacks. Only in
    // that case verify the decoded frame at the restored time directly.
    const seeking = !!player?.dataset.guestSeeking;
    const atTarget = () => player === reloadPlayer && !player.seeking && !player.paused &&
      !player.error && player.readyState >= 2 && reachedGuestPosition(player) &&
      player.dataset.avatar === state?.selected && guestPlayerRevision === state?.revision &&
      owner === account() && allowed() && foreground() && navigator.onLine;
    if (seeking && (!window.hauauHeroMedia?.guestPaintBlocked?.() ||
        typeof createImageBitmap !== 'function' || !atTarget())) return;
    // The directory has confirmed the public card. drawRail restores personal
    // marks separately when Firebase confirms the viewer.
    const verify = movingReload && !!player && typeof createImageBitmap === 'function';
    if (verify && firstFramePlayer === player) return;
    if (verify) firstFramePlayer = player;
    controls.whenReady(() => presentFeedCard(panel, player, verify, () => {
      if (verify && firstFramePlayer !== player) return false;
      if (!panel.isConnected || (panel.hidden && !decodingHome) ||
          (decodingHome && (owner !== account() || !foreground() || !allowed() || !navigator.onLine ||
            player !== reloadPlayer || player.dataset.avatar !== state?.selected || !panel.contains(player))) ||
          (verify && (player !== reloadPlayer ||
          !player.isConnected || player.closest('[data-guest-preview]') !== panel ||
          player.paused || player.seeking || player.readyState < 2 ||
          (player.dataset.guestSeeking && (!seeking || !atTarget()))))) {
        if (verify) firstFramePlayer = null;
        return false;
      }
      if (verify && (safariHome || macHomeReload) && !homeFrameReady(player,surface ??= {})) {
        // The render fence can suspend animation callbacks. Recheck the
        // same decoder without restarting playback or requesting the file.
        const revision = state?.revision;
        homeFrameRetry = setTimeout(() => {
          homeFrameRetry = undefined;
          if (firstFramePlayer !== player || player !== reloadPlayer) return;
          firstFramePlayer = null;
          const host = shell();
          const row = homeRow(state?.selected);
          const active = macHomeReload
            ? foreground() && owner && owner === account() && !window.privateHomeAvatar?.() &&
              revision === state?.revision && publicClip(row) && playerFor(row.id,row.feedVideoUrl) === player
            : activeSafariHome();
          if (host && player.dataset.avatar === state?.selected && active &&
              allowed() && navigator.onLine && panel.contains(player) &&
              host.dataset.mediaChoice !== 'photos') revealFeed(panel,player,surface);
        },50);
        return false;
      }
      if (seeking) delete player.dataset.guestSeeking;
      if (player && safariHome) delete player.dataset.homeDecoding;
      return true;
    }, undefined, seeking ? () => {
      if (firstFramePlayer !== player) return;
      firstFramePlayer = null;
      if (!player.dataset.guestSeeking) revealFeed(panel,player);
    } : undefined));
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
    // Keep ownership of the initial loading state in one place. A failed
    // or empty response must immediately expose Flutter's error/empty UI.
    if (!scope && !owner && (coldGuest || guestReload) && usesNativeResume() &&
        (!items || state?.pendingVideoClip || state?.pendingPhotoClip) && port && !failed && allowed() && navigator.onLine && !account()) {
      // Only a first visit needs the directory's loading indicator. Firefox
      // can repaint the guest shell before a returning clip is authorized.
      // Keep that shell, with no media or profile data until the worker replies.
      const returningVideo = guestReload && /Firefox\//.test(navigator.userAgent) &&
        previousClip && resume?.photos === false && resume.account === null &&
        resume.video === previousClip.url && resume.revision === previousClip.revision &&
        resume.id === previousClip.id && reloadIntent?.action !== 'photos';
      host.dataset.guestOpening = returningVideo ? 'video' : '';
    } else delete host.dataset.guestOpening;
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
    const upload = videoMode && homeUploadPoster(row);
    drawFeedCard(host, panel, row, controls, videoMode, (scope || guestReload) && row.id === selectedId(), drawRail);
    if (state.pendingVideoClip) {
      if (upload || (!directHomeReload && (videoMode || img.dataset.videoFrame === 'reload') && movingReload && matchingFrame(row,saved))) {
        panel.hidden = !!upload && !(img.src === upload && img.complete && img.naturalWidth);
        showReloadFrame(panel,img,row,saved,upload);
      } else panel.hidden = true;
      return;
    }
    if (videoMode) {
      // The loop can briefly seek while a portrait or the viewer state arrives.
      // Only a player already displayed in this public card can keep its frame.
      const visiblePlayer = row.isPublic === true && state.revision && !panel.hidden &&
        (img.hidden || img.dataset.videoFrame === 'reload') &&
        reloadPlayer && panel.contains(reloadPlayer) && !reloadPlayer.error &&
        owner === account() && allowed() && navigator.onLine ? reloadPlayer : null;
      // Flutter can detach a slot together with its player during a rebuild.
      // Its parent still owns it until the replacement slot presents a frame.
      const transferring = img.dataset.videoFrame === 'reload' && !img.hidden &&
        (upload ? img.src === upload : matchingFrame(row,saved) && img.src === saved.frame) && !panel.contains(reloadPlayer) &&
        reloadPlayer?.parentNode && playerFor(row.id,row.feedVideoUrl) === reloadPlayer;
      if (transferring) return;
      const currentPhoto = img.dataset.heroAvatar === row.id && img.dataset.heroRevision === state.revision &&
        img.dataset.heroPhoto && (row.imageUrls?.includes(img.dataset.heroPhoto) ||
          row.avatarImageUrl === img.dataset.heroPhoto);
      if (!currentPhoto) delete img.dataset.heroPhoto;
      img.hidden = true;
      img.onload = null;
      if (!row.feedVideoUrl) { panel.hidden = true; return; }
      const player = preparePlayer(row, panel, host);
      delete player.dataset.awaitingPhoto;
      if (!player.requestVideoFrameCallback) waitForColdGuestFrame(host,player,row.id);
      if (choice === 'video' && player.paused) player.play().catch(() => {});
      if (choice === 'video' && currentPhoto && player.readyState < 2 && img.complete && img.naturalWidth) {
        img.dataset.videoFrame = '';
        img.hidden = panel.hidden = false;
        return;
      }
      delete img.dataset.heroPhoto;
      const ready = player.readyState >= 2 && (!movingReload || (!player.seeking && !player.paused));
      // On a confirmed return the card and controls are already valid.
      // Keep the decoder laid out while it seeks, without claiming a frame.
      const returning = (memberHome || guestReload) && movingReload && row.isPublic === true &&
        state.revision && saved?.video === row.feedVideoUrl && saved.photos === false &&
        (saved.account ?? null) === owner && owner === account() && allowed() && navigator.onLine &&
        panel.contains(player) && !player.error;
      panel.hidden = waitingForColdFrame(player) || !!player.dataset.homeDecoding ||
        (!ready && !returning && player !== visiblePlayer);
      if (upload && panel.contains(player)) {
        panel.hidden = !!player.dataset.homeDecoding && !(img.src === upload && img.complete && img.naturalWidth);
        showReloadFrame(panel,img,row,saved,upload);
      } else if (!directHomeReload && returning && matchingFrame(row,saved)) {
        showReloadFrame(panel,img,row,saved);
      }
      if (ready) revealFeed(panel, player);
      return;
    }
    delete host.dataset.coldGuestVideo;
    takeHomeClip(null);
    let outgoingVideo;
    if (!row.feedVideoUrl) releasePlayer(true);
    else if (!state.pendingPhotoClip || playerFor(row.id, row.feedVideoUrl)) {
      const prepared = preparePlayer(row);
      if (panel.contains(prepared)) {
        outgoingVideo = prepared;
        // Flutter may mount its video slot before its media-choice callback.
        // This decoded frame still belongs to the cover until the photo replaces it.
        prepared.dataset.awaitingPhoto = '';
      }
      if (outgoingVideo || !prepared.isConnected) prepared.pause();
    }
    img.hidden = false;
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
    if (restoringPhoto && (!reloadPhoto.source || reloadPhoto.decoding)) {
      img.hidden = !!outgoingVideo;
      panel.hidden = !outgoingVideo;
      return;
    }
    const source = (samePhoto && img.getAttribute('src')) || (restoringPhoto && reloadPhoto.source) ||
      (fullHero && (gallery.get(photo)?.objectUrl || (photo === poster && localPoster) || photo)) ||
      galleryPreview(photo) ||
      (photo === url && preview) || (photo === poster && localPoster) ||
      ((scope || !owner || photo !== url) && photo);
    // A photo tap can overtake the local clip lookup. Keep its outgoing
    // frame until the selected photo is available in this same card.
    if (source && choice === 'photos' && img.dataset.videoFrame === 'reload' &&
        matchingFrame(row,saved) && img.src === saved.frame && !outgoingVideo) {
      if (earlyImage?.getAttribute('src') !== source) {
        const next = earlyImage = new Image();
        next.alt = '';
        next.decoding = 'sync';
        next.onload = () => { if (next === earlyImage && foreground()) redraw(); };
        next.onerror = () => { if (next === earlyImage) earlyImage = null; };
        next.src = source;
      }
      if (!earlyImage.complete || !earlyImage.naturalWidth) return;
    }
    delete img.dataset.videoFrame;
    if (earlyImage && earlyImage.getAttribute('src') === source && earlyImage !== img) {
      earlyImage.onload = null;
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
  const ranged = new WeakSet();
  let previewContext;
  function updatePreviews() {
    if (!foreground() || !window.hauauHeroMedia?.localRanges?.()) return;
    const row = state?.active?.page.items.find(item => item.id === state.selected);
    if (row?.isPublic === true && (memberHome || guestDirectory() || guestLanding())) {
      watchClip(row.id,row.feedVideoUrl || null,state.version);
    }
  }
  function watchClip(id, url, version, preview, returning, prefix) {
    if (!foreground() || (wheelPreview?.watching && !preview)) return;
    mediaOwner = 'guest/' + scope + '/' + version + '/' + id;
    const row = state.active?.page.items.find(item => item.id === id);
    const saved = restoredMedia(row);
    // A guest reloading in photo mode also needs a seekable video response.
    const resuming = !!url && ((saved?.video === url && saved.seconds > 0) ||
      (guestReload && saved?.photos === true && saved.pausedClip?.url === url && saved.pausedClip.seconds > 0));
    const cached = row?.isPublic === true && row.feedVideoUrl === url && state.revision &&
      state.selected === id && owner === account() && allowed() ? state.clipBytes : returning ?? null;
    const upcoming = (memberHome || guestDirectory() || guestLanding()) && state.revision &&
      row?.isPublic === true && (state.selected === id || preview) && owner === account() && allowed() &&
      navigator.onLine && (window.hauauHeroMedia?.localRanges?.() || (firefoxGuest && guestDirectory()))
      ? neighborRows(id,state.active).filter(publicClip).map(next=>next.feedVideoUrl) : undefined;
    const served = window.hauauHeroMedia?.watch(mediaOwner, url, blob => {
      const message = {type:'clipBytes', version, id, url, blob};
      if (preview) {
        // The worker accepts bytes only for the selected public card.
        // Never select on a speculative gesture or persist a cancelled one.
        if (wheelPreview === preview) { preview.bytes = message; return; }
        if (preview.committed) commitWheelPreview(preview,message);
        return;
      }
      port?.postMessage(message);
    }, !!(scope || backToFeed || guestReload || coldGuest) && resuming,
      !!scope && previousClip?.revision === state.revision && previousClip.url === url,
      movingReload && resuming, cached, upcoming, previewContext, prefix);
    if (preview) return;
    if (served) ranged.add(state);
    else ranged.delete(state);
  }
  function disconnect(returningFromShare = false) {
    finishHomeReload();
    guestWheel = null;
    cancelGuestReturn();
    finishWheelPreview();
    closeRailViewer();
    pendingPlayer?.stop();
    if (loginFeed && memberLogin()) api.LoginClips?.(loginFeed,true);
    releaseLoginVideos(pendingLogin);
    pendingLogin = null;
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
    pruneHomePhotos();
    earlyRailImage = earlyImage = null;
    nextPage = null;
    closeFeedConnection(returningFromShare);
    for (const url of gallery.keys()) dropPhoto(url);
    galleryThumb = null;
    clearReloadPhoto();
    clearPoster();
    state = media = selectedByFlutter = visibleGuest = null;
    redraw();
  }
  function closeFeedConnection(returningFromShare) {
    for (const wait of requests.values()) wait.reject(Error('Guest visit ended'));
    requests.clear();
    clearTimeout(startupTimer);
    clearTimeout(connectionTimer);
    connectionTimer = null;
    if (port) {
      port.onmessage = port.onmessageerror = null;
      try { port.postMessage({type:'close', returningFromShare, abandon:failed || owner !== account()}); } catch (_) {}
      port.close();
    }
    if (worker) {
      worker.onerror = null;
      // Only a dedicated worker belongs to this document.
      worker.terminate?.();
    }
    port = worker = null;
  }
  function fallback() {
    if (foreground()) {
      window.hauauHeroMedia?.reveal();
      const host = shell();
      if (host) delete host.dataset.guestOpening;
    }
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
      // BFCache can resume a navigation before Flutter has subscribed.
      // Revalidate the checkpoint just as on a history navigation.
      const restoreVisit = scope || restoring || interruptedGuestStart;
      let saved, name, prepared;
      try {
        saved = restoreVisit ? avatarPlayback.read(binding,scope,account()) : undefined;
        if (scope || guestReload) {
          const intent = JSON.parse(sessionStorage.getItem(key+'.mediaClick') || 'null');
          sessionStorage.removeItem(key+'.mediaClick');
          if (navType === 'reload' && intent && Date.now() >= intent.at && Date.now()-intent.at < 5000) reloadIntent = intent;
        }
        const previousRow = (scope || guestReload) && saved?.active?.page?.items?.find(row =>
          row.id === (!scope || memberHome ? saved.selected : scope));
        if (previousRow?.feedVideoUrl && saved.revision) {
          previousClip = {id:previousRow.id, url:previousRow.feedVideoUrl, revision:saved.revision};
        }
        resume = saved?.media;
        if ((scope || resume?.frame) && resume?.account !== account()) resume = null;
        movingReload = reloadEntry || !!(homeNavigation && foreground() && owner && owner === account() &&
          !window.privateHomeAvatar?.() && publicClip(previousRow) && saved.revision &&
          resume?.id === saved.selected && resume.revision === saved.revision &&
          resume.photos === false && resume.video === previousRow.feedVideoUrl);
        if (homeNavigation && movingReload && !resume?.frame && !uploadPoster(previousRow) && previousRow?.mediaVersion) {
          posterChannel?.postMessage({request:true,account:owner,id:resume.id,revision:resume.revision,video:resume.video});
        }
        // A saved still cannot confirm that the decoder reached the playhead.
        if ((!scope || directHomeReload || (memberHome && nativeSafari && !safariHome)) && resume?.frame) {
          resume = {...resume,frame:undefined};
        }
        if (resume?.frame) {
          // Older releases stored a JPEG and its public row together, before
          // the frame had an explicit schema. Decode offscreen only. The live
          // directory must still confirm the same edition before presentation.
          const sameBuild = resume.build === binding.build;
          const compatible = sameBuild || (typeof resume.frame === 'string' && resume.frame.length <= frameLimit(resume) &&
            /^release-\d+$/.test(resume.build) && /^release-\d+$/.test(binding.build) &&
            /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(resume.frame));
          if (compatible && previousRow && resume.frameVersion === undefined && resume.frameEpoch === undefined) {
            resume = {...resume,...frameIdentity(previousRow)};
          }
          if (!compatible || saved.selected !== resume.id || !matchingFrame(previousRow,resume,saved.revision)) {
            resume = {...resume,frame:undefined};
          }
        }
        thumb = saved?.thumb;
        const neighbors = saved?.neighborPortraits;
        if (neighbors) delete saved.neighborPortraits;
        if (memberHome && movingReload && webKitFrame() && owner && neighbors?.build === binding.build &&
            Array.isArray(neighbors.items)) {
          for (const entry of neighbors.items.slice(0,feedHeroCardCount-1)) {
            if (smallPortrait(entry) && entry.login === owner && entry.revision === saved.revision &&
                entry.id !== previousRow?.id) homePortraits.set(entry.id,entry);
          }
        }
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
        const videoFrame = movingReload && matchingFrame(previousRow,resume,saved?.revision);
        const early = videoFrame ? resume.frame : !resume?.video && (resume?.photos && galleryThumb && galleryThumb.url === resume.photo &&
          galleryThumb.id === resume.id && galleryThumb.revision === resume.revision && galleryThumb.frame ||
          (!resume?.photo || resume.photo === thumb?.url) && thumb?.frame);
        const cachedPhoto = movingReload && previousRow?.isPublic && resume?.photos &&
          resume.id === previousRow.id && resume.revision === saved.revision &&
          (previousRow.imageUrls?.includes(resume.photo) || previousRow.avatarImageUrl === resume.photo)
          ? resume.photo : null;
        if (avatarRoute() && cachedPhoto) {
          const entry = reloadPhoto = (prepareHome &&
            window.hauauHeroMedia?.takeHomePhoto?.(owner,previousRow.id,saved.revision,cachedPhoto)) ||
            avatarPlayback.preparePhoto(previousRow.id,saved.revision,cachedPhoto,macHomeReload);
          const adopt = () => {
            if (reloadPhoto !== entry) return;
            entry.onReady = null;
            if (macHomeReload && (!owner || owner !== account() || !allowed() ||
                window.privateHomeAvatar?.())) return clearReloadPhoto();
            earlyImage = entry.image;
            entry.image = null;
            redraw();
          };
          if (entry.image) adopt();
          else entry.onReady = adopt;
        } else if ((videoFrame || !memberHome) && avatarRoute() && isFrame(early)) {
          earlyImage = new Image();
          earlyImage.alt = '';
          earlyImage.decoding = 'sync';
          earlyImage.src = early;
          const image = earlyImage;
          image.decode().catch(() => {
            if (!videoFrame || resume?.frame !== early || image.naturalWidth) return;
            if (earlyImage === image) earlyImage = null;
            resume = {...resume,frame:undefined};
            if (reloadPlayer?.poster === early) reloadPlayer.removeAttribute('poster');
            if (image.dataset.videoFrame === 'reload' && image.src === early) {
              image.hidden = true;
              image.onload = null;
              delete image.dataset.videoFrame;
            }
          });
        }
        const tabKey = key + '.tab' + (memberHome ? '.' + homeWorkerProtocol + '.' + owner : !scope ? '.public' : '');
        if (memberHome && loginFeed && !saved) {
          prepared = loginFeed;
          visits.get('')?.LoginClips(prepared,true);
          loginFeed = null;
          clearTimeout(prepared.timer);
        } else if (memberHome && loginFeed) discardLoginFeed();
        name = prepared?.name || sessionStorage.getItem(tabKey) || crypto.randomUUID();
        sessionStorage.setItem(tabKey, name);
        if (scope) sessionStorage.removeItem(key+'.upgradeWorker');
      } catch (_) {}
      const script = workerUrl(scope);
      // Restore the selection, but validate it through this release's worker.
      pendingLogin = prepared;
      let firstLoginVideo = !!prepared;
      function receive({data}) {
        if (data.type === 'opening') {
          // The port is responsive. Do not start a second directory read
          // just because the first network response takes more than 700 ms.
          if (coldHome && !state?.active) {
            clearTimeout(startupTimer);
            startupTimer = setTimeout(fallback, 2500);
          }
          return;
        }
        if (data.preparingLogin) return;
        if (data.type === 'guestReturnClip') {
          const guestReturn = returns.get(data.id);
          if (!guestReturn || wheelPreview?.video === guestReturn.entry.video || guestReturn.blob || guestReturn.miss ||
              !Object.keys(guestReturn.data).every(key => key === 'windowIds' || guestReturn.data[key] === data[key])) return;
          // A fast swipe can interrupt the first clip's cache write. Only on
          // a confirmed miss, let the existing range handler warm its prefix.
          if (data.miss === true && !data.blob && guestReturn.context === previewContext &&
              matchesGuestReturn(guestReturn.data,guestReturn.entry)) {
            guestReturn.miss = true;
            if (!window.hauauHeroMedia?.preview?.(data.url)) return;
            // Let the same element decode after its starting range is local.
            const version = safariHome && homeRow(data.id)?.mediaVersion;
            const cached = version ? data.prefix : undefined;
            const save = safariHome ? prefix => {
              if (guestReturn.context !== previewContext || returns.get(data.id) !== guestReturn ||
                  !matchesGuestReturn(guestReturn.data,guestReturn.entry) ||
                  homeRow(data.id)?.mediaVersion !== version || !prefix?.bytes) return;
              if (version && (!cached || (cached.seconds !== 5 && prefix.seconds === 5))) {
                port.postMessage({...guestReturn.data,type:'guestReturnPrefix',prefix});
              }
              if (prefix.seconds === 5 || prefix.bytes.size === prefix.total) primeHomeVideo(data.id,guestReturn);
            } : undefined;
            const position = guestPositions.get(data.id);
            const start = position && sameGuestClip(homeRow(data.id),position) ? position.seconds : 0;
            window.hauauHeroMedia.warmPrefix?.(data.url,previewContext,cached,save,start);
            return;
          }
          if (!(data.blob instanceof Blob) || !data.blob.type.startsWith('video/')) return;
          const hit = {...guestReturn,blob:data.blob,until:data.until};
          if (usableGuestReturn(hit)) {
            returns.set(data.id,hit);
            if (safariGuest()) window.hauauHeroMedia?.guestNeighbor?.(data.url,previewContext,data.blob,data.until);
            if (safariHome && hit.entry.video.preload === 'none') {
              window.hauauHeroMedia?.homeNeighbor?.(data.url,previewContext,data.blob,data.until,() => {
                if (usableGuestReturn(hit)) primeHomeVideo(data.id,hit);
              });
            }
          }
          return;
        }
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
              updatePreviews();
              preloadNeighbors();
            }
            wait.resolve(JSON.stringify(data.page));
          }
          return;
        }
        // A warm worker can finish startup from memory and send the pending
        // hint only on a later swipe back. Never regress an interactive page.
        if (data.pendingVideoClip && state?.active && !state.pendingVideoClip &&
            state.version === data.version && state.revision === data.revision) return;
        if (data.active && !data.pendingPhotoClip && !data.pendingVideoClip) clearTimeout(startupTimer);
        const hadResult = !!state?.active;
        // If the form won the race, the hidden landing has no existing
        // card to update. On cancel use only its latest confirmed page.
        if (!scope && loginFeed) loginFeed.resumeGuest = null;
        if (!hadResult && guestLanding() && (loginFeed?.videos.size || loginFeed?.photos?.size)) {
          const feed = loginFeed, activePort = port;
          feed.resumeGuest = data.active ? () => {
            if (port !== activePort || !guestLanding() || !allowed() || !navigator.onLine || state?.active) return;
            adoptLoginVideos(feed,data);
            activePort.onmessage({data});
          } : null;
          if (data.active) return;
        }
        const loginConfirmed = firstLoginVideo && !hadResult && !!data.active;
        if (pendingLogin && (data.active || data.revision !== (pendingLogin.state?.revision ?? pendingLogin.guestRevision) ||
            (pendingLogin.state && data.version !== pendingLogin.state.version))) {
          adoptLoginVideos(pendingLogin,data);
          pendingLogin = null;
        }
        for (const row of data.active?.page.items || []) {
          if (row.feedVideoUrl && !publicClip(row)) {
            row.feedVideoUrl = null;
            row.hasFeedVideo = false;
          }
        }
        if (!hadResult && data.active && data.localCounts) {
          console.debug('Hauau Gast-Feed', JSON.stringify(data.localCounts));
        }
        const changed = state?.version !== data.version || state?.revision !== data.revision;
        // A previous selection may already have been in transit when Flutter
        // moved back. Never let it pause the current player or replace its checkpoint.
        if (changed || !data.active || owner !== account() || !allowed()) selectedByFlutter = visibleGuest = null;
        if (selectedByFlutter && selectedByFlutter !== data.selected &&
            homeRow(selectedByFlutter)?.isPublic === true) return;
        if (state?.revision && (changed || !data.active)) {
          finishWheelPreview();
          discardFeedUpcoming(api,state.revision);
        }
        if (state && (changed || state.selected !== data.selected) && earlyImage) {
          earlyImage.onload = earlyImage.onerror = null;
          earlyImage = null;
        }
        if (reloadPhoto && (!data.active || data.revision !== reloadPhoto.revision || data.selected !== reloadPhoto.id)) {
          clearReloadPhoto();
        }
        if (changed || state?.revision !== data.revision || (!memberHome && state?.selected !== data.selected)) {
          for (const url of gallery.keys()) dropPhoto(url);
        }
        if (changed) {
          // A worker's version counter can restart on reconnect. Keep the
          // registration local to this visit and this confirmed revision.
          previewContext = crypto.randomUUID();
          // A request from the invalidated directory cannot complete the
          // next edition. Release Flutter's pending page read immediately.
          for (const [request,wait] of requests) {
            if (wait.version === undefined || wait.version === data.version) continue;
            requests.delete(request);
            wait.reject(Error('Directory changed'));
          }
          releasePlayer();
          clearRecentVideos();
          if (state) {
            clearPreparedNeighbors();
            nextPage = null;
          }
        }
        if (changed || (data.photo && data.photo !== poster)) clearPoster();
        if (data.photo && !localPoster) {
          poster = data.photo;
          localPoster = data.blob ? URL.createObjectURL(data.blob) : data.photo;
        }
        if (!changed && (guestDirectory() || activeSafariHome()) && keepSwipeTime()) {
          // A per-card publication can change after Select but before its
          // reply, even with an unchanged directory version and Storage URL.
          for (const row of data.active?.page.items || []) {
            const prior = homeRow(row.id);
            if (!publicClip(prior) || (row.isPublic === true && row.hasFeedVideo &&
                (!('feedVideoUrl' in row) || row.feedVideoUrl === prior.feedVideoUrl) &&
                prior.mediaVersion === row.mediaVersion &&
                (prior.publicationEpoch ?? 0) === (row.publicationEpoch ?? 0))) continue;
            if (wheelPreview?.video.dataset.avatar === row.id) finishWheelPreview();
            guestPositions.delete(row.id);
            if (visibleGuest === row.id) visibleGuest = null;
            if (resume?.id === row.id) resume = null;
            if (reloadPlayer?.dataset.avatar === row.id) releasePlayer();
            for (const pool of [recentVideos,preparedNeighbors]) {
              const stale = pool.get(row.id);
              if (!stale) continue;
              pool.delete(row.id);
              discardVideo(stale);
            }
            const key = upcomingKey(row.id,prior.feedVideoUrl);
            const stale = upcomingVideos.get(key);
            if (stale?.visit === api) {
              clearTimeout(stale.retire);
              upcomingVideos.delete(key);
              discardVideo(stale.video);
            }
            previewContext = crypto.randomUUID();
            if (row.id === data.selected) data.clipBytes = data.clipObjectUrl = data.clipPrefix = null;
          }
        }
        const openingPrefix = data.clipPrefix;
        delete data.clipPrefix;
        state = data;
        if (!hadResult && guestReload && guestDirectory() && keepSwipeTime() &&
            saved?.account === null && saved.revision && saved.revision === data.revision &&
            Array.isArray(saved.guestClocks) && Array.isArray(saved.active?.page?.items)) {
          for (const hint of saved.guestClocks.slice(-feedHeroCardCount)) {
            if (!Number.isFinite(hint?.seconds) || hint.seconds <= 0 || hint.id === data.selected) continue;
            const prior = saved.active.page.items.find(row => row?.id === hint.id);
            if (!publicClip(prior)) continue;
            const clock = {id:hint.id,seconds:hint.seconds,account:null,revision:saved.revision,
              video:prior.feedVideoUrl,swipeVersion:prior.mediaVersion,swipeEpoch:prior.publicationEpoch ?? 0};
            const fresh = data.active?.page.items.find(row => row.id === hint.id);
            if (sameGuestClip(fresh,clock)) guestPositions.set(hint.id,clock);
          }
        }
        for (const [id,pending] of returns) {
          // A → B keeps the already confirmed C. Check its URL, epoch,
          // decoder, account and revision against the newly selected page.
          if (safariHome && pending.context === previewContext && (pending.blob || pending.primed) &&
              pending.data.selected !== data.selected) {
            const source = homeRow(data.selected);
            Object.assign(pending.data,{selected:data.selected,source:source?.feedVideoUrl,
              sourceEpoch:source?.publicationEpoch ?? 0,windowIds:publicWindowIds(data.selected)});
          }
          if (!matchesGuestReturn(pending.data,pending.entry) ||
              (pending.blob && !usableGuestReturn(pending))) cancelGuestReturn(id);
        }
        const selected = data.active?.page.items.find(row => row.id === data.selected);
        if (memberHome && data.active && !data.pendingVideoClip) window.hauauHeroMedia?.homeConfirmed?.();
        if (data.pendingVideoClip) {
          redraw();
          return;
        }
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
        const guestCard = selected && guestDirectory() && !shell();
        const guestVideo = guestCard && selected.isPublic === true && selected.feedVideoUrl && resumeVideo(selected);
        if (guestCard && !guestVideo && reloadPlayer?.dataset.avatar !== selected.id) releasePlayer(true);
        if (selected?.feedVideoUrl && foreground() && (scope || guestLanding() || avatarRoute())) {
          const prefix = safariHome && publicClip(selected) && selected.mediaVersion &&
            data.revision && owner === account() && allowed() && navigator.onLine &&
            resumeVideo(selected) ? openingPrefix : undefined;
          watchClip(selected.id, selected.feedVideoUrl, data.version, undefined, undefined, prefix);
          if ((movingReload && resumeVideo(selected)) ||
              guestVideo ||
              (scope && !data.pendingPhotoClip && selectedId() === selected.id && !shell()) || guestLanding()) {
            const player = preparePlayer(selected);
            if (firstLoginVideo && !shell()) {
              // This player has no visible startup cover. Flutter must attach
              // it to its laid-out Home slot before starting playback.
              player.dataset.homeLoginVideo = 'true';
              firstLoginVideo = false;
            }
          }
        } else if (selected?.isPublic === true && foreground() && (memberHome || guestDirectory() || guestLanding()) &&
            window.hauauHeroMedia?.localRanges?.()) {
          updatePreviews();
        } else if (prepareHome && foreground() && selected?.isPublic === true && !selected.hasFeedVideo &&
            !selected.feedVideoUrl && data.revision && owner === account() && !window.privateHomeAvatar?.()) {
          watchClip(selected.id,null,data.version);
        } else if (mediaOwner) {
          window.hauauHeroMedia?.watch(mediaOwner, null);
          mediaOwner = null;
        }
        preloadNeighbors(loginConfirmed);
        probeHomeNeighbors();
        if (thumb && thumb.revision !== data.revision) thumb = null;
        if (data.blob && (thumb?.url !== poster || thumb?.revision !== data.revision)) {
          prepareThumb(data.blob, poster, data.revision);
        }
        remember(resume);
        updateGuestPortrait();
        redraw();
        // The cover can paint the confirmed photo now. Hand Flutter the
        // row once it can also adopt the paused decoder, just as on video.
        if (data.pendingPhotoClip) return;
        if (data.active || (changed && hadResult)) {
          for (const [fn, seen] of listeners) {
            if (seen === data.version) continue;
            listeners.set(fn, data.version);
            fn('revision');
          }
        }
      }
      const reloadClip = restoreVisit && resume?.video ? {id:resume.id, url:resume.video} : null;
      if (reloadClip && movingReload && ((earlyImage && earlyImage.src === resume.frame) ||
          (homeNavigation && posterChannel && resume.photos === false))) {
        reloadClip.frameRevision = resume.revision;
      }
      const coldHome = memberHome && !saved?.active && !prepared?.state?.active &&
        !window.privateHomeAvatar?.();
      // Session images are only drawn in this document. Never clone them
      // into the worker along with the directory and playback position.
      const checkpoint = avatarPlayback.workerCheckpoint(saved);
      const rail = memberHome && reloadClip && resume.photos === false && resume.id === saved?.selected
        ? portraitHint(homePortraits.get(resume.id)) : null;
      const opening = {type:'open', binding, account:owner, saved:checkpoint, reloadClip, coldHome,
        coldExplore:!scope && !owner && avatarRoute() && !saved?.active && usesNativeResume(),
        homeReload:memberHome && (movingReload || (homeNavigation && coldHome)),
        photoAvatar:(scope || !owner) && resume?.photos === true ? resume.id : null, explore:avatarRoute() || scope === warmFavorite,
        portraitCached:rail || ((guestReload || memberHome) && isFrame(thumb?.frame) ? {url:thumb.url, revision:thumb.revision} : null)};
      if (prepareReload && guestReload && !owner && reloadClip) avatarPlayback.takeReloadTicket(project,opening);
      if (prepareHome && reloadEntry && (reloadClip || opening.photoAvatar) && owner && !window.privateHomeAvatar?.()) {
        try {
          const ticket = sessionStorage.getItem(key+'.reload');
          sessionStorage.removeItem(key+'.reload');
          if (ticket) Object.assign(opening,{ticket,navigationStart:performance.timeOrigin});
        } catch (_) { /* Continue with the normal row check. */ }
      }
      function canRetry() {
        return !state && !requests.size && movingReload && avatarRoute() && saved?.revision &&
          saved.until > Date.now() && saved.account === owner &&
          saved.active?.page?.items?.some(row => row.id === saved.selected && row.isPublic === true) &&
          owner === account() && allowed() && navigator.onLine && !window.privateHomeAvatar?.();
      }
      function attach(connection, retry) {
        ({worker,port} = connection);
        const current = port;
        // A broken shared port used to drop the checkpoint and force a live
        // Flutter page read. Reuse the existing dedicated-worker path once,
        // only before the first response and never for a permission denial.
        function startupFailed() {
          if (current !== port) return;
          clearTimeout(connectionTimer);
          connectionTimer = null;
          if (!retry || !canRetry()) return fallback();
          worker.onerror = current.onmessage = current.onmessageerror = null;
          try { current.postMessage({type:'close',abandon:true}); } catch (_) {}
          current.close();
          try { attach(connectWorker(script,null,true),false); }
          catch (_) { fallback(); }
        }
        worker.onerror = current.onmessageerror = startupFailed;
        current.onmessage = event => {
          if (current !== port) return;
          if (event.data.type === 'pong') {
            if (connectionTimer == null) return;
            clearTimeout(connectionTimer);
            connectionTimer = null;
            if (!canRetry()) return fallback();
            if (warmHomeClip && foreground()) {
              if (!window.hauauHeroMedia?.localRanges?.() &&
                  event.data.decoderUrl === warmHomeClip.objectUrl) {
                if (!warmHomeClip.video.src) {
                  if (macHomeReload || (guestReload && usesNativeResume())) {
                    if (macHomeReload) warmHomeClip.startSeconds = warmHomeClip.seconds;
                    avatarPlayback.startGuestClip(warmHomeClip.video,event.data.decoderUrl,warmHomeClip.seconds);
                  } else warmHomeClip.video.src = event.data.decoderUrl;
                }
              }
              else takeHomeClip(null);
            }
            if (!event.data.opened) {
              try { current.postMessage(opening); } catch (_) { startupFailed(); }
            }
            return;
          }
          if (event.data.type === 'fallback' && event.data.startup) return startupFailed();
          receive(event);
        };
        try {
          if (connection.primed) {
            connectionTimer = setTimeout(startupFailed,300);
            current.start();
            if (connection.video) {
              const video = connection.video;
              connection.video = null;
              if (canRetry() && !preparedNeighbors.has(video.dataset.avatar)) {
                preparedNeighbors.set(video.dataset.avatar,video);
              } else discardVideo(video);
            }
            if (connection.ack) current.onmessage(connection.ack);
            for (const event of connection.queued) {
              if (current !== port) break;
              current.onmessage(event);
            }
            connection.queued.length = 0;
            return;
          }
          current.start();
          // A port can outlive its worker without ever reporting an error.
          // Keep the connection deadline separate from the directory request.
          if (retry && canRetry()) {
            connectionTimer = setTimeout(startupFailed,300);
            // Let the live worker begin confirmation in the same round trip.
            // Expired or legacy handshakes still wait for the explicit open.
            const resumeHome = memberHome && reloadClip && resume.photos === false &&
              reloadClip.id === saved.selected && resume.revision === saved.revision;
            const resumePhoto = prepareHome && !reloadClip && opening.photoAvatar === saved.selected &&
              reloadPhoto && avatarPlayback.matchesHomePhoto(scope,owner,saved);
            current.postMessage({type:'ping', project, account:owner, revision:saved.revision,
              id:reloadClip?.id, url:reloadClip?.url, decoderUrl:resume?.decoderUrl,
              ...((resumeHome || resumePhoto) && {opening, openBefore:Date.now()+250})});
          } else current.postMessage(opening);
        } catch (_) { startupFailed(); }
      }
      let shared = !prepared && typeof SharedWorker === 'function';
      let connection;
      try {
        const primed = avatarPlayback.takeGuest(guestReload && canRetry() ? script : null,name,saved);
        if (primed?.dedicated) shared = false;
        connection = prepared || primed || connectWorker(script,name || crypto.randomUUID());
      } catch (error) {
        if (!shared || (!canRetry() && !opening.coldExplore)) throw error;
        shared = false;
        connection = connectWorker(script,null,true);
      }
      attach(connection,shared);
      if (failed) return false;
      // With no Home card to restore, Flutter can read the live public directory
      // itself if the browser worker stalls on its first server subscription.
      if (!state?.active || state.pendingPhotoClip || state.pendingVideoClip) {
        startupTimer = setTimeout(fallback, coldHome ? 700 : 9000);
      }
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
    const choice = selectedByFlutter && homeRow(selectedByFlutter);
    const selected = choice?.isPublic === true && choice.feedVideoUrl === url && owner === account()
      ? choice.id : state?.selected;
    const expected = guestReload || favoriteCover ? playerFor(selected, url) : null;
    if (pendingPlayer?.url === url && pendingPlayer.selected === selected &&
        pendingPlayer.expected === expected && pendingPlayer.host === host) {
      // Flutter can replace the card while the same decoder is waiting.
      pendingPlayer.done = done;
      return;
    }
    pendingPlayer?.stop();
    let player, frameId, onFrame, layout, paintId, retryGuest, surface;
    const observer = new MutationObserver(attach);
    function detach() {
      layout?.disconnect();
      layout = null;
      if (frameId != null) player?.cancelVideoFrameCallback?.(frameId);
      if (paintId != null) cancelAnimationFrame(paintId);
      paintId = null;
      if (retryGuest) player?.removeEventListener('timeupdate',retryGuest);
      retryGuest = null;
      for (const event of ['playing','seeked','loadeddata']) player?.removeEventListener(event,onFrame);
      player = frameId = onFrame = null;
    }
    function stop() {
      observer.disconnect();
      document.removeEventListener('playing', attach, true);
      detach();
      pendingPlayer = null;
    }
    function presented() {
      if (!host.isConnected) { stop(); return; }
      if (host.dataset.mediaChoice === 'photos' || player.dataset.awaitingPhoto !== undefined) {
        stop();
        return;
      }
      if (!player.isConnected || host.contains(player) || !hasSize(player)) {
        detach();
        attach();
        return;
      }
      // The decoded start frame may still be queued after the native seek.
      // Flutter must not retire the cover before the same frame is visible.
      if (player.dataset.guestSeeking || player.seeking || player.paused || player.readyState < 2 ||
          (surface && !homeFrameReady(player,surface))) {
        if (player.requestVideoFrameCallback) frameId = player.requestVideoFrameCallback(onFrame);
        return;
      }
      if (safariHome) {
        const row = homeRow(selected);
        if (row?.mediaVersion && publicClip(row) &&
            playerFor(row.id,row.feedVideoUrl) === player) rememberPlayingFrame(row,player,true);
      }
      retainOutgoing(player);
      const finish = pendingPlayer.done;
      stop();
      if (movingReload) window.hauauHeroMedia?.reveal();
      finish();
    }
    function hasSize(video) {
      const rect = video.getBoundingClientRect();
      return rect.width && rect.height;
    }
    function attach() {
      if (pendingPlayer?.stop !== stop) return;
      if (!host.isConnected) { stop(); return; }
      if (player?.isConnected && !player.paused && hasSize(player) && !host.contains(player)) return;
      const candidates = [...document.querySelectorAll('video')].filter(v =>
        v.isConnected && !host.contains(v) && (!expected || v === expected) &&
        (!selected || !v.dataset.avatar || v.dataset.avatar === selected) &&
        (v.dataset.source === url || v.currentSrc === url || v.src === url));
      const visible = candidates.filter(hasSize);
      const next = visible.find(v => !v.paused && !v.seeking && v.readyState >= 2) ||
        visible.find(v => !v.paused) || visible[0];
      if (next && next === player) return;
      detach();
      player = next;
      if (!player) {
        // Flutter can finish sizing an existing slot without adding any nodes.
        if (candidates.length) {
          layout = new ResizeObserver(entries => {
            if (!entries.some(entry => hasSize(entry.target))) return;
            if (!safariHome) return attach();
            requestAnimationFrame(() => {
              if (layout && entries.some(entry => hasSize(entry.target))) attach();
            });
          });
          for (const candidate of candidates) layout.observe(candidate);
        }
        return;
      }
      const current = player;
      surface = (safariHome || macHomeReload) && movingReload && player.requestVideoFrameCallback ? {} : null;
      // moveBefore can preserve playback without a new playing event.
      onFrame = () => { if (player === current) presented(); };
      if (player.requestVideoFrameCallback) {
        frameId = player.requestVideoFrameCallback(onFrame);
        if ((guestReload && safariGuest()) || surface) {
          // A slot move can strand a one-shot callback on the old surface.
          // Re-arm on progress. Only an actual frame can finish the handoff.
          let armed = performance.now();
          retryGuest = () => {
            if (player !== current || current.paused || current.seeking || current.readyState < 2 ||
                current.dataset.guestSeeking || performance.now() - armed < 250) return;
            armed = performance.now();
            current.cancelVideoFrameCallback?.(frameId);
            frameId = current.requestVideoFrameCallback(onFrame);
          };
          current.addEventListener('timeupdate',retryGuest);
        }
      } else {
        onFrame = () => {
          if (player !== current || paintId != null) return;
          paintId = requestAnimationFrame(() => {
            paintId = null;
            if (player === current) presented();
          });
        };
        for (const event of ['playing','seeked','loadeddata']) player.addEventListener(event,onFrame);
        onFrame();
      }
    }
    pendingPlayer = {url, expected, selected, host, done, stop};
    document.addEventListener('playing', attach, true);
    observer.observe(document.body, {subtree:true, childList:true});
    attach();
  };
  api.Media = (id, photo, video, photos) => {
    if (typeof photos !== 'boolean') return;
    if (pendingHomeMedia?.settled && pendingHomeMedia.id === id &&
        (pendingHomeMedia.action === 'photos') !== photos) pendingHomeMedia = null;
    if (outgoing && (photos || outgoing.video.dataset.avatar !== id ||
        outgoing.video.dataset.source !== video)) dropOutgoing();
    media = {id, photo, video, photos};
    // A prepared neighbor can already be playing when Flutter reports its mode.
    if (!photos && !outgoing && reloadPlayer && !reloadPlayer.paused &&
        playerFor(id,video) === reloadPlayer) retainOutgoing(reloadPlayer);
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
  const pageReady = () => state?.active && !state.pendingPhotoClip && !state.pendingVideoClip;
  api.Initial = () => pageReady() ? JSON.stringify(state.active.page) : '';
  api.Selected = () => state?.selected || '';
  api.FavoritePortrait = url => favoritePortrait(url, true);
  function preparedHomePortrait(url) {
    if (!memberHome || !owner || !allowed() || !navigator.onLine) return;
    for (const entry of homePortraits.values()) {
      if (entry.url === url && homePortrait(homeRow(entry.id)) === entry) return entry.frame;
    }
  }
  api.Poster = (url, portraitOnly) => ((movingReload || memberHome || (!scope && !owner)) && portraitOnly && (preparedHomePortrait(url) || cachedPortrait(url) || galleryPreview(url))) ||
    (reloadPhoto && reloadPhoto.url === url && reloadPhoto.id === state?.selected &&
      reloadPhoto.revision === state?.revision && owner === account() && reloadPhoto.source) ||
    gallery.get(url)?.objectUrl || homeOriginal(url)?.source || (url === poster && localPoster) || url;
  api.Select = id => {
    if (outgoing && outgoing.video.dataset.avatar !== id) dropOutgoing();
    if ((!scope || memberHome) && resume && resume.id !== id) resume = null;
    // On a rapid A → B → A the last worker reply can still name A.
    const previous = selectedByFlutter ?? state?.selected;
    // A duplicate Select does not mean the private card has left the screen.
    if (previous === id && safariHome && visibleHomePage?.id === '' &&
        wheelPreview?.video.dataset.avatar === id) return;
    const preview = finishWheelPreview(id);
    if (previous === id) return;
    if (safariHome) {
      for (const [key,item] of returns) {
        if (key === id || (!item.blob && !item.primed)) cancelGuestReturn(key);
      }
    } else cancelGuestReturn();
    if (previous) guestPosition(previous,true);
    if (!resume && guestPositions.has(id)) resume = guestPosition(id,false) || null;
    if (pendingPlayer && pendingPlayer.selected !== id) pendingPlayer.stop();
    const row = homeRow(id);
    if (!preparedNeighbors.has(id) && owner === account() && row?.isPublic === true && row.feedVideoUrl) {
      const entry = upcomingVideos.get(upcomingKey(id,row.feedVideoUrl));
      if (entry?.visit === api && entry.revision === state.revision &&
          (entry.video.isConnected || ((guestDirectory() || (activeSafariHome() && preview?.video === entry.video)) &&
            publicClip(row) && resumeVideo(row) && foreground() && allowed() && navigator.onLine && port))) {
        // Selection can precede DOM attachment. The selected decoder
        // must outlive the neighbor lease until the worker confirms it.
        const video = takeUpcomingVideo(id,row.feedVideoUrl);
        if (video) preparedNeighbors.set(id,video);
      }
    }
    if (port) {
      const selection = {type:'select',id};
      if (memberHome && owner === memberLogin() && allowed() && navigator.onLine &&
          publicClip(row) && resumeVideo(row)) {
        const hint = portraitHint(homePortrait(row));
        if (hint) selection.portraitCached = hint;
      }
      port.postMessage(selection);
      selectedByFlutter = id;
      commitWheelPreview(preview);
    }
  };
  api.Clip = (id,url) => {
    const row = homeRow(id);
    if (memberHome || !state?.active || owner !== account() || !row || row.feedVideoUrl ||
        !publicClip({...row,feedVideoUrl:url})) return;
    if (id === state.selected) {
      watchClip(id, url, state.version);
      if (guestLanding()) {
        preparePlayer({...row, feedVideoUrl:url});
      }
    } else {
      row.feedVideoUrl = url;
      updatePreviews();
    }
    port?.postMessage({type:'clip',id,url,version:state.version});
  };
  api.Watch = (id, fn) => {
    if (id !== project) return null;
    // The guest root owns shared navigation handlers. Retry on the next
    // subscription without rebuilding that root or duplicating listeners.
    if (!scope && failed && !listeners.size && !port) failed = false;
    if (!open()) {
      // Flutter takes the fallback for this visit. A later visit may retry.
      if (failed && !listeners.size && scope && visits.get(scope) === api) {
        events.abort();
        visits.delete(scope);
      }
      return null;
    }
    listeners.set(fn, pageReady() ? state.version : 0);
    if (pageReady()) fn('revision');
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
    return row.feedVideoUrl === url;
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
        if (element.poster?.startsWith('data:')) element.removeAttribute('poster');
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
      const request = ++number;
      const timer = setTimeout(() => {
        if (requests.delete(request)) reject(Error('Guest page timed out'));
      }, 18000);
      requests.set(request,{cursor,version:state?.version,
        resolve(value) { clearTimeout(timer); resolve(value); },
        reject(error) { clearTimeout(timer); reject(error); }});
      try { port.postMessage({type:'read', cursor, request}); }
      catch (error) { clearTimeout(timer); requests.delete(request); reject(error); }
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
  function visiblePlayer(row) {
    const prepared = playerFor(row.id,row.feedVideoUrl);
    if ((scope && !memberHome && prepared) || prepared?.isConnected) return prepared;
    return [...document.querySelectorAll('video')].find(v =>
      (!v.dataset.avatar || v.dataset.avatar === row.id) &&
      (v.dataset.source === row.feedVideoUrl || v.currentSrc === row.feedVideoUrl || v.src === row.feedVideoUrl) &&
      v.getBoundingClientRect().height) || (memberHome ? prepared : null);
  }
  function saveVisibleMedia(leavingDocument = false) {
    // A second reload during the poster handoff must keep the actual page and playback position.
    if (safariHome && state?.pendingVideoClip) return;
    // Flutter can settle on a confirmed card before the worker replies.
    if (leavingDocument && guestDirectory() && state?.revision && allowed() && navigator.onLine) {
      const id = visibleGuest || selectedByFlutter;
      if (id && (id !== state.selected || (tracksGuestPage && media?.id !== id))) {
        const active = verifiedHomePage(id,state.active);
        const row = active?.page.items.find(item => item.id === id);
        const choice = media?.id === id ? media :
          tracksGuestPage && publicClip(row) && resumeVideo(row) ? {id,video:row.feedVideoUrl,photos:false} : null;
        if (row && choice && (choice.photos ? choice.photo && (choice.photo === row.avatarImageUrl || row.imageUrls?.includes(choice.photo)) :
            publicClip(row) && choice.video === row.feedVideoUrl)) {
          media = choice;
          if (id !== state.selected) {
            state = {...state,active,selected:id,clipObjectUrl:null,clipBytes:null};
            if (thumb?.url !== row.avatarImageUrl) thumb = null;
          }
        }
      }
    }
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
      {id:reloadPlayer.dataset.avatar, photos:false, video:reloadPlayer.dataset.source} : null);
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
          if (player?.readyState >= 2 && !player.dataset?.guestSeeking && !player.seeking &&
              Number.isFinite(player.currentTime)) saved.pausedClip = {url:row.feedVideoUrl,seconds:player.currentTime};
          else if (previous?.pausedClip?.url === row.feedVideoUrl) saved.pausedClip = previous.pausedClip;
          else if ((matchingFrame(row,previous) || ((guestReload || (memberHome && nativeSafari)) && previous?.video === row.feedVideoUrl)) &&
              Number.isFinite(previous.seconds) && previous.seconds >= 0) {
            saved.pausedClip = {url:row.feedVideoUrl,seconds:previous.seconds};
          }
        }
        if (saved.photos === false) saved.video ||= row.feedVideoUrl;
        if (row.feedVideoUrl && saved.video === row.feedVideoUrl) {
          if (tracksGuestPage && leavingDocument && !saved.photos && publicClip(row) &&
              (visibleGuest || selectedByFlutter) === row.id) saved.visibleEpoch = row.publicationEpoch ?? 0;
          const previous = restoredMedia(row);
          const element = visiblePlayer(row);
          const exiting = leavingDocument && !saved.photos && outgoing?.video === element &&
            outgoing?.exit && outgoing.exit.revision === state.revision &&
            outgoing.exit.epoch === (row.publicationEpoch ?? 0) && owner === account() && allowed() &&
            navigator.onLine && publicClip(row) && Date.now() - outgoing.exit.at < 1000 ? outgoing : null;
          if (element?.dataset?.guestSeeking && previous?.video === saved.video && previous.seconds > 0) {
            saved.seconds = previous.seconds;
          } else if (element?.readyState >= 2 && Number.isFinite(element.currentTime)) {
            saved.seconds = element.currentTime;
            if (!saved.photos && leavingDocument && !element.paused && !element.seeking &&
                Number.isFinite(element.duration) && element.duration > 0 && element.playbackRate > 0) {
              saved.decoderUrl = state.clipObjectUrl;
              saved.playingAt = Date.now();
              saved.duration = element.duration;
              saved.rate = element.playbackRate;
            }
          }
          else if (lastGuestTime.has(element)) saved.seconds = lastGuestTime.get(element);
          else if (previous?.video === saved.video) saved.seconds = previous.seconds;
          if (safariHome && saved.photos === false && matchingFrame(row,previous)) {
            Object.assign(saved,posterIdentity(row),{frame:previous.frame,frameEdge:previous.frameEdge});
          }
          if (memberHome && !nativeSafari && saved.photos === false) {
            let frame;
            if (exiting && outgoing === exiting && !element.seeking &&
                (element.readyState < 2 || Math.abs(saved.seconds - exiting.exit.seconds) <= .035)) {
              // Reuse the full-resolution canvas that kept WebKit's outgoing
              // layer visible. Its pixels survive a suspended video surface.
              try {
                const jpeg = exiting.frame.toDataURL('image/jpeg',.96);
                if (isFrame(jpeg) && jpeg.length <= frameLimit(frameIdentity(row))) {
                  frame = jpeg;
                  saved.seconds = exiting.exit.seconds;
                }
              } catch (_) { /* Retry from the decoder while it is still live. */ }
            }
            if (!frame && leavingDocument) frame = captureFrame(row,element);
            if (!frame && matchingFrame(row,previous) &&
                Math.abs(previous.seconds - saved.seconds) <= .035) frame = previous.frame;
            if (frame) {
              Object.assign(saved,{frame,frameSeconds:saved.seconds},frameIdentity(row));
            }
          }
        }
        resume = saved;
        remember(saved,leavingDocument);
      }
    }
  }
  // Changing a failed source also resets the pending play request. A hidden
  // startup panel cannot depend on the browser starting autoplay again.
  function resumeStartupPlayer(player) {
    if (document.hidden || !player?.paused || player !== reloadPlayer) return;
    const host = shell();
    if (!host || host.dataset.handoff !== undefined || host.dataset.mediaChoice === 'photos' ||
        !player.isConnected || player.dataset.awaitingPhoto !== undefined ||
        !host.querySelector('[data-guest-preview]')?.contains(player) || !api.CanResumePlayer(player)) return;
    player.play().catch(() => {});
  }
  if (scope || guestReload || coldGuest) document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      finishWheelPreview();
      if (scope) saveVisibleMedia();
      return;
    }
    probeHomeNeighbors();
    resumeStartupPlayer(reloadPlayer);
    if (!scope && avatarPlayback.desktopSafari) {
      if (!mediaOwner && state?.revision && guestDirectory()) updatePreviews();
    }
  }, {signal:events.signal});
  // A backing layer belongs only to the outgoing document.
  function dropOutgoing() {
    if (!outgoing) return;
    clearTimeout(outgoing.cancel);
    const {frame} = outgoing;
    outgoing = null;
    frame.remove();
    frame.width = frame.height = 0;
  }
  function retainOutgoing(video, refresh = false) {
    // Only the outgoing document keeps this backing layer. Never serialize
    // it for the next Safari document or use it to release the paint guard.
    if ((nativeSafari && !(safariHome && refresh)) || !memberHome || !webKitFrame()) return;
    const row = homeRow(selectedByFlutter || state?.selected);
    const preview = video?.closest('[data-guest-preview]');
    if (!video?.isConnected || !avatarRoute() || !state?.revision || !allowed() || !navigator.onLine ||
        owner !== account() || !publicClip(row) || video.dataset.avatar !== row.id ||
        video.dataset.source !== row.feedVideoUrl || (visibleHomePage && visibleHomePage.id !== row.id) ||
        (media && (media.photos || media.id !== row.id || media.video !== row.feedVideoUrl)) ||
        (preview && (!safariHome || preview.hidden || video.dataset.homeDecoding)) ||
        video.parentElement?.firstElementChild !== video ||
        video.error || video.videoWidth * video.videoHeight > 3840 * 2160) {
      if (outgoing?.video === video) dropOutgoing();
      return;
    }
    if (video.readyState < 2 || video.seeking || !video.videoWidth || !video.videoHeight) return;
    if (outgoing && (outgoing.video !== video || outgoing.frame.parentElement !== video.parentElement)) dropOutgoing();
    if (outgoing && !refresh) return;
    try {
      if (!outgoing) {
        const frame = document.createElement('canvas');
        frame.width = video.videoWidth;
        frame.height = video.videoHeight;
        frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none;z-index:-1;transform:translateZ(0)';
        outgoing = {frame,video};
        video.after(frame);
      }
      outgoing.frame.getContext('2d').drawImage(video,0,0);
      if (safariHome && refresh) {
        // WebKit can paint an opaque black video layer on Cmd+R. The
        // exiting page owns this cover only until navigation or cancellation.
        outgoing.frame.style.zIndex = preview ? '0' : '1';
        clearTimeout(outgoing.cancel);
        outgoing.cancel = setTimeout(dropOutgoing,1000);
      }
      if (refresh) outgoing.exit = {seconds:video.currentTime,at:Date.now(),
        revision:state.revision,epoch:row.publicationEpoch ?? 0};
    } catch (_) { dropOutgoing(); }
  }
  if (webKitFrame() || firefoxGuest) {
    window.addEventListener('beforeunload',event => {
      if (event.defaultPrevented) return;
      if (safariHome && !outgoing && foreground() && !document.hidden) {
        const row = homeRow(selectedByFlutter || state?.selected);
        if (publicClip(row)) retainOutgoing(visiblePlayer(row),true);
      } else if (outgoing) retainOutgoing(outgoing.video,true);
      else if (tracksGuestPage && guestDirectory()) {
        // The visible player can still be in the incoming Flutter slot.
        const row = homeRow(visibleGuest || selectedByFlutter || state?.selected);
        if (!publicClip(row)) return;
        const video = visiblePlayer(row);
        if (video?.readyState >= 2 && !video.seeking && !video.dataset.guestSeeking &&
            !video.error && Number.isFinite(video.currentTime)) lastGuestTime.set(video,video.currentTime);
      } else if (!scope && !owner) reloadPlayer?.ontimeupdate?.();
    },{signal:events.signal});
  }
  function releaseFinalPlayer(video) {
    if (!video.isConnected) return discardVideo(video);
    if (!webKitFrame()) return;
    // WebKit can dispatch pagehide before it hides the old document.
    // A hidden tab by itself is never permission to discard the source.
    const source = video.src;
    const release = () => {
      if (!document.hidden) return;
      if (outgoing?.video === video && !safariHome) dropOutgoing();
      if (video.src !== source) return;
      video.pause();
      discardVideo(video);
    };
    if (document.hidden) release();
    else document.addEventListener('visibilitychange',release,{once:true});
  }
  window.addEventListener('pagehide', event => {
    finishHomeReload();
    cancelGuestReturn();
    // Do not rewind a visible incoming decoder before saving its position.
    finishWheelPreview(!event.persisted && safariGuest() ? visibleGuest : undefined);
    if (event.persisted && (!scope || safariHome)) dropOutgoing();
    if (!event.persisted && safariHome && outgoing) clearTimeout(outgoing.cancel);
    cancelFrameCapture();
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
      pendingPlayer?.stop();
      events.abort(); // visibilitychange can fire after pagehide, also for guests.
      cancelColdFrame();
      takeHomeClip(null);
      // The final checkpoint and handoff are complete. Leave the last
      // painted video in the DOM without retaining the visit through it.
      if (outgoing && !safariHome && (outgoing.video !== reloadPlayer || !reloadPlayer.isConnected)) dropOutgoing();
      if (reloadPlayer) releaseFinalPlayer(detachPlayer());
      if (mediaOwner) window.hauauHeroMedia?.watch(mediaOwner, null);
      if (state?.revision) discardFeedUpcoming(api,state.revision,releaseFinalPlayer);
      releaseLoginVideos(pendingLogin);
      for (const video of preparedNeighbors.values()) releaseFinalPlayer(video);
      for (const video of recentVideos.values()) releaseFinalPlayer(video);
      preparedNeighbors.clear();
      recentVideos.clear();
      guestPositions.clear();
      closeFeedConnection(!!shareReturn);
      listeners.clear();
      // These references otherwise retain the worker's Blob, session image
      // and gallery object URLs in a discarded document. BFCache skips this.
      for (const url of gallery.keys()) dropPhoto(url);
      clearReloadPhoto();
      clearPoster();
      homePortraits.clear();
      pruneHomePhotos();
      earlyRailImage = earlyImage = galleryThumb = thumb = null;
      state = resume = media = nextPage = null;
    } else if (!(event.persisted && shareReturn)) {
      interruptedGuestStart = event.persisted && !!port && !listeners.size && guestDirectory();
      disconnect(!!shareReturn);
    }
  }, {capture:!scope, signal:events.signal});
  if (scope) window.addEventListener('storage', event => {
    if (viewerPort && (!event.key || event.key === 'hauau.profile.login.' + project) &&
        avatarPlayback.login(project) !== viewerPort.login) {
      closeRailViewer();
      if (foreground()) redraw();
    }
  }, {signal:events.signal});
  if (scope) window.addEventListener('hashchange', () => {
    if (!foreground()) {
      finishHomeReload();
      if (safariHome) finishWheelPreview();
      dropOutgoing();
      closeRailViewer();
    } else restoreVisibleHomeWatch();
  }, {signal:events.signal});
  if (!scope) window.addEventListener('hashchange', () => {
    if (!guestDirectory()) {
      cancelGuestReturn();
      finishWheelPreview();
      dropOutgoing();
    }
    else if (state?.revision && !mediaOwner) updatePreviews();
  }, {signal:events.signal});
  navigator.serviceWorker?.addEventListener?.('controllerchange',() => {
    updatePreviews();
    probeHomeNeighbors();
  },{signal:events.signal});
  window.addEventListener('offline', fallback, {signal:events.signal});
  window.addEventListener('storage', event => { if (!allowed()) fallback(); }, {signal:events.signal});
  // Release speculative work when the landing route resolves to a member area.
  setTimeout(() => { if (!listeners.size && port && !shell()) { disconnect(); store(null); } }, 30000);
  window.addEventListener('online', () => { failed = false; }, {signal:events.signal});
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    const returned = shareReturn;
    shareReturn = null;
    if (returned) {
      if (!allowed() || !navigator.onLine) fallback();
      returned();
    } else if (listeners.size) fallback();
    else if (interruptedGuestStart && guestDirectory() && shell()) open();
    interruptedGuestStart = false;
  }, {signal:events.signal});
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
  window.hauauCanResumePlayer = video => visits.get(visibleScope())?.CanResumePlayer(video) === true;
  window.hauauReadyHomeClip = (id, epoch) => visits.get('/home')?.ReadyHomeClip(id,epoch) || null;
  window.hauauAcceptedOwnerListVideo = (viewer,id,url,scope,preparedScope) => {
    if (scope !== visibleScope() || (scope !== '/home' && scope !== id) || (preparedScope && preparedScope !== scope)) return false;
    return visits.get(preparedScope === id ? id : '/home')?.AcceptListClip(viewer,id,url) === true;
  };
  if (prepareReload && performance.getEntriesByType('navigation')[0]?.type === 'reload') {
    window.hauauTakeGuestWheel = (id,epoch) => visits.get('')?.TakeGuestWheel?.(id,epoch) || 0;
  }
  if (avatarPlayback.desktopSafari) {
    window.hauauCancelGuestWheel = () => visits.get('')?.CancelGuestWheel();
    window.hauauWheelVideoLoading = (id,viewer) =>
      visits.get(viewer ? '/home' : '')?.WheelVideoLoading?.(id,viewer) ?? false;
    window.hauauHomeWheelReady = (id,epoch,url,viewer) =>
      visits.get('/home')?.GuestWheelReady?.(id,epoch,url,viewer) ?? null;
    window.hauauHomeVideoWindow = (viewer,current,ids) =>
      visits.get('/home')?.HomeVideoWindow?.(viewer,current,ids);
    window.hauauPlayedHomeFrame = video => visits.get('/home')?.PlayedHomeFrame?.(video) === true;
    window.hauauCancelHomeWheel = () => visits.get('/home')?.CancelGuestWheel?.();
  }
  if (avatarPlayback.desktopSafari || (desktopBlinkReload && performance.getEntriesByType('navigation')[0]?.type === 'reload')) {
    window.hauauGuestWheelReady = (id,epoch,url) =>
      visits.get('')?.GuestWheelReady?.(id,epoch,url) ?? null;
  }
  window.hauauGuestReloadPlayer = (id,url,scope,mountNeighbor) => {
    if (scope && scope !== visibleScope()) {
      const home = visits.get('/home');
      if (scope !== '/home' || !home?.PreparingHome()) return null;
      return home.BufferedVideo(id,url) || home.PreparedVideo(id,url);
    }
    const active = visits.get(scope || visibleScope())?.ReloadPlayer(id,url,scope === '/home' && mountNeighbor);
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
