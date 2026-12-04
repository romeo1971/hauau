export function isMediaSaleCurrency(currency){
  return currency==='eur'||currency==='usd';
}

export function productPriceCents(price){
  if(!Number.isFinite(price)||price<0)return null;
  const cents=Math.round(price*100);
  if(!Number.isSafeInteger(cents)||(price>0&&cents===0))return null;
  return cents;
}

export function euroOrder(items){
  if(!items.length||items.some(i=>!Number.isSafeInteger(i.cents)||i.cents<0||(i.cents&&i.currency!=='eur')))return;
  const subtotal=items.reduce((sum,i)=>sum+i.cents,0);
  if(subtotal<50)return;
  return {total:subtotal};
}
