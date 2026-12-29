import {lookEditor} from './campaign-look-editor.js';
import {campaignError,fillLandingLanguages,landingDirection,landingCatalog,landingLanguage,supportedLandingLocale} from './campaign-language.js';
import {element,renderEdition} from './campaign-templates.js';
import {campaignCart,placementKey} from './campaign-cart.js';
import {openPreviewCheckout,previewReturn,forgetPreviewReturn} from './campaign-checkout-preview.js?v=4';
import {editableDraft,mergeDraft,refOf,slotOf,same} from './creator-draft-merge.js?rev=6';
import {imageDerivative} from './campaign-look.js';
import {rememberStart,paintStart,paintPrevious,raster,reloadImage} from './creator-preview-start.js?v=13';
import {previewTextColors} from './creator-text-colors.js?v=6';

// The same editor renders the one-use local view. Only the live frame opens
// a Firebase session and starts requests. Both load their UI modules locally.
export async function mountCreatorEditor(window){
const {document,parent,location,history,Option,Image,IntersectionObserver}=window;
const early=window.frameElement?.creatorStart?.editor;
const start=window.frameElement&&parent.document.getElementById('creator-preview-start');
const el=id=>document.getElementById(id),node=(tag,text)=>element(tag,'',text);
const dependencies=early?[]:Promise.all([
  import('./promotion-client.js'),import('https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js'),
  import('./campaign-storefront.js'),import('./creator-advertising.js?owner=3'),import('./creator-timeline-ads.js')
]);
const locale=early?.locale||supportedLandingLocale(new URLSearchParams(location.search).get('lang'))||navigator.languages.map(supportedLandingLocale).find(Boolean)||'de';
document.documentElement.lang=locale==='ta'?'en':locale;
document.documentElement.dir=landingDirection(document.documentElement.lang);
// Editor and preview reuse the same versioned catalogs, including the publication notice.
const [[editorMessages,original],[{call,invoke,status}={},{getAuth,onAuthStateChanged}={},
  {bindLandingMedia,campaignPreviews,landingMedia}={},{creatorAdvertising}={},{creatorTimelineAds}={}]]=await Promise.all([
  early?[early.labels,early.labels]:Promise.all([landingCatalog(document.documentElement.lang).catch(()=>({})),landingCatalog('de')]),
  dependencies
]).catch(error=>{
    start?.finish({loadFailed:true});
    el('workspaceLoading').hidden=true;
    el('reloadWorkspace').hidden=false;
    el('reloadWorkspace').onclick=()=>location.reload();
    throw error;
  });
const labels={...original,...editorMessages};
const t=key=>labels['creatorLanding.'+key],shop=key=>labels['campaignShop.'+key],look=key=>labels['campaignLook.'+key];
document.title=t('heading')+' · hauau';
fillLandingLanguages(el('pageLanguage'),{flagsOnly:true});
for(const [id,key] of [['pageLanguage','initialLanguage'],['stylePreview','preview']]){
  el(id).title=t(key);el(id).setAttribute('aria-label',t(key));
}
for(const [attribute,source] of [['creator',t],['look',look],['shop',shop]]){
  for(const target of document.querySelectorAll('[data-'+attribute+']'))target.textContent=source(target.dataset[attribute]);
}
for(const close of document.querySelectorAll('[data-close]'))close.onclick=()=>close.closest('dialog').close();
const publicUrl=node('small');
el('deletePage').title=t('deletePage');
el('deletePage').setAttribute('aria-label',t('deletePage'));
el('cancelPublish').textContent=labels['buttons.cancel'];
el('cancelTextColors').textContent=labels['buttons.cancel'];
publicUrl.dir='ltr';el('publicPage').append(publicUrl);
const publishHint=node('p',t('fillSlots'));
publishHint.id='publishHint';el('saveState').before(publishHint);
if(!early)bindLandingMedia();
const appearance=lookEditor({creator:true,changed:designChanged,label:look,baseLabels:original,editorLabels:labels},document);
const mediaKey=item=>JSON.stringify([item.avatarId,item.mediaType,item.documentId]);
let userId,storagePrefix,shareOrigin,generation=0,busy=false,editVersion=0,dirty=false,activeSlot=0;
let pages=[],avatars=[],master={},id,revision=0,publishedRevision=0,avatarId='',slots=[],library=[],cursor;
let slotCount=4,slotControls=false;
let previews,previewState,closedPreview,previewVersion=-1,adsKey,localMode,tabDrafts,browserRevision=null;
let confirmed,conflict=false,reading,draftChannel;
let fileFaqChanged=false;
let paused=false,publishedQuestions=null,mediaDetails=false;
const readMedia=params=>localMode?localMode.media(params):call('creatorMedia',params);
function previewSource(retained=[]){
  const previous=retained.map(refOf);
  return campaignPreviews(null,{creatorPreview:true,localPreview:localMode?.preview,retained,
    onAccessError(error,item){
      if(!accessError(error)||(!previews?.photo(item)&&!previous.some(row=>row&&same(row,refOf(item)))))return;
      start?.finish();
      const affected=row=>row&&same(refOf(row),refOf(item));
      slots=slots.map(row=>affected(row)?{...refOf(row),unavailable:true}:row);
      library=library.filter(row=>!affected(row));
      releasePreview();previews=previewSource();drawSelection();refreshState();status(campaignError(error,labels,true));
    }});
}
function sessionKey(){return storagePrefix+id;}
function visibleSlot(item,i){return i<slotCount&&item?.enabled===true&&!item.unavailable;}
function faqCount(){return slots.filter(visibleSlot).reduce((n,item)=>n+item.faqIds.length,0);}
function state(raw=false){
  const look=appearance.design();
  if(raw){look.lead=el('headerLead').value;look.accentText=el('headerAccent').value;}
  return {id,revision,avatarId,slotCount,items:slots.map(slotOf),includeQuestions:faqCount()>0,
    design:{title:raw?el('pageTitle').value:el('pageTitle').value.trim(),description:raw?el('description').value:el('description').value.trim(),language:el('pageLanguage').value,
      look,layout:'grid',color:'#ee3388'}};
}
function canPublish(){
  return !!avatarId&&!conflict&&slots.some(visibleSlot)&&!slots.some(item=>item?.unavailable);
}
function pauseOnly(){
  return publishedRevision&&(!canPublish()||!el('pageTitle').value.trim()||!dirty&&revision===publishedRevision&&!needsFaqSave());
}
function refreshState(){
  el('creatorAvatar').disabled=!!revision;el('publishPage').hidden=!!localMode;
  el('saveState').textContent=conflict?t('concurrentEdit'):dirty?t('unsaved'):revision?(localMode?t('localSaved'):publishedRevision===revision?t('published'):t('saved')):'';
  const save=el('saveDraft');
  save.hidden=!avatarId||!dirty||!conflict&&!!pendingDesign&&!pendingDesign.failed;
  save.disabled=busy||!avatarId||!dirty;
  const incomplete=!slots.some(visibleSlot)||slots.some(item=>item?.unavailable);
  publishHint.hidden=!!localMode||!incomplete;
  if(incomplete)el('publishPage').setAttribute('aria-describedby',publishHint.id);
  else el('publishPage').removeAttribute('aria-describedby');
  el('liveState').textContent=publishedRevision?t(publishedQuestions==null?'live':publishedQuestions?'liveFaq':'livePrivate'):t(paused?'paused':'draft');
  el('liveState').classList.toggle('online',!!publishedRevision);
  el('publishPage').firstElementChild.textContent=t(pauseOnly()?'pause':'publish');
  el('publishPage').classList.toggle('primary',!pauseOnly());
  el('publishPage').disabled=busy||!publishedRevision&&!canPublish();
  el('deletePage').disabled=busy||(!id&&!early)||!revision&&!dirty&&browserRevision===null;
  el('stylePreview').disabled=el('ownerPreview').disabled=busy||!avatarId||!slots.some(visibleSlot);
}
function keepWorkingCopy(){
  try{sessionStorage.setItem(sessionKey(),JSON.stringify({...state(true),confirmed,conflict,origin:localMode||browserRevision!==null?'browser':'server',browserRevision:localMode?revision:browserRevision,activeSlot}));}
  catch{status(t('storageFull'));}
}
function hasLocalEdits(){
  return !revision || browserRevision!==null || !same(editableDraft(state(true)),confirmed);
}
function needsFaqSave(){return fileFaqChanged&&(faqCount()>0||publishedQuestions===true);}
function changed(){
  if(early){early.edited=true;dirty=true;refreshState();return;}
  if(!id||!userId)return;
  if(el('workspace').contains(el('status')))resetStatus();
  ++editVersion;
  dirty=hasLocalEdits();
  if(!dirty)conflict=false;
  // A pending write can change the baseline even after the user undoes an edit.
  if(dirty||saving)keepWorkingCopy();else sessionStorage.removeItem(sessionKey());
  setURL();refreshState();
}
let designTimer, pendingDesign;
function designStatus(message){
  el('designState').textContent=message;
  if(el('ownerPreviewDialog').open&&el('textColorTools').hidden)el('textColorStatus').textContent=message;
}
function designChanged(){
  changed();
  if(!dirty&&!saving){
    clearTimeout(designTimer);pendingDesign=null;designStatus('');
    return;
  }
  if(!id||!avatarId||localMode||browserRevision!==null||conflict)return;
  pendingDesign={id,generation};
  refreshState();
  designStatus(look('designSaving'));
  clearTimeout(designTimer);designTimer=setTimeout(flushDesign,300);
}
async function flushDesign(){
  clearTimeout(designTimer);
  const edit=pendingDesign;
  if(!edit||conflict||edit.id!==id||edit.generation!==generation)return;
  try{
    await persist();
    if(edit===pendingDesign&&edit.generation===generation){
      pendingDesign=null;designStatus(look('designSaved'));refreshState();
    }
  }catch(error){
    if(edit!==pendingDesign||edit.generation!==generation)return;
    edit.failed=true;refreshState();
    designStatus(look(error.code==='functions/aborted'?'designConflict':'designWaiting'));
    status(campaignError(error,labels,true));
  }
}
document.addEventListener('visibilitychange',()=>{if(document.hidden&&pendingDesign)void flushDesign();});
window.addEventListener('owner-inactive',()=>{if(pendingDesign)void flushDesign();});
window.addEventListener('online',()=>{if(pendingDesign)void flushDesign();});
function lock(value){
  busy=value;el('workspace').inert=value;refreshState();
}
function resetStatus(){
  status('');
  el('pageTitle').removeAttribute('aria-invalid');
  el('pageTitle').removeAttribute('aria-describedby');
  el('reloadWorkspace').before(el('status'));
}
async function guarded(work){
  if(busy)return;
  lock(true);resetStatus();
  try{return await work();}catch(error){
    status(campaignError(error,labels,true));throw error;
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
const pageOption=p=>new Option((p.title||t('untitled'))+(p.publishedRevision?' · '+t('live'):p.paused?' · '+t('paused'):''),p.id);
function drawPages(){
  const select=el('creatorPages');
  select.replaceChildren(...pages.map(pageOption));
  if(id&&!pages.some(p=>p.id===id))select.add(new Option(el('pageTitle').value||t('untitled'),id));
  select.value=id||'';
}
function setURL(){
  const url=new URL(location.href);
  url.searchParams.delete('_creatorEntry');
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
  const link=el('publicPage');
  if(publishedRevision)link.href=new URL('/promotion.html?campaign='+encodeURIComponent(id),shareOrigin);
  else link.removeAttribute('href');
  publicUrl.textContent=publishedRevision?link.href:'';
}
el('sharePage').onclick=run(async()=>{
  el('sharePage').after(el('status'));
  await navigator.clipboard.writeText(el('publicPage').href);status(t('copied'));
});
function mediaTile(item,eager){
  if(item.poster)item={...item,thumbnail:item.poster};
  const tile=node('span',shop(item.mediaType));tile.className='file-thumb file-'+item.mediaType;
  tile.setAttribute('aria-hidden','true');
  const open=early?node('button'):landingMedia(item,previews,tile,labels);
  open.className='file-preview media-list-preview';
  const previous=early?item.thumbnail:previews.photo(item)?.url;
  if(raster(previous))paintPrevious({thumbnail:previous},tile,()=>{});
  if(early)open.append(tile);
  else previews.observe(open,item,tile,undefined,{eager});
  return open;
}
function fileFaqButton(item,position){
  const button=node('button');
  button.type='button';button.className='file-faq';
  button.append(el('fileFaqIcon').content.cloneNode(true));
  button.title=labels['qa.editFile'];
  button.setAttribute('aria-label',[button.title,position,item.name].filter(Boolean).join(' · '));
  button.onclick=async()=>{
    if(button.disabled)return;
    button.disabled=true;
    const token=generation;
    let preview=item.thumbnail;
    try{
      const tile=button.closest('.file-row').querySelector('.file-thumb img,.file-thumb canvas');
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
// The normal draft and library responses already contain the file FAQs.
// Only missing or explicitly invalidated answers need a shared, versioned read.
const questionReads=new Map();
const questionKey=item=>JSON.stringify(refOf(item));
function readQuestions(item){
  const key=questionKey(item);
  if(questionReads.has(key))return questionReads.get(key);
  const request=(localMode?localMode.questions(item):
    invoke('avatarPreparedContent',{action:'list',avatarId:item.avatarId,scope:refOf(item),fileVersion:item.version})
      .then(result=>result.items.filter(q=>q.question&&q.answer).slice(0,5)))
    .then(questions=>{
      if(questionReads.get(key)!==request)return;
      for(const row of [...slots,...library])if(row&&questionKey(row)===key){
        row.questions=questions;
        if(row.faqIds)row.faqIds=row.faqIds.filter(id=>questions.some(q=>q.id===id));
      }
      for(const host of el('ownerLibrary').querySelectorAll('.file-questions')){
        if(questionKey(host.file)===key)drawQuestions(host);
      }
    }).finally(()=>{if(questionReads.get(key)===request)questionReads.delete(key);});
  questionReads.set(key,request);
  return request;
}
const faqVisible=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
    if(!isIntersecting||!target.isConnected)continue;
    faqVisible.unobserve(target);
    if(Array.isArray(target.file.questions))continue;
    readQuestions(target.file).catch(()=>{
      if(!target.isConnected||target.file.questions)return;
      const retry=node('button',t('retry'));retry.type='button';
      retry.onclick=()=>drawQuestions(target);
      target.replaceChildren(retry);
    });
  }
});
function switchFor(kind,label,on,disabled,change){
  const control=node('input');control.type='checkbox';control.className=kind+'-toggle';
  control.setAttribute('role','switch');control.setAttribute('aria-label',label);
  control.checked=on;control.disabled=disabled;
  control.onchange=()=>{change(control.checked);changed();};
  return control;
}
function drawQuestions(host){
  const item=host.file,placed=host.index!=null;
  const rows=item.questions?.filter(q=>!q.avatarScope&&q.question&&q.answer);
  host.className=rows?.length?'file-questions':'file-questions placeholder';
  host.replaceChildren();
  if(rows?.length){
    for(const entry of rows){
      const title=node('strong',entry.question);
      if(placed&&entry.id){
        const enabled=visibleSlot(item,host.index);
        title.append(switchFor('faq','FAQ · '+host.position+' · '+entry.question,
          enabled&&item.faqIds.includes(entry.id),!enabled,on=>{
            item.faqIds=on?[...item.faqIds,entry.id].sort():item.faqIds.filter(id=>id!==entry.id);
          }));
      }
      host.append(title,node('span',entry.answer));
    }
  }else{
    host.append(node('strong',labels['qa.question']),node('span',labels['qa.answer']));
    if(!rows&&!early)faqVisible.observe(host);
  }
}
window.addEventListener('storage',event=>{
  if(event.key!=='hauau.fileFaq.changed'||!event.newValue)return;
  let file;
  try{file=JSON.parse(event.newValue);}catch{return;}
  if(!userId||file?.uid!==userId||file.avatarId!==avatarId)return;
  const key=mediaKey(file);
  for(const row of [...slots,...library])if(row&&mediaKey(row)===key){
    questionReads.delete(questionKey(row));delete row.questions;
  }
  for(const host of el('ownerLibrary').querySelectorAll('.file-questions')){
    if(mediaKey(host.file)===key)drawQuestions(host);
  }
  if(slots.some(row=>row&&mediaKey(row)===key)){
    fileFaqChanged=true;++editVersion;refreshState();
  }
});
function selectSlot(index){
  activeSlot=index;
  for(const [i,row] of [...el('ownerSlots').children].entries()){
    row.classList.toggle('pick-target',i===index);
    row.querySelector('.seat-action').setAttribute('aria-pressed',String(i===index));
  }
}
function enforceLimit(){
  while(slots.length<slotCount)slots.push(null);
  while(slots.length>slotCount&&!slots.at(-1))slots.pop();
  slots.forEach((item,i)=>{if(item&&i>=slotCount)item.enabled=false;});
  activeSlot=Math.min(activeSlot,slotCount-1);
  el('slotCount').value=String(slotCount);
}
function assign(item,index,enabled){
  if(index>=slotCount||same(refOf(slots[index]),refOf(item)))return;
  slots[index]={...item,enabled,faqIds:[],caption:undefined,poster:undefined};
  const free=slots.findIndex((s,i)=>!s&&i<slotCount&&i>index);
  activeSlot=free<0?index:free;
  drawSelection();changed();
}
function moveMedia(item,from,to){
  if(to<0||to>=slots.length||from===to||busy)return;
  if(from==null){assign(item,to,false);return;}
  if(slots[from]!==item)return;
  [slots[to],slots[from]]=[slots[from],slots[to]];
  activeSlot=to<slotCount?to:from;
  enforceLimit();drawSelection();changed();
}
function bindMove(thumb,item,index){
  thumb.draggable=true;
  thumb.ondragstart=event=>{
    if(index==null)event.dataTransfer.setData('application/x-hauau-media',mediaKey(item));
    else event.dataTransfer.setData('application/x-hauau-slot',String(index));
    event.dataTransfer.effectAllowed=index==null?'copy':'move';
  };
  if(index!=null){
    thumb.setAttribute('aria-keyshortcuts','ArrowUp ArrowDown');
    thumb.onkeydown=event=>{
      if(!['ArrowUp','ArrowDown'].includes(event.key))return;
      event.preventDefault();
      const to=index+(event.key==='ArrowDown'?1:-1);
      moveMedia(item,index,to);
      el('ownerSlots').children[to]?.querySelector('.file-preview')?.focus();
    };
  }
  // Touch does not consistently generate HTML drag events. Capture only the thumbnail.
  let touch,target;
  thumb.onpointerdown=event=>{
    if(event.pointerType==='mouse'||!event.isPrimary)return;
    touch={x:event.clientX,y:event.clientY};
    thumb.setPointerCapture(event.pointerId);
  };
  thumb.onpointermove=event=>{
    if(!touch||!event.isPrimary)return;
    const {clientX:x,clientY:y}=event;
    if(!touch.moving&&Math.hypot(x-touch.x,y-touch.y)<8)return;
    touch.moving=true;
    if(y<85||y>window.innerHeight-65)window.scrollBy(0,y<85?-18:18);
    target?.classList.remove('drag-over');
    target=document.elementFromPoint(x,y)?.closest('#ownerSlots .file-row');
    target?.classList.add('drag-over');
  };
  thumb.onpointerup=thumb.onpointercancel=event=>{
    const row=target;
    row?.classList.remove('drag-over');target=touch=null;
    if(row&&event.type==='pointerup')moveMedia(item,index,Number(row.dataset.index));
  };
}
function bindDrop(row,index){
  row.ondragover=event=>{
    if(![...event.dataTransfer.types].some(type=>['application/x-hauau-slot','application/x-hauau-media'].includes(type)))return;
    event.preventDefault();row.classList.add('drag-over');
  };
  row.ondragleave=event=>{if(!row.contains(event.relatedTarget))row.classList.remove('drag-over');};
  row.ondrop=event=>{
    event.preventDefault();row.classList.remove('drag-over');
    const from=event.dataTransfer.getData('application/x-hauau-slot');
    if(from!==''&&Number.isInteger(+from)&&slots[+from])return moveMedia(slots[+from],+from,index);
    const key=event.dataTransfer.getData('application/x-hauau-media');
    const item=library.find(file=>mediaKey(file)===key);
    if(item)moveMedia(item,null,index);
  };
}
function placementFields(item,position,details){
  const label=node('label',t('caption')),input=node('input');
  label.className='file-caption';input.maxLength=120;input.value=item.caption||'';
  input.placeholder=shop(item.mediaType)+' · '+position;
  input.setAttribute('aria-label',t('caption')+' · '+position);
  input.oninput=()=>{item.caption=input.value;designChanged();};
  label.append(input);details.append(label);
  if(item.mediaType==='image')return;
  const actions=node('div'),picker=node('label',t(item.poster?'replacePoster':'poster')),file=node('input');
  actions.className='poster-edit';picker.className='look-upload';
  file.type='file';file.accept='image/*';picker.append(file);actions.append(picker);
  function apply(poster){
    item.poster=poster;designChanged();drawSelection();
  }
  file.onchange=async()=>{
    const source=file.files[0];file.value='';
    if(!source||file.disabled)return;
    file.disabled=true;
    try{
      const poster=await imageDerivative(source,true);
      if(file.isConnected&&slots.includes(item))apply(poster);
    }catch{
      if(file.isConnected){const error=node('small',look('imageError'));error.setAttribute('role','alert');actions.append(error);}
    }finally{file.disabled=false;}
  };
  if(item.poster){
    const reset=node('button',t('resetPoster'));reset.type='button';
    reset.onclick=()=>{if(confirm(t('resetPosterConfirm')))apply(undefined);};
    actions.append(reset);
  }
  details.append(actions);
}
function uploadButton(index,position){
  const button=node('button');button.type='button';button.className='upload-media';
  button.append(el('fileUploadIcon').content.cloneNode(true));
  button.title=t('uploadMedia')+' · '+position;button.setAttribute('aria-label',button.title);
  button.disabled=index>=slotCount||!avatarId;
  button.onclick=()=>{
    if(!window.hauauOwnerShell?.uploadMedia){status(t('uploadInApp'));return;}
    selectSlot(index);button.disabled=true;
    try{window.hauauOwnerShell.uploadMedia({uid:userId,avatarId});}
    finally{button.disabled=false;}
  };
  return button;
}
function drawLibrary(){
  const host=el('ownerLibrary'),placed=el('ownerSlots'),other=el('otherMedia');
  // A swap or a different limit does not invalidate already rendered artwork.
  const ready=new Map();
  for(const thumb of host.querySelectorAll('.file-preview')){
    if(thumb.file&&thumb.poster===thumb.file.poster&&thumb.querySelector('img,canvas'))ready.set(thumb.file,thumb);
  }
  previews?.clearTiles(host);faqVisible.disconnect();placed.replaceChildren();other.replaceChildren();
  const assigned=new Set(slots.filter(Boolean).map(mediaKey));
  function append(item,index){
    const parked=index>=slotCount,position=index==null?'':shop('position')+' '+(index+1);
    const row=node('div'),file=node('div'),details=node('div'),head=node('div');
    row.className='file-row';head.className='file-head';details.append(head);row.append(file,details);
    if(position){
      placed.append(row);row.dataset.index=String(index);bindDrop(row,index);
      row.classList.toggle('parked',parked);
      const choose=node('button',position);choose.type='button';choose.className='seat-action file-place';
      choose.disabled=parked;choose.onclick=()=>selectSlot(index);head.append(choose);
      if(item){
        const clear=node('button','×');clear.type='button';clear.className='clear-slot';
        clear.title=t('clearSlot')+' · '+position;clear.setAttribute('aria-label',clear.title);
        clear.onclick=()=>{
          if(!confirm(t('clearConfirm').replace('{slot}',String(index+1))))return;
          slots[index]=null;activeSlot=index;drawSelection();changed();
        };
        head.append(clear);
      }
    }else other.append(row);
    const actions=node('div');actions.className='file-controls';
    if(position)actions.append(uploadButton(index,position));
    if(item&&!item.unavailable){
      const thumb=ready.get(item)||mediaTile(item,!!position&&!parked);
      thumb.file=item;thumb.poster=item.poster;bindMove(thumb,item,index);
      const assignButton=node('button');assignButton.type='button';assignButton.className='assign file-pick file-copy';
      assignButton.append(node('strong',item.name),node('small',shop(item.mediaType)));
      assignButton.onclick=()=>assign(item,activeSlot,true);
      assignButton.draggable=true;assignButton.ondragstart=thumb.ondragstart;
      file.append(thumb,actions,assignButton);
      const questions=node('div');questions.file=item;questions.index=index;questions.position=position;
      if(position){
        actions.append(switchFor('media',position+' · '+item.name,item.enabled,parked,on=>{
          item.enabled=on;drawQuestions(questions);
        }));
        placementFields(item,position,details);
      }
      details.append(questions);drawQuestions(questions);
      head.append(fileFaqButton(item,position));
    }else{
      file.append(actions);details.append(node('small',shop(item?'unavailable':'vacant')));
    }
    if(parked)for(const control of row.querySelectorAll('button:not(.file-preview),input'))control.disabled=true;
  }
  slots.forEach(append);
  selectSlot(activeSlot);
  const extras=library.filter(item=>!assigned.has(mediaKey(item)));
  if(extras.length)other.append(node('p',t('assignFile')));
  for(const item of extras)append(item);
  if(!library.length&&!assigned.size)other.append(node('p',t('noMedia')));
  el('moreMedia').hidden=!cursor;
}
function drawSelection(){drawLibrary();refreshState();}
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
window.addEventListener('owner-media-return',async({detail})=>{
  if(!userId||detail?.uid!==userId||detail.avatarId!==avatarId||!detail.items?.length)return;
  const token=generation;
  try{
    if(slotControls){
      for(let i=0;i<detail.items.length;i+=12){
        const result=await readMedia({avatarId,uploaded:detail.items.slice(i,i+12)});
        if(token!==generation)return;
        const keys=new Set(result.items.map(mediaKey));
        library=[...result.items,...library.filter(item=>!keys.has(mediaKey(item)))];
      }
    }else{
      // Older local hosts only support paged reads. Leave the existing gallery intact.
      await loadMedia(token);
      if(token!==generation)return;
    }
    drawLibrary();
    el('otherMedia').querySelector('.assign')?.focus();
  }catch(error){if(token===generation)status(campaignError(error,labels,true));}
});

function releasePreview(){
  closedPreview=undefined;
  previewState?.colors.dispose();
  el('ownerPreviewDialog').querySelector('.creator-checkout[open]')?.close();
  for(const dialog of ['landingMedia','ownerPreviewDialog','publishDialog'])if(el(dialog).open)el(dialog).close('cancel');
  el('ownerPreviewBody').querySelectorAll('video,audio').forEach(player=>player.pause());
  el('ownerPreviewBody').replaceChildren();previewState=undefined;previewVersion=-1;
  faqVisible.disconnect();questionReads.clear();
  previews?.close();previews=undefined;
}
function blank(id=crypto.randomUUID()){
  return {id,revision:0,publishedRevision:0,avatarId:avatars[0]?.avatarId||'',items:[null,null,null,null],
    includeQuestions:false,design:{title:'',description:'',language:locale,look:{scene:'coast'}}};
}
function readLocal(key){try{return JSON.parse(sessionStorage.getItem(storagePrefix+key)||'null');}catch{return null;}}
// The new API supplies explicit choices. Only older responses use one release flag.
function withControls(draft,known=[]){
  const count=Number.isInteger(draft.slotCount)&&draft.slotCount>=1&&draft.slotCount<=4?draft.slotCount:draft.items.length;
  return {...draft,slotCount:count,items:draft.items.map((row,i)=>{
    if(!row)return null;
    const questions=row.questions??known.find(item=>item&&same(refOf(item),refOf(row)))?.questions;
    const ids=row.faqIds??(draft.includeQuestions?(questions||[]).filter(q=>!q.avatarScope&&q.id).map(q=>q.id):[]);
    return {...row,enabled:i<count&&row.enabled!==false,faqIds:[...ids].sort()};
  })};
}
function restoreSlot(item,candidates){
  if(!item)return null;
  const media=candidates.find(row=>row&&same(refOf(item),refOf(row)));
  return media?{...media,...slotOf(item),caption:item.caption,poster:item.poster}:
    {...item,name:item.name||item.documentId,unavailable:true};
}
function readPublication(remote){
  publishedRevision=remote.publishedRevision||0;
  paused=remote.paused===true;
  publishedQuestions=remote.publishedQuestions??(publishedRevision===remote.revision?remote.includeQuestions:null);
}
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
async function openDraft(key,{discard=false,view,initialRead,entry}={}){
  const token=++generation;
  if(!entry&&!workspaceLists.avatarsReady){
    await nextChoices(workspaceLists,true);
    if(token!==generation||auth.currentUser?.uid!==userId)return;
  }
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
      if(token!==generation||auth.currentUser?.uid!==userId)return;
      if(accessError(error))forgetLocalAccess(key);
      // Only a missing draft on entry permits reselection. A failed media
      // read or a denied grant must never switch the editor to another page.
      if(entry&&error.code==='functions/not-found'){
        start?.finish();forgetPreviewReturn(storagePrefix+key);
        pages=pages.filter(page=>page.id!==key);
        entry.removed.add(key);
        return 'missing';
      }
      throw error;
    }
  }
  else remote=blank(key||undefined);
  if(token!==generation)return;
  remote=withControls(remote);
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
  const source=restored?withControls(restored,remote.items):remote;
  const chosen=source.avatarId||avatars[0]?.avatarId||'';
  // Only wait for a later avatar page if it supplies this draft's selection.
  if(chosen&&workspaceLists.avatarNext&&!avatars.some(a=>a.avatarId===chosen)){
    await findAvatar(workspaceLists,chosen,token);
    if(token!==generation||auth.currentUser?.uid!==userId)return;
  }
  let found=[],next=null;
  const knownSlot=item=>!localMode&&!importing&&remote.items.find(row=>row&&mediaKey(row)===mediaKey(item)&&row.version===item.version&&(row.name||row.unavailable));
  const wanted=(localMode||importing||restored)?source.items.filter(item=>item&&!knownSlot(item)).map(mediaKey):[];
  // A confirmed draft includes its placed files. Extra library entries are
  // needed only on returning to the editor, unless a local edit references one.
  if(lookup?.previewOnly&&!wanted.length)lookup.libraryDeferred=true;
  else if(chosen&&(lookup?.previewOnly||avatars.some(a=>a.avatarId===chosen))){
    do{
      const firstPage=!next&&lookup?.avatar===chosen&&lookup.media;
      const result=await(firstPage||readMedia({avatarId:chosen,cursor:next}));
      if(token!==generation)return;
      found.push(...result.items);next=result.next;
    }while(next&&(!found.length||wanted.some(key=>!found.some(row=>mediaKey(row)===key))));
  }
  const saved=start?.creatorStart;
  const previous=saved&&view?.id===remote.id&&saved.revision===remote.revision&&!restoredConflict?saved:null;
  const retained=previous?.editor?[...previous.editor.slots,...previous.editor.extras].filter(Boolean):previous?.items;
  releasePreview();previews=previewSource(retained);
  id=remote.id;revision=importing?0:remote.revision;browserRevision=importing?remote.revision:null;
  readPublication(remote);avatarId=chosen;
  fileFaqChanged=remote.fileFaqChanged===true;
  library=found;cursor=next;
  slots=source.items.map(item=>restoreSlot(item,localMode||importing?found:[...remote.items,...found]));
  slotCount=source.slotCount;
  activeSlot=Math.max(0,view?.activeSlot??restored?.activeSlot??0);
  enforceLimit();
  // The saved page fixes its avatar. Other choices are needed only on a switch.
  if(lookup?.previewOnly&&view.serverAvatar===avatarId&&view.avatarLabel){
    el('creatorAvatar').replaceChildren(new Option(view.avatarLabel,avatarId));
  }
  el('creatorAvatar').value=avatarId;
  el('pageTitle').value=source.design.title;el('description').value=source.design.description||'';
  el('pageLanguage').value=source.design.language||'de';
  appearance.setSampleLanguage(el('pageLanguage').value);
  appearance.restore(source.design.look,restored?.pending);
  confirmed=serverBase;dirty=importing||!!restored&&hasLocalEdits();conflict=dirty&&restoredConflict;++editVersion;
  if(!conflict&&view?.revision===revision)closedPreview=view.closedPreview;
  drawPages();drawSelection();drawPublic();setURL();showStep(!!view?.style);
  if(restored&&!dirty)sessionStorage.removeItem(sessionKey());
  else if(restored&&local.revision!==revision)keepWorkingCopy();
  checkRevisionHint();
  if(local&&!restored&&!discard)status(t('newerDraft'));
  return true;
}
let workspaceLists;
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
  if(revision){el('creatorAvatar').value=avatarId;return;}
  const chosen=el('creatorAvatar').value;
  if(slots.some(Boolean)&&!confirm(t('switchAvatar'))){el('creatorAvatar').value=avatarId;return;}
  const token=++generation,oldId=avatarId,oldLibrary=library,oldCursor=cursor;
  avatarId=chosen;library=[];cursor=null;
  try{await loadMedia(token);}
  catch(error){avatarId=oldId;library=oldLibrary;cursor=oldCursor;el('creatorAvatar').value=oldId;throw error;}
  if(token!==generation)return;
  releasePreview();previews=previewSource();slots=Array(slotCount).fill(null);activeSlot=0;drawSelection();changed();
});
el('slotCount').onchange=()=>{
  slotCount=Number(el('slotCount').value);
  enforceLimit();drawSelection();changed();
};
el('description').addEventListener('input',designChanged);
el('pageLanguage').addEventListener('input',()=>{
  appearance.setSampleLanguage(el('pageLanguage').value);designChanged();
});
el('pageTitle').addEventListener('input',changed);

