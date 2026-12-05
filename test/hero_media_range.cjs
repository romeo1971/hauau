const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('a resumed player owns its range requests and a fresh player still fills the hero cache', async () => {
  const handlers = {}, saved = [], pending = [], guestRanges = [];
  const url = 'https://firebasestorage.googleapis.com/v0/b/demo/o/hero';
  const client = {id:'tab', postMessage:message=>saved.push(message)};
  const self = {registration:{scope:'https://demo.test/'}, clients:{get:async()=>client},
    addEventListener:(name, fn)=>{handlers[name] = fn;}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/hero-media-worker.js'),'utf8'), {
    self, URL, Headers, Request, Response, Blob,
    fetch:async req=>{
      if (req.cache !== 'force-cache' && req.headers.has('range')) {
        const first = req.headers.get('range') === 'bytes=0-';
        return new Response(first ? '123' : '456',{status:206,headers:{
          'content-length':'3','content-type':'video/mp4','content-range':first ? 'bytes 0-2/6' : 'bytes 3-5/6'}});
      }
      if (req.cache === 'force-cache') {
        const range = req.headers.get('range');
        guestRanges.push(range);
        if (!range) return new Response('123456', {headers:{'content-length':'6','content-type':'video/mp4'}});
        const split = range === 'bytes=0-';
        return new Response(split ? '123' : '456', {status:206, headers:{
          'content-length':'3','content-type':'video/mp4',
          'content-range':split ? 'bytes 0-2/6' : 'bytes 3-5/6'}});
      }
      assert.equal(req.headers.has('range'), false);
      return new Response('123456', {headers:{'content-length':'6','content-type':'video/mp4'}});
    },
  });
  const watch = (resuming, warmGuestResume = false)=>handlers.message({source:client, data:{type:'hero-watch',
    owner:warmGuestResume ? 'guest-resume' : 'guest', bucket:'demo', url, resuming, warmGuestResume}});
  const requestRange = range=>{
    const request = new Request(url, {headers:{range}});
    Object.defineProperty(request, 'destination', {value:'video'});
    let reply;
    handlers.fetch({request, clientId:'tab', respondWith:p=>{reply = p;}, waitUntil:p=>pending.push(p)});
    return reply;
  };
  watch(true);
  assert.equal(requestRange('bytes=0-'), undefined);
  assert.equal(requestRange('bytes=32000-'), undefined);
  watch(false);
  const response = await requestRange('bytes=0-');
  assert.equal(await response.text(), '123456');
  await Promise.all(pending);
  assert.equal(saved.length, 1);
  assert.equal(await saved[0].blob.text(), '123456');
  watch(true, true);
  const probe = await requestRange('bytes=0-');
  assert.equal(probe.status, 206);
  assert.equal(probe.headers.get('content-range'), 'bytes 0-5/6');
  assert.equal(await probe.text(), '123456');
  await Promise.all(pending);
  assert.deepEqual(guestRanges, [null]);
  assert.equal(saved.length, 2);
  assert.equal(await saved[1].blob.text(), '123456');
  handlers.message({source:client,data:{type:'hero-watch',owner:'guest/p/1/p',bucket:'demo',url,resuming:true}});
  const beginning = await requestRange('bytes=0-');
  const end = await requestRange('bytes=3-');
  assert.equal(beginning.headers.get('content-range'),'bytes 0-2/6');
  assert.equal(end.headers.get('content-range'),'bytes 3-5/6');
  await Promise.all(pending);
  assert.equal(await saved[2].blob.text(),'123456');
});
