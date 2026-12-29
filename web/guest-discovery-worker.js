// One tab keeps its public directory subscription and nearby pages during a refresh.
let project, pivot, revision, selected, stopWatch, closeTimer, version = 0;
const sdk = new URL(location.href).searchParams.get('sdk');
const target = new URL(location.href).searchParams.get('avatar');
const memberHome = new URL(location.href).searchParams.has('home');
const homeProtocol = new URL(location.href).searchParams.get('home');
const homePhotoCheck = homeProtocol === 'home-reload-v12' || homeProtocol === 'home-reload-v13';
const homeReloadCheck = homePhotoCheck || homeProtocol === 'home-reload-v11';
const safariWindow = ['home-safari-v13','home-safari-v14','home-safari-v15'].includes(homeProtocol);
const restorePrefix = row => homeProtocol === 'home-safari-v15' &&
  typeof row?.mediaVersion === 'string' && !!row.mediaVersion.trim();
if (safariWindow) {
  try { importScripts('home-video.js?v=1'); } catch (_) { /* Optional cache policy. */ }
}
function rememberHome(store,id) {
  if (safariWindow && account) globalThis.hauauHomeVideo?.remember(store,account,{id});
}
const discovery = target === null && !memberHome;
const firefoxGuest = discovery && new URL(location.href).searchParams.get('protocol') === 'guest-public-v23';
const safariVisibleGuest = discovery && new URL(location.href).searchParams.get('protocol') === 'guest-public-v26';
const safariGuest = safariVisibleGuest || (discovery && new URL(location.href).searchParams.get('protocol') === 'guest-public-v25');
// A new client can restore a page saved before the worker learned about
// revocations. Its current protocol takes precedence over that old page.
const verifyRows = new URL(location.href).searchParams.get('checkpointVersion') === '1';
const localCounts = ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(location.href).hostname)
  ? {worker:performance.timeOrigin, pages:0, posters:0} : null;
const ports = new Set(), pages = new Map(), pending = new Map();
const homeClips = new WeakMap();
let restore, posterUrl, poster, hotClip, revisionCheck, terminal, checkUntilLive, reloadCheck;

