const {test} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const {getMediaTimelineOffers, publishedItems} = require('../lib/mediaTimeline');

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
    for (const type of ['image','video']) {
      await avatar.collection(type + 's').doc('same').set({id:'shared', isFree:true, url:type});
    }
    await avatar.collection('images').doc('unique').set({url:'unique', isFree:true});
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
    assert.deepEqual(Object.fromEntries(rows.map(row => [row.itemId,row.media.type])), {
      historicalImage:'image', historicalVideo:'video', ordinary:'video', legacyUnique:'image',
    });
    const reference = {...input, playlistId:'list', itemId:'historicalVideo'};
    async function canBuy(mediaType) {
      return db.runTransaction(async tx => publishedItems(tx, 'buyer', await tx.get(avatar), reference,
        {documentId:'same',mediaType}), {readOnly:true});
    }
    assert.deepEqual(await canBuy('image'), []);
    assert.deepEqual(await canBuy('video'), [true]);
    await playlist.update({timelineEnabled:false});
    assert.deepEqual(await canBuy('video'), []);
  } finally {
    await app.delete();
  }
});
