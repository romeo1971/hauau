// The warm tab already owns an authenticated Firebase connection. A new
// document still needs a fresh grant for the exact Storage generation.
let galleryApp;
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
  const ready = new Promise(resolve => {
    const unsubscribe = auth.onAuthStateChanged(() => { unsubscribe(); resolve(); });
  });
  const matches = user => user && !user.isAnonymous && user.uid === uid &&
    Date.parse(user.metadata.lastSignInTime) === login;
  let serial = 0, subscriptions = [];
  function end() {
    ++serial;
    for (const unsubscribe of subscriptions) unsubscribe();
    subscriptions = [];
  }
  return {end, async resume(key,generation,send) {
    end();
    const turn = serial;
    const deny = () => { if (turn === serial) { end(); send(null); } };
    try {
      await ready;
      if (turn !== serial) return;
      if (!matches(auth.currentUser)) return deny();
      subscriptions.push(auth.onAuthStateChanged(user => { if (!matches(user)) deny(); }));
      const feed = db.collection('avatars').doc(id);
      let profile, member, revision, emitted = false;
      function publish() {
        if (turn !== serial || !profile || emitted) return;
        // The callable has just checked the membership and password version
        // transactionally. Listeners watch for later changes during handoff.
        if (!matches(auth.currentUser) || member?.blocked || (revision && revision !== version) ||
            (member && !profile.isOwner && (!member.joined || member.version !== version))) return deny();
        emitted = true;
        send(profile);
      }
      function watch(ref, accept, forget) {
        let confirmed = false;
        subscriptions.push(ref.onSnapshot({includeMetadataChanges:true}, snapshot => {
          if (turn !== serial) return;
          if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
            if (confirmed) deny();
            else forget();
            return;
          }
          confirmed = true;
          accept(snapshot.data() || {});
          publish();
        },deny));
      }
      watch(feed.collection('avatarMembers').doc(uid), value => {
        member = value;
        if (value.blocked || (emitted && !profile.isOwner && (!value.joined || value.version !== version))) deny();
      },() => { member = null; });
      watch(feed.collection('accessState').doc('current'), value => {
        revision = value.revision || 'initial';
        if (revision !== version) deny();
      },() => { revision = null; });
      const read = galleryApp.functions('us-central1').httpsCallable('avatarAccess');
      const result = await read({avatarId:id,action:'open',key,knownGeneration:generation,version});
      if (turn !== serial) return;
      profile = result.data;
      if (profile?.state !== 'granted' || profile.version !== version || profile.confirmedKey !== key ||
          profile.generation !== generation || !profile.media?.some(item => item.key === key)) return deny();
      publish();
    } catch (_) { deny(); }
  }};
};
