const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const admin=require('firebase-admin');
const {manageMediaMusicRights,verifyGalleryTrack}=require('../lib/mediaMusicRights');
const {musicClaim}=require('../lib/musicRightsDeclaration');
const {readMediaOffer,sourceVersion}=require('../lib/mediaPricing');
const {readAvatarBundle}=require('../lib/avatarBundleOffers');
const {permitsMusicSample}=require('../lib/mediaMusicLicense');
const {confirmedStillImageBytes,isVerifiedStillImage}=require('../lib/verifiedStillImage');
const sharp=require('sharp');
const {declareFixtureMusicRights,silentWav}=require('./music_rights_fixture.cjs');

assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^127\.0\.0\.1:\d+$/);
assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST??'',/^127\.0\.0\.1:\d+$/);
const project='demo-media-actions', bucketName=project+'.appspot.com';
admin.initializeApp({projectId:project,storageBucket:bucketName});
after(()=>admin.app().delete());
const db=admin.firestore();
const invoke=(target,action,extra={},uid=target.sellerId)=>manageMediaMusicRights.run({
  auth:uid?{uid}:undefined,data:{...target,action,...extra},
});
const change=(target,previous,declaration)=>invoke(target,'set',{
  sourceVersion:previous.sourceVersion,sourcePath:previous.sourcePath,sourceGeneration:previous.sourceGeneration,
  previousReceiptId:previous.declaration?.receiptId??null,declaration,
});
const read=(target)=>db.runTransaction(tx=>readMediaOffer(tx,{...target,mediaId:target.documentId}));

test('gallery verification uses the immutable original and survives retries at the ten-minute boundary',async()=>{
  const avatar=db.collection('avatars').doc(),uid='test-owner',bucket=admin.storage().bucket();
  await avatar.set({userId:uid});
  for(const ms of [600000,600001,0]){
    const id=String(ms), job=avatar.collection('galleryUploads').doc(id);
    const file=bucket.file(avatar.path+'/audio/'+id+'_track.wav');
    const url='gs://'+bucket.name+'/'+file.name, bytes=ms?silentWav(ms):Buffer.from('invalid');
    const tags={mediaId:id,ownerUid:uid,type:'audio'};
    await job.set({...tags,state:'pending',avatarId:avatar.id,id,createdAt:Date.now(),bucket:bucket.name,
      storagePath:file.name,originalFileName:'track.wav',byteLength:bytes.length,durationMs:1,
      contentMd5:require('node:crypto').createHash('md5').update(bytes).digest('base64')});
    await file.save(bytes,{metadata:{metadata:tags},resumable:false});
    const verify=(owner=uid)=>verifyGalleryTrack.run({auth:{uid:owner},data:{avatarId:avatar.id,documentId:id,url}});
    await assert.rejects(verify('another'),{code:'permission-denied'});
    if(ms===600000){
      await verify(); await verify();
      assert.equal((await job.get()).get('verifiedTrack.durationMs'),ms);
    }else{
      await assert.rejects(verify(),e=>e.details?.reason===(ms?'track-duration':'track-format'));
      assert.equal((await job.get()).get('verifiedTrack'),undefined);
      assert.equal((await job.get()).get('state'),'cancelled');
      await assert.rejects(verify(),e=>e.details?.reason===(ms?'track-duration':'track-format'));
    }
  }
});

test('a short declared work duration does not admit a longer original in an existing offer',async()=>{
  const avatar=db.collection('avatars').doc(), sellerId='source-owner', bucket=admin.storage().bucket();
  await avatar.set({userId:sellerId});
  const media=avatar.collection('audios').doc('previous');
  const file=bucket.file(avatar.path+'/audio/previous');
  const expectedUrl='gs://'+bucket.name+'/'+file.name;
  await media.set({url:expectedUrl});
  const target={avatarId:avatar.id,documentId:media.id,mediaType:'audio',expectedUrl,sellerId};
  const claim={kind:'gemaFull',territories:['DE'],workCount:1,usage:'musicTrack',durationMs:120};
  await file.save(silentWav(600001),{resumable:false});
  await assert.rejects(change(target,await invoke(target,'get'),claim), e=>e.details?.reason==='track-duration');
  assert.equal((await media.get()).get('musicRights'), undefined);
  await file.save(silentWav(600000),{resumable:false});
  assert.equal((await change(target,await invoke(target,'get'),claim)).declaration.kind,'gemaFull');
});

