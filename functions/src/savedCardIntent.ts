import type Stripe from 'stripe';
import * as admin from 'firebase-admin';
import {https} from 'firebase-functions/v1';
import {mediaKey} from './mediaPricing';
import {requireCard} from './stripeAccountOwner';

export async function savedCardIntent(stripe: Stripe, uid: string, customer: string, data: {
  amount: number; currency: string; paymentMethodId?: string; requestId?: string; metadata?: Stripe.MetadataParam;
}) {
  const {amount, paymentMethodId:card, requestId} = data;
  const currency = String(data.currency || '').toLowerCase();
  if (!Number.isSafeInteger(amount) || amount <= 0 || !/^[a-z]{3}$/.test(currency)) {
    throw new https.HttpsError('invalid-argument', 'Ungültiger Zahlungsbetrag');
  }
  const metadata = {...data.metadata, userId:uid};
  if (!requestId && !card) {
    // Legacy clients may still create an unconfirmed intent without a saved card.
    return stripe.paymentIntents.create({amount,currency,customer,metadata,automatic_payment_methods:{enabled:true}});
  }
  if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(requestId)) {
    throw new https.HttpsError('invalid-argument', 'Für die Kartenbelastung ist eine Auftrags-ID erforderlich');
  }
  const db = admin.firestore(), key = mediaKey([uid,requestId]);
  const order = db.collection('savedCardPaymentOrders').doc(key);
  const quote = mediaKey([customer,currency,String(amount),card || '',JSON.stringify(Object.entries(metadata).sort())]);
  const reservation = await db.runTransaction(async tx => {
    const row = await tx.get(order);
    if (row.exists) {
      if (row.get('quote') !== quote) throw new https.HttpsError('already-exists','Zahlungsauftrag hat andere Daten');
      return {started:row.get('started') as number, intent:row.get('intent') as string | undefined};
    }
    const started = Math.floor(Date.now()/1000);
    tx.create(order,{quote, started});
    return {started,intent:undefined};
  });
  if (reservation.intent) return stripe.paymentIntents.retrieve(reservation.intent);
  let intent: Stripe.PaymentIntent | undefined;
  if (Date.now()/1000 - reservation.started >= 23*3600) {
    // Stripe can expire idempotency keys after 24h. Resolve an unknown result
    // through the provider without issuing another charge on this request.
    for await (const old of stripe.paymentIntents.list({customer,created:{gte:reservation.started-60,lte:reservation.started+24*3600},limit:100})) {
      if (old.metadata.paymentOrder === key) { intent = old; break; }
    }
    if (!intent) throw new https.HttpsError('failed-precondition','Abgelaufener Zahlungsauftrag');
  } else {
    if (card) await requireCard(stripe,{id:customer},card);
    intent = await stripe.paymentIntents.create({amount,currency,customer,
      payment_method:card || undefined, confirm:!!card, automatic_payment_methods:card ? undefined : {enabled:true},
      metadata:{...metadata,paymentOrder:key}}, {idempotencyKey:'saved-card-'+key});
  }
  await order.update({intent:intent.id});
  return intent;
}
