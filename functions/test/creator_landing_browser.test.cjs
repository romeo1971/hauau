const {test} = require('node:test');
const assert = require('node:assert/strict');
const {execFile} = require('node:child_process');
const {existsSync} = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const {tmpdir} = require('node:os');
const {promisify} = require('node:util');

const web = path.join(__dirname, '../../web');
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const signedInSDK = `
const auth={currentUser:{uid:'local-owner',emailVerified:true,getIdTokenResult:async()=>({claims:{}}),auth:{app:{options:{projectId:'hauau-dev'}}}}};
export const initializeApp=()=>({}),getAuth=()=>auth,getFirestore=()=>({}),getFunctions=()=>({}),doc=(root,...parts)=>({parts:[...(root.parts||[]),...parts]}),onSnapshot=()=>()=>{};
export async function getDocFromServer(ref){
  const fields=ref.parts.length===2?{userId:'local-owner'}:{id:ref.parts.at(-1),price:.69,currency:'eur',creditPriceEurCents:19};
  return {ref,id:ref.parts.at(-1),exists:()=>true,get:key=>fields[key],data:()=>fields};
}
const listeners=new Set();
export const onAuthStateChanged=(_auth,fn)=>{listeners.add(fn);queueMicrotask(()=>fn(auth.currentUser));return ()=>listeners.delete(fn)};
export class GoogleAuthProvider{setCustomParameters(){}}
export const signInWithPopup=()=>{},signInWithEmailAndPassword=()=>{},createUserWithEmailAndPassword=()=>{};
export const sendEmailVerification=async()=>{},reload=async()=>{},signOut=async()=>{auth.currentUser=null;for(const fn of listeners)fn(null);};
export const httpsCallable=(_,name)=>async input=>{
  const response=await fetch('/local-call',{method:'POST',body:JSON.stringify({name,input})});
  if(!response.ok)throw Object.assign(Error(await response.text()),{code:response.headers.get('x-firebase-code')});
  return {data:await response.json()};
};
`;

