import * as admin from 'firebase-admin';
import type Stripe from 'stripe';
import {splitCartAmount} from './campaignCartAmounts';
import {earnedBalance, mediaCommission, postSellerFunds} from './marketWallet';
import {walletAmount, walletChanges} from './centWallet';
import {ownsStripeSession} from './stripeEnvironment';
import {connectTransferRef} from './mediaConnectSettlement';
import {syncDuplicateRefund,syncSignedMusicRefund} from './mediaDuplicatePayment';
import {reconcileDirectCharge} from './mediaDirectAdjustments';
import {platformCartAdjustment} from './mediaPlatformCartAdjustments';
import {reviewInvoiceAdjustment,reviewPackageDispute,reviewYearAdjustment} from './billingAdjustmentReviews';

const idOf = (value: string | {id:string} | null) => typeof value === 'string' ? value : value?.id;

// An order may be partially refunded more than once. Allocate cumulative
// movements so the last refunded cent reconciles with the original purchase.
async function splitEuroMovement(route:FirebaseFirestore.DocumentReference,row:Stripe.BalanceTransaction,weights:number[],processing:boolean){
  if(row.currency!=='eur'||!Number.isSafeInteger(row.amount)||!Number.isSafeInteger(row.fee))throw Error('Invalid euro settlement');
  return route.firestore.runTransaction(async tx=>{
    const allocation=route.collection('allocations').doc(row.id);
    const [previous,order]=await tx.getAll(allocation,route);
    if(previous.exists)return {shares:previous.get('shares') as number[],fees:previous.get('fees') as number[]|undefined};
    const before=Number(order.get('grossChange')||0),after=before+row.amount;
    const prior=splitCartAmount(before,weights);
    const shares=splitCartAmount(after,weights).map((n,i)=>n-prior[i]);
    const feeBefore=Number(order.get('stripeFeeChange')||0),priorFees=splitCartAmount(feeBefore,weights);
    const fees=splitCartAmount(feeBefore+row.fee,weights).map((n,i)=>n-priorFees[i]);
    tx.create(allocation,{shares,fees,amount:row.amount,fee:row.fee,currency:row.currency});
    tx.update(route,{grossChange:after,...(processing&&{processingChange:admin.firestore.FieldValue.increment(shares[shares.length-1])}),
      stripeFeeChange:admin.firestore.FieldValue.increment(row.fee)});
    return {shares,fees};
  });
}

