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
  const rotate=await act('admin',{...create,token:'test-token-two',previousVersion:init.version});
  assert.equal(rotate.revision,init.revision);assert.notEqual(rotate.version,init.version);
  assert.equal((await getAutomaticConnection('meta',init.revision)).token,'test-token-two');
  const next=await act('admin',{...create,token:'test-token-three',payor:'Neue Firma',previousVersion:rotate.version});
  assert.notEqual(next.revision,init.revision);
  assert.equal((await getAutomaticConnection('meta',init.revision)).token,'test-token-two');
  assert.equal((await getAutomaticConnection('meta',next.revision)).token,'test-token-three');
  assert.equal(await getAutomaticRevision('meta'),next.revision);
  await assert.rejects(act('admin',{...create,previousVersion:init.version}),{code:'aborted'});
  const listed=JSON.stringify(await act('admin',{action:'list'}));
  assert.ok(!listed.includes('test-token'));assert.ok(!listed.includes('secretVersion'));
  http.mock.mockImplementation(async()=>{throw Error('do-not-leak');});
  await assert.rejects(act('admin',{...create,previousVersion:next.version}),e=>!e.message.includes('do-not-leak')&&e.code==='failed-precondition');
  assert.equal((await getAutomaticConnection('meta')).token,'test-token-three');

  let writes=0;
  const store={add:async()=>{writes++;return 'one';},read:async()=>{throw Error('unexpected');}};
  const validate=async(_channel,_input,_token)=>verifyAdConnection('tiktok',tiktok,'t',async path=>tiktokResponse(path));
  const saves=await Promise.allSettled([1,2].map(()=>saveAdConnection('admin','tiktok',{token:'test-tt',previousVersion:null},store,validate)));
  assert.equal(saves.filter(x=>x.status==='fulfilled').length,1);assert.equal(writes,1);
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
