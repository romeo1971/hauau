// Observe the normal streaming request for the active hero. Keep no media in
// persistent storage here. The public feed owns its durable, revision-scoped copies.
// Each watched client owns its one current stream. A second tab must not
// evict the first tab's confirmed bytes and turn its next seek into a GET.
const watched = new Map();
const restoring = new Set();
// Full media admitted by Hauau Storage fits in this per-visible-hero budget.
const maxBytes = 50 * 1024 * 1024;
if (typeof importScripts === 'function' && desktopSafari(self.navigator?.userAgent)) {
  try { importScripts('home-video.js?v=1'); } catch (_) { /* Keep basic range delivery available. */ }
}
const prefixSize = 1024 * 1024;
// Copy only the interval and validators, never a previous worker's state.
function homePrefix(part,clip) {
  if (!part) return null;
  const {bytes,offset,end,total,etag} = part;
  if (!(bytes instanceof Blob) || !bytes.size || (bytes.size > prefixSize && part.seconds !== 5) ||
      !/^video\/[a-z0-9.+-]+(?:;|$)/i.test(bytes.type) || offset !== 0 || end !== bytes.size-1 ||
      !Number.isSafeInteger(total) || total <= end || total > maxBytes ||
      (etag !== null && typeof etag !== 'string') ||
      (clip?.active && !sameEdition(part,clip.active)) ||
      (clip?.probe && (!sameEdition(part,clip.probe) || clip.probe.bytes.type !== bytes.type))) return null;
  return {bytes,offset,end,total,etag,...(part.seconds === 5 && {seconds:5})};
}

function previewWindow(data, previous, active, edition) {
  const clips = new Map();
  if (edition && Array.isArray(data.neighbors)) {
    const root = 'https://firebasestorage.googleapis.com/v0/b/' + data.bucket + '/o/';
    for (const source of data.neighbors.slice(0,4)) {
      if (typeof source !== 'string' || !source.startsWith(root)) continue;
      let url;
      try { url = new URL(source); } catch (_) { continue; }
      url.hash = '';
      if (!url.href.startsWith(root) || url.href === active) continue;
      clips.set(url.href, previous?.edition === edition && previous.previews.get(url.href) || {});
    }
  }
  const promoted = edition && previous?.edition === edition && previous.previews.get(active);
  if (promoted && !data.cached) clips.set(active,promoted);
  if (!previous && edition && data.localRanges === true && active && !data.cached &&
      data.owner.startsWith('guest//home/')) {
    const restored = homePrefix(data.prefix);
    if (restored) clips.set(active,restored);
  }
  for (const [url,clip] of previous?.previews || []) {
    if (clips.get(url) !== clip) {
      clip.controller?.abort();
      clip.delivery?.abort();
    }
  }
  // The decoder already owns the response. A swipe can retire the cache
  // reader without tearing down the stream of a still-authorized neighbor.
  const parked = previous?.edition === edition && edition && previous.url !== active && clips.get(previous.url);
  // During a reversal Safari can seek the outgoing decoder after the
  // next card owns the stream. Retain one complete, still listed neighbor.
  if (parked && previous.bytes && previous.localRanges && data.localRanges === true &&
      /^guest\/\/\d+\//.test(data.owner) && desktopSafari(self.navigator?.userAgent)) {
    for (const clip of clips.values()) if (clip !== promoted) delete clip.original;
    if (previous.bytes.size + (data.cached?.size || promoted?.original?.size || 0) <= maxBytes) {
      parked.original = previous.bytes;
      delete parked.validUntil;
    }
  }
  if (parked && previous.download && previous.delivering === previous.download) {
    parked.delivery?.abort();
    parked.delivery = previous.download;
    previous.download = null;
  }
  return clips;
}
function forget(id) {
  const hero = watched.get(id);
  if (!hero) return;
  watched.delete(id);
  for (const clip of hero.previews.values()) {
    clip.controller?.abort();
    clip.delivery?.abort();
  }
  for (const part of hero.parts) part.reader?.controller.abort();
  hero.download?.abort();
}
const pendingPaint = new Map(), earlyPaint = new Set();
const scriptScope = new URL(self.registration.scope);
const paintPath = new URL('hero-first-paint.js', scriptScope).pathname;
const homeClipPath = new URL('home-local-video/', scriptScope).pathname;

function desktopSafari(userAgent) {
  return /Macintosh/.test(userAgent) && /AppleWebKit/.test(userAgent) &&
    /Safari\//.test(userAgent) && !/Mobile|Chrome\//.test(userAgent);
}