// Runs inside a private browser profile against the editor's normal UI and a local callable fixture.
async function scenario(){
  const frame=document.querySelector('iframe'),doc=()=>frame.contentDocument;
  const el=id=>doc().getElementById(id);
  const check=(value,message)=>{if(!value)throw Error(message);};
  async function wait(predicate,message){
    for(let i=0;i<480;i++){if(predicate())return;await new Promise(r=>setTimeout(r,20));}
    throw Error(message+' · '+(el('status')?.textContent||''));
  }
  function set(id,value,event='input'){
    el(id).value=value;el(id).dispatchEvent(new Event(event,{bubbles:true}));
  }
  async function upload(id){
    const canvas=document.createElement('canvas');canvas.width=24;canvas.height=32;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#763815';ctx.fillRect(2,2,18,26);
    const blob=await new Promise(r=>canvas.toBlob(r));
    const transfer=new DataTransfer();transfer.items.add(new File([blob],'motiv.png',{type:'image/png'}));
    el(id).files=transfer.files;el(id).dispatchEvent(new Event('change',{bubbles:true}));
  }
  const frameReady=()=>el('workspace')&&!el('workspace').hidden;
  await wait(frameReady,'Editor laden');frame.contentWindow.confirm=()=>true;
  check(el('saveDraft').hidden,'Sauberer Entwurf zeigt keine Sichern-Aktion');
  const photos=(where,count)=>[...el(where).querySelectorAll('img')].filter(img=>img.complete&&img.naturalWidth>0).length===count;
  await wait(()=>photos('ownerLibrary',2),'Echte Miniaturen mit und ohne gespeichertes Vorschaubild');
  check(el('creatorAvatar').length===2,'Avatarübersicht');
  check(el('ownerLibrary').textContent.includes('Küstenbild')&&!el('ownerLibrary').textContent.includes('Blüte'),'Eigene Avatar-Medien');
  set('creatorAvatar','b','change');await wait(()=>el('ownerLibrary').textContent.includes('Blüte'),'Avatar wechseln');
  set('creatorAvatar','a','change');await wait(()=>el('ownerLibrary').textContent.includes('Küstenbild'),'Avatar zurückwechseln');
  set('pageTitle','Meine Küste');set('slotCount','2','change');
  const filenames=()=>doc().querySelectorAll('#ownerLibrary .assign');
  filenames()[0].click();filenames()[1].click();
  check(el('ownerSlots').children[0].textContent.includes('Küstenbild')&&el('ownerSlots').children[1].textContent.includes('Wald'),'Gezielte Platzbelegung');
  const faqRequests=[];
  await wait(()=>photos('ownerSlots',2),'Beide belegten Plätze zeigen Fotos');
  frame.addEventListener('hauau-owner-file-faq',e=>faqRequests.push(JSON.parse(e.detail)));
  el('ownerSlots').children[0].querySelector('.file-faq').click();
  el('ownerLibrary').querySelector('.file-faq').click();
  await wait(()=>faqRequests.length===2,'Beide Datei-FAQs öffnen');
  check(faqRequests.length===2&&faqRequests[0].documentId===faqRequests[1].documentId&&
    faqRequests[0].name==='Küstenbild'&&faqRequests[0].uid==='local-owner'&&faqRequests[0].version&&faqRequests[0].preview?.startsWith('data:image/'),
    'Datei-FAQ aus belegtem Platz und Bibliothek öffnet dieselbe Datei');
  const bar=doc().querySelector('.owner-bar'),menuButton=bar.querySelector('button');
  let menuClicks=0;
  frame.addEventListener('hauau-owner-menu',()=>menuClicks++);
  menuButton.click();
  check(menuClicks===1&&!doc().querySelector('#ownerMenu,.owner-tabs,iframe'),'Menüknopf öffnet das Menü des App-Hosts');
  check(el('pageTitle').value==='Meine Küste'&&photos('ownerSlots',2),'Menüaufruf erhält den Entwurf');
  for(const width of [390,900]){
    frame.width=width;
    await wait(()=>doc().documentElement.clientWidth<=width,'Breite wechseln');
    check(doc().documentElement.scrollWidth<=width,'Kein horizontaler Überlauf bei '+width);
    const header=bar.getBoundingClientRect(),heading=bar.querySelector('h1').getBoundingClientRect();
    check(Math.abs((header.left+header.right)-(heading.left+heading.right))<2,'Mittiger Seitentitel bei '+width);
    check(menuButton.getBoundingClientRect().right<=heading.left&&!doc().querySelector('.owner-tabs'),'Platz für App-Menü bei '+width);
  }
  el('ownerSlots').querySelector('.media-list-preview').click();
  await wait(()=>el('landingMedia').open&&photos('landingMediaBody',1),'Foto aus der Auswahl in Großansicht');
  el('landingMediaClose').click();
  el('includeQuestions').click();el('styleTab').click();
  check(el('headerLead').placeholder==='Aus dem Master','Mastertext');
  set('pageLanguage','en');
  const sample=el('paletteSample');
  await wait(()=>sample.querySelector('.sample-lead').textContent==='From the master'&&sample.querySelector('.sample-cta').textContent==='Add to cart','Englische Mastertexte und Warenkorb in der Stilvorschau');
  check(el('headerLead').value===''&&el('headerLead').placeholder==='Aus dem Master','Mastertext beim Übersetzen erhalten');
  set('pageLanguage','fr');set('pageLanguage','de');
  await wait(()=>sample.lang==='de'&&sample.querySelector('.sample-cta').textContent==='In den Warenkorb','Letzte Sprachwahl gewinnt');
  set('headerLead','Von meiner Küste');await upload('sceneUpload');
  await wait(()=>el('paletteSample').style.cssText.includes('data:image'),'Hintergrund-Upload');
  const fields=el('paletteFields').querySelectorAll('input[type=color]');
  check(fields.length===6&&!el('artistUpload'),'Sechs Seitenfarben, kein Artistbild');
  const baseline=[...fields].map(input=>input.value);
  const overrides={lead:'#112233',accent:'#336699',subline:'#aabbcc'};
  for(const [key,value] of Object.entries(overrides)){
    const code=el(key+'Color').lastElementChild;code.value=value;code.dispatchEvent(new Event('input'));
  }
  check(el('resetPalette').disabled&&fields[3].value===baseline[3],'Textfarben unabhängig von der Palette');
  fields[3].value='#ce1449';fields[3].dispatchEvent(new Event('input'));el('resetPalette').click();
  check([...fields].every((field,i)=>field.value===baseline[i])&&el('accentColor').firstElementChild.value===overrides.accent,'Hintergrundpalette zurücksetzen');
  fields[3].value='#ce1449';fields[3].dispatchEvent(new Event('input'));
  el('selectionTab').click();
  await wait(()=>el('saveDraft').disabled&&!el('workspace').inert&&new URL(frame.contentWindow.location.href).searchParams.has('page'),'Entwurf speichern');
  const key=new URL(frame.contentWindow.location.href).searchParams.get('page'),prev=doc();
  frame.contentWindow.location.reload();
  await wait(()=>doc()!==prev&&frameReady(),'Gespeicherten Entwurf erneut öffnen');frame.contentWindow.confirm=()=>true;
  check(el('pageTitle').value==='Meine Küste'&&el('headerLead').value==='Von meiner Küste'&&el('pick-accent').value==='#ce1449','Entwurf und Palette nach Reload');
  for(const [key,value] of Object.entries(overrides))check(el(key+'Color').firstElementChild.value===value,'Gespeicherte Textfarbe '+key);
  check(el('ownerSlots').children.length===2&&el('includeQuestions').checked,'Plätze und Freigabe');
  check(el('creatorAvatar').disabled,'Gespeicherter Avatar bleibt an diese Landingpage gebunden');
  el('ownerPreview').click();await wait(()=>el('ownerPreviewDialog').open,'Besuchervorschau');
  const shop=el('ownerPreviewBody');check(shop.querySelectorAll('.shop-tab').length===2,'Zwei Plätze in der Vorschau');
  for(const [selector,color] of [['.shop-lead','rgb(17, 34, 51)'],['.shop-head-copy em','rgb(51, 102, 153)'],['.shop-head-copy p','rgb(170, 187, 204)']]){
    check(getComputedStyle(shop.querySelector(selector)).color===color,'Textfarbe in der Landingpage '+selector);
  }
  check(shop.textContent.includes('Küstenfreund')&&!shop.textContent.includes('Privater Kontoname'),'Öffentlicher Avatarname');
  check(shop.querySelector('.shop-cart-count').textContent.includes('0'),'Leerer Warenkorb');
  shop.querySelector('.shop-tab').click();
  const question=shop.querySelector('.shop-answer');if(!question.open)question.querySelector('summary').click();
  check(shop.textContent.includes('Am Strand.')&&shop.querySelector('.shop-listen'),'Freigegebener Text und vorhandene Tonspur');
  shop.querySelector('.shop-listen').click();await wait(()=>shop.querySelector('audio'),'Bestehende Aufnahme laden');
  const add=[...shop.querySelectorAll('button')].find(b=>b.textContent==='In den Warenkorb');add.click();
  shop.querySelectorAll('.shop-tab')[1].click();
  const isCheckout=()=>frame.contentWindow.location.pathname==='/kasse.html'&&el('purchaseDialog')?.querySelector('.checkout-form');
  const isPreview=()=>el('ownerPreviewDialog')?.open&&el('ownerPreviewBody').querySelector('.shop-cart-count')?.textContent==='1';
  shop.querySelector('.basket-checkout').click();await wait(isCheckout,'Eigene Kassenseite im selben Fenster');
  let checkout=el('purchaseDialog');
  const previewId=new URL(frame.contentWindow.location.href).searchParams.get('preview');
  const snapshot=JSON.parse(frame.contentWindow.sessionStorage.getItem('hauau.checkout.preview.'+previewId));
  check(snapshot.items[0].position===1&&snapshot.items[0].name==='Küstenbild'&&!('questions' in snapshot.items[0]),'Nur gekaufte Produktdaten im Kassenentwurf');
  check(checkout.querySelector('h1,h2').textContent==='Kasse'&&checkout.ownerDocument.title==='Kasse · hauau','Titel auf der Kassenseite');
  check(checkout.textContent.includes('0,50')&&!checkout.querySelector('input[value=stripe]'),'Kartenzahlungsminimum');
  checkout.querySelector('input[type=checkbox]').click();checkout.querySelector('button[type=submit]').click();
  check(checkout.querySelector('.checkout-feedback').textContent.includes('19 Credits'),'Simulierter Credits-Kauf');
  checkout.querySelector('.checkout-submit').click();
  await wait(isPreview,'Rückkehr aus der Kasse mit befülltem Warenkorb');
  check(el('ownerPreviewBody').querySelectorAll('.shop-tab')[1].getAttribute('aria-pressed')==='true','Aktiver Platz nach Rückkehr');
  el('ownerPreviewBody').querySelector('.basket-checkout').click();await wait(isCheckout,'Kasse erneut öffnen');
  const last=doc();frame.contentWindow.location.reload();
  await wait(()=>last!==doc()&&isCheckout(),'Kassenseite mit zurückbehaltenem Warenkorb neu laden');
  frame.contentWindow.history.back();await wait(isPreview,'Browser-Zurück zum Entwurf');
  frame.contentWindow.confirm=()=>true;
  el('ownerPreviewDialog').querySelector('[data-close]').click();el('ownerPreview').click();
  check(el('ownerPreviewBody').querySelector('.shop-cart-count').textContent==='1','Warenkorb beim Wiederöffnen');
  el('ownerPreviewDialog').querySelector('[data-close]').click();
  await wait(()=>!el('workspace').inert&&!el('publishPage').disabled,'Veröffentlichungsaktion verfügbar');el('publishPage').click();
  await wait(()=>!el('publicActions').hidden,'Lokale Test-Veröffentlichung');
  check(el('publicPage').href==='https://hauau-dev.web.app/promotion.html?campaign='+key,'Teilbarer Link für das angemeldete Projekt');
  el('ownerAds').querySelector('summary').click();
  await wait(()=>el('ownerAds').querySelector('form'),'Anzeigen-Angebot laden');
  const ad=el('ownerAds').querySelector('form');const amounts=ad.querySelectorAll('input[type=number]');
  check(amounts.length===3&&Math.round([...amounts].reduce((n,i)=>n+i.valueAsNumber,0)*100)===50000,'Drei Plattformbudgets');
  check(!ad.querySelector('input[type=checkbox]').checked&&!ad.checkValidity(),'Buchung ohne Einwilligung gesperrt');
  const timeline=el('ownerAds').querySelectorAll('details')[1];
  timeline.querySelector('summary').click();
  await wait(()=>timeline.querySelector('form'),'Timeline-Werbung öffnen');
  const form=timeline.querySelector('form');
  form.requestSubmit();
  await wait(()=>timeline.querySelector('section h3')?.textContent==='Testtrack'&&!timeline.querySelector('fieldset').disabled,'Werbeentwurf gespeichert');
  const blocked=Array.from(timeline.querySelectorAll('section')).find(section=>section.querySelector('h3').textContent==='Alter Track');
  const replacement=blocked.querySelector('select');replacement.value='1';
  const resume=Array.from(blocked.querySelectorAll('button')).find(b=>b.textContent==='Fortsetzen');
  resume.click();resume.click();
  await wait(()=>Array.from(timeline.querySelectorAll('section')).some(section=>section.querySelector('h3').textContent==='Ersatztrack'&&section.textContent.includes('125 / 1.000')),'Bezahltes Paket mit Ersatztrack fortgesetzt');
  const draftSection=Array.from(timeline.querySelectorAll('section')).find(section=>section.querySelector('h3').textContent==='Testtrack');
  [...draftSection.querySelectorAll('button')].find(b=>b.textContent==='Auswertung').click();
  await wait(()=>timeline.querySelector('meter')?.value===2,'Tagesdiagramm öffnen');
  check(timeline.textContent.includes('0,00')&&timeline.textContent.includes('Zuordnung von Geldkäufen ist offen'),'Ghost-Betrag und offene Kaufzuordnung');
  const editAd=[...timeline.querySelectorAll('button')].find(b=>b.textContent==='Entwurf bearbeiten');
  editAd.click();
  await wait(()=>timeline.querySelector('form select').value==='0','Gespeicherte Werbedatei wieder öffnen');
  check(el('saveDraft').hidden,'Gespeicherter Entwurf blendet Sichern aus');
  const savedTitle = el('pageTitle').value;
  set('pageTitle','Vorübergehende Änderung');set('pageTitle',savedTitle);
  check(el('saveDraft').hidden,'Zurückgenommener Seitentitel stimmt wieder mit dem gespeicherten Entwurf überein');
  set('pageTitle','Noch privat');
  const save=el('saveDraft'),title=save.parentElement.querySelector('h1');
  check(save.textContent==='Sichern'&&!save.hidden&&save.closest('.owner-bar')&&save.getBoundingClientRect().left>=title.getBoundingClientRect().right,'Sichern rechts im Header nach Titeländerung');
  save.click();
  await wait(()=>el('saveDraft').disabled&&!el('workspace').inert,'Folgeänderung speichern');
  check(save.hidden,'Nach bestätigtem Sichern wieder ausblenden');
  el('newPage').click();await wait(()=>el('pageTitle').value==='','Neue Landingpage');
  set('creatorPages',key,'change');await wait(()=>el('pageTitle').value==='Noch privat','Folgeentwurf erneut öffnen');
  const win=frame.contentWindow,originalFetch=win.fetch,release=Promise.withResolvers();
  const savedLead=el('headerLead').value,writes=[];
  win.fetch=async function(url,options){
    const response=await originalFetch.call(win,url,options);
    if(url==='/local-call'&&options?.body){
      const {input}=JSON.parse(options.body);
      if(input.action==='saveCreatorDraft'){
        writes.push(input.design.look.lead);
        if(writes.length===1)await release.promise;
      }
    }
    return response;
  };
  try{
    set('headerLead','Noch unterwegs');
    await wait(()=>writes.length===1,'Automatisches Speichern gestartet');
    set('headerLead',savedLead);
    release.resolve();
    await wait(()=>writes.length===2&&el('saveDraft').hidden,'Zurückgenommene Änderung nach laufender Speicherung übernehmen');
    check(writes[1]===savedLead,'Letzte Eingabe bleibt auch auf dem Server erhalten');
  }finally{release.resolve();win.fetch=originalFetch;}
}

