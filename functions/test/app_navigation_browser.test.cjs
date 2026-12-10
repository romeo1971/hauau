const assert = require('node:assert/strict');
const {execFile, spawn} = require('node:child_process');
const {existsSync} = require('node:fs');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {test} = require('node:test');
const {promisify} = require('node:util');

function captureInlineStart() {
  const nav = document.querySelector('nav');
  const logo = document.querySelector('#home-start [data-directory-content] img');
  const header = document.querySelector('#section-start header, #avatar-list-start header');
  const search = document.querySelector('#avatar-list-start input');
  const refresh = document.querySelector('#avatar-list-start [data-list-action=refresh]');
  window.initialView = {nav, links:[...nav.children], visible:nav.getBoundingClientRect().height > 0,
    selected:nav.querySelector('[aria-current]')?.hash, logo, header,
    title:header?.innerText.trim(), search, refreshX:refresh?.getBoundingClientRect().x};
  if (search) search.value = 'initial search';
  nav.children[2].click();
}

async function checkHandoff() {
  const nav = document.querySelector('nav');
  const links = [...nav.querySelectorAll('a')];
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const visible = () => !nav.hidden && getComputedStyle(nav).display !== 'none';
  const selected = () => links.findIndex(link => link.hasAttribute('aria-current'));
  const home = location.hash === '#/home';
  const avatars = location.hash === '#/avatar-list';
  const initial = window.initialView;
  check(initial.visible && visible() && links.length === 4 && nav === initial.nav &&
    links.every((link,i) => link === initial.links[i]), 'Same visible footer before external scripts');
  check(initial.selected === (home || avatars ? location.hash : undefined) &&
    selected() === (home ? 0 : avatars ? 1 : -1), 'Initial selection');
  if (!home) {
    check(initial.title && initial.header === document.querySelector('#section-start header, #avatar-list-start header'),
      'Section title must exist before scripts and survive initialization');
  }
  if (avatars) {
    const list = document.getElementById('avatar-list-start');
    check(initial.search === list.querySelector('input') && initial.search.value === 'initial search', 'Search input replaced');
    check(list.querySelector('section').hidden && list.querySelector('[data-empty]').hidden, 'Setup or empty state painted before confirmation');
    check(list.querySelector('[data-rows]').nextElementSibling === list.querySelector('section'), 'Setup precedes confirmed cards');
    list.querySelector('header [data-list-action=create]').hidden = false;
    check(initial.refreshX === list.querySelector('[data-list-action=refresh]').getBoundingClientRect().x, 'Refresh action moved');
    // Keep the live avatar query pending. Only this tab's restored Firebase sign-in may unlock the preview.
    const auth = {currentUser:null};
    const app = {name:'[DEFAULT]', options:{projectId:'fixture'}};
    window.firebase_core = {SDK_VERSION:'1.0.0', getApps:()=>[app]};
    let authChanged;
    window.firebase_auth = {initializeAuth:()=>auth, onAuthStateChanged:(_, callback)=>{
      authChanged = callback;
      return () => {};
    }};
    const user = {uid:'owner', metadata:{lastSignInTime:new Date(1000).toUTCString()}};
    const save = (part, data) => sessionStorage.setItem('owner.start.v1.fixture.'+part,
      JSON.stringify({uid:user.uid, login:1000, at:Date.now(), data}));
    save('profile', {onboarded:true, guide:'active'});
    const entries = [{id:'pending'}, {id:'old-schema', name:'Legacy'}, {id:'active',preview:{name:'Guide',public:false}},
      {id:'ready', preview:{name:'Ready fixture', public:false}}];
    save('list', entries);
    list.querySelector('input').value = '';
    document.documentElement.dataset.hauauRelease = 'fixture';
    window.dispatchEvent(new Event('hauau-firebase-ready'));
    await new Promise(resolve => setTimeout(resolve, 0));
    const previewRows = () => [...list.querySelectorAll('[data-row]')];
    check(previewRows().length === 0, 'Preview before local sign-in');
    authChanged(auth.currentUser = user);
    const card = previewRows()[0];
    check(previewRows().length === 1 && card?.querySelector('h2').textContent === 'Ready fixture' &&
      !card.querySelector('button').disabled && list.querySelector('section').hidden, 'Warm finished preview can open while query pending');
    check(card.querySelector('[data-list-action=embed]').disabled, 'Premium action needs its current entitlement');
    const opens = [];
    const receive = (action,id) => opens.push([action,id]);
    const cachedOwner = {project:'fixture',uid:'owner',login:1000};
    card.querySelector('[data-list-action=chat]').click();
    window.hauauRenderAvatarList(null, {previewOwner:cachedOwner}, receive);
    await Promise.resolve();
    check(JSON.stringify(opens) === '[["open:chat","ready"]]', 'Early click reaches the router before a live snapshot');
    list.hidden = true;
    window.hauauRenderAvatarList(null, {previewOwner:{...cachedOwner, uid:'other'}}, receive);
    check(list.hidden && !nav.getBoundingClientRect().height, 'A different owner cannot uncover the list or its footer');
    window.hauauRenderAvatarList(null, {previewOwner:cachedOwner}, receive);
    check(!list.hidden && previewRows()[0] === card && card.offsetHeight, 'Early return restores the same visible cached card');
    window.dispatchEvent(new Event('hauau-owner-cache-changed'));
    await Promise.resolve();
    check(previewRows()[0] === card, 'Same card after cache notification');
    for (const id of ['second', 'third']) {
      entries.push({id, preview:{name:id, public:false}});
      save('list', entries);
      window.dispatchEvent(new Event('hauau-owner-cache-changed'));
      await Promise.resolve();
      const ready = entries.filter(entry => entry.preview && entry.id !== 'active');
      check(previewRows().map(row => row.dataset.row).join(',') === ready.map(entry => entry.id).join(',') &&
        previewRows().every(row => !row.querySelector('[data-list-action=chat]').disabled),
        'Every finished avatar is present once and can open while confirmation is pending');
    }
    authChanged(auth.currentUser = {...user, uid:'other'});
    check(previewRows().length === 0, 'Previous owner retained');
    card.querySelector('button').click();
    check(opens.length === 1, 'Detached card opened a destination');
    authChanged(auth.currentUser = user);
    save('list', []);
    window.dispatchEvent(new Event('hauau-owner-cache-changed'));
    await Promise.resolve();
    check(previewRows().length === 0, 'Deleted card retained');
  }
  if (location.hash === '#/my-profile') {
    const app = {name:'[DEFAULT]', options:{projectId:'fixture'}};
    const auth = {currentUser:null, app};
    const user = {uid:'owner', metadata:{lastSignInTime:new Date(1000).toUTCString()}};
    let changeAccount;
    window.firebase_core = {SDK_VERSION:'1.0.0', getApps:()=>[app]};
    window.firebase_auth = {initializeAuth:()=>auth, onAuthStateChanged:(_,callback)=>{
      changeAccount = callback;
      return () => {};
    }};
    sessionStorage.setItem('hauau.avatarListLocale', 'de');
    sessionStorage.setItem('hauau.start.labels.v2', JSON.stringify({code:'de', labels:{
      'avatars.title':'Avatare', 'profile.sellerDisconnected':'Noch kein Verkäufer-Konto verbunden.',
      'seller.connect':'Als Verkäufer verbinden'
    }}));
    window.dispatchEvent(new Event('hauau-start-locale-changed'));
    sessionStorage.setItem('owner.start.v1.fixture.personal', JSON.stringify({
      uid:'owner',login:1000,at:Date.now(),data:{displayName:'Test Artist',sellerStatus:'profile.sellerDisconnected',sellerAction:'seller.connect'}
    }));
    document.documentElement.dataset.hauauRelease = 'fixture';
    window.dispatchEvent(new Event('hauau-firebase-ready'));
    await new Promise(resolve => setTimeout(resolve, 0));
    const card = () => document.querySelector('[data-profile-preview]');
    check(!card(), 'Profile before local sign-in');
    changeAccount(auth.currentUser = user);
    check(card()?.querySelector('[data-name]').textContent === 'Test Artist', 'Delayed personal preview');
    check(getComputedStyle(card().querySelector('h2')).fontSize === '16px' &&
      getComputedStyle(card().querySelector('[data-name]')).fontSize === '14px', 'Profile type metrics');
    const preview = card().querySelector('[data-profile-part=payment]');
    const liveSlot = document.createElement('div');
    document.body.append(liveSlot);
    let opens = 0;
    window.hauauRenderProfilePart(liveSlot, 'payment', {
      title:'Zahlungsmethoden', status:'Noch kein Verkäufer-Konto verbunden.', action:'Als Verkäufer verbinden'
    }, () => opens++);
    const metrics = element => {
      const box = element.getBoundingClientRect();
      return [box.width, box.height, getComputedStyle(element).font].join('|');
    };
    for (const width of [398, 200]) {
      preview.parentElement.style.width = liveSlot.style.width = width + 'px';
      for (const selector of ['h2', 'small', 'b', 'button', 'button span']) {
        const before = preview.querySelector(selector);
        const after = liveSlot.querySelector(selector);
        check(before.getBoundingClientRect().width > 0 && metrics(before) === metrics(after),
          'Profile handoff changed ' + selector + ' at width ' + width);
      }
    }
    preview.querySelector('button').click();
    liveSlot.querySelector('button').click();
    check(opens === 1 && preview.querySelector('button').disabled, 'Seller action handoff');
    liveSlot.remove();
    window.hauauBindProfileReload('fixture','owner',1000,()=>auth.currentUser === user);
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    check(JSON.parse(sessionStorage.getItem('hauau.avatarList.reload'))?.route === '#/my-profile', 'Missing warm reload handoff');
    changeAccount(auth.currentUser = {...user,uid:'next'});
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    check(!card() && !sessionStorage.getItem('hauau.avatarList.reload'), 'Prior profile survived an account switch');
  }
  if (home) {
    const shell = document.getElementById('home-start');
    const intro = shell.querySelector('[data-directory-content]');
    check(!initial.logo && !intro.querySelector('img, h1'), 'Unknown directory showed onboarding');
    const emptyKey = 'hauau.publicDirectory.empty.v1.fixture';
    sessionStorage.setItem(emptyKey, String(Date.now()));
    syncHomeIntro(shell, 'fixture');
    check(intro.querySelector('img') && intro.querySelector('small')?.textContent.includes('Avatare'),
      'Confirmed empty directory has no onboarding');
    sessionStorage.removeItem(emptyKey);
    syncHomeIntro(shell, 'fixture');
    check(!intro.querySelector('img, h1'), 'Expired empty state persisted');
    const owner = {project:'fixture',uid:'owner',login:1000};
    const save = (part,data) => sessionStorage.setItem('owner.start.v1.fixture.' + part,
      JSON.stringify({...owner,at:Date.now(),data}));
    save('profile',{onboarded:true,guide:'pending'});
    save('list',[{id:'pending'}, {id:'finished',preview:{name:'Finished',public:false}}]);
    const target = document.createElement('div');
    document.body.append(target);
    const state = {live:true, unknown:true, interactive:true, previewOwner:owner, rows:[], term:'',
      locale:'de', labels:{}, titles:{}, glyphs:{create:43}, pages:0, page:0};
    const actions = [];
    const render = changes => window.hauauRenderAvatarList(target,{...state,...changes},
      (...args) => actions.push(args));
    render({});
    const card = target.querySelector('[data-row="finished"]');
    check(card && target.querySelectorAll('[data-row]').length === 1, 'Missing finished card before first server result');
    card.querySelector('[data-list-action=chat]').click();
    const restoredSwitch = card.querySelector('[role=switch]');
    check(restoredSwitch?.textContent === 'Privat' && restoredSwitch.getAttribute('aria-checked') === 'false',
      'Restored switch shows only the active status');
    check(actions[0]?.join('/') === 'open:chat/finished' && restoredSwitch.disabled,
      'Cached card must allow opening while the publication action waits for confirmation');
    render({previewOwner:{...owner, login:2000}});
    check(!target.querySelector('[data-row]'), 'A different sign-in received a cached card');
    render({});
    render({unknown:false});
    render({});
    check(!target.querySelector('[data-row]'), 'A confirmed deletion reappeared from the startup cache');
    const show = (isPublic, busy = false) => render({unknown:false, rows:[
      {id:'finished', name:'Finished', public:isPublic, live:true, busy}
    ]});
    show(false);
    const toggle = target.querySelector('[data-row] [role=switch]');
    const width = toggle.getBoundingClientRect().width;
    check(getComputedStyle(toggle).backgroundColor === 'rgb(255, 255, 255)' &&
      getComputedStyle(toggle.firstElementChild).backgroundImage.includes('linear-gradient'),
      'Private badge has white background and gradient text');
    toggle.click();
    toggle.click();
    check(actions.filter(a=>a[0]==='set-live').length === 1 && toggle.disabled &&
      toggle.textContent === 'Öffentlich' && toggle.getAttribute('aria-checked') === 'true',
      'One click immediately shows public and locks a second write');
    show(true, true);
    show(true);
    check(!toggle.disabled, 'Confirmed badge accepts a new click');
    check(getComputedStyle(toggle).backgroundColor === 'rgba(0, 0, 0, 0)', 'Public badge has a transparent background');
    check(getComputedStyle(toggle).color === 'rgb(160, 237, 179)', 'Public badge has light green text');
    check(toggle.getBoundingClientRect().width === width,
      'Badge width changed from ' + width + ' to ' + toggle.getBoundingClientRect().width);
    toggle.click();
    check(actions.at(-1)?.join('/') === 'set-test/finished' && toggle.textContent === 'Privat',
      'The same button switches back to private');
    show(true);
    check(toggle.textContent === 'Öffentlich' && !toggle.disabled, 'A rejected change restores the public badge');
    target.remove();
  }
  check(document.documentElement.dataset.hauauNextTab === '/favorites', 'Queued startup click');
  const initialBounds = nav.getBoundingClientRect();
  const slot = document.createElement('div');
  Object.assign(slot.style, {position:'fixed', bottom:'0', left:initialBounds.x+'px',
    width:initialBounds.width+'px', height:initialBounds.height+'px'});
  document.body.append(slot);
  const calls = [];
  const owner = index => calls.push(index);
  const render = (index, active = true) => window.hauauUpdateNavigation(owner, slot, {
    selected:index, active, labels:{'navigation.home':'Home'}, direction:'ltr'
  });
  render(-1);
  check(nav.parentNode === document.body && visible(), 'Footer visible while startup still covers Flutter');
  document.querySelector('#section-start, #home-start, #avatar-list-start').remove();
  await Promise.resolve();
  check(nav.parentNode === slot && visible() && document.querySelectorAll('nav').length === 1, 'One adopted footer');
  check(nav.getBoundingClientRect().y === initialBounds.y && nav.getBoundingClientRect().width === initialBounds.width,
    'Footer geometry through handoff');
  for (const index of [0, 1, 2, 3]) {
    render(index);
    check(links[index] === nav.children[index] && selected() === index, 'Stable link and selection');
    links[index].click();
  }
  check(calls.join(',') === '0,1,2,3' && links[0].textContent === 'Home', 'Actions and labels');
  render(-1,false);
  links[0].click();
  check(calls.length === 4 && nav.inert, 'Covered route ignores actions');
  render(-1);
  links[1].focus();
  check(document.activeElement === links[1], 'Keyboard focus');
  window.hauauReleaseNavigation(owner);
  check(!nav.isConnected && !visible(), 'Login or chat removes footer');
  render(2);
  check(slot.firstElementChild === nav && links[2] === nav.children[2], 'Same footer on return');
  document.title = 'PASS';
}

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
test('one four-link footer survives startup, route selection, overlays and return', {
  skip: !existsSync(chrome), timeout: 32000
}, async t => {
  const web = path.resolve(__dirname,'../../web');
  const script = await fs.readFile(path.join(web,'avatar-list-start.js'));
  const index = await fs.readFile(path.join(web,'index.html'),'utf8');
  const scripts = index.match(/<script[^>]+src="(?:avatar-list-start|flutter_bootstrap)\.js[^"]*"[^>]*><\/script>/g);
  assert.equal(scripts.length, 2);
  assert.ok(scripts.every(tag=>tag.includes(' defer')&&!tag.includes(' async')));
  const server = http.createServer((req,res) => {
    if (req.url.startsWith('/avatar-list-start.js')) {
      res.writeHead(200, {'Content-Type':'application/javascript'});
      // Flutter's mock bundle arrives first. Browser execution must still wait for the bridge.
      setTimeout(()=>res.end(script),100);
      return;
    }
    if (req.url.startsWith('/flutter_bootstrap.js')) {
      res.writeHead(200, {'Content-Type':'application/javascript'});
      res.end('('+checkHandoff.toString()+')().catch(e=>document.title=e.message)'); return;
    }
    if (req.url !== '/') { res.writeHead(404); res.end(); return; }
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'"});
    // Simulate a returning tab. Only the presence of its owner shell is used for first paint.
    const session = `<script>sessionStorage.setItem('hauau.start.firebase.v1', '{"options":{"projectId":"fixture"}}');
      sessionStorage.setItem('owner.start.v1.fixture.profile', '');</script>`;
    res.end(index.replace('$FLUTTER_BASE_HREF', '/').replace('<head>', '<head>'+session)
      .replace(scripts[0], '<script>('+captureInlineStart.toString()+')()</script>'+scripts[0]));
  });
  await new Promise((resolve,reject) => {server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>server.close());
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'hauau-nav-'));
  t.after(()=>fs.rm(profile,{recursive:true,force:true}));
  for (const route of ['home', 'avatar-list', 'my-profile', 'creator-landing.html', 'promotion.html']) {
    const {stdout} = await promisify(execFile)(chrome,['--headless','--disable-background-networking',
      '--disable-extensions','--no-first-run','--disable-sync','--user-data-dir='+profile,
      '--dump-dom','--virtual-time-budget=6000','http://127.0.0.1:'+server.address().port+'/#/'+route],
      {timeout:14000,maxBuffer:1000000});
    assert.equal(stdout.match(/<title>([^<]*)<\/title>/)?.[1], 'PASS', route);
  }
});

