const {test}=require('node:test');
const assert=require('node:assert/strict');
const admin=require('firebase-admin');
const {mediaKey}=require('../lib/mediaPricing');
const {readDeletedAccountBusiness,resolveDeletedAccountBusiness}=require('../lib/deletedAccountBusiness');

const projectId=process.env.GCLOUD_PROJECT??'demo-hauau-business';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^127\.0\.0\.1:\d+$/);
assert.match(projectId,/^demo-[a-z0-9-]+$/);
const stamp=ms=>admin.firestore.Timestamp.fromMillis(ms);
const beforeMidnight=Date.parse('2026-12-31T22:59:59.999Z'),midnight=beforeMidnight+1;
const expiry=Date.parse('2034-12-31T23:00:00Z'),nextExpiry=Date.parse('2035-12-31T23:00:00Z');
const customer={name:'Customer',email:'buyer@example.invalid'};
const trader={name:'Seller',email:'seller@example.invalid',phone:'+49 30 123456'};
const other={name:'Other party',email:'other@example.invalid',phone:'+49 30 987654'};
function database(t) {
  const app=admin.initializeApp({projectId});
  t.after(()=>app.delete());
  return app.firestore();
}
function purchase(userId,dateMs,extra={}) {
  const invoiceNumber='D-'+dateMs;
  return {userId,type:'credit_purchase',amount:125,status:'completed',invoiceNumber,createdAt:stamp(dateMs+100),
    invoiceBasis:{dateMs,invoiceNumber,totalCents:125,buyer:{...customer,street:'excluded'},seller:other},
    ...extra};
}
function sale(sellerId,buyerId,transactionId,extra={}) {
  return {sellerId,buyerId,transactionId,avatarId:'artist',mediaId:'file',method:'stripe',status:'completed',
    grossCents:125,createdAt:stamp(midnight),...extra};
}

test('one receipt per role, matching guest line and independent Berlin year-end deadlines',async t=>{
  const db=database(t),user=db.collection('users').doc(),uid=user.id,seed=db.batch();
  seed.set(user,{displayName:'Private',email:'private@example.invalid',phone:'123456789',sellerDisclosure:other});
  const transactions=user.collection('transactions'),invoice=transactions.doc();
  seed.set(invoice,purchase(uid,beforeMidnight));
  seed.set(transactions.doc(),purchase(uid,beforeMidnight-1));
  // Even a full first page of more recent free or unfinished rows cannot
  // extend the earlier invoice or hide it from the projection.
  for(let i=0;i<17;i++)seed.set(transactions.doc(),purchase(uid,midnight+i,{status:'pending'}));
  const key=mediaKey([uid,'guest']),id=key+'_1',buyer='guest_'+key;
  const cart=db.doc('campaignMediaOrders/'+key),receipt=user.collection('sales').doc(id);
  seed.set(receipt,sale(uid,buyer,id));
  seed.set(cart,{state:'paid',paidAt:midnight,method:'stripe',uid:null,claimedBy:'later',lines:[
    {unit:125,sellerId:'different',avatarId:'artist',mediaId:'file',consent:{seller:other}},
    {unit:125,sellerId:uid,avatarId:'artist',mediaId:'file',consent:{seller:{...trader,street:'excluded'}}},
  ]});
  await seed.commit();
  const refs=[user,invoice,receipt,cart],before=await db.getAll(...refs);
  const buy={role:'buyer',reference:'transactions/'+invoice.id,transactionAtMs:beforeMidnight,expiresAtMs:expiry,...customer};
  const sell={role:'seller',reference:'sales/'+id,transactionAtMs:midnight,expiresAtMs:nextExpiry,...trader};
  assert.deepEqual(await readDeletedAccountBusiness(user,midnight+1000),[buy,sell]);
  const saved=await readDeletedAccountBusiness(user,midnight+1000,false);
  assert.deepEqual(saved,[buy,sell].map(({role,reference,transactionAtMs,expiresAtMs})=>
    ({role,reference,transactionAtMs,expiresAtMs})));
  const keys=saved.map(row=>row.reference);
  assert.deepEqual(await resolveDeletedAccountBusiness(user,keys,midnight+1000),[buy,sell]);
  assert.deepEqual(await resolveDeletedAccountBusiness(user,keys,expiry),[sell]);
  assert.deepEqual(await resolveDeletedAccountBusiness(user,keys,nextExpiry),[]);
  assert.deepEqual(await readDeletedAccountBusiness(user,expiry-1),[buy,sell]);
  assert.deepEqual(await readDeletedAccountBusiness(user,expiry),[sell]);
  assert.deepEqual(await readDeletedAccountBusiness(user,nextExpiry),[]);
  (await db.getAll(...refs)).forEach((row,i)=>assert.ok(before[i].updateTime.isEqual(row.updateTime)));
});

