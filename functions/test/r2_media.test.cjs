const {test,before}=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {publicMediaUrl,previewUrl,embedPosterUrl,embedMedia}=require('../lib/mediaDelivery');
const config={project:'hauau-dev',origin:'https://test.invalid',key:randomBytes(32)};
const bucket=config.project+'.firebasestorage.app';
const token='only-a-local-fixture-token';
const raw=(path,project=bucket)=>'https://firebasestorage.googleapis.com/v0/b/'+project+'/o/'+encodeURIComponent(path)+'?alt=media&token='+token;
const link=publicMediaUrl(config,'one','owner','audio',raw('avatars/one/audio/song.mp3'));
let worker;
before(async()=>{worker=(await import('../../cloudflare/media/worker.mjs')).default;});
function fixture(t,content,expectedType='audio/mpeg'){
  const files=new Map(),reads=[];
  const env={PROJECT:config.project,MEDIA_KEY:config.key.toString('hex'),MEDIA:{
    async get(key,{range}={}){
      const full=files.get(key);
      if(!full)return null;
      const bytes=range?full.slice(range.offset,range.offset+range.length):full;
      return {size:full.length,arrayBuffer:async()=>bytes.buffer,body:bytes};
    },
    async put(key,value){files.set(key,new Uint8Array(value));},
    async list({prefix}){return {truncated:false,objects:[...files.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key}))};},
    async delete(keys){keys.forEach(k=>files.delete(k));},
  }};
  const state={generation:'11',deny:false,corrupt:false};
  t.mock.method(global,'fetch',async(url,options)=>{
    const range=options.headers.Range;reads.push({url,range});
    if(state.deny)return new Response(null,{status:403});
    if(!range)return new Response(content,{headers:{'Content-Type':expectedType}});
    const [start,end]=range.slice(6).split('-').map(Number);
    return new Response(content.subarray(start,end+1),{status:206,headers:{
      'Content-Type':expectedType,'Content-Length':String(end-start+1),
      'Content-Range':'bytes '+start+'-'+end+'/'+content.length,
      'x-goog-generation':state.corrupt&&end>0?'42':state.generation,
    }});
  });
  const request=(url,range,opts={})=>worker.fetch(new Request(url,{headers:{
    ...(range?{Range:range}:{}),'CF-Connecting-IP':'192.0.2.1'},...opts}),env);
  return {request,files,reads,env,state};
}

test('encrypted grants are scoped to one owner, avatar, project, type and method',async t=>{
  const {request,reads,env}=fixture(t,Buffer.from('test'));
  assert.ok(link.startsWith(config.origin+'/v1/'));
  assert.ok(!link.includes(token));
  for (const bad of [raw('avatars/two/audio/a'),raw('avatars/one/videos/a'),raw('avatars/one/images/a'),
      raw('users/owner/moments/secret'),raw('users/else/uploads/audio/song'),raw('avatars/one/audio/../a'),
      raw('avatars/one/audio/a','hauau-prod.firebasestorage.app'),raw('avatars/one/audio/a')+'&another=param',
      raw('avatars/one/audio/a').replace('googleapis.com','googleapis.com.invalid')]){
    assert.equal(publicMediaUrl(config,'one','owner','audio',bad),bad);
  }
  assert.equal((await request(link,null,{method:'DELETE'})).status,403);
  const tampered=link.slice(0,-12)+(link.at(-12)==='a'?'b':'a')+link.slice(-11);
  assert.equal((await request(tampered)).status,403);
  const expired=publicMediaUrl(config,'one','owner','audio',raw('avatars/one/audio/a'),Date.now()-1);
  assert.equal((await request(expired)).status,403);
  env.PROJECT='hauau-prod';assert.equal((await request(link)).status,403);
  env.PROJECT=config.project;env.BURST={limit:async()=>({success:false})};
  assert.equal((await request(link)).status,429);
  assert.equal(reads.length,0);
});

