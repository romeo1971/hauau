// Image files remain same-origin assets or raster derivatives stored with this design.
export const scenes = {
  coast: ['Cinematic Aurora', 'cinematic-aurora.png'], forest: ['Wald', 'theme-3.png'],
  city: ['Großstadt', 'theme-4.png'], blossoms: ['Blüten', 'theme-0.png'],
  countryside: ['Land', 'theme-5.png'], studio: ['Studio', 'theme-2.png'], pop: ['Pop', 'theme-1.png']
};
export const roles = ['surface','panel','text','accent','glow','edge'];
export const initialColors = ['#15091f','#100817','#ffffff','#ff009f','#ffb000','#e72bd4'];
export const defaultLead='Exklusive Medien mit', defaultAccent='Geschichte, Stimme und Herz.';
export function sceneUrl(look,landscape=false) {
  if(landscape&&look?.landscapeBackground)return look.landscapeBackground;
  return look?.background||look?.landscapeBackground||'campaign-art/'+(scenes[look?.scene]||scenes.coast)[1];
}
export function sceneFor(preset) {
  const art=Object.keys(scenes).find(key=>'campaign-art/'+scenes[key][1]===preset?.art);
  if(art)return art;
  const choices={pop:['blossoms','pop','coast'],hiphop:['city','studio','coast'],electronic:['studio','city','pop'],
    rock:['forest','city','countryside'],jazz:['countryside','coast','blossoms'],classical:['coast','forest','blossoms']};
  return choices[preset?.genre?.family||preset?.genre?.id]?.[['sleeve','poster','notes'].indexOf(preset?.format)]||'coast';
}
const hex=rgb=>'#'+rgb.map(n=>Math.round(n).toString(16).padStart(2,'0')).join('');
const rgb=color=>[1,3,5].map(i=>parseInt(color.slice(i,i+2),16));
const mix=(a,b,t)=>a.map((v,i)=>v*(1-t)+b[i]*t);
const light=c=>c.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4}).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
// Quantize pixels, then rank substantial colour families by frequency and chroma.
// Very dark margins and specular whites still inform surfaces, but do not dominate accents.
export function extractColors(pixels) {
  const bins=new Map();
  for(let i=0;i<pixels.length;i+=4) {
    if(pixels[i+3]<128)continue;
    const [r,g,b]=pixels.subarray(i,i+3),key=(r>>5)*64+(g>>5)*8+(b>>5);
    const bin=bins.get(key)||{count:0,sum:[0,0,0]};
    bin.count++;bin.sum[0]+=r;bin.sum[1]+=g;bin.sum[2]+=b;bins.set(key,bin);
  }
  const samples=[...bins.values()].map(bin=>{
    const c=bin.sum.map(v=>v/bin.count),chroma=(Math.max(...c)-Math.min(...c))/255;
    return {c,chroma,score:Math.sqrt(bin.count)*(.08+chroma)**1.25*Math.min(1,Math.max(...c)/160)};
  }).sort((a,b)=>b.score-a.score);
  if(!samples.length)throw Error('image');
  const primary=samples[0].c;
  const second=samples.reduce((best,row)=>row.score*Math.min(1,distance(row.c,primary)/180)**2>best.weight?
    {c:row.c,weight:row.score*Math.min(1,distance(row.c,primary)/180)**2}:best,{c:primary,weight:0}).c;
  const dark=samples.reduce((a,b)=>light(a.c)<light(b.c)?a:b).c;
  const ordered=[primary,second].sort((a,b)=>light(a)-light(b));
  function vivid(c) {
    const peak=Math.max(...c);
    if(peak===0)return [145,145,145];
    const scaled=c.map(v=>v*Math.max(1,240/peak));
    // Bring deep blues into a usable range for type and the dark button label.
    let result=scaled;
    for(let i=1;light(result)<.23&&i<=10;i++)result=mix(scaled,[255,255,255],i/16);
    return result;
  }
  const accent=vivid(ordered[0]);
  const glow=distance(primary,second)<40?mix(accent,[255,255,255],.36):vivid(ordered[1]);
  return [mix(dark,ordered[0],.07),mix(dark,ordered[0],.17),mix(ordered[0],[255,255,255],.96),accent,glow,mix(accent,glow,.3)].map(hex);
}
const analyzed=new Map();
export function analyzeScene(source) {
  if(source===sceneUrl())return Promise.resolve(initialColors);
  if(analyzed.has(source))return analyzed.get(source);
  const task=(async()=>{
    const img=new Image();img.src=source;await img.decode();
    const canvas=document.createElement('canvas');canvas.width=80;canvas.height=80;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(img,0,0,80,80);return extractColors(ctx.getImageData(0,0,80,80).data);
  })();
  if(!source.startsWith('data:')){analyzed.set(source,task);task.catch(()=>analyzed.delete(source));}
  return task;
}
const isColor=value=>typeof value==='string'&&/^#[a-f0-9]{6}$/i.test(value);
const isOffset=value=>Number.isInteger(value)&&Math.abs(value)<=100;
export function validCopyColor(key,value){
  return /^(lead|accent|accentEnd|subline)$/.test(key)?isColor(value):
    /^(lead|accent|subline)Lightness$/.test(key)&&isOffset(value);
}
// Scale RGB around the HSL midpoint. This changes only lightness and never
// rounds a previous step back into the source. Keep tinted stops away from B/W.
function tone(source,offset){
  if(!offset)return source;
  const c=rgb(source),low=Math.min(...c),high=Math.max(...c),mid=(low+high)/2;
  const edge=low===high?0:Math.min(10,mid,255-mid);
  const target=Math.max(edge,Math.min(255-edge,mid+offset*255/100));
  const scale=low===high?0:Math.min(target,255-target)/Math.min(mid,255-mid);
  return hex(c.map(channel=>target+(channel-mid)*scale));
}
export function copySources(element,palette,key){
  if(isColor(palette?.[key]))return key==='accent'&&isColor(palette.accentEnd)?[palette.accent,palette.accentEnd]:[palette[key]];
  const roles=key==='accent'?['accent','glow']:['text'];
  return roles.map(role=>element.style.getPropertyValue('--shop-'+role));
}
export function copyTones(element,palette,key){
  const delta=palette?.[key+'Lightness'];
  return copySources(element,palette,key).map(color=>tone(color,isOffset(delta)?delta:0));
}
// A suggestion is one lightness step, just like the manual buttons. Compare
// both gradient endpoints over the least readable fifth of the sampled area.
export function textTone(sources,offset,pixels,direction){
  const step=5;
  function move(sign){
    const next=Math.max(-100,Math.min(100,offset+sign*step));
    return sources.some(c=>tone(c,next)!==tone(c,offset))?next:offset;
  }
  if(direction)return move(direction);
  const samples=[];
  for(let i=0;i<pixels.length;i+=4)samples.push(light([pixels[i],pixels[i+1],pixels[i+2]])+.05);
  function contrast(delta){
    return Math.min(...sources.map(source=>{
      const level=light(rgb(tone(source,delta)))+.05;
      const ratios=samples.map(l=>Math.max(level,l)/Math.min(level,l)).sort((a,b)=>a-b);
      return ratios[Math.floor(ratios.length*.2)];
    }));
  }
  // Find the best direction over the full range. Two similar dark colours
  // can favour going darker locally even when light text is more legible.
  let best=contrast(offset),towards=0;
  for(let delta=-100;delta<=100;delta+=step){
    const score=contrast(delta);
    if(score>best){best=score;towards=Math.sign(delta-offset);}
  }
  return towards?move(towards):offset;
}
export function paintCopyColors(element,textColors,landscapeTextColors) {
  for(const [prefix,palette] of [['--shop-copy-',textColors],['--shop-wide-copy-',landscapeTextColors]]){
    const set=(key,value)=>{
      if(value)element.style.setProperty(prefix+key,value);
      else element.style.removeProperty(prefix+key);
    };
    for(const key of ['lead','accent','subline']){
      const [first,last]=copyTones(element,palette,key);
      const custom=isColor(palette?.[key])||!!palette?.[key+'Lightness'];
      set(key,custom&&!last?first:null);
      if(key==='accent'){
        set('start',last&&custom?first:null);
        set('end',last&&custom?last:null);
      }
    }
  }
  element.classList.toggle('split-copy',!!landscapeTextColors);
  element.classList.toggle('custom-wide-accent',!!element.style.getPropertyValue('--shop-wide-copy-accent'));
  element.classList.toggle('custom-copy-accent',!!element.style.getPropertyValue('--shop-copy-accent'));
}
const openViewers=new WeakMap();
export function paintLook(element,look,colors=look?.colors||initialColors) {
  roles.forEach((key,index)=>element.style.setProperty('--shop-'+key,colors[index]));
  paintCopyColors(element,look?.textColors,look?.landscapeTextColors);
  element.classList.toggle('aurora-sunset-lights',sceneUrl(look)===sceneUrl()&&[3,4,5].every(i=>colors[i].toLowerCase()===initialColors[i]));
  const endpoints=[colors[3],colors[4]].map(c=>light(rgb(c)));
  const darkContrast=(Math.min(...endpoints)+.05)/.05;
  const whiteContrast=1.05/(Math.max(...endpoints)+.05);
  element.style.setProperty('--shop-button-text',colors[3]===initialColors[3]&&colors[4]===initialColors[4]?'#ffffff':darkContrast>=whiteContrast?'#09070a':'#ffffff');
  element.style.setProperty('--shop-scene','url("'+sceneUrl(look)+'")');
  // Image analysis may complete while this shop's viewer is already open.
  const viewer=openViewers.get(element);
  if(viewer?.open)applyViewerPalette(viewer,element);
}
// Media dialogs live outside the shop. Only carry the active storefront's theme.
export function styleMediaDialog(dialog,trigger){
  const shop=trigger.closest('.scene-shop');
  if(shop){
    openViewers.set(shop,dialog);
    dialog.addEventListener('close',()=>{
      if(!dialog.open&&openViewers.get(shop)===dialog)openViewers.delete(shop);
    },{once:true});
  }
  applyViewerPalette(dialog,shop);
}
function applyViewerPalette(dialog,shop){
  dialog.classList.toggle('aurora-viewer',!!shop);
  dialog.classList.toggle('aurora-sunset-lights',!!shop?.classList.contains('aurora-sunset-lights'));
  for(const key of [...roles,'button-text','scene','wide-scene']){
    const property='--shop-'+key;
    if(shop)dialog.style.setProperty(property,shop.style.getPropertyValue(property));
    else dialog.style.removeProperty(property);
  }
  if(shop){dialog.lang=shop.lang;dialog.dir=shop.dir;}
  else{dialog.removeAttribute('lang');dialog.removeAttribute('dir');}
}
export async function imageDerivative(file,poster=false,onSize) {
  const url=URL.createObjectURL(file);
  try{
    const img=new Image();img.src=url;await img.decode();
    onSize?.(img.naturalWidth,img.naturalHeight);
    let scale=Math.min(1,(poster?640:1400)/Math.max(img.naturalWidth,img.naturalHeight));
    // Bound the size of artwork stored with the design, including up to four posters.
    while(scale>0){
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
      canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
      const format=poster?'image/jpeg':'image/webp';
      const data=canvas.toDataURL(format,.83);
      if(!data.startsWith('data:'+format+';base64,'))throw Error('format');
      if(data.length<=(poster?100000:180000))return data;
      scale*=.8;
    }
  }finally{URL.revokeObjectURL(url);}
}

export function bindMediaDismiss(dialog,close){
  let pressedOutside=false;
  const outside=event=>{
    if(event.target!==dialog)return false;
    if(dialog.classList.contains('aurora-viewer'))return true;
    const box=dialog.getBoundingClientRect();
    return event.clientX<box.left||event.clientX>=box.right||event.clientY<box.top||event.clientY>=box.bottom;
  };
  dialog.addEventListener('pointerdown',event=>{pressedOutside=event.isPrimary&&event.button===0&&outside(event);});
  dialog.addEventListener('pointercancel',()=>{pressedOutside=false;});
  dialog.addEventListener('click',event=>{
    if(pressedOutside&&outside(event))close();
    pressedOutside=false;
  });
  dialog.addEventListener('close',()=>{pressedOutside=false;});
}
