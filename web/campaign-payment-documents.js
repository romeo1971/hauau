// Receipt links and paid invoice PDFs are returned by Stripe after server-side verification.
function paymentDocumentLinks(result,labels){
  const links=document.createDocumentFragment();
  if(Number.isSafeInteger(result.amountTotal)&&/^[a-z]{3}$/.test(result.currency)){
    const format=new Intl.NumberFormat(labels.locale||document.documentElement.lang,{style:'currency',currency:result.currency});
    const total=document.createElement('strong');
    total.textContent=labels['campaignShop.total']+' · '+format.format(result.amountTotal/10**format.resolvedOptions().maximumFractionDigits);
    links.append(total);
  }
  for(const doc of result.documents||[]){
    if(!['receipt','invoice'].includes(doc.kind))continue;
    let url;
    try{url=new URL(doc.url);}catch{continue;}
    if(url.protocol!=='https:'||!url.hostname.endsWith('.stripe.com')||url.username||url.password)continue;
    const link=document.createElement('a');
    link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';
    link.textContent=labels[doc.kind==='invoice'?'campaignShop.invoicePdf':'campaignShop.stripeReceipt'];
    if(doc.seller)link.append(document.createTextNode(' · '+doc.seller));
    const row=document.createElement('p');row.append(link);links.append(row);
  }
  return links;
}

export function showPaymentDocuments(parent,labels,read,initial,stillHere=()=>true,whenVisible){
  const section=document.createElement('div');
  parent.append(section);
  let busy=false,timer,retries=0;
  const active=()=>section.isConnected&&stillHere();
  async function update(first,poll=true){
    if(busy||!active())return;
    busy=true;clearTimeout(timer);
    const current=section.querySelector('button');if(current)current.disabled=true;
    try{
      const result=first||await read();
      if(!active())return;
      section.replaceChildren(paymentDocumentLinks(result,labels));
      if(!result.pending||!read)return;
      if(poll&&retries<3)timer=setTimeout(()=>update(),[1000,3000,8000][retries++]);
    }catch{
      if(!active())return;
      current?.remove();
    }finally{busy=false;}
    const retry=document.createElement('button');
    retry.type='button';retry.textContent=labels['campaignShop.invoiceRetry'];retry.onclick=()=>update();
    section.append(retry);
  }
  // Browsing the library should not poll Stripe for every unfinished invoice.
  // The existing retry button still requests the regular bounded follow-up.
  if(whenVisible&&!initial)whenVisible(section,()=>update(undefined,false));
  else void update(initial);
}
