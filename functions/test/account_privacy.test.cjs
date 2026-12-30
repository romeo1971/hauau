const {test}=require('node:test');
const assert=require('node:assert/strict');
const admin=require('firebase-admin');
const {randomUUID}=require('node:crypto');
const {mediaKey}=require('../lib/mediaPricing');
const {reconcileErasedAccount,erasePrivateAccountData}=require('../lib/accountPrivacy');
const {retireAvatarVoices}=require('../lib/avatarTraining');
const {manageAccountErasure}=require('../lib/accountErasure');
const {projectArtistFavorites}=require('../lib/campaignArtistIndex');
const {prepareOwnerAvatarList,syncOwnerListRow}=require('../lib/ownerAvatarListIndex');
const {prepareGhostEntry,syncGhostWallet}=require('../lib/ghostWallet');

for(const key of ['FIRESTORE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST']) {
  assert.match(process.env[key]||'',/^127\.0\.0\.1:\d+$/);
}
const projectId=process.env.GCLOUD_PROJECT;
assert.match(projectId,/^demo-/);

test('completed self-erasure can be repaired twice without affecting another account or its receipts',async t=>{
  const app=admin.initializeApp({projectId});
  t.after(()=>app.delete());
  const db=app.firestore(),profile=db.collection('users').doc(),uid=profile.id;
  const peer=profile.parent.doc(),avatar=db.collection('avatars').doc(),id=avatar.id;
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const ownReceipt=mediaKey([uid,id]);
  const closed=db.doc('accountErasures/'+uid);
  const grant=db.collection('adminCreditGifts').doc();
  const bill=profile.collection('transactions').doc('gift_'+grant.id);
  const service=db.doc('avatarTrainingPayments/'+uid+'/requests/preview');
  const free=service.parent.doc('free');
  const debit=profile.collection('transactions').doc('debit');
  const spent={type:'service_spent',service:'dynamics',credits:4,status:'completed',userId:uid};
  const training=db.doc('avatarTrainingSlots/'+mediaKey([uid,id,'dynamics']));
  const pendingVoice=db.doc('avatarTrainingSlots/'+mediaKey([uid,id,'voiceClone']));
  const source=db.doc('ghostShareSources/'+mediaKey([id,uid]));
  const device=source.collection('devices').doc();
  const thirdPartySource=db.doc('ghostShareSources/'+mediaKey([id,peer.id]));
  const sharedDevice=thirdPartySource.collection('devices').doc();
  const sharedLink=db.collection('ghostShareLinks').doc();
  const peerAvatar=avatar.parent.doc();
  const favoriteState=db.doc('campaignArtistFavoriteState/'+peer.id);
  const untouched=db.doc('ghostShareSources/'+mediaKey([peerAvatar.id,peer.id]));
  const projection=db.doc('ownerAvatarLists/'+uid);
  const draft=db.collection('mediaCheckoutBaskets').doc();
  const rights=profile.collection('mediaDeclarations').doc();
  const music=profile.collection('musicRightsDeclarations').doc();
  const path=avatar.path+'/audios/audio';
  const giftOnly=db.doc('ownerStorage/'+uid);
  const privateRows=[profile.collection('profile').doc('global'),
    profile.collection('recentCampaignPurchases').doc(),projection,projection.collection('cards').doc(id),
    db.doc('ghostWallets/'+uid+'/avatars/'+id),db.doc('ghostWallets/'+uid+'/entries/share'),
    db.doc('campaignArtistDirectory/'+id),db.doc('ghostShareVisits/'+mediaKey(['account',id,uid])),
    db.doc('chatSponsorVisits/'+mediaKey([uid,id]))];
  const seed=db.batch();
  seed.set(profile,{walletVersion:2,credits:996,creditsSpent:4,creditsPurchased:0,creditsEarned:0,redeemableCredits:0});
  seed.set(giftOnly,{plan:'month',giftUntil:100,paidUntil:100,billingUntil:0,publicationEpoch:1});
  seed.set(avatar,{deletionReceipt:ownReceipt});
  seed.set(peer,{displayName:'Peer'});
  // A fan's profile has been updated already. Its projection may run after final cleanup.
  seed.set(favoriteState,{ids:[id]});
  seed.set(peerAvatar,{userId:peer.id});
  const otherDevice=untouched.collection('devices').doc();
  const otherLink=sharedLink.parent.doc();
  seed.set(untouched,{token:otherLink.id});
  seed.set(otherDevice,{createdAt:456});
  seed.set(otherLink,{avatarId:peerAvatar.id,sender:peer.id});
  seed.set(source,{token:'expired'});
  seed.set(device,{createdAt:123});
  seed.set(thirdPartySource,{token:sharedLink.id});
  seed.set(sharedDevice,{createdAt:123});
  seed.set(sharedLink,{avatarId:id,sender:peer.id});
  seed.set(grant,{userId:uid,credits:1000,email:'recipient@example.invalid',reason:'private'});
  seed.set(bill,{type:'credit_gift',credits:1000,userId:uid,reason:'private'});
  seed.set(service,{avatarId:id,state:'ready',credits:4,transactionId:'debit',ticketHash:'private',
    recordingKey:'data',answerUpload:'private',voiceConsent:{version:'v1',acceptedAt:1,samplePath:'private'}});
  seed.set(free,{avatarId:id,state:'ready',credits:0,recordingKey:'data'});
  seed.set(debit,{...spent,metadata:{prompt:'private'}});
  seed.set(training,{used:true});
  seed.set(pendingVoice,{used:true,retiredVoices:['pending']});
  seed.set(rights,{target:path,rightsReceipt:rights.id,rightsUid:uid,rightsMode:'free',url:'private'});
  seed.set(music,{target:path,receiptId:music.id,uid,sourcePath:'private'});
  seed.set(draft,{uid,items:['private']});
  for(const row of privateRows)seed.set(row,{data:'private'});
  await seed.commit();
  await closed.set({erasePersonalData:true,phase:'done',completedAt:admin.firestore.FieldValue.serverTimestamp()});
  const adminUser=await app.auth().createUser({uid:randomUUID()});
  await app.auth().setCustomUserClaims(adminUser.uid,{isAdmin:true});
  const repair=(confirmedUid)=>manageAccountErasure.run({auth:{uid:adminUser.uid},data:{action:'repair',uid,confirmedUid}});
  await assert.rejects(repair(uid),{code:'permission-denied'});
  t.mock.method(require('../lib/campaignCatalog'),'campaignRole',async id=>id===adminUser.uid?'principal':'none');
  await assert.rejects(repair(peer.id),{code:'failed-precondition'});
  assert.equal((await profile.get()).get('credits'),996);
  assert.deepEqual(await repair(uid),{state:'done'});
  assert.deepEqual(await repair(uid),{state:'done'});
  await projectArtistFavorites(peer.id,[id]);
  for(const row of await db.getAll(profile,rights,music,giftOnly,source,device,thirdPartySource,sharedLink,sharedDevice,favoriteState,
    draft,training,free,...privateRows))assert.equal(row.exists,false,row.ref.path);
  assert.equal((await peer.get()).get('displayName'),'Peer');
  assert.equal((await untouched.get()).get('token'),otherLink.id);
  assert.equal((await otherDevice.get()).get('createdAt'),456);
  assert.equal((await otherLink.get()).get('avatarId'),peerAvatar.id);
  assert.deepEqual((await avatar.get()).data(),{deletionReceipt:ownReceipt});
  assert.equal((await closed.get()).get('phase'),'done');
  assert.equal((await grant.get()).get('email'),undefined);
  assert.equal((await grant.get()).get('credits'),1000);
  assert.deepEqual((await bill.get()).data(),{type:'credit_gift',credits:1000,userId:uid});
  assert.deepEqual((await debit.get()).data(),spent);
  assert.deepEqual((await service.get()).data(),{avatarId:id,state:'ready',credits:4,
    transactionId:'debit',voiceConsent:{version:'v1',acceptedAt:1}});
  assert.deepEqual((await pendingVoice.get()).get('retiredVoices'),['pending']);
  await pendingVoice.update({retiredVoices:[]});
  await retireAvatarVoices.run({data:{after:await pendingVoice.get()}});
  assert.equal((await pendingVoice.get()).exists,false);
  await assert.rejects(prepareOwnerAvatarList.run({auth:{uid}}),{code:'permission-denied'});
  await syncOwnerListRow(avatar,[uid]);
  assert.equal((await projection.get()).exists,false);
  await assert.rejects(syncGhostWallet(uid),{code:'permission-denied'});
  await assert.rejects(db.runTransaction(tx=>prepareGhostEntry(tx,uid,'late',5,'share',{avatarId:id})),{code:'permission-denied'});
});

