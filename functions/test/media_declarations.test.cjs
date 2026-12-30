const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const admin=require('firebase-admin');
const {hasSaleRights}=require('../lib/mediaPricing');
const {randomUUID}=require('node:crypto');
const project='demo-media-actions';
for(const name of ['FIRESTORE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST']){
  assert.match(process.env[name]??'',/^127\.0\.0\.1:\d+$/);
}
admin.initializeApp({projectId:project});
after(()=>admin.app().delete());

test('new free files, revisions, prices, and immutable declarations use the owner and file version',async t=>{
  const signup=await fetch('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+
    '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo',{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({returnSecureToken:true})});
  const {localId:uid,idToken}=await signup.json();
  assert.ok(uid && idToken);
  const db=admin.firestore(),avatar=db.collection('avatars').doc(),user=db.collection('users').doc(uid);
  await avatar.set({id:avatar.id,userId:uid,createdAt:1,updatedAt:1});
  await user.set({name:'Test'});
  const base='projects/'+project+'/databases/(default)/documents';
  const endpoint='http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/'+base+':commit';
  const str=v=>({stringValue:v}), doc=(path,fields,timestamps=[],partial=false)=>({
    update:{name:base+'/'+path,fields},
    ...(partial&&{updateMask:{fieldPaths:Object.keys(fields)}}),
    updateTransforms:timestamps.map(fieldPath=>({fieldPath,setToServerValue:'REQUEST_TIME'}))
  });
  async function commit(writes,ok){
    const r=await fetch(endpoint,{method:'POST',headers:{Authorization:'Bearer '+idToken,'Content-Type':'application/json'},
      body:JSON.stringify({writes})});
    assert.equal(r.status,ok?200:403,await r.text());
  }
  const id='file',target=avatar.path+'/audios/'+id,source='avatars/'+avatar.id+'/audio/file.wav';
  const job=avatar.path+'/galleryUploads/'+id;
  const marker=(receipt,mode)=>({rightsUid:str(uid),rightsMode:str(mode),rightsReceipt:str(receipt)});
  // The versioned receipt uses the same fixed statement for every locale.
  // The translated checkbox copy is stored separately as text.
  const sourceCode=require('node:fs').readFileSync(require.resolve('../../lib/services/media_rights.dart'),'utf8');
  const statement=sourceCode.match(/static const statement\s*=\s*'([^']+)'/)[1];
  assert.match(sourceCode,/'statement': statement/);
  function proof(receipt,mode,path,url,mediaTarget=target){
    return doc(user.path+'/mediaDeclarations/'+receipt,{...marker(receipt,mode),target:str(mediaTarget),
      source:str(path),...(url&&{url:str(url)}),version:str('media-rights-v1'),locale:str('en'),
      accepted:{booleanValue:true},statement:str(statement),
      ...(!url&&{checksum:str('file-digest')}),
      text:str(require('../../assets/lang/en.json')['seller.mediaRights'])},['rightsAt']);
  }
  const intent={id:str(id),type:str('audio'),avatarId:str(avatar.id),createdAt:{integerValue:'1'},
    ownerUid:str(uid),contentMd5:str('file-digest'),storagePath:str(source),state:str('pending')};
  await commit([doc(job,intent)],false);
  const changed=proof(id,'free',source);
  changed.update.fields.statement=str(statement+'!');
  await commit([changed,doc(job,{...intent,...marker(id,'free')},['rightsAt'])],false);
  await commit([proof(id,'free',source),doc(job,{...intent,...marker(id,'free')},['rightsAt'])],true);
  const at=(await db.doc(job).get()).get('rightsAt');
  const url='https://example.test/a.wav';
  // The backend timestamp can include microseconds. Preserve those in the REST value.
  const timestamp=stamp=>({timestampValue:new Date(stamp.seconds*1000).toISOString()
    .replace(/\.000Z$/,'.'+String(stamp.nanoseconds).padStart(9,'0')+'Z')});
  const fields={...marker(id,'free'),rightsAt:timestamp(at),
    id:str(id),createdAt:intent.createdAt,storagePath:str(source),url:str(url)};
  const publish=()=>[doc(target,fields,['mediaCreatedAt']),{delete:base+'/'+job}];
  await commit(publish(),false);
  const verified={durationMs:600000,generation:'1',url};
  await commit([doc(job,{verifiedTrack:{mapValue:{fields:{url:str(url)}}}},[],true)],false);
  await db.doc(job).update({verifiedTrack:verified});
  fields.durationMs={integerValue:'600001'};
  await commit(publish(),false);
  fields.durationMs={integerValue:'600000'};
  await commit(publish(),true);
  await commit([doc(target,{bundleOnlyIds:{arrayValue:{values:[str('unverified-bundle')]}}},[],true)],false);
  await commit([doc(target,{musicRights:{mapValue:{fields:{kind:str('noMusic')}}}},[],true)],false);
  await commit([doc(user.path+'/musicRightsDeclarations/fake',{kind:str('noMusic')})],false);
  await commit([doc(user.path,{musicReserveSurplusMicros:{integerValue:'9999'}},[],true)],false);
  await commit([doc(avatar.path+'/bundles/unverified-bundle',{title:str('Unverified')})],false);
  await commit([doc(target,{url:str(url+'2')},[],true)],false);
  const price={price:{doubleValue:3},isFree:{booleanValue:false}};
  await commit([doc(target,price,['priceEditedAt'],true)],false);
  const upgrade=randomUUID();
  const upgradeWrites=[proof(upgrade,'paid',source,url),
    doc(target,{...price,...marker(upgrade,'paid')},['priceEditedAt','rightsAt'],true)];
  await commit(upgradeWrites,false);
  await user.update({sellerDeclaration:{version:'seller-professional-v1',feeVersion:'seller-fees-v4'}});
  await commit(upgradeWrites,true);
  await commit([doc(user.path+'/mediaDeclarations/'+upgrade,{text:str('Changed')},[],true)],false);
  const paid=(await db.doc(target).get()).data();
  assert.equal(hasSaleRights(paid,uid),true);
  assert.equal(hasSaleRights(paid,'another-owner'),false);
  const currencyEdit=[doc(target,{currency:str('EUR')},['priceEditedAt'],true)];
  await user.update({sellerDeclaration:admin.firestore.FieldValue.delete()});
  await commit(currencyEdit,false);
  await user.update({sellerDeclaration:{version:'seller-professional-v1',feeVersion:'seller-fees-v4'}});
  await db.doc(target).update({rightsUid:'previous-owner'});
  await commit(currencyEdit,false);
  await db.doc(target).update({rightsUid:uid});
  await commit(currencyEdit,true);
  const setCurrency=code=>[doc(target,{currency:str(code)},['priceEditedAt'],true)];
  await commit(setCurrency('USD'),true);
  await commit(setCurrency('GBP'),false);
  await db.doc(target).update({currency:'CHF'});
  await commit([doc(target,{originalFileName:str('Original')},[],true)],true);
  await commit([doc(target,{price:{doubleValue:4}},['priceEditedAt'],true)],false);
  await commit(currencyEdit,true);
  const defaults=(currency,enabled)=>[doc(avatar.path,{globalPricing:{mapValue:{fields:{audio:{mapValue:{
    fields:{currency:str(currency),price:{doubleValue:2},enabled:{booleanValue:enabled}}
  }}}}}},[],true)];
  await commit(defaults('USD',true),true);
  await commit(defaults('JPY',true),false);
  await avatar.update({globalPricing:{audio:{price:2,enabled:true,currency:'JPY'}}});
  await commit([doc(target,{useGlobalPrice:{booleanValue:true}},['priceEditedAt'],true)],false);
  await commit(defaults('JPY',false),true);
  await commit(defaults('EUR',true),true);
  await db.doc(target).update({currency:'GBP'});
  await commit([doc(target,{useGlobalPrice:{booleanValue:true}},['priceEditedAt'],true)],true);
  await commit([doc(target,{useGlobalPrice:{booleanValue:false}},['priceEditedAt'],true)],false);
  await commit([doc(target,{useGlobalPrice:{booleanValue:false},currency:str('EUR')},['priceEditedAt'],true)],true);
  await commit([doc(target,{isFree:{booleanValue:true},saleSuspended:{booleanValue:true}},['priceEditedAt'],true)],true);
  await commit([doc(target,price,['priceEditedAt'],true)],false);
  const replacement=randomUUID(),newPath=source+'.new',newUrl=url+'2';
  await commit([proof(replacement,'free',newPath,newUrl),doc(target,{
    ...marker(replacement,'free'),storagePath:str(newPath),url:str(newUrl)},['rightsAt'],true)],true);
  assert.equal((await user.collection('mediaDeclarations').get()).size,3);
  await t.test('only server-assigned storage tiers are accepted and Premium expiry preserves owner read and delete',async()=>{
    const subscription=db.doc('ownerStorage/'+uid);
    await subscription.set({plan:'month',paidUntil:Date.now()+86400000});
    const premium={storageTier:str('premium'),storageTierOwner:str(uid)};
    const key='premium-photo',path=avatar.path+'/images/'+key,file=path+'.jpg';
    const pending=avatar.collection('galleryUploads').doc(key);
    const upload={...intent,...marker(key,'free'),id:str(key),type:str('image'),storagePath:str(file)};
    await commit([proof(key,'free',file,null,path),doc(pending.path,upload,['rightsAt'])],true);
    const image={...marker(key,'free'),rightsAt:timestamp((await pending.get()).get('rightsAt')),
      id:str(key),createdAt:upload.createdAt,storagePath:str(file),url:str('https://example.test/cover.jpg'),isFree:{booleanValue:true}};
    const publishImage=tier=>[doc(path,{...image,...tier},['mediaCreatedAt']),{delete:base+'/'+pending.path}];
    await commit(publishImage(premium),false);
    await commit([doc(pending.path,{storagePermit:{mapValue:{fields:{storageTier:str('premium')}}}},[],true)],false);
    await pending.update({storagePermit:{path:file,storageTier:'premium'}});
    await commit(publishImage({}),false);
    await commit(publishImage({...premium,storageTier:str('basic')}),false);
    await commit(publishImage({...premium,storageTierOwner:str('another-owner')}),false);
    await commit(publishImage(premium),true);

    const edit=fields=>[doc(path,fields,[],true)];
    await commit(edit({storageTier:str('basic')}),false);
    await commit(edit({storageTierOwner:str('another-owner')}),false);
    await commit([{...doc(path,{}),updateMask:{fieldPaths:['storageTier','storageTierOwner']}}],false);
    await commit([doc(target,premium,[],true)],false);
    await commit([doc(avatar.path,{storagePremiumUrls:{arrayValue:{values:[image.url]}}},[],true)],false);
    await commit([doc(avatar.path,{storageProfileRevision:str('forged')},[],true)],false);
    const rename=name=>edit({originalFileName:str(name)});
    await commit(rename('Before expiry'),true);
    const {thumbnailUrl,thumbnailFile}=require('../lib/imageThumbnail');
    const link=thumbnailUrl(avatar.id,key,randomUUID(),'123',project);
    const thumb=viewer=>thumbnailFile(db,Object.fromEntries(new URL(link).searchParams),project,viewer);
    await avatar.update({isPublic:true});
    await db.doc(path).update({thumbnailLocator:link,thumbUrl:link,thumbnailSource:image.url.stringValue});
    assert.ok(await thumb());
    const playlist=avatar.collection('playlists').doc('tier-test');
    await playlist.set({name:'Tier test'});
    const assetLink={type:str('image'),mediaDocumentId:str(key)};
    const occurrence={assetId:str('photo'),type:str('image')};
    await commit([doc(playlist.path+'/timelineAssets/photo',assetLink)],true);
    await commit([doc(playlist.path+'/timelineItems/first',occurrence)],true);
    await subscription.update({paidUntil:Date.now()-1});
    await commit([doc(playlist.path+'/timelineAssets/duplicate',assetLink)],false);
    await commit([doc(playlist.path+'/timelineItems/second',occurrence)],false);
    assert.equal(await thumb(),null);
    assert.ok(await thumb(uid));
    const read=await fetch('http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/'+base+'/'+path,
      {headers:{Authorization:'Bearer '+idToken}});
    assert.equal(read.status,200);
    assert.equal((await read.json()).fields.storageTier.stringValue,'premium');
    await commit(rename('Locked'),false);
    await commit([doc(target,{originalFileName:str('Basic still editable')},[],true)],true);
    await subscription.update({plan:'year',paidUntil:Date.now()+86400000});
    await commit(rename('After renewal'),true);
    await commit([doc(playlist.path+'/timelineItems/second',occurrence)],true);
    assert.ok(await thumb());
    await subscription.update({paidUntil:Date.now()-1});
    await commit([{delete:base+'/'+path}],true);
    assert.equal((await db.doc(path).get()).exists,false);
  });
});
