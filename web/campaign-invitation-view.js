import {node,money,actionLink} from './promotion-client.js';

export const date=n=>new Date(n).toLocaleString(document.documentElement.lang);
export const offerText=labels=>(key,values={})=>labels['offer.'+key]?.replace(/\{(\w+)\}/g,(_,name)=>values[name]);
export const offerDates=(c,t)=>t('dates',{date:date(c.deadline),start:date(c.start),end:date(c.end)});
export const offerBudget=(c,labels)=>labels['creatorAd.budget']+' '+money(c.ownerBudget)+' + '+labels['creatorAd.fee']+' '+money(c.ownerFee)+' = '+money(c.net)+' '+labels['creatorAd.netTax'];

export function invitationDetails(c,labels){
  const t=offerText(labels);
  const a=node('article'),item=c.items[0];
  a.append(node('h2',c.page.title));
  if(c.positioned){
    a.append(node('p',t('ownerOffer')));
    const list=node('ul');
    for(const file of c.items){
      const places=file.positions.map(n=>t('seat',{n})).join(' · ');
      const row=node('li'),description=file.name+' · '+(places||t('standby'));
      row.append(document.createTextNode(description));list.append(row);
    }
    a.append(list);
  }else a.append(node('p',t('invite',{name:item.owner,title:item.name,count:c.seatLimit})));
  a.append(node('p',offerDates(c,t)));
  if(c.paid){
    if(c.positioned)a.append(node('p',t('unitPrice',{count:c.quantity,price:money(c.net/c.quantity)})));
    a.append(node('p',offerBudget(c,labels)),node('p',t(c.positioned?'groupPayment':'singlePayment')));
    if(c.facebookBudget!=null || c.positioned && c.metaBudget!=null){
      const channels=c.facebookBudget==null?[['Meta (Facebook + Instagram)',c.metaBudget]]:[['Facebook',c.facebookBudget],['Instagram',c.instagramBudget]];
      channels.push(['TikTok',c.tiktokBudget]);
      const list=node('ul');
      for(const [name,amount] of channels)list.append(node('li',name+' · '+money(amount)));
      a.append(node('strong',t('adBudgetTotal')+' · '+money(c.metaBudget+c.tiktokBudget)),list);
    }
    if(c.creative)a.append(actionLink(t('previewAd'),c.creative));
  }
  return a;
}

