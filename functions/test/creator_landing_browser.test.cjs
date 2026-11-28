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
const auth={currentUser:{uid:'local-owner',emailVerified:true,auth:{app:{options:{projectId:'hauau-dev'}}}}};
export const initializeApp=()=>({}),getAuth=()=>auth,getFirestore=()=>({}),getFunctions=()=>({}),doc=(root,...parts)=>({parts:[...(root.parts||[]),...parts]}),onSnapshot=()=>()=>{};
export async function getDocFromServer(ref){
  const fields=ref.parts.length===2?{userId:'local-owner'}:{id:ref.parts.at(-1),price:.69,currency:'eur',creditPriceEurCents:19};
  return {ref,id:ref.parts.at(-1),exists:()=>true,get:key=>fields[key],data:()=>fields};
}
export const onAuthStateChanged=(_auth,fn)=>{queueMicrotask(()=>fn(auth.currentUser));return ()=>{}};
export class GoogleAuthProvider{setCustomParameters(){}}
export const signInWithPopup=()=>{},signInWithEmailAndPassword=()=>{},createUserWithEmailAndPassword=()=>{};
export const sendEmailVerification=async()=>{},reload=async()=>{},signOut=async()=>{};
export const httpsCallable=(_,name)=>async input=>{
  const response=await fetch('/local-call',{method:'POST',body:JSON.stringify({name,input})});
  if(!response.ok)throw Error(await response.text());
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
  check(el('creatorAvatar').length===2,'Avatarübersicht');
  check(el('ownerLibrary').textContent.includes('Küstenbild')&&!el('ownerLibrary').textContent.includes('Blüte'),'Eigene Avatar-Medien');
  set('creatorAvatar','b','change');await wait(()=>el('ownerLibrary').textContent.includes('Blüte'),'Avatar wechseln');
  set('creatorAvatar','a','change');await wait(()=>el('ownerLibrary').textContent.includes('Küstenbild'),'Avatar zurückwechseln');
  set('pageTitle','Meine Küste');set('slotCount','2','change');
  const filenames=()=>doc().querySelectorAll('#ownerLibrary .assign');
  filenames()[0].click();filenames()[1].click();
  check(el('ownerSlots').children[0].textContent.includes('Küstenbild')&&el('ownerSlots').children[1].textContent.includes('Wald'),'Gezielte Platzbelegung');
  el('includeQuestions').click();el('styleTab').click();
  check(el('headerLead').placeholder==='Aus dem Master','Mastertext');
  set('headerLead','Von meiner Küste');await upload('sceneUpload');
  await wait(()=>el('paletteSample').style.cssText.includes('data:image'),'Hintergrund-Upload');
  await wait(()=>!el('applyPalette').disabled,'Farbanalyse');
  const fields=el('paletteFields').querySelectorAll('input[type=color]');
  check(fields.length===6,'Sechs Farben');fields[3].value='#ce1449';fields[3].dispatchEvent(new Event('input'));el('applyPalette').click();
  await upload('artistUpload');await wait(()=>!el('paletteArtist').hidden,'Artistbild');
  el('selectionTab').click();el('saveDraft').click();
  await wait(()=>el('saveDraft').disabled&&!el('workspace').inert&&new URL(frame.contentWindow.location.href).searchParams.has('page'),'Entwurf speichern');
  const key=new URL(frame.contentWindow.location.href).searchParams.get('page'),prev=doc();
  frame.contentWindow.location.reload();
  await wait(()=>doc()!==prev&&frameReady(),'Gespeicherten Entwurf erneut öffnen');frame.contentWindow.confirm=()=>true;
  check(el('pageTitle').value==='Meine Küste'&&el('headerLead').value==='Von meiner Küste'&&!el('paletteArtist').hidden,'Entwurf nach Reload');
  check(el('ownerSlots').children.length===2&&el('includeQuestions').checked,'Plätze und Freigabe');
  check(el('creatorAvatar').disabled,'Gespeicherter Avatar bleibt an diese Landingpage gebunden');
  el('ownerPreview').click();await wait(()=>el('ownerPreviewDialog').open,'Besuchervorschau');
  const shop=el('ownerPreviewBody');check(shop.querySelectorAll('.shop-tab').length===2,'Zwei Plätze in der Vorschau');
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
  check(checkout.querySelector('h1,h2').textContent==='Kasse'&&checkout.ownerDocument.title==='Kasse · Hauau','Titel auf der Kassenseite');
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
  set('pageTitle','Noch privat');el('saveDraft').click();
  await wait(()=>el('saveDraft').disabled&&!el('workspace').inert,'Folgeänderung speichern');
  el('newPage').click();await wait(()=>el('pageTitle').value==='','Neue Landingpage');
  set('creatorPages',key,'change');await wait(()=>el('pageTitle').value==='Noch privat','Folgeentwurf erneut öffnen');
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
  el('lookPreview').click();await wait(()=>el('previewDialog')?.open,'Admin-Landingpage öffnen');
  const shop=()=>el('preview');
  for(const [index,tab] of [...shop().querySelectorAll('.shop-tab')].entries()){
    tab.click();shop().querySelectorAll('.buy-media')[index].click();
  }
  shop().querySelector('.basket-checkout').click();
  await wait(()=>frame.contentWindow.location.pathname==='/kasse.html'&&el('purchaseDialog')?.querySelector('form'),'Vier Plätze in der Kasse');
  const purchases=[...el('purchaseDialog').querySelectorAll('.checkout-line-name')].map(row=>row.textContent);
  check(purchases.length===4&&purchases[0].includes('1')&&purchases[1].includes('Küstenbild')&&purchases[3].includes('Wald'),'Vier einzeln aufgelistete Plätze');
  check(el('purchaseDialog').querySelector('.checkout-total').textContent.includes('1,43'),'Gesamtbetrag inklusive Abwicklung');
  check(el('purchaseDialog').textContent.includes('0,27')&&el('purchaseDialog').textContent.includes('1,16'),'Abwicklung und Medienwert');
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
  check(el('title').value==='Vier Platzkäufe'&&sessionStorage.getItem(key)===JSON.stringify(fixture),'Testentwurf unverändert');
  el('closePreview').click();
}

