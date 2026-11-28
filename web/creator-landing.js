import {call,el,invoke,login,node,status} from './promotion-client.js';
import {curationLabels} from './campaign-media-view.js';
import {lookEditor} from './campaign-look-editor.js';
import {fillLandingLanguages,landingLanguage,supportedLandingLocale} from './campaign-language.js';
import {renderEdition} from './campaign-templates.js';
import {campaignCart} from './campaign-cart.js';
import {openPreviewCheckout,previewReturn,forgetPreviewReturn} from './campaign-checkout-preview.js';
import {bindLandingMedia,campaignPreviews,landingMedia} from './campaign-storefront.js';
import {creatorAdvertising} from './creator-advertising.js';

const locale=supportedLandingLocale(new URLSearchParams(location.search).get('lang'))||navigator.languages.map(supportedLandingLocale).find(Boolean)||'de';
document.documentElement.lang=['de','en','fr'].includes(locale)?locale:'de';
const editorMessages=await curationLabels();
const original=document.documentElement.lang==='de'?editorMessages:await fetch('assets/assets/lang/de.json').then(r=>r.json());
const labels={...original,...editorMessages};
const t=key=>labels['creatorLanding.'+key],shop=key=>labels['campaignShop.'+key],look=key=>labels['campaignLook.'+key];
document.title=t('heading')+' · Hauau';
fillLandingLanguages(el('pageLanguage'));
for(const [attribute,source] of [['creator',t],['look',look],['shop',shop]]){
  for(const target of document.querySelectorAll('[data-'+attribute+']'))target.textContent=source(target.dataset[attribute]);
}
for(const close of document.querySelectorAll('[data-close]'))close.onclick=()=>close.closest('dialog').close();
bindLandingMedia();
const appearance=lookEditor({changed:changed,label:look});
const refOf=item=>item&&({avatarId:item.avatarId,mediaType:item.mediaType,documentId:item.documentId,mediaId:item.mediaId,version:item.version});
const mediaKey=item=>JSON.stringify([item.avatarId,item.mediaType,item.documentId]);
let userId,storagePrefix,shareOrigin,generation=0,busy=false,editVersion=0,dirty=false,activeSlot=0;
let pages=[],avatars=[],master={},id,revision=0,publishedRevision=0,avatarId='',slots=[],library=[],cursor;
let previews,renderedPreview,previewVersion=-1,adsKey,localMode,tabDrafts,browserRevision=null;
const readMedia=params=>localMode?localMode.media(params):call('creatorMedia',params);
function previewSource(){
  if(!localMode)return campaignPreviews(null,{creatorPreview:true});
  return {fetchPreview:async item=>{
    const url=item.privatePreviewUrl||item.thumbnail;if(!url)throw Error(shop('unavailable'));return {url};
  },observe(){},close(){}};
}
function sessionKey(){return storagePrefix+id;}
function state(){
  return {id,revision,avatarId,items:slots.map(refOf),includeQuestions:el('includeQuestions').checked,
    design:{title:el('pageTitle').value.trim(),description:el('description').value.trim(),language:el('pageLanguage').value,
      look:appearance.design(),layout:'grid',color:'#ee3388'}};
}
function refreshState(){
  el('creatorAvatar').disabled=!!revision;el('publishPage').hidden=!!localMode;
  el('saveState').textContent=dirty?t('unsaved'):revision?(localMode?t('localSaved'):publishedRevision===revision?t('published'):t('saved')):'';
  el('saveDraft').disabled=busy||!avatarId||(!dirty&&!!revision);
  el('publishPage').disabled=busy||!avatarId||slots.some(i=>!i||i.unavailable)||(!dirty&&!!revision&&revision===publishedRevision);
  el('ownerPreview').disabled=busy||!avatarId;
}
function changed(){
  if(!id||!userId)return;
  dirty=true;++editVersion;setURL();refreshState();
  try{sessionStorage.setItem(sessionKey(),JSON.stringify({...state(),origin:localMode||browserRevision!==null?'browser':'server',browserRevision:localMode?revision:browserRevision,pending:appearance.pending(),activeSlot}));}
  catch{status(t('storageFull'));}
}
function lock(value){
  busy=value;el('workspace').inert=value;refreshState();
}
async function guarded(work){
  if(busy)return;
  lock(true);status('');
  try{return await work();}catch(error){
    if(error.code==='functions/aborted')el('reloadWorkspace').hidden=false;
    status(error.message);throw error;
  }
  finally{lock(false);}
}
function run(work){return ()=>guarded(work).catch(()=>{});}
function showStep(style){
  el('style').hidden=!style;el('selection').hidden=style;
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
}
function drawPublic(){
  const shared=el('publicActions');shared.hidden=!publishedRevision;
  const key=publishedRevision?id+'@'+publishedRevision:null;
  if(key!==adsKey){
    el('ownerAds').replaceChildren(...(key?[creatorAdvertising({id,labels,uid:userId})]:[]));adsKey=key;
  }
  if(publishedRevision)el('publicPage').href=new URL('/promotion.html?campaign='+encodeURIComponent(id),shareOrigin);
}
el('sharePage').onclick=run(async()=>{await navigator.clipboard.writeText(el('publicPage').href);status(t('copied'));});
function drawSlots(){
  const host=el('ownerSlots');host.replaceChildren();
  slots.forEach((item,i)=>{
    const slot=node('div');slot.className='owner-slot'+(i===activeSlot?' active':'');
    const choose=node('button');choose.type='button';choose.setAttribute('aria-pressed',String(i===activeSlot));
    choose.append(node('strong',shop('position')+' '+(i+1)));
    if(item?.thumbnail){const img=node('img');img.alt='';img.src=item.thumbnail;choose.append(img);}
    choose.append(node('span',item?.name||shop('vacant')));
    if(item?.unavailable)choose.append(node('small',shop('unavailable')));
    choose.onclick=()=>{activeSlot=i;drawSlots();};
    slot.append(choose);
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
  const host=el('ownerLibrary');host.replaceChildren();
  if(!library.length)host.append(node('p',t('noMedia')));
  for(const item of library){
    const row=node('div'),glyph=node('span','▶');row.className='owner-file';
    const open=landingMedia(item,previews,glyph,labels);open.className='media-list-preview';
    const assignButton=node('button',item.name);assignButton.type='button';assignButton.className='assign';assignButton.draggable=true;
    assignButton.onclick=()=>assign(item,activeSlot);
    assignButton.ondragstart=e=>{e.dataTransfer.setData('application/x-hauau-media',mediaKey(item));e.dataTransfer.effectAllowed='copy';};
    const positions=slots.flatMap((s,i)=>s&&mediaKey(s)===mediaKey(item)?[String(i+1)]:[]);
    row.append(open,assignButton,node('small',positions.length?shop('position')+' '+positions.join(', '):shop(item.mediaType)));host.append(row);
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
async function openDraft(key,{discard=false}={}){
  const token=++generation;
  const local=key&&readLocal(key);
  const savedHere=key&&tabDrafts?.find(key),listed=key&&pages.find(page=>page.id===key);
  const importing=!!savedHere&&!localMode&&listed?.browserOnly===true;
  let remote;
  if(localMode||importing)remote=savedHere||blank(key||undefined);
  else if(key&&(listed||!local||local.revision>0))remote=await call('creatorDraft',{id:key});
  else remote=blank(key||undefined);
  if(token!==generation)return;
  const browserEntry=local?.origin==='browser'||(!local?.origin&&!!savedHere);
  const matchesBrowser=(local?.browserRevision??local?.revision)===remote.revision;
  const matches=(localMode||importing)?matchesBrowser:local?.revision===remote.revision&&(!browserEntry||remote.revision===0);
  const restored=local&&matches&&!discard?local:null,source=restored||remote;
  const chosen=source.avatarId||avatars[0]?.avatarId||'';
  let found=[],next=null;
  const wanted=(localMode||importing||restored)?source.items.filter(Boolean).map(mediaKey):[];
  if(chosen&&avatars.some(a=>a.avatarId===chosen)){
    do{
      const result=await readMedia({avatarId:chosen,cursor:next});if(token!==generation)return;
      found.push(...result.items);next=result.next;
    }while(next&&(!found.length||wanted.some(key=>!found.some(row=>mediaKey(row)===key))));
  }
  releasePreview();previews=previewSource();
  id=remote.id;revision=importing?0:remote.revision;browserRevision=importing?remote.revision:null;
  publishedRevision=remote.publishedRevision||0;avatarId=chosen;
  library=found;cursor=next;slots=source.items.map(item=>{
    if(!item)return null;
    const same=row=>row&&mediaKey(row)===mediaKey(item)&&row.version===item.version;
    return found.find(same)||remote.items.find(row=>same(row)&&row.name)||{...item,name:item.name||item.documentId,unavailable:true};
  });
  activeSlot=Math.max(0,Math.min((restored?.activeSlot||0),slots.length-1));
  el('creatorAvatar').value=avatarId;el('slotCount').value=String(slots.length);
  el('pageTitle').value=source.design.title;el('description').value=source.design.description||'';
  el('pageLanguage').value=source.design.language||'de';el('includeQuestions').checked=!!source.includeQuestions;
  appearance.restore(source.design.look,restored?.pending);
  if(restored&&restored.pending)appearance.changedText();
  dirty=importing||!!restored;++editVersion;
  drawPages();drawSelection();drawPublic();setURL();showStep(false);
  if(local&&!restored&&!discard)status(t('newerDraft'));
}
async function switchTo(key){
  const previous=id;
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
for(const key of ['pageTitle','description','pageLanguage','includeQuestions'])el(key).addEventListener('input',changed);

let saving;
async function persist(){
  if(!dirty&&revision)return revision;
  if(saving)return saving;
  const input=state(),version=editVersion,token=generation;
  if(!input.avatarId)throw Error(t('chooseAvatar'));
  if(appearance.pending()){try{appearance.requireApplied();}catch(error){showStep(true);throw error;}}
  const send=(localMode?Promise.resolve().then(()=>localMode.save(input)):call('saveCreatorDraft',input)).then(result=>{
    if(token!==generation||id!==input.id)throw Error(t('newerDraft'));
    revision=result.revision;publishedRevision=result.publishedRevision||0;
    if(!localMode){tabDrafts?.remove(input.id);browserRevision=null;}
    if(editVersion===version){
      dirty=false;sessionStorage.removeItem(sessionKey());
    }else changed();
    const summary={id,revision,avatarId,title:input.design.title,publishedRevision};
    pages=[summary,...pages.filter(p=>p.id!==id)];setURL();drawPages();drawPublic();refreshState();
    return revision;
  });
  saving=send;
  try{return await send;}finally{if(saving===send)saving=undefined;}
}
el('saveDraft').onclick=run(persist);
el('publishPage').onclick=run(async()=>{
  if(slots.some(item=>!item||item.unavailable))throw Error(t('fillSlots'));
  if(!el('pageTitle').value.trim()){el('pageTitle').focus();throw Error(t('needTitle'));}
  try{appearance.requireApplied();}catch(error){showStep(true);throw error;}
  if(!confirm(t('publishConfirm')))return;
  const token=generation,saved=await persist();
  const result=await call('publishCreator',{id,revision:saved});if(token!==generation)return;
  publishedRevision=result.publishedRevision;revision=result.revision;
  const summary=pages.find(p=>p.id===id);if(summary){summary.revision=revision;summary.publishedRevision=publishedRevision;}
  drawPublic();drawPages();refreshState();status(t('published'));
});

function displayDesign(draft){
  const look=draft.look||{},stock=key=>original['campaignShop.'+key];
  return {...draft,description:draft.description||master.description||stock('creatorLine'),
    look:{...look,lead:look.lead||master.lead||stock('defaultLead'),accentText:look.accentText||master.accentText||stock('defaultAccent')}};
}
async function preview(back={}){
  if(renderedPreview&&previewVersion===editVersion){el('ownerPreviewDialog').showModal();return;}
  const snapshot=state(),design=displayDesign({...snapshot.design,look:appearance.design(true)});
  const version=editVersion;
  if(localMode&&snapshot.includeQuestions){
    const replies=await Promise.allSettled(slots.filter(i=>i&&!i.unavailable).map(async item=>{item.questions=await localMode.questions(item);}));
    if(replies.some(result=>result.status==='rejected'))status(t('missingAnswers'));
    if(version!==editVersion)return;
  }
  const media=slots.map(row=>row&&!row.unavailable?{...row,questions:snapshot.includeQuestions?row.questions||[]:[]}:null);
  const language=landingLanguage(original,async(language,texts)=>{
    if(version!==editVersion)throw Error(t('newerDraft'));
    if(localMode)throw Error(t('localOnly'));
    if(!revision||dirty)throw Error(t('unsaved'));
    return call('creatorPreviewTranslation',{id,revision,avatarId,language,texts});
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
      card.append(landingMedia(item,previews,sleeve,messages));previews.observe(tab,item,sleeve,paintArtwork);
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
el('ownerPreview').onclick=run(preview);
function pauseInterviews(){el('ownerPreviewBody').querySelectorAll('audio,video').forEach(player=>player.pause());}
el('ownerPreviewDialog').addEventListener('close',()=>{
  pauseInterviews();if(id&&!el('ownerPreviewDialog').open)forgetPreviewReturn(sessionKey());
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)pauseInterviews();});
window.addEventListener('pagehide',pauseInterviews);

async function all(action){
  const rows=[];let after=null,defaults;
  do{const part=await call(action,after?{after}:{});rows.push(...part.items);defaults??=part.master;after=part.next;}while(after);
  return {rows,defaults};
}
async function loadWorkspace(discard=false){
  const token=++generation;
  el('reloadWorkspace').hidden=true;
  try{
    el('localNotice').hidden=el('adminFallback').hidden=true;
    let mine;localMode=null;tabDrafts=null;
    const localhost=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
    if(localhost&&sessionStorage.getItem(storagePrefix+'local-pages')){
      const {creatorLocalPreview}=await import('./creator-local-preview.js');tabDrafts=creatorLocalPreview(userId,storagePrefix);
    }
    try{mine=await all('creatorPages');}
    catch(error){
      if(!localhost||!/^unknown action[.!]?$/i.test(error.message.trim()))throw error;
      const {creatorLocalPreview}=await import('./creator-local-preview.js');
      tabDrafts??=creatorLocalPreview(userId,storagePrefix);localMode=tabDrafts;mine={rows:localMode.list()};
      el('localNotice').textContent=t('localOnly');el('localNotice').hidden=false;
    }
    const files=await all('myAvatars');if(token!==generation)return;
    pages=mine.rows;
    if(tabDrafts&&!localMode){
      const remoteIds=new Set(pages.map(page=>page.id));
      pages.push(...tabDrafts.list().filter(page=>!remoteIds.has(page.id)).map(page=>({...page,browserOnly:true})));
    }
    master=mine.defaults||{};avatars=files.rows;
    el('creatorAvatar').replaceChildren(...avatars.map(a=>new Option(a.owner,a.avatarId)));
    el('headerLead').placeholder=master.lead||shop('defaultLead');el('headerAccent').placeholder=master.accentText||shop('defaultAccent');
    el('description').placeholder=master.description||shop('creatorLine');
    if(!avatars.length&&!pages.length){el('workspace').hidden=true;status(t('noAvatars'));return;}
    const requested=new URLSearchParams(location.search).get('page');
    await openDraft(requested||pages[0]?.id,{discard});el('workspace').hidden=false;
    const back=!discard&&previewReturn(sessionKey());
    if(back&&back.revision===revision){
      activeSlot=Math.max(0,Math.min(back.activeSlot,slots.length-1));drawSlots();
      showStep(back.style);await preview(back);
    }
  }catch(error){
    el('reloadWorkspace').hidden=false;
    if(localMode){el('workspace').hidden=true;el('adminFallback').hidden=false;throw Error(t('localUnavailable'));}
    throw error;
  }
}
el('reloadWorkspace').onclick=run(async()=>{
  if(dirty&&!confirm(t('leaveConfirm')))return;
  await loadWorkspace(true);if(id)sessionStorage.removeItem(sessionKey());
});
login(async user=>{
  if(userId&&userId!==user?.uid){++generation;releasePreview();el('workspace').hidden=true;location.replace(location.pathname);return;}
  el('workspace').hidden=true;
  if(!user)return;
  const projectId=user.auth.app.options.projectId;
  userId=user.uid;storagePrefix='hauau.creatorDraft.'+projectId+'.'+user.uid+'.';
  shareOrigin=['localhost','127.0.0.1','[::1]'].includes(location.hostname)?'https://'+projectId+'.web.app':location.origin;
  await loadWorkspace();
},{registration:true,labels});
el('signin').refreshLanguage?.();
