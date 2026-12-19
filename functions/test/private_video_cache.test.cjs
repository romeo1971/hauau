const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const admin=require('firebase-admin');

assert.match(process.env.FIRESTORE_EMULATOR_HOST || '',/^127\.0\.0\.1:\d+$/);
const projectId='demo-private-video-'+Date.now().toString(36);
const app=admin.initializeApp({projectId,storageBucket:projectId+'.appspot.com'});
const db=app.firestore();
after(()=>app.delete());

test('private video cache keys require current access, viewer and file generation',async()=>{
  assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST || '',/^127\.0\.0\.1:\d+$/);
  let {avatarAccess}=require('../lib/avatarAccess');
  function coldStart() {
    delete require.cache[require.resolve('../lib/avatarAccess')];
    avatarAccess=require('../lib/avatarAccess').avatarAccess;
  }
  const avatar=db.collection('avatars').doc();
  const file=app.storage().bucket().file('avatars/'+avatar.id+'/videos/hero.mp4');
  const save=()=>file.save(Buffer.from('sample'),{metadata:{contentType:'video/mp4'}});
  await save();
  const call=(uid,action,data={})=>avatarAccess.run({auth:uid ? {uid,token:{}} : undefined,
    data:{avatarId:avatar.id,action,...data}});
  try {
    await avatar.set({userId:'owner',isPublic:false,training:{heroVideoUrl:'gs://'+file.bucket.name+'/'+file.name}});
    const gallery=await call('viewer','open');
    const key=gallery.media[0].key;
    const request={key,videoCache:true};
    assert.equal((await call(undefined,'media',{...request,accessVersion:gallery.version})).videoCacheKey,undefined);
    assert.equal((await call('viewer','media',{key})).videoCacheKey,undefined);
    const first=await call('viewer','media',request);
    assert.ok(typeof first.videoCacheKey==='string' && Buffer.from(first.videoCacheKey,'base64').length===32);
    const warm={...request,knownGeneration:String(first.generation)};
    coldStart();
    const again=await call('viewer','media',warm);
    assert.ok(again.unchanged && !again.bytes && again.videoCacheKey===first.videoCacheKey);
    // Older entries can spell the same private object as an HTTPS cover
    // and a gs:// hero. The on-disk generation and grant have not changed.
    const alias='https://firebasestorage.googleapis.com/v0/b/'+file.bucket.name+'/o/'+encodeURIComponent(file.name);
    await avatar.update({avatarImageUrl:alias});
    const fromAlias=await call('viewer','media',warm);
    assert.ok(fromAlias.unchanged && !fromAlias.bytes && fromAlias.videoCacheKey===first.videoCacheKey,
      'same authorized video must keep its key when the cover URL aliases it');
    assert.deepEqual((await call('viewer','open')).media,[{key,type:'video'}]);
    assert.equal((await call(undefined,'media',{...warm,accessVersion:gallery.version})).videoCacheKey,undefined);
    await avatar.update({avatarImageUrl:admin.firestore.FieldValue.delete()});
    // An unusable root must not cause rotation, exposure or permanent failure.
    // Only the isolated demo project is ever used in this test.
    const root=db.doc('serverSecrets/privateVideoCacheV1');
    const saved=(await root.get()).data();
    coldStart();
    await root.set({root:Buffer.alloc(1)});
    try {
      const noKey=await call('viewer','media',warm);
      assert.ok(noKey.unchanged && !noKey.bytes && !noKey.videoCacheKey);
      assert.equal((await root.get()).get('root').length,1);
    } finally { await root.set(saved); }
    const repaired=await call('viewer','media',warm);
    assert.ok(repaired.unchanged && !repaired.bytes && repaired.videoCacheKey===first.videoCacheKey);
    assert.ok((await call('owner','media',warm)).videoCacheKey!==first.videoCacheKey);
    assert.equal((await call('viewer','media',{...request,offset:1,generation:first.generation})).videoCacheKey,undefined);
    await save();
    const next=await call('viewer','media',warm);
    assert.ok(next.bytes && next.videoCacheKey && next.videoCacheKey!==first.videoCacheKey);
    await avatar.collection('privateAccess').doc('password').set({hash:'protected',version:'changed'});
    await assert.rejects(call('viewer','media',warm),{code:'permission-denied'});
    await avatar.collection('avatarMembers').doc('viewer').set({joined:true,version:'changed'});
    const restored=await call('viewer','media',request);
    assert.ok(restored.videoCacheKey && restored.videoCacheKey!==next.videoCacheKey);
    await avatar.collection('avatarMembers').doc('viewer').update({blocked:true});
    assert.deepEqual(await call('viewer','media',request),{state:'blocked'});
    const path='/v1/projects/'+projectId+'/databases/(default)/documents/serverSecrets/privateVideoCacheV1';
    assert.equal((await fetch('http://'+process.env.FIRESTORE_EMULATOR_HOST+path)).status,403);
  } finally {
    await file.delete();
    await db.recursiveDelete(avatar);
  }
});
