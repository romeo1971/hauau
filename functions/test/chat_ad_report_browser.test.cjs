const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {existsSync} = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {tmpdir} = require('node:os');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');

const chrome = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
test('the admin panel distinguishes missing evidence, a confirmed zero and fractional USD', {
  skip: !existsSync(chrome),
}, async t => {
  const web = path.join(__dirname, '../../web');
  const original = await fs.readFile(path.join(web, 'kampagnen-admin.html'), 'utf8');
  const panel = original.match(/<section class="block" aria-labelledby="chatAdsTitle">[\s\S]*?<\/section>/)[0];
  const module = await fs.readFile(path.join(web, 'campaign-chat-ads.js'), 'utf8');
  const client = `
    export const el = id => document.getElementById(id);
    export const node = (tag,text) => {const n = document.createElement(tag); n.textContent = text ?? ''; return n;};
    let statement = null;
    export async function call(action, data) {
      if (action === 'chatAdReport') return {configured:true, requests:3, delivered:2, displayed:1, statement};
      if (action !== 'reconcileChatAdReport') throw Error(action);
      statement = {...data, revision:data.revision + 1, recordedAt:Date.now()};
    }`;
  const page = `<!doctype html><meta charset="utf-8">${panel}<output id="result"></output>
    <script type="module">
      import {chatAdReporting} from './campaign-chat-ads.js';
      const labels = ${await fs.readFile(path.join(web, '../assets/lang/de.json'), 'utf8')};
      const stats = chatAdReporting(key => labels['campaignAdmin.'+key], error => error.message);
      const values = () => [...document.querySelectorAll('dd')].map(x => x.textContent);
      const check = value => {if (!value) throw Error('Incorrect report ' + values().join(', '));};
      try {
        await stats.load();
        check(values().slice(0,3).join(',') === '3,2,1' && values()[3].includes('Noch kein'));
        const form = document.querySelector('form');
        for (const [amount, expected] of [['0', '0,00'], ['0.001234', '0,001234']]) {
          form.elements.amount.value = amount;
          form.elements.source.value = 'Testbeleg';
          form.requestSubmit();
          await new Promise(resolve => setTimeout(resolve, 0));
          check(values()[3].includes(expected));
        }
        stats.reset();
        check(values().length === 0);
        document.querySelector('output').textContent = 'REPORT-OK';
      } catch(e) { document.querySelector('output').textContent = String(e); }
    </script>`;
  const server = http.createServer((req,res) => {
    if (req.url === '/') { res.setHeader('Content-Type','text/html; charset=utf-8'); return res.end(page); }
    res.setHeader('Content-Type','text/javascript; charset=utf-8');
    if (req.url === '/campaign-chat-ads.js') return res.end(module);
    if (req.url === '/promotion-client.js') return res.end(client);
    res.writeHead(404); res.end();
  });
  await new Promise((resolve,reject) => server.once('error',reject).listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const profile = await fs.mkdtemp(path.join(tmpdir(),'hauau-chat-ad-report-'));
  t.after(() => fs.rm(profile,{recursive:true,force:true}));
  const {stdout} = await promisify(execFile)(chrome, ['--headless','--disable-background-networking',
    '--no-first-run','--disable-gpu','--user-data-dir='+profile,'--virtual-time-budget=1500','--dump-dom',
    'http://127.0.0.1:'+server.address().port], {timeout:20000});
  assert.match(stdout, /<output id="result">REPORT-OK<\/output>/);
});
