const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const {GCLOUD_PROJECT: project, FIRESTORE_EMULATOR_HOST: host} = process.env;
assert.match(project || '', /^demo-hauau-/);
assert.match(host || '', /^127\.0\.0\.1:\d+$/);
const app = admin.initializeApp({projectId: project});
const db = app.firestore();
const {changeCommunity, avatarCommunity} = require('../lib/avatarCommunity');
const {mediaKey} = require('../lib/mediaPricing');
after(() => app.delete());

async function fixture() {
  const author = db.collection('users').doc(), other = author.parent.doc();
  const avatar = db.collection('avatars').doc();
  const feed = avatar.collection('community').doc('feed');
  const threads = feed.collection('threads');
  const receipts = feed.collection('receipts');
  await Promise.all([
    avatar.set({userId: author.id, isPublic: true}),
    author.set({displayName: '  Struppi  '}), other.set({displayName: 'Mira'}),
  ]);
  const change = (user, input) => changeCommunity(db, user.id, {avatarId: avatar.id, ...input});
  return {avatar, feed, author, other, threads, receipts, change};
}

test('old snapshots, ambiguous names, historical receipts and protected discussions', async () => {
  const {avatar, feed, author, other, threads, receipts, change} = await fixture();
  const root = threads.doc(), reply = threads.doc(), legacy = threads.doc(), unknown = threads.doc();
  const ids = [root.id, reply.id, legacy.id, unknown.id];
  const batch = db.batch();
  for (const id of ids) {
    batch.create(threads.doc(id), {displayName: 'Old name', comment: 'Test', hearts: 2,
      ...(id === reply.id && {parentCommentId: root.id, replyToName: 'Old name'})});
    if (id === unknown.id) continue;
    const uid = id === reply.id ? other.id : author.id;
    const parent = id === reply.id ? root.id : '';
    batch.create(receipts.doc(id), {digest: mediaKey([uid, avatar.id, id, 'Test', parent, parent]),
      ...(id !== legacy.id && {uid})});
  }
  await batch.commit();
  const input = {action: 'visibleNames', ids};
  await assert.rejects(avatarCommunity.run({data: input}), {code: 'unauthenticated'});
  await assert.rejects(change(other, {...input, ids: ['../users']}), {code: 'invalid-argument'});
  await feed.set({visible: false});
  await assert.rejects(change(other, input), {code: 'permission-denied'});
  await feed.update({visible: true});
  await avatar.update({isPublic: false});
  await avatar.collection('privateAccess').doc('password').set({hash: 'test'});
  await assert.rejects(change(other, input), {code: 'permission-denied'});
  assert.equal((await root.get()).get('displayName'), 'Old name');
  await avatar.update({isPublic: true});
  const before = await db.getAll(root, reply, legacy, unknown);
  const {names} = await change(other, input);
  assert.deepEqual(names[root.id], {displayName:'Struppi'});
  assert.deepEqual(names[reply.id], {displayName:'Mira', mine:true, replyToName:'Struppi',replyToId:root.id});
  assert.equal(names[legacy.id].displayName, '');
  assert.equal(names[unknown.id].displayName, '');
  assert.equal((await change(author, input)).names[legacy.id].displayName, 'Struppi');
  for (const displayName of ['Updated', 'Mira', 'Newest']) {
    await author.update({displayName});
    const result = await change(other, {action:'visibleNames', ids:[reply.id,reply.id]});
    assert.deepEqual(result.names, {[reply.id]:{displayName:'Mira',mine:true,replyToName:displayName,replyToId:root.id}});
  }
  const after = await db.getAll(root, reply, legacy, unknown);
  assert.ok(after.every((d,i)=>d.updateTime.isEqual(before[i].updateTime)));
  assert.equal((await receipts.doc(legacy.id).get()).get('uid'), undefined);
});

test('visible IDs only, no name copies for new rows, correct @ for nested and self replies', async () => {
  const {author,other,feed,threads,receipts,change} = await fixture();
  const root=threads.doc(), reply=threads.doc(), nested=threads.doc(), self=threads.doc();
  const input={action:'comment',requestId:root.id,text:'Text'};
  await change(author,input);
  await change(author,input);
  await change(other,{...input,requestId:reply.id,rootId:root.id});
  await change(author,{...input,requestId:nested.id,rootId:root.id,replyTo:reply.id});
  await change(author,{...input,requestId:self.id,rootId:root.id,replyTo:nested.id});
  assert.equal((await feed.get()).get('comments'),4);
  for(const doc of await db.getAll(root,reply,nested,self)){
    for(const key of ['uid','displayName','profileName','replyToName']) assert.equal(doc.get(key),undefined);
  }
  const proof=await receipts.doc(nested.id).get();
  assert.equal(proof.get('replyTo'),reply.id);
  assert.equal(proof.get('nameOwners'),undefined);
  await author.update({displayName:'Current'});
  await other.update({displayName:'Changed'});
  const read=(...ids)=>change(author,{action:'visibleNames',ids});
  assert.deepEqual((await read(nested.id,self.id)).names,{
    [nested.id]:{displayName:'Current',mine:true,replyToName:'Changed',replyToId:reply.id},
    [self.id]:{displayName:'Current',mine:true,replyToName:'Current',mentionsMe:true,replyToId:nested.id}
  });
  // An older receipt only bound the exact target in its digest.
  await proof.ref.update({replyTo:admin.firestore.FieldValue.delete()});
  await nested.update({displayName:'Old',profileName:true,replyToName:'Wrong'});
  const historical=await change(other,{action:'visibleNames',ids:[nested.id],candidates:[self.id,reply.id]});
  assert.deepEqual(historical.names[nested.id],{displayName:'Current',replyToName:'Changed',mentionsMe:true,replyToId:reply.id});
  await author.update({displayName:null,firstName:'Private'});
  assert.equal((await read(root.id)).names[root.id].displayName,'');
  await reply.delete();
  assert.deepEqual((await read(reply.id)).names,{});
  assert.equal((await read(nested.id)).names[nested.id].replyToName,'');
});

test('a deleted author and mentions retain the original public name even when a profile reappears',async()=>{
  const {author,other,threads,change}=await fixture();
  const root=threads.doc(),reply=threads.doc();
  await change(author,{action:'comment',requestId:root.id,text:'Original'});
  await change(other,{action:'comment',requestId:reply.id,rootId:root.id,text:'Reply'});
  await root.update({displayName:'Final',authorDeleted:true});
  await author.update({displayName:'Another name'});
  const result=await change(other,{action:'visibleNames',ids:[root.id,reply.id]});
  assert.deepEqual(result.names[root.id],{displayName:'Final',authorDeleted:true});
  assert.deepEqual(result.names[reply.id],{displayName:'Mira',mine:true,replyToName:'Final',replyToDeleted:true,replyToId:root.id});
  await root.update({displayName:admin.firestore.FieldValue.delete()});
  const old=await change(other,{action:'visibleNames',ids:[root.id,reply.id]});
  assert.deepEqual(old.names[root.id],{displayName:'',authorDeleted:true});
  assert.equal(old.names[reply.id].replyToName,'');
  assert.equal(old.names[reply.id].replyToDeleted,true);
  await assert.rejects(change(other,{action:'comment',requestId:threads.doc().id,
    rootId:root.id,text:'Blocked'}),{code:'failed-precondition'});
  await change(other,{action:'comment',requestId:threads.doc().id,
    rootId:root.id,replyTo:reply.id,text:'Valid answer to an active member'});
});
