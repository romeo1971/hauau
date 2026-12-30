import {paintLook,sceneFor,sceneUrl,analyzeScene,defaultLead,defaultAccent} from './campaign-look.js';
import {themePreset} from './campaign-themes.js';
import {landingCatalog,landingDirection} from './campaign-language.js';

// A saved campaign keeps its edition and custom copy for the lifetime of its offer.
const styles = [
  {id:'pop', photo:0, ink:'#431029', paper:'#fff1e8', accent:'#ff659f', editions:['Pop Panorama','Pink Room','Studio Diary']},
  {id:'hiphop', photo:1, ink:'#321c14', paper:'#f9e5c7', accent:'#ff9a4e', editions:['Block Party','After Hours','Beat Journal']},
  {id:'electronic', photo:2, ink:'#062a34', paper:'#dff7f4', accent:'#68f0cd', editions:['Signal Field','Night Circuit','Patch Notes']},
  {id:'rock', photo:3, ink:'#29252b', paper:'#f3eddf', accent:'#f08045', editions:['Amplifier','Backstage','Tour Diary']},
  {id:'jazz', photo:4, ink:'#392319', paper:'#f7ead3', accent:'#eeb659', editions:['Blue Hour','Late Session','Liner Notes']},
  {id:'classical', photo:5, ink:'#302724', paper:'#f7f1e6', accent:'#d9ac75', editions:['Kammermusik','Abendkonzert','Salon Edition']},
];
// Additional styles reuse existing artwork, but keep their own stable preset IDs.
const families={
  schlager:'pop',disco:'pop',dance:'electronic',house:'electronic',techno:'electronic',trance:'electronic',
  drumandbass:'electronic',metal:'rock',punk:'rock',blues:'jazz',country:'rock',reggae:'jazz',
  reggaeton:'hiphop',latin:'pop',afrobeat:'hiphop',rnb:'jazz',funk:'jazz',gospel:'jazz',folk:'rock',
  ambient:'classical',soundtrack:'classical',other:'pop'
};
export const genres=[...styles,...Object.entries(families).map(([id,family])=>({
  ...styles.find(style=>style.id===family),id,family
}))];
export const genreName=(id,labels)=>labels['genre.'+id]||id;
const formats=['sleeve','poster','notes'];
export const presets=genres.flatMap(genre=>genre.editions.map((name,index)=>({
  id:genre.id+'-'+formats[index], name, genre, format:formats[index],
  page:{preset:genre.id+'-'+formats[index],title:name,description:'',color:genre.accent,layout:'grid'}
})));
export const findPreset=id=>presets.find(p=>p.id===id)||themePreset(id);
export const artwork=genre=>'campaign-art/sleeve-'+genre.photo+'.webp';
export function element(tag,style,text){
  const n=document.createElement(tag);
  if(style)n.className=style;
  if(text!=null)n.textContent=text;
  return n;
}
export function mediaSymbol(kind){
  const signs={video:'M8 4.5 19 12 8 19.5Z',audio:'M9 17V6l10-2v11 M9 8l10-2 M9 17a3 2.5 0 1 1-3-2.5 M19 15a3 2.5 0 1 1-3-2.5',image:'M3 4h18v16H3z M3 16l5-5 5 5 3-3 5 5 M15 8h1',document:'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6m-6 4h6'};
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');path.setAttribute('d',signs[kind]||signs.document);svg.append(path);return svg;
}
export function setTheme(container,preset,color){
  if(preset.tags){
    container.classList.add('topic-edition');container.style.setProperty('--focus',preset.focus+'%');
    container.style.setProperty('--tone',preset.angle+'deg');
  }
  container.style.setProperty('--ink',preset.genre.ink);
  container.style.setProperty('--paper',preset.genre.paper);
  container.style.setProperty('--tint',color||preset.genre.accent);
  container.style.setProperty('--photo','url("'+(preset.art||artwork(preset.genre))+'")');
}
export const themeName=p=>({sleeve:'Galerie',neon:'Neon-Glas',poster:'Panorama',notes:'Journal'})[p.format];
export function thumbnail(p){
  const box=element('span','edition-thumb scene-thumb');
  box.style.setProperty('--photo','url("'+sceneUrl(p.page.look||{scene:sceneFor(p)})+'")');
  box.append(element('span','thumb-photo'),element('span','thumb-name',p.tags?p.tags.join(' · '):p.name));
  return box;
}
const mediaTypes={image:'Foto',audio:'Audio',video:'Video',document:'Dokument'};
export const priceLabel=(i,labels={})=>i.cents===0?(labels['campaignShop.free']||'Kostenlos'):new Intl.NumberFormat(labels.locale||'de-DE',{style:'currency',currency:i.currency}).format(i.cents/100);

