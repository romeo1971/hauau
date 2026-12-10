const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes,randomUUID,createCipheriv}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const admin=require('firebase-admin');
const {fanVideoAction,fanVideoSettings,expireFanVideos}=require('../lib/fanVideos');
const {circleAction}=require('../lib/circles');
const {timelineAdAction}=require('../lib/timelineAds');
const {localSaleRights}=require('./localMediaStripe.cjs');
const {declareFixtureMusicRights}=require('./music_rights_fixture.cjs');
const project='demo-hauau-circles';
for(const k of ['FIRESTORE_EMULATOR_HOST','FIREBASE_STORAGE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST'])
  assert.match(process.env[k]??'',/^127\.0\.0\.1:\d+$/);
assert.equal(process.env.GCLOUD_PROJECT,project);
const authURL='http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:';
async function user(role){
  const login={email:role+'@fanclub.example.invalid',password:'emulator-only-'+role,returnSecureToken:true};
  const request=method=>fetch(authURL+method+'?key=demo',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(login)});
  let response=await request('signUp');if(!response.ok)response=await request('signInWithPassword');
  assert.equal(response.status,200);
  const row=await response.json();
  return {uid:row.localId,token:row.idToken,role};
}
const clip=seconds=>execFileSync(require('ffmpeg-static'),['-hide_banner','-loglevel','error','-f','lavfi','-i','color=blue:size=80x120:rate=25',
  '-t',String(seconds),'-c:v','libx264','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1']);