async function legacyScenario(){
  const frame=document.querySelector('iframe'),doc=()=>frame.contentDocument,el=id=>doc().getElementById(id);
  async function wait(predicate,message){
    for(let i=0;i<350;i++){if(predicate())return;await new Promise(r=>setTimeout(r,25));}throw Error(message+' '+(el('status')?.textContent||''));
  }
  const check=(value,message)=>{if(!value)throw Error(message);};
  const ready=()=>el('workspace')&&!el('workspace').hidden;
  await wait(ready,'Lokale Vorschau öffnen');
  check(!el('localNotice').hidden&&el('publishPage').hidden&&el('publicActions').hidden,'Nur lokaler Entwurf');
  check(el('ownerLibrary').textContent.includes('Küstenbild'),'Eigene echte Referenz');
  el('slotCount').value='1';el('slotCount').dispatchEvent(new Event('change'));el('ownerLibrary').querySelector('.assign').click();
  el('pageTitle').value='Vorschau zuhause';el('pageTitle').dispatchEvent(new Event('input'));el('includeQuestions').click();
  el('saveDraft').click();await wait(()=>el('saveState').textContent.includes('Browser-Tab gespeichert'),'Lokal speichern');
  const old=doc();frame.contentWindow.location.reload();await wait(()=>doc()!==old&&ready(),'Lokaler Entwurf nach Neuladen');
  check(el('pageTitle').value==='Vorschau zuhause'&&el('ownerSlots').textContent.includes('Küstenbild'),'Lokale Belegung und Titel');
  el('ownerPreview').click();await wait(()=>el('ownerPreviewDialog').open,'Lokale Produktvorschau');
  const body=el('ownerPreviewBody');
  check(body.textContent.includes('0,69')&&body.textContent.includes('19 Credits'),'Preis aus eigenem Medium');
  check(body.textContent.includes('Küstenfreund')&&!body.textContent.includes('Privater Kontoname'),'Nur öffentlicher Name');
  check(body.textContent.includes('Am Strand.')&&body.querySelector('.shop-listen'),'Freigegebener Text und Originalaufnahme');
  el('ownerPreviewDialog').querySelector('[data-close]').click();
  el('pageTitle').value='Noch nicht gespeicherter Titel';el('pageTitle').dispatchEvent(new Event('input'));
  el('styleTab').click();el('ownerPreview').click();await wait(()=>el('ownerPreviewDialog').open,'Ungesicherte Fassung öffnen');
  el('ownerPreviewBody').querySelector('.buy-media').click();el('ownerPreviewBody').querySelector('.basket-checkout').click();
  await wait(()=>frame.contentWindow.location.pathname==='/kasse.html'&&el('purchaseDialog')?.querySelector('.checkout-form'),'Lokale Fassung an der Kasse');
  const link=el('checkoutBack').href;
  frame.contentWindow.location.replace(link);
  await wait(()=>el('ownerPreviewDialog')?.open&&el('ownerPreviewBody').querySelector('.shop-cart-count')?.textContent==='1','Direkte Rückkehr zum lokalen Entwurf');
  check(el('pageTitle').value==='Noch nicht gespeicherter Titel'&&!el('saveDraft').disabled&&!el('style').hidden,'Ungespeicherten Titel und Bearbeitungsschritt erhalten');

}

async function premiumGrantScenario(){
  const frame=document.querySelector('iframe'),el=id=>frame.contentDocument.getElementById(id);
  async function wait(predicate){
    for(let i=0;i<450;i++){if(predicate())return;await new Promise(r=>setTimeout(r,20));}
    throw Error('Premiumformular: '+el('status')?.textContent);
  }
  await wait(()=>el('desk')&&!el('desk').hidden&&!el('gifts').hidden);
  const form=el('giftForm');
  form.operation.value='premium';form.operation.dispatchEvent(new Event('change'));
  for(const width of [320,900]){
    frame.width=width;
    const box=form.giftCount.getBoundingClientRect();
    if(!box.width||box.right>frame.contentWindow.innerWidth||form.credits.getBoundingClientRect().width)throw Error('Monatsfeld '+width);
  }
  form.recipient.value='member@example.test';form.giftCount.value='2';
  frame.contentWindow.confirm=message=>message.includes('2 Monate')&&message.includes(form.recipient.value);
  form.requestSubmit();form.requestSubmit();
  await wait(()=>el('walletLog').textContent.includes('2 Monate'));
  if(!el('status').textContent.includes('Geschenktes Premium bis')||form.operation.value!=='gift'||form.credits.disabled||!form.giftCount.disabled){
    throw Error('Bestätigung, Verlauf oder Wechsel zurück zu Credits fehlt');
  }
  const previous=frame.contentDocument;
  frame.contentWindow.location.reload();
  await wait(()=>frame.contentDocument!==previous&&el('walletLog')?.textContent.includes('member@example.test'));
  const filter=el('historyOperation');
  for(const operation of [...filter.options].map(option=>option.value)){
    filter.value=operation;
    filter.dispatchEvent(new Event('change',{bubbles:true}));
    const email=(operation==='premium'?'member':operation)+'@example.test';
    await wait(()=>el('walletLog').rows.length===1&&el('walletLog').rows[0].cells[el('walletLog').rows[0].cells.length-1].textContent===email);
    const cells=el('walletLog').rows[0].cells;
    const value={premium:'+2 Monate',gift:'+1.000',debit:'−100'}[operation];
    if(cells.length!==(operation==='premium'?4:value?3:2))throw Error('Spalten: '+operation);
    if(value&&(cells[0].textContent!==value||frame.contentWindow.getComputedStyle(cells[0]).color!==
      (operation==='debit'?'rgb(255, 166, 170)':'rgb(160, 229, 180)')))throw Error('Zahl oder Farbe: '+operation);
    if(el('walletLog').textContent.includes(filter.selectedOptions[0].textContent))throw Error('Doppelte Aktion: '+operation);
  }
}

async function adminCheckoutScenario(){
  const frame=document.querySelector('iframe'),doc=()=>frame.contentDocument,el=id=>doc().getElementById(id);
  async function wait(predicate,message){
    for(let i=0;i<450;i++){if(predicate())return;await new Promise(r=>setTimeout(r,24));}
    throw Error(message+' '+(el('status')?.textContent||''));
  }
  const check=(value,msg)=>{if(!value)throw Error(msg);};
  const ready=()=>el('desk')&&!el('desk').hidden;
  await wait(ready,'Test-Admin laden');
  const key='hauau.campaignDraft.hauau-dev.local-owner';
  const fixture={id:crypto.randomUUID(),copyVersion:1,genre:'pop',fields:{seatLimit:'4',title:'Vier Platzkäufe',description:'',color:'#ff2376',layout:'grid',
    paid:false,facebookBudget:'333.33',instagramBudget:'333.33',discount:'0'},items:[0,0,1,1].map((n,i)=>({
    avatarId:'a',mediaType:'image',documentId:'a'+n,mediaId:'a'+n,version:'v1',ownerId:'local-owner',
    name:['Küstenbild','Wald'][n],draftSeat:i+1,cents:29,currency:'eur',creditPriceEurCents:19
  }))};
  sessionStorage.setItem(key,JSON.stringify(fixture));
  const initial=doc();frame.contentWindow.location.reload();await wait(()=>doc()!==initial&&ready(),'Isolierten Testentwurf öffnen');
  const fields=doc().querySelector('.look-copy-fields');
  for(const width of [390,900]){
    frame.width=width;
    for(const id of ['headerLead','headerAccent','description']){
      const box=el(id).getBoundingClientRect(),row=fields.getBoundingClientRect();
      check(row.width>0&&Math.abs(box.width-row.width)<1&&Math.abs(box.left-row.left)<1,'Volle Textfeldbreite bei '+width);
    }
  }
  const swatch=el('pick-edge');swatch.value='#445566';swatch.dispatchEvent(new Event('input'));
  check(JSON.parse(sessionStorage.getItem(key)).look.colors[5]==='#445566','Palette sofort im Entwurf gespeichert');
  const editing=doc();frame.contentWindow.location.reload();await wait(()=>doc()!==editing&&ready(),'Admin-Entwurf erneut öffnen');
  check(el('pick-edge').value==='#445566','Automatisch gespeicherte Farbe nach Reload');
  el('resetPalette').click();
  check(JSON.parse(sessionStorage.getItem(key)).look.colors[5]==='#e72bd4','Standardfarben im Entwurf gespeichert');
  const draftBeforePreview=sessionStorage.getItem(key);
  el('lookPreview').click();await wait(()=>el('previewDialog')?.open,'Admin-Landingpage öffnen');
  const shop=()=>el('preview');
  const flag=shop().querySelector('.shop-language select');
  flag.value='en';flag.dispatchEvent(new Event('change'));
  await wait(()=>el('paletteSample').querySelector('.sample-lead').textContent==='Exclusive media with'&&el('paletteSample').querySelector('.sample-cta').textContent==='Add to cart','Sprachwahl der Admin-Vorschau gilt auch für das Demobild');
  flag.value='de';flag.dispatchEvent(new Event('change'));
  await wait(()=>el('paletteSample').lang==='de'&&el('paletteSample').querySelector('.sample-cta').textContent==='In den Warenkorb','Zurück zur deutschen Admin-Vorschau');
  for(const [index,tab] of [...shop().querySelectorAll('.shop-tab')].entries()){
    tab.click();shop().querySelectorAll('.buy-media')[index].click();
  }
  shop().querySelector('.basket-checkout').click();
  await wait(()=>frame.contentWindow.location.pathname==='/kasse.html'&&el('purchaseDialog')?.querySelector('form'),'Vier Plätze in der Kasse');
  const purchases=[...el('purchaseDialog').querySelectorAll('.checkout-line-name')].map(row=>row.textContent);
  check(purchases.length===4&&purchases[0].includes('1')&&purchases[1].includes('Küstenbild')&&purchases[3].includes('Wald'),'Vier einzeln aufgelistete Plätze');
  // New product-price-v2 checkouts charge exactly four prices, with no legacy surcharge.
  check(el('purchaseDialog').querySelector('.checkout-total strong').textContent.replace(/\s/g,'')==='1,16€','Gesamtbetrag der vier Produkte');
  const amounts=[...el('purchaseDialog').querySelectorAll('.checkout-lines li strong')];
  check(amounts.length===4&&amounts.every(e=>e.textContent.replace(/\s/g,'')==='0,29€')&&!el('purchaseDialog').textContent.includes('0,27'),'Vier Endpreise ohne Altgebühr');
  const order=new URL(frame.contentWindow.location.href).searchParams.get('preview');
  const payload=JSON.parse(sessionStorage.getItem('hauau.checkout.preview.'+order));
  check(payload.items.every((i,n)=>i.position===n+1&&i.cents===29&&!i.avatarId&&!i.ownerId&&!i.mediaUrl),'Datensparsame Vorschau');
  el('purchaseDialog').querySelector('input[value=stripe]').click();
  el('purchaseDialog').querySelector('input[type=checkbox]').click();
  el('purchaseDialog').querySelector('.checkout-submit').click();
  await wait(()=>el('purchaseDialog')?.querySelector('a')?.textContent==='Rechnung als PDF herunterladen','PDF nach bestätigter Testzahlung');
  check(el('purchaseDialog').querySelector('a').href==='https://pay.stripe.com/invoice/local-test/pdf','Stripe-Rechnung der Bestellung');
  frame.contentWindow.history.back();
  await wait(()=>el('previewDialog')?.open&&shop().querySelector('.shop-cart-count')?.textContent==='4','Admin-Zurück mit gefülltem Warenkorb');
  // Exercise restoration after BFCache is unavailable, not only a surviving DOM.
  const returning=doc();frame.contentWindow.location.reload();
  await wait(()=>doc()!==returning&&el('previewDialog')?.open&&shop().querySelector('.shop-cart-count')?.textContent==='4','Wiederherstellung ohne Seitencache');
  check(shop().querySelectorAll('.shop-tab')[3].getAttribute('aria-pressed')==='true','Platz 4 bleibt aktiv');
  check(el('title').value==='Vier Platzkäufe'&&sessionStorage.getItem(key)===draftBeforePreview,'Testentwurf unverändert');
  el('closePreview').click();
  check(!el('genreTabs')&&!el('topicInput')&&el('sceneOptions')&&el('templates'),'Ein Hintergrundeditor und gespeicherte Vorlagen');
  const palette=['#101122','#202233','#eeeeff','#a11234','#bb2255','#cc4488'];
  const roles=['surface','panel','text','accent','glow','edge'];
  const textColors={lead:'#123456',accent:'#654321',subline:'#225566'};
  function color(input,value){input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));}
  roles.forEach((role,index)=>color(el('pick-'+role),palette[index]));
  for(const [key,value] of Object.entries(textColors))color(el(key+'Color').firstElementChild,value);
  await wait(()=>el('landingSaveState').textContent==='Gestaltung für diese Landingpage gespeichert.','Serverbestätigung');
  sessionStorage.clear();localStorage.clear();
  const prior=doc();frame.contentWindow.location.reload();await wait(()=>doc()!==prior&&ready(),'Neue Sitzung ohne Browserdaten');
  check(el('title').value==='Vier Platzkäufe','Zugehörige Landingpage aus dem Backend');
  roles.forEach((role,index)=>check(el('pick-'+role).value===palette[index],'Gespeicherte Seitenfarbe '+role));
  for(const [key,value] of Object.entries(textColors))check(el(key+'Color').firstElementChild.value===value,'Gespeicherte Textfarbe '+key);
}

