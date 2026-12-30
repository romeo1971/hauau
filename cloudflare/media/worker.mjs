// Private R2 binding only. Do not expose the bucket through r2.dev or a public
// domain. No arbitrary fetch URL, client-selected bucket, upload or list API.
const utf8 = new TextEncoder();
const block = 4 * 1024 * 1024;
const base = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length',
  'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox", 'Referrer-Policy': 'no-referrer',
};
const empty = (status, extra) => new Response(null, {status, headers: {...base,...extra}});
const hex = bytes => Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2,'0')).join('');

async function grant(request, env) {
  const url = new URL(request.url);
  const match = /^\/v1\/([A-Za-z0-9_-]{40,12000})$/.exec(url.pathname);
  if (!match || url.search || !/^hauau-(dev|prod)$/.test(env.PROJECT) ||
      !/^[0-9a-f]{64}$/.test(env.MEDIA_KEY)) return;
  try {
    const bytes = Uint8Array.from(atob(match[1].replace(/-/g,'+').replace(/_/g,'/')), c=>c.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw',
      Uint8Array.from(env.MEDIA_KEY.match(/../g), x=>parseInt(x,16)), 'AES-GCM', false, ['decrypt']);
    const body = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),
      additionalData:utf8.encode('hauau-v1:'+env.PROJECT)}, key, bytes.slice(12));
    const data = JSON.parse(new TextDecoder().decode(body));
    if ((data.op==='file' && data.until===undefined) ||
        (Number.isSafeInteger(data.until) && data.until>Date.now())) return data;
  } catch { /* Invalid, expired and wrong-project grants are indistinguishable. */ }
}

async function prefix(project, path, generation) {
  const hash = await crypto.subtle.digest('SHA-256',utf8.encode(JSON.stringify([project,path,generation])));
  return 'cache/v1/'+hex(hash)+'/';
}

async function remove(bucket, key) {
  // Repeat from the beginning after deleting a batch. Safe on event retries.
  for (;;) {
    const page = await bucket.list({prefix:key,limit:1000});
    if (page.objects.length) await bucket.delete(page.objects.map(o=>o.key));
    if (!page.truncated) break;
  }
}

function slice(header, size) {
  if (header===null) return [0,size-1];
  const m = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0,size-Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]),size-1) : size-1;
  return start<=end && start<size ? [start,end] : null;
}

function read(url, range) {
  return fetch(url,{headers:{'Accept-Encoding':'identity',...(range && {Range:range})},
    redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(20000)});
}
function mime(res) {
  return (res.headers.get('Content-Type') || '').split(';')[0].toLowerCase().trim();
}
function revision(res) {
  return res.headers.get('x-goog-generation') || res.headers.get('ETag');
}
const types = {
  image:/^image\/(png|jpeg|jpg|gif|webp|avif|heic|heif)$/,
  audio:/^audio\/(mpeg|mp3|wav|x-wav|mp4|ogg|aac|webm|flac|x-m4a)$/,
  video:/^video\/(mp4|webm|quicktime|x-m4v)$/,
};

// A valid ticket alone must not resurrect a revoked Firebase download token.
// Verify one byte and its version before serving even a warm copy. Never send
// viewer cookies or bearer headers to the origin.
async function describe(data, project) {
  if (data.op==='file' && types[data.kind]) {
    const url = 'https://firebasestorage.googleapis.com/v0/b/'+project+
      '.firebasestorage.app/o/'+encodeURIComponent(data.path)+'?alt=media&token='+encodeURIComponent(data.token);
    const probe = await read(url,'bytes=0-0');
    await probe.body?.cancel();
    const length = /^bytes 0-0\/(\d+)$/.exec(probe.headers.get('Content-Range'));
    const size = Number(length?.[1]), generation = revision(probe);
    if (probe.status!==206 || !generation || !Number.isSafeInteger(size) || size<=0 ||
        !types[data.kind].test(mime(probe))) return;
    return {path:data.path,generation,size,type:mime(probe),url,raw:true};
  }
  if (data.op==='sample' && (data.kind==='audio' || data.kind==='video')) {
    const origin = new URL(data.source);
    if (origin.origin!=='https://storage.googleapis.com' ||
        origin.pathname!=='/'+project+'.firebasestorage.app/'+data.path ||
        !/^mediaOfferPreviews\/[a-f0-9]{64}\/(preview|campaign-audio)$/.test(data.path) ||
        origin.searchParams.get('generation')!==data.generation) return;
    return {path:data.path,generation:data.generation,size:data.size,
      type:data.kind==='audio'?'audio/mpeg':'video/mp4',url:origin.href};
  }
}

