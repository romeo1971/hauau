// Isolated regression tests. No Firebase initialization, real credentials or network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(name, deps, globals = {}) {
  const source = fs.readFileSync(require.resolve('../src/' + name + '.ts'), 'utf8');
  const js = ts.transpileModule(source, {compilerOptions: {
    target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS,
  }}).outputText;
  const exports = {};
  vm.runInNewContext(js, {exports, URL, ...globals, require: id => deps[id] ?? {}}, {filename:name});
  return exports;
}

function fixture() {
  const rows = new Map();
  function ref(path) {
    return {path, id:path.split('/').pop(), firestore:db,
      collection:name=>ref(path+'/'+name), doc:id=>ref(path+'/'+id),
      get:async()=>snapshot(ref(path))};
  }
  function snapshot(r) {
    const data = rows.get(r.path);
    return {ref:r,id:r.id,exists:!!data,data:()=>data,get:key=>data?.[key]};
  }
  const db = {collection:ref,doc:ref,runTransaction: async run => run({
    get:async r=>r.queryRows ? {empty:!r.queryRows.length,docs:r.queryRows} : snapshot(r),
    getAll:async (...refs)=>refs.map(snapshot),
    update:(r,patch)=>{assert.ok(rows.has(r.path));rows.set(r.path,{...rows.get(r.path),...patch});},
    create:(r,value)=>{assert.ok(!rows.has(r.path));rows.set(r.path,value);},
  })};
  const firestore = Object.assign(()=>db,{FieldValue:{serverTimestamp:()=>42}});
  const deps = {'firebase-admin':{firestore}, './config':{activeProjectId:()=> 'hauau-dev'}};
  deps['./centWallet'] = load('centWallet',deps);
  deps['./marketWallet'] = load('marketWallet',deps);
  const scope = deps['./stripeEnvironment'] = load('stripeEnvironment',deps);
  const settlement = load('mediaSettlementAdjustments',deps);
  return {rows,db,deps,...scope,...settlement};
}

test('GHOST accepts only the local order, return address and session', async () => {
  const {rows,ownsStripeSession} = fixture();
  const key = 'b'.repeat(64), origin = 'https://hauau-dev.web.app';
  const order = {origin};
  const session = {id:'cs_local',metadata:{type:'ghost_cash',orderKey:key},
    success_url:origin+'/ghost-return.html?order='+key};
  assert.equal(await ownsStripeSession(session,{}),false);
  rows.set('ghostCashOrders/'+key,order);
  assert.equal(await ownsStripeSession(session,{}),true);
  assert.equal(await ownsStripeSession(session,{},'connected'),false);
  order.session = session.id;
  assert.equal(await ownsStripeSession({...session,id:'cs_other'},{}),false);
  assert.equal(await ownsStripeSession({...session,success_url:session.success_url.replace('dev','prod')},{}),false);
  for (const status of ['complete','expired']) {
    assert.equal(await ownsStripeSession({...session,status},{}),true);
  }
});

