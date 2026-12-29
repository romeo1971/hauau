const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
const admin=require('firebase-admin');
const {CRC32C}=require('@google-cloud/storage');
const {queueCartConfirmation,deliverConfirmation,purchaseContract,confirmedOrderAddress}=require('../lib/purchaseConfirmation');
const {campaignFile}=require('../lib/campaignDownloads');
const {registerLibraryOriginal,resolveLibraryFile}=require('../lib/libraryDelivery');
const local=process.env.FIRESTORE_EMULATOR_HOST&&process.env.FIREBASE_AUTH_EMULATOR_HOST&&process.env.FIREBASE_STORAGE_EMULATOR_HOST;

test('one transactional email per order, frozen recipient, retried transport, and receipts for complete original deliveries', {skip:!local},async t=>{
  for(const key of ['FIRESTORE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST','FIREBASE_STORAGE_EMULATOR_HOST'])
    assert.match(process.env[key],/^(localhost|127\.0\.0\.1):\d+$/);
  const app=admin.initializeApp({projectId:'demo-media-actions',storageBucket:'demo-media-actions.appspot.com'});
  t.after(()=>app.delete());
  const db=admin.firestore(),buyer=randomUUID(),email=buyer+'@example.invalid';
  await admin.auth().createUser({uid:buyer,email,emailVerified:true});
  const paidAt=Date.now(),time=admin.firestore.Timestamp.fromMillis(paidAt-5000);
  assert.equal(confirmedOrderAddress({email,email_verified:false}),undefined);
  const contractSnapshot=purchaseContract(confirmedOrderAddress({email,email_verified:true}));
  const cart={uid:buyer,contractSnapshot,basketId:'combined',platformPrice:{},method:'stripe',currency:'eur',total:238,
    lines:['Label A','Label B'].map((name,i)=>({sellerId:String(i),mediaName:'Titel '+(i+1),unit:119,
      consent:{text:'Ich bestätige die sofortige Bereitstellung.',acceptedAt:time,seller:{name,street:i+' Teststraße'}}}))};
  async function queue(data,guestEmail){
    const ref=db.collection('campaignMediaOrders').doc();
    await db.runTransaction(async tx=>{tx.create(ref,{state:'paid'});queueCartConfirmation(tx,ref,data,paidAt,guestEmail);});
    return db.collection('purchaseConfirmationMail').doc(createHash('sha256').update(ref.path).digest('hex'));
  }
  const sent=new Map(),calls=[];
  let loseResponse=true;
  const transport={from:'beleg@example.invalid',async send(id,body){
    calls.push(id);
    if(sent.has(id))assert.deepEqual(sent.get(id),body);
    else sent.set(id,body);
    if(loseResponse){loseResponse=false;throw Error('Connection interrupted after provider accepted the email');}
    return 'provider_receipt_'+id;
  }};
  const job=await queue(cart,'another@example.invalid');
  await admin.auth().updateUser(buyer,{email:randomUUID()+'@example.invalid',emailVerified:true});
  await Promise.all([deliverConfirmation(job,transport),deliverConfirmation(job,transport)]);
  assert.equal(sent.size,1);assert.equal(calls.length,1);
  const first=sent.get(job.id);
  assert.equal(first.to,email);
  for(const value of ['Label A','Titel 1','Label B','Titel 2','2,38','Bestellzeitpunkt','Ich bestätige',contractSnapshot.terms,'Muster für eine freiwillige Widerrufserklärung'])assert.ok(first.text.includes(value));
  await admin.auth().updateUser(buyer,{email:randomUUID()+'@example.invalid',emailVerified:true});
  await job.update({nextAttemptAt:0});
  await deliverConfirmation(job,transport);await deliverConfirmation(job,transport);
  assert.equal(sent.size,1);assert.equal(calls.length,2);
  assert.equal((await job.get()).get('state'),'accepted');
  const guest=await queue({...cart,uid:null},'checkout@example.invalid');
  await deliverConfirmation(guest,transport);assert.equal(sent.get(guest.id).to,'checkout@example.invalid');
  const cardAddress=await queue({...cart,contractSnapshot:purchaseContract()},'card-buyer@example.invalid');
  await deliverConfirmation(cardAddress,transport);assert.equal(sent.get(cardAddress.id).to,'card-buyer@example.invalid');
  const uncertain=await queue(cart);await uncertain.update({firstDispatchAt:paidAt-86400000});
  const missing=await queue({...cart,uid:null,contractSnapshot:purchaseContract()});
  await deliverConfirmation(missing,transport);
  assert.equal((await missing.get()).get('state'),'pending');
  await missing.update({preparationStartedAt:paidAt-86400000,nextAttemptAt:0});
  await deliverConfirmation(missing,transport);
  assert.equal((await missing.get()).get('reason'),'preparation_failed');
  assert.equal((await missing.get()).get('nextAttemptAt'),undefined);
  assert.equal(sent.has(missing.id),false);
  await deliverConfirmation(uncertain,transport);assert.equal((await uncertain.get()).get('state'),'review');assert.equal(sent.has(uncertain.id),false);
  const unpaid=await queue({...cart,total:0});assert.equal((await unpaid.get()).exists,false);
  const simulated=await queue(cart);await deliverConfirmation(simulated);
  assert.equal((await simulated.get()).get('state'),'simulated');

  const file=admin.storage().bucket().file('users/'+buyer+'/moments/artist/original');
  const bytes=Buffer.alloc(1024*1024+15,42);
  await file.save(bytes,{contentType:'audio/wav'});
  const [meta]=await file.getMetadata(),momentId=randomUUID();
  const receipt=db.doc('users/'+buyer+'/purchased_media/'+momentId),moment=db.doc('users/'+buyer+'/moments/'+momentId);
  await receipt.set({momentId,avatarId:'artist',type:'audio',mediaId:'song',mediaName:'Audio',price:1.19,downloadCount:2,maxDownloads:4});
  await moment.set({avatarId:'artist',storedUrl:'gs://'+file.bucket.name+'/'+file.name});
  const path=await resolveLibraryFile(buyer,{id:momentId,collection:'moments'});
  const order=new URL(path,'https://local.invalid').searchParams.get('order'),args={order,index:0};
  assert.ok(order);
  await assert.rejects(campaignFile('other',{...args,action:'begin'}));
  const firstTry=await campaignFile(buyer,{...args,action:'begin'});
  await assert.rejects(campaignFile(buyer,{...args,action:'finish',attempt:firstTry.attempt,crc32c:meta.crc32c}));
  const attempt=firstTry.attempt;
  const crc=new CRC32C();
  for(const offset of [0,firstTry.chunkSize]){
    const received=await campaignFile(buyer,{...args,action:'chunk',attempt,offset});
    assert.deepEqual(await campaignFile(buyer,{...args,action:'chunk',attempt,offset}),received);
    crc.update(Buffer.from(received.bytes,'base64'));
  }
  await assert.rejects(campaignFile(buyer,{...args,action:'finish',attempt,crc32c:'AAAAAA=='}));
  const finish={...args,action:'finish',attempt,crc32c:crc.toString()};
  await campaignFile(buyer,finish);
  const second=await campaignFile(buyer,{...args,action:'begin'});
  await campaignFile(buyer,finish);
  assert.equal((await moment.get()).get('downloadCount'),3);
  assert.equal(Buffer.from(second.recoveryKey,'base64').length,32);
  for(const offset of [0,second.chunkSize])await campaignFile(buyer,{...args,action:'chunk',attempt:second.attempt,offset});
  const finalAck={...finish,attempt:second.attempt};
  await campaignFile(buyer,finalAck); // simulate loss after the commit
  assert.equal((await campaignFile(buyer,finalAck)).recoveryKey,second.recoveryKey);
  const deleting=db.doc('accountErasures/'+buyer);
  await deleting.set({phase:'authentication'});
  await assert.rejects(campaignFile(buyer,finalAck));
  await deleting.delete();
  assert.equal((await receipt.get()).get('downloadCount'),4);
  await assert.rejects(campaignFile(buyer,{...args,action:'begin'}),/Downloadlimit/);
  const receipts=await db.doc('mediaLibraryDeliveries/'+order+'/downloads/0').collection('receipts').get();
  assert.equal(receipts.size,2);
  for(const d of receipts.docs){assert.equal(d.get('bytes'),bytes.length);assert.equal(d.get('generation'),String(meta.generation));assert.equal(d.get('basis'),'historical_copy');}
  await file.save(Buffer.from('different original'));
  await assert.rejects(registerLibraryOriginal(buyer,momentId,file.name,(await file.getMetadata())[0],'Audio','historical_copy'));

  const cartId=createHash('sha256').update(randomUUID()).digest('hex');
  const cartOrder=db.collection('campaignMediaOrders').doc(cartId),stage=randomUUID();
  const protectedFile=admin.storage().bucket().file('protectedMediaCheckout/'+stage+'/original');
  await protectedFile.save('recorded original');
  const indexes=[0,1];
  await cartOrder.set({state:'paid',claimedBy:buyer,lines:indexes.map(i=>({stage,mediaName:'Titel '+i}))});
  const entries=indexes.map(i=>db.doc('users/'+buyer+'/purchased_media/'+cartId+'_'+i));
  await Promise.all(entries.map((r,i)=>r.set({cartOrder:cartId,momentId:r.id,storedUrl:'/promotion.html?order='+cartId+'&file='+i})));
  const started=await campaignFile(buyer,{order:cartId,index:0,action:'begin'});
  await cartOrder.update({revokedFileIndexes:[0]});
  await assert.rejects(campaignFile(buyer,{order:cartId,index:0,action:'chunk',attempt:started.attempt,offset:0}));
  await assert.rejects(campaignFile(buyer,{order:cartId,index:0,action:'begin'}));
  await assert.rejects(resolveLibraryFile(buyer,{id:entries[0].id,collection:'purchased_media'}));
  assert.match(await resolveLibraryFile(buyer,{id:entries[1].id,collection:'purchased_media'}),/file=1$/);
  assert.equal((await campaignFile(buyer,{order:cartId,index:1,action:'begin'})).size,17);
});
