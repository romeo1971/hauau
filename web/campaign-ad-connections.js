import {el, node, invoke, status, button} from './promotion-client.js';

const platforms={meta:'Meta',tiktok:'TikTok'};
export function adConnectionPanel(adminText,adminError){
  const container=el('connectionForms');
  let uid, generation=0,loaded=false, pending;
  const boxes=new Map();
  function reset(){
    generation++;uid=null;loaded=false;pending=null;boxes.clear();container.replaceChildren();el('connectionProject').textContent='';
  }
  function session(next,project){
    if(uid!==next){reset();uid=next;}
    el('connectionProject').textContent=project;
  }
  function formFor(channel,current){
    const form=node('form'), inputs={}, title=platforms[channel];
    form.className='block';form.autocomplete='off';
    form.append(node('h2',title),node('p',current?current.accountName+' · '+current.accountId+' · EUR · '+current.timezone+' · '+adminText('checked')+' '+new Date(current.updatedAt).toLocaleString(document.documentElement.lang):adminText('disconnected')));
    form.append(node('p',channel==='meta'?adminText('metaGuide'):
      adminText('tiktokGuide')));
    const help=node('a',channel==='meta'?adminText('metaHelp'):adminText('tiktokHelp'));
    help.href=channel==='meta'?'https://developers.facebook.com/docs/business-management-apis/system-users/install-apps-and-generate-tokens/':'https://business-api.tiktok.com/portal/docs?id=1738373141733378';
    help.target='_blank';help.rel='noopener noreferrer';form.append(help);
    let dirty=false;
    const keys=channel==='meta'?['accountId','pageId','instagramId','beneficiary','payor','countries','token']:
      ['accountId','identityType','identityId','identityAuthorizedBcId','countries','appId','appSecret','token'];
    for(const key of keys){
      const label=node('label',adminText(key)),select=key==='identityType';
      const input=node(select?'select':'input');
      if(select)input.append(new Option(adminText('direct'),'TT_USER'),new Option(adminText('shared'),'BC_AUTH_TT'));
      if(key==='token'||key==='appSecret'){input.type='password';input.autocomplete='off';input.spellcheck=false;}
      if(key==='countries')input.value=current?.countries?.join(', ')||'DE';
      else if(key==='token'&&current)input.placeholder=adminText('reuse');
      else if(current?.[key])input.value=current[key];
      input.required=!(key==='token'&&current);
      label.append(input);form.append(label);
      inputs[key]=input;
    }
    if(channel==='tiktok'){
      const update=()=>{const bc=inputs.identityAuthorizedBcId,enabled=inputs.identityType.value==='BC_AUTH_TT';bc.disabled=!enabled;bc.parentElement.hidden=!enabled;};
      inputs.identityType.onchange=update;update();
    }
    form.addEventListener('input',()=>{dirty=true;});
    const submit=node('button',current?adminText('checkChanges'):adminText('checkLink'));
    submit.type='submit';submit.className='primary';form.append(submit);
    const state={form,get dirty(){return dirty;}};
    form.onsubmit=async event=>{
      event.preventDefault();
      if(!uid||submit.disabled||!form.reportValidity())return;
      const accountGeneration=generation,body={action:'save',channel,previousVersion:current?.version??null};
      for(const [key,input] of Object.entries(inputs)){
        if(input.disabled)continue;
        body[key]=key==='countries'?input.value.split(/[,\s]+/).filter(Boolean):input.value.trim();
      }
      submit.disabled=true;form.inert=true;status(adminText('checking'));
      try{
        const saved=await invoke('manageAdConnections',body);
        if(generation!==accountGeneration)return;
        const replacement=formFor(channel,saved);
        boxes.set(channel,replacement);form.replaceWith(replacement.form);status(title+' · '+adminText('linkedSaved'));
      }catch(e){if(generation===accountGeneration)status(adminError(e));}
      finally{
        body.token='';body.appSecret='';inputs.token.value='';if(inputs.appSecret)inputs.appSecret.value='';
        submit.disabled=false;form.inert=false;
      }
    };
    return state;
  }
  async function open(force=false){
    if(!uid||loaded&&!force)return;
    if(pending)return pending;
    if(force&&[...boxes.values()].some(box=>box.dirty)&&!window.confirm(adminText('discard')))return;
    const stamp=generation;
    pending=invoke('manageAdConnections',{action:'list'}).then(({connections})=>{
      if(stamp!==generation)return;
      boxes.clear();container.replaceChildren();
      for(const channel of Object.keys(platforms)){
        const box=formFor(channel,connections.find(c=>c?.channel===channel));
        boxes.set(channel,box);container.append(box.form);
      }
      loaded=true;
    }).finally(()=>{if(stamp===generation)pending=null;});
    return pending;
  }
  el('refreshConnections').append(button(adminText('refreshAccounts'),()=>open(true)));
  return {session,reset,open};
}
