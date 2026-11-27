import * as admin from 'firebase-admin';
import type Stripe from 'stripe';
import {postSellerFunds} from './marketWallet';

const idOf = (value: string | {id:string} | null) => typeof value === 'string' ? value : value?.id;

async function applyMovements(route: FirebaseFirestore.DocumentReference,
    amounts: Stripe.BalanceTransaction[], refund: boolean) {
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
    let grossChange = original.grossChange, refundFee = original.refundFee;
    const now = admin.firestore.FieldValue.serverTimestamp();
    for (const row of fresh) {
      grossChange += row.amount;
      if (refund) refundFee += row.fee;
      tx.create(route.collection('movements').doc(row.id), {source:idOf(row.source as string | {id:string} | null) ?? null,
        amount:row.amount, stripeFee:row.fee, kind:row.type, createdAt:now});
    }
    const retained = Math.max(0, Math.min(original.gross, original.gross + grossChange));
    const platformFee = Math.round(retained / 10);
    const net = retained - platformFee - original.saleFee - refundFee;
    const correction = net - original.net;
    tx.update(route, {grossChange, refundFee, net});
    const reversedGross = original.gross - retained;
    tx.update(sale, {settlementStatus: !retained ? 'reversed' : reversedGross ? 'adjusted' : 'settled',
      reversedGrossCents:reversedGross, adjustedPlatformFeeCents:platformFee, adjustedStripeFeeCents:original.saleFee+refundFee,
      sellerEarnings:net/100, updatedAt:now});
    if (correction) {
      const funds = postSellerFunds(account.data()!, correction);
      tx.update(seller, {...funds.changes, totalEarnings:admin.firestore.FieldValue.increment(correction/100)});
      tx.create(seller.collection('transactions').doc('adj_'+fresh[0].id), {type:'wallet_adjustment',
        action:correction < 0 ? 'sale_reversal' : 'sale_reinstated', credits:funds.walletDelta, creditUnit:'cent',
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
  await applyMovements(route, amounts, true);
}

async function applyDispute(stripe: Stripe, route: FirebaseFirestore.DocumentReference, id: string) {
  const dispute = await stripe.disputes.retrieve(id);
  if (idOf(dispute.charge) !== route.id) throw Error('Dispute charge mismatch');
  await applyMovements(route, dispute.balance_transactions, false);
}

/** Both supported signed webhook endpoints share the same immutable movement IDs.
 * A reversal may arrive before its checkout webhook, in which case Stripe retries. */
export async function reconcileSaleEvent(event: Stripe.Event, stripe: Stripe) {
  const object = event.data.object;
  let charge: string | undefined;
  if (object.object === 'refund') charge = idOf(object.charge);
  else if (object.object === 'dispute') charge = idOf(object.charge);
  else if (event.type === 'charge.refunded') charge = event.data.object.id;
  if (!charge) return;
  const db = admin.firestore(), route = db.collection('mediaChargeSettlements').doc(charge);
  if (!(await route.get()).exists) {
    const intent = 'payment_intent' in object ? idOf(object.payment_intent as string | {id:string} | null) : undefined;
    if (!intent) return;
    const session = (await stripe.checkout.sessions.list({payment_intent:intent, limit:1})).data[0];
    const orderKey = session?.metadata?.orderKey;
    if (session?.metadata?.type !== 'media_purchase' || !orderKey) return;
    const order = await db.collection('mediaCheckoutOrders').doc(orderKey).get();
    if (!order.exists || !order.get('deliveryConsent') || order.get('duplicate')) return;
    if (!(await route.get()).exists) throw Error('Awaiting original media purchase');
  }
  if (object.object === 'refund') await applyRefund(stripe, route, object.id);
  else if (object.object === 'dispute') await applyDispute(stripe, route, object.id);
  else {
    for await (const refund of stripe.refunds.list({charge, limit:100})) await applyRefund(stripe, route, refund.id);
  }
}
