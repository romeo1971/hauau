import {sceneFor,scenes} from './campaign-look.js';
import {button,el,node} from './promotion-client.js';
import {thumbnail} from './campaign-templates.js';
import {topicTags,topicWords,validTopics,generateThemes,themePreset} from './campaign-themes.js';

export function themePanel({label,preview,use,save,pool,changed}){
  const input=el('topicInput'),results=el('topicResults'),tags=el('topicTags'),saved=el('themePool');
  const ideas=el('backgroundIdeas'),library=el('styleTemplates');
  let batch=[],drawnBatch,drawnPool;
  const pending=new Set();
  function syncTags(){
    const words=topicWords(input.value);
    for(const chip of tags.children)chip.setAttribute('aria-pressed',String(words.includes(chip.value)));
  }
  for(const tag of topicTags){
    const chip=button(tag,()=>{
      const words=topicWords(input.value);
      input.value=(words.includes(tag)?words.filter(w=>w!==tag):[...words,tag]).join(', ');
      syncTags();changed();
    });chip.value=tag;tags.append(chip);
  }
  input.oninput=()=>{syncTags();changed();};
  function card(p,stored){
    const box=node('div');box.className='topic-card';
    const inspect=button('',()=>preview(p));inspect.className='template-option';
    const motif=scenes[p.page.look?.scene||sceneFor(p)]?.[0]||p.name;
    inspect.setAttribute('aria-label',label('preview')+' · '+motif);
    inspect.append(thumbnail(p),node('small',motif));box.append(inspect);
    const actions=node('div');actions.className='topic-actions';
    const apply=button(label('useTheme'),()=>use(p,stored));actions.append(apply);
    if(!stored){
      const kept=pool().some(t=>t.id===p.id);
      const keep=button(label(kept?'savedTheme':'keepTheme'),async()=>{
        if(pending.has(p.id))return;
        pending.add(p.id);
        try{await save(p);}finally{pending.delete(p.id);drawnPool=undefined;draw();}
      });keep.disabled=kept||pending.has(p.id);actions.append(keep);
    }
    box.append(actions);return box;
  }
  function draw(){
    const templates=pool();
    if(!ideas.open&&!library.open||drawnBatch===batch&&drawnPool===templates)return;
    drawnBatch=batch;drawnPool=templates;
    syncTags();results.replaceChildren(...batch.map(p=>card(p,false)));
    const entries=templates.map(t=>({t,p:themePreset(t.page?.preset||t.id)})).filter(x=>x.p);
    saved.replaceChildren(...entries.map(({t,p})=>card({...p,poolId:t.id,page:{...p.page,...t.page,preset:p.id}},true)));
    el('themePoolGroup').hidden=!entries.length;
  }
  for(const section of [ideas,library])section.addEventListener('toggle',()=>{if(section.open)draw();});
  el('generateThemes').onclick=()=>{
    const words=topicWords(input.value);
    if(!validTopics(words)){input.setCustomValidity(label('topicLimit'));input.reportValidity();input.setCustomValidity('');return;}
    batch=generateThemes(words);draw();changed();
  };
  return {draw,state:()=>({text:input.value,ids:batch.map(p=>p.id)}),restore(s){
    input.value=s?.text??'';batch=(s?.ids||[]).slice(0,3).map(themePreset).filter(Boolean);draw();
  }};
}
