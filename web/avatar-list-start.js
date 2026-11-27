// Paint the public page and navigation while Flutter starts its owner listener.
// Only that listener supplies private cards; the startup DOM never restores them.
(() => {
  const route = () => location.hash.split('?')[0];
  const isRoot = () => ['', '#', '#/'].includes(route());
  const bindingKey = 'hauau.start.firebase.v1';
  let firstFrame = false;
  let host = document.querySelector('#avatar-list-start, #home-start');
  let user = null;
  let authResolved = false;
  let observedAuth = null;
  let project = null;
  let unsubscribe;
  let identity;
  const storage = (store, key) => {
    try { return window[store].getItem(key); } catch (_) { return null; }
  };
  const json = value => { try { return JSON.parse(value); } catch (_) { return null; } };
  const passwordAccepted = () =>
    !['www.hauau.de', 'hauau.de'].includes(location.hostname) ||
    storage('localStorage', 'flutter.web_password_verified') === 'true';

  async function buildBinding() {
    const domain = location.hostname;
    let project;
    if (['hauau.de', 'www.hauau.de', 'hauau-prod.web.app', 'hauau-prod.firebaseapp.com'].includes(domain)) project = 'hauau-prod';
    if (['hauau-dev.web.app', 'hauau-dev.firebaseapp.com'].includes(domain)) project = 'hauau-dev';
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(domain);
    if (!project && !local) return null;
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
    // Release builds receive a new service-worker version in their loader,
    // including builds whose worker only unregisters an old installation.
    const loader = await fetch('flutter_bootstrap.js', {cache: 'no-cache'});
    if (!loader.ok) return null;
    const stamp = (await loader.text()).match(/serviceWorkerVersion\s*:\s*["'](\d+)["']/);
    return stamp ? {project, build: 'release-' + stamp[1]} : null;
  }
  const pageBinding = () => identity ??= buildBinding().catch(() => null);

  // Flutter invokes this only after checking the configured Firebase app.
  async function rememberApp() {
    const core = window.firebase_core;
    const app = core?.getApps().find(a => a.name === '[DEFAULT]');
    if (!app || !/^\d+\.\d+\.\d+$/.test(core.SDK_VERSION)) return;
    const bound = await pageBinding();
    if (!bound || (bound.project && app.options.projectId !== bound.project)) return;
    try {
      // Only the public SDK configuration is shared across visits.
      const binding = JSON.stringify({build: bound.build, sdk: core.SDK_VERSION, options: app.options});
      sessionStorage.setItem(bindingKey, binding);
      localStorage.setItem(bindingKey, binding);
    } catch (_) {}
    if ((host?.isConnected || (isRoot() && !firstFrame)) && window.firebase_auth) {
      observeAuth(app, window.firebase_auth);
    }
  }
  function observeAuth(app, sdk) {
    // Match firebase_auth_web's getAuthInstance. getAuth() installs the JS
    // defaults and prevents FlutterFire from initializing this same app.
    const auth = sdk.initializeAuth(app, {
      errorMap: sdk.debugErrorMap,
      persistence: [sdk.indexedDBLocalPersistence, sdk.browserLocalPersistence, sdk.browserSessionPersistence],
      popupRedirectResolver: sdk.browserPopupRedirectResolver
    });
    if (observedAuth === auth) return;
    unsubscribe?.();
    observedAuth = auth;
    project = app.options.projectId;
    unsubscribe = sdk.onAuthStateChanged(auth, current => {
      const next = current && auth.currentUser === current ? current : null;
      if (host && ((!next && route() !== '#/explore') || (authResolved && next !== user))) {
        delete host.dataset.openMenu;
      }
      authResolved = true;
      user = next;
      renderOwner();
    }, () => {
      if (host) delete host.dataset.openMenu;
      authResolved = true;
      user = null;
      renderOwner();
    });
  }
  async function restoreAuth() {
    const saved = json(storage('sessionStorage', bindingKey) || storage('localStorage', bindingKey));
    if (!saved || !passwordAccepted() || !/^\d+\.\d+\.\d+$/.test(saved.sdk)) return;
    const bound = await pageBinding();
    if (!bound || saved.build !== bound.build ||
        (bound.project && saved.options?.projectId !== bound.project)) return;
    const base = 'https://www.gstatic.com/firebasejs/' + saved.sdk + '/firebase-';
    const [core, sdk] = await Promise.all([import(base + 'app.js'), import(base + 'auth.js')]);
    if (!host?.isConnected && (!isRoot() || firstFrame)) return;
    const app = core.getApps().find(a => a.name === '[DEFAULT]') || core.initializeApp(saved.options);
    if (app.options.projectId !== saved.options.projectId || app.options.appId !== saved.options.appId) return;
    observeAuth(app, sdk);
  }
  window.addEventListener('hauau-firebase-ready', () => { rememberApp().catch(() => {}); }, {once:true});
  window.addEventListener('flutter-first-frame', () => { firstFrame = true; }, {once:true});

  const icons = {
    person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8m0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4',
    lock: 'M18 8h-1V6a5 5 0 0 0-10 0v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2m-9-2a3 3 0 0 1 6 0v2H9zm9 14H6V10h12zm-6-3a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
    public: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m-1 17.94A8 8 0 0 1 4 12c0-.62.07-1.22.2-1.8L9 15v1a2 2 0 0 0 2 2zm6.9-2.54A2 2 0 0 0 16 16h-1v-3a1 1 0 0 0-1-1H8v-2h2a1 1 0 0 0 1-1V7h2a2 2 0 0 0 2-2v-.41a8 8 0 0 1 2.9 12.81',
    home: 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z',
    people: 'M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6m-8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6m0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5c0-2.3-4.7-3.5-7-3.5m8 0c-.3 0-.6 0-1 .1 1.2.9 2 2 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5',
    heart: 'M12 21 10.5 19.6C5 14.6 2 11.8 2 8.5 2 5.7 4.2 3.5 7 3.5c1.6 0 3.1.7 4.1 1.9l.9 1 .9-1c1-1.2 2.5-1.9 4.1-1.9 2.8 0 5 2.2 5 5 0 3.3-3 6.1-8.5 11.1zM7 5.5a3 3 0 0 0-3 3c0 2.3 2.6 4.9 8 9.8 5.4-4.9 8-7.5 8-9.8a3 3 0 0 0-3-3c-2 0-3.2 1.5-5 3.7-1.8-2.2-3-3.7-5-3.7',
    moments: 'M5 5v16l7-3 7 3V5zm2 2h10v11l-5-2-5 2zM8 2h14v16h-2V4H8z',
    menu: 'M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z',
    refresh: 'M17.65 6.35A7.95 7.95 0 0 0 12 4a8 8 0 1 0 7.93 9h-2.02A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4z',
    search: 'M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5a6.5 6.5 0 1 0-6.5 6.5c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19zm-6 0a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9',
    photo: 'M3 3h18v18H3zm2 2v14h14V5zm7 1a3 3 0 1 1 0 6 3 3 0 0 1 0-6m0 7c2.7 0 6 1.4 6 3.5V18H6v-1.5C6 14.4 9.3 13 12 13',
    video: 'M3 6h13v5l5-5v12l-5-5v5H3zm2 2v8h9V8z',
    voice: 'M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3m5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11z'
  };
  const symbol = name => '<svg aria-hidden="true" viewBox="0 0 24 24"><path fill="currentColor" fill-rule="evenodd" d="' + icons[name] + '"/></svg>';
  const portrait = '<span data-portrait aria-hidden="true">' + symbol('person') + '</span>';
  function rememberPortrait(image) {
    const key = image.dataset.photoKey;
    if (!key || !image.naturalWidth) return;
    const app = window.firebase_core?.getApps().find(a => a.name === '[DEFAULT]');
    const list = json(storage('sessionStorage', 'owner.start.v1.' + app?.options.projectId + '.list'));
    if (!Array.isArray(list?.data) || !list.data.some(row => row.photoKey === key)) return;
    try {
      if (image.src.startsWith('data:image/')) {
        sessionStorage.setItem(key, image.src);
        return;
      }
      if (!image.crossOrigin) return;
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 384 / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      sessionStorage.setItem(key, canvas.toDataURL('image/webp', 0.9));
    } catch (_) { /* Storage and cross-origin canvas access are optional. */ }
  }
  function showPhoto(slot, url, photoKey) {
    const key = typeof photoKey === 'string' && photoKey.startsWith('owner.portrait.v1.') ? photoKey : '';
    const previous = slot.querySelector('img');
    if (key && previous?.dataset.photoKey === key) {
      // A list edit may have invalidated the cache while this same image was visible.
      if (url && previous.complete && !storage('sessionStorage', key)) rememberPortrait(previous);
      return;
    }
    if (url && previous?.getAttribute('src') === url) {
      previous.dataset.photoKey = key;
      if (previous.complete) rememberPortrait(previous);
      return;
    }
    const stored = key && storage('sessionStorage', key);
    const preview = stored && /^data:image\/(webp|png);base64,/.test(stored) ? stored : null;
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
  const style = document.createElement('style');
  style.textContent = `
      @font-face { font-family:'Plus Jakarta Sans'; src:url('assets/assets/fonts/PlusJakartaSans.ttf') format('truetype'); font-weight:200 800; font-display:optional; }
      #home-start, .hauau-avatar-list { position:fixed; inset:0; z-index:10; overflow:auto; background:linear-gradient(130deg,#ce60d3,#28c6ed 47%,#91aafb); color:white; font:16px 'Plus Jakarta Sans',sans-serif; }
      #home-start main { position:relative; box-sizing:border-box; width:min(100%,430px); min-height:100%; margin:auto; padding:0 48px 64px; background:#000; display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; }
      #home-start [data-home-menu] { position:absolute; top:4px; left:4px; display:grid; place-items:center; width:48px; height:48px; padding:0; border:0; border-radius:50%; background:transparent; color:white; cursor:pointer; }
      #home-start [data-home-menu] svg { width:24px; height:24px; }
      #home-start img { width:240px; height:240px; object-fit:contain; }
      #home-start h1 { font-size:24px; margin:32px 0 16px; }
      #home-start p { line-height:1.5; margin:0; color:#999; }
      #home-start small { margin-top:24px; font-style:italic; color:#777; }
      .hauau-start-nav { position:fixed; bottom:0; left:50%; transform:translateX(-50%); box-sizing:border-box; width:min(100%,430px); height:64px; padding-top:6px; display:flex; align-items:flex-start; justify-content:space-around; background:#000; border-top:1px solid #222; }
      .hauau-start-nav[hidden], #home-start [hidden] { display:none; }
      .hauau-start-nav a { flex:1; display:flex; flex-direction:column; align-items:center; gap:2px; padding-bottom:12px; text-decoration:none; font-size:8px; color:#999; }
      .hauau-start-nav a[aria-current] { color:white; }
      .hauau-start-nav a svg { width:20px !important; height:20px !important; }
      .hauau-avatar-list main { box-sizing:border-box; width:min(100%,430px); min-height:100%; margin:auto; padding:0 16px 16px; background:#000; }
      .hauau-avatar-list header { height:56px; display:flex; align-items:center; justify-content:space-between; font-size:20px; font-weight:700; }
      .hauau-avatar-list svg { width:24px; height:24px; flex:none; }
      .hauau-avatar-list header button { display:grid; place-items:center; width:48px; height:48px; border:0; background:transparent; color:white; cursor:pointer; }
      .hauau-avatar-list header button:first-child { margin-left:-12px; }
      .hauau-avatar-list header button:last-child { margin-right:-12px; color:#8ab4f8; }
      .hauau-avatar-list[data-list-action="refresh"] [data-list-action="refresh"] svg { animation:hauau-refresh .75s linear infinite; }
      @keyframes hauau-refresh { to { transform:rotate(360deg); } }
      .hauau-avatar-list button { font:inherit; }
      /* Match the Material text roles used by the avatar cards after startup. */
      .hauau-avatar-list section strong { display:block; font-size:16px; font-weight:600; line-height:24px; letter-spacing:.15px; }
      .hauau-avatar-list section svg { color:#8ab4f8; }
      .hauau-avatar-list fieldset { display:flex; align-items:center; gap:10px; box-sizing:border-box; min-height:54px; margin:8px 0 12px; border:1px solid #555; border-radius:8px; background:#0a0a0a; color:#bbb; }
      .hauau-avatar-list legend { padding:0 4px; font-size:12px; }
      .hauau-avatar-list input { flex:1; min-width:0; border:0; outline:0; background:transparent; color:white; font:inherit; }
      .hauau-avatar-list fieldset:focus-within { border-color:#8ab4f8; }
      .hauau-avatar-list section { padding:16px; border-radius:16px; background:#0a0a0a; }
      .hauau-avatar-list section p { display:flex; align-items:center; gap:16px; min-height:48px; margin:0; color:#ccc; font-size:14px; line-height:1.4; letter-spacing:.25px; }
      .hauau-avatar-list section p { margin-top:16px; }
      .hauau-avatar-list section svg { width:48px; height:48px; }
      .hauau-avatar-list h2 { font-size:20px; font-weight:700; line-height:1.273; margin:0; }
      .hauau-avatar-list [data-subtitle] { color:#bbb; font-size:14px; line-height:1.4; letter-spacing:.25px; }
      .hauau-avatar-list [data-start-guide] { display:block; box-sizing:border-box; min-height:48px; color:#fff; padding:10px 20px; margin:12px 0 16px; border:0; border-radius:24px; font-size:14px; font-weight:700; line-height:20px; letter-spacing:.1px; background:linear-gradient(110deg,#f324ac,#8ab4f8); cursor:pointer; }
      @media (pointer:fine) { .hauau-avatar-list [data-start-guide] { min-height:32px; padding-block:6px; } }
      .hauau-avatar-list [data-row] h2 { font-weight:600; line-height:1.4; }
      .hauau-avatar-list [data-row], .hauau-avatar-list .hauau-start-nav a { line-height:1.4; letter-spacing:.25px; }
      .hauau-avatar-list [data-row] { padding:16px; border-radius:16px; background:#0a0a0a; margin:0 0 12px; }
      .hauau-avatar-list [data-guide-header], .hauau-avatar-list [data-row] { display:flex; align-items:flex-start; gap:12px; }
      .hauau-avatar-list [data-guide-name] { flex:1; min-width:0; }
      .hauau-avatar-list [data-guide-owner]:not([data-ready]) button, .hauau-avatar-list [data-start-guide]:empty { visibility:hidden; }
      .hauau-avatar-list [data-portrait] { display:grid; place-items:center; flex:none; position:relative; overflow:hidden; width:48px; height:64px; border-radius:8px; background:#202020; }
      .hauau-avatar-list [data-portrait] svg { width:30px; height:30px; color:#9e9e9e; }
      .hauau-avatar-list [data-portrait] img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; }
      .hauau-avatar-list [data-visibility] svg { width:24px; height:24px; color:#bbb; }
      .hauau-avatar-list [data-row] [data-portrait] { width:84.375px; height:150px; border-radius:12px; }
      .hauau-avatar-list [hidden] { display:none; }
    @font-face { font-family:HauauMaterial; src:url('assets/fonts/MaterialIcons-Regular.otf') format('opentype'); }
    .hauau-avatar-list { -webkit-font-smoothing:antialiased; }
    .hauau-avatar-list[data-live] { position:absolute; inset:0; z-index:auto; background:#000; }
    .hauau-avatar-list main { padding-bottom:76px; }
    .hauau-avatar-list header { position:sticky; top:0; background:#000; z-index:1; }
    .hauau-avatar-list .hauau-start-nav { position:sticky; left:auto; transform:none; margin:-64px auto 0; }
    .hauau-avatar-list [data-tools] { display:flex; align-items:center; }
    .hauau-avatar-list [data-tools] button { margin:0; }
    .hauau-avatar-list [data-tools] { margin-right:-12px; }
    .hauau-avatar-list header [data-tools] button:last-child { margin:0; }
    .hauau-avatar-list header > [data-label] { position:absolute; left:50%; transform:translateX(-50%); white-space:nowrap; pointer-events:none; }
    .hauau-avatar-list header [data-list-action=refresh], .hauau-avatar-list header [data-list-action=create] { color:#8ab4f8; }
    .hauau-avatar-list [data-row] { display:block; position:relative; }
    .hauau-avatar-list [data-summary] { display:flex; align-items:center; gap:16px; }
    .hauau-avatar-list [data-summary] > div { flex:1; min-width:0; }
    .hauau-avatar-list [data-row-name], .hauau-avatar-list [data-message] { display:block; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; color:#aaa; }
    .hauau-avatar-list [data-summary] h2 { margin-inline-end:30px; }
    .hauau-avatar-list [data-row] button, .hauau-avatar-list [data-pages] button { border:0; color:white; background:transparent; cursor:pointer; }
    .hauau-avatar-list [data-row] button:disabled, .hauau-avatar-list [data-pages] button:disabled { color:#777; cursor:default; }
    .hauau-avatar-list [data-row] [data-portrait] { border:1px solid white; box-sizing:border-box; }
    .hauau-avatar-list [data-row] [data-list-action=embed] { border-radius:12px; margin-top:6px; padding:3px 12px; background:linear-gradient(110deg,#e91e63,#8ab4f8); font-size:12px; font-weight:600; }
    .hauau-avatar-list [data-row] [data-list-action=resume]:not([hidden]) { display:block; padding:6px 0; color:#8ab4f8; text-decoration:underline; }
    .hauau-avatar-list [data-row-tools] { display:flex; margin-top:10px; }
    .hauau-avatar-list [data-row-tools] button, .hauau-avatar-list [data-list-action=visibility] { width:40px; height:40px; }
    .hauau-avatar-list [data-list-action=visibility] { position:absolute; top:12px; right:12px; border-radius:50%; border:2px solid #8ab4f8; }
    .hauau-avatar-list [data-glyph] { font:20px/1 HauauMaterial; }
    .hauau-avatar-list [data-status], .hauau-avatar-list [data-pages] { text-align:center; padding:16px; }
    .hauau-avatar-list [data-empty] { padding:32px; text-align:center; }
    .hauau-avatar-list [data-empty] button { border:0; border-radius:50%; width:120px; height:120px; background:linear-gradient(120deg,#e91e63,#8ab4f8,#00e5ff); color:white; }
    .hauau-avatar-list [data-empty] [data-glyph] { font-size:60px; }
  `;
  document.head.append(style);
  const listMarkup = `
    <main>
      <header><button data-list-action="menu" type="button" aria-label="Menü">${symbol('menu')}</button><span data-label="avatars.title"></span><div data-tools><button data-list-action="refresh" type="button" aria-label="Aktualisieren">${symbol('refresh')}</button><button data-list-action="create" hidden type="button">+</button></div></header>
      <fieldset><legend id="avatar-start-label" data-label="avatars.searchHint"></legend>${symbol('search')}
        <input id="avatar-start-search" type="search" aria-labelledby="avatar-start-label" autocomplete="off">
      </fieldset>
      <section><div data-guide-owner><div data-guide-header>${portrait}<div data-guide-name><h2></h2><div data-subtitle></div></div><span data-visibility></span></div>
        <button data-start-guide data-label="avatars.setup.start" type="button"></button>
      </div><strong data-label="avatars.setup.intro"></strong>${['photo','video','voice'].map(name =>
        '<p>' + symbol(name) + '<span data-label="avatars.setup.' + name + 'Hint"></span></p>'
      ).join('')}</section><div data-rows></div>
      <div hidden data-status role="status"></div><div hidden data-empty><button type="button" data-list-action="create"><span data-glyph></span></button><h2 data-label="avatars.emptyTitle"></h2><p data-label="avatars.emptySubtitle"></p></div>
      <div hidden data-pages><button type="button" data-list-action="previous">‹</button> <span></span> <button type="button" data-list-action="next">›</button></div>
    </main>`;
  const homeMarkup = `<main><button data-home-menu type="button" aria-haspopup="menu" aria-label="Menu">${symbol('menu')}</button>
    <img src="assets/assets/logo/logo_hauau.png" alt="hauau" width="240" height="240">
    <h1 data-label="avatars.introTitle"></h1><p data-label="avatars.introHint"></p>
    <small hidden>Noch keine öffentlichen Avatare</small></main>`;
  const tabs = [['/home','home','navigation.home'], ['/avatar-list','people','avatars.title'],
    ['/favorites','heart','navigation.favorites'], ['/moments','moments','navigation.moments']];
  const navMarkup = '<nav class="hauau-start-nav" hidden>' + tabs.map(([path, icon, key]) =>
    '<a href="#' + path + '">' + symbol(icon) + '<span data-label="' + key + '"></span></a>').join('') + '</nav>';

  let search;
  let currentLabels = null;
  const labelKeys = [...(listMarkup + homeMarkup + navMarkup).matchAll(/data-label="([^"]+)"/g)].map(m => m[1]);
  labelKeys.push('avatars.details.openTooltip', 'avatars.setup.next');
  function applyLabels(labels, code) {
    currentLabels = {labels, code};
    if (!host?.isConnected) return;
    for (const item of host.querySelectorAll('[data-label]')) {
      item.textContent = labels[item.dataset.label] || '';
    }
    if (labels['avatars.details.openTooltip']) {
      host.querySelector('[data-home-menu]')?.setAttribute('aria-label', labels['avatars.details.openTooltip']);
    }
    host.lang = code;
    host.dir = ['ar', 'he', 'fa'].includes(code) ? 'rtl' : 'ltr';
  }
  function mount() {
    if (!host?.isConnected) return;
    host.classList.toggle('hauau-avatar-list', host.id === 'avatar-list-start');
    host.innerHTML = (host.id === 'home-start' ? homeMarkup : listMarkup) + navMarkup;
    host.querySelector('a[href="' + (host.id === 'home-start' ? '#/home' : '#/avatar-list') + '"]').setAttribute('aria-current','page');
    if (currentLabels) applyLabels(currentLabels.labels, currentLabels.code);
    host.querySelector('[data-home-menu]')?.addEventListener('click', () => {
      if (passwordAccepted() && (route() === '#/explore' || ownerPart('profile')?.onboarded === true)) {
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
      const id = guide ? view.dataset.guideId : control.closest('[data-row]')?.dataset.row;
      if (view.onAvatarAction) view.onAvatarAction(action, id || '');
      else if (guide && id) {
        delete view.dataset.listAction;
        view.dataset.openGuide = id;
        control.disabled = true;
      } else if (action === 'menu' || action === 'refresh') {
        view.dataset.listAction = action;
        delete view.dataset.openGuide;
      }
    };
  }

  function ownerPart(part) {
    if (!user || user !== observedAuth?.currentUser || !project || !passwordAccepted() || document.hidden) return null;
    const login = Date.parse(user.metadata.lastSignInTime);
    if (!user.uid || !Number.isFinite(login)) return null;
    const raw = storage('sessionStorage', 'owner.start.v1.' + project + '.' + part);
    if (!raw || raw.length > 96 * 1024) return null;
    const entry = json(raw);
    if (!entry || entry.uid !== user.uid || entry.login !== login ||
        !Number.isSafeInteger(entry.at) || entry.at > Date.now()) return null;
    return entry.data;
  }
  function renderNavigation(profile) {
    const nav = host?.querySelector('nav');
    if (nav) nav.hidden = route() === '#/explore' || !passwordAccepted() ||
      !authResolved || !user || profile?.onboarded !== true;
  }
  function renderOwner() {
    const profile = ownerPart('profile');
    if (!host && isRoot() && !firstFrame && profile?.onboarded === true) {
      host = document.createElement('div');
      host.id = 'home-start';
      document.body.append(host);
      mount();
    }
    if (!host?.isConnected) return;
    renderNavigation(profile);
    if (host.id === 'home-start') {
      if (!passwordAccepted() || (route() !== '#/explore' && profile?.onboarded === false)) {
        delete host.dataset.openMenu;
      }
      const stamp = project && storage('sessionStorage', 'hauau.publicDirectory.empty.v1.' + project);
      host.querySelector('small').hidden = !(stamp && /^\d+$/.test(stamp) && Number(stamp) <= Date.now());
      if (isRoot() && !profile?.onboarded) host.remove();
      return;
    }
    drawCards(host, null, [], currentLabels?.labels || {}, {unknown:true});
  }

  function putText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  function drawCards(view, guide, rows, labels, state) {
    const owner = view.querySelector('[data-guide-owner]');
    view.querySelector('section').hidden = !guide && !state.unknown;
    if (view.dataset.guideId !== (guide?.id || '')) {
      view.dataset.guideId = guide?.id || '';
      delete view.dataset.openGuide;
      owner.querySelector('button').disabled = false;
    }
    owner.toggleAttribute('data-ready', !!guide);
    putText(owner.querySelector('h2'), guide?.nickname || guide?.name || '');
    putText(owner.querySelector('[data-subtitle]'), guide?.nickname ? guide.name : '');
    owner.querySelector('[data-visibility]').innerHTML = guide ? symbol(guide.public ? 'public' : 'lock') : '';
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
        card.innerHTML = '<div data-summary><button disabled type="button" data-list-action="chat" data-portrait>' + symbol('person') + '</button><div><h2></h2><span data-row-name></span><button hidden type="button" data-list-action="embed">Embed-Link</button><button hidden type="button" data-list-action="resume"></button><span data-message></span></div></div><div data-row-tools></div>';
      }
      previous.delete(row.id);
      putText(card.querySelector('h2'), row.nickname || row.name);
      putText(card.querySelector('[data-row-name]'), row.nickname ? row.name : '');
      const rowPortrait = card.querySelector('[data-portrait]');
      if (row.photoKey || state.photoConfirmed || state.live && row.photoUrl || row.needsSetup) {
        showPhoto(rowPortrait, (state.live || state.photoConfirmed) && row.photoUrl, row.photoKey);
      }
      if (state.live) {
        putText(card.querySelector('[data-message]'), row.message || '');
        if (!card.querySelector('[data-list-action=visibility]')) {
          for (const action of ['facts','gallery','playlists','moments','edit','visibility']) {
            const b = document.createElement('button');
            b.type = 'button';
            b.dataset.listAction = action;
            b.innerHTML = '<span aria-hidden="true" data-glyph></span>';
            (action === 'visibility' ? card : card.querySelector('[data-row-tools]')).append(b);
          }
        }
        for (const b of card.querySelectorAll('button')) {
          const action = b.dataset.listAction;
          b.disabled = !row.live || (action === 'visibility' && row.busy) || (action === 'resume' && state.guideBusy);
          b.hidden = action === 'resume' && !row.canResume;
          if (action === 'resume') putText(b, state.titles.resume);
          b.title = action === 'chat' ? row.chatLabel :
            action === 'visibility' ? row.visibilityLabel : state.titles[action];
          b.setAttribute('aria-label', b.title);
          if (b.firstElementChild?.hasAttribute('data-glyph')) {
            putText(b.firstElementChild,String.fromCodePoint(state.glyphs[action === 'visibility' ? (row.public ? 'public' : 'lock') : action]));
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
        const cached = json(storage('sessionStorage', 'hauau.start.labels'));
        if (cached?.code === code && cached.labels?.['avatars.title']) {
          applyLabels(cached.labels, code);
        }
        const response = await fetch('assets/assets/lang/' + code + '.json');
        if (!response.ok) continue;
        const labels = await response.json();
        if (request !== labelRequest) return;
        if (!labels['avatars.title']) continue;
        const selected = Object.fromEntries(labelKeys.map(key => [key, labels[key]]));
        applyLabels(selected, code);
        try { sessionStorage.setItem('hauau.start.labels', JSON.stringify(currentLabels)); } catch (_) {}
        return;
      } catch (_) {}
    }
  }
  // Flutter supplies authorized rows and handles actions. The browser keeps
  // the same elements, font, search value and decoded image after startup.
  window.hauauRenderAvatarList = (target, state, onAction) => {
    target.onAvatarRender = () => {
      if (!target.isConnected) return;
      let view = target.firstElementChild;
      const start = state.takeStart && document.getElementById('avatar-list-start');
      if (start && start.querySelector('main')) {
        const focus = start.contains(document.activeElement) ? document.activeElement : null;
        const scroll = start.scrollTop;
        const queuedGuide = start.dataset.openGuide;
        const queuedAction = start.dataset.listAction;
        if (host === start) releaseStartup();
        view = start;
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
        view.innerHTML = listMarkup + navMarkup;
        view.querySelector('a[href="#/avatar-list"]').setAttribute('aria-current','page');
        view.querySelector('input').value = state.term;
        wireList(view);
        target.append(view);
      }
      view.setAttribute('data-live','');
      if (view.lang !== state.locale && state.takeStart) {
        try { sessionStorage.setItem('hauau.avatarListLocale', state.locale); } catch (_) {}
      }
      view.lang = state.locale;
      view.dir = ['ar','he','fa'].includes(state.locale) ? 'rtl' : 'ltr';
      view.onAvatarAction = onAction;
      target.style.pointerEvents = state.interactive ? 'auto' : 'none';
      view.querySelector('nav').hidden = false;
      for (const item of view.querySelectorAll('[data-label]')) {
        putText(item, state.labels[item.dataset.label] || '');
      }
      drawCards(view, state.guide, state.rows, state.labels, state);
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

  if (!host && !isRoot()) return;
  mount();
  if (host || storage('localStorage', bindingKey) || storage('sessionStorage', bindingKey)) loadLabels();
  window.addEventListener('hauau-start-locale-changed', loadLabels);
  restoreAuth().catch(() => {});
  if (document.documentElement.dataset.hauauFirebaseReady === 'true') rememberApp().catch(() => {});
  document.addEventListener('visibilitychange', renderOwner);
  function onCacheChanged() { queueMicrotask(renderOwner); }
  window.addEventListener('hauau-owner-cache-changed', onCacheChanged);
  function handleRouteChange() {
    if (!host?.isConnected) return;
    delete host.dataset.openMenu;
    if (!['#/home', '#/avatar-list'].includes(route())) { host.remove(); return; }
    host.id = route() === '#/home' ? 'home-start' : 'avatar-list-start';
    delete host.dataset.listAction;
    delete host.dataset.openGuide;
    mount();
    renderOwner();
  }
  window.addEventListener('hashchange', handleRouteChange);
  function handlePasswordChange(event) {
    if (host?.isConnected && (!event.key || event.key === 'flutter.web_password_verified') && !passwordAccepted()) {
      delete host.dataset.openMenu;
      renderOwner();
    }
  }
  window.addEventListener('storage', handlePasswordChange);
  // Release the temporary observer as soon as Flutter owns the view.
  function releaseStartup() {
    labelRequest++;
    unsubscribe?.();
    unsubscribe = null;
    observedAuth = user = host = null;
    cleanup.disconnect();
    document.removeEventListener('visibilitychange', renderOwner);
    window.removeEventListener('hashchange', handleRouteChange);
    window.removeEventListener('storage', handlePasswordChange);
    window.removeEventListener('hauau-owner-cache-changed', onCacheChanged);
    window.removeEventListener('hauau-start-locale-changed', loadLabels);
  }
  const cleanup = new MutationObserver(() => {
    if (host && !host.isConnected) releaseStartup();
  });
  cleanup.observe(document.body, {childList:true});
})();
