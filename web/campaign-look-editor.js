import {analyzeScene,imageDerivative,initialColors,paintLook,roles,scenes,sceneUrl,validCopyColor} from './campaign-look.js';
import {landingLanguage} from './campaign-language.js';

export function lookEditor({changed,label,baseLabels,editorLabels=baseLabels,initialLanguage='de',creator=false},document=window.document) {
  const $=id=>document.getElementById(id);
  const el=(tag,text)=>{const node=document.createElement(tag);if(text)node.textContent=text;return node;};
  const picker=$('sceneOptions'),fields=$('paletteFields'),sample=$('paletteSample'),state=$('paletteState');
  const reset=$('resetPalette'),lead=$('headerLead'),accent=$('headerAccent'),subline=$('description');
  const swatches=[],sceneButtons=[],copySwatches=[];
  const copy=landingLanguage(baseLabels,{preview:true});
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
  let working={},defaults,textColors={},landscapeTextColors,version=0,analyzing=false,paletteEdit;
  const orientation=creator?matchMedia('(orientation: landscape)'):null;
  const activeColors=()=>orientation?.matches&&landscapeTextColors?landscapeTextColors:textColors;
  if(creator)orientation.addEventListener('change',()=>{if(landscapeTextColors)update();});
  function trackPaletteEdit(work){
    const done=work();paletteEdit=done;
    const clear=()=>{if(paletteEdit===done)paletteEdit=null;};
    done.then(clear,clear);return done;
  }
  function update() {
    const colors=working.colors||initialColors;
    const active=activeColors();
    paintLook(sample,{...working,textColors:active},colors);
    if(creator){
      const wide=orientation.matches&&!!landscapeTextColors;
      if(wide)sample.style.setProperty('--shop-scene','url("'+sceneUrl(working,true)+'")');
      const title=document.querySelector('[data-look="pageCopy"]');
      title.textContent=label('pageCopy')+(landscapeTextColors?' · '+label(wide?'landscape':'portrait'):'');
    }
    paintCopy();
    for(const {key,index,pick,code} of copySwatches){
      const value=sample.style.getPropertyValue('--shop-copy-'+key);
      const start=key==='accent'&&sample.style.getPropertyValue('--shop-copy-start');
      pick.value=value||start||colors[index];
      code.placeholder=(start||colors[index]).toUpperCase();
      if(document.activeElement!==code)code.value=value.toUpperCase();
    }
    for(const [i,{pick,code}] of swatches.entries()){
      pick.disabled=code.disabled=analyzing;
      pick.value=colors[i];if(document.activeElement!==code)code.value=colors[i].toUpperCase();
    }
    const {background,landscapeBackground}=working;
    for(const [key,b] of sceneButtons)b.setAttribute('aria-pressed',String(!background&&!landscapeBackground&&working.scene===key));
    reset.disabled=analyzing||!!defaults&&defaults.every((value,i)=>value.toLowerCase()===colors[i].toLowerCase());
    let status='paletteAuto';
    if(creator&&background)status=landscapeBackground?'bothReady':'portraitReady';
    else if(creator&&landscapeBackground)status='landscapeReady';
    state.toggleAttribute('data-artwork',status!=='paletteAuto');
    state.textContent=label(analyzing?'analyzing':status);
  }
  function choose(scene,source){
    // Consecutive uploads can target different orientations. A preset or
    // another draft supersedes both, even if a decode is still in flight.
    const prior=creator&&source&&paletteEdit;
    const run=prior?version:++version;
    return trackPaletteEdit(async()=>{
      if(prior)await prior;
      if(run===version)await selectScene(scene,source,run);
    });
  }
  async function selectScene(scene,source,run) {
    analyzing=true;update();
    try{
      let landscape=false;
      const image=source?await imageDerivative(source,false,(w,h)=>{landscape=creator&&w>h;}):undefined;
      if(run!==version)return;
      if(landscape&&working.background&&working.colors){
        // The portrait remains the palette source, including manual edits.
        working={...working,landscapeBackground:image};
      }else{
        const next={scene};
        if(image){
          if(creator&&working.landscapeBackground)next.landscapeBackground=working.landscapeBackground;
          if(working.background)next.background=working.background;
          next[landscape?'landscapeBackground':'background']=image;
        }
        const colors=await analyzeScene(sceneUrl(next));
        if(run!==version)return;
        defaults=colors;working={...next,colors:[...colors]};
      }
    }catch{if(run===version){analyzing=false;update();state.textContent=label('imageError');}return;}
    analyzing=false;update();changed();
  }
  for(const [key,[name,image]] of Object.entries(scenes)){
    const b=el('button');b.type='button';b.style.backgroundImage='url("campaign-art/'+image+'")';
    b.append(el('span',label('scene'+key)||name));b.onclick=()=>choose(key);picker.append(b);sceneButtons.push([key,b]);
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
      delete activeColors()[key+'Lightness'];
      if(key==='accent'&&!value)delete activeColors().accentEnd;
      if(value)activeColors()[key]=value.toLowerCase();else delete activeColors()[key];
      update();changed();
    }
    pick.oninput=()=>{code.value=pick.value.toUpperCase();setColor(pick.value);};
    code.oninput=()=>{if(code.validity.valid)setColor(code.value);};
    code.onblur=()=>{code.value=sample.style.getPropertyValue('--shop-copy-'+key).toUpperCase();};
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
      ...(Object.keys(textColors).length&&{textColors:{...textColors}}),
      ...(landscapeTextColors&&{landscapeTextColors:{...landscapeTextColors}})};
  }
  function restore(look={},pending=null,merging=false) {
    if(lead.value!==(look?.lead||''))lead.value=look?.lead||'';
    if(accent.value!==(look?.accentText||''))accent.value=look?.accentText||'';
    const paletteCopy=source=>Object.fromEntries(Object.entries(source||{}).filter(([key,value])=>
      validCopyColor(key,value)&&(creator||['lead','accent','subline'].includes(key))&&
      (key!=='accentEnd'||validCopyColor('accent',source.accent))));
    textColors=paletteCopy(look?.textColors);
    landscapeTextColors=creator&&look?.landscapeTextColors?paletteCopy(look.landscapeTextColors):undefined;
    for(const {key,code} of copySwatches){
      if(!merging||document.activeElement!==code)code.value=activeColors()[key]?.toUpperCase()||'';
    }
    // Older browser drafts kept palette edits separately until confirmation.
    const palette=pending||look;
    if(merging&&sceneUrl(working)===sceneUrl(palette)&&working.background===palette?.background&&
        working.landscapeBackground===palette?.landscapeBackground&&JSON.stringify(working.colors)===JSON.stringify(palette.colors)){
      update();copy.refresh();return;
    }
    ++version;analyzing=false;paletteEdit=null;
    working={scene:palette?.scene||'coast',...(palette?.background&&{background:palette.background}),
      ...(creator&&palette?.landscapeBackground&&{landscapeBackground:palette.landscapeBackground}),...(palette?.colors&&{colors:palette.colors})};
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
    setTextColors(portrait,landscape){
      textColors={...portrait};landscapeTextColors={...landscape};
      update();changed();
    },
    requireReady(){if(analyzing)throw Error(label('analyzing'));}};
}
