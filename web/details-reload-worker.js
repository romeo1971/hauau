// One short-lived owner listener for a single interrupted editor startup.
// Neither the editor image nor a Firebase credential crosses a message port.
const sdk = new URL(self.location.href).searchParams.get('sdk');
if (!/^\d+\.\d+\.\d+$/.test(sdk)) throw new Error('Invalid SDK');
const base = 'https://www.gstatic.com/firebasejs/' + sdk + '/firebase-';
importScripts(base + 'app-compat.js', base + 'auth-compat.js');

let active, scope, auth, stopAuth, stopDoc, retire, expiry, live = false;
function closeVisit() {
  clearTimeout(retire);
  clearTimeout(expiry);
  live = false;
  stopDoc?.();
  stopAuth?.();
  active?.close();
  self.close();
}
function deny() {
  active?.postMessage(false);
  closeVisit();
}
function matches(user) {
  return user && !user.isAnonymous && user.uid === scope.uid &&
    Date.parse(user.metadata.lastSignInTime) === scope.login;
}
function confirm() {
  if (live && matches(auth.currentUser) && self.navigator.onLine !== false) {
    active?.postMessage(true);
  }
}
function start(data) {
  scope = data;
  const {options, id, uid, updatedAt} = data;
  if (!id || id.includes('/') || !uid || !Number.isSafeInteger(updatedAt)) return deny();
  const app = firebase.initializeApp(options);
  auth = app.auth();
  importScripts(base + 'firestore-compat.js');
  stopAuth = auth.onAuthStateChanged(user => {
    if (!matches(user)) return deny();
    if (stopDoc) return;
    stopDoc = app.firestore().collection('avatars').doc(id).onSnapshot(
      {includeMetadataChanges:true}, snapshot => {
        if (!matches(auth.currentUser)) return deny();
        if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
          if (live) deny();
          return;
        }
        const row = snapshot.data();
        const stamp = row?.updatedAt;
        const version = typeof stamp === 'string' ? Date.parse(stamp) : stamp?.toMillis?.() ?? stamp;
        if (!row || row.userId !== uid || row.deleting || Math.floor(version) !== updatedAt) return deny();
        live = true;
        confirm();
      }, deny);
  }, deny);
}
self.onconnect = ({ports:[port]}) => {
  port.onmessage = ({data}) => {
    if (data === 'leave' || data === 'stop') {
      if (active !== port) return;
      if (data === 'stop') return closeVisit();
      active = null;
      port.close();
      retire = setTimeout(closeVisit, 2500);
      return;
    }
    if (scope && (data.id !== scope.id || data.uid !== scope.uid || data.login !== scope.login ||
        data.options.appId !== scope.options.appId || data.options.projectId !== scope.options.projectId ||
        data.updatedAt !== scope.updatedAt || data.revision !== scope.revision)) return port.close();
    clearTimeout(retire);
    clearTimeout(expiry);
    expiry = setTimeout(closeVisit, 5000);
    active?.close();
    active = port;
    if (scope) confirm();
    else start(data);
  };
};