// The active private original and bounded video neighbor window have separate,
// one-use handoffs. Neither belongs to the public URL or range cache.
let galleryFile, galleryNeighbors;
function releaseGallery(file) {
  if (galleryFile === file) galleryFile = null;
  else if (galleryNeighbors === file) galleryNeighbors = null;
  else return;
  file.neighbors = null;
  file.blob = null;
  clearTimeout(file.timer);
  file.finish();
}
function galleryPage(source) {
  if (!desktopSafari(self.navigator?.userAgent) || !source?.id || source.type !== 'window' ||
      source.frameType !== 'top-level') return false;
  try {
    const url = new URL(source.url);
    return url.origin === scriptScope.origin && url.pathname === scriptScope.pathname;
  } catch (_) { return false; }
}
async function controlledPage(id) {
  try {
    const windows = await self.clients.matchAll({type:'window'});
    return windows.some(client => client.id === id && galleryPage(client));
  } catch (_) { return false; }
}
// An optional Storage path can only start a fresh metadata read. The new
// gallery worker independently checks the owner, bucket, key and generation.
function galleryPath(identity,path) {
  if (typeof path !== 'string' || /[\\%:?#\x00-\x1f\x7f]/.test(path)) return;
  const parts = path.split('/');
  if (parts.length < 3 || parts[0] !== 'avatars' ||
      parts.some(part => !part || part === '.' || part === '..')) return;
  try {
    const file = JSON.parse(identity);
    if (!Array.isArray(file) || file.length !== 3 || file.some(value => typeof value !== 'string' || !value)) return;
    const scope = JSON.parse(file[0]);
    if (Array.isArray(scope) && scope.length === 5 && parts[1] === scope[3] &&
        typeof scope[1] === 'string' && scope[1] && Number.isFinite(scope[2])) return path;
  } catch (_) { /* A legacy identity can still transfer its blob without a hint. */ }
}
function parkGallery({source,data}) {
  const {blob,ticket,identity,rail} = data;
  if (!galleryPage(source) || typeof ticket !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ticket) ||
      typeof identity !== 'string' || !identity) return;
  const validVideo = b => b instanceof Blob && b.size > 0 && b.size <= maxBytes &&
    /^video\/[a-z0-9.+-]+(?:;|$)/i.test(b.type);
  const neighbors = data.neighbors;
  const photo = data.photo === true;
  if (photo) {
    if (neighbors || !(blob instanceof Blob) || !blob.size || blob.size > maxBytes ||
        !/^image\/(?:jpeg|jpg|png|webp|avif|gif|heic|heif)(?:;|$)/i.test(blob.type)) return;
  } else if (neighbors) {
    if (!Array.isArray(neighbors) || !neighbors.length || neighbors.length > 4 ||
        !neighbors.every(n => validVideo(n?.blob) && [n.scope,n.key,n.generation].every(v => typeof v === 'string' && v)) ||
        neighbors.reduce((n,item) => n + item.blob.size,0) > maxBytes) return;
  } else if (!validVideo(blob)) return;
  const marks = rail ? {} : null;
  if (typeof rail?.liked === 'boolean') marks.liked = rail.liked;
  if (Number.isFinite(rail?.hearts)) marks.hearts = rail.hearts;
  if (Number.isFinite(rail?.count)) marks.count = rail.count;
  const old = neighbors ? galleryNeighbors : galleryFile;
  if (old) releaseGallery(old);
  const file = {owner:source.id,ticket,identity,photo,rail:marks,until:performance.now()+2500};
  if (neighbors) {
    file.neighbors = neighbors.map(({scope,key,generation,blob})=>({scope,key,generation,blob}));
    galleryNeighbors = file;
  } else {
    file.blob = blob;
    galleryFile = file;
  }
  file.ownerPath = galleryPath(identity,data.ownerPath);
  file.controlled = controlledPage(source.id).then(valid => {
    if (!valid) releaseGallery(file);
    return valid;
  });
  return new Promise(resolve => {
    file.finish = resolve;
    file.timer = setTimeout(() => releaseGallery(file),2500);
  });
}
async function takeGallery({source,data,ports}) {
  const port = ports?.[0];
  if (!port) return;
  const file = data.neighbors === true ? galleryNeighbors : galleryFile;
  let reply = null;
  if (file && galleryPage(source) && !file.taker && source.id !== file.owner &&
      data.ticket === file.ticket && data.identity === file.identity && (data.photo === true) === file.photo) {
    file.taker = source.id;
    const allowed = await file.controlled && await controlledPage(source.id);
    if (galleryFile === file || galleryNeighbors === file) {
      if (performance.now() >= file.until) releaseGallery(file);
      else if (!allowed) file.taker = null;
      else {
        reply = file.neighbors ? {neighbors:file.neighbors} : {blob:file.blob,identity:file.identity,rail:file.rail};
        if (file.photo) reply.photo = true;
        if (file.ownerPath) reply.ownerPath = file.ownerPath;
        releaseGallery(file);
      }
    }
  }
  try { port.postMessage(reply); }
  catch (_) { /* The receiving worker already closed its port. */ }
  finally { port.close(); }
}

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('message', event => {
  const {source,data} = event;
  if (data?.type === 'home-local-video-support') {
    event.ports?.[0]?.postMessage(true);
    return;
  }
  if (data?.type === 'gallery-take') return event.waitUntil(takeGallery(event));
  if (data?.type === 'gallery-park') {
    // Older (v12) pages may still offer their navigation-check channel.
    event.ports?.[0]?.close();
    const lifetime = parkGallery(event);
    if (lifetime) event.waitUntil(lifetime);
    return;
  }
  if (!source?.id) {
    if (data?.type === 'hero-prefix') event.ports?.[0]?.close();
    return;
  }
  if (data?.type === 'gallery-forget') {
    const file = data.neighbors === true ? galleryNeighbors : galleryFile;
    if (file && data.ticket === file.ticket && (source.id === file.owner ||
        (source.id === file.taker && data.identity === file.identity))) releaseGallery(file);
    return;
  }
  if (data?.type === 'hero-claim') {
    // Registration has already verified the script URL and the client is in
    // this worker's same-origin scope. Its controllerchange installs the fence.
    event.waitUntil(self.clients.claim());
    return;
  }
  if (data?.type === 'hero-paint') {
    const key = source.id + ':' + data.ticket;
    const finish = pendingPaint.get(key);
    if (finish) finish();
    else {
      earlyPaint.add(key);
      if (earlyPaint.size > 32) earlyPaint.delete(earlyPaint.values().next().value);
    }
    return;
  }
  if (data?.type === 'hero-guest-neighbor' || data?.type === 'hero-home-neighbor') {
    // Flutter may mount the next player before a wheel gesture. Use only a
    // complete file verified for this client and its current public window.
    const hero = watched.get(source.id);
    const clip = hero?.previews.get(data.url);
    const file = data.blob;
    const home = data.type === 'hero-home-neighbor';
    const owner = home ? /^guest\/\/home\/\d+\// : /^guest\/\/\d+\//;
    if (!clip || !hero.localRanges || !hero.context || hero.context !== data.context ||
        hero.url === data.url || !owner.test(hero.owner) || !desktopSafari(self.navigator?.userAgent) ||
        !(file instanceof Blob) || !file.size || !file.type.startsWith('video/') ||
        !Number.isFinite(data.until) || data.until <= Date.now()) return;
    let size = file.size + (hero.bytes?.size || 0);
    for (const other of hero.previews.values()) if (other !== clip) size += other.original?.size || 0;
    if (size <= maxBytes) {
      clip.original = file;
      clip.validUntil = data.until;
      if (home) {
        const port = event.ports?.[0];
        port?.postMessage(true);
        port?.close();
      }
    }
    return;
  }
  if (data?.type === 'hero-prefix') {
    const hero = watched.get(source.id);
    const clip = hero?.previews.get(data.url);
    const port = event.ports?.[0];
    const reply = (part = null) => {
      if (!port) return;
      try { port.postMessage(part); }
      catch (_) { /* The requesting page may already be gone. */ }
      finally { port.close(); }
    };
    if (!clip || !hero.localRanges || !hero.context || hero.context !== data.context ||
        hero.url === data.url) return reply();
    const home = hero.owner.startsWith('guest//home/');
    if (clip.bytes) return reply(home ? homePrefix(clip,clip) : null);
    if (clip.pending) {
      if (!home || !port) return reply();
      event.waitUntil(clip.pending.then(()=> {
        const current = watched.get(source.id);
        reply(current?.context === data.context && current.previews.get(data.url) === clip
          ? homePrefix(clip,clip) : null);
      },()=>reply()));
      return;
    }
    if (home && Number.isSafeInteger(data.startMs) && data.startMs > 0) clip.startMs = data.startMs;
    const restored = data.prefix != null && home && homePrefix(data.prefix,clip);
    if (data.prefix != null && !restored) return reply();
    if (restored && (restored.seconds === 5 || restored.bytes.size !== prefixSize || !port)) {
      Object.assign(clip,restored);
      return reply(restored);
    }
    const request = new Request(data.url);
    const reads = [];
    const response = previewRange({request,clientId:source.id,waitUntil:p=>reads.push(p),restored},clip,0,true);
    event.waitUntil(Promise.all([response,...reads]).then(([part]) => {
      const current = watched.get(source.id);
      if (!port || !home || !current?.localRanges || current.context !== data.context ||
          current.previews.get(data.url) !== clip) return reply();
      reply(homePrefix(part,clip));
    },()=>reply()));
    return;
  }
  if (data?.type === 'hero-cancel-wheel') {
    // Do not park an unselected wheel download as a playing neighbor.
    // The original card's delivery stays intact in the preview window.
    const hero = watched.get(source.id);
    if (hero?.localRanges && hero.owner?.startsWith('guest//') && hero.context &&
        hero.context === data.context && hero.owner === data.owner && hero.url === data.url) {
      hero.download?.abort();
      hero.download = null;
    }
    return;
  }
  if (data?.type !== 'hero-watch') return;
  const previous = watched.get(source.id);
  const prefix = typeof data.owner === 'string' && data.owner.match(/^(guest\/(?:\/home)?\/\d+\/)[^/]+$/);
  const edition = prefix && data.context ? JSON.stringify([data.bucket,prefix[1],data.context]) : null;
  let url;
  if (data.url) {
    try { url = new URL(data.url); url.hash = ''; } catch (_) {}
    if (!url?.href.startsWith('https://firebasestorage.googleapis.com/v0/b/' + data.bucket + '/o/')) {
      forget(source.id);
      return;
    }
  } else if (!edition || (!data.neighbors?.length &&
      !(data.homeReload === true && data.owner.startsWith('guest//home/')))) {
    forget(source.id);
    return;
  }
  const previews = previewWindow(data,previous,url?.href,edition);
  const same = previous && previous.url === url?.href && previous.owner === data.owner &&
    previous.context === data.context && previous.edition === edition;
  const cached = url && data.owner?.startsWith('guest/') && data.cached instanceof Blob &&
    data.cached.size > 0 && data.cached.size <= maxBytes && data.cached.type.startsWith('video/');
  if (previous && (!same || cached)) {
    previous.previews = new Map();
    forget(source.id);
  }
  const hero = same && !cached ? previous : {url:url?.href,owner:data.owner,parts:[],edition,context:data.context};
  const restored = previews.get(hero.url);
  const returning = restored?.validUntil <= Date.now() ? null : restored?.original;
  if (!cached && returning && data.localRanges === true && (!data.resuming || data.warmGuestResume)) {
    hero.bytes = returning;
    hero.done = true;
    delete previews.get(hero.url).original;
  }
  if (cached) {
    hero.done = true;
    hero.bytes = data.cached;
  }
  Object.assign(hero,{previews,resuming:!hero.bytes && data.resuming === true,
    homeReload:!!edition && data.homeReload === true && data.owner.startsWith('guest//home/'),
    localRanges:!!edition && data.localRanges === true,
    reuseCached:data.reuseCached === true, warmGuestResume:data.warmGuestResume === true});
  watched.set(source.id,hero);
  if (!hero.done && !hero.parts.length && previews.get(hero.url)?.bytes) {
    event.waitUntil?.(completeClip({clientId:source.id},hero));
  }
  // WebKit can discard a document without delivering its pagehide message.
  // Reclaim its readers and partial blobs when the next document registers.
  if (!previous && watched.size > 1 && event.waitUntil) {
    for (const [id,entry] of watched) {
      if (id === source.id || (!entry.localRanges && !entry.homeReload)) continue;
      event.waitUntil(self.clients.get(id).then(client => {
        if (!client && watched.get(id) === entry) forget(id);
      }).catch(() => {}));
    }
  }
  if (watched.size > 24) forget(watched.keys().next().value);
});

async function saveBytes(event, hero, response, start, end, size) {
  // A retry can supersede a blocked read without interrupting its decoder.
  const etag = response.headers.get('etag');
  const replaceAll = hero.size !== size || hero.etag !== etag || (start === 0 && end === size - 1);
  hero.etag = etag;
  hero.parts = hero.parts.filter(part => {
    const retry = part.reader && start <= part.reader.start && end >= part.reader.end;
    if (!replaceAll && !retry) return true;
    part.reader?.controller.abort();
    return false;
  });
  hero.size = size;
  // Reserve missing intervals before cloning. A parallel seek can fill a gap
  // without buffering another copy of the range already being read.
  let offset = start;
  const pieces = [];
  for (const part of hero.parts) {
    if (part.end < offset) continue;
    if (part.start > end) break;
    if (offset < part.start) pieces.push({start:offset, end:part.start - 1});
    offset = Math.max(offset, part.end + 1);
  }
  if (offset <= end) pieces.push({start:offset, end});
  if (!pieces.length) return;
  const reader = {start:pieces[0].start, end:pieces[pieces.length - 1].end, controller:new AbortController()};
  for (const part of pieces) part.reader = reader;
  hero.parts.push(...pieces);
  hero.parts.sort((a,b) => a.start - b.start);
  const {signal} = reader.controller;
  let position = start;
  try {
    const body = response.clone().body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        const next = position + chunk.byteLength;
        for (const part of pieces) {
          if (part.start >= next) break;
          if (part.end < position) continue;
          const a = Math.max(position,part.start), b = Math.min(next,part.end+1);
          controller.enqueue(a === position && b === next ? chunk : chunk.slice(a-position,b-position));
        }
        position = next;
      }
    }), {signal});
    const bytes = await new Response(body).blob();
    if (signal.aborted || position !== end + 1) return;
    let index = 0;
    for (const part of pieces) {
      const length = part.end - part.start + 1;
      part.bytes = bytes.slice(index,index+length);
      delete part.reader;
      index += length;
    }
  } finally {
    if (pieces[0].reader && !signal.aborted) hero.parts = hero.parts.filter(part => part.reader !== reader);
  }
  hero.mime = response.headers.get('content-type') || '';
  await completeClip(event,hero);
}

