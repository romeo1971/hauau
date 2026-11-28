const {test}=require('node:test');
const assert=require('node:assert/strict');
const {provisionMetaCampaign}=require('../lib/metaCampaignProvision');
const {RejectedAdWrite}=require('../lib/adProvisionTypes');

const connection={accountId:'1',token:'mock-access',pageId:'2',instagramId:'3',countries:['DE'],beneficiary:'Test Media',payor:'Test Media'};
function fixture(t,placement){
  const owner='act_1',rows=new Map(),calls=[];
  const plan={key:'demo/offer/selection',placement,title:'Konzert',message:'Zum Medienangebot',
    landingUrl:'https://example.invalid/promotion.html?campaign=abc',start:Date.now()+3600000,end:Date.now()+7*86400000,
    budgetCents:25000,assets:['A','B'].map(k=>({key:k,owner:'Band '+k,title:'Song '+k,video:Buffer.from(k),cover:Buffer.from(k)}))};
  let sequence=10,lost='',notReady=false,reject='';
  const result=(data,status=200)=>new Response(JSON.stringify(data),{status});
  t.mock.method(global,'fetch',async(url,options)=>{
    assert.equal(url.origin,'https://graph.facebook.com');assert.equal(options.headers.Authorization,'Bearer '+connection.token);
    const [id,edge]=url.pathname.slice('/v27.0/'.length).split('/');
    if(options.method==='GET'){
      if(id===owner&&!edge)return result({id:owner,account_status:1,currency:'EUR'});
      if(!edge){const row=rows.get(id);return result(row?.edge==='advideos'?{...row,status:{video_status:notReady?'processing':'ready'}}:row);}
      const group=[...rows.values()].filter(row=>row.edge===edge&&(id===owner||id===row.campaign_id||id===row.adset_id));
      return result({data:group});
    }
    assert.equal(id,owner);calls.push(edge);
    if(edge===reject)return result({error:{code:100,is_transient:false}},400);
    const body=Object.fromEntries(options.body.entries()), next=String(++sequence);
    const row={...body,id:next,edge};
    switch(edge){
      case 'campaigns':
        assert.equal(body.status,'PAUSED');assert.equal(Number(body.lifetime_budget),plan.budgetCents);
        row.account_id='1';break;
      case 'adsets':
        assert.equal(rows.get(body.campaign_id).status,'PAUSED');
        assert.equal(body.status,'ACTIVE');row.configured_status=body.status;row.targeting=JSON.parse(body.targeting);
        assert.deepEqual(row.targeting.geo_locations.countries,['DE']);
        assert.deepEqual(row.targeting.publisher_platforms,placement?[placement]:['facebook','instagram']);
        assert.equal(body.lifetime_budget,undefined);break;
      case 'advideos':
        assert.ok(body.source.size>0);break;
      case 'adimages':
        row.name=body.filename.name;row.hash='f'.repeat(31)+(sequence%10);break;
      case 'adcreatives':
        row.object_story_spec=JSON.parse(body.object_story_spec);break;
      case 'ads':
        row.creative={id:JSON.parse(body.creative).creative_id};
        row.campaign_id=rows.get(body.adset_id).campaign_id;row.configured_status=body.status;
        assert.equal(rows.get(row.campaign_id).status,'PAUSED');
        assert.equal(body.status,'ACTIVE');break;
      default:throw Error('Unexpected '+edge);
    }
    rows.set(next,row);
    if(lost===edge){lost='';throw new TypeError('Timed out after acceptance');}
    return result(edge==='adimages'?{images:{[row.name]:{hash:row.hash}}}:{id:next});
  });
  const journal=new Map();
  const step=async(key,find,create)=>{
    if(journal.has(key))return journal.get(key);
    const found=await find(),id=found||await create();
    journal.set(key,id);return id;
  };
  return {plan,rows,calls,journal,run:()=>provisionMetaCampaign(plan,connection,step),
    lose:key=>lost=key,encoding:b=>notReady=b,reject:key=>reject=key};
}

test('Meta recovers an accepted campaign and creates two ads beneath one bounded, paused parent',async t=>{
  const f=fixture(t);f.lose('campaigns');
  await assert.rejects(f.run(),TypeError);
  f.encoding(true);await assert.rejects(f.run(),/verarbeitet/);
  assert.equal(f.calls.filter(x=>x==='advideos').length,2,'both videos submitted before polling');
  f.encoding(false);f.lose('ads');await assert.rejects(f.run(),TypeError);
  const id=await f.run();const calls=f.calls.length;
  assert.equal(await f.run(),id);assert.equal(f.calls.length,calls);
  assert.equal(f.calls.filter(x=>x==='campaigns').length,1);
  assert.equal(f.calls.filter(x=>x==='adsets').length,1);
  assert.equal(f.calls.filter(x=>x==='ads').length,2);
  const set=[...f.rows.values()].find(r=>r.edge==='adsets');
  assert.equal(Date.parse(set.start_time),Math.ceil(f.plan.start/1000)*1000);
  assert.equal(Date.parse(set.end_time),Math.floor(f.plan.end/1000)*1000);
  const creatives=[...f.rows.values()].filter(r=>r.edge==='adcreatives');
  assert.ok(creatives.every(r=>r.object_story_spec.video_data.call_to_action.value.link===f.plan.landingUrl));
  f.rows.get(id).lifetime_budget='99999';await assert.rejects(f.run(),/Laufzeitbudget/);
  assert.equal(f.calls.length,calls);
});
test('Meta records explicit parameter rejection separately from an ambiguous lost POST',async t=>{
  const f=fixture(t);f.reject('campaigns');await assert.rejects(f.run(),RejectedAdWrite);
  assert.equal(f.rows.size,0);
});

for(const placement of ['facebook','instagram']){
  test('Meta verifies a separate lifetime budget and exclusive '+placement+' feed',async t=>{
    const f=fixture(t,placement);
    f.plan.budgetCents=placement==='facebook'?19001:30999;
    const id=await f.run();
    const group=[...f.rows.values()].find(r=>r.edge==='adsets');
    assert.equal(Number(f.rows.get(id).lifetime_budget),f.plan.budgetCents);
    assert.deepEqual(group.targeting.facebook_positions,placement==='facebook'?['feed']:undefined);
    assert.deepEqual(group.targeting.instagram_positions,placement==='instagram'?['stream']:undefined);
    group.targeting.publisher_platforms=['facebook','instagram'];
    await assert.rejects(f.run(),/Anzeigengruppe/);
  });
}