async function applyMovements(route: FirebaseFirestore.DocumentReference,
    amounts: Stripe.BalanceTransaction[], refund: boolean, confirmedGhostRefund=0) {
  const settlement=(await route.get()).data();
  const parts=settlement?.cartLines as {id:string;weight:number}[]|undefined;
  if(parts?.length){
    const weights=parts.map(line=>line.weight);
    const allocated:Awaited<ReturnType<typeof splitEuroMovement>>[]=[];
    if(settlement?.processingCents||settlement?.connectSettlementVersion===1)
      for(const row of amounts)allocated.push(await splitEuroMovement(route,row,
        settlement?.processingCents?[...weights,settlement.processingCents]:weights,!!settlement?.processingCents));
    for(let i=0;i<parts.length;i++){
      const adjusted=amounts.map((row,k)=>({...row,amount:allocated[k]?.shares[i]??splitCartAmount(row.amount,weights)[i],
        fee:settlement?.processingCents?0:allocated[k]?.fees?.[i]??splitCartAmount(row.fee,weights)[i]}));
      await applyMovements(route.collection('lines').doc(parts[i].id),adjusted,refund);
    }
    return;
  }
  const unique = [...new Map(amounts.map(row => [row.id, row])).values()];
  if (!unique.length) return;
  if (unique.some(row => row.currency !== 'eur' || !Number.isSafeInteger(row.amount) || !Number.isSafeInteger(row.fee))) {
    throw Error('Non-EUR or invalid seller settlement');
  }
  await route.firestore.runTransaction(async tx => {
    const original = (await tx.get(route)).data();
    if (!original) throw Error('Sale settlement not recorded');
    const seller = route.firestore.collection('users').doc(original.sellerId);
    const sale = seller.collection('sales').doc(original.saleId);
    const movements = unique.map(row => route.collection('movements').doc(row.id));
    const [account, ...prior] = await tx.getAll(seller, ...movements);
    if (!account.exists) throw Error('Seller account unavailable');
    const fresh = unique.filter((_, i) => !prior[i].exists);
    // A succeeded update can arrive after the provisional balance movement, or
    // after an earlier partial refund. Never grant a new copy after full refund.
    if (original.notBefore && confirmedGhostRefund>0 && confirmedGhostRefund===original.gross &&
        original.buyerAccessRevoked!==true) tx.update(route,{buyerAccessRevoked:true});
    if (!fresh.length) return;
    const connect=original.payoutMethod==='stripe_connect';
    let grossChange = original.grossChange, refundFee = original.refundFee;
    const now = admin.firestore.FieldValue.serverTimestamp();
    for (const row of fresh) {
      grossChange += row.amount;
      if (refund||connect) refundFee += row.fee;
      tx.create(route.collection('movements').doc(row.id), {source:idOf(row.source as string | {id:string} | null) ?? null,
        amount:row.amount, stripeFee:row.fee, kind:row.type, createdAt:now});
    }
    const retained = Math.max(0, Math.min(original.gross, original.gross + grossChange));
    const platformFee = original.notBefore && retained ? Math.ceil(Math.max((original.minimumFeeCents??0)*10000,retained*original.commissionBps)/10000) : mediaCommission(retained, original.minimumFeeCents ?? 0,original.commissionBps);
    // Payment reversals alone are not a licensor credit note.
    const reserve=original.licenseReserveCents??0;
    const tax=original.merchantTaxCents?Math.round(original.merchantTaxCents*retained/original.gross):0;
    const net = retained - platformFee - original.saleFee - refundFee-reserve-tax;
    const correction = net - original.net;
    tx.update(route, {grossChange, refundFee, net});
    const reversedGross = original.gross - retained;
    tx.update(sale, {settlementStatus: !retained ? 'reversed' : reversedGross ? 'adjusted' : 'settled',
      reversedGrossCents:reversedGross, adjustedPlatformFeeCents:platformFee, adjustedStripeFeeCents:original.saleFee+refundFee,
      ...(original.merchantTaxCents!=null&&{adjustedMerchantTaxCents:tax}),
      adjustedLicenseReserveCents:reserve,netCents:net,sellerEarnings:net/100, updatedAt:now});
    if (correction) {
      if(connect){
        tx.update(connectTransferRef(seller.id,original.saleId),{targetNet:net,nextAttemptAt:Date.now()});
        tx.update(sale,{transferStatus:'pending',uncoveredCents:Math.max(0,-net)});
      }
      const funds = connect?null:postSellerFunds(account.data()!, correction);
      tx.update(seller, {...funds?.changes, totalEarnings:admin.firestore.FieldValue.increment(correction/100)});
      tx.create(seller.collection('transactions').doc('adj_'+fresh[0].id+(route.parent.id==='lines'?'_'+route.id:'')), {type:connect?'media_connect_adjustment':'wallet_adjustment',
        action:correction < 0 ? 'sale_reversal' : 'sale_reinstated', credits:funds?.walletDelta??0, creditUnit:'cent',
        sellerAdjustmentCents:correction, saleId:original.saleId, userId:seller.id, status:'completed', createdAt:now});
    }
  });
}

