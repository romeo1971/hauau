// One tab keeps its public directory subscription and nearby pages during a refresh.
importScripts('avatar-playback-v1.js');
let project, pivot, revision, selected, stopWatch, closeTimer, version = 0;
const sdk = new URL(location.href).searchParams.get('sdk');
const target = new URL(location.href).searchParams.get('avatar');
const memberHome = new URL(location.href).searchParams.has('home');
const discovery = target === null && !memberHome;
const localCounts = ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(location.href).hostname)
  ? {worker:performance.timeOrigin, pages:0, posters:0} : null;
const ports = new Set(), pages = new Map(), pending = new Map();
const homeClips = new WeakMap();
let restore, posterUrl, poster, hotClip, revisionCheck;

function finishRevisionCheck(valid) {
  revisionCheck?.finish(valid);
  revisionCheck = null;
}
let account, database, durableRead;
function mediaDatabase() {
  if (!database) database = new Promise((resolve, reject) => {
    const request = indexedDB.open('hauau.publicPlayback.v1', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('clips', {keyPath:'key'}).createIndex('until','until');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(() => null);
  return database;
}
function clipKey(row) {
  return JSON.stringify([project,account,row.id,revision,row.feedVideoUrl]);
}
async function readMediaBlob(key) {
  const db = await mediaDatabase();
  if (!db) return null;
  return new Promise(resolve => {
    const get = db.transaction('clips').objectStore('clips').get(key);
    get.onsuccess = () => resolve(get.result?.until > Date.now() ? get.result.blob : null);
    get.onerror = () => resolve(null);
  });
}
async function writeMediaBlob(key, blob) {
  const db = await mediaDatabase();
  if (!db) return;
  const store = db.transaction('clips','readwrite').objectStore('clips');
  store.put({key,blob,until:Date.now()+avatarPlayback.lifetime});
  const expired = store.index('until').openKeyCursor(IDBKeyRange.upperBound(Date.now()));
  expired.onsuccess = () => {
    const cursor = expired.result;
    if (cursor) { store.delete(cursor.primaryKey); cursor.continue(); }
  };
}
function keepClip(row, blob) {
  clearHotClip();
  hotClip = {id:row.id,url:row.feedVideoUrl,blob};
  if ('onconnect' in self) hotClip.objectUrl = URL.createObjectURL(blob);
}
function clearHotClip() {
  if (hotClip?.objectUrl) URL.revokeObjectURL(hotClip.objectUrl);
  hotClip = null;
  durableRead = null;
}
function posterFor(row) {
  const url = row?.avatarImageUrl || row?.imageUrls?.[0];
  if (!url || !/^https?:\/\//.test(url)) return null;
  if (posterUrl !== url) {
    posterUrl = url;
    if (localCounts) localCounts.posters++;
    const key = !target && !memberHome && !account && revision && row.isPublic === true
      ? JSON.stringify(['guest-photo',project,row.id,revision,url]) : null;
    poster = (async () => {
      if (key) {
        const cached = await readMediaBlob(key).catch(() => null);
        if (cached) return cached;
      }
      const response = await fetch(url, {cache:'force-cache', signal:AbortSignal.timeout(6000)});
      if (!response.ok) return null;
      const blob = await response.blob();
      if (key && blob.size && !/no-store/i.test(response.headers?.get('cache-control') || '')) {
        writeMediaBlob(key,blob).catch(() => {});
      }
      return blob;
    })().catch(() => null);
  }
  return {url, bytes:poster};
}
function sendAll(message) { for (const port of ports) port.postMessage(message); }

function activePage() {
  for (const [cursor, page] of pages) {
    if (page.items.some(row => row.id === selected)) return {cursor, page};
  }
  return pages.has('') ? {cursor:'', page:pages.get('')} : null;
}

const prefetchedAfter = new WeakSet();
async function announce(port) {
  const checkpoint = port.homeReload;
  if (checkpoint && version && revision !== undefined) {
    port.homeReload = null;
    if (checkpoint.revision === revision && checkpoint.id !== selected &&
        [...pages.values()].some(page => page.items.some(row => row.id === checkpoint.id && row.isPublic === true))) {
      selected = checkpoint.id;
      if (hotClip && hotClip.id !== selected) clearHotClip();
    }
  }
  const active = activePage();
  const generation = version, id = selected;
  const row = active?.page.items.find(row => row.id === id) || active?.page.items[0];
  // Keep one directory page ahead. Normal reads join the same request and
  // can retry a failed prefetch when the viewer reaches that page.
  if (memberHome && active?.page.next && !prefetchedAfter.has(active.page)) {
    prefetchedAfter.add(active.page);
    read(active.page.next).catch(() => {});
  }
  // The ordered member directory returns only hasFeedVideo. Resolve the
  // selected source before handing the same row to the shell and Flutter.
  if (memberHome && row?.hasFeedVideo && !('feedVideoUrl' in row)) {
    let request = homeClips.get(row);
    if (!request) {
      request = publicPage({id:row.id, feedVideo:true});
      homeClips.set(row, request);
    }
    try {
      const result = await request;
      if (generation !== version || selected !== id || !ports.has(port)) return;
      const clip = result.items.find(clip => clip.id === row.id);
      row.feedVideoUrl ??= clip?.feedVideoUrl || null;
    } catch (_) {
      if (homeClips.get(row) === request) homeClips.delete(row);
      if (generation !== version || selected !== id || !ports.has(port)) return;
      // Flutter can retry the public clip lookup with this validated page.
    }
  }
  // The login form can prepare the ordered public directory. No viewer,
  // playback position or account-scoped media belongs to it yet.
  if (port.preparingLogin) {
    port.postMessage({type:'state', version, revision, pivot, selected, active, localCounts});
    if (row) posterFor(row);
    return;
  }
  const guestPhoto = !target && !memberHome && !account && row &&
    (port.photoAvatar === row.id || !row.feedVideoUrl);
  // Start the first photo in parallel with the local video lookup on guest entry.
  if (!target && !memberHome && !account && row && !port.reloadClip) posterFor(row);
  if ((memberHome || guestPhoto || (target && port.photoAvatar === row?.id)) && active && !port.reloadClip &&
      (port.earlyId !== id || port.earlyVersion !== version)) {
    port.earlyId = id;
    port.earlyVersion = version;
    port.postMessage({type:'state', version, revision, pivot, selected, active, localCounts});
  }
  if (!hotClip && revision && row?.feedVideoUrl) {
    const key = clipKey(row);
    if (durableRead?.key !== key) durableRead = {key, result:readMediaBlob(key).catch(() => null)};
    const blob = await durableRead.result;
    if (generation !== version || selected !== id || !ports.has(port)) return;
    if (blob && !hotClip && key === clipKey(row)) keepClip(row,blob);
  }
  const clipBytes = hotClip && hotClip.id === row?.id && hotClip.url === row.feedVideoUrl ? hotClip.blob : null;
  const clipObjectUrl = clipBytes && hotClip.objectUrl;
  // Start the decoder immediately. A guest without the matching thumbnail
  // also needs the portrait from this worker in the same visit.
  const url = row?.avatarImageUrl || row?.imageUrls?.find(Boolean);
  const cachedPortrait = port.portraitCached;
  if (row?.feedVideoUrl && port.reloadClip?.id === row.id &&
      port.reloadClip.url === row.feedVideoUrl &&
      (target || (cachedPortrait?.url === url && cachedPortrait?.revision === revision))) {
    port.postMessage({type:'state', version, revision, pivot, selected, active, localCounts,
      clipBytes, clipObjectUrl});
    return;
  }
  if ((port.explore || discovery) && row?.feedVideoUrl && (port.earlyId !== row.id || port.earlyVersion !== version)) {
    port.earlyId = row.id;
    port.earlyVersion = version;
    port.postMessage({type:'state', version, revision, pivot, selected, active, localCounts, clipBytes, clipObjectUrl});
  }
  const photo = posterFor(row);
  const bytes = photo && await photo.bytes;
  if (generation !== version || selected !== id || !ports.has(port)) return;
  const include = photo && (port.lastPhoto !== photo.url || port.photoVersion !== version);
  port.postMessage({type:'state', version, revision, pivot, selected, active, localCounts, clipBytes, clipObjectUrl,
    ...(include && {photo:photo.url, blob:bytes})});
  port.lastPhoto = photo?.url;
  port.photoVersion = version;
}

async function publicPage(data) {
  const response = await fetch('https://us-central1-' + project + '.cloudfunctions.net/getPublicAvatars', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({data})
  });
  if (!response.ok) throw Error('Public feed ' + response.status);
  return (await response.json()).result;
}

async function read(cursor) {
  if (pages.has(cursor)) return pages.get(cursor);
  if (pending.has(cursor)) return pending.get(cursor);
  const generation = version;
  const request = (async () => {
    if (localCounts) localCounts.pages++;
    const requestedAt = Date.now();
    const [result, clip] = await Promise.all([
      publicPage(target ? {id:target} : {...(memberHome ? {memberHome:true} : {discoverFrom:pivot}), ...(cursor && {after:cursor})}),
      target ? publicPage({id:target, feedVideo:true}).catch(() => null) : null,
    ]);
    if (generation !== version) throw Error('Directory changed');
    const page = {items:result.items.filter(row => row.isPublic === true ||
      (!discovery && row.isPublic === false && row.guestVisible === true && (!target || row.id === target))), next:result.next || null};
    for (const row of page.items) {
      if ((target !== null || memberHome) && row.privateChatForMs > 0) row.privateChatUntilMs = requestedAt + row.privateChatForMs;
      if (row.hasFeedVideo && row.id === target && clip?.items?.[0]?.id === target) row.feedVideoUrl = clip.items[0].feedVideoUrl;
      delete row.privateChatForMs;
    }
    for (let i = discovery ? page.items.length - 1 : 0; i > 0; --i) {
      const j = Math.floor(Math.random() * (i + 1));
      [page.items[i], page.items[j]] = [page.items[j], page.items[i]];
    }
    pages.set(cursor, page);
    const current = activePage()?.cursor;
    while (pages.size > 4) {
      const old = [...pages.keys()].find(key => key !== '' && key !== cursor && key !== current);
      pages.delete(old);
    }
    return page;
  })();
  pending.set(cursor, request);
  try { return await request; }
  finally { if (pending.get(cursor) === request) pending.delete(cursor); }
}

async function prepare(preferred) {
  const generation = version;
  try {
    let cursor = '';
    while (true) {
      const page = await read(cursor);
      if (generation !== version) return;
      if (page.items.length || !page.next) {
        if (!selected) selected = page.items.find(row => row.id === preferred)?.id ?? page.items[0]?.id;
        break;
      }
      cursor = page.next;
    }
    for (const port of ports) announce(port);
  } catch (_) {
    if (version === generation) sendAll({type:'fallback'});
  }
}

function start(binding, saved) {
  if (!/^\d+\.\d+\.\d+$/.test(sdk)) throw Error('SDK');
  const base = 'https://www.gstatic.com/firebasejs/' + sdk + '/firebase-';
  importScripts(base + 'app-compat.js', base + 'firestore-compat.js');
  const app = firebase.initializeApp(binding.options);
  const db = app.firestore();
  project = app.options.projectId;
  pivot = saved?.pivot || db.collection('avatars').doc().id;
  restore = saved;
  function confirmed(next) {
    retryDelay = 300;
    finishRevisionCheck(true);
    if (version && next === revision) {
      for (const port of ports) {
        if (port.awaitingRevision) { port.awaitingRevision = false; announce(port); }
      }
      return;
    }
    const preferred = selected ?? restore?.selected;
    revision = next;
    version++;
    posterUrl = poster = null;
    clearHotClip();
    pages.clear();
    pending.clear();
    const saved = restore;
    restore = null;
    if (saved && revision && saved.revision === revision && saved.active?.page &&
        (!discovery || saved.active.page.items.every(row => row.isPublic === true)) &&
        (!target || saved.active.page.items.every(row => row.isPublic === true && row.id === target))) {
      pages.set(saved.active.cursor, saved.active.page);
      selected = saved.selected;
    } else {
      selected = undefined;
    }
    for (const port of ports) { port.awaitingRevision = false; announce(port); }
    if (!activePage()) prepare(preferred);
  }
  // A reconnecting listener can report its cache before the server replies.
  // Check the same public revision independently; never authorize a new page
  // from that cache or discard the live player for a metadata-only event.
  let probe, timer, retryDelay = 300;
  function unavailable() {
    version++;
    revision = undefined;
    restore = selected = poster = posterUrl = null;
    pages.clear();
    pending.clear();
    clearHotClip();
    finishRevisionCheck(false);
    sendAll({type:'unavailable'});
  }
  function cancelProbe() {
    clearTimeout(timer);
    probe?.abort();
    probe = null;
  }
  async function checkRevision() {
    if (probe) return;
    const request = probe = new AbortController();
    const timeout = setTimeout(() => request.abort(), 4000);
    const emulator = self.__FIREBASE_DEFAULTS__?.emulatorHosts?.firestore;
    const base = emulator ? 'http://' + emulator : 'https://firestore.googleapis.com';
    const path = '/v1/projects/' + encodeURIComponent(project) +
      '/databases/(default)/documents/publicAvatarDirectory/changes';
    try {
      const response = await fetch(base + path, {cache:'no-store', credentials:'omit', signal:request.signal});
      if (response.status === 401 || response.status === 403) {
        if (probe === request) unavailable();
        return;
      }
      if (response.status === 404) {
        if (probe === request) confirmed(null);
        return;
      }
      if (!response.ok) throw Error('Directory revision ' + response.status);
      const stamp = (await response.json()).fields?.revision?.timestampValue;
      if (typeof stamp !== 'string' || !Number.isFinite(Date.parse(stamp))) {
        if (probe === request) unavailable();
        return;
      }
      const nanos = Number((stamp.match(/\.(\d+)Z$/)?.[1] || '').padEnd(9,'0'));
      if (probe === request) confirmed(Math.floor(Date.parse(stamp) / 1000) + ':' + nanos);
    } catch (_) {
      if (probe === request && ports.size) {
        retryDelay = Math.min(retryDelay * 2, 4000);
        timer = setTimeout(checkRevision, retryDelay);
      }
    } finally {
      clearTimeout(timeout);
      if (probe === request) probe = null;
    }
  }
  function scheduleCheck() {
    if (!revisionCheck) {
      let finish;
      const ready = new Promise(resolve => { finish = resolve; });
      revisionCheck = {ready, finish};
    }
    clearTimeout(timer);
    timer = setTimeout(checkRevision, 300);
  }
  if (saved?.active) scheduleCheck();
  const unsubscribe = db.doc('publicAvatarDirectory/changes').onSnapshot({includeMetadataChanges:true}, snapshot => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
      scheduleCheck();
      return;
    }
    cancelProbe();
    const stamp = snapshot.data()?.revision;
    confirmed(stamp ? stamp.seconds + ':' + stamp.nanoseconds : null);
  }, () => { cancelProbe(); unavailable(); });
  stopWatch = () => { cancelProbe(); unsubscribe(); };
}

function connect(port) {
  clearTimeout(closeTimer);
  ports.add(port);
  port.onmessage = async ({data}) => {
    if (data.type === 'close') {
      ports.delete(port);
      port.close();
      // An external share can outlast a reload. Keep this tab's validated
      // page and clip briefly available while the user is choosing a contact.
      if (!ports.size) closeTimer = setTimeout(() => { stopWatch?.(); self.close(); },
        data.returningFromShare === true ? 60000 : 12000);
      return;
    }
    try {
      if (data.type === 'prepareLogin' && memberHome && !project) {
        port.preparingLogin = true;
        start(data.binding);
      } else if (data.type === 'open') {
        if (port.preparingLogin && project === data.binding.options.projectId) {
          port.preparingLogin = false;
          account = data.account ?? null;
        }
        port.reloadClip = data.reloadClip;
        port.photoAvatar = data.photoAvatar;
        port.portraitCached = data.portraitCached;
        port.explore = data.explore;
        if (!project) { account = data.account ?? null; start(data.binding, data.saved); }
        if (project !== data.binding.options.projectId || account !== (data.account ?? null)) {
          ports.delete(port); port.postMessage({type:'fallback'}); port.close(); return;
        }
        if (memberHome && data.homeReload && account && data.saved?.account === account &&
            data.saved.revision && data.saved.selected) {
          port.homeReload = {revision:data.saved.revision,id:data.saved.selected};
        }
        if (revisionCheck) port.awaitingRevision = true;
        else if (version && revision !== undefined) announce(port);
      } else if (data.type === 'read') {
        if (revisionCheck && !(await revisionCheck.ready)) throw Error('Directory unavailable');
        if (!ports.has(port)) return;
        const generation = version;
        const page = await read(data.cursor);
        if (generation !== version) throw Error('Directory changed');
        port.postMessage({type:'page', request:data.request, page});
      } else if (data.type === 'clipBytes') {
        const row = activePage()?.page.items.find(row => row.id === selected);
        if (row && version === data.version && row.id === data.id && row.feedVideoUrl === data.url &&
            data.blob instanceof Blob && data.blob.size > 0 && data.blob.size <= 50 * 1024 * 1024) {
          if (hotClip?.id !== row.id || hotClip.url !== data.url) {
            keepClip(row,data.blob);
            if (revision) writeMediaBlob(clipKey(row),data.blob).catch(() => {});
          }
          if (hotClip.objectUrl) port.postMessage({type:'warmClip', id:row.id, version, url:data.url, objectUrl:hotClip.objectUrl});
        }
      } else if (data.type === 'select' || data.type === 'clip' || data.type === 'prepareClip') {
        if (revisionCheck && !(await revisionCheck.ready)) return;
        if (!ports.has(port)) return;
        const row = [...pages.values()].flatMap(page => page.items).find(row => row.id === data.id);
        if (!row) return;
        if (data.type === 'prepareClip') {
          // A Home neighbour's public clip was already resolved by Flutter.
          // Keep the selected card, its decoder URL and its subscriptions live.
          if (memberHome && data.version === version && row.isPublic === true && row.hasFeedVideo &&
              !('feedVideoUrl' in row) && typeof data.url === 'string' && data.url) row.feedVideoUrl = data.url;
          return;
        }
        if (data.type === 'clip') row.feedVideoUrl = data.url;
        else selected = row.id;
        if (hotClip && (hotClip.id !== selected || (data.type === 'clip' && hotClip.url !== data.url))) clearHotClip();
        announce(port);
      }
    } catch (_) {
      if (data.type === 'read') port.postMessage({type:'page', request:data.request, error:true});
      else port.postMessage({type:'fallback'});
    }
  };
  port.start();
}
if ('onconnect' in self) self.onconnect = event => connect(event.ports[0]);
else self.onmessage = event => connect(event.ports[0]);