let saving;
function applyLatest(remote){
  if(remote.revision<revision)return;
  remote=withControls(remote);
  if(remote.fileFaqChanged===true){
    fileFaqChanged=true;
    for(const row of [...slots,...library]){
      const updated=row&&remote.items.find(i=>i&&same(refOf(i),refOf(row)));
      if(updated){questionReads.delete(questionKey(row));row.questions=updated.questions;}
    }
    for(const host of el('ownerLibrary').querySelectorAll('.file-questions'))drawQuestions(host);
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
    const candidates=[...remote.items,...slots,...library].filter(Boolean);
    const resolved=next.items.map(ref=>restoreSlot(ref,candidates));
    const unavailable=remote.items.filter(row=>row?.unavailable);
    if(!same(resolved,slots)||unavailable.length||slotCount!==next.slotCount){
      if(unavailable.length){
        library=library.filter(row=>!unavailable.some(item=>same(refOf(item),refOf(row))));
        releasePreview();previews=previewSource();
      }
      slots=resolved;slotCount=next.slotCount;
      enforceLimit();drawLibrary();
    }
    confirmed=theirs;revision=remote.revision;++editVersion;
    dirty=!same(next,theirs);conflict=dirty&&(conflict||merged.conflict);
    if(conflict||!dirty){
      clearTimeout(designTimer);pendingDesign=null;el('designState').textContent='';
    }
    if(dirty)keepWorkingCopy();else sessionStorage.removeItem(sessionKey());
  }
  readPublication(remote);
  pages=[{id,revision,publishedRevision,paused,avatarId,title:remote.design.title},...pages.filter(p=>p.id!==id)];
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
  resetStatus();
  ++generation;++editVersion;
  clearTimeout(designTimer);pendingDesign=null;
  releasePreview();forgetLocalAccess(id);
  el('workspace').hidden=true;el('reloadWorkspace').hidden=false;
  pages=pages.filter(page=>page.id!==id);
  confirmed=null;id=null;dirty=conflict=false;avatarId='';revision=publishedRevision=0;slots=[];library=[];
  for(const key of ['ownerSlots','otherMedia','landingMediaBody'])el(key).replaceChildren();
  for(const key of ['pageTitle','description'])el(key).value='';
  appearance.restore({});drawPages();drawPublic();refreshState();setURL();status(campaignError(error,labels,true));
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
  }catch(error){if(token===generation)status(campaignError(error,labels,true));}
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
    if(!slotControls)throw Error(t('serverUpdate'));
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
    const summary={id,revision,avatarId,title:input.design.title,publishedRevision,paused};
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
function publicationChoice(){
  const dialog=el('publishDialog'),action=el('publicationAction'),count=faqCount();
  action.value=pauseOnly()?'pause':'publish';
  action.hidden=!publishedRevision||!!pauseOnly();
  el('publicationTitle').textContent=el('pageTitle').value.trim()||t('untitled');
  const update=()=>{
    const pause=action.value==='pause';
    el('publicationText').textContent=t(pause?'pauseConfirm':'publishConfirm');
    el('publishFaq').hidden=pause;
    el('publicationFaqHelp').textContent=count?t('faqPublication').replace('{count}',String(count)):t('questionsOff');
    el('confirmPublish').textContent=t(action.value);
  };
  action.onchange=update;update();
  return new Promise(resolve=>{
    dialog.querySelector('form').onsubmit=event=>{
      event.preventDefault();
      dialog.close();
      resolve(event.submitter?.value==='confirm'?{action:action.value,share:count>0}:null);
    };
    dialog.onclose=()=>{if(!dialog.open)resolve(null);};
    dialog.showModal();
  });
}
async function withdraw(remove){
  const token=generation,key=id,before=revision,live=publishedRevision;
  clearTimeout(designTimer);
  if(saving)await saving;
  if(token!==generation||id!==key||before!==revision||live!==publishedRevision)throw Error(t('newerDraft'));
  if(revision&&!localMode){
    if(!mediaDetails)throw Error(t('serverUpdate'));
    let result;
    try{result=await writeDraft(remove?'deleteCreator':'pauseCreator',{id,revision,publishedRevision},token);}
    catch(error){
      if(error.code==='functions/aborted'&&token===generation)await readLatest();
      throw error;
    }
    if(token!==generation||key!==id)return;
    revision=result.revision;publishedRevision=0;publishedQuestions=null;
    announceRevision();
  }
  if(!remove){
    paused=true;
    const page=pages.find(row=>row.id===id);
    if(page)Object.assign(page,{revision,publishedRevision,paused});
    if(dirty)keepWorkingCopy();
    drawPages();drawPublic();refreshState();
    return;
  }
  tabDrafts?.remove(key);forgetLocalAccess(key);releasePreview();
  workspaceLists?.removed.add(key);
  pages=pages.filter(page=>page.id!==key);
  id=null;revision=0;confirmed=null;dirty=conflict=false;
  el('workspace').hidden=true;setURL();
  try{
    while(!pages.length&&workspaceLists.pageNext){
      await nextChoices(workspaceLists,false);
      if(token!==generation||auth.currentUser?.uid!==userId)return;
    }
    if(await openDraft(pages[0]?.id)){
      el('workspace').hidden=false;el('workspace').scrollIntoView();status(t('deleted'));
    }
  }catch(error){el('reloadWorkspace').hidden=false;throw error;}
}
el('deletePage').onclick=run(async()=>{
  if(!confirm(t('deleteConfirm').replace('{title}',()=>el('pageTitle').value.trim()||t('untitled'))))return;
  try{await withdraw(true);}
  catch(error){
    if(pendingDesign&&!pendingDesign.failed)void flushDesign();
    el('workspace').before(el('status'));el('status').scrollIntoView({block:'center'});throw error;
  }
});
async function publish(){
  const initial=editVersion,token=generation,live=publishedRevision;
  const choice=await publicationChoice();
  if(!choice)return;
  if(initial!==editVersion||token!==generation||live!==publishedRevision)throw Error(t('newerDraft'));
  if(choice.action==='pause')return withdraw(false);
  if(!canPublish())throw Error(t('fillSlots'));
  if(!slotControls)throw Error(t('serverUpdate'));
  try{appearance.requireReady();}catch(error){showStep(true);throw error;}
  const approvedVersion=editVersion;
  const progress=node('progress');
  progress.setAttribute('aria-labelledby','publishPage');
  el('publishPage').append(progress);
  const saved=await persist();
  // Saving may have merged a newer draft, including a different FAQ release, from another tab.
  if(token!==generation||approvedVersion!==editVersion||saved!==revision)throw Error(t('newerDraft'));
  let result;
  try{result=await writeDraft('publishCreator',{id,revision:saved},token);}
  catch(error){
    if(error.code==='functions/aborted'&&token===generation)await readLatest();
    throw error;
  }
  if(token!==generation||revision!==saved)return;
  publishedRevision=Math.max(publishedRevision,result.publishedRevision);
  paused=false;publishedQuestions=choice.share;
  const summary=pages.find(p=>p.id===id);if(summary)Object.assign(summary,{revision,publishedRevision,paused});
  drawPublic();drawPages();refreshState();announceRevision();
  if(publishedRevision!==revision){el('saveState').after(el('status'));status(t('newerDraft'));}
  el('publicActions').scrollIntoView({block:'nearest'});
}
el('publishPage').onclick=async()=>{
  if(busy)return;
  const title=el('pageTitle');
  if(!title.value.trim()&&!pauseOnly()){
    showStep(true);
    title.closest('.creator-toolbar').after(el('status'));
    status(t('needTitle'));
    title.setAttribute('aria-invalid','true');title.setAttribute('aria-describedby','status');
    title.focus({preventScroll:true});title.scrollIntoView({block:'center'});
    return;
  }
  const token=generation;
  try{await guarded(publish);}
  catch(error){
    if(token!==generation||el('workspace').hidden)return;
    if(error.message?.includes('Musikrechte')){
      status(t('checkRights')+'\n'+[labels['avatars.title'],labels['gallery.title'],labels['music.title']].join(' → '));
    }
    el('saveState').before(el('status'));
    el('status').scrollIntoView({block:'center'});
  }finally{
    el('publishPage').querySelector('progress')?.remove();
    if(token===generation&&pendingDesign&&!pendingDesign.failed)void flushDesign();
  }
};

