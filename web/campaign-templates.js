import {paintLook,sceneFor,sceneUrl,analyzeScene,defaultLead,defaultAccent} from './campaign-look.js';
import {themePreset} from './campaign-themes.js';

// A saved campaign keeps its edition and custom copy for the lifetime of its offer.
export const genres = [
  {id:'pop', name:'Pop', photo:0, ink:'#431029', paper:'#fff1e8', accent:'#ff659f', editions:['Pop Panorama','Pink Room','Studio Diary']},
  {id:'hiphop', name:'Hip-Hop', photo:1, ink:'#321c14', paper:'#f9e5c7', accent:'#ff9a4e', editions:['Block Party','After Hours','Beat Journal']},
  {id:'electronic', name:'Elektronik', photo:2, ink:'#062a34', paper:'#dff7f4', accent:'#68f0cd', editions:['Signal Field','Night Circuit','Patch Notes']},
  {id:'rock', name:'Indie & Rock', photo:3, ink:'#29252b', paper:'#f3eddf', accent:'#f08045', editions:['Amplifier','Backstage','Tour Diary']},
  {id:'jazz', name:'Jazz & Soul', photo:4, ink:'#392319', paper:'#f7ead3', accent:'#eeb659', editions:['Blue Hour','Late Session','Liner Notes']},
  {id:'classical', name:'Klassik', photo:5, ink:'#302724', paper:'#f7f1e6', accent:'#d9ac75', editions:['Kammermusik','Abendkonzert','Salon Edition']},
];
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
  play.type='button';icon.setAttribute('aria-hidden','true');play.append(icon);row.append(play);
  let player,pending,expires=0,failed=false;
  function update(){
    const playing=!!player&&!player.paused&&!player.ended;
    const action=failed?t('retryAudio','Aufnahme erneut laden'):playing?t('pauseOriginal','Originalaufnahme pausieren'):t('listenOriginal','Originalaufnahme anhören');
    const question=panel.querySelector('summary strong').textContent;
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
    panel.open=true;failed=false;play.disabled=true;play.setAttribute('aria-busy','true');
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
      const text=host.translateText||(value=>value);
      summary.querySelector('strong').textContent=samples?t('sampleQuestion'+(i+1),''):text(entry.question);
      panel.querySelector('p').textContent=samples?t('sampleAnswer'+(i+1),''):text(entry.answer);
      controls?.();
    });
    host.append(row);
  });
  host.refreshQuestions();
}

export function renderEdition(page,items,{preview=false,sampleInterview=false,actions,share,account,initialSlot,places=4,labels={},language,answerAudio,pageKind,creatorName}={}){
  const t=(k,f)=>labels['campaignShop.'+k]||f;
  const preset=findPreset(page.preset);
  const look=page.look||{scene:sceneFor(preset)};
  const root=element('div','music-edition scene-shop');
  root.classList.toggle('shop-photo-scene',!!look.background||!!look.scene&&look.scene!=='coast');
  paintLook(root,look);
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
  if(byline){showCreator();copy.append(byline);}
  copy.append(title,element('p','',page.description||t('creatorLine','Direkt vom Creator. Echt. Persönlich. Einzigartig.')));
  hero.append(copy);
  if(account||share||language){
    const controls=element('div','shop-hero-actions');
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
    tab.type='button';tab.setAttribute('aria-label',[t('position','Platz')+' '+(index+1),type,item?.name].filter(Boolean).join(' · '));
    const number=String(index+1).padStart(2,'0');
    tab.append(thumb);rail.append(tab);
    const product=element('div','shop-product'),aside=element('div','shop-aside');
    const frame=element('div','shop-frame'),sleeve=element('div','shop-art');
    const fallback=item?.mediaType==='audio'?'∿':item?.mediaType==='document'?'Aa':number;
    sleeve.append(element('span','shop-placeholder',fallback));thumb.append(element('span','shop-placeholder',fallback));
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
    questions.dataset.draft=String(preview&&!!item);
    questions.dataset.samples=String(sampleInterview&&!!item);
    const listen=answerAudio?(entry=>answerAudio(item,entry)):undefined;
    questions.translateText=translate;
    renderQuestions(questions,item?.questions,listen,labels);
    product.append(frame,price);
    const metadata=element('div','shop-media-meta');
    if(item?.name)frame.append(element('span','shop-file',item.name));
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
        const label=()=>arrow.setAttribute('aria-label',[t('position','Platz')+' '+(target+1),rows[target]?.name].filter(Boolean).join(' · '));
        label();relabel.push(label);frame.append(arrow);
      }
    }
    relabel.push(()=>{
      const kind=item?t(item.mediaType,mediaTypes[item.mediaType]):t('vacant','Freier Platz');
      tab.setAttribute('aria-label',[t('position','Platz')+' '+(index+1),kind,item?.name].filter(Boolean).join(' · '));
      frame.querySelector('.release-cover-link')?.refreshLanguage?.();
      showMediaPrice(price,item,labels,priceDetail);questions.refreshQuestions?.();
    });
    slots.push({tab,product,aside,body});tab.onclick=()=>select(index);
  });
  select(rows[initialSlot]?initialSlot:Math.max(0,rows.findIndex(Boolean)));
  rail.style.setProperty('--slot-count',String(Math.max(1,Math.min(4,rows.length))));
  const footer=element('footer','shop-legal');
  for(const [href,key,name] of [['/#/legal-imprint','imprint','Impressum'],['/#/legal-terms','terms','AGB'],['/#/legal-privacy','privacy','Datenschutz']]){
    const a=element('a','',t(key,name));a.href=href;a.target='_blank';a.rel='noopener';footer.append(a);relabel.push(()=>{a.textContent=t(key,name);});
  }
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
