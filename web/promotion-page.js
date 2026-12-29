import {call,invoke,el,node,button,login,watchLogin,money,actionLink,status,publicShopOrigin,shopProject,campaignReport,watchMediaReceipt} from './promotion-client.js';
import * as firestore from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import {campaignError,landingLanguage,landingCatalog,landingDirection,preferredLandingLanguage,supportedLandingLocale} from './campaign-language.js';
import {renderEdition} from './campaign-templates.js';
import {invitationDetails,offerText,offerBudget,offerDates,date} from './campaign-invitation-view.js';
import {ownerApplications} from './campaign-applications.js';
import {campaignCart,cartStorage,openCart,restoreCartSelection} from './campaign-cart.js';
import {bindLandingMedia,landingMedia,campaignPreviews,quoteCart} from './campaign-storefront.js';
import {downloadPage} from './campaign-downloads.js';
import {clearOfferCopy,inboxVersion,offerCopy} from './campaign-offer-cache.js';
bindLandingMedia();
const q=new URLSearchParams(location.search),campaign=q.get('campaign'),offer=q.get('offer'),sponsor=q.get('sponsor');
// A direct single-item checkout includes its order key for the connected
// payment account. It is not a cart download link.
const buyerOrder=q.has('basket')||q.has('purchases')||q.has('order')&&!(campaign&&q.has('media_session'));
function ownerCatalog(){
  const code=supportedLandingLocale(q.get('lang'))||supportedLandingLocale(sessionStorage.getItem('hauau.avatarListLocale'))||'de';
  const locale=code==='ta'?'en':code;
  document.documentElement.lang=locale;document.documentElement.dir=landingDirection(locale);
  return landingCatalog(locale).catch(()=>locale==='de'?null:landingCatalog('de').catch(()=>null));
}
const offerLabels=!campaign&&!buyerOrder?ownerCatalog():null;
let uid,epoch=0,disposeOffers;const accountLabels={};
const shop = campaign && !buyerOrder;
const accountDialog = el('campaignAccount');
const accountEntry = el('campaignAccountEntry');
if (shop) {
  accountEntry.onclick = openAccount;
  el('campaignAccountClose').onclick = () => accountDialog.close();
  window.addEventListener('message', event => {
    const frame = accountDialog.querySelector('iframe');
    if (!accountDialog.open || !frame || event.origin !== location.origin || event.source !== frame.contentWindow) return;
    if (event.data === 'landing-sign-in-ready') accountDialog.querySelector('.dialog-bar').hidden = true;
    if (event.data === 'landing-sign-in-close') accountDialog.close();
  });
}
function openAccount() {
  if (accountDialog.open || uid) return;
  const frame = node('iframe');
  frame.title = accountEntry.textContent;
  frame.src = '/landing-sign-in.html?lang=' + encodeURIComponent(accountDialog.lang);
  accountDialog.setAttribute('aria-label', frame.title);
  accountDialog.querySelector('.dialog-bar').hidden = false;
  el('campaignAccountTitle').textContent = accountLabels['creatorAd.loading'] || frame.title;
  accountDialog.addEventListener('close', () => frame.remove(), {once:true});
  accountDialog.append(frame);
  accountDialog.showModal();
}
function shareLanding(id, labels) {
  const url = new URL('/promotion.html', publicShopOrigin);
  url.searchParams.set('campaign', id);
  const t = key => labels['campaignShop.' + key];
  const dialog = node('dialog'), bar = node('div'), link = node('input'), feedback = node('span');
  dialog.id = 'landingShare';
  dialog.setAttribute('aria-label', t('share'));
  bar.className = 'dialog-bar';
  bar.append(node('strong', t('share')), button(t('close'), () => dialog.close()));
  link.readOnly = true;
  link.dir = 'ltr';
  link.value = url.href;
  link.setAttribute('aria-label', t('share'));
  feedback.setAttribute('role','status');
  const copy = button(labels['creatorLanding.copy'], async () => {
    feedback.textContent = '';
    try {
      await navigator.clipboard.writeText(url.href);
      feedback.textContent = t('linkCopied');
    } catch {
      link.focus();
      link.select();
    }
  });
  dialog.append(bar, link, copy);
  if (navigator.share) dialog.append(button(t('share'), async () => {
    try {
      await navigator.share({title:document.title, url:url.href});
      if (dialog.open) dialog.close();
    } catch (error) {
      if (dialog.open && error.name !== 'AbortError') {
        link.focus();
        link.select();
      }
    }
  }));
  dialog.append(feedback);
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  link.focus();
  link.select();
}

