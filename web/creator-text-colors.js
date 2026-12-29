import {copySources,copyTones,paintCopyColors,sceneUrl,textTone,validCopyColor} from './campaign-look.js';
import {same} from './creator-draft-merge.js?rev=6';

// Match the actual crop of the displayed scene, including centred cover photos
// and offset preset artwork. Sample individual lines instead of the full header.
function sceneSamples(edition,image){
  const document=edition.ownerDocument;
  const box=edition.getBoundingClientRect(),style=getComputedStyle(edition,'::before');
  const height=parseFloat(style.height);
  const scale=Math.max(box.width/image.naturalWidth,style.backgroundSize==='cover'?height/image.naturalHeight:0);
  const offset=(value,space)=>value.endsWith('%')?parseFloat(value)*space/100:parseFloat(value);
  const left=box.left+offset(style.backgroundPositionX,box.width-image.naturalWidth*scale);
  const top=box.top+offset(style.backgroundPositionY,height-image.naturalHeight*scale);
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
  canvas.width=24;
  return selector=>{
    const range=document.createRange();
    range.selectNodeContents(edition.querySelector(selector));
    const lines=[...range.getClientRects()].filter(r=>r.width&&r.height);
    if(!lines.length)return;
    canvas.height=lines.length*4;
    ctx.fillStyle=style.getPropertyValue('--shop-surface');ctx.fillRect(0,0,canvas.width,canvas.height);
    lines.forEach((line,i)=>ctx.drawImage(image,(line.left-left)/scale,(line.top-top)/scale,
      line.width/scale,line.height/scale,0,i*4,24,4));
    return ctx.getImageData(0,0,canvas.width,canvas.height).data;
  };
}

const fields={lead:'previewLead',accent:'previewAccent',accentEnd:'previewAccentEnd',subline:'previewSubline'};

export function showCopyPickers(edition,value){
  const document=edition.ownerDocument;
  const [accent,accentEnd]=copyTones(edition,value,'accent');
  const tones={lead:copyTones(edition,value,'lead')[0],accent,accentEnd,subline:copyTones(edition,value,'subline')[0]};
  const gradient=document.getElementById('previewGradient');
  gradient.classList.toggle('has-end',!!accentEnd);
  gradient.style.setProperty('--gradient-start',accent);
  gradient.style.setProperty('--gradient-end',accentEnd||accent);
  document.getElementById('previewGradientLabel').hidden=!accentEnd;
  document.getElementById('previewAccentLabel').hidden=!!accentEnd;
  document.getElementById('previewAccent').setAttribute('aria-labelledby',accentEnd?'previewStartLabel':'previewAccentLabel');
  document.getElementById('adjustTextColors').style.setProperty('--preview-accent',getComputedStyle(gradient).getPropertyValue('--shop-gradient'));
  for(const [key,id] of Object.entries(fields)){
    const input=document.getElementById(id);
    input.parentElement.hidden=!tones[key];
    if(tones[key]&&input.value!==tones[key])input.value=tones[key];
  }
}

