import type Stripe from 'stripe';
import * as admin from 'firebase-admin';
import { https } from 'firebase-functions/v1';

export function customerForUser(stripe: Stripe, uid: string, create: true): Promise<Stripe.Customer>;
export function customerForUser(stripe: Stripe, uid: string, create?: false): Promise<Stripe.Customer | null>;
export async function customerForUser(stripe: Stripe, uid: string, create = false): Promise<Stripe.Customer | null> {
  const ref = admin.firestore().collection('users').doc(uid);
  const profile = await ref.get();
  if (!profile.exists) throw new https.HttpsError('not-found', 'User nicht gefunden');
  const id = profile.get('stripeCustomerId');
  if (id) {
    const customer = await stripe.customers.retrieve(id);
    if (customer.deleted || customer.metadata?.userId !== uid) {
      throw new https.HttpsError('permission-denied', 'Stripe-Kundenzuordnung nicht bestätigt');
    }
    return customer;
  }
  if (!create) return null;
  const customer = await stripe.customers.create({metadata: {userId: uid}}, {
    idempotencyKey: 'profile-customer-' + uid + '-' + profile.createTime!.toMillis(),
  });
  await ref.firestore.runTransaction(async tx => {
    const current = await tx.get(ref);
    if (!current.exists || !current.createTime?.isEqual(profile.createTime!) ||
        (current.get('stripeCustomerId') && current.get('stripeCustomerId') !== customer.id)) {
      throw new https.HttpsError('aborted', 'Stripe-Kundenzuordnung hat sich geändert');
    }
    if (!current.get('stripeCustomerId')) tx.update(ref, {stripeCustomerId: customer.id});
  });
  return customer;
}

/** Legacy profile fields alone are not proof of provider-side account ownership. */
export async function ownedStripeAccount(stripe: Stripe, accountId: string, uid: string) {
  const account = await stripe.accounts.retrieve(accountId);
  if (account.metadata?.userId !== uid) {
    throw new https.HttpsError('permission-denied', 'Stripe-Kontozuordnung nicht bestätigt');
  }
  return account;
}

export async function requireCard(stripe: Stripe, customer: {id: string} | null, cardId: string) {
  if (!customer || typeof cardId !== 'string' || !cardId) {
    throw new https.HttpsError('permission-denied', 'Zahlungsmethode nicht zugeordnet');
  }
  const card = await stripe.paymentMethods.retrieve(cardId);
  if (card.type !== 'card' || card.customer !== customer.id) {
    throw new https.HttpsError('permission-denied', 'Zahlungsmethode nicht zugeordnet');
  }
}
