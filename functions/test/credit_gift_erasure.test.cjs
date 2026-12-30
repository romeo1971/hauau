const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const admin=require('firebase-admin');

const local=/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||'');
test('gift erasure preserves bookings and exact retries without exposing recipient details', {skip:!local},async t=>{
  const app=admin.initializeApp({projectId:'demo-gifts-'+Date.now().toString(36)});
  t.after(()=>app.delete());
  const {grantCreditGift,redactCreditGiftRecipients}=require('../lib/creditGifts');
  const {mediaKey}=require('../lib/mediaPricing');
  const {promotionAction}=require('../lib/promotions');
  t.mock.method(require('../lib/campaignCatalog'),'campaignRole',async uid=>uid==='issuer'?'principal':'none');
  const db=app.firestore(),profile=db.collection('users').doc(),uid=profile.id;
  const gifts=db.collection('adminCreditGifts'),ledger=profile.collection('transactions');
  const email='recipient@example.test',reason='Private note for '+email;
  const input={id:randomUUID(),email,reason,credits:100,recipientKey:mediaKey([uid,email])};
  const premium={...input,id:randomUUID(),action:'premium',credits:0,weeks:2};
  const hold={...input,id:randomUUID(),action:'freeze',credits:0};
  const release={...hold,id:randomUUID(),action:'unfreeze'};
  const auth={getUserByEmail:async()=>({uid})};
  const grant=data=>grantCreditGift(db,auth,'issuer',data);
  await profile.set({credits:0,walletVersion:2});
  const credited=await grant(input),extended=await grant(premium);
  await grant(hold);
  const booking=gifts.doc(input.id),transaction=ledger.doc('gift_'+input.id);
  const original=(await booking.get()).data();
  assert.equal(original.email,email);
  assert.equal((await transaction.get()).get('reason'),reason);
  await assert.rejects(redactCreditGiftRecipients(db,uid),/Missing account erasure/);

  // The same address can have been assigned to a different account.
  const other=gifts.doc(),unchanged={userId:'other',credits:1,email,reason};
  const batch=db.batch();
  batch.set(other,unchanged);
  for(let i=0;i<100;i++)batch.set(gifts.doc('premium-'+i),{userId:uid,action:'premium',email,reason});
  batch.set(gifts.doc('legacy'),{userId:uid,credits:100,email});
  batch.set(ledger.doc('adj_other'),{type:'wallet_adjustment',action:'package_refund',userId:uid,reason:'refund'});
  batch.set(db.doc('accountErasures/'+uid),{phase:'profile',erasePersonalData:true});
  await batch.commit();

  await redactCreditGiftRecipients(db,uid);
  // A release initiated before authentication disappeared can finish after the last page.
  const released=await grant(release);
  assert.equal((await gifts.doc(release.id).get()).get('email'),undefined);
  assert.equal((await ledger.doc('adj_'+release.id).get()).get('reason'),undefined);
  await redactCreditGiftRecipients(db,uid);
  const records=await gifts.where('userId','==',uid).get();
  assert.equal(records.size,105);
  for(const record of records.docs) {
    assert.equal(record.get('email'),undefined);
    assert.equal(record.get('reason'),undefined);
  }
  assert.deepEqual((await other.get()).data(),unchanged);
  assert.equal((await ledger.doc('adj_other').get()).get('reason'),'refund');
  for(const key of ['issuer','userId','credits','balanceAfter','createdAt','action']){
    assert.deepEqual((await booking.get()).get(key),original[key]);
  }
  assert.equal((await transaction.get()).get('reason'),undefined);
  assert.equal((await ledger.doc('adj_'+hold.id).get()).get('reason'),undefined);
  const history=await promotionAction.run({auth:{uid:'issuer'},data:{action:'walletHistory'}});
  assert.equal(history.items.length,4);
  assert.ok(history.items.every(row=>row.email==='' && !('replayProof' in row)));

  auth.getUserByEmail=async()=>assert.fail('replay should only use the original receipt');
  assert.deepEqual(await grant(input),credited);
  assert.deepEqual(await grant(premium),extended);
  assert.deepEqual(await grant(release),released);
  await assert.rejects(grant({...input,reason:'different'}),{code:'already-exists'});
  await assert.rejects(grant({...input,email:'other@example.test',recipientKey:''}),{code:'already-exists'});
  await assert.rejects(grant({...input,recipientKey:mediaKey(['other',email])}),{code:'failed-precondition'});
  assert.equal((await profile.get()).get('credits'),100);
  assert.equal((await ledger.get()).size,4);
});