test('fan club media, owner decisions, scoped post feeds and circle advertising',async t=>{
  const app=admin.initializeApp({projectId:project,storageBucket:project+'.appspot.com'});t.after(()=>app.delete());
  const [owner,fan,other]=await Promise.all(['owner','fan','other'].map(user));
  const db=app.firestore(),bucket=app.storage().bucket(),aid='browser-fanclub',cid='browser-circle';
  const avatar=db.doc('avatars/'+aid),draft=avatar.collection('circleDrafts').doc(cid);
  const mediaBase='http://'+process.env.FIREBASE_STORAGE_EMULATOR_HOST+'/v0/b/'+bucket.name+'/o';
  const fsBase='http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/projects/'+project+'/databases/(default)/documents/';
  const get=(url,u)=>fetch(url,{headers:u?{authorization:'Bearer '+u.token}:{}});
  const invoke=(fn,u,action,fields={})=>fn.run({auth:u?{uid:u.uid,token:{name:u.role,firebase:{sign_in_provider:'password'}}}:undefined,
    data:{avatarId:aid,action,...fields}});
  const call=(u,action,fields)=>invoke(fanVideoAction,u,action,fields);
  const circle=(u,action,fields)=>invoke(circleAction,u,action,{circleId:cid,...fields});
  await avatar.set({userId:owner.uid,isPublic:true,firstName:'Fanclub-Test',id:aid});
  await db.doc('avatars/browser-host').set({userId:other.uid,isPublic:true});
  const source=clip(7);
  const posts=[];
  for(const i of [0,1]){
    const file=bucket.file('avatars/'+aid+'/videos/'+i+'.mp4'),url='gs://'+bucket.name+'/'+file.name;
    const doc=avatar.collection('videos').doc('post'+i);
    if(!(await doc.get()).exists){
      await file.save(source,{metadata:{contentType:'video/mp4',metadata:{firebaseStorageDownloadTokens:randomUUID()}}});
      await doc.set({...localSaleRights(owner.uid),id:doc.id,url,originalFileName:'Post '+i,price:1});
      await declareFixtureMusicRights({avatarId:aid,sellerId:owner.uid,documentId:doc.id,mediaType:'video',expectedUrl:url},{kind:'direct',territories:['WORLD']});
    }
    posts.push({type:'video',documentId:doc.id,title:'Post '+(i+1),caption:'',points:5,redeemPoints:0});
  }
  await circle(owner,'publish',{posts,title:'Test-Circle',edit:(await draft.get()).get('edit')??0,rightsTerms:'circle-post-rights-v1'});
  const listing=(await circle(fan,'fanList')).items.find(c=>c.id===cid);
  assert.match(listing.posts[0].cover,/^data:image\/jpeg;base64,/);
  const warm=await circle(fan,'fanDetail',{revision:listing.revision,knownCovers:[listing.posts[0].version]});
  assert.equal(warm.posts[0].cover,null);
  assert.equal(warm.posts[0].version,listing.posts[0].version);
  const target={circleId:cid,revision:listing.revision,index:0};
  const initialCount=listing.posts[0].count;
  async function submit(bytes,fields={}){
    const id=randomUUID(),key=randomBytes(32),iv=randomBytes(12);
    const {path}=await call(fan,'begin',{id,...fields,size:bytes.length,key:key.toString('base64'),iv:iv.toString('base64')});
    const cipher=createCipheriv('aes-256-gcm',key,iv);
    const encrypted=Buffer.concat([cipher.update(bytes),cipher.final(),cipher.getAuthTag()]);
    const boundary='fanclubFixture',metadata=JSON.stringify({name:path,contentType:'application/octet-stream'});
    const response=await fetch(mediaBase+'?name='+encodeURIComponent(path),{method:'POST',headers:{authorization:'Firebase '+fan.token,
      'x-goog-upload-protocol':'multipart','content-type':'multipart/related; boundary='+boundary},body:Buffer.concat([
      Buffer.from('--'+boundary+'\r\nContent-Type: application/json\r\n\r\n'+metadata+'\r\n--'+boundary+'\r\nContent-Type: application/octet-stream\r\n\r\n'),
      encrypted,Buffer.from('\r\n--'+boundary+'--\r\n')])});
    assert.equal(response.status,200,'encrypted staging upload');
    await call(fan,'finish',{id});return id;
  }
  await assert.rejects(call(null,'feed'),{code:'unauthenticated'});
  await assert.rejects(call(fan,'begin',{...target,index:1,id:randomUUID()}));
  const general=await submit(source);
  const post=await submit(source,target);
  const recording=await submit(require('node:fs').readFileSync(require.resolve('./fixtures/fan_browser_camera.webm')));
  assert.equal((await call(owner,'review')).items.find(r=>r.id===recording).duration,6972);
  await call(owner,'reject',{id:recording});
  await assert.rejects(submit(clip(7.2)),{code:'invalid-argument'});
  await assert.rejects(submit(Buffer.from('This is plain text.')));
  await assert.rejects(call(fan,'begin',{id:randomUUID(),size:50*1024*1024}),{code:'invalid-argument'});
  const mine=await call(fan,'mine');
  assert.ok(mine.items.some(r=>r.id===general && r.state==='pending' && !r.thumb));
  await assert.rejects(call(other,'review'));await assert.rejects(call(other,'approve',{id:post}));
  for(const u of [undefined,fan,other]){
    await assert.rejects(call(u,'read',{id:general}));
    assert.ok([401,403].includes((await get(mediaBase+'/'+encodeURIComponent('fanMedia/'+aid+'/'+general)+'?alt=media',u)).status));
    assert.ok([401,403].includes((await get(fsBase+'avatars/'+aid+'/fanVideos/'+general,u)).status));
  }
  assert.equal((await call(owner,'review')).items.find(r=>r.id===post).title,'Post 1');
  assert.ok((await call(owner,'read',{id:post})).bytes);
  assert.ok(!(await call(fan,'feed')).items.some(r=>r.id===general));
  await call(owner,'approve',{id:post});await call(owner,'approve',{id:general});
  await call(owner,'approve',{id:post});
  assert.equal((await circle(fan,'fanDetail',{revision:listing.revision})).posts[0].count,initialCount+1);
  assert.ok((await call(other,'feed')).items.some(r=>r.id===general));
  assert.ok(!(await call(other,'feed')).items.some(r=>r.id===post));
  assert.ok((await call(other,'feed',target)).items.some(r=>r.id===post));
  await assert.rejects(call(fan,'report',{id:general}));
  await assert.rejects(call(fan,'remove',{id:general}));
  const reject=await submit(source);
  await call(owner,'reject',{id:reject});
  const removed=await submit(source);await call(owner,'approve',{id:removed});await call(owner,'remove',{id:removed});
  for(const id of [removed,reject]){
    assert.equal((await bucket.file('fanMedia/'+aid+'/'+id).exists())[0],false);
    await assert.rejects(call(owner,'read',{id}));await assert.rejects(call(other,'read',{id}));
  }
  const abandoned=await submit(source),pending=avatar.collection('fanVideos').doc(abandoned);
  await pending.update({expires:Date.now()-1});
  await expireFanVideos.run({});
  assert.equal((await pending.get()).get('state'),'expired');
  assert.equal((await bucket.file('fanMedia/'+aid+'/'+abandoned).exists())[0],false);
  assert.equal((await pending.get()).get('thumb'),undefined);
  assert.ok((await call(fan,'feed',target)).items.some(row=>row.id===post));
  const {days,seconds}=await fanVideoSettings({action:'fanVideoSettings'});
  await fanVideoSettings({action:'setFanVideoSettings',days,seconds:3,previous:{days,seconds}});
  try{await assert.rejects(submit(source),{code:'invalid-argument'});}
  finally{await fanVideoSettings({action:'setFanVideoSettings',days,seconds,previous:{days,seconds:3}});}
  await t.test('existing package funds the Circle once and its click opens post one',async()=>{
    const id=randomUUID(),host='browser-host',visit=randomUUID();
    await db.doc('avatars/'+host).set({userId:other.uid,isPublic:true});
    await db.doc('users/'+owner.uid).set({credits:5000,walletVersion:2},{merge:true});
    const ad=(u,action,fields)=>invoke(timelineAdAction,u,action,{id,host,visit,kind:'circle',circleId:cid,...fields});
    const {signature,quote}=await ad(owner,'save');
    await assert.rejects(ad(other,'fund',{signature,quote,approved:true}));
    await ad(owner,'fund',{signature,quote,approved:true});await ad(owner,'fund',{signature,quote,approved:true});
    assert.equal((await db.doc('users/'+owner.uid).get()).get('credits'),5000-quote.cents);
    const {ad:creative}=await ad(fan,'deliver',{repeatId:id});assert.equal(creative.circle.id,cid);
    assert.match(creative.cover,/^data:image\/jpeg;base64,/);
    const click=await ad(fan,'event',{event:'click'});assert.equal(click.circle.revision,listing.revision);
    const balance=db.doc('ghostWallets/'+fan.uid);const before=(await balance.get()).get('balance');
    for(let i=0;i<2;i++)assert.equal((await circle(fan,'open',{postIndex:0,revision:click.circle.revision})).index,0);
    assert.equal((await balance.get()).get('balance'),before);
    await ad(owner,'pause',{});
  });
});
