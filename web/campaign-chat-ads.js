import {call, el, node} from './promotion-client.js';

export function chatAdReporting() {
  const period = el('chatAdMonth'), counts = el('chatAdCounts'), form = el('chatAdStatement');
  const save = form.querySelector('button'), amount = form.elements.amount, source = form.elements.source;
  const usd = new Intl.NumberFormat('de-DE', {style: 'currency', currency: 'USD', maximumFractionDigits: 6});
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
    counts.textContent = 'Bericht wird geladen …';
    try {
      const result = await call('chatAdReport', {period: period.value});
      if (generation !== request) return;
      const report = result.statement;
      const list = node('dl');
      for (const [name, value] of [
        ['Anzeigenanfragen', result.requests], ['Von AgentAds ausgeliefert', result.delivered],
        ['Im Banner dargestellt', result.displayed],
        ['Von AgentAds bestätigte Werbeeinnahmen', report ? usd.format(report.micros / 1e6) : 'Noch kein Anbieterbeleg erfasst'],
      ]) list.append(node('dt', name), node('dd', String(value)));
      counts.replaceChildren(node('p', result.configured ? 'Publisher-Key in dieser Umgebung hinterlegt.' :
        'In dieser Umgebung ist kein Publisher-Key konfiguriert.'), list);
      if (report) {
        amount.value = String(report.micros / 1e6);
        source.value = report.reference;
        counts.append(node('p', 'Manueller Abgleich · ' + report.reference + ' · ' +
          new Date(report.recordedAt).toLocaleDateString('de-DE')));
      }
      revision = report?.revision ?? 0;
      save.disabled = false;
    } catch {
      if (generation === request) counts.textContent = 'AgentAds-Bericht konnte nicht geladen werden.';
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
        counts.append(node('p', error.message));
        save.disabled = false;
      }
    }
  });
  return {load, reset};
}
