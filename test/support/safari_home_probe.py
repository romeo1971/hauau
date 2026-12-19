"""Opt-in local Safari check. Its URLs live for the lifetime of the preview."""
from pathlib import Path
import json
import secrets
import time

asset = Path(__file__).parent
prefix = '/safari-check-syjby85j/'
keys = set('signed controlled public private ready moving dark empty hidden footerOnly guarded still firstActive unreadable first ms privateRead privateBytes privateGrant privateUnknown mediaRequest localRange storageFetch passthrough hit'.split())
events = {'start', 'hidden', 'visible', 'sampling', 'reload', 'down', 'up', 'stalled', 'manual', 'end', 'unauthenticated', 'route', 'timeout', 'error'}
details = set('privateFrames privateDark privateMoving privateReadsMiss privateKeyed privateNoKey privateRepeatBytes privateOtherBytes privateSame privateReturn privateReload privateFirst privateGap photo publicFrames lastPrivate'.split())
status = set('privateSelected mounted pendingRequests targetBytes privateChanges flutter cover capture queued raf drags wheels'.split())
status.update('ticket neighborTake neighborReply neighborLoad neighborMiss videoSaved videoMiss sharedVideoHit lostOwner lostReader'.split())
status.update('readCandidate readMissing readTimeout readRejected readOther readNoPort readFail forgotten'.split())
receiver = prefix + 'counts-' + secrets.token_hex(16)
hosts = {'localhost:8080', '127.0.0.1:8080'}


def record(handler):
    host = handler.headers.get('Host')
    if (host not in hosts or handler.path != receiver or
            handler.headers.get('Sec-Fetch-Site', 'same-origin') != 'same-origin' or
            handler.headers.get('Origin') != 'http://' + host):
        return handler.send_error(403)
    try:
        n = int(handler.headers.get('Content-Length', '0'))
        if not 1 <= n < 1900:
            raise ValueError()
        data = json.loads(handler.rfile.read(n))
        name = data.pop('event')
        if name not in events or set(data) != keys | details | status:
            raise ValueError()
        if any(type(x) is not int or x < 0 or x > 2**40 for x in data.values()):
            raise ValueError()
    except (ValueError, KeyError, TypeError, AttributeError):
        return handler.send_error(400)
    # Technical counters only, outside the served tree.
    log = Path(handler.directory).parent / 'safari-home-measurements.jsonl'
    with log.open('a', encoding='utf-8') as out:
        out.write(json.dumps(dict(time=int(time.time()), event=name, **data)) + '\n')
    handler.send_response(204)
    handler.end_headers()


def render(live, route):
    if route == prefix + 'hero-media-worker.js':
        worker = (live / 'hero-media-worker.js').read_text()
        worker = worker.replace('if (!valid) releaseGallery(file);',
            'if (!valid) { probeCount("lostOwner"); releaseGallery(file); }')
        worker = worker.replace('else if (!allowed) file.taker = null;',
            'else if (!allowed) { probeCount("lostReader"); file.taker = null; }')
        worker = worker.replace('try { port.postMessage(reply); }',
            'if (data.neighbors) probeCount(reply ? "neighborReply" : "neighborMiss");\n  try { port.postMessage(reply); }')
        worker = worker.replace('function localVideo(file, requested) {',
            'function localVideo(file, requested) {\n  probeCount("localRange");')
        worker = (asset / 'safari_home_worker.js').read_text() + '\n' + worker
        # respondWith stops further listeners. A video reaching this listener
        # was left to the native browser.
        worker += """
self.addEventListener('fetch', event => {
  if (event.request.destination === 'video' &&
      event.request.url.startsWith('https://firebasestorage.googleapis.com/')) probeCount('passthrough');
});
"""
        return 'text/javascript', worker.encode()
    if route == prefix + 'hero-first-paint.js':
        return 'text/javascript', b''
    if route != prefix:
        return None
    html = (live / 'index.html').read_text()
    if live.is_symlink() or '"projectId":"hauau-dev"' not in html or '<base href="/">' not in html:
        return None
    html = html.replace("'hero-media-worker.js'", repr(prefix + 'hero-media-worker.js'))
    html = html.replace("worker.postMessage({type:'gallery-take',ticket:hint.ticket,",
        "window.dispatchEvent(new Event('test-neighbor-take')); worker.postMessage({type:'gallery-take',ticket:hint.ticket,")
    html = html.replace('if (known.has(item.scope) && !videos.has(item.scope)) retainVideo(item);',
        "if (known.has(item.scope) && !videos.has(item.scope)) { retainVideo(item); window.dispatchEvent(new Event('test-neighbor-load')); }")
    cache_start = html.index('function forgetNeighbor(scope)')
    cache_end = html.index('window.hauauClearPrivateGallery =',cache_start)
    cache = html[cache_start:cache_end]
    cache = cache.replace('function forgetNeighbor(scope) {',
        "function forgetNeighbor(scope) { if(videos.has(scope)) window.dispatchEvent(new Event('test-forgotten'));")
    cache = cache.replace("if (existingOnly && !foreground && !entries().some(item => item.scope === scope)) return '';",
        "if (existingOnly && !foreground && !entries().some(item => item.scope === scope)) { window.dispatchEvent(new Event('test-readNoPort'));return ''; }")
    cache = cache.replace('const neighbor = candidate?.key === key ? candidate : undefined;',
        """const neighbor = candidate?.key === key ? candidate : undefined;
        if(existingOnly)window.dispatchEvent(new Event(neighbor?'test-readCandidate':candidate?'test-readOther':'test-readMissing'));""")
    cache = cache.replace('const timeout = setTimeout(() => finish(null),500);',
        "const timeout = setTimeout(() => { if(neighbor)window.dispatchEvent(new Event('test-readTimeout'));finish(null); },500);")
    cache = cache.replace('clearTimeout(timeout); finish(e.data);',
        "clearTimeout(timeout); if(neighbor && !e.data)window.dispatchEvent(new Event('test-readRejected'));finish(e.data);")
    cache = cache.replace("} catch (_) { return ''; }\n    };\n    ", "} catch (_) { window.dispatchEvent(new Event('test-readFail'));return ''; }\n    };\n    ")
    html = html[:cache_start] + cache + html[cache_end:]
    html = html.replace("'hero-first-paint.js?", "'" + prefix + "hero-first-paint.js?")
    probe = (asset / 'safari_home_probe.js').read_text().replace('PROBE_RECEIVER', receiver)
    html = html.replace('<base href="/">', '<base href="/">\n<script>' + probe + '</script>', 1)
    return 'text/html; charset=utf-8', html.encode()
