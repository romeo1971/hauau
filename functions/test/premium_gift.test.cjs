const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const admin=require('firebase-admin');
const {premiumGiftPeriod}=require('../lib/premiumGift');
const {manageStorageSubscription,storagePeriodChanges}=require('../lib/storageSubscription');
const {galleryCapacity}=require('../lib/ownerStorage');
const {promotionAction}=require('../lib/promotions');
const {privateChatDeadline}=require('../lib/avatarPublication');

test('Premium gift months clamp to the last calendar day and retain the annual quota only for paid time',()=>{
  const start=Date.UTC(2028,0,31,17),feb=Date.UTC(2028,1,29,17);
  const gift=premiumGiftPeriod({plan:'year',paidUntil:start,publicationEpoch:25},1,start-100).entitlement;
  assert.equal(gift.paidUntil,feb);
  assert.equal(gift.publicationEpoch,25);
  assert.equal(galleryCapacity(gift,start-1),10e9);
  assert.equal(galleryCapacity(gift,start),5e9);
  assert.equal(galleryCapacity(gift,feb),250e6);
  const renewal=storagePeriodChanges(gift,'month',start,start+1000,'renewed');
  assert.equal(renewal.billingUntil,start+1000);
  assert.equal(renewal.paidUntil,feb);
  assert.throws(()=>premiumGiftPeriod(undefined,Number.MAX_SAFE_INTEGER,start));
});

const local=/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||'');
if(local)admin.initializeApp({projectId:'demo-premium-'+Date.now().toString(36)});
after(async()=>{if(local)await admin.app().delete();});

test('only the verified bound principal can grant registered members Premium, atomically and once per booking', {skip:!local},async t=>{
  const db=admin.firestore(),auth=admin.auth(),email='member@example.test';
  const member=db.collection('users').doc(),owner=db.doc('ownerStorage/'+member.id);
  const root='struppilog@gmail.com', users={
    principal:{email:root,emailVerified:true},replacement:{email:root,emailVerified:true},
    unverified:{email:root,emailVerified:false},assistant:{email:'other@example.test',emailVerified:true},
  };
  t.mock.method(auth,'getUser',async id=>users[id]);
  t.mock.method(auth,'getUserByEmail',async address=>{
    if(address===email)return {uid:member.id};
    if(address==='disabled@example.test')return {uid:member.id,disabled:true};
    throw Object.assign(Error(),{code:'auth/user-not-found'});
  });
  const input={action:'giftCredits',operation:'premium',email,months:2,credits:0,id:randomUUID()};
  const call=(uid,data=input)=>promotionAction.run({auth:uid?{uid}:undefined,data});
  await Promise.all([db.doc('campaignSettings/principal').set({uid:'principal'}),db.doc('campaignAdmins/assistant').set({}),
    member.set({credits:123}),owner.set({initialized:true,bytes:17})]);
  for(const uid of [undefined,'unverified','replacement','assistant'])await assert.rejects(call(uid));
  for(const months of [0,-1,1.5,'1'])await assert.rejects(call('principal',{...input,months}),{code:'invalid-argument'});
  await assert.rejects(call('principal',{...input,email:'unknown@example.test'}),{code:'not-found'});
  await assert.rejects(call('principal',{...input,email:'disabled@example.test'}),{code:'failed-precondition'});
  assert.equal((await owner.get()).get('paidUntil'),undefined);
  const [a,b]=await Promise.all([call('principal'),call('principal')]);
  assert.deepEqual(a,b);
  await assert.rejects(call('principal',{...input,months:1}),{code:'already-exists'});
  const more={...input,months:1,id:randomUUID()};
  const extra={...more,id:randomUUID()};
  await Promise.all([call('principal',more),call('principal',extra)]);
  const {items}=await call('principal',{action:'walletHistory'});
  assert.equal(items.length,3);
  const first=(await db.doc('adminCreditGifts/'+input.id).get()).data();
  assert.equal(first.userId,member.id);
  assert.equal(first.giftUntil,premiumGiftPeriod(undefined,2,first.start).entitlement.paidUntil);
  const {giftUntil}=await manageStorageSubscription.run({auth:{uid:member.id},data:{action:'status'}});
  const next=premiumGiftPeriod(undefined,1,first.giftUntil).entitlement.paidUntil;
  assert.equal(giftUntil,premiumGiftPeriod(undefined,1,next).entitlement.paidUntil);
  assert.equal((await member.get()).get('credits'),123);
  assert.equal((await owner.get()).get('bytes'),17);
  assert.equal((await db.doc('storageSubscriptions/'+member.id).get()).exists,false);
  assert.ok((await db.doc('publicAvatarDirectory/changes').get()).exists);
  const avatar=db.collection('avatars').doc();
  await avatar.set({userId:member.id,isPublic:true});
  assert.equal(await privateChatDeadline(await avatar.get()),giftUntil);
});