// The active tail and the paused prefix may finish in either order. Only
// fill actual gaps, never duplicate the bytes of a partially overlapping seek.
async function completeClip(event,hero) {
  if (!hero || hero.done || hero.parts.some(part=>part.reader)) return;
  const prefix = hero.previews.get(hero.url);
  // A short clip can finish entirely inside the prefix before or after selection.
  if (!hero.parts.length && prefix?.offset === 0 && prefix.bytes && prefix.bytes.size === prefix.total &&
      prefix.total <= maxBytes && prefix.bytes.type.startsWith('video/')) {
    hero.size = prefix.total;
    hero.mime = prefix.bytes.type;
    hero.etag = prefix.etag;
  } else if (!hero.size || !hero.parts.length) return;
  const parts = hero.parts.slice();
  for (const part of [prefix?.probe,prefix]) {
    if (part?.bytes && part.total === hero.size && part.etag === hero.etag && part.bytes.type === hero.mime) {
      parts.push({start:part.offset,end:part.end,bytes:part.bytes});
    }
  }
  const chunks = [];
  let offset = 0;
  for (const part of parts.sort((a,b)=>a.start-b.start)) {
    if (part.start > offset) return;
    if (part.end < offset) continue;
    chunks.push(part.start === offset ? part.bytes : part.bytes.slice(offset-part.start));
    offset = part.end+1;
  }
  if (offset !== hero.size) return;
  const blob = new Blob(chunks, {type:hero.mime});
  hero.parts = [];
  hero.done = true;
  // A promoted preview plus the remaining ranges is just as complete as a
  // single download. Reuse this same Blob for loops, never a partial file.
  if (hero.download || (hero.localRanges && (!hero.resuming || hero.warmGuestResume) &&
      blob.type.startsWith('video/') && blob.size === hero.size)) {
    hero.bytes = blob;
    // Keep an in-flight prefix registered until its joined requests resolve.
    if (!prefix?.pending) hero.previews.delete(hero.url);
  }
  const client = await self.clients.get(event.clientId);
  if (watched.get(event.clientId) === hero) client?.postMessage({type:'hero-bytes', url:hero.url,
    owner:hero.owner, context:hero.context, blob});
}

