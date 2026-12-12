// The public directory revision identifies the media edition across app builds.
const avatarPlayback = (() => {
  const lifetime = 48 * 60 * 60 * 1000;
  function login(project) {
    const viewer = JSON.parse(localStorage.getItem('hauau.profile.login.' + project));
    return viewer?.project === project && viewer.member !== false && viewer.uid && Number.isSafeInteger(viewer.login)
      ? JSON.stringify({project, uid:viewer.uid, login:viewer.login}) : null;
  }
  const key = (project, scope, account) => 'hauau.playback.v1.' + JSON.stringify([project,scope,account]);
  function read(binding, scope, account) {
    const project = binding.options.projectId, name = key(project,scope,account);
    let expired = false;
    for (const storage of [sessionStorage, localStorage]) {
      const entry = JSON.parse(storage.getItem(name) || 'null');
      if (!entry) continue;
      if (entry.account === account && entry.until > Date.now()) return entry;
      expired = true;
      storage.removeItem(name);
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
      if (scope) {
        const build = old.slice(prefix.length+1,-scope.length-1);
        const worker = sessionStorage.getItem(old+'.tab'+(scope === '/home' ? '.'+account : ''));
        if (/^release-\d+$/.test(build) && worker) {
          sessionStorage.setItem(name+'.upgradeWorker',JSON.stringify({build,worker}));
        }
      }
      if (scope) sessionStorage.removeItem(old);
      write(project,scope,account,saved);
      return saved;
    }
    if (scope && previous?.id === scope && previous?.media?.account === account && !previous.migrated) {
      write(project,scope,account,previous);
      localStorage.setItem('hauau.publicAvatar.last.'+project, JSON.stringify({...previous, migrated:true}));
      return previous;
    }
  }
  function write(project, scope, account, value) {
    const name = key(project,scope,account);
    const data = {...value, account, until:Date.now()+lifetime};
    sessionStorage.setItem(name,JSON.stringify(data));
    // A captured frame can help an in-tab navigation. Persist only playback data.
    localStorage.setItem(name,JSON.stringify({...data, media:data.media && {...data.media,frame:undefined}}));
  }
  return {login,key,read,write,lifetime};
})();