async function applyRefund(stripe: Stripe, route: FirebaseFirestore.DocumentReference, id: string) {
  const refund = await stripe.refunds.retrieve(id, {expand:['balance_transaction','failure_balance_transaction']});
  if (idOf(refund.charge) !== route.id) throw Error('Refund charge mismatch');
  const amounts = [refund.balance_transaction, refund.failure_balance_transaction].filter((row): row is Stripe.BalanceTransaction =>
    typeof row === 'object' && row !== null);
  if (refund.status === 'succeeded' && !refund.balance_transaction) throw Error('Refund settlement pending');
  if (refund.status === 'failed' && refund.balance_transaction && !refund.failure_balance_transaction) throw Error('Refund reversal pending');
  const sale=await route.get();
  if(sale.get('platformBasket'))return platformCartAdjustment(route,refund,amounts);
  let confirmed=0;
  if(sale.get('notBefore') && refund.status==='succeeded' && !sale.get('buyerAccessRevoked')){
    if (!amounts.length) throw Error('GHOST balance movement pending');
    const seen=new Set<string>();
    for await(const part of stripe.refunds.list({charge:route.id,limit:100})){
      if(part.status!=='succeeded'||seen.has(part.id))continue;
      if(idOf(part.charge)!==route.id || part.currency!=='eur' || !Number.isSafeInteger(part.amount) || part.amount<=0)
        throw Error('GHOST refund mismatch');
      confirmed+=part.amount;
      seen.add(part.id);
    }
    if(!seen.has(id) || confirmed>sale.get('gross'))throw Error('GHOST refund total pending');
  }
  await applyMovements(route, amounts, true,confirmed);
}

async function applyDispute(stripe: Stripe, route: FirebaseFirestore.DocumentReference, id: string) {
  const dispute = await stripe.disputes.retrieve(id);
  if (idOf(dispute.charge) !== route.id) throw Error('Dispute charge mismatch');
  if((await route.get()).get('platformBasket'))await platformCartAdjustment(route,dispute,dispute.balance_transactions);
  else await applyMovements(route, dispute.balance_transactions, false);
}

