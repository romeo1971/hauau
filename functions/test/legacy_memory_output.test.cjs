const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

test('legacy memory artifact terminates on overlaps and completes each provider batch',async()=>{
  const vectors=[], batches=[];
  const fetch=async (url,options)=>{
    if (url.startsWith('https://api.pinecone.io/')) return {ok:true,json:async()=>({host:'local.invalid'})};
    const body=JSON.parse(options.body);
    if (url==='https://api.mistral.ai/v1/embeddings') {
      batches.push(body.input.length);
      assert.equal(body.model,'fixture-model');
      return {ok:true,json:async()=>({data:body.input.map(()=>({embedding:[1,2]}))})};
    }
    assert.equal(url,'https://local.invalid/vectors/upsert');
    vectors.push(...body.vectors);
    return {ok:true};
  };
  const source=fs.readFileSync(require.resolve('../../functions_memory/lib/memoryApi.js'),'utf8');
  const sandbox=vm.createContext({exports:{},process:{env:{PINECONE_API_KEY:'synthetic',
    MISTRAL_API_KEY:'synthetic',MISTRAL_EMBED_MODEL:'fixture-model',EMB_DIM:'2'}},
    require:name=>{
      if(name==='firebase-functions/v2/https') return {onRequest:(_,handler)=>handler};
      if(name==='node-fetch') return fetch;
      throw Error('unexpected dependency');
    }});
  vm.runInContext(source,sandbox);
  const run=async(body)=>{
    sandbox.req={method:'POST',body:{user_id:'u',avatar_id:'a',...body}};
    sandbox.res={status(code){this.code=code;return this;},json(data){this.data=data;}};
    await vm.runInContext('exports.avatarMemoryInsertV2(req,res)',sandbox,{timeout:1000});
    return sandbox.res;
  };
  for(const overlap of [900,-1,1.1,'100']) {
    assert.equal((await run({full_text:'one',overlap})).code,400);
  }
  assert.equal((await run({full_text:'short'})).code,200);
  assert.deepEqual(batches,[1]);
  batches.length=vectors.length=0;
  const full_text='🙂'.repeat(36001);
  const result=await run({full_text});
  assert.equal(result.code,200);
  assert.equal(result.data.model,'fixture-model');
  assert.equal(result.data.inserted,11);
  assert.deepEqual(batches,[10,1]);
  assert.equal(vectors.map((v,i)=>v.metadata.text.slice(i?800:0)).join(''),full_text);
});
