import {button, call, el, money, node} from './promotion-client.js';
import {musicTariffs} from './campaign-music-tariffs.js';

export function musicLicensing(currentUser,labels,adminError=()=>labels['offer.error']) {
  const adminText=key=>labels['campaignAdmin.'+key];
  const tariffs=musicTariffs(currentUser,labels,adminError);
  const panel=el('musicLicense'), form=el('musicPolicyForm'), fields=form.elements;
  const report=el('musicReportForm'), body=el('musicReportRows');
  const controls=['contractReference','validFrom','validUntil','audioTaxCode','musicVideoTaxCode'];
  const confirmations=['priceOnlyBasisConfirmed','territoryControlConfirmed','standardSingleRatesConfirmed'];
  const exactEuro=new Intl.NumberFormat(document.documentElement.lang||'de',{style:'currency',currency:'EUR',maximumFractionDigits:6});
  const sumsBySociety=new Map(),summary=el('musicReportSocieties');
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
      if(run===generation)el('musicPolicyState').textContent=adminError(error);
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
    el('musicPolicyState').textContent=fields.active.checked?adminText('licenceSet'):adminText('licenceMissing');
  }
  panel.ontoggle=()=>{if(panel.open){void load();void tariffs.load();}};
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
      if(run===generation)el('musicPolicyState').textContent=adminError(error);
    } finally {
      if(run===generation){saving=false; submit.disabled=false; fields.active.disabled=false; el('musicPolicyFields').disabled=!fields.active.checked;}
    }
  };

  function clearReport() {
    reportRequest++;sumReserve=0;sumRoyalty=0;sumsBySociety.clear();summary.hidden=true;summary.querySelector('ul').replaceChildren();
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
      const usage=operation==='usage',pending=operation==='societies';
      if(!after){
        const header=el('musicReportTable').tHead.rows[0];
        const columns=usage?[adminText('sale'),adminText('work'),adminText('area'),adminText('downloadTime'),'Bytes',adminText('received')]:[adminText('sale'),adminText('work'),adminText('area'),labels['mediaTariff.gross'],labels['wallet.merchantVat'],labels['mediaTariff.basePrice'],adminText('licenceFee'),adminText('provision'),labels['mediaTariff.allocation']];
        header.replaceChildren(...(pending?[adminText('media'),adminText('seller'),adminText('societies'),adminText('reference'),adminText('evidence'),adminText('territories')]:columns).map(label=>node('th',label)));
      }
      if(!usage&&!pending){sumReserve+=totals.reserveCents;sumRoyalty+=totals.royaltyMicros;}
      for(const row of rows){
        const tr=node('tr');
        if(pending){
          for(const value of [row.mediaName,row.sellerId,row.societies.join(', '),row.workReference,row.evidenceReference,row.territories.join(', ')])tr.append(node('td',value));
          body.append(tr);continue;
        }
        const amounts=usage?[new Date(row.issuedAt??row.completedAt).toLocaleString(document.documentElement.lang||'de',{timeZone:'Europe/Berlin'}),row.bytes,row.completedAt?adminText('confirmed'):adminText('awaiting')]:
          [money(row.grossCents),money(row.taxCents),money(row.netBasisCents),exactEuro.format(row.royaltyMicros/1000000),money(row.reserveCents)];
        const societies=(row.societies??['GEMA']).join(', ');
        for(const value of [row.saleId,[row.mediaName,row.workReference,societies].filter(Boolean).join(' · '),row.territory,...amounts])tr.append(node('td',value));
        if(!usage){
          const breakdown=node('td');
          const allocations=row.allocations??[{society:'GEMA',contractReference:row.contractReference,royaltyMicros:row.royaltyMicros}];
          for(const a of allocations){
            breakdown.append(node('div',[a.society,exactEuro.format(a.royaltyMicros/1000000),a.contractReference].filter(Boolean).join(' · ')));
            sumsBySociety.set(a.society,(sumsBySociety.get(a.society)??0n)+BigInt(a.royaltyMicros));
          }
          tr.append(breakdown);
        }
        body.append(tr);
      }
      summary.hidden=!sumsBySociety.size;
      summary.querySelector('ul').replaceChildren(...Array.from(sumsBySociety,([society,micros])=>{
        const digits=micros.toString().padStart(7,'0');
        return node('li',society+' · '+exactEuro.format(digits.slice(0,-6)+'.'+digits.slice(-6)));
      }));
      el('musicReportTable').hidden=!body.childElementCount;
      const count=body.childElementCount;
      el('musicReportState').textContent=pending?(labels['mediaTariff.reported']).replace('{count}',count):count===0?adminText('empty'):usage?adminText('downloads')+' · '+count:
        adminText('salesShown')+' · '+count+' · '+adminText('licenceFee')+' '+exactEuro.format(sumRoyalty/1000000)+' · '+adminText('retained')+' '+money(sumReserve);

      el('musicReportMore').replaceChildren(...(next?[button(adminText('more'),()=>readReport(next))]:[]));
    } catch(error){if(run===reportRequest)el('musicReportState').textContent=adminError(error);}
    finally {if(run===reportRequest)submit.disabled=false;}
  }
  report.onchange=()=>{report.elements.month.disabled=report.elements.operation.value==='societies';clearReport();};
  report.onsubmit=event=>{event.preventDefault();if(!report.querySelector('button').disabled&&report.reportValidity())void readReport();};
  function reset(){
    generation++;loaded=false;loading=false;saving=false;revision=null;panel.open=false;tariffs.reset();
    form.reset();fields.active.disabled=false;el('musicPolicyFields').disabled=true;form.querySelector('button').disabled=true;
    el('musicPolicyState').textContent='';report.reset();report.elements.month.disabled=false;clearReport();
  }
  return {reset};
}
