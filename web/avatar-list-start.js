// Restore confirmed card previews for the same sign-in. The owner listener
// updates the same rows. Opening a destination only needs its avatar ID.
(() => {
  const route = () => location.hash.split('?')[0];
  const isRoot = () => ['', '#', '#/'].includes(route());
  const bindingKey = 'hauau.start.firebase.v1';
  const reloadKey = 'hauau.avatarList.reload';
  const isProfileRoute = () => ['#/my-profile', '#/seller-onboarding'].includes(route());
  const profileLoginKey = project => 'hauau.profile.login.' + project;
  let firstFrame = false;
  let host = document.querySelector('#avatar-list-start, #home-start:not([data-owner-avatar],[data-gallery-avatar]), #section-start');
  let ownerFavoriteEntry = !host && isOwnerFavoriteAddress(location.hash) ? location.hash : null;
  let user = null;
  let authResolved = false;
  let disconnected = !navigator.onLine;
  let observedAuth = null;
  let project = null;
  let unsubscribe;
  let identity;
  let reloadOwner = typeof warmProfileReload === 'function' ? warmProfileReload() : null;
  let liveListRequired = typeof ownerListHandoff !== 'undefined' && ownerListHandoff?.workerOnly ? ownerListHandoff : null;
  let validatingOwnerList = false;
  let previewGlyphs, previewTitles;
  let storedToolsLocale;
  const previewPages = new Set(['chat','facts','gallery','playlists','moments','edit','members','reports']);
  let previewReceiver, pendingOpen;
  const sameScope = (a, b) => !!a && !!b && a.project === b.project && a.uid === b.uid && a.login === b.login;
  function dispatchPreviewOpen() {
    if (!pendingOpen || !previewReceiver) return;
    const {card, action, scope} = pendingOpen;
    const current = activeScope();
    if (!host?.contains(card) || host.hidden || disconnected || !sameScope(scope,current) ||
        !sameScope(current,previewReceiver.owner) || route() !== '#/avatar-list') {
      pendingOpen = null;
      return;
    }
    const position = startupListPosition(host,current);
    const id = card.dataset.row;
    const displayed = cachedCards(current,position.search,position.page).find(row => row.id === id);
    if (!displayed) { pendingOpen = null; return; }
    // A worker row can arrive before Dart's copy. Wait for the live receiver
    // when it cannot yet select the right public/private destination itself.
    if (!previewReceiver.ready && !cachedPart('list',current)?.some(row =>
        row?.id === id && row.preview?.public === displayed.public)) return;
    pendingOpen = null;
    previewReceiver.open('open:' + action,id);
  }
  let reloadTimer;
  const reloadWindowMs = 5000;
  // Carry only the last uncommitted click through an immediate reload. The
  // destination still goes through Flutter's normal publication/access readers.
  try {
    sessionStorage.removeItem('hauau.home.opening');
    const saved = JSON.parse(sessionStorage.getItem('hauau.home.listReload') || 'null');
    // Measure the reload itself. Flutter startup and role verification may
    // still be in progress well after the new document arrived.
    if (performance.getEntriesByType('navigation')[0]?.type !== 'reload' ||
        !Number.isFinite(saved?.at) || Math.abs(performance.timeOrigin - saved.at) >= reloadWindowMs) {
      sessionStorage.removeItem('hauau.home.listReload');
    }
  } catch (_) {}
  window.addEventListener('pagehide', event => {
    if (event.persisted || !navigator.onLine || !passwordAccepted()) return;
    try {
      const path = route();
      if (path !== '#/favorites' && path !== '#/avatar-list') return;
      const queued = path === '#/favorites' ? favoriteOpen :
        pendingOpen?.action === 'chat' ? {...pendingOpen.scope,id:pendingOpen.card.dataset.row} : null;
      const opening = json(sessionStorage.getItem('hauau.home.opening'));
      const intent = queued?.id ? queued : opening?.route === path ? opening : null;
      if (!intent?.id || !sameScope(intent,json(storage('localStorage',profileLoginKey(intent.project))))) return;
      const {project,uid,login,id} = intent;
      sessionStorage.setItem('hauau.home.listReload', JSON.stringify({project,uid,login,id,route:path,at:Date.now()}));
    } catch (_) {}
  });
  const storage = (store, key) => {
    try { return window[store].getItem(key); } catch (_) { return null; }
  };
  const json = value => { try { return JSON.parse(value); } catch (_) { return null; } };
  const passwordAccepted = () =>
    !['www.hauau.de', 'hauau.de'].includes(location.hostname) ||
    storage('localStorage', 'flutter.web_password_verified') === 'true';

  const releaseConfig = json(document.getElementById('hauau-firebase-release')?.textContent);

  async function buildBinding() {
    const domain = location.hostname;
    let project;
    if (['hauau.de', 'www.hauau.de', 'hauau-prod.web.app', 'hauau-prod.firebaseapp.com'].includes(domain)) project = 'hauau-prod';
    if (['hauau-dev.web.app', 'hauau-dev.firebaseapp.com'].includes(domain)) project = 'hauau-dev';
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(domain);
    if (!project && !local) return null;
    if (releaseConfig && /^release-\d+$/.test(releaseConfig.build)) {
      if (project && releaseConfig.options.projectId !== project) return null;
      return {project: releaseConfig.options.projectId, build: releaseConfig.build};
    }
    // The executing bootstrap identifies its own build. Downloading another
    // copy could inspect a different release during a hosting update.
    if (!document.documentElement.dataset.hauauRelease && document.readyState !== 'complete') {
      await new Promise(resolve => {
        document.querySelector('script[src^="flutter_bootstrap.js"]')?.addEventListener('load', resolve, {once:true});
        window.addEventListener('load', resolve, {once:true});
      });
    }
    const release = document.documentElement.dataset.hauauRelease;
    if (release) return {project, build: 'release-' + release};
    // The same development port can serve either entry point. DDC serves a
    // small generated library that imports the selected main directly.
    if (local) {
      const debug = await fetch('web_entrypoint.dart.lib.js', {cache: 'no-cache'});
      if (debug.ok && /javascript/.test(debug.headers.get('content-type') || '')) {
        const entry = (await debug.text()).match(/importLibrary\(["']package:sunriza26\/(main(?:_dev|_prod)?)\.dart["']/);
        if (entry) {
          const dev = entry[1] !== 'main_prod';
          const name = dev ? 'firebase_options_dev' : 'firebase_options_hauau_prod';
          const config = await fetch('packages/sunriza26/' + name + '.dart.lib.js', {cache: 'no-cache'});
          const etag = config.ok && config.headers.get('etag');
          return etag ? {project: dev ? 'hauau-dev' : 'hauau-prod', build: entry[1] + '-' + etag} : null;
        }
      }
    }
    return null;
  }
  const pageBinding = () => identity ??= buildBinding().catch(() => null);

  function accountScope(account, projectId) {
    const login = Date.parse(account?.metadata?.lastSignInTime);
    return projectId && account?.uid && Number.isFinite(login) ? {project:projectId, uid:account.uid, login} : null;
  }

  // Capture the exact FlutterFire sign-in that supplied the displayed profile.
  // The callback rechecks it synchronously as the old document is unloaded.
  let boundProfile, profileReload, requestedProfileEdit;
  function openRequestedEdit() {
    if (!requestedProfileEdit) return;
    if (location.hash !== '#/my-profile' || !sameScope(requestedProfileEdit,
        json(storage('localStorage', profileLoginKey(requestedProfileEdit.project))))) {
      requestedProfileEdit = null;
      return;
    }
    const edit = document.querySelector('flt-platform-view > div:not([inert]) [data-edit-personal]:enabled');
    if (!edit || !sameScope(requestedProfileEdit, boundProfile?.scope) || !boundProfile.current()) return;
    requestedProfileEdit = null;
    edit.click();
  }
  window.hauauRenderProfilePart = (slot, part, state, onAction) => {
    renderProfilePart(slot, part, state, onAction);
    if (requestedProfileEdit && part === 'personal' && onAction) requestAnimationFrame(openRequestedEdit);
  };
  let boundFavorites, returningFavorites, favoriteReload, favoriteOpen, stopReloadRows, stopPageRows;
  const favoriteEntry = typeof warmFavoriteReload === 'function' ? warmFavoriteReload() : null;
  let pendingFavoriteOwnerPaint = !!(favoriteEntry?.requestFavoritePage || favoriteEntry?.worker && favoriteEntry.favorites?.rows.some(row => row.owned));
  let awaitingFavoritePage = pendingFavoriteOwnerPaint || favoriteEntry?.favorites?.rows.every(row => row.isPublic === true) === true;
  let finishFavoriteSection, expectedRows, rowPaintObserver;
  function endFavoriteHome(section) {
    if (!section?.favoriteHomeViewer) return;
    delete section.favoriteHomeViewer;
    delete section.favoriteHomeClick;
    delete section.favoriteHomeRows;
    section.releaseFavoriteHomeRows?.();
    delete section.releaseFavoriteHomeRows;
  }
  function holdingFavoritesForHome(section, scope) {
    if (!section?.favoriteHomeViewer) return false;
    const target = route();
    const opening = json(storage('sessionStorage','hauau.home.opening'));
    const pending = !section.favoriteHomeClick || favoriteOpen?.id ||
      (opening?.route === target && sameScope(scope,opening));
    if ((target === '#/home' || (target === '#/favorites' && pending)) &&
        navigator.onLine && !disconnected && sameScope(section.favoriteHomeViewer,scope) &&
        sameScope(scope,favoriteReload)) return true;
    endFavoriteHome(section);
    if (target === '#/home') removeSection(section);
    return false;
  }
  function stopRowPaint() {
    rowPaintObserver?.disconnect();
    rowPaintObserver = null;
    document.removeEventListener('load', checkRowPaint, true);
    document.removeEventListener('error', checkRowPaint, true);
    window.removeEventListener('hashchange', checkRowPaint);
  }
  function checkRowPaint() {
    if (finishFavoriteSection?.favoriteHomeViewer && holdingFavoritesForHome(finishFavoriteSection,activeScope())) return;
    if (route() !== '#/favorites' || !navigator.onLine || !passwordAccepted() ||
        authResolved && !sameScope(favoriteEntry,json(window.hauauAvatarViewer?.()))) {
      stopRowPaint();
      awaitingFavoritePage = false;
      if (finishFavoriteSection) { removeSection(finishFavoriteSection); finishFavoriteSection = null; }
      return;
    }
    if (!expectedRows || pendingFavoriteOwnerPaint) return;
    // Platform views attach after Flutter paints the row background and star.
    // A failover icon is also a complete result for a failed image.
    if (Object.keys(expectedRows).length) {
      const visible = node => {
        const box = node.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < window.innerHeight;
      };
      const names = [...document.querySelectorAll('flt-platform-view [data-favorite-name]')]
        .filter(node => Object.hasOwn(expectedRows,node.dataset.favoriteName) && node.textContent && visible(node));
      if (!names.length) return;
      if (favoriteEntry.worker || favoriteEntry.requestFavoritePage) {
        const section = finishFavoriteSection || document.getElementById('section-start');
        const links = [...(section?.querySelectorAll('[data-owned-favorite]') || [])].filter(visible);
        if (links.some(link => Object.hasOwn(expectedRows, link.dataset.ownedFavorite) && !names.some(node =>
          node.dataset.favoriteName === link.dataset.ownedFavorite &&
          node.textContent === link.querySelector('b').textContent))) return;
      }
      const portraits = [...document.querySelectorAll('flt-platform-view [data-favorite-portrait]')].filter(visible);
      if (names.some(node => expectedRows[node.dataset.favoriteName] && !portraits.some(slot => {
        const img = slot.querySelector('img');
        return slot.dataset.favoritePortrait === node.dataset.favoriteName &&
          (img?.complete && img.naturalWidth > 0 || slot.querySelector('svg'));
      }))) return;
    }
    stopRowPaint();
    expectedRows = null;
    awaitingFavoritePage = false;
    if (finishFavoriteSection) { removeSection(finishFavoriteSection); finishFavoriteSection = null; }
    window.hauauHeroMedia?.favoriteRowsReady();
  }
  function finishFavoriteOwnerPaint() {
    if (!pendingFavoriteOwnerPaint) return;
    pendingFavoriteOwnerPaint = false;
    window.hauauHeroMedia?.favoriteRowsReady();
    if (finishFavoriteSection) checkRowPaint();
  }
  window.hauauFavoritePagePainted = value => {
    if (!awaitingFavoritePage || route() !== '#/favorites') return;
    expectedRows = json(value);
    if (!expectedRows) return;
    const saved = favoriteEntry?.favorites?.rows;
    if (finishFavoriteSection && saved && (!saved.every(row => Object.hasOwn(expectedRows,row.id)) ||
        saved.some(row => row.avatarImageUrl && !expectedRows[row.id]))) expectedRows = {};
    checkRowPaint();
    if (!awaitingFavoritePage || rowPaintObserver) return;
    rowPaintObserver = new MutationObserver(checkRowPaint);
    rowPaintObserver.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['style','src']});
    document.addEventListener('load',checkRowPaint,true);
    document.addEventListener('error',checkRowPaint,true);
    window.addEventListener('hashchange',checkRowPaint);
  };
  function favoriteOwnerSource(scope) {
    return typeof window.hauauFavoriteOwnerConnection?.rows(scope) === 'string'
      ? window.hauauFavoriteOwnerConnection : window.hauauAvatarConnection;
  }
  function ownedFavorites(scope, source) {
    if (!scope || !navigator.onLine || !passwordAccepted()) return [];
    const connection = source || favoriteOwnerSource(scope);
    let rows = json(connection?.rows(scope));
    const targeted = window.hauauFavoriteOwnerConnection;
    // A different window need not contain the outgoing row. For IDs that
    // both windows cover, the targeted live result can also withdraw it.
    const ids = source && targeted !== connection && targeted?.favoriteIds?.(scope);
    if (Array.isArray(ids) && Array.isArray(rows)) {
      const current = json(targeted.rows(scope));
      if (Array.isArray(current)) rows = rows.filter(row => !ids.includes(row.id)).concat(current);
    }
    return Array.isArray(rows) ? rows.filter(row => row.userId === scope.uid && !row.deleting && row.isPublic !== true) : [];
  }
  window.hauauHoldFavoriteOwners = (project,uid,login,visibleIds) => {
    const scope = {project,uid,login};
    if (!sameScope(scope,json(window.hauauAvatarViewer?.())) ||
        !navigator.onLine || !passwordAccepted() || !Array.isArray(visibleIds) ||
        !visibleIds.length || visibleIds.length > 10) return null;
    const connection = favoriteOwnerSource(scope);
    if (!ownedFavorites(scope).some(row => visibleIds.includes(row.id))) return null;
    const release = connection?.holdRows(scope);
    return release ? () => release(route() === '#/favorites' ? reloadWindowMs : 0) : null;
  };
  window.hauauOwnedFavoriteRows = (project,uid,login,feedId) => {
    const scope = {project,uid,login};
    if (!sameScope(scope,json(window.hauauAvatarViewer?.()))) return '[]';
    const rows = ownedFavorites(scope);
    if (feedId) {
      const row = rows.find(row => row.id === feedId);
      if (!row) return '[]';
      const {id,userId,firstName,nickname,lastName,firstNamePublic,nicknamePublic,lastNamePublic,
        role,greetingText,shortBio,avatarImageUrl,imageUrls,createdAt,updatedAt,publicationEpoch,
        ghostGallery,hasCircles,publishedCircleCount} = row;
      return JSON.stringify([{id,userId,isPublic:false,feedConfirmed:true,firstName,nickname,lastName,
        firstNamePublic,nicknamePublic,lastNamePublic,role,greetingText,shortBio,avatarImageUrl,imageUrls,
        createdAt,updatedAt,publicationEpoch,ghostGallery,hasCircles,publishedCircleCount,
        training:{heroVideoUrl:row.training?.heroVideoUrl}, imageTimeline:{explorerVisible:row.imageTimeline?.explorerVisible}}]);
    }
    return JSON.stringify(rows.map(({id,firstName,nickname,userId,avatarImageUrl,imageUrls}) =>
      ({id,firstName,nickname,userId,avatarImageUrl:avatarImageUrl || imageUrls?.find(Boolean),isPublic:false})));
  };
  // Flutter can finish its frame before the browser lays out its platform
  // views. Keep this particular header and preview until those views paint.
  window.hauauHoldProfileStart = part => {
    if (!isProfileRoute()) return null;
    const section = document.getElementById('section-start');
    const header = section?.querySelector('[data-start-profile-back]');
    if (!header) return null;
    const visible = part === 'photo' ? section.querySelector('[data-profile-photo] img:not([hidden])') :
      section.querySelector('[data-profile-part="' + part + '"]');
    // Flutter may not attach a platform view outside the scroll viewport.
    const footer = document.querySelector('.hauau-start-nav:not([hidden])');
    const bottom = footer?.getBoundingClientRect().top || window.innerHeight;
    if (!visible || visible.getBoundingClientRect().top >= bottom) return null;
    const pending = header.pendingParts ??= new Set();
    const ready = () => {
      if (pending.delete(ready) && !pending.size) header.finishProfile?.();
    };
    pending.add(ready);
    return ready;
  };
  let pressedSection, deferredSection;
  function removeSection(section) {
    if (!section) return;
    endFavoriteHome(section);
    const cover = section.querySelector('[data-favorite-rows] > #home-start');
    if (cover) window.hauauAdoptFavoriteCover?.(cover.dataset.publicAvatar);
    section.remove();
  }
  window.hauauFinishSection = (homeReady = false) => {
    const section = document.getElementById('section-start');
    if (homeReady) {
      if (!section?.favoriteHomeViewer || route() !== '#/home') return;
      finishFavoriteSection = null;
      stopRowPaint();
      removeSection(section);
      return;
    }
    const profile = section?.querySelector('[data-start-profile-back]');
    if (profile) {
      const queuedTab = document.documentElement.dataset.hauauNextTab;
      if (!isProfileRoute() || queuedTab) {
        removeSection(section);
        return;
      }
      if (profile.finishProfile) return;
      profile.finishProfile = (back = false) => {
        if (!section.isConnected || !section.contains(profile)) return;
        if (!back && isProfileRoute()) requestedProfileEdit = section.profileEdit;
        removeSection(section);
        if (back) {
          if (navOwner) selectTab(navOwner, 0);
          else location.hash = profile.hash;
        } else if (requestedProfileEdit) requestAnimationFrame(openRequestedEdit);
      };
      if (!profile.pendingParts?.size) profile.finishProfile();
      else if (document.querySelector('flutter-view')) {
        // After Flutter's frame, let layout and its ResizeObserver finish.
        // An offscreen or detached slot may never report a size. It must not
        // leave a full-screen preview over an already interactive view.
        requestAnimationFrame(() => requestAnimationFrame(() => profile.finishProfile()));
      }
      return;
    }
    if (section?.favoriteHomeViewer && holdingFavoritesForHome(section,activeScope())) return;
    if (section && section === pressedSection) deferredSection = section;
    else if (awaitingFavoritePage && !Number.isInteger(favoriteOpen?.page) && route() === '#/favorites' && section &&
        (section.querySelector('[data-favorite-rows]') || favoriteEntry?.requestFavoritePage) && sameScope(favoriteEntry,activeScope())) {
      finishFavoriteSection = section;
      window.addEventListener('hashchange', checkRowPaint);
    }
    else removeSection(section);
  };
  window.hauauBindFavoriteReload = (project, uid, login, read, notify, returning) => {
    if (!read) return;
    const binding = {scope:{project, uid, login}, read, notify};
    if (returning) {
      returningFavorites = binding;
      return () => { if (returningFavorites === binding) returningFavorites = null; };
    }
    boundFavorites = binding;
    return () => { if (boundFavorites === binding) boundFavorites = null; };
  };
  window.hauauFavoriteReload = (project, uid, login) =>
    route() === '#/favorites' && passwordAccepted() && navigator.onLine &&
    sameScope(favoriteReload, {project, uid, login}) &&
    sameScope(favoriteReload, json(storage('localStorage', profileLoginKey(project))))
      ? JSON.stringify(favoriteReload.favorites) : '';
  window.hauauTakeFavoriteOpen = () => {
    const intent = favoriteOpen;
    favoriteOpen = undefined;
    if (intent?.id && host?.favoriteHomeClick) queueMicrotask(() => {
      if (host?.favoriteHomeClick && !holdingFavoritesForHome(host,activeScope())) {
        window.hauauFinishSection();
        checkRowPaint();
      }
    });
    return route() === '#/favorites' && sameScope(boundFavorites?.scope, intent) ? intent.id : '';
  };
  window.hauauTakeFavoritePage = () => {
    if (!Number.isInteger(favoriteOpen?.page) || route() !== '#/favorites' ||
        !sameScope(boundFavorites?.scope, favoriteOpen)) return -1;
    const page = favoriteOpen.page;
    favoriteOpen = undefined;
    return page;
  };
  window.hauauBindProfileReload = (project, uid, login, current) => {
    const scope = {project, uid, login};
    try {
      if (!current || !sameScope(requestedProfileEdit, scope)) requestedProfileEdit = null;
      if (current) {
        boundProfile = {scope, current};
        localStorage.setItem(profileLoginKey(project), JSON.stringify({...scope, member:true}));
      } else {
        if (sameScope(boundProfile?.scope, scope)) boundProfile = null;
        if (sameScope(scope, json(storage('localStorage', profileLoginKey(project))))) {
          localStorage.removeItem(profileLoginKey(project));
        }
      }
    } catch (_) {}
  };

  // Transfer only an already visible, verified view across a direct reload.
  // Cold starts, copied tabs, history restores and incompatible workers use fresh authentication.
  window.addEventListener('pagehide', event => {
    try {
      sessionStorage.removeItem(reloadKey);
      if (event.persisted || (!isProfileRoute() && route() !== '#/avatar-list' && route() !== '#/favorites') || !navigator.onLine || !passwordAccepted()) return;
      const saved = releaseConfig || json(sessionStorage.getItem(bindingKey));
      if (route() === '#/favorites') {
        const scope = boundFavorites?.scope;
        for (const binding of [boundFavorites, returningFavorites]) {
          const current = binding?.scope;
          if (!current || !saved?.build || saved.options.projectId !== current.project ||
              !sameScope(current,json(storage('localStorage',profileLoginKey(current.project))))) continue;
          const scope = current;
          const favorites = json(binding.read());
          if (favorites) {
            const owned = favorites.rows.some(row => row.owned);
            const favoriteIds = owned ? window.hauauFavoriteOwnerConnection?.favoriteIds(scope) : undefined;
            const worker = owned ? (favoriteIds ? window.hauauFavoriteOwnerConnection : window.hauauAvatarConnection)?.name(scope) : undefined;
            sessionStorage.setItem(reloadKey, JSON.stringify({...scope, favorites, favoriteIds, worker, route:route(), build:saved.build, at:Date.now()}));
            return;
          }
        }
        // Flutter can bind before it has painted its first list. During that gap
        // only carry the still-visible HTML page, within its original deadline.
        const previous = favoriteReload;
        const viewer = authResolved ? json(window.hauauAvatarViewer()) : reloadOwner;
        const livePage = previous?.requestFavoritePage && viewer && window.hauauAvatarConnection?.favoritePage?.(viewer);
        if (previous?.route === route() && previous.build === saved?.build &&
            previous.project === saved.options.projectId && Date.now() >= previous.at &&
            (livePage || Date.now() - previous.at < reloadWindowMs) && sameScope(previous, viewer) &&
            (!scope || sameScope(scope, previous)) &&
            sameScope(previous, json(storage('localStorage', profileLoginKey(previous.project)))) &&
            host?.isConnected && !host.hidden && host.querySelector('[data-favorite-rows]') &&
            !Number.isInteger(favoriteOpen?.page)) {
          const ids = livePage ? livePage.ids : cachedPart('favoriteIds', previous);
          const {page, rows} = previous.favorites;
          const currentPage = livePage ? livePage.page : cachedPart('favoritePage', previous) ?? 0;
          if (!Array.isArray(ids) || page !== currentPage) return;
          const visibleIds = livePage ? ids : ids.slice(page * 10, (page + 1) * 10);
          const retained = rows.filter(row => visibleIds.includes(row.id));
          if (!visibleIds.length || !visibleIds.every(id => retained.some(row => row.id === id))) return;
          const handoff = {...previous,...(livePage && {at:Date.now()}),favorites:{...previous.favorites,
            pages:livePage ? livePage.pages : Math.ceil(ids.length / 10), rows:retained}};
          if (!retained.some(row => row.owned)) {
            delete handoff.worker;
            delete handoff.favoriteIds;
          }
          sessionStorage.setItem(reloadKey, JSON.stringify(handoff));
        }
        return;
      }
      if (isProfileRoute()) {
        // A visible same-login preview can precede Flutter's document listener.
        // Its live Firebase session can confirm the viewer until Flutter binds it.
        const scope = boundProfile?.scope ?? json(window.hauauAvatarViewer());
        if (scope && (!boundProfile || boundProfile.current()) && saved?.build && saved.options.projectId === scope.project &&
            sameScope(scope, json(storage('localStorage', profileLoginKey(scope.project)))) &&
            cachedPart('personal', scope)) {
          sessionStorage.setItem(reloadKey, JSON.stringify({...scope, route:route(), build:saved.build, at:Date.now()}));
        } else if (!scope && profileReload?.route === route() && profileReload.build === saved?.build &&
            (!authResolved || sameScope(profileReload, json(window.hauauAvatarViewer()))) &&
            sameScope(profileReload, json(storage('localStorage', profileLoginKey(profileReload.project)))) &&
            cachedPart('personal', profileReload) &&
            Date.now() >= profileReload.at && Date.now() - profileReload.at < reloadWindowMs) {
          // Flutter can release the startup DOM before the first snapshot.
          // Keep the original deadline, even across several interrupted starts.
          sessionStorage.setItem(reloadKey, JSON.stringify(profileReload));
        }
        return;
      }
      // A second reload can precede Firebase's local sign-in callback. Only
      // retain the original, still-live worker lease inside its first deadline.
      if (reloadOwner?.worker && !authResolved && !reloadOwner.route &&
          reloadOwner.build === saved?.build && reloadOwner.project === saved.options?.projectId &&
          Date.now() >= reloadOwner.at && Date.now() - reloadOwner.at < reloadWindowMs &&
          sameScope(reloadOwner,json(storage('localStorage',profileLoginKey(reloadOwner.project)))) &&
          host?.id === 'avatar-list-start' && host.isConnected && !host.hidden &&
          window.hauauAvatarConnection?.name(reloadOwner) === reloadOwner.worker &&
          typeof window.hauauAvatarConnection?.rows(reloadOwner) === 'string') {
        sessionStorage.setItem(reloadKey, JSON.stringify(reloadOwner));
        return;
      }
      const app = observedAuth?.app || window.firebase_core?.getApps().find(a => a.name === '[DEFAULT]');
      if (!app || !saved?.build || saved.options?.appId !== app.options.appId || saved.options.projectId !== app.options.projectId) return;
      const user = (observedAuth || window.firebase_auth?.getAuth(app))?.currentUser;
      const scope = accountScope(user, app.options.projectId);
      if (!scope || user.isAnonymous) return;
      const list = cachedPart('list',scope);
      const row = document.querySelector('.hauau-avatar-list[data-live] [data-row] [data-list-action=chat]:enabled');
      const visible = row?.getBoundingClientRect().height &&
        list?.some(entry => entry?.id === row.closest('[data-row]').dataset.row && entry.preview);
      const connection = window.hauauAvatarConnection;
      const worker = connection?.name(scope);
      // The confirmed query can arrive before the first button mounts.
      const retainList = !!worker && typeof connection.rows?.(scope) === 'string';
      if (visible || retainList) {
        const view = visible ? row.closest('.hauau-avatar-list') : null;
        sessionStorage.setItem(reloadKey, JSON.stringify({...scope, build:saved.build, at:Date.now(),
          worker, retainList, workerOnly:!visible, ownerWorker:saved.ownerFeedWorker, sdk:saved.sdk, appId:saved.options.appId,
          pageWorker:window.hauauOwnerPageConnection?.name(scope),
          ownerPageIds:window.hauauOwnerPageConnection?.ownerPageIds(scope),
          glyphs:view?.avatarGlyphs, titles:view?.avatarTitles}));
      }
    } catch (_) { /* A missing tab cache falls back to the normal sign-in check. */ }
    finally {
      const saved = json(storage('sessionStorage',reloadKey));
      window.hauauOwnerPageConnection?.suspend(event.persisted, !!saved?.pageWorker);
      window.hauauFavoriteOwnerConnection?.suspend(event.persisted, !!saved?.worker && !!saved.favoriteIds);
      // The next document can reattach this account's bounded query even
      // when a reload preceded the first rows. No cached row gains access.
      const pendingOwner = route() === '#/avatar-list' ? ownerTabPreview?.owner
        : route() === '#/favorites' && favoriteEntry?.requestFavoritePage ? favoriteEntry : null;
      const keepHead = pendingOwner && navigator.onLine && passwordAccepted() &&
        sameScope(pendingOwner,json(storage('localStorage',profileLoginKey(pendingOwner.project)))) &&
        window.hauauAvatarConnection?.name(pendingOwner);
      window.hauauAvatarConnection?.suspend(event.persisted, !!keepHead || (!!saved?.worker && !saved.favoriteIds &&
        (saved.retainList === true || saved.route === '#/favorites')));
    }
  });

  window.hauauSubscribeAvatarRows = (projectId, uid, login, emit, favoriteIds, ownerWindow, ownerPageIds) => {
    const core = window.firebase_core;
    const app = core?.getApps().find(a => a.name === '[DEFAULT]');
    const release = document.documentElement.dataset.hauauRelease;
    if (!app || !release || !passwordAccepted() || !navigator.onLine) return null;
    const owner = accountScope(window.firebase_auth?.getAuth(app).currentUser, app.options.projectId);
    if (!sameScope(owner, {project:projectId, uid, login})) return null;
    const binding = {build:'release-' + release, options:app.options, sdk:core.SDK_VERSION, ownerFeedWorker:releaseConfig?.ownerFeedWorker};
    if (favoriteIds) {
      if (!Array.isArray(favoriteIds) || !favoriteIds.length || favoriteIds.length > 10) return null;
      return window.hauauFavoriteOwnerConnection?.listen(binding,{...owner,favoriteIds},emit) || null;
    }
    if (ownerPageIds) {
      if (!Array.isArray(ownerPageIds) || !ownerPageIds.length || ownerPageIds.length > 4) return null;
      return window.hauauOwnerPageConnection?.listen(binding,{...owner,ownerPageIds},emit) || null;
    }
    return ownerWindow ? window.hauauAvatarConnection?.listen(binding,owner,emit) || null : null;
  };

  // Flutter invokes this only after checking the configured Firebase app.
  async function rememberApp() {
    const core = window.firebase_core;
    const app = core?.getApps().find(a => a.name === '[DEFAULT]');
    if (!app || !/^\d+\.\d+\.\d+$/.test(core.SDK_VERSION)) return;
    const bound = await pageBinding();
    if (!bound || (bound.project && app.options.projectId !== bound.project)) return;
    // Only the public SDK configuration is shared across visits.
    const config = {build: bound.build, sdk: core.SDK_VERSION, options: app.options, ownerFeedWorker:releaseConfig?.ownerFeedWorker};
    try {
      if (route() === '#/avatar-list' && !validatingOwnerList && passwordAccepted() && navigator.onLine) {
        window.hauauAvatarConnection?.warm(config);
      }
      const binding = JSON.stringify(config);
      sessionStorage.setItem(bindingKey, binding);
      localStorage.setItem(bindingKey, binding);
    } catch (_) {}
    if ((host?.isConnected || (isRoot() && !firstFrame) ||
        storage('localStorage', profileLoginKey(app.options.projectId))) && window.firebase_auth) {
      observeAuth(app, window.firebase_auth, config);
    }
  }
  function initializeAuth(app, sdk) {
    const restored = window.hauauHomeModules?.session;
    if (restored?.app === app) return restored;
    // Match firebase_auth_web's getAuthInstance. getAuth() installs the JS
    // defaults and prevents FlutterFire from initializing this same app.
    return sdk.initializeAuth(app, {
      errorMap: sdk.debugErrorMap,
      persistence: [sdk.indexedDBLocalPersistence, sdk.browserLocalPersistence, sdk.browserSessionPersistence],
      popupRedirectResolver: sdk.browserPopupRedirectResolver
    });
  }
  window.hauauAvatarViewer = () => {
    if (!authResolved) return undefined;
    // Flutter still owns this SDK instance after releaseStartup detaches its listener.
    const app = observedAuth?.app || window.firebase_core?.getApps().find(a => a.name === '[DEFAULT]');
    if (!app || app.options.projectId !== project) return null;
    const current = (observedAuth || window.firebase_auth?.getAuth(app))?.currentUser;
    const owner = accountScope(current, project);
    return owner && !current.isAnonymous ? JSON.stringify(owner) : null;
  };
  function observeAuth(app, sdk, config) {
    const auth = initializeAuth(app, sdk);
    if (observedAuth === auth) return;
    unsubscribe?.();
    observedAuth = auth;
    project = app.options.projectId;
    // Load code alongside session restoration. Never make a media request
    // until the active non-anonymous account has been confirmed below.
    const homeFunctions = window.hauauPrepareHomeMedia && /^\d+\.\d+\.\d+$/.test(releaseConfig?.sdk) &&
      config?.sdk === releaseConfig.sdk
      ? window.hauauHomeModules?.functions ??
        import('https://www.gstatic.com/firebasejs/' + config.sdk + '/firebase-functions.js').catch(() => null)
      : null;
    unsubscribe = sdk.onAuthStateChanged(auth, current => {
      const next = current && auth.currentUser === current ? current : null;
      const owner = accountScope(next, project);
      const previousOwner = accountScope(user, project) || json(storage('localStorage', profileLoginKey(project)));
      if (previousOwner && !sameScope(owner, previousOwner)) {
        const prefix = 'owner.portrait.v1.' + JSON.stringify([project, previousOwner.uid, previousOwner.login]) + '.';
        try {
          for (const key of Object.keys(localStorage)) {
            if (key.startsWith(prefix)) localStorage.removeItem(key);
          }
        } catch (_) {}
      }
      if (host && ((!next && route() !== '#/explore') || (authResolved && next !== user))) {
        delete host.dataset.openMenu;
      }
      if (!next || (reloadOwner && !sameScope(reloadOwner, accountScope(next, project)))) {
        if (typeof finishOwnerListPaint === 'function' && route() === '#/avatar-list') finishOwnerListPaint();
        window.hauauAvatarConnection?.discardPrepared();
      }
      authResolved = true;
      clearTimeout(reloadTimer);
      reloadOwner = null;
      user = next;
      if (favoriteEntry && !sameScope(owner,favoriteEntry)) finishFavoriteOwnerPaint();
      if (finishFavoriteSection && !sameScope(owner,favoriteEntry)) checkRowPaint();
      if (favoriteReload && !sameScope(owner, favoriteReload)) {
        favoriteReload = favoriteOpen = null;
        window.hauauWarmFavorite?.('');
      }
      try {
        if (owner) localStorage.setItem(profileLoginKey(project), JSON.stringify({...owner, member:!next.isAnonymous}));
        else localStorage.removeItem(profileLoginKey(project));
      } catch (_) {}
      window.dispatchEvent(new Event('hauau-avatar-viewer'));
      // Reuse the resolved default app. FlutterFire owns this auth instance.
      if (next && !next.isAnonymous && homeFunctions) {
        window.hauauPrepareHomeMedia?.(app, () => homeFunctions);
      }
      if (owner && route() === '#/avatar-list' && !validatingOwnerList && navigator.onLine && passwordAccepted()) {
        if (!window.hauauAvatarConnection?.name?.(owner)) window.hauauAvatarConnection?.prepare(config, owner);
      }
      renderOwner();
    }, () => {
      if (typeof finishOwnerListPaint === 'function' && route() === '#/avatar-list') finishOwnerListPaint();
      window.hauauAvatarConnection?.discardPrepared();
      if (host) delete host.dataset.openMenu;
      authResolved = true;
      clearTimeout(reloadTimer);
      reloadOwner = null;
      user = null;
      if (finishFavoriteSection) checkRowPaint();
      try { localStorage.removeItem(profileLoginKey(project)); } catch (_) {}
      window.dispatchEvent(new Event('hauau-avatar-viewer'));
      renderOwner();
    });
  }
  function watchFavoriteStart(binding, scope) {
    const connection = window.hauauAvatarConnection;
    const page = scope.favorites?.page ?? cachedPart('favoritePage',scope) ?? 0;
    function update(state, raw) {
      if (state === 'pending') {
        favoriteReload = null;
        renderOwner();
        return;
      }
      const membership = connection?.favoritePage?.(scope);
      if (state === 'page' && membership?.ids.length && !favoriteReload) return;
      if ((state !== 'rows' && state !== 'page') || !membership) {
        favoriteReload = null;
        renderOwner();
        finishFavoriteOwnerPaint();
        return;
      }
      // Only this authenticated five-row owner window may supply private
      // presentation. An absent profile stays a navigable membership ID.
      const owners = new Map((json(raw) || []).filter(row => row.userId === scope.uid)
        .map(row => [row.id,row]));
      const displayedOwners = host?.favoriteHomeRows ? ownedFavorites(scope,host.favoriteHomeRows) : [];
      const rows = membership.ids.map(id => {
        const row = owners.get(id);
        if (!row && displayedOwners.some(owner => owner.id === id)) return {id,owned:true,firstName:'Avatar'};
        if (!row) return Date.now() - scope.at < reloadWindowMs &&
          scope.favorites?.rows.find(item => item.id === id && item.isPublic === true) || {id};
        if (row.deleting) return {id};
        if (row.isPublic !== true) return {id,owned:true,firstName:'Avatar'};
        const publicName = row.nicknamePublic === true && row.nickname || row.firstNamePublic === true && row.firstName;
        return {id,isPublic:true,firstName:publicName || 'Avatar',
          ...(Number.isSafeInteger(row.publicationEpoch) && {publicationEpoch:row.publicationEpoch}),
          avatarImageUrl:row.avatarImageUrl || row.imageUrls?.find(Boolean),hasFeedVideo:!!row.training?.heroVideoUrl};
      });
      const favorites = {page:membership.page,pages:membership.pages,rows,
        previousLabel:scope.favorites?.previousLabel,nextLabel:scope.favorites?.nextLabel};
      const worker = connection.name(scope);
      if (JSON.stringify(favoriteReload?.favorites) !== JSON.stringify(favorites)) {
        favoriteReload = {...scope,favorites,worker,favoriteIds:undefined};
      }
      renderOwner();
    }
    const stop = connection?.listen(binding,{...scope,includeOwnerProfile:true,favoritePage:page},update);
    if (!stop) {
      // A browser without SharedWorker can still use the same-login public
      // rows from its visible page. Private entries contain identifiers only.
      if (scope.favorites && Date.now() - scope.at < reloadWindowMs) favoriteReload = scope;
      finishFavoriteOwnerPaint();
    }
    return stop;
  }
  async function restoreAuth() {
    const requestOwnerPage = typeof ownerListHandoff !== 'undefined' && ownerListHandoff?.requestOwnerPage === true;
    const handoff = reloadOwner || (typeof ownerListHandoff !== 'undefined' && ownerListHandoff ? ownerListHandoff :
      typeof favoriteEntry !== 'undefined' && (favoriteEntry?.favorites || favoriteEntry?.requestFavoritePage)
        ? favoriteEntry : json(storage('sessionStorage', reloadKey)));
    try { sessionStorage.removeItem(reloadKey); } catch (_) {}
    const saved = releaseConfig || json(storage('sessionStorage', bindingKey) || storage('localStorage', bindingKey));
    if (!saved || !passwordAccepted() || !/^\d+\.\d+\.\d+$/.test(saved.sdk)) {
      if (requestOwnerPage) finishOwnerListPaint();
      if (handoff?.requestFavoritePage) finishFavoriteOwnerPaint();
      return;
    }
    validatingOwnerList = route() === '#/avatar-list' && (!!handoff?.worker || requestOwnerPage);
    const bound = await pageBinding();
    validatingOwnerList = false;
    if (!bound || saved.build !== bound.build || (bound.project && saved.options?.projectId !== bound.project) ||
        (requestOwnerPage && !sameScope(handoff,json(storage('localStorage',profileLoginKey(handoff.project)))))) {
      if (requestOwnerPage) finishOwnerListPaint();
      if (handoff?.requestFavoritePage) finishFavoriteOwnerPaint();
      return;
    }
    const tools = json(storage('sessionStorage','hauau.avatarList.tools'));
    if (tools?.build === bound.build) {
      previewGlyphs = tools.glyphs;
      previewTitles = tools.titles;
    }
    const viewer = handoff?.route && json(storage('localStorage', profileLoginKey(handoff.project)));
    const sectionReload = handoff && (isProfileRoute() || route() === '#/favorites') && handoff.route === route() &&
      (!isProfileRoute() || viewer?.member === true) && sameScope(handoff, viewer);
    const ownerListReload = route() === '#/avatar-list' && handoff && !handoff.route;
    const changedOwnerBuild = ownerListReload && handoff.build !== bound.build &&
      typeof ownerListHandoff !== 'undefined' && ownerListHandoff?.worker === handoff.worker;
    const compatibleWorker = handoff?.build === bound.build || (handoff?.ownerWorker &&
      handoff.ownerWorker === saved.ownerFeedWorker && handoff.sdk === saved.sdk && handoff.appId === saved.options.appId);

    const confirmedListViewer = (ownerListReload || sectionReload && route() === '#/favorites') && authResolved &&
      sameScope(handoff, json(window.hauauAvatarViewer()));
    if (handoff && typeof handoff.uid === 'string' && handoff.uid && Number.isSafeInteger(handoff.login) &&
        ((!ownerListReload && route() !== '#/favorites') || navigator.onLine) && (!authResolved || confirmedListViewer) &&
        (sectionReload || ownerListReload) && (handoff.build === bound.build || changedOwnerBuild) &&
        handoff.project === saved.options.projectId && (requestOwnerPage || handoff.requestFavoritePage ||
          performance.getEntriesByType('navigation')[0]?.type === 'reload') &&
        Number.isSafeInteger(handoff.at) && handoff.at <= Date.now() && Date.now() - handoff.at < reloadWindowMs) {
      if (!authResolved) reloadOwner = handoff;
      if (sectionReload && isProfileRoute()) profileReload = handoff;
      const position = (changedOwnerBuild || requestOwnerPage) && cachedPart('position', handoff);
      const savedPage = (position?.page > 0 || position?.search) &&
        ownerListPage(handoff, position.search || '', position.page || 0);
      // The old tab may have reached this page before its second live reader
      // opened. Its IDs identify what to revalidate, never what to display.
      const ownerPageIds = handoff.pageWorker ? handoff.ownerPageIds : savedPage?.ids;
      const pageScope = ownerListReload && Array.isArray(ownerPageIds) && ownerPageIds.length > 0 &&
        ownerPageIds.length <= 4 && ownerPageIds.every(id => typeof id === 'string' && id && !id.includes('/'))
        ? {...handoff, ownerPageIds} : null;
      const waitFor = new Set(pageScope ? ['head','page'] : ['head']);
      function finishedPart(part) {
        waitFor.delete(part);
        if (waitFor.size || typeof finishOwnerListPaint !== 'function') return;
        // A newly opened tab can receive its server rows while still hidden.
        // activeScope() intentionally paints no owner data in that state.
        if (document.hidden) {
          document.addEventListener('visibilitychange', () => {
            renderOwner();
            finishOwnerListPaint();
          }, {once:true});
        } else finishOwnerListPaint();
      }
      function ownerRows(state, part) {
        if (state !== 'rows') liveListRequired = handoff;
        renderOwner();
        if (state === 'rows') finishedPart(part);
        else if (state !== 'pending' && typeof finishOwnerListPaint === 'function') finishOwnerListPaint();
      }
      if (!sectionReload) {
        if (handoff.workerOnly || changedOwnerBuild) liveListRequired = handoff;
        const first = handoff.ownerPageIds ? {...handoff,ownerPageIds:undefined} : handoff;
        window.hauauAvatarConnection?.prepare(saved, first, compatibleWorker ? handoff.worker : undefined);
        if (handoff.retainList && (handoff.worker || requestOwnerPage)) {
          stopReloadRows = window.hauauAvatarConnection?.listen(saved,first,state => ownerRows(state,'head'));
          if (!stopReloadRows) finishedPart('head');
        }
      }
      if (pageScope) {
        window.hauauOwnerPageConnection?.prepare(saved,pageScope,compatibleWorker ? handoff.pageWorker : undefined);
        stopPageRows = window.hauauOwnerPageConnection?.listen(saved,pageScope,state => ownerRows(state,'page'));
        if (!stopPageRows) finishedPart('page');
      }
      if ((changedOwnerBuild || requestOwnerPage) && !authResolved) {
        reloadOwner = {...handoff,build:bound.build,ownerWorker:saved.ownerFeedWorker,sdk:saved.sdk,
          appId:saved.options.appId,workerOnly:true,worker:window.hauauAvatarConnection?.name(handoff),
          pageWorker:window.hauauOwnerPageConnection?.name(handoff), ownerPageIds:pageScope?.ownerPageIds};
      }
      if (sectionReload && route() === '#/favorites' && handoff.requestFavoritePage) {
        stopReloadRows = watchFavoriteStart(saved,handoff);
      } else if (sectionReload && route() === '#/favorites' && Array.isArray(handoff.favorites?.rows) &&
          handoff.favorites.rows.length <= 10) {
        favoriteReload = handoff;
        if (handoff.worker && handoff.favorites.rows.some(row => row.owned)) {
          const connection = handoff.favoriteIds ? window.hauauFavoriteOwnerConnection : window.hauauAvatarConnection;
          connection?.prepare(saved,handoff,handoff.worker);
          stopReloadRows = connection?.listen(saved,handoff,state => {
            renderOwner();
            if (state === 'fallback' || state === 'error') finishFavoriteOwnerPaint();
          });
          if (!stopReloadRows) finishFavoriteOwnerPaint();
        }
      }
      previewGlyphs = handoff.glyphs || previewGlyphs;
      previewTitles = handoff.titles || previewTitles;
      if (!authResolved && !requestOwnerPage && !handoff.requestFavoritePage) reloadTimer = setTimeout(() => {
        reloadOwner = null;
        window.hauauAvatarConnection?.discardPrepared();
        renderOwner();
      }, handoff.at + reloadWindowMs - Date.now());
      renderOwner();
    } else if (route() === '#/avatar-list' && navigator.onLine) {
      const owner = authResolved && json(window.hauauAvatarViewer());
      if (owner && owner.project === saved.options.projectId) {
        if (!window.hauauAvatarConnection?.name?.(owner)) window.hauauAvatarConnection?.prepare(saved,owner);
      }
      else window.hauauAvatarConnection?.warm(saved);
    }
    const base = 'https://www.gstatic.com/firebasejs/' + saved.sdk + '/firebase-';
    const warm = window.hauauHomeModules;
    const modules = warm?.sdk === saved.sdk && await warm.auth;
    // Match FlutterFire's WebKit ordering for the editor. Both files are
    // preloaded together, but Auth must see an evaluated app module.
    const [core, sdk] = modules || (route() === '#/avatar-details'
      ? [await import(base + 'app.js'), await import(base + 'auth.js')]
      : await Promise.all([import(base + 'app.js'), import(base + 'auth.js')]));
    if (!releaseConfig && !host?.isConnected && (!isRoot() || firstFrame)) return;
    const app = core.getApps().find(a => a.name === '[DEFAULT]') || core.initializeApp(saved.options);
    if (app.options.projectId !== saved.options.projectId || app.options.appId !== saved.options.appId) return;
    if (host?.isConnected || isRoot() || storage('localStorage', profileLoginKey(app.options.projectId))) {
      observeAuth(app, sdk, saved);
    }
    if (!host?.isConnected && !isRoot()) {
      const auth = initializeAuth(app, sdk);
      if (document.getElementById('private-chat-start')) {
        window.hauauBindChatStartAuth?.(listener => sdk.onAuthStateChanged(auth, account =>
          listener(account && !account.isAnonymous && account === auth.currentUser
            ? accountScope(account,app.options.projectId) : null), () => listener(null)));
      }
    }
  }
  window.addEventListener('hauau-firebase-ready', () => { rememberApp().catch(() => {}); }, {once:true});
  window.addEventListener('flutter-first-frame', () => { firstFrame = true; }, {once:true});

  const icons = {
    members: 'M16 11c1.66 0 3-1.34 3-3s-1.34-3-3-3c-.32 0-.63.05-.91.14a5 5 0 0 1 0 5.72c.28.09.59.14.91.14zM9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm7.32.03c1.2.86 1.68 2.01 1.68 3.47V19h4v-2.5c0-2.1-3.78-3.2-5.68-3.47z',
    reports: 'M4 3h10l1 2h6v11h-8l-1-2H6v7H4zm2 2v7h7.24l1 2H19V7h-5.24l-1-2z',
    person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8m0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4',
    refresh: 'M17.65 6.35A7.95 7.95 0 0 0 12 4a8 8 0 1 0 7.93 9h-2.02A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4z',
    photo: 'M3 3h18v18H3zm2 2v14h14V5zm7 1a3 3 0 1 1 0 6 3 3 0 0 1 0-6m0 7c2.7 0 6 1.4 6 3.5V18H6v-1.5C6 14.4 9.3 13 12 13',
    video: 'M3 6h13v5l5-5v12l-5-5v5H3zm2 2v8h9V8z'
  };
  const symbol = name => '<svg aria-hidden="true" viewBox="0 0 24 24"><path fill="currentColor" fill-rule="evenodd" d="' + icons[name] + '"/></svg>';
  const portrait = '<span data-portrait aria-hidden="true">' + symbol('person') + '</span>';
  const {cachedPortrait, isPortrait, portraitPrefix} = ownerPortraitCache;
  const preparingPortraits = new Map();
  function currentListOwner(scope) {
    if (!passwordAccepted() || !navigator.onLine) return false;
    const app = observedAuth?.app || window.firebase_core?.getApps().find(a => a.name === '[DEFAULT]');
    if (!app || app.options.projectId !== scope.project) return false;
    const viewer = (observedAuth || window.firebase_auth?.getAuth(app))?.currentUser;
    return viewer?.isAnonymous === false && sameScope(accountScope(viewer,scope.project),scope);
  }
  function takePreparedPortrait(slot,key) {
    const request = preparingPortraits.get(key);
    if (!request) return false;
    if (request.claimed) {
      // Both mounted lists can need the same portrait before decoding ends.
      // Share the pending load and never move the first list's visible node.
      const copy = document.createElement('img');
      copy.alt = '';
      copy.decoding = 'sync';
      if (request.image.dataset.photoKey) copy.dataset.photoKey = key;
      slot.replaceChildren(copy);
      request.ready.then(() => {
        if (copy.parentElement !== slot || !currentListOwner(request.owner)) return;
        const source = request.image;
        if (source.naturalWidth || source.src) {
          copy.onerror = () => {
            if (copy.parentElement === slot) slot.innerHTML = symbol('person');
          };
          copy.src = source.src;
        }
      });
      return true;
    }
    request.claimed = true;
    slot.replaceChildren(request.image);
    return true;
  }
  function savePortrait(key, value) {
    try { localStorage.setItem(key, value); }
    catch (_) { sessionStorage.setItem(key, value); }
  }
  // OwnerAvatarRow.photoKey uses the same account and SHA-256 of [avatar ID, URL].
  async function ownerPortraitKey(owner,id,url) {
    const revision = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([id,url])));
    return portraitPrefix(owner) +
      Array.from(new Uint8Array(revision), byte => byte.toString(16).padStart(2,'0')).join('');
  }
  window.hauauPrepareOwnerPortrait = async (owner, id, url, current, cachedOnly = false) => {
    if (!current() || !url) return null;
    const key = await ownerPortraitKey(owner,id,url);
    if (!current()) return null;
    const request = preparingPortraits.get(key) ||
      preparingPortraits.get(JSON.stringify([owner.project,owner.uid,owner.login,id,url]));
    if (request) {
      await request.ready;
      if (!current()) return null;
    }
    const stored = cachedPortrait(key);
    if (stored || cachedOnly) return stored || favoritePortraitThumb(owner,id,url);
    const response = await fetch(url,{cache:'force-cache'});
    if (!response.ok || !current()) return null;
    const bitmap = await createImageBitmap(await response.blob());
    try {
      if (!current()) return null;
      const thumbnail = encodePortrait(bitmap,bitmap.width,bitmap.height);
      if (isPortrait(thumbnail)) { savePortrait(key,thumbnail); return thumbnail; }
    } finally { bitmap.close(); }
    return null;
  };
  function encodePortrait(image,width,height) {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1,384 / Math.max(width,height));
    canvas.width = Math.max(1,Math.round(width * scale));
    canvas.height = Math.max(1,Math.round(height * scale));
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/webp',0.9);
  }
  function rememberPortrait(image, currentOwner) {
    const key = image.dataset.photoKey;
    if (!key || !image.naturalWidth) return;
    if (currentOwner) {
      if (!currentOwner()) return;
    } else {
      const app = window.firebase_core?.getApps().find(a => a.name === '[DEFAULT]');
      const list = json(storage('sessionStorage', 'owner.start.v1.' + app?.options.projectId + '.list'));
      if (!Array.isArray(list?.data) || !list.data.some(row => row.photoKey === key)) return;
    }
    try {
      if (isPortrait(image.src)) {
        if (!cachedPortrait(key)) savePortrait(key, image.src);
        return;
      }
      if (!image.crossOrigin) return;
      const thumbnail = encodePortrait(image,image.naturalWidth,image.naturalHeight);
      if (!isPortrait(thumbnail)) return;
      // Flutter can detach a platform view when a tab goes into the background.
      // Keep the displayed element on the local pixels as well as future cards.
      image.decoding = 'sync';
      image.src = thumbnail;
      savePortrait(key, thumbnail);
    } catch (_) { /* Storage and cross-origin canvas access are optional. */ }
  }
  function showPhoto(slot, url, photoKey, currentOwner) {
    const key = typeof photoKey === 'string' && photoKey.startsWith('owner.portrait.v1.') ? photoKey : '';
    const previous = slot.querySelector('img');
    if (key && previous?.dataset.photoKey === key) {
      if (url && previous.complete) {
        const saved = cachedPortrait(key);
        if (!saved) rememberPortrait(previous,currentOwner);
        else if (!isPortrait(previous.src) && isPortrait(saved)) {
          previous.decoding = 'sync';
          previous.src = saved;
        }
      }
      return;
    }
    if (url && previous?.getAttribute('src') === url) {
      previous.dataset.photoKey = key;
      if (previous.complete) rememberPortrait(previous,currentOwner);
      return;
    }
    if (key && url && takePreparedPortrait(slot,key)) return;
    const preview = cachedPortrait(key);
    if (!preview && (!url || !/^https?:\/\//i.test(url))) {
      previous?.remove();
      return;
    }
    const image = new Image();
    image.alt = '';
    image.dataset.photoKey = key;
    image.referrerPolicy = 'no-referrer';
    if (preview) {
      image.decoding = 'sync';
    } else {
      image.hidden = true;
      image.crossOrigin = 'anonymous';
      image.onerror = () => {
        // Legacy image hosts may allow display but not canvas access.
        if (!image.crossOrigin) {
          image.onerror = null;
          if (image.parentElement) image.parentElement.innerHTML = symbol('person');
          return;
        }
        image.removeAttribute('crossorigin');
        image.src = url;
      };
      image.onload = () => {
        image.hidden = false;
        if (image.parentElement) rememberPortrait(image,currentOwner);
      };
    }
    previous?.remove();
    image.src = preview || url;
    slot.append(image);
  }
  const listTemplate = document.getElementById('avatar-list-view');
  const homeTemplate = document.getElementById('home-intro');
  const nav = document.querySelector('.hauau-start-nav');
  const links = [...nav.children];
  let navOwner = null;
  let pendingFeedTab = nav.pendingFeedTab;
  let navObserver = null;
  let attachNavAfterStart = null;
  function updateNav(selected, labels) {
    links.forEach((link, index) => {
      if (selected === index) link.setAttribute('aria-current','page');
      else link.removeAttribute('aria-current');
      const caption = link.lastElementChild;
      const key = caption.dataset.label;
      if (labels?.[key] && labels[key] !== key) putText(caption, labels[key]);
    });
  }
  let ownerTabPreview;
  function stopOwnerTabPreview() {
    const preview = ownerTabPreview;
    ownerTabPreview = null;
    clearTimeout(preview?.timer);
    preview?.finish?.();
    preview?.stop?.();
  }
  function prepareOwnerTab(link) {
    if (link?.hash !== '#/avatar-list' || route() === '#/avatar-list' ||
        document.hidden || !window.hauauAvatarConnection || !navigator.onLine || !passwordAccepted()) return;
    const current = () => {
      const viewer = window.hauauAvatarViewer?.();
      return json(viewer === undefined ? startupMemberLogin() : viewer);
    };
    const owner = current();
    const connection = window.hauauAvatarConnection;
    if (!owner || !releaseConfig || owner.project !== releaseConfig.options.projectId || !connection) return;
    if (sameScope(ownerTabPreview?.owner,owner)) {
      queueMicrotask(ownerTabPreview.paint);
      return ownerTabPreview;
    }
    stopOwnerTabPreview();
    const detail = ownerFavoriteEntry && location.hash === ownerFavoriteEntry ? ownerFavoriteEntry : null;
    const preview = ownerTabPreview = {owner,detail,paint() {
      if (preview !== ownerTabPreview || route() !== '#/avatar-list' || document.hidden ||
          disconnected || !navigator.onLine || !passwordAccepted() ||
          !sameScope(owner,current()) ||
          typeof connection.rows(owner) !== 'string') return;
      if (!host && detail && ownerFavoriteEntry === detail) {
        host = document.createElement('div');
        document.body.append(host);
        document.body.append(nav);
        delete nav.dataset.live;
        nav.hidden = false;
        updateNav(1,currentLabels?.labels);
      }
      if (!host?.isConnected || host.hidden) return;
      if (!host.id || host.id === 'section-start') {
        // Replace the source and draw the verified rows within one browser task.
        if (!authResolved) reloadOwner = {...owner,workerOnly:true};
        host.id = 'avatar-list-start';
        mount();
      }
      if (host.id === 'avatar-list-start') renderOwner();
    }};
    // Join the same five-row query as Flutter. The stored login can start
    // the request; only the authenticated worker can supply its rows.
    const scope = {...owner,includeOwnerProfile:cachedPart('profile',owner)?.onboarded !== true};
    liveListRequired = owner;
    preview.ready = new Promise(resolve => { preview.finish = resolve; });
    preview.stop = connection.listen(releaseConfig,scope,state => {
      if (state !== 'pending') preview.finish();
      if (state === 'rows') preview.paint();
      else if (host?.id === 'avatar-list-start') renderOwner();
    });
    if (!preview.stop) preview.finish();
    queueMicrotask(preview.paint);
    preview.timer = setTimeout(() => {
      preview.finish();
      if (preview === ownerTabPreview && (route() !== '#/avatar-list' || host?.id !== 'avatar-list-start')) stopOwnerTabPreview();
    },reloadWindowMs);
    return preview;
  }
  nav.onpointerdown = event => {
    if (!nav.hidden && !nav.inert && !event.button && !event.metaKey && !event.ctrlKey &&
        !event.shiftKey && !event.altKey) prepareOwnerTab(event.target.closest('a'));
  };
  nav.onclick = event => {
    const link = event.target.closest('a');
    if (!link || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (nav.inert || nav.hidden) return;
    prepareOwnerTab(link);
    pendingOpen = null;
    const index = links.indexOf(link);
    if (index < 0) return;
    if (host?.id === 'section-start') {
      if (index === 0) {
        favoriteOpen = null;
        delete host.favoriteHomeClick;
        holdFavoritesForHome();
      } else if (host.favoriteHomeViewer) {
        endFavoriteHome(host);
        if (link.hash !== '#/favorites') host.querySelector('[data-favorite-rows]')?.remove();
      }
    }
    nav.pendingFeedTab = route().startsWith('#/feed/') && startupMemberLogin()
      ? {index,hash:location.hash,login:startupMemberLogin()} : null;
    if (navOwner) {
      pendingFeedTab = null;
      selectTab(navOwner,index);
    } else if (nav.pendingFeedTab) {
      // The authenticated Flutter page owns this transition even when the
      // source is a private owner cover and its player is still starting.
      pendingFeedTab = nav.pendingFeedTab;
    } else if (document.getElementById('private-chat-start') || publicAvatarVisit()) {
      location.hash = link.hash;
    } else {
      queueStartupTab(link.hash);
    }
  };
  let tabRequest = 0, pendingOwnerTab;
  function selectTab(owner,index) {
    if (index === 1 && pendingOwnerTab === owner && route() === links[1].hash) return;
    pendingOwnerTab = null;
    const request = ++tabRequest;
    const target = links[index].hash;
    const changed = route() !== target;
    const open = () => {
      if (changed) {
        requestedProfileEdit = null;
        const section = document.getElementById('section-start');
        if (section?.querySelector('[data-start-profile-back]')) removeSection(section);
        window.dispatchEvent(new Event('hauau-start-tab'));
      }
      owner(index);
    };
    const preview = index === 1 && changed && prepareOwnerTab(links[index]);
    if (!preview) { open(); return; }
    // A detail restored by a full reload has no mounted owner list beneath it.
    // Keep the current card painted until the list's own scoped reader answers.
    const address = () => history.replaceState(history.state,'',location.pathname + location.search + target);
    if (!preview.detail) address();
    pendingOwnerTab = owner;
    preview.ready.then(() => {
      if (tabRequest !== request) return;
      pendingOwnerTab = null;
      if (navOwner !== owner || (preview.detail ? location.hash !== preview.detail : route() !== target)) return;
      const viewer = window.hauauAvatarViewer?.();
      if (!sameScope(preview.owner,json(viewer === undefined ? startupMemberLogin() : viewer))) return;
      if (preview.detail) {
        // Changing the address releases the private player. Paint its already
        // confirmed destination in the same task as the navigation.
        delete nav.pendingFeedTab;
        address();
        preview.paint();
      }
      open();
    });
  }
  function startNav(selected, visible) {
    if (navOwner) return;
    updateNav(selected, currentLabels?.labels);
    if (nav.parentNode !== document.body) document.body.append(nav);
    nav.hidden = !visible;
  }
  window.hauauUpdateNavigation = (owner, target, {active, selected, labels, direction}) => {
    if (!active) {
      if (navOwner === owner) nav.inert = true;
      return;
    }
    navOwner = owner;
    if (pendingFeedTab) {
      const intent = pendingFeedTab;
      requestAnimationFrame(() => {
        if (navOwner !== owner || pendingFeedTab !== intent) return;
        pendingFeedTab = null;
        if (intent.hash === location.hash && intent.login === startupMemberLogin()) {
          selectTab(owner,intent.index);
        }
      });
    }
    nav.inert = false;
    nav.dir = direction;
    updateNav(selected, labels);
    if (host?.isConnected && nav.parentNode === document.body) nav.hidden = false;
    if (!target || nav.parentNode === target) return;
    navObserver?.disconnect();
    const attach = () => {
      // Keep the footer above the startup surface until the Flutter content is uncovered.
      if (navOwner !== owner || (host?.isConnected && !host.hidden) || document.querySelector('#home-start:is([data-owner-avatar],[data-gallery-avatar])') || !target.isConnected || !target.clientHeight) return;
      attachNavAfterStart = null;
      navObserver?.disconnect();
      navObserver = null;
      const focused = nav.contains(document.activeElement) ? document.activeElement : null;
      target.append(nav);
      nav.dataset.live = '';
      nav.hidden = false;
      focused?.focus({preventScroll:true});
    };
    attachNavAfterStart = attach;
    navObserver = new ResizeObserver(attach);
    navObserver.observe(target);
    attach();
  };
  window.hauauReleaseNavigation = owner => {
    if (navOwner !== owner) return;
    navObserver?.disconnect();
    navObserver = navOwner = attachNavAfterStart = null;
    nav.hidden = true;
    nav.inert = false;
    delete nav.dataset.live;
    nav.remove();
  };

  let currentLabels = null;
  const labelKeys = [...(listTemplate.innerHTML + homeTemplate.innerHTML + document.getElementById('home-empty').innerHTML + nav.innerHTML).matchAll(/data-label="([^"]+)"/g)].map(m => m[1]);
  labelKeys.push('navigation.menu', 'avatars.setup.next', 'avatars.setup.resume', 'access.openAvatar', 'feed.public', 'feed.private', 'storage.embed');
  labelKeys.push('avatars.details.prevPageTooltip','avatars.details.nextPageTooltip','favorites.empty');
  labelKeys.push('creatorLanding.heading', 'campaign.offers', 'profile', 'avatars.setup.back',
    'profile.personalData', 'profile.edit', 'menu.paymentMethods', 'payment.stripe', 'avatars.details.birthDateLabel',
    'profile.sellerDisconnected', 'profile.sellerConnected', 'seller.continue', 'seller.reconnectNotice', 'seller.confirmFees', 'seller.connect');
  function applyLabels(labels, code) {
    currentLabels = {labels, code};
    if (!host?.isConnected) return;
    if (!navOwner) {
      nav.dir = ['ar', 'he', 'fa'].includes(code) ? 'rtl' : 'ltr';
      for (const caption of nav.querySelectorAll('[data-label]')) {
        if (labels[caption.dataset.label]) putText(caption, labels[caption.dataset.label]);
      }
    }
    for (const item of host.querySelectorAll('[data-label]')) {
      if (labels[item.dataset.label]) putText(item, labels[item.dataset.label]);
    }
    for (const control of host.querySelectorAll('[data-favorite-page-label]')) {
      const label = labels[control.dataset.favoritePageLabel];
      if (label) control.setAttribute('aria-label',label);
    }
    if (labels['navigation.menu']) {
      host.querySelector('[data-home-menu], [data-section-menu]')?.setAttribute('aria-label', labels['navigation.menu']);
    }
    if (labels['avatars.setup.back']) {
      host.querySelector('[data-start-profile-back]')?.setAttribute('aria-label', labels['avatars.setup.back']);
    }
    host.lang = code;
    host.dir = ['ar', 'he', 'fa'].includes(code) ? 'rtl' : 'ltr';
    if (host.querySelector('[data-profile-preview]')) renderProfilePreview(activeScope());
  }
  function mount() {
    if (!host?.isConnected) return;
    host.classList.toggle('hauau-avatar-list', host.id === 'avatar-list-start');
    if (host.id === 'section-start') {
      if (!sectionLabels[route()]) { host.remove(); return; }
      mountSectionHeader(host, route());
      startNav(links.findIndex(link => link.hash === route()), route() !== '#/seller-onboarding');
      if (currentLabels) applyLabels(currentLabels.labels, currentLabels.code);
      return;
    }
    if (host.id === 'home-start') {
      if (!host.querySelector('[data-home-menu]')) host.replaceChildren(homeTemplate.content.cloneNode(true));
    } else {
      if (!host.querySelector('[data-rows]')) host.replaceChildren(listTemplate.content.cloneNode(true));
    }
    host.onclick = null;
    if (currentLabels) applyLabels(currentLabels.labels, currentLabels.code);
    host.querySelector('[data-home-menu]')?.addEventListener('click', () => {
      if (passwordAccepted() && (route() === '#/explore' || (!authResolved && returningOwnerShell) || ownerPart('profile')?.onboarded === true)) {
        host.dataset.openMenu = 'true';
      }
    });
    renderNavigation();
    if (!host.querySelector('input')) return;
    wireList(host);
  }

  function wireList(view) {
    view.oninput = event => {
      if (event.target.matches('input')) {
        if (view.onAvatarAction) view.onAvatarAction('search', event.target.value);
        else {
          event.target.dataset.searchEdited = 'true';
          renderOwner();
        }
      }
    };
    view.onclick = event => {
      const control = event.target.closest('button, nav a');
      if (!control || control.disabled) return;
      if (control.matches('nav a')) {
        if (view.onAvatarAction && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
          event.preventDefault();
          view.onAvatarAction('tab', control.hash);
        }
        return;
      }
      const guide = control.hasAttribute('data-start-guide');
      const action = guide ? 'guide' : control.dataset.listAction;
      const id = control.closest('[data-guide-owner]') ? view.dataset.guideId : control.closest('[data-row]')?.dataset.row;
      const publication = control.closest('[data-publication]');
      if (publication) {
        if (!view.onAvatarAction || publication.getAttribute('aria-busy') === 'true') return;
        publication.setAttribute('aria-busy', 'true');
        setPublicationSelection(control, action === 'set-live');
        control.disabled = true;
      }
      if (view.onAvatarAction) view.onAvatarAction(action, id || '');
      else if (guide && id) {
        delete view.dataset.listAction;
        view.dataset.openGuide = id;
        control.disabled = true;
      } else if (id && previewPages.has(action) && view === host) {
        pendingOpen = {card:control.closest('[data-row]'), action, scope:activeScope()};
        dispatchPreviewOpen();
      } else if (action === 'menu' || action === 'refresh' || action === 'previous' || action === 'next') {
        pendingOpen = null;
        view.dataset.listAction = action;
        if (action === 'previous' || action === 'next') control.disabled = true;
        delete view.dataset.openGuide;
      }
    };
  }

  function favoriteDisplayScope(login) {
    if (!login || !navigator.onLine || !passwordAccepted()) return null;
    const scope = json(login);
    if (!scope?.uid || !Number.isSafeInteger(scope.login) ||
        scope.project !== (releaseConfig?.options?.projectId || project)) return null;
    const viewer = window.hauauAvatarViewer();
    if (viewer === undefined) {
      const previous = json(storage('localStorage', profileLoginKey(scope.project)));
      if (previous?.member !== true || !sameScope(scope, previous)) return null;
    } else if (!sameScope(scope, json(viewer))) return null;
    return scope;
  }
  // The account profile owns favorite membership. Its saved IDs can paint a
  // star before Flutter attaches, but never authorize a write or private media.
  window.hauauLastFavoriteSelection = (login, id) => {
    const ids = id && cachedPart('favoriteIds', favoriteDisplayScope(login));
    return Array.isArray(ids) ? ids.includes(id) : null;
  };
  function activeScope() {
    if (!passwordAccepted() || document.hidden) return null;
    return authResolved ? accountScope(user === observedAuth?.currentUser ? user : null, project) : reloadOwner;
  }
  function ownerPart(part) { return cachedPart(part, activeScope()); }
  function renderProfilePreview(scope) {
    const owner = isProfileRoute() && (authResolved || reloadOwner?.route === route()) ? scope : null;
    drawProfilePreview(host, owner, currentLabels);
  }

  // The reload row and the interactive Flutter row use the same browser image.
  // Store only its 72px crop, as soon as the first successful load completes.
  const pendingPortraits = new Map();
  function favoritePortraitThumb(scope, id, url) {
    const saved = cachedPart('favoritePortrait.' + id, scope);
    return saved?.url === url && /^data:image\/(webp|png);base64,/.test(saved?.thumb)
      ? saved.thumb : null;
  }
  window.hauauFavoritePortraitSource = (login, id, url) =>
    id && url ? favoritePortraitThumb(favoriteDisplayScope(login), id, url) : null;
  function showFavoritePortrait(slot, scope, id, url, useStored = true) {
    slot.className = 'hauau-favorite-portrait';
    slot.setAttribute('aria-hidden', 'true');
    if (takePreparedPortrait(slot,JSON.stringify([scope.project,scope.uid,scope.login,id,url]))) return;
    const image = new Image();
    image.alt = '';
    image.decoding = 'sync';
    const part = 'favoritePortrait.' + id;
    const thumb = useStored && favoritePortraitThumb(scope, id, url);
    slot.replaceChildren(image);
    if (thumb) {
      image.onerror = () => {
        try { sessionStorage.removeItem('owner.start.v1.' + scope.project + '.' + part); } catch (_) {}
        if (image.parentElement === slot) showFavoritePortrait(slot, scope, id, url, false);
      };
      image.src = thumb;
      return;
    }

    // On the first visit from Home or the avatar, its public photo may already
    // be available even though this favorite has never been drawn before.
    let source = url;
    try {
      const owner = JSON.stringify({project:scope.project, uid:scope.uid, login:scope.login});
      if (releaseConfig?.options?.projectId === scope.project) {
        for (const visit of ['/home', id]) {
          const checkpoint = avatarPlayback.key(scope.project, visit, owner);
          const entry = json(storage('sessionStorage', checkpoint) || storage('localStorage', checkpoint));
          if (entry?.account === owner && entry.until > Date.now() && entry.selected === id && entry.thumb?.url === url &&
              entry.thumb.revision === entry.revision && /^data:image\/(webp|png|jpeg);base64,/.test(entry.thumb.frame)) {
            source = entry.thumb.frame;
            break;
          }
        }
      }
    } catch (_) {}
    const key = 'owner.start.v1.' + scope.project + '.' + part;
    pendingPortraits.set(key, image);
    image.onload = () => {
      if (pendingPortraits.get(key) !== image) return;
      pendingPortraits.delete(key);
      if (!currentListOwner(scope)) return;
      try {
        const side = Math.min(image.naturalWidth, image.naturalHeight);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 72;
        canvas.getContext('2d').drawImage(image, (image.naturalWidth - side) / 2,
          (image.naturalHeight - side) / 2, side, side, 0, 0, 72, 72);
        const thumb = canvas.toDataURL('image/webp', .9);
        sessionStorage.setItem(key, JSON.stringify({uid:scope.uid,login:scope.login,
          at:Date.now(),data:{url,thumb}}));
      } catch (_) { /* Display still works with a full or restricted tab store. */ }
    };
    image.onerror = () => {
      if (source !== url) {
        source = url;
        image.crossOrigin = 'anonymous';
        image.src = url;
      } else if (image.crossOrigin) {
        image.removeAttribute('crossorigin');
        image.src = url;
      } else {
        if (pendingPortraits.get(key) === image) pendingPortraits.delete(key);
        if (image.parentElement) image.parentElement.innerHTML = symbol('person');
      }
    };
    if (source === url) image.crossOrigin = 'anonymous';
    image.src = source;
  }
  // Offstage Flutter views may have no attached DOM node yet. Use the same
  // image requests and thumbnail stores as the live lists, scoped to this login.
  window.hauauPreloadListPortrait = (project, uid, login, id, url, ownerKey) => {
    const owner = {project,uid,login};
    const current = () => currentListOwner(owner);
    if (!current() || !id || !/^https?:\/\//i.test(url)) return;
    if (ownerKey ? !ownerKey.startsWith(portraitPrefix(owner)) || cachedPortrait(ownerKey)
                 : favoritePortraitThumb(owner,id,url)) return;
    const key = ownerKey || JSON.stringify([project,uid,login,id,url]);
    if (preparingPortraits.has(key)) return;
    const slot = document.createElement('span');
    if (ownerKey) showPhoto(slot,url,ownerKey,current);
    else showFavoritePortrait(slot,owner,id,url);
    const image = slot.firstElementChild;
    if (!image) return;
    let resolve;
    const ready = new Promise(done => { resolve = done; });
    const request = {image,owner,claimed:false,ready};
    preparingPortraits.set(key,request);
    const finish = () => {
      if (preparingPortraits.get(key) === request) preparingPortraits.delete(key);
      resolve();
    };
    image.addEventListener('load',finish,{once:true});
    image.addEventListener('error',finish,{once:true});
  };
  window.hauauShowFavoritePortrait = (slot, project, uid, login, id, url, ownerKey) => {
    slot.dataset.favoritePortrait = id;
    const owner = {project,uid,login};
    if (!ownerKey) return showFavoritePortrait(slot,owner,id,url);
    if (!ownerKey.startsWith(portraitPrefix(owner))) return;
    slot.className = 'hauau-favorite-portrait';
    const current = () => slot.isConnected && currentListOwner(owner);
    showPhoto(slot,url,ownerKey,current);
  };

  function holdFavoritesForHome() {
    const panel = host?.querySelector('[data-favorite-rows]');
    const scope = activeScope();
    if (route() !== '#/favorites' || host?.favoriteHomeViewer || !panel?.querySelector('a') ||
        disconnected || !navigator.onLine || !sameScope(scope,favoriteReload)) return;
    const {project,uid,login} = scope;
    host.favoriteHomeViewer = {project,uid,login};
    const source = panel.favoriteOwnerSource;
    if (source?.holdRows && panel.querySelector('[data-owned-favorite]')) {
      host.favoriteHomeRows = source;
      host.releaseFavoriteHomeRows = source.holdRows(scope,() => queueMicrotask(renderOwner));
      if (!host.releaseFavoriteHomeRows) delete host.favoriteHomeRows;
    }
  }
  function renderFavoritePreview(scope) {
    const main = host.querySelector('main');
    let panel = main?.querySelector('[data-favorite-rows]');
    if (!main || (route() !== '#/favorites' && !holdingFavoritesForHome(host,scope)) ||
        disconnected || !sameScope(scope, favoriteReload)) {
      panel?.remove();
      return;
    }
    const source = host.favoriteHomeRows || favoriteOwnerSource(scope);
    const privateRows = ownedFavorites(scope, source);
    const pageData = favoriteReload.favorites;
    // Counts and grant notifications can change without changing any visible row.
    const layout = JSON.stringify([scope.project,scope.uid,scope.login,pageData.page,pageData.pages,
      pageData.previousLabel,pageData.nextLabel,pageData.rows.map(row =>
        [row.id,!!row.owned,row.isPublic === true,row.firstName,row.avatarImageUrl,row.publicationEpoch])]);
    if (panel && panel.favoriteLayout !== layout) { panel.remove(); panel = null; }
    if (panel) { updateOwned(); return; }
    panel = document.createElement('div');
    panel.dataset.favoriteRows = '';
    panel.favoriteLayout = layout;
    panel.onpointerdown = event => {
      if (event.button !== 0 || !event.target.closest('a,button')) return;
      pressedSection = host;
      const release = new AbortController();
      const finish = up => {
        if (up.type !== 'blur' && up.pointerId !== event.pointerId) return;
        release.abort();
        pressedSection = null;
        const section = deferredSection;
        deferredSection = null;
        if (section) requestAnimationFrame(() => {
          if (!holdingFavoritesForHome(section,activeScope())) window.hauauFinishSection();
        });
      };
      for (const type of ['pointerup','pointercancel','blur']) {
        window.addEventListener(type, finish, {capture:true, signal:release.signal});
      }
    };
    for (const row of favoriteReload.favorites.rows) {
      if (typeof row.id !== 'string' || !row.id || row.id.includes('/')) continue;
      const link = document.createElement('a');
      link.href = '#/home';
      if (row.owned) link.dataset.ownedFavorite = row.id;
      const image = document.createElement('span');
      if (row.isPublic === true && /^https?:\/\//.test(row.avatarImageUrl)) {
        showFavoritePortrait(image, scope, row.id, row.avatarImageUrl);
      } else {
        image.className = 'hauau-favorite-portrait';
        image.setAttribute('aria-hidden', 'true');
        image.innerHTML = symbol('person');
      }
      const title = document.createElement('b');
      title.className = 'hauau-favorite-name';
      title.textContent = row.isPublic === true && row.firstName || 'Avatar';
      const star = document.createElement('i');
      star.setAttribute('aria-hidden', 'true');
      link.append(image, title, star);
      link.onclick = event => {
        if (event.button) return;
        event.preventDefault();
        if (route() === '#/favorites' && sameScope(activeScope(), favoriteReload)) {
          holdFavoritesForHome();
          if (host?.favoriteHomeViewer) host.favoriteHomeClick = true;
          favoriteOpen = {project:favoriteReload.project,uid:favoriteReload.uid,login:favoriteReload.login,id:row.id};
          if (sameScope(boundFavorites?.scope, favoriteOpen)) boundFavorites.notify?.();
        }
      };
      panel.append(link);
    }
    if (favoriteReload.requestFavoritePage && favoriteReload.favorites.pages === 0) {
      const empty = document.createElement('p');
      empty.dataset.label = 'favorites.empty';
      empty.textContent = currentLabels?.labels[empty.dataset.label] || '';
      panel.append(empty);
    }
    main.append(panel);
    function updateOwned() {
      panel.favoriteOwnerSource = source;
      for (const link of panel.querySelectorAll('[data-owned-favorite]')) {
        const row = privateRows.find(item => item.id === link.dataset.ownedFavorite);
        const image = link.querySelector('span'), title = link.querySelector('b');
        putText(title,row?.nickname || row?.firstName || 'Avatar');
        const url = row?.avatarImageUrl || row?.imageUrls?.find(Boolean);
        if (!url) {
          if (!image.querySelector('svg')) image.innerHTML = symbol('person');
          delete image.dataset.url;
        }
        else if (image.dataset.url !== url) {
          image.dataset.url = url;
          const current = () => image.isConnected && image.dataset.url === url &&
            sameScope(activeScope(),scope) && navigator.onLine;
          const photo = document.createElement('img');
          photo.alt = '';
          photo.decoding = 'sync';
          image.replaceChildren(photo);
          window.hauauPrepareOwnerPortrait(scope,row.id,url,current).then(src => {
            if (current()) photo.src = src || url;
          },() => { if (current()) photo.src = url; });
          photo.onload = photo.onerror = () => { if (current()) releaseWhenReady(); };
        }
      }
      releaseWhenReady();
    }
    function releaseWhenReady() {
      if (!favoriteReload?.worker) {
        if (favoriteReload?.requestFavoritePage) finishFavoriteOwnerPaint();
        return;
      }
      const source = favoriteReload.favoriteIds ? window.hauauFavoriteOwnerConnection : window.hauauAvatarConnection;
      const confirmed = typeof source?.rows(scope) === 'string' && (!favoriteReload.favoriteIds ||
        JSON.stringify(source.favoriteIds(scope)) === JSON.stringify(favoriteReload.favoriteIds));
      // An existing owner head may already contain the target. An unrelated
      // head cannot settle a still-pending query for the private favorite.
      if (!confirmed && favoriteReload.favorites.rows.some(row => row.owned &&
          !privateRows.some(item => item.id === row.id))) return;
      const photos = [...panel.querySelectorAll('[data-owned-favorite] img')];
      if (photos.every(img => img.hasAttribute('src') && img.complete)) finishFavoriteOwnerPaint();
    }
    updateOwned();
    const {page, pages, previousLabel, nextLabel} = favoriteReload.favorites;
    if (Number.isSafeInteger(pages) && page >= 0 && page < pages) {
      const pager = document.createElement('div');
      pager.className = 'hauau-favorite-pager';
      const button = (target, label, glyph, key, fallback) => {
        const control = document.createElement('button');
        control.type = 'button';
        control.textContent = glyph;
        control.dataset.favoritePageLabel = key;
        control.setAttribute('aria-label',currentLabels?.labels[key] || label || fallback);
        control.disabled = target < 0 || target >= pages;
        control.onclick = () => {
          if (route() !== '#/favorites' || !sameScope(activeScope(), scope)) return;
          favoriteOpen = {...scope, page:target};
          if (sameScope(boundFavorites?.scope, scope)) boundFavorites.notify?.();
        };
        return control;
      };
      pager.append(button(page - 1, previousLabel, '‹','avatars.details.prevPageTooltip','Vorherige Seite'),
        (page + 1) + ' / ' + pages,button(page + 1, nextLabel, '›','avatars.details.nextPageTooltip','Nächste Seite'));
      panel.append(pager);
    }
  }
  function renderNavigation(profile) {
    const avatar = !!publicAvatarVisit() || !!host?.dataset.homeLogin;
    const visible = avatar
      ? (authResolved ? !!user && !user.isAnonymous : returningAvatarMember())
      : (authResolved ? !!user && profile?.onboarded === true : returningOwnerShell || profile?.onboarded === true);
    startNav(host?.id === 'home-start' ? 0 : 1, route() !== '#/explore' && passwordAccepted() && visible);
  }
  function renderOwner() {
    if (!host && !isRoot()) return;
    const scope = activeScope();
    const profile = scope && (window.hauauAvatarConnection?.profile?.(scope) || cachedPart('profile', scope));
    if (!host && isRoot() && !firstFrame && profile?.onboarded === true && !window.holdFeedStartup?.()) {
      host = document.createElement('div');
      host.id = 'home-start';
      document.body.append(host);
      mount();
    }
    if (!host?.isConnected) return;
    if (host.id === 'section-start') {
      // The standalone seller route hands the public header to its profile or sign-in frame.
      renderProfilePreview(scope);
      renderFavoritePreview(scope);
      if (!passwordAccepted() || (authResolved && !user && route() !== '#/seller-onboarding')) host.remove();
      return;
    }
    renderNavigation(profile);
    if (host.id === 'home-start') {
      if (host.dataset.homeLogin) {
        if (!passwordAccepted() || (authResolved && host.dataset.homeLogin !== window.hauauAvatarViewer())) {
          host.remove();
          window.hauauHeroMedia?.reveal();
        }
        return;
      }
      if (!passwordAccepted() || (route() !== '#/explore' && profile?.onboarded === false)) {
        delete host.dataset.openMenu;
      }
      syncHomeIntro(host, project);
      if (isRoot() && !profile?.onboarded) host.remove();
      return;
    }
    const position = startupListPosition(host, scope);
    const rows = disconnected || !scope ? [] : cachedCards(scope, position.search, position.page);
    drawCards(host, null, rows, currentLabels?.labels || {}, {unknown:true, glyphs:previewGlyphs});
    const savedPage = ownerListPage(scope, position.search, position.page);
    drawListPages(host, position.page, savedPage?.pages, !!savedPage?.hasNext);
  }

  function startupListPosition(view, scope) {
    const field = view.querySelector('input');
    if (view.listSearchOwner && !sameScope(view.listSearchOwner, scope)) {
      delete field.dataset.searchEdited;
    }
    view.listSearchOwner = scope;
    const position = cachedPart('position', scope);
    const saved = typeof position?.search === 'string' ? position.search : '';
    if (field.dataset.searchEdited !== 'true' && field.value !== saved) field.value = saved;
    const page = field.value === saved && Number.isSafeInteger(position?.page) && position.page >= 0
      ? position.page : 0;
    return {search:field.value, page};
  }

  function takeListSearch(view, state) {
    const field = view.querySelector('input');
    const edited = field.dataset.searchEdited === 'true' &&
      (!view.listSearchOwner || sameScope(view.listSearchOwner, state.previewOwner));
    delete field.dataset.searchEdited;
    if (!edited) field.value = state.term;
    return edited && field.value !== state.term ? field.value : null;
  }

  function ownerListPage(scope, searchTerm, page) {
    const saved = cachedPart('listPage', scope);
    return saved && Array.isArray(saved.ids) && saved.ids.length <= 4 && saved.page === page &&
      typeof saved.search === 'string' && saved.search.trim().toLowerCase() === searchTerm.trim().toLowerCase()
      ? saved : null;
  }

  function drawListPages(view, page, pages, hasNext) {
    const controls = view.querySelector('[data-pages]');
    controls.hidden = page <= 0 && !hasNext;
    putText(controls.querySelector('span'), Number.isInteger(pages) && pages > 0
      ? (page + 1) + ' / ' + pages : String(page + 1));
    controls.querySelector('[data-list-action=previous]').disabled = page <= 0;
    controls.querySelector('[data-list-action=next]').disabled = !hasNext;
  }

  function cachedCards(scope, searchTerm, page = 0) {
    const profile = window.hauauAvatarConnection?.profile?.(scope) || cachedPart('profile', scope);
    if (!navigator.onLine || !passwordAccepted() || !profile?.onboarded) return [];
    const term = searchTerm.trim().toLowerCase();
    const size = 4;
    const savedPage = ownerListPage(scope, searchTerm, page);
    const first = json(window.hauauAvatarConnection?.rows?.(scope));
    const pageRows = json(window.hauauOwnerPageConnection?.rows?.(scope));
    if (Array.isArray(first) || Array.isArray(pageRows)) {
      // The first window and the remaining IDs of this page each have one
      // listener. Reassemble the confirmed page in its saved display order.
      if (page > 0 && !savedPage) return [];
      const live = [...(first || []), ...(pageRows || [])];
      const confirmed = savedPage ? savedPage.ids.map(id => live.find(row => row.id === id)) : [];
      const source = page === 0 ? [...(first || []), ...confirmed] : confirmed;
      const matches = source.filter(row => row?.userId === scope.uid && !row.deleting &&
        [row.firstName, row.nickname, row.lastName, row.city, row.postalCode, row.country]
          .join(' ').toLowerCase().includes(term));
      const ready = [];
      for (const row of matches) {
        if (!row.id || row.id === profile.guide || ready.some(card => card.id === row.id)) continue;
        const url = row.avatarImageUrl || row.imageUrls?.find(url => typeof url === 'string' && url.length);
        if (url) ready.push({id:row.id,name:[row.firstName,row.lastName].filter(Boolean).join(' '),
          nickname:row.nickname || '',public:row.isPublic === true,confirmedPhoto:url,owner:scope,
          // Same condition as AvatarData.openOptionalGuideStep for a row with a photo.
          canResume:!row.videoUrls?.length || !row.training?.heroVideoUrl});
        if (ready.length >= size) break;
      }
      return ready;
    }
    if (scope?.workerOnly || liveListRequired && sameScope(liveListRequired,scope)) return [];
    const list = cachedPart('list', scope);
    if (!Array.isArray(list)) return [];
    const prefix = 'owner.portrait.v1.' + JSON.stringify([scope.project, scope.uid, scope.login]) + '.';
    const previews = new Map();
    for (const entry of list) {
      const preview = entry?.preview;
      if (typeof entry?.id !== 'string' || !entry.id || entry.id === profile.guide ||
          typeof preview?.name !== 'string' || typeof preview.public !== 'boolean') continue;
      const nickname = typeof preview.nickname === 'string' ? preview.nickname : '';
      const photoKey = typeof entry.photoKey === 'string' && entry.photoKey.startsWith(prefix) ? entry.photoKey : '';
      previews.set(entry.id, {id:entry.id, name:preview.name, nickname, public:preview.public, photoKey,
        canResume:preview.canResume === true});
    }
    if (savedPage) return savedPage.ids.map(id => previews.get(id)).filter(Boolean);
    if (cachedPart('listPage', scope)) return [];
    const offset = (term ? page : Math.min(page, Math.max(0, Math.ceil(list.length / size) - 1))) * size;
    if (!term) return [...previews.values()].slice(offset, offset + size);
    // Unknown address matches can precede a known name match. Only paint
    // cards guaranteed to belong to this page until the owner stream arrives.
    const rows = [];
    let certain = 0, possible = 0;
    for (const card of previews.values()) {
      const matches = card.nickname.toLowerCase().includes(term) ||
        (!/\s/.test(term) && card.name.toLowerCase().includes(term));
      if (matches && certain >= offset && possible < offset + size) rows.push(card);
      if (matches) certain++;
      if (++possible >= offset + size) break;
    }
    return rows;
  }

  function putText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  function setPublicationSelection(button, isPublic) {
    button.setAttribute('aria-checked', String(isPublic));
    button.dataset.listAction = isPublic ? 'set-test' : 'set-live';
    const label = button.firstElementChild;
    label.dataset.label = isPublic ? 'feed.public' : 'feed.private';
    putText(label, isPublic ? button.dataset.publicLabel : button.dataset.privateLabel);
  }

  function drawPublication(group, row, state, labels) {
    let button = group.firstElementChild;
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'switch');
      button.append(document.createElement('span'));
      group.append(button);
    }
    button.dataset.publicLabel = labels['feed.public'] || 'Öffentlich';
    button.dataset.privateLabel = labels['feed.private'] || 'Privat';
    button.setAttribute('aria-label', [row?.nickname || row?.name, button.dataset.publicLabel].filter(Boolean).join(' · '));
    setPublicationSelection(button, row?.public === true);
    button.disabled = !(state.live && row?.live) || !!row?.busy;
    group.setAttribute('aria-busy', String(!!row?.busy));
    if (row?.visibilityLabel) group.title = row.visibilityLabel;
    else group.removeAttribute('title');
  }

  function drawCards(view, guide, rows, labels, state) {
    const owner = view.querySelector('[data-guide-owner]');
    view.querySelector('section').hidden = !guide;
    view.querySelector('[data-rows]').setAttribute('aria-busy', String(!!state.unknown));
    if (view.dataset.guideId !== (guide?.id || '')) {
      view.dataset.guideId = guide?.id || '';
      delete view.dataset.openGuide;
      owner.querySelector('[data-start-guide]').disabled = false;
    }
    owner.toggleAttribute('data-ready', !!guide);
    putText(owner.querySelector('h2'), guide?.nickname || guide?.name || '');
    putText(owner.querySelector('[data-subtitle]'), guide?.nickname ? guide.name : '');
    drawPublication(owner.querySelector('[data-publication]'), guide, state, labels);
    const slot = owner.querySelector('[data-portrait]');
    // Retain a decoded, server-confirmed portrait while a projection of the
    // same card without a URL is handed over. A confirmed change replaces it.
    if (guide?.photoKey || state.photoConfirmed || state.live && guide?.photoUrl || slot.dataset.avatar !== guide?.id || guide?.needsSetup) {
      showPhoto(slot, (state.live || state.photoConfirmed) && guide?.photoUrl, guide?.photoKey);
    }
    slot.dataset.avatar = guide?.id || '';
    const button = owner.querySelector('[data-start-guide]');
    button.dataset.label = guide?.needsSetup === false ? 'avatars.setup.next' : 'avatars.setup.start';
    putText(button, labels[button.dataset.label] || '');
    if (state.live) button.disabled = state.guideBusy;

    const cards = view.querySelector('[data-rows]');
    const previous = new Map(Array.from(cards.children, card => [card.dataset.row, card]));
    for (const [index,row] of rows.entries()) {
      let card = previous.get(row.id);
      if (!card) {
        card = document.createElement('article');
        card.dataset.row = row.id;
        card.innerHTML = '<div data-summary><button disabled type="button" data-list-action="chat" data-portrait>' + symbol('person') + '</button><div><div data-publication></div><h2></h2><span data-row-name></span><button hidden type="button" data-list-action="embed" data-label="storage.embed"></button><button hidden type="button" data-list-action="resume"></button><span data-message></span></div></div><div data-row-tools></div>';
      }
      previous.delete(row.id);
      drawPublication(card.querySelector('[data-publication]'), row, state, labels);
      putText(card.querySelector('h2'), row.nickname || row.name);
      putText(card.querySelector('[data-row-name]'), row.nickname ? row.name : '');
      const embed = card.querySelector('[data-list-action=embed]');
      putText(embed, state.titles?.embed || labels['storage.embed'] || previewTitles?.embed || '\u00a0');
      if (!state.live) {
        embed.hidden = false;
        embed.disabled = true;
        const chat = card.querySelector('[data-list-action=chat]');
        chat.disabled = false;
        chat.setAttribute('aria-label', [labels['access.openAvatar'], row.nickname || row.name].filter(Boolean).join(' · '));
      }
      // Paint the same row height before Flutter takes over. A preview
      // never enables the guide action, even when reusing an existing card.
      const resume = card.querySelector('[data-list-action=resume]');
      resume.hidden = !row.canResume;
      resume.disabled = !state.live || !row.live || !!state.guideBusy;
      if (row.canResume) {
        putText(resume, state.titles?.resume || labels['avatars.setup.resume'] || previewTitles?.resume || '\u00a0');
      }
      const rowPortrait = card.querySelector('[data-portrait]');
      if (row.confirmedPhoto) {
        const prior = rowPortrait.confirmedRow;
        if (!prior || !sameScope(prior.owner,row.owner) || prior.confirmedPhoto !== row.confirmedPhoto) {
          rowPortrait.confirmedRow = row;
          const apply = key => {
            if (rowPortrait.isConnected && rowPortrait.confirmedRow === row) {
              showPhoto(rowPortrait,row.confirmedPhoto,key);
            }
          };
          ownerPortraitKey(row.owner,row.id,row.confirmedPhoto).then(apply,() => apply(''));
        }
      } else {
        rowPortrait.confirmedRow = null;
        if (row.photoKey || state.photoConfirmed || state.live && row.photoUrl || row.needsSetup) {
          showPhoto(rowPortrait, (state.live || state.photoConfirmed) && row.photoUrl, row.photoKey);
        }
      }
      if (state.glyphs) {
        putText(card.querySelector('[data-message]'), row.message || '');
        if (!card.querySelector('[data-list-action=facts]')) {
          for (const action of ['facts','gallery','playlists','moments','edit','members','reports']) {
            const b = document.createElement('button');
            b.type = 'button';
            b.dataset.listAction = action;
            b.innerHTML = icons[action] ? symbol(action) : '<span aria-hidden="true" data-glyph></span>';
            card.querySelector('[data-row-tools]').append(b);
          }
        }
        for (const b of card.querySelectorAll('button:not([data-publication] > button)')) {
          const action = b.dataset.listAction;
          if (action !== 'resume') {
            b.disabled = (!row.live && (state.live || !previewPages.has(action))) ||
              (action === 'embed' && !state.embedReady);
            b.hidden = false;
          }
          if (state.live) {
            b.removeAttribute('aria-hidden');
            b.title = action === 'chat' ? row.chatLabel : state.titles[action];
            b.setAttribute('aria-label', b.title);
          } else if (previewPages.has(action)) {
            b.removeAttribute('aria-hidden');
            if (action !== 'chat') {
              const label = state.titles?.[action] || previewTitles?.[action] || action;
              b.setAttribute('aria-label', label);
              b.title = label;
            }
          } else if (action !== 'embed') {
            b.setAttribute('aria-hidden', 'true');
          }
          if (b.firstElementChild?.hasAttribute('data-glyph')) {
            const glyph = state.glyphs[action];
            if (Number.isInteger(glyph) && glyph > 0 && glyph <= 0x10ffff) putText(b.firstElementChild,String.fromCodePoint(glyph));
          }
        }
      }
      if (cards.children[index] !== card) cards.insertBefore(card, cards.children[index] || null);
    }
    for (const card of previous.values()) card.remove();
  }

  let labelRequest = 0;
  let profileCatalog;
  // Share the exact versioned response with Flutter, including an in-flight
  // request. Other routes, language changes and subsequent builds stay separate.
  window.hauauProfileCatalog = url => isProfileRoute() && profileCatalog?.url === url ? profileCatalog.text : null;
  async function startLabels(code) {
    const path = 'assets/assets/lang/' + code + '.json';
    const version = isProfileRoute() && /^release-(\d+)$/.exec(releaseConfig?.build)?.[1];
    if (!version) {
      const response = await fetch(path);
      return response.ok ? response.json() : null;
    }
    const url = new URL(path + '?v=' + version, document.baseURI).href;
    if (profileCatalog?.url !== url) {
      const text = fetch(url).then(response => response.ok ? response.text() : null);
      profileCatalog = {url, text};
    }
    const pending = profileCatalog;
    try {
      const labels = JSON.parse(await pending.text);
      if (labels?.['avatars.title']) return labels;
    } catch (_) { /* Allow a new request after a failed response. */ }
    if (profileCatalog === pending) profileCatalog = null;
    return null;
  }
  async function loadLabels() {
    const request = ++labelRequest;
    let preferred;
    try {
      preferred = sessionStorage.getItem('hauau.avatarListLocale') ||
        JSON.parse(localStorage.getItem('flutter.language_code'));
    } catch (_) {}
    for (const language of new Set([preferred, ...navigator.languages, 'en'])) {
      if (request !== labelRequest) return;
      if (!language) continue;
      try {
        const locale = new Intl.Locale(language);
        const code = locale.language === 'zh' ? 'zh-' + locale.maximize().script : locale.language;
        const cached = json(storage('sessionStorage', 'hauau.start.labels.v2'));
        if (cached?.code === code && cached.labels?.['avatars.title']) {
          applyLabels(cached.labels, code);
          const binding = await pageBinding();
          if (request !== labelRequest || binding?.build && cached.build === binding.build) return;
        }
        const labels = await startLabels(code);
        if (request !== labelRequest) return;
        if (!labels?.['avatars.title']) continue;
        const selected = Object.fromEntries(labelKeys.map(key => [key, labels[key]]));
        applyLabels(selected, code);
        const binding = await pageBinding();
        if (request === labelRequest && binding) {
          try { sessionStorage.setItem('hauau.start.labels.v2', JSON.stringify({...currentLabels, build:binding.build})); } catch (_) {}
        }
        return;
      } catch (_) {}
    }
  }
  // Flutter supplies authorized rows and handles actions. The browser keeps
  // the same elements, font, search value and decoded image after startup.
  window.hauauRenderAvatarList = (target, state, onAction) => {
    if (state.previewOwner && host?.id === 'avatar-list-start') {
      // Flutter reports the list route current again when a detail page pops.
      if (host.hidden && route() === '#/avatar-list' && sameScope(activeScope(), state.previewOwner)) {
        host.hidden = false;
        document.body.append(nav);
        delete nav.dataset.live;
        nav.hidden = false;
        updateNav(1, currentLabels?.labels);
      }
      previewReceiver = {owner:state.previewOwner, open:onAction, ready:!state.unknown && !state.error};
      if (pendingOpen) queueMicrotask(() => {
        dispatchPreviewOpen();
        target?.onAvatarRender?.();
      });
    }
    if (!target) return;
    target.onAvatarRender = () => {
      if (!target.isConnected) return;
      let view = target.firstElementChild;
      const start = document.getElementById('avatar-list-start');
      if (start && (!state.takeStart || (pendingOpen && state.previewOwner))) return;
      if (start && start.querySelector('main')) {
        const focus = start.contains(document.activeElement) ? document.activeElement : null;
        const scroll = start.scrollTop;
        const queuedGuide = start.dataset.openGuide;
        const queuedAction = start.dataset.listAction;
        if (host === start) releaseStartup();
        view = start;
        view.hidden = false;
        view.removeAttribute('id');
        delete view.dataset.listAction;
        delete view.dataset.openGuide;
        target.replaceChildren(view);
        view.scrollTop = scroll;
        focus?.focus({preventScroll:true});
        const field = view.querySelector('input');
        const term = takeListSearch(view, state);
        const changed = term !== null;
        if (changed || queuedAction || queuedGuide) queueMicrotask(() => {
          if (!view.isConnected) return;
          if (changed && field.value === term) onAction('search', term);
          if (queuedAction === 'next' || queuedAction === 'previous') {
            onAction('startupPage', String(state.requestedPage + (queuedAction === 'next' ? 1 : -1)));
          } else if (queuedAction) onAction(queuedAction, '');
          else if (queuedGuide) onAction('guide', queuedGuide);
        });
        if (changed) {
          view.onAvatarAction = onAction;
          return;
        }
      } else if (!view) {
        view = document.createElement('div');
        view.className = 'hauau-avatar-list';
        view.append(listTemplate.content.cloneNode(true));
        view.querySelector('input').value = state.term;
        wireList(view);
        target.append(view);
      }
      view.setAttribute('data-live','');
      view.avatarGlyphs = state.glyphs;
      view.avatarTitles = state.titles;
      if (state.takeStart && storedToolsLocale !== state.locale) {
        storedToolsLocale = state.locale;
        pageBinding().then(binding => {
          if (!binding || storedToolsLocale !== state.locale) return;
          try { sessionStorage.setItem('hauau.avatarList.tools', JSON.stringify({
            build:binding.build, glyphs:state.glyphs, titles:state.titles
          })); } catch (_) {}
        });
      }
      if (view.lang !== state.locale && state.takeStart) {
        try { sessionStorage.setItem('hauau.avatarListLocale', state.locale); } catch (_) {}
      }
      view.lang = state.locale;
      view.dir = ['ar','he','fa'].includes(state.locale) ? 'rtl' : 'ltr';
      if (!state.unknown) view.receivedListResult = true;
      const preview = state.unknown && state.previewOwner && !view.receivedListResult && !state.error
        ? cachedCards(state.previewOwner, state.term, state.requestedPage) : null;
      view.onAvatarAction = preview ? (action, id) => {
        if (!previewPages.has(action)) return onAction(action, id);
        if (!document.hidden &&
            cachedCards(state.previewOwner, state.term, state.requestedPage).some(row => row.id === id)) onAction('open:' + action, id);
      } : onAction;
      target.style.pointerEvents = state.interactive ? 'auto' : 'none';
      for (const item of view.querySelectorAll('[data-label]')) {
        putText(item, state.labels[item.dataset.label] || '');
      }
      if (preview) drawCards(view, null, preview, state.labels, {...state, live:false});
      else drawCards(view, state.guide, state.rows, state.labels, state);
      view.querySelector('fieldset').hidden = state.empty || !!state.error;
      const status = view.querySelector('[data-status]');
      putText(status, state.error || (state.noResults ? state.noResultsLabel : ''));
      status.hidden = !status.textContent;
      view.querySelector('[data-empty]').hidden = !state.empty;
      putText(view.querySelector('[data-empty] [data-glyph]'),String.fromCodePoint(state.glyphs.create));
      for (const b of view.querySelectorAll('[data-list-action=create]')) {
        if (b.closest('header')) b.hidden = !state.canCreate;
        b.title = state.titles.create;
        b.setAttribute('aria-label',b.title);
        b.disabled = state.createBusy;
      }
      const refresh = view.querySelector('[data-list-action=refresh]');
      refresh.disabled = state.refreshing;
      refresh.title = state.titles.refresh;
      refresh.setAttribute('aria-label',refresh.title);
      if (state.refreshing) view.dataset.listAction = 'refresh';
      else delete view.dataset.listAction;
      if (refresh.dataset.confirmed !== String(state.refreshed)) {
        refresh.dataset.confirmed = String(state.refreshed);
        refresh.innerHTML = state.refreshed ? '<span data-glyph>' + String.fromCodePoint(state.glyphs.check) + '</span>' : symbol('refresh');
      }
      const initialPage = preview && ownerListPage(state.previewOwner, state.term, state.requestedPage);
      drawListPages(view, initialPage?.page ?? state.page, initialPage?.pages ?? state.pages,
        initialPage?.hasNext ?? state.hasNext ?? (state.page + 1 < state.pages));
    };
    if (target.isConnected) target.onAvatarRender();
    else if (!target.avatarObserver) {
      target.avatarObserver = new ResizeObserver(() => {
        if (!target.isConnected) return;
        target.avatarObserver.disconnect();
        target.avatarObserver = null;
        target.onAvatarRender?.();
      });
      target.avatarObserver.observe(target);
    }
  };

  if (!passwordAccepted()) { host?.remove(); host = null; }
  if (!host && !isRoot() && !ownerFavoriteEntry) {
    if (releaseConfig) restoreAuth().catch(() => {});
    return;
  }
  mount();
  if (host || storage('localStorage', bindingKey) || storage('sessionStorage', bindingKey)) loadLabels();
  window.addEventListener('hauau-start-locale-changed', loadLabels);
  restoreAuth().catch(() => {});
  if (document.documentElement.dataset.hauauFirebaseReady === 'true') rememberApp().catch(() => {});
  document.addEventListener('visibilitychange', renderOwner);
  function onDisconnect() {
    disconnected = true;
    if (finishFavoriteSection) checkRowPaint();
    window.hauauAvatarConnection?.discardPrepared();
    renderOwner();
  }
  window.addEventListener('offline', onDisconnect);
  function onCacheChanged() { queueMicrotask(renderOwner); }
  window.addEventListener('hauau-owner-cache-changed', onCacheChanged);
  window.addEventListener('storage', event => {
    if (reloadOwner?.requestOwnerPage &&
        (event.key === null || event.key === profileLoginKey(reloadOwner.project)) &&
        !sameScope(reloadOwner,json(storage('localStorage',profileLoginKey(reloadOwner.project))))) {
      reloadOwner = null;
      renderOwner();
      finishOwnerListPaint();
    }
    if (profileReload && (event.key === null || event.key === profileLoginKey(profileReload.project) ||
        event.key.startsWith('firebase:authUser:'))) profileReload = null;
    if (reloadOwner?.route && (event.key === null || event.key === profileLoginKey(reloadOwner.project) ||
        event.key.startsWith('firebase:authUser:'))) {
      reloadOwner = null;
      renderOwner();
    }
  });
  function handleRouteChange() {
    if (!isProfileRoute()) requestedProfileEdit = null;
    if (profileReload && route() !== profileReload.route) profileReload = null;
    if (host?.favoriteHomeViewer) {
      if (route() === '#/home' && holdingFavoritesForHome(host,activeScope())) return;
      endFavoriteHome(host);
    }
    if (route() !== '#/favorites') favoriteOpen = null;
    if (route() !== '#/avatar-list') {
      stopOwnerTabPreview();
      window.hauauAvatarConnection?.discardPrepared();
    }
    if (!host?.isConnected) return;
    pendingOpen = null;
    if (host.hidden) return;
    delete host.dataset.openMenu;
    const target = route();
    if (target === '#/home' || target === '#/explore') host.id = 'home-start';
    else if (target === '#/avatar-list') host.id = 'avatar-list-start';
    else if (sectionLabels[target]) host.id = 'section-start';
    else { host.remove(); return; }
    delete document.documentElement.dataset.hauauNextTab;
    delete host.dataset.listAction;
    delete host.dataset.openGuide;
    mount();
    renderOwner();
  }
  window.addEventListener('hashchange', handleRouteChange);
  function handlePasswordChange(event) {
    if (reloadOwner && (!event.key || event.key.startsWith('firebase:authUser:'))) {
      reloadOwner = null;
      window.hauauAvatarConnection?.discardPrepared();
      renderOwner();
    }
    if (host?.isConnected && (!event.key || event.key === 'flutter.web_password_verified') && !passwordAccepted()) {
      delete host.dataset.openMenu;
      delete document.documentElement.dataset.hauauNextTab;
      host.remove();
    }
  }
  window.addEventListener('storage', handlePasswordChange);
  // Release the temporary observer as soon as Flutter owns the view.
  function releaseStartup() {
    ownerFavoriteEntry = null;
    endFavoriteHome(host);
    if (!awaitingFavoritePage || route() !== '#/favorites' || (authResolved && !window.hauauAvatarViewer())) {
      awaitingFavoritePage = false;
      window.hauauHeroMedia?.favoriteRowsReady();
    }
    const remaining = favoriteReload?.favoriteIds && route() === '#/favorites' &&
      navigator.onLine && passwordAccepted() && sameScope(favoriteReload,json(window.hauauAvatarViewer()))
      ? favoriteReload.at + reloadWindowMs - Date.now() : 0;
    stopOwnerTabPreview();
    stopPageRows?.();
    stopPageRows = null;
    stopReloadRows?.(remaining);
    stopReloadRows = null;
    liveListRequired = null;
    favoriteReload = null;
    pendingOpen = previewReceiver = null;
    clearTimeout(reloadTimer);
    reloadOwner = null;
    if (!navOwner && !(avatarStartupScope() && !nav.hidden)) { nav.hidden = true; nav.remove(); }
    labelRequest++;
    profileCatalog = null;
    unsubscribe?.();
    unsubscribe = null;
    observedAuth = user = host = null;
    attachNavAfterStart?.();
    cleanup.disconnect();
    document.removeEventListener('visibilitychange', renderOwner);
    window.removeEventListener('offline', onDisconnect);
    window.removeEventListener('hashchange', handleRouteChange);
    window.removeEventListener('storage', handlePasswordChange);
    window.removeEventListener('hauau-owner-cache-changed', onCacheChanged);
    window.removeEventListener('hauau-start-locale-changed', loadLabels);
  }
  const cleanup = new MutationObserver(() => {
    if (attachNavAfterStart && !document.querySelector('#home-start')) attachNavAfterStart();
    if (host && !host.isConnected) releaseStartup();
  });
  cleanup.observe(document.body, {childList:true});
  window.hauauOwnerPhoto?.shellReady?.();
})();
