const test = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs/promises');
const admin = require('firebase-admin');
const ffmpeg = require('ffmpeg-static');
const {trimVideo} = require('../lib/trimVideo');

test('trim only reads the signed-in owner’s video from the configured bucket and returns an MP4', async t => {
  const bucketName = 'demo-trim.appspot.com';
  const app = admin.initializeApp({projectId: 'demo-trim', storageBucket: bucketName});
  t.after(() => app.delete());
  function fixture(format) {
    const flags = format === 'mp4' ? ['-movflags', 'frag_keyframe+empty_moov'] : [];
    const result = spawnSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=32x24:duration=1',
      '-codec:v', 'libx264', ...flags, '-f', format, 'pipe:1']);
    assert.equal(result.status, 0, result.stderr?.toString());
    return result.stdout;
  }
  const mp4 = fixture('mp4'), mkv = fixture('matroska');
  const downloads = [];
  let withdrawn = false;
  t.mock.method(admin.auth(), 'verifyIdToken', async token => {
    if (token !== 'fixture') throw Error('Invalid test credential');
    return {uid: 'alice'};
  });
  t.mock.method(admin.firestore(), 'collection', name => {
    assert.equal(name, 'avatars');
    return {doc: id => ({get: async () => ({get: key =>
      ({userId: id === 'foreign' ? 'bob' : 'alice', deleting: id === 'deleting' || (id === 'withdrawn' && withdrawn)})[key]})})};
  });
  t.mock.method(admin.storage(), 'bucket', () => ({
    name: bucketName,
    file: object => ({download: async ({destination}) => {
      downloads.push(object);
      await fs.writeFile(destination, object.endsWith('.mp4') ? mp4 : mkv);
      if (object.startsWith('avatars/withdrawn/')) withdrawn = true;
    }}),
  }));
  const gallery = 'avatars/profile/videos/gallery clip.mp4';
  const legacy = 'users/alice/uploads/videos/prior.mkv';
  const storageUrl = object => 'https://firebasestorage.googleapis.com/v0/b/' + bucketName
    + '/o/' + encodeURIComponent(object) + '?alt=media&token=sample';
  async function request(url, token = 'fixture') {
    return new Promise((resolve, reject) => {
      const req = {method: 'POST', headers: {}, get: () => token ? 'Bearer ' + token : '',
        body: {video_url: url, start_time: 0, end_time: 0.4}};
      const res = {code: 200, setHeader() {}, getHeader() {}, status(code) { this.code = code; return this; },
        type() { return this; }, attachment() { return this; }, sendStatus(code) { resolve({code}); },
        send(body) { resolve({code: this.code, body}); }, json(body) { resolve({code: this.code, body}); }};
      Promise.resolve(trimVideo(req, res)).catch(reject);
    });
  }
  assert.equal((await request(storageUrl(gallery), null)).code, 401);
  assert.equal((await request(storageUrl(gallery), 'invalid')).code, 401);
  for (const url of [storageUrl('avatars/foreign/videos/a.mkv'), storageUrl('avatars/deleting/videos/a.mkv'),
    storageUrl('users/bob/uploads/videos/a.mkv'), storageUrl('avatars/profile/documents/notes'),
    'gs://other-bucket/' + gallery, 'https://example.invalid/video']) {
    assert.equal((await request(url)).code, 403);
  }
  assert.deepEqual(downloads, []);
  for (const url of [storageUrl(gallery), 'gs://' + bucketName + '/' + legacy,
    'https://storage.googleapis.com/' + bucketName + '/' + legacy]) {
    const result = await request(url);
    assert.equal(result.code, 200);
    assert.equal(result.body.toString('ascii', 4, 8), 'ftyp');
  }
  assert.deepEqual(downloads, [gallery, legacy, legacy]);
  assert.equal((await request(storageUrl('avatars/withdrawn/videos/sample.mp4'))).code, 403);
});
