const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const admin=require('firebase-admin');
const {getEmbedComments,avatarCommunity}=require('../lib/avatarCommunity');
const {getMediaTimelineOffers}=require('../lib/mediaTimeline');
const {getPublicAvatars}=require('../lib/publicAvatarDirectory');
const {listAvatarBundles}=require('../lib/avatarBundleOffers');
const {embedPoster}=require('../lib/avatarEmbedPoster');
const {avatarShareImageVersion}=require('../lib/avatarShareImage');
const sharp=require('sharp');
const projectId=process.env.GCLOUD_PROJECT;
assert.match(projectId??'',/^demo-hauau-/);
for(const key of ['FIRESTORE_EMULATOR_HOST','FIREBASE_STORAGE_EMULATOR_HOST']){
  assert.match(process.env[key]??'',/^127\.0\.0\.1:\d+$/);
}
const app=admin.initializeApp({projectId,storageBucket:projectId+'.appspot.com'});
const db=app.firestore();
after(()=>app.delete());

test('guest may page through only visible public comments, with no identity data or social writes',async()=>{
  const avatar=db.collection('avatars').doc(),avatarId=avatar.id,owner='owner-'+avatarId;
  const term=db.doc('ownerStorage/'+owner);
  const feed=avatar.collection('community').doc('feed');
  const threads=feed.collection('threads');
  const auth={uid:owner,token:{firebase:{sign_in_provider:'password'}}};
  const page=(params={},viewer)=>getEmbedComments.run({data:{avatarId,...params},auth:viewer});
  const denied=()=>assert.rejects(page(),{code:'permission-denied'});
  await avatar.set({userId:owner,isPublic:true});
  await denied();
  await term.set({plan:'month',paidUntil:Date.now()+86400000});
  assert.deepEqual(await page(),{items:[],next:null});
  const batch=db.batch(),ids=[];
  for(let i=0;i<32;i++){
    const row=threads.doc(); ids.push(row.id);
    batch.set(row,{createdAt:admin.firestore.Timestamp.fromMillis(i+1000),comment:'Message '+i,
      ...(i===0?{authorDeleted:true,displayName:'Former'}:{parentCommentId:ids[0]}),
      adminNote:'internal',email:'private',uid:'private-uid'});
    batch.set(feed.collection('receipts').doc(row.id),{uid:'private-uid',replyTo:ids[0]});
  }
  batch.set(db.doc('users/private-uid'),{displayName:'Alex',email:'private'});
  batch.set(feed,{visible:true,compose:false,comments:32});
  await batch.commit();
  const first=await page();
  assert.equal(first.next,ids[29]);assert.equal(first.items.length,30);
  assert.deepEqual(await page({},auth),first);
  assert.equal(first.items[0].displayName,'Former');
  assert.equal(first.items[0].authorDeleted,true);
  assert.equal(first.items[1].displayName,'Alex');
  assert.doesNotMatch(JSON.stringify(first),/adminNote|internal|private|email|uid|mine|mentionsMe/i);
  const second=await page({after:first.next});
  assert.equal(second.next,null);assert.equal(second.items.length,2);
  assert.equal(second.items[1].replyToName,'Former');
  assert.equal(second.items[1].replyToDeleted,true);
  await assert.rejects(page({action:'comment'},auth),{code:'invalid-argument'});
  await assert.rejects(page({circleId:'other'}),{code:'invalid-argument'});
  for(const action of ['heart','comment']) await assert.rejects(avatarCommunity.run({data:{avatarId,action}}),{code:'unauthenticated'});
  assert.equal((await threads.get()).size,32);
  await avatar.collection('avatarMembers').doc('blocked').set({blocked:true});
  await assert.rejects(page({},{...auth,uid:'blocked'}),{code:'permission-denied'});
  await feed.update({visible:false});await denied();
  await feed.update({visible:true});
  await db.doc('accountErasures/'+owner).set({});await denied();
  await db.doc('accountErasures/'+owner).delete();
  await avatar.update({isPublic:false});await denied();
  await avatar.update({isPublic:true});
  await term.update({paidUntil:Date.now()-1});await denied();
  await assert.rejects(page({after:first.next},auth),{code:'permission-denied'});
});

