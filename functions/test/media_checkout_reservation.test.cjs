const assert = require('node:assert/strict');
const {test} = require('node:test');
const {randomUUID} = require('node:crypto');
const admin = require('firebase-admin');
const {startMediaCheckout, cancelReservedCheckout, handleMediaPurchaseWebhook, expireMediaCheckout} = require('../lib/mediaCheckout');
const {buyMediaWithCredits} = require('../lib/mediaPurchase');
const {mediaKey} = require('../lib/mediaPricing');
const {localMediaStripe,localMediaSeller,localSaleRights} = require('./localMediaStripe.cjs');
const {declareFixtureMusicRights} = require('./music_rights_fixture.cjs');

test('typed reservation across card and credits', {skip:!process.env.FIRESTORE_EMULATOR_HOST}, async t => {
  assert.match(process.env.FIRESTORE_EMULATOR_HOST,/^(127\.0\.0\.1|localhost):\d+$/);
  admin.initializeApp({projectId:'demo-media-actions',storageBucket:'demo-media-actions.appspot.com'});
  const db=admin.firestore(), avatar=db.collection('avatars').doc(), seller=db.collection('users').doc();
  process.env.APP_URL='http://localhost';
  const party=localMediaSeller();
  const media=avatar.collection('images').doc('doc');
  assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST,/^(127\.0\.0\.1|localhost):\d+$/);
  const file=admin.storage().bucket().file('avatars/'+avatar.id+'/uploads/test');
  await file.save(Buffer.from('reserved original'));
  const original='gs://'+file.bucket.name+'/'+file.name;
  await Promise.all([avatar.set({userId:seller.id,isPublic:true}),seller.set({...party,walletVersion:2,creditsEarned:0}),
    db.doc('ownerStorage/'+seller.id).set({plan:'month',paidUntil:Date.now()+86400000}),
    media.set({...localSaleRights(seller.id),id:'legacy-id',url:'https://media.invalid/test',price:3,currency:'eur'})]);
  await declareFixtureMusicRights({sellerId:seller.id,avatarId:avatar.id,mediaType:'image',documentId:media.id,
    expectedUrl:'https://media.invalid/test'},{kind:'noMusic'});
  const list=avatar.collection('playlists').doc('list');
  await list.set({weeklySchedules:[{weekday:new Date().getUTCDay()||7}]});
  await Promise.all(['timelineItems','timelineAssets'].map(collection => list.collection(collection).doc('asset')
    .set({type:'image',mediaId:'legacy-id',mediaDocumentId:media.id,assetId:'asset',order:0})));
  const ref={avatarId:avatar.id,mediaType:'image',mediaId:'legacy-id',documentId:media.id,currency:'eur',sellerRevision:party.sellerDisclosure.revision,deliveryConsent:'digital-media-v1'};
  const local=localMediaStripe();
  async function buyer() {
    const user=db.collection('users').doc();
    await user.set({walletVersion:2,credits:2000});
    return {user,card:(data={})=>startMediaCheckout(user.id,{...ref,amount:300,...data},local.client),
      credit:(data={})=>buyMediaWithCredits(user.id,{...ref,price:3,...data},local.client)};
  }
  const account=party.stripeConnectAccountId;
  const complete=session=>handleMediaPurchaseWebhook(session,admin,local.client,account);
  const order=key=>db.collection('mediaCheckoutOrders').doc(key);
  try {
    await t.test('legacy return proves the buyer before waiting for a receipt',async()=>{
      const {verifyMediaCheckoutReturn}=require('../lib/mediaCheckout');
      const b=await buyer(), other=await buyer(), id='cs_older_bound';
      const check=(uid,expectedBuyerId=uid)=>verifyMediaCheckoutReturn.run({sessionId:id,expectedBuyerId},{auth:{uid,token:{}}});
      const old=order(mediaKey([randomUUID()]));
      assert.deepEqual(await check(b.user.id),{owned:false});
      await old.set({userId:b.user.id,sessionId:id});
      assert.deepEqual(await check(b.user.id),{owned:true});
      assert.deepEqual(await check(other.user.id),{owned:false});
      await assert.rejects(check(other.user.id,b.user.id),e=>e.code==='permission-denied');
      await old.update({expired:true});
      assert.deepEqual(await check(b.user.id),{owned:false});
      await b.user.collection('transactions').doc(id).set({type:'media_payment_declined',userId:b.user.id,stripeSessionId:id});
      assert.deepEqual(await check(b.user.id),{owned:true});
      await db.doc('accountErasures/'+b.user.id).set({phase:'done'});
      assert.deepEqual(await check(b.user.id),{owned:false});
    });
    await t.test('external original cannot create a payable session or debit credits',async()=>{
      const b=await buyer(),count=local.sessions.size;
      await assert.rejects(b.card(),/Originaldatei/);
      await assert.rejects(b.credit(),/Originaldatei/);
      assert.equal(local.sessions.size,count);
      assert.equal((await b.user.get()).get('credits'),2000);
    });
    await media.update({url:original});
    await declareFixtureMusicRights({sellerId:seller.id,avatarId:avatar.id,mediaType:'image',documentId:media.id,expectedUrl:original},{kind:'noMusic'});
    await t.test('legacy card checkout return follows its actual buyer ledger through settlement and replay', {timeout:30000}, async t=>{
      const {readFileSync}=require('node:fs'), {join}=require('node:path'), vm=require('node:vm');
      const {verifyMediaCheckoutReturn}=require('../lib/mediaCheckout');
      // Use a session ID in the form accepted by real return URLs.
      const sessions=local.adapter.checkout.sessions,create=sessions.create;
      t.mock.method(sessions,'create',async(params,options)=>{
        const row=await create(params,options), id=row.id.replaceAll('-','');
        local.sessions.delete(row.id);
        local.keys.set(options.idempotencyKey,id);
        Object.assign(row,{id,url:'https://checkout.invalid/'+id});
        local.sessions.set(id,row);
        return {...row};
      });
      const b=await buyer(), other=await buyer(), {sessionId:id}=await b.card();
      const verify=uid=>verifyMediaCheckoutReturn.run({sessionId:id,expectedBuyerId:uid},{auth:{uid,token:{}}});
      assert.deepEqual(await verify(b.user.id),{owned:true});
      assert.deepEqual(await verify(other.user.id),{owned:false});
      const client=readFileSync(join(__dirname,'../../web/promotion-client.js'),'utf8');
      const watch=client.slice(client.indexOf('export function watchMediaReceipt'),client.indexOf('const previewPort=')).replace('export ','');
      const page=readFileSync(join(__dirname,'../../web/promotion-page.js'),'utf8').replace(/^import .*$/gm,'');
      const node=()=>({append(){},replaceChildren(){},addEventListener(){},removeAttribute(){}});
      const labels=JSON.parse(readFileSync(join(__dirname,'../../assets/lang/de.json'),'utf8'));
      const listeners=new Set();
      t.after(()=>{for(const stop of listeners)stop();});
      async function open(uid){
        let render;
        const urls=[],messages=[],window=new EventTarget();
        window.setTimeout=()=>{};
        const first=Promise.withResolvers(),confirmed=Promise.withResolvers();
        const scope={window,URLSearchParams,el:node,node,actionLink:node,status:text=>messages.push(text),
          app:{},getFirestore:()=>db,doc:(store,...parts)=>store.doc(parts.join('/')),
          onSnapshot(ref,send){
            assert.equal(ref.path,'users/'+uid+'/transactions/'+id);
            const stop=ref.onSnapshot(snapshot=>{
              send(snapshot);
              first.resolve(snapshot.exists);
              if(snapshot.exists)confirmed.resolve(snapshot);
            },error=>{first.reject(error);confirmed.reject(error);});
            listeners.add(stop);
            return ()=>{stop();listeners.delete(stop);};
          },
          login:callback=>{render=callback;},watchLogin:callback=>{render=callback;},bindLandingMedia(){},
          shopProject:'demo',openCart(){},localStorage:{getItem:()=>null},sessionStorage:{getItem:()=>null},
          preferredLandingLanguage:()=>'de',supportedLandingLocale:()=>null,landingDirection:()=>'ltr',landingCatalog:async()=>labels,
          location:{search:'?campaign=summer&media_session='+id+'&order=direct',pathname:'/promotion.html'},
          history:{replaceState:(_,__,url)=>urls.push(url)},
          document:{body:{classList:{remove(){}}},documentElement:{classList:{contains:()=>false}},querySelector:()=>null,addEventListener(){},querySelectorAll:()=>[],createTextNode:node},
          call:async()=>({upcoming:true,start:Date.now()+10000,page:{title:'Summer'}})};
        vm.runInNewContext(watch+'\n'+page,scope);
        const previous=listeners.size;
        await render({uid},()=>true);
        assert.equal(listeners.size,previous+1);
        return {exists:await first.promise,confirmed:confirmed.promise,urls,messages};
      }
      const visitor=await open(other.user.id), pending=await open(b.user.id);
      assert.equal(visitor.exists,false);
      assert.equal(pending.exists,false);
      const paid=local.pay(id);
      await complete(paid);
      const ledger=await pending.confirmed;
      assert.equal(ledger.get('userId'),b.user.id);
      assert.equal(ledger.get('stripeSessionId'),id);
      assert.equal(ledger.get('type'),'media_purchase');
      assert.equal(ledger.get('status'),'completed');
      assert.deepEqual(pending.urls,['/promotion.html?campaign=summer']);
      assert.match(pending.messages.at(-1),/Zahlung bestätigt/);
      assert.deepEqual(await verify(b.user.id),{owned:true});
      assert.deepEqual(await verify(other.user.id),{owned:false});
      await complete(paid);
      const restored=await open(b.user.id);
      assert.equal(restored.exists,true);
      assert.deepEqual(restored.urls,pending.urls);
      assert.deepEqual(visitor.urls,[]);
      assert.equal((await b.user.collection('transactions').get()).size,1);
      const moment=await b.user.collection('moments').doc(id).get();
      assert.equal(moment.get('receiptId'),ledger.get('receiptId'));
      assert.equal(moment.get('copyPending'),false);
      assert.equal((await b.credit()).momentId,id);
    });
    await t.test('two request IDs share one payable session, paid return and original webhook retry',async()=>{
      const b=await buyer(), count=local.sessions.size;
      const guard=db.doc('creditPackageOrders/'+b.user.id);
      await guard.set({deletionUntil:Date.now()+60000});
      await assert.rejects(b.card(),{code:'failed-precondition'});
      await assert.rejects(b.credit(),{code:'failed-precondition'});
      assert.equal(local.sessions.size,count);
      await guard.delete();
      const [left,right]=await Promise.all([b.card({requestId:'one'}),b.card({requestId:'two'})]);
      assert.equal(left.sessionId,right.sessionId);
      assert.equal(left.orderKey,right.orderKey);
      assert.equal(local.sessions.size,count+1);
      const {assertDeletableAccount}=require('../lib/avatarDeletion');
      const check=()=>db.runTransaction(tx=>assertDeletableAccount(tx,b.user.id));
      await assert.rejects(check(),{code:'failed-precondition'});
      const paid=local.pay(left.sessionId);
      const {ownsStripeSession}=require('../lib/stripeEnvironment');
      assert.equal(await ownsStripeSession(paid,local.adapter,account),true);
      assert.equal(await ownsStripeSession({...paid,id:'cs_other_same_seller'},local.adapter,account),false);
      assert.equal(await ownsStripeSession(paid,local.adapter,'acct_other'),false);
      await handleMediaPurchaseWebhook(paid,admin,local.client);
      await handleMediaPurchaseWebhook(paid,admin,local.client,'acct_other');
      assert.equal((await b.user.collection('transactions').get()).size,0);
      const receipt=await b.card();
      assert.equal(receipt.alreadyPaid,true);
      assert.equal(receipt.url,null);
      assert.equal((await b.credit()).momentCreated,false);
      await Promise.all([complete(paid),complete(paid)]);
      await check();
      assert.equal((await b.user.get()).get('credits'),2000);
      assert.equal((await b.user.collection('moments').get()).size,1);
      assert.equal((await b.user.collection('transactions').get()).size,1);
      assert.equal(local.refunds.size,0);
    });
    await t.test('Premium expiry blocks new purchases while an existing card checkout, receipt and download survive',async()=>{
      const term=db.doc('ownerStorage/'+seller.id);
      const [inFlight,fresh]=await Promise.all([buyer(),buyer()]);
      const locked=err=>err.code==='failed-precondition'&&err.details?.reason==='gallery_media_unavailable';
      await media.update({storageTier:'premium',storageTierOwner:seller.id});
      try{
        const first=await inFlight.card(), count=local.sessions.size;
        await term.update({paidUntil:Date.now()-1});
        await assert.rejects(fresh.card({storageTier:'basic'}),locked);
        await assert.rejects(fresh.credit({reserved:true}),locked);
        assert.equal((await fresh.user.get()).get('credits'),2000);
        assert.equal((await fresh.user.collection('moments').get()).size,0);
        assert.equal((await inFlight.card()).sessionId,first.sessionId);
        assert.equal(local.sessions.size,count);
        const paid=local.pay(first.sessionId);
        assert.equal((await inFlight.card()).alreadyPaid,true);
        await complete(paid);
        assert.equal((await inFlight.credit()).momentCreated,false);
        assert.equal((await inFlight.user.collection('transactions').get()).size,1);
        const uid=inFlight.user.id,{libraryRef}=require('../lib/libraryDelivery');
        const {campaignFile}=require('../lib/campaignDownloads');
        const file={order:libraryRef(uid,paid.id).id,index:0};
        const {attempt}=await campaignFile(uid,{...file,action:'begin'});
        const chunk=await campaignFile(uid,{...file,action:'chunk',attempt,offset:0});
        assert.equal(Buffer.from(chunk.bytes,'base64').toString(),'reserved original');
        await term.update({paidUntil:Date.now()+86400000});
        assert.equal((await fresh.credit()).momentCreated,true);
      }finally{
        await term.update({paidUntil:Date.now()+86400000});
        await media.update({storageTier:admin.firestore.FieldValue.delete(),storageTierOwner:admin.firestore.FieldValue.delete()});
      }
    });
    await t.test('switch to credits expires open card before one debit; credit/card race cannot charge twice',async()=>{
      const b=await buyer(), card=await b.card();
      await b.credit();
      assert.throws(()=>local.pay(card.sessionId),/already closed/);
      assert.equal((await b.user.get()).get('credits'),1700);
      await assert.rejects(b.card(),/already purchased/);
      const c=await buyer();
      const [launched,bought]=await Promise.allSettled([c.card(),c.credit()]);
      assert.equal(bought.status,'fulfilled');
      if (launched.status==='fulfilled') assert.throws(()=>local.pay(launched.value.sessionId),/already closed/);
      assert.equal((await c.user.get()).get('credits'),1700);
      assert.equal((await c.user.collection('moments').get()).size,1);
    });
    await t.test('card wins race during cancellation and repeated webhooks preserve original charge',async()=>{
      const b=await buyer(), card=await b.card();
      const expire=local.adapter.checkout.sessions.expire;
      local.adapter.checkout.sessions.expire=async id=>{local.pay(id);throw Error('paid concurrently');};
      try {assert.equal((await b.credit()).momentCreated,false);} finally {local.adapter.checkout.sessions.expire=expire;}
      assert.equal((await b.user.get()).get('credits'),2000);
      await complete(local.sessions.get(card.sessionId));
      assert.equal((await b.user.collection('transactions').get()).size,1);
      assert.equal(local.refunds.size,0);
    });
    await t.test('confirmed cancellation, automatic expiry, price change, delayed old event and new order',async()=>{
      const b=await buyer(), first=await b.card();
      await assert.rejects(cancelReservedCheckout(seller.id,first,local.client),/Unknown checkout/);
      assert.equal((await cancelReservedCheckout(b.user.id,first,local.client)).paid,false);
      assert.equal(local.sessions.get(first.sessionId).status,'expired');
      const next=await b.card(), expired=await local.adapter.checkout.sessions.expire(next.sessionId,{}, {stripeAccount:account});
      const newer=await b.card();
      assert.notEqual(next.sessionId,newer.sessionId);
      await expireMediaCheckout(expired,account);
      assert.equal((await b.card()).sessionId,newer.sessionId);
      await media.update({price:4});
      try {
        await assert.rejects(b.card(),/MEDIA_PRICE_CHANGED/);
        const changed=await b.card({amount:400});
        assert.equal(local.sessions.get(newer.sessionId).status,'expired');
        assert.notEqual(changed.sessionId,newer.sessionId);
        assert.equal(local.sessions.get(changed.sessionId).amount_total,400);
      } finally {await media.update({price:3});}
    });
    await t.test('lost create/expire response and temporary Stripe outage recover; held lock prevents debit',async()=>{
      const b=await buyer(), implementation=local.adapter.checkout.sessions;
      const create=implementation.create;
      implementation.create=async (...args)=>{await create(...args);throw Error('network after create');};
      const count=local.sessions.size;
      try {await assert.rejects(b.card(),/network/);} finally {implementation.create=create;}
      const resumed=await b.card({requestId:'unrelated'});
      assert.equal(local.sessions.size,count+1);
      const expire=implementation.expire;
      implementation.expire=async ()=>{throw Error('temporary outage');};
      try {await assert.rejects(b.credit(),/temporary outage/);} finally {implementation.expire=expire;}
      assert.equal((await b.user.get()).get('credits'),2000);
      implementation.expire=async (...args)=>{await expire(...args);throw Error('response lost');};
      try {await b.credit();} finally {implementation.expire=expire;}
      assert.equal((await b.user.get()).get('credits'),1700);
      assert.equal(local.sessions.get(resumed.sessionId).status,'expired');
    });
    await t.test('old request-bound order for same document closes safely before credit purchase',async()=>{
      const b=await buyer(), first=await b.card();
      const oldRef=order(first.orderKey);
      const slot=mediaKey([b.user.id,mediaKey([avatar.id,'image',media.id])]);
      await db.collection('mediaCheckoutReservations').doc(slot).delete();
      await oldRef.update({started:admin.firestore.FieldValue.delete(),prepared:admin.firestore.FieldValue.delete(),
        sessionId:admin.firestore.FieldValue.delete()});
      await b.credit();
      assert.equal(local.sessions.get(first.sessionId).status,'expired');
      assert.equal((await b.user.get()).get('credits'),1700);
    });
    await t.test('confirmed incoming duplicate is recorded and refunded once; original, replay and ambiguous receipts are preserved',async()=>{
      const b=await buyer(), first=await b.card(), paid=local.pay(first.sessionId);
      await complete(paid);
      const receiptRefs=b.user.collection('purchased_media');
      const original=(await receiptRefs.get()).docs[0];
      const originalData=original.data();
      async function incoming(uid) {
        const key=mediaKey([randomUUID()]), id='cs_duplicate_'+randomUUID();
        await order(key).set({...((await order(first.orderKey).get()).data()),orderKey:key,userId:uid,sessionId:id,fulfilled:false});
        local.sessions.set(id,{...paid,id,status:'open',payment_status:'unpaid',metadata:{...paid.metadata,orderKey:key,userId:uid}});
        return local.pay(id);
      }
      const second=await incoming(b.user.id);
      const {create}=local.adapter.refunds;
      local.adapter.refunds.create=async (...args)=>{await create(...args);throw Error('lost refund response');};
      try {await assert.rejects(complete(second),/lost refund response/);} finally {local.adapter.refunds.create=create;}
      await Promise.all([complete(second),complete(second),complete(paid)]);
      assert.equal(local.refunds.size,1);
      assert.equal((await b.user.collection('transactions').doc(second.id).get()).get('status'),'duplicate_refunded');
      assert.equal((await b.user.collection('transactions').doc(first.sessionId).get()).get('status'),'completed');
      assert.deepEqual((await original.ref.get()).data(),originalData);
      assert.equal((await b.user.collection('moments').get()).size,1);
      const c=await buyer();
      await c.credit();
      const againstCredit=await incoming(c.user.id);
      await complete(againstCredit);
      assert.equal(local.refunds.size,2);
      assert.equal((await c.user.collection('moments').get()).size,1);
      assert.equal((await c.user.get()).get('credits'),1700);
      const legacy=await buyer();
      await legacy.user.collection('purchased_media').doc('legacy-id').set({avatarId:avatar.id,type:'image'});
      const unknown=await incoming(legacy.user.id);
      await complete(unknown);
      assert.equal((await legacy.user.collection('transactions').doc(unknown.id).get()).get('status'),'duplicate_review');
      assert.equal(local.refunds.size,2);
      const {reconcileSaleEvent}=require('../lib/mediaSettlementAdjustments');
      for (const [interim,final] of [['pending','succeeded'],['requires_action','succeeded'],['pending','failed']]) {
        const late=await incoming(b.user.id);
        const ledger=b.user.collection('transactions').doc(late.id);
        const reservation=db.collection('mediaDirectFeeReservations').doc(late.metadata.orderKey);
        await reservation.create({state:'reserved',account});
        local.adapter.refunds.create=async (...args)=>{
          const created=await create(...args);
          const stored=[...local.refunds.values()].find(r=>r.id===created.id);
          stored.status=interim;
          return {...stored};
        };
        try {await assert.rejects(complete(late),/Refund pending/);} finally {local.adapter.refunds.create=create;}
        const saved=[...local.refunds.values()].find(r=>r.metadata.mediaSessionId===late.id);
        const event={account,type:'refund.updated',data:{object:{...saved}}};
        assert.equal((await ledger.get()).get('status'),'duplicate_refund_pending');
        assert.equal((await reservation.get()).get('state'),'reserved');
        saved.status=final;
        await reconcileSaleEvent({...event,account:'acct_unrelated'},local.adapter);
        assert.equal((await ledger.get()).get('status'),'duplicate_refund_pending');
        await Promise.all([reconcileSaleEvent(event,local.adapter),reconcileSaleEvent(event,local.adapter)]);
        assert.equal((await ledger.get()).get('status'),final==='succeeded'?'duplicate_refunded':'duplicate_review');
        assert.equal((await reservation.get()).get('state'),final==='succeeded'?'released':'reserved');
        assert.equal((await b.user.collection('moments').get()).size,1);
        assert.deepEqual((await original.ref.get()).data(),originalData);
      }
    });
    await t.test('full direct refund withdraws only the purchased copy, including a lost final response and a legacy library row',async()=>{
      const {campaignFile}=require('../lib/campaignDownloads');
      const {libraryRef,libraryClaim,resolveLibraryFile}=require('../lib/libraryDelivery');
      const {getMediaTimelineOffers}=require('../lib/mediaTimeline');
      const {recordMomentDownload}=require('../lib/mediaPurchase');
      const {CRC32C}=require('@google-cloud/storage');
      const b=await buyer(),uid=b.user.id,first=await b.card(),paid=local.pay(first.sessionId);
      await complete(paid);
      const receipt=(await b.user.collection('purchased_media').get()).docs[0];
      const library=libraryRef(uid,paid.id),moment=b.user.collection('moments').doc(paid.id);
      const args={index:0,order:library.id},ctx={auth:{uid,token:{}}};
      const offers=()=>getMediaTimelineOffers.run({avatarId:avatar.id},ctx);
      const charge=(await seller.collection('sales').doc(paid.id).get()).get('chargeId');
      const apply=async(i,amount)=>{
        const id='re_'+first.orderKey+'_'+i;
        const refund={id,object:'refund',charge,amount,status:'succeeded',currency:'eur',balance_transaction:{
          id:'txn_'+id,type:'refund',currency:'eur',amount:-amount,fee:0,fee_details:[]}};
        const client={...local.adapter,refunds:{retrieve:async()=>refund}};
        const event={id:'evt_'+id,type:'refund.updated',account,data:{object:refund}};
        await require('../lib/mediaSettlementAdjustments').reconcileSaleEvent(event,client);
      };
      assert.equal((await library.get()).get('stagedOrderKey'),first.orderKey);
      const legacy={stagedOrderKey:admin.firestore.FieldValue.delete()};
      await library.update({...legacy,maxDownloads:1});
      await moment.update(legacy);
      const copy=admin.storage().bucket().file((await library.get()).get('path'));
      const originalToken=(await copy.getMetadata())[0].metadata.firebaseStorageDownloadTokens;
      assert.ok(originalToken);
      const oldLink=()=>fetch('http://'+process.env.FIREBASE_STORAGE_EMULATOR_HOST+'/v0/b/'+copy.bucket.name+
        '/o/'+encodeURIComponent(copy.name)+'?alt=media&token='+encodeURIComponent(originalToken));
      assert.ok((await oldLink()).ok);
      await apply(1,50);
      await apply(1,50);
      assert.equal((await offers()).length,0);
      assert.ok(await libraryClaim(uid,library.id));
      assert.ok((await copy.getMetadata())[0].metadata.firebaseStorageDownloadTokens===originalToken);
      const {attempt,recoveryKey}=await campaignFile(uid,{...args,action:'begin'});
      const chunk={...args,attempt,action:'chunk',offset:0};
      const crc=new CRC32C();
      crc.update(Buffer.from((await campaignFile(uid,chunk)).bytes,'base64'));
      const ack={...args,action:'finish',attempt,crc32c:crc.toString()};
      assert.ok((await campaignFile(uid,ack)).recoveryKey===recoveryKey);
      const delivered=(await receipt.ref.get()).data();
      await apply(2,250);
      assert.equal((await order(first.orderKey).get()).get('buyerAccessRevoked'),true);
      assert.equal((await offers()).length,1);
      const meta=(await copy.getMetadata())[0].metadata;
      assert.equal(meta.hauauAccessRevoked,'true');
      const oldResponse=await oldLink();
      const tokens=String(meta.firebaseStorageDownloadTokens||'').split(',');
      assert.deepEqual({oldToken:tokens.includes(originalToken),oldUrl:oldResponse.ok},{oldToken:false,oldUrl:false});
      assert.equal(await libraryClaim(uid,library.id),null);
      await assert.rejects(campaignFile(uid,ack));
      await assert.rejects(campaignFile(uid,chunk));
      await assert.rejects(campaignFile(uid,{...args,action:'begin'}));
      await assert.rejects(resolveLibraryFile(uid,{id:paid.id,collection:'moments'}),/purchase-revoked/);
      await assert.rejects(resolveLibraryFile(uid,{id:receipt.id,collection:'purchased_media'}),/purchase-revoked/);
      await assert.rejects(recordMomentDownload.run({...ref,userId:uid,id:paid.id,collection:'moments'},ctx),{code:'permission-denied'});
      const again=await b.card();
      assert.notEqual(again.sessionId,paid.id);
      await complete(local.pay(again.sessionId));
      await apply(2,250);
      await complete(paid);
      assert.equal((await offers()).length,0);
      await assert.rejects(b.credit({deliveryOnly:true,receiptId:receipt.id}),{code:'permission-denied'});
      assert.ok(await libraryClaim(uid,libraryRef(uid,again.sessionId).id));
      assert.equal((await b.user.collection('purchased_media').get()).size,2);
      assert.deepEqual((await receipt.ref.get()).data(),delivered);
    });
  } finally {await admin.app().delete();}
});