test('confirmed profile deletion removes reconciled complimentary Dev previews and never loses a paid receipt',async t=>{
  assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
  const app=admin.initializeApp({projectId,storageBucket:projectId+'.appspot.com'});
  t.after(()=>app.delete());
  const db=app.firestore();
  const {prepareAccountDeletion}=require('../lib/avatarDeletion');
  const {processAccountErasure,onHauauAccountDeleted}=require('../lib/accountErasure');
  const {grantCreditGift}=require('../lib/creditGifts');
  const {PineconeService}=require('../lib/pinecone_service');
  const {Pinecone}=require('@pinecone-database/pinecone');
  process.env.PINECONE_API_KEY='local-emulator-test';
  const active=process.env.PINECONE_INDEX||'avatars-index';
  t.mock.method(Pinecone.prototype,'listIndexes',async()=>({indexes:[{name:active}]}));
  t.mock.method(Pinecone.prototype,'index',()=>({
    describeIndexStats:async()=>({namespaces:{}}),namespace:()=>({deleteAll:async()=>{},deleteMany:async()=>{}}),
  }));
  t.mock.method(PineconeService.prototype,'deleteAccountImports',async()=>{});
  let project='hauau-dev';
  t.mock.method(require('../lib/config'),'activeProjectId',()=>project);
  for(const scenario of ['gift','invoice','giftInvoice','production','unmatched']) {
    project=scenario==='production'?'hauau-prod':'hauau-dev';
    const user=db.collection('users').doc(),uid=user.id,avatar=db.collection('avatars').doc();
    const email=uid+'@example.invalid',job=db.doc('accountErasures/'+uid);
    const grant=db.collection('adminCreditGifts').doc(randomUUID()),premium=grant.parent.doc(randomUUID());
    const bill=user.collection('transactions').doc('gift_'+grant.id);
    const requests=db.doc('avatarTrainingPayments/'+uid).collection('requests');
    const seed=db.batch();
    seed.set(avatar,{deletionReceipt:mediaKey([uid,avatar.id])});
    seed.set(user,{email,credits:996,creditsSpent:4,creditsPurchased:0,creditsEarned:0,redeemableCredits:0,walletVersion:2});
    seed.set(grant,{credits:1000,email,userId:uid,...(scenario==='giftInvoice'&&{invoiceNumber:'preserve'})});
    seed.set(premium,{action:'premium',credits:0,email,userId:uid,days:2});
    seed.set(db.doc('ownerStorage/'+uid),{plan:'month',giftUntil:12,paidUntil:12,billingUntil:0});
    const entry={userId:uid,creditUnit:'cent',status:'completed'};
    seed.set(bill,{...entry,type:'credit_gift',credits:1000});
    for(let i=0;i<2;i++){
      const debit=bill.parent.doc(),preview=requests.doc();
      const fields={service:'voiceClonePreview',avatarId:avatar.id,credits:2,creditUnit:'cent'};
      seed.set(preview,{...fields,state:'ready',transactionId:scenario==='unmatched'?'different':debit.id,recordingKey:'private'});
      seed.set(debit,{...entry,...fields,earnedUsed:0,type:'service_spent',generationRequestId:preview.id,
        metadata:{reason:'private'},...(scenario==='invoice'&&{invoiceBasis:{number:'preserve'}})});
    }
    await seed.commit();
    if(scenario==='gift'){
      await app.auth().createUser({uid,email});
      await prepareAccountDeletion.run({auth:{uid,token:{email,firebase:{sign_in_provider:'password'}}},
        data:{uid,erasePersonalData:true}});
      await app.auth().deleteUser(uid);
      await onHauauAccountDeleted.run({uid,email,providerData:[]},{timestamp:new Date().toISOString()});
      for(let i=0;i<40;i++) {
        const snapshot=await job.get();
        if(snapshot.get('phase')==='done')break;
        await processAccountErasure.run({params:{uid},data:{after:snapshot}});
      }
      assert.equal((await job.get()).get('phase'),'done');
      assert.equal((await user.get()).exists,false);
      assert.equal((await bill.parent.get()).size,0);
      assert.equal((await requests.get()).size,0);
      for(const row of await db.getAll(grant,premium))assert.deepEqual(row.data(),{retired:true});
      await assert.rejects(grantCreditGift(db,{},'admin',{id:grant.id,email,credits:1000}),{code:'already-exists'});
      await reconcileErasedAccount(uid);
      assert.equal((await bill.parent.get()).size,0);
    }else{
      await job.set({phase:'profile',erasePersonalData:true});
      await erasePrivateAccountData(user);
      assert.equal((await bill.parent.get()).size,3);
      assert.equal((await requests.get()).size,2);
      assert.equal((await grant.get()).get('email'),undefined);
      if(scenario==='invoice')assert.equal((await bill.parent.where('invoiceBasis.number','==','preserve').get()).size,2);
      if(scenario==='giftInvoice')assert.equal((await grant.get()).get('invoiceNumber'),'preserve');
    }
  }
});

