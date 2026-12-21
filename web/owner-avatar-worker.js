// The bounded owner head has one authenticated listener and one independent
// port per tab. Other queries retain their tab-specific reload handoff.
const sdk = new URL(self.location.href).searchParams.get('sdk');
if (!/^\d+\.\d+\.\d+$/.test(sdk)) throw new Error('Unknown Firebase SDK');
const base = 'https://www.gstatic.com/firebasejs/' + sdk + '/firebase-';
importScripts(base + 'app-compat.js', base + 'auth-compat.js');

let app;
let disconnect, reattach, joinHead;
let hasOpenedList = false;
function projectFavoritePage(membership, requested) {
  const pages = Math.ceil(membership.length / 10);
  const page = Math.max(0, Math.min(requested, pages - 1));
  const slice = membership.slice(page * 10, page * 10 + 10);
  const ids = [...new Set(slice.filter(id => id.length > 0 && id.length <= 1500 && !id.includes('/')))];
  // Match PublicAvatarService.orderedFavoriteIds, including supplementary code points.
  ids.sort((a,b) => {
    let offset = 0;
    for (const point of a) {
      if (offset >= b.length) return 1;
      const difference = point.codePointAt(0) - b.codePointAt(offset);
      if (difference) return difference;
      offset += point.length;
    }
    return a.length - b.length;
  });
  return {page,pages,ids};
}
self.onconnect = ({ports: [port]}) => {
  let stopAuth, stopList, closed = false;
  let initialRead, expiry, lastRows, detached = false;
  let includeOwnerProfile = false, ownerProfile, favoriteMembership, profileRead, stopProfile;
  let headPorts;
  function send(message) {
    if (headPorts) { for (const client of headPorts.keys()) client.postMessage(message); }
    else if (!detached) port.postMessage(message);
  }
  function publishRows(target) {
    if (detached || closed) return;
    // Older accounts may predate isOnboarded. The confirmed owner head is the
    // same evidence the Flutter onboarding reader uses for these accounts.
    const profile = ownerProfile && {...ownerProfile,onboarded:ownerProfile.onboarded || (lastRows !== undefined && lastRows !== '[]')};
    function publish(client,{needsProfile,page}) {
      const selection = Number.isSafeInteger(page) && favoriteMembership ? projectFavoritePage(favoriteMembership,page) : null;
      if ((lastRows === undefined && !selection) || (needsProfile && !profile)) return client.postMessage(null);
      client.postMessage({...(lastRows !== undefined && {rows:lastRows}),...(profile && {ownerProfile:profile}),
        ...(selection && {favoritePage:selection,favoritePageRequest:page})});
    }
    if (!headPorts) publish(port,{needsProfile:includeOwnerProfile});
    else if (target) publish(target,headPorts.get(target));
    else for (const [client,needsProfile] of headPorts) publish(client,needsProfile);
  }
  function close(message) {
    if (closed) return;
    closed = true;
    clearTimeout(expiry);
    if (disconnect === close) reattach = joinHead = null;
    initialRead?.abort();
    stopList?.();
    stopProfile?.();
    stopAuth?.();
    if (disconnect === close) disconnect = null;
    if (message) send(message);
    if (headPorts) {
      for (const client of headPorts.keys()) client.close();
      headPorts.clear();
    }
    lastRows = ownerProfile = favoriteMembership = undefined;
    port.close();
  }
  const receive = ({data, ports}) => {
    if (data?.homeComments && ports?.length === 1) {
      watchHomeComments(ports[0], data.homeComments);
      return;
    }
    if (data?.railViewer) {
      // Only a warm SDK instance can confirm the previous page's marks.
      // A cold replacement leaves confirmation to the normal page Auth.
      if (closed || stopAuth) return;
      const {options, uid, login, railViewer} = data;
      if (!app && railViewer === 'resume') return close('fallback');
      try {
        app ??= firebase.initializeApp(options);
        if (!uid || !Number.isSafeInteger(login) || app.options.projectId !== options.projectId ||
            app.options.appId !== options.appId) return close('fallback');
        const auth = app.auth();
        stopAuth = auth.onAuthStateChanged(user => {
          if (closed) return;
          const same = user && user === auth.currentUser && !user.isAnonymous &&
            user.uid === uid && Date.parse(user.metadata.lastSignInTime) === login;
          port.postMessage({sameViewer:!!same});
        }, () => close('fallback'));
      } catch (_) { close('fallback'); }
      return;
    }
    if (data?.ownerFeedId) {
      attachOwnerFeed(port, data);
      return;
    }
    if (closed) return;
    if (data === 'stop') return close();
    if (data === 'retainFavorites' && reattach && disconnect === close) {
      detached = true;
      port.close();
      expiry = setTimeout(close,5000);
      return;
    }
    if (stopAuth) return;
    if (data?.warm) {
      try {
        app ??= firebase.initializeApp(data.options);
        if (app.options.projectId !== data.options?.projectId || app.options.appId !== data.options?.appId) return close('fallback');
        if (!firebase.firestore) importScripts(base + 'firestore-compat.js');
      } catch (_) { close('fallback'); }
      return;
    }
    if (joinHead && data?.sharedHead) {
      if (!joinHead(port,data)) close('fallback');
      return;
    }
    if (reattach?.(port,data)) return;
    if (disconnect !== close) disconnect?.('fallback');
    disconnect = close;
    try {
      const {options, uid, login, favoriteIds, ownerPageIds} = data;
      const ids = favoriteIds ?? ownerPageIds;
      includeOwnerProfile = !ids && data.includeOwnerProfile === true;
      if ((favoriteIds !== undefined && ownerPageIds !== undefined) ||
          (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > (favoriteIds ? 10 : 4) ||
            ids.some(id => typeof id !== 'string' || !id || id.includes('/'))))) {
        return close('fallback');
      }
      app ??= firebase.initializeApp(options);
      if (app.options.projectId !== options.projectId || app.options.appId !== options.appId) {
        return close('fallback');
      }
      const auth = app.auth();
      // Load Firestore while Auth restores its persisted user.
      if (!firebase.firestore) importScripts(base + 'firestore-compat.js');
      const matches = user => user && !user.isAnonymous && user.uid === uid && Date.parse(user.metadata.lastSignInTime) === login;
      function readProfile() {
        if ((!headPorts && !includeOwnerProfile) || profileRead || stopProfile || !matches(auth.currentUser)) return;
        const docRef = app.firestore().collection('users').doc(uid);
        function received(doc) {
          if (closed) return;
          if (!matches(auth.currentUser)) return close('fallback');
          const confirmed = !doc.metadata.fromCache && !doc.metadata.hasPendingWrites;
          const profile = confirmed ? doc.data() : undefined;
          ownerProfile = confirmed ? {onboarded:profile?.isOnboarded === true,
            guide:typeof profile?.activeAvatarGuideId === 'string' ? profile.activeAvatarGuideId : null} : undefined;
          favoriteMembership = headPorts && confirmed
            ? (Array.isArray(profile?.favoriteAvatarIds) ? profile.favoriteAvatarIds.filter(id=>typeof id === 'string') : [])
            : undefined;
          publishRows();
        }
        const failed = error => close({error:error.code || 'unknown'});
        if (headPorts) stopProfile = docRef.onSnapshot({includeMetadataChanges:true},received,failed);
        else profileRead = docRef.get({source:'server'}).then(received).catch(failed);
      }
      if (!ids && data.sharedHead && uid && Number.isSafeInteger(login)) {
        headPorts = new Map();
        function attach(client,request) {
          clearTimeout(expiry);
          detached = false;
          const needsProfile = request.includeOwnerProfile === true;
          headPorts.set(client,{needsProfile,page:needsProfile ? request.favoritePage : undefined});
          client.onmessage = ({data:action}) => {
            if (action?.needOwnerProfile) {
              const prior = headPorts.get(client);
              if (!prior) return;
              headPorts.set(client,{needsProfile:true,page:'favoritePage' in action ? action.favoritePage : prior.page});
              if (matches(auth.currentUser)) publishRows(client);
              return;
            }
            if (action !== 'stop' && action !== 'retainFavorites') return;
            headPorts.delete(client);
            client.close();
            if (headPorts.size) return;
            detached = true;
            if (action === 'retainFavorites') expiry = setTimeout(close,5000);
            else close();
          };
        }
        attach(port,data);
        joinHead = (next,request) => {
          if (closed || request.uid !== uid || request.login !== login || request.favoriteIds || request.ownerPageIds ||
              request.options?.projectId !== options.projectId || request.options?.appId !== options.appId ||
              (auth.currentUser && !matches(auth.currentUser))) return false;
          attach(next,request);
          next.postMessage('listening');
          if (request.includeOwnerProfile) { includeOwnerProfile = true; readProfile(); }
          if (matches(auth.currentUser)) publishRows(next);
          return true;
        };
      }
      reattach = (next, request) => {
        if (headPorts || !detached || !matches(auth.currentUser) || auth.currentUser.isAnonymous ||
            request.uid !== uid || request.login !== login || JSON.stringify(request.favoriteIds) !== JSON.stringify(favoriteIds) ||
            JSON.stringify(request.ownerPageIds) !== JSON.stringify(ownerPageIds) ||
            request.options?.projectId !== options.projectId ||
            request.options?.appId !== options.appId) return false;
        clearTimeout(expiry);
        detached = false;
        port = next;
        port.onmessage = receive;
        port.postMessage('listening');
        publishRows();
        return true;
      };
      stopAuth = auth.onAuthStateChanged(async user => {
        if (closed) return;
        if (!matches(user)) return close('fallback');
        if (stopList || initialRead) return;
        try {
          const db = app.firestore();
          readProfile();
          const owned = db.collection('avatars').where('userId', '==', uid);
          let query = ids ? owned.where(firebase.firestore.FieldPath.documentId(),'in',ids)
            : owned.orderBy('createdAt', 'desc').limit(5);
          function deliver(snapshot) {
            const rows = snapshot.docs.map(doc => ({...doc.data(), id: doc.id}));
            const serialized = JSON.stringify(rows, transportValue);
            if (lastRows === serialized) return;
            lastRows = serialized;
            publishRows();
          }
          send('listening');
          if (!ids && !hasOpenedList && typeof db.loadBundle === 'function') {
            hasOpenedList = true;
            initialRead = new AbortController();
            const timeout = setTimeout(() => initialRead.abort(), 3500);
            try {
              const first = await readInitialOwnerList(db, user, initialRead.signal);
              if (closed || !matches(auth.currentUser)) return close('fallback');
              query = first.query;
              deliver(first.snapshot);
            } catch (error) {
              if (closed || !matches(auth.currentUser)) return close('fallback');
              if (error.code === 'permission-denied') return close({error: error.code});
              // The standard SDK listener handles unsupported responses, token
              // refresh and retries with its normal semantics.
            } finally {
              clearTimeout(timeout);
            }
          }
          let firstEvent = true;
          stopList = query.onSnapshot({includeMetadataChanges: true}, snapshot => {
            if (closed) return;
            if (!matches(auth.currentUser)) return close('fallback');
            const justSeeded = firstEvent && lastRows !== undefined;
            firstEvent = false;
            if (snapshot.metadata.fromCache || (headPorts && snapshot.metadata.hasPendingWrites)) {
              if (!justSeeded || snapshot.metadata.hasPendingWrites) {
                lastRows = undefined;
                publishRows();
              }
              return;
            }
            if (snapshot.metadata.hasPendingWrites) return;
            try { deliver(snapshot); } catch (_) { close('fallback'); }
          }, error => close({error: error.code || 'unknown'}));
        } catch (_) { close('fallback'); }
      }, () => close('fallback'));
    } catch (_) { close('fallback'); }
  };
  port.onmessage = receive;
};

