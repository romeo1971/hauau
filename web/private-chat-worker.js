// A direct reload reattaches to the same tab's live authorization and history.
// Neither the conversation nor playback settings are written to browser storage.
const sdk = new URL(location.href).searchParams.get('sdk');
if (!/^\d+\.\d+\.\d+$/.test(sdk)) throw new Error('Invalid SDK version');
const base = 'https://www.gstatic.com/firebasejs/' + sdk + '/firebase-';
importScripts(base + 'app-compat.js', base + 'auth-compat.js', base + 'firestore-compat.js', base + 'functions-compat.js');
let app, active;
self.onconnect = ({ports: [port]}) => {
  let visit;
  const post = data => port.postMessage(data);
  port.onmessage = ({data}) => {
    if (data?.type === 'detach' || data === 'detach' || data === 'stop') {
      if (visit?.port === port) {
        if (data?.type === 'detach') visit.keep(data.state);
        visit.port = null;
        if (data === 'stop') visit.close();
        else visit.timer = setTimeout(visit.close, 5000);
      }
      return port.close();
    }
    if (data === 'refresh') { if (visit?.port === port) visit.refresh(); return; }
    if (data?.type === 'clipBytes') {
      if (visit?.port === port) visit.keepClip(data);
      return;
    }
    if (visit) return;
    try {
      const {id, options, expected} = data;
      if (typeof id !== 'string' || !id || id.includes('/') || id.length > 1500) return post('fallback');
      app ??= firebase.initializeApp(options);
      if (app.options.appId !== options.appId || app.options.projectId !== options.projectId) return post('fallback');
      const auth = app.auth();
      const matches = (scope, account) => account && !account.isAnonymous && scope &&
        scope.uid === account.uid && scope.login === Date.parse(account.metadata.lastSignInTime);
      if (active && active.id === id && matches(active.scope, auth.currentUser) &&
          (!expected || matches(expected, auth.currentUser))) {
        visit = active;
        clearTimeout(visit.timer);
        visit.port = port;
        visit.emit();
        return;
      }
      active?.close();
      const unsub = [];
      let profile, history, handoff, clipBytes, historyFailed = false, expiry, generation = 0, lastRevision;
      let refreshNo = 0, until = 0, stopHistory;
      const send = value => visit.port?.postMessage(value);
      function current() { return active === visit && matches(visit.scope, auth.currentUser); }
      function emit() {
        if (!current()) return;
        if (profile && until <= Date.now()) return invalidate();
        if (profile) {
          send({kind:'profile', scope:visit.scope, profile, until, handoff, generation,
            clipBytes:handoff?.video === clipBytes?.url ? clipBytes?.blob : null});
          handoff = undefined;
          if (history) send({kind:'history', scope:visit.scope, rows:history});
          else if (historyFailed) send({kind:'historyFallback'});
        }
      }
      function invalidate() {
        generation++;
        clearTimeout(expiry);
        profile = history = handoff = clipBytes = undefined;
        historyFailed = false;
        stopHistory?.(); stopHistory = null;
        send({kind:'pending'});
      }
      function close(reason) {
        if (active !== visit) return;
        invalidate();
        clearTimeout(visit.timer);
        for (const stop of unsub) stop();
        if (reason) send(reason);
        active = null;
      }
      const db = app.firestore();
      const getAvatar = app.functions('us-central1').httpsCallable('getPublicAvatars');
      async function refresh() {
        const n = ++refreshNo, g = generation, at = Date.now();
        try {
          const result = await getAvatar({id, playback:true});
          if (!current() || n !== refreshNo || g !== generation) return;
          const row = result.data?.items?.[0];
          if (!row || row.id !== id || !row.playback || !(row.privateChatForMs > 0) ||
              at + row.privateChatForMs <= Date.now()) return close('unavailable');
          profile = row;
          until = at + row.privateChatForMs;
          clearTimeout(expiry);
          const checkExpiry = () => {
            if (!current()) return;
            if (Date.now() >= until) return close('unavailable');
            expiry = setTimeout(checkExpiry, Math.min(until - Date.now(), 2000000000));
          };
          checkExpiry();
          emit();
          if (!stopHistory) {
            const query = db.collection('avatarUserChats').doc(visit.scope.uid + '_' + id)
              .collection('messages').orderBy('timestamp','desc').limit(4);
            stopHistory = query.onSnapshot({includeMetadataChanges:true}, snapshot => {
              if (!current() || generation !== g) return;
              if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
              history = snapshot.docs.map(doc => {
                const v = doc.data();
                const stamp = v.timestamp;
                const timestamp = stamp && Number.isInteger(stamp.seconds) && Number.isInteger(stamp.nanoseconds)
                  ? {'$hauau.firestore':['time',stamp.seconds,stamp.nanoseconds]} : stamp;
                return {id:doc.id, timestamp, sender:v.sender, isUser:v.isUser,
                  content:v.content, text:v.text, highlightIcon:v.highlightIcon};
              });
              historyFailed = false;
              send({kind:'history', scope:visit.scope, rows:history});
            }, () => {
              if (!current() || generation !== g) return;
              history = undefined;
              historyFailed = true;
              send({kind:'historyFallback'});
            });
          }
        } catch (_) { if (current() && n === refreshNo && g === generation) close('fallback'); }
      }
      function keep(state) {
        if (!current() || !profile || until <= Date.now() || !state) return;
        const photo = profile.imageUrls?.includes(state.photo) ? state.photo : profile.avatarImageUrl;
        const video = state.video && state.video === profile.playback?.heroVideoUrl ? state.video : null;
        const acceptPoster = value => typeof value === 'string' && value.startsWith('data:image/webp;base64,') &&
          value.length < 500000 ? value : null;
        handoff = {photo,video,seconds:video && Number.isFinite(state.seconds) ? state.seconds : 0,
          photoPoster:photo && state.photo === photo ? acceptPoster(state.photoPoster) : null,
          draft:typeof state.draft === 'string' ? state.draft : ''};
      }
      function keepClip(data) {
        if (current() && until > Date.now() && generation === data.generation &&
            data.url === profile?.playback?.heroVideoUrl && data.blob instanceof Blob &&
            data.blob.size > 0 && data.blob.size <= 50 * 1024 * 1024) clipBytes = {url:data.url, blob:data.blob};
      }
      visit = active = {id, port, emit, refresh, close, keep, keepClip, scope:null};
      unsub.push(auth.onAuthStateChanged(account => {
        if (active !== visit) return;
        if (!account || account.isAnonymous || (expected && !matches(expected, account)) ||
            (visit.scope && !matches(visit.scope, account))) return close('fallback');
        if (visit.scope) return;
        visit.scope = {uid: account.uid, login: Date.parse(account.metadata.lastSignInTime)};
        if (!Number.isFinite(visit.scope.login)) return close('fallback');
        // The callable reads the live avatar and entitlement directly. Subsequent
        // revisions revoke that result and invalidate any in-flight call.
        unsub.push(db.doc('publicAvatarDirectory/changes').onSnapshot({includeMetadataChanges:true}, snapshot => {
          if (!current()) return;
          if (snapshot.metadata.fromCache) {
            if (lastRevision !== undefined) { lastRevision = undefined; invalidate(); refreshNo++; }
            return;
          }
          const stamp = snapshot.data()?.revision;
          const revision = stamp ? stamp.seconds + '/' + stamp.nanoseconds : '';
          if (revision === lastRevision) return;
          lastRevision = revision;
          invalidate();
          refresh();
        }, () => close('fallback')));
      }, () => close('fallback')));
    } catch (_) { if (visit) visit.close('fallback'); else post('fallback'); }
  };
};
