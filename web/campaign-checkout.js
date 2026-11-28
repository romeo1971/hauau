import {cartPrices,processingLabel} from './campaign-cart.js';
import {euroOrder} from './campaign-euro-price.js';
import {element,priceLabel} from './campaign-templates.js';
import {landingDirection} from './campaign-language.js';

export function showCheckout(host,items,labels,{signedIn=false,onSignIn,onPay,onTestCard,initialMethod,onBack}={}){
  const preview=!onPay;
  const t=key=>labels['campaignShop.'+key];
  const title=element('h1','',t('checkoutTitle'));
  title.id='checkout-title';
  host.setAttribute('aria-labelledby',title.id);
  host.lang=labels.locale||'de';
  host.dir=landingDirection(host.lang);
  document.documentElement.lang=host.lang;document.documentElement.dir=host.dir;
  document.title=title.textContent+' · Hauau';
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
    line.append(name,element('strong','',priceLabel(item,labels)));list.append(line);
  }
  const euroQuote=euroOrder(items);
  const amount=euroQuote?priceLabel({cents:euroQuote.total,currency:'eur'},labels):cartPrices(items,labels),total=element('div','checkout-total');
  total.append(element('span','',t('total')),element('strong','',amount));
  const fee=element('small','checkout-hint',euroQuote?processingLabel(euroQuote,labels):'');
  const subtotal=element('small','checkout-hint',euroQuote?t('subtotal')+' · '+priceLabel({cents:euroQuote.subtotal,currency:'eur'},labels):'');
  const form=element('form','checkout-form'),methods=element('fieldset','checkout-methods');
  methods.append(element('legend','',t('paymentMethod')));form.append(methods);
  const priced=items.filter(i=>i.cents>0);
  const credits=items.every(i=>Number.isSafeInteger(i.creditPriceEurCents))?items.reduce((sum,i)=>sum+i.creditPriceEurCents,0):null;
  const euro=priced.length>0&&priced.every(i=>i.currency==='eur');
  const belowMinimum=euro&&priced.reduce((sum,i)=>sum+i.cents,0)<50;
  const card=euro?!belowMinimum:priced.length>0&&new Set(priced.map(i=>i.currency)).size===1&&priced.every(i=>i.cents>=200&&(i.currency!=='jpy'||i.cents%100===0));
  const sellers=new Map(priced.map(i=>[i.sellerDisclosure?.revision,i.sellerDisclosure]));
  const available=preview||!sellers.has(undefined);
  const creditLabel=t('payCredits').replace('{count}',String(credits));
  const options=[];
  function method(value,label){
    const row=element('label'),radio=element('input');
    radio.type='radio';radio.name='payment';radio.value=value;radio.required=true;
    row.append(radio,document.createTextNode(label));methods.append(row);options.push(radio);
  }
  if(card&&available)method('stripe',t('payStripe')+' · '+amount);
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
  if(belowMinimum)notice.textContent=t('cardMinimum');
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
  order.append(list,subtotal,fee,total);body.append(order,form);
  host.replaceChildren(title,body);
  const chosen=()=>options.find(r=>r.checked)?.value;
  const needsAccount=()=>chosen()==='credits'&&!preview&&!signedIn;
  let busy=false;
  function refresh(){
    const value=chosen(),login=needsAccount();
    const inCredits=value==='credits';
    const formatCredits=count=>new Intl.NumberFormat(labels.locale||'de').format(count)+' '+(t('creditUnit')||'Credits');
    total.lastChild.textContent=inCredits?formatCredits(credits):amount;
    [...list.children].forEach((row,i)=>{row.lastChild.textContent=inCredits?formatCredits(sorted[i].creditPriceEurCents):priceLabel(sorted[i],labels);});
    subtotal.hidden=fee.hidden=inCredits||!euroQuote;
    accountAction.hidden=login;
    legal.hidden=login;
    info.textContent=value==='stripe'?t('cardHandoff'):value==='credits'&&!signedIn?t('creditsAccount'):'';
    if(value==='stripe'&&!signedIn&&!preview)info.textContent+=' '+t('guestDownload');
    submit.textContent=login?t('accountEntry'):value==='credits'&&credits===0?t('getFree'):t('buyNow');
    submit.disabled=busy||!value||(!login&&priced.length>0&&!check.checked);
  }
  const initial=options.find(r=>r.value===initialMethod)||(options.length===1?options[0]:null);
  if(initial)initial.checked=true;
  form.onchange=()=>{feedback.textContent='';refresh();};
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
      else await onPay(selected);
      feedback.textContent='';
    }
    catch(error){feedback.textContent=error.message;}
    finally{busy=false;form.inert=false;refresh();}
  };
  refresh();
}