test('refuse repair of active, unconfirmed, reused or principal identities and protect a paid settlement',async t=>{
  const app=admin.initializeApp({projectId});
  t.after(()=>app.delete());
  const db=app.firestore(),uid=randomUUID(),profile=db.doc('users/'+uid),job=db.doc('accountErasures/'+uid);
  const principal=db.doc('campaignSettings/principal');
  const previous=await principal.get();
  const card=profile.collection('profile').doc('global');
  await card.set({partnerName:'private'});
  await job.set({phase:'done',completedAt:admin.firestore.FieldValue.serverTimestamp()});
  await assert.rejects(reconcileErasedAccount(uid),/Not a completed/);
  await job.update({erasePersonalData:true});
  await app.auth().createUser({uid});
  await assert.rejects(reconcileErasedAccount(uid),/still active/);
  await app.auth().deleteUser(uid);
  try{
    await principal.set({uid});
    await assert.rejects(reconcileErasedAccount(uid),/Not a completed/);
  } finally {
    if(previous.exists)await principal.set(previous.data());else await principal.delete();
  }
  await profile.set({email:'reused@example.invalid'});
  await assert.rejects(reconcileErasedAccount(uid),/Not a completed/);
  assert.ok((await card.get()).exists);
  const seller=db.collection('users').doc(),sale=seller.collection('sales').doc();
  const usage=db.doc('ownerStorage/'+seller.id);
  await seller.set({displayName:'private',credits:0,walletVersion:2});
  await usage.set({subscriptionId:'paid',plan:'year',paidUntil:12,bytes:9,publicationEpoch:2});
  await sale.set({amount:100,invoice:'preserve'});
  await db.doc('accountErasures/'+seller.id).set({phase:'profile',erasePersonalData:true});
  await erasePrivateAccountData(seller);
  assert.deepEqual((await seller.get()).data(),{credits:0,walletVersion:2});
  assert.deepEqual((await usage.get()).data(),{subscriptionId:'paid',plan:'year',paidUntil:12});
  assert.deepEqual((await sale.get()).data(),{amount:100,invoice:'preserve'});
});

