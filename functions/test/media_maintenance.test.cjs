const test = require('node:test');
const assert = require('node:assert/strict');
const {attachVideoPoster, mediaDocuments, needsVideoPoster, publishImageThumbnail, repairDocumentThumbs,
  repairOriginalName, repairVideoDocuments, restoreSelectedProfileCover, updateUnchanged} = require('../lib/mediaMaintenance');

test('thumbnail input belongs to the current avatar and declared object', () => {
  const {avatarImageObject} = require('../lib/mediaMaintenance');
  const path = 'avatars/a/images/example.jpg';
  assert.equal(avatarImageObject(url(path), bucketName, 'a', path), path);
  assert.equal(avatarImageObject(signed(path), bucketName, 'a'), path);
  assert.equal(avatarImageObject(url(path), bucketName, 'b'), null);
  assert.equal(avatarImageObject(url(path), bucketName, 'a', path+'2'), null);
  assert.equal(avatarImageObject('gs://other/'+path, bucketName, 'a'), null);
  assert.equal(avatarImageObject(url('avatars/a/images/../other'), bucketName, 'a'), null);
});
const base = 'avatars/avatar';
const bucketName = 'example.test';
const url = object => 'https://firebasestorage.googleapis.com/v0/b/' + bucketName +
  '/o/' + encodeURIComponent(object) + '?alt=media&token=fixture';
const signed = object => 'https://storage.googleapis.com/' + bucketName + '/' +
  object.split('/').map(encodeURIComponent).join('/') + '?signature=fixture';

// The transaction hook inserts an edit after discovery and before the authoritative
// read. Creates enforce nonexistence, and updates cannot recreate a deleted row.
function fixture() {
  const rows = new Map(), files = new Map(), statReads = [];
  let version = 0, beforeTransaction;
  const timestamp = value => ({value, toMillis: () => value, isEqual: other => value === other?.value});
  function put(path, data) {
    const old = rows.get(path);
    rows.set(path, {data: {...data}, created: old?.created ?? ++version, updated: ++version});
  }
  function snapshot(ref) {
    const row = rows.get(ref.path);
    return {ref, id: ref.id, exists: !!row, createTime: row && timestamp(row.created),
      updateTime: row && timestamp(row.updated),
      get: field => field.split('.').reduce((value, key) => value?.[key], row?.data)};
  }
  function collection(path) {
    return {id: path.split('/').at(-1), path, select() { return this; },
      doc(id) {return ref(path + '/' + id);},
      async get() {
        const docs = [...rows.keys()].filter(key => key.startsWith(path + '/') &&
          !key.slice(path.length + 1).includes('/')).map(key => snapshot(ref(key)));
        return {docs};
      }};
  }
  const db = {
    async runTransaction(callback) {
      const hook = beforeTransaction;
      beforeTransaction = undefined;
      if (hook) hook();
      const writes = [];
      const result = await callback({
        get: async object => object.get(),
        update: (ref, data) => {
          assert(rows.has(ref.path), 'updated missing doc');
          writes.push(() => put(ref.path, {...rows.get(ref.path).data, ...data}));
        },
        create: (ref, data) => {
          assert(!rows.has(ref.path), 'overwrote existing doc');
          writes.push(() => put(ref.path, data));
        },
      });
      for (const apply of writes) apply();
      return result;
    },
  };
  function ref(path) {
    const parts = path.split('/');
    return {path, id: parts.at(-1), firestore: db, parent: collection(parts.slice(0, -1).join('/')),
      get() {return snapshot(this);}, collection: name => collection(path + '/' + name)};
  }
  const bucket = {
    name: bucketName,
    file(name, options) {
      const metadata = files.get(name);
      return {name, bucket, metadata,
        async setMetadata(update) {
          assert.deepEqual(options.preconditionOpts, {
            ifGenerationMatch: metadata.generation, ifMetagenerationMatch: metadata.metageneration,
          });
          Object.assign(metadata.metadata, update.metadata);
        },
        async getMetadata() {
          statReads.push(name);
          if (!metadata) throw Object.assign(Error('absent'), {code: 404});
          return [metadata];
        },
        async getSignedUrl() {return [signed(name)];},
      };
    },
    async getFiles({prefix}) {
      return [[...files.keys()].filter(key => key.startsWith(prefix)).map(key => this.file(key))];
    },
  };
  const addFile = (name, metadata = {}) => files.set(name, {
    timeCreated: '2020-06-01T00:00:00Z', generation:'42', metageneration:'7', metadata,
  });
  return {rows, files, statReads, put, ref, addFile, avatar: ref(base), bucket,
    race(action) {beforeTransaction = action;}};
}