const buyer = 'users/buyer', receipt = buyer+'/transactions/cs_local';
const reversal = buyer+'/transactions/adj_refund_cs_local';
function purchase(version='3') {
  const f = fixture();
  const credits = version==='3' ? 500 : 50;
  const session = {id:'cs_local', mode:'payment', client_reference_id:'buyer', payment_intent:'pi_local',
    currency:'eur',amount_total:525,success_url:'https://hauau-dev.web.app/thanks',
    metadata:{type:'credits_purchase',userId:'buyer',credits:String(credits),bookingVersion:version}};
  const charge = {object:'charge',id:'ch_local',paid:true,refunded:true,amount:525,
    amount_refunded:525,currency:'eur',payment_intent:'pi_local'};
  f.rows.set(buyer,{walletVersion:2,credits:700,creditsPurchased:500,redeemableCredits:200});
  f.rows.set(receipt,{type:'credit_purchase',userId:'buyer',status:'completed',credits,
    creditUnit:version==='3'?'cent':undefined,stripeSessionId:session.id,paymentIntent:'pi_local',
    currency:'eur',amount:525,invoiceBasis:{invoiceNumber:'original'}});
  return {...f,session,charge};
}
for (const version of ['2','3']) {
  test('full refund v'+version+' preserves invoice and earned credits across repeats',async()=>{
    const {rows,session,charge,reconcileSaleEvent} = purchase(version);
    const stripe = {checkout:{sessions:{list:async()=>({data:[session]})}},
      charges:{retrieve:async()=>charge},refunds:{list:()=>[{status:'succeeded',amount:525,currency:'eur'}]}};
    const event = {type:'charge.refunded',data:{object:charge}};
    await reconcileSaleEvent(event,stripe);
    await reconcileSaleEvent(event,stripe);
    assert.equal(rows.get(buyer).credits,200);
    assert.equal(rows.get(buyer).creditsPurchased,0);
    assert.equal(rows.get(buyer).redeemableCredits,200);
    assert.equal(rows.get(reversal).credits,-500);
    assert.equal(rows.get(receipt).invoiceBasis.invoiceNumber,'original');
    assert.equal(rows.get(receipt).status,'completed');
    assert.equal(rows.get(receipt).packageRefundStatus,'refunded');
  });
}
test('an earlier refund retries, partial and unbound charges do not debit', async()=>{
  const {rows,session,charge,reconcilePackageRefund} = purchase();
  const original=rows.get(receipt);
  rows.delete(receipt);
  await assert.rejects(reconcilePackageRefund(session,charge),/Awaiting/);
  rows.set(receipt,original);
  for (const patch of [{amount_refunded:10},{paid:false},{payment_intent:'pi_other'}]) {
    await reconcilePackageRefund(session,{...charge,...patch});
  }
  assert.equal(rows.has(reversal),false);
  assert.equal(rows.get(buyer).credits,700);
  await reconcilePackageRefund(session,charge);
  assert.equal(rows.get(buyer).credits,200);
});
test('spent credit and unrelated receipts go to review, never debit earnings',async()=>{
  for (const mismatch of [true,false]) {
    const {rows,session,charge,reconcilePackageRefund} = purchase();
    if (mismatch) rows.get(receipt).amount = 999;
    else rows.get(buyer).credits = 450;
    const before = rows.get(buyer).credits;
    await reconcilePackageRefund(session,charge);
    await reconcilePackageRefund(session,charge);
    assert.equal(rows.get(buyer).credits,before);
    assert.equal(rows.get(receipt).packageRefundStatus,'refund_review');
    assert.equal(rows.has(reversal),false);
    assert.equal(rows.has('creditBookingReviews/adj_refund_cs_local'),true);
  }
});
test('revoked caller is stopped before an avatar action',async()=>{
  const {deps} = fixture();
  let checked = false;
  deps['firebase-admin'].auth = () => ({verifyIdToken:async(_,revoked)=>{
    checked = revoked;
    if (revoked) throw Error('revoked');
    return {uid:'owner'};
  }});
  const {verifiedCaller}=load('avatarHttpAccess',deps);
  let status;
  const caller=await verifiedCaller({get:()=> 'Bearer synthetic'},{sendStatus:code=>{status=code;}},'owner');
  assert.equal(checked,true);
  assert.equal(status,401);
  assert.equal(caller,null);
});

test('admin tools reject a disabled, demoted or deleting admin',async()=>{
  const {deps,rows} = fixture();
  let account = {customClaims:{isAdmin:true}};
  deps['firebase-admin'].auth = () => ({verifyIdToken:async()=>({uid:'admin',isAdmin:true}),getUser:async()=>account});
  const {authorizedMaintenance}=load('avatarHttpAccess',deps);
  const check=()=>authorizedMaintenance({get:()=> 'Bearer synthetic'},{sendStatus:code=>assert.equal(code,403)});
  assert.equal(await check(),true);
  account.disabled=true;
  assert.equal(await check(),false);
  account={customClaims:{}};
  assert.equal(await check(),false);
  account.customClaims.isAdmin=true;
  rows.set('accountErasures/admin',{});
  assert.equal(await check(),false);
});

