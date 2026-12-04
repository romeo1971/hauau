import {node,money,actionLink} from './promotion-client.js';

const date=n=>new Date(n).toLocaleString('de-DE');

export function invitationDetails(c,t,mediaPreview){
  const a=node('article'),item=c.items[0];
  a.append(node('h2',c.page.title));
  if(c.positioned){
    a.append(node('p',t('ownerOffer')||'Deine Einladung umfasst folgende Medien und Plätze:'));
    const list=node('ul');
    for(const file of c.items){
      const places=file.positions.map(n=>(t('seat')||'Platz {n}').replace('{n}',n)).join(' · ');
      const row=node('li'),description=file.name+' · '+(places||t('standby')||'Nachrückplatz');
      if(mediaPreview)row.append(mediaPreview(file));
      row.append(document.createTextNode(description));list.append(row);
    }
    a.append(list);
  }else a.append(node('p','Hi '+item.owner+', möchtest du mit „'+item.name+'“ in unserer Kampagne mit '+c.seatLimit+(c.seatLimit===1?' Platz':' Plätzen')+' dabei sein?'));
  a.append(node('p','Zusage bis '+date(c.deadline)+' · Kampagne vom '+date(c.start)+' bis '+date(c.end)+'.'));
  if(c.paid){
    if(c.positioned)a.append(node('p',(t('unitPrice')||'{count} × {price} netto je Platz. Eine Gesamtzahlung für alle aufgeführten Plätze.').replace('{count}',c.quantity).replace('{price}',money(c.net/c.quantity))));
    a.append(node('p','Dein Werbebudget '+money(c.ownerBudget)+' + Kampagnengebühr '+money(c.ownerFee)+' = '+money(c.net)+' netto zuzüglich anfallender Umsatzsteuer.'),
      node('p',c.positioned?(t('groupPayment')||'Die Plätze deiner Einladung bleiben gemeinsam 24 Stunden für die Zahlung reserviert. Sobald alle Plätze bezahlt sind, plant hauau die Anzeigen.'):'Dein Platz bleibt 24 Stunden für die Zahlung reserviert. Sobald alle Plätze bezahlt sind, plant hauau die Anzeigen auf Facebook, Instagram und TikTok mit einer Vorschau deines Mediums und dem Link zum gemeinsamen Onepager.'));
    if(c.facebookBudget!=null || c.positioned && c.metaBudget!=null){
      const channels=c.facebookBudget==null?[['Meta (Facebook + Instagram)',c.metaBudget]]:[['Facebook',c.facebookBudget],['Instagram',c.instagramBudget]];
      channels.push(['TikTok',c.tiktokBudget]);
      const list=node('ul');
      for(const [name,amount] of channels)list.append(node('li',name+' · '+money(amount)));
      a.append(node('strong',(t('adBudgetTotal')||'Werbebudget der Kampagne')+' · '+money(c.metaBudget+c.tiktokBudget)),list);
    }
    if(c.creative)a.append(actionLink('Anzeigenvorschau ansehen',c.creative));
  }
  return a;
}

export function invitationApproval(c,t){
  return c.positioned
      ? (c.paid?(t('paidConsent')||'Die Zusage umfasst alle aufgeführten Medien und Plätze für den Onepager und die Werbung auf den aufgeführten Kanälen im genannten Zeitraum.'):(t('freeConsent')||'Die Zusage umfasst alle aufgeführten Medien und Plätze für den Onepager im genannten Zeitraum.'))
      : 'Mit deiner Zusage gibst du dieses Medium für den gemeinsamen Onepager'+(c.paid?' und die Werbung auf Meta und TikTok':'')+' im genannten Zeitraum frei.';
}
