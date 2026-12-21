// Authenticated client requests run only against a local demo emulator suite.
const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const {createRequire} = require('node:module');
const local = createRequire(require.resolve('../functions/package.json'));
const {initializeApp,deleteApp} = local('firebase-admin/app');
const {getFirestore} = local('firebase-admin/firestore');
const {getStorage} = local('firebase-admin/storage');
for (const name of ['FIREBASE_AUTH_EMULATOR_HOST','FIRESTORE_EMULATOR_HOST','FIREBASE_STORAGE_EMULATOR_HOST']) {
  assert.match(process.env[name] || '', /^(localhost|127\.0\.0\.1):\d+$/);
}
const project = process.env.GCLOUD_PROJECT || 'demo-hauau-media-delete';
assert.match(project, /^demo-[a-z0-9-]+$/);
const app = initializeApp({projectId:project, storageBucket:project+'.appspot.com'});
const db = getFirestore(app), storage = getStorage(app).bucket(project+'.appspot.com');
const base = 'http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/projects/'+project+'/databases/(default)/documents/';
const owner = {}, reader = {};
async function signIn(user, credentials = {}) {
  const url = 'http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo';
  const response = await fetch(url, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...credentials,returnSecureToken:true})});
  assert.equal(response.status,200);
  const auth = await response.json();
  user.uid = auth.localId; user.token = auth.idToken;
}
async function status(user, method, path, fields) {
  const body = fields && JSON.stringify({fields:Object.fromEntries(Object.entries(fields).map(([k,v]) =>
    [k,typeof v === 'boolean' ? {booleanValue:v} : typeof v === 'number' ? {integerValue:String(v)} : {stringValue:v}]))});
  const response = await fetch(base+path,{method,headers:{'content-type':'application/json',...(user ? {authorization:'Bearer '+user.token} : {})},body});
  return response.status;
}
const mediaStamp = {fieldPath:'mediaCreatedAt',setToServerValue:'REQUEST_TIME'};
const rightsStamp={fieldPath:'rightsAt',setToServerValue:'REQUEST_TIME'};
const restName=path=>'projects/'+project+'/databases/(default)/documents/'+path;
function restFields(row){
  return Object.fromEntries(Object.entries(row).map(([k,v])=>[k,typeof v==='boolean'?{booleanValue:v}:
    typeof v==='number'?{integerValue:String(v)}:{stringValue:v}]));
}
function mediaDeclaration(target,source,mode,id=require('node:crypto').randomUUID()){
  const marker={rightsReceipt:id,rightsUid:owner.uid,rightsMode:mode};
  const text=require('../assets/lang/de.json')['seller.mediaRights'];
  // MediaRights stamps the canonical v1 declaration independently of the translated text shown.
  const statement='Ich bestätige, dass ich über alle erforderlichen Rechte verfüge, diesen Inhalt einschließlich aller enthaltenen Bestandteile über Hauau wie angegeben anzubieten. Das umfasst die Veröffentlichung und bei einem kostenpflichtigen Angebot auch den Verkauf.';
  return {marker,path:'users/'+owner.uid+'/mediaDeclarations/'+id,
    proof:{...marker,target,source,version:'media-rights-v1',locale:'de',text,statement,accepted:true}};
}
function declaredMediaWrites(path,url,price=0,fields={}){
  const declaration=mediaDeclaration(path,fields.storagePath??url,price?'paid':'free');
  return [
    {update:{name:restName(declaration.path),fields:restFields({...declaration.proof,url})},updateTransforms:[rightsStamp]},
    {update:{name:restName(path),fields:restFields({...declaration.marker,...fields,url,price})},updateTransforms:[rightsStamp,mediaStamp]},
  ];
}
function savedRightsFields(row){
  return {...restFields({rightsReceipt:row.rightsReceipt,rightsUid:row.rightsUid,rightsMode:row.rightsMode}),
    rightsAt:{timestampValue:new Date(row.rightsAt.seconds*1000).toISOString().replace('.000Z','.'+
      String(row.rightsAt.nanoseconds).padStart(9,'0')+'Z')}};
}
async function writeAsOwner(...writes) {
  return fetch(base.slice(0,-1)+':commit',{method:'POST',
    headers:{'content-type':'application/json',authorization:'Bearer '+owner.token},
    body:JSON.stringify({writes})});
}
const storageBase = 'http://'+process.env.FIREBASE_STORAGE_EMULATOR_HOST+'/v0/b/'+storage.name+'/o';
const authHeaders = user => user ? {authorization:'Firebase '+user.token} : {};
async function storageStatus(user, method, path, query = '') {
  const response = await fetch(storageBase+'/'+encodeURIComponent(path)+query, {method,headers:authHeaders(user)});
  return response.status;
}
async function uploadStatus(user, path, custom = {}, bytes = 'local image bytes', contentType = 'image/jpeg') {
  const boundary = 'hauau-local-upload';
  const metadata = JSON.stringify({name:path, contentType, metadata:custom});
  const body = Buffer.concat([Buffer.from('--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+metadata+
    '\r\n--'+boundary+'\r\nContent-Type: '+contentType+'\r\n\r\n'),Buffer.from(bytes),Buffer.from('\r\n--'+boundary+'--\r\n')]);
  const response = await fetch('http://'+process.env.FIREBASE_STORAGE_EMULATOR_HOST+'/v0/b/'+storage.name+'/o?name='+encodeURIComponent(path),
    {method:'POST',headers:{...authHeaders(user),'x-goog-upload-protocol':'multipart',
      'content-type':'multipart/related; boundary='+boundary},body});
  return response.status;
}
// Emulator tests run the same reservation and finalization hooks as a real owner upload.
async function ownerUpload(path, markers = {}, body = 'local image bytes', contentType = 'image/jpeg') {
  const {reserveOwnerStorage,ownerObjectFinalized}=local('./lib/ownerStorage');
  const permit=await reserveOwnerStorage.run({auth:{uid:owner.uid},data:{
    path,size:Buffer.byteLength(body), ...(markers.mediaRevision && {revision:markers.mediaRevision}),
    ...(markers.mediaId && {mediaId:markers.mediaId})}});
  const result=await uploadStatus(owner,path,{...markers,storageOwner:owner.uid,storageKey:permit.key,storageToken:permit.token},body,contentType);
  if(result===200){
    const [stored]=await storage.file(path).getMetadata();
    await ownerObjectFinalized.run({data:stored});
  }
  return result;
}
const privateId = 'access-private', publicId = 'access-public', legacyId='access-legacy';
test('owner can set and clear an alternate credit price, but cannot store zero, fractions or unsafe amounts', async () => {
  const media = db.collection('avatars').doc(privateId).collection('audios').doc('usd-price');
  await db.doc('users/'+owner.uid).set({sellerDeclaration:{version:'seller-professional-v1',feeVersion:'seller-fees-v4'}},{merge:true});
  await media.create({price:3,currency:'USD',url:'local-fixture',rightsUid:owner.uid,rightsMode:'paid',
    rightsReceipt:'test-sale-rights',mediaCreatedAt:new Date()});
  const name='projects/'+project+'/databases/(default)/documents/'+media.path;
  const change = (value, stamped = true) => writeAsOwner({update:{name,fields:{creditPriceEurCents:value}},
    updateMask:{fieldPaths:['creditPriceEurCents']}, ...(stamped && {updateTransforms:[
      {fieldPath:'priceEditedAt',setToServerValue:'REQUEST_TIME'}]})});
  assert.equal((await change({integerValue:'4'},false)).status,403);
  assert.equal((await change({integerValue:'4'})).status,200);
  for (const value of [{integerValue:'0'},{integerValue:'9007199254740992'},{doubleValue:1.5}]) {
    assert.equal((await change(value)).status,403);
  }
  assert.equal((await change({nullValue:null})).status,200);
});

