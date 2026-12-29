// Exercise the service with local doubles only. Never load the import CLI or Firebase app.
const test=require('node:test');
const assert=require('node:assert/strict');
const ts=require('typescript');
const vm=require('node:vm');
const fs=require('node:fs');

test('only a complete persona set replaces legacy and shortened texts, even during cleanup failure',async()=>{
  const serviceSource=fs.readFileSync(require.resolve('../src/pinecone_service.ts'),'utf8');
  const js=ts.transpileModule(serviceSource,{compilerOptions:{
    target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,
  }}).outputText;
  const api={};
  vm.runInNewContext(js,{exports:api,process:{env:{}},require:id=>id==='node:crypto'?require(id):{}});
  const service=Object.create(api.PineconeService.prototype);
  const state={};
  const marker={get:async()=>({get:key=>state[key]})};
  marker.firestore={runTransaction:async run=>run({
    get:()=>marker.get(),
    set:(_,value)=>Object.assign(state,value),
    update:(_,value)=>Object.assign(state,value),
  })};
  const tags=['scope:global_base'];
  const hits=[{id:'legacy.txt#0',metadata:{userId:'global',description:'legacy',tags}},
    {id:'other',metadata:{description:'other'}}];
  let outage=false, cleanup=false, embeddings=0;
  service.personaMarker=()=>marker;
  service.ensureIndexExists=async()=>{};
  service.generateTextEmbeddings=async texts=>{embeddings+=texts.length;return texts.map(()=>[1,2]);};
  const target={
    query:async()=>({matches:hits}), // simulate old hits until eventual deletion
    upsert:async rows=>{
      hits.push(...rows);
      if(outage)throw Error('interrupted');
    },
    deleteMany:async filter=>{
      assert.equal(filter.$and[0].userId.$eq,'global');
      assert.equal(filter.$and[1].tags.$in[0],'scope:global_base');
      assert.equal(filter.$and[2].$or[1].personaRevision.$ne,state.active);
      if(cleanup)throw Error('cleanup');
    },
  };
  service.pinecone={index:()=>({namespace:id=>{assert.equal(id,'global');return target;}})};
  const documents=async()=>Array.from(await service.queryNamespace('example','global',[1,2],6),row=>row.metadata.description);
  const item=(documentId,content)=>({documentId,content,tags});
  const first=[item('one.txt#0','one'),item('one.txt#1','tail'),item('two.txt#0','removed')];
  assert.deepEqual(await documents(),['legacy','other']);
  await service.replacePersonas(first,300);
  assert.deepEqual(await documents(),['other','one','tail','removed']);
  const next=[item('one.txt#0','shorter')];
  outage=true;
  await assert.rejects(service.replacePersonas(next,300),/interrupted/);
  assert.deepEqual(await documents(),['other','one','tail','removed']);
  // Upsert replaces the same immutable vector ID on a retry.
  hits.pop();
  outage=false;
  cleanup=true;
  await assert.rejects(service.replacePersonas(next,300),/cleanup/);
  assert.deepEqual(await documents(),['other','shorter']);
  cleanup=false;
  await service.replacePersonas(next,300);
  assert.equal(embeddings,5);
  await service.replacePersonas([],300);
  assert.deepEqual(await documents(),['other']);
});