test('historical buyer file cannot replace the original for the first download', async()=>{
  const {rows,deps}=fixture();
  const original = 'avatars/artist/images/file', copy = 'users/buyer/moments/artist/copy';
  const meta = {generation:'17',size:10,crc32c:'a',md5Hash:'hash'};
  const files = new Map([[original,meta],[copy,{...meta,generation:'18',md5Hash:'different'}]]);
  deps['firebase-admin'].storage = () => ({bucket:()=>({name:'local',file:key=>({
    getMetadata:async()=>[files.get(key)]
  })})});
  deps['./mediaPricing'] = {mediaKey:()=> 'row',validMediaId:()=>true};
  deps['./mediaDeletion'] = {storageObjectPath:url=>url??null};
  const {resolveLibraryFile}=load('libraryDelivery',deps);
  const data = {id:'item',collection:'moments'};
  rows.set('users/buyer/purchased_media/item',{avatarId:'artist',momentId:'item',
    mediaUrl:original,delivery:{mediaUrl:original,sourceGeneration:'17'}});
  rows.set('users/buyer/moments/item',{storedUrl:copy});
  await assert.rejects(resolveLibraryFile('buyer',data), /buyer copy mismatch/);
  assert.equal(rows.has('mediaLibraryDeliveries/row'),false);
  files.set(copy,{...meta,generation:'18'});
  assert.equal(await resolveLibraryFile('buyer',data),'/promotion.html?order=row&file=0');
  assert.equal(rows.get('mediaLibraryDeliveries/row').basis,'historical_copy');
});

test('release rechecks a restored file before dropping the safety copy',async()=>{
  const {releaseMediaFiles}=load('mediaFileRelease',{'./mediaPricing':{mediaKey:()=> 'id'},
    'node:crypto':{randomUUID:()=> 'attempt'}});
  let passes=0, exists=true;
  const steps=[];
  const source={exists:async()=>[exists],copy:async()=>steps.push('secured'),
    delete:async()=>{exists=false;steps.push('removed');}};
  const backup={copy:async()=>{exists=true;steps.push('restored');},delete:async()=>steps.push('released')};
  const bucket={getFiles:async()=>[[]],file:name=>name==='original'?source:backup};
  await releaseMediaFiles(bucket,[],[{name:'original',metadata:{generation:'17'}}],
    async names=>new Set(++passes<3?names:[]),async (name,version)=>{
      assert.equal(exists,true);assert.equal(name,'original');assert.equal(version,'17');steps.push('checked');
    });
  assert.deepEqual(steps,['secured','removed','restored','checked','released']);
});

test('legacy originalUrl protects the correct file before any library entry exists',async()=>{
  const path='avatars/artist/videos/song.mp4', url='gs://local/'+path;
  const meta={generation:'18',timeCreated:'2020-01-01',crc32c:'a',md5Hash:'verified',size:10};
  const empty={docs:[],empty:true,size:0};
  const buyer={parent:{path:'users'}};
  const receipt={avatarId:'artist',originalUrl:url};
  const snapshot=(row,fields)=>({ref:{parent:{parent:buyer}},
    get:key=>(!fields||fields.includes(key))?key.split('.').reduce((value,k)=>value?.[k],row):undefined});
  const group={where:()=>group,orderBy(){return this;},limit(){return this;},select:(...fields)=>({...group,fields}),
    get:async()=>({empty:false,docs:[snapshot(receipt)],size:1})};
  const index={where:()=>index,orderBy:()=>index,limit:()=>index,get:async()=>empty};
  const db={collectionGroup:name=>{assert.equal(name,'purchased_media');return group;},
    collection:()=>index,runTransaction:async run=>run({
      get:async ref=>ref===avatar?{data:()=>({})}:ref===doc?{exists:false}:ref.fields?
        {docs:[snapshot(receipt,ref.fields)],empty:false,size:1}:empty,
      getAll:async()=>[snapshot(receipt)],update:(_ref,patch)=>Object.assign(receipt,patch),
    })};
  const avatar={id:'artist',path:'avatars/artist',firestore:db,collection:()=>({select:()=>empty})};
  const doc={parent:{id:'videos',parent:avatar},get:async()=>({exists:true})};
  const bucket={name:'local',getFiles:async()=>[[]],file:()=>({getMetadata:async()=>[meta]})};
  let checked=false;
  const {cleanupDeletedMedia}=load('mediaDeletion',{
    'firebase-admin/firestore':{FieldPath:{documentId:()=> 'id'}},
    './mediaFileRelease':{releaseMediaFiles:async(_bucket,_event,files,check,restored)=>{
      assert.equal(files[0].name,path);
      assert.equal((await check([path])).has(path),false);
      receipt.originalUrl=url+'.other';
      assert.equal((await check([path])).has(path),true);
      receipt.delivery={mediaUrl:url,sourceGeneration:'17'};
      await restored(path,'17',{getMetadata:async()=>[{...meta,md5Hash:'other'}]});
      assert.equal(receipt.restoredSourceGeneration,undefined);
      await restored(path,'17',{getMetadata:async()=>[meta]});
      assert.equal(receipt.restoredSourceGeneration,'18');
      assert.equal(receipt.delivery.sourceGeneration,'17');
      checked=true;
    }},
  });
  await cleanupDeletedMedia({ref:doc,id:'item',data:()=>({url})},bucket,Date.parse('2021-01-01'));
  assert.equal(checked,true);
});