async function coldStartScenario(){
  const frame=document.querySelector('iframe');
  for(const [path,title] of [['creator-landing.html','Meine Landingpages'],['promotion.html','Kampagnenangebote']]){
    const loaded=new Promise(resolve=>frame.addEventListener('load',resolve,{once:true}));
    frame.src='/'+path+'?reload=1';
    await loaded;
    const doc=frame.contentDocument,bar=doc.querySelector('.owner-bar'),h=bar?.querySelector('h1');
    if(h?.textContent!==title||!bar.querySelector('button').getClientRects().length)throw Error('App-Kopf vor der Anmeldung fehlt: '+title);
    if(Math.abs(h.getBoundingClientRect().left+h.getBoundingClientRect().right-doc.documentElement.clientWidth)>2)throw Error('Seitentitel beim Start versetzt: '+title);
    if([doc.querySelector('main > header'),doc.querySelector('.campaign-footer')].some(el=>el?.getClientRects().length))throw Error('Alter Kopf oder Footer beim Start sichtbar');
    const child=frame.contentWindow;
    let menuClicks=0,selectedUrl;
    frame.addEventListener('hauau-owner-menu',()=>menuClicks++,{once:true});
    frame.addEventListener('hauau-owner-location',e=>{selectedUrl=e.detail;},{once:true});
    doc.querySelector('.owner-menu-toggle').click();
    child.hauauOwnerShell.locationChanged();
    if(menuClicks!==1||selectedUrl!==frame.src||doc.querySelector('#ownerMenu,.owner-tabs,iframe')){
      throw Error('Die eingebettete Seite muss den vorhandenen App-Drawer öffnen: '+path);
    }
  }
}

async function unavailableScenario(){
  const frame=document.querySelector('iframe'),el=id=>frame.contentDocument.getElementById(id);
  for(let i=0;i<250;i++){
    if(el('reloadWorkspace')&&!el('reloadWorkspace').hidden&&el('workspace').hidden){
      const doc=frame.contentDocument;
      if(doc.querySelector('a[href*="kampagnen-admin"]'))throw Error('Nutzereditor verlinkt die Administration');
      let menu=false;
      frame.addEventListener('hauau-owner-menu',()=>{menu=true;},{once:true});
      doc.querySelector('.owner-menu-toggle').click();
      if(!menu||doc.querySelector('#ownerMenu,.owner-tabs,iframe'))throw Error('Vorhandenes App-Menü nach Ladefehler nicht erreichbar');
      frame.contentWindow.location.assign('/kasse.html?preview=00000000-0000-4000-8000-000000000001');
      break;
    }
    await new Promise(r=>setTimeout(r,20));
  }
  for(let i=0;i<250;i++){
    if(el('checkoutBack')?.pathname==='/creator-landing.html')return;
    await new Promise(r=>setTimeout(r,20));
  }
  throw Error('Fehlende Vorschau muss zum Nutzereditor zurückführen');
}

async function upgradeScenario(){
  const frame=document.querySelector('iframe'),doc=()=>frame.contentDocument,el=id=>doc().getElementById(id);
  async function wait(predicate,message){
    for(let i=0;i<400;i++){if(predicate())return;await new Promise(r=>setTimeout(r,20));}
    throw Error(message+' '+(el('status')?.textContent||''));
  }
  const ready=()=>el('workspace')&&!el('workspace').hidden&&!el('workspace').inert;
  function set(id,value,event='input'){el(id).value=value;el(id).dispatchEvent(new Event(event,{bubbles:true}));}
  const check=(value,msg)=>{if(!value)throw Error(msg);};
  await wait(ready,'Lokalen Editor laden');
  set('slotCount','2','change');el('ownerLibrary').querySelector('.assign').click();
  set('pageTitle','Lokaler Entwurf');set('headerLead','Nur meine Küste');el('saveDraft').click();
  await wait(()=>ready()&&el('saveState').textContent.includes('Browser-Tab gespeichert'),'Lokal gespeicherte Fassung');
  const pageId=el('creatorPages').value,prefix='hauau.creatorDraft.hauau-dev.local-owner.';
  const saved=JSON.parse(sessionStorage.getItem(prefix+'local-pages'));
  const collision={...saved[0],id:'other-server-page',design:{...saved[0].design,title:'Alte lokale Fassung'}};
  sessionStorage.setItem(prefix+'local-pages',JSON.stringify([...saved,collision]));
  sessionStorage.setItem(prefix+collision.id,JSON.stringify({...collision,origin:'browser',browserRevision:collision.revision}));
  // A separate unsaved edit is deliberately left in session storage at the saved local revision.
  set('pageTitle','Noch nicht gespeichert');set('pageLanguage','fr');
  await fetch('/test-upgrade',{method:'POST',body:JSON.stringify({id:pageId})});
  const old=doc();frame.contentWindow.location.reload();
  await wait(()=>doc()!==old&&ready(),'Serverversion nach dem Upgrade');
  check(el('localNotice').hidden&&!el('saveDraft').disabled,'Lokal gebliebene Seite bearbeitbar');
  check(el('pageTitle').value==='Noch nicht gespeichert'&&el('headerLead').value==='Nur meine Küste','Passende ausstehende Texte');
  check(el('ownerSlots').children.length===2&&el('ownerSlots').children[0].textContent.includes('Küstenbild'),'Belegung übernommen');
  // Previewing in a non-default language must not persist the local draft.
  el('ownerPreview').click();await wait(()=>el('ownerPreviewDialog').open,'Private Vorschau');el('ownerPreviewDialog').querySelector('[data-close]').click();
  await wait(ready,'Vorschau verlassen');
  const count=async()=>Number(await (await fetch('/test-write-count')).text());
  check(await count()===0,'Ungefragter Schreibvorgang');
  set('pageTitle','Fassung für den Server');el('saveDraft').click();await wait(()=>ready()&&el('saveDraft').disabled,'Ausdrücklich auf dem Server speichern');
  check(await count()===1,'Genau eine ausdrückliche Speicherung');
  check(!sessionStorage.getItem(prefix+pageId)&&!JSON.parse(sessionStorage.getItem(prefix+'local-pages')||'[]').some(p=>p.id===pageId),'Lokale Fassung bereinigt');
  const other=el('creatorPages').querySelector('option[value="other-server-page"]');
  check(other,'Parallel existierende Serverfassung wieder öffnen');set('creatorPages',other.value,'change');
  await wait(()=>el('pageTitle').value==='Server hat Vorrang','Priorität der vorhandenen Serverfassung');
}

async function normalEntryScenario(mode){
  const frame=document.querySelector('iframe');
  const expectedHash=mode==='guest'?'#/sign-in':'';
  let clickedLogout=false;
  for(let i=0;i<480;i++){
    const doc=frame.contentDocument;
    if(mode==='admin-logout'&&!clickedLogout&&doc?.querySelector('#desk:not([hidden])')){
      doc.querySelector('#account summary').click();
      doc.querySelector('#account button').click();
      clickedLogout=true;
    }
    if(doc?.getElementById('app-entry')){
      const url=new URL(frame.contentWindow.location.href);
      if(mode==='admin-logout'&&!clickedLogout)throw Error('Die Admin-Sitzung wurde nicht über das Menü beendet');
      if(url.pathname!=='/'||url.search||url.hash!==expectedHash)throw Error('Unerwartetes Ziel: '+url);
      return;
    }
    await new Promise(resolve=>setTimeout(resolve,20));
  }
  throw Error('Normaler App-Einstieg wurde nicht geöffnet');
}

