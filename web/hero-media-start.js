(() => {
  const config = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null');
  if (!config) return;
  const workers = navigator.serviceWorker;
  const script = new URL('hero-media-worker.js', document.baseURI);
  const control = () => workers?.controller?.scriptURL === script.href ? workers.controller : null;
  let current, ticket, fenceWorker, expecting, entry, leave, mediaReload, waitingFavorites = false, waitingOwnerRows = false;
  let homePaintDeadline;
  function watch(owner, url, receive, resuming = false, reuseCached = false, warmGuestResume = false) {
    if (!url && current?.owner !== owner) return;
    const changed = current?.url !== url || current?.owner !== owner || current?.resuming !== resuming ||
      current?.reuseCached !== reuseCached || current?.warmGuestResume !== warmGuestResume;
    current = url ? {owner, url, receive, resuming, reuseCached, warmGuestResume} : null;
    if (changed) tellWorker();
  }
  function tellWorker() {
    control()?.postMessage({type:'hero-watch', url:current?.url, owner:current?.owner,
      bucket:config.options.storageBucket, resuming:current?.resuming, reuseCached:current?.reuseCached,
      warmGuestResume:current?.warmGuestResume});
  }
  function releasePaint() {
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
      fenceWorker?.postMessage({type:'hero-paint', ticket});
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
    fence.src = 'hero-first-paint.js?ticket=' + ticket + (mediaReload || waitingOwnerRows || waitingFavorites ? '&publicReload=1' : '');
    document.head.append(fence);
    expecting?.remove();
    expecting = null;
  }
  function reveal() {
    if (waitingFavorites || waitingOwnerRows || window.hauauPrivateGalleryStart?.pending) return;
    releasePaint();
  }
  window.hauauHeroMedia = {watch, reveal, favoriteRowsReady() {
    if (waitingFavorites) { waitingFavorites = false; reveal(); }
  }, ownerRowsReady() {
    if (waitingOwnerRows) { waitingOwnerRows = false; reveal(); }
  }};
  workers?.addEventListener('controllerchange', () => {
    attachFence();
    if (current) tellWorker();
  });
  workers?.addEventListener('message', ({source, data}) => {
    if (source !== control() || data?.type !== 'hero-bytes' ||
      !current || current.owner !== data.owner || current.url !== data.url || !(data.blob instanceof Blob)) return;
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
      if (id) return navType === 'reload' &&
        !!avatarPlayback.read(config,id,avatarPlayback.login(config.options.projectId));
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
      homeVideoStarting.then(() => { if (!home.hasLiveHomeFile) releasePaint(); });
    }
    mediaReload = navType === 'reload' && !waitingFavorites && !waitingOwnerRows &&
      (window.hauauPrivateGalleryStart?.pending || avatarStartupScope() || window.hauauOwnerPhoto?.returning() || route === '#/explore');
    // Keep a fast reload seamless, but never block the whole feed
    // on a remote directory check or a stalled decoder. Media stays gated.
    if (mediaReload && (avatarStartupScope() === '/home' || route === '#/explore') && !home?.pending &&
        !home?.homeFrame && !window.privateHomeAvatar?.()) {
      homePaintDeadline = setTimeout(releasePaint, 500);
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
    const checkRoute = () => { if (entry !== undefined && location.hash !== entry) releasePaint(); };
    leave = event => {
      // Flutter replaces the entry with the empty base route and immediately
      // pushes its original hash while it initializes browser history.
      if (event?.navigationType === 'replace' && !location.hash) setTimeout(checkRoute,0);
      else checkRoute();
    };
    window.addEventListener('hashchange',leave,{once:true});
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
