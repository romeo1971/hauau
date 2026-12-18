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

test('browser and translation service recognize every active Hauau app locale and its regional forms',async()=>{
  const fs=require('node:fs/promises'),path=require('node:path');
  const {supportedLandingLocale,landingDirection}=await import('../../web/campaign-language.js');
  const main=await fs.readFile(path.join(__dirname,'../../lib/main.dart'),'utf8');
  const declaration=main.split('_supportedLocales = <Locale>[')[1].split('];')[0];
  const supported=[...declaration.matchAll(/Locale\('([^']+)'\)|languageCode: '([^']+)', scriptCode: '([^']+)'/g)].map(m=>m[1]||m[2]+'-'+m[3]);
  assert.equal(supported.length,37);
  for(const code of supported){assert.equal(supportedLandingLocale(code),code);assert.ok(isLandingLocale(code));}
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