// The rail worker survives a short reload. The same listener keeps receiving
// removals and revocations during handoff. No rows go to browser storage.
const discussions = new Map();
function watchHomeComments(port, {project, uid, login, id, epoch, limit}) {
  const key = JSON.stringify([project, uid, login, id, epoch, limit]);
  const auth = app?.auth();
  const matches = () => {
    const user = auth?.currentUser;
    return user && !user.isAnonymous && user.uid === uid &&
      Date.parse(user.metadata.lastSignInTime) === login && app.options.projectId === project;
  };
  let stopAuth, stopRows, expiry, client, latest, closed = false;
  function close(reason) {
    if (closed) return;
    closed = true;
    latest = undefined;
    clearTimeout(expiry);
    if (discussions.get(key) === attach) discussions.delete(key);
    stopRows?.();
    stopAuth?.();
    if (reason) client?.postMessage(reason);
    client?.close();
  }
  function attach(next) {
    clearTimeout(expiry);
    client?.postMessage('fallback');
    client?.close();
    client = next;
    next.onmessage = ({data}) => {
      if (client !== next || closed) return;
      if (data !== 'detach') return close();
      next.close();
      client = null;
      expiry = setTimeout(close, 5000);
    };
    if (latest !== undefined && matches()) next.postMessage(latest);
  }
  if (!auth || !Number.isSafeInteger(login) || !uid || typeof id !== 'string' ||
      !id || id.includes('/') || !Number.isSafeInteger(epoch) || limit !== 121) {
    port.postMessage('fallback');
    return port.close();
  }
  if (discussions.has(key)) return discussions.get(key)(port);
  discussions.set(key,attach);
  attach(port);
  try {
    if (!firebase.firestore) importScripts(base + 'firestore-compat.js');
    stopAuth = auth.onAuthStateChanged(() => {
      if (closed) return;
      if (!matches()) return close('fallback');
      if (stopRows) return;
      const query = app.firestore().collection('avatars').doc(id).collection('community')
        .doc('feed').collection('threads').orderBy('createdAt').limit(limit);
      stopRows = query.onSnapshot({includeMetadataChanges:true}, snap => {
        if (closed) return;
        if (!matches()) return close('fallback');
        if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) {
          latest = undefined;
          client?.postMessage('pending');
          return;
        }
        const rows = snap.docs.map(doc => {
          const row = doc.data();
          return [doc.id, {comment:row.comment, parentCommentId:row.parentCommentId,
            hearts:row.hearts, createdAt:Math.floor(row.createdAt?.toMillis?.()),
            ...(row.authorDeleted === true && {authorDeleted:true,displayName:row.displayName})}];
        });
        latest = JSON.stringify(rows);
        client?.postMessage(latest);
      }, error => close(error.code === 'permission-denied' ? 'denied' : 'fallback'));
    }, () => close('fallback'));
  } catch (_) { close('fallback'); }
}