const shopText=key=>accountLabels['campaignShop.'+key];
function checkout(r){
  if(r.url){const url=new URL(r.url);if(url.protocol!=='https:')throw Error(accountLabels['creatorAd.checkoutUnavailable']);window.top.location.href=url.href;}
  else status(refunds.has(r.state)?accountLabels['creatorAd.'+r.state]:r.state==='paid'?accountLabels['offer.paid']:shopText('paymentReview'));
}
let receipt,pageActive=true,activePreviews,syncActiveCart,watchPublication,stopPublication,saveVisibleCopy;
function forgetLanding(){
  saveVisibleCopy=undefined;
  try{
    sessionStorage.removeItem('hauau.landingHeader');
    sessionStorage.removeItem('hauau.landingPhotos');
  }catch{}
}
function rememberHeader(p,edition,labels){
  if(p.pageKind!=='creator'||!p.published||!edition.isConnected)return;
  const read=selector=>edition.querySelector(selector)?.textContent;
  const {scene,background,landscapeBackground,colors,textColors,landscapeTextColors}=p.page.look||{};
  try{
    // Keep only the public fields needed to draw the cards and the local cart.
    // Never replay a seller document, interview, media link or checkout quote.
    const captions=edition.querySelectorAll('.shop-caption');
    const cards=p.items.map(({avatarId,documentId,mediaId,mediaType,version,position,publicName,name,
      cents,currency,creditPriceEurCents,bundleOnly,sellerReady,explicitContent,musicTdmReserved},i)=>({
      avatarId,documentId,mediaId,mediaType,version,position,publicName,name,caption:captions[i]?.textContent,
      cents,currency,creditPriceEurCents,bundleOnly,sellerReady,explicitContent,musicTdmReserved
    }));
    const messages=Object.fromEntries(Object.entries(labels).filter(([key])=>
      key.startsWith('campaignShop.')||['locale','release.advisory','gallery.bundle.only'].includes(key)));
    sessionStorage.setItem('hauau.landingHeader',JSON.stringify({
      cards,messages,locale:edition.lang,flag:read('.shop-language-field>span'),guest:!uid,
      cartExpanded:edition.querySelector('.shop-cart-toggle')?.getAttribute('aria-expanded')==='true',
      id:p.id,project:shopProject,revision:p.publishedRevision,viewer:uid,language:localStorage.getItem('hauau.landingLanguage'),dir:edition.dir,
      title:p.page.title,count:p.items.length,description:read('.shop-head-copy p'),byline:read('.shop-byline'),
      look:{scene,background,landscapeBackground,colors,textColors,landscapeTextColors,lead:read('.shop-lead')?.trimEnd(),accentText:read('.shop-head-copy em')}
    }));
  }catch{}
}
function observePublication(p,labels,current){
  if(p.pageKind!=='creator'||!p.published)return;
  const ref=firestore.doc(firestore.getFirestore(),'creatorLandingStatus',p.id);
  let unavailable=false;
  watchPublication=()=>firestore.onSnapshot(ref,{includeMetadataChanges:true},snapshot=>{
    if(!current()||snapshot.metadata.fromCache||snapshot.metadata.hasPendingWrites||!snapshot.exists())return;
    const {state,revision}=snapshot.data();
    if(state==='live'){
      if(unavailable||revision>p.publishedRevision){forgetLanding();location.reload();}
      return;
    }
    if(state!=='deleted'&&state!=='paused')return;
    forgetLanding();
    unavailable=true;
    activePreviews?.close();syncActiveCart=undefined;
    document.querySelectorAll('audio,video').forEach(player=>player.pause());
    document.querySelectorAll('dialog[open]').forEach(dialog=>dialog.close());
    const home=actionLink((labels['campaign.unavailable']||labels['campaignShop.unavailable'])+' · hauau','/');
    home.className='landing-withdrawn';
    home.onclick=event=>{event.preventDefault();location.replace('/');};
    el('content').replaceChildren(home);
    document.title='hauau';home.focus({preventScroll:true});
  },()=>{/* Network failures do not imply deletion. All media and sales still require server approval. */});
  stopPublication=watchPublication();
}
window.addEventListener('pageshow',event=>{
  if(!event.persisted)return;
  pageActive=true;
  stopPublication=watchPublication?.();
  receipt?.resume();
  syncActiveCart?.();
});
function retainedCopy(p,saved){
  if(!saved||!p.published||p.pageKind!=='creator'||saved.id!==p.id||
      saved.revision!==p.publishedRevision||saved.viewer!==uid)return;
  const values=new Map();
  const remember=(source,value)=>{
    if(source&&typeof value==='string'&&value!==source)values.set(source,value);
  };
  remember(p.page.look?p.page.look.lead:p.page.title,saved.look.lead);
  remember(p.page.look?.accentText,saved.look.accentText);
  remember(p.page.description,saved.description);
  p.items.forEach((item,i)=>remember(item.caption,saved.cards[i]?.caption));
  return {locale:saved.locale,values};
}
function renderPage(p,baseLabels,current,initialLabels,storage){
  const previousCopy=retainedCopy(p,el('content').retainedHeader);
  const language=landingLanguage(baseLabels,{defaultLanguage:p.page.language,initialLabels,previousCopy});
  const labels=language.labels;
  document.body.classList.add('campaign-view');document.title=p.page.title+' · hauau';
  const container=el('content');el('heading').textContent=p.page.title;
  const slotKey='hauau.landing.slot.'+p.id;
  const promoted=q.has('trackVersion')?Number(q.get('trackSlot')):null;
  if(promoted!==null&&(!q.has('trackSlot')||!Number.isInteger(promoted)||!p.items[promoted]||p.items[promoted].version!==q.get('trackVersion'))){
    container.replaceChildren(node('p',labels['campaign.unavailable']));return;
  }
  function savedSelection(){
    try{
      const stored=sessionStorage.getItem(storage);
      const selection=restoreCartSelection(JSON.parse(stored||'[]'),p.items);
      if(stored&&stored!==JSON.stringify(selection))sessionStorage.setItem(storage,JSON.stringify(selection));
      return selection;
    }catch{return [];}
  }
  const basket=campaignCart({labels,selected:new Set(savedSelection()),onChange:ids=>{if(current())sessionStorage.setItem(storage,JSON.stringify([...ids]));},
    quote:items=>quoteCart(items,p.id,uid||null,labels,false,current),
    checkout:()=>current()&&location.assign('/kasse.html?campaign='+encodeURIComponent(p.id))});
  syncActiveCart=()=>{
    if(!current()){forgetLanding();container.replaceChildren();location.reload();return;}
    basket.selected.clear();
    for(const id of savedSelection())basket.selected.add(id);
    basket.draw();
  };
  const publication=p.published&&p.pageKind==='creator'&&p.publishedRevision;
  const previews=campaignPreviews(p.id,{labels,publication,publicItems:p.items,viewer:uid,checkedPhotos:p.photos});activePreviews=previews;
  const account=uid?null:button(labels['campaignShop.accountEntry'],openAccount);
  const share=button(labels['campaignShop.share'],()=>shareLanding(p.id,labels));
  // Use the checked landing derivative for photos, including those with a
  // small legacy thumbnail. Otherwise its onload can replace the sharp card.
  const items=publication?p.items.map(item=>item?.mediaType==='image'&&item.thumbnail?{...item,thumbnail:undefined}:item):p.items;
  const edition=renderEdition(p.page,items,{
    retainedPhotos:publication?p.items.map(item=>item&&previews.photo(item)?.url):undefined,
    labels,language,pageKind:p.pageKind,creatorName:p.creatorName,initialSlot:promoted??Number(sessionStorage.getItem(slotKey)),account,answerAudio:(item,answer)=>call('campaignAnswerAudio',{id:p.id,item:{avatarId:item.avatarId,mediaType:item.mediaType,documentId:item.documentId,mediaId:item.mediaId,position:item.position},answerId:answer.id,revision:answer.revision}),
    preview:!p.published,places:p.seatLimit??4,share,
    actions:({card,sleeve,body,item,index,paintArtwork,tab})=>{
      tab.addEventListener('click',()=>sessionStorage.setItem(slotKey,String(index)));
      const cover=landingMedia(item,previews,sleeve,labels);previews.observe(tab,item,sleeve,paintArtwork);
      card.append(cover);
      if(uid&&p.published)cover.addEventListener('click',()=>call('productView',{id:p.id,index}).catch(()=>{}),{once:true});
      if(p.published)basket.action({body,item,index,tab},!item.bundleOnly&&(item.cents===0||item.sellerReady));
    }
  });
  const previousCart=publication&&container.querySelector('.shop-cart-toggle');
  if(p.published)basket.mount(edition,previousCart?previousCart.getAttribute('aria-expanded')==='true':undefined);
  // Apply the already visible text before attaching the new heading. Even
  // a synchronous layout read during the swap must see the final line count.
  if(initialLabels){
    edition.lang=initialLabels.locale;edition.dir=landingDirection(edition.lang);
    edition.refreshLanguage();
  }
  container.replaceChildren(edition);
  saveVisibleCopy=()=>{if(current())rememberHeader(p,edition,labels);};
  observePublication(p,labels,current);
  language.mount(edition,()=>{
    const t=k=>labels['campaignShop.'+k];
    if(account)account.textContent=accountEntry.textContent=t('accountEntry');
    share.textContent=t('share');
    document.documentElement.lang=edition.lang;document.documentElement.dir=edition.dir;
    const pageTitle=language.text(p.page.title);if(pageTitle)document.title=pageTitle+' · hauau';
    sessionStorage.setItem('hauau.lastShopLocale',edition.lang);
    for(const dialog of [accountDialog,el('landingMedia')]){dialog.lang=edition.lang;dialog.dir=edition.dir;}
    el('campaignAccountClose').textContent=el('landingMediaClose').textContent=t('close');
    Object.assign(accountLabels,labels);
    edition.refreshLanguage();basket.draw();saveVisibleCopy?.();
  });
}
const refunds=new Set(['refundPending','refunded','refundReview']);
function ownerRefund(a,c,labels,refresh,button){
  let state=c.paymentState;
  if(!refunds.has(state)){
    if(!c.paid||!c.confirmedByMe||!['expired','closed'].includes(c.status))return false;
    state=c.status==='expired'?'refundPending':'refundReview';
  }
  a.append(node('p',labels['creatorAd.'+state]));
  if(state!=='refunded')a.append(button(labels['creatorAd.refresh'],refresh));
  return true;
}
function paymentReturn(current){
  const session=q.get('media_session');
  if(q.has('cancelled'))status(shopText('cancelledCard'));
  if(!session||!/^cs_[a-zA-Z0-9_]{1,240}$/.test(session))return;
  if(!uid){status(shopText('receiptLogin'));return;}
  let stop,visit=0;
  function pause(){
    ++visit;
    stop?.();stop=undefined;
  }
  function resume(){
    if(!pageActive||stop||!current()||q.get('media_session')!==session)return;
    const request=++visit,active=()=>request===visit&&current();
    status(shopText('receiptLoading'));
    stop=watchMediaReceipt(uid,session,(state='paid')=>{
      if(!active())return;
      if(state==='cardAuthorizationDeclined'||state==='saleUnavailable'){
        pause();receipt=undefined;
        const key=state==='saleUnavailable'?'mediaTariff.saleUnavailable':'campaignShop.cardAuthorizationDeclined';
        status(accountLabels[key]||accountLabels['campaign.unavailable']);
        return;
      }
      if(refunds.has(state)){
        status(accountLabels['creatorAd.'+state]);
        if(state!=='refundPending'){pause();receipt=undefined;}
        return;
      }
      pause();receipt=undefined;
      q.delete('media_session');q.delete('order');history.replaceState(null,'',location.pathname+'?'+q);
      status(shopText('receiptSuccess'));
      el('status').append(document.createTextNode(' '),actionLink(shopText('openMoments'),'/#/moments'));
    },()=>{
      if(!active())return;
      pause();status(shopText('receiptFailed'));
    });
  }
  receipt={pause,resume};
  resume();
}
const pauseInterviews=()=>document.querySelectorAll('.tip-questions audio').forEach(a=>a.pause());
document.addEventListener('visibilitychange',()=>{if(document.hidden)pauseInterviews();});
window.addEventListener('pagehide',event=>{
  saveVisibleCopy?.();
  el('content')?.querySelector?.('section')?.remember?.();
  pageActive=false;
  stopPublication?.();stopPublication=undefined;
  receipt?.pause();
  if(!event.persisted)receipt=undefined;
  pauseInterviews();
});

