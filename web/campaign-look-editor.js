import {analyzeScene,imageDerivative,initialColors,paintLook,roles,scenes,sceneUrl} from './campaign-look.js';

export function lookEditor({changed,label}) {
  const $=id=>document.getElementById(id);
  const el=(tag,text)=>{const node=document.createElement(tag);if(text)node.textContent=text;return node;};
  const picker=$('sceneOptions'),fields=$('paletteFields'),sample=$('paletteSample'),state=$('paletteState');
  const apply=$('applyPalette'),lead=$('headerLead'),accent=$('headerAccent');
  const swatches=[],sceneButtons=[];
  let saved={},working={},artist='',version=0,artistVersion=0,analyzing=false,uploading=false,dirty=false;
  function update() {
    const colors=working.colors||initialColors;
    paintLook(sample,working,colors);
    sample.querySelector('.sample-lead').textContent=lead.value.trim()||lead.placeholder;
    sample.querySelector('strong').textContent=accent.value.trim()||accent.placeholder;
    $('paletteArtist').hidden=!artist;
    if(artist)$('paletteArtist').src=artist;else $('paletteArtist').removeAttribute('src');
    $('removeArtist').hidden=!artist;
    for(const [i,{pick,code}] of swatches.entries()){
      pick.value=colors[i];if(document.activeElement!==code)code.value=colors[i].toUpperCase();
    }
    for(const [key,b] of sceneButtons)b.setAttribute('aria-pressed',String(!working.background&&working.scene===key));
    apply.disabled=analyzing||(!dirty&&!!saved.colors)||!working.colors||swatches.some(({code})=>!code.validity.valid);
    state.textContent=label(analyzing?'analyzing':dirty?'pending':saved.colors?'applied':'suggested');
  }
  async function choose(scene,source) {
    const run=++version;
    analyzing=true;update();
    try{
      const background=source?await imageDerivative(source):undefined;
      const next={scene,...(background&&{background})};
      const colors=await analyzeScene(sceneUrl(next));
      if(run!==version)return;
      working={...next,colors:[...colors]};dirty=true;changed();
    }catch{if(run===version){analyzing=false;update();state.textContent=label('imageError');return;}}
    finally{if(run===version&&analyzing){analyzing=false;update();}}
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
      dirty=true;update();changed();
    }
    pick.oninput=()=>{code.value=pick.value.toUpperCase();change(pick.value);};
    code.oninput=()=>{if(code.validity.valid)change(code.value);else apply.disabled=true;};
    code.onblur=()=>{code.value=(working.colors||initialColors)[index].toUpperCase();update();};
    row.append(name,pick,code);fields.append(row);swatches.push({pick,code});
  }
  $('sceneUpload').onchange=event=>{
    const file=event.target.files[0];event.target.value='';if(file)choose('coast',file);
  };
  $('artistUpload').onchange=async event=>{
    const file=event.target.files[0];event.target.value='';if(!file)return;
    const run=++artistVersion;uploading=true;state.textContent=label('loadingArtist');
    try{const result=await imageDerivative(file);if(run===artistVersion){artist=result;update();changed();}}
    catch{if(run===artistVersion)state.textContent=label('imageError');}
    finally{if(run===artistVersion)uploading=false;}
  };
  $('removeArtist').onclick=()=>{
    if(!confirm(label('removeArtistConfirm')))return;
    ++artistVersion;uploading=false;artist='';update();changed();
  };
  apply.onclick=()=>{if(apply.disabled)return;saved={...working,colors:[...working.colors]};dirty=false;update();changed();};
  lead.oninput=accent.oninput=()=>{update();changed();};
  function design(preview=false) {
    const look=preview?working:saved;
    return {...look,master:'showcase-v1',lead:lead.value.trim(),accentText:accent.value.trim(),...(artist&&{artist})};
  }
  function restore(look={},pending=null) {
    ++version;++artistVersion;uploading=false;analyzing=false;
    const {lead:first='',accentText:last='',artist:image='',...base}=look||{};
    lead.value=first;accent.value=last;artist=image;
    saved={scene:'coast',...base};working=pending||saved;dirty=!!pending;update();
    if(!working.colors){
      const run=version;
      analyzeScene(sceneUrl(working)).then(colors=>{
        if(run!==version||dirty)return;
        working={...working,colors};update();
      }).catch(()=>{if(run===version){state.textContent=label('imageError');}});
    }
  }
  return {restore,design,choose,changedText:update,pending:()=>dirty?working:null,
    requireApplied(){if(analyzing||uploading||dirty||!saved.colors)throw Error(label('confirmFirst'));}};
}
