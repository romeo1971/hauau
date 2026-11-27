import {call,invoke,el,node,button,status} from './promotion-client.js';

import {artistSearch} from './campaign-artist-search.js';
import {genres} from './campaign-templates.js';
import {pastCampaigns} from './campaign-applications.js';
import {curationLabels,mediaViewer} from './campaign-media-view.js';

const kindName={audio:'Audio',video:'Video',image:'Bild',document:'Dokument'};
const key=i=>JSON.stringify([i.avatarId,i.mediaType,i.documentId]);
const ownerCount=n=>n===1?'1 Owner':n+' Owner';
const mediaRef=i=>({avatarId:i.avatarId,mediaType:i.mediaType,mediaId:i.mediaId,documentId:i.documentId,...(i.poolId&&{poolId:i.poolId}),...(i.requestId&&{requestId:i.requestId})});

function portrait(i){
  const frame=node('span',i.owner?.trim().slice(0,1)||'♪');
  frame.className='portrait';
  if(/^https?:\/\//i.test(i.picture||'')){
    const img=node('img');img.alt='';img.loading='lazy';img.src=i.picture;
    img.onerror=()=>img.remove();frame.append(img);
  }
  return frame;
}
function compact(i,action){
  const item=node('div'),detail=node('div');item.className='candidate';
  detail.append(node('strong',i.owner),node('small',i.name+' · '+(kindName[i.mediaType]||i.mediaType)));
  const history=pastCampaigns(i);if(history)detail.append(history);
  if(i.requestId){const style=genres.find(g=>g.id===i.genre)?.name;detail.append(node('small',['Vom Owner vorgeschlagen',style,i.at&&new Date(i.at).toLocaleDateString('de-DE')].filter(Boolean).join(' · ')));}
  if(i.interested)detail.append(node('small','Möchte erneut eingeladen werden'));
  item.append(portrait(i),detail);if(action)item.append(action);return item;
}
export {mediaRef,ownerCount};
export function setupCuration({selected,changed,genre}){
  const marks=new Map(),profiles=new Map(),pool=new Map();
  let expanded,marksRequest,marksLoaded=0,markRevision=0,roundToken=0;
  const viewer=mediaViewer();
  let labels={};
  async function pages(action,params){
    const rows=[];let after;
    do{const page=await call(action,{...params,...(after&&{after})});rows.push(...page.items);after=page.next;}while(after);
    return rows;
  }
  function loadMarks(refresh=false){
    if(!refresh&&marksLoaded>Date.now()-120000)return Promise.resolve();
    if(!marksRequest){
      const rev=markRevision;
      marksRequest=pages('bookmarks',{}).then(rows=>{
        if(rev!==markRevision)return;
        marks.clear();for(const i of rows)marks.set(key(i),i);marksLoaded=Date.now();
      }).finally(()=>{marksRequest=null;});
    }
    return marksRequest;
  }
  function choose(i){
    if(selected.has(key(i))){const prior=selected.get(key(i));selected.set(key(i),{...prior,...i});changed();return;}
    if(selected.size>=10)throw Error('Die Einladungsliste enthält bereits zehn Owner.');
    if([...selected.values()].some(other=>other.ownerId===i.ownerId))throw Error('Dieser Owner ist schon ausgewählt. Entferne zuerst sein bisheriges Medium.');
    selected.set(key(i),i);changed();
  }
  function draw(){
    const seatCount=Number(el('seatLimit').value);
    el('seatGrid').replaceChildren(...Array.from({length:seatCount},(_,n)=>{
      const box=node('div');box.append(node('strong','Platz '+(n+1)),node('span','Frei'));return box;
    }));
    el('mediaCount').textContent=selected.size+' / 10 Owner';
    el('selection').replaceChildren(...[...selected.values()].map(i=>compact(i,button('Entfernen',()=>{selected.delete(key(i));changed();}))));
    if(!selected.size)el('selection').append(node('p','Wähle gemerkte Medien oder lass dir eine Auswahl für diesen Musikstil vorschlagen.'));
    const candidates=(container,items,empty)=>{
      const rows=[...items].map(i=>{
        const added=selected.has(key(i));
        const pick=button(added?'Ausgewählt':'Auswählen',()=>choose(i));pick.disabled=added;
        return compact(i,pick);
      });
      container.replaceChildren(...(rows.length?rows:[node('p',empty)]));
    };
    candidates(el('markedList'),marks.values(),'Hier erscheinen die Medien, die du bei einem Avatar merkst.');
    candidates(el('poolList'),pool.get(genre())?.rows||[],'Für diesen Musikstil sind noch keine Kandidaten aus früheren Runden verfügbar.');
    el('inviteSummary').textContent=ownerCount(selected.size)+' auf der Einladungsliste · '+seatCount+(seatCount===1?' Platz':' Plätze')+(el('paid').checked?'. Zusagen reservieren einen freien Werbeplatz für 24 Stunden. Weitere Zusagen bilden die Warteliste.':'. Die ersten Zusagen besetzen die freien Plätze.');
    const invite=el('invite').querySelector('button');
    if(invite){invite.textContent=ownerCount(selected.size)+' einladen';invite.disabled=!selected.size;}
    ai.disabled=selected.size>=10||aiBusy;
  }
  let aiBusy=false;
  const ai=button('KI-Auswahl vorschlagen',async()=>{
    if(aiBusy||selected.size>=10)return;
    const round=roundToken,style=genre(),before=[...selected.keys()].join('|');
    aiBusy=true;try{
      const result=await invoke('suggestCampaignCandidates',{genre:style,exclude:[...selected.values()].map(i=>i.ownerId)});
      if(round!==roundToken||style!==genre()||before!==[...selected.keys()].join('|'))return;
      for(const i of result.items){if(selected.size===10)break;if(![...selected.values()].some(s=>s.ownerId===i.ownerId))selected.set(key(i),i);}
      changed();status(result.items.length?ownerCount(result.items.length)+' vorgeschlagen. Du kannst die Liste vor dem Einladen ändern.':'Keine weiteren passenden Owner gefunden.');
    }finally{aiBusy=false;setTimeout(draw,0);}
  });
  el('aiControls').append(ai);
  async function lists(){
    const style=genre();
    const renderFailure=(id,error)=>el(id).replaceChildren(node('p',error.message),button('Erneut laden',lists));
    const results=await Promise.allSettled([loadMarks(),(async()=>{
      const cached=pool.get(style);
      if(cached?.time>Date.now()-120000)return;
      const rows=await pages('candidatePool',{genre:style});
      pool.set(style,{rows:rows.sort((a,b)=>Number(b.interested)-Number(a.interested)),time:Date.now()});
    })()]);
    if(genre()!==style)return;
    draw();
    if(results[0].status==='rejected')renderFailure('markedList',results[0].reason);
    if(results[1].status==='rejected')renderFailure('poolList',results[1].reason);
  }
  function consumed(items){
    roundToken++;markRevision++;
    for(const i of items)marks.delete(key(i));pool.clear();marksLoaded=0;
    for(const profile of profiles.values())profile.sync();
  }
  function mediaPanel(avatar){
    const pane=node('div'), list=node('div'), footer=node('div'),actions=new Map();
    pane.className='artist-pane';list.className='artist-media-list';pane.append(list,footer);
    let next,started=false,busy=false;
    function sync(){for(const [id,b] of actions){const saved=marks.has(id);b.textContent=saved?(labels['campaignAdmin.remembered']||'Gemerkt'):(labels['campaignAdmin.remember']||'Merken');b.setAttribute('aria-pressed',String(saved));}}
    function add(i,prepared,listScope,requestedAt){
      const row=node('div'),type=kindName[i.mediaType]||i.mediaType;
      row.className='artist-medium';
      const open=node('button');open.type='button';open.className='medium-name';open.setAttribute('aria-haspopup','dialog');
      open.append(node('small',type),node('span',i.name));
      viewer.bind(open,i,mediaRef(i),type,prepared,listScope,requestedAt);
      const id=key(i),mark=button('',async b=>{
        const available=!marks.has(id);
        if(!available&&!window.confirm('Dieses Medium aus den gemerkten Medien entfernen?'))return;
        const {item}=await call('bookmark',{item:mediaRef(i),available});
        markRevision++;if(available)marks.set(id,{...item,history:i.history});else marks.delete(id);
        sync();draw();b.focus();
      });
      actions.set(id,mark);mark.className='medium-mark';row.append(open,mark);
      const history=pastCampaigns(i);if(history)row.append(history);
      sync();list.append(row);
    }
    async function more(){
      if(busy||started&&!next)return;
      busy=true;footer.textContent='Medien werden geladen …';
      try{
        let count=0;
        do{
          const listScope=viewer.scope,requestedAt=performance.now();
          const p=await call('avatarMedia',{avatarId:avatar.avatarId,cursor:next||null,prepareVideo:true});
          const previews=new Map((p.videoPreviews||[]).map(clip=>[clip.documentId,clip]));
          if(p.videoPreview)previews.set(p.videoPreview.documentId,p.videoPreview);
          for(const item of p.items)add(item,previews.get(item.documentId),listScope,requestedAt);
          count+=p.items.length;next=p.next;started=true;
        }while(!count&&next);
        footer.replaceChildren(...(next?[button('Mehr Medien',more)]:[]));
        if(!list.children.length)footer.textContent='Dieser Avatar hat keine verfügbaren Medien.';
        viewer.warmVisible(pane);
      }catch(e){footer.replaceChildren(node('p',e.message),button('Erneut laden',more));}finally{busy=false;}
    }
    return {pane,load:()=>started?viewer.warmVisible(pane):more(),sync,time:Date.now()};
  }
  function collapse(){
    if(!expanded)return;
    viewer.leaveList();
    expanded.trigger.setAttribute('aria-expanded','false');expanded.host.hidden=true;expanded=null;
  }
  async function expand(entry,toggle=true){
    status('');
    if(expanded===entry){if(toggle)collapse();return;}
    collapse();expanded=entry;
    const {avatar,host,trigger}=entry,id=avatar.avatarId;
    trigger.setAttribute('aria-expanded','true');host.hidden=false;
    let profile=profiles.get(id);
    if(!profile||profile.time<Date.now()-120000){profile=mediaPanel(avatar);profiles.set(id,profile);}
    host.replaceChildren(profile.pane);
    try{[labels]=await Promise.all([curationLabels(),loadMarks()]);if(expanded===entry){profile.sync();await profile.load();}}
    catch(e){if(expanded===entry)host.replaceChildren(node('p',e.message),button('Erneut laden',()=>{collapse();return expand(entry);}));}
  }
  function disclosure(avatar,trigger){
    const host=node('div');host.id='media-'+crypto.randomUUID();host.hidden=true;
    trigger.type='button';trigger.setAttribute('aria-controls',host.id);trigger.setAttribute('aria-expanded','false');
    const entry={avatar,trigger,host};trigger.onclick=()=>expand(entry);return entry;
  }
  const discover=artistSearch({collapse,createRow(avatar,metrics){
    const row=node('div'),trigger=node('button'),entry=disclosure(avatar,trigger),info=node('span');
    row.className='artist-result';trigger.className='artist-row';info.className='artist-metrics';
    info.append(node('strong',avatar.owner),node('small',metrics));trigger.append(portrait(avatar),info);
    row.append(trigger,entry.host);return {element:row,trigger};
  }});
  return {draw,lists,consumed,choose,closePreview:viewer.leaveList,resetPreview:viewer.reset,async applications(open){
    const box=el('ownerApplications');
    const rows=await pages('applications',{});
    box.replaceChildren(...rows.sort((a,b)=>a.at-b.at).map(i=>{
      const actions=node('div');actions.className='actions';
      const view=node('button','Medien ansehen'),entry=disclosure(i,view),group=node('div');
      actions.append(view,button('Für Kampagne auswählen',()=>open(i)));
      group.append(compact(i,actions),entry.host);return group;
    }));
    if(!rows.length)box.append(node('p','Es liegen keine offenen Anfragen vor.'));
  },discover,async remaining(c,box,refresh){
    const [rows,{items}]=await Promise.all([pages('bookmarks',{}),call('placements',{id:c.id})]);
    const invited=new Set(items.map(i=>i.ownerId)), picks=new Map(), capacity=10-c.invitedCount;
    const eligible=rows.filter(i=>!invited.has(i.ownerId));box.replaceChildren(node('h3','Weitere gemerkte Owner einladen'));
    if(!eligible.length){box.append(node('p','Merke zuerst ein Medium eines weiteren Owners unter „Avatare finden“.'));return;}
    for(const i of eligible){
      const input=node('input'),label=node('label');input.type='checkbox';
      input.onchange=()=>{if(input.checked&&(picks.has(i.ownerId)||picks.size>=capacity)){input.checked=false;status('Ein Medium je Owner, bis zu zehn Einladungen pro Kampagne.');return;}
        if(input.checked)picks.set(i.ownerId,i);else picks.delete(i.ownerId);send.textContent=ownerCount(picks.size)+' einladen';send.disabled=!picks.size;};
      label.className='toggle-label';label.append(input,document.createTextNode(i.owner+' · '+i.name));box.append(label);
    }
    const send=button('Owner einladen',async()=>{await call('inviteMore',{id:c.id,items:[...picks.values()].map(mediaRef)});consumed(picks.values());await refresh();});send.disabled=true;box.append(send);
  }};
}