async function unavailableScenario(){
  const frame=document.querySelector('iframe'),el=id=>frame.contentDocument.getElementById(id);
  for(let i=0;i<250;i++){
    if(el('adminFallback')&&!el('adminFallback').hidden&&!el('reloadWorkspace').hidden&&el('workspace').hidden)return;
    await new Promise(r=>setTimeout(r,20));
  }
  throw Error('Alternativer Einstieg und erneutes Laden fehlen');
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

function fixture(mode){
  const avatars=['a','b'].map(avatarId=>({avatarId,owner:'Privater Kontoname '+avatarId}));
  const media={a:['Küstenbild','Wald'],b:['Blüte']};
  const rows=id=>media[id].map((name,i)=>({name,avatarId:id,documentId:id+i,mediaId:id+i,mediaType:'image',version:'v1',publicName:'Küstenfreund',thumbnail:'campaign-art/theme-3.png',cents:29,currency:'eur',creditPriceEurCents:19,
    questions:[{id:'q1',revision:1,question:'Wo war das?',answer:'Am Strand.',audio:true}]}));
  const drafts=new Map(),published=new Map(),calls=[];
  let upgraded=false;
  function upgrade(){
    upgraded=true;
    drafts.set('other-server-page',{id:'other-server-page',revision:1,publishedRevision:0,avatarId:'a',
      design:{title:'Server hat Vorrang',language:'de',look:{scene:'coast'}},items:[null],includeQuestions:false});
  }
  function request({name,input}){
    calls.push({name,input});
    if(mode==='admin'&&name==='getMediaOfferPreview')return {url:'/campaign-art/theme-3.png'};
    if(name==='avatarPreparedContent'&&input.action==='audio')return {url:'/answer.wav',text:'Am Strand.'};
    if(name==='avatarPreparedContent'&&input.action==='list')return {items:input.scope?rows(input.avatarId)[0].questions:[]};
    if(name==='getPublicAvatars')return {items:[{id:input.id,firstName:'Privater Kontoname',firstNamePublic:false,nicknamePublic:true,nickname:'Küstenfreund'}]};
    if(name==='paidPromotion'&&input.action==='creatorAdStatus')return {price:{count:2,budget:50000,fee:3800,net:53800,revision:'1'},publishedRevision:1,booking:null};
    assert.equal(name,'promotionAction');
    if(mode==='admin'){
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
        const old=drafts.get(input.id);assert.equal(input.revision,old?.revision||0);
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

for(const [mode,flow,title] of [['live',scenario,'creator edits own media and look, reopens a saved page, previews and publishes a separate revision'],
  ['admin',adminCheckoutScenario,'admin previews a four-position draft, visits standalone checkout and restores the current slot and basket'],
  ['legacy',legacyScenario,'old localhost server supports owner-only private preview and reload without remote writes'],
  ['unavailable',unavailableScenario,'unavailable legacy owner reads provide a clear alternative and retry'],
  ['upgrade',upgradeScenario,'private drafts survive a localhost server upgrade until their owner explicitly saves']]){
test(title, {skip:!existsSync(chrome),timeout:55000},async t=>{
  const backend=fixture(mode),files=new Set(await fs.readdir(web)),images=new Set(await fs.readdir(path.join(web,'campaign-art')));
  const modules=['app','auth','firestore','functions'].map(name=>['https://www.gstatic.com/firebasejs/11.10.0/firebase-'+name+'.js','/local-firebase.js']);
  const importmap='<script type="importmap">'+JSON.stringify({imports:Object.fromEntries(modules)})+'</script>';
  const server=http.createServer(async(req,res)=>{
    const name=new URL(req.url,'http://localhost').pathname.slice(1);
    function end(mime,body){res.setHeader('Content-Type',mime);res.end(body);}
    try{
      if(name==='fixture')return end('text/html;charset=utf-8','<!doctype html><html><body><iframe width="900" height="760" src="/'+(mode==='admin'?'kampagnen-admin.html#catalog/landingpage':'creator-landing.html?lang=de')+'"></iframe><script>('+flow.toString()+')().then(()=>document.documentElement.dataset.check="passed").catch(error=>document.documentElement.dataset.check=error.message)</script></body></html>');
      if(name==='local-firebase.js')return end('text/javascript',signedInSDK);
      if(name==='test-upgrade'&&mode==='upgrade'&&req.method==='POST'){backend.upgrade();return end('text/plain','ok');}
      if(name==='test-write-count'&&mode==='upgrade')return end('text/plain',String(backend.calls.filter(c=>c.input.action==='saveCreatorDraft').length));
      if(name==='__/firebase/init.json')return end('application/json',JSON.stringify({projectId:'hauau-dev'}));
      if(name==='local-call'&&req.method==='POST'){
        const chunks=[];for await(const chunk of req)chunks.push(chunk);
        return end('application/json',JSON.stringify(backend.request(JSON.parse(Buffer.concat(chunks)))));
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
    }catch(error){res.writeHead(500).end(error.message);}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>server.close());
  const profile=await fs.mkdtemp(path.join(tmpdir(),'hauau-creator-page-test-'));
  t.after(()=>fs.rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:100}));
  const url='http://127.0.0.1:'+server.address().port+'/fixture';
  const {stdout}=await promisify(execFile)(chrome,['--headless','--mute-audio','--disable-background-networking','--no-first-run','--disable-extensions','--disable-sync','--user-data-dir='+profile,'--dump-dom','--virtual-time-budget=45000',url],{timeout:42000,maxBuffer:1500000});
  assert.equal(stdout.match(/<html[^>]*data-check="([^"]+)"/)?.[1],'passed',backend.calls.map(c=>c.input.action).join(', '));
  if(mode==='admin'){
    const starts=backend.calls.filter(c=>c.input.action==='testCardCheckout');
    assert.equal(starts.length,1);
    assert.equal(starts[0].input.expectedTotal,143);
    assert.deepEqual(starts[0].input.items.map(i=>[i.position,i.cents]),[[1,29],[2,29],[3,29],[4,29]]);
    return;
  }
  if(mode==='upgrade'){assert.equal(backend.drafts.size,2);assert.equal(backend.published.size,0);return;}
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