export function showMediaPrice(host,item,labels={},detail){
  host.replaceChildren();
  if(detail)detail.textContent='';
  if(item?.bundleOnly){
    host.append(document.createTextNode(labels['gallery.bundle.only']||labels['campaignShop.unavailable']||'Nur im Bundle'));
    return;
  }
  if(!Number.isSafeInteger(item?.cents)||!item.currency)return;
  host.append(document.createTextNode(priceLabel(item,labels)));
  if(detail&&item.currency==='eur'&&item.cents>0&&item.cents<50){
    detail.textContent=labels['campaignShop.cardMinimum']||'Kartenzahlung ab 0,50 € Warenwert.';
  }
  if(Number.isSafeInteger(item.creditPriceEurCents)&&item.creditPriceEurCents>0){
    const caption=(labels['campaignShop.orCredits']||'oder {count} Credits').replace('{count}',String(item.creditPriceEurCents));
    host.append(element('small','shop-credit-price',caption));
  }
}

const interviewContents=new WeakMap();
const answerPlayback=new WeakMap();

function answerPlayer(row,panel,entry,loadAudio,t){
  const play=element('button','shop-listen'),icon=element('span','shop-listen-icon');
  const label=element('span','shop-listen-label');
  play.type='button';icon.setAttribute('aria-hidden','true');play.append(icon,label);row.append(play);
  let player,pending,expires=0,failed=false;
  function update(){
    const playing=!!player&&!player.paused&&!player.ended;
    const action=failed?t('retryAudio','Aufnahme erneut laden'):playing?t('pauseOriginal','Originalaufnahme pausieren'):t('listenOriginal','Originalaufnahme anhören');
    const question=panel.querySelector('summary strong').textContent;
    label.textContent=play.disabled?t('audioLoading','Audio lädt …'):failed?action:playing?t('audioPause','Pause'):t('audioPlay','Audio anhören');
    play.dataset.playing=String(playing);play.title=action;play.setAttribute('aria-label',action+' · '+question);
    player?.setAttribute('aria-label',question);
  }
  play.onclick=async()=>{
    if(play.disabled)return;
    const edition=panel.closest('.music-edition');
    const intent={};pending=intent;answerPlayback.set(edition,intent);
    if(player&&!player.paused){player.pause();update();return;}
    if(player&&Date.now()>=expires){player.remove();player=null;}
    edition.querySelectorAll('audio,video').forEach(other=>{if(other!==player)other.pause();});
    panel.open=true;failed=false;play.disabled=true;play.setAttribute('aria-busy','true');update();
    try{
      if(!player){
        const recording=await loadAudio(entry);
        if(!recording?.url||(recording.text!=null&&recording.text!==entry.answer))throw Error();
        if(answerPlayback.get(edition)!==intent||!row.isConnected||!panel.open||document.hidden||panel.closest('[hidden],dialog:not([open])'))return;
        expires=Number.isFinite(recording.expires)?recording.expires:Date.now()+300000;
        player=element('audio');player.controls=true;player.preload='none';player.src=recording.url;
        player.onplay=()=>{
          edition.querySelectorAll('audio,video').forEach(other=>{if(other!==player)other.pause();});
          update();
        };
        player.onpause=player.onended=update;
        player.onerror=event=>{if(event.target===player){player.remove();player=null;failed=true;update();}};
        panel.append(player);
      }
      // A browser may require a second gesture after fetching the original.
      player.play().catch(update);
    }catch{failed=true;}
    finally{play.disabled=false;play.removeAttribute('aria-busy');update();}
  };
  panel.ontoggle=()=>{
    if(panel.open)return;
    const edition=panel.closest('.music-edition');
    if(edition&&answerPlayback.get(edition)===pending)answerPlayback.delete(edition);
    player?.pause();
  };
  return update;
}

