// Run with the Firestore emulator and compiled functions/src/mediaDeletion.ts.
const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const {createRequire} = require('node:module');
const local = createRequire(require.resolve('../functions/package.json'));
const {initializeApp, deleteApp} = local('firebase-admin/app');
const {getFirestore} = local('firebase-admin/firestore');
const {getStorage} = local('firebase-admin/storage');
const {cleanupDeletedMedia, cleanupDeletedAsset, cleanupDeletedObject} = local('./lib/mediaDeletion');
assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^(localhost|127\.0\.0\.1):\d+$/);
const app = initializeApp({projectId: 'demo-hauau-media-delete'});
const db = getFirestore(app);
assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST || '', /^(localhost|127\.0\.0\.1):\d+$/);
after(() => deleteApp(app));

// A versioned local storage double checks exact names and generation preconditions.
function bucketWith(names) {
  const files = new Map(names.map(name => [name, {generation: '17', timeCreated: '2001-01-01T00:00:00Z'}]));
  return {
    name: 'test-bucket', files,
    async getFiles({prefix}) {return [[...files.keys()].filter(n => n.startsWith(prefix)).map(name => this.file(name))];},
    file(name, opts) {return {
      name,
      async exists() {return [files.has(name)];},
      async getMetadata() {
        if (!files.has(name)) throw Object.assign(Error('missing'), {code: 404});
        return [files.get(name)];
      },
      async copy(dest, options) {
        const data = files.get(name);
        if (!data || (opts?.generation && opts.generation !== data.generation)) throw Object.assign(Error('gone'), {code: 404});
        if (files.has(dest.name)) throw Object.assign(Error('exists'), {code: 412});
        files.set(dest.name, {...data, ...options, generation:'42', timeCreated:new Date().toISOString()});
      },
      async delete() {
        if (opts?.generation && opts.generation !== files.get(name)?.generation) return;
        files.delete(name);
      },
    };},
  };
}
const gs = name => 'gs://test-bucket/' + name;

test('delete the selected document, release only its links, keep ambiguous IDs, versions and independent profile fields', async () => {
  const av = db.collection('avatars').doc('delete-links');
  const path = av.path + '/images/';
  const src = path+'original.jpg', thumb = path+'thumbs/field_key_123.jpg';
  const otherThumb = path+'thumbs/field_key_extra_777.jpg', newerThumb = path+'thumbs/field_key_880.jpg';
  const unknown = path+'thumbs/field_key_unrelated_picture.jpg';
  const bucket = bucketWith([src, thumb, otherThumb, newerThumb, unknown]);
  bucket.files.get(newerThumb).timeCreated = '2100-01-01T00:00:00Z';
  const parent = av.collection('playlists').doc('p');
  const assets = parent.collection('timelineAssets'), items = parent.collection('timelineItems');
  const image = av.collection('images').doc('doc-key');
  await Promise.all([
    av.set({imageUrls: [gs(src), 'keep'], avatarImageUrl: gs(src), training: {heroVideoUrl:'keepHero'}, counter: 21}),
    image.set({id: 'field_key', url: gs(src), thumbUrl: gs(thumb)}),
    av.collection('videos').doc('field_key').set({url: gs(av.path + '/videos/original.mp4')}),
    av.collection('images').doc('field_key_extra').set({url:'other'}),
    parent.set({name:'P'}),
    assets.doc('selected').set({mediaId:'field_key', type:'image'}),
    assets.doc('doc-key').set({type:'image'}),
    assets.doc('other').set({mediaId:'field_key', type:'video'}),
    assets.doc('ambiguous').set({mediaId:'field_key'}),
    parent.collection('items').doc('keep').set({mediaId:'field_key'}),
    items.doc('chosen').set({assetId:'selected', type:'image'}),
    items.doc('unrelated').set({assetId:'other', type:'video'}),
    items.doc('direct').set({mediaDocumentId:'doc-key', type:'image'}),
  ]);
  const removed = await image.get(), removedAsset = await assets.doc('selected').get();
  await image.delete();
  const cutoff = Date.now()+1;
  await cleanupDeletedMedia(removed, bucket, cutoff);
  await cleanupDeletedAsset(removedAsset, Date.now()+1);
  await cleanupDeletedMedia(removed, bucket, cutoff);
  assert.deepEqual((await assets.get()).docs.map(d=>d.id).sort(), ['ambiguous', 'other']);
  assert.deepEqual((await items.get()).docs.map(d=>d.id), ['unrelated']);
  assert.equal((await parent.collection('items').doc('keep').get()).exists, true);
  assert.deepEqual((await av.get()).data(), {imageUrls:['keep'],avatarImageUrl:'keep',training:{heroVideoUrl:'keepHero'},counter:21});
  assert.deepEqual([...bucket.files.keys()].sort(),[newerThumb, otherThumb, unknown].sort());
});