test('server-managed profile bindings are reserved on creation and update', async () => {
  const user = {};
  await signIn(user);
  const path = 'users/' + user.uid;
  for (const fields of [{isAdmin:true},{stripeCustomerId:'test_customer'},{stripeConnectAccountId:'test_account'},{sellerDisconnectRequestedAccountId:'test_account'}]) {
    assert.equal(await status(user, 'PATCH', path, fields),403);
  }
  assert.equal(await status(user, 'PATCH', path, {displayName:'Local fixture'}),200);
  assert.equal(await status(user, 'PATCH', path, {displayName:'Local fixture', payoutsEnabled:true}),403);
  assert.equal(await status(user, 'GET', path),200);
});

before(async () => {
  await Promise.all([signIn(owner), signIn(reader)]);
  const writes=[];
  for (const [id,visibility] of [[privateId,false],[publicId,true]]) {
    const avatar=db.collection('avatars').doc(id), p=avatar.collection('playlists').doc('playlist');
    writes.push(avatar.set({userId:owner.uid,id,isPublic:visibility}),p.set({name:'P'}));
    for (const name of ['images','videos','documents','audios']) writes.push(avatar.collection(name).doc('sample').set({price:1.25,isFree:false}));
    writes.push(p.collection('timelineAssets').doc('asset').set({type:'image',mediaId:'sample'}),p.collection('timelineItems').doc('item').set({assetId:'asset',type:'image'}));
  }
  writes.push(db.doc('ownerStorage/'+owner.uid).set({plan:'year',paidUntil:Date.now()+86400000}));
  writes.push(db.doc('users/'+reader.uid+'/purchased_media/media_test').set({mediaId:'sample'}));
  writes.push(db.doc('users/'+reader.uid+'/transactions/paid').set({type:'media_purchase'}));
  // Historical import records can exist in more than one user's mappings.
  writes.push(db.doc('users/'+reader.uid+'/avatars/'+privateId).set({id:privateId,userId:reader.uid}));
  writes.push(db.doc('users/'+owner.uid+'/avatars/'+legacyId).set({id:legacyId,userId:owner.uid}));
  writes.push(db.doc('users/'+reader.uid+'/avatars/'+legacyId).set({training:{voice:{name:'legacy profile'}}}));
  writes.push(db.doc('avatars/'+legacyId+'/images/legacy').set({url:'legacy'}));
  for (const path of ['avatars/'+privateId+'/images/sample.jpg','avatars/'+legacyId+'/images/legacy.jpg']) {
    writes.push(storage.file(path).save('local fixture',{contentType:'image/jpeg'}));
  }
  await Promise.all(writes);
});
after(() => deleteApp(app));

test('only registered members can read visible avatar comments', async () => {
  const feed = db.doc('avatars/'+publicId+'/community/feed');
  const thread = feed.collection('threads').doc('comment');
  const member = {};
  await signIn(member,{email:'comments-'+Date.now()+'@example.test',password:'only-a-test'});
  await Promise.all([feed.set({visible:true}), thread.set({comment:'Members only'})]);
  for (const guest of [null,reader]) {
    assert.equal(await status(guest,'GET',feed.path),200);
    assert.equal(await status(guest,'GET',thread.path),403);
  }
  assert.equal(await status(member,'GET',thread.path),200);
  await feed.update({visible:false});
  assert.equal(await status(member,'GET',thread.path),403);
});

test('private voice upload needs a reservation and the same owner to finish after a retry', async()=>{
  const root=db.collection('avatars').doc();
  await root.set({id:root.id,userId:owner.uid,isPublic:true});
  const bytes=local('./test/music_rights_fixture.cjs').silentWav(1000);
  const digest=require('node:crypto').createHash('sha256').update(bytes).digest('hex');
  const path=root.path+'/audio/sample_'+digest+'.wav', markers={voiceSample:digest};
  assert.equal(await uploadStatus(owner,path,markers,bytes,'audio/wav'),403);
  assert.equal(await ownerUpload(path,markers,bytes,'audio/wav'),200);
  const [stored]=await storage.file(path).getMetadata();
  assert.equal(stored.metadata.storageOwner,owner.uid);
  assert.equal(stored.metadata.voiceSample,digest);
  const url='gs://'+storage.name+'/'+path, sample={stringValue:url}, urls={arrayValue:{values:[sample]}};
  const info=restFields({generation:String(stored.generation),size:bytes.length,name:'local.wav'});
  const voice={candidates:urls,activeUrl:sample,sampleInfo:{mapValue:{fields:{[digest]:{mapValue:{fields:info}}}}}};
  const fields={audioUrls:urls,training:{mapValue:{fields:{voice:{mapValue:{fields:voice}}}}},
    updatedAt:{integerValue:String(Date.now())}};
  const commit=user=>fetch(base.slice(0,-1)+':commit',{method:'POST',headers:{'content-type':'application/json',
    ...(user && {authorization:'Bearer '+user.token})},body:JSON.stringify({writes:[
      {update:{name:restName(root.path),fields},updateMask:{fieldPaths:['audioUrls','training.voice','updatedAt']}},
    ]})});
  for(const viewer of [null,reader]){
    assert.equal((await commit(viewer)).status,403);
    assert.equal(await storageStatus(viewer,'GET',path),403);
    assert.equal(await status(viewer,'GET',root.path),403);
    assert.equal((await root.get()).get('audioUrls'),undefined);
  }
  for(let attempt=0;attempt<2;attempt++){
    assert.equal(await storageStatus(owner,'GET',path),200);
    assert.equal((await commit(owner)).status,200);
    assert.deepEqual((await root.get()).get('audioUrls'),[url]);
    assert.equal((await root.collection('audios').get()).size,0);
  }
  assert.equal((await storage.getFiles({prefix:root.path+'/audio/'}))[0].length,1);
  assert.equal(await storageStatus(owner,'DELETE',path),204);
  await local('./lib/ownerStorage').ownerObjectDeleted.run({data:stored});
});

