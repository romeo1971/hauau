import {musicLicensing} from './campaign-music-licensing.js';
import {enterUserView,ghostManagement} from './campaign-ghost.js';
import {campaignError,documentLanguage,landingDirection,landingLanguage} from './campaign-language.js';
import {chatAdReporting} from './campaign-chat-ads.js';
import {lookEditor} from './campaign-look-editor.js';
import {sceneFor} from './campaign-look.js';
import {curationLabels} from './campaign-media-view.js';
import {call,invoke,el,node,status,button,adminSession,money,actionLink,copyLink,campaignReport} from './promotion-client.js';

import {campaignCart} from './campaign-cart.js';
import {productPriceCents} from './campaign-euro-price.js';
import {openPreviewCheckout,previewReturn,forgetPreviewReturn} from './campaign-checkout-preview.js';
import {adConnectionPanel} from './campaign-ad-connections.js';
import {campaignAdPreview} from './campaign-ad-preview.js';
import {setupCuration,mediaRef} from './campaign-curation.js';
import {DraftSelection} from './campaign-draft-selection.js';
import {genres,genreName,presets,findPreset,renderEdition,renderQuestions,showMediaPrice} from './campaign-templates.js';

const preferred=documentLanguage();
// Tamil is offered on public shop pages only.
document.documentElement.lang=preferred==='ta'?'de':preferred;
document.documentElement.dir=landingDirection(document.documentElement.lang);
const messages=await curationLabels();
const language=document.documentElement.lang;
const shopLabels={...messages,locale:language};
const adminText=key=>shopLabels['campaignAdmin.'+key];
const adminError=error=>campaignError(error,shopLabels);
el('timelineImpressions').textContent=(1000).toLocaleString(language);
el('search').placeholder=shopLabels[el('search').dataset.placeholder];
for(const element of document.querySelectorAll('[data-title]'))element.title=shopLabels[element.dataset.title];
for(const element of document.querySelectorAll('[data-aria]')){
  element.setAttribute('aria-label',shopLabels[element.dataset.aria]);
}
for(const element of document.querySelectorAll('[data-insert]')){
  const copy=shopLabels[element.dataset.insert],value=element.querySelector('strong');
  if(!copy)continue;
  const [before,after]=copy.split(/\{(?:email|project)\}/);
  element.replaceChildren(before,value,after);
}
let ghostSession;
const ghostDesk=ghostManagement(shopLabels,()=>ghostSession);
for(const element of document.querySelectorAll('[data-label]')){
  if(shopLabels[element.dataset.label])element.textContent=shopLabels[element.dataset.label];
}
const chatAdStats = chatAdReporting(adminText,adminError);
const lookLabel=key=>shopLabels['campaignLook.'+key]||key;
for(const e of document.querySelectorAll('[data-look]'))e.textContent=lookLabel(e.dataset.look);
const appearance=lookEditor({changed:saveDraft,label:lookLabel,baseLabels:shopLabels,
  initialLanguage:sessionStorage.getItem('hauau.previewLanguage')||language});
