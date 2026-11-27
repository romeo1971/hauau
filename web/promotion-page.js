import {call,invoke,el,node,button,login,money,actionLink,status,copyLink,campaignReport,watchMediaReceipt} from './promotion-client.js';
import {renderEdition} from './campaign-templates.js';
import {ownerApplications} from './campaign-applications.js';
import {showPurchase} from './campaign-purchase.js';
const q=new URLSearchParams(location.search),campaign=q.get('campaign'),offer=q.get('offer'),sponsor=q.get('sponsor');
let uid,epoch=0;
const date=n=>new Date(n).toLocaleString('de-DE');
function checkout(r){if(r.url){const url=new URL(r.url);if(url.protocol!=='https:')throw Error('Ungültiger Checkout.');location.assign(url.href);}else status('Zahlungsstatus: '+r.state);}
let pendingIndex=null,stopReceipt;
function renderPage(p){
  document.body.classList.add('campaign-view');document.title=p.page.title+' · Hauau';
  const container=el('content');el('heading').textContent=p.page.title;
  const open=async(item,index)=>{
    if(!uid){
      pendingIndex=index;el('signin').scrollIntoView();el('signin').querySelector('[name=email]').focus();
      status('Melde dich für den Kauf an. Dein ausgewähltes Medium bleibt vorgemerkt.');return;
    }
    await call('productView',{id:p.id,index});showPurchase(item,p.id);
  };
  container.replaceChildren(renderEdition(p.page,p.items,{
    preview:!p.published,places:p.seatLimit??4,share:button('Teilen',()=>copyLink(location.pathname+'?campaign='+encodeURIComponent(p.id))),
    actions:({card,sleeve,body,item,index})=>{
      const row=node('div');row.className='release-actions';
      if(p.published&&(item.cents===0||item.sellerReady)){
        const purchase=()=>open(item,index);
        const cover=button('',purchase);cover.className='release-cover-link';cover.setAttribute('aria-label',item.name+' · Angebot öffnen');
        card.replaceChild(cover,sleeve);cover.append(sleeve);
        row.append(button(item.cents?'Kaufen':'Sichern',purchase));
      }else if(p.published)body.append(node('p','Derzeit nicht kaufbar.'));
      if(item.mediaType!=='document'){
        const preview=button('Vorschau',async b=>{
          const r=await invoke('getMediaOfferPreview',{avatarId:item.avatarId,mediaId:item.mediaId,mediaType:item.mediaType,documentId:item.documentId,campaignId:p.id});
          const m=node(item.mediaType==='image'?'img':item.mediaType);
          if(item.mediaType==='image')m.alt=item.name;else m.controls=true;
          m.src=r.url;body.append(m);b.hidden=true;
        });preview.className='secondary';row.append(preview);
      }
      body.append(row);
    }
  }));
  if(p.published&&uid&&pendingIndex!==null){
    const index=pendingIndex;pendingIndex=null;if(p.items[index])open(p.items[index],index).catch(e=>status(e.message));
  }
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
window.addEventListener('pagehide',()=>stopReceipt?.());

const seatLabels={invited:'Einladung offen',waiting:'Warteliste',reserved:'Reserviert',paid:'Bestätigt',expired:'Reservierung abgelaufen',declined:'Abgelehnt',pool:'Für spätere Runden gemerkt'};
function ownerRound(c,user){
  const a=node('article'),seat=c.seat,item=c.items[0];
  a.append(node('h2',c.page.title),node('p','Hi '+item.owner+', möchtest du mit „'+item.name+'“ in unserer Kampagne mit '+c.seatLimit+(c.seatLimit===1?' Platz':' Plätzen')+' dabei sein?'),
    node('p','Zusage bis '+date(c.deadline)+' · Kampagne vom '+date(c.start)+' bis '+date(c.end)+'.'));
  if(c.paid){
    a.append(node('p','Dein Werbebudget '+money(c.ownerBudget)+' + Kampagnengebühr '+money(c.ownerFee)+' = '+money(c.net)+' netto zuzüglich anfallender Umsatzsteuer.'),
      node('p','Dein Platz bleibt 24 Stunden für die Zahlung reserviert. Sobald alle Plätze bezahlt sind, plant Hauau die Anzeigen auf Facebook, Instagram und TikTok mit einer Vorschau deines Mediums und dem Link zum gemeinsamen Onepager.'));
    if(c.creative)a.append(actionLink('Anzeigenvorschau ansehen',c.creative));
  }
  const answer=async(action,other={})=>{await call(action,{id:c.id,signature:c.signature,...other});await render(user);};
  if(c.status==='recruiting'&&seat.state==='invited'&&Date.now()<c.deadline){
    const next=node('input');next.type='checkbox';
    const l=node('label');l.append(next,document.createTextNode('Wenn diese Runde voll ist, möchte ich eine Einladung mit neuem Termin für die nächste passende Runde erhalten.'));
    a.append(node('p','Mit deiner Zusage gibst du dieses Medium für den gemeinsamen Onepager'+(c.paid?' und die Werbung auf Meta und TikTok':'')+' im genannten Zeitraum frei.'),l,button('Teilnehmen',()=>answer('consent',{nextRound:next.checked})),
      button('Ablehnen',()=>window.confirm('Diese Kampagneneinladung ablehnen?')&&answer('decline')));
  }else if(c.status==='recruiting'&&seat.state==='reserved'){
    a.append(node('p','Dein Platz ist bis '+date(seat.until)+' für dich reserviert.'));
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
  }else a.append(node('p',seat.state==='paid'?(c.paid?'Dein Platz ist bezahlt.':'Dein Platz ist bestätigt.'):(seatLabels[seat.state]??seat.state)));
  if(c.status==='recruiting'&&Date.now()<c.start)a.append(actionLink('Stilvorschau mit deinem Medium','/promotion.html?campaign='+encodeURIComponent(c.id)),button('Status prüfen',()=>render(user)));
  if(c.confirmedByMe&&['funded','submitted','published','finished'].includes(c.status)){
    if(Date.now()<c.end)a.append(actionLink('Gemeinsamer Onepager','/promotion.html?campaign='+encodeURIComponent(c.id)));
    a.append(button('Meine Kampagnenauswertung',async()=>a.append(node('p',await campaignReport(c.id,c.paid)))));
  }
  return a;
}

async function render(user){
  const run=++epoch;
  if(uid&&uid!==user?.uid){location.reload();return;}
  uid=user?.uid??null;const out=el('content');out.replaceChildren();
  if(campaign){
    stopReceipt?.();
    try{
      const p=await call('landing',{id:campaign});
      if(run!==epoch)return;
      if(p.upcoming){
        el('heading').textContent=p.page.title;document.title=p.page.title+' · Hauau';
        out.replaceChildren(node('p','Die Kampagne startet am '+date(p.start)+'. Ab dann findest du die Medien hier.'));
        window.setTimeout(()=>{if(run===epoch)render(user);},Math.min(2147483647,Math.max(1000,p.start-Date.now()+1000)));
      }else renderPage(p);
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
  if(!offer)out.append(ownerApplications());
  const rows=items.filter(c=>!offer||offer===c.id);
  if(!rows.length)out.append(node('p','Für dieses Konto liegen keine Kampagnenangebote vor.'));
  for(const c of rows){
    if(c.seat){out.append(ownerRound(c,user));continue;}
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
      a.append(button(c.paid?'Zustimmen und zur Zahlung':'Freigeben',async()=>{
        if(!check.checked)throw Error('Bitte die Freigabe bestätigen.');
        const r=await call('consent',{id:c.id,signature:c.signature});if(r.paid)checkout(await call('checkout',{id:c.id}));else await render(user);
      }));
    }else a.append(node('p',c.confirmedByMe?(c.paid?'Dein Werbeplatz ist bezahlt.':'Dein Beitrag ist bestätigt.'):'Status: '+c.status));
    if(['funded','submitted','published','finished'].includes(c.status))
      a.append(actionLink('Gemeinsame Landingpage','/promotion.html?campaign='+encodeURIComponent(c.id)),
        button('Meine Kampagnenauswertung',async()=>a.append(node('p',await campaignReport(c.id,c.paid)))));
    out.append(a);
  }
}
login(render);