test('one cold fill, warm range and seek re-check the token, revocation denies a warm hit',async t=>{
  const {request,files,reads,state}=fixture(t,Buffer.from('0123456789'));
  const full=await request(link);
  assert.equal(full.status,200);assert.equal(await full.text(),'0123456789');
  assert.equal(files.size,1);
  const seek=await request(link,'bytes=2-4');
  assert.equal(seek.status,206);assert.equal(seek.headers.get('Content-Range'),'bytes 2-4/10');
  assert.equal(await seek.text(),'234');
  assert.equal(await (await request(link,'bytes=-3')).text(),'789');
  assert.equal((await request(link,'bytes=10-')).status,416);
  assert.equal((await request(link,'bytes=1-2,4-6')).status,416);
  assert.equal((await request(link,null,{method:'HEAD'})).headers.get('Content-Length'),'10');
  assert.equal(reads.filter(r=>r.range!=='bytes=0-0').length,1);
  state.deny=true;assert.equal((await request(link)).status,403);
  state.deny=false;state.generation='12';state.corrupt=true;
  assert.equal((await request(link)).status,502);assert.equal(files.size,1);
  state.corrupt=false;assert.equal((await request(link)).status,200);assert.equal(files.size,2);
});

test('seek across 4 MiB blocks fetches only requested blocks and streams the exact range',async t=>{
  const size=4*1024*1024, data=Buffer.alloc(size*3,45);
  data.write('jump',size-2);
  global.FixedLengthStream=class extends TransformStream {
    constructor(length) { super(); assert.equal(length,4); }
  };
  t.after(()=>delete global.FixedLengthStream);
  const {request,files}=fixture(t,data);
  const res=await request(link,'bytes='+(size-2)+'-'+(size+1));
  assert.equal(res.status,206);
  assert.equal(await res.text(),'jump');
  assert.equal(files.size,2);
});

test('a public ticket cannot be used for a disguised object or other MIME type',async t=>{
  const {request,files}=fixture(t,Buffer.from('html'),'text/html');
  assert.equal((await request(link)).status,403);assert.equal(files.size,0);
  const image=raw('avatars/one/images/profile.jpg');
  const video=raw('avatars/one/videos/profile.mp4');
  const profile={id:'one',avatarImageUrl:image,imageUrls:[image],heroImageDurations:{[image]:12},
    feedVideoUrl:video,feedVideoPoster:{source:video,url:raw('avatars/one/videos/thumbs/cover.jpg')}};
  embedMedia(config,profile,'owner',Date.now()+10000);
  assert.notEqual(profile.avatarImageUrl,image);assert.notEqual(profile.feedVideoUrl,video);
  assert.equal(profile.imageUrls[0],profile.avatarImageUrl);
  assert.equal(profile.heroImageDurations[profile.avatarImageUrl],12);
  assert.equal(profile.feedVideoPoster.source,profile.feedVideoUrl);
});

test('only preview derivatives may be signed. Fresh tickets reuse the same version',async t=>{
  const sample=Buffer.from('bounded-preview');
  const {request,reads}=fixture(t,sample);
  const file={bucket:{name:bucket},name:'avatars/one/audio/original.mp3',async getSignedUrl({queryParams}){
    return ['https://storage.googleapis.com/'+bucket+'/'+this.name+'?generation='+queryParams.generation];
  }};
  const issue=gen=>previewUrl(config,file,gen,'audio',sample.length);
  assert.equal(await issue('21'),null);
  file.name='mediaOfferPreviews/'+'a'.repeat(64)+'/admin-image';
  assert.equal(await issue('21'),null);
  file.name=file.name.replace('admin-image','preview');
  assert.equal(await (await request(await issue('21'))).text(),'bounded-preview');
  assert.equal(await (await request(await issue('21'))).text(),'bounded-preview');
  assert.equal(reads.length,1);
  assert.equal((await request(await issue('22'))).status,200);
  assert.equal(reads.length,2);
});

test('poster uses the bounded derivative and an expired ticket cannot read it',async t=>{
  const {request,reads}=fixture(t,Buffer.from('jpeg'),'image/jpeg');
  const issue=deadline=>embedPosterUrl(config,'one','f'.repeat(64),deadline);
  assert.equal(await (await request(issue(Date.now()+10000))).text(),'jpeg');
  assert.equal((await request(issue(Date.now()+10000))).status,200);
  assert.equal((await request(issue(Date.now()-1))).status,403);
  assert.equal(reads.length,1);
  assert.ok(reads[0].url.startsWith('https://us-central1-hauau-dev.cloudfunctions.net/avatarEmbedPoster?id=one&version='));
});
