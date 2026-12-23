// The tab stores layout and playback, never the private picture or its URL.
// The old worker returns those only after this reload's access and file check.
(() => {
  const marker = 'hauau.privateGallery.connection.v1', checkpoint = 'hauau.privateGallery.reload.v1';
  const portraitMarker = 'hauau.privateGallery.ownerPortrait.v1';
  const ownerMarker = 'hauau.privateGallery.ownerScope.v1';
  const config = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null');
  if (!window.hauauPrivateGalleryConnection || !config || typeof SharedWorker !== 'function') return;
  const read = (storage,key) => {
    try { return JSON.parse(storage.getItem(key)); } catch (_) { return null; }
  };
  const route = () => {
    const url = new URL(location.hash.slice(1) || '/',location.origin);
    if (url.pathname === '/' || url.pathname === '/home') return window.privateHomeAvatar?.() || null;
    if (url.pathname === '/avatar-chat') return url.searchParams.get('avatarId');
    try { return /^\/feed\/[^/]+$/.test(url.pathname) ? decodeURIComponent(url.pathname.slice(6)) : null; }
    catch (_) { return null; }
  };
  // A signed-in Home tab can live at the root URL with an empty hash.
  // Only legacy hints without a hash belong exclusively to #/home.
  function sameHomeRoute(file) {
    return typeof file?.hash === 'string' ? file.hash === location.hash : location.hash === '#/home';
  }
  function current(scope) {
    let parts;
    try { parts = JSON.parse(scope); } catch (_) { return false; }
    if (!Array.isArray(parts) || parts.length !== 5) return false;
    const [project,uid,login,id] = parts;
    if (!navigator.onLine || id !== route() || project !== config.options.projectId ||
        (['www.hauau.de','hauau.de'].includes(location.hostname) &&
          localStorage.getItem('flutter.web_password_verified') !== 'true')) return false;
    const viewer = window.hauauAvatarViewer?.();
    const account = viewer === undefined ? read(localStorage,'hauau.profile.login.'+project) : JSON.parse(viewer);
    return account?.uid === uid && account.login === login && account.project === project &&
      (viewer !== undefined || account.member === true);
  }
  // A grant's cover and source revision identify a previously verified thumbnail.
  // This lookup returns its hash only; its callers first verify live ownership.
  function portraitRevision(scope,source,cover) {
    const saved = read(sessionStorage,portraitMarker);
    return source && cover && saved?.scope === scope && saved.source === source && saved.cover === cover &&
      /^[a-f0-9]{64}$/.test(saved.revision) ? saved.revision : null;
  }
  let saved = read(sessionStorage,checkpoint), early, live, shell, controlsReady;
  let pausedPhoto, pausedVideo, selectedPreview, restoredProfile, homePortraitRevision;
  let visibleOwner, fileConfirmation, releaseHomeFrame, pendingMount;
  let transferDecodeUntil = 0;
  let awaitingTransfer = false;
  let checkAfterMiss;
  function waitForFile() {
    if (!fileConfirmation) {
      let resolve;
      const promise = new Promise(done => { resolve = done; });
      fileConfirmation = {promise,resolve};
    }
    return fileConfirmation.promise;
  }
  function finishFileCheck() {
    awaitingTransfer = false;
    fileConfirmation?.resolve();
    fileConfirmation = null;
  }
  function rememberOwner(scope) {
    if (!current(scope)) return;
    if (visibleOwner !== scope) {
      visibleOwner = scope;
      try { sessionStorage.setItem(ownerMarker,JSON.stringify(scope)); } catch (_) {}
    }
    window.hauauPrivateGalleryConnection.warmOwner?.(scope);
    if (selectedPreview?.scope === scope) trackHome(selectedPreview);
  }
  function trackHome(file,presentedUrl) {
    if (window.privateHomeAvatar?.() && current(file.scope)) {
      window.hauauPrivateGalleryConnection.trackHome?.(file.scope,file.key,file.generation,wasOwner(file.scope),presentedUrl);
    }
  }
  function wasOwner(scope) {
    return read(sessionStorage,ownerMarker) === scope || read(sessionStorage,portraitMarker)?.scope === scope;
  }
  // Keep the worker's live guard for one owner photo while swiping on
  // Home. This is not a selection or a grant; only the worker can publish.
  let neighborPhoto;
  function sameMemberHome(scope) {
    if (typeof avatarPlayback === 'undefined' || !avatarPlayback.macChromium ||
        !navigator.onLine || !window.hauauPrivateGalleryConnection.owns?.(scope)) return false;
    const [project,uid,login] = JSON.parse(scope);
    const account = JSON.stringify({project,uid,login});
    return !!uid && !!login && project === config.options.projectId &&
      window.memberHomeLogin?.() === account && window.hauauAvatarViewer?.() === account;
  }
  function releaseNeighborPhoto() {
    if (neighborPhoto) window.hauauPrivateGalleryConnection.leaveHome?.(neighborPhoto);
    neighborPhoto = null;
  }
  window.addEventListener('hauau-private-gallery-connected',() => {
    if (visibleOwner && current(visibleOwner)) window.hauauPrivateGalleryConnection.warmOwner?.(visibleOwner);
    if (selectedPreview) trackHome(selectedPreview);
  });
  const borrowed = new WeakMap();
  function dropVideo(scope) {
    if (pausedPhoto && (!scope || pausedPhoto.scope === scope)) {
      pausedPhoto.element.removeAttribute('src');
      pausedPhoto = null;
    }
    if (!pausedVideo || (scope && pausedVideo.scope !== scope)) return;
    const el = pausedVideo.element;
    pausedVideo = null;
    el.removeAttribute('src');
    el.load();
  }
  function takeSwipe(scope,key,proof) {
    if (!proof || !navigator.onLine || !window.hauauPrivateGalleryConnection.owns(scope)) return null;
    const file = [pausedVideo,pausedPhoto].find(f =>
      f?.scope === scope && f.key === key && f.proof === proof && !f.element.error &&
      (f.video ? f.element.readyState >= 2 && !f.element.seeking : f.element.naturalWidth > 0));
    if (!file) return null;
    if (file.video) pausedVideo = null;
    else pausedPhoto = null;
    borrowed.set(file.element,file);
    return file;
  }
  function releaseSwipe(el) {
    if (!borrowed.delete(el)) return;
    el.remove();
    el.removeAttribute('src');
    if (el.tagName === 'VIDEO') el.load();
  }
  sessionStorage.removeItem(checkpoint);
  const stateKey = file => 'private.video.'+file.scope+'.'+file.key;
  // At the last video frame the next playable position of a looping clip is zero.
  const resumeTime = (seconds,duration) =>
    Number.isFinite(seconds) && seconds > 0 && seconds < duration - .05 ? seconds : 0;
  function saveVideo(file) {
    const el = file?.element;
    if (file?.video && el.readyState >= 2 && !el.seeking) {
      sessionStorage.setItem(stateKey(file),JSON.stringify([file.generation,Math.round(el.currentTime*1000),!el.paused]));
    }
  }
  // An incoming preview can be visible before its spare port is promoted.
  // Save its file identity while the document is alive. Never borrow another
  // card's worker, or treat a stored hint as permission to show a frame.
  function rememberDiskSelection(file,element) {
    if (typeof avatarPlayback === 'undefined' || !avatarPlayback.desktopSafari ||
        !window.privateHomeAvatar?.() || !sameHomeRoute(file) || !current(file.scope)) return;
    try {
      if (!file.video) {
        if (read(sessionStorage,checkpoint)?.diskOnly) sessionStorage.removeItem(checkpoint);
        return;
      }
      if (element && !element.error && Number.isFinite(element.currentTime)) saveVideo({...file,element});
      const {scope,key,generation,hash} = file;
      sessionStorage.setItem(checkpoint,JSON.stringify({scope,key,generation,hash,video:true,diskOnly:true,at:Date.now()}));
    } catch (_) { /* A suspended tab may no longer have writable storage. */ }
  }
  function stop(keepHome = false) {
    releaseHomeFrame?.();
    finishFileCheck();
    visibleOwner = null;
    restoredProfile = null;
    transferDecodeUntil = 0;
    homePortraitRevision = undefined;
    pendingMount?.cancel();
    pendingMount = null;
    if (early) {
      early.ownerHandoff?.(false);
      early.events?.abort();
      if (early.video) early.element.pause();
      early.element.remove();
    }
    const host = saved && document.getElementById('home-start');
    if (host && (host === shell || host.dataset?.privateHomeStart === JSON.parse(saved.scope)[3])) host.remove();
    early = saved = null;
    shell = null;
    window.hauauPrivateGalleryConnection.end(keepHome);
    window.hauauHeroMedia?.reveal();
  }
  // Both the worker surface and Flutter's own media renderer can present the
  // foreground frame. Only the matching live grant can carry a queued click.
  function finishForeground(scope, adoptedFile) {
    if (!saved || route() !== JSON.parse(scope)[3] || route() !== JSON.parse(saved.scope)[3]) return '';
    let action, keepOwner;
    const sameFileScope = scope === saved.scope && current(scope);
    // Home can normalize / to #/home during the move. Preserve the verified
    // decoder, but never replay a click from a different URL.
    if (sameFileScope && adoptedFile && pendingMount?.file === adoptedFile) pendingMount = null;
    if (sameFileScope && saved.hash === location.hash) {
      keepOwner = restoredProfile?.profile.isOwner === true;
      const cover = early || adoptedFile;
      if (cover?.ownerHandoff) {
        action = cover.ownerHandoff(true);
        cover.ownerHandoff = null;
      } else {
        action = cover?.action;
      }
      if (shell) {
        shell.setAttribute('data-handoff','');
        shell.dispatchEvent(new Event('hauau-avatar-handoff'));
      }
    }
    stop(scope === saved.scope && !!window.privateHomeAvatar?.() && current(scope));
    // The startup subscription has ended, but Flutter is still displaying
    // this same owner's card. Keep its authenticated listeners for reload.
    if (keepOwner) rememberOwner(scope);
    return action || '';
  }
  function macHome(scope) {
    return typeof avatarPlayback !== 'undefined' && avatarPlayback.desktopSafari &&
      !!window.privateHomeAvatar?.() && current(scope) &&
      globalThis.performance?.getEntriesByType?.('navigation')?.[0]?.type === 'reload';
  }
  // WebKit can acknowledge a frame before the private blob's surface has
  // pixels. Inspect only this transition, never block a
  // genuine dark scene. A paused or unreadable source keeps its native path.
  function drawable(element, unreadable = true) {
    if (!element.videoWidth || !element.videoHeight) return true;
    let canvas;
    try {
      canvas = document.createElement('canvas');
      canvas.width = 16;
      canvas.height = 24;
      const ctx = canvas.getContext('2d',{willReadFrequently:true});
      ctx.drawImage(element,0,0,16,24);
      return ctx.getImageData(0,0,16,24).data.some((value,i) => i % 4 !== 3 && value >= 12);
    } catch (_) { return unreadable; }
    finally { if (canvas) canvas.width = canvas.height = 0; }
  }
  function setPoster(element,poster) {
    if (poster && element.poster !== poster) element.poster = poster;
    else if (!poster && element.poster) element.removeAttribute('poster');
  }
  const originalSource = el => window.hauauGalleryBoundSource?.(el) ?? el?.src;
  function medium(scope,key,generation,url,video,preview,active = true,waitForSlot = false,poster) {
    const element = document.createElement(video ? 'video' : 'img');
    const file = {scope,key,generation,url,video,element};
    element.style.cssText = 'display:block;width:100%;height:100%;object-fit:cover;pointer-events:none';
    let startAt = 0;
    if (video) {
      element.autoplay = active && !waitForSlot;
      element.loop = element.playsInline = true;
      element.defaultMuted = element.muted = true;
      window.hauauHeroSound?.prepare(element);
      element.preload = 'auto';
      setPoster(element,poster);
      const position = read(sessionStorage,stateKey(file));
      if (preview || (position?.[0] === generation && Number.isFinite(position[1]) && position[1] > 0)) {
        // A verified disk hit can reach Flutter without an HTML transfer.
        // Set the native start time before play in that path too.
        const nativeResume = active && !preview && (window.hauauPrivateGalleryConnection.transferring ||
          (macHome(scope) && typeof avatarPlayback.startGuestClip === 'function'));
        if (nativeResume) startAt = position[1] / 1000;
        element.addEventListener('loadedmetadata',() => {
          const seconds = preview?.readyState >= 2 && !preview.seeking
            ? preview.currentTime : position?.[0] === generation ? position[1] / 1000 : 0;
          const seek = resumeTime(seconds,element.duration);
          if (nativeResume && Math.abs(element.currentTime - seek) <= .035) return;
          if (seek > 0 || nativeResume) element.currentTime = seek;
        },{once:true});
      }
    } else element.alt = '';
    const source = video ? window.hauauGalleryVideoSource?.(element,url) ?? url : url;
    if (startAt && typeof avatarPlayback !== 'undefined') avatarPlayback.startGuestClip(element,source,startAt);
    else element.src = source;
    if (video && active && !waitForSlot) element.play().catch(() => {});
    return file;
  }
  // WebKit presents the seek target before playback actually advances.
  // Wait on the same player, including after a move to Flutter's live slot.
  // Count elapsed playback, not callbacks. WebKit can deliver a burst of
  // black frames after a seek. Bound the wait for genuinely dark footage.
  function initialPicture(element) {
    let firstDark, attempts = 0;
    return time => {
      if (drawable(element)) return true;
      if (firstDark == null || time < firstDark) firstDark = time;
      return time - firstDark >= .5 || ++attempts >= 32;
    };
  }
  // This slot is supplied by the live, authorized gallery. Only the exact
  // session, file and generation can supply a still while WebKit seeks.
  function coverUntilFrame(file,slot,signal,valid) {
    let task = window.hauauTakeVideoPoster?.(file.scope,file.key,file.generation);
    if (!task) return;
    let image, url, done = false;
    const clear = () => {
      done = true;
      image?.remove();
      image = null;
      if (url) URL.revokeObjectURL(url);
      url = null;
    };
    const cancel = () => { task = null; clear(); };
    signal.addEventListener('abort',cancel,{once:true});
    // Drop the one-shot writer on timeout. A valid visible poster must
    // survive a slow seek until the frame arrives or the grant ends.
    const expire = setTimeout(() => { task = null; },3000);
    signal.addEventListener('abort',() => clearTimeout(expire),{once:true});
    const {element} = file;
    element.addEventListener('error',cancel,{once:true,signal});
    const read = task.read;
    read.then(jpeg => {
      if (done || !jpeg || !valid()) return;
      image = document.createElement('img');
      image.alt = '';
      image.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none';
      image.dataset.privatePoster = '';
      image.src = url = URL.createObjectURL(jpeg);
      slot.append(image);
    }).catch(clear);
    return success => {
      const previousEdge = image && Math.max(image.naturalWidth,image.naturalHeight);
      clear();
      clearTimeout(expire);
      const save = task?.save;
      task = null;
      if (!success || !save || !element.videoWidth || !element.videoHeight) return;
      read.then(jpeg => {
        const edge = Math.max(element.videoWidth,element.videoHeight);
        // Upgrade an old small cover once, from the already decoded frame.
        if (jpeg && (!previousEdge || previousEdge >= Math.min(1600,edge))) return;
        if (!valid() || element.seeking || !drawable(element,false)) return;
        const canvas = document.createElement('canvas');
        try {
          const scale = Math.min(1,1600 / edge);
          canvas.width = Math.max(1,Math.round(element.videoWidth*scale));
          canvas.height = Math.max(1,Math.round(element.videoHeight*scale));
          canvas.getContext('2d').drawImage(element,0,0,canvas.width,canvas.height);
          canvas.toBlob(blob => { if (blob && valid()) save(blob); },'image/jpeg',.92);
        } finally { canvas.width = canvas.height = 0; }
      }).catch(() => {});
    };
  }
  function movingVideo(element,signal,ready) {
    let last, handle, progressTimer, done = false, dark = 0;
    const picture = initialPicture(element);
    const finish = () => {
      if (done || signal.aborted) return;
      done = true;
      if (progressTimer != null) clearTimeout(progressTimer);
      if (handle != null) element.cancelVideoFrameCallback?.(handle);
      ready();
    };
    const frame = (_,metadata) => {
      if (signal.aborted || done) return;
      handle = null;
      const time = metadata.mediaTime;
      if (element.readyState < 2 || element.seeking || element.paused || !Number.isFinite(time)) {
        last = undefined;
      } else {
        if (time > last && (typeof avatarPlayback === 'undefined' || !avatarPlayback.desktopSafari ||
            (window.privateHomeAvatar?.() ? picture(time) : dark++ >= 3 || drawable(element)))) return finish();
        last = time;
      }
      handle = element.requestVideoFrameCallback(frame);
    };
    handle = element.requestVideoFrameCallback(frame);
    // WebKit can lose an outstanding callback while a tab is hidden.
    // Request a new pair on return without seeking or replacing the player.
    document.addEventListener?.('visibilitychange',() => {
      if (done || signal.aborted || document.hidden || !element.cancelVideoFrameCallback) return;
      if (handle != null) element.cancelVideoFrameCallback(handle);
      last = undefined;
      handle = element.requestVideoFrameCallback(frame);
    },{signal});
    // A render blocker also suspends WebKit's compositor callbacks. Only
    // while it is active, accept playback of a decoded range after the seek.
    // Once rendering starts the compositor is the sole source of progress.
    if (window.hauauHeroMedia?.privatePaintBlocked?.()) {
      let start;
      const reset = () => {
        start = undefined;
        if (progressTimer != null) clearTimeout(progressTimer);
        progressTimer = undefined;
      };
      const progress = () => {
        if (done || signal.aborted || !window.hauauHeroMedia?.privatePaintBlocked?.()) return reset();
        if (element.paused || element.seeking || element.readyState < 3 || element.error) return reset();
        const time = element.currentTime;
        if (start === undefined || time < start) start = time;
        // A timeupdate can be hundreds of milliseconds away. Check the
        // playing decoder while the render blocker suppresses frame events.
        if (progressTimer == null) {
          progressTimer = setTimeout(() => { progressTimer = undefined; progress(); },20);
        }
        if (time - start < .04 || !element.videoWidth || !element.videoHeight) return;
        const played = element.played;
        for (let i = 0; i < played.length; ++i) {
          // A progressing clock can still belong to WebKit's black seek
          // surface. Use the same bounded pixel check as the frame callback.
          if (played.start(i) <= start + .01 && played.end(i) >= time - .01 && picture(time)) return finish();
        }
      };
      for (const event of ['seeking','waiting','pause']) element.addEventListener(event,reset,{signal});
      for (const event of ['playing','seeked','timeupdate']) element.addEventListener(event,progress,{signal});
      progress();
    }
    signal.addEventListener('abort',() => {
      if (progressTimer != null) clearTimeout(progressTimer);
      if (!done && handle != null) element.cancelVideoFrameCallback?.(handle);
    },{once:true});
    // A user who disabled autoplay needs the playable original to interact.
    if (element.paused) element.play().catch(error => {
      if (signal.aborted || done || error?.name !== 'NotAllowedError') return;
      const decoded = () => {
        if (element.paused && element.readyState >= 2 && !element.seeking) finish();
      };
      for (const event of ['loadeddata','seeked']) element.addEventListener(event,decoded,{signal});
      decoded();
    });
  }
  function whenMediaReady(file, ready) {
    const element = file.element;
    const valid = () => early === file && !!saved && current(file.scope);
    if (!file.video) {
      element.decode().then(() => { if (valid()) ready(); },() => { if (valid()) stop(); });
      return;
    }
    const check = () => {
      if (valid() && element.readyState >= 2 && !element.seeking) ready();
    };
    for (const event of ['loadeddata','seeked','playing'])
      element.addEventListener(event,check,{signal:file.events.signal});
    check();
  }
  function show(file, profile, rail, frameReady = false) {
    if (!document.body || !window.hauauFeedControls || !document.getElementById('home-intro') || early !== file || !saved || !current(file.scope) || shell) return;
    const {labels} = saved;
    const homeId = window.privateHomeAvatar?.();
    const id = JSON.parse(file.scope)[3];
    let outer = document.getElementById('home-start');
    if (homeId && outer?.dataset.privateHomeStart !== homeId) return stop();
    if (outer?.dataset.publicAvatar && outer.dataset.publicAvatar !== id) return stop();
    if (!outer) {
      outer = document.createElement('div');
      outer.id = 'home-start';
      outer.append(document.getElementById('home-intro').content.cloneNode(true));
    }
    shell = outer;
    outer.dataset.galleryAvatar = id;
    outer.dataset.discovery = '';
    outer.dir = labels.rtl ? 'rtl' : 'ltr';
    const panel = outer.querySelector('[data-guest-preview]');
    // A hidden player cannot produce compositor callbacks. Keep the whole
    // slot out of the paint until the authorized original is moving.
    const moving = file.waitForMotion = !!homeId && file.video &&
      window.hauauPrivateGalleryConnection.transferring && !!file.element.requestVideoFrameCallback;
    panel.hidden = !moving;
    if (moving) {
      outer.dataset.privateDecoding = '1';
      outer.querySelector('main').style.opacity = '0';
    }
    panel.querySelector(':scope > img, :scope > video').replaceWith(file.element);
    const canSwitch = profile.media.some(item=>item.type==='image') && profile.media.some(item=>item.type==='video');
    function onTool(action) {
      if (early !== file || !current(file.scope)) return stop();
      if (file.action) return;
      if (action === 'photos' || action === 'video') {
        if (!canSwitch) return;
        // Flutter reads this same grant-scoped choice when the real gallery
        // is ready, including if the user reloads again before handoff.
        sessionStorage.setItem('private.mode.'+file.scope,action === 'photos' ? 'photo' : 'video');
      }
      file.action = action;
    }
    const [project,uid,login] = JSON.parse(file.scope);
    const owner = {project,uid,login};
    function ownerPortrait() {
      if (!profile.isOwner || early !== file || !current(file.scope)) return null;
      const rows = window.hauauOwnedFavoriteRows?.(project,uid,login,id);
      if (!rows) return null;
      const row = JSON.parse(rows)[0];
      if (row?.id === id && row.userId === uid && row.isPublic === false) {
        return row.avatarImageUrl || row.imageUrls?.find(Boolean) || null;
      }
      return null;
    }
    const controls = window.hauauFeedControls({
      rich:true, signal:file.events.signal, onTool,
      account:() => JSON.stringify(owner),
      portrait(image) {
        image.hidden = true;
        if (!profile.isOwner) return;
        const valid = () => early === file && shell === outer && current(file.scope);
        let last;
        file.refreshOwnerPortrait = () => {
          if (!valid()) return;
          // Either the current grant or Home's exact owner-row subscription
          // has verified the thumbnail. An explicit null withdraws its pixels.
          const revision = homePortraitRevision !== undefined ? homePortraitRevision :
            'ownerPortraitRevision' in profile ? profile.ownerPortraitRevision : file.portraitRevision;
          if (revision !== undefined) {
            if (last === revision) return;
            const src = window.hauauCachedOwnerPortrait?.(owner,revision);
            // The thumbnail reader and its source can become ready after the video.
            last = src || revision === null ? revision : undefined;
            image.hidden = !src;
            if (src) { image.decoding = 'sync'; image.src = src; }
            else image.removeAttribute('src');
            return;
          }
          // Older grants have no thumbnail revision. Only a live owner row
          // can supply it. Auth or the running list worker may settle later.
          const url = valid() ? ownerPortrait() : null;
          if (url === last) return;
          last = url;
          image.hidden = true;
          image.removeAttribute('src');
          image.dataset.photoUrl = url || '';
          if (!url) return;
          const stillCurrent = () => valid() && last === url && ownerPortrait() === url;
          window.hauauPrepareOwnerPortrait?.(owner,id,url,stillCurrent,true).then(src => {
            if (src && stillCurrent()) { image.src = src; image.hidden = false; }
          }).catch(() => {});
        };
        file.refreshOwnerPortrait();
      }
    });
    const row = {id,firstName:profile.name,shortBio:[profile.bio,profile.greeting].filter(Boolean).join('\n')};
    window.hauauReloadCard.draw(outer,panel,row,controls,file.video,true,(target,avatar) =>
      controls.drawRail(target,avatar,id,true,{
        ...rail, privateVisitor:true, heartKnown:typeof rail?.liked === 'boolean',
        favoriteSelected:profile.favorite === true,
        labels:{...labels, likeListing:labels.likeListing || '', unlikeListing:labels.likeListing || ''}
      },false),canSwitch);
    outer.querySelector('[data-home-menu]').onclick = () => onTool('menu');
    if (!outer.isConnected) document.body.append(outer);

    let presenting = false;
    const present = () => {
      if (presenting || file.presented) return;
      presenting = true;
      window.hauauReloadCard.present(panel,file.video ? file.element : null,file.video && !frameReady && !moving,() => {
        presenting = false;
        return early === file && shell === outer && outer.isConnected && current(file.scope) &&
          (!file.video || (file.element.readyState >= 2 && !file.element.seeking));
      },() => {
        if (moving) {
          outer.querySelector('main').style.opacity = '';
          delete outer.dataset.privateDecoding;
        }
        file.presented = true;
        releaseHomeFrame?.();
        performance.mark('hauau-private-gallery-ready');
      });
    };
    if (moving) {
      movingVideo(file.element,file.events.signal,present);
    } else if (frameReady) present();
    else whenMediaReady(file,present);
  }
  function resume(data) {
    if (!saved) return;
    if (data.homeWaiting) {
      if (awaitingTransfer && !restoredProfile) finishFileCheck();
      releaseHomeFrame?.();
      return;
    }
    if (data.stop || !current(saved.scope) || !data.profile) {
      const retryDisk = data.stop && !restoredProfile && current(saved.scope);
      if (read(sessionStorage,portraitMarker)?.scope === saved.scope) sessionStorage.removeItem(portraitMarker);
      stop();
      if (retryDisk) checkAfterMiss?.();
      return;
    }
    const wanted = sessionStorage.getItem('private.mode.'+saved.scope);
    if ((wanted === 'photo' || wanted === 'video') && (wanted === 'video') !== saved.video &&
        data.profile.media.some(item=>item.type===(wanted === 'video' ? 'video' : 'image'))) return stop();
    // The verified passwordless flag uses the same server predicate as the
    // directory. A protected direct-link grant alone does not list a Home card.
    if (window.privateHomeAvatar?.() && data.profile.isOwner !== true && data.profile.favorite !== true &&
        data.profile.passwordless !== true) return stop();
    const hadFile = !!restoredProfile;
    restoredProfile = data;
    // While an old worker supplies the rail, the file check can finish
    // before its initial reply reaches this page. Start that first file.
    if (data.homeCheck === 'checking') waitForFile();
    else finishFileCheck();
    const poster = saved.video && data.homeCheck !== 'checking' &&
      data.profile.media.find(item => item.type === 'video' && item.key === saved.key)?.poster;
    if (data.homeCheck === 'confirmed' && hadFile) {
      if (early?.video && early.key === saved.key) setPoster(early.element,poster);
      return;
    }
    if (data.profile.isOwner) rememberOwner(saved.scope);
    const file = early = medium(saved.scope,saved.key,saved.generation,data.url,saved.video,null,true,false,poster);
    if (window.hauauPrivateGalleryConnection.transferring) {
      transferDecodeUntil = performance.now() + 1200;
    }
    const first = data.profile.media[0];
    if (data.profile.isOwner === true && first?.type === 'image') {
      file.portraitRevision = portraitRevision(saved.scope,data.sourceRevision,first.key) ?? undefined;
    }
    file.events = new AbortController();
    file.element.addEventListener('error',()=>{if (early===file) stop();},{once:true,signal:file.events.signal});
    controlsReady.then(() => {
      if (early !== file || !current(file.scope)) return;
      const params = new URLSearchParams(location.hash.split('?')[1]);
      if (!data.profile.isOwner || params.get('view') !== 'owner' || params.get('from') === 'favorites') {
        show(file,data.profile,data.rail);
        return;
      }
      // A direct owner-detail visit can already have its own active owner surface.
      let checking = false;
      whenMediaReady(file,() => {
        if (checking || file.ownerHandoff || shell) return;
        checking = true;
        window.hauauReloadCard.decodedFrame(file.video ? file.element : null,() => {
          checking = false;
          if (early !== file || !current(file.scope) || (file.video && file.element.seeking)) return;
          file.ownerHandoff = window.hauauOwnerPhoto?.storageSurface(file.scope,file.element,file.video,data.profile.name,
            {...data.rail,privateVisitor:true,favoriteSelected:data.profile.favorite === true});
          if (!file.ownerHandoff) {
            window.hauauOwnerPhoto?.useGalleryFile?.(file.scope);
            show(file,data.profile,data.rail,true);
          }
        });
      });
    });
  }
  function mount(slot,scope,key,generation,url,video,labels,onAction,onError,onFrame,preview,covered = !!onFrame,active = true,proof = null,claimPreview = null,homeSlot = false,poster) {
    const reuse = active && early && early.scope===scope && early.key===key && early.generation===generation && early.url===url;
    // mount receives the URL only after the foreground grant and file check.
    const returning = video && pausedVideo?.scope === scope && pausedVideo.key === key &&
      pausedVideo.generation === generation && pausedVideo.url === url && !pausedVideo.element.error;
    const pending = preview && borrowed.get(preview);
    const adopting = !!pending && proof && pending.proof === proof && pending.scope === scope &&
      pending.key === key && pending.generation === generation && pending.url === url;
    const prepared = !reuse && !adopting && !returning && proof && claimPreview && originalSource(preview) === url &&
      (video ? preview.readyState >= 2 && !preview.seeking : preview.naturalWidth > 0);
    // The disk hint carries no URL or access decision. Only the authorized
    // Flutter mount supplies the source. Start playback in its final slot.
    const diskMount = homeSlot && active && video && !reuse && !adopting && !returning && !preview &&
      macHome(scope) && window.hauauPrivateGalleryConnection.owns(scope);
    let file = reuse ? early : adopting ? pending : returning ? pausedVideo : prepared ?
      {scope,key,generation,url,video,element:preview} : medium(scope,key,generation,url,video,preview,active,diskMount,poster);
    let claimed = false;
    if (file === pending) borrowed.delete(preview);
    file.proof = proof;
    if (file === pausedVideo) pausedVideo = null;
    else if (video && pausedVideo) {
      pausedVideo.element.removeAttribute('src');
      pausedVideo.element.load();
      pausedVideo = null;
    }
    file.labels = labels;
    let el = file.element;
    const listeners = new AbortController();
    let ready = false, finishPoster;
    function setActive(next) {
      if (listeners.signal.aborted) return;
      if (next && !active && ready && proof && el.parentNode === slot && current(scope)) {
        window.hauauPrivateGalleryConnection.resumeMountedHome?.(scope);
      }
      active = next;
      if (!active && video) {
        finishPoster?.(false);
        window.hauauHeroSound?.silence(el);
        saveVideo(file);
        el.pause();
      } else if (active && el.parentNode === slot) {
        live = file;
        const connection = read(sessionStorage,marker);
        if (connection?.scope === scope) {
          // A reload will revalidate this hint. A standby file never replaces it.
          const homeFile = {scope,key,generation,video,labels,hash:globalThis.location?.hash};
          sessionStorage.setItem(marker,JSON.stringify({...connection,key,generation,homeFile}));
          if (ready && globalThis.location && current(scope)) { selectedPreview = homeFile; trackHome(homeFile,url); }
        }
        if (video && (el.paused || el.ended)) el.play().catch(() => {});
        if (video) window.hauauHeroSound?.privateMounted?.();
      }
    }
    el.addEventListener('error',onError,{signal:listeners.signal});
    // Flutter keeps the other mode offstage with a zero-sized slot. Decode
    // the already authorized image now, but only present it after attachment.
    let photoReady;
    if (!video && !active && proof && !preview && typeof avatarPlayback !== 'undefined' &&
        avatarPlayback.desktopSafari && window.privateHomeAvatar?.() && current(scope) &&
        window.hauauPrivateGalleryConnection.owns(scope)) {
      photoReady = el.decode();
      photoReady.catch(() => { photoReady = null; });
    }
    const sized = () => slot.isConnected && slot.clientWidth !== 0 && slot.clientHeight !== 0;
    const observer = new ResizeObserver(() => {
      if (homeSlot && typeof avatarPlayback !== 'undefined' && avatarPlayback.desktopSafari &&
          typeof requestAnimationFrame === 'function') requestAnimationFrame(attach);
      else attach();
    });
    function attach() {
      if (listeners.signal.aborted || !sized()) return;
      observer.disconnect();
      if (diskMount && (!current(scope) || !window.hauauPrivateGalleryConnection.owns(scope))) {
        listeners.abort();
        el.removeAttribute('src');
        el.load();
        return;
      }
      if (reuse && early !== file) return;
      if (prepared && !(claimed = claimPreview())) return;
      // If the parked decoder was seeking, the swipe has already started the
      // same verified file. Claim it in its visible slot before letting go of
      // the parked element. A failed claim keeps the ordinary return path.
      if (returning && !reuse && !adopting && active && proof && claimPreview &&
          typeof avatarPlayback !== 'undefined' && avatarPlayback.desktopSafari &&
          window.privateHomeAvatar?.() && current(scope) && window.hauauPrivateGalleryConnection.owns(scope) &&
          preview !== el && originalSource(preview) === url && preview.isConnected && !preview.error &&
          !preview.paused && !preview.ended && !preview.seeking && preview.readyState >= 2 && claimPreview()) {
        el.removeEventListener?.('error',onError);
        el.removeAttribute('src');
        el.load();
        el = preview;
        file = {scope,key,generation,url,video,labels,proof,element:el};
        el.addEventListener('error',onError,{signal:listeners.signal});
        claimed = true;
      }
      if (active && live && live !== file && live.video) {
        window.hauauHeroSound?.silence(live.element);
        saveVideo(live);
        live.element.pause();
      }
      if (early === file) {
        file.events.abort();
        early = null;
        // The startup grant can still be withdrawn between the DOM move
        // and the first frame accepted by the foreground renderer.
        pendingMount = {file,cancel() {
          listeners.abort();
          if (live === file) live = null;
          if (video) el.pause();
          el.remove();
          el.removeAttribute?.('src');
          if (video) el.load?.();
        }};
      }
      const safariVideo = video && typeof avatarPlayback !== 'undefined' && avatarPlayback.desktopSafari;
      if (video) setPoster(el,poster);
      const reparenting = safariVideo && el.isConnected && !slot.moveBefore && !el.paused;
      if (el.isConnected && slot.moveBefore) slot.moveBefore(el,null);
      else slot.append(el);
      if ((reuse || returning) && !claimed && video && el.readyState >= 1 && !(reuse && file.waitForMotion)) {
        const seconds = preview?.readyState >= 2 && !preview.seeking
          ? preview.currentTime : el.currentTime;
        const seek = resumeTime(seconds,el.duration);
        if (el.ended || Math.abs(el.currentTime - seek) > .05) el.currentTime = seek;
      }
      setActive(active);
      if (video) window.hauauHeroSound?.prepare(el);
      if (safariVideo && (reparenting || window.privateHomeAvatar?.())) {
        // A late pause or a hidden tab can strand a covered video before
        // its first frame. Only restart this mount once per visible entry.
        let retried = false;
        const resume = () => {
          if (retried || listeners.signal.aborted || !active || live !== file || !slot.isConnected ||
              el.parentNode !== slot || document.hidden || !el.paused || el.error || el.ended ||
              originalSource(el) !== url || !current(scope) || !window.hauauPrivateGalleryConnection.owns(scope)) return;
          retried = true;
          el.play().catch(() => {});
        };
        if (reparenting) requestAnimationFrame(resume);
        if (window.privateHomeAvatar?.()) {
          const options = {signal:listeners.signal};
          el.addEventListener('pause',() => {
            if (!ready && el.paused) requestAnimationFrame(resume);
          },options);
          document.addEventListener?.('visibilitychange',() => {
            if (document.hidden) retried = false;
            else requestAnimationFrame(resume);
          },options);
        }
      }
      const restoringFrame = active && saved?.scope === scope && !file.presented;
      if (onFrame) {
        const picture = initialPicture(el);
        const checkPixels = safariVideo && active && !file.waitForMotion && !file.presented && macHome(scope);
        if (safariVideo && !el.poster && active && !preview && !reuse && !returning && !covered &&
            window.privateHomeAvatar?.() && current(scope)) {
          const valid = () => !listeners.signal.aborted && active && live === file && !el.error &&
            el.parentNode === slot && slot.isConnected && current(scope) &&
            window.hauauPrivateGalleryConnection.owns(scope);
          finishPoster = coverUntilFrame(file,slot,listeners.signal,valid);
          if (finishPoster) {
            const check = () => { if (!valid()) finishPoster(false); };
            for (const event of ['offline','hashchange','storage','hauau-avatar-viewer','pagehide'])
              window.addEventListener(event,event==='pagehide' ? () => finishPoster(false) : check,{signal:listeners.signal});
          }
        }
        const presented = () => {
          if (ready || listeners.signal.aborted || el.parentNode !== slot) return;
          if (checkPixels && active && !el.paused && el.requestVideoFrameCallback &&
              !picture(el.currentTime)) {
            el.requestVideoFrameCallback(presented);
            return;
          }
          ready = true;
          el.style.opacity = '';
          finishPoster?.(true);
          if (active && globalThis.location && current(scope)) {
            selectedPreview = {scope,key,generation,video,labels,hash:location.hash};
            trackHome(selectedPreview,url);
          }
          const action = active && saved ? finishForeground(scope,file) : '';
          if (listeners.signal.aborted || el.parentNode !== slot) return;
          onFrame();
          if (action && current(scope)) onAction(action);
        };
        // A tab switch can discard the frame callback while the authorized
        // foreground player keeps advancing. A clock tick alone is not enough.
        if (checkPixels && !restoringFrame && el.requestVideoFrameCallback) {
          let lastTime;
          const progress = () => {
            if (ready || listeners.signal.aborted) return;
            if (!active || live !== file || !slot.isConnected || el.parentNode !== slot ||
                document.hidden || el.paused || el.seeking || el.error || el.ended ||
                originalSource(el) !== url || el.readyState < 2 || !el.videoWidth || !el.videoHeight ||
                !current(scope) || !window.hauauPrivateGalleryConnection.owns(scope)) {
              lastTime = undefined;
              return;
            }
            const time = el.currentTime;
            if (time > lastTime && drawable(el,false)) presented();
            lastTime = time;
          };
          const options = {signal:listeners.signal};
          el.addEventListener('timeupdate',progress,options);
          el.addEventListener('seeking',()=>{lastTime=undefined;},options);
          document.addEventListener?.('visibilitychange',progress,options);
        }
        // The authorized swipe frame underneath stays visible until this
        // element has actually presented, including a buffered video.
        if ((covered || finishPoster) && !reuse && !adopting && !claimed) el.style.opacity = '0';
        if (!video) (photoReady || el.decode()).then(() => {
          if (listeners.signal.aborted || el.parentNode !== slot) return;
          el.style.opacity = '';
          if (restoringFrame) presented();
          else requestAnimationFrame(presented);
        }, () => {});
        else if (restoringFrame && file.waitForMotion) {
          el.style.opacity = '0';
          movingVideo(el,listeners.signal,presented);
        } else if (restoringFrame) {
          // A render-blocked document cannot deliver a compositor callback.
          // Keep the startup card until the adopted decoder has actual pixels.
          let checking = false;
          const check = () => {
            if (checking || ready || listeners.signal.aborted || el.readyState < 2 || el.seeking) return;
            checking = true;
            window.hauauReloadCard.decodedFrame(el,() => {
              checking = false;
              if (el.readyState >= 2 && !el.seeking) presented();
            });
          };
          for (const event of ['loadeddata','seeked','playing'])
            el.addEventListener(event,check,{signal:listeners.signal});
          check();
        } else if (el.requestVideoFrameCallback) {
          const frame = () => {
            if (el.seeking) el.addEventListener('seeked',queue,{once:true,signal:listeners.signal});
            else presented();
          };
          const queue = () => el.requestVideoFrameCallback(frame);
          queue();
        }
        else if (el.readyState >= 2 && !el.seeking) requestAnimationFrame(presented);
        else el.addEventListener('loadeddata',presented,{once:true,signal:listeners.signal});
      }
      const action = saved && active && ((reuse && !restoringFrame) || !onFrame) ? finishForeground(scope,file) : '';
      if (video ? el.error : el.complete && !el.naturalWidth) onError();
      if (action && current(scope)) onAction(action);
    }
    if (diskMount && sized()) attach();
    else observer.observe(slot);
    return (foreground,nextPoster = poster) => {
      if (typeof foreground === 'boolean') {
        if (video && nextPoster !== poster && !listeners.signal.aborted) {
          setPoster(el,poster = nextPoster);
        }
        return setActive(foreground);
      }
      observer.disconnect();
      if (listeners.signal.aborted) return;
      if (pendingMount?.file === file) pendingMount = null;
      listeners.abort();
      if (prepared && !claimed) return;
      el.style.opacity = '';
      if (live === file) { saveVideo(file); live = null; }
      if (video) window.hauauHeroSound?.silence(el);
      if (video) el.pause();
      el.remove();
      if (!el.error && navigator.onLine && window.hauauPrivateGalleryConnection.owns(scope)) {
        if (video) {
          if (pausedVideo && pausedVideo !== file) {
            pausedVideo.element.removeAttribute('src');
            pausedVideo.element.load();
          }
          pausedVideo = file;
        } else if (file.proof && el.naturalWidth > 0) {
          if (pausedPhoto && pausedPhoto !== file) pausedPhoto.element.removeAttribute('src');
          pausedPhoto = file;
        }
      }
    };
  }
  window.hauauPrivateGalleryStart = {
    // Safari can clear the outgoing video's surface before replacing the
    // document. Keep its exact frame in the old slot only, never in storage.
    holdExitFrame(identity) {
      const file = live || early;
      if (!file?.video || document.hidden || !current(file.scope) ||
          identity !== JSON.stringify([file.scope,file.key,file.generation])) return;
      const el = file.element;
      if (!el.isConnected || el.style.opacity === '0' || el.paused || el.error || el.seeking || el.readyState < 2 ||
          !el.videoWidth || !el.videoHeight || el.videoWidth * el.videoHeight > 3840 * 2160 ||
          originalSource(el) !== file.url) return;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.bottom <= 0 || rect.top >= innerHeight) return;
      const frame = document.createElement('canvas');
      frame.width = el.videoWidth;
      frame.height = el.videoHeight;
      frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none;z-index:1;transform:translateZ(0)';
      frame.getContext('2d').drawImage(el,0,0);
      el.after(frame);
      return frame;
    },
    soundVideo(id) {
      if (live?.video && JSON.parse(live.scope)[3] === id && current(live.scope) &&
          window.hauauPrivateGalleryConnection.owns(live.scope)) return live.element;
      return null;
    },
    mount,dropVideo,takeSwipe,releaseSwipe,finishForeground,ownsSwipe:element => borrowed.has(element),
    refreshOwnerPortrait: () => early?.refreshOwnerPortrait?.(),rememberOwner,
    portraitRevision,
    rememberPortrait(scope,source,cover,revision) {
      if (!current(scope) || !source || !/^[a-f0-9]{64}$/.test(cover) || !/^[a-f0-9]{64}$/.test(revision)) return false;
      // One tab, one last displayed owner portrait. Keep only the two hashes
      // and the live revision, never its original address or additional pixels.
      try { sessionStorage.setItem(portraitMarker,JSON.stringify({scope,source,cover,revision})); return true; }
      catch (_) { return false; }
    },
    ownerHomePortrait(viewer,id,revision,pending) {
      if (!saved || window.privateHomeAvatar?.() !== id || !current(saved.scope)) return;
      const [project,uid,login,avatar] = JSON.parse(saved.scope);
      if (id !== avatar || viewer !== JSON.stringify({project,uid,login})) return;
      if (pending && homePortraitRevision === undefined) return;
      homePortraitRevision = pending ? null : revision;
      early?.refreshOwnerPortrait?.();
    },
    selectHomePreview(file,element) {
      if (!current(file.scope)) return;
      trackHome(file);
      const hint = {...file,hash:location.hash};
      selectedPreview = file.video && element && typeof WeakRef === 'function'
        ? {...hint,player:new WeakRef(element)} : hint;
      const connection = read(sessionStorage,marker);
      if (connection?.scope !== file.scope || !file.video) rememberDiskSelection(hint,element);
      if (connection?.scope === file.scope) {
        const previous = connection.homeFile;
        if (previous?.scope === file.scope && previous.hash === location.hash &&
            previous.key === file.key && previous.generation === file.generation && previous.video === file.video &&
            connection.key === file.key && connection.generation === file.generation &&
            JSON.stringify(previous.labels) === JSON.stringify(file.labels)) return;
        sessionStorage.setItem(marker,JSON.stringify({...connection,key:file.key,generation:file.generation,homeFile:hint}));
      }
    },
    restoringHome(id) { return !!saved && window.privateHomeAvatar?.() === id && JSON.parse(saved.scope)[3] === id; },
    dismiss(id,homeOnly = false) {
      // Home can prepare behind a favorite detail for this same avatar.
      // Only its own route may dismiss the Home startup surface.
      if (homeOnly && !['','#','#/','#/home'].includes(location.hash.split('?')[0])) return;
      if (selectedPreview && JSON.parse(selectedPreview.scope)[3] === id) {
        const {scope,video} = selectedPreview;
        if (homeOnly && !saved && video === false && wasOwner(scope) &&
            sameMemberHome(scope) && route() === null) {
          neighborPhoto = scope;
        } else {
          if (neighborPhoto === scope) neighborPhoto = null;
          window.hauauPrivateGalleryConnection.leaveHome?.(scope);
        }
        selectedPreview = null;
      }
      if (saved && JSON.parse(saved.scope)[3] === id) stop();
      else if (visibleOwner && JSON.parse(visibleOwner)[3] === id) releaseOwner();
    },
    get hasLiveHomeFile() {
      return restoredProfile?.homeCheck === 'checking' || restoredProfile?.homeCheck === 'confirmed';
    },
    get transferDecodeRemaining() {
      return transferDecodeUntil && this.pending && current(saved.scope)
        ? Math.max(0,transferDecodeUntil - performance.now()) : 0;
    },
    get pending() {
      // The owner renderer mounts the same verified file in its own shell.
      // Let that complete frame release the paint fence before Flutter adopts it.
      return !!saved && !early?.presented && !early?.element.closest('#home-start[data-owner-avatar]');
    }
  };
  window.addEventListener('offline', () => dropVideo());
  window.addEventListener('pagehide', () => dropVideo());
  function releaseOwner() {
    const scope = visibleOwner;
    visibleOwner = null;
    if (scope && window.hauauPrivateGalleryConnection.owns?.(scope)) window.hauauPrivateGalleryConnection.end(scope === neighborPhoto);
  }
  function leaveStart() {
    releaseNeighborPhoto();
    if (!saved) return releaseOwner();
    saveVideo(early);
    stop();
  }
  function invalidate() {
    if (neighborPhoto && !sameMemberHome(neighborPhoto)) releaseNeighborPhoto();
    if (selectedPreview && !current(selectedPreview.scope)) {
      window.hauauPrivateGalleryConnection.leaveHome?.(selectedPreview.scope);
      selectedPreview = null;
    }
    if (saved && !current(saved.scope)) leaveStart();
    else if (!saved && visibleOwner && !current(visibleOwner)) releaseOwner();
    else early?.refreshOwnerPortrait?.();
  }
  // Flutter can replace the hash through the History API without hashchange.
  window.navigation?.addEventListener('currententrychange',invalidate);
  window.addEventListener('hauau-start-tab',leaveStart);
  for (const event of ['hashchange','storage','offline','hauau-avatar-viewer']) window.addEventListener(event,invalidate);
  window.addEventListener('pagehide',event => {
    const markerData = read(sessionStorage,marker);
    if (event.persisted) return;
    // The visible, decoded neighbour can still belong to a spare worker.
    // Preserve just its identity. Never associate it with the other port.
    if (selectedPreview?.video && selectedPreview.scope !== markerData?.scope &&
        typeof avatarPlayback !== 'undefined' && avatarPlayback.desktopSafari &&
        sameHomeRoute(selectedPreview) && window.privateHomeAvatar?.() && current(selectedPreview.scope)) {
      rememberDiskSelection(selectedPreview,selectedPreview.player?.deref());
      return;
    }
    if (!markerData) return;
    function visible(file) {
      const el = file?.element;
      if (!el?.isConnected || el.style.opacity === '0') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight &&
        (file.video ? el.readyState >= 2 && !el.seeking : el.naturalWidth > 0);
    }
    let file = live || early;
    if (!visible(file)) file = null;
    const player = selectedPreview?.player?.deref();
    if (player && selectedPreview.scope === markerData.scope && selectedPreview.hash === location.hash &&
        current(selectedPreview.scope) && (!file || file.scope !== selectedPreview.scope ||
          file.key !== selectedPreview.key || file.generation !== selectedPreview.generation)) {
      const preview = {...selectedPreview,element:player};
      if (visible(preview)) file = preview;
    }
    if (!file) {
      const preview = selectedPreview?.scope === markerData.scope ? selectedPreview : markerData.homeFile;
      if (sameHomeRoute(preview) && preview?.scope === markerData.scope && current(preview.scope)) file = preview;
    }
    if (!file && saved?.scope === markerData.scope && current(saved.scope)) {
      sessionStorage.setItem(checkpoint,JSON.stringify({...saved,at:Date.now()}));
      return;
    }
    if (!file || markerData.scope !== file.scope || !current(file.scope)) return;
    // The profile view may have released its own navigation hint. Record only
    // the still signed-in viewer that actually presented this private file.
    const viewer = JSON.parse(window.hauauAvatarViewer?.() || 'null');
    if (viewer) {
      const loginKey = 'hauau.profile.login.'+viewer.project;
      const prior = read(localStorage,loginKey);
      if (prior && (prior.uid !== viewer.uid || prior.login !== viewer.login)) return;
      localStorage.setItem(loginKey,JSON.stringify({...viewer,member:true}));
    }
    if (file.element) saveVideo(file);
    const nav = document.querySelector('.hauau-start-nav');
    const bottom = nav?.getBoundingClientRect().height || 0;
    const {scope,key,generation,video} = file;
    sessionStorage.setItem(checkpoint,JSON.stringify({scope,key,generation,video,name:markerData.name,
      hash:location.hash,labels:file.labels || saved?.labels,layout:{bottom},at:Date.now()}));
  });
  try {
    // A discarded document can lose its final pagehide. This is only a file
    // lookup: the worker still verifies this login, grant and generation.
    const reloading = performance.getEntriesByType('navigation')[0]?.type === 'reload';
    const age = Date.now() - saved?.at;
    if (!reloading || !saved || saved.hash !== location.hash ||
        !(age >= 0 && age <= 5000) || !current(saved.scope)) saved = null;
    const diskOnly = saved?.diskOnly === true ? saved : null;
    if (diskOnly || !saved?.layout || !saved.labels) saved = null;
    if (!saved && reloading) {
      const markerData = read(sessionStorage,marker), last = markerData?.homeFile;
      // A neighbouring file can be promoted after its disk-only checkpoint.
      // Try the live worker only for that same video, never an older selection.
      const matching = !diskOnly || (diskOnly.video && last?.video && diskOnly.scope === last.scope &&
        diskOnly.key === last.key && diskOnly.generation === last.generation);
      if (matching && sameHomeRoute(last) && last?.labels && last.scope === markerData.scope && last.key === markerData.key &&
          last.generation === markerData.generation && current(last.scope)) {
        saved = {...last,name:markerData.name,hash:location.hash,at:Date.now(),layout:{bottom:64}};
      }
    }
    // Keep only the identity for one speculative generation check. No URL,
    // secret or profile passes through this hint. The worker may clear saved
    // on a cold miss before Flutter starts its private access subscriptions.
    const hint = saved || diskOnly;
    if (hint?.video === true && macHome(hint.scope)) {
      const {scope,key,generation} = hint;
      const [project,uid,login,avatar] = JSON.parse(scope);
      const account = JSON.stringify({project,uid,login});
      const eligible = () => macHome(scope) && window.hauauAvatarViewer?.() === account &&
        !restoredProfile && typeof key === 'string' && key &&
        typeof generation === 'string' && !!generation;
      const matches = () => eligible() && !awaitingTransfer;
      // Reading the identity only reserves layout. Dart also checks the
      // generation asynchronously. Only the actual claim below wins the
      // race with an outstanding SDK import, disk read or worker miss.
      let requested = false;
      window.hauauPrepareHomeMedia = async (app,loadFunctions) => {
        delete window.hauauPrepareHomeMedia;
        try {
          if (!eligible() || !window.hauauVideoGeneration || !uid || !Number.isSafeInteger(login) ||
              !avatar || avatar.includes('/') || app.name !== '[DEFAULT]' || app.options.projectId !== project ||
              !config.options.appId || app.options.appId !== config.options.appId) return;
          let result, closed = false;
          const release = () => {
            closed = true;
            delete window.hauauTakeHomeMedia;
            checkAfterMiss = null;
          };
          const expiry = setTimeout(release,3000);
          window.hauauTakeHomeMedia = (target,file,version) => {
            if (closed || target !== scope || file !== key || version !== generation) return null;
            clearTimeout(expiry);
            release();
            if (!result || !matches()) return null;
            return result.then(data => matches() ? data : null);
          };
          const [sdk,version] = await Promise.all([loadFunctions(),window.hauauVideoGeneration(scope,key)]);
          if (closed || !sdk || version !== generation || !eligible()) return;
          const read = sdk.httpsCallable(sdk.getFunctions(app,'us-central1'),'avatarAccess');
          const issue = () => {
            checkAfterMiss = null;
            if (closed || result || !matches()) return;
            try {
              result = read({avatarId:avatar,action:'media',key,offset:0,videoCache:true,knownGeneration:generation})
                .then(response => response.data).catch(() => null);
            } catch (_) { /* Dart can still perform the check. */ }
          };
          if (saved && !requested) checkAfterMiss = issue;
          else issue();
        } catch (_) { /* Dart still runs its normal foreground check. */ }
      };
      window.hauauTakeHomeDiskHint = (viewer,id) => {
        if (window.hauauAvatarViewer?.() === undefined) return '';
        delete window.hauauTakeHomeDiskHint;
        delete window.hauauPrepareHomeMedia;
        if (id !== avatar || viewer !== account || !matches()) return '';
        requested = true;
        checkAfterMiss?.();
        return JSON.stringify([scope,key,generation]);
      };
    }
    const ownerResume = !!saved && wasOwner(saved.scope);
    const home = !!saved && !!window.privateHomeAvatar?.();
    if (!saved || !window.hauauPrivateGalleryConnection.resume(saved.scope,saved.name,saved.key,saved.generation,
        resume,ownerResume,ownerResume,home,home && saved.video === false)) {
      saved = null;
    } else {
      if (home) {
        // This promise coordinates drawing only. The worker supplies the
        // private bytes and grant; a stored selection cannot display media.
        window.hauauPrivateGalleryStart.homeFrame = new Promise(resolve => { releaseHomeFrame = resolve; });
      }
      const checkpointFile = saved;
      awaitingTransfer = home && window.hauauPrivateGalleryConnection.transferring && !restoredProfile;
      window.hauauOwnerPhoto?.usePrivateFavorite?.(checkpointFile.scope);
      window.hauauPrivateGalleryStart.takeNeighbor = async (viewer,avatar,revision,source) => {
        const [project,uid,login,id,version] = JSON.parse(checkpointFile.scope);
        if (saved !== checkpointFile || avatar !== id || version !== revision ||
            viewer !== JSON.stringify({project,uid,login})) return '';
        // A new Safari worker must verify the transferred file first. Flutter
        // can reach this point before even the first worker response. Share
        // that check, never the paint promise (it can depend on Flutter).
        if (awaitingTransfer) {
          let timer;
          // Use only the remainder of the existing Home transfer window.
          const remaining = 2500 - performance.now();
          if (remaining <= 0) return '';
          const timeout = new Promise(resolve => { timer = setTimeout(resolve,remaining); });
          await Promise.race([waitForFile(),timeout]);
          clearTimeout(timer);
          if (awaitingTransfer || !window.hauauPrivateGalleryConnection.owns(checkpointFile.scope)) return '';
        } else if (fileConfirmation) await fileConfirmation.promise;
        const data = restoredProfile;
        if (!data || saved !== checkpointFile || !current(checkpointFile.scope) ||
            window.hauauAvatarViewer?.() !== viewer || data.sourceRevision !== source ||
            data.profile.confirmedKey !== checkpointFile.key || data.profile.generation !== checkpointFile.generation) return '';
        return JSON.stringify(data.profile);
      };
      controlsReady = new Promise(resolve => {
        const ready = () => {
          if (!window.hauauReloadCard || !window.hauauFeedControls || !document.getElementById('home-intro')) return;
          delete window.hauauPrivateGalleryStart.shellReady;
          resolve();
        };
        // The card template is sufficient. Unrelated deferred list scripts can
        // finish later without delaying a verified and already decoded medium.
        if (document.readyState === 'loading') {
          window.hauauPrivateGalleryStart.shellReady = ready;
          document.addEventListener('DOMContentLoaded',() => window.hauauPrivateGalleryStart.shellReady?.(),{once:true});
        } else ready();
      });
      // The live grant or the Flutter gate settles this request. A slow
      // confirmation must still be able to publish the authorized first frame.
    }
  } catch (_) { saved=null; }

  // While Flutter restores public Home, the tab's existing private worker
  // can confirm its last selected neighbour. This path paints no private UI.
  try {
    const hint = read(sessionStorage,marker);
    if (saved || !hint?.key || !hint.generation || !navigator.onLine ||
        performance.getEntriesByType('navigation')[0]?.type !== 'reload') return;
    const [project,uid,login,id,version] = JSON.parse(hint.scope);
    const account = JSON.stringify({project,uid,login});
    // Flutter can temporarily replace #/home with / while the check is
    // running. Only follow those aliases for the same signed-in Home.
    const homeAliases = typeof avatarPlayback !== 'undefined' &&
      (avatarPlayback.desktopSafari || avatarPlayback.macChromium);
    const onHome = () => homeAliases ? window.memberHomeLogin?.() === account : location.hash === '#/home';
    if (project !== config.options.projectId || !uid || !login || !onHome() || route() !== null) return;
    const connection = window.hauauPrivateGalleryConnection;
    const last = hint.homeFile;
    const ownerPhoto = !!(typeof avatarPlayback !== 'undefined' && avatarPlayback.macChromium &&
      last?.video === false && last.scope === hint.scope && last.key === hint.key &&
      last.generation === hint.generation && wasOwner(hint.scope));
    let accept, result, ended = false, timer;
    const ready = new Promise(resolve => { accept = resolve; });
    function end(keepPhoto = false) {
      if (ended) return;
      ended = true;
      result = null;
      clearTimeout(timer);
      accept();
      if (connection.owns(hint.scope)) {
        if (keepPhoto) neighborPhoto = hint.scope;
        connection.end(keepPhoto);
      }
    }
    const started = connection.resume(hint.scope,hint.name,hint.key,hint.generation,data => {
      if (ended) return;
      // Flutter must receive a fresh version check even if the worker has
      // a continuous guard for this file. Never hand off its interim reply.
      if (ownerPhoto && !data.stop && (data.homeWaiting || data.homeCheck === 'checking')) return;
      if (data.stop || !data.profile || !data.url || data.sourceRevision === undefined) {
        result = null;
        return end();
      }
      result = data;
      clearTimeout(timer);
      timer = setTimeout(end,10000);
      accept();
    },true,wasOwner(hint.scope),ownerPhoto,ownerPhoto);
    if (!started) return;
    if (!result && !ended) timer = setTimeout(end,2000);
    window.hauauPrivateGalleryStart.takeNeighbor = async (viewer,avatar,revision,source) => {
      if (ended || avatar !== id || viewer !== account || revision !== version) return '';
      await ready;
      const selected = homeAliases ? route() : null;
      const valid = !ended && navigator.onLine && onHome() && (!selected || selected === id) &&
        window.hauauAvatarViewer?.() === account && connection.owns(hint.scope) &&
        result?.sourceRevision === source && result.profile.confirmedKey === hint.key &&
        result.profile.generation === hint.generation && result.profile.version === revision;
      const response = valid ? JSON.stringify(result.profile) : '';
      end(valid && ownerPhoto && result.profile.state === 'granted' && result.profile.isOwner === true &&
        sameMemberHome(hint.scope) && result.profile.media?.some(item => item.type === 'image' && item.key === hint.key));
      return response;
    };
  } catch (_) { /* A missing worker follows the foreground access path. */ }
})();
