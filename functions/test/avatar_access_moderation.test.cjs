const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash,randomUUID}=require('node:crypto');
const admin=require('firebase-admin');
const {Pinecone}=require('@pinecone-database/pinecone');
const {avatarAccess}=require('../lib/avatarAccess');
const {getPublicAvatars}=require('../lib/publicAvatarDirectory');
const {changeCommunity,avatarCommunity}=require('../lib/avatarCommunity');
const {circleAction}=require('../lib/circles');
const {fanVideoAction}=require('../lib/fanVideos');
const {localSaleRights}=require('./localMediaStripe.cjs');
const sharp=require('sharp');
const {moderateAvatar}=require('../lib/avatarModeration');
const {manageAccountErasure,processAccountErasure,onHauauAccountDeleted,retireProfileImage}=require('../lib/accountErasure');

const project='demo-hauau-access';
assert.equal(process.env.GCLOUD_PROJECT,project);
for(const key of ['FIRESTORE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST','FIREBASE_STORAGE_EMULATOR_HOST']){
  assert.match(process.env[key]??'',/^127\.0\.0\.1:\d+$/);
}
async function account(label){
  const email=label+'-'+randomUUID()+'@example.invalid';
  const base='http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo';
  const response=await fetch(base,{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({email,password:'local-demo-only',returnSecureToken:true})});
  assert.equal(response.status,200);
  const {localId:uid,idToken}=await response.json();
  return {uid,idToken,email,token:{name:label,firebase:{sign_in_provider:'password'}}};
}
test('revocation failure preserves the saved password and lets only the owner continue across pages',async t=>{
  const app=admin.initializeApp({projectId:project,storageBucket:project+'.appspot.com'});
  t.after(()=>app.delete());
  const db=app.firestore(),avatar=db.collection('avatars').doc();
  const owner={uid:randomUUID(),token:{firebase:{sign_in_provider:'password'}}};
  const access=(action,fields={},auth=owner)=>avatarAccess.run({auth,data:{avatarId:avatar.id,action,...fields}});
  const file=app.storage().bucket().file(avatar.path+'/images/photo.jpg');
  const token=randomUUID();
  await file.save(Buffer.from('fixture'),{metadata:{metadata:{firebaseStorageDownloadTokens:token}}});
  const url='http://'+process.env.FIREBASE_STORAGE_EMULATOR_HOST+'/v0/b/'+file.bucket.name+'/o/'+encodeURIComponent(file.name)+'?alt=media&token='+token;
  await avatar.set({userId:owner.uid,isPublic:false,avatarImageUrl:url});
  const batch=db.batch();
  for(let i=0;i<25;i++)batch.set(avatar.collection('images').doc(String(i).padStart(2,'0')),{url});
  await batch.commit();
  const fail=t.mock.method(require('../lib/avatarMediaRevocation'),'finishRevocation',async()=>{throw Error('Storage interrupted');});
  const saved=await access('setPassword',{password:'test-only',version:'initial'});
  assert.equal(saved.linksPending,true);
  assert.notEqual(saved.version,'initial');
  assert.deepEqual(await access('settings'),{version:saved.version,protected:true,linksPending:true});
  fail.mock.restore();
  await assert.rejects(access('retryLinks',{},{...owner,uid:randomUUID()}),{code:'permission-denied'});
  assert.deepEqual(await access('retryLinks'),{version:saved.version,protected:true,linksPending:false});
  const current=(await avatar.get()).get('avatarImageUrl');
  assert.notEqual(current,url);
  assert.equal((await avatar.collection('images').doc('24').get()).get('url'),current);
  assert.equal((await access('settings')).linksPending,false);
  assert.equal((await access('retryLinks')).version,saved.version);
});

