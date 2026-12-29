// Isolate the dev-only endpoint. No SDK, real credentials or network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const ts = require('typescript');

test('Gravity sees an identical fixture for different visitors and receives no browser tracking callbacks', async () => {
  const source = fs.readFileSync(require.resolve('../src/gravityChatAd.ts'), 'utf8');
  const code = ts.transpileModule(source, {compilerOptions:{
    module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2020,
  }}).outputText;
  const calls = [], reservations = new Map(), api = {};
  const text = 'private text';
  const digest = crypto.createHash('sha256').update(text).digest('hex');
  const ref = path => ({path,collection:name=>ref(path+'/'+name),doc:id=>ref(path+'/'+id)});
  const row = value => ({exists:!!value, get:key=>value?.[key],createTime:{toMillis:Date.now}});
  const firestore = Object.assign(()=>({
    collection:ref,
    runTransaction:run=>run({
      getAll:async(_turn,_message,ad)=>[row({state:'done',digest}),row({content:text}),row(reservations.get(ad.path))],
      create:(r,value)=>reservations.set(r.path,value),
      update:(r,value)=>reservations.set(r.path,{...reservations.get(r.path),...value}),
    }),
  }),{FieldValue:{serverTimestamp:()=>11}});
  let project='hauau-prod';
  const deps={
    'firebase-admin':{firestore},
    'node:crypto':crypto,
    'firebase-functions/v2/https':{onRequest:(_,handler)=>handler},
    './config':{activeProjectId:()=>project},
    './avatarHttpAccess':{authorizeAvatar:async req=>({uid:req.body.userId})},
    '@gravity-ai/api':{Gravity:class {
      constructor(options){assert.equal(options.production,false);}
      async getAds(...args){
        calls.push(JSON.parse(JSON.stringify(args)));
        const clickUrl='https://tracking.invalid/click?visitor=123';
        return {status:200,ads:[{title:'Headline',clickUrl,impUrl:'https://tracking.invalid/view',
          url:calls.length===1?'https://shop.invalid/product?visitor=123#tracking':clickUrl}]};
      }
    }},
  };
  vm.runInNewContext(code,{exports:api,require:id=>deps[id],URL,process:{env:{GRAVITY_API_KEY:'fixture'}}});
  async function send(userId,action='reserve') {
    let response;
    await api.gravityChatAd({
      method:'POST',socket:{remoteAddress:'private-'+userId},get:()=>userId+'-agent',
      body:{userId,avatarId:'avatar-'+userId,turnId:'unique_turn_for_'+userId,locale:userId,timezone:userId,action},
    },{set(){},sendStatus:value=>{response=value;},json:value=>{response=value;}});
    return response;
  }
  assert.equal(await send('one'),404);
  project='hauau-dev';
  const first=await send('one');
  assert.equal(first.creative.destination,'https://shop.invalid/product');
  assert.equal(JSON.stringify(first).includes('tracking'),false);
  assert.equal(await send('one','displayed'),204);
  assert.equal(await send('one','displayed'),204);
  assert.equal([...reservations.values()][0].displayedAt,11);
  assert.equal(await send('one'),204);
  const second=await send('two');
  assert.equal(second.creative.headline,'Headline');
  assert.equal(second.creative.destination,undefined);
  assert.equal(JSON.stringify(second).includes('tracking'),false);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0],calls[1]);
  assert.equal(calls[0][0].ip,'192.0.2.1');
  assert.equal(JSON.stringify(calls).includes(text),false);
});