// Keep this tab's single, authenticated document watch alive across reload.
// Only the random port name crosses documents. Rows stay in worker memory.
let feed;
function attachOwnerFeed(port, {ownerFeedId: id, options, uid, login}) {
  const matches = user => user && !user.isAnonymous && user.uid === uid &&
    Date.parse(user.metadata.lastSignInTime) === login;
  if (typeof id !== 'string' || id.includes('/') || !uid || !Number.isSafeInteger(login)) {
    port.postMessage('fallback');
    return port.close();
  }
  app ??= firebase.initializeApp(options);
  if (app.options.projectId !== options.projectId || app.options.appId !== options.appId) {
    port.postMessage('fallback');
    return port.close();
  }
  const auth = app.auth();
  let visit = feed;
  if (visit && (visit.id !== id || visit.uid !== uid || visit.login !== login || !matches(auth.currentUser))) {
    visit.close();
    visit = null;
  }
  if (!visit) {
    visit = feed = {id, uid, login, port, row:undefined, photos:undefined, close};
    function close() {
      if (feed !== visit) return;
      feed = null;
      clearTimeout(visit.timer);
      visit.stopRow?.();
      visit.stopMode?.();
      visit.stopAuth?.();
      visit.port?.postMessage('fallback');
      visit.port?.close();
      clearClip();
      visit.row = undefined;
    }
    if (!firebase.firestore) importScripts(base + 'firestore-compat.js');
    visit.stopAuth = auth.onAuthStateChanged(user => {
      if (!matches(user)) return close();
      if (visit.stopRow) return;
      const db = app.firestore();
      const live = doc => !doc.metadata.fromCache && !doc.metadata.hasPendingWrites;
      visit.stopRow = db.collection('avatars').doc(id).onSnapshot({includeMetadataChanges:true}, doc => {
        if (!matches(auth.currentUser)) return close();
        const row = doc.data();
        visit.row = !live(doc) ? null : JSON.stringify(
          row && row.userId === uid && row.isPublic !== true && row.deleting !== true ? [{...row,id}] : [], transportValue);
        const clip = visit.row && visit.row !== '[]' ? row.training?.heroVideoUrl?.trim() : null;
        if (clip !== visit.clip) clearClip();
        visit.clip = clip;
        if (visit.row === '[]' || (visit.row && visit.railRow && visit.railRow !== visit.row)) {
          visit.rail = visit.railRow = undefined;
        }
        emit();
      }, error => {
        if (error.code === 'permission-denied') {
          visit.row = '[]';
          clearClip();
          visit.clip = null;
          visit.rail = visit.railRow = undefined;
          emit();
        } else close();
      });
      visit.stopMode = db.collection('users').doc(uid).onSnapshot({includeMetadataChanges:true}, doc => {
        if (!matches(auth.currentUser)) return close();
        visit.photos = live(doc) ? doc.data()?.chatHeroPhotos?.[id] === true : undefined;
        const ids = doc.data()?.favoriteAvatarIds;
        visit.favorite = live(doc) && Array.isArray(ids) ? ids.includes(id) : undefined;
        emit();
      }, () => { visit.photos = undefined; emit(); });
    }, close);
  }
  function clearClip() {
    if (visit.clipSource) URL.revokeObjectURL(visit.clipSource);
    visit.clipSource = null;
  }
  function emit() {
    if (feed === visit && matches(auth.currentUser) && visit.row !== undefined)
      visit.port?.postMessage({rows:visit.row, photos:visit.photos,
        rail:visit.row && visit.row !== '[]' ? visit.rail : undefined,
        ...(visit.row && visit.row !== '[]' && typeof visit.favorite === 'boolean' && {favorite:visit.favorite}),
        ...(visit.clipSource && visit.clip && typeof visit.photos === 'boolean' && {clipSource:visit.clipSource})});
  }
  clearTimeout(visit.timer);
  visit.port = port;
  emit();
  port.onmessage = ({data}) => {
    if (feed !== visit || visit.port !== port) return port.close();
    if (data?.posterFor && visit.clip === data.posterFor && matches(auth.currentUser)) {
      const current = visit.row;
      (async () => {
        if (!self.hauauOwnerVideoPoster) importScripts('owner-video-poster.js?v=1');
        const poster = await self.hauauOwnerVideoPoster(app,id,data.posterFor);
        if (poster && feed === visit && visit.port === port && current === visit.row &&
            visit.clip === data.posterFor && matches(auth.currentUser)) {
          port.postMessage({posterFor:data.posterFor,poster});
        }
      })().catch(() => {});
      return;
    }
    if (data?.clip && matches(auth.currentUser) && visit.clip === data.clip && visit.photos === false &&
        data.blob instanceof Blob && data.blob.size > 0 && data.blob.size <= 50 * 1024 * 1024) {
      if (!visit.clipSource) visit.clipSource = URL.createObjectURL(data.blob);
      return;
    }
    if (data && typeof data === 'object' && 'rail' in data) {
      if (matches(auth.currentUser) && visit.row && visit.row !== '[]') {
        visit.rail = data.rail;
        visit.railRow = visit.row;
      }
      return;
    }
    if (data === 'detach') {
      visit.port = null;
      visit.timer = setTimeout(visit.close, 5000);
    } else visit.close();
    port.close();
  };
}