export function previewTextColors({edition,look,labels,steps,current,apply}){
  const document=edition.ownerDocument;
  const el=id=>document.getElementById(id),dialog=el('ownerPreviewDialog');
  const bar=el('textColorTools'),adjust=el('adjustTextColors'),status=el('textColorStatus');
  const t=key=>labels['creatorLanding.'+key];
  const roles=[['lead','.shop-lead'],['accent','.shop-head-copy em'],['subline','.shop-head-copy p']];
  adjust.title=t('adjustTextColors');
  const orientation=document.defaultView.matchMedia('(orientation: landscape)');
  const format=()=>orientation.matches?'landscape':'portrait';
  const base={portrait:look.textColors||{},landscape:look.landscapeTextColors??look.textColors??{}};
  const histories={portrait:[],landscape:[]};
  const history=()=>histories[format()];
  const colors=key=>histories[key].at(-1)||base[key];
  const proposal=el('suggestTextColors');
  let image,pending,picking;
  function show(message=''){
    const key=format(),value=colors(key);
    paintCopyColors(edition,colors('portrait'),colors('landscape'));
    showCopyPickers(edition,value);
    el('textColorFormat').textContent=labels['campaignLook.'+key];
    adjust.setAttribute('aria-expanded',String(!bar.hidden));
    proposal.disabled=!!pending;
    proposal.setAttribute('aria-busy',String(!!pending));
    el('undoTextColors').disabled=!history().length;
    el('resetTextColors').disabled=!Object.keys(value).length;
    // The early preview can edit locally. Only the authenticated editor can save.
    el('applyTextColors').disabled=!apply||same(value,base[key]);
    status.textContent=message;
  }
  function change(next,auto=false){
    pending=null;picking=null;
    if(same(next,colors(format()))){show(auto?t('maxTextContrast'):'');return;}
    history().push(next);show();
  }
  for(const [key,id] of Object.entries(fields)){
    const input=el(id);
    input.oninput=()=>{
      const active=colors(format()),next={...active};
      const role=key==='accentEnd'?'accent':key;
      // Changing one end keeps the other end exactly as displayed.
      if(role==='accent'){
        const [start,end]=copyTones(edition,active,role);
        if(end){next.accent=start;next.accentEnd=end;}
      }
      delete next[role+'Lightness'];
      next[key]=input.value;
      // All events from dragging a single native picker are one undo step.
      if(picking===input)history().pop();
      change(next);
      if(history().at(-1)===next)picking=input;
    };
    input.onchange=input.onblur=()=>{picking=null;};
  }
  function suggest(direction,samples){
    const value=colors(format()),next={...value};
    for(const [key,selector] of roles){
      const pixels=samples?.(selector);
      if(!direction&&!pixels)continue;
      const field=key+'Lightness';
      const delta=textTone(copySources(edition,value,key),value[field]??0,pixels,direction);
      if(delta)next[field]=delta;
      else delete next[field];
    }
    change(next,!direction);
  }
  function end(){
    pending=null;picking=null;histories.portrait=[];histories.landscape=[];bar.hidden=true;show();
  }
  function finishFormat(){
    pending=null;picking=null;histories[format()]=[];bar.hidden=true;show();
    adjust.focus({preventScroll:true});
  }
  function rotate(){
    // The media-query event can arrive after the first click in the new layout.
    picking=null;
    if(pending?.format!==format())pending=null;
    if(history().length)bar.hidden=false;
    show();
  }
  orientation.addEventListener('change',rotate);
  adjust.onclick=()=>{bar.hidden=false;show();};
  proposal.onclick=async()=>{
    const run=pending={format:format()};
    show();
    try{
      const url=sceneUrl(look,orientation.matches);
      if(image?.getAttribute('src')!==url){image=new Image();image.src=url;}
      await image.decode();
      if(pending!==run||!dialog.open)return;
      if(run.format!==format())return rotate();
      suggest(0,sceneSamples(edition,image));
    }catch{
      if(pending!==run)return;
      image=null;pending=null;show(t('textAnalysisError'));
    }
  };
  el('lighterTextColors').onclick=()=>suggest(1);
  el('darkerTextColors').onclick=()=>suggest(-1);
  el('undoTextColors').onclick=()=>{pending=null;picking=null;history().pop();show();};
  el('resetTextColors').onclick=()=>change({});
  el('cancelTextColors').onclick=finishFormat;
  el('applyTextColors').onclick=()=>{
    if(!apply||!current()){show(t('newerDraft'));return;}
    base[format()]=colors(format());
    const message=apply(base.portrait,base.landscape);
    finishFormat();status.textContent=message;
  };
  for(const key of Object.keys(histories)){
    const rows=steps?.[key];
    if(Array.isArray(rows)&&rows.every(row=>row&&Object.entries(row).every(([name,v])=>validCopyColor(name,v))))histories[key]=rows;
  }
  bar.hidden=!steps?.open&&!history().length;show();
  return {steps:()=>!bar.hidden||histories.portrait.length||histories.landscape.length?{...histories,open:!bar.hidden}:undefined,end,dispose(){
    orientation.removeEventListener('change',rotate);
    end();image=null;
    for(const button of [adjust,...bar.querySelectorAll('button')])button.onclick=null;
    for(const input of bar.querySelectorAll('input'))input.oninput=input.onchange=input.onblur=null;
  }};
}
