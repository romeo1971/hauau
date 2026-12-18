import {node,el,button,invoke} from './promotion-client.js';
import {cartItemLabel,hasCartPrice,recentGuestPurchase,rememberCartOrder,completeCartOrder} from './campaign-cart.js';
import {priceLabel} from './campaign-templates.js';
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
export function cartPayment(items,campaignId,uid,labels,current){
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
        rememberCartOrder(result.basket,key,items,!uid,campaignId);
        sessionStorage.setItem('hauau.cart.activeBasket.'+campaignId,JSON.stringify({basket:result.basket,uid}));
        sessionStorage.setItem('hauau.basket.resume.'+result.basket,basket.resumeToken);
        location.assign('/promotion.html?basket='+result.basket);
        return true;
      }
      rememberCartOrder(result.order,key,items,!uid,campaignId);
      if(result.url){const url=new URL(result.url);if(url.origin!=='https://checkout.stripe.com')throw Error('Ungültiger Checkout.');location.assign(url.href);return true;}
      if(!result.ok)throw Error('Zahlung noch offen.');
      completeCartOrder(result.order);location.assign('/promotion.html?order='+encodeURIComponent(result.order)+'&campaign='+encodeURIComponent(campaignId));return true;
    }catch(e){
      if(!current()||sessionStorage.getItem(key)!==requestId)return;
      if(e.details?.reason==='checkout_expired')sessionStorage.removeItem(key);
      throw e;
    }
  };
}
