import {call,invoke,el,node,button,login,money,actionLink,status,copyLink,campaignReport,watchMediaReceipt} from './promotion-client.js';
import * as firestore from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import {landingLanguage,landingCatalog,landingDirection,preferredLandingLanguage} from './campaign-language.js';
import {curationLabels} from './campaign-media-view.js';
import {renderEdition} from './campaign-templates.js';
import {invitationDetails,invitationApproval} from './campaign-invitation-view.js';
import {ownerApplications} from './campaign-applications.js';
import {campaignCart,restoreCartSelection} from './campaign-cart.js';
import {bindLandingMedia,landingMedia,campaignPreviews,quoteCart} from './campaign-storefront.js';
import {downloadPage} from './campaign-downloads.js';
import {clearOfferCopy,inboxVersion,offerCopy} from './campaign-offer-cache.js';
bindLandingMedia();
const q=new URLSearchParams(location.search),campaign=q.get('campaign'),offer=q.get('offer'),sponsor=q.get('sponsor');
const buyerOrder=q.has('basket')||q.has('order')||q.has('purchases');
const offerLabels=!campaign&&!sponsor&&!buyerOrder?curationLabels():null;
let uid,epoch=0,disposeOffers;const accountLabels={};
const shop = campaign && !buyerOrder;
const accountDialog = el('campaignAccount');
let accountEntry;
if (shop) {
  accountEntry = el('campaignAccountEntry');
  accountEntry.onclick = () => openAccount();
  accountDialog.append(el('account'), el('signin'));
  el('campaignAccountClose').onclick = () => accountDialog.close();
  accountDialog.addEventListener('close', () => {
    if (!accountDialog.open) el('content').after(el('status'));
  });
  curationLabels().then(labels => {
    accountEntry.textContent = labels['campaignShop.accountEntry'] || accountEntry.textContent;
    el('campaignAccountClose').textContent = labels['campaignAdmin.files.closePreview'] || el('campaignAccountClose').textContent;
  });
}
function openAccount() {
  accountDialog.append(el('status'));
  accountDialog.showModal();
  if (!uid) el('signin').email.focus();
}