export function renderQuestions(host,entries=[],loadAudio,labels={}){
  const t=(k,f)=>labels['campaignShop.'+k]||f;
  let rows=entries.filter(q=>typeof q.question==='string'&&q.question.trim()&&typeof q.answer==='string'&&q.answer.trim()).slice(0,5);
  const samples=!rows.length&&host.dataset.samples==='true';
  const signature=JSON.stringify([samples,!!loadAudio,rows.map(q=>[q.id,q.revision,q.avatarScope,q.question,q.answer,q.audio])]);
  if(interviewContents.get(host)===signature){host.refreshQuestions?.();return;}
  interviewContents.set(host,signature);
  host.querySelectorAll('audio').forEach(a=>a.pause());
  if(samples)rows=Array.from({length:5},(_,i)=>({
    question:t('sampleQuestion'+(i+1),''),answer:t('sampleAnswer'+(i+1),'')
  })).filter(q=>q.question&&q.answer);
  host.refreshQuestions=undefined;
  host.replaceChildren();
  host.hidden=!rows.length&&host.dataset.draft!=='true';
  if(host.hidden)return;
  const title=element('h2'),intro=element('p','shop-interview-intro');
  const heading=element('div','shop-interview-heading');
  heading.append(title,intro);host.append(heading);
  const refreshers=[];
  host.refreshQuestions=()=>{
    title.textContent=rows.length?t('interviewTitle','Wusstest Du das schon?'):t('questions','Fragen & Antworten');
    const name=host.dataset.publicName;
    if(!rows.length)intro.textContent=t('previewNoAnswers','Für diese Vorschau sind keine Antworten verfügbar.');
    else if(name)intro.textContent=t('interviewIntro','Hier kannst Du ein paar Hintergrundinfos direkt von {name} hören.').replace('{name}',()=>name);
    else intro.textContent=t('interviewIntroAnonymous','Hier kannst Du ein paar Hintergrundinfos direkt vom Avatar hören.');
    refreshers.forEach(update=>update());
  };
  rows.forEach((entry,i)=>{
    const row=element('div','shop-answer-row');
    const panel=element('details','shop-answer'),summary=element('summary');
    summary.append(element('span','shop-question-no',String(i+1).padStart(2,'0')),element('strong','',entry.question));
    panel.open=i===0;
    panel.append(summary,element('p','',entry.answer));
    row.append(panel);
    const controls=entry.audio===true&&loadAudio?answerPlayer(row,panel,entry,loadAudio,t):null;
    refreshers.push(()=>{
      if(samples){
        summary.querySelector('strong').textContent=t('sampleQuestion'+(i+1),'');
        panel.querySelector('p').textContent=t('sampleAnswer'+(i+1),'');
      }
      controls?.();
    });
    host.append(row);
  });
  host.refreshQuestions();
}

// Keep the live edition (including the owner's preview) underneath the legal text.
// Only traverse the history entry created by this link, in this document.
function legalHistoryChanged(event){
  document.querySelector('dialog.shop-legal-page[open]')?.close();
  if(!event.state?.shopLegal)return;
  const link=document.getElementById(event.state.shopLegal);
  if(link?.matches('.shop-legal a,.campaign-footer a')&&link.getClientRects().length)link.click();
}

