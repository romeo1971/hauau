const test = require('node:test');
const fs = require('node:fs/promises');
const http = require('node:http');
const {spawn} = require('node:child_process');
const path = require('node:path');
const os = require('node:os');

async function verify() {
  const scope = JSON.stringify(['demo','owner',7,'avatar','grant']);
  const secret = btoa('a'.repeat(32)), key = 'movie', mime = 'video/mp4';
  const args = [scope,key,'123',mime,secret];
  const check = (v,reason) => { if (!v) throw Error(reason); };
  window.hauauAvatarViewer = () => JSON.stringify({project:'demo',uid:'owner',login:7});
  if (window !== top) return;
  if (!location.search) {
    Date.now = () => 1;
    const bytes = new Uint8Array([1,2,3,4]);
    check(await hauauPrivateGalleryFile(scope,key,'123',mime,bytes),'complete retained worker file');
    check(await hauauVideoGeneration(scope,key) === '','still no server key');
    await hauauVideoRetain(...args,bytes.length);
    check(await hauauVideoGeneration(scope,key) === '123','later server key seeds encrypted storage');
    location.replace('/?reload');
    return;
  }
  check(await hauauVideoGeneration(scope,key) === '123','old generation after reload');
  check(String(await hauauVideoRead(...args)) === '1,2,3,4','old bytes after reload');
  const get = req => new Promise((resolve,reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const db = await get(indexedDB.open('hauau.privateVideo.v1'));
  const all = store => get(db.transaction(store).objectStore(store).getAll());
  const [row] = await all('videos');
  check(Object.keys(row).sort().join() === 'cipher,iv' && row.cipher.byteLength === 20,'ciphertext only');
  check(Object.keys((await all('versions'))[0]).sort().join() === 'generation,size,written','metadata only');
  for (const [i,value] of [[0,scope.replace('grant','other')],[1,'different'],[2,'124'],
    [3,'video/webm'],[4,btoa('b'.repeat(32))],[4,'']]) {
    const other = [...args];
    other[i] = value;
    check(await hauauVideoRead(...other) === null,'different identity or invalid key '+i);
  }
  // Simulate a full legacy budget without allocating hundreds of MiB.
  const versions = db.transaction('versions','readwrite').objectStore('versions');
  const cursor = await get(versions.openCursor());
  await get(cursor.update({...cursor.value,size:256 * 1024 * 1024}));
  await hauauVideoWrite(scope,'next','1',mime,secret,new Uint8Array([9]));
  check(await hauauVideoGeneration(scope,'next') === '1','new entry beyond old budget');
  check(await hauauVideoGeneration(scope,key) === '123','old generation retained beyond old budget');
  check(String(await hauauVideoRead(...args)) === '1,2,3,4','old bytes retained beyond old budget');
  // A concurrent full download must win over the delayed older RAM copy.
  const write = window.hauauVideoWrite;
  check(await hauauPrivateGalleryFile(scope,key,'123a',mime,new Uint8Array([3])),'retained candidate');
  let raced = false;
  window.hauauVideoWrite = async (...pending) => {
    raced = true;
    await write(scope,key,'124',mime,secret,new Uint8Array([5]));
    await write(...pending);
  };
  await hauauVideoRetain(scope,key,'123a',mime,secret,1);
  window.hauauVideoWrite = write;
  check(raced,'overlapping write');
  check(await hauauVideoGeneration(scope,key) === '124','new generation');
  check(String(await hauauVideoRead(scope,key,'124',mime,secret)) === '5','new bytes win');
  check(await hauauVideoRead(...args) === null,'old generation');
  check(!(await all('videos')).some(item=>String(item.iv) === String(row.iv)),'unique IV');
  // Hold one encryption after it starts. The later write for the same
  // authorized slot must win regardless of the order the ciphers finish.
  const peer = document.createElement('iframe');
  await new Promise(resolve => {
    peer.onload = resolve;
    peer.src = '/?parallel';
    document.body.append(peer);
  });
  for (const [writer,suffix] of [[write,'here'],[peer.contentWindow.hauauVideoWrite,'peer']]) {
    const entered = Promise.withResolvers(), resume = Promise.withResolvers();
    const encrypt = crypto.subtle.encrypt;
    crypto.subtle.encrypt = async function(...input) {
      crypto.subtle.encrypt = encrypt;
      entered.resolve();
      await resume.promise;
      return encrypt.apply(this,input);
    };
    const delayed = write(scope,'next','z-old',mime,secret,new Uint8Array([8]));
    await entered.promise;
    const generation = 'a-new-'+suffix;
    try { await writer(scope,'next',generation,mime,secret,new Uint8Array([7])); }
    finally { resume.resolve(); }
    await delayed;
    check(await hauauVideoGeneration(scope,'next') === generation,'a slow encryption displaced the current generation');
    check(String(await hauauVideoRead(scope,'next',generation,mime,secret)) === '7','current bytes decrypt');
    check(await hauauVideoRead(scope,'next','z-old',mime,secret) === null,'stale bytes discarded');
  }
  peer.remove();
  // An interrupted optional write must leave the last committed file readable.
  const encrypt = crypto.subtle.encrypt;
  crypto.subtle.encrypt = async () => { throw Error('interrupted'); };
  try { await write(scope,'next','interrupted',mime,secret,new Uint8Array([0])); }
  finally { crypto.subtle.encrypt = encrypt; }
  check((await all('versions')).every(row=>!row.pending),'abandoned write reservation');
  check(String(await hauauVideoRead(scope,'next','a-new-peer',mime,secret)) === '7','interrupted write kept last good file');
  const pending = hauauVideoRead(scope,key,'124',mime,secret);
  window.hauauAvatarViewer = () => null;
  check(await pending === null,'sign out during read');
  check(await hauauVideoGeneration(scope,key) === '','signed out');
  await hauauVideoWrite(JSON.stringify(['demo',null,null,'avatar']),key,'124',mime,secret,new Uint8Array([6]));
  check((await all('videos')).length === 2,'no guest writes');
  window.hauauAvatarViewer = () => JSON.stringify({project:'demo',uid:'owner',login:7});
  const picture = new Blob(['jpeg fixture'],{type:'image/jpeg'});
  const preview = [scope,key,'124',mime];
  await hauauVideoWritePoster(...preview,secret,picture);
  const poster = await hauauVideoReadPoster(...preview,secret);
  check(poster?.type==='image/jpeg' && await poster.text()==='jpeg fixture','authorized poster');
  const stored = (await all('versions')).find(v=>v.generation==='124');
  check(Object.keys(stored.poster).sort().join()==='cipher,iv' &&
    stored.poster.cipher.byteLength===picture.size+16,'encrypted poster only');
  check(!await hauauVideoReadPoster(...preview,btoa('c'.repeat(32))),'different server key');
  check(!await hauauVideoReadPoster(scope,key,'125',mime,secret),'different generation');
  window.hauauAvatarViewer = () => JSON.stringify({project:'demo',uid:'other',login:7});
  check(!await hauauVideoReadPoster(...preview,secret),'different user');
  window.hauauAvatarViewer = () => JSON.stringify({project:'demo',uid:'owner',login:7});
  await write(scope,key,'125',mime,secret,new Uint8Array([7]));
  await hauauVideoWritePoster(...preview,secret,picture);
  check(!await hauauVideoReadPoster(...preview,secret),'stale write after replacement');
  check(!await hauauVideoReadPoster(scope,key,'125',mime,secret),'no old poster for replacement');
  return 'ok';
}

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
test('encrypted private video survives reload and requires matching identity, grant, version and server key', {
  skip: !require('node:fs').existsSync(chrome)
},async t => {
  const source = await fs.readFile(require.resolve('../web/private-gallery-cache.js'));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'hauau-video-disk-'));
  const done = Promise.withResolvers();
  const server = http.createServer(async (req,res) => {
    if (req.url === '/cache.js' || req.url.startsWith('/private-gallery-cache.js?v=')) {
      return res.writeHead(200,{'Content-Type':'text/javascript'}).end(source);
    }
    if (req.method === 'POST') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      res.writeHead(204).end();
      return raw === 'ok' ? done.resolve() : done.reject(Error(raw));
    }
    res.writeHead(200,{'Content-Type':'text/html'}).end('<script>const avatarPlayback={desktopSafari:true}</script>'+
      '<script src="/cache.js"></script><script>('+
      verify.toString()+')().catch(e=>String(e)).then(body=>body&&fetch("/",{method:"POST",body}))</script>');
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const child = spawn(chrome,
    ['--headless','--disable-extensions','--no-first-run','--disable-background-networking',
      '--user-data-dir='+dir,'http://127.0.0.1:'+server.address().port],{stdio:'ignore'});
  const exit = new Promise(resolve => child.once('close',resolve));
  child.once('error',done.reject);
  const timer = setTimeout(()=>done.reject(Error('No browser result')),10000);
  t.after(async () => {
    clearTimeout(timer);
    child.kill();
    await exit;
    server.close();
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  });
  await done.promise;
});
