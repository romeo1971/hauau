const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const {Pinecone} = require('@pinecone-database/pinecone');
const {deleteOwnedAvatar} = require('../lib/avatarDeletion');
const {authorizeAvatar} = require('../lib/avatarHttpAccess');
for (const key of ['FIRESTORE_EMULATOR_HOST','FIREBASE_STORAGE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST']) {
  assert.match(process.env[key] || '', /^127\.0\.0\.1:\d+$/);
}
const project = 'demo-hauau-media-delete', bucketName = project + '.appspot.com';
admin.initializeApp({projectId:project, storageBucket:bucketName});
const db = admin.firestore(), bucket = admin.storage().bucket();
after(() => admin.app().delete());

test('a failed private-data cleanup is retryable, protects purchases and preserves unrelated records', async t => {
  const owner = 'delete-owner', visitor = 'delete-reader';
  const avatar = db.collection('avatars').doc(), id = avatar.id;
  const remove = uid => deleteOwnedAvatar.run({auth:{uid}, data:{avatarId:id}});
  const chat = db.collection('avatarUserChats').doc(visitor + '_' + id);
  const fact = db.collection('avatarFactsQueue').doc();
  const receipt = db.doc('users/' + visitor + '/purchased_media/' + id);
  const related = db.doc('users/' + visitor + '/avatars/' + id);
  const original = bucket.file('avatars/' + id + '/images/original.jpg');
  const url = 'gs://' + bucketName + '/' + original.name;
  await original.save('purchased-image');
  await Promise.all([
    avatar.set({userId:owner, isPublic:true}), avatar.collection('images').doc('photo').set({url}),
    chat.collection('messages').doc('first').set({user_id:visitor,avatar_id:id}),
    related.set({retained:true}), fact.set({user_id:visitor,avatar_id:id}),
    receipt.set({avatarId:id, mediaUrl:url, type:'image', mediaName:'photo.jpg'}),
  ]);
  await assert.rejects(remove(visitor), e => e.code === 'permission-denied');
  assert.equal((await avatar.get()).get('isPublic'), true);
  process.env.PINECONE_API_KEY = 'local-offline-fixture';
  let online = false;
  t.mock.method(Pinecone.prototype, 'listIndexes', async () => {
    if (!online) throw Error('fixture unavailable');
    return {indexes:[]};
  });
  await assert.rejects(remove(owner), /fixture unavailable/);
  assert.equal((await avatar.get()).get('deleting'), true);
  assert.ok((await original.exists())[0]);
  online = true;
  assert.deepEqual(await remove(owner), {deleted:true});
  assert.deepEqual(await remove(owner), {deleted:true});
  assert.deepEqual((await avatar.get()).get('userId'), undefined);
  assert.equal((await original.exists())[0], false);
  assert.equal((await fact.get()).exists, false);
  assert.equal((await chat.collection('messages').get()).empty, true);
  assert.equal((await related.get()).get('retained'), true);
  assert.ok((await receipt.get()).get('storedUrl'));
  const [files] = await bucket.getFiles({prefix:'users/' + visitor + '/moments/' + id + '/'});
  assert.equal((await files[0].download())[0].toString(), 'purchased-image');
});

test('only the verified user can use their chat and only the avatar owner can import memory', async () => {
  const res = await fetch('http://' + process.env.FIREBASE_AUTH_EMULATOR_HOST +
    '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo', {method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({returnSecureToken:true})});
  const {idToken,localId} = await res.json();
  const req = {get:()=>'Bearer ' + idToken}, http = {sendStatus(code) {this.status = code;}};
  const avatar = db.collection('avatars').doc();
  const owner=avatar.id+'-owner', publicationEpoch=Date.now();
  await avatar.set({userId:owner,isPublic:true,publicationEpoch});
  assert.equal(await authorizeAvatar(req,http,localId,avatar.id,true),null);
  await db.doc('ownerStorage/'+owner).set({plan:'month',paidUntil:publicationEpoch+86400000,publicationEpoch});
  assert.equal((await authorizeAvatar(req,http,localId,avatar.id,true)).uid,localId);
  assert.equal(await authorizeAvatar(req,http,owner,avatar.id,true),null);
  assert.equal(await authorizeAvatar(req,http,localId,avatar.id,false),null);
  await avatar.update({isPublic:false});
  assert.equal(await authorizeAvatar(req,http,localId,avatar.id,true),null);
});
