import {hasCartPrice,openCart,pendingBasket,placementKey,restoreCartSelection} from './campaign-cart.js';
import {showCheckout} from './campaign-checkout.js';
import {showPaymentDocuments} from './campaign-payment-documents.js';
import {euroOrder} from './campaign-euro-price.js';
import {landingCatalog,landingDirection,preferredLandingLanguage,supportedLandingLocale} from './campaign-language.js';

const params=new URLSearchParams(location.search);
const campaign=params.get('campaign'),preview=params.has('preview');
const el=id=>document.getElementById(id),host=el('purchaseDialog'),back=el('checkoutBack');
let returnUrl=preview?'/creator-landing.html':campaign?'/promotion.html?campaign='+encodeURIComponent(campaign):'/';

function rememberReturn(){
  const referrer=document.referrer&&new URL(document.referrer);
  const target=new URL(returnUrl,location.origin);
  if(referrer&&referrer.origin===target.origin&&referrer.pathname===target.pathname&&referrer.search===target.search&&history.length>1){
    history.replaceState({...history.state,checkoutReturn:target.href},'');
  }
}
function goBack(){
  if(preview&&window.frameElement?.dataset.previewCheckout===params.get('preview')){
    window.frameElement.dispatchEvent(new parent.Event('checkout-return'));
    return;
  }
  if(history.state?.checkoutReturn===new URL(returnUrl,location.origin).href&&history.length>1)history.back();
  else location.replace(returnUrl);
}
function setNavigation(labels){
  document.documentElement.lang=labels.locale;
  document.documentElement.dir=landingDirection(labels.locale);
  document.title=labels['campaignShop.checkoutTitle']+' · hauau';
  el('loadFailed').textContent=labels['campaignShop.loadFailed'];
  back.href=returnUrl;back.textContent=labels['campaignShop.backToPage'];
  back.onclick=event=>{if(!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey&&event.button===0){event.preventDefault();goBack();}};
  for(const link of document.querySelectorAll('#checkoutFooter [data-text]'))link.textContent=labels['campaignShop.'+link.dataset.text];
  const withdrawal=document.querySelector('#checkoutFooter [data-text="withdrawal"]');
  if(withdrawal)withdrawal.href='/vertrag.html?aktion=widerrufen'+(labels.locale&&labels.locale!=='de'?'&lang='+encodeURIComponent(labels.locale):'');
  const accountBack=el('checkoutAccountBack');
  if(accountBack)accountBack.textContent=labels['campaignShop.checkoutTitle']+' ←';
}
function inform(text){
  const message=document.createElement('p');
  message.setAttribute('role','status');message.textContent=text;host.replaceChildren(message);
}
async function messages(locale){
  return {...await landingCatalog(locale),locale};
}
function previewData(){
  const id=params.get('preview');
  if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))return null;
  try{return JSON.parse(sessionStorage.getItem('hauau.checkout.preview.'+id));}catch{return null;}
}
function previewThumbnail(src){
  if(!src)return undefined;
  if(/^data:image\/(?:png|jpeg|webp|gif|avif);base64,/i.test(src))return src;
  try{const url=new URL(src,location.href);if(url.origin===location.origin)return url.href;}catch{}
}
async function previewPage(){
  const data=previewData();
  if(data?.returnUrl){
    const url=new URL(data.returnUrl,location.href);
    if(url.origin===location.origin&&['/kampagnen-admin.html','/creator-landing.html'].includes(url.pathname))returnUrl=url.href;
  }
  if(window.frameElement?.dataset.previewCheckout===params.get('preview')){
    back.onclick=event=>{event.preventDefault();goBack();};
  }else rememberReturn();
  const labels=await messages(supportedLandingLocale(data?.locale)||preferredLandingLanguage());
  setNavigation(labels);
  if(!Array.isArray(data?.items)||!data.items.length){inform(labels['campaignShop.emptyCart']);return;}
  if(!data.items.every(hasCartPrice)){inform(labels['campaignShop.unavailable']);return;}
  const items=data.items.map(item=>({...item,thumbnail:previewThumbnail(item.thumbnail)}));
  const adminPreview=new URL(returnUrl,location.href).pathname==='/kampagnen-admin.html';
  async function readTestCard(session){
    const {call}=await import('./promotion-client.js');
    return call('testCardCheckout',{id:params.get('preview'),
      items:items.map(({position,name,cents,currency})=>({position,name,cents,currency})),
      ...(session!==undefined?{session}:{expectedTotal:euroOrder(items)?.total??null})});
  }
  async function testCard(session){
    const result=await readTestCard(session);
    if(result.paid){
      inform(labels['campaignShop.testPaymentConfirmed']);
      const id=session||result.session;
      showPaymentDocuments(host,labels,id?()=>readTestCard(id):null,result);
      return;
    }
    const quote=euroOrder(items);
    if(quote&&result.quotedTotal!==quote.total)throw Error(labels['campaignShop.unavailable']);
    const url=new URL(result.url);
    if(url.origin!=='https://checkout.stripe.com')throw Error(labels['campaignShop.unavailable']);
    location.assign(url.href);
  }
  if(adminPreview&&params.has('test_session')){
    await testCard(params.get('test_session'));return;
  }
  showCheckout(host,items,labels,{signedIn:data.signedIn===true,onBack:goBack,initialMethod:history.state?.checkoutMethod,
    onTestCard:adminPreview?()=>testCard():undefined});
}

