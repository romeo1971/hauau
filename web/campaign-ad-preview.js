export function campaignAdPreview(dialog,read){
  const picker=dialog.querySelector('select'), player=dialog.querySelector('video');
  const message=dialog.querySelector('[role=status]'),retry=dialog.querySelector('[data-retry]');
  const saved=new Map();
  let campaign,selected=0,playing,request=0,expiry;

  function pause(){
    request++;
    if(playing && player.readyState)playing.position=player.currentTime;
    playing=undefined;
    player.onloadedmetadata=null;
    player.pause();player.removeAttribute('src');player.load();player.hidden=true;
  }
  function reset(){
    pause();
    if(dialog.open)dialog.close();
    for(const clip of saved.values())URL.revokeObjectURL(clip.url);
    saved.clear();campaign=undefined;selected=0;clearTimeout(expiry);
  }
  function expire(){
    const remaining=campaign.end-Date.now();
    if(remaining<=0){reset();return;}
    expiry=setTimeout(expire,Math.min(remaining,2147483647));
  }
  async function load(){
    pause();
    const turn=request,index=picker.selectedIndex,old=saved.get(index);
    selected=index;
    const current=()=>request===turn && dialog.open && Date.now()<campaign.end;
    retry.hidden=true;message.textContent='Videoanzeige wird geladen …';
    try{
      let result=await read({id:campaign.id,index,knownKey:old?.key??null});
      if(!current())return;
      if(result.preparing){
        message.textContent='Die Videoanzeigen werden vorbereitet.';retry.hidden=false;return;
      }
      if(!result.unchanged){
        const parts=[],key=result.key;
        for(;;){
          parts.push(Uint8Array.from(atob(result.data),ch=>ch.charCodeAt(0)));
          if(result.next==null)break;
          result=await read({id:campaign.id,index,offset:result.next,partKey:key});
          if(!current())return;
          if(result.key!==key)throw Error('Die Videoanzeige hat sich geändert.');
        }
        if(old)URL.revokeObjectURL(old.url);
        saved.set(index,{key,url:URL.createObjectURL(new Blob(parts,{type:'video/mp4'})),position:0});
      }
      playing=saved.get(index);
      player.onloadedmetadata=()=>{if(current() && playing.position<player.duration)player.currentTime=playing.position;};
      player.src=playing.url;player.hidden=false;message.textContent='';
    }catch(error){
      if(!current())return;
      message.textContent=error.message;retry.hidden=false;
    }
  }
  picker.onchange=load;retry.onclick=load;
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{if(!dialog.open)pause();});
  return {reset,open(c){
    if(campaign?.id!==c.id || campaign.end!==c.end){reset();campaign=c;expire();}
    if(!campaign)return;
    picker.replaceChildren(...c.items.map(item=>new Option(item.owner+' · '+item.name)));
    picker.selectedIndex=selected;
    dialog.showModal();return load();
  }};
}