test('private grant, account-bound favorites, moderation and resumable administrator erasure',async t=>{
  const app=admin.initializeApp({projectId:project,storageBucket:project+'.appspot.com'});
  t.after(()=>app.delete());
  const db=app.firestore();
  const [owner,member,reporter]=await Promise.all(['owner','member','reporter'].map(account));
  const avatar=db.collection('avatars').doc(),aid=avatar.id;
  const call=(fn,auth,data)=>fn.run({auth,data});
  const access=(who,action,fields={})=>call(avatarAccess,who,{avatarId:aid,action,...fields});
  const ruleRead=async(path,who)=>{
    const url='http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/projects/'+project+'/databases/(default)/documents/'+path;
    return (await fetch(url,{headers:who?{authorization:'Bearer '+who.idToken}:{}})).status;
  };
  const listMembers=async(who)=>{
    const endpoint='http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/projects/'+project+'/databases/(default)/documents/'+avatar.path+':runQuery';
    const response=await fetch(endpoint,{method:'POST',headers:{authorization:'Bearer '+who.idToken,'content-type':'application/json'},
      body:JSON.stringify({structuredQuery:{from:[{collectionId:'avatarMembers'}],limit:1}})});
    return response.status;
  };
  const image=admin.storage().bucket().file('avatars/'+aid+'/images/portrait.jpg');
  const bytes=await sharp({create:{width:12,height:12,channels:3,background:'blue'}}).jpeg().toBuffer();
  await image.save(bytes,{metadata:{contentType:'image/jpeg'}});
  const imageUrl='gs://'+image.bucket.name+'/'+image.name;
  await avatar.set({userId:owner.uid,firstName:'Private '+aid,isPublic:false,avatarImageUrl:imageUrl});
  const anonymous = {uid:'anon',token:{firebase:{sign_in_provider:'anonymous'}}};
  for (const guest of [undefined, anonymous]) {
    const gallery = await access(guest,'open');
    assert.equal(gallery.state,'granted');
    assert.equal(gallery.guest,true);
    assert.equal(gallery.isOwner,false);
    assert.equal(gallery.name,'Avatar');
    const file = await access(guest,'media',{key:gallery.media[0].key,accessVersion:gallery.version});
    assert.deepEqual(Buffer.from(file.bytes,'base64'),bytes);
    await assert.rejects(call(avatarCommunity,guest,{avatarId:aid,action:'heart',liked:true}),{code:'unauthenticated'});
  }
  const galleryHint = {id:aid,isPublic:false,guestVisible:true};
  assert.deepEqual((await call(getPublicAvatars,member,{id:aid})).items,[galleryHint]);
  assert.equal((await access(member,'search',{name:'Private '+aid})).items[0].id,aid);
  const open = await access(member,'open');
  assert.equal(open.state,'granted');
  assert.equal(open.passwordless,true);
  assert.equal(open.name,'Avatar');
  assert.equal((await access(owner,'open')).isOwner,true);
  const firstFile=await access(member,'media',{key:open.media[0].key});
  assert.deepEqual(Buffer.from(firstFile.bytes,'base64'),bytes);
  const homeLists=async who=>(await call(getPublicAvatars,who,{memberHome:true})).items.some(row=>row.id===aid);
  const firstResume={key:open.media[0].key,version:open.version,knownGeneration:String(firstFile.generation)};
  const openResume=await access(member,'open',firstResume);
  assert.equal(openResume.confirmedKey,firstResume.key);
  assert.equal(await homeLists(member),true);
  assert.equal(openResume.passwordless,await homeLists(member));
  assert.equal((await access(member,'open',{...firstResume,knownGeneration:'old'})).confirmedKey,undefined);
  assert.equal((await avatar.collection('avatarMembers').doc(member.uid).get()).exists,false);
  assert.equal((await db.doc('users/'+member.uid).get()).get('favoriteAvatarIds'),undefined);
  const viewer = require('../lib/avatarAccess').assertAvatarViewer;
  const view = uid => db.runTransaction(async tx=>viewer(tx,await tx.get(avatar),uid));
  assert.equal(await view(null),'passwordless');
  assert.equal(await view(member.uid),'passwordless');
  const statsPath=avatar.path+'/community/feed';
  await db.doc(statsPath).set({hearts:0,comments:0});
  assert.equal(await ruleRead(statsPath),200);
  assert.equal(await ruleRead(statsPath,member),200);
  await changeCommunity(db,member.uid,{avatarId:aid,action:'heart',liked:true},'Member');
  await changeCommunity(db,member.uid,{avatarId:aid,action:'heart',liked:false},'Member');
  const blockedRef=avatar.collection('avatarMembers').doc(member.uid);
  await blockedRef.set({blocked:true},{merge:true});
  assert.equal((await access(member,'open')).state,'blocked');
  assert.equal(await homeLists(member),false);
  assert.deepEqual(await access(member,'open',firstResume),{state:'blocked'});
  assert.deepEqual((await call(getPublicAvatars,member,{id:aid})).items,[]);
  assert.equal((await access(member,'search',{name:'Private '+aid})).items.length,0);
  assert.equal(await ruleRead(statsPath,member),403);
  await assert.rejects(view(member.uid),{code:'permission-denied'});
  await assert.rejects(changeCommunity(db,member.uid,{avatarId:aid,action:'heart',liked:true},'Member'),{code:'permission-denied'});
  await blockedRef.delete();
  const settings=await access(owner,'settings');
  const temporary=await access(owner,'setPassword',{password:'temporary',version:settings.version});
  assert.equal((await access(member,'open')).state,'password');
  const removed=await access(owner,'setPassword',{password:'',version:temporary.version});
  assert.equal((await access(member,'open')).passwordless,true);
  assert.equal((await access(undefined,'open')).guest,true);
  assert.equal(await ruleRead(statsPath),200);
  assert.equal((await blockedRef.get()).exists,false);
  const v=await access(owner,'setPassword',{password:'first',version:removed.version});
  assert.deepEqual((await call(getPublicAvatars,member,{id:aid})).items,[]);
  assert.equal(await ruleRead(statsPath,member),403);
  assert.equal(await ruleRead(statsPath),403);
  await assert.rejects(view(null),{code:'permission-denied'});
  await assert.rejects(view(member.uid),{code:'permission-denied'});
  await assert.rejects(access(member,'media',{key:open.media[0].key,accessVersion:open.version}),{code:'permission-denied'});
  for (const guest of [undefined, anonymous]) {
    assert.deepEqual(await access(guest,'open'),{state:'guest'});
  }
  assert.equal((await access(owner,'setPassword',{password:'first',version:v.version})).version,v.version);
  assert.equal(await ruleRead(avatar.path+'/privateAccess/password',member),403);
  assert.equal((await access(member,'open')).state,'password');
  assert.equal((await access(member,'unlock',{password:'wrong'})).state,'wrong');
  assert.equal((await access(member,'unlock',{password:'first'})).state,'granted');
  const granted=await access(member,'open');
  assert.equal(granted.state,'granted');
  const mediaKey = granted.media[0].key;
  const file = await access(member,'media',{key:mediaKey});
  assert.deepEqual(Buffer.from(file.bytes,'base64'),bytes);
  const warm = await access(member,'media',{key:mediaKey,knownGeneration:String(file.generation)});
  const resume = {key:mediaKey,version:granted.version,knownGeneration:String(file.generation)};
  const confirmed = await access(member,'open',resume);
  assert.equal(confirmed.confirmedKey,mediaKey);
  for (const who of [owner,member]) {
    const direct=await access(who,'open',resume);
    assert.equal(direct.confirmedKey,mediaKey);
    assert.equal(direct.ownerPortraitRevision,who === owner ?
      createHash('sha256').update(JSON.stringify([aid,imageUrl])).digest('hex') : undefined);
    assert.equal(await homeLists(who),false);
    assert.notEqual(direct.passwordless,true);
  }
  assert.equal(confirmed.generation,String(file.generation));
  assert.equal(confirmed.favorite,true);
  for (const mismatch of [{version:'obsolete'},{key:'removed'},{knownGeneration:'overwritten'}]) {
    assert.equal((await access(member,'open',{...resume,...mismatch})).confirmedKey,undefined);
  }
  assert.equal((await access(undefined,'open',resume)).confirmedKey,undefined);
  assert.equal(warm.unchanged,true);
  assert.equal(warm.bytes,undefined);
  assert.deepEqual(Buffer.from((await access(member,'media',{key:mediaKey,knownGeneration:'old'})).bytes,'base64'),bytes);
  await assert.rejects(access(undefined,'media',{key:mediaKey,accessVersion:'initial'}),{code:'permission-denied'});
  assert.deepEqual((await db.doc('users/'+member.uid).get()).get('favoriteAvatarIds'),[aid]);
  await access(owner,'block',{uid:member.uid,blocked:true});
  assert.deepEqual(await access(member,'open',resume),{state:'blocked'});
  assert.equal((await access(member,'media',{key:mediaKey,knownGeneration:String(file.generation)})).state,'blocked');
  assert.equal((await access(member,'unlock',{password:'first'})).state,'blocked');
  await access(owner,'block',{uid:member.uid,blocked:false});
  assert.equal((await access(member,'open')).state,'granted');
  assert.equal((await avatar.collection('avatarMembers').doc(member.uid).collection('history').get()).size,2);
  await access(owner,'setPassword',{password:'second',version:v.version});
  assert.deepEqual(await access(member,'open',resume),{state:'password'});
  assert.equal((await access(member,'open')).state,'password');
  assert.equal((await call(getPublicAvatars,member,{id:aid,favorite:true})).items[0].firstName,'Avatar');
  assert.equal((await access(member,'unlock',{password:'first'})).state,'wrong');
  assert.equal((await access(member,'unlock',{password:'second'})).state,'granted');

  await avatar.update({isPublic:true});
  // Bootstrap pre-index favorites while public. A view alone is not a member.
  const {advanceFavoriteMembers}=require('../lib/avatarFavoriteMembers');
  const {projectArtistFavorites}=require('../lib/campaignArtistIndex');
  const reverse=avatar.collection('avatarMembers');
  const marker=avatar.collection('memberIndex').doc('favorites');
  await assert.rejects(access(reporter,'indexMembers'),{code:'permission-denied'});
  await access(owner,'indexMembers');
  await access(reporter,'open');
  assert.equal((await reverse.doc(reporter.uid).get()).exists,false);
  const old=reverse.doc(member.uid);
  await old.update({passwordJoined:admin.firestore.FieldValue.delete()});
  const followers=db.batch();
  for(let n=0;n<64;n++) followers.set(db.doc('users/legacy-'+n),{displayName:'Favorite '+n,favoriteAvatarIds:[aid]});
  await followers.commit();
  const first=await marker.get();
  await advanceFavoriteMembers(first);
  await advanceFavoriteMembers(first); // repeated delivery must not restart the scan
  while(!(await marker.get()).get('ready')) await advanceFavoriteMembers(await marker.get());
  assert.equal((await old.get()).get('passwordJoined'),true);
  assert.equal(await listMembers(owner),200);
  assert.equal(await listMembers(reporter),403);
  const list=reverse.where('following','==',true).orderBy(admin.firestore.FieldPath.documentId());
  const collected=[];
  let page=await list.limit(30).get();
  while(!page.empty){
    collected.push(...page.docs.map(doc=>doc.id));
    page=await list.startAfter(page.docs.at(-1)).limit(30).get();
  }
  assert.equal(collected.length,65);
  assert.equal(new Set(collected).size,65);
  assert.equal((await reverse.where('passwordJoined','==',true).get()).size,1);
  // Public save/remove/save includes a rename and out-of-order deliveries.
  const favoriteUser=db.doc('users/'+reporter.uid);
  await favoriteUser.set({favoriteAvatarIds:[aid],displayName:'Report account'},{merge:true});
  await projectArtistFavorites(reporter.uid,[aid]);
  await access(owner,'block',{uid:reporter.uid,blocked:true});
  await favoriteUser.update({favoriteAvatarIds:[]});
  await projectArtistFavorites(reporter.uid,[aid]);
  assert.equal((await reverse.doc(reporter.uid).get()).get('following'),false);
  assert.equal((await reverse.doc(reporter.uid).get()).get('blocked'),true);
  await access(owner,'block',{uid:reporter.uid,blocked:false});
  await favoriteUser.update({favoriteAvatarIds:[aid], displayName:'Updated name'});
  await projectArtistFavorites(reporter.uid,[aid]);
  await projectArtistFavorites(reporter.uid,[aid]);
  assert.equal((await reverse.doc(reporter.uid).get()).get('name'),'Updated name');
  assert.notEqual((await reverse.doc(reporter.uid).get()).get('joined'),true);
  assert.equal((await call(getPublicAvatars,reporter,{id:aid,favorite:true})).items.length,1);
  await avatar.update({isPublic:false});
  const ownFavorite = (await call(getPublicAvatars,owner,{id:aid,favorite:true})).items;
  assert.equal(ownFavorite.length,1);
  assert.equal(ownFavorite[0].userId,owner.uid);
  assert.equal(ownFavorite[0].isPublic,false);
  assert.equal((await call(getPublicAvatars,reporter,{id:aid,favorite:true})).items.length,0);
  assert.equal((await access(reporter,'open')).state,'password');
  assert.equal(await listMembers(owner),200);
  assert.equal(await listMembers(reporter),403);
  assert.equal((await access(member,'open')).state,'granted');
  assert.equal((await call(getPublicAvatars,member,{id:aid,favorite:true})).items.length,1);
  await avatar.update({isPublic:true});
  const feed=avatar.collection('community').doc('feed'),id=feed.collection('threads').doc().id;
  const write=(who,data)=>changeCommunity(db,who.uid,{avatarId:aid,...data},who.token.name);
  await write(member,{action:'comment',requestId:id,text:'visible'});
  const moderate=(who,action,fields={})=>call(moderateAvatar,who,{avatarId:aid,kind:'text',id,action,...fields});
  const pic=avatar.collection('images').doc('portrait');
  await pic.set({...localSaleRights(owner.uid),url:imageUrl,id:pic.id,originalFileName:'Portrait.jpg'});
  const circleId='circle',post={type:'image',documentId:pic.id,title:'Portrait',caption:'',points:5};
  await call(circleAction,owner,{avatarId:aid,circleId,action:'publish',posts:[post],title:'Member circle',edit:0,rightsTerms:'circle-post-rights-v1'});
  const revision=(await avatar.collection('circles').doc(circleId).get()).get('revision');
  const scope={circleId,revision,index:0};
  await write(member,{...scope,action:'comment',requestId:id,text:'Separate post comment'});
  await moderate(reporter,'report',scope);
  await moderate(owner,'hold',scope);
  assert.equal((await write(member,{...scope,action:'list'})).items.length,0);
  assert.equal((await feed.collection('threads').doc(id).get()).exists,true);
  await moderate(owner,'restore',scope);
  assert.equal((await write(member,{...scope,action:'list'})).items[0].text,'Separate post comment');
  await assert.rejects(moderate(reporter,'report',{...scope,index:1}));
  const clip=avatar.collection('fanVideos').doc();
  const version=(await avatar.collection('circles').doc(circleId).get()).get('posts')[0].version;
  const videoFields={id:clip.id,kind:'video'};
  await clip.set({...scope,version,sender:member.uid,name:'Member',title:'Portrait',owner:owner.uid,
    state:'approved',feed:'demo-post',publishedFeed:'demo-post',length:12});
  await clip.collection('access').doc('state').set({state:'approved'});
  await avatar.collection('fanFeeds').doc('demo-post').set({count:1});
  await moderate(reporter,'report',videoFields);
  await moderate(owner,'hold',videoFields);
  const readClip=who=>call(fanVideoAction,who,{avatarId:aid,id:clip.id,action:'read',validateOnly:true});
  assert.equal((await readClip(owner)).state,'held');
  await assert.rejects(readClip(reporter));
  assert.equal(await ruleRead(clip.path+'/access/state',reporter),403);
  await moderate(owner,'restore',videoFields);
  await moderate(owner,'delete',videoFields);
  await assert.rejects(readClip(owner));
  await moderate(reporter,'report');await moderate(reporter,'report');
  const ticket=avatar.collection('commentReports').doc('text-'+id);
  assert.equal((await ticket.collection('reporters').get()).size,1);
  assert.equal(await ruleRead(ticket.path,reporter),403);
  assert.equal(await ruleRead(ticket.path,owner),200);
  assert.equal((await feed.collection('threads').doc(id).get()).get('status'),undefined);
  await assert.rejects(moderate(reporter,'hold'));
  await avatar.update({isPublic:false});
  assert.equal(await ruleRead(ticket.path,owner),200);
  assert.equal(await ruleRead(ticket.path,reporter),403);
  await moderate(owner,'hold');await moderate(owner,'hold');
  await moderate(owner,'restore');
  await avatar.update({isPublic:true});
  await moderate(owner,'hold');
  assert.equal((await feed.get()).get('comments'),0);
  await moderate(owner,'restore');await moderate(owner,'block');
  await assert.rejects(write(member,{action:'heart',liked:true}),{code:'permission-denied'});
  await moderate(owner,'unblock');
  await write(member,{action:'heart',liked:true});
  await moderate(owner,'delete');
  assert.equal((await feed.collection('threads').doc(id).get()).exists,false);
  const other=feed.collection('threads').doc().id, keep=feed.collection('threads').doc().id;
  await write(member,{action:'comment',requestId:other,text:'legacy text'});
  await write(reporter,{action:'comment',requestId:keep,text:'preserve this'});
  const authorProfile=db.doc('users/'+member.uid);
  await authorProfile.set({displayName:'Earlier'},{merge:true});
  const profileBucket=admin.storage().bucket();
  const {ownerObjectFinalized}=require('../lib/ownerStorage');
  const {reconcileProfileUploads}=require('../lib/accountErasure');
  async function pendingPhoto() {
    const file=profileBucket.file('users/'+member.uid+'/images/profileImage/profile_'+db.collection('users').doc().id+'.jpg');
    await file.save('crop',{metadata:{metadata:{profileUpload:'pending-v1'}}});
    const [meta]=await file.getMetadata();
    await ownerObjectFinalized.run({data:{bucket:profileBucket.name,name:file.name,generation:meta.generation,metadata:meta.metadata}});
    return file;
  }
  const orphan=await pendingPhoto(),saved=await pendingPhoto(),reused=await pendingPhoto();
  const readPhoto=async (file,who)=> (await fetch('http://'+process.env.FIREBASE_STORAGE_EMULATOR_HOST+
    '/v0/b/'+profileBucket.name+'/o/'+encodeURIComponent(file.name),{headers:who?{authorization:'Bearer '+who.idToken}:{}})).status;
  assert.equal(await readPhoto(orphan,member),200);
  assert.ok([401,403].includes(await readPhoto(orphan,reporter)));
  assert.ok([401,403].includes(await readPhoto(orphan,null)));
  await authorProfile.update({profileImageUrl:'gs://'+profileBucket.name+'/'+saved.name});
  await reused.save('later');
  await reconcileProfileUploads(Date.now());
  assert.equal((await orphan.exists())[0],true);
  await reconcileProfileUploads(Date.now()+90000000);
  assert.equal((await orphan.exists())[0],false);
  assert.equal((await saved.exists())[0],true);
  assert.equal((await reused.download())[0].toString(),'later');
  const oldPhoto=profileBucket.file('users/'+member.uid+'/images/profileImage/profile_old.jpg');
  const currentPhoto=profileBucket.file('users/'+member.uid+'/images/profileImage/profile_new.jpg');
  const foreignPhoto=profileBucket.file('users/'+owner.uid+'/images/profileImage/profile_other.jpg');
  await Promise.all([oldPhoto.save('old'),currentPhoto.save('current'),foreignPhoto.save('other')]);
  const setPhoto=async file=>{
    await authorProfile.update({profileImageUrl:'gs://'+profileBucket.name+'/'+file.name});
    return authorProfile.get();
  };
  assert.equal(await readPhoto(oldPhoto,null),200);
  const replaced=await setPhoto(oldPhoto);
  const updated=await setPhoto(currentPhoto);
  const retire=(before,after)=>retireProfileImage.run({params:{uid:member.uid},data:{before,after}});
  await setPhoto(oldPhoto);
  await retire(replaced,updated);
  assert.equal((await oldPhoto.exists())[0],true);
  await setPhoto(currentPhoto);
  await retire(replaced,updated);
  await retire(replaced,updated);
  assert.equal((await oldPhoto.exists())[0],false);
  assert.equal((await currentPhoto.exists())[0],true);
  const wrongOwner=await setPhoto(foreignPhoto);
  await retire(wrongOwner,await setPhoto(currentPhoto));
  assert.equal((await foreignPhoto.exists())[0],true);
  const reply=feed.collection('threads').doc(),held=feed.collection('threads').doc();
  await write(member,{action:'comment',requestId:reply.id,text:'Reply',rootId:keep});
  await write(reporter,{action:'heart',rootId:reply.id,liked:true});
  await moderate(reporter,'report',{id:reply.id});
  const savedTicket=avatar.collection('commentReports').doc('text-'+reply.id);
  assert.equal((await savedTicket.get()).get('name'),'Earlier');
  await write(member,{action:'comment',requestId:held.id,text:'Under review'});
  await moderate(reporter,'report',{id:held.id});
  await moderate(owner,'hold',{id:held.id});
  const beforeAlias=await authorProfile.get();
  await authorProfile.update({displayName:'Final alias',firstName:'Private',lastName:'Author',
    email:'spoof@example.invalid',phoneNumber:'+4900000'});
  const afterAlias=await authorProfile.get();
  const gate=authorProfile.path+'/accountChecks/deletion';
  assert.equal(await ruleRead(gate,member),404);
  assert.equal(await ruleRead(gate,reporter),403);
  const packages=db.doc('creditPackageOrders/'+member.uid);
  await packages.set({pending:['fixture']});
  assert.equal(await ruleRead(gate,member),403);
  await packages.set({pending:[]});
  assert.equal(await ruleRead(gate,member),404);
  await authorProfile.update({creditsFrozen:true});
  assert.equal(await ruleRead(gate,member),403);
  await authorProfile.update({creditsFrozen:false});
  // Simulate the historic digest-only author record.
  await feed.collection('receipts').doc(other).update({uid:admin.firestore.FieldValue.delete()});
  const owned=db.collection('avatars').doc();
  await owned.set({userId:member.uid,isPublic:true});
  const legacyOnly=authorProfile.collection('avatars').doc();
  await legacyOnly.set({id:legacyOnly.id,userId:member.uid});
  const oldUpload=profileBucket.file('avatars/'+legacyOnly.id+'/images/old.jpg');
  const oldChat=profileBucket.file('chats/'+legacyOnly.id+'/files/past.mp3');
  await Promise.all([oldUpload.save('old'),oldChat.save('old')]);
  const conflict=db.doc('users/'+reporter.uid+'/avatars/'+legacyOnly.id);
  await conflict.set({id:legacyOnly.id,userId:reporter.uid});
  const legacyChat=admin.storage().bucket().file('chats/'+owned.id+'/files/past.mp3');
  const otherChat=admin.storage().bucket().file('chats/'+owned.id+'2/files/keep.mp3');
  await Promise.all([legacyChat.save('fixture'),otherChat.save('other')]);
  const ownComment=owned.collection('community').doc('feed').collection('threads').doc();
  await write(member,{avatarId:owned.id,action:'comment',requestId:ownComment.id,text:'Own discussion'});
  t.mock.method(Pinecone.prototype,'listIndexes',async()=>({indexes:[]}));
  process.env.PINECONE_API_KEY='local-emulator-test';
  const principal={...owner,token:{...owner.token,isAdmin:true}};
  await admin.auth().setCustomUserClaims(owner.uid,{isAdmin:true});
  const request={email:member.email,action:'erase',confirmedUid:member.uid};
  await assert.rejects(call(manageAccountErasure,reporter,request));
  await assert.rejects(call(manageAccountErasure,principal,{...request,confirmedUid:owner.uid}));
  await assert.rejects(call(manageAccountErasure,principal,request),/Ambiguous historical avatar/);
  assert.equal((await oldUpload.exists())[0],true);
  await conflict.delete();
  const packageSlot=packages.collection('slots').doc('open');
  await packageSlot.set({orderId:'pending'});
  await assert.rejects(call(manageAccountErasure,principal,request),{code:'failed-precondition'});
  await packageSlot.delete();
  const openGhost=db.collection('ghostCashOrders').doc();
  await openGhost.create({uid:member.uid,state:'pending'});
  await assert.rejects(call(manageAccountErasure,principal,request),{code:'failed-precondition'});
  assert.equal((await db.doc('accountErasures/'+member.uid).get()).exists,false);
  await openGhost.update({state:'expired'});
  await call(manageAccountErasure,principal,request);
  const job=db.doc('accountErasures/'+member.uid);
  await onHauauAccountDeleted.run({uid:member.uid,email:member.email,providerData:[]},{});
  assert.equal((await job.get()).get('commentDisplayName'),undefined);
  assert.equal(await ruleRead(job.path+'/private/commentContact',principal),403);
  await assert.rejects(write(member,{action:'comment',requestId:feed.collection('threads').doc().id,text:'Late'}));
  for(let i=0;i<200;i++){
    const snapshot=await job.get();
    if(snapshot.get('phase')==='done')break;
    const event={params:{uid:member.uid},data:{after:snapshot}};
    await processAccountErasure.run(event);
    await processAccountErasure.run(event);
  }
  assert.equal((await job.get()).get('phase'),'done');
  assert.equal((await job.get()).get('commentDisplayName'),undefined);
  assert.equal((await legacyChat.exists())[0],false,'legacy file remained');
  assert.equal((await oldUpload.exists())[0],false);
  assert.equal((await oldChat.exists())[0],false);
  assert.ok((await db.doc('avatars/'+legacyOnly.id).get()).get('deletionReceipt'));
  assert.equal((await otherChat.exists())[0],true,'another avatar was affected');
  const historical=await feed.collection('threads').doc(other).get();
  assert.equal(historical.get('displayName'),undefined);
  assert.equal(historical.get('authorDeleted'),true);
  assert.equal(historical.get('comment'),'legacy text');
  assert.equal((await reply.get()).get('displayName'),'Final alias');
  assert.equal((await reply.get()).get('authorDeleted'),true);
  assert.equal((await reply.get()).get('hearts'),1);
  assert.equal((await reply.get()).get('parentCommentId'),keep);
  assert.equal((await savedTicket.get()).get('name'),'Final alias');
  assert.equal((await savedTicket.get()).get('authorDeleted'),true);
  assert.equal((await savedTicket.get()).get('author'),null);
  assert.equal((await savedTicket.collection('reporters').get()).size,1);
  assert.equal((await feed.collection('receipts').doc(reply.id).get()).get('uid'),undefined);
  assert.equal(await ruleRead(feed.path+'/receipts/'+reply.id,reporter),403);
  assert.equal((await held.get()).exists,false);
  assert.equal((await feed.collection('heldComments').doc(held.id).get()).get('authorDeleted'),true);
  assert.equal((await ownComment.get()).get('authorDeleted'),true);
  assert.equal(await ruleRead(ownComment.path,reporter),403);
  await assert.rejects(write(reporter,{avatarId:owned.id,action:'visibleNames',ids:[ownComment.id]}));
  assert.equal((await feed.collection('threads').doc(keep).get()).exists,true);
  assert.equal((await feed.collection('threads').doc(keep).get()).get('displayName'),undefined);
  assert.equal((await write(reporter,{...scope,action:'list'})).items.length,1);
  assert.equal((await write(reporter,{...scope,action:'visibleNames',ids:[id]})).names[id].authorDeleted,true);
  const circleComment=(await write(reporter,{...scope,action:'list'})).items[0];
  assert.equal(circleComment.authorDeleted,true);
  assert.equal(circleComment.displayName,'Final alias');
  assert.equal((await feed.get()).get('hearts'),0);
  assert.equal((await feed.get()).get('comments'),3);
  await assert.rejects(moderate(owner,'restore',{id:held.id}),{code:'permission-denied'});
  assert.equal((await held.get()).exists,false);
  const names=(await write(reporter,{action:'visibleNames',ids:[reply.id]})).names;
  assert.deepEqual(names[reply.id],{displayName:'Final alias',authorDeleted:true,replyToName:'Updated name',mentionsMe:true,replyToId:keep});
  await assert.rejects(moderate(owner,'report',{id:reply.id}),{code:'permission-denied'});
  assert.equal((await savedTicket.get()).get('name'),'Final alias');
  await assert.rejects(moderate(reporter,'listDeleted'),{code:'permission-denied'});
  await assert.rejects(moderate(principal,'delete',{id:reply.id}),{code:'permission-denied'});
  const listing=await moderate(principal,'listDeleted');
  assert.equal(listing.items.find(row=>row.path===reply.path).displayName,'Final alias');
  const item={path:reply.path,version:0};
  // Deliver the rename after the account has already disappeared.
  const {trackCommentNames}=require('../lib/commentNameHistory');
  await trackCommentNames.run({data:{before:beforeAlias,after:afterAlias}});
  const history=await moderate(principal,'historyDeleted',item);
  assert.equal(history.nameAtPost,'Earlier');
  assert.deepEqual(history.items.map(e=>e.name),['Final alias']);
  const record=db.doc('deletedUserAccounts/'+history.reference);
  const dispute={account:history.reference,caseId:'CASE-123'};
  const contact={name:'Private Author',email:member.email};
  assert.equal((await record.get()).get('links'),undefined);
  assert.equal((await job.collection('private').get()).empty,true);
  assert.equal(await ruleRead(record.path,principal),403);
  assert.doesNotMatch(JSON.stringify([listing,history,(await reply.get()).data(),(await job.get()).data()]),/Private Author|@|\+4900000/);
  await assert.rejects(moderate(reporter,'businessDeleted',dispute),{code:'permission-denied'});
  await assert.rejects(moderate(principal,'businessDeleted',{account:history.reference}),{code:'invalid-argument'});
  const contactOnly=await moderate(principal,'businessDeleted',dispute);
  assert.deepEqual(contactOnly.commentContact,contact);
  assert.deepEqual(contactOnly.items,[]);
  assert.equal(contactOnly.uid,member.uid);
  assert.deepEqual(await moderate(principal,'historyDeleted',{path:historical.ref.path}),{items:[]});
  await assert.rejects(moderate(reporter,'historyDeleted',item),{code:'permission-denied'});
  await assert.rejects(moderate(reporter,'noteDeleted',{...item,note:'Spoof'}),{code:'permission-denied'});
  await assert.rejects(moderate(principal,'deleteDeleted',{path:feed.collection('threads').doc(keep).path,version:0}));
  await moderate(principal,'noteDeleted',{...item,note:'Explanation'});
  assert.equal((await reply.get()).get('comment'),'Reply');
  assert.equal((await reply.get()).get('adminNote'),'Explanation');
  await assert.rejects(moderate(principal,'deleteDeleted',item),{code:'aborted'});
  await moderate(principal,'deleteDeleted',{...item,version:1});
  assert.equal((await reply.get()).exists,false);
  assert.equal((await savedTicket.get()).exists,false);
  assert.equal((await savedTicket.collection('reporters').get()).size,0);
  const archive=feed.collection('heldComments').doc(held.id);
  await assert.rejects(moderate(principal,'historyDeleted',item),{code:'permission-denied'});
  const heldHistory=await moderate(principal,'historyDeleted',{held:true,path:archive.path});
  assert.equal(heldHistory.nameAtPost,'Earlier');
  assert.equal(heldHistory.reference,history.reference);
  const sixMonthsLater=new Date();
  sixMonthsLater.setUTCMonth(sixMonthsLater.getUTCMonth()+6);
  const clock=t.mock.method(Date,'now',()=>sixMonthsLater.getTime());
  try {
    assert.deepEqual(await moderate(principal,'historyDeleted',{held:true,path:archive.path}),heldHistory);
    assert.deepEqual((await moderate(principal,'businessDeleted',{...dispute,account:member.uid})).commentContact,contact);
    await assert.rejects(moderate(reporter,'historyDeleted',{held:true,path:archive.path}),{code:'permission-denied'});
  } finally { clock.mock.restore(); }
  await moderate(principal,'deleteDeleted',{held:true,path:archive.path,version:0});
  assert.equal((await archive.get()).exists,false);
  assert.equal((await feed.get()).get('comments'),2);
  await assert.rejects(moderate(owner,'block',{id:reply.id}));
  assert.equal((await feed.collection('threads').doc(id).get()).exists,false);
  assert.equal((await ticket.get()).exists,false);
  assert.equal((await clip.get()).exists,false);
  assert.equal((await owned.get()).get('userId'),undefined);
  assert.equal((await db.doc('users/'+member.uid).get()).exists,false);
  assert.equal((await avatar.get()).get('userId'),owner.uid);
  await assert.rejects(admin.auth().getUser(member.uid),{code:'auth/user-not-found'});
  const extra=db.collection('avatars').doc();
  await extra.set({isPublic:false,userId:owner.uid});
  const optionalJoin=action=>call(avatarAccess,reporter,{avatarId:extra.id,action});
  assert.equal((await optionalJoin('open')).state,'granted');
  assert.equal((await extra.collection('avatarMembers').doc(reporter.uid).get()).exists,false);
  assert.equal((await optionalJoin('unlock')).state,'granted');
  const optedIn=await extra.collection('avatarMembers').doc(reporter.uid).get();
  assert.equal(optedIn.get('following'),true);
  assert.equal(optedIn.get('passwordJoined'),false);
});