test('same-file references, reused media documents and recreated timeline assets survive retries', async () => {
  const av = db.collection('avatars').doc('delete-retry');
  const file = av.path+'/videos/shared.mp4', shared = gs(file);
  const bucket = bucketWith([file]);
  const target = av.collection('videos').doc('a'), other = av.collection('videos').doc('b');
  const p = av.collection('playlists').doc('p'), asset = p.collection('timelineAssets').doc('a'), item = p.collection('timelineItems').doc('item');
  await Promise.all([av.set({videoUrls:[shared],training:{heroVideoUrl:shared}}),target.set({url:shared}),other.set({url:shared}),p.set({}),asset.set({mediaId:'a', type:'video'}),item.set({assetId:'a'})]);
  const removed = await target.get(), assetRemoved = await asset.get();
  await target.delete();
  await cleanupDeletedMedia(removed, bucket, Date.now()+1);
  assert(bucket.files.has(file));
  assert.deepEqual((await av.get()).get('videoUrls'), [shared]);
  await Promise.all([target.set({url: 'replacement'}),asset.set({type:'image',mediaId:'new'})]);
  await cleanupDeletedAsset(assetRemoved, Date.now()+1);
  await cleanupDeletedMedia(removed, bucket, Date.now()+1);
  assert.equal((await item.get()).exists,true);
  assert.equal((await asset.get()).get('mediaId'),'new');
  assert.equal((await target.get()).get('url'),'replacement');
});

test('audio cleanup respects avatar boundaries, and direct deletion skips already recreated objects', async () => {
  const avatar = db.collection('avatars').doc('delete-audio');
  const dir = avatar.path+'/audio/', foreign = 'audio/a/coverImages/image1.jpg';
  const names = [dir+'12345_clip.mp3', dir+'thumbs/a.png', dir+'a/coverImages/image1.jpg',dir+'a/coverImages/thumbs/thumb1.jpg',dir+'12345/coverImages/image5.jpg',foreign];
  const bucket = bucketWith(names);
  const ref = avatar.collection('audios').doc('a');
  await ref.set({url:gs(names[0]), coverImages:[{url:gs(foreign)}]});
  const removed = await ref.get();
  await cleanupDeletedObject(avatar, bucket, names[0], Date.now()+1);
  assert.equal(bucket.files.size,names.length);
  await ref.delete();
  await cleanupDeletedMedia(removed,bucket,Date.now()+1);
  assert.deepEqual([...bucket.files.keys()],[foreign]);
});

test('more than 500 timeline occurrences are removed in chunks and an intermediate Storage failure retries safely', async () => {
  const av = db.collection('avatars').doc('paged');
  const target = av.collection('images').doc('one'), p = av.collection('playlists').doc('p');
  const asset = p.collection('timelineAssets').doc('slot'), items = p.collection('timelineItems');
  const object = av.path+'/images/one.jpg';
  await Promise.all([av.set({}), target.set({url:gs(object)}), p.set({}), asset.set({type:'image',mediaId:'one'})]);
  for(let offset = 0; offset < 505; offset += 300) {
    const batch = db.batch();
    for(let i=offset; i < Math.min(offset+300,505); i++) batch.set(items.doc(String(i)),{assetId:'slot',type:'image'});
    await batch.commit();
  }
  const removed = await target.get(), removedAsset = await asset.get();
  await target.delete();
  const bucket = bucketWith([object]), list = bucket.getFiles.bind(bucket);
  bucket.getFiles = async () => { throw Error('temporary storage failure'); };
  await assert.rejects(cleanupDeletedMedia(removed,bucket,Date.now()+1), /temporary storage failure/);
  assert(bucket.files.has(object));
  bucket.getFiles = list;
  await cleanupDeletedMedia(removed,bucket,Date.now()+1);
  await cleanupDeletedAsset(removedAsset,Date.now()+1);
  assert.equal((await items.get()).size,0);
  assert.equal(bucket.files.size,0);
});

