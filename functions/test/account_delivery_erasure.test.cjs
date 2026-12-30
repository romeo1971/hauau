const {test}=require('node:test');
const assert=require('node:assert/strict');
const admin=require('firebase-admin');

const local=/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||'');
test('buyer erasure removes delivery access and preserves sale evidence, including orphan download receipts',
  {skip:!local},async t=>{
    const projectId='demo-delivery-'+Date.now().toString(36);
    const app=admin.initializeApp({projectId,storageBucket:projectId+'.appspot.com'});
    t.after(()=>app.delete());
    const {erasePrivateDeliveries}=require('../lib/accountDeliveryErasure');
    const {revealGhostLabels}=require('../lib/ghostLabels');
    const {copyPurchasedAsset}=require('../lib/mediaMoment');
    const {libraryRef,libraryClaim}=require('../lib/libraryDelivery');
    const db=app.firestore(),profile=db.collection('users').doc(),uid=profile.id;
    const receipt=profile.collection('purchased_media').doc(),transaction=profile.collection('transactions').doc();
    const license={schema:'gema-single-v1',declarationId:'declaration'};
    const invoiceBasis={amount:200,invoiceNumber:'invoice'};
    const link='https://example.invalid/original?token=private';
    const evidence={uid,order:'purchase',generation:'1',bytes:8,crc32c:'checksum'};
    const file={...evidence,name:'private',path:'shared/original',recoveryKey:'private'};
    const seed=db.batch(),downloads=[];
    assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
    const {mediaKey}=require('../lib/mediaPricing');
    const orderKey=mediaKey(['single',uid]),cart=db.collection('campaignMediaOrders').doc();
    const stage=mediaKey([cart.id,'line']),foreign=mediaKey(['other',uid]);
    const conflict=db.collection('campaignMediaOrders').doc();
    const otherStage=mediaKey([conflict.id,'line']);
    const checkout=db.doc('mediaCheckoutOrders/'+orderKey);
    seed.set(checkout,{userId:uid,staged:true,orderKey,fulfilled:true,amount:200,musicLicense:license});
    seed.set(cart,{state:'paid',claimedBy:uid,lines:[{stage,key:'line'},{stage:foreign,key:'wrong'}]});
    seed.set(conflict,{state:'paid',uid,claimedBy:'other',lines:[{stage:otherStage,key:'line'}]});
    const staged=(key,slot='original')=>app.storage().bucket().file('protectedMediaCheckout/'+key+'/'+slot);
    const credit='credit-'+require('node:crypto').randomUUID();
    const hold=db.doc('creditMediaStages/'+credit);
    seed.set(hold,{receipt});
    const remove=[staged(orderKey),staged(orderKey,'thumbnail'),staged(stage),staged(credit)];
    const keep=[staged(foreign),staged(otherStage),app.storage().bucket().file('shared/original')];
    for(const item of [...remove,...keep])await item.save('fixture');
    seed.set(receipt,{price:2,mediaUrl:link,storedUrl:link,thumbUrl:link,downloadPage:link,stagedOrderKey:credit,
      delivery:{mediaUrl:link,sourceIdentityUrl:link,historicalUrls:[link],thumbUrl:link,documentId:'media',sourceGeneration:'1'}});
    seed.set(transaction,{amount:200,invoiceBasis,mediaUrl:link,downloadPage:link,storedUrl:link});
    for (const root of ['campaignMediaOrders','mediaCheckoutOrders','mediaLibraryDeliveries']) {
      const state=db.doc(root+'/purchase/downloads/0'),done=state.collection('receipts').doc('attempt');
      seed.set(state,file);
      seed.set(done,file);
      downloads.push(state,done);
    }
    const orphan=db.doc('mediaLibraryDeliveries/old/downloads/0/receipts/old');
    seed.set(orphan,file);
    downloads.push(orphan);
    const unrelated=[db.doc('musicLicenseReports/month/downloads/attempt'),
      db.doc('avatars/one/community/feed/receipts/comment'),db.doc('other/item/downloads/0/receipts/attempt')];
    for(const ref of unrelated)seed.set(ref,file);
    const peer=libraryRef('other','shared');
    seed.set(peer,{...file,uid:'other'});
    const peerState=peer.collection('downloads').doc('0');
    seed.set(peerState,{...file,uid:'other'});
    const library=db.doc('mediaLibraryDeliveries/purchase');
    seed.set(library,{...file,basis:'ghost_official',musicLicense:license});
    const links=['checkout_original','historical_copy','ghost_neutral','ghost_official'].map(basis=>{
      const ref=libraryRef(uid,basis);
      seed.set(ref,{...file,basis});
      return ref;
    });
    const label=db.collection('ghostSubmissions').doc(),holder=label.collection('holders').doc(uid);
    seed.set(label,{releaseAt:0,assets:{official:{path:file.path}}});
    seed.set(holder,{receiptId:receipt.id,revealed:false});
    seed.set(db.doc('ghostRevealQueue/'+label.id),{dueAt:0});
    await seed.commit();
    await assert.rejects(erasePrivateDeliveries(profile),/not confirmed/);
    assert.equal((await receipt.get()).get('mediaUrl'),link);
    await db.doc('accountErasures/'+uid).set({erasePersonalData:true,phase:'profile'});
    await erasePrivateDeliveries(profile);
    await erasePrivateDeliveries(profile);
    for(const item of remove)assert.equal((await item.exists())[0],false,item.name);
    for(const item of keep)assert.equal((await item.exists())[0],true,item.name);
    assert.equal((await hold.get()).exists,false);
    const retained=await checkout.get();
    assert.equal(retained.get('amount'),200);
    assert.deepEqual(retained.get('musicLicense'),license);
    await revealGhostLabels();
    assert.equal((await holder.get()).get('withheldAfterErasure'),true);
    assert.equal((await libraryRef(uid,'official_'+receipt.id).get()).exists,false);
    assert.equal((await label.get()).get('assets.official.path'),file.path);
    await assert.rejects(copyPurchasedAsset(receipt,uid,{avatarId:'one',mediaUrl:link,mediaName:'media'}),
      {code:'permission-denied'});
    assert.deepEqual((await receipt.get()).data(),{price:2,delivery:{documentId:'media',sourceGeneration:'1'}});
    assert.deepEqual((await transaction.get()).data(),{amount:200,invoiceBasis});
    assert.deepEqual((await library.get()).data(),{...evidence,basis:'ghost_official',musicLicense:license});
    assert.equal(await libraryClaim(uid,library.id),null);
    for(const row of await db.getAll(...links))assert.equal(row.exists,false);
    for(const row of await db.getAll(...downloads))assert.deepEqual(row.data(),evidence);
    for(const row of await db.getAll(...unrelated))assert.deepEqual(row.data(),file);
    for(const row of await db.getAll(peer,peerState))assert.deepEqual(row.data(),{...file,uid:'other'});

    // A settled card event arriving twice after erasure keeps its accounting
    // record without creating a Moment, copying bytes or returning access.
    const {handleMediaPurchaseWebhook}=require('../lib/mediaCheckout');
    const metadata={userId:uid,avatarId:'one',mediaType:'image',mediaId:'late',orderKey:'f'.repeat(64)};
    const order=db.doc('mediaCheckoutOrders/'+metadata.orderKey);
    await order.set({...metadata,musicLicense:null,mediaUrl:link,thumbUrl:link,amount:200,currency:'eur'});
    const paid={id:'cs_late',metadata,payment_status:'paid',amount_total:200,currency:'eur',payment_intent:'pi_late'};
    await db.doc('accountErasures/'+uid).update({phase:'done'});
    for(let i=0;i<2;i++)await handleMediaPurchaseWebhook(paid,admin,()=>assert.fail('unexpected Stripe call'));
    const bill=await profile.collection('transactions').doc(paid.id).get();
    assert.equal(bill.get('amount'),200);
    assert.equal(bill.get('invoiceBasis.totalCents'),200);
    assert.equal(bill.get('mediaUrl'),undefined);
    const purchase=await receipt.parent.doc(bill.get('receiptId')).get();
    assert.equal(purchase.get('stripeSessionId'),paid.id);
    assert.equal(purchase.get('delivery.documentId'),'late');
    assert.equal(purchase.get('mediaUrl'),undefined);
    assert.equal(purchase.get('delivery.mediaUrl'),undefined);
    assert.equal(purchase.get('delivery.thumbUrl'),undefined);
    assert.equal((await profile.collection('moments').get()).size,0);
    assert.equal((await order.get()).get('fulfilled'),true);
  });
