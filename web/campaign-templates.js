// A saved campaign keeps its edition and custom copy for the lifetime of its offer.
export const genres = [
  {id:'pop', name:'Pop', photo:0, ink:'#431029', paper:'#fff1e8', accent:'#ff659f', editions:['Pop Panorama','Pink Room','Studio Diary']},
  {id:'hiphop', name:'Hip-Hop', photo:1, ink:'#321c14', paper:'#f9e5c7', accent:'#ff9a4e', editions:['Block Party','After Hours','Beat Journal']},
  {id:'electronic', name:'Elektronik', photo:2, ink:'#062a34', paper:'#dff7f4', accent:'#68f0cd', editions:['Signal Field','Night Circuit','Patch Notes']},
  {id:'rock', name:'Indie & Rock', photo:3, ink:'#29252b', paper:'#f3eddf', accent:'#f08045', editions:['Amplifier','Backstage','Tour Diary']},
  {id:'jazz', name:'Jazz & Soul', photo:4, ink:'#392319', paper:'#f7ead3', accent:'#eeb659', editions:['Blue Hour','Late Session','Liner Notes']},
  {id:'classical', name:'Klassik', photo:5, ink:'#302724', paper:'#f7f1e6', accent:'#d9ac75', editions:['Kammermusik','Abendkonzert','Salon Edition']},
];
const formats=['sleeve','poster','notes'];
export const presets=genres.flatMap(genre=>genre.editions.map((name,index)=>({
  id:genre.id+'-'+formats[index], name, genre, format:formats[index],
  page:{preset:genre.id+'-'+formats[index],title:name,description:'',color:genre.accent,layout:'grid'}
})));
export const findPreset=id=>presets.find(p=>p.id===id);
export const artwork=genre=>'campaign-art/sleeve-'+genre.photo+'.webp';
export function element(tag,style,text){
  const n=document.createElement(tag);
  if(style)n.className=style;
  if(text!=null)n.textContent=text;
  return n;
}
export function setTheme(container,preset,color){
  container.style.setProperty('--ink',preset.genre.ink);
  container.style.setProperty('--paper',preset.genre.paper);
  container.style.setProperty('--tint',color||preset.genre.accent);
  container.style.setProperty('--photo','url("'+artwork(preset.genre)+'")');
}
export function thumbnail(p){
  const box=element('span','edition-thumb '+p.format);
  setTheme(box,p);
  box.append(element('span','thumb-photo'),element('span','thumb-name',p.name));
  return box;
}
const mediaTypes={image:'Bild',audio:'Audio',video:'Video',document:'Dokument'};
export const priceLabel=i=>i.cents===0?'Kostenlos':new Intl.NumberFormat('de-DE',{style:'currency',currency:i.currency}).format(i.cents/100);

// Used by the admin preview, the stand-alone specimen and the published campaign.
export function renderEdition(page,items,{preview=false,actions,share,places=4}={}){
  const selected=findPreset(page.preset);
  const preset=selected||presets[page.layout==='editorial'?2:0];
  const root=element('div','music-edition '+preset.format+(selected?'':' legacy-edition'));
  setTheme(root,preset,page.color);
  const head=element('div','edition-top');
  const brand=element(preview&&!share?'b':'a','wordmark','hauau');if(brand.tagName==='A')brand.href='/';
  head.append(brand,element('span','',preview?'Kampagnenvorschau':'Anzeige · Hauau-Auswahl'));
  const hero=element('div','edition-hero'),copy=element('div','edition-copy');
  if(selected)copy.append(element('p','genre-label',preset.genre.name));
  copy.append(element('h1','edition-title',page.title||preset.name));
  if(page.description)copy.append(element('p','edition-description',page.description));
  const nav=element('button','jump','Medien entdecken ↓');
  nav.type='button';
  const collection=element('div','edition-collection');
  nav.onclick=()=>collection.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  copy.append(nav);
  const photo=element('div','edition-photo');photo.setAttribute('aria-hidden','true');
  hero.append(copy,photo);
  const sub=element('div','collection-head');
  sub.append(element('h2','','Die Auswahl'));
  if(share)sub.append(share);
  collection.append(sub);
  const list=element('div','release-list');
  const rows=preview?Array.from({length:places},(_,index)=>items[index]||null):items;
  rows.forEach((i,index)=>{
    const card=element('article','release-card'+(i?'':' vacant'));
    const sleeve=element('div','release-art art-'+index);
    sleeve.setAttribute('aria-hidden','true');
    // A typographic sleeve stands in for artwork until the visitor requests a media preview.
    sleeve.append(element('span','sleeve-index',String(index+1).padStart(2,'0')));
    if(i?.thumbnail){
      const img=element('img','release-cover');img.alt='';img.loading='lazy';img.referrerPolicy='no-referrer';
      img.onload=()=>sleeve.replaceChildren(img);img.src=i.thumbnail;
    }
    const body=element('div','release-body');
    body.append(element('small','',i?[i.owner,mediaTypes[i.mediaType]].filter(Boolean).join(' · '):'Freier Platz'),
      element('h3','',i?.name||'Medium '+(index+1)));
    if(i&&Number.isFinite(i.cents))body.append(element('p','release-price',priceLabel(i)));
    card.append(sleeve,body);
    if(i&&actions)actions({card,sleeve,body,item:i,index});
    list.append(card);
  });
  collection.append(list);root.append(head,hero,collection);
  return root;
}