function finishRevisionCheck(valid) {
  revisionCheck?.finish(valid);
  revisionCheck = null;
}
let account, database, durableRead, databaseBlocked = false;
function mediaDatabase() {
  if (!database) database = new Promise(resolve => {
    const request = indexedDB.open('hauau.publicPlayback.v1', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('clips', {keyPath:'key'}).createIndex('until','until');
    };
    // A blocked open can still succeed later. Release this card, then let
    // subsequent reads and writes use the connection once it actually opens.
    request.onblocked = () => { databaseBlocked = true; resolve(null); };
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => { database = null; };
      db.onversionchange = () => { database = null; db.close(); };
      database = Promise.resolve(db);
      databaseBlocked = false;
      resolve(db);
      if (queuedMedia.size && !writingMedia) drainMedia();
    };
    request.onerror = () => {
      // An earlier blocked event may already have settled this promise.
      database = null;
      databaseBlocked = false;
      queuedMedia.clear();
      resolve(null);
    };
  }).catch(() => {
    // indexedDB.open itself can throw before a request exists.
    database = null;
    return null;
  });
  return database;
}
function clipKey(row, edition = revision, projectId = project) {
  return JSON.stringify([projectId,account,row.id,row.mediaVersion ? 'doc:'+row.mediaVersion : edition,row.feedVideoUrl,row.publicationEpoch ?? 0]);
}
function homePrefix(part) {
  if (!memberHome || !account || !part) return;
  const {bytes,offset,end,total,etag} = part;
  if (!(bytes instanceof Blob) || !/^video\/[a-z0-9.+-]+(?:;|$)/i.test(bytes.type) ||
      !bytes.size || (bytes.size > 1024 * 1024 && !(safariWindow && part.seconds === 5)) ||
      offset !== 0 || end !== bytes.size-1 ||
      !Number.isSafeInteger(total) || total < bytes.size || total > 50 * 1024 * 1024 ||
      (etag !== null && typeof etag !== 'string')) return;
  return {bytes,offset,end,total,etag,...(safariWindow && part.seconds === 5 && {seconds:5})};
}
async function readMediaBlob(key, lookup) {
  // A suspended IndexedDB request may never complete or signal an error.
  // Bound only this optional read. Publication still needs a server result.
  let timer;
  const deadline = new Promise(resolve => {
    timer = setTimeout(() => resolve(null), 400);
  });
  try {
    const db = await Promise.race([mediaDatabase(), deadline]);
    if (!db) {
      if (lookup) lookup.unavailable = true;
      return null;
    }
    const tx = db.transaction('clips');
    const get = tx.objectStore('clips').get(key);
    const result = new Promise(resolve => {
      tx.onabort = get.onerror = () => resolve(null);
      get.onsuccess = () => resolve(get);
    });
    const row = (await Promise.race([result, deadline]))?.result;
    if (!row || row.key !== key) return null;
    if (row.prefix) {
      const part = row.prefix;
      if (!lookup?.allowPrefix || !(part.bytes instanceof ArrayBuffer) ||
          part.bytes.byteLength > 50 * 1024 * 1024 || typeof part.type !== 'string') return null;
      const prefix = homePrefix({...part,bytes:new Blob([part.bytes],{type:part.type})});
      if (prefix && Array.isArray(row.until) && row.until[1] === prefix.bytes.size) {
        lookup.prefix = prefix;
        if (safariWindow) rememberHome(db.transaction('clips','readwrite').objectStore('clips'),key);
      }
      return null;
    }
    const blob = row.blob instanceof Blob ? row.blob :
      row.bytes instanceof ArrayBuffer ? new Blob([row.bytes], {type:row.type}) : null;
    if (!blob?.size) return null;
    if (lookup) {
      // Both old and new video records are keyed by project, viewer, card,
      // edition, URL and publication epoch. Only an authorized row can
      // consume this lookup. The old numeric expiry was not a grant.
      if (blob.size > 50 * 1024 * 1024 || (Array.isArray(row.until) && row.until[1] !== blob.size)) return null;
      lookup.until = Number.MAX_SAFE_INTEGER;
      if (safariWindow) rememberHome(db.transaction('clips','readwrite').objectStore('clips'),key);
      return blob;
    }
    return row.until > Date.now() ? blob : null;
  } finally { clearTimeout(timer); }
}
// Coalesce repeated writes of the same original, not different cards.
// A stalled store can retain the latest Home selection and two neighbours,
// plus the transaction already in progress. Posters retain their own slot.
const queuedMedia = new Map();
let writingMedia = false, writingEntry;
function cacheMedia(kind, key, blob) {
  if (terminal || typeof indexedDB === 'undefined') return;
  if (kind === 'poster' && typeof avatarPlayback === 'undefined') {
    try { importScripts('avatar-playback-v1.js'); } catch (_) { return; }
  }
  // Keep the existing index without a blocking schema upgrade. An array
  // sorts after numeric expiries and carries the byte size for key-only
  // eviction, avoiding materialization of every cached video on each write.
  const until = kind === 'video' ? [Date.now(),blob.size] : Date.now() + avatarPlayback.lifetime;
  const slot = kind === 'video' && memberHome ? key : kind;
  queuedMedia.delete(slot);
  queuedMedia.set(slot,{key,blob,generation:version,until});
  if (memberHome && queuedMedia.size > 3) queuedMedia.delete(queuedMedia.keys().next().value);
  if (!writingMedia && !databaseBlocked) drainMedia();
}
async function drainMedia() {
  writingMedia = true;
  try {
    while (queuedMedia.size) {
      const db = await mediaDatabase();
      if (!db || !queuedMedia.size) break;
      const next = queuedMedia.keys().next().value;
      const entry = queuedMedia.get(next);
      queuedMedia.delete(next);
      if (Array.isArray(entry.until) || entry.until > Date.now()) {
        writingEntry = entry;
        await writeMediaBlob(db,entry).catch(() => {});
        writingEntry = null;
      }
    }
  } finally {
    if (!databaseBlocked) queuedMedia.clear();
    writingMedia = false;
  }
}
// Only evict other originals when the browser actually rejects the write.
// Never load video bodies for eviction or clear a different viewer's data.
function freeVideoSpace(db, key, size) {
  const viewer = JSON.stringify(JSON.parse(key).slice(0,2)).slice(0,-1)+',';
  return new Promise((resolve,reject) => {
    const tx = db.transaction('clips','readwrite');
    let count = 0;
    tx.oncomplete = () => resolve(count > 0);
    tx.onabort = () => reject(tx.error);
    const store = tx.objectStore('clips');
    const scan = store.index('until').openKeyCursor();
    scan.onsuccess = () => {
      const cursor = scan.result;
      if (!cursor) return;
      if (cursor.primaryKey !== key && cursor.primaryKey.startsWith(viewer)) {
        store.delete(cursor.primaryKey);
        size -= Array.isArray(cursor.key) ? cursor.key[1] : size;
        if (++count >= 4 || size <= 0) return;
      }
      cursor.continue();
    };
  });
}
async function writeMediaBlob(db, {key,blob,until,generation}) {
  function put(media) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('clips','readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      const store = tx.objectStore('clips');
      store.put({key,until,...media});
      const video = Array.isArray(until);
      if (video) rememberHome(store,key);
      const prefix = JSON.stringify(JSON.parse(key).slice(0,3)).slice(0,-1)+',';
      // Remove only superseded versions of this viewer's card. Numeric
      // records may still contain valid legacy videos, so expire photos only.
      const scan = video ? store.openKeyCursor(IDBKeyRange.bound(prefix,prefix+'\uffff')) :
        store.index('until').openKeyCursor(IDBKeyRange.upperBound(Date.now()));
      scan.onsuccess = () => {
        const cursor = scan.result;
        if (!cursor) return;
        if (video ? cursor.primaryKey !== key : cursor.primaryKey.startsWith('["guest-photo",')) {
          store.delete(cursor.primaryKey);
        }
        cursor.continue();
      };
    });
  }
  try {
    await put({blob});
  } catch (error) {
    // Some ephemeral stores accept binary values but reject Blob records.
    // Retry once in the same store, with the original identity and expiry.
    const current = () => generation === version && !terminal && ports.size &&
      (Array.isArray(until) || until > Date.now());
    if (!current()) return;
    if (error?.name === 'QuotaExceededError') {
      if (Array.isArray(until) && await freeVideoSpace(db,key,blob.size) && current()) await put({blob});
      return;
    }
    const bytes = await blob.arrayBuffer();
    if (current()) await put({bytes,type:blob.type});
  }
}
function keepClip(row, blob) {
  clearHotClip();
  hotClip = {id:row.id,url:row.feedVideoUrl,blob, key:row.mediaVersion && clipKey(row)};
  if ('onconnect' in self) {
    try { hotClip.objectUrl = URL.createObjectURL(blob); }
    catch (_) { /* The page can still open the bytes in its own document. */ }
  }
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
    const generation = version;
    const key = !target && !memberHome && !account && revision && row.isPublic === true
      ? JSON.stringify(['guest-photo',project,row.id,row.mediaVersion ? 'doc:'+row.mediaVersion : revision,url,row.publicationEpoch ?? 0]) : null;
    poster = (async () => {
      if (key) {
        const cached = await readMediaBlob(key).catch(() => null);
        if (cached) return cached;
      }
      const response = await fetch(url, {cache:'force-cache', signal:AbortSignal.timeout(6000)});
      if (!response.ok) return null;
      const blob = await response.blob();
      if (key && generation === version && posterUrl === url && blob.size &&
          !/no-store/i.test(response.headers?.get('cache-control') || '')) {
        cacheMedia('poster',key,blob);
      }
      return blob;
    })().catch(() => null);
  }
  return {url, bytes:poster};
}
function sendAll(message) { for (const port of ports) port.postMessage(message); }

function endWatch(type) {
  terminal = {type};
  queuedMedia.clear();
  stopWatch?.();
  stopWatch = null;
  finishRevisionCheck(false);
  sendAll(terminal);
}

function activePage() {
  for (const [cursor, page] of pages) {
    if (page.items.some(row => row.id === selected)) return {cursor, page};
  }
  return pages.has('') ? {cursor:'', page:pages.get('')} : null;
}

