import type Stripe from 'stripe';
import {HttpsError} from 'firebase-functions/v1/https';

export function isDirectChargeAccount(account: Stripe.Account | Stripe.DeletedAccount) {
  return !account.deleted && account.controller?.fees?.payer === 'account' &&
    account.controller?.losses?.payments === 'stripe';
}

export function isDirectChargeProfile(profile: FirebaseFirestore.DocumentData | undefined) {
  return typeof profile?.stripeConnectAccountId === 'string' && !!profile.stripeConnectAccountId &&
    profile.stripeDirectChargeAccountId === profile.stripeConnectAccountId;
}

export function sellerAccountStatus(account:Stripe.Account) {
  if (!isDirectChargeAccount(account)) return 'reconnect_required';
  if (account.details_submitted && account.charges_enabled && account.payouts_enabled) return 'active';
  return account.requirements?.disabled_reason ? 'restricted' : 'pending';
}

function hasFullDashboard(account:Stripe.Account) {
  return account.controller?.stripe_dashboard?.type==='full' || account.type==='standard';
}

export async function sellerDashboardUrl(stripe:Stripe, account:Stripe.Account) {
  if(hasFullDashboard(account)) return 'https://dashboard.stripe.com/';
  return (await stripe.accounts.createLoginLink(account.id)).url;
}

export function sellerDisconnectAction(account:Stripe.Account) {
  return hasFullDashboard(account) ? 'unlink' : 'delete';
}

export async function disconnectConnectedAccount(stripe:Stripe, account:Stripe.Account, confirmation:unknown, clientId?:string) {
  const action=sellerDisconnectAction(account);
  if(confirmation!==action) throw new HttpsError('failed-precondition','Confirm the current account action.');
  if(action==='unlink'){
    if(!clientId) throw new HttpsError('failed-precondition','Die Plattform muss für die Kontotrennung ihre Stripe Connect Client-ID hinterlegen.');
    await stripe.oauth.deauthorize({client_id:clientId,stripe_user_id:account.id});
    return;
  }
  await stripe.accounts.del(account.id);
}
