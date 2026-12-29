const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const http=require('node:http');

test('admin desk opens ordinary onboarding, activates the selected avatar and gates publication on review',async t=>{
  const chrome=process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const root=join(__dirname,'../..'),web=join(root,'web');
  const [page,module,client,catalog]=await Promise.all([fs.readFile(join(web,'kampagnen-admin.html'),'utf8'),
    fs.readFile(join(web,'campaign-ghost.js'),'utf8'),fs.readFile(join(web,'promotion-client.js'),'utf8'),fs.readFile(join(root,'assets/lang/de.json'),'utf8')]);
  const start=client.indexOf('export const el='),end=client.indexOf('export async function campaignReport');
  assert.ok(start>=0&&end>start);
  const transport=client.slice(start,end)+`
    const row={id:'abc',title:'Privat',artist:'Artist',state:'submitted',points:4,releaseAt:Date.now()+10000};
    export const record={avatarId:null,avatars:[],rows:[row]};
    export async function invoke(name,d){
      if(name!=='ghostLabelAction')throw Error(name);
      if(d.action==='desk')return record;
      if(d.action==='activate')record.avatarId=d.avatarId;
      if(d.action==='review')return {url:'/neutral',previewUrl:'/preview',version:'v1'};
      if(d.action==='publish'&&d.reviewed&&d.version==='v1')row.state='active';
      return {};
    }`;
  const section=page.match(/<section id="ghost"[\s\S]*?<\/section>/)[0];
  const fixture='<!doctype html><meta charset="utf-8">'+section+'<p id="status"></p><output id="result"></output><script type="module">'+`
    import {ghostManagement} from './campaign-ghost.js';import {record} from './promotion-client.js';
    const labels=await(await fetch('/de')).json(),user={uid:'owner',metadata:{lastSignInTime:'Sat, 05 Dec 2026 00:00:00 GMT'},auth:{app:{options:{projectId:'demo-hauau'}}}};
    const desk=ghostManagement(labels,()=>user),action=(selector,label)=>Array.from(document.querySelectorAll(selector)).find(x=>x.textContent.includes(label));
    const tick=()=>new Promise(r=>setTimeout(r,0)),ok=value=>{if(!value)throw Error('Unexpected admin view');};
    try{
      document.querySelector('#ghost').hidden=false;await desk();
      const create=action('a',labels['avatars.emptyCta']);ok(create.hash==='#/home');
      create.addEventListener('click',e=>e.preventDefault());create.click();
      const key='hauau.userView.demo-hauau.owner.'+Date.parse(user.metadata.lastSignInTime)/1000;ok(sessionStorage.getItem(key)==='create');
      record.avatars=[{id:'same-avatar',name:'My avatar',live:true}];await desk();
      ok(!action('a',labels['avatars.emptyCta']));action('button',labels['ghost.activate']).click();await tick();
      ok(record.avatarId==='same-avatar');ok(action('a',labels['profile.manage']).hash.includes('avatarId=same-avatar'));
      const view=action('a',labels['ghost.userView']);view.addEventListener('click',e=>e.preventDefault());view.click();ok(sessionStorage.getItem(key)==='1');
      ok(action('article p',labels['offer.open']));
      action('button',labels['campaignAdmin.files.preview']).click();await tick();
      ok(action('article p',labels['campaignAdmin.previewReady']));
      ok(document.querySelector('a[href="/neutral"]')&&document.querySelector('a[href="/preview"]'));
      const publish=action('button',labels['creatorLanding.publish']);ok(publish.disabled);
      document.querySelector('[type=checkbox]').click();ok(!publish.disabled);publish.click();await tick();
      ok(record.rows[0].state==='active');document.querySelector('output').textContent='GHOST-OK';
    }catch(e){document.querySelector('output').textContent=e.message;}
  `+'</script>';
  const server=http.createServer((req,res)=>{
    const assets={'/':['text/html',fixture],'/campaign-ghost.js':['text/javascript',module],'/promotion-client.js':['text/javascript',transport],'/de':['application/json',catalog]};
    const item=assets[req.url];if(!item){res.writeHead(404);return res.end();}
    res.setHeader('Content-Type',item[0]+';charset=UTF-8');res.end(item[1]);
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const profile=await fs.mkdtemp(join(tmpdir(),'hauau-ghost-browser-'));
  t.after(()=>fs.rm(profile,{recursive:true,force:true}));
  const result=await promisify(execFile)(chrome,['--headless','--disable-background-networking','--no-first-run','--disable-gpu',
    '--user-data-dir='+profile,'--virtual-time-budget=3000','--dump-dom','http://127.0.0.1:'+server.address().port],{timeout:30000});
  assert.match(result.stdout,/<output id="result">GHOST-OK<\/output>/);
});

