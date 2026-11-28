// The recipe travels with a template so pool, draft and live page render the same edition.
const profiles=[
  {tag:'romantisch',match:/romant|rosen?|rosé|blüt|liebe|sanft|zart|floral|pastell/,ink:'#512e3d',paper:'#fff2eb',accent:'#c67c91'},
  {tag:'verspielt',match:/verspielt|spiel|bunt|fröh|kinder|bonbon|popartig|zucker/,ink:'#432e52',paper:'#fff5db',accent:'#ef9070'},
  {tag:'modern',match:/modern|minimal|architektur|grafisch|klar|design|bauhaus/,ink:'#1b3449',paper:'#edf4f4',accent:'#5888ac'},
  {tag:'natur',match:/natur|wald|grün|botan|garten|farn|blätter|wild|moos/,ink:'#213e32',paper:'#f0f2df',accent:'#8fa477'},
  {tag:'großstadt',match:/großstadt|grossstadt|city|urban|metropol|straße|neon|berlin|nacht/,ink:'#252840',paper:'#ececf5',accent:'#9186bb'},
  {tag:'ländlich',match:/ländlich|landhaus|dorf|feld|wiese|ernte|landleben|landschaf/,ink:'#513c28',paper:'#fff4db',accent:'#c39661'},
];
export const topicTags=profiles.map(p=>p.tag);
export const themeFormats=['neon','poster','notes'];
export function topicWords(input){
  return [...new Set(input.normalize('NFC').toLocaleLowerCase('de').split(/[,;\n]+/).map(s=>s.trim().replace(/\s+/g,' ')).filter(Boolean))];
}
const word=/^[\p{L}\p{N}][\p{L}\p{N} -]{0,31}$/u;
export const validTopics=words=>words.length>0 && words.length<=8 && words.every(w=>word.test(w));
function hash(value){let h=2166136261;for(const ch of value)h=Math.imul(h^ch.codePointAt(0),16777619);return h>>>0;}
function blend(profiles,key){
  return '#'+[1,3,5].map(offset=>Math.round(profiles.reduce((sum,p)=>sum+parseInt(p[key].slice(offset,offset+2),16),0)/profiles.length).toString(16).padStart(2,'0')).join('');
}
export function themePreset(id){
  if(typeof id!=='string'||!id.startsWith('thema1~')||id.length>320)return;
  const [,format,seed,...tags]=id.split('~');
  if((format!=='sleeve'&&!themeFormats.includes(format))||!/^[a-f0-9]{8}$/.test(seed)||!validTopics(tags))return;
  const h=hash(seed+tags.join(' ')),index=Math.max(0,themeFormats.indexOf(format));
  const palette=tags.map(tag=>profiles.find(p=>p.match.test(tag))||profiles[hash(tag)%profiles.length]);
  const first=palette[h%palette.length];
  const related=[[1,5],[0,4],[4,3],[5,0],[2,1],[3,0]][profiles.indexOf(first)];
  const motifs=[...new Set([first,...palette,...related.map(i=>profiles[i])])];
  const motif=motifs[index];
  const name=tags.map(t=>t[0].toLocaleUpperCase('de')+t.slice(1)).join(' · ');
  const genre={name,ink:blend(palette,'ink'),paper:blend(palette,'paper'),accent:blend([motif,...palette],'accent')};
  const compositions=[format==='sleeve'?'Galerie':'Neon-Glas','Panorama','Journal'];
  return {id,name:name+' / '+compositions[index],format,genre,tags,art:'campaign-art/theme-'+profiles.indexOf(motif)+'.png',
    focus:22+hash(id)%57,angle:(hash(id+'tone')%19)-9,
    page:{title:(tags.includes('abendlicht')?'Im Abendlicht':name.split(' · ')[0]),description:'',color:genre.accent,layout:format==='notes'?'editorial':'grid',preset:id}};
}
export function generateThemes(tags){
  if(!validTopics(tags))return [];
  const seed=crypto.randomUUID().slice(0,8);
  return themeFormats.map(format=>themePreset(['thema1',format,seed,...tags].join('~')));
}