const masterId='showcase-master-text-v1';
const copyFields=[['headerLead','masterLead','defaultLead'],['headerAccent','masterAccent','defaultAccent'],['description','masterDescription','creatorLine']];
let masterRevision=0;
function loadMaster(master,reset=false){
  masterRevision=master?.revision||0;
  const values=[master?.page.look?.lead,master?.page.look?.accentText,master?.page.description];
  copyFields.forEach(([local,shared,key],i)=>{
    const value=values[i]||shopLabels['campaignShop.'+key];
    const input=el(shared);
    if(reset||!input.value||input.value===input.defaultValue)input.value=value;
    input.defaultValue=value;el(local).placeholder=value;
  });
  appearance.changedText();
}
el('saveMasterCopy').onclick=async event=>{
  const save=event.currentTarget;if(save.disabled)return;
  const fields=copyFields.map(([,id])=>el(id));
  for(const field of fields){if(!field.value.trim()){field.focus();field.reportValidity();return;}}
  const [lead,accentText,description]=fields.map(field=>field.value.trim());
  save.disabled=true;fields.forEach(field=>field.readOnly=true);
  const state=el('masterCopyState');state.textContent=lookLabel('savingMaster');
  try{
    const page={title:'Master',description,look:{lead,accentText,master:'showcase-v1'},color:'#ee3388',layout:'grid'};
    const result=await call('saveTemplate',{id:masterId,page,revision:masterRevision});
    loadMaster({page,revision:result.revision},true);state.textContent=lookLabel('masterSaved');
  }catch(error){
    state.textContent=adminError(error);
    if(error.code==='functions/aborted'){await loadTemplates();state.textContent=lookLabel('masterConflict');}
  }finally{save.disabled=false;fields.forEach(field=>field.readOnly=false);}
};
el('description').addEventListener('input',saveDraft);
function effectiveCopy(design){
  return {...design,description:design.description?.trim()||el('description').placeholder,look:{...design.look,
    lead:design.look?.lead?.trim()||el('headerLead').placeholder,
    accentText:design.look?.accentText?.trim()||el('headerAccent').placeholder}};
}
const draftMedia=new DraftSelection();
let draft=crypto.randomUUID(),sponsorId=crypto.randomUUID(),templates=[],tariff,priceDraft,revision,currentUser;
const musicPolicy=musicLicensing(()=>currentUser,shopLabels,adminError);
const connections=adConnectionPanel(adminText,adminError);
const clips=campaignAdPreview(el('adClipDialog'),input=>invoke('paidPromotion',{action:'adPreview',...input}),adminText,adminError);
const tabNames={connections:adminText('accounts'),discover:el('pageTitle').textContent,catalog:adminText('catalog'),applications:adminText('applications'),overview:adminText('overview'),sponsoring:adminText('sponsoring'),pricing:adminText('pricing'),gifts:el('gifts').querySelector('h2').textContent,declarations:adminText('declarations'),roles:adminText('admins')};
tabNames.ghost='GHOST · '+adminText('whiteLabels');
const navPaths={
  ghost:'M4 21V10a8 8 0 0 1 16 0v11l-4-3-4 3-4-3z M9 10h1 M14 10h1',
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
let activeTab, routeVersion=0, overviewRequest, overviewLoaded=false, overviewCampaigns=[],overviewGeneration=0;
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
  const desk=el('desk');
  if(!adminRights?.current()||desk.hidden)return;
  const [requested,part]=location.hash.slice(1).split('/');
  const links=[...el('tabs').querySelectorAll('a')];
  const id=links.some(a=>a.hash==='#'+requested)?requested:links.some(a=>a.hash==='#discover')?'discover':'roles';
  const step=['landingpage','einladung'].includes(part)?part:'media';
  const visit=++routeVersion,rights=adminRights;
  const needsCampaign=id==='pricing'?!rights.pricesReady:['catalog','applications','overview'].includes(id)&&!rights.campaignReady;
  const previous=activeTab;activeTab=id;
  if(previous==='roles' && id!=='roles')closePrivateInfo();
  for(const link of links){
    if(link.hash==='#'+id)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
  }
  for(const name of Object.keys(tabNames))el(name).hidden=name!==id||needsCampaign;
  if(desk.hasAttribute('aria-busy')){
    desk.removeAttribute('aria-busy');
    for(const control of document.querySelectorAll('.header-controls, #discoverNext, .artist-toolbar, #discover details, #adminFooter'))control.inert=false;
  }
  const hasHome=!el('adminFooter').hidden;
  if(id==='discover'&&history.state?.hauauSearchHome!==hasHome)
    history.replaceState({...history.state,hauauSearchHome:hasHome},'');
  el('adminHome').hidden=id==='discover';
  for(const link of el('editorNav').querySelectorAll('a')){
    const chosen=link.dataset.step===step;
    el(link.dataset.step).hidden=!chosen;
    if(chosen)link.setAttribute('aria-current','step');else link.removeAttribute('aria-current');
  }
  curator.leaveStep();
  if(id!=='overview'&&el('adClipDialog').open)el('adClipDialog').close();
  toggleMenu(false);el('account').open=false;
  el('pageTitle').textContent=tabNames[id];el('startCampaign').hidden=id!=='overview';el('discoverNext').hidden=id!=='discover';
  if(previous)window.scrollTo(0,0);
  const loading=el('campaignLoading');
  loading.hidden=!needsCampaign;
  if(needsCampaign){
    loading.textContent=shopLabels['creatorAd.loading'];
    try{await (id==='pricing'?loadPrices():prepareCampaign());}
    catch(error){
      if(visit===routeVersion&&rights.current())
        loading.replaceChildren(adminError(error),' ',button(shopLabels['campaignShop.retryTranslation'],showRoute));
      return;
    }
    if(visit!==routeVersion||!rights.current())return;
    loading.hidden=true;el(id).hidden=false;
  }
  try{
    if(id==='ghost')await ghostDesk();
    if(id==='discover')await curator.discover();
    if(id==='catalog'&&step==='media')await curator.lists();
    if(previous===id&&!needsCampaign)return;
    if(id==='overview'){
      if(!overviewLoaded)await refreshOverview();
      else void chatAdStats.load();
    }
    if(id==='connections')await connections.open();
    if(id==='applications')await applications();
    if(id==='declarations'&&!el('requests').childElementCount)await declarations();
    if(id==='gifts')await Promise.all([walletHistory(),loadPayoutPolicy()]);
    if(id==='pricing'&&!el('timelinePackage').hidden)await loadTimelinePrice();
  }catch(error){
    if(!rights.current())return;
    if(activeTab===id)status(adminError(error));
  }
}
window.addEventListener('hashchange',showRoute);
let activePreset=null, activeGenre=genres[0], lastTemplate='', publicOrigin, draftKey;
const page=()=>effectiveCopy(editPage());
const campaignUrl=id=>new URL('/promotion.html?campaign='+encodeURIComponent(id),publicOrigin||location.origin).href;
const inviteUrl=id=>'/promotion.html?offer='+encodeURIComponent(id);
function target(){
  el('target').replaceChildren(node('strong',adminText('target')),node('p',campaignUrl(draft)),
    button(adminText('copyTarget'),()=>copyLink(campaignUrl(draft),shopLabels['campaignShop.linkCopied'])));
}
const draftFields=['seatLimit','title','description','color','layout','paid','deadline','start','end','facebookBudget','instagramBudget','discount'];
let designSave, lastDesign='';
const draftCacheKey=id=>draftKey+'.page.'+id;
function readStored(storage,key){
  try{return JSON.parse(storage.getItem(key)||'null');}catch{return null;}
}
function editPage(){
  return {title:el('title').value.trim(),description:el('description').value.trim(),color:el('color').value,
    layout:el('layout').value,...(activePreset&&{preset:activePreset.id}),look:appearance.design()};
}
function designStatus(message,retry=false){
  el('landingSaveState').textContent=message?lookLabel(message):'';
  el('retryLandingSave').hidden=!retry;
}
const oldDesignServer=error=>/unknown action/i.test(error?.message||'');
function trackDesign(id,initialRevision,outstanding){
  const key=draftCacheKey(id)+'.pending',uid=currentUser;
  let revision=initialRevision,pending=outstanding,request,timer,conflictRevision;
  const active=()=>currentUser===uid&&draft===id&&designSave===store;
  function writeJournal(){
    try{localStorage.setItem(key,JSON.stringify(pending));}catch{status(lookLabel('deviceStorageFull'));}
  }
  function queue(page){
    pending={page,edit:crypto.randomUUID(),revision};
    writeJournal();clearTimeout(timer);
    if(conflictRevision!==undefined){designStatus('designConflict',true);return;}
    designStatus('designSaving');timer=setTimeout(()=>flush().catch(()=>{}),300);
  }
  function flush(){
    clearTimeout(timer);
    if(request)return request;
    if(!pending)return Promise.resolve();
    if(conflictRevision!==undefined)return Promise.reject(Error(lookLabel('designConflict')));
    request=(async()=>{
      while(pending&&active()){
        const sent=pending;
        const result=await call('saveAdminLandingDesign',{id,...sent});
        revision=result.revision;
        if(!active())return;
        if(pending===sent){
          pending=null;
          if(readStored(localStorage,key)?.edit===sent.edit)localStorage.removeItem(key);
        }else{
          pending.revision=revision;
          if(readStored(localStorage,key)?.edit===pending.edit)writeJournal();
        }
      }
      if(active()){designStatus('designSaved');appearance.refreshCopy();}
    })().catch(error=>{
      if(active()){
        if(error.code==='functions/aborted')conflictRevision=error.details?.revision;
        designStatus(conflictRevision!==undefined?'designConflict':oldDesignServer(error)?'designUpdate':'designWaiting',true);
      }
      throw error;
    }).finally(()=>{request=undefined;});
    return request;
  }
  const store={queue,flush,retry(){
    if(conflictRevision!==undefined){
      if(!confirm(lookLabel('replaceDesign')))return;
      revision=conflictRevision;conflictRevision=undefined;
      pending.revision=revision;writeJournal();
    }
    if(pending){designStatus('designSaving');flush().catch(()=>{});}
  }};
  return store;
}
el('retryLandingSave').onclick=()=>designSave?.retry();
window.addEventListener('online',()=>designSave?.flush().catch(()=>{}));
document.addEventListener('visibilitychange',()=>{if(document.hidden)designSave?.flush().catch(()=>{});});
function saveDraft(){
  if(!draftKey)return;
  const fields=Object.fromEntries(draftFields.map(id=>[id,id==='paid'?el(id).checked:el(id).value]));
  const snapshot={id:draft,copyVersion:1,preset:activePreset?.id,template:el('templates').value,templateRevision,
    look:appearance.design(),genre:activeGenre.id,fields,items:draftMedia.items};
  const current=editPage(),encoded=JSON.stringify(current);
  if(designSave&&encoded!==lastDesign){lastDesign=encoded;designSave.queue(current);}
  try{
    sessionStorage.setItem(draftKey,JSON.stringify(snapshot));
    // Keep placements for reopening on this device without caching signed media URLs.
    const itemKeys=['avatarId','mediaType','documentId','mediaId','version','name','ownerId','owner','draftSeat','poolId','requestId','genre','cents','currency','creditPriceEurCents'];
    const items=snapshot.items.map(row=>Object.fromEntries(itemKeys.filter(k=>row[k]!==undefined).map(k=>[k,row[k]])));
    localStorage.setItem(draftCacheKey(draft),JSON.stringify({...snapshot,items}));
    localStorage.setItem(draftKey+'.recent',draft);
  }catch{status(lookLabel('deviceStorageFull'));}
}
async function restoreDraft(rights){
  const session=readStored(sessionStorage,draftKey);
  const preferred=session?.id||localStorage.getItem(draftKey+'.recent');
  let remote,closed=false,unavailable;
  try{
    const result=await call('adminLandingDesign',preferred?{id:preferred}:{});
    remote=result.draft;closed=result.closed;
  }catch(error){
    if(['functions/permission-denied','functions/unauthenticated'].includes(error.code))throw error;
    unavailable=oldDesignServer(error)?'designUpdate':'designUnavailable';
  }
  if(!rights.current())return;
  const id=remote?.id||preferred||draft;
  const saved=closed?null:session||readStored(localStorage,draftCacheKey(id));
  const journalKey=draftCacheKey(id)+'.pending';
  let pending=closed?null:readStored(localStorage,journalKey);
  if(pending&&pending.edit===remote?.edit){localStorage.removeItem(journalKey);pending=null;}
  const recovered=pending?.page||remote?.page;
  if(saved){
    draft=saved.id;activePreset=findPreset(saved.preset);activeGenre=genres.find(g=>g.id===saved.genre)||activeGenre;
    for(const [id,value] of Object.entries(saved.fields)){if(!draftFields.includes(id))continue;if(id==='paid')el(id).checked=value;else el(id).value=value;}
    if(!el('seatLimit').value)el('seatLimit').value='4';
    if(saved.fields.facebookBudget===undefined && saved.fields.instagramBudget===undefined){
      const total=campaignAdBudget();
      const oldMeta=Math.round(Number(saved.fields.metaBudget)*100);
      if(saved.fields.metaBudget==null||oldMeta===Math.round(total/2))setChannelBudgets(...equalShares(total));
      else setChannelBudgets(Math.floor(oldMeta/2),Math.ceil(oldMeta/2));
    }
    if(!saved.copyVersion&&saved.look){
      if(saved.look.lead===shopLabels['campaignShop.defaultLead'])delete saved.look.lead;
      if(saved.look.accentText===shopLabels['campaignShop.defaultAccent'])delete saved.look.accentText;
    }
    appearance.restore(saved.look,saved.pendingLook);
    draftMedia.restore(saved.items,Number(el('seatLimit').value));
    el('templates').value=saved.template||'';
    templateRevision=saved.templateRevision??0;
    if(!saved.fields.seatLimit)dateDefaults(true);

  }else defaults();
  draft=closed?crypto.randomUUID():id;
  if(recovered){
    for(const key of ['title','description','color','layout'])el(key).value=recovered[key];
    activePreset=findPreset(recovered.preset);appearance.restore(recovered.look);
  }
  designSave=trackDesign(draft,pending?.revision??remote?.revision??0,pending);
  lastDesign=JSON.stringify(editPage());
  if(pending&&!unavailable){designStatus('designSaving');designSave.flush().catch(()=>{});}
  else designStatus(unavailable||(remote?'designSaved':''),!!pending);
  previousSeatCount=Number(el('seatLimit').value);
  drawGallery();selection();paidMode();target();
  if((saved||remote)&&!localStorage.getItem(draftCacheKey(draft)))saveDraft();
  if(!remote&&!pending&&!unavailable&&(saved?.pendingLook||saved?.look?.colors||saved?.look?.textColors))designSave.queue(editPage());
}
function drawGallery(){
  el('roundGenre').value=activeGenre.id;
  curator.setGenre(activeGenre.id);
  lastTemplate=el('templates').value;
  el('legacyLayout').hidden=true;
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)el('preview').querySelectorAll('audio,video').forEach(m=>m.pause());});
function showPreview(design,items,places=Number(el('seatLimit').value),back={}){
  design=effectiveCopy(design);
  const language=landingLanguage(shopLabels,{preview:true});
  const labels=language.labels;
  const dialog=el('previewDialog');
  const basket=campaignCart({labels,selected:new Set(back.selected),checkout:chosen=>openPreviewCheckout({
    scope:draftKey,items:chosen,locale:labels.locale||'de',signedIn:!!currentUser,edition:page,basket,
    view:{draft,...(back.theme&&{theme:true,design}),campaignId:back.campaignId}
  })});
  // An editor draft can outlive a product price change.
  const media=items.map(i=>i?{...i,cents:null,creditPriceEurCents:null}:null), prices=new Map();
  const key=i=>JSON.stringify([i.avatarId,i.mediaType,i.documentId]);
  const page=renderEdition(design,media,{labels,language,preview:true,sampleInterview:true,places,answerAudio:(item,entry)=>invoke('avatarPreparedContent',{avatarId:item.avatarId,action:'audio',scope:entry.avatarScope?null:mediaRef(item),answerId:entry.id}),
    actions:({card,sleeve,body,item,index,price,priceDetail,credit,questions,listen,paintArtwork,updateAttribution,tab})=>{
    const cover=curator.previewButton(item,false,paintArtwork,tab);
    cover.classList.add('edition-media');
    card.replaceChild(cover,sleeve);
    const targets=prices.get(key(item))||[];targets.push({item,price,priceDetail,credit,questions,listen,updateAttribution});prices.set(key(item),targets);
    basket.action({body,item,index,tab});
  }});
  basket.mount(page);
  el('preview').replaceChildren(page);
  language.mount(page,()=>{
    appearance.setSampleLanguage(page.lang);
    page.refreshLanguage();basket.draw();
  });
  dialog.showModal();page.querySelectorAll('.shop-tab')[back.active]?.click();dialog.scrollTop=back.scrollTop||0;
  const refs=[...prices.values()].map(([x])=>mediaRef(x.item));
  function paint(rows){
    if(!page.isConnected)return;
    for(const row of rows)for(const target of prices.get(key(row))||[]){
      Object.assign(target.item,row);
      if(Object.hasOwn(row,'publicName'))target.updateAttribution();
      if(row.questions)renderQuestions(target.questions,row.questions,target.listen,labels);
      if(Number.isSafeInteger(row.cents)){
        showMediaPrice(target.price,target.item,labels,target.priceDetail);
      }
    }
    basket.draw();language.refresh();
  }
  async function loadPublicName(id){
    const [p]=(await invoke('getPublicAvatars',{id})).items;
    const first=p?.firstNamePublic?p.firstName:'',last=p?.lastNamePublic?p.lastName:'',nick=p?.nicknamePublic?p.nickname:'';
    const publicName=[first,nick&&(first||last?'„'+nick+'“':nick),last].filter(Boolean).join(' ')||shopLabels['moments.avatar'];
    paint(refs.filter(ref=>ref.avatarId===id).map(ref=>({...ref,publicName})));
  }
  if(refs.length)call('previewMediaPrices',{items:refs}).then(rows=>{
    if(!page.isConnected)return;
    paint(rows);
    const missing=rows.filter(row=>!Object.hasOwn(row,'publicName'));
    return Promise.allSettled([...new Set(missing.map(row=>row.avatarId))].map(loadPublicName));
  }).catch(async()=>{
    if(!page.isConnected)return;
    // Older deployed functions already expose priced offers on a seller's timeline.
    const answerJobs=refs.map(async ref=>{
      const product=await invoke('avatarPreparedContent',{action:'list',avatarId:ref.avatarId,scope:ref}).then(r=>r.items);
      paint([{...ref,questions:product.filter(q=>q.question&&q.answer).slice(0,5)}]);
    });
    const avatarIds=[...new Set(refs.map(i=>i.avatarId))];
    const priceJobs=avatarIds.map(async avatarId=>{
      const offers=await invoke('getMediaTimelineOffers',{avatarId});
      const rows=offers.map(x=>({avatarId:x.media.avatarId,mediaType:x.media.type,documentId:x.documentId,
        explicitContent:x.media.explicitContent===true,cents:productPriceCents(x.media.price),currency:x.media.currency,creditPriceEurCents:x.media.creditPriceEurCents,bundleOnly:x.media.bundleOnly===true})).filter(row=>row.cents!==null);
      paint(rows);
      return rows;
    });
    const nameJobs=avatarIds.map(loadPublicName);
    await Promise.allSettled([...answerJobs,...nameJobs,(async()=>{
      const timeline=await Promise.allSettled(priceJobs);
      const known=new Set(timeline.flatMap(r=>r.status==='fulfilled'?r.value.map(key):[]));
      const missing=[...prices.values()].map(([x])=>x.item).filter(i=>!known.has(key(i))||i.ownerId===currentUser);
      if(page.isConnected&&missing.some(i=>i.ownerId===currentUser)){
        const {ownGalleryPrices}=await import('./campaign-owner-prices.js');
        paint(await ownGalleryPrices(missing));
      }
    })()]);
  });
}
el('previewDialog').addEventListener('close',()=>{
  if(el('previewDialog').open)return;
  forgetPreviewReturn(draftKey);
  el('preview').querySelectorAll('audio,video').forEach(media=>media.pause());
  el('preview').querySelectorAll('.edition-media').forEach(curator.unbindPreview);
  el('preview').replaceChildren();
});
el('landingReview').onclick=()=>showPreview(page(true),draftMedia.seats(Number(el('seatLimit').value)));
el('lookPreview').onclick=el('landingReview').onclick;
el('closePreview').onclick=()=>el('previewDialog').close();
el('catalog').addEventListener('input',event=>{
  if(!event.target.closest('.shop-style')&&!['roundGenre','templates','seatLimit'].includes(event.target.id))saveDraft();
  if(event.target.id==='facebookBudget'||event.target.id==='instagramBudget')drawAdBudget();
  if(event.target.id==='discount')selection();
});
function campaignAdBudget(){
  return tariff.ownerBudget*Number(el('seatLimit').value);
}
function equalShares(total){
  // Put residual cents on TikTok first, then Instagram.
  return [Math.floor(total/3),Math.floor((total+1)/3)];
}
function setChannelBudgets(facebook,instagram){
  el('facebookBudget').value=(facebook/100).toFixed(2);
  el('instagramBudget').value=(instagram/100).toFixed(2);
}
el('equalBudgets').onclick=()=>{
  setChannelBudgets(...equalShares(campaignAdBudget()));
  drawAdBudget();saveDraft();
};
function drawAdBudget(){
  const total=campaignAdBudget(),facebook=el('facebookBudget'),instagram=el('instagramBudget');
  const facebookBudget=Math.round(facebook.valueAsNumber*100),instagramBudget=Math.round(instagram.valueAsNumber*100);
  const tiktokBudget=total-facebookBudget-instagramBudget;
  const [equalFacebook,equalInstagram]=equalShares(total);
  el('equalBudgets').disabled=facebookBudget===equalFacebook && instagramBudget===equalInstagram && facebook.validity.valid && instagram.validity.valid;
  const valid=facebook.validity.valid && instagram.validity.valid && facebookBudget+instagramBudget>0 && tiktokBudget>0;
  el('adBudgetTotal').textContent=money(total);
  el('tiktokBudget').value=valid?money(tiktokBudget):'—';
  el('splitError').hidden=valid;
  el('splitError').textContent=valid?'':curator.label('splitInvalid');
  return valid?{facebookBudget,instagramBudget,tiktokBudget}:null;
}
function paidMode(){el('ads').hidden=!el('paid').checked;if(el('paid').checked)drawAdBudget();}

