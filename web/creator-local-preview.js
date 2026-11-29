import {call,invoke} from './promotion-client.js';
import {ownGalleryPrices} from './campaign-owner-prices.js';

// Localhost with pre-creator Functions: only owner-authorized reads leave this tab.
// Stored drafts contain versioned references and design settings, never source URLs.
export function creatorLocalPreview(uid,prefix){
  const rows=()=>JSON.parse(sessionStorage.getItem(prefix+'local-pages')||'[]');
  const write=pages=>sessionStorage.setItem(prefix+'local-pages',JSON.stringify(pages));
  const names=new Map(),profileAnswers=new Map(),answers=new WeakMap();
  function shareName(avatarId){
    if(!names.has(avatarId))names.set(avatarId,invoke('getPublicAvatars',{id:avatarId}).then(({items})=>{
      const p=items?.find(row=>row.id===avatarId);
      const first=p?.firstNamePublic&&p.firstName,last=p?.lastNamePublic&&p.lastName,nick=p?.nicknamePublic&&p.nickname;
      return [first,nick&&(first||last?'„'+nick+'“':nick),last].filter(Boolean).join(' ');
    }).catch(()=>{names.delete(avatarId);return '';}));
    return names.get(avatarId);
  }
  async function media(params){
    const result=await call('myCampaignMedia',params);
    const own=result.items.filter(i=>i.avatarId===params.avatarId&&i.ownerId===uid);
    if(!own.length)return {items:[],next:result.next};
    const [quotes,publicName]=await Promise.all([ownGalleryPrices(own,{privatePreview:true}),shareName(params.avatarId)]);
    const items=own.map(({avatarId,documentId,mediaId,mediaType,version,name})=>{
      const quote=quotes.find(q=>q.mediaType===mediaType&&q.documentId===documentId);
      const row={avatarId,documentId,mediaId,mediaType,version,name,publicName};
      if(!quote)return row;
      const cents=quote.cents===0||quote.currency==='eur'?Math.max(29,quote.cents):quote.cents;
      const currency=quote.cents===0?'eur':quote.currency;
      const configured=quote.configuredCredits,credits=Number.isSafeInteger(configured)&&configured>0?configured:currency==='eur'?cents:null;
      return {...row,cents,currency,creditPriceEurCents:credits,thumbnail:quote.thumbnail,privatePreviewUrl:quote.privatePreviewUrl};
    });
    return {items,next:result.next};
  }
  async function questions(item){
    if(!answers.has(item)){
      const {avatarId,mediaType,mediaId,documentId}=item;
      if(!profileAnswers.has(avatarId))profileAnswers.set(avatarId,invoke('avatarPreparedContent',{action:'list',avatarId})
        .then(r=>r.items.map(q=>({...q,avatarScope:true}))).catch(e=>{profileAnswers.delete(avatarId);throw e;}));
      answers.set(item,Promise.all([invoke('avatarPreparedContent',{action:'list',avatarId,scope:{avatarId,mediaType,mediaId,documentId}}),profileAnswers.get(avatarId)])
        .then(([scoped,avatar])=>[...scoped.items,...avatar].filter(q=>q.question&&q.answer).slice(0,5))
        .catch(e=>{answers.delete(item);throw e;}));
    }
    return answers.get(item);
  }
  function save(input){
    const list=rows(),current=list.find(row=>row.id===input.id);
    const draft={...input,revision:(current?.revision||0)+1,publishedRevision:0};
    write([draft,...list.filter(row=>row.id!==input.id)]);return draft;
  }
  function remove(id){
    const list=rows(),kept=list.filter(row=>row.id!==id);
    if(kept.length===list.length)return;
    if(kept.length)write(kept);else sessionStorage.removeItem(prefix+'local-pages');
  }
  async function preview(item){
    const url=item.privatePreviewUrl||item.thumbnail;
    if(item.mediaType==='image'&&url&&/\.hei[cf](?:$|[?#])/i.test(item.name)){
      const image=new Image();image.src=url;
      try{await image.decode();}catch{
        const response=await fetch(url);
        if(!response.ok)throw Error(response.statusText);
        const {decodeProfileHeif}=await import('./profile-heif.js');
        const bytes=await decodeProfileHeif(new Uint8Array(await response.arrayBuffer()),16384);
        const blob=new Blob([bytes],{type:'image/png'});
        const result=await new Promise((resolve,reject)=>{
          const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);
        });
        return {url:result};
      }
    }
    return {url};
  }
  return {media,questions,preview,save,remove,find:id=>rows().find(row=>row.id===id),list:()=>rows().map(p=>({id:p.id,revision:p.revision,avatarId:p.avatarId,title:p.design.title,publishedRevision:0}))};
}
