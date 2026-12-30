// Invoked only by the disposable Dev embed test. No customer, rights or payment records.
const assert = require('node:assert/strict');
const {randomUUID, createHash} = require('node:crypto');

async function metadata(file) {
  try { return (await file.getMetadata())[0]; }
  catch (error) { if (error.code !== 404) throw error; }
}

module.exports = async function checkDevAudio({t, db, avatarId, uid, bucket, photoUrl, config, readBlock, request, call, until}) {
  assert.ok(process.env.HAUAU_R2_DEV_EMBED === 'hauau-dev' && process.env.HAUAU_R2_AUDIO === '1' &&
    process.env.GCLOUD_PROJECT === 'hauau-dev' && config.project === 'hauau-dev' &&
    config.origin === 'https://hauau-media-dev.hauau.workers.dev' &&
    bucket.name === 'hauau-dev.firebasestorage.app' && db.projectId === 'hauau-dev');
  assert.ok(/^r2-dev-[a-f0-9-]{36}$/.test(avatarId) && uid === 'r2-owner-' + avatarId.slice(7));
  const {silentWav} = require('./music_rights_fixture.cjs');
  const {offerPreviewPath, offerPreviewVersion} = require('../lib/mediaPricing');
  const {evictionUrl} = require('../lib/mediaDelivery');
  const id = randomUUID();
  const avatar = db.doc('avatars/' + avatarId);
  const owner = db.doc('ownerStorage/' + uid);
  const list = avatar.collection('playlists').doc(id);
  const item = list.collection('timelineItems').doc(id);
  const asset = list.collection('timelineAssets').doc(id);
  const track = avatar.collection('audios').doc(id);
  const refs = [track, item, asset, list];
  const source = bucket.file(avatar.path + '/audios/' + id + '.wav');
  const inventory = db.doc('ownerStorageObjects/' + createHash('sha256').update(source.name).digest('hex'));
  const clip = bucket.file(offerPreviewPath(avatarId, 'audio', id));
  let step = 'ownership', generation, previewGeneration, version;

  async function embedded(name, data) {
    step = name;
    const result = await call(name, {avatarId, embed: true, ...data});
    t.diagnostic(name + ' HTTP 200');
    return result;
  }

  const [profile, plan, old] = await db.getAll(avatar, owner, inventory).catch(() => {
    throw Error('Audio fixture ownership lookup failed');
  });
  assert.ok(profile.get('r2DevFixture') === avatarId && profile.get('userId') === uid &&
    plan.get('r2DevFixture') === avatarId && !old.exists && photoUrl === profile.get('avatarImageUrl'));
  try {
    assert.ok(!await metadata(clip));
    step = 'silent upload';
    await source.save(silentWav(8000), {resumable: false, preconditionOpts: {ifGenerationMatch: 0},
      metadata: {contentType: 'audio/wav', cacheControl: 'private, no-store', metadata: {r2DevAudio: id}}});
    const original = await metadata(source);
    assert.ok(original?.metadata?.r2DevAudio === id);
    generation = original.generation;
    step = 'timeline creation';
    const batch = db.batch();
    const marker = {r2DevAudio: id};
    batch.create(track, {...marker, isFree: true, thumbUrl: photoUrl, durationMs: 8000,
      url: 'gs://' + bucket.name + '/' + source.name, originalFileName: 'silence.wav'});
    batch.create(list, {...marker, weeklySchedules: Array.from({length: 7}, (_, i) => ({weekday: i + 1}))});
    batch.create(asset, {...marker, type: 'audio', mediaDocumentId: id});
    batch.create(item, {...marker, assetId: id, order: 0});
    await batch.commit();
    version = offerPreviewVersion(source.name, generation, (await track.get()).createTime.toMillis(), 'audio');

    const page = await embedded('getMediaTimelineOffers', {paged: true});
    step = 'preview-only timeline projection';
    const row = page.items.find(r => r.itemId === id && r.playlistId === id);
    assert.ok(row?.previewOnly && !row.metadataOnly && !row.media.url && !row.sellerReady &&
      !row.cardSellerReady && row.documentId === id && row.media.type === 'audio');
    const sample = await embedded('getMediaOfferPreview', {
      playlistId: id, itemId: id, mediaId: id, documentId: id, mediaType: 'audio',
    });
    step = 'preview version';
    const preview = await metadata(clip);
    assert.ok(preview?.metadata?.previewVersion === version && sample.version === version);
    previewGeneration = preview.generation;
    step = sample.url?.startsWith('data:') ? 'inline fallback instead of Worker' : 'preview host';
    assert.ok(sample.url?.startsWith(config.origin + '/v1/'));
    step = 'preview range';
    const part = await request(sample.url, 'bytes=0-63');
    t.diagnostic('Worker preview HTTP ' + part.status);
    assert.ok(part.status === 206 && part.headers.get('content-type') === 'audio/mpeg' &&
      part.headers.get('content-range') === 'bytes 0-63/' + preview.size);
    const bytes = Buffer.from(await part.arrayBuffer());
    step = 'private R2 preview block';
    const cached = readBlock(clip.name, previewGeneration);
    assert.ok(cached?.length === Number(preview.size) && bytes.length === 64 && bytes.equals(cached.subarray(0, 64)));
    step = 'seek';
    const seek = await request(sample.url, 'bytes=-64');
    assert.ok(seek.status === 206 && Buffer.from(await seek.arrayBuffer()).equals(cached.subarray(-64)));
    t.diagnostic('Audio preview only, first and last 64 bytes HTTP 206 matched the private R2 block');
  } catch {
    t.diagnostic('Dev audio check failed at ' + step);
    throw Error('Dev audio check failed at ' + step);
  } finally {
    // All cleanup is scoped to the random fixture and the generations created by this run.
    const failures = [];
    async function clean(label, action) {
      try { await action(); } catch { failures.push(label); }
    }
    await clean('publication', async () => {
      const current = await db.getAll(...refs);
      const remove = db.batch();
      for (const snap of current.filter(s => s.exists)) {
        assert.ok(snap.get('r2DevAudio') === id);
        remove.delete(snap.ref, {lastUpdateTime: snap.updateTime});
      }
      if (current.some(s => s.exists)) await remove.commit();
      assert.ok((await db.getAll(...refs)).every(s => !s.exists));
    });
    await clean('source', async () => {
      const meta = await metadata(source);
      if (meta) {
        assert.ok(meta.metadata?.r2DevAudio === id && (!generation || generation === meta.generation));
        generation = meta.generation;
        await source.delete({ifGenerationMatch: generation, ignoreNotFound: true});
      }
      assert.ok(!await metadata(source));
    });
    await clean('preview', async () => {
      const meta = await metadata(clip);
      if (!meta) return;
      assert.ok(version && meta.metadata?.previewVersion === version);
      previewGeneration = meta.generation;
      if (!await until(async () => !await metadata(clip))) {
        await clip.delete({ifGenerationMatch: previewGeneration, ignoreNotFound: true});
        failures.push('automatic preview removal');
      }
      assert.ok(!await metadata(clip));
    });
    if (generation) await clean('inventory', async () => {
      assert.ok(await until(async () => (await inventory.get()).get('deleted') === true));
      const row = await inventory.get();
      assert.ok(row.get('uid') === uid && row.get('generation') === generation &&
        row.get('deleted') === true && row.get('bytes') === 0);
      await inventory.delete({lastUpdateTime: row.updateTime});
      assert.ok(!(await inventory.get()).exists);
    });
    if (previewGeneration) await clean('R2', async () => {
      if (!await until(() => readBlock(clip.name, previewGeneration) === null, 45000)) {
        const response = await request(evictionUrl(config, clip.name, previewGeneration), undefined, 'DELETE');
        assert.ok(response.status === 204 && readBlock(clip.name, previewGeneration) === null);
        failures.push('automatic R2 eviction');
      }
    });
    if (failures.length) {
      t.diagnostic('Dev audio cleanup checks failed for ' + failures.join(', '));
      throw Error('Dev audio cleanup checks failed');
    }
    t.diagnostic('Dev audio fixture and inventory absent, preview and R2 cleanup checked');
  }
};
