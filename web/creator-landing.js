import {getAuth,onAuthStateChanged} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {call,el,invoke,node,status} from './promotion-client.js';
import {curationLabels} from './campaign-media-view.js';
import {lookEditor} from './campaign-look-editor.js';
import {fillLandingLanguages,landingLanguage,supportedLandingLocale} from './campaign-language.js';
import {renderEdition} from './campaign-templates.js';
import {campaignCart} from './campaign-cart.js';
import {openPreviewCheckout,previewReturn,forgetPreviewReturn} from './campaign-checkout-preview.js';
import {bindLandingMedia,campaignPreviews,landingMedia} from './campaign-storefront.js';
import {creatorAdvertising} from './creator-advertising.js?owner=2';
import {creatorTimelineAds} from './creator-timeline-ads.js';
import {editableDraft,mergeDraft,refOf,same} from './creator-draft-merge.js?rev=2';

const locale=supportedLandingLocale(new URLSearchParams(location.search).get('lang'))||navigator.languages.map(supportedLandingLocale).find(Boolean)||'de';
document.documentElement.lang=['de','en','fr'].includes(locale)?locale:'de';
const [editorMessages,germanMessages]=await Promise.all([curationLabels(),
  document.documentElement.lang==='de'?null:fetch('assets/assets/lang/de.json').then(r=>r.json())]);
const original=germanMessages||editorMessages;
const labels={...original,...editorMessages};
const t=key=>labels['creatorLanding.'+key],shop=key=>labels['campaignShop.'+key],look=key=>labels['campaignLook.'+key];
document.title=t('heading')+' · hauau';
fillLandingLanguages(el('pageLanguage'));
for(const [attribute,source] of [['creator',t],['look',look],['shop',shop]]){
  for(const target of document.querySelectorAll('[data-'+attribute+']'))target.textContent=source(target.dataset[attribute]);
}
for(const close of document.querySelectorAll('[data-close]'))close.onclick=()=>close.closest('dialog').close();
bindLandingMedia();
const appearance=lookEditor({changed:designChanged,label:look,baseLabels:original,editorLabels:labels,translate:translateDraftCopy,
  translationPending:()=>el('style').hidden||(dirty&&pendingDesign&&!pendingDesign.failed)});