// Both signed webhooks can see the same refund. Reading the same receipt and
// refund record as checkout serializes a refund that arrives before booking.
export async function reconcilePackageRefund(session: Stripe.Checkout.Session, charge: Stripe.Charge) {
  const md = session.metadata;
  if (md?.type !== 'credits_purchase' || session.mode !== 'payment' ||
      !md.userId || md.userId.includes('/') || session.client_reference_id !== md.userId ||
      !/^cs_[A-Za-z0-9_]+$/.test(session.id) || !charge.paid || !charge.refunded ||
      !charge.amount || charge.amount_refunded !== charge.amount ||
      session.amount_total !== charge.amount || session.currency !== charge.currency ||
      !charge.payment_intent || idOf(session.payment_intent) !== idOf(charge.payment_intent)) return;
  const db = admin.firestore(), user = db.collection('users').doc(md.userId);
  const transactions = user.collection('transactions');
  const adjustment = transactions.doc('adj_refund_' + session.id);
  const review = db.collection('creditBookingReviews').doc(adjustment.id);
  const awaiting = await db.runTransaction(async tx => {
    const [receipt, prior, pending, profile] = await tx.getAll(transactions.doc(session.id), adjustment, review, user);
    if (prior.exists) {
      if (prior.get('type') !== 'wallet_adjustment' || prior.get('action') !== 'package_refund' ||
          prior.get('userId') !== user.id || prior.get('stripeSessionId') !== session.id ||
          prior.get('chargeId') !== charge.id) throw Error('Package adjustment mismatch');
      return false;
    }
    if (pending.exists && pending.get('reason')!=='refund_before_booking') return false;
    const stamp = admin.firestore.FieldValue.serverTimestamp();
    const audit = {userId:user.id, stripeSessionId:session.id, chargeId:charge.id, createdAt:stamp};
    const intent=idOf(charge.payment_intent);
    if (pending.exists && (pending.get('userId')!==user.id || pending.get('stripeSessionId')!==session.id ||
        pending.get('chargeId')!==charge.id || pending.get('paymentIntent')!==intent ||
        pending.get('amount')!==charge.amount || pending.get('currency')!==charge.currency))
      throw Error('Package refund binding mismatch');
    if (!receipt.exists && ['2','3'].includes(md.bookingVersion)) {
      if (!pending.exists) tx.create(review,{...audit,sessionId:session.id,paymentIntent:intent,
        amount:charge.amount,currency:charge.currency,reason:'refund_before_booking'});
      return true;
    }
    const cents = receipt.get('credits') * (receipt.get('creditUnit') === 'cent' ? 1 : 10);
    const data = profile.data();
    const matches = receipt.exists && receipt.get('type') === 'credit_purchase' &&
      receipt.get('userId') === user.id && receipt.get('stripeSessionId') === session.id &&
      receipt.get('status') === 'completed' && receipt.get('paymentIntent') &&
      idOf(receipt.get('paymentIntent')) === idOf(charge.payment_intent) &&
      receipt.get('currency') === charge.currency && receipt.get('amount') === charge.amount &&
      receipt.get('credits') === Number(md.credits) && Number.isSafeInteger(cents) && cents > 0;
    if (!matches || !data || walletAmount(data) - earnedBalance(data) < cents ||
        walletAmount(data,'creditsPurchased') < cents) {
      // No automatic debit of seller earnings or an ambiguous historical wallet.
      const reason=matches ? 'refund_balance_review' : 'refund_receipt_review';
      if (pending.exists) tx.update(review,{reason});
      else tx.create(review, {...audit, sessionId:session.id, reason});
      if (receipt.get('type') === 'credit_purchase' && receipt.get('stripeSessionId') === session.id &&
          receipt.get('status') === 'completed') tx.update(receipt.ref,{packageRefundStatus:'refund_review'});
      return false;
    }
    tx.update(user, walletChanges(data, {credits:-cents, creditsPurchased:-cents}));
    tx.create(adjustment, {...audit, type:'wallet_adjustment', action:'package_refund',
      status:'refunded', credits:-cents, creditUnit:'cent'});
    tx.update(receipt.ref, {packageRefundStatus:'refunded', refundAdjustment:adjustment.id, refundedAt:stamp});
    if (pending.exists) tx.update(review,{resolvedAt:stamp});
    return false;
  });
  if (awaiting) {
    // The marker is already committed. A concurrent browser return observes it
    // even if this worker stops here and Stripe never repeats the refund.
    if (session.status!=='complete' || session.payment_status!=='paid') throw Error('Awaiting package booking');
    await (await import('./stripeCheckout')).settleCreditsShopSession(session);
  }
}

