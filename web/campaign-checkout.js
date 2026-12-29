import {cartPrices,hasCartPrice} from './campaign-cart.js';
import {element,priceLabel} from './campaign-templates.js';
import {landingDirection} from './campaign-language.js';

export function showCheckout(host,items,labels,{signedIn=false,onSignIn,onQuote,onPay,onTestCard,onOffersChanged,updated=false,initialMethod,onBack}={}){
  const preview=!onPay;
  const t=key=>labels['campaignShop.'+key];
  const title=element('h1','',t('checkoutTitle'));
  title.id='checkout-title';
  host.setAttribute('aria-labelledby',title.id);
  host.lang=labels.locale||'de';
  host.dir=landingDirection(host.lang);
  document.documentElement.lang=host.lang;document.documentElement.dir=host.dir;
  document.title=title.textContent+' · hauau';
  const list=element('ul','checkout-lines');
  const sorted=[...items].sort((a,b)=>a.position-b.position);
  for(const item of sorted){
    const line=element('li');
    if(item.thumbnail){
      const thumb=element('img','checkout-thumb');thumb.alt='';thumb.src=item.thumbnail;line.append(thumb);
    }
    const name=element('span','checkout-line-name');
    if(item.position)name.append(element('small','',t('position')+' '+item.position));
    name.append(element('span','',item.name));
    if(item.explicitContent)name.append(element('small','',labels['release.advisory']||'Parental Advisory – Explicit Content'));
    line.append(name,element('strong','',priceLabel(item,labels)));list.append(line);
  }
  const mixed=new Set(items.filter(i=>i.cents>0).map(i=>i.currency)).size>1;
  const amount=mixed?'—':cartPrices(items,labels),total=element('div','checkout-total');
  total.append(element('span','',t('total')),element('strong','',amount));
  const form=element('form','checkout-form'),methods=element('fieldset','checkout-methods');
  methods.append(element('legend','',t('paymentMethod')));form.append(methods);
  const priced=items.filter(i=>i.cents>0);
  const validPrices=items.every(hasCartPrice);
  const credits=validPrices&&items.every(i=>Number.isSafeInteger(i.creditPriceEurCents))?items.reduce((sum,i)=>sum+i.creditPriceEurCents,0):null;
  const belowMinimum=priced.length>0&&!mixed&&priced.reduce((sum,i)=>sum+i.cents,0)<50;
  const sellers=new Map(priced.map(i=>[i.sellerKey||i.avatarId,i.sellerDisclosure]));
  const available=preview||priced.every(i=>i.sellerDisclosure);
  const creditLabel=t('payCredits').replace('{count}',String(credits));
  const options=[];
  function method(value,label){
    const row=element('label'),radio=element('input');
    radio.type='radio';radio.name='payment';radio.value=value;radio.required=true;
    row.append(radio,document.createTextNode(label));methods.append(row);options.push(radio);
  }
  const canPayByCard=validPrices&&priced.length>0&&!belowMinimum&&(!preview||!mixed)&&priced.every(i=>
    preview||i.sellerDisclosure&&i.cardSellerReady!==false);
  if(canPayByCard)method('stripe',t('payStripe')+(mixed?'':' · '+amount));
  if(credits!==null&&available)method('credits',credits?creditLabel:t('getFree'));
  const accountAction=element('div','checkout-account-action');
  if(credits!==null&&available){
    if(signedIn&&credits>0){
      const shop=element('a','',t('buyCredits'));
      shop.href='/#/credits-shop';shop.target='_blank';shop.rel='noopener';
      accountAction.append(shop);
    }else if(!signedIn&&onSignIn){
      const entry=element('button','',t('accountEntry'));
      entry.type='button';entry.onclick=onSignIn;
      accountAction.append(entry);
    }
    methods.append(accountAction);
  }
  const info=element('p','checkout-hint'),notice=element('p','checkout-hint');
  if(updated)notice.textContent=labels['timeline.cartUpdated']||t('unavailable');
  if(belowMinimum)notice.textContent=priced[0].currency==='eur'?t('cardMinimum'):t('payStripe')+' ≥ '+priceLabel({currency:'usd',cents:50},labels);
  if(!options.length)notice.textContent=t('noMethod');
  methods.append(info,notice);
  for(const seller of sellers.values()){
    if(!seller)continue;
    const details=element('details'),row=element('summary','',seller.name+' · '+t(seller.kind==='private'?'privateSale':'trader'));
    details.append(row,element('p','',[seller.street,[seller.postalCode,seller.city,seller.country].filter(Boolean).join(' '),seller.email,seller.phone,seller.register].filter(Boolean).join(' · ')));
    if(seller.kind==='private')details.append(element('p','',t('privateRights')));
    form.append(details);
  }
  const check=element('input');check.type='checkbox';
  const legal=element('div','checkout-legal');
  if(priced.length){
    const label=element('label');label.append(check,document.createTextNode(t('deliveryConsent')));
    legal.append(label);form.append(legal);
  }
  const submit=element('button','checkout-submit',t('buyNow')),feedback=element('p','checkout-feedback');
  submit.type='submit';feedback.setAttribute('role','status');form.append(submit,feedback);
  const body=element('div','checkout-body'),order=element('section','checkout-order');
  order.append(list,total);body.append(order,form);
  host.replaceChildren(title,body);
  const chosen=()=>options.find(r=>r.checked)?.value;
  const needsAccount=()=>chosen()==='credits'&&!preview&&!signedIn;
  let busy=false,quote=null,quoteError='',quoteRequest=0,expiry,offersChanged=false;
  const staleOffers=error=>['seller_changed','price_changed'].includes(error.details?.reason)||error.message?.includes('MEDIA_PRICE_CHANGED');
  const active=()=>host.contains(form);
  const cardAmount=()=>quote?priceLabel({cents:quote.chargeTotalMinor,currency:quote.chargeCurrency},labels):amount;
  const retry=element('button','',t('checkStatus'));retry.type='button';retry.hidden=true;
  retry.onclick=()=>offersChanged&&onOffersChanged?onOffersChanged():loadQuote(true);notice.after(retry);
  async function loadQuote(force=false){
    if(!onQuote||!canPayByCard||!active())return;
    const request=++quoteRequest;
    clearTimeout(expiry);quote=null;quoteError='';offersChanged=false;
    if(chosen()==='stripe')check.checked=false;
    refresh();
    try{
      const next=await onQuote(force);
      if(request!==quoteRequest||!active())return;
      quote=next;
      expiry=setTimeout(()=>{if(!busy&&active())loadQuote(true);},Math.max(0,next.expiresAt-Date.now()));
    }catch(error){
      if(request===quoteRequest&&active()){
        offersChanged=staleOffers(error);
        quoteError=offersChanged?labels['timeline.cartUpdated']||t('unavailable'):error.message||t('unavailable');
      }
    }
    if(request===quoteRequest&&active())refresh();
  }
  function refresh(){
    const value=chosen(),login=needsAccount();
    const inCredits=value==='credits';
    const formatCredits=count=>new Intl.NumberFormat(labels.locale||'de').format(count)+' '+(t('creditUnit')||'Credits');
    total.lastChild.textContent=inCredits&&credits>0?formatCredits(credits):cardAmount();
    const stripe=options.find(r=>r.value==='stripe');
    if(stripe)stripe.nextSibling.textContent=t('payStripe')+(mixed&&!quote?'':' · '+cardAmount());
    [...list.children].forEach((row,i)=>{
      const item=sorted[i];
      const charge=!inCredits&&quote?.items.find(line=>line.index===items.indexOf(item)&&line.amountMinor>0&&line.currency!==quote.chargeCurrency);
      row.lastChild.textContent=inCredits&&item.cents>0?formatCredits(item.creditPriceEurCents):
        priceLabel(item,labels)+(charge?' → '+priceLabel({cents:charge.chargeMinor,currency:quote.chargeCurrency},labels):'');
    });
    accountAction.hidden=login;
    legal.hidden=login;
    info.textContent=value==='stripe'?t('cardHandoff'):value==='credits'&&!signedIn?t('creditsAccount'):'';
    if(value==='stripe'&&onQuote&&!quote)info.textContent=quoteError||t('checkingOrder');
    retry.hidden=value!=='stripe'||!quoteError;
    if(value==='stripe'&&!signedIn&&!preview)info.textContent+=' '+t('guestDownload');
    submit.textContent=login?t('accountEntry'):value==='credits'&&credits===0?t('getFree'):t('buyNow');
    check.disabled=value==='stripe'&&!!onQuote&&(!quote||quote.expiresAt<=Date.now());
    submit.disabled=busy||!value||check.disabled||(!login&&priced.length>0&&!check.checked);
  }
  const initial=options.filter(r=>r.value===initialMethod).length===1?options.find(r=>r.value===initialMethod):options.length===1?options[0]:null;
  if(initial)initial.checked=true;
  form.onchange=event=>{if(event.target.name==='payment')check.checked=false;feedback.textContent='';refresh();};
  form.onsubmit=async event=>{
    event.preventDefault();
    if(busy||submit.disabled)return;
    const selected=chosen();
    if(needsAccount()){onSignIn();return;}
    if(preview&&!(selected==='stripe'&&onTestCard)){
      const result=selected==='stripe'?t('previewCardResult').replace('{amount}',amount):
        credits?t('previewCreditResult').replace('{amount}',String(credits)):t('previewFreeResult');
      const done=element('button','checkout-submit',t('backToPage'));
      done.type='button';done.onclick=onBack;
      feedback.textContent=result;form.replaceChildren(feedback,done);done.focus();return;
    }
    busy=true;form.inert=true;refresh();feedback.textContent=t('checkingOrder');
    try{
      if(preview)await onTestCard();
      else await onPay(selected,items,quote);
      feedback.textContent='';
    }
    catch(error){
      const reason=error.details?.reason;
      feedback.textContent=reason==='credit_sale_unavailable'?
        t('creditsUnavailable')||t('unavailable')||error.message:error.message;
      if(reason==='quote_expired'||reason==='quote_changed'){check.checked=false;await loadQuote(true);}
      else if(onOffersChanged&&staleOffers(error)){
        check.checked=false;await onOffersChanged();
      }
    }
    finally{
      busy=false;form.inert=false;
      // The one-shot expiry callback may have fired while payment was pending.
      if(active()&&onQuote&&quote&&quote.expiresAt<=Date.now())await loadQuote(true);
      else refresh();
    }
  };
  refresh();
  if(onQuote&&canPayByCard)loadQuote();
}
