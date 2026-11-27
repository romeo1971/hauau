import type Stripe from 'stripe';
import {https} from 'firebase-functions/v1';
import {createHash} from 'crypto';

export async function startCardSetup(stripe: Stripe, uid: string, customer: string, requestId: unknown, base: string) {
  if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(requestId)) {
    throw new https.HttpsError('invalid-argument', 'Ungültige Auftrags-ID');
  }
  const origin = new URL(base).origin;
  const key = createHash('sha256').update(JSON.stringify([uid, customer, requestId])).digest('hex');
  const session = await stripe.checkout.sessions.create({
    mode: 'setup', currency: 'eur', customer, client_reference_id: uid,
    payment_method_types: ['card'],
    success_url: origin + '/#/payment-methods',
    cancel_url: origin + '/?card_setup=cancelled#/payment-methods',
  }, {idempotencyKey: 'card-setup-' + key});
  if (!session.url) throw new https.HttpsError('unavailable', 'Checkout nicht verfügbar');
  return {url: session.url};
}