const date=n=>new Date(n).toLocaleString('de-DE');
function checkout(r){if(r.url){const url=new URL(r.url);if(url.protocol!=='https:')throw Error('Ungültiger Checkout.');window.top.location.href=url.href;}else status('Zahlungsstatus: '+r.state);}
let receipt,pageActive=true,activePreviews,syncActiveCart;
window.addEventListener('pageshow',event=>{
  if(!event.persisted)return;
  pageActive=true;
  receipt?.resume();
  syncActiveCart?.();
});
function renderPage(p,baseLabels,current){
  const language=landingLanguage(baseLabels,(language,texts)=>call('landingTranslation',{id:p.id,language,texts}),{defaultLanguage:p.page.language});
  const labels=language.labels;
  document.body.classList.add('campaign-view');document.title=p.page.title+' · hauau';
  const container=el('content');el('heading').textContent=p.page.title;
  const storage='hauau.cart.'+p.id;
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
  const basket=campaignCart({labels,selected:new Set(savedSelection()),onChange:ids=>sessionStorage.setItem(storage,JSON.stringify([...ids])),
    quote:items=>quoteCart(items,p.id,uid||null,labels,false,current),
    checkout:()=>current()&&location.assign('/kasse.html?campaign='+encodeURIComponent(p.id))});
  syncActiveCart=()=>{
    basket.selected.clear();
    for(const id of savedSelection())basket.selected.add(id);
    basket.draw();
  };
  const previews=campaignPreviews(p.id);activePreviews=previews;
  const account=uid?null:button('',()=>openAccount());
  const share=button('',()=>copyLink(location.pathname+'?campaign='+encodeURIComponent(p.id),labels['campaignShop.linkCopied']));
  const edition=renderEdition(p.page,p.items,{
    labels,language,pageKind:p.pageKind,creatorName:p.creatorName,initialSlot:promoted??Number(sessionStorage.getItem(slotKey)),account,answerAudio:(item,answer)=>call('campaignAnswerAudio',{id:p.id,item:{avatarId:item.avatarId,mediaType:item.mediaType,documentId:item.documentId,mediaId:item.mediaId},answerId:answer.id,revision:answer.revision}),
    preview:!p.published,places:p.seatLimit??4,share,
    actions:({card,sleeve,body,item,index,paintArtwork,tab})=>{
      tab.addEventListener('click',()=>sessionStorage.setItem(slotKey,String(index)));
      const cover=landingMedia(item,previews,sleeve,labels);previews.observe(tab,item,sleeve,paintArtwork);
      card.append(cover);
      if(uid&&p.published)cover.addEventListener('click',()=>call('productView',{id:p.id,index}).catch(()=>{}),{once:true});
      if(p.published)basket.action({body,item,index,tab},!item.bundleOnly&&(item.cents===0||item.sellerReady));
    }
  });
  if(p.published)basket.mount(edition);container.replaceChildren(edition);
  language.mount(edition,()=>{
    const t=k=>labels['campaignShop.'+k];
    if(account)account.textContent=accountEntry.textContent=t('accountEntry');
    share.textContent=t('share');
    document.documentElement.lang=edition.lang;document.documentElement.dir=edition.dir;
    const pageTitle=language.text(p.page.title);if(pageTitle)document.title=pageTitle+' · hauau';
    sessionStorage.setItem('hauau.lastShopLocale',edition.lang);
    for(const dialog of [accountDialog,el('landingMedia')]){dialog.lang=edition.lang;dialog.dir=edition.dir;}
    el('campaignAccountClose').textContent=el('landingMediaClose').textContent=t('close');
    Object.assign(accountLabels,labels);el('signin').refreshLanguage?.();
    edition.refreshLanguage();basket.draw();
  });
}
function paymentReturn(current){
  const session=q.get('media_session');
  if(q.has('cancelled'))status('Kartenzahlung abgebrochen.');
  if(!session||!/^cs_[a-zA-Z0-9_]{1,240}$/.test(session))return;
  if(!uid){status('Bitte melde dich an, um deinen Kaufbeleg zu sehen.');return;}
  let stop,visit=0;
  function pause(){
    ++visit;
    stop?.();stop=undefined;
  }
  function resume(){
    if(!pageActive||stop||!current()||q.get('media_session')!==session)return;
    const request=++visit,active=()=>request===visit&&current();
    status('Zahlungsbestätigung wird abgerufen …');
    stop=watchMediaReceipt(uid,session,()=>{
      if(!active())return;
      pause();receipt=undefined;
      q.delete('media_session');history.replaceState(null,'',location.pathname+'?'+q);
      status('Zahlung bestätigt. Das Medium findest du unter „Meine Momente“.');
      el('status').append(document.createTextNode(' '),actionLink('Meine Momente öffnen','/#/moments'));
    },()=>{
      if(!active())return;
      pause();status('Der Beleg konnte nicht geladen werden. Deine Käufe findest du unter „Meine Momente“.');
    });
  }
  receipt={pause,resume};
  resume();
}
const pauseInterviews=()=>document.querySelectorAll('.tip-questions audio').forEach(a=>a.pause());
document.addEventListener('visibilitychange',()=>{if(document.hidden)pauseInterviews();});
window.addEventListener('pagehide',event=>{
  pageActive=false;
  receipt?.pause();
  if(!event.persisted)receipt=undefined;
  pauseInterviews();
});

