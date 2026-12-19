const assert = require('node:assert/strict');
const {setTimeout: delay} = require('node:timers/promises');
const sharp = require(require.resolve('sharp',{paths:[__dirname+'/../../functions']}));

function sample(){
  if(location.hash!=='#/explore'||window.hauauAvatarViewer?.())return {stop:true};
  if(document.hidden)return {hidden:true};
  const id=window.hauauGuestSelected?.();
  const page=JSON.parse(window.hauauGuestInitial?.()||'null');
  if(!id||!page||document.querySelector('#home-start'))return {};
  const row=page.items.find(r=>r.id===id);
  if(!row)return {};
  const x=Math.floor(innerWidth/2),y=Math.floor(innerHeight/2);
  const visible=e=>{
    const b=e.getBoundingClientRect();
    return b.width>5&&b.height>5&&b.bottom>0&&b.top<innerHeight&&b.left<innerWidth&&b.right>0&&getComputedStyle(e).visibility==='visible'&&getComputedStyle(e).opacity!=='0';
  };
  const all=s=>[...document.querySelectorAll(s)].filter(visible);
  const v=all('video').find(e=>e.dataset.avatar===id&&Math.abs(e.getBoundingClientRect().top+e.getBoundingClientRect().height/2-y)<100);
  const has=(s,key)=>all(s).some(e=>e.dataset[key]===id&&(e.naturalWidth>0||e.tagName!=='IMG'));
  const portrait=all('img[data-avatar-portrait]').find(e=>e.dataset.avatarPortrait===id);
  const key='hauau.playback.v1.'+JSON.stringify(['hauau-dev','',null]);
  const parked=JSON.parse(sessionStorage.getItem(key)||'null')?.guestClocks?.map(r=>r.seconds);
  return {id,x,y,blob:v?.currentSrc.startsWith('blob:'),controlled:!!navigator.serviceWorker.controller,parked,neighbors:[...document.querySelectorAll('video')].filter(e=>e.dataset.avatar!==id).map(e=>[e.currentTime,e.paused]),box:portrait?.getBoundingClientRect().toJSON(),buffer:v?.buffered.length?v.buffered.end(v.buffered.length-1):0,origin:performance.timeOrigin,video:!!row?.feedVideoUrl,playing:!!v&&!v.paused&&!v.seeking&&v.readyState>=2,
    time:v?.currentTime,duration:v?.duration,portrait:has('img[data-avatar-portrait]','avatarPortrait'),
    rail:has('[data-avatar-rail]','avatarRail'),caption:has('[data-avatar-caption]','avatarCaption'),
    imgs:all('img').map(e=>[e.width,e.height,!!e.naturalWidth]),count:page.items.length,next:!!page.next};
}