// When CORS hides the probe's total, the next request can also be a
// prefix. Pass through only the requested bytes and stop the transfer.
function prefixBody(body, count) {
  const reader = body.getReader();
  return new ReadableStream({
    async pull(controller) {
      const {value, done} = await reader.read();
      if (done) { controller.close(); return; }
      const take = Math.min(value.byteLength, count);
      controller.enqueue(value.subarray(0, take));
      count -= take;
      if (!count) {
        controller.close();
        reader.cancel().catch(() => {});
      }
    },
    cancel(reason) { return reader.cancel(reason); }
  });
}

function previewSlice(clip, start, end) {
  if (!clip.bytes || start < clip.offset || start > clip.end || end < start) return;
  end = Math.min(end,clip.end);
  const file = clip.bytes;
  return new Response(file.slice(start-clip.offset,end-clip.offset+1,file.type),{status:206,headers:{
    'content-type':file.type, 'accept-ranges':'bytes','content-length':String(end-start+1),
    'content-range':'bytes '+start+'-'+end+'/'+clip.total}});
}

// A seek on the active card may finish before the neighbor's cache copy.
// Check the edition in both arrival orders, including files above maxBytes.
function sameEdition(part, edition) {
  return part.total === edition.total && part.etag === edition.etag;
}

// Firefox can bypass the HTTP cache on native media ranges. Keep the
// complete response already requested by the adjacent player, and offer it
// to the existing public cache only once this exact preview is selected.
function firefoxPreview(event,clip,url) {
  const response = fetch(new Request(event.request.url, {
    mode:'cors',credentials:'omit',signal:event.request.signal
  }));
  const valid = r => r.status === 200 && Number(r.headers.get('content-length')) > 0 &&
    !r.headers.get('content-encoding') && r.headers.get('content-type')?.startsWith('video/');
  event.waitUntil(response.then(async r=>{
    if (!valid(r) || /no-store/i.test(r.headers.get('cache-control') || '')) return;
    const total = Number(r.headers.get('content-length'));
    if (total > maxBytes || watched.get(event.clientId)?.previews.get(url) !== clip ||
        clip.controller || clip.bytes) return;
    const controller = clip.controller = new AbortController();
    let bytes;
    try {
      const copy = r.clone().body.pipeThrough(new TransformStream(),{signal:controller.signal});
      bytes = await new Response(copy,{headers:{'content-type':r.headers.get('content-type')}}).blob();
    } finally {
      if (clip.controller === controller) delete clip.controller;
    }
    const hero = watched.get(event.clientId);
    if (bytes.size !== total || hero?.previews.get(url) !== clip || clip.bytes) return;
    Object.assign(clip,{bytes,offset:0,end:total-1,total,etag:r.headers.get('etag')});
    if (hero.url === url) await completeClip(event,hero);
  }).catch(()=>{}));
  return response.then(r=>{
    if (!valid(r) || !event.request.headers.has('range')) return r;
    const headers = new Headers(r.headers);
    const length = Number(headers.get('content-length'));
    headers.set('accept-ranges','bytes');
    headers.set('content-range','bytes 0-'+(length-1)+'/'+length);
    return new Response(r.body,{status:206,headers});
  });
}

