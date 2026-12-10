(() => {
  const config = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null');
  if (!config || !navigator.serviceWorker) return;
  const workers = navigator.serviceWorker;
  const script = new URL('hero-media-worker.js', document.baseURI);
  const control = () => workers.controller?.scriptURL === script.href ? workers.controller : null;
  let current, ticket, waitingFavorites = false;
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
  function reveal() {
    if (!ticket || waitingFavorites || window.hauauPrivateGalleryStart?.pending) return;
    control()?.postMessage({type:'hero-paint', ticket});
    document.getElementById(ticket)?.remove();
    ticket = null;
  }
  window.hauauHeroMedia = {watch, reveal, favoriteRowsReady() {
    if (waitingFavorites) { waitingFavorites = false; reveal(); }
  }};
  workers.addEventListener('controllerchange', () => {
    if (current) tellWorker();
    else reveal();
  });
  workers.addEventListener('message', ({source, data}) => {
    if (source !== control() || data?.type !== 'hero-bytes' ||
      !current || current.owner !== data.owner || current.url !== data.url || !(data.blob instanceof Blob)) return;
    current.receive(data.blob);
  });
  const route = location.hash.split('?')[0];
  function returningToMedia() {
    try {
      if (window.hauauPrivateGalleryStart?.pending) return true;
      if (window.privateHomeAvatar?.()) return false;
      if (route === '#/favorites' && navType === 'reload') {
        const saved = JSON.parse(sessionStorage.getItem('hauau.avatarList.reload'));
        const login = JSON.parse(localStorage.getItem('hauau.profile.login.'+config.options.projectId));
        waitingFavorites = !!(saved?.worker && saved.route === route && saved.build === config.build &&
          saved.project === config.options.projectId && login?.member && login.uid === saved.uid && login.login === saved.login &&
          Date.now() >= saved.at && Date.now()-saved.at < 5000 && saved.favorites?.rows?.some(row => row.owned));
        return waitingFavorites;
      }
      if (window.hauauOwnerPhoto?.returning()) return true;
      const id = avatarStartupScope();
      if (id) return navType === 'reload' &&
        !!avatarPlayback.read(config,id,avatarPlayback.login(config.options.projectId));
      if (route === '#/explore') {
        const project = config.options.projectId;
        if (!sessionStorage.getItem('hauau.guest.discovery.v1.' + project + '.tab')) return false;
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
  if (navigator.onLine && control() && (publicAvatarVisit() || navType === 'reload' || (route === '#/explore' && navType === 'back_forward')) && returningToMedia()) {
    ticket = crypto.randomUUID();
    const fence = document.createElement('script');
    fence.id = ticket;
    fence.async = true;
    fence.setAttribute('blocking','render');
    fence.src = 'hero-first-paint.js?ticket=' + ticket + (avatarStartupScope() || window.hauauOwnerPhoto?.returning() ? '&publicReload=1' : '');
    document.head.append(fence);
  }
  if (publicAvatarVisit() || route.startsWith('#/feed/') || ['', '#', '#/', '#/sign-in', '#/explore', '#/avatar-chat', '#/home'].includes(route)) {
    workers.register(script.href).catch(() => {});
  }
})();
