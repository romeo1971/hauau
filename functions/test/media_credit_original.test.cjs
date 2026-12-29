const assert = require('node:assert/strict');
const {test} = require('node:test');
const admin = require('firebase-admin');
const {buyMediaWithCredits} = require('../lib/mediaPurchase');
const {startMediaCheckout, handleMediaPurchaseWebhook} = require('../lib/mediaCheckout');
const {getMediaTimelineOffers} = require('../lib/mediaTimeline');
const delivery = require('../lib/mediaMoment');
const {cleanupExpiredCreditStage} = require('../lib/mediaCreditStaging');
const {localMediaStripe,localMediaSeller,localSaleRights} = require('./localMediaStripe.cjs');
const {declareFixtureMusicRights} = require('./music_rights_fixture.cjs');
const {connectTransferRef} = require('../lib/mediaConnectSettlement');

test('exact incarnation and dated legacy rights precede an identical URL', () => {
  const {historicalMatch} = require('../lib/mediaPricing');
  const a = new admin.firestore.Timestamp(100, 123000), b = new admin.firestore.Timestamp(100, 456000);
  const row = {documentId:'a', sourceCreated:a.toMillis(), sourceCreatedAt:a, mediaUrl:'same', acquiredAt:b.toMillis()};
  assert.equal(historicalMatch(row, 'a', b.toMillis(), ['same'], b), false);
  assert.equal(historicalMatch({...row, sourceCreatedAt:undefined, purchasedAt:a}, 'a', b.toMillis(), ['same'], b), false);
  assert.equal(historicalMatch(row, 'a', a.toMillis(), ['same'], a), true);
});

