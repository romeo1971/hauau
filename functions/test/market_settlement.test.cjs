const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const {bookMediaSale} = require('../lib/marketWallet');
const {reconcileSaleEvent} = require('../lib/mediaSettlementAdjustments');
const {sellerWithdrawal, setPayoutTariff} = require('../lib/sellerWithdrawal');
const checkout = require('../lib/mediaCheckout');

assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^127\.0\.0\.1:\d+$/);
admin.initializeApp({projectId:'demo-hauau-market-settlement'});
const db = admin.firestore();
after(() => admin.app().delete());

test('card settlement, partial refunds, chargebacks and reinstatements book each movement once', async () => {
  const seller=db.collection('users').doc(), charge='ch_'+seller.id;
  await seller.set({credits:100,creditsRemainder:0});
  await db.runTransaction(async tx => {
    bookMediaSale(tx,await tx.get(seller),{id:'sale',buyerId:'buyer',avatarId:'avatar',mediaId:'file',
      mediaName:'Media',gross:1000,stripeFee:45,method:'stripe',balanceTransaction:'original',chargeId:charge});
  });
  const expectWallet=async(total,earned,debt=0)=>{
    const row=await seller.get();
    assert.deepEqual([row.get('credits'),row.get('redeemableCredits'),row.get('sellerDebtCents')],[total,earned,debt]);
  };
  await expectWallet(1855,855);
  const move=(id,amount,fee)=>({id:id+'_'+seller.id,amount,fee,currency:'eur',source:'stripe',type:id==='partial'?'refund':'adjustment'});
  const refund={id:'re',object:'refund',charge,status:'succeeded',balance_transaction:move('partial',-200,0)};
  const dispute={id:'du',object:'dispute',charge,balance_transactions:[move('loss',-800,1500)]};
  const stripe={refunds:{retrieve:async()=>refund},disputes:{retrieve:async()=>dispute}};
  const apply=(obj)=>reconcileSaleEvent({type:obj.object+'.updated',data:{object:obj}},stripe);
  await Promise.all([apply(refund),apply(refund)]);
  await expectWallet(1675,675);
  // An already paid-out sale cannot take purchased/gifted credits away.
  await seller.update({credits:1000,redeemableCredits:0});
  await apply(dispute); await apply(dispute);
  await expectWallet(1000,0,720);
  const sale=await seller.collection('sales').doc('sale').get();
  assert.equal(sale.get('reversedGrossCents'),1000);
  assert.equal(sale.get('sellerEarnings'),-0.45);
  dispute.balance_transactions.push(move('win',800,-1500));
  await apply(dispute); await apply(dispute);
  await expectWallet(1000,0);
  await db.runTransaction(async tx => {
    bookMediaSale(tx,await tx.get(seller),{id:'credit-sale',buyerId:'buyer',avatarId:'avatar',mediaId:'other',
      mediaName:'Media',gross:500,stripeFee:0,method:'credits'});
  });
  await expectWallet(1450,450);
});

test('the commission floor follows each sale through partial and full refunds, including older terms', async () => {
  const seller=db.collection('users').doc();
  await seller.set({walletVersion:2,credits:0,redeemableCredits:0});
  for (const minimum of [7,0]) {
    const id=seller.id+'_'+minimum, charge='ch_'+id, sale=seller.collection('sales').doc(id);
    await db.runTransaction(async tx => {
      bookMediaSale(tx,await tx.get(seller),{id,buyerId:'buyer',avatarId:'avatar',mediaId:'file',
        mediaName:'Media',gross:100,stripeFee:0,minimumFeeCents:minimum,method:'stripe',chargeId:charge});
    });
    const route=db.collection('mediaChargeSettlements').doc(charge);
    if (!minimum) await route.update({minimumFeeCents:admin.firestore.FieldValue.delete()});
    const refund={id:'re_'+id,object:'refund',charge,status:'succeeded'};
    const stripe={refunds:{retrieve:async()=>refund}};
    const apply=()=>reconcileSaleEvent({type:'refund.updated',data:{object:refund}},stripe);
    for(const [movement,amount,expectedFee] of [['partial',-71,minimum||3],['full',-29,0],['failed',29,minimum||3]]){
      refund.balance_transaction={id:id+movement,amount,fee:0,currency:'eur',type:'refund'};
      await apply();await apply();
      assert.equal((await sale.get()).get('adjustedPlatformFeeCents'),expectedFee);
    }
  }
});

test('withdrawal releases a rejected transfer and reconciles a lost response without a second transfer', async t => {
  const user=db.collection('users').doc(), uid=user.id,destination='acct_'+uid;
  await user.set({walletVersion:2,credits:1200,redeemableCredits:200,payoutsEnabled:true,stripeConnectAccountId:destination});
  t.mock.method(require('../lib/campaignCatalog'),'requirePrincipal',async(tx,issuer)=>{
    assert.equal(typeof tx.get,'function');assert.equal(issuer,'admin');
  });
  await setPayoutTariff('admin',{fixedCents:2,basisPoints:0,direct:false});
  const transfers=new Map();
  let mode='reject', calls=0;
  const stripe={accounts:{retrieve:async id=>({id,metadata:{userId:uid},payouts_enabled:true,capabilities:{transfers:'active'},
    settings:{payouts:{schedule:{interval:'monthly'}}}})},transfers:{
    list:async({transfer_group})=>({data:transfers.has(transfer_group)?[transfers.get(transfer_group)]:[]}),
    create:async(data,{idempotencyKey})=>{
      calls++;
      if(mode==='reject')throw Object.assign(Error('rejected'),{code:'balance_insufficient'});
      const transfer={id:'tr_'+uid,...data};
      transfers.set(idempotencyKey,transfer);
      if(mode==='lost') throw Error('network interruption after dispatch');
      return transfer;
    }}};
  t.mock.method(checkout,'getMediaStripe',()=>stripe);
  const request=input=>sellerWithdrawal.run(input,{auth:{uid}});
  const quote=()=>request({action:'quote'});
  const confirm=q=>request({...q,action:'confirm'});
  let q=await quote();assert.deepEqual([q.gross,q.fee,q.net],[200,2,198]);
  const guard=db.doc('creditPackageOrders/'+uid);
  await guard.set({deletionUntil:Date.now()+60000});
  await assert.rejects(confirm(q),{code:'unavailable'});
  assert.equal((await user.get()).get('credits'),1200);
  assert.equal((await user.collection('withdrawals').doc(q.id).get()).exists,false);
  assert.equal(calls,0);
  await guard.delete();
  assert.equal((await confirm(q)).state,'cancelled');
  assert.equal((await confirm(q)).state,'cancelled');
  assert.equal((await user.get()).get('credits'),1200);
  q=await quote();mode='lost';
  await assert.rejects(confirm(q));
  assert.equal((await user.get()).get('credits'),1000);
  assert.equal((await quote()).pending,q.id);
  assert.equal((await confirm(q)).state,'sent');
  assert.equal((await confirm(q)).state,'sent');
  assert.equal(calls,2);
  assert.equal((await user.get()).get('pendingWithdrawal'),undefined);
  assert.equal((await user.collection('transactions').get()).size,1);
  await assert.rejects(quote());
});
