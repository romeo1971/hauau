// The owner head can be shared across tabs. Favorites and later pages keep
// their own tab's query and reload receipt.
function createOwnerAvatarConnection(shareHead = false) {
  let active, failed;
  const workerVersion = binding => binding.ownerFeedWorker || binding.build;
  const sameBinding = (a, b) => workerVersion(a) === workerVersion(b) && a.sdk === b.sdk &&
    a.options.appId === b.options.appId && a.options.projectId === b.options.projectId;
  const requestedPage = owner => shareHead && owner?.includeOwnerProfile && !owner.favoriteIds &&
    !owner.ownerPageIds && Number.isSafeInteger(owner.favoritePage) ? owner.favoritePage : null;
  const withoutPage = data => data?.favoritePage ? {rows:data.rows,ownerProfile:data.ownerProfile} : data;
  function headName(binding,owner,preferred) {
    if (!shareHead || !owner || owner.favoriteIds || owner.ownerPageIds) return preferred;
    const key = 'hauau.ownerHead.worker.' + binding.options.projectId;
    try {
      const signature = JSON.stringify([binding.sdk,workerVersion(binding),binding.options.appId,owner.uid,owner.login]);
      const saved = JSON.parse(localStorage.getItem(key) || 'null');
      if (saved?.signature === signature && /^[0-9a-f-]{36}$/.test(saved.name)) return saved.name;
      const name = preferred || crypto.randomUUID();
      localStorage.setItem(key,JSON.stringify({signature,name}));
      return name;
    } catch (_) { return preferred; }
  }
  function connect(binding, scope, name) {
    if (active) return active;
    if (typeof SharedWorker !== 'function' || !/^\d+\.\d+\.\d+$/.test(binding.sdk)) return null;
    try {
      name = headName(binding,scope,name) ?? crypto.randomUUID();
      const url = new URL('owner-avatar-worker.js', document.baseURI);
      url.searchParams.set('sdk', binding.sdk);
      url.searchParams.set('build', workerVersion(binding));
      const worker = new SharedWorker(url, {name, extendedLifetime: true});
      const port = worker.port;
      const readers = new Set();
      const entry = {binding, scope, name, readers, close, subscribe, latest: undefined,
        setPage(page) {
          if (entry.page === page) return;
          entry.page = page;
          entry.latest = withoutPage(entry.latest);
          entry.scope = {...entry.scope,includeOwnerProfile:true};
          port.postMessage({needOwnerProfile:true,favoritePage:page});
        },
        needProfile() {
          if (!shareHead || entry.scope?.includeOwnerProfile) return;
          entry.scope = {...entry.scope,includeOwnerProfile:true};
          port.postMessage({needOwnerProfile:true});
        }};
      function subscribe(owner) {
        entry.scope = owner;
        entry.page = requestedPage(owner);
        port.postMessage({options: binding.options, uid: owner.uid, login: owner.login,
          ...(shareHead && !owner.favoriteIds && !owner.ownerPageIds && {sharedHead:true}),
          ...(owner.includeOwnerProfile && {includeOwnerProfile:true}),
          ...(entry.page !== null && {favoritePage:entry.page}),
          ...(owner.favoriteIds && {favoriteIds:owner.favoriteIds}),
          ...(owner.ownerPageIds && {ownerPageIds:owner.ownerPageIds})});
      }
      active = entry;
      // A blocked worker script or unavailable IndexedDB must not strand a reader.
      const startup = setTimeout(() => close('fallback'), 3500);
      function close(reason, retainFavorites = false) {
        if (active !== entry) return;
        active = null;
        clearTimeout(entry.retirement);
        clearTimeout(startup);
        port.postMessage(retainFavorites ? 'retainFavorites' : 'stop');
        port.close();
        if (reason && !readers.size) failed = {scope:entry.scope, binding, reason};
        if (reason) for (const reader of readers) reader(reason);
        readers.clear();
        entry.latest = undefined;
        window.hauauPrivateGalleryStart?.refreshOwnerPortrait?.();
      }
      worker.onerror = port.onmessageerror = () => close('fallback');
      port.onmessage = ({data}) => {
        if (active !== entry) return;
        if (data === 'listening') { clearTimeout(startup); return; }
        if (data === 'fallback' || data?.error) { close(data); return; }
        // A page switch or released reader can race an earlier message in flight.
        entry.latest = entry.page != null && data?.favoritePageRequest === entry.page ? data : withoutPage(data);
        window.hauauPrivateGalleryStart?.refreshOwnerPortrait?.();
        for (const reader of readers) reader(entry.latest);
      };
      if (scope) subscribe(scope);
      else port.postMessage({options: binding.options, warm: true});
      return entry;
    } catch (_) { return null; }
  }
  function matches(entry, scope) {
    return entry?.scope && entry.scope.project === scope.project && entry.scope.uid === scope.uid &&
      entry.scope.login === scope.login;
  }
  function sameQuery(entry,scope) {
    return matches(entry,scope) && JSON.stringify(entry.scope.favoriteIds) === JSON.stringify(scope.favoriteIds) &&
      JSON.stringify(entry.scope.ownerPageIds) === JSON.stringify(scope.ownerPageIds);
  }
  return {
    suspend(restoring, retainFavorites = false) {
      if (!active) return;
      const readers = [...active.readers];
      active.close(null,!restoring && retainFavorites);
      if (restoring && readers.length) window.addEventListener('pageshow', () => {
        for (const reader of readers) reader('fallback');
      }, {once: true});
    },
    discardPrepared() { if (active && !active.readers.size) active.close(); },
    name(scope) { return matches(active, scope) ? active.name : undefined; },
    favoriteIds(scope) { return matches(active,scope) ? active.scope.favoriteIds : undefined; },
    ownerPageIds(scope) { return matches(active,scope) ? active.scope.ownerPageIds : undefined; },
    rows(scope) { return matches(active, scope) ? active.latest?.rows : undefined; },
    profile(scope) { return matches(active, scope) ? active.latest?.ownerProfile : undefined; },
    favoritePage(scope) {
      if (!matches(active,scope) || active.page == null || active.latest?.favoritePageRequest !== active.page ||
          (Number.isSafeInteger(scope.favoritePage) && scope.favoritePage !== active.page)) return undefined;
      return active.latest.favoritePage;
    },
    holdRows(scope, onState = () => {}) {
      if (!matches(active,scope) || typeof active.latest?.rows !== 'string') return null;
      // This call can only join the query already serving the visible list.
      return this.listen(active.binding,{...active.scope,favoritePage:null},onState);
    },
    warm(binding) {
      if (active || failed) return;
      if (!shareHead) return connect(binding,null);
      // An unscoped warm port must not replace another tab's running list.
      try {
        const owner = JSON.parse(localStorage.getItem('hauau.profile.login.'+binding.options.projectId));
        if (owner?.member === true && owner.project === binding.options.projectId && owner.uid && Number.isSafeInteger(owner.login)) {
          const entry = connect(binding,null,headName(binding,owner));
          if (entry) entry.warmScope = owner;
        }
      } catch (_) {}
    },
    prepare(binding, scope, name) {
      if (failed && sameQuery(failed, scope) && sameBinding(failed.binding, binding)) return;
      if (active && sameBinding(active.binding, binding)) {
        if (sameQuery(active, scope)) {
          if (scope.includeOwnerProfile) active.needProfile();
          return;
        }
        if (!active.scope && (!name || active.name === name) &&
            (!active.warmScope || matches({scope:active.warmScope},scope))) return active.subscribe(scope);
      }
      if (active?.readers.size) return;
      active?.close();
      if (!name || (typeof name === 'string' && /^[0-9a-f-]{36}$/.test(name))) {
        connect(binding, scope, name);
      }
    },
    listen(binding, scope, callback) {
      if (failed) {
        const previous = failed;
        failed = null;
        if (sameQuery(previous, scope) && sameBinding(previous.binding, binding)) {
          if (!previous.reason.error) return null;
          callback('error', previous.reason.error);
          return () => {};
        }
      }
      if (active && !active.scope && sameBinding(active.binding, binding) &&
          (!active.warmScope || matches({scope:active.warmScope},scope))) active.subscribe(scope);
      if (active && (!sameQuery(active, scope) || !sameBinding(active.binding, binding))) {
        active.close('fallback');
      }
      const entry = active || connect(binding, scope);
      if (!entry) return null;
      const page = requestedPage(scope);
      if (page !== null) entry.setPage(page);
      else if (scope.includeOwnerProfile) entry.needProfile();
      function send(data) {
        if (data === 'fallback') callback('fallback', '');
        else if (data?.error) callback('error', data.error);
        else if (data === null || (scope.includeOwnerProfile && !data.ownerProfile) ||
            (page !== null && (entry.page !== page || data.favoritePageRequest !== page))) callback('pending', '');
        else if (typeof data.rows !== 'string') callback(page === null ? 'pending' : 'page', '');
        else callback('rows', data.rows);
      }
      send.page = page;
      entry.readers.add(send);
      clearTimeout(entry.retirement);
      if (entry.latest !== undefined) send(entry.latest);
      return (handoffMs = 0) => {
        entry.readers.delete(send);
        if (active !== entry) return;
        if (entry.readers.size) {
          if (page !== null && page === entry.page) {
            const remaining = [...entry.readers].reverse().find(reader => reader.page != null);
            entry.setPage(remaining?.page ?? null);
          }
          return;
        }
        if (entry.scope.favoriteIds && handoffMs > 0) {
          // The Flutter header can precede its confirmed membership response.
          entry.retirement = setTimeout(entry.close,Math.min(handoffMs,5000));
        } else entry.close();
      };
    }
  };
}
window.hauauAvatarConnection = createOwnerAvatarConnection(true);
window.hauauOwnerPageConnection = createOwnerAvatarConnection();
window.hauauFavoriteOwnerConnection = createOwnerAvatarConnection();
