(() => {
  const config = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null');
  if (!config) return;
  const workers = navigator.serviceWorker;
  const script = new URL('hero-media-worker.js', document.baseURI);
  const control = () => workers?.controller?.scriptURL === script.href ? workers.controller : null;
  let current, ticket, fenceWorker, expecting, entry, leave, mediaReload, waitingFavorites = false, waitingOwnerRows = false;
  let homePaintDeadline, releasePublicHome, returningGuestVideo = false, publicHomeViewer;
  let homePhoto;
  const localRanges = () => navigator.vendor === 'Apple Computer, Inc.' && !!control();
  // Keep the partial response separate from full files. Only a restarted
  // worker serving this same authorized window may need a second handoff.
  const prefixes = new Map();
  function watch(owner, url, receive, resuming = false, reuseCached = false, warmGuestResume = false, cached, upcoming, context, prefix) {
    // A public photo has no video URL. Keep only the visit context for
    // the same pre-navigation publication check as a Home video.
    const homePhoto = !url && context && owner?.startsWith('guest//home/') &&
      typeof avatarPlayback !== 'undefined' && avatarPlayback.macChromium;
    if (!homePhoto && !url && !upcoming && current?.owner !== owner) return;
    // WebKit can issue thousands of small local reads per loop of a blob: URL.
    // Use the existing range handler for a confirmed public Storage response.
    const file = cached && localRanges() && cached.size > 0 && cached.size <= 50 * 1024 * 1024 &&
      cached.type?.startsWith('video/') &&
      url?.startsWith('https://firebasestorage.googleapis.com/v0/b/' + config.options.storageBucket + '/o/')
      ? cached : null;
    const firefox = typeof avatarPlayback !== 'undefined' && avatarPlayback.firefoxDesktop && /^guest\/\/\d+\//.test(owner);
    const neighbors = upcoming && (localRanges() || firefox) && owner?.startsWith('guest/')
      ? upcoming.filter(source => source !== url &&
        source.startsWith('https://firebasestorage.googleapis.com/v0/b/' + config.options.storageBucket + '/o/')).slice(0,firefox ? 1 : 4)
      : [];
    const changed = current?.url !== url || current?.owner !== owner || current?.context !== context || current?.resuming !== resuming ||
      current.neighbors.length !== neighbors.length || neighbors.some((source,i) => source !== current.neighbors[i]) ||
      current?.reuseCached !== reuseCached || current?.warmGuestResume !== warmGuestResume ||
      !!current?.file !== !!file;
    for (const source of prefixes.keys()) {
      if (current?.context !== context || !owner?.startsWith('guest//home/') ||
          (source === url ? file : !neighbors.includes(source))) prefixes.delete(source);
    }
    current = url || neighbors.length || homePhoto ? {homePhoto, owner, url, receive, resuming, reuseCached, warmGuestResume, file, neighbors, context} : null;
    const opening = !file && prefix && context && url && localRanges() && owner?.startsWith('guest//home/');
    if (opening) prefixes.set(url,prefix);
    if (changed || opening) tellWorker(!!opening);
    return !!current?.file;
  }
  function tellWorker(restore = false) {
    const worker = control();
    if (!worker) return;
    const url = current?.url?.startsWith('https://firebasestorage.googleapis.com/v0/b/' +
      config.options.storageBucket + '/o/') ? current.url : undefined;
    const message = {type:'hero-watch', url, owner:current?.owner, context:current?.context,
      bucket:config.options.storageBucket, resuming:current?.resuming, reuseCached:current?.reuseCached,
      warmGuestResume:current?.warmGuestResume};
    if ((url || current?.neighbors.length) && localRanges()) message.localRanges = true;
    if ((url || current?.homePhoto) && current.context && current.owner?.startsWith('guest//home/') &&
        typeof avatarPlayback !== 'undefined' && avatarPlayback.macChromium) {
      message.homeReload = true;
    }
    if (current?.neighbors.length) message.neighbors = current.neighbors;
    if (restore && !current?.file && prefixes.has(url)) message.prefix = prefixes.get(url);
    if (current?.file) message.cached = current.file;
    try { worker.postMessage(message); }
    catch (error) {
      if (!message.prefix && !message.cached) throw error;
      if (message.cached) current.file = null;
      delete message.cached;
      delete message.prefix;
      worker.postMessage(message);
    }
    if (restore) for (const source of current?.neighbors || []) {
      if (prefixes.has(source)) window.hauauHeroMedia.warmPrefix(source,current.context,prefixes.get(source));
    }
  }
  let flutterDeadline;
  function startFlutter() {
    if (flutterDeadline !== undefined) clearTimeout(flutterDeadline);
    flutterDeadline = undefined;
    releasePublicHome?.();
    releasePublicHome = null;
  }
  function releasePaint() {
    if (homePhoto) {
      avatarPlayback.discardPhoto(homePhoto);
      homePhoto = null;
    }
    startFlutter();
    delete window.hauauHeroMedia.homeConfirmed;
    if (homePaintDeadline !== undefined) {
      clearTimeout(homePaintDeadline);
      homePaintDeadline = undefined;
    }
    entry = undefined;
    if (leave) {
      window.removeEventListener?.('hashchange',leave);
      if (publicHomeViewer) window.removeEventListener?.('hauau-avatar-viewer',leave);
      window.navigation?.removeEventListener('currententrychange',leave);
      window.removeEventListener?.('offline',releasePaint);
      leave = undefined;
    }
    publicHomeViewer = undefined;
    expecting?.remove();
    expecting = null;
    if (ticket) {
      try { fenceWorker?.postMessage({type:'hero-paint', ticket}); }
      catch (_) { /* A replaced controller can no longer receive messages. */ }
      document.getElementById(ticket)?.remove();
      ticket = fenceWorker = null;
    }
  }
  function attachFence() {
    const controller = control();
    if (entry === undefined || location.hash !== entry || ticket || !controller) return;
    fenceWorker = controller;
    ticket = crypto.randomUUID();
    const fence = document.createElement('script');
    fence.id = ticket;
    fence.async = true;
    fence.setAttribute('blocking','render');
    const gate = window.hauauPrivateGalleryConnection?.transferring || publicHomeViewer ? '&publicReload=1' :
      returningGuestVideo ? '&guestVideo=1' + (avatarPlayback.desktopSafari ? '&nativeVideo=1' : '') :
      homePaintDeadline !== undefined ? '&feedReload=1' :
      mediaReload || waitingOwnerRows || waitingFavorites ? '&publicReload=1' : '';
    fence.src = 'hero-first-paint.js?ticket=' + ticket + gate;
    document.head.append(fence);
    expecting?.remove();
    expecting = null;
  }
  function reveal() {
    if (waitingFavorites || waitingOwnerRows || window.hauauPrivateGalleryStart?.pending) return;
    releasePaint();
  }
  window.hauauHeroMedia = {watch, localRanges, preview:url=>!!current?.neighbors.includes(url) && localRanges(), reveal,
    takeHomePhoto(login,id,revision,url) {
      const photo = homePhoto;
      homePhoto = null;
      if (!photo) return;
      if (login === publicHomeViewer && photo.id === id && photo.revision === revision &&
          photo.url === url && !window.privateHomeAvatar?.()) return photo;
      avatarPlayback.discardPhoto(photo);
    },
    homeNeighbor(url,context,blob,until,ready) {
      const worker = control();
      const eligible = () => worker && control() === worker && current?.context === context &&
        current.owner.startsWith('guest//home/') && current.neighbors.includes(url) &&
        localRanges() && Date.now() < until;
      if (!eligible() || typeof MessageChannel !== 'function') return;
      const {port1,port2} = new MessageChannel();
      // Older workers cannot acknowledge the local file. Leave the decoder
      // parked in that case, just as on a cache miss.
      const timer = setTimeout(()=>port1.close(),400);
      port1.onmessage = ({data}) => {
        clearTimeout(timer);
        port1.close();
        if (data === true && eligible()) ready();
      };
      try { worker.postMessage({type:'hero-home-neighbor',url,context,blob,until},[port2]); }
      catch (_) { clearTimeout(timer); port1.close(); port2.close(); }
    },
    guestNeighbor(url,context,blob,until) {
      if (current?.context !== context || !current?.neighbors.includes(url) || !localRanges()) return;
      try { control().postMessage({type:'hero-guest-neighbor',url,context,blob,until}); }
      catch (_) { /* The active card can still acquire the file on selection. */ }
    },
    warmPrefix(url,context,prefix,save,start = 0) {
      const eligible = () => current?.context === context && current?.neighbors.includes(url) && localRanges();
      if (!eligible()) return;
      const worker = control();
      const request = {type:'hero-prefix',url,context};
      if (current.owner.startsWith('guest//home/')) {
        if (start > 0 && Number.isFinite(start)) request.startMs = Math.round(start*1000);
        if (prefix && (!save || typeof MessageChannel !== 'function')) {
          prefixes.set(url,prefix);
          try { worker.postMessage({...request,prefix}); return; }
          catch (_) { prefixes.delete(url); }
        } else if (save && typeof MessageChannel === 'function') {
          const {port1,port2} = new MessageChannel();
          // A controller from the previous release can ignore the return port.
          const deadline = setTimeout(()=>port1.close(),5000);
          port1.onmessage = ({data}) => {
            clearTimeout(deadline);
            port1.close();
            if (!data || worker !== control() || !eligible()) return;
            prefixes.set(url,data);
            save(data);
          };
          if (prefix) request.prefix = prefix;
          try { worker.postMessage(request,[port2]); return; }
          catch (_) { clearTimeout(deadline); port1.close(); port2.close(); }
        }
      }
      worker.postMessage(request);
    },
    cancelWheel(owner,context) {
      if (current?.owner === owner && current.context === context && current.url && localRanges()) {
        control().postMessage({type:'hero-cancel-wheel',owner,context,url:current.url});
      }
    },
    guestPaintBlocked:()=>!!(returningGuestVideo || publicHomeViewer) && !!ticket && !!document.getElementById(ticket)?.blocking,
    privatePaintBlocked:()=>!!ticket && !!window.hauauPrivateGalleryConnection?.transferring &&
      !!document.getElementById(ticket)?.blocking,
    favoriteRowsReady() {
      if (waitingFavorites) { waitingFavorites = false; reveal(); }
    },
    ownerRowsReady() {
      if (waitingOwnerRows) { waitingOwnerRows = false; reveal(); }
    }
  };
  workers?.addEventListener('controllerchange', () => {
    if (publicHomeViewer) leave?.();
    attachFence();
    if (current) tellWorker(true);
  });
  if (typeof avatarPlayback !== 'undefined' && avatarPlayback.macChromium) {
    // An idle worker can lose its in-memory watch without a controllerchange.
    // Re-send the current Home registration, never a grant.
    const announceHome = () => {
      if (current?.context && current.owner?.startsWith('guest//home/') &&
          (current.homePhoto || current.url) && !document.hidden && location.hash === '#/home' &&
          !window.privateHomeAvatar?.()) tellWorker();
    };
    document.addEventListener?.('visibilitychange',announceHome);
    // Returning from another window need not change document.visibilityState.
    window.addEventListener?.('focus',announceHome);
    window.navigation?.addEventListener?.('navigate',event => {
      if (event.navigationType === 'reload' && !event.defaultPrevented &&
          event.destination.url === location.href) announceHome();
    });
  }
  workers?.addEventListener('message', ({source, data}) => {
    if (source && source === control() && data?.type === 'hero-restore') {
      if (current) tellWorker(true);
      return;
    }
    if (source !== control() || data?.type !== 'hero-bytes' ||
      !current || current.context !== data.context || current.owner !== data.owner ||
      current.url !== data.url || !(data.blob instanceof Blob)) return;
    prefixes.delete(data.url);
    current.receive(data.blob);
  });
  const route = location.hash.split('?')[0];
  function returningToMedia() {
    if (window.holdFeedStartup?.()) return false;
    try {
      if (window.privateHomeAvatar?.()) return !!window.hauauPrivateGalleryStart?.homeFrame &&
        typeof homeVideoStarting !== 'undefined' && !!homeVideoStarting;
      if (window.hauauPrivateGalleryStart?.pending) return true;
      if (route === '#/avatar-list') {
        waitingOwnerRows = !!window.warmOwnerListReload?.();
        return waitingOwnerRows;
      }
      if (route === '#/favorites') {
        const saved = warmFavoriteReload();
        waitingFavorites = !!(saved?.requestFavoritePage || saved?.worker && saved.favorites?.rows.some(row => row.owned));
        return waitingFavorites;
      }
      if (window.hauauOwnerPhoto?.returning()) return true;
      const id = avatarStartupScope();
      if (id) {
        if (navType !== 'reload') return false;
        const viewer = avatarPlayback.login(config.options.projectId);
        const saved = avatarPlayback.read(config,id,viewer);
        const media = saved?.media;
        // A prepared row is not a displayed frame. Keep the existing paint
        // handoff for both media types, only for this exact public selection.
        if (id === '/home' && (avatarPlayback.macChromium || avatarPlayback.desktopSafari || avatarPlayback.firefoxDesktop) &&
            viewer && saved?.account === viewer &&
            media?.account === viewer && media.id === saved.selected &&
            saved.revision && media.revision === saved.revision) {
          const row = saved.active?.page?.items?.find(item => item.isPublic === true && item.id === media.id);
          const video = media.photos === false && media.video && row?.hasFeedVideo && row.feedVideoUrl === media.video;
          const photo = media.photos === true && media.photo &&
            (row?.avatarImageUrl === media.photo || row?.imageUrls?.includes(media.photo));
          if (video || photo) {
            if (avatarPlayback.macChromium) document.documentElement.classList.add('hauau-home-media-reload');
            publicHomeViewer = viewer;
            // Read the same full-size photo while the rest of the document
            // parses. It stays detached until the public row is confirmed.
            if (photo && avatarPlayback.macChromium && control() && avatarPlayback.matchesHomePhoto?.(id,viewer,saved) &&
                (!['hauau.de','www.hauau.de'].includes(location.hostname) ||
                  localStorage.getItem('flutter.web_password_verified') === 'true')) {
              homePhoto = avatarPlayback.preparePhoto(media.id,saved.revision,media.photo,true);
            }
          }
        }
        return !!saved;
      }
      if (route === '#/explore') {
        const project = config.options.projectId;
        if (!sessionStorage.getItem('hauau.guest.discovery.v1.' + project + '.tab.public')) return false;
        const login = avatarPlayback.login(project);
        if (!login) {
          const saved = avatarPlayback.read(config, '', null);
          const media = saved?.media;
          if (media?.photos && media.photo && media.id === saved.selected && media.revision === saved.revision &&
              saved.active?.page?.items?.some(row => row.isPublic && row.id === media.id &&
                (row.avatarImageUrl === media.photo || row.imageUrls?.includes(media.photo)))) {
            document.documentElement.classList.add('hauau-guest-photo-start');
            return true;
          }
          if (media?.photos !== false || !media.video || media.id !== saved.selected ||
              media.revision !== saved.revision) return false;
          // A desktop cache miss can outlast the generic feed deadline.
          // Keep the frame-driven release, including the guest video fail-safe,
          // without enabling the Firefox/WebKit transparent shell on Blink.
          const ua = navigator.userAgentData;
          const desktopVideo = ua?.mobile === false && typeof Request !== 'undefined' &&
            'isReloadNavigation' in Request.prototype && ua.brands.some(({brand}) =>
              brand === 'Google Chrome' || brand === 'Opera' || (brand === 'Chromium' && ua.platform === 'macOS'));
          returningGuestVideo = navType === 'reload' &&
            (desktopVideo || document.documentElement?.classList?.contains?.('hauau-guest-reload') === true) &&
            saved.account === null && media.account === null &&
            !!saved.revision && saved.until > Date.now() &&
            !!saved.active?.page?.items?.some(row => row.isPublic === true && row.id === media.id &&
              row.hasFeedVideo && row.feedVideoUrl === media.video);
        }
        return true;
      }
      if (route !== '#/avatar-chat') return false;
      const params = new URLSearchParams(location.hash.split('?')[1]);
      const saved = JSON.parse(sessionStorage.getItem('hauau.privateChat.connection.v1'));
      return params.get('mode') === 'private' && saved?.build === config.build &&
        saved.id === params.get('avatarId') && Date.now() - saved.at < 5000;
    } catch (_) { return false; }
  }
  const navType = performance.getEntriesByType('navigation')[0]?.type;
  if (navigator.onLine && (publicAvatarVisit() || navType === 'reload' || (['#/avatar-list','#/favorites'].includes(route) && navType === 'navigate') ||
      (route === '#/explore' && navType === 'back_forward')) && returningToMedia()) {
    entry = location.hash;
    const home = window.hauauPrivateGalleryStart;
    if (home?.homeFrame) {
      // A resident, authorized file uses the public first-frame transition,
      // including when decoding takes longer than Flutter's head start.
      // Never let a fresh network authorization hold that transition.
      home.homeFrame.then(releasePaint);
      const transfer = window.hauauPrivateGalleryConnection?.transferring;
      // The service worker's generic feed deadline can expire during the
      // four fresh permission checks. The transfer itself lasts at most 2.5 s.
      if (transfer) homePaintDeadline = setTimeout(() => {
        // A grant can arrive just before expiry. Only an already authorized
        // file gets the remainder of its normal decoder budget. homeFrame
        // still releases immediately on motion, failure or revocation.
        const remaining = home.transferDecodeRemaining;
        if (remaining > 0) homePaintDeadline = setTimeout(releasePaint,remaining);
        else releasePaint();
      },2500);
      homeVideoStarting.then(() => {
        if (!home.hasLiveHomeFile && !window.hauauPrivateGalleryConnection?.transferring) releasePaint();
      });
    }
    mediaReload = navType === 'reload' && !waitingFavorites && !waitingOwnerRows &&
      (window.hauauPrivateGalleryStart?.pending || avatarStartupScope() || window.hauauOwnerPhoto?.returning() || route === '#/explore');
    // Keep a fast reload seamless, but never block the whole feed
    // on a remote directory check or a stalled decoder. Media stays gated.
    if (mediaReload && (avatarStartupScope() === '/home' || route === '#/explore') && !home?.pending &&
        !home?.homeFrame && !window.privateHomeAvatar?.()) {
      // Keep the existing document visible during the publication check.
      // Let Flutter start independently even if the decoder has no frame.
      // A stalled Home decoder must not hold the entire document,
      // including layout of the Flutter slots needed for a wheel gesture.
      if (publicHomeViewer && control()) {
        // The publication check and the decoder are separate. A slow
        // directory response used to consume the entire decoder budget.
        // A confirmed image releases immediately, even before Flutter.
        homePaintDeadline = setTimeout(releasePaint,6000);
        window.hauauHeroMedia.homeConfirmed = () => {
          delete window.hauauHeroMedia.homeConfirmed;
          clearTimeout(homePaintDeadline);
          homePaintDeadline = setTimeout(releasePaint,500);
        };
        flutterDeadline = setTimeout(startFlutter,180);
        window.hauauHeroMedia.homeVideoReady = new Promise(resolve => { releasePublicHome = resolve; });
      } else {
        homePaintDeadline = setTimeout(releasePaint, returningGuestVideo ? (avatarPlayback.desktopSafari ? 4500 : 1200) : 500);
      }
    }
    if ((mediaReload || waitingFavorites || waitingOwnerRows && navType === 'navigate') && workers && !control()) {
      // A returning tab may briefly have no controller after a release. Let
      // the active worker claim it while the real card template is parsing.
      expecting = document.createElement('link');
      expecting.rel = 'expect';
      expecting.href = publicHomeViewer ? '#home-start' : '#home-intro';
      expecting.setAttribute('blocking','render');
      document.head.append(expecting);
    }
    const privateTransfer = home?.homeFrame && window.hauauPrivateGalleryConnection?.transferring
      ? window.privateHomeAvatar?.() : null;
    const checkRoute = () => {
      if (entry === undefined) return;
      // Flutter can normalize Home while the public video is still decoding.
      // Only this same login may keep waiting, even if the worker claims us late.
      if (publicHomeViewer) {
        const viewer = window.hauauAvatarViewer?.();
        if ((viewer !== undefined && viewer !== publicHomeViewer) ||
            window.memberHomeLogin?.() !== publicHomeViewer || window.privateHomeAvatar?.()) return releasePaint();
      }
      if (location.hash === entry) return;
      if ((publicHomeViewer || privateTransfer && home.pending && privateTransfer === window.privateHomeAvatar?.()) &&
          ['', '#', '#/', '#/home'].includes(entry) && ['', '#', '#/', '#/home'].includes(location.hash)) {
        entry = location.hash;
        if (publicHomeViewer) attachFence();
        return;
      }
      releasePaint();
    };
    leave = event => {
      // Flutter replaces the entry with the empty base route and immediately
      // pushes its original hash while it initializes browser history.
      if (event?.navigationType === 'replace' && !location.hash) setTimeout(checkRoute,0);
      else checkRoute();
    };
    window.addEventListener('hashchange',leave,{once:!privateTransfer && !publicHomeViewer});
    if (publicHomeViewer) window.addEventListener('hauau-avatar-viewer',leave);
    window.navigation?.addEventListener('currententrychange',leave);
    window.addEventListener('offline',releasePaint,{once:true});
    attachFence();
  }
  const registration = typeof heroWorkerRegistration !== 'undefined' ? heroWorkerRegistration :
    workers?.register(script.href).catch(() => null);
  registration?.then(result => {
    if (entry !== undefined && !control() && result?.active?.scriptURL === script.href)
      result.active.postMessage({type:'hero-claim'});
  });
})();
