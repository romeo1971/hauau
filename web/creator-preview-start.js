import {renderEdition} from './campaign-templates.js';
import {previewTextColors} from './creator-text-colors.js?v=6';
import {campaignCart} from './campaign-cart.js';
import {thumbnail} from './campaign-checkout-preview.js?v=4';

export const raster=value=>typeof value==='string'&&value.length<=250000&&/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(value);

// The rendered tile may outlive a cancelled version check. Reuse its small
// derivative directly. Safari exported much larger PNGs for requested WebP.
export function reloadImage(tile,limit){
  if(!tile)return;
  if((!tile.hasAttribute('data-full-photo')||tile.hasAttribute('data-retained'))&&raster(tile.src))return tile.src;
  const image=thumbnail({},null,limit,tile,'image/jpeg');
  if(raster(image))return image;
  if(limit>320){
    const smaller=thumbnail({},null,limit>512?512:320,tile,'image/jpeg');
    if(raster(smaller))return smaller;
  }
}

// A one-use visual handoff. No audio, original files, download links or seller data.
export function rememberStart({project,uid,id,revision,design,media,edition,labels,editorLabels,previews,editor}){
  const key='hauau.creatorPreview.reload';
  sessionStorage.removeItem(key);
  const route=parent.location.hash;
  if(!route.startsWith('#/creator-landing.html?')||new URLSearchParams(route.split('?')[1]).get('page')!==id)return;
  const config=JSON.parse(parent.document.getElementById('hauau-firebase-release')?.textContent||'null');
  const account=JSON.parse(localStorage.getItem('hauau.profile.login.'+project));
  if(config?.options.projectId!==project||account?.member!==true||account.uid!==uid||account.project!==project||!Number.isSafeInteger(account.login))return;
  const login=JSON.stringify({project,uid,login:account.login});
  const base={at:Date.now(),format:1,route,login,revision};
  if(editor){
    sessionStorage.setItem(key,JSON.stringify({...base,title:document.title,editor}));
    return;
  }
  const products=edition.querySelectorAll('.shop-product');
  const tabs=edition.querySelectorAll('.shop-tab');
  const items=media.map((item,index)=>{
    if(!item)return null;
    const {avatarId,documentId,mediaId,version,mediaType,name,publicName,cents,currency,creditPriceEurCents,caption,explicitContent,bundleOnly}=item;
    const photo=previews.photo(item);
    const image=raster(photo?.url)?photo.url:reloadImage(tabs[index]?.querySelector('img,canvas'),448)||item.thumbnail;
    const active=products[index]?.querySelector(':scope:not([hidden]) [data-full-photo]');
    const questions=item.questions.map(({question,answer,audio})=>({question,answer,audio:audio===true}));
    return {avatarId,documentId,mediaId,version,mediaType,name,publicName,cents,currency,creditPriceEurCents,caption,explicitContent,bundleOnly,
      thumbnail:raster(image)?image:undefined,display:reloadImage(active,896),
      displayVersion:active?.dataset.displayVersion,photoVersion:photo?.version,questions};
  });
  const messages=Object.fromEntries(Object.entries(labels).filter(([key])=>key.startsWith('campaignShop.')||key==='locale'));
  const bar=edition.closest('dialog').querySelector('.dialog-bar');
  const title=bar.querySelector('strong').textContent,close=bar.querySelector('[data-close]').textContent;
  const colorLabels=Object.fromEntries([...bar.querySelectorAll('button[id],#previewPalette span')].map(el=>[el.id,el.textContent]));
  const controlMessages=Object.fromEntries(['campaignLook.portrait','campaignLook.landscape','creatorLanding.adjustTextColors',
    'creatorLanding.maxTextContrast','creatorLanding.textAnalysisError'].map(key=>[key,editorLabels[key]]));
  const {scene,background,landscapeBackground,colors,textColors,landscapeTextColors}=design.look;
  const look={scene,colors,textColors,landscapeTextColors,background:raster(background)?background:undefined,
    landscapeBackground:raster(landscapeBackground)?landscapeBackground:undefined,
    lead:edition.querySelector('.shop-lead').textContent.trimEnd(),accentText:edition.querySelector('.shop-head-copy em').textContent};
  const description=edition.querySelector('.shop-head-copy p').textContent;
  sessionStorage.setItem(key,JSON.stringify({...base,items,look,description,
    title,close,colorLabels,controlMessages,messages,flag:edition.querySelector('.shop-language-field span')?.textContent,dir:edition.dir}));
}

