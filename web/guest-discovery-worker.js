// One tab keeps its public directory subscription and nearby pages during a refresh.
let project, pivot, revision, selected, stopWatch, closeTimer, version = 0;
const sdk = new URL(location.href).searchParams.get('sdk');
const target = new URL(location.href).searchParams.get('avatar');
const localCounts = ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(location.href).hostname)
  ? {worker:performance.timeOrigin, pages:0, posters:0} : null;
const ports = new Set(), pages = new Map(), pending = new Map();
let restore, posterUrl, poster, hotClip;
function posterFor(row) {
  const url = row?.avatarImageUrl || row?.imageUrls?.[0];
  if (!url || !/^https?:\/\//.test(url)) return null;
  if (posterUrl !== url) {
    posterUrl = url;
    if (localCounts) localCounts.posters++;
    poster = fetch(url, {cache:'force-cache', signal:AbortSignal.timeout(6000)})
      .then(response => response.ok ? response.blob() : null).catch(() => null);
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

async function announce(port) {
  const active = activePage();
  const generation = version, id = selected;
  const row = active?.page.items.find(row => row.id === id) || active?.page.items[0];
  const clipBytes = hotClip && hotClip.id === row?.id && hotClip.url === row.feedVideoUrl ? hotClip.blob : null;
  // A restored video can start as soon as its public row is confirmed.
  // Flutter already prepares the gallery photos independently in this mode.
  if (row?.feedVideoUrl && port.reloadClip?.id === row.id &&
      port.reloadClip.url === row.feedVideoUrl) {
    port.postMessage({type:'state', version, revision, pivot, selected, active, localCounts,
      clipBytes});
    return;
  }
  if (port.explore && row?.feedVideoUrl && (port.earlyId !== row.id || port.earlyVersion !== version)) {
    port.earlyId = row.id;
    port.earlyVersion = version;
    port.postMessage({type:'state', version, revision, pivot, selected, active, localCounts, clipBytes});
  }
  const photo = posterFor(row);
  const bytes = photo && await photo.bytes;
  if (generation !== version || selected !== id || !ports.has(port)) return;
  const include = photo && (port.lastPhoto !== photo.url || port.photoVersion !== version);
  port.postMessage({type:'state', version, revision, pivot, selected, active, localCounts, clipBytes,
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
      publicPage(target ? {id:target} : {discoverFrom:pivot, ...(cursor && {after:cursor})}),
      target ? publicPage({id:target, feedVideo:true}).catch(() => null) : null,
    ]);
    if (generation !== version) throw Error('Directory changed');
    const page = {items:result.items.filter(row => row.isPublic === true), next:result.next || null};
    for (const row of page.items) {
      if (target !== null && row.privateChatForMs > 0) row.privateChatUntilMs = requestedAt + row.privateChatForMs;
      if (row.hasFeedVideo && row.id === target && clip?.items?.[0]?.id === target) row.feedVideoUrl = clip.items[0].feedVideoUrl;
      delete row.privateChatForMs;
    }
    for (let i = target === null ? page.items.length - 1 : 0; i > 0; --i) {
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

async function prepare() {
  const generation = version;
  try {
    let cursor = '';
    while (true) {
      const page = await read(cursor);
      if (generation !== version) return;
      if (page.items.length || !page.next) {
        if (!selected) selected = page.items[0]?.id;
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
  stopWatch = db.doc('publicAvatarDirectory/changes').onSnapshot({includeMetadataChanges:true}, snapshot => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
      if (version && revision !== undefined) {
        revision = undefined;
        version++;
        pages.clear();
        pending.clear();
        poster = posterUrl = hotClip = null;
        sendAll({type:'unavailable'});
      }
      return;
    }
    const stamp = snapshot.data()?.revision;
    const next = stamp ? stamp.seconds + ':' + stamp.nanoseconds : null;
    if (version && next === revision) return;
    revision = next;
    version++;
    posterUrl = poster = hotClip = null;
    pages.clear();
    pending.clear();
    const saved = restore;
    restore = null;
    if (saved && revision && saved.revision === revision && saved.active?.page &&
        (!target || saved.active.page.items.every(row => row.isPublic === true && row.id === target))) {
      pages.set(saved.active.cursor, saved.active.page);
      selected = saved.selected;
    } else {
      selected = undefined;
    }
    for (const port of ports) announce(port);
    if (!activePage()) prepare();
  }, () => sendAll({type:'fallback'}));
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
      if (data.type === 'open') {
        port.reloadClip = data.reloadClip;
        port.explore = data.explore;
        if (!project) start(data.binding, data.saved);
        if (version && revision !== undefined) announce(port);
      } else if (data.type === 'read') {
        const generation = version;
        const page = await read(data.cursor);
        if (generation !== version) throw Error('Directory changed');
        port.postMessage({type:'page', request:data.request, page});
      } else if (data.type === 'clipBytes') {
        const row = activePage()?.page.items.find(row => row.id === selected);
        if (row && version === data.version && row.id === data.id && row.feedVideoUrl === data.url &&
            data.blob instanceof Blob && data.blob.size > 0 && data.blob.size <= 50 * 1024 * 1024) {
          hotClip = {id:row.id, url:data.url, blob:data.blob};
        }
      } else if (data.type === 'select' || data.type === 'clip') {
        const row = [...pages.values()].flatMap(page => page.items).find(row => row.id === data.id);
        if (!row) return;
        if (data.type === 'clip') row.feedVideoUrl = data.url;
        else selected = row.id;
        if (hotClip && (hotClip.id !== selected || (data.type === 'clip' && hotClip.url !== data.url))) hotClip = null;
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