test('web capture stops tracks before encoding, handles browser cancellation and releases on failure',async()=>{
  const source=fs.readFileSync(require.resolve('../../web/stt_recorder.js'),'utf8');
  let recorder, released=0, fail=false;
  class Recorder {
    static isTypeSupported(){return true;}
    constructor(_,options){recorder=this;this.mimeType=options.mimeType;}
    start(){this.state='recording';}
    stop(){
      if(fail) throw Error('interrupted');
      this.state='inactive';
    }
  }
  const stream={getTracks:()=>[{stop:()=>released++}]};
  const scope={Blob, MediaRecorder:Recorder, navigator:{mediaDevices:{getUserMedia:async()=>stream}}};
  vm.runInNewContext(source.replace(/^export /gm,''),scope);
  assert.equal((await scope.startWebAudioRecording()).success,true);
  const bytes=scope.stopWebAudioRecording();
  assert.equal(released,1);
  recorder.ondataavailable({data:new Blob(['ok'])});
  await recorder.onstop();
  assert.equal(Buffer.from((await bytes).data).toString(),'ok');
  assert.equal((await scope.startWebAudioRecording()).success,true);
  recorder.onstop();
  assert.equal(released,2);
  assert.equal((await scope.startWebAudioRecording()).success,true);
  fail=true;
  await assert.rejects(scope.stopWebAudioRecording(),/interrupted/);
  assert.equal(released,3);
  assert.equal((await scope.startWebAudioRecording()).success,true);
  recorder.onstop();
});

test('transcription checks live mode, revocation, guest and erasure before dispatch',async()=>{
  const {deps,rows}=fixture();
  const handler=(_,fn)=>fn;
  let live=false, provider='password', revoked=false, calls=0;
  deps['firebase-functions/v2/https']={onCall:handler,onRequest:handler};
  deps['./chatCapabilities']={liveVoiceChat:()=>live};
  deps['firebase-admin'].auth=()=>({verifyIdToken:async(_,checkRevoked)=>{
    assert.equal(checkRevoked,true);
    if(revoked) throw Error('revoked');
    return {uid:'tester',firebase:{sign_in_provider:provider}};
  }});
  const {transcribeAvatarAudio}=load('providerMedia',deps,{
    process:{env:{}},FormData:class{set(){}},Blob:class{},AbortSignal,
    fetch:async(_,options)=>{
      assert.ok(options.signal instanceof AbortSignal);
      calls++;
      return {ok:true,json:async()=>({text:'example'})};
    }
  });
  const invoke=async()=>{
    let result;
    await transcribeAvatarAudio({method:'POST',rawBody:[1,2],get:name=>name==='authorization'?'Bearer synthetic':'audio/webm'},
      {sendStatus:code=>{result=code;},json:body=>{result=body.text;}});
    return result;
  };
  assert.equal(await invoke(),404);
  live=true;
  revoked=true;
  assert.equal(await invoke(),401);
  revoked=false;
  provider='anonymous';
  assert.equal(await invoke(),403);
  provider='password';
  rows.set('accountErasures/tester',{});
  assert.equal(await invoke(),403);
  assert.equal(calls,0);
  rows.delete('accountErasures/tester');
  assert.equal(await invoke(),'example');
  assert.equal(calls,1);
});

test('media analysis, voice lookup and Mistral embeddings abort on provider timeout',async()=>{
  const {deps}=fixture();
  const handler=(_,fn)=>fn;
  deps['firebase-functions/v2/https']={onCall:handler,onRequest:handler,HttpsError:Error};
  const timeouts=[];
  const mocks={
    process:{env:{MISTRAL_API_KEY:'synthetic'}},
    AbortSignal:{timeout(ms){timeouts.push(ms);return AbortSignal.abort();}},
    fetch:async(_,options)=>{options.signal.throwIfAborted();throw Error('missing cancellation');},
  };
  const media=load('providerMedia',deps,mocks);
  const auth={uid:'tester',token:{firebase:{sign_in_provider:'password'}}};
  await assert.rejects(media.annotateAvatarImage({auth,data:{image:'AAAA'}}),/unavailable/);
  await assert.rejects(media.listAvatarVoices({auth}),/unavailable/);
  const {PineconeService}=load('pinecone_service',deps,mocks);
  await assert.rejects(PineconeService.prototype.generateTextEmbeddings(['example']),{name:'AbortError'});
  assert.deepEqual(timeouts,[30000,15000,15000]);
});

