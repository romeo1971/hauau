const {test} = require('node:test');
const assert = require('node:assert/strict');
const {promisify} = require('node:util');
const run = promisify(require('node:child_process').execFile);
const ffmpeg = require('ffmpeg-static');
const fs = require('node:fs/promises');
const {join} = require('node:path');
const {tmpdir} = require('node:os');
const admin = require('firebase-admin');
const sharp = require('sharp');
const PDFDocument = require('pdfkit');
const {declareFixtureMusicRights} = require('./music_rights_fixture.cjs');
const {getMediaOfferPreview, previewSeconds} = require('../lib/mediaOfferPreview');
const {getMediaTimelineOffers} = require('../lib/mediaTimeline');
const {offerPreviewPath} = require('../lib/mediaPricing');
const {cleanupDeletedMedia} = require('../lib/mediaDeletion');

test('preview duration matches the original player bounds including short clips', () => {
  assert.deepEqual([2, 12, 80, 240].map(previewSeconds), [2, 5, 12, 25]);
});

test('real paid samples are playable, clipped, source-versioned and only made on opening',
  {skip:!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_STORAGE_EMULATOR_HOST}, async () => {
  assert.match(process.env.FIRESTORE_EMULATOR_HOST, /^127\.0\.0\.1:\d+$/);
  assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST, /^127\.0\.0\.1:\d+$/);
  admin.initializeApp({projectId:'demo-media-actions', storageBucket:'demo-media-actions.appspot.com'});
  const bucket = admin.storage().bucket(), db = admin.firestore();
  const work = await fs.mkdtemp(join(tmpdir(),'hauau-preview-test-'));
  const avatar = db.collection('avatars').doc(), owner = db.collection('users').doc(), buyer = db.collection('users').doc();
  const auth = {auth:{uid:buyer.id}};
  const list = avatar.collection('playlists').doc('list');
  const source = name => bucket.file('avatars/' + avatar.id + '/' + name);
  const stored = file => 'gs://' + bucket.name + '/' + file.name;
  const file = name => join(work,name);
  const ready = [];
  try {
    await avatar.set({userId:owner.id, isPublic:true});
    await buyer.set({credits:2});
    await list.set({weeklySchedules:[{weekday:new Date().getUTCDay() || 7}]});
    async function publish(type, name, thumbUrl) {
      const input = source(name);
      const key = name.split('/').pop();
      const doc = avatar.collection(type + 's').doc(key);
      const row = {id:'legacy-' + key, mediaId:'legacy-' + key, type, mediaDocumentId:doc.id};
      await doc.set({id:row.id, url:stored(input), price:2, ...(thumbUrl ? {thumbUrl} : {})});
      await list.collection('timelineAssets').doc(key).set(row);
      await list.collection('timelineItems').doc(key).set({...row, order:ready.length, assetId:key});
      const args = {avatarId:avatar.id, mediaType:type, mediaId:row.id, documentId:doc.id, playlistId:list.id,itemId:key};
      const entry = {doc, input, args, cache:bucket.file(offerPreviewPath(avatar.id,type,doc.id))};
      ready.push(entry);
      return entry;
    }
    const audio = await publish('audio','audio/original.wav');
    const video = await publish('video','videos/original.mp4');
    const picture = await publish('image','images/original.png');
    const doc = await publish('document','documents/private.pdf',
      'https://storage.googleapis.com/' + bucket.name + '/avatars/' + avatar.id + '/documents/private.pdf?token=another');
    const generate = (...args) => run(ffmpeg, ['-hide_banner','-loglevel','error','-y',...args]);
    const sine = length => generate('-f','lavfi','-i','sine=frequency=440:sample_rate=16000','-t',String(length),file('input.wav'));
    await sine(80);
    await generate('-f','lavfi','-i','color=c=green:s=160x90:r=5','-f','lavfi','-i','sine=frequency=222:sample_rate=16000',
      '-t','240','-c:v','libx264','-threads','2','-preset','ultrafast','-c:a','aac','-pix_fmt','yuv420p',file('input.mp4'));
    await sharp({create:{width:1200,height:800,channels:3,background:'orange'}})
      .composite([{input:{create:{width:600,height:800,channels:3,background:'black'}},left:0,top:0}])
      .png().toFile(file('input.png'));
    await Promise.all([['input.wav',audio], ['input.mp4',video], ['input.png',picture]].map(([name,row]) =>
      bucket.upload(file(name),{destination:row.input.name})));
    const pdf = new PDFDocument();
    pdf.text('Private document');
    pdf.end();
    await doc.input.save(Buffer.concat(await pdf.toArray()),{contentType:'application/pdf'});
    const declare = (row,claim) => declareFixtureMusicRights({
      ...row.args, expectedUrl:stored(row.input), sellerId:owner.id,
    },claim);
    const originalMusic = {kind:'direct', territories:['WORLD']};
    await Promise.all([declare(audio,originalMusic),declare(video,originalMusic),declare(doc,{kind:'noMusic'})]);
    // The old standalone PNG remains eligible based on its real bytes.
    const media = (await getMediaTimelineOffers.run({avatarId:avatar.id}, auth)).map(row=>row.media);
    assert.equal(media.length,4);
    const guestMedia = await getMediaTimelineOffers.run({avatarId:avatar.id}, {});
    assert.deepEqual(guestMedia.map(row=>row.media.id),media.map(item=>item.id));
    assert.equal(guestMedia.find(row=>row.documentId===picture.doc.id).previewOnly,true);
    assert.ok((await Promise.all(ready.map(row => row.cache.exists()))).every(([exists]) => !exists));
    const declared = (await audio.doc.get()).get('musicRights');
    await audio.doc.update({musicRights:admin.firestore.FieldValue.delete()});
    const repeat = list.collection('timelineItems').doc('second-play');
    await repeat.set({assetId:audio.args.itemId,activity:true,order:60,delaySec:60});
    const guestPage = await getMediaTimelineOffers.run({avatarId:avatar.id,paged:true},{});
    const songs = guestPage.items.filter(row=>row.documentId===audio.doc.id);
    assert.equal(songs.length,2);
    assert.ok(songs.every(row=>row.previewOnly && !row.sellerReady && !row.cardSellerReady && !row.media.url));
    const guestClip = await getMediaOfferPreview.run({...audio.args,itemId:repeat.id},{});
    assert.match(guestClip.url,/^data:audio\/mpeg;base64,/);
    await list.update({timelineEnabled:false});
    await assert.rejects(getMediaOfferPreview.run({...audio.args,knownVersion:guestClip.version},{}), /veröffentlicht/);
    await list.update({timelineEnabled:true});
    await avatar.update({isPublic:false});
    assert.match((await getMediaOfferPreview.run(audio.args,{})).url,/^data:audio\/mpeg;base64,/);
    const credential = avatar.collection('privateAccess').doc('password');
    await credential.set({version:'v1',hash:'fixture'});
    await assert.rejects(getMediaOfferPreview.run(audio.args,{}), {code:'permission-denied'});
    await credential.delete();
    await avatar.update({isPublic:true});
    await repeat.delete();
    await audio.doc.update({musicRights:declared,isFree:true});
    const gift = (await getMediaTimelineOffers.run({avatarId:avatar.id,paged:true},{})).items.find(row=>row.documentId===audio.doc.id);
    assert.ok(gift.media.isFree && gift.sellerReady && !gift.cardSellerReady && !gift.previewOnly);
    await audio.doc.update({'musicRights.societyRegistered':admin.firestore.FieldValue.delete(),isFree:true});
    const sampleOnly = (await getMediaTimelineOffers.run({avatarId:avatar.id}, {})).find(row=>row.documentId===audio.doc.id);
    assert.equal(sampleOnly.previewOnly,true);
    assert.equal(sampleOnly.sellerReady,false);
    assert.equal(sampleOnly.media.url,'');
    assert.match((await getMediaOfferPreview.run(audio.args, {})).url,/^data:audio\/mpeg;base64,/);
    await audio.doc.update({'musicRights.societyRegistered':false,isFree:false});
    await picture.doc.update({musicRights:{kind:'unknown'}});
    const unavailable = await getMediaTimelineOffers.run({avatarId:avatar.id}, {});
    assert.deepEqual(unavailable.map(row=>row.documentId),[audio,video,doc].map(row=>row.doc.id));
    const visible = (await getMediaTimelineOffers.run({avatarId:avatar.id,paged:true}, {})).items.find(row=>row.documentId===picture.doc.id);
    assert.ok(visible.metadataOnly && visible.previewOnly && !visible.sellerReady && !visible.media.url && !visible.media.thumbUrl);
    assert.deepEqual(visible.media.coverImages,[]);
    await picture.doc.update({musicRights:admin.firestore.FieldValue.delete()});
    assert.ok(media.every(row => !row.url && !row.thumbUrl));
    await assert.rejects(getMediaOfferPreview.run({...audio.args,creatorPreview:true}, {}), /Anmeldung/);
    await assert.rejects(getMediaOfferPreview.run({...audio.args,itemId:video.doc.id}, {}), /veröffentlicht/);
    await assert.rejects(getMediaOfferPreview.run({...audio.args,itemId:video.doc.id}, auth), /veröffentlicht/);
    await assert.rejects(getMediaOfferPreview.run(doc.args, auth), /nicht verfügbar/);
    const request = row => getMediaOfferPreview.run(row.args, auth);
    const [left,right,videoPreview,imagePreview] = await Promise.all([request(audio), getMediaOfferPreview.run(audio.args, {}), request(video), request(picture)]);
    assert.equal(left.url,right.url);
    for (const [result,mime] of [[left,'audio/mpeg'],[videoPreview,'video/mp4'],[imagePreview,'image/jpeg']]) {
      assert.ok(result.url.startsWith('data:' + mime + ';base64,'));
    }
    const warmAudio = {...audio.args, knownVersion:left.version};
    assert.deepEqual(await getMediaOfferPreview.run(warmAudio, auth), {version:left.version,unchanged:true});
    async function fetchTo(url, output) {
      const r = await fetch(url);
      assert.equal(r.status,200);
      await fs.writeFile(output,Buffer.from(await r.arrayBuffer()));
    }
    async function seconds(path) {
      // Decode the returned bytes independently and read the last output timestamp.
      const {stdout} = await run(ffmpeg,['-hide_banner','-loglevel','error','-i',path,'-progress','pipe:1','-f','null','-']);
      return Number([...stdout.matchAll(/out_time_us=(\d+)/g)].pop()[1])/1e6;
    }
    await Promise.all([fetchTo(left.url,file('a.mp3')), fetchTo(videoPreview.url,file('v.mp4')), fetchTo(imagePreview.url,file('pic.jpg'))]);
    assert.ok(Math.abs((await seconds(file('a.mp3')))-12) < .15);
    assert.ok(Math.abs((await seconds(file('v.mp4')))-25) < .15);
    assert.equal((await sharp(file('pic.jpg')).metadata()).width,480);
    assert.equal((await sharp(file('pic.jpg')).metadata()).format,'jpeg');
    const {creatorMedia}=require('../lib/creatorLandingPages');
    const listing=await creatorMedia(owner.id,{avatarId:avatar.id});
    const row=listing.items.find(item=>item.documentId===picture.doc.id);
    const ownInput={avatarId:avatar.id,mediaType:'image',mediaId:row.mediaId,documentId:row.documentId,version:row.version,creatorPreview:true};
    const ownPreview=await getMediaOfferPreview.run({...ownInput,displayImage:true},{auth:{uid:owner.id}});
    const ownImage=await sharp(Buffer.from(ownPreview.url.split(',')[1],'base64')).metadata();
    assert.equal(ownImage.width,1200);
    assert.equal(ownImage.height,800);
    await assert.rejects(getMediaOfferPreview.run({...ownInput,displayImage:true},auth));
    let storefrontPhoto=row;
    if(process.platform==='darwin'){
      // Produce real HEVC/HEIF input using the system codec, as on an iPhone.
      await run('/usr/bin/sips',['-s','format','heic',file('input.png'),'--out',file('photo.heic')]);
      const heic=await publish('image','images/photo.heic');
      await bucket.upload(file('photo.heic'),{destination:heic.input.name});
      await declare(heic,{kind:'noMusic'});
      const {items}=await creatorMedia(owner.id,{avatarId:avatar.id});
      const item=items.find(entry=>entry.documentId===heic.doc.id);
      storefrontPhoto=item;
      for(const displayImage of [false,true]){
        const result=await getMediaOfferPreview.run({...item,creatorPreview:true,displayImage},{auth:{uid:owner.id}});
        const decoded=await sharp(Buffer.from(result.url.split(',')[1],'base64')).metadata();
        assert.equal(decoded.format,'jpeg');assert.equal(decoded.width,displayImage?1200:960);assert.equal(decoded.height,displayImage?800:640);
      }
    }
    // Exercise the same guest callable as the storefront with real derivatives.
    // A thumbnail pointing at the PDF itself must never return document bytes.
    const page=db.collection('ownerCampaigns').doc();
    const entries=[storefrontPhoto];
    let cursor=listing.next;
    while(cursor){
      const part=await creatorMedia(owner.id,{avatarId:avatar.id,cursor});
      entries.push(...part.items);
      cursor=part.next;
    }
    assert.equal(entries.length,4);
    await page.set({pageKind:'creator',creator:owner.id,avatarId:avatar.id,
      published:true,status:'creatorPublished',items:entries});
    const open=type=>getMediaOfferPreview.run({...entries.find(item=>item.mediaType===type),campaignId:page.id},{});
    assert.deepEqual(await open('document'),{details:true});
    const thumb=source('documents/thumbs/book.png');
    await thumb.save(await fs.readFile(file('input.png')),{resumable:false,contentType:'image/png'});
    await doc.doc.update({thumbUrl:stored(thumb)});
    const [photo,clip,song,book]=await Promise.all(['image','video','audio','document'].map(open));
    assert.ok(book.url.startsWith('data:image/png;base64,'));
    assert.ok(photo.url.startsWith('data:image/jpeg;base64,'));
    const warmPhoto={...storefrontPhoto,campaignId:page.id,knownVersion:photo.version};
    const ownerTile=await getMediaOfferPreview.run({...storefrontPhoto,creatorPreview:true},{auth:{uid:owner.id}});
    assert.ok(photo.url===ownerTile.url,'Guest and creator see the same checked JPEG');
    assert.deepEqual(await getMediaOfferPreview.run(warmPhoto,{}),{unchanged:true,version:photo.version});
    assert.equal((await getMediaOfferPreview.run({...warmPhoto,knownVersion:'old'},{})).url,photo.url);
    const sample=sharp(Buffer.from(photo.url.split(',')[1],'base64'));
    assert.equal((await sample.metadata()).width,960);
    const edge=await sample.extract({left:478,top:300,width:4,height:1}).removeAlpha().raw().toBuffer();
    assert.ok(edge[9]-edge[0]>180,'A sharp transition survives in the public photo');
    assert.equal((await getMediaOfferPreview.run({...warmPhoto,displayImage:true,knownVersion:'old'},auth)).url,photo.url);
    const publicFile=avatar.collection('images').doc(storefrontPhoto.documentId);
    await publicFile.update({isFree:true});
    assert.deepEqual(await getMediaOfferPreview.run(warmPhoto,{}),{unchanged:true,version:photo.version});
    await publicFile.update({bundleOnlyIds:['bundle']});
    assert.equal((await open('image')).url,photo.url);
    await publicFile.update({isFree:false,bundleOnlyIds:[]});
    assert.ok(clip.url===videoPreview.url);
    assert.ok(song.url.startsWith('data:audio/mpeg;base64,'));
    await fetchTo(song.url,file('campaign.mp3'));
    assert.ok(Math.abs((await seconds(file('campaign.mp3')))-20)<.15);
    await page.update({published:false});
    await assert.rejects(getMediaOfferPreview.run(warmPhoto,{}),{code:'permission-denied'});
    for(const entry of entries)await assert.rejects(open(entry.mediaType),{code:'permission-denied'});
    const old = (await audio.cache.getMetadata())[0].generation;
    await request(audio);
    assert.equal((await audio.cache.getMetadata())[0].generation,old);
    await sine(12);
    await bucket.upload(file('input.wav'),{destination:audio.input.name});
    const newClip = await getMediaOfferPreview.run(warmAudio, auth);
    assert.notEqual(newClip.version,left.version);
    const changed = (await getMediaTimelineOffers.run({avatarId:avatar.id},{})).find(row=>row.documentId===audio.doc.id);
    assert.equal(changed.previewOnly,true);
    await declare(audio,originalMusic);
    const replacement = await getMediaOfferPreview.run(warmAudio, auth);
    assert.notEqual(replacement.version, left.version);
    assert.notEqual((await audio.cache.getMetadata())[0].generation,old);
    await fetchTo(replacement.url,file('new.mp3'));
    assert.ok(Math.abs((await seconds(file('new.mp3')))-5) < .15);
    await list.update({timelineEnabled:false});
    await assert.rejects(request(video), /veröffentlicht/);
    await assert.rejects(getMediaOfferPreview.run({...video.args,knownVersion:videoPreview.version}, auth), /veröffentlicht/);
    await list.update({timelineEnabled:true});
    await list.collection('timelineAssets').doc(video.doc.id).delete();
    await assert.rejects(request(video), /veröffentlicht/);
    const deleted = await audio.doc.get();
    await audio.doc.delete();
    await cleanupDeletedMedia(deleted,bucket,Date.now()+1);
    assert.equal((await audio.cache.exists())[0],false);
  } finally {
    // All Firebase fixtures use this run's unique avatar. The emulator owns them.
    await fs.rm(work,{recursive:true,force:true});
    await admin.app().delete();
  }
});

