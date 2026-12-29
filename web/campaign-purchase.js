import {actionLink,button,el,invoke,node} from './promotion-client.js';
import {priceLabel} from './campaign-templates.js';
import {hasCartPrice} from './campaign-cart.js';

import {documentLanguage,landingCatalog,campaignError} from './campaign-language.js';

export async function showPurchase(item,campaignId){
  const locale=documentLanguage();
  const labels={...await landingCatalog(locale),locale};
  const t=key=>labels['campaignShop.'+key];
  const dialog=el('purchaseDialog'), seller=item.sellerDisclosure;
  const title=node('h2',item.name), bar=node('div'), close=node('button',t('close'));
  bar.className='dialog-bar';bar.append(title,close);
  close.type='button';close.onclick=()=>dialog.close();
  const detail=node('p',priceLabel(item,labels)+' · '+item.owner), actions=node('div'), result=node('p');
  result.className='purchase-feedback';result.setAttribute('role','status');actions.className='actions';
  dialog.replaceChildren(bar,detail);
  if(!hasCartPrice(item)){dialog.append(node('p',t('unavailable')));dialog.showModal();return;}
  const check=node('input');check.type='checkbox';
  if(item.cents>0){
    if(!seller||!item.sellerReady){dialog.append(node('p',t('unavailable')));dialog.showModal();return;}
    const privateSale=seller.kind==='private';
    const summary=node('p',[t(privateSale?'privateSale':'trader'),seller.name,seller.street,
      [seller.postalCode,seller.city,seller.country].filter(Boolean).join(' '),seller.email,seller.phone,seller.register].filter(Boolean).join('\n'));
    summary.className='purchase-summary';dialog.append(summary);
    if(privateSale)dialog.append(node('p',labels['seller.privateConsumerNotice']||t('privateRights')));
    const links=node('p');links.className='purchase-links';
    for(const [text,url] of [[t('terms'),'/#/legal-terms'],[t('withdrawal'),'/vertrag.html?aktion=widerrufen&lang='+locale]]){
      const a=actionLink(text,url);a.target='_blank';a.rel='noopener';links.append(a);
    }
    const label=node('label');label.append(check,document.createTextNode(labels[privateSale?'seller.privateDeliveryConsent':'media.immediateDelivery']||t('deliveryConsent')));
    dialog.append(links,label);
  }
  let busy=false,done=false;
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  async function pay(card){
    if(busy||done)return;
    if(item.cents>0&&!check.checked){result.textContent=t('confirmDelivery');check.focus();return;}
    busy=true;close.disabled=true;actions.inert=true;check.disabled=true;result.textContent=labels['media.purchasing']||t('paymentReview');
    const input={campaignId,avatarId:item.avatarId,mediaType:item.mediaType,mediaId:item.mediaId,documentId:item.documentId,
      currency:item.currency,...(item.cents>0&&{sellerRevision:seller.revision,deliveryConsent:seller.kind==='private'?'digital-private-v1':'digital-media-v1'})};
    try{
      if(card){
        const r=await invoke('createMediaCheckoutSession',{...input,amount:item.cents,returnToLanding:true});
        if(r.url){const target=new URL(r.url);if(target.protocol!=='https:')throw Error(t('noMethod'));location.assign(target.href);return;}
        if(!r.alreadyPaid)throw Error(t('paymentPending'));
      }else{
        const r=await invoke('purchaseMediaWithCredits',{...input,price:item.cents/100,expectedCredits:item.creditPriceEurCents});
        if(r.ok!==true)throw Error(labels['media.purchaseFailed']||t('paymentPending'));
      }
      done=true;actions.replaceChildren(actionLink(t('openMoments'),'/#/moments'));result.textContent=t('receiptSuccess');
    }catch(e){result.textContent=e.message.includes('NOT_ENOUGH_CREDITS')?t('creditsUnavailable'):campaignError(e,labels);}
    finally{busy=false;close.disabled=false;actions.inert=false;check.disabled=done;}
  }
  if(Number.isSafeInteger(item.creditPriceEurCents))actions.append(button(item.cents?t('payCredits').replace('{count}',item.creditPriceEurCents):t('getFree'),()=>pay(false)));
  if(item.cents>=200)actions.append(button(t('payStripe')+' · '+priceLabel(item,labels),()=>pay(true)));
  if(!actions.childElementCount)result.textContent=t('noMethod');
  dialog.append(actions,result);dialog.showModal();
}