test('no short profile from gifts, free orders, alien receipts, incomplete sales or email alone',async t=>{
  const db=database(t),user=db.collection('users').doc(),uid=user.id,seed=db.batch();
  seed.set(user,{name:'Private name',email:'private@example.invalid',phone:'123456789',sellerDisclosure:trader});
  const free=purchase(uid,midnight);
  free.amount=free.invoiceBasis.totalCents=0;
  for(const row of [free,purchase('other',midnight),purchase(uid,midnight,{status:'failed'}),
    purchase(uid,midnight,{type:'credit_gift'}),purchase(uid,midnight,{invoiceNumber:'wrong'}),
    purchase(uid,midnight,{amount:126}),purchase(uid,midnight,{invoiceBasis:null}),purchase(uid,midnight+1)]) {
    seed.set(user.collection('transactions').doc(),row);
  }
  for(const extra of [{sellerId:'other'},{buyerId:uid},{grossCents:0},{status:'pending'},{transactionId:'wrong'}]) {
    const ref=user.collection('sales').doc();
    seed.set(ref,sale(uid,'buyer',ref.id,extra));
  }
  seed.set(db.collection('purchaseConfirmationMail').doc(),{confirmation:{uid,total:125,paidAt:midnight,checkoutEmail:customer.email}});
  await seed.commit();
  assert.deepEqual(await readDeletedAccountBusiness(user,midnight),[]);
  await assert.rejects(readDeletedAccountBusiness(db.doc('other/'+uid),midnight),/Invalid business lookup/);
});

test('single and legacy sales use only the matching seller on the original transaction',async t=>{
  const db=database(t),buyer=db.collection('users').doc();
  for(const scenario of ['stripe','credits','legacy','wrong seller','issuer only']) {
    const user=buyer.parent.doc(),uid=user.id;
    const card=scenario!=='credits' && scenario!=='legacy';
    const transaction=buyer.collection('transactions').doc(),id=transaction.id;
    const ref=user.collection('sales').doc(scenario==='legacy'?'credit-payout-'+mediaKey([buyer.id,id]):id);
    const record=sale(uid,buyer.id,id,{method:card?'stripe':'credits'});
    if(scenario==='legacy') {
      delete record.grossCents;
      delete record.method;
      Object.assign(record,{credits:125,creditUnit:'cent',transferId:'tr_confirmed'});
    }
    const source=purchase(buyer.id,scenario==='legacy'?beforeMidnight:midnight,{type:card?'media_purchase':'credit_spent',avatarId:'artist',mediaId:'file',
      ...(card?{stripeSessionId:id}:{sellerId:uid}),...(scenario==='wrong seller'&&{sellerId:'another'}),
      ...(scenario!=='issuer only'&&{deliveryConsent:{seller:trader}})});
    if(scenario!=='issuer only')source.invoiceBasis.seller=trader;
    await db.batch().set(transaction,source).set(ref,record).commit();
    // Both parent profiles are gone. Their immutable receipts still exist.
    const expected={role:'seller',reference:'sales/'+ref.id,transactionAtMs:midnight,expiresAtMs:nextExpiry,
      ...(!['wrong seller','issuer only'].includes(scenario)&&trader)};
    assert.deepEqual(await readDeletedAccountBusiness(user,midnight),[expected],scenario);
    if(scenario==='legacy') {
      assert.deepEqual(await resolveDeletedAccountBusiness(user,[expected.reference],expiry),[
        {role:'seller',reference:expected.reference,transactionAtMs:midnight,expiresAtMs:nextExpiry},
      ]);
    }
    assert.deepEqual((await transaction.get()).data(),source);
  }
});

test('latest valid invoice is never enriched from another role, an older bill or the private profile',async t=>{
  const db=database(t),user=db.collection('users').doc(),uid=user.id;
  const rows=user.collection('transactions'),newest=rows.doc();
  const row=purchase(uid,midnight,{type:'credit_spent'});
  row.invoiceBasis.buyer={name:uid,email:'invalid',phone:'123\n456'};
  await db.batch().set(user,other).set(rows.doc(),purchase(uid,beforeMidnight)).set(newest,row).commit();
  assert.deepEqual(await readDeletedAccountBusiness(user,midnight),[
    {role:'buyer',reference:'transactions/'+newest.id,transactionAtMs:midnight,expiresAtMs:nextExpiry},
  ]);
});

test('resolution stays on the saved receipts and rejects out-of-scope paths and repeated roles',async t=>{
  const db=database(t),user=db.collection('users').doc(),peer=user.parent.doc();
  const old=user.collection('transactions').doc(),later=old.parent.doc(),key='transactions/'+old.id;
  const newer=purchase(user.id,midnight);
  newer.invoiceBasis.buyer=other;
  await db.batch().set(old,purchase(user.id,beforeMidnight)).set(later,newer)
    .set(peer.collection('transactions').doc(old.id),purchase(peer.id,midnight)).commit();
  assert.deepEqual(await resolveDeletedAccountBusiness(user,[key],midnight),[
    {role:'buyer',reference:key,transactionAtMs:beforeMidnight,expiresAtMs:expiry,...customer},
  ]);
  for(const refs of [[],['transactions/missing'],['transactions/..'],['transactions/'+old.id+'/items/x'],
    ['users/'+peer.id+'/'+key],[key,'transactions/'+later.id],[key,'sales/test','sales/other']]) {
    assert.deepEqual(await resolveDeletedAccountBusiness(user,refs,midnight),[]);
  }
  assert.deepEqual(await resolveDeletedAccountBusiness(user,[key],expiry),[]);
});
