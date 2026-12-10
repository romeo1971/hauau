// Private visitor media stay in memory. The caller must revalidate the grant
// and the Storage generation before displaying a retained blob.
if (typeof document === 'undefined') {
  const files = new Map();
  let bytes = 0;
  function drop(key) {
    const file = files.get(key);
    if (!file) return;
    URL.revokeObjectURL(file.url);
    bytes -= file.size;
    files.delete(key);
  }
  self.onconnect = ({ports:[port]}) => {
    let guard;
    port.onmessage = ({data, ports:[reply]}) => {
      if (data.prepare) {
        try {
          if (!self.hauauGalleryAuthorization) importScripts('private-gallery-authorization.js');
          guard = self.hauauGalleryAuthorization(data.prepare);
        } catch (_) { guard = null; }
        return;
      }
      if (data.resume) {
        const {key,generation} = data.resume, file = files.get(key);
        if (!guard || !file || file.generation !== generation) return port.postMessage({stop:true});
        guard.resume(key,generation,profile => {
          if (files.get(key) !== file || !profile) return port.postMessage({stop:true});
          port.postMessage({profile,url:file.url});
        });
        return;
      }
      if (data.end) { guard?.end(); return; }
      if (data.clear) {
        guard?.end();
        for (const key of files.keys()) drop(key);
        return;
      }
      let file = files.get(data.key);
      if (data.bytes && file?.generation !== data.generation) {
        drop(data.key);
        const blob = new Blob([data.bytes], {type:data.mime});
        const limit = 50 * 1024 * 1024;
        if (blob.size > limit) { reply.postMessage(null); return; }
        while (bytes + blob.size > limit) drop(files.keys().next().value);
        file = {url:URL.createObjectURL(blob), size:blob.size, generation:data.generation};
        bytes += blob.size;
      }
      if (file) { files.delete(data.key); files.set(data.key,file); }
      reply.postMessage(file ? {url:file.url,generation:file.generation} : null);
    };
  };
} else {
  (() => {
    const script = new URL('private-gallery-cache.js?v=2',document.baseURI).href;
    const binding = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null');
    const marker = 'hauau.privateGallery.connection.v1';
    let active, playing;
    const detach = () => { active?.port.postMessage({end:true}); active?.port.close(); active = null; };
    function clear() {
      playing = null;
      if (active) window.hauauPrivateGalleryStart?.dropVideo?.(active.scope);
      active?.port.postMessage({clear:true});
      detach();
      try { sessionStorage.removeItem(marker); } catch (_) {}
    }
    function connect(scope, returning = false) {
      const [project,uid,login] = JSON.parse(scope);
      const current = window.hauauAvatarViewer?.();
      const viewer = JSON.parse(current ?? (returning ? localStorage.getItem('hauau.profile.login.'+project) : null));
      if (!viewer || viewer.project !== project || viewer.uid !== uid || viewer.login !== login) return null;
      if (active?.scope === scope) return active.port;
      if (active) clear();
      const previous = JSON.parse(sessionStorage.getItem(marker) || 'null');
      const name = previous?.scope === scope ? previous.name : crypto.randomUUID();
      const worker = new SharedWorker(script,{name,extendedLifetime:true});
      worker.onerror = () => { if (active?.worker === worker) clear(); };
      active = {scope,worker,port:worker.port};
      if (binding?.options.projectId === project) worker.port.postMessage({prepare:{scope,options:binding.options,sdk:binding.sdk}});
      sessionStorage.setItem(marker,JSON.stringify({name,scope}));
      return worker.port;
    }
    window.hauauPrivateGalleryFile = async (scope,key,generation,mime,bytes,existingOnly = false) => {
      try {
        if (existingOnly && (active?.scope ?? JSON.parse(sessionStorage.getItem(marker) || 'null')?.scope) !== scope) return '';
        const port = connect(scope);
        if (!port) return '';
        return await new Promise(resolve => {
          const channel = new MessageChannel();
          const finish = file => {
            channel.port1.close();
            resolve(active?.port === port && file ? JSON.stringify(file) : '');
          };
          const timeout = setTimeout(() => finish(null),500);
          channel.port1.onmessage = e => { clearTimeout(timeout); finish(e.data); };
          port.postMessage({key,generation,mime,bytes},[channel.port2]);
        });
      } catch (_) { return ''; }
    };
    window.hauauClearPrivateGallery = scope => { if (active?.scope === scope) clear(); };
    window.hauauPrivateGalleryConnection = {
      owns(scope) { return active?.scope === scope; },
      resume(scope, name, key, generation, receive) {
        const previous = JSON.parse(sessionStorage.getItem(marker) || 'null');
        if (previous?.scope !== scope || previous.name !== name) return false;
        const port = connect(scope,true);
        if (!port) return false;
        port.onmessage = ({data}) => { if (active?.port === port) receive(data); };
        port.postMessage({resume:{key,generation}});
        return true;
      },
      end() { active?.port.postMessage({end:true}); }
    };
    window.addEventListener('hauau-avatar-viewer', () => {
      if (!active) return;
      const viewer = JSON.parse(window.hauauAvatarViewer?.() || 'null');
      const [project,uid,login] = JSON.parse(active.scope);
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
    window.addEventListener('pagehide',() => { checkpoint(); detach(); });
  })();
}