const seatLabels={invited:'Einladung offen',waiting:'Warteliste',reserved:'Reserviert',paid:'Bestätigt',expired:'Reservierung abgelaufen',declined:'Abgelehnt',pool:'Für spätere Runden gemerkt'};
function productAnswerPermission(labels){
  const check=node('input'),label=node('label');check.type='checkbox';check.name='includeQuestions';
  label.append(check,document.createTextNode(labels['campaignShop.approveAnswers']||'Die FAQs der ausgewählten Dateien mit den vorhandenen Aufnahmen auf dieser Kampagnenseite veröffentlichen.'));
  return {check,label};
}
function ownerRound(c,labels,refresh,button){
  const t=k=>labels['campaignAdmin.files.'+k];
  const a=invitationDetails(c,t),seat=c.seat;
  const answer=async(action,other={})=>{await call(action,{id:c.id,signature:c.signature,...other});await refresh();};
  if(c.status==='recruiting'&&seat.state==='invited'&&Date.now()<c.deadline){
    const next=node('input');next.type='checkbox';next.name='nextRound';
    const l=node('label');l.append(next,document.createTextNode('Wenn diese Runde voll ist, möchte ich eine Einladung mit neuem Termin für die nächste passende Runde erhalten.'));
    const approval=invitationApproval(c,t),qa=productAnswerPermission(labels);
    a.append(node('p',approval),qa.label,l,button('Teilnehmen',()=>answer(c.positioned?'consentWithPlacements':'consent',{nextRound:next.checked,includeQuestions:qa.check.checked})),
      button('Ablehnen',()=>window.confirm('Diese Kampagneneinladung ablehnen?')&&answer('decline')));
  }else if(c.status==='recruiting'&&seat.state==='reserved'){
    a.append(node('p',(c.positioned?(t('reservedUntil')||'Deine Reservierung gilt bis '):'Dein Platz ist reserviert bis ')+date(seat.until)+'.'));
    if(Date.now()<seat.until)a.append(button('Zur Zahlung',async()=>checkout(await call('checkout',{id:c.id}))));
    else a.append(node('p','Die Reservierung und ein möglicher Zahlungseingang werden abgeglichen.'));
  }else if(c.status==='recruiting'&&seat.state==='waiting'){
    a.append(node('p','Du stehst auf der Warteliste. Wird ein Platz frei, erhältst du automatisch eine Nachricht.'),
      button('Warteliste verlassen',()=>window.confirm('Den Wartelistenplatz freigeben?')&&answer('decline')));
  }else if(seat.state==='pool'){
    a.append(node('p',seat.nextRound?'Du möchtest für eine weitere Runde eingeladen werden. Für jeden neuen Termin entscheidest du erneut.':'Für diese Runde ist kein Platz mehr frei.'));
    if(!seat.nextRound)a.append(button('Für die nächste Runde vormerken',()=>answer('poolOptIn')));
    a.append(button('Keine weitere Einladung zu dieser Auswahl',()=>window.confirm('Diese Vormerkung beenden?')&&answer('decline')));
  }else if(['closed','expired'].includes(c.status)&&seat.state==='paid'&&c.paid){
    a.append(node('p','Die Werbekampagne ist abgelaufen. Für bezahlte Plätze wird die Erstattung über Stripe abgewickelt.'));
  }else a.append(node('p',seat.state==='paid'?(c.positioned?(c.paid?(t('offerPaid')||'Deine Teilnahme ist bezahlt.'):(t('offerConfirmed')||'Deine Teilnahme ist bestätigt.')):(c.paid?'Dein Platz ist bezahlt.':'Dein Platz ist bestätigt.')):(seatLabels[seat.state]??seat.state)));
  if(c.status==='recruiting'&&Date.now()<c.start)a.append(actionLink(c.positioned?(t('previewOffer')||'Stilvorschau öffnen'):'Stilvorschau mit deinem Medium','/promotion.html?campaign='+encodeURIComponent(c.id)),button('Status prüfen',refresh));
  if(c.confirmedByMe&&['funded','submitted','published','finished'].includes(c.status)){
    if(Date.now()<c.end)a.append(actionLink('Gemeinsamer Onepager','/promotion.html?campaign='+encodeURIComponent(c.id)));
    a.append(button('Meine Kampagnenauswertung',async()=>a.append(node('p',await campaignReport(c.id,c.paid)))));
  }
  return a;
}

