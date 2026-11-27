const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {confirmChatSpeech} = require('../lib/avatarChat');

test('only a successful, explicit orchestration acknowledgement suppresses the client audio fallback', async () => {
  let dispatchedTurn;
  const server = http.createServer(async (req,res) => {
    if (req.url === '/abort') {
      let body = ''; for await (const chunk of req) body += chunk.toString();
      dispatchedTurn = JSON.parse(body).turn_id;
      req.socket.destroy(); return;
    }
    if (req.url === '/slow') {
      res.writeHead(200,{'content-type':'application/json'});
      res.write('{"status":');
      return;
    }
    res.writeHead(req.url === '/bad-http' ? 503 : req.url === '/forbidden' ? 403 : 200,{'content-type':'application/json'});
    res.end(req.url === '/invalid' ? 'broken' : JSON.stringify({status:req.url.slice(1)}));
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  try {
    const root='http://127.0.0.1:'+server.address().port;
    const payload={text:'synthetic',room:'room',voice_id:'synthetic',turn_id:'synthetic-turn-0001'};
    assert.equal(await confirmChatSpeech(root+'/ok',payload),'accepted');
    for (const status of ['ignored','rejected','forbidden']) {
      assert.equal(await confirmChatSpeech(root+'/'+status,payload,100),'rejected',status);
    }
    for (const status of ['error','bad-http','invalid','abort','slow']) {
      assert.equal(await confirmChatSpeech(root+'/'+status,payload,100),'unknown',status);
    }
    assert.equal(dispatchedTurn,payload.turn_id);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
});
