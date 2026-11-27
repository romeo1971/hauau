import {call,invoke,el,node,status,button,login,money,actionLink,copyLink,campaignReport} from './promotion-client.js';

import {adConnectionPanel} from './campaign-ad-connections.js';
import {campaignAdPreview} from './campaign-ad-preview.js';
import {setupCuration,mediaRef,ownerCount} from './campaign-curation.js';
import {genres,presets,findPreset,thumbnail,renderEdition,artwork} from './campaign-templates.js';

const selected=new Map(),key=i=>JSON.stringify([i.avatarId,i.mediaType,i.documentId]);
let draft=crypto.randomUUID(),sponsorId=crypto.randomUUID(),templates=[],tariff,revision,currentUser;
const connections=adConnectionPanel();
const clips=campaignAdPreview(el('adClipDialog'),input=>invoke('paidPromotion',{action:'adPreview',...input}));
const tabNames={connections:'Werbekonten',discover:'Avatare finden',catalog:'Kampagne erstellen',applications:'Owner-Anfragen',overview:'Kampagnen',sponsoring:'Sponsoring',pricing:'Preise',gifts:'Creditverwaltung',declarations:'Vertragserklärungen',roles:'Admins'};
const navPaths={
  connections:'M3 7h18v12H3z M3 11h18 M7 15h4',
  discover:'M15 15l6 6 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0',
  overview:'M3 4h7v7H3z M14 4h7v7h-7z M3 15h7v6H3z M14 15h7v6h-7z',
  applications:'M3 5h18v14H3z M3 6l9 7 9-7',
  catalog:'M12 5v14 M5 12h14',
  sponsoring:'M4 10v4l12 4V6z M7 15l1 5h3l-2-4 M20 9v6',
  pricing:'M3 4h8l10 10-7 7L3 10z M7 8h.04',
  gifts:'M3 6h16v3H5a2 2 0 0 1 0-4l11-2 M3 7v13h18V9h-4a3 3 0 0 0 0 6h4',
  declarations:'M6 3h9l4 4v14H6z M14 3v5h5 M9 12h7 M9 16h5',
  roles:'M16 21v-2a5 5 0 0 0-10 0v2 M15 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M17 5a3 3 0 0 1 0 6 M19 15a4 4 0 0 1 2 4'
};
function navIcon(id){
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',navPaths[id]);svg.append(path);return svg;
}
let activeTab, overviewRequest, overviewLoaded=false;
function toggleMenu(open){
  el('desk').classList.toggle('menu-open',open);
  el('menuToggle').setAttribute('aria-expanded',String(open));
}
el('menuToggle').onclick=()=>{
  el('account').open=false;
  toggleMenu(el('menuToggle').getAttribute('aria-expanded')!=='true');
};
document.addEventListener('click',event=>{
  const account=el('account');
  if(account.open&&!account.contains(event.target))account.open=false;
});
el('tabs').addEventListener('click',event=>{
  if(event.target.closest('a'))toggleMenu(false);
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&el('account').open){
    el('account').open=false;el('account').querySelector('summary').focus();
  }
  if(event.key==='Escape'&&el('desk').classList.contains('menu-open')){
    toggleMenu(false);el('menuToggle').focus();
  }
});
async function showRoute(){
  if(el('desk').hidden)return;
  const [requested,part]=location.hash.slice(1).split('/');
  const links=[...el('tabs').querySelectorAll('a')];
  const id=links.some(a=>a.hash==='#'+requested)?requested:'discover';
  const step=['landingpage','einladung'].includes(part)?part:'media';
  const previous=activeTab;activeTab=id;
  for(const link of links){
    if(link.hash==='#'+id)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
  }
  for(const name of Object.keys(tabNames))el(name).hidden=name!==id;
  for(const link of el('editorNav').querySelectorAll('a')){
    const chosen=link.dataset.step===step;
    el(link.dataset.step).hidden=!chosen;
    if(chosen)link.setAttribute('aria-current','step');else link.removeAttribute('aria-current');
  }
  if(previous!==id)curator.closePreview();
  if(id!=='overview'&&el('adClipDialog').open)el('adClipDialog').close();
  toggleMenu(false);el('account').open=false;
  el('pageTitle').textContent=tabNames[id];el('startCampaign').hidden=id!=='overview';el('discoverNext').hidden=id!=='discover';
  if(previous)window.scrollTo(0,0);
  try{
    if(id==='discover')await curator.discover();
    if(id==='catalog'&&step==='media')await curator.lists();
    if(previous===id)return;
    if(id==='overview'&&!overviewLoaded)await refreshOverview();
    if(id==='connections')await connections.open();
    if(id==='applications')await applications();
    if(id==='declarations')await declarations();
    if(id==='gifts')await Promise.all([walletHistory(),loadPayoutPolicy()]);
  }catch(error){if(activeTab===id)status(error.message);}
}
window.addEventListener('hashchange',showRoute);
function genreLibrary(){
  el('genreLibrary').replaceChildren(...genres.map(genre=>{
    const link=actionLink('','#catalog/landingpage');
    const picture=node('img');picture.src=artwork(genre);picture.alt='';picture.decoding='async';
    link.append(picture,node('span',genre.name));
    link.onclick=()=>chooseGenre(genre);
    return link;
  }));
}
let activePreset=null, activeGenre=genres[0], publicOrigin, draftKey;
const page=()=>({...activePreset && {preset:activePreset.id},title:el('title').value,description:el('description').value,color:el('color').value,layout:el('layout').value});
const campaignUrl=id=>new URL('/promotion.html?campaign='+encodeURIComponent(id),publicOrigin||location.origin).href;
const inviteUrl=id=>'/promotion.html?offer='+encodeURIComponent(id);
function target(){
  el('target').replaceChildren(node('strong','Ziel-URL für die Anzeigen'),node('p',campaignUrl(draft)),
    button('URL kopieren',()=>copyLink(campaignUrl(draft))));
}
const draftFields=['seatLimit','title','description','color','layout','paid','deadline','start','end','metaBudget','discount'];
function saveDraft(){
  if(!draftKey)return;
  const fields=Object.fromEntries(draftFields.map(id=>[id,id==='paid'?el(id).checked:el(id).value]));
  sessionStorage.setItem(draftKey,JSON.stringify({id:draft,preset:activePreset?.id,template:el('templates').value,
    genre:activeGenre.id,fields,items:[...selected.values()]}));
}
function restoreDraft(){
  const saved=JSON.parse(sessionStorage.getItem(draftKey)||'null');
  if(saved){
    draft=saved.id;activePreset=findPreset(saved.preset);activeGenre=genres.find(g=>g.id===saved.genre)||activeGenre;
    for(const [id,value] of Object.entries(saved.fields)){if(!draftFields.includes(id))continue;if(id==='paid')el(id).checked=value;else el(id).value=value;}
    for(const i of saved.items)if(selected.size<10&&![...selected.values()].some(other=>other.ownerId===i.ownerId))selected.set(key(i),i);
    el('templates').value=saved.template||'';
    if(!saved.fields.seatLimit)dateDefaults(true);

  }else defaults();
  el('roundGenre').value=activeGenre.id;
  drawGallery();selection();paidMode();target();
}
function applyPreset(p){
  if(!el('title').value.trim()||el('title').value===activePreset?.name)el('title').value=p.name;
  activePreset=p;el('templates').value='';el('color').value=p.page.color;drawGallery();saveDraft();
}
function drawGallery(){
  el('genreTabs').replaceChildren(...genres.map(g=>{
    const b=button(g.name,()=>chooseGenre(g));b.className='genre-tab';
    b.setAttribute('aria-pressed',String(g===activeGenre));return b;
  }));
  el('editionChoices').replaceChildren(...presets.filter(p=>p.genre===activeGenre).map(p=>{
    const b=button('',()=>applyPreset(p));b.className='template-option';
    b.setAttribute('aria-label',p.name+' auswählen');b.setAttribute('aria-pressed',String(p===activePreset));
    const caption=node('span',({sleeve:'Plattencover',poster:'Konzertplakat',notes:'Musikjournal'})[p.format]);caption.className='template-caption';
    b.append(thumbnail(p),caption);return b;
  }));
  el('chosenEdition').textContent=activePreset?'Vorschau · '+activePreset.genre.name+' / '+activePreset.name:'Individueller Entwurf';
  el('legacyLayout').hidden=!!activePreset;
}
function showPreview(design,items,places=Number(el('seatLimit').value)){
  const dialog=el('previewDialog');
  el('preview').replaceChildren(renderEdition(design,items,{preview:true,places}));
  dialog.showModal();dialog.scrollTop=0;
}
el('closePreview').onclick=()=>el('previewDialog').close();
el('catalog').addEventListener('input',saveDraft);
function paidMode(){el('ads').hidden=!el('paid').checked;}

