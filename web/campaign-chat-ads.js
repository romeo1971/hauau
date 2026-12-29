import {call, el, node} from './promotion-client.js';

export function chatAdReporting(adminText,adminError) {
  const period = el('chatAdMonth'), counts = el('chatAdCounts'), form = el('chatAdStatement');
  const save = form.querySelector('button'), amount = form.elements.amount, source = form.elements.source;
  const usd = new Intl.NumberFormat(document.documentElement.lang || 'de', {style: 'currency', currency: 'USD', maximumFractionDigits: 6});
  let generation = 0, revision = null;
  function reset() {
    generation++;
    revision = null;
    form.reset();
    save.disabled = true;
    counts.replaceChildren();
  }
  async function load() {
    reset();
    period.value ||= new Date().toISOString().slice(0, 7);
    const request = generation;
    counts.textContent = adminText('loading');
    try {
      const result = await call('chatAdReport', {period: period.value});
      if (generation !== request) return;
      const report = result.statement;
      const list = node('dl');
      for (const [name, value] of [
        [adminText('requests'), result.requests], [adminText('delivered'), result.delivered],
        [adminText('shown'), result.displayed],
        [adminText('revenue'), report ? usd.format(report.micros / 1e6) : adminText('noStatement')],
      ]) list.append(node('dt', name), node('dd', String(value)));
      counts.replaceChildren(node('p', result.configured ? adminText('configured') :
        adminText('missing')), list);
      if (report) {
        amount.value = String(report.micros / 1e6);
        source.value = report.reference;
        counts.append(node('p', adminText('manual') + ' · ' + report.reference + ' · ' +
          new Date(report.recordedAt).toLocaleDateString(document.documentElement.lang || 'de')));
      }
      revision = report?.revision ?? 0;
      save.disabled = false;
    } catch {
      if (generation === request) counts.textContent = adminText('reportError');
    }
  }
  period.addEventListener('change', load);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (save.disabled || revision === null || !form.reportValidity()) return;
    const request = generation;
    save.disabled = true;
    try {
      await call('reconcileChatAdReport', {period: period.value, micros: Math.round(amount.valueAsNumber * 1e6),
        reference: source.value.trim(), revision});
      if (request === generation) await load();
    } catch (error) {
      if (request === generation) {
        counts.append(node('p', adminError(error)));
        save.disabled = false;
      }
    }
  });
  return {load, reset};
}