function previewProbe(event,clip) {
  const response = fetch(event.request);
  event.waitUntil(response.then(async result => {
    const headers = result.headers;
    const range = headers.get('content-range')?.match(/^bytes 0-1\/(\d+)$/i);
    if (result.status !== 206 || !range || Number(range[1]) <= 2 ||
        headers.get('content-length') !== '2' || !headers.get('content-type')?.startsWith('video/') ||
        headers.get('content-encoding') || /no-store/i.test(headers.get('cache-control') || '')) return;
    const bytes = await result.clone().blob();
    if (bytes.size !== 2) return;
    const probe = {bytes,offset:0,end:1,total:Number(range[1]),etag:headers.get('etag')};
    if (clip.active && !sameEdition(probe,clip.active)) return;
    clip.probe = probe;
    const hero = watched.get(event.clientId);
    if (hero?.previews.get(hero.url) === clip) await completeClip(event,hero);
  }).catch(()=>{}));
  return response;
}

// Continue the already checked range. Never join different versions or expose
// the speculative tail to the decoder before its length has been verified.
async function extendHomePrefix(url,clip,part,signal) {
  const policy = globalThis.hauauHomeVideo;
  if (!policy || part.offset || part.bytes.size !== prefixSize || part.total <= prefixSize) return;
  const target = policy.prefixLength(new Uint8Array(await part.bytes.arrayBuffer()),part.total,clip.startMs);
  if (!target || signal.aborted) return;
  if (target > prefixSize) {
    clip.head = part;
    clip.pendingEnd = target-1;
    const response = await fetch(new Request(url,{mode:'cors',credentials:'omit',signal,
      headers:{range:'bytes='+prefixSize+'-'+(target-1)}}));
    const headers = response.headers;
    if (response.status !== 206 || headers.get('content-range') !== 'bytes '+prefixSize+'-'+(target-1)+'/'+part.total ||
        Number(headers.get('content-length')) !== target-prefixSize || headers.get('etag') !== part.etag ||
        headers.get('content-type')?.toLowerCase() !== part.bytes.type || headers.get('content-encoding') ||
        /no-store/i.test(headers.get('cache-control') || '')) {
      await response.body?.cancel();
      return;
    }
    const tail = await response.blob();
    if (signal.aborted || tail.size !== target-prefixSize) return;
    part.bytes = new Blob([part.bytes,tail],{type:part.bytes.type});
    part.end = target-1;
  }
  part.seconds = policy.seconds;
}

