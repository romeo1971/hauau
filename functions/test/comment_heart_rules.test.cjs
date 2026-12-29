const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');

const {GCLOUD_PROJECT: project, FIRESTORE_EMULATOR_HOST: host, FIREBASE_AUTH_EMULATOR_HOST: auth} = process.env;
assert.match(project || '', /^demo-hauau-/);
for (const address of [host, auth]) assert.match(address || '', /^127\.0\.0\.1:\d+$/);
const app = admin.initializeApp({projectId: project});
const db = app.firestore();
after(() => app.delete());
const prefix = 'projects/' + project + '/databases/(default)/documents';

async function viewer(anonymous = false, name = db.collection('users').doc().id) {
  const result = await fetch('http://' + auth + '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({returnSecureToken: true,
      ...(!anonymous && {email: name + '@example.invalid', password: 'local-' + name})}),
  });
  assert.equal(result.status, 200);
  const {localId: uid, idToken: token} = await result.json();
  return {uid, token};
}

async function commit(user, writes, status = 200) {
  const result = await fetch('http://' + host + '/v1/' + prefix + ':commit', {
    method: 'POST', headers: {'Content-Type': 'application/json',
      ...(user && {Authorization: 'Bearer ' + user.token})},
    body: JSON.stringify({writes}),
  });
  const body = await result.json();
  assert.equal(result.status, status, body.error?.message);
}

function marker(row, user) {
  return row.parent.parent.collection('viewers').doc(user.uid).collection('hearts').doc(row.id);
}

// Same set/delete + update(increment) as the Flutter WriteBatch.
function pair(row, user, liked = true) {
  const name = prefix + '/' + marker(row, user).path;
  return [
    liked ? {update: {name, fields: {uid: {stringValue: user.uid}, liked: {booleanValue: true}}}} : {delete: name},
    {update: {name: prefix + '/' + row.path, fields: {}}, updateMask: {fieldPaths: []},
      currentDocument: {exists: true},
      updateTransforms: [{fieldPath: 'hearts', increment: {integerValue: liked ? '1' : '-1'}}]},
  ];
}

async function fixture() {
  const [owner, visitor] = await Promise.all([viewer(), viewer()]);
  const avatar = db.collection('avatars').doc();
  const feed = avatar.collection('community').doc('feed');
  const root = feed.collection('threads').doc(), reply = root.parent.doc();
  await Promise.all([
    avatar.set({userId: owner.uid, isPublic: true}),
    root.set({comment: 'First'}), reply.set({comment: 'Reply', parentCommentId: root.id}),
  ]);
  return {owner, visitor, avatar, feed, root, reply};
}

test('independent hearts on comments and replies, including concurrent viewers and duplicate deliveries', async t => {
  const {owner, visitor, root, reply} = await fixture();
  const first = performance.now();
  await commit(owner, pair(root, owner));
  const second = performance.now();
  await commit(visitor, pair(root, visitor));
  t.diagnostic('Local emulator commit 0→1 ' + (second - first).toFixed(1) +
    ' ms, 1→2 ' + (performance.now() - second).toFixed(1) + ' ms');
  await commit(visitor, pair(root, visitor), 403);
  await Promise.all([owner, visitor].map(user => commit(user, pair(reply, user))));
  assert.deepEqual((await root.get()).data(), {comment: 'First', hearts: 2});
  assert.equal((await reply.get()).get('hearts'), 2);
  assert.deepEqual((await marker(root, visitor).get()).data(), {uid: visitor.uid, liked: true});
  await commit(visitor, pair(root, visitor, false));
  await commit(visitor, pair(root, visitor, false), 403);
  await Promise.all([owner, visitor].map(user => commit(user, pair(reply, user, false))));
  assert.equal((await root.get()).get('hearts'), 1);
  assert.equal((await reply.get()).get('hearts'), 0);
  assert.equal((await marker(root, visitor).get()).exists, false);
  assert.equal((await marker(root, owner).get()).exists, true);
});

test('no separate, mismatched, forged or extra writes and no recreation of removed comments', async () => {
  const {owner, visitor, root, reply} = await fixture();
  const [heart, count] = pair(root, visitor);
  const deny = writes => commit(visitor, writes, 403);
  await deny([heart]);
  await deny([count]);
  await deny([heart, pair(reply, visitor)[1]]);
  await deny(pair(root, owner));
  await deny([{update: {...heart.update, fields: {...heart.update.fields, uid: {stringValue: owner.uid}}}}, count]);
  await deny([{update: {...heart.update, fields: {...heart.update.fields, extra: {booleanValue: true}}}}, count]);
  await deny([heart, {...count, updateTransforms: [{fieldPath: 'hearts', increment: {integerValue: '2'}}]}]);
  await deny([heart, {...count, update: {name: count.update.name, fields: {comment: {stringValue: 'edited'}}},
    updateMask: {fieldPaths: ['comment']}}]);
  const entry = root.parent.doc('entry');
  await entry.set({comment: 'Invalid key'});
  await deny(pair(entry, visitor));
  assert.deepEqual((await root.get()).data(), {comment: 'First'});
  assert.equal((await marker(root, visitor).get()).exists, false);
  await commit(visitor, [heart, count]);
  await deny([pair(root, visitor, false)[0]]);
  await deny([pair(root, visitor, false)[1]]);
  await reply.delete();
  const [add, change] = pair(reply, visitor);
  await deny([add, {...change, currentDocument: {exists: false}}]);
  assert.equal((await reply.get()).exists, false);
});

