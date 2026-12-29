import {el,node,invoke} from './promotion-client.js';
import {styleMediaDialog,bindMediaDismiss} from './campaign-look.js';

import {landingCatalog} from './campaign-language.js';

let labels={};
export async function curationLabels(){
  const language=document.documentElement.lang;
  try{
    labels=await landingCatalog(language);
    if(!labels['campaignAdmin.find'])throw Error('catalog');
  }catch(error){
    if(language==='de')throw error;
    labels=await landingCatalog('de');
    document.documentElement.lang='de';
    document.documentElement.dir='ltr';
  }
  return labels;
}

const decodeBytes=encoded=>Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));

// Both parts belong to the same encoded track. The player keeps its timeline
// and buffered first frames when the rest of the selected preview arrives.
function startVideo(media,clip){
  const source=new MediaSource(),url=URL.createObjectURL(source);
  function append(buffer,bytes){
    return new Promise((resolve,reject)=>{
      const clear=()=>{buffer.removeEventListener('updateend',done);buffer.removeEventListener('error',fail);buffer.removeEventListener('abort',fail);};
      const done=()=>{clear();resolve();},fail=()=>{clear();reject(Error('MP4'));};
      buffer.addEventListener('updateend',done);buffer.addEventListener('error',fail);buffer.addEventListener('abort',fail);
      try{buffer.appendBuffer(bytes);}catch(error){clear();reject(error);}
    });
  }
  const ready=new Promise((resolve,reject)=>{
    source.addEventListener('sourceopen',async()=>{
      URL.revokeObjectURL(url);
      try{
        const buffer=source.addSourceBuffer(clip.mime);
        source.duration=clip.duration;
        await append(buffer,decodeBytes(clip.head));
        resolve(buffer);
      }catch(error){reject(error);}
    },{once:true});
  });
  ready.catch(()=>{});
  media.src=url;
  async function appendTail(encoded){
    const buffer=await ready;
    if(encoded)await append(buffer,decodeBytes(encoded));
    source.endOfStream();
  }
  return {appendTail,releaseUrl:()=>URL.revokeObjectURL(url)};
}