test('admin image preview survives a new client and follows source, role and document changes',
  {skip:!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_STORAGE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST}, async () => {
  for (const host of [process.env.FIRESTORE_EMULATOR_HOST,process.env.FIREBASE_STORAGE_EMULATOR_HOST,process.env.FIREBASE_AUTH_EMULATOR_HOST]) {
    assert.match(host,/^127\.0\.0\.1:\d+$/);
  }
  const app=admin.initializeApp({projectId:'demo-media-actions',storageBucket:'demo-media-actions.appspot.com'});
  try {
    const db=admin.firestore(), bucket=admin.storage().bucket(), avatar=db.collection('avatars').doc();
    const photo=avatar.collection('images').doc('photo'), source=bucket.file('avatars/'+avatar.id+'/images/photo.jpg');
    const user=await admin.auth().createUser({email:avatar.id+'@example.invalid',emailVerified:true});
    const role=db.doc('campaignAdmins/'+user.uid);
    await role.set({appointedBy:'fixture'});
    await avatar.set({userId:'fixture-owner'});
    const data={id:photo.id,url:'gs://'+bucket.name+'/'+source.name};
    await photo.set(data);
    const upload=async color=>source.save(await sharp({create:{width:1620,height:1080,channels:3,background:color}}).jpeg().toBuffer());
    const preview=(knownVersion,displayImage=false)=>getMediaOfferPreview.run({avatarId:avatar.id,mediaType:'image',mediaId:photo.id,
      documentId:photo.id,adminMediaView:true,adminPreview:true,knownVersion,displayImage},{auth:{uid:user.uid}});
    await upload('red');
    const [first,parallel]=await Promise.all([preview(),preview()]);
    assert.equal(first.url,parallel.url);
    const cache=bucket.file(offerPreviewPath(avatar.id,'image',photo.id,'admin-image'));
    const [stored]=await cache.getMetadata();
    assert.equal((await preview()).url,first.url);
    assert.equal((await cache.getMetadata())[0].generation,stored.generation);
    assert.deepEqual(await preview(first.version),{unchanged:true,version:first.version});
    assert.equal((await bucket.file(offerPreviewPath(avatar.id,'image',photo.id)).exists())[0],false);
    await upload('blue');
    const updated=await preview(first.version);
    assert.notEqual(updated.url,first.url);
    const detail=await preview(undefined,true);
    const dimensions=await sharp(Buffer.from(detail.url.split(',')[1],'base64')).metadata();
    assert.equal(dimensions.width,1620);
    assert.equal(dimensions.height,1080);
    assert.deepEqual(await preview(detail.version,true),{unchanged:true,version:detail.version});
    await role.delete();
    await assert.rejects(preview(detail.version,true),/Admin required/);
    await assert.rejects(preview(updated.version),/Admin required/);
    const deleted=await photo.get();
    await photo.delete();
    await photo.set(data);
    await cleanupDeletedMedia(deleted,bucket,Date.now());
    assert.equal((await cache.exists())[0],false);
    assert.equal((await bucket.file(offerPreviewPath(avatar.id,'image',photo.id,'admin-display-image')).exists())[0],false);
  } finally { await app.delete(); }
});