async function directOwnerEntryScenario(){
  for(const [href,throughFrame] of [['/creator-landing.html?page=mein-entwurf&lang=fr#auswahl',false],
    ['/promotion.html?offer=frueheres-angebot&lang=en#bedingungen',true]]){
    const target=throughFrame?'/unmarked-frame?destination='+encodeURIComponent(href):href;
    const tab=window.open(target,'_blank');
    if(!tab)throw Error('Test-Tab fehlt');
    try{
      let arrived=false;
      for(let i=0;i<300;i++){
        if(tab.document.getElementById('app-entry')){arrived=true;break;}
        await new Promise(r=>setTimeout(r,20));
      }
      if(!arrived||tab.location.pathname!=='/'||tab.location.hash!=='#'+href||tab.document.querySelector('iframe')){
        throw Error('App-Einstieg muss die vollständige Adresse übernehmen: '+href);
      }
    }finally{tab.close();}
  }
}

async function twoTabsScenario(){
  const first=document.querySelector('iframe');
  const field=(frame,id)=>frame.contentDocument.getElementById(id);
  const ready=frame=>frame&&field(frame,'workspace')&&!field(frame,'workspace').hidden&&!field(frame,'workspace').inert;
  const check=(value,message)=>{if(!value)throw Error(message);};
  async function wait(until,message){
    for(let i=0;i<400;i++){if(until())return;await new Promise(resolve=>setTimeout(resolve,25));}
    throw Error(message);
  }
  function enter(frame,id,value,event='input'){
    const input=field(frame,id);input.value=value;
    input.dispatchEvent(new Event(event,{bubbles:true}));
  }
  await wait(()=>ready(first),'Ersten Editor laden');
  enter(first,'slotCount','1','change');
  field(first,'ownerLibrary').querySelector('.assign').click();
  field(first,'styleTab').click();enter(first,'pageTitle','Gemeinsamer Entwurf');
  field(first,'saveDraft').click();
  await wait(()=>ready(first)&&field(first,'saveDraft').disabled,'Ersten Entwurf speichern');
  const page=field(first,'creatorPages').value;
  const other=window.open('/editor-tab?page='+encodeURIComponent(page),'_blank');
  check(other,'Zweiten Tab öffnen');
  try{
    await wait(()=>ready(other.document.querySelector('iframe')),'Zweiten Editor laden');
    const second=other.document.querySelector('iframe');
    check(first.contentWindow.top!==second.contentWindow.top,'Zwei unabhängige Browser-Tabs');
    const originals=[first.contentDocument,second.contentDocument];
    field(second,'styleTab').click();
    const title=field(second,'pageTitle'),raw='  Lokaler Titel in Arbeit  ';
    title.focus();enter(second,'pageTitle',raw);title.setSelectionRange(3,9);
    field(first,'selectionTab').click();field(first,'includeQuestions').click();field(first,'saveDraft').click();
    await wait(()=>field(second,'includeQuestions').checked,'Externe Einwilligung im offenen zweiten Editor übernehmen');
    check(title.value===raw&&title.selectionStart===3&&title.selectionEnd===9,'Rohtext und Textauswahl erhalten');
    check(second.contentDocument.activeElement===title&&!field(second,'style').hidden,'Fokus und Stilvorschau erhalten');
    field(second,'saveDraft').click();
    await wait(()=>field(first,'pageTitle').value===raw.trim(),'Titel gegen den aktuellen Serverstand sichern');

    enter(second,'pageTitle','Mein Konflikttext');
    field(first,'includeQuestions').click();field(first,'styleTab').click();
    enter(first,'pageTitle','Titel aus erstem Tab');field(first,'saveDraft').click();
    await wait(()=>!field(second,'includeQuestions').checked,'Andere Feldänderung auch beim Titelkonflikt übernehmen');
    check(title.value==='Mein Konflikttext'&&!field(second,'saveDraft').hidden&&!field(second,'saveDraft').disabled,'Eigene Eingabe bis zum ausdrücklichen Sichern behalten');
    check(field(first,'pageTitle').value==='Titel aus erstem Tab','Bestätigten Titel im ersten Tab behalten');
    const conflictMessage=field(second,'saveState').textContent;
    second.contentWindow.confirm=()=>true;enter(second,'creatorPages','ohne-medien','change');
    await wait(()=>ready(second)&&field(second,'status').textContent.includes('Mediathek offline'),'Fehler beim Medienabruf des Zielentwurfs');
    check(field(second,'saveState').textContent===conflictMessage&&title.value==='Mein Konflikttext','Ungelösten Konflikt der bisherigen Seite erhalten');
    field(second,'saveDraft').click();
    await wait(()=>field(first,'pageTitle').value==='Mein Konflikttext','Bewusst gesicherten Konflikttext übernehmen');

    field(first,'selectionTab').click();field(first,'includeQuestions').click();
    enter(second,'pageTitle','Gleichzeitig gesichert');
    field(first,'saveDraft').click();field(second,'saveDraft').click();
    await wait(()=>ready(first)&&ready(second)&&field(first,'pageTitle').value==='Gleichzeitig gesichert'&&
      field(second,'includeQuestions').checked&&field(first,'saveDraft').disabled&&field(second,'saveDraft').disabled,
      'Beide unabhängigen Änderungen trotz gleichzeitiger Sicherung übernehmen');
    first.contentWindow.confirm=()=>true;field(first,'publishPage').click();
    await wait(()=>!field(second,'publicActions').hidden&&field(second,'publishPage').disabled,'Veröffentlichung derselben Fassung im zweiten Tab anzeigen');

    enter(second,'creatorPages','zurueckgezogen','change');
    await wait(()=>ready(second)&&field(second,'status').textContent.includes('nicht gefunden'),'Fehlgeschlagener Entwurfswechsel');
    enter(first,'pageTitle','Nach fehlgeschlagenem Wechsel');field(first,'saveDraft').click();
    await wait(()=>field(second,'pageTitle').value==='Nach fehlgeschlagenem Wechsel','Offenen Entwurf nach fehlgeschlagenem Wechsel weiter synchronisieren');

    function assign(frame,position,media){
      field(frame,'ownerSlots').children[position].querySelector('.seat-action').click();
      field(frame,'ownerLibrary').querySelectorAll('.assign')[media].click();
    }
    enter(first,'slotCount','4','change');
    for(const i of [1,2,3])assign(first,i,0);
    field(first,'saveDraft').click();
    await wait(()=>field(second,'ownerSlots').children.length===4,'Vier Plätze im zweiten Tab');
    field(second,'selectionTab').click();assign(second,3,1);
    assign(first,1,1);enter(first,'slotCount','3','change');field(first,'saveDraft').click();
    const hasWald=(frame,i)=>field(frame,'ownerSlots').children[i]?.textContent.includes('Wald');
    await wait(()=>hasWald(second,1)&&hasWald(second,3)&&!field(second,'saveDraft').hidden,'Geänderten Platz 2 und lokalen Platz 4 behalten');
    field(second,'saveDraft').click();
    await wait(()=>hasWald(first,1)&&hasWald(first,3),'Beide geänderten Plätze gegen aktuellen Serverstand sichern');

    field(first,'styleTab').click();field(second,'styleTab').click();
    const win=second.contentWindow,decode=win.HTMLImageElement.prototype.decode,json=win.Response.prototype.json;
    const decoding=Promise.withResolvers(),release=Promise.withResolvers(),arrived=Promise.withResolvers();
    win.HTMLImageElement.prototype.decode=async function(){
      if(this.src.endsWith('theme-3.png')){decoding.resolve();await release.promise;}
      return decode.call(this);
    };
    win.Response.prototype.json=async function(){
      const value=await json.call(this);
      if(this.url.endsWith('/local-call')&&value.id===page&&value.design?.look?.lead==='Externer Vorspann'){
        // Schedule after the callable's fulfillment microtasks, with the image still decoding.
        setTimeout(arrived.resolve,0);
      }
      return value;
    };
    try{
      field(second,'sceneOptions').querySelectorAll('button')[1].click();await decoding.promise;
      enter(first,'headerLead','Externer Vorspann');enter(first,'pick-accent','#123456');
      await arrived.promise;
    }finally{
      release.resolve();win.HTMLImageElement.prototype.decode=decode;win.Response.prototype.json=json;
    }
    const scene=frame=>field(frame,'paletteSample').style.getPropertyValue('--shop-scene');
    await wait(()=>scene(second).includes('theme-3.png')&&field(second,'headerLead').value==='Externer Vorspann'&&
      !field(second,'saveDraft').hidden,'Laufende Szenenauswahl bei externer Palette und Überschrift behalten');
    check(field(second,'pick-accent').value!=='#123456','Lokale Szene mit ihrer eigenen Palette behalten');
    field(second,'saveDraft').click();await wait(()=>scene(first).includes('theme-3.png'),'Gewählte Szene übernehmen');

    // The saved reference stays identical; its availability changes before the other tab reads the new revision.
    await fetch('/retire-after-save',{method:'POST'});
    enter(first,'pageTitle','Quelle widerrufen');field(first,'saveDraft').click();
    await wait(()=>field(second,'pageTitle').value==='Quelle widerrufen'&&field(second,'publishPage').disabled,'Entzogene Quelle sperrt Veröffentlichung');
    check(!field(second,'ownerSlots').children[0].querySelector('img')&&!field(second,'ownerLibrary').textContent.includes('Küstenbild'),'Widerrufene Bildquelle aus Platz und Bibliothek nehmen');
    enter(second,'pageTitle','Private ausstehende Texteingabe');
    field(second,'stylePreview').click();
    const workKey='hauau.creatorDraft.hauau-dev.local-owner.'+page;
    await wait(()=>field(second,'ownerPreviewDialog').open&&win.sessionStorage.getItem(workKey),'Ausstehende Arbeitskopie mit geöffneter Vorschau');
    await fetch('/deny-next-draft-read',{method:'POST'});
    field(first,'selectionTab').click();
    for(const i of [0,2])field(first,'ownerSlots').children[i].querySelector('.clear-slot').click();
    field(first,'saveDraft').click();
    await wait(()=>field(second,'workspace').hidden&&field(second,'status').textContent.includes('Zugriff entzogen'),'Serverseitig verweigerten Zugriff anzeigen');
    check(!title.value&&!field(second,'ownerPreviewDialog').open&&!field(second,'ownerPreviewBody').hasChildNodes()&&
      !field(second,'ownerSlots').hasChildNodes()&&!field(second,'ownerLibrary').hasChildNodes()&&!win.sessionStorage.getItem(workKey),
      'Private Texte, Arbeitskopie, Medien und Vorschau nach explizitem Rechteentzug verwerfen');
    check(first.contentDocument===originals[0]&&second.contentDocument===originals[1],'Beide ursprünglichen Editordokumente erhalten');
  }finally{other.close();}
}