function productAnswerPermission(labels){
  const check=node('input'),label=node('label');check.type='checkbox';check.name='includeQuestions';
  label.append(check,document.createTextNode(labels['campaignShop.approveAnswers']));
  return {check,label};
}
function ownerRound(c,labels,refresh,button){
  const t=offerText(labels);
  const a=invitationDetails(c,labels),seat=c.seat;
  const answer=async(action,other={})=>{await call(action,{id:c.id,signature:c.signature,...other});await refresh();};
  const refund=ownerRefund(a,c,labels,refresh,button);
  if(c.status==='recruiting'&&seat.state==='invited'&&Date.now()<c.deadline&&!refund){
    const next=node('input');next.type='checkbox';next.name='nextRound';
    const l=node('label');l.append(next,document.createTextNode(t('nextRound')));
    const approval=t(c.paid?'paidConsent':'freeConsent'),qa=productAnswerPermission(labels);
    a.append(node('p',approval),qa.label,l,button(t('join'),()=>answer(c.positioned?'consentWithPlacements':'consent',{nextRound:next.checked,includeQuestions:qa.check.checked})),
      button(t('decline'),()=>window.confirm(t('declineConfirm'))&&answer('decline')));
  }else if(c.status==='recruiting'&&seat.state==='reserved'&&!refund){
    a.append(node('p',t('reservedUntil',{date:date(seat.until)})));
    if(Date.now()<seat.until)a.append(button(labels['creatorAd.pay'],async()=>checkout(await call('checkout',{id:c.id}))));
    else a.append(node('p',t('matching')));
  }else if(c.status==='recruiting'&&seat.state==='waiting'){
    a.append(node('p',t('waiting')),
      button(t('leave'),()=>window.confirm(t('leaveConfirm'))&&answer('decline')));
  }else if(seat.state==='pool'){
    a.append(node('p',seat.nextRound?t('waitNext'):t('full')));
    if(!seat.nextRound)a.append(button(t('optIn'),()=>answer('poolOptIn')));
    a.append(button(t('optOut'),()=>window.confirm(t('optOutConfirm'))&&answer('decline')));
  }else if(!refund){
    const state=seat.state==='paid'?(c.paid?'paid':'confirmed'):seat.state==='waiting'?'waitlist':seat.state;
    a.append(node('p',state==='expired'?labels['creatorAd.expired']:t(state)));
  }
  if(c.status==='recruiting'&&Date.now()<c.start)a.append(actionLink(t('preview'),'/promotion.html?campaign='+encodeURIComponent(c.id)),button(labels['campaignShop.checkStatus'],refresh));
  if(c.confirmedByMe&&['funded','submitted','published','finished'].includes(c.status)){
    if(Date.now()<c.end)a.append(actionLink(t('landing'),'/promotion.html?campaign='+encodeURIComponent(c.id)));
    a.append(button(t('report'),async()=>a.append(node('p',await campaignReport(c.id,c.paid,labels)))));
  }
  return a;
}

