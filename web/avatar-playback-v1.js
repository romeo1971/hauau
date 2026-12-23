// The public directory revision identifies the media edition across app builds.
const avatarPlayback = (() => {
  const lifetime = 48 * 60 * 60 * 1000;
  function login(project) {
    const viewer = JSON.parse(localStorage.getItem('hauau.profile.login.' + project));
    return viewer?.project === project && viewer.member !== false && viewer.uid && Number.isSafeInteger(viewer.login)
      ? JSON.stringify({project, uid:viewer.uid, login:viewer.login}) : null;
  }
  const key = (project, scope, account) => 'hauau.playback.v1.' + JSON.stringify([project,scope,account]);
  const progressKey = (name,id) => name+'.progress.'+id;
  const swept = new Set();
  function sweep(project) {
    if (swept.has(project)) return;
    swept.add(project);
    const prefix = 'hauau.playback.v1.[' + JSON.stringify(project) + ',';
    const legacy = 'hauau.guest.discovery.v1.' + project;
    const idle = typeof requestIdleCallback === 'function' ? requestIdleCallback : fn => globalThis.setTimeout?.(fn,1500);
    idle(() => {
      try {
        for (const storage of [sessionStorage,localStorage]) {
          for (let i=storage.length-1;i>=0;i--) {
            const name=storage.key(i);
            const canonical=name?.startsWith(prefix);
            if (!canonical && !(storage===sessionStorage && (name===legacy || name?.startsWith(legacy+'.release-')))) continue;
            const split=canonical ? name.lastIndexOf('].progress.') : -1;
            if (canonical && split<0 && !name.endsWith(']')) continue;
            const raw=storage.getItem(name);
            let old;
            try { old=JSON.parse(raw); } catch (_) { continue; }
            if (split>=0) {
              const parent=name.slice(0,split+1);
              if (!old?.id || progressKey(parent,old.id)!==name) continue;
              if (JSON.parse(storage.getItem(parent))?.progressId!==old.id && storage.getItem(name)===raw)
                storage.removeItem(name);
              continue;
            }
            if (!canonical && !old?.active?.page) continue;
            if (!(old?.until <= Date.now())) continue;
            const progress=old.progressId && progressKey(name,old.progressId);
            if (progress && JSON.parse(storage.getItem(progress))?.until > Date.now()) continue;
            // A previous release put a deadline on the member's Home photo.
            if (canonical && old.account && name===key(project,'/home',old.account) &&
                login(project)===old.account && matchesHomePhoto('/home',old.account,old)) continue;
            if (storage.getItem(name)!==raw) continue;
            storage.removeItem(name);
            if (progress) storage.removeItem(progress);
          }
        }
      } catch (_) { /* Optional quota recovery only. */ }
    });
  }
  // The head, paint guard and guest startup consume the same tab snapshot.
  // An expired handshake cannot start another read after port replacement.
  // Only desktop Firefox sends a swipe that was visible before Select.
  const firefoxDesktop = typeof navigator !== 'undefined' && /Firefox\//.test(navigator.userAgent) &&
    !/Android|Mobile|Tablet/.test(navigator.userAgent);
  const desktopSafari = typeof navigator !== 'undefined' && navigator.vendor === 'Apple Computer, Inc.' &&
    /Macintosh/.test(navigator.userAgent) && !/Mobile/.test(navigator.userAgent) && !(navigator.maxTouchPoints > 1);
  const macChromium = typeof navigator !== 'undefined' && navigator.userAgentData?.mobile === false &&
    navigator.userAgentData.platform === 'macOS' && navigator.userAgentData.brands.some(b => b.brand === 'Chromium') &&
    typeof Request !== 'undefined' && 'isReloadNavigation' in Request.prototype;
  const guestProtocol = firefoxDesktop ? 'guest-public-v23' : desktopSafari ? 'guest-public-v26' : 'guest-public-v21';
  function takeReloadTicket(project,opening) {
    try {
      const key = 'hauau.guest.discovery.v1.'+project+'.reload';
      opening.ticket = sessionStorage.getItem(key);
      sessionStorage.removeItem(key);
      opening.navigationStart = performance.timeOrigin;
    } catch (_) { /* A missing ticket requires a new publication check. */ }
  }
  // Set the native start position before the decoder can paint time zero.
  // The metadata handler remains the fallback for engines ignoring it.
  function startGuestClip(video, source, seconds) {
    video.src = source;
    if (video.readyState === 0 && seconds > 0 && Number.isFinite(seconds)) {
      try { video.currentTime = seconds; } catch (_) { /* Wait for metadata. */ }
    }
  }
  let early;
  function workerCheckpoint(saved) {
    return saved && {account:saved.account,until:saved.until,revision:saved.revision,
      pivot:saved.pivot,selected:saved.selected,active:saved.active,
      media:saved.media && {...saved.media,frame:undefined}};
  }
  function releaseEarlyClip(connection) {
    if (connection?.warm?.video.src) {
      const {video} = connection.warm;
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    const video = connection?.video;
    if (!video) return;
    connection.video = null;
    video.onloadedmetadata = null;
    video.removeAttribute('src');
    video.load();
    if (video.dataset.objectUrl) URL.revokeObjectURL(video.dataset.objectUrl);
  }
  function discardEarly() {
    if (!early) return;
    const {port,worker,timer,dedicated} = early;
    clearTimeout(timer);
    releaseEarlyClip(early);
    early = null;
    worker.onerror = port.onmessage = port.onmessageerror = null;
    try { port.postMessage({type:'close'}); } catch (_) {}
    port.close();
    if (dedicated) worker.terminate();
  }
  function primeGuest(binding,saved) {
    if (early || !navigator.onLine ||
        location.hash.split('?')[0] !== '#/explore' ||
        !(/Firefox\//.test(navigator.userAgent) || navigator.vendor === 'Apple Computer, Inc.')) return;
    const project = binding.options.projectId;
    const name = sessionStorage.getItem('hauau.guest.discovery.v1.'+project+'.tab.public');
    const media = saved?.media;
    const rows = saved?.active?.page?.items;
    if (!name || !saved?.revision || saved.until <= Date.now() || saved.account !== null ||
        media?.account !== null || media.photos !== false || media.revision !== saved.revision ||
        media.id !== saved.selected || !media.video || !Array.isArray(rows) || rows.length > 5 ||
        !rows.every(r=>r.isPublic===true) ||
        !rows.some(r=>r.id===media.id && r.hasFeedVideo && r.feedVideoUrl===media.video) ||
        (['hauau.de','www.hauau.de'].includes(location.hostname) &&
          localStorage.getItem('flutter.web_password_verified') !== 'true')) return;
    const url = new URL('guest-discovery-worker.js',document.baseURI);
    url.searchParams.set('sdk',binding.sdk);
    url.searchParams.set('checkpointVersion','1');
    url.searchParams.set('videoCache','2');
    url.searchParams.set('protocol',guestProtocol);
    let worker, port;
    try {
      worker = new SharedWorker(url,{name:guestProtocol+':video2:'+name,extendedLifetime:true});
      port = worker.port;
    } catch (_) {
      // Private windows can expose SharedWorker but reject its constructor.
      // Start the same single tab reader here, before the Flutter bundle.
      const channel = new MessageChannel();
      worker = new Worker(url);
      worker.postMessage(null,[channel.port2]);
      port = channel.port1;
    }
    const dedicated = !worker.port;
    const connection = early = {port,worker,dedicated,saved,project,name,url:url.href,
      timer:setTimeout(discardEarly,9000),queued:[]};
    worker.onerror = port.onmessageerror = discardEarly;
    window.addEventListener('DOMContentLoaded',discardEarly,{once:true});
    window.addEventListener('pagehide',discardEarly,{once:true});
    try {
      function current() {
        return early === connection && !login(project) && saved.until > Date.now() &&
          location.hash.split('?')[0] === '#/explore' && navigator.onLine &&
          (!['hauau.de','www.hauau.de'].includes(location.hostname) ||
            localStorage.getItem('flutter.web_password_verified') === 'true');
      }
      const opening = {type:'open',binding,account:null,saved:workerCheckpoint(saved),
        reloadClip:{id:media.id,url:media.video},explore:true,
        portraitCached:saved.thumb?.frame ? {url:saved.thumb.url,revision:saved.thumb.revision} : null};
      if (desktopSafari) takeReloadTicket(project,opening);
      function open(data) {
        if (early !== connection || connection.ack) return;
        try {
          if (!current()) return discardEarly();
          if (!data.opened) port.postMessage(opening);
          connection.ack = {data:{...data,opened:true}};
          // A live worker owns the URL. Only warm its detached element.
          // A matching directory state is still required for presentation.
          const warm = connection.warm;
          if (warm && data.decoderUrl === warm.objectUrl) startGuestClip(warm.video,warm.objectUrl,warm.seconds);
        } catch (_) { discardEarly(); }
      }
      // Firefox private windows may have neither a controlling service worker
      // nor a reusable worker URL. Start only after a live grant, using the
      // very element that the visible card will take over.
      function prepare(data) {
        if (!current() ||
            data.revision !== saved.revision || data.selected !== media.id ||
            !data.active?.page?.items?.some(row => row.id === media.id && row.isPublic === true &&
              row.hasFeedVideo && row.feedVideoUrl === media.video &&
              (row.publicationEpoch ?? 0) === (rows.find(r => r.id === row.id)?.publicationEpoch ?? 0))) {
          releaseEarlyClip(connection);
          return;
        }
        if (!/Firefox\//.test(navigator.userAgent) || connection.video ||
            connection.warm?.video.src || data.clipObjectUrl || navigator.serviceWorker?.controller) return;
        const source = new URL(media.video);
        if (source.protocol !== 'https:' || source.hostname !== 'firebasestorage.googleapis.com' ||
            !source.pathname.startsWith('/v0/b/' + binding.options.storageBucket + '/o/')) return;
        const video = connection.video = document.createElement('video');
        video.dataset.avatar = media.id;
        video.dataset.source = media.video;
        video.defaultMuted = video.muted = video.playsInline = video.loop = true;
        video.preload = 'auto';
        video.crossOrigin = 'anonymous';
        if (data.clipBytes) video.dataset.objectUrl = URL.createObjectURL(data.clipBytes);
        const seconds = Number.isFinite(media.seconds) && media.seconds > 0 ? media.seconds : 0;
        if (seconds) video.onloadedmetadata = () => {
          if (seconds < video.duration && Math.abs(video.currentTime - seconds) > .035) video.currentTime = seconds;
        };
        startGuestClip(video,(video.dataset.objectUrl || source.href) + (seconds ? '#t=' + seconds : ''),seconds);
      }
      port.onmessage = ({data}) => {
        if (early !== connection) return;
        if (data.type === 'pong') return open(data);
        // A terminal message supersedes any queued grant. Never instantiate
        // a player from that grant even for the duration of a single task.
        if (data.type === 'unavailable' || data.type === 'fallback') {
          releaseEarlyClip(connection);
          connection.queued.length = 0;
          connection.terminal = true;
        } else if (connection.terminal) return;
        else if (data.type === 'state') {
          // A new grant replaces the entire previous edition, including the
          // detached decoder. Never replay a revoked page at Flutter startup.
          const prior = connection.queued[connection.queued.length - 1]?.data;
          if (!data.active || (prior && (prior.version !== data.version ||
              prior.revision !== data.revision || prior.selected !== data.selected))) {
            releaseEarlyClip(connection);
            connection.queued.length = 0;
          }
          try { prepare(data); } catch (_) { releaseEarlyClip(connection); }
        }
        connection.queued.push({data});
      };
      if (dedicated) {
        open({type:'pong'});
        port.start();
      } else {
        port.postMessage({type:'ping',project,account:null,revision:saved.revision,id:media.id,
          url:media.video,decoderUrl:media.decoderUrl,opening,openBefore:Date.now()+250});
      }
    } catch (_) { discardEarly(); }
    return early;
  }
  function takeGuest(url,name,saved) {
    if (!early) return;
    if (early.saved !== saved || early.url !== url?.href || early.name !== name ||
        saved.until <= Date.now() || login(early.project) !== null) return discardEarly();
    if (early.video?.error) releaseEarlyClip(early);
    const {worker,port,ack,queued,timer,dedicated,video} = early;
    clearTimeout(timer);
    early = null;
    return {worker,port,dedicated,primed:true,ack,queued,video};
  }
  // Decode the original offscreen. Only the directory reader may put it on
  // the card, after it has verified the current public edition.
  function preparePhoto(id,revision,url,waitForDecode = false) {
    const entry = {id,revision,url};
    entry.ready = (async () => {
      try {
        const response = await fetch(url,{cache:'force-cache',signal:AbortSignal.timeout(6000)});
        if (!response.ok) throw Error('Photo unavailable');
        const bytes = await response.blob();
        if (entry.discarded) return;
        entry.source = URL.createObjectURL(bytes);
      } catch (_) {
        if (entry.discarded) return;
        entry.source = url;
      }
      const image = new Image();
      image.alt = '';
      image.decoding = 'sync';
      image.src = entry.source;
      const decoded = image.decode().catch(() => {});
      if (waitForDecode) {
        // Keep the blob available to Flutter while the detached image
        // decodes. A discarded edition cannot signal the next reader.
        entry.decoding = true;
        await decoded;
        if (entry.discarded) return;
        entry.decoding = false;
      }
      entry.image = image;
      entry.onReady?.();
    })();
    return entry;
  }
  function discardPhoto(entry) {
    if (!entry || entry.discarded) return;
    entry.discarded = true;
    entry.onReady = null;
    if (entry.source?.startsWith('blob:')) URL.revokeObjectURL(entry.source);
    entry.image = null;
  }
  function matchesHomePhoto(scope, account, entry) {
    const media = entry.media;
    if (scope !== '/home' || !account || entry.account !== account ||
        typeof media?.photos !== 'boolean' || media.video || !media.id ||
        !media.photo || media.account !== account || !entry.revision ||
        media.revision !== entry.revision || media.id !== entry.selected) return false;
    const items = entry.active?.page?.items;
    const row = Array.isArray(items) && items.find(item => item?.id === media.id);
    return row?.isPublic === true && !row.hasFeedVideo && !row.feedVideoUrl &&
      (row.avatarImageUrl === media.photo ||
        (Array.isArray(row.imageUrls) && row.imageUrls.includes(media.photo)));
  }
  // Keep the selection, never an access decision. Flutter can report its
  // video preference even for a photo-only card written by an older build.
  function homePhotoMode(scope, account, entry) {
    if (!matchesHomePhoto(scope,account,entry)) return entry;
    return {...entry,until:Number.MAX_SAFE_INTEGER,media:{...entry.media,photos:true}};
  }
  function read(binding, scope, account) {
    const project = binding.options.projectId, name = key(project,scope,account);
    if (early?.project === project && !scope && account === null && early.saved.until > Date.now()) return early.saved;
    sweep(project);
    let expired = false;
    for (const storage of [sessionStorage, localStorage]) {
      const entry = JSON.parse(storage.getItem(name) || 'null');
      if (!entry) continue;
      const progressId = storage === localStorage && entry.progressId;
      if (progressId && entry.account === account) {
        try {
          const progress = JSON.parse(storage.getItem(progressKey(name,progressId)) || 'null');
          if (progress?.id === progressId && progress.until >= entry.until) {
            entry.media = progress.media;
            entry.until = progress.until;
          }
        } catch (_) { /* The full checkpoint can still stand alone. */ }
        delete entry.progressId;
      }
      if (entry.account === account && Number.isFinite(entry.until)) {
        const saved = homePhotoMode(scope,account,entry);
        if (saved.until > Date.now()) return saved;
      }
      expired = true;
      storage.removeItem(name);
      if (progressId) storage.removeItem(progressKey(name,progressId));
    }
    if (expired) return;
    // Adopt checkpoints written by the installed release on its final pagehide.
    const prefix = 'hauau.guest.discovery.v1.' + project;
    const previous = JSON.parse(localStorage.getItem('hauau.publicAvatar.last.' + project) || 'null');
    const candidates = scope ? [prefix+'.'+binding.build+'.'+scope] : [prefix];
    if (scope && previous?.id === scope) candidates.push(prefix+'.'+previous.build+'.'+scope);
    if (scope) {
      for (let i = sessionStorage.length - 1; i >= 0; --i) {
        const old = sessionStorage.key(i);
        if (old?.startsWith(prefix+'.release-') && old.endsWith('.'+scope)) candidates.push(old);
      }
    }
    for (const old of new Set(candidates)) {
      const saved = JSON.parse(sessionStorage.getItem(old) || 'null');
      if (!saved?.active?.page || saved.until <= Date.now() ||
          (saved.account ?? saved.media?.account ?? null) !== account) continue;
      if (scope && scope !== '/home' && saved.selected !== scope) continue;
      try {
        write(project,scope,account,saved);
        if (scope) sessionStorage.removeItem(old);
      } catch (_) { /* Keep the readable checkpoint if the destination is full. */ }
      return saved;
    }
    if (scope && previous?.id === scope && previous?.media?.account === account && !previous.migrated &&
        (previous.until === undefined || previous.until > Date.now())) {
      try {
        write(project,scope,account,previous);
        localStorage.setItem('hauau.publicAvatar.last.'+project, JSON.stringify({
          migrated:true,until:previous.until ?? Date.now()+lifetime,
          media:{account,memberNav:previous.media.memberNav === true}}));
      } catch (_) { /* Storage quota must not block playback. */ }
      return previous;
    }
  }
  // StorageEvent queues the old and new strings in other tabs. For large
  // checkpoints keep the original images intact and update only progress.
  // A new snapshot gets a new identity, so a late write from another tab
  // can never apply to a different snapshot, even after an A → B → A swipe.
  function writeDurable(name, {media,until,...snapshot}) {
    const position = media && {...media,frame:undefined};
    const large = [snapshot.thumb,snapshot.galleryThumb,snapshot.railPortrait]
      .reduce((n,image)=>n+(image?.frame?.length || 0),0) > 32768;
    let progressId, previous, raw;
    try {
      raw = localStorage.getItem(name);
      if (large || raw?.includes('"progressId"')) previous = JSON.parse(raw);
    } catch (_) {}
    if (large && typeof crypto !== 'undefined' && crypto.randomUUID) {
      if (previous?.progressId && previous.until > Date.now()) {
        const id = previous.progressId;
        const stored = {...previous,media:undefined,until:undefined,progressId:undefined};
        if (JSON.stringify(snapshot) === JSON.stringify(stored)) {
          const key = progressKey(name,id);
          localStorage.setItem(key,JSON.stringify({id,until,media:position}));
          if (localStorage.getItem(name) !== raw) localStorage.removeItem(key);
          return;
        }
      }
      progressId = crypto.randomUUID();
    }
    localStorage.setItem(name,JSON.stringify({...snapshot,until,media:position,progressId}));
    if (previous?.progressId) localStorage.removeItem(progressKey(name,previous.progressId));
  }
  function removeLegacyGuest(project,account) {
    try {
      const key = 'hauau.guest.discovery.v1.' + project;
      const legacy = JSON.parse(sessionStorage.getItem(key) || 'null');
      if (legacy && (legacy.account ?? legacy.media?.account ?? null) === account) sessionStorage.removeItem?.(key);
    } catch (_) { /* Malformed legacy data cannot identify a different owner. */ }
  }
  function write(project, scope, account, value) {
    const name = key(project,scope,account);
    const {neighborPortraits,guestClocks,...checkpoint} = value;
    // A playback position is a hint, never a grant. Revalidate the public
    // projection before showing it, regardless of how old the position is.
    const {media,selected,revision,active} = checkpoint;
    const video = revision && media?.photos === false && media.account === account &&
      media.id === selected && media.video && media.revision === revision &&
      active?.page?.items?.some(row => row.id === selected && row.isPublic === true &&
        row.hasFeedVideo && row.feedVideoUrl === media.video);
    const data = homePhotoMode(scope,account,
      {...checkpoint, account, until:video ? Number.MAX_SAFE_INTEGER : Date.now()+lifetime});
    // A public startup picture can cross tabs for the same member login.
    // Never propagate an administrator's tab-local choice of user view.
    if (scope === '/home' && typeof navigator !== 'undefined' &&
        /Macintosh/.test(navigator.userAgent) && !/Mobile/.test(navigator.userAgent) && !(navigator.maxTouchPoints > 1)) {
      delete data.publicPreview;
      if (video && account) {
        try {
          const login = JSON.parse(account);
          if (login.project === project &&
              sessionStorage.getItem('hauau.memberStart.' + project) === login.uid + '.' + login.login) {
            data.publicPreview = true;
          }
        } catch (_) { /* Keep the normal role gate. */ }
      }
    }
    try {
      sessionStorage.setItem(name,JSON.stringify({...data,neighborPortraits,guestClocks}));
    } catch (error) {
      if (!neighborPortraits && !guestClocks) throw error;
      sessionStorage.setItem(name,JSON.stringify(data));
    }
    // A captured frame can help an in-tab navigation. Persist only playback data.
    if (!scope) removeLegacyGuest(project,account);
    try {
      writeDurable(name,data);
    } catch (_) {
      // The session write succeeded. Retrying it without the frame would
      // discard the only tab-local image when just the durable store is full.
    }
  }
  return {login,key,read,write,removeLegacyGuest,lifetime,guestProtocol,firefoxDesktop,desktopSafari,macChromium,takeReloadTicket,primeGuest,takeGuest,workerCheckpoint,startGuestClip,
    matchesHomePhoto,preparePhoto,discardPhoto};
})();