test('claims distinguish direct, partial, unresolved and one track without inventing territorial coverage',()=>{
  assert.deepEqual(musicClaim({kind:'noMusic'},'document'),{kind:'noMusic'});
  const music={kind:'gemaFull',territories:['DE'],usage:'musicTrack',workCount:1,durationMs:167000,workReference:'op14'};
  assert.deepEqual(musicClaim(music,'audio'),music);
  for(const [claim,type] of [[music,'video'],[{...music,workCount:2},'audio'],[{...music,durationMs:-5},'audio'],
    [{kind:'direct',territories:[]},'document'],[{kind:'direct',territories:['ZZ']},'audio'],
    [{kind:'direct',territories:['DE','WORLD']},'audio']]){
    assert.throws(()=>musicClaim(claim,type),{code:'invalid-argument'});
  }
  assert.deepEqual(musicClaim({kind:'direct',territories:['DE','AT','DE'],evidenceReference:' L1 '},'audio'),
    {kind:'direct',territories:['AT','DE'],evidenceReference:'L1'});
});

test('external rights notices on each media type reach the administrator and never activate a GEMA price',async()=>{
  const {adminMusicLicensing,quoteMusicLicense}=require('../lib/mediaMusicLicense');
  const avatar=db.collection('avatars').doc(),sellerId='owner-'+avatar.id;
  await avatar.set({userId:sellerId});
  const declarations=[];
  for(const [mediaType,folder] of Object.entries({audio:'audios',video:'videos',image:'images',document:'documents'})){
    const media=avatar.collection(folder).doc('track'),expectedUrl='https://example.invalid/'+folder;
    const target={avatarId:avatar.id,sellerId,documentId:media.id,mediaType,expectedUrl};
    await media.set({url:expectedUrl,originalFileName:folder});
    const previous=await invoke(target,'get');
    const data={kind:'collective',societies:[' BIEM ','ASCAP','ascap'],territories:['DE'],workReference:'W-1'};
    const saved=await change(target,previous,data);
    assert.deepEqual(saved.declaration.societies,['ASCAP','BIEM']);
    assert.equal((await change(target,previous,data)).declaration.receiptId,saved.declaration.receiptId);
    await assert.rejects(change(target,saved,{...data,societies:[]}),{code:'invalid-argument'});
    const offer=await read(target);
    assert.equal(await permitsMusicSample(offer),false);
    await assert.rejects(db.runTransaction(tx=>quoteMusicLicense(tx,[offer],{buyerId:'buyer',method:'stripe',grossCents:200,currency:'eur',bundle:false})),e=>e.details?.reason==='music_license');
    declarations.push({target,saved});
  }
  const report=async()=>(await adminMusicLicensing('test-operator',{operation:'societies'})).rows.filter(row=>row.sellerId===sellerId);
  const rows=await report();
  assert.equal(rows.length,4);
  assert.ok(rows.every(row=>row.workReference==='W-1'&&row.societies.join(',')==='ASCAP,BIEM'));
  await change(declarations[0].target,declarations[0].saved,{kind:'noMusic'});
  assert.equal((await report()).length,3);
});

test('only the owner can classify one incarnation, including a legacy product; edits keep immutable receipts',async()=>{
  const avatar=db.collection('avatars').doc(),sellerId='owner-'+avatar.id;
  await avatar.set({userId:sellerId});
  const folders={audio:'audios',video:'videos',image:'images',document:'documents'};
  for(const [mediaType,folder] of Object.entries(folders)){
    const ref=avatar.collection(folder).doc('a'),expectedUrl='gs://'+bucketName+'/'+avatar.path+'/'+folder+'/A';
    const target={avatarId:avatar.id,mediaType,documentId:ref.id,expectedUrl,sellerId},row={url:expectedUrl,price:1,storagePath:'A'};
    const blob=admin.storage().bucket().file(avatar.path+'/'+folder+'/A');
    await blob.save(Buffer.from('original'));
    await ref.set(row);
    const first=await invoke(target,'get');
    assert.equal(first.declaration,null);
    assert.equal((await read(target)).musicRights,undefined);
    await assert.rejects(invoke(target,'get',{},null),{code:'unauthenticated'});
    await assert.rejects(invoke(target,'get',{},'different'),{code:'permission-denied'});
    const rights={kind:'direct',territories:['WORLD']};
    const saved=await change(target,first,rights),receipt=saved.declaration.receiptId;
    assert.equal((await change(target,first,rights)).declaration.receiptId,receipt);
    assert.deepEqual((await read(target)).musicRights,saved.declaration);
    await assert.rejects(change(target,first,{kind:'noMusic'}),{code:'aborted'});
    const updated=await change(target,saved,{kind:'unknown'});
    const history=await db.doc('users/'+sellerId+'/musicRightsDeclarations/'+receipt).get();
    assert.equal(history.get('kind'),'direct');
    assert.equal(history.get('target'),ref.path);
    assert.equal(updated.declaration.kind,'unknown');
    // Same URL, different storage object.
    await ref.update({storagePath:'B'});
    assert.equal((await read(target)).musicRights,undefined);
    await assert.rejects(change(target,updated,rights),{code:'aborted'});
    // Deletion and recreation of the same Firestore path invalidate the previous version.
    await ref.delete();
    await ref.set(row);
    await assert.rejects(change(target,saved,rights),{code:'aborted'});
    const fresh=await declareFixtureMusicRights(target,{kind:'noMusic'});
    assert.notEqual(fresh.sourceVersion,first.sourceVersion);
    assert.equal(await permitsMusicSample(await read(target)),true);
    await blob.save(Buffer.from('different source bytes'));
    assert.equal(await permitsMusicSample(await read(target)),false);
    assert.equal((await invoke(target,'get')).declaration,null);
    await assert.rejects(change(target,fresh,rights),{code:'aborted'});
  }
});

