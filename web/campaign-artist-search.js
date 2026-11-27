import {el,node,button,call} from './promotion-client.js';
import {curationLabels} from './campaign-media-view.js';

const de={
  tag:'Tag',first:'Vorname',last:'Nachname',nick:'Spitzname',email:'E-Mail des Owners',emailShort:'E-Mail',
  add:'Weiteren Filter wählen',choose:'Suchfeld wählen',remove:'Filter entfernen',edit:'Filter bearbeiten',
  tagHint:'Vollständiger Tag',nameHint:'Wert oder Anfang eingeben',find:'Suchen',
  since:'Letzter Login des Owners ab',minimum:'Mindestanzahl Herzen',enableHearts:'Nach Herzen filtern',
  size:'Avatare pro Seite',page:'Seite',of:'von',hits:'Treffer',empty:'Keine passenden Avatare gefunden.',
  loading:'Avatare werden gesucht …',indexing:'Die Suche wird vorbereitet. Die Treffer erscheinen automatisch.',
  retry:'Erneut suchen',heart:'Herz',hearts:'Herzen',login:'Letzter Login',unknown:'unbekannt',random:'Zufälligen Treffer öffnen',
  update:'Bitte zuerst die neue Avatar-Suchfunktion in dieser Umgebung veröffentlichen.'
};
const fields=['tag','first','last','nick','email'];

