const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const {getPublicAvatars} = require('../lib/publicAvatarDirectory');
const {changeCommunity} = require('../lib/avatarCommunity');
const {moderateAvatar} = require('../lib/avatarModeration');

assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^127\.0\.0\.1:\d+$/);
const projectId = 'demo-directory-' + Date.now().toString(36);
const app = admin.initializeApp({projectId,storageBucket:projectId+'.appspot.com'});
const db = app.firestore();
after(() => app.delete());
const read = (data, uid) => getPublicAvatars.run({data,auth:uid ? {uid,token:{}} : undefined});
const ids = page => (page.items ?? page.labels).map(row => row.id);
const roots = ['b-live','c-open','d-locked'];
const guard = db.doc('creditPackageOrders/owner');
const job = db.doc('accountErasures/owner');
const pending = () => ({deletionUntil:Date.now()+300000});

before(async () => {
  const seed = db.batch();
  const live = {isPublic:true,firstName:'Example',firstNamePublic:true,
    training:{heroVideoUrl:'https://example.invalid/video.mp4'}};
  seed.set(db.doc('accountErasures/erasing'),{state:'started'});
  seed.set(db.doc('creditPackageOrders/reserved'),pending());
  for (let i=0; i<50; i++) {
    seed.set(db.doc('avatars/a-'+String(i).padStart(2,'0')),{...live,userId:i%2 ? 'erasing' : 'reserved'});
  }
  seed.set(guard,{deletionUntil:Date.now()-1});
  seed.set(db.doc('ownerStorage/owner'),{plan:'month',paidUntil:Date.now()+300000});
  seed.set(db.doc('publicAvatarDirectory/changes'),{revision:admin.firestore.Timestamp.now()});
  for (const id of roots) {
    seed.set(db.doc('avatars/'+id),{...live,userId:'owner',slug:id,isPublic:id==='b-live'});
  }
  seed.set(db.doc('avatars/d-locked/privateAccess/password'),{hash:'protected',version:'v'});
  seed.set(db.doc('avatars/d-locked/avatarMembers/viewer'),{joined:true,version:'v'});
  await seed.commit();
});

test('filtered directory and search pages advance by source cursor, discovery remains bounded', async () => {
  for (const mode of [{},{search:'example'}]) {
    const first = await read(mode);
    assert.deepEqual(first,{items:[],next:'a-49'});
    const second = await read({...mode,after:first.next});
    assert.deepEqual(ids(second),mode.search ? ['b-live','c-open'] : ['b-live']);
    assert.equal(second.next,null);
  }
  for (const mode of [{discoverFrom:'0'},{memberHome:true}]) {
    assert.deepEqual(await read(mode),{items:[],next:'a-14'});
    assert.deepEqual(ids(await read({...mode,after:'a-44'})),mode.memberHome ? ['b-live','c-open'] : ['b-live']);
  }
});

test('reloading the same revision rechecks both deletion markers for public and private entries', async () => {
  const checkpoint = {checkpointIds:['a-00','a-01','b-live','c-open']};
  const baseline = await read(checkpoint);
  assert.deepEqual(ids(baseline),['b-live']);
  const firstSearch = await read({search:'example'});
  const checks = [
    [{id:'b-live',checkpointVersion:1}], [{id:'b-live',feedVideo:true}], [{id:'b-live',playback:true},'viewer'],
    [{slug:'b-live'}], [{slug:'c-open'}], [{id:'c-open'}], [{id:'d-locked',favorite:true},'viewer'],
    [{id:'d-locked',favorite:true},'owner'], [{id:roots,favorite:true},'viewer'], [{id:roots,favorite:true},'owner'],
    [{search:'example',after:firstSearch.next}], [{memberHome:true,after:'a-49'}], [{discoverFrom:'a-49'}],
  ];
  for (const [data,uid] of checks) assert.ok(ids(await read(data,uid)).length,JSON.stringify(data));
  for (const [marker,value] of [[guard,pending()],[job,{state:'started'}]]) {
    await marker.set(value);
    assert.deepEqual(await read(checkpoint),{revision:baseline.revision,items:[]});
    for (const [data,uid] of checks) assert.deepEqual(ids(await read(data,uid)),[],JSON.stringify(data));
    await marker.delete();
    assert.deepEqual(await read(checkpoint),baseline);
  }
  assert.deepEqual(ids(await read({id:roots,favorite:true},'viewer')),roots);
});

test('favorites hide private names while the reader is being erased despite an intact membership', async () => {
  const id='d-locked', viewer='viewer';
  await db.doc('avatars/'+id).update({nickname:'Private sample',nicknamePublic:false});
  const single=()=>read({id,favorite:true},viewer);
  const batch=()=>read({id:roots,favorite:true},viewer);
  const granted=async()=>{
    assert.equal((await single()).items[0].firstName,'Private sample');
    assert.equal((await batch()).labels.find(row=>row.id===id).name,'Private sample');
  };
  await granted();
  for (const [collection,value] of [['creditPackageOrders',pending()],['accountErasures',{state:'started'}]]) {
    const marker=db.doc(collection+'/'+viewer);
    await marker.set(value);
    try {
      assert.deepEqual((await single()).items,[]);
      assert.deepEqual((await batch()).labels,[]);
      assert.deepEqual(ids(await read({id,favorite:true},'owner')),[id]);
    } finally {await marker.delete();}
    await granted();
  }
});

test('owner settings and moderation cannot mutate a feed while either deletion marker applies', async () => {
  const avatarId = 'b-live';
  const feed = db.doc('avatars/b-live/community/feed');
  const thread = feed.collection('threads').doc('entry');
  const ticket = db.doc('avatars/b-live/commentReports/text-entry');
  await feed.set({visible:true,comments:1});
  await thread.set({comment:'Example'});
  await ticket.set({status:'open'});
  const hide = () => changeCommunity(db,'owner',{avatarId,action:'settings',setting:'visible',value:false});
  const hold = () => moderateAvatar.run({auth:{uid:'owner',token:{}},data:{avatarId,id:'entry',kind:'text',action:'hold'}});
  for (const [marker,value] of [[guard,pending()],[job,{state:'started'}]]) {
    await marker.set(value);
    await assert.rejects(hide(),{code:'permission-denied'});
    await assert.rejects(hold(),{code:'permission-denied'});
    assert.deepEqual((await feed.get()).data(),{visible:true,comments:1});
    assert.equal((await ticket.get()).get('status'),'open');
    assert.equal((await thread.get()).exists,true);
    await marker.delete();
  }
  await guard.set({deletionUntil:Date.now()-1});
  await hide();
  await hold();
  assert.deepEqual((await feed.get()).data(),{visible:false,comments:0});
  assert.equal((await ticket.get()).get('status'),'held');
});
