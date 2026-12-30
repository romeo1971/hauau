const {test} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const {getMediaTimelineOffers, publishedItems} = require('../lib/mediaTimeline');
const {declareFixtureMusicRights} = require('./music_rights_fixture.cjs');

test('historical timeline types disambiguate occurrences and exact purchase references',
  {skip:!process.env.FIRESTORE_EMULATOR_HOST}, async () => {
  assert.match(process.env.FIRESTORE_EMULATOR_HOST, /^127\.0\.0\.1:\d+$/);
  const app = admin.initializeApp({projectId:'demo-playlist-state'});
  try {
    const db = app.firestore();
    const avatar = db.collection('avatars').doc();
    await db.doc('ownerStorage/owner').set({plan:'month',paidUntil:Date.now()+86400000});
    await avatar.set({isPublic:true, userId:'owner'});
    const playlist = avatar.collection('playlists').doc('list');
    await playlist.set({weeklySchedules: Array.from({length:7}, (_, i) => ({weekday:i + 1}))});
    const url = key => 'https://media.example.invalid/' + avatar.id + '/' + key;
    const declare = (mediaType,documentId,key) => declareFixtureMusicRights({
      avatarId:avatar.id,mediaType,documentId,expectedUrl:url(key),sellerId:'owner',
    },{kind:'noMusic'});
    for (const type of ['image','video']) {
      await avatar.collection(type + 's').doc('same').set({id:'shared', isFree:true, url:url(type)});
      await declare(type,'same',type);
    }
    await avatar.collection('images').doc('unique').set({url:url('unique'), isFree:true});
    await declare('image','unique','unique');
    await avatar.collection('videos').doc('same').update({releaseDate:'2024-02-29', explicitContent:true});
    await avatar.collection('images').doc('unique').update({releaseDate:'2023-02-29'});
    async function occurrence(id, itemFields, assetFields) {
      await playlist.collection('timelineAssets').doc(id).set(assetFields);
      await playlist.collection('timelineItems').doc(id).set({assetId:id, order:0, ...itemFields});
    }
    await occurrence('historicalImage', {mediaType:'image'}, {mediaDocumentId:'same'});
    await occurrence('historicalVideo', {}, {mediaType:'video', mediaDocumentId:'same'});
    await occurrence('mixedConflict', {type:'video'}, {mediaType:'image', mediaDocumentId:'same'});
    await occurrence('rowConflict', {}, {type:'image', mediaType:'video', mediaDocumentId:'same'});
    await occurrence('ambiguous', {}, {mediaId:'shared'});
    await occurrence('ordinary', {type:'video'}, {type:'video', mediaId:'shared'});
    await occurrence('legacyUnique', {}, {mediaId:'unique'});
    await occurrence('gone', {}, {mediaType:'audio', mediaDocumentId:'same'});
    const input = {avatarId:avatar.id};
    const rows = await getMediaTimelineOffers.run(input, {auth:{uid:'buyer'}});
    for (const context of [{}, {auth:{uid:'guest',token:{firebase:{sign_in_provider:'anonymous'}}}}]) {
      const page = await getMediaTimelineOffers.run({...input,paged:true}, context);
      assert.deepEqual(page.items,rows);
      assert.ok(page.items.every(item=>item.timelineLoop));
    }
    const marked = rows.find(row=>row.itemId === 'historicalVideo').media;
    assert.equal(marked.releaseDate, '2024-02-29');
    assert.equal(marked.explicitContent, true);
    assert.equal(rows.find(row=>row.itemId === 'legacyUnique').media.releaseDate, undefined);
    assert.equal(rows.find(row=>row.itemId === 'historicalImage').media.explicitContent, undefined);
    assert.deepEqual(Object.fromEntries(rows.map(row => [row.itemId,row.media.type])), {
      historicalImage:'image', historicalVideo:'video', ordinary:'video', legacyUnique:'image',
    });
    const reference = {...input, playlistId:'list', itemId:'historicalVideo'};
    async function canBuy(mediaType,use) {
      return db.runTransaction(async tx => publishedItems(tx, 'buyer', await tx.get(avatar), reference,
        {documentId:'same',mediaType},undefined,use), {readOnly:true});
    }
    assert.deepEqual(await canBuy('image'), []);
    assert.deepEqual(await canBuy('video'), [true]);
    // Both direct and legacy links resolve the same Premium video. Only its
    // owner and an existing reservation retain access after expiry.
    const subscription=db.doc('ownerStorage/owner');
    await avatar.collection('videos').doc('same').update({storageTier:'premium',storageTierOwner:'owner'});
    await subscription.update({paidUntil:Date.now()-1});
    const basic=rows.filter(row=>row.media.type==='image');
    assert.deepEqual(await getMediaTimelineOffers.run(input,{}),basic);
    assert.deepEqual((await getMediaTimelineOffers.run({...input,paged:true},{auth:{uid:'buyer'}})).items,basic);
    assert.deepEqual(await getMediaTimelineOffers.run({...reference,use:'reserved'},{}),[]);
    assert.equal((await getMediaTimelineOffers.run(reference,{auth:{uid:'owner'}}))[0].media.url,url('video'));
    assert.deepEqual(await canBuy('video'),[]);
    assert.deepEqual(await canBuy('video','reserved'),[true]);
    await subscription.update({paidUntil:Date.now()+86400000});
    assert.deepEqual(await getMediaTimelineOffers.run(input,{}),rows);
    // Exactly the same scheduled occurrences after an authorized private visit.
    await avatar.update({isPublic:false});
    const membership=avatar.collection('avatarMembers').doc('buyer');
    const credential=avatar.collection('privateAccess').doc('password');
    const timeline=(uid)=>getMediaTimelineOffers.run({...input,paged:true},uid?{auth:{uid}}:{});
    await credential.set({version:'v1'});
    assert.deepEqual((await timeline()).items,rows);
    await credential.set({version:'v1',hash:'fixture'});
    await assert.rejects(timeline(),{code:'permission-denied'});
    await assert.rejects(timeline('buyer'),{code:'permission-denied'});
    await membership.set({joined:true,version:'v1'});
    assert.deepEqual((await timeline('buyer')).items,rows);
    assert.deepEqual(await canBuy('video'),[true]);
    await credential.set({version:'v2',hash:'replacement'});
    await assert.rejects(timeline('buyer'),{code:'permission-denied'});
    await assert.rejects(canBuy('video'),{code:'permission-denied'});
    assert.ok((await timeline('owner')).items.length);
    await membership.update({version:'v2',blocked:true});
    await assert.rejects(timeline('buyer'),{code:'permission-denied'});
    await avatar.update({isPublic:true});
    // Items with the same order in multiple playlists must cross pages exactly once.
    const second = avatar.collection('playlists').doc('second');
    await second.set((await playlist.get()).data());
    await second.collection('timelineAssets').doc('media').set({type:'image',mediaDocumentId:'unique'});
    const batch = db.batch();
    for (let i=0; i<17; i++) {
      batch.set(second.collection('timelineItems').doc(String(i).padStart(2,'0')), {assetId:'media',order:i % 3});
    }
    await batch.commit();
    const buyer = db.doc('users/buyer');
    await buyer.collection('purchased_media').doc('shared').set({avatarId:avatar.id,type:'image',mediaUrl:url('image')});
    async function readPages() {
      const full = await getMediaTimelineOffers.run(input, {auth:{uid:'buyer'}});
      const paged = [];
      let after, pages = 0;
      do {
        const page = await getMediaTimelineOffers.run({...input,paged:true,after}, {auth:{uid:'buyer'}});
        assert.ok(page.items.length <= 8);
        paged.push(...page.items);
        after = page.next;
        assert.ok(++pages < 10);
      } while (after);
      assert.ok(pages > 1);
      assert.deepEqual(paged,full);
      return full;
    }
    const full = await readPages();
    assert.equal(full[0].playlistId,'list');
    // At equal order, priority beats the playlist ID on both sides of a page boundary.
    await second.update({priority:10});
    const expected = [
      ...full.filter(row => row.playlistId === 'second' && row.order === 0),
      ...full.filter(row => row.playlistId === 'list'),
      ...full.filter(row => row.order > 0),
    ];
    assert.deepEqual(await readPages(), expected);
    await second.update({priority:'10'});
    assert.deepEqual(await readPages(), expected);
    await second.update({priority:0});
    await playlist.collection('confirmedItems').doc('previous').set({userId:'buyer',type:'image',mediaId:'unique',mediaUrl:url('unique')});
    const later = await getMediaTimelineOffers.run({...input,paged:true,after:{order:0,playlistId:'second',itemId:'06'}}, {auth:{uid:'buyer'}});
    assert.deepEqual(later.items,[]);
    await playlist.update({timelineEnabled:false});
    assert.deepEqual(await canBuy('video'), []);
  } finally {
    await app.delete();
  }
});