async function refreshScenario(){
  const frame=document.querySelector('iframe'),el=id=>frame.contentDocument?.getElementById(id);
  const ready=()=>el('workspace')&&!el('workspace').hidden&&!el('workspace').inert;
  async function wait(check,message){
    for(let i=0;i<450;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,20));}
    throw Error(message+' · '+(el('status')?.textContent||''));
  }
  function title(value){el('pageTitle').value=value;el('pageTitle').dispatchEvent(new Event('input',{bubbles:true}));}
  async function refresh(denied=false){
    await fetch('/refresh-round'+(denied?'?denied=1':''),{method:'POST'});
    const old=frame.contentDocument;frame.contentWindow.location.reload();
    await wait(()=>frame.contentDocument!==old&&(denied?el('status')?.textContent==='Zugriff entzogen':ready()),'Entwurf direkt neu laden');
  }
  await wait(ready,'Leeren Editor öffnen');
  el('ownerLibrary').querySelector('.assign').click();el('ownerSlots').querySelectorAll('.seat-action')[2].click();
  el('styleTab').click();title('Gespeicherte Küste');el('saveDraft').click();
  await wait(()=>ready()&&el('saveDraft').hidden,'Erste Revision speichern');
  const key='hauau.creatorDraft.hauau-dev.local-owner.'+el('creatorPages').value;
  await refresh();
  const selected=()=>el('ownerSlots').querySelectorAll('.seat-action')[2].getAttribute('aria-pressed')==='true';
  if(el('style').hidden||!selected()||el('pageTitle').value!=='Gespeicherte Küste'||!el('saveDraft').hidden){
    throw Error('Gespeicherten Entwurf mit zuletzt geöffnetem Schritt und Platz erhalten');
  }
  if(!el('ownerSlots').firstElementChild.textContent.includes('Küstenbild')||el('ownerLibrary').textContent.includes('Küstenbild')){
    throw Error('Autorisiertes Platzmedium außerhalb der ersten Mediathekseite anzeigen');
  }
  const pending='  Noch in Bearbeitung  ';title(pending);
  await refresh();
  if(el('pageTitle').value!==pending||el('saveDraft').hidden||el('style').hidden||!selected()||!sessionStorage.getItem(key)){
    throw Error('Ungespeicherte Eingabe samt Leerzeichen, Schritt und Platz erhalten');
  }
  await refresh(true);
  if(!el('workspace').hidden||sessionStorage.getItem(key)||el('pageTitle').value){
    throw Error('Entzogenen Entwurf und lokale Arbeitskopie nach Refresh verwerfen');
  }
}

async function writeAccessScenario(){
  const frame=document.querySelector('iframe');
  const el=id=>frame.contentDocument.getElementById(id);
  async function wait(predicate,message){
    for(let i=0;i<400;i++){if(predicate())return;await new Promise(r=>setTimeout(r,20));}
    throw Error(message);
  }
  function enter(id,value,event='input'){
    el(id).value=value;el(id).dispatchEvent(new Event(event,{bubbles:true}));
  }
  const ready=()=>el('workspace')&&!el('workspace').hidden&&!el('workspace').inert;
  async function deny(action,revoke=false){
    await fetch('/refuse-write?action='+action+'&revoke='+revoke,{method:'POST'});
  }
  await wait(ready,'Entwurf laden');const doc=frame.contentDocument;frame.contentWindow.confirm=()=>true;
  enter('slotCount','1','change');el('ownerLibrary').querySelector('.assign').click();
  el('styleTab').click();enter('pageTitle','Eigener Entwurf');
  await deny('saveCreatorDraft');el('saveDraft').click();
  await wait(()=>ready()&&el('status').textContent==='Aktion gesperrt','Schreibsperre auch vor der ersten Revision behandeln');
  if(el('pageTitle').value!=='Eigener Entwurf'||el('saveDraft').disabled)throw Error('Ersten Entwurf bei bestätigtem Avatarzugriff behalten');
  el('saveDraft').click();
  await wait(()=>ready()&&el('saveDraft').disabled,'Entwurf anlegen');
  const title='  Private Änderung  ',key='hauau.creatorDraft.hauau-dev.local-owner.'+el('creatorPages').value;
  enter('pageTitle',title);
  await deny('saveCreatorDraft');el('saveDraft').click();
  await wait(()=>ready()&&el('status').textContent==='Aktion gesperrt','Schreibsperre beim Sichern melden');
  if(el('pageTitle').value!==title||el('saveDraft').disabled||!sessionStorage.getItem(key))throw Error('Privaten Text nach Schreibsperre behalten');
  el('saveDraft').click();await wait(()=>ready()&&el('saveDraft').disabled,'Erneut sichern');
  await deny('publishCreator');el('publishPage').click();
  await wait(()=>ready()&&el('status').textContent==='Aktion gesperrt','Gesperrte Veröffentlichung bei lesbarem Entwurf melden');
  if(el('pageTitle').value.trim()!==title.trim()||el('publishPage').disabled||!el('publicActions').hidden)throw Error('Lesbaren Entwurf nach Verbot erhalten');
  for(const [action,control] of [['publishCreator','publishPage'],['saveCreatorDraft','saveDraft']]){
    if(action==='saveCreatorDraft')enter('pageTitle','Letzte private Eingabe');
    await deny(action,true);el(control).click();
    await wait(()=>el('workspace').hidden&&el('status').textContent==='Zugriff entzogen','Zugriffsverlust nach '+action+' feststellen');
    if(el('pageTitle').value||el('ownerSlots').hasChildNodes()||el('ownerLibrary').hasChildNodes()||sessionStorage.getItem(key)){
      throw Error('Entzogenen Entwurf nach '+action+' entfernen');
    }
    if(action==='publishCreator'){
      el('reloadWorkspace').click();await wait(ready,'Nach erneuter Autorisierung wieder öffnen');
    }
  }
  if(frame.contentDocument!==doc)throw Error('Unverändertes Editordokument erwartet');
}

