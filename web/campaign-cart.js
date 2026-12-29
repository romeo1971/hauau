import {element,priceLabel} from './campaign-templates.js';
import {isMediaSaleCurrency} from './campaign-euro-price.js';

const mediaIdentity=item=>[item.avatarId,item.mediaType,item.documentId||item.mediaId];
const mediaKey=item=>JSON.stringify(mediaIdentity(item));
export function hasCartPrice(item){
  return Number.isSafeInteger(item?.cents)&&item.cents>=0&&!item.bundleOnly&&isMediaSaleCurrency(item.currency);
}
export function placementKey(item,position=item.position){
  if(!Number.isInteger(position))return mediaKey(item);
  return JSON.stringify([...mediaIdentity(item),position,...(item.version?[item.version]:[])]);
}
export function cartItemLabel(item,labels={}){
  return item.position?(labels['campaignShop.position']||'Platz')+' '+item.position+' · '+item.name:item.name;
}
// Guest choices may follow sign-in once. A previous buyer's choices never do.
export function cartStorage(campaign,project,uid){
  return 'hauau.cart.selection.'+JSON.stringify([project,campaign,uid||null]);
}
export function openCart(campaign,project,uid){
  const key=cartStorage(campaign,project,uid);
  // An old, unscoped selection cannot be attributed safely.
  try{
    sessionStorage.removeItem('hauau.cart.'+campaign);
    if(uid){
      const guest=cartStorage(campaign,project,null);
      const raw=sessionStorage.getItem(guest);
      if(raw){
        // Consume once, even if an old selection is malformed or storage is full.
        sessionStorage.removeItem(guest);
        const ids=JSON.parse(raw);
        if(Array.isArray(ids)&&ids.length)sessionStorage.setItem(key,raw);
      }
    }
  }catch{/* Blocked storage or invalid data never authorizes an unscoped cart. */}
  return key;
}
export function restoreCartSelection(keys,items){
  if(!Array.isArray(keys))return [];
  const available=new Set(),firstPlacement=new Map();
  items.forEach((item,index)=>{
    if(!hasCartPrice(item)||!(item.cents===0||item.sellerReady))return;
    const id=placementKey(item,item.position??index+1),medium=mediaKey(item);
    available.add(id);
    if(!firstPlacement.has(medium))firstPlacement.set(medium,id);
  });
  return [...new Set(keys.map(id=>available.has(id)?id:firstPlacement.get(id)).filter(Boolean))];
}
function cartIcon(kind){
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');
  svg.setAttribute('stroke-width','1.8');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');
  svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');
  const path=document.createElementNS(ns,'path');
  path.setAttribute('d',kind==='close'?'M5 5l14 14 M19 5L5 19':
    kind==='trash'?'M3 6h18 M9 6V3h6v3 M5.5 6l1 15h11l1-15 M10 10v7 M14 10v7':'M2 3h3l3 12h11l3-9H6 M9 15l-1 3h11 M10 21h.01 M18 21h.01');
  svg.append(path);return svg;
}

