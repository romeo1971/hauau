import Stripe from 'stripe';
import * as admin from 'firebase-admin';
import {StripeClient} from './mediaCheckoutReservation';

// A recorded request can outlive Stripe's idempotency-key retention. Recover the
// specific refund from the intent before asking Stripe to issue it again.
export async function refundDuplicate(ref: FirebaseFirestore.DocumentReference, client: StripeClient) {
  const record = (await ref.get()).data()!;
  if (record.status !== 'duplicate_refund_pending') return;
  const stripe = client();
  let refund: Stripe.Refund | undefined;
  for await (const row of stripe.refunds.list({payment_intent:record.paymentIntent, limit:100})) {
    if (row.metadata?.mediaSessionId === ref.id) {refund = row; break;}
    if (row.status !== 'failed' && row.status !== 'canceled') {
      // An unrelated partial or manual refund changes the refundable amount.
      await ref.update({status:'duplicate_review'});
      return;
    }
  }
  if (!refund) {
    refund = await stripe.refunds.create({payment_intent:record.paymentIntent, reason:'duplicate',
      metadata:{mediaSessionId:ref.id}}, {idempotencyKey:'duplicate-media-' + ref.id});
  }
  await ref.update({refundId:refund.id, refundStatus:refund.status,
    status:refund.status === 'succeeded' ? 'duplicate_refunded' :
      refund.status === 'pending' ? 'duplicate_refund_pending' : 'duplicate_review',
    updatedAt:admin.firestore.FieldValue.serverTimestamp()});
  // Keep webhook delivery retries active while Stripe is processing.
  if (refund.status === 'pending') throw new Error('Refund pending');
}