// A cold Listen channel needs a handshake and a separate receiving request.
// Read once over HTTPS, then start the same watch at Firestore's returned read time.
async function readInitialOwnerList(db, user, signal) {
  const project = db.app.options.projectId;
  const database = 'projects/' + project + '/databases/(default)';
  const parent = database + '/documents';
  const structuredQuery = {
    from: [{collectionId: 'avatars'}],
    where: {fieldFilter: {field: {fieldPath: 'userId'}, op: 'EQUAL', value: {stringValue: user.uid}}},
    orderBy: [{field: {fieldPath: 'createdAt'}, direction: 'DESCENDING'}],
    limit: 5
  };
  const token = await user.getIdToken();
  // Every runQuery POST reaches Firestore. Let the browser reuse the CORS
  // preflight on reload while Firestore performs a fresh authenticated read.
  const response = await fetch('https://firestore.googleapis.com/v1/' + parent + ':runQuery?prettyPrint=false', {
    method: 'POST', signal, credentials: 'omit', redirect: 'error',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({structuredQuery})
  });
  if (response.status === 403) {
    throw Object.assign(new Error('Firestore denied this query'), {code: 'permission-denied'});
  }
  if (!response.ok) throw new Error('Firestore query failed: ' + response.status);
  const result = await response.json();
  signal.throwIfAborted();
  const readTime = result.at(-1)?.readTime;
  const documents = result.flatMap(row => row.document ? [row.document] : []);
  // RunQuery guarantees earlier documents remain valid through its final readTime.
  const prefix = parent + '/avatars/';
  if (!readTime || documents.length > structuredQuery.limit || result.some(row => row.error || !row.readTime) ||
      documents.some(doc => !doc.name.startsWith(prefix) || doc.name.slice(prefix.length).includes('/') ||
        doc.fields?.userId?.stringValue !== user.uid)) {
    throw new Error('Incomplete Firestore result');
  }

  // A named Firestore bundle seeds both the documents and the watch target's
  // read time. Changes during the handoff are included, even deletions.
  const name = 'owner-avatars';
  await db.loadBundle(ownerListBundle(name, parent, structuredQuery, readTime, documents));
  signal.throwIfAborted();
  const query = await db.namedQuery(name);
  const snapshot = await query.get({source: 'cache'});
  signal.throwIfAborted();
  if (snapshot.metadata.hasPendingWrites || snapshot.size !== documents.length ||
      snapshot.docs.some((doc, i) => doc.ref.path !== documents[i].name.slice(parent.length + 1))) {
    throw new Error('Incomplete Firestore bundle');
  }
  return {query, snapshot};
}

