// Private visitor media stay in memory. The caller must revalidate the grant
// and the Storage generation before displaying a retained blob.
if (typeof document === 'undefined') {
  const files = new Map();
  const imports = new Map();
  let legacy, legacyRail, lastGuard;
  let rail = null;
  // This worker belongs to one tab and one gallery scope. Keep the visible
  // Home file's live authorization across the document's pagehide/connect pair.
  let home;
  function closeHome() {
    if (!home) return;
    const previous = home;
    home = null;
    clearTimeout(previous.expiry);
    previous.check?.end();
    previous.guard.end();
    previous.receive?.(null);
  }
  function followHome(config,port,key,generation,ownerHint,receive) {
    if (!config || !generation || (receive && files.get(key)?.generation !== generation)) return false;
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
      if (!profile || (entry.receive && files.get(key)?.generation !== generation)) return closeHome();
      entry.profile = profile;
      entry.sourceRevision = sourceRevision;
      entry.receive?.(profile,sourceRevision);
    },true,ownerHint,true);
    return true;
  }
  let bytes = 0, cacheRevision = 0;
  function confirmHomeFile(entry,config,ownerHint) {
    if (entry.check) return;
    const check = entry.check = self.hauauGalleryAuthorization(config);
    check.resume(entry.key,entry.generation,(profile,sourceRevision) => {
      if (home !== entry) return;
      if (!profile || sourceRevision !== entry.sourceRevision) return closeHome();
      entry.guard.end();
      entry.guard = check;
      entry.check = null;
      entry.profile = profile;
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
    const file = {url:URL.createObjectURL(blob),size:blob.size,generation,mime,previewOnly};
    bytes += blob.size;
    files.set(key,file);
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
          if (!self.hauauGalleryAuthorization) importScripts('private-gallery-authorization.js?v=8');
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
        return;
      }
      if (data.resume) {
        const {key,generation} = data.resume, file = files.get(key);
        const turn = ++request;
        const contentRevision = cacheRevision;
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
        for (const previous of new Set([legacy,legacyRail])) {
          previous?.postMessage({clear:true});
          previous?.close();
        }
        legacy = legacyRail = null;
        imports.clear();
        return;
      }
      let file = files.get(data.key);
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
      reply.postMessage(file && (!file.previewOnly || data.previewOnly) ? {url:file.url,generation:file.generation,mime:file.mime} : null);
    };
  };
} else {
  (() => {
    const protocol = 11;
    const scriptFor = version => new URL('private-gallery-cache.js?v='+version,document.baseURI).href;
    const script = scriptFor(protocol);
    const parkedPort = entry => new SharedWorker(scriptFor(entry.protocol ?? 2),{name:entry.name,extendedLifetime:true}).port;
    const binding = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null');
    const marker = 'hauau.privateGallery.connection.v1';
    let active, playing;
    // Keep only tab-local worker handles. Private file bytes stay in worker memory.
    const windowKey = 'hauau.privateGallery.window.v1';
    const sparePorts = new Map();
    function entries() {
      const value = JSON.parse(sessionStorage.getItem(windowKey) || '[]');
      return Array.isArray(value) ? value : [];
    }
    function discard(entry) {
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
      port.postMessage({end:true,rail,pagehide});
      port.close();
      active = null;
    }
    function clear() {
      playing = null;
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
        const foreground = (active?.scope ?? JSON.parse(sessionStorage.getItem(marker) || 'null')?.scope) === scope;
        if (existingOnly && !foreground && !entries().some(item => item.scope === scope)) return '';
        const port = preload && !foreground ? spare(scope,!!bytes) : connect(scope);
        if (!port) return '';
        return await new Promise(resolve => {
          const channel = new MessageChannel();
          const finish = file => {
            channel.port1.close();
            resolve((active?.port === port || sparePorts.get(scope) === port && sameViewer(scope)) && file ? JSON.stringify(file) : '');
          };
          const timeout = setTimeout(() => finish(null),500);
          channel.port1.onmessage = e => { clearTimeout(timeout); finish(e.data); };
          port.postMessage({key,generation,mime,bytes,previewOnly},[channel.port2]);
        });
      } catch (_) { return ''; }
    };
    window.hauauClearPrivateGallery = scope => { if (active?.scope === scope) clear(); else forgetSpare(scope); };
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
        active.homeFile = identity;
        active.port.postMessage({trackHome:{key,generation,ownerHint}});
      },
      leaveHome(scope) {
        if (active?.scope !== scope) return;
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
        const port = connect(scope,true);
        if (!port) return false;
        active.cancelResume = () => receive({stop:true});
        port.onmessage = ({data}) => {
          if (active?.port !== port) return;
          if (data.homeWaiting) { receive(data); return; }
          active.stopped = !!data.stop || !data.profile;
          if (active.stopped) {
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
        port.postMessage({resume:{key,generation,neighbor,ownerHint,home,reportHomeMiss:home}});
        return true;
      },
      end(keepHome = false) {
        if (!active) return;
        active.cancelResume = null;
        active.warmed = false;
        if (!keepHome) active.homeFile = null;
        active.port.postMessage({end:true,keepHome});
      }
    };
    window.addEventListener('hauau-avatar-viewer', () => {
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
    window.addEventListener('pagehide',() => { checkpoint(); detach(true); for (const port of sparePorts.values()) port.close(); sparePorts.clear(); });
  })();
}