test('social account documents stay private even if connected while canonical links follow the live grant', async()=>{
  const {avatarAccess,assertCanParticipate}=local('./lib/avatarAccess');
  const root=db.collection('avatars').doc(), raw=root.collection('social_accounts');
  const changes=root.collection('social_updates').doc('current');
  const account=raw.doc('instagram');
  await root.set({id:root.id,userId:owner.uid,isPublic:true});
  const connected={connected:true,login:'private',passwordEnc:'private',providerName:'private',token:'private'};
  await account.set({...connected,profileUrl:'https://www.instagram.com/example/?token=private#private'});
  await raw.doc('tiktok').set({...connected,manualUrls:['https://www.tiktok.com/@demo/video/12?key=private',
    'https://evil.invalid/www.tiktok.com/@demo/video/12','https://private@www.tiktok.com/@demo/video/12',{}]});
  await raw.doc('x').set({...connected,connected:false,manualUrls:['https://x.com/demo/status/99']});
  await raw.doc('linkedin').set({...connected,manualUrls:[
    '<iframe src="https://www.linkedin.com/embed/feed/update/urn:li:activity:55?query=private"></iframe>',
    'https://www.linkedin.com.evil.invalid/posts/example','javascript:private']});
  for(const viewer of [null,reader]) {
    assert.equal(await status(viewer,'GET',account.path),403);
    assert.equal(await status(viewer,'GET',raw.path),403);
    assert.equal(await status(viewer,'PATCH',account.path,{connected:true}),403);
    assert.equal(await status(viewer,'GET',changes.path),404);
  }
  assert.equal(await status(owner,'GET',account.path),200);
  assert.equal(await status(owner,'GET',raw.path),200);
  assert.equal(await status(owner,'PATCH',raw.doc('new').path,{login:'private'}),403);
  const signal={update:{name:restName(changes.path),fields:{}},updateTransforms:[{fieldPath:'revision',setToServerValue:'REQUEST_TIME'}]};
  assert.equal((await writeAsOwner(signal)).status,200);
  assert.equal(await status(reader,'GET',changes.path),200);
  assert.equal(await status(owner,'PATCH',changes.path,{revision:123,login:'private'}),403);
  const call=(provider,auth)=>avatarAccess.run({auth,data:{action:'social',avatarId:root.id,provider}});
  const member={uid:reader.uid,token:{firebase:{sign_in_provider:'password'}}};
  assert.deepEqual(await call(),{state:'social',providers:['instagram','linkedin','tiktok']});
  assert.deepEqual((await call('instagram')).urls,['https://www.instagram.com/example/']);
  assert.deepEqual((await call('linkedin')).urls,['https://www.linkedin.com/embed/feed/update/urn:li:activity:55']);
  assert.deepEqual((await call('tiktok',member)).urls,['https://www.tiktok.com/@demo/video/12']);
  assert.deepEqual((await call('x')).urls,[]);
  await assert.rejects(call('../other'),{code:'invalid-argument'});
  const edit={update:{name:restName(account.path),fields:restFields({connected:false})},updateMask:{fieldPaths:['connected']}};
  assert.equal((await writeAsOwner(edit,signal)).status,200);
  assert.equal((await account.get()).get('login'),'private');
  assert.deepEqual((await call('instagram')).urls,[]);
  await root.update({isPublic:false});
  assert.deepEqual((await call()).providers,['linkedin','tiktok']);
  await root.collection('privateAccess').doc('password').set({hash:'fixture',version:'a'});
  await assert.rejects(call(),{code:'permission-denied'});
  await assert.rejects(call('tiktok',member),{code:'permission-denied'});
  await root.collection('avatarMembers').doc(reader.uid).set({joined:true,version:'a'});
  assert.deepEqual((await call('tiktok',member)).providers,['tiktok']);
  await root.collection('privateAccess').doc('password').update({version:'b'});
  await assert.rejects(call('tiktok',member),{code:'permission-denied'});
  await root.update({isPublic:true});
  const privateAvatar=db.collection('avatars').doc();
  const slug='local-lookup-'+privateAvatar.id;
  await privateAvatar.set({userId:owner.uid,slug,isPublic:false});
  await db.doc('privateAvatarNames/'+privateAvatar.id).set({names:[slug.toLowerCase()]});
  const bySlug=()=>avatarAccess.run({data:{action:'resolveSlug',slug}});
  const byName=()=>avatarAccess.run({auth:member,data:{action:'search',name:slug}});
  assert.deepEqual(await bySlug(),{id:privateAvatar.id});
  assert.deepEqual(await byName(),{items:[{id:privateAvatar.id,name:slug}]});
  for (const [collection,row] of [['creditPackageOrders',{deletionUntil:Date.now()+60_000}],['accountErasures',{phase:'profile'}]]) {
    const guard=db.collection(collection).doc(owner.uid);
    await guard.set(row);
    try {
      await assert.rejects(call(),{code:'permission-denied'});
      assert.deepEqual(await bySlug(),{id:null});
      assert.deepEqual(await byName(),{items:[]});
      await assert.rejects(db.runTransaction(async tx=>assertCanParticipate(tx,await tx.get(root),member.uid)),
        {code:'permission-denied'});
    } finally {await guard.delete();}
  }
});

