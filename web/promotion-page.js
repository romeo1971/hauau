import {call,invoke,el,node,button,login,money,actionLink,status,copyLink,campaignReport,watchMediaReceipt} from './promotion-client.js';
import {landingLanguage,landingCatalog,landingDirection,preferredLandingLanguage} from './campaign-language.js';
import {curationLabels} from './campaign-media-view.js';
import {renderEdition} from './campaign-templates.js';
import {invitationDetails,invitationApproval} from './campaign-invitation-view.js';
import {ownerApplications} from './campaign-applications.js';
import {campaignCart,restoreCartSelection} from './campaign-cart.js';
import {bindLandingMedia,landingMedia,campaignPreviews} from './campaign-storefront.js';
import {downloadPage} from './campaign-downloads.js';
bindLandingMedia();
const q=new URLSearchParams(location.search),campaign=q.get('campaign'),offer=q.get('offer'),sponsor=q.get('sponsor');
let uid,epoch=0;const accountLabels={};
const shop = campaign && !q.has('order') && !q.has('purchases');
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
function checkout(r){if(r.url){const url=new URL(r.url);if(url.protocol!=='https:')throw Error('Ungültiger Checkout.');location.assign(url.href);}else status('Zahlungsstatus: '+r.state);}
let stopReceipt,activePreviews,syncActiveCart;
window.addEventListener('pageshow',event=>{if(event.persisted)syncActiveCart?.();});
function renderPage(p,baseLabels){
  const language=landingLanguage(baseLabels,(language,texts)=>call('landingTranslation',{id:p.id,language,texts}),{defaultLanguage:p.page.language});
  const labels=language.labels;
  document.body.classList.add('campaign-view');document.title=p.page.title+' · Hauau';
  const container=el('content');el('heading').textContent=p.page.title;
  const storage='hauau.cart.'+p.id;
  const slotKey='hauau.landing.slot.'+p.id;
  function savedSelection(){
    try{
      const stored=sessionStorage.getItem(storage);
      const selection=restoreCartSelection(JSON.parse(stored||'[]'),p.items);
      if(stored&&stored!==JSON.stringify(selection))sessionStorage.setItem(storage,JSON.stringify(selection));
      return selection;
    }catch{return [];}
  }
  const basket=campaignCart({labels,selected:new Set(savedSelection()),onChange:ids=>sessionStorage.setItem(storage,JSON.stringify([...ids])),
    checkout:()=>location.assign('/kasse.html?campaign='+encodeURIComponent(p.id))});
  syncActiveCart=()=>{
    basket.selected.clear();
    for(const id of savedSelection())basket.selected.add(id);
    basket.draw();
  };
  const previews=campaignPreviews(p.id);activePreviews=previews;
  const account=uid?null:button('',()=>openAccount());
  const share=button('',()=>copyLink(location.pathname+'?campaign='+encodeURIComponent(p.id),labels['campaignShop.linkCopied']));
  const edition=renderEdition(p.page,p.items,{
    labels,language,pageKind:p.pageKind,creatorName:p.creatorName,initialSlot:Number(sessionStorage.getItem(slotKey)),account,answerAudio:(item,answer)=>call('campaignAnswerAudio',{id:p.id,item:{avatarId:item.avatarId,mediaType:item.mediaType,documentId:item.documentId,mediaId:item.mediaId},answerId:answer.id,revision:answer.revision}),
    preview:!p.published,places:p.seatLimit??4,share,
    actions:({card,sleeve,body,item,index,paintArtwork,tab})=>{
      tab.addEventListener('click',()=>sessionStorage.setItem(slotKey,String(index)));
      const cover=landingMedia(item,previews,sleeve,labels);previews.observe(tab,item,sleeve,paintArtwork);
      card.append(cover);
      if(uid&&p.published)cover.addEventListener('click',()=>call('productView',{id:p.id,index}).catch(()=>{}),{once:true});
      if(p.published)basket.action({body,item,index,tab},item.cents===0||item.sellerReady);
    }
  });
  if(p.published)basket.mount(edition);container.replaceChildren(edition);
  language.mount(edition,()=>{
    const t=k=>labels['campaignShop.'+k];
    if(account)account.textContent=accountEntry.textContent=t('accountEntry');
    share.textContent=t('share');
    document.documentElement.lang=edition.lang;document.documentElement.dir=edition.dir;
    const pageTitle=language.text(p.page.title);if(pageTitle)document.title=pageTitle+' · Hauau';
    sessionStorage.setItem('hauau.lastShopLocale',edition.lang);
    for(const dialog of [accountDialog,el('landingMedia')]){dialog.lang=edition.lang;dialog.dir=edition.dir;}
    el('campaignAccountClose').textContent=el('landingMediaClose').textContent=t('close');
    Object.assign(accountLabels,labels);el('signin').refreshLanguage?.();
    edition.refreshLanguage();basket.draw();
  });
}
function paymentReturn(){
  const session=q.get('media_session');
  if(q.has('cancelled'))status('Kartenzahlung abgebrochen.');
  if(!session||!/^cs_[a-zA-Z0-9_]{1,240}$/.test(session))return;
  if(!uid){status('Bitte melde dich an, um deinen Kaufbeleg zu sehen.');return;}
  status('Zahlungsbestätigung wird abgerufen …');
  stopReceipt=watchMediaReceipt(uid,session,()=>{
    stopReceipt?.();q.delete('media_session');history.replaceState(null,'',location.pathname+'?'+q);
    status('Zahlung bestätigt. Das Medium findest du unter „Meine Momente“.');
    el('status').append(document.createTextNode(' '),actionLink('Meine Momente öffnen','/#/moments'));
  },()=>status('Der Beleg konnte nicht geladen werden. Deine Käufe findest du unter „Meine Momente“.'));
}
const pauseInterviews=()=>document.querySelectorAll('.tip-questions audio').forEach(a=>a.pause());
document.addEventListener('visibilitychange',()=>{if(document.hidden)pauseInterviews();});
window.addEventListener('pagehide',()=>{pauseInterviews();stopReceipt?.();});