export function paintPrevious(item,sleeve,paintArtwork){
  const display=raster(item?.display);
  if(!display&&!raster(item?.thumbnail))return;
  const image=document.createElement('img');image.alt='';image.src=display?item.display:item.thumbnail;
  if(display){
    image.dataset.fullPhoto='';image.dataset.retained='';
    if(item.displayVersion)image.dataset.displayVersion=item.displayVersion;
  }
  sleeve.replaceChildren(image);
  // A full-size card and its cropped tab can have different artwork.
  if(display&&raster(item.thumbnail)){
    const tabImage=new Image();tabImage.alt='';tabImage.src=item.thumbnail;paintArtwork(tabImage);
  }else paintArtwork(image);
  return image;
}

export function paintStart(frame,state=frame.creatorStart,dismiss=frame.dismiss){
  const document=frame.contentDocument;
  const {items,view,look,messages}=state;
  if([look.background,look.landscapeBackground].some(value=>value&&!raster(value))||!Array.isArray(items)||items.length>4||
    items.some(item=>item?.thumbnail&&!raster(item.thumbnail)))throw Error();
  if(look.colors&&!look.colors.every(color=>/^#[0-9a-f]{6}$/i.test(color)))throw Error();
  const dialog=document.getElementById('ownerPreviewDialog');
  dialog.querySelector('strong').textContent=state.title;
  const close=dialog.querySelector('[data-close]');close.textContent=state.close;
  for(const el of dialog.querySelectorAll('.dialog-bar button[id],.dialog-bar small,#previewPalette span')){
    el.textContent=state.colorLabels?.[el.id]||el.textContent;
  }
  close.onclick=dismiss;
  dialog.oncancel=event=>{event.preventDefault();close.click();};
  const basket=campaignCart({labels:messages,selected:new Set(view.selected),onChange:set=>{view.selected=[...set];}});
  const edition=renderEdition({look,description:state.description},items.map(item=>item&&{...item,thumbnail:undefined}),{
    pageKind:'creator',creatorName:items.find(i=>i?.publicName)?.publicName,labels:messages,preview:true,places:items.length,
    initialSlot:view.active,language:{},answerAudio:()=>{},actions:args=>{
      const {item,card,sleeve}=args;
      paintPrevious(items[args.index],sleeve,args.paintArtwork);
      const cover=document.createElement('button');cover.className='release-cover-link';cover.append(sleeve);card.append(cover);
      if(Number.isSafeInteger(item.cents)&&item.currency)basket.action(args);
    }
  });
  edition.lang=view.locale;edition.dir=state.dir;
  const flag=document.createElement('span');flag.className='shop-language-field';flag.append(document.createElement('span'));flag.firstChild.textContent=state.flag||'';
  edition.querySelector('.shop-hero-actions').append(flag);
  basket.mount(edition,view.cartExpanded);
  document.getElementById('ownerPreviewBody').replaceChildren(edition);
  const tabs=[...edition.querySelectorAll('.shop-tab')];
  const targets=['.basket-checkout','.shop-listen','.release-cover-link','.shop-drop','.shop-clear','.shop-legal a','.shop-brand'];
  edition.addEventListener('click',event=>{
    const selector=targets.find(s=>event.target.closest(s)),action=selector&&event.target.closest(selector);
    if(action){
      event.preventDefault();event.stopPropagation();
      state.request={selector,index:[...edition.querySelectorAll(selector)].indexOf(action)};
    }else state.request=undefined;
  },true);
  edition.addEventListener('click',()=>{
    view.active=tabs.findIndex(tab=>tab.getAttribute('aria-pressed')==='true');
    view.cartExpanded=edition.querySelector('.shop-cart-toggle').getAttribute('aria-expanded')==='true';
  });
  // The preceding build supplied the visible labels but no separate control catalog.
  const labels=state.controlMessages||{
    'campaignLook.portrait':state.colorLabels.textColorFormat,'campaignLook.landscape':state.colorLabels.textColorFormat,
    'creatorLanding.adjustTextColors':state.colorLabels.adjustTextColors
  };
  if(!state.controlMessages){
    document.getElementById('previewGradientLabel').textContent=state.colorLabels.previewAccentLabel;
    document.getElementById('previewStartLabel').textContent=state.colorLabels.previewAccentLabel;
  }
  const controls=previewTextColors({edition,look,labels,steps:view.colorSteps});
  const capture=()=>{view.colorSteps=controls.steps();view.scrollTop=dialog.scrollTop;};
  if(state===frame.creatorStart)frame.capture=capture;
  dialog.showModal();
  edition.querySelectorAll('.shop-answer').forEach((answer,i)=>{if(view.answers?.[i]!=null)answer.open=view.answers[i];});
  edition.addEventListener('toggle',event=>{
    if(event.target.matches('.shop-answer'))view.answers=[...edition.querySelectorAll('.shop-answer')].map(answer=>answer.open);
  },true);
  dialog.scrollTop=view.scrollTop;
  frame.style.visibility='visible';
  return {capture,dispose:controls.dispose};
}
