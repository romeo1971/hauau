// Checkout previews are private to this tab and never contain credentials or original files.
const prefix='hauau.checkout.preview.';
const returnKey=scope=>'hauau.checkout.editor.'+scope;
const editorUrl=()=>location.pathname+location.search+location.hash;

export function thumbnail(item,edition,limit=112,cover=edition.querySelectorAll('.shop-tab')[item.position-1]?.querySelector('img,canvas'),format='image/webp'){
  const width=cover?.naturalWidth??cover?.width,height=cover?.naturalHeight??cover?.height;
  if(width&&height){
    try{
      const canvas=document.createElement('canvas'),scale=Math.min(1,limit/Math.max(width,height));
      canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
      canvas.getContext('2d').drawImage(cover,0,0,canvas.width,canvas.height);
      return canvas.toDataURL(format,.8);
    }catch{/* Cross-origin images may be displayed but cannot be exported. */}
  }
  if(typeof item.thumbnail!=='string'||!item.thumbnail)return undefined;
  if(['webp','png','jpeg'].some(type=>item.thumbnail.startsWith('data:image/'+type+';base64,'))&&item.thumbnail.length<100000)return item.thumbnail;
  try{
    const url=new URL(item.thumbnail,location.href);
    if(url.origin===location.origin&&['http:','https:'].includes(url.protocol)&&!url.username&&!url.password&&!url.search&&!url.hash)return url.href;
  }catch{/* Thumbnails are optional on the checkout page. */}
}

// Keep the creator's current document, media and cart alive under the test checkout.
function showCreatorCheckout(id,edition,title){
  const dialog=document.createElement('dialog'),frame=document.createElement('iframe');
  dialog.className='creator-checkout';
  frame.title=title;frame.dataset.previewCheckout=id;
  frame.src='/kasse.html?preview='+id;
  edition.querySelectorAll('audio,video').forEach(player=>player.pause());
  const entry=history.state?.creatorCheckout===id;
  if(!entry)history.pushState({...history.state,creatorCheckout:id},'');
  const returned=()=>{if(history.state?.creatorCheckout!==id)dialog.close();};
  function leave(event){
    event.preventDefault();
    if(dialog.inert)return;
    dialog.inert=true;
    if(history.state?.creatorCheckout===id)history.back();else dialog.close();
  }
  frame.addEventListener('checkout-return',leave);
  dialog.oncancel=leave;
  window.addEventListener('popstate',returned);
  dialog.onclose=()=>{
    window.removeEventListener('popstate',returned);
    dialog.remove();
    sessionStorage.removeItem(prefix+id);
  };
  dialog.append(frame);edition.closest('dialog').append(dialog);dialog.showModal();
}

export function openPreviewCheckout({scope,items,locale,signedIn,edition,basket,view,creatorTitle}){
  if(creatorTitle&&edition.closest('dialog').querySelector('.creator-checkout[open]'))return;
  const id=crypto.randomUUID(),returnUrl=editorUrl(),key=returnKey(scope);
  const lines=items.map(item=>{
    const {name,position,cents,currency,creditPriceEurCents}=item;
    const result={name,position,cents,currency,creditPriceEurCents,explicitContent:item.explicitContent===true,thumbnail:thumbnail(item,edition)};
    if(item.sellerDisclosure){const {revision,kind,name,street,postalCode,city,country,email,phone,register}=item.sellerDisclosure;
      result.sellerDisclosure={revision,kind,name,street,postalCode,city,country,email,phone,register};}
    return result;
  });
  if(creatorTitle){
    const checkoutId=history.state?.creatorCheckout||id;
    sessionStorage.setItem(prefix+checkoutId,JSON.stringify({items:lines,locale,signedIn,returnUrl}));
    showCreatorCheckout(checkoutId,edition,creatorTitle);
    return;
  }
  const old=JSON.parse(sessionStorage.getItem(key)||'null');
  const tabs=[...edition.querySelectorAll('.shop-tab')];
  const retry={...view,locale,active:tabs.findIndex(tab=>tab.getAttribute('aria-pressed')==='true'),
    selected:[...basket.selected],scrollTop:edition.closest('dialog')?.scrollTop||0};
  try{
    sessionStorage.setItem(prefix+id,JSON.stringify({items:lines,locale,signedIn,returnUrl}));
    sessionStorage.setItem(key,JSON.stringify({id,returnUrl,view:retry,pending:true}));
    history.replaceState({...history.state,hauauPreviewCheckout:id},'');
  }catch(error){sessionStorage.removeItem(prefix+id);throw error;}
  if(old?.id)sessionStorage.removeItem(prefix+old.id);
  location.assign('/kasse.html?preview='+id);
}

export function previewReturn(scope){
  const key=returnKey(scope),state=JSON.parse(sessionStorage.getItem(key)||'null');
  if(!state?.view||state.returnUrl!==editorUrl()||(!state.pending&&history.state?.hauauPreviewCheckout!==state.id))return;
  // A direct return link creates a fresh history entry and may omit its referrer.
  // Consume the matching tab/account/draft handoff once and mark that entry for reload.
  if(state.pending){
    history.replaceState({...history.state,hauauPreviewCheckout:state.id},'');
    sessionStorage.setItem(key,JSON.stringify({...state,pending:false}));
  }
  return state.view;
}

export function forgetPreviewReturn(scope){
  if(!scope)return;
  const key=returnKey(scope),stored=JSON.parse(sessionStorage.getItem(key)||'null');
  if(stored){delete stored.view;sessionStorage.setItem(key,JSON.stringify(stored));}
}
