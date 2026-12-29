import {invoke,el} from './promotion-client.js';
import {getAuth,onAuthStateChanged} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {landingCatalog,landingDirection,preferredLandingLanguage} from './campaign-language.js';
const locale=preferredLandingLanguage();
const labels=await landingCatalog(locale).catch(()=>landingCatalog('de')),params=new URLSearchParams(location.search);
document.documentElement.dir=landingDirection(locale);
document.documentElement.lang=locale;
el('moments').textContent=labels['campaignShop.openMoments'];
el('retry').textContent=labels['creatorLanding.retry'];
let revision=0,timer;
async function check(){
  const rev=++revision,user=getAuth().currentUser;
  clearTimeout(timer);
  el('retry').hidden=true;
  el('signin').hidden=!!user;
  if(!user){el('status').textContent='';el('signin').textContent=labels['campaignShop.signIn'];return;}
  try{
    el('status').textContent=labels['campaignShop.paymentPending'];
    const r=await invoke('ghostCashCheckout',{action:params.has('cancel')?'cancel':'status',order:params.get('order')});
    if(rev!==revision||getAuth().currentUser?.uid!==user.uid)return;
    if(r.state==='paid'&&typeof r.page==='string'&&r.page.startsWith('/promotion.html?order=')){location.replace(r.page);return;}
    if(r.state==='pending'){timer=setTimeout(check,2500);return;}
    if(r.state==='review'||r.state==='refunded'){
      el('status').textContent=r.state==='refunded'?labels['creatorAd.refunded']:labels['payment.review']||labels['campaignShop.paymentPending'];
      el('retry').hidden=r.state!=='review';
      return;
    }
    el('status').textContent=labels[r.reason==='seller_tax_review'?'mediaTariff.saleUnavailable':r.state==='expired'?'creatorAd.closed':'campaignShop.cardAuthorizationDeclined'];
  }catch(e){
    if(rev!==revision)return;
    el('status').textContent=e.message;el('retry').hidden=false;
  }
}
el('retry').onclick=check;
onAuthStateChanged(getAuth(),check);
