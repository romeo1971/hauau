const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const admin=require('firebase-admin');
const {bookMediaSale}=require('../lib/marketWallet');
const {connectTransferRef,processConnectSale}=require('../lib/mediaConnectSettlement');
const {reconcileSaleEvent}=require('../lib/mediaSettlementAdjustments');
const {settleCampaignCart}=require('../lib/campaignCart');
assert.match(process.env.FIRESTORE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
admin.initializeApp({projectId:'demo-hauau-transfer-tests'});
const db=admin.firestore();
after(()=>admin.app().delete());

function fakeTransfers(){
  const transfers=new Map(),reversals=new Map(),owners=new Map();
  const stripe={accounts:{retrieve:async id=>({id,type:'express',metadata:{userId:owners.get(id)}})},transfers:{
    list:async({transfer_group})=>({data:[...transfers.values()].filter(t=>t.transfer_group===transfer_group)}),
    create:async(input,{idempotencyKey})=>{
      if(!transfers.has(idempotencyKey))transfers.set(idempotencyKey,{...input,id:'tr_'+transfers.size});
      return transfers.get(idempotencyKey);
    },
    createReversal:async(id,input,{idempotencyKey})=>{
      if(!reversals.has(idempotencyKey))reversals.set(idempotencyKey,{...input,transfer:id,id:'trr_'+reversals.size,currency:'eur'});
      return reversals.get(idempotencyKey);
    },
    listReversals:async function*(id){for(const r of reversals.values())if(r.transfer===id)yield r;},
  }};
  return {stripe,transfers,reversals,owners};
}
async function setup(){
  const seller=db.collection('users').doc(),destination='acct_'+seller.id,charge='ch_'+seller.id;
  await seller.set({stripeConnectAccountId:destination,walletVersion:2,credits:409,redeemableCredits:9});
  const book=(id,extra={})=>db.runTransaction(async tx=>bookMediaSale(tx,await tx.get(seller),{id,buyerId:'buyer',avatarId:'artist',
    mediaId:'image',mediaName:'Art',gross:1000,stripeFee:43,method:'stripe',balanceTransaction:'balance',chargeId:charge,
    destination,chargeCurrency:'eur',...extra}));
  const job=connectTransferRef(seller.id,'sale'),sale=seller.collection('sales').doc('sale');
  const f=fakeTransfers();f.owners.set(destination,seller.id);
  return {...f,seller,sale,job,book,charge,destination};
}
for(const point of ['before transfer','during recipient check','after transfer','legacy uncertain dispatch'])
test('Connect refund protects the first transfer: '+point,async()=>{
  const {book,job,charge,stripe,transfers,reversals}=await setup();
  await book('sale');
  const pump=()=>processConnectSale(job,stripe,false);
  const refund={id:'re_'+job.id,object:'refund',charge,status:'succeeded',
    balance_transaction:{id:'txn_'+job.id,amount:-1000,fee:0,currency:'eur',type:'refund'}};
  stripe.refunds={retrieve:async()=>refund};
  const repay=()=>reconcileSaleEvent({type:'refund.updated',data:{object:refund}},stripe);
  const account=stripe.accounts.retrieve,send=stripe.transfers.create;
  let calls=0;
  stripe.transfers.create=async(...args)=>{
    calls++;
    const result=await send(...args);
    if(point==='after transfer'&&calls===1)throw Error('lost response');
    return result;
  };
  stripe.accounts.retrieve=async id=>{
    if(point==='during recipient check')await repay();
    else if(point!=='after transfer')throw Error('recipient temporarily unavailable');
    return account(id);
  };
  await pump();
  stripe.accounts.retrieve=account;
  if(point==='legacy uncertain dispatch')await job.update({'operation.dispatched':true});
  if(point!=='during recipient check')await repay();
  assert.ok((await job.get()).get('targetNet')<=0);
  await pump();await pump();
  const sent=point==='after transfer'?1:0;
  assert.equal(calls,sent);
  assert.equal(transfers.size,sent);
  assert.equal(reversals.size,sent);
  assert.equal((await job.get()).get('transferredCents'),0);
  if(point!=='legacy uncertain dispatch')assert.equal((await job.get()).get('operation'),undefined);
  else assert.equal((await job.get()).get('manualReview'),true);
});

test('Connect refund protects against an unbound historical FX retry',async()=>{
  const {book,job,stripe,transfers}=await setup();
  await book('sale',{chargeCurrency:'usd'});
  await job.update({sequence:1,operation:{amount:857,sequence:1,kind:'sale',dispatched:true,startedAt:Date.now()}});
  await processConnectSale(job,stripe,false);
  assert.equal(transfers.size,0);
  assert.equal((await job.get()).get('manualReview'),true);
});

test('Connect refund protects a foreign transfer with identical group, amount and destination',async()=>{
  const {book,job,stripe,transfers,reversals}=await setup();
  await book('sale');
  const send=stripe.transfers.create;
  stripe.transfers.create=async(input,opts)=>{
    await send({...input,source_transaction:'ch_unrelated'},opts);
    throw Error('uncertain response');
  };
  await processConnectSale(job,stripe,false);
  await job.update({targetNet:0});
  await processConnectSale(job,stripe,false);
  assert.equal(transfers.size,1);
  assert.equal(reversals.size,0);
  assert.equal((await job.get()).get('manualReview'),true);
});

test('Connect posting recovers a lost transfer and reversal, follows dispute movements and leaves spendable credits intact',async()=>{
  const {seller,book,sale,job,charge,stripe,transfers,reversals}=await setup();
  await book('sale');
  const pump=()=>processConnectSale(job,stripe,false);
  const issue=stripe.transfers.create;
  stripe.transfers.create=async(...args)=>{await issue(...args);throw Error('response lost');};
  await pump();assert.equal(transfers.size,1);assert.equal((await job.get()).get('transferredCents'),0);
  await job.update({'operation.startedAt':Date.now()-25*3600000});
  stripe.transfers.create=issue;
  await Promise.all([pump(),pump()]);
  assert.equal((await sale.get()).get('transferredCents'),857);
  assert.equal([...transfers.values()][0].source_transaction,charge);
  const breakdown=[...transfers.values()][0].metadata;
  assert.deepEqual([breakdown.gross_eur_cents,breakdown.platform_fee_eur_cents,breakdown.stripe_fee_eur_cents,
    breakdown.license_reserve_eur_cents,breakdown.original_seller_net_eur_cents,breakdown.movement_eur_cents,breakdown.movement_type],
    ['1000','100','43','0','857','857','sale']);
  const movement=(id,amount,fee)=>({id,amount,fee,currency:'eur',type:'adjustment',source:'stripe'});
  const refund={id:'re',object:'refund',charge,status:'succeeded',balance_transaction:movement('partial',-200,1)};
  const dispute={id:'du',object:'dispute',charge,balance_transactions:[movement('open',-800,1500)]};
  stripe.refunds={retrieve:async()=>refund};stripe.disputes={retrieve:async()=>dispute};
  const apply=obj=>reconcileSaleEvent({type:obj.object+'.updated',data:{object:obj}},stripe);
  await Promise.all([apply(refund),apply(refund)]);
  const reverse=stripe.transfers.createReversal;
  stripe.transfers.createReversal=async(...args)=>{await reverse(...args);throw Error('lost reversal response');};
  await pump();await job.update({'operation.startedAt':Date.now()-25*3600000});
  stripe.transfers.createReversal=reverse;await pump();await pump();
  assert.equal(reversals.size,1);assert.equal((await sale.get()).get('transferredCents'),676);
  await apply(dispute);await pump();
  let state=(await sale.get()).data();
  assert.deepEqual([state.netCents,state.transferredCents,state.uncoveredCents,state.transferStatus],[-1544,0,1544,'uncovered']);
  dispute.balance_transactions.push(movement('won',800,-1500));
  await apply(dispute);await apply(dispute);await pump();await pump();
  state=(await sale.get()).data();
  assert.deepEqual([state.netCents,state.transferredCents,state.uncoveredCents,state.transferStatus],[676,676,0,'adjusted']);
  assert.equal(transfers.size,2);assert.equal(reversals.size,2);
  assert.equal([...transfers.values()][1].source_transaction,undefined);
  assert.deepEqual([[...transfers.values()][1].metadata.original_seller_net_eur_cents,[...transfers.values()][1].metadata.movement_eur_cents,
    [...transfers.values()][1].metadata.movement_type],['857','676','adjustment']);
  const profile=(await seller.get()).data();assert.equal(profile.credits,409);assert.equal(profile.redeemableCredits,9);
});

test('checkout recipient and Stripe mode are fixed, failed transfers stay open, and previous wallet sales do not enqueue',async()=>{
  const {book,seller,sale,job,destination,stripe,transfers}=await setup();
  await book('sale',{chargeCurrency:'usd',exchangeRate:0.91});
  await seller.update({stripeConnectAccountId:'acct_different'});
  await processConnectSale(job,stripe,false);
  assert.equal(transfers.size,0);assert.equal((await sale.get()).get('transferStatus'),'pending');
  await seller.update({stripeConnectAccountId:destination});
  const issue=stripe.transfers.create;
  stripe.transfers.create=async()=>{throw Object.assign(Error('no funds'),{code:'balance_insufficient'});};
  await processConnectSale(job,stripe,false);assert.equal((await job.get()).get('operation'),undefined);
  stripe.transfers.create=issue;await processConnectSale(job,stripe,false);
  assert.equal(transfers.size,1);assert.equal([...transfers.values()][0].source_transaction,undefined);
  await book('legacy',{destination:undefined,chargeId:'legacy_'+seller.id});
  assert.equal((await connectTransferRef(seller.id,'legacy').get()).exists,false);
  assert.equal((await seller.get()).get('redeemableCredits'),866);
  await book('mode',{chargeId:'ch_mode_'+seller.id});
  const mode=connectTransferRef(seller.id,'mode');await processConnectSale(mode,stripe,true);
  assert.equal(transfers.size,1);assert.equal((await mode.get()).get('manualReview'),true);
});

test('a pending historical sale follows only its original, still authorized merchant after migration',async()=>{
  const {seller,book,job,destination,stripe,transfers}=await setup();
  await book('sale');
  await seller.update({stripeConnectAccountId:'acct_new_'+seller.id});
  const binding=db.collection('stripeSellerBindings').doc(destination);
  await binding.set({uid:seller.id,status:'disconnected'});
  await processConnectSale(job,stripe,false);
  assert.equal(transfers.size,0);
  await binding.update({status:'superseded'});
  await processConnectSale(job,stripe,false);await processConnectSale(job,stripe,false);
  assert.equal(transfers.size,1);assert.equal([...transfers.values()][0].destination,destination);
});

test('one multi-seller card charge routes one bundle and one single to their original merchants and reconciles every cent',async t=>{
  const {stripe,owners,transfers,reversals}=fakeTransfers();
  const accounts=[db.collection('users').doc(),db.collection('users').doc()];
  const order=db.collection('campaignMediaOrders').doc(require('node:crypto').randomBytes(32).toString('hex'));
  const charge='ch_'+order.id;
  const lines=accounts.map((seller,i)=>{
    const issuer='acct_'+seller.id;owners.set(issuer,seller.id);
    return {key:'key'+i,sellerId:seller.id,issuer,unit:[199,301][i],cents:[199,301][i],currency:'eur',avatarId:'avatar'+i,
      mediaId:'item'+i,mediaName:'Media',mediaType:'image',documentId:'file'+i,...(i===0&&{bundle:{id:'album',title:'Collection',index:0,revision:1,inputIndex:0}})};
  });
  await Promise.all(accounts.map(s=>s.set({stripeConnectAccountId:'acct_'+s.id,walletVersion:2,credits:111,redeemableCredits:0})));
  await order.set({uid:null,lines:[lines[0],{...lines[0],key:'bonus',mediaId:'bonus',unit:0,cents:0,bundle:{...lines[0].bundle,index:1}},lines[1]],
    state:'open',method:'stripe',campaign:null,currency:'eur',musicRightsChecked:true,connectSettlementVersion:1,total:500,minimumFeeCents:7,base:'https://example.invalid'});
  const sess={id:'cs_'+order.id,livemode:false,status:'complete',payment_status:'paid',payment_intent:'pi_'+order.id,
    amount_total:500,currency:'eur',customer_details:{email:'demo@example.invalid'},metadata:{type:'campaign_cart',orderKey:order.id}};
  t.mock.method(admin.auth(),'getUserByEmail',async()=>{throw Object.assign(Error('guest'),{code:'auth/user-not-found'});});
  stripe.paymentIntents={retrieve:async()=>({latest_charge:{id:charge,amount:500,paid:true,currency:'eur',created:Math.floor(Date.now()/1000),
    balance_transaction:{id:'bt_'+order.id,amount:500,currency:'eur',fee:37}}})};
  await settleCampaignCart(sess,stripe,false);await settleCampaignCart(sess,stripe,false);
  const sales=await Promise.all(accounts.map(async s=>(await s.collection('sales').get()).docs[0]));
  assert.deepEqual(sales.map(s=>s.get('mediaName')),['Collection','Media']);
  const jobs=sales.map((s,i)=>connectTransferRef(accounts[i].id,s.id));
  const pump=()=>Promise.all(jobs.map(j=>processConnectSale(j,stripe,false)));
  await pump();assert.equal(transfers.size,2);
  assert.deepEqual(sales.map(s=>[s.get('grossCents'),s.get('platformFeeCents'),s.get('stripeFeeCents')]),[[199,20,15],[301,30,22]]);
  const apply=async(i,amount)=>{
    const refund={id:'refund'+i,object:'refund',charge,status:'succeeded',
      balance_transaction:{id:'bt_refund'+i,amount,fee:0,currency:'eur',type:'refund'}};
    stripe.refunds={retrieve:async()=>refund};const event={type:'refund.updated',data:{object:refund}};
    await reconcileSaleEvent(event,stripe);await reconcileSaleEvent(event,stripe);
  };
  await apply(1,-1);await apply(2,-499);await pump();
  assert.equal(reversals.size,2);assert.deepEqual((await db.getAll(...sales.map(s=>s.ref))).map(s=>s.get('netCents')),[-15,-22]);
  assert.deepEqual((await db.getAll(...accounts)).map(a=>a.get('credits')),[111,111]);
});
