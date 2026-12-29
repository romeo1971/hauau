import {node,el,button,invoke} from './promotion-client.js';
import {cartItemLabel,hasCartPrice,recentGuestPurchase,rememberCartOrder,completeCartOrder} from './campaign-cart.js';
import {priceLabel,publicPhotos} from './campaign-templates.js';
import {styleMediaDialog,bindMediaDismiss} from './campaign-look.js';

// A storefront keeps a short-lived preview per file so repeated placements share one read.
export function campaignPreviews(campaignId,{creatorPreview=false,localPreview,labels={},publication,viewer,publicItems=[],checkedPhotos,retained=[],onAccessError}={}){
  const cache=new Map(),tiles=new WeakMap();
  const failed=new Map();
  // Only small public previews from the same tab, revision and visitor.
  // Opening the viewer still requires a successful version and access check.
  const {scope,photos,slots,previewKey}=publicPhotos(campaignId,publication,viewer,publicItems);
  // The owner's previous thumbnails stay separate from the public photo store.
  if(creatorPreview)for(const item of retained){
    if(item?.mediaType==='image'&&item.photoVersion&&item.thumbnail?.length<=250000&&/^data:image\/(jpeg|webp|png);base64,/.test(item.thumbnail)){
      photos.set(previewKey(item),{version:item.photoVersion,url:item.thumbnail});
    }
  }
  let closed=false;
  function remember(id,file){
    if(closed)return;
    if(file?.version&&file.url?.length<=250000&&/^data:image\/(jpeg|webp|png);base64,/.test(file.url))photos.set(id,file);
    else photos.delete(id);
    if(scope)storePhotos();
  }
  function storePhotos(){
    try{
      sessionStorage.setItem('hauau.landingPhotos',JSON.stringify({scope,images:[...photos]}));
    }catch{}
  }
  function cacheRead(id,result,validating=false){
    cache.set(id,{until:Date.now()+30000,result,validating});
    return result;
  }
  if(scope&&checkedPhotos){
    let updated=false;
    slots.forEach((id,index)=>{
      if(!id||cache.has(id))return;
      const file=checkedPhotos[publicItems[index].version];
      if(!file?.version)return;
      if(file.unchanged){
        if(photos.get(id)?.version!==file.version)return;
      }else{
        if(!file.url||file.url.length>250000||!file.url.startsWith('data:image/jpeg;base64,'))return;
        photos.set(id,file);updated=true;
      }
      cacheRead(id,Promise.resolve(photos.get(id)));
    });
    if(updated)storePhotos();
  }
  const visible=new IntersectionObserver(entries=>{
    for(const entry of entries)if(entry.isIntersecting){
      visible.unobserve(entry.target);tiles.get(entry.target)?.();
    }
  });
  function fetchPreview(item,{displayImage=false,retainedDisplay}={}){
    const full=creatorPreview&&displayImage&&item.mediaType==='image';
    // A reduced display image can validate the card, never satisfy a full-screen request.
    const id=previewKey(item,full);
    const saved=cache.get(id);
    if(saved&&Date.now()<saved.until){
      if(saved.validating&&!retainedDisplay)return saved.result.then(data=>data.unchanged?fetchPreview(item,{displayImage}):data);
      return saved.result;
    }
    const reusable=(scope||creatorPreview&&!full)&&item.mediaType==='image'&&item.version;
    const photo=reusable&&photos.get(id);
    const knownVersion=photo?.version||retainedDisplay?.dataset.displayVersion;
    const result=(localPreview?localPreview(item):invoke('getMediaOfferPreview',{avatarId:item.avatarId,mediaType:item.mediaType,documentId:item.documentId,mediaId:item.mediaId,
      ...(knownVersion&&{knownVersion}),
      ...(creatorPreview?{creatorPreview:true,version:item.version,...(full&&{displayImage:true})}:{campaignId})}))
      .then(data=>{
        if(photo&&data.unchanged&&data.version===photo.version)return photo;
        if(retainedDisplay&&data.unchanged){
          if(cache.get(id)?.result===result)cache.delete(id);
          return data;
        }
        if(reusable)remember(id,data);
        return data;
      })
      .catch(error=>{
        if(cache.get(id)?.result===result)cache.delete(id);
        // A cancelled request on a second reload does not revoke a photo.
        if(photo&&scope&&/^(functions\/)?(permission-denied|unauthenticated|not-found|failed-precondition)$/.test(error?.code)){
          remember(id,null);
        }
        if(!closed&&creatorPreview)onAccessError?.(error,item);
        throw error;
      });
    return cacheRead(id,result,!!retainedDisplay);
  }
  function observe(cover,item,sleeve,paintArtwork=()=>{},{eager=false}={}){
    function paint(source){
      if(!cover.isConnected)return;
      if(!sleeve.querySelector('[data-full-photo]'))sleeve.replaceChildren(source);
      paintArtwork(source);
    }
    async function load(){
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
        if(!cover.isConnected)return;
        if(!url)throw Error();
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
          const shown=sleeve.querySelector('img');
          if(scope&&shown?.naturalWidth&&shown.getAttribute('src')===url)return;
          const image=node('img');image.className='release-cover';image.alt='';image.src=url;
          try{await image.decode();}
          catch(error){cache.delete(previewKey(item));if(scope||creatorPreview)remember(previewKey(item),null);throw error;}
          paint(image);
        }
      }catch{
        if(scope&&item.mediaType==='image'&&!photos.has(previewKey(item))){
          sleeve.replaceChildren();
          cover.querySelector('.shop-mini')?.replaceChildren();
        }
        if(!campaignId||item.mediaType!=='image'||!cover.isConnected||sleeve.querySelector('img'))return;
        const prompt=node('span',[labels['campaignAdmin.previewUnavailable'],labels['campaignShop.retryTranslation']].filter(Boolean).join('\n'));
        prompt.className='shop-retry';sleeve.replaceChildren(prompt);
        const key=previewKey(item);
        if(!failed.has(key))failed.set(key,new Set());
        failed.get(key).add(load);
        const retry=()=>{
          const tasks=failed.get(key);failed.delete(key);
          tasks?.forEach(task=>task());
        };
        cover.onclickRetry=retry;
        sleeve.onclick=retry;
      }
    }
    if(campaignId&&item.mediaType==='image')cover.addEventListener('click',()=>cover.onclickRetry?.());
    tiles.set(cover,load);
    if(eager)queueMicrotask(tiles.get(cover));else visible.observe(cover);
  }
  function observeDisplay(cover,item,sleeve){
    if(!creatorPreview||item.mediaType!=='image')return;
    tiles.set(cover,async()=>{
      try{
        const retainedDisplay=sleeve.querySelector('img[data-retained][data-display-version]');
        const {url,version}=await fetchPreview(item,{displayImage:true,retainedDisplay});
        if(!url||!cover.isConnected)return;
        const image=node('img');image.alt='';image.dataset.fullPhoto='';image.src=url;
        if(version)image.dataset.displayVersion=version;
        await image.decode();
        if(cover.isConnected)sleeve.replaceChildren(image);
      }catch{/* Keep the smaller preview while the original size is unavailable. */}
    });
    visible.observe(cover);
  }
  function clearTiles(host){
    for(const tile of host.querySelectorAll('.media-list-preview'))visible.unobserve(tile);
  }
  return {fetchPreview,observe,observeDisplay,clearTiles,photo:item=>photos.get(previewKey(item)),
    close(){closed=true;visible.disconnect();cache.clear();photos.clear();failed.clear();}};
}
export function landingMedia(item,previews,sleeve,labels={}){
  const t=(key,fallback)=>labels['campaignShop.'+key]||fallback;
  let previous;
  const open=button('',async()=>{
    const dialog=el('landingMedia'),host=el('landingMediaBody');
    styleMediaDialog(dialog,open);
    el('landingMediaClose').textContent=t('close','Schließen');
    open.closest('.scene-shop')?.querySelectorAll('audio,video').forEach(media=>media.pause());
    const caption=item.mediaType==='image'&&open.closest('.shop-product')?.querySelector('.shop-caption');
    const title=caption?.textContent||item.name;
    el('landingMediaTitle').textContent=title;host.replaceChildren();dialog.showModal();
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
        media.src=source;previous={source,media};
      }
      const {media}=previous;
      if(!playable)media.alt=title;
      if(item.mediaType==='audio'&&item.thumbnail&&open.closest('.scene-shop')){
        const cover=node('img');cover.className='viewer-cover';cover.alt='';cover.src=item.thumbnail;
        host.replaceChildren(cover,media);
      }else host.replaceChildren(media);
      if(playable){
        if(item.mediaType==='audio')media.ontimeupdate=()=>{if(media.currentTime>=20){media.pause();media.currentTime=0;}};
        await media.play().catch(()=>{});
      }
    }catch(error){if(valid())waiting.textContent=labels['campaignAdmin.previewUnavailable']||error.message;}
  });
  open.className='release-cover-link';
  open.setAttribute('aria-haspopup','dialog');
  open.refreshLanguage=()=>{
    const caption=item.mediaType==='image'&&open.closest('.shop-product')?.querySelector('.shop-caption');
    open.setAttribute('aria-label',caption?.textContent||[item.name,labels['campaignShop.'+item.mediaType]].filter(Boolean).join(' · '));
  };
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
function checkoutItems(items,accepted){
  return items.map(i=>({avatarId:i.avatarId,documentId:i.documentId,mediaId:i.mediaId,mediaType:i.mediaType,position:i.position,version:i.version,amount:i.cents,currency:i.currency,
    expectedCredits:i.creditPriceEurCents,...(i.cents>0&&{sellerRevision:i.sellerDisclosure?.revision}),
    ...(accepted&&i.cents>0&&{deliveryConsent:i.sellerDisclosure?.kind==='private'?'digital-private-v1':'digital-media-v1'})}));
}
function sourceTotals(items){
  const totals={};
  for(const item of items)if(item.cents>0)totals[item.currency]=(totals[item.currency]||0)+item.cents;
  return totals;
}
export async function quoteCart(items,campaignId,uid,labels,force,current){
  if(!current())throw Error(labels['campaignShop.unavailable']);
  const lines=checkoutItems(items,false);
  const key='hauau.currentCartQuote',scope=JSON.stringify([campaignId,uid,lines]);
  function valid(quote){
    if(!quote||!['eur','usd'].includes(quote.chargeCurrency)||typeof quote.quoteId!=='string'||!quote.quoteId||
        !Number.isSafeInteger(quote.expiresAt)||quote.expiresAt<=Date.now()||!Number.isSafeInteger(quote.chargeTotalMinor)||
        quote.chargeTotalMinor<=0||!Array.isArray(quote.items)||quote.items.length!==lines.length)return false;
    const seen=new Set();
    return quote.items.every(row=>{
      const line=lines[row?.index];
      if(!Number.isInteger(row?.index)||!line||seen.has(row.index)||row.currency!==line.currency||row.amountMinor!==line.amount||
          !Number.isSafeInteger(row.chargeMinor)||row.chargeMinor<0||(line.amount===0)!==(row.chargeMinor===0)||
          (line.currency===quote.chargeCurrency&&row.chargeMinor!==line.amount))return false;
      seen.add(row.index);return true;
    })&&quote.items.reduce((sum,row)=>sum+row.chargeMinor,0)===quote.chargeTotalMinor;
  }
  if(!force){
    try{const saved=JSON.parse(sessionStorage.getItem(key));if(saved?.scope===scope&&valid(saved.quote))return saved.quote;}catch{}
  }
  const quote=await invoke('campaignMediaCheckout',{action:'basketQuote',source:'campaign',origin:location.origin,campaignId,expectedBuyer:uid,
    items:lines,expectedTotals:sourceTotals(items)});
  if(!current()||!valid(quote))throw Error(labels['campaignShop.unavailable']);
  try{sessionStorage.setItem(key,JSON.stringify({scope,quote}));}catch{}
  return quote;
}
export function cartPayment(items,campaignId,uid,labels,current,selection){
  const input=checkoutItems(items,true);
  return async function pay(method,quote){
    if(!current())return;
    if(!items.length||!items.every(hasCartPrice))throw Error(labels['campaignShop.unavailable']);
    const key='hauau.cart.attempt.'+JSON.stringify([campaignId,uid,method,input]);
    let requestId=sessionStorage.getItem(key);
    if(!requestId){requestId=crypto.randomUUID();sessionStorage.setItem(key,requestId);}
    try{
      const active=()=>current()&&sessionStorage.getItem(key)===requestId;
      function repeatPrompt(item,paidAt,challenge){
        if(!active())return false;
        const currency=method==='credits'?'credits':quote.chargeCurrency;
        const unit=method==='credits'?(item.cents?item.creditPriceEurCents:0):quote.items.find(row=>row.index===items.indexOf(item))?.chargeMinor;
        if(!Number.isSafeInteger(unit)||!Number.isFinite(paidAt)||challenge&&
            (challenge.version!==item.version||challenge.currency!==currency||challenge.unit!==unit))
          throw Error(labels['campaignShop.unavailable']);
        const amount=currency==='credits'?new Intl.NumberFormat(labels.locale).format(unit)+' '+labels['campaignShop.creditUnit']:
          priceLabel({cents:unit,currency},labels);
        const when=new Date(paidAt).toLocaleString(labels.locale);
        return window.confirm(cartItemLabel(item,labels)+' · '+amount+'\n'+when+' — '+labels['campaignShop.repeat'])&&active();
      }
      let basket;
      if(method==='stripe'){
        if(!quote||quote.expiresAt<=Date.now())throw Object.assign(Error(labels['timeline.cartUpdated']||labels['campaignShop.unavailable']),{details:{reason:'quote_expired'}});
        const tokenKey=key+'.resume';
        let resumeToken=sessionStorage.getItem(tokenKey);
        if(!resumeToken){
          resumeToken=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
          sessionStorage.setItem(tokenKey,resumeToken);
        }
        basket={action:'basketStart',source:'campaign',origin:location.origin,resumeToken,expectedTotals:sourceTotals(items),
          quoteId:quote.quoteId,chargeCurrency:quote.chargeCurrency};
      }
      if(!uid){
        const receipts=items.map(item=>recentGuestPurchase(item));
        for(const [index,receipt] of receipts.entries())if(receipt&&!repeatPrompt(items[index],receipt.at))return;
        // A second tab may have paid while the confirmation dialog was open.
        if(receipts.some((previous,index)=>{
          const latest=recentGuestPurchase(items[index]);
          return latest&&(latest.at!==previous?.at||latest.order!==previous?.order);
        }))throw Error(labels['timeline.cartUpdated']||labels['campaignShop.unavailable']);
      }
      const start=repeatConfirmations=>invoke('campaignMediaCheckout',{action:'start',campaignId,method,requestId,items:input,
        expectedBuyer:uid,repeatConfirmations,...basket});
      if(!active())return;
      let result;
      try{result=await start([]);}catch(error){
        if(!active())return;
        const lines=error.details?.lines;
        if(!uid||error.details?.reason!=='recent_purchase'||!Array.isArray(lines)||!lines.length||lines.length>items.length)throw error;
        const confirmed=[];
        for(const line of lines){
          const item=items.find(i=>i.position===line.position);
          if(!item||!/^[a-f0-9]{64}$/.test(line.confirmation))throw error;
          if(!repeatPrompt(item,line.paidAt,line))return;
          confirmed.push(line.confirmation);
        }
        result=await start(confirmed);
      }
      if(!active())return;
      if(basket){
        if(!/^[a-f0-9]{64}$/.test(result.basket))throw Error(labels['campaignShop.unavailable']);
        rememberCartOrder(result.basket,key,items,!uid,campaignId,selection);
        sessionStorage.setItem('hauau.cart.activeBasket.'+campaignId,JSON.stringify({basket:result.basket,uid}));
        sessionStorage.setItem('hauau.basket.resume.'+result.basket,basket.resumeToken);
        location.assign('/promotion.html?basket='+result.basket);
        return true;
      }
      rememberCartOrder(result.order,key,items,!uid,campaignId,selection);
      if(result.url){const url=new URL(result.url);if(url.origin!=='https://checkout.stripe.com')throw Error('Ungültiger Checkout.');location.assign(url.href);return true;}
      if(!result.ok)throw Error('Zahlung noch offen.');
      completeCartOrder(result.order);location.assign('/promotion.html?order='+encodeURIComponent(result.order)+'&campaign='+encodeURIComponent(campaignId));return true;
    }catch(e){
      if(!current()||sessionStorage.getItem(key)!==requestId)return;
      if(['checkout_expired','credit_sale_unavailable'].includes(e.details?.reason))sessionStorage.removeItem(key);
      throw e;
    }
  };
}
