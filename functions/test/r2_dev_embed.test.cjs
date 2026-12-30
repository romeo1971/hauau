// Dev only. Use node directly (without --test) for HAUAU_R2_BROWSER=1 and stdin.
// Never print SDK errors, bearer URLs, metadata or responses from a live project.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID, createHash} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const helpers = require('./r2_live_delivery.test.cjs');
const {request} = helpers;
const project = 'hauau-dev';
const base = 'https://us-central1-' + project + '.cloudfunctions.net/';
const readBlock = (path, revision) => helpers.readBlock(path, revision, project);

async function call(name, data, status = 200) {
  const response = await fetch(base + name, {method: 'POST', redirect: 'error',
    headers: {'Content-Type': 'application/json'}, body: JSON.stringify({data}),
    signal: AbortSignal.timeout(name === 'getMediaOfferPreview' ? 90000 : 30000)});
  assert.equal(response.status, status);
  const body = await response.json();
  if (status === 200) return body.result;
  assert.equal(body.error?.status, 'PERMISSION_DENIED');
}

async function until(check, timeout = 90000) {
  const end = Date.now() + timeout;
  do {
    if (await check()) return true;
    await delay(1500);
  } while (Date.now() < end);
  return false;
}

function browserPause(avatarId) {
  process.stdout.write('R2-Browser ' + avatarId + ' (Enter, max. 120 s)\n');
  return new Promise(resolve => {
    const timer = setTimeout(finish, 120000);
    function finish() {
      clearTimeout(timer);
      process.stdin.off('data', finish).off('end', finish).pause();
      resolve();
    }
    process.stdin.once('data', finish).once('end', finish).resume();
  });
}