function selection(){curator.draw();}
function slotPrice(){
  return tariff.ownerBudget+Math.round(tariff.ownerFee*(100-Number(el('discount').value))/100);
}
const curator=setupCuration({labels:shopLabels,adminError,draftMedia,chooseFromRound,slotPrice,prepareCampaign,changed(){selection();saveDraft();}});
function chooseFromRound(i){
    const g=genres.find(g=>g.id===i.genre);
    if(!g)throw Error(curator.label('styleUnknown'));
    if(g!==activeGenre&&conflictingSelection(g))throw Object.assign(Error(),{requiredStyle:genreName(g.id,shopLabels)});
    if(g!==activeGenre)chooseGenre(g);
    curator.choose(i);
}
function applications(){
  return curator.applications(i=>{chooseFromRound(i);location.hash='catalog';});
}
el('refreshApplications').append(button(shopLabels['avatars.refreshTooltip'],applications));
function conflictingSelection(g){
  return draftMedia.items.some(i=>(i.poolId||i.requestId)&&i.genre&&i.genre!==g.id);
}
function chooseGenre(g){
  if(conflictingSelection(g)){
    el('roundGenre').value=activeGenre.id;status(curator.label('lockedStyle'));return;
  }
  if(g===activeGenre)return;
  const defaultTitle=!el('title').value||[genreName(activeGenre.id,shopLabels)+' · hauau-Auswahl',genreName(activeGenre.id,shopLabels)+' · Hauau-Auswahl',genreName(activeGenre.id,shopLabels)+' · hauau'].includes(el('title').value)||el('title').value===activePreset?.name;
  activeGenre=g;
  if(activePreset?.tags){drawGallery();selection();saveDraft();return;}
  activePreset=presets.find(p=>p.genre===g);el('templates').value='';
  if(defaultTitle)el('title').value=genreName(g.id,shopLabels)+' · hauau';
  el('color').value=activePreset.page.color;drawGallery();selection();saveDraft();
}
el('roundGenre').replaceChildren(...genres.map(g=>new Option(genreName(g.id,shopLabels),g.id)));
el('roundGenre').onchange=()=>chooseGenre(genres.find(g=>g.id===el('roundGenre').value));
let previousSeatCount=4;
el('seatLimit').onchange=()=>{
  const count=Number(el('seatLimit').value);
  const facebook=el('facebookBudget'),instagram=el('instagramBudget');
  if(facebook.validity.valid && instagram.validity.valid){
    const scale=count/previousSeatCount;
    const previousFacebook=Math.round(facebook.valueAsNumber*100);
    const previousInstagram=Math.round(instagram.valueAsNumber*100);
    const oldTotal=tariff.ownerBudget*previousSeatCount;
    const combined=previousFacebook+previousInstagram;
    const [equalFacebook,equalInstagram]=equalShares(oldTotal);
    if(previousFacebook===equalFacebook && previousInstagram===equalInstagram)setChannelBudgets(...equalShares(campaignAdBudget()));
    else if(combined>0 && combined<oldTotal){
      const meta=Math.max(1,Math.min(campaignAdBudget()-1,Math.round(combined*scale)));
      const fb=Math.min(meta,Math.round(previousFacebook*scale));
      setChannelBudgets(fb,meta-fb);
    }
  }
  draftMedia.grow(previousSeatCount,count);previousSeatCount=count;
  paidMode();selection();saveDraft();
};
function defaults(){
  pendingTemplateId=null;
  el('seatLimit').value='4';previousSeatCount=4;el('paid').checked=true;activePreset=findPreset('thema1~sleeve~00000000~modern');
  el('templates').value='';el('title').value=activePreset.page.title;
  el('description').value='';el('color').value=activePreset.page.color;el('layout').value='grid';
  appearance.restore();
  el('discount').value=tariff.feeDiscount;setChannelBudgets(...equalShares(campaignAdBudget()));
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
  const owner=adminRights,result=await call('templates');
  if(!owner.current())return;
  loadMaster(result.items.find(t=>t.id===masterId));
  templates=result.items.filter(t=>t.id!==masterId).map(t=>{const p=findPreset(t.id);return p?.tags?{...t,page:{...t.page,preset:p.id}}:t;});
  publicOrigin=result.publicOrigin;
  const previous=el('templates').value;
  el('templates').replaceChildren(new Option(adminText('draft'),''),...templates.map(t=>new Option(findPreset(t.id)?.name||t.page.title,t.id)));
  el('templates').value=templates.some(t=>t.id===previous)?previous:'';
}
let pendingTemplateId,templateRevision=0;
el('templates').onchange=()=>{pendingTemplateId=null;const t=templates.find(t=>t.id===el('templates').value),preset=findPreset(t?.page.preset);
  if(preset&&!preset.tags&&conflictingSelection(preset.genre)){
    el('templates').value=lastTemplate;status(curator.label('lockedStyle'));return;
  }
  templateRevision=t?.revision??0;
  activePreset=preset;if(t){
  for(const k of ['title','description','color','layout'])el(k).value=t.page[k];
  appearance.restore(t.page.look||{scene:sceneFor(preset)});
  if(activePreset&&!activePreset.tags){activeGenre=activePreset.genre;}
}drawGallery();saveDraft();};
el('templateActions').append(button(adminText('saveTemplate'),async()=>{
  appearance.requireReady();
  const picker=el('templates'),selected=picker.value,owner=adminRights;
  const id=selected||pendingTemplateId||crypto.randomUUID(),draftId=draft;
  if(!selected)pendingTemplateId=id;
  const design=page(),expected=selected?templateRevision:0;
  let result;
  try{
    result=await call('saveTemplate',{id,page:design,revision:expected});
  }catch(error){
    if(!owner.current())return;
    if(error.code!=='functions/aborted')throw error;
    await loadTemplates();
    if(!owner.current()||draft!==draftId||picker.value!==selected||(!selected&&pendingTemplateId!==id))return;
    // Keep the edits as a separate draft. The user can save a new template
    // or select the updated original without silently overwriting it.
    picker.value=lastTemplate='';
    pendingTemplateId=null;
    templateRevision=0;
    saveDraft();
    status(adminText('draft')+' · '+lookLabel('masterConflict'));
    return;
  }
  if(!owner.current())return;
  const revision=result.revision??expected+1;
  const stored=templates.find(t=>t.id===id);
  if(stored)Object.assign(stored,{page:design,revision});
  else templates.push({id,page:design,revision});
  const option=[...picker.options].find(o=>o.value===id);
  if(option)option.textContent=findPreset(id)?.name||design.title;
  else picker.add(new Option(design.title,id));
  if(draft!==draftId||picker.value!==selected||(!selected&&pendingTemplateId!==id))return;
  templateRevision=revision;
  pendingTemplateId=null;
  picker.value=id;lastTemplate=id;saveDraft();status(adminText('savedTemplate'));
}));
el('paid').onchange=()=>{paidMode();selection();saveDraft();};
const date=id=>new Date(el(id).value).getTime();
el('invite').append(button(shopLabels['campaignAdmin.files.sendOne'],async()=>{
  appearance.requireReady();
  const id=draft,paid=el('paid').checked,seatLimit=Number(el('seatLimit').value),groups=draftMedia.invitations(seatLimit);
  const items=[...groups.values()].flatMap(files=>[...files.values()]);
  if(!el('title').value.trim()||!groups.size||groups.size>10)throw Error(adminText('selectOwners'));
  if(!['deadline','start','end'].every(k=>Number.isFinite(date(k)))||date('deadline')<=Date.now()||date('start')<date('deadline')+(paid?86400000:0)||date('end')<=date('start'))
    throw Error(adminText('dates'));
  const budgets=paid?drawAdBudget():{};
  if(!budgets)throw Error(curator.label('splitInvalid'));
  const create=paid?input=>invoke('paidPromotion',{action:'createWithPlatformBudgets',...input}):input=>call('createWithPlacements',input);
  el('catalog').inert=true;
  try{
    await create({id,design:page(),seatLimit,genre:activeGenre.id,items:items.map(i=>({...mediaRef(i),expectedOwnerId:i.ownerId,...(i.version&&{expectedVersion:i.version}),positions:i.positions})),paid,
      deadline:date('deadline'),start:date('start'),end:date('end'),
      ...budgets,feeDiscount:Number(el('discount').value),priceRevision:revision});
    localStorage.removeItem(draftCacheKey(id));localStorage.removeItem(draftCacheKey(id)+'.pending');
    curator.consumed(items);draftMedia.items=[];draft=crypto.randomUUID();defaults();
    designSave=trackDesign(draft,0,null);lastDesign=JSON.stringify(editPage());designStatus('');
    drawGallery();selection();paidMode();target();saveDraft();
    overviewLoaded=false;location.hash='overview';status(adminText('sent').replace('{count}',groups.size));
  }finally{el('catalog').inert=false;}
}));
const fields=[['ownerBudget',null],['ownerFee',null],['feeDiscount',adminText('discount')],['sponsor',adminText('sponsorCost')]];
function number(container,label,value,update){
  const l=node('label',label),i=node('input');i.type='number';i.min=0;i.step=1;i.value=value;i.oninput=()=>update(i.value===''?NaN:Number(i.value));l.append(i);container.append(l);
}
function packRows(){
  el('packs').replaceChildren();
  for(const p of priceDraft.packages){const row=node('div');row.className='row';number(row,shopLabels['campaignShop.creditUnit'],p.credits,v=>p.credits=v);number(row,adminText('packPrice'),p.cents,v=>p.cents=v);number(row,adminText('reduction'),p.discount,v=>p.discount=v);
    row.append(button(shopLabels['campaignShop.remove'],()=>{priceDraft.packages=priceDraft.packages.filter(x=>x!==p);packRows();}));el('packs').append(row);}
}
let timelinePriceVersion,fanLimits,pricingRequest;
const fanForm=el('fanLimits'),priceForm=el('timelinePriceForm');
async function loadTimelinePrice(){
  if(timelinePriceVersion!==undefined&&fanLimits)return;
  if(pricingRequest)return pricingRequest;
  const owner=adminRights;
  pricingRequest=Promise.all([call('timelinePackagePrice'),call('fanVideoSettings')]).then(([{quote},limits])=>{
    if(!owner.current())return;
    fanLimits=limits;
    for(const key of ['seconds','days']){
      const input=fanForm.elements[key];
      if(!input.value)input.value=limits[key];
    }
    timelinePriceVersion=quote?.version??null;
    const input=el('timelinePrice');
    if(!input.value)input.value=quote?(quote.cents/100).toFixed(2):'';
    for(const form of [priceForm,fanForm])form.querySelector('button').disabled=false;
  }).finally(()=>{if(owner.current())pricingRequest=null;});
  return pricingRequest;
}
fanForm.onsubmit=async event=>{
  event.preventDefault();
  const form=event.currentTarget,button=form.querySelector('button'),owner=adminRights;
  if(button.disabled||!fanLimits)return;
  const {seconds,days}=form.elements;
  button.disabled=seconds.readOnly=days.readOnly=true;
  try{
    const saved=await call('setFanVideoSettings',{seconds:seconds.valueAsNumber,days:days.valueAsNumber,previous:fanLimits});
    if(!owner.current())return;
    fanLimits=saved;status(shopLabels['creatorLanding.saved']);
  }catch(error){
    if(!owner.current())return;
    status(adminError(error));
    const current=await call('fanVideoSettings').catch(()=>null);
    if(current&&owner.current())fanLimits=current;
  }finally{button.disabled=seconds.readOnly=days.readOnly=false;}
};
priceForm.onsubmit=async event=>{
  event.preventDefault();
  const save=event.submitter,input=el('timelinePrice'),owner=adminRights;
  if(!save||save.disabled||timelinePriceVersion===undefined)return;
  save.disabled=input.disabled=true;
  try{
    const {quote}=await call('setTimelinePackagePrice',{previous:timelinePriceVersion,cents:Math.round(input.valueAsNumber*100)});
    if(!owner.current())return;
    timelinePriceVersion=quote.version;status(shopLabels['creatorLanding.saved']);
  }catch(error){
    if(!owner.current())return;
    status(adminError(error));
    const current=await call('timelinePackagePrice').catch(()=>null);
    if(current&&owner.current())timelinePriceVersion=current.quote?.version??null;
  }finally{save.disabled=input.disabled=false;}
};
function updateTariff(result){
  tariff=result.values;revision=result.revision;
  el('budget').textContent=curator.label('slotTerms').replace('{budget}',money(tariff.ownerBudget)).replace('{fee}',money(tariff.ownerFee));
  if(draftKey){paidMode();selection();}
}
function showPrices(result){
  updateTariff(result);
  priceDraft=structuredClone(tariff);
  el('tariffs').replaceChildren();
  for(const [k,label] of fields)number(el('tariffs'),label||curator.label(k==='ownerFee'?'slotFeeLabel':'slotBudgetLabel'),tariff[k],v=>priceDraft[k]=v);
  packRows();
}
function loadPrices(){
  const owner=adminRights;
  if(owner.pricesReady)return;
  return owner.priceRequest??=call('prices').then(result=>{
    if(!owner.current())return;
    showPrices(result);owner.pricesReady=true;
  }).finally(()=>{owner.priceRequest=null;});
}
el('priceActions').append(button(adminText('morePack'),()=>{
  priceDraft.packages.push({credits:100,cents:125,discount:0});packRows();
}),button(adminText('savePrices'),async()=>{
  const owner=adminRights;
  const panels=[el('tariffs'),el('packs'),el('priceActions')];
  for(const panel of panels)panel.inert=true;
  try{
    const saved=await call('setPrices',{values:priceDraft,revision});
    if(!owner.current())return;
    showPrices(saved);status(adminText('pricesSaved'));
  }catch(error){
    if(!owner.current())return;
    if(error.code==='functions/invalid-argument'){status(adminText('priceInvalid'));return;}
    if(error.code==='functions/aborted'){
      const current=await call('prices');
      if(!owner.current())return;
      // Preserve the draft. The next explicit save uses the new revision.
      updateTariff(current);
      status(shopLabels['campaignLook.designConflict']);
      return;
    }
    throw error;
  }finally{for(const panel of panels)panel.inert=false;}
}));
el('sponsorActions').append(button(adminText('bookingLink'),async()=>{const r=await call('bookSponsor',{id:sponsorId,avatarId:el('avatar').value,partner:el('partner').value});
  sponsorId=crypto.randomUUID();el('sponsorActions').append(actionLink(adminText('openSponsor'),'/promotion.html?sponsor='+r.id));}));
