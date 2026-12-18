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
  // A buyer-edited file must not let a third party strand seller deletion.
  const damaged=bucket.file('users/'+visitor+'/moments/'+id+'/old.jpg');
  await damaged.save('changed');
  const storedUrl='gs://'+bucketName+'/'+damaged.name;
  await receipt.update({storedUrl});
  const moment=db.doc('users/'+visitor+'/moments/'+id);
  await moment.set({avatarId:id,originalUrl:url,storedUrl});
  const {libraryRef}=require('../lib/libraryDelivery');
  const library=libraryRef(visitor,id);
  const [proof]=await original.getMetadata();
  await library.set({uid:visitor,momentId:id,path:damaged.name,basis:'checkout_original',generation:'prior',
    crc32c:proof.crc32c,size:Number(proof.size),priorCount:2,maxDownloads:5});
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
  assert.equal((await damaged.download())[0].toString(),'changed');
  const repaired=files.filter(file=>file.name.includes('/verified/'));
  assert.equal(repaired.length,1);
  assert.equal((await repaired[0].download())[0].toString(), 'purchased-image');
  assert.equal((await library.get()).get('path'),repaired[0].name);
  assert.equal((await library.get()).get('priorCount'),2);
  assert.equal((await moment.get()).get('storedUrl'),(await receipt.get()).get('storedUrl'));
  assert.notEqual((await receipt.get()).get('storedUrl'),storedUrl);
});

test('account deletion waits for an unpaid expiry even on orders without a saved deadline',async()=>{
  const {checkExpiredBuyerCheckouts}=require('../lib/mediaCheckoutReservation');
  const {assertDeletableAccount}=require('../lib/avatarDeletion');
  const uid=db.collection('users').doc().id;
  const single=db.collection('mediaCheckoutOrders').doc(),cart=db.collection('campaignMediaOrders').doc();
  await single.set({userId:uid,sessionId:'old'});
  await cart.set({uid,method:'stripe',state:'open',lines:[],expires:Math.floor(Date.now()/1000)-10});
  const check=()=>db.runTransaction(tx=>assertDeletableAccount(tx,uid));
  const now=Date.now,seen=[];
  let status='complete';
  const client=()=>({checkout:{sessions:{
    async retrieve(id){seen.push(id);return {id,status,payment_status:status==='expired'?'unpaid':'paid',
      metadata:{type:'media_purchase',orderKey:single.id}};},
    async *list(){seen.push('list');},
  }}});
  await assert.rejects(check(),{code:'failed-precondition'});
  await checkExpiredBuyerCheckouts(uid,client);
  assert.deepEqual(seen,['list']);
  assert.equal((await cart.get()).get('state'),'expired');
  try {
    Date.now=()=>now()+86460000;
    await checkExpiredBuyerCheckouts(uid,client);
    await assert.rejects(check(),{code:'failed-precondition'});
    status='expired';
    await checkExpiredBuyerCheckouts(uid,client);
    await check();
    assert.equal((await single.get()).get('expired'),true);
  } finally {Date.now=now;}
});

test('a session bound during the provider search keeps all three purchases open',async()=>{
  const {checkExpiredBuyerCheckouts}=require('../lib/mediaCheckoutReservation');
  const {checkExpiredGhostOrders}=require('../lib/ghostCash');
  const uid=db.collection('users').doc().id,expires=Math.floor(Date.now()/1000)-60;
  const single=db.collection('mediaCheckoutOrders').doc(),cart=db.collection('campaignMediaOrders').doc();
  const ghost=db.collection('ghostCashOrders').doc();
  await single.set({userId:uid,expires});
  await cart.set({uid,method:'stripe',state:'open',lines:[],expires});
  await ghost.set({uid,state:'pending',labelId:'fixture',expires,acceptedAt:(expires-3600)*1000});
  const provider=(ref,field)=>({checkout:{sessions:{async *list(){await ref.update({[field]:'late'});}}}});
  const clients=[provider(single,'sessionId'),provider(cart,'session')];
  await checkExpiredBuyerCheckouts(uid,()=>clients.shift());
  await checkExpiredGhostOrders(uid,provider(ghost,'session'));
  assert.equal((await single.get()).get('expired'),undefined);
  assert.equal((await cart.get()).get('state'),'open');
  assert.equal((await ghost.get()).get('state'),'pending');
  assert.equal((await single.get()).get('sessionId'),'late');
  assert.equal((await cart.get()).get('session'),'late');
  assert.equal((await ghost.get()).get('session'),'late');
});

test('only the verified user can use their chat and only the avatar owner can import memory', async () => {
  const signup = async data => {
    const res = await fetch('http://' + process.env.FIREBASE_AUTH_EMULATOR_HOST +
      '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo', {method:'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,returnSecureToken:true})});
    assert.equal(res.status,200);
    return res.json();
  };
  const anonymous = await signup({});
  const {idToken,localId} = await signup({
    email:crypto.randomUUID()+'@example.invalid',password:crypto.randomUUID(),
  });
  const req = {get:()=>'Bearer ' + idToken}, http = {sendStatus(code) {this.status = code;}};
  const avatar = db.collection('avatars').doc();
  const owner=avatar.id+'-owner', publicationEpoch=Date.now();
  await avatar.set({userId:owner,isPublic:true,publicationEpoch});
  assert.equal(await authorizeAvatar(req,http,localId,avatar.id,true),null);
  await db.doc('ownerStorage/'+owner).set({plan:'month',paidUntil:publicationEpoch+86400000,publicationEpoch});
  assert.equal(await authorizeAvatar({get:()=>'Bearer '+anonymous.idToken},http,anonymous.localId,avatar.id,true),null);
  assert.equal(http.status,403);
  assert.equal((await authorizeAvatar(req,http,localId,avatar.id,true)).uid,localId);
  assert.equal(await authorizeAvatar(req,http,owner,avatar.id,true),null);
  assert.equal(await authorizeAvatar(req,http,localId,avatar.id,false),null);
  await avatar.update({isPublic:false});
  assert.equal(await authorizeAvatar(req,http,localId,avatar.id,true),null);
  await avatar.update({userId:localId});
  assert.equal((await authorizeAvatar(req,http,localId,avatar.id,false)).uid,localId);
  await admin.auth().updateUser(localId,{disabled:true});
  assert.equal(await authorizeAvatar(req,http,localId,avatar.id,false),null);
  assert.equal(http.status,401);
});