test('CREDIT purchase secures the offered original before debit', {
  skip: !process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_STORAGE_EMULATOR_HOST,
}, async t => {
  for (const host of [process.env.FIRESTORE_EMULATOR_HOST, process.env.FIREBASE_STORAGE_EMULATOR_HOST]) {
    assert.match(host, /^(localhost|127\.0\.0\.1):\d+$/);
  }
  admin.initializeApp({projectId:'demo-media-actions', storageBucket:'demo-media-actions.appspot.com'});
  t.after(() => admin.app().delete());
  const db = admin.firestore(), bucket = admin.storage().bucket();
  process.env.APP_URL='http://localhost';
  const local = localMediaStripe();
  const declareRecording = (sellerId,avatarId,documentId,expectedUrl) =>
    declareFixtureMusicRights({sellerId,avatarId,documentId,expectedUrl,mediaType:'audio'},
      {kind:'direct',territories:['WORLD']});

  async function fixture(logicalId = 'audio') {
    const party=localMediaSeller();
    const avatar = db.collection('avatars').doc(), seller = db.collection('users').doc(), buyer = db.collection('users').doc();
    const media = avatar.collection('audios').doc('audio'), list = avatar.collection('playlists').doc('list');
    const source = bucket.file(`avatars/${avatar.id}/audio/take.wav`);
    const data = {avatarId:avatar.id, mediaType:'audio', mediaId:logicalId, documentId:media.id, currency:'eur',sellerRevision:party.sellerDisclosure.revision,deliveryConsent:'digital-media-v1'};
    const item = {type:'audio', mediaId:logicalId, mediaDocumentId:media.id, assetId:'item', order:0};
    await Promise.all([source.save('original recording', {contentType:'audio/wav'}),
      avatar.set({userId:seller.id, isPublic:true}), seller.set({...party,walletVersion:2,creditsEarned:0}), buyer.set({walletVersion:2,credits:1000}),
      db.doc('ownerStorage/'+seller.id).set({plan:'month',paidUntil:Date.now()+86400000}),
      media.set({...localSaleRights(seller.id),id:logicalId, url:`gs://${bucket.name}/${source.name}`, originalFileName:'take.wav', price:3}),
      list.set({weeklySchedules:[{weekday:new Date().getUTCDay() || 7}]}),
      list.collection('timelineItems').doc('item').set(item), list.collection('timelineAssets').doc('item').set(item)]);
    await declareRecording(seller.id,avatar.id,media.id,`gs://${bucket.name}/${source.name}`);
    return {avatar, seller, buyer, media, source, list,account:party.stripeConnectAccountId, credit: (extra={}) => buyMediaWithCredits(buyer.id, {...data, price:3, ...extra}, local.client),
      card: () => startMediaCheckout(buyer.id, {...data, amount:300}, local.client)};
  }

  const stagedFile = key => bucket.file(`protectedMediaCheckout/${key}/original`);
  async function expireStage(key) {
    const ref = db.collection('creditMediaStages').doc(key);
    const reserved = await ref.get();
    assert.ok(reserved.exists);
    await ref.delete();
    await cleanupExpiredCreditStage(reserved);
  }
  async function verifyBooks(f, credits, purchases) {
    assert.equal((await f.buyer.get()).get('credits'), 1000 - credits);
    assert.equal((await f.seller.get()).get('creditsEarned'), credits ? 270 : 0);
    const sales=await f.seller.collection('sales').get();
    assert.equal(sales.size,purchases);
    if(purchases){
      const sale=sales.docs[0],job=await connectTransferRef(f.seller.id,sale.id).get();
      assert.deepEqual([sale.get('grossCents'),sale.get('platformFeeCents'),sale.get('stripeFeeCents'),
        sale.get('netCents'),sale.get('method')],credits?[300,30,0,270,'credits']:[300,30,31,239,'stripe']);
      assert.equal(job.exists,false);
      if(!credits)assert.deepEqual([sale.get('payoutMethod'),sale.get('stripeAccount')],['stripe_direct',f.account]);
    }
    assert.equal((await f.seller.collection('transactions').get()).size, purchases);
    for (const collection of ['purchased_media','transactions','moments']) {
      assert.equal((await f.buyer.collection(collection).get()).size, purchases, collection);
    }
  }

  // Run a real competing operation between the storage rewrite and the
  // final Firestore transaction, with the first request's snapshot intact.
  function afterFirstSnapshot(t, action) {
    const stage = delivery.stageCheckoutOriginal;
    t.mock.method(delivery, 'stageCheckoutOriginal', async (offer, key, metadata) => {
      const staged = await stage(offer, key, metadata);
      assert.ok(staged);
      assert.equal((await stagedFile(key).download())[0].toString(), 'original recording');
      await action(key);
      return staged;
    }, {times:1});
  }

  for (const [change, mutate, expected] of [
    ['seller deletes original', f => f.source.delete(), /changed or unavailable/],
    ['seller replaces same storage path', f => f.source.save('replacement'), /changed or unavailable/],
    ['media document is recreated', async f => {
      const row = (await f.media.get()).data();
      await f.media.delete();
      await f.media.set(row);
    }, /Media offer changed/],
    ['owner changes', f => f.avatar.update({userId:'new-owner'}), /Verkaufsrechte/],
    ['offer is unpublished', f => f.list.update({timelineEnabled:false}), /not published/],
    ['price changes', f => f.media.update({price:4}), /MEDIA_PRICE_CHANGED/],
  ]) {
    await t.test(`${change} before booking leaves all ledgers untouched`, async t => {
      const f = await fixture();
      let stageKey;
      afterFirstSnapshot(t, async key => {
        stageKey = key;
        await verifyBooks(f, 0, 0);
        await mutate(f);
      });
      await assert.rejects(f.credit(), expected);
      assert.equal((await stagedFile(stageKey).exists())[0], false);
      await verifyBooks(f, 0, 0);
    });
  }

  await t.test('a same-bucket original outside the seller scope cannot be billed as an external URL', async () => {
    const f = await fixture();
    await f.media.update({url:`gs://${bucket.name}/users/someone-else/uploads/take.wav`});
    await assert.rejects(f.credit(), /outside seller storage/);
    await verifyBooks(f, 0, 0);
  });

  await t.test('an uncertain pre-debit interruption leaves a recoverable cleanup record', async t => {
    const f = await fixture();
    let stageKey;
    afterFirstSnapshot(t, async key => {
      stageKey = key;
      t.mock.method(delivery, 'creditSourceMetadata', async () => {throw Error('connection lost');});
    });
    await assert.rejects(f.credit(), /connection lost/);
    assert.equal((await stagedFile(stageKey).exists())[0], true);
    await expireStage(stageKey);
    assert.equal((await stagedFile(stageKey).exists())[0], false);
    await verifyBooks(f, 0, 0);
  });

  await t.test('interrupted delivery recovers original bytes after seller deletion and replacement, under parallel replay', async t => {
    const f = await fixture();
    const generation = String((await f.source.getMetadata())[0].generation);
    t.mock.method(delivery, 'copyPurchasedAsset', async () => {throw Error('interrupted after booking');}, {times:1});
    await assert.rejects(f.credit(), /interrupted after booking/);
    const receipt = (await f.buyer.collection('purchased_media').get()).docs[0];
    const stage = stagedFile(receipt.get('stagedOrderKey'));
    await expireStage(receipt.get('stagedOrderKey'));
    assert.equal(receipt.get('delivery.sourceGeneration'), generation);
    assert.equal((await stage.download())[0].toString(), 'original recording');
    await verifyBooks(f, 300, 1);
    await f.source.delete();
    await f.source.save('different bytes at the same path');
    await f.media.delete();
    const replies = await Promise.all([f.credit({deliveryOnly:true}), f.credit()]);
    assert.equal(replies[0].downloadUrl, replies[1].downloadUrl);
    assert.ok(replies.every(reply => !reply.momentCreated));
    assert.ok(replies.every(reply => reply.momentId===receipt.get('momentId')));
    assert.equal(await (await fetch(replies[0].downloadUrl)).text(), 'original recording');
    assert.equal((await stage.exists())[0], false);
    assert.equal((await f.buyer.collection('moments').doc(receipt.get('momentId')).get()).get('copyPending'), false);
    await verifyBooks(f, 300, 1);
  });

  await t.test('second CREDIT request completes during preparation, first replays its receipt', async t => {
    const f = await fixture();
    let firstKey, second;
    afterFirstSnapshot(t, async key => {firstKey = key; second = await f.credit();});
    const first = await f.credit();
    assert.equal(second.momentCreated, true);
    assert.equal(first.momentCreated, false);
    assert.ok(second.momentId);
    assert.equal(first.momentId,second.momentId);
    assert.equal(first.downloadUrl, second.downloadUrl);
    assert.equal((await stagedFile(firstKey).exists())[0], false);
    await verifyBooks(f, 300, 1);
  });

  await t.test('a legacy logical-ID retry can recover a committed purchase after seller removal', async t => {
    const f = await fixture('legacy-logical-id');
    t.mock.method(delivery, 'copyPurchasedAsset', async () => {throw Error('interrupted after booking');}, {times:1});
    await assert.rejects(f.credit({documentId:null}), /interrupted after booking/);
    await Promise.all([f.source.delete(), f.media.delete()]);
    const replay = await f.credit({documentId:null});
    assert.equal(replay.momentCreated, false);
    assert.equal(await (await fetch(replay.downloadUrl)).text(), 'original recording');
    await verifyBooks(f, 300, 1);
  });

  await t.test('old receipt, random-key buyer Moment and new receipt coexist after a trim and seller deletion', async () => {
    const f = await fixture('old-logical-key');
    const original = (await f.media.get()).get('url');
    const old = f.buyer.collection('purchased_media').doc('old-logical-key');
    const moment = f.buyer.collection('moments').doc('old-random-moment-key');
    const copy = bucket.file(`users/${f.buyer.id}/moments/${f.avatar.id}/purchased.wav`);
    const token = require('node:crypto').randomUUID();
    await copy.save('untouched purchased original', {metadata:{metadata:{firebaseStorageDownloadTokens:token}}});
    const buyerUrl = `http://${process.env.FIREBASE_STORAGE_EMULATOR_HOST}/v0/b/${bucket.name}/o/${encodeURIComponent(copy.name)}?alt=media&token=${token}`;
    await old.set({mediaId:old.id, avatarId:f.avatar.id, type:'audio', mediaUrl:original, purchasedAt:admin.firestore.Timestamp.now()});
    await moment.set({id:moment.id, userId:f.buyer.id, avatarId:f.avatar.id, type:'audio', originalUrl:original,
      storedUrl:buyerUrl, acquiredAt:Date.now()});
    await f.media.update({url:'https://media.invalid/trimmed'});
    const offers = () => getMediaTimelineOffers.run({avatarId:f.avatar.id}, {auth:{uid:f.buyer.id}});
    const other = f.avatar.collection('audios').doc('second-media');
    const fresh = {mediaId:other.id, documentId:other.id};
    const nextSource = bucket.file('avatars/'+f.avatar.id+'/audio/second.wav');
    await nextSource.save('second original',{contentType:'audio/wav'});
    const nextUrl = 'gs://'+bucket.name+'/'+nextSource.name;
    await other.set({...localSaleRights(f.seller.id),url:nextUrl,price:3});
    await declareRecording(f.seller.id,f.avatar.id,other.id,nextUrl);
    for (const col of ['timelineItems','timelineAssets']) {
      await f.list.collection(col).doc('next').set({type:'audio', mediaId:other.id, mediaDocumentId:other.id, assetId:'next', order:1});
    }
    assert.deepEqual((await offers()).map(row => row.documentId), [other.id]);
    const newPurchase = await f.credit(fresh);
    assert.equal(await (await fetch(newPurchase.downloadUrl)).text(),'second original');
    await assert.rejects(f.card(), /already purchased/);
    assert.deepEqual(await offers(), []);
    assert.equal((await f.credit()).downloadUrl, buyerUrl);
    // Historical variants sometimes stored the private archive on the receipt
    // only. The Moment can still repeat the old seller URL in both fields.
    await Promise.all([old.update({storedUrl:buyerUrl}), moment.update({storedUrl:original})]);
    await Promise.all([f.media.delete(), f.source.delete()]);
    for (const input of [{}, {documentId:null}, {deliveryOnly:true}]) {
      const replay = await f.credit(input);
      assert.equal(replay.momentCreated, false);
      assert.equal(replay.momentId,moment.id);
      assert.equal(replay.downloadUrl, buyerUrl);
      assert.equal(await (await fetch(replay.downloadUrl)).text(), 'untouched purchased original');
    }
    assert.equal((await f.buyer.get()).get('credits'),700);
    assert.equal((await f.buyer.collection('transactions').get()).size,1);
    assert.equal((await f.buyer.collection('purchased_media').get()).size,2);
    assert.equal((await f.buyer.collection('moments').get()).size,2);
  });

  await t.test('a reused legacy logical ID is a fresh offer in timeline, card settlement and CREDIT', async () => {
    const f = await fixture('reused');
    const old = f.buyer.collection('purchased_media').doc('reused');
    await old.set({avatarId:f.avatar.id,type:'audio',mediaId:'reused',purchasedAt:1,
      mediaUrl:'https://media.invalid/old',storedUrl:'https://media.invalid/buyer-old'});
    const offers = await getMediaTimelineOffers.run({avatarId:f.avatar.id}, {auth:{uid:f.buyer.id}});
    assert(offers.some(row => row.documentId === f.media.id));
    const card = await f.card();
    await handleMediaPurchaseWebhook(local.pay(card.sessionId), admin, local.client,f.account);
    assert.equal((await f.buyer.collection('transactions').doc(card.sessionId).get()).get('type'), 'media_purchase');
    assert.equal((await old.get()).get('storedUrl'), 'https://media.invalid/buyer-old');
    const g = await fixture('reused-credit');
    await g.buyer.collection('purchased_media').doc('reused-credit').set({avatarId:g.avatar.id,type:'audio',purchasedAt:1});
    assert.equal((await g.credit()).momentCreated, true);
  });

  for (const first of ['card','credit']) {
    await t.test('the same source document can sell a different generation after ' + first, async () => {
      const f = await fixture('same-logical');
      const payCard = async () => {
        const session = local.pay((await f.card()).sessionId);
        await handleMediaPurchaseWebhook(session, admin, local.client,f.account);
        await handleMediaPurchaseWebhook(session, admin, local.client,f.account);
        assert.equal((await f.buyer.collection('transactions').doc(session.id).get()).get('status'), 'completed');
      };
      if (first === 'card') await payCard(); else await f.credit();
      const receipts = f.buyer.collection('purchased_media');
      const old = (await receipts.get()).docs[0];
      // Reuse the full storage path as well as the Firestore document after a CREDIT purchase.
      const newSource = first === 'credit' ? f.source : bucket.file(`avatars/${f.avatar.id}/audio/new.wav`);
      await newSource.save('new original', {contentType:'audio/wav'});
      const row = (await f.media.get()).data();
      await f.media.delete();
      await f.media.set({...row, url:`gs://${bucket.name}/${newSource.name}`});
      const offers = () => getMediaTimelineOffers.run({avatarId:f.avatar.id}, {auth:{uid:f.buyer.id}});
      // A scheduled excerpt can remain visible, while the new generation
      // cannot be purchased under the previous rights declaration.
      const pending = await offers();
      assert.equal(pending.length,1);
      assert.equal(pending[0].previewOnly,true);
      assert.equal(pending[0].media.url,'');
      assert.equal(pending[0].sellerReady,false);
      assert.equal(pending[0].cardSellerReady,false);
      await assert.rejects(f.credit(),{code:'failed-precondition'});
      await assert.rejects(f.card(),{code:'failed-precondition'});
      assert.equal((await receipts.get()).size,1);
      await declareRecording(f.seller.id,f.avatar.id,f.media.id,`gs://${bucket.name}/${newSource.name}`);
      const released = await offers();
      assert.equal(released.length,1);
      assert.equal(released[0].sellerReady,true);
      if (first === 'credit') await payCard(); else assert.equal((await f.credit()).momentCreated, true);
      assert.equal((await receipts.get()).size, 2);
      assert.equal((await f.buyer.collection('moments').get()).size, 2);
      assert.equal((await f.buyer.get()).get('credits'), 700);
      assert.deepEqual(await offers(), []);
      const receiptsAfter = (await receipts.get()).docs;
      for (const receipt of receiptsAfter) {
        const delivered = await f.credit({deliveryOnly:true, receiptId:receipt.id});
        assert.equal(await (await fetch(delivered.downloadUrl)).text(), receipt.id === old.id ? 'original recording' : 'new original');
      }
    });
  }

  await t.test('historical receipt without an archived URL uses its original ledger and never the trimmed offer', async () => {
    const f = await fixture('logical-old');
    const row = f.buyer.collection('purchased_media').doc('logical-old');
    await row.set({avatarId:f.avatar.id, type:'audio', purchasedAt:admin.firestore.Timestamp.now()});
    await f.media.update({url:'https://media.invalid/trimmed'});
    await assert.rejects(f.credit(), /Historical media delivery unavailable/);
    await f.buyer.collection('transactions').doc('old-debit').set({avatarId:f.avatar.id, mediaId:row.id, mediaType:'audio',
      type:'credit_spent', status:'completed', mediaUrl:'https://media.invalid/purchased-version'});
    assert.equal((await f.credit()).downloadUrl,'https://media.invalid/purchased-version');
    assert.equal((await f.buyer.get()).get('credits'),1000);
    assert.equal((await f.buyer.collection('transactions').get()).size,1);
  });

  await t.test('an unpaid card opened during preparation cannot silently change the purchased generation', async t => {
    const f = await fixture();
    let creditKey, card;
    afterFirstSnapshot(t, async key => {
      creditKey = key;
      card = await f.card();
      await f.source.save('changed while the card is open');
    });
    await assert.rejects(f.credit(), /changed or unavailable/);
    assert.equal(local.sessions.get(card.sessionId).status, 'expired');
    assert.equal((await stagedFile(creditKey).exists())[0], false);
    await verifyBooks(f, 0, 0);
  });

  await t.test('card paid while CREDIT is preparing wins exactly once', async t => {
    const f = await fixture();
    let creditKey, paid;
    afterFirstSnapshot(t, async key => {
      creditKey = key;
      paid = local.pay((await f.card()).sessionId);
    });
    const credit = await f.credit();
    assert.equal(credit.momentCreated, false);
    assert.equal(await (await fetch(credit.downloadUrl)).text(), 'original recording');
    await handleMediaPurchaseWebhook(paid, admin, local.client,f.account);
    assert.equal((await stagedFile(creditKey).exists())[0], false);
    assert.equal((await stagedFile(paid.metadata.orderKey).exists())[0], false);
    await verifyBooks(f, 0, 1);
  });
});
