const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const admin=require('firebase-admin');
const {promotionAction}=require('../lib/promotions');
const {getMediaOfferPreview}=require('../lib/mediaOfferPreview');
const {recordingRef,scopeKey,avatarPreparedContent}=require('../lib/preparedContent');
const {isLandingLocale}=require('../lib/campaignTranslation');
const {localMediaSeller,localSaleRights}=require('./localMediaStripe.cjs');
const {declareFixtureMusicRights}=require('./music_rights_fixture.cjs');

assert.match(process.env.FIRESTORE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
const bucket='demo-hauau-campaigns.appspot.com';
admin.initializeApp({projectId:'demo-hauau-campaigns',storageBucket:bucket});
const db=admin.firestore();
after(()=>admin.app().delete());

test('erasure atomically withdraws live creator pages and the public signal, preserving other owners',async()=>{
  const {processAccountErasure}=require('../lib/accountErasure');
  const uid=randomUUID(),job=db.doc('accountErasures/'+uid);
  const own=db.collection('ownerCampaigns').doc(),other=db.collection('ownerCampaigns').doc();
  const status=db.doc('creatorLandingStatus/'+own.id);
  const live={creator:uid,pageKind:'creator',published:true,publishedRevision:7,page:{title:'Title'}};
  await Promise.all([own.set(live),other.set({...live,creator:randomUUID()}),status.set({state:'live',revision:7}),
    job.set({phase:'avatars',step:2,uploadsRevoked:true})]);
  const event={data:{after:await job.get()},params:{uid}};
  await processAccountErasure.run(event);
  await processAccountErasure.run(event);
  assert.deepEqual((await own.get()).data(),{published:false,status:'removed'});
  assert.deepEqual((await status.get()).data(),{state:'deleted',revision:8});
  assert.equal((await other.get()).get('published'),true);
});

test('browser and translation service recognize every active Hauau app locale and its regional forms',async()=>{
  const fs=require('node:fs/promises'),path=require('node:path');
  const {supportedLandingLocale,landingDirection}=await import('../../web/campaign-language.js');
  const main=await fs.readFile(path.join(__dirname,'../../lib/main.dart'),'utf8');
  const declaration=main.split('_supportedLocales = <Locale>[')[1].split('];')[0];
  const supported=[...declaration.matchAll(/Locale\('([^']+)'\)|languageCode: '([^']+)', scriptCode: '([^']+)'/g)].map(m=>m[1]||m[2]+'-'+m[3]);
  // Tamil is still available on landing pages via web/campaign-i18n/ta.json.
  const landingLocales=new Set([...supported,'ta']);
  assert.equal(landingLocales.size,37);
  for(const code of landingLocales){assert.equal(supportedLandingLocale(code),code);assert.ok(isLandingLocale(code));}
  for(const [regional,code] of Object.entries({'ar-EG':'ar','nb-NO':'no','nn-NO':'no','fil-PH':'tl','zh-HK':'zh-Hant','zh-SG':'zh-Hans','zh-Hant-TW':'zh-Hant','iw-IL':'he','pt_BR':'pt'}))assert.equal(supportedLandingLocale(regional),code);
  for(const code of ['ar','he','fa'])assert.equal(landingDirection(code),'rtl');
  assert.equal(supportedLandingLocale('xx'),null);assert.ok(!isLandingLocale('constructor'));
});

async function fixture(){
  const owner=randomUUID(),id=randomUUID(),avatarId=randomUUID(),avatar=db.doc('avatars/'+avatarId);
  const image=avatar.collection('images').doc('photo'),document=avatar.collection('documents').doc('book');
  const term=db.doc('ownerStorage/'+owner),profile=db.doc('users/'+owner);
  const paidUntil=Date.now()+7*86400000,path='avatars/'+avatarId+'/';
  const batch=db.batch();
  batch.set(profile,localMediaSeller());
  batch.set(term,{plan:'month',paidUntil});
  batch.set(avatar,{userId:owner,isPublic:true,firstName:'Privat',lastName:'Geheim',nickname:'Pia',nicknamePublic:true,
    training:{voice:{cloneVoiceId:'fixture'}}});
  batch.set(image,{url:'gs://'+bucket+'/'+path+'photo.jpg',originalFileName:'Photo.jpg',creditPriceEurCents:19});
  batch.set(document,{...localSaleRights(owner),url:'gs://'+bucket+'/'+path+'book.pdf',originalFileName:'Book.pdf',currency:'EUR',price:1.99});
  batch.set(avatar.collection('images').doc('broken'),{url:'gs://'+bucket+'/'+path+'broken.jpg',price:-1});
  batch.set(avatar.collection('images').doc('unmanaged'),{url:'https://example.invalid/foreign.jpg',price:3});
  await batch.commit();
  const storage=admin.storage().bucket(),jpeg=await require('sharp')({create:{width:4,height:4,channels:3,background:'#369'}}).jpeg().toBuffer();
  await Promise.all([storage.file(path+'photo.jpg').save(jpeg,{resumable:false}),
    storage.file(path+'book.pdf').save('%PDF-1.7\nSynthetic document without media\n%%EOF',{resumable:false})]);
  await declareFixtureMusicRights({sellerId:owner,avatarId,documentId:'photo',mediaType:'image',
    expectedUrl:'gs://'+bucket+'/'+path+'photo.jpg'},{kind:'noMusic'});
  await declareFixtureMusicRights({sellerId:owner,avatarId,documentId:'book',mediaType:'document',
    expectedUrl:'gs://'+bucket+'/'+path+'book.pdf'},{kind:'noMusic'});
  const act=(action,uid=owner,extra={})=>promotionAction.run({auth:uid?{uid}:undefined,data:{action,id,avatarId,...extra}});
  let cursor,items=[];do{const result=await act('creatorMedia',owner,{cursor});items.push(...result.items);cursor=result.next;}while(cursor);
  const design={title:'Auswahl von Pia',description:'',layout:'grid',color:'#ff3377',language:'zh-Hant',look:{scene:'forest',lead:'',accentText:''}};
  const draft={revision:0,items,design,includeQuestions:true};
  const save=(changes={})=>act('saveCreatorDraft',owner,{...draft,...changes});
  const publish=revision=>act('publishCreator',owner,{revision});
  return {owner,id,avatarId,avatar,image,term,profile,act,items,draft,save,publish,path};
}

test('file FAQs open on their own media, cap concurrent additions at five and republish only on request',async()=>{
  const f=await fixture(),[photo,book]=f.items;
  const faq=(action,scope,fields={},uid=f.owner)=>avatarPreparedContent.run({auth:{uid},data:{action,avatarId:f.avatarId,scope,...fields}});
  const write=(id,scope,fields={})=>faq('save',scope,{answerId:id,revision:0,question:id,answer:'First',...fields});
  await write('historic-profile',null);
  await write('first',photo,{fileVersion:photo.version});
  assert.deepEqual((await faq('list',book)).items,[]);
  await f.save(); await f.publish(1);
  assert.deepEqual((await f.act('landing',null)).items.map(item=>item.questions.map(q=>q.id)),[['first'],[]]);
  await write('first',photo,{answer:'Revised',revision:1});
  assert.equal((await f.act('creatorDraft')).fileFaqChanged,true);
  assert.deepEqual((await f.act('landing',null)).items[0].questions,[]);
  assert.equal((await f.save({revision:1})).revision,2);
  await f.publish(2);
  assert.equal((await f.act('landing',null)).items[0].questions[0].answer,'Revised');
  assert.equal((await f.act('creatorDraft')).fileFaqChanged,false);
  for(const id of ['two','three','four'])await write(id,photo);
  const race=await Promise.allSettled(['five-a','five-b'].map(id=>write(id,photo)));
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
  assert.match(race.find(r=>r.status==='rejected').reason.message,/FILE_FAQ_FULL/);
  const saved=await faq('list',photo);
  assert.equal(saved.items.length,5);
  await assert.rejects(write('first',book,{revision:2}),{code:'permission-denied'});
  await assert.rejects(faq('delete',photo,{answerId:'first',revision:1}),{code:'aborted'});
  await assert.rejects(faq('delete',photo,{answerId:'first',revision:2},'other-user'));
  await faq('delete',photo,{answerId:'first',revision:2});
  await write('replacement',photo);
  await write('independent',book);
  assert.equal((await faq('list',book)).items.length,1);
  await assert.rejects(write('late',photo,{expectedSourceVersion:'old-file'}),{code:'aborted'});
  assert.equal((await faq('list',photo)).items.length,5);
});

test('returning from upload resolves only the owner’s exact media in upload order',async()=>{
  const f=await fixture(),[photo,book]=f.items;
  const lookup=(uploaded,uid=f.owner)=>f.act('creatorMedia',uid,{uploaded});
  const ref=({mediaType,documentId,mediaId})=>({mediaType,documentId,mediaId});
  const refs=[ref(book),{...ref(photo),mediaId:'wrong'},{mediaType:'image',documentId:'unmanaged',mediaId:'unmanaged'},ref(photo)];
  assert.deepEqual(await lookup(refs),{items:[book,photo],next:null});
  assert.deepEqual(await lookup([]),{items:[],next:null});
  await assert.rejects(lookup(refs,randomUUID()),/Eigener Avatar/);
  await assert.rejects(lookup([{mediaType:'image',mediaId:photo.mediaId}]),/Medienauswahl/);
  await assert.rejects(lookup(Array(13).fill(ref(book))),/Medienauswahl/);
});

test('owner-only media, draft, revision conflicts and safe reopening of removed files',async()=>{
  const f=await fixture(),outsider=randomUUID();
  assert.deepEqual(f.items.map(i=>i.name),['Photo.jpg','Book.pdf']);
  const [photo,book]=f.items;
  assert.deepEqual([photo.cents,photo.creditPriceEurCents,photo.publicName],[0,0,'Pia']);
  await assert.rejects(f.act('creatorMedia',outsider),/Eigener Avatar/);
  await assert.rejects(f.act('creatorPages',null),/Sign in/);
  await assert.rejects(f.save({items:[{...photo,avatarId:outsider}]}));
  await assert.rejects(f.save({items:[{...photo,ownerId:outsider}]}));
  await assert.rejects(f.save({items:[{...photo,version:'a'.repeat(64)}]}));
  const first={items:[null,photo,null,book]};
  assert.equal((await f.save(first)).revision,1);
  assert.equal((await f.save(first)).revision,1);
  assert.deepEqual((await f.act('creatorDraft')).items.map(x=>x?.name||null),[null,'Photo.jpg',null,'Book.pdf']);
  await assert.rejects(f.act('creatorDraft',outsider),/Entwurf nicht gefunden/);
  assert.equal((await f.act('creatorPages',outsider)).items.length,0);
  assert.ok((await f.act('creatorPages')).items.some(x=>x.id===f.id&&x.revision===1&&x.publishedRevision===0));
  await assert.rejects(f.act('landing',null),/nicht öffentlich/);
  await assert.rejects(f.publish(1),/alle vorgesehenen Plätze/);
  const results=await Promise.allSettled(['Fassung A','Fassung B'].map(title=>f.save({revision:1,design:{...f.draft.design,title}})));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.code,'aborted');
  const options={creatorPreview:true,...book};
  assert.deepEqual(await getMediaOfferPreview.run(options,{auth:{uid:f.owner}}),{details:true});
  await assert.rejects(getMediaOfferPreview.run(options,{auth:{uid:outsider}}));
  await assert.rejects(getMediaOfferPreview.run({...options,version:'wrong'},{auth:{uid:f.owner}}));
  await assert.rejects(getMediaOfferPreview.run({...options,adminMediaView:true},{auth:{uid:f.owner}}),/Admin/);
  await assert.rejects(f.act('creatorPreviewTranslation',f.owner,{revision:2,language:'en',texts:['Foreign text']}),/landing page has changed/);
  await assert.rejects(f.act('creatorPreviewTranslation',outsider,{revision:2,language:'en',texts:[]}));
  await f.image.update({url:'gs://'+bucket+'/'+f.path+'replacement.jpg'});
  const stale=await f.act('creatorDraft');
  assert.ok(stale.items[0].unavailable);
  assert.equal(stale.items[0].name,'Photo.jpg');
  await assert.rejects(f.publish(2),/changed/);
  assert.equal((await f.save({revision:2,items:[book]})).revision,3);
  assert.deepEqual((await f.act('creatorDraft')).items.map(x=>x.name),['Book.pdf']);
});

test('four free photo slots stay private until rights are confirmed, then the same draft opens anonymously',async()=>{
  const f=await fixture(),[photo]=f.items;
  const expectedUrl=(await f.image.get()).get('url');
  await f.image.update({musicRights:admin.firestore.FieldValue.delete()});
  await avatarPreparedContent.run({auth:{uid:f.owner},data:{action:'save',avatarId:f.avatarId,scope:photo,
    fileVersion:photo.version,answerId:'draft-only',revision:0,question:'Test?',answer:'Draft only'}});
  const {revision}=await f.save({items:[photo,photo,photo,photo],includeQuestions:false});
  const draft=await f.act('creatorDraft');
  assert.equal(draft.includeQuestions,false);
  assert.ok(draft.items.every(row=>row.questions.length===1&&row.questions[0].id==='draft-only'));
  const preview=()=>getMediaOfferPreview.run({...photo,campaignId:f.id},{});
  await assert.rejects(f.publish(revision),/Musikrechte/);
  await assert.rejects(f.act('landing',null));
  await assert.rejects(preview(),{code:'permission-denied'});
  assert.equal((await f.act('creatorDraft')).revision,revision);
  await declareFixtureMusicRights({sellerId:f.owner,avatarId:f.avatarId,documentId:'photo',mediaType:'image',expectedUrl},
    {kind:'noMusic',territories:['WORLD']});
  const published=await f.publish(revision);
  assert.equal(published.url,'/promotion.html?campaign='+f.id);
  assert.deepEqual(await f.publish(revision),published);
  const live=await f.act('landing',null);
  assert.equal(live.items.length,4);
  assert.ok(live.items.every(row=>row.cents===0&&row.name==='Photo.jpg'&&!row.questions.length));
  const {url}=await preview();
  assert.match(url,/^data:image\/jpeg;base64,/);
  assert.equal((await preview()).url,url);
  await f.avatar.update({isPublic:false});
  await assert.rejects(preview(),{code:'permission-denied'});
});

test('only publication changes guest FAQ and audio access when toggling off, on and off again',async()=>{
  const f=await fixture(),[photo]=f.items,items=[photo,photo,photo,photo],id='story',text='Test answer';
  const row=(await f.image.get()).createTime,path=f.path+'voice_previews/story.mp3';
  await f.avatar.collection('preparedAnswers').doc(id).set({scopeKey:scopeKey(photo),ownerId:f.owner,
    sourceVersion:row.seconds+'.'+row.nanoseconds,revision:1,question:'Test?',answer:text});
  await recordingRef(await f.avatar.get(),id,text,'fixture').set({path});
  await admin.storage().bucket().file(path).save(Buffer.from('fixture'),{contentType:'audio/mpeg'});
  const checkGuest=async shared=>{
    const live=await f.act('landing',null);
    assert.equal(live.items.length,4);
    for(const slot of live.items)assert.deepEqual(slot.questions.map(q=>[q.answer,q.audio]),shared?[[text,true]]:[]);
    const clip=f.act('campaignAnswerAudio',null,{item:photo,answerId:id,revision:1});
    if(shared)assert.match((await clip).url,/^data:audio\/mpeg/);
    else await assert.rejects(clip,/nicht freigegeben/);
  };
  let revision=0;
  for(const includeQuestions of [false,true,false]){
    ({revision}=await f.save({revision,items,includeQuestions}));
    if(revision>1)await checkGuest(!includeQuestions);
    const draft=await f.act('creatorDraft');
    assert.equal(draft.includeQuestions,includeQuestions);
    assert.ok(draft.items.every(i=>i.questions[0].audio));
    assert.equal(draft.slotCount,4);
    for(const slot of draft.items){
      assert.equal(slot.enabled,true);
      assert.deepEqual(slot.faqIds,includeQuestions?[id]:[]);
    }
    await f.publish(revision);
    await checkGuest(includeQuestions);
  }
});

test('a legacy opt-in migrates only the questions present when the draft was saved',async()=>{
  const f=await fixture(),[photo]=f.items;
  const write=(id,revision=0)=>avatarPreparedContent.run({auth:{uid:f.owner},data:{
    action:'save',avatarId:f.avatarId,scope:photo,fileVersion:photo.version,answerId:id,
    revision,question:id,answer:'Answer '+revision,
  }});
  await write('original');
  await f.save({items:[photo]});
  await f.publish(1);
  await write('later');
  const draft=await f.act('creatorDraft');
  assert.equal(draft.fileFaqChanged,true);
  assert.deepEqual(draft.items[0].faqIds,['original']);
  assert.equal(draft.items[0].questions.length,2);
  await f.save({revision:1,items:draft.items,slotCount:draft.slotCount});
  await write('later',1);
  assert.equal((await f.act('creatorDraft')).fileFaqChanged,false);
  await f.publish(2);
  assert.deepEqual((await f.act('landing',null)).items[0].questions.map(q=>q.id),['original']);
  await write('original',1);
  assert.equal((await f.act('creatorDraft')).fileFaqChanged,true);
  assert.deepEqual((await f.act('landing',null)).items[0].questions,[]);
});

test('reducing the slot count parks entries and moving one back requires an explicit switch before publication',async()=>{
  const f=await fixture(),[photo,book]=f.items;
  assert.equal((await f.act('creatorPages')).slotControls,true);
  const entry=(media,caption)=>({...media,caption,enabled:true,faqIds:[]});
  const items=[entry(photo,'First'),entry(photo,'Second'),entry(book,'Book'),entry(photo,'Fourth')];
  const save=(revision,slotCount,items)=>f.save({revision,slotCount,items,includeQuestions:false});
  const captions=async()=>(await f.act('landing',null)).items.map(i=>i.caption);
  const preview=()=>getMediaOfferPreview.run({...book,campaignId:f.id},{});
  await save(0,4,items);
  await f.publish(1);
  const off=item=>({...item,enabled:false});
  // Even a stale client sending four ON flags cannot release the bottom two entries.
  await save(1,2,items);
  const draft=await f.act('creatorDraft');
  assert.equal(draft.slotCount,2);
  assert.deepEqual(draft.items.map(i=>[i.caption,i.enabled]),[['First',true],['Second',true],['Book',false],['Fourth',false]]);
  assert.deepEqual(await captions(),['First','Second','Book','Fourth']);
  await f.publish(2);
  assert.deepEqual(await captions(),['First','Second']);
  await assert.rejects(preview(),{code:'permission-denied'});

  const [first,second,parked,fourth]=draft.items;
  const moved=[first,parked,off(second),fourth];
  await save(2,2,moved);
  assert.deepEqual((await f.act('creatorDraft')).items.map(i=>[i.caption,i.enabled]),
    [['First',true],['Book',false],['Second',false],['Fourth',false]]);
  await f.publish(3);
  assert.deepEqual(await captions(),['First']);
  await assert.rejects(preview(),{code:'permission-denied'});
  await save(3,4,moved);
  assert.deepEqual((await f.act('creatorDraft')).items.map(i=>i.enabled),[true,false,false,false]);
  await save(4,4,[moved[0],{...moved[1],enabled:true},moved[2],moved[3]]);
  await assert.rejects(preview(),{code:'permission-denied'});
  await f.publish(5);
  assert.deepEqual(await captions(),['First','Book']);
  assert.deepEqual(await preview(),{details:true});
  await save(5,2,[off(first),off(parked),null,null]);
  await assert.rejects(f.publish(6));
  assert.deepEqual(await captions(),['First','Book']);
});

test('duplicate media release only the selected questions and recordings for each published position',async()=>{
  const f=await fixture(),[photo]=f.items;
  const row=(await f.image.get()).createTime,avatar=await f.avatar.get();
  for(const id of ['first','second','hidden']){
    const answer='Answer '+id,path=f.path+'voice_previews/'+id+'.mp3';
    await f.avatar.collection('preparedAnswers').doc(id).set({scopeKey:scopeKey(photo),ownerId:f.owner,
      sourceVersion:row.seconds+'.'+row.nanoseconds,revision:1,question:'Question '+id,answer});
    await recordingRef(avatar,id,answer,'fixture').set({path});
    await admin.storage().bucket().file(path).save(Buffer.from(id),{contentType:'audio/mpeg'});
  }
  const items=['first','hidden','second'].map(id=>({...photo,enabled:id!=='hidden',faqIds:[id],caption:id}));
  const clip=(position,answerId)=>f.act('campaignAnswerAudio',null,{item:{...photo,position},answerId,revision:1});
  await assert.rejects(f.save({slotCount:1,items:[{...items[0],faqIds:['unknown']}]}),/FAQ/);
  await f.save({slotCount:3,items});
  await assert.rejects(f.save({revision:1,items:[photo],includeQuestions:true}),{code:'aborted'});
  const draft=await f.act('creatorDraft');
  assert.deepEqual(draft.items.map(i=>i.faqIds),[['first'],['hidden'],['second']]);
  assert.ok(draft.items.every(i=>i.questions.length===3));
  await f.publish(1);
  const live=await f.act('landing',null);
  assert.equal(live.seatLimit,2);
  assert.deepEqual(live.items.map(i=>[i.caption,i.position,i.questions.map(q=>[q.id,q.audio])]),
    [['first',1,[['first',true]]],['second',2,[['second',true]]]]);
  assert.ok(live.items.every(i=>!('faqIds' in i)&&!('enabled' in i)));
  assert.match((await clip(1,'first')).url,/^data:audio\/mpeg/);
  assert.match((await clip(2,'second')).url,/^data:audio\/mpeg/);
  await assert.rejects(clip(undefined,'first'));
  await assert.rejects(clip(1,'second'));
  await assert.rejects(clip(2,'hidden'));
  await assert.rejects(clip(3,'hidden'));

  // A translation cached while a question was public must obey the new selection too.
  const text='Answer first',key='en-'+require('node:crypto').createHash('sha256').update(text).digest('hex');
  await db.doc('ownerCampaigns/'+f.id+'/landingTranslations/'+key).set({text:'Cached'});
  const translate=()=>f.act('landingTranslation',null,{language:'en',texts:[text]});
  assert.deepEqual(await translate(),{translations:['Cached']});
  const edited=[{...items[0],faqIds:[]},items[1],items[2]];
  await f.save({revision:1,slotCount:3,items:edited});
  assert.match((await clip(1,'first')).url,/^data:audio\/mpeg/);
  await f.publish(2);
  assert.deepEqual((await f.act('landing',null)).items.map(i=>i.questions.map(q=>q.id)),[[],['second']]);
  await assert.rejects(clip(1,'first'));
  await assert.rejects(translate(),/landing page has changed/);
  assert.match((await clip(2,'second')).url,/^data:audio\/mpeg/);
});

test('publish one public snapshot with released name, authorized questions, archived audio and current offers',async()=>{
  const f=await fixture(),[photo,book]=f.items;
  const row=(await f.image.get()).createTime,answer=f.avatar.collection('preparedAnswers').doc('story');
  const text='Freigegebene Geschichte',question='Wie entstand das Foto?';
  await answer.set({scopeKey:scopeKey(photo),ownerId:f.owner,sourceVersion:row.seconds+'.'+row.nanoseconds,revision:1,question,answer:text});
  const avatar=await f.avatar.get(),path=f.path+'voice_previews/story.mp3';
  await recordingRef(avatar,'story',text,'fixture').set({path});
  const storage=process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  if(storage)await admin.storage().bucket().file(path).save(Buffer.from('stored-original-clip'),{contentType:'audio/mpeg'});
  await f.save({items:[photo,photo,book]});
  const edited=await f.act('creatorDraft');
  assert.equal(edited.items[0].questions[0].audio,true);
  await assert.rejects(f.act('publishCreator',randomUUID(),{revision:1}),/Entwurf nicht gefunden/);
  await f.term.update({paidUntil:Date.now()-1});
  await f.avatar.update({isPublic:false});
  await assert.rejects(f.publish(1),/live sein/);
  await f.avatar.update({isPublic:true});
  await f.profile.update({payoutsEnabled:false});
  await assert.rejects(f.publish(1));
  await f.profile.update({payoutsEnabled:true});
  const published=await f.publish(1);
  assert.equal(published.url,'/promotion.html?campaign='+f.id);
  assert.deepEqual(await f.publish(1),published);
  const live=await f.act('landing',null);
  assert.equal(live.pageKind,'creator');
  assert.equal(live.creatorName,'Pia');
  assert.equal(live.page.language,'zh-Hant');
  assert.ok(live.page.look.lead&&live.page.look.accentText&&live.page.description);
  assert.deepEqual(live.items.map(i=>[i.name,i.cents]),[['Photo.jpg',0],['Photo.jpg',0],['Book.pdf',199]]);
  assert.equal(live.seatLimit,3);
  assert.equal(live.items[0].questions[0].answer,text);
  assert.equal(live.items[0].questions[0].audio,true);
  assert.deepEqual(live.items[2].questions,[]);
  assert.ok(live.items.every(i=>i.publicName==='Pia'&&!('ownerId' in i)&&!('mediaUrl' in i)));
  assert.deepEqual((await f.act('invitations')).items,[]);
  assert.equal((await db.doc('users/'+f.owner+'/campaignInvitations/'+f.id).get()).exists,false);
  if(storage){
    const audio=await f.act('campaignAnswerAudio',null,{item:photo,answerId:'story',revision:1});
    assert.equal(audio.url,'data:audio/mpeg;base64,'+Buffer.from('stored-original-clip').toString('base64'));
    assert.ok(audio.expires>Date.now()&&audio.expires<=Date.now()+300000);
  }
  await answer.update({answer:'Späterer, noch privater Text',revision:2});
  assert.deepEqual((await f.act('landing',null)).items[0].questions,[]);
  await assert.rejects(f.act('campaignAnswerAudio',null,{item:photo,answerId:'story',revision:1}));
  await f.save({revision:1,items:[book],includeQuestions:false});
  assert.equal((await f.act('landing',null)).items.length,3);
  const campaign=db.doc('ownerCampaigns/'+f.id);
  await campaign.update({creatorAdUntil:Date.now()+86400000});
  await assert.rejects(f.publish(2),/Werbeauftrag/);
  await campaign.update({creatorAdUntil:Date.now()-1000});
  await f.publish(2);
  assert.equal((await f.act('landing',null)).items.length,1);
  assert.equal((await f.act('creatorDraft')).publishedRevision,2);
  await f.avatar.update({isPublic:false});
  await assert.rejects(f.act('landing',null),/live sein/);
});

test('creator landscape colors distinguish the default gradient from inheriting portrait colors',async()=>{
  const f=await fixture(),[photo]=f.items;
  const baseColors={lead:'#123456',accent:'#772244',subline:'#2288ee'};
  const textColors={...baseColors,leadLightness:0,accentLightness:-32,sublineLightness:100};
  const design=overrides=>({...f.draft.design,look:{textColors,...overrides}});
  const save=(revision,overrides)=>f.save({revision,slotCount:1,items:[{...photo,enabled:true,faqIds:[]}],design:design(overrides)});
  const draft=async()=>(await f.act('creatorDraft')).design.look;
  const live=async()=>(await f.act('landing',null)).page.look;
  const custom={landscapeTextColors:{lead:'#AABBCC',subline:'#77AA22',leadLightness:-100,accentLightness:21}};
  const campaignDesign=require('../lib/campaignOffers').design;
  assert.equal(campaignDesign(design({textColors:baseColors,...custom})).look.landscapeTextColors,undefined);
  assert.throws(()=>campaignDesign(design({})),{code:'invalid-argument'});
  assert.throws(()=>campaignDesign(design({textColors:{...baseColors,accentEnd:'#ffeeaa'}})),{code:'invalid-argument'});
  for(const bad of [null,[],{lead:'blue'},{accent:'#ffe'},{subline:1},{other:'#112233'},
    {accentEnd:'#334455'},{accent:'#123456',accentEnd:'blue'},{accentEnd:'#334455',accent:'#fff'},
    {leadLightness:-101},{accentLightness:101},{sublineLightness:0.5},{accentLightness:'12'},{otherLightness:5}])
    await assert.rejects(save(0,{landscapeTextColors:bad}),{code:'invalid-argument'});
  await assert.rejects(save(0,{textColors:{leadLightness:false}}),{code:'invalid-argument'});
  await save(0,custom);
  const saved=await draft();
  assert.deepEqual(saved.textColors,textColors);
  assert.deepEqual(saved.landscapeTextColors,{lead:'#aabbcc',subline:'#77aa22',leadLightness:-100,accentLightness:21});
  await f.publish(1);
  const published=await live();
  assert.deepEqual(published.textColors,textColors);
  assert.deepEqual(published.landscapeTextColors,saved.landscapeTextColors);

  await save(1,{textColors:baseColors,landscapeTextColors:{}});
  assert.deepEqual((await draft()).landscapeTextColors,{});
  assert.deepEqual((await live()).landscapeTextColors,saved.landscapeTextColors);
  await f.publish(2);
  const defaults=await live();
  assert.deepEqual(defaults.textColors,baseColors);
  assert.deepEqual(defaults.landscapeTextColors,{});

  const gradient={textColors:{...textColors,accentEnd:'#ffeeaa'},landscapeTextColors:{accentEnd:'#CC2244',accent:'#DDBB66'}};
  await save(2,gradient);
  const selected=await draft();
  assert.deepEqual(selected.textColors,gradient.textColors);
  assert.deepEqual(selected.landscapeTextColors,{accent:'#ddbb66',accentEnd:'#cc2244'});
  await f.publish(3);
  const colored=await live();
  assert.deepEqual(colored.textColors,selected.textColors);
  assert.deepEqual(colored.landscapeTextColors,selected.landscapeTextColors);

  await save(3,{});
  assert.equal('landscapeTextColors' in (await draft()),false);
  await f.publish(4);
  const inherited=await live();
  assert.deepEqual(inherited.textColors,textColors);
  assert.equal('landscapeTextColors' in inherited,false);
});

test('creator portrait and landscape artwork publish independently and removed artwork stays removed',async()=>{
  const f=await fixture(),[photo]=f.items;
  const image=async(width,height)=>'data:image/webp;base64,'+(await require('sharp')({
    create:{width,height,channels:3,background:'#369'},
  }).webp().toBuffer()).toString('base64');
  const background=await image(16,32),landscapeBackground=await image(32,16);
  const design=images=>({...f.draft.design,look:{scene:'forest',...images}});
  const save=(revision,images)=>f.save({revision,slotCount:1,items:[{...photo,enabled:true,faqIds:[]}],design:design(images)});
  const live=async()=>(await f.act('landing',null)).page.look;
  const both={background,landscapeBackground};
  assert.equal(require('../lib/campaignOffers').design(design(both)).look.landscapeBackground,undefined);
  for(const bad of ['https://example.invalid/bg.webp','data:image/webp;base64,AAAA','data:image/webp;base64,'+'A'.repeat(180000)])
    await assert.rejects(save(0,{background,landscapeBackground:bad}),{code:'invalid-argument'});
  await save(0,both);
  const draft=(await f.act('creatorDraft')).design.look;
  assert.equal(draft.background,background);
  assert.equal(draft.landscapeBackground,landscapeBackground);
  await f.publish(1);
  const published=await live();
  assert.equal(published.background,background);
  assert.equal(published.landscapeBackground,landscapeBackground);
  const campaign=db.doc('ownerCampaigns/'+f.id);
  await campaign.update({creatorAdUntil:1});
  await save(1,{background});
  assert.equal((await f.act('creatorDraft')).design.look.landscapeBackground,undefined);
  assert.equal((await live()).landscapeBackground,landscapeBackground);
  await f.publish(2);
  const portrait=await live();
  assert.equal(portrait.background,background);
  assert.equal(portrait.landscapeBackground,undefined);
  assert.equal((await campaign.get()).get('creatorAdUntil'),1);
  await save(2,{landscapeBackground});
  await f.publish(3);
  const landscape=await live();
  assert.equal(landscape.background,undefined);
  assert.equal(landscape.landscapeBackground,landscapeBackground);
});

test('creator captions and separate artwork remain draft-only until publication and may differ by position',async()=>{
  const f=await fixture(),[photo,book]=f.items;
  const jpeg=await require('sharp')({create:{width:32,height:24,channels:3,background:'#963'}}).jpeg().toBuffer();
  const poster='data:image/jpeg;base64,'+jpeg.toString('base64');
  for(const item of [{...photo,poster},{...book,poster:'https://example.invalid/file'},{...book,poster:'data:image/jpeg;base64,AAAA'},
    {...book,caption:'x'.repeat(121)}])await assert.rejects(f.save({items:[item]}));
  const items=[{...photo,caption:'Morgen'},{...photo,caption:'Abend'},{...book,poster,caption:'Mein Buch'}];
  await f.save({items,includeQuestions:false});
  assert.equal((await f.act('creatorDraft')).items[2].poster,poster);
  await f.publish(1);
  const live=await f.act('landing',null);
  assert.deepEqual(live.items.map(i=>i.caption),['Morgen','Abend','Mein Buch']);
  assert.equal(live.items[2].thumbnail,poster);
  assert.ok(live.items.every(i=>!i.poster&&!i.questions.length&&!i.mediaUrl));
  await f.save({revision:1,items:[book],includeQuestions:false});
  assert.equal((await f.act('landing',null)).items[2].thumbnail,poster);
  await f.publish(2);
  assert.equal((await f.act('landing',null)).items[0].thumbnail,undefined);
});

test('pause, republish and delete enforce owner, revision, guest access, active orders and media retention',async()=>{
  const f=await fixture(),[photo]=f.items;
  const live=()=>f.act('landing',null);
  const preview=()=>getMediaOfferPreview.run({...photo,campaignId:f.id},{});
  const remove=(revision,publishedRevision,uid=f.owner)=>f.act('deleteCreator',uid,{revision,publishedRevision});
  const pause=(revision,publishedRevision)=>f.act('pauseCreator',f.owner,{revision,publishedRevision});
  const status=async()=>(await db.doc('creatorLandingStatus/'+f.id).get()).data();
  const campaign=db.doc('ownerCampaigns/'+f.id);
  await f.save({items:[photo]});const page=await f.publish(1);
  assert.deepEqual(await status(),{revision:1,state:'live'});
  const root='http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/projects/demo-hauau-campaigns/databases/(default)/documents/';
  const signal=root+'creatorLandingStatus/'+f.id;
  assert.equal((await fetch(signal)).status,200);
  assert.equal((await fetch(root+'creatorLandingStatus')).status,403);
  assert.equal((await fetch(root+'ownerCampaigns/'+f.id)).status,403);
  assert.equal((await fetch(signal,{method:'DELETE'})).status,403);
  await assert.rejects(remove(1,1,'someone-else'));
  await assert.rejects(remove(1,0),{code:'aborted'});
  await assert.rejects(pause(0,1),{code:'aborted'});
  await campaign.update({creatorAdUntil:Date.now()+100000});
  await assert.rejects(remove(1,1),/Werbeauftrag/);
  await campaign.update({creatorAdUntil:0});
  const ad=await db.collection('timelineAds').add({pageId:f.id,state:'active',remaining:6});
  await assert.rejects(pause(1,1),/Timeline/);await ad.update({state:'closed'});
  assert.equal((await live()).items.length,1);
  await pause(1,1);
  assert.deepEqual(await status(),{revision:2,state:'paused'});
  assert.equal((await f.act('creatorDraft')).paused,true);
  await assert.rejects(live(),/nicht öffentlich/);await assert.rejects(preview(),{code:'permission-denied'});
  await assert.rejects(f.publish(1),{code:'aborted'});
  assert.equal((await f.publish(2)).url,page.url);
  assert.equal((await live()).items.length,1);
  await remove(2,2);
  assert.deepEqual(await status(),{revision:3,state:'deleted'});
  await assert.rejects(live(),e=>e.details?.reason==='creator_deleted');
  await assert.rejects(preview(),{code:'permission-denied'});
  await assert.rejects(f.act('creatorDraft'),{code:'not-found'});
  await assert.rejects(f.save({revision:2}),{code:'aborted'});
  assert.equal((await f.act('creatorPages')).items.length,0);
  assert.equal((await f.image.get()).exists,true);
  assert.equal((await ad.get()).exists,true);
  assert.equal((await campaign.get()).get('page'),undefined);
});

test('private advertising orders cannot become a second landing page or invite other owners',async t=>{
  const f=await fixture(),adminId=randomUUID(),adId=randomUUID();
  const catalog=require('../lib/campaignCatalog');
  t.mock.method(catalog,'campaignRole',async uid=>uid===adminId?'admin':'none');
  await f.save();await f.publish(1);
  const ad=db.doc('ownerCampaigns/'+adId),now=Date.now();
  await ad.set({creatorLandingId:f.id,owners:[f.owner],published:true,paid:true,status:'funded',adMode:'automatic',
    start:now+100000,end:now+200000,deadline:now+50000,seatLimit:2,createdAt:admin.firestore.FieldValue.serverTimestamp()});
  await assert.rejects(f.act('landing',null,{id:adId}),/nicht öffentlich/);
  await assert.rejects(f.act('landing',f.owner,{id:adId}),/nicht öffentlich/);
  const dashboard=await f.act('dashboard',adminId);
  assert.ok(!dashboard.campaigns.some(c=>c.id===adId||c.id===f.id));
  for(const id of [adId,f.id]){
    await assert.rejects(f.act('placements',adminId,{id}),/redaktionelle Kampagne/);
    await assert.rejects(f.act('consent',f.owner,{id}),/Invitation required/);
    await assert.rejects(f.act('inviteMore',adminId,{id,items:[f.items[0]]}),/Einladungsrunde geschlossen/);
  }
  await ad.update({status:'recruiting'});
  await assert.rejects(f.act('inviteMore',adminId,{id:adId,items:[f.items[0]]}),/Einladungsrunde geschlossen/);
  assert.deepEqual((await f.act('invitations')).items,[]);
});