test('Dev Premium embed serves its own image, poster and read-only comments through the live endpoints',
  {skip: process.env.HAUAU_R2_DEV_EMBED !== project}, async t => {
    assert.ok(process.env.GCLOUD_PROJECT === project &&
      !process.env.FIRESTORE_EMULATOR_HOST && !process.env.FIREBASE_STORAGE_EMULATOR_HOST &&
      !process.env.STORAGE_EMULATOR_HOST && !process.env.FUNCTIONS_EMULATOR &&
      /^[a-f0-9]{32}$/.test(process.env.CLOUDFLARE_ACCOUNT_ID || '') &&
      !process.env.CLOUDFLARE_API_TOKEN && !process.env.CLOUDFLARE_API_KEY);
    const {Firestore} = require('@google-cloud/firestore');
    const sharp = require('sharp');
    const {evictionUrl} = require('../lib/mediaDelivery');
    const audio = process.env.HAUAU_R2_AUDIO === '1' ? require('./r2_dev_audio.cjs') : null;
    const config = await helpers.settings(project);
    const avatarId = 'r2-dev-' + randomUUID();
    const uid = 'r2-owner-' + avatarId.slice(7);
    const marker = {r2DevFixture: avatarId};
    const token = randomUUID();
    const path = 'avatars/' + avatarId + '/avatar_' + Date.now() + '.jpg';
    const posterPath = 'poster/' + avatarId;
    const posterEndpoint = base + 'avatarEmbedPoster?id=' + avatarId;
    const bytes = await sharp(Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="720">' +
      '<defs><linearGradient id="sky" x2="100%" y2="100%"><stop stop-color="#f324bb"/>' +
      '<stop offset="1" stop-color="#11dcee"/></linearGradient></defs>' +
      '<rect width="720" height="720" fill="url(#sky)"/><circle cx="360" cy="360" r="220" fill="#14132b"/>' +
      '<path d="M296 242v236l186-118z" fill="#fff"/></svg>')).jpeg().toBuffer();
    let client;
    try { client = helpers.authClient(project); } catch { throw Error('gcloud authorization failed'); }
    const db = new Firestore({projectId: project, authClient: client, preferRest: true});
    const file = helpers.storageFile(path, project, client);
    const bucket = file.bucket;
    const photoUrl = 'https://firebasestorage.googleapis.com/v0/b/' + bucket.name +
      '/o/' + encodeURIComponent(path) + '?alt=media&token=' + token;
    const avatar = db.doc('avatars/' + avatarId);
    const usage = db.doc('ownerStorage/' + uid);
    const inventory = db.doc('ownerStorageObjects/' + createHash('sha256').update(path).digest('hex'));
    const access = avatar.collection('accessState').doc('current');
    const hero = avatar.collection('sharePreview').doc('hero');
    const artist = db.doc('campaignArtistDirectory/' + avatarId);
    const search = db.doc('publicAvatarNameSearch/' + avatarId);
    const refs = [avatar, usage, inventory, access, hero, artist, search,
      db.doc('privateAvatarNames/' + avatarId), db.doc('ownerAvatarLists/' + uid),
      db.doc('ownerAvatarLists/' + uid + '/cards/' + avatarId)];
    const visible = db.collection('avatars').where('isPublic', '==', true).limit(1).select();
    const paidUntil = Date.now() + 15 * 60000;
    let reserving = false, reserved = false, generation, revision, version, url;
    let step = 'empty Dev directory';
    const failed = [];
    // Independent cleanup checks must still run if one service fails.
    async function cleanup(label, action) {
      try { await action(); } catch { failed.push(label); }
    }

    try {
      assert.deepEqual(await call('getPublicAvatars', {}), {items: [], next: null});
      step = 'fixture isolation and campaign coverage';
      assert.ok(!(await file.exists())[0]);
      await db.runTransaction(async tx => {
        const [coverage, ...previous] = await tx.getAll(db.doc('campaignArtistIndex/coverage'),
          ...refs, db.doc('users/' + uid), db.doc('accountErasures/' + uid), db.doc('creditPackageOrders/' + uid));
        assert.ok(coverage.exists && previous.every(row => !row.exists) && (await tx.get(visible)).empty);
        // No name, profile facts, auth user, paid order, gallery record or createdAt.
        reserving = true;
        tx.create(avatar, {...marker, userId: uid});
        tx.create(usage, {...marker, plan: 'month', paidUntil});
      });
      reserved = true;
      step = 'create-only JPEG';
      await file.save(bytes, {resumable: false, preconditionOpts: {ifGenerationMatch: 0},
        metadata: {contentType: 'image/jpeg', cacheControl: 'private, no-store',
          metadata: {firebaseStorageDownloadTokens: token, storageOwner: uid}}});
      const [meta] = await file.getMetadata();
      assert.ok(meta.metadata?.firebaseStorageDownloadTokens === token && /^\d+$/.test(meta.generation));
      generation = String(meta.generation);
      const source = await request(photoUrl, 'bytes=0-0');
      assert.equal(source.status, 206);
      revision = source.headers.get('x-goog-generation') || source.headers.get('etag');
      assert.ok(revision && Buffer.from(await source.arrayBuffer()).equals(bytes.subarray(0, 1)));

      step = 'publish only this fixture';
      await db.runTransaction(async tx => {
        const row = await tx.get(avatar);
        assert.ok(row.get('r2DevFixture') === avatarId && row.get('userId') === uid && (await tx.get(visible)).empty);
        tx.update(avatar, {isPublic: true, avatarImageUrl: photoUrl});
      });
      step = 'getPublicAvatars embed';
      const profile = await call('getPublicAvatars', {id: avatarId, embed: true});
      assert.ok(profile.items.length === 1 && profile.next === null);
      const [item] = profile.items;
      url = item.avatarImageUrl;
      assert.ok(item.id === avatarId && item.isPublic && item.privateChatForMs > 0 &&
        !item.userId && !item.r2DevFixture && url.startsWith(config.origin + '/v1/') &&
        item.imageUrls.length === 1 && item.imageUrls[0] === url);
      step = 'getEmbedComments';
      assert.deepEqual(await call('getEmbedComments', {avatarId}), {items: [], next: null});
      step = 'Worker JPEG range and full response';
      const range = await request(url, 'bytes=0-31');
      assert.equal(range.status, 206);
      assert.equal(range.headers.get('content-range'), 'bytes 0-31/' + bytes.length);
      assert.ok(Buffer.from(await range.arrayBuffer()).equals(bytes.subarray(0, 32)));
      const full = await request(url);
      assert.equal(full.status, 200);
      assert.equal(full.headers.get('content-type'), 'image/jpeg');
      assert.ok(Buffer.from(await full.arrayBuffer()).equals(bytes));
      step = 'private R2 image block';
      assert.ok(readBlock(path, revision)?.equals(bytes));
      step = 'avatarEmbedPoster';
      const descriptor = await request(posterEndpoint);
      assert.equal(descriptor.status, 200);
      const result = await descriptor.json();
      assert.ok(result.id === avatarId && result.expiresAt === paidUntil &&
        result.poster.startsWith(config.origin + '/v1/'));
      const response = await request(result.poster);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'image/jpeg');
      const jpeg = Buffer.from(await response.arrayBuffer());
      const size = await sharp(jpeg).metadata();
      assert.ok(size.format === 'jpeg' && size.width === 600 && size.height === 600);
      const preview = await hero.get();
      version = preview.get('version');
      assert.ok(/^[a-f0-9]{64}$/.test(version) && jpeg.equals(preview.get('jpeg')));
      step = 'private R2 poster block';
      assert.ok(readBlock(posterPath, version)?.equals(jpeg));
      t.diagnostic('One Premium avatar, empty comments, image 206/200 and poster 200, both R2 blocks matched');
      step = 'creation triggers';
      assert.ok(await until(async () => {
        const [object, index, state, names] = await db.getAll(inventory, artist, access, search);
        return object.get('uid') === uid && object.get('generation') === generation &&
          object.get('bytes') === bytes.length && index.get('avatar.picture') === photoUrl &&
          state.get('sourceRevision') && names.exists;
      }));
      if (process.env.HAUAU_R2_BROWSER === '1') await browserPause(avatarId);
      if (audio) {
        step = 'audio preview';
        await audio({t, db, avatarId, uid, bucket, photoUrl, config, readBlock, request, call, until});
      }
    } catch (error) {
      failed.push(step + (Number.isInteger(error.code) ? ' (' + error.code + ')' : ''));
    } finally {
      // A dropped commit response does not imply that the server rolled back.
      if (reserving && !reserved) await cleanup('confirm uncertain commit', async () => {
        const [root, owner] = await db.getAll(avatar, usage);
        reserved = root.get('r2DevFixture') === avatarId && owner.get('r2DevFixture') === avatarId;
      });
      if (reserved) {
        await cleanup('remove test avatar', async () => {
          await db.runTransaction(async tx => {
            const [root, preview] = await tx.getAll(avatar, hero);
            assert.ok(root.get('r2DevFixture') === avatarId && root.get('userId') === uid &&
              (!root.get('avatarImageUrl') || root.get('avatarImageUrl') === photoUrl));
            if (preview.exists && !version) version = preview.get('version');
            tx.delete(avatar);
          });
        });
        await cleanup('remove owned image generation', async () => {
          const [current] = await file.getMetadata().catch(error => {
            if (error.code !== 404) throw error;
            return [null];
          });
          if (current) {
            assert.ok(current.metadata?.firebaseStorageDownloadTokens === token &&
              current.metadata?.storageOwner === uid && /^\d+$/.test(current.generation) &&
              (!generation || generation === String(current.generation)));
            generation = String(current.generation);
            await file.delete({ifGenerationMatch: generation});
          }
          assert.ok(!(await file.exists())[0]);
        });

        await cleanup('Firestore retirement triggers', async () => {
          assert.ok(await until(async () => {
            const [state, index, names, preview, object] = await db.getAll(access, artist, search, hero, inventory);
            return state.get('sourceRevision') === null && !index.get('avatar') &&
              !names.exists && !preview.exists && (!generation ||
                (object.get('deleted') === true && object.get('generation') === generation));
          }));
        });

        // A manual fallback can clean this run's one version but must never
        // count as a successful trigger test, even when the fallback works.
        async function verifyEviction(key, rev, label) {
          if (!rev) return;
          await cleanup(label, async () => {
            try {
              if (await until(() => readBlock(key, rev) === null, 45000)) {
                t.diagnostic(label + ' verified');
                return;
              }
            } catch { /* still try the scoped fallback */ }
            failed.push(label + ' required explicit cleanup');
            const removed = await request(evictionUrl(config, key, rev), undefined, 'DELETE');
            assert.equal(removed.status, 204);
            assert.ok(readBlock(key, rev) === null);
          });
        }
        await verifyEviction(path, revision, 'R2 source trigger');
        if (/^[a-f0-9]{64}$/.test(version)) await verifyEviction(posterPath, version, 'R2 poster trigger');

        // notifyPublicAvatarChange recreates accessState after deletion. Only
        // remove exact test-owned leftovers, never shared revision counters.
        await cleanup('test-only residual records', async () => {
          await db.runTransaction(async tx => {
            const [root, owner, state, index, object] = await tx.getAll(avatar, usage, access, artist, inventory);
            assert.ok(!root.exists && owner.get('r2DevFixture') === avatarId &&
              owner.get('paidUntil') === paidUntil && owner.get('plan') === 'month' &&
              !owner.get('bytes') && !owner.get('premiumBytes') && Object.keys(owner.data()).every(key =>
                ['r2DevFixture', 'paidUntil', 'plan', 'bytes', 'premiumBytes', 'storageTierRevision'].includes(key)));
            if (state.exists) {
              assert.deepEqual(state.data(), {sourceRevision: null});
              tx.delete(access);
            }
            if (index.exists) {
              assert.deepEqual(index.data(), {hearts: 0});
              tx.delete(artist);
            }
            if (object.exists) {
              assert.deepEqual(object.data(), {uid, generation, bytes: 0, deleted: true});
              tx.delete(inventory);
            }
            tx.delete(usage);
          });
        });
        await cleanup('revoked embed', async () => {
          assert.deepEqual(await call('getPublicAvatars', {id: avatarId, embed: true}), {items: [], next: null});
          await call('getEmbedComments', {avatarId}, 403);
          const deniedPoster = await request(posterEndpoint);
          assert.equal(deniedPoster.status, 403);
          await deniedPoster.body?.cancel();
          if (typeof url === 'string' && url.startsWith(config.origin + '/v1/')) {
            const denied = await request(url, 'bytes=0-0');
            assert.equal(denied.status, 403);
            await denied.body?.cancel();
          }
        });
        await cleanup('final fixture inventory', async () => {
          assert.ok((await db.getAll(...refs)).every(row => !row.exists));
          for (const root of [avatar, usage, artist]) assert.equal((await root.listCollections()).length, 0);
          assert.ok((await db.collection('ownerStorageObjects').where('uid', '==', uid).limit(1).select().get()).empty);
          const [files] = await bucket.getFiles({prefix: avatar.path + '/', maxResults: 1, autoPaginate: false});
          assert.equal(files.length, 0);
          t.diagnostic('Synthetic avatar, storage, derived records and live files absent');
        });
      }
      await cleanup('Firestore client close', () => db.terminate());
    }
    if (failed.length) throw Error(failed.join(', ') + (reserving ? ' for ' + avatarId : ''));
  });
