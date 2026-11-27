'use strict';
const form = document.querySelector('#declaration');
const kind = {kuendigen: 'cancellation', widerrufen: 'withdrawal'}[new URLSearchParams(location.search).get('aktion')];
if (kind) {
  const cancellation = kind === 'cancellation';
  const send = document.querySelector('#send'), status = document.querySelector('#status');
  document.querySelector('#heading').textContent = cancellation ? 'Kündigung' : 'Widerruf';
  document.querySelector('#termination').hidden = !cancellation;
  send.textContent = cancellation ? 'Jetzt kündigen' : 'Widerruf bestätigen';
  form.hidden = false;
  let attempt;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (send.disabled) return;
    send.disabled = true;
    status.textContent = 'Wird übermittelt …';
    const fields = new FormData(form);
    const data = {kind, name:fields.get('name'), email:fields.get('email'), contract:fields.get('contract'), receiptChannel:fields.get('receiptChannel'),
      requestedDate:fields.get('requestedDate'), reason:fields.get('reason'), extraordinary:fields.has('extraordinary')};
    const payload = JSON.stringify(data);
    if (!attempt || attempt.payload !== payload) attempt = {id:crypto.randomUUID(), payload};
    try {
      let config;
      try {
        const response = await fetch('/__/firebase/init.json');
        if (response.ok) config = await response.json();
      } catch {}
      const local = ['localhost','127.0.0.1','[::1]'].includes(location.hostname);
      const project = config?.projectId || (local ? 'hauau-dev' : '');
      if (!['hauau-dev','hauau-prod'].includes(project)) throw Error('Dienst nicht erreichbar.');
      const url = config ? '/api/vertrag' : 'https://us-central1-'+project+'.cloudfunctions.net/submitLegalDeclaration';
      const response = await fetch(url, {method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({data:{...data,id:attempt.id}})});
      const body = await response.json();
      if (!response.ok || typeof body.result?.text !== 'string') throw Error('Keine Bestätigung erhalten.');
      const receipt = body.result;
      document.querySelector('#contents').textContent = receipt.text;
      const file = document.querySelector('#download');
      file.href = URL.createObjectURL(new Blob([receipt.text+'\n'], {type:'text/plain;charset=utf-8'}));
      file.download = 'Hauau-Eingang-'+receipt.id+'.txt';
      document.querySelector('#receipt').hidden = false;
      form.hidden = true;
      status.textContent = 'Deine Erklärung ist bei Hauau eingegangen.';
      file.click();
    } catch {
      status.textContent = 'Der Eingang konnte nicht bestätigt werden. Versuche es erneut oder nutze die Kontaktdaten im Impressum.';
      send.disabled = false;
    }
  });
}
