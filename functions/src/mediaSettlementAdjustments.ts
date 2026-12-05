import * as admin from 'firebase-admin';
import type Stripe from 'stripe';
import {splitCartAmount} from './campaignCartAmounts';
import {mediaCommission, postSellerFunds} from './marketWallet';
import {connectTransferRef} from './mediaConnectSettlement';
import {syncSignedMusicRefund} from './mediaDuplicatePayment';
import {reconcileDirectCharge} from './mediaDirectAdjustments';
import {platformCartAdjustment} from './mediaPlatformCartAdjustments';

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
    amounts: Stripe.BalanceTransaction[], refund: boolean) {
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
  if((await route.get()).get('platformBasket'))await platformCartAdjustment(route,refund,amounts);
  else await applyMovements(route, amounts, true);
}

async function applyDispute(stripe: Stripe, route: FirebaseFirestore.DocumentReference, id: string) {
  const dispute = await stripe.disputes.retrieve(id);
  if (idOf(dispute.charge) !== route.id) throw Error('Dispute charge mismatch');
  if((await route.get()).get('platformBasket'))await platformCartAdjustment(route,dispute,dispute.balance_transactions);
  else await applyMovements(route, dispute.balance_transactions, false);
}

/** Both supported signed webhook endpoints share the same immutable movement IDs.
 * A reversal may arrive before its checkout webhook, in which case Stripe retries. */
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
    const intent = 'payment_intent' in object ? idOf(object.payment_intent as string | {id:string} | null) : undefined;
    if (!intent) return;
    const session = (await stripe.checkout.sessions.list({payment_intent:intent, limit:1},account?{stripeAccount:account}:undefined)).data[0];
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
    if (session?.metadata?.type !== 'media_purchase' || !orderKey) return;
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