test('profile allows zero videos, permits any one remaining photo and protects the last one', async () => {
  const id='profile-selection', path='avatars/'+id;
  const photos=['one','two','three'].map(name=>'https://example.test/'+name+'.jpg');
  const videos=['one','two'].map(name=>'https://example.test/'+name+'.mp4');
  const list=urls=>({arrayValue:{values:urls.map(stringValue=>({stringValue}))}});
  const write=(images,clips)=>writeAsOwner({update:{name:restName(path),fields:{
    ...restFields({id,userId:owner.uid,firstName:'Profile',createdAt:1,updatedAt:2,isPublic:true}),
    imageUrls:list(images),videoUrls:list(clips),
  }}});
  assert.equal((await write([],videos)).status,403);
  assert.equal((await write(photos,videos)).status,200);
  assert.equal((await write(photos,[])).status,200);
  assert.deepEqual((await db.doc(path).get()).get('videoUrls'),[]);
  assert.equal((await write([photos[2]],[])).status,200);
  assert.equal((await write([],[])).status,403);
  assert.deepEqual((await db.doc(path).get()).get('imageUrls'),[photos[2]]);
});

test('owners publish without Premium; visitors read server chat messages only with a completed Circle and active owner term', async () => {
  const id='premium-draft', path='avatars/'+id;
  const draft={id,userId:reader.uid,firstName:'Draft',createdAt:1,updatedAt:1};
  const {avatarAccess}=local('./lib/avatarAccess');
  const visibility=async visible=>{
    const result=await avatarAccess.run({auth:{uid:reader.uid,token:{firebase:{sign_in_provider:'anonymous'}}},
      data:{action:'visibility',avatarId:id,visible}});
    assert.equal(result.state,'saved');
    const avatar=await db.doc(path).get();
    assert.equal(avatar.get('isPublic'),visible);
    return avatar.get('publicationEpoch');
  };
  assert.equal(await status(reader,'PATCH',path,{...draft,isPublic:true}),403);
  assert.equal(await status(reader,'PATCH',path,draft),200);
  await assert.rejects(visibility(true),{code:'failed-precondition'});
  const data={...draft,avatarImageUrl:'https://example.test/hero.jpg'};
  assert.equal(await status(reader,'PATCH',path,data),200);
  assert.equal(await status(reader,'PATCH',path,draft),403);
  assert.equal(await status(reader,'PATCH',path,{...data,isPublic:true}),403);
  assert.equal(await status(reader,'PATCH',path,{...data,publicationEpoch:1}),403);
  const first=await visibility(true);
  const revoked=await visibility(false);
  assert.ok(revoked>first);
  assert.equal(await status(reader,'PATCH',path,{...data,isPublic:true,publicationEpoch:revoked}),403);
  assert.equal(await status(reader,'PATCH',path,{...data,isPublic:false,publicationEpoch:first}),403);
  assert.equal(await status(reader,'PATCH',path,{...data,isPublic:false}),403);
  assert.equal(await status(reader,'PATCH',path,{...data,publicationEpoch:revoked}),403);
  const publicationEpoch=await visibility(true);
  assert.ok(publicationEpoch>revoked);
  assert.equal(await visibility(true),publicationEpoch);
  assert.equal(await status(reader,'PATCH','users/'+reader.uid,{sellerDisclosureConfirmedAt:123}),403);
  const term=db.doc('ownerStorage/'+reader.uid);
  await term.set({plan:'month',paidUntil:Date.now()+60000});
  const profile={...data,isPublic:true,publicationEpoch,firstName:'Edited',updatedAt:Date.now()};
  assert.equal(await status(reader,'PATCH',path,{...profile,avatarImageUrl:'  '}),403);
  assert.equal(await status(reader,'PATCH',path,profile),200);
  assert.equal((await db.doc(path).get()).get('firstName'),'Edited');
  await db.doc(path+'/social_updates/current').set({revision:new Date()});
  assert.equal(await status(owner,'GET',path+'/social_updates/current'),200);
  await term.update({paidUntil:Date.now()-1});
  assert.equal(await status(owner,'GET',path+'/social_updates/current'),200);
  await term.update({paidUntil:Date.now()+60000,publicationEpoch:789});
  assert.equal(await status(owner,'GET',path+'/social_updates/current'),200);
  assert.equal(await status(reader,'PATCH',path,{...profile,publicationEpoch:789}),403);
  assert.equal(await status(owner,'GET',path+'/social_updates/current'),200);
  const visitor={};
  await signIn(visitor, {email:'chat-visitor-'+Date.now()+'@example.test',password:'only-a-test'});
  const chat='avatarUserChats/'+visitor.uid+'_'+id+'/messages/';
  const message={avatar_id:id,user_id:visitor.uid,sender:'user',content:'Hi',timestamp:1};
  assert.equal(await status(visitor,'PATCH',chat+'active',message),403);
  const circle = db.doc(path+'/circles/circle'), member = circle.collection('members').doc(visitor.uid);
  const wallet = db.doc('ghostWallets/'+visitor.uid+'/avatars/'+id);
  await Promise.all([circle.set({active:true,ownerId:reader.uid,revision:'v1',posts:[{title:'Post'}]}),
    member.set({revision:'v1',next:0}), wallet.set({balance:7}), db.doc(chat+'active').set(message),
    db.doc('avatarUserChats/'+visitor.uid+'_'+id).set({userId:visitor.uid,avatarId:id,circleId:'circle'})]);
  assert.equal(await status(visitor,'GET',chat+'active'),403);
  assert.equal(await status(visitor,'PATCH',member.path,{revision:'v1',next:1}),403);
  assert.equal(await status(visitor,'GET',wallet.path),200);
  assert.equal(await status(owner,'GET',wallet.path),403);
  assert.equal(await status(visitor,'PATCH',wallet.path,{balance:999}),403);
  await member.update({next:1});
  assert.equal(await status(visitor,'GET',member.path),200);
  assert.equal(await status(visitor,'GET',chat+'active'),200);
  assert.equal(await status(visitor,'PATCH',chat+'forged',message),403);
  await circle.update({active:false});
  assert.equal(await status(visitor,'GET',member.path),403);
  assert.equal(await status(visitor,'GET',chat+'active'),403);
  await circle.update({active:true});
  await term.update({paidUntil:Date.now()-1});
  assert.equal(await status(visitor,'GET',chat+'active'),403);
  assert.equal(await status(visitor,'PATCH',chat+'expired',message),403);
  assert.ok(await visibility(false)>publicationEpoch);
  assert.equal(await status(owner,'GET',path+'/social_updates/current'),200);
  await db.doc(path+'/privateAccess/password').set({hash:'fixture',version:'protected'});
  assert.equal(await status(owner,'GET',path+'/social_updates/current'),403);
  assert.equal(await status(reader,'GET','users/'+reader.uid+'/purchased_media/media_test'),200);
});

