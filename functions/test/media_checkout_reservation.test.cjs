const assert = require('node:assert/strict');
const {test} = require('node:test');
const {randomUUID} = require('node:crypto');
const admin = require('firebase-admin');
const {startMediaCheckout, cancelReservedCheckout, handleMediaPurchaseWebhook, expireMediaCheckout} = require('../lib/mediaCheckout');
const {buyMediaWithCredits} = require('../lib/mediaPurchase');
const {mediaKey} = require('../lib/mediaPricing');
const {localMediaStripe,localMediaSeller,localSaleRights} = require('./localMediaStripe.cjs');
const {declareFixtureMusicRights} = require('./music_rights_fixture.cjs');

test('typed reservation across card and credits', {skip:!process.env.FIRESTORE_EMULATOR_HOST}, async t => {
  assert.match(process.env.FIRESTORE_EMULATOR_HOST,/^(127\.0\.0\.1|localhost):\d+$/);
  admin.initializeApp({projectId:'demo-media-actions',storageBucket:'demo-media-actions.appspot.com'});
  const db=admin.firestore(), avatar=db.collection('avatars').doc(), seller=db.collection('users').doc();
  process.env.APP_URL='http://localhost';
  const party=localMediaSeller();
  const media=avatar.collection('images').doc('doc');
  assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST,/^(127\.0\.0\.1|localhost):\d+$/);
  const file=admin.storage().bucket().file('avatars/'+avatar.id+'/uploads/test');
  await file.save(Buffer.from('reserved original'));
  const original='gs://'+file.bucket.name+'/'+file.name;
  await Promise.all([avatar.set({userId:seller.id,isPublic:true}),seller.set({...party,walletVersion:2,creditsEarned:0}),
    db.doc('ownerStorage/'+seller.id).set({plan:'month',paidUntil:Date.now()+86400000}),
    media.set({...localSaleRights(seller.id),id:'legacy-id',url:'https://media.invalid/test',price:3,currency:'eur'})]);
  await declareFixtureMusicRights({sellerId:seller.id,avatarId:avatar.id,mediaType:'image',documentId:media.id,
    expectedUrl:'https://media.invalid/test'},{kind:'noMusic'});
  const list=avatar.collection('playlists').doc('list');
  await list.set({weeklySchedules:[{weekday:new Date().getUTCDay()||7}]});
  await Promise.all(['timelineItems','timelineAssets'].map(collection => list.collection(collection).doc('asset')
    .set({type:'image',mediaId:'legacy-id',mediaDocumentId:media.id,assetId:'asset',order:0})));
  const ref={avatarId:avatar.id,mediaType:'image',mediaId:'legacy-id',documentId:media.id,currency:'eur',sellerRevision:party.sellerDisclosure.revision,deliveryConsent:'digital-media-v1'};
  const local=localMediaStripe();
  async function buyer() {
    const user=db.collection('users').doc();
    await user.set({walletVersion:2,credits:2000});
    return {user,card:(data={})=>startMediaCheckout(user.id,{...ref,amount:300,...data},local.client),
      credit:(data={})=>buyMediaWithCredits(user.id,{...ref,price:3,...data},local.client)};
  }
  const account=party.stripeConnectAccountId;
  const complete=session=>handleMediaPurchaseWebhook(session,admin,local.client,account);
  const order=key=>db.collection('mediaCheckoutOrders').doc(key);
  try {
    await t.test('external original cannot create a payable session or debit credits',async()=>{
      const b=await buyer(),count=local.sessions.size;
      await assert.rejects(b.card(),/Originaldatei/);
      await assert.rejects(b.credit(),/Originaldatei/);
      assert.equal(local.sessions.size,count);
      assert.equal((await b.user.get()).get('credits'),2000);
    });
    await media.update({url:original});
    await declareFixtureMusicRights({sellerId:seller.id,avatarId:avatar.id,mediaType:'image',documentId:media.id,expectedUrl:original},{kind:'noMusic'});
    await t.test('two request IDs share one payable session, paid return and original webhook retry',async()=>{
      const b=await buyer(), count=local.sessions.size;
      const guard=db.doc('creditPackageOrders/'+b.user.id);
      await guard.set({deletionUntil:Date.now()+60000});
      await assert.rejects(b.card(),{code:'failed-precondition'});
      await assert.rejects(b.credit(),{code:'failed-precondition'});
      assert.equal(local.sessions.size,count);
      await guard.delete();
      const [left,right]=await Promise.all([b.card({requestId:'one'}),b.card({requestId:'two'})]);
      assert.equal(left.sessionId,right.sessionId);
      assert.equal(left.orderKey,right.orderKey);
      assert.equal(local.sessions.size,count+1);
      const {assertDeletableAccount}=require('../lib/avatarDeletion');
      const check=()=>db.runTransaction(tx=>assertDeletableAccount(tx,b.user.id));
      await assert.rejects(check(),{code:'failed-precondition'});
      const paid=local.pay(left.sessionId);
      const {ownsStripeSession}=require('../lib/stripeEnvironment');
      assert.equal(await ownsStripeSession(paid,local.adapter,account),true);
      assert.equal(await ownsStripeSession({...paid,id:'cs_other_same_seller'},local.adapter,account),false);
      assert.equal(await ownsStripeSession(paid,local.adapter,'acct_other'),false);
      await handleMediaPurchaseWebhook(paid,admin,local.client);
      await handleMediaPurchaseWebhook(paid,admin,local.client,'acct_other');
      assert.equal((await b.user.collection('transactions').get()).size,0);
      const receipt=await b.card();
      assert.equal(receipt.alreadyPaid,true);
      assert.equal(receipt.url,null);
      assert.equal((await b.credit()).momentCreated,false);
      await Promise.all([complete(paid),complete(paid)]);
      await check();
      assert.equal((await b.user.get()).get('credits'),2000);
      assert.equal((await b.user.collection('moments').get()).size,1);
      assert.equal((await b.user.collection('transactions').get()).size,1);
      assert.equal(local.refunds.size,0);
    });
    await t.test('switch to credits expires open card before one debit; credit/card race cannot charge twice',async()=>{
      const b=await buyer(), card=await b.card();
      await b.credit();
      assert.throws(()=>local.pay(card.sessionId),/already closed/);
      assert.equal((await b.user.get()).get('credits'),1700);
      await assert.rejects(b.card(),/already purchased/);
      const c=await buyer();
      const [launched,bought]=await Promise.allSettled([c.card(),c.credit()]);
      assert.equal(bought.status,'fulfilled');
      if (launched.status==='fulfilled') assert.throws(()=>local.pay(launched.value.sessionId),/already closed/);
      assert.equal((await c.user.get()).get('credits'),1700);
      assert.equal((await c.user.collection('moments').get()).size,1);
    });
    await t.test('card wins race during cancellation and repeated webhooks preserve original charge',async()=>{
      const b=await buyer(), card=await b.card();
      const expire=local.adapter.checkout.sessions.expire;
      local.adapter.checkout.sessions.expire=async id=>{local.pay(id);throw Error('paid concurrently');};
      try {assert.equal((await b.credit()).momentCreated,false);} finally {local.adapter.checkout.sessions.expire=expire;}
      assert.equal((await b.user.get()).get('credits'),2000);
      await complete(local.sessions.get(card.sessionId));
      assert.equal((await b.user.collection('transactions').get()).size,1);
      assert.equal(local.refunds.size,0);
    });
    await t.test('confirmed cancellation, automatic expiry, price change, delayed old event and new order',async()=>{
      const b=await buyer(), first=await b.card();
      await assert.rejects(cancelReservedCheckout(seller.id,first,local.client),/Unknown checkout/);
      assert.equal((await cancelReservedCheckout(b.user.id,first,local.client)).paid,false);
      assert.equal(local.sessions.get(first.sessionId).status,'expired');
      const next=await b.card(), expired=await local.adapter.checkout.sessions.expire(next.sessionId,{}, {stripeAccount:account});
      const newer=await b.card();
      assert.notEqual(next.sessionId,newer.sessionId);
      await expireMediaCheckout(expired,account);
      assert.equal((await b.card()).sessionId,newer.sessionId);
      await media.update({price:4});
      try {
        await assert.rejects(b.card(),/MEDIA_PRICE_CHANGED/);
        const changed=await b.card({amount:400});
        assert.equal(local.sessions.get(newer.sessionId).status,'expired');
        assert.notEqual(changed.sessionId,newer.sessionId);
        assert.equal(local.sessions.get(changed.sessionId).amount_total,400);
      } finally {await media.update({price:3});}
    });
    await t.test('lost create/expire response and temporary Stripe outage recover; held lock prevents debit',async()=>{
      const b=await buyer(), implementation=local.adapter.checkout.sessions;
      const create=implementation.create;
      implementation.create=async (...args)=>{await create(...args);throw Error('network after create');};
      const count=local.sessions.size;
      try {await assert.rejects(b.card(),/network/);} finally {implementation.create=create;}
      const resumed=await b.card({requestId:'unrelated'});
      assert.equal(local.sessions.size,count+1);
      const expire=implementation.expire;
      implementation.expire=async ()=>{throw Error('temporary outage');};
      try {await assert.rejects(b.credit(),/temporary outage/);} finally {implementation.expire=expire;}
      assert.equal((await b.user.get()).get('credits'),2000);
      implementation.expire=async (...args)=>{await expire(...args);throw Error('response lost');};
      try {await b.credit();} finally {implementation.expire=expire;}
      assert.equal((await b.user.get()).get('credits'),1700);
      assert.equal(local.sessions.get(resumed.sessionId).status,'expired');
    });
    await t.test('old request-bound order for same document closes safely before credit purchase',async()=>{
      const b=await buyer(), first=await b.card();
      const oldRef=order(first.orderKey);
      const slot=mediaKey([b.user.id,mediaKey([avatar.id,'image',media.id])]);
      await db.collection('mediaCheckoutReservations').doc(slot).delete();
      await oldRef.update({started:admin.firestore.FieldValue.delete(),prepared:admin.firestore.FieldValue.delete(),
        sessionId:admin.firestore.FieldValue.delete()});
      await b.credit();
      assert.equal(local.sessions.get(first.sessionId).status,'expired');
      assert.equal((await b.user.get()).get('credits'),1700);
    });
    await t.test('confirmed incoming duplicate is recorded and refunded once; original, replay and ambiguous receipts are preserved',async()=>{
      const b=await buyer(), first=await b.card(), paid=local.pay(first.sessionId);
      await complete(paid);
      const receiptRefs=b.user.collection('purchased_media');
      const original=(await receiptRefs.get()).docs[0];
      const originalData=original.data();
      async function incoming(uid) {
        const key=mediaKey([randomUUID()]), id='cs_duplicate_'+randomUUID();
        await order(key).set({...((await order(first.orderKey).get()).data()),orderKey:key,userId:uid,sessionId:id,fulfilled:false});
        local.sessions.set(id,{...paid,id,status:'open',payment_status:'unpaid',metadata:{...paid.metadata,orderKey:key,userId:uid}});
        return local.pay(id);
      }
      const second=await incoming(b.user.id);
      const {create}=local.adapter.refunds;
      local.adapter.refunds.create=async (...args)=>{await create(...args);throw Error('lost refund response');};
      try {await assert.rejects(complete(second),/lost refund response/);} finally {local.adapter.refunds.create=create;}
      await Promise.all([complete(second),complete(second),complete(paid)]);
      assert.equal(local.refunds.size,1);
      assert.equal((await b.user.collection('transactions').doc(second.id).get()).get('status'),'duplicate_refunded');
      assert.equal((await b.user.collection('transactions').doc(first.sessionId).get()).get('status'),'completed');
      assert.deepEqual((await original.ref.get()).data(),originalData);
      assert.equal((await b.user.collection('moments').get()).size,1);
      const c=await buyer();
      await c.credit();
      const againstCredit=await incoming(c.user.id);
      await complete(againstCredit);
      assert.equal(local.refunds.size,2);
      assert.equal((await c.user.collection('moments').get()).size,1);
      assert.equal((await c.user.get()).get('credits'),1700);
      const legacy=await buyer();
      await legacy.user.collection('purchased_media').doc('legacy-id').set({avatarId:avatar.id,type:'image'});
      const unknown=await incoming(legacy.user.id);
      await complete(unknown);
      assert.equal((await legacy.user.collection('transactions').doc(unknown.id).get()).get('status'),'duplicate_review');
      assert.equal(local.refunds.size,2);
    });
  } finally {await admin.app().delete();}
});
