// Opt in to a real Firefox on macOS, with a temporary profile and no user tabs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {spawn} = require('node:child_process');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');

test('Firefox keeps the visible guest card and its clock across reload and swipe back', {
  timeout: process.env.HAUAU_ALL_GUESTS === '1' ? 900000 : process.env.HAUAU_LOOP === '1' ? 55000 : 35000,
  skip:process.env.HAUAU_LOCAL_FIREFOX !== '1'
}, async t => {
  const url = 'http://127.0.0.1:8080/#/explore';
  const page = await (await fetch(url)).text();
  const config = JSON.parse(page.match(/<script[^>]+id="hauau-firebase-release"[^>]*>([^<]+)<\/script>/)[1]);
  assert.equal(config.options.projectId, 'hauau-dev');
  const profile = await fs.mkdtemp(join(tmpdir(),'hauau-guest-firefox-'));
  const child = spawn('/Applications/Firefox.app/Contents/MacOS/firefox', [
    '-headless','-no-remote','-profile',profile,'--remote-debugging-port','0','about:blank'
  ], {stdio:['ignore','pipe','pipe']});
  const exit = new Promise(resolve=>child.once('close',resolve));
  let socket;
  t.after(async()=>{
    socket?.close();
    if (child.exitCode == null) child.kill();
    await exit;
    await fs.rm(profile,{recursive:true,force:true,maxRetries:3});
  });
  const listener = Promise.withResolvers();
  for (const stream of [child.stdout,child.stderr]) stream.on('data', chunk=>{
    const address = String(chunk).match(/WebDriver BiDi listening on (ws:\/\/(?:localhost|127\.0\.0\.1):\d+)/);
    if (address) listener.resolve(address[1]);
  });
  const timeout = setTimeout(()=>listener.reject(Error('Firefox listener unavailable')),8000);
  socket = new WebSocket(await listener.promise+'/session');
  clearTimeout(timeout);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  let observe;
  let id = 0;
  const calls = new Map();
  socket.onmessage = ({data})=>{
    const msg = JSON.parse(data);
    observe?.(msg);
    const call = calls.get(msg.id);
    if (!call) return;
    calls.delete(msg.id);
    if (msg.error) call.reject(Error(call.method+" "+msg.error));
    else call.resolve(msg.result);
  };
  function send(method,params={}) {
    const call = Promise.withResolvers();
    call.method = method;
    calls.set(++id,call);
    socket.send(JSON.stringify({id,method,params}));
    return call.promise;
  }
  const {capabilities} = await send('session.new',{capabilities:{}});
  t.diagnostic(config.build+' Firefox '+capabilities.browserVersion);
  const [{context}] = (await send('browsingContext.getTree')).contexts;
  if(process.env.HAUAU_ALL_GUESTS==='1')
    return require('./support/guest_directory.cjs')(t,url,send,fn=>observe=fn,context);
  async function running(previous,otherCard) {
    for(let i=0;i<200;i++){
      await delay(35);
      const result = await send('script.evaluate',{target:{context},awaitPromise:false,expression:`JSON.stringify((()=>{
        if(location.href!==${JSON.stringify(url)} || performance.timeOrigin<=${previous} ||
            document.getElementById('home-start'))return;
        const v=Array.from(document.querySelectorAll('video')).find(v=>{
          const r=v.getBoundingClientRect();
          return !v.paused && !v.seeking && v.readyState>=2 && r.top<innerHeight/2 && r.bottom>innerHeight/2;
        });
        if(v?.dataset.avatar && v.currentTime>0) return {origin:performance.timeOrigin,time:v.currentTime,
          duration:v.duration,card:v.dataset.avatar,width:v.videoWidth,height:v.videoHeight,
          x:Math.floor(innerWidth/2),y:Math.floor(innerHeight/2)};
      })())`});
      if (result.result?.value) {
        const sample = JSON.parse(result.result.value);
        if(sample.card !== otherCard) return sample;
      }
    }
    assert.fail('No visible playing guest video after '+(otherCard?'swipe':'navigation'));
  }
  await send('browsingContext.navigate',{context,url,wait:'interactive'});
  const first = await running(0);
  if (process.env.HAUAU_SOUND === '1') {
    const sound = async () => JSON.parse((await send('script.evaluate',{target:{context},awaitPromise:false,
      expression:`JSON.stringify((() => {
        const [v] = [...document.querySelectorAll('video')].filter(v=>!v.paused);
        window.firstSoundPlayer ??= new WeakRef(v);
        const rect = v.getBoundingClientRect();
        return {same:v===window.firstSoundPlayer.deref(),muted:v.muted,
          x:Math.round(rect.left)+32,y:Math.round(rect.bottom)-106};
      })())`})).result.value);
    await delay(1100);
    const {x,y,muted} = await sound();
    assert.equal(muted,true);
    for (const expected of [false,true]) {
      await send('input.performActions',{context,actions:[{type:'pointer',id:'mouse',actions:[
        {type:'pointerMove',x,y,duration:0},{type:'pointerDown',button:0},{type:'pointerUp',button:0}
      ]}]});
      await delay(160);
      const state = await sound();
      assert.equal(state.same,true,'speaker must keep the active video');
      assert.equal(state.muted,expected,'speaker tap');
    }
    t.diagnostic('Speaker off/on/off on the same playing video');
  }
  if (process.env.HAUAU_LOOP === '1') {
    const probe = require('./support/hero_loop_probe.cjs');
    const {result} = await send('script.evaluate',{target:{context},awaitPromise:true,
      expression:`(${probe})().then(JSON.stringify)`});
    t.diagnostic('Loop '+result.value);
  }
  let current = first;
  for (const direction of [0,1,-1]) {
    await delay(700);
    if(direction) await send('input.performActions',{context,actions:[{type:'wheel',id:'wheel',actions:[
      {type:'scroll',x:current.x,y:current.y,deltaX:0,deltaY:direction*620,duration:50}
    ]}]});
    const before = await running(0,direction?current.card:null);
    if (direction===-1) assert.ok(before.card===first.card,'swipe back to initial card');
    await send('browsingContext.reload',{context,wait:'interactive'});
    current = await running(before.origin);
    const delta = (current.time-before.time+before.duration*1.5)%before.duration-before.duration/2;
    t.diagnostic(JSON.stringify({direction,same:current.card===before.card,before:before.time,
      after:current.time,duration:before.duration,width:current.width,height:current.height,delta}));
    assert.ok(current.card===before.card,'Reload changed the visible card');
    assert.equal(current.width,before.width);
    assert.equal(current.height,before.height);
    assert.ok(delta>=-.08,'Reload rewound the video');
  }
});
