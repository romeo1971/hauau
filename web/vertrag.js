'use strict';

const element = id => document.getElementById(id);
const form = element('declaration');
const heading = element('heading');
const overviewTitle = heading.textContent;
const options = element('options');
const actions = new Map([
  ['kuendigen', {kind: 'cancellation', title: element('cancel-title').textContent, info: 'cancel-info', submit: 'Jetzt kündigen'}],
  ['widerrufen', {kind: 'withdrawal', title: element('widerrufen').textContent, info: 'withdraw-info', submit: 'Widerruf bestätigen'}],
]);
let action;

function render(focusHeading = false) {
  const next = actions.get(new URLSearchParams(location.search).get('aktion'));
  if (action !== next) {
    if (action) action.optionsOpen = options.open;
    options.open = next?.optionsOpen ?? false;
    action = next;
  }
  const receipt = action?.attempt?.receipt;
  const cancellation = action?.kind === 'cancellation';
  const editing = Boolean(action && !receipt);
  heading.textContent = receipt ? 'Deine Eingangsbestätigung' : action?.title ?? overviewTitle;
  document.title = heading.textContent + ' · hauau';
  element('choices').hidden = Boolean(action);
  element('change').hidden = !editing;
  element('another').hidden = !receipt;
  element('intro').hidden = !editing;
  element('intro').textContent = editing ? element(action.info).textContent : '';
  element('cancel-options').hidden = !cancellation;
  element('withdraw-options').hidden = cancellation;
  element('termination').hidden = !cancellation;
  element('termination').disabled = !cancellation;
  element('fields').disabled = Boolean(action?.attempt?.pending);
  element('send').textContent = action?.submit ?? '';
  form.hidden = !editing;
  element('receipt').hidden = !receipt;
  element('status').textContent = action?.message ?? '';
  if (receipt) {
    element('contents').textContent = receipt.text;
    element('download').href = receipt.url;
    element('download').download = 'hauau-Eingang-' + receipt.id + '.txt';
  }
  if (focusHeading) heading.focus();
  if (receipt && !receipt.downloadStarted) {
    receipt.downloadStarted = true;
    element('download').click();
  }
}

document.addEventListener('click', event => {
  const link = event.target.closest('a[data-route]');
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey ||
      event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  history.pushState(null, '', link.href);
  render(true);
});
window.addEventListener('popstate', () => render(true));

async function submitDeclaration(data) {
  let config;
  try {
    const response = await fetch('/__/firebase/init.json');
    if (response.ok) config = await response.json();
  } catch {}
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const project = config?.projectId || (local ? 'hauau-dev' : '');
  if (!['hauau-dev', 'hauau-prod'].includes(project)) throw Error('Dienst nicht erreichbar.');
  const url = config ? '/api/vertrag' :
    'https://us-central1-' + project + '.cloudfunctions.net/submitLegalDeclaration';
  const response = await fetch(url, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({data}),
  });
  const body = await response.json();
  if (!response.ok || typeof body.result?.text !== 'string') throw Error('Keine Bestätigung erhalten.');
  return body.result;
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const submitted = action;
  if (!submitted || submitted.attempt?.pending || submitted.attempt?.receipt) return;
  const fields = new FormData(form);
  const data = {
    kind: submitted.kind, name: fields.get('name'), email: fields.get('email'),
    contract: fields.get('contract'), receiptChannel: fields.get('receiptChannel'),
    requestedDate: fields.get('requestedDate'), reason: fields.get('reason'),
    extraordinary: fields.has('extraordinary'),
  };
  const payload = JSON.stringify(data);
  if (submitted.attempt?.payload !== payload) {
    submitted.attempt = {payload, id: crypto.randomUUID()};
  }
  const attempt = submitted.attempt;
  attempt.pending = true;
  submitted.message = 'Wird übermittelt …';
  render();
  try {
    const receipt = await submitDeclaration({...data, id: attempt.id});
    const url = URL.createObjectURL(new Blob([receipt.text + '\n'], {type: 'text/plain;charset=utf-8'}));
    attempt.receipt = {...receipt, url};
    submitted.message = 'Deine Erklärung ist bei hauau eingegangen.';
  } catch {
    submitted.message = 'Der Eingang konnte nicht bestätigt werden. Versuche es erneut oder nutze die Kontaktdaten im Impressum.';
  } finally {
    attempt.pending = false;
    if (action === submitted) render(Boolean(attempt.receipt));
  }
});

render();