const seatLabels={invited:'Einladung offen',waiting:'Warteliste',reserved:'Reserviert',paid:'Bestätigt',expired:'Reservierung abgelaufen',declined:'Abgelehnt',pool:'Für spätere Runden gemerkt'};
function productAnswerPermission(labels){
  const check=node('input'),label=node('label');check.type='checkbox';
  label.append(check,document.createTextNode(labels['campaignShop.approveAnswers']||'Bis zu fünf meiner aktuellen Produkt- und Profilantworten mit vorhandenen Sprachaufnahmen auf dieser Kampagnenseite veröffentlichen.'));
  return {check,label};
}
function ownerRound(c,user,labels){
  const t=k=>labels['campaignAdmin.files.'+k];
  const a=invitationDetails(c,t),seat=c.seat;
  const answer=async(action,other={})=>{await call(action,{id:c.id,signature:c.signature,...other});await render(user);};
  if(c.status==='recruiting'&&seat.state==='invited'&&Date.now()<c.deadline){
    const next=node('input');next.type='checkbox';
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
  if(c.status==='recruiting'&&Date.now()<c.start)a.append(actionLink(c.positioned?(t('previewOffer')||'Stilvorschau öffnen'):'Stilvorschau mit deinem Medium','/promotion.html?campaign='+encodeURIComponent(c.id)),button('Status prüfen',()=>render(user)));
  if(c.confirmedByMe&&['funded','submitted','published','finished'].includes(c.status)){
    if(Date.now()<c.end)a.append(actionLink('Gemeinsamer Onepager','/promotion.html?campaign='+encodeURIComponent(c.id)));
    a.append(button('Meine Kampagnenauswertung',async()=>a.append(node('p',await campaignReport(c.id,c.paid)))));
  }
  return a;
}

async function render(user){
  const run=++epoch;activePreviews?.close();syncActiveCart=undefined;
  if(uid&&uid!==user?.uid){location.reload();return;}
  uid=user?.uid??null;
  if (shop) {
    accountEntry.hidden=!!uid;
    if (uid && accountDialog.open) accountDialog.close();
    const label = await curationLabels();
    if (run !== epoch) return;
    if(!uid)accountEntry.textContent=label['campaignShop.accountEntry']||'Anmelden / Registrieren';
    el('campaignAccountTitle').textContent = user?.email || 'Hauau';
  }
  const out=el('content');out.replaceChildren();
  if(q.has('order')||q.has('purchases')){
    const locale=preferredLandingLanguage(sessionStorage.getItem('hauau.lastShopLocale')),labels=await landingCatalog(locale);
    labels.locale=locale;
    if(run!==epoch)return;
    document.documentElement.lang=locale;document.documentElement.dir=landingDirection(locale);
    document.title=labels['campaignShop.purchasedFiles']+' · Hauau';
    for(const key of ['imprint','terms','privacy']){
      const link=document.querySelector('.campaign-footer a[href="/#/legal-'+key+'"]');
      if(link)link.textContent=labels['campaignShop.'+key];
    }
    Object.assign(accountLabels,labels);el('signin').refreshLanguage?.();
    await downloadPage(user,q,()=>epoch===run,labels);return;
  }
  if(campaign){
    stopReceipt?.();
    try{
      const p=await call('landing',{id:campaign,includeDraftSlots:true});
      if(run!==epoch)return;
      if(p.upcoming){
        el('heading').textContent=p.page.title;document.title=p.page.title+' · Hauau';
        out.replaceChildren(node('p','Die Kampagne startet am '+date(p.start)+'. Ab dann findest du die Medien hier.'));
        window.setTimeout(()=>{if(run===epoch)render(user);},Math.min(2147483647,Math.max(1000,p.start-Date.now()+1000)));
      }else {const labels=await curationLabels();if(run===epoch)renderPage(p,labels);}
    }
    catch(e){if(run===epoch){el('heading').textContent='Kampagne nicht verfügbar';out.append(node('p',e.message));}}
    if(run===epoch)paymentReturn();return;
  }
  if(!user)return;
  if(q.has('session_id')){
    const result=await call('confirmReturn',{sessionId:q.get('session_id')});
    if(run!==epoch)return;
    if(result.state==='paid'){
      q.delete('session_id');history.replaceState(null,'',location.pathname+'?'+q.toString());
    }
  }
  if(sponsor){
    const s=await call('sponsorDetails',{id:sponsor});if(run!==epoch)return;
    el('heading').textContent='Chat-Sponsoring';out.append(node('p',s.partner+' · '+s.limit+' sichtbare Einblendungen für '+money(s.net)+' netto zzgl. anfallender Umsatzsteuer.'));
    if(s.status==='offered')out.append(button('Verbindlich buchen und bezahlen',async()=>checkout(await call('sponsorCheckout',{id:sponsor}))));
    else out.append(node('p','Buchungsstatus: '+s.status+' · '+s.count+'/'+s.limit));return;
  }
  const {items}=await call('invitations');if(run!==epoch)return;
  if(!offer)out.append(ownerApplications(await curationLabels()));
  const rows=items.filter(c=>!offer||offer===c.id);
  if(!rows.length)out.append(node('p','Für dieses Konto liegen keine Kampagnenangebote vor.'));
  const labels=await curationLabels();
  if(run!==epoch)return;
  for(const c of rows){
    if(c.seat){out.append(ownerRound(c,user,labels));continue;}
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
      const l=node('label'),check=node('input');check.type='checkbox';l.append(check,document.createTextNode('Ich gebe die aufgeführten eigenen Medien für diese Landingpage'+(c.paid?' und die gezeigte Werbung auf Meta und TikTok':'')+' zu den angegebenen Konditionen frei.'));a.append(l);
      const qa=productAnswerPermission(labels);a.append(qa.label);
      a.append(button(c.paid?'Zustimmen und zur Zahlung':'Freigeben',async()=>{
        if(!check.checked)throw Error('Bitte die Freigabe bestätigen.');
        const r=await call('consent',{id:c.id,signature:c.signature,includeQuestions:qa.check.checked});if(r.paid)checkout(await call('checkout',{id:c.id}));else await render(user);
      }));
    }else a.append(node('p',c.confirmedByMe?(c.paid?'Dein Werbeplatz ist bezahlt.':'Dein Beitrag ist bestätigt.'):'Status: '+c.status));
    if(['funded','submitted','published','finished'].includes(c.status))
      a.append(actionLink('Gemeinsame Landingpage','/promotion.html?campaign='+encodeURIComponent(c.id)),
        button('Meine Kampagnenauswertung',async()=>a.append(node('p',await campaignReport(c.id,c.paid)))));
    out.append(a);
  }
}
const buyerEntry=!!shop||q.has('order')||q.has('purchases');
login(render,{labels:buyerEntry?accountLabels:null,registration:buyerEntry,allowSignOut:!buyerEntry});