function fixture(mode){
  const avatars=['a','b'].map(avatarId=>({avatarId,owner:'Privater Kontoname '+avatarId}));
  const media={a:['Küstenbild','Wald'],b:['Blüte']};
  const rows=id=>media[id].map((name,i)=>({name,avatarId:id,documentId:id+i,mediaId:id+i,mediaType:'image',version:'v1',publicName:'Küstenfreund',...(i&&{thumbnail:'campaign-art/theme-3.png'}),cents:29,currency:'eur',creditPriceEurCents:19,
    questions:[{id:'q1',revision:1,question:'Wo war das?',answer:'Am Strand.',audio:true}]}));
  const drafts=new Map(),published=new Map(),calls=[],adminDesigns=new Map();
  let lastAdminPage;
  let upgraded=false;
  function upgrade(){
    upgraded=true;
    drafts.set('other-server-page',{id:'other-server-page',revision:1,publishedRevision:0,avatarId:'a',
      design:{title:'Server hat Vorrang',language:'de',look:{scene:'coast'}},items:[null],includeQuestions:false});
  }
  let timelineDraft;
  const booked={id:'paid',item:'Alter Track',state:'blocked',packageSize:1000,remaining:875,quote:{cents:1500},
    spent:1500,metrics:{view:125},start:Date.UTC(2030,0,10),slot:0,creativeRevision:0};
  function request({name,input}){
    calls.push({name,input});
    if(mode==='admin'&&name==='getMediaOfferPreview')return {url:'/campaign-art/theme-3.png'};
    if(mode==='live'&&name==='getMediaOfferPreview'){
      assert.equal(input.creatorPreview,true);assert.equal(input.version,'v1');assert.equal(input.adminPreview,undefined);
      return {url:'/campaign-art/theme-3.png'};
    }
    if(name==='avatarPreparedContent'&&input.action==='audio')return {url:'/answer.wav',text:'Am Strand.'};
    if(name==='avatarPreparedContent'&&input.action==='list')return {items:input.scope?rows(input.avatarId)[0].questions:[]};
    if(name==='getPublicAvatars')return {items:[{id:input.id,firstName:'Privater Kontoname',firstNamePublic:false,nicknamePublic:true,nickname:'Küstenfreund'}]};
    if(name==='paidPromotion'&&input.action==='creatorAdStatus')return {price:{count:2,budget:50000,fee:3800,net:53800,revision:'1'},publishedRevision:1,booking:null};
    if(name==='timelineAdAction'){
      if(input.action==='list')return {revision:1,tracks:[{name:'Testtrack',slot:0,version:'v1'},{name:'Ersatztrack',slot:1,version:'v2'}],
        rows:timelineDraft?[timelineDraft,booked]:[booked],quote:{cents:1500},next:null};
      if(input.action==='reactivate'){
        assert.equal(booked.state,'blocked');
        assert.deepEqual([input.id,input.revision,input.previous,input.version,input.slot],['paid',1,0,'v2',1]);
        Object.assign(booked,{state:'active',creativeRevision:1,item:'Ersatztrack',slot:1});return {state:'active'};
      }
      if(input.action==='report'){
        assert.match(input.from,/^\d{4}-\d{2}-\d{2}$/);assert.match(input.to,/^\d{4}-\d{2}-\d{2}$/);
        return {days:[{date:'2030-01-10',view:2,reach:1}],ghostCount:1,ghostRevenueCents:0,next:null};
      }
      assert.equal(input.action,'save');assert.equal(input.packageSize,1000);assert.equal(input.slot,0);
      timelineDraft={...input,item:'Testtrack',start:Date.now(),signature:'saved',state:'draft',metrics:{},spent:0,returned:0};
      return {id:input.id,signature:'saved'};
    }
    assert.equal(name,'promotionAction');
    if(['creatorPreviewTranslation','previewTranslation'].includes(input.action)){
      if(input.action==='creatorPreviewTranslation')assert.equal(drafts.get(input.id)?.revision,input.revision);
      const translations={'Aus dem Master':'From the master','Für dich':'For you','Die Geschichte dahinter.':'The story behind it.'};
      return {translations:input.texts.map(text=>translations[text]||text)};
    }
    if(mode==='member'&&input.action==='role')return {role:'none'};
    if(mode==='premium'){
      if(input.action==='role')return {role:'principal'};
      if(input.action==='walletHistory')return {items:[...calls.filter(c=>c.input.action==='giftCredits').map(c=>({
        ...c.input,action:'premium',at:Date.now(),giftUntil:Date.UTC(2027,1,1),issuer:'principal'
      })),...['gift','debit','freeze','unfreeze','holdPayout','releasePayout'].map(action=>({
        action,at:Date.now(),email:action+'@example.test',credits:action==='debit'?100:1000
      }))],more:false};
      if(input.action==='payoutTariff')return {tariff:null};
      if(input.action==='giftCredits')return {id:input.id,months:input.months,giftUntil:Date.UTC(2027,1,1)};
    }
    if(mode==='admin'||mode==='premium'){
      if(input.action==='adminLandingDesign')return {draft:adminDesigns.get(input.id||lastAdminPage)||null};
      if(input.action==='saveAdminLandingDesign'){
        const old=adminDesigns.get(input.id);
        if(old?.edit===input.edit)return {revision:old.revision};
        assert.equal(input.revision,old?.revision||0);
        const revision=input.revision+1;lastAdminPage=input.id;
        adminDesigns.set(input.id,{id:input.id,page:input.page,revision,edit:input.edit});return {revision};
      }
      if(input.action==='role')return {role:'admin'};
      if(input.action==='templates')return {items:[]};
      if(input.action==='prices')return {revision:1,values:{ownerBudget:25000,ownerFee:1900,feeDiscount:0,audioPer100:2,sponsor:3900,packages:[]}};
      if(input.action==='previewMediaPrices')return input.items.map(i=>({...i,cents:29,currency:'eur',creditPriceEurCents:19,publicName:'Küstenfreund',questions:[]}));
      if(input.action==='testCardCheckout')return {paid:true,documents:[{kind:'invoice',url:'https://pay.stripe.com/invoice/local-test/pdf'}]};
    }
    if(mode!=='live'&&!upgraded&&(input.action==='creatorPages'||(mode==='unavailable'&&input.action==='myAvatars')))throw Error('Unknown action.');
    if(input.action==='myCampaignMedia')return {items:rows(input.avatarId).map(({name,avatarId,mediaType,documentId,mediaId,version})=>({name,avatarId,mediaType,documentId,mediaId,version,ownerId:'local-owner'}))};
    switch(input.action){
      case 'creatorPages': return {items:[...drafts.values()].map(d=>({...d,title:d.design.title})),master:{lead:'Aus dem Master',accentText:'Für dich',description:'Die Geschichte dahinter.'}};
      case 'myAvatars': return {items:avatars};
      case 'creatorMedia': return {items:rows(input.avatarId)};
      case 'creatorDraft': {const d=drafts.get(input.id);return {...d,items:d.items.map(i=>i&&rows(d.avatarId).find(row=>row.documentId===i.documentId))};}
      case 'saveCreatorDraft': {
        const old=drafts.get(input.id);
        if(input.revision!==(old?.revision||0))throw Object.assign(Error('Revision conflict'),{code:'functions/aborted'});
        for(const ref of input.items.filter(Boolean)){assert.equal(ref.avatarId,input.avatarId);assert.ok(rows(ref.avatarId).some(r=>r.documentId===ref.documentId&&r.version===ref.version));}
        const data={...input,revision:input.revision+1,publishedRevision:old?.publishedRevision||0};drafts.set(input.id,data);return data;
      }
      case 'publishCreator': {
        const d=drafts.get(input.id);assert.equal(d.revision,input.revision);d.publishedRevision=d.revision;published.set(d.id,structuredClone(d));return {...d,url:'/promotion.html?campaign='+d.id};
      }
      default: throw Error('Unerwarteter Aufruf '+input.action);
    }
  }
  return {request,published,drafts,calls,upgrade};
}

test('text colors with reordered keys match the same saved draft',async()=>{
  const {mergeDraft,same}=await import('../../web/creator-draft-merge.js');
  const base={textColors:{}},mine={textColors:{lead:'#111111',accent:'#222222'}};
  const remote={textColors:{accent:'#222222',lead:'#111111'}};
  const merged=mergeDraft(base,mine,remote);
  assert.equal(merged.conflict,false);
  assert.equal(same(merged.value,remote),true);
});