const prefetchedAfter = new WeakSet();
function canAnnounce(port) {
  return ports.has(port) && (port.opened || port.preparingLogin) && !port.awaitingRevision;
}
// Only return adjacent public originals from the currently confirmed page.
async function guestReturnClip(port, data) {
  function previous() {
    const eligible = memberHome ? account && data.account === account :
      safariGuest && port.explore && account === null;
    if (!eligible || !verifyRows || !port.opened || !canAnnounce(port) ||
        terminal || revisionCheck || !revision || project !== data.project || pivot !== data.pivot ||
        version !== data.version || revision !== data.revision || selected !== data.selected) return;
    const items = activePage()?.page.items;
    const index = items?.findIndex(row => row.id === selected);
    if (!(index >= 0)) return;
    const merged = safariWindow && Array.isArray(data.windowIds) && data.windowIds.length <= 3;
    const current = items[index], row = merged ? data.windowIds.includes(data.id) &&
      (items.find(item => item.id === data.id) ||
        pages.get(activePage().page.next)?.items.find(item => item.id === data.id)) :
      items[index-1]?.id === data.id ? items[index-1] :
        safariWindow && items[index+2]?.id === data.id ? items[index+2] : items[index+1];
    if (current.isPublic === true && current.feedVideoUrl === data.source &&
        (current.publicationEpoch ?? 0) === data.sourceEpoch && row?.isPublic === true && row.hasFeedVideo &&
        row.id === data.id && row.id !== selected && row.feedVideoUrl && row.feedVideoUrl === data.url &&
        (row.publicationEpoch ?? 0) === data.epoch) return row;
  }
  const row = previous();
  if (!row || !Number.isSafeInteger(data.request) || (!memberHome && hotClip?.blob.size >= 50 * 1024 * 1024)) return;
  const key = clipKey(row);
  // Combining separate byte ranges requires the file's media version.
  // A legacy directory revision alone only qualifies complete originals.
  const allowPrefix = memberHome && typeof row.mediaVersion === 'string' && !!row.mediaVersion.trim();
  if (data.type === 'guestReturnPrefix') {
    if (!allowPrefix) return;
    const prefix = homePrefix(data.prefix);
    const miss = port.prefixMisses?.get(row);
    if (!prefix || miss?.request !== data.request || miss.key !== key || miss.selected !== selected) return;
    // WebKit can reject a nested Blob with UnknownError on transaction
    // completion. Store the bounded interval directly as binary instead.
    const [db,bytes] = await Promise.all([mediaDatabase(),prefix.bytes.arrayBuffer()]);
    if (!db || bytes.byteLength !== prefix.bytes.size || previous() !== row ||
        clipKey(row) !== key || port.prefixMisses?.get(row) !== miss) return;
    port.prefixMisses.delete(row);
    // An original committed by a different tab always wins. Only an old
    // prefix with the identical version and range may be extended in place.
    const store = db.transaction('clips','readwrite').objectStore('clips');
    const stored = {...prefix,bytes,type:prefix.bytes.type};
    const entry = {key,until:[Date.now(),bytes.byteLength],prefix:stored};
    if (miss.extend) {
      const get = store.get(key);
      get.onsuccess = () => {
        const old = get.result?.prefix;
        if (old && old.end === miss.extend.end && old.etag === stored.etag && old.total === stored.total &&
            old.type === stored.type && old.end <= stored.end && stored.seconds === 5) store.put(entry);
      };
      return;
    }
    const add = store.add(entry);
    add.onerror = event => event.preventDefault();
    add.onsuccess = () => rememberHome(store,key);
    return;
  }
  if ('prefix' in data || 'blob' in data || 'miss' in data) return;
  const reads = port.neighborReads ??= new Map();
  const pending = reads.get(key);
  if (pending ? !safariWindow : reads.size >= (safariWindow ? 3 : 2)) return;
  const lookup = pending || lookupClip(key,allowPrefix);
  reads.set(key,lookup);
  const blob = await lookup.result;
  if (reads.get(key) === lookup) reads.delete(key);
  if (previous() !== row || lookup.key !== clipKey(row)) return;
  if (!blob) {
    if (allowPrefix && (!lookup.prefix || (safariWindow && !lookup.prefix.seconds))) {
      // Only confirmed neighbors of this selection can complete a prefix.
      port.prefixMisses ??= new WeakMap();
      port.prefixMisses.set(row,{key,selected,request:data.request,
        extend:lookup.prefix && {end:lookup.prefix.end}});
    }
    port.postMessage({...data,miss:true,...(lookup.prefix && {prefix:lookup.prefix})});
    return;
  }
  if (blob.size > 0 && blob.type.startsWith('video/') && lookup.until > Date.now() &&
      // Home retains at most three adjacent Blob handles. The per-file limit
      // was already checked by readMediaBlob; the playing file is separate.
      (memberHome || blob.size + (hotClip?.blob.size ?? 0) <= 50 * 1024 * 1024)) {
    port.postMessage({...data,blob,until:lookup.until});
  }
}
function sendMedia(port, message) {
  try { port.postMessage(message); }
  catch (error) {
    if (error.name !== 'DataCloneError' || !(message.clipBytes || message.blob || message.clipPrefix)) throw error;
    // The verified row is independent of the optional local binary copies.
    port.postMessage({...message,clipBytes:null,blob:null,clipPrefix:null});
  }
}
// A public checkpoint can confirm the selected card before the new page
// order or the local MP4 is available. Never publish a playback hint here.
function announcePoster(port,row,active) {
  if (!port.homePoster || port.sentFrame || !canAnnounce(port) || !revision ||
      row?.isPublic !== true || !row.hasFeedVideo || !row.feedVideoUrl ||
      row.feedVideoPoster?.source !== row.feedVideoUrl || !/^https?:\/\//.test(row.feedVideoPoster.url) ||
      port.photoAvatar === row.id || (port.reloadClip && port.reloadClip.id !== row.id)) return;
  port.sentFrame = true;
  port.postMessage({type:'state',version,revision,pivot,selected:row.id,localCounts,
    active:active || {cursor:'',page:{items:[row]}},pendingVideoClip:true});
  return true;
}
async function announce(port, selectedPortrait) {
  if (!canAnnounce(port)) return;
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
  // Older directory responses can omit the selected public source.
  if (memberHome && row?.isPublic === true && row.hasFeedVideo && !('feedVideoUrl' in row)) {
    let request = homeClips.get(row);
    if (!request) {
      const requestedAt = Date.now();
      request = publicPage({id:row.id, checkpointVersion:1}).then(result => {
        const fresh = result.items.find(item => item.id === row.id && item.isPublic === true);
        if (!fresh || (fresh.hasFeedVideo && !fresh.feedVideoUrl)) throw Error('Unconfirmed Home media');
        if (fresh.privateChatForMs > 0) fresh.privateChatUntilMs = requestedAt + fresh.privateChatForMs;
        delete fresh.privateChatForMs;
        return fresh;
      });
      homeClips.set(row, request);
    }
    try {
      const fresh = await request;
      if (generation !== version || selected !== id || !canAnnounce(port)) return;
      // Replace the entire projection so an older name/photo cannot inherit a newer video.
      for (const field of Object.keys(row)) delete row[field];
      Object.assign(row, fresh);
    } catch (_) {
      if (homeClips.get(row) === request) homeClips.delete(row);
      if (generation !== version || selected !== id || !canAnnounce(port)) return;
      // No source-only fallback after a failed authorization.
      endWatch('fallback');
      return;
    }
  }
  // The login form can prepare the ordered public directory. No viewer,
  // playback position or account-scoped media belongs to it yet.
  if (port.preparingLogin) {
    port.postMessage({type:'state', preparingLogin:true, version, revision, pivot, selected, active, localCounts});
    if (row) posterFor(row);
    return;
  }
  const guestPhoto = !target && !memberHome && !account && row &&
    (port.photoAvatar === row.id || !row.feedVideoUrl);
  // Start the first photo in parallel with the local video lookup on guest entry.
  if (!target && !memberHome && !account && row && !port.reloadClip) posterFor(row);
  let pendingPhotoClip = false;
  // Home can have a durable original even without a playback checkpoint.
  // An early row alone would start an HTTPS player before that read finishes.
  const homeVideo = memberHome && revision &&
    row?.isPublic === true && row.feedVideoUrl && port.photoAvatar !== row.id;
  if (((memberHome && !homeVideo) || guestPhoto || (target && port.photoAvatar === row?.id)) && active && !port.reloadClip &&
      (port.earlyId !== id || port.earlyVersion !== version)) {
    port.earlyId = id;
    port.earlyVersion = version;
    // The photo is already authorized. Its hidden decoder still needs the
    // result of the same local lookup used on a video reload.
    pendingPhotoClip = !!row?.feedVideoUrl && port.photoAvatar === row.id;
    port.postMessage({type:'state', version, revision, pivot, selected, active, localCounts, pendingPhotoClip});
  }
  // Confirm the tab's own frame before transferring even a resident clip.
  // This port only needs the public row to draw while its player reconnects.
  const reload = port.reloadClip;
  if (homeVideo && row.id === id && port.homePoster) announcePoster(port,row,active);
  if (active) port.homePoster = false;
  if (!target && revision && row?.isPublic === true && row.feedVideoUrl &&
      reload?.frameRevision === revision && reload.id === row.id &&
      reload.url === row.feedVideoUrl && !port.sentFrame) {
    port.sentFrame = true;
    port.postMessage({type:'state',version,revision,pivot,selected,active,localCounts,pendingVideoClip:true});
  }
  if (!hotClip && revision && row?.isPublic === true && row.feedVideoUrl) {
    const key = clipKey(row);
    if (durableRead?.key !== key) durableRead = lookupClip(key,restorePrefix(row));
    const lookup = durableRead;
    const blob = await lookup.result;
    if (lookup.unavailable && durableRead === lookup) durableRead = null;
    if (generation !== version || selected !== id || !canAnnounce(port)) return;
    if (blob && lookup.until > Date.now() && !hotClip && key === clipKey(row)) keepClip(row,blob);
  }
  const clipBytes = hotClip && hotClip.id === row?.id && hotClip.url === row.feedVideoUrl ? hotClip.blob : null;
  const clipObjectUrl = clipBytes && hotClip.objectUrl;
  // Neighbours may only have their opening range on disk. A new tab can
  // reuse it for the first selected clip after verifying the same edition.
  const clipPrefix = !clipBytes && restorePrefix(row) && durableRead?.key === clipKey(row)
    ? durableRead.prefix : undefined;
  // Start the decoder immediately. A guest without the matching thumbnail
  // also needs the portrait from this worker in the same visit.
  const url = row?.avatarImageUrl || row?.imageUrls?.find(Boolean);
  const cachedPortrait = port.portraitCached;
  // The Home rail already has this small portrait. Do not fetch the original
  // again on a video swipe. This hint applies only to this selection.
  const prepared = hint => memberHome && account && revision && url && row?.isPublic === true &&
    hint?.url === url && hint.revision === revision && hint.epoch === (row.publicationEpoch ?? 0);
  const restored = row && port.reloadClip?.id === row.id &&
    port.reloadClip.url === row.feedVideoUrl &&
    (target || (cachedPortrait?.epoch !== undefined ? prepared(cachedPortrait) :
      cachedPortrait?.url === url && cachedPortrait?.revision === revision));
  if (row?.feedVideoUrl && (prepared(selectedPortrait) || restored)) {
    sendMedia(port,{type:'state', version, revision, pivot, selected, active, localCounts,
      clipBytes, clipObjectUrl, clipPrefix});
    return;
  }
  if (pendingPhotoClip || ((homeVideo || port.explore || discovery) && row?.feedVideoUrl &&
      (port.earlyId !== row.id || port.earlyVersion !== version))) {
    port.earlyId = row.id;
    port.earlyVersion = version;
    sendMedia(port,{type:'state', version, revision, pivot, selected, active, localCounts, clipBytes, clipObjectUrl, clipPrefix});
  }
  const photo = posterFor(row);
  const bytes = photo && await photo.bytes;
  if (generation !== version || selected !== id || !canAnnounce(port)) return;
  const include = photo && (port.lastPhoto !== photo.url || port.photoVersion !== version);
  sendMedia(port,{type:'state', version, revision, pivot, selected, active, localCounts, clipBytes, clipObjectUrl,
    ...(include && {photo:photo.url, blob:bytes})});
  port.lastPhoto = photo?.url;
  port.photoVersion = version;
}

