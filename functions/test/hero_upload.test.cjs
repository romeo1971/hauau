const {test}=require('node:test');
const assert=require('node:assert/strict');
const {promisify}=require('node:util');
const exec=promisify(require('node:child_process').execFile);
const {mkdtemp,readFile,rm,writeFile}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {createHash}=require('node:crypto');
const ffmpeg=require('ffmpeg-static');
process.env.FIREBASE_CONFIG=JSON.stringify({projectId:'demo-hauau-hero',storageBucket:'demo-hauau-hero.appspot.com'});
const {convertHeroFile,finishHeroMp4,finishPendingHero,claimHeroQuotaNotice}=require('../lib/heroUpload');
const {reserveOwnerStorage,ownerObjectFinalized}=require('../lib/ownerStorage');
const admin=require('firebase-admin');

async function clip(t,codec='libx264',sound='aac',seconds='2.1',ext='mov'){
  const dir=await mkdtemp(join(tmpdir(),'hero-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const src=join(dir,'input.'+ext),out=join(dir,'hero.mp4');
  await exec(ffmpeg,['-v','error','-f','lavfi','-i','testsrc2=size=128x192:rate=30',
    ...(sound ? ['-f','lavfi','-i','sine=frequency=440','-c:a',sound] : []),
    '-c:v',codec,'-threads','2','-t',seconds,src]);
  return {src,out};
}
async function hash(file,stream,copy){
  const {stdout}=await exec(ffmpeg,['-v','error','-i',file,'-map',stream,...(copy?['-c','copy']:[]),
    '-f','hash','-hash','sha256','pipe:1']);
  return stdout.trim();
}

test('camera MOV becomes fast-start MP4 with identical H.264 and AAC packets and decoded frames',async t=>{
  const {src,out}=await clip(t);
  const {bytes,durationMs}=await convertHeroFile(src,out);
  assert.equal(bytes.toString('ascii',4,8),'ftyp');
  assert.notEqual(bytes.toString('ascii',8,12),'qt  ');
  assert.ok(bytes.indexOf('moov')>0 && bytes.indexOf('moov')<bytes.indexOf('mdat'));
  assert.equal(durationMs,2100);
  for (const [stream,copy] of [['0:v',true],['0:a',true],['0:v',false]]) {
    assert.equal(await hash(out,stream,copy),await hash(src,stream,copy));
  }
});
test('both Hero upload paths reject an uncut 12.4 second MOV',async t=>{
  const {src,out}=await clip(t,'libx264','aac','12.4');
  await assert.rejects(convertHeroFile(src,out),{code:'failed-precondition'});
  await assert.rejects(convertHeroFile(src,out,true),{code:'failed-precondition'});
});
test('PCM audio conversion leaves picture packets intact',async t=>{
  const {src,out}=await clip(t,'libx264','pcm_s16le');
  await convertHeroFile(src,out);
  assert.equal(await hash(out,'0:v',true),await hash(src,'0:v',true));
  assert.match(await hash(out,'0:a',false),/^SHA256=/);
});
test('HEVC and VP9 keep their decoded image data in MP4',async t=>{
  for (const [codec,ext] of [['libx265','mov'],['libvpx-vp9','webm']]) {
    const {src,out}=await clip(t,codec,null,'0.5',ext);
    const result=await convertHeroFile(src,out);
    assert.ok(result.durationMs>=499 && result.durationMs<=501);
    assert.equal(await hash(out,'0:v',false),await hash(src,'0:v',false));
  }
});
test('ten-second silent clip, unsupported MP4 codec, corrupt data and duration limit',async t=>{
  const {src,out}=await clip(t,'libx264',null,'10');
  assert.equal((await convertHeroFile(src,out)).durationMs,10000);
  assert.equal((await convertHeroFile(src,out,true)).durationMs,10000);
  const other=await clip(t,'libvpx',null,'1','webm');
  assert.equal((await convertHeroFile(other.src,out)).durationMs,1000);
  const over=await clip(t,'libx264',null,'10.1');
  await assert.rejects(convertHeroFile(over.src,out),{code:'failed-precondition'});
  await writeFile(src,'not a video');
  await assert.rejects(convertHeroFile(src,out),{code:'failed-precondition'});
});

test('a failed Hero reservation survives reload and only one waiter claims its quota notice',async t=>{
  const {HttpsError}=require('firebase-functions/v2/https');
  const {src}=await clip(t);
  const bytes=await readFile(src);
  const id='1-job', uid='owner', avatarId='a';
  const root={id:avatarId,path:'avatars/a',collection:name=>({doc:()=>name==='galleryUploads'?job:target})};
  const job={id,parent:{parent:root}},target={};
  const row={id,ownerUid:uid,avatarId,profile:true,type:'video',convertHero:true,state:'pending',
    originalFileName:'test.mp4',storagePath:'avatars/a/videos/1-job_test.mp4',bucket:'fixture',createdAt:1,
    rightsUid:uid,rightsReceipt:id,rightsMode:'free',rightsAt:1,byteLength:bytes.length,
    contentMd5:createHash('md5').update(bytes).digest('base64')};
  row.storagePermit={path:row.storagePath,size:bytes.length,token:'fixture'};
  const snapshot=ref=>{
    const data=ref===root?{userId:uid}:ref===job?row:null;
    return {ref,id:ref.id,exists:!!data,createTime:{toMillis:()=>1},get:key=>data?.[key],data:()=>data};
  };
  const tx={get:async ref=>snapshot(ref),getAll:async(...refs)=>refs.map(snapshot),
    update(ref,patch){
      assert.equal(ref,job);
      if('heroOutput.quotaPending' in patch)row.heroOutput.quotaPending=patch['heroOutput.quotaPending'];
      else Object.assign(row,patch);
    }};
  let tail=Promise.resolve();
  const db={doc:path=>path===root.path?root:{},runTransaction(run){
    const result=tail.then(()=>run(tx));
    tail=result.catch(()=>{});
    return result;
  }};
  let downloads=0;
  const bucket={name:row.bucket,file:()=>({
    getMetadata:async()=>[{generation:'1',size:bytes.length,md5Hash:row.contentMd5,
      metadata:{ownerUid:uid,mediaId:id,type:'video',storageToken:'fixture'}}],
    download:async({destination})=>{downloads++;await writeFile(destination,bytes);},
  })};
  t.mock.method(require('../lib/ownerStorage'),'reserveHeroReplacement',async()=>{
    throw new HttpsError('resource-exhausted','Storage quota reached.');
  });
  const finish=()=>finishPendingHero(db,bucket,uid,avatarId,id);
  await assert.rejects(finish(),{code:'resource-exhausted'});
  const {noticeId}=row.heroOutput;
  assert.ok(noticeId);
  assert.equal(row.state,'cancelled');
  assert.equal(row.heroOutput.quotaPending,true);
  await assert.rejects(finish(),error=>error.code==='resource-exhausted' && error.details.noticeId===noticeId);
  const claim=(user=uid,notice=noticeId)=>claimHeroQuotaNotice(db,user,avatarId,id,notice);
  await assert.rejects(claim('other'),{code:'permission-denied'});
  assert.equal(await claim(uid,'older'),false);
  assert.deepEqual(await Promise.all([claim(),claim()]),[true,false]);
  assert.equal(await claim(),false);
  assert.equal(row.heroOutput.error,'resource-exhausted');
  assert.equal(row.state,'cancelled');
  await assert.rejects(finish(),{code:'aborted'});
  assert.equal(downloads,1);
});

for(const full of [false,true]) test('only the owner can finish a '+(full?'full profile':'guided')+' upload, retry keeps one generation and one file',
  {skip:!process.env.FIRESTORE_EMULATOR_HOST},async t=>{
    for(const key of ['FIRESTORE_EMULATOR_HOST','FIREBASE_STORAGE_EMULATOR_HOST']) {
      assert.match(process.env[key]||'',/^127\.0\.0\.1:\d+$/);
    }
    const project='demo-hauau-hero';
    admin.initializeApp({projectId:project,storageBucket:project+'.appspot.com'});
    t.after(()=>admin.app().delete());
    const db=admin.firestore(),bucket=admin.storage().bucket();
    assert.match(process.env.FIREBASE_AUTH_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
    const signup=await fetch('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+
      '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo',{method:'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({returnSecureToken:true})});
    const {localId:uid,idToken}=await signup.json();
    assert.ok(uid && idToken);
    const avatar=db.collection('avatars').doc(),id='1-'+avatar.id;
    const job=avatar.collection('galleryUploads').doc(id);
    const name=avatar.path+'/videos/'+id+'_test.mp4',file=bucket.file(name);
    const expectedMs=full?10000:2100;
    const bytes=await readFile((await clip(t,'libx264','aac',String(expectedMs/1000))).src);
    const contentMd5=createHash('md5').update(bytes).digest('base64');
    const call=(owner=uid)=>finishHeroMp4.run({auth:{uid:owner},data:{avatarId:avatar.id,documentId:id}});
    await avatar.set({id:avatar.id,userId:uid,updatedAt:1});
    const target=avatar.collection('videos').doc(id);
    const base='projects/'+project+'/databases/(default)/documents/';
    const str=stringValue=>({stringValue});
    const commit=writes=>fetch('http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/'+base.slice(0,-1)+':commit',{
      method:'POST',headers:{Authorization:'Bearer '+idToken,'Content-Type':'application/json'},body:JSON.stringify({writes})});
    const owned=(path,fields)=>({update:{name:base+path,fields:{
      rightsUid:str(uid),rightsMode:str('free'),rightsReceipt:str(id),...fields}},
      updateTransforms:[{fieldPath:'rightsAt',setToServerValue:'REQUEST_TIME'}]});
    const root=process.cwd().endsWith('/functions')?'..':'.';
    const statement=(await readFile(join(root,'lib/services/media_rights.dart'),'utf8')).match(/static const statement\s*=\s*'([^']+)'/)[1];
    const proof=owned('users/'+uid+'/mediaDeclarations/'+id,{target:str(target.path),source:str(name),
      checksum:str(contentMd5),version:str('media-rights-v1'),locale:str('de'),accepted:{booleanValue:true},
      statement:str(statement),text:str(statement)});
    const intent=owned(job.path,{id:str(id),avatarId:str(avatar.id),createdAt:{integerValue:'1'},ownerUid:str(uid),
      profile:{booleanValue:true},convertHero:{booleanValue:true},type:str('video'),isFree:{booleanValue:true},
      ...(full?{fullProfileVideo:{booleanValue:true}}:{}),
      originalFileName:str('test.mp4'),storagePath:str(name),byteLength:{integerValue:String(bytes.length)},
      contentMd5:str(contentMd5),bucket:str(bucket.name),state:str('pending')});
    const forged=owned(job.path,{...intent.update.fields,heroOutput:{mapValue:{fields:{}}}});
    assert.equal((await commit([proof,forged])).status,403);
    assert.equal((await commit([proof,intent])).status,200);
    const permit=await reserveOwnerStorage.run({auth:{uid},data:{path:name,size:bytes.length,mediaId:id}});
    const metadata={storageKey:permit.key,storageToken:permit.token,storageOwner:uid,mediaId:id,type:'video',ownerUid:uid};
    const contentType='application/octet-stream',boundary='hauau-hero-media';
    const body=Buffer.concat([Buffer.from('--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+
      JSON.stringify({name,contentType,metadata})+'\r\n--'+boundary+'\r\nContent-Type: '+contentType+'\r\n\r\n'),
      bytes,Buffer.from('\r\n--'+boundary+'--\r\n')]);
    const upload=await fetch('http://'+process.env.FIREBASE_STORAGE_EMULATOR_HOST+'/v0/b/'+bucket.name+'/o?name='+encodeURIComponent(name),
      {method:'POST',headers:{authorization:'Firebase '+idToken,'x-goog-upload-protocol':'multipart',
        'content-type':'multipart/related; boundary='+boundary},body});
    assert.equal(upload.status,200);
    const initial=(await file.getMetadata())[0];
    await job.update({convertHero:false});
    await assert.rejects(call(),{code:'aborted'});
    await job.update({convertHero:true});
    // A repeat reservation after the original finalize removed the hold
    // must not change the credential attached to the bytes already sent.
    const finalize=m=>ownerObjectFinalized.run({data:{bucket:bucket.name,name,generation:m.generation,size:m.size,metadata:m.metadata}});
    await finalize(initial);
    const repeat=await reserveOwnerStorage.run({auth:{uid},data:{path:name,size:bytes.length,mediaId:id}});
    assert.ok(repeat.token===permit.token);
    const erasure=db.doc('accountErasures/'+uid);
    await erasure.set({deleting:true});
    await assert.rejects(call(),{code:'permission-denied'});
    await assert.rejects(reserveOwnerStorage.run({auth:{uid},data:{path:name,size:bytes.length,mediaId:id}}),
      {code:'permission-denied'});
    await erasure.delete();
    await assert.rejects(call('other'),{code:'permission-denied'});
    await avatar.update({deleting:true});
    await assert.rejects(call(),{code:'permission-denied'});
    await avatar.update({deleting:false});
    await job.update({state:'cancelled'});
    await assert.rejects(call(),{code:'aborted'});
    await job.update({state:'pending'});
    await job.update({heroLease:{claim:'prior',until:Date.now()+10000}});
    await assert.rejects(call(),error=>error.code==='aborted' && error.details?.reason==='hero-busy');
    await job.update({heroLease:{claim:'prior',until:Date.now()-1}});
    assert.equal((await file.getMetadata())[0].generation,initial.generation);
    const attempts=await Promise.allSettled([call(),call()]);
    const done=attempts.find(r=>r.status==='fulfilled');
    if (!done) throw (attempts.find(r=>r.reason?.details?.reason!=='hero-busy')||attempts[0]).reason;
    assert.equal(done.value.durationMs,expectedMs);
    const meta=(await file.getMetadata())[0];
    assert.notEqual(meta.generation,initial.generation);
    assert.equal(meta.contentType,'video/mp4');
    assert.equal(meta.metadata.heroSourceMd5,contentMd5);
    assert.equal((await job.get()).get('heroOutput.generation'),String(meta.generation));
    // Simulate process loss after replacing the object and before the
    // acknowledgment transaction. Checkpoint recovery must not re-encode.
    await job.update({heroOutput:admin.firestore.FieldValue.delete()});
    assert.equal((await call()).durationMs,expectedMs);
    assert.equal((await file.getMetadata())[0].generation,meta.generation);
    const url=(await job.get()).get('heroOutput.url');
    assert.ok(url.startsWith('http://'+process.env.FIREBASE_STORAGE_EMULATOR_HOST+'/'));
    const response=await fetch(url);
    assert.equal(response.status,200);
    assert.equal((await response.arrayBuffer()).byteLength,Number(meta.size));
    assert.equal((await call()).durationMs,expectedMs);
    assert.equal((await file.getMetadata())[0].generation,meta.generation);
    assert.equal((await bucket.getFiles({prefix:avatar.path+'/'}))[0].length,1);
    await assert.rejects(reserveOwnerStorage.run({auth:{uid},data:{path:name,size:bytes.length,mediaId:id}}),
      {code:'aborted'});
    await finalize(meta);
    await finalize(initial);
    await finalize(meta);
    assert.equal((await db.doc('ownerStorage/'+uid).get()).get('bytes'),Number(meta.size));
    const rightsAt=(await job.get()).get('rightsAt');
    const stamp=rightsAt.toDate().toISOString().replace(/\.\d+Z$/,'.'+String(rightsAt.nanoseconds).padStart(9,'0')+'Z');
    async function publish(videoUrl,durationMs){
      const writes=[
        {update:{name:base+target.path,fields:{id:str(id),createdAt:{integerValue:'1'},storagePath:str(name),
          url:str(videoUrl),rightsUid:str(uid),rightsMode:str('free'),rightsReceipt:str(id),isFree:{booleanValue:true},
          durationMs:{integerValue:String(durationMs)},rightsAt:{timestampValue:stamp}}},
          updateTransforms:[{fieldPath:'mediaCreatedAt',setToServerValue:'REQUEST_TIME'}]},
        {update:{name:base+avatar.path,fields:{videoUrls:{arrayValue:{values:[str(videoUrl)]}},updatedAt:{integerValue:'2'}}},
          updateMask:{fieldPaths:['videoUrls','updatedAt']}},
        {delete:base+job.path}
      ];
      return commit(writes);
    }
    assert.equal((await publish(url+'x',expectedMs)).status,403);
    assert.equal((await publish(url,expectedMs+1)).status,403);
    assert.equal((await publish(url,expectedMs)).status,200);
    assert.equal((await job.get()).exists,false);
    assert.equal((await target.get()).get('durationMs'),expectedMs);
    await assert.rejects(call(),{code:'aborted'});
  });
