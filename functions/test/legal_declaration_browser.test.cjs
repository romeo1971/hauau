const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {existsSync}=require('node:fs');
const {tmpdir}=require('node:os');
const path=require('node:path');
const {spawn}=require('node:child_process');
const http=require('node:http');
const admin=require('firebase-admin');
const {submitLegalDeclaration}=require('../lib/legalDeclarations');
const chrome=process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const local=/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||'');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn) {
  let error;
  for(let i=0;i<150;i++){
    try{const value=await fn();if(value)return value;}catch(e){error=e;}
    await pause(100);
  }
  throw error||Error('Browser check timed out');
}

test('public form sends declaration and automatically downloads the exact receipt into Chrome', {skip:!local||!existsSync(chrome),timeout:60000},async t=>{
  const app=admin.initializeApp({projectId:'demo-hauau-offers'});
  const dir=await fs.mkdtemp(path.join(tmpdir(),'hauau-legal-'));
  const downloads=path.join(dir,'downloads');await fs.mkdir(downloads);
  let interrupted;
  const server=http.createServer(async(req,res)=>{
    if(req.url==='/__/firebase/init.json')return res.end(JSON.stringify({projectId:'hauau-dev'}));
    if(req.url==='/api/vertrag'&&req.method==='POST'){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      try{
        const receipt=await submitLegalDeclaration.run({data:JSON.parse(Buffer.concat(chunks)).data,rawRequest:{ip:'127.0.0.1'}});
        if(!interrupted&&JSON.parse(Buffer.concat(chunks)).data.lang==='fr'){
          interrupted=receipt.id;
          res.statusCode=503;return res.end('{}');
        }
        return res.end(JSON.stringify({result:receipt}));
      }catch {res.statusCode=400;return res.end('{}');}
    }
    const file=req.url.split('?')[0],allowed=['/vertrag.html','/vertrag.js','/campaign-language.js','/contract-links.js','/promotion.css'];
    if(/^\/assets\/assets\/lang\/[a-z]{2}(?:-Han[st])?\.json$/.test(file)){
      res.setHeader('Content-Type','application/json');
      return res.end(await fs.readFile(path.join(__dirname,'../../assets/lang',path.basename(file))));
    }
    if(file==='/campaign-i18n/ta.json')return res.end(await fs.readFile(path.join(__dirname,'../../web/campaign-i18n/ta.json')));
    if(!allowed.includes(file)){res.statusCode=404;return res.end();}
    res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':'text/html; charset=utf-8');
    res.end(await fs.readFile(path.join(__dirname,'../../web',file)));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const proc=spawn(chrome,['--headless','--disable-background-networking','--no-first-run','--disable-sync','--disable-extensions',
    '--user-data-dir='+dir,'--remote-debugging-port=0','about:blank'],{stdio:'ignore'});
  let socket;
  t.after(async()=>{socket?.close();proc.kill();server.close();await app.delete();await fs.rm(dir,{recursive:true,force:true,maxRetries:6,retryDelay:250});});
  const port=await until(async()=>Number((await fs.readFile(path.join(dir,'DevToolsActivePort'),'utf8')).split('\n')[0]));
  const [tab]=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  socket=new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  let seq=0;const calls=new Map(),errors=[];
  socket.onmessage=e=>{const msg=JSON.parse(e.data),next=calls.get(msg.id);if(msg.method==='Runtime.exceptionThrown')errors.push(msg.params.exceptionDetails.exception?.description);if(next){calls.delete(msg.id);msg.error?next.reject(Error(msg.error.message)):next.resolve(msg.result);}};
  const send=(method,params={})=>new Promise((resolve,reject)=>{calls.set(++seq,{resolve,reject});socket.send(JSON.stringify({id:seq,method,params}));});
  const run=async expression=>(await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})).result.value;
  await send('Runtime.enable');
  await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  const catalogues=require('../lib/contract-labels.json');
  assert.equal(Object.keys(catalogues).length,37);
  const routes=Object.keys(catalogues).map((lang,index)=>[lang==='fr'||(index%2&&lang!=='en')?'widerrufen':'kuendigen',lang]);
  for(const [kind,lang] of [['widerrufen','de'],['kuendigen','de'],...routes.filter(([,lang])=>lang!=='de')]){
    const labels=JSON.parse(await fs.readFile(path.join(__dirname,lang==='ta'?'../../web/campaign-i18n':'../../assets/lang',lang+'.json'),'utf8'));
    const label=labels[kind==='kuendigen'?'contract.sendCancel':'contract.sendWithdraw'];
    await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/vertrag.html?aktion='+kind+'&lang='+lang});
    await until(async()=>errors.length||await run('document.querySelector("#send")?.textContent === '+JSON.stringify(label))).catch(async error=>{
      throw Error([error.message,kind,lang,await run('document.title'),await run('document.querySelector("#send")?.textContent')].join(' · '));
    });
    assert.deepEqual(errors,[]);
    assert.equal(await run('document.documentElement.lang'),lang);
    assert.equal(await run('document.documentElement.dir==="rtl"'),['ar','fa','he'].includes(lang));
    assert.equal(await run('new URL(document.querySelector("#change").href).searchParams.get("lang")'),lang);
    if(lang==='en'){
      await run('document.querySelector("[name=contract]").value="cancel-A";document.querySelector("#change").click();document.querySelector("#widerrufen").click()');
      assert.equal(await run('document.querySelector("[name=contract]").value'),'');
      await run('document.querySelector("[name=contract]").value="withdraw-B";document.querySelector("#change").click();document.querySelector("#kuendigen").click()');
      assert.equal(await run('document.querySelector("[name=contract]").value'),'cancel-A');
    }
    const submit=(extra='')=>run('document.querySelector("[name=name]").value="Fan Beispiel";document.querySelector("[name=contract]").value="Mein Medienpaket";document.querySelector("#send").click();'+extra);
    let switchedId;
    if(lang==='en'){
      // The response arrives after the visitor has switched away. A reload
      // before returning to the first form must still reuse its receipt.
      await run('const makeBlob=URL.createObjectURL.bind(URL); URL.createObjectURL=blob=>{window.received=true;return makeBlob(blob)}');
      await submit('document.querySelector("#change").click();document.querySelector("#widerrufen").click()');
      await until(()=>run('window.received'));
      assert.equal(await run('document.querySelector("#send").textContent'),labels['contract.sendWithdraw']);
      switchedId=await run('JSON.parse(sessionStorage.getItem("hauau.declaration.cancellation"))?.id');
      assert.ok(switchedId);
      assert.equal(await run('document.querySelector("#download").hasAttribute("href")'),false);
      await send('Page.reload');
      await until(()=>run('!window.received&&document.querySelector("#send")?.textContent === '+JSON.stringify(labels['contract.sendWithdraw'])));
      await run('document.querySelector("#change").click();document.querySelector("#kuendigen").click()');
    }
    await submit();
    if(lang==='fr'){
      await until(()=>run('document.querySelector("#status")?.textContent === '+JSON.stringify(labels['contract.failure'])));
      await run('window.beforeReload=true');
      await send('Page.reload');
      await until(()=>run('!window.beforeReload&&document.querySelector("#send")?.textContent === '+JSON.stringify(label)));
      await submit();
    }
    const file=await until(()=>run('document.querySelector("#download")?.download'));
    const receipt=await until(()=>fs.readFile(path.join(downloads,file),'utf8'));
    assert.ok(receipt.includes('Mein Medienpaket'));assert.ok(receipt.includes('Fan Beispiel'));
    assert.match(file,/^hauau-[0-9a-f-]{36}\.txt$/);
    const id=file.slice('hauau-'.length,-4);
    if(lang==='fr')assert.equal(id,interrupted);
    if(lang==='en')assert.equal(id,switchedId);
    const stored=await admin.firestore().doc('legalDeclarations/'+id).get();
    assert.equal(stored.get('language'),lang);
    assert.ok(receipt.includes(labels['contract.keep']));
    assert.equal(await run('document.querySelector("#status").textContent'),labels['contract.success']);
    assert.equal(stored.get('receipt')+'\n',receipt);
    assert.equal(stored.get('receiptChannel'),'browser-file');
    assert.equal(stored.get('kind'),kind==='kuendigen'?'cancellation':'withdrawal');
    if(lang==='de')assert.match(receipt,kind==='kuendigen'?/kündige ich/:/widerrufe ich/);
    else assert.ok(receipt.includes(labels[kind==='kuendigen'?'contract.standardText':'contract.withdrawText']));
    assert.ok(receipt.includes(id));
    assert.equal(receipt,(await run('document.querySelector("#contents").textContent'))+'\n');
  }
});
