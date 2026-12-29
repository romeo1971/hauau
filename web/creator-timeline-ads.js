import {campaignError} from './campaign-language.js';
import {invoke,node} from './promotion-client.js';
import {getAuth} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';

export function creatorTimelineAds({id,labels,uid}){
  const t=k=>labels['timelineAd.'+k], l=k=>labels[k];
  const panel=node('details'), body=node('div'), notice=node('p'), forms=node('fieldset');
  panel.className='creator-ads';notice.setAttribute('role','status');
  panel.append(node('summary',t('title')),forms,notice);forms.append(body);
  const scope='hauau.timelineAd.'+uid+'.'+id, fmt=new Intl.NumberFormat(document.documentElement.lang,{style:'currency',currency:'EUR'});
  const euro=c=>fmt.format(c/100);
  const number=n=>n.toLocaleString(document.documentElement.lang);
  const seconds=ms=>(ms/1000).toLocaleString(document.documentElement.lang,{minimumFractionDigits:1,maximumFractionDigits:1})+' s';
  let busy=false,ready=false,model,rows=[],draft;
  try{draft=JSON.parse(sessionStorage.getItem(scope));}catch{}
  const fresh=()=>({id:crypto.randomUUID(),slot:''});
  draft??=fresh();
  function remember(){try{sessionStorage.setItem(scope,JSON.stringify(draft));}catch{}}
  function current(){return panel.isConnected&&getAuth().currentUser?.uid===uid;}
  async function api(action,fields={}){
    if(!current())throw Error(l('creatorAd.checkoutUnavailable'));
    const result=await invoke('timelineAdAction',{pageId:id,action,...fields});
    if(!current())throw Error(l('creatorAd.checkoutUnavailable'));
    return result;
  }
  async function run(work){
    if(busy||!current())return;
    busy=true;forms.disabled=true;notice.textContent='';
    try{await work();}catch(e){if(current())notice.textContent=campaignError(e,labels,true);}
    finally{busy=false;forms.disabled=false;if(!ready&&current()&&!body.childElementCount)body.append(button(l('creatorAd.refresh'),load));}
  }
  function button(text,work){
    const b=node('button',text);b.type='button';b.onclick=()=>run(work);return b;
  }
  function field(label,input){
    const labelNode=node('label',label);labelNode.append(input);return labelNode;
  }
  function input(type,value){
    const el=node('input');el.type=type;el.value=value??'';return el;
  }
  async function load(){
    model=await api('list');rows=model.rows;ready=true;draw();
  }
  const day=n=>new Date(n).toISOString().slice(0,10);
  const states={draft:'circles.draft',active:'timelineAd.active',paused:'timelineAd.paused',closed:'creatorAd.closed',
    blocked:'timeline.unavailable',exhausted:'timelineAd.exhausted',ended:'creatorAd.finished'};
  function draw(){
    body.replaceChildren();
    if(model.tracks.length){
      const form=node('form'), track=node('select');form.className='creator-ad-form';
      for(const row of model.tracks)track.add(new Option(row.name,row.slot));
      if(model.tracks.some(row=>String(row.slot)===String(draft.slot)))track.value=String(draft.slot);
      const audience=node('select');audience.add(new Option(t('all'),'all'));audience.add(new Option(t('followUp'),'followUp'));
      audience.value=draft.followUp?'followUp':'all';
      const sync=()=>{Object.assign(draft,{slot:track.value,followUp:audience.value==='followUp'});remember();};
      form.addEventListener('input',sync);
      form.append(field(l('campaignShop.audio'),track),field(t('audience'),audience),
        node('p',number(1000)+' '+t('view')+' · '+(model.quote?euro(model.quote.cents):l('campaignShop.pricePending'))));
      const save=node('button',l('creatorLanding.save'));save.type='submit';form.append(save);
      form.onsubmit=e=>{e.preventDefault();run(async()=>{
        sync();
        await api('save',{id:draft.id,previous:draft.previous??null,slot:Number(track.value),followUp:draft.followUp,
          packageSize:1000,revision:model.revision});
        draft=fresh();remember();await load();notice.textContent=l('creatorLanding.saved');
      });};
      body.append(form);
    }else body.append(node('p',t('needTrack')));
    if(!model.quote)body.append(node('p',l('campaignShop.pricePending')));
    for(const row of rows)drawRow(row);
    if(model.next)body.append(button(l('timelineAd.more'),async()=>{
      const next=await api('list',{after:model.next});rows.push(...next.rows);model.next=next.next;draw();
    }));
    body.append(button(l('creatorAd.refresh'),load));
  }
  function drawRow(row){
    const section=node('section');
    const pack=row.packageSize===1000;
    const amount=pack?(row.quote||model.quote)?.cents:row.budget;
    const description=pack?[number(row.packageSize-(row.remaining??row.packageSize))+' / '+number(row.packageSize)+' '+t('view')]:
      [day(row.start)+' – '+day(row.end-1)+' UTC'];
    section.append(node('h3',row.item),node('p',[l(states[row.state]),...description,row.target||t('all'),
      ...(row.followUp?[t('followUp')]:[]),amount==null?l('campaignShop.pricePending'):euro(amount)].join(' · ')));
    const action=(text,op)=>section.append(button(text,async()=>{await api(op,{id:row.id});await load();}));
    if(row.state==='draft'){
      section.append(button(t('edit'),async()=>{
        draft={id:row.id,previous:row.signature,slot:row.slot,followUp:row.followUp};
        remember();draw();body.querySelector('select')?.focus();
      }));
      const quote=model.quote;
      if(pack&&quote){
        const approve=input('checkbox',''), approval=field(t('bookNow'),approve);approval.className='creator-ad-consent';
        const pay=button(l('campaignShop.payCredits').replace('{count}',quote.cents),async()=>{
          await api('fund',{id:row.id,signature:row.signature,approved:approve.checked,quote});await load();
        });
        pay.disabled=true;approve.onchange=()=>pay.disabled=!approve.checked;
        const terms=node('a',l('campaignShop.terms'));terms.href='/terms.html';terms.target='_blank';terms.rel='noopener';
        section.append(node('p',euro(quote.cents)+' / '+number(1000)+' '+t('view')+' · ≥ 1 s'),terms,approval,pay);
      }
    }
    if(row.state==='active')action(t('pause'),'pause');
    if(pack&&row.remaining>0&&['paused','blocked'].includes(row.state)&&model.tracks.length){
      const track=node('select');
      for(const entry of model.tracks)track.add(new Option(entry.name,entry.slot));
      if(model.tracks.some(entry=>entry.slot===row.slot))track.value=String(row.slot);
      section.append(field(l('campaignShop.audio'),track),button(t('resume'),async()=>{
        const selected=model.tracks.find(entry=>entry.slot===Number(track.value));
        await api('reactivate',{id:row.id,slot:selected.slot,version:selected.version,
          revision:model.revision,previous:row.creativeRevision});
        await load();
      }));
    }else if(row.state==='paused'&&!pack)action(t('resume'),'resume');
    if(row.state==='draft'||!pack&&['active','paused'].includes(row.state))action(t('stop'),'stop');
    const metrics=node('div');
    const figures=m=>[['delivered','delivered'],['view','view'],['reach','reach'],['click','click'],['play','play'],['listeners','listeners'],['complete','complete']]
      .map(([k,name])=>t(name)+' '+number(m[k]||0)).concat([t('listened')+' '+seconds(m.listenedMs||0)]).join(' · ');
    section.append(node('p',figures(row.metrics)),node('p',t('spent')+' '+euro(row.spent)+(pack?'':' · '+l('creatorAd.refunded')+' '+euro(row.returned))),metrics);
    const from=input('date',day(row.start)),to=input('date',day(row.end?row.end-1:Date.now())),metric=node('select'),chart=node('table');
    for(const k of ['view','reach','click','listeners','play','complete','listenedMs','spent','delivered']){
      metric.add(new Option(t(k==='listenedMs'?'listened':k),k));
    }
    let days=[],period;
    function plot(){
      chart.replaceChildren();const k=metric.value,max=days.reduce((n,d)=>Math.max(n,d[k]||0),1);
      for(const d of days){
        const tr=chart.insertRow(),date=node('th',d.date),bar=node('meter'),n=d[k]||0;
        date.scope='row';bar.min=0;bar.max=max;bar.value=n;bar.setAttribute('aria-label',metric.selectedOptions[0].text);
        tr.append(date);tr.insertCell().append(bar);
        tr.insertCell().textContent=k==='spent'?euro(n):k==='listenedMs'?seconds(n):number(n);
      }
    }
    metric.onchange=plot;
    async function report(before){
      const range=before?period:{from:from.value||null,to:to.value||null};
      const result=await api('report',{id:row.id,before:before||null,...range});
      period=range;days=before?days.concat(result.days):result.days;
      metrics.replaceChildren(field(l('creatorAd.start')+' (UTC)',from),field(l('creatorAd.end')+' (UTC)',to),
        button(l('creatorAd.refresh'),()=>report(null)),node('p',t('redemptions')+' '+result.ghostCount+' · '+t('revenue')+' '+euro(result.ghostRevenueCents)),
        node('p',t('attribution')),field(t('report'),metric),chart);
      plot();if(result.next)metrics.append(button(t('more'),()=>report(result.next)));
    }
    section.append(button(t('report'),()=>report(null)));body.append(section);
  }
  panel.ontoggle=()=>{if(panel.open&&!ready)run(load);};
  return panel;
}