test('a declared direct licence on an existing external URL stays independent of a GEMA claim',async()=>{
  const avatar=db.collection('avatars').doc(),sellerId='owner-'+avatar.id,mediaType='audio';
  await avatar.set({userId:sellerId});
  const ref=avatar.collection('audios').doc('external'),expectedUrl='https://media.example.invalid/album/track.mp3';
  await ref.set({url:expectedUrl});
  const target={sellerId,mediaType,documentId:ref.id,avatarId:avatar.id,expectedUrl};
  await declareFixtureMusicRights(target,{kind:'direct',territories:['WORLD']});
  assert.equal(await permitsMusicSample(await read(target)),true);
});

test('bundle pricing resolves individual current declarations in full and field-masked reads',async()=>{
  const avatar=db.collection('avatars').doc(),sellerId='owner-'+avatar.id;
  await avatar.set({userId:sellerId,isPublic:true,status:'live',isLive:true});
  const refs=[];
  for(const id of ['one','two']){
    const ref=avatar.collection('audios').doc(id),url='gs://'+bucketName+'/'+avatar.path+'/audio/'+id+'.mp3';
    await admin.storage().bucket().file(avatar.path+'/audio/'+id+'.mp3').save(Buffer.from(id));
    await ref.set({url,storagePath:ref.path,rightsUid:sellerId,rightsReceipt:id,rightsAt:admin.firestore.Timestamp.now(),rightsMode:'paid'});
    const target={avatarId:avatar.id,mediaType:'audio',documentId:id,expectedUrl:url,sellerId};
    await declareFixtureMusicRights(target,id==='one'?{kind:'noMusic'}:{kind:'direct',territories:['WORLD']});
    const offer=await read(target);
    refs.push({mediaId:id,documentId:id,mediaType:'audio',version:sourceVersion(offer)});
  }
  const bundle=avatar.collection('bundles').doc();
  await bundle.set({revision:1,title:'T',items:refs,price:4,currency:'EUR',sellerId});
  for(const projected of [false,true]){
    const offer=await db.runTransaction(async tx=>readAvatarBundle(tx,await tx.get(bundle),projected?await tx.get(avatar):undefined));
    assert.deepEqual(offer.files.map(v=>v.musicRights.kind),['noMusic','direct']);
  }
});

test('only standalone JPEG/PNG originals qualify, including after a same-path generation replacement',async()=>{
  const picture=sharp({create:{width:12,height:8,channels:3,background:'red'}});
  const jpeg=await picture.clone().jpeg().toBuffer(),png=await picture.clone().png().toBuffer();
  for(const bytes of [jpeg,png])assert.equal(await confirmedStillImageBytes(bytes),true);
  for(const bytes of [Buffer.concat([jpeg,Buffer.from('video'),Buffer.from([255,217])]),Buffer.concat([png,png]),
    Buffer.from('not an image'),jpeg.subarray(0,-2),await picture.clone().webp().toBuffer()]){
    assert.equal(await confirmedStillImageBytes(bytes),false);
  }
  const avatarId=db.collection('avatars').doc().id,path='avatars/'+avatarId+'/images/old.jpg',file=admin.storage().bucket().file(path);
  const offer={avatarId,sellerId:'seller',mediaType:'image',mediaUrl:'gs://'+bucketName+'/'+path};
  await file.save(png,{contentType:'application/octet-stream'});
  assert.deepEqual(await Promise.all([isVerifiedStillImage(offer),isVerifiedStillImage(offer)]),[true,true]);
  assert.equal(await isVerifiedStillImage({...offer,musicRights:{kind:'unknown'}}),false);
  await file.save(Buffer.concat([jpeg,Buffer.from('movie')]),{contentType:'image/jpeg'});
  assert.equal(await isVerifiedStillImage(offer),false);
});
