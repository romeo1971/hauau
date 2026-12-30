const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const admin=require('firebase-admin');
const {ghostLabelAction,revealGhostLabels}=require('../lib/ghostLabels');
const {purchaseMediaWithCredits}=require('../lib/mediaPurchase');
const redeemWhiteLabel=(uid,data)=>purchaseMediaWithCredits.run(data,{auth:{uid,token:{firebase:{sign_in_provider:'password'}}}});
const {stageGhostMedia}=require('../lib/ghostMedia');
const {campaignFile}=require('../lib/campaignDownloads');
const {projectPublicAvatar}=require('../lib/publicAvatarDirectory');
const {localSaleRights,localMediaSeller,localMediaStripe}=require('./localMediaStripe.cjs');
const {declareFixtureMusicRights,silentWav}=require('./music_rights_fixture.cjs');

test('GHOST on an existing owner avatar, private review, zero-euro redemption and dated reveal',async t=>{
  for(const host of [process.env.FIRESTORE_EMULATOR_HOST,process.env.FIREBASE_STORAGE_EMULATOR_HOST,process.env.FIREBASE_AUTH_EMULATOR_HOST])assert.match(host||'',/^127\.0\.0\.1:\d+$/);
  const projectId='demo-hauau-circles';
  admin.initializeApp({projectId,storageBucket:projectId+'.appspot.com'});t.after(()=>admin.app().delete());
  const db=admin.firestore(),bucket=admin.storage().bucket(),auth=admin.auth();
  const primaryEmail='struppilog@gmail.com';
  const root=(await auth.getUserByEmail(primaryEmail).catch(()=>auth.createUser({email:primaryEmail,emailVerified:true}))).uid;
  const owner=randomUUID(),uid=randomUUID(),other=randomUUID(),aid=randomUUID(),documentId='secret-document';
  await auth.createUser({uid:owner,email:owner+'@example.test',emailVerified:true});
  const invoke=(actor,action,data={})=>ghostLabelAction.run({auth:actor?{uid:actor,token:{firebase:{sign_in_provider:'password'}}}:undefined,data:{...data,action}});
  const artist='Hidden Artist 8127',title='Hidden Title 5284';
  const offer=db.doc('avatars/'+aid),releaseAt=Date.now()+86400000;
  const first=await invoke(root,'desk'),ghostId=first.avatarId||randomUUID(),ghost=db.doc('avatars/'+ghostId);
  if(!first.avatarId){assert.equal(first.avatars.length,0);await ghost.set({id:ghostId,userId:root,firstName:'Existing GHOST',isPublic:true,shortBio:'Existing bio'});}
  await offer.set({userId:owner,isPublic:false});
  await assert.rejects(invoke(owner,'activate',{avatarId:aid}));
  await assert.rejects(invoke(root,'activate',{avatarId:aid}));
  await invoke(root,'activate',{avatarId:ghostId});await invoke(root,'activate',{avatarId:ghostId});
  const publicAvatar=projectPublicAvatar(ghostId,(await ghost.get()).data());
  assert.equal(publicAvatar.ghostGallery,true);assert.equal(publicAvatar.shortBio,'Existing bio');
  const file=bucket.file('avatars/'+aid+'/audios/private.wav');
  const input=execFileSync(require('ffmpeg-static'),['-loglevel','error','-f','lavfi','-i','sine=duration=1','-metadata','artist='+artist,
    '-metadata','title='+title,'-c:a','pcm_s16le','-f','wav','pipe:1']);
  assert.ok(input.includes(Buffer.from(artist)));
  await file.save(input,{metadata:{contentType:'audio/wav'}});
  const url='gs://'+bucket.name+'/'+file.name;
  await offer.collection('audios').doc(documentId).set({...localSaleRights(owner),id:documentId,url,originalFileName:title+'.wav',price:4});
  await declareFixtureMusicRights({sellerId:owner,avatarId:aid,documentId,mediaType:'audio',expectedUrl:url},{kind:'direct',territories:['WORLD']});
  const fields={requestId:randomUUID(),artist,title,releaseAt,offset:60,weeks:2,points:9,rights:true,avatarId:aid,mediaType:'audio',documentId,mediaId:documentId};
  await assert.rejects(invoke(other,'submit',fields));
  const seller=localMediaSeller();
  await db.doc('users/'+owner).set(seller);
  Object.assign(fields,{cashRights:true,expectedCents:400});
  const {id}=await invoke(owner,'submit',fields);
  assert.equal((await invoke(owner,'submit',fields)).id,id);
  const hidden=async()=>((await invoke(null,'list',{avatarId:ghostId})).rows.find(x=>x.id===id));
  assert.equal(await hidden(),undefined);
  await assert.rejects(invoke(owner,'review',{id}));
  const review=await invoke(root,'review',{id});
  assert.ok(review.url);const ref=db.doc('ghostSubmissions/'+id),r=(await ref.get()).data();
  for(const name of ['neutral','preview']){
    const bytes=(await bucket.file(r.assets[name].path).download())[0];
    assert.equal(bytes.includes(Buffer.from(artist)),false);assert.equal(bytes.includes(Buffer.from(title)),false);
  }
  assert.ok((await bucket.file(r.assets.official.path).download())[0].equals(input));
  await assert.rejects(invoke(root,'publish',{id,reviewed:true,points:9,version:'stale'}));
  await invoke(root,'publish',{id,reviewed:true,points:9,version:review.version});
  const before=await hidden();assert.ok(before);assert.equal(before.revealed,false);
  const subscription=db.doc('ownerStorage/'+owner);
  const renew=()=>subscription.set({plan:'year',paidUntil:Date.now()+86400000});
  const expire=()=>subscription.update({paidUntil:Date.now()-1});
  await offer.collection('audios').doc(documentId).update({storageTier:'premium',storageTierOwner:owner});
  await renew();
  await offer.collection('audios').doc(documentId).update({explicitContent:true});
  assert.equal((await hidden()).explicitContent,true);
  for(const secret of [artist,title,aid,owner,documentId,file.name,ghost.path])assert.ok(!JSON.stringify(before).includes(secret),secret);
  const d={whiteLabelId:id,paymentMethod:'ghost',expectedPoints:9},journal=db.doc('ghostWallets/'+uid),wallet=journal.collection('avatars').doc(ghostId),buyer=db.doc('users/'+uid);
  await buyer.set({credits:31,walletVersion:2});
  await journal.collection('avatars').doc(aid).set({balance:100});
  await assert.rejects(redeemWhiteLabel(uid,d));await wallet.set({balance:18});
  await expire();
  assert.equal(await hidden(),undefined);
  await assert.rejects(invoke(null,'preview',{id,use:'reserved'}),{code:'failed-precondition'});
  await assert.rejects(redeemWhiteLabel(uid,d));
  assert.equal((await wallet.get()).get('balance'),18);
  await renew();
  await assert.rejects(redeemWhiteLabel(uid,{...d,paymentMethod:'credits'}));
  await assert.rejects(redeemWhiteLabel(uid,{...d,expectedPoints:2}));
  for(const [path,value] of [['creditPackageOrders/',{deletionUntil:Date.now()+60000}],['accountErasures/',{phase:'authentication'}]]){
    const guard=db.doc(path+uid);
    await guard.set(value);
    await assert.rejects(redeemWhiteLabel(uid,d));
    assert.equal((await wallet.get()).get('balance'),18);
    await guard.delete();
  }
  const debit=await Promise.all([redeemWhiteLabel(uid,d),redeemWhiteLabel(uid,d)]);
  assert.equal(debit[0].page,debit[1].page);assert.equal(debit.filter(x=>x.created).length,1);
  assert.equal((await wallet.get()).get('balance'),9);assert.equal((await journal.collection('entries').get()).size,1);
  assert.equal((await journal.collection('avatars').doc(aid).get()).get('balance'),100);
  assert.equal((await buyer.get()).get('credits'),31);
  const receipt=buyer.collection('purchased_media').doc('ghost_'+id),tx=buyer.collection('transactions').doc('ghost_'+id);
  for(const record of [(await receipt.get()).data(),(await tx.get()).data(),(await db.doc('users/'+owner).collection('ghostRedemptions').get()).docs[0].data()]){
    assert.deepEqual([record.grossCents,record.sellerNetCents,record.platformFeeCents,record.currency],[0,0,0,'eur']);
    assert.ok(!JSON.stringify(record).includes(artist));assert.ok(!JSON.stringify(record).includes(title));
  }
  assert.equal((await tx.get()).get('invoiceBasis.totalCents'),0);
  const download={order:new URL(debit[0].page,'http://local').searchParams.get('order'),index:0,action:'begin'};
  await assert.rejects(campaignFile(other,download));assert.ok((await campaignFile(uid,download)).name.startsWith('GHOST'));
  await revealGhostLabels();
  const notice=buyer.collection('ghostReveals').doc(id);assert.equal((await notice.get()).exists,false);
  await t.test('challenged GHOST cash purchase, neutral invoice by email and one automatic transfer after the hold',async()=>{
    const {startGhostCash,settleGhostCash}=require('../lib/ghostCash');
    const {deliverConfirmation,confirmationId}=require('../lib/purchaseConfirmation');
    const {connectTransferRef,processConnectSale}=require('../lib/mediaConnectSettlement');
    const {adapter:stripe,sessions,authorize,transfers}=localMediaStripe();
    const buyerId=randomUUID(),email=buyerId+'@example.invalid',origin='https://hauau-dev.web.app';
    const args={id,deliveryConsent:'digital-media-v1',expectedCents:400};
    const start=(a)=>startGhostCash(stripe,buyerId,email,a,origin);
    await assert.rejects(start({...args,deliveryConsent:false}));
    await assert.rejects(start({...args,expectedCents:100}));
    const guard=db.doc('creditPackageOrders/'+buyerId);
    await guard.set({deletionUntil:Date.now()+60000});
    await assert.rejects(start(args),{code:'failed-precondition'});
    assert.equal(sessions.size,0);
    await guard.delete();
    const reserve=await Promise.all([start(args),start(args)]);
    assert.equal(reserve[0].order,reserve[1].order);
    await assert.rejects(redeemWhiteLabel(buyerId,d));
    const order=db.doc('ghostCashOrders/'+reserve[0].order),sid=(await order.get()).get('session');
    // The provider search misses a session while another callback binds it.
    const listing=stripe.checkout.sessions.list;
    await order.update({session:admin.firestore.FieldValue.delete(),expires:Math.floor(Date.now()/1000)+1200});
    stripe.checkout.sessions.list=async function*(){await order.update({session:sid});};
    try {
      assert.equal((await start(args)).order,order.id);
      assert.equal((await order.get()).get('state'),'pending');
      assert.equal(sessions.size,1);
    } finally {stripe.checkout.sessions.list=listing;}
    const {prepareAccountDeletion}=require('../lib/avatarDeletion');
    const deletion={auth:{uid:buyerId,token:{firebase:{sign_in_provider:'password'}}},data:{uid:buyerId}};
    await assert.rejects(prepareAccountDeletion.run(deletion),{code:'failed-precondition'});
    assert.equal((await guard.get()).get('deletionGuard'),undefined);
    const r=sessions.get(sid);
    Object.assign(r,{automatic_tax:{enabled:true,status:'complete',liability:{type:'self'}},customer_details:{name:'Test Buyer',address:{country:'DE',city:'Berlin'}}});
    r.total_details.amount_tax=64;r.total_details.breakdown={taxes:[{amount:64,rate:{percentage:19}}]};
    const authSession=authorize(sid);
    const retrieve=stripe.checkout.sessions.retrieve.bind(stripe.checkout.sessions);
    stripe.checkout.sessions.retrieve=async(id,params)=>{
      const s=await retrieve(id);
      if(params?.expand){
        s.payment_intent=await stripe.paymentIntents.retrieve(s.payment_intent);
        s.payment_intent.latest_charge.balance_transaction.created=r.created;
      }
      return s;
    };
    // Expiration after Stripe reserved the purchase must not cancel delivery.
    await expire();
    await Promise.all([settleGhostCash(stripe,authSession),settleGhostCash(stripe,authSession)]);
    await renew();
    assert.equal((await order.get()).get('state'),'paid');
    const transaction=db.doc('users/'+buyerId+'/transactions/ghost_'+id),ledger=await transaction.get();
    assert.equal(ledger.get('invoiceBasis.seller.name'),'Cloudriza UG (haftungsbeschränkt)');
    assert.equal(ledger.get('invoiceBasis.vatCents'),64);
    assert.equal(ledger.get('invoiceBasis.totalCents'),400);
    assert.equal(ledger.get('explicitContent'),true);
    assert.ok(!JSON.stringify(ledger.data()).includes(artist));
    const mail=db.collection('purchaseConfirmationMail').doc(confirmationId(transaction));
    let sent=0;
    await deliverConfirmation(mail,{from:'test@example.invalid',async send(_,message,key,pdf){
      assert.equal(message.to,email);assert.ok(message.text.includes('Widerrufsrecht'));assert.ok(message.text.includes('GHOST REVEAL'));
      assert.ok(!message.text.includes(title));assert.ok(Buffer.from(pdf.content,'base64').subarray(0,5).equals(Buffer.from('%PDF-')));
      sent++;return 'local-acceptance';}});
    assert.equal(sent,1);assert.equal((await mail.get()).get('state'),'accepted');
    const job=connectTransferRef(owner,sid);
    assert.equal((await job.get()).get('targetNet'),400-64-40-31);
    assert.equal((await job.get()).get('notBefore'),r.created*1000+14*86400000);
    await processConnectSale(job,stripe,false);assert.equal(transfers.size,0);
    await job.update({notBefore:Date.now()-1,nextAttemptAt:Date.now()-1});
    await Promise.all([processConnectSale(job,stripe,false),processConnectSale(job,stripe,false)]);
    assert.equal(transfers.size,1);assert.equal([...transfers.values()][0].amount,265);
    assert.equal([...transfers.values()][0].destination,seller.stripeConnectAccountId);
    assert.ok((await start(args)).page);
  });
  for(const mode of ['gema','regionalDirect','negotiated'])await t.test('GHOST checks the billing country before capture and books '+mode+' rights',async()=>{
    const {adminMusicLicensing}=require('../lib/mediaMusicLicense');
    const {startGhostCash,settleGhostCash}=require('../lib/ghostCash');
    const current=await adminMusicLicensing(root,{operation:'get'});
    await adminMusicLicensing(root,{operation:'save',revision:current.revision,terms:{active:true,tariff:'VR-OD7',territory:'DE',
      contractReference:'Emulator only',validFrom:'2000-01-01',validUntil:'2099-12-31',taxLiability:'seller',
      audioTaxCode:'txcd_10401100',musicVideoTaxCode:'txcd_10402100',priceOnlyBasisConfirmed:true,territoryControlConfirmed:true,standardSingleRatesConfirmed:true}});
    const society='GHOST-'+randomUUID().toUpperCase();
    const doc=offer.collection('audios').doc(mode),media=bucket.file('avatars/'+aid+'/audios/'+mode+'.wav');
    await media.save(silentWav(1000),{metadata:{contentType:'audio/wav'}});
    const mediaUrl='gs://'+bucket.name+'/'+media.name;
    await doc.set({...localSaleRights(owner),id:doc.id,url:mediaUrl,originalFileName:'work.wav',price:4});
    await declareFixtureMusicRights({sellerId:owner,avatarId:aid,documentId:doc.id,mediaType:'audio',expectedUrl:mediaUrl},
      mode==='gema'?{kind:'gemaFull',societies:['BIEM','GEMA'],territories:['DE'],workCount:1,usage:'musicTrack',workReference:'Registered work',durationMs:1000}:
      mode==='regionalDirect'?{kind:'direct',societyRegistered:false,territories:['DE','AT']}:
      {kind:'collective',societyRegistered:true,societies:[society],territories:['DE','AT']});
    const label=(await invoke(owner,'submit',{...fields,requestId:randomUUID(),documentId:doc.id,mediaId:doc.id})).id;
    const review=await invoke(root,'review',{id:label});
    await invoke(root,'publish',{id:label,reviewed:true,version:review.version,points:9});
    if(mode==='negotiated'){
      const before=(await invoke(null,'list',{avatarId:ghostId})).rows;
      assert.ok(!before.some(e=>e.id===label));
      for(const [country,fixedMicros] of [['DE',3500000],['AT',200000]]){
        await adminMusicLicensing(root,{operation:'tariffSave',revision:null,terms:{society,country,usage:'audioDownload',
          active:true,validFrom:'2000-01-01',validUntil:'2099-12-31',contractReference:'Ghost '+country,
          taxCode:'txcd_10401100',basis:'net',fixedMicros,minimumMicros:0,rateBps:0}});
      }
    }
    const entry=(await invoke(null,'list',{avatarId:ghostId})).rows.find(e=>e.id===label);
    assert.equal(entry.creditEligible,false);assert.equal(entry.cashCents,400);
    await assert.rejects(invoke(uid,'preview',{id:label}));
    await assert.rejects(redeemWhiteLabel(uid,{...d,whiteLabelId:label}));
    const {adapter:stripe,sessions,authorize}=localMediaStripe();
    const retrieve=stripe.checkout.sessions.retrieve.bind(stripe.checkout.sessions);
    stripe.checkout.sessions.retrieve=async(id,params)=>{
      const s=await retrieve(id);
      if(params?.expand){
        s.payment_intent=await stripe.paymentIntents.retrieve(s.payment_intent);
        s.payment_intent.latest_charge.balance_transaction.created=s.created;
      }
      return s;
    };
    const successCountry=mode==='gema'?'DE':'AT';
    const attempts=mode==='negotiated'?[['FR','challenge'],['DE','challenge'],['AT','challenge']]:
      [['FR','challenge'],[successCountry,'frictionless'],[successCountry,'challenge']];
    for(const [country,flow] of attempts){
      const start=await startGhostCash(stripe,other,other+'@example.invalid',{id:label,expectedCents:400,deliveryConsent:'digital-media-v1'},'https://hauau-dev.web.app');
      const order=db.doc('ghostCashOrders/'+start.order),sid=(await order.get()).get('session'),row=sessions.get(sid);
      Object.assign(row,{authenticationFlow:flow,automatic_tax:{enabled:true,status:'complete',liability:{type:'self'}},customer_details:{address:{country}}});
      Object.assign(row.total_details,{amount_tax:64,breakdown:{taxes:[{amount:64,rate:{percentage:19}}]}});
      await settleGhostCash(stripe,authorize(sid));
      const sale=await db.doc('users/'+owner+'/sales/'+sid).get();
      if(country!==successCountry||flow==='frictionless'){
        assert.equal((await order.get()).get('state'),'declined');assert.equal(sale.exists,false);
      }else{
        const deduction=mode==='gema'?35:mode==='regionalDirect'?0:20;
        assert.equal((await order.get()).get('state'),'paid');assert.equal(sale.get('licenseReserveCents'),deduction);
        assert.equal(sale.get('netCents'),265-deduction);
        const month=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit'}).format(row.created*1000);
        const reserve=await db.doc('musicLicenseReports/'+month+'/sales/'+sid).get();
        if(mode==='regionalDirect')assert.equal(reserve.exists,false);
        else {
          assert.equal(reserve.get('territory'),country);
          assert.deepEqual(reserve.get('societies'),mode==='gema'?['BIEM','GEMA']:[society]);
          if(mode==='negotiated'){
            const held=await db.doc('ghostSubmissions/'+label+'/holders/'+other).get();
            assert.equal(held.get('musicLicense.territory'),country);
            assert.equal(held.get('musicLicense.rates')[0].terms.contractReference,'Ghost AT');
          }
        }
      }
    }
  });
  const released=Date.now()-1000;
  await db.batch().update(ref,{releaseAt:released}).update(db.doc('ghostListings/'+id),{releaseAt:released}).update(db.doc('ghostRevealQueue/'+id),{dueAt:released}).commit();
  assert.equal((await hidden()).artist,artist);await assert.rejects(redeemWhiteLabel(other,d));
  await expire();
  assert.equal(await hidden(),undefined);
  assert.equal((await invoke(uid,'list',{avatarId:ghostId})).rows.find(row=>row.id===id).artist,artist);
  await invoke(root,'withdraw',{id});assert.equal(await hidden(),undefined);
  await revealGhostLabels();await revealGhostLabels();
  const official=(await notice.get()).data();assert.equal(official.artist,artist);assert.equal(official.title,title);
  assert.equal((await buyer.collection('moments').doc('ghost_'+id).get()).get('originalFileName'),artist+' – '+title);
  assert.equal((await receipt.get()).get('mediaName'),before.name);
  const sessions=await Promise.all([uid,other].map(async account=>{
    const email=account+'@example.test',password=randomUUID();await auth.createUser({uid:account,email,password,emailVerified:true});
    const signed=await fetch('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});
    assert.ok(signed.ok);return (await signed.json()).idToken;
  }));
  const endpoint='http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/projects/'+projectId+'/databases/(default)/documents/';
  const read=(path,token)=>fetch(endpoint+path,{headers:{Authorization:'Bearer '+token}}).then(response=>response.status);
  assert.equal(await read(notice.path,sessions[0]),200);assert.equal(await read(notice.path,sessions[1]),403);
  assert.equal(await read(ref.path,sessions[0]),403);assert.equal(await read('ghostListings/'+id,sessions[0]),403);
  const blob=await fetch('http://'+process.env.FIREBASE_STORAGE_EMULATOR_HOST+'/v0/b/'+bucket.name+'/o/'+encodeURIComponent(r.assets.official.path)+'?alt=media',
    {headers:{Authorization:'Bearer '+sessions[0]}});
  assert.ok([401,403].includes(blob.status));
  const officialOrder=new URL(official.officialPage,'http://local').searchParams.get('order');assert.notEqual(officialOrder,download.order);
  assert.equal((await campaignFile(uid,{...download,order:officialOrder})).name,artist+' – '+title+'.wav');
  assert.equal((await redeemWhiteLabel(uid,d)).created,false);
  for(const [type,buffer,fileName,text] of [
    ['image',await require('sharp')({create:{width:24,height:24,channels:3,background:'red'}}).withMetadata({exif:{IFD0:{Artist:artist}}}).png().toBuffer(),'image.png',''],
    ['video',execFileSync(require('ffmpeg-static'),['-loglevel','error','-f','lavfi','-i','color=c=blue:size=32x24:duration=1','-metadata','title='+title,'-c:v','libx264','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1']),'clip.mp4',''],
    ['document',Buffer.from('%PDF-1.6 '+artist),'published.pdf','Anonymous text edition']
  ]){
    const original=bucket.file('avatars/'+aid+'/'+fileName);await original.save(buffer);
    const assets=await stageGhostMedia(randomUUID(),original.name,String((await original.getMetadata())[0].generation),type,fileName,text);
    for(const kind of ['neutral','preview']){const bytes=(await bucket.file(assets[kind].path).download())[0];
      assert.ok(bytes.length);assert.ok(!bytes.includes(Buffer.from(artist)));assert.ok(!bytes.includes(Buffer.from(title)));}
    assert.ok((await bucket.file(assets.official.path).download())[0].equals(buffer));
  }
});

