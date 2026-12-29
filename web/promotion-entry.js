import {element,findPreset,landingLegalLinks,renderEdition,publicPhotos} from './campaign-templates.js';
import {campaignCart,cartStorage,restoreCartSelection} from './campaign-cart.js';
import {landingCatalog,landingDirection,landingLanguage,supportedLandingLocale} from './campaign-language.js';

const query=new URLSearchParams(location.search);
// The temporary footer can be used while the public offer is loading or unavailable.
if((query.has('campaign')||query.has('template'))&&!['basket','purchases','order'].some(key=>query.has(key))){
  const footer=document.querySelector('.campaign-footer');
  function restoreLanding(){
    landingLegalLinks(footer,document.body);
    const locale=supportedLandingLocale(localStorage.getItem('hauau.landingLanguage'));
    if(locale){
      document.documentElement.lang=locale;document.documentElement.dir=landingDirection(locale);
      landingCatalog(locale).then(labels=>{
        if(document.documentElement.lang===locale)landingLegalLinks(footer,document.body,(k,f)=>labels['campaignShop.'+k]||f);
      }).catch(()=>{});
    }
    const host=document.getElementById('content'),id=query.get('campaign');
    if(!host.hasAttribute('aria-busy'))return;
    try{
      // The public card is available before authentication and publication checks.
      const saved=JSON.parse(sessionStorage.getItem('hauau.landingHeader'));
      if(!saved||saved.id!==id||!saved.revision||saved.language!==localStorage.getItem('hauau.landingLanguage'))return;
      const {look,description,title}=saved;
      if([look.background,look.landscapeBackground].some(value=>value&&!/^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/.test(value)))return;
      const key='hauau.landing.slot.'+id;
      if(!Number.isInteger(saved.count)||saved.count<1||saved.count>4)return;
      if(saved.cards?.length!==saved.count)return;
      const cards=saved.cards.map(card=>({...card,thumbnail:undefined,questions:undefined}));
      const promoted=query.has('trackVersion')?Number(query.get('trackSlot')):null;
      if(promoted!==null&&(!query.has('trackSlot')||cards[promoted]?.version!==query.get('trackVersion')))return;
      const labels=saved.messages||{};
      let shown;
      const restore=viewer=>{
        if(!host.hasAttribute('aria-busy')||shown===viewer)return;
        if(viewer!==(saved.guest?null:saved.viewer)){
          delete host.knownPhotos;
          if(shown!==undefined){host.replaceChildren();shown=undefined;}
          return;
        }
        const {photos,slots}=publicPhotos(id,saved.revision,viewer,cards);
        const versions={};
        slots.forEach((key,i)=>{if(photos.has(key))versions[cards[i].version]=photos.get(key).version;});
        host.knownPhotos={revision:saved.revision,versions};
        const retainedPhotos=slots.map(slot=>photos.get(slot)?.url);
        const cartKey=cartStorage(id,saved.project,viewer);
        const selected=restoreCartSelection(JSON.parse(sessionStorage.getItem(cartKey)||'[]'),cards);
        const basket=campaignCart({labels,selected:new Set(selected),
          onChange:ids=>{if(shown===viewer&&page.isConnected)sessionStorage.setItem(cartKey,JSON.stringify([...ids]));}});
        const account=!viewer&&saved.guest?element('button','',labels['campaignShop.accountEntry']):null;
        const share=element('button','',labels['campaignShop.share']);
        const initialSlot=promoted??Number(sessionStorage.getItem(key));
        const page=renderEdition({title,look,description},cards,{
          preview:true,places:saved.count,pageKind:'creator',retainedPhotos,initialSlot,labels,account,share,
          actions:args=>{
            const {item,card,sleeve}=args;
            const cover=element('button','release-cover-link');
            cover.inert=true;cover.append(sleeve);card.append(cover);
            basket.action(args,!item.bundleOnly&&(item.cents===0||item.sellerReady));
          }
        });
        page.dir=saved.dir;page.lang=saved.locale||'de';
        document.documentElement.lang=page.lang;document.documentElement.dir=page.dir;
        host.retainedHeader=saved;
        const language=element('div','shop-language'),flag=element('span','shop-language-field');
        flag.append(element('span','',saved.flag));language.append(flag,element('span'));
        const controls=page.querySelector('.shop-hero-actions');
        controls.inert=true;controls.prepend(language);
        basket.mount(page,saved.cartExpanded);
        // A guest can change the local selection, but checkout needs live confirmation.
        page.querySelector('.basket-checkout').inert=true;
        page.querySelector('.shop-byline').textContent=saved.byline;
        page.querySelectorAll('.shop-tab').forEach((tab,i)=>{
          tab.setAttribute('aria-label',tab.getAttribute('aria-label').split(' · ')[0]);
          tab.addEventListener('click',()=>sessionStorage.setItem(key,String(i)));
        });
        landingLegalLinks(page.querySelector('.shop-legal'),document.body,(k,f)=>labels['campaignShop.'+k]||f);
        document.title=title+' · hauau';
        host.replaceChildren(page);
        window.addEventListener('pagehide',()=>{
          if(!page.isConnected)return;
          saved.cartExpanded=page.querySelector('.shop-cart-toggle').getAttribute('aria-expanded')==='true';
          try{sessionStorage.setItem('hauau.landingHeader',JSON.stringify(saved));}catch{}
        },{once:true});
        host.retryLanding=()=>{
          if(!page.isConnected)return false;
          controls.inert=false;
          if(account)account.inert=true;
          share.textContent=labels['campaignShop.retryTranslation'];
          share.onclick=()=>location.reload();
          return true;
        };
        shown=viewer;
      };
      host.restorePhotos=restore;
      restore(null);
    }catch{/* Leave the public loading view in place when storage is unavailable. */}
  }
  restoreLanding();
}
const basket=query.get('basket'),resume=/^#resume=([a-f0-9]{64})$/.exec(location.hash);
if(/^[a-f0-9]{64}$/.test(basket||'')&&resume){
  sessionStorage.setItem('hauau.basket.resume.'+basket,resume[1]);
  history.replaceState(history.state,'',location.pathname+location.search);
}
if(query.has('template')&&!query.has('campaign')&&!query.has('offer')&&!query.has('sponsor')){
  const preset=findPreset(query.get('template'));
  const locale=supportedLandingLocale(query.get('lang'))||supportedLandingLocale(localStorage.getItem('hauau.landingLanguage'))||'de';
  const labels=await landingCatalog(locale).catch(()=>landingCatalog('de').catch(()=>null));
  document.documentElement.lang=locale;document.documentElement.dir=landingDirection(locale);
  if(preset){
    document.body.classList.add('campaign-view');
    document.title=preset.name+' · hauau · '+(labels?.['campaignShop.template']||'');
    document.getElementById('heading').textContent=preset.name;
    const language=labels&&landingLanguage(labels,{preview:true,defaultLanguage:locale});
    const edition=renderEdition(preset.page,[],{preview:true,labels:language?.labels,language});
    document.getElementById('content').append(edition);
    language?.mount(edition,()=>edition.refreshLanguage());
  }else document.getElementById('heading').textContent=labels?.['campaignShop.templateMissing']||'hauau';
}else{
  const visitor = query.has('campaign') || query.has('basket') || query.has('order') || query.has('purchases');
  const page = visitor ? './promotion-page.js?shop=scene-24' : './promotion-page.js?owner=13';
  import(page).catch(async()=>{
    if(!visitor)window.parent?.hauauOfferStart?.finish({failed:true});
    const host=document.getElementById('content');
    if(host.retryLanding?.()){host.removeAttribute('aria-busy');return;}
    if(host.hasAttribute('aria-busy')){host.removeAttribute('aria-busy');host.replaceChildren();}
    const locale=supportedLandingLocale(query.get('lang'))||supportedLandingLocale(document.documentElement.lang)||'de';
    const labels=await landingCatalog(locale).catch(()=>null);
    const retry=element('button','',labels?.['campaignShop.retryTranslation']||'↻');
    retry.onclick=()=>location.reload();
    document.getElementById('status').replaceChildren(labels?.['campaignShop.loadFailed']||'hauau',' ',retry);
  });
}