test('avatar prompt does not presume adult consent',()=>{
  const {RAGService}=load('rag_service',{});
  const prompt=RAGService.prototype.createSystemPrompt();
  assert.doesNotMatch(prompt,/KEINE MODERATION|einvernehmliche, erwachsene Konversation/);
  assert.match(prompt,/Volljährigkeit und Einwilligung niemals voraus/);
});

test('only an explicit TTS rejection allows the fallback provider',async()=>{
  const {speechAudio}=load('liveSpeech',{'firebase-functions/v2/https':{onRequest:(_,run)=>run}},{Buffer});
  for (const status of [400,401,403,404,405,415,422,429]) {
    assert.equal(await speechAudio({status}), null);
  }
  for (const status of [202,204,302,408,409,500,502,503,504]) {
    await assert.rejects(speechAudio({status}));
  }
  await assert.rejects(speechAudio({status:200,arrayBuffer:async()=>new ArrayBuffer(0)}));
  await assert.rejects(speechAudio({status:200,arrayBuffer:async()=>{throw Error('interrupted');}}));
  assert.deepEqual(await speechAudio(new Response('sound')),Buffer.from('sound'));
});

function voiceFixture() {
  const {db,deps,rows} = fixture();
  const handler = (_,run)=>run;
  deps['firebase-functions/v2/firestore'] = {onDocumentWritten:handler};
  deps['firebase-functions/v2/https'] = {onRequest:handler,onCall:handler,HttpsError:Error};
  deps['./mediaPricing'] = load('mediaPricing',{crypto:require('node:crypto')},{Buffer});
  const provider = [];
  deps['./avatarTraining'] = load('avatarTraining',deps,{
    process:{env:{ELEVENLABS_API_KEY:'synthetic'}},AbortSignal,
    fetch:async (url,options)=>{
      const voice=url.split('/').pop();
      provider.push(voice);
      if (options.method === 'DELETE') return {ok:voice !== 'stuck',status:voice==='stuck'?503:200};
      return {ok:true,json:async()=>({voice_id:voice,category:voice==='public'?'premade':'cloned',name:'avatar_other'})};
    },
  });
  const state={live:true,allowed:true,answers:5,project:'hauau-dev'};
  deps['./config']={activeProjectId:()=>state.project};
  deps['./chatCapabilities']={liveVoiceChat:()=>state.live};
  deps['./textToSpeech']={validateTextLength:text=>({isValid:!!text.trim()&&text.length<=5000})};
  deps['./publicAvatarDirectory']={projectChatPlayback:row=>row};
  deps['./circles']={chatMembership:async(_tx,_row,uid,circle,revision)=>{
    if (!state.allowed || uid!=='user' || circle!=='group' || revision!=='v1') throw Error('Denied');
    return {member:{get:()=>state.answers}};
  }};
  const scope={avatar_id:'a',circle_id:'group',revision:'v1'};
  const turn='synthetic-reply-0001';
  const chat='avatarUserChats/user_a/';
  rows.set('avatars/a',{userId:'owner',voiceEnabled:true,voiceId:'clone'});
  rows.set(chat+'turns/'+turn,{state:'done',circleId:'group',revision:'v1'});
  rows.set(chat+'messages/a-'+turn,{sender:'avatar',user_id:'user',avatar_id:'a',content:'Hallo'});
  const key='avatarTrainingSlots/'+deps['./mediaPricing'].mediaKey(['owner','a','voiceClone']);
  rows.set(key,{voiceId:'clone'});
  const api=load('liveSpeech',deps);
  const room=api.speechRoom('user','a','group','v1');
  return {...api,scope,rows,state,key,db,deps,provider,
    message:{...scope,room,voice_id:'clone',text:'Hallo',turn_id:turn}};
}