function accountLanguage(labels,locale){
  document.documentElement.lang=locale;document.documentElement.dir=landingDirection(locale);
  for(const key of ['imprint','terms','privacy']){
    const link=document.querySelector('.campaign-footer a[href="/#/legal-'+key+'"]');
    if(link)link.textContent=labels['campaignShop.'+key];
  }
  Object.assign(accountLabels,labels);el('signin').refreshLanguage?.();
}
async function render(user,sessionCurrent){
  if(!sessionCurrent())return;
  // Attribute a guest selection to the first confirmed account before any
  // dialog, request or locale load can be overtaken by another login.
  const storage=shop&&openCart(campaign,shopProject,user?.uid);
  if(shop&&accountDialog.open){
    // Let AuthScreen finish verification or registration before replacing its host.
    await new Promise(resolve=>accountDialog.addEventListener('close',resolve,{once:true}));
    if(!sessionCurrent()||!user&&!uid)return;
  }
  stopPublication?.();stopPublication=watchPublication=undefined;
  const run=++epoch;activePreviews?.close();syncActiveCart=undefined;
  const current=()=>run===epoch&&sessionCurrent();
  receipt?.pause();receipt=undefined;
  disposeOffers?.();disposeOffers=undefined;
  if(!user||(uid&&uid!==user.uid))clearOfferCopy();
  if(document.documentElement.classList.contains('owner-embedded')&&(!user||(uid&&uid!==user.uid))){
    window.parent?.hauauOfferStart?.finish();
    el('content').replaceChildren();
    if(uid)location.replace('about:blank');
    return;
  }
  if(uid&&uid!==user?.uid){
    el('content').replaceChildren();
    if(campaign){
      forgetLanding();
      sessionStorage.removeItem(cartStorage(campaign,shopProject,uid));
    }
    location.reload();return;
  }
  uid=user?.uid??null;
  const out=el('content');
  if(shop)accountEntry.hidden=!!uid;
  if(!shop)out.replaceChildren();
  if(buyerOrder){
    const locale=preferredLandingLanguage(sessionStorage.getItem('hauau.lastShopLocale')),labels=await landingCatalog(locale);
    labels.locale=locale;
    if(run!==epoch)return;
    accountLanguage(labels,locale);
    document.title=labels['campaignShop.purchasedFiles']+' · hauau';
    if(current())await downloadPage(user,q,current,labels);
    return;
  }
  if(campaign){
    out.restorePhotos?.(uid);
    try{
      const saved=supportedLandingLocale(localStorage.getItem('hauau.landingLanguage'));
      // Start the saved locale alongside the publication check. Keep the warm
      // view mounted until the replacement has the visitor's strings.
      const savedCatalog=saved&&landingCatalog(saved).catch(()=>null);
      const [p,labels]=await Promise.all([call('landing',{id:campaign,includeDraftSlots:true,knownPhotos:out.knownPhotos||{}}),landingCatalog('de')]);
      const locale=preferredLandingLanguage(p.page.language);
      const catalog=await (locale===saved?savedCatalog:landingCatalog(locale).catch(()=>null));
      if(!current())return;
      const initialLabels=catalog?{...catalog,locale}:out.retainedHeader?.locale===locale?out.retainedHeader.messages:null;
      Object.assign(accountLabels,labels,initialLabels);
      if(!uid)accountEntry.textContent=accountLabels['campaignShop.accountEntry'];
      if(!p.published||p.pageKind!=='creator')forgetLanding();
      if(p.upcoming){
        el('heading').textContent=p.page.title;document.title=p.page.title+' · hauau';
        accountLanguage(accountLabels,locale);
        out.replaceChildren(node('p',shopText('startsAt').replace('{date}',date(p.start))));
        window.setTimeout(()=>{if(current())render(user,sessionCurrent);},Math.min(2147483647,Math.max(1000,p.start-Date.now()+1000)));
      }else renderPage(p,labels,current,initialLabels,storage);
    }
    catch(e){if(current()){
      const interrupted=/^(functions\/)?(cancelled|unavailable|deadline-exceeded)$/.test(e.code)||e.name==='AbortError';
      if(interrupted&&out.retryLanding?.()){document.body.classList.add('campaign-view');return;}
      if(!interrupted){forgetLanding();out.replaceChildren();}
      document.body.classList.remove('campaign-view');
      if(e.details?.reason==='creator_deleted'&&!q.has('media_session')){location.replace('/');return;}
      const locale=preferredLandingLanguage();
      const labels=await landingCatalog(locale).catch(()=>landingCatalog('de').catch(()=>null));
      if(!current())return;
      if(labels)accountLanguage(labels,locale);
      document.title=el('heading').textContent=shopText('campaignUnavailable')||'hauau';
      out.replaceChildren(node('p',interrupted?shopText('loadFailed'):accountLabels['campaign.unavailable']||shopText('unavailable')));
    }}finally{
      if(current()){delete out.restorePhotos;delete out.knownPhotos;delete out.retryLanding;delete out.retainedHeader;out.removeAttribute('aria-busy');document.body.classList.remove('landing-start');}
    }
    if(current())paymentReturn(current);return;
  }
  if(!user){location.replace('/');return;}
  const messages=offerLabels.then(labels=>{
    if(current()){
      if(!labels){
        const retry=button('↻',()=>location.reload());
        window.parent?.hauauOfferStart?.finish({failed:true});
        out.replaceChildren(retry);return null;
      }
      accountLanguage(labels,document.documentElement.lang);
      el('heading').textContent=labels[sponsor?'offer.sponsoring':'campaign.offers'];
      document.title=el('heading').textContent+' · hauau';
      window.hauauOwnerShell.ready(labels);
      if(!offer&&!sponsor)out.prepend(ownerApplications(labels,user,current));
    }
    return labels;
  });
  let sponsorPayment,ownerReceipt;
  if(q.has('session_id')){
    const sessionId=q.get('session_id');
    const [result,labels]=await Promise.all([call('confirmReturn',{sessionId,...(sponsor&&{sponsor}),...(offer&&{offer})}),messages]);
    if(!current()||!labels)return;
    if(sponsor)sponsorPayment=result.state;
    else if(offer){
      if(result.sessionId!==sessionId||result.offerId!==offer){
        throw Error(labels['creatorAd.receiptUnavailable']);
      }
      if(result.state!=='paid'){
        const box=node('article');
        const title=result.duplicate?labels['creatorAd.extraPayment']:labels['creatorAd.payment'];
        box.append(node('h2',title+' · '+sessionId.slice(-8)),
          node('p',refunds.has(result.state)?labels['creatorAd.'+result.state]:
            labels['campaignShop.paymentReview']));
        if(result.state!=='refunded')box.append(button(labels['creatorAd.refresh'],()=>current()&&render(user,sessionCurrent)));
        ownerReceipt={box,result};out.append(box);
      }
    }
    // Keep an extra charge identifiable on reload even when the original
    // payment by this account still funds the booking.
    if(result.state==='paid'){
      q.delete('session_id');history.replaceState(null,'',location.pathname+'?'+q.toString());
      window.hauauOwnerShell?.locationChanged?.();
    }
  }
  if(sponsor){
    const [s,labels]=await Promise.all([call('sponsorDetails',{id:sponsor}),messages]);if(!current()||!labels)return;
    out.append(node('p',s.partner+' · '+shopText('adViews')+' '+s.limit+' · '+money(s.net)+' '+labels['creatorAd.netTax']));
    const state=sponsorPayment??s.paymentState;
    if(refunds.has(state)){
      out.append(node('p',labels['creatorAd.'+state]));
    }else if(s.status==='offered'){
      out.append(button(labels['offer.book'],async()=>{
        const order=await call('sponsorCheckout',{id:sponsor});
        if(!current())return;
        if(order.url)checkout(order);
        else await render(user,sessionCurrent);
      }));
    }else if(state==='paid'&&s.paymentState==='paid'&&['active','complete','paused'].includes(s.status)){
      out.append(node('p',shopText('booking')+' · '+(s.status==='complete'?labels['creatorAd.closed']:labels['timelineAd.'+s.status])+' · '+s.count+'/'+s.limit));
    }else out.append(node('p',labels['campaign.unavailable']));
    if(s.status==='paused'||state==='refundPending'||state==='unpaid'||state==='open'&&s.status!=='offered'){
      out.append(button(labels['creatorAd.refresh'],()=>current()&&render(user,sessionCurrent)));
    }
    return;
  }
  disposeOffers=observeInvitations(user,messages,out,run,ownerReceipt);
}

