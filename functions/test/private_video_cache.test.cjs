const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const admin=require('firebase-admin');

assert.match(process.env.FIRESTORE_EMULATOR_HOST || '',/^127\.0\.0\.1:\d+$/);
const projectId='demo-private-video-'+Date.now().toString(36);
const app=admin.initializeApp({projectId,storageBucket:projectId+'.appspot.com'});
const db=app.firestore();
after(()=>app.delete());

test('only the current hero gets its upload poster, within the existing publication or gallery grant', async()=>{
  assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST || '',/^127\.0\.0\.1:\d+$/);
  const {avatarAccess}=require('../lib/avatarAccess');
  const {getPublicAvatars}=require('../lib/publicAvatarDirectory');
  const avatar=db.collection('avatars').doc();
  const media=avatar.collection('videos').doc('123-test');
  const prefix=avatar.path+'/videos/';
  const bucket=app.storage().bucket();
  const url=path=>'https://firebasestorage.googleapis.com/v0/b/'+bucket.name+'/o/'+encodeURIComponent(path)+'?alt=media';
  const source=url(prefix+media.id+'_clip.mp4');
  const still=bucket.file(prefix+'thumbs/'+media.id+'_custom_abc.jpg');
  const automatic=prefix+'thumbs/'+media.id+'_generated.jpg';
  const jpeg=Buffer.from([255,216,255,217]);
  const thumbUrl=url(still.name);
  const open=(uid,extra={})=>avatarAccess.run({auth:uid?{uid,token:{}}:undefined,
    data:{avatarId:avatar.id,action:'open',...extra}});
  const page=async data=>(await getPublicAvatars.run({data})).items.find(row=>row.id===avatar.id);
  try {
    await avatar.set({userId:'owner',isPublic:true,training:{heroVideoUrl:source}});
    await media.set({url:source});
    const {uploadVideoPoster}=require('../lib/videoPoster');
    const {attachVideoPoster}=require('../lib/mediaMaintenance');
    const fs=require('node:fs/promises');
    const output=__dirname+'/'+avatar.id+'.jpg';
    await fs.writeFile(output,jpeg,{flag:'wx'});
    try {
      const {thumbUrl:generated}=await uploadVideoPoster(bucket,output,automatic);
      assert.ok(new URL(generated).searchParams.get('token'));
      assert.deepEqual(Buffer.from(await (await fetch(generated)).arrayBuffer()),jpeg);
      assert.equal(await attachVideoPoster(await media.get(),generated,9/16,bucket.name),true);
      assert.deepEqual((await page({memberHome:true})).feedVideoPoster,{source,url:generated});
    } finally {
      await fs.unlink(output);
    }
    await still.save(jpeg,{metadata:{contentType:'image/jpeg'}});
    const signed = 'https://storage.googleapis.com/'+bucket.name+'/'+prefix+'thumbs/'+media.id+'_generated.jpg?Signature=example';
    await media.update({thumbUrl:signed});
    assert.deepEqual((await page({memberHome:true})).feedVideoPoster,{source,url:signed});
    await media.update({thumbUrl});
    for (const data of [{memberHome:true},{id:avatar.id,checkpointVersion:1},
      {checkpointIds:[avatar.id]},{id:avatar.id,feedVideo:true},{discoverFrom:'z'}]) {
      assert.deepEqual((await page(data)).feedVideoPoster,{source,url:thumbUrl});
    }
    await media.update({url:source+'&token=rotated'});
    assert.equal((await page({memberHome:true})).feedVideoPoster.url,thumbUrl);
    await media.update({thumbUrl:url('avatars/another/videos/thumbs/123-test_abc.jpg')});
    assert.equal((await page({memberHome:true})).feedVideoPoster,undefined);
    await media.update({thumbUrl:url(prefix+'thumbs/other_abc.jpg')});
    assert.equal((await page({memberHome:true})).feedVideoPoster,undefined);
    await media.update({thumbUrl,url:source});
    const cut=url(prefix+'revisions/new/trimmed.mp4');
    await avatar.update({'training.heroVideoUrl':cut});
    assert.equal((await page({memberHome:true})).feedVideoPoster,undefined);
    await media.update({url:cut,thumbUrl:cut});
    assert.equal((await page({memberHome:true})).feedVideoPoster,undefined);
    await media.update({thumbUrl});
    assert.deepEqual((await page({memberHome:true})).feedVideoPoster,{source:cut,url:thumbUrl});
    await avatar.update({isPublic:false});
    assert.equal((await page({memberHome:true})).feedVideoPoster,undefined);
    const expected='data:image/jpeg;base64,'+jpeg.toString('base64');
    const trimmed = bucket.file(prefix+'revisions/new/trimmed.mp4');
    await trimmed.save(Buffer.from('clip'));
    const [file] = await trimmed.getMetadata();
    const grant = await open('owner');
    const checked = await open('owner',{key:grant.media[0].key,version:grant.version,knownGeneration:String(file.generation)});
    assert.equal(checked.confirmedKey,grant.media[0].key);
    assert.equal(checked.media[0].poster,expected);
    for(const uid of [undefined,'viewer','owner']){
      const grant=await open(uid);
      assert.equal(grant.media[0].poster,expected);
      assert.ok(!JSON.stringify(grant).includes(still.name));
    }
    assert.equal((await open('viewer',{statusOnly:true})).media,undefined);
    await avatar.collection('privateAccess').doc('password').set({hash:'protected',version:'changed'});
    assert.equal((await open()).media,undefined);
    assert.deepEqual(await open('viewer'),{state:'password'});
    await avatar.collection('avatarMembers').doc('viewer').set({joined:true,version:'changed'});
    assert.equal((await open('viewer')).media[0].poster,expected);
    await avatar.collection('avatarMembers').doc('viewer').update({blocked:true});
    assert.deepEqual(await open('viewer'),{state:'blocked'});
    await still.delete();
    assert.equal((await open('owner')).media[0].poster,undefined);
  } finally {
    await bucket.file(automatic).delete({ignoreNotFound:true});
    await bucket.file(prefix+'revisions/new/trimmed.mp4').delete({ignoreNotFound:true});
    await still.delete({ignoreNotFound:true});
    await db.recursiveDelete(avatar);
  }
});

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
