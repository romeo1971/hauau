import {actionLink,button,el,invoke,node} from './promotion-client.js';
import {priceLabel} from './campaign-templates.js';
import {hasCartPrice} from './campaign-cart.js';

export function showPurchase(item,campaignId){
  const dialog=el('purchaseDialog'), seller=item.sellerDisclosure;
  const title=node('h2',item.name), bar=node('div'), close=node('button','Schließen');
  bar.className='dialog-bar';bar.append(title,close);
  close.type='button';close.onclick=()=>dialog.close();
  const detail=node('p',priceLabel(item)+' · '+item.owner), actions=node('div'), result=node('p');
  result.className='purchase-feedback';result.setAttribute('role','status');actions.className='actions';
  dialog.replaceChildren(bar,detail);
  if(!hasCartPrice(item)){dialog.append(node('p','Dieses Medium ist zurzeit nicht kaufbar.'));dialog.showModal();return;}
  const check=node('input');check.type='checkbox';
  if(item.cents>0){
    if(!seller||!item.sellerReady){dialog.append(node('p','Dieses Medium ist zurzeit nicht kaufbar.'));dialog.showModal();return;}
    const privateSale=seller.kind==='private';
    const summary=node('p',[privateSale?'Privatverkauf':'Gewerblicher Anbieter',seller.name,seller.street,
      [seller.postalCode,seller.city,seller.country].filter(Boolean).join(' '),seller.email,seller.phone,seller.register].filter(Boolean).join('\n'));
    summary.className='purchase-summary';dialog.append(summary);
    if(privateSale)dialog.append(node('p','Der Anbieter hat sich als Privatverkäufer erklärt. Die besonderen EU-Verbraucherrechte für Käufe bei Unternehmen gelten für diesen Kauf nicht.'));
    const links=node('p');links.className='purchase-links';
    for(const [text,url] of [['AGB','/#/legal-terms'],['Widerruf','/vertrag.html?aktion=widerrufen']]){
      const a=actionLink(text,url);a.target='_blank';a.rel='noopener';links.append(a);
    }
    const label=node('label');label.append(check,document.createTextNode(privateSale?'Ich möchte den digitalen Inhalt sofort erhalten.':
      'Ich stimme ausdrücklich zu, dass der Anbieter den digitalen Inhalt vor Ablauf der Widerrufsfrist bereitstellt. Mir ist bekannt, dass ich mit Beginn der Bereitstellung mein Widerrufsrecht verliere.'));
    dialog.append(links,label);
  }
  let busy=false,done=false;
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  async function pay(card){
    if(busy||done)return;
    if(item.cents>0&&!check.checked){result.textContent='Bitte bestätige die sofortige Bereitstellung.';check.focus();return;}
    busy=true;close.disabled=true;actions.inert=true;check.disabled=true;result.textContent='Kauf wird verarbeitet …';
    const input={campaignId,avatarId:item.avatarId,mediaType:item.mediaType,mediaId:item.mediaId,documentId:item.documentId,
      currency:item.currency,...(item.cents>0&&{sellerRevision:seller.revision,deliveryConsent:seller.kind==='private'?'digital-private-v1':'digital-media-v1'})};
    try{
      if(card){
        const r=await invoke('createMediaCheckoutSession',{...input,amount:item.cents,returnToLanding:true});
        if(r.url){const target=new URL(r.url);if(target.protocol!=='https:')throw Error('Ungültiger Checkout.');location.assign(target.href);return;}
        if(!r.alreadyPaid)throw Error('Zahlung noch offen.');
      }else{
        const r=await invoke('purchaseMediaWithCredits',{...input,price:item.cents/100,expectedCredits:item.creditPriceEurCents});
        if(r.ok!==true)throw Error('Kauf konnte nicht bestätigt werden.');
      }
      done=true;actions.replaceChildren(actionLink('Meine Momente öffnen','/#/moments'));result.textContent='Dieses Medium gehört dir.';
    }catch(e){result.textContent=e.message.includes('NOT_ENOUGH_CREDITS')?'Dein Creditguthaben reicht für diesen Kauf nicht aus.':e.message;}
    finally{busy=false;close.disabled=false;actions.inert=false;check.disabled=done;}
  }
  if(Number.isSafeInteger(item.creditPriceEurCents))actions.append(button(item.cents?'Für '+item.creditPriceEurCents+' Credits kaufen':'Kostenlos sichern',()=>pay(false)));
  if(item.cents>=200)actions.append(button('Für '+priceLabel(item)+' per Karte kaufen',()=>pay(true)));
  if(!actions.childElementCount)result.textContent='Für diesen Preis ist derzeit keine Zahlungsart verfügbar.';
  dialog.append(actions,result);dialog.showModal();
}