async function overview(after,more){
  const owner=currentUser;
  let generation=overviewGeneration;
  const r=await call('dashboard',after?{after}:{});
  if(generation!==overviewGeneration||currentUser!==owner)return;
  if(!after){generation=++overviewGeneration;overviewCampaigns=[];el('bookings').replaceChildren();}
  more?.remove();
  overviewCampaigns.push(...r.campaigns);
  const when=ms=>new Date(ms).toLocaleString(language,{dateStyle:'short',timeStyle:'short'});
  const state={recruiting:adminText('recruiting'),invited:adminText('invited'),funded:adminText('funded'),submitted:adminText('submitted'),published:adminText('published'),finished:adminText('finished'),expired:shopLabels['creatorAd.expired'],closed:adminText('closed')};
  const payments={outstanding:shopLabels['creatorAd.open'],open:adminText('open'),paid:adminText('paid'),refunded:shopLabels['creatorAd.refunded'],refundPending:adminText('refundPending'),refundReview:adminText('refundReview'),free:adminText('free')};
  const delivery={stopped:adminText('adStopped'),submitting:adminText('preparing'),submitted:adminText('submitted')};
  const sponsorship={active:shopLabels['timelineAd.active'],paused:shopLabels['timelineAd.paused'],complete:adminText('closed'),offered:adminText('sponsorOffered'),unavailable:shopLabels['campaign.unavailable']};
  for(const c of r.campaigns){
    const a=node('article'), slots=node('div');
    const phase=c.fundingReview?adminText('fundingReview'):c.live?adminText('live'):Date.now()>=c.end?adminText('ended'):(['funded','published'].includes(c.status)?adminText('planned'):state[c.status]||adminText('attention'));
    a.append(node('h3',c.page.title),node('p',phase+' · '+c.confirmed+'/'+(c.seatLimit??c.items.length)+' '+adminText(c.paid?'paidSlots':'releasedSlots')),
      node('p',when(c.start)+' – '+when(c.end)+' · '+adminText('deadline')+' '+when(c.deadline)));
    if(c.seatLimit)a.append(node('p',c.invitedCount+' '+shopLabels['offer.invited']+' · '+c.reserved+' '+shopLabels['offer.reserved']+' · '+c.waiting+' '+shopLabels['offer.waitlist']));
    if(c.adMode==='automatic'){
      const booking={waiting:adminText('waiting'),preparing:adminText('preparing'),scheduled:adminText('scheduled'),test:adminText('test'),attention:adminText('attention'),finished:adminText('adEnd')};
      a.append(node('p',adminText('adBooking')+' · '+(booking[c.adBooking]||shopLabels['payment.pending'])));
    }
    if(c.paid){
      const channels=c.facebookBudget==null?[['Meta','meta'],['TikTok','tiktok']]:[['Facebook','facebook'],['Instagram','instagram'],['TikTok','tiktok']];
      for(const [name,key] of channels)a.append(node('p',name+' · '+money(c[key+'Budget'])+(c[key+'Budget']?' · '+(delivery[c[key+'State']]||shopLabels['payment.pending']):'')));
    }
    for(const error of new Set(c.errors.map(code=>adminText(code)||adminText('attention'))))a.append(node('p',error));
    const url=actionLink(campaignUrl(c.id),campaignUrl(c.id));url.className='booking-url';a.append(url);
    const controls=node('div');controls.className='actions';
    controls.append(button(adminText('placements'),async()=>{
      const result=await call('placements',{id:c.id});
      slots.replaceChildren(...result.items.map(row=>{
        const line=node('div');line.className='placement-row';
        line.append(node('strong',row.media.map(i=>[i.owner,i.name,...(i.positions||[]).map(n=>curator.label('seat').replace('{n}',n))].join(' · ')).join(', ')),
          node('span',row.state?({invited:shopLabels['offer.invited'],reserved:shopLabels['offer.reservedUntil'].replace('{date}',when(row.until)),paid:adminText('confirmed'),waiting:shopLabels['offer.waitlist'],declined:shopLabels['offer.declined'],expired:adminText('expired'),pool:adminText('pool')})[row.state]:row.acceptedAt?adminText('accepted')+' · '+when(row.acceptedAt):adminText('pendingInvite')),
          node('span',row.state&&row.payment==='outstanding'&&row.state!=='reserved'?'':(payments[row.payment]||adminText('attention'))+(row.paidAt?' · '+when(row.paidAt):'')));
        return line;
      }));
    }),button(adminText('preview'),()=>showPreview(c.page,c.items,c.seatLimit??4,{campaignId:c.id})),button(adminText('copyTarget'),()=>copyLink(campaignUrl(c.id),shopLabels['campaignShop.linkCopied'])),
      button(adminText('copyInvite'),()=>copyLink(inviteUrl(c.id),shopLabels['campaignShop.linkCopied'])),
      button(adminText('results'),async()=>a.append(node('p',await campaignReport(c.id,c.paid,shopLabels)))));
    if(c.adMode==='automatic'&&c.paid&&['funded','submitted'].includes(c.status)&&c.items.length&&Date.now()<c.end)
      controls.prepend(button(adminText('viewAds'),()=>clips.open(c)));
    if(c.seatLimit&&c.status==='recruiting'&&Date.now()<c.deadline&&c.invitedCount<10)
      controls.append(button(adminText('inviteMore'),()=>curator.remaining(c,slots,refreshOverview)));
    if(c.seatLimit&&c.paid&&c.adMode!=='automatic'&&!c.adsBound&&['recruiting','funded'].includes(c.status)&&Date.now()<c.end){
      const details=node('details'),meta=node('input'),tiktok=node('input');
      details.append(node('summary',adminText('connect')),node('p',shopLabels['creatorAd.budget']+' · Meta '+money(c.metaBudget)+' · TikTok '+money(c.tiktokBudget)));
      for(const [label,input] of [['Meta · '+adminText('campaignId'),meta],['TikTok · '+adminText('campaignId'),tiktok]]){
        const field=node('label',label);input.inputMode='numeric';field.append(input);details.append(field);
      }
      details.append(button(adminText('bind'),async()=>{
        if(!/^\d+$/.test(meta.value)||!/^\d+$/.test(tiktok.value))throw Error(adminText('both'));
        await invoke('paidPromotion',{action:'bindAds',id:c.id,meta:meta.value,tiktok:tiktok.value});await refreshOverview();
      }));a.append(details);
    }
    a.append(controls,slots);el('bookings').append(a);
  }
  for(const s of r.sponsors)el('bookings').append(node('p',s.partner+' · '+(sponsorship[s.status]||adminText('attention'))+(s.status==='paused'?' · '+s.id:'')+' · '+s.count+'/100 '+shopLabels['timelineAd.view']+
    (s.payment?' · '+(payments[s.payment]||adminText('attention'))+' · '+s.id:'')));
  if(r.next)el('bookings').append(button(shopLabels['timelineAd.more'],control=>
    generation===overviewGeneration&&currentUser===owner&&overview(r.next,control)));
  if(!el('bookings').children.length)el('bookings').append(node('p',adminText('noBookings')));
  overviewLoaded=true;
}
function refreshOverview(){
  if(overviewRequest)return overviewRequest;
  const request=Promise.all([overview(),chatAdStats.load()]).finally(()=>{if(overviewRequest===request)overviewRequest=null;});
  overviewRequest=request;return request;
}
el('refresh').append(button(shopLabels['avatars.refreshTooltip'],refreshOverview));el('appoint').append(button(adminText('appoint'),async()=>{await call('appoint',{email:el('adminEmail').value});el('adminEmail').value='';status(adminText('appointed'));}));
let historyGeneration=0;
const walletActions={gift:adminText('gift'),premium:el('giftForm').operation.querySelector('[value=premium]').textContent,debit:adminText('debit'),freeze:adminText('freeze'),unfreeze:adminText('unfreeze'),holdPayout:adminText('hold'),releasePayout:adminText('release')};
const giftUnits={days:'day',weeks:'week',months:'month'};
const giftUnitOf=gift=>Object.keys(giftUnits).find(unit=>gift[unit]!=null);
const giftCountLabel=(unit,count)=>new Intl.NumberFormat(document.documentElement.lang,{style:'unit',unit:giftUnits[unit],unitDisplay:'long'}).format(count);
const giftDeadline=ms=>shopLabels['storage.giftUntil'].replace('{date}',new Date(ms).toLocaleDateString(document.documentElement.lang));
const historyLocale=document.documentElement.lang;
const bookingTime=new Intl.DateTimeFormat(historyLocale,{dateStyle:'short',timeStyle:'medium'});
const periodDate=new Intl.DateTimeFormat(historyLocale,{dateStyle:'short'});
const periodTime=new Intl.DateTimeFormat(historyLocale,{dateStyle:'short',timeStyle:'short'});
const creditCount=new Intl.NumberFormat(historyLocale);
function historyTime(ms,format){
  if(!Number.isFinite(ms))return document.createTextNode('—');
  const time=node('time',format.format(ms));
  time.dateTime=new Date(ms).toISOString();
  return time;
}
function renderHistory(items,operation){
  const body=el('walletLog');
  body.replaceChildren();
  if(!items.length){
    const empty=body.insertRow().insertCell();
    empty.colSpan=2+Number(!el('historyAmount').hidden)+Number(!el('historyPeriod').hidden);
    empty.textContent=shopLabels['adminGifts.empty'];
  }
  for(const row of items){
    const tr=node('tr'), booked=node('td');
    let period;
    if(operation==='premium'){
      const unit=giftUnitOf(row);
      const amount=node('td','+'+giftCountLabel(unit,row[unit]));
      amount.className='history-gift';
      tr.append(amount);
      period=node('td');
      // Older API responses omit start. Days and weeks have a fixed UTC length.
      const days=row.days??(row.weeks==null?undefined:7*row.weeks);
      const start=row.start??(days==null?undefined:row.giftUntil-days*86400000);
      period.append(historyTime(start,periodDate),' – ',historyTime(row.giftUntil,periodTime));
    }else if(operation==='gift'||operation==='debit'){
      const debit=operation==='debit';
      const amount=node('td',(debit?'−':'+')+creditCount.format(row.credits));
      amount.className=debit?'history-debit':'history-gift';
      tr.append(amount);
    }
    booked.append(historyTime(row.at,bookingTime));
    tr.append(booked);
    if(period)tr.append(period);
    tr.append(node('td',row.email));
    body.append(tr);
  }
}
const historyFilters=el('historyFilters'), historyPages=[];
for(const option of el('giftForm').operation.options){
  const choice=option.cloneNode(true);
  choice.defaultSelected=choice.value==='premium';
  el('historyOperation').append(choice);
}
let historyIndex=0,historyKey='';
function resetHistory(){
  ++historyGeneration;
  historyKey='';
  historyPages.length=0;
  historyIndex=0;
  el('walletLog').replaceChildren();
  el('walletPrev').disabled=el('walletNext').disabled=true;
  el('walletPage').textContent='1';
}
async function fetchHistoryPage(query,generation){
  let page=await call('walletHistory',query);
  if(page.operation===query.operation&&page.pageSize===query.pageSize)return page;
  // Previously deployed versions may apply only the date or page-size filters.
  const items=[];
  while(generation===historyGeneration){
    items.push(...page.items.filter(row=>(row.action??'gift')===query.operation&&
      (query.from==null||row.at>=query.from)&&(query.until==null||row.at<query.until)));
    if(items.length>query.pageSize||!page.more||!page.items.length)break;
    const last=page.items.at(-1);
    if(query.from!=null&&last.at<query.from)break;
    page=await call('walletHistory',{...query,after:last.id});
  }
  return {items:items.slice(0,query.pageSize),more:items.length>query.pageSize};
}
async function walletHistory(index=historyIndex){
  const {operation,from,through,pageSize}=historyFilters.elements;
  const key=[operation.value,from.value,through.value,pageSize.value].join('|');
  if(historyKey!==key){resetHistory();historyKey=key;index=0;}
  el('historyAmount').hidden=!['premium','gift','debit'].includes(operation.value);
  el('historyPeriod').hidden=operation.value!=='premium';
  through.min=from.value;
  if(!historyFilters.reportValidity())return;
  const generation=++historyGeneration;
  el('walletPrev').disabled=el('walletNext').disabled=true;
  try{
    if(!historyPages[index]){
      const end=through.value?new Date(through.value+'T00:00:00'):null;
      if(end)end.setDate(end.getDate()+1);
      const query={operation:operation.value,from:from.value?new Date(from.value+'T00:00:00').getTime():null,
        until:end?.getTime()??null,pageSize:Number(pageSize.value),after:index?historyPages[index-1].items.at(-1).id:null};
      const page=await fetchHistoryPage(query,generation);
      if(generation!==historyGeneration)return;
      historyPages[index]=page;
    }
    historyIndex=index;
    renderHistory(historyPages[index].items,operation.value);
    el('walletPage').textContent=String(index+1);
  }catch(error){
    if(generation!==historyGeneration)return;
    if(accessRevoked(error)){
      clearPrincipalData();
    }
    status(adminError(error));
  }finally{
    if(generation===historyGeneration){
      el('walletPrev').disabled=historyIndex===0;
      el('walletNext').disabled=!historyPages[historyIndex]?.more;
    }
  }
}
historyFilters.onchange=()=>walletHistory(0);
historyFilters.onsubmit=event=>{event.preventDefault();walletHistory(0);};
el('walletPrev').onclick=()=>walletHistory(historyIndex-1);
el('walletNext').onclick=()=>walletHistory(historyIndex+1);
async function loadPayoutPolicy(update){
  const owner=adminRights,generation=principalGeneration;
  if(!owner?.current()||owner.role!=='principal')return;
  let tariff;
  try{
    if(update){
      await call('setPayoutTariff',update);
      if(!owner.current()||generation!==principalGeneration)return;
    }
    ({tariff}=await call('payoutTariff'));
    if(!owner.current()||generation!==principalGeneration)return;
  }catch(error){
    if(!owner.current()||generation!==principalGeneration)return;
    if(accessRevoked(error))clearPrincipalData();
    throw error;
  }
  if(update)status(adminText('feeSaved'));
  el('feePolicy').textContent=tariff?adminText('feeSet'):adminText('feeMissing');
  el('feePayer').value=tariff?(tariff.direct?'direct':'platform'):'';
  el('payoutFixed').value=tariff?.fixedCents??'';el('payoutPercent').value=tariff?tariff.basisPoints/100:'';
}
el('savePayoutFee').append(button(adminText('saveFee'),async()=>{
  const mode=el('feePayer').value,direct=mode==='direct';
  if(!mode||(!direct&&(!el('payoutFixed').value||!el('payoutPercent').value)))throw Error(adminText('feeInvalid'));
  if(!window.confirm(adminText('acceptFee')))return;
  await loadPayoutPolicy({direct,fixedCents:direct?0:el('payoutFixed').valueAsNumber,basisPoints:direct?0:Math.round(el('payoutPercent').valueAsNumber*100)});
}));
function enableCreditGifts(user) {
  const rights=adminRights;
  const form=el('giftForm'), submit=form.querySelector('button');
  const storageKey='hauau.creditGift.'+user.auth.app.options.projectId+'.'+user.uid;
  let pending=JSON.parse(sessionStorage.getItem(storageKey));
  function showCounts() {
    const unit=form.giftUnit.value;
    const max=Number(form.giftUnit.selectedOptions[0].dataset.max);
    const count=pending?.[unit]??Number(form.giftCount.value);
    const options=Array.from({length:max},(_,i)=>new Option(String(i+1),String(i+1)));
    // A retry can refer to an older month grant above today's selection limit.
    if(pending&&count>max)options.push(new Option(String(count),String(count)));
    form.giftCount.replaceChildren(...options);
    form.giftCount.value=String(count>=1&&(count<=max||pending)?count:1);
  }
  function showPending() {
    form.recipient.readOnly=form.credits.readOnly=!!pending;
    form.operation.disabled=form.reason.readOnly=!!pending;
    submit.textContent=pending?adminText('retryBooking'):adminText('confirm');
    if(pending){form.recipient.value=pending.email;form.credits.value=pending.credits;form.operation.value=pending.operation??'gift';form.reason.value=pending.reason??'';}
    const premium=form.operation.value==='premium';
    form.credits.disabled=!['gift','debit'].includes(form.operation.value);
    form.credits.closest('label').hidden=premium;
    form.giftUnit.closest('.gift-duration').hidden=!premium;
    form.giftUnit.disabled=form.giftCount.disabled=!premium||!!pending;
    if(premium){
      if(pending)form.giftUnit.value=giftUnitOf(pending);
      showCounts();
    }
    form.reason.required=form.operation.value!=='gift'&&!premium;
  }
  el('walletLookup').replaceChildren(button(adminText('lookup'),async()=>{
    if(!rights.current() || !form.recipient.reportValidity())return;
    const email=form.recipient.value.trim(),generation=principalGeneration;
    let row;
    try{row=await call('walletStatus',{email});}
    catch(error){
      if(!rights.current()||generation!==principalGeneration)return;
      if(accessRevoked(error))clearPrincipalData();
      throw error;
    }
    if(rights.current()&&generation===principalGeneration&&email===form.recipient.value.trim())status(email+' · '+row.credits+' '+shopLabels['campaignShop.creditUnit']+' · '+adminText('withdrawable')+' '+row.withdrawable+
      (row.frozen?' · '+adminText('frozen'):'')+(row.payoutHold?' · '+adminText('held'):''));
  }));
  form.operation.onchange=showPending;
  form.giftUnit.onchange=showCounts;
  showPending();
  form.onsubmit=async event=>{
    event.preventDefault();
    if(submit.disabled||!rights.current())return;
    const generation=principalGeneration;
    const email=form.recipient.value.trim().toLowerCase(), credits=form.credits.disabled?0:form.credits.valueAsNumber;
    const operation=form.operation.value,reason=form.reason.value.trim();
    if(!Number.isSafeInteger(credits)||(!form.credits.disabled&&credits<1)){status(adminText('invalidCredits'));return;}
    const premium=operation==='premium',unit=form.giftUnit.value,count=Number(form.giftCount.value);
    const amount=premium?giftCountLabel(unit,count):credits?credits+' '+shopLabels['campaignShop.creditUnit']:'';
    submit.disabled=true;
    try {
      if(!pending){
        const {recipientKey}=await call('walletStatus',{email,recipientOnly:true});
        if(!rights.current()||generation!==principalGeneration)return;
        if(!recipientKey)throw Error(shopLabels['auth.errorNetworkFailed']);
        if(form.recipient.value.trim().toLowerCase()!==email||form.operation.value!==operation||
          form.reason.value.trim()!==reason||(!form.credits.disabled&&form.credits.valueAsNumber!==credits)||
          (premium&&(form.giftUnit.value!==unit||Number(form.giftCount.value)!==count)))return;
        if(!window.confirm([walletActions[operation],email,amount].filter(Boolean).join(' · ')+'?'))return;
        pending={id:crypto.randomUUID(),recipientKey,email,credits,operation,reason,...(premium&&{[unit]:count})};
      }
      sessionStorage.setItem(storageKey,JSON.stringify(pending));
      showPending();
      // A legacy retry without an account binding may only replay a receipt.
      const receipt=await call('giftCredits',{...pending,recipientKey:pending.recipientKey??''});
      sessionStorage.removeItem(storageKey);
      pending=null;
      if(!rights.current()||generation!==principalGeneration)return;
      form.reset();
      status(premium?email+' · '+giftDeadline(receipt.giftUntil):adminText('booked')+' '+receipt.balanceAfter.toLocaleString(language)+' '+shopLabels['campaignShop.creditUnit']);
      el('historyOperation').value=operation;
      resetHistory();
      await walletHistory();
    } catch(error) {
      if(['functions/not-found','functions/failed-precondition','functions/invalid-argument','functions/permission-denied'].includes(error.code)){
        sessionStorage.removeItem(storageKey);pending=null;
      }
      if(!rights.current()||generation!==principalGeneration)return;
      if(accessRevoked(error))clearPrincipalData();
      status(adminError(error));
    } finally {
      if(rights.current()&&generation===principalGeneration){showPending();submit.disabled=false;}
    }
  };
}
let declarationCursor, declarationRead=0, principalGeneration=0;
function accessRevoked(error){
  return ['permission-denied','unauthenticated'].includes(error.code?.replace(/^functions\//,''));
}
function clearPrincipalData(){
  ++principalGeneration;
  el('giftForm').reset();
  el('giftForm').querySelector('button').disabled=true;
  el('walletLookup').replaceChildren();
  resetHistory();
  clearDeclarations();
  el('feePayer').value=el('payoutFixed').value=el('payoutPercent').value='';
  el('feePolicy').textContent='';
  verifyAdminRights();
}
function clearDeclarations(){
  ++declarationRead;
  declarationCursor=undefined;
  el('requests').replaceChildren();
  el('declarationActions').replaceChildren();
}
async function declarationRequest(rights,input){
  if(!rights?.current()||rights.role!=='principal')return;
  try{
    const result=await invoke('manageLegalDeclarations',input);
    if(rights.current())return result;
  }catch(error){
    if(!rights.current())return;
    if(accessRevoked(error)){
      clearPrincipalData();
    }
    throw error;
  }
}
async function declarations(more=false){
  const box=el('requests'), controls=el('declarationActions');
  const rights=adminRights,read=++declarationRead;
  if(!controls.childElementCount)controls.append(button(shopLabels['avatars.refreshTooltip'],()=>declarations()));
  const page=await declarationRequest(rights,{action:'list',lang:language,...(more&&{after:declarationCursor})});
  if(!page||read!==declarationRead)return;
  if(!more)box.replaceChildren();
  for(const row of page.items){
    const item=node('article'),details=node('p',row.text);
    details.style.whiteSpace='pre-line';item.append(details);
    item.dataset.declaration=row.id;
    if(row.handled||rights.handled?.has(row.id))item.append(node('p',adminText('handled')));
    else item.append(button(adminText('mark'),async()=>{
      const pending=rights.pendingMarks??=new Set();
      if(pending.has(row.id)||!window.confirm(adminText('markConfirm')))return;
      pending.add(row.id);
      const generation=principalGeneration;
      try{
        if(await declarationRequest(rights,{action:'handled',id:row.id})&&generation===principalGeneration){
          (rights.handled??=new Set()).add(row.id);
          const current=[...box.children].find(entry=>entry.dataset.declaration===row.id);
          current?.querySelector('button')?.replaceWith(node('p',adminText('handled')));
        }
      }finally{pending.delete(row.id);}
    }));
    box.append(item);declarationCursor=row.id;
  }
  if(!box.children.length)box.append(node('p',adminText('noDeclarations')));
  controls.replaceChildren(button(shopLabels['avatars.refreshTooltip'],()=>declarations()));
  if(page.more)controls.append(button(shopLabels['timelineAd.more'],()=>declarations(true)));
}
el('accountErasure').append(button(adminText('checkAccount'),async()=>{
  const owner=currentUser;
  const email=el('eraseEmail').value.trim();
  const target=await invoke('manageAccountErasure',{action:'lookup',email});
  if(currentUser!==owner || el('eraseEmail').value.trim()!==email)return;
  if(!window.confirm(shopLabels['adminComments.confirmAccount'].replace('{account}',()=>target.email+' ('+target.uid+')')))return;
  await invoke('manageAccountErasure',{action:'erase',email,confirmedUid:target.uid});
  if(currentUser!==owner)return;
  el('eraseEmail').value='';
  status(adminText('requested'));
  el('accountErasure').append(button(adminText('checkErasure'),async b=>{
    const result=await invoke('manageAccountErasure',{action:'status',uid:target.uid});
    if(currentUser!==owner)return;
    status(result.state==='done'?adminText('deleted'):adminText('deleting'));
    if(result.state==='done')b.remove();
  }));
}));
let adminRights;
let deletedPage = 0;
const deletedList = el('deletedList'), deletedPages = el('deletedPages');
const dispute=el('disputeLookup'), disputedAccount=dispute.elements.namedItem('account');
const caseNumber=dispute.elements.namedItem('caseId'), disputeResult=el('disputeResult');
const contactButton=dispute.querySelector('button');
const adminCopy=key=>shopLabels['adminComments.'+key];
const dateTime=stamp=>new Date(stamp).toLocaleString(language);
let disputeVersion=0, openHistory, disputeExpiry;
// A page left open across a deadline must not keep showing the expired response.
function untilExpiry(at,close){
  let timer;
  function check(){
    const remaining=at-Date.now();
    if(!(remaining>0)){close();return;}
    timer=setTimeout(check,Math.min(remaining,2147483647));
  }
  check();
  return ()=>clearTimeout(timer);
}
function clearDispute(){
  ++disputeVersion;
  disputeExpiry?.();
  disputeResult.replaceChildren();
  contactButton.disabled=false;
}
function closePrivateInfo(){
  openHistory?.close();
  clearDispute();
}
dispute.oninput=clearDispute;
dispute.onsubmit=async event=>{
  event.preventDefault();
  const rights=adminRights, account=disputedAccount.value.trim(), caseId=caseNumber.value.trim();
  if(!rights?.platformAdmin || !rights.current() || contactButton.disabled || !account || !caseId)return;
  clearDispute();
  const version=disputeVersion;
  const valid=()=>rights.current() && version===disputeVersion && !dispute.hidden && !el('roles').hidden;
  contactButton.disabled=true;
  disputeResult.textContent=shopLabels['creatorAd.loading'];
  try{
    const reply=await invoke('moderateAvatar',{action:'businessDeleted',account,caseId});
    if(!valid())return;
    if(!reply.commentContact && !reply.items.length){disputeResult.textContent=adminCopy('noBusiness');return;}
    disputeResult.replaceChildren(node('p',adminCopy('reference')+' · '+reply.uid),
      node('small',adminText('deleted')+' '+dateTime(reply.deletedAtMs)));
    if(reply.commentContact){
      const card=node('article');
      card.append(node('strong',adminCopy('commentContact')));
      for(const field of [reply.commentContact.name,reply.commentContact.email]){
        if(field)card.append(node('bdi',field));
      }
      disputeResult.append(card);
    }
    for(const entry of reply.items){
      const card=node('article');
      const heading=entry.role==='seller'?adminText('sale'):shopLabels['payment.purchases'];
      card.append(node('strong',heading),node('small',dateTime(entry.transactionAtMs)+' · '+entry.reference.split('/')[1]));
      for(const field of [entry.name,entry.email,entry.phone]){
        if(field)card.append(node('bdi',field));
      }
      card.append(node('small',adminCopy('expires')+' · '+dateTime(entry.expiresAtMs)));
      disputeResult.append(card);
    }
    disputeResult.append(button(shopLabels['campaignShop.close'],clearDispute));
    if(reply.items.length)disputeExpiry=untilExpiry(Math.min(...reply.items.map(entry=>entry.expiresAtMs)),clearDispute);
  }catch(error){
    if(valid())disputeResult.textContent=adminError(error);
  }finally{if(valid())contactButton.disabled=false;}
};
function historyInfo(header,item,held,current){
  const info=node('button','i'),popup=node('span');
  header.className='author-line';
  popup.className='history-popup';popup.hidden=true;
  popup.setAttribute('role','status');
  info.className='history-info';info.type='button';
  info.setAttribute('aria-label',adminCopy('history'));
  info.setAttribute('aria-expanded','false');
  let pinned=false;
  function show(){
    if(!current() || !adminRights?.platformAdmin || el('roles').hidden || !popup.hidden)return;
    openHistory?.close();
    const view=openHistory={header,close(){
      if(openHistory!==view)return;
      openHistory=undefined;pinned=false;
      popup.hidden=true;popup.replaceChildren();
      info.setAttribute('aria-expanded','false');
    }};
    popup.hidden=false;info.setAttribute('aria-expanded','true');
    const entries=node('span'),controls=node('span'),details=node('span');
    popup.replaceChildren(node('strong',adminCopy('history')),entries,controls,details);
    async function load(after){
      controls.textContent=shopLabels['creatorAd.loading'];
      try{
        const data=await invoke('moderateAvatar',{action:'historyDeleted',held,path:item.path,after});
        if(!current() || openHistory!==view || !header.isConnected)return;
        controls.replaceChildren();
        if(!data.reference){
          entries.textContent=adminCopy('noHistory');details.replaceChildren();return;
        }
        if(!after){
          if(data.nameAtPost)entries.append(node('small',adminCopy('atPost')+' · '+dateTime(data.atMs)),node('bdi',data.nameAtPost));
          else entries.append(node('small',adminCopy('noHistory')));
          details.append(node('small',adminCopy('reference')+' · '+data.reference),
            button(adminCopy('contacts'),()=>{
              if(!current() || openHistory!==view)return;
              view.close();clearDispute();dispute.reset();
              disputedAccount.value=data.reference;caseNumber.focus();
            }));
        }
        for(const row of data.items)entries.append(node('small',dateTime(row.atMs)),node('bdi',row.name));
        if(data.next)controls.append(button(shopLabels['timelineAd.more'],()=>load(data.next)));
      }catch(error){
        if(current() && openHistory===view)
          controls.replaceChildren(adminError(error),' ',button(shopLabels['offer.retry'],()=>load(after)));
      }
    }
    load(null);
  }
  info.onpointerenter=event=>{if(event.pointerType==='mouse')show();};
  info.onclick=()=>{
    if(pinned){openHistory?.close();return;}
    show();pinned=!popup.hidden;
  };
  header.onpointerleave=()=>{if(!pinned && !popup.hidden && !header.contains(document.activeElement))openHistory?.close();};
  header.onkeydown=event=>{
    if(event.key==='Escape' && !popup.hidden){openHistory?.close();info.focus();}
  };
  header.onfocusout=event=>{
    if(event.relatedTarget && !header.contains(event.relatedTarget) && !popup.hidden)openHistory?.close();
  };
  header.append(info,popup);
}
document.addEventListener('pointerdown',event=>{
  if(openHistory && !openHistory.header.contains(event.target))openHistory.close();
});
window.addEventListener('pagehide',closePrivateInfo);
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)closePrivateInfo();
});
function resetDeletedComments() {
  openHistory?.close();
  ++deletedPage;
  deletedList.replaceChildren();
  deletedPages.replaceChildren();
}
async function loadDeletedComments(held,after=null) {
  const rights=adminRights;
  if(!rights?.platformAdmin)return;
  if(!after) {
    if(deletedList.querySelector('textarea[data-dirty]') && !confirm(shopLabels['adminComments.discard']))return;
    resetDeletedComments();
  }
  const page=deletedPage;
  const current=()=>rights===adminRights && rights.current() && page===deletedPage;
  const result=await invoke('moderateAvatar',{action:'listDeleted',held,after});
  if(!current())return;
  for(const item of result.items){
    const card=node('article');
    const stamp=item.createdAt?new Date(item.createdAt).toLocaleString(language):'';
    const location=item.path.split('/');
    const context=[stamp,held?shopLabels['access.held']:'',
      shopLabels['moments.avatar']+' '+location[1],location[3]==='feed'?'':'Circle',location[5]].filter(Boolean).join(' · ');
    const original=node('p',item.text);
    original.style.whiteSpace='pre-wrap';
    const label=node('label',shopLabels['feed.adminNote']);
    const note=node('textarea'),actions=node('div'),response=node('span');
    note.rows=3;note.maxLength=1200;note.value=item.note;
    label.append(note);actions.className='actions';response.setAttribute('role','status');
    const update=()=>{
      const dirty=note.value.trim()!==item.note;
      note.toggleAttribute('data-dirty',dirty);
      save.disabled=!dirty;response.textContent='';
    };
    const save=node('button',shopLabels['creatorLanding.save']);
    const remove=node('button',shopLabels['avatars.details.delete']);
    save.type=remove.type='button';
    async function apply(deleting){
      if(!current() || note.readOnly || (deleting?remove:save).disabled)return;
      if(deleting && !confirm(shopLabels['access.deleteComment']+'\n\n'+item.text))return;
      const value=note.value.trim();
      if(!deleting && !value && !confirm(shopLabels['adminComments.removeNote']))return;
      save.disabled=remove.disabled=note.readOnly=true;
      response.textContent='';
      try{
        const reply=await invoke('moderateAvatar',{action:deleting?'deleteDeleted':'noteDeleted',
          held,path:item.path,version:item.version,...(!deleting&&{note:value})});
        if(!current())return;
        if(deleting){
          clearDispute();
          if(openHistory && card.contains(openHistory.header))openHistory.close();
          card.remove();
          if(!deletedList.childElementCount&&!deletedPages.childElementCount)
            deletedList.append(node('p',shopLabels['access.empty']));
          return;
        }
        item.version=reply.version;item.note=note.value=value;
        update();response.textContent=shopLabels['adminComments.saved'];
      }catch(error){
        if(current())response.textContent=error.code==='functions/aborted'?shopLabels['adminComments.changed']:adminError(error);
      }finally{
        if(current()){
          remove.disabled=note.readOnly=false;
          save.disabled=note.value.trim()===item.note;
        }
      }
    }
    note.oninput=update;save.onclick=()=>apply(false);remove.onclick=()=>apply(true);update();
    actions.append(save,remove,response);
    const header=node('p');
    if(item.displayName)header.append(node('strong',item.displayName),' ');
    historyInfo(header,item,held,current);
    header.append(node('small',shopLabels['feed.deletedUser']),' · '+context);
    card.append(header,original,label,actions);deletedList.append(card);
  }
  deletedPages.replaceChildren();
  if(!deletedList.childElementCount)deletedList.append(node('p',shopLabels['access.empty']));
  if(result.next)deletedPages.append(button(shopLabels['timelineAd.more'],()=>loadDeletedComments(held,result.next)));
}
el('deletedFilters').append(
  button(shopLabels['feed.comments'],()=>loadDeletedComments(false)),
  button(shopLabels['access.held'],()=>loadDeletedComments(true)));