test('an owner may create, edit and delete each kind of medium; foreign mappings do not grant write rights', async () => {
  await db.doc('users/'+owner.uid).set({sellerDeclaration:{version:'seller-professional-v1',
    feeVersion:local('./lib/sellerFees').sellerFeeVersion}},{merge:true});
  for (const collection of ['images','videos','documents','audios']) {
    const path='avatars/'+privateId+'/'+collection+'/sample';
    assert.equal(await status(owner,'GET',path),200);
    assert.equal(await status(reader,'GET',path),403);
    assert.equal(await status(reader,'DELETE',path),403);
    assert.equal(await status(owner,'PATCH',path,{price:2,currency:'EUR',isFree:false}),403,'legacy media needs a sale-rights declaration');
    if (collection==='images') {
      for (const key of ['thumbnailLocator','thumbnailSource']) {
        assert.equal(await status(owner,'PATCH',path+'?updateMask.fieldPaths='+key,{[key]:'untrusted'}),403);
        assert.equal((await writeAsOwner(...declaredMediaWrites(path+'-forged','other',1,{[key]:'untrusted'}))).status,403);
      }
    }
    assert.equal(await status(owner,'DELETE',path),200);
    assert.equal(await status(owner,'PATCH',path,{url:'restored'}),403);
    const name='projects/'+project+'/databases/(default)/documents/'+path;
    const create=async()=>{
      if(collection!=='audios')return writeAsOwner(...declaredMediaWrites(path,'restored',1));
      const job=db.doc('avatars/'+privateId+'/galleryUploads/sample'),storagePath='avatars/'+privateId+'/audio/sample_track.wav';
      const url='gs://'+storage.name+'/'+storagePath, bytes=local('./test/music_rights_fixture.cjs').silentWav(1000);
      const markers={ownerUid:owner.uid,type:'audio',mediaId:'sample'},createdAt=Date.now();
      const fields={id:'sample',storagePath,createdAt,durationMs:1000};
      await job.create({...markers,...fields,avatarId:privateId,state:'pending',bucket:storage.name,originalFileName:'track.wav',
        byteLength:bytes.length,contentMd5:require('node:crypto').createHash('md5').update(bytes).digest('base64')});
      await storage.file(storagePath).save(bytes,{resumable:false,metadata:{metadata:markers}});
      const publish=()=>writeAsOwner(...declaredMediaWrites(path,url,1,fields),{delete:restName(job.path)});
      assert.equal((await publish()).status,403,'unverified audio cannot be published');
      await local('./lib/mediaDeletion').verifyPendingTrack(db,storage,owner.uid,privateId,'sample',url);
      return publish();
    };
    const price=(stamp,amount)=>writeAsOwner({update:{name,fields:{
      price:{integerValue:String(amount)},mediaCreatedAt:{timestampValue:stamp}}},
      updateMask:{fieldPaths:['price','mediaCreatedAt']},currentDocument:{exists:true},
      updateTransforms:[{fieldPath:'priceEditedAt',setToServerValue:'REQUEST_TIME'}]});
    const stamp=async()=>{
      const response=await fetch(base+path,{headers:{authorization:'Bearer '+owner.token}});
      return (await response.json()).fields.mediaCreatedAt.timestampValue;
    };
    assert.equal((await create()).status,200);
    const previous=await stamp();
    assert.equal((await price(previous,3)).status,200);
    assert.equal(await status(owner,'DELETE',path),200);
    assert.equal((await create()).status,200);
    const replacement=await stamp();
    assert.notEqual(replacement,previous);
    assert.equal((await writeAsOwner({update:{name,fields:{price:{integerValue:'9'}}},
      updateMask:{fieldPaths:['price']}})).status,403,'old unguarded price client');
    assert.equal((await price(previous,7)).status,403);
    assert.equal((await price(replacement,4)).status,200);
  }
  assert.equal(await status(owner,'GET','avatars/'+legacyId+'/images/legacy'),200);
  assert.equal(await status(reader,'GET','avatars/'+legacyId+'/images/legacy'),403);
  const fields = {userId:owner.uid,firstName:'Test',createdAt:100,updatedAt:100};
  assert.equal(await status(owner,'PATCH','users/'+owner.uid+'/avatars/'+publicId,{...fields,id:publicId}),200);
  assert.equal(await status(owner,'PATCH','users/'+owner.uid+'/avatars/missing',{...fields,id:'missing'}),403);
});

test('owner editing collections protect private and public source data; visitors can still read the published avatar', async () => {
  const path='avatars/'+publicId+'/playlists/playlist/';
  assert.equal(await status(reader,'GET','avatars/'+publicId),403);
  assert.equal(await status(reader,'GET','avatars/'+privateId),403);
  for(const [name,id,data] of [['timelineAssets','asset',{mediaId:'sample',type:'image'}],['timelineItems','item',{assetId:'asset',type:'image'}]]) {
    const ref=path+name+'/'+id;
    assert.equal(await status(reader,'GET',ref),403);
    assert.equal(await status(owner,'GET',ref),200);
    assert.equal(await status(reader,'DELETE',ref),403);
    assert.equal(await status(owner,'PATCH',ref,data),200);
    assert.equal(await status(owner,'DELETE',ref),200);
    assert.equal(await status(owner,'PATCH',ref,data),200);
  }
});

test('buyers can read their own backend receipts and transactions; client purchase and entitlement writes are rejected', async () => {
  const path='users/'+reader.uid;
  for(const ref of [path+'/purchased_media/media_test',path+'/transactions/paid']) {
    assert.equal(await status(reader,'GET',ref),200);
    assert.equal(await status(owner,'GET',ref),403);
  }
  assert.equal(await status(reader,'PATCH',path+'/purchased_media/client',{mediaId:'sample'}),403);
  assert.equal(await status(reader,'PATCH',path+'/transactions/client',{type:'media_purchase'}),403);
  assert.equal(await status(reader,'PATCH',path+'/transactions/client',{type:'media_purchase_duplicate'}),403);
  for (const prefix of ['cs','in']) {
    assert.equal(await status(reader,'PATCH',path+'/transactions/'+prefix+'_local_reserved',{type:'other'}),403);
  }
  assert.equal(await status(reader,'PATCH',path,{credits:0}),200);
  assert.equal(await status(reader,'PATCH',path,{credits:1}),403);
});

