import {findPreset,renderEdition} from './campaign-templates.js';
import {landingCatalog,landingLanguage} from './campaign-language.js';
const query=new URLSearchParams(location.search);
if(query.has('template')&&!query.has('campaign')&&!query.has('offer')&&!query.has('sponsor')){
  const preset=findPreset(query.get('template'));
  if(preset){
    document.body.classList.add('campaign-view');
    document.title=preset.name+' · Hauau-Vorlage';
    document.getElementById('heading').textContent=preset.name;
    const labels=await landingCatalog('de').catch(()=>null);
    const language=labels&&landingLanguage(labels,undefined,{preview:true});
    const edition=renderEdition(preset.page,[],{preview:true,labels:language?.labels,language});
    document.getElementById('content').append(edition);
    language?.mount(edition,()=>edition.refreshLanguage());
  }else document.getElementById('heading').textContent='Vorlage nicht gefunden';
}else{
  import('./promotion-page.js?shop=scene-8').catch(()=>{
    document.getElementById('status').textContent='Hauau konnte nicht geladen werden. Bitte erneut öffnen.';
  });
}
