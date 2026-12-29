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
test('editor and guest use the same versions of the paired photo modules',async()=>{
  const maps=await Promise.all(['creator-landing.html','promotion.html'].map(async name=>{
    const body=await fs.readFile(path.join(web,name),'utf8');
    return JSON.parse(body.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
  }));
  for(const key of ['./campaign-storefront.js','./campaign-templates.js']){
    assert.ok(maps[0][key]);
    assert.equal(maps[0][key],maps[1][key]);
  }
});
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
export const onIdTokenChanged=onAuthStateChanged;
export class GoogleAuthProvider{setCustomParameters(){}}
export const signInWithPopup=()=>{},signInWithEmailAndPassword=()=>{},createUserWithEmailAndPassword=()=>{};
export const sendEmailVerification=async()=>{},reload=async()=>{},signOut=async()=>{auth.currentUser=null;for(const fn of listeners)fn(null);};
export const httpsCallable=(_,name)=>async input=>{
  if(input.after&&parent.holdCreatorLists)parent.listReads.push(input.action);
  const response=await fetch('/local-call',{method:'POST',body:JSON.stringify({name,input})});
  if(input.action==='role'&&parent.holdRole)await parent.holdRole;
  if(input.action==='adminLandingDesign'&&window.holdDraft)await window.holdDraft;
  if(input.after&&parent.holdCreatorLists)await parent.holdCreatorLists;
  if(!response.ok)throw Object.assign(Error(await response.text()),{code:response.headers.get('x-firebase-code')});
  return {data:await response.json()};
};
`;

// Runs inside a private browser profile against the editor's normal UI and a local callable fixture.
async function spanishEditorScenario(){
  const frame=document.querySelector('iframe'),doc=()=>frame.contentDocument,el=id=>doc().getElementById(id);
  const labels=await (await fetch('/assets/assets/lang/es.json')).json();
  for(let n=0;n<240&&(!el('workspace')||el('workspace').hidden);n++)await new Promise(r=>setTimeout(r,20));
  if(!el('workspace')||el('workspace').hidden||doc().documentElement.lang!=='es')throw Error('Spanish workspace');
  if(el('workspaceHeading').textContent!==labels['creatorLanding.heading']||frame.title!==labels['creatorLanding.heading'])throw Error('editor heading');
  if(el('pageLanguage').value!=='es'||el('styleTab').textContent!==labels['creatorLanding.style'])throw Error('editor language');
  el('styleTab').click();
  if(el('style').hidden||doc().querySelector('[data-look=backgroundTitle]').textContent!==labels['campaignLook.backgroundTitle'])throw Error('design');
  if(!el('sceneOptions').textContent.includes(labels['campaignLook.scenecoast']))throw Error('localized scene');
  el('selectionTab').click();
  if(el('selection').hidden||el('pageLanguage').value!=='es')throw Error('language on return');
}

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
  async function uploadScene(width,height){
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d');ctx.fillStyle=width>height?'#153876':'#faf8ef';ctx.fillRect(0,0,width,height);
    const blob=await new Promise(r=>canvas.toBlob(r));
    const transfer=new DataTransfer();transfer.items.add(new File([blob],'motiv.png',{type:'image/png'}));
    const input=el('sceneUpload');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
  }
  const frameReady=()=>el('workspace')&&!el('workspace').hidden;
  await wait(frameReady,'Editor laden');frame.contentWindow.confirm=()=>true;
  check(el('saveDraft').hidden,'Sauberer Entwurf zeigt keine Sichern-Aktion');
  const photos=(where,count)=>[...el(where).querySelectorAll('img')].filter(img=>img.complete&&img.naturalWidth>0).length===count;
  el('otherMedia').scrollIntoView({block:'end'});
  await wait(()=>photos('ownerLibrary',2),'Echte Miniaturen mit und ohne gespeichertes Vorschaubild');
  check(el('creatorAvatar').length===2,'Avatarübersicht');
  check(el('ownerLibrary').textContent.includes('Küstenbild')&&!el('ownerLibrary').textContent.includes('Blüte'),'Eigene Avatar-Medien');
  set('creatorAvatar','b','change');await wait(()=>el('ownerLibrary').textContent.includes('Blüte'),'Avatar wechseln');
  set('creatorAvatar','a','change');await wait(()=>el('ownerLibrary').textContent.includes('Küstenbild'),'Avatar zurückwechseln');
  set('pageTitle','Meine Küste');set('slotCount','2','change');
  const rows=()=>[...el('ownerSlots').querySelectorAll('.file-row')];
  const media=i=>rows()[i].querySelector('input.media-toggle[role=switch]');
  const faq=i=>rows()[i].querySelector('input.faq-toggle[role=switch]');
  const image=i=>rows()[i].querySelector('.file-preview');
  const filename=name=>[...el('ownerLibrary').querySelectorAll('.assign')].find(button=>button.textContent.includes(name));
  check(!el('includeQuestions')&&!el('publishQuestions')&&el('ownerSlots').parentElement===el('ownerLibrary'),
    'Ein gemeinsamer Bereich für Medien und FAQ-Schalter');
  check(rows().length>=2&&rows().slice(0,2).every(row=>row.querySelector('.upload-media svg')),'Upload an jedem freien Platz');
  let uploadTarget;
  frame.addEventListener('hauau-owner-upload',event=>uploadTarget=JSON.parse(event.detail),{once:true});
  rows()[0].querySelector('.upload-media').click();
  check(uploadTarget?.uid==='local-owner'&&uploadTarget.avatarId==='a','Upload öffnet die Galerie des gewählten Avatars');
  const uploaded=['a2','a3'].map(id=>({documentId:id,mediaId:id,mediaType:'image'}));
  const galleryReturn=detail=>frame.contentWindow.postMessage({type:'owner-media-return',...uploadTarget,...detail},location.origin);
  galleryReturn({items:[]});
  galleryReturn({uid:'someone-else',items:[uploaded[0]]});
  galleryReturn({avatarId:'b',items:[uploaded[1]]});
  galleryReturn({items:uploaded});
  const other=()=>[...el('otherMedia').querySelectorAll('.file-row')];
  await wait(()=>other().length===4,'Die beiden bestätigten Uploads ergänzen den vorhandenen Bestand');
  other()[0].scrollIntoView({block:'start'});
  await wait(()=>other().slice(0,2).every(row=>row.querySelector('img')?.naturalWidth>0),'Neue Dateien mit Vorschaubild');
  check(other().map(row=>row.querySelector('.assign strong').textContent).join('/')==='Hafen/Leuchtturm/Küstenbild/Wald',
    'Uploads stehen in der übergebenen Reihenfolge über den vorhandenen Dateien');
  check(!el('ownerSlots').querySelector('.assign')&&!el('ownerSlots').querySelector('.media-toggle:checked')&&el('pageTitle').value==='Meine Küste',
    'Rückkehr aus der Galerie weist keine Datei zu und erhält die Eingaben');
  filename('Küstenbild').click();filename('Wald').click();
  check(el('ownerSlots').children[0].textContent.includes('Küstenbild')&&el('ownerSlots').children[1].textContent.includes('Wald'),'Gezielte Platzbelegung');
  set('slotCount','4','change');
  el('ownerSlots').children[2].querySelector('.seat-action').click();
  filename('Küstenbild').click();filename('Küstenbild').click();
  check(rows().length===4&&rows().every((row,i)=>row.querySelector('.seat-action').textContent.includes('Platz '+(i+1))&&
    image(i).draggable&&row.querySelector('.upload-media svg')&&media(i).checked),'Eine verschiebbare Zeile pro belegtem Platz');
  check(rows().every(row=>row.querySelector('.file-faq svg')&&
    !row.querySelector('.file-faq').textContent&&row.querySelector('.file-faq').getAttribute('aria-label').includes('File-FAQ bearbeiten')),
    'Pro Platz nur der zugängliche Stift in Eigene Medien');
  check(rows()[1].querySelector('.file-questions').textContent==='FrageAntwort','Leere FAQ mit Platzhaltern');
  check(rows()[0].querySelector('.file-questions').textContent.includes('Wo war das?')&&
    rows()[0].querySelector('.file-questions').textContent.includes('Am Strand.')&&!faq(0).checked,'Gespeicherte Frage und Antwort, zunächst ausgeschaltet');
  const faqRequests=[];
  await wait(()=>photos('ownerSlots',4)&&other().length===2,'Vier belegte Plätze und zwei unzugeordnete Dateien');
  frame.addEventListener('hauau-owner-file-faq',e=>faqRequests.push(JSON.parse(e.detail)));
  rows()[2].querySelector('.file-faq').click();
  rows()[3].querySelector('.file-faq').click();
  await wait(()=>faqRequests.length===2,'Beide Datei-FAQs öffnen');
  check(faqRequests.length===2&&faqRequests[0].documentId===faqRequests[1].documentId&&
    faqRequests[0].name==='Küstenbild'&&faqRequests[0].uid==='local-owner'&&faqRequests[0].version&&faqRequests[0].preview?.startsWith('data:image/'),
    'Doppelt belegte Plätze öffnen dieselbe Datei-FAQ');
  const tile=rows()[0].querySelector('img');
  rows()[0].scrollIntoView({block:'center'});
  localStorage.setItem('hauau.fileFaq.changed',JSON.stringify({uid:'local-owner',avatarId:'a',mediaType:'image',documentId:'a0',mediaId:'a0'}));
  await wait(()=>rows().filter(row=>row.textContent.includes('Am Meer.')).length===3,'Änderung für alle Belegungen übernehmen');
  check(rows()[0].querySelector('img')===tile,'FAQ-Änderung erhält das Bild');
  const preview=el('ownerPreviewDialog');
  faq(0).click();faq(3).click();
  const secondQuestion=rows()[0].querySelectorAll('.faq-toggle')[1];
  check(secondQuestion&&!secondQuestion.checked,'Zweite Frage derselben Datei zunächst aus');
  secondQuestion.click();
  check(faq(0).checked&&secondQuestion.checked,'Beide Fragen desselben Platzes einzeln freigeben');
  secondQuestion.click();
  check(faq(0).checked&&!faq(2).checked&&faq(3).checked,'Dieselbe Datei erhält pro Platz eine eigene Freigabe');
  el('ownerPreview').click();await wait(()=>preview.open,'FAQ-Vorschau mit ausgewählten Fragen');
  const privateTabs=preview.querySelectorAll('.shop-tab');
  check(privateTabs.length===4&&!preview.querySelector('.faq-preview-only'),'Vier Medien ohne zusätzlichen Freigabelink');
  check(!preview.textContent.includes('Zweite Antwort'),'Ausgeschaltete zweite Antwort nicht in der Vorschau');
  for(const i of [0,1,2,3]){
    privateTabs[i].click();
    const side=preview.querySelector('.shop-aside:not([hidden]) .shop-questions');
    if(i===1||i===2){
      check(!side.querySelector('.shop-answer,.shop-listen')&&!side.textContent.includes('Am Meer.'),'Kein Text und Audio ohne Freigabe');
    }else{
      check(side.getBoundingClientRect().width>0&&side.textContent.includes('Wo war das?')&&side.textContent.includes('Am Meer.')&&
        side.querySelector('.shop-listen'),'Ausgewählte Frage und Aufnahme auf Platz '+(i+1));
    }
  }
  preview.querySelector('[data-close]').click();
  media(3).click();
  check(!media(3).checked&&faq(3).disabled&&!faq(3).checked,'Deaktiviertes Medium sperrt die zugehörige Frage');
  el('stylePreview').click();
  await wait(()=>preview.open&&preview.querySelectorAll('.shop-tab').length===3,'Auge öffnet die aktuelle Auswahl ohne deaktivierte Medien');
  check(preview.querySelectorAll('.shop-answer').length===1,'Nur die Frage des ersten Platzes bleibt sichtbar');
  preview.querySelector('[data-close]').click();media(3).click();
  for(const width of [320,390,900]){
    frame.width=width;
    await wait(()=>doc().documentElement.clientWidth===width,'Breite der Auswahl');
    check(doc().documentElement.scrollWidth<=width,'Kein Überlauf der Auswahl bei '+width);
    check(rows().every(row=>row.querySelector('.assign').getBoundingClientRect().top>=row.querySelector('.file-thumb').getBoundingClientRect().bottom),'Dateiname unter dem Bild');
    el('styleTab').click();
    const eye=el('stylePreview').getBoundingClientRect(),heading=el('workspaceHeading').getBoundingClientRect();
    check(el('style').querySelector('h2').textContent==='Seitentitel und Sprache'&&el('stylePreview').closest('.owner-bar'),
      'Auge im festen Kopf und Titel mit Sprache in der Kachel');
    const language=el('pageLanguage').getBoundingClientRect(),title=el('pageTitle').getBoundingClientRect();
    check(eye.left>=heading.right-1&&eye.top<heading.bottom&&eye.bottom>heading.top&&el('stylePreview').querySelector('svg')&&
      el('stylePreview').getAttribute('aria-label')==='Landingpage ansehen'&&eye.right<=width&&
      (el('saveDraft').hidden||eye.right<=el('saveDraft').getBoundingClientRect().left),'Auge neben Überschrift bei '+width);
    check(language.left>title.right&&Math.abs(language.bottom-title.bottom)<1&&
      [...el('pageLanguage').options].every(option=>[...option.text].length===2&&option.title),'Nur Flaggen neben dem Titel');
    check(doc().documentElement.scrollWidth<=width,'Kein Überlauf der Stilvorschau bei '+width);
    el('selectionTab').click();
    check(el('stylePreview').getBoundingClientRect().width>0&&!el('stylePreview').disabled,'Auge auch bei der Auswahl');
    check([faq(0),media(0)].every(control=>control.getBoundingClientRect().width>0&&control.getBoundingClientRect().right<=width),
      'Beide Schalter erreichbar bei '+width);
  }
  function drag(from,to){
    const source=image(from),target=image(to),dataTransfer=new DataTransfer();
    const send=(node,type)=>node.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));
    check(source.draggable&&send(source,'dragstart'),'Am Vorschaubild ziehen');
    send(target,'dragenter');
    check(!send(target,'dragover'),'Ziel akzeptiert die Datei');
    send(target,'drop');send(source,'dragend');
  }
  const up=i=>image(i).dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true,cancelable:true}));
  const parked=i=>rows()[i].classList.contains('parked')&&media(i).disabled&&!media(i).checked&&image(i).draggable;
  const forest=i=>rows()[i].textContent.includes('Wald');
  drag(0,1);
  check(forest(0)&&faq(1).checked&&media(1).checked,'Bild und FAQ gemeinsam nach unten verschieben');
  up(1);
  check(forest(1)&&faq(0).checked,'Per Tastatur zurückverschieben');
  set('slotCount','2','change');
  check(rows().length===4&&[2,3].every(i=>parked(i)&&faq(i).disabled&&!faq(i).checked),'Hintere Plätze ausgeschaltet erhalten');
  drag(2,1);
  check(!media(1).disabled&&!media(1).checked&&parked(2)&&forest(2),'Hochziehen schaltet das Medium nicht ein und verdrängt das bisherige');
  media(1).click();
  check(media(1).checked&&!faq(1).checked,'Manuell einschalten ohne automatische FAQ-Freigabe');
  set('slotCount','4','change');
  check([2,3].every(i=>!media(i).disabled&&!media(i).checked),'Mehr Plätze erlauben kein automatisches Einschalten');
  up(2);media(1).click();
  check(forest(1)&&media(1).checked,'Zweite Datei wieder manuell einschalten');
  set('slotCount','2','change');
  rows()[3].scrollIntoView({block:'end'});
  await wait(()=>photos('ownerSlots',4)&&parked(2)&&parked(3),'Ausgeschaltete Einträge bleiben verschiebbar');
  const bar=doc().querySelector('.owner-bar'),menuButton=bar.querySelector('button');
  let menuClicks=0;
  frame.addEventListener('hauau-owner-menu',()=>menuClicks++);
  menuButton.click();
  check(menuClicks===1&&!doc().querySelector('#ownerMenu,.owner-tabs,iframe'),'Menüknopf öffnet das Menü des App-Hosts');
  check(el('pageTitle').value==='Meine Küste'&&photos('ownerSlots',4),'Menüaufruf erhält den Entwurf');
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
  check(faq(0).checked,'Freigabe bleibt beim Bild erhalten');el('styleTab').click();
  check(el('headerLead').placeholder==='Aus dem Master','Mastertext');
  set('pageLanguage','en');
  const sample=el('paletteSample');
  await wait(()=>sample.querySelector('.sample-lead').textContent==='Aus dem Master'&&sample.querySelector('.sample-cta').textContent==='Add to cart','Originaltext und englischer Warenkorb in der Stilvorschau');
  check(el('headerLead').value===''&&el('headerLead').placeholder==='Aus dem Master','Mastertext beim Übersetzen erhalten');
  set('pageLanguage','fr');set('pageLanguage','de');
  await wait(()=>sample.lang==='de'&&sample.querySelector('.sample-cta').textContent==='In den Warenkorb','Letzte Sprachwahl gewinnt');
  set('headerLead','Von meiner Küste');
  check(doc().querySelectorAll('#style input[type=file]').length===1&&el('sceneUpload'),'Ein gemeinsamer Hintergrund-Upload');
  const workKey='hauau.creatorDraft.hauau-dev.local-owner.'+el('creatorPages').value;
  const currentLook=()=>JSON.parse(sessionStorage.getItem(workKey))?.design?.look;
  await uploadScene(24,24);
  await wait(()=>currentLook()?.background?.startsWith('data:image'),'Quadratisches Bild als Standardhintergrund');
  const square=currentLook().background;
  check(!currentLook().landscapeBackground,'Quadratisches Bild belegt kein Querformat');
  await uploadScene(24,32);
  await wait(()=>currentLook()?.background&&currentLook().background!==square,'Hochformat ersetzt den Standardhintergrund');
  const portrait=currentLook().background;
  check(sample.style.cssText.includes(portrait),'Hochformat in der Stilvorschau');
  await uploadScene(48,24);
  await wait(()=>currentLook()?.landscapeBackground?.startsWith('data:image'),'Querformat separat übernehmen');
  const landscape=currentLook().landscapeBackground;
  check(currentLook().background===portrait&&landscape!==portrait,'Querformat erhält das zuvor gewählte Hochformat');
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
  check(el('slotCount').value==='2'&&rows().length===4&&parked(2)&&parked(3)&&faq(0).checked,'Plätze und Freigabe nach erneutem Öffnen');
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
  check(shop.textContent.includes('Am Strand.')&&shop.querySelector('.shop-listen')&&!shop.querySelector('.faq-preview-only'),'Freigegebener Text und vorhandene Tonspur');
  shop.querySelector('.shop-listen').click();await wait(()=>shop.querySelector('audio'),'Bestehende Aufnahme laden');
  const add=[...shop.querySelectorAll('button')].find(b=>b.textContent==='In den Warenkorb');add.click();
  const activeTab=shop.querySelectorAll('.shop-tab')[1],page=shop.querySelector('.scene-shop.creator-page');
  activeTab.click();
  check(page,'Fertige Creator-Landingpage in der Vorschau');
  const originalWidth=frame.width,originalHeight=frame.height;
  for(const [width,height,scene] of [[970,550,landscape],[430,850,portrait],[844,390,landscape],[970,550,landscape]]){
    frame.width=width;frame.height=height;
    await wait(()=>{
      const style=frame.contentWindow.getComputedStyle(page,'::before');
      return frame.contentWindow.innerWidth===width&&frame.contentWindow.innerHeight===height&&
        style.getPropertyValue('--shop-scene').includes(scene)&&style.backgroundImage.includes(scene)&&
        !style.backgroundImage.includes('gradient')&&style.filter==='none'&&style.maskImage==='none';
    },'Gespeicherter Hintergrund bei '+width+' × '+height);
    const picture=page.querySelector('.shop-product:not([hidden]) .shop-frame').getBoundingClientRect();
    const price=page.querySelector('.shop-product:not([hidden]) .shop-price').getBoundingClientRect();
    const firstTab=page.querySelector('.shop-tab').getBoundingClientRect(),secondTab=activeTab.getBoundingClientRect();
    check(page.scrollWidth<=page.clientWidth+1&&picture.width>0&&price.width>0,
      'Vollständige Landingpage ohne Breitenüberlauf bei '+width+' px, Inhalt '+page.scrollWidth+' von '+page.clientWidth);
    const cart=page.querySelector('.shop-cart-outlet').getBoundingClientRect();
    const faq=page.querySelector('.shop-interviews').getBoundingClientRect();
    check(price.top>=picture.bottom&&cart.top>price.top&&secondTab.left>=firstTab.right,'Preis und Warenkorb unter dem Bild bei '+width+' × '+height);
    if(width===970){
      const title=page.querySelector('.shop-hero h1'),rect=title.getBoundingClientRect();
      check(Math.abs(rect.left-picture.left)<=1&&rect.bottom<=firstTab.top&&
        parseFloat(getComputedStyle(title).fontSize)>44&&firstTab.top-page.getBoundingClientRect().top>=height*.4,
        'Großer Titel links über der Bildauswahl, Medien in der unteren Hälfte');
      check(picture.width<=321&&Math.abs(cart.width-picture.width)<=1&&Math.abs(cart.left-picture.left)<=1,'Bild und Warenkorb gleich breit');
      page.querySelector('.shop-tab').click();
      const questions=page.querySelector('.shop-aside:not([hidden]) .shop-questions').getBoundingClientRect();
      check(faq.left>=picture.right&&questions.left>=picture.right&&Math.abs(questions.top-picture.top)<1,'FAQ neben dem großen Bild');
      const answer=page.querySelector('.shop-aside:not([hidden]) .shop-answer');
      const before=page.querySelector('.shop-cart-outlet').getBoundingClientRect().top;
      answer.open=!answer.open;
      check(Math.abs(page.querySelector('.shop-cart-outlet').getBoundingClientRect().top-before)<1,'FAQ ändert die Position des Warenkorbs nicht');
      answer.open=!answer.open;
      activeTab.click();
    }else{
      const bounds=page.getBoundingClientRect(),title=el('previewTitle').getBoundingClientRect();
      check(title.width>100&&title.height>10&&title.right<=el('adjustTextColors').getBoundingClientRect().left,
        'Mobiler Vorschautitel sichtbar neben der Farbanpassung');
      check(picture.left-bounds.left<bounds.width*.08&&picture.width<bounds.width*.5&&faq.left>picture.right,
        'Mobil bleiben Foto und Warenkorb in der linken Spalte, auch ohne FAQ');
      page.querySelector('.shop-tab').click();
      const withFaq=page.querySelector('.shop-product:not([hidden]) .shop-frame').getBoundingClientRect();
      check(Math.abs(withFaq.left-picture.left)<1&&Math.abs(withFaq.width-picture.width)<1,
        'Aktive FAQ verschiebt das mobile Foto nicht');
      activeTab.click();
    }
    check(activeTab.isConnected&&activeTab.getAttribute('aria-pressed')==='true'&&shop.querySelector('.shop-cart-count').textContent==='1'&&
      shop.querySelector('.cart-name').textContent.includes('Platz 1 · Küstenbild'),'Bildauswahl und Warenkorb beim Formatwechsel erhalten');
  }
  frame.width=originalWidth;frame.height=originalHeight;
  const checkoutFrame=()=>el('ownerPreviewDialog')?.querySelector('.creator-checkout[open] iframe');
  const isCheckout=()=>checkoutFrame()?.contentDocument?.querySelector('#purchaseDialog .checkout-form');
  const isPreview=()=>!checkoutFrame()&&el('ownerPreviewDialog')?.open&&el('ownerPreviewBody').querySelector('.shop-cart-count')?.textContent==='1';
  shop.querySelector('.basket-checkout').click();await wait(isCheckout,'Eigene Kassenseite im selben Fenster');
  let checkout=checkoutFrame().contentDocument.getElementById('purchaseDialog');
  const previewId=new URL(checkoutFrame().src).searchParams.get('preview');
  const snapshot=JSON.parse(frame.contentWindow.sessionStorage.getItem('hauau.checkout.preview.'+previewId));
  check(snapshot.items[0].position===1&&snapshot.items[0].name==='Küstenbild'&&!('questions' in snapshot.items[0]),'Nur gekaufte Produktdaten im Kassenentwurf');
  check(checkout.querySelector('h1,h2').textContent==='Kasse'&&checkout.ownerDocument.title==='Kasse · hauau','Titel auf der Kassenseite');
  check(checkout.textContent.includes('0,50')&&!checkout.querySelector('input[value=stripe]'),'Kartenzahlungsminimum');
  checkout.querySelector('input[type=checkbox]').click();checkout.querySelector('button[type=submit]').click();
  check(checkout.querySelector('.checkout-feedback').textContent.includes('19 Credits'),'Simulierter Credits-Kauf');
  checkout.querySelector('.checkout-submit').click();
  await wait(isPreview,'Rückkehr aus der Kasse mit befülltem Warenkorb');
  for(let turn=0;turn<3;turn++){
    shop.querySelector('.basket-checkout').click();await wait(isCheckout,'Erneut zur Kasse');
    if(turn===1)frame.contentWindow.history.back();
    else checkoutFrame().contentDocument.getElementById('checkoutBack').click();
    await wait(isPreview,'Wiederholt direkt zurück zur Landingpage');
    check(shop.isConnected&&shop.querySelector('audio')&&shop.querySelectorAll('.shop-tab')[1].getAttribute('aria-pressed')==='true','Kein Neuaufbau bei Rückkehr');
  }
  check(el('ownerPreviewBody').querySelectorAll('.shop-tab')[1].getAttribute('aria-pressed')==='true','Aktiver Platz nach Rückkehr');
  el('ownerPreviewBody').querySelector('.basket-checkout').click();await wait(isCheckout,'Kasse erneut öffnen');
  const last=doc();frame.contentWindow.location.reload();
  await wait(()=>last!==doc()&&isCheckout(),'Kassenseite mit zurückbehaltenem Warenkorb neu laden');
  frame.contentWindow.history.back();await wait(isPreview,'Browser-Zurück zum Entwurf');
  frame.contentWindow.confirm=()=>true;
  el('ownerPreviewDialog').querySelector('[data-close]').click();el('ownerPreview').click();
  check(el('ownerPreviewBody').querySelector('.shop-cart-count').textContent==='1','Warenkorb beim Wiederöffnen');
  el('ownerPreviewDialog').querySelector('[data-close]').click();
  await wait(()=>!el('workspace').inert&&photos('ownerSlots',4),'Bilder nach der Kasse verfügbar');
  set('slotCount','1','change');
  el('ownerPreview').click();await wait(isPreview,'Warenkorb des verbliebenen Fotos bei kleinerer Platzzahl');
  check(el('ownerPreviewBody').querySelectorAll('.shop-tab').length===1&&el('ownerPreviewBody').querySelector('.shop-tab img'),
    'Gültiges Bild ohne Nummernplatzhalter übernehmen');
  el('ownerPreviewDialog').querySelector('[data-close]').click();
  await wait(()=>!el('workspace').inert,'Zurück zur Auswahl');
  set('slotCount','2','change');media(1).click();drag(0,1);
  el('ownerPreview').click();await wait(isPreview,'Warenkorb folgt dem verschobenen Foto');
  check(el('ownerPreviewBody').querySelector('.cart-name').textContent.includes('Platz 2 · Küstenbild'),'Warenkorbzeile zum richtigen Bild');

  // Compare temporary suggestions with the draft fields before committing any change.
  const colorPage=()=>el('ownerPreviewBody').querySelector('.creator-page');
  const roles=Object.keys(overrides);
  const previewColor=key=>getComputedStyle(colorPage().querySelector('.shop-head-copy')).getPropertyValue('--shop-copy-'+key).trim().toLowerCase();
  const previewColors=()=>roles.map(previewColor).join('/');
  const fieldColors=()=>roles.map(key=>el(key+'Color').firstElementChild.value).join('/');
  const tools=el('textColorTools'),adjust=el('adjustTextColors'),beforeColors=fieldColors();
  const proposal=el('suggestTextColors');
  const leadLightness=()=>getComputedStyle(colorPage().querySelector('.shop-lead')).color.match(/\d+/g)
    .slice(0,3).reduce((sum,value)=>sum+Number(value),0)/3;
  async function propose(){
    const prior=previewColors();
    if(tools.hidden)adjust.click();
    check(!tools.hidden&&previewColors()===prior&&el('undoTextColors').disabled===el('applyTextColors').disabled,
      'Öffnen der Farbauswahl lässt das aktive Format unverändert');
    proposal.click();
    await wait(()=>!proposal.disabled&&!tools.hidden&&previewColors()!==prior,'Nächsten Farbvorschlag anzeigen bei '+frame.width+' px nach '+prior);
    check(fieldColors()===beforeColors&&isPreview(),'Vorschlag lässt Entwurf und Warenkorb unverändert');
    return previewColors();
  }
  check(tools.hidden&&previewColors()===beforeColors,'Neue Vorschau beginnt mit gespeicherten Farben');
  frame.width=430;frame.height=850;
  await wait(()=>getComputedStyle(colorPage(),'::before').backgroundImage.includes(portrait),'Heller Hintergrund vor Farbanalyse');
  const firstSuggestion=await propose(),darkLead=leadLightness();
  check(darkLead<34&&darkLead>15,'Ein Schritt dunkler auf hellem Bild');
  await propose();
  el('undoTextColors').click();
  check(previewColors()===firstSuggestion,'Einen Vorschlag zurückgehen');
  el('lighterTextColors').click();
  check(leadLightness()>darkLead,'Schrift aufhellen');
  el('undoTextColors').click();
  check(previewColors()===firstSuggestion,'Aufhellen einzeln rückgängig machen');
  el('cancelTextColors').click();
  check(tools.hidden&&fieldColors()===beforeColors&&previewColors()===beforeColors&&isPreview(),'Verwerfen stellt alle Textfarben wieder her');

  frame.width=970;frame.height=550;
  await wait(()=>getComputedStyle(colorPage(),'::before').backgroundImage.includes(landscape),'Dunkler Hintergrund vor Farbanalyse');
  const lightSuggestion=await propose(),lightLead=leadLightness();
  check(lightLead>34&&lightLead<53,'Ein Schritt heller auf dunklem Bild');
  el('darkerTextColors').click();
  check(leadLightness()<lightLead,'Schrift abdunkeln');
  const darkened=previewColors();
  el('resetTextColors').click();
  check(!tools.hidden&&roles.every(key=>!previewColor(key))&&el('pick-accent').value==='#ce1449'&&!colorPage().classList.contains('custom-wide-accent')&&
    getComputedStyle(colorPage().querySelector('.shop-head-copy em')).backgroundImage.includes('gradient'),
    'Zurücksetzen entfernt alle individuellen Farben und zeigt wieder den Verlauf');
  const heading=()=>getComputedStyle(colorPage().querySelector('.shop-head-copy em'));
  const gradient=heading().backgroundImage;
  const gradientField=()=>getComputedStyle(el('previewGradient')).backgroundImage;
  check(!el('previewGradientLabel').hidden&&gradientField()===gradient,'Verlaufsregler zeigt denselben Verlauf wie die Überschrift');
  const cartColor=getComputedStyle(colorPage().querySelector('.buy-media')).backgroundImage;
  el('darkerTextColors').click();
  check(heading().backgroundImage.includes('gradient')&&heading().backgroundImage!==gradient&&gradientField()===heading().backgroundImage&&
    heading().backgroundImage.includes('47%')&&heading().backgroundImage.includes('81%')&&!previewColor('accent')&&
    previewColor('start')&&previewColor('end')&&getComputedStyle(colorPage().querySelector('.buy-media')).backgroundImage===cartColor,
    'Abdunkeln behält beide Verlaufsfarben, Zwischenstufen und die unveränderte Seitenpalette');
  el('lighterTextColors').click();
  check(heading().backgroundImage===gradient,'Gegenläufiger Schritt stellt den Originalverlauf exakt wieder her');
  el('undoTextColors').click();
  el('undoTextColors').click();
  const choose=(id,value)=>{const input=el(id);input.value=value;input.dispatchEvent(new Event('input'));input.dispatchEvent(new Event('change'));};
  choose('previewAccent','#2050f0');choose('previewAccentEnd','#10c5a0');
  check(previewColor('start')==='#2050f0'&&previewColor('end')==='#10c5a0'&&heading().backgroundImage.includes('gradient')&&gradientField()===heading().backgroundImage,
    'Zwei eigene Verlaufsfarben nur im Querformat');
  el('lighterTextColors').click();
  check(previewColor('start')!=='#2050f0'&&previewColor('end')!=='#10c5a0','Eigene Verlaufsfarben zusammen aufhellen');
  frame.width=430;frame.height=850;
  await wait(()=>el('textColorFormat').textContent==='Hochformat'&&el('previewAccent').value==='#336699'&&
    el('previewAccentEnd').parentElement.hidden,'Hochformat behält seine eigene Farbauswahl');
  frame.width=970;frame.height=550;
  await wait(()=>el('textColorFormat').textContent==='Querformat'&&!el('previewAccentEnd').parentElement.hidden,'Eigener Verlauf im Querformat');
  el('undoTextColors').click();
  check(previewColor('start')==='#2050f0'&&previewColor('end')==='#10c5a0','Eigene Verlaufsfarben nach Drehung erhalten');
  el('undoTextColors').click();el('undoTextColors').click();
  check(heading().backgroundImage===gradient,'Beide Farbfelder einzeln rückgängig machen');
  proposal.click();
  await wait(()=>!proposal.disabled&&heading().backgroundImage!==gradient,'Automatischer Vorschlag für den Verlauf');
  check(heading().backgroundImage.includes('gradient')&&!previewColor('accent')&&previewColor('start')&&previewColor('end'),
    'Die Bildanalyse lässt die Überschrift als Verlauf stehen');
  el('undoTextColors').click();
  check(heading().backgroundImage===gradient,'Automatischen Verlaufsvorschlag verwerfen');
  el('undoTextColors').click();
  check(previewColors()===darkened,'Zurücksetzen rückgängig machen');
  el('undoTextColors').click();
  check(previewColors()===lightSuggestion,'Zweiter Schritt stellt den Vorschlag wieder her');
  el('applyTextColors').click();
  check(tools.hidden&&fieldColors()===lightSuggestion&&previewColors()===lightSuggestion&&isPreview()&&
    el('ownerPreviewBody').querySelector('.cart-name').textContent.includes('Platz 2 · Küstenbild'),'Drei Textfarben übernehmen und Warenkorb behalten');
  frame.width=430;frame.height=850;
  await wait(()=>previewColors()===beforeColors&&fieldColors()===beforeColors,'Querformat ändert Hochformat nicht');
  check(await propose()===firstSuggestion,'Hochformat nach der Drehung erneut auswerten');
  el('applyTextColors').click();
  check(fieldColors()===firstSuggestion&&previewColors()===firstSuggestion,'Eigene Textfarben im Hochformat');
  frame.width=originalWidth;frame.height=originalHeight;
  await wait(()=>previewColors()===lightSuggestion&&fieldColors()===lightSuggestion,'Hochformat ändert Querformat nicht');
  el('ownerPreviewDialog').querySelector('[data-close]').click();
  el('styleTab').click();
  const manual=el('leadColor').lastElementChild;
  manual.value='#176d82';manual.dispatchEvent(new Event('input',{bubbles:true}));
  await wait(()=>el('saveDraft').disabled&&!el('workspace').inert,'Nachträgliche manuelle Textfarbe sichern');
  el('stylePreview').click();await wait(isPreview,'Nachbearbeitete Vorschau mit Warenkorb öffnen');
  check(previewColors()===['#176d82',...lightSuggestion.split('/').slice(1)].join('/')&&previewColors()===fieldColors(),
    'Die manuelle Änderung ersetzt nur die erste Textfarbe');
  frame.width=430;frame.height=850;
  await wait(()=>previewColors()===firstSuggestion&&fieldColors()===firstSuggestion,'Unveränderte Hochformatfarben nach manueller Änderung');
  frame.width=originalWidth;frame.height=originalHeight;
  await wait(()=>previewColor('lead')==='#176d82','Manueller Farbwert im Querformat');
  adjust.click();el('resetTextColors').click();
  choose('previewAccent','#2050f0');choose('previewAccentEnd','#10c5a0');
  el('lighterTextColors').click();choose('previewLead','#176d82');
  const pickedGradient=heading().backgroundImage;
  el('applyTextColors').click();
  await wait(()=>el('saveDraft').disabled&&!el('workspace').inert,'Verlauf aus der Querformat-Auswahl sichern');
  el('ownerPreviewDialog').querySelector('[data-close]').click();
  el('stylePreview').click();await wait(isPreview,'Gesicherten eigenen Verlauf erneut öffnen');
  check(heading().backgroundImage===pickedGradient&&previewColor('lead')==='#176d82','Eigener Verlauf und Helligkeit bleiben erhalten');
  el('ownerPreviewDialog').querySelector('[data-close]').click();
  el('selectionTab').click();
  await wait(()=>!el('workspace').inert,'Tausch zurücknehmen');drag(1,0);
  await wait(()=>!el('workspace').inert&&!el('publishPage').disabled,'Veröffentlichungsaktion verfügbar');el('publishPage').click();
  check(el('publishDialog').open&&el('publicationFaqHelp').textContent.includes('1'),'Eine aktive FAQ direkt vor Veröffentlichung');
  el('confirmPublish').click();
  await wait(()=>!el('publicActions').hidden,'Lokale Test-Veröffentlichung');
  await wait(()=>!el('workspace').inert,'Veröffentlichung bestätigt');
  faq(0).click();
  check(!faq(0).checked&&!el('publishPage').disabled&&!el('publicActions').hidden&&!el('saveDraft').hidden,
    'Änderung der veröffentlichten FAQ bleibt zunächst im Entwurf');
  faq(0).click();
  check(el('saveDraft').hidden&&el('publishPage').textContent==='Pausieren','Gespeicherte Freigabe wiederherstellen');
  check(el('publicPage').href==='https://hauau-dev.web.app/promotion.html?campaign='+key,'Teilbarer Link für das angemeldete Projekt');
  check(el('publicPage').textContent.includes(el('publicPage').href),'Besucherlink muss lesbar sein');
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
  const save=el('saveDraft'),title=el('workspaceHeading');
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
  el('slotCount').value='1';el('slotCount').dispatchEvent(new Event('change'));el('otherMedia').querySelector('.assign').click();
  el('pageTitle').value='Vorschau zuhause';el('pageTitle').dispatchEvent(new Event('input'));
  el('ownerSlots').scrollIntoView();
  await wait(()=>el('ownerSlots').querySelector('.faq-toggle'),'Datei-FAQ im lokalen Entwurf laden');
  el('ownerSlots').querySelector('.faq-toggle').click();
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
  const checkout=()=>el('ownerPreviewDialog').querySelector('.creator-checkout[open] iframe')?.contentDocument;
  await wait(()=>checkout()?.querySelector('.checkout-form'),'Lokale Fassung an der Kasse');
  checkout().getElementById('checkoutBack').click();
  await wait(()=>!checkout()&&el('ownerPreviewDialog')?.open&&el('ownerPreviewBody').querySelector('.shop-cart-count')?.textContent==='1','Direkte Rückkehr zum lokalen Entwurf');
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
  const lookup=el('giftForm');
  lookup.recipient.value='other@example.test';
  el('walletLookup').querySelector('button').click();
  await wait(()=>!el('walletLog').textContent&&!lookup.recipient.value);
  await wait(()=>el('walletLookup').querySelector('button')&&!lookup.querySelector('button').disabled);
  filter.value='premium';filter.dispatchEvent(new Event('change',{bubbles:true}));
  await wait(()=>el('walletLog').textContent.includes('member@example.test'));
  lookup.recipient.value='denied@example.test';
  lookup.credits.value='10';
  frame.contentWindow.confirm=()=>true;
  lookup.requestSubmit();
  await wait(()=>!el('walletLog').textContent&&!lookup.recipient.value);
}

async function localizedAdminScenario(){
  const frame=document.querySelector('iframe');
  const el=id=>frame.contentDocument.getElementById(id);
  async function wait(check,message){
    for(let i=0;i<350;i++){if(check())return;await new Promise(r=>setTimeout(r,20));}
    throw Error(message+' '+(el('status')?.textContent||''));
  }
  for(const [index,code] of window.adminLocales.entries()){
    const width=index%2?900:390;
    const labels=await(await fetch('/assets/assets/lang/'+code+'.json')).json();
    const previous=frame.contentDocument;
    frame.width=width;
    sessionStorage.setItem('hauau.avatarListLocale',code==='fr'?code:'en');
    frame.src='/kampagnen-admin.html'+(code==='fr'?'':'?lang='+code);
    await wait(()=>frame.contentDocument!==previous&&el('desk')&&!el('desk').hidden&&el('artistSubmit').textContent===labels['campaignAdmin.artist.find'],'Admin locale '+code);
    const doc=frame.contentDocument;
    if(doc.documentElement.lang!==code||doc.documentElement.dir!==(['ar','he','fa'].includes(code)?'rtl':'ltr'))throw Error('Language direction '+code);
    for(const node of doc.querySelectorAll('[data-label]')){
      if(!labels[node.dataset.label]||node.textContent!==labels[node.dataset.label])throw Error(code+' '+node.dataset.label);
    }
    if(el('search').placeholder!==labels['campaignAdmin.artist.tagHint']||el('tabs').getAttribute('aria-label')!==labels['campaignAdmin.areas'])throw Error('Search copy '+code);
    el('menuToggle').click();
    el('tabs').querySelector('[href="#declarations"]').click();
    await wait(()=>el('requests').textContent.includes('example.test'),'Declaration '+code);
    if(el('pageTitle').textContent!==labels['campaignAdmin.declarations']||el('requests').querySelector('button').textContent!==labels['campaignAdmin.mark'])throw Error('Declaration copy '+code);
    if(code==='de'){
      frame.contentWindow.confirm=()=>true;
      const previousMark=el('requests').querySelector('button');
      previousMark.click();
      el('declarationActions').querySelector('button').click();
      await wait(()=>!previousMark.isConnected&&!el('requests').querySelector('button')&&el('requests').textContent.includes(labels['campaignAdmin.handled']),'Concurrent status');
    }
    el('declarationActions').querySelector('button').click();
    await wait(()=>!el('requests').childElementCount&&el('status').textContent===labels['campaignAdmin.denied'],'Denied refresh '+code);
    if(code==='de'){
      const navigate=id=>el('tabs').querySelector('[href="#'+id+'"]').click();
      navigate('pricing');
      await wait(()=>!el('pricing').hidden&&el('tariffs').querySelector('input'),'Prices');
      const budget=el('tariffs').querySelector('input'),save=el('priceActions').lastElementChild;
      budget.value='28000';budget.dispatchEvent(new frame.contentWindow.Event('input'));
      save.click();
      await wait(()=>!save.disabled&&el('status').textContent===labels['campaignAdmin.priceInvalid'],'Keyed price error');
      navigate('discover');await wait(()=>!el('discover').hidden,'Return to search');
      navigate('pricing');await wait(()=>!el('pricing').hidden,'Return to prices');
      if(!budget.isConnected||budget.value!=='28000')throw Error('Price input lost');
      save.click();
      await wait(()=>!save.disabled&&el('status').textContent===labels['campaignLook.designConflict'],'Conflict');
      if(!budget.isConnected||budget.value!=='28000')throw Error('Price draft replaced');
      save.click();
      await wait(()=>!save.disabled&&el('status').textContent===labels['campaignAdmin.pricesSaved'],'Save after conflict');
    }
  }
}

async function adminSearchScenario(){
  const frame=document.querySelector('iframe'),el=id=>frame.contentDocument.getElementById(id);
  async function wait(check,message){
    for(let i=0;i<300;i++){if(check())return;await new Promise(r=>setTimeout(r,20));}
    throw Error(message);
  }
  const visible=()=>el('discover')&&!el('desk').hidden&&!el('discover').hidden;
  const searchReady=()=>visible()&&!el('desk').hasAttribute('aria-busy')&&!el('menuToggle').hidden;
  await wait(searchReady,'Suchmaske');
  if(!el('accountEmail').textContent)throw Error('Freigegebenes Konto fehlt');
  const before=frame.contentDocument,role=Promise.withResolvers();
  window.holdRole=role.promise;
  frame.contentWindow.location.reload();
  await wait(()=>frame.contentDocument!==before&&visible()&&el('artistSearch').onsubmit,'Suchmaske vor Rollenfreigabe');
  const input=el('search');
  input.focus();input.value='Test';input.dispatchEvent(new Event('input'));
  const controls=['menuToggle','account','adminFooter','discoverNext','poolDrawer','artistChoices'];
  if(controls.some(id=>!el(id).getClientRects().length||!el(id).closest('[inert]'))||
     !el('artistSubmit').disabled||el('accountEmail').textContent||el('tabs').childElementCount)
    throw Error('Sichtbarkeit oder Aktion vor Rollenfreigabe');
  const top=input.getBoundingClientRect().top;
  el('artistSearch').requestSubmit();
  if(input.value!=='Test'||el('artistApplied').childElementCount)throw Error('Suche zu früh ausgelöst');
  role.resolve();
  await wait(()=>searchReady()&&!el('artistSubmit').disabled,'Rollenfreigabe nach Reload');
  if(input!==el('search')||input.value!=='Test'||frame.contentDocument.activeElement!==input||
     !el('accountEmail').textContent||input.getBoundingClientRect().top!==top||
     controls.some(id=>el(id).closest('[inert]')))throw Error('Übergabe der Suchmaske');
  el('artistSubmit').click();
  await wait(()=>el('artistPages').textContent.includes('Keine passenden'),'Leere Suche');
  const gate=Promise.withResolvers();
  frame.contentWindow.holdDraft=gate.promise;
  el('poolDrawer').open=true;
  frame.contentWindow.location.hash='catalog/landingpage';
  await wait(()=>!el('campaignLoading').hidden,'Auf Entwurf warten');
  el('adminHome').click();
  await wait(searchReady,'Zurück zur Suche');
  gate.resolve();
  await wait(()=>el('poolList').textContent.includes('Keine Medien'),'Frühere Runden');
  if(!searchReady()||!el('artistApplied').textContent.includes('Test'))throw Error('Suchzustand verloren');
  frame.contentWindow.location.hash='catalog/landingpage';
  await wait(()=>!el('catalog').hidden&&!el('landingpage').hidden,'Editor erneut öffnen');
  el('adminHome').click();
  await wait(searchReady,'Zurück vor Rechteentzug');
  const previous=frame.contentDocument,denied=Promise.withResolvers();
  window.holdRole=denied.promise;
  frame.contentWindow.location.reload();
  await wait(()=>frame.contentDocument!==previous&&visible()&&el('artistSearch').onsubmit,'Wiederholter Reload');
  if(!el('adminFooter').inert||el('artistApplied').childElementCount||el('artistResults').childElementCount)
    throw Error('Veraltete Daten oder aktive Navigation');
  denied.resolve();
  await wait(()=>el('app-entry'),'Rechteentzug beim Reload');
}

async function adminCheckoutScenario(){
  const frame=document.querySelector('iframe'),doc=()=>frame.contentDocument,el=id=>doc().getElementById(id);
  async function wait(predicate,message){
    for(let i=0;i<450;i++){if(predicate())return;await new Promise(r=>setTimeout(r,24));}
    throw Error(message+' '+(el('status')?.textContent||''));
  }
  const check=(value,msg)=>{if(!value)throw Error(msg);};
  const ready=()=>el('desk')&&!el('desk').hidden&&!el('catalog').hidden;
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
  const picker=el('templates'),save=el('templateActions').querySelector('button');
  save.click();
  await wait(()=>!save.disabled&&picker.value,'Erste Vorlage');
  const first=picker.value;
  el('title').value='Mein lokaler Entwurf';
  el('title').dispatchEvent(new Event('input',{bubbles:true}));
  save.click();
  await wait(()=>!save.disabled&&!picker.value&&el('status').textContent.includes('Eigener Entwurf'),'Vorlagenkonflikt');
  check(el('title').value==='Mein lokaler Entwurf'&&picker.options[1].textContent==='Anderer Entwurf','Beide Fassungen erhalten');
  save.click();
  await wait(()=>!save.disabled&&picker.value&&picker.value!==first,'Eigener Entwurf als separate Vorlage gespeichert');
  picker.value=first;picker.dispatchEvent(new Event('change'));
  check(el('title').value==='Anderer Entwurf','Andere Vorlage nicht überschrieben');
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
  set('slotCount','2','change');el('otherMedia').querySelector('.assign').click();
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
  check(el('slotCount').value==='2'&&el('ownerSlots').children[0].textContent.includes('Küstenbild')&&
    el('ownerSlots').querySelector('.media-toggle').checked,'Belegung übernommen');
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
  const faq=frame=>field(frame,'ownerSlots').querySelector('.faq-toggle');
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
  field(first,'otherMedia').querySelector('.assign').click();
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
    field(first,'selectionTab').click();faq(first).click();field(first,'saveDraft').click();
    await wait(()=>faq(second).checked,'Externe Einwilligung im offenen zweiten Editor übernehmen');
    check(title.value===raw&&title.selectionStart===3&&title.selectionEnd===9,'Rohtext und Textauswahl erhalten');
    check(second.contentDocument.activeElement===title&&!field(second,'style').hidden,'Fokus und Stilvorschau erhalten');
    field(second,'saveDraft').click();
    await wait(()=>field(first,'pageTitle').value===raw.trim(),'Titel gegen den aktuellen Serverstand sichern');

    enter(second,'pageTitle','Mein Konflikttext');
    faq(first).click();field(first,'styleTab').click();
    enter(first,'pageTitle','Titel aus erstem Tab');field(first,'saveDraft').click();
    await wait(()=>!faq(second).checked,'Andere Feldänderung auch beim Titelkonflikt übernehmen');
    check(title.value==='Mein Konflikttext'&&!field(second,'saveDraft').hidden&&!field(second,'saveDraft').disabled,'Eigene Eingabe bis zum ausdrücklichen Sichern behalten');
    check(field(first,'pageTitle').value==='Titel aus erstem Tab','Bestätigten Titel im ersten Tab behalten');
    const conflictMessage=field(second,'saveState').textContent;
    second.contentWindow.confirm=()=>true;enter(second,'creatorPages','ohne-medien','change');
    await wait(()=>ready(second)&&field(second,'status').textContent.includes('Mediathek offline'),'Fehler beim Medienabruf des Zielentwurfs');
    check(field(second,'saveState').textContent===conflictMessage&&title.value==='Mein Konflikttext','Ungelösten Konflikt der bisherigen Seite erhalten');
    field(second,'saveDraft').click();
    await wait(()=>field(first,'pageTitle').value==='Mein Konflikttext','Bewusst gesicherten Konflikttext übernehmen');

    field(first,'selectionTab').click();faq(first).click();
    enter(second,'pageTitle','Gleichzeitig gesichert');
    field(first,'saveDraft').click();field(second,'saveDraft').click();
    await wait(()=>ready(first)&&ready(second)&&field(first,'pageTitle').value==='Gleichzeitig gesichert'&&
      faq(second).checked&&field(first,'saveDraft').disabled&&field(second,'saveDraft').disabled,
      'Beide unabhängigen Änderungen trotz gleichzeitiger Sicherung übernehmen');
    first.contentWindow.confirm=()=>true;field(first,'publishPage').click();
    field(first,'confirmPublish').click();
    await wait(()=>!field(second,'publicActions').hidden&&field(second,'publishPage').textContent==='Pausieren','Veröffentlichung derselben Fassung im zweiten Tab anzeigen');
    field(second,'publishPage').click();field(second,'confirmPublish').click();
    await wait(()=>field(first,'publicActions').hidden&&field(first,'liveState').textContent==='Pausiert','Pause im ersten Tab übernehmen');
    field(first,'publishPage').click();field(first,'confirmPublish').click();
    await wait(()=>!field(second,'publicActions').hidden,'Erneut freigeben');

    enter(second,'creatorPages','zurueckgezogen','change');
    await wait(()=>ready(second)&&field(second,'status').textContent.includes('nicht gefunden'),'Fehlgeschlagener Entwurfswechsel');
    enter(first,'pageTitle','Nach fehlgeschlagenem Wechsel');field(first,'saveDraft').click();
    await wait(()=>field(second,'pageTitle').value==='Nach fehlgeschlagenem Wechsel','Offenen Entwurf nach fehlgeschlagenem Wechsel weiter synchronisieren');

    function assign(frame,position,media){
      field(frame,'ownerSlots').children[position].querySelector('.seat-action').click();
      [...field(frame,'ownerLibrary').querySelectorAll('.assign')].find(button=>button.querySelector('strong').textContent===['Küstenbild','Wald'][media]).click();
    }
    enter(first,'slotCount','4','change');
    for(const i of [1,2,3])assign(first,i,0);
    field(first,'saveDraft').click();
    await wait(()=>field(second,'slotCount').value==='4'&&field(second,'ownerSlots').querySelectorAll('.media-toggle:checked').length===4,
      'Vier belegte Plätze im zweiten Tab');
    field(second,'selectionTab').click();assign(second,3,1);
    assign(first,1,1);enter(first,'slotCount','3','change');field(first,'saveDraft').click();
    const hasWald=(frame,i)=>field(frame,'ownerSlots').children[i]?.textContent.includes('Wald');
    await wait(()=>hasWald(second,1)&&hasWald(second,3)&&!field(second,'saveDraft').hidden,'Geänderten Platz 2 und lokalen Platz 4 behalten');
    field(second,'saveDraft').click();
    await wait(()=>hasWald(first,1)&&hasWald(first,3),'Beide geänderten Plätze gegen aktuellen Serverstand sichern');
    for(const frame of [first,second]){
      const last=field(frame,'ownerSlots').children[3],toggle=last.querySelector('.media-toggle');
      check(field(frame,'slotCount').value==='3'&&last.classList.contains('parked')&&toggle.disabled&&!toggle.checked,
        'In beiden Tabs bleibt der parallel geänderte vierte Platz nach dem Verkleinern ausgeschaltet');
    }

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
    await wait(()=>field(second,'pageTitle').value==='Quelle widerrufen'&&field(second,'publishPage').textContent==='Pausieren','Entzogene Quelle erlaubt nur das Pausieren');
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
      !field(second,'ownerLibrary').querySelector('.file-row')&&!win.sessionStorage.getItem(workKey),
      'Private Texte, Arbeitskopie, Medien und Vorschau nach explizitem Rechteentzug verwerfen');
    check(first.contentDocument===originals[0]&&second.contentDocument===originals[1],'Beide ursprünglichen Editordokumente erhalten');
  }finally{other.close();}
}

async function missingDraftScenario(){
  const frame=document.querySelector('iframe'),el=id=>frame.contentDocument?.getElementById(id);
  const prefix='hauau.creatorDraft.hauau-dev.local-owner.';
  const draft=(id,title)=>({id,revision:2,avatarId:'a',items:[null],slotCount:1,
    design:{title,language:'de',look:{scene:'coast'}}});
  const go=id=>{frame.src='/creator-landing.html?lang=de&page='+id;};
  async function wait(check,message){
    for(let i=0;i<350;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,20));}
    throw Error(message+' · '+(el('status')?.textContent||''));
  }
  const ready=()=>el('workspace')&&!el('workspace').hidden&&!el('workspace').inert;
  let release;
  window.listReads=[];
  window.holdCreatorLists=new Promise(resolve=>release=resolve);
  sessionStorage.setItem(prefix+'missing',JSON.stringify(draft('missing','Retired copy')));
  sessionStorage.setItem(prefix+'valid',JSON.stringify(draft('valid','Local edit')));
  sessionStorage.setItem(prefix+'view',JSON.stringify({id:'missing',revision:2,serverAvatar:'a',preview:{revision:2}}));
  go('missing');
  await wait(ready,'Workspace blocked by removed draft or later list pages');
  if(el('creatorPages').value!=='valid'||el('pageTitle').value!=='Local edit'||el('ownerPreviewDialog').open||
      sessionStorage.getItem(prefix+'missing')||new URL(frame.contentWindow.location.href).searchParams.get('page')!=='valid'){
    throw Error('Wrong draft after missing link');
  }
  el('creatorAvatar').dispatchEvent(new Event('pointerdown'));
  if(!el('creatorAvatar').disabled||listReads.length)throw Error('Prefetched inactive options');
  el('creatorPages').dispatchEvent(new Event('pointerdown'));
  el('creatorPages').focus();
  el('creatorPages').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown'}));
  el('pageTitle').value='Edited before list completion';el('pageTitle').dispatchEvent(new Event('input',{bubbles:true}));
  release();
  await wait(()=>el('creatorPages').options.length===2,'List completion');
  if(listReads.join()!=='creatorPages'||el('creatorAvatar').options.length!==1)throw Error('Duplicate or unrelated options');
  if(el('pageTitle').value!=='Edited before list completion'||el('creatorAvatar').value!=='a')throw Error('Late list overwrote input');
  const before=frame.contentDocument;
  frame.contentWindow.location.reload();
  await wait(()=>frame.contentDocument!==before&&ready(),'Recovered editor on reload');
  if(el('pageTitle').value!=='Edited before list completion'||el('creatorPages').value!=='valid')throw Error('Recovered edits lost');
  frame.contentWindow.confirm=()=>true;
  el('newPage').click();
  await wait(()=>ready()&&!el('creatorAvatar').disabled,'New draft');
  if(listReads.length!==1||el('creatorAvatar').value!=='a')throw Error('New draft eagerly paginated');
  el('creatorAvatar').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown'}));
  await wait(()=>el('creatorAvatar').options.length===2,'Keyboard avatar choice');
  if(listReads.join()!=='creatorPages,myAvatars')throw Error('Unexpected follow-up reads');
  const prior=frame.contentDocument;
  go('later');
  await wait(()=>frame.contentDocument!==prior&&ready(),'Selected avatar on a later page');
  if(el('creatorAvatar').value!=='b'||el('creatorPages').value!=='later'||listReads.join()!=='creatorPages,myAvatars,myAvatars')
    throw Error('Direct entry skipped its selected avatar or loaded unrelated pages');
  for(const key of ['offline','denied']){
    const previous=frame.contentDocument;
    sessionStorage.setItem(prefix+key,JSON.stringify(draft(key,'Private')));
    go(key);
    await wait(()=>frame.contentDocument!==previous&&el('reloadWorkspace')&&!el('reloadWorkspace').hidden,'Expected retry '+key);
    if(!el('workspace').hidden||!!sessionStorage.getItem(prefix+key)!==(key==='offline'))throw Error('Unsafe recovery '+key);
  }
}

async function refreshScenario(){
  const frame=document.querySelector('iframe'),el=id=>frame.contentDocument?.getElementById(id);
  const ready=()=>el('workspace')&&!el('workspace').hidden&&!el('workspace').inert;
  async function wait(check,message){
    for(let i=0;i<450;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,20));}
    throw Error(message+' · '+(el('status')?.textContent||''));
  }
  function title(value){el('pageTitle').value=value;el('pageTitle').dispatchEvent(new Event('input',{bubbles:true}));}
  async function refresh(denied=false,earlyEye=false){
    const active=frame.dataset.hauauOwnerActive==='true'&&el('ownerPreviewDialog').open;
    const editorInterrupted=!denied&&!active&&!earlyEye&&frame.dataset.hauauOwnerActive==='true';
    const outcome=denied?'&denied=1':(active||editorInterrupted)?'&interrupt=1':'';
    await fetch('/refresh-round?preview='+(active?1:0)+outcome,{method:'POST'});
    const handoff='hauau.creatorPreview.reload';
    const start=()=>document.getElementById('creator-preview-start');
    if(active){
      await wait(()=>[...el('ownerPreviewBody').querySelectorAll('.shop-tab')].every(tab=>tab.querySelector('img')?.naturalWidth),'Alle Bilder vor Reload');
      frame.contentWindow.dispatchEvent(new Event('pagehide'));
      const saved=JSON.parse(sessionStorage.getItem(handoff));
      if(!saved||JSON.stringify(saved).includes('answer.wav')||saved.items.some(i=>!i.thumbnail?.startsWith('data:image/')))throw Error('Auf Vorschaubilder begrenzte Übergabe fehlt');
      for(const change of [{at:Date.now()-60000},{login:'other'},{route:'#/home'},{revision:77},{format:77}]){
        sessionStorage.setItem(handoff,JSON.stringify({...saved,...change}));
        if(startCreatorPreview('reload')||start()||sessionStorage.getItem(handoff))throw Error('Ungültige Übergabe nicht verworfen');
      }
      sessionStorage.setItem(handoff,JSON.stringify(saved));
      await creatorPaint;
      if(!startCreatorPreview('reload'))throw Error('Keine direkte Vorschau');
      start().style.height=frame.height+'px';
      const preview=()=>start()?.contentDocument?.querySelector('#ownerPreviewDialog[open]');
      await new Promise(resolve=>requestAnimationFrame(resolve));
      if(start()?.style.visibility!=='visible'||!preview()?.clientHeight||!preview().querySelector('.shop-cart-count'))throw Error('Erster Bildaufbau ohne Vorschau');
      await wait(()=>preview()?.querySelectorAll('.shop-mini img').length===4&&
        [...preview().querySelectorAll('.shop-mini img')].every(img=>img.naturalWidth),'Vier Fotos vor erster Serverantwort');
      if(!denied){
        const earlyTabs=preview().querySelectorAll('.shop-tab');
        if(earlyTabs[3].getAttribute('aria-pressed')!=='true'||preview().querySelector('.shop-cart-count').textContent!=='1'||
            !preview().querySelector('.cart-mini img')||Math.abs(preview().scrollTop-previewScroll)>1)throw Error('Erste Vorschau weicht von der letzten Ansicht ab');
        earlyTabs[1].click();
        const early=id=>start().contentDocument.getElementById(id);
        early('adjustTextColors').click();
        early('darkerTextColors').click();
        if(early('textColorTools').hidden||early('undoTextColors').disabled||
          !getComputedStyle(early('previewGradient')).backgroundImage.includes('gradient'))throw Error('Farbverlauf vor der ersten Antwort nicht bedienbar');
      }
    }else if(frame.dataset.hauauOwnerActive==='true'){
      // In production the frame's pagehide precedes the new parent document.
      frame.contentWindow.dispatchEvent(new Event('pagehide'));
      const saved=JSON.parse(sessionStorage.getItem(handoff));
      if(!saved?.editor||saved.items||JSON.stringify(saved).includes('answer.wav'))throw Error('Editorzustand fehlt oder enthält eine Audiodatei');
      if(!startCreatorPreview('reload',null))throw Error('Kein direkter Editorstart');
      if(new URL(start().src).searchParams.get('_creatorEntry')!=='entry-test')throw Error('Editorstart ohne passende HTML-Version');
      start().finish();
      sessionStorage.setItem(handoff,JSON.stringify(saved));
      await editorPaint;
      if(!startCreatorPreview('reload',editorPaint))throw Error('Editorstart aus dem Hauptdokument fehlt');
      // The notification of a just completed save can reach the parent
      // after the matching editor has already taken over the same revision.
      const notice=key+'.confirmedRevision',value=localStorage.getItem(notice);
      if(JSON.parse(value)?.revision!==saved.revision)throw Error('Gesicherte Revision fehlt');
      window.dispatchEvent(new StorageEvent('storage',{key:notice,newValue:value,storageArea:localStorage}));
      if(!start())throw Error('Bestätigung derselben Revision entfernt den frühen Editor');
      if(!earlyEye){
        const next=JSON.stringify({...JSON.parse(value),revision:saved.revision+1});
        window.dispatchEvent(new StorageEvent('storage',{key:notice,newValue:next,storageArea:localStorage}));
        if(start())throw Error('Veralteter Editor nach neuer Revision');
        sessionStorage.setItem(handoff,JSON.stringify(saved));
        if(!startCreatorPreview('reload',editorPaint))throw Error('Editor vor erneuter Prüfung fehlt');
      }
      const first=id=>start()?.contentDocument?.getElementById(id);
      await new Promise(resolve=>requestAnimationFrame(resolve));
      if(start()?.style.visibility!=='visible'||!first('workspace')?.clientHeight||first('style').hidden)
        throw Error('Erster Bildaufbau ohne Editor');
      if(first('pageTitle').value!==el('pageTitle').value||!first('workspaceLoading').hidden||first('stylePreview').disabled)throw Error('Falscher Editor beim Start');
      first('selectionTab').click();
      await wait(()=>first('ownerSlots').querySelectorAll('img').length===4&&
        [...first('ownerSlots').querySelectorAll('img')].every(img=>img.naturalWidth),'Vier Fotos vor erster Editorantwort');
      if(earlyEye){
        const switches=first('ownerSlots').querySelectorAll('.media-toggle');
        for(const toggle of switches)toggle.click();
        if(!first('stylePreview').disabled)throw Error('Auge bei vier ausgeschalteten Plätzen');
        switches[0].click();
        if(first('stylePreview').disabled)throw Error('Auge reagiert nicht auf den ersten aktivierten Platz');
        for(const toggle of [...switches].slice(1))toggle.click();
        const view=start().creatorStart.view,choice=view.closedPreview;
        const keys=choice.keys.slice(),oldFile=JSON.parse(keys[3]);
        oldFile[4]='previous-version';keys[3]=JSON.stringify(oldFile);
        view.closedPreview={...choice,keys};
        first('stylePreview').click();
        if(first('ownerPreviewBody').querySelectorAll('.shop-tab')[0].getAttribute('aria-pressed')!=='true'||
          first('ownerPreviewBody').querySelector('.shop-cart-count').textContent!=='0')throw Error('Auswahl einer alten Dateiversion übernommen');
        first('ownerPreviewDialog').querySelector('[data-close]').click();
        view.closedPreview=choice;
        first('stylePreview').click();
        if(!first('ownerPreviewDialog').open)throw Error('Das Auge wartet auf den Server');
        if(first('ownerPreviewBody').querySelectorAll('.shop-tab')[3].getAttribute('aria-pressed')!=='true'||
          first('ownerPreviewBody').querySelector('.shop-cart-count').textContent!=='1')throw Error('Frühe Vorschau verliert Auswahl nach Editor-Reload');
        first('ownerPreviewDialog').querySelector('[data-close]').click();
        if(first('selection').hidden||first('ownerPreviewDialog').open)throw Error('Frühe Rückkehr zur Auswahl');
        first('stylePreview').click();
        first('ownerPreviewBody').querySelectorAll('.shop-tab')[2].click();
      }else first('styleTab').click();
    }
    let old=frame.contentDocument;
    if(denied)window.dispatchEvent(new Event('beforeunload'));
    frame.contentWindow.location.reload();
    if(editorInterrupted){
      const first=start(),title=first.contentDocument.getElementById('pageTitle').value;
      await fetch('/editor-read-started');
      window.dispatchEvent(new Event('beforeunload'));
      await fetch('/release-draft',{method:'POST'});
      await wait(()=>el('status')?.textContent==='Abruf abgebrochen','Unterbrochener Editorabruf');
      if(!first.isConnected||!first.contentDocument.getElementById('workspace').clientHeight)
        throw Error('Editor vor der zweiten Übergabe verschwunden');
      window.dispatchEvent(new Event('pagehide'));
      const repeated=JSON.parse(sessionStorage.getItem(handoff));
      if(!repeated?.editor||repeated.items||repeated.at!==first.creatorStart.at)throw Error('Zweite Editorübergabe fehlt');
      first.finish();
      if(!startCreatorPreview('reload',editorPaint))throw Error('Kein zweiter Editor nach Abbruch');
      await new Promise(resolve=>requestAnimationFrame(resolve));
      const doc=start()?.contentDocument;
      if(!doc?.getElementById('workspace').clientHeight||doc.getElementById('ownerPreviewDialog').open||
          doc.getElementById('pageTitle').value!==title)throw Error('Leerer oder veränderter zweiter Editor');
      await fetch('/refresh-round?preview=0',{method:'POST'});
      old=frame.contentDocument;frame.contentWindow.location.reload();
    }
    if(active&&!denied){
      // Hold the real response beyond the reported 3–5 s interval. Check
      // the actual visible frame throughout, including a late user action.
      const before=performance.now();
      let switched=false;
      while(performance.now()-before<5100){
        const doc=start()?.contentDocument;
        const dialog=doc?.querySelector('#ownerPreviewDialog[open]');
        if(!dialog||!dialog.clientHeight||[...dialog.querySelectorAll('.shop-mini img')].filter(img=>img.naturalWidth).length!==4||
            dialog.querySelector('.shop-cart-count').textContent!=='1'||doc.getElementById('undoTextColors').disabled){
          throw Error('Vorschau während der Zugriffsprüfung unterbrochen');
        }
        if(!switched&&performance.now()-before>=3500){
          const buttons=dialog.querySelectorAll('.shop-tab');
          if(buttons[1].getAttribute('aria-pressed')!=='true')throw Error('Frühe Platzauswahl verloren');
          buttons[3].click();switched=true;
        }
        await new Promise(resolve=>requestAnimationFrame(resolve));
      }
      // Reload cancels the outstanding request between beforeunload and pagehide.
      // Re-enter from the actual second handoff, not just its stored timestamp.
      const first=start();
      window.dispatchEvent(new Event('beforeunload'));
      await fetch('/release-draft',{method:'POST'});
      await wait(()=>el('status')?.textContent==='Abruf abgebrochen','Abbruch der laufenden Anfrage');
      if(!first.isConnected||!first.contentDocument.querySelector('#ownerPreviewDialog[open]'))throw Error('Abbruch entfernt die sichtbare Vorschau');
      window.dispatchEvent(new Event('pagehide'));
      const repeated=JSON.parse(sessionStorage.getItem(handoff));
      if(repeated?.at!==first.creatorStart.at)throw Error('Zweites Neuladen darf Zugriff nicht verlängern');
      first.finish();
      if(!startCreatorPreview('reload'))throw Error('Keine Vorschau beim zweiten Reload');
      start().style.height=frame.height+'px';
      const second=()=>start()?.contentDocument?.querySelector('#ownerPreviewDialog[open]');
      await new Promise(resolve=>requestAnimationFrame(resolve));
      if(start()?.style.visibility!=='visible'||!second()?.clientHeight||second().querySelectorAll('.shop-mini img').length!==4)throw Error('Leeres Zwischenbild beim zweiten Reload');
      await wait(()=>second()?.querySelectorAll('.shop-mini img').length===4&&
        [...second().querySelectorAll('.shop-mini img')].every(img=>img.naturalWidth),'Zweite Vorschau mit allen vier Bildern');
      if(second().querySelectorAll('.shop-tab')[3].getAttribute('aria-pressed')!=='true'||
          second().querySelector('.shop-cart-count').textContent!=='1'||second().querySelector('#undoTextColors').disabled){
        throw Error('Auswahl, Warenkorb oder Farbänderung im zweiten Reload verloren');
      }
      await fetch('/refresh-round?preview=1',{method:'POST'});
      old=frame.contentDocument;frame.contentWindow.location.reload();
    }
    await wait(()=>frame.contentDocument!==old&&(denied?el('status')?.textContent==='Zugriff entzogen':ready()),'Entwurf direkt neu laden');
    if(!active&&JSON.parse(sessionStorage.getItem(handoff))?.items)throw Error('Geschlossene Vorschau erneut übernommen');
    sessionStorage.removeItem(handoff);
    await wait(()=>!start(),'Startansicht nach Bestätigung oder Entzug auflösen');
  }
  await wait(ready,'Leeren Editor öffnen');
  if(frame.contentWindow.location.search.includes('_creatorEntry'))throw Error('Interne HTML-Version in der Editoradresse geblieben');
  frame.dataset.hauauOwnerActive='true';
  for(let i=0;i<4;i++)el('ownerLibrary').querySelector('.assign').click();
  const switches=()=>el('ownerSlots').querySelectorAll('.faq-toggle');
  for(let i=0;i<4;i++)switches()[i].click();
  el('ownerSlots').querySelectorAll('.seat-action')[2].click();
  el('styleTab').click();title('Gespeicherte Küste');el('saveDraft').click();
  await wait(()=>ready()&&el('saveDraft').hidden,'Erste Revision speichern');
  const key='hauau.creatorDraft.hauau-dev.local-owner.'+el('creatorPages').value;
  history.replaceState(null,'','#/creator-landing.html?lang=de&page='+el('creatorPages').value);
  localStorage.setItem('hauau.profile.login.hauau-dev',JSON.stringify({project:'hauau-dev',uid:'local-owner',login:3,member:true}));
  await refresh();
  const selected=()=>el('ownerSlots').querySelectorAll('.seat-action')[2].getAttribute('aria-pressed')==='true';
  if(el('style').hidden||!selected()||el('pageTitle').value!=='Gespeicherte Küste'||!el('saveDraft').hidden){
    throw Error('Gespeicherten Entwurf mit zuletzt geöffnetem Schritt und Platz erhalten');
  }
  if(!el('ownerSlots').firstElementChild.textContent.includes('Küstenbild')||el('ownerSlots').querySelectorAll('.file-row').length!==4||
      el('ownerSlots').querySelectorAll('.faq-toggle:checked').length!==4||!el('otherMedia').querySelector('.assign').textContent.includes('Wald')){
    throw Error('Plätze außerhalb der ersten Mediathekseite und unbelegte Medien anzeigen');
  }
  el('stylePreview').click();
  await wait(()=>el('ownerPreviewDialog').open,'Gespeicherte private Vorschau öffnen');
  const body=el('ownerPreviewBody'),language=body.querySelector('.shop-language select');
  language.value='en';language.dispatchEvent(new Event('change'));
  await wait(()=>body.querySelector('.scene-shop')?.lang==='en'&&body.textContent.includes('Aus dem Master'),'Originaltexte in englischer Vorschau beibehalten');
  if(!body.querySelector('.shop-answer').textContent.includes('Am Strand.'))throw Error('Freigegebene Antwort fehlt in der Vorschau');
  language.value='de';language.dispatchEvent(new Event('change'));
  el('ownerPreviewDialog').querySelector('[data-close]').click();
  const pending='  Noch in Bearbeitung  ';title(pending);
  frame.width='430';frame.height='960';
  el('stylePreview').click();await wait(()=>el('ownerPreviewDialog').open,'Auge öffnet die Vorschau');
  const dialog=el('ownerPreviewDialog'),footer=dialog.querySelector('.shop-legal');
  if(getComputedStyle(frame.contentDocument.documentElement).overflowY!=='hidden'||
     dialog.scrollHeight>dialog.clientHeight+1||Math.abs(footer.getBoundingClientRect().bottom-dialog.getBoundingClientRect().bottom)>1){
    throw Error('Vorschau muss bis zum Dialogrand reichen, ohne den Editor dahinter zu scrollen');
  }
  frame.height='480';
  if(dialog.scrollHeight<=dialog.clientHeight)throw Error('Kleine Vorschau muss scrollbar bleiben');
  dialog.scrollTop=dialog.scrollHeight;
  if(Math.abs(footer.getBoundingClientRect().bottom-dialog.getBoundingClientRect().bottom)>1)throw Error('Vorschauende nicht erreichbar');
  frame.height='760';
  const tabs=()=>[...el('ownerPreviewBody').querySelectorAll('.shop-tab')];
  tabs()[3].click();el('ownerPreviewBody').querySelectorAll('.buy-media')[3].click();
  const privateSide=dialog.querySelector('.shop-aside:not([hidden])');
  const listen=privateSide.querySelector('.shop-listen');
  if(listen.innerText!=='Audio anhören'||dialog.querySelector('.faq-preview-only'))throw Error('Eindeutiger Audioknopf ohne Freigabelink');
  listen.click();
  if(!listen.disabled||!listen.textContent.includes('Audio lädt'))throw Error('Fehlender Ladezustand der Tonspur');
  await wait(()=>privateSide.querySelector('audio')?.currentTime>0,'Private Aufnahme abspielen');
  const player=privateSide.querySelector('audio');
  dialog.dispatchEvent(new Event('close'));
  if(player.paused&&!player.ended)throw Error('Verspätetes Schließen unterbricht die neue Wiedergabe');
  tabs()[0].click();
  if(!player.paused)throw Error('Aufnahme beim Platzwechsel pausieren');
  tabs()[3].click();
  if(privateSide.querySelector('audio')!==player||!player.currentTime)throw Error('Wiedergabeposition beim Zurückkehren');
  dialog.querySelector('[data-close]').click();
  if(el('style').hidden||!switches()[3].checked)throw Error('Zum bisherigen Schritt mit Freigabe zurückkehren');
  el('stylePreview').click();
  await wait(()=>dialog.open&&dialog.querySelectorAll('.shop-answer').length===4,'Denselben Entwurf mit Freigaben öffnen');
  if(privateSide.querySelector('audio')!==player||!player.isConnected||!player.currentTime)throw Error('Aufnahme beim Wiederöffnen neu geladen');
  if(tabs()[3].getAttribute('aria-pressed')!=='true'||dialog.querySelector('.shop-cart-count').textContent!=='1')throw Error('Platz und Warenkorb nach Wiederöffnen');
  dialog.scrollTop=dialog.scrollHeight;
  const previewScroll=dialog.scrollTop,selectedTab=tabs()[3],editor=frame.contentDocument;
  const legal=()=>dialog.querySelector('.shop-legal-page[open]');
  for(const [index,link] of [...dialog.querySelectorAll('.shop-legal a')].entries()){
    link.click();
    await wait(()=>legal()?.querySelector('article h1'),link.textContent+' in der Vorschau');
    if(index===1)frame.contentWindow.history.back();
    else legal().querySelector('button').click();
    await wait(()=>!legal(),'Zurück zur Vorschau');
    if(frame.contentDocument!==editor||!dialog.open||Math.abs(dialog.scrollTop-previewScroll)>1||
       tabs()[3]!==selectedTab||selectedTab.getAttribute('aria-pressed')!=='true'||
       dialog.querySelector('.shop-cart-count').textContent!=='1'||el('pageTitle').value!==pending){
      throw Error('Vorschau, Medienplatz, Warenkorb, Entwurf oder Scrollposition nach '+link.textContent+' verloren');
    }
  }
  await refresh();
  await wait(()=>el('ownerPreviewDialog').open&&tabs().length===4&&tabs().every(tab=>tab.querySelector('img')?.naturalWidth),'Vorschau nach Neuladen');
  if(tabs()[3].getAttribute('aria-pressed')!=='true'||el('ownerPreviewBody').querySelector('.shop-cart-count').textContent!=='1')throw Error('Letzte Platzauswahl und Warenkorb nach Reload');
  if(el('textColorTools').hidden||el('undoTextColors').disabled||el('applyTextColors').disabled)throw Error('Frühe Farbänderung bei Übergabe verloren');
  el('undoTextColors').click();el('cancelTextColors').click();
  await fetch('/check-preview-reads',{method:'POST'});
  for(const tab of tabs()){
    const img=tab.querySelector('img'),rect=img.getBoundingClientRect(),box=tab.querySelector('.shop-mini').getBoundingClientRect();
    if(img.naturalHeight<=img.naturalWidth)throw Error('Hochformat für die vier Vorschaubilder erwartet');
    if(!box.width||!box.height||getComputedStyle(img).objectFit!=='cover'||['top','bottom','left','right'].some(side=>Math.abs(rect[side]-box[side])>1))throw Error('Bild füllt die Kachel nicht');
  }
  el('ownerPreviewDialog').querySelector('[data-close]').click();
  if(!el('creatorAvatar').value)throw Error('Beim Schließen fehlt der bereits bekannte Avatar');
  await wait(()=>el('creatorAvatar').value&&el('otherMedia').querySelector('.assign'),'Zusätzliche Mediathek erst bei Rückkehr');
  if(getComputedStyle(frame.contentDocument.documentElement).overflowY==='hidden')throw Error('Editor nach Vorschau gesperrt');
  if(el('pageTitle').value!==pending||el('saveDraft').hidden||el('style').hidden||!selected()||!sessionStorage.getItem(key)){
    throw Error('Ungespeicherte Eingabe samt Leerzeichen, Schritt und Platz erhalten');
  }
  await refresh();
  if(el('ownerPreviewDialog').open||el('pageTitle').value!==pending||!selected())throw Error('Geschlossene Vorschau bei der Rückkehr geschlossen lassen');
  el('stylePreview').click();
  await wait(()=>el('ownerPreviewDialog').open,'Vorschau nach Editor-Reload erneut öffnen');
  if(tabs()[3].getAttribute('aria-pressed')!=='true'||el('ownerPreviewBody').querySelector('.shop-cart-count').textContent!=='1'){
    throw Error('Auswahl oder Warenkorb beim Wiederöffnen nach Editor-Reload verloren');
  }
  el('ownerPreviewDialog').querySelector('[data-close]').click();
  await refresh(false,true);
  await wait(()=>el('ownerPreviewDialog').open,'Frühes Auge öffnet die Vorschau');
  if(el('selection').hidden||tabs()[2].getAttribute('aria-pressed')!=='true')throw Error('Früher Schrittwechsel verloren');
  frame.dataset.hauauOwnerActive='false';
  await refresh();
  frame.dataset.hauauOwnerActive='true';
  if(el('ownerPreviewDialog').open)throw Error('Inaktiver Editor darf keine Vorschau wieder öffnen');
  el('stylePreview').click();await wait(()=>el('ownerPreviewDialog').open,'Vorschau erneut öffnen');
  await refresh(true);
  if(el('ownerPreviewDialog').open||!el('workspace').hidden||sessionStorage.getItem(key)||el('pageTitle').value){
    throw Error('Entzogenen Entwurf und lokale Arbeitskopie nach Refresh verwerfen');
  }
}

async function lifecycleScenario(){
  const frame=document.querySelector('iframe'),el=id=>frame.contentDocument?.getElementById(id);
  const wait=async(test,label)=>{
    for(let i=0;i<350;i++){if(test())return;await new Promise(r=>setTimeout(r,20));}
    throw Error(label+' '+el('status')?.textContent);
  };
  const ready=()=>el('workspace')&&!el('workspace').hidden&&!el('workspace').inert;
  const enter=(field,value,event='input')=>{field.value=value;field.dispatchEvent(new Event(event,{bubbles:true}));};
  await wait(ready,'Laden');
  enter(el('pageTitle'),'Waldspaziergang');enter(el('slotCount'),'2','change');
  el('otherMedia').querySelector('.assign').click();el('otherMedia').querySelector('.assign').click();
  const captions=()=>el('ownerLibrary').querySelectorAll('.file-caption input');
  enter(captions()[0],'Sonnenaufgang');enter(captions()[1],'Stimmen aus dem Wald');
  const poster=()=>el('ownerLibrary').querySelector('.poster-edit input');
  const upload=file=>{
    const data=new DataTransfer();data.items.add(file);poster().files=data.files;poster().dispatchEvent(new Event('change'));
  };
  const blob=await (await fetch('/campaign-art/theme-3.png')).blob();
  upload(new File([blob],'poster.png',{type:'image/png'}));
  const hasPoster=()=>el('ownerSlots').children[1]?.querySelector('img')?.src.startsWith('data:image/jpeg;base64,');
  await wait(hasPoster,'Eigenes Vorschaubild');
  upload(new File(['broken'],'bad.png',{type:'image/png'}));
  await wait(()=>hasPoster()&&el('ownerLibrary').querySelector('.poster-edit [role=alert]'),'Vorheriges Bild nach Lesefehler');
  await wait(()=>el('saveDraft').disabled&&el('saveState').textContent==='Entwurf gespeichert.','Speichern');
  const original=frame.contentDocument;frame.contentWindow.location.reload();
  await wait(()=>frame.contentDocument!==original&&ready()&&hasPoster()&&captions()[1].value==='Stimmen aus dem Wald','Vorschaubild und Kurztext nach Reload');
  frame.width='320';el('ownerPreview').scrollIntoView();
  await wait(()=>frame.contentWindow.innerWidth===320,'320 Pixel');
  const publish=el('publishPage'),trash=el('deletePage');
  if(publish.getBoundingClientRect().top<55||publish.getBoundingClientRect().bottom>135||trash.getBoundingClientRect().right>320)throw Error('Aktionen beim Scrollen');
  el('ownerPreview').click();await wait(()=>el('ownerPreviewDialog').open,'Vorschau');
  const view=el('ownerPreviewBody');
  if(view.querySelector('.shop-caption').textContent!=='Sonnenaufgang')throw Error('Kurztext fehlte');
  view.querySelectorAll('.shop-tab')[1].click();
  await wait(()=>view.querySelector('.shop-product:not([hidden]) img')?.src.startsWith('data:image/jpeg')&&view.querySelector('.shop-product:not([hidden]) .shop-caption').textContent==='Stimmen aus dem Wald','Zweiter Kurztext und Cover');
  el('ownerPreviewDialog').close();
  const faq=()=>el('ownerSlots').querySelector('.faq-toggle');
  faq().click();publish.click();el('confirmPublish').click();publish.click();
  await wait(()=>ready()&&el('liveState').textContent==='Online · FAQs öffentlich','Explizite Freigabe');
  const href=el('publicPage').href;
  publish.click();el('cancelPublish').click();await wait(()=>ready()&&!el('publicActions').hidden,'Pause abbrechen');
  publish.click();el('confirmPublish').click();
  await wait(()=>ready()&&el('publicActions').hidden&&el('liveState').textContent==='Pausiert','Pausieren');
  faq().click();publish.click();el('confirmPublish').click();
  await wait(()=>ready()&&el('publicPage').href===href&&el('liveState').textContent==='Online · FAQs privat','Gleiche Adresse ohne FAQs');
  frame.contentWindow.confirm=()=>false;trash.click();await wait(ready,'Löschen abbrechen');
  if(el('publicPage').href!==href)throw Error('Link nach Abbruch');
  frame.contentWindow.confirm=message=>message.includes('Waldspaziergang');
  trash.click();trash.click();await wait(()=>ready()&&!el('pageTitle').value&&el('publicActions').hidden,'Nach Löschen zum leeren Editor');
  const afterDelete=frame.contentDocument;
  const stillDeleted=()=>!frame.contentWindow.location.search.includes('page=')&&!el('creatorPages').textContent.includes('Waldspaziergang');
  if(!stillDeleted())throw Error('Gelöschte Seite wird wieder geöffnet');
  frame.contentWindow.location.reload();
  await wait(()=>frame.contentDocument!==afterDelete&&ready(),'Neuladen nach Löschen');
  if(!stillDeleted()||el('pageTitle').value||!el('publicActions').hidden)throw Error('Gelöschte Seite nach Neuladen wiederhergestellt');
}

async function writeAccessScenario(){
  const frame=document.querySelector('iframe');
  const el=id=>frame.contentDocument.getElementById(id);
  const faq=()=>el('ownerSlots').querySelector('.faq-toggle');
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
  if(!el('publishPage').disabled||el('publishHint').hidden)throw Error('Fehlende Belegung erklären');
  enter('slotCount','1','change');el('otherMedia').querySelector('.assign').click();
  if(!el('publishHint').hidden)throw Error('Vollständige Plätze erkennen');
  el('publishPage').scrollIntoView();el('publishPage').click();
  await wait(()=>ready()&&el('status').textContent.includes('Seitentitel'),'Leeren Titel melden');
  const visible=node=>node.getBoundingClientRect().top>=56&&node.getBoundingClientRect().bottom<=frame.contentWindow.innerHeight;
  if(doc.activeElement!==el('pageTitle')||!visible(el('pageTitle'))||!visible(el('status')))throw Error('Titel und Fehlermeldung im Blickfeld erwartet');
  enter('pageTitle','Eigener Entwurf');
  if(el('status').textContent)throw Error('Titelhinweis nach Eingabe entfernen');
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
  await deny('deleteCreator');
  const caption=el('ownerLibrary').querySelector('.file-caption input');
  caption.value='Vor dem Löschen';caption.dispatchEvent(new Event('input',{bubbles:true}));
  el('deletePage').click();
  await wait(()=>ready()&&el('status').textContent==='Aktion gesperrt'&&el('saveDraft').disabled,'Nach abgelehntem Löschen ausstehende Änderung sichern');
  if(caption.value!=='Vor dem Löschen')throw Error('Kurztext nach abgelehntem Löschen verloren');
  el('publishPage').click();
  if(!el('publishDialog').open||!el('publicationFaqHelp').textContent.includes('keine FAQs'))throw Error('FAQ-Umfang vor Veröffentlichung fehlt');
  el('cancelPublish').click();await wait(ready,'Veröffentlichung abbrechen');
  if(faq().checked)throw Error('Abbruch darf die Freigabe nicht ändern');
  if(!el('publicActions').hidden||el('publishPage').disabled)throw Error('Abbruch lässt Entwurf unveröffentlicht');
  faq().click();
  el('publishPage').click();
  if(!el('publicationFaqHelp').textContent.includes('1')||!el('publicationFaqHelp').textContent.includes('Aufnahme'))throw Error('Aufnahmen fehlen in der Bestätigung');
  el('cancelPublish').click();await wait(ready,'Freigabehinweis vor Veröffentlichung');
  faq().click();
  frame.contentWindow.confirm=()=>true;
  // Another editor enables sharing between confirmation and saving our independent title change.
  await deny('concurrent-consent');
  enter('pageTitle',title+' Entwurf');
  el('publishPage').click();el('confirmPublish').click();
  await wait(()=>ready()&&el('status').textContent.includes('inzwischen geändert'),'Neue Freigabe vor Veröffentlichung erneut prüfen');
  if(!faq().checked||!el('publicActions').hidden)throw Error('Fremde Freigabe ungeprüft veröffentlicht');
  faq().click();enter('pageTitle',title);
  await deny('rights');el('publishPage').click();el('confirmPublish').click();
  if(!el('publishPage').disabled)throw Error('Laufende Veröffentlichung sperren');
  await wait(()=>ready()&&el('status').textContent.includes('Rechte am Medium'),'Rechteprüfung mit Weg zur Galerie erklären');
  if(el('publishPage').querySelector('progress'))throw Error('Ladeanzeige nach der Ablehnung entfernen');
  if(!visible(el('status'))||!el('publicActions').hidden)throw Error('Rechtefehler statt Besucherlink erwartet');
  await deny('publishCreator');el('publishPage').click();el('confirmPublish').click();
  await wait(()=>ready()&&el('status').textContent==='Aktion gesperrt','Gesperrte Veröffentlichung bei lesbarem Entwurf melden');
  if(!visible(el('publishPage'))||!visible(el('status')))throw Error('Fehler direkt am Veröffentlichen-Button anzeigen');
  if(el('pageTitle').value.trim()!==title.trim()||el('publishPage').disabled||!el('publicActions').hidden)throw Error('Lesbaren Entwurf nach Verbot erhalten');
  for(const [action,control] of [['publishCreator','publishPage'],['saveCreatorDraft','saveDraft']]){
    if(action==='saveCreatorDraft')enter('pageTitle','Letzte private Eingabe');
    await deny(action,true);el(control).click();
    if(action==='publishCreator')el('confirmPublish').click();
    await wait(()=>el('workspace').hidden&&el('status').textContent==='Zugriff entzogen','Zugriffsverlust nach '+action+' feststellen');
    if(el('pageTitle').value||el('ownerLibrary').querySelector('.file-row')||sessionStorage.getItem(key)){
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
  const rows=id=>media[id].map((name,i)=>({name,avatarId:id,documentId:id+i,mediaId:id+i,mediaType:i&&mode==='lifecycle'?'audio':'image',version:'v1',publicName:'Küstenfreund',...(i&&{thumbnail:'campaign-art/theme-3.png'}),cents:29,currency:'eur',creditPriceEurCents:19,
    questions:i?[]:[{id:'q1',revision:1,question:'Wo war das?',answer:'Am Strand.',audio:true}]}));
  const drafts=new Map(),published=new Map(),calls=[],adminDesigns=new Map(),adminTemplates=new Map();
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
    if(mode==='admin-locales'){
      if(input.action==='role')return {role:'principal'};
      if(input.action==='prices')return {revision:calls.filter(c=>c.input.action==='prices').length,
        values:{ownerBudget:25000,ownerFee:1900,feeDiscount:0,audioPer100:2,sponsor:3900,packages:[{credits:100,cents:125,discount:0}]}};
      if(input.action==='setPrices'){
        const count=calls.filter(c=>c.input.action==='setPrices').length;
        if(count===1)throw Object.assign(Error('Invalid price or discount.'),{code:'functions/invalid-argument'});
        if(count===2)throw Object.assign(Error('conflict'),{code:'functions/aborted'});
        return {revision:3,values:input.values};
      }
      if(input.action==='timelinePackagePrice')return {quote:null};
      if(input.action==='fanVideoSettings')return {seconds:20,days:2};
      if(name==='manageLegalDeclarations'&&input.action==='handled')return {ok:true};
      if(name==='manageLegalDeclarations'&&input.action==='list'){
        if(calls.filter(c=>c.input.lang===input.lang).length>(input.lang==='de'?2:1))
          throw Object.assign(Error('Zugriff entzogen'),{code:'functions/permission-denied'});
        return {items:[{id:'sample',text:'member@example.test',handled:false}]};
      }
    }
    if(mode==='admin'&&name==='getMediaOfferPreview')return {url:'/campaign-art/theme-3.png'};
    if((mode==='live'||mode==='lifecycle')&&name==='getMediaOfferPreview'){
      assert.equal(input.creatorPreview,true);assert.equal(input.version,'v1');assert.equal(input.adminPreview,undefined);
      return {url:'/campaign-art/theme-3.png'};
    }
    if(name==='avatarPreparedContent'&&input.action==='audio')return {url:'/answer.wav',text:'Am Strand.'};
    if(name==='avatarPreparedContent'&&input.action==='list'){
      const questions=input.scope?rows(input.avatarId)[0].questions:[];
      if(mode==='live'&&questions.length){
        questions[0].answer='Am Meer.';
        questions.push({id:'q2',revision:1,question:'Noch eine Frage?',answer:'Zweite Antwort'});
      }
      return {items:questions};
    }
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
    if(input.action==='role'&&(mode==='member'||mode==='admin-search'&&calls.some(c=>c.input.action==='avatarSearch')))return {role:'none'};
    if(mode==='admin-search'&&input.action==='avatarSearch')return {searchVersion:2,total:0,items:[]};
    if(mode==='admin-search'&&input.action==='candidatePool')return {items:[]};
    if(mode==='premium'||mode==='admin-search'){
      if(input.action==='role')return {role:'principal'};
      if(input.action==='walletHistory')return {items:[...calls.filter(c=>c.input.action==='giftCredits').map(c=>({
        ...c.input,action:'premium',at:Date.now(),giftUntil:Date.UTC(2027,1,1),issuer:'principal'
      })),...['gift','debit','freeze','unfreeze','holdPayout','releasePayout'].map(action=>({
        action,at:Date.now(),email:action+'@example.test',credits:action==='debit'?100:1000
      }))],more:false};
      if(input.action==='payoutTariff')return {tariff:null};
      if(input.action==='walletStatus'&&input.recipientOnly)return {recipientKey:'bound-account'};
      if(input.action==='walletStatus'||input.action==='giftCredits'&&input.email==='denied@example.test')
        throw Object.assign(Error('Zugriff entzogen'),{code:'functions/permission-denied'});
      if(input.action==='giftCredits')return {id:input.id,months:input.months,giftUntil:Date.UTC(2027,1,1)};
    }
    if(mode==='admin'||mode==='premium'||mode==='admin-search'){
      if(input.action==='adminLandingDesign')return {draft:adminDesigns.get(input.id||lastAdminPage)||null};
      if(input.action==='saveAdminLandingDesign'){
        const old=adminDesigns.get(input.id);
        if(old?.edit===input.edit)return {revision:old.revision};
        assert.equal(input.revision,old?.revision||0);
        const revision=input.revision+1;lastAdminPage=input.id;
        adminDesigns.set(input.id,{id:input.id,page:input.page,revision,edit:input.edit});return {revision};
      }
      if(input.action==='role')return {role:'admin'};
      if(input.action==='templates')return {items:[...adminTemplates.values()]};
      if(input.action==='saveTemplate'){
        if(adminTemplates.has(input.id)){
          adminTemplates.set(input.id,{id:input.id,revision:2,page:{...input.page,title:'Anderer Entwurf'}});
          throw Object.assign(Error('conflict'),{code:'functions/aborted'});
        }
        assert.equal(input.revision,0);
        adminTemplates.set(input.id,{id:input.id,revision:1,page:input.page});
        return {revision:1};
      }
      if(input.action==='prices')return {revision:1,values:{ownerBudget:25000,ownerFee:1900,feeDiscount:0,audioPer100:2,sponsor:3900,packages:[]}};
      if(input.action==='previewMediaPrices')return input.items.map(i=>({...i,cents:29,currency:'eur',creditPriceEurCents:19,publicName:'Küstenfreund',questions:[]}));
      if(input.action==='testCardCheckout')return {paid:true,documents:[{kind:'invoice',url:'https://pay.stripe.com/invoice/local-test/pdf'}]};
    }
    if(mode!=='live'&&mode!=='lifecycle'&&!upgraded&&(input.action==='creatorPages'||(mode==='unavailable'&&input.action==='myAvatars')))throw Error('Unknown action.');
    if(input.action==='myCampaignMedia')return {items:rows(input.avatarId).map(({name,avatarId,mediaType,documentId,mediaId,version})=>({name,avatarId,mediaType,documentId,mediaId,version,ownerId:'local-owner'}))};
    switch(input.action){
      case 'creatorPages': return {mediaDetails:true,slotControls:true,items:[...drafts.values()].map(d=>({...d,title:d.design.title})),master:{lead:'Aus dem Master',accentText:'Für dich',description:'Die Geschichte dahinter.'}};
      case 'myAvatars': return {items:avatars};
      case 'creatorMedia': {
        if(input.uploaded){
          media[input.avatarId].push('Hafen','Leuchtturm');
          return {items:rows(input.avatarId).filter(file=>input.uploaded.some(item=>item.documentId===file.documentId))};
        }
        return {items:rows(input.avatarId)};
      }
      case 'creatorDraft': {const d=drafts.get(input.id);return {...d,items:d.items.map(i=>i&&({...rows(d.avatarId).find(row=>row.documentId===i.documentId),...i}))};}
      case 'saveCreatorDraft': {
        const old=drafts.get(input.id);
        if(input.revision!==(old?.revision||0))throw Object.assign(Error('Revision conflict'),{code:'functions/aborted'});
        assert.ok(Number.isInteger(input.slotCount)&&input.slotCount>=1&&input.slotCount<=4&&input.items.length<=4);
        for(const [index,ref] of input.items.entries()){
          if(!ref)continue;
          assert.equal(ref.avatarId,input.avatarId);
          const file=rows(ref.avatarId).find(r=>r.documentId===ref.documentId&&r.version===ref.version);
          assert.ok(file);assert.equal(typeof ref.enabled,'boolean');
          if(index>=input.slotCount)assert.equal(ref.enabled,false);
          assert.ok(Array.isArray(ref.faqIds)&&ref.faqIds.every(id=>file.questions.some(q=>q.id===id)));
        }
        assert.equal(input.includeQuestions,input.items.some(ref=>ref?.enabled&&ref.faqIds.length>0));
        const data={...input,revision:input.revision+1,publishedRevision:old?.publishedRevision||0};drafts.set(input.id,data);return data;
      }
      case 'publishCreator': {
        const d=drafts.get(input.id);assert.equal(d.revision,input.revision);d.publishedRevision=d.revision;d.paused=false;published.set(d.id,structuredClone(d));return {...d,url:'/promotion.html?campaign='+d.id};
      }
      case 'pauseCreator':
      case 'deleteCreator': {
        const d=drafts.get(input.id);assert.equal(d.revision,input.revision);assert.equal(d.publishedRevision,input.publishedRevision);
        published.delete(input.id);d.publishedRevision=0;d.paused=true;d.revision++;
        if(input.action==='deleteCreator')drafts.delete(input.id);
        return {revision:d.revision,publishedRevision:0};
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
  ['spanish',spanishEditorScenario,'Spanish creator keeps the app language across selection and design'],
  ['tabs',twoTabsScenario,'two editor tabs merge confirmed changes in place while preserving unsaved input, focus and selection'],
  ['lifecycle',lifecycleScenario,'captions, optional cover, publication choice, pause, same-link reactivation and confirmed deletion'],
  ['refresh',refreshScenario,'direct editor refresh overlaps independent reads, reuses authorized slot media and restores clean and dirty view state'],
  ['missing-draft',missingDraftScenario,'a deleted creator link reopens an owned draft without waiting for unrelated pages or losing edits'],
  ['write-access',writeAccessScenario,'save and publish keep readable drafts on action refusal and clear them on denied ownership'],
  ['member',normalEntryScenario,'signed-in member entering administration goes to the normal app'],
  ['admin-logout',normalEntryScenario,'admin signing out from the account menu lands directly on the Hauau homepage'],
  ['admin-locales',localizedAdminScenario,'admin uses the current tab locale or explicit language across all app catalogues and removes declarations on denied refresh'],
  ['admin-search',adminSearchScenario,'admin search reloads without editor reads and shares one draft across early navigation'],
  ['guest',normalEntryScenario,'signed-out administration opens the shared app login'],
  ['creator-guest',directOwnerEntryScenario,'direct and unmarked owner links enter the top-level app with their complete destination'],
  ['admin',adminCheckoutScenario,'admin previews a four-position draft, visits standalone checkout and restores the current slot and basket'],
  ['premium',premiumGrantScenario,'principal grants Premium months to a member from the responsive admin form and sees the booking after reload'],
  ['legacy',legacyScenario,'old localhost server supports owner-only private preview and reload without remote writes'],
  ['unavailable',unavailableScenario,'unavailable owner reads and expired checkout previews keep members out of administration'],
  ['upgrade',upgradeScenario,'private drafts survive a localhost server upgrade until their owner explicitly saves']]){
test(title, {skip:!existsSync(chrome),timeout:55000},async t=>{
  const backend=fixture(mode==='admin-logout'?'admin':['tabs','write-access','refresh','spanish','missing-draft'].includes(mode)?'live':mode),files=new Set(await fs.readdir(web)),images=new Set(await fs.readdir(path.join(web,'campaign-art')));
  if(mode==='missing-draft')for(const [id,avatarId] of [['valid','a'],['later','b']]){
    backend.drafts.set(id,{id,avatarId,revision:2,publishedRevision:0,slotCount:1,items:[null],
      design:{title:id,language:'de',look:{scene:'coast'}}});
  }
  const refreshRounds=[];
  let startup='',ownerPhoto;
  const adminLocales=mode==='admin-locales'?(await fs.readdir(path.join(web,'../assets/lang'))).filter(name=>name.endsWith('.json')&&name!=='lang.template.json').map(name=>name.slice(0,-5)).sort():[];
  if(mode==='admin-locales')startup='<script>window.adminLocales='+JSON.stringify(adminLocales)+'</script>';
  if(mode==='refresh'){
    const bytes=await require('sharp')({create:{width:24,height:32,channels:3,background:'#ee3388'}}).jpeg().toBuffer();
    ownerPhoto='data:image/jpeg;base64,'+bytes.toString('base64');
    const index=await fs.readFile(path.join(web,'index.html'),'utf8');
    const begin=index.indexOf('    function startCreatorPreview(');
    assert.ok(begin>0);
    const creator=await fs.readFile(path.join(web,'creator-landing.html'),'utf8');
    const dialog=creator.match(/<dialog id="ownerPreviewDialog".*?<\/dialog>/s)[0];
    const styles=[...creator.matchAll(/<link rel="stylesheet" href="([^"?]+)/g)].map(match=>match[1]);
    const css=(await Promise.all(styles.filter(name=>name!=='creator-advertising.css').map(name=>fs.readFile(path.join(web,name),'utf8')))).join('\n');
    const renderer=creator.match(/import\('(\.\/creator-preview-start\.js\?v=\d+)'\)/)[1];
    const editorModule=creator.match(/import\('(\.\/creator-landing\.js\?aurora=\d+)'\)/)[1];
    const editor=creator.split('<body>')[1].split('<script type="importmap">')[0].replace(/<script>.*?<\/script>/gs,'');
    startup='<meta name="hauau-creator-version" content="entry-test">'+
      '<script type="application/json" id="hauau-firebase-release">{"options":{"projectId":"hauau-dev"},"build":"local"}</script>'+
      '<script>function startupMemberLogin(){return JSON.stringify({project:"hauau-dev",uid:"local-owner",login:3})}'+
      'const creatorPaint=import("'+renderer+'").then(({paintStart})=>({paintStart,...'+JSON.stringify({dialog,css})+'}));'+
      'const editorPaint=import("'+editorModule+'").then(({mountCreatorEditor})=>({mountCreatorEditor,...'+JSON.stringify({editor,css})+'}));'+
      index.slice(begin,index.indexOf('\n    (() => {',begin))+'</script>';
  }
  // IntersectionObserver needs real rendering frames. Keep the fixture open
  // until the browser has finished this scenario before dumping the DOM.
  const rendered=['live','refresh','lifecycle','legacy'].includes(mode)?Promise.withResolvers():null;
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
      if(rendered&&name==='rendered'){rendered.resolve();return end('text/plain','ok');}
      if(name==='fixture'){
        const content=mode==='admin-locales'?'<iframe height="780"></iframe>':mode==='admin-search'?'<iframe src="/kampagnen-admin.html"></iframe>':
          mode==='premium'?'<iframe width="900" height="760" src="/kampagnen-admin.html#gifts"></iframe>':
          ['admin','admin-logout','member','guest'].includes(mode)?'<iframe width="900" height="760" src="/kampagnen-admin.html#catalog/landingpage"></iframe>':
          mode==='missing-draft'?'<iframe data-hauau-owner-tool width="390" height="780"></iframe>':
          mode==='spanish'?'<iframe data-hauau-owner-tool width="390" height="780" src="/creator-landing.html?lang=es"></iframe>':
          mode==='creator-guest'?'':'<iframe data-hauau-owner-tool width="900" height="760" src="/creator-landing.html?lang=de'+(mode==='refresh'?'&amp;_creatorEntry=entry-test':'')+'"></iframe>';
        res.setHeader('Content-Type','text/html;charset=utf-8');
        res.write('<!doctype html><html><body>'+startup+content+'<script>('+flow.toString()+')('+JSON.stringify(mode)+').then(()=>document.documentElement.dataset.check="passed").catch(error=>document.documentElement.dataset.check=error.message)'+(rendered?'.finally(()=>fetch("/rendered"))':'')+'</script>');
        if(rendered)await rendered.promise;
        return res.end('</body></html>');
      }
      if(name==='unmarked-frame'&&mode==='creator-guest')return end('text/html','<!doctype html><iframe></iframe><script>document.querySelector("iframe").src=new URLSearchParams(location.search).get("destination")</script>');
      if(mode==='cold'&&['creator-landing.js','promotion-entry.js'].includes(name))return end('text/javascript','');
      if(name==='local-firebase.js'&&mode==='admin-search')return end('text/javascript',signedInSDK+'\nauth.currentUser.email="admin@example.test";');
      if(name==='local-firebase.js')return end('text/javascript',signedInSDK+(['guest','creator-guest'].includes(mode)?'\nauth.currentUser=null;':''));
      if(!name&&['admin-logout','admin-search','member','guest','creator-guest'].includes(mode))return end('text/html','<main id="app-entry">hauau</main>');
      if(name==='test-upgrade'&&mode==='upgrade'&&req.method==='POST'){backend.upgrade();return end('text/plain','ok');}
      if(name==='test-write-count'&&mode==='upgrade')return end('text/plain',String(backend.calls.filter(c=>c.input.action==='saveCreatorDraft').length));
      if(name==='retire-after-save'&&mode==='tabs'&&req.method==='POST'){retireAfterSave=true;return end('text/plain','ok');}
      if(name==='deny-next-draft-read'&&mode==='tabs'&&req.method==='POST'){denyNextDraftRead=true;return end('text/plain','ok');}
      if(name==='refuse-write'&&mode==='write-access'&&req.method==='POST'){
        refusedAction=url.searchParams.get('action');denyReadAfterAction=url.searchParams.get('revoke')==='true';return end('text/plain','ok');
      }
      if(name==='__/firebase/init.json')return end('application/json',JSON.stringify({projectId:'hauau-dev'}));
      if(mode==='refresh'&&name==='refresh-round'&&req.method==='POST'){
        refreshRounds.push({allStarted:Promise.withResolvers(),releaseDraft:Promise.withResolvers(),reads:[],late:[],preview:url.searchParams.get('preview')==='1',
          denied:url.searchParams.has('denied'),interrupt:url.searchParams.has('interrupt')});
        return end('text/plain','ok');
      }
      if(mode==='refresh'&&name==='editor-read-started'){
        await refreshRounds.at(-1).allStarted.promise;
        return end('text/plain','ok');
      }
      if(mode==='refresh'&&name==='release-draft'){
        refreshRounds.at(-1).releaseDraft.resolve();
        return end('text/plain','ok');
      }
      if(mode==='refresh'&&name==='check-preview-reads'){
        refreshRounds.at(-1).visibleReads=refreshRounds.at(-1).reads.slice();
        return end('text/plain','ok');
      }
      if(name==='local-call'&&req.method==='POST'){
        const chunks=[];for await(const chunk of req)chunks.push(chunk);
        const request=JSON.parse(Buffer.concat(chunks));
        const round=refreshRounds.at(-1),action=request.input.action;
        if(mode==='missing-draft'&&action==='creatorDraft'){
          const code={missing:'functions/not-found',denied:'functions/permission-denied',offline:'functions/unavailable'}[request.input.id];
          if(code)throw Object.assign(Error('Draft read failed'),{code});
        }
        if(round&&['creatorPages','myAvatars','creatorDraft','creatorMedia'].includes(action)){
          round.reads.push(action);
          if(new Set(round.reads).size===(round.preview?2:4))round.allStarted.resolve();
          // A preview should not need an avatar list or the open editor's media library.
          const limit=setTimeout(()=>{round.late.push(action);round.allStarted.resolve();},1000);
          await round.allStarted.promise;clearTimeout(limit);
          if(round.interrupt&&action==='creatorDraft'){
            await round.releaseDraft.promise;
            throw Error('Abruf abgebrochen');
          }
          if(round.denied&&action==='creatorDraft')throw Object.assign(Error('Zugriff entzogen'),{code:'functions/permission-denied'});
          if(action==='creatorMedia'){
            const {items}=backend.request(request);
            return end('application/json',JSON.stringify(request.input.cursor?{items:items.slice(0,1)}:{items:items.slice(1),next:{group:1}}));
          }
        }
        if(mode==='write-access'&&action==='saveCreatorDraft'&&refusedAction==='concurrent-consent'){
          refusedAction=null;
          const draft=backend.drafts.get(request.input.id);
          draft.items[0].faqIds=['q1'];draft.includeQuestions=true;draft.revision++;
        }
        if(mode==='write-access'&&request.input.action==='publishCreator'&&refusedAction==='rights'){
          refusedAction=null;throw Object.assign(Error('Musikrechte ungeklärt'),{code:'functions/failed-precondition'});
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
        if(mode==='missing-draft'&&['creatorPages','myAvatars'].includes(action)){
          result.items=request.input.after?result.items.slice(1):result.items.slice(0,1);
          result.next=request.input.after?null:'more';
        }
        if(mode==='refresh'&&request.name==='getMediaOfferPreview'){
          if(request.input.displayImage){
            if(request.input.knownVersion==='display-v1')return end('application/json',JSON.stringify({version:'display-v1',unchanged:true}));
            Object.assign(result,{url:ownerPhoto,version:'display-v1'});
          }
          else if(request.input.knownVersion==='preview-v1')return end('application/json',JSON.stringify({version:'preview-v1',unchanged:true}));
          else Object.assign(result,{url:ownerPhoto,version:'preview-v1'});
        }
        if(mode==='tabs'&&request.input.action==='creatorPages'&&result.items.length){
          result.items.push({id:'zurueckgezogen',title:'Zurückgezogener Entwurf',revision:1},{id:'ohne-medien',title:'Beispiel',revision:1});
        }
        if(mode==='tabs'&&request.input.action==='saveCreatorDraft'&&retireAfterSave)retired=true;
        if(mode==='tabs'&&request.input.action==='creatorDraft'&&retired){
          result.items=result.items.map(item=>item?.documentId==='a0'?{avatarId:item.avatarId,documentId:item.documentId,mediaId:item.mediaId,mediaType:item.mediaType,version:item.version,
            enabled:item.enabled,faqIds:item.faqIds,unavailable:true}:item);
        }
        return end('application/json',JSON.stringify(result));
      }
      if(/^assets\/assets\/lang\/[a-z]{2}(-Hans|-Hant)?\.json$/.test(name))return end('application/json',await fs.readFile(path.join(web,'../assets/lang',path.basename(name))));
      if(name==='campaign-i18n/ta.json')return end('application/json',await fs.readFile(path.join(web,name)));
      if(name==='assets/assets/logo/logo_hauau.png')return end('image/png',await fs.readFile(path.join(web,'../assets/logo/logo_hauau.png')));
      if(/^assets\/assets\/fonts\/PlusJakartaSans(-Italic)?\.ttf$/.test(name))return end('font/ttf',await fs.readFile(path.join(web,'../assets/fonts',path.basename(name))));
      if(name.startsWith('campaign-art/')&&images.has(name.slice('campaign-art/'.length)))return end('image/png',await fs.readFile(path.join(web,name)));
      if(name==='answer.wav'){
        const wav=Buffer.alloc(44+4000);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
        wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(8000,28);wav.writeUInt16LE(1,32);wav.writeUInt16LE(8,34);wav.write('data',36);wav.writeUInt32LE(4000,40);wav.fill(128,44);
        return end('audio/wav',wav);
      }
      if(!files.has(name)||!(/\.(js|css|html)$/.test(name)))return res.writeHead(404).end();
      let body=['promotion.html','kasse.html','kampagnen-admin.html'].includes(name)
        ?(await promisify(execFile)('python3',['-B',path.join(web,'../scripts/standalone_labels.py'),name])).stdout
        :await fs.readFile(path.join(web,name),'utf8');
      if(name==='creator-landing.html'||name==='kampagnen-admin.html'||name==='kasse.html')body=body.replace('</head>',importmap+'</head>');
      end(name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html;charset=utf-8',body);
    }catch(error){
      const codes={'functions/aborted':409,'functions/permission-denied':403,'functions/invalid-argument':400,'functions/not-found':404,'functions/unavailable':503};
      if(codes[error.code])res.setHeader('x-firebase-code',error.code);
      res.writeHead(codes[error.code]||500).end(error.message);
    }
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>server.close());
  const profile=await fs.mkdtemp(path.join(tmpdir(),'hauau-creator-page-test-'));
  t.after(()=>fs.rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:100}));
  const url='http://127.0.0.1:'+server.address().port+'/fixture';
  const {stdout}=await promisify(execFile)(chrome,['--headless','--mute-audio',...(mode==='refresh'?['--autoplay-policy=no-user-gesture-required']:[]),'--disable-background-networking','--no-first-run','--disable-extensions','--disable-sync',...(['tabs','creator-guest'].includes(mode)?['--disable-popup-blocking','--disable-background-timer-throttling']:[]),'--user-data-dir='+profile,'--dump-dom',...(rendered?[]:['--virtual-time-budget=45000']),url],{timeout:42000,maxBuffer:1500000});
  assert.equal(stdout.match(/<html[^>]*data-check="([^"]+)"/)?.[1],'passed',backend.calls.map(c=>c.input.action).join(', '));
  if(['member','guest','creator-guest'].includes(mode)){
    assert.deepEqual(backend.calls.map(c=>c.input.action),mode==='member'?['role']:[]);
    return;
  }
  if(mode==='admin-logout'){assert.ok(backend.calls.some(c=>c.input.action==='role'));return;}
  if(mode==='admin-locales'){
    assert.deepEqual(backend.calls.filter(c=>c.name==='manageLegalDeclarations'&&c.input.action==='list').map(c=>c.input.lang),adminLocales.flatMap(code=>code==='de'?[code,code,code]:[code,code]));
    assert.deepEqual(backend.calls.filter(c=>c.input.action==='setPrices').map(c=>[c.input.revision,c.input.values.ownerBudget]),[[1,28000],[1,28000],[2,28000]]);
    assert.ok(backend.calls.every(c=>['role','list','handled','prices','setPrices','timelinePackagePrice','fanVideoSettings'].includes(c.input.action)));
    return;
  }
  if(mode==='admin-search'){
    const actions=backend.calls.map(c=>c.input.action);
    assert.deepEqual(actions.slice(0,3),['role','role','avatarSearch']);
    assert.deepEqual(actions.slice(3,-1).sort(),['adminLandingDesign','candidatePool','prices','templates']);
    assert.equal(actions.at(-1),'role');
    return;
  }
  if(mode==='premium'){
    const gifts=backend.calls.filter(c=>c.input.action==='giftCredits');
    assert.equal(gifts.length,2);assert.equal(gifts[1].input.email,'denied@example.test');
    assert.ok(gifts.every(c=>c.input.recipientKey==='bound-account'));
    assert.equal(gifts[0].input.months,2);assert.equal(gifts[0].input.credits,0);
    return;
  }
  if(mode==='admin'){
    const starts=backend.calls.filter(c=>c.input.action==='testCardCheckout');
    assert.equal(starts.length,1);
    const saves=backend.calls.filter(c=>c.input.action==='saveTemplate').map(c=>c.input);
    assert.deepEqual(saves.map(c=>c.revision),[0,1,0]);
    assert.equal(saves[0].id,saves[1].id);
    assert.notEqual(saves[1].id,saves[2].id);
    assert.equal(saves[2].page.title,'Mein lokaler Entwurf');
    assert.equal(starts[0].input.expectedTotal,116);
    assert.deepEqual(starts[0].input.items.map(i=>[i.position,i.cents]),[[1,29],[2,29],[3,29],[4,29]]);
    return;
  }
  if(mode==='spanish'){assert.equal(backend.drafts.size,0);assert.equal(backend.published.size,0);return;}
  if(mode==='missing-draft'){
    assert.deepEqual(backend.calls.filter(c=>c.input.action==='creatorDraft').map(c=>c.input.id),['valid','valid','later']);
    assert.ok(!backend.calls.some(c=>c.input.action==='saveCreatorDraft'));
    return;
  }
  if(mode==='upgrade'){assert.equal(backend.drafts.size,2);assert.equal(backend.published.size,0);return;}
  if(mode==='write-access'){assert.equal(backend.drafts.size,1);assert.equal(backend.published.size,0);return;}
  if(mode==='lifecycle'){
    assert.equal(backend.drafts.size,0);assert.equal(backend.published.size,0);
    for(const action of ['deleteCreator','pauseCreator'])assert.equal(backend.calls.filter(c=>c.input.action===action).length,1);
    assert.equal(backend.calls.filter(c=>c.input.action==='publishCreator').length,2);return;
  }
  if(mode==='refresh'){
    assert.ok(!backend.calls.some(c=>['creatorPreviewTranslation','previewTranslation'].includes(c.input.action)));
    const audio=backend.calls.filter(c=>c.name==='avatarPreparedContent'&&c.input.action==='audio');
    assert.equal(audio.length,1);
    assert.equal(audio[0].input.fileVersion,'v1');
    assert.equal(audio[0].input.scope.documentId,'a0');
    assert.equal(audio[0].input.answerId,'q1');
    const reused=backend.calls.filter(c=>c.name==='getMediaOfferPreview'&&c.input.knownVersion&&!c.input.displayImage);
    // Three warm editor starts plus one open preview. Duplicate placements
    // must share one conditional thumbnail request in each document.
    assert.deepEqual(reused.map(c=>c.input.knownVersion),Array(4).fill('preview-v1'));
    assert.ok(backend.calls.some(c=>c.input.displayImage&&c.input.knownVersion==='display-v1'));
    // Both the saved and dirty editor, plus the open preview, are
    // interrupted and each resumes from its own second handoff.
    assert.equal(refreshRounds.length,9);
    assert.deepEqual(refreshRounds.filter(round=>round.interrupt).map(round=>round.preview),[false,true,false]);
    assert.deepEqual(refreshRounds[3].visibleReads.sort(),['creatorDraft','creatorPages']);
    for(const round of refreshRounds){
      assert.deepEqual(round.late,[]);
      assert.deepEqual(round.reads.sort(),round.denied||round.interrupt&&round.preview?['creatorDraft','creatorPages']:
        round.preview?['creatorDraft','creatorMedia','creatorPages']:['creatorDraft','creatorMedia','creatorPages','myAvatars']);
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
    assert.deepEqual(writes[7].items[0].faqIds,['q1']);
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
  // Only the three initial gallery reads (a → b → a) and one targeted upload read before saving.
  const firstSave=backend.calls.findIndex(c=>c.input.action==='saveCreatorDraft');
  const reads=backend.calls.slice(0,firstSave).filter(c=>c.input.action==='creatorMedia');
  assert.deepEqual(reads.slice(0,3).map(c=>c.input.avatarId),['a','b','a']);
  assert.deepEqual(reads.slice(3).map(c=>c.input),[{action:'creatorMedia',avatarId:'a',
    uploaded:['a2','a3'].map(id=>({documentId:id,mediaId:id,mediaType:'image'}))}]);
  const saved=[...backend.drafts.values()][0];
  const publishedLook=[...backend.published.values()][0].design.look;
  assert.equal(publishedLook.landscapeTextColors.lead,'#176d82');
  assert.equal(publishedLook.landscapeTextColors.leadLightness,undefined);
  assert.equal(publishedLook.landscapeTextColors.accent,'#2050f0');
  assert.equal(publishedLook.landscapeTextColors.accentEnd,'#10c5a0');
  assert.equal(publishedLook.landscapeTextColors.accentLightness,5);
  assert.equal(publishedLook.textColors.accent,'#336699');
  assert.ok(publishedLook.textColors.accentLightness<0);
  assert.notDeepEqual(publishedLook.landscapeTextColors,publishedLook.textColors);
  assert.deepEqual(saved.design.look.landscapeTextColors,publishedLook.landscapeTextColors);
  assert.deepEqual(saved.design.look.textColors,publishedLook.textColors);
  for(const key of ['background','landscapeBackground']){
    assert.match(publishedLook[key],/^data:image\/webp;base64,/);
    assert.equal(saved.design.look[key],publishedLook[key]);
  }
  assert.equal(saved.slotCount,2);
  assert.deepEqual(saved.items.map(item=>item.enabled),[true,true,false,false]);
  assert.deepEqual(saved.items[0].faqIds,['q1']);
  assert.equal([...backend.drafts.values()][0].design.title,'Noch privat');
  assert.equal(backend.calls.filter(c=>c.name==='avatarPreparedContent'&&c.input.action==='audio').length,1);
  assert.equal(backend.calls.filter(c=>c.name==='avatarPreparedContent'&&c.input.action==='list').length,1);
  assert.equal(backend.calls.filter(c=>c.name==='paidPromotion').length,1);
});
}
