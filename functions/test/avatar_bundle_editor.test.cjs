const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const admin=require('firebase-admin');
const {getAvatarBundleEditor,setAvatarBundle}=require('../lib/avatarBundleEditor');
const {maxBundleFiles}=require('../lib/avatarBundleLimits');
assert.match(process.env.FIRESTORE_EMULATOR_HOST || '',/^127\.0\.0\.1:\d+$/);
admin.initializeApp({projectId:'demo-media-actions'});
after(()=>admin.app().delete());

test('owner edits ordered avatar files, retains rights and handles competing bundles and stale saves',async()=>{
  const db=admin.firestore(),av=db.collection('avatars').doc(),user=db.collection('users').doc();
  const uid=user.id,one=av.collection('audios').doc('first'),two=av.collection('images').doc('second');
  const data={avatarId:av.id,id:'album',title:'Original',price:2.99,currency:'EUR',revision:0};
  const call=(args,owner=uid)=>setAvatarBundle.run({auth:{uid:owner},data:args});
  const list=(owner=uid,extra={})=>getAvatarBundleEditor.run({auth:{uid:owner},data:{avatarId:av.id,...extra}});
  const bundle=av.collection('bundles').doc(data.id);
  const proof={accepted:true,version:'media-rights-v1',locale:'de',text:require('../../assets/lang/de.json')['seller.mediaRights']};
  await Promise.all([av.set({userId:uid,avatarImageUrl:'https://demo.invalid/hero'}),user.set({}),
    one.set({url:'https://demo.invalid/1',originalFileName:'Song'}),
    two.set({url:'https://demo.invalid/2'}),av.collection('images').doc('hero').set({url:'https://demo.invalid/hero'}),
    av.collection('audios').doc('voice').set({url:'https://demo.invalid/private',voiceClone:true})]);
  const catalog=await list();
  assert.equal(catalog.files.length,0);
  assert.equal(catalog.maxFiles,maxBundleFiles);
  await assert.rejects(list('other-owner'),{code:'permission-denied'});
  const catalogs=await Promise.all(['audio','image'].map(mediaType=>list(uid,{view:'files',mediaType})));
  assert.deepEqual(catalogs.map(page=>page.files.length),[1,1]);
  const entries=catalogs.map((page,i)=>({...page.files[0],bundleOnly:i===0}));
  const fresh={...data,items:entries};
  await assert.rejects(call({...fresh,currency:'CHF'}),/EUR oder USD/);
  await assert.rejects(call({...fresh,items:[entries[0],entries[0]]}),{code:'invalid-argument'});
  await assert.rejects(call(fresh,'other-owner'),{code:'permission-denied'});
  await assert.rejects(call(fresh),/professional seller/);
  await assert.rejects(call({...fresh,price:0}),/rights/);
  const gratis={...fresh,price:0,items:entries.map(e=>({...e,declaration:proof}))};
  assert.equal((await call(gratis)).revision,1);
  assert.equal((await call(gratis)).revision,1);
  const released=(await bundle.get()).get('releaseDate');
  assert.match(released,/^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual((await one.get()).get('bundleOnlyIds'),['album']);
  await user.update({sellerDeclaration:{version:'seller-professional-v1',feeVersion:'seller-fees-v4'}});
  await assert.rejects(call({...fresh,revision:1}),/rights/);
  await assert.rejects(call({...fresh,revision:1,items:[{...entries[0],declaration:proof},entries[1]]}),/rights/);
  assert.equal((await user.collection('mediaDeclarations').get()).size,2);
  const paid={...gratis,revision:1,price:2.99,items:[...gratis.items].reverse()};
  assert.equal((await call(paid)).revision,2);
  const saved=(await bundle.get()).data();
  const summaries=await list();
  assert.equal(summaries.bundles[0].items,undefined);
  const detail=await list(uid,{view:'details',id:data.id,selected:[]});
  assert.equal(detail.files.length,2);
  assert.deepEqual(detail.bundles[0].items.map(item=>item.documentId),['second','first']);
  assert.equal(saved.releaseDate,released);
  assert.deepEqual(saved.items.map(item=>item.documentId),['second','first']);
  assert.equal((await user.collection('mediaDeclarations').get()).size,4);
  assert.equal((await one.get()).get('rightsMode'),'paid');
  await assert.rejects(call({...paid,items:paid.items.map(e=>({...e,version:'stale'})),revision:2}),{code:'aborted'});
  await call({...fresh,id:'other'});
  assert.deepEqual((await one.get()).get('bundleOnlyIds'),['album','other']);
  await assert.rejects(call({...fresh,revision:1,remove:true}),{code:'aborted'});
  await call({...fresh,revision:2,remove:true});
  assert.deepEqual((await one.get()).get('bundleOnlyIds'),['other']);
  assert.equal((await one.get()).exists,true);
  assert.equal((await bundle.get()).exists,false);
  await assert.rejects(call(gratis),{code:'aborted'});
  await call({...fresh,revision:2,remove:true});
  const other=av.collection('bundles').doc('other');
  assert.equal((await other.get()).exists,true);
  await call({...fresh,id:'other',revision:1,items:entries.map(e=>({...e,bundleOnly:false}))});
  assert.deepEqual((await one.get()).get('bundleOnlyIds'),[]);
  await Promise.all(Array.from({length:25},(_,i)=>av.collection('videos').doc('v'+String(i).padStart(2,'0'))
    .set({url:'https://demo.invalid/v'+i})));
  const first=await list(uid,{view:'files',mediaType:'video'});
  const last=await list(uid,{view:'files',mediaType:'video',after:first.next});
  assert.equal(first.files.length,20);
  assert.equal(last.files.length,5);
  assert.equal(last.next,null);
  assert.equal(new Set([...first.files,...last.files].map(f=>f.documentId)).size,25);
});

test('a full bundle can replace every exclusive member and collect every new file declaration atomically',async()=>{
  const db=admin.firestore(),av=db.collection('avatars').doc(),user=db.collection('users').doc();
  await Promise.all([av.set({userId:user.id}),user.set({sellerDeclaration:{version:'seller-professional-v1',feeVersion:'seller-fees-v4'}})]);
  const seed=db.batch(),collection=av.collection('documents');
  for(let i=0;i<2*maxBundleFiles;i++){
    const ref=collection.doc(String(i).padStart(3,'0'));
    seed.set(ref,{url:'https://demo.invalid/'+ref.id});
  }
  await seed.commit();
  const auth={uid:user.id}, all=[];
  let after;
  do{
    const page=await getAvatarBundleEditor.run({auth,data:{avatarId:av.id,view:'files',mediaType:'document',after}});
    all.push(...page.files);
    after=page.next;
  }while(after);
  const declaration={accepted:true,version:'media-rights-v1',locale:'de',text:require('../../assets/lang/de.json')['seller.mediaRights']};
  const items=all.map(file=>({...file,bundleOnly:true,declaration}));
  const set=(revision,files)=>setAvatarBundle.run({auth,data:{avatarId:av.id,id:'full',title:'Full',revision,
    price:5,currency:'EUR',items:files}});
  await assert.rejects(set(0,items.slice(0,maxBundleFiles+1)),{code:'invalid-argument'});
  await set(0,items.slice(0,maxBundleFiles));
  await set(1,items.slice(maxBundleFiles));
  const rows=await collection.get();
  assert.equal(rows.docs.filter(row=>row.get('bundleOnlyIds').includes('full')).length,maxBundleFiles);
  assert.equal((await user.collection('mediaDeclarations').count().get()).data().count,2*maxBundleFiles);
});