function displayDesign(draft){
  const look=draft.look||{},stock=key=>original['campaignShop.'+key];
  return {...draft,description:draft.description||master.description||stock('creatorLine'),
    look:{...look,lead:look.lead||master.lead||stock('defaultLead'),accentText:look.accentText||master.accentText||stock('defaultAccent')}};
}
// A closed preview must stay closed on reload. Retain only the selection,
// tied to the same draft revision and the same versioned placements.
function previewChoice(items,{active,selected}){
  return {revision,active,selected,keys:items.map((item,i)=>placementKey(item,i+1))};
}
function restoredChoice(items,saved){
  if(saved?.revision!==revision||saved.keys?.length!==items.length||
      !items.every((item,i)=>placementKey(item,i+1)===saved.keys[i]))return;
  return {active:saved.active,selected:saved.selected};
}
async function preview(back={},warm){
  if(!confirmed||el('workspace').hidden)return;
  if(previewState&&previewVersion===editVersion){showPreview();return;}
  const snapshot=state(),design=displayDesign({...snapshot.design,look:appearance.design(true)});
  const token=generation;
  let version=editVersion;
  const active=slots.filter(visibleSlot);
  if(!active.length)return;
  const missing=active.filter(item=>item.faqIds.length&&!Array.isArray(item.questions));
  if(missing.length){
    await Promise.all(missing.map(readQuestions));
    if(version!==editVersion||token!==generation)return;
  }
  const media=active.map(row=>({...row,thumbnail:row.poster||row.thumbnail,
    questions:(row.questions||[]).filter(q=>!q.avatarScope&&row.faqIds.includes(q.id))}));
  const previous=warm?.creatorStart?.earlyPreview||warm?.creatorStart;
  const handoff=warm?.isConnected&&previous.revision===revision&&previous.items?.length===media.length&&previous.items.every((i,n)=>
    (!i&&!media[n])||(i&&media[n]&&mediaKey(i)===mediaKey(media[n])&&i.version===media[n].version))?previous:null;
  if(warm?.dismissed)return;
  const view=handoff?.view??(back.active==null?previewState?.(active,media)??restoredChoice(media,closedPreview)??back:back);
  const pictures=[];
  const language=landingLanguage(original,{preview:true,defaultLanguage:view.locale||design.language,initialLabels:handoff?.messages});
  const messages=language.labels;
  const checkout=chosen=>openPreviewCheckout({
    scope:sessionKey(),items:chosen,locale:messages.locale||design.language,signedIn:!!userId,edition,basket,
    creatorTitle:messages['campaignShop.checkoutTitle']||shop('checkoutTitle')
  });
  const basket=campaignCart({labels:messages,selected:new Set(view.selected),checkout});
  const edition=renderEdition(design,media,{preview:true,pageKind:'creator',creatorName:media.find(i=>i?.publicName)?.publicName,language,labels:messages,places:media.length,initialSlot:view.active,
    sampleInterview:false,answerAudio:(item,entry)=>invoke('avatarPreparedContent',{avatarId:item.avatarId,action:'audio',
      scope:refOf(item),fileVersion:item.version,answerId:entry.id}),
    actions:({card,sleeve,body,item,index,paintArtwork,tab})=>{
      const cover=landingMedia(item,previews,sleeve,messages);card.append(cover);
      const tile=el('ownerSlots').children[slots.indexOf(active[index])]?.querySelector('.file-thumb img');
      if(handoff){
        const image=paintPrevious(handoff.items[index],sleeve,paintArtwork);
        if(image)pictures.push(image);
      }
      else if(tile?.naturalWidth){
        const image=tile.cloneNode(false);sleeve.replaceChildren(image);paintArtwork(image);
      }else paintPrevious({thumbnail:previews.photo(item)?.url},sleeve,paintArtwork);
      previews.observe(tab,item,sleeve,paintArtwork);previews.observeDisplay(cover,item,sleeve);
      if(Number.isSafeInteger(item.cents)&&item.currency)basket.action({body,item,index,tab});
    }
  });
  if(handoff){
    // Decode just the already visible, local images. Keep accepting input in
    // the first frame and take the final selection immediately before swapping.
    await Promise.allSettled(pictures.map(image=>image.decode()));
    if(!warm.isConnected||token!==generation||version!==editVersion)return;
    if(warm.creatorStart.editor&&warm.creatorStart.earlyPreview!==handoff)return;
    warm.capture?.();
    basket.selected.clear();
    for(const key of view.selected)basket.selected.add(key);
    basket.draw();
  }
  basket.mount(edition,view.cartExpanded);
  previewState?.colors.dispose();
  el('ownerPreviewBody').replaceChildren(edition);
  const dialog=el('ownerPreviewDialog'),tabs=[...edition.querySelectorAll('.shop-tab')];
  previewVersion=editVersion;
  const colors=previewTextColors({edition,look:design.look,labels,steps:view.colorSteps,
    current:()=>version===editVersion&&token===generation&&!conflict,
    apply(portrait,landscape){
      appearance.setTextColors(portrait,landscape);
      design.look.textColors=portrait;
      design.look.landscapeTextColors=landscape;
      version=previewVersion=editVersion;
      return el('designState').textContent||(dirty?t('unsaved'):'');
    }});
  // Keep the playhead, never the signed recording URL. Only a new click requests audio.
  const answers=[...edition.querySelectorAll('.shop-answer')];
  const recordings=media.flatMap(item=>item?.questions.map(q=>q.audio&&q.id?JSON.stringify([refOf(item),q.id,q.revision]):null)||[]);
  const positions=answers.map((answer,i)=>{
    const saved=view.positions?.[i];
    if(view.answers?.[i]!=null)answer.open=view.answers[i];
    if(!recordings[i]||saved?.key!==recordings[i]||!(saved.time>0))return;
    answer.addEventListener('loadedmetadata',event=>{
      if(event.target.tagName==='AUDIO'&&saved.time<event.target.duration)event.target.currentTime=saved.time;
    },{capture:true,once:true});
    return saved;
  });
  previewState=(next=active,items=media)=>{
    // Follow the placement object when sorting, even if the same file occurs twice.
    // After a remote edit only an unchanged position and file version can match.
    const previous=next.map((row,i)=>{
      const old=active.indexOf(row);
      if(old>=0)return old;
      return !next.includes(active[i])&&same(refOf(row),refOf(active[i]))?i:-1;
    });
    const selected=next.flatMap((row,i)=>{
      const old=previous[i];
      return old>=0&&basket.selected.has(placementKey(row,old+1))?[placementKey(row,i+1)]:[];
    });
    const answerIndex=items.flatMap((row,i)=>row.questions.map(q=>{
      const old=previous[i],index=media[old]?.questions.findIndex(a=>a.id===q.id&&a.revision===q.revision);
      return index>=0?media.slice(0,old).reduce((sum,m)=>sum+m.questions.length,index):-1;
    }));
    const times=answers.map((answer,i)=>{
      const player=answer.querySelector('audio');
      if(!player)return positions[i];
      if(recordings[i]&&!player.ended&&player.currentTime>0)return {key:recordings[i],time:player.currentTime};
    });
    const current=tabs.findIndex(tab=>tab.getAttribute('aria-pressed')==='true');
    return {revision,active:Math.max(0,previous.indexOf(current)),selected,locale:edition.lang,scrollTop:dialog.scrollTop,colorSteps:colors.steps(),
      cartExpanded:edition.querySelector('.shop-cart-toggle').getAttribute('aria-expanded')==='true',
      answers:answerIndex.map(i=>answers[i]?.open),positions:answerIndex.map(i=>times[i])};
  };
  previewState.colors=colors;
  previewState.remember=()=>rememberStart({project:auth.currentUser.auth.app.options.projectId,uid:userId,id,revision,design,media,edition,previews,editorLabels:labels,labels:messages});
  showPreview();tabs[view.active]?.click();
  dialog.scrollTop=view.scrollTop||0;
  if(handoff)warm.finish();
  if(history.state?.creatorCheckout&&basket.chosenItems().length)checkout(basket.chosenItems());
  language.mount(edition,()=>{
    edition.refreshLanguage();basket.draw();
    el('landingMedia').lang=edition.lang;el('landingMedia').dir=edition.dir;
    el('landingMediaClose').textContent=messages['campaignShop.close'];
  });
  if(handoff?.request){
    const {selector,index}=handoff.request;
    edition.querySelectorAll(selector)[index]?.click();
  }
}
function showPreview(){
  window.frameElement?.setAttribute('data-creator-preview','');
  el('ownerPreviewDialog').showModal();
}
el('stylePreview').onclick=el('ownerPreview').onclick=run(preview);
function pauseInterviews(){el('ownerPreviewBody').querySelectorAll('audio,video').forEach(player=>player.pause());}
el('ownerPreviewDialog').addEventListener('close',()=>{
  // A queued close can arrive after reopening and starting another recording.
  if(el('ownerPreviewDialog').open)return;
  window.frameElement?.removeAttribute('data-creator-preview');
  previewState?.colors.end();
  pauseInterviews();if(id)forgetPreviewReturn(sessionKey());
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)pauseInterviews();});
// Retain the current editor separately from an open preview. Only display data
// and small, already available images can cross the same-tab reload.
function rememberEditor(){
  let budget=1500000;
  function file(item,tile){
    if(!item)return null;
    const photo=previews.photo(item);
    const image=item.poster||photo?.url||item.thumbnail;
    const visible=raster(image)?image:reloadImage(tile,320);
    const keep=raster(visible)&&visible.length<=budget;
    if(keep)budget-=visible.length;
    const {name,unavailable,publicName,cents,currency,creditPriceEurCents,bundleOnly,explicitContent}=item;
    return {...slotOf(item),name,unavailable,publicName,cents,currency,creditPriceEurCents,bundleOnly,explicitContent,
      thumbnail:keep?visible:undefined,photoVersion:keep&&visible===photo?.url?photo.version:undefined,
      questions:item.questions?.map(({id,question,answer,avatarScope,audio})=>({id,question,answer,avatarScope,audio:audio===true}))};
  }
  const placed=[...el('ownerSlots').children];
  const editor={
    locale,labels:Object.fromEntries(Object.entries(labels).filter(([key])=>/^(creatorLanding|campaignShop|campaignLook|qa|buttons|navigation)\./.test(key))),
    page:el('creatorPages').selectedOptions[0]?.text,avatar:el('creatorAvatar').selectedOptions[0]?.text,avatarId,
    design:state(true).design,slotCount,publishedRevision,paused,publishedQuestions,fileFaqChanged,dirty,
    slots:slots.map((item,i)=>file(item,placed[i]?.querySelector('.file-thumb :is(img,canvas)'))),
    extras:[...el('otherMedia').querySelectorAll('.file-preview')].slice(0,60).map(tile=>file(tile.file,tile.querySelector('img,canvas'))),
    more:!!cursor,placeholders:['headerLead','headerAccent','description'].map(key=>el(key).placeholder)
  };
  rememberStart({project:auth.currentUser.auth.app.options.projectId,uid:userId,id,revision,editor});
}
function paintEditorStart(){
  const {view,revision:previous}=start.creatorStart;
  const {design}=early,look=design.look;
  if(!Number.isInteger(early.slotCount)||early.slotCount<1||early.slotCount>4||
      !Array.isArray(early.slots)||early.slots.length>4||!Array.isArray(early.extras)||early.extras.length>60||
      [look.background,look.landscapeBackground,...early.slots.map(row=>row?.poster)].some(src=>src&&!raster(src))||
      look.colors&&!look.colors.every(color=>/^#[0-9a-f]{6}$/i.test(color)))throw Error();
  revision=previous;
  ({avatarId,slots,slotCount,publishedRevision,paused,publishedQuestions,fileFaqChanged,dirty}=early);
  library=early.extras;cursor=early.more;activeSlot=view.activeSlot;
  el('creatorPages').add(new Option(early.page,view.id));
  el('creatorAvatar').add(new Option(early.avatar,avatarId));
  ['headerLead','headerAccent','description'].forEach((key,i)=>el(key).placeholder=early.placeholders[i]);
  el('pageTitle').value=design.title;el('pageLanguage').value=design.language;el('description').value=design.description;
  appearance.setSampleLanguage(design.language);appearance.restore(look);
  enforceLimit();drawSelection();showStep(view.style);
  el('workspaceLoading').hidden=true;el('workspace').hidden=false;
  // Tabs, placement, captions and the title work locally. Only an authenticated
  // document may change pages, transfer files or commit a draft.
  for(const control of document.querySelectorAll('.page-actions,#workspace > .creator-toolbar,#creatorAvatar,#moreMedia,#pageLanguage,.shop-style,#saveDraft'))control.inert=true;
  el('ownerLibrary').addEventListener('click',event=>{
    if(event.target.closest('.file-faq,.upload-media,.poster-edit')){event.preventDefault();event.stopPropagation();}
  },true);
  // Open the existing local preview immediately, even before the draft read
  // has returned. Media access and saving still belong to the live editor.
  let localPreview;
  function open(){
    const items=slots.filter(visibleSlot).map(item=>({...item,
      questions:(item.questions||[]).filter(q=>!q.avatarScope&&item.faqIds.includes(q.id))}));
    if(!items.length||localPreview)return;
    const [lead,accentText,description]=early.placeholders;
    early.preview??={active:0,selected:[],locale:design.language,scrollTop:0,...restoredChoice(items,view.closedPreview)};
    start.removeAttribute('data-editor');
    const model=start.creatorStart.earlyPreview={
      revision,items,view:early.preview,messages:labels,controlMessages:labels,
      title:t('previewTitle'),close:shop('close'),flag:el('pageLanguage').selectedOptions[0]?.text,
      look:{...look,lead:look.lead||lead,accentText:look.accentText||accentText},description:design.description||description
    };
    localPreview=paintStart(start,model,()=>{
      localPreview.dispose();localPreview=null;
      view.closedPreview=previewChoice(items,early.preview);
      delete start.creatorStart.earlyPreview;delete early.preview;
      el('ownerPreviewDialog').close();start.setAttribute('data-editor','');
    });
  }
  el('stylePreview').onclick=el('ownerPreview').onclick=open;
  start.capture=()=>{
    localPreview?.capture();
    view.style=!el('style').hidden;view.scroll=window.scrollY;view.activeSlot=activeSlot;
    const field=document.activeElement;
    early.focus=field.matches('#pageTitle,.file-caption input')?
      {slot:field.closest('.file-row')?.dataset.index,from:field.selectionStart,to:field.selectionEnd}:null;
    if(early.edited){early.slots=slots;early.slotCount=slotCount;design.title=el('pageTitle').value;}
  };
  window.hauauOwnerShell?.ready(labels);
  window.scrollTo(0,view.scroll||0);
  if(early.preview)open();
  start.style.visibility='visible';
}
function resumeEditor(editor,view){
  if(!conflict)closedPreview=view.closedPreview;
  if(editor.edited){
    const files=[...slots,...library];
    slots=editor.slots.map(item=>restoreSlot(item,files));
    slotCount=editor.slotCount;enforceLimit();
    el('pageTitle').value=editor.design.title;
    drawSelection();changed();
  }
  selectSlot(Math.min(view.activeSlot,slotCount-1));
  showStep(view.style);window.scrollTo(0,view.scroll||0);
  if(editor.focus&&!editor.preview){
    const {slot,from,to}=editor.focus;
    const field=slot==null?el('pageTitle'):el('ownerSlots').children[Number(slot)]?.querySelector('.file-caption input');
    field?.focus({preventScroll:true});field?.setSelectionRange(from,to);
  }
}

window.addEventListener('pagehide',()=>{
  if(early)return;
  pauseInterviews();
  if(start?.isConnected)return;
  if(id&&confirmed&&userId===auth.currentUser?.uid){
    const serverAvatar=revision&&!localMode&&browserRevision===null?avatarId:null;
    const active=window.frameElement?.getAttribute('data-hauau-owner-active')!=='false';
    const open=active&&el('ownerPreviewDialog').open&&previewVersion===editVersion;
    try{
      if(!open&&previewState&&previewVersion===editVersion)closedPreview=previewChoice(slots.filter(visibleSlot),previewState());
      sessionStorage.setItem(storagePrefix+'view',JSON.stringify({id,revision,activeSlot,style:!el('style').hidden,serverAvatar,
        closedPreview:!open&&!conflict?closedPreview:undefined,
        avatarLabel:open?el('creatorAvatar').selectedOptions[0]?.text:undefined,scroll:scrollY,preview:open?previewState():undefined}));
      if(active&&!conflict&&!busy){
        if(open)previewState.remember();
        else if(!el('workspace').hidden)rememberEditor();
      }
    }catch{/* A cold reload still restores the working copy. */}
  }
});

async function list(action,after=null,firstOnly=false){
  const rows=[];let defaults,mediaDetails,slotControls;
  do{
    const part=await call(action,after?{after}:{});
    rows.push(...part.items);defaults??=part.master;mediaDetails??=part.mediaDetails;slotControls??=part.slotControls;after=part.next;
  }while(after&&(!firstOnly||!rows.length));
  return {rows,defaults,mediaDetails,slotControls,next:after};
}
function showAvatars(rows){
  avatars=rows;
  el('creatorAvatar').replaceChildren(...avatars.map(a=>new Option(a.owner,a.avatarId)));
  el('creatorAvatar').value=avatarId;
}
// Share a page read between a just-opened select and a draft switch. Append
// choices without replacing a native select's highlight or its pending value.
function nextChoices(entry,avatar){
  const pending=avatar?'avatarRead':'pageRead';
  return entry[pending]??=list(avatar?'myAvatars':'creatorPages',avatar?entry.avatarNext:entry.pageNext,true).then(part=>{
    if(entry!==workspaceLists||auth.currentUser?.uid!==userId)return;
    if(avatar){
      entry.avatarNext=part.next;
      if(!entry.avatarsReady){entry.avatarsReady=true;showAvatars(part.rows);return;}
      for(const row of part.rows)if(!avatars.some(a=>a.avatarId===row.avatarId)){
        avatars.push(row);el('creatorAvatar').add(new Option(row.owner,row.avatarId));
      }
    }else{
      entry.pageNext=part.next;
      const select=el('creatorPages');
      for(const row of part.rows)if(!entry.removed.has(row.id)&&!pages.some(p=>p.id===row.id)){
        pages.push(row);
        if(row.id!==id)select.add(pageOption(row));
      }
    }
  }).finally(()=>{entry[pending]=null;});
}
function listFailure(entry,error){
  if(entry!==workspaceLists||!confirmed||auth.currentUser?.uid!==userId)return;
  if(accessError(error)&&revision&&!localMode)void readLatest().catch(()=>{});
  status(campaignError(error,labels,true));el('reloadWorkspace').hidden=false;
}
async function findAvatar(entry,chosen,token){
  while(token===generation&&auth.currentUser?.uid===userId&&(!entry.avatarsReady||entry.avatarNext)&&
      !avatars.some(a=>a.avatarId===chosen))await nextChoices(entry,true);
}
for(const name of ['creatorPages','creatorAvatar']){
  const select=el(name),avatar=name==='creatorAvatar';
  const load=async()=>{
    const entry=workspaceLists;
    if(!entry||entry[avatar?'avatarRead':'pageRead'])return;
    try{
      while(confirmed&&entry===workspaceLists&&auth.currentUser?.uid===userId&&!busy&&!select.disabled&&
          (avatar?entry.avatarNext:entry.pageNext))await nextChoices(entry,avatar);
    }catch(error){listFailure(entry,error);}
  };
  for(const event of ['pointerdown','focus','keydown','click'])select.addEventListener(event,load);
}
async function loadWorkspace(discard=false){
  const token=++generation;
  const entry=workspaceLists={removed:new Set()};
  let loadFailed=false;
  confirmed=null;
  el('reloadWorkspace').hidden=true;
  el('workspaceLoading').hidden=!!start?.isConnected;
  try{
    el('localNotice').hidden=true;
    let mine;localMode=null;tabDrafts=null;
    const localhost=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
    if(localhost&&sessionStorage.getItem(storagePrefix+'local-pages')){
      const {creatorLocalPreview}=await import('./creator-local-preview.js?faq=4');tabDrafts=creatorLocalPreview(userId,storagePrefix);
    }
    const requested=new URLSearchParams(location.search).get('page');
    const previousView=!discard&&requested&&readLocal('view');
    let view=previousView?.id===requested?previousView:null;
    // Only the ids are reused. Each response checks the current account and media on the server.
    let previewOnly=!!(view?.preview&&view.serverAvatar&&!tabDrafts);
    const initialRead=view?.serverAvatar?beginDraftRead(requested,previewOnly?null:view.serverAvatar):null;
    if(initialRead)initialRead.previewOnly=previewOnly;
    if(start?.isConnected&&initialRead)initialRead.draft.then(remote=>{
      const cached=start.creatorStart;
      if(!cached)return;
      if(remote.revision!==cached.revision||remote.items.some(item=>item?.unavailable&&
          (cached.editor||cached.items.some(row=>row&&mediaKey(row)===mediaKey(item)))))start.finish();
    },error=>{if(accessError(error))start.finish();});
    // creatorPages supplies the current master copy and supported draft fields.
    // Local imports and not-yet-saved IDs must first be disambiguated
    // against all server pages. Normal entries need only the first results.
    const partial=!tabDrafts&&!(requested&&readLocal(requested)?.revision===0);
    const [pageList,avatarList]=await Promise.allSettled([list('creatorPages',null,partial),previewOnly?null:list('myAvatars',null,true)]);
    if(token!==generation)return;
    if(pageList.status==='fulfilled')mine=pageList.value;
    else{
      const error=pageList.reason;
      if(!localhost||!/^unknown action[.!]?$/i.test(error.message.trim()))throw error;
      const {creatorLocalPreview}=await import('./creator-local-preview.js?faq=4');
      if(token!==generation)return;
      tabDrafts??=creatorLocalPreview(userId,storagePrefix);localMode=tabDrafts;mine={rows:localMode.list()};
      el('localNotice').textContent=t('localOnly');el('localNotice').hidden=false;
    }
    if(avatarList.status==='rejected')throw avatarList.reason;
    pages=mine.rows;entry.pageNext=mine.next;entry.avatarNext=avatarList.value?.next;
    mediaDetails=mine.mediaDetails===true;slotControls=mine.slotControls===true;
    if(tabDrafts&&!localMode){
      const remoteIds=new Set(pages.map(page=>page.id));
      pages.push(...tabDrafts.list().filter(page=>!remoteIds.has(page.id)).map(page=>({...page,browserOnly:true})));
    }
    master=mine.defaults||{};
    entry.avatarsReady=!previewOnly;
    if(!previewOnly)showAvatars(avatarList.value.rows);
    else avatars=[];
    el('headerLead').placeholder=master.lead||shop('defaultLead');el('headerAccent').placeholder=master.accentText||shop('defaultAccent');
    el('description').placeholder=master.description||shop('creatorLine');
    if(!previewOnly&&!avatars.length&&!pages.length){el('workspace').hidden=true;status(t('noAvatars'));return;}
    let opened=await openDraft(requested||pages[0]?.id,{discard,view,initialRead,entry});
    while(opened==='missing'){
      const current=generation;
      view=null;
      if(previewOnly){
        await nextChoices(entry,true);
        if(current!==generation||auth.currentUser?.uid!==userId)return;
        previewOnly=false;
      }
      while(!pages.length&&entry.pageNext){
        await nextChoices(entry,false);
        if(current!==generation||auth.currentUser?.uid!==userId)return;
      }
      if(!avatars.length&&!pages.length){el('workspace').hidden=true;status(t('noAvatars'));return;}
      status(t('accessDenied'));
      // Retain a working copy belonging to the replacement, even when the
      // user had agreed to discard changes on the previous page.
      opened=await openDraft(pages[0]?.id,{entry});
    }
    if(!opened)return;
    el('workspace').hidden=false;
    const editor=start?.creatorStart?.editor;
    if(editor&&start.creatorStart.revision===revision&&!conflict){
      start.capture?.();
      resumeEditor(editor,start.creatorStart.view);
      if(editor.preview)await preview(editor.preview,start);
    }else if(view?.scroll)window.scrollTo(0,view.scroll);
    const back=!discard&&!editor&&!view?.preview&&previewReturn(sessionKey());
    if(back&&back.revision===revision){
      selectSlot(Math.max(0,Math.min(back.activeSlot,slotCount-1)));
      showStep(back.style);await preview(back);
    }else if(view?.preview?.revision===revision&&!conflict)await preview(view.preview,start);
    if(confirmed&&previewOnly){
      const dialog=el('ownerPreviewDialog'),current=generation;
      const load=()=>{
        if(current!==generation)return;
        const failed=error=>listFailure(entry,error);
        if(!el('creatorAvatar').selectedOptions.length)findAvatar(entry,avatarId,current).then(()=>{
          if(current===generation)el('creatorAvatar').value=avatarId;
        }).catch(failed);
        if(initialRead.libraryDeferred)loadMedia(current).then(()=>{if(current===generation)drawLibrary();}).catch(failed);
      };
      if(dialog.open)dialog.addEventListener('close',function onClose(){
        if(dialog.open)return;
        dialog.removeEventListener('close',onClose);
        load();
      });
      else load();
    }
  }catch(error){
    loadFailed=!accessError(error);
    el('reloadWorkspace').hidden=false;
    if(localMode){el('workspace').hidden=true;throw Error(t('localUnavailable'));}
    throw error;
  }finally{
    el('workspaceLoading').hidden=true;
    if(start?.isConnected)start.finish({loadFailed});
  }
}
el('reloadWorkspace').onclick=run(async()=>{
  if(dirty&&!confirm(t('leaveConfirm')))return;
  const previous=new URLSearchParams(location.search).get('page');
  await loadWorkspace(true);if(confirmed&&id===previous)sessionStorage.removeItem(sessionKey());
});
const auth=early?null:getAuth();
if(early)paintEditorStart();
else onAuthStateChanged(auth,async user=>{
  if(user!==auth.currentUser)return;
  el('workspace').hidden=true;
  if(!user||userId&&user.uid!==userId){
    start?.finish();
    draftChannel?.close();draftChannel=null;confirmed=null;
    ++generation;clearTimeout(designTimer);pendingDesign=null;releasePreview();
    if(document.documentElement.classList.contains('owner-embedded')){
      if(userId) location.replace('about:blank');
      return;
    }
    location.replace(user?location.pathname:'/');return;
  }
  const projectId=user.auth.app.options.projectId;
  if(start?.isConnected){
    const owner=JSON.parse(start.creatorStart.login);
    if(owner.uid!==user.uid||owner.project!==projectId)start.finish();
  }
  window.hauauOwnerShell.ready(labels);
  userId=user.uid;storagePrefix='hauau.creatorDraft.'+projectId+'.'+user.uid+'.';
  if(!draftChannel&&typeof BroadcastChannel==='function'){
    draftChannel=new BroadcastChannel(storagePrefix+'revisions');
    draftChannel.onmessage=event=>void receiveRevision(event.data);
  }
  shareOrigin=['localhost','127.0.0.1','[::1]'].includes(location.hostname)?'https://'+projectId+'.web.app':location.origin;
  try{await loadWorkspace();}catch(error){if(auth.currentUser===user)status(campaignError(error,labels,true));}
});
}

// The parent imports this module solely to mount the validated early frame.
if(window.frameElement?.hasAttribute('data-hauau-owner-tool'))await mountCreatorEditor(window);
