import {analyzeScene,imageDerivative,initialColors,paintLook,roles,scenes,sceneUrl} from './campaign-look.js';
import {landingLanguage} from './campaign-language.js';

export function lookEditor({changed,label,baseLabels,editorLabels=baseLabels,translate,translationPending,initialLanguage='de'}) {
  const $=id=>document.getElementById(id);
  const el=(tag,text)=>{const node=document.createElement(tag);if(text)node.textContent=text;return node;};
  const picker=$('sceneOptions'),fields=$('paletteFields'),sample=$('paletteSample'),state=$('paletteState');
  const reset=$('resetPalette'),lead=$('headerLead'),accent=$('headerAccent'),subline=$('description');
  const swatches=[],sceneButtons=[],copySwatches=[];
  const copy=landingLanguage(baseLabels,translate,{preview:true,translationPending});
  const sampleFields=[
    [lead,'.sample-lead','campaignShop.defaultLead'],
    [accent,'strong','campaignShop.defaultAccent'],
    [subline,'.sample-subline','campaignShop.creatorLine'],
  ];
  let sampleLocale;
  function paintCopy(){
    for(const [input,selector,key] of sampleFields){
      const inherited=input.placeholder===editorLabels[key]?baseLabels[key]:input.placeholder;
      sample.querySelector(selector).textContent=copy.text(input.value.trim()||inherited||baseLabels[key]);
    }
    sample.querySelector('.sample-cta').textContent=copy.labels['campaignShop.addToCart'];
  }
  function setSampleLanguage(code){
    if(code===sampleLocale)return;
    sampleLocale=code;copy.mountSample(sample,paintCopy,code,state);
  }
  setSampleLanguage(initialLanguage);
  let working={},defaults,textColors={},version=0,analyzing=false,paletteEdit;
  function trackPaletteEdit(work){
    const done=work();paletteEdit=done;
    const clear=()=>{if(paletteEdit===done)paletteEdit=null;};
    done.then(clear,clear);return done;
  }
  function update() {
    const colors=working.colors||initialColors;
    paintLook(sample,{...working,textColors},colors);
    paintCopy();
    for(const {key,index,pick,code} of copySwatches){
      pick.value=textColors[key]||colors[index];
      code.placeholder=colors[index].toUpperCase();
      if(document.activeElement!==code)code.value=textColors[key]?.toUpperCase()||'';
    }
    for(const [i,{pick,code}] of swatches.entries()){
      pick.disabled=code.disabled=analyzing;
      pick.value=colors[i];if(document.activeElement!==code)code.value=colors[i].toUpperCase();
    }
    for(const [key,b] of sceneButtons)b.setAttribute('aria-pressed',String(!working.background&&working.scene===key));
    reset.disabled=analyzing||!!defaults&&defaults.every((value,i)=>value.toLowerCase()===colors[i].toLowerCase());
    state.textContent=label(analyzing?'analyzing':'paletteAuto');
  }
  function choose(scene,source){return trackPaletteEdit(()=>selectScene(scene,source));}
  async function selectScene(scene,source) {
    const run=++version;
    analyzing=true;update();
    try{
      const background=source?await imageDerivative(source):undefined;
      const next={scene,...(background&&{background})};
      const colors=await analyzeScene(sceneUrl(next));
      if(run!==version)return;
      defaults=colors;working={...next,colors:[...colors]};
    }catch{if(run===version){analyzing=false;update();state.textContent=label('imageError');}return;}
    analyzing=false;update();changed();
  }
  for(const [key,[name,image]] of Object.entries(scenes)){
    const b=el('button');b.type='button';b.style.backgroundImage='url("campaign-art/'+image+'")';
    b.append(el('span',key==='coast'?name:label('scene'+key)||name));b.onclick=()=>choose(key);picker.append(b);sceneButtons.push([key,b]);
  }
  for(const [index,role] of roles.entries()){
    const row=el('div'),name=el('label',label(role)),pick=el('input'),code=el('input');
    row.className='palette-field';pick.type='color';pick.id='pick-'+role;name.htmlFor=pick.id;
    code.setAttribute('aria-label',label(role)+' Hex');code.pattern='#[0-9a-fA-F]{6}';code.required=true;code.maxLength=7;code.spellcheck=false;
    function change(value){
      if(analyzing)return;
      working={...working,colors:[...(working.colors||initialColors)]};working.colors[index]=value.toLowerCase();
      update();changed();
    }
    pick.oninput=()=>{code.value=pick.value.toUpperCase();change(pick.value);};
    code.oninput=()=>{if(code.validity.valid)change(code.value);};
    code.onblur=()=>{code.value=(working.colors||initialColors)[index].toUpperCase();update();};
    row.append(name,pick,code);fields.append(row);swatches.push({pick,code});
  }
  $('sceneUpload').onchange=event=>{
    const file=event.target.files[0];event.target.value='';if(file)choose('coast',file);
  };
  for(const [key,name,index] of [['lead','leadLabel',2],['accent','accentLabel',3],['subline','subline',2]]){
    const pick=el('input'),code=el('input');
    pick.type='color';pick.setAttribute('aria-label',label(name)+' · '+label('colorLabel'));
    code.setAttribute('aria-label',label(name)+' · Hex');code.pattern='#[0-9a-fA-F]{6}';code.maxLength=7;code.spellcheck=false;
    function setColor(value){
      if(value)textColors[key]=value.toLowerCase();else delete textColors[key];
      update();changed();
    }
    pick.oninput=()=>{code.value=pick.value.toUpperCase();setColor(pick.value);};
    code.oninput=()=>{if(code.validity.valid)setColor(code.value);};
    code.onblur=()=>{code.value=textColors[key]?.toUpperCase()||'';};
    $(key+'Color').append(pick,code);copySwatches.push({key,index,pick,code});
  }
  reset.onclick=()=>trackPaletteEdit(async()=>{
    if(reset.disabled)return;
    const run=++version;analyzing=true;update();
    try{
      const colors=defaults||await analyzeScene(sceneUrl(working));
      if(run!==version)return;
      defaults=colors;working={...working,colors:[...colors]};
    }catch{if(run===version){analyzing=false;update();state.textContent=label('imageError');}return;}
    if(run===version){analyzing=false;update();changed();}
  });
  lead.oninput=accent.oninput=()=>{update();changed();};
  subline.addEventListener('input',update);
  function design() {
    return {...working,master:'showcase-v1',lead:lead.value.trim(),accentText:accent.value.trim(),
      ...(Object.keys(textColors).length&&{textColors:{...textColors}})};
  }
  function restore(look={},pending=null,merging=false) {
    if(lead.value!==(look?.lead||''))lead.value=look?.lead||'';
    if(accent.value!==(look?.accentText||''))accent.value=look?.accentText||'';
    textColors={};
    for(const {key,code} of copySwatches){
      const value=look?.textColors?.[key];
      if(/^#[a-f0-9]{6}$/i.test(value))textColors[key]=value;
      if(!merging||document.activeElement!==code)code.value=textColors[key]?.toUpperCase()||'';
    }
    // Older browser drafts kept palette edits separately until confirmation.
    const palette=pending||look;
    if(merging&&sceneUrl(working)===sceneUrl(palette)&&JSON.stringify(working.colors)===JSON.stringify(palette.colors)){
      update();copy.refresh();return;
    }
    ++version;analyzing=false;
    working={scene:palette?.scene||'coast',...(palette?.background&&{background:palette.background}),...(palette?.colors&&{colors:palette.colors})};
    defaults=sceneUrl(working)===sceneUrl()?initialColors:undefined;
    if(defaults&&!working.colors)working.colors=[...defaults];
    analyzing=!working.colors;update();copy.refresh();
    if(defaults)return;
    const run=version;
    analyzeScene(sceneUrl(working)).then(colors=>{
      if(run!==version)return;
      defaults=colors;if(!working.colors)working.colors=[...colors];
      analyzing=false;update();
    }).catch(()=>{if(run===version){analyzing=false;update();state.textContent=label('imageError');}});
  }
  return {restore,design,choose,pendingPaletteEdit:()=>paletteEdit,setSampleLanguage,refreshCopy:copy.refresh,changedText(){update();copy.refresh();},
    requireReady(){if(analyzing)throw Error(label('analyzing'));}};
}