function plainClick(event){
  return !event.defaultPrevented&&!event.button&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.shiftKey;
}

function openLegalPage(link,root,t,replace=false){
  if(!link.id)link.id='legal-'+crypto.randomUUID();
  if(history.state?.shopLegal!==link.id){
    const state={...history.state,shopLegal:link.id};
    if(replace)history.replaceState(state,'');
    else history.pushState(state,'');
    window.addEventListener('popstate',legalHistoryChanged);
  }
  answerPlayback.delete(root);
  root.querySelectorAll('audio,video').forEach(player=>player.pause());
  const dialog=element('dialog','shop-legal-page'),back=element('button','',root.dir==='rtl'?'→':'←');
  const heading=element('div','shop-legal-heading'),body=element('article');
  dialog.setAttribute('aria-label',link.textContent);
  back.type='button';back.autofocus=true;back.setAttribute('aria-label',t('backToPage','Zurück zur Landingpage'));
  heading.append(back,element('strong','',link.textContent));
  body.textContent=t('loadingPreview','Vorschau wird geladen …');
  dialog.append(heading,body);root.append(dialog);
  function leave(event){
    event.preventDefault();
    if(back.disabled)return;
    back.disabled=true;
    if(history.state?.shopLegal===link.id)history.back();
    else dialog.close();
  }
  back.onclick=dialog.oncancel=leave;
  dialog.onclose=()=>dialog.remove();
  dialog.showModal();
  // Use the same published documents as the homepage, without booting another app.
  fetch(link.href).then(async response=>{
    if(!response.ok)throw Error();
    const main=new DOMParser().parseFromString(await response.text(),'text/html').querySelector('main');
    if(!main?.querySelector('h1'))throw Error();
    if(!dialog.open||!dialog.isConnected)return;
    body.lang='de';body.dir='ltr';
    // DOMParser does not run the standalone page's localization script.
    // Reuse the requested shop catalogue, including for a restored header.
    const locale=link.closest('[lang]')?.lang||'de';
    if(locale!=='de'&&main.querySelector('[data-copy="privacy.retentionTitle"]')){
      const labels=await landingCatalog(locale).catch(()=>null);
      if(!dialog.open||!dialog.isConnected)return;
      for(const field of main.querySelectorAll('[data-copy]')){
        const value=labels?.[field.dataset.copy];
        if(!value)continue;
        field.textContent=value;
        field.lang=locale;
        field.dir=landingDirection(locale);
      }
    }
    const links=[...link.parentElement.querySelectorAll('a')];
    for(const a of main.querySelectorAll('a')){
      a.target='_blank';a.rel='noopener';
      const next=links.find(other=>other.href===a.href);
      if(next)a.onclick=event=>{
        if(!plainClick(event))return;
        event.preventDefault();
        dialog.close();openLegalPage(next,root,t,true);
      };
    }
    body.replaceChildren(...main.children);
  }).catch(()=>{
    const retry=element('button','',t('retryTranslation','Erneut versuchen'));
    retry.type='button';retry.onclick=()=>{dialog.close();openLegalPage(link,root,t);};
    body.replaceChildren(retry);
  });
}

export function landingLegalLinks(footer,root,t=(_,fallback)=>fallback,relabel=[]){
  footer.replaceChildren();
  for(const [key,name] of [['imprint','Impressum'],['terms','AGB'],['privacy','Datenschutz']]){
    const a=element('a','',t(key,name));a.href='/'+key+'.html';a.target='_blank';a.rel='noopener';
    a.onclick=event=>{
      if(!plainClick(event))return;
      event.preventDefault();openLegalPage(a,root,t);
    };
    footer.append(a);relabel.push(()=>{a.textContent=t(key,name);});
  }
}

