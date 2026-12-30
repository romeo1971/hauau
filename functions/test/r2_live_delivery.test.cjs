// Opt-in only. Run in a separate Node process with the matching GCLOUD_PROJECT
// and HAUAU_R2_CHECK. Never print a grant, a source URL or Secret Manager data.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomBytes, randomUUID, createHash} = require('node:crypto');
const {execFileSync, spawnSync} = require('node:child_process');

const project = process.env.HAUAU_R2_CHECK;
const options = {skip: !project};
async function settings(project = process.env.HAUAU_R2_CHECK) {
  assert.ok(['hauau-dev', 'hauau-prod'].includes(project));
  assert.equal(process.env.GCLOUD_PROJECT, project);
  // Use the operator's signed-in CLI. No local ADC or exported key required.
  let config;
  try {
    const data = execFileSync('gcloud', ['secrets', 'versions', 'access', 'latest',
      '--secret=HAUAU_MEDIA_DELIVERY', '--project=' + project, '--quiet'],
      {stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000});
    config = JSON.parse(data.toString());
  } catch {
    throw Error('Media configuration unavailable from gcloud');
  }
  assert.ok(config && config.enabled !== false && config.project === project &&
    config.origin === 'https://hauau-media-' + project.slice(6) + '.hauau.workers.dev' &&
    /^[a-f0-9]{64}$/.test(config.key), 'Unexpected media configuration');
  return {project, origin: config.origin, key: Buffer.from(config.key, 'hex')};
}

if (require.main === module) test('live media worker accepts current preview metadata and rejects expired metadata', options, async () => {
  const config = await settings();
  const {previewUrl} = require('../lib/mediaDelivery');
  // HEAD checks only the authenticated metadata. There is no object to read,
  // no storage signature and no R2 write. Never issue GET for this fixture.
  const bucket = {name: project + '.firebasestorage.app'};
  const name = 'mediaOfferPreviews/' + randomBytes(32).toString('hex') + '/preview';
  const file = {bucket, name, async getSignedUrl() {
    return ['https://storage.googleapis.com/' + bucket.name + '/' + name + '?generation=1'];
  }};
  async function head(deadline) {
    const url = await previewUrl(config, file, '1', 'audio', 37, deadline);
    assert.ok(url?.startsWith(config.origin + '/v1/'));
    return fetch(url, {method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(10000)})
      .catch(() => { throw Error('Worker HEAD failed'); });
  }
  const current = await head(Date.now() + 30000);
  assert.equal(current.status, 200);
  assert.equal(current.headers.get('content-type'), 'audio/mpeg');
  assert.equal(current.headers.get('content-length'), '37');
  assert.equal((await head(Date.now() - 30000)).status, 403);
});

// Requires separate authorization for exactly one new disposable object.
// Fail closed on the wrong project, emulator or unscoped Wrangler account.
function authClient(project) {
  const {OAuth2Client} = require('google-auth-library');
  const authClient = new OAuth2Client();
  const access = execFileSync('gcloud', ['auth', 'print-access-token', '--project=' + project, '--quiet'],
    {stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000});
  authClient.setCredentials({access_token: access.toString().trim()});
  return authClient;
}

function storageFile(path, project = process.env.HAUAU_R2_CHECK, client = authClient(project)) {
  const {Storage} = require('@google-cloud/storage');
  const storage = new Storage({projectId: project, authClient: client, retryOptions: {maxRetries: 2}});
  return storage.bucket(project + '.firebasestorage.app').file(path);
}

