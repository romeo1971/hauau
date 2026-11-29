import {node,el,button,invoke} from './promotion-client.js';
import {recentGuestItem,rememberCartOrder,completeCartOrder} from './campaign-cart.js';
import {euroOrder} from './campaign-euro-price.js';
import {styleMediaDialog,bindMediaDismiss} from './campaign-look.js';

// A storefront keeps a short-lived preview per file so repeated placements share one read.
export function campaignPreviews(campaignId,{creatorPreview=false,localPreview}={}){
  const cache=new Map(),tiles=new WeakMap();
  const visible=new IntersectionObserver(entries=>{
    for(const entry of entries)if(entry.isIntersecting){
      visible.unobserve(entry.target);tiles.get(entry.target)?.();
    }
  });
  function fetchPreview(item,{displayImage=false}={}){
    const full=creatorPreview&&displayImage&&item.mediaType==='image';
    const id=JSON.stringify([item.avatarId,item.mediaType,item.documentId,creatorPreview?item.version:null,full]);
    const saved=cache.get(id);
    if(saved&&Date.now()<saved.until)return saved.result;
    const result=(localPreview?localPreview(item):invoke('getMediaOfferPreview',{avatarId:item.avatarId,mediaType:item.mediaType,documentId:item.documentId,mediaId:item.mediaId,
      ...(creatorPreview?{creatorPreview:true,version:item.version,...(full&&{displayImage:true})}:{campaignId})}))
      .catch(error=>{if(cache.get(id)?.result===result)cache.delete(id);throw error;});
    cache.set(id,{until:Date.now()+30000,result});return result;
  }
  function observe(cover,item,sleeve,paintArtwork=()=>{},{eager=false}={}){
    function paint(source){
      if(!cover.isConnected)return;
      if(!sleeve.querySelector('[data-full-photo]'))sleeve.replaceChildren(source);
      paintArtwork(source);
    }
    tiles.set(cover,async()=>{
      try{
        if(!cover.isConnected)return;
        if(item.thumbnail){
          const image=node('img');image.alt='';image.referrerPolicy='no-referrer';image.src=item.thumbnail;
          try{
            await image.decode();
            paint(image);
            return;
          }catch{/* A legacy thumbnail may no longer be readable. Ask for the authorized preview. */}
        }
        if(item.mediaType==='audio'||!cover.isConnected)return;
        const {url}=await fetchPreview(item);
        if(!url||!cover.isConnected)return;
        if(item.mediaType==='video'){
          const video=node('video');video.muted=true;video.playsInline=true;video.preload='auto';video.src=url;
          video.addEventListener('loadeddata',()=>{
            try{
              if(!cover.isConnected)return;
              const canvas=node('canvas');canvas.width=video.videoWidth;canvas.height=video.videoHeight;
              if(canvas.width&&canvas.height){canvas.getContext('2d').drawImage(video,0,0);canvas.className='release-cover';paint(canvas);}
            }finally{video.removeAttribute('src');video.load();}
          },{once:true});
        }else{
          const image=node('img');image.className='release-cover';image.alt='';image.src=url;
          await image.decode();
          paint(image);
        }
      }catch{/* The artwork button retries through the regular preview action. */}
    });
    if(eager)queueMicrotask(tiles.get(cover));else visible.observe(cover);
  }
  function observeDisplay(cover,item,sleeve){
    if(!creatorPreview||item.mediaType!=='image')return;
    tiles.set(cover,async()=>{
      try{
        const {url}=await fetchPreview(item,{displayImage:true});
        if(!url||!cover.isConnected)return;
        const image=node('img');image.alt='';image.dataset.fullPhoto='';image.src=url;
        await image.decode();
        if(cover.isConnected)sleeve.replaceChildren(image);
      }catch{/* Keep the smaller preview while the original size is unavailable. */}
    });
    visible.observe(cover);
  }
  function clearTiles(host){
    for(const tile of host.querySelectorAll('.media-list-preview'))visible.unobserve(tile);
  }
  return {fetchPreview,observe,observeDisplay,clearTiles,close(){visible.disconnect();cache.clear();}};
}
export function landingMedia(item,previews,sleeve,labels={}){
  const t=(key,fallback)=>labels['campaignShop.'+key]||fallback;
  let previous;
  const open=button('',async()=>{
    const dialog=el('landingMedia'),host=el('landingMediaBody');
    styleMediaDialog(dialog,open);
    el('landingMediaClose').textContent=t('close','Schließen');
    open.closest('.scene-shop')?.querySelectorAll('audio,video').forEach(media=>media.pause());
    el('landingMediaTitle').textContent=item.name;host.replaceChildren();dialog.showModal();
    const waiting=node('p',t('loadingPreview','Vorschau wird geladen …'));host.append(waiting);
    const valid=()=>dialog.open&&waiting.parentNode===host;
    try{
      const data=await previews.fetchPreview(item,{displayImage:true});
      if(!valid())return;
      const source=data.url||(item.mediaType==='document'?item.thumbnail:null);
      if(!source){waiting.textContent=t('missingDocument','Für dieses Dokument ist kein Vorschaubild hinterlegt.');return;}
      const playable=['audio','video'].includes(item.mediaType);
      if(previous?.source!==source||previous.media.error){
        const media=node(playable?item.mediaType:'img');
        if(playable){media.controls=true;media.playsInline=true;if(item.mediaType==='video'&&item.thumbnail)media.poster=item.thumbnail;}
        else media.alt=item.name;
        media.src=source;previous={source,media};
      }
      const {media}=previous;
      if(item.mediaType==='audio'&&item.thumbnail&&open.closest('.scene-shop')){
        const cover=node('img');cover.className='viewer-cover';cover.alt='';cover.src=item.thumbnail;
        host.replaceChildren(cover,media);
      }else host.replaceChildren(media);
      if(playable){
        if(item.mediaType==='audio')media.ontimeupdate=()=>{if(media.currentTime>=20){media.pause();media.currentTime=0;}};
        await media.play().catch(()=>{});
      }
    }catch(error){if(valid())waiting.textContent=error.message;}
  });
  open.className='release-cover-link';
  open.setAttribute('aria-haspopup','dialog');
  open.refreshLanguage=()=>open.setAttribute('aria-label',[item.name,labels['campaignShop.'+item.mediaType]].filter(Boolean).join(' · '));
  open.refreshLanguage();
  open.append(sleeve);return open;
}
export function bindLandingMedia(){
  const dialog=el('landingMedia');
  const pause=()=>dialog.querySelectorAll('video,audio').forEach(m=>m.pause());
  const close=()=>dialog.close();
  el('landingMediaClose').onclick=close;
  bindMediaDismiss(dialog,close);
  dialog.onclose=()=>{if(!dialog.open){pause();el('landingMediaBody').replaceChildren();}};
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause();});
  window.addEventListener('pagehide',pause);
}
export function cartPayment(items,campaignId,uid,labels={}){
  const input=items.map(i=>({avatarId:i.avatarId,documentId:i.documentId,mediaId:i.mediaId,mediaType:i.mediaType,position:i.position,version:i.version,amount:i.cents,currency:i.currency,
    expectedCredits:i.creditPriceEurCents,...(i.cents>0&&{sellerRevision:i.sellerDisclosure?.revision,deliveryConsent:i.sellerDisclosure?.kind==='private'?'digital-private-v1':'digital-media-v1'})}));
  return async function pay(method){
    const expectedTotal=method==='stripe'?euroOrder(items)?.total:undefined;
    const key='hauau.cart.attempt.'+JSON.stringify([campaignId,uid,method,input,...(expectedTotal?[expectedTotal]:[])]);
    let requestId=sessionStorage.getItem(key);
    if(!requestId){requestId=crypto.randomUUID();sessionStorage.setItem(key,requestId);}
    try{
      const repeatPrompt=name=>window.confirm(name+' — '+(labels['campaignShop.repeat']||'In den letzten fünf Minuten gekauft. Erneut kaufen?'));
      const recent=!uid&&recentGuestItem(items);
      if(recent&&!repeatPrompt(recent.name))return;
      const start=confirmRepeat=>invoke('campaignMediaCheckout',{action:'start',campaignId,method,requestId,items:input,confirmRepeat,...(expectedTotal&&{expectedTotal})});
      let result;
      try{result=await start(!!recent);}catch(error){
        if(error.details?.reason!=='recent_purchase')throw error;
        if(!repeatPrompt(error.details.name))return;
        result=await start(true);
      }
      if(expectedTotal&&result.quotedTotal!==expectedTotal)throw Error(labels['campaignShop.unavailable']||'Bitte die Kasse neu laden.');
      rememberCartOrder(result.order,key,items,!uid,campaignId);
      if(result.url){const url=new URL(result.url);if(url.protocol!=='https:')throw Error('Ungültiger Checkout.');location.assign(url.href);return true;}
      if(!result.ok)throw Error('Zahlung noch offen.');
      completeCartOrder(result.order);location.assign('/promotion.html?order='+encodeURIComponent(result.order));return true;
    }catch(e){if(e.code==='functions/failed-precondition')sessionStorage.removeItem(key);throw e;}
  };
}
