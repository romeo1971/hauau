const query=new URLSearchParams(location.search);
const basket=query.get('basket'),resume=/^#resume=([a-f0-9]{64})$/.exec(location.hash);
if(/^[a-f0-9]{64}$/.test(basket||'')&&resume){
  sessionStorage.setItem('hauau.basket.resume.'+basket,resume[1]);
  history.replaceState(history.state,'',location.pathname+location.search);
}
if(query.has('template')&&!query.has('campaign')&&!query.has('offer')&&!query.has('sponsor')){
  const [{findPreset,renderEdition},{landingCatalog,landingLanguage}]=await Promise.all([
    import('./campaign-templates.js'),import('./campaign-language.js')
  ]);
  const preset=findPreset(query.get('template'));
  if(preset){
    document.body.classList.add('campaign-view');
    document.title=preset.name+' · hauau-Vorlage';
    document.getElementById('heading').textContent=preset.name;
    const labels=await landingCatalog('de').catch(()=>null);
    const language=labels&&landingLanguage(labels,undefined,{preview:true});
    const edition=renderEdition(preset.page,[],{preview:true,labels:language?.labels,language});
    document.getElementById('content').append(edition);
    language?.mount(edition,()=>edition.refreshLanguage());
  }else document.getElementById('heading').textContent='Vorlage nicht gefunden';
}else{
  const visitor = query.has('campaign') || query.has('basket') || query.has('order') || query.has('purchases');
  const page = visitor ? './promotion-page.js?shop=scene-10' : './promotion-page.js?owner=8';
  import(page).catch(()=>{
    document.getElementById('status').textContent='hauau konnte nicht geladen werden. Bitte erneut öffnen.';
  });
}