export function campaignCart({checkout,quote,labels={},selected=new Set(),onChange=()=>{}}){
  const t=(k,f)=>labels['campaignShop.'+k]||f;
  const controls=[],items=new Map(),art=new Map();
  const bar=element('div','shop-basket'),box=element('div','shop-cart-box');
  const heading=element('div','shop-cart-heading'),title=element('h2');
  const indicator=element('span','shop-cart-indicator'),count=element('span','shop-cart-count','0');
  const cartName=element('span','shop-cart-accessible');
  indicator.setAttribute('role','status');indicator.setAttribute('aria-atomic','true');
  indicator.append(cartIcon('cart'),cartName,count);bar.id='cart-'+crypto.randomUUID();
  const clear=element('button','shop-clear');clear.append(cartIcon('trash'));clear.type='button';clear.setAttribute('aria-label',t('clear','Warenkorb leeren'));clear.title=clear.getAttribute('aria-label');
  const list=element('ul'),sum=element('div','shop-total'),total=element('strong');
  sum.append(element('span','',t('total','Gesamt')),total);
  heading.append(title,clear);box.append(heading,list,sum);
  const go=element('button','basket-checkout',t('checkout','Zur Kasse')+' →'),feedback=element('span','basket-feedback');
  go.type='button';feedback.setAttribute('role','status');bar.append(box,go,feedback);
  const dialog=element('dialog','shop-remove-dialog'),message=element('p'),actions=element('div','shop-confirm-actions');
  message.id=bar.id+'-confirm';dialog.setAttribute('aria-labelledby',message.id);
  const cancel=element('button','',t('cancelRemoval','Abbrechen')),confirm=element('button','',t('remove','Entfernen'));
  cancel.type='button';cancel.autofocus=true;confirm.type='button';actions.append(cancel,confirm);dialog.append(message,actions);bar.append(dialog);
  let busy=false,pending,quoteKey,displayQuote,quoteTimer,cartToggle,closeCart;
  function askRemove(id='all',name){
    if(dialog.open||busy)return;
    pending=id;
    message.textContent=id==='all'?t('confirmClear','Alle Medien aus dem Warenkorb entfernen?'):t('confirmRemoveFile','„{name}“ aus dem Warenkorb entfernen?').replace('{name}',()=>name);
    dialog.showModal();
  }
  cancel.onclick=()=>dialog.close();
  dialog.onclose=()=>{if(!dialog.open)pending=undefined;};
  confirm.onclick=()=>{
    const id=pending;
    if(!dialog.open||!id)return;
    pending=undefined;dialog.close();
    if(id==='all')selected.clear();else selected.delete(id);
    change();
    if(selected.size)clear.focus();else controls.find(({b})=>b.isConnected&&!b.closest('[hidden]'))?.b.focus();
  };
  function chosenEntries(){return [...selected].map(id=>items.get(id)).filter(Boolean);}
  function chosenItems(){return chosenEntries().map(({id,item,position})=>{
    const image=art.get(id)?.querySelector('img');
    return {...item,position,thumbnail:image?.currentSrc||item.thumbnail};
  });}
  function change(){draw();onChange(selected);}
  clear.onclick=()=>askRemove();
  go.onclick=async()=>{
    if(go.disabled)return;busy=true;draw();feedback.textContent='';
    try{await checkout(chosenItems());}
    catch(error){feedback.textContent=error.message;}
    finally{busy=false;draw();}
  };
  function drawCover(mini,cover){
    if(cover.tagName==='IMG')mini.replaceChildren(cover.cloneNode(false));
    else{
      const canvas=element('canvas');canvas.width=cover.width;canvas.height=cover.height;
      canvas.getContext('2d').drawImage(cover,0,0);mini.replaceChildren(canvas);
    }
  }
  function draw(){
    clear.setAttribute('aria-label',t('clear','Warenkorb leeren'));clear.title=clear.getAttribute('aria-label');
    sum.firstChild.textContent=t('total','Gesamt');go.textContent=t('checkout','Zur Kasse')+' →';
    cancel.textContent=t('cancelRemoval','Abbrechen');confirm.textContent=t('remove','Entfernen');
    const entries=chosenEntries(),chosen=entries.map(entry=>entry.item);
    title.textContent=t('cart','Warenkorb');
    cartName.textContent=title.textContent+' ';
    if(count.textContent!==String(chosen.length))count.textContent=String(chosen.length);
    heading.hidden=!cartToggle&&!chosen.length;list.hidden=!chosen.length;box.classList.toggle('is-empty',!chosen.length);
    clear.hidden=!chosen.length;go.hidden=!chosen.length;go.disabled=!chosen.length||!chosen.every(hasCartPrice)||busy;
    const mixed=new Set(chosen.filter(i=>i.cents>0).map(i=>i.currency)).size>1;
    const key=mixed?JSON.stringify(entries.map(({id,item})=>[id,item.cents,item.currency,item.sellerDisclosure?.revision])):null;
    if(key!==quoteKey){
      clearTimeout(quoteTimer);quoteKey=key;displayQuote=null;
      if(key&&quote)quoteTimer=setTimeout(async()=>{
        try{
          const value=await quote(chosenItems());
          if(quoteKey!==key||!bar.isConnected)return;
          displayQuote=value;draw();
        }catch{/* The checkout offers a retry if the server cannot quote this basket. */}
      },180);
    }
    if(mixed)total.textContent=displayQuote?.expiresAt>Date.now()?priceLabel({cents:displayQuote.chargeTotalMinor,currency:displayQuote.chargeCurrency},labels):'—';
    else total.textContent=cartPrices(chosen,labels)||(chosen.length?'—':new Intl.NumberFormat(labels.locale||'de',{style:'currency',currency:'EUR'}).format(0));
    if(cartToggle)updateToggle();
    list.replaceChildren();
    for(const {id,item,position} of entries){
      const name=cartItemLabel({...item,position},labels),row=element('li'),mini=element('span','cart-mini');
      const cover=art.get(id)?.querySelector('img,canvas');
      if(cover)drawCover(mini,cover);
      else mini.textContent=item.mediaType==='audio'?'♫':'◇';
      const drop=element('button','shop-drop');drop.append(cartIcon('trash'));drop.type='button';drop.setAttribute('aria-label',t('remove','Entfernen')+' · '+name);
      drop.title=drop.getAttribute('aria-label');drop.onclick=()=>askRemove(id,name);
      row.append(mini,element('span','cart-name',name),element('strong','',cartPrices([item],labels)||'—'),drop);list.append(row);
    }
    for(const {b,id,item,unavailable} of controls){
      if(unavailable)unavailable.textContent=t('unavailable','Derzeit nicht kaufbar');
      const added=selected.has(id);
      b.textContent=added?t('inBasket','Im Warenkorb ✓'):t('addToCart','In den Warenkorb');
      b.disabled=added||!hasCartPrice(item);b.setAttribute('aria-pressed',String(added));b.setAttribute('aria-label',b.textContent+' · '+item.name);
    }
  }
  function action({body,item,tab,index},available=true){
    const position=item.position??index+1,id=placementKey(item,position);
    items.set(id,{id,item,position});if(tab)art.set(id,tab);
    // A restored cart may precede the authorized thumbnail. Keep row focus intact.
    tab?.addEventListener('artworkready',()=>{
      if(!selected.has(id))return;
      const index=chosenEntries().findIndex(entry=>entry.id===id);
      const mini=list.children[index]?.querySelector('.cart-mini'),cover=tab.querySelector('img,canvas');
      if(mini&&cover&&!mini.firstElementChild)drawCover(mini,cover);
    });
    const b=element('button','buy-media');b.type='button';controls.push({b,id,item});
    b.onclick=()=>{if(!selected.has(id)){selected.add(id);change();}};
    if(available)body.append(b);else{const unavailable=element('small');controls.at(-1).unavailable=unavailable;body.append(unavailable);}
    draw();
  }
  function updateToggle(){
    cartToggle.textContent=total.textContent;
    cartToggle.setAttribute('aria-label',indicator.textContent+' · '+total.textContent);
    closeCart.setAttribute('aria-label',title.textContent+' · '+t('close','Schließen'));
  }
  function mount(edition,openOnMount){
    const holder=edition.querySelector('.shop-cart-switch');
    holder.append(indicator);
    edition.querySelector('.shop-cart-outlet').append(bar);
    if(!edition.classList.contains('creator-page'))return;
    // Both formats share the same basket, selection, quote and checkout.
    cartToggle=element('button','shop-cart-toggle');
    cartToggle.type='button';
    cartToggle.setAttribute('aria-controls',bar.id);
    const expand=open=>cartToggle.setAttribute('aria-expanded',String(open));
    const expanded=()=>cartToggle.getAttribute('aria-expanded')==='true';
    closeCart=element('button','shop-cart-close');closeCart.type='button';closeCart.append(cartIcon('close'));
    heading.append(closeCart);heading.hidden=false;
    expand(openOnMount??!list.hidden);updateToggle();holder.append(cartToggle);
    cartToggle.onclick=()=>expand(!expanded());
    closeCart.onclick=()=>{expand(false);cartToggle.focus({preventScroll:true});};
    edition.addEventListener('click',event=>{
      if(!event.target.closest('.buy-media'))return;
      expand(true);
      if(cartToggle.offsetWidth)cartToggle.focus();
    });
    edition.addEventListener('keydown',event=>{
      if(event.key!=='Escape'||!expanded()||dialog.open||!cartToggle.offsetWidth)return;
      event.preventDefault();event.stopPropagation();closeCart.click();
    });
  }
  draw();return {action,bar,draw,selected,mount,chosenItems};
}
export function cartPrices(items,labels={}){
  const sums=new Map();
  if(!items.length||!items.every(hasCartPrice))return '';
  for(const i of items){
    if(i.cents>0)sums.set(i.currency,(sums.get(i.currency)||0)+i.cents);
  }
  if(!sums.size)return priceLabel(items[0],labels);
  return [...sums].map(([currency,cents])=>priceLabel({currency,cents},labels)).join(' + ');
}

