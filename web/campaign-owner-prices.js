import {getAuth} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {getFirestore,doc,getDocFromServer} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';

// Older backends only quote published timeline entries. For their own gallery
// the signed-in owner can also read the current file and global pricing rules.
export async function ownGalleryPrices(items,{privatePreview=false}={}){
  const auth=getAuth(),uid=auth.currentUser?.uid;
  const own=items.filter(i=>uid&&i.ownerId===uid);
  const db=getFirestore(),folders={image:'images',video:'videos',audio:'audios',document:'documents'};
  const quotes=[];
  await Promise.allSettled([...new Set(own.map(i=>i.avatarId))].map(async id=>{
    const avatar=await getDocFromServer(doc(db,'avatars',id));
    if(avatar.get('userId')!==uid)return;
    await Promise.allSettled(own.filter(i=>i.avatarId===id).map(async item=>{
      const snap=await getDocFromServer(doc(avatar.ref,folders[item.mediaType],item.documentId));
      if(!snap.exists()||(snap.get('id')||snap.id)!==item.mediaId)return;
      const media=snap.data(),standard=avatar.get('globalPricing')?.[item.mediaType];
      const global=standard?.enabled===true&&(media.useGlobalPrice===true||media.price==null);
      const price=media.isFree===true?0:(global?standard.price:media.price)??0;
      const currency=media.isFree===true?(media.currency??standard?.currency):global||media.price==null?standard?.currency:media.currency;
      const code=String(currency??'EUR').trim().toUpperCase(),iso=({'':'EUR','€':'EUR','$':'USD','US$':'USD','£':'GBP','¥':'JPY'})[code]??code;
      if(!['EUR','USD','GBP','JPY','CHF'].includes(iso)||!Number.isFinite(price)||price<0||!Number.isSafeInteger(Math.round(price*100)))return;
      const cover=item.mediaType==='audio'&&Array.isArray(media.coverImages)?
        [...media.coverImages].filter(c=>c?.thumbUrl||c?.url).sort((a,b)=>(a.index??0)-(b.index??0))[0]:null;
      const image=item.mediaType==='image',thumbnail=cover?.thumbUrl||cover?.url||media.thumbUrl||(image?media.url:null);
      const source=item.mediaType==='document'?media.thumbUrl:media.url;
      quotes.push({avatarId:id,mediaType:item.mediaType,documentId:item.documentId,cents:Math.round(price*100),currency:iso.toLowerCase(),configuredCredits:media.creditPriceEurCents??null,creditPriceEurCents:media.creditPriceEurCents??null,
        ...(privatePreview&&typeof thumbnail==='string'&&thumbnail.startsWith('https://')&&{thumbnail}),
        ...(privatePreview&&typeof source==='string'&&source.startsWith('https://')&&{privatePreviewUrl:source})});
    }));
  }));
  return uid===auth.currentUser?.uid?quotes:[];
}
