// Match Flutter's supportedLocales and the filenames under assets/lang.
const countries={en:'GB',de:'DE',es:'ES',fr:'FR',it:'IT',pt:'PT',ro:'RO',ru:'RU',sv:'SE',pl:'PL',cs:'CZ',da:'DK',fi:'FI',nl:'NL',no:'NO',hu:'HU',el:'GR',he:'IL',ar:'SA',fa:'IR',hi:'IN',bn:'BD',id:'ID',ms:'MY',ta:'IN',te:'IN',th:'TH',tr:'TR',uk:'UA',vi:'VN',ja:'JP',ko:'KR',pa:'IN',mr:'IN',tl:'PH','zh-Hans':'CN','zh-Hant':'TW'};
const descriptions=new Map();
function localeInfo(code){
  if(descriptions.has(code))return descriptions.get(code);
  const flag=String.fromCodePoint(...[...countries[code]].map(c=>0x1f1e6+c.charCodeAt(0)-65));
  const name=new Intl.DisplayNames([code],{type:'language'}).of(code);
  const value={flag,name};descriptions.set(code,value);return value;
}
export function supportedLandingLocale(tag){
  if(typeof tag!=='string'||!tag)return null;
  try{
    const locale=new Intl.Locale(tag.replaceAll('_','-'));
    if(locale.language==='zh')return locale.maximize().script==='Hant'?'zh-Hant':'zh-Hans';
    const code=({nb:'no',nn:'no',fil:'tl'})[locale.language]||locale.language;
    return Object.hasOwn(countries,code)?code:null;
  }catch{return null;}
}
// Standalone tools follow the app language in the current tab. A link may
// explicitly carry the language into a new tab or an external browser.
export function documentLanguage(){
  const requested=supportedLandingLocale(new URLSearchParams(location.search).get('lang'));
  if(requested)return requested;
  try{
    return supportedLandingLocale(sessionStorage.getItem('hauau.avatarListLocale'))||
      supportedLandingLocale(localStorage.getItem('hauau.landingLanguage'))||'de';
  }catch{return 'de';}
}
export const landingDirection=code=>['ar','fa','he'].includes(code)?'rtl':'ltr';
export function campaignError(error,labels,editor=false){
  const code=error.code?.replace(/^functions\//,'');
  if(['unavailable','deadline-exceeded','auth/network-request-failed'].includes(code))return labels['auth.errorNetworkFailed'];
  if(document.body?.classList.contains('campaign-admin')){
    if(['permission-denied','unauthenticated'].includes(code))return labels['campaignAdmin.denied'];
    if(code==='aborted')return labels['campaignLook.designConflict'];
    if(code==='invalid-argument')return labels['creatorLanding.actionFailed'];
    if(error.requiredStyle)return labels['campaignAdmin.files.styleRequired'].replace('{style}',()=>error.requiredStyle);
    // Only relay validation text that came from the active catalogue.
    if(!code&&Object.values(labels).includes(error.message))return error.message;
    return labels['offer.error'];
  }
  if(!code||document.documentElement.lang==='de')return error.message;
  if(['permission-denied','unauthenticated','not-found'].includes(code))return labels[editor?'creatorLanding.accessDenied':'offer.denied'];
  if(code==='aborted')return labels[editor?'creatorLanding.concurrentEdit':'offer.changed'];
  return labels[editor?'creatorLanding.actionFailed':'offer.error'];
}
export function fillLandingLanguages(select,{flagsOnly=false}={}){
  select.replaceChildren();
  for(const code of Object.keys(countries)){
    const {flag,name}=localeInfo(code),option=new Option(flagsOnly?flag:flag+' '+name,code);option.lang=code;
    if(flagsOnly){option.title=name;option.setAttribute('aria-label',name);}
    option.dir=landingDirection(code);select.add(option);
  }
}
export function preferredLandingLanguage(defaultLanguage){
  return supportedLandingLocale(localStorage.getItem('hauau.landingLanguage'))||supportedLandingLocale(defaultLanguage)
    ||navigator.languages.map(supportedLandingLocale).find(Boolean)||'de';
}
const catalogs=new Map();
export function landingCatalog(language){
  if(!catalogs.has(language))catalogs.set(language,fetch((language==='ta'?'campaign-i18n/':'assets/assets/lang/')+language+'.json?landing=17')
    .then(async response=>{if(!response.ok)throw Error();return response.json();})
    .catch(error=>{catalogs.delete(language);throw error;}));
  return catalogs.get(language);
}

// One controller per landing page. Language changes update text in the existing
// elements, keeping media players, opened interviews and the basket in place.
export function landingLanguage(base,{preview=false,defaultLanguage,initialLabels,previousCopy}={}){
  const labels={...base,...initialLabels},storageKey=preview?'hauau.previewLanguage':'hauau.landingLanguage';
  const storage=preview?sessionStorage:localStorage;
  const wrapper=document.createElement('div'),field=document.createElement('span'),flag=document.createElement('span'),select=document.createElement('select'),message=document.createElement('span'),retry=document.createElement('button');
  wrapper.className='shop-language';message.setAttribute('role','status');retry.type='button';retry.hidden=true;
  field.className='shop-language-field';flag.setAttribute('aria-hidden','true');field.append(flag,select);
  wrapper.append(field,message,retry);
  const stock=new Map(['defaultLead','defaultAccent','creatorLine'].map(k=>[base['campaignShop.'+k],'campaignShop.'+k]));
  let locale=initialLabels?.locale||'de',run=0,update,edition,scheduled=false;
  const t=k=>labels['campaignShop.'+k];
  // Only built-in copy has language keys. Keep an existing browser rendering
  // for this publication in the same language, without calling a translator.
  function text(source){
    if(stock.has(source))return labels[stock.get(source)]||source;
    return previousCopy?.locale===locale?previousCopy.values.get(source)||source:source;
  }
  function refresh(){
    if(!edition||scheduled)return;
    scheduled=true;queueMicrotask(async()=>{
      scheduled=false;if(!edition.isConnected)return;
      const version=++run,code=locale;
      message.textContent='';retry.hidden=true;
      try{
        const strings=code===(base.locale||'de')?base:await landingCatalog(code);
        if(version!==run||!edition.isConnected)return;
        Object.assign(labels,base,strings);
        labels.locale=code;
        edition.lang=locale;edition.dir=landingDirection(locale);
        const info=localeInfo(locale);flag.textContent=info.flag;
        select.setAttribute('aria-label',t('language')+' · '+info.name);
        select.title=select.getAttribute('aria-label');
        update();
      }catch{
        if(version!==run||!edition.isConnected)return;
        message.textContent=labels['auth.errorNetworkFailed']||t('translationFallback');
        retry.textContent=t('retryTranslation');retry.hidden=false;
      }
    });
  }
  select.onchange=()=>{locale=select.value;run++;storage.setItem(storageKey,locale);refresh();};
  retry.onclick=refresh;
  function mount(root,paint){
    edition=root;update=paint;
    if(!select.options.length)fillLandingLanguages(select);
    const saved=supportedLandingLocale(storage.getItem(storageKey)),pageLanguage=supportedLandingLocale(defaultLanguage);
    // The editor previews the configured initial language. Visitors keep their own choice.
    if(preview&&pageLanguage)locale=pageLanguage;
    else if(saved)locale=saved;
    else locale=preview?(base.locale||'de'):preferredLandingLanguage(pageLanguage);
    flag.textContent=localeInfo(locale).flag;
    select.value=locale;
    edition.querySelector('.shop-hero-actions').prepend(wrapper);refresh();
  }
  // The small style sample uses the editor's language selection and the same
  // catalogue and copy translations as the full landing page.
  function mountSample(root,paint,code,feedback){
    edition=root;update=paint;locale=supportedLandingLocale(code)||'de';
    if(!message.isConnected){retry.hidden=true;feedback.after(message,retry);}
    ++run;refresh();
  }
  return {labels,text,mount,refresh,mountSample};
}