// Match the last public card in this tab or the checked landing response.
// The JPEG bytes themselves never authorize the viewer or a sale.
export function publicPhotos(id,revision,viewer,items=[]){
  function previewKey(item,full=false){
    return JSON.stringify([item.avatarId,item.mediaType,item.documentId,item.version,full]);
  }
  const scope=revision&&JSON.stringify([id,revision,viewer]);
  const slots=scope&&items.length<=4?items.map(item=>item?.mediaType==='image'&&item.version?previewKey(item):null):[];
  const photos=new Map();
  if(scope)try{
    const saved=JSON.parse(sessionStorage.getItem('hauau.landingPhotos'));
    if(saved?.scope===scope&&Array.isArray(saved.images)){
      for(const [key,file] of saved.images){
        if(key&&slots.includes(key)&&file?.version&&file.url?.length<=250000&&/^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/]+=*$/.test(file.url))photos.set(key,file);
      }
    }
  }catch{/* No matching visual handoff. */}
  return {scope,photos,slots,previewKey};
}

export function renderEdition(page,items,{preview=false,sampleInterview=false,actions,share,account,initialSlot,places=4,labels={},language,answerAudio,pageKind,creatorName,retainedPhotos}={}){
  const t=(k,f)=>labels['campaignShop.'+k]||f;
  const preset=findPreset(page.preset);
  const look=page.look||{scene:sceneFor(preset)};
  const root=element('div','music-edition scene-shop');
  const customScene=!!look.background||pageKind==='creator'&&!!look.landscapeBackground;
  root.classList.toggle('shop-photo-scene',customScene||!!look.scene&&look.scene!=='coast');
  paintLook(root,look);
  if(pageKind==='creator'){
    root.classList.add('creator-page');
    root.classList.toggle('has-own-scene',customScene);
    if(customScene)root.style.setProperty('--shop-wide-scene','url("'+sceneUrl(look,true)+'")');
  }
  if(!look.colors)analyzeScene(sceneUrl(look)).then(colors=>paintLook(root,look,colors)).catch(()=>{});
  const hero=element('header','shop-hero'),brand=element('a','shop-brand');brand.href='/';
  const mark=element('img');mark.src='assets/assets/logo/logo_hauau.png';mark.alt='hauau';brand.append(mark);
  const copy=element('div','shop-head-copy'),title=element('h1');
  const oldTitle=!page.look&&page.title&&page.title!==preset?.name&&page.title!==preset?.page.title&&!page.title.toLowerCase().endsWith(' · hauau-auswahl');
  const first=look.lead??(oldTitle?page.title:t('defaultLead',defaultLead));
  const last=look.accentText??(oldTitle?'':t('defaultAccent',defaultAccent));
  const leadText=element('span','shop-lead',first+(first&&last?' ':''));
  title.append(leadText,element('em','',last));
  copy.append(brand);
  const byline=pageKind==='creator'?element('div','shop-byline'):null;
  const showCreator=()=>{
    if(!byline)return;
    const name=creatorName?.trim();
    byline.textContent=name&&name!=='Avatar'?t('creatorByline','Von {name}').replace('{name}',()=>name):t('creatorPage','Creator-Seite');
  };
  if(byline){byline.translate=false;showCreator();copy.append(byline);}
  copy.append(title,element('p','',page.description||t('creatorLine','Direkt vom Creator. Echt. Persönlich. Einzigartig.')));
  hero.append(copy);
  if(account||share||language){
    const controls=element('div','shop-hero-actions');
    controls.translate=false;
    if(account)controls.append(account);
    if(share)controls.append(share);
    hero.append(controls);
  }
  const rows=preview?Array.from({length:places},(_,i)=>items[i]||null):items;
  const rail=element('nav','shop-rail');rail.setAttribute('aria-label',t('campaignMedia','Kampagnenmedien'));
  const deck=element('div','shop-deck'),left=element('div','shop-left'),products=element('div'),cart=element('div','shop-cart-outlet'),interviews=element('div','shop-interviews');
  const shopping=element('div','shop-shopping'),offers=element('div','shop-offers'),cartToggle=element('div','shop-cart-switch');
  shopping.append(offers,cartToggle);left.append(products,shopping,cart);
  deck.append(left,interviews);root.append(hero,rail,deck);
  const slots=[],relabel=[];
  let selectedIndex;
  const translate=language?.text||(value=>value);
  const fileLabel=item=>pageKind==='creator'&&item?.mediaType==='image'?null:item?.name;
  function select(index){
    if(index!==selectedIndex){answerPlayback.delete(root);selectedIndex=index;}
    slots.forEach((slot,i)=>{
      const active=i===index;
      slot.tab.setAttribute('aria-pressed',String(active));slot.product.hidden=!active;slot.aside.hidden=!active;slot.body.hidden=!active;
      if(!active)slot.aside.querySelectorAll('audio').forEach(a=>a.pause());
    });
  }
  rows.forEach((item,index)=>{
    const type=item?t(item.mediaType,mediaTypes[item.mediaType]):t('vacant','Freier Platz');
    const tab=element('button','shop-tab'),thumb=element('span','shop-mini');
    tab.type='button';tab.setAttribute('aria-label',[t('position','Platz')+' '+(index+1),type,fileLabel(item)].filter(Boolean).join(' · '));
    const number=String(index+1).padStart(2,'0');
    tab.append(thumb);rail.append(tab);
    const product=element('div','shop-product'),aside=element('div','shop-aside');
    const frame=element('div','shop-frame'),sleeve=element('div','shop-art');
    const fallback=item?.mediaType==='audio'?'∿':item?.mediaType==='document'?'Aa':number;
    if(retainedPhotos?.[index]){
      const img=element('img');img.alt='';img.src=retainedPhotos[index];
      sleeve.append(img);thumb.append(img.cloneNode(false));
    }else if(pageKind!=='creator'||(item?item.mediaType!=='image':!retainedPhotos)){
      sleeve.append(element('span','shop-placeholder',fallback));thumb.append(element('span','shop-placeholder',fallback));
    }
    const price=element('strong','shop-price'),priceDetail=element('small','shop-price-detail');
    showMediaPrice(price,item,labels,priceDetail);
    const body=element('div','shop-offer'),credit=element('span','shop-credit');
    const questions=element('div','tip-questions shop-questions');
    const updateAttribution=()=>{
      const name=item?.publicName?.trim()||'';
      credit.textContent=name==='Avatar'?'':name;credit.hidden=!credit.textContent;
      questions.dataset.publicName=credit.textContent;questions.refreshQuestions?.();
    };
    updateAttribution();
    const reflectedLight=element('span','shop-rim-light');
    reflectedLight.setAttribute('aria-hidden','true');
    frame.append(sleeve,reflectedLight);
    questions.dataset.draft=String(preview&&!!item&&pageKind!=='creator');
    questions.dataset.samples=String(sampleInterview&&!!item);
    const listen=answerAudio?(entry=>answerAudio(item,entry)):undefined;
    renderQuestions(questions,item?.questions,listen,labels);
    product.append(frame);
    if(pageKind==='creator'&&item){
      const caption=element('p','shop-caption');
      caption.translate=!!item.caption?.trim();
      const showCaption=()=>caption.textContent=item.caption?.trim()?translate(item.caption):t(item.mediaType,mediaTypes[item.mediaType])+' · '+t('position','Platz')+' '+(index+1);
      showCaption();relabel.push(showCaption);product.append(caption);
    }
    product.append(price);
    const metadata=element('div','shop-media-meta');
    if(fileLabel(item))frame.append(element('span','shop-file',item.name));
    metadata.append(credit);
    if(item){
      const advisory=element('strong','shop-credit');
      const showAdvisory=()=>{
        advisory.textContent=labels['release.advisory']||'Parental Advisory – Explicit Content';
        advisory.hidden=item.explicitContent!==true;
      };
      showAdvisory();relabel.push(showAdvisory);metadata.append(advisory);
    }
    if(item?.musicTdmReserved){
      const notice=element('a','shop-credit');
      notice.href='mailto:kontakt@gema.de';
      product.dataset.tdmReservation='1';
      product.dataset.tdmPolicy='https://www.gema.de/de/w/text-and-data-mining-vorbehalt-ki';
      const setNotice=()=>{notice.textContent=t('musicTdm','Für Text- und Data-Mining kontaktiere die GEMA');};
      setNotice();relabel.push(setNotice);metadata.append(notice);
    }
    product.append(metadata,priceDetail);offers.append(body);aside.append(questions);products.append(product);interviews.append(aside);
    const paintArtwork=source=>{
      if(source.tagName==='IMG'){
        const img=source.cloneNode(false);img.className='';img.alt='';thumb.replaceChildren(img);
      }else{
        const canvas=element('canvas');canvas.width=source.width;canvas.height=source.height;
        canvas.getContext('2d').drawImage(source,0,0);thumb.replaceChildren(canvas);
      }
      if(pageKind==='creator')tab.dispatchEvent(new Event('artworkready'));
    };
    if(item?.thumbnail){
      const img=element('img');img.alt='';img.referrerPolicy='no-referrer';
      img.onload=()=>{if(!sleeve.querySelector('[data-full-photo]'))sleeve.replaceChildren(img);paintArtwork(img);};img.src=item.thumbnail;
    }
    if(item&&actions)actions({card:frame,sleeve,body,item,index,price,priceDetail,credit,questions,listen,paintArtwork,updateAttribution,tab});
    if(rows.length>1){
      for(const [offset,direction] of [[-1,'prev'],[1,'next']]){
        const target=(index+offset+rows.length)%rows.length;
        const arrow=element('button','shop-step shop-'+direction);
        arrow.type='button';
        arrow.onclick=()=>{
          slots[target].tab.click();
          slots[target].product.querySelector('.shop-'+direction).focus({preventScroll:true});
        };
        const label=()=>arrow.setAttribute('aria-label',[t('position','Platz')+' '+(target+1),fileLabel(rows[target])].filter(Boolean).join(' · '));
        label();relabel.push(label);frame.append(arrow);
      }
    }
    relabel.push(()=>{
      const kind=item?t(item.mediaType,mediaTypes[item.mediaType]):t('vacant','Freier Platz');
      tab.setAttribute('aria-label',[t('position','Platz')+' '+(index+1),kind,fileLabel(item)].filter(Boolean).join(' · '));
      frame.querySelector('.release-cover-link')?.refreshLanguage?.();
      showMediaPrice(price,item,labels,priceDetail);questions.refreshQuestions?.();
    });
    slots.push({tab,product,aside,body});tab.onclick=()=>select(index);
  });
  select(rows[initialSlot]?initialSlot:Math.max(0,rows.findIndex(Boolean)));
  rail.style.setProperty('--slot-count',String(Math.max(1,Math.min(4,rows.length))));
  const footer=element('footer','shop-legal');
  footer.translate=false;cart.translate=false;offers.translate=false;
  landingLegalLinks(footer,root,t,relabel);
  root.refreshLanguage=()=>{
    showCreator();
    const lead=look.lead!=null||oldTitle?translate(first):t('defaultLead',defaultLead);
    const accent=look.accentText!=null?translate(last):oldTitle?'':t('defaultAccent',defaultAccent);
    leadText.textContent=lead+(lead&&accent?' ':'');title.querySelector('em').textContent=accent;
    copy.querySelector('p').textContent=page.description?translate(page.description):t('creatorLine','Direkt vom Creator. Echt. Persönlich. Einzigartig.');
    rail.setAttribute('aria-label',t('campaignMedia','Kampagnenmedien'));relabel.forEach(update=>update());
  };
  root.append(footer);
  return root;
}