async function render(user,sessionCurrent){
  const run=++epoch;activePreviews?.close();syncActiveCart=undefined;
  const current=()=>run===epoch&&sessionCurrent();
  receipt?.pause();receipt=undefined;
  disposeOffers?.();disposeOffers=undefined;
  if(!user||(uid&&uid!==user.uid))clearOfferCopy();
  if(document.documentElement.classList.contains('owner-embedded')&&(!user||(uid&&uid!==user.uid))){
    el('content').replaceChildren();
    if(uid)location.replace('about:blank');
    return;
  }
  if(uid&&uid!==user?.uid){location.reload();return;}
  uid=user?.uid??null;
  if (shop) {
    accountEntry.hidden=!!uid;
    if (uid && accountDialog.open) accountDialog.close();
    const label = await curationLabels();
    if (run !== epoch) return;
    if(!uid)accountEntry.textContent=label['campaignShop.accountEntry']||'Anmelden / Registrieren';
    el('campaignAccountTitle').textContent = user?.email || 'hauau';
  }
  const out=el('content');out.replaceChildren();
  if(buyerOrder){
    const locale=preferredLandingLanguage(sessionStorage.getItem('hauau.lastShopLocale')),labels=await landingCatalog(locale);
    labels.locale=locale;
    if(run!==epoch)return;
    document.documentElement.lang=locale;document.documentElement.dir=landingDirection(locale);
    document.title=labels['campaignShop.purchasedFiles']+' · hauau';
    for(const key of ['imprint','terms','privacy']){
      const link=document.querySelector('.campaign-footer a[href="/#/legal-'+key+'"]');
      if(link)link.textContent=labels['campaignShop.'+key];
    }
    Object.assign(accountLabels,labels);el('signin').refreshLanguage?.();
    if(current())await downloadPage(user,q,current,labels);
    return;
  }
  if(campaign){
    try{
      const p=await call('landing',{id:campaign,includeDraftSlots:true});
      if(run!==epoch)return;
      if(p.upcoming){
        el('heading').textContent=p.page.title;document.title=p.page.title+' · hauau';
        out.replaceChildren(node('p','Die Kampagne startet am '+date(p.start)+'. Ab dann findest du die Medien hier.'));
        window.setTimeout(()=>{if(current())render(user,sessionCurrent);},Math.min(2147483647,Math.max(1000,p.start-Date.now()+1000)));
      }else {const labels=await curationLabels();if(current())renderPage(p,labels,current);}
    }
    catch(e){if(run===epoch){el('heading').textContent='Kampagne nicht verfügbar';out.append(node('p',e.message));}}
    if(current())paymentReturn(current);return;
  }
  if(!user){location.replace('/');return;}
  const messages=(offerLabels||curationLabels()).then(labels=>{
    if(run===epoch){
      window.hauauOwnerShell.ready(labels);
      if(!offer&&!sponsor)out.prepend(ownerApplications(labels));
    }
    return labels;
  });
  if(q.has('session_id')){
    const result=await call('confirmReturn',{sessionId:q.get('session_id')});
    if(run!==epoch)return;
    if(result.state==='paid'){
      q.delete('session_id');history.replaceState(null,'',location.pathname+'?'+q.toString());
      window.hauauOwnerShell?.locationChanged?.();
    }
  }
  if(sponsor){
    const s=await call('sponsorDetails',{id:sponsor});if(run!==epoch)return;
    el('heading').textContent='Chat-Sponsoring';out.append(node('p',s.partner+' · '+s.limit+' sichtbare Einblendungen für '+money(s.net)+' netto zzgl. anfallender Umsatzsteuer.'));
    if(s.status==='offered')out.append(button('Verbindlich buchen und bezahlen',async()=>checkout(await call('sponsorCheckout',{id:sponsor}))));
    else out.append(node('p','Buchungsstatus: '+s.status+' · '+s.count+'/'+s.limit));return;
  }
  disposeOffers=observeInvitations(user,messages,out,run);
}

