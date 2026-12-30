const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {createMockUserToken}=require('@firebase/util');
const admin=require('firebase-admin');
const local=process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_STORAGE_EMULATOR_HOST;

test('account erasure revokes live permits, including finalized jobs and historical profiles',
  {skip:!local},async t=>{
    for(const key of ['FIRESTORE_EMULATOR_HOST','FIREBASE_STORAGE_EMULATOR_HOST']) {
      assert.match(process.env[key],/^127\.0\.0\.1:\d+$/);
    }
    const projectId=process.env.GCLOUD_PROJECT;
    assert.match(projectId,/^demo-[a-z0-9-]+$/);
    const app=admin.initializeApp({projectId,storageBucket:projectId+'.appspot.com'});
    t.after(()=>app.delete());
    const {manageAccountErasure,onHauauAccountDeleted,processAccountErasure}=require('../lib/accountErasure');
    const {reserveOwnerStorage,ownerObjectFinalized}=require('../lib/ownerStorage');
    const db=app.firestore(),bucket=app.storage().bucket(),user=db.collection('users').doc(),uid=user.id;
    const other=db.collection('users').doc().id;
    const root=db.collection('avatars').doc(),legacy=user.collection('avatars').doc();
    const store=db.doc('ownerStorage/'+uid),jobs=store.collection('reservations');
    await store.set({initialized:true});
    await root.set({id:root.id,userId:uid});
    await legacy.set({id:legacy.id,userId:uid});
    const data='abcd',size=data.length,contentMd5=createHash('md5').update(data).digest('base64');
    async function reserve(path,params={}) {
      const {key,token}=await reserveOwnerStorage.run({auth:{uid},data:{path,size,...params}});
      return {storageKey:key,storageToken:token,storageOwner:uid};
    }
    async function upload(name,metadata={},as=uid) {
      const boundary='upload-erasure';
      const info=JSON.stringify({name,contentType:'image/jpeg',metadata});
      const body='--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+info+
        '\r\n--'+boundary+'\r\nContent-Type: image/jpeg\r\n\r\n'+data+'\r\n--'+boundary+'--\r\n';
      const token=createMockUserToken({sub:as},projectId);
      const url='http://'+process.env.FIREBASE_STORAGE_EMULATOR_HOST+'/v0/b/'+bucket.name+'/o?name='+encodeURIComponent(name);
      const result=await fetch(url,{method:'POST',headers:{authorization:'Firebase '+token,
        'x-goog-upload-protocol':'multipart','content-type':'multipart/related; boundary='+boundary},body});
      return result.status;
    }
    const file=root.path+'/images/normal.jpg',plain=await reserve(file);
    const old='avatars/'+legacy.id+'/images/old.jpg',oldPermit=await reserve(old);
    const chat='chats/'+legacy.id+'/files/past.jpg';
    const gallery=db.collection('avatars').doc(legacy.id).collection('galleryUploads').doc();
    const original='avatars/'+legacy.id+'/images/original.jpg';
    await gallery.set({ownerUid:uid,type:'image',state:'pending',storagePath:original,byteLength:size,contentMd5});
    const photo={...await reserve(original,{mediaId:gallery.id}),mediaId:gallery.id,type:'image',ownerUid:uid};
    const revision=root.collection('mediaRevisionJobs').doc();
    const paths=['crop','thumb'].map(name=>root.path+'/images/'+name+'.jpg');
    await revision.set({ownerUid:uid,state:'pending',paths,expiresAt:new Date(Date.now()+86400000)});
    const edit=await Promise.all(paths.map(async path=>({...await reserve(path,{revision:revision.id}),mediaRevision:revision.id})));
    const otherJob=root.collection('mediaRevisionJobs').doc();
    await otherJob.set({ownerUid:other,state:'pending',storagePermits:{unrelated:true}});
    const mismatched=user.collection('avatars').doc();
    await mismatched.set({userId:uid,id:legacy.id});
    await assert.rejects(reserve('avatars/'+mismatched.id+'/images/old.jpg'),{code:'permission-denied'});
    assert.equal(await upload(chat),200);
    assert.equal(await upload(old,oldPermit),200);
    assert.equal(await upload(file,plain,other),403);
    await root.update({userId:other});
    assert.equal(await upload(file,plain),403);
    assert.equal(await upload(paths[0],edit[0]),403);
    await root.update({userId:uid});
    assert.equal(await upload(file,plain),200);
    assert.equal(await upload(original,photo),200);
    assert.equal(await upload(paths[0],edit[0]),200);
    // Both job types can outlive the corresponding quota hold. Remove the
    // original so that the repeated gallery request exercises the create rule.
    for(const [name,metadata] of [[original,photo],[paths[0],edit[0]]]) {
      const [m]=await bucket.file(name).getMetadata();
      await ownerObjectFinalized.run({data:{bucket:bucket.name,name,generation:m.generation,size,metadata}});
      assert.equal((await jobs.doc(metadata.storageKey).get()).exists,false);
    }
    await bucket.file(original).delete();
    const signal=()=>onHauauAccountDeleted.run({uid,email:'test@example.invalid',providerData:[]},{});
    await signal();
    const marker=await db.doc('accountErasures/'+uid).get();
    assert.equal(marker.get('uploadsRevoked'),true);
    for(const row of await db.getAll(legacy,gallery,revision,jobs.doc(plain.storageKey),jobs.doc(oldPermit.storageKey))) {
      assert.ok(row.updateTime.isEqual(marker.updateTime),row.ref.path);
    }
    await signal();
    assert.equal((await gallery.get()).get('storagePermit'),undefined);
    assert.equal((await revision.get()).get('storagePermits'),undefined);
    assert.equal((await revision.get()).get('state'),'pending');
    assert.equal((await otherJob.get()).get('storagePermits.unrelated'),true);
    assert.equal((await mismatched.get()).get('deleting'),undefined);
    assert.equal(await upload(chat),403);
    assert.equal(await upload(file,plain),403);
    assert.equal(await upload(old,oldPermit),403);
    assert.equal(await upload(original,photo),403);
    assert.equal(await upload(paths[0],edit[0]),403);
    assert.equal(await upload(paths[1],edit[1]),403);
    assert.equal(await upload('analytics/'+uid+'/report.jpg'),403);
    await assert.rejects(reserve(file),{code:'permission-denied'});
    await assert.rejects(reserve(original,{mediaId:gallery.id}),{code:'permission-denied'});
    await assert.rejects(reserve(paths[0],{revision:revision.id}),{code:'permission-denied'});

    // A cached admin session must lose access when its own erasure starts.
    t.mock.method(admin.auth(),'getUser',async uid=>({uid,customClaims:{isAdmin:true}}));
    const status=actor=>manageAccountErasure.run({auth:{uid:actor},data:{action:'status',uid}});
    assert.equal((await status(other)).state,'pending');
    await assert.rejects(status(uid),{code:'permission-denied'});

    // An earlier release may have reached a later step before the change.
    const queued=db.doc('accountErasures/'+other),seed=db.batch();
    const landing=db.collection('ownerCampaigns').doc(),foreign=db.collection('ownerCampaigns').doc();
    const cached=landing.collection('landingTranslations').doc('de'),nested=cached.collection('legacy').doc('copy');
    const consent=landing.collection('consents').doc(other),kept=foreign.collection('landingTranslations').doc('de');
    const signalRef=db.doc('creatorLandingStatus/'+landing.id);
    seed.create(landing,{creator:other,pageKind:'creator',published:true,publishedRevision:12});
    seed.create(foreign,{creator:uid,pageKind:'creator',published:true,publishedRevision:9});
    for(const ref of [cached,nested,kept,consent])seed.create(ref,{text:'fixture'});
    const holds=db.doc('ownerStorage/'+other).collection('reservations');
    const deadline=new Date(Date.now()+3600000);
    for(let i=0;i<101;i++)seed.set(holds.doc(),{ownerUid:other,writeUntil:deadline});
    seed.create(queued,{phase:'feeds',step:4,avatar:root.id});
    await seed.commit();
    const event={params:{uid:other},data:{after:await queued.get()}};
    const removeTree=db.recursiveDelete.bind(db);
    const interrupted=t.mock.method(db,'recursiveDelete',async ref=>{
      if(ref.path===cached.parent.path)throw Error('interrupted translation cleanup');
      return removeTree(ref);
    });
    await assert.rejects(processAccountErasure.run(event),/interrupted translation cleanup/);
    interrupted.mock.restore();
    assert.deepEqual((await landing.get()).data(),{published:false,status:'removed'});
    assert.deepEqual((await signalRef.get()).data(),{state:'deleted',revision:13});
    assert.equal((await queued.get()).get('step'),4);
    await processAccountErasure.run(event);
    await processAccountErasure.run(event);
    assert.deepEqual((await db.getAll(cached,nested,kept,consent)).map(row=>row.exists),[false,false,true,true]);
    assert.equal((await queued.collection('retiredLandingPages').get()).empty,true);
    assert.deepEqual((await signalRef.get()).data(),{state:'deleted',revision:13});
    assert.equal((await queued.get()).get('step'),5);
    assert.equal((await holds.where('writeUntil','>',new Date()).get()).size,0);
    assert.equal((await otherJob.get()).get('storagePermits'),undefined);

    // The final phase is retryable. Never drop quota holds before Storage
    // cleanup, or remove another account's records or billing information.
    const {PineconeService}=require('../lib/pinecone_service');
    process.env.PINECONE_API_KEY='local-fixture';
    t.mock.method(PineconeService.prototype,'deleteAccountImports',async id=>assert.equal(id,other));
    const usage=db.doc('ownerStorage/'+other);
    await usage.set({plan:'year',paidUntil:123});
    const accountHolds=(await jobs.get()).size;
    assert.ok(accountHolds>0);
    await queued.set({phase:'profile',step:6,uploadsRevoked:true});
    const application=db.doc('campaignApplications/'+other),pool=db.doc('campaignCandidatePool/'+other);
    const bookmark=db.doc('campaignBookmarks/'+uid+'/media/'+other),unrelated=db.doc('other/'+uid+'/media/'+other);
    const item={ownerId:other,name:'Pending selection'};
    await Promise.all([application.set({uid:other,item}),pool.set({item}),bookmark.set({item}),unrelated.set({item})]);
    const finalEvent={params:{uid:other},data:{after:await queued.get()}};
    const cleanup=t.mock.method(Object.getPrototypeOf(bucket),'deleteFiles',async()=>{throw Error('interrupted');});
    await assert.rejects(processAccountErasure.run(finalEvent),/interrupted/);
    assert.equal((await holds.get()).size,101);
    assert.equal((await queued.get()).get('phase'),'profile');
    cleanup.mock.restore();
    await processAccountErasure.run(finalEvent);
    await processAccountErasure.run(finalEvent);
    assert.equal((await queued.get()).get('phase'),'done');
    assert.deepEqual((await db.getAll(application,pool,bookmark,unrelated)).map(row=>row.exists),[false,false,false,true]);
    assert.equal((await holds.get()).size,0);
    assert.equal((await jobs.get()).size,accountHolds);
    assert.deepEqual((await usage.get()).data(),{plan:'year',paidUntil:123});
    await assert.rejects(reserveOwnerStorage.run({auth:{uid:other},
      data:{path:'users/'+other+'/uploads/audio/after.mp3',size}}),{code:'permission-denied'});
    assert.equal((await holds.get()).size,0);
    assert.deepEqual((await usage.get()).data(),{plan:'year',paidUntil:123});
  });