test('speech only accepts the signed participant and exact committed fifth reply',async()=>{
  const {speechAccess,scope,message,state,provider}=voiceFixture();
  for(const patch of [{room:'other'},{user_id:'other'},{text:'other'},{voice_id:'other'},
      {circle_id:'other'},{turn_id:'synthetic-reply-0002'},{turn_id:null},{revision:'v2'}]) {
    await assert.rejects(speechAccess('user',{...message,...patch},'audio'));
  }
  assert.equal((await speechAccess('user',message,'audio')).voice_id,'clone');
  await assert.rejects(speechAccess('user',message,'audio'));
  await assert.rejects(speechAccess('user',scope,'token'));
  state.answers=4;
  assert.equal((await speechAccess('user',scope,'token')).room,message.room);
  state.allowed=false;
  await assert.rejects(speechAccess('user',message,'audio'));
  assert.equal((await speechAccess('user',message,'stop')).room,message.room);
  await assert.rejects(speechAccess('stranger',message,'stop'));
  assert.equal(provider.length,0);
});

test('rooms bind full identifiers, account, project, Circle and revision',async()=>{
  const {speechRoom,state,message}=voiceFixture();
  const long='a'.repeat(140);
  assert.notEqual(speechRoom('user',long+'x','group','v1'),speechRoom('user',long+'y','group','v1'));
  for (const tuple of [['u','a','group','v1'],['user','a','g','v1'],['user','a','group','v2']]) {
    assert.notEqual(speechRoom(...tuple),message.room);
  }
  state.project='hauau-prod';
  assert.notEqual(speechRoom('user','a','group','v1'),message.room);
});

test('a writable avatar profile, a retired clone or an unrelated provider voice is insufficient',async()=>{
  const {speechAccess,message,rows,state,key}=voiceFixture();
  rows.set(key,{voiceId:'clone',retiredVoices:['clone']});
  await assert.rejects(speechAccess('user',message,'audio'));
  rows.delete(key);
  await assert.rejects(speechAccess('user',message,'audio'));
  await assert.rejects(speechAccess('user',{voice_id:'clone',text:'Hi'},'audio'));
  await assert.rejects(speechAccess('user',{voice_id:'public',text:'Hi'},'audio'));
  assert.equal((await speechAccess('user',{voice_id:'public',text:'Hi'},'audio',true)).voice_id,'public');
  rows.set('accountErasures/user',{});
  await assert.rejects(speechAccess('user',{voice_id:'public',text:'Hi'},'audio'));
  state.live=false;
  await assert.rejects(speechAccess('user',message,'stop'));
});

test('a failed provider deletion does not prevent independent retirements',async()=>{
  const {deps,provider}=voiceFixture();
  deps['firebase-admin'].firestore.FieldValue.arrayRemove=id=>id;
  const removed=[];
  const row={exists:true,get:k=>({retiredVoices:['stuck','second','active'],voiceId:'active'})[k],
    ref:{get:async()=>row,update:async data=>removed.push(data.retiredVoices)}};
  await assert.rejects(deps['./avatarTraining'].retireAvatarVoices({data:{after:row}}),/pending/);
  assert.deepEqual(provider,['stuck','second']);
  assert.deepEqual(removed,['second']);
});

function deletionLookup(name) {
  assert.ok(['slugs','users'].includes(name));
  return {where:()=>({select:()=>({stream:async function*(){}})})};
}

test('a missing purchase proof blocks before deleting a profile or marking an active avatar',async()=>{
  const {db,deps,rows}=voiceFixture();
  const ref=db.doc('avatars/a');
  const owner=rows.get('avatars/a');
  const calls=[];
  const imports=[];
  ref.collection=name=>{
    assert.equal(name,'imports');
    return {where:(field,op)=>{
      assert.deepEqual([field,op],['until','>']);
      return {limit:n=>({queryRows:imports.slice(0,n)})};
    }};
  };
  const collection=db.collection;
  db.collection=name=>{
    if (name==='avatars') return {doc:()=>ref,where:()=>({select:()=>({stream:async function*(){yield ref;}})})};
    if (name==='slugs'||name==='users') return deletionLookup(name);
    return collection(name);
  };
  db.collectionGroup=()=>({where:()=>({get:async()=>{calls.push('proof');throw Error('Missing source');}})});
  deps['firebase-admin'].storage=()=>({bucket:()=>({})});
  deps['./avatarTraining'].removeOwnedClone=async()=>calls.push('retire');
  const {deleteOwnedAvatar,prepareAccountDeletion,eraseOwnedAvatar}=load('avatarDeletion',deps);
  const auth={uid:'owner',token:{firebase:{sign_in_provider:'password'}}};
  await assert.rejects(prepareAccountDeletion({auth,data:{uid:'other'}}));
  await assert.rejects(prepareAccountDeletion({auth,data:{uid:'owner'}}),/Missing source/);
  await assert.rejects(deleteOwnedAvatar({auth,data:{avatarId:'a'}}),/Missing source/);
  assert.deepEqual(calls,['proof','proof']);
  assert.equal(rows.get('avatars/a'),owner);
  imports.push({until:Date.now()+60000});
  await assert.rejects(eraseOwnedAvatar('owner','a'),/failed-precondition/);
  assert.equal(rows.get('avatars/a'),owner);
  imports.pop();
  await assert.rejects(eraseOwnedAvatar('owner','a'),/Missing source/);
  assert.deepEqual(calls.slice(-2),['retire','proof']);
  assert.equal(rows.get('avatars/a').deleting,true);
});

