import {call,node,button,actionLink,status} from './promotion-client.js';
import {campaignError} from './campaign-language.js';
import {applicationView,formKey} from './campaign-application-view.js?offers=2';
import {genres,genreName} from './campaign-templates.js';

export function pastCampaigns(i,labels){
  const t=k=>labels['offer.'+k];
  if(!i.history?.length)return null;
  const details=node('details');details.className='media-history';
  const now=Date.now(),previous=i.history.filter(c=>c.end<=now).length;
  details.append(node('summary',previous?t('history')+' · '+previous:i.history.some(c=>c.start<=now)?t('current'):t('confirmed')));
  for(const c of i.history){
    const when=new Date(c.start).toLocaleDateString(document.documentElement.lang);
    details.append(node('p',c.title+' · '+when+' · '+(c.end<=now?labels['creatorAd.finished']:c.start>now?t('booked'):t('running'))));
  }
  return details;
}
// The server checks ownership on each page. Only compact, unchanged rows
// from this exact cursor can be reused. Older servers return full rows.
async function readAll(action,pages,avatarId,current=()=>true){
  const rows=[];let cursor;
  do{
    const key=JSON.stringify([action,avatarId,cursor]),saved=pages.get(key);
    const params=avatarId?{avatarId,cursor:cursor||null}:cursor?{after:cursor}:{};
    const p=await call(action,{...params,formCopy:true,...(saved&&{knownRevision:saved.revision})});
    if(!current())return;
    if(p.items===null&&saved&&saved.revision===p.revision)rows.push(...saved.items);
    else{
      rows.push(...p.items);
      if(p.revision)pages.set(key,{revision:p.revision,items:p.items});
    }
    cursor=p.next;
  }while(cursor);
  return rows;
}

