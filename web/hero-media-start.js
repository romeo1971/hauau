(() => {
  const config = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null');
  if (!config || !navigator.serviceWorker) return;
  const workers = navigator.serviceWorker;
  const script = new URL('hero-media-worker.js', document.baseURI);
  const control = () => workers.controller?.scriptURL === script.href ? workers.controller : null;
  let current, ticket;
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
    if (!ticket) return;
    control()?.postMessage({type:'hero-paint', ticket});
    document.getElementById(ticket)?.remove();
    ticket = null;
  }
  window.hauauHeroMedia = {watch, reveal};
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
      const id = avatarStartupScope();
      if (id) return navType === 'reload' &&
        !!avatarPlayback.read(config,id,avatarPlayback.login(config.options.projectId));
      if (route === '#/explore') return !!sessionStorage.getItem('hauau.guest.discovery.v1.' + config.options.projectId + '.tab');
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
    fence.src = 'hero-first-paint.js?ticket=' + ticket + (avatarStartupScope() ? '&publicReload=1' : '');
    document.head.append(fence);
  }
  if (publicAvatarVisit() || ['', '#', '#/', '#/sign-in', '#/explore', '#/avatar-chat', '#/home'].includes(route)) {
    workers.register(script.href).catch(() => {});
  }
})();