const mediaKey=item=>JSON.stringify([item.avatarId,item.mediaType,item.documentId]);
let userId,storagePrefix,shareOrigin,generation=0,busy=false,editVersion=0,dirty=false,activeSlot=0;
let pages=[],avatars=[],master={},id,revision=0,publishedRevision=0,avatarId='',slots=[],library=[],cursor;
let previews,renderedPreview,previewVersion=-1,adsKey,localMode,tabDrafts,browserRevision=null;
let confirmed,conflict=false,reading,draftChannel;
let fileFaqChanged=false;
const readMedia=params=>localMode?localMode.media(params):call('creatorMedia',params);
function previewSource(){
  return campaignPreviews(null,{creatorPreview:true,localPreview:localMode?.preview});
}
function sessionKey(){return storagePrefix+id;}
function state(raw=false){
  const look=appearance.design();
  if(raw){look.lead=el('headerLead').value;look.accentText=el('headerAccent').value;}
  return {id,revision,avatarId,items:slots.map(refOf),includeQuestions:el('includeQuestions').checked,
    design:{title:raw?el('pageTitle').value:el('pageTitle').value.trim(),description:raw?el('description').value:el('description').value.trim(),language:el('pageLanguage').value,
      look,layout:'grid',color:'#ee3388'}};
}
function refreshState(){
  el('creatorAvatar').disabled=!!revision;el('publishPage').hidden=!!localMode;
  el('saveState').textContent=conflict?t('concurrentEdit'):dirty?t('unsaved'):revision?(localMode?t('localSaved'):publishedRevision===revision?t('published'):t('saved')):'';
  const save=el('saveDraft');
  save.hidden=!avatarId||!dirty||!conflict&&!!pendingDesign&&!pendingDesign.failed;
  save.disabled=busy||!avatarId||!dirty;
  el('publishPage').disabled=busy||conflict||!avatarId||slots.some(i=>!i||i.unavailable)||(!dirty&&!!revision&&revision===publishedRevision&&!needsFaqSave());
  el('stylePreview').disabled=el('ownerPreview').disabled=busy||!avatarId;
}
function keepWorkingCopy(){
  try{sessionStorage.setItem(sessionKey(),JSON.stringify({...state(true),confirmed,conflict,origin:localMode||browserRevision!==null?'browser':'server',browserRevision:localMode?revision:browserRevision,activeSlot}));}
  catch{status(t('storageFull'));}
}
function hasLocalEdits(){
  return !revision || browserRevision!==null || !same(editableDraft(state(true)),confirmed);
}
function needsFaqSave(){return fileFaqChanged&&el('includeQuestions').checked;}
function changed(){
  if(!id||!userId)return;
  ++editVersion;
  dirty=hasLocalEdits();
  if(!dirty)conflict=false;
  // A pending write can change the baseline even after the user undoes an edit.
  if(dirty||saving)keepWorkingCopy();else sessionStorage.removeItem(sessionKey());
  setURL();refreshState();
}
let designTimer, pendingDesign;
function designChanged(){
  changed();
  if(!dirty&&!saving){
    clearTimeout(designTimer);pendingDesign=null;el('designState').textContent='';
    return;
  }
  if(!id||!avatarId||localMode||browserRevision!==null||conflict)return;
  pendingDesign={id,generation};
  refreshState();
  el('designState').textContent=look('designSaving');
  clearTimeout(designTimer);designTimer=setTimeout(flushDesign,300);
}
async function flushDesign(){
  clearTimeout(designTimer);
  const edit=pendingDesign;
  if(!edit||conflict||edit.id!==id||edit.generation!==generation)return;
  try{
    await persist();
    if(edit===pendingDesign&&edit.generation===generation){
      pendingDesign=null;el('designState').textContent=look('designSaved');refreshState();
    }
  }catch(error){
    if(edit!==pendingDesign||edit.generation!==generation)return;
    edit.failed=true;refreshState();
    el('designState').textContent=look(error.code==='functions/aborted'?'designConflict':'designWaiting');
    status(error.message);
  }
}
document.addEventListener('visibilitychange',()=>{if(document.hidden&&pendingDesign)void flushDesign();});
window.addEventListener('owner-inactive',()=>{if(pendingDesign)void flushDesign();});
window.addEventListener('online',()=>{if(pendingDesign)void flushDesign();});
function lock(value){
  busy=value;el('workspace').inert=value;refreshState();
}
async function guarded(work){
  if(busy)return;
  lock(true);status('');
  try{return await work();}catch(error){
    status(error.message);throw error;
  }
  finally{lock(false);}
}
function run(work){return ()=>guarded(work).catch(()=>{});}
function showStep(style){
  el('style').hidden=!style;el('selection').hidden=style;
  if(style)appearance.refreshCopy();
  el('ownerPreview').hidden=style;
  for(const [tab,active] of [['selectionTab',!style],['styleTab',style]]){
    if(active)el(tab).setAttribute('aria-current','step');else el(tab).removeAttribute('aria-current');
  }
}
el('selectionTab').onclick=()=>showStep(false);el('styleTab').onclick=()=>showStep(true);
function drawPages(){
  const select=el('creatorPages');
  select.replaceChildren(...pages.map(p=>new Option((p.title||t('untitled'))+(p.publishedRevision?' · '+t('live'):''),p.id)));
  if(id&&!pages.some(p=>p.id===id))select.add(new Option(el('pageTitle').value||t('untitled'),id));
  select.value=id||'';
}
function setURL(){
  const url=new URL(location.href);
  if(revision||dirty)url.searchParams.set('page',id);else url.searchParams.delete('page');
  if(url.searchParams.get('session_id')&&new URL(location.href).searchParams.get('page')!==id)url.searchParams.delete('session_id');
  history.replaceState(history.state,'',url);
  window.hauauOwnerShell?.locationChanged?.();
}
function drawPublic(){
  const shared=el('publicActions');shared.hidden=!publishedRevision;
  const key=publishedRevision?id+'@'+publishedRevision:null;
  if(key!==adsKey){
    el('ownerAds').replaceChildren(...(key?[creatorAdvertising({id,labels,uid:userId}),creatorTimelineAds({id,labels,uid:userId})]:[]));adsKey=key;
  }
  if(publishedRevision)el('publicPage').href=new URL('/promotion.html?campaign='+encodeURIComponent(id),shareOrigin);
}
el('sharePage').onclick=run(async()=>{await navigator.clipboard.writeText(el('publicPage').href);status(t('copied'));});
function mediaTile(item,eager){
  const tile=node('span',shop(item.mediaType));tile.className='file-thumb file-'+item.mediaType;
  tile.setAttribute('aria-hidden','true');
  const open=landingMedia(item,previews,tile,labels);
  open.className='file-preview media-list-preview';
  previews.observe(open,item,tile,undefined,{eager});
  return open;
}
function fileFaqButton(item){
  const button=node('button',labels['qa.editFile']);
  button.type='button';button.className='file-faq';
  button.setAttribute('aria-label',labels['qa.editFile']+' · '+item.name);
  button.onclick=async()=>{
    if(button.disabled)return;
    button.disabled=true;
    const token=generation;
    let preview=item.thumbnail;
    try{
      const tile=button.parentElement.querySelector('.file-thumb img,.file-thumb canvas');
      if(tile)preview=faqThumbnail(tile)||preview;
      if(!preview&&item.mediaType==='image'){
        const {url}=await previews.fetchPreview(item);
        if(url){
          const image=new Image();image.src=url;
          await image.decode();
          preview=faqThumbnail(image);
        }
      }
    }catch{
      // The shared editor supplies a type-specific placeholder when a preview fails.
    }finally{button.disabled=false;}
    if(token===generation&&button.isConnected)
      window.hauauOwnerShell.editFileFaq({uid:userId,...refOf(item),name:item.name,...(preview&&{preview})});
  };
  return button;
}
function faqThumbnail(source){
  const width=source.naturalWidth||source.width,height=source.naturalHeight||source.height;
  if(!width||!height)return null;
  const scale=Math.min(1,320/Math.max(width,height)),canvas=node('canvas');
  canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
  try{
    canvas.getContext('2d').drawImage(source,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/png');
  }catch{return source.currentSrc||null;}
}
window.addEventListener('storage',event=>{
  if(event.key!=='hauau.fileFaq.changed'||!event.newValue)return;
  let file;
  try{file=JSON.parse(event.newValue);}catch{return;}
  if(!userId||file?.uid!==userId||file.avatarId!==avatarId)return;
  const key=mediaKey(file);
  for(const row of [...slots,...library])if(row&&mediaKey(row)===key)delete row.questions;
  if(slots.some(row=>row&&mediaKey(row)===key)){
    fileFaqChanged=true;++editVersion;refreshState();
  }
});
function drawSlots(){
  const host=el('ownerSlots');previews.clearTiles(host);host.replaceChildren();
  slots.forEach((item,i)=>{
    const slot=node('li');slot.className=(item?'occupied ':'')+(i===activeSlot?'pick-target':'');
    const choose=node('button');choose.className='seat-action';choose.type='button';choose.setAttribute('aria-pressed',String(i===activeSlot));
    choose.append(node('strong',shop('position')+' '+(i+1)));
    if(item&&!item.unavailable)slot.append(mediaTile(item,true));
    choose.append(node('span',item?.name||shop('vacant')));
    if(item?.unavailable)choose.append(node('small',shop('unavailable')));
    choose.onclick=()=>{activeSlot=i;for(const [position,row] of [...host.children].entries()){
      row.classList.toggle('pick-target',position===i);
      row.querySelector('.seat-action').setAttribute('aria-pressed',String(position===i));
    }};
    slot.append(choose);
    if(item&&!item.unavailable)slot.append(fileFaqButton(item));
    if(item){
      const clear=node('button',t('clearSlot'));clear.type='button';clear.className='clear-slot';
      clear.onclick=()=>{if(confirm(t('clearConfirm').replace('{slot}',String(i+1)))){slots[i]=null;activeSlot=i;drawSelection();changed();}};
      slot.append(clear);choose.draggable=true;choose.ondragstart=e=>{e.dataTransfer.setData('application/x-hauau-slot',String(i));e.dataTransfer.effectAllowed='move';};
    }
    slot.ondragover=e=>{if([...e.dataTransfer.types].some(type=>['application/x-hauau-slot','application/x-hauau-media'].includes(type)))e.preventDefault();};
    slot.ondrop=e=>{
      e.preventDefault();const from=e.dataTransfer.getData('application/x-hauau-slot');
      if(from!==''&&Number.isInteger(+from)&&slots[+from]){[slots[i],slots[+from]]=[slots[+from],slots[i]];activeSlot=i;drawSelection();changed();return;}
      const item=library.find(row=>mediaKey(row)===e.dataTransfer.getData('application/x-hauau-media'));
      if(item)assign(item,i);
    };
    host.append(slot);
  });
}
function assign(item,index){
  slots[index]=item;const free=slots.findIndex((s,i)=>!s&&i>index);activeSlot=free<0?index:free;
  drawSelection();changed();
}
function drawLibrary(){
  const host=el('ownerLibrary');previews.clearTiles(host);host.replaceChildren();
  if(!library.length)host.append(node('p',t('noMedia')));
  for(const [index,item] of library.entries()){
    const row=node('div');row.className='file-row';
    const open=mediaTile(item,index<4);
    const assignButton=node('button');assignButton.type='button';assignButton.className='assign file-pick file-copy';assignButton.draggable=true;
    assignButton.append(node('strong',item.name),node('small',shop(item.mediaType)));
    assignButton.onclick=()=>assign(item,activeSlot);
    assignButton.ondragstart=e=>{e.dataTransfer.setData('application/x-hauau-media',mediaKey(item));e.dataTransfer.effectAllowed='copy';};
    const positions=slots.flatMap((s,i)=>s&&mediaKey(s)===mediaKey(item)?[String(i+1)]:[]);
    const position=node('small',positions.length?shop('position')+' '+positions.join(', '):'');position.className='file-place';
    row.append(open,assignButton,position,fileFaqButton(item));host.append(row);
  }
  el('moreMedia').hidden=!cursor;
}
function drawSelection(){drawSlots();drawLibrary();refreshState();}
async function loadMedia(token,more=false){
  if(!avatarId)return;
  let next=more?cursor:null;
  do{
    const result=await readMedia({avatarId,cursor:next});
    if(token!==generation)return;
    const existing=new Set(library.map(mediaKey));
    for(const item of result.items)if(!existing.has(mediaKey(item))){library.push(item);existing.add(mediaKey(item));}
    next=result.next;cursor=next;
    // The server paginates media types separately. Skip empty groups on this click.
    if(result.items.length)break;
  }while(next);
}
el('moreMedia').onclick=run(async()=>{await loadMedia(generation,true);drawLibrary();});

function releasePreview(){
  for(const dialog of ['landingMedia','ownerPreviewDialog'])if(el(dialog).open)el(dialog).close();
  el('ownerPreviewBody').querySelectorAll('video,audio').forEach(player=>player.pause());
  el('ownerPreviewBody').replaceChildren();renderedPreview=undefined;previewVersion=-1;
  previews?.close();previews=undefined;
}
function blank(id=crypto.randomUUID()){
  return {id,revision:0,publishedRevision:0,avatarId:avatars[0]?.avatarId||'',items:[null,null,null,null],
    includeQuestions:false,design:{title:'',description:'',language:locale,look:{scene:'coast'}}};
}
function readLocal(key){try{return JSON.parse(sessionStorage.getItem(storagePrefix+key)||'null');}catch{return null;}}
function beginDraftRead(key,avatar){
  const draft=call('creatorDraft',{id:key});
  const media=avatar?call('creatorMedia',{avatarId:avatar,cursor:null}):null;
  // A workspace access failure or navigation can supersede these independent reads.
  draft.catch(()=>{});media?.catch(()=>{});
  return {draft,media,avatar};
}
function forgetLocalAccess(key){
  sessionStorage.removeItem(storagePrefix+key);
  if(readLocal('view')?.id===key)sessionStorage.removeItem(storagePrefix+'view');
}
async function openDraft(key,{discard=false,view,initialRead}={}){
  const token=++generation;
  clearTimeout(designTimer);pendingDesign=null;el('designState').textContent='';
  const local=key&&readLocal(key);
  const savedHere=key&&tabDrafts?.find(key),listed=key&&pages.find(page=>page.id===key);
  const importing=!!savedHere&&!localMode&&listed?.browserOnly===true;
  let remote,lookup;
  if(localMode||importing)remote=savedHere||blank(key||undefined);
  else if(key&&(listed||!local||local.revision>0)){
    // A saved draft cannot change its avatar. Both reads authorize the current user independently.
    const avatar=listed?.avatarId;
    lookup=initialRead||beginDraftRead(key,avatars.some(a=>a.avatarId===avatar)?avatar:null);
    try{remote=await lookup.draft;}catch(error){
      if(token===generation&&accessError(error))forgetLocalAccess(key);
      throw error;
    }
  }
  else remote=blank(key||undefined);
  if(token!==generation)return;
  const browserEntry=local?.origin==='browser'||(!local?.origin&&!!savedHere);
  const matchesBrowser=(local?.browserRevision??local?.revision)===remote.revision;
  const matches=(localMode||importing)?matchesBrowser:local?.revision===remote.revision&&(!browserEntry||remote.revision===0);
  const serverBase=editableDraft(remote);
  let restored=local&&matches&&!discard?local:null;
  let restoredConflict=!!restored?.conflict;
  if(local&&!discard&&!matches&&!localMode&&!importing&&!browserEntry&&local.revision<remote.revision){
    const mine=editableDraft(local);
    const merged=local.confirmed?mergeDraft(local.confirmed,mine,serverBase):{value:mine,conflict:true};
    restored={...local,...merged.value};restoredConflict=merged.conflict||!!local.conflict;
  }
  const source=restored||remote;
  const chosen=source.avatarId||avatars[0]?.avatarId||'';
  let found=[],next=null;
  const knownSlot=item=>!localMode&&!importing&&remote.items.find(row=>row&&mediaKey(row)===mediaKey(item)&&row.version===item.version&&(row.name||row.unavailable));
  const wanted=(localMode||importing||restored)?source.items.filter(item=>item&&!knownSlot(item)).map(mediaKey):[];
  if(chosen&&avatars.some(a=>a.avatarId===chosen)){
    do{
      const firstPage=!next&&lookup?.avatar===chosen&&lookup.media;
      const result=await(firstPage||readMedia({avatarId:chosen,cursor:next}));
      if(token!==generation)return;
      found.push(...result.items);next=result.next;
    }while(next&&(!found.length||wanted.some(key=>!found.some(row=>mediaKey(row)===key))));
  }
  releasePreview();previews=previewSource();
  id=remote.id;revision=importing?0:remote.revision;browserRevision=importing?remote.revision:null;
  publishedRevision=remote.publishedRevision||0;avatarId=chosen;
  fileFaqChanged=remote.fileFaqChanged===true;
  library=found;cursor=next;slots=source.items.map(item=>{
    if(!item)return null;
    const same=row=>row&&mediaKey(row)===mediaKey(item)&&row.version===item.version;
    return knownSlot(item)||found.find(same)||{...item,name:item.name||item.documentId,unavailable:true};
  });
  activeSlot=Math.max(0,Math.min(view?.activeSlot??restored?.activeSlot??0,slots.length-1));
  el('creatorAvatar').value=avatarId;el('slotCount').value=String(slots.length);
  el('pageTitle').value=source.design.title;el('description').value=source.design.description||'';
  el('pageLanguage').value=source.design.language||'de';el('includeQuestions').checked=!!source.includeQuestions;
  appearance.setSampleLanguage(el('pageLanguage').value);
  appearance.restore(source.design.look,restored?.pending);
  confirmed=serverBase;dirty=importing||!!restored&&hasLocalEdits();conflict=dirty&&restoredConflict;++editVersion;
  drawPages();drawSelection();drawPublic();setURL();showStep(!!view?.style);
  if(restored&&!dirty)sessionStorage.removeItem(sessionKey());
  else if(restored&&local.revision!==revision)keepWorkingCopy();
  checkRevisionHint();
  if(local&&!restored&&!discard)status(t('newerDraft'));
  return true;
}
async function switchTo(key){
  const previous=id;
  if(pendingDesign)await flushDesign();
  if(dirty&&!confirm(t('leaveConfirm'))){drawPages();return;}
  const discarded=dirty&&previous?sessionKey():null;
  try{await openDraft(key);if(discarded&&id!==previous)sessionStorage.removeItem(discarded);}
  catch(error){drawPages();throw error;}
}
el('creatorPages').onchange=run(()=>switchTo(el('creatorPages').value));
el('newPage').onclick=run(()=>switchTo(null));
el('creatorAvatar').onchange=run(async()=>{
  const chosen=el('creatorAvatar').value;
  if(slots.some(Boolean)&&!confirm(t('switchAvatar'))){el('creatorAvatar').value=avatarId;return;}
  const token=++generation,oldId=avatarId,oldLibrary=library,oldCursor=cursor;
  avatarId=chosen;library=[];cursor=null;
  try{await loadMedia(token);}
  catch(error){avatarId=oldId;library=oldLibrary;cursor=oldCursor;el('creatorAvatar').value=oldId;throw error;}
  if(token!==generation)return;
  releasePreview();previews=previewSource();slots.fill(null);activeSlot=0;drawSelection();changed();
});
el('slotCount').onchange=()=>{
  const count=Number(el('slotCount').value);
  if(slots.slice(count).some(Boolean)&&!confirm(t('reduceConfirm'))){el('slotCount').value=String(slots.length);return;}
  slots=Array.from({length:count},(_,i)=>slots[i]||null);activeSlot=Math.min(activeSlot,count-1);drawSelection();changed();
};
el('includeQuestions').addEventListener('input',changed);
el('description').addEventListener('input',designChanged);
el('pageLanguage').addEventListener('input',()=>{
  appearance.setSampleLanguage(el('pageLanguage').value);designChanged();
});
el('pageTitle').addEventListener('input',changed);

let saving;
function applyLatest(remote){
  if(remote.revision<revision)return;
  if(remote.fileFaqChanged===true){
    fileFaqChanged=true;
    for(const row of [...slots,...library]){
      const updated=row&&remote.items.find(i=>i&&same(refOf(i),refOf(row)));
      if(updated)row.questions=updated.questions;
    }
    ++editVersion;refreshState();
  }
  if(remote.revision===revision&&(remote.publishedRevision||0)<=publishedRevision)return;
  if(remote.revision>revision){
    const theirs=editableDraft(remote),mine=editableDraft(state(true));
    const merged=dirty?mergeDraft(confirmed,mine,theirs):{value:theirs,conflict:false};
    const next=merged.value;
    for(const [key,element] of [['title','pageTitle'],['description','description'],['language','pageLanguage']]){
      if(el(element).value!==next.design[key])el(element).value=next.design[key];
    }
    appearance.setSampleLanguage(next.design.language);
    if(!same(next.design.look,mine.design.look))appearance.restore(next.design.look,null,true);
    else if(next.design.description!==mine.design.description)appearance.changedText();
    el('includeQuestions').checked=next.includeQuestions;
    const candidates=[...remote.items,...slots,...library].filter(Boolean);
    const resolved=next.items.map(ref=>ref&&candidates.find(row=>same(refOf(row),ref)));
    const unavailable=remote.items.filter(row=>row?.unavailable);
    if(!same(resolved,slots)||unavailable.length){
      if(unavailable.length){
        library=library.filter(row=>!unavailable.some(item=>same(refOf(item),refOf(row))));
        releasePreview();previews=previewSource();
      }
      slots=resolved;
      activeSlot=Math.min(activeSlot,slots.length-1);el('slotCount').value=String(slots.length);
      drawSlots();drawLibrary();
    }
    confirmed=theirs;revision=remote.revision;++editVersion;
    dirty=!same(next,theirs);conflict=dirty&&(conflict||merged.conflict);
    if(conflict||!dirty){
      clearTimeout(designTimer);pendingDesign=null;el('designState').textContent='';
    }
    if(dirty)keepWorkingCopy();else sessionStorage.removeItem(sessionKey());
  }
  publishedRevision=remote.publishedRevision||0;
  pages=[{id,revision,publishedRevision,avatarId,title:remote.design.title},...pages.filter(p=>p.id!==id)];
  drawPages();drawPublic();refreshState();
}
const accessError=error=>['functions/permission-denied','functions/not-found','functions/unauthenticated'].includes(error.code);
function readLatest(){
  const token=generation,key=id;
  if(reading?.token===token&&reading.key===key)return reading.work;
  const work=call('creatorDraft',{id}).then(async remote=>{
    // A file being decoded is a local edit even before it has a serializable palette.
    while(token===generation&&id===key&&appearance.pendingPaletteEdit())await appearance.pendingPaletteEdit();
    if(token===generation&&confirmed&&userId===auth.currentUser?.uid&&remote.id===id)applyLatest(remote);
  }).catch(error=>{
    if(token===generation&&key===id&&accessError(error)){
      forgetActiveDraft(error);
    }
    throw error;
  }).finally(()=>{if(reading?.work===work)reading=null;});
  reading={token,key,work};return work;
}
function forgetActiveDraft(error){
  ++generation;++editVersion;
  clearTimeout(designTimer);pendingDesign=null;
  releasePreview();forgetLocalAccess(id);
  el('workspace').hidden=true;el('reloadWorkspace').hidden=false;
  pages=pages.filter(page=>page.id!==id);
  confirmed=null;id=null;dirty=conflict=false;avatarId='';revision=publishedRevision=0;slots=[];library=[];
  for(const key of ['ownerSlots','ownerLibrary','landingMediaBody'])el(key).replaceChildren();
  for(const key of ['pageTitle','description'])el(key).value='';
  appearance.restore({});drawPages();drawPublic();refreshState();setURL();status(error.message);
}
async function writeDraft(action,input,token){
  try{return await call(action,input);}
  catch(error){
    const current=()=>token===generation&&id===input.id;
    if(current()&&accessError(error)){
      if(error.code==='functions/unauthenticated')forgetActiveDraft(error);
      else if(revision){
        // A forbidden media item or publication need not revoke access to the draft.
        // Start the ownership check after the refusal, even if an earlier read was in flight.
        if(reading?.token===token&&reading.key===id)await reading.work.catch(()=>{});
        if(current())await readLatest();
      }else if(error.code==='functions/permission-denied'){
        // A first save has no stored draft to read. Its avatar is the ownership boundary.
        try{await call('creatorMedia',{avatarId});}
        catch(checkError){if(current()&&accessError(checkError))forgetActiveDraft(checkError);throw checkError;}
      }
    }
    throw error;
  }
}
const revisionKey=()=>sessionKey()+'.confirmedRevision';
function announceRevision(){
  if(localMode)return;
  const hint={id,revision,publishedRevision};
  draftChannel?.postMessage(hint);
  try{localStorage.setItem(revisionKey(),JSON.stringify(hint));}catch{}
}
async function receiveRevision(hint){
  const token=generation;
  const newer=()=>hint?.id===id&&confirmed&&!localMode&&browserRevision===null&&auth.currentUser?.uid===userId&&
    (hint.revision>revision||hint.publishedRevision>publishedRevision);
  if(!newer())return;
  try{
    if(saving)await saving.catch(()=>{});
    if(token!==generation||!newer())return;
    // A newer commit may have arrived while the previous read was in flight.
    if(reading?.token===token&&reading.key===id)await reading.work;
    if(token===generation&&newer())await readLatest();
  }catch(error){if(token===generation)status(error.message);}
}
function checkRevisionHint(){
  if(!id||!confirmed||localMode)return;
  try{void receiveRevision(JSON.parse(localStorage.getItem(revisionKey())));}catch{}
}
window.addEventListener('storage',event=>{if(id&&event.key===revisionKey())checkRevisionHint();});
window.addEventListener('pageshow',checkRevisionHint);
window.addEventListener('online',checkRevisionHint);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkRevisionHint();});