export function ownerApplications(labels,user,current){
  const project=user.auth?.app?.options?.projectId,login=Date.parse(user.metadata?.lastSignInTime);
  const scope=JSON.stringify({project,uid:user.uid,login});
  const handoff=parent.hauauOfferStart;
  const saved=handoff?.login===scope&&handoff.valid()?handoff.saved:null;
  const choice=saved?.choice||{},pages=new Map(saved?.pages||[]);
  const styles=genres.map(g=>g.id),t=k=>labels['offer.'+k];
  const {section,edit,toggle,content,artist,media,style,history,send,submitted}=applicationView(labels,styles,choice);
  let items=[],requests=[],generation=0,busy=false,loaded=false,loading=false;
  const selected=()=>media.value!==''?items[Number(media.value)]:null;

  // Keep the active tab's input only. Never persist an action, invitation,
  // price, signature or permission. Closed forms do not start any reads.
  section.remember=()=>{
    if(!current()||!section.isConnected||!Number.isSafeInteger(login)||!project||
      window.frameElement?.getAttribute('data-hauau-owner-active')!=='true'||parent.startupMemberLogin?.()!==scope)return;
    const route=parent.location.hash;
    if(route.split('?')[0]!=='#/promotion.html'||
      [...new URLSearchParams(route.split('?')[1]).keys()].some(k=>!['ui','lang'].includes(k)))return;
    const copy=Object.fromEntries(Object.entries(labels).filter(([k])=>k.startsWith('genre.')||
      ['campaign.offers','creatorLanding.heading','creatorLanding.avatar','creatorAd.loading','offer.request','offer.suggest',
       'offer.info','offer.chooseGenre','offer.genre','offer.media','offer.chooseMedia','offer.send','offer.empty',
       'campaignShop.imprint','campaignShop.terms','campaignShop.privacy'].includes(k)));
    const state={route,login:scope,departed:Date.now(),scroll:scrollY,labels:copy,styles,
      choice:{...choice,open:!content.hidden,sectionHeight:section.getBoundingClientRect().height,genre:style.value},empty:!!document.querySelector('[data-offers-empty]')};
    try{
      sessionStorage.setItem(formKey,JSON.stringify(state));
      const data=JSON.stringify({...state,pages:[...pages]});
      if(data.length<300000)sessionStorage.setItem(formKey,data);
    }catch{/* The compact selection can survive a full session store. */}
  };
  function gates(){
    const item=selected();
    const existing=item&&requests.some(r=>r.genre===style.value&&r.version===item.version&&r.state==='open');
    send.disabled=busy||!style.value||!item||!!existing;
    send.textContent=existing?t('sent'):t('send');
    const badge=item&&pastCampaigns(item,labels);history.replaceChildren(...(badge?[badge]:[]));
  }
  send.onclick=async()=>{
    const item=selected();if(send.disabled||!item||busy||!current())return;
    busy=true;artist.disabled=media.disabled=style.disabled=send.disabled=true;status('');
    try{
      const r=await call('applyForCampaign',{genre:style.value,item:{avatarId:item.avatarId,mediaId:item.mediaId,documentId:item.documentId,mediaType:item.mediaType,version:item.version}});
      if(!current())return;
      if(r.state==='open'){
        requests=requests.filter(row=>row.genre!==style.value||row.version!==item.version);
        requests.push({requestId:r.id,state:'open',name:item.name,owner:choice.owner,version:item.version,genre:style.value,at:Date.now()});
        showRequests();
      }
      const latest=await readAll('myApplications',pages,undefined,current);
      if(!current())return;
      requests=latest;
      showRequests();status(r.state==='invited'?t('already'):t('received'));
    }catch(e){
      if(!current())return;
      if(e.code==='functions/aborted'){status(t('changed'));await load();}
      else status(campaignError(e,labels));
    }
    finally{busy=false;artist.disabled=media.disabled=style.disabled=false;gates();}
  };
  function showRequests(){
    submitted.replaceChildren();
    if(requests.length)submitted.append(node('h3',t('requests')));
    for(const r of [...requests].sort((a,b)=>b.at-a.at)){
      const row=node('article');row.append(node('strong',r.name),node('p',r.owner+' · '+genreName(r.genre,labels)+' · '+t(r.state)));
      if(r.state==='invited')row.append(actionLink(t('openInvite'),'/promotion.html?offer='+encodeURIComponent(r.campaignId)));
      if(r.state==='open')row.append(button(t('withdraw'),async()=>{
        if(busy||!current()||!requests.includes(r)||!window.confirm(t('withdrawConfirm')))return;
        busy=true;gates();
        try{
          await call('withdrawApplication',{id:r.requestId});
          if(current()){r.state='withdrawn';showRequests();}
        }catch(e){
          if(!current())return;
          if(!['functions/aborted','functions/failed-precondition'].includes(e.code))throw e;
          const latest=await readAll('myApplications',pages,undefined,current);
          if(current()){requests=latest;showRequests();status(t('changed'));}
        }finally{busy=false;if(current())gates();}
      }));
      submitted.append(row);
    }
  }

  function chooseItem(){
    const item=selected();
    choice.name=item?.name;choice.version=item?.version;
    gates();
  }
  async function load(){
    const token=++generation,avatarId=artist.value;
    const active=()=>token===generation&&current();
    if(choice.avatarId!==avatarId){
      choice.name=choice.version=undefined;
      for(const key of pages.keys())if(JSON.parse(key)[0]==='myCampaignMedia')pages.delete(key);
    }
    choice.avatarId=avatarId;choice.owner=artist.selectedOptions[0]?.text;
    items=[];media.disabled=true;retry.hidden=true;
    if(!choice.name)media.replaceChildren(new Option(labels['creatorAd.loading'],''));
    gates();
    try{
      const rows=await readAll('myCampaignMedia',pages,avatarId,active);
      if(!active())return;
      items=rows;
      media.replaceChildren(new Option(rows.length?t('chooseMedia'):t('noMedia'),''),...rows.map((i,n)=>new Option(i.name,String(n))));
      const index=choice.version?items.findIndex(i=>i.version===choice.version):-1;
      media.value=index<0?'':String(index);media.disabled=false;chooseItem();
    }catch(e){
      if(!active())return;
      if(/permission-denied|not-found|unauthenticated/.test(e.code)){
        pages.clear();choice.name=choice.version=choice.owner=choice.avatarId=undefined;
        artist.replaceChildren();loaded=false;
      }
      media.replaceChildren(new Option(t('loadingError'),''));
      status(campaignError(e,labels));retry.hidden=false;
    }
  }
  async function open(){
    if(loading||loaded||!current())return;
    loading=true;retry.hidden=true;
    try{
      const [avatars,rows]=await Promise.all([readAll('myAvatars',pages,undefined,current),readAll('myApplications',pages,undefined,current)]);
      if(!current())return;
      if(!avatars.length){
        pages.clear();choice.name=choice.version=choice.owner=choice.avatarId=undefined;
        content.replaceChildren(node('p',t('noAvatar')));loaded=true;return;
      }
      requests=rows;
      artist.replaceChildren(...avatars.map(i=>new Option(i.owner,i.avatarId)));
      if(avatars.some(a=>a.avatarId===choice.avatarId))artist.value=choice.avatarId;
      artist.disabled=false;loaded=true;showRequests();await load();
    }catch(e){
      if(!current())return;
      if(/permission-denied|not-found|unauthenticated/.test(e.code)){
        pages.clear();choice.name=choice.version=choice.owner=choice.avatarId=undefined;
        artist.replaceChildren();media.replaceChildren();
      }
      status(campaignError(e,labels));retry.hidden=false;
    }finally{loading=false;section.style.minHeight='';}
  }
  const retry=button(labels['offer.retry'],()=>loaded?load():open());retry.hidden=true;
  content.insertBefore(retry,send);
  artist.onchange=load;media.onchange=chooseItem;style.onchange=gates;
  toggle.onclick=()=>{section.style.minHeight='';content.hidden=!content.hidden;if(!content.hidden)void open();};
  if(!content.hidden)void open();
  if(saved){
    const scroll=handoff.box.ownerDocument===document?window.scrollY:handoff.box.parentElement?.scrollTop??saved.scroll;
    requestAnimationFrame(()=>{
      if(!section.isConnected||!current())return;
      window.scrollTo(0,scroll);
      if(saved.edit)edit.click();
    });
  }
  handoff?.finish();
  return section;
}