test('Firebase public token, actual emulator byte ranges, replacement and token rotation at a warm Worker',async t=>{
  const {publicMediaUrl}=require('../lib/mediaDelivery');
  const {randomBytes,randomUUID}=require('node:crypto');
  const worker=(await import('../../cloudflare/media/worker.mjs')).default;
  const config={project:'hauau-dev',origin:'https://test.invalid',key:randomBytes(32)};
  const file=admin.storage().bucket().file('avatars/demo/audio/song.mp3');
  const token=randomUUID();
  await file.save(Buffer.from('0123456789'),{contentType:'audio/mpeg',metadata:{metadata:{firebaseStorageDownloadTokens:token}}});
  const cloud='https://firebasestorage.googleapis.com/v0/b/hauau-dev.firebasestorage.app/o/';
  const local='http://'+process.env.FIREBASE_STORAGE_EMULATOR_HOST+'/v0/b/'+file.bucket.name+'/o/';
  const original=global.fetch;
  const origins=[];
  t.mock.method(global,'fetch',async(url,init)=>{
    assert.ok(url.startsWith(cloud));
    const reply=await original(local+url.slice(cloud.length),init);
    origins.push([reply.status,reply.headers.get('content-range'),reply.headers.get('content-length'),reply.headers.has('etag'),reply.headers.has('x-goog-generation')]);
    return reply;
  });
  const delivery=publicMediaUrl(config,'demo','owner','audio',cloud+encodeURIComponent(file.name)+'?alt=media&token='+token);
  const files=new Map();
  const env={PROJECT:config.project,MEDIA_KEY:config.key.toString('hex'),MEDIA:{
    async get(key,{range}){const data=files.get(key);return data&&{size:data.length,arrayBuffer:async()=>data.slice(range.offset,range.offset+range.length).buffer};},
    async put(key,value){files.set(key,new Uint8Array(value));},
  }};
  const seek=()=>worker.fetch(new Request(delivery,{headers:{Range:'bytes=3-5'}}),env);
  const response=await seek();
  assert.equal(response.status,206,JSON.stringify(origins));
  assert.equal(await response.text(),'345');
  assert.equal(await (await seek()).text(),'345');
  assert.equal(files.size,1);
  assert.equal(origins.filter(([_,range])=>range==='bytes 0-9/10').length,1);
  // The emulator appends tokens on setMetadata. A fresh generation with
  // the same download authority must not reuse stale bytes.
  await file.save(Buffer.from('ABCDEFGHIJ'),{contentType:'audio/mpeg',metadata:{metadata:{firebaseStorageDownloadTokens:token}}});
  assert.equal(await (await seek()).text(),'DEF');
  await file.delete();
  assert.equal((await seek()).status,403);
  await file.save(Buffer.from('9876543210'),{contentType:'audio/mpeg',metadata:{metadata:{firebaseStorageDownloadTokens:randomUUID()}}});
  assert.equal((await seek()).status,403);
});

test('one live Premium avatar, poster derivative, guest timeline and bundles use the same boundary',async()=>{
  const avatar=db.collection('avatars').doc(),avatarId=avatar.id,owner='owner-'+avatarId;
  const term=db.doc('ownerStorage/'+owner);
  const auth={uid:owner,token:{firebase:{sign_in_provider:'password'}}};
  const page=()=>getPublicAvatars.run({data:{id:avatarId,embed:true},auth});
  const timeline=()=>getMediaTimelineOffers.run({avatarId,embed:true},{auth});
  const bundles=()=>listAvatarBundles({avatarId,embed:true},owner);
  await avatar.set({isPublic:true,userId:owner,firstName:'hidden'});
  assert.equal(await embedPoster(avatarId),null);
  const expiresAt=Date.now()+100000;
  await term.set({plan:'year',paidUntil:expiresAt});
  assert.deepEqual(await embedPoster(avatarId),{id:avatarId,expiresAt});
  assert.deepEqual((await page()).items.map(r=>r.id),[avatarId]);
  assert.deepEqual(await timeline(),[]);
  assert.deepEqual(await bundles(),{items:[],next:null});
  const photo=admin.storage().bucket().file(avatar.path+'/images/picture.jpg');
  await photo.save(await sharp({create:{width:720,height:800,channels:3,background:'#345'}}).jpeg().toBuffer(),{contentType:'image/jpeg'});
  await avatar.update({avatarImageUrl:'gs://'+photo.bucket.name+'/'+photo.name});
  const version=await avatarShareImageVersion(await avatar.get());
  const jpeg=await embedPoster(avatarId,version);
  assert.ok(Buffer.isBuffer(jpeg));
  assert.equal((await sharp(jpeg).metadata()).width,600);
  assert.equal(await embedPoster(avatarId,'0'.repeat(64)),null);
  await avatar.update({isPublic:false});
  assert.equal(await embedPoster(avatarId,version),null);
  assert.deepEqual((await page()).items,[]);
  await assert.rejects(timeline(),{code:'permission-denied'});
  await avatar.update({isPublic:true});
  await term.update({paidUntil:Date.now()-1});
  assert.equal(await embedPoster(avatarId,version),null);
  assert.deepEqual((await page()).items,[]);
  await assert.rejects(timeline(),{code:'permission-denied'});
  await assert.rejects(bundles(),{code:'failed-precondition'});
});