test('Storage lets the root owner remove an object as well as a legacy-only owner; an unrelated mapping cannot delete the root owner’s file', async () => {
  const path='avatars/'+privateId+'/images/sample.jpg';
  const newPath='avatars/'+privateId+'/images/new.jpg';
  assert.equal(await uploadStatus(reader,newPath),403);
  assert.equal(await ownerUpload(newPath),200);
  assert.equal(await uploadStatus(reader,newPath),403);
  assert.equal(await ownerUpload(newPath),200);
  assert.equal(await storageStatus(reader,'DELETE',path),403);
  assert.equal(await storageStatus(owner,'GET',path),200);
  assert.ok((await storageStatus(owner,'DELETE',path)) < 300);
  const legacy = 'avatars/'+legacyId+'/images/legacy.jpg';
  assert.equal(await storageStatus(reader,'DELETE',legacy),403);
  assert.ok((await storageStatus(owner,'DELETE',legacy)) < 300);
});


test('avatar originals and historical uploads restrict bytes, metadata and listing to the owner', async () => {
  for (const folder of ['avatars/'+privateId+'/videos', 'avatars/'+publicId+'/images',
    'avatars/'+legacyId+'/documents', 'users/'+owner.uid+'/uploads']) {
    const path = folder+'/protected.bin';
    await storage.file(path).save('protected original');
    for (const user of [undefined, reader, owner]) {
      const expected = user === owner ? 200 : 403;
      assert.equal(await storageStatus(user,'GET',path), expected, 'object metadata: '+folder);
      assert.equal(await storageStatus(user,'GET',path,'?alt=media'), expected, 'original bytes: '+folder);
      const list = await fetch(storageBase+'?prefix='+encodeURIComponent(folder+'/')+'&delimiter=%2F', {headers:authHeaders(user)});
      assert.equal(list.status, expected, 'folder listing: '+folder);
    }
  }
});

test('published profile link, paid preview and purchased copy still deliver the respective bytes', async () => {
  const sharp = local('sharp');
  const {getMediaTimelineOffers} = local('./lib/mediaTimeline');
  const {getMediaOfferPreview} = local('./lib/mediaOfferPreview');
  const {buyMediaWithCredits} = local('./lib/mediaPurchase');
  const {randomUUID} = require('node:crypto');
  const avatar = db.collection('avatars').doc(), list = avatar.collection('playlists').doc('published');
  const party = local('./test/localMediaStripe.cjs').localMediaSeller();
  const image = avatar.collection('images').doc('print');
  const source = storage.file(avatar.path+'/images/print.png');
  const hero = storage.file(avatar.path+'/images/profile.png');
  const bytes = await sharp({create:{width:610,height:180,channels:3,background:'green'}}).png().toBuffer();
  const profileBytes = await sharp({create:{width:4,height:4,channels:3,background:'orange'}}).png().toBuffer();
  for (const [file,content] of [[source,bytes],[hero,profileBytes]]) {
    await file.save(content,{metadata:{contentType:'image/png',metadata:{firebaseStorageDownloadTokens:randomUUID()}}});
  }
  await avatar.set({userId:owner.uid,isPublic:true});
  async function ownerLink(file) {
    const location = storageBase+'/'+encodeURIComponent(file.name);
    const metadata = await fetch(location,{headers:authHeaders(owner)});
    assert.equal(metadata.status,200);
    const token = (await metadata.json()).downloadTokens.split(',')[0];
    return location+'?alt=media&token='+encodeURIComponent(token);
  }
  const [profileUrl,sourceUrl] = await Promise.all([ownerLink(hero),ownerLink(source)]);
  const item = {assetId:'item',mediaId:image.id,mediaDocumentId:image.id,type:'image',order:0};
  await Promise.all([
    avatar.update({avatarImageUrl:profileUrl}),
    list.set({weeklySchedules:[{weekday:new Date().getUTCDay() || 7}]}),
    list.collection('timelineAssets').doc('item').set(item),list.collection('timelineItems').doc('item').set(item),
    image.set({...local('./test/localMediaStripe.cjs').localSaleRights(owner.uid),
      url:sourceUrl,storagePath:source.name,thumbUrl:sourceUrl,price:1,originalFileName:'print.png'}),
    db.doc('users/'+owner.uid).set(party,{merge:true}),
    db.doc('users/'+reader.uid).set({walletVersion:2,credits:250},{merge:true})
  ]);
  assert.equal(await status(undefined, 'GET', avatar.path), 403);
  const {getPublicAvatars} = local('./lib/publicAvatarDirectory');
  const published = await getPublicAvatars.run({data:{id:avatar.id}});
  assert.equal(published.items.length, 1);
  assert.equal(published.items[0].id, avatar.id);
  assert.equal(published.items[0].avatarImageUrl, profileUrl);
  assert.equal('userId' in published.items[0], false);
  const profile = await fetch(published.items[0].avatarImageUrl);
  assert.equal(profile.status,200);
  assert.deepEqual(Buffer.from(await profile.arrayBuffer()),profileBytes);
  const data = {avatarId:avatar.id,mediaType:'image',mediaId:image.id,documentId:image.id,playlistId:list.id,itemId:'item'};
  await local('./test/music_rights_fixture.cjs').declareFixtureMusicRights({...data,expectedUrl:sourceUrl,sellerId:owner.uid},{kind:'noMusic'});
  const context = {auth:{uid:reader.uid}};
  const offers = await getMediaTimelineOffers.run({avatarId:avatar.id},context);
  assert.equal(offers.length,1);
  assert.equal(offers[0].media.url,'');
  assert.equal(offers[0].media.thumbUrl,null);
  const preview = await fetch((await getMediaOfferPreview.run(data,context)).url);
  assert.equal(preview.status,200);
  const previewBytes = Buffer.from(await preview.arrayBuffer());
  assert.equal((await sharp(previewBytes).metadata()).width,480);
  const delivery = await buyMediaWithCredits(reader.uid,{...data,price:1,currency:'eur',deliveryConsent:'digital-media-v1',sellerRevision:party.sellerDisclosure.revision});
  assert.notEqual(delivery.downloadUrl,sourceUrl);
  const copy = await fetch(delivery.downloadUrl);
  assert.equal(copy.status,200);
  assert.deepEqual(Buffer.from(await copy.arrayBuffer()),bytes);
  assert.equal(await storageStatus(reader,'GET',source.name,'?alt=media'),403);
});

