import {call,node,button,actionLink,status} from './promotion-client.js';
import {genres} from './campaign-templates.js';

const genreName=id=>genres.find(g=>g.id===id)?.name||id;
export function pastCampaigns(i){
  if(!i.history?.length)return null;
  const details=node('details');details.className='media-history';
  const now=Date.now(),previous=i.history.filter(c=>c.end<=now).length;
  details.append(node('summary',previous?'Bereits teilgenommen · '+previous:i.history.some(c=>c.start<=now)?'Aktuell in einer Kampagne':'Kampagnenplatz bestätigt'));
  for(const c of i.history){
    const when=new Date(c.start).toLocaleDateString('de-DE');
    details.append(node('p',c.title+' · '+when+' · '+(c.end<=now?'Beendet':c.start>now?'Gebucht':'Läuft')));
  }
  return details;
}
async function readAll(action,params={}){
  const rows=[];let after;
  do{const p=await call(action,{...params,...(after&&{after})});rows.push(...p.items);after=p.next;}while(after);
  return rows;
}
export function ownerApplications(labels={}){
  const section=node('section'),heading=node('h2','Kampagne anfragen'),content=node('div');
  section.append(actionLink(labels['creatorLanding.heading']||'Meine Landingpages','/creator-landing.html'),heading,content);let loaded=false;
  const open=button('Eigenes Medium vorschlagen',async()=>{
    if(loaded){content.hidden=!content.hidden;return;}
    const [avatars,requests]=await Promise.all([readAll('myAvatars'),readAll('myApplications')]);
    if(!avatars.length){content.replaceChildren(node('p','Du kannst hier ein Medium deines eigenen Avatars vorschlagen.'));return;}
    loaded=true;content.replaceChildren(node('p','Schlage hauau ein Medium für eine gemeinsame Kampagne vor. Die Anfrage ist kostenlos. Bei einer Einladung siehst du den Preis und entscheidest über die Teilnahme.'));
    const artist=node('select'),media=node('select'),style=node('select'),history=node('div'),submitted=node('div');
    const label=(s,i)=>{const l=node('label',s);l.append(i);return l;};
    artist.append(...avatars.map(i=>new Option(i.owner,i.avatarId)));
    style.append(new Option('Musikstil wählen',''),...genres.map(g=>new Option(g.name,g.id)));
    content.append(label('Dein Avatar',artist),label('Dein Medium',media),history,label('Musikstil',style));
    let items=[],generation=0,busy=false;
    function gates(){
      const item=media.value!==''?items[Number(media.value)]:null;
      const existing=item&&requests.find(r=>r.genre===style.value&&r.version===item.version&&r.state==='open');
      send.disabled=busy||!style.value||!media.value||!item||!!existing;
      send.textContent=existing?'Anfrage eingereicht':'Unverbindlich anfragen';
      const badge=item&&pastCampaigns(item);history.replaceChildren(...(badge?[badge]:[]));
    }
    const send=button('Unverbindlich anfragen',async()=>{
      const item=items[Number(media.value)];if(!item||!style.value||busy)return;
      busy=true;artist.disabled=media.disabled=style.disabled=true;
      try{
        const r=await call('applyForCampaign',{genre:style.value,item:{avatarId:item.avatarId,mediaId:item.mediaId,documentId:item.documentId,mediaType:item.mediaType}});
        requests.splice(0,requests.length,...await readAll('myApplications'));showRequests();
        status(r.state==='invited'?'Für dieses Medium liegt bereits eine Einladung vor.':'Deine Anfrage liegt hauau zur Auswahl vor.');
      }finally{busy=false;artist.disabled=media.disabled=style.disabled=false;setTimeout(gates,0);}
    });
    function showRequests(){
      submitted.replaceChildren();
      if(requests.length)submitted.append(node('h3','Deine Anfragen'));
      for(const r of [...requests].sort((a,b)=>b.at-a.at)){
        const row=node('article');row.append(node('strong',r.name),node('p',r.owner+' · '+genreName(r.genre)+' · '+({open:'Eingereicht',invited:'Eingeladen',withdrawn:'Zurückgezogen'})[r.state]));
        if(r.state==='invited')row.append(actionLink('Einladung öffnen','/promotion.html?offer='+encodeURIComponent(r.campaignId)));
        if(r.state==='open')row.append(button('Zurückziehen',async()=>{
          if(!window.confirm('Diese Kampagnenanfrage zurückziehen?'))return;
          await call('withdrawApplication',{id:r.requestId});r.state='withdrawn';showRequests();gates();
        }));
        submitted.append(row);
      }
    }
    async function load(){
      const token=++generation,avatarId=artist.value;items=[];media.replaceChildren(new Option('Medien werden geladen …',''));gates();
      try{
        let cursor;const rows=[];
        do{const p=await call('myCampaignMedia',{avatarId,cursor:cursor||null});if(token!==generation)return;rows.push(...p.items);cursor=p.next;}while(cursor);
        items=rows;media.replaceChildren(new Option(rows.length?'Medium wählen':'Keine verfügbaren Medien',''),...rows.map((i,n)=>new Option(i.name,String(n))));gates();
      }catch(e){if(token===generation){media.replaceChildren(new Option('Medien nicht geladen',''));status(e.message);retry.hidden=false;}}
    }
    const retry=button('Medien erneut laden',()=>{retry.hidden=true;return load();});retry.hidden=true;
    artist.onchange=load;media.onchange=style.onchange=gates;
    content.append(retry,send,submitted);showRequests();await load();
  });
  section.insertBefore(open,content);return section;
}