function offerCard(c,labels,refresh,button){
  if(c.seat)return ownerRound(c,labels,refresh,button);
  const a=node('article');a.append(node('h2',c.page.title),node('p',c.page.description),node('p',c.items.map(i=>i.owner+' · '+i.name).join(' / ')),
    node('p','Freigabe bis '+date(c.deadline)+' · Laufzeit '+date(c.start)+' – '+date(c.end)));
  if(c.status==='invited')a.append(actionLink('Landingpage vor der Freigabe ansehen','/promotion.html?campaign='+encodeURIComponent(c.id)));
  if(c.paid)a.append(node('p','Dein Werbebudget '+money(c.ownerBudget)+' + Kampagnengebühr '+money(c.ownerFee)+' = '+money(c.net)+' netto zzgl. anfallender Umsatzsteuer.'),
    node('p','Gemeinsames Werbebudget: Meta (Facebook und Instagram) '+money(c.metaBudget)+' · TikTok '+money(c.tiktokBudget)+'.'),
    actionLink('Vereinbarte Anzeigenvorschau',c.creative));
  if(c.status==='invited'&&c.paid&&c.acceptedByMe&&!c.confirmedByMe&&Date.now()<c.deadline){
    a.append(node('p','Deine Freigabe liegt vor. Die Zahlung ist noch offen.'),
      button('Zahlung fortsetzen',async()=>checkout(await call('checkout',{id:c.id}))));
  }else if(c.status==='invited'&&!c.confirmedByMe&&Date.now()<c.deadline){
    const l=node('label'),check=node('input');check.type='checkbox';check.name='release';l.append(check,document.createTextNode('Ich gebe die aufgeführten eigenen Medien für diese Landingpage'+(c.paid?' und die gezeigte Werbung auf Meta und TikTok':'')+' zu den angegebenen Konditionen frei.'));a.append(l);
    const qa=productAnswerPermission(labels);a.append(qa.label);
    a.append(button(c.paid?'Zustimmen und zur Zahlung':'Freigeben',async()=>{
      if(!check.checked)throw Error('Bitte die Freigabe bestätigen.');
      const r=await call('consent',{id:c.id,signature:c.signature,includeQuestions:qa.check.checked});if(r.paid)checkout(await call('checkout',{id:c.id}));else await refresh();
    }));
  }else a.append(node('p',c.confirmedByMe?(c.paid?'Dein Werbeplatz ist bezahlt.':'Dein Beitrag ist bestätigt.'):'Status: '+c.status));
  if(['funded','submitted','published','finished'].includes(c.status))
    a.append(actionLink('Gemeinsame Landingpage','/promotion.html?campaign='+encodeURIComponent(c.id)),
      button('Meine Kampagnenauswertung',async()=>a.append(node('p',await campaignReport(c.id,c.paid)))));
  return a;
}

function observeInvitations(user,messages,out,run){
  const frame=window.frameElement;
  const error=node('div'),connection=node('div');
  const empty=node('p','Für dieses Konto liegen keine Kampagnenangebote vor.');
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
    if(rows.length)empty.remove();else out.insertBefore(empty,error);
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
        if(!current())return;
        if(pending)continue;
        labels=strings;
        rows=copy.accept(result.items.filter(c=>!offer||c.id===offer),signal);
        error.replaceChildren();draw();
      }
    }catch(e){
      if(current()){
        if(['functions/permission-denied','functions/unauthenticated'].includes(e.code)){
          rows=copy.accept([],null);draw();empty.remove();
        }
        error.replaceChildren(node('p',e.message),button(labels['campaignShop.retryTranslation']||'Erneut versuchen',invalidate));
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
    },()=>{
      if(!current())return;
      // Older rules may allow the callable but deny the optional inbox listener.
      connection.replaceChildren(node('p',labels['auth.errorNetworkFailed']||'Automatische Aktualisierung unterbrochen.'),button(labels['campaignShop.retryTranslation']||'Erneut versuchen',subscribe));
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
const buyerEntry=!!shop||buyerOrder;
login(render,{labels:buyerEntry?accountLabels:null,registration:buyerEntry,allowSignOut:false});
