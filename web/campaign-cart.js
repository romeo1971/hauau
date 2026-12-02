import {element,priceLabel} from './campaign-templates.js';
import {euroOrder} from './campaign-euro-price.js';

const mediaIdentity=item=>[item.avatarId,item.mediaType,item.documentId||item.mediaId];
const mediaKey=item=>JSON.stringify(mediaIdentity(item));
export function placementKey(item,position=item.position){
  if(!Number.isInteger(position))return mediaKey(item);
  return JSON.stringify([...mediaIdentity(item),position,...(item.version?[item.version]:[])]);
}
export function cartItemLabel(item,labels={}){
  return item.position?(labels['campaignShop.position']||'Platz')+' '+item.position+' · '+item.name:item.name;
}
export function restoreCartSelection(keys,items){
  if(!Array.isArray(keys))return [];
  const available=new Set(),firstPlacement=new Map();
  items.forEach((item,index)=>{
    if(!item||!(item.cents===0||item.sellerReady))return;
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
  path.setAttribute('d',kind==='trash'?'M3 6h18 M9 6V3h6v3 M5.5 6l1 15h11l1-15 M10 10v7 M14 10v7':'M2 3h3l3 12h11l3-9H6 M9 15l-1 3h11 M10 21h.01 M18 21h.01');
  svg.append(path);return svg;
}

export function campaignCart({checkout,labels={},selected=new Set(),onChange=()=>{}}){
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
  const subtotal=element('small','shop-processing-fee'),fee=element('small','shop-processing-fee');
  heading.append(title,clear);box.append(heading,list,subtotal,fee,sum);
  const go=element('button','basket-checkout',t('checkout','Zur Kasse')+' →'),feedback=element('span','basket-feedback');
  go.type='button';feedback.setAttribute('role','status');bar.append(box,go,feedback);
  const dialog=element('dialog','shop-remove-dialog'),message=element('p'),actions=element('div','shop-confirm-actions');
  message.id=bar.id+'-confirm';dialog.setAttribute('aria-labelledby',message.id);
  const cancel=element('button','',t('cancelRemoval','Abbrechen')),confirm=element('button','',t('remove','Entfernen'));
  cancel.type='button';cancel.autofocus=true;confirm.type='button';actions.append(cancel,confirm);dialog.append(message,actions);bar.append(dialog);
  let busy=false,pending;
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
  function draw(){
    clear.setAttribute('aria-label',t('clear','Warenkorb leeren'));clear.title=clear.getAttribute('aria-label');
    sum.firstChild.textContent=t('total','Gesamt');go.textContent=t('checkout','Zur Kasse')+' →';
    cancel.textContent=t('cancelRemoval','Abbrechen');confirm.textContent=t('remove','Entfernen');
    const entries=chosenEntries(),chosen=entries.map(entry=>entry.item);
    title.textContent=t('cart','Warenkorb');
    cartName.textContent=title.textContent+' ';
    if(count.textContent!==String(chosen.length))count.textContent=String(chosen.length);
    heading.hidden=list.hidden=!chosen.length;box.classList.toggle('is-empty',!chosen.length);
    clear.hidden=!chosen.length;go.hidden=!chosen.length;go.disabled=!chosen.length||busy;
    const euro=euroOrder(chosen);
    subtotal.textContent=euro?t('subtotal','Medienpreis gesamt')+' · '+priceLabel({cents:euro.subtotal,currency:'eur'},labels):'';subtotal.hidden=!euro;
    total.textContent=(euro?priceLabel({cents:euro.total,currency:'eur'},labels):cartPrices(chosen,labels))||(chosen.length?'—':new Intl.NumberFormat(labels.locale||'de',{style:'currency',currency:'EUR'}).format(0));list.replaceChildren();
    fee.textContent=euro?processingLabel(euro,labels):'';fee.hidden=!euro;
    for(const {id,item,position} of entries){
      const name=cartItemLabel({...item,position},labels),row=element('li'),mini=element('span','cart-mini');
      const cover=art.get(id)?.querySelector('img,canvas');
      if(cover?.tagName==='IMG')mini.append(cover.cloneNode(false));
      else if(cover){const c=element('canvas');c.width=cover.width;c.height=cover.height;c.getContext('2d').drawImage(cover,0,0);mini.append(c);}
      else mini.textContent=item.mediaType==='audio'?'♫':'◇';
      const drop=element('button','shop-drop');drop.append(cartIcon('trash'));drop.type='button';drop.setAttribute('aria-label',t('remove','Entfernen')+' · '+name);
      drop.title=drop.getAttribute('aria-label');drop.onclick=()=>askRemove(id,name);
      row.append(mini,element('span','cart-name',name),element('strong','',cartPrices([item],labels)||'—'),drop);list.append(row);
    }
    for(const {b,id,item,unavailable} of controls){
      if(unavailable)unavailable.textContent=t('unavailable','Derzeit nicht kaufbar');
      const added=selected.has(id);
      b.textContent=added?t('inBasket','Im Warenkorb ✓'):t('addToCart','In den Warenkorb');
      b.disabled=added;b.setAttribute('aria-pressed',String(added));b.setAttribute('aria-label',b.textContent+' · '+item.name);
    }
  }
  function action({body,item,tab,index},available=true){
    const position=item.position??index+1,id=placementKey(item,position);
    items.set(id,{id,item,position});if(tab)art.set(id,tab);
    const b=element('button','buy-media');b.type='button';controls.push({b,id,item});
    b.onclick=()=>{if(!selected.has(id)){selected.add(id);change();}};
    if(available)body.append(b);else{const unavailable=element('small');controls.at(-1).unavailable=unavailable;body.append(unavailable);}
    draw();
  }
  function mount(edition){
    edition.querySelector('.shop-cart-switch').append(indicator);
    edition.querySelector('.shop-cart-outlet').append(bar);
  }
  draw();return {action,bar,draw,selected,mount,chosenItems};
}
export function cartPrices(items,labels={}){
  const sums=new Map();
  if(!items.length||items.some(i=>!Number.isSafeInteger(i.cents)||!i.currency))return '';
  for(const i of items)sums.set(i.currency,(sums.get(i.currency)||0)+i.cents);
  return [...sums].map(([currency,cents])=>priceLabel({currency,cents},labels)).join(' + ');
}

export function processingLabel(quote,labels={}){
  return (labels['campaignShop.processingFee']||'Stripe-Abwicklungskosten')+' · '+priceLabel({cents:quote.processing,currency:'eur'},labels);
}

// Only the successful return removes an attempt. This keeps retries idempotent.
const recentKey='hauau.confirmedCartPurchases';
function recentPurchases(){
  try{return JSON.parse(localStorage.getItem(recentKey)||'[]').filter(r=>r.at>Date.now()-300000);}catch{return [];}
}
export function recentGuestItem(items){
  const rows=recentPurchases();return items.find(item=>rows.some(r=>r.id===mediaKey(item)&&r.guest));
}
export function rememberCartOrder(order,attempt,items,guest,campaignId){
  sessionStorage.setItem('hauau.cart.return.'+order,JSON.stringify({attempt,ids:items.map(i=>placementKey(i)),media:items.map(mediaKey),guest,campaignId}));
}
export function completeCartOrder(order,returnCampaign){
  const entry='hauau.cart.return.'+order;
  const pending=JSON.parse(sessionStorage.getItem(entry)||'null');
  if(!pending)return;
  const campaignId=pending.campaignId||returnCampaign;
  if(campaignId){
    const storage='hauau.cart.'+campaignId;
    const selected=JSON.parse(sessionStorage.getItem(storage)||'[]');
    if(Array.isArray(selected))sessionStorage.setItem(storage,JSON.stringify(selected.filter(id=>!pending.ids.includes(id))));
  }
  const rows=recentPurchases(),at=Date.now();
  for(const id of new Set(pending.media||pending.ids))rows.push({id,guest:pending.guest,at});
  try{localStorage.setItem(recentKey,JSON.stringify(rows));}catch{}
  if(pending.avatarAttempt){
    const active=sessionStorage.getItem(pending.avatarAttempt)?.split(':').pop();
    if(active && active===sessionStorage.getItem(pending.attempt))sessionStorage.removeItem(pending.avatarAttempt);
  }
  sessionStorage.removeItem(pending.attempt);sessionStorage.removeItem(entry);
}