test('revision journal recovers after restart and keeps published and independently referenced bytes', async () => {
  const {cleanupRevisionJob} = local('./lib/mediaDeletion');
  const avatar = db.collection('avatars').doc(privateId);
  const target = avatar.collection('images').doc('actual');
  async function start(id, parent = avatar) {
    const job = parent.collection('mediaRevisionJobs').doc(id), crop = parent.path + '/images/recrop_' + id + '.jpg';
    const thumb = parent.path + '/images/thumbs/actual_' + id + '.jpg';
    const body = {fields:{ownerUid:{stringValue:owner.uid}, state:{stringValue:'pending'}, collection:{stringValue:'images'}, documentId:{stringValue:target.id},
      paths:{arrayValue:{values:[{stringValue:thumb},{stringValue:crop}]}},
      expiresAt:{timestampValue:new Date(Date.now()+10*86400000).toISOString()}}};
    const create = async user => fetch(base + job.path, {method:'PATCH',headers:{'content-type':'application/json',authorization:'Bearer '+user.token},body:JSON.stringify(body)});
    assert.equal((await create(reader)).status,403);
    assert.equal((await create(owner)).status,200);
    assert.equal(await ownerUpload(crop, {mediaRevision:id}),200);
    assert.equal(await ownerUpload(thumb, {mediaRevision:id}),200);
    assert.equal(await uploadStatus(owner, parent.path+'/images/other.jpg', {mediaRevision:id}),403);
    return {job, crop, thumb};
  }
  const legacy = await start('legacyedit0123456789', db.collection('avatars').doc(legacyId));
  assert.equal(await uploadStatus(reader, legacy.crop, {mediaRevision:legacy.job.id}),403);
  const pending = await start('uncertain01234567890');
  await avatar.collection('media').doc('another-document').set({cropSourceUrl:'gs://'+storage.name+'/'+pending.thumb});
  const abandoned = await pending.job.get();
  await pending.job.delete();  // Same delete event as an expiry after a client crash.
  const cutoff = Date.now()+100;
  await cleanupRevisionJob(abandoned, storage, cutoff);
  await cleanupRevisionJob(abandoned, storage, cutoff);
  assert.equal((await storage.file(pending.crop).exists())[0],false);
  assert.equal((await storage.file(pending.thumb).download())[0].toString(),'local image bytes');
  assert.equal(await uploadStatus(owner, pending.crop, {mediaRevision:pending.job.id}),403);
  const cancelled = await start('cancelled01234567890');
  const cancel = await fetch(base+cancelled.job.path+'?updateMask.fieldPaths=state',{method:'PATCH',
    headers:{'content-type':'application/json',authorization:'Bearer '+owner.token},body:JSON.stringify({fields:{state:{stringValue:'cancelled'}}})});
  assert.equal(cancel.status,200);
  const stopped = await cancelled.job.get();
  await cleanupRevisionJob(stopped,storage,Date.now()+100);
  assert.equal((await storage.file(cancelled.crop).exists())[0],false);
  assert.equal(await uploadStatus(owner,cancelled.crop,{mediaRevision:cancelled.job.id}),403);
  // Simulate a late transport that had already been authorized before cancellation.
  await storage.file(cancelled.thumb).save('late bytes',{metadata:{metadata:{mediaRevision:cancelled.job.id}}});
  await cancelled.job.delete();
  await cleanupRevisionJob(stopped,storage,Date.now()+100);
  assert.equal((await storage.file(cancelled.thumb).exists())[0],false);
  const success = await start('committed01234567890');
  // Use authenticated commit to verify the journal rule and actual atomic pointer update.
  const fields = row => Object.fromEntries(Object.entries(row).map(([k,v])=>[k,{stringValue:v}]));
  const name = ref => 'projects/'+project+'/databases/(default)/documents/'+ref.path;
  const response = await fetch(base.slice(0,-1)+':commit',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+owner.token},
    body:JSON.stringify({writes:[...declaredMediaWrites(target.path,'gs://'+storage.name+'/'+success.crop),
      {update:{name:name(success.job),fields:fields({state:'published'})},updateMask:{fieldPaths:['state']}}]})});
  assert.equal(response.status,200);
  assert.equal(await status(owner,'DELETE',success.job.path),403);
  const published = await success.job.get();
  await success.job.delete();
  await cleanupRevisionJob(published,storage,Date.now()+100);
  assert.equal((await storage.file(success.crop).download())[0].toString(),'local image bytes');
  assert.equal((await storage.file(success.thumb).download())[0].toString(),'local image bytes');
});