test('real Storage emulator deletes the original, its stored thumbnail and leaves a same-prefix neighbour intact', async () => {
  const bucket = getStorage(app).bucket('demo-hauau-media-delete.appspot.com');
  const avatar = db.collection('avatars').doc('real-storage');
  const target = avatar.collection('documents').doc('guide');
  const other = avatar.collection('documents').doc('guide_extra');
  const directory = avatar.path + '/documents/';
  const original = directory + 'guide.pdf', thumb = directory + 'thumbs/guide_991.png';
  const neighbour = directory + 'thumbs/guide_extra_992.png';
  const url = name => 'http://' + process.env.FIREBASE_STORAGE_EMULATOR_HOST + '/v0/b/' +
    bucket.name + '/o/' + encodeURIComponent(name) + '?alt=media';
  await Promise.all([original, thumb, neighbour].map(name => bucket.file(name).save('fixture')));
  await Promise.all([target.set({url:url(original),thumbUrl:url(thumb)}),other.set({thumbUrl:url(neighbour)})]);
  const removed = await target.get();
  await target.delete();
  await cleanupDeletedMedia(removed, bucket, Date.now()+10);
  assert.deepEqual(await Promise.all([original,thumb,neighbour].map(async name => (await bucket.file(name).exists())[0])), [false,false,true]);
});

test('deleting a trimmed video removes only its last referenced revision and preserves the source bytes', async () => {
  const bucket = getStorage(app).bucket('demo-hauau-media-delete.appspot.com');
  const avatar = db.collection('avatars').doc('trim-lifecycle');
  const videos = avatar.collection('videos');
  const source = avatar.path + '/videos/shared.mp4';
  const revision = avatar.path + '/videos/revisions/0123456789abcdefghij/123456_trimmed.mp4';
  const url = name => 'gs://' + bucket.name + '/' + name;
  await Promise.all([bucket.file(source).save('original'), bucket.file(revision).save('trimmed')]);
  const edited = videos.doc('actual-key');
  const other = videos.doc('other-key');
  await edited.set({id:'legacy-id', url:url(revision), trimSourceUrl:url(source)});
  await other.set({url:url(revision)});
  const first = await edited.get();
  await edited.delete();
  await cleanupDeletedMedia(first, bucket, Date.now()+10);
  assert.equal((await bucket.file(revision).download())[0].toString(), 'trimmed');
  const last = await other.get();
  await other.delete();
  await cleanupDeletedMedia(last, bucket, Date.now()+10);
  assert.equal((await bucket.file(revision).exists())[0], false);
  assert.equal((await bucket.file(source).download())[0].toString(), 'original');
});

test('a storagePath-only owner added during playlist cleanup keeps the original, profile and alternate download URL', async t => {
  const avatar = db.collection('avatars').doc('ownership-during-link-cleanup');
  const original = avatar.path + '/images/original.jpg';
  const thumb = avatar.path + '/images/thumbs/selected_123.jpg';
  const ref = avatar.collection('images').doc('selected');
  const later = avatar.collection('media').doc('new-owner');
  const playlist = avatar.collection('playlists').doc('list');
  const link = playlist.collection('timelineAssets').doc('selected');
  const alternate = 'https://storage.googleapis.com/test-bucket/' + original + '?signature=rotated';
  await Promise.all([
    avatar.set({imageUrls:[alternate], avatarImageUrl:alternate}),
    ref.set({url:gs(original), storagePath:original, thumbUrl:gs(thumb)}),
    playlist.set({}), link.set({mediaDocumentId:ref.id, type:'image'}),
  ]);
  const snapshot = await ref.get();
  await ref.delete();
  const originalTransaction = db.runTransaction.bind(db);
  let attached = false;
  t.mock.method(db, 'runTransaction', async (...args) => {
    const result = await originalTransaction(...args);
    if (!attached && !(await link.get()).exists) {
      attached = true;
      await later.set({storagePath:original});
    }
    return result;
  });
  const bucket = bucketWith([original, thumb]);
  await cleanupDeletedMedia(snapshot, bucket, Date.now()+5);
  assert(attached);
  assert.deepEqual([...bucket.files.keys()], [original]);
  assert.deepEqual((await avatar.get()).data(), {imageUrls:[alternate], avatarImageUrl:alternate});
});