async function checkWorkerRetirement() {
  const first = window.open('/app/editor', 'editor');
  const second = window.open('/app/offers', 'offers');
  if (!first || !second) throw Error('Chrome did not open both test tabs');
  const tabs = [first, second];
  async function until(condition, description) {
    const deadline = performance.now() + 10000;
    while (!(await condition())) {
      if (performance.now() > deadline) throw Error(description);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }

  await until(() => tabs.every(tab => tab.document.querySelector('textarea')), 'Documents did not open');
  const registration = await first.navigator.serviceWorker.register('/app/flutter_service_worker.js?v=previous');
  await until(() => tabs.every(tab => tab.navigator.serviceWorker.controller), 'Previous worker did not control both tabs');
  const oldWorker = registration.active;
  const documents = tabs.map(tab => tab.document);
  const fields = documents.map(doc => doc.querySelector('textarea'));
  const drafts = ['Nicht gespeicherter Seitentitel', 'Offene Kampagnenanfrage'];
  fields.forEach((field, i) => field.value = drafts[i]);

  await fetch('/update', {method: 'POST'});
  let installing;
  registration.addEventListener('updatefound', () => installing = registration.installing, {once: true});
  await registration.update();
  await until(() => installing?.state === 'activated', 'Retirement worker did not activate');
  if (installing === oldWorker) throw Error('An update must replace the original worker');
  await until(async () => {
    const current = await first.navigator.serviceWorker.getRegistration('/app/');
    return current === undefined;
  }, 'Registration remains after activation');
  for (const [i, tab] of tabs.entries()) {
    if (tab.document !== documents[i] || tab.document.querySelector('textarea') !== fields[i]) {
      throw Error('Open document or input replaced: ' + i);
    }
    if (fields[i].value !== drafts[i]) throw Error('Lost typed draft: ' + i);
  }
}

test('retiring an installed Flutter worker keeps both controlled tabs and their drafts', {
  skip: !existsSync(chrome), timeout: 30000
}, async t => {
  const passiveWorker = await fs.readFile(path.resolve(__dirname, '../../web/retire-flutter-worker.js'));
  const oldWorker = "self.addEventListener('install', e => e.waitUntil(self.skipWaiting()));" +
    "self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));";
  const documents = new Map();
  let updating = false;
  const result = Promise.withResolvers();
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/app/flutter_service_worker.js') {
      res.writeHead(200, {'Content-Type': 'application/javascript', 'Cache-Control': 'no-store'});
      res.end(updating ? passiveWorker : oldWorker);
    } else if (pathname === '/app/editor' || pathname === '/app/offers') {
      documents.set(pathname, (documents.get(pathname) || 0) + 1);
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'});
      res.end('<textarea></textarea>');
    } else if (pathname === '/update' && req.method === 'POST') {
      updating = true;
      res.writeHead(204).end();
    } else if (pathname === '/result' && req.method === 'POST') {
      let message = '';
      for await (const chunk of req) message += chunk;
      res.writeHead(204).end();
      result.resolve(message);
    } else if (pathname === '/') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end('<script>(' + checkWorkerRetirement.toString() + ')()' +
        ".then(()=>'PASS', e=>e.message).then(body=>fetch('/result',{method:'POST',body}))</script>");
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'hauau-retire-worker-'));
  const browser = spawn(chrome, ['--headless', '--disable-background-networking', '--disable-extensions',
    '--no-first-run', '--disable-sync', '--disable-popup-blocking', '--user-data-dir=' + profile,
    'http://127.0.0.1:' + server.address().port], {stdio: 'ignore'});
  const exited = new Promise(resolve => browser.once('exit', resolve));
  browser.once('error', error => result.reject(error));
  const deadline = setTimeout(() => result.reject(Error('No worker test result from Chrome')), 23000);
  t.after(async () => {
    clearTimeout(deadline);
    if (browser.exitCode === null && browser.signalCode === null) browser.kill();
    await exited;
    await fs.rm(profile, {recursive: true, force: true, maxRetries: 3});
    server.close();
  });
  assert.equal(await result.promise, 'PASS');
  assert.deepEqual(Object.fromEntries(documents), {'/app/editor': 1, '/app/offers': 1});
});
