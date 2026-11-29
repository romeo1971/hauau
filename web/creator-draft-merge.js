import {initialColors} from './campaign-look.js';

// Only editable fields participate in a merge. The server owns revisions and
// the expanded media details (including whether a reference is still usable).
export const refOf=item=>item&&({avatarId:item.avatarId,mediaType:item.mediaType,documentId:item.documentId,mediaId:item.mediaId,version:item.version});
export function editableDraft(draft){
  const design=draft.design,look=design.look||{},scene=look.scene||'coast';
  return {avatarId:draft.avatarId,items:draft.items.map(refOf),includeQuestions:!!draft.includeQuestions,
    design:{title:design.title||'',description:design.description||'',language:design.language||'de',
      look:{scene,background:look.background,colors:look.colors||(!look.background&&scene==='coast'?initialColors:undefined),
        lead:look.lead||'',accentText:look.accentText||'',textColors:look.textColors||{}}}};
}

export function same(a,b){
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a);
  return keys.every(key=>same(a[key],b[key]))&&Object.keys(b).every(key=>key in a||b[key]===undefined);
}

export function mergeDraft(base,mine,theirs){
  let conflict=false;
  function merge(a,b,c,path){
    if(same(b,c)||same(c,a))return b;
    if(same(b,a))return c;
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
      const palette=x=>[x.scene,x.background,x.colors];
      const differentScene=path==='look'&&(b.scene!==c.scene||b.background!==c.background);
      const keepPalette=differentScene&&!same(palette(a),palette(b))&&!same(palette(a),palette(c));
      if(keepPalette)conflict=true;
      for(const key of new Set([...Object.keys(a),...Object.keys(b),...Object.keys(c)])){
        const value=keepPalette&&['scene','background','colors'].includes(key)?b[key]:merge(a[key],b[key],c[key],key);
        if(value!==undefined)result[key]=value;
      }
      return result;
    }
    conflict=true;
    return b;
  }
  const value=merge(base,mine,theirs,'draft');
  return {value,conflict};
}