async function persist(acceptConflict=false){
  const requestedGeneration=generation,acceptedRevision=acceptConflict&&conflict?revision:null;
  if(reading?.token===generation&&reading.key===id)await reading.work;
  if(requestedGeneration!==generation)throw Error(t('newerDraft'));
  if(conflict&&acceptedRevision!==revision)throw Error(t('concurrentEdit'));
  if(saving){
    const token=generation;
    await saving;
    if(token!==generation)throw Error(t('newerDraft'));
    return dirty||needsFaqSave()?persist(acceptConflict):revision;
  }
  if(!dirty&&revision&&!needsFaqSave())return revision;
  const input=state(),token=generation;
  let version=editVersion;
  if(!input.avatarId)throw Error(t('chooseAvatar'));
  try{appearance.requireReady();}catch(error){showStep(true);throw error;}
  const sendDraft=async()=>{
    if(localMode)return localMode.save(input);
    try{return await writeDraft('saveCreatorDraft',input,token);}
    catch(error){
      if(error.code!=='functions/aborted'||token!==generation)throw error;
      await readLatest();
      if(token!==generation)throw Error(t('newerDraft'));
      if(conflict)throw Error(t('concurrentEdit'));
      // Re-submit once against the version just merged, including edits typed during the read.
      Object.assign(input,state());version=editVersion;
      if(!dirty&&!needsFaqSave())return {revision,publishedRevision};
      return writeDraft('saveCreatorDraft',input,token);
    }
  };
  const send=sendDraft().then(result=>{
    if(token!==generation||id!==input.id)throw Error(t('newerDraft'));
    revision=result.revision;publishedRevision=result.publishedRevision||0;confirmed=editableDraft(input);conflict=false;
    if(version===editVersion)fileFaqChanged=false;
    if(!localMode){tabDrafts?.remove(input.id);browserRevision=null;}
    if(editVersion===version){
      dirty=false;sessionStorage.removeItem(sessionKey());
    }else changed();
    const summary={id,revision,avatarId,title:input.design.title,publishedRevision};
    pages=[summary,...pages.filter(p=>p.id!==id)];setURL();drawPages();drawPublic();refreshState();
    announceRevision();
    if(!dirty)appearance.refreshCopy();
    return revision;
  });
  saving=send;
  try{return await send;}finally{
    if(saving===send)saving=undefined;
    if(token===generation&&id===input.id&&!dirty)sessionStorage.removeItem(sessionKey());
  }
}
el('saveDraft').onclick=run(()=>pendingDesign&&!conflict?flushDesign():persist(true));
el('publishPage').onclick=run(async()=>{
  if(slots.some(item=>!item||item.unavailable))throw Error(t('fillSlots'));
  if(!el('pageTitle').value.trim()){showStep(true);el('pageTitle').focus();throw Error(t('needTitle'));}
  try{appearance.requireReady();}catch(error){showStep(true);throw error;}
  if(!confirm(t('publishConfirm')))return;
  const token=generation,saved=await persist();
  let result;
  try{result=await writeDraft('publishCreator',{id,revision:saved},token);}
  catch(error){
    if(error.code==='functions/aborted'&&token===generation)await readLatest();
    throw error;
  }
  if(token!==generation)return;
  publishedRevision=Math.max(publishedRevision,result.publishedRevision);
  const summary=pages.find(p=>p.id===id);if(summary){summary.revision=revision;summary.publishedRevision=publishedRevision;}
  drawPublic();drawPages();refreshState();announceRevision();status(publishedRevision===revision?t('published'):t('newerDraft'));
});

