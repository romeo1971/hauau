import {actionLink,button,el,invoke,node} from './promotion-client.js';

export function enterUserView(user,mode='1'){
  const login=Math.floor(Date.parse(user.metadata.lastSignInTime)/1000)||0;
  sessionStorage.setItem(['hauau.userView',user.auth.app.options.projectId,user.uid,login].join('.'),mode);
}

export function ghostManagement(labels,current){
  let request=0;
  const call=(action,input={})=>invoke('ghostLabelAction',{...input,action},action==='review'?540000:240000);
  function userLink(user,text,path,mode){
    const link=actionLink(text,'/#/'+path);
    link.onclick=()=>enterUserView(user,mode);
    return link;
  }
  return async function desk(after){
    const user=current(),revision=after?request:++request;
    if(!user)return;
    const valid=()=>current()===user&&revision===request&&!el('ghost').hidden;
    const result=await call('desk',{after:after||null});
    if(!valid())return;
    const area=el('ghostAvatar'),list=el('ghostLabels');
    if(!after){
      area.replaceChildren(userLink(user,labels['ghost.userView'],'home'));
      if(!result.avatars.length)area.append(userLink(user,labels['avatars.emptyCta'],'home','create'));
      for(const avatar of result.avatars){
        if(result.avatarId===avatar.id)area.append(node('strong','GHOST · '+avatar.name+' · '+labels[avatar.live?'feed.public':'feed.private']));
        area.append(userLink(user,labels['profile.manage']+' · '+avatar.name,
          'avatar-details?avatarId='+encodeURIComponent(avatar.id)));
        if(!result.avatars.some(a=>a.id===result.avatarId))area.append(button(avatar.name+' · '+labels['ghost.activate'],async()=>{
          await call('activate',{avatarId:avatar.id});if(valid())await desk();
        }));
      }
      list.replaceChildren();
    }
    list.querySelector('[data-more]')?.remove();
    for(const row of result.rows){
      const card=node('article'),heading=node('h3',row.artist+' – '+row.title);
      const state={submitted:'offer.open',reviewed:'campaignAdmin.previewReady',active:'circles.published',withdrawn:'offer.withdrawn'};
      const label=labels['campaignAdmin.whiteLabel'].replace('{id}',()=>row.id);
      const stage=node('span',labels[state[row.state]]||labels['campaignAdmin.attention']);
      const info=node('p',label+' · '+new Date(row.releaseAt).toLocaleString(document.documentElement.lang||undefined)+' · ');
      info.append(stage);card.append(heading,info);
      if(row.cashCents)card.append(node('p','Cloudriza UG (haftungsbeschränkt) · '+new Intl.NumberFormat(document.documentElement.lang,{style:'currency',currency:'EUR'}).format(row.cashCents/100)));
      if(['submitted','reviewed'].includes(row.state)){
        const review=button(labels['campaignAdmin.files.preview'],async()=>{
          const data=await call('review',{id:row.id});if(!valid())return;
          stage.textContent=labels[state.reviewed];
          const read=actionLink(label,data.url),preview=actionLink(labels['campaignAdmin.files.preview'],data.previewUrl);
          for(const link of [read,preview]){link.target='_blank';link.rel='noopener noreferrer';}
          const points=node('input');points.type='number';points.min='1';points.step='1';points.value=row.points;
          const field=node('label',labels['circles.credits']);field.append(points);
          const check=node('input');check.type='checkbox';
          const confirm=node('label',labels['ghost.review']);confirm.prepend(check);
          const publish=button(labels['creatorLanding.publish'],async()=>{
            if(!check.checked||!points.reportValidity())return;
            await call('publish',{id:row.id,points:points.valueAsNumber,reviewed:true,version:data.version});if(valid())await desk();
          });
          publish.disabled=true;check.onchange=()=>{publish.disabled=!check.checked;};
          card.querySelector('[data-review]')?.remove();const detail=node('div');detail.dataset.review='1';
          detail.append(read,preview,field,confirm,publish);card.append(detail);
        });
        card.append(review);
      }
      if(row.state!=='withdrawn')card.append(button(labels['circles.withdraw'],async()=>{
        if(!window.confirm(labels['circles.withdraw']+' · '+label+'?'))return;
        await call('withdraw',{id:row.id});if(valid())await desk();
      }));
      list.append(card);
    }
    if(result.next){
      const more=button(labels['campaignAdmin.files.more'],()=>desk(result.next));more.dataset.more='1';list.append(more);
    }
  };
}

