import {labels} from './contract-links.js';

const t = key => labels['contract.' + key];

const element = id => document.getElementById(id);
const form = element('declaration');
const heading = element('heading');
const overviewTitle = heading.textContent;
const options = element('options');
const actions = new Map([
  ['kuendigen', {kind: 'cancellation', title: element('cancel-title').textContent, info: 'cancel-info', submit: t('sendCancel')}],
  ['widerrufen', {kind: 'withdrawal', title: element('widerrufen').textContent, info: 'withdraw-info', submit: t('sendWithdraw')}],
]);
let action;

function render(focusHeading = false) {
  const next = actions.get(new URLSearchParams(location.search).get('aktion'));
  if (action !== next) {
    if (action) {
      action.optionsOpen = options.open;
      action.values = Object.fromEntries([...form.querySelectorAll('input:not([type=hidden])')]
        .map(input => [input.name, input.type === 'checkbox' ? input.checked : input.value]));
    }
    for (const input of form.querySelectorAll('input:not([type=hidden])')) {
      if (input.type === 'checkbox') input.checked = next?.values?.[input.name] ?? false;
      else input.value = next?.values?.[input.name] ?? '';
    }
    options.open = next?.optionsOpen ?? false;
    action = next;
  }
  const receipt = action?.attempt?.receipt;
  const cancellation = action?.kind === 'cancellation';
  const editing = Boolean(action && !receipt);
  heading.textContent = receipt ? t('receipt') : action?.title ?? overviewTitle;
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
    element('download').download = 'hauau-' + receipt.id + '.txt';
  }
  if (focusHeading) heading.focus();
  if (receipt && !receipt.downloadStarted) {
    receipt.downloadStarted = true;
    element('download').click();
    try {
      const key = 'hauau.declaration.' + action.kind;
      if (JSON.parse(sessionStorage.getItem(key))?.id === receipt.id) sessionStorage.removeItem(key);
    } catch {}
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

// Preserve an unconfirmed attempt across reloads without storing form fields.
// A changed declaration gets its own ID. Confirmation releases the retry key.
async function identifyAttempt(attempt, key) {
  try {
    const bytes = new TextEncoder().encode(attempt.payload);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const fingerprint = btoa(String.fromCharCode(...digest));
    const prior = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (prior?.fingerprint === fingerprint) attempt.id = prior.id;
    sessionStorage.setItem(key, JSON.stringify({id: attempt.id, fingerprint}));
  } catch {
    // When storage is disabled the document still keeps the same attempt.
  }
}

async function submitDeclaration(data) {
  let config;
  try {
    const response = await fetch('/__/firebase/init.json');
    if (response.ok) config = await response.json();
  } catch {}
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const buildProject = document.querySelector('meta[name="hauau-project"]')?.content;
  if (buildProject && config && config.projectId !== buildProject) throw Error('invalid-hosting-project');
  const project = config?.projectId || buildProject || (local ? 'hauau-dev' : '');
  if (!['hauau-dev', 'hauau-prod'].includes(project)) throw Error('invalid-hosting-project');
  const url = config ? '/api/vertrag' :
    'https://us-central1-' + project + '.cloudfunctions.net/submitLegalDeclaration';
  const response = await fetch(url, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({data}),
  });
  const body = await response.json();
  if (!response.ok || typeof body.result?.text !== 'string') throw Error('missing-receipt');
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
  submitted.message = t('sending');
  render();
  try {
    const key = 'hauau.declaration.' + submitted.kind;
    await identifyAttempt(attempt, key);
    const receipt = await submitDeclaration({...data, id: attempt.id, lang: document.documentElement.lang});
    const url = URL.createObjectURL(new Blob([receipt.text + '\n'], {type: 'text/plain;charset=utf-8'}));
    attempt.receipt = {...receipt, url};
    submitted.message = t('success');
  } catch {
    submitted.message = t('failure');
  } finally {
    attempt.pending = false;
    if (action === submitted) render(Boolean(attempt.receipt));
  }
});

render();