for(const [mode,flow,title] of [['cold',coldStartScenario,'both owner pages paint their centered app header before loading authentication'],['live',scenario,'creator edits own media and look, reopens a saved page, previews and publishes a separate revision'],
  ['tabs',twoTabsScenario,'two editor tabs merge confirmed changes in place while preserving unsaved input, focus and selection'],
  ['refresh',refreshScenario,'direct editor refresh overlaps independent reads, reuses authorized slot media and restores clean and dirty view state'],
  ['write-access',writeAccessScenario,'save and publish keep readable drafts on action refusal and clear them on denied ownership'],
  ['member',normalEntryScenario,'signed-in member entering administration goes to the normal app'],
  ['admin-logout',normalEntryScenario,'admin signing out from the account menu lands directly on the Hauau homepage'],
  ['guest',normalEntryScenario,'signed-out administration opens the shared app login'],
  ['creator-guest',directOwnerEntryScenario,'direct and unmarked owner links enter the top-level app with their complete destination'],
  ['admin',adminCheckoutScenario,'admin previews a four-position draft, visits standalone checkout and restores the current slot and basket'],
  ['premium',premiumGrantScenario,'principal grants Premium months to a member from the responsive admin form and sees the booking after reload'],
  ['legacy',legacyScenario,'old localhost server supports owner-only private preview and reload without remote writes'],
  ['unavailable',unavailableScenario,'unavailable owner reads and expired checkout previews keep members out of administration'],
  ['upgrade',upgradeScenario,'private drafts survive a localhost server upgrade until their owner explicitly saves']]){
test(title, {skip:!existsSync(chrome),timeout:55000},async t=>{
  const backend=fixture(mode==='admin-logout'?'admin':['tabs','write-access','refresh'].includes(mode)?'live':mode),files=new Set(await fs.readdir(web)),images=new Set(await fs.readdir(path.join(web,'campaign-art')));
  const refreshRounds=[];
  let retireAfterSave=false,retired=false,denyNextDraftRead=false;
  let refusedAction,denyReadAfterAction=false;
  const modules=['app','auth','firestore','functions'].map(name=>['https://www.gstatic.com/firebasejs/11.10.0/firebase-'+name+'.js','/local-firebase.js']);
  const importmap='<script type="importmap">'+JSON.stringify({imports:Object.fromEntries(modules)})+'</script>';
  let racingRequests=0;
  const bothRaceWrites=Promise.withResolvers();
  const server=http.createServer(async(req,res)=>{
    const url=new URL(req.url,'http://localhost'),name=url.pathname.slice(1);
    function end(mime,body){res.setHeader('Content-Type',mime);res.end(body);}
    try{
      if(mode==='tabs'&&name==='editor-tab')return end('text/html;charset=utf-8','<!doctype html><iframe data-hauau-owner-tool width="900" height="760" src="/creator-landing.html?lang=de&amp;page='+encodeURIComponent(url.searchParams.get('page'))+'"></iframe>');
      if(name==='fixture'){
        const content=mode==='premium'?'<iframe width="900" height="760" src="/kampagnen-admin.html#gifts"></iframe>':
          ['admin','admin-logout','member','guest'].includes(mode)?'<iframe width="900" height="760" src="/kampagnen-admin.html#catalog/landingpage"></iframe>':
          mode==='creator-guest'?'':'<iframe data-hauau-owner-tool width="900" height="760" src="/creator-landing.html?lang=de"></iframe>';
        return end('text/html;charset=utf-8','<!doctype html><html><body>'+content+'<script>('+flow.toString()+')('+JSON.stringify(mode)+').then(()=>document.documentElement.dataset.check="passed").catch(error=>document.documentElement.dataset.check=error.message)</script></body></html>');
      }
      if(name==='unmarked-frame'&&mode==='creator-guest')return end('text/html','<!doctype html><iframe></iframe><script>document.querySelector("iframe").src=new URLSearchParams(location.search).get("destination")</script>');
      if(mode==='cold'&&['creator-landing.js','promotion-entry.js'].includes(name))return end('text/javascript','');
      if(name==='local-firebase.js')return end('text/javascript',signedInSDK+(['guest','creator-guest'].includes(mode)?'\nauth.currentUser=null;':''));
      if(!name&&['admin-logout','member','guest','creator-guest'].includes(mode))return end('text/html','<main id="app-entry">hauau</main>');
      if(name==='test-upgrade'&&mode==='upgrade'&&req.method==='POST'){backend.upgrade();return end('text/plain','ok');}
      if(name==='test-write-count'&&mode==='upgrade')return end('text/plain',String(backend.calls.filter(c=>c.input.action==='saveCreatorDraft').length));
      if(name==='retire-after-save'&&mode==='tabs'&&req.method==='POST'){retireAfterSave=true;return end('text/plain','ok');}
      if(name==='deny-next-draft-read'&&mode==='tabs'&&req.method==='POST'){denyNextDraftRead=true;return end('text/plain','ok');}
      if(name==='refuse-write'&&mode==='write-access'&&req.method==='POST'){
        refusedAction=url.searchParams.get('action');denyReadAfterAction=url.searchParams.get('revoke')==='true';return end('text/plain','ok');
      }
      if(name==='__/firebase/init.json')return end('application/json',JSON.stringify({projectId:'hauau-dev'}));
      if(mode==='refresh'&&name==='refresh-round'&&req.method==='POST'){
        refreshRounds.push({allStarted:Promise.withResolvers(),reads:[],late:[],denied:url.searchParams.has('denied')});
        return end('text/plain','ok');
      }
      if(name==='local-call'&&req.method==='POST'){
        const chunks=[];for await(const chunk of req)chunks.push(chunk);
        const request=JSON.parse(Buffer.concat(chunks));
        const round=refreshRounds.at(-1),action=request.input.action;
        if(round&&['creatorPages','myAvatars','creatorDraft','creatorMedia'].includes(action)){
          round.reads.push(action);
          if(new Set(round.reads).size===4)round.allStarted.resolve();
          // A warm direct refresh must start every authorized read before needing any reply.
          const limit=setTimeout(()=>{round.late.push(action);round.allStarted.resolve();},1000);
          await round.allStarted.promise;clearTimeout(limit);
          if(round.denied&&action==='creatorDraft')throw Object.assign(Error('Zugriff entzogen'),{code:'functions/permission-denied'});
          if(action==='creatorMedia'){
            const {items}=backend.request(request);
            return end('application/json',JSON.stringify(request.input.cursor?{items:items.slice(0,1)}:{items:items.slice(1),next:{group:1}}));
          }
        }
        if(mode==='write-access'&&request.input.action===refusedAction){
          refusedAction=null;denyNextDraftRead=denyReadAfterAction;throw Object.assign(Error('Aktion gesperrt'),{code:'functions/permission-denied'});
        }
        if(['tabs','write-access'].includes(mode)&&request.input.action==='creatorDraft'&&denyNextDraftRead){
          denyNextDraftRead=false;throw Object.assign(Error('Zugriff entzogen'),{code:'functions/permission-denied'});
        }
        if(mode==='tabs'&&request.input.action==='saveCreatorDraft'&&request.input.revision===5){
          // Both editors must have sent revision 5 before either receives an acknowledgement.
          if(++racingRequests===2)bothRaceWrites.resolve();
          await bothRaceWrites.promise;
        }
        if(mode==='tabs'&&request.input.action==='creatorDraft'&&request.input.id==='zurueckgezogen')throw Error('Entwurf nicht gefunden');
        if(mode==='tabs'&&request.input.action==='creatorDraft'&&request.input.id==='ohne-medien'){
          return end('application/json',JSON.stringify({id:'ohne-medien',avatarId:'b',revision:1,items:[null],design:{title:'Beispiel'}}));
        }
        if(mode==='tabs'&&request.input.action==='creatorMedia'&&request.input.avatarId==='b')throw Error('Mediathek offline');
        const result=backend.request(request);
        if(mode==='tabs'&&request.input.action==='creatorPages'&&result.items.length){
          result.items.push({id:'zurueckgezogen',title:'Zurückgezogener Entwurf',revision:1},{id:'ohne-medien',title:'Beispiel',revision:1});
        }
        if(mode==='tabs'&&request.input.action==='saveCreatorDraft'&&retireAfterSave)retired=true;
        if(mode==='tabs'&&request.input.action==='creatorDraft'&&retired){
          result.items=result.items.map(item=>item?.documentId==='a0'?{avatarId:item.avatarId,documentId:item.documentId,mediaId:item.mediaId,mediaType:item.mediaType,version:item.version,unavailable:true}:item);
        }
        return end('application/json',JSON.stringify(result));
      }
      if(/^assets\/assets\/lang\/[a-z]{2}(-Hans|-Hant)?\.json$/.test(name))return end('application/json',await fs.readFile(path.join(web,'../assets/lang',path.basename(name))));
      if(name==='campaign-i18n/ta.json')return end('application/json',await fs.readFile(path.join(web,name)));
      if(name.startsWith('campaign-art/')&&images.has(name.slice('campaign-art/'.length)))return end('image/png',await fs.readFile(path.join(web,name)));
      if(name==='answer.wav'){
        const wav=Buffer.alloc(44+4000);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
        wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(8000,28);wav.writeUInt16LE(1,32);wav.writeUInt16LE(8,34);wav.write('data',36);wav.writeUInt32LE(4000,40);wav.fill(128,44);
        return end('audio/wav',wav);
      }
      if(!files.has(name)||!(/\.(js|css|html)$/.test(name)))return res.writeHead(404).end();
      let body=await fs.readFile(path.join(web,name),'utf8');
      if(name==='creator-landing.html'||name==='kampagnen-admin.html'||name==='kasse.html')body=body.replace('</head>',importmap+'</head>');
      end(name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html;charset=utf-8',body);
    }catch(error){
      const codes={'functions/aborted':409,'functions/permission-denied':403};
      if(codes[error.code])res.setHeader('x-firebase-code',error.code);
      res.writeHead(codes[error.code]||500).end(error.message);
    }
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>server.close());
  const profile=await fs.mkdtemp(path.join(tmpdir(),'hauau-creator-page-test-'));
  t.after(()=>fs.rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:100}));
  const url='http://127.0.0.1:'+server.address().port+'/fixture';
  const {stdout}=await promisify(execFile)(chrome,['--headless','--mute-audio','--disable-background-networking','--no-first-run','--disable-extensions','--disable-sync',...(['tabs','creator-guest'].includes(mode)?['--disable-popup-blocking','--disable-background-timer-throttling']:[]),'--user-data-dir='+profile,'--dump-dom','--virtual-time-budget=45000',url],{timeout:42000,maxBuffer:1500000});
  assert.equal(stdout.match(/<html[^>]*data-check="([^"]+)"/)?.[1],'passed',backend.calls.map(c=>c.input.action).join(', '));
  if(['member','guest','creator-guest'].includes(mode)){
    assert.deepEqual(backend.calls.map(c=>c.input.action),mode==='member'?['role']:[]);
    return;
  }
  if(mode==='admin-logout'){assert.ok(backend.calls.some(c=>c.input.action==='role'));return;}
  if(mode==='premium'){
    const gifts=backend.calls.filter(c=>c.input.action==='giftCredits');
    assert.equal(gifts.length,1);assert.equal(gifts[0].input.months,2);assert.equal(gifts[0].input.credits,0);
    return;
  }
  if(mode==='admin'){
    const starts=backend.calls.filter(c=>c.input.action==='testCardCheckout');
    assert.equal(starts.length,1);
    assert.equal(starts[0].input.expectedTotal,116);
    assert.deepEqual(starts[0].input.items.map(i=>[i.position,i.cents]),[[1,29],[2,29],[3,29],[4,29]]);
    return;
  }
  if(mode==='upgrade'){assert.equal(backend.drafts.size,2);assert.equal(backend.published.size,0);return;}
  if(mode==='write-access'){assert.equal(backend.drafts.size,1);assert.equal(backend.published.size,0);return;}
  if(mode==='refresh'){
    assert.equal(refreshRounds.length,3);
    for(const round of refreshRounds){
      assert.deepEqual(round.late,[]);
      assert.deepEqual(round.reads.sort(),['creatorDraft','creatorMedia','creatorPages','myAvatars']);
    }
    assert.equal(backend.calls.filter(c=>c.input.action==='saveCreatorDraft').length,1);
    return;
  }
  if(mode==='tabs'){
    const writes=backend.calls.filter(c=>c.input.action==='saveCreatorDraft').map(c=>c.input);
    assert.deepEqual(writes.slice(0,5).map(w=>[w.revision,w.design.title,w.includeQuestions]),[
      [0,'Gemeinsamer Entwurf',false],[1,'Gemeinsamer Entwurf',true],[2,'Lokaler Titel in Arbeit',true],
      [3,'Titel aus erstem Tab',false],[4,'Mein Konflikttext',false]
    ]);
    assert.deepEqual(writes.slice(5,8).map(w=>w.revision),[5,5,6]);
    assert.equal(writes[7].design.title,'Gleichzeitig gesichert');
    assert.equal(writes[7].includeQuestions,true);
    for(const action of ['creatorPages','myAvatars','creatorMedia'])assert.equal(backend.calls.filter(c=>c.input.action===action).length,2,action);
    assert.equal([...backend.published.values()][0].design.title,'Gleichzeitig gesichert');
    return;
  }
  if(mode!=='live'){
    assert.equal(backend.drafts.size,0);assert.equal(backend.published.size,0);
    assert.ok(backend.calls.every(c=>['creatorPages','myAvatars','myCampaignMedia','list'].includes(c.input.action)||c.name==='getPublicAvatars'));
    return;
  }
  assert.equal([...backend.published.values()][0].design.title,'Meine Küste');
  assert.equal([...backend.drafts.values()][0].design.title,'Noch privat');
  assert.equal(backend.calls.filter(c=>c.name==='avatarPreparedContent'&&c.input.action==='audio').length,1);
  assert.equal(backend.calls.filter(c=>c.name==='paidPromotion').length,1);
});
}