async function poster(env, data) {
  const key = await prefix(env.PROJECT,'poster/'+data.id,data.version)+'0';
  const saved = await env.MEDIA.get(key);
  if (saved) return saved.body;
  const url = 'https://us-central1-'+env.PROJECT+'.cloudfunctions.net/avatarEmbedPoster?id='+
    encodeURIComponent(data.id)+'&version='+data.version;
  const res = await read(url);
  if (res.status!==200 || mime(res)!=='image/jpeg') return;
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength>300000 || !bytes.byteLength || data.until<=Date.now()) return;
  await env.MEDIA.put(key,bytes);
  return bytes;
}

// Cache independent, versioned blocks. Seeking to the last second of a large
// video must not fill R2 with the entire film. Interrupted reads never publish
// partial or mixed-version blocks.
async function part(bucket, info, key, index, begin, end) {
  const offset = index*block, last = Math.min(info.size,offset+block)-1;
  const range = {offset:begin-offset,length:end-begin+1};
  const hit = await bucket.get(key+index,{range});
  if (hit && hit.size===last-offset+1) return new Uint8Array(await hit.arrayBuffer());
  const res = await read(info.url,'bytes='+offset+'-'+last);
  const expected = 'bytes '+offset+'-'+last+'/'+info.size;
  if ((res.status!==206 || res.headers.get('Content-Range')!==expected) &&
      !(res.status===200 && offset===0 && last===info.size-1)) throw Error('range');
  if (mime(res)!==info.type || (info.raw && revision(res)!==info.generation) ||
      Number(res.headers.get('Content-Length'))!==last-offset+1) throw Error('version');
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length!==last-offset+1) throw Error('length');
  await bucket.put(key+index,bytes);
  return bytes.subarray(range.offset,range.offset+range.length);
}

async function serve(request,env) {
  if (request.method==='OPTIONS') return empty(204,{'Access-Control-Allow-Methods':'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers':'Range','Access-Control-Max-Age':'3600'});
  if (!['GET','HEAD','DELETE'].includes(request.method)) return empty(405);
  const data = await grant(request,env);
  if (!data) return empty(403);
  if (request.method==='DELETE') {
    if (data.op!=='delete') return empty(403);
    await remove(env.MEDIA,await prefix(env.PROJECT,data.path,data.generation));
    return empty(204);
  }
  if (data.op==='delete') return empty(403);
  if (env.BURST) {
    const ip = request.headers.get('CF-Connecting-IP');
    if (ip && !(await env.BURST.limit({key:ip})).success) return empty(429,{'Retry-After':'10'});
  }
  if (data.op==='poster') {
    const body = await poster(env,data);
    if (!body) return empty(403);
    return new Response(request.method==='HEAD'?null:body,{headers:{...base,'Content-Type':'image/jpeg'}});
  }
  const info = await describe(data,env.PROJECT);
  if (!info) return empty(403);
  const range = request.method==='HEAD'?null:request.headers.get('Range');
  const bounds = slice(range,info.size);
  if (!bounds) return empty(416,{'Content-Range':'bytes */'+info.size});
  const [start,end] = bounds;
  const headers = {...base,'Content-Type':info.type,'Accept-Ranges':'bytes','Content-Length':String(end-start+1)};
  if (range) headers['Content-Range']='bytes '+start+'-'+end+'/'+info.size;
  if (request.method==='HEAD') return empty(200,headers);
  const key = await prefix(env.PROJECT,info.path,info.generation);
  let position = start;
  const next = async () => {
    const index = Math.floor(position/block), stop = Math.min(end,(index+1)*block-1);
    const bytes = await part(env.MEDIA,info,key,index,position,stop);
    position = stop+1;
    return bytes;
  };
  const first = await next();
  const status = range?206:200;
  if (position>end) return new Response(first,{status,headers});
  // FixedLengthStream supplies the actual Content-Length in Workers, required
  // by media clients seeking over multiple blocks.
  const stream = new FixedLengthStream(end-start+1);
  let initial = first;
  const source = new ReadableStream({async pull(controller){
    controller.enqueue(initial ?? await next());
    initial = null;
    if (position>end) controller.close();
  }});
  source.pipeTo(stream.writable).catch(()=>{});
  return new Response(stream.readable,{status,headers});
}

export default {
  async fetch(request,env) {
    try { return await serve(request,env); }
    catch { return empty(502); }
  },
};