test('gallery creates and cover repair only publish explicitly selected profile images', async () => {
  const f = fixture(), paid = url(base+'/images/paid.jpg'), selected = 'https://profile.invalid/published-cover.jpg';
  f.put(base+'/images/first', {url:paid, price:12});
  f.addFile(base+'/images/paid.jpg');
  for (const isPublic of [true,false]) {
    f.put(base, {isPublic, imageUrls:[]});
    assert.equal(await restoreSelectedProfileCover(f.avatar.get(), f.bucket, paid),'noImageFound');
    assert.equal(await restoreSelectedProfileCover(f.avatar.get(), f.bucket),'noImageFound');
    assert.equal(f.rows.get(base).data.avatarImageUrl, undefined);
  }
  f.put(base,{imageUrls:[selected]});
  assert.equal(await restoreSelectedProfileCover(f.avatar.get(), f.bucket, paid),'unchanged');
  assert.equal(await restoreSelectedProfileCover(f.avatar.get(), f.bucket, selected),'setFromProfile');
  assert.equal(f.rows.get(base).data.avatarImageUrl, selected);
  f.put(base, {imageUrls:[selected]});
  f.race(() => f.put(base, {imageUrls:[]}));
  assert.equal(await restoreSelectedProfileCover(f.avatar.get(), f.bucket), 'changed');
  assert.equal(f.rows.get(base).data.avatarImageUrl, undefined);
  f.put(base,{imageUrls:[selected]});
  assert.equal(await restoreSelectedProfileCover(f.avatar.get(), f.bucket),'setFromProfile');
  assert.equal(f.rows.get(base).data.avatarImageUrl, selected);
});