test('deleting one author avatar only retires its own comments, including held and unreported text', async t=>{
  const app=admin.initializeApp({projectId:project,storageBucket:project+'.appspot.com'});
  t.after(()=>app.delete());
  process.env.PINECONE_API_KEY='local-emulator-test';
  t.mock.method(Pinecone.prototype,'listIndexes',async()=>({indexes:[]}));
  const {deleteOwnedAvatar}=require('../lib/avatarDeletion');
  const db=app.firestore();
  const [writer,owner,viewer,staff]=await Promise.all(['writer','destination','viewer','staff'].map(account));
  const [a,b,destination]=Array.from({length:3},()=>db.collection('avatars').doc());
  await Promise.all([a.set({userId:writer.uid,nickname:'A'}),b.set({userId:writer.uid,nickname:'B'}),
    destination.set({userId:owner.uid,isPublic:true}),admin.auth().setCustomUserClaims(staff.uid,{isAdmin:true})]);
  const feed=destination.collection('community').doc('feed'),threads=feed.collection('threads');
  const write=(user,input)=>changeCommunity(db,user.uid,{avatarId:destination.id,...input});
  const post=(id,authorAvatarId,extra={})=>write(writer,{action:'comment',text:'Example',requestId:id,authorAvatarId,...extra});
  const moderate=(auth,action,id,extra={})=>moderateAvatar.run({auth,data:{avatarId:destination.id,kind:'text',id,action,...extra}});
  const profile=db.doc('users/'+writer.uid);
  await profile.set({displayName:'  Writer  ',firstName:'Private'});
  const choices=await write(writer,{action:'commentAuthors'});
  assert.deepEqual(choices.items.map(x=>x.id).sort(),[a.id,b.id].sort());
  await assert.rejects(post(threads.doc().id,undefined),{code:'failed-precondition'});
  await assert.rejects(post(threads.doc().id,destination.id),{code:'permission-denied'});
  const [first,second,held,reply]=Array.from({length:4},()=>threads.doc());
  await post(first.id,a.id);await post(second.id,b.id);await post(held.id,a.id);
  await post(reply.id,a.id,{rootId:second.id,replyTo:second.id});
  await assert.rejects(post(first.id,b.id),{code:'already-exists'});
  await moderate(viewer,'report',held.id);await moderate(owner,'hold',held.id);
  assert.equal((await first.get()).get('authorAvatarId'),undefined);
  assert.equal((await feed.collection('receipts').doc(first.id).get()).get('authorAvatarId'),a.id);
  await a.update({deleting:true});
  await assert.rejects(post(threads.doc().id,b.id,{rootId:first.id}),{code:'failed-precondition'});
  await assert.rejects(moderate(viewer,'report',first.id),{code:'permission-denied'});
  await assert.rejects(moderate(owner,'restore',held.id),{code:'permission-denied'});
  await post(threads.doc().id,b.id,{rootId:second.id});
  const erase=()=>deleteOwnedAvatar.run({auth:writer,data:{avatarId:a.id}});
  await erase();await erase();
  assert.equal((await first.get()).get('authorDeleted'),true);
  await profile.update({displayName:'Later'});
  const {names}=await write(viewer,{action:'visibleNames',ids:[first.id,reply.id,second.id]});
  assert.deepEqual(names[first.id],{displayName:'Writer',authorDeleted:true});
  assert.equal(names[reply.id].displayName,'Writer');
  assert.equal(names[second.id].displayName,'Later');
  assert.equal((await feed.collection('heldComments').doc(held.id).get()).get('displayName'),'Writer');
  assert.equal((await reply.get()).get('authorDeleted'),true);
  assert.equal((await second.get()).get('authorDeleted'),undefined);
  assert.equal((await feed.collection('receipts').doc(second.id).get()).get('authorAvatarId'),b.id);
  assert.equal((await feed.collection('heldComments').doc(held.id).get()).get('authorDeleted'),true);
  await assert.rejects(post(threads.doc().id,a.id),{code:'permission-denied'});
  await assert.rejects(moderate(owner,'delete',held.id),{code:'permission-denied'});
  await assert.rejects(moderate(viewer,'report',first.id),{code:'permission-denied'});
  await assert.rejects(post(threads.doc().id,b.id,{rootId:second.id,replyTo:reply.id}),{code:'failed-precondition'});
  await post(threads.doc().id,b.id,{rootId:second.id});
  await moderate(staff,'noteDeleted',first.id,{path:first.path,note:'Context',version:0});
  assert.equal((await first.get()).get('adminNote'),'Context');
  await moderate(staff,'deleteDeleted',first.id,{path:first.path,version:1});
  assert.equal((await first.get()).exists,false);
  assert.equal((await second.get()).exists,true);
});

