// Observe the normal streaming request for the active hero. Keep no media in
// persistent storage here. The public feed owns its durable, revision-scoped copies.
const watched = new Map();
// Full media admitted by Hauau Storage fits in this per-visible-hero budget.
const maxBytes = 50 * 1024 * 1024;
const pendingPaint = new Map(), earlyPaint = new Set();
const scriptScope = new URL(self.registration.scope);
const paintPath = new URL('hero-first-paint.js', scriptScope).pathname;

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('message', event => {
  const {source,data} = event;
  if (!source?.id) return;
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
  if (data?.type !== 'hero-watch') return;
  if (!data.url) { watched.delete(source.id); return; }
  let url;
  try { url = new URL(data.url); } catch (_) { return; }
  if (url.protocol !== 'https:' || url.hostname !== 'firebasestorage.googleapis.com' ||
      !url.pathname.startsWith('/v0/b/' + data.bucket + '/o/')) return;
  const previous = watched.get(source.id);
  if (previous?.url === url.href && previous.owner === data.owner) {
    previous.resuming = data.resuming === true;
    previous.reuseCached = data.reuseCached === true;
    previous.warmGuestResume = data.warmGuestResume === true;
    return;
  }
  watched.set(source.id, {url:url.href, owner:data.owner, parts:[], resuming:data.resuming === true,
    reuseCached:data.reuseCached === true, warmGuestResume:data.warmGuestResume === true});
  if (watched.size > 24) watched.delete(watched.keys().next().value);
});

async function saveBytes(event, hero, response, start, end, size) {
  const bytes = await response.blob();
  if (hero.done || bytes.size !== end - start + 1 || watched.get(event.clientId) !== hero) return;
  if (hero.size !== size) hero.parts = [];
  hero.size = size;
  // Browsers can probe or seek before reading to the end. Store only missing
  // intervals so overlapping requests cannot duplicate bytes in the clip.
  let offset = start;
  const pieces = [];
  for (const part of hero.parts) {
    if (part.end < offset) continue;
    if (part.start > end) break;
    if (offset < part.start) pieces.push({start:offset, end:part.start - 1});
    offset = Math.max(offset, part.end + 1);
  }
  if (offset <= end) pieces.push({start:offset, end});
  for (const part of pieces) part.bytes = bytes.slice(part.start - start, part.end + 1 - start);
  hero.parts.push(...pieces);
  hero.parts.sort((a,b) => a.start - b.start);
  if (hero.parts.reduce((n,part) => n + part.bytes.size, 0) !== size) return;
  const blob = new Blob(hero.parts.map(p => p.bytes), {type:bytes.type});
  hero.parts = [];
  hero.done = true;
  const client = await self.clients.get(event.clientId);
  if (watched.get(event.clientId) === hero) client?.postMessage({type:'hero-bytes', url:hero.url, owner:hero.owner, blob});
}

async function streamHero(event, hero) {
  const request = event.request;
  const fromStart = request.headers.get('range') === 'bytes=0-';
  let response;
  try {
    const headers = new Headers(request.headers);
    if (fromStart && (!hero.resuming || hero.warmGuestResume)) headers.delete('range');
    // A normal document reload may ask the browser to revalidate subresources.
    // Once the directory confirmed the same edition of this video, let the HTTP cache serve it.
    const options = {mode:'cors', credentials:'omit', headers};
    if (hero.reuseCached && fromStart) options.cache = 'force-cache';
    if (hero.warmGuestResume) options.cache = 'force-cache';
    response = hero.resuming && !hero.warmGuestResume
      ? await fetch(request) : await fetch(new Request(request, options));
  } catch (_) {
    return fetch(request);
  }
  const length = Number(response.headers.get('content-length'));
  const range = response.headers.get('content-range');
  const match = response.status === 206 && range?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
  const start = match ? Number(match[1]) : 0;
  const end = match ? Number(match[2]) : length - 1;
  const size = match ? Number(match[3]) : length;
  if ((response.status === 200 || match) && length > 0 && end - start + 1 === length &&
      end < size && size <= maxBytes && !/no-store/i.test(response.headers.get('cache-control') || '')) {
    event.waitUntil(saveBytes(event, hero, response.clone(), start, end, size).catch(() => {}));
  }
  // A warm discovery reload may have only an HTTP-cached whole response.
  // Share that one stream with the byte cache and answer the decoder's actual
  // range request as a range, so it can seek before the stream has completed.
  if (hero.warmGuestResume && fromStart && response.status === 200) {
    if (!length || response.headers.get('content-encoding')) return fetch(request);
    const headers = new Headers(response.headers);
    headers.set('accept-ranges', 'bytes');
    headers.set('content-range', 'bytes 0-' + (length - 1) + '/' + length);
    return new Response(response.body, {status:206, headers});
  }
  return response;
}

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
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
      const timer = setTimeout(finish, url.searchParams.get('publicReload') === '1' ? 9000 : 1000);
      if (earlyPaint.delete(key)) finish();
      else pendingPaint.set(key, finish);
    }));
    return;
  }
  url.hash = '';
  const hero = watched.get(event.clientId);
  // For a resume, let the native player negotiate every range with Storage,
  // including later seeks outside its initial buffer. A rewritten first
  // response can be playable while exposing a seekable interval of [0, 0].
  if (event.request.method === 'GET' && event.request.destination === 'video' &&
      hero?.url === url.href && !hero.done &&
      (!hero.resuming || hero.warmGuestResume || hero.owner?.startsWith('guest/'))) {
    event.respondWith(streamHero(event, hero));
  }
});
