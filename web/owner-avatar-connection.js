// The worker owns the one live avatar query. Only a validated direct reload
// carries its random name into the next document. No credentials cross ports.
(() => {
  let active, failed;
  const sameBinding = (a, b) => a.build === b.build && a.sdk === b.sdk &&
    a.options.appId === b.options.appId && a.options.projectId === b.options.projectId;
  function connect(binding, scope, name) {
    if (active) return active;
    if (typeof SharedWorker !== 'function' || !/^\d+\.\d+\.\d+$/.test(binding.sdk)) return null;
    try {
      name ??= crypto.randomUUID();
      const url = new URL('owner-avatar-worker.js', document.baseURI);
      url.searchParams.set('sdk', binding.sdk);
      url.searchParams.set('build', binding.build);
      const worker = new SharedWorker(url, {name, extendedLifetime: true});
      const port = worker.port;
      const readers = new Set();
      const entry = {binding, scope, name, readers, close, subscribe, latest: undefined};
      function subscribe(owner) {
        entry.scope = owner;
        port.postMessage({options: binding.options, uid: owner.uid, login: owner.login});
      }
      active = entry;
      // A blocked worker script or unavailable IndexedDB must not strand a reader.
      const startup = setTimeout(() => close('fallback'), 3500);
      function close(reason, retainFavorites = false) {
        if (active !== entry) return;
        active = null;
        clearTimeout(startup);
        port.postMessage(retainFavorites ? 'retainFavorites' : 'stop');
        port.close();
        if (reason && !readers.size) failed = {scope:entry.scope, binding, reason};
        if (reason) for (const reader of readers) reader(reason);
        readers.clear();
        entry.latest = undefined;
      }
      worker.onerror = port.onmessageerror = () => close('fallback');
      port.onmessage = ({data}) => {
        if (active !== entry) return;
        if (data === 'listening') { clearTimeout(startup); return; }
        if (data === 'fallback' || data?.error) { close(data); return; }
        entry.latest = data;
        for (const reader of readers) reader(data);
      };
      if (scope) subscribe(scope);
      else port.postMessage({options: binding.options, warm: true});
      return entry;
    } catch (_) { return null; }
  }
  function matches(entry, scope) {
    return entry?.scope && entry.scope.project === scope.project && entry.scope.uid === scope.uid &&
      entry.scope.login === scope.login;
  }
  window.hauauAvatarConnection = {
    suspend(restoring, retainFavorites = false) {
      if (!active) return;
      const readers = [...active.readers];
      active.close(null,!restoring && retainFavorites);
      if (restoring && readers.length) window.addEventListener('pageshow', () => {
        for (const reader of readers) reader('fallback');
      }, {once: true});
    },
    discardPrepared() { if (active && !active.readers.size) active.close(); },
    name(scope) { return matches(active, scope) ? active.name : undefined; },
    rows(scope) { return matches(active, scope) ? active.latest?.rows : undefined; },
    warm(binding) { if (!active && !failed) connect(binding, null); },
    prepare(binding, scope, name) {
      if (failed && matches(failed, scope) && sameBinding(failed.binding, binding)) return;
      if (active && sameBinding(active.binding, binding)) {
        if (matches(active, scope)) return;
        if (!active.scope && (!name || active.name === name)) return active.subscribe(scope);
      }
      if (active?.readers.size) return;
      active?.close();
      if (!name || (typeof name === 'string' && /^[0-9a-f-]{36}$/.test(name))) {
        connect(binding, scope, name);
      }
    },
    listen(binding, scope, callback) {
      if (failed) {
        const previous = failed;
        failed = null;
        if (matches(previous, scope) && sameBinding(previous.binding, binding)) {
          if (!previous.reason.error) return null;
          callback('error', previous.reason.error);
          return () => {};
        }
      }
      if (active && !active.scope && sameBinding(active.binding, binding)) active.subscribe(scope);
      if (active && (!matches(active, scope) || !sameBinding(active.binding, binding))) {
        active.close('fallback');
      }
      const entry = active || connect(binding, scope);
      if (!entry) return null;
      function send(data) {
        if (data === 'fallback') callback('fallback', '');
        else if (data?.error) callback('error', data.error);
        else if (data === null) callback('pending', '');
        else callback('rows', data.rows);
      }
      entry.readers.add(send);
      if (entry.latest !== undefined) send(entry.latest);
      return () => {
        entry.readers.delete(send);
        if (!entry.readers.size) entry.close();
      };
    }
  };
})();