function selection(){curator.draw();}
const curator=setupCuration({selected,genre:()=>activeGenre.id,changed(){selection();saveDraft();}});
function applications(){
  return curator.applications(i=>{
    const g=genres.find(g=>g.id===i.genre);
    if(g!==activeGenre&&selected.size)throw Error('Diese Anfrage gehört zum Musikstil '+g.name+'. Schließe zuerst deine aktuelle Auswahl ab oder leere sie.');
    if(g!==activeGenre)chooseGenre(g);
    curator.choose(i);location.hash='catalog';
  });
}
el('refreshApplications').append(button('Aktualisieren',applications));
function chooseGenre(g){
  if([...selected.values()].some(i=>(i.poolId||i.requestId)&&i.genre&&i.genre!==g.id)){
    el('roundGenre').value=activeGenre.id;status('Eine ausgewählte Anfrage oder Vormerkung gehört zu einem anderen Musikstil. Entferne sie zuerst aus der Einladungsliste.');return;
  }
  const defaultTitle=!el('title').value||el('title').value===activeGenre.name+' · Hauau-Auswahl'||el('title').value===activePreset?.name;
  activeGenre=g;activePreset=presets.find(p=>p.genre===g);el('roundGenre').value=g.id;el('templates').value='';
  if(defaultTitle)el('title').value=g.name+' · Hauau-Auswahl';
  el('color').value=activePreset.page.color;drawGallery();selection();saveDraft();
  if(activeTab==='catalog')curator.lists();
}
el('roundGenre').replaceChildren(...genres.map(g=>new Option(g.name,g.id)));
el('roundGenre').onchange=e=>chooseGenre(genres.find(g=>g.id===e.target.value));
el('seatLimit').onchange=()=>{el('metaBudget').value=tariff.ownerBudget*Number(el('seatLimit').value)/200;selection();saveDraft();};
function defaults(){
  el('seatLimit').value='4';el('paid').checked=true;activePreset=presets.find(p=>p.genre===activeGenre);
  el('templates').value='';el('roundGenre').value=activeGenre.id;el('title').value=activeGenre.name+' · Hauau-Auswahl';
  el('description').value='';el('color').value=activePreset.page.color;el('layout').value='grid';
  el('discount').value=tariff.feeDiscount;el('metaBudget').value=tariff.ownerBudget*2/100;
  dateDefaults(false);
}
function dateDefaults(onlyEmpty){
  for(const [field,days] of [['deadline',3],['start',7],['end',14]]){
    if(onlyEmpty&&el(field).value)continue;
    const d=new Date();d.setDate(d.getDate()+days);d.setHours(12,0,0,0);
    el(field).value=new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
  }
}
async function loadTemplates(){
  const result=await call('templates');templates=result.items;publicOrigin=result.publicOrigin;el('templates').replaceChildren(new Option('Eigener Entwurf',''),...templates.map(t=>new Option(t.page.title,t.id)));
}
el('templates').onchange=()=>{const t=templates.find(t=>t.id===el('templates').value);activePreset=findPreset(t?.page.preset);if(t){
  for(const k of ['title','description','color','layout'])el(k).value=t.page[k];
  if(activePreset){activeGenre=activePreset.genre;el('roundGenre').value=activeGenre.id;}
}drawGallery();saveDraft();};
el('templateActions').append(button('Vorlage speichern',async()=>{
  const id=el('templates').value||crypto.randomUUID();await call('saveTemplate',{id,page:page()});await loadTemplates();el('templates').value=id;saveDraft();status('Vorlage gespeichert.');
}),button('Stilvorschau öffnen',()=>showPreview(page(),[...selected.values()].slice(0,Number(el('seatLimit').value)))));
el('paid').onchange=()=>{paidMode();selection();saveDraft();};
const date=id=>new Date(el(id).value).getTime();
el('invite').append(button('Owner einladen',async()=>{
  const id=draft,paid=el('paid').checked,seatLimit=Number(el('seatLimit').value),items=[...selected.values()];
  if(!el('title').value.trim()||!items.length||items.length>10)throw Error('Titel und ein bis zehn Owner auswählen.');
  if(!['deadline','start','end'].every(k=>Number.isFinite(date(k)))||date('deadline')<=Date.now()||date('start')<date('deadline')+(paid?86400000:0)||date('end')<=date('start'))
    throw Error('Termine prüfen. Bei bezahlten Plätzen müssen nach der Zusagefrist mindestens 24 Stunden bis zum Start bleiben.');
  const create=paid?input=>invoke('paidPromotion',{action:'create',...input}):input=>call('create',input);
  el('catalog').inert=true;
  try{
    await create({id,design:page(),seatLimit,genre:activeGenre.id,items:items.map(mediaRef),paid,
      deadline:date('deadline'),start:date('start'),end:date('end'),
      metaBudget:Math.round(100*Number(el('metaBudget').value)),feeDiscount:Number(el('discount').value),priceRevision:revision});
    curator.consumed(items);selected.clear();draft=crypto.randomUUID();defaults();drawGallery();selection();paidMode();target();saveDraft();
    overviewLoaded=false;location.hash='overview';status('Einladungen an '+ownerCount(items.length)+' zugestellt.');
  }finally{el('catalog').inert=false;}
}));
const fields=[['audioPer100','Begrüßung und Audioantwort je angefangene 100 Zeichen (Credits)'],['ownerBudget','Werbebudget pro Owner (Cent netto)'],['ownerFee','Kampagnengebühr pro Owner (Cent netto)'],['feeDiscount','Standardrabatt auf die Gebühr (%)'],['sponsor','100 Sponsoreneinblendungen (Cent netto)']];
function number(container,label,value,update){
  const l=node('label',label),i=node('input');i.type='number';i.min=0;i.step=1;i.value=value;i.oninput=()=>update(i.value===''?NaN:Number(i.value));l.append(i);container.append(l);
}
function packRows(){
  el('packs').replaceChildren();
  for(const p of tariff.packages){const row=node('div');row.className='row';number(row,'Credits',p.credits,v=>p.credits=v);number(row,'Paketpreis (Cent)',p.cents,v=>p.cents=v);number(row,'Rabatt (%)',p.discount,v=>p.discount=v);
    row.append(button('Entfernen',()=>{tariff.packages=tariff.packages.filter(x=>x!==p);packRows();}));el('packs').append(row);}
}
async function loadPrices(){
  const result=await call('prices');tariff=result.values;revision=result.revision;el('tariffs').replaceChildren();
  for(const [k,label] of fields)number(el('tariffs'),label,tariff[k],v=>tariff[k]=v);
  packRows();el('budget').textContent='Je Owner '+money(tariff.ownerBudget)+' Werbebudget + '+money(tariff.ownerFee)+' Gebühr, jeweils netto.';el('metaBudget').value=tariff.ownerBudget*2/100;el('discount').value=tariff.feeDiscount;
}
el('priceActions').append(button('Weiteres Paket',()=>{tariff.packages.push({credits:100,cents:125,discount:0});packRows();}),button('Preise speichern',async()=>{await call('setPrices',{values:tariff,revision});await loadPrices();status('Preise gespeichert.');}));
el('sponsorActions').append(button('Buchungslink erstellen',async()=>{const r=await call('bookSponsor',{id:sponsorId,avatarId:el('avatar').value,partner:el('partner').value});
  sponsorId=crypto.randomUUID();el('sponsorActions').append(actionLink('Sponsorangebot öffnen','/promotion.html?sponsor='+r.id));}));
