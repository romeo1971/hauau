const {test,after} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const project = process.env.GCLOUD_PROJECT || 'demo-hauau-feed';
process.env.FIREBASE_CONFIG = JSON.stringify({projectId:project,storageBucket:project+'.appspot.com'});
const {changeCommunity, avatarCommunity} = require('../lib/avatarCommunity');
const host = process.env.FIRESTORE_EMULATOR_HOST;
assert.match(host || '', /^127\.0\.0\.1:\d+$/);
const app = admin.initializeApp({projectId:project});
const db = app.firestore();
after(()=>app.delete());

test('two visitors can comment, reply and heart independently of private chats and publication settings',async()=>{
  const avatar=db.collection('avatars').doc(), owner='owner-'+avatar.id;
  const feed=avatar.collection('community').doc('feed'), rows=feed.collection('threads');
  const root=rows.doc().id, reply=rows.doc().id, nested=rows.doc().id;
  const write=(uid,data)=>changeCommunity(db,uid,{avatarId:avatar.id,...data});
  const read=(doc,method='GET')=>fetch('http://'+host+'/v1/projects/'+project+'/databases/(default)/documents/'+doc.path,
    {method,...(method==='PATCH'?{body:JSON.stringify({fields:{hearts:{integerValue:999}}})}:{})});
  const lease=db.collection('ownerStorage').doc(owner);
  await Promise.all([avatar.set({userId:owner,isPublic:true}),
    db.doc('users/visitorA').set({displayName:'Alex'}),db.doc('users/visitorB').set({displayName:'Sam'})]);
  await assert.rejects(avatarCommunity.run({data:{avatarId:avatar.id,action:'heart',liked:true}}),e=>e.code==='unauthenticated');
  const comment={action:'comment',requestId:root,text:'First public comment'};
  await write('visitorA',comment);
  await write('visitorA',comment);
  await assert.rejects(write('visitorB',comment),e=>e.code==='already-exists');
  await write('visitorB',{action:'comment',rootId:root,replyTo:root,requestId:reply,text:'A reply'});
  await write('visitorA',{action:'comment',rootId:root,replyTo:reply,requestId:nested,text:'Reply to Sam'});
  await assert.rejects(write('visitorB',{action:'comment',rootId:reply,requestId:rows.doc().id,text:'Wrong thread'}));
  await Promise.all(['visitorA','visitorB'].map(uid=>write(uid,{action:'heart',liked:true})));
  await write('visitorA',{action:'heart',liked:true});
  await write('visitorB',{action:'heart',liked:true,rootId:reply});
  assert.equal((await feed.get()).get('comments'),3);
  assert.equal((await feed.get()).get('hearts'),2);
  assert.equal((await rows.doc(reply).get()).get('hearts'),1);
  const {names}=await write('visitorB',{action:'visibleNames',ids:[nested,root]});
  assert.equal(names[nested].replyToName,'Sam');
  assert.equal(names[root].displayName,'Alex');
  assert.equal((await rows.doc(nested).get()).get('replyToName'),undefined);
  assert.equal((await rows.doc(root).get()).get('displayName'),undefined);
  assert.equal((await read(feed)).status,200);
  assert.equal((await read(rows.doc(root))).status,403);
  assert.equal((await read(rows.doc(root),'PATCH')).status,403);
  assert.equal((await read(feed.collection('viewers').doc('visitorA').collection('hearts').doc('entry'))).status,403);
  await write('visitorA',{action:'heart',liked:false});
  assert.equal((await feed.get()).get('hearts'),1);
  assert.equal((await db.doc('avatarUserChats/visitorA_'+avatar.id).collection('messages').get()).size,0);
  await assert.rejects(write('visitorB',{action:'settings',setting:'visible',value:false}));
  await write(owner,{action:'settings',setting:'compose',value:false});
  await assert.rejects(write('visitorA',{...comment,requestId:rows.doc().id}),e=>e.code==='permission-denied');
  assert.equal((await read(rows.doc(root))).status,403);
  await write(owner,{action:'settings',setting:'visible',value:false});
  assert.equal((await read(rows.doc(root))).status,403);
  await assert.rejects(write('visitorA',{action:'heart',liked:true,rootId:root}));
  await write(owner,{action:'settings',setting:'visible',value:true});
  await avatar.update({isPublic:false});
  await avatar.collection('privateAccess').doc('password').set({hash:'test'});
  assert.equal((await read(feed)).status,403);
  assert.equal((await read(rows.doc(root))).status,403);
  await assert.rejects(write('visitorA',{action:'heart',liked:true}));
  await avatar.update({isPublic:true});
  await lease.set({plan:'month',paidUntil:Date.now()-1});
  assert.equal((await read(rows.doc(root))).status,403);
  await write('visitorA',{action:'heart',liked:true});
  assert.equal((await feed.get()).get('hearts'),2);
});

