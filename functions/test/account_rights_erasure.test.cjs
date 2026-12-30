const {test}=require('node:test');
const assert=require('node:assert/strict');
const admin=require('firebase-admin');
const {mediaKey}=require('../lib/mediaPricing');
const {eraseUnsoldRights}=require('../lib/accountRightsErasure');

test('erasure removes unsold rights only and preserves buyer, bundle, licensing and legacy evidence',async t=>{
  assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^127\.0\.0\.1:\d+$/);
  const projectId=process.env.GCLOUD_PROJECT??'demo-hauau-rights';
  assert.match(projectId,/^demo-[a-z0-9-]+$/);
  const app=admin.initializeApp({projectId});
  t.after(()=>app.delete());
  const db=app.firestore(),seller=db.collection('users').doc(),buyer=db.collection('users').doc();
  const uid=seller.id,seed=db.batch(),account='acct_'+uid;
  seed.set(seller,{stripeConnectAccountId:account});
  seed.set(db.doc('accountErasures/'+uid),{erasePersonalData:true,phase:'profile'});
  function retired() {
    const avatar=db.collection('avatars').doc();
    seed.set(avatar,{deletionReceipt:mediaKey([uid,avatar.id])});
    return avatar;
  }
  const avatar=retired(),legacy=retired(),missing=db.collection('avatars').doc(),other=db.collection('avatars').doc();
  seed.set(other,{deletionReceipt:mediaKey([buyer.id,other.id])});
  const proof=(documentId,root=avatar,owner=uid,folder='audios',rightsMode='paid')=>{
    const target=root.collection(folder).doc(documentId).path;
    const upload=seller.collection('mediaDeclarations').doc(),music=seller.collection('musicRightsDeclarations').doc();
    seed.set(upload,{target,rightsUid:owner,rightsReceipt:upload.id,source:target,url:'https://example.invalid/'+documentId,rightsMode});
    seed.set(music,{target,uid:owner,receiptId:music.id,sourcePath:target,sourceVersion:'v1'});
    return [upload,music];
  };
  const unsold=[...proof('unsold'),...proof('licensed',avatar,uid,'videos')];
  unsold.push(...proof('free',avatar,uid,'images','free'));
  const keep=[...proof('licensed'),...proof('licensed'),...proof('historic',legacy),...proof('lost',missing),
    ...proof('different',other),...proof('mismatch',avatar,buyer.id),...proof('bundle-part'),...proof('bonus'),
    ...proof('stripe-open'),...proof('pending-cart'),...proof('neutral'),...proof('refund')];

  // Receipts use a logical mediaId that can be different from the Firestore document.
  const sold=buyer.collection('purchased_media').doc(),settlement=seller.collection('sales').doc();
  seed.set(sold,{avatarId:avatar.id,mediaId:'unsold',documentId:'licensed',type:'audio',transactionId:settlement.id,
    storedUrl:'https://example.invalid/independent-buyer-copy'});
  seed.set(settlement,{avatarId:avatar.id,mediaId:'unsold',transactionId:settlement.id});
  seed.set(buyer.collection('purchased_media').doc(),{avatarId:legacy.id,mediaId:'ambiguous'});
  seed.set(buyer.collection('purchased_media').doc(),{avatarId:avatar.id,delivery:{documentId:'refund',mediaType:'audio'},refunded:true});

  const line=documentId=>({avatarId:avatar.id,mediaType:'audio',documentId,sellerId:uid});
  const key=mediaKey([uid,'guest-checkout']);
  seed.set(seller.collection('sales').doc(key+'_0'),{avatarId:avatar.id,mediaId:'package',buyerId:'guest_'+key});
  seed.set(db.doc('campaignMediaOrders/'+key),{state:'paid',lines:[
    {...line('bundle-part'),unit:120},{...line('bonus'),unit:0}]});
  seed.set(db.collection('campaignMediaOrders').doc(),{state:'open',sellerDestinations:[account],lines:[line('pending-cart')]});
  // Still payable before sellerDestinations was introduced, or after a
  // seller changed accounts. Unrelated or expired lines must not hold data.
  keep.push(...proof('legacy-open'),...proof('old-account'));
  seed.set(db.collection('campaignMediaOrders').doc(),{state:'open',method:'stripe',lines:[
    {...line('unsold'),sellerId:buyer.id},line('legacy-open')]});
  seed.set(db.collection('campaignMediaOrders').doc(),{state:'review',method:'stripe',
    sellerDestinations:['acct_previous'],lines:[line('old-account')]});
  seed.set(db.collection('campaignMediaOrders').doc(),{state:'expired',method:'stripe',lines:[line('unsold')]});
  seed.set(db.collection('campaignMediaOrders').doc(),{state:'open',sellerDestinations:['acct_other']});
  seed.set(db.collection('mediaCheckoutOrders').doc(),line('stripe-open'));
  seed.set(db.collection('mediaCheckoutOrders').doc(),{...line('unsold'),expired:true});
  const label=db.collection('ghostSubmissions').doc();
  seed.set(label,{input:line('neutral'),sellerId:uid});
  seed.set(label.collection('holders').doc(buyer.id),{revealed:true});
  const ambiguous=retired();
  keep.push(...proof('maybe-sold',ambiguous));
  seed.set(seller.collection('sales').doc(),{avatarId:ambiguous.id,mediaId:'old-alias'});
  const incomplete=retired(),missingLine=mediaKey([uid,'missing-position']);
  keep.push(...proof('missing-position',incomplete));
  seed.set(seller.collection('sales').doc(missingLine+'_1'),{avatarId:incomplete.id});
  seed.set(db.doc('campaignMediaOrders/'+missingLine),{state:'paid',lines:[{...line('other'),avatarId:incomplete.id}]});
  await seed.commit();
  keep.push(sold,settlement);
  const before=await db.getAll(...keep);
  await eraseUnsoldRights(seller);
  await eraseUnsoldRights(seller);
  for (const deleted of await db.getAll(...unsold)) assert.equal(deleted.exists,false,deleted.ref.path);
  const after=await db.getAll(...keep);
  after.forEach((row,i)=>assert.ok(before[i].updateTime.isEqual(row.updateTime),row.ref.path));
});
