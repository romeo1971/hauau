import type Stripe from 'stripe';
import {HttpsError} from 'firebase-functions/v2/https';

export async function recoverShopCheckout(stripe: Stripe, order: FirebaseFirestore.DocumentSnapshot,
    params: Stripe.Checkout.SessionCreateParams, key: string, allowCreate = true,
    matches?: (session: Stripe.Checkout.Session) => Promise<boolean>) {
  const sessions = stripe.checkout.sessions, started: number = order.get('started');
  if (order.get('sessionId')) return sessions.retrieve(order.get('sessionId'));
  const expires = params.expires_at ?? started + 24 * 3600;
  if (allowCreate && Date.now()/1000 < expires-1860) {
    return sessions.create({...params,expires_at:expires}, {idempotencyKey:key});
  }
  // Recover even a paid session after the creating process lost Stripe's response.
  for await (const candidate of sessions.list({...(params.customer && {customer:params.customer}),
    created:{gte:started-5,lte:expires},limit:100})) {
    if (candidate.metadata?.orderId === order.id && candidate.client_reference_id === order.get('uid') &&
        (params.metadata?.attempt == null || candidate.metadata.attempt === params.metadata.attempt) &&
        (!matches || await matches(candidate))) return candidate;
  }
  if (Date.now()/1000 < expires) throw new HttpsError('unavailable','Verifying checkout expiration');
  return null;
}
