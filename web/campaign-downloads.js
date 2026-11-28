import {cartItemLabel,completeCartOrder} from './campaign-cart.js';
import {actionLink,button,el,invoke,node} from './promotion-client.js';
import {showPaymentDocuments} from './campaign-payment-documents.js';

const crcTable=Uint32Array.from({length:256},(_,i)=>{
  let n=i;for(let k=0;k<8;k++)n=(n>>>1)^((n&1)?0x82f63b78:0);return n>>>0;
});
async function receive(order,item,feedback,stillHere,t){
  const input={order,index:item.index};
  const file=await invoke('campaignMediaDownload',{...input,action:'begin'});
  const parts=[];let crc=0xffffffff;
  for(let offset=0;offset<file.size;offset+=file.chunkSize){
    if(!stillHere())return;
    const {bytes}=await invoke('campaignMediaDownload',{...input,attempt:file.attempt,action:'chunk',offset});
    const block=Uint8Array.from(atob(bytes),c=>c.charCodeAt(0));parts.push(block);
    for(const b of block)crc=(crc>>>8)^crcTable[(crc^b)&255];
    feedback.textContent=Math.min(100,Math.round((offset+block.length)/file.size*100))+' %';
  }
  if(!stillHere())return;
  const n=(crc^0xffffffff)>>>0;
  const crc32c=btoa(String.fromCharCode(n>>>24,(n>>>16)&255,(n>>>8)&255,n&255));
  await invoke('campaignMediaDownload',{...input,attempt:file.attempt,action:'finish',crc32c});
  if(!stillHere())return;
  const url=URL.createObjectURL(new Blob(parts,{type:'application/octet-stream'}));
  const a=actionLink(t('saveFile'),url);a.download=file.name;a.click();
  feedback.replaceChildren(node('span',t('fullyReceived')+' '),a);
  window.addEventListener('pagehide',()=>URL.revokeObjectURL(url),{once:true});
}
export async function downloadPage(user,q,stillHere,labels){
  const t=key=>labels['campaignShop.'+key];
  const out=el('content'),order=q.get('order'),checkout=q.get('checkout');
  function documents(group,proof){
    showPaymentDocuments(out,labels,()=>invoke('campaignMediaCheckout',{action:'documents',order:group,...proof}),undefined,stillHere);
  }
  el('heading').textContent=t('purchasedFiles');
  if(checkout){
    const r=await invoke('campaignMediaCheckout',{action:'return',order,session:checkout});
    if(!stillHere())return;
    if(r.review){out.replaceChildren(node('p',t('paymentReview')));return;}
    if(!r.paid){out.replaceChildren(node('p',t('paymentPending')),button(t('checkStatus'),()=>downloadPage(user,q,stillHere,labels)));return;}
    const pending=JSON.parse(sessionStorage.getItem('hauau.cart.return.'+order)||'null');
    const requestId=pending?.guest&&sessionStorage.getItem(pending.attempt);
    completeCartOrder(order,q.get('campaign'));q.delete('checkout');
    history.replaceState(requestId?{invoiceReturn:{order,requestId,session:checkout}}:null,'',location.pathname+'?'+q);
  }
  if(!user){
    out.replaceChildren(node('p',t('claimInstructions')),
      button(t('claimFiles'),()=>{el('signin').scrollIntoView();el('signin').email.focus();}));
    const proof=history.state?.invoiceReturn;
    if(order&&proof?.order===order)documents(order,proof);
    return;
  }
  let orders;
  try{
    const result=await invoke('campaignMediaCheckout',order?{action:'claim',order}:{action:'library'});
    orders=order?[result]:result.orders;
  }catch(error){
    if(!stillHere())return;
    out.replaceChildren(node('p',error.message),button(t('retryClaim'),()=>downloadPage(user,q,stillHere,labels)));
    return;
  }
  if(!stillHere())return;
  out.replaceChildren();
  for(const group of orders){
    if(group.stripeDocuments)documents(group.order);
    for(const item of group.items){
      const row=node('article'),feedback=node('small');feedback.setAttribute('role','status');
      const download=button(t('downloadFile'),async()=>{try{await receive(group.order,item,feedback,stillHere,t);}catch(e){feedback.textContent=e.message;}});
      row.append(node('strong',cartItemLabel(item,labels)),download,feedback);out.append(row);
      if(String(item.index)===q.get('file'))download.focus();
    }
  }
  if(!orders.length)out.append(node('p',t('noPurchases')));
  out.append(actionLink(t('openMoments'),'/#/moments'));
}
