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
}

async function checkHandoff() {
  const nav = document.querySelector('nav');
  const links = [...nav.querySelectorAll('a')];
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const visible = () => !nav.hidden && getComputedStyle(nav).display !== 'none';
  const selected = () => links.findIndex(link => link.hasAttribute('aria-current'));
  const home = location.hash === '#/home';
  if (home) {
    const toolbar = document.getElementById('home-intro').content.querySelector('[data-avatar-tools]').cloneNode(true);
    const media = toolbar.querySelector('[data-tool=media]');
    const actions = [];
    window.hauauRenderAvatarToolbar(toolbar, 'public', false, true, true, null, null,
      action => actions.push('start/' + action));
    media.click();
    window.hauauRenderAvatarToolbar(toolbar, 'public', true, true, true, {media:'Video'}, 2,
      action => actions.push('live/' + action));
    media.click();
    check(toolbar.querySelector('[data-tool=media]') === media && media.title === 'Video', 'Toolbar control replaced');
    check(toolbar.querySelector('[data-cart-count]').textContent === '(2)', 'Cart lost at handoff');
    window.hauauRenderAvatarToolbar(toolbar, 'private', false, false, false, null, 2,
      action => actions.push('private/' + action));
    media.click();
    check(media.hidden && media.disabled && toolbar.dataset.toolbarAvatar === 'private', 'Old media action retained');
    toolbar.querySelector('[data-tool=search]').click();
    check(actions.join(',') === 'start/photos,live/video,private/search', 'Toolbar dispatched twice or to the wrong card');
  }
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
    window.firebase_auth = {initializeAuth:()=>auth, getAuth:()=>auth, onAuthStateChanged:(_, callback)=>{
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
    const membership = () => window.hauauLastFavoriteSelection(JSON.stringify(cachedOwner), 'ready');
    const url = location.origin + '/artist.jpg';
    const portrait = (photo = url) => window.hauauFavoritePortraitSource(JSON.stringify(cachedOwner),'ready',photo);
    const thumb = document.createElement('canvas').toDataURL('image/png');
    save('favoritePortrait.ready', {url,thumb});
    check(portrait() === thumb && portrait(url+'?v=2') === null, 'Only the same published portrait can reuse the list thumbnail');
    check(membership() === null, 'Unknown membership must not show a confirmed empty star');
    save('favoriteIds', ['ready']);
    check(membership() === true, 'Selected star from the same signed-in profile');
    save('favoriteIds', []);
    check(membership() === false, 'A saved removal wins on the next render');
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
    check(portrait() === null, 'Account change invalidates the previous list portrait');
    check(membership() === null, 'Account change invalidates the previous star');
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
    window.firebase_auth = {initializeAuth:()=>auth, getAuth:()=>auth, onAuthStateChanged:(_,callback)=>{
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
  nav.children[2].click();
  check(document.documentElement.dataset.hauauNextTab === '/favorites', 'Queued startup click');
  const initialBounds = nav.getBoundingClientRect();
  const slot = document.createElement('div');
  Object.assign(slot.style, {position:'fixed', bottom:'0', left:initialBounds.x+'px',
    width:initialBounds.width+'px', height:initialBounds.height+'px'});
  document.body.append(slot);
  const calls = [];
  const actionErrors = [];
  window.addEventListener('error', event => actionErrors.push(event.message));
  const owner = index => calls.push(index);
  const render = (index, active = true) => window.hauauUpdateNavigation(owner, slot, {
    selected:index, active, labels:{'navigation.home':'Home'}, direction:'ltr'
  });
  render(-1);
  check(nav.parentNode === document.body && visible(), 'Footer visible while startup still covers Flutter');
  if(location.hash==='#/creator-landing.html'){
    check(document.querySelector('#section-start progress')?.getBoundingClientRect().height>0,
      'Landing editor shows loading progress before the frame is available');
  }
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
  check(!actionErrors.length, 'Footer click error: ' + actionErrors.join(', '));
  check(calls.join(',') === '0,1,2,3', 'Footer actions: ' + calls.join(','));
  check(links[0].textContent === 'Home', 'Home link label: ' + links[0].textContent);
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
  if(['#/creator-landing.html','#/promotion.html'].includes(location.hash)){
    // On a direct entry there is no Home media element to stack Flutter's
    // full-size canvas behind the platform view.
    const view=document.createElement('flutter-view'),pane=document.createElement('flt-glass-pane');
    const shadow=pane.attachShadow({mode:'open'});
    shadow.innerHTML='<flt-scene><flt-canvas-container><canvas></canvas></flt-canvas-container><slot></slot></flt-scene>';
    view.append(pane);document.body.append(view);
    window.dispatchEvent(new Event('flutter-first-frame'));
    const frame=document.createElement('iframe'),layer=shadow.querySelector('flt-canvas-container');
    frame.dataset.hauauOwnerTool='';frame.dataset.hauauOwnerActive='true';
    frame.src=location.hash.slice(1)+'?ui=app&lang=de';pane.append(frame);
    check(getComputedStyle(layer).position==='absolute','Active owner page displaced by Flutter canvas');
    frame.dataset.hauauOwnerActive='false';
    check(getComputedStyle(layer).position!=='absolute','Hidden owner page changed the other tabs');
  }
  document.title = 'PASS';
}

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
async function checkEarlyTabReload(sample) {
  const nav = document.querySelector('.hauau-start-nav');
  const root = document.documentElement;
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const ownerTab = nav.querySelector('a[href="#/avatar-list"]');
  const key = 'early-tab.' + sample;
  if (sample.startsWith('detail-')) {
    const source='#/feed/private?view=owner&from=favorites';
    const rowIds=()=>[...document.querySelectorAll('#avatar-list-start [data-row]')].map(e=>e.dataset.row);
    if (sessionStorage.getItem(key)) {
      check(location.hash === (sample==='detail-changed'?source:'#/avatar-list'),'reload ignored the selected destination or its signed-in account');
      check(!sessionStorage.getItem('hauau.pendingOwnerList'),'the one-time request was replayable');
      return;
    }
    let rows, receive, reads=0, opened=0;
    window.hauauAvatarConnection={
      rows:()=>rows,profile:()=>({onboarded:true}),discardPrepared(){},suspend(){},
      listen(_,scope,cb){check(scope.uid==='member' && scope.login===1000,'wrong worker binding');reads++;receive=cb;return ()=>{};}
    };
    window.hauauUpdateNavigation(() => opened++,null,{active:true,selected:2});
    check(location.hash===source && !nav.hidden,'missing private favorite navigation');
    ownerTab.click();
    check(location.hash===source && !document.getElementById('avatar-list-start'),'the private route was dismissed without a list');
    if (sample!=='detail-handoff') {
      sessionStorage.setItem(key,'reload');
      location.reload();
      return 'reloading';
    }
    rows=JSON.stringify(['a','b','c'].map(id=>({id,userId:'member',firstName:id,isPublic:id!=='c',avatarImageUrl:'/portrait.png'})));
    receive('rows',rows);
    await Promise.resolve();
    check(opened===1 && reads===1 && location.hash==='#/avatar-list','selection requires one authorized reader');
    check(!nav.pendingFeedTab,'a later return to the private detail must not replay the old tab selection');
    check(rowIds().join(',')==='a,b,c','the detail did not present its actual owner rows');
    rows=undefined;receive('pending','');
    check(rowIds().length===0,'invalidated private owner rows remained visible');
    return;
  }
  const go = delta => new Promise(resolve => {
    addEventListener('popstate', resolve, {once:true});
    history.go(delta);
  });
  if (sample === 'signed-out') {
    check(nav.hidden, 'The returning-member footer is hidden');
    ownerTab.click();
    check(location.hash === '#/favorites?lang=de' && !root.dataset.hauauNextTab,
      'A hidden footer queued a protected destination');
    check(!document.querySelector('[data-favorite-rows] > a, [data-rows] > [data-row]'),
      'The unsigned document rendered member data');
    return;
  }
  if (!sessionStorage.getItem(key)) {
    check(!nav.hidden && location.hash === '#/favorites?lang=de', 'Favorites is the visible entry');
    check((typeof window.hauauUpdateNavigation === 'function') === (sample !== 'inline'),
      'The click should run in the intended handler');
    const documentUrl = location.pathname + location.search;
    history.replaceState({entry:'prior'}, '', documentUrl + '#/moments?lang=de');
    history.pushState({entry:'tab'}, '', documentUrl + '#/favorites?lang=de');
    const length = history.length;
    ownerTab.click();
    check(location.hash === '#/avatar-list?lang=de', 'The click did not synchronously replace Favorites');
    check(root.dataset.hauauNextTab === '/avatar-list', 'Flutter cannot adopt the selected tab');
    check(history.state?.entry === 'tab' && history.length === length,
      'The click changed the history stack or its router state');
    if (sample === 'history') {
      await go(-1);
      check(location.hash === '#/moments?lang=de' && !root.dataset.hauauNextTab,
        'Back must cancel the pending tab before Flutter adopts it');
      await go(1);
      check(location.hash === '#/avatar-list?lang=de' && !root.dataset.hauauNextTab,
        'Forward must restore the selected URL exactly once');
      return;
    }
    sessionStorage.setItem(key, 'reload');
    location.reload();
    return 'reloading';
  }
  check(performance.getEntriesByType('navigation')[0]?.type === 'reload', 'Expected document reload');
  check(location.hash === '#/avatar-list?lang=de' && history.state?.entry === 'tab',
    'Reload lost the requested owner route or its router state');
  check(document.querySelector('#avatar-list-start input') && !document.querySelector('#section-start'),
    'The new document did not start on the owner list');
  check(nav.querySelector('[aria-current]') === ownerTab && !root.dataset.hauauNextTab,
    'The new document must start on the URL without replaying the old click');
}

test('a tab chosen before Flutter survives an immediate reload in both navigation handlers', {
  skip: !existsSync(chrome), timeout: 20000
}, async t => {
  const web = path.resolve(__dirname, '../../web');
  const index = await fs.readFile(path.join(web, 'index.html'), 'utf8');
  const bridge = await fs.readFile(path.join(web, 'avatar-list-start.js'));
  const shellReady = index.match(/<script>window\.hauauOwnerPhoto\?\.shellReady\(\);[^<]*<\/script>/)[0];
  const cases = ['inline','bridge','history','signed-out','detail-handoff','detail-reload','detail-changed'];
  const visits = [];
  const done = Promise.withResolvers();
  const server = http.createServer(async (req,res) => {
    const url = new URL(req.url,'http://localhost');
    const sample = url.searchParams.get('case');
    if (url.pathname === '/result') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      res.writeHead(204).end();
      const {error} = JSON.parse(raw);
      if (error) done.reject(Error(sample + ': ' + error));
      else if (sample === cases.at(-1)) done.resolve();
      return;
    }
    if (url.pathname === '/avatar-list-start.js') {
      res.writeHead(200, {'Content-Type':'text/javascript'}).end(bridge);
      return;
    }
    if (url.pathname !== '/' || !cases.includes(sample)) { res.writeHead(404).end(); return; }
    visits.push(sample);
    let session = sample === 'signed-out'
      ? "sessionStorage.removeItem('owner.start.v1.fixture.profile');"
      : "sessionStorage.setItem('hauau.start.firebase.v1', '{\"options\":{\"projectId\":\"fixture\"}}');" +
        "sessionStorage.setItem('owner.start.v1.fixture.profile', '');";
    if (sample.startsWith('detail-')) session += `const user={project:'fixture',uid:'member',login:1000,member:true};
      if ('${sample}'==='detail-changed' && sessionStorage.getItem('early-tab.detail-changed')) user.uid='other';
      localStorage.setItem('hauau.profile.login.fixture',JSON.stringify(user));`;
    const next = cases[cases.indexOf(sample) + 1];
    const nextHash = next?.startsWith('detail-') ? '#/feed/private?view=owner&from=favorites' : '#/favorites?lang=de';
    const check = `async () => {
      let error;
      try { if (await (${checkEarlyTabReload.toString()})(${JSON.stringify(sample)}) === 'reloading') return; }
      catch (e) { error = e.message; }
      await fetch('/result?case=${sample}', {method:'POST',body:JSON.stringify({error})});
      if (!error && ${!!next}) location.href='/?case=${next}${nextHash}';
    }`;
    const probe = sample === 'bridge' || sample === 'history' || sample.startsWith('detail-')
      ? "addEventListener('DOMContentLoaded'," + check + ');' : '(' + check + ')();';
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'"});
    res.end(index.replace('$FLUTTER_BASE_HREF','/').replace('<head>','<head><script>'+session+'</script>')
      .replace('<!-- hauau-firebase-release -->',sample.startsWith('detail-')?
        '<script id="hauau-firebase-release" type="application/json">{"build":"release-1","sdk":"1.0.0","options":{"projectId":"fixture"}}</script>':'')
      .replace(shellReady,shellReady+'<script>'+probe+'</script>'));
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'hauau-early-tabs-'));
  const browser = spawn(chrome,['--headless','--disable-background-networking','--disable-extensions',
    '--no-first-run','--disable-sync','--user-data-dir='+profile,
    'http://127.0.0.1:'+server.address().port+'/?case=inline#/favorites?lang=de'],{stdio:'ignore'});
  const exited = new Promise(resolve => browser.once('exit',resolve));
  browser.once('error',done.reject);
  const deadline = setTimeout(()=>done.reject(Error('No early tab result from Chrome after '+visits.join(', '))),15000);
  t.after(async () => {
    clearTimeout(deadline);
    if (browser.exitCode === null && browser.signalCode === null) browser.kill();
    await exited;
    await fs.rm(profile,{recursive:true,force:true,maxRetries:3});
    server.close();
  });
  await done.promise;
});

test('a same-login favorite reload paints its rows before the first contentful paint', {
  skip: !existsSync(chrome), timeout: 20000
}, async t => {
  const web = path.resolve(__dirname, '../../web');
  const index = await fs.readFile(path.join(web, 'index.html'), 'utf8');
  const bridge = await fs.readFile(path.join(web, 'avatar-list-start.js'), 'utf8');
  const release = {build:'release-1', sdk:'1.0.0', options:{projectId:'fixture'}};
  const owner = {project:'fixture', uid:'member', login:1000, member:true};
  const pages = new Set(), results = new Map(), finished = Promise.withResolvers();
  let scripts = 0;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const sample = url.searchParams.get('case') || 'warm';
    if (url.pathname === '/result') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      results.set(sample, JSON.parse(raw));
      res.writeHead(204).end();
      if (results.size === 5) finished.resolve();
      return;
    }
    if (['/hero-media-start.js','/hero-media-worker.js','/portrait.png'].includes(url.pathname)) {
      const photo = url.pathname.endsWith('.png');
      res.writeHead(200, {'Content-Type':photo?'image/png':'text/javascript','Cache-Control':'no-store'});
      res.end(await fs.readFile(path.join(web,photo?'favicon.png':url.pathname.slice(1))));
      return;
    }
    if (url.pathname==='/assets/assets/lang/fr.json') {
      res.writeHead(200,{'Content-Type':'application/json'}).end(await fs.readFile(path.join(web,'../assets/lang/fr.json')));
      return;
    }
    if (url.pathname === '/avatar-list-start.js') {
      scripts++;
      res.writeHead(200, {'Content-Type':'text/javascript','Cache-Control':'no-store'});
      setTimeout(() => res.end("performance.mark('list-bridge');" + bridge), 400);
      return;
    }
    if (url.pathname !== '/') { res.writeHead(404).end(); return; }
    res.writeHead(200, {'Content-Type':'text/html','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'self'; img-src 'self' data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'"});
    if (sample==='partial' && !pages.has(sample)) {
      pages.add(sample);
      const source = `<script>document.addEventListener('DOMContentLoaded',()=>{
        if(location.hash!=='#/home')throw Error('missing Home entry');
        history.replaceState(history.state,'',location.pathname+location.search+'#/favorites');
        // Flutter has rendered the membership, but has not received the
        // private profile. Run the actual production pagehide handler.
        hauauBindFavoriteReload('fixture','member',1000,()=>JSON.stringify({page:0,pages:1,
          rows:[{id:'one',isPublic:true,firstName:'One'},{id:'private'},{id:'two',isPublic:true,firstName:'Two'}]}));
        location.reload();
      });</script>`;
      res.end(index.replace('$FLUTTER_BASE_HREF','/').replace('<!-- hauau-firebase-release -->',
        '<script type="application/json" id="hauau-firebase-release">'+JSON.stringify(release)+'</script>'+source));
      return;
    }
    if (sample!=='new-tab' && !pages.has(sample)) {
      pages.add(sample);
      const marker = {...owner, build:release.build, route:'#/favorites',
        ...(sample==='owned' && {worker:'present',favoriteIds:['private']}),
        favorites:{page:0,pages:1,rows:[
          {id:'public',isPublic:true,firstName:'A'}, {id:'private',owned:true,firstName:'private'},
          {id:'other',isPublic:true,firstName:'B'},
        ]}};
      res.end('<script>localStorage.setItem("hauau.profile.login.fixture",JSON.stringify(' +
        JSON.stringify({...owner, uid:sample === 'changed' ? 'new-account' : owner.uid}) +
        '));sessionStorage.setItem("hauau.avatarList.reload",JSON.stringify({...'+JSON.stringify(marker)+
        ',at:Date.now()}));'+(sample==='owned'?
          "(async()=>{await navigator.serviceWorker.register('/hero-media-worker.js');await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise(r=>navigator.serviceWorker.addEventListener('controllerchange',r,{once:true}));location.reload()})()":
          'location.reload()')+'</script>');
      return;
    }
    const probe = `<script>
      const receipt=JSON.parse(sessionStorage.getItem('hauau.avatarList.reload'));
      const startedEmpty=sessionStorage.length===0;
      if (['partial','new-tab'].includes('${sample}')) {
        let rows, membership, reads=0;
        window.heldOwnerRows=0;
        window.hauauAvatarConnection={rows:()=>rows,favoritePage:()=>membership,name:()=>'existing-head',
          holdRows(scope){if (!rows || scope.uid!=='member') return null; window.heldOwnerRows++;
            return ()=>{window.heldOwnerRows--;};},
          listen(_,scope,receive){
            if (++reads!==1 || scope.uid!=='member' || scope.login!==1000 || scope.project!=='fixture' ||
                scope.favoritePage!==0 || !scope.includeOwnerProfile) throw Error('unexpected reader');
            membership={page:0,pages:1,ids:['one','private','two']}; receive('page','');
            window.removePrivateFavorite=()=>{membership={page:0,pages:1,ids:['one','two']};rows=undefined;receive('page','');};
            window.revokeFavoritePage=()=>{membership=undefined;rows=undefined;receive('pending','');};
            setTimeout(()=>{
              rows=JSON.stringify([{id:'one',userId:'member',isPublic:true,firstName:'Published',firstNamePublic:true},
                {id:'private',userId:'member',nickname:'Private owner',imageUrls:[location.origin+'/portrait.png']},
                {id:'two',userId:'member',isPublic:true,firstName:'Undisclosed',nickname:'Second',nicknamePublic:true}]);
              receive('rows',rows);
            },600);return ()=>{};
          }};
      }
      if ('${sample}' === 'owned') {
        let rows, reads=0;
        window.hauauAvatarConnection={rows:()=>JSON.stringify([{id:'different',userId:'member'}])};
        window.hauauFavoriteOwnerConnection={prepare(){},rows:()=>rows,favoriteIds:()=>['private'],
          listen(_,scope,receive){
            if (++reads !== 1) throw Error('duplicate favorite query');
            setTimeout(()=>{rows=JSON.stringify([{id:'private',userId:scope.uid,nickname:'Private owner',
              imageUrls:[location.origin+'/portrait.png']}]);receive('rows',rows);},1350);
            return ()=>{};
          }};
      }
      if (['partial','new-tab','owned'].includes('${sample}')) {
        document.addEventListener('load',event=>{
          const image=event.target;
          if (image.tagName==='IMG' && image.naturalWidth && image.closest('[data-owned-favorite]')?.querySelector('b')?.textContent==='Private owner') {
            performance.mark('owned-portrait');
          }
        },true);
      }
      new MutationObserver((_,observer) => {
        if (document.querySelectorAll('[data-favorite-rows] > a').length !== 3) return;
        performance.mark('favorite-rows'); observer.disconnect();
      }).observe(document, {subtree:true, childList:true});
      window.addEventListener('load', () => new PerformanceObserver(async (list,observer) => {
        const paint = list.getEntriesByName('first-contentful-paint')[0];
        if (!paint) return; observer.disconnect();
        const rowNames=()=>[...document.querySelectorAll('[data-favorite-rows] > a > b')].map(e=>e.textContent);
        const labels=rowNames();
        const pageLabels=[...document.querySelectorAll('.hauau-favorite-pager button')].map(b=>b.getAttribute('aria-label'));
        const sourcePortrait=document.querySelector('[data-owned-favorite] img');
        let kept, released, target, finalTarget, afterRemoval, reusedPortrait, onDenied;
        if ('${sample}'!=='changed') {
          window.hauauFinishSection(true); // A frame from an offstage Home cannot dismiss Favorites.
          document.querySelector('.hauau-start-nav a[href="#/home"]').click();
          target=location.hash;
          if ('${sample}'==='new-tab') {
            // Flutter opens a different bounded candidate window on the way home.
            window.hauauFavoriteOwnerConnection={rows:()=> '[]',favoriteIds:()=>['one']};
          }
          window.dispatchEvent(new Event('hauau-owner-cache-changed'));
          window.hauauFinishSection(); // The outgoing Flutter Favorites header has painted.
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          kept=rowNames();
          reusedPortrait=!!sourcePortrait?.naturalWidth && sourcePortrait===document.querySelector('[data-owned-favorite] img');
          if ('${sample}'==='partial') {
            window.removePrivateFavorite();
            afterRemoval=rowNames();
            window.revokeFavoritePage();
          }
          else if ('${sample}'==='warm') {
            const key='hauau.profile.login.fixture';
            const other={project:'fixture',uid:'other',login:2000,member:true};
            localStorage.setItem(key,JSON.stringify(other));
            window.dispatchEvent(new StorageEvent('storage',{key,newValue:JSON.stringify(other)}));
          } else if ('${sample}'==='owned') {
            document.querySelector('.hauau-start-nav a[href="#/moments"]').click();
            window.hauauFinishSection(true);
          }
          else {
            window.hauauFavoriteOwnerConnection.favoriteIds=()=>['private'];
            window.dispatchEvent(new Event('hauau-owner-cache-changed'));
            await Promise.resolve();
            onDenied=[rowNames()[1],!!document.querySelector('[data-owned-favorite] img')];
            window.hauauFinishSection(true);
          }
          released=rowNames();
          finalTarget=location.hash;
        }
        await fetch('/result?case=${sample}',{method:'POST',body:JSON.stringify({
          paint:paint.startTime, rows:performance.getEntriesByName('favorite-rows')[0]?.startTime,
          bridge:performance.getEntriesByName('list-bridge')[0]?.startTime,
          portrait:performance.getEntriesByName('owned-portrait')[0]?.startTime,
          labels, pageLabels, kept, released, target, finalTarget, afterRemoval, reusedPortrait, onDenied, remainingReaders:window.heldOwnerRows,
          navigation:performance.getEntriesByType('navigation')[0].type,startedEmpty,
          receipt:receipt?.favorites?.rows?.find(row=>row.id==='private')
        })});
        if ('${sample}' === 'warm') location.href='/?case=owned#/favorites';
        if ('${sample}' === 'owned') {
          localStorage.setItem('flutter.language_code',JSON.stringify('fr'));
          window.open('/?case=new-tab#/favorites','_blank','noopener');
        }
        if ('${sample}' === 'new-tab') location.href='/?case=partial#/home';
        if ('${sample}' === 'partial') location.href='/?case=changed#/favorites';
      }).observe({type:'paint',buffered:true}));
    </script>`;
    res.end(index.replace('$FLUTTER_BASE_HREF','/').replace('<!-- hauau-firebase-release -->',
      '<script type="application/json" id="hauau-firebase-release">'+JSON.stringify(release)+'</script>'+probe));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'hauau-favorite-paint-'));
  const browser = spawn(chrome, ['--headless','--disable-background-networking','--disable-extensions','--disable-popup-blocking',
    '--no-first-run','--disable-sync','--user-data-dir='+profile,
    'http://127.0.0.1:'+server.address().port+'/?case=warm#/favorites'], {stdio:'ignore'});
  const exited = new Promise(resolve => browser.once('exit',resolve));
  browser.once('error', finished.reject);
  const deadline = setTimeout(() => finished.reject(Error('No paint result from Chrome after '+JSON.stringify([...results]))), 18000);
  t.after(async () => {
    clearTimeout(deadline);
    if (browser.exitCode === null && browser.signalCode === null) browser.kill();
    await exited;
    await fs.rm(profile,{recursive:true,force:true,maxRetries:3});
    server.close();
  });
  await finished.promise;
  const warm = results.get('warm'), owned = results.get('owned'), changed = results.get('changed');
  assert.ok(warm.bridge <= warm.rows && warm.rows <= warm.paint, JSON.stringify(warm));
  assert.ok(owned.portrait >= 1350 && owned.portrait <= owned.paint, JSON.stringify(owned));
  assert.equal(changed.rows, undefined);
  assert.ok(changed.paint < changed.bridge + 500, 'a lost binding released paint immediately: '+JSON.stringify(changed));
  assert.deepEqual(warm.kept,warm.labels);
  assert.deepEqual(warm.released,[],'changing the login discards the outgoing rows');
  assert.deepEqual(owned.kept,owned.labels);
  assert.deepEqual(owned.released,[],'another tab choice cancels the outgoing Home handoff');
  assert.equal(owned.finalTarget,'#/moments');
  for (const sample of ['partial','new-tab']) {
    const result=results.get(sample);
    assert.deepEqual(result.labels,['Published','Private owner','Second']);
    assert.deepEqual(result.pageLabels,['Page précédente','Page suivante']);
    assert.equal(result.target,'#/home');
    assert.deepEqual(result.kept,result.labels,'the URL and the outgoing Flutter frame keep the authorized list until Home paints');
    assert.deepEqual(result.released,[],sample==='partial'?'worker revocation removes the source immediately':'the Home frame removes the source');
    assert.equal(result.remainingReaders,0,'the source reader is released when the handoff ends');
    assert.ok(result.rows <= result.portrait && result.portrait <= result.paint,JSON.stringify(result));
  }
  assert.equal(results.get('new-tab').startedEmpty,true,'independent tab has no session storage');
  assert.equal(results.get('new-tab').reusedPortrait,true,'the decoded private portrait remains the same DOM image');
  assert.deepEqual(results.get('new-tab').onDenied,['Avatar',false],'revalidation of that exact row removes its private name and image');
  assert.equal(results.get('new-tab').navigation,'navigate');
  assert.deepEqual(results.get('partial').receipt,{id:'private'},'the actual Home-to-favorites pagehide transferred an ID-only row');
  assert.equal(results.get('partial').navigation,'reload');
  assert.equal(results.get('partial').afterRemoval.length,2,'a newer membership trims the outgoing list even as owner rows revalidate');
  assert.ok(!results.get('partial').afterRemoval.includes('Private owner'));
  assert.equal(scripts, 6, 'one list script request per document');
  t.diagnostic('New tab first paint '+Math.round(results.get('new-tab').paint)+' ms; immediately reloaded tab '+Math.round(results.get('partial').paint)+' ms');
  t.diagnostic('Confirmed private favorite portrait at '+Math.round(owned.portrait)+' ms, first paint at '+Math.round(owned.paint)+' ms');
});

test('one four-link footer survives startup, route selection, overlays and return', {
  skip: !existsSync(chrome), timeout: 32000
}, async t => {
  const web = path.resolve(__dirname,'../../web');
  const script = await fs.readFile(path.join(web,'avatar-list-start.js'));
  const feed = await fs.readFile(path.join(web,'guest-discovery-start.js'));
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
    if (req.url.startsWith('/guest-discovery-start.js')) {
      res.writeHead(200, {'Content-Type':'application/javascript'});
      res.end(feed); return;
    }
    if (req.url !== '/') { res.writeHead(404); res.end(); return; }
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'"});
    // Simulate a returning tab. Only the presence of its owner shell is used for first paint.
    const session = `<script>sessionStorage.setItem('hauau.start.firebase.v1', '{"options":{"projectId":"fixture"}}');
      sessionStorage.setItem('owner.start.v1.fixture.profile', '');</script>`;
    const shellReady = index.match(/<script>window\.hauauOwnerPhoto\?\.shellReady\(\);[^<]*<\/script>/)?.[0];
    assert.ok(shellReady);
    res.end(index.replace('$FLUTTER_BASE_HREF', '/').replace('<head>', '<head>'+session)
      .replace(shellReady, shellReady+'<script>('+captureInlineStart.toString()+')()</script>'));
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

test('owner rows across two releases are authorized before their first contentful paint', {
  skip: !existsSync(chrome), timeout: 35000
}, async t => {
  const root = path.resolve(__dirname, '../../web');
  const [index, bridge, connection, worker, mediaStart, mediaWorker] = await Promise.all(
    ['index.html','avatar-list-start.js','owner-avatar-connection.js','owner-avatar-worker.js','hero-media-start.js','hero-media-worker.js'].map(file=>fs.readFile(path.join(root,file),'utf8')));
  const favoriteCases = ['favorite-tab','favorite-click','favorite-filtered','favorite-switched','favorite-removed','favorite-denied'];
  const newTabCases = ['new-tab-same','new-tab-compatible','new-tab-denied','new-tab-other-project','new-tab-logout','new-tab-active'];
  const cases = ['uncontrolled','legacy','compatible','filtered','unattached','revoked','changed',...favoriteCases,...newTabCases];
  const filtered = sample => ['filtered','unattached','favorite-filtered'].includes(sample);
  const stages = new Map(), reads = [], profileReads = [], results = new Map(), finished = Promise.withResolvers();
  let active, send;
  const activeSource = Promise.withResolvers();
  const pixels = [], captures = [], images = new Map();
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function capture(sample, phase) {
    const {data} = await send('Page.captureScreenshot',{format:'png'});
    const png = Buffer.from(data,'base64');
    images.set(sample + '/' + phase, png);
    const pixel = await require('sharp')(png).extract({left:2,top:2,width:1,height:1}).removeAlpha().raw().toBuffer();
    pixels.push({sample, phase, rgb:[...pixel]});
  }
  const fingerprint = 'a'.repeat(64), options = {projectId:'fixture',appId:'fixture-app'};
  const scope = {project:'fixture',uid:'owner',login:1000,member:true};
  const realWorker = worker.replace("importScripts(base + 'app-compat.js', base + 'auth-compat.js');", `
    const auth = {currentUser:null,onAuthStateChanged(fn) {
      fetch('/auth').then(r=>r.json()).then(user => { auth.currentUser = user; fn(user); });
      return () => {};
    }};
    function query() {
      const q = {where(field,op,value){if(op==='in') q.ids=value; else q.owner=value; return q;},
        orderBy(){return q;},limit(n){q.size=n;return q;},onSnapshot(_,fn,fail) {
          fetch('/rows?owner='+q.owner+'&limit='+(q.size||'')+'&ids='+(q.ids||[]).join(',')).then(r=>r.json())
            .then(rows=>rows.error ? fail({code:rows.error}) : fn({metadata:{},docs:rows.map(row=>({id:row.id,data:()=>row}))}));
          return ()=>{};
        }};
      return q;
    }
    const firebase={firestore:{FieldPath:{documentId:()=> '__name__'}},initializeApp: options=>({
      options,auth:()=>auth,firestore:()=>({collection:name=>name==='users'?{doc:uid=>({onSnapshot(_,notify,fail){
        this.get({source:'server'}).then(notify,fail);return ()=>{};
      },get:async({source})=>{
        const reply=await(await fetch('/owner-profile?uid='+uid+'&source='+source+'&project='+options.projectId)).json();
        if(reply.error) throw {code:reply.error};
        return {metadata:{fromCache:false,hasPendingWrites:false},data:()=>reply};
      }})}:query()})
    })};`);
  const server = http.createServer(async(req,res)=>{
    const url = new URL(req.url,'http://localhost'), sample = url.searchParams.get('case');
    const js = code=>res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-store'}).end(code);
    const reply = data=>res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(data));
    if (url.pathname === '/hero-media-start.js') return js(mediaStart);
    if (url.pathname === '/hero-media-worker.js') return js(mediaWorker);
    if (url.pathname === '/owner-avatar-connection.js') return js(connection);
    if (url.pathname === '/owner-avatar-worker.js') return js(realWorker);
    if (url.pathname === '/avatar-list-start.js') return js(bridge);
    if (url.pathname === '/auth') return reply(active==='new-tab-logout'?null:{uid:(active==='changed'&&stages.get(active)===2)||
      active==='favorite-switched'?'other':'owner',metadata:{lastSignInTime:new Date(1000).toUTCString()}});
    if (url.pathname === '/owner-profile') {
      profileReads.push({sample:active,stage:stages.get(active),uid:url.searchParams.get('uid'),source:url.searchParams.get('source'),project:url.searchParams.get('project')});
      return setTimeout(()=>reply(active==='new-tab-denied'?{error:'permission-denied'}:
        {isOnboarded:false,activeAvatarGuideId:'draft'}),200);
    }
    if (url.pathname === '/rows') {
      const ids=url.searchParams.get('ids'),limit=url.searchParams.get('limit'),owner=url.searchParams.get('owner');
      reads.push({sample:active,stage:stages.get(active),ids,limit,owner});
      const rows = owner!=='owner' || active==='revoked'&&stages.get(active)===2 || active==='favorite-removed' ? [] :
        ids?ids.split(','):newTabCases.includes(active)?['draft','a','b','c']:['a','b','c'];
      if (active==='favorite-denied') return setTimeout(()=>reply({error:'permission-denied'}),50);
      const delay = active==='new-tab-compatible' ? 5250 : active==='favorite-tab' || active==='new-tab-same' ? 1350 : 100;
      if (['uncontrolled','legacy'].includes(active) && stages.get(active)===2) {
        captures.push(capture(active,'pending'));
      }
      return setTimeout(()=>reply(rows.map((id,i)=>({id,userId:'owner',isPublic:i===0,firstName:'Name '+id,avatarImageUrl:'/portrait.png'}))),delay);
    }
    if (url.pathname === '/pending-owner-document') {
      captures.push(capture('favorite-tab','pending'));
      return res.writeHead(204).end();
    }
    if (url.pathname === '/click-target') {
      let raw='';for await(const chunk of req)raw+=chunk;
      results.set('click-target',JSON.parse(raw));return res.writeHead(204).end();
    }
    if (url.pathname === '/active-source') {
      let raw='';for await(const chunk of req)raw+=chunk;
      activeSource.resolve(JSON.parse(raw));return res.writeHead(204).end();
    }
    if (url.pathname === '/result') {
      let raw='';for await (const chunk of req) raw+=chunk;
      if (['uncontrolled','legacy','favorite-tab'].includes(sample)) await capture(sample,'confirmed');
      results.set(sample,JSON.parse(raw)); res.writeHead(204).end();
      if(cases.every(k=>results.has(k)))finished.resolve();
      return;
    }
    if (url.pathname !== '/' || !cases.includes(sample)) {res.writeHead(404).end();return;}
    active=sample;
    const stage = (stages.get(sample)||0)+1;
    stages.set(sample,stage);
    res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:"});
    const release={build:'release-2',sdk:'1.0.0',
      options:sample==='new-tab-other-project'&&stage===2?{projectId:'other-project',appId:'other-app'}:options,
      ownerFeedWorker:sample==='new-tab-active'?'b'.repeat(64):fingerprint};
    if (sample==='new-tab-active' && stage===1) {
      const probe=`<script>
        const owner=${JSON.stringify(scope)};
        sessionStorage.setItem('source-document','first');
        document.title='Owner list source tab';
        localStorage.setItem('hauau.profile.login.fixture',JSON.stringify(owner));
        const rows=()=>[...document.querySelectorAll('#avatar-list-start [data-row]')].map(e=>e.dataset.row);
        addEventListener('storage',e=>{
          if(e.key!=='test-owner-second-ready')return;
          function reportVisibleRows(){
            if(document.hidden)return;
            document.removeEventListener('visibilitychange',reportVisibleRows);
            requestAnimationFrame(()=>fetch('/active-source',{method:'POST',
              body:JSON.stringify({rows:rows(),confirmed:JSON.parse(window.hauauAvatarConnection.rows(owner)||'[]').map(r=>r.id)})}));
          }
          document.addEventListener('visibilitychange',reportVisibleRows);
          reportVisibleRows();
        });
        const observer=new MutationObserver(()=>{
          if(rows().join(',')!=='a,b,c')return;
          observer.disconnect();window.open('/?case=new-tab-active#/avatar-list','_blank','noopener');
        });observer.observe(document,{subtree:true,childList:true});
      </script>`;
      res.end(index.replace('$FLUTTER_BASE_HREF','/').replace('<!-- hauau-firebase-release -->',
        '<script type="application/json" id="hauau-firebase-release">'+JSON.stringify(release)+'</script>'+probe));
      return;
    }
    if (newTabCases.includes(sample) && stage===1) {
      // Real separate, opener-less tab: local Firebase identity hints are
      // shared by origin. Session rows, profile and worker ports stay behind.
      const old={...release,build:sample==='new-tab-compatible'?'release-1':release.build};
      const probe=`<script>
        localStorage.setItem('hauau.profile.login.fixture',JSON.stringify(${JSON.stringify(scope)}));
        sessionStorage.setItem('owner.start.v1.fixture.profile',JSON.stringify({...${JSON.stringify(scope)},at:Date.now(),data:{onboarded:true,guide:'wrong'}}));
        sessionStorage.setItem('source-document','test-source');
        addEventListener('load',async()=>{
          await navigator.serviceWorker.ready;
          window.open('/?case=${sample}#/avatar-list','_blank','noopener');
        });
      </script>`;
      res.end(index.replace('$FLUTTER_BASE_HREF','/').replace('<!-- hauau-firebase-release -->',
        '<script type="application/json" id="hauau-firebase-release">'+JSON.stringify(old)+'</script>'+probe));
      return;
    }
    if (favoriteCases.includes(sample) && stage <= 2) {
      // Reload the real Favorites shell, then click and reload before Flutter
      // or the destination list has ever attached a reader to this document.
      const page = filtered(sample) ? {page:1,search:'Name',ids:['y','x']} : {page:0,search:'',ids:['a','b','c']};
      const setup = `const login=${JSON.stringify(scope)};
        const save=(part,data)=>sessionStorage.setItem('owner.start.v1.fixture.'+part,JSON.stringify({...login,at:Date.now(),data}));
        sessionStorage.setItem('hauau.start.firebase.v1',JSON.stringify(${JSON.stringify(release)}));
        localStorage.setItem('hauau.profile.login.fixture',JSON.stringify(login));
        save('profile',{onboarded:${!['favorite-tab','favorite-click'].includes(sample)}});save('list',[{id:'revoked',preview:{name:'Revoked',public:false}}]);
        save('position',${JSON.stringify({page:page.page,search:page.search})});save('listPage',${JSON.stringify(page)});`;
      const click = `if (location.hash !== '#/favorites' || document.getElementById('avatar-list-start')) throw Error('Wrong source');
        document.querySelector('.hauau-start-nav a[href="#/avatar-list"]').click();
        if (location.hash !== '#/avatar-list') throw Error('Missing target');`;
      const probe = `<script>addEventListener('DOMContentLoaded',async()=>{
        await navigator.serviceWorker.ready;
        if(!navigator.serviceWorker.controller) await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));
        ${stage===2?click:''}
        ${stage===2 && sample==='favorite-click'?`
          const rows=()=>[...document.querySelectorAll('#avatar-list-start [data-row]')].map(e=>e.dataset.row);
          for(let i=0;i<80 && !rows().length;i++)await new Promise(r=>setTimeout(r,25));
          await fetch('/click-target',{method:'POST',body:JSON.stringify({route:location.hash,rows:rows()})});`:''}
        location.reload();
      });</script>`;
      res.end(index.replace('$FLUTTER_BASE_HREF','/').replace('<!-- hauau-firebase-release -->',
        '<script type="application/json" id="hauau-firebase-release">'+JSON.stringify(release)+'</script>'+
        (stage===1?'<script>'+setup+'</script>':'')+probe));
      return;
    }
    if (stage===1) {
      const old = {build:'release-1',sdk:'1.0.0',options,...(sample==='compatible'&&{ownerFeedWorker:fingerprint})};
      // Mount the old release's actual bounded worker watches. The old schema
      // stored their random port names, but did not yet record a worker hash.
      res.end('<style>html{background:rgb(37,161,79)}</style><script src="/owner-avatar-connection.js"></script><script>(async()=>{'+`
        const scope=${JSON.stringify(scope)},old=${JSON.stringify(old)};
        const save=(part,data)=>sessionStorage.setItem('owner.start.v1.fixture.'+part,JSON.stringify({...scope,at:Date.now(),data}));
        save('profile',{onboarded:true});
        save('list',[{id:'revoked',preview:{name:'Stale cached name',public:true}}]);
        save('position',{page:${['filtered','unattached'].includes(sample)?1:0},search:${JSON.stringify(['filtered','unattached'].includes(sample)?'Name':'')}});
        save('listPage',{page:${['filtered','unattached'].includes(sample)?1:0},search:${JSON.stringify(['filtered','unattached'].includes(sample)?'Name':'')},ids:${JSON.stringify(['filtered','unattached'].includes(sample)?['y','x']:['a','b','c'])},pages:2});
        localStorage.setItem('hauau.profile.login.fixture',JSON.stringify({...scope,uid:${JSON.stringify(sample==='changed'?'other':'owner')}}));
        if (${JSON.stringify(sample)} !== 'uncontrolled') {
        await navigator.serviceWorker.register('/hero-media-worker.js');await navigator.serviceWorker.ready;
        if(!navigator.serviceWorker.controller) await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));
        }
        const first=window.hauauAvatarConnection, page=window.hauauOwnerPageConnection;
        const listen=(handle,owner)=>new Promise(resolve=>handle.listen(old,owner,state=>{if(state==='rows')resolve()}));
        await listen(first,scope);
        const ids=${['filtered','unattached'].includes(sample)?"['y','x']":"null"};
        if(ids && ${JSON.stringify(sample)} !== 'unattached') await listen(page,{...scope,ownerPageIds:ids});
        const receipt={...scope,build:old.build,worker:first.name(scope),retainList:true,workerOnly:false,
          ...(ids&&${JSON.stringify(sample)} !== 'unattached'&&{pageWorker:page.name(scope),ownerPageIds:ids}),
          ...(old.ownerFeedWorker&&{ownerWorker:old.ownerFeedWorker,sdk:old.sdk,appId:old.options.appId})};
        window.addEventListener('pagehide',()=>{
          sessionStorage.setItem('hauau.avatarList.reload',JSON.stringify({...receipt,at:Date.now()}));
          first.suspend(false,true);page.suspend(false,!!ids);
        });
        await new Promise(resolve => setTimeout(resolve,150));
        location.reload();
      `+'})()</script>');return;
    }
    const expected=filtered(sample)?['y','x']:['a','b','c'];
    const next=cases[cases.indexOf(sample)+1];
    const probe=`<style>body:has(#avatar-list-start header)::after{content:'';position:fixed;left:0;top:0;width:8px;height:8px;background:rgb(51,102,189);z-index:2147483647} body:has(#avatar-list-start [data-row])::after{background:rgb(230,81,140)}</style><script>
      let seen=false;
      if (${JSON.stringify(sample)}==='favorite-tab') addEventListener('DOMContentLoaded',()=>{
        fetch('/pending-owner-document');
      },{once:true});
      if (${JSON.stringify(sample)}==='new-tab-same') addEventListener('DOMContentLoaded',()=>{
        const href=location.href;
        history.replaceState({origin:true,state:null},'',location.pathname+location.search);
        history.pushState({flutter:true},'',href);
      });
      const rows=()=>[...document.querySelectorAll('#avatar-list-start [data-row]')].map(e=>e.dataset.row);
      new MutationObserver(()=>{const ids=rows(); if(ids.length) seen=true;
        if(!performance.getEntriesByName('owner-rows').length && JSON.stringify(ids)===${JSON.stringify(JSON.stringify(expected))}) performance.mark('owner-rows');
      }).observe(document,{subtree:true,childList:true});
      new PerformanceObserver(async(list,obs)=>{const entry=list.getEntriesByName('first-contentful-paint')[0];
        if(!entry)return;obs.disconnect();await new Promise(r=>setTimeout(r,200));
        if (${JSON.stringify(sample)}==='new-tab-active')localStorage.setItem('test-owner-second-ready',String(Date.now()));
        await fetch('/result?case=${sample}',{method:'POST',body:JSON.stringify({paint:entry.startTime,
          rows:rows(),seen,foreignTab:sessionStorage.getItem('source-document'),opener:!!window.opener,
          navType:performance.getEntriesByType('navigation')[0]?.type,labels:[...document.querySelectorAll('#avatar-list-start [data-row] h2')].map(h=>{
            const range=document.createRange();range.selectNodeContents(h);const rect=range.getBoundingClientRect();
            return {left:Math.floor(rect.left),top:Math.floor(rect.top),width:Math.ceil(rect.width),height:Math.ceil(rect.height)};
          }),ready:performance.getEntriesByName('owner-rows')[0]?.startTime})});
        ${next?'location.href="/?case='+next+(favoriteCases.includes(next)?'#/favorites':newTabCases.includes(next)&&next!=='new-tab-active'?'#/moments':'#/avatar-list')+'";':''}
      }).observe({type:'paint',buffered:true});
    </script>`;
    res.end(index.replace('$FLUTTER_BASE_HREF','/').replace('<!-- hauau-firebase-release -->',
      '<script type="application/json" id="hauau-firebase-release">'+JSON.stringify(release)+'</script>'+probe));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const profile=await fs.mkdtemp(path.join(os.tmpdir(),'hauau-owner-release-paint-'));
  const browser=spawn(chrome,['--headless','--disable-background-networking','--disable-extensions','--disable-popup-blocking','--no-first-run',
    '--disable-sync','--window-size=950,1000','--user-data-dir='+profile,'--remote-debugging-port=0','about:blank'],{stdio:'ignore'});
  const exited=new Promise(resolve=>browser.once('exit',resolve));browser.once('error',finished.reject);
  const deadline=setTimeout(()=>finished.reject(Error('Missing owner results '+JSON.stringify([...results])+' reads '+JSON.stringify(reads))),26000);
  t.after(async()=>{clearTimeout(deadline);if(browser.exitCode===null&&browser.signalCode===null)browser.kill();
    await exited;await fs.rm(profile,{recursive:true,force:true,maxRetries:3});server.close();});
  let port;
  for(let i=0;i<100&&!port;i++){
    try {port=Number((await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);} catch(_) {await pause(40);}
  }
  assert.ok(port,'isolated Chromium DevTools endpoint');
  const [tab]=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  const socket=new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  let seq=0;const calls=new Map();
  socket.onmessage=e=>{const message=JSON.parse(e.data),call=calls.get(message.id);if(call){calls.delete(message.id);message.error?call.reject(Error(message.error.message)):call.resolve(message.result);}};
  send=(method,params={})=>new Promise((resolve,reject)=>{calls.set(++seq,{resolve,reject});socket.send(JSON.stringify({id:seq,method,params}));});
  await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/?case=uncontrolled#/avatar-list'});
  await finished.promise;
  // The list clears protected DOM rows while its tab is hidden. Bring the
  // actual source tab back before checking what its user sees on return.
  const {targetInfos}=await send('Target.getTargets');
  const sourceTab=targetInfos.find(target=>target.type==='page' && target.title==='Owner list source tab');
  assert.ok(sourceTab,'the original owner-list tab stays open');
  await send('Target.activateTarget',{targetId:sourceTab.targetId});
  const firstTab=await activeSource.promise;
  assert.deepEqual(firstTab,{rows:['a','b','c'],confirmed:['draft','a','b','c']},'both tabs keep their own live port');
  await Promise.all(captures);
  socket.close();
  const rowColor = [230,81,140], shellColor = [51,102,189];
  for (const {sample, phase, rgb} of pixels) {
    if (sample === 'uncontrolled' && phase === 'pending') {
      assert.ok([rowColor,shellColor].some(color => color.toString() === rgb.toString()),
        'with no controller the list interface or the rows must be visible');
    } else {
      assert.deepEqual(rgb,rowColor,'the first controlled screenshot includes the confirmed rows');
    }
  }
  assert.equal(pixels.length,6,pixels.map(p=>p.sample+'/'+p.phase).join(', '));
  // Inspect real glyphs inside each card, independently of the compositor
  // markers used to distinguish the two documents and the pending header.
  for (const sample of ['legacy','favorite-tab']) {
    const glyphs = results.get(sample).labels;
    assert.equal(glyphs.length,3);
    for (const phase of ['pending','confirmed']) {
      for (const rect of glyphs) {
        const area = await require('sharp')(images.get(sample + '/' + phase)).extract(rect).grayscale().raw().toBuffer();
        assert.ok(area.some(level => level > 200), 'the actual row name is visible in the ' + phase + ' screenshot');
      }
    }
  }
  for(const sample of cases){
    const result=results.get(sample);
    if (newTabCases.includes(sample)) {
      assert.equal(result.foreignTab,null,'the new tab must have its own session storage');
      assert.equal(result.opener,false);
      assert.equal(result.navType,'navigate');
    }
    if (['revoked','changed','favorite-switched','favorite-removed','favorite-denied','new-tab-denied','new-tab-other-project','new-tab-logout'].includes(sample)) {
      assert.equal(result.seen,false,sample+' '+JSON.stringify(result));assert.deepEqual(result.rows,[]);continue;
    }
    if(sample!=='uncontrolled') assert.ok(result.ready <= result.paint,sample+' '+JSON.stringify(result));
    assert.deepEqual(result.rows,filtered(sample)?['y','x']:['a','b','c']);
  }
  assert.ok(reads.some(r=>r.sample==='legacy'&&r.stage===2),'a legacy release receives a fresh bounded query');
  assert.equal(reads.filter(r=>r.sample==='compatible').length,1,'an unchanged worker retains the one active query');
  for (const sample of newTabCases) {
    const authorized = !['new-tab-other-project','new-tab-logout'].includes(sample);
    assert.equal(reads.filter(r=>r.sample===sample).length,authorized?1:0,sample);
    assert.equal(profileReads.filter(r=>r.sample===sample).length,authorized?1:0,sample);
  }
  assert.ok(reads.filter(r=>r.sample==='new-tab-active').every(r=>r.stage===1),'no second avatar-list query');
  assert.ok(profileReads.filter(r=>r.sample==='new-tab-active').every(r=>r.stage===1),'no second owner-profile read');
  assert.ok(profileReads.every(r=>r.project==='fixture'&&r.uid===(r.sample==='changed'&&r.stage===2?'other':'owner')&&r.source==='server'));
  // The favorites request can already be in flight at navigation time. Use
  // the fresh tab's delayed request to exercise the full post-navigation wait.
  assert.ok(results.get('new-tab-compatible').ready >= 5000,'a slow successful reply outlives the short paint timeout');
  assert.ok(results.get('favorite-denied').paint < 1350,'permission denial released paint without waiting for a timeout');
  t.diagnostic('Slow owner rows ready at '+Math.round(results.get('favorite-tab').ready)+' ms, first paint at '+
    Math.round(results.get('favorite-tab').paint)+' ms; denied owner request first paint at '+
    Math.round(results.get('favorite-denied').paint)+' ms; new tab rows at '+Math.round(results.get('new-tab-same').ready)+
    ' ms, first paint at '+Math.round(results.get('new-tab-same').paint)+' ms; live second tab rows at '+
    Math.round(results.get('new-tab-active').ready)+' ms, first paint at '+Math.round(results.get('new-tab-active').paint)+' ms');
  assert.deepEqual(results.get('click-target'),{route:'#/avatar-list',rows:['a','b','c']},
    'the clicked tab shows its three verified owner rows before Flutter or a document reload');
  for (const sample of favoriteCases) {
    const observed = reads.filter(r=>r.sample===sample);
    // Both destinations use the same head. It can start on the fresh favorites
    // page, on the click, or on reload. A filtered page adds its exact IDs.
    assert.equal(observed.length,sample==='favorite-switched'?0:filtered(sample)?2:1,
      sample+' '+JSON.stringify(observed));
  }
  assert.ok(reads.every(r=>r.owner===(r.sample==='changed'&&r.stage===2?'other':'owner')&&
    (r.limit==='5'||r.ids==='y,x')),JSON.stringify(reads));
});