test('only an outstanding legacy ad refund needs the gift-funded wallet until settlement',async t=>{
  const app=admin.initializeApp({projectId});
  t.after(()=>app.delete());
  const {minimizeBillingProfile}=require('../lib/accountPrivacy');
  const {closeTimelineAds}=require('../lib/timelineAds');
  const db=app.firestore(),owner=db.collection('users').doc(),peer=owner.parent.doc();
  const ad=db.collection('timelineAds').doc();
  const wallet={credits:0,creditsSpent:100,walletVersion:2};
  const seed=db.batch();
  for(const user of [owner,peer])seed.set(user,{...wallet,displayName:'private'});
  seed.set(ad,{owner:owner.id,reserved:100,spent:20,closeAt:Date.now()+60000});
  for(const fields of [{spent:100},{spent:20,returned:80},{packageSize:1000}]) {
    seed.set(ad.parent.doc(),{owner:peer.id,reserved:100,...fields});
  }
  await seed.commit();
  await minimizeBillingProfile(peer);
  assert.equal((await peer.get()).exists,false);
  const job=db.doc('accountErasures/'+owner.id);
  await job.set({phase:'profile',erasePersonalData:true});
  await erasePrivateAccountData(owner);
  assert.deepEqual((await owner.get()).data(),wallet);
  await job.update({phase:'done',completedAt:admin.firestore.FieldValue.serverTimestamp()});
  await ad.update({closeAt:Date.now()-1});
  await closeTimelineAds.run({});
  const refund=owner.collection('transactions').doc('timeline_ad_return_'+ad.id);
  const [closed,receipt,profile]=await db.getAll(ad,refund,owner);
  assert.equal(closed.get('returned'),80);
  assert.equal(receipt.get('returnedCents'),80);
  assert.equal(receipt.get('credits'),80);
  assert.equal(profile.exists,false,'the refund must remove the retired wallet without a second cleanup');
  assert.ok(receipt.updateTime.isEqual(closed.updateTime));
  await closeTimelineAds.run({});
  assert.equal((await owner.get()).exists,false);
  assert.ok((await refund.get()).updateTime.isEqual(receipt.updateTime));
});