export function mediaViewer(){
  const dialog=el('mediaDialog'),body=el('mediaView'),retry=el('retryMedia');
  // DOM nodes keep decoded images, buffered clips and playback position for this login.
  const recent=new Map(),pending=new Map(),imageRows=new WeakMap(),videoRows=new WeakMap();
  // Reuse delivered previews only inside this foreground list. On expiry the
  // server checks current access and object generation before we display them.
  const reuseMs=30_000;
  let active,turn=0,session=0,scope=0,closing=false;
  const observedTiles=new WeakMap(),tiles=new WeakMap(),inView=new Set(),tileQueue=new Set();
  let loadingTiles=0;
  function pumpTiles(){
    while(loadingTiles<2&&tileQueue.size&&!document.hidden){
      const target=tileQueue.values().next().value;tileQueue.delete(target);
      const row=tiles.get(target);if(!row||!inView.has(target))continue;
      loadingTiles++;
      row.paint().catch(()=>{}).finally(()=>{loadingTiles--;pumpTiles();});
    }
  }
  const tileVisibility=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(!tiles.has(target))continue;
      if(isIntersecting){inView.add(target);tileQueue.add(target);}
      else{inView.delete(target);tileQueue.delete(target);}
    }
    pumpTiles();
  });
  function unbindTile(trigger){
    for(const target of new Set([trigger,observedTiles.get(trigger)])){
      if(!target)continue;
      tileVisibility.unobserve(target);inView.delete(target);tileQueue.delete(target);tiles.delete(target);
    }
  }
  const visibility=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      const row=videoRows.get(target);
      if(isIntersecting)row?.prime();else row?.release();
    }
  });
  function dispose(entry){
    entry.releaseUrl?.();
    if(entry.media && entry.media.tagName!=='IMG'){
      entry.media.pause();entry.media.removeAttribute('src');entry.media.load();
    }
  }
  function clearRecent(){
    document.querySelectorAll('.file-thumb canvas,.file-thumb img[data-display-image]').forEach(canvas=>canvas.remove());
    for(const entry of recent.values())dispose(entry);
    recent.clear();
  }

  function leaveList(){
    visibility.disconnect();
    scope++;
    pending.clear();
    close();
  }
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){
      document.querySelectorAll('.file-thumb canvas,.file-thumb img[data-display-image]').forEach(canvas=>canvas.remove());
      scope++;pending.clear();
      if(dialog.open){detach();body.textContent=loading();}
    }else{
      for(const target of inView)tileQueue.add(target);pumpTiles();
      if(dialog.open)active?.();
    }
  });

  function detach(){
    turn++;
    body.querySelector('video,audio')?.pause();
    body.replaceChildren();
  }
  function close(){
    if(dialog.open){closing=true;detach();dialog.close();closing=false;}
  }
  function reset(){
    visibility.disconnect();scope++;session++;close();active=null;clearRecent();pending.clear();
  }
  function failure(message){
    body.replaceChildren(node('p',message));retry.hidden=false;
  }
  const loading=()=>labels['campaignAdmin.previewLoading'];
  const unavailable=()=>labels['campaignAdmin.previewUnavailable'];

  function fresh(id){
    const entry=recent.get(id);
    if(entry?.scope===scope && performance.now()-entry.checkedAt<reuseMs &&
        (entry.details||entry.expires>Date.now()) && !entry.media?.error)return entry;
  }
  function remember(id,item,result,prior,view,checkedAt){
    let entry;
    if(result.details){entry={details:true};}
    else if(result.unchanged && prior){entry=prior;}
    else {
      if(!result.url&&!result.head)throw Error(unavailable());
      const tag=['audio','video'].includes(item.mediaType)?item.mediaType:'img';
      const media=node(tag);
      if(tag==='img'){media.alt=item.name;media.decoding='async';}
      else {media.controls=true;media.preload='metadata';media.playsInline=true;}
      entry={media,version:result.version,expires:result.head||result.url.startsWith('data:')?Infinity:Date.now()+5*60000};
      media.onerror=()=>{
        if(recent.get(id)===entry)recent.delete(id);
        if(entry.onStartError){entry.onStartError();return;}
        if(dialog.open&&body.contains(media))failure(unavailable());
      };
      if(result.head){media.preload='auto';Object.assign(entry,startVideo(media,result));}
      else media.src=result.url;
      if(tag==='img')media.decode().catch(()=>{});
    }
    entry.checkedAt=checkedAt;entry.scope=view;
    recent.delete(id);recent.set(id,entry);
    for(const [key,value] of recent){
      if(recent.size<=4)break;
      if(key!==id && !body.contains(value.media??null) && ![...inView].some(target=>tiles.get(target)?.id===key) && (value.media?.tagName!=='VIDEO'||value.scope!==scope)){
        recent.delete(key);dispose(value);
      }
    }
    return entry;
  }
  function request(id,item,ref,firstFragment=false,displayImage=false){
    if(pending.has(id))return pending.get(id);
    const generation=session,view=scope,prior=recent.get(id);
    const known=prior?.expires>Date.now()?prior.version:null;
    const input={...ref,version:item.version??null,adminPreview:true,adminMediaView:true,knownVersion:known,...(displayImage&&{displayImage:true})};
    const job=invoke('getMediaOfferPreview',{...input,firstFragment})
      .then(async result=>{
        if(session!==generation||pending.get(id)!==job)return null;
        if(result.head&&!globalThis.MediaSource?.isTypeSupported(result.mime)){
          result=await invoke('getMediaOfferPreview',input);
          if(session!==generation||pending.get(id)!==job)return null;
        }
        return remember(id,item,result,known?prior:null,view,performance.now());
      }).catch(error=>{
        if(generation===session && pending.get(id)===job){
          recent.delete(id);
          if(error.code==='functions/permission-denied'||error.code==='functions/unauthenticated'){
            scope++;clearRecent();pending.clear();
            if(dialog.open){detach();failure(labels['campaignAdmin.denied']);}
          }
        }
        throw error;
      }).finally(()=>{if(pending.get(id)===job)pending.delete(id);});
    pending.set(id,job);
    return job;
  }

  function bind(trigger,item,ref,label,prepared,listScope,requestedAt,options={}){
    const id=JSON.stringify([ref.avatarId,ref.mediaType,ref.documentId,ref.mediaId,item.version]);
    const largePhoto=!!options.poster&&item.mediaType==='image';
    const displayId=largePhoto?id+':display':id;
    const canWarmVideo=item.mediaType==='video';
    if(prepared?.head&&!globalThis.MediaSource?.isTypeSupported(prepared.mime))prepared=null;
    function hasStart(){
      return prepared && listScope===scope && !document.hidden && performance.now()-requestedAt<reuseMs;
    }
    function initial(){
      const cached=fresh(id);
      if(cached)return cached;
      if(!hasStart())return;
      const prior=recent.get(id);
      if(prior?.version===prepared.version && !prior.media?.error){
        prior.scope=scope;prior.checkedAt=requestedAt;return prior;
      }
      const entry=remember(id,item,prepared,null,scope,requestedAt);
      if(entry.appendTail)entry.onStartError=()=>{
        prepared=null;
        if(dialog.open&&body.contains(entry.media))show();
      };
      return entry;
    }
    if(options.tile&&item.mediaType!=='audio'){
      const tile=options.tile,target=options.observerTarget||trigger;
      const paint=async()=>{
        const login=session,view=scope;
        const entry=initial()||await request(id,item,ref,canWarmVideo&&!!globalThis.MediaSource);
        const media=entry?.media;
        const valid=()=>login===session&&view===scope&&!document.hidden&&inView.has(target)&&recent.get(id)===entry;
        if(!valid()||!media){tile.querySelector('canvas')?.remove();return;}
        const frame=()=>{
          if(!valid())return;
          const w=media.videoWidth||media.naturalWidth,h=media.videoHeight||media.naturalHeight;
          if(!w||!h)return;
          if(largePhoto){
            options.poster(media);
            if(tile.querySelector('img[data-display-image="large"]'))return;
            const image=media.cloneNode(false);image.alt='';image.dataset.displayImage='preview';
            tile.replaceChildren(image);
            return;
          }
          const density=window.devicePixelRatio||1;
          const scale=Math.min(1,(tile.clientWidth||target.clientWidth)*density/w,(tile.clientHeight||target.clientHeight)*density/h);
          if(!scale)return;
          const canvas=node('canvas');
          canvas.width=Math.max(1,Math.round(w*scale));
          canvas.height=Math.max(1,Math.round(h*scale));
          canvas.getContext('2d').drawImage(media,0,0,canvas.width,canvas.height);
          tile.querySelector('canvas')?.remove();tile.append(canvas);
          if(options.poster)options.poster(media.tagName==='IMG'?media:canvas);
        };
        if(media.tagName==='IMG'){await media.decode();frame();}
        else if(media.readyState>=2)frame();
        else media.addEventListener('loadeddata',frame,{once:true});
      };
      if(largePhoto){
        const paintDisplay=async()=>{
          const entry=fresh(displayId)||await request(displayId,item,ref,false,true);
          if(!entry?.media)return;
          await entry.media.decode();
          if(!inView.has(trigger)||fresh(displayId)!==entry||document.hidden)return;
          const image=entry.media.cloneNode(false);image.alt='';image.dataset.displayImage='large';
          tile.replaceChildren(image);
        };
        tiles.set(trigger,{id:displayId,paint:paintDisplay});tileVisibility.observe(trigger);
      }
      observedTiles.set(trigger,target);tiles.set(target,{id,paint});tileVisibility.observe(target);
    }
    function complete(entry){
      if(!entry.appendTail||entry.completing)return;
      const login=session,view=scope;
      const valid=()=>login===session && scope===view && recent.get(id)===entry;
      entry.completing=invoke('getMediaOfferPreview',{...ref,version:item.version,adminPreview:true,adminMediaView:true,continueVersion:entry.version})
        .then(async result=>{
          if(!valid())return;
          if(result.version===entry.version && typeof result.tail==='string'){
            await entry.appendTail(result.tail);entry.appendTail=null;
          }else if(result.url){
            const next=remember(id,item,result,null,view,performance.now());
            if(dialog.open&&body.contains(entry.media)){entry.media.pause();body.replaceChildren(next.media);}
          }else throw Error(unavailable());
        }).catch(error=>{
          if(!valid())return;
          const showing=dialog.open&&body.contains(entry.media);
          prepared=null;recent.delete(id);
          if(error.code==='functions/permission-denied'||error.code==='functions/unauthenticated'){
            scope++;clearRecent();pending.clear();if(dialog.open){detach();failure(labels['campaignAdmin.denied']);}
          }else if(showing){show();}
        }).finally(()=>{
          entry.completing=null;
          if(view!==scope && entry.scope===scope && recent.get(id)===entry && dialog.open &&
              body.contains(entry.media) && !document.hidden)complete(entry);
        });
    }
    function prime(){
      if(!dialog.open && !navigator.connection?.saveData && hasStart())initial();
    }
    function release(){
      const entry=recent.get(id);
      if(entry?.appendTail && !entry.opened && !body.contains(entry.media)){
        recent.delete(id);dispose(entry);
      }
    }
    let dwell;
    function prepare(){
      if(closing||dialog.open||document.hidden||!trigger.getClientRects().length||fresh(id)||hasStart())return;
      return request(id,item,ref).catch(()=>{});
    }
    function leave(){
      clearTimeout(dwell);
    }
    // Missing prepared clips use the on-demand path when selected.
    function anticipate(){
      clearTimeout(dwell);
      if(!closing && !dialog.open && !navigator.connection?.saveData &&
          (item.mediaType==='image'||canWarmVideo||recent.has(id)))dwell=setTimeout(prepare,100);
    }
    if(item.mediaType==='image')imageRows.set(trigger,prepare);
    if(canWarmVideo)videoRows.set(trigger,{prepare,prime,release});
    trigger.onpointerenter=event=>{if(event.pointerType==='mouse')anticipate();};
    trigger.onfocus=event=>{
      if(trigger.matches(':focus-visible') && !dialog.contains(event.relatedTarget))anticipate();
    };
    trigger.onpointerleave=leave;
    trigger.onpointercancel=leave;
    trigger.onblur=leave;
    trigger.onpointerdown=event=>{if(event.pointerType==='mouse'&&event.isPrimary&&event.button===0)prepare();};
    trigger.onkeydown=event=>{if(event.key==='Enter'||event.key===' ')prepare();};
    async function show(event){
      clearTimeout(dwell);
      detach();const token=turn;
      active=show;
      styleMediaDialog(dialog,trigger);
      el('mediaTitle').textContent=item.name;
      el('mediaContext').textContent=item.owner+' · '+label;
      retry.hidden=true;
      const cached=largePhoto?fresh(displayId):initial();
      if(cached?.media)body.replaceChildren(cached.media);
      else body.textContent=loading();
      if(!dialog.open)dialog.showModal();
      const play=media=>{if(event&&options.play&&media?.play)media.play().catch(()=>{});};
      if(cached){cached.opened=true;complete(cached);play(cached.media);}
      // Start a conditional check on reuse without holding the decoded frame
      // behind the round trip. Rapid close/open shares the last check.
      const validate=cached && !cached.completing && performance.now()-cached.checkedAt>1200;
      if(cached?.media&&!validate)return;
      try{
        const entry=validate||!cached?await request(displayId,item,ref,false,largePhoto):cached;
        if(!entry||turn!==token||!dialog.open)return;
        if(entry.details){
          const info=[item.category,...(item.tags||[])].filter(Boolean).join(' · ');
          body.replaceChildren(...(info?[node('p',info)]:[]),node('p',labels['campaignAdmin.documentNoPreview']));
        }else if(entry.media.error || (entry.media.tagName==='IMG' && entry.media.complete && !entry.media.naturalWidth)){
          recent.delete(displayId);failure(unavailable());
        }else{
          if(!body.contains(entry.media)){body.querySelector('video,audio')?.pause();body.replaceChildren(entry.media);}
          complete(entry);
          if(entry!==cached)play(entry.media);
        }
      }catch(error){
        if(turn===token&&dialog.open){detach();failure(['functions/permission-denied','functions/unauthenticated'].includes(error.code)?labels['campaignAdmin.denied']:unavailable());}
      }
    }
    trigger.onclick=show;
  }
  retry.onclick=()=>active?.();
  el('closeMedia').onclick=close;
  bindMediaDismiss(dialog,close);
  dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  dialog.addEventListener('close',()=>{if(!dialog.open){detach();active=null;}});
  async function warmVisible(pane){
    if(document.hidden||dialog.open||navigator.connection?.saveData||!pane.getClientRects().length)return;
    const visible=[];
    for(const trigger of pane.querySelectorAll('.medium-name')){
      const video=videoRows.get(trigger);
      if(video)visibility.observe(trigger);
      const box=trigger.getBoundingClientRect();
      if(!box.height||box.bottom<=0||box.top>=innerHeight)continue;
      if(video){video.prime();visible.push(video.prepare);}
      const image=imageRows.get(trigger);
      if(image&&visible.length<3)visible.push(image);
    }
    const view=scope;
    // Let the first free slot start the next image, even if a HEIC is still decoding.
    async function worker(){
      while(view===scope && visible.length)await visible.shift()();
    }
    await Promise.all([worker(),worker()]);
  }
  return {bind,unbindTile,close,leaveList,reset,warmVisible,get scope(){return scope;}};
}