function ownerListBundle(name, parent, structuredQuery, readTime, documents) {
  const elements = [{namedQuery: {name, readTime, bundledQuery: {parent, structuredQuery, limitType: 'FIRST'}}}];
  for (const document of documents) {
    elements.push({documentMetadata: {name: document.name, readTime, exists: true, queries: [name]}}, {document});
  }
  const encoder = new TextEncoder();
  function frame(element) {
    const json = JSON.stringify(element);
    return encoder.encode(json).length + json;
  }
  const body = elements.map(frame).join('');
  const header = frame({metadata: {
    id: name, version: 1, createTime: readTime,
    totalDocuments: documents.length, totalBytes: encoder.encode(body).length
  }});
  return header + body;
}

// JSON-compatible fields pass straight through. Keep Firestore values typed
// across the worker boundary, including timestamps in older avatar records.
const typeTag = '$hauau.firestore';
function transportValue(key, value) {
  const original = this[key];
  if (typeof original === 'number' && (!Number.isFinite(original) || Object.is(original, -0))) {
    return {[typeTag]:['number', Object.is(original, -0) ? '-0.0' : String(original)]};
  }
  if (!original || typeof original !== 'object' || Array.isArray(original)) return value;
  if (Object.getPrototypeOf(original) === Object.prototype || Object.getPrototypeOf(original) === null) {
    return Object.hasOwn(original, typeTag) ? {[typeTag]:['map', Object.entries(original)]} : value;
  }
  const types = firebase.firestore;
  if (original instanceof types.Timestamp) return {[typeTag]:['time', original.seconds, original.nanoseconds]};
  if (original instanceof types.GeoPoint) return {[typeTag]:['geo', original.latitude, original.longitude]};
  if (original instanceof types.Blob) return {[typeTag]:['bytes', original.toBase64()]};
  if (original instanceof types.DocumentReference && original.firestore.app === app) {
    return {[typeTag]:['ref', original.path]};
  }
  if (types.VectorValue && original instanceof types.VectorValue) return {[typeTag]:['vector', original.toArray()]};
  throw new TypeError('Unsupported Firestore value');
}
