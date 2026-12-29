import {initialColors} from './campaign-look.js';

// Only editable fields participate in a merge. The server owns revisions and
// the expanded media details (including whether a reference is still usable).
export const refOf=item=>item&&({avatarId:item.avatarId,mediaType:item.mediaType,documentId:item.documentId,mediaId:item.mediaId,version:item.version});
export const slotOf=item=>item&&({...refOf(item),...(item.caption&&{caption:item.caption}),...(item.poster&&{poster:item.poster}),
  ...(typeof item.enabled==='boolean'&&{enabled:item.enabled}),...(Array.isArray(item.faqIds)&&{faqIds:[...item.faqIds]})});

export function mediaSelection(draft){
  const slotCount=Number.isInteger(draft.slotCount)&&draft.slotCount>=1&&draft.slotCount<=4?draft.slotCount:draft.items.length;
  const items=draft.items.map((row,index)=>{
    const item=slotOf(row);
    if(item&&index>=slotCount)item.enabled=false;
    return item;
  });
  while(items.length>slotCount&&!items.at(-1))items.pop();
  while(items.length<slotCount)items.push(null);
  // Old drafts need their authorized question list before individual choices can be derived.
  const includeQuestions=items.some(item=>item&&!Array.isArray(item.faqIds))?!!draft.includeQuestions:
    items.some(item=>item?.enabled&&item.faqIds.length>0);
  return {slotCount,items,includeQuestions};
}
export function editableDraft(draft){
  const design=draft.design,look=design.look||{},scene=look.scene||'coast';
  return {avatarId:draft.avatarId,...mediaSelection(draft),
    design:{title:design.title||'',description:design.description||'',language:design.language||'de',
      look:{scene,background:look.background,landscapeBackground:look.landscapeBackground,
        colors:look.colors||(!look.background&&!look.landscapeBackground&&scene==='coast'?initialColors:undefined),
        lead:look.lead||'',accentText:look.accentText||'',textColors:look.textColors||{},
        landscapeTextColors:look.landscapeTextColors}}};
}

export function same(a,b){
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a);
  return keys.every(key=>same(a[key],b[key]))&&Object.keys(b).every(key=>key in a||b[key]===undefined);
}

export function mergeDraft(base,mine,theirs){
  let conflict=false,orderConflict=false;
  function merge(a,b,c,path,index){
    if(same(b,c)||same(c,a))return b;
    if(same(b,a))return c;
    if(path==='items'&&mine.slotCount&&theirs.slotCount){
      // The count limits visibility independently. A shortened list may only
      // have dropped empty places which another tab just filled.
      const length=Math.max(a.length,b.length,c.length);
      const rows=Array.from({length},(_,i)=>merge(a[i]??null,b[i]??null,c[i]??null,'slot',i));
      // Keep a disputed reorder intact. Applying half a swap can duplicate a
      // file and move a question selection to the wrong occurrence.
      return orderConflict?b:rows;
    }
    if(path==='slot'){
      const parked=(row,count)=>index>=count&&a&&same({...a,enabled:false},row);
      if(parked(c,theirs.slotCount))return b&&{...b,enabled:false};
      if(parked(b,mine.slotCount))return c&&{...c,enabled:false};
      if(!same(refOf(a),refOf(b))||!same(refOf(a),refOf(c))){
        conflict=orderConflict=true;
        return b;
      }
    }
    if(path==='faqIds'&&[a,b,c].every(Array.isArray)){
      // Independent switches on the same versioned file. A deselected ID
      // stays off even if the other editor changed another question.
      return [...new Set([...b,...c])].filter(id=>!a.includes(id)||b.includes(id)&&c.includes(id)).sort();
    }
    if(path==='items' || path==='colors'&&[a,b,c].every(Array.isArray)){
      // A remote shrink cannot discard a locally edited position.
      const lost=(short,long)=>short.length<a.length&&long.slice(short.length).some((item,i)=>!same(item,a[i+short.length]));
      const lengthConflict=lost(c,b)||lost(b,c);
      if(lengthConflict)conflict=true;
      const length=lengthConflict?b.length:merge(a.length,b.length,c.length,'length');
      return Array.from({length},(_,i)=>merge(a[i],b[i],c[i],'position')??null);
    }
    if(path!=='position'&&[a,b,c].every(x=>x&&typeof x==='object'&&!Array.isArray(x))){
      const result={};
      const palette=x=>[x.scene,x.background,x.landscapeBackground,x.colors];
      const differentScene=path==='look'&&(b.scene!==c.scene||b.background!==c.background||
        !b.background&&b.landscapeBackground!==c.landscapeBackground);
      // Separate tabs can each supply one orientation. As with consecutive
      // uploads, the portrait is the source of the shared palette.
      const pair=(p,l)=>p.background&&l.landscapeBackground&&p.scene===l.scene&&
        p.background!==a.background&&l.landscapeBackground!==a.landscapeBackground&&
        p.landscapeBackground===a.landscapeBackground&&l.background===a.background;
      const portrait=differentScene&&(pair(b,c)?b:pair(c,b)?c:null);
      const keepPalette=differentScene&&!portrait&&!same(palette(a),palette(b))&&!same(palette(a),palette(c));
      if(keepPalette)conflict=true;
      for(const key of new Set([...Object.keys(a),...Object.keys(b),...Object.keys(c)])){
        const value=portrait&&key==='colors'?portrait.colors:
          keepPalette&&['scene','background','landscapeBackground','colors'].includes(key)?b[key]:merge(a[key],b[key],c[key],key);
        if(value!==undefined)result[key]=value;
      }
      return result;
    }
    conflict=true;
    return b;
  }
  const value=merge(base,mine,theirs,'draft');
  return {value:value.items?{...value,...mediaSelection(value)}:value,conflict};
}
