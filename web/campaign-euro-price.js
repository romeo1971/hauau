// The EUR offer has one processing component per order, including VAT where applicable.
export function euroOrder(items){
  if(!items.length||items.some(i=>!Number.isSafeInteger(i.cents)||i.cents<0||(i.cents&&i.currency!=='eur')))return;
  const subtotal=items.reduce((sum,i)=>sum+i.cents,0);
  if(subtotal<50)return;
  const total=Math.round((subtotal+25)*1000/985);
  return {subtotal,total,processing:total-subtotal};
}
