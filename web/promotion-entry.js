import {findPreset,renderEdition} from './campaign-templates.js';
const query=new URLSearchParams(location.search);
if(query.has('template')&&!query.has('campaign')&&!query.has('offer')&&!query.has('sponsor')){
  const preset=findPreset(query.get('template'));
  if(preset){
    document.body.classList.add('campaign-view');
    document.title=preset.name+' · Hauau-Vorlage';
    document.getElementById('heading').textContent=preset.name;
    document.getElementById('content').append(renderEdition(preset.page,[],{preview:true}));
  }else document.getElementById('heading').textContent='Vorlage nicht gefunden';
}else{
  import('./promotion-page.js?shop=scene-8').catch(()=>{
    document.getElementById('status').textContent='Hauau konnte nicht geladen werden. Bitte erneut öffnen.';
  });
}