test('repairs referenced originals once and leaves legacy aliases, revisions and unclaimed objects untouched', async () => {
  const f = fixture();
  const video = name => base + '/videos/' + name;
  const direct = video('1700000000000_Beam.MOV'), old = video('1700000000001_Poster.mp4');
  const names = [direct, old, video('1700000000002_B.mp4'), video('1700000000003_C.webm'),
    video('1700000000004_D.mp4'), video('1700000000005_E.mp4'), video('1700000000005_F.mp4'),
    video('1700000000006_trimmed.mp4'), video('trimmed_1700000000007.mp4'),
    video('revisions/abcdefghijklmnopqrst/1700000000010_trimmed.mp4'),
    video('thumbs/1700000000011_x.mp4'), video('1700000000012_G.mp4'), video('1700000000014_pretrim.mp4')];
  for (const name of names) f.addFile(name);
  f.addFile(direct, {mediaId: 'canonical', type: 'video', originalFileName: 'Bålk one.MOV'});
  f.addFile(video('1700000000013_orphan.mp4'), {mediaId: 'unclaimed', type: 'video'});
  f.put(base, {videoUrls: [...names.map(signed), url(direct)], training: {heroVideoUrl: url(old)}});
  f.put(base + '/videos/actual-id', {id: '1700000000002', url: signed(video('another.mp4')), price: 24});
  f.put(base + '/videos/another-id', {storagePath: names[3], tags: ['custom']});
  f.put(base + '/media/legacy', {url: url(names[4]), id: 'not-the-prefix'});
  f.put(base + '/videos/trimmed-document', {url: url(names[9]), trimSourceUrl: url(names[11])});
  f.put(base + '/videos/twice-trimmed', {url: url(names[9]), trimSourceUrl: url(names[7]), trimOriginalUrl: url(names[12])});
  const before = new Map(f.rows);
  const originalFiles = new Map(f.files);
  const outcome = await repairVideoDocuments(f.avatar.get(), f.bucket);
  assert.deepEqual(outcome.created.map(item => item.id).sort(), ['1700000000001', 'canonical']);
  assert.equal(f.rows.get(base + '/videos/canonical').data.originalFileName, 'Bålk one.MOV');
  assert.equal(f.rows.get(base + '/videos/canonical').data.storagePath, direct);
  assert.equal(f.rows.get(base + '/videos/1700000000001').data.url, url(old));
  for (const [key, row] of before) assert.deepEqual(f.rows.get(key), row);
  assert.equal(f.rows.size, before.size + 2);
  assert.deepEqual(f.files, originalFiles);
  assert(!f.statReads.some(name => name.includes('/revisions/') || /trimmed|orphan|\/thumbs\//.test(name)));
  assert.deepEqual((await repairVideoDocuments(f.avatar.get(), f.bucket)).created, []);
});

test('concurrent profile change, alias claim and create win over a repair', async () => {
  for (const change of ['profile', 'alias', 'document']) {
    const f = fixture(), object = base + '/videos/1234_a.mp4';
    f.addFile(object);
    f.put(base, {videoUrls: [url(object)]});
    f.race(() => {
      if (change === 'profile') f.put(base, {videoUrls: []});
      else if (change === 'alias') f.put(base + '/videos/business', {id: '1234', price: 17});
      else f.put(base + '/videos/1234', {title: 'concurrent upload', price: 17});
    });
    const outcome = await repairVideoDocuments(f.avatar.get(), f.bucket);
    assert.deepEqual(outcome.created, []);
    assert.deepEqual(f.rows.get(base + '/videos/1234')?.data,
      change === 'document' ? {title: 'concurrent upload', price: 17} : undefined);
    if (change === 'alias') assert.equal(f.rows.get(base + '/videos/business').data.price, 17);
    assert(f.files.has(object));
  }
});

test('only one old document thumbnail with a unique owner is attached; all objects survive', async () => {
  const f = fixture(), prefix = base + '/documents/thumbs/';
  const rows = ['canonical', 'neighbour', 'foo', 'foo_123', 'busy', 'competing', 'bad', 'old', 'claimed', 'cross-type'];
  for (const id of rows) f.put(base + '/documents/' + id, {id, type: 'video', url: 'https://example.test/' + id, aspectRatio: 2});
  f.put(base + '/documents/canonical', {id: 'business-id', type: 'audio', url: 'https://example.test/book.pdf', aspectRatio: 2});
  f.put(base + '/documents/bad', {id: 'x/y', url: 'https://example.test/bad.pdf'});
  const names = ['business-id_121.jpg', 'neighbourExtra_1.jpg', 'foo_123_456.jpg',
    'busy_12345Abcde12345Abcde.png', 'competing_1.png', 'competing_2.png', 'x/y_4.png',
    'old_4.png', 'claimed_1.jpg', 'unrelated_1.png', 'cross-type_1.jpg'];
  names.forEach(name => f.addFile(prefix + name));
  f.addFile(prefix + names[0], {firebaseStorageDownloadTokens:'fixture'});
  f.files.set(prefix + 'old_4.png', {timeCreated: '1970-01-01T00:00:00Z'});
  f.put(base + '/media/legacy-other', {thumbUrl: url(prefix + 'claimed_1.jpg')});
  f.put(base + '/audios/cover-owner', {coverImages: [{thumbUrl: signed(prefix + 'cross-type_1.jpg')}]});
  const retained = new Map(f.files);
  assert.equal(await repairDocumentThumbs(f.avatar, f.bucket, await mediaDocuments(f.avatar)), 1);
  assert.deepEqual(f.rows.get(base + '/documents/canonical').data, {
    id: 'business-id', type: 'audio', url: 'https://example.test/book.pdf', aspectRatio: 2,
    thumbUrl: url(prefix + names[0]),
  });
  for (const id of rows.slice(1)) assert.equal(f.rows.get(base + '/documents/' + id).data.thumbUrl, undefined, id);
  assert(!f.rows.has(base + '/audios/business-id'));
  assert.deepEqual(f.files, retained);
});

test('a chosen thumbnail, new neighbour, changed source or deleted row wins during thumbnail recovery', async () => {
  for (const change of ['crop', 'neighbour', 'source', 'deletion']) {
    const f = fixture(), path = base + '/documents/actual', object = base + '/documents/thumbs/shared/old.jpg';
    f.put(path, {id: 'shared', url: 'old.pdf'});
    f.addFile(object);
    const discovered = await mediaDocuments(f.avatar);
    f.race(() => {
      if (change === 'neighbour') f.put(base + '/documents/neighbour', {id: 'shared'});
      else if (change === 'deletion') f.rows.delete(path);
      else f.put(path, change === 'crop' ? {thumbUrl: 'chosen', url: 'old.pdf'} : {url: 'replacement.pdf'});
    });
    assert.equal(await repairDocumentThumbs(f.avatar, f.bucket, discovered), 0);
    assert.equal(f.rows.get(path)?.data.thumbUrl, change === 'crop' ? 'chosen' : undefined);
    assert(f.files.has(object));
  }
});

test('file name updates use the concrete document, preserve a later rename and skip a replacement incarnation', async () => {
  const f = fixture(), path = base + '/videos/actual', source = base + '/videos/Some File.MOV';
  f.put(path, {id: 'duplicate', type: 'audio', url: url(source)});
  f.put(base + '/audios/duplicate', {price: 42});
  assert.equal(await repairOriginalName(f.ref(path).get(), bucketName), 'Some File.MOV');
  assert.deepEqual(f.rows.get(base + '/audios/duplicate').data, {price: 42});
  f.put(path, {url: signed(source), originalFileName: ''});
  f.race(() => f.put(path, {url: signed(source), originalFileName: 'owner edit'}));
  assert.equal(await repairOriginalName(f.ref(path).get(), bucketName), undefined);
  assert.equal(f.rows.get(path).data.originalFileName, 'owner edit');
  f.put(path, {url: url(source)});
  f.race(() => {f.rows.delete(path); f.put(path, {url: url(source), price: 25});});
  assert.equal(await repairOriginalName(f.ref(path).get(), bucketName), undefined);
  assert.deepEqual(f.rows.get(path).data, {url: url(source), price: 25});
});

test('a recropped image keeps the source filename when maintenance repairs historical metadata', async () => {
  const f = fixture(), path = base + '/images/crop';
  f.put(path, {url: url(base + '/images/recrop_revision.jpg'),
    cropSourceUrl: url(base + '/images/first-revision.jpg'), cropOriginalUrl: url(base + '/images/Original Image.png')});
  assert.equal(await repairOriginalName(f.ref(path).get(), bucketName), 'Original Image.png');
  assert.equal(f.rows.get(path).data.originalFileName, 'Original Image.png');
});

test('rotated video URL placeholders accept actual posters and a concurrent crop or trim wins', async () => {
  const f = fixture(), path = base + '/videos/actual', source = base + '/videos/Source.mp4';
  f.put(path, {url: url(source), thumbUrl: signed(source), price: 21});
  assert(needsVideoPoster(f.ref(path).get(), bucketName));
  f.race(() => f.put(path, {url: url(source), price: 31, aspectRatio: 1.5}));
  assert(await attachVideoPoster(f.ref(path).get(), 'poster', 2, bucketName));
  assert.deepEqual(f.rows.get(path).data, {url: url(source), price: 31, thumbUrl: 'poster', aspectRatio: 1.5});
  assert(!needsVideoPoster(f.ref(path).get(), bucketName));
  f.put(path, {url: 'new cut', thumbUrl: signed(source), trimSourceUrl: 'previous cut', trimOriginalUrl: url(source)});
  assert(needsVideoPoster(f.ref(path).get(), bucketName));
  for (const changed of [{url: url(source), thumbUrl: 'my crop'}, {url: 'new cut'}]) {
    f.put(path, {url: url(source)});
    f.race(() => f.put(path, changed));
    assert.equal(await attachVideoPoster(f.ref(path).get(), 'late poster', 2, bucketName), false);
    assert.deepEqual(f.rows.get(path).data, changed);
  }
});

for (const state of ['success','deleted','manual crop','invalid project','create conflict',
  'replaced object','unknown generation','lost commit reply','retry after commit']) {
  test('image thumbnail cleanup respects the upload generation and commit state: '+state, async t=>{
    t.mock.method(require('../lib/config'),'activeProjectId',()=>{
      if(state==='invalid project')throw Error('invalid project');
      return 'hauau-dev';
    });
    const f=fixture(), path=base+'/images/photo', jpeg=Buffer.from('encoded jpeg');
    f.put(path,{url:'original'});
    const row=f.ref(path).get();
    const actions=[];
    let dest;
    const bucket={file(name) {
      assert.match(name,/^avatars\/avatar\/images\/thumbs\/photo_[0-9a-f-]{36}\.jpg$/);
      dest=name;
      return {
        metadata:{},
        async save(bytes,options) {
          assert.equal(bytes,jpeg);
          assert.deepEqual(options.preconditionOpts,{ifGenerationMatch:0});
          assert.equal(options.contentType,'image/jpeg');
          assert.equal(options.metadata.cacheControl,'private,no-store');
          if(state==='create conflict')throw Error('already exists');
          if(state!=='unknown generation')this.metadata.generation='1001';
          actions.push('saved');
        },
        async getSignedUrl() { throw Error('thumbnail must never issue an annual Storage link'); },
        async delete(options) {
          assert.deepEqual(options,{ifGenerationMatch:'1001',ignoreNotFound:true});
          if(state==='replaced object')throw Object.assign(Error('generation mismatch'),{code:412});
          actions.push('removed');
        },
      };
    }};
    if(state==='deleted')f.race(()=>f.rows.delete(path));
    if(['manual crop','replaced object','unknown generation'].includes(state)){
      f.race(()=>f.put(path,{thumbUrl:'manual'}));
    }
    if(['lost commit reply','retry after commit'].includes(state)){
      const commit=row.ref.firestore.runTransaction;
      row.ref.firestore.runTransaction=async callback=>{
        await commit(callback);
        if(state==='lost commit reply')throw Error('lost commit reply');
        return commit(callback);
      };
    }
    const result=publishImageThumbnail(row,bucket,jpeg,9/16);
    if(state==='create conflict')await assert.rejects(result,/already exists/);
    else if(state==='invalid project')await assert.rejects(result,/invalid project/);
    else if(state==='replaced object')await assert.rejects(result,{code:412});
    else if(state==='lost commit reply')await assert.rejects(result,/lost commit reply/);
    else assert.equal(await result,state==='success');
    assert.deepEqual(actions,state==='create conflict'?[]:
      ['deleted','manual crop','invalid project'].includes(state)?['saved','removed']:['saved']);
    if(['success','lost commit reply','retry after commit'].includes(state)){
      const data=f.rows.get(path).data;
      assert.equal(data.thumbnailLocator,data.thumbUrl);
      assert.equal(data.thumbnailSource,'original');
      assert.equal(data.aspectRatio,9/16);
      assert.equal(new URL(data.thumbUrl).searchParams.get('generation'),'1001');
      assert.equal(require('../lib/mediaDeletion').storageObjectPath(data.thumbUrl,'hauau-dev.firebasestorage.app'),dest);
      assert.equal(require('../lib/mediaDeletion').storageObjectPath(data.thumbUrl,'hauau-prod.firebasestorage.app'),null);
    }
    if(state==='manual crop')assert.equal(f.rows.get(path).data.thumbUrl,'manual');
    if(state==='deleted')assert.equal(f.rows.has(path),false);
  });
}

test('repair creates a protected JPEG for missing or original-image previews only',async t=>{
  const {repairImageThumbnail}=require('../lib/mediaMaintenance'),sharp=require('sharp');
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const f=fixture(),path=base+'/images/photo',source=path+'.png';
  const bytes=await sharp({create:{width:160,height:90,channels:3,background:'white'}}).png().toBuffer();
  let downloads=0,saves=0;
  const bucket={name:bucketName,file(name,options){
    if(name===source)return {getMetadata:async()=>[{generation:'123'}],download:async()=>{
      assert.equal(options.generation,'123');downloads++;return [bytes];
    }};
    assert.match(name,/images\/thumbs\/photo_/);
    return {metadata:{generation:'345'},async save(jpeg){
      assert.equal((await sharp(jpeg).metadata()).format,'jpeg');saves++;
    }};
  }};
  for(const thumbUrl of [undefined,url(source),signed(source)]){
    f.put(path,{url:url(source),thumbUrl,price:25});
    assert.equal(await repairImageThumbnail(f.ref(path).get(),bucket),true);
    const saved=f.rows.get(path).data;
    assert.match(saved.thumbUrl,/imageThumbnail\?/);assert.equal(saved.thumbnailSource,url(source));
    assert.equal(saved.price,25);
    assert.equal(await repairImageThumbnail(f.ref(path).get(),bucket),false);
  }
  f.put(path,{url:url(source),thumbUrl:url(base+'/images/custom.jpg')});
  assert.equal(await repairImageThumbnail(f.ref(path).get(),bucket),false);
  assert.deepEqual([downloads,saves],[3,3]);
});

test('dimension repair updates its inspected source and preserves the aspect ratio of a concurrent trim', async () => {
  const f = fixture(), path = base + '/videos/id';
  f.put(path, {url: 'old.mp4', aspectRatio: 2});
  assert(await updateUnchanged(f.ref(path).get(), {aspectRatio: 1.5}));
  assert.equal(f.rows.get(path).data.aspectRatio, 1.5);
  f.race(() => f.put(path, {url: 'trimmed.mp4', aspectRatio: 0.75}));
  assert.equal(await updateUnchanged(f.ref(path).get(), {aspectRatio: 1.5}), false);
  assert.deepEqual(f.rows.get(path).data, {url: 'trimmed.mp4', aspectRatio: 0.75});
});

test('local Firestore and Storage retain exact bytes and allow only one concurrent repair',
  {skip: !process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_STORAGE_EMULATOR_HOST}, async () => {
    assert.match(process.env.FIRESTORE_EMULATOR_HOST, /^127\.0\.0\.1:\d+$/);
    assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST, /^127\.0\.0\.1:\d+$/);
    const {initializeApp, deleteApp} = require('firebase-admin/app');
    const {getFirestore} = require('firebase-admin/firestore');
    const {getStorage} = require('firebase-admin/storage');
    const {randomUUID} = require('node:crypto');
    const app = initializeApp({projectId: 'demo-hauau-maint'}, 'media-maintenance-' + randomUUID());
    try {
      const avatar = getFirestore(app).collection('avatars').doc();
      const bucket = getStorage(app).bucket('demo-hauau-maint.appspot.com');
      const file = suffix => bucket.file(avatar.path + '/' + suffix);
      const profileUrl = file => 'http://' + process.env.FIREBASE_STORAGE_EMULATOR_HOST + '/v0/b/' +
        bucket.name + '/o/' + encodeURIComponent(file.name) + '?alt=media&token=test';
      const original = file('videos/1700000000000_Clip.mp4');
      const completed = file('videos/1700000000001_Old.mp4');
      const cut = file('videos/revisions/abcdefghij1234567890/1780000000000_trimmed.mp4');
      const unaffiliated = file('videos/1700000000002_Left.mp4');
      const document = avatar.collection('documents').doc('real-document');
      const thumbnail = file('documents/thumbs/business_123.jpg');
      const busy = file('documents/thumbs/pending_0123456789abcdefghij.png');
      await Promise.all([
        avatar.set({videoUrls: [original, completed, cut].map(profileUrl)}),
        avatar.collection('media').doc('other-key').set({id: 'legacy', url: profileUrl(completed), price: 35}),
        document.set({url: 'https://example.test/file.pdf', id: 'business', type: 'video', price: 5, aspectRatio: 2}),
      ]);
      const objects = [original, completed, cut, unaffiliated, thumbnail, busy];
      for (const object of objects) {
        await object.save(Buffer.from(object.name), {metadata: {contentType: object === thumbnail ? 'image/jpeg' : 'application/octet-stream',
          metadata: {firebaseStorageDownloadTokens: 'test', ...(object === original
            ? {type: 'video', mediaId: 'canonical', originalFileName: 'Clip.mp4'} : {})}}});
      }
      const observed = await avatar.get();
      const runs = await Promise.all([repairVideoDocuments(observed, bucket), repairVideoDocuments(observed, bucket)]);
      assert.equal(runs.reduce((n, outcome) => n + outcome.created.length, 0), 1);
      const videos = await avatar.collection('videos').get();
      assert.deepEqual(videos.docs.map(doc => doc.id), ['canonical']);
      assert.equal(videos.docs[0].get('url'), profileUrl(original));
      assert.equal(videos.docs[0].get('storagePath'), original.name);
      assert.equal((await avatar.collection('media').doc('other-key').get()).get('price'), 35);
      assert.equal(await repairDocumentThumbs(avatar, bucket, await mediaDocuments(avatar)), 1);
      const poster = (await document.get()).data();
      assert.equal(poster.price, 5);
      assert.equal(poster.aspectRatio, 2);
      const preview = await fetch(poster.thumbUrl);
      assert.equal(preview.status, 200);
      assert.deepEqual(Buffer.from(await preview.arrayBuffer()), Buffer.from(thumbnail.name));
      for (const object of objects) {
        const [bytes] = await object.download();
        assert.deepEqual(bytes, Buffer.from(object.name));
      }
    } finally {
      await deleteApp(app);
    }
  });
