// Decrypted private media stay in memory. The caller must revalidate the grant
// and the Storage generation before displaying a retained blob.
if (typeof document === 'undefined') {
  const files = new Map();
  const imports = new Map();
  let legacy, legacyRail, lastGuard;
  let rail = null;
  // This worker belongs to one tab and one gallery scope. Keep the visible
  // Home file's live authorization across the document's pagehide/connect pair.
  let home;
  // Safari can retire the entire worker between the two documents of a
  // reload. Offer only the complete file under the current live Home grant.
  function offerHome(entry) {
    const file = files.get(entry.key);
    if (!entry.offer || !entry.profile || entry.check || file?.generation !== entry.generation ||
        file.previewOnly || !file.mime?.startsWith('video/')) return;
    // The path only lets a new worker start Storage metadata in parallel.
    // Never pass an authorization decision or persist a private object path.
    const ownerPath = entry.profile.isOwner && entry.guard.ownerPath?.(entry.key);
    entry.offer.postMessage({blob:file.blob,ownerPath:ownerPath || null});
  }
  function closeHome() {
    if (!home) return;
    const previous = home;
    home = null;
    clearTimeout(previous.expiry);
    previous.offer?.postMessage(null);
    previous.offer?.close();
    previous.check?.end();
    previous.guard.end();
    previous.receive?.(null);
  }
  function clearLegacy() {
    for (const previous of new Set([legacy,legacyRail])) {
      previous?.postMessage({clear:true});
      previous?.close();
    }
    legacy = legacyRail = null;
    imports.clear();
  }
  function revokeHome(entry) {
    // Tell the current view to stop before invalidating its request. Never
    // discard a replacement generation or evict anything on ordinary leave.
    closeHome();
    if (!entry.profile) return;
    cacheRevision++;
    rail = null;
    if (files.get(entry.key)?.generation === entry.generation) drop(entry.key);
    // An older worker must not be able to re-import the revoked file.
    clearLegacy();
  }
  function followHome(config,port,key,generation,ownerHint,receive,transfer) {
    if (!config || !generation || (receive && !transfer && files.get(key)?.generation !== generation)) return false;
    if (home && (home.scope !== config.scope || home.key !== key || home.generation !== generation)) closeHome();
    if (home) {
      clearTimeout(home.expiry);
      home.port = port;
      home.receive = receive;
      if (home.profile) receive?.(home.profile,home.sourceRevision,'checking');
      return true;
    }
    const guard = self.hauauGalleryAuthorization(config);
    if (!guard) return false;
    const entry = home = {scope:config.scope,key,generation,port,guard,receive};
    guard.resume(key,generation,(profile,sourceRevision) => {
      if (entry !== home) return;
      if (!profile) return revokeHome(entry);
      if (transfer) {
        const existing = files.get(key);
        if (!transfer.valid() || (existing && existing.generation !== generation)) return closeHome();
        if (!existing || existing.previewOnly) store(key,generation,transfer.blob.type,transfer.blob,false);
        rail ??= transfer.rail;
        transfer = null;
      }
      if (entry.receive && files.get(key)?.generation !== generation) return closeHome();
      entry.profile = profile;
      entry.sourceRevision = sourceRevision;
      offerHome(entry);
      entry.receive?.(profile,sourceRevision);
    },true,ownerHint,true,transfer?.ownerPath);
    return true;
  }
  let bytes = 0, cacheRevision = 0;
  function confirmHomeFile(entry,config,ownerHint) {
    if (entry.check) return;
    const check = entry.check = self.hauauGalleryAuthorization(config);
    check.resume(entry.key,entry.generation,(profile,sourceRevision) => {
      if (home !== entry) return;
      if (!profile || sourceRevision !== entry.sourceRevision) return revokeHome(entry);
      entry.guard.end();
      entry.guard = check;
      entry.check = null;
      entry.profile = profile;
      offerHome(entry);
      entry.receive?.(profile,sourceRevision,'confirmed');
    },true,ownerHint,true);
  }
  function drop(key, replacing = false) {
    const file = files.get(key);
    if (!file) return;
    if (!replacing && home?.key === key) closeHome();
    URL.revokeObjectURL(file.url);
    bytes -= file.size;
    files.delete(key);
  }
  function store(key, generation, mime, blob, previewOnly) {
    const limit = 50 * 1024 * 1024;
    if (blob.size > limit) return null;
    drop(key,files.get(key)?.generation === generation);
    while (bytes + blob.size > limit) drop(files.keys().next().value);
    const file = {url:URL.createObjectURL(blob),size:blob.size,generation,mime,previewOnly,blob};
    bytes += blob.size;
    files.set(key,file);
    if (home?.key === key) offerHome(home);
    return file;
  }
  function readOld(port, message) {
    return new Promise(resolve => {
      const channel = new MessageChannel();
      const finish = value => { clearTimeout(timer); channel.port1.close(); resolve(value); };
      const timer = setTimeout(()=>finish(null),400);
      channel.port1.onmessage = event => finish(event.data);
      try { port.postMessage(message,[channel.port2]); } catch (_) { finish(null); }
    });
  }
  function importFile(key,generation,allowPrefix) {
    const id = JSON.stringify([key,generation,allowPrefix]);
    if (imports.has(id)) return imports.get(id);
    const source = legacy;
    const pending = (async () => {
      // Old protocols omitted a prefix flag in their replies. Ask for the
      // complete file first; a prefix reply may only serve a startup frame.
      let file = await readOld(source,{key,generation});
      let prefix = false;
      if (!file && allowPrefix) {
        file = await readOld(source,{key,generation,previewOnly:true});
        prefix = true;
      }
      if (legacy !== source || !file?.generation || (generation != null && generation !== file.generation)) return null;
      const url = new URL(file.url);
      if (url.protocol !== 'blob:' || url.origin !== self.location.origin) return null;
      const response = await fetch(url);
      if (!response.ok) return null;
      const blob = await response.blob();
      if (legacy !== source) return null;
      const current = files.get(key);
      if (current && (current.generation !== file.generation || !current.previewOnly || prefix)) return current;
      return store(key,file.generation,file.mime,blob,prefix);
    })().catch(()=>null).finally(()=>{ if (imports.get(id) === pending) imports.delete(id); });
    imports.set(id,pending);
    return pending;
  }
  self.onconnect = ({ports:[port]}) => {
    let config, guard, warmed = false, request = 0;
    port.onmessage = ({data, ports:[reply,railPort]}) => {
      if (data.legacy) {
        if (legacy) { reply.close(); railPort?.close(); }
        else { legacy = reply; legacyRail = railPort || reply; }
        return;
      }
      if (data.readRail) { reply.postMessage(rail); return; }
      if (data.prepare) {
        guard?.end();
        warmed = false;
        try {
          if (!self.hauauGalleryAuthorization) {
            const version = ['?v=14','?v=16'].includes(self.location?.search) ? 10 : 8;
            importScripts('private-gallery-authorization.js?v='+version);
          }
          config = data.prepare;
          guard = self.hauauGalleryAuthorization(config);
          if (guard) lastGuard = guard;
        } catch (_) { guard = null; }
        return;
      }
      if (data.warmOwner) {
        if (!warmed && guard) {
          warmed = true;
          try { guard.warm()?.catch?.(()=>{}); } catch (_) { /* Resume checks access independently. */ }
        }
        return;
      }
      if (data.leaveHome) {
        if (home?.port === port) closeHome();
        return;
      }
      if (data.trackHome) {
        const {key,generation,ownerHint} = data.trackHome;
        if (!home || home.port !== port || home.key !== key || home.generation !== generation)
          followHome(config,port,key,generation,ownerHint,null);
        if (reply && data.trackHome.offer && home?.port === port && home.key === key && home.generation === generation) {
          home.offer?.close();
          home.offer = reply;
          offerHome(home);
        } else if (data.trackHome.offer) reply?.close();
        return;
      }
      if (data.resume) {
        const {key,generation} = data.resume, file = files.get(key);
        const turn = ++request;
        const contentRevision = cacheRevision;
        if (!file && data.resume.home && data.resume.transfer && reply && guard && generation) {
          // A ticket alone never grants access. The incoming live guard
          // validates this session and file before admitting any bytes.
          const identity = JSON.stringify([config.scope,key,generation]);
          const valid = () => turn === request && contentRevision === cacheRevision;
          const timer = setTimeout(() => receive(null), 400);
          function receive(packet) {
            clearTimeout(timer);
            reply.close();
            if (!valid()) return;
            const blob = packet?.blob;
            if (packet?.identity !== identity || !(blob instanceof Blob) || !blob.size ||
                blob.size > 50 * 1024 * 1024 || !blob.type.startsWith('video/')) {
              return port.postMessage({stop:true});
            }
            const publish = (profile,sourceRevision) => {
              if (!valid()) return;
              const file = files.get(key);
              if (!profile || file?.generation !== generation) return port.postMessage({stop:true});
              port.postMessage({profile,url:file.url,sourceRevision,rail});
            };
            if (!followHome(config,port,key,generation,data.resume.ownerHint === true,publish,
                {valid,blob,rail:packet.rail,ownerPath:packet.ownerPath})) publish(null);
          }
          reply.onmessage = event => receive(event.data);
          reply.onmessageerror = () => receive(null);
          return;
        }
        if (data.resume.transfer) reply?.close();
        if (!guard || !generation || (file ? file.generation !== generation : !legacy)) return port.postMessage({stop:true});
        const imported = !file && importFile(key,generation,true);
        const retainedRail = !rail && legacyRail && readOld(legacyRail,{readRail:true});
        let revision = 0;
        const send = (profile,sourceRevision,homeCheck) => {
          const current = ++revision;
          if (turn !== request) return;
          if (!profile) return port.postMessage({stop:true});
          function publish(oldRail) {
            if (turn !== request || current !== revision) return;
            const latest = files.get(key);
            if (cacheRevision !== contentRevision || latest?.generation !== generation) return port.postMessage({stop:true});
            port.postMessage({profile,url:latest.url,sourceRevision,homeCheck,rail:rail || oldRail || null});
          }
          if (imported || retainedRail) Promise.all([imported,retainedRail]).then(([,oldRail])=>publish(oldRail));
          else publish();
        };
        const homeReload = data.resume.home === true;
        const ownerHint = data.resume.ownerHint === true;
        const previous = home;
        // Optional hint for the new document. Older v11 workers still return
        // the normal grant or stop; the document bounds its own paint wait.
        if (homeReload && data.resume.reportHomeMiss && !(previous?.profile && previous.scope === config.scope &&
            previous.key === key && previous.generation === generation && file?.generation === generation)) {
          port.postMessage({homeWaiting:true});
        }
        if (homeReload && followHome(config,port,key,generation,ownerHint,send)) {
          if (previous && home === previous && previous.profile) {
            // An object can be overwritten at the same Storage path. Recheck
            // that generation while the continuously authorized file plays.
            confirmHomeFile(previous,config,ownerHint);
          }
          return;
        }
        guard.resume(key,generation,send,homeReload || data.resume.neighbor === true,ownerHint,homeReload);
        return;
      }
      if (data.end) {
        request++;
        warmed = false;
        if ('rail' in data) rail = data.rail;
        if (home?.port === port) {
          home.receive = null;
          if (data.pagehide) {
            home.offer?.close();
            home.offer = null;
            home.port = null;
            home.expiry = setTimeout(closeHome,2500);
          } else if (!data.keepHome) closeHome();
        }
        guard?.end();
        return;
      }
      if (data.clear) {
        request++;
        cacheRevision++;
        closeHome();
        warmed = false;
        // A port can clear while the last visible guard is still in its
        // short handoff period and this port has not prepared a guard yet.
        (guard || lastGuard)?.clear?.();
        guard = lastGuard = null;
        rail = null;
        for (const key of files.keys()) drop(key);
        clearLegacy();
        return;
      }
      let file = files.get(data.key);
      // Imported neighbors are only candidates for the foreground
      // knownGeneration check. Never overwrite this worker's own file.
      if (!file && data.neighbor?.blob instanceof Blob && data.neighbor.blob.type.startsWith('video/') &&
          data.neighbor.generation && (!data.generation || data.neighbor.generation === data.generation)) {
        const {blob,generation} = data.neighbor;
        file = store(data.key,generation,blob.type,blob,false);
      }
      if (data.bytes && (file?.generation !== data.generation || (file?.previewOnly && !data.previewOnly))) {
        const blob = new Blob([data.bytes], {type:data.mime});
        file = store(data.key,data.generation,data.mime,blob,data.previewOnly === true);
        if (!file) return reply.postMessage(null);
      }
      if (!data.bytes && legacy && (!file || (file.previewOnly && !data.previewOnly)) &&
          (!file || data.generation == null || data.generation === file.generation)) {
        importFile(data.key,data.generation,!!data.previewOnly).then(result => {
          const confirmed = result && files.get(data.key) === result &&
            (data.generation == null || result.generation === data.generation) && (!result.previewOnly || data.previewOnly);
          reply.postMessage(confirmed ? {url:result.url,generation:result.generation,mime:result.mime} : null);
        });
        return;
      }
      if (file && data.generation != null && file.generation !== data.generation) file = null;
      if (file) { files.delete(data.key); files.set(data.key,file); }
      // A playable prefix may supply the checked startup frame. Full-file reads
      // still go to the foreground loader until the complete object is present.
      const retain = data.retain && file && !file.previewOnly && file.blob.type.startsWith('video/');
      reply.postMessage(file && (!file.previewOnly || data.previewOnly) ? {url:file.url,generation:file.generation,mime:file.mime,
        ...(retain && {blob:file.blob})} : null);
    };
  };
} else {
  (() => {
    const safariHome = typeof avatarPlayback !== 'undefined' && avatarPlayback.desktopSafari;
    const protocol = safariHome ? 16 : 11;
    const scriptFor = version => new URL('private-gallery-cache.js?v='+version,document.baseURI).href;
    const script = scriptFor(protocol);
    const parkedPort = entry => new SharedWorker(scriptFor(entry.protocol ?? 2),{name:entry.name,extendedLifetime:true}).port;
    const binding = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null');
    const marker = 'hauau.privateGallery.connection.v1';
    let active, playing;
    const handoffKey = 'hauau.privateGallery.videoTransfer.v1';
    function controller() {
      if (!safariHome || !navigator.onLine) return;
      const worker = navigator.serviceWorker?.controller;
      if (worker?.scriptURL === new URL('hero-media-worker.js',document.baseURI).href) return worker;
    }
    function cancelTicket(offer) {
      if (offer.ticket) {
        clearTimeout(offer.timer);
        try {
          sessionStorage.removeItem(handoffKey);
          controller()?.postMessage({type:'gallery-forget',ticket:offer.ticket});
        } catch (_) {}
        offer.ticket = null;
      }
    }
    function forgetVideo() {
      const offer = active?.offer;
      if (!offer) return;
      active.offer = active.homeFile = null;
      offer.channel.close();
      cancelTicket(offer);
    }
    function parkVideo(event) {
      const offer = active?.offer;
      if (!offer || offer.ticket || event.defaultPrevented || event.persisted) return;
      try {
        const worker = controller();
        if (!worker || !sameViewer(active.scope) || window.privateHomeAvatar?.() !== JSON.parse(active.scope)[3]) return;
        const {identity,ownerPath} = offer;
        let blob = offer.blob;
        if (!blob) {
          // A reload can beat the worker's offer message. Only a complete
          // copy of the exact mounted Home video can cover that interval.
          // The receiving worker still requires a fresh grant and generation.
          const item = videos.get(active.scope);
          const home = JSON.parse(sessionStorage.getItem(marker) || 'null')?.homeFile;
          if (active.stopped || active.transferring || !item || !home?.video ||
              home.scope !== item.scope || home.key !== item.key || home.generation !== item.generation ||
              identity !== JSON.stringify([item.scope,item.key,item.generation])) return;
          blob = item.blob;
        }
        const ticket = crypto.randomUUID();
        sessionStorage.setItem(handoffKey,JSON.stringify({ticket,identity,at:Date.now()}));
        worker.postMessage({type:'gallery-park',ticket,identity,blob,ownerPath,rail:active.rail});
        offer.ticket = ticket;
        // A cancelled browser navigation leaves this same player active.
        const cancel = () => { if (offer.ticket === ticket) cancelTicket(offer); };
        offer.timer = setTimeout(cancel,2500);
        Promise.resolve().then(() => { if (event.defaultPrevented) cancel(); });
        window.navigation?.transition?.finished?.catch(cancel);
      } catch (_) { /* A missing transfer always falls back to the foreground grant. */ }
    }
    function takeVideo(scope,key,generation) {
      if (!safariHome) return;
      try {
        const saved = JSON.parse(sessionStorage.getItem(handoffKey));
        sessionStorage.removeItem(handoffKey);
        const identity = JSON.stringify([scope,key,generation]);
        const worker = controller();
        if (!worker || saved?.identity !== identity || !Number.isFinite(saved.at) ||
            Date.now() < saved.at || Date.now()-saved.at > 2500 ||
            performance.getEntriesByType('navigation')[0]?.type !== 'reload') return;
        const {port1,port2} = new MessageChannel();
        worker.postMessage({type:'gallery-take',ticket:saved.ticket,identity},[port2]);
        return port1;
      } catch (_) { return; }
    }
    if (safariHome) window.addEventListener('beforeunload',parkVideo);
    // Keep only tab-local worker handles in storage. Private blobs stay in memory.
    const windowKey = 'hauau.privateGallery.window.v1';
    const neighborKey = 'hauau.privateGallery.neighbors.v1';
    const videos = new Map();
    const retainVideo = item => {
      videos.delete(item.scope);
      videos.set(item.scope,item);
      while (videos.size > 4 || [...videos.values()].reduce((sum,v) => sum + v.blob.size,0) > 50*1024*1024) {
        videos.delete(videos.keys().next().value);
      }
    };
    // Safari may discard all the tab's SharedWorkers at once. Offer only
    // complete neighbors across this navigation. No private bytes on disk.
    let parkedNeighbors;
    function cancelNeighbors() {
      if (!parkedNeighbors) return;
      const {ticket,timer} = parkedNeighbors;
      parkedNeighbors = null;
      clearTimeout(timer);
      try {
        sessionStorage.removeItem(neighborKey);
        controller()?.postMessage({type:'gallery-forget',ticket,neighbors:true});
      } catch (_) {}
    }
    function parkNeighbors(event) {
      if (event.persisted || event.defaultPrevented || !videos.size || parkedNeighbors) return;
      try {
        const worker = controller();
        const neighbors = [...videos.values()].filter(item => sameViewer(item.scope) &&
          !(active?.scope === item.scope && (active.offer?.ticket ||
            window.privateHomeAvatar?.() === JSON.parse(item.scope)[3])));
        if (!worker || !neighbors.length) return;
        const ticket = crypto.randomUUID();
        sessionStorage.setItem(neighborKey,JSON.stringify({ticket,at:Date.now()}));
        worker.postMessage({type:'gallery-park',ticket,identity:neighborKey,neighbors});
        parkedNeighbors = {ticket,timer:setTimeout(cancelNeighbors,2500)};
        Promise.resolve().then(() => { if (event.defaultPrevented) cancelNeighbors(); });
      } catch (_) { /* Optional handoff only. */ }
    }
    let receiving;
    function takeNeighbors() {
      try {
        const hint = JSON.parse(sessionStorage.getItem(neighborKey) || 'null');
        sessionStorage.removeItem(neighborKey);
        const worker = controller();
        if (!worker || !hint?.ticket || !Number.isFinite(hint.at) ||
            Date.now()<hint.at || Date.now()-hint.at>2500 ||
            performance.getEntriesByType('navigation')[0]?.type !== 'reload') return;
        const {port1,port2} = new MessageChannel();
        const known = new Set(entries().map(item=>item.scope));
        known.add(JSON.parse(sessionStorage.getItem(marker) || 'null')?.scope);
        let complete;
        const ready = new Promise(resolve => { complete = resolve; });
        receiving = {known,ready};
        const done = () => { clearTimeout(timer); port1.close(); receiving = null; complete(); };
        const timer = setTimeout(done,500);
        port1.onmessageerror = done;
        port1.onmessage = ({data}) => {
          try {
            for (const item of data?.neighbors || []) {
              if (known.has(item.scope) && !videos.has(item.scope)) retainVideo(item);
            }
          } finally { done(); }
        };
        try { worker.postMessage({type:'gallery-take',ticket:hint.ticket,identity:neighborKey,neighbors:true},[port2]); }
        catch (_) { done(); }
      } catch (_) { /* An empty or expired handoff falls back to the server. */ }
    }
    function forgetNeighbor(scope) {
      if (videos.delete(scope)) cancelNeighbors();
      receiving?.known.delete(scope);
    }
    if (safariHome) {
      takeNeighbors();
      window.addEventListener('beforeunload',parkNeighbors);
    }
    const sparePorts = new Map();
    function entries() {
      const value = JSON.parse(sessionStorage.getItem(windowKey) || '[]');
      return Array.isArray(value) ? value : [];
    }
    function discard(entry) {
      forgetNeighbor(entry.scope);
      const port = sparePorts.get(entry.scope) || parkedPort(entry);
      port.postMessage({clear:true});
      port.close();
      sparePorts.delete(entry.scope);
    }
    function forgetSpare(scope) {
      const all = entries(), entry = all.find(item => item.scope === scope);
      if (entry) {
        discard(entry);
        sessionStorage.setItem(windowKey,JSON.stringify(all.filter(item => item !== entry)));
      }
    }
    function keepSpare(entry) {
      const all = entries().filter(item => item.scope !== entry.scope);
      all.push(entry);
      while (all.length > 4) discard(all.shift());
      sessionStorage.setItem(windowKey,JSON.stringify(all));
    }
    function sameViewer(scope) {
      const [project,uid,login] = JSON.parse(scope);
      return uid != null && login != null && window.hauauAvatarViewer?.() === JSON.stringify({project,uid,login}) &&
        (!binding || binding.options.projectId === project);
    }
    // Disk holds ciphertext and a generation hint only. The server checks
    // access and the exact Storage generation before releasing a per-file key.
    let videoDatabase;
    function openVideos() {
      if (!videoDatabase) videoDatabase = new Promise((resolve,reject) => {
        const open = indexedDB.open('hauau.privateVideo.v1',1);
        open.onupgradeneeded = () => {
          open.result.createObjectStore('versions').createIndex('written','written');
          open.result.createObjectStore('videos');
        };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          db.onclose = () => { videoDatabase = null; };
          db.onversionchange = () => { videoDatabase = null; db.close(); };
          resolve(db);
        };
      }).catch(() => { videoDatabase = null; return null; });
      return videoDatabase;
    }
    const encode = value => new TextEncoder().encode(JSON.stringify(value));
    async function videoSlot(scope,key) {
      const digest = await crypto.subtle.digest('SHA-256',encode([scope,key]));
      return btoa(String.fromCharCode(...new Uint8Array(digest)));
    }
    function videoSecret(secret,usage) {
      const bytes = Uint8Array.from(atob(secret),c => c.charCodeAt(0));
      if (bytes.length !== 32) throw Error('Invalid video key');
      return crypto.subtle.importKey('raw',bytes,'AES-GCM',false,[usage]);
    }
    async function diskRead(scope,key,store,decode,miss,timeout) {
      let timer;
      try {
        if (!sameViewer(scope)) return miss;
        // A suspended IndexedDB connection must not block normal playback.
        const deadline = new Promise(resolve => { timer = setTimeout(() => resolve(miss),timeout); });
        const lookup = async () => {
          const [db,id] = await Promise.all([openVideos(),videoSlot(scope,key)]);
          if (!db || !sameViewer(scope)) return miss;
          const row = await new Promise((resolve,reject) => {
            const request = db.transaction(store).objectStore(store).get(id);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          return row && sameViewer(scope) ? decode(row) : miss;
        };
        const value = await Promise.race([lookup(),deadline]);
        return sameViewer(scope) ? value : miss;
      } catch (_) { return miss; }
      finally { clearTimeout(timer); }
    }
    window.hauauVideoGeneration = (scope,key) => diskRead(scope,key,'versions',
      row => typeof row.generation === 'string' ? row.generation : '', '',400);
    window.hauauVideoRead = (scope,key,generation,mime,secret) =>
      diskRead(scope,key,'videos',async ({iv,cipher}) => {
        const additionalData = encode([scope,key,generation,mime]);
        const plain = await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData},
          await videoSecret(secret,'decrypt'),cipher);
        return new Uint8Array(plain);
      },null,1500);
    // A previous response may have supplied the full video without a disk
    // key. An unchanged, authorized response can now persist that same Blob.
    const saving = new WeakSet();
    window.hauauVideoRetain = async (scope,key,generation,mime,secret,length) => {
      const item = videos.get(scope);
      if (!item || saving.has(item)) return;
      saving.add(item);
      try {
        const current = () => sameViewer(scope) && videos.get(scope) === item;
        if (!current() || item.key !== key || item.generation !== generation ||
            !Number.isSafeInteger(length) || length <= 0 || item.blob.size !== length ||
            item.blob.type !== mime.toLowerCase() || !mime.startsWith('video/')) return;
        const previous = await window.hauauVideoGeneration(scope,key);
        if (!current() || previous === generation) return;
        const bytes = new Uint8Array(await item.blob.arrayBuffer());
        if (current()) await window.hauauVideoWrite(scope,key,generation,mime,secret,bytes,{current,previous});
      } catch (_) { /* A missing retained copy never triggers a network read. */ }
      finally { saving.delete(item); }
    };
    // Reserve the slot before encrypting. Generation strings are opaque, and
    // IndexedDB is shared by tabs. Keep the last readable generation intact.
    const writing = new Map();
    function updateVersion(db,id,stores,update) {
      return new Promise((resolve,reject) => {
        const tx = db.transaction(stores,'readwrite');
        const versions = tx.objectStore('versions'), prior = versions.get(id);
        let changed;
        prior.onsuccess = () => { changed = update(prior.result,versions,tx); };
        tx.oncomplete = () => resolve(changed);
        tx.onabort = () => reject(tx.error);
      });
    }
    window.hauauVideoWrite = async (scope,key,generation,mime,secret,bytes,retained) => {
      const slot = JSON.stringify([scope,key]);
      let ticket, release;
      try {
        if (!sameViewer(scope) || !mime.startsWith('video/') || !generation || !bytes?.byteLength) return;
        if (retained) {
          if (writing.has(slot) || !retained.current()) return;
        } else {
          ticket = crypto.randomUUID();
          writing.set(slot,ticket);
        }
        const current = () => sameViewer(scope) && (retained
          ? !writing.has(slot) && retained.current()
          : writing.get(slot) === ticket);
        const [db,id,secretKey] = await Promise.all([openVideos(),videoSlot(scope,key),videoSecret(secret,'encrypt')]);
        if (!db || !current()) return;
        if (!retained) {
          const reserved = await updateVersion(db,id,'versions',(row,versions) => {
            if (!current()) return false;
            versions.put({...row,pending:ticket},id);
            return true;
          });
          if (!reserved) return;
          release = () => updateVersion(db,id,'versions',(row,versions) => {
            if (row?.pending !== ticket) return;
            delete row.pending;
            if (row.generation) versions.put(row,id);
            else versions.delete(id);
          });
          if (!current()) return;
        }
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const additionalData = encode([scope,key,generation,mime]);
        const cipher = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},secretKey,bytes);
        if (!current()) return;
        const committed = await updateVersion(db,id,['versions','videos'],(row,versions,tx) => {
          if (!current()) return false;
          if (retained) {
            if ((row?.generation ?? '') !== retained.previous) return false;
          } else if (row?.pending !== ticket) return false;
          // A RAM copy cannot cancel a concurrent full write in another tab.
          const next = {generation,written:Date.now(),size:cipher.byteLength};
          if (retained && row?.pending) next.pending = row.pending;
          versions.put(next,id);
          tx.objectStore('videos').put({iv,cipher},id);
          return true;
        });
        if (committed) release = null;
      } catch (_) { /* Optional cache. Quota errors leave the last transaction intact. */ }
      finally {
        if (ticket && writing.get(slot) === ticket) writing.delete(slot);
        if (release) await release().catch(() => {});
      }
    };
    function spare(scope,create) {
      if (!sameViewer(scope)) return null;
      let entry = entries().find(item => item.scope === scope);
      if (!entry && !create) return null;
      if (!entry) {
        entry = {scope,name:crypto.randomUUID(),protocol};
        keepSpare(entry);
      }
      if (!sparePorts.has(scope)) sparePorts.set(scope,parkedPort(entry));
      return sparePorts.get(scope);
    }
    function detach(pagehide = false) {
      if (!active) return;
      const {port} = active;
      let rail = active.rail;
      if (!active.blockedRail && !active.stopped && !active.writingHeart && window.hauauReadPrivateFeedMarks) {
        const [project,uid,login,id,version] = JSON.parse(active.scope);
        const account = JSON.stringify({project,uid,login});
        if (window.hauauAvatarViewer?.() === account) {
          try {
            const values = window.hauauReadPrivateFeedMarks(account,id,version);
            if (values) rail = {...rail,...JSON.parse(values)};
          } catch (_) { /* Flutter may have already detached its reader. */ }
        }
      }
      if (!pagehide) forgetVideo();
      else if (active.offer) {
        clearTimeout(active.offer.timer);
        active.offer.channel.close();
      }
      port.postMessage({end:true,rail,pagehide});
      port.close();
      active = null;
    }
    function clear() {
      playing = null;
      if (active) forgetNeighbor(active.scope);
      const cancelResume = active?.cancelResume;
      if (active) {
        active.blockedRail = true;
        active.rail = null;
        window.hauauPrivateGalleryStart?.dropVideo?.(active.scope);
      }
      active?.port.postMessage({clear:true});
      detach();
      try { sessionStorage.removeItem(marker); } catch (_) {}
      // The discarded port can no longer answer. Release this card's paint
      // fence so its normal foreground access check can take over.
      cancelResume?.();
    }
    function connect(scope, returning = false) {
      const [project,uid,login] = JSON.parse(scope);
      const current = window.hauauAvatarViewer?.();
      const viewer = JSON.parse((current ?? (returning ? localStorage.getItem('hauau.profile.login.'+project) : null)) || 'null');
      const guest = uid === null && login === null;
      if (guest) {
        // Guest blobs can be reused only after the foreground callable confirms
        // the password version and file generation. Never paint them on startup.
        if (returning || viewer || (binding && binding.options.projectId !== project)) return null;
      } else if (!viewer || viewer.project !== project || viewer.uid !== uid || viewer.login !== login ||
          (binding && binding.options.projectId !== project)) return null;
      if (active?.scope === scope) return active.port;
      const parked = entries().find(item => item.scope === scope);
      if (parked) {
        sessionStorage.setItem(windowKey,JSON.stringify(entries().filter(item => item.scope !== scope)));
      }
      const last = JSON.parse(sessionStorage.getItem(marker) || 'null');
      if (active && last?.scope === active.scope && sameViewer(active.scope) && sameViewer(scope)) {
        keepSpare(last);
        window.hauauPrivateGalleryStart?.dropVideo?.(active.scope);
        detach();
      } else if (active) clear();
      const previous = last?.scope === scope ? last : parked;
      // GO LIVE 0.1 wrote the worker name and scope before markers had a
      // protocol field. Reconnect to its media rather than opening an empty cache.
      const priorProtocol = previous?.protocol ?? 2;
      const reuse = previous?.scope === scope && typeof previous.name === 'string' &&
        Number.isInteger(priorProtocol) && priorProtocol >= (guest ? 4 : 2) && priorProtocol <= protocol;
      const upgrading = reuse && priorProtocol < protocol;
      const name = upgrading ? previous.name+'.v'+protocol : reuse ? previous.name : crypto.randomUUID();
      const worker = new SharedWorker(script,{name,extendedLifetime:true});
      worker.onerror = () => { if (active?.worker === worker) clear(); };
      worker.port.onmessageerror = worker.onerror;
      const legacy = upgrading ? {name:previous.name,protocol:priorProtocol} : reuse && previous.legacy;
      if (legacy && typeof legacy.name === 'string' && Number.isInteger(legacy.protocol) &&
          legacy.protocol >= (guest ? 4 : 2) && legacy.protocol < protocol) {
        const oldPort = (version,workerName) => new SharedWorker(
          scriptFor(version),
          {name:workerName,extendedLifetime:true}).port;
        const ports = [oldPort(legacy.protocol,legacy.name)];
        if (legacy.protocol === 3 || legacy.protocol === 2 && binding) ports.push(oldPort(6,legacy.name+'.rail'));
        // Only the current worker may publish a grant. Older workers serve existing local
        // blobs over this private port; their authorization code is never run.
        worker.port.postMessage({legacy:true},ports);
      }
      sparePorts.get(scope)?.close();
      sparePorts.delete(scope);
      active = {scope,worker,port:worker.port,rail:null};
      if (!guest && binding?.options.projectId === project) worker.port.postMessage({prepare:{scope,options:binding.options,sdk:binding.sdk}});
      sessionStorage.setItem(marker,JSON.stringify({...((reuse && previous) || {}),name,scope,protocol,...(legacy&&{legacy})}));
      window.dispatchEvent?.(new Event('hauau-private-gallery-connected'));
      return worker.port;
    }
    window.hauauPrivateGalleryFile = async (scope,key,generation,mime,bytes,existingOnly = false,previewOnly = false,preload = false) => {
      try {
        // An early cache lookup must not race the in-flight reload transfer.
        // Share its existing deadline and recheck invalidation before opening a port.
        const pending = receiving;
        if (existingOnly && !bytes && !videos.has(scope) && pending?.known.has(scope) && sameViewer(scope)) {
          await pending.ready;
          if (!pending.known.has(scope) || !sameViewer(scope)) return '';
        }
        const foreground = (active?.scope ?? JSON.parse(sessionStorage.getItem(marker) || 'null')?.scope) === scope;
        if (existingOnly && !foreground && !entries().some(item => item.scope === scope)) return '';
        const port = preload && !foreground ? spare(scope,!!bytes) : connect(scope);
        if (!port) return '';
        const retain = safariHome && sameViewer(scope);
        const candidate = retain && existingOnly && !bytes && videos.get(scope);
        const neighbor = candidate?.key === key ? candidate : undefined;
        return await new Promise(resolve => {
          const channel = new MessageChannel();
          const finish = file => {
            channel.port1.close();
            if (!file || !(active?.port === port || sparePorts.get(scope) === port && sameViewer(scope))) return resolve('');
            if (retain && file.blob && sameViewer(scope)) {
              retainVideo({scope,key,generation:file.generation,blob:file.blob});
              delete file.blob;
            }
            resolve(JSON.stringify(file));
          };
          const timeout = setTimeout(() => finish(null),500);
          channel.port1.onmessage = e => { clearTimeout(timeout); finish(e.data); };
          port.postMessage({key,generation,mime,bytes,previewOnly,...(retain && {retain,neighbor})},[channel.port2]);
        });
      } catch (_) { return ''; }
    };
    window.hauauClearPrivateGallery = scope => {
      forgetNeighbor(scope);
      if (active?.scope === scope) clear(); else forgetSpare(scope);
    };
    window.hauauPrivateGalleryConnection = {
      owns(scope) { return active?.scope === scope; },
      warmOwner(scope) {
        if (active?.scope !== scope || active.warmed) return;
        const [project,uid,login] = JSON.parse(scope);
        if (!uid || !Number.isSafeInteger(login) || binding?.options.projectId !== project ||
            window.hauauAvatarViewer?.() !== JSON.stringify({project,uid,login})) return;
        active.warmed = true;
        active.port.postMessage({warmOwner:true});
      },
      trackHome(scope,key,generation,ownerHint) {
        if (active?.scope !== scope || !sameViewer(scope)) return;
        const identity = JSON.stringify([key,generation,ownerHint]);
        if (active.homeFile === identity) return;
        forgetVideo();
        active.homeFile = identity;
        const trackHome = {key,generation,ownerHint};
        // Safari can claim the document after the first frame. Keep the
        // authorized file offer on this tab's existing channel even then.
        // parkVideo checks the actual controller and viewer at navigation.
        if (safariHome && navigator.serviceWorker) {
          const {port1,port2} = new MessageChannel();
          const offer = active.offer = {channel:port1,identity:JSON.stringify([scope,key,generation])};
          port1.onmessage = ({data}) => {
            if (active?.offer !== offer) return;
            if (!data?.blob) { forgetNeighbor(scope); return forgetVideo(); }
            offer.blob = data.blob;
            offer.ownerPath = ownerHint ? data.ownerPath : null;
          };
          active.port.postMessage({trackHome:{...trackHome,offer:true}},[port2]);
        } else active.port.postMessage({trackHome});
      },
      leaveHome(scope) {
        if (active?.scope !== scope) return;
        forgetVideo();
        active.homeFile = null;
        active.port.postMessage({leaveHome:true});
      },
      presentRail(id,account,value) {
        if (!active || active.stopped || !account || window.hauauAvatarViewer?.() !== account) return value;
        const [project,uid,login,avatar] = JSON.parse(active.scope);
        if (avatar !== id || JSON.stringify({project,uid,login}) !== account) return value;
        const live = JSON.parse(value);
        if (!live.privateVisitor || !live.signedIn || live.panel) return value;
        if (live.readError) { active.blockedRail = true; active.rail = active.liveRail = null; return value; }
        active.blockedRail = false;
        active.writingHeart = typeof live.pendingHeart === 'boolean';
        const rail = active.rail ??= {};
        const confirmed = active.liveRail ??= {};
        if (active.writingHeart) { delete rail.liked; delete confirmed.liked; }
        const hearts = live.swipeCounts?.hearts ?? live.hearts;
        const comments = live.swipeCounts?.comments ?? live.count;
        if (Number.isFinite(hearts)) confirmed.hearts = rail.hearts = hearts;
        if (Number.isFinite(comments)) confirmed.count = rail.count = comments;
        if (!active.writingHeart && live.heartConfirmed && typeof live.liked === 'boolean') {
          confirmed.liked = rail.liked = live.liked;
        }
        if (!active.writingHeart && !live.heartConfirmed && typeof rail.liked === 'boolean') {
          live.liked = rail.liked;
          live.heartKnown = true;
        }
        if (live.previewOnly && (Number.isFinite(rail.hearts) || Number.isFinite(rail.count))) {
          live.swipeCounts = {hearts:rail.hearts,comments:rail.count};
        }
        return JSON.stringify(live);
      },
      resume(scope, name, key, generation, receive, neighbor = false, ownerHint = false, home = false) {
        const previous = JSON.parse(sessionStorage.getItem(marker) || 'null');
        if (previous?.scope !== scope || (previous.name !== name && previous.legacy?.name !== name)) return false;
        // Keep the worker handle so a different private card can park it
        // before the foreground reader asks for this neighbor.
        const port = connect(scope,true);
        if (!port) return false;
        // Public Home can still have a hint for the last private card.
        // An empty replacement worker would answer that speculative resume
        // with stop, discarding the video arriving from the service worker.
        // Let the regular file read use it for the fresh knownGeneration check.
        if (safariHome && neighbor && !home && window.memberHomeLogin?.() && !window.privateHomeAvatar?.() &&
            (receiving?.known.has(scope) || videos.has(scope))) return false;
        const channel = home && takeVideo(scope,key,generation);
        active.transferring = !!channel;
        active.cancelResume = () => receive({stop:true});
        port.onmessage = ({data}) => {
          if (active?.port !== port) return;
          if (data.homeWaiting) { receive(data); return; }
          active.stopped = !!data.stop || !data.profile;
          if (active.stopped) active.transferring = false;
          else if (active.transferring && sameViewer(scope)) {
            window.hauauPrivateGalleryConnection.trackHome(scope,key,generation,ownerHint);
          }
          if (active.stopped) {
            forgetNeighbor(scope);
            active.rail = active.liveRail = null;
            delete data.rail;
          } else if (!active.blockedRail && (data.rail || active.rail)) {
            // The currently mounted card may have confirmed one field while
            // this worker was revalidating the file. Keep both confirmations.
            data.rail = active.rail = {...(data.rail ?? active.rail),...active.liveRail};
            if (active.writingHeart) delete data.rail.liked;
          } else {
            delete data.rail;
          }
          receive(data);
        };
        const resume = {key,generation,neighbor,ownerHint,home,reportHomeMiss:home};
        if (channel) port.postMessage({resume:{...resume,transfer:true}},[channel]);
        else port.postMessage({resume});
        return true;
      },
      get transferring() { return !!active?.transferring; },
      end(keepHome = false) {
        if (!active) return;
        active.transferring = false;
        if (!keepHome) forgetVideo();
        active.cancelResume = null;
        active.warmed = false;
        if (!keepHome) active.homeFile = null;
        active.port.postMessage({end:true,keepHome});
      }
    };
    window.addEventListener('hauau-avatar-viewer', () => {
      for (const scope of [...videos.keys(),...(receiving?.known || [])]) {
        if (scope && !sameViewer(scope)) forgetNeighbor(scope);
      }
      for (const entry of entries()) if (!sameViewer(entry.scope)) forgetSpare(entry.scope);
      if (!active) return;
      const viewer = JSON.parse(window.hauauAvatarViewer?.() || 'null');
      const [project,uid,login] = JSON.parse(active.scope);
      if (!viewer && uid === null && login === null) return;
      if (!viewer || project !== viewer.project || uid !== viewer.uid || login !== viewer.login) clear();
    });
    function checkpoint() {
      if (!playing) return;
      const {key,url,generation} = playing;
      const video = [...document.querySelectorAll('video')].find(v => v.currentSrc === url || v.src === url);
      if (video?.readyState >= 2 && Number.isFinite(video.currentTime)) {
        try { sessionStorage.setItem(key,JSON.stringify([generation,Math.round(video.currentTime*1000),!video.paused])); } catch (_) {}
      }
    }
    window.hauauBindGalleryVideo = (key,url,generation) => {
      if (url) playing = {key,url,generation};
      else if (playing?.key === key) { checkpoint(); playing = null; }
    };
    window.addEventListener('pagehide',event => {
      if (safariHome) {
        if (event.persisted && active?.offer) cancelTicket(active.offer);
        else parkVideo(event);
        if (event.persisted) cancelNeighbors();
        else {
          parkNeighbors(event);
          if (parkedNeighbors) clearTimeout(parkedNeighbors.timer);
        }
      }
      checkpoint();
      detach(true);
      for (const port of sparePorts.values()) port.close();
      sparePorts.clear();
    });
  })();
}
