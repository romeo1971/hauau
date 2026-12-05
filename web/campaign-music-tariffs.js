import {call,el,node} from './promotion-client.js';

// The server stores basis points and millionths of a euro. Parse the written digits
// so a value such as 0,000001 survives editing and saving without float rounding.
function scaledAmount(value,digits) {
  const match=/^(\d+)(?:[.,](\d+))?$/.exec(value.trim());
  if(!match||(match[2]?.length??0)>digits)return null;
  const result=Number(match[1]+(match[2]??'').padEnd(digits,'0'));
  return Number.isSafeInteger(result)?result:null;
}

function decimalText(integer,digits) {
  const value=String(integer).padStart(digits+1,'0');
  const fractional=value.slice(-digits).replace(/0+$/,'');
  return value.slice(0,-digits)+(fractional?','+fractional:'');
}

export function musicTariffs(currentUser,labels) {
  const form=el('musicTariffForm'),fields=form.elements,group=form.querySelector('fieldset');
  const list=el('musicTariffRows'),listState=el('musicTariffListState'),state=el('musicTariffState');
  const more=el('moreMusicTariffs'),refresh=el('refreshMusicTariffs'),add=el('newMusicTariff');
  const rows=new Map(),keyFields=['society','usage','country'];
  const t=(key,fallback)=>labels['mediaTariff.'+key]??fallback;
  let loaded=false,loading=false,saving=false,epoch=0,selected=null,next=null;

  function updateControls(){
    refresh.disabled=more.disabled=add.disabled=loading||saving;
    group.disabled=saving;
    for(const b of list.querySelectorAll('button'))b.disabled=saving||loading;
  }
  function showForm(record) {
    selected=record;form.reset();state.textContent='';form.hidden=false;
    for(const input of form.querySelectorAll('input'))input.setCustomValidity('');
    for(const key of keyFields)fields[key].disabled=!!record;
    if(record){
      const terms=record.terms;
      for(const key of [...keyFields,'contractReference','validFrom','validUntil','taxCode','basis'])fields[key].value=terms[key];
      fields.active.checked=terms.active;
      fields.percent.value=decimalText(terms.rateBps,2);
      for(const key of ['minimum','fixed'])fields[key].value=decimalText(terms[key+'Micros'],6);
    }
    (record?fields.contractReference:fields.society).focus();
  }
  function renderList(){
    const fragment=document.createDocumentFragment();
    for(const record of rows.values()){
      const {terms}=record,tr=node('tr');
      const usage=fields.usage.querySelector('option[value="'+terms.usage+'"]')?.textContent||terms.usage;
      const status=terms.active?t('active','Aktiv'):t('inactive','Inaktiv');
      for(const value of [terms.society+' · '+usage,terms.country,terms.validFrom+' – '+terms.validUntil,status])tr.append(node('td',value));
      const cell=node('td'),edit=node('button',t('edit','Bearbeiten'));edit.type='button';
      edit.setAttribute('aria-label',[edit.textContent,terms.society,usage,terms.country].join(' · '));
      edit.onclick=()=>{if(!saving&&!loading)showForm(record);};
      cell.append(edit);tr.append(cell);fragment.append(tr);
    }
    list.replaceChildren(fragment);el('musicTariffTable').hidden=!rows.size;more.hidden=!next;
    listState.textContent=rows.size?'':t('empty','Keine Tarife hinterlegt.');
  }
  async function load({force=false,after=null}={}) {
    if(!currentUser()||loading||saving||loaded&&!force&&!after)return;
    const run=epoch;
    loading=true;updateControls();listState.textContent=t('working','Tarife werden geladen.');
    try{
      const page=await call('musicLicensing',{operation:'tariffList',...(after&&{after})});
      if(run!==epoch)return;
      if(!after)rows.clear();
      for(const row of page.rows)rows.set(row.id,row);
      next=page.next;loaded=true;renderList();
    }catch(error){if(run===epoch)listState.textContent=error.message;}
    finally{if(run===epoch){loading=false;updateControls();}}
  }
  add.onclick=()=>{if(!saving&&!loading)showForm(null);};
  refresh.onclick=()=>load({force:true});
  more.onclick=()=>load({after:next});
  el('closeMusicTariff').onclick=()=>{if(!saving){form.hidden=true;selected=null;state.textContent='';add.focus();}};
  form.oninput=event=>{event.target.setCustomValidity?.('');fields.validUntil.setCustomValidity('');};
  form.onsubmit=async event=>{
    event.preventDefault();
    if(!currentUser()||saving||loading||!form.reportValidity())return;
    const rateBps=scaledAmount(fields.percent.value,2),minimumMicros=scaledAmount(fields.minimum.value,6),fixedMicros=scaledAmount(fields.fixed.value,6);
    if(rateBps===null||rateBps>10000)fields.percent.setCustomValidity(t('percent','Ungültiger Prozentsatz.'));
    for(const [key,value] of [['minimum',minimumMicros],['fixed',fixedMicros]])if(value===null)fields[key].setCustomValidity(t('noDecimals','Ungültiger Betrag.'));
    if(fields.validFrom.value>fields.validUntil.value)fields.validUntil.setCustomValidity(t('dateError','Gültigkeitszeitraum prüfen.'));
    if(!form.reportValidity())return;
    const terms={society:fields.society.value.trim(),usage:fields.usage.value,country:fields.country.value.trim().toUpperCase(),
      contractReference:fields.contractReference.value.trim(),taxCode:fields.taxCode.value.trim(),active:fields.active.checked,
      basis:fields.basis.value,validFrom:fields.validFrom.value,validUntil:fields.validUntil.value,rateBps,minimumMicros,fixedMicros};
    if(selected?.terms.active&&!terms.active&&!window.confirm(t('disable','Diesen Tarif deaktivieren?')))return;
    const run=epoch;
    saving=true;state.textContent='';updateControls();
    try{
      const record=await call('musicLicensing',{operation:'tariffSave',revision:selected?.revision??null,...(selected&&{id:selected.id}),terms});
      if(run!==epoch)return;
      rows.set(record.id,record);renderList();showForm(record);state.textContent=t('saved','Tarif gespeichert.');
    }catch(error){if(run===epoch)state.textContent=error.message;}
    finally{if(run===epoch){saving=false;updateControls();}}
  };
  function reset(){
    epoch++;rows.clear();next=selected=null;loaded=loading=saving=false;renderList();listState.textContent='';
    state.textContent='';form.reset();form.hidden=true;updateControls();
  }
  return {load,reset};
}