function readBlock(path, revision, project = process.env.HAUAU_R2_CHECK) {
  const hash = createHash('sha256').update(JSON.stringify([project, path, revision])).digest('hex');
  const key = 'hauau-media-' + project.slice(6) + '/cache/v1/' + hash + '/0';
  const result = spawnSync('npx', ['--yes', 'wrangler@4.177.0', 'r2', 'object', 'get', key,
    '--pipe', '--remote', '--jurisdiction', 'eu', '--profile', 'hauau', '--cwd', 'cloudflare/media',
    '--env-file', '/dev/null'], {timeout: 30000, cwd: require('node:path').resolve(__dirname, '../..'),
    env: {...process.env, WRANGLER_LOAD_DOT_ENV: 'false', CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'false',
      WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true'}});
  if (result.status === 0) return result.stdout;
  if (result.status === 1 && result.stderr?.includes('The specified key does not exist.')) return null;
  throw Error('R2 read failed');
}

async function request(url, range, method = 'GET') {
  return fetch(url, {method, headers: range ? {Range: range} : {}, redirect: 'error',
    signal: AbortSignal.timeout(25000)});
}

module.exports = {settings, authClient, storageFile, readBlock, request};

if (require.main === module) test('disposable media moves through Firebase and private R2, then becomes unavailable',
  {skip: !project || process.env.HAUAU_R2_DISPOSABLE !== project}, async t => {
    const config = await settings();
    assert.ok(!process.env.STORAGE_EMULATOR_HOST && !process.env.FIREBASE_STORAGE_EMULATOR_HOST);
    assert.ok(/^[a-f0-9]{32}$/.test(process.env.CLOUDFLARE_ACCOUNT_ID || ''));
    const {publicMediaUrl, evictionUrl} = require('../lib/mediaDelivery');
    const avatar = 'r2-check-' + randomUUID();
    const path = 'avatars/' + avatar + '/images/thumbs/check.png';
    const token = randomUUID();
    const bytes = await require('sharp')({create: {
      width: 1, height: 1, channels: 3, background: '#112233',
    }}).png().toBuffer();
    let step = 'Storage authorization', file, revision, url;
    try {
      file = storageFile(path);
      step = 'create-only upload';
      await file.save(bytes, {resumable: false, preconditionOpts: {ifGenerationMatch: 0},
        metadata: {contentType: 'image/png', cacheControl: 'private, no-store',
          metadata: {firebaseStorageDownloadTokens: token}}});
      const raw = 'https://firebasestorage.googleapis.com/v0/b/' + file.bucket.name +
        '/o/' + encodeURIComponent(path) + '?alt=media&token=' + token;
      step = 'Firebase range';
      const source = await request(raw, 'bytes=0-0');
      t.diagnostic('Firebase HTTP ' + source.status);
      assert.equal(source.status, 206);
      assert.equal(source.headers.get('content-range'), 'bytes 0-0/' + bytes.length);
      assert.ok(Buffer.from(await source.arrayBuffer()).equals(bytes.subarray(0, 1)));
      revision = source.headers.get('x-goog-generation') || source.headers.get('etag');
      assert.ok(revision);
      t.diagnostic('Source version from ' + (source.headers.has('x-goog-generation') ? 'generation' : 'ETag'));
      step = 'issue grant';
      url = publicMediaUrl(config, avatar, '', 'image', raw, Date.now() + 300000);
      assert.ok(url.startsWith(config.origin + '/v1/'));
      for (const [first, last] of [[0, 7], [8, bytes.length - 1]]) {
        step = first === 0 ? 'first range' : 'subsequent range';
        const response = await request(url, 'bytes=' + first + '-' + last);
        t.diagnostic(step + ' HTTP ' + response.status);
        assert.equal(response.status, 206);
        assert.equal(response.headers.get('content-range'), 'bytes ' + first + '-' + last + '/' + bytes.length);
        assert.ok(Buffer.from(await response.arrayBuffer()).equals(bytes.subarray(first, last + 1)));
        if (first === 0) {
          step = 'R2 content';
          assert.ok(readBlock(path, revision)?.equals(bytes));
          t.diagnostic('Private R2 block matched all ' + bytes.length + ' bytes');
        }
      }
    } catch (error) {
      // SDK errors can include the full request, never propagate them.
      throw Error(step + ' failed' + (Number.isInteger(error.code) ? ' (' + error.code + ')' : ''));
    } finally {
      try {
        if (file) {
          step = 'Storage cleanup';
          const [meta] = await file.getMetadata().catch(e => {
            if (e.code !== 404) throw e;
            return [null];
          });
          if (meta) {
            assert.ok(meta.metadata?.firebaseStorageDownloadTokens === token && /^\d+$/.test(meta.generation));
            await file.delete({ifGenerationMatch: meta.generation});
          }
          assert.equal((await file.exists())[0], false);
          t.diagnostic('Google Storage live object absent');
          if (url) {
            step = 'revocation';
            const denied = await request(url, 'bytes=0-0');
            t.diagnostic('After source deletion HTTP ' + denied.status);
            await denied.body?.cancel();
            assert.equal(denied.status, 403);
          }
        }
      } catch {
        throw Error(step + ' verification failed for ' + avatar);
      } finally {
        if (revision && url) {
          try {
            const removed = await request(evictionUrl(config, path, revision), undefined, 'DELETE');
            assert.equal(removed.status, 204);
            assert.ok(readBlock(path, revision) === null);
            t.diagnostic('R2 cleanup HTTP 204 and block absent');
          } catch {
            throw Error('R2 cleanup verification failed for ' + avatar);
          }
        }
      }
    }
  });
