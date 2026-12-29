import {campaignError} from './campaign-language.js';
import {invoke,call} from './promotion-client.js';

export function creatorAdvertising({id,labels,uid}){
  const t=key=>labels['creatorAd.'+key];
  const euro=cents=>new Intl.NumberFormat(document.documentElement.lang,{style:'currency',currency:'EUR'}).format(cents/100);
  const node=(tag,text)=>{const el=document.createElement(tag);if(text!=null)el.textContent=text;return el;};
  const panel=node('details'),heading=node('summary',t('title')),body=node('div'),status=node('p'),reload=node('button',t('refresh'));
  panel.className='creator-ads';status.setAttribute('role','status');reload.type='button';
  const payment=node('p');payment.hidden=true;payment.setAttribute('role','status');
  panel.append(heading,payment,body,status,reload);
  const api=(action,fields={})=>invoke('paidPromotion',{id,action,...fields});
  let loading=false,loaded=false;
  const scope='hauau.creatorAd.'+uid+'.'+id;
  function remembered(key){
    try{return JSON.parse(sessionStorage.getItem(key));}catch{return null;}
  }
  function remember(key,value){
    try{if(value)sessionStorage.setItem(key,JSON.stringify(value));else sessionStorage.removeItem(key);}catch{}
  }
  function field(label,input){const row=node('label');row.append(node('span',label),input);return row;}
  function dateInput(days){
    const input=node('input');input.type='date';input.required=true;
    const date=new Date();date.setDate(date.getDate()+days);
    input.value=[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
    return input;
  }
  async function pay(action,data){
    const result=await api(action,data);
    if(!panel.isConnected)return;
    if(result.url){
      const url=new URL(result.url);
      if(url.protocol!=='https:')throw Error(t('checkoutUnavailable'));
      window.top.location.href=url.href;
    }else{
      if(result.sessionId){
        const url=new URL(location.href);
        url.searchParams.set('session_id',result.sessionId);
        history.replaceState(history.state,'',url);
        window.hauauOwnerShell?.locationChanged?.();
      }
      await load();
    }
  }
  function draw({price,publishedRevision,booking}){
    body.replaceChildren();
    const storageKey=scope+'.'+publishedRevision+'.'+price.revision;
    if(booking){
      const summary=node('p'),state=['refunded','refundPending','refundReview'].includes(booking.payment)?booking.payment:
        booking.payable?'open':booking.status==='recruiting'&&!booking.active?'expired':
        booking.delivery==='waiting'?booking.status:booking.delivery;
      summary.append(node('strong',t('status')+' · '+(payment.hidden?'':booking.id.slice(-8)+' · ')+(t(state)||t('processing'))),
        node('br'),document.createTextNode(new Date(booking.start).toLocaleDateString(document.documentElement.lang)+' – '+new Date(booking.end-1).toLocaleDateString(document.documentElement.lang)+' · '+euro(booking.net)+' '+t('net')));
      body.append(summary);
      const split=node('ul');
      ['Facebook','Instagram','TikTok'].forEach((name,i)=>split.append(node('li',name+' · '+euro(booking.budgets[i]))));
      body.append(split);
      if(booking.payable){
        const go=node('button',t('resume'));go.type='button';body.append(go);
        go.onclick=()=>locked(()=>pay('creatorAdPay',{orderId:booking.id}));
      }
      if(booking.active){remember(storageKey,null);return;}
    }
    const form=node('form');form.className='creator-ad-form';body.append(form);
    const inputs=[],group=node('div');group.className='creator-ad-budgets';
    const third=Math.floor(price.budget/3);
    ['Facebook','Instagram','TikTok'].forEach((name,i)=>{
      const input=node('input');input.type='number';input.step='0.01';input.min='0';input.max=String(price.budget/100);input.required=true;
      input.value=((i===2?price.budget-2*third:third)/100).toFixed(2);
      inputs.push(input);group.append(field(name+' (€)',input));
    });
    const start=dateInput(3),end=dateInput(10),dates=node('div');dates.className='creator-ad-dates';
    const fields=[...inputs,start,end],draft=remembered(storageKey);
    if(draft?.values?.length===fields.length)fields.forEach((input,i)=>{input.value=draft.values[i];});
    dates.append(field(t('start'),start),field(t('end'),end));
    const summary=node('p',t('budget')+' '+euro(price.budget)+' + '+t('fee')+' '+euro(price.fee)+' = '+euro(price.net)+' '+t('netTax'));
    const consent=node('input');consent.type='checkbox';consent.required=true;
    const approve=node('label');approve.className='creator-ad-consent';approve.append(consent,document.createTextNode(t('approve')));
    const go=node('button',t('pay'));go.type='submit';
    form.append(summary,group,dates,approve,go);
    let previous=draft?.attempt;
    form.oninput=event=>{
      if(event.target!==consent){consent.checked=false;previous=null;}
      remember(storageKey,{values:fields.map(field=>field.value),attempt:previous});
    };
    form.onsubmit=event=>{
      event.preventDefault();
      if(loading||!form.reportValidity())return;
      const [facebookBudget,instagramBudget,tiktokBudget]=inputs.map(input=>Math.round(input.valueAsNumber*100));
      if(facebookBudget+instagramBudget+tiktokBudget!==price.budget){status.textContent=t('splitError');return;}
      const startTime=new Date(start.value+'T00:00:00').getTime(),endDate=new Date(end.value+'T00:00:00');
      // The selected final calendar day is included, also across a DST change.
      endDate.setDate(endDate.getDate()+1);
      if(startTime<Date.now()+86400000||endDate.getTime()<=startTime){status.textContent=t('dateError');return;}
      const order={confirmed:consent.checked,priceRevision:price.revision,net:price.net,publishedRevision,
        facebookBudget,instagramBudget,tiktokBudget,start:startTime,end:endDate.getTime()};
      const signature=JSON.stringify(order),requestId=previous?.signature===signature?previous.requestId:crypto.randomUUID();
      previous={signature,requestId};remember(storageKey,{values:fields.map(field=>field.value),attempt:previous});
      locked(()=>pay('creatorAdBook',{...order,requestId}));
    };
  }
  async function locked(task){
    if(loading)return;
    loading=true;body.inert=true;reload.disabled=true;status.textContent=t('loading');
    try{await task();if(panel.isConnected)status.textContent='';}
    catch(error){if(panel.isConnected)status.textContent=campaignError(error,labels,true)||t('checkoutUnavailable');}
    finally{body.inert=false;reload.disabled=false;loading=false;}
  }
  async function load(){
    const params=new URLSearchParams(location.search),session=params.get('session_id');
    let returned;
    if(params.get('page')===id&&session){
      returned=await call('confirmReturn',{sessionId:session,creatorLandingId:id});
      if(!panel.isConnected)return;
      if(returned.sessionId!==session||!returned.offerId)throw Error(t('checkoutUnavailable'));
      const state=returned.state;
      const label=state==='paid'?labels['payment.success']:
        ['refundPending','refunded','refundReview'].includes(state)?t(state):t('processing');
      payment.textContent=t('status')+' · '+returned.offerId.slice(-8)+' · Stripe …'+session.slice(-8)+' · '+label;
      payment.hidden=false;
    }
    const result=await api('creatorAdStatus');
    if(!panel.isConnected)return;
    // Keep an old or duplicate receipt addressable when the page has another booking.
    const url=new URL(location.href);
    if(returned?.state==='paid'&&returned.offerId===result.booking?.id&&
       url.searchParams.get('page')===id&&url.searchParams.get('session_id')===session){
      url.searchParams.delete('session_id');history.replaceState(history.state,'',url);
      window.hauauOwnerShell?.locationChanged?.();
    }
    if(!returned)payment.hidden=true;
    draw(result);loaded=true;
  }
  panel.ontoggle=()=>{if(panel.open&&!loaded)locked(load);};
  reload.onclick=()=>locked(load);
  const params=new URLSearchParams(location.search);
  if(params.get('page')===id&&params.has('session_id'))panel.open=true;
  return panel;
}
