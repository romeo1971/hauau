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
export const landingDirection=code=>['ar','fa','he'].includes(code)?'rtl':'ltr';
export function fillLandingLanguages(select){
  select.replaceChildren();
  for(const code of Object.keys(countries)){
    const {flag,name}=localeInfo(code),option=new Option(flag+' '+name,code);option.lang=code;
    option.dir=landingDirection(code);select.add(option);
  }
}
export function preferredLandingLanguage(defaultLanguage){
  return supportedLandingLocale(localStorage.getItem('hauau.landingLanguage'))||supportedLandingLocale(defaultLanguage)
    ||navigator.languages.map(supportedLandingLocale).find(Boolean)||'de';
}
const catalogs=new Map();
export function landingCatalog(language){
  if(!catalogs.has(language))catalogs.set(language,fetch((language==='ta'?'campaign-i18n/':'assets/assets/lang/')+language+'.json?landing=1')
    .then(async response=>{if(!response.ok)throw Error();return response.json();})
    .catch(error=>{catalogs.delete(language);throw error;}));
  return catalogs.get(language);
}

// One controller per landing page. Language changes update text in the existing
// elements, keeping media players, opened interviews and the basket in place.
export function landingLanguage(base,translate,{preview=false,defaultLanguage,translationPending}={}){
  const labels={...base},storageKey=preview?'hauau.previewLanguage':'hauau.landingLanguage';
  const storage=preview?sessionStorage:localStorage;
  const wrapper=document.createElement('div'),field=document.createElement('span'),flag=document.createElement('span'),select=document.createElement('select'),message=document.createElement('span'),retry=document.createElement('button');
  wrapper.className='shop-language';message.setAttribute('role','status');retry.type='button';retry.hidden=true;
  field.className='shop-language-field';flag.setAttribute('aria-hidden','true');field.append(flag,select);
  wrapper.append(field,message,retry);
  const stock=new Map(['defaultLead','defaultAccent','creatorLine'].map(k=>[base['campaignShop.'+k],'campaignShop.'+k]));
  let locale='de',run=0,update,edition,pending=new Set(),scheduled=false;
  const translated=new Map(),requests=new Map();
  const t=k=>labels['campaignShop.'+k];
  function text(source){
    if(!source||locale==='de'&&(!defaultLanguage||defaultLanguage==='de'))return source;
    if(stock.has(source))return labels[stock.get(source)]||source;
    const value=translated.get(locale)?.get(source);
    if(value!==undefined)return value;
    pending.add(source);return source;
  }
  function redraw(){
    pending.clear();edition.lang=locale;edition.dir=landingDirection(locale);
    const info=localeInfo(locale);flag.textContent=info.flag;
    select.setAttribute('aria-label',t('language')+' · '+info.name);select.title=select.getAttribute('aria-label');retry.textContent=t('retryTranslation');
    update();
  }
  function refresh(){
    if(!edition||scheduled)return;
    scheduled=true;queueMicrotask(async()=>{
      scheduled=false;if(!edition.isConnected)return;
      const version=++run,code=locale;
      message.textContent='';retry.hidden=true;
      try{
        const strings=code==='de'?base:await landingCatalog(code);
        if(version!==run||!edition.isConnected)return;
        Object.assign(labels,base,strings);labels.locale=code;
        redraw();
        const sources=[...pending];
        if(!sources.length||translationPending?.())return;
        message.textContent=t('translating');
        const key=JSON.stringify([code,sources]);
        if(!requests.has(key)){
          const request=(async()=>{
            const values=[];
            for(let offset=0;offset<sources.length;offset+=43){
              const batch=sources.slice(offset,offset+43),result=await translate(code,batch);
              if(!Array.isArray(result.translations)||result.translations.length!==batch.length||
                result.translations.some(s=>typeof s!=='string'||!s))throw Error('Incomplete translation');
              values.push(...result.translations);
            }
            if(!translated.has(code))translated.set(code,new Map());
            sources.forEach((s,i)=>translated.get(code).set(s,values[i]));
          })().finally(()=>requests.delete(key));
          requests.set(key,request);
        }
        await requests.get(key);
        if(version!==run||!edition.isConnected)return;
        redraw();message.textContent='';
      }catch{
        if(version!==run||!edition.isConnected)return;
        message.textContent=t('translationFallback');retry.hidden=false;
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
    else locale=preview?'de':preferredLandingLanguage(pageLanguage);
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