test('legacy ad refunds keep the wallet through the penultimate return, even while profile cleanup finishes',async t=>{
  const app=admin.initializeApp({projectId});
  t.after(()=>app.delete());
  const {closeTimelineAds}=require('../lib/timelineAds');
  const db=app.firestore(),user=db.collection('users').doc(),ads=db.collection('timelineAds');
  const first=ads.doc(),last=ads.doc(),job=db.doc('accountErasures/'+user.id);
  const seed=db.batch(),future=Date.now()+60000;
  seed.set(user,{walletVersion:2,credits:0,creditsSpent:200,displayName:'retiring'});
  seed.set(job,{phase:'profile',erasePersonalData:true});
  seed.set(first,{owner:user.id,reserved:100,spent:20,returned:10,closeAt:future});
  seed.set(last,{owner:user.id,reserved:100,spent:60,closeAt:future});
  seed.set(ads.doc(),{owner:user.id,reserved:100,spent:0,packageSize:1000});
  seed.set(ads.doc(),{owner:user.id,reserved:100,spent:10,returned:90});
  await seed.commit();
  await erasePrivateAccountData(user);
  await first.update({closeAt:Date.now()-1});
  await closeTimelineAds.run({});
  assert.equal((await user.get()).get('credits'),70);
  assert.equal((await user.get()).get('displayName'),undefined);
  assert.equal((await first.get()).get('returned'),80);
  await last.update({closeAt:Date.now()-1});
  await closeTimelineAds.run({});
  assert.equal((await user.get()).exists,false);
  const receipts=await user.collection('transactions').get();
  assert.deepEqual(receipts.docs.map(doc=>doc.get('returnedCents')).sort(),[40,70]);
});

test('simultaneous legacy ad refunds leave exactly one receipt per ad and no retired wallet',async t=>{
  const app=admin.initializeApp({projectId});
  t.after(()=>app.delete());
  const {closeTimelineAds}=require('../lib/timelineAds');
  const db=app.firestore(),user=db.collection('users').doc(),ads=db.collection('timelineAds');
  const seed=db.batch(),items=[ads.doc(),ads.doc()];
  seed.set(user,{walletVersion:2,credits:0,creditsSpent:200});
  seed.set(db.doc('accountErasures/'+user.id),{phase:'done',erasePersonalData:true,
    completedAt:admin.firestore.FieldValue.serverTimestamp()});
  for(const item of items)seed.set(item,{owner:user.id,reserved:100,spent:20,closeAt:Date.now()-1});
  await seed.commit();
  await Promise.all([closeTimelineAds.run({}),closeTimelineAds.run({})]);
  assert.equal((await user.get()).exists,false);
  const receipts=await user.collection('transactions').get();
  assert.equal(receipts.size,2);
  for(const item of items) {
    assert.equal((await item.get()).get('returned'),80);
    assert.equal(receipts.docs.find(row=>row.id==='timeline_ad_return_'+item.id)?.get('credits'),80);
  }
});