function offerCard(c,labels,refresh,button){
  if(c.seat)return ownerRound(c,labels,refresh,button);
  const t=offerText(labels);
  const a=node('article');a.append(node('h2',c.page.title),node('p',c.page.description),node('p',c.items.map(i=>i.owner+' · '+i.name).join(' / ')),
    node('p',offerDates(c,t)));
  if(c.status==='invited')a.append(actionLink(t('preview'),'/promotion.html?campaign='+encodeURIComponent(c.id)));
  if(c.paid)a.append(node('p',offerBudget(c,labels)),
    node('p',t('adBudgetTotal')+' · Meta (Facebook + Instagram) '+money(c.metaBudget)+' · TikTok '+money(c.tiktokBudget)+'.'),
    actionLink(labels['campaignShop.previewAgreed'],c.creative));
  if(ownerRefund(a,c,labels,refresh,button))return a;
  if(c.status==='invited'&&c.paid&&c.acceptedByMe&&!c.confirmedByMe&&Date.now()<c.deadline){
    a.append(node('p',t('pending')),
      button(labels['creatorAd.resume'],async()=>checkout(await call('checkout',{id:c.id}))));
  }else if(c.status==='invited'&&!c.confirmedByMe&&Date.now()<c.deadline){
    const l=node('label'),check=node('input');check.type='checkbox';check.name='release';l.append(check,document.createTextNode(t(c.paid?'releasePaid':'release')));a.append(l);
    const qa=productAnswerPermission(labels);a.append(qa.label);
    a.append(button(t(c.paid?'consentPay':'approve'),async()=>{
      if(!check.checked)throw Error(t('confirm'));
      const r=await call('consent',{id:c.id,signature:c.signature,includeQuestions:qa.check.checked});if(r.paid)checkout(await call('checkout',{id:c.id}));else await refresh();
    }));
  }else a.append(node('p',c.confirmedByMe?t(c.paid?'legacyPaid':'confirmed'):t(c.status)||labels['creatorAd.'+c.status]||labels['campaign.unavailable']));
  if(['funded','submitted','published','finished'].includes(c.status))
    a.append(actionLink(t('landing'),'/promotion.html?campaign='+encodeURIComponent(c.id)),
      button(t('report'),async()=>a.append(node('p',await campaignReport(c.id,c.paid,labels)))));
  return a;
}