function displayDesign(draft){
  const look=draft.look||{},stock=key=>original['campaignShop.'+key];
  return {...draft,description:draft.description||master.description||stock('creatorLine'),
    look:{...look,lead:look.lead||master.lead||stock('defaultLead'),accentText:look.accentText||master.accentText||stock('defaultAccent')}};
}
function translateDraftCopy(language,texts){
  if(localMode||browserRevision!==null)throw Error(t('localOnly'));
  if(!revision||dirty)throw Error(t('unsaved'));
  return call('creatorPreviewTranslation',{id,revision,avatarId,language,texts});
}
async function preview(back={}){
  if(renderedPreview&&previewVersion===editVersion){el('ownerPreviewDialog').showModal();return;}
  const snapshot=state(),design=displayDesign({...snapshot.design,look:appearance.design(true)});
  const version=editVersion;
  if(snapshot.includeQuestions){
    const missing=slots.filter(i=>i&&!i.unavailable&&!Array.isArray(i.questions));
    const reads=new Map();
    for(const item of missing){
      const key=mediaKey(item);
      if(!reads.has(key))reads.set(key,localMode?localMode.questions(item):
        invoke('avatarPreparedContent',{action:'list',avatarId:item.avatarId,scope:refOf(item),fileVersion:item.version})
          .then(result=>result.items.filter(q=>q.question&&q.answer).slice(0,5)));
    }
    await Promise.all(missing.map(async item=>{
      const questions=await reads.get(mediaKey(item));
      if(version===editVersion)item.questions=questions;
    }));
    if(version!==editVersion)return;
  }
  const media=slots.map(row=>row&&!row.unavailable?{...row,questions:snapshot.includeQuestions?(row.questions||[]).filter(q=>!q.avatarScope):[]}:null);
  const language=landingLanguage(original,async(language,texts)=>{
    if(version!==editVersion)throw Error(t('newerDraft'));
    return translateDraftCopy(language,texts);
  },{preview:true,defaultLanguage:back.locale||design.language});
  const messages=language.labels;
  const basket=campaignCart({labels:messages,selected:new Set(back.selected),checkout:chosen=>openPreviewCheckout({
    scope:sessionKey(),items:chosen,locale:messages.locale||design.language,signedIn:!!userId,edition,basket,
    view:{revision,activeSlot,style:!el('style').hidden}
  })});
  const edition=renderEdition(design,media,{preview:true,pageKind:'creator',creatorName:media.find(i=>i?.publicName)?.publicName,language,labels:messages,places:slots.length,
    sampleInterview:false,answerAudio:(item,entry)=>invoke('avatarPreparedContent',{avatarId:item.avatarId,action:'audio',
      scope:entry.avatarScope?null:refOf(item),answerId:entry.id}),
    actions:({card,sleeve,body,item,index,paintArtwork,tab})=>{
      const cover=landingMedia(item,previews,sleeve,messages);card.append(cover);
      previews.observe(tab,item,sleeve,paintArtwork);previews.observeDisplay(cover,item,sleeve);
      if(Number.isSafeInteger(item.cents)&&item.currency)basket.action({body,item,index,tab});
    }
  });
  if(!snapshot.includeQuestions)edition.querySelectorAll('.shop-questions').forEach(host=>{host.hidden=true;});
  basket.mount(edition);
  el('ownerPreviewBody').replaceChildren(edition);renderedPreview=edition;previewVersion=version;
  el('ownerPreviewDialog').showModal();edition.querySelectorAll('.shop-tab')[back.active]?.click();
  el('ownerPreviewDialog').scrollTop=back.scrollTop||0;
  language.mount(edition,()=>{
    edition.refreshLanguage();basket.draw();
    el('landingMedia').lang=edition.lang;el('landingMedia').dir=edition.dir;
    el('landingMediaClose').textContent=messages['campaignShop.close'];
  });
}
el('stylePreview').onclick=el('ownerPreview').onclick=run(preview);
function pauseInterviews(){el('ownerPreviewBody').querySelectorAll('audio,video').forEach(player=>player.pause());}
el('ownerPreviewDialog').addEventListener('close',()=>{
  pauseInterviews();if(id&&!el('ownerPreviewDialog').open)forgetPreviewReturn(sessionKey());
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)pauseInterviews();});
window.addEventListener('pagehide',()=>{
  pauseInterviews();
  if(id&&confirmed&&userId===auth.currentUser?.uid){
    const serverAvatar=revision&&!localMode&&browserRevision===null?avatarId:null;
    try{sessionStorage.setItem(storagePrefix+'view',JSON.stringify({id,activeSlot,style:!el('style').hidden,serverAvatar}));}catch{/* View state is optional. */}
  }
});