test('legacy ad refund never removes a live or reused account, a principal, or a paid wallet',async t=>{
  const app=admin.initializeApp({projectId});
  t.after(()=>app.delete());
  const {closeTimelineAds}=require('../lib/timelineAds');
  const db=app.firestore(),principal=db.doc('campaignSettings/principal'),previous=await principal.get();
  const cases=['active','reused','principal','unconfirmed','newProfile','purchase','sale','earned','debt','frozen','paid',
    'duringErasure','reusedDuringErasure'];
  const wallets=new Map(),seed=db.batch();
  for(const key of cases) {
    const user=db.collection('users').doc(),ad=db.collection('timelineAds').doc();
    const job=db.doc('accountErasures/'+user.id);
    wallets.set(key,{user,ad});
    const wallet={walletVersion:2,credits:0,creditsSpent:100};
    if(key==='debt')wallet.sellerDebtCents=20;
    if(key==='paid')wallet.creditsPurchased=100;
    if(key==='frozen')wallet.creditsFrozen=true;
    if(key==='reused'||key==='reusedDuringErasure')await app.auth().createUser({uid:user.id});
    if(key==='principal')seed.set(principal,{uid:user.id});
    if(key==='purchase')seed.set(user.collection('transactions').doc(),{type:'credit_purchase'});
    if(key==='sale')seed.set(user.collection('sales').doc(),{invoice:'keep'});
    if(key==='duringErasure'||key==='reusedDuringErasure')seed.set(job,{phase:'avatars',erasePersonalData:true});
    else if(key!=='active')seed.set(job,{phase:'done',erasePersonalData:key!=='unconfirmed',
      completedAt:admin.firestore.FieldValue.serverTimestamp()});
    if(key!=='newProfile')seed.set(user,wallet);
    seed.set(ad,{owner:user.id,reserved:100,spent:20,reservedEarned:['earned','debt'].includes(key)?30:0,
      closeAt:Date.now()-1});
  }
  // A full first page of unresolved owners must not block valid refunds.
  const conflicts=Array.from({length:40},()=>db.collection('timelineAds').doc());
  const early=Date.now()-60000,missing=db.collection('users').doc();
  for(const [index,ad] of conflicts.entries()){
    const owner=index===0?missing.id:wallets.get('newProfile').user.id;
    seed.set(ad,{owner,reserved:100,spent:20,closeAt:early});
  }
  try{
    await seed.commit();
    await wallets.get('newProfile').user.set({credits:0,walletVersion:2,creditsSpent:100});
    await closeTimelineAds.run({});
    assert.ok((await db.getAll(...conflicts)).every(row=>row.get('closeAt')===early && row.get('returned')===undefined));
    assert.equal((await missing.get()).exists,false);
    for(const [key,{user,ad}] of wallets){
      const [current,receipt]=await db.getAll(user,user.collection('transactions').doc('timeline_ad_return_'+ad.id));
      if(key==='reused'||key==='newProfile'||key==='reusedDuringErasure'){
        assert.equal(current.get('credits'),0,key);
        assert.equal(receipt.exists,false,key);
        assert.equal((await ad.get()).get('returned'),undefined,key);
        assert.ok((await ad.get()).get('closeAt')<=Date.now());
        continue;
      }
      assert.equal(current.get('credits'),key==='debt'?60:80,key);
      assert.equal(receipt.get('returnedCents'),80,key);
      if(key==='earned'||key==='debt')assert.equal(current.get('redeemableCredits'),key==='debt'?10:30);
    }
    const {user,ad}=wallets.get('duringErasure');
    await db.doc('accountErasures/'+user.id).update({phase:'profile'});
    await erasePrivateAccountData(user);
    assert.equal((await user.get()).exists,false);
    assert.equal((await user.collection('transactions').doc('timeline_ad_return_'+ad.id).get()).get('returnedCents'),80);
    assert.equal((await wallets.get('sale').user.collection('sales').get()).size,1);
  }finally{
    const reset=db.batch();
    for(const ad of conflicts)reset.delete(ad);
    if(previous.exists)reset.set(principal,previous.data());else reset.delete(principal);
    await reset.commit();
  }
});

test('a failed refund check rolls back both the receipt and wallet removal and the retry settles once',async t=>{
  const app=admin.initializeApp({projectId});
  t.after(()=>app.delete());
  const {closeTimelineAds}=require('../lib/timelineAds');
  const db=app.firestore(),user=db.collection('users').doc(),ad=db.collection('timelineAds').doc();
  const receipt=user.collection('transactions').doc('timeline_ad_return_'+ad.id);
  await user.set({walletVersion:2,credits:0,creditsSpent:100});
  await db.doc('accountErasures/'+user.id).set({phase:'done',erasePersonalData:true,
    completedAt:admin.firestore.FieldValue.serverTimestamp()});
  await ad.set({owner:user.id,reserved:100,spent:20,closeAt:Date.now()-1});
  const outage=t.mock.method(app.auth(),'getUser',async uid=>{
    if(uid!==user.id)return {uid};
    throw Error('auth unavailable');
  });
  await assert.rejects(closeTimelineAds.run({}),/auth unavailable/);
  outage.mock.restore();
  assert.equal((await user.get()).get('credits'),0);
  assert.equal((await receipt.get()).exists,false);
  assert.equal((await ad.get()).get('returned'),undefined);
  await closeTimelineAds.run({});
  await closeTimelineAds.run({});
  assert.equal((await user.get()).exists,false);
  assert.equal((await receipt.get()).get('returnedCents'),80);
  assert.equal((await ad.get()).get('returned'),80);
});
