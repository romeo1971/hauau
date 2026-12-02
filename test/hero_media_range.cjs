const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('a resumed player owns its range requests and a fresh player still fills the hero cache', async () => {
  const handlers = {}, saved = [], pending = [];
  const url = 'https://firebasestorage.googleapis.com/v0/b/demo/o/hero';
  const client = {id:'tab', postMessage:message=>saved.push(message)};
  const self = {registration:{scope:'https://demo.test/'}, clients:{get:async()=>client},
    addEventListener:(name, fn)=>{handlers[name] = fn;}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/hero-media-worker.js'),'utf8'), {
    self, URL, Headers, Request, Response, Blob,
    fetch:async req=>{
      assert.equal(req.headers.has('range'), false);
      return new Response('123456', {headers:{'content-length':'6','content-type':'video/mp4'}});
    },
  });
  const watch = resuming=>handlers.message({source:client, data:{type:'hero-watch',
    owner:'guest', bucket:'demo', url, resuming}});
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
});
