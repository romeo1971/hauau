const test = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const admin = require('firebase-admin');
const {getMomentAvatarLabels} = require('../lib/momentAvatarLabels');

test('library cursor ranges, transaction pages and bounded avatar label projection', {
  skip: !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || ''),
}, async () => {
  const app = admin.initializeApp({projectId:'demo-hauau-audit'});
  const db = app.firestore(), uid = 'library-' + randomUUID();
  const user = db.collection('users').doc(uid);
  const refs = [];
  let stopHistory;
  const seed = db.batch();
  const put = (ref,row) => {refs.push(ref); seed.set(ref,row);};
  try {
    const profileIds = ['owned','public','foreign','deleted'].map(name => uid + name);
    const otherOwner=uid+'-other', publicationEpoch=Date.now();
    put(db.doc('ownerStorage/'+otherOwner),{plan:'month',paidUntil:publicationEpoch+86400000,publicationEpoch});
    for (let i=0;i<4;i++) put(db.collection('avatars').doc(profileIds[i]),{
      userId:i===0 ? uid : otherOwner, isPublic:i===1 || i===3, deleting:i===3, publicationEpoch,
      nickname:'private nickname', firstName:'Visible',firstNamePublic:true, avatarImageUrl:'hero', training:{documents:['private']},
    });
    const {Timestamp} = admin.firestore;
    for (const [source,field] of [['moments','acquiredAt'],['purchased_media','purchasedAt']]) {
      for (let i=0;i<30;i++) {
        const n=Math.floor(i/3)+1;
        put(user.collection(source).doc('item-'+i),{[field]:i%2===0 ? Timestamp.fromMillis(n) : n});
      }
    }
    for (let i=0;i<45;i++) {
      put(user.collection('transactions').doc('tx-'+i),{createdAt:Timestamp.fromMillis(i+1),
        type:i===0 ? 'media_purchase' : i===1 ? 'credit_spent' : i===2 ? 'media_purchase_duplicate' : i<15 ? 'service_refund' : 'credit_purchase'});
    }
    await seed.commit();
    const labels = await getMomentAvatarLabels.run({auth:{uid},data:{ids:[...profileIds,profileIds[0]]}});
    assert.deepEqual(labels,[{id:profileIds[0],name:'private nickname',image:'hero'},
      {id:profileIds[1],name:'Visible',image:'hero'}]);
    await assert.rejects(getMomentAvatarLabels.run({data:{ids:profileIds}}),{code:'unauthenticated'});
    await assert.rejects(getMomentAvatarLabels.run({auth:{uid},data:{ids:['x/y']}}),{code:'invalid-argument'});
    for (const [source,field] of [['moments','acquiredAt'],['purchased_media','purchasedAt']]) {
      const unique = new Set();
      for (const time of [false,true]) {
        const query = user.collection(source).where(field,'>=',time ? Timestamp.fromMillis(0) : 0)
          .where(field,'<=',time ? new Timestamp(253402300799,999999999) : 8640000000000000).orderBy(field,'desc');
        let batch = await query.limit(7).get();
        while (batch.size) {
          for (const doc of batch.docs) {
            assert.equal(doc.get(field) instanceof Timestamp,time);
            assert.equal(unique.has(doc.id),false);
            unique.add(doc.id);
          }
          batch = await query.startAfter(batch.docs.at(-1)).limit(7).get();
        }
      }
      assert.equal(unique.size,30);
    }
    const transactions = user.collection('transactions');
    const head = transactions.orderBy('createdAt','desc');
    const first = await head.limit(11).get();
    const older = head.startAfter(first.docs[9]).limit(11);
    const before = await older.get();
    const ids = page => page.docs.map(d => d.id);
    assert.deepEqual(ids(before).slice(0,2), ['tx-34','tx-33']);
    assert.equal(before.size,11);
    const newHead = transactions.doc('new-head');
    refs.push(newHead);
    const update = new Promise((resolve,reject) => {
      stopHistory = older.onSnapshot(snapshot => {
        if (snapshot.docs[0]?.get('status') === 'completed') resolve(snapshot);
      },reject);
    });
    await newHead.set({createdAt:Timestamp.fromMillis(1000),type:'credit_purchase'});
    await transactions.doc('tx-34').update({status:'completed'});
    const after = await update;
    assert.deepEqual(ids(after),ids(before));
    assert.equal(after.docs[0].get('status'),'completed');
    assert.equal((await head.limit(11).get()).docs[0].id,'new-head');
    const media = await head.where('type','in',['media_purchase','credit_spent','media_purchase_duplicate']).limit(11).get();
    assert.deepEqual(ids(media),['tx-2','tx-1','tx-0']);
    const serviceOnly = await head.startAfter(await transactions.doc('tx-14').get()).limit(11).get();
    assert.equal(serviceOnly.size,11);
    assert.equal(serviceOnly.docs.slice(0,10).every(d=>d.get('type')==='service_refund'),true);
  } finally {
    stopHistory?.();
    const clear=db.batch();
    refs.forEach(ref=>clear.delete(ref));
    await clear.commit();
    await app.delete();
  }
});