async function overview(){
  const r=await call('dashboard');el('bookings').replaceChildren();
  const when=ms=>new Date(ms).toLocaleString('de-DE',{dateStyle:'short',timeStyle:'short'});
  const state={recruiting:'Einladungsrunde offen',invited:'Einladungen verschickt',funded:'Finanziert',submitted:'Anzeigen geschaltet',published:'Freigegeben',finished:'Beendet',expired:'Abgelaufen',closed:'Abgeschlossen'};
  const payments={outstanding:'Zahlung offen',open:'Checkout offen',paid:'Bezahlt',refunded:'Erstattet',refundPending:'Erstattung läuft',refundReview:'Erstattung prüfen',free:'Kostenfreier Platz'};
  for(const c of r.campaigns){
    const a=node('article'), slots=node('div');
    const phase=c.live?'Onepager live':Date.now()>=c.end?'Laufzeit beendet':(['funded','published'].includes(c.status)?'Start geplant':state[c.status]||c.status);
    a.append(node('h3',c.page.title),node('p',phase+' · '+c.confirmed+'/'+(c.seatLimit??c.items.length)+(c.paid?' Plätze bezahlt':' Plätze freigegeben')),
      node('p',when(c.start)+' – '+when(c.end)+' · Einladungsfrist '+when(c.deadline)));
    if(c.seatLimit)a.append(node('p',c.invitedCount+' eingeladen · '+c.reserved+' reserviert · '+c.waiting+' auf der Warteliste'));
    if(c.adMode==='automatic'){
      const booking={waiting:'Wartet auf vollständige Finanzierung',preparing:'Anzeigen werden vorbereitet',scheduled:'Anzeigen gebucht',test:'Testzahlung · keine Werbeausgaben',attention:'Prüfung erforderlich',finished:'Werbung beendet'};
      a.append(node('p','Anzeigenbuchung · '+(booking[c.adBooking]||'Ausstehend')));
    }
    if(c.paid)a.append(node('p','Meta: '+(c.metaState||'ausstehend')+' · TikTok: '+(c.tiktokState||'ausstehend')));
    for(const error of c.errors)a.append(node('p',error));
    const url=actionLink(campaignUrl(c.id),campaignUrl(c.id));url.className='booking-url';a.append(url);
    const controls=node('div');controls.className='actions';
    controls.append(button('Werbeplätze prüfen',async()=>{
      const result=await call('placements',{id:c.id});
      slots.replaceChildren(...result.items.map(row=>{
        const line=node('div');line.className='placement-row';
        line.append(node('strong',row.media.map(i=>i.owner+' · '+i.name).join(', ')),
          node('span',row.state?({invited:'Eingeladen',reserved:'Reserviert bis '+when(row.until),paid:'Bestätigt',waiting:'Warteliste',declined:'Abgelehnt',expired:'Reservierung abgelaufen',pool:'Kandidatenpool'})[row.state]:row.acceptedAt?'Zugestimmt · '+when(row.acceptedAt):'Eingeladen · Zusage offen'),
          node('span',row.state&&row.payment==='outstanding'&&row.state!=='reserved'?'':(payments[row.payment]||row.payment)+(row.paidAt?' · '+when(row.paidAt):'')));
        return line;
      }));
    }),button('Vorschau',()=>showPreview(c.page,c.items,c.seatLimit??4)),button('Ziel-URL kopieren',()=>copyLink(campaignUrl(c.id))),
      button('Einladungslink kopieren',()=>copyLink(inviteUrl(c.id))),
      button('Auswertung',async()=>a.append(node('p',await campaignReport(c.id,c.paid)))));
    if(c.adMode==='automatic'&&c.paid&&['funded','submitted'].includes(c.status)&&c.items.length&&Date.now()<c.end)
      controls.prepend(button('Videoanzeigen ansehen',()=>clips.open(c)));
    if(c.seatLimit&&c.status==='recruiting'&&Date.now()<c.deadline&&c.invitedCount<10)
      controls.append(button('Weitere Owner einladen',()=>curator.remaining(c,slots,refreshOverview)));
    if(c.seatLimit&&c.paid&&c.adMode!=='automatic'&&!c.adsBound&&['recruiting','funded'].includes(c.status)&&Date.now()<c.end){
      const details=node('details'),meta=node('input'),tiktok=node('input');
      details.append(node('summary','Anzeigen verbinden'),node('p','Geplantes Budget für Meta '+money(c.metaBudget)+' und für TikTok '+money(c.tiktokBudget)+'.'));
      for(const [label,input] of [['Meta-Kampagnen-ID',meta],['TikTok-Kampagnen-ID',tiktok]]){
        const field=node('label',label);input.inputMode='numeric';field.append(input);details.append(field);
      }
      details.append(button('Anzeigen prüfen und verbinden',async()=>{
        if(!/^\d+$/.test(meta.value)||!/^\d+$/.test(tiktok.value))throw Error('Beide Kampagnen-IDs eingeben.');
        await invoke('paidPromotion',{action:'bindAds',id:c.id,meta:meta.value,tiktok:tiktok.value});await refreshOverview();
      }));a.append(details);
    }
    a.append(controls,slots);el('bookings').append(a);
  }
  for(const s of r.sponsors)el('bookings').append(node('p',s.partner+' · '+s.status+' · '+s.count+'/100 Einblendungen'));
  if(!el('bookings').children.length)el('bookings').append(node('p','Bisher liegen keine Kampagnen oder Buchungen vor.'));
  overviewLoaded=true;
}
function refreshOverview(){
  overviewRequest??=overview().finally(()=>{overviewRequest=null;});
  return overviewRequest;
}
el('refresh').append(button('Aktualisieren',refreshOverview));el('appoint').append(button('Admin ernennen',async()=>{await call('appoint',{email:el('adminEmail').value});el('adminEmail').value='';status('Admin ernannt.');}));
let historyGeneration=0;
const walletActions={gift:'Credits schenken',debit:'Credits abziehen',freeze:'Guthaben sperren',unfreeze:'Guthaben freigeben',holdPayout:'Auszahlungen sperren',releasePayout:'Auszahlungen freigeben'};
async function walletHistory(after){
  const generation=++historyGeneration;
  const {items,more}=await call('walletHistory',{after:after??null});
  if(generation!==historyGeneration)return;
  if(!after)el('walletLog').replaceChildren();
  for(const row of items){
    const detail=node('article');
    detail.append(node('strong',walletActions[row.action]+' · '+row.email),
      node('p',new Date(row.at).toLocaleString('de-DE')+' · '+row.credits+' Credits · Guthaben danach '+row.balanceAfter),
      node('small',row.issuer+' · '+row.id+(row.reason?' · '+row.reason:'')));
    el('walletLog').append(detail);
  }
  el('walletPages').replaceChildren(...(more?[button('Weitere Buchungen',()=>walletHistory(items.at(-1).id))]:[]));
}
async function loadPayoutPolicy(){
  const {tariff}=await call('payoutTariff');
  el('feePolicy').textContent=tariff?'Hinterlegter Stripe-Vertragstarif':'Der Auszahlungstarif ist noch offen.';
  el('feePayer').value=tariff?(tariff.direct?'direct':'platform'):'';
  el('payoutFixed').value=tariff?.fixedCents??'';el('payoutPercent').value=tariff?tariff.basisPoints/100:'';
}
el('savePayoutFee').append(button('Auszahlungstarif speichern',async()=>{
  const mode=el('feePayer').value,direct=mode==='direct';
  if(!mode||(!direct&&(!el('payoutFixed').value||!el('payoutPercent').value)))throw Error('Vertragstarif vollständig eintragen.');
  if(!window.confirm('Diesen Tarif für neue Auszahlungen übernehmen?'))return;
  await call('setPayoutTariff',{direct,fixedCents:direct?0:el('payoutFixed').valueAsNumber,basisPoints:direct?0:Math.round(el('payoutPercent').valueAsNumber*100)});
  await loadPayoutPolicy();status('Auszahlungstarif gespeichert.');
}));
function enableCreditGifts(user) {
  const form=el('giftForm'), submit=form.querySelector('button');
  const storageKey='hauau.creditGift.'+user.auth.app.options.projectId+'.'+user.uid;
  let pending=JSON.parse(sessionStorage.getItem(storageKey));
  function showPending() {
    form.recipient.readOnly=form.credits.readOnly=!!pending;
    form.operation.disabled=form.reason.readOnly=!!pending;
    submit.textContent=pending?'Buchung prüfen und abschließen':'Buchung bestätigen';
    if(pending){form.recipient.value=pending.email;form.credits.value=pending.credits;form.operation.value=pending.operation??'gift';form.reason.value=pending.reason??'';}
    form.credits.disabled=!['gift','debit'].includes(form.operation.value);
    form.reason.required=form.operation.value!=='gift';
  }
  el('walletLookup').replaceChildren(button('Guthaben der eingegebenen E-Mail prüfen',async()=>{
    if(currentUser!==user.uid || !form.recipient.reportValidity())return;
    const email=form.recipient.value.trim();
    const row=await call('walletStatus',{email});
    if(currentUser===user.uid)status(email+' · '+row.credits+' Credits, davon '+row.withdrawable+
      ' auszahlbar.'+(row.frozen?' Guthaben gesperrt.':'')+(row.payoutHold?' Auszahlung gesperrt.':''));
  }));
  form.operation.onchange=showPending;
  showPending();
  form.onsubmit=async event=>{
    event.preventDefault();
    if(submit.disabled||currentUser!==user.uid)return;
    const email=form.recipient.value.trim().toLowerCase(), credits=form.credits.disabled?0:form.credits.valueAsNumber;
    const operation=form.operation.value,reason=form.reason.value.trim();
    if(!Number.isSafeInteger(credits)||(!form.credits.disabled&&credits<1)){status('Bitte eine positive ganze Creditanzahl eingeben.');return;}
    if(!pending&&!window.confirm(walletActions[operation]+' · '+email+(credits?' · '+credits+' Credits':'')+'?'))return;
    submit.disabled=true;
    try {
      pending??={id:crypto.randomUUID(),email,credits,operation,reason};
      sessionStorage.setItem(storageKey,JSON.stringify(pending));
      showPending();
      const receipt=await call('giftCredits',pending);
      sessionStorage.removeItem(storageKey);
      pending=null;
      form.reset();
      status('Buchung bestätigt. Guthaben danach: '+receipt.balanceAfter.toLocaleString('de-DE')+' Credits.');
      await walletHistory();
    } catch(error) {
      if(['functions/not-found','functions/failed-precondition','functions/invalid-argument','functions/permission-denied'].includes(error.code)){
        sessionStorage.removeItem(storageKey);pending=null;
      }
      status(error.message);
    } finally {showPending();submit.disabled=false;}
  };
}
let declarationCursor;
async function declarations(more=false){
  const box=el('requests'), controls=el('declarationActions');
  const page=await invoke('manageLegalDeclarations',{action:'list',...(more&&{after:declarationCursor})});
  if(!more)box.replaceChildren();
  for(const row of page.items){
    const item=node('article'),details=node('p',row.text);
    details.style.whiteSpace='pre-line';item.append(details);
    if(row.handled)item.append(node('p','Bearbeitet'));
    else item.append(button('Als bearbeitet markieren',async()=>{
      if(!window.confirm('Erklärung nach Bearbeitung als erledigt markieren?'))return;
      await invoke('manageLegalDeclarations',{action:'handled',id:row.id});await declarations();
    }));
    box.append(item);declarationCursor=row.id;
  }
  if(!box.children.length)box.append(node('p','Keine Erklärungen eingegangen.'));
  controls.replaceChildren(button('Aktualisieren',()=>declarations()));
  if(page.more)controls.append(button('Weitere laden',()=>declarations(true)));
}
login(async user=>{
  if(currentUser&&currentUser!==user?.uid){curator.resetPreview();clips.reset();connections.reset();location.reload();return;}currentUser=user?.uid;el('desk').hidden=true;if(!user)return;
  const {role}=await call('role');if(currentUser!==user.uid)return;
  if(role!=='principal' && role!=='admin'){curator.resetPreview();throw Error('Dieses Konto hat keine Adminberechtigung. Über „Abmelden“ kannst du das Konto wechseln.');}
  connections.session(user.uid,user.auth.app.options.projectId);
  if(role==='principal')enableCreditGifts(user);
  el('tabs').replaceChildren();
  for(const [id,label] of Object.entries(tabNames)){
    if(['roles','gifts','declarations'].includes(id)&&role!=='principal')continue;
    const link=actionLink(label,'#'+id);link.prepend(navIcon(id));el('tabs').append(link);
  }
  await Promise.all([loadTemplates(),loadPrices()]);
  if(currentUser!==user.uid)return;
  draftKey='hauau.campaignDraft.'+user.auth.app.options.projectId+'.'+user.uid;
  restoreDraft();genreLibrary();el('desk').hidden=false;el('menuToggle').hidden=false;await showRoute();
},{adminEntry:true});