test('confirmed self-erasure rejects late private files and inventory replays while keeping other buyers',
  {skip:!local},async t=>{
    for (const key of ['FIRESTORE_EMULATOR_HOST','FIREBASE_STORAGE_EMULATOR_HOST']) {
      assert.match(process.env[key],/^127\.0\.0\.1:\d+$/);
    }
    const projectId=process.env.GCLOUD_PROJECT;
    assert.match(projectId,/^demo-[a-z0-9-]+$/);
    const app=admin.initializeApp({projectId,storageBucket:projectId+'.appspot.com'});
    t.after(()=>app.delete());
    const {eraseOwnerStorageInventory,ownerObjectFinalized,ownerObjectDeleted,storageUsage}=require('../lib/ownerStorage');
    const {registerLibraryOriginal,libraryRef}=require('../lib/libraryDelivery');
    const {mediaKey}=require('../lib/mediaPricing');
    const db=app.firestore(),bucket=app.storage().bucket(),uid=db.collection('users').doc().id;
    const other=db.collection('users').doc().id,usage=db.doc('ownerStorage/'+uid);
    const job=db.doc('accountErasures/'+uid),inventory=db.collection('ownerStorageObjects');
    const avatar=db.collection('avatars').doc(),source='users/'+uid+'/uploads/shared.jpg';
    const object=inventory.doc(createHash('sha256').update(source).digest('hex'));
    const pending=db.collection('pendingProfileUploads').where('path','==','users/'+uid+'/images/profileImage/profile_'+uid+'.jpg');
    async function late(name,metadata={}) {
      const file=bucket.file(name);
      await file.save('sample',{metadata:{metadata}});
      const [meta]=await file.getMetadata();
      const event={data:{bucket:bucket.name,name,generation:meta.generation,size:meta.size,metadata}};
      return {event,file,meta};
    }
    await db.doc('creditPackageOrders/'+uid).set({erasePersonalData:true,deletionUntil:Date.now()+60000});
    const original=await late(source);
    await ownerObjectFinalized.run(original.event);
    await eraseOwnerStorageInventory(uid);
    assert.equal((await object.get()).get('uid'),uid);
    assert.equal((await original.file.exists())[0],true);
    const seed=db.batch(),otherItem=inventory.doc();
    seed.set(usage,{initialized:true,bytes:6,reservationRevision:3,plan:'year',paidUntil:123});
    seed.set(otherItem,{uid:other,bytes:7});
    for (let i=0;i<100;i++) seed.set(inventory.doc(),{uid,deleted:true,generation:'9'});
    seed.set(job,{phase:'avatars',erasePersonalData:true});
    await seed.commit();
    await ownerObjectFinalized.run(original.event);
    assert.equal((await original.file.exists())[0],true,'seller still needs the file during purchase protection');
    await avatar.set({deletionReceipt:mediaKey([uid,avatar.id])});
    const avatarCopy=await late(avatar.path+'/images/old.jpg',{storageOwner:uid});
    await ownerObjectFinalized.run(avatarCopy.event);
    assert.equal((await avatarCopy.file.exists())[0],false);
    await job.update({phase:'profile'});
    await eraseOwnerStorageInventory(uid);
    await job.update({phase:'done'});
    const photo=await late('users/'+uid+'/images/profileImage/profile_'+uid+'.jpg',{profileUpload:'pending-v1'});
    const moment=await late('users/'+uid+'/moments/'+avatar.id+'/copy.jpg');
    await assert.rejects(registerLibraryOriginal(uid,'copy',moment.file.name,moment.meta,'photo','checkout_original'),
      /Account unavailable/);
    assert.equal((await libraryRef(uid,'copy').get()).exists,false);
    const retained=await late('users/'+other+'/moments/'+avatar.id+'/copy.jpg',{storageOwner:uid});
    await ownerObjectFinalized.run(retained.event);
    assert.equal((await retained.file.exists())[0],true);
    for (const {file,event} of [original,photo,moment,await late('analytics/'+uid+'/late.jpg')]) {
      await ownerObjectFinalized.run(event);
      await ownerObjectDeleted.run(event);
      await ownerObjectFinalized.run(event);
      assert.equal((await file.exists())[0],false);
    }
    assert.equal((await pending.get()).empty,true);
    assert.equal((await inventory.where('uid','==',uid).get()).empty,true);
    assert.equal((await otherItem.get()).get('bytes'),7);
    assert.deepEqual((await storageUsage(uid)).data(),{plan:'year',paidUntil:123});
  });