test('a late Auth event cannot erase a reused identity or the reserved persona namespace',async t=>{
  const app=admin.initializeApp({projectId:project,storageBucket:project+'.appspot.com'});
  t.after(()=>app.delete());
  const db=app.firestore(),uid=randomUUID();
  await app.auth().createUser({uid,email:uid+'@example.invalid'});
  await app.auth().deleteUser(uid);
  const event={timestamp:new Date().toISOString()};
  await app.auth().createUser({uid,email:'new-'+uid+'@example.invalid'});
  const profile=db.doc('users/'+uid),global=db.doc('accountErasures/global'),marker=global.collection('imports').doc('personas-test');
  await profile.set({displayName:'New profile'});
  await marker.set({revision:'keep'});
  for(const id of [uid,'global']) {
    await onHauauAccountDeleted.run({uid:id,email:'previous@example.invalid',providerData:[]},event);
    assert.equal((await db.doc('accountErasures/'+id).get()).exists,false);
  }
  const {prepareAccountDeletion}=require('../lib/avatarDeletion');
  await assert.rejects(prepareAccountDeletion.run({auth:{uid:'global',token:{firebase:{sign_in_provider:'password'}}},
    data:{uid:'global',erasePersonalData:true}}),{code:'permission-denied'});
  await global.set({phase:'profile',step:4,erasePersonalData:true});
  await processAccountErasure.run({params:{uid:'global'},data:{after:await global.get()}});
  assert.equal((await marker.get()).get('revision'),'keep');
  assert.equal((await profile.get()).get('displayName'),'New profile');
  assert.equal((await app.auth().getUser(uid)).email,'new-'+uid+'@example.invalid');
});