export function artistSearch({collapse,createRow}){
  const form=el('artistSearch'),input=el('search'),results=el('artistResults'),footer=el('artistPages');
  const labels={...de},facets=new Map(),drafts=new Map(),cache=new Map();
  const dateFormat=new Intl.DateTimeFormat(document.documentElement.lang||'de');
  let active=fields[0],criteria,current=null,total=0,turn=0,timer,busy=false;
  let indexStart,waitingPage,pollDelay=1000;

  function getCriteria(){
    const date=el('artistSince').value;
    return {facets:Object.fromEntries(facets),pageSize:Number(el('artistSize').value),
      minHearts:el('useArtistHearts').checked?Number(el('artistHearts').value):0,loginSince:date?new Date(date+'T00:00:00').getTime():0};
  }
  function enabled(){
    el('artistSubmit').disabled=!(facets.size||active&&input.value.trim()||el('artistSince').value||el('useArtistHearts').checked);
  }
  function selectField(field){
    if(active)drafts.set(active,input.value);
    active=field;input.value=drafts.get(field)??facets.get(field)??'';
    drawFields();input.focus();
  }
  function drawFields(){
    const applied=el('artistApplied'),choices=el('artistChoices');applied.replaceChildren();choices.replaceChildren();
    const remaining=fields.filter(field=>!facets.has(field));
    if(!active){
      active=remaining[0]??Array.from(facets.keys()).pop();
      input.value=drafts.get(active)??facets.get(active)??'';
    }
    for(const [field,value] of facets){
      const chip=node('span'),edit=button(labels[field]+' · '+value,()=>selectField(field)),remove=button('×',()=>{
        facets.delete(field);drafts.delete(field);
        if(active===field){active='';input.value='';}
        drawFields();return search();
      });
      chip.className='artist-applied';edit.setAttribute('aria-pressed',String(active===field));edit.setAttribute('aria-label',labels.edit+' · '+labels[field]+' '+value);
      remove.setAttribute('aria-label',labels.remove+' · '+labels[field]);chip.append(edit,remove);applied.append(chip);
    }
    choices.setAttribute('aria-label',facets.size?labels.add:labels.choose);
    for(const f of remaining){
      const pick=button(f==='email'?labels.emailShort:labels[f],()=>selectField(f));
      if(f==='email'){pick.title=labels[f];pick.setAttribute('aria-label',labels[f]);}
      pick.setAttribute('aria-pressed',String(active===f));choices.append(pick);
    }
    el('artistField').textContent=labels[active];input.inputMode=active==='email'?'email':'search';
    input.placeholder=active==='tag'?labels.tagHint:labels.nameHint;enabled();
  }
  function clear(){
    clearTimeout(timer);waitingPage=null;pollDelay=1000;turn++;busy=false;collapse();cache.clear();current=null;total=0;results.replaceChildren();footer.replaceChildren();
  }
  function render(page){
    current=page;collapse();results.replaceChildren();footer.replaceChildren();
    const triggers=[];
    for(const a of page.items){
      const when=a.lastLoginAt?dateFormat.format(a.lastLoginAt):labels.unknown;
      const row=createRow(a,a.hearts+' '+(a.hearts===1?labels.heart:labels.hearts)+' · '+labels.login+' '+when);
      row.trigger.dataset.avatarId=a.avatarId;results.append(row.element);triggers.push(row.trigger);
      if(a.avatarId===page.expanded)row.trigger.click();
    }
    if(!total){footer.textContent=labels.empty;return;}
    const last=Math.ceil(total/criteria.pageSize),n=page.number;
    footer.append(node('span',labels.page+' '+n+' '+labels.of+' '+last+' · '+total+' '+labels.hits));
    if(last>1){
      let previous=0;
      for(const i of [...new Set([1,n-1,n,n+1,last])].filter(i=>i>0&&i<=last).sort((a,b)=>a-b)){
        if(previous&&i>previous+1)footer.append(node('span','…'));
        const b=button(i,()=>navigate(i));b.setAttribute('aria-label',labels.page+' '+i);
        if(i===n){b.setAttribute('aria-current','page');b.disabled=true;}footer.append(b);previous=i;
      }
    }
    if(triggers.length>1)footer.append(button(labels.random,()=>{
      const b=triggers[Math.floor(Math.random()*triggers.length)];b.focus();if(b.getAttribute('aria-expanded')!=='true')b.click();
    }));
  }
  function navigate(n){
    if(busy||!current)return;
    current.expanded=results.querySelector('[aria-expanded=true]')?.dataset.avatarId;
    const found=cache.get(n);
    if(found&&found.time>Date.now()-120000){render(found);return;}
    const last=Math.ceil(total/criteria.pageSize);
    if(n===1)return load(1,'first');
    if(n===last)return load(n,'last');
    return n<current.number?load(n,'before',current.first):load(n,'after',current.last);
  }
  function resumeIndexSearch(){
    if(waitingPage&&!el('discover').hidden&&!document.hidden){
      const {number,edge,cursor}=waitingPage;
      return load(number,edge,cursor);
    }
  }
  document.addEventListener('visibilitychange',resumeIndexSearch);
  async function load(number,edge,cursor){
    const token=++turn;busy=true;clearTimeout(timer);
    if(!waitingPage)footer.textContent=labels.loading;
    waitingPage=null;
    try{
      const data=await call('avatarSearch',{...criteria,edge,...(cursor&&{cursor})});
      if(token!==turn)return;
      if(data.needsIndex||data.indexing){
        footer.textContent=labels.indexing;
        if(data.needsIndex){
          indexStart??=call('startArtistIndex').finally(()=>{indexStart=null;});
          await indexStart;
          if(token!==turn)return;
        }
        waitingPage={number,edge,cursor};
        timer=setTimeout(resumeIndexSearch,pollDelay);
        pollDelay=Math.min(pollDelay*2,30000);
        return;
      }
      if(data.searchVersion!==2)throw Error(labels.update);
      if(data.total!=null)total=data.total;
      if(edge==='last')number=Math.max(1,Math.ceil(total/criteria.pageSize));
      if((!data.items.length||number>Math.ceil(total/criteria.pageSize))&&number>1)return load(1,'first');
      const page={...data,number,time:Date.now()};cache.delete(number);cache.set(number,page);
      if(cache.size>6)cache.delete(cache.keys().next().value);render(page);
    }catch(e){
      if(token===turn)footer.replaceChildren(node('span',e.message),button(labels.retry,()=>load(number,edge,cursor)));
    }finally{if(token===turn)busy=false;}
  }
  function search(){
    const next=getCriteria();
    if((busy||waitingPage)&&JSON.stringify(criteria)===JSON.stringify(next))return;
    clear();criteria=next;
    if(facets.size||next.minHearts||next.loginSince)return load(1,'first');
  }
  function toggleHearts(){
    const on=el('useArtistHearts').checked;el('artistHeartThreshold').hidden=!on;el('artistHearts').disabled=!on;enabled();
  }
  el('useArtistHearts').onchange=()=>{toggleHearts();if(current||criteria)return search();};
  const dateButton=el('artistDateToggle'),dateField=el('artistDateField'),dateInput=el('artistSince');
  function describeDate(){
    dateButton.toggleAttribute('data-filtered',!!dateInput.value);
    dateButton.title=labels.since+(dateInput.value?' · '+dateFormat.format(new Date(dateInput.value+'T00:00:00')):'');
    dateButton.setAttribute('aria-label',dateButton.title);
  }
  dateButton.onclick=()=>{
    dateField.hidden=!dateField.hidden;
    dateButton.setAttribute('aria-expanded',String(!dateField.hidden));
    if(!dateField.hidden)dateInput.focus();
  };
  dateInput.oninput=()=>{describeDate();enabled();};
  dateInput.onchange=()=>{describeDate();enabled();if(criteria)return search();};
  input.oninput=enabled;
  form.onsubmit=e=>{
    e.preventDefault();
    if(active&&input.value.trim()){facets.set(active,input.value.trim());drafts.delete(active);active='';input.value='';drawFields();}
    search();
  };
  el('artistSize').onchange=()=>{if(criteria&&form.reportValidity())search();};
  toggleHearts();drawFields();
  return async function discover(){
    const locale=await curationLabels();
    for(const k of Object.keys(labels))labels[k]=locale['campaignAdmin.artist.'+k]||de[k];
    for(const item of form.querySelectorAll('[data-artist-label]'))item.textContent=labels[item.dataset.artistLabel];
    describeDate();
    const hearts=el('useArtistHearts'),size=el('artistSize');
    hearts.setAttribute('aria-label',labels.enableHearts);hearts.parentElement.title=labels.enableHearts;
    size.setAttribute('aria-label',labels.size);size.title=labels.size;
    el('artistSubmit').textContent=labels.find;drawFields();resumeIndexSearch();
  };
}
