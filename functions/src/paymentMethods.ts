import { customerForUser, requireCard } from './stripeAccountOwner';
import {startCardSetup} from './cardSetup';
import {savedCardIntent} from './savedCardIntent';
import type Stripe from 'stripe';
import {activeProjectId} from './config';
import {stripeKey} from './stripeEnvironment';
import * as functions from 'firebase-functions/v1';

/**
 * Payment Methods Management
 * - Karten speichern (Setup Intent)
 * - Karten abrufen
 * - Karten löschen
 * - Standard-Karte setzen
 */

// Stripe initialisieren (conditional)
function getStripe() {
  const stripe = require('stripe')(stripeKey(), { apiVersion: '2025-09-30.clover' });
  return stripe;
}

// Kept for clients that already confirm a SetupIntent through an SDK.
export const createSetupIntent = functions.https.onCall(async (data: any, context: functions.https.CallableContext) => {
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Nicht angemeldet');
  }
  try {
    const stripe = getStripe();
    const userId = context.auth.uid;
    const customerId = (await customerForUser(stripe, userId, true)).id;
    const setupIntent = await stripe.setupIntents.create({
      customer: customerId,
      payment_method_types: ['card'],
    });
    return { clientSecret: setupIntent.client_secret, customerId };
  } catch (error: any) {
    if (error instanceof functions.https.HttpsError) throw error;
    throw new functions.https.HttpsError('internal', 'Karteneinrichtung fehlgeschlagen');
  }
});

export const createCardSetupCheckout = functions.https.onCall(async (data, context) => {
  if (!context.auth) throw new functions.https.HttpsError('unauthenticated', 'Nicht angemeldet');
  if(data?.expectedUserId!==undefined&&data.expectedUserId!==context.auth.uid)
    throw new functions.https.HttpsError('aborted','Anmeldung hat sich geändert.');
  const stripe = getStripe();
  const customer = await customerForUser(stripe, context.auth.uid, true);
  const base = process.env.APP_URL || `https://${activeProjectId()}.web.app`;
  return startCardSetup(stripe, context.auth.uid, customer.id, data?.requestId, base);
});

/**
 * Gespeicherte Zahlungsmethoden abrufen
 */
export const getPaymentMethods = functions.https.onCall(async (_data: any, context: functions.https.CallableContext) => {
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Nicht angemeldet');
  }
  try {
    const stripe = getStripe();
    const userId = context.auth.uid;
    const customer = await customerForUser(stripe, userId);
    if (!customer) return { paymentMethods: [] };
    const paymentMethods = [];
    for await (const pm of (stripe as Stripe).paymentMethods.list({customer:customer.id, type:'card', limit:100})) {
      if (!pm.card) continue;
      paymentMethods.push({
        id: pm.id,
        brand: pm.card.brand,
        last4: pm.card.last4,
        expMonth: pm.card.exp_month,
        expYear: pm.card.exp_year,
        isDefault: pm.id === (customer as any).invoice_settings?.default_payment_method,
      });
    }
    return {paymentMethods};
  } catch (error: any) {
    if (error instanceof functions.https.HttpsError) throw error;
    throw new functions.https.HttpsError('internal', 'Karten konnten nicht geladen werden');
  }
});

/**
 * Zahlungsmethode löschen
 */
export const deletePaymentMethod = functions.https.onCall(async (data: any, context: functions.https.CallableContext) => {
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Nicht angemeldet');
  }
  if (data?.expectedUserId !== context.auth.uid) {
    throw new functions.https.HttpsError('failed-precondition', 'Account changed');
  }
  const { paymentMethodId } = data || {};
  if (!paymentMethodId) {
    throw new functions.https.HttpsError('invalid-argument', 'paymentMethodId fehlt');
  }
  try {
    const stripe = getStripe();
    await requireCard(stripe, await customerForUser(stripe, context.auth.uid), paymentMethodId);
    await stripe.paymentMethods.detach(paymentMethodId);
    return { success: true };
  } catch (error: any) {
    if (error instanceof functions.https.HttpsError) throw error;
    throw new functions.https.HttpsError('internal', 'Karte konnte nicht entfernt werden');
  }
});

/**
 * Standard-Zahlungsmethode setzen
 */
export const setDefaultPaymentMethod = functions.https.onCall(async (data: any, context: functions.https.CallableContext) => {
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Nicht angemeldet');
  }
  if (data?.expectedUserId !== context.auth.uid) {
    throw new functions.https.HttpsError('failed-precondition', 'Account changed');
  }
  const { paymentMethodId } = data || {};
  if (!paymentMethodId) {
    throw new functions.https.HttpsError('invalid-argument', 'paymentMethodId fehlt');
  }
  try {
    const stripe = getStripe();
    const userId = context.auth.uid;
    const customer = await customerForUser(stripe, userId);
    await requireCard(stripe, customer, paymentMethodId);
    const customerId = customer!.id;
    await stripe.customers.update(customerId, { invoice_settings: { default_payment_method: paymentMethodId } });
    return { success: true };
  } catch (error: any) {
    if (error instanceof functions.https.HttpsError) throw error;
    throw new functions.https.HttpsError('internal', 'Standardkarte konnte nicht gesetzt werden');
  }
});

/**
 * Payment Intent mit gespeicherter Karte erstellen
 */
export const createPaymentIntentWithCard = functions.https.onCall(async (data: any, context: functions.https.CallableContext) => {
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Nicht angemeldet');
  }
  try {
    const stripe = getStripe();
    const userId = context.auth.uid;
    const customer = await customerForUser(stripe, userId);
    if (!customer) throw new functions.https.HttpsError('failed-precondition', 'Kein Stripe Customer');
    const paymentIntent = await savedCardIntent(stripe,userId,customer.id,data || {});
    return {
      clientSecret: paymentIntent.client_secret,
      status: paymentIntent.status,
      paymentIntentId: paymentIntent.id,
    };
  } catch (error: any) {
    if (error instanceof functions.https.HttpsError) throw error;
    throw new functions.https.HttpsError('internal', 'Zahlungsauftrag konnte nicht verarbeitet werden');
  }
});