// Only the successful return removes an attempt. This keeps retries idempotent.
const recentKey='hauau.confirmedCartPurchases';
function recentPurchases(){
  try{return JSON.parse(localStorage.getItem(recentKey)||'[]').filter(r=>r.at>Date.now()-300000);}catch{return [];}
}
export function recentGuestItem(items){
  const rows=recentPurchases();return items.find(item=>recentGuestPurchase(item,rows));
}
export function recentGuestPurchase(item,rows=recentPurchases()){
  const id=mediaKey(item);
  return rows.filter(r=>r.guest&&r.id===id&&(!r.version||r.version===item.version)).at(-1);
}
export function rememberCartOrder(order,attempt,items,guest,campaignId,selection){
  const key='hauau.cart.return.'+order;
  if(sessionStorage.getItem(key))return;
  sessionStorage.setItem(key,JSON.stringify({attempt,requestId:sessionStorage.getItem(attempt),ids:items.map(i=>placementKey(i)),media:items.map(mediaKey),
    versions:items.map(i=>i.version),guest,campaignId,selection}));
}
export function updateBasketSelection(basket,indexes,state){
  const key='hauau.cart.return.'+basket;
  const entry=JSON.parse(sessionStorage.getItem(key)||'null');
  if(!entry)return;
  const recorded=new Set(entry.paidIndexes||[]),fresh=indexes.filter(i=>Number.isInteger(i)&&i>=0&&i<entry.ids.length&&!recorded.has(i));
  if(fresh.length){
    removePaid(entry,fresh.map(i=>entry.ids[i]));
    const recent=recentPurchases();
    for(const i of fresh)recent.push({id:entry.media[i],guest:entry.guest,at:Date.now(),
      ...(entry.guest&&{version:entry.versions?.[i],order:basket})});
    try{localStorage.setItem(recentKey,JSON.stringify(recent));}catch{}
    entry.paidIndexes=[...recorded,...fresh];
    sessionStorage.setItem(key,JSON.stringify(entry));
  }
  if(state==='paid'||state==='expired'||state==='refunded'){
    if(sessionStorage.getItem(entry.attempt)===entry.requestId){
      sessionStorage.removeItem(entry.attempt);
      sessionStorage.removeItem(entry.attempt+'.resume');
    }
    sessionStorage.removeItem(key);
    const active='hauau.cart.activeBasket.'+entry.campaignId;
    if(JSON.parse(sessionStorage.getItem(active)||'null')?.basket===basket)sessionStorage.removeItem(active);
  }
  return entry.campaignId;
}
export function pendingBasket(campaign,uid,selection){
  const active=JSON.parse(sessionStorage.getItem('hauau.cart.activeBasket.'+campaign)||'null');
  if(!active||active.uid!==uid)return;
  const entry=JSON.parse(sessionStorage.getItem('hauau.cart.return.'+active.basket)||'null');
  if(!entry)return;
  const pending=entry.ids.filter((id,i)=>!entry.paidIndexes?.includes(i));
  if(pending.length===selection.length&&pending.every(id=>selection.includes(id)))return active.basket;
}
export function releaseCartAttempt(order){
  const key='hauau.cart.return.'+order;
  const entry=JSON.parse(sessionStorage.getItem(key)||'null');
  if(!entry)return;
  if(entry.requestId && sessionStorage.getItem(entry.attempt)===entry.requestId){
    if(entry.avatarAttempt && sessionStorage.getItem(entry.avatarAttempt)?.split(':').pop()===entry.requestId)
      sessionStorage.removeItem(entry.avatarAttempt);
    sessionStorage.removeItem(entry.attempt);
  }
  sessionStorage.removeItem(key);
}
function removePaid(entry,ids){
  const key=entry.selection;
  if(!key?.startsWith('hauau.cart.selection.'))return;
  const raw=sessionStorage.getItem(key);
  if(!raw)return;
  const selected=JSON.parse(raw),paid=new Set(ids);
  if(Array.isArray(selected))sessionStorage.setItem(key,JSON.stringify(selected.filter(id=>!paid.has(id))));
}
export function completeCartOrder(order){
  const entry='hauau.cart.return.'+order;
  const pending=JSON.parse(sessionStorage.getItem(entry)||'null');
  if(!pending)return;
  removePaid(pending,pending.ids);
  const rows=recentPurchases(),at=Date.now();
  for(const [index,id] of (pending.media||pending.ids).entries())rows.push({id,guest:pending.guest,at,
    ...(pending.guest&&{version:pending.versions?.[index],order})});
  try{localStorage.setItem(recentKey,JSON.stringify(rows));}catch{}
  if(pending.avatarAttempt){
    const active=sessionStorage.getItem(pending.avatarAttempt)?.split(':').pop();
    if(active && active===sessionStorage.getItem(pending.attempt))sessionStorage.removeItem(pending.avatarAttempt);
  }
  if(!pending.requestId||sessionStorage.getItem(pending.attempt)===pending.requestId)sessionStorage.removeItem(pending.attempt);
  sessionStorage.removeItem(entry);
}
