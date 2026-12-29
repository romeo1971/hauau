import {cartStorage,cartItemLabel,completeCartOrder,releaseCartAttempt,updateBasketSelection} from './campaign-cart.js';
import {actionLink,button,el,invoke,node,shopProject} from './promotion-client.js';
import {showPaymentDocuments} from './campaign-payment-documents.js';

const crcTable=Uint32Array.from({length:256},(_,i)=>{
  let n=i;for(let k=0;k<8;k++)n=(n>>>1)^((n&1)?0x82f63b78:0);return n>>>0;
});
function revokeSaveLink(retry){
  if(retry.url)URL.revokeObjectURL(retry.url);
  retry.url=null;
}
// Pending final deliveries survive a real document reload. Only the authenticated
// receipt can release the key again. Never persist names, keys or clear bytes.
async function deliverySlot(uid,input){
  if(!uid||!globalThis.crypto?.subtle||!globalThis.indexedDB)return null;
  const identity=JSON.stringify([shopProject,uid,input.order,input.index]);
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(identity));
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}
function pendingDelivery(slot,mode,entry){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('hauau.downloads',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('pending');
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result;
      try{
        const tx=db.transaction('pending',mode==='read'?'readonly':'readwrite');
        const store=tx.objectStore('pending');
        const op=mode==='add'?store.add(entry,slot):store.get(slot);
        if(mode==='remove')op.onsuccess=()=>{
          if(op.result?.attempt===entry.attempt)store.delete(slot);
        };
        // A successful individual request is not a committed write.
        tx.oncomplete=()=>resolve(op.result);
        tx.onabort=()=>reject(tx.error);
      }catch(error){reject(error);}
      finally{db.close();}
    };
  });
}
async function deliveryKey(secret,usage){
  return crypto.subtle.importKey('raw',Uint8Array.from(atob(secret),c=>c.charCodeAt(0)),
    'AES-GCM',false,[usage]);
}
function cipherParams(slot,entry,index,iv){
  const context=JSON.stringify([slot,entry.attempt,entry.crc32c,entry.size,index]);
  return {name:'AES-GCM',iv,additionalData:new TextEncoder().encode(context)};
}
async function protectDelivery(slot,file,crc32c,blob,stillHere){
  const key=await deliveryKey(file.recoveryKey,'encrypt');
  const entry={attempt:file.attempt,crc32c,size:blob.size,parts:[]};
  const seal=async bytes=>{
    const params=cipherParams(slot,entry,entry.parts.length,crypto.getRandomValues(new Uint8Array(12)));
    entry.parts.push({iv:params.iv,bytes:await crypto.subtle.encrypt(params,key,bytes)});
  };
  await seal(new TextEncoder().encode(file.name));
  const size=4*1024*1024;
  for(let offset=0;offset<blob.size;offset+=size){
    if(!stillHere())return;
    await seal(await blob.slice(offset,offset+size).arrayBuffer());
  }
  if(!stillHere())return;
  await pendingDelivery(slot,'add',entry);
  return entry;
}
async function restoreDelivery(slot,entry,secret,stillHere){
  const key=await deliveryKey(secret,'decrypt'),parts=[];
  for(const [index,part] of entry.parts.entries()){
    if(!stillHere())return;
    parts.push(await crypto.subtle.decrypt(cipherParams(slot,entry,index,part.iv),key,part.bytes));
  }
  const name=new TextDecoder().decode(parts.shift());
  const blob=new Blob(parts,{type:'application/octet-stream'});
  if(blob.size!==entry.size)throw Error();
  return {name,blob};
}
async function receive(uid,order,item,feedback,stillHere,t,retry){
  if(!stillHere())return;
  if(retry.save)return retry.save.click();
  if(retry.finish)return retry.finish();
  const input={order,index:item.index};
  let slot,pending;
  try{
    slot=await deliverySlot(uid,input);
    pending=slot&&await pendingDelivery(slot,'read');
  }catch{slot=null;}
  if(!stillHere())return;
  let file,blob,crc32c,name;
  if(!pending){
    file=await invoke('campaignMediaDownload',{...input,action:'begin'});
    if(!stillHere())return;
    if(file.recoveryKey&&!slot)throw Error(t('downloadStorage'));
    const parts=[];let crc=0xffffffff;
    for(let offset=0;offset<file.size;offset+=file.chunkSize){
      const {bytes}=await invoke('campaignMediaDownload',{...input,attempt:file.attempt,action:'chunk',offset});
      if(!stillHere())return;
      const block=Uint8Array.from(atob(bytes),c=>c.charCodeAt(0));parts.push(block);
      for(const b of block)crc=(crc>>>8)^crcTable[(crc^b)&255];
      feedback.textContent=Math.min(100,Math.round((offset+block.length)/file.size*100))+' %';
    }
    const n=(crc^0xffffffff)>>>0;
    crc32c=btoa(String.fromCharCode(n>>>24,(n>>>16)&255,(n>>>8)&255,n&255));
    blob=new Blob(parts,{type:'application/octet-stream'});
    name=file.name;
  }
  retry.finish=async()=>{
    if(!pending&&file.recoveryKey){
      try{pending=await protectDelivery(slot,file,crc32c,blob,stillHere);}
      catch(error){
        if(error?.name==='ConstraintError')retry.finish=null;
        throw Error(t('downloadStorage'));
      }
      if(!pending||!stillHere())return;
    }
    let receipt;
    try{
      receipt=await invoke('campaignMediaDownload',{...input,attempt:pending?.attempt??file.attempt,
        action:'finish',crc32c:pending?.crc32c??crc32c});
      if(receipt?.ok!==true)throw Error(t('unavailable'));
    }catch(error){
      if(stillHere()&&/^(functions\/)?permission-denied$/.test(error?.code)){
        retry.finish=null;
        if(pending)await pendingDelivery(slot,'remove',pending);
      }
      throw error;
    }
    if(!stillHere())return;
    if(!blob){
      const restored=await restoreDelivery(slot,pending,receipt.recoveryKey,stillHere);
      if(!stillHere())return;
      ({name,blob}=restored);
    }
    revokeSaveLink(retry);
    const url=retry.url=URL.createObjectURL(blob);
    const a=actionLink(t('saveFile'),url);a.download=name;
    feedback.replaceChildren(node('span',t('fullyReceived')+' '),a);
    if(pending)retry.save=a;
    a.click();
    retry.finish=null;
    if(pending)await pendingDelivery(slot,'remove',pending).catch(()=>{});
  };
  return retry.finish();
}
export async function downloadPage(user,q,stillHere,labels){
  if(!stillHere())return;
  const t=key=>labels['campaignShop.'+key];
  const checkoutCall=input=>invoke('campaignMediaCheckout',{...input,expectedBuyer:user?.uid??null});
  const out=el('content'),order=q.get('order'),checkout=q.get('checkout');
  if(q.has('basket')){
    const basket=q.get('basket');
    let active=true,revision=0;
    const refresh=async(advance)=>{
      if(!active||!stillHere())return;
      const request=++revision,current=()=>active&&request===revision&&stillHere();
      out.replaceChildren(node('p',t('checkingOrder')));
      try{
        const resumeToken=sessionStorage.getItem('hauau.basket.resume.'+basket);
        const result=await checkoutCall({action:'basketNext',basket,...(resumeToken&&{resumeToken})});
        if(!current())return;
        if(result.basket!==basket||!Number.isInteger(result.totalGroups)||!Array.isArray(result.paidOrders)||
            !Array.isArray(result.paidItemIndexes)||!Array.isArray(result.purchasePages))throw Error(t('unavailable'));
        const refunded=result.state==='review'&&result.refundStatus==='succeeded';
        const campaign=updateBasketSelection(basket,result.paidItemIndexes,refunded?'refunded':result.state);
        el('heading').textContent=result.state==='paid'?t('purchasedFiles'):t('checkoutTitle');
        out.replaceChildren();
        if(result.totalGroups>1){
          const progress=t('paidSteps').replace('{paid}',result.paidOrders.length).replace('{total}',result.totalGroups);
          out.append(node('p',progress));
        }
        if(result.state==='open'){
          const target=new URL(result.url);
          if(target.origin!=='https://checkout.stripe.com'||target.username||target.password)throw Error(t('unavailable'));
          const awaitingConfirmation=checkout&&result.order===order&&!result.paidOrders.includes(order);
          const resume=()=>{
            if(!current())return;
            history.replaceState({...history.state,basketDeparted:basket},'',location.href);
            location.assign(target.href);
          };
          if(advance&&!awaitingConfirmation){
            resume();
            return;
          }
          if(awaitingConfirmation)out.append(node('p',t('paymentPending')),button(t('checkStatus'),()=>refresh(false)));
          out.append(button(labels['creatorAd.resume']||t('payStripe'),resume));
        }else if(result.state==='review'){
          out.append(node('p',reviewLabel(result.refundStatus)));
          if(!refunded)out.append(button(t('checkStatus'),()=>refresh(false)));
          else if(campaign)out.append(actionLink(t('checkoutTitle'),'/kasse.html?campaign='+encodeURIComponent(campaign)));
        }else if(result.state==='expired'){
          out.append(node('p',result.reason==='seller_tax_review'?labels['mediaTariff.saleUnavailable']:result.reason==='card_authorization_declined'?t('cardAuthorizationDeclined'):labels['creatorAd.expired']||t('unavailable')));
          if(campaign)out.append(actionLink(t('checkoutTitle'),'/kasse.html?campaign='+encodeURIComponent(campaign)));
        }else if(result.state!=='paid')throw Error(t('unavailable'));
        for(const [index,orderId] of result.paidOrders.entries()){
          const target=new URL(result.purchasePages[index],location.origin);
          if(target.origin!==location.origin||target.pathname!=='/promotion.html'||target.searchParams.get('order')!==orderId)continue;
          const row=node('article');
          row.append(actionLink(t('purchasedFiles')+(result.paidOrders.length>1?' · '+(index+1):''),target.href));
          out.append(row);
          if(user)showPaymentDocuments(row,labels,()=>checkoutCall({action:'documents',order:orderId}),undefined,current);
        }
        if(!user&&result.paidOrders.length)out.append(node('p',t('claimInstructions')));
      }catch(error){
        if(current())out.replaceChildren(node('p',error.message),button(t('checkStatus'),()=>refresh(false)));
      }
    };
    el('heading').textContent=t('checkoutTitle');
    // The browser can restore this page while the very first check is pending.
    function detach(){
      window.removeEventListener('pagehide',hide);
      window.removeEventListener('pageshow',restore);
    }
    function hide(event){
      active=false;
      if(!event.persisted||!stillHere())detach();
    }
    function restore(event){
      if(!stillHere()){detach();return;}
      if(event.persisted){active=true;void refresh(false);}
    }
    window.addEventListener('pagehide',hide);
    window.addEventListener('pageshow',restore);
    // Only a new history entry can automatically resume a verified Stripe checkout.
    const advance=q.get('cancelled')!=='true'&&history.state?.basketDeparted!==basket;
    await refresh(advance);
    return;
  }
  const pendingDocuments=new WeakMap();
  function reviewLabel(status){
    if(!status)return t('paymentReview');
    if(status==='succeeded')return labels['creatorAd.refunded'];
    return labels[['pending','requires_action'].includes(status)?'creatorAd.refundPending':'creatorAd.refundReview'];
  }
  let visibility;
  function whenVisible(section,read){
    if(typeof IntersectionObserver==='undefined'){void read();return;}
    visibility??=new IntersectionObserver(entries=>{
      if(!stillHere()){visibility.disconnect();return;}
      for(const {target,isIntersecting} of entries){
        if(!isIntersecting&&target.isConnected)continue;
        visibility.unobserve(target);
        const start=pendingDocuments.get(target);
        pendingDocuments.delete(target);
        if(isIntersecting)void start?.();
      }
    });
    pendingDocuments.set(section,read);
    visibility.observe(section);
  }
  function documents(group,proof){
    showPaymentDocuments(out,labels,()=>checkoutCall({action:'documents',order:group,...proof}),undefined,stillHere,
      order?undefined:whenVisible);
  }
  el('heading').textContent=t('purchasedFiles');
  function remainingCart(){
    const campaign=q.get('campaign');
    if(!campaign)return;
    let remaining;
    try{remaining=JSON.parse(sessionStorage.getItem(cartStorage(campaign,shopProject,user?.uid))||'[]');}catch{return;}
    if(Array.isArray(remaining)&&remaining.length)
      out.append(actionLink(t('checkoutTitle')+' · '+t('cart')+' ('+remaining.length+')','/kasse.html?campaign='+encodeURIComponent(campaign)));
  }
  if(checkout){
    const r=await checkoutCall({action:'return',order,session:checkout});
    if(!stillHere())return;
    if(r.review){
      const done=r.refundStatus==='succeeded';
      out.replaceChildren(node('p',reviewLabel(r.refundStatus)));
      if(done)releaseCartAttempt(order);
      else {
        const check=button(t('checkStatus'),async()=>{
          if(!stillHere())return;
          try{await downloadPage(user,q,stillHere,labels);}
          catch(error){if(stillHere())out.replaceChildren(node('p',error.message),check);}
        });
        out.append(check);
      }
      return;
    }
    if(r.expired){
      releaseCartAttempt(order);
      el('heading').textContent=t('checkoutTitle');
      out.replaceChildren(node('p',r.reason==='seller_tax_review'?labels['mediaTariff.saleUnavailable']:r.reason==='card_authorization_declined'?t('cardAuthorizationDeclined'):labels['creatorAd.expired']||t('unavailable')));
      remainingCart();return;
    }
    if(!r.paid){out.replaceChildren(node('p',t('paymentPending')),button(t('checkStatus'),()=>downloadPage(user,q,stillHere,labels)));return;}
    const pending=JSON.parse(sessionStorage.getItem('hauau.cart.return.'+order)||'null');
    const requestId=pending?.guest&&sessionStorage.getItem(pending.attempt);
    completeCartOrder(order);q.delete('checkout');
    history.replaceState(requestId?{invoiceReturn:{order,requestId,session:checkout}}:null,'',location.pathname+'?'+q);
  }
  if(!user){
    out.replaceChildren(node('p',t('claimInstructions')),
      button(t('claimFiles'),()=>{el('signin').scrollIntoView();el('signin').email.focus();}));
    const proof=history.state?.invoiceReturn;
    if(order&&proof?.order===order)documents(order,proof);
    remainingCart();
    return;
  }
  function appendOrder(group){
    if(group.stripeDocuments)documents(group.order);
    for(const item of group.items){
      const row=node('article'),feedback=node('small');feedback.setAttribute('role','status');
      const external=item.externalUrl&&new URL(item.externalUrl);
      const retry={};
      const current=()=>!retry.closed&&row.isConnected&&stillHere();
      const download=external&&['https:','http:'].includes(external.protocol)
        ?actionLink(t('downloadFile'),external.href)
        :button(t('downloadFile'),async()=>{
          try{await receive(user.uid,group.order,item,feedback,current,t,retry);}
          catch(e){
            if(!current())return;
            // The error replaces any previous save link in this row.
            revokeSaveLink(retry);
            feedback.textContent=e.code==='functions/resource-exhausted'?labels['moments.downloadLimitReached']:
              e.code?labels['moments.downloadFailed']:e.message||labels['moments.downloadFailed'];
          }
        });
      if(!external){
        // A sign-out or new order replaces the rows without leaving the document.
        const release=event=>{
          // A persisted page returns with this same DOM, link and observer.
          if(event?.persisted&&current())return;
          retry.closed=true;
          observer.disconnect();
          window.removeEventListener('pagehide',release);
          retry.finish=retry.save=null;
          revokeSaveLink(retry);
          feedback.replaceChildren();
        };
        const observer=new MutationObserver(()=>{if(!row.isConnected)release();});
        observer.observe(out,{childList:true});
        window.addEventListener('pagehide',release);
      }
      if(download.tagName==='A'){download.target='_blank';download.rel='noopener noreferrer';}
      row.append(node('strong',cartItemLabel(item,labels)),download,feedback);out.append(row);
      if(String(item.index)===q.get('file'))download.focus();
    }
  }
  // Keep the existing download rows and their pending acknowledgements alive.
  let after=null,found=false;
  const footer=node('div');
  const more=labels['timelineAd.more']||t('purchasedFiles')+' →';
  async function load(){
    if(!stillHere())return;
    try{
      const result=await checkoutCall(order?{action:'claim',order}:{action:'library',after});
      if(!stillHere())return;
      const orders=order?[result]:result.orders;
      if(!order&&result.after&&result.after===after)throw Error(t('unavailable'));
      for(const group of orders)appendOrder(group);
      found=found||orders.length>0;
      after=order?null:result.after;
      footer.replaceChildren();
      if(after)footer.append(button(more,load));
      else if(!found)footer.append(node('p',t('noPurchases')));
      footer.append(actionLink(t('openMoments'),'/#/moments'));
    }catch(error){
      if(!stillHere())return;
      footer.replaceChildren(node('p',error.message),button(t('retryClaim'),load));
    }
    out.append(footer);
  }
  out.replaceChildren();
  await load();
  if(stillHere())remainingCart();
}