async function publicPage(data, projectId=project, signal) {
  const controller = signal ? null : new AbortController();
  const deadline = controller && setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch('https://us-central1-' + projectId + '.cloudfunctions.net/getPublicAvatars', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({data}),
      signal: signal || controller.signal
    });
    if (!response.ok) throw Object.assign(Error('Public feed ' + response.status),{status:response.status});
    return (await response.json()).result;
  } finally { if (deadline) clearTimeout(deadline); }
}

async function read(cursor) {
  if (pages.has(cursor)) return pages.get(cursor);
  if (pending.has(cursor)) return pending.get(cursor);
  const generation = version;
  const request = (async () => {
    if (localCounts) localCounts.pages++;
    const requestedAt = Date.now();
    // The card and its playable URL must come from the same authorized snapshot.
    const result = await publicPage({checkpointVersion:1,...(target ? {id:target} :
      {...(memberHome ? {memberHome:true} : {discoverFrom:pivot}), ...(cursor && {after:cursor})})});
    if (generation !== version) throw Error('Directory changed');
    const page = {items:result.items.filter(row => row.isPublic === true ||
      (!discovery && row.isPublic === false && row.guestVisible === true && (!target || row.id === target))), next:result.next || null};
    if (result.checkpointVersion===1) page.checkpointVersion=1;
    for (const row of page.items) {
      if ((target !== null || memberHome) && row.privateChatForMs > 0) row.privateChatUntilMs = requestedAt + row.privateChatForMs;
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

async function prepare(preferred, previous, cursor) {
  const generation = version;
  try {
    const visited = new Set();
    while (true) {
      if (visited.has(cursor)) throw Error('Repeated directory cursor');
      visited.add(cursor);
      const page = await read(cursor);
      if (generation !== version) return;
      // The old last page can disappear. Restart once instead of walking
      // the directory looking for a removed or no longer visible card.
      if (!page.items.length && !visited.has('')) {
        cursor = '';
        continue;
      }
      if (page.items.length || !page.next) {
        if (!selected) selected = page.items.find(row => row.id === preferred)?.id ?? page.items[0]?.id;
        const fresh = page.items.find(row => row.id === selected);
        if (previous?.key && fresh?.isPublic === true && fresh.mediaVersion &&
            previous.key === clipKey(fresh) && !hotClip) keepClip(fresh,previous.blob);
        break;
      }
      cursor = page.next;
    }
    for (const port of ports) announce(port);
  } catch (_) {
    if (version === generation) endWatch('fallback');
  }
}

function lookupClip(key,allowPrefix = false) {
  // A fast reversal can arrive before IndexedDB has committed this exact file.
  // Both callers still check publication, the viewer and the active selection.
  const entry = queuedMedia.get(key) || (writingEntry?.key === key && writingEntry);
  if (entry && entry.generation === version) {
    return {key,until:Number.MAX_SAFE_INTEGER,result:Promise.resolve(entry.blob)};
  }
  const lookup = {key,allowPrefix};
  lookup.result = readMediaBlob(key,lookup).catch(() => null);
  return lookup;
}

function loadFeedModules(base) {
  return Promise.all([import(base + 'app.js'),import(base + 'firestore.js')]);
}

function start(binding, saved, coldHome = false, coldExplore = false) {
  // Match publicAvatarDirectory.profileGroup and Dart's UTF-16 hash. Only
  // a direct visit has a closed set of rows. Feeds can change their order.
  let directGroup = null, directSeen;
  if (target && !memberHome) {
    directGroup = 0;
    for (let i=0; i<target.length; i++) directGroup = (31*directGroup + target.charCodeAt(i)) & 255;
  }
  // Only servers advertising this check support atomic public row + revision reads.
  // The check replaces the REST probe and covers legacy direct owner updates.
  function checkpointPage() {
    const page = version ? activePage()?.page : saved?.active?.page;
    if ((verifyRows || page?.checkpointVersion===1) && page?.items?.some(row=>row.isPublic===true)) return page;
  }
  if (!/^\d+\.\d+\.\d+$/.test(sdk)) throw Error('SDK');
  // A new worker cannot depend on the previous worker's blob URL. Race the
  // local read with publication, but never announce from the checkpoint alone.
  const candidate = saved?.active?.page?.items?.find(row => row.id === saved.selected);
  let earlyKey, earlyClip, probe, timer, retryDelay = 300;
  if (candidate?.isPublic === true && candidate.feedVideoUrl && saved.revision &&
      saved.until > Date.now() && (saved.account ?? null) === account && (!target || target === candidate.id)) {
    earlyKey = clipKey(candidate,saved.revision,binding.options.projectId);
    mediaDatabase();
    // A restarted worker has no live subscription. Check only the public
    // revision in parallel with SDK loading and the local media read.
    scheduleCheck(0);
  }
  const started = Date.now();
  const base = 'https://www.gstatic.com/firebasejs/' + sdk + '/firebase-';
  // Home has a fixed order, so its first page never needs an SDK-generated
  // discovery pivot. Start the server check while the modules are in flight.
  const firstHome = coldHome && memberHome && !target && account && !saved?.active;
  const firstGuest = coldExplore && discovery && !account && !saved?.active;
  // A private neighbour must not block a public Home checkpoint on synchronous
  // SDK imports. Only the server-confirmed public projection can start playback.
  const macHome = safariWindow || homeProtocol === 'home-safari-v12' || homeReloadCheck;
  let firstPage;
  const safariHomeCheck = macHome && !target && account && saved?.account === account &&
    saved.pivot && candidate?.isPublic === true && checkpointPage();
  const parallel = firstGuest || firstHome || safariHomeCheck || earlyKey && !target && saved.pivot &&
    saved.active.page.items.every(row => row.isPublic === true);
  if (firstHome || firstGuest || safariHomeCheck) scheduleCheck(0);
  function classicDatabase() {
    importScripts(base + 'app-compat.js', base + 'firestore-compat.js');
    return firebase.initializeApp(binding.options).firestore();
  }
  let db;
  try {
    // For a complete feed checkpoint the pivot is already known. Keep this
    // worker free for the revision and IndexedDB callbacks during SDK startup.
    if (!parallel) db = classicDatabase();
    if (firstGuest) {
      // Use the same alphabet and length as an automatic Firestore document
      // ID. A UUID's hex prefix would bias the random discovery cursor.
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
      pivot = '';
      while (pivot.length < 20) {
        for (const byte of self.crypto.getRandomValues(new Uint8Array(24))) {
          if (byte < 248) pivot += alphabet[byte % 62];
          if (pivot.length === 20) break;
        }
      }
    } else pivot = saved?.pivot || (firstHome ? self.crypto?.randomUUID() : db.collection('avatars').doc().id);
    project = binding.options.projectId;
  } catch (error) {
    cancelProbe();
    finishRevisionCheck(false);
    throw error;
  }
  // Open IndexedDB in parallel, but start its read deadline only once this
  // worker can process the open/get callbacks again after importScripts.
  if (earlyKey) earlyClip = lookupClip(earlyKey,restorePrefix(candidate));
  restore = saved;
  function confirmed(next, changedRows, verifiedRows) {
    directSeen = next;
    retryDelay = 300;
    finishRevisionCheck(true);
    if (!changedRows && version && next === revision) {
      for (const port of ports) {
        if (port.awaitingRevision) { port.awaitingRevision = false; announce(port); }
      }
      return;
    }
    const saved = restore && (restore.until === undefined || restore.until > Date.now()) &&
      (restore.account === undefined || restore.account === account) ? restore : null;
    restore = null;
    const candidateId = selected ?? saved?.selected;
    const preferred = !changedRows || changedRows.some(row => row.id === candidateId && row.isPublic === true)
      ? candidateId : undefined;
    // A changed directory invalidates the rows, not their pagination hint.
    // Re-read that page from the server before selecting or reusing bytes.
    const active = selected ? activePage() : saved?.active;
    const cursor = !target && typeof active?.cursor === 'string' &&
      active.page?.items.some(row => row.id === preferred && row.isPublic === true) ? active.cursor : '';
    const previous = preferred && hotClip?.key ? {key:hotClip.key,blob:hotClip.blob} : null;
    revision = next;
    version++;
    posterUrl = poster = null;
    queuedMedia.clear();
    clearHotClip();
    pages.clear();
    pending.clear();
    if (!changedRows && saved && revision && saved.revision === revision && saved.active?.page &&
        (!discovery || saved.active.page.items.every(row => row.isPublic === true)) &&
        (!target || saved.active.page.items.every(row => row.isPublic === true && row.id === target))) {
      pages.set(saved.active.cursor, saved.active.page);
      selected = saved.selected;
      durableRead = earlyClip;
    } else {
      selected = undefined;
    }
    earlyClip = null;
    for (const port of ports) {
      port.awaitingRevision = false;
      if (port.homePoster && preferred && !activePage() && port.homeReload?.id === preferred &&
          announcePoster(port,verifiedRows?.find(row => row.id === preferred && row.isPublic === true))) continue;
      announce(port);
    }
    if (!activePage()) {
      const preparing = prepare(preferred, previous, cursor);
      if (macHome && version === 1) firstPage = preparing;
    }
  }
  // A reconnecting listener can report its cache before the server replies.
  // Check the same public revision independently; never authorize a new page
  // from that cache or discard the live player for a metadata-only event.
  function unavailable() {
    earlyClip = null;
    version++;
    revision = undefined;
    restore = selected = poster = posterUrl = null;
    queuedMedia.clear();
    pages.clear();
    pending.clear();
    clearHotClip();
    endWatch('unavailable');
  }
  function cancelProbe() {
    clearTimeout(timer);
    probe?.abort();
    probe = null;
  }
  async function checkRevision() {
    if (probe || !revisionCheck) return;
    revisionCheck.resume = null;
    revisionCheck.started = Date.now();
    const request = probe = new AbortController();
    const timeout = setTimeout(() => request.abort(), 4000);
    const emulator = self.__FIREBASE_DEFAULTS__?.emulatorHosts?.firestore;
    const base = emulator ? 'http://' + emulator : 'https://firestore.googleapis.com';
    const path = '/v1/projects/' + encodeURIComponent(binding.options.projectId) +
      '/databases/(default)/documents/publicAvatarDirectory/changes';
    try {
      const page = checkpointPage();
      if (page) {
        const rows=page.items.filter(row=>row.isPublic===true);
        const result = await publicPage({checkpointIds:rows.map(row=>row.id)},binding.options.projectId,request.signal);
        if (probe!==request) return;
        if (!Array.isArray(result?.items) || !(typeof result.revision==='string' || result.revision===null)) {
          unavailable();
          return;
        }
        const valid = page===checkpointPage() && rows.length===result.items.length &&
          rows.every(row=>{
            const current=result.items.find(item=>item.id===row.id && item.isPublic===true);
            return current && Object.keys({...current,...row}).every(key=>
              key==='privateChatUntilMs' || (key==='feedVideoUrl' && !('feedVideoUrl' in row)) ||
              JSON.stringify(current[key])===JSON.stringify(row[key]));
          });
        // A renamed card does not need another discovery request. Only
        // restore the ordering when every public row and its media edition
        // still match. Use the server projection, never the saved captions.
        if (!valid && discovery && !version && restore?.active?.page === page &&
            restore.revision === result.revision && rows.length === page.items.length &&
            rows.length === result.items.length && new Set(rows.map(row=>row.id)).size === rows.length) {
          const fresh = rows.map(row=>result.items.find(item=>item.id===row.id && item.isPublic===true &&
            (item.publicationEpoch ?? 0)===(row.publicationEpoch ?? 0) &&
            item.hasFeedVideo===row.hasFeedVideo && item.feedVideoUrl===row.feedVideoUrl &&
            item.avatarImageUrl===row.avatarImageUrl &&
            JSON.stringify(item.imageUrls)===JSON.stringify(row.imageUrls)));
          if (fresh.every(Boolean)) {
            restore.active.page = {items:fresh,next:page.next,checkpointVersion:1};
            confirmed(result.revision);
            return;
          }
        }
        confirmed(result.revision,valid ? undefined : result.items,result.items);
        return;
      }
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
    } catch (error) {
      if (probe !== request || !revisionCheck) return;
      if (error?.status === 401 || error?.status === 403) return unavailable();
      if (!ports.size) {
        // A reload can close the last port while this request is in flight.
        // Leave the gate closed and resume one check when a reader returns.
        revisionCheck.resume = checkRevision;
      } else {
        retryDelay = Math.min(retryDelay * 2, 4000);
        timer = setTimeout(checkRevision, retryDelay);
      }
    } finally {
      clearTimeout(timeout);
      if (probe === request) probe = null;
    }
  }
  function scheduleCheck(delay = 300) {
    // Cache metadata must not restart the deadline or replace an in-flight retry.
    if (revisionCheck) return;
    // A REST answer only authorizes the current request. Recheck a later
    // reader until the live subscription has seen a fresh server event.
    checkUntilLive = () => scheduleCheck(0);
    let finish;
    const ready = new Promise(resolve => { finish = resolve; });
    revisionCheck = {ready, finish, restart() {
      // Keep readers behind the same gate if a newer reload overtakes it.
      cancelProbe();
      this.attempt = checkRevision();
    }};
    if (delay === 0) revisionCheck.attempt = checkRevision();
    else timer = setTimeout(checkRevision, delay);
  }
  if (saved?.active) scheduleCheck(checkpointPage() ? 0 : Math.max(0,300-(Date.now()-started)));
  function onRevision(snapshot) {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
      scheduleCheck();
      return;
    }
    const data = snapshot.data();
    const stamp = data?.revision;
    const next = stamp ? stamp.seconds + ':' + stamp.nanoseconds : null;
    // Keep the authorized media edition stable and advance only the live
    // cursor. Never bypass a pending checkpoint or a reconnect check.
    if (directGroup !== null && !revisionCheck && version && revision && directSeen && next) {
      const {previousRevision:before,profileRevision:scope,profileGroup:group} = data;
      if (next === directSeen ||
          Number.isInteger(group) && group >= 0 && group <= 255 && group !== directGroup &&
          Number.isInteger(stamp.seconds) && Number.isInteger(stamp.nanoseconds) &&
          scope?.seconds === stamp.seconds && scope?.nanoseconds === stamp.nanoseconds &&
          before && before.seconds + ':' + before.nanoseconds === directSeen &&
          (before.seconds < stamp.seconds || before.seconds === stamp.seconds && before.nanoseconds < stamp.nanoseconds)) {
        directSeen = next;
        return;
      }
    }
    if (revisionCheck && checkpointPage()) {
      if (next === (version ? revision : saved?.revision)) return;
    }
    checkUntilLive = () => { if (checkpointPage()) scheduleCheck(0); };
    cancelProbe();
    confirmed(next);
  }
  let stopped = false, unsubscribe, moduleTimer;
  stopWatch = () => {
    stopped = true;
    checkUntilLive = null;
    clearTimeout(moduleTimer);
    cancelProbe();
    unsubscribe?.();
  };
  function listen(modules) {
    if (stopped) return;
    clearTimeout(moduleTimer);
    const path = 'publicAvatarDirectory/changes';
    const options = {includeMetadataChanges:true};
    try {
      if (modules) {
        const [app,store] = modules;
        const live = store.getFirestore(app.initializeApp(binding.options));
        unsubscribe = store.onSnapshot(store.doc(live,path),options,onRevision,unavailable);
      } else {
        unsubscribe = (db || classicDatabase()).doc(path).onSnapshot(options,onRevision,unavailable);
      }
      if (stopped) unsubscribe();
    } catch (_) {
      if (!stopped) endWatch('fallback');
    }
  }
  if (parallel) {
    moduleTimer = setTimeout(() => endWatch('fallback'),4000);
    const firstCheck = revisionCheck?.attempt;
    loadFeedModules(base).then(listen,async () => {
      // Some workers reject dynamic import immediately. Synchronous importScripts
      // would also block delivery of the in-flight public revision and frame.
      // Wait for this attempt only, including a failed response, never a retry.
      clearTimeout(moduleTimer);
      await firstCheck;
      // A cold or invalidated Home still needs the server page after the
      // revision. Synchronous imports block delivery of that fetch in WebKit.
      if (firstPage && !stopped && !terminal) {
        let deadline;
        await Promise.race([firstPage,new Promise(resolve => {
          deadline = setTimeout(resolve,Math.max(0,2500-(Date.now()-started)));
        })]);
        clearTimeout(deadline);
      }
      if (!stopped && !terminal) listen();
    });
  }
  else listen();
}

function closePort(port, data) {
  ports.delete(port);
  port.close();
  if (ports.size) return;
  function finish() {
    stopWatch?.();
    queuedMedia.clear();
    clearHotClip();
    self.close();
  }
  // Retain a reusable visit for a reload or a longer external share.
  if (terminal || data.abandon) finish();
  else closeTimer = setTimeout(finish, data.returningFromShare ? 60000 : 12000);
}

function connect(port) {
  clearTimeout(closeTimer);
  ports.add(port);
  port.onmessage = async ({data}) => {
    if (data.type === 'ping') {
      const live = data.decoderUrl && hotClip?.objectUrl === data.decoderUrl &&
        project === data.project && account === data.account && revision === data.revision &&
        selected === data.id && hotClip.id === data.id && hotClip.url === data.url;
      const open = data.opening;
      // A stalled SharedWorker can receive a ping after its replacement is
      // already live. An expired handshake must wait for an explicit open.
      const startNow = !port.opened && (data.openBefore === undefined || Date.now() < data.openBefore) &&
        open?.type==='open' && open.binding?.options?.projectId===data.project &&
        open.account===data.account && open.saved?.revision===data.revision &&
        open.reloadClip?.id===data.id && open.reloadClip?.url===data.url;
      port.postMessage({type:'pong',...(live && {decoderUrl:data.decoderUrl}),...(startNow && {opened:true})});
      if (!startNow) return;
      data = open;
    }
    if (data.type === 'close') return closePort(port,data);
    // A missing local copy or a failed Blob transfer must not restart the feed.
    if (data.type === 'guestReturnClip' || data.type === 'guestReturnPrefix') return guestReturnClip(port,data).catch(() => {});
    // A tab can reconnect before the failed visit's final close arrives.
    if (terminal) return port.postMessage(terminal);
    try {
      if (data.type === 'guestReload') {
        const {ticket,id,reply} = data;
        try {
          const photoOnly = homePhotoCheck && data.photoOnly === true;
          const eligible = discovery && account === null ||
            (homeReloadCheck && !target && account && account === data.account);
          if (!eligible || !port.opened || !verifyRows || !ticket ||
              !revision || version !== data.version || selected !== id ||
              !activePage()?.page.items.some(row=>row.id === id && row.isPublic === true &&
                (photoOnly ? !row.hasFeedVideo && !row.feedVideoUrl && (row.avatarImageUrl || row.imageUrls?.[0]) : row.feedVideoUrl))) return;
          const started = Date.now();
          if (revisionCheck) revisionCheck.restart();
          else checkUntilLive?.();
          if (!revisionCheck?.attempt) return;
          const check = reloadCheck = {ticket,id,version,started,photoOnly};
          // Acknowledge only a live attempt. This does not confirm the ticket.
          if (homeProtocol === 'home-reload-v13') reply.postMessage({type:'home-check',started});
          // A failed attempt can wait for a later retry. Do not retain the
          // navigation port across retries or authorize from a failed read.
          await revisionCheck.attempt;
          if (reloadCheck === check && !revisionCheck && !terminal && version === check.version && selected === id) {
            check.confirmed = Date.now();
          }
        } finally {
          reply.postMessage(null);
          reply.close();
        }
        return;
      }
      if (data.type === 'prepareLogin' && memberHome && !project) {
        port.preparingLogin = true;
        start(data.binding);
      } else if (data.type === 'open') {
        if (memberHome && data.coldHome && !data.saved?.active) port.postMessage({type:'opening'});
        if (port.preparingLogin && project === data.binding.options.projectId) {
          port.preparingLogin = false;
          account = data.account ?? null;
        }
        port.reloadClip = data.reloadClip;
        port.photoAvatar = data.photoAvatar;
        port.portraitCached = data.portraitCached;
        port.explore = data.explore;
        if (!project) { account = data.account ?? null; start(data.binding, data.saved, data.coldHome, data.coldExplore); }
        if (project !== data.binding.options.projectId || account !== (data.account ?? null)) {
          port.postMessage({type:'fallback'});
          return closePort(port,{abandon:true});
        }
        port.opened = true;
        port.homePoster = (homeReloadCheck || ['home-safari-v14','home-safari-v15'].includes(homeProtocol)) &&
          data.homeReload && !!account && !data.photoAvatar;
        if (memberHome && data.homeReload && account && data.saved?.account === account &&
            data.saved.revision && data.saved.selected) {
          port.homeReload = {revision:data.saved.revision,id:data.saved.selected};
        }
        // Consume once, on this exact navigation. Never turn a recent
        // confirmation into a time-based permission for a later reader.
        const check = reloadCheck;
        reloadCheck = null;
        const verified = check?.confirmed && data.ticket === check.ticket &&
          data.navigationStart <= check.started && check.started - data.navigationStart < 500 &&
          Date.now() - check.confirmed < 500 &&
          version === check.version && selected === check.id &&
          data.saved?.revision === revision && data.saved.selected === selected &&
          data.saved.until > Date.now() && activePage()?.page.items.some(row =>
            row.id === selected && row.isPublic === true && (check.photoOnly ?
              data.photoAvatar === selected && !data.reloadClip && !row.hasFeedVideo && !row.feedVideoUrl &&
              data.saved.account === account && data.saved.media?.account === account &&
              data.saved.media.id === selected && data.saved.media.revision === revision &&
              data.saved.media.photos === true && !!data.saved.media.photo &&
              (row.avatarImageUrl === data.saved.media.photo || row.imageUrls?.includes(data.saved.media.photo)) :
              data.reloadClip?.id === selected && row.feedVideoUrl === data.reloadClip.url));
        if (version && !verified) {
          // A swipe may cross the centre before Select. Resolve its identity
          // against this worker's rows, then verify the destination page
          // (which may be the next page) before announcing anything.
          const media = data.saved?.media;
          if ((firefoxGuest || safariVisibleGuest) && verifyRows && checkUntilLive && account === null && data.explore &&
              data.saved?.account === null && data.saved.until > Date.now() && data.saved.revision === revision &&
              media?.visibleEpoch != null && media.account === null && media.photos === false &&
              revision && media.revision === revision && media.id === data.saved.selected && media.id !== selected &&
              media.id === data.reloadClip?.id && media.video && media.video === data.reloadClip.url &&
              [...pages.values()].some(page=>page.items.some(row=>row.id === media.id && row.isPublic === true &&
                row.hasFeedVideo && row.feedVideoUrl === media.video && (row.publicationEpoch ?? 0) === media.visibleEpoch))) {
            selected = media.id;
            clearHotClip();
            if (revisionCheck) revisionCheck.restart();
            else checkUntilLive();
          } else if (discovery && account === null && revisionCheck && data.navigationStart &&
              (data.navigationStart > revisionCheck.started || (check && data.ticket !== check.ticket))) {
            revisionCheck.restart();
          } else checkUntilLive?.();
        }
        if (revisionCheck) {
          port.awaitingRevision = true;
          revisionCheck.resume?.();
        } else if (version && revision !== undefined) announce(port);
      } else if (data.type === 'read') {
        if (revisionCheck && !(await revisionCheck.ready)) throw Error('Directory unavailable');
        if (!ports.has(port)) return;
        const generation = version;
        const page = await read(data.cursor);
        if (generation !== version) throw Error('Directory changed');
        port.postMessage({type:'page', request:data.request, page});
      } else if (data.type === 'clipBytes') {
        const row = activePage()?.page.items.find(row => row.id === selected);
        if (row?.isPublic === true && version === data.version && row.id === data.id && row.feedVideoUrl === data.url &&
            data.blob instanceof Blob && data.blob.size > 0 && data.blob.size <= 50 * 1024 * 1024) {
          if (hotClip?.id !== row.id || hotClip.url !== data.url) {
            keepClip(row,data.blob);
            if (revision) cacheMedia('video',clipKey(row),data.blob);
          }
          if (hotClip.objectUrl) port.postMessage({type:'warmClip', id:row.id, version, url:data.url, objectUrl:hotClip.objectUrl});
        }
      } else if (data.type === 'select' || data.type === 'clip' || data.type === 'prepareClip') {
        if (revisionCheck && !(await revisionCheck.ready)) return;
        if (!ports.has(port)) return;
        const row = [...pages.values()].flatMap(page => page.items).find(row => row.id === data.id);
        if (!row) return;
        if (memberHome && data.type !== 'select') return;
        if (data.type === 'prepareClip') return;
        if (data.type === 'clip') {
          if (data.version !== version || row.isPublic !== true || !row.hasFeedVideo ||
              row.feedVideoUrl || typeof data.url !== 'string' || !/^https?:\/\//i.test(data.url)) return;
          row.feedVideoUrl = data.url;
          if (selected !== row.id) return;
        } else {
          if (selected !== row.id) port.prefixMisses = null;
          selected = row.id;
        }
        if (hotClip && (hotClip.id !== selected || hotClip.url !== row.feedVideoUrl)) clearHotClip();
        announce(port,data.type === 'select' ? data.portraitCached : null);
      }
    } catch (_) {
      if (data.type === 'read') port.postMessage({type:'page', request:data.request, error:true});
      else port.postMessage({type:'fallback',startup:data.type === 'open' && !project});
    }
  };
  port.start();
}
if ('onconnect' in self) self.onconnect = event => connect(event.ports[0]);
else self.onmessage = event => connect(event.ports[0]);
