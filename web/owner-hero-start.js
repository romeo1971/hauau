// Only the live owner document can authorize a private hero on reload.
// The tab checkpoint contains a fingerprint and playback time, never a media URL.
(() => {
  const config = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null');
  if (!config || typeof SharedWorker !== 'function') return;
  const key = 'hauau.ownerHero.reload.v1';
  const workerVersion = config.ownerFeedWorker || config.build;
  const workerBinding = config.sdk + '/' + workerVersion;
  const viewer = () => {
    try { return JSON.parse(window.hauauAvatarViewer?.() || 'null'); } catch (_) { return null; }
  };
  const same = (a,b) => !!a && !!b && a.project === b.project && a.uid === b.uid && a.login === b.login;
  // The worker has its own live Firebase Auth observer. A direct reload may
  // use its confirmed row while the replacement document initializes Firebase.
  function currentOwner(owner) {
    if (window.hauauAvatarViewer?.() !== undefined) return same(owner,viewer());
    if (!same(saved,owner)) return false;
    try {
      const marker = JSON.parse(localStorage.getItem('hauau.profile.login.' + owner.project));
      return marker?.member === true && same(owner,marker);
    } catch (_) { return false; }
  }
  function route() {
    const [path, query] = location.hash.split('?');
    if (!path.startsWith('#/feed/') || new URLSearchParams(query).get('view') !== 'owner') return '';
    try { const id = decodeURIComponent(path.slice(7)); return id.includes('/') ? '' : id; } catch (_) { return ''; }
  }
  const allowed = () => navigator.onLine && (!['hauau.de','www.hauau.de'].includes(location.hostname) ||
    localStorage.getItem('flutter.web_password_verified') === 'true');
  function fingerprint(url) {
    let value = 2166136261;
    for (let i=0; i<url.length; i++) value = Math.imul(value ^ url.charCodeAt(i), 16777619);
    return url.length + '/' + (value >>> 0);
  }
  // Firestore maps have no field order. Two workers can serialize the same
  // verified document differently. Arrays retain their order.
  function rowFingerprint(rows) {
    const sorted = JSON.stringify(JSON.parse(rows), (_, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map(key => [key,value[key]])) : value);
    return fingerprint(sorted);
  }
  function controlCheckpoint(e) {
    if (!e.rail || !e.rowKey) return null;
    const {hearts,count,visible,favoriteSelected} = e.rail;
    return {row:e.rowKey,ordered:true,value:{hearts,count,visible,favoriteSelected}};
  }
  let shell, controls, events, pendingAction, storageFrame;
  let saved, entry, cover, openingUrl, photoRequest, objectUrl, presented, adopted = false;
  try {
    const previous = JSON.parse(sessionStorage.getItem(key));
    sessionStorage.removeItem(key);
    if (previous?.id && previous.id === route() && /^release-\d+$/.test(previous.build) &&
        previous.project === config.options.projectId && /^[a-f0-9-]{36}$/.test(previous.name) &&
        performance.getEntriesByType('navigation')[0]?.type === 'reload' &&
        Date.now() >= previous.at && Date.now()-previous.at < 5000 && allowed()) saved = previous;
  } catch (_) {}
  function hide(keepNavigation = false) {
    photoRequest?.abort();
    photoRequest = null;
    events?.abort();
    events = controls = null;
    if (shell) {
      shell.remove();
      shell = null;
      const nav = document.querySelector('.hauau-start-nav');
      if (nav && !keepNavigation && !nav.hasAttribute('data-live')) nav.hidden = true;
    }
    pendingAction = null;
    cover?.remove();
    cover = null;
    openingUrl = null;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }
  function finish(keepNavigation = false) {
    hide(keepNavigation);
    storageFrame = null;
    if (entry) entry.choice = null;
    saved = null;
    window.hauauHeroMedia?.reveal();
  }
  function close(detach = false) {
    const e = entry;
    if (!e) return;
    entry = null;
    if (!detach) releasePlayer(e);
    if (e.source) window.hauauHeroMedia?.watch(e.name,null);
    clearTimeout(e.watchdog);
    e.port.postMessage(detach ? 'detach' : 'stop');
    e.port.close();
    if (!detach) { presented = null; finish(); e.read?.('pending',''); e.read?.('fallback',''); }
  }
  function releasePlayer(e) {
    const video = e.player;
    if (!video) return;
    e.player = null;
    video.onloadedmetadata = video.onloadeddata = video.onplaying = video.onseeked = video.onerror = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
  }
  function prepareVideo(e,url) {
    if (!e.player) {
      const video = e.player = document.createElement('video');
      video.dataset.source = url;
      video.dataset.feedReload = 'true';
      e.port.postMessage({posterFor:url});
      video.defaultMuted = video.muted = video.loop = video.playsInline = true;
      video.preload = 'auto';
      const position = saved.video === fingerprint(url) ? saved : saved.pausedClip;
      const seconds = position?.video === fingerprint(url) ? homePlaybackSeconds(position) : 0;
      const source = new URL(e.clipSource || url);
      if (seconds > 0) source.hash = 't=' + seconds;
      video.onloadedmetadata = () => {
        if (seconds > 0 && seconds < video.duration && Math.abs(video.currentTime-seconds) > .035) {
          video.currentTime = seconds;
        }
      };
      video.onloadeddata = video.onplaying = video.onseeked = () => {
        if (saved && entry === e && e.player === video) updateCover(e);
      };
      video.onerror = () => {
        if (video.src.startsWith('blob:')) {
          const retry = new URL(url);
          retry.hash = source.hash;
          video.src = retry.href;
        } else {
          releasePlayer(e);
          if (shell?.dataset.mediaChoice === 'video' || e.photos === false) finish();
        }
      };
      video.src = source.href;
    }
    return e.player;
  }
  function updateCover(e) {
    if (!saved || entry !== e) return;
    if (!currentOwner(e.owner) || route() !== e.id || !allowed()) return close();
    if (!e.rows || e.photos === undefined) { hide(); return; }
    const row = JSON.parse(e.rows)[0];
    if (!row || row.userId !== e.owner.uid || row.deleting || row.isPublic === true) return finish();
    if (saved.storageRow) {
      // The private reader supplies the verified file. The owner worker
      // supplies the current profile, selected mode and confirmed controls.
      if (saved.storageRow !== e.rowKey) return finish();
      if (saved.choice === 'photos' || saved.choice === 'video') {
        e.storageChoice = {row:e.rowKey, action:saved.choice};
        e.writeChoice = saved.choice;
        delete saved.choice;
      }
      const photos = e.writeChoice ? e.writeChoice === 'photos' : e.photos;
      if (storageFrame && photos !== storageFrame.video && (e.rail || storageFrame.rail)) {
        showFeed(e, row, storageFrame.element, storageFrame.video);
      } else if (shell) hide();
      return;
    }
    // A click in the previous start surface can precede Flutter's preference
    // write. Replay it only against this live owner's matching video source.
    if (saved.choice && e.source && saved.choiceSource === fingerprint(e.source) &&
        (saved.choice === 'photos' || saved.choice === 'video')) {
      pendingAction = e.choice = saved.choice;
      delete saved.choice;
    }
    const choice = shell?.dataset.mediaChoice || e.choice;
    if ((choice ? choice === 'video' : !e.photos) && row.training?.heroVideoUrl?.trim()) {
      if (!e.source || (choice !== 'video' && saved.video !== fingerprint(e.source))) return finish();
      const player = prepareVideo(e,e.source);
      if (player.paused) player.play().catch(() => {});
      if (player.readyState >= 2 && !player.seeking) showFeed(e,row,player,true);
      return;
    }
    const images = Array.isArray(row.imageUrls) ? row.imageUrls : [];
    const hero = row.avatarImageUrl || images.find(Boolean);
    preparePortrait(e,hero);
    const urls = [hero, ...images.filter(url => row.imageTimeline?.explorerVisible?.[url] === true)];
    const url = urls.find(url => typeof url === 'string' && fingerprint(url) === saved.photo) ||
      (choice === 'photos' && !saved.photo && hero);
    if (!url || /^gs:/i.test(url)) return finish();
    if (url === openingUrl) {
      if (cover?.complete && cover.naturalWidth) {
        e.player?.pause();
        e.galleryPhoto = fingerprint(url);
        showFeed(e, row, cover);
      }
      return;
    }
    if (choice === 'photos') {
      e.player?.pause();
      photoRequest?.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    } else hide();
    openingUrl = url;
    const img = cover = new Image();
    img.decoding = 'sync';
    img.alt = '';
    img.onload = () => {
      if (cover !== img || entry !== e || !currentOwner(e.owner) || !allowed() || route() !== e.id) return;
      updateCover(e);
      // Prepare only the authorized current avatar, after its photo is visible.
      if (saved && e.source && !e.player) prepareVideo(e,e.source);
      const time = performance.mark('hauau-owner-hero-ready').startTime;
      if (['localhost','127.0.0.1'].includes(location.hostname)) {
        console.debug('hauau Besitzerfoto bereit (ms)',Math.round(time),'Besitz und Bildmodus bestätigt (ms)',Math.round(e.verifiedAt));
      }
    };
    img.onerror = () => { if (cover === img) finish(); };
    const request = photoRequest = new AbortController();
    fetch(url,{cache:'force-cache',signal:request.signal}).then(response => {
      if (!response.ok) throw new Error('Photo unavailable');
      return response.blob();
    }).then(blob => {
      if (cover !== img) return;
      objectUrl = URL.createObjectURL(blob);
      img.src = objectUrl;
    }).catch(() => { if (cover === img) img.src = url; });
  }
  function preparePortrait(e,url) {
    if (!url || /^gs:/i.test(url) || !window.hauauPrepareOwnerPortrait || e.portrait?.url === url) return;
    const portrait = e.portrait = {url};
    const valid = () => entry === e && e.portrait === portrait && !!e.rows && e.rows !== '[]' &&
      currentOwner(e.owner) && allowed() && route() === e.id;
    window.hauauPrepareOwnerPortrait(e.owner,e.id,url,valid).catch(() => null).then(source => {
      if (!valid()) return;
      portrait.src = source || url;
      if (saved) updateCover(e);
    });
  }
  // The confirmed owner row supplies the same feed controls as the visitor view.
  // Mount the complete surface in one turn, even if the cached image decoded in the head.
  function showFeed(e, row, media, playingVideo = false) {
    if (!window.hauauFeedControls || !document.getElementById('home-intro') ||
        !document.querySelector('.hauau-start-nav')) return;
    if (!shell) {
      shell = document.createElement('div');
      shell.id = 'home-start';
      shell.dataset.ownerAvatar = e.id;
      if (e.choice) shell.dataset.mediaChoice = e.choice;
      shell.dataset.discovery = '';
      shell.append(document.getElementById('home-intro').content.cloneNode(true));
      events = new AbortController();
      controls = window.hauauFeedControls({
        rich:true, signal:events.signal, account:() => JSON.stringify(e.owner),
        portrait(image, url) {
          const src = e.portrait?.url === url ? e.portrait.src : null;
          if (src && image.getAttribute('src') !== src) image.src = src;
          if (!src) image.removeAttribute('src');
        },
        onTool(action) {
          if (storageFrame || (action !== 'video' && action !== 'photos')) { pendingAction ??= action; return; }
          if ((pendingAction && pendingAction !== 'video' && pendingAction !== 'photos') ||
              !currentOwner(e.owner) || !allowed() || route() !== e.id || !e.source) return;
          pendingAction = shell.dataset.mediaChoice = e.choice = e.writeChoice = action;
          shell.querySelector('[data-avatar-tools]').toggleAttribute('data-photos',action === 'photos');
          updateCover(e);
        }
      });
      shell.querySelector('[data-home-menu]').onclick = () => { pendingAction ??= 'menu'; };
    }
    const panel = shell.querySelector('[data-guest-preview]');
    if (!panel.contains(media)) panel.querySelector(':scope > img, :scope > video').replaceWith(media);
    // updateCover verified this private row against the current owner.
    // Match the name and caption used by avatarAccess and the live card.
    const video = row.training?.heroVideoUrl?.trim();
    const display = {
      id:e.id, firstName:row.firstName || 'Avatar',
      nickname:row.nickname,
      shortBio:[row.shortBio,row.greetingText].map(s => typeof s === 'string' ? s.trim() : '').filter(Boolean).join('\n'),
      avatarImageUrl:row.avatarImageUrl || row.imageUrls?.find(Boolean),
      hasFeedVideo:!!video, feedVideoUrl:video
    };
    if (storageFrame?.name) {
      display.firstName = storageFrame.name;
      display.nickname = null;
    }
    const rail = {...storageFrame?.rail,...e.rail};
    window.hauauReloadCard.draw(shell,panel,display,controls,playingVideo,true,(target,avatar) =>
      controls.drawRail(target,avatar,e.id,true,{...rail,heartKnown:typeof rail.liked === 'boolean'},false));
    panel.hidden = false;
    if (shell.isConnected) return;
    document.body.append(shell);
    const shown = shell;
    controls.whenReady(() => {
      if (shell === shown && shown.isConnected) window.hauauHeroMedia?.reveal();
    });
  }
  function connect(owner, id) {
    if (!id || id !== route() || !allowed() || !owner || owner.project !== config.options.projectId ||
        !currentOwner(owner)) return null;
    if (entry?.id === id && same(entry.owner,owner)) return entry;
    if (entry) close();
    try {
      const name = same(saved,owner) && saved.id === id && saved.worker === workerBinding
        ? saved.name : crypto.randomUUID();
      const url = new URL('owner-avatar-worker.js',document.baseURI);
      url.searchParams.set('sdk',config.sdk);
      url.searchParams.set('build',workerVersion);
      const worker = new SharedWorker(url,{name,extendedLifetime:true});
      const e = entry = {id,owner:{project:owner.project,uid:owner.uid,login:owner.login},name,port:worker.port,
        controls:same(saved,owner) && saved.id === id ? saved.controls : null,
        pausedClip:same(saved,owner) && saved.id === id ? saved.pausedClip : null,
        galleryPhoto:same(saved,owner) && saved.id === id ? saved.photo : null};
      e.watchdog = setTimeout(() => { if (entry === e && e.rows === undefined) close(); }, 9000);
      worker.onerror = e.port.onmessageerror = () => { if (entry === e) close(); };
      e.port.onmessage = ({data}) => {
        if (entry !== e) return;
        if (data === 'fallback' || route() !== id || !allowed() || !currentOwner(owner)) return close();
        if (data?.posterFor) {
          if (e.source === data.posterFor && e.player?.dataset.source === e.source) e.player.poster = data.poster;
          return;
        }
        clearTimeout(e.watchdog);
        const changed = e.rows !== data.rows;
        if (changed) {
          e.controls = controlCheckpoint(e) || e.controls;
          e.rowKey = data.rows && data.rows !== '[]' ? rowFingerprint(data.rows) : null;
          e.lastRail = null;
        }
        e.rows = data.rows;
        e.photos = data.photos;
        // A mode or row reply may already be queued when Flutter reports
        // fresher counters. Keep the confirmed values for this live owner.
        if (!e.rows || e.rows === '[]' || data.rail === null ||
            (!e.lastRail && (changed || data.rail !== undefined))) e.rail = data.rail;
        if (e.rows === '[]' || data.rail === null) e.controls = null;
        if (e.controls && e.rowKey) {
          const key = e.controls.ordered ? e.rowKey : fingerprint(e.rows);
          if (e.controls.row === key) e.rail = {...e.controls.value,...e.rail};
          else e.controls = null;
        }
        if (e.pendingRail && e.rows) {
          const pending = e.pendingRail;
          delete e.pendingRail;
          if (e.rows !== '[]') window.hauauOwnerPhoto.rail(id,pending.login,pending.raw);
        }
        if (typeof data.favorite === 'boolean') e.rail = {...e.rail,favoriteSelected:data.favorite};
        e.clipSource = data.clipSource;
        const row = e.rows && JSON.parse(e.rows)[0];
        const source = row?.training?.heroVideoUrl?.trim();
        const authorized = row?.userId === owner.uid && !row.deleting && row.isPublic !== true &&
          /^https?:\/\//i.test(source) ? source : null;
        // A media preference write can briefly have no confirmed mode. Only
        // loss of the source or its authorization invalidates the live decoder.
        if (authorized !== e.source) {
          if (e.source) {
            e.pausedClip = null;
            e.choice = e.writeChoice = null;
            if (shell?.dataset.mediaChoice) finish();
          }
          releasePlayer(e);
          e.source = authorized;
        }
        const selected = e.photos === false ? authorized : null;
        if (selected !== e.watchedClip) {
          e.watchedClip = selected;
          window.hauauHeroMedia?.watch(e.name,selected,blob => {
            if (entry === e && e.watchedClip === selected) e.port.postMessage({clip:selected,blob});
          },false,true,true);
        }
        if (e.rows === null || e.rows === '[]') {
          presented = null;
          if (e.rows === '[]') e.galleryPhoto = null;
          e.portrait = null;
          e.lastRail = null;
        } else if (e.rows) {
          const row = JSON.parse(e.rows)[0];
          if (row?.userId === e.owner.uid && !row.deleting && row.isPublic !== true) {
            preparePortrait(e,row.avatarImageUrl || row.imageUrls?.find(Boolean));
          }
        }
        if (e.rows && e.photos !== undefined && !e.verifiedAt) e.verifiedAt = performance.now();
        updateCover(e);
        if (changed) e.read?.(e.rows === null ? 'pending' : 'rows',e.rows || '');
      };
      e.port.postMessage({options:config.options, ownerFeedId:id, uid:owner.uid, login:owner.login});
      return e;
    } catch (_) { finish(); return null; }
  }
  window.hauauListenOwnerFeed = (project,uid,login,id,read) => {
    const e = connect({project,uid,login},id);
    if (!e) return null;
    e.read = read;
    if (e.rows !== undefined) read(e.rows === null ? 'pending' : 'rows',e.rows || '');
    return () => { if (entry === e && e.read === read) { e.read = null; close(); } };
  };
  window.hauauOwnerPhoto = {
    usePrivateFavorite(scope) {
      if (new URLSearchParams(location.hash.split('?')[1]).get('from') === 'favorites') this.useGalleryFile(scope);
    },
    useGalleryFile(scope) {
      const [project,uid,login,id] = JSON.parse(scope);
      if (!saved || saved.id !== id || route() !== id ||
          !same(saved,{project,uid,login}) || !currentOwner(saved) || !allowed()) return;
      // The private file reader now owns this reload. Keep the document
      // subscription for Flutter, but late owner replies cannot paint a second card.
      if (entry) {
        entry.storageChoice = entry.writeChoice = null;
        releasePlayer(entry);
      }
      finish(true);
    },
    storageSurface(scope,element,video,name,rail) {
      const [project,uid,login,id] = JSON.parse(scope);
      if (!saved?.storageRow || saved.id !== id || route() !== id ||
          !same(saved,{project,uid,login}) || !currentOwner(saved) || !allowed()) return null;
      const fromFavorites = new URLSearchParams(location.hash.split('?')[1]).get('from') === 'favorites';
      const frame = storageFrame = {element,video,name:fromFavorites ? name : null,rail};
      if (entry) updateCover(entry);
      return adopted => {
        if (storageFrame !== frame) return null;
        const action = adopted && entry && currentOwner(entry.owner) && route() === id && allowed() ? pendingAction : null;
        if (adopted && shell) {
          shell.dataset.handoff = '';
          shell.dispatchEvent(new Event('hauau-avatar-handoff'));
        }
        finish(adopted && !!shell);
        return action;
      };
    },
    returning: () => !!saved,
    preference(id, photos) {
      const e = entry;
      if (e?.id !== id || !e.rowKey || !currentOwner(e.owner) || !allowed() || route() !== id) return;
      e.writeChoice = photos == null ? null : photos ? 'photos' : 'video';
    },
    takeMedia(id,ready) {
      if (!ready || !entry || entry.id !== id || route() !== id || !allowed() || !currentOwner(entry.owner)) return '';
      if (entry.storageChoice) {
        const {row,action} = entry.storageChoice;
        entry.storageChoice = null;
        return entry.rowKey === row ? action : '';
      }
      if (!entry.source || !shell?.dataset.mediaChoice ||
          pendingAction !== shell.dataset.mediaChoice) return '';
      const action = pendingAction;
      entry.writeChoice = action;
      pendingAction = null;
      return action;
    },
    player(id,url) {
      const e = entry;
      return e?.id === id && e.source === url && currentOwner(e.owner) &&
        allowed() && route() === id ? e.player || null : null;
    },
    videoAdopted() {
      const e = entry;
      if (!e?.player || !saved || !shell || shell.contains(e.player)) return;
      const action = currentOwner(e.owner) && allowed() && e.id === route() ? pendingAction : null;
      shell.dataset.handoff = '';
      shell.dispatchEvent(new Event('hauau-avatar-handoff'));
      finish(true);
      if (action) e.onAction?.(action);
    },
    restored(id,urls) {
      return saved?.id === id && entry?.rows && currentOwner(entry.owner)
        ? urls.find(url => fingerprint(url) === entry.galleryPhoto) || '' : '';
    },
    leave(id) { if (entry?.id === id && !entry.read) close(); },
    shellReady() { if (entry) updateCover(entry); },
    rail(id,login,raw) {
      if (id !== route() || !allowed()) return;
      const owner = viewer();
      if (!owner || JSON.stringify(owner) !== login) return;
      const live = JSON.parse(raw);
      if (live.panel || live.privateChat || !live.signedIn) return;
      const e = connect(owner,id);
      if (!e || e.rows === '[]') return;
      if (!e.rows) {
        e.pendingRail = {login,raw};
        return;
      }
      if (live.readError) {
        entry.controls = null;
        entry.lastRail = entry.rail = null;
        entry.port.postMessage({rail:null});
        return raw;
      }
      const {favoriteStart,favoriteEnd,lang,rtl} = live;
      const rail = {...window.hauauConfirmedFeedControls(entry.rail,live),favoriteStart,favoriteEnd,lang,rtl};
      const value = JSON.stringify(rail);
      if (entry.lastRail !== value) {
        entry.lastRail = value;
        entry.rail = rail;
        entry.port.postMessage({rail});
      }
      return JSON.stringify({...live,...rail,ready:true,previewOnly:!Number.isFinite(rail.hearts),
        ...(live.favoriteSaving && {favoriteSelected:live.favoriteSelected})});
    },
    frame(id,url,onAction) {
      if (!url && !entry) return;
      const e = connect(viewer(),id);
      if (!e) return;
      e.onAction = onAction;
      if (saved && !url && onAction && shell?.dataset.mediaChoice === 'photos') return;
      presented = url ? fingerprint(url) : null;
      if (presented) e.galleryPhoto = presented;
      if ((shell?.dataset.mediaChoice === 'video' || (!url && saved?.video)) && e.player) return;
      if (saved && !adopted) {
        adopted = true;
        // Flutter has decoded its Image. Keep the cover through the next paint
        // so the compositor can present the canvas before removing the DOM photo.
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (entry !== e || !adopted) return;
          if (shell?.dataset.mediaChoice === 'video' && e.player) { adopted = false; return; }
          const action = url && currentOwner(e.owner) && route() === id && allowed() ? pendingAction : null;
          if (shell && url) {
            shell.dataset.handoff = '';
            shell.dispatchEvent(new Event('hauau-avatar-handoff'));
          }
          finish(!!url && !!shell);
          if (action) onAction?.(action);
        }));
      }
    }
  };
  function sync() {
    const owner = viewer();
    if (entry && (entry.id !== route() || !same(owner,entry.owner) || !allowed())) close();
    if (!saved) return;
    if (window.hauauAvatarViewer?.() === undefined) return;
    if (!same(saved,owner) || saved.id !== route() || !allowed()) return finish();
    const e = connect(owner,saved.id);
    if (e) updateCover(e);
  }
  window.addEventListener('hauau-avatar-viewer',sync);
  if (saved) connect(saved,saved.id);
  window.addEventListener('hashchange',sync);
  window.navigation?.addEventListener('currententrychange',() => {
    if (entry && entry.id !== route()) close();
  });
  window.addEventListener('hauau-start-tab',() => {
    if (!saved) return;
    if (entry?.player && shell?.contains(entry.player)) entry.player.pause();
    finish(true);
  });
  window.addEventListener('offline',sync);
  window.addEventListener('storage',event => {
    if (entry && (event.key === null || event.key === 'flutter.web_password_verified' ||
        event.key === 'hauau.profile.login.' + entry.owner.project)) {
      let login;
      try { login = JSON.parse(localStorage.getItem('hauau.profile.login.' + entry.owner.project)); } catch (_) {}
      if (!same(login,entry.owner) || !allowed()) return close();
      sync();
    }
  });
  document.addEventListener?.('pause', event => {
    const e = entry, video = event.target;
    if (e?.source && video?.tagName === 'VIDEO' && video.readyState >= 2 && !video.seeking &&
        Number.isFinite(video.currentTime) && (video.currentTime > 0 || video.played?.length || !e.pausedClip) &&
        (video.dataset.source === e.source || video.currentSrc === e.source || video.src === e.source)) {
      e.pausedClip = {video:fingerprint(e.source),seconds:video.currentTime};
    }
  },true);
  window.addEventListener('pagehide',event => {
    const e = entry;
    try {
      if (!event.persisted && e && e.id === route() && currentOwner(e.owner) && allowed()) {
        // A second reload can precede the worker's first reply. Pass on the
        // original short-lived checkpoint. The next document still needs a live row.
        if (saved && saved.name === e.name && e.rows === undefined) {
          sessionStorage.setItem(key,JSON.stringify(saved));
          return close(true);
        }
        const queuedChoice = storageFrame && ['photos','video'].includes(pendingAction) ? pendingAction : null;
        const choice = queuedChoice || e.writeChoice || e.choice;
        const photos = choice ? choice === 'photos' : e.photos;
        let media = {photo:presented || e.galleryPhoto};
        if (e.rail && e.rows && e.rows !== '[]') {
          media.controls = controlCheckpoint(e);
          e.port.postMessage({rail:e.rail});
        }
        if (e.source && (photos === true || (photos === false && (choice || !presented)))) {
          const video = e.player || [...document.querySelectorAll('video')].find(v =>
            (v.dataset.source === e.source || v.currentSrc === e.source || v.src === e.source) &&
            v.getBoundingClientRect().height > 0);
          if (video?.readyState >= 2) {
            const position = {video:fingerprint(e.source),seconds:video.currentTime};
            if (photos) media.pausedClip = !video.currentTime && !video.played?.length &&
              e.pausedClip?.video === position.video ? e.pausedClip : position;
            else media = {...media,...position,duration:video.duration,rate:video.playbackRate,
              playingAt:video.paused || video.seeking ? null : Date.now()};
          } else if (!photos && saved?.video === fingerprint(e.source)) media = {...saved,...media};
          else if (photos && e.pausedClip?.video === fingerprint(e.source)) media.pausedClip = e.pausedClip;
        }
        if (choice && e.source) Object.assign(media,{choice,choiceSource:fingerprint(e.source)});
        const row = e.rows && JSON.parse(e.rows)[0];
        const selected = photos ? row?.avatarImageUrl || row?.imageUrls?.find(Boolean) : row?.training?.heroVideoUrl;
        if (e.rowKey && /^gs:/i.test(selected)) {
          media.storageRow = e.rowKey;
          if (choice) media.choice = choice;
        }
        if (!media.photo && !media.video && !media.storageRow) return close();
        sessionStorage.setItem(key,JSON.stringify({...e.owner,id:e.id,name:e.name,...media,
          build:config.build,worker:workerBinding,at:Date.now()}));
        return close(true);
      }
    } catch (_) {}
    close();
  });
})();