async function all(action){
  const rows=[];let after=null,defaults;
  do{const part=await call(action,after?{after}:{});rows.push(...part.items);defaults??=part.master;after=part.next;}while(after);
  return {rows,defaults};
}
async function loadWorkspace(discard=false){
  const token=++generation;
  confirmed=null;
  el('reloadWorkspace').hidden=true;
  try{
    el('localNotice').hidden=true;
    let mine;localMode=null;tabDrafts=null;
    const localhost=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
    if(localhost&&sessionStorage.getItem(storagePrefix+'local-pages')){
      const {creatorLocalPreview}=await import('./creator-local-preview.js?faq=1');tabDrafts=creatorLocalPreview(userId,storagePrefix);
    }
    const requested=new URLSearchParams(location.search).get('page');
    const previousView=!discard&&requested&&readLocal('view');
    const view=previousView?.id===requested?previousView:null;
    // Only the ids are reused. Each response checks the current account and media on the server.
    const initialRead=view?.serverAvatar?beginDraftRead(requested,view.serverAvatar):null;
    const [pageList,avatarList]=await Promise.allSettled([all('creatorPages'),all('myAvatars')]);
    if(token!==generation)return;
    if(pageList.status==='fulfilled')mine=pageList.value;
    else{
      const error=pageList.reason;
      if(!localhost||!/^unknown action[.!]?$/i.test(error.message.trim()))throw error;
      const {creatorLocalPreview}=await import('./creator-local-preview.js?faq=1');
      if(token!==generation)return;
      tabDrafts??=creatorLocalPreview(userId,storagePrefix);localMode=tabDrafts;mine={rows:localMode.list()};
      el('localNotice').textContent=t('localOnly');el('localNotice').hidden=false;
    }
    if(avatarList.status==='rejected')throw avatarList.reason;
    pages=mine.rows;
    if(tabDrafts&&!localMode){
      const remoteIds=new Set(pages.map(page=>page.id));
      pages.push(...tabDrafts.list().filter(page=>!remoteIds.has(page.id)).map(page=>({...page,browserOnly:true})));
    }
    master=mine.defaults||{};avatars=avatarList.value.rows;
    el('creatorAvatar').replaceChildren(...avatars.map(a=>new Option(a.owner,a.avatarId)));
    el('headerLead').placeholder=master.lead||shop('defaultLead');el('headerAccent').placeholder=master.accentText||shop('defaultAccent');
    el('description').placeholder=master.description||shop('creatorLine');
    if(!avatars.length&&!pages.length){el('workspace').hidden=true;status(t('noAvatars'));return;}
    if(!await openDraft(requested||pages[0]?.id,{discard,view,initialRead}))return;
    el('workspace').hidden=false;
    const back=!discard&&previewReturn(sessionKey());
    if(back&&back.revision===revision){
      activeSlot=Math.max(0,Math.min(back.activeSlot,slots.length-1));drawSlots();
      showStep(back.style);await preview(back);
    }
  }catch(error){
    el('reloadWorkspace').hidden=false;
    if(localMode){el('workspace').hidden=true;throw Error(t('localUnavailable'));}
    throw error;
  }
}
el('reloadWorkspace').onclick=run(async()=>{
  if(dirty&&!confirm(t('leaveConfirm')))return;
  await loadWorkspace(true);if(id)sessionStorage.removeItem(sessionKey());
});
const auth=getAuth();
onAuthStateChanged(auth,async user=>{
  if(user!==auth.currentUser)return;
  el('workspace').hidden=true;
  if(!user||userId&&user.uid!==userId){
    draftChannel?.close();draftChannel=null;confirmed=null;
    ++generation;clearTimeout(designTimer);pendingDesign=null;releasePreview();
    if(document.documentElement.classList.contains('owner-embedded')){
      if(userId) location.replace('about:blank');
      return;
    }
    location.replace(user?location.pathname:'/');return;
  }
  const projectId=user.auth.app.options.projectId;
  window.hauauOwnerShell.ready(labels);
  userId=user.uid;storagePrefix='hauau.creatorDraft.'+projectId+'.'+user.uid+'.';
  if(!draftChannel&&typeof BroadcastChannel==='function'){
    draftChannel=new BroadcastChannel(storagePrefix+'revisions');
    draftChannel.onmessage=event=>void receiveRevision(event.data);
  }
  shareOrigin=['localhost','127.0.0.1','[::1]'].includes(location.hostname)?'https://'+projectId+'.web.app':location.origin;
  try{await loadWorkspace();}catch(error){if(auth.currentUser===user)status(error.message);}
});