function observeInvitations(user,messages,out,run,ownerReceipt){
  const frame=window.frameElement;
  const error=node('div'),connection=node('div');
  const empty=node('p');empty.dataset.offersEmpty='';
  const start=window.parent?.hauauOfferStart;
  if(start?.valid()&&start.saved.empty){
    empty.textContent=start.saved.labels['offer.empty'];out.append(empty);
  }
  const db=firestore.getFirestore(),copy=offerCopy(db.app?.options.projectId,user,offer);
  const cards=new Map();
  let rows=[],nextChange=Infinity,timer,pending=false,loading=false,closed=false;
  let signal=copy.signal,snapshotRun=0,requested=false,labels={};
  out.append(error,connection);
  function current(){return !closed&&run===epoch&&uid===user.uid;}
  function visible(){return !document.hidden&&frame?.getAttribute('data-hauau-owner-active')!=='false';}

  function draw(){
    clearTimeout(timer);timer=undefined;nextChange=Infinity;
    const now=Date.now();
    const remaining=new Set(cards.keys());
    for(const c of rows){
      const times=[c.deadline,c.start,c.end,c.seat?.until].filter(t=>t>now);
      for(const time of times)nextChange=Math.min(nextChange,time);
      const version=JSON.stringify([c,times]);
      remaining.delete(c.id);
      const entry=cards.get(c.id)||{busy:false};
      if(entry.version===version)continue;
      const actionButton=(label,action)=>button(label,async control=>{
        if(entry.busy)return;
        entry.busy=true;entry.card.inert=true;
        try{await action(control);}finally{entry.busy=false;entry.card.inert=false;}
      });
      const card=offerCard(c,labels,invalidate,actionButton);
      card.inert=entry.busy;
      if(entry.card){
        let focus;
        for(const input of card.querySelectorAll('input[name]')){
          const prior=entry.card.querySelector('input[name="'+input.name+'"]');
          if(!prior)continue;
          // Approval belongs to the signed terms. A next-round preference
          // remains the owner's choice throughout this invitation.
          if(entry.signature===c.signature||input.name==='nextRound')input.checked=prior.checked;
          if(document.activeElement===prior)focus=input;
        }
        entry.card.replaceWith(card);focus?.focus({preventScroll:true});
      }
      Object.assign(entry,{card,version,signature:c.signature});cards.set(c.id,entry);
    }
    for(const id of remaining){cards.get(id).card.remove();cards.delete(id);}
    if(rows.length)empty.remove();else{empty.textContent=labels['offer.empty'];out.insertBefore(empty,error);}
    // Match the authorized response order without detaching unchanged controls.
    let next=error;
    for(let index=rows.length-1;index>=0;index--){
      const card=cards.get(rows[index].id).card;
      if(card.nextElementSibling!==next)out.insertBefore(card,next);
      next=card;
    }
    if(visible()&&Number.isFinite(nextChange)){
      timer=setTimeout(()=>{timer=undefined;resume();},Math.min(2147483647,Math.max(1,nextChange-now)));
    }
  }

  async function update(){
    if(loading||!pending||!current()||!visible())return;
    loading=true;
    try{
      while(pending&&current()&&visible()){
        pending=false;
        requested=true;
        await copy.ready;
        if(!current())return;
        if(!visible()){pending=true;return;}
        const [result,strings]=await Promise.all([call('invitations',copy.request()),messages]);
        if(!current()||!strings)return;
        if(pending)continue;
        labels=strings;
        rows=copy.accept(result.items.filter(c=>!offer||c.id===offer),signal);
        if(ownerReceipt&&!ownerReceipt.result.duplicate){
          // Once a live card has the original refund state it supersedes
          // the initial receipt. A duplicate stays a separate transaction.
          ownerReceipt.box.hidden=refunds.has(ownerReceipt.result.state)&&
            rows.some(c=>c.id===ownerReceipt.result.offerId&&refunds.has(c.paymentState));
        }
        error.replaceChildren();draw();
      }
    }catch(e){
      labels=await messages;
      if(current()&&labels){
        if(['functions/permission-denied','functions/unauthenticated'].includes(e.code)){
          rows=copy.accept([],null);draw();empty.remove();
        }
        empty.remove();
        error.replaceChildren(node('p',campaignError(e,labels)),button(labels['offer.retry'],invalidate));
      }
    }finally{loading=false;}
    // A newer inbox event can arrive while a failed request is in flight.
    if(pending)return update();
  }
  function invalidate(){pending=true;return update();}
  function resume(){
    if(!current()||!visible())return;
    if(nextChange<=Date.now()){draw();pending=true;}
    else if(Number.isFinite(nextChange)&&!timer)draw();
    return update();
  }
  frame?.addEventListener('hauau-owner-active',resume);
  document.addEventListener('visibilitychange',resume);
  // Private inbox signals cover campaign and legacy consent changes.
  // The callable supplies the authorized offer details for each paint.
  const path=['users',user.uid,'campaignInvitations'];
  const inbox=offer?firestore.doc(db,...path,offer):firestore.collection(db,...path);
  let unsubscribe;
  function subscribe(){
    unsubscribe?.();
    connection.replaceChildren();
    unsubscribe=firestore.onSnapshot(inbox,{includeMetadataChanges:true},async snapshot=>{
      if(copy.signal&&snapshot?.metadata?.fromCache)return;
      const turn=++snapshotRun;
      const revision=await inboxVersion(snapshot).catch(()=>null);
      if(!current()||turn!==snapshotRun||(revision&&revision===signal))return;
      signal=revision;invalidate();
    },async()=>{
      const messagesReady=await messages;
      if(!current()||!messagesReady)return;
      // Older rules may allow the callable but deny the optional inbox listener.
      connection.replaceChildren(node('p',messagesReady['offer.connected']),button(messagesReady['offer.retry'],subscribe));
      if(!requested)invalidate();
    });
  }
  subscribe();
  // On a warm reload, check canonical membership in parallel with reconnecting
  // the inbox. Its initial, unchanged snapshot needs no second callable.
  if(signal)invalidate();
  function dispose(){
    if(closed)return;
    closed=true;unsubscribe?.();clearTimeout(timer);
    frame?.removeEventListener('hauau-owner-active',resume);
    document.removeEventListener('visibilitychange',resume);
  }
  return dispose;
}
if(shop)watchLogin(render,{registration:true});
else login(render,{labels:accountLabels,registration:buyerOrder,allowSignOut:false});
