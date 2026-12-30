// Run via Node with Miniflare 4 on NODE_PATH. All origin traffic is local.
const {Miniflare,Response}=require('miniflare');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {join}=require('node:path');
const {readFileSync}=require('node:fs');
const {publicMediaUrl,evictionUrl}=require('../../functions/lib/mediaDelivery');
const manifest=JSON.parse(readFileSync(join(__dirname,'wrangler.jsonc')));

test('workerd + private R2: two ranges share a block, revocation and generation-specific delete',async t=>{
  const settings={project:manifest.env.dev.vars.PROJECT,key:randomBytes(32),origin:'https://test.invalid'};
  const path='avatars/demo/audio/song.mp3',raw='https://firebasestorage.googleapis.com/v0/b/'+settings.project+
    '.firebasestorage.app/o/'+encodeURIComponent(path)+'?alt=media&token=only-a-local-fixture-token';
  const address=()=>publicMediaUrl(settings,'demo','owner','audio',raw);
  const bytes=Buffer.alloc(5*1024*1024,65);
  let gen='19',revoked=false;
  const transfers=[];
  const mf=new Miniflare({
    modules:true,scriptPath:join(__dirname,manifest.main),compatibilityDate:manifest.compatibility_date,
    bindings:{PROJECT:settings.project,MEDIA_KEY:settings.key.toString('hex')},
    r2Buckets:['MEDIA'],ratelimits:{BURST:manifest.env.dev.ratelimits[0]},
    async outboundService(request) {
      assert.equal(request.url,raw);
      if(revoked)return new Response(null,{status:403});
      const [start,end]=request.headers.get('Range').slice(6).split('-').map(Number);
      transfers.push(end-start+1);
      return new Response(bytes.subarray(start,end+1),{status:206,headers:{
        'Content-Range':'bytes '+start+'-'+end+'/'+bytes.length,'X-Goog-Generation':gen,
        'Content-Type':'audio/mpeg','Content-Length':String(end-start+1)}});
    }
  });
  t.after(()=>mf.dispose());
  const read=async range=>{
    const res=await mf.dispatchFetch(address(),{headers:{Range:range}});
    assert.equal(res.status,206,res.status===206?'':(await res.text()).slice(0,320));
    assert.equal(res.headers.get('Access-Control-Allow-Origin'),'*');
    return await res.text();
  };
  assert.equal(await read('bytes=4194302-4194306'),'AAAAA');
  assert.equal(await read('bytes=734-736'),'AAA');
  assert.deepEqual(transfers,[1,4194304,1048576,1]);
  const bucket=await mf.getR2Bucket('MEDIA');
  assert.equal((await bucket.list()).objects.length,2);
  revoked=true;
  assert.equal((await mf.dispatchFetch(address())).status,403);
  gen='20';revoked=false;bytes.fill(66);
  assert.equal(await read('bytes=0-1'),'BB');
  assert.equal((await bucket.list()).objects.length,3);
  assert.equal((await mf.dispatchFetch(address(),{method:'DELETE'})).status,403);
  const remove=async version=>assert.equal((await mf.dispatchFetch(evictionUrl(settings,path,version),{method:'DELETE'})).status,204);
  await remove('19');await remove('19');
  assert.equal((await bucket.list()).objects.length,1);
  assert.equal(await read('bytes=0-1'),'BB');
  await remove('20');
  assert.equal((await bucket.list()).objects.length,0);
});
