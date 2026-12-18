import * as admin from 'firebase-admin';
import {randomUUID} from 'crypto';
import type Stripe from 'stripe';
import {https} from 'firebase-functions/v1';
import {getMediaStripe} from './mediaCheckout';
import {accountDeletionPending,ownedStripeAccount} from './stripeAccountOwner';
import {earnedBalance, postSellerFunds} from './marketWallet';
import {walletChanges} from './centWallet';
import {mediaKey} from './mediaPricing';

const problem = (message:string, reason:string) => new https.HttpsError('failed-precondition', message, {reason});
const pending = () => new https.HttpsError('unavailable','Der Stripe-Auftrag wird abgeglichen.',{reason:'settlement_pending'});
const stamp = () => admin.firestore.FieldValue.serverTimestamp();
const policyRef = () => admin.firestore().doc('campaignSettings/payoutFees');
const hour = 3600000;
export type PayoutTariff = {fixedCents:number; basisPoints:number; direct:boolean};
export async function payoutTariff() {
  return (await policyRef().get()).data() as PayoutTariff | undefined;
}
export async function setPayoutTariff(uid:string, input:PayoutTariff) {
  if (!input || typeof input.direct !== 'boolean' || !Number.isSafeInteger(input.fixedCents) || input.fixedCents < 0 ||
      !Number.isSafeInteger(input.basisPoints) || input.basisPoints < 0 || input.basisPoints >= 10000 ||
      (input.direct && (input.fixedCents !== 0 || input.basisPoints !== 0)))
    throw problem('Ungültiger Auszahlungstarif.','invalid_tariff');
  const record = {fixedCents:input.fixedCents, basisPoints:input.basisPoints, direct:input.direct, issuer:uid, at:stamp()};
  const ref=policyRef(), batch=ref.firestore.batch();
  batch.set(ref,record);
  batch.create(ref.collection('changes').doc(),record);
  await batch.commit();
}

function terms(profile: FirebaseFirestore.DocumentData, tariff?: PayoutTariff) {
  if (profile.sellerDisconnecting || profile.creditsFrozen || profile.payoutsFrozen || profile.sellerDebtCents)
    throw problem('Auszahlungen sind gesperrt.','frozen');
  const gross=earnedBalance(profile);
  if (!gross) throw problem('Kein auszahlbarer Verkaufserlös.','insufficient');
  if (!tariff) throw problem('Der Stripe-Auszahlungstarif wurde noch nicht hinterlegt.','tariff_missing');
  const fee = tariff.fixedCents + Math.round(gross * tariff.basisPoints / 10000);
  if (!Number.isSafeInteger(fee) || fee >= gross)
    throw problem('Der Verkaufserlös deckt die Auszahlungsgebühr noch nicht.','fee_exceeds_proceeds');
  return {gross, fee, net:gross-fee, direct:tariff.direct};
}

function identifiedRejection(error: unknown) {
  const code = (error as {code?:string} | null)?.code;
  return code === 'balance_insufficient' || code === 'resource_missing' || code === 'account_invalid' ||
    code === 'transfers_not_allowed' || code === 'amount_too_large' || code === 'amount_too_small';
}

