const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const admin=require('firebase-admin');
const {verifyAdConnection}=require('../lib/adConnectionVerification');
const {manageAdConnections,saveAdConnection,getAutomaticConnection,getAutomaticRevision}=require('../lib/adConnections');
const catalog=require('../lib/campaignCatalog');
const meta={accountId:'act_11',pageId:'23',instagramId:'32',beneficiary:'Hauau',payor:'Hauau',countries:['de']};
const tiktok={accountId:'71',appId:'66',appSecret:'test-secret',identityId:'user-a',identityType:'BC_AUTH_TT',identityAuthorizedBcId:'81',countries:['de']};
assert.match(process.env.FIRESTORE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
process.env.FUNCTIONS_EMULATOR='true';
admin.initializeApp({projectId:'demo-hauau-ads-connections'});
after(()=>admin.app().delete());

function metaResponse(path,params){
  if(path==='act_11')return {account_id:'11',name:'M',account_status:1,user_tasks:['ADVERTISE'],currency:'EUR',timezone_name:'Europe/Berlin'};
  if(path==='me/permissions')return {data:[{permission:'ads_management',status:'granted'}]};
  if(path==='23')return {id:'23',instagram_business_account:{id:'32'}};
  if(path==='act_11/instagram_accounts')return params.after?{data:[{id:'32'}]}:{data:[],paging:{next:'ignored',cursors:{after:'page-two'}}};
  if(path==='search')return {data:[{type:'country',country_code:'DE'}]};
  throw Error('unexpected '+path);
}
function tiktokResponse(path){
  if(path==='oauth2/advertiser/get')return {list:[{advertiser_id:'71'}]};
  if(path==='advertiser/info')return {list:[{advertiser_id:'71',name:'T',status:'STATUS_ENABLE',currency:'EUR',timezone:'Europe/Berlin'}]};
  if(path==='identity/get')return {identity_list:[{identity_id:'user-a',identity_type:'BC_AUTH_TT',identity_authorized_bc_id:'81',can_push_video:true,available_status:'AVAILABLE'}]};
  if(path==='tool/region')return {region_info:[{level:'COUNTRY',location_id:'12345',region_code:'DE'}]};
  if(path==='campaign/get')return {list:[]};
  throw Error('unexpected '+path);
}
test('verified EU account, Meta ads management, Instagram assignment, TikTok permissions and country targeting',async()=>{
  const inspectMeta=async (path,params)=>metaResponse(path,params);
  const m=await verifyAdConnection('meta',meta,'token',inspectMeta);
  assert.equal(m.config.accountId,'11');
  assert.deepEqual(m.config.countries,['DE']);
  const verifyTik=async (path,params)=>{
    if(path==='oauth2/advertiser/get') assert.equal(params.secret,tiktok.appSecret);
    if(path==='identity/get') assert.equal(params.identity_authorized_bc_id,'81');
    return tiktokResponse(path);
  };
  const t=await verifyAdConnection('tiktok',tiktok,'token',verifyTik);
  assert.deepEqual(t.config.locationIds,['12345']);
  assert.ok(!JSON.stringify(t).includes(tiktok.appSecret));
  for(const [path,denied] of [['act_11',{...metaResponse('act_11',{}),currency:'USD'}],['me/permissions',{data:[]}],['act_11/instagram_accounts',{data:[]}],['search',{data:[]}]]){
    await assert.rejects(verifyAdConnection('meta',meta,'token',async(p,args)=>p===path?denied:metaResponse(p,args)),{code:'failed-precondition'});
  }
  for(const [path,denied] of [['oauth2/advertiser/get',{list:[]}],['identity/get',{identity_list:[{...tiktokResponse('identity/get').identity_list[0],can_push_video:false}]}],['tool/region',{region_info:[]}]]){
    await assert.rejects(verifyAdConnection('tiktok',tiktok,'token',async(p)=>p===path?denied:tiktokResponse(p)),{code:'failed-precondition'});
  }
});
test('admin role, sanitized credentials, rotation, change of accounts and stale revision protection',async t=>{
  let reads=0;
  t.mock.method(catalog,'campaignRole',async uid=>uid==='admin'?'admin':'none');
  const http=t.mock.method(globalThis,'fetch',async (url,options)=>{
    reads++;
    assert.equal(options.method??'GET','GET');assert.equal(options.redirect,'error');
    const path=url.pathname.replace(/^\/v27\.0\//,'');
    const response=metaResponse(path,Object.fromEntries(url.searchParams));
    return new Response(JSON.stringify(response),{headers:{'Content-Type':'application/json'}});
  });
  const act=(user,data)=>manageAdConnections.run({auth:user?{uid:user}:undefined,data});
  const create={action:'save',channel:'meta',...meta,token:'test-token-one',previousVersion:null};
  await assert.rejects(act('outside',create),{code:'permission-denied'});
  await assert.rejects(act(null,{action:'list'}),{code:'permission-denied'});assert.equal(reads,0);
  const init=await act('admin',create);
  assert.ok(reads>2);
  assert.deepEqual(init.countries,['DE']);
  assert.equal((await getAutomaticConnection('meta')).token,'test-token-one');
  const parent=admin.firestore().doc('campaignAdConnections/meta');
  const first=(await parent.get()).data();
  const secret=parent.collection('emulatorTokens').doc(first.secretVersion);
  const sealed=(await secret.get()).get('token');
  assert.match(sealed,/^hauau-ad-v1 /);
  assert.ok(!sealed.includes(create.token)&&!JSON.stringify(first).includes(create.token));
  assert.ok(first.sealKey&&!JSON.stringify(init).includes(first.sealKey));
  const unchanged=await act('admin',{...create,token:'',previousVersion:init.version});
  assert.equal((await parent.get()).get('sealKey'),first.sealKey);
  assert.equal((await getAutomaticConnection('meta',init.revision)).token,create.token);
  await parent.update({sealKey:admin.firestore.FieldValue.delete()});
  await assert.rejects(getAutomaticConnection('meta'),{code:'failed-precondition'});
  await secret.set({token:'legacy-value'});
  assert.equal((await getAutomaticConnection('meta')).token,'legacy-value');
  await parent.update({sealKey:first.sealKey});
  await assert.rejects(getAutomaticConnection('meta'),{code:'failed-precondition'});
  await secret.set({token:sealed.slice(0,20)+(sealed[20]==='a'?'b':'a')+sealed.slice(21)});
  await assert.rejects(getAutomaticConnection('meta'),{code:'failed-precondition'});
  await secret.set({token:sealed});
  const rotate=await act('admin',{...create,token:'test-token-two',previousVersion:unchanged.version});
  assert.equal(rotate.revision,init.revision);assert.notEqual(rotate.version,init.version);
  assert.equal((await getAutomaticConnection('meta',init.revision)).token,'test-token-two');
  const next=await act('admin',{...create,token:'test-token-three',payor:'Neue Firma',previousVersion:rotate.version});
  assert.notEqual(next.revision,init.revision);
  assert.equal((await getAutomaticConnection('meta',init.revision)).token,'test-token-two');
  assert.equal((await getAutomaticConnection('meta',next.revision)).token,'test-token-three');
  assert.equal(await getAutomaticRevision('meta'),next.revision);
  await assert.rejects(act('admin',{...create,previousVersion:init.version}),{code:'aborted'});
  const listed=JSON.stringify(await act('admin',{action:'list'}));
  assert.ok(!listed.includes('test-token'));assert.ok(!listed.includes('secretVersion'));assert.ok(!listed.includes('sealKey'));
  let orphan;
  await assert.rejects(saveAdConnection('admin','meta',{...create,previousVersion:next.version},{
    add:async(_channel,payload)=>{orphan=payload;throw Error('response lost');},
  }),/response lost/);
  assert.ok(orphan.startsWith('hauau-ad-v1 ')&&!orphan.includes(create.token));
  assert.equal((await parent.get()).get('version'),next.version);
  http.mock.mockImplementation(async()=>{throw Error('do-not-leak');});
  await assert.rejects(act('admin',{...create,previousVersion:next.version}),e=>!e.message.includes('do-not-leak')&&e.code==='failed-precondition');
  assert.equal((await getAutomaticConnection('meta')).token,'test-token-three');

  let writes=0;
  const store={add:async()=>{writes++;return 'one';},read:async()=>{throw Error('unexpected');}};
  const validate=async(_channel,_input,_token)=>verifyAdConnection('tiktok',tiktok,'t',async path=>tiktokResponse(path));
  const saves=await Promise.allSettled([1,2].map(()=>saveAdConnection('admin','tiktok',{token:'test-tt',previousVersion:null},store,validate)));
  assert.equal(saves.filter(x=>x.status==='fulfilled').length,1);assert.equal(writes,1);
});

test('revocation while verifying the provider or storing a token cannot rotate the connection or its revision',async t=>{
  const db=admin.firestore(),uid='revocable-operator',role=db.doc('campaignAdmins/'+uid);
  const guard=db.doc('creditPackageOrders/'+uid),erasure=db.doc('accountErasures/'+uid);
  const ref=db.doc('campaignAdConnections/meta'),original=await ref.get();
  const history=ref.collection('revisions');
  const revisions=async()=> (await history.get()).docs.map(row=>[row.id,row.updateTime.toMillis()]);
  const before=await revisions();
  let disabled=false,writes=0;
  t.mock.method(admin.auth(),'getUser',async id=>({uid:id,disabled,emailVerified:true,email:'operator@example.invalid'}));
  const config=await verifyAdConnection('meta',meta,'fixture',async(path,params)=>metaResponse(path,params));
  const input={token:'dummy-only',previousVersion:original.get('version')??null};
  const store={add:async()=>{writes++;return 'new';},read:async()=>assert.fail('read')};
  const list=()=>manageAdConnections.run({auth:{uid},data:{action:'list'}});
  for(const revoke of [()=>role.delete(),()=>guard.set({deletionUntil:Date.now()+60000}),
    ()=>erasure.set({phase:'avatars'}),async()=>{disabled=true;}]){
    await role.set({appointedBy:'issuer'});
    assert.equal((await list()).connections.length,2);
    await assert.rejects(saveAdConnection(uid,'meta',input,store,async()=>{await revoke();return config;}),
      {code:'permission-denied'});
    await assert.rejects(list(),{code:'permission-denied'});
    assert.equal(writes,0);
    assert.deepEqual((await ref.get()).data(),original.data());
    assert.deepEqual(await revisions(),before);
    await guard.delete();await erasure.delete();disabled=false;
  }
  await role.set({appointedBy:'issuer'});
  const discarded=[];
  const late={...store,add:async()=>{await role.delete();return 'unpublished';},
    discard:async(...args)=>discarded.push(args)};
  await assert.rejects(saveAdConnection(uid,'meta',input,late,async()=>config),{code:'permission-denied'});
  assert.deepEqual(discarded,[['meta','unpublished']]);
  await role.set({appointedBy:'issuer'});
  await assert.rejects(saveAdConnection(uid,'meta',input,{...late,add:async()=>{
    await role.delete();return original.get('secretVersion');
  }},async()=>config),{code:'permission-denied'});
  assert.equal(discarded.length,1);
  const lock=ref.collection('locks').doc('rotation');
  assert.equal((await lock.get()).exists,false);
  await role.set({appointedBy:'issuer'});
  await assert.rejects(saveAdConnection(uid,'meta',input,{...late,discard:async()=>{throw Error('offline');}},async()=>config),/offline/);
  assert.equal((await lock.get()).get('unpublished'),'unpublished');
  await lock.update({until:0});
  await role.set({appointedBy:'issuer'});
  await assert.rejects(saveAdConnection(uid,'meta',input,{...late,add:async()=>{throw Error('stop after recovery');}},async()=>config),/stop after recovery/);
  assert.deepEqual(discarded,[['meta','unpublished'],['meta','unpublished']]);
  assert.equal((await lock.get()).exists,false);
  assert.deepEqual((await ref.get()).data(),original.data());
  assert.deepEqual(await revisions(),before);
});

test('direct Firestore clients cannot read configured credentials, inspect historical tokens or bypass admin validation',async()=>{
  const project='demo-hauau-ads-connections', host=process.env.FIRESTORE_EMULATOR_HOST;
  const {createMockUserToken}=require('@firebase/util');
  const jwt=createMockUserToken({sub:'admin',admin:true,email_verified:true},project);
  const db=admin.firestore(), parent=db.doc('campaignAdConnections/meta');
  const record=await parent.get();assert.ok(record.exists);
  const base='http://'+host+'/v1/projects/'+project+'/databases/(default)/documents/';
  for(const p of [parent.path,parent.path+'/revisions/'+record.get('revision'),parent.path+'/emulatorTokens/'+record.get('secretVersion')]){
    for(const headers of [{},{Authorization:'Bearer '+jwt}]){
      const response=await fetch(base+p,{headers});assert.equal(response.status,403,p);
    }
  }
  const update=await fetch(base+parent.path,{method:'PATCH',headers:{Authorization:'Bearer '+jwt,'Content-Type':'application/json'},body:JSON.stringify({fields:{revision:{stringValue:'invalid'}}})});
  assert.equal(update.status,403);
});
