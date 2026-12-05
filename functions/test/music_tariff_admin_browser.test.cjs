const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {join}=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {tmpdir}=require('node:os');
const http=require('node:http');

test('admin creates and revises a tariff, sees society allocations and keeps edits across navigation',async t=>{
  const root=join(__dirname,'../..'),web=join(root,'web');
  const [page,client,labels,licensing,tariffs,base,css]=await Promise.all([
    fs.readFile(join(web,'kampagnen-admin.html'),'utf8'),fs.readFile(join(web,'promotion-client.js'),'utf8'),
    fs.readFile(join(root,'assets/lang/de.json'),'utf8'),fs.readFile(join(web,'campaign-music-licensing.js'),'utf8'),
    fs.readFile(join(web,'campaign-music-tariffs.js'),'utf8'),fs.readFile(join(web,'promotion.css'),'utf8'),
    fs.readFile(join(web,'campaign-admin.css'),'utf8')]);
  const helpers=client.slice(client.indexOf('export const el='),client.indexOf('export async function campaignReport'));
  const transport=helpers+`
    export const writes=[],entries=new Map();let reads=0;
    export const readCount=()=>reads;
    export async function call(action,data){
      if(action!=='musicLicensing')throw Error(action);
      if(data.operation==='get')return {terms:null,revision:null};
      if(data.operation==='tariffList'){reads++;return {rows:[...entries.values()],next:null};}
      if(data.operation==='tariffSave'){
        writes.push(data); await new Promise(r=>setTimeout(r,20));
        if(data.revision!==(entries.get('key')?.revision??null))throw Error('Stale revision');
        const record={id:'key',revision:'r'+writes.length,terms:data.terms};entries.set('key',record);return record;
      }
      if(data.operation==='report')return {rows:[{saleId:'sale1',societies:['GEMA','ASCAP'],mediaName:'Titel',territory:'AT',
        grossCents:200,taxCents:33,netBasisCents:167,royaltyMicros:222222,reserveCents:23,
        allocations:[{society:'GEMA',royaltyMicros:111111,contractReference:'A'},{society:'ASCAP',royaltyMicros:111111,contractReference:'B'}]}],
        totals:{reserveCents:23,royaltyMicros:222222},next:null};
      throw Error(data.operation);
    }`;
  const fixture=page.slice(page.indexOf('<details class="block" id="musicLicense">'),page.indexOf('<div class="actions" id="musicReportMore">'))+
    '<div class="actions" id="musicReportMore"></div></details>';
  const html='<!doctype html><html lang="de"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/admin.css"><main class="workspace">'+fixture+
    '</main><p id="status"></p><output id="result"></output><script type="module">'+`
    import {musicLicensing} from './campaign-music-licensing.js';import {writes,entries,readCount,el} from './promotion-client.js';
    const labels=await(await fetch('/labels')).json(),desk=musicLicensing(()=>({uid:'admin'}),labels);
    const wait=async(fn,why)=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,4));}throw Error(why);};
    const ok=(b,m)=>{if(!b)throw Error(m);};const form=el('musicTariffForm'),f=form.elements,panel=el('musicLicense');
    try{
      panel.open=true;await wait(()=>el('musicTariffListState').textContent===labels['mediaTariff.empty'],'Initial list');
      el('newMusicTariff').click();f.society.value='ASCAP';f.country.value='at';f.usage.value='documentDownload';
      f.contractReference.value='ASCAP-Austria';f.taxCode.value='txcd_10000000';f.validFrom.value='2026-01-01';f.validUntil.value='2027-12-31';
      f.percent.value='7,25';f.minimum.value='0,091';f.fixed.value='0,0000001';form.requestSubmit();
      ok(!writes.length&&!f.fixed.checkValidity(),'Excess precision allowed');
      f.fixed.value='0,000001';f.fixed.dispatchEvent(new Event('input',{bubbles:true}));
      for(const input of form.querySelectorAll('input:not([type=checkbox]),select')){
        const box=input.getBoundingClientRect();ok(box.width>0&&box.left>=0&&box.right<=document.documentElement.clientWidth+1,'Field overflows '+input.name);
      }
      form.requestSubmit();form.requestSubmit();await wait(()=>!form.querySelector('fieldset').disabled,'Tariff save');
      ok(writes.length===1&&writes[0].revision===null&&writes[0].terms.country==='AT'&&writes[0].terms.rateBps===725&&
        writes[0].terms.minimumMicros===91000&&writes[0].terms.fixedMicros===1&&f.country.disabled,'Incorrect first revision');
      el('closeMusicTariff').click();ok(form.hidden,'Editor closed');el('musicTariffRows').querySelector('button').click();
      ok(f.society.value==='ASCAP'&&f.usage.value==='documentDownload'&&Number(f.fixed.value.replace(',','.'))===0.000001,'Reloaded values');
      f.contractReference.value='Version 2';panel.open=false;await new Promise(r=>setTimeout(r,10));panel.open=true;await new Promise(r=>setTimeout(r,10));
      ok(f.contractReference.value==='Version 2'&&readCount()===1,'Navigation lost input or refetched');
      f.active.checked=false;window.confirm=()=>false;form.requestSubmit();ok(writes.length===1,'Disabled without confirmation');
      window.confirm=()=>true;form.requestSubmit();await wait(()=>entries.get('key')?.revision==='r2','Revised tariff');
      ok(writes[1].revision==='r1'&&writes[1].id==='key'&&!writes[1].terms.active,'Wrong updated key or revision');
      const report=el('musicReportForm');report.elements.month.value='2026-12';report.requestSubmit();
      await wait(()=>el('musicReportRows').firstChild,'Report');
      const split=[...el('musicReportRows').querySelectorAll('td:last-child div')].map(n=>n.textContent);
      ok(split.length===2&&split[0].includes('GEMA · 0,111111')&&split[1].includes('ASCAP · 0,111111'),'Absent society amounts');
      const sums=[...el('musicReportSocieties').querySelectorAll('li')].map(n=>n.textContent);
      ok(sums.length===2&&sums[0].includes('GEMA · 0,111111')&&sums[1].includes('ASCAP · 0,111111'),'Wrong society totals');
      desk.reset();ok(!el('musicTariffRows').childElementCount&&form.hidden&&!f.society.value&&!el('musicReportSocieties').querySelector('li'),'Stale private data after account change');
      el('result').textContent='passed';
    }catch(e){el('result').textContent=e.stack;}
    `+'</script></html>';
  const assets={'/':['text/html',html],'/base.css':['text/css',base],'/admin.css':['text/css',css],'/labels':['application/json',labels],
    '/campaign-music-licensing.js':['text/javascript',licensing],'/campaign-music-tariffs.js':['text/javascript',tariffs],'/promotion-client.js':['text/javascript',transport]};
  const server=http.createServer((req,res)=>{const item=assets[req.url];if(!item){res.writeHead(404);return res.end();}
    res.setHeader('Content-Type',item[0]+';charset=UTF-8');res.end(item[1]);});
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  for(const width of [1200,380]){
    const profile=await fs.mkdtemp(join(tmpdir(),'hauau-tariffs-'));t.after(()=>fs.rm(profile,{force:true,recursive:true}));
    const chrome=process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    const {stdout}=await promisify(execFile)(chrome,['--headless','--disable-background-networking','--no-first-run','--disable-gpu',
      '--window-size='+width+',850','--user-data-dir='+profile,'--virtual-time-budget=5000','--dump-dom','http://127.0.0.1:'+server.address().port],{timeout:30000});
    assert.equal(stdout.match(/<output id="result">([\s\S]*?)<\/output>/)?.[1],'passed','width '+width+' · '+stdout.match(/<output id="result">([\s\S]*?)<\/output>/)?.[1]);
  }
});