test('self-erasure requires a live confirmation by the account owner and protects the principal',async t=>{
  const app=admin.initializeApp({projectId:project,storageBucket:project+'.appspot.com'});
  t.after(()=>app.delete());
  const db=app.firestore(), member=await account('prepare'), uid=member.uid;
  const {prepareAccountDeletion}=require('../lib/avatarDeletion');
  const prepare=(data={},auth=member)=>prepareAccountDeletion.run({auth,data:{uid,erasePersonalData:true,...data}});
  const job=db.doc('accountErasures/'+uid),guard=db.doc('creditPackageOrders/'+uid),profile=db.doc('users/'+uid);
  await profile.set({displayName:'Member'});
  await assert.rejects(prepare({uid:randomUUID()}),{code:'permission-denied'});
  await assert.rejects(prepare({}, {uid,token:{firebase:{sign_in_provider:'anonymous'}}}),{code:'permission-denied'});
  // The actual Auth address matters even when an older ID token omitted it.
  const principal=t.mock.method(require('../lib/campaignCatalog'),'isPrincipalAddress',address=>address===member.email);
  await assert.rejects(prepare(),{code:'failed-precondition'});
  principal.mock.restore();
  await profile.update({payoutsFrozen:true});
  await assert.rejects(prepare(),{code:'failed-precondition'});
  await profile.update({payoutsFrozen:false});
  assert.ok((await db.getAll(job,guard)).every(row=>!row.exists));
  const first=await prepare();
  assert.equal(first.erasePersonalData,true);
  assert.equal((await job.get()).exists,false);
  await assert.rejects(prepare(),{code:'aborted'});
  await prepare({cancel:true,guard:first.guard});
  assert.equal((await guard.get()).get('erasePersonalData'),undefined);
  const next=await prepare();
  await prepare({cancel:true,guard:first.guard});
  assert.equal((await guard.get()).get('deletionGuard'),next.guard);
  assert.equal((await job.get()).exists,false);
  assert.equal((await profile.get()).get('displayName'),'Member');
  // A later console deletion after expiration must not inherit that choice.
  await guard.update({deletionUntil:Date.now()-1});
  await app.auth().deleteUser(uid);
  await onHauauAccountDeleted.run({uid,email:member.email,providerData:[]},{timestamp:new Date().toISOString()});
  assert.equal((await job.get()).get('erasePersonalData'),undefined);
});