export const sellerWithdrawal = https.onCall(async (input,ctx) => {
  const uid = ctx.auth?.uid;
  if (!uid) throw new https.HttpsError('unauthenticated','Anmeldung erforderlich.');
  const db = admin.firestore(), user = db.collection('users').doc(uid), rows = user.collection('withdrawals');
  if (input?.action === 'quote') {
    const [snap,tariff] = await Promise.all([user.get(),payoutTariff()]);
    if (!snap.exists) throw new https.HttpsError('not-found','Profil fehlt.');
    if (snap.get('pendingWithdrawal')) return {pending:snap.get('pendingWithdrawal')};
    return {id:rows.doc().id, ...terms(snap.data()!, tariff)};
  }
  if (input?.action !== 'confirm' || typeof input.id !== 'string' || !/^[A-Za-z0-9]{20}$/.test(input.id))
    throw problem('Ungültige Auszahlungsreferenz.','quote_changed');
  const ref = rows.doc(input.id), stripe = getMediaStripe(), lease = randomUUID();
  const plan = await db.runTransaction<FirebaseFirestore.DocumentData>(async tx => {
    const [prior, snap, policy] = await tx.getAll(ref, user, policyRef());
    if (prior.exists) {
      const saved=prior.data()!;
      if (saved.state === 'sent' || saved.state === 'cancelled') return saved;
      if (snap.get('pendingWithdrawal') !== ref.id || saved.leaseUntil > Date.now()) throw pending();
      tx.update(ref, {lease, leaseUntil:Date.now()+5*60000});
      return saved;
    }
    if (!snap.exists || snap.get('pendingWithdrawal') || await accountDeletionPending(tx,uid)) throw pending();
    const profile=snap.data()!, quote=terms(profile, policy.data() as PayoutTariff | undefined);
    if (quote.gross !== input.gross || quote.fee !== input.fee || quote.direct !== input.direct)
      throw problem('Auszahlungsangebot hat sich geändert. Bitte erneut öffnen.','quote_changed');
    const destination=profile.stripeConnectAccountId;
    if (!profile.payoutsEnabled || !destination)
      throw problem('Bitte das Auszahlungskonto bei Stripe einrichten.','account_unavailable');
    const data={...quote,destination,state:'reserved',lease,leaseUntil:Date.now()+5*60000};
    tx.create(ref,{...data,createdAt:stamp()});
    tx.update(user,{...walletChanges(profile,{credits:-quote.gross}),redeemableCredits:0,pendingWithdrawal:ref.id});
    return data;
  });
  if (plan.state === 'sent' || plan.state === 'cancelled') return {state:plan.state,net:plan.net};
  const group = 'withdraw_'+mediaKey([uid,ref.id]);
  const finish = async (transfer?: Stripe.Transfer) => db.runTransaction(async tx => {
    const [saved, snap] = await tx.getAll(ref, user);
    if (saved.get('state') === 'sent' || saved.get('state') === 'cancelled') return {state:saved.get('state'),net:plan.net};
    if (saved.get('lease') !== lease || snap.get('pendingWithdrawal') !== ref.id) throw pending();
    const unlock = {pendingWithdrawal:admin.firestore.FieldValue.delete()};
    if (!transfer) {
      // If a sale was reversed during reservation, restore proceeds against that debt first.
      tx.update(user, {...postSellerFunds(snap.data()!, plan.gross).changes, ...unlock});
      tx.update(ref, {state:'cancelled', updatedAt:stamp()});
      return {state:'cancelled', net:plan.net};
    }
    if (transfer.amount !== plan.net || transfer.currency !== 'eur' || transfer.destination !== plan.destination ||
        transfer.transfer_group !== group || transfer.metadata?.withdrawalId !== ref.id || transfer.metadata?.sellerId !== uid)
      throw pending();
    tx.update(user,unlock);
    tx.update(ref,{state:'sent',transferId:transfer.id,updatedAt:stamp()});
    tx.create(user.collection('transactions').doc('withdraw_'+ref.id), {type:'seller_withdrawal',userId:uid,
      credits:-plan.gross,creditUnit:'cent',feeCents:plan.fee,netCents:plan.net,status:'completed',createdAt:stamp()});
    return {state:'sent',net:plan.net};
  });
  try {
    if (plan.state === 'sending') {
      const matches = (await stripe.transfers.list({transfer_group:group,limit:2})).data;
      if (matches.length > 1) throw pending();
      if (matches[0]) return await finish(matches[0]);
      // No worker submits a transfer after 23h. Allow ample time for the final
      // in-flight request before releasing a reservation with no Stripe transfer.
      const age=Date.now()-(plan.firstAttempt??plan.started);
      if (age >= 25*hour) return await finish();
      if (!Number.isFinite(age) || age >= 23*hour) throw pending();
    }
    let account: Stripe.Account;
    try {
      account = await ownedStripeAccount(stripe,plan.destination,uid);
    } catch (error) {
      if (plan.state === 'reserved' && (identifiedRejection(error) || (error as {code?:string})?.code === 'permission-denied'))
        return await finish();
      throw error;
    }
    // Sending begins only after checking the current account, bank schedule and
    // administrative holds in the same transaction as the dispatch decision.
    const canSend=await db.runTransaction(async tx => {
      const [saved,snap] = await tx.getAll(ref,user);
      if (saved.get('lease') !== lease || snap.get('pendingWithdrawal') !== ref.id || saved.get('leaseUntil') <= Date.now()) throw pending();
      const ready=!await accountDeletionPending(tx,uid) && account.payouts_enabled && account.capabilities?.transfers === 'active' &&
        account.settings?.payouts?.schedule?.interval !== 'manual' && snap.get('stripeConnectAccountId') === plan.destination &&
        !snap.get('payoutsFrozen') && !snap.get('creditsFrozen') && !snap.get('sellerDebtCents');
      if (!ready) return false;
      tx.update(ref,{state:'sending',firstAttempt:saved.get('firstAttempt')??saved.get('started')??Date.now()});
      return true;
    });
    if (!canSend) {
      if (plan.state === 'reserved') return await finish();
      throw pending();
    }
    let transfer: Stripe.Transfer;
    try {
      transfer=await stripe.transfers.create({amount:plan.net,currency:'eur',destination:plan.destination,transfer_group:group,
        metadata:{withdrawalId:ref.id,sellerId:uid}}, {idempotencyKey:group});
    } catch(error) {
      if (identifiedRejection(error)) return await finish();
      throw pending();
    }
    return await finish(transfer);
  } finally {
    await db.runTransaction(async tx => {
      const saved=await tx.get(ref);
      if (saved.get('lease')===lease && ['reserved','sending'].includes(saved.get('state')))
        tx.update(ref,{leaseUntil:0});
    });
  }
});

