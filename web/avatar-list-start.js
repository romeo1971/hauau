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
  let host = document.querySelector('#avatar-list-start, #home-start:not([data-owner-avatar]), #section-start');
  let user = null;
  let authResolved = false;
  let disconnected = !navigator.onLine;
  let observedAuth = null;
  let project = null;
  let unsubscribe;
  let identity;
  let reloadOwner = null;
  let previewGlyphs, previewTitles;
  let storedToolsLocale;
  const previewPages = new Set(['chat','facts','gallery','playlists','moments','edit','members','reports']);
  let previewReceiver, pendingOpen;
  const sameScope = (a, b) => !!a && !!b && a.project === b.project && a.uid === b.uid && a.login === b.login;
  function dispatchPreviewOpen() {
    if (!pendingOpen || !previewReceiver) return;
    const {card, action, scope} = pendingOpen;
    const current = activeScope();
    pendingOpen = null;
    const rows = cachedPart('list', current);
    if (!host?.hidden && host?.contains(card) && !disconnected && sameScope(scope, current) &&
        sameScope(current, previewReceiver.owner) && route() === '#/avatar-list' &&
        Array.isArray(rows) && rows.some(entry => entry?.id === card.dataset.row && entry.preview)) {
      previewReceiver.open('open:' + action, card.dataset.row);
    }
  }
  let reloadTimer;
  const reloadWindowMs = 5000;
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
  let boundProfile;
  let boundFavorites, favoriteReload, favoriteOpen, stopFavoriteRows;
  function ownedFavorites(scope) {
    if (!scope || !navigator.onLine || !passwordAccepted()) return [];
    const rows = json(window.hauauAvatarConnection?.rows(scope));
    return Array.isArray(rows) ? rows.filter(row => row.userId === scope.uid && !row.deleting && row.isPublic !== true) : [];
  }
  window.hauauOwnedFavoriteRows = (project,uid,login) => {
    const scope = {project,uid,login};
    if (!sameScope(scope,json(window.hauauAvatarViewer?.()))) return '[]';
    return JSON.stringify(ownedFavorites(scope).map(({id,firstName,nickname,userId,avatarImageUrl}) =>
      ({id,firstName,nickname,userId,avatarImageUrl,isPublic:false})));
  };
  let pressedSection, deferredSection;
  function removeSection(section) {
    if (!section) return;
    const cover = section.querySelector('[data-favorite-rows] > #home-start');
    if (cover) window.hauauAdoptFavoriteCover?.(cover.dataset.publicAvatar);
    section.remove();
  }
  window.hauauFinishSection = () => {
    const section = document.getElementById('section-start');
    if (section && section === pressedSection) deferredSection = section;
    else removeSection(section);
  };
  window.hauauBindFavoriteReload = (project, uid, login, read, notify) => {
    const scope = {project, uid, login};
    if (read) boundFavorites = {scope, read, notify};
    else if (sameScope(boundFavorites?.scope, scope)) boundFavorites = null;
  };
  window.hauauFavoriteReload = (project, uid, login) =>
    route() === '#/favorites' && passwordAccepted() && navigator.onLine &&
    sameScope(favoriteReload, {project, uid, login}) &&
    sameScope(favoriteReload, json(storage('localStorage', profileLoginKey(project))))
      ? JSON.stringify(favoriteReload.favorites) : '';
  window.hauauTakeFavoriteOpen = () => {
    const intent = favoriteOpen;
    favoriteOpen = undefined;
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
  // Cold starts, copied tabs, history restores and changed releases use local Auth.
  window.addEventListener('pagehide', event => {
    try {
      sessionStorage.removeItem(reloadKey);
      if (event.persisted || (!isProfileRoute() && route() !== '#/avatar-list' && route() !== '#/favorites') || !navigator.onLine || !passwordAccepted()) return;
      const saved = releaseConfig || json(sessionStorage.getItem(bindingKey));
      if (route() === '#/favorites') {
        const scope = boundFavorites?.scope;
        if (scope && saved?.build && saved.options.projectId === scope.project &&
            sameScope(scope, json(storage('localStorage', profileLoginKey(scope.project))))) {
          const favorites = json(boundFavorites.read());
          if (favorites) {
            const worker = favorites.rows.some(row => row.owned) ? window.hauauAvatarConnection?.name(scope) : undefined;
            sessionStorage.setItem(reloadKey, JSON.stringify({...scope, favorites, worker, route:route(), build:saved.build, at:Date.now()}));
          }
        } else if (favoriteReload && Date.now() - favoriteReload.at < reloadWindowMs &&
            sameScope(favoriteReload, activeScope())) {
          sessionStorage.setItem(reloadKey, JSON.stringify(favoriteReload));
        }
        return;
      }
      if (isProfileRoute()) {
        const scope = boundProfile?.scope;
        if (scope && boundProfile.current() && saved?.build && saved.options.projectId === scope.project &&
            sameScope(scope, json(storage('localStorage', profileLoginKey(scope.project)))) &&
            cachedPart('personal', scope)) {
          sessionStorage.setItem(reloadKey, JSON.stringify({...scope, route:route(), build:saved.build, at:Date.now()}));
        }
        return;
      }
      const app = observedAuth?.app || window.firebase_core?.getApps().find(a => a.name === '[DEFAULT]');
      if (!app || !saved?.build || saved.options?.appId !== app.options.appId || saved.options.projectId !== app.options.projectId) return;
      const scope = accountScope((observedAuth || window.firebase_auth?.getAuth(app))?.currentUser, app.options.projectId);
      const row = document.querySelector('.hauau-avatar-list[data-live] [data-row] [data-list-action=chat]:enabled');
      if (!row?.getBoundingClientRect().height) return;
      if (scope && cachedPart('list', scope)?.some(entry => entry?.id === row.closest('[data-row]').dataset.row && entry.preview)) {
        const view = row.closest('.hauau-avatar-list');
        sessionStorage.setItem(reloadKey, JSON.stringify({...scope, build:saved.build, at:Date.now(),
          worker:window.hauauAvatarConnection?.name(scope), glyphs:view.avatarGlyphs, titles:view.avatarTitles}));
      }
    } catch (_) { /* A missing tab cache falls back to the normal sign-in check. */ }
    finally {
      const saved = json(storage('sessionStorage',reloadKey));
      window.hauauAvatarConnection?.suspend(event.persisted, saved?.route === '#/favorites' && !!saved.worker);
    }
  });

  window.hauauSubscribeAvatarRows = (projectId, uid, login, emit) => {
    const core = window.firebase_core;
    const app = core?.getApps().find(a => a.name === '[DEFAULT]');
    const release = document.documentElement.dataset.hauauRelease;
    if (!app || !release || !passwordAccepted() || !navigator.onLine) return null;
    const owner = accountScope(window.firebase_auth?.getAuth(app).currentUser, app.options.projectId);
    if (!sameScope(owner, {project:projectId, uid, login})) return null;
    return window.hauauAvatarConnection?.listen({
      build:'release-' + release, options:app.options, sdk:core.SDK_VERSION
    }, owner, emit) || null;
  };

  // Flutter invokes this only after checking the configured Firebase app.
  async function rememberApp() {
    const core = window.firebase_core;
    const app = core?.getApps().find(a => a.name === '[DEFAULT]');
    if (!app || !/^\d+\.\d+\.\d+$/.test(core.SDK_VERSION)) return;
    const bound = await pageBinding();
    if (!bound || (bound.project && app.options.projectId !== bound.project)) return;
    // Only the public SDK configuration is shared across visits.
    const config = {build: bound.build, sdk: core.SDK_VERSION, options: app.options};
    try {
      if (route() === '#/avatar-list' && passwordAccepted() && navigator.onLine) {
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
        window.hauauAvatarConnection?.discardPrepared();
      }
      authResolved = true;
      clearTimeout(reloadTimer);
      reloadOwner = null;
      user = next;
      if (favoriteReload && !sameScope(owner, favoriteReload)) {
        favoriteReload = favoriteOpen = null;
        window.hauauWarmFavorite?.('');
      }
      try {
        if (owner) localStorage.setItem(profileLoginKey(project), JSON.stringify({...owner, member:!next.isAnonymous}));
        else localStorage.removeItem(profileLoginKey(project));
      } catch (_) {}
      window.dispatchEvent(new Event('hauau-avatar-viewer'));
      if (owner && route() === '#/avatar-list' && navigator.onLine && passwordAccepted()) {
        window.hauauAvatarConnection?.prepare(config, owner);
      }
      renderOwner();
    }, () => {
      window.hauauAvatarConnection?.discardPrepared();
      if (host) delete host.dataset.openMenu;
      authResolved = true;
      clearTimeout(reloadTimer);
      reloadOwner = null;
      user = null;
      try { localStorage.removeItem(profileLoginKey(project)); } catch (_) {}
      window.dispatchEvent(new Event('hauau-avatar-viewer'));
      renderOwner();
    });
  }
  async function restoreAuth() {
    const handoff = json(storage('sessionStorage', reloadKey));
    try { sessionStorage.removeItem(reloadKey); } catch (_) {}
    const saved = releaseConfig || json(storage('sessionStorage', bindingKey) || storage('localStorage', bindingKey));
    if (!saved || !passwordAccepted() || !/^\d+\.\d+\.\d+$/.test(saved.sdk)) return;
    const bound = await pageBinding();
    if (!bound || saved.build !== bound.build ||
        (bound.project && saved.options?.projectId !== bound.project)) return;
    const tools = json(storage('sessionStorage','hauau.avatarList.tools'));
    if (tools?.build === bound.build) {
      previewGlyphs = tools.glyphs;
      previewTitles = tools.titles;
    }
    const sectionReload = handoff && (isProfileRoute() || route() === '#/favorites') && handoff.route === route() &&
      sameScope(handoff, json(storage('localStorage', profileLoginKey(handoff.project))));
    if (handoff && typeof handoff.uid === 'string' && handoff.uid && Number.isSafeInteger(handoff.login) &&
        !authResolved && (sectionReload || route() === '#/avatar-list' && !handoff.route) && handoff.build === bound.build &&
        handoff.project === saved.options.projectId && performance.getEntriesByType('navigation')[0]?.type === 'reload' &&
        Number.isSafeInteger(handoff.at) && handoff.at <= Date.now() && Date.now() - handoff.at < reloadWindowMs) {
      reloadOwner = handoff;
      if (!sectionReload) window.hauauAvatarConnection?.prepare(saved, handoff, handoff.worker);
      if (sectionReload && route() === '#/favorites' && Array.isArray(handoff.favorites?.rows) &&
          handoff.favorites.rows.length <= 10) {
        favoriteReload = handoff;
        if (handoff.worker && handoff.favorites.rows.some(row => row.owned)) {
          window.hauauAvatarConnection?.prepare(saved,handoff,handoff.worker);
          stopFavoriteRows = window.hauauAvatarConnection?.listen(saved,handoff,() => renderOwner());
        }
      }
      previewGlyphs = handoff.glyphs || previewGlyphs;
      previewTitles = handoff.titles || previewTitles;
      reloadTimer = setTimeout(() => {
        reloadOwner = null;
        window.hauauAvatarConnection?.discardPrepared();
        renderOwner();
      }, handoff.at + reloadWindowMs - Date.now());
      renderOwner();
    } else if (route() === '#/avatar-list' && navigator.onLine) {
      window.hauauAvatarConnection?.warm(saved);
    }
    const base = 'https://www.gstatic.com/firebasejs/' + saved.sdk + '/firebase-';
    const [core, sdk] = await Promise.all([import(base + 'app.js'), import(base + 'auth.js')]);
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
  const isPortrait = value => typeof value === 'string' && /^data:image\/(webp|png|jpeg);base64,/.test(value);
  function cachedPortrait(key) {
    if (!key) return null;
    const saved = storage('localStorage', key);
    if (isPortrait(saved)) return saved;
    const previous = storage('sessionStorage', key);
    if (!isPortrait(previous)) return null;
    // Keep an existing tab's confirmed thumbnail when upgrading.
    try { localStorage.setItem(key, previous); } catch (_) {}
    return previous;
  }
  function savePortrait(key, value) {
    try { localStorage.setItem(key, value); }
    catch (_) { sessionStorage.setItem(key, value); }
  }
  // OwnerAvatarRow.photoKey uses the same account and SHA-256 of [avatar ID, URL].
  window.hauauPrepareOwnerPortrait = async (owner, id, url, current) => {
    if (!current() || !url) return null;
    const revision = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([id,url])));
    const key = 'owner.portrait.v1.' + JSON.stringify([owner.project,owner.uid,owner.login]) + '.' +
      Array.from(new Uint8Array(revision), byte => byte.toString(16).padStart(2,'0')).join('');
    if (!current()) return null;
    const stored = cachedPortrait(key);
    if (stored) return stored;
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
  function rememberPortrait(image) {
    const key = image.dataset.photoKey;
    if (!key || !image.naturalWidth) return;
    const app = window.firebase_core?.getApps().find(a => a.name === '[DEFAULT]');
    const list = json(storage('sessionStorage', 'owner.start.v1.' + app?.options.projectId + '.list'));
    if (!Array.isArray(list?.data) || !list.data.some(row => row.photoKey === key)) return;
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
  function showPhoto(slot, url, photoKey) {
    const key = typeof photoKey === 'string' && photoKey.startsWith('owner.portrait.v1.') ? photoKey : '';
    const previous = slot.querySelector('img');
    if (key && previous?.dataset.photoKey === key) {
      if (url && previous.complete) {
        const saved = cachedPortrait(key);
        if (!saved) rememberPortrait(previous);
        else if (!isPortrait(previous.src) && isPortrait(saved)) {
          previous.decoding = 'sync';
          previous.src = saved;
        }
      }
      return;
    }
    if (url && previous?.getAttribute('src') === url) {
      previous.dataset.photoKey = key;
      if (previous.complete) rememberPortrait(previous);
      return;
    }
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
        image.onerror = null;
        image.removeAttribute('crossorigin');
        image.src = url;
      };
      image.onload = () => {
        image.hidden = false;
        if (image.parentElement === slot) rememberPortrait(image);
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
  let pendingAvatarFavorites;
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
  nav.onclick = event => {
    const link = event.target.closest('a');
    if (!link || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (nav.inert || nav.hidden) return;
    pendingOpen = null;
    if (!navOwner && (document.getElementById('private-chat-start') || publicAvatarVisit())) {
      if (link.hash === '#/favorites' && publicAvatarVisit()) {
        pendingAvatarFavorites = publicAvatarVisit();
        return;
      }
      location.hash = link.hash;
      return;
    }
    if (navOwner) navOwner(links.indexOf(link));
    else document.documentElement.dataset.hauauNextTab = link.hash.slice(1);
  };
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
    if (pendingAvatarFavorites && pendingAvatarFavorites === publicAvatarVisit()) {
      requestAnimationFrame(() => {
        if (navOwner !== owner || !pendingAvatarFavorites || pendingAvatarFavorites !== publicAvatarVisit()) return;
        pendingAvatarFavorites = null;
        owner(links.findIndex(link => link.hash === '#/favorites'));
      });
    } else pendingAvatarFavorites = null;
    nav.inert = false;
    nav.dir = direction;
    updateNav(selected, labels);
    if (host?.isConnected && nav.parentNode === document.body) nav.hidden = false;
    if (!target || nav.parentNode === target) return;
    navObserver?.disconnect();
    const attach = () => {
      // Keep the footer above the startup surface until the Flutter content is uncovered.
      if (navOwner !== owner || (host?.isConnected && !host.hidden) || document.querySelector('#home-start[data-owner-avatar]') || !target.isConnected || !target.clientHeight) return;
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

  let search;
  let currentLabels = null;
  const labelKeys = [...(listTemplate.innerHTML + homeTemplate.innerHTML + document.getElementById('home-empty').innerHTML + nav.innerHTML).matchAll(/data-label="([^"]+)"/g)].map(m => m[1]);
  labelKeys.push('navigation.menu', 'avatars.setup.next', 'access.openAvatar', 'feed.public', 'feed.private');
  labelKeys.push('creatorLanding.heading', 'campaign.offers', 'profile', 'avatars.setup.back',
    'profile.personalData', 'profile.edit', 'menu.paymentMethods', 'avatars.details.birthDateLabel',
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
      if (labels[item.dataset.label]) item.textContent = labels[item.dataset.label];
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
    search = host.querySelector('input');
    if (!search) return;
    wireList(host);
  }

  function wireList(view) {
    view.oninput = event => {
      if (event.target.matches('input')) {
        if (view.onAvatarAction) view.onAvatarAction('search', event.target.value);
        else renderOwner();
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
      } else if (action === 'menu' || action === 'refresh') {
        pendingOpen = null;
        view.dataset.listAction = action;
        delete view.dataset.openGuide;
      }
    };
  }

  function cachedPart(part, scope) {
    if (!scope) return null;
    const raw = storage('sessionStorage', 'owner.start.v1.' + scope.project + '.' + part);
    if (!raw || raw.length > 96 * 1024) return null;
    const entry = json(raw);
    if (!entry || entry.uid !== scope.uid || entry.login !== scope.login ||
        !Number.isSafeInteger(entry.at) || entry.at > Date.now() ||
        (part === 'personal' && Date.now() - entry.at >= 3600000)) return null;
    return entry.data;
  }
  function activeScope() {
    if (!passwordAccepted() || document.hidden) return null;
    return authResolved ? accountScope(user === observedAuth?.currentUser ? user : null, project) : reloadOwner;
  }
  function ownerPart(part) { return cachedPart(part, activeScope()); }
  // Both the startup page and Flutter's web slots use these DOM controls and
  // the same font renderer. Updating data keeps the selected text and focus.
  function renderProfilePart(slot, part, state, onAction) {
    let view = slot.firstElementChild;
    if (view?.dataset.profilePart !== part) {
      view = document.createElement(part === 'title' ? 'strong' : 'section');
      view.dataset.profilePart = part;
      if (part === 'personal') {
        view.innerHTML = '<div><h2></h2><button type="button" data-edit-personal><svg aria-hidden="true" viewBox="0 0 24 24"><path/></svg></button></div><p data-name></p><p data-full-name></p><small></small>';
      } else if (part === 'payment') {
        view.innerHTML = '<h2></h2><section data-seller-summary><small></small><div><b>Stripe</b><button type="button" data-connect><span></span></button></div></section>';
      }
      slot.replaceChildren(view);
    }
    view.dir = state.direction || document.dir || 'ltr';
    if (part === 'title') { putText(view, state.title); return; }
    putText(view.querySelector('h2'), state.title);
    if (part === 'personal') {
      putText(view.querySelector('[data-name]'), state.name);
      putText(view.querySelector('[data-full-name]'), state.fullName !== state.name ? state.fullName : '');
      const dob = Number.isSafeInteger(state.dob) ? new Date(state.dob) : null;
      putText(view.querySelector('small'), dob && Number.isFinite(dob.getTime())
        ? state.birthLabel + ' · ' + dob.toLocaleDateString(state.locale) : '');
      const edit = view.querySelector('button');
      edit.setAttribute('aria-label', state.editLabel || state.title);
      edit.title = state.editLabel || state.title;
      edit.querySelector('path').setAttribute('d', state.name || state.fullName || dob
        ? 'M3 17.25V21h3.75l11.06-11.06-3.75-3.75L3 17.25zm3.04 1.75H5v-1.04l9.06-9.06 1.04 1.04L6.04 19zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z'
        : 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z');
      edit.disabled = !onAction;
      edit.onclick = onAction || null;
    } else {
      const seller = view.querySelector('[data-seller-summary]');
      seller.hidden = !state.status;
      seller.dataset.connected = String(state.connected === true);
      putText(seller.querySelector('small'), state.status || '');
      const connect = seller.querySelector('button');
      connect.hidden = !state.action;
      putText(connect.firstElementChild, state.action || '');
      connect.disabled = !onAction;
      connect.onclick = onAction || null;
    }
  }
  window.hauauRenderProfilePart = renderProfilePart;

  function renderProfilePreview(scope) {
    const main = host.querySelector('main');
    let panel = main?.querySelector('[data-profile-preview]');
    const data = isProfileRoute() && (authResolved || reloadOwner?.route === route()) &&
      cachedPart('personal', scope);
    if (!data || !main) { panel?.remove(); return; }
    if (!panel) {
      panel = document.createElement('section');
      panel.dataset.profilePreview = '';
      panel.innerHTML = '<div data-profile-row><div></div><div data-profile-photo><img hidden alt=""></div></div><div data-payment-slot></div>';
      main.append(panel);
    }
    const labels = currentLabels?.labels || {};
    const direction = host.dir;
    renderProfilePart(panel.querySelector('[data-profile-row]').firstElementChild, 'personal', {
      direction, title:labels['profile.personalData'] || 'Personendaten',
      name:typeof data.displayName === 'string' ? data.displayName.trim() : '',
      fullName:[data.firstName, data.lastName].filter(n => typeof n === 'string' && n.trim()).map(n => n.trim()).join(' '),
      dob:data.dob, locale:currentLabels?.code || 'de',
      birthLabel:labels['avatars.details.birthDateLabel'] || 'Geburtsdatum', editLabel:labels['profile.edit']
    });
    renderProfilePart(panel.querySelector('[data-payment-slot]'), 'payment', {
      direction, title:labels['menu.paymentMethods'] || 'Zahlungsmethoden',
      status:labels[data.sellerStatus], connected:data.sellerStatus !== 'profile.sellerDisconnected',
      action:labels[data.sellerAction]
    });
    const photo = cachedPart('personalPhoto', scope);
    const image = panel.querySelector('img');
    image.hidden = !(photo?.url && photo.url === data.profileImageUrl && typeof photo.jpeg === 'string' && photo.jpeg);
    if (image.hidden) image.removeAttribute('src');
    else {
      const src = 'data:image/jpeg;base64,' + photo.jpeg;
      if (image.getAttribute('src') !== src) image.src = src;
    }
  }

  // The reload row and the interactive Flutter row use the same browser image.
  // Store only its 72px crop, as soon as the first successful load completes.
  const pendingPortraits = new Map();
  function showFavoritePortrait(slot, scope, id, url, useStored = true) {
    slot.className = 'hauau-favorite-portrait';
    slot.setAttribute('aria-hidden', 'true');
    const image = new Image();
    image.alt = '';
    image.decoding = 'sync';
    const part = 'favoritePortrait.' + id;
    const saved = useStored && cachedPart(part, scope);
    slot.replaceChildren(image);
    if (saved?.url === url && /^data:image\/(webp|png);base64,/.test(saved.thumb)) {
      image.onerror = () => {
        try { sessionStorage.removeItem('owner.start.v1.' + scope.project + '.' + part); } catch (_) {}
        if (image.parentElement === slot) showFavoritePortrait(slot, scope, id, url, false);
      };
      image.src = saved.thumb;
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
              entry.thumb.revision === entry.revision && /^data:image\/(webp|jpeg);base64,/.test(entry.thumb.frame)) {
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
      if (!sameScope(boundFavorites?.scope, scope) && !sameScope(activeScope(), scope)) return;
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
        slot.innerHTML = symbol('person');
      }
    };
    if (source === url) image.crossOrigin = 'anonymous';
    image.src = source;
  }
  window.hauauShowFavoritePortrait = (slot, project, uid, login, id, url) =>
    showFavoritePortrait(slot, {project, uid, login}, id, url);

  function renderFavoritePreview(scope) {
    const main = host.querySelector('main');
    let panel = main?.querySelector('[data-favorite-rows]');
    if (!main || disconnected || route() !== '#/favorites' || !sameScope(scope, favoriteReload)) {
      panel?.remove();
      return;
    }
    const privateRows = ownedFavorites(scope);
    if (panel) { updateOwned(); return; }
    panel = document.createElement('div');
    panel.dataset.favoriteRows = '';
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
        if (section) requestAnimationFrame(() => removeSection(section));
      };
      for (const type of ['pointerup','pointercancel','blur']) {
        window.addEventListener(type, finish, {capture:true, signal:release.signal});
      }
    };
    const first = favoriteReload.favorites.rows[0];
    if (first?.isPublic) window.hauauWarmFavorite?.(first.id);
    for (const row of favoriteReload.favorites.rows) {
      if (!row.id || typeof row.firstName !== 'string') continue;
      const link = document.createElement('a');
      link.href = '#/feed/' + encodeURIComponent(row.id) + (row.owned ? '?view=owner&from=favorites' : '?from=favorites');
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
      title.textContent = row.firstName;
      const star = document.createElement('i');
      star.setAttribute('aria-hidden', 'true');
      link.append(image, title, star);
      link.onclick = event => {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (sameScope(activeScope(), favoriteReload)) {
          favoriteOpen = {project:favoriteReload.project,uid:favoriteReload.uid,login:favoriteReload.login,id:row.id};
          if (row.isPublic) window.hauauOpenFavoriteCover?.(row.id, panel);
          if (sameScope(boundFavorites?.scope, favoriteOpen)) boundFavorites.notify?.();
        }
      };
      panel.append(link);
    }
    main.append(panel);
    function updateOwned() {
      for (const link of panel.querySelectorAll('[data-owned-favorite]')) {
        const row = privateRows.find(item => item.id === link.dataset.ownedFavorite);
        const image = link.querySelector('span'), title = link.querySelector('b');
        putText(title,row?.nickname || row?.firstName || link.dataset.ownedFavorite);
        if (!row?.avatarImageUrl) {
          if (!image.querySelector('svg')) image.innerHTML = symbol('person');
          delete image.dataset.url;
        }
        else if (image.dataset.url !== row.avatarImageUrl) {
          image.dataset.url = row.avatarImageUrl;
          const current = () => image.isConnected && image.dataset.url === row.avatarImageUrl &&
            sameScope(activeScope(),scope) && navigator.onLine;
          const photo = document.createElement('img');
          photo.alt = '';
          photo.decoding = 'sync';
          image.replaceChildren(photo);
          window.hauauPrepareOwnerPortrait(scope,row.id,row.avatarImageUrl,current).then(src => {
            if (current()) photo.src = src || row.avatarImageUrl;
          },() => { if (current()) photo.src = row.avatarImageUrl; });
          photo.onload = photo.onerror = releaseWhenReady;
        }
      }
      releaseWhenReady();
    }
    function releaseWhenReady() {
      if (!window.hauauAvatarConnection?.rows(scope)) return;
      const photos = [...panel.querySelectorAll('[data-owned-favorite] img')];
      if (photos.every(img => img.hasAttribute('src') && img.complete)) window.hauauHeroMedia?.favoriteRowsReady();
    }
    updateOwned();
    const {page, pages, previousLabel, nextLabel} = favoriteReload.favorites;
    if (Number.isSafeInteger(pages) && page >= 0 && page < pages) {
      const pager = document.createElement('div');
      pager.className = 'hauau-favorite-pager';
      const button = (target, label, glyph) => {
        const control = document.createElement('button');
        control.type = 'button';
        control.textContent = glyph;
        control.setAttribute('aria-label', label);
        control.disabled = target < 0 || target >= pages;
        control.onclick = () => {
          if (!sameScope(activeScope(), scope)) return;
          favoriteOpen = {...scope, page:target};
          if (sameScope(boundFavorites?.scope, scope)) boundFavorites.notify?.();
        };
        return control;
      };
      pager.append(button(page - 1, previousLabel, '‹'), (page + 1) + ' / ' + pages,
        button(page + 1, nextLabel, '›'));
      panel.append(pager);
    }
  }
  function renderNavigation(profile) {
    const avatar = !!publicAvatarVisit() || !!host?.dataset.homeLogin;
    const visible = avatar
      ? (authResolved ? !!user && !user.isAnonymous : returningAvatarMember())
      : (authResolved ? !!user && profile?.onboarded === true : returningOwnerShell);
    startNav(host?.id === 'home-start' ? 0 : 1, route() !== '#/explore' && passwordAccepted() && visible);
  }
  function renderOwner() {
    const scope = activeScope();
    const profile = cachedPart('profile', scope);
    if (!host && isRoot() && !firstFrame && profile?.onboarded === true) {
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
    const rows = disconnected ? [] : cachedCards(scope, host.querySelector('input').value);
    drawCards(host, null, rows, currentLabels?.labels || {}, {unknown:true, glyphs:previewGlyphs});
  }

  function cachedCards(scope, searchTerm) {
    const rows = [];
    const profile = cachedPart('profile', scope);
    const list = navigator.onLine && passwordAccepted() && profile?.onboarded && cachedPart('list', scope);
    if (Array.isArray(list)) {
      const term = searchTerm.trim().toLowerCase();
      const prefix = 'owner.portrait.v1.' + JSON.stringify([scope.project, scope.uid, scope.login]) + '.';
      for (const entry of list) {
        const preview = entry?.preview;
        if (typeof entry?.id !== 'string' || !entry.id || entry.id === profile.guide ||
            typeof preview?.name !== 'string' || typeof preview.public !== 'boolean') continue;
        const nickname = typeof preview.nickname === 'string' ? preview.nickname : '';
        if (term && !(preview.name + ' ' + nickname).toLowerCase().includes(term)) continue;
        const photoKey = typeof entry.photoKey === 'string' && entry.photoKey.startsWith(prefix) ? entry.photoKey : '';
        rows.push({id:entry.id, name:preview.name, nickname, public:preview.public, photoKey});
        if (rows.length === 4) break;
      }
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
        card.innerHTML = '<div data-summary><button disabled type="button" data-list-action="chat" data-portrait>' + symbol('person') + '</button><div><div data-publication></div><h2></h2><span data-row-name></span><button hidden type="button" data-list-action="embed">Embed-Link</button><button hidden type="button" data-list-action="resume"></button><span data-message></span></div></div><div data-row-tools></div>';
      }
      previous.delete(row.id);
      drawPublication(card.querySelector('[data-publication]'), row, state, labels);
      putText(card.querySelector('h2'), row.nickname || row.name);
      putText(card.querySelector('[data-row-name]'), row.nickname ? row.name : '');
      if (!state.live) {
        const embed = card.querySelector('[data-list-action=embed]');
        embed.hidden = false;
        embed.disabled = true;
        const chat = card.querySelector('[data-list-action=chat]');
        chat.disabled = false;
        chat.setAttribute('aria-label', [labels['access.openAvatar'], row.nickname || row.name].filter(Boolean).join(' · '));
      }
      const rowPortrait = card.querySelector('[data-portrait]');
      if (row.photoKey || state.photoConfirmed || state.live && row.photoUrl || row.needsSetup) {
        showPhoto(rowPortrait, (state.live || state.photoConfirmed) && row.photoUrl, row.photoKey);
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
          b.disabled = (!row.live && (state.live || !previewPages.has(action))) ||
            (action === 'embed' && !state.embedReady) ||
            (action === 'resume' && state.guideBusy);
          b.hidden = action === 'resume' && !row.canResume;
          if (state.live) {
            b.removeAttribute('aria-hidden');
            if (action === 'resume') putText(b, state.titles.resume);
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
        const response = await fetch('assets/assets/lang/' + code + '.json');
        if (!response.ok) continue;
        const labels = await response.json();
        if (request !== labelRequest) return;
        if (!labels['avatars.title']) continue;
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
      previewReceiver = {owner:state.previewOwner, open:onAction};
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
        const term = view.querySelector('input').value;
        if (term !== state.term || queuedAction || queuedGuide) queueMicrotask(() => {
          if (!view.isConnected) return;
          if (term !== state.term) onAction('search', term);
          if (queuedAction) onAction(queuedAction, '');
          else if (queuedGuide) onAction('guide', queuedGuide);
        });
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
        ? cachedCards(state.previewOwner, state.term) : null;
      view.onAvatarAction = preview ? (action, id) => {
        if (!previewPages.has(action)) return onAction(action, id);
        if (!document.hidden &&
            cachedCards(state.previewOwner, state.term).some(row => row.id === id)) onAction('open:' + action, id);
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
      const pages = view.querySelector('[data-pages]');
      pages.hidden = state.pages <= 1;
      putText(pages.querySelector('span'), (state.page+1) + ' / ' + state.pages);
      pages.querySelector('[data-list-action=previous]').disabled = state.page <= 0;
      pages.querySelector('[data-list-action=next]').disabled = state.page+1 >= state.pages;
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
  if (!host && !isRoot()) {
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
    window.hauauAvatarConnection?.discardPrepared();
    renderOwner();
  }
  window.addEventListener('offline', onDisconnect);
  function onCacheChanged() { queueMicrotask(renderOwner); }
  window.addEventListener('hauau-owner-cache-changed', onCacheChanged);
  window.addEventListener('storage', event => {
    if (reloadOwner?.route && (event.key === null || event.key === profileLoginKey(reloadOwner.project) ||
        event.key.startsWith('firebase:authUser:'))) {
      reloadOwner = null;
      renderOwner();
    }
  });
  function handleRouteChange() {
    if (route() !== '#/favorites') favoriteOpen = null;
    if (route() !== '#/avatar-list') window.hauauAvatarConnection?.discardPrepared();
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
    window.hauauHeroMedia?.favoriteRowsReady();
    stopFavoriteRows?.();
    stopFavoriteRows = null;
    favoriteReload = null;
    pendingOpen = previewReceiver = null;
    clearTimeout(reloadTimer);
    reloadOwner = null;
    if (!navOwner && !(avatarStartupScope() && !nav.hidden)) { nav.hidden = true; nav.remove(); }
    labelRequest++;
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