test('fresh ownership protects crop/trim provenance, covers, playlist art and unresolvable historic aliases', async () => {
  const avatar = db.collection('avatars').doc('release-references');
  const ref = avatar.collection('images').doc('physical');
  const directory = avatar.path + '/images/';
  const original = directory + 'source.jpg';
  const paths = Array.from({length:8}, (_, i) => directory + 'thumbs/physical_' + (i + 1) + '.jpg');
  const ambiguous = directory + 'thumbs/old_123_9.jpg';
  const uncertainGeneration = directory + 'thumbs/physical_111.jpg';
  const bucket = bucketWith([original, ...paths, ambiguous, uncertainGeneration]);
  bucket.files.get(uncertainGeneration).timeCreated = 'unknown';
  const [immediate, first, trim, trimFirst, cover, coverThumb, playlistArt, disposable] = paths;
  const sources = avatar.collection('media').doc('independent');
  await ref.set({id:'old', url:gs(original)});
  const snapshot = await ref.get();
  await ref.delete();
  const list = bucket.getFiles.bind(bucket);
  let attached = false;
  bucket.getFiles = async options => {
    if (!attached) {
      attached = true;
      await Promise.all([
        sources.set({cropSourceUrl:gs(immediate), cropOriginalUrl:gs(first),
          trimSourceUrl:gs(trim), trimOriginalUrl:gs(trimFirst),
          coverImages:[{url:gs(cover), thumbUrl:gs(coverThumb)}]}),
        avatar.collection('playlists').doc('independent').set({coverImageUrl:gs(playlistArt)}),
        avatar.collection('images').doc('old_123').set({url:'historical-alias'}),
      ]);
    }
    return list(options);
  };
  await cleanupDeletedMedia(snapshot, bucket, Date.now()+5);
  assert(attached);
  assert.deepEqual([...bucket.files.keys()].sort(), [...paths.filter(path => path !== disposable), ambiguous, uncertainGeneration].sort());
});

test('cleanup pins the inspected generation while a replacement arrives at the same object path', async () => {
  const avatar = db.collection('avatars').doc('newer-generation');
  const ref = avatar.collection('videos').doc('same-name');
  const object = avatar.path + '/videos/a.mp4';
  await ref.set({url:gs(object), storagePath:object});
  const snapshot = await ref.get();
  await ref.delete();
  const bucket = bucketWith([object]);
  const file = bucket.file.bind(bucket);
  let released;
  bucket.file = (name, options) => {
    const result = file(name, options);
    if (name === object && options?.generation) {
      result.delete = async ({ignoreNotFound}) => {
        assert(ignoreNotFound);
        released = options.generation;
        bucket.files.set(name, {generation:'18', timeCreated:'2100-01-01T00:00:00Z'});
        // A generation-addressed GCS delete sees only the previous version.
        if (options.generation === bucket.files.get(name).generation) bucket.files.delete(name);
      };
    }
    return result;
  };
  await cleanupDeletedMedia(snapshot, bucket, Date.now()+5);
  assert.equal(released, '17');
  assert.equal(bucket.files.get(object).generation, '18');
  await cleanupDeletedMedia(snapshot, bucket, Date.now()+5);
  assert.equal(bucket.files.get(object).generation, '18');
});

test('an explicit profile selection after deletion survives a delayed event together with its bytes', async () => {
  const avatar = db.collection('avatars').doc('new-profile-selection');
  const ref = avatar.collection('images').doc('source');
  const object = avatar.path + '/images/source.jpg';
  const sameMillisecond = avatar.path + '/images/thumbs/source_123.jpg';
  const bucket = bucketWith([object, sameMillisecond]);
  await ref.set({url:gs(object)});
  const snapshot = await ref.get();
  const deleted = await ref.delete();
  const cutoff = deleted.writeTime.toMillis();
  bucket.files.get(sameMillisecond).timeCreated = new Date(cutoff).toISOString();
  // Firestore may retain the original update time for repeated identical
  // writes. Place this edit in a later millisecond before issuing it once.
  await new Promise(resolve => setTimeout(resolve, 10));
  const newer = await avatar.set({imageUrls:[gs(object)], avatarImageUrl:gs(object)});
  assert(newer.writeTime.toMillis() > cutoff);
  await cleanupDeletedMedia(snapshot, bucket, cutoff);
  assert.equal((await avatar.get()).get('avatarImageUrl'), gs(object));
  assert.deepEqual([...bucket.files.keys()], [object, sameMillisecond]);
});

