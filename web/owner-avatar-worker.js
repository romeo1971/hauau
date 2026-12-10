// One tab can reuse the authenticated Firestore connection across a reload.
// Each replacement document subscribes again and waits for its own server event.
const sdk = new URL(self.location.href).searchParams.get('sdk');
if (!/^\d+\.\d+\.\d+$/.test(sdk)) throw new Error('Unknown Firebase SDK');
const base = 'https://www.gstatic.com/firebasejs/' + sdk + '/firebase-';
importScripts(base + 'app-compat.js', base + 'auth-compat.js');

let app;
let disconnect, reattach;
let hasOpenedList = false;
self.onconnect = ({ports: [port]}) => {
  let stopAuth, stopList, closed = false;
  let initialRead, expiry, lastRows, detached = false;
  function close(message) {
    if (closed) return;
    closed = true;
    clearTimeout(expiry);
    if (disconnect === close) reattach = null;
    initialRead?.abort();
    stopList?.();
    stopAuth?.();
    if (disconnect === close) disconnect = null;
    if (message && !detached) port.postMessage(message);
    port.close();
  }
  const receive = ({data}) => {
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
    if (reattach?.(port,data)) return;
    if (disconnect !== close) disconnect?.('fallback');
    disconnect = close;
    try {
      const {options, uid, login} = data;
      app ??= firebase.initializeApp(options);
      if (app.options.projectId !== options.projectId || app.options.appId !== options.appId) {
        return close('fallback');
      }
      const auth = app.auth();
      // Load Firestore while Auth restores its persisted user.
      if (!firebase.firestore) importScripts(base + 'firestore-compat.js');
      if (data.warm) return;
      const matches = user => user && user.uid === uid && Date.parse(user.metadata.lastSignInTime) === login;
      reattach = (next, request) => {
        if (!detached || !matches(auth.currentUser) || auth.currentUser.isAnonymous ||
            request.uid !== uid || request.login !== login || request.options?.projectId !== options.projectId ||
            request.options?.appId !== options.appId) return false;
        clearTimeout(expiry);
        detached = false;
        port = next;
        port.onmessage = receive;
        port.postMessage('listening');
        port.postMessage(lastRows === undefined ? null : {rows:lastRows});
        return true;
      };
      stopAuth = auth.onAuthStateChanged(async user => {
        if (closed) return;
        if (!matches(user)) return close('fallback');
        if (stopList || initialRead) return;
        try {
          const db = app.firestore();
          let query = db.collection('avatars').where('userId', '==', uid).orderBy('createdAt', 'desc');
          function deliver(snapshot) {
            const rows = snapshot.docs.map(doc => ({...doc.data(), id: doc.id}));
            const serialized = JSON.stringify(rows, transportValue);
            if (!detached && lastRows !== serialized) port.postMessage({rows: serialized});
            lastRows = serialized;
          }
          port.postMessage('listening');
          if (!hasOpenedList && typeof db.loadBundle === 'function') {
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
            if (snapshot.metadata.fromCache) {
              if (!justSeeded) {
                lastRows = undefined;
                if (!detached) port.postMessage(null);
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
    orderBy: [{field: {fieldPath: 'createdAt'}, direction: 'DESCENDING'}]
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
  if (!readTime || result.some(row => row.error || !row.readTime) ||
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
