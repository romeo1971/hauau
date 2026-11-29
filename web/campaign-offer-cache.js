const key='hauau.invitationCopy.v1';
export function clearOfferCopy(){
  try{sessionStorage.removeItem(key);}catch{}
}
async function digest(text){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}
export async function inboxVersion(snapshot){
  if(!snapshot||!globalThis.crypto?.subtle)return null;
  const docs=snapshot.docs||(snapshot.exists()?[snapshot]:[]);
  return digest(JSON.stringify(docs.map(d=>[d.id,d.data()])));
}

// Only display copy lives in this tab. Every response supplies fresh membership,
// action/signature, dates, prices and links. Older servers return full offers.
export function offerCopy(project,user,offer){
  const login=user.metadata?.lastSignInTime;
  const scope=project&&login&&globalThis.crypto?.subtle?JSON.stringify([project,user.uid,login,offer]):null;
  let cached=new Map(),versions={},signal=null;
  try{
    const saved=JSON.parse(sessionStorage.getItem(key));
    if(scope&&saved?.scope===scope){
      cached=new Map(saved.copy);signal=saved.signal;
    }else clearOfferCopy();
  }catch{clearOfferCopy();}
  const ready=Promise.all([...cached].map(async([id,copy])=>[id,await digest(JSON.stringify([copy]))]))
    .then(entries=>{versions=Object.fromEntries(entries);}).catch(()=>{versions={};});
  return {signal,ready,
    request:()=>({cardCopy:true,knownCopy:versions,...(offer&&{id:offer})}),
    accept(items,signal){
      const next=new Map(),revisions=[];
      const rows=items.map(item=>{
        if(!Object.hasOwn(item,'cardCopy'))return item;
        const {cardCopy,copyRevision,...state}=item,copy=cardCopy??cached.get(item.id);
        const fields=JSON.parse(copy);
        next.set(item.id,copy);revisions.push([item.id,copyRevision]);
        return {...state,page:fields.page,items:fields.items};
      });
      cached=next;versions=Object.fromEntries(revisions);
      if(scope)try{sessionStorage.setItem(key,JSON.stringify({scope,signal,copy:[...cached]}));}catch{clearOfferCopy();}
      return rows;
    }
  };
}
