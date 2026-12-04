// The HTML composer accepts a draft while Flutter starts. Only the authenticated
// worker supplies avatar data. Storage carries a random connection ID, no media or chat.
(() => {
  const config = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null');
  const gate = () => !['www.hauau.de','hauau.de'].includes(location.hostname) ||
    localStorage.getItem('flutter.web_password_verified') === 'true';
  const routeId = () => {
    const url = new URL(location.hash.slice(1) || '/', location.origin);
    return url.pathname === '/avatar-chat' && url.searchParams.get('mode') === 'private'
      ? url.searchParams.get('avatarId') : null;
  };
  const start = document.getElementById('private-chat-start');
  const input = start?.querySelector('input');
  const picture = start?.querySelector('img');
  const messages = start?.querySelector('#private-start-messages');
  function poster(source,width,height) {
    try {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1,640/Math.max(width,height));
      canvas.width = Math.max(1,Math.round(width*scale));
      canvas.height = Math.max(1,Math.round(height*scale));
      canvas.getContext('2d').drawImage(source,0,0,canvas.width,canvas.height);
      return canvas.toDataURL('image/webp',0.8);
    } catch (_) { return null; }
  }
  if (picture) picture.onload = () => {
    picture.dataset.decoded = 'true';
    window.hauauHeroMedia?.reveal();
    const time = performance.mark('hauau-private-hero-ready').startTime;
    if (['localhost','127.0.0.1'].includes(location.hostname)) {
      console.debug('Hauau Hero geladen (ms)',Math.round(time));
    }
    if (entry?.latest && !picture.src.startsWith('data:')) {
      entry.photoFrame = {url:picture.src,poster:poster(picture,picture.naturalWidth,picture.naturalHeight)};
    }
  };
  const key = 'hauau.privateChat.connection.v1';
  let entry, draftOwner, windowAccount, unsubscribe, restoredVideo, draftTaken = false, heroReady = false, historyReady = false;
  const same = (a,b) => a && b && a.uid === b.uid && a.login === b.login;
  function removeStart() { unsubscribe?.(); unsubscribe = null; start?.remove(); }
  function finish() {
    if (draftTaken && !start?.contains(restoredVideo) && (heroReady || !picture?.naturalWidth) && (historyReady || !messages?.childElementCount)) {
      requestAnimationFrame(removeStart);
    }
  }
  start?.addEventListener('hauau-video-adopted', () => { heroReady = true; finish(); });
  window.hauauPrivateHistoryFrame = id => {
    if (start?.isConnected && start.dataset.avatar === id) { historyReady = true; finish(); }
  };
  window.hauauBindChatStartAuth = subscribe => {
    if (!start?.isConnected) return;
    unsubscribe?.();
    unsubscribe = subscribe(account => {
      windowAccount = account;
      if (entry?.scope && !same(entry.scope,account)) {
        entry.close('fallback'); input.value = '';
      }
      renderProfile();
      renderMessages();
    });
  };
  function renderProfile() {
    const e = entry;
    if (!start?.isConnected || !e?.latest || e.id !== routeId() ||
        !same(e.scope,windowAccount) || e.latest.privateChatUntilMs <= Date.now()) return;
    if (!restoredVideo && e.handoff?.video && e.handoff.video === e.latest.playback?.heroVideoUrl) {
      const video = restoredVideo = document.createElement('video');
      video.dataset.source = e.handoff.video;
      if (e.clipBytes) video.dataset.objectUrl = URL.createObjectURL(e.clipBytes);
      const src = new URL(video.dataset.objectUrl || e.handoff.video);
      if (e.handoff.seconds > 0) src.hash = 't=' + e.handoff.seconds;
      video.defaultMuted = video.muted = true;
      video.autoplay = video.loop = video.playsInline = true;
      video.preload = 'auto';
      video.onloadeddata = () => window.hauauHeroMedia?.reveal();
      video.onerror = () => {
        if (video.dataset.objectUrl) {
          URL.revokeObjectURL(video.dataset.objectUrl);
          delete video.dataset.objectUrl;
          const retry = new URL(video.dataset.source);
          retry.hash = src.hash;
          video.src = retry.href;
          video.play().catch(() => {});
          return;
        }
        e.handoff.video = null;
        clearVideo();
        renderProfile();
        finish();
      };
      picture.hidden = true;
      start.prepend(video);
      video.src = src.href;
      video.play().catch(() => {});
    }
    const cachedFrame = e.handoff?.photoPoster;
    const url = cachedFrame || e.handoff?.photo || e.latest.avatarImageUrl;
    if (!restoredVideo && url && (/^https?:\/\//i.test(url) || url === cachedFrame) && picture.getAttribute('src') !== url) {
      delete picture.dataset.decoded;
      picture.src = url;
    }
    if (e.handoff?.draft && !e.restoredDraft && !draftTaken) {
      if (!input.value) input.value = e.handoff.draft;
      e.restoredDraft = true;
    }
  }
  function renderMessages() {
    if (!start?.isConnected) return;
    messages.replaceChildren();
    const e = entry;
    if (!e?.rows?.length || !e.latest || e.latest.privateChatUntilMs <= Date.now() ||
        !same(e.scope,windowAccount) || e.id !== routeId()) return;
    const now = new Date();
    const clock = date => String(date.getHours()).padStart(2,'0') + ':' + String(date.getMinutes()).padStart(2,'0');
    let lastDay;
    for (const row of e.rows.slice(0,4).reverse()) {
      const body = row.content ?? row.text;
      if (typeof body !== 'string') continue;
      const stamped = row.timestamp?.['$hauau.firestore'];
      const date = new Date(stamped?.[0] === 'time' ? stamped[1]*1000+stamped[2]/1000000 : row.timestamp);
      if (Number.isFinite(date.getTime()) && date.toDateString() !== lastDay) {
        const label = document.createElement('small');
        const day = Date.UTC(date.getFullYear(),date.getMonth(),date.getDate());
        const today = Date.UTC(now.getFullYear(),now.getMonth(),now.getDate());
        label.textContent = day === today ? 'Heute' : today-day === 86400000 ? 'Gestern' : date.toLocaleDateString('de-DE');
        messages.append(label);
        lastDay = date.toDateString();
      }
      const bubble = document.createElement('p');
      bubble.textContent = body;
      if (row.isUser === true || row.sender === 'user') bubble.dataset.user = '';
      if (Number.isFinite(date.getTime())) {
        const stamp = document.createElement('time');
        stamp.textContent = clock(date);
        bubble.append(stamp);
      }
      messages.append(bubble);
    }
    messages.scrollTop = messages.scrollHeight;
    if (['localhost','127.0.0.1'].includes(location.hostname)) {
      console.debug('Hauau sichtbarer Verlauf (ms)',Math.round(performance.now()));
    }
  }
  window.hauauDismissPrivateStart = () => {
    if (!start?.isConnected) return;
    removeStart();
    const nav = document.querySelector('body > .hauau-start-nav:not([data-live])');
    if (nav) nav.hidden = true;
    if (entry && !entry.readers.size) entry.close();
  };
  function clearPortrait() {
    clearVideo();
    messages?.replaceChildren();
    if (picture) { picture.removeAttribute('src'); delete picture.dataset.decoded; }
    heroReady = false;
  }
  function clearVideo() {
    const video = restoredVideo;
    if (!video) return;
    restoredVideo = null;
    video.onloadeddata = video.onerror = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
    if (video.dataset.objectUrl) URL.revokeObjectURL(video.dataset.objectUrl);
    if (picture) picture.hidden = false;
  }
  window.hauauPrivateReloadPlayer = (id,url) => entry?.id === id && entry.latest?.privateChatUntilMs > Date.now() &&
    same(entry.scope,windowAccount) && restoredVideo?.dataset.source === url ? restoredVideo : null;
  function open(id, expected) {
    if (!config || !id || !gate() || !navigator.onLine || typeof SharedWorker !== 'function') return null;
    if (entry?.id === id && (!entry.scope || !expected || same(entry.scope, expected))) {
      entry.scope ??= expected;
      return entry;
    }
    entry?.close();
    let name = crypto.randomUUID();
    try {
      const saved = JSON.parse(sessionStorage.getItem(key));
      sessionStorage.removeItem(key);
      if (performance.getEntriesByType('navigation')[0]?.type === 'reload' &&
          saved?.build === config.build && saved?.id === id &&
          Date.now() >= saved.at && Date.now() - saved.at <= 5000 && /^[\da-f-]{36}$/.test(saved.name)) {
        name = saved.name;
        expected ??= saved.scope;
      }
    } catch (_) {}
    let worker;
    try {
      const url = new URL('private-chat-worker.js',document.baseURI);
      url.searchParams.set('v','5');
      url.searchParams.set('sdk',config.sdk);
      url.searchParams.set('build',config.build);
      worker = new SharedWorker(url,{name,extendedLifetime:true});
    } catch (_) { return null; }
    const readers = new Set(), waiting = new Set();
    const e = entry = {id, name, port:worker.port, scope:expected, readers, waiting, close};
    let watchdog = setTimeout(() => close('fallback'), 3500);
    function finishHistory(value) {
      for (const resolve of waiting) resolve(value);
      waiting.clear();
    }
    function close(reason, detach = false) {
      if (entry !== e) return;
      entry = null;
      clearTimeout(watchdog);
      e.port.postMessage(detach ? {type:'detach',state:snapshot(e)} : 'stop');
      e.port.close();
      if (e.mediaOwner) window.hauauHeroMedia?.watch(e.mediaOwner, null);
      clearVideo();
      e.rows = e.latest = e.handoff = e.clipBytes = null;
      if (reason) window.hauauHeroMedia?.reveal();
      finishHistory(null);
      if (!detach) {
        clearPortrait();
        if (e.restoredDraft && input) input.value = '';
      }
      if (reason) for (const read of readers) read(reason);
      readers.clear();
    }
    worker.onerror = e.port.onmessageerror = () => close('fallback');
    e.port.onmessage = ({data}) => {
      if (entry !== e) return;
      if (typeof data === 'string') return close(data);
      if (data.kind === 'pending') {
        if (e.mediaOwner) window.hauauHeroMedia?.watch(e.mediaOwner, null);
        e.latest = e.rows = e.handoff = e.photoFrame = e.mediaOwner = e.clipBytes = null;
        if (e.restoredDraft && input) input.value = '';
        e.restoredDraft = false;
        clearPortrait();
        for (const read of readers) read('pending');
        return;
      }
      if (data.kind === 'historyFallback') {
        messages?.replaceChildren();
        e.rows = null;
        e.historyFailed = true;
        return finishHistory(null);
      }
      if (e.scope && !same(e.scope,data.scope)) return close('fallback');
      e.scope = data.scope;
      if (start?.isConnected && routeId() === id && windowAccount !== undefined &&
          !same(e.scope,windowAccount)) return close('fallback');
      if (data.kind === 'profile') {
        clearTimeout(watchdog);
        if (draftOwner && !same(draftOwner,e.scope) && input) input.value = '';
        draftOwner = e.scope;
        e.latest = { ...data.profile, privateChatUntilMs:data.until };
        e.clipBytes = data.clipBytes;
        const source = e.latest.playback?.heroVideoUrl;
        e.mediaOwner = e.name + '/' + data.generation;
        if (source) window.hauauHeroMedia?.watch(e.mediaOwner, source, blob => {
          if (entry === e) e.port.postMessage({type:'clipBytes', generation:data.generation, url:source, blob});
        });
        delete e.latest.privateChatForMs;
        if (data.handoff) e.handoff = data.handoff;
        renderProfile();
        for (const read of readers) read('profile', e.latest);
      } else if (data.kind === 'history') {
        e.historyFailed = false;
        e.rows = data.rows;
        renderMessages();
        finishHistory(e.rows);
      }
    };
    e.port.postMessage({id, options:config.options, expected});
    return e;
  }
  window.hauauWatchPrivateChat = (project,uid,login,id,callback) => {
    if (!login || (config && project !== config.options.projectId)) return null;
    const expected = {uid,login};
    if (start?.isConnected && id === routeId()) {
      if (draftOwner && !same(expected,draftOwner)) input.value = '';
      draftOwner = expected;
    }
    const e = open(id, expected);
    if (!e) return null;
    const read = (kind,row) => {
      if (kind === 'profile' && !same(expected,e.scope)) kind = 'fallback';
      callback(kind, row && kind === 'profile' ? JSON.stringify(row) : '');
    };
    e.readers.add(read);
    if (e.latest && e.latest.privateChatUntilMs > Date.now()) read('profile',e.latest);
    return () => { e.readers.delete(read); if (!e.readers.size) e.close(); };
  };
  window.hauauPrivateDraft = (id,value) => { if (entry?.id === id) entry.draft = value; };
  window.hauauPrivateHero = (id,photo,video) => {
    if (entry?.id === id) entry.media = {photo,video};
  };
  window.hauauPrivateVideoTime = (id,url) => {
    const saved = entry?.id === id && entry.handoff;
    if (saved?.video !== url) return 0;
    const position = saved.seconds;
    saved.seconds = 0;
    return position;
  };
  window.hauauPrivatePhoto = id => (entry?.id === id && entry.handoff?.photo) || '';
  window.hauauPrivateHeroFrame = id => {
    if (start?.isConnected && start.dataset.avatar === id) {
      heroReady = true;
      finish();
    }
  };
  function snapshot(e) {
    const state = {...(e.media || e.handoff), draft:start?.isConnected && !draftTaken ? input.value : e.draft};
    state.photo ||= e.latest?.avatarImageUrl;
    if (state.photo && state.photo === e.photoFrame?.url) state.photoPoster = e.photoFrame.poster;
    else if (state.photo && state.photo === e.handoff?.photo) state.photoPoster = e.handoff.photoPoster;
    if (!state.video) return state;
    const element = [...document.querySelectorAll('video')].find(v =>
      (v.dataset.source === state.video || v.currentSrc === state.video || v.src === state.video) && v.readyState >= 2 && v.getBoundingClientRect().height);
    if (element) {
      state.seconds = element.currentTime;
    }
    return state;
  }
  window.hauauReadPrivateHistory = async (id,uid,login) => {
    const e = entry;
    if (e?.id !== id || !same({uid,login},e.scope) || !e.latest ||
        e.latest.privateChatUntilMs <= Date.now() || e.historyFailed) return '';
    const rows = e.rows || await new Promise(resolve => {
      const done = value => { clearTimeout(timer); e.waiting.delete(done); resolve(value); };
      const timer = setTimeout(() => done(null), 3000);
      e.waiting.add(done);
    });
    return rows && e === entry && e.latest?.privateChatUntilMs > Date.now() ? JSON.stringify(rows) : '';
  };
  window.hauauRefreshPrivateChat = id => { if (entry?.id === id) entry.port.postMessage('refresh'); };
  window.hauauFinishPrivateStart = (id,uid,login) => {
    if (!start?.isConnected || draftTaken || routeId() !== id) return '';
    draftTaken = true;
    const valid = same(draftOwner,{uid,login});
    const value = valid ? JSON.stringify({text:input.value,focused:document.activeElement === input}) : '';
    input.hidden = true;
    start.dataset.composing = 'flutter';
    finish();
    return value;
  };
  window.addEventListener('pagehide', event => {
    const e = entry;
    if (!e) return;
    if (!event.persisted && e.id === routeId() && e.latest && gate()) {
      try {
        sessionStorage.setItem(key,JSON.stringify({name:e.name,build:config.build,id:e.id,scope:e.scope,at:Date.now()}));
        e.close(null,true);
        return;
      } catch (_) {}
    }
    e.close('fallback');
  }, {capture:true}); // Snapshot the shared hero before the public visit releases it.
  window.addEventListener('offline', () => entry?.close('fallback'));
  window.addEventListener('storage', event => {
    if (!event.key || event.key.startsWith('firebase:authUser:') || !gate()) {
      entry?.close('fallback');
      if (input) input.value = '';
      removeStart();
    }
  });
  window.addEventListener('hashchange', () => {
    if (routeId() !== start?.dataset.avatar) {
      removeStart();
      if (entry && !entry.readers.size && entry.id !== routeId()) entry.close();
    }
  });
  if (start) open(routeId(), null);
})();