async function livePage(){
  rememberReturn();
  const labels=await messages(preferredLandingLanguage(sessionStorage.getItem('hauau.lastShopLocale')));
  setNavigation(labels);
  if(!campaign){inform(labels['campaignShop.emptyCart']);return;}
  const [{call,login,shopProject},{cartPayment,quoteCart}]=await Promise.all([import('./promotion-client.js'),import('./campaign-storefront.js')]);
  const panel=el('checkoutAccount'),form=el('signin'),accountBack=el('checkoutAccountBack');
  let cartKey,buyer;
  let turn=0,resume,shownCart;
  function showCart(){
    panel.hidden=true;host.hidden=false;
  }
  accountBack.onclick=()=>{showCart();host.querySelector('input:checked,input,button')?.focus();};
  async function render(user,sessionCurrent,updated=false){
    if(!sessionCurrent())return;
    if(buyer&&buyer!==user?.uid)sessionStorage.removeItem(cartKey);
    buyer=user?.uid??null;
    cartKey=openCart(campaign,shopProject,buyer);
    const version=++turn;
    const current=()=>version===turn&&sessionCurrent();
    resume=async()=>{
      if(!current()){
        // An authentication change can precede its notification on BFCache restore.
        host.replaceChildren();panel.hidden=true;
        return;
      }
      if(shownCart===sessionStorage.getItem(cartKey)&&!sessionStorage.getItem('hauau.cart.activeBasket.'+campaign))return;
      const next=turn+1;
      try{await render(user,sessionCurrent);}
      catch{if(sessionCurrent()&&turn===next)inform(labels['campaignShop.loadFailed']);}
    };
    showCart();host.replaceChildren();
    const page=await call('landing',{id:campaign});
    if(!current())return;
    const locale=preferredLandingLanguage(sessionStorage.getItem('hauau.lastShopLocale')||page.page?.language);
    const catalog=await messages(locale);
    if(!current())return;
    Object.assign(labels,catalog);setNavigation(labels);form.refreshLanguage?.();
    sessionStorage.setItem('hauau.lastShopLocale',locale);
    if(!page.published||!Array.isArray(page.items)){inform(labels['campaignShop.unavailable']);return;}
    shownCart=sessionStorage.getItem(cartKey);
    let stored;
    try{stored=JSON.parse(shownCart||'[]');}catch{stored=[];}
    const basket=Array.isArray(stored)&&pendingBasket(campaign,user?.uid||null,stored);
    if(basket){location.replace('/promotion.html?basket='+encodeURIComponent(basket)+'&cancelled=true');return;}
    const keys=restoreCartSelection(stored,page.items);
    const available=new Map();
    page.items.forEach((item,index)=>{
      if(item){const position=item.position??index+1;available.set(placementKey(item,position),{...item,position});}
    });
    const items=keys.map(key=>available.get(key));
    if(!items.length){inform(labels['campaignShop.emptyCart']);return;}
    if(keys.length!==stored.length){inform(labels['campaignShop.unavailable']);return;}
    const active=()=>current()&&shownCart===sessionStorage.getItem(cartKey);
    showCheckout(host,items,labels,{
      signedIn:!!user,onBack:goBack,updated,initialMethod:history.state?.checkoutMethod,
      onSignIn:()=>{
        history.replaceState({...history.state,checkoutMethod:'credits'},'');
        host.hidden=true;panel.hidden=false;form.email.focus();
      },
      onQuote:force=>quoteCart(items,campaign,user?.uid||null,labels,force,active),
      onPay:(method,group,quote)=>cartPayment(group,campaign,user?.uid||null,labels,active,cartKey)(method,quote),
      onOffersChanged:()=>current()&&render(user,sessionCurrent,true)
    });
  }
  login(render,{registration:true,labels,allowSignOut:false});
  window.addEventListener('pageshow',event=>{
    if(event.persisted)void resume?.();
  });
}
host.addEventListener('change',event=>{
  if(event.target.matches('input[name=payment]:checked'))history.replaceState({...history.state,checkoutMethod:event.target.value},'');
});
(preview?previewPage():livePage()).catch(()=>{
  back.href=returnUrl;inform(el('loadFailed').textContent);
});
