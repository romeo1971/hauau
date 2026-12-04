import {button, call, el, money, node} from './promotion-client.js';

export function musicLicensing(currentUser) {
  const panel=el('musicLicense'), form=el('musicPolicyForm'), fields=form.elements;
  const report=el('musicReportForm'), body=el('musicReportRows');
  const controls=['contractReference','validFrom','validUntil','audioTaxCode','musicVideoTaxCode'];
  const confirmations=['priceOnlyBasisConfirmed','territoryControlConfirmed','standardSingleRatesConfirmed'];
  const exactEuro=new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR',maximumFractionDigits:6});
  let sumReserve=0, sumRoyalty=0;
  let loaded=false, loading=false, saving=false, revision=null, generation=0, reportRequest=0;

  async function load() {
    if(loaded || loading || !panel.open || !currentUser())return;
    const run=generation;
    loading=true;
    try {
      const result=await call('musicLicensing',{operation:'get'});
      if(run!==generation)return;
      render(result);
      loaded=true;
      form.querySelector('button').disabled=false;
    } catch(error) {
      if(run===generation)el('musicPolicyState').textContent=error.message;
    } finally {if(run===generation)loading=false;}
  }
  function render(result) {
    const terms=result.terms;
    revision=result.revision;
    fields.active.checked=terms?.active===true;
    el('musicPolicyFields').disabled=!fields.active.checked;
    fields.sellerTaxConfirmed.checked=terms?.taxLiability==='seller';
    for(const key of controls)fields[key].value=terms?.[key]??'';
    for(const key of confirmations)fields[key].checked=terms?.[key]===true;
    el('musicPolicyState').textContent=fields.active.checked?'Lizenzkonditionen hinterlegt.':'Keine aktiven Lizenzkonditionen hinterlegt.';
  }
  panel.ontoggle=load;
  fields.active.onchange=()=>{el('musicPolicyFields').disabled=!fields.active.checked;};
  form.onsubmit=async event=>{
    event.preventDefault();
    if(saving||!loaded||!form.reportValidity())return;
    const run=generation, submit=form.querySelector('button');
    const terms={active:fields.active.checked};
    if(terms.active){
      Object.assign(terms,{tariff:'VR-OD7',territory:'DE',taxLiability:'seller'});
      for(const key of controls)terms[key]=fields[key].value.trim();
      for(const key of confirmations)terms[key]=fields[key].checked;
    }
    saving=true; submit.disabled=true; fields.active.disabled=true; el('musicPolicyFields').disabled=true;
    try {
      const result=await call('musicLicensing',{operation:'save',terms,revision});
      if(run===generation)render(result);
    } catch(error) {
      if(run===generation)el('musicPolicyState').textContent=error.message;
    } finally {
      if(run===generation){saving=false; submit.disabled=false; fields.active.disabled=false; el('musicPolicyFields').disabled=!fields.active.checked;}
    }
  };

  function clearReport() {
    reportRequest++;sumReserve=0;sumRoyalty=0;
    body.replaceChildren();el('musicReportMore').replaceChildren();el('musicReportTable').hidden=true;
    el('musicReportState').textContent='';report.querySelector('button').disabled=false;
  }
  async function readReport(after) {
    const month=report.elements.month.value, operation=report.elements.operation.value, submit=report.querySelector('button');
    if(!after)clearReport();
    const run=++reportRequest;
    submit.disabled=true;
    try {
      const {rows,next,totals}=await call('musicLicensing',{operation,month,...(after&&{after})});
      if(run!==reportRequest)return;
      const usage=operation==='usage';
      if(!after){
        const header=el('musicReportTable').tHead.rows[0];
        const columns=usage?['Verkauf','Titel und Werkreferenz','Gebiet','Abrufzeit (Berlin)','Bytes','Empfang']:['Verkauf','Titel und Werkreferenz','Gebiet','Brutto','Umsatzsteuer','Lizenzbasis','Lizenzbetrag netto','Lizenzrückstellung netto'];
        header.replaceChildren(...columns.map(label=>node('th',label)));
      }
      if(!usage){sumReserve+=totals.reserveCents;sumRoyalty+=totals.royaltyMicros;}
      for(const row of rows){
        const tr=node('tr');
        const amounts=usage?[new Date(row.issuedAt??row.completedAt).toLocaleString('de-DE',{timeZone:'Europe/Berlin'}),row.bytes,row.completedAt?'Bestätigt':'Bestätigung ausstehend']:
          [money(row.grossCents),money(row.taxCents),money(row.netBasisCents),exactEuro.format(row.royaltyMicros/1000000),money(row.reserveCents)];
        for(const value of [row.saleId,[row.mediaName,row.workReference].filter(Boolean).join(' · '),row.territory,...amounts])tr.append(node('td',value));
        body.append(tr);
      }
      el('musicReportTable').hidden=!body.childElementCount;
      const count=body.childElementCount;
      el('musicReportState').textContent=count===0?'Keine Einträge in diesem Monat.':usage?count+' bereitgestellte Abrufe angezeigt.':
        count+' Verkäufe angezeigt · Lizenzbetrag netto '+exactEuro.format(sumRoyalty/1000000)+' · einbehalten '+money(sumReserve);

      el('musicReportMore').replaceChildren(...(next?[button('Weitere Buchungen',()=>readReport(next))]:[]));
    } catch(error){if(run===reportRequest)el('musicReportState').textContent=error.message;}
    finally {if(run===reportRequest)submit.disabled=false;}
  }
  report.onchange=clearReport;
  report.onsubmit=event=>{event.preventDefault();if(!report.querySelector('button').disabled&&report.reportValidity())void readReport();};
  function reset(){
    generation++;loaded=false;loading=false;saving=false;revision=null;panel.open=false;
    form.reset();fields.active.disabled=false;el('musicPolicyFields').disabled=true;form.querySelector('button').disabled=true;
    el('musicPolicyState').textContent='';report.reset();clearReport();
  }
  return {reset};
}
