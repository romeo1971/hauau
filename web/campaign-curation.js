import {call,invoke,el,node,button,status,money} from './promotion-client.js';

import {artistSearch} from './campaign-artist-search.js';
import {genres} from './campaign-templates.js';
import {pastCampaigns} from './campaign-applications.js';
import {curationLabels,mediaViewer} from './campaign-media-view.js';
import {mediaKey as key} from './campaign-draft-selection.js';

const kindName={audio:'Audio',video:'Video',image:'Bild',document:'Dokument'};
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
export function setupCuration({draftMedia,changed,chooseFromRound,slotPrice}){
  const marks=new Map(),profiles=new Map();
  let expanded,marksRequest,marksLoaded=0,markRevision=0,roundToken=0;
  const viewer=mediaViewer();
  let labels={},suggestions=null,pool=null,poolNext=null,poolBusy=false,poolRevision=0;
  const fallback={
    "saved": "Gemerkte Medien",
    "suggestions": "Medienvorschläge",
    "previousRounds": "Medien aus früheren Runden",
    "allTypes": "Alle Medientypen",
    "singleCapacity": "{used} von 1 Platz belegt",
    "seatCapacity": "{used} von {total} Plätzen belegt",
    "landingPreview": "Landingpage ansehen",
    "priceAtPublication": "Für diese Auswahl liegt noch kein bestätigter Medienpreis vor.",
    "basketSample": "Warenkorbvorschau",
    "recipientPreview": "Empfängervorschau öffnen",
    "recipientTitle": "Vorschau für {name}",
    "previewDates": "Bitte alle Termine für die Vorschau eingeben.",
    "participate": "Teilnehmen",
    "decline": "Ablehnen",
    "closePreview": "Schließen",
    "topicTitle": "Vorlagenpool",
    "topicInput": "Keywords mit Komma trennen",
    "generateThemes": "3 Varianten rendern",
    "themePool": "Themen im Vorlagenpool",
    "topicLimit": "1 bis 8 Keywords mit jeweils höchstens 32 Zeichen eingeben.",
    "useTheme": "Verwenden",
    "keepTheme": "In Pool aufnehmen",
    "savedTheme": "Im Vorlagenpool",
    "usingTheme": "Für diese Kampagne gewählt",
    "reviewTitle": "Versand prüfen",
    "addressedTo": "Einladung an {name}",
    "reviewOne": "Einladung an {name} prüfen →",
    "reviewMany": "{count} Einladungen prüfen →",
    "editPlaces": "Plätze bearbeiten",
    "sendOne": "Einladung senden",
    "sendMany": "{count} Einladungen senden",
    "removeRecipient": "Empfänger entfernen",
    "groupTotal": "Eine Gesamtzahlung · {count} × {unit} = {total} netto",
    "slotBudgetLabel": "Werbebudget je Platz (Cent netto)",
    "slotFeeLabel": "Kampagnengebühr je Platz (Cent netto)",
    "slotTerms": "Je Platz {budget} Werbebudget + {fee} Gebühr, jeweils netto.",
    "adBudgetTotal": "Werbebudget der Kampagne",
    "equalBudgets": "Gleich verteilen",
    "budgetRemainder": "Rest",
    "paidPlatforms": "Werbung auf Facebook, Instagram und TikTok",
    "splitInvalid": "Beträge in ganzen Cent eingeben. Für TikTok und für mindestens einen der beiden anderen Kanäle muss Budget übrig bleiben.",
    "feeReduction": "Gebührenrabatt (%)",
    "standby": "Nachrückplatz",
    "groupConsent": "Mit einer Zusage bestätigt der Empfänger alle Medien und Plätze seiner Einladung.",
    "places": "Plätze",
    "campaignSeats": "Kampagnenplätze",
    "seat": "Platz {n}",
    "free": "Frei",
    "seatHint": "Entwurfsplanung bis zur Zusage. Datei auf einen Platz ziehen oder Platz und Dateinamen antippen.",
    "pickSeat": "Datei für Platz {n}",
    "assignSeat": "Platz {n} belegen",
    "cancelPick": "Abbrechen",
    "pickOccupiedSeat": "Alle Plätze sind belegt. Ziehe die Datei auf den Platz, den du ersetzen möchtest.",
    "clearSeat": "Leeren",
    "clearSeatConfirm": "{seat} leeren und „{file}“ von diesem Platz entfernen?",
    "removeFile": "„{file}“ von allen Entwurfsplätzen und aus dieser Einladung entfernen?",
    "inviteFull": "Du kannst bis zu zehn verschiedene Empfänger einladen.",
    "invalidSeat": "Dieser Platz ist im Entwurf nicht verfügbar.",
    "removeInvite": "{name} als Empfänger entfernen und alle zugehörigen Entwurfsplätze leeren?",
    "style": "Stil",
    "lockedStyle": "Eine Auswahl aus einer früheren Runde oder Anfrage ist an den bisherigen Stil gebunden.",
    "prepare": "Einladung prüfen →",
    "kind": "Medientyp",
    "play": "Abspielen",
    "preview": "Vorschau öffnen",
    "select": "Auswählen",
    "replace": "Ersetzen",
    "selected": "Ausgewählt",
    "save": "Merken",
    "savedAction": "Gemerkt",
    "remove": "Entfernen",
    "removeConfirm": "Dieses Medium aus den gemerkten Medien entfernen?",
    "noneSelected": "Belege zuerst einen Kampagnenplatz mit einem Medium.",
    "empty": "Noch keine gemerkten Medien.",
    "loading": "Medien werden geladen …",
    "suggest": "KI-Vorschläge abrufen",
    "suggesting": "Vorschläge werden gesucht …",
    "noSuggestions": "Keine passenden Medien gefunden.",
    "noPrevious": "Keine Medien aus früheren Runden verfügbar.",
    "interested": "Owner möchte erneut eingeladen werden",
    "more": "Weitere Medien",
    "retry": "Erneut laden",
    "styleUnknown": "Kampagnenstil unbekannt.",
    "styleRequired": "Dieses Medium ist für {style} vorgemerkt. Wähle diesen Stil in der Stilvorschau."
};
  const t=k=>labels['campaignAdmin.files.'+k]||fallback[k];
  const rendered=new WeakMap(),saving=new Set();
  const seatRows=new Map();
  let targetSeat=null,drag=null;
  const seatCount=()=>Number(el('seatLimit').value);
  const seatName=n=>t('seat').replace('{n}',n);
  const signs={video:'M8 4.5 19 12 8 19.5Z',audio:'M9 17V6l10-2v11 M9 8l10-2 M9 17a3 2.5 0 1 1-3-2.5 M19 15a3 2.5 0 1 1-3-2.5',image:'M3 4h18v16H3z M3 16l5-5 5 5 3-3 5 5 M15 8h1',document:'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6m-6 4h6'};
  function symbol(kind){
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');path.setAttribute('d',signs[kind]||signs.document);svg.append(path);return svg;
  }
  async function toggleMark(i){
    const id=key(i),available=!marks.has(id);
    if(saving.has(id)||(!available&&!window.confirm(t('removeConfirm'))))return;
    saving.add(id);
    try{
      const {item}=await call('bookmark',{item:mediaRef(i),available});
      markRevision++;if(available)marks.set(id,{...item,history:i.history});else marks.delete(id);
      for(const profile of profiles.values())profile.sync();
      draw();
    }finally{saving.delete(id);}
  }
  function previewButton(i,iconOnly=false,poster,observerTarget){
    const open=node('button');
    open.type='button';open.className=iconOnly?'file-play':'file-preview';
    const playable=['video','audio'].includes(i.mediaType),type=kindName[i.mediaType]||i.mediaType;
    open.title=t(playable?'play':'preview')+' · '+i.name;
    open.setAttribute('aria-label',open.title);open.setAttribute('aria-haspopup','dialog');
    const tile=iconOnly?undefined:node('span');
    if(tile){
      tile.className='file-thumb file-'+i.mediaType;tile.append(symbol(i.mediaType));tile.setAttribute('aria-hidden','true');
      open.append(tile);
    }else open.append(symbol('video'));
    viewer.bind(open,i,mediaRef(i),type,undefined,viewer.scope,performance.now(),{tile,play:playable,poster,observerTarget});
    return open;
  }
  function fileRow(i,mode){
    const row=node('div'),copy=node('span'),pick=mode==='pick';
    row.className='file-row';
    const open=previewButton(i,pick),type=kindName[i.mediaType]||i.mediaType;
    const name=node('strong',i.name),meta=node('small',[type,i.owner,mode==='pool'&&genres.find(g=>g.id===i.genre)?.name].filter(Boolean).join(' · '));
    copy.className='file-copy';copy.append(name,meta);
    if(pick){
      const action=button('',()=>assignMarked(i,targetSeat)),place=node('small');
      action.className='file-pick';action.draggable=true;action.append(copy);place.className='file-place';
      row.append(open,action,place);row.draggable=true;
      const history=pastCampaigns(i);if(history)row.append(history);
      row.ondragstart=event=>startDrag(event,i,null);
      row.ondragend=endDrag;
      return {row,action,place,open};
    }
    open.append(copy);row.append(open);
    const action=button('',()=>{
      if(mode==='save')return toggleMark(i);
      if(draftMedia.items.some(item=>key(item)===key(i))){
        if(window.confirm(t('removeFile').replace('{file}',i.name))){
          draftMedia.items=draftMedia.items.filter(item=>key(item)!==key(i));targetSeat=null;changed();
        }
      }else if(mode==='pool')return chooseFromRound(i);
    });
    action.className='file-action';row.append(action);
    const history=pastCampaigns(i);if(history)row.append(history);
    if(mode==='pool'&&i.interested)copy.append(node('small',t('interested')));
    return {row,action,open};
  }
  function removeOwner(id,name){
    if(window.confirm(t('removeInvite').replace('{name}',name))){draftMedia.removeOwner(id);targetSeat=null;changed();}
  }
  function drawInvitations(groups){
    const box=el('selection'),sections=[];
    for(const [ownerId,files] of groups){
      const section=node('section'),head=node('div'),first=files.values().next().value;
      section.className='invite-owner';head.className='library-head';
      const remove=button(t('removeRecipient'),()=>removeOwner(ownerId,first.owner));remove.className='file-action';
      remove.setAttribute('aria-label',t('removeRecipient')+' · '+first.owner);
      head.append(node('strong',t('addressedTo').replace('{name}',first.owner)),remove);section.append(head);
      for(const file of files.values()){
        const row=node('div'),copy=node('span');row.className='file-row';
        copy.className='file-copy';copy.append(node('strong',file.name),node('small',file.positions.map(seatName).join(' · ')||t('standby')));
        row.append(previewButton(file,true),copy);
        const history=pastCampaigns(file);if(history)row.append(history);
        section.append(row);
      }
      if(el('paid').checked){
        const count=Math.max(1,[...files.values()].reduce((n,file)=>n+file.positions.length,0));
        section.append(node('small',t('groupTotal').replace('{count}',count).replace('{unit}',money(slotPrice())).replace('{total}',money(count*slotPrice()))));
      }
      sections.push(section);
    }
    box.replaceChildren(...(sections.length?sections:[node('p',t('noneSelected'))]));
  }
  function files(id,items,mode,empty){
    const box=el(id),prior=rendered.get(box)||new Map(),next=new Map();
    const selected=new Set(draftMedia.items.map(key)),seats=draftMedia.seats(seatCount());
    for(const i of items){
      const k=mode==='pool'?i.poolId:key(i),signature=JSON.stringify([i.version,i.mediaId,i.name,i.owner,i.ownerId,i.poolId,i.requestId,i.genre,i.history,i.interested]);
      const cached=prior.get(k),entry=cached?.signature===signature?cached:{...fileRow(i,mode),signature};
      const pressed=mode==='save'?marks.has(key(i)):selected.has(key(i));
      if(mode==='pick'){
        const positions=seats.flatMap((item,index)=>item&&key(item)===key(i)?[seatName(index+1)]:[]);
        const standby=draftMedia.items.some(item=>!item.draftSeat&&key(item)===key(i));
        entry.place.textContent=positions.join(' · ')||(standby?t('standby'):'');
        const action=targetSeat?t('assignSeat').replace('{n}',targetSeat):t('select');
        entry.action.title=action+' · '+i.name;
        entry.action.setAttribute('aria-label',entry.action.title);
      }else{
        const label=t(mode==='save'?(pressed?'savedAction':'save'):(pressed?'remove':'select'));
        entry.action.textContent=label;entry.action.setAttribute('aria-label',label+' · '+i.name);
        entry.action.setAttribute('aria-pressed',String(pressed));
      }
      next.set(k,entry);
    }
    for(const [k,entry] of prior)if(next.get(k)!==entry){viewer.unbindTile(entry.open);entry.row.remove();}
    rendered.set(box,next);
    for(const child of Array.from(box.children))if(!child.classList.contains('file-row'))child.remove();
    let n=0;for(const {row} of next.values()){if(box.children[n]!==row)box.insertBefore(row,box.children[n]||null);n++;}
    if(!next.size&&empty){const p=node('p',empty);p.className='file-empty';box.append(p);}
  }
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
  function choose(i,options){
    const error=draftMedia.assign(i,seatCount(),options);
    if(error)throw Error(t(error));
    targetSeat=null;changed();
  }
  function assignMarked(i,seat){
    choose(i,{seat,replaceOwner:true});
    if(seat)seatRows.get(seat)?.action.focus();
  }
  function startDrag(event,item,seat){
    drag={key:key(item),seat};
    event.dataTransfer.setData('text/plain',item.name);
    event.dataTransfer.effectAllowed=seat?'move':'copy';
    el('seatGrid').classList.add('dragging');
  }
  function endDrag(){
    drag=null;el('seatGrid').classList.remove('dragging');
    for(const {row} of seatRows.values())row.classList.remove('drop-target');
  }
  function createSeat(n,item){
    const row=node('li'),label=seatName(n);
    const action=button('',()=>{
      targetSeat=n;draw();
      (el('markedList').querySelector('.file-pick')||el('cancelPick')).focus();
    });
    action.className='seat-action';action.setAttribute('aria-controls','markedList');
    const open=item?previewButton(item):null;
    if(item){
      open.append(node('strong',item.name));
      action.textContent=t('replace');action.setAttribute('aria-label',label+' · '+t('replace'));
      open.draggable=true;open.ondragstart=event=>startDrag(event,item,n);open.ondragend=endDrag;
      const clear=button(t('clearSeat'),()=>{
        if(!window.confirm(t('clearSeatConfirm').replace('{seat}',label).replace('{file}',()=>item.name)))return;
        draftMedia.clearSeat(n);targetSeat=null;changed();seatRows.get(n)?.action.focus();
      });
      clear.className='seat-action';clear.setAttribute('aria-label',label+' · '+t('clearSeat'));
      const controls=node('div');controls.className='seat-actions';controls.append(action,clear);
      row.className='occupied';row.append(node('small',label),open,controls);
    }else{
      action.append(node('strong',label),node('span',t('free')));
      action.setAttribute('aria-label',t('assignSeat').replace('{n}',n));row.append(action);
    }
    row.ondragenter=row.ondragover=event=>{
      if(!drag)return;
      event.preventDefault();event.dataTransfer.dropEffect=drag.seat?'move':'copy';row.classList.add('drop-target');
    };
    row.ondragleave=event=>{if(!row.contains(event.relatedTarget))row.classList.remove('drop-target');};
    row.ondrop=event=>{
      if(!drag)return;
      event.preventDefault();const source=drag;
      endDrag();status('');
      if(source.seat){
        draftMedia.moveSeat(source.seat,n);targetSeat=null;changed();seatRows.get(n)?.action.focus();return;
      }
      const medium=marks.get(source.key);
      if(medium)try{assignMarked(medium,n);}catch(error){status(error.message);}
    };
    return {row,item,open,action,label};
  }
  function drawSeats(count){
    const grid=el('seatGrid'),seats=draftMedia.seats(count);
    if(targetSeat>count)targetSeat=null;
    for(const [n,entry] of seatRows){
      if(n<=count&&seats[n-1]===entry.item&&entry.label===seatName(n))continue;
      if(entry.open)viewer.unbindTile(entry.open);
      entry.row.remove();seatRows.delete(n);
    }
    seats.forEach((item,index)=>{
      const n=index+1;
      if(!seatRows.has(n)){
        const entry=createSeat(n,item);
        grid.insertBefore(entry.row,grid.children[index]||null);seatRows.set(n,entry);
      }
      seatRows.get(n).row.classList.toggle('pick-target',n===targetSeat);
    });
    el('pickHint').textContent=targetSeat?t('pickSeat').replace('{n}',targetSeat):'';
    el('cancelPick').hidden=!targetSeat;
  }
  function cancelPick(){
    const n=targetSeat;targetSeat=null;draw();
    seatRows.get(n)?.action.focus();
  }
  el('cancelPick').onclick=cancelPick;
  el('media').addEventListener('keydown',event=>{if(event.key==='Escape'&&targetSeat)cancelPick();});
  function draw(){
    const seatCount=Number(el('seatLimit').value),selected=draftMedia.invitations(seatCount);
    drawSeats(seatCount);
    const filled=draftMedia.seats(seatCount).filter(Boolean).length;
    el('plannedSeats').textContent=t(seatCount===1?'singleCapacity':'seatCapacity').replace('{used}',filled).replace('{total}',seatCount);
    const [onlyRecipient]=selected.size===1?selected.values():[];
    const name=onlyRecipient?.values().next().value.owner;
    const review=name?t('reviewOne').replace('{name}',name):selected.size>1?t('reviewMany').replace('{count}',selected.size):t('prepare');
    for(const link of document.querySelectorAll('[data-review]')){
      link.textContent=review;
      link.hidden=!selected.size;
    }
    el('libraryCount').textContent=el('savedCount').textContent=marksLoaded?String(marks.size):'';
    drawInvitations(selected);
    files('markedList',marks.values(),'pick',marksLoaded?t('empty'):t('loading'));
    if(el('savedDrawer').open)files('savedFiles',marks.values(),'save',marksLoaded?t('empty'):t('loading'));
    if(el('suggestDrawer').open)files('suggestedFiles',suggestions||[],'save',suggestions?t('noSuggestions'):'');
    if(el('poolDrawer').open)files('poolList',pool||[],'pool',pool?t('noPrevious'):t('loading'));
    el('inviteSummary').hidden=!selected.size;
    const invite=el('invite').querySelector('button');
    if(invite){invite.textContent=selected.size>1?t('sendMany').replace('{count}',selected.size):t('sendOne');invite.disabled=!selected.size;}
    ai.disabled=aiBusy;
  }
  let aiBusy=false;
  const ai=button('',async()=>{
    if(aiBusy)return;
    const round=roundToken,kind=el('suggestKind').value;
    aiBusy=true;ai.textContent=t('suggesting');
    try{
      const result=await invoke('suggestCampaignCandidates',{kind,exclude:[]});
      if(round===roundToken&&kind===el('suggestKind').value)suggestions=result.items;
    }finally{aiBusy=false;ai.textContent=t('suggest');draw();}
  });
  el('aiControls').append(ai);
  el('suggestKind').onchange=()=>{roundToken++;suggestions=null;draw();};
  async function loadPool(more=false){
    if(poolBusy||(!more&&pool)||(more&&!poolNext))return;
    poolBusy=true;
    const revision=poolRevision;
    try{
      const result=await call('candidatePool',{genre:'all',after:more?poolNext:null});
      if(revision!==poolRevision)return;
      pool=[...(more?pool:[]),...result.items];poolNext=result.next;draw();
      el('poolPages').replaceChildren(...(poolNext?[button(t('more'),()=>loadPool(true))]:[]));
    }catch(e){el('poolPages').replaceChildren(node('p',e.message),button(t('retry'),()=>loadPool(more)));}
    finally{poolBusy=false;}
  }
  async function localize(){
    labels=await curationLabels();
    for(const n of document.querySelectorAll('[data-curation]'))n.textContent=t(n.dataset.curation);
    el('suggestKind').setAttribute('aria-label',t('kind'));if(!aiBusy)ai.textContent=t('suggest');
  }
  async function lists(){
    await localize();
    const box=el('markedList');box.setAttribute('aria-busy','true');
    try{await loadMarks();draw();}
    catch(error){for(const id of ['markedList','savedFiles'])el(id).replaceChildren(node('p',error.message),button(t('retry'),lists));}
    finally{box.setAttribute('aria-busy','false');}
  }
  el('poolDrawer').ontoggle=()=>{if(el('poolDrawer').open){draw();loadPool();}};
  el('savedDrawer').ontoggle=()=>{if(el('savedDrawer').open)lists();};
  el('suggestDrawer').ontoggle=()=>{if(el('suggestDrawer').open)lists();};
  function consumed(items){
    roundToken++;markRevision++;poolRevision++;
    for(const i of items)marks.delete(key(i));pool=null;poolNext=null;suggestions=null;marksLoaded=0;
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
      const id=key(i),mark=button('',()=>toggleMark(i));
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
  return {draw,lists,localize,consumed,choose,previewButton,unbindPreview:viewer.unbindTile,label:t,leaveStep(){targetSeat=null;endDrag();viewer.close();},resetPreview(){viewer.reset();},async applications(open){
    const box=el('ownerApplications');
    const rows=await pages('applications',{});
    box.replaceChildren(...rows.sort((a,b)=>a.at-b.at).map(i=>{
      const actions=node('div');actions.className='actions';
      const view=node('button','Medien ansehen'),entry=disclosure(i,view),group=node('div');
      actions.append(view,button('Für Kampagne auswählen',()=>open(i)));
      group.append(compact(i,actions),entry.host);return group;
    }));
    if(!rows.length)box.append(node('p','Es liegen keine offenen Anfragen vor.'));
  },async discover(){await Promise.all([discover(),el('savedDrawer').open||el('suggestDrawer').open?lists():localize()]);
    if(el('poolDrawer').open)await loadPool();
  },async remaining(c,box,refresh){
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
