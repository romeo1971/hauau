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
    get:async r=>r.queryRows ? {empty:!r.queryRows.length,docs:r.queryRows,size:r.queryRows.length} : snapshot(r),
    getAll:async (...refs)=>refs.map(snapshot),
    update:(r,patch)=>{assert.ok(rows.has(r.path));rows.set(r.path,{...rows.get(r.path),...patch});},
    set:(r,value)=>rows.set(r.path,value),
    delete:r=>rows.delete(r.path),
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
  deps['./mediaBuyerAccess']=load('mediaBuyerAccess',deps);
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

test('historical recovery removes only rejected copies and retries a failed cleanup',async()=>{
  class HttpsError extends Error {constructor(code,message){super(message);this.code=code;}}
  for(const mode of ['blocked','deleted','receipt changed','lost response','committed','retry cleanup','success']){
    const requested='https://local.invalid/old?token=retired';
    const receiptPath='users/buyer/purchased_media/item',source='avatars/artist/images/file';
    const target='users/buyer/moments/artist/verified/recovery-attempt',pending='pendingHistoricalCopies/attempt';
    const row={avatarId:'artist',delivery:{mediaUrl:requested,sourceGeneration:'7'}};
    const rows=new Map([[receiptPath,row]]);
    if(mode==='blocked')rows.set('accountErasures/buyer',{});
    const version={isEqual:other=>other===version};
    let activeVersion=version;
    function ref(path){
      return {id:path.split('/').pop(),path,firestore:db,doc:()=>ref(pending),
        delete:async()=>rows.delete(path),where(){return this;},orderBy(){return this;},limit(){return this;},
        get:async()=>({empty:!rows.has(pending),size:1,docs:[{ref:ref(pending)}]})};
    }
    const snapshot=r=>({ref:r,id:r.id,updateTime:activeVersion,exists:rows.has(r.path),
      data:()=>rows.get(r.path),get:key=>rows.get(r.path)?.[key]});
    const db={doc:ref,collection:ref,runTransaction:async run=>{
      let committed=false;
      const result=await run({get:async r=>snapshot(r),getAll:async(...refs)=>refs.map(snapshot),
        delete:r=>{rows.delete(r.path);committed=true;},
        create:(r,value)=>rows.set(r.path,value),
        update:(r,value)=>Object.assign(rows.get(r.path),value)});
      if(committed&&mode==='committed')throw Error('uncertain commit');
      return result;
    }};
    const receipt=ref(receiptPath);
    receipt.parent={id:'purchased_media',parent:{id:'buyer',parent:{path:'users'}}};
    const original={generation:'7',crc32c:'crc',md5Hash:'hash',size:10,metadata:{firebaseStorageDownloadTokens:'current'}};
    const files=new Map([[source,original]]);
    let retry=mode==='retry cleanup';
    const bucket={name:'local',file:(name,options)=>({name,bucket,
      getMetadata:async()=>[files.get(name)],exists:async()=>[files.has(name)],
      copy:async(dest,opts)=>{
        assert.equal(dest.name,target);assert.equal(opts.preconditionOpts.ifGenerationMatch,0);
        assert.equal(options.generation,'7');assert.ok(rows.has(pending));
        files.set(target,{...original,generation:'8',metadata:opts.metadata});
        if(mode==='deleted'||mode==='retry cleanup')rows.set('accountErasures/buyer',{});
        if(mode==='receipt changed')activeVersion={isEqual:()=>false};
        if(mode==='lost response')throw Error('copy reply lost');
      },delete:async()=>{
        assert.equal(name,target);assert.equal(options.generation,'8');
        if(retry)throw Error('storage offline');
        files.delete(name);
      }})};
    const {recoverRetiredLink,reconcileHistoricalCopies}=load('mediaMoment',{
      './mediaPricing':{validMediaId:()=>true},'./mediaMusicLicense':{isMusicLicenseSchema:()=>false},
      './mediaDeletion':{storageObjectPath:()=>source},'firebase-functions/v1':{https:{HttpsError}},
      'firebase-admin':{storage:()=>({bucket:()=>bucket}),firestore:()=>db},
      crypto:{randomUUID:()=> 'fresh'},
    },{process:{env:{}}});
    const run=()=>recoverRetiredLink(snapshot(receipt),requested);
    if(mode==='success')assert.equal(await run(),row.storedUrl);
    else await assert.rejects(run);
    if(retry){
      assert.equal(rows.get(pending).cancelled,true);
      retry=false;
      await reconcileHistoricalCopies(Date.now()+86400000);
    }
    const kept=mode==='success'||mode==='committed';
    assert.equal(files.has(target),kept,mode);
    assert.equal(!!row.storedUrl,kept,mode);
    assert.equal(rows.has(pending),false,mode);
    assert.equal(files.get(source),original);
  }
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

test('a retried backup respects avatar deletion, buyer protection and newer uploads',async()=>{
  const {releaseMediaFiles}=load('mediaFileRelease',{'./mediaPricing':{mediaKey:parts=>parts.join('-')}});
  for(const mode of ['deleted','buyer pending','confirmed','race','lost reply','newer']){
    const name='avatars/artist/images/old',removed={deletionReceipt:'done'};
    let root=mode==='deleted'?removed:{userId:'owner',deleting:true};
    if(mode==='confirmed')root.buyerCopiesConfirmed='owner-artist';
    const avatar={path:'avatars/artist',id:'artist',get:async()=>({get:key=>root[key]})};
    let meta,restores=0,copies=0;
    const backup={name:'private/backup',getMetadata:async()=>[{timeCreated:'2020-01-01',
      metadata:{source:name,version:'17',attributes:'{}'}}],delete:async()=>{},
      copy:async(_dest,options)=>{
        copies++;meta={metadata:options.metadata,generation:'18'};
        if(mode==='newer')meta={metadata:{},generation:'19'};
        if(['race','lost reply','newer'].includes(mode))root=removed;
        if(mode==='lost reply')throw Error('lost');
      }};
    const bucket={getFiles:async()=>[[backup]],file:(path,options)=>{
      assert.equal(path,name);
      return {exists:async()=>[!!meta],getMetadata:async()=>{if(!meta)throw {code:404};return [meta];},
        delete:async()=>{assert.equal(options.generation,'18');meta=undefined;}};
    }};
    const retry=()=>releaseMediaFiles(bucket,['cleanup'],[],async()=>new Set(mode==='lost reply'&&copies?[name]:[]),
      async()=>{restores++;},avatar);
    if(mode==='lost reply')await assert.rejects(retry(),/lost/);
    await retry();
    assert.equal(copies,['confirmed','deleted'].includes(mode)?0:1);
    assert.equal(restores,mode==='buyer pending'?1:0);
    assert.equal(meta?.generation,mode==='buyer pending'?'18':mode==='newer'?'19':undefined);
  }
});

test('legacy voice backups respect account erasure without retiring shared recordings on avatar deletion',async()=>{
  const {releaseMediaFiles}=load('mediaFileRelease',{'./mediaPricing':{mediaKey:parts=>parts.join('-')}});
  for(const mode of ['avatar only','done','profile','race','lost reply','newer']){
    const {db,rows}=fixture();
    const avatar=db.doc('avatars/artist'), erasure='accountErasures/owner';
    const name='users/owner/uploads/audio/shared.mp3';
    rows.set(avatar.path,{deletionReceipt:'removed'});
    if(['done','profile'].includes(mode))rows.set(erasure,{phase:mode});
    let restored, copies=0,released=false;
    const backup={name:'private/backup',getMetadata:async()=>[{timeCreated:'2020-01-01',
      metadata:{source:name,version:'17',attributes:'{}'}}],delete:async()=>{released=true;},
      copy:async(_dest,options)=>{
        copies++;restored={metadata:options.metadata,generation:'18'};
        if(mode!=='avatar only')rows.set(erasure,{phase:'done'});
        if(mode==='newer')restored={metadata:{},generation:'19'};
        if(mode==='lost reply')throw Error('lost');
      }};
    const bucket={getFiles:async()=>[[backup]],file:(path,opts)=>{
      assert.equal(path,name);
      return {exists:async()=>[!!restored],getMetadata:async()=>{if(!restored)throw {code:404};return [restored];},
        delete:async()=>{assert.equal(opts.generation,'18');restored=undefined;}};
    }};
    const retry=()=>releaseMediaFiles(bucket,['cleanup'],[],async()=>new Set(),undefined,avatar,'owner');
    if(mode==='profile'){
      await assert.rejects(retry(),/cleanup in progress/);
      assert.equal(released,false);
      rows.set(erasure,{phase:'done'});
    }
    if(mode==='lost reply')await assert.rejects(retry(),/lost/);
    await retry();
    assert.equal(copies,['done','profile'].includes(mode)?0:1);
    assert.equal(restored?.generation,mode==='avatar only'?'18':mode==='newer'?'19':undefined);
    assert.equal(released,true);
  }
});

test('premium checkout continues or closes with blocked storage and rejects foreign destinations',()=>{
  const index=fs.readFileSync(require.resolve('../../web/index.html'),'utf8');
  const redirect=index.slice(index.indexOf("if (location.hash === '#/subscription'"),index.indexOf('function homeDirectoryWasEmpty'));
  for(const [marker,search,closes] of [['1','',true],['1','?premium_cancel=A123456789B123456789',false],[null,'',false]]){
    const redirects=[];
    vm.runInNewContext(redirect,{URLSearchParams,sessionStorage:{getItem:key=>key==='hauau.editorCheckout'?marker:null},
      location:{hash:'#/subscription',search,replace:target=>redirects.push(target)}});
    assert.deepEqual(redirects,closes?['/premium-checkout.html']:[]);
  }
  const source=fs.readFileSync(require.resolve('../../web/premium-checkout.html'),'utf8').split('<script>')[1].split('</script>')[0];
  for(const target of ['https://checkout.stripe.com/c/pay/abc','https://example.invalid','']){
    const actions=[],button={hidden:true};
    const context={URL,URLSearchParams,location:{hash:'#checkout='+encodeURIComponent(target),replace:url=>actions.push(url)},
      window:{close:()=>actions.push('close')},navigator:{language:'de'},document:{querySelector:()=>button},
      fetch:async()=>({ok:false})};
    Object.defineProperty(context,'sessionStorage',{get:()=>{throw Error('blocked');}});
    vm.runInNewContext(source,context);
    assert.deepEqual(actions,!target?['close']:target.endsWith('/abc')?[target]:[]);
    assert.equal(button.hidden,false);
  }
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

test('a failed gallery upload never blocks the following reservations, including after a timeout',async()=>{
  const {reconcileGalleryUploads}=load('mediaDeletion',{
    'firebase-admin/firestore':{FieldPath:{documentId:()=> 'id'},Timestamp:{fromMillis:ms=>ms}},
  });
  let afterPath=null;
  const seen=[],expired=[];
  const checkpoint={get:async()=>({get:()=>afterPath}),set:async row=>{afterPath=row.afterPath;}};
  const db={
    collection:()=>({doc:()=>checkpoint}),
    collectionGroup:()=>query(),
    runTransaction:async run=>run({
      getAll:async ref=>[jobs.find(row=>row.ref===ref),{exists:false},{exists:true}],
      update:(ref,data)=>{assert.equal(data.state,'expired');expired.push(ref.id);},
    }),
  };
  const collection=()=>({doc:id=>({id})});
  const avatar={id:'artist',path:'avatars/artist',firestore:db,collection};
  const jobs=['a','b','c'].map(id=>{
    const ref={id,path:avatar.path+'/galleryUploads/'+id,parent:{parent:avatar},collection};
    const data={id,bucket:'bucket',avatarId:avatar.id,ownerUid:'owner',state:'pending',type:'image',
      createdAt:1,originalFileName:id+'.jpg',storagePath:avatar.path+'/images/'+id+'.jpg',
      rightsUid:'owner',rightsAt:1,rightsReceipt:id,rightsMode:'free'};
    return {id,ref,createTime:{toMillis:()=>1},updateTime:{isEqual:()=>true},get:key=>data[key],data:()=>data};
  });
  function query(after='',end='z') {
    return {where(){return this;},orderBy(){return this;},limit(){return this;},
      startAfter:path=>query(path,end),endAt:path=>query(after,path),get:async()=>{
        const docs=jobs.filter(row=>row.ref.path>after&&row.ref.path<=end);
        return {docs,size:docs.length};
      }};
  }
  const bucket={name:'bucket',file:name=>({getMetadata:async()=>{
    const id=name.split('/').pop()[0];
    assert.equal(afterPath,avatar.path+'/galleryUploads/'+id);
    seen.push(id);
    throw {code:id==='a'?503:404};
  }})};
  const run=()=>reconcileGalleryUploads(db,bucket,Date.now());
  await assert.rejects(run,/pending retry: 1/);
  assert.deepEqual(seen,['a','b','c']);
  assert.deepEqual(expired,['b','c']);
  assert.equal(afterPath,null);
  afterPath=jobs[0].ref.path;
  seen.length=0;
  await assert.rejects(run,/pending retry: 1/);
  assert.deepEqual(seen,['b','c','a']);
  assert.equal(afterPath,null);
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

function providerFixture() {
  const {deps, rows}=fixture();
  const handler=(_,fn)=>fn;
  class HttpsError extends Error {
    constructor(code,message) { super(message); this.code=code; }
  }
  deps['firebase-functions/v2/https']={onCall:handler,onRequest:handler,HttpsError};
  deps['node:crypto']=require('node:crypto');
  deps['./stripeAccountOwner']=load('stripeAccountOwner',deps);
  deps['./providerWork']=load('providerWork',deps);
  deps['./mediaPricing']=load('mediaPricing',{crypto:require('node:crypto')},{Buffer});
  return {deps,rows};
}

test('transcription checks live mode, revocation, guest and erasure before dispatch',async()=>{
  const {deps,rows}=providerFixture();
  let live=false, provider='password', revoked=false, calls=0, answers=4;
  deps['./circles']={chatMembership:async(tx,avatar,uid,id,revision)=>{
    assert.deepEqual([avatar.id,uid,id,revision],['avatar','tester','circle','v1']);
    return {member:{get:key=>key==='answers'?answers:null}};
  }};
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
  const invoke=async(context=encodeURIComponent(JSON.stringify(['avatar','circle','v1'])),audio=Buffer.from([1,2]))=>{
    let result;
    await transcribeAvatarAudio({method:'POST',rawBody:audio,get:name=>name==='authorization'?'Bearer synthetic':
      name==='x-hauau-chat'?context:'audio/webm'},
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
  assert.equal(await invoke(''),403);
  assert.equal(await invoke('%'),403);
  assert.equal(await invoke(undefined,{length:25_000_001}),413);
  rows.set('creditPackageOrders/tester',{deletionUntil:Date.now()+60_000});
  assert.equal(await invoke(),403);
  rows.delete('creditPackageOrders/tester');
  answers=5;
  assert.equal(await invoke(),403);
  answers=4;
  assert.equal(await invoke(),'example');
  assert.equal(await invoke(),429);
  assert.equal(calls,1);
});

test('provider claims isolate accounts, suppress repeats, release failures and ignore late completions',async()=>{
  const {deps,rows}=providerFixture();
  const {providerWork}=deps['./providerWork'];
  let release, entered;
  const started = new Promise(resolve=>{entered=resolve;});
  const first=providerWork('a','vision','private',30000,()=>new Promise(resolve=>{release=resolve;entered();}));
  await started;
  const path='user_settings/a/providerWork/vision';
  assert.equal(JSON.stringify(rows.get(path)).includes('private'),false);
  await assert.rejects(providerWork('a','vision','other',30000,assert.fail),{code:'resource-exhausted'});
  assert.equal(await providerWork('b','vision','private',30000,async()=>42),42);
  rows.get(path).until=0;
  await assert.rejects(providerWork('a','vision','private',30000,async()=>{throw Error('offline');}),/offline/);
  assert.equal(await providerWork('a','vision','private',30000,async()=>43),43);
  release(1);
  assert.equal(await first,1);
  await assert.rejects(providerWork('a','vision','private',30000,assert.fail),{code:'resource-exhausted'});
  assert.equal(await providerWork('a','vision','different',30000,async()=>44),44);
});

test('FAQ embedding uses the chat input size and remaining answer allowance',async()=>{
  const {deps}=providerFixture();
  let answers=5, embeddings=0;
  const db=deps['firebase-admin'].firestore();
  const avatar=db.doc('avatars/one');
  avatar.collection=()=>({limit:()=>({select:()=>({get:async()=>({empty:false})})})});
  db.collection=()=>({doc:()=>avatar});
  deps['firebase-functions/v2/firestore']={onDocumentWritten:(_,fn)=>fn};
  deps['./preparedContent']={parseScope:()=>null};
  deps['./circles']={requireCircleChat:async()=>({member:{get:()=>answers}})};
  deps['./pinecone_service']={PineconeService:class {
    async generateTextEmbedding() { embeddings++; return [1]; }
    async preparedMatches() { return [{metadata:{description:'match'}}]; }
  }};
  const {preparedChatContext}=load('preparedAnswerIndex',deps);
  const call=query=>preparedChatContext({auth:{uid:'visitor'},data:{avatarId:'one',query}});
  await assert.rejects(call('Q'.repeat(16001)),{code:'invalid-argument'});
  await assert.rejects(call('Q'),{code:'permission-denied'});
  assert.equal(embeddings,0);
  answers=4;
  assert.equal((await call('Q')).texts[0],'match');
  await assert.rejects(call('Q'),{code:'resource-exhausted'});
  assert.equal(embeddings,1);
});

test('media analysis, voice lookup and Mistral embeddings abort on provider timeout',async()=>{
  const {deps}=providerFixture();
  const timeouts=[];
  const mocks={
    process:{env:{MISTRAL_API_KEY:'synthetic'}},Buffer,
    AbortSignal:{timeout(ms){timeouts.push(ms);return AbortSignal.abort();}},
    fetch:async(_,options)=>{options.signal.throwIfAborted();throw Error('missing cancellation');},
  };
  const media=load('providerMedia',deps,mocks);
  const auth={uid:'tester',token:{firebase:{sign_in_provider:'password'}}};
  await assert.rejects(media.annotateAvatarImage({auth,data:{image:'A'.repeat(10_000_004)}}),{code:'invalid-argument'});
  await assert.rejects(media.annotateAvatarImage({auth,data:{image:'AAAA'}}),/unavailable/);
  await assert.rejects(media.listAvatarVoices({auth}),/unavailable/);
  const {PineconeService}=load('pinecone_service',deps,mocks);
  await assert.rejects(PineconeService.prototype.generateTextEmbeddings(['example']),{name:'AbortError'});
  assert.deepEqual(timeouts,[30000,15000,15000]);
});

test('a provider action on a partial refund cannot mark the entire duplicate as pending or refunded',async()=>{
  const {db,deps,rows}=fixture();
  const ref=db.doc('users/buyer/transactions/cs_second');
  ref.parent={parent:{id:'buyer'}};
  rows.set(ref.path,{userId:'buyer',stripeSessionId:ref.id,type:'media_purchase_duplicate',amount:300,
    currency:'eur',status:'duplicate_refund_pending',paymentIntent:'pi_second',refundId:'re_partial'});
  const {refundDuplicate}=load('mediaDuplicatePayment',{...deps,
    './mediaPricing':load('mediaPricing',{crypto:require('node:crypto')}),
    './mediaCheckoutScope':{checkoutScope:()=>({}),matchesCheckoutScope:()=>true},
  });
  const refund={id:'re_partial',payment_intent:'pi_second',metadata:{mediaSessionId:ref.id},
    amount:100,currency:'eur',status:'requires_action'};
  const client=()=>({refunds:{retrieve:async()=>refund}});
  const transact=db.runTransaction;
  let attempts=0;
  db.runTransaction=async run=>{
    if(++attempts===1)throw Object.assign(Error('stale transaction'),{code:3,details:'Transaction is invalid or closed.'});
    return transact(run);
  };
  await refundDuplicate(ref,client);
  assert.equal(attempts,2);
  assert.equal(rows.get(ref.path).status,'duplicate_review');
  assert.equal(rows.get(ref.path).refundStatus,'manual_review');
  assert.equal(rows.get(ref.path).providerRefundStatus,'requires_action');
  refund.status='succeeded';
  await refundDuplicate(ref,client);
  assert.equal(rows.get(ref.path).status,'duplicate_review');
});

test('avatar credit checkout refuses a missing or changed buyer before starting an order',async()=>{
  class HttpsError extends Error{constructor(code,msg){super(msg);this.code=code;}}
  const {campaignMediaCheckout}=load('campaignCart',{
    'firebase-functions/v1':{https:{HttpsError},runWith:()=>({https:{onCall:fn=>fn}})},
  });
  for(const action of ['startAvatarCart','startAvatarBundle']){
    for(const expectedBuyer of ['first',undefined,null]){
      await assert.rejects(campaignMediaCheckout({action,method:'credits',expectedBuyer},{auth:{uid:'second'}}),
        {code:'permission-denied'});
    }
  }
});

test('contract submission respects build project and rejects conflicting hosting without sending',async()=>{
  const js=fs.readFileSync(require.resolve('../../web/vertrag.js'),'utf8');
  const fn=js.slice(js.indexOf('async function submitDeclaration'),js.indexOf("form.addEventListener('submit'"));
  const sent=[];
  let project='hauau-prod',hosting=null;
  const submit=vm.runInNewContext('('+fn+')',{
    document:{querySelector:()=>({content:project})},location:{hostname:'localhost'},
    fetch:async(url,params)=>{
      if(!params)return {ok:!!hosting,json:async()=>hosting};
      sent.push(url);return {ok:true,json:async()=>({result:{text:'ok'}})};
    },
  });
  await submit({});
  hosting={projectId:'hauau-dev'};
  await assert.rejects(submit({}),/invalid-hosting-project/);
  project='hauau-dev';
  await submit({});
  assert.deepEqual(sent,['https://us-central1-hauau-prod.cloudfunctions.net/submitLegalDeclaration','/api/vertrag']);
});

test('speech fallback uses the requested format and keeps PCM by default',async()=>{
  const formats=[];
  const {generateSpeech}=load('textToSpeech',{
    './config':{getConfig:async()=>({})},
    '@google-cloud/text-to-speech':{TextToSpeechClient:class {
      async synthesizeSpeech(request){formats.push(request.audioConfig.audioEncoding);return [{audioContent:Buffer.from([1])}];}
    }},
  },{Buffer});
  await generateSpeech({text:'fixture',audioEncoding:'MP3'});
  await generateSpeech({text:'fixture'});
  assert.deepEqual(formats,['MP3','LINEAR16']);
});

test('speech fallback requires explicit rejection of a different voice, with SDK retries disabled',async()=>{
  for (const [voice,code,expected] of [
    [undefined,3,[undefined]],['default-voice',5,[undefined]],
    ['named',14,['named']],['named',4,['named']],['named',undefined,['named']],
    ['named',5,['named',undefined]],['named',400,['named',undefined]],
  ]) {
    const calls=[];
    const {generateSpeech}=load('textToSpeech',{
      './config':{getConfig:async()=>({customVoiceName:voice})},
      '@google-cloud/text-to-speech':{TextToSpeechClient:class {
        async synthesizeSpeech(request,options){
          calls.push([request.voice.name,options?.retry]);
          if(calls.length===1) throw Object.assign(Error('no response'),{code});
          return [{audioContent:Buffer.from([1])}];
        }
      }},
    },{Buffer});
    const result=generateSpeech({text:'fixture'});
    if(expected.length===1) await assert.rejects(result);
    else await result;
    assert.deepEqual(calls,expected.map(name=>[name,null]));
  }
});

test('configured embedding length is also used for index creation',async()=>{
  let dimension;
  class Pinecone {
    async listIndexes(){return {indexes:[]};}
    async createIndex(settings){dimension=settings.dimension;}
    index(){return {describeIndexStats:async()=>({totalRecordCount:0})};}
  }
  const {PineconeService}=load('pinecone_service',{'@pinecone-database/pinecone':{Pinecone}},{
    process:{env:{PINECONE_API_KEY:'synthetic',MISTRAL_API_KEY:'synthetic',EMB_DIM:'3'}},AbortSignal,
    fetch:async()=>({ok:true,json:async()=>({data:[{index:0,embedding:[1,2]}]})}),
  });
  const service=new PineconeService();
  await service.initializeIndex();
  assert.equal(dimension,3);
  assert.equal((await service.generateTextEmbedding('example')).length,dimension);
});

test('media return checks the requested origin, the actual browser and the active project',()=>{
  let project='hauau-prod';
  const {appOrigin}=load('sellerOnboarding',{'./config':{activeProjectId:()=>project}},{process:{env:{}}});
  const home='https://hauau.de',www='https://www.hauau.de',local='http://127.0.0.1:8080';
  for(const flow of ['mediaCheckout','storageSubscription']){
    project='hauau-prod';
    for(const origin of [home,www]){
      assert.equal(appOrigin(origin,origin,flow),origin);
      assert.equal(appOrigin(origin,local,flow),'https://hauau-prod.web.app');
    }
    assert.equal(appOrigin(home,home),'https://hauau-prod.web.app');
    assert.equal(appOrigin(local,local,flow),'https://hauau-prod.web.app');
    project='hauau-dev';
    assert.equal(appOrigin(local,local,flow),local);
    assert.equal(appOrigin(home,home,flow),'https://hauau-dev.web.app');
  }
});

test('RAG source labels and similarity use only material that entered the prompt',async()=>{
  const docs=[{metadata:{type:'chat_conversation',text:'[TEXT] hidden'},score:1},
    {metadata:{text:'[TEXT] Vorlage'},score:0.31},
    {metadata:{description:'[TEXT] Vorlage'},score:0.24},
    {metadata:{text:'[AUDIO] Aufnahme\n'+'w'.repeat(2200)},score:0.43},
    {metadata:{text:'[TEXT] overflow'},score:1}];
  const {RAGService}=load('rag_service',{
    './pinecone_service':{PineconeService:class{async searchChatContext(){return [docs,[]];}}},
    './memorySourceVisibility':{profileFile:()=>false,reviewedFact:()=>false},
  },{process:{env:{MISTRAL_API_KEY:'synthetic'}},AbortSignal,
    fetch:async()=>({ok:true,json:async()=>({choices:[{message:{content:'1'}}]})})});
  const service=new RAGService();
  const result=await service.generateAvatarResponse({query:'Test',userId:'buyer'});
  assert.deepEqual([...result.sources],['Vorlage','Aufnahme']);
  assert.equal(result.confidence,0.43);
  docs.length=0;
  const file={source_id:'private-id',file_name:'import_12345678901234567890_Brief.txt',
    file_path:'avatars/private/avatar/texts/Brief.txt',user_id:'buyer',text:'plain text'};
  for (const metadata of [
    file,{...file,text:'[TEXT] users/private/token'}, {...file,source_id:'second-id'},
    {...file,source_id:'other',user_id:'another',file_name:'secret.txt'},
    {...file,source_id:'url',file_name:'https://example.test/a?token=private'},
    {text:'[TEXT] users/private/files/file.txt'},
    {text:'q'.repeat(2100)}, {...file,source_id:'later',file_name:'outside.txt'},
  ]) docs.push({metadata});
  const plain=await service.generateAvatarResponse({query:'Test',userId:'buyer'});
  assert.deepEqual([...plain.sources],['Brief.txt','Brief.txt (2)']);
  docs.length=0;
  assert.equal((await service.generateAvatarResponse({query:'Test',userId:'buyer'})).confidence,0);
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
  deps['firebase-admin'].firestore.FieldPath={documentId:()=>'__name__'};
  deps['./mediaDeletion']={releaseAvatarUploads:async avatar=>assert.equal(avatar.get('deleting'),true)};
  const handler = (_,run)=>run;
  deps['firebase-functions/v2/firestore'] = {onDocumentWritten:handler,onDocumentCreated:handler};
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
  if(name==='ownerCampaigns')return {where:()=>({orderBy:()=>({select:()=>({limit:()=>({queryRows:[]})})})})};
  assert.ok(['slugs','users'].includes(name));
  const query={where:()=>({select:()=>({stream:async function*(){}})})};
  return {...query,doc:()=>({collection:key=>{assert.equal(key,'creatorLandingPages');return query;}})};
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
    if (name==='slugs'||name==='users'||name==='ownerCampaigns') return deletionLookup(name);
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

test('a late greeting is refunded once on edit or removal, preserving defaults and auditions',async()=>{
  for(const mode of ['edit','removed','default edited','unchanged','default','audition']){
    const {db,deps,rows}=voiceFixture();
    const path='avatarTrainingPayments/owner/requests/voice',service='voiceClonePreview';
    const order={...db.doc(path),parent:{parent:{id:'owner'}}};
    const greetingText=['removed','default'].includes(mode)?'':mode==='unchanged'?'Hello':'Other';
    rows.set('avatars/a',{userId:'owner',greetingText,'training.voice.cloneVoiceId':'clone'});
    rows.set(path,{state:'trainingRunning',providerStatus:'ready',avatarId:'a',service,credits:2,
      transactionId:'debit',creditUnit:'cent',recordingText:'Hello',recordingVoice:'clone',
      approveDefault:mode.startsWith('default'),audition:mode==='audition',recordingKey:'key',
      previewPath:'clip',answerUpload:'claimed'});
    rows.set('avatarTrainingSlots/'+deps['./mediaPricing'].mediaKey(['owner','a',service]),{active:'voice'});
    rows.set('users/owner',{credits:98,creditsSpent:2,walletVersion:2});
    rows.set('users/owner/transactions/debit',{generationRequestId:'voice',service,status:'completed',credits:2});
    deps['firebase-admin'].firestore.FieldValue.delete=()=>undefined;
    deps['./preparedContent']=load('preparedContent',deps);
    const {reconcileTraining}=load('avatarTraining',deps);
    const run=db.runTransaction;
    db.runTransaction=fn=>run(tx=>fn({...tx,set:(ref,value)=>rows.set(ref.path,value)}));
    const complete=async()=>reconcileTraining({...await order.get(),ref:order},Date.now());
    const stale=['edit','removed','default edited'].includes(mode);
    assert.equal((await complete()).status,stale?'refunded':'ready');
    assert.equal((await complete()).reason,stale?'greeting_changed':undefined);
    assert.equal(rows.get('users/owner').credits,stale?100:98);
    assert.equal(rows.has('avatars/a/preparedAudio/key'),!stale);
    assert.equal([...rows.values()].filter(r=>r.type==='service_refund').length,stale?1:0);
    assert.equal([...rows.keys()].filter(k=>k.includes('/voiceSampleRemovals/')).length,stale?1:0);
    assert.equal(rows.get('avatars/a').greetingText,mode==='default'?'Hello':greetingText);
  }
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
