const {test} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const {generateAvatarTraining,reconcileTraining} = require('../lib/avatarTraining');
const {PineconeService} = require('../lib/pinecone_service');
const {avatarPreparedContent} = require('../lib/preparedContent');
const {listAvatarVoices} = require('../lib/providerMedia');
const {syncPreparedAnswer} = require('../lib/preparedAnswerIndex');
const {mediaKey} = require('../lib/mediaPricing');
const {spendServiceCredits} = require('../lib/serviceCredits');

test('avatar training uses owned inputs and one durable reservation', {skip:!process.env.FIRESTORE_EMULATOR_HOST}, async t => {
  assert.match(process.env.FIRESTORE_EMULATOR_HOST,/^(localhost|127\.0\.0\.1):\d+$/);
  const project = 'demo-avatar-training', bucket = project + '.appspot.com';
  const app = admin.initializeApp({projectId:project, storageBucket:bucket});
  t.after(() => app.delete());
  const db = app.firestore();
  t.mock.method(Object.getPrototypeOf(app.storage().bucket().file('test')), 'getMetadata', async () => [{size:'6'}]);
  t.mock.method(Object.getPrototypeOf(app.storage().bucket().file('test')), 'download', async () => [Buffer.from('sample')]);
  async function fixture(training={}, credits=100) {
    const profile = db.collection('users').doc(), avatar = db.collection('avatars').doc();
    const base = 'https://storage.googleapis.com/'+bucket+'/avatars/'+avatar.id+'/';
    const sample = base+'voice.m4a';
    const term = db.doc('ownerStorage/'+profile.id);
    await Promise.all([term.set({plan:'month',paidUntil:Date.now()+86400000}),profile.set({credits,walletVersion:2}),avatar.set({userId:profile.id,audioUrls:[sample],avatarImageUrl:base+'image',
      training:{heroVideoUrl:base+'video',...training}})]);
    const run = (data, uid=profile.id) => generateAvatarTraining.run({auth:{uid},data:{avatarId:avatar.id,requestId:'one',
      sample, service:'voiceClone',maxCredits:10,creditUnit:'cent',voiceConsentVersion:'own-voice-v1',...data}});
    const receipt = id => db.collection('avatarTrainingPayments').doc(profile.id).collection('requests').doc(id);
    const balance = async () => (await profile.get()).get('credits');
    const ledger = async () => (await profile.collection('transactions').get()).docs;
    return {profile,avatar,run,receipt,balance,ledger,term};
  }

  async function publish(f) {
    const publicationEpoch = Date.now();
    await db.doc('ownerStorage/'+f.profile.id).set({plan:'month',paidUntil:publicationEpoch+86400000,publicationEpoch});
    await f.avatar.update({isPublic:true,publicationEpoch});
  }

  await t.test('invalid, foreign and unsigned calls never reserve or send',async t => {
    const f = await fixture({voiceCloneFreeUsed:true});
    const fetch = t.mock.method(global,'fetch',() => {throw Error('unexpected HTTP');});
    await assert.rejects(f.run({sample:'unknown'}),{code:'failed-precondition'});
    await assert.rejects(f.run({},'other'),{code:'permission-denied'});
    await assert.rejects(f.run({maxCredits:0}),/CONFIRM_CREDITS/);
    await assert.rejects(spendServiceCredits.run({auth:{uid:f.profile.id},data:{credits:5,service:'voiceClone',avatarId:f.avatar.id}}),
      {code:'failed-precondition'});
    assert.equal((await f.receipt('one').get()).exists,false);
    assert.equal(await f.balance(),100);
    assert.equal(fetch.mock.callCount(),0);
  });
  await t.test('first and replacement clones each cost ten credits and require Premium and fresh consent',async t=>{
    for (const used of [false,true]) {
      const f=await fixture({voiceCloneFreeUsed:used});
      const call=(extra={})=>f.run(extra);
      const provider=t.mock.method(global,'fetch',async()=>new Response(JSON.stringify({voice_id:'own-'+f.avatar.id})));
      await f.term.delete();
      await assert.rejects(call(),/VOICE_PREMIUM_REQUIRED/);
      await f.term.set({plan:'month',paidUntil:Date.now()-1000});
      await assert.rejects(call(),/VOICE_PREMIUM_REQUIRED/);
      await f.term.set({plan:'year',paidUntil:Date.now()+86400000});
      for (const consent of [undefined,false,'previous-version']) {
        await assert.rejects(call({voiceConsentVersion:consent}),/VOICE_CONSENT_REQUIRED/);
      }
      for (const quote of [0, 9, 50]) {
        await assert.rejects(call({maxCredits:quote}),/CONFIRM_CREDITS/);
      }
      await assert.rejects(call({maxCredits:1,creditUnit:null}),/CONFIRM_CREDITS/);
      assert.equal((await f.receipt('one').get()).exists,false);
      assert.equal(await f.balance(),100);
      assert.equal(provider.mock.callCount(),0);
      assert.equal((await call()).status,'ready');
      const consent=(await f.receipt('one').get()).get('voiceConsent');
      assert.equal(consent.uid,f.profile.id);
      assert.equal(consent.version,'own-voice-v1');
      assert.equal(consent.samplePath,'avatars/'+f.avatar.id+'/voice.m4a');
      assert.ok(consent.acceptedAt.toMillis()>0);
      await f.term.delete();
      assert.equal((await call({voiceConsentVersion:undefined})).status,'ready');
      const original=(await f.avatar.get()).get('audioUrls')[0];
      await assert.rejects(call({sample:original.replace('voice.m4a','other.m4a')}),{code:'already-exists'});
      assert.equal((await call({sample:original+'?v=1'})).status,'ready');
      assert.equal(await f.balance(),90);
      assert.equal((await f.receipt('one').get()).get('credits'),10);
      assert.equal((await f.ledger()).length,1);
      assert.equal(provider.mock.callCount(),1);
      provider.mock.restore();
    }
  });
  await t.test('a failed replacement refunds ten credits once and preserves the prior clone',async t => {
    const f = await fixture({voice:{dialect:'de-DE',tempo:1,similarity:0.9}});
    let succeed=true;
    const fetch = t.mock.method(global,'fetch',async (url,options) => {
      assert.equal(url,'https://api.elevenlabs.io/v1/voices/add');
      assert.equal(options.method,'POST');
      const file = options.body.get('files');
      assert.equal(file.name, 'voice.m4a');
      assert.equal(file.type, 'audio/mp4');
      assert.equal(await file.text(), 'sample');
      assert.deepEqual(JSON.parse(options.body.get('labels')), {language:'de'});
      return new Response(JSON.stringify(succeed ? {voice_id:'clone'} :
        {detail:{status:'quota_exceeded',message:'sensitive details'}}), {status:succeed?200:429});
    });
    assert.equal((await f.run({})).voiceId,'clone');
    assert.equal((await f.run({maxCredits:0})).status,'ready');
    assert.equal(await f.balance(),90);
    assert.equal((await f.avatar.get()).get('training.voice.cloneVoiceId'),'clone');
    // Even an old client saving its previous training map cannot reset the server slot.
    await f.avatar.update({'training.voiceCloneFreeUsed':false});
    await assert.rejects(f.run({requestId:'two',maxCredits:0}),/CONFIRM_CREDITS/);
    succeed=false;
    const failed = await f.run({requestId:'two'});
    assert.equal(failed.status,'refunded');
    assert.equal(failed.reason,'provider_http_429_quota_exceeded');
    assert.deepEqual(await f.run({requestId:'two'}),failed);
    const lastFailure = (await f.avatar.get()).get('training.voice.lastCloneFailure');
    assert.equal(lastFailure.reason, failed.reason);
    assert.ok(lastFailure.sampleKey.endsWith('/voice.m4a'));
    assert.equal(fetch.mock.callCount(),2);
    assert.equal(await f.balance(),90);
    assert.equal((await f.ledger()).length,3);
    assert.equal((await f.avatar.get()).get('training.voice.cloneVoiceId'),'clone');
    succeed=true;
    assert.equal((await f.run({requestId:'three'})).status,'ready');
    assert.equal(await f.balance(),80);
    assert.equal((await f.avatar.get()).get('training.voice.lastCloneFailure'),undefined);
    const legacy = await fixture({voiceCloneFreeUsed:true},9);
    await assert.rejects(legacy.run({}),/NOT_ENOUGH_CREDITS/);
    assert.equal((await legacy.receipt('one').get()).exists,false);
  });
  await t.test('an untracked private clone requires its owner and Premium',async t=>{
    const f=await fixture({voice:{elevenVoiceId:'legacy'}});
    await f.term.delete();
    const parameters={voiceId:'legacy',text:'Hallo',stability:0.5,similarity:0.75};
    let name='avatar_'+f.avatar.id;
    const provider=t.mock.method(global,'fetch',async url=>{
      assert.ok(url.endsWith('/v1/voices/legacy'));
      return Response.json({voice_id:'legacy',category:'cloned',name});
    });
    const prepare=()=>f.run({service:'voiceClonePreview',maxCredits:2,parameters});
    await assert.rejects(prepare(),/VOICE_PREMIUM_REQUIRED/);
    name='avatar_different';
    await f.term.set({plan:'month',paidUntil:Date.now()+86400000});
    await assert.rejects(prepare(),{code:'permission-denied'});
    assert.equal(await f.balance(),100);
    assert.equal((await f.receipt('one').get()).exists,false);
    assert.equal(provider.mock.callCount(),2);
  });
  await t.test('the shared catalog omits private clones',async t=>{
    const voices=['cloned','premade',null].map((category,i)=>({voice_id:String(i),name:'voice',category}));
    t.mock.method(global,'fetch',async()=>Response.json({voices}));
    const result=await listAvatarVoices.run({auth:{uid:'subscriber'},data:{}});
    assert.deepEqual(result.voices.map(v=>v.voice_id),['1']);
  });
  await t.test('a long recording costs two credits once and replays for free',async t=>{
    const f=await fixture({voice:{elevenVoiceId:'saved'}});
    await f.term.delete();
    const parameters={voiceId:'saved',text:'x'.repeat(250)+'  y',stability:0.5,similarity:0.75};
    const quote=()=>avatarPreparedContent.run({auth:{uid:f.profile.id},
      data:{avatarId:f.avatar.id,action:'status',defaultGreeting:parameters.text}});
    assert.equal((await quote()).credits,2);
    const preview=(id,extra={})=>f.run({requestId:id,service:'voiceClonePreview',maxCredits:2,parameters,...extra});
    let ok=false;
    const provider=t.mock.method(global,'fetch',async(url)=>{
      if(url.endsWith('/v1/voices/saved')) return Response.json({voice_id:'saved',category:'premade'});
      assert.match(url,/text-to-speech\/saved$/);
      return new Response(ok ? 'audio' : null,{status:ok?200:502,headers:{'content-type':'audio/mpeg'}});
    });
    const save=t.mock.method(Object.getPrototypeOf(app.storage().bucket().file('x')),'save',async()=>{});
    await assert.rejects(preview('bad',{parameters:{...parameters,voiceId:'unsaved'}}));
    await assert.rejects(preview('unconfirmed',{creditUnit:null}),/CONFIRM_CREDITS/);
    assert.equal(provider.mock.calls.filter(c=>c.arguments[0].includes('/text-to-speech/')).length,0);
    assert.equal((await preview('before')).status,'refunded');
    assert.equal(await f.balance(),100);
    assert.equal((await f.avatar.get()).get('training.voiceClonePreviewFreeUsed'),undefined);
    ok=true;
    const ready=await preview('first');
    assert.match(ready.previewPath,/voice_previews\/[a-f0-9]+\.mp3$/);
    assert.equal((await preview('first')).previewPath,ready.previewPath);
    assert.equal(await f.balance(),98);
    assert.equal((await quote()).credits,0);
    const callsBeforeReplay=provider.mock.callCount();
    assert.equal((await preview('replay',{maxCredits:0})).previewPath,ready.previewPath);
    assert.equal(provider.mock.callCount(),callsBeforeReplay);
    assert.equal(await f.balance(),98);
    parameters.text += ' edited';
    await f.avatar.update({greetingText:parameters.text});
    await assert.rejects(preview('paid',{maxCredits:1}),/CONFIRM_CREDITS/);
    await assert.rejects(preview('paid',{maxCredits:6}),/CONFIRM_CREDITS/);
    assert.equal((await preview('paid')).status,'ready');
    assert.equal(await f.balance(),96);
    parameters.text += ' again';
    await f.avatar.update({greetingText:parameters.text});
    ok=false;
    assert.equal((await preview('refund')).status,'refunded');
    assert.equal((await preview('refund')).status,'refunded');
    assert.equal(await f.balance(),96);
    await f.profile.update({credits:1});
    await assert.rejects(preview('insufficient'),/NOT_ENOUGH_CREDITS/);
    assert.equal(await f.balance(),1);
    assert.equal((await f.receipt('insufficient').get()).exists,false);
    assert.equal((await f.ledger()).length,6);
    assert.equal(save.mock.callCount(),2);
  });
  await t.test('private auditions use saved sliders, replay freely and only an explicit replacement changes the greeting',async t=>{
    const f=await fixture({voice:{cloneVoiceId:'mine',elevenVoiceId:'mine'}});
    await publish(f);
    await f.avatar.update({greetingText:'Welcome'});
    await db.collection('avatarTrainingSlots').doc(mediaKey([f.profile.id,f.avatar.id,'voiceClone'])).set({voiceId:'mine',used:true});
    const stored=f.avatar.collection('preparedAudio').doc(mediaKey([f.profile.id,'','Welcome','mine']));
    await stored.set({path:'avatars/'+f.avatar.id+'/voice_previews/original.mp3'});
    const status=(fields={},uid=f.profile.id)=>avatarPreparedContent.run({auth:{uid},data:{avatarId:f.avatar.id,action:'status',...fields}});
    const audition={audition:true,defaultGreeting:'A short audition'};
    const submit=(id,quote,extra={})=>f.run({requestId:id,service:'voiceClonePreview',maxCredits:2,parameters:{
      voiceId:quote.voice,text:quote.text,stability:quote.stability,similarity:quote.similarity,
      renderKey:quote.renderKey,...(quote.audition && {audition:true}),...extra}});
    const requests=[];
    let ok=true;
    t.mock.method(global,'fetch',async(url,options)=>{
      assert.ok(url.endsWith('/text-to-speech/mine'));
      requests.push(JSON.parse(options.body));
      return new Response(ok?'audio':null,{status:ok?200:502,headers:{'content-type':'audio/mpeg'}});
    });
    t.mock.method(Object.getPrototypeOf(app.storage().bucket().file('x')),'save',async()=>{});
    const original=await status();
    assert.equal(original.available,true);
    assert.equal(original.canRegenerate,true);
    const probe=await status(audition);
    assert.equal(probe.available,false);
    assert.equal((await submit('probe1',probe)).status,'ready');
    assert.equal((await status(audition)).credits,0);
    assert.equal((await submit('other-id',probe)).status,'ready');
    assert.equal(requests.length,1);
    assert.equal(await f.balance(),98);
    assert.equal((await status()).version,original.version);
    await assert.rejects(status(audition,'reader'),{code:'permission-denied'});
    await assert.rejects(status({...audition,action:'audio'},'reader'),{code:'permission-denied'});
    await f.avatar.update({'training.voice.stability':0.45,'training.voice.similarity':0.65,'training.voice.tempo':1.15,'training.voice.dialect':'en-GB'});
    const changed=await status(audition);
    assert.equal(changed.available,false);
    assert.notEqual(changed.renderKey,probe.renderKey);
    await assert.rejects(submit('stale',probe),{code:'failed-precondition'});
    assert.equal((await submit('probe2',changed)).status,'ready');
    assert.deepEqual(requests[1].voice_settings,{stability:0.45,similarity_boost:0.65,speed:1.15});
    assert.equal(requests[1].language_code,'en');
    assert.equal((await status()).version,original.version);
    const quote=await status();
    assert.equal(quote.regenerationCredits,2);
    await assert.rejects(submit('old-version',quote,{replaceVersion:'wrong'}),{code:'aborted'});
    ok=false;
    assert.equal((await submit('replace-fail',quote,{replaceVersion:quote.version})).status,'refunded');
    assert.equal((await status()).version,original.version);
    assert.equal(await f.balance(),96);
    ok=true;
    assert.equal((await submit('replace',quote,{replaceVersion:quote.version})).status,'ready');
    const latest=await status();
    assert.notEqual(latest.version,original.version);
    assert.equal(latest.canRegenerate,undefined);
    assert.equal((await submit('replace-again',quote,{replaceVersion:quote.version})).status,'ready');
    assert.equal(await f.balance(),94);
    assert.equal(requests.length,4);
    await f.avatar.update({'training.voice.cloneVoiceId':'new','training.voice.elevenVoiceId':'new'});
    assert.equal((await status()).version,latest.version);
    assert.equal((await status()).canRegenerate,true);
    await f.term.delete();
    assert.equal((await status({action:'audio',metadataOnly:true})).available,true);
  });
  await t.test('FAQ quotes, charges and refunds match each started block of 1,000 answer characters', async t => {
    const f = await fixture({voice:{cloneVoiceId:'mine'}});
    await db.collection('avatarTrainingSlots').doc(mediaKey([f.profile.id,f.avatar.id,'voiceClone'])).set({used:true,voiceId:'mine'});
    const answerId = 'price-boundary';
    const call = (action, fields = {}) => avatarPreparedContent.run({
      auth:{uid:f.profile.id}, data:{avatarId:f.avatar.id, answerId, action, ...fields}
    });
    let revision = 0;
    for (const [count, expected] of [[1,2],[999,2],[1000,2],[1001,4],[2000,4],[2001,6]]) {
      const saved = await call('save', {question:'How much?', answer:'  '+ '🐶'.repeat(count) +'  ', revision});
      revision = saved.revision;
      assert.equal((await call('status')).credits, expected);
    }
    let ok = true;
    const provider = t.mock.method(global,'fetch',async () => new Response(ok?'mp3':null,{
      status:ok?200:502, headers:{'content-type':'audio/mpeg'}
    }));
    t.mock.method(Object.getPrototypeOf(app.storage().bucket().file('x')),'save',async()=>{});
    const generate = (requestId, quote, maxCredits, extra={}) => f.run({
      requestId, service:'voiceClonePreview', maxCredits,
      parameters:{answerId,voiceId:quote.voice,text:quote.text,stability:quote.stability,similarity:quote.similarity,renderKey:quote.renderKey,...extra}
    });
    const quote = await call('status');
    await assert.rejects(generate('old-flat-price',quote,2), /CONFIRM_CREDITS/);
    assert.equal(provider.mock.callCount(),0);
    assert.equal((await generate('six',quote,6)).status,'ready');
    await generate('six',quote,6);
    assert.equal(await f.balance(),94);
    assert.equal((await call('status')).credits,0);
    assert.equal(provider.mock.callCount(),1);
    await f.avatar.update({'training.voice.stability':0.72});
    const replacement = await call('status');
    assert.equal(replacement.regenerationCredits,6);
    ok = false;
    assert.equal((await generate('refund-six',replacement,6,{replaceVersion:replacement.version})).status,'refunded');
    assert.equal(await f.balance(),94);
    assert.equal((await call('status')).version,replacement.version);
  });
  await t.test('prepared answers and recordings follow the avatar, current text and media purchase',async t=>{
    const f=await fixture({voice:{cloneVoiceId:'voice'}});
    const owner=f.profile.id, fan='reader';
    await publish(f);
    const call=(uid,action,fields={})=>avatarPreparedContent.run({auth:{uid},data:{avatarId:f.avatar.id,action,...fields}});
    const entry={answerId:'question1',question:'When?',answer:'Thursday',revision:0};
    await assert.rejects(call(fan,'save',entry),{code:'permission-denied'});
    assert.equal((await call(owner,'save',entry)).revision,1);
    assert.equal((await call(owner,'save',entry)).revision,1);
    assert.equal((await call(fan,'list')).items[0].answer,'Thursday');
    await db.collection('avatarTrainingSlots').doc(mediaKey([owner,f.avatar.id,'voiceClone'])).set({used:true,voiceId:'voice'});
    const provider=t.mock.method(global,'fetch',async()=>new Response('mp3',{headers:{'content-type':'audio/mpeg'}}));
    const files=Object.getPrototypeOf(app.storage().bucket().file('test'));
    t.mock.method(files,'save',async()=>{});
    t.mock.method(files,'getSignedUrl',async()=>['https://example.invalid/file.mp3']);
    const settings={answerId:'question1',text:'Thursday',voiceId:'voice',stability:0.4,similarity:0.9};
    const quote=await call(owner,'status',{answerId:'question1'});
    assert.equal(quote.credits,2);
    await f.run({service:'voiceClonePreview',parameters:settings,maxCredits:quote.credits});
    await f.term.delete();
    assert.equal((await call(owner,'audio',{answerId:'question1'})).available,true);
    assert.equal((await call(owner,'status',{defaultGreeting:'New greeting'})).needsPremium,true);
    await assert.rejects(f.run({requestId:'new-greeting',service:'voiceClonePreview',maxCredits:2,
      parameters:{...settings,answerId:null,text:'New greeting'}}),/VOICE_PREMIUM_REQUIRED/);
    assert.equal(await f.balance(),98);
    await publish(f);
    for(let i=0;i<2;i++)assert.equal((await call(fan,'audio',{answerId:'question1'})).url,'data:audio/mpeg;base64,c2FtcGxl');
    assert.equal(provider.mock.callCount(),1);
    await call(owner,'save',{...entry,revision:1,answer:'Friday'});
    assert.equal((await call(fan,'audio',{answerId:'question1'})).available,false);
    await assert.rejects(call(owner,'save',{...entry,revision:1,answer:'stale'}),{code:'aborted'});
    const scope={mediaId:'file',documentId:'source',mediaType:'video'};
    const medium=f.avatar.collection('videos').doc('source');
    await medium.set({id:'file',price:1,originalFileName:'Tour backstage.mp4',url:'https://example.invalid/video'});
    await call(owner,'save',{...entry,answerId:'secret',scope});
    await assert.rejects(call(fan,'list',{scope}),{code:'permission-denied'});
    assert.equal((await call(fan,'list')).items.length,1);
    const service=Object.create(PineconeService.prototype);
    const matches=[{id:'secret',metadata:{revision:1}},{id:'question1',metadata:{revision:2}}];
    service.pinecone={index:()=>({namespace:name=>{assert.equal(name,'prepared/v1/'+f.avatar.id);
      return {query:async()=>({matches})};}})};
    const retrieve=()=>service.preparedMatches(f.avatar.id,fan,[1,2],null,0);
    assert.deepEqual((await retrieve()).map(r=>r.metadata.description),['When?\nFriday']);
    const playlist=f.avatar.collection('playlists').doc('published');
    await playlist.set({weeklySchedules:Array.from({length:7},(_,i)=>({weekday:i+1}))});
    await playlist.collection('timelineAssets').doc('asset').set({mediaDocumentId:'source',type:'video'});
    await playlist.collection('timelineItems').doc('item').set({assetId:'asset',order:0,mediaType:'video'});
    assert.equal((await call(fan,'list',{scope})).items[0].id,'secret');
    const catalogHits = await retrieve();
    assert.equal(catalogHits.length,2);
    assert.match(catalogHits.find(hit=>hit.id==='secret').metadata.description,/Tour backstage\.mp4/);
    await playlist.update({timelineEnabled:false});
    await assert.rejects(call(fan,'list',{scope}),{code:'permission-denied'});
    assert.equal((await retrieve()).length,1);
    matches[1].metadata.revision=1;
    assert.equal((await retrieve()).length,0);
    await db.collection('users').doc(fan).collection('purchased_media').doc('file').set({
      avatarId:f.avatar.id,type:'video',documentId:'source',mediaId:'file',purchasedAt:Date.now()});
    assert.equal((await call(fan,'list',{scope})).items[0].id,'secret');
    await assert.rejects(call(fan,'audio',{answerId:'secret'}),{code:'permission-denied'});
    const clip={mediaId:'clip',documentId:'clip',mediaType:'video'};
    const clipDoc=f.avatar.collection('videos').doc('clip');
    await clipDoc.set({id:'clip',price:0,url:'gs://'+bucket+'/avatars/'+f.avatar.id+'/clips/hello.mp4',originalFileName:'hello.mp4'});
    await call(owner,'save',{...entry,answerId:'film',scope,answer:'',attachment:clip});
    assert.equal((await call(fan,'attachment',{answerId:'film',scope})).name,'hello.mp4');
    await clipDoc.update({price:1});
    await assert.rejects(call(fan,'attachment',{answerId:'film',scope}),{code:'failed-precondition'});
    await f.avatar.update({isPublic:false});
    await assert.rejects(call(fan,'audio',{answerId:'question1'}),{code:'permission-denied'});
    assert.equal(provider.mock.callCount(),1);
  });
  await t.test('a confirmed old Guide recording can be played and bound to exactly one greeting without synthesis',async t=>{
    const f=await fixture({voice:{cloneVoiceId:'voice'}},0);
    await f.avatar.update({greetingText:'Hello'});
    await publish(f);
    const uid=f.profile.id, avatarId=f.avatar.id;
    const call=(user,action,fields={})=>avatarPreparedContent.run({auth:{uid:user},data:{avatarId,action,...fields}});
    const row=f.receipt('old');
    const path='avatars/'+avatarId+'/voice_previews/'+mediaKey([uid,row.id])+'.mp3';
    await row.set({avatarId,state:'ready',service:'voiceClonePreview',previewPath:path});
    const files = Object.getPrototypeOf(app.storage().bucket().file('test'));
    t.mock.method(files,'getSignedUrl',async()=>{throw Error('signBlob denied')});
    const download = t.mock.method(files,'download',async()=>[Buffer.from('sample')]);
    const provider=t.mock.method(global,'fetch',()=>{throw Error('Unexpected synthesis')});
    await assert.rejects(call('fan','legacy'));
    const status = await call(uid,'legacy',{metadataOnly:true});
    assert.equal(status.available,true);
    assert.equal(status.url,undefined);
    assert.equal(download.mock.callCount(),0);
    const audioUrl='data:audio/mpeg;base64,c2FtcGxl';
    assert.equal((await call(uid,'legacy',{chunked:true})).url,audioUrl);
    assert.equal((await call('fan','audio')).available,false);
    await assert.rejects(call(uid,'adopt',{requestId:row.id,text:'Outdated',voice:'voice'}),{code:'aborted'});
    assert.equal((await call(uid,'adopt',{requestId:row.id,text:'Hello',voice:'voice'})).url,undefined);
    assert.equal((await call(uid,'audio',{cachedVersion:status.version})).url,undefined);
    assert.equal(download.mock.callCount(),1);
    assert.equal((await call('fan','audio')).url,audioUrl);
    const bytes = Buffer.alloc(3*1024*1024+7, 97);
    t.mock.method(files,'getMetadata',async()=>[{size:bytes.length}]);
    download.mock.mockImplementation(async({start,end})=>[bytes.subarray(start,end+1)]);
    const first = await call('fan','audio',{chunked:true});
    const next = {chunked:true,offset:first.nextOffset,expectedVersion:first.version};
    await assert.rejects(call('fan','audio',{...next,expectedVersion:'superseded'}),{code:'aborted'});
    const last = await call('fan','audio',next);
    assert.equal(last.nextOffset,undefined);
    assert.equal(first.url.split(',')[1]+last.url.split(',')[1],bytes.toString('base64'));
    await f.avatar.update({greetingText:'New'});
    assert.equal((await call(uid,'legacy')).available,false);
    assert.equal((await call('fan','audio')).available,false);
    assert.equal(await f.balance(),0);
    assert.equal(provider.mock.callCount(),0);
  });
  await t.test('Pinecone indexes the latest approved question and answer even on replay of an old event',async t=>{
    const f=await fixture(), avatarId=f.avatar.id, owner=f.profile.id, answerId='clip-story';
    const save=(answer,revision)=>avatarPreparedContent.run({auth:{uid:owner},data:{avatarId,action:'save',answerId,question:'Where?',answer,revision}});
    const ref=f.avatar.collection('preparedAnswers').doc(answerId);
    await save('First location',0);
    const stale=await ref.get();
    await save('Final location',1);
    const key=process.env.PINECONE_API_KEY;
    process.env.PINECONE_API_KEY='local-test-only';
    t.after(()=>{if (key===undefined) delete process.env.PINECONE_API_KEY; else process.env.PINECONE_API_KEY=key;});
    const store=t.mock.method(PineconeService.prototype,'storeDocumentWithIndex',async()=>{});
    const remove=t.mock.method(PineconeService.prototype,'deleteFactVector',async()=>{});
    const event={params:{avatarId,answerId},data:{after:stale}};
    await syncPreparedAnswer.run(event);
    const [,id,content,metadata,namespace]=store.mock.calls[0].arguments;
    assert.equal(content,'Where?\nFinal location');
    assert.equal(id,answerId);
    assert.equal(metadata.revision,2);
    assert.equal(namespace,'prepared/v1/'+avatarId);
    await ref.delete();
    await syncPreparedAnswer.run(event);
    assert.equal(remove.mock.calls[0].arguments[2],answerId);
  });
  await t.test('another tab cannot start a competing run while the provider works',async t => {
    const f = await fixture({voiceCloneFreeUsed:true});
    let start, release;
    const started = new Promise(resolve=>{start=resolve;});
    const proceed = new Promise(resolve=>{release=resolve;});
    const fetch = t.mock.method(global,'fetch',async () => {start();await proceed;return new Response('{"voice_id":"new"}');});
    const first = f.run({});
    await started;
    try {
      assert.equal((await f.run({})).status,'trainingRunning');
      await assert.rejects(f.run({requestId:'two'}),{code:'aborted'});
      assert.equal(await f.balance(),90);
    } finally {release();}
    assert.equal((await first).status,'ready');
    assert.equal((await f.ledger()).length,1);
    assert.equal(fetch.mock.callCount(),1);
  });
  await t.test('worker status, rejected orders and abandoned jobs settle without Flutter',async t => {
    const f = await fixture({dynamicsFreeUsed:true});
    const config = require('../lib/config');
    t.mock.method(config,'activeProjectId',()=> 'hauau-dev');
    const fetch = t.mock.method(global,'fetch',async (url, options) => {
      assert.match(url,/modal\.run$/);
      const body = JSON.parse(options.body);
      assert.equal(body.project,'hauau-dev');
      assert.equal(body.avatar_id,f.avatar.id);
      assert.equal(typeof body.ticket,'string');
      return new Response('{}',{status:200});
    });
    const run = requestId => f.run({service:'dynamics',dynamicsId:'basic',maxCredits:50,requestId});
    assert.equal((await run('one')).status,'trainingRunning');
    await f.receipt('one').update({providerStatus:'ready'});
    await reconcileTraining(await f.receipt('one').get(),Date.now());
    assert.equal((await run('one')).status,'ready');
    assert.equal(await f.balance(),50);
    await run('two');
    await f.receipt('two').update({providerStatus:'failed'});
    assert.equal((await run('two')).status,'refunded');
    await run('three');
    await reconcileTraining(await f.receipt('three').get(),Date.now()+31*60_000);
    assert.equal((await run('three')).status,'refunded');
    assert.equal(await f.balance(),50);
    assert.equal((await f.ledger()).length,5);
    assert.equal(fetch.mock.callCount(),3);
  });
});