test('self-erasure removes private files and dead shares but preserves other discussions, moderation and business records',async t=>{
  const app=admin.initializeApp({projectId:project,storageBucket:project+'.appspot.com'});
  t.after(()=>app.delete());
  const db=app.firestore(),bucket=app.storage().bucket(),member=await account('erase'),other=await account('remain');
  const {prepareAccountDeletion,deleteOwnedAvatar}=require('../lib/avatarDeletion');
  const {PineconeService}=require('../lib/pinecone_service');
  const {libraryRef}=require('../lib/libraryDelivery');
  const {mediaKey}=require('../lib/mediaPricing');
  const {uid}=member,user=db.doc('users/'+uid),peer=db.doc('users/'+other.uid);
  const job=db.doc('accountErasures/'+uid),guard=db.doc('creditPackageOrders/'+uid);
  const owned=db.collection('avatars').doc(),avatar=owned.parent.doc(),retired=owned.parent.doc();
  const feed=avatar.collection('community').doc('feed'),threads=feed.collection('threads');
  const post=threads.doc(),reply=threads.doc(),legacy=threads.doc(),held=threads.doc(),prior=threads.doc();
  const tickets=avatar.collection('commentReports'),ticket=tickets.doc('text-'+held.id);
  const check=feed.collection('authorChecks').doc(held.id),archived=feed.collection('heldComments').doc(held.id);
  process.env.PINECONE_API_KEY='local-emulator-test';
  const active=process.env.PINECONE_INDEX||'avatars-index',removed=[];
  t.mock.method(Pinecone.prototype,'listIndexes',async()=>({indexes:[{name:active}]}));
  t.mock.method(Pinecone.prototype,'index',name=>({
    describeIndexStats:async()=>({namespaces:{}}),
    namespace:ns=>({
      deleteAll:async()=>{assert.match(ns,/^prepared\/v1\//);removed.push([name,ns]);},
      deleteMany:async filter=>{assert.equal(filter.$or[0].userId.$eq,uid);removed.push([name,ns]);},
    }),
  }));
  const personal=t.mock.method(PineconeService.prototype,'deleteAccountImports',async id=>assert.equal(id,uid));
  await user.set({displayName:'Old name',credits:42});
  await peer.set({displayName:'Other'});
  await avatar.set({userId:other.uid,isPublic:true});
  await retired.set({userId:uid,isPublic:true});
  const write=(author,row,extra={})=>changeCommunity(db,author.uid,{
    avatarId:avatar.id,action:'comment',requestId:row.id,text:'Text '+row.id,...extra,
  });
  await write(member,prior,{authorAvatarId:retired.id});
  await deleteOwnedAvatar.run({auth:member,data:{avatarId:retired.id}});
  assert.equal((await prior.get()).get('authorDeleted'),true);
  const oldMedia=[retired.path+'/images/old.jpg','fanMedia/'+retired.id+'/old',
    'fanUploads/'+retired.id+'/old','chats/'+retired.id+'/files/past.mp3'].map(path=>bucket.file(path));
  const neighbour=bucket.file(retired.path+'x/images/keep.jpg');
  const oldText=retired.collection('community').doc('feed').collection('threads').doc();
  await Promise.all([...oldMedia,neighbour].map(file=>file.save(file.name)));
  await oldText.set({comment:'Old discussion'});
  assert.deepEqual(removed,[]);
  await user.update({displayName:'  Last public name  ',firstName:'Private'});
  await write(member,post);
  await write(other,reply,{rootId:post.id});
  await write(member,legacy,{rootId:post.id,replyTo:reply.id});
  const del=admin.firestore.FieldValue.delete();
  await feed.collection('receipts').doc(legacy.id).update({uid:del,replyTo:del});
  await write(member,held);
  const moderate=(action,id=held.id)=>moderateAvatar.run({auth:other,data:{avatarId:avatar.id,id,kind:'text',action}});
  await moderate('report',post.id);
  const open=tickets.doc('text-'+post.id);
  await post.update({displayName:'Old name',profileName:'Old name',replyToName:'Old name'});
  await moderate('report');
  await moderate('hold');
  await check.set({comment:'Held copy'});
  assert.ok((await ticket.get()).get('excerpt'));
  assert.ok((await archived.get()).exists);
  const countBefore=(await feed.get()).get('comments');
  assert.equal(countBefore,4);
  const shares=[];
  for(const destination of [owned,retired]) {
    const shared=db.collection('ghostShareLinks').doc();
    const source=db.doc('ghostShareSources/'+mediaKey([destination.id,other.uid]));
    const device=source.collection('devices').doc();
    await shared.set({avatarId:destination.id,sender:other.uid});
    if(destination===owned)await source.set({token:shared.id});
    await device.set({createdAt:123});
    shares.push(shared,source,device);
  }
  await owned.set({userId:uid,isPublic:true});
  const own=owned.collection('community').doc('feed').collection('threads').doc();
  await write(member,own,{avatarId:owned.id});
  const upload=bucket.file(user.path+'/uploads/audio/private.mp3'),picture=bucket.file(user.path+'/images/profileImage/profile_'+post.id+'.jpg');
  const copy=bucket.file(user.path+'/moments/'+avatar.id+'/private.jpg');
  const kept=bucket.file(peer.path+'/moments/'+owned.id+'/paid.jpg');
  await Promise.all([upload,picture,copy,kept].map(file=>file.save(file.name)));
  const pending=db.collection('pendingProfileUploads').doc(),unrelated=pending.parent.doc();
  const moment=user.collection('moments').doc(),link=libraryRef(uid,moment.id),bill=user.collection('transactions').doc();
  const receipt=user.collection('purchased_media').doc(),otherReceipt=peer.collection('purchased_media').doc();
  await Promise.all([
    moment.set({tags:['private'],storedUrl:copy.name}),bill.set({amount:42,type:'media_purchase',userId:uid,
      status:'completed',invoiceNumber:'invoice',invoiceBasis:{invoiceNumber:'invoice',dateMs:Date.now(),
        totalCents:42,buyer:{email:'receipt@example.invalid'}}}),
    link.set({uid,momentId:moment.id,basis:'checkout_original',path:copy.name}),
    pending.set({path:picture.name}),unrelated.set({path:peer.path+'/images/profileImage/profile_'+post.id+'.jpg'}),
    receipt.set({avatarId:avatar.id,momentId:moment.id,price:42,mediaUrl:'gs://'+bucket.name+'/'+avatar.path+'/images/missing.jpg'}),
    otherReceipt.set({avatarId:owned.id,price:42,storedUrl:'gs://'+bucket.name+'/'+kept.name,mediaUrl:'external'}),
  ]);
  const prepared=await prepareAccountDeletion.run({auth:member,data:{uid,erasePersonalData:true}});
  assert.deepEqual(prepared,{ready:true,guard:(await guard.get()).get('deletionGuard'),erasePersonalData:true});
  assert.equal((await job.get()).exists,false);
  assert.ok((await post.get()).exists);
  await app.auth().deleteUser(uid);
  await assert.rejects(prepareAccountDeletion.run({auth:member,data:{uid,cancel:true,guard:prepared.guard}}),
    {code:'auth/user-not-found'});
  assert.equal((await guard.get()).get('deletionGuard'),prepared.guard);
  const event={timestamp:new Date().toISOString()};
  const signal=()=>onHauauAccountDeleted.run({uid,email:member.email,providerData:[]},event);
  await signal();
  assert.equal((await guard.get()).get('deletionGuard'),undefined);
  assert.equal((await job.get()).get('phase'),'avatars');
  for(let i=0;i<250;i++) {
    const snapshot=await job.get();
    assert.equal(snapshot.get('erasePersonalData'),true);
    if(snapshot.get('phase')==='done')break;
    const step={params:{uid},data:{after:snapshot}};
    await processAccountErasure.run(step);
    await processAccountErasure.run(step);
  }
  await signal();
  assert.equal((await job.get()).get('phase'),'done');
  assert.equal(personal.mock.callCount(),1);
  assert.equal((await user.get()).exists,false,'an unbacked balance must not keep the deleted profile');
  const accountRef=require('../lib/commentNameHistory').deletedAccountKey(uid);
  const business=await db.doc('deletedUserAccounts/'+accountRef).get();
  assert.equal(business.get('links')[0].reference,'transactions/'+bill.id);
  assert.equal(business.get('commentContact.name'),'Private');
  assert.equal(business.get('commentContact.email'),member.email);
  assert.doesNotMatch(JSON.stringify(business.data()),/receipt@example.invalid|Last public name/);
  assert.equal((await feed.collection('receipts').doc(post.id).get()).get('accountRef'),accountRef);
  assert.equal((await receipt.get()).get('mediaUrl'),undefined);
  assert.equal((await receipt.get()).get('price'),42);
  assert.equal((await peer.get()).get('displayName'),'Other');
  for(const doc of await db.getAll(own,oldText,held,check,pending,moment,link,...shares))
    assert.equal(doc.exists,false,doc.ref.path);
  assert.equal((await feed.get()).get('comments'),countBefore);
  for(const row of await db.getAll(post,legacy,prior,archived)) {
    assert.equal(row.get('comment'),'Text '+row.id);
    assert.equal(row.get('authorDeleted'),true);
    // A previous avatar deletion keeps its original snapshot. A digest-only
    // legacy receipt never exposed the name to other readers.
    assert.equal(row.get('displayName'),row.id===legacy.id?undefined:row.id===prior.id?'Old name':'Last public name');
    for(const field of ['profileName','replyToName','uid','authorKey','firstName'])
      assert.equal(row.get(field),undefined);
    const proof=await feed.collection('receipts').doc(row.id).get();
    assert.equal(proof.get('uid'),undefined);
    assert.equal(proof.get('authorAvatarId'),undefined);
    assert.equal(proof.get('authorKey'),mediaKey(['account',avatar.id,uid]));
    assert.equal(proof.get('authorDeleted'),true);
    if(row.id===legacy.id)assert.equal(proof.get('replyTo'),reply.id);
  }
  for(const [ref,status,original] of [[open,'open',post],[ticket,'held',held]]) {
    const report=await ref.get();
    assert.equal(report.get('status'),status);
    assert.equal(report.get('excerpt'),'Text '+original.id);
    assert.equal(report.get('author'),null);
    assert.equal(report.get('name'),'Last public name');
    assert.equal(report.get('authorDeleted'),true);
    assert.ok((await ref.collection('reporters').doc(other.uid).get()).exists);
  }
  assert.equal((await reply.get()).get('comment'),'Text '+reply.id);
  assert.equal((await reply.get()).get('parentCommentId'),post.id);
  const {names}=await changeCommunity(db,other.uid,{avatarId:avatar.id,action:'visibleNames',ids:[post.id,reply.id,legacy.id]});
  assert.deepEqual(names[post.id],{displayName:'Last public name',authorDeleted:true});
  assert.equal(names[reply.id].replyToName,'Last public name');
  assert.equal(names[legacy.id].displayName,'');
  assert.equal(names[reply.id].replyToDeleted,true);
  assert.equal(names[reply.id].mine,true);
  assert.equal(names[legacy.id].replyToId,reply.id);
  await assert.rejects(moderate('restore'),{code:'permission-denied'});
  assert.equal((await held.get()).exists,false);
  assert.ok((await db.getAll(unrelated,bill,receipt,otherReceipt)).every(row=>row.exists));
  for(const file of [upload,picture,copy,...oldMedia])assert.equal((await file.exists())[0],false,file.name);
  assert.equal((await neighbour.exists())[0],true);
  assert.deepEqual(removed.sort(),[owned.id,retired.id].flatMap(id=>[
    [active,'prepared/v1/'+id],[active,uid+'_'+id],
  ]).sort());
  assert.equal((await kept.download())[0].toString(),kept.name);
  // A later seller deletion must skip this retired buyer, not try to copy
  // the unavailable original from their still valid business receipt.
  await deleteOwnedAvatar.run({auth:other,data:{avatarId:avatar.id}});
  assert.equal((await copy.exists())[0],false);
  assert.ok((await receipt.get()).exists);
});

test('self-erasure retries orphaned chat namespaces before dropping the last ownership evidence',async t=>{
  const app=admin.initializeApp({projectId:project,storageBucket:project+'.appspot.com'});
  t.after(()=>app.delete());
  const db=app.firestore(),uid='test_user_'+randomUUID(),other=uid+'_other';
  const chats=db.collection('avatarUserChats'),job=db.doc('accountErasures/'+uid);
  const sent=chats.doc(uid+'_missing_avatar').collection('messages').doc();
  const duplicate=sent.parent.doc(),retired=chats.doc(uid+'_retired'),old=chats.doc(uid+'_old_root');
  const sameKey=sent.parent.doc('zz_foreign');
  const foreign=chats.doc(other+'_missing_avatar').collection('messages').doc();
  const wrong=db.collection('unrelated').doc(uid+'_missing_avatar').collection('messages').doc();
  const ambiguous=chats.doc(other+'_shared');
  const fact=db.collection('avatarFactsQueue').doc(),history=db.doc('users/'+uid+'/avatars/past/dailySummaries/today');
  const message={user_id:uid,avatar_id:'missing_avatar',content:'private'};
  const {mediaKey}=require('../lib/mediaPricing');
  await Promise.all([
    job.set({phase:'profile',step:4,uploadsRevoked:true,pagesRetired:true,erasePersonalData:true}),
    db.doc('avatars/retired').set({deletionReceipt:mediaKey([uid,'retired'])}),
    sent.set(message),duplicate.set(message),foreign.set({...message,user_id:other}),wrong.set(message),
    sameKey.set({user_id:uid+'_missing',avatar_id:'avatar',content:'foreign'}),
    ambiguous.set({userId:other,avatarId:'shared'}),ambiguous.collection('messages').doc().set({user_id:uid,avatar_id:'other_shared'}),
    retired.set({userId:uid,avatarId:'retired'}),old.set({user_id:uid,avatar_id:'old_root'}),
    history.set({summary:'private'}),fact.set({user_id:uid,avatar_id:'facts_only'}),
  ]);
  process.env.PINECONE_API_KEY='local-emulator-test';
  t.mock.method(require('../lib/pinecone_service').PineconeService.prototype,'deleteAccountImports',async()=>{});
  const targets=['missing_avatar','old_root','retired','facts_only','past'].map(id=>uid+'_'+id),removed=[];
  const names=[...targets,foreign.parent.parent.id,ambiguous.id];
  let outage=true;
  t.mock.method(Pinecone.prototype,'listIndexes',async()=>outage?{}:{indexes:[{name:process.env.PINECONE_INDEX||'avatars-index'}]});
  t.mock.method(Pinecone.prototype,'index',()=>({
    describeIndexStats:async()=>({namespaces:Object.fromEntries(names.map(name=>[name,{}]))}),
    namespace:name=>({deleteMany:async filter=>{
      assert.equal(filter.$or[0].userId.$eq,uid);
      assert.equal(name,uid+'_'+filter.$or[1].$and[1].avatar_id.$eq);
      removed.push(name);
    }}),
  }));
  const step={params:{uid},data:{after:await job.get()}};
  await assert.rejects(processAccountErasure.run(step),/Memory index list incomplete/);
  assert.ok((await db.getAll(sent,old,retired,fact,history)).every(row=>row.exists));
  outage=false;
  await processAccountErasure.run(step);
  await processAccountErasure.run(step);
  assert.equal((await job.get()).get('phase'),'done');
  assert.deepEqual(removed.sort(),targets.sort());
  assert.ok((await db.getAll(sent,duplicate,old,retired,fact,history)).every(row=>!row.exists));
  assert.ok((await db.getAll(foreign,wrong,ambiguous,sameKey)).every(row=>row.exists));
});

test('direct Auth deletion retains text and blocks replies to the exact deleted target across pages',async t=>{
  const app=admin.initializeApp({projectId:project,storageBucket:project+'.appspot.com'});
  t.after(()=>app.delete());
  const db=app.firestore(), author=await account('self'), reader=await account('other');
  const avatar=db.collection('avatars').doc(), feed=avatar.collection('community').doc('feed');
  const threads=feed.collection('threads'), receipts=feed.collection('receipts');
  const root=threads.doc(), target=threads.doc(), nested=threads.doc();
  await avatar.set({userId:reader.uid,isPublic:true});
  await db.doc('users/'+author.uid).set({displayName:'Last name'});
  await db.doc('users/'+reader.uid).set({displayName:'Still active'});
  const write=(user,row,extra={})=>changeCommunity(db,user.uid,{
    avatarId:avatar.id,action:'comment',requestId:row.id,text:'Text',...extra,
  });
  await write(author,root);
  await write(reader,target,{rootId:root.id});
  await write(author,nested,{rootId:root.id,replyTo:target.id});
  const del=admin.firestore.FieldValue.delete();
  await receipts.doc(nested.id).update({uid:del,replyTo:del});
  const batch=db.batch(), more=Array.from({length:104},()=>threads.doc());
  const reports=[],members=[];
  for(let i=0;i<27;i++){
    const report=avatar.collection('commentReports').doc();
    const marker=report.collection('reporters').doc(author.uid);
    batch.create(report,{kind:'text',status:'open',author:reader.uid});
    batch.create(marker,{reported:true});
    reports.push(marker);
    const member=avatar.collection('circles').doc().collection('members').doc(author.uid);
    batch.create(member,{revision:1});
    members.push(member);
  }
  // The missing parent's first page contains only other users. The erased
  // account still owns a later member. Prefix-neighbour IDs must not vanish.
  const circles=avatar.collection('circles');
  const crowded=circles.doc('!many');
  for(let i=0;i<32;i++)batch.create(crowded.collection('members').doc('!'+i),{revision:2});
  for(const id of ['!many','!many-x','!many0','Ä','🎵']) {
    const circle=circles.doc(id);
    if(id==='!many0')batch.create(circle,{title:'Keep parent'});
    const member=circle.collection('members').doc(author.uid);
    members.push(member);
    batch.create(member,{revision:3});
  }
  const unrelatedMember=avatar.collection('archive').doc('other').collection('members').doc(author.uid);
  batch.create(unrelatedMember,{revision:4});
  const consent=db.doc('timelineAdConsent/'+author.uid), heard=consent.collection('tracks').doc();
  const visits=db.collection('timelineAdPlacements').doc().collection('visits');
  const paid=visits.doc(),other=visits.doc(),unrelated=db.collection('other').doc().collection('visits').doc();
  const {mediaKey}=require('../lib/mediaPricing');
  const sponsor=db.doc('chatSponsorVisits/'+mediaKey([author.uid,avatar.id]));
  const ad=db.collection('timelineAds').doc(),person=mediaKey(['member',author.uid]);
  const crowd=ad.collection('audience'),viewer=crowd.doc(person),browser=crowd.doc(mediaKey(['browser','shared']));
  const readerMember=crowd.doc(mediaKey(['member',reader.uid]));
  const day=ad.collection('days').doc('1970-01-01'),night=ad.collection('days').doc('1970-01-02');
  const daytime=day.collection('audience').doc(person),nighttime=night.collection('audience').doc(person);
  const otherPerson=day.collection('audience').doc(readerMember.id);
  const replay=db.collection('timelineAds').doc().collection('audience').doc(person);
  const unrelatedPerson=db.collection('timelineAds').doc().collection('audience').doc(person);
  batch.create(ad,{remaining:987,metrics:{billed:13,listeners:7,reach:12}});
  batch.create(day,{billed:13,reach:12});
  batch.create(viewer,{reached:true,listened:true,billed:true});
  batch.create(daytime,{reached:true});
  batch.create(nighttime,{listened:true});
  batch.create(readerMember,{reached:true,listened:true});
  batch.create(otherPerson,{listened:true});
  batch.create(browser,{billed:true,member:person,listened:true});
  batch.create(replay,{listened:true});
  batch.create(unrelatedPerson,{listened:true});
  batch.create(consent,{enabled:true});
  batch.create(heard,{revision:'v1'});
  batch.create(sponsor,{counted:true});
  batch.create(paid,{uid:author.uid,billed:true,view:10,campaignId:ad.id,listenedMs:10,play:86400001});
  batch.create(visits.doc(),{uid:author.uid,campaignId:replay.parent.parent.id,play:23,replay:true});
  batch.create(other,{uid:reader.uid,listenedMs:20});
  batch.create(unrelated,{uid:author.uid,campaignId:unrelatedPerson.parent.parent.id,play:10});
  for(let i=0;i<101;i++)batch.create(visits.doc(),{uid:author.uid});
  for(const row of more){
    batch.create(row,{comment:'Old text'});
    batch.create(receipts.doc(row.id),{uid:author.uid});
  }
  batch.update(feed,{comments:107});
  await batch.commit();
  const {runAccountDocumentImport}=require('../lib/accountErasure');
  process.env.PINECONE_API_KEY='local-emulator-test';
  const imported=[],indexName=process.env.PINECONE_INDEX||'avatars-index';
  t.mock.method(Pinecone.prototype,'listIndexes',async()=>({indexes:[{name:indexName}]}));
  t.mock.method(Pinecone.prototype,'index',name=>({namespace:scope=>({
    async deleteMany(filter){
      assert.equal(name,indexName);
      assert.equal(scope,author.uid);
      assert.deepEqual(filter,{userId:{$eq:author.uid}});
      imported.push(scope);
      if(imported.length===1)throw Error('Local provider unavailable');
    },
  })}));
  const guard=db.doc('creditPackageOrders/'+author.uid);
  const denied=()=>runAccountDocumentImport(author.uid,async()=>assert.fail('write after erasure'));
  await guard.set({deletionUntil:Date.now()+60000});
  assert.equal(await denied(),false);
  await guard.delete();
  let started,finish;
  const ready=new Promise(resolve=>started=resolve),pending=new Promise(resolve=>finish=resolve);
  const inFlight=runAccountDocumentImport(author.uid,async()=>{started();await pending;});
  await ready;
  await admin.auth().deleteUser(author.uid);
  await onHauauAccountDeleted.run({uid:author.uid,email:author.email,providerData:[]},{});
  const job=db.doc('accountErasures/'+author.uid);
  assert.equal(await denied(),false);
  const {timelineAdAction}=require('../lib/timelineAds');
  const setPreference=()=>timelineAdAction.run({auth:{uid:author.uid,token:{firebase:{}}},data:{action:'setPreference',enabled:true,previous:null}});
  await assert.rejects(setPreference(),{code:'permission-denied'});
  let pages=0,reportPage=false,circlePage=false,visitPage=false;
  for(let i=0;i<200;i++){
    const snapshot=await job.get();
    if(snapshot.get('phase')==='done')break;
    if(snapshot.get('avatar')===avatar.id && snapshot.get('afterReceipt'))pages++;
    const run=()=>processAccountErasure.run({params:{uid:author.uid},data:{after:snapshot}});
    if(snapshot.get('afterReport'))reportPage=true;
    if(snapshot.get('afterCircle'))circlePage=true;
    if(snapshot.get('afterVisit'))visitPage=true;
    if(snapshot.get('phase')==='profile'&&visitPage&&!imported.length){
      await assert.rejects(run(),/Document import pending/);
      assert.deepEqual(imported,[]);
      finish();
      assert.equal(await inFlight,true);
      await assert.rejects(run(),/Local provider unavailable/);
      assert.equal((await job.get()).get('phase'),'profile');
    }
    await run();
    if(snapshot.get('afterReport')||snapshot.get('afterCircle')||snapshot.get('afterVisit'))await run();
  }
  assert.equal((await job.get()).get('phase'),'done');
  assert.deepEqual(imported,[author.uid,author.uid]);
  assert.ok(reportPage && circlePage && visitPage);
  assert.ok((await db.getAll(...reports,...members,sponsor,consent,heard)).every(d=>!d.exists));
  assert.equal((await crowded.collection('members').get()).size,32);
  assert.equal((await crowded.get()).exists,false);
  assert.equal((await circles.doc('!many0').get()).get('title'),'Keep parent');
  assert.equal((await unrelatedMember.get()).get('revision'),4);
  assert.deepEqual((await viewer.get()).data(),{billed:true});
  assert.ok((await db.getAll(daytime,nighttime,replay)).every(d=>!d.exists));
  assert.deepEqual((await browser.get()).data(),{billed:true,member:person,listened:true});
  assert.deepEqual((await readerMember.get()).data(),{reached:true,listened:true});
  assert.deepEqual((await otherPerson.get()).data(),{listened:true});
  assert.deepEqual((await unrelatedPerson.get()).data(),{listened:true});
  assert.deepEqual((await ad.get()).data(),{remaining:987,metrics:{billed:13,listeners:7,reach:12}});
  assert.deepEqual((await day.get()).data(),{billed:13,reach:12});
  assert.deepEqual((await paid.get()).data(),{billed:true,view:10,campaignId:ad.id});
  assert.equal((await visits.get()).size,2);
  assert.equal((await other.get()).get('listenedMs'),20);
  assert.ok((await unrelated.get()).exists);
  await assert.rejects(setPreference(),{code:'permission-denied'});
  assert.ok(pages>0);
  assert.ok((await db.getAll(...more,root)).every(row=>row.get('authorDeleted')===true && row.get('displayName')==='Last name'));
  assert.equal((await nested.get()).get('displayName'),undefined);
  assert.equal((await feed.get()).get('comments'),107);
  const late=threads.doc();
  await assert.rejects(write(reader,late,{rootId:root.id,replyTo:nested.id}),{code:'failed-precondition'});
  assert.equal((await late.get()).exists,false);
  const {names}=await changeCommunity(db,reader.uid,{avatarId:avatar.id,action:'visibleNames',ids:[nested.id,target.id]});
  assert.deepEqual(names[nested.id],{displayName:'',authorDeleted:true,replyToName:'Still active',mentionsMe:true,replyToId:target.id});
  assert.deepEqual(names[target.id],{displayName:'Still active',mine:true,replyToName:'Last name',replyToDeleted:true,replyToId:root.id});
});