test('a private cover revision belongs to its physical document while a live cover reference still takes priority', async () => {
  const avatar = db.collection('avatars').doc('private-cover-owner');
  const owner = avatar.collection('audios').doc('physical');
  const old = avatar.path + '/audio/physical/coverImages/revisions/0123456789abcdefghij/';
  const kept = old + 'image1.jpg', released = old + 'thumb1.jpg';
  const bucket = bucketWith([kept, released]);
  await owner.set({id:'old', url:'legacy'});
  const snapshot = await owner.get();
  await owner.delete();
  await avatar.collection('audios').doc('elsewhere').set({id:'physical', coverImages:[{url:gs(kept)}]});
  await cleanupDeletedMedia(snapshot, bucket, Date.now()+5);
  assert.deepEqual([...bucket.files.keys()], [kept]);
});

test('a new reference in the actual GCS delete interval recovers its exact bytes and download token', async () => {
  const bucket = getStorage(app).bucket('demo-hauau-media-delete.appspot.com');
  const avatar = db.collection('avatars').doc('release-race');
  const path = avatar.path + '/images/file.jpg', file = bucket.file(path);
  const source = avatar.collection('images').doc('removed'), neighbour = avatar.collection('images').doc('new');
  const token = require('node:crypto').randomUUID(), bytes = Buffer.from([1, 3, 5, 7]);
  await file.save(bytes, {metadata:{contentType:'image/jpeg', metadata:{firebaseStorageDownloadTokens:token, sourceTag:'old'}}});
  const url = 'gs://' + bucket.name + '/' + path;
  await source.set({url});
  const snap = await source.get();
  await source.delete();
  const open = bucket.file.bind(bucket);
  let inserted = false;
  bucket.file = (name, options) => {
    const result = open(name, options);
    if (name === path && options?.generation) {
      const remove = result.delete.bind(result);
      result.delete = async (...args) => {
        await neighbour.set({url, storagePath:path});
        inserted = true;
        return remove(...args);
      };
    }
    return result;
  };
  await cleanupDeletedMedia(snap, bucket, Date.now() + 30);
  assert(inserted);
  assert.equal((await neighbour.get()).get('url'), url);
  const [metadata] = await file.getMetadata();
  assert.equal(metadata.contentType, 'image/jpeg');
  assert.equal(metadata.metadata.sourceTag, 'old');
  assert.equal(metadata.metadata.firebaseStorageDownloadTokens, token);
  assert.deepEqual((await file.download())[0], bytes);
});

test('retry restores a referenced generation after loss of the delete response', async () => {
  const avatar = db.collection('avatars').doc('pending-release-retry');
  const doc = avatar.collection('documents').doc('old'), path = avatar.path + '/documents/one.pdf';
  const bucket = bucketWith([path]);
  await doc.set({url:gs(path)});
  const snap = await doc.get();
  await doc.delete();
  const cutoff = Date.now() + 20;
  const open = bucket.file.bind(bucket);
  let injected = false;
  bucket.file = (name, options) => {
    const file = open(name, options);
    if (name === path && options?.generation) {
      const remove = file.delete;
      file.delete = async (...args) => {
        await remove(...args);
        if (!injected) {
          injected = true;
          await avatar.collection('documents').doc('new').set({url:gs(path)});
          throw Error('lost acknowledgement');
        }
      };
    }
    return file;
  };
  await assert.rejects(cleanupDeletedMedia(snap,bucket,cutoff), /lost acknowledgement/);
  assert.equal(bucket.files.has(path), false);
  await assert.rejects(cleanupDeletedMedia(snap,bucket,cutoff), /still in progress/);
  assert(bucket.files.has(path), 'early retry serves the referenced file again');
  for (const [key, data] of bucket.files) if (key.startsWith('protectedMediaCleanup/')) data.timeCreated='2001-01-01T00:00:00Z';
  await cleanupDeletedMedia(snap,bucket,cutoff);
  assert.deepEqual([...bucket.files.keys()],[path]);
});