async function previewRange(event, clip, start, warmOnly = false, end = Infinity) {
  const request = event.request;
  const valid = () => !request.signal.aborted &&
    watched.get(event.clientId)?.previews.get(request.url.split('#')[0]) === clip;
  const bounded = signal => new Request(request.url,{mode:'cors',credentials:'omit',
    signal,headers:{range:'bytes='+start+'-'+(prefixSize-1)}});
  const fallback = async () => {
    if (!valid()) return Response.error();
    if (watched.get(event.clientId).url !== request.url) {
      try { return await fetch(bounded(request.signal)); } catch (_) {}
    }
    return valid() ? fetch(request) : Response.error();
  };
  if (!valid()) return Response.error();
  if (clip.bytes) return fallback();
  if (clip.pending) {
    if (start < clip.offset || start > (clip.pendingEnd ?? prefixSize-1)) return fallback();
    const signal = clip.controller.signal;
    await new Promise(resolve => {
      function done() {
        request.signal.removeEventListener('abort',done);
        signal.removeEventListener('abort',done);
        resolve();
      }
      request.signal.addEventListener('abort',done);
      signal.addEventListener('abort',done);
      if (signal.aborted) done();
      else clip.pending.then(done);
    });
    if (!valid()) return Response.error();
    const hit = previewSlice(clip,start,end);
    if (hit) return hit;
    const hero = watched.get(event.clientId);
    if (hero.url === request.url.split('#')[0]) return streamHero(event,hero);
    if (start === 0 && end === 1) return previewProbe(event,clip);
    return end < prefixSize ? fetch(request) : fallback();
  }
  clip.offset = start;
  const controller = clip.controller = new AbortController();
  const network = new AbortController();
  // An older Home cache already contains the first MiB. Use it as the
  // initial response and request only the missing interval.
  const prior = event.restored;
  const response = prior ? Promise.resolve(new Response(prior.bytes,{status:206,headers:{
    'content-range':'bytes 0-'+prior.end+'/'+prior.total,'content-length':String(prior.bytes.size),
    ...(prior.etag != null && {etag:prior.etag})}})) : fetch(bounded(network.signal));
  const abort = () => controller.abort();
  const cancelFetch = () => network.abort();
  controller.signal.addEventListener('abort',cancelFetch);
  const deadline = setTimeout(abort,4000);
  request.signal.addEventListener('abort',abort,{once:true});
  clip.pending = response.then(async result => {
    // Once headers have reached the decoder, only stop the cache branch.
    if (!warmOnly) controller.signal.removeEventListener('abort',cancelFetch);
    const headers = result.headers;
    const range = headers.get('content-range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
    const length = Number(headers.get('content-length'));
    if (result.status !== 206 || !range || Number(range[1]) !== start ||
        !Number.isSafeInteger(Number(range[3])) || Number(range[3]) <= Number(range[2]) ||
        length <= 0 || Number(range[2]) >= prefixSize || Number(range[2])-start+1 !== length ||
        !headers.get('content-type')?.startsWith('video/') || headers.get('content-encoding') ||
        /no-store/i.test(headers.get('cache-control') || '')) return;
    clip.pendingEnd = Number(range[2]);
    const body = (warmOnly ? result : result.clone()).body.pipeThrough(new TransformStream(),{signal:controller.signal});
    const bytes = await new Response(body,{headers:{'content-type':headers.get('content-type')}}).blob();
    if (!controller.signal.aborted && bytes.size === length) {
      const part = {bytes,offset:start,end:Number(range[2]),total:Number(range[3]),etag:headers.get('etag')};
      if (warmOnly && watched.get(event.clientId)?.owner.startsWith('guest//home/')) {
        await extendHomePrefix(request.url,clip,part,network.signal).catch(()=>{});
        if (!valid()) return;
      }
      if (clip.active && !sameEdition(part,clip.active)) return;
      Object.assign(clip,part);
      const hero = watched.get(event.clientId);
      if (hero?.previews.get(hero.url) === clip) await completeClip(event,hero);
      if (warmOnly) return part;
    }
  }).catch(()=>{}).finally(()=>{
    clearTimeout(deadline);
    request.signal.removeEventListener('abort',abort);
    clip.pending = null;
    delete clip.pendingEnd;
    delete clip.head;
    clip.controller = null;
  });
  event.waitUntil(clip.pending);
  if (warmOnly) {
    const part = await clip.pending;
    if (!clip.bytes) network.abort();
    return part;
  }
  try {
    const result = await response;
    if (!valid()) return Response.error();
    if (result.status === 206 || result.status === 200) return result;
    result.body?.cancel().catch(()=>{});
  } catch (_) {}
  return valid() ? fetch(request) : Response.error();
}

// A decoder may ask for the entire object without a Range, a trailing
// fragment or a block extending past EOF. Only a complete file can answer.
function localVideo(file, requested) {
  const headers = {'accept-ranges':'bytes','content-length':String(file.size),'content-type':file.type};
  if (requested === null) return new Response(file,{headers});
  const range = requested.match(/^bytes=(\d*)-(\d*)$/i);
  if (!range || (!range[1] && !range[2])) return;
  const suffix = !range[1];
  const start = suffix ? Math.max(0,file.size-Number(range[2])) : Number(range[1]);
  const last = suffix || !range[2] ? file.size-1 : Number(range[2]);
  if (!suffix && range[2] && last < start) return;
  if (start >= file.size) {
    headers['content-length'] = '0';
    headers['content-range'] = 'bytes */'+file.size;
    return new Response(null,{status:416,headers});
  }
  const end = Math.min(file.size-1,last);
  headers['content-length'] = String(end-start+1);
  headers['content-range'] = 'bytes '+start+'-'+end+'/'+file.size;
  return new Response(file.slice(start,end+1,file.type),{status:206,headers});
}

// The decoder's URL has no backing object on the server. Only the requesting
// window can supply its currently bound file. No worker cache or cross-tab
// lookup survives a revoked grant, a detached decoder or a new document.
async function homeClip(event, ticket) {
  const unavailable = () => new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
  if (!event.clientId || event.request.method !== 'GET' || event.request.destination !== 'video' ||
      !/^[a-f0-9-]{36}$/.test(ticket)) return unavailable();
  const client = await self.clients.get(event.clientId);
  if (!client || client.type !== 'window') return unavailable();
  const {port1,port2} = new MessageChannel();
  const file = await new Promise(resolve => {
    const finish = value => { clearTimeout(timer); port1.close(); resolve(value); };
    const timer = setTimeout(()=>finish(null),1500);
    port1.onmessage = ({data}) => finish(data);
    port1.onmessageerror = () => finish(null);
    try { client.postMessage({type:'home-local-video',ticket},[port2]); }
    catch (_) { finish(null); }
  });
  if (!(file instanceof Blob) || !file.type.startsWith('video/') || !file.size || file.size > maxBytes)
    return unavailable();
  const reply = localVideo(file,event.request.headers.get('range'));
  if (!reply) return unavailable();
  reply.headers.set('Cache-Control','private, no-store');
  reply.headers.set('Cross-Origin-Resource-Policy','same-origin');
  return reply;
}

function conditionalVideo(request) {
  // The retained Blob has no origin validators. Leave conditional requests
  // intact and let the origin evaluate them.
  return ['if-range','if-match','if-none-match','if-modified-since','if-unmodified-since']
    .some(name => request.headers.has(name));
}

async function streamHero(event, hero) {
  const request = event.request;
  const requested = request.headers.get('range');
  if (conditionalVideo(request)) return fetch(request);
  const eligible = (!hero.resuming || hero.warmGuestResume) && hero.owner?.startsWith('guest/');
  if (eligible && hero.bytes) return localVideo(hero.bytes,requested) || fetch(request);
  const bounded = eligible && requested?.match(/^bytes=(\d+)-(\d*)$/);
  // WebKit probes bytes 0-1 before requesting an explicit last byte.
  // CORS may hide Content-Range. In that case check the next request
  // against the server's 200 response before retaining a complete file.
  const wanted = bounded && bounded[1] === '0' && bounded[2] && Number(bounded[2]) + 1;
  const whole = !hero.download && wanted > 2 && wanted <= maxBytes &&
    (hero.probedSize === null || hero.probedSize === wanted);
  const fromStart = requested === 'bytes=0-' || whole;
  let response;
  try {
    // A standalone CORS GET must not copy native decoder headers such
    // as X-Playback-Session-Id. Storage rejects those on preflight.
    const headers = whole ? new Headers() : new Headers(request.headers);
    if (fromStart && (!hero.resuming || hero.warmGuestResume)) headers.delete('range');
    // A normal document reload may ask the browser to revalidate subresources.
    // Once the directory confirmed the same edition of this video, let the HTTP cache serve it.
    const options = {mode:'cors', credentials:'omit', headers};
    if (hero.reuseCached && fromStart) options.cache = 'force-cache';
    if (hero.warmGuestResume) options.cache = 'force-cache';
    if (whole) {
      hero.probedSize = undefined;
      hero.download = new AbortController();
      options.signal = hero.download.signal;
    }
    response = hero.resuming && !hero.warmGuestResume
      ? await fetch(request) : await fetch(new Request(whole ? request.url : request, options));
  } catch (_) {
    if (whole) hero.download = null;
    if (watched.get(event.clientId) !== hero || request.signal.aborted) return Response.error();
    return fetch(request);
  }
  const length = Number(response.headers.get('content-length'));
  const range = response.headers.get('content-range');
  const match = response.status === 206 && range?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
  const start = match ? Number(match[1]) : 0;
  const end = match ? Number(match[2]) : length - 1;
  const size = match ? Number(match[3]) : length;
  const cacheable = !/no-store/i.test(response.headers.get('cache-control') || '') &&
    !response.headers.get('content-encoding');
  if (bounded && requested === 'bytes=0-1' && response.status === 206 && length === 2 &&
      cacheable && !hero.download) {
    if (!range) hero.probedSize = null;
    else if (match && start === 0 && end === 1 && size > 2) hero.probedSize = size;
  }
  if (whole && watched.get(event.clientId) !== hero) return Response.error();
  const prefix = hero.previews.get(hero.url);
  if (prefix && watched.get(event.clientId) === hero) {
    const active = {total:size,etag:response.headers.get('etag')};
    if (!cacheable || (!match && response.status !== 200) ||
        (prefix.bytes && !sameEdition(prefix,active)) ||
        (prefix.active && !sameEdition(prefix.active,active))) {
      hero.previews.delete(hero.url);
      prefix.controller?.abort();
    } else {
      prefix.active = active;
      if (prefix.probe && !sameEdition(prefix.probe,active)) delete prefix.probe;
    }
  }
  // Seeks still stream immediately. A pending full download owns the cache copy.
  if (!hero.done && (whole || !hero.download) && watched.get(event.clientId) === hero &&
      (response.status === 200 || match) && length > 0 && end - start + 1 === length &&
      end < size && size <= maxBytes && cacheable &&
      (!whole || (response.status === 200 && length === wanted))) {
    const saving = saveBytes(event, hero, response, start, end, size).catch(() => {});
    if (whole) hero.delivering = hero.download;
    event.waitUntil(whole ? saving.finally(() => { hero.delivering = hero.download = null; }) : saving);
  } else if (whole) hero.download = null;
  // A warm discovery reload may have only an HTTP-cached whole response.
  // Share that one stream with the byte cache and answer the decoder's actual
  // range request as a range, so it can seek before the stream has completed.
  if ((whole || hero.warmGuestResume) && fromStart && response.status === 200) {
    if (!length || response.headers.get('content-encoding')) return fetch(request);
    const headers = new Headers(response.headers);
    headers.set('accept-ranges', 'bytes');
    const count = whole ? Math.min(wanted, length) : length;
    headers.set('content-length', String(count));
    headers.set('content-range', 'bytes 0-' + (count - 1) + '/' + length);
    const body = count < length ? prefixBody(response.body, count) : response.body;
    return new Response(body, {status:206, headers});
  }
  return response;
}

// Home always has its own reload checks, even after an idle worker restart.
function guestReloadOwner(owner) {
  return owner?.startsWith('guest//') && !owner.startsWith('guest//home/');
}

// A reload request can lack an outgoing clientId. Never guess between tabs.
async function prepareGuestReload(signal,requireReload,{registeredClient,restoreHome,macReload},checking) {
  const windows = (await self.clients.matchAll({type:'window',includeUncontrolled:true}))
    .filter(client => client.frameType === 'top-level');
  if (signal.aborted || windows.length !== 1) return;
  const [client] = windows;
  if ((registeredClient && registeredClient !== client.id) ||
      (restoreHome && restoreHome !== client.id)) return;
  const hero = watched.get(client.id);
  // Mac webviews can advertise both Chromium and a browser brand. A visible
  // Home player can lose keyboard focus to the host without changing cards.
  if (macReload && !requireReload) {
    if (hero?.homeReload) {
      if (macReload.id && macReload.id !== client.id) return;
      registeredClient = client.id;
    } else if (!hero && macReload.id === client.id &&
        new URL(client.url).hash === '#/home') {
      restoreHome = client.id;
    }
  }
  if (registeredClient && !hero) return;
  if (client.visibilityState !== 'visible') return;
  // This only asks the unique visible document to verify its selection.
  // It still has to prove the login, source and current publication.
  const home = hero ? registeredClient && hero.homeReload : restoreHome;
  if (!client.focused && !home) return;
  if (restoreHome) {
    // The browser identified the exact document being replaced. Ask it
    // to prove its current media and run the usual live publication check.
    const page = new URL(client.url);
    if (requireReload || page.origin !== scriptScope.origin ||
        page.pathname !== scriptScope.pathname || page.hash !== '#/home' ||
        (hero && !hero.homeReload)) return;
  } else if (hero) {
    if ((!guestReloadOwner(hero.owner) && !(hero.homeReload && !requireReload)) || !hero.context) return;
  } else {
    // Chrome can stop an idle worker while a tab plays its local Blob.
    // Only the still-open Explore document can identify its current visit.
    const page = new URL(client.url);
    if (page.origin !== scriptScope.origin || page.pathname !== scriptScope.pathname ||
        page.hash.split('?')[0] !== '#/explore') return;
  }
  const channel = new MessageChannel();
  try {
    const done = new Promise(resolve => {
      channel.port1.onmessage = ({data}) => {
        if (home && data?.type === 'home-check') {
          checking(data.started);
          return;
        }
        resolve();
      };
      channel.port1.onmessageerror = resolve;
      signal.onabort = resolve;
    });
    client.postMessage({type:hero?.homeReload || restoreHome ? 'home-reload' : 'guest-reload',
      context:hero?.context, restore:!hero, requireReload}, [channel.port2]);
    await done;
  } finally {
    signal.onabort = null;
    channel.port1.close();
  }
}

function desktopReload(request,replacesClientId) {
  const {userAgentData:ua,userAgent} = self.navigator || {};
  if (ua?.mobile === false && ua.brands.some(item=>item.brand === 'Google Chrome' || item.brand === 'Opera')) {
    if (request.isReloadNavigation !== true) return null;
    return ua.platform === 'macOS' && ua.brands.some(item=>item.brand === 'Chromium')
      ? {macReload:{id:replacesClientId}} : {};
  }
  // Embedded Chromium on macOS need not advertise a Chrome brand.
  // An idle worker loses its registrations. Never guess the outgoing tab.
  if (ua?.mobile === false && ua.platform === 'macOS' &&
      ua.brands.some(item => item.brand === 'Chromium')) {
    if (request.isReloadNavigation !== true) return null;
    if (!watched.size && replacesClientId) return {restoreHome:replacesClientId};
    if (watched.size !== 1) return null;
    const [id,hero] = watched.entries().next().value;
    if (hero.homeReload && replacesClientId && replacesClientId !== id) return null;
    return hero.context && ((hero.url && guestReloadOwner(hero.owner)) || hero.homeReload) ? {registeredClient:id} : null;
  }
  return desktopSafari(userAgent) ? {} : null;
}
async function reloadGuest(request,reload) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  let timeout = setTimeout(cancel,500);
  let started = false;
  function checking(at) {
    // Keep the old card while the public reader finishes its first request.
    // The existing 4s request deadline includes time already spent checking.
    if (started || controller.signal.aborted || !Number.isFinite(at)) return;
    started = true;
    clearTimeout(timeout);
    timeout = setTimeout(cancel,Math.max(0,4000 - Math.max(0,Date.now() - at)));
  }
  if (request.signal?.aborted) cancel();
  else request.signal?.addEventListener('abort',cancel,{once:true});
  try {
    const [response] = await Promise.all([
      fetch(request), prepareGuestReload(controller.signal, !request.isReloadNavigation,reload,checking).catch(() => {})
    ]);
    return response;
  } finally {
    clearTimeout(timeout);
    request.signal?.removeEventListener('abort',cancel);
    controller.abort();
  }
}
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin === scriptScope.origin && url.pathname.startsWith(homeClipPath)) {
    event.respondWith(homeClip(event,url.pathname.slice(homeClipPath.length)));
    return;
  }
  if (event.request.mode === 'navigate' && event.request.destination === 'document' &&
      url.origin === scriptScope.origin && url.pathname === scriptScope.pathname) {
    const reload = desktopReload(event.request,event.replacesClientId);
    if (!reload) return;
    // Load the actual new document immediately. Keep the existing player
    // running during the same publication check the next page would make.
    event.respondWith(reloadGuest(event.request,reload));
    return;
  }
  if (url.origin === scriptScope.origin && url.pathname === paintPath) {
    const key = event.clientId + ':' + url.searchParams.get('ticket');
    // This asynchronous render blocker allows parsing, authentication and
    // decoding to proceed. It never waits on Flutter to render a frame.
    event.respondWith(new Promise(resolve => {
      const finish = () => {
        clearTimeout(timer);
        pendingPaint.delete(key);
        resolve(new Response('', {headers:{'Content-Type':'text/javascript','Cache-Control':'no-store'}}));
      };
      const deadline = url.searchParams.get('guestVideo') === '1' ?
        (url.searchParams.get('nativeVideo') === '1' ? 4500 : 1200) :
        url.searchParams.get('feedReload') === '1' ? 500 :
        url.searchParams.get('publicReload') === '1' ? 9000 : 1000;
      const timer = setTimeout(finish, deadline);
      if (earlyPaint.delete(key)) finish();
      else pendingPaint.set(key, finish);
    }));
    return;
  }
  url.hash = '';
  const hero = watched.get(event.clientId);
  // A restarted service worker has no registrations. Let this request
  // stream natively and ask only its own tab to restore the current window.
  if (!hero && event.clientId && !restoring.has(event.clientId) && event.request.destination === 'video' &&
      url.origin === 'https://firebasestorage.googleapis.com' && event.waitUntil) {
    restoring.add(event.clientId);
    event.waitUntil(self.clients.get(event.clientId).then(client => {
      if (client?.id === event.clientId && !watched.has(event.clientId)) {
        client.postMessage({type:'hero-restore'});
      }
    }).catch(() => {}).finally(()=>restoring.delete(event.clientId)));
  }
  const preview = hero?.previews?.get(url.href);
  if (preview && event.request.method === 'GET' && event.request.destination === 'video' &&
      !conditionalVideo(event.request)) {
    if (preview.validUntil <= Date.now()) delete preview.original;
    if (hero.localRanges && hero.url !== url.href && preview.original) {
      const hit = localVideo(preview.original,event.request.headers.get('range'));
      if (hit) event.respondWith(Promise.resolve(hit));
      return;
    }
    if (!hero.localRanges && /^guest\/\/\d+\//.test(hero.owner) && /Firefox\//.test(self.navigator?.userAgent)) {
      if (hero.url !== url.href) {
        const range = event.request.headers.get('range');
        if (preview.bytes) {
          const hit = localVideo(preview.bytes,range);
          if (hit) event.respondWith(Promise.resolve(hit));
        } else if (range === null || range === 'bytes=0-') {
          event.respondWith(firefoxPreview(event,preview,url.href));
        }
        return;
      }
    }
    const match = event.request.headers.get('range')?.match(/^bytes=(\d+)-(\d*)$/);
    const start = Number(match?.[1]), end = match?.[2] ? Number(match[2]) : Infinity;
    const hit = match && (hero.url !== url.href || !hero.bytes) && previewSlice(preview.head || preview,start,end);
    if (hit) {
      event.respondWith(Promise.resolve(hit));
      return;
    }
    // Promotion can race the warm read. Join only overlapping requests, keeping
    // the decoder's exact end (in particular WebKit's two-byte probe).
    if (preview.pending && (hero.url !== url.href || !hero.bytes) && start >= preview.offset &&
        start <= (preview.pendingEnd ?? prefixSize-1) && end >= start) {
      event.respondWith(previewRange(event,preview,start,false,end));
      return;
    }
    if (hero.url !== url.href && start === 0 && end === 1) {
      event.respondWith(previewProbe(event,preview));
      return;
    }
    if (match && hero.url !== url.href && start < prefixSize && end >= prefixSize) {
      event.respondWith(previewRange(event,preview,Number(match[1])));
      return;
    }
  }
  // For a resume, let the native player negotiate every range with Storage,
  // including later seeks outside its initial buffer. A rewritten first
  // response can be playable while exposing a seekable interval of [0, 0].
  if (event.request.method === 'GET' && event.request.destination === 'video' &&
      hero?.url === url.href && (!hero.done || hero.bytes) &&
      (!hero.resuming || hero.warmGuestResume || hero.owner?.startsWith('guest/'))) {
    event.respondWith(streamHero(event, hero));
  }
});