test('gallery originals bind bytes and identity; cancelled transfers release only their own unreferenced generation', async () => {
  const {createHash} = require('node:crypto');
  const {cleanupCancelledGalleryUpload,cleanupDeletedMedia,resolveAbandonedGalleryUpload} = local('./lib/mediaDeletion');
  const avatar = db.collection('avatars').doc(privateId), payload = 'paid print';
  async function prepare(id, source=avatar, settings={}) {
    const job = source.collection('galleryUploads').doc(id), path = source.path+'/images/'+id+'.jpg';
    const markers = {ownerUid:owner.uid,mediaId:id,type:'image'};
    const data = {...markers,state:'pending',id,avatarId:source.id,storagePath:path,bucket:storage.name,
      createdAt:Date.now(),originalFileName:'Original.jpg',byteLength:payload.length,
      contentMd5:createHash('md5').update(payload).digest('base64'), ...settings};
    const declaration=mediaDeclaration(source.path+'/images/'+id,path,'free',id);
    const stamp=local('firebase-admin/firestore').Timestamp.now();
    const batch=db.batch();
    batch.create(db.doc(declaration.path),{...declaration.proof,rightsAt:stamp,checksum:data.contentMd5});
    batch.create(job,{...data,...declaration.marker,rightsAt:stamp});
    await batch.commit();
    assert.equal(await ownerUpload(path,{...markers,firebaseStorageDownloadTokens:require('node:crypto').randomUUID()},payload),200,'marked upload');
    return {job,path,markers};
  }
  async function metadata(path, fields) {
    return (await fetch(storageBase+'/'+encodeURIComponent(path), {method:'PATCH',
      headers:{...authHeaders(owner),'content-type':'application/json'},body:JSON.stringify(fields)})).status;
  }
  const a = await prepare('new-image');
  const old = Date.now()+11*86400000;
  const finished = await prepare('unacknowledged-gallery');
  const file = storage.file(finished.path);
  const original = await finished.job.get();
  await resolveAbandonedGalleryUpload(original,storage,Date.now());
  assert.equal((await finished.job.get()).get('state'),'pending','recent transfer retained');
  await resolveAbandonedGalleryUpload(original,storage,old);
  await resolveAbandonedGalleryUpload(original,storage,old);
  const recovered = await avatar.collection('images').doc(finished.job.id).get();
  assert.equal(recovered.get('storagePath'),finished.path);
  assert.ok(recovered.get('mediaCreatedAt'));
  assert.equal((await finished.job.get()).exists,false);
  assert.equal((await file.download())[0].toString(),payload);
  const profile = await prepare('unacknowledged-profile',avatar,{profile:true});
  await resolveAbandonedGalleryUpload(await profile.job.get(),storage,old);
  assert.equal((await profile.job.get()).get('state'),'ready');
  assert.equal((await avatar.collection('images').doc(profile.job.id).get()).exists,false);
  assert.equal((await storage.file(profile.path).download())[0].toString(),payload);
  const profileRow = (await profile.job.get()).data();
  const profileUrl = 'gs://'+storage.name+'/'+profile.path;
  const docName = path => 'projects/'+project+'/databases/(default)/documents/'+path;
  const publishProfile = {update:{name:docName(avatar.path+'/images/'+profile.job.id),fields:{
    id:{stringValue:profile.job.id},url:{stringValue:profileUrl},storagePath:{stringValue:profile.path},
    ...savedRightsFields(profileRow),
    createdAt:{integerValue:String(profileRow.createdAt)}}},updateTransforms:[mediaStamp]};
  const finishProfile = {delete:docName(profile.job.path)};
  assert.equal((await writeAsOwner(publishProfile,finishProfile)).status,403,'profile slot required');
  assert.equal((await writeAsOwner(publishProfile,{update:{name:docName(avatar.path),fields:{
    imageUrls:{arrayValue:{values:[{stringValue:profileUrl}]}},updatedAt:{integerValue:String(Date.now())}}},
    updateMask:{fieldPaths:['imageUrls','updatedAt']}},finishProfile)).status,200,'profile slot and row committed together');
  const interrupted = await prepare('late-profile',avatar,{profile:true});
  const missingFile = storage.file(interrupted.path);
  await missingFile.delete();
  await resolveAbandonedGalleryUpload(await interrupted.job.get(),storage,old);
  const expired = await interrupted.job.get();
  assert.equal(expired.get('state'),'expired');
  assert.ok(expired.get('expiresAt'));
  await missingFile.save(payload,{metadata:{metadata:interrupted.markers}});
  await interrupted.job.delete();
  await resolveAbandonedGalleryUpload(expired,storage,old+11*86400000,true);
  assert.equal((await interrupted.job.get()).get('state'),'ready','late transfer survives TTL');
  const conflict = await prepare('occupied-gallery');
  const prior = avatar.collection('images').doc(conflict.job.id);
  await prior.set({price:7,custom:'keep'});
  await resolveAbandonedGalleryUpload(await conflict.job.get(),storage,old);
  assert.equal((await conflict.job.get()).get('state'),'conflict');
  assert.deepEqual((await prior.get()).data(),{price:7,custom:'keep'});
  const oldAvatar=await prepare('legacy-owner-image',db.collection('avatars').doc(legacyId));
  assert.equal(await uploadStatus(reader,oldAvatar.path,oldAvatar.markers,payload),403,'existing legacy owner mapping required');
  assert.equal(await ownerUpload(a.path,a.markers,payload),200,'same bytes retry');
  assert.equal(await uploadStatus(owner,a.path,a.markers,'other item'),403,'different bytes of same size');
  for (const [field,value] of [['ownerUid',reader.uid],['type','video'],['mediaId','other']]) {
    assert.equal(await metadata(a.path,{metadata:{...a.markers,[field]:value}}),403,'changed '+field);
  }
  assert.equal(await metadata(a.path,{cacheControl:'private,max-age=60'}),200,'ordinary metadata');
  assert.equal(await storageStatus(owner,'DELETE',a.path),403,'pending original');
  const path='avatars/'+privateId+'/images/old.jpg';
  assert.equal(await ownerUpload(path,{},'first'),200);
  assert.equal(await ownerUpload(path,{},'second'),200,'old unmarked upload');
  async function cancel({job}) {
    const result=await fetch(base+job.path+'?updateMask.fieldPaths=state&updateMask.fieldPaths=expiresAt',{
      method:'PATCH',headers:{authorization:'Bearer '+owner.token,'content-type':'application/json'},
      body:JSON.stringify({fields:{state:{stringValue:'cancelled'},expiresAt:{timestampValue:new Date(Date.now()+10*86400000).toISOString()}}})});
    assert.equal(result.status,200,'owner cancellation');
    return job.get();
  }
  const stopped=await cancel(a);
  await cleanupCancelledGalleryUpload(stopped,storage);
  assert.equal((await storage.file(a.path).exists())[0],false,'released abandoned original');
  assert.equal(await uploadStatus(owner,a.path,a.markers,payload),403,'closed reservation cannot start a transfer');
  // The transport had already passed authorization when the user cancelled.
  await storage.file(a.path).save(payload,{metadata:{metadata:a.markers}});
  await a.job.delete();
  await cleanupCancelledGalleryUpload(stopped,storage);
  assert.equal((await storage.file(a.path).exists())[0],false,'late bytes released after TTL');
  const b=await prepare('shared-image'), c=await cancel(b);
  await avatar.collection('media').doc('legacy-file').set({cropOriginalUrl:'gs://'+storage.name+'/'+b.path});
  await cleanupCancelledGalleryUpload(c,storage);
  assert.equal((await storage.file(b.path).download())[0].toString(),payload,'another historical document retains its original');
  const published=await prepare('published-image');
  const name = ref => 'projects/'+project+'/databases/(default)/documents/'+ref.path;
  const target=avatar.collection('images').doc(published.job.id);
  const saved=(await published.job.get()).data();
  const commit=await fetch(base.slice(0,-1)+':commit',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+owner.token},
    body:JSON.stringify({writes:[{update:{name:name(target),fields:{id:{stringValue:target.id},url:{stringValue:'gs://'+storage.name+'/'+published.path},storagePath:{stringValue:published.path},
      ...savedRightsFields(saved),createdAt:{integerValue:String(saved.createdAt)}}},updateTransforms:[mediaStamp]},{delete:name(published.job)}]})});
  assert.equal(commit.status,200,'atomic publication consumes intent');
  assert.equal(await storageStatus(owner,'DELETE',published.path),403,'direct deletion cannot bypass reference checks');
  const removed=await target.get();
  assert.equal(await status(owner,'DELETE',target.path),200,'normal gallery deletion after publish');
  await cleanupDeletedMedia(removed,storage,Date.now()+100);
  assert.equal((await storage.file(published.path).exists())[0],false,'gallery deletion releases original');
});
