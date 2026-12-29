import * as functions from 'firebase-functions/v1';
import type Stripe from 'stripe';
import {firestore} from 'firebase-admin';
import {activeProjectId} from './config';

export function stripeKey(adminTest = false) {
  const key = ((adminTest && process.env.HAUAU_STRIPE_ADMIN_TEST_KEY) ||
    process.env.STRIPE_SECRET_KEY || functions.config().stripe?.secret_key || '').trim();
  if (!/^(sk|rk)_(test|live)_/.test(key)) {
    throw new functions.https.HttpsError('failed-precondition', 'Stripe Secret Key nicht konfiguriert');
  }
  if (/^(sk|rk)_live_/.test(key) && (adminTest || activeProjectId() !== 'hauau-prod')) {
    throw new functions.https.HttpsError('failed-precondition', 'Für diese Zahlung braucht hauau einen Stripe-Testschlüssel.');
  }
  return key;
}

export function stripeModeMatches(live: boolean) {
  return live === /^(sk|rk)_live_/.test(stripeKey());
}

export function signingSecret(binding: string | undefined, legacy: () => string | undefined) {
  // Keep the endpoint ID and its signing secret in the same Secret Manager version.
  if (!binding) return (legacy() || '').trim();
  const entry = JSON.parse(binding);
  if (!/^we_[A-Za-z0-9]+$/.test(entry.endpoint) || !/^whsec_[A-Za-z0-9]+$/.test(entry.secret)) {
    throw new Error('Ungültige Zuordnung des Stripe-Webhooks.');
  }
  return entry.secret as string;
}

// The two Firebase projects can receive the same signed event from a shared Stripe sandbox.
export function projectStripeOrigin(origin: string, project = activeProjectId()) {
  if (project !== 'hauau-dev' && project !== 'hauau-prod') return false;
  const canonical = /^https:\/\/(hauau-dev|hauau-prod)\.(?:web\.app|firebaseapp\.com)$/.exec(origin);
  if (canonical) return canonical[1] === project;
  if (/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(origin)) return project === 'hauau-dev';
  return origin.startsWith('https://') && !!process.env.APP_URL && origin === new URL(process.env.APP_URL).origin;
}

export function checkoutBelongsHere(successUrl: string | null, project = activeProjectId()) {
  if (!successUrl) return false;
  let origin: string;
  try { origin = new URL(successUrl).origin; } catch { return false; }
  return projectStripeOrigin(origin, project);
}

export async function ownsStripeSession(session: Stripe.Checkout.Session, stripe: Stripe, account?: string) {
  const md = session.metadata;
  if (!md || !['credits_purchase','storage_subscription','media_purchase','campaign_cart','hauau_promotion','ghost_cash'].includes(md.type)) {
    return false;
  }
  if (md.type==='hauau_promotion' && md.checkoutProject && md.checkoutProject!==activeProjectId()) return false;
  if (account) {
    const table = md.type === 'media_purchase' ? 'mediaCheckoutOrders' : md.type === 'campaign_cart' ? 'campaignMediaOrders' : null;
    if (!table || !/^[a-f0-9]{64}$/.test(md.orderKey || '')) return false;
    // A connected business can create its own Checkout metadata and return URLs.
    // Fulfill only the session Hauau actually created on this seller account.
    const order = await firestore().collection(table).doc(md.orderKey).get();
    if (!order.exists || order.get('stripeAccount') !== account) return false;
    const expected = order.get(table === 'campaignMediaOrders' ? 'session' : 'sessionId');
    if (!expected) throw Error('Checkout session has not yet been recorded');
    return expected === session.id;
  }
  const url = session.success_url || (await stripe.checkout.sessions.retrieve(session.id)).success_url;
  if (md.type === 'ghost_cash') {
    if (!/^[a-f0-9]{64}$/.test(md.orderKey || '')) return false;
    const order = await firestore().collection('ghostCashOrders').doc(md.orderKey).get();
    if (!order.exists || !order.get('origin') ||
        url !== order.get('origin') + '/ghost-return.html?order=' + order.id) return false;
    // A signed event can arrive before checkout creation returns. Only the
    // exact local order may claim it, even in a shared Stripe sandbox.
    const expected = order.get('session');
    return expected ? expected === session.id : checkoutBelongsHere(url);
  }
  if (checkoutBelongsHere(url)) return true;
  // A legacy custom return domain can have changed since checkout. Use the original local order.
  // The other project's canonical URL is unambiguous, even for early purchases without an order document.
  if (url && /^https:\/\/hauau-(dev|prod)\.(?:web\.app|firebaseapp\.com)(?:\/|$)/.test(url)) return false;
  const id = md.orderId || md.orderKey;
  if (!id || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return false;
  const db = firestore();
  switch (md.type) {
    case 'media_purchase': return (await db.collection('mediaCheckoutOrders').doc(id).get()).exists;
    case 'campaign_cart': return (await db.collection('campaignMediaOrders').doc(id).get()).exists;
    case 'hauau_promotion': return (await db.collection('promotionPayments').doc(id).get()).exists;
    default:
      if (!md.userId || md.userId.includes('/')) return false;
      return (await db.collection(md.type === 'credits_purchase' ? 'creditPackageOrders' : 'storageSubscriptions')
        .doc(md.userId).collection('orders').doc(id).get()).exists;
  }
}