export async function reconcileSaleEvent(event: Stripe.Event, stripe: Stripe) {
  const object = event.data.object;
  const account=event.account;
  if(object.object==='refund'&&object.metadata?.musicSessionId){
    if(account){
      const db=admin.firestore(),id=object.metadata.musicSessionId;
      const receipts=await Promise.all([db.collection('mediaCheckoutOrders').where('sessionId','==',id).limit(1).get(),
        db.collection('campaignMediaOrders').where('session','==',id).limit(1).get()]);
      if(!receipts.some(q=>q.docs[0]?.get('stripeAccount')===account))return;
    }
    const cart=await syncSignedMusicRefund(stripe,object,account);
    if(cart)await (await import('./campaignCart')).updateCartMusicRefund(cart,stripe,account);
    return;
  }
  let charge: string | undefined;
  if (object.object === 'refund') charge = idOf(object.charge);
  else if (object.object === 'dispute') charge = idOf(object.charge);
  else if (event.type === 'charge.refunded') charge = event.data.object.id;
  else if(object.object==='application_fee'&&event.type==='application_fee.refunded')charge=idOf(object.charge);
  else if(object.object==='fee_refund'&&event.type==='application_fee.refund.updated'){
    const feeId=idOf(object.fee);
    if(feeId)charge=idOf((await stripe.applicationFees.retrieve(feeId)).charge);
  }
  if (!charge) return;
  const db = admin.firestore(), route = db.collection('mediaChargeSettlements').doc(charge);
  const stored=await route.get();
  if(stored.exists&&stored.get('payoutMethod')==='stripe_direct'){
    const appEvent=object.object==='application_fee'||object.object==='fee_refund';
    const connected=stored.get('stripeAccount');
    if(!connected||account!==connected&&!(appEvent&&!account))return;
    await reconcileDirectCharge(stripe,route,connected,event);
    return;
  }
  if(object.object==='application_fee'||object.object==='fee_refund')return;
  if(stored.exists&&account)return;
  if (!stored.exists) {
    const intent = ('payment_intent' in object ? idOf(object.payment_intent as string | {id:string} | null) : undefined)
      ?? (!account ? idOf((await stripe.charges.retrieve(charge)).payment_intent) : undefined);
    if (!intent) return;
    const session = (await stripe.checkout.sessions.list({payment_intent:intent, limit:1},account?{stripeAccount:account}:undefined)).data[0];
    if (!account && session?.metadata?.type==='hauau_promotion') {
      await (await import('./campaignPayments')).reconcilePromotionEvent(event,stripe,session,charge);
      return;
    }
    if (!account && (!session || session.mode==='subscription')) {
      await reviewInvoiceAdjustment(stripe,event,intent,charge);
      return;
    }
    if (!account && session?.metadata?.type==='storage_subscription' && session.metadata.plan==='year') {
      if (await ownsStripeSession(session,stripe)) await reviewYearAdjustment(stripe,event,session,charge);
      return;
    }
    if (!account && session?.metadata?.type==='credits_purchase' && object.object==='dispute') {
      if (await ownsStripeSession(session,stripe)) await reviewPackageDispute(stripe,event,session,charge);
      return;
    }
    if (!account && session?.metadata?.type === 'credits_purchase' &&
        (event.type === 'charge.refunded' || object.object === 'refund' && object.status === 'succeeded')) {
      if (await ownsStripeSession(session,stripe)) {
        const current = await stripe.charges.retrieve(charge);
        if (current.refunded) {
          let confirmed = 0;
          for await (const refund of stripe.refunds.list({charge, limit:100})) {
            if (refund.status === 'succeeded' && refund.currency === current.currency) confirmed += refund.amount;
          }
          if (confirmed !== current.amount) throw Error('Package refund pending');
          await reconcilePackageRefund(session,current);
        }
      }
      return;
    }
    const orderKey = session?.metadata?.orderKey;
    if(session?.metadata?.type==='campaign_cart'&&orderKey){
      const cart=await db.collection('campaignMediaOrders').doc(orderKey).get();
      if(!cart.exists||cart.get('stripeAccount')!==account||account&&cart.get('session')!==session.id||
          ['refunding','refunded','review'].includes(cart.get('state')))return;
      throw Error('Awaiting cart settlement');
    }
    if(session?.metadata?.type==='ghost_cash' && orderKey){
      const order=await db.collection('ghostCashOrders').doc(orderKey).get();
      if(order.exists&&order.get('state')==='pending')throw Error('Awaiting GHOST settlement');
      return;
    }
    if (session?.metadata?.type !== 'media_purchase') return;
    if (object.object==='refund' && object.metadata?.mediaSessionId===session.id) {
      await syncDuplicateRefund(stripe,session,object,account);
      return;
    }
    if (!orderKey) return;
    const order = await db.collection('mediaCheckoutOrders').doc(orderKey).get();
    if (!order.exists||order.get('stripeAccount')!==account||account&&order.get('sessionId')!==session.id||
        !order.get('deliveryConsent') || order.get('duplicate') || order.get('settlementReview')==='music_review') return;
    if (!(await route.get()).exists) throw Error('Awaiting original media purchase');
  }
  if (object.object === 'refund') await applyRefund(stripe, route, object.id);
  else if (object.object === 'dispute') await applyDispute(stripe, route, object.id);
  else {
    for await (const refund of stripe.refunds.list({charge, limit:100})) await applyRefund(stripe, route, refund.id);
  }
}