module.exports=async function directory(t,url,send,listen,context,meter){
  const ff=!!context;
  const evaluate=async expression=>{
    if(ff){
      const r=await send('script.evaluate',{target:{context},awaitPromise:true,expression:'Promise.resolve('+expression+').then(JSON.stringify)'});
      return JSON.parse(r.result?.value||'null');
    }
    return (await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})).result.value;
  };
  // Firefox BiDi does not report all worker traffic. A zero there alone
  // cannot prove a cache hit. Keep decoder and network counters separate.
  const events=[], streams=new Map();
  let network=0,local=0;
  listen(({method,params:p,sessionId:s})=>{
    if(method==='Target.attachedToTarget'&&p.targetInfo.type==='service_worker')
      send('Network.enable',{},p.sessionId).catch(()=>t.diagnostic('worker network unavailable'));
    if(method==='Network.responseReceived'&&p.response.mimeType.startsWith('video/')){
      const r=p.response, item={worker:!!r.fromServiceWorker,disk:!!r.fromDiskCache,bytes:0,body:0};
      events.push(item);streams.set(s+p.requestId,item);
    }
    if(method==='Network.dataReceived'){
      const item=streams.get(s+p.requestId);
      if(item){
        if(item.worker||item.disk)local+=p.dataLength;
        else network+=p.encodedDataLength;
        item.bytes+=p.encodedDataLength;
        item.body+=p.dataLength;
      }
    }
    if(method==='network.responseCompleted'&&p.response.mimeType?.startsWith('video/'))
      {
        if(!p.response.fromCache)network+=p.response.bytesReceived;
        events.push({cached:p.response.fromCache,bytes:p.response.bytesReceived,body:p.response.bodySize});
      }
  });
  if(ff){
    await send('session.subscribe',{events:['network.responseCompleted']});
    await send('browsingContext.navigate',{context,url,wait:'interactive'});
  }else{
    await send('Network.enable');
    await send('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:false,flatten:true,filter:[{type:'service_worker'}]},null);
    await send('Emulation.setDeviceMetricsOverride',{width:498,height:855,deviceScaleFactor:1,mobile:false});
    await send('Page.navigate',{url});
  }
  async function read(old,origin){
    let a;
    for(let i=0;i<130;i++){
      await delay(100);
      a=await evaluate('('+sample+')()');
      if(a?.hidden){i--;continue}
      if(a?.stop&&i>10)assert.fail('outside guest route');
      if(a?.id&&a.id!==old&&a.origin!==origin&&(!a.video||a.playing))return a;
    }
    report(a||{},'timeout');
    assert.fail('Card unavailable');
  }
  function report({id,...a},phase){console.log(JSON.stringify({phase,...a,storageTLS:meter?.(),network,local,events:events.splice(0)}));network=local=0}
  let a=await read();
  const ids=[], cursors=new Set();
  let cursor='';
  do{
    assert.ok(!cursors.has(cursor));
    cursors.add(cursor);
    const page=await evaluate('hauauGuestRead('+JSON.stringify(cursor)+').then(JSON.parse)');
    assert.ok(page?.items);
    ids.push(...page.items.map(r=>r.id));
    cursor=page.next;
  }while(cursor);
  console.log({total:ids.length,pages:cursors.size,initial:ids.indexOf(a.id)});
  const route=[], clocks=new Map(), failures=[], shots=[];
  async function check(phase){
    await delay(950);
    for(let i=0;i<60&&a.video;i++){
      const b=await read();
      if(b.buffer>=b.duration-.05)break;
      await delay(150);
    }
    const b=await read();
    const data=ff?(await send('browsingContext.captureScreenshot',{context})).data:
      (await send('Page.captureScreenshot')).data;
    const frame=sharp(Buffer.from(data,'base64'));
    const {width,height}=await frame.metadata();
    const nav=await frame.extract({left:Math.floor(width/2)-180,top:height-55,width:360,height:46})
      .greyscale().raw().toBuffer();
    let navEdges=0;
    for(let i=1;i<nav.length;i++)if(i%360&&Math.abs(nav[i]-nav[i-1])>32)navEdges++;
    if(navEdges<25)failures.push(['navigation',phase,ids.indexOf(b.id)]);
    shots.push({id:b.id,phase,data,box:b.box});
    const pixels=await sharp(Buffer.from(data,'base64')).resize(240,200,{fit:'fill'}).greyscale().raw().toBuffer();
    let edges=0;
    for(let y=50;y<150;y++)for(let x=100;x<140;x++){
      const i=y*240+x;
      if(Math.abs(pixels[i]-pixels[i-1])>5)edges++;
    }
    const card=ids.indexOf(b.id);
    const last=clocks.get(b.id);
    if(card<0||b.id!==a.id||edges<12||b.video&&(!b.playing||b.time===a.time))failures.push([phase,card]);
    if(phase==='warm'&&(!b.portrait||!b.rail||!b.caption))failures.push(['controls',card]);
    if(last!=null&&b.video&&a.time<last-.1&&last+2<b.duration)failures.push(['rewind',phase,card]);
    report({...b,card,navEdges,edges,start:a.time,prior:last},phase);
    clocks.set(b.id,b.time);
    a=b;
  }
  async function swipe(direction){
    const {x,y,id}=a;
    if(ff)await send('input.performActions',{context,actions:[{type:'wheel',id:'wheel',actions:[
      {type:'scroll',x,y,deltaX:0,deltaY:direction*(2*y+3),duration:50}
    ]}]});
    else await send('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaX:0,deltaY:direction*(2*y+3)});
    a=await read(id);
  }
  await check('initial');
  for(let i=1;i<ids.length;i++){await swipe(1);await check('plainDown')}
  for(let i=1;i<ids.length;i++){await swipe(-1);await check('plainUp')}
  for(let i=0;i<ids.length;i++){
    if(i)await swipe(1);
    route.push(a.id);
    await check('down');
    const before=a;
    if(ff)await send('browsingContext.reload',{context,wait:'interactive'});
    else await send('Page.reload',{ignoreCache:false});
    a=await read(null,before.origin);
    if(a.id!==before.id)failures.push(['reload',i]);
    await check('warm');
  }
  for(let i=route.length-2;i>=0;i--){
    await swipe(-1);
    if(a.id!==route[i])failures.push(['reverse',i]);
    await check('up');
  }
  for(const [card,id] of ids.entries()){
    const group=shots.filter(s=>s.id===id);
    const box=group.find(s=>s.box)?.box;
    if(!box)continue;
    const differences=[];
    const crop=async s=>sharp(Buffer.from(s.data,'base64')).extract({
      left:Math.round(box.x)+6,top:Math.round(box.y)+6,width:16,height:16
    }).removeAlpha().raw().toBuffer();
    const reference=await crop(group.find(s=>s.box));
    for(const shot of group){
      const region=await crop(shot);
      differences.push(Math.round(region.reduce((sum,c,i)=>sum+Math.abs(c-reference[i]),0)/region.length));
    }
    const spread=Math.max(...reference)-Math.min(...reference);
    if(spread<12||differences.some(v=>v>35))failures.push(['portrait',card]);
    console.log({card,spread,portraitDifferences:differences});
  }
  assert.ok(ids.every(id=>route.includes(id)),'Missing directory cards');
  assert.deepEqual(failures,[]);
};
