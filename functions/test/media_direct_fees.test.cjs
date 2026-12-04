const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const admin=require('firebase-admin');
const {reserveDirectFees,consumeDirectFees,releaseDirectFees,settleDirectFees,roundedSaleFees,registerDirectFeeBasket,allocateCreditCartFees}=require('../lib/mediaDirectFees');
const {parseMediaRates,fxFeeBasis}=require('../lib/mediaReferenceRates');
const {basketGroupFees,initialBasketProgress}=require('../lib/mediaBasketAmounts');
const {settleMusicLicenseLine}=require('../lib/mediaMusicLicense');
const {bookMediaSale}=require('../lib/marketWallet');
const {reconcileSaleEvent}=require('../lib/mediaSettlementAdjustments');
const {localMediaStripe,seedLocalReferenceRates}=require('./localMediaStripe.cjs');
assert.match(process.env.FIRESTORE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
admin.initializeApp({projectId:'demo-hauau-direct-fees'});
const db=admin.firestore();
after(()=>admin.app().delete());
const key=()=>randomBytes(32).toString('hex');
function music(seller,account,amount,id){
  return {schema:'gema-single-v1',tariff:'VR-OD7',sellerId:seller.id,taxAccount:account,territory:'DE',taxCode:'txcd_12345678',
    validFrom:'2000-01-01',validUntil:'2099-12-31',declarationId:'declaration-'+id,sourceVersion:'v-'+id,grossCents:amount,
    minimumMicros:91000,rateBps:1025};
}
async function open(quote,stripe){
  const session=await stripe.adapter.checkout.sessions.create({metadata:{type:'media_purchase',orderKey:quote.orderKey},
    payment_intent_data:{application_fee_amount:quote.applicationFeeAmount},line_items:quote.lines.map(l=>({quantity:1,price_data:{currency:quote.currency,unit_amount:l.amountMinor}}))},
    {idempotencyKey:quote.orderKey,stripeAccount:quote.account});
  const paid=stripe.pay(session.id);
  const payment=await stripe.adapter.paymentIntents.retrieve(paid.payment_intent,{}, {stripeAccount:quote.account});
  return {paid,charge:payment.latest_charge,balance:payment.latest_charge.balance_transaction};
}

test('one-position baskets round each fee independently; concurrent distinct baskets and cancellations remain independent',async()=>{
  assert.deepEqual(roundedSaleFees(144,124025),{commissionCents:15,licenseCents:13,commissionExactMicros:144000,licenseLiabilityMicros:124025,
    commissionRoundingMicros:6000,licenseRoundingMicros:5975,roundingRevenueMicros:11975});
  assert.equal(roundedSaleFees(40).commissionCents,7);
  const identical=basketGroupFees(initialBasketProgress(),'eur',[{id:'A',amountMinor:144},{id:'B',amountMinor:144}],[124025,124025]);
  assert.deepEqual([identical.commissionMinor,identical.licenseMinor,identical.next.royaltyMicros],[29,25,248050]);
  assert.deepEqual([identical.commission,identical.license],[[15,14],[13,12]]);
  const seller=db.collection('users').doc(),account='acct_'+seller.id;
  const orders=await Promise.all(Array.from({length:6},()=>db.runTransaction(tx=>reserveDirectFees(tx,{orderKey:key(),sellerId:seller.id,account,
    currency:'eur',lines:[{id:'one',amountMinor:144,musicLicense:music(seller,account,144,'one')}]}))));
  assert.deepEqual(orders.map(o=>o.applicationFeeAmount),[30,30,30,30,30,30]);
  await Promise.all([0,1,1].map(i=>db.runTransaction(tx=>releaseDirectFees(tx,orders[i].orderKey))));
  assert.equal((await db.doc('mediaDirectFeeReservations/'+orders[1].orderKey).get()).get('state'),'released');
});

test('two licensed line items retain precise tax and royalties, settle one real application-fee correction, and adjust refunds on the issuing account',async()=>{
  const stripe=localMediaStripe(),seller=db.collection('users').doc(),account='acct_'+seller.id;
  await seller.set({walletVersion:2,credits:600,redeemableCredits:0});
  const inputs=[144,101].map((amountMinor,i)=>({id:String(i),amountMinor,musicLicense:music(seller,account,amountMinor,String(i))}));
  const quote=await db.runTransaction(tx=>reserveDirectFees(tx,{orderKey:key(),sellerId:seller.id,account,currency:'eur',lines:inputs}));
  assert.equal(quote.applicationFeeAmount,51);
  const {paid,charge,balance}=await open(quote,stripe);
  Object.assign(paid,{customer_details:{address:{country:'DE'}},automatic_tax:{enabled:true,status:'complete',liability:{type:'self'}},
    total_details:{amount_tax:39,amount_discount:0,amount_shipping:0}});
  const lines=inputs.map((l,i)=>({id:'li_'+i,quantity:1,amount_discount:0,currency:'eur',amount_total:l.amountMinor,amount_tax:[23,16][i],
    price:{tax_behavior:'inclusive',unit_amount:l.amountMinor,product:{tax_code:'txcd_12345678'}}}));
  const evidence=Object.fromEntries(inputs.map((l,i)=>[l.id,settleMusicLicenseLine(l.musicLicense,paid,lines[i],paid.created*1000,account)]));
  assert.equal(evidence[0].royaltyMicros,124025);assert.equal(evidence[1].royaltyMicros,91000);
  assert.throws(()=>settleMusicLicenseLine(inputs[0].musicLicense,paid,lines[1],paid.created*1000,account));
  await assert.rejects(settleDirectFees(stripe.adapter,quote,charge,balance,{'0':evidence[1],'1':evidence[0]}));
  const create=stripe.adapter.applicationFees.createRefund;
  stripe.adapter.applicationFees.createRefund=async(...args)=>{await create(...args);throw Error('response lost');};
  await assert.rejects(settleDirectFees(stripe.adapter,quote,charge,balance,evidence),/response lost/);
  stripe.adapter.applicationFees.createRefund=create;
  const [settled,again]=await Promise.all([0,1].map(()=>settleDirectFees(stripe.adapter,quote,charge,balance,evidence)));
  assert.deepEqual(again,settled);assert.equal(stripe.feeRefunds.size,1);
  assert.deepEqual(settled.lines.map(l=>[l.commissionCents,l.licenseCents,l.roundingRevenueMicros]),[[15,13,11975],[10,9,-2000]]);
  const route=db.doc('mediaChargeSettlements/'+charge.id),ids=inputs.map((_,i)=>charge.id+'_'+i);
  await db.runTransaction(async tx=>{
    const user=await tx.get(seller);await consumeDirectFees(tx,quote,settled);
    for(const [i,l] of settled.lines.entries())bookMediaSale(tx,user,{id:ids[i],buyerId:'buyer',avatarId:'artist',mediaId:'title'+i,mediaName:'Track',
      gross:l.grossCents,stripeFee:l.stripeFeeCents,method:'stripe',chargeId:charge.id,balanceTransaction:balance.id,directFee:l,musicLicense:evidence[i]},
      undefined,route.collection('lines').doc(ids[i]));
    tx.create(route,{cartLines:inputs.map((l,i)=>({id:ids[i],weight:l.amountMinor})),stripeAccount:account,payoutMethod:'stripe_direct'});
  });
  const sales=ids.map(id=>seller.collection('sales').doc(id));
  const initial=await db.getAll(...sales);
  assert.equal(initial.reduce((n,r)=>n+r.get('netCents'),0),167);
  assert.equal((await seller.get()).get('credits'),600);
  assert.equal((await seller.get()).get('musicReserveSurplusMicros'),undefined);
  const chargeRefund={object:'refund',id:'re_'+key(),charge:charge.id,amount:245,status:'succeeded',
    balance_transaction:{id:'txn_r_'+key(),amount:-245,fee:0,fee_details:[],currency:'eur',type:'refund'}};
  stripe.adapter.refunds.retrieve=async(_id,_params,opts)=>{assert.equal(opts.stripeAccount,account);return chargeRefund;};
  const event={id:'evt_'+key(),type:'refund.updated',account,data:{object:chargeRefund}};
  await reconcileSaleEvent({...event,account:'acct_unrelated'},stripe.adapter);
  assert.equal(stripe.feeRefunds.size,1);
  await Promise.all([reconcileSaleEvent(event,stripe.adapter),reconcileSaleEvent(event,stripe.adapter)]);
  const afterRefund=await db.getAll(...sales);
  assert.deepEqual(afterRefund.map(r=>r.get('adjustedLicenseReserveCents')),[13,9]);
  assert.equal(afterRefund.reduce((n,r)=>n+r.get('netCents'),0),-53);
  assert.equal(stripe.fees.get(settled.feeId).amount_refunded,29);
  assert.equal(stripe.feeRefunds.size,2);
  assert.equal((await db.doc('mediaSellerTransfers/'+key()).get()).exists,false);
});

test('Direct dispute cash holds and fees follow the issuing account and can be reinstated without a second payout',async()=>{
  const stripe=localMediaStripe(),seller=db.collection('users').doc(),account='acct_'+seller.id;
  await seller.set({walletVersion:2,credits:500,redeemableCredits:0});
  const quote=await db.runTransaction(tx=>reserveDirectFees(tx,{sellerId:seller.id,orderKey:key(),account,currency:'eur',lines:[{id:'single',amountMinor:144}]}));
  const {charge,balance}=await open(quote,stripe),settled=await settleDirectFees(stripe.adapter,quote,charge,balance);
  const [l]=settled.lines,sale=seller.collection('sales').doc('single');
  await db.runTransaction(async tx=>{
    const user=await tx.get(seller);await consumeDirectFees(tx,quote,settled);
    bookMediaSale(tx,user,{id:sale.id,buyerId:'fan',avatarId:'artist',mediaId:'file',mediaName:'Art',gross:l.grossCents,
      stripeFee:l.stripeFeeCents,method:'stripe',chargeId:charge.id,balanceTransaction:balance.id,directFee:l});
  });
  const movement=(id,amount,fee)=>({id,amount,fee,fee_details:[{type:'stripe_fee',amount:fee,currency:'eur'}],currency:'eur',type:'adjustment'});
  const dispute={object:'dispute',id:'dp_'+key(),charge:charge.id,amount:144,status:'needs_response',balance_transactions:[movement(key(),-144,1500)]};
  stripe.adapter.disputes={retrieve:async(_id,_params,opts)=>{assert.equal(opts.stripeAccount,account);return dispute;}};
  const reconcile=()=>reconcileSaleEvent({id:'evt_'+dispute.id,type:'charge.dispute.updated',account,data:{object:dispute}},stripe.adapter);
  await reconcile();await reconcile();
  assert.equal((await sale.get()).get('netCents'),-1546);assert.equal(stripe.feeRefunds.size,0);
  dispute.status='won';dispute.balance_transactions.push(movement(key(),144,-1500));
  await reconcile();await reconcile();
  assert.equal((await sale.get()).get('netCents'),98);assert.equal(stripe.feeRefunds.size,0);
  assert.equal((await seller.get()).get('credits'),500);
});

test('one basket covers three merchant Direct Charges, a shared floor and partial refunds, including replay',async()=>{
  const stripe=localMediaStripe(),basketId=key(),ids=[key(),key(),key()];
  const sellers=ids.map(()=>db.collection('users').doc()),amounts=[50,51,53];
  const groups=sellers.map((seller,i)=>({id:ids[i],sellerId:seller.id,account:'acct_'+seller.id,currency:'eur',lines:[{id:'0',amountMinor:amounts[i]}]}));
  await Promise.all(sellers.map(s=>s.set({walletVersion:2,credits:500,redeemableCredits:0})));
  await db.runTransaction(tx=>registerDirectFeeBasket(tx,basketId,{groups}));
  const reserve=i=>db.runTransaction(tx=>reserveDirectFees(tx,{...groups[i],orderKey:ids[i],basket:{id:basketId,group:ids[i]}}));
  await assert.rejects(reserve(1));
  const charges=[],retained=[];
  for(const [i,seller] of sellers.entries()){
    const q=await reserve(i),{charge,balance}=await open(q,stripe),settlement=await settleDirectFees(stripe.adapter,q,charge,balance);
    const [line]=settlement.lines;
    await db.runTransaction(async tx=>{const profile=await tx.get(seller);await consumeDirectFees(tx,q,settlement);
      bookMediaSale(tx,profile,{id:'sale',buyerId:'buyer',avatarId:'artist',mediaId:'title',mediaName:'Art',gross:line.grossCents,
        stripeFee:line.stripeFeeCents,method:'stripe',chargeId:charge.id,balanceTransaction:balance.id,directFee:line});
    });
    retained.push(q.applicationFeeAmount);charges.push(charge);
  }
  assert.deepEqual(retained,[7,4,5]);
  const creditFees=allocateCreditCartFees(amounts.map((amountMinor,i)=>({id:String(i),amountMinor})));
  assert.deepEqual([...creditFees.values()].map(l=>l.commissionCents),[5,5,6]);
  const apply=async(i,amount)=>{
    const id=key(),refund={object:'refund',id:'re_'+id,charge:charges[i].id,amount,status:'succeeded',
      balance_transaction:{id:'txn_'+id,amount:-amount,fee:0,fee_details:[],currency:'eur',type:'refund'}};
    stripe.adapter.refunds.retrieve=async(_id,_params,opts)=>{assert.equal(opts.stripeAccount,groups[i].account);return refund;};
    const e={id:'evt_'+id,type:'refund.updated',account:groups[i].account,data:{object:refund}};
    await Promise.all([reconcileSaleEvent(e,stripe.adapter),reconcileSaleEvent(e,stripe.adapter)]);
    const rows=await db.getAll(...sellers.map(s=>s.collection('sales').doc('sale')));
    return rows.map(r=>r.get('adjustedPlatformFeeCents'));
  };
  assert.equal((await apply(0,20)).reduce((a,b)=>a+b),14);
  assert.equal((await apply(1,51)).reduce((a,b)=>a+b),9);
  assert.equal((await apply(2,53)).reduce((a,b)=>a+b),7);
  assert.deepEqual(await apply(0,30),[0,0,0]);
  assert.equal([...stripe.fees.values()].reduce((n,f)=>n+f.amount_refunded,0),16);
});

test('FX freezes a fresh official quotation, keeps only the currency fee and values a seller balance without EUR conversion',async()=>{
  const date='2026-03-10',time=Date.parse(date);
  const xml='<gesmes:name>European Central Bank</gesmes:name><Cube time="'+date+'">'+
    [['USD','1.11'],['GBP','0.83400'],['CHF','0.91'],['JPY','166.1']].map(([c,r])=>'<Cube currency="'+c+'" rate="'+r+'"/>').join('')+'</Cube>';
  assert.equal(parseMediaRates(xml,time).rates.gbp,834000);assert.throws(()=>parseMediaRates(xml,time+8*86400000));
  assert.equal(fxFeeBasis(50,{unitsPerEuroMicros:166000000,minorUnits:1}).minor,12);
  const first=basketGroupFees(initialBasketProgress(),'eur',[{id:'one',amountMinor:50}],[0]);
  const gbp={unitsPerEuroMicros:830000,minorUnits:100};
  const second=basketGroupFees(first.next,'gbp',[{id:'two',amountMinor:40}],[0],gbp);
  const third=basketGroupFees(second.next,'gbp',[{id:'three',amountMinor:40}],[0],gbp);
  assert.deepEqual([first.commissionMinor,second.commissionMinor,third.commissionMinor],[7,3,4]);
  const tiny=basketGroupFees(first.next,'eur',[{id:'tiny',amountMinor:10}],[0]);
  assert.equal(tiny.commissionMinor,0);
  await seedLocalReferenceRates();
  const stripe=localMediaStripe(),seller='seller',account='acct_seller',orderKey=key();
  const quote=await db.runTransaction(tx=>reserveDirectFees(tx,{sellerId:seller,orderKey,account,currency:'gbp',lines:[{id:'0',amountMinor:144}]}));
  assert.equal(quote.applicationFeeAmount,15);assert.equal(quote.referenceRate.unitsPerEuroMicros,830000);
  const {charge,balance}=await open(quote,stripe);
  const gbpBalance={...balance,currency:'gbp',fee_details:balance.fee_details.map(r=>({...r,currency:'gbp'}))};
  const settled=await settleDirectFees(stripe.adapter,quote,charge,gbpBalance);
  assert.equal(settled.lines[0].valuation,'ecb_reference');
  assert.equal(settled.grossCents,173);assert.equal(stripe.feeRefunds.size,0);
});

test('refund across EUR and GBP reports the uncollectable minimum with its currency, without a new debit',async()=>{
  await seedLocalReferenceRates();
  const stripe=localMediaStripe(),basketId=key();
  const groups=[['eur',50],['gbp',40]].map(([currency,amountMinor])=>{
    const seller=db.collection('users').doc();
    return {id:key(),sellerId:seller.id,account:'acct_'+seller.id,currency,lines:[{id:'one',amountMinor}]};
  });
  await db.runTransaction(tx=>registerDirectFeeBasket(tx,basketId,{groups}));
  const charges=[];
  for(const g of groups){
    const seller=db.doc('users/'+g.sellerId);await seller.set({walletVersion:2,credits:0});
    const quote=await db.runTransaction(tx=>reserveDirectFees(tx,{...g,orderKey:g.id,basket:{id:basketId,group:g.id}}));
    const {charge,balance}=await open(quote,stripe);
    const localBalance={...balance,currency:g.currency,fee_details:balance.fee_details.map(f=>({...f,currency:g.currency}))};
    const s=await settleDirectFees(stripe.adapter,quote,charge,localBalance),[l]=s.lines;
    await db.runTransaction(async tx=>{const user=await tx.get(seller);await consumeDirectFees(tx,quote,s);
      bookMediaSale(tx,user,{id:'sale',buyerId:'buyer',avatarId:'artist',mediaId:'title',mediaName:'Art',
        gross:l.grossCents,stripeFee:l.stripeFeeCents,method:'stripe',chargeId:charge.id,balanceTransaction:balance.id,directFee:l});
    });
    charges.push(charge);
  }
  const refund={id:'re_'+key(),object:'refund',amount:50,charge:charges[0].id,status:'succeeded',
    balance_transaction:{id:'txn_'+key(),amount:-50,currency:'eur',type:'refund',fee:0,fee_details:[]}};
  stripe.adapter.refunds.retrieve=async()=>refund;
  const event={id:'evt_'+key(),type:'refund.updated',account:groups[0].account,data:{object:refund}};
  await reconcileSaleEvent(event,stripe.adapter);await reconcileSaleEvent(event,stripe.adapter);
  const receipt=(await db.doc('mediaDirectFeeBaskets/'+basketId).get()).get('commissionReconciliation.currencies');
  assert.deepEqual(receipt,[{currency:'eur',targetMinor:0,retainedMinor:0,shortfallMinor:0},
    {currency:'gbp',targetMinor:6,retainedMinor:3,shortfallMinor:3}]);
  assert.equal(stripe.fees.get(charges[1].application_fee).amount_refunded,0);
  assert.equal(stripe.feeRefunds.size,1);
});
