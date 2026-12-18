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

test('new free files, revisions, prices, and immutable declarations use the owner and file version',async()=>{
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
  function proof(receipt,mode,path,url){
    return doc(user.path+'/mediaDeclarations/'+receipt,{...marker(receipt,mode),target:str(target),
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
  const fields={...marker(id,'free'),rightsAt:{timestampValue:at.toDate().toISOString()},
    id:str(id),createdAt:intent.createdAt,storagePath:str(source),url:str(url)};
  // The backend timestamp can include microseconds. Preserve those in the REST value.
  fields.rightsAt.timestampValue=new Date(at.seconds*1000).toISOString().replace(/\.000Z$/,'.'+String(at.nanoseconds).padStart(9,'0')+'Z');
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
});