let checkingRights;
function verifyAdminRights(){
  const saved=adminRights;
  if(!saved||checkingRights||document.hidden)return;
  checkingRights=saved.user.getIdTokenResult(true).then(async token=>{
    if(adminRights!==saved)return;
    const {role}=await call('role');
    if(adminRights!==saved)return;
    if(role!==saved.role || (role==='principal'||token.claims.isAdmin===true)!==saved.platformAdmin){
      clearAdminSession();
      location.reload();
    }else if(role==='principal'&&!el('walletLookup').childElementCount){
      enableCreditGifts(saved.user);
      el('giftForm').querySelector('button').disabled=false;
    }
  }).catch(()=>{
    if(adminRights!==saved)return;
    clearAdminSession();
    status(shopLabels['auth.errorNetworkFailed']);
    el('status').append(button(shopLabels['campaignShop.retryTranslation'],()=>location.reload()));
  }).finally(()=>{checkingRights=null;});
}
document.addEventListener('visibilitychange',verifyAdminRights);
window.addEventListener('pageshow',event=>{if(event.persisted)verifyAdminRights();});
function setAdminFooter(user){
  const home=el('userHome');
  home.title=shopLabels['ghost.userView'];
  el('adminFooter').hidden=!user;
  home.onclick=user?()=>enterUserView(user):null;
}
// The search has no campaign dependency. Editor routes and the previous-round
// picker share one initialization per authorized session.
function prepareCampaign(){
  const rights=adminRights;
  if(!rights?.current()||rights.role==='none')throw Error(shopLabels['auth.errorNetworkFailed']);
  return rights.campaign??=Promise.all([loadTemplates(),loadPrices(),curator.localize()]).then(async()=>{
    if(!rights.current())return;
    const {user}=rights;
    draftKey='hauau.campaignDraft.'+user.auth.app.options.projectId+'.'+user.uid;
    await restoreDraft(rights);
    if(rights.current())rights.campaignReady=true;
  }).catch(error=>{rights.campaign=null;throw error;});
}
adminSession(async (user,authenticated)=>{
  let rights;
  const current=()=>authenticated()&&(!rights || rights===adminRights);
  const {role}=await call('role');if(!current())return;
  const platformAdmin=role==='principal'||(await user.getIdTokenResult(true)).claims.isAdmin===true;
  if(!current())return;
  if(role==='none'&&!platformAdmin){location.replace('/');return;}
  if(!['none','principal','admin'].includes(role))throw Error(shopLabels['auth.errorNetworkFailed']);
  rights=adminRights={user,role,platformAdmin,current};
  el('accountEmail').textContent=user.email||'';
  setAdminFooter(role==='principal'?user:null);
  el('deletedAuthors').hidden=dispute.hidden=!platformAdmin;
  el('appoint').closest('.block').hidden=role!=='principal';
  currentUser=user.uid;
  el('adminLabel').hidden=false;el('account').hidden=false;
  if(role==='none'){
    el('menuToggle').hidden=true;
    el('tabs').replaceChildren(actionLink(adminText('manage'),'#roles'));
    el('desk').hidden=false;await showRoute();return;
  }
  ghostSession=user;
  document.title=el('adminLabel').textContent+' · hauau';
  connections.session(user.uid,user.auth.app.options.projectId);
  if(role==='principal'){enableCreditGifts(user);el('timelinePackage').hidden=false;}
  el('tabs').replaceChildren();
  for(const [id,label] of Object.entries(tabNames)){
    if((id==='roles'&&!platformAdmin)||(['gifts','declarations','ghost'].includes(id)&&role!=='principal'))continue;
    const link=actionLink(label,'#'+id);link.prepend(navIcon(id));el('tabs').append(link);
  }
  el('desk').hidden=false;el('menuToggle').hidden=false;await showRoute();
  if(!current()||!rights.campaignReady)return;
  const back=previewReturn(draftKey);
  if(back&&(back.campaignId||back.draft===draft)&&!el('previewDialog').open){
    if(back.campaignId){
      const campaign=overviewCampaigns.find(c=>c.id===back.campaignId)||
        (await call('dashboard',{id:back.campaignId})).campaigns.find(c=>c.id===back.campaignId);
      if(!current())return;
      if(campaign)showPreview(campaign.page,campaign.items,campaign.seatLimit??4,back);
    }else{
      const count=Number(el('seatLimit').value);
      showPreview(back.design||page(true),draftMedia.seats(count),count,back);
    }
  }
},shopLabels,clearAdminSession,verifyAdminRights);

function clearAdminSession(){
  adminRights=undefined;
  clearDeclarations();
  resetDeletedComments();clearDispute();dispute.reset();
  el('deletedAuthors').hidden=dispute.hidden=true;
  ++overviewGeneration;overviewRequest=null;overviewLoaded=false;overviewCampaigns=[];el('bookings').replaceChildren();
  el('desk').hidden=true;el('menuToggle').hidden=true;el('adminLabel').hidden=true;
  currentUser=undefined;ghostSession=null;setAdminFooter(null);
  el('timelinePackage').hidden=true;priceForm.reset();fanForm.reset();timelinePriceVersion=fanLimits=pricingRequest=undefined;pendingTemplateId=null;
  el('ghostAvatar').replaceChildren();el('ghostLabels').replaceChildren();
  musicPolicy.reset();
  historyFilters.reset();
  resetHistory();
  el('giftForm').reset();el('giftForm').querySelector('button').disabled=false;
  chatAdStats.reset();
  curator.resetPreview();clips.reset();connections.reset();
  for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();
}
