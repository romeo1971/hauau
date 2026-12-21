// The worker keeps Firebase's authenticated connection across a page reload.
let galleryApp, galleryReady;
const ownerWatches = new Map();

// A warm scope keeps its server-backed subscriptions across a document handoff.
// Each guard holds a lease. Closing a scope also revokes every outstanding grant.
function ownerWatchesFor(scope, auth, db, matches, uid, id) {
  const existing = ownerWatches.get(scope);
  if (existing) return existing;
  const feed = db.collection('avatars').doc(id);
  const documents = {
    avatar:feed, user:db.collection('users').doc(uid),
    member:feed.collection('avatarMembers').doc(uid), access:feed.collection('accessState').doc('current')
  };
  const snapshots = new Map(), listeners = new Set(), subscriptions = [];
  let holds = 0, closed = false, timer;
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    ownerWatches.delete(scope);
    watches.lastFile = null;
    for (const unsubscribe of subscriptions) unsubscribe();
    snapshots.clear();
    for (const entry of [...listeners]) entry.fail();
    listeners.clear();
  }
  function publish(name,snapshot) {
    if (closed) return;
    snapshots.set(name,snapshot);
    for (const entry of [...listeners]) if (entry.name === name) entry.receive(snapshot);
  }
  const watches = {
    retain() { ++holds; clearTimeout(timer); },
    release() {
      if (--holds === 0 && !closed) timer = setTimeout(close,2500);
    },
    close,
    subscribe(name,receive,fail) {
      if (closed) { fail(); return () => {}; }
      const entry = {name,receive,fail};
      listeners.add(entry);
      if (snapshots.has(name)) receive(snapshots.get(name));
      return () => listeners.delete(entry);
    }
  };
  ownerWatches.set(scope,watches);
  galleryReady.then(() => {
    if (closed) return;
    if (!matches(auth.currentUser)) return close();
    subscriptions.push(auth.onAuthStateChanged(user => { if (!matches(user)) close(); }));
    for (const [name,ref] of Object.entries(documents)) {
      subscriptions.push(ref.onSnapshot({includeMetadataChanges:true}, snapshot => {
        if (closed) return;
        if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
          if (snapshots.has(name)) close();
          return;
        }
        publish(name,snapshot);
      },() => {
        // A former owner can still use the server's ordinary visitor path.
        // Any previously verified document losing its listener revokes immediately.
        if (!snapshots.has(name) && (name === 'avatar' || name === 'user')) publish(name,null);
        else close();
      }));
    }
  }).catch(close);
  return watches;
}
function ownerFiles(row) {
  const images = Array.isArray(row?.imageUrls) ? row.imageUrls : [];
  const cover = row?.avatarImageUrl || images[0], video = row?.training?.heroVideoUrl;
  return {urls:new Set([cover,...images.filter(url => row?.imageTimeline?.explorerVisible?.[url] === true),video]),
    portrait:row?.avatarImageUrl || images.find(url => typeof url === 'string' && url.length),video};
}
function ownerFileIdentity(row) {
  const {urls,portrait,video} = ownerFiles(row);
  return JSON.stringify([row?.userId,row?.isPublic,row?.deleting,...urls,portrait,video]);
}
async function digest(parts) {
  const bytes = new TextEncoder().encode(JSON.stringify(parts));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return Array.from(hash,b => b.toString(16).padStart(2,'0')).join('');
}
// Only overlap a new Storage read with the live snapshots. A path from a
// previous worker carries no profile, generation or authorization.
async function warmOwnerMetadata(app,prior,id,key,path,current) {
  let ref;
  if (prior?.key === key) ref = prior.ref;
  else {
    if (typeof path !== 'string' || !path.startsWith('avatars/'+id+'/') ||
        path.split('/').some(part => !part || part === '.' || part === '..') ||
        await digest([path]) !== key || !current()) return null;
    ref = app.storage().ref(path);
    if (ref.fullPath !== path || ref.bucket !== app.options.storageBucket) return null;
  }
  if (!current()) return null;
  return {ref,metadata:await ref.getMetadata().catch(() => null)};
}
// Owner reads use the existing Firestore and Storage owner rules. A browser
// marker only selects this route. It cannot grant access to a cached file.
async function ownerGallery(app,watches,uid,id,version,key,generation,ownerReads,path,current) {
  const warm = warmOwnerMetadata(app,watches.lastFile,id,key,path,current).catch(() => null);
  const [avatar,user] = await ownerReads;
  if (!avatar || !user?.data()) return null;
  const row = avatar.data();
  if (avatar.metadata.fromCache || avatar.metadata.hasPendingWrites || !row ||
      row.userId !== uid || row.deleting || row.isPublic !== false) return null;
  const {urls,portrait,video} = ownerFiles(row);
  const storage = app.storage();
  const media = [];
  let selected;
  for (const url of urls) {
    if (typeof url !== 'string' || !url) continue;
    const ref = storage.refFromURL(url);
    if (ref.bucket !== app.options.storageBucket || !ref.fullPath.startsWith('avatars/'+id+'/')) return null;
    const itemKey = await digest([ref.fullPath]);
    media.push({key:itemKey,type:url === video ? 'video' : 'image'});
    if (itemKey === key) selected = ref;
  }
  if (!selected) return null;
  const prior = await warm;
  if (!current()) return null;
  const clip = media.find(item => item.type === 'video' && item.key === key);
  const [metadata, ownerPortraitRevision, poster] = await Promise.all([
    prior && prior.ref.bucket === selected.bucket && prior.ref.fullPath === selected.fullPath
      ? prior.metadata : selected.getMetadata(),
    portrait ? digest([id,portrait]) : null,
    clip && selected.fullPath.startsWith('avatars/'+id+'/videos/') ? (async () => {
      if (!self.hauauOwnerVideoPoster) importScripts('owner-video-poster.js?v=1');
      return self.hauauOwnerVideoPoster(app,id,video);
    })().catch(() => undefined) : null
  ]);
  if (!metadata || String(metadata.generation) !== generation || user.metadata.fromCache || user.metadata.hasPendingWrites) return null;
  if (poster) clip.poster = poster;
  const favorites = user.data()?.favoriteAvatarIds;
  const profile = {state:'granted',isOwner:true,version,media,confirmedKey:key,generation,ownerPortraitRevision,
    name:row.nickname || row.firstName || 'Avatar',bio:row.shortBio || '',greeting:row.greetingText || '',
    favorite:Array.isArray(favorites) && favorites.includes(id)};
  return {profile,ref:selected};
}
self.hauauGalleryAuthorization = ({scope,options,sdk}) => {
  const [project,uid,login,id,version] = JSON.parse(scope);
  if (project !== options.projectId || !/^\d+\.\d+\.\d+$/.test(sdk)) return null;
  if (!galleryApp) {
    const base = 'https://www.gstatic.com/firebasejs/' + sdk + '/firebase-';
    importScripts(...['app','auth','firestore','functions'].map(service => base + service + '-compat.js'));
    galleryApp = firebase.initializeApp(options);
  }
  if (galleryApp.options.appId !== options.appId || galleryApp.options.projectId !== project) return null;
  const auth = galleryApp.auth(), db = galleryApp.firestore();
  galleryReady ??= new Promise(resolve => {
    const unsubscribe = auth.onAuthStateChanged(() => { unsubscribe(); resolve(); });
  });
  const matches = user => user && !user.isAnonymous && user.uid === uid &&
    Date.parse(user.metadata.lastSignInTime) === login;
  let serial = 0, subscriptions = [], held, activeOwnerKey;
  function warm() {
    if (held && ownerWatches.get(scope) === held) return held;
    held?.release();
    held = ownerWatchesFor(scope,auth,db,matches,uid,id);
    held.retain();
    return held;
  }
  function end() {
    ++serial;
    activeOwnerKey = null;
    for (const unsubscribe of subscriptions) unsubscribe();
    subscriptions = [];
    held?.release();
    held = null;
  }
  function clear() {
    const shared = ownerWatches.get(scope);
    end();
    shared?.close();
  }
  function ownerPath(key) {
    if (!key || key !== activeOwnerKey || !held || ownerWatches.get(scope) !== held ||
        !matches(auth.currentUser) || held.lastFile?.key !== key) return null;
    return held.lastFile.ref.fullPath;
  }
  return {end, clear, warm, ownerPath,
  async resume(key,generation,send,neighbor = false,ownerHint = false, home = false, path = null) {
    end();
    const live = ownerHint ? warm() : null;
    const turn = serial;
    const deny = () => { if (turn === serial) { end(); send(null); } };
    try {
      await galleryReady;
      if (turn !== serial) return;
      if (!matches(auth.currentUser)) return deny();
      if (!live) subscriptions.push(auth.onAuthStateChanged(user => { if (!matches(user)) deny(); }));
      const feed = db.collection('avatars').doc(id);
      let profile, selected, member, revision, sourceRevision, ownerFavorite, ownerPortrait, emitted = false;
      const needsMembership = () => profile.isOwner !== true && profile.passwordless !== true;
      function publish() {
        if (turn !== serial || !profile || emitted || ((neighbor || ownerHint) && (!member || !revision))) return;
        if (home && ownerFavorite === undefined) return;
        if (home && needsMembership() && !ownerFavorite) return deny();
        // A server-confirmed owner read also requires both live access signals.
        // Visitors have the server gallery's transactional membership check.
        if (!matches(auth.currentUser) || member?.blocked || (revision && revision !== version) ||
            (member && needsMembership() && (!member.joined || member.version !== version))) return deny();
        emitted = true;
        if (selected && profile.isOwner) {
          live.lastFile = {key,ref:selected};
          activeOwnerKey = key;
        }
        if ((profile.isOwner || home) && ownerFavorite !== undefined) profile.favorite = ownerFavorite;
        send(profile,sourceRevision);
      }
      function subscribe(name,ref,receive) {
        if (turn !== serial) return;
        const stop = live ? live.subscribe(name,receive,deny) :
          ref.onSnapshot({includeMetadataChanges:true},receive,deny);
        if (turn === serial) subscriptions.push(stop);
        else stop();
      }
      function watch(name,ref, accept, forget) {
        let confirmed = false;
        subscribe(name,ref,snapshot => {
          if (turn !== serial) return;
          if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
            if (confirmed) deny();
            else forget();
            return;
          }
          confirmed = true;
          accept(snapshot.data() || {});
          publish();
        });
      }
      watch('member',feed.collection('avatarMembers').doc(uid), value => {
        member = value;
        if (value.blocked || (emitted && needsMembership() && (!value.joined || value.version !== version))) deny();
      },() => { member = null; });
      watch('access',feed.collection('accessState').doc('current'), value => {
        const source = value.sourceRevision;
        const stamp = source?.seconds === undefined ? String(source ?? '') : source.seconds + '.' + source.nanoseconds;
        if (sourceRevision !== undefined && sourceRevision !== stamp) return deny();
        sourceRevision = stamp;
        revision = value.revision || 'initial';
        if (revision !== version) deny();
      },() => { revision = null; });
      function favorite(row) {
        ownerFavorite = row?.favoriteAvatarIds?.includes(id) === true;
        if (home && emitted) {
          if (needsMembership() && !ownerFavorite) return deny();
          profile.favorite = ownerFavorite;
        }
      }
      if (home && !ownerHint) {
        watch('user',db.collection('users').doc(uid),favorite,() => { ownerFavorite = undefined; });
      }
      if (turn !== serial) return;
      if (ownerHint) {
        try {
          if (!galleryApp.storage) importScripts('https://www.gstatic.com/firebasejs/' + sdk + '/firebase-storage-compat.js');
          const ownerReads = Promise.all(['avatar','user'].map(name => new Promise(resolve => {
            if (turn !== serial) return resolve(null);
            let first = true, identity;
            subscriptions.push(() => resolve(null));
            subscribe(name,null,snapshot => {
              const row = snapshot?.data();
              // Keep the live owner's portrait if the callable must verify the
              // selected file (including older rows without isPublic).
              if (name === 'avatar' && row?.userId === uid && !row.deleting &&
                  (row.isPublic === false || row.isPublic == null)) {
                ownerPortrait = ownerFiles(row).portrait || null;
              }
              if (name === 'user') { favorite(row); publish(); }
              const next = name === 'avatar' ? ownerFileIdentity(row) : !!row;
              if (!first && identity !== next) return deny();
              first = false;
              identity = next;
              resolve(snapshot);
            });
          })));
          const hint = home && neighbor && ownerHint === true ? path : null;
          const owner = await ownerGallery(galleryApp,live,uid,id,version,key,generation,ownerReads,hint,
            () => turn === serial && matches(auth.currentUser));
          profile = owner?.profile;
          selected = owner?.ref;
        } catch (_) { /* Unsupported legacy URLs still use the server gallery. */ }
        if (turn !== serial) return;
      }
      if (!profile) {
        const read = galleryApp.functions('us-central1').httpsCallable('avatarAccess');
        const [result, portrait] = await Promise.all([
          read({avatarId:id,action:'open',key,knownGeneration:generation,version}),
          typeof ownerPortrait === 'string' ? digest([id,ownerPortrait]).catch(() => undefined) : ownerPortrait
        ]);
        profile = result.data;
        if (profile?.state === 'granted' && profile.isOwner === true &&
            !('ownerPortraitRevision' in profile) && portrait !== undefined) {
          profile = {...profile,ownerPortraitRevision:portrait};
        }
      }
      if (turn !== serial) return;
      if (profile?.state !== 'granted' || profile.version !== version || profile.confirmedKey !== key ||
          profile.generation !== generation || !profile.media?.some(item => item.key === key)) return deny();
      publish();
    } catch (_) { deny(); }
  }};
};