test('legacy gallery admission agrees with the feed rules on incomplete drafts and explicit visibility',async()=>{
  const {guestGalleryCandidate} = require('../lib/avatarAccess');
  const {avatar,visitor,root} = await fixture();
  for (const [fields,allowed] of [
    [{imageUrls:['','other.jpg']},false],
    [{imageUrls:['   ','other.jpg']},false],
    [{imageUrls:['cover.jpg']},true],
    [{avatarImageUrl:'hero.jpg',imageUrls:['']},true],
    [{isPublic:false,imageUrls:['','other.jpg']},true],
  ]) {
    await avatar.set({userId:'owner',...fields});
    await commit(visitor,pair(root,visitor),allowed?200:403);
    if (allowed) await commit(visitor,pair(root,visitor,false));
    assert.equal(guestGalleryCandidate(await avatar.get()),allowed);
  }
});

test('registered viewers only, visibility, passwordless and protected access, revocation and erasure', async () => {
  const {owner, visitor, avatar, feed, root} = await fixture();
  const anonymous = await viewer(true);
  const member = avatar.collection('avatarMembers').doc(visitor.uid);
  const password = avatar.collection('privateAccess').doc('password');
  const like = (status = 403) => commit(visitor, pair(root, visitor), status);
  await commit(null, pair(root, visitor), 403);
  await commit(anonymous, pair(root, anonymous), 403);
  await member.set({blocked: true});
  await like();
  await member.update({blocked: false});
  await feed.set({visible: false});
  await like();
  await feed.set({visible: true, compose: false});
  await avatar.update({isPublic: false});
  await like(200);
  await commit(visitor, pair(root, visitor, false));
  await password.set({hash: 'test', version: 'v1'});
  await like();
  await commit(owner, pair(root, owner));
  await member.update({joined: true, version: 'v1'});
  await like(200);
  await password.update({version: 'v2'});
  await commit(visitor, pair(root, visitor, false), 403);
  await member.update({version: 'v2', blocked: true});
  await commit(visitor, pair(root, visitor, false), 403);
  await member.update({blocked: false});
  await commit(visitor, pair(root, visitor, false));
  await avatar.update({deleting: true});
  await like();
  await avatar.update({deleting: false, isPublic: true});
  const ownerRemoval=db.doc('accountErasures/' + owner.uid);
  await ownerRemoval.set({active:true});
  await like();
  await ownerRemoval.delete();
  await db.doc('accountErasures/' + visitor.uid).set({active: true});
  await like();
  assert.equal((await root.get()).get('hearts'), 1);
});

// Keep these isolated examples available for test/support/comment_heart_emulator_app.dart.
test('public and protected browser fixtures allow only authorized reads of comments', async () => {
  const [owner, visitor, blocked] = await Promise.all(['owner', 'visitor', 'blocked'].map(
    role => viewer(false, 'heart-' + role)));
  await db.doc('users/' + owner.uid).set({displayName: 'Testprofil', uid: owner.uid});
  await db.doc('users/' + visitor.uid).set({displayName: 'Besuch', uid: visitor.uid});
  for (const kind of ['public', 'private']) {
    const avatar = db.doc('avatars/heart-' + kind);
    const feed = avatar.collection('community').doc('feed');
    const row = feed.collection('threads').doc();
    await avatar.set({id: avatar.id, userId: owner.uid, isPublic: kind === 'public', firstName: 'Testprofil',
      createdAt: Date.now(), updatedAt: Date.now(), imageUrls: [], videoUrls: [], shortBio: 'Hallo aus der Datenwelt'});
    await avatar.collection('avatarMembers').doc(blocked.uid).set({blocked: true});
    if (kind === 'private') {
      await avatar.collection('privateAccess').doc('password').set({hash: 'test', version: 'v1'});
      await avatar.collection('avatarMembers').doc(visitor.uid).set({joined: true, version: 'v1'});
    }
    await feed.set({comments: 2});
    // Both historical formats deliberately contain stale names.
    const flags = kind === 'private' ? {profileName: true} : {};
    await row.set({...flags, displayName: 'Alex', comment: 'Hallo', createdAt: new Date()});
    const reply = row.parent.doc();
    await reply.set({...flags, displayName: 'Sam', comment: 'Antwort', replyToName: 'Alex',
      parentCommentId: row.id, createdAt: new Date()});
    await feed.collection('receipts').doc(row.id).set({uid:owner.uid});
    await feed.collection('receipts').doc(reply.id).set({uid:visitor.uid,replyTo:row.id});
    for (const user of [owner, visitor, blocked, null]) {
      const read = await fetch('http://' + host + '/v1/' + prefix + '/' + row.path, {
        headers: user ? {Authorization: 'Bearer ' + user.token} : {},
      });
      assert.equal(read.status, user === owner || user === visitor ? 200 : 403);
    }
  }
});
