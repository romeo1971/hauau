const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const http=require('node:http');

test('deleted comments admin desk opens history on demand and separates case contacts from hover',async t=>{
  const chrome=process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const read=file=>fs.readFile(join(__dirname,'../..',file),'utf8');
  const [html,admin,client,style,base]=await Promise.all(['web/kampagnen-admin.html','web/campaign-admin.js',
    'web/promotion-client.js','web/campaign-admin.css','web/promotion.css'].map(read));
  const section=html.match(/<section id="roles"[\s\S]*?<\/section>/)[0];
  const code=admin.slice(admin.indexOf('let adminRights;'),admin.indexOf('let checkingRights;'));
  const dom=client.slice(client.indexOf('export const el='),client.indexOf('export async function campaignReport'))
    .replaceAll('export ','');
  const catalogs={de:await read('assets/lang/de.json'),ar:await read('assets/lang/ar.json')};
  function render(language){
    return `<!doctype html><html lang="${language}" dir="${language==='ar'?'rtl':'ltr'}">
      <meta charset="utf-8"><style>${base}\n${style}</style>
      <body class="campaign-admin"><main><p id="status"></p><div class="workspace">${section}</div></main>
      <output id="result"></output><script type="module">
      const language=document.documentElement.lang;
      const shopLabels=await(await fetch('/labels/'+language)).json();
      const adminText=key=>shopLabels['campaignAdmin.'+key],adminError=()=>shopLabels['offer.error'];
      ${dom}
      const actions=[];
      let release,slow=false,failed=true;
      async function invoke(name,data){
        if(name!=='moderateAvatar')throw Error('wrong endpoint');
        actions.push(data);
        if(data.action==='listDeleted')return {items:[{displayName:'C',text:'Hi',version:0,note:'',
          path:'avatars/id/community/feed/threads/id'}]};
        if(data.action==='historyDeleted'){
          if(failed){failed=false;throw Error('offline');}
          if(slow)await new Promise(r=>release=r);
          return {nameAtPost:'<b>A</b>',atMs:100,reference:'a'.repeat(64),
            items:[{name:'B',atMs:200},{name:'C',atMs:300}]};
        }
        if(data.action==='businessDeleted'&&data.caseId==='CASE-2'&&data.account==='a'.repeat(64))
          return {uid:'owner',deletedAtMs:500,items:[],commentContact:{name:'<b>Private</b>',email:'author@example.invalid'}};
        if(data.action==='businessDeleted'&&data.caseId==='CASE-1'&&data.account==='a'.repeat(64))
          return {uid:'owner',deletedAtMs:500,items:[{name:'Seller',role:'seller',email:'billing@example.invalid',
            phone:'+49 1234',transactionAtMs:401,expiresAtMs:Date.now()+2000,reference:'sales/id'}]};
        throw Error('unexpected request');
      }
      ${code}
      const tick=()=>new Promise(r=>setTimeout(r,0)),ok=(value,label)=>{if(!value)throw Error(label);};
      try{
        el('roles').hidden=false;
        adminRights={current:()=>true,platformAdmin:false};
        await loadDeletedComments(false);
        ok(!actions.length&&!document.querySelector('.history-info')&&dispute.hidden,'non-admin');
        adminRights.platformAdmin=true;
        el('deletedAuthors').hidden=dispute.hidden=false;
        await loadDeletedComments(false);
        ok(actions.length===1,'unexpected prefetch');
        const info=document.querySelector('.history-info'),popup=document.querySelector('.history-popup');
        const note=deletedList.querySelector('textarea');note.value='draft';note.dispatchEvent(new Event('input'));
        ok(info.getAttribute('aria-label')===adminCopy('history')&&popup.hidden,'initial history');
        info.dispatchEvent(new PointerEvent('pointerenter',{pointerType:'mouse'}));await tick();
        popup.querySelector('button').click();await tick();
        ok(popup.textContent.includes('<b>A</b>')&&!popup.querySelector('b')&&popup.textContent.includes('B'),'history and escape');
        ok(!popup.hidden&&!popup.textContent.includes(adminCopy('expires')),'comment has no date cutoff');
        ok(actions.length===3&&actions.every(x=>x.action!=='businessDeleted'),'automatic contact request');
        ok(popup.getBoundingClientRect().width>0&&popup.scrollWidth<=popup.clientWidth+1,'popup width');
        info.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
        ok(popup.hidden&&!popup.textContent,'escape');
        info.click();await tick();
        popup.querySelector('button').click();
        ok(caseNumber===document.activeElement&&disputedAccount.value==='a'.repeat(64)&&popup.hidden,'case selection');
        contactButton.click();ok(actions.length===4,'empty case');
        caseNumber.value='CASE-1';contactButton.click();contactButton.click();await tick();
        ok(actions.length===5&&disputeResult.textContent.includes('billing@example.invalid'),'case contacts');
        caseNumber.dispatchEvent(new Event('input',{bubbles:true}));
        ok(!disputeResult.textContent&&note.value==='draft','old case or missing draft');
        caseNumber.value='CASE-2';contactButton.click();await tick();
        ok(disputeResult.textContent.includes(adminCopy('commentContact'))&&disputeResult.textContent.includes('<b>Private</b>')
          &&!disputeResult.querySelector('b')&&disputeResult.textContent.includes('author@example.invalid')
          &&!disputeResult.textContent.includes(adminCopy('expires')),'comment contact without a purchase');
        disputeResult.querySelector('button').click();
        ok(!disputeResult.textContent&&note.value==='draft','contact closed without losing the note');
        slow=true;info.click();await tick();closePrivateInfo();release();await tick();
        ok(!popup.textContent&&popup.hidden,'late data after close');
        el('result').textContent='OK';
      }catch(e){el('result').textContent=e.message;}
      </script></body></html>`;
  }
  const server=http.createServer((req,res)=>{
    const lang=req.url.split('/').pop();
    if(!['ar','de'].includes(lang)){res.writeHead(404);res.end();return;}
    const labels=req.url.startsWith('/labels/');
    res.setHeader('content-type',labels?'application/json':'text/html;charset=utf-8');
    res.end(labels?catalogs[lang]:render(lang));
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const profile=await fs.mkdtemp(join(tmpdir(),'hauau-deleted-admin-'));
  t.after(()=>fs.rm(profile,{recursive:true,force:true}));
  for(const [language,width] of [['de',1120],['ar',340]]){
    const result=await promisify(execFile)(chrome,['--headless','--disable-background-networking','--no-first-run',
      '--disable-gpu','--window-size='+width+',810','--user-data-dir='+profile,'--virtual-time-budget=4000',
      '--dump-dom','http://127.0.0.1:'+server.address().port+'/'+language],{timeout:30000});
    assert.equal(result.stdout.match(/<output id="result">([^<]*)<\/output>/)?.[1],'OK',language);
  }
});
