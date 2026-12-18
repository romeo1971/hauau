(() => {
  const config = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null');
  if (!config) return;
  const workers = navigator.serviceWorker;
  const script = new URL('hero-media-worker.js', document.baseURI);
  const control = () => workers?.controller?.scriptURL === script.href ? workers.controller : null;
  let current, ticket, fenceWorker, expecting, entry, leave, mediaReload, waitingFavorites = false, waitingOwnerRows = false;
  let homePaintDeadline, releaseSafariHome, returningGuestVideo = false, safariHomeVideo = false;
  const localRanges = () => navigator.vendor === 'Apple Computer, Inc.' && !!control();
  function watch(owner, url, receive, resuming = false, reuseCached = false, warmGuestResume = false, cached, upcoming, context) {
    if (!url && !upcoming && current?.owner !== owner) return;
    // WebKit can issue thousands of small local reads per loop of a blob: URL.
    // Use the existing range handler for a confirmed public Storage response.
    const file = cached && localRanges() && cached.size > 0 && cached.size <= 50 * 1024 * 1024 &&
      cached.type?.startsWith('video/') &&
      url?.startsWith('https://firebasestorage.googleapis.com/v0/b/' + config.options.storageBucket + '/o/')
      ? cached : null;
    const neighbors = upcoming && localRanges() && owner?.startsWith('guest/')
      ? upcoming.filter(source => source !== url &&
        source.startsWith('https://firebasestorage.googleapis.com/v0/b/' + config.options.storageBucket + '/o/')).slice(0,4)
      : [];
    const changed = current?.url !== url || current?.owner !== owner || current?.context !== context || current?.resuming !== resuming ||
      current.neighbors.length !== neighbors.length || neighbors.some((source,i) => source !== current.neighbors[i]) ||
      current?.reuseCached !== reuseCached || current?.warmGuestResume !== warmGuestResume ||
      !!current?.file !== !!file;
    current = url || neighbors.length ? {owner, url, receive, resuming, reuseCached, warmGuestResume, file, neighbors, context} : null;
    if (changed) tellWorker();
    return !!current?.file;
  }
  function tellWorker() {
    const worker = control();
    if (!worker) return;
    const url = current?.url?.startsWith('https://firebasestorage.googleapis.com/v0/b/' +
      config.options.storageBucket + '/o/') ? current.url : undefined;
    const message = {type:'hero-watch', url, owner:current?.owner, context:current?.context,
      bucket:config.options.storageBucket, resuming:current?.resuming, reuseCached:current?.reuseCached,
      warmGuestResume:current?.warmGuestResume};
    if ((url || current?.neighbors.length) && localRanges()) message.localRanges = true;
    if (current?.neighbors.length) message.neighbors = current.neighbors;
    if (current?.file) {
      try { worker.postMessage({...message,cached:current.file}); return; }
      catch (_) { current.file = null; }
    }
    worker.postMessage(message);
  }
  function releasePaint() {
    releaseSafariHome?.();
    releaseSafariHome = null;
    if (homePaintDeadline !== undefined) {
      clearTimeout(homePaintDeadline);
      homePaintDeadline = undefined;
    }
    entry = undefined;
    if (leave) {
      window.removeEventListener?.('hashchange',leave);
      window.navigation?.removeEventListener('currententrychange',leave);
      window.removeEventListener?.('offline',releasePaint);
      leave = undefined;
    }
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
    const gate = window.hauauPrivateGalleryConnection?.transferring ? '&publicReload=1' :
      returningGuestVideo || safariHomeVideo ? '&guestVideo=1' :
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
  window.hauauHeroMedia = {watch, localRanges, preview:url=>current?.neighbors.includes(url), reveal,
    cancelWheel(owner,context) {
      if (current?.owner === owner && current.context === context && current.url && localRanges()) {
        control().postMessage({type:'hero-cancel-wheel',owner,context,url:current.url});
      }
    },
    guestPaintBlocked:()=>returningGuestVideo && !!ticket && !!document.getElementById(ticket)?.blocking,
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
    attachFence();
    if (current) tellWorker();
  });
  workers?.addEventListener('message', ({source, data}) => {
    if (source && source === control() && data?.type === 'hero-restore') {
      if (current) tellWorker();
      return;
    }
    if (source !== control() || data?.type !== 'hero-bytes' ||
      !current || current.context !== data.context || current.owner !== data.owner ||
      current.url !== data.url || !(data.blob instanceof Blob)) return;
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
        // The signed-in Mac Safari feed also resumes without a poster.
        // Reuse the bounded video deadline only for the matching public clip.
        safariHomeVideo = id === '/home' && avatarPlayback.desktopSafari && !!viewer &&
          saved?.account === viewer && media?.account === viewer && media.photos === false &&
          !!saved.revision && media.revision === saved.revision && media.id === saved.selected &&
          !!media.video && !!saved.active?.page?.items?.some(row => row.isPublic === true &&
            row.id === media.id && row.hasFeedVideo && row.feedVideoUrl === media.video);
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
      // Release on the first decoded frame or explicit failure, with
      // Flutter's slow-status deadline for video reloads without a poster.
      homePaintDeadline = setTimeout(releasePaint, returningGuestVideo || safariHomeVideo ? 1200 : 500);
      // A controlled Safari Home uses the range player, so there is no
      // detached warmHomeClip. Keep Dart startup off the first decode path.
      if (safariHomeVideo && control()) {
        window.hauauHeroMedia.homeVideoReady = new Promise(resolve => { releaseSafariHome = resolve; });
      }
    }
    if ((mediaReload || waitingFavorites || waitingOwnerRows && navType === 'navigate') && workers && !control()) {
      // A returning tab may briefly have no controller after a release. Let
      // the active worker claim it while the real card template is parsing.
      expecting = document.createElement('link');
      expecting.rel = 'expect';
      expecting.href = '#home-intro';
      expecting.setAttribute('blocking','render');
      document.head.append(expecting);
    }
    const privateTransfer = home?.homeFrame && window.hauauPrivateGalleryConnection?.transferring
      ? window.privateHomeAvatar?.() : null;
    const checkRoute = () => {
      if (entry === undefined || location.hash === entry) return;
      if (privateTransfer && home.pending && privateTransfer === window.privateHomeAvatar?.() &&
          ['', '#', '#/', '#/home'].includes(entry) && ['', '#', '#/', '#/home'].includes(location.hash)) {
        entry = location.hash;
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
    window.addEventListener('hashchange',leave,{once:!privateTransfer});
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