test('discussion text is visible to registered members of the app', {
  skip:!process.env.FIREBASE_AUTH_EMULATOR_HOST,
}, async () => {
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  assert.match(authHost, /^127\.0\.0\.1:\d+$/);
  const avatar = db.collection('avatars').doc();
  const feed = avatar.collection('community').doc('feed');
  const comment = feed.collection('threads').doc();
  await avatar.set({userId:'owner-'+avatar.id,isPublic:true});
  await comment.set({text:'Visible to members'});
  async function reader(details) {
    const response = await fetch('http://'+authHost+'/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({returnSecureToken:true,...details}),
    });
    assert.equal(response.status,200);
    const {idToken,localId} = await response.json();
    const read = async (target=comment) => (await fetch('http://'+host+'/v1/projects/'+project+'/databases/(default)/documents/'+target.path,{
      headers:{Authorization:'Bearer '+idToken},
    })).status;
    return Object.assign(read,{uid:localId});
  }
  const guest = await reader({});
  const member = await reader({email:avatar.id+'@example.invalid',password:'local-'+avatar.id});
  assert.equal(await guest(),403);
  assert.equal(await member(),200);
  for(const [path,value] of [['creditPackageOrders/',{deletionUntil:Date.now()+60000}],['accountErasures/',{active:true}]]){
    const guard=db.doc(path+'owner-'+avatar.id);
    await guard.set(value);
    assert.equal(await member(),403);
    await guard.delete();
    assert.equal(await member(),200);
  }
  await feed.set({visible:false});
  assert.equal(await member(),403);
  await feed.set({visible:true});
  await avatar.update({isPublic:false});
  const credential=avatar.collection('privateAccess').doc('password');
  await credential.set({hash:'test',version:'v1'});
  assert.equal(await member(),403);
  const membership=avatar.collection('avatarMembers').doc(member.uid);
  const heart=feed.collection('viewers').doc(member.uid).collection('hearts').doc('entry');
  const like=()=>changeCommunity(db,member.uid,{avatarId:avatar.id,action:'heart',liked:true});
  await membership.set({following:true});
  await assert.rejects(like(),{code:'permission-denied'});
  await membership.update({joined:true,version:'v1'});
  await like();
  await changeCommunity(db,member.uid,{avatarId:avatar.id,action:'comment',requestId:feed.collection('threads').doc().id,text:'Test'});
  assert.deepEqual(await Promise.all([member(feed),member(heart),member(),guest()]),[200,200,200,403]);
  await credential.update({version:'v2'});
  await assert.rejects(like(),{code:'permission-denied'});
  assert.deepEqual(await Promise.all([member(feed),member(heart),member()]),[403,403,403]);
  await membership.update({version:'v2',blocked:true});
  await assert.rejects(like(),{code:'permission-denied'});
  assert.equal(await member(),403);
  await membership.update({blocked:false});
  assert.equal(await member(),200);
});
