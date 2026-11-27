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
  const server=http.createServer(async(req,res)=>{
    if(req.url==='/__/firebase/init.json')return res.end(JSON.stringify({projectId:'hauau-dev'}));
    if(req.url==='/api/vertrag'&&req.method==='POST'){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      try{
        const receipt=await submitLegalDeclaration.run({data:JSON.parse(Buffer.concat(chunks)).data,rawRequest:{ip:'127.0.0.1'}});
        return res.end(JSON.stringify({result:receipt}));
      }catch {res.statusCode=400;return res.end('{}');}
    }
    const file=req.url.split('?')[0],allowed=['/vertrag.html','/vertrag.js','/promotion.css'];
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
  let seq=0;const calls=new Map();
  socket.onmessage=e=>{const msg=JSON.parse(e.data),next=calls.get(msg.id);if(next){calls.delete(msg.id);msg.error?next.reject(Error(msg.error.message)):next.resolve(msg.result);}};
  const send=(method,params={})=>new Promise((resolve,reject)=>{calls.set(++seq,{resolve,reject});socket.send(JSON.stringify({id:seq,method,params}));});
  const run=async expression=>(await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})).result.value;
  await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  for(const [kind,label] of [['widerrufen','Widerruf bestätigen'],['kuendigen','Jetzt kündigen']]){
    await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/vertrag.html?aktion='+kind});
    await until(()=>run('document.querySelector("#send")?.textContent === '+JSON.stringify(label)));
    await run('document.querySelector("[name=name]").value="Fan Beispiel";document.querySelector("[name=contract]").value="Mein Medienpaket";document.querySelector("#send").click()');
    const file=await until(()=>run('document.querySelector("#download")?.download'));
    const receipt=await until(()=>fs.readFile(path.join(downloads,file),'utf8'));
    assert.ok(receipt.includes('Mein Medienpaket'));assert.ok(receipt.includes('Fan Beispiel'));
    const id=file.slice('Hauau-Eingang-'.length,-4);
    const stored=await admin.firestore().doc('legalDeclarations/'+id).get();
    assert.equal(stored.get('receiptChannel'),'browser-file');
    assert.equal(stored.get('kind'),kind==='kuendigen'?'cancellation':'withdrawal');
    assert.match(receipt,kind==='kuendigen'?/kündige ich/:/widerrufe ich/);
    assert.equal(receipt,(await run('document.querySelector("#contents").textContent'))+'\n');
  }
});