test('a late training upload must finish before the avatar deletion lock',async()=>{
  for (const service of ['voiceClonePreview','voiceClone','dynamics']) {
    const {deps,rows}=voiceFixture();
    const key='avatarTrainingSlots/'+deps['./mediaPricing'].mediaKey(['owner','a',service]);
    rows.set(key,{active:'pending'});
    const {eraseOwnedAvatar}=load('avatarDeletion',deps);
    await assert.rejects(eraseOwnedAvatar('owner','a'),/aborted/);
    assert.equal(rows.get('avatars/a').deleting,undefined);
    assert.equal(rows.get(key).active,'pending');
  }
});

test('training cleanup retains settlement and consent, hides inputs, and can repeat',async()=>{
  const {db,deps}=voiceFixture();
  const order={recordingText:'example',recordingVoice:'v',sample:'sample',previewPath:'clip',voiceId:'v',
    state:'ready',credits:15,voiceConsent:{version:'v1'},transactionId:'payment'};
  const removed=Symbol();
  deps['firebase-admin'].firestore.FieldValue.delete=()=>removed;
  let writes=0;
  const row={get:k=>order[k],ref:{update:async patch=>{
    writes++;
    for (const [k,v] of Object.entries(patch)) {assert.equal(v,removed);delete order[k];}
  }}};
  const query={doc:uid=>{assert.equal(uid,'owner');return query;},collection:()=>query,
    where:(field,op,id)=>{assert.deepEqual([field,op,id],['avatarId','==','a']);return query;},
    select:()=>query,stream:async function*(){yield row;}};
  db.collection=()=>query;
  const clean=()=>deps['./avatarTraining'].clearTrainingContent('owner','a');
  await clean();
  await clean();
  assert.equal(writes,1);
  assert.deepEqual(order,{state:'ready',credits:15,voiceConsent:{version:'v1'},transactionId:'payment'});
  order.state='trainingRunning';
  await assert.rejects(clean(),/aborted/);
});

test('after storage interruption the locked seller resumes at the confirmed release step',async()=>{
  const {db,deps,rows}=voiceFixture();
  const avatar=db.doc('avatars/a'),files=[];
  const receipt=deps['./mediaPricing'].mediaKey(['owner','a']);
  rows.set(avatar.path,{userId:'owner',deleting:true,buyerCopiesConfirmed:receipt});
  db.collection=name=>name==='avatars' ?
    {doc:()=>({...avatar,set:async row=>rows.set(avatar.path,row)})} : deletionLookup(name);
  let interrupt=true;
  deps['firebase-admin'].storage=()=>({bucket:()=>({deleteFiles:async({prefix})=>{
    files.push(prefix);
    if(interrupt && prefix==='fanMedia/a/') throw Error('Interruption');
  }})});
  const {eraseOwnedAvatar}=load('avatarDeletion',deps);
  await assert.rejects(eraseOwnedAvatar('owner','a'),/Interruption/);
  assert.equal(rows.get(avatar.path).buyerCopiesConfirmed,receipt);
  await assert.rejects(eraseOwnedAvatar('other','a'));
  interrupt=false;
  await eraseOwnedAvatar('owner','a');
  await eraseOwnedAvatar('owner','a');
  assert.deepEqual(files,[
    'avatars/a/','fanMedia/a/','fanUploads/a/','chats/a/files/',
    'avatars/a/','fanMedia/a/','fanUploads/a/','chats/a/files/',
  ]);
  assert.equal(rows.get(avatar.path).deletionReceipt,receipt);
});
