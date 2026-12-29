import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {startElevenStream} from '../dist/eleven_adapter.js';
import {attachSpeech} from '../dist/speech_session.js';

function fixture(controller) {
  const socket = new EventEmitter(), writes = [], audio = [];
  socket.readyState = 0;
  socket.terminate = () => {socket.readyState = 3; socket.emit('close',1006);};
  socket.send = frame => writes.push(JSON.parse(frame).text);
  const pending = startElevenStream({
    signal:controller.signal, voice_id:'fixture', apiKey:'fixture', text:'sample',
    onAudio:chunk=>audio.push(chunk), onTimestamp:()=>{},
  }, () => socket);
  return {socket, writes, pending, audio};
}

test('disconnect or replacement during connection sends no provider frames',async()=>{
  const a = new AbortController(), first = fixture(a);
  a.abort();
  first.socket.emit('open');
  await assert.rejects(first.pending,{name:'AbortError'});
  assert.equal(first.socket.readyState,3);
  assert.deepEqual(first.writes,[]);
  const b = new AbortController(), second = fixture(b);
  second.socket.readyState = 1;
  second.socket.emit('open');
  assert.deepEqual(second.writes,[' ','sample','']);
  b.abort();
  await assert.rejects(second.pending,{name:'AbortError'});
  second.socket.emit('message',JSON.stringify({audio:'YQ=='}));
  assert.deepEqual(second.audio,[]);
  assert.equal(second.socket.readyState,3);
});

test('already cancelled speech cannot start a connection',async()=>{
  const controller = new AbortController();
  controller.abort();
  const job = fixture(controller);
  await assert.rejects(job.pending,{name:'AbortError'});
  assert.equal(job.socket.listenerCount('open'),0);
});

for (const name of ['http_wrapper','lipsync_handler']) {
  test(name+' cancels pending speech on disconnect, stop or replacement',async()=>{
    // Load only the compiled connection callback. No listeners on network
    // ports, runtime configuration files or outbound requests in this test.
    const source=readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8');
    const start=source.indexOf('wss.on("connection"');
    const end=source.indexOf('\n});',start)+4;
    assert.ok(start>=0&&end>start);
    const wss=new EventEmitter(), writes=[], sockets=[];
    let authorize;
    const pending=new Promise(resolve=>{authorize=resolve;});
    runInNewContext(source.slice(start,end),{
      wss,AbortController,WebSocket:{OPEN:1},setTimeout,clearTimeout,
      process:{env:{LIVE_VOICE_CHAT:'1',ELEVENLABS_API_KEY:'local'}},
      attachSpeech:(client,key)=>attachSpeech(client,key,
        msg=>msg.text==='delayed'?pending:'voice',
        opts=>startElevenStream(opts,()=>{
        const ws=new EventEmitter();
        ws.readyState=0;
        ws.send=frame=>writes.push(JSON.parse(frame).text);
        ws.terminate=()=>{ws.readyState=3;ws.emit('close',1006);};
        sockets.push(ws);
        return ws;
      })),
    });
    for (const action of ['close','stop','replace']) {
      const client=new EventEmitter();
      client.readyState=1;
      client.close=()=>{client.readyState=3;client.emit('close');};
      const frames=[];
      client.send=frame=>frames.push(JSON.parse(frame));
      wss.emit('connection',client);
      const speak=text=>client.emit('message',JSON.stringify({type:'speak',text}));
      const first=sockets.length;
      speak('delayed');
      speak('cancelled');
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(sockets.length,first+1);
      if(action==='close')client.close();
      if(action==='stop')client.emit('message','{"type":"stop"}');
      if(action==='replace')speak('replacement');
      authorize('voice');
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(sockets[first].readyState,3);
      sockets[first].emit('open');
      assert.deepEqual(writes,[]);
      if(action==='replace'){
        sockets.at(-1).readyState=1;
        sockets.at(-1).emit('open');
        assert.deepEqual(writes,[' ','replacement','']);
      }
      client.close();
      assert.deepEqual(frames,[]);
    }
  });
}

test('only nonempty audio and an explicit provider final acknowledge playback', async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  for(const end of ['error','close','rejected','broken','empty','timeout','final']) {
    const client=new EventEmitter(), provider=new EventEmitter(), messages=[];
    client.readyState=1;
    client.send=frame=>messages.push(JSON.parse(frame));
    client.close=()=>{client.readyState=3;client.emit('close');};
    provider.readyState=1;
    provider.send=()=>{};
    provider.terminate=()=>{provider.readyState=3;provider.emit('close',1006);};
    attachSpeech(client,'local',async()=>'voice',opts=>startElevenStream(opts,()=>provider));
    client.emit('message','{"type":"speak","text":"fixture"}');
    await tick();
    provider.emit('open');
    if(end!=='empty')provider.emit('message','{"audio":"YQ=="}');
    await tick();
    assert.ok(messages.every(frame=>frame.type==='audio'));
    if(end==='error')provider.emit('error',new Error('lost connection'));
    if(end==='close')provider.emit('close',1000);
    if(end==='rejected')provider.emit('message','{"error":"rejected","isFinal":true}');
    if(end==='broken')provider.emit('message','not json');
    if(end==='empty'||end==='final')provider.emit('message','{"isFinal":true}');
    if(end==='timeout')t.mock.timers.tick(15001);
    await tick();
    provider.emit('message','{"isFinal":true}');
    provider.emit('error',new Error('late'));
    t.mock.timers.tick(15001);
    await tick();
    assert.deepEqual(messages.filter(row=>row.type!=='audio'),end==='final'
      ? [{type:'done',isFinal:true}]:[{type:'error',message:'Audio unavailable'}],end);
    assert.equal(client.readyState,3);
    assert.equal(provider.readyState,3);
  }
});
