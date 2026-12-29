import * as functions from 'firebase-functions/v1';
import * as admin from 'firebase-admin';
import { payConfirmedCredits } from './creditPayout';
import {startSellerOnboarding} from './sellerOnboarding';
import { accountDeletionPending, ownedStripeAccount, sellerAccountBinding, sellerUidForStripeAccount, stripeAccountBelongsTo } from './stripeAccountOwner';
import {disconnectConnectedAccount,isDirectChargeAccount,sellerAccountStatus,sellerDashboardUrl,sellerDisconnectAction} from './directChargeAccount';
import type Stripe from 'stripe';
import {ownsStripeSession, signingSecret, stripeKey, stripeModeMatches} from './stripeEnvironment';
import {settleCampaignCart} from './campaignCart';
import {expireMediaCheckout, handleMediaPurchaseWebhook} from './mediaCheckout';
import {reconcileSaleEvent} from './mediaSettlementAdjustments';
import {checkExpiredCheckouts} from './mediaCheckoutReservation';

export async function handleConnectedPayment(event: Stripe.Event, stripe: Stripe) {
  const account = event.account;
  if (!account || !/^acct_[a-zA-Z0-9_]+$/.test(account)) return;
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.expired' ||
      event.type === 'checkout.session.async_payment_succeeded') {
    const session = event.data.object;
    if (!(await ownsStripeSession(session, stripe, account))) return;
    if (session.metadata?.type === 'campaign_cart') {
      await settleCampaignCart(session, stripe, true, account);
    } else if (event.type === 'checkout.session.expired') {
      await expireMediaCheckout(session, account);
    } else {
      await handleMediaPurchaseWebhook(session, admin, () => stripe, account);
    }
    return;
  }
  await reconcileSaleEvent(event, stripe);
}

// Stripe nur initialisieren wenn Secret Key vorhanden
const getStripe = () => {
  const Stripe = require('stripe');
  return new Stripe(stripeKey());
};

/**
 * Erstellt Stripe Connected Account für Verkäufer (Seller Onboarding)
 */
export const createConnectedAccount = functions
  .region('us-central1')
  .https.onCall(async (data: any, context: functions.https.CallableContext) => {
    if (!context.auth) {
      throw new functions.https.HttpsError(
        'unauthenticated',
        'Nutzer muss angemeldet sein',
      );
    }

    return startSellerOnboarding(getStripe(), context.auth.uid, data ?? {}, context.rawRequest.get('origin'));
  });

export const stripeConnectWebhook = functions
  .runWith({secrets:['HAUAU_STRIPE_CONNECT_SIGNING_SECRET']})
  .region('us-central1')
  .https.onRequest(async (req: functions.https.Request, res: functions.Response<any>) => {
    const sig = req.headers['stripe-signature'] as string;
    // Eigener Secret für CONNECT‑Webhook, damit Checkout und Connect getrennte Secrets nutzen können
    const webhookSecret = signingSecret(process.env.HAUAU_STRIPE_CONNECT_SIGNING_SECRET,
      () => process.env.STRIPE_CONNECT_WEBHOOK_SECRET || functions.config().stripe?.connect_webhook_secret);
    if (!webhookSecret) {
      res.status(500).send('Webhook Secret nicht konfiguriert');
      return;
    }

    const stripe = getStripe();
    let event: any;
    try {
      // @ts-ignore rawBody bei v1 vorhanden, in Emulator aufsetzen
      event = stripe.webhooks.constructEvent((req as any).rawBody || (req as any).raw || req.body, sig, webhookSecret);
    } catch (err: any) {
      res.status(400).send('Invalid webhook signature');
      return;
    }

    try {
      if (!stripeModeMatches(event.livemode)) { res.json({received:true}); return; }
      const t = String(event.type || '');
      if (
        t === 'account.updated' ||
        t.startsWith('v2.core.account.updated') ||
        t.startsWith('v2.core.account[') // includes requirements/configuration.* updates
      ) {
        const accountId = event.account || event.data.object.id;
        if (typeof accountId === 'string' && accountId.startsWith('acct_')) {
          const before=await sellerAccountBinding(accountId).get();
          await handleAccountUpdated(await stripe.accounts.retrieve(accountId),before.readTime);
        }
      } else if (t === 'account.application.deauthorized' || t === 'v2.core.account.closed') {
        await handleAccountDeauthorized(event.account || event.data.object.id);
      } else {
        await handleConnectedPayment(event, stripe);
      }
      res.json({ received: true });
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      res.status(500).send('Webhook Processing Error');
    }
  });

/**
 * Account Updated - KYC Status, Payouts etc.
 */
async function handleAccountUpdated(account: Stripe.Account, checkedAt:FirebaseFirestore.Timestamp,verifiedUserId?: string) {
  const accountId = account.id;

  const userId = verifiedUserId ?? await sellerUidForStripeAccount(account);
  if (typeof userId !== 'string' || !userId || userId.includes('/')) return;
  const ref = admin.firestore().collection('users').doc(userId);

  const status = sellerAccountStatus(account);

  // Firestore aktualisieren
  await admin.firestore().runTransaction(async tx => {
    const profile = await tx.get(ref);
    if (profile.get('stripeConnectAccountId') !== accountId || profile.get('sellerDisconnecting') === true) return;
    const last=profile.get('sellerStatusCheckedAt') as FirebaseFirestore.Timestamp|undefined;
    if(last && (last.seconds>checkedAt.seconds || last.seconds===checkedAt.seconds && last.nanoseconds>=checkedAt.nanoseconds))return;
    tx.update(ref, {sellerStatusCheckedAt:checkedAt,stripeConnectStatus: status, payoutsEnabled: account.payouts_enabled === true,
      stripeDirectChargeAccountId:isDirectChargeAccount(account)?accountId:admin.firestore.FieldValue.delete(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp()});
  });

}

/**
 * Account Deauthorized - User hat Zugriff widerrufen
 */
async function handleAccountDeauthorized(accountId: string) {
  if (typeof accountId !== 'string' || !accountId.startsWith('acct_')) return;
  const db = admin.firestore();
  const binding=sellerAccountBinding(accountId);
  await db.runTransaction(async tx=>{
    if((await tx.get(binding)).exists)tx.update(binding,{status:'disconnected',disconnectedAt:admin.firestore.FieldValue.serverTimestamp()});
  });
  const matches = await db.collection('users').where('stripeConnectAccountId', '==', accountId).get();
  for (const entry of matches.docs) {
    await db.runTransaction(async tx => {
      const profile = await tx.get(entry.ref);
      if (profile.get('stripeConnectAccountId') !== accountId) return;
      if(matches.size===1&&!(await tx.get(binding)).exists){
        tx.create(binding,{uid:entry.id,status:'disconnected',disconnectedAt:admin.firestore.FieldValue.serverTimestamp()});
      }
      tx.delete(entry.ref.collection('sellerOnboarding').doc('disconnect'));
      tx.update(entry.ref, {isSeller: false, stripeConnectAccountId: null, stripeConnectStatus: 'disabled',
        sellerDisconnectRequested:admin.firestore.FieldValue.delete(),
        sellerDisconnectRequestedAt:admin.firestore.FieldValue.delete(),
        sellerDisconnectRequestedAccountId:admin.firestore.FieldValue.delete(),
        stripeDirectChargeAccountId:admin.firestore.FieldValue.delete(),
        sellerDisconnecting:admin.firestore.FieldValue.delete(), payoutsEnabled: false, updatedAt: admin.firestore.FieldValue.serverTimestamp()});
    });
  }
  // Wake held proceeds for review now. Keep the actual payout deadline.
  // The transfer worker reads the disconnected binding before any dispatch.
  if((await binding.get()).get('status')!=='disconnected')return;
  const now=Date.now();
  const waiting=db.collection('mediaSellerTransfers').where('destination','==',accountId)
    .where('nextAttemptAt','>',now).orderBy('nextAttemptAt').limit(100);
  let page=await waiting.get();
  while(!page.empty){
    const batch=db.batch();
    let changes=0;
    for(const job of page.docs){
      if(job.get('targetNet')<=job.get('transferredCents')||job.get('manualReview'))continue;
      batch.update(job.ref,{nextAttemptAt:now},{lastUpdateTime:job.updateTime});
      changes++;
    }
    if(changes)await batch.commit();
    if(page.size<100)break;
    page=await waiting.startAfter(page.docs[page.size-1]).get();
  }
}

export const processCreditsPayment = functions
  .region('us-central1')
  .https.onCall(async (data: any, context: functions.https.CallableContext) => {
    if (!context.auth) {
      throw new functions.https.HttpsError('unauthenticated', 'Nicht angemeldet');
    }

    const percent = Number(process.env.SALES_FEE_PERCENT || functions.config().platform?.sales_fee_percent || '20');
    return payConfirmedCredits(context.auth.uid, data || {}, percent, getStripe());
  });

/**
 * Manuelle Status-Aktualisierung: liest den aktuellen Connect-Status von Stripe
 * und schreibt ihn in users/{uid}. Für UI-„Status prüfen“-Button gedacht.
 */
export const refreshSellerStatus = functions
  .region('us-central1')
  .https.onCall(async (_data: any, context: functions.https.CallableContext) => {
    if (!context.auth) {
      throw new functions.https.HttpsError('unauthenticated', 'Nutzer muss angemeldet sein');
    }
    const userId = context.auth.uid;
    try {
      const stripe = getStripe();
      const userDoc = await admin.firestore().collection('users').doc(userId).get();
      if (!userDoc.exists) {
        throw new functions.https.HttpsError('not-found', 'User nicht gefunden');
      }
      const d = userDoc.data()!;
      const accId: string | undefined = d.stripeConnectAccountId;
      if((_data?.expectedUserId!==undefined&&_data.expectedUserId!==userId)||
         (_data?.expectedAccountId!==undefined&&_data.expectedAccountId!==accId))
        throw new functions.https.HttpsError('aborted','Account changed');
      if (!accId) {
        throw new functions.https.HttpsError('failed-precondition', 'Kein verbundenes Verkäufer-Konto vorhanden');
      }
      if(d.sellerDisconnecting)await reconcileDisconnect(userDoc,stripe);
      const account = await ownedStripeAccount(stripe, accId, userId);
      await handleAccountUpdated(account, userDoc.readTime,userId);
      return {status:sellerAccountStatus(account), payoutsEnabled:account.payouts_enabled};
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Seller status refresh failed');
      throw new functions.https.HttpsError('internal', 'Status unavailable.');
    }
  });

/**
 * A preview uses a separate field so older servers also reject it as a write.
 * Check the actual account mode again before applying the confirmed action.
 */
async function reconcileDisconnect(profile:FirebaseFirestore.DocumentSnapshot,stripe:Stripe){
  const accountId=profile.get('stripeConnectAccountId');
  if(!accountId || !profile.get('sellerDisconnecting'))return;
  const lock=profile.ref.collection('sellerOnboarding').doc('disconnect'),prior=await lock.get();
  if(prior.get('accountId')!==accountId||prior.get('until')>Date.now())return;
  // Never replay a destructive action. A failed provider read is inconclusive.
  const account=await stripe.accounts.retrieve(accountId);
  if(account.deleted){await handleAccountDeauthorized(accountId);return;}
  if(!await stripeAccountBelongsTo(account,profile.id))return;
  await profile.ref.firestore.runTransaction(async tx=>{
    const [current,active]=await tx.getAll(profile.ref,lock);
    if(current.get('stripeConnectAccountId')!==accountId||!current.get('sellerDisconnecting')||
        !active.updateTime?.isEqual(prior.updateTime!)||await accountDeletionPending(tx,profile.id))return;
    tx.delete(lock);
    tx.update(profile.ref,{sellerDisconnecting:admin.firestore.FieldValue.delete()});
  });
  await handleAccountUpdated(account,prior.readTime,profile.id);
}

export const reconcileSellerDisconnects=functions.pubsub.schedule('every 5 minutes').onRun(async()=>{
  const db=admin.firestore(), cursor=db.doc('paymentMaintenance/disconnects'),last=await cursor.get();
  let query=db.collection('users').where('sellerDisconnecting','==',true).orderBy(admin.firestore.FieldPath.documentId()).limit(25);
  if(last.exists)query=query.startAfter(last.get('uid'));
  const page=await query.get();
  for(const row of page.docs){
    try {await reconcileDisconnect(row,getStripe());}
    catch {console.warn('Seller disconnect still awaiting provider confirmation');}
  }
  if(page.size===25)await cursor.set({uid:page.docs[24].id});
  else if(last.exists)await cursor.delete();
});

function openSellerOrders(account:string) {
  const db=admin.firestore();
  return [
    db.collection('mediaDirectFeeReservations').where('account','==',account).where('state','==','reserved'),
    db.collection('campaignMediaOrders').where('sellerDestinations','array-contains',account).where('state','==','open'),
    db.collection('ghostCashOrders').where('destination','==',account).where('state','==','pending'),
    db.collection('mediaSellerTransfers').where('destination','==',account).where('nextAttemptAt','>=',0),
    db.collection('mediaSellerTransfers').where('destination','==',account).where('manualReview','==',true),
  ];
}

async function clearExpiredReservations(profile:FirebaseFirestore.DocumentReference,expected:string,stripe:Stripe){
  const owner=await profile.get();
  if(owner.get('stripeConnectAccountId')!==expected || owner.get('sellerDisconnecting'))return;
  const [direct,carts]=openSellerOrders(expected);
  const [fees,baskets]=await Promise.all([direct.limit(5).get(),carts.limit(5).get()]);
  const refs=fees.docs.flatMap(row=>['mediaCheckoutOrders','campaignMediaOrders'].map(table=>profile.firestore.doc(table+'/'+row.id)));
  const orders=refs.length?await profile.firestore.getAll(...refs):[];
  await checkExpiredCheckouts([...orders.filter(row=>row.get('stripeAccount')===expected),...baskets.docs],()=>stripe);
}

export const disconnectSellerAccount = functions
  .region('us-central1')
  .https.onCall(async (data: any, context: functions.https.CallableContext) => {
    if (!context.auth) {
      throw new functions.https.HttpsError('unauthenticated', 'Nutzer muss angemeldet sein');
    }
    const userId = context.auth.uid;
    try {
      const preview = typeof data?.previewAccountId === 'string';
      const expected = preview ? data.previewAccountId : data?.accountId;
      if (data?.expectedUserId !== userId || !expected || typeof expected !== 'string' ||
          (preview ? data.accountId != null : !['unlink','delete'].includes(data.confirmation))) {
        throw new functions.https.HttpsError('failed-precondition','Confirm the current account action.');
      }
      const stripe = getStripe();
      const ref = admin.firestore().collection('users').doc(userId);
      const lock = ref.collection('sellerOnboarding').doc('disconnect');
      if(preview)await clearExpiredReservations(ref,expected,stripe);
      const accId = await ref.firestore.runTransaction(async tx=>{
        const snap=await tx.get(ref);
        if(!snap.exists || await accountDeletionPending(tx,userId)) throw new functions.https.HttpsError('not-found','User nicht gefunden');
        const id=snap.get('stripeConnectAccountId') as string | undefined;
        if(!id)return null;
        if(id!==expected) throw new functions.https.HttpsError('failed-precondition','Connection changed.');
        const prior = await tx.get(lock);
        if (snap.get('sellerDisconnecting') && prior.get('accountId')===id &&
            prior.get('until')>Date.now()) throw new functions.https.HttpsError('aborted','Disconnect in progress.');
        if(snap.get('pendingWithdrawal')) throw new functions.https.HttpsError('failed-precondition','Bitte die laufende Auszahlung zuerst abschließen.');
        const open=await Promise.all(openSellerOrders(id).map(q=>tx.get(q.limit(1).select())));
        if(open.some(q=>!q.empty))throw new functions.https.HttpsError('failed-precondition',
          'Bitte zuerst offene Käufe und Verkaufsauszahlungen abschließen.',{reason:'open_sales'});
        if(preview)return id;
        // Longer than this callable's lifetime. Ambiguous failures can be
        // reconciled by retrying the same account after the lease expires.
        tx.set(lock,{accountId:id,until:Date.now()+120000});
        tx.update(ref,{sellerDisconnecting:true});
        return id;
      });
      if(!accId)return {ok:true};
      try {
        const account=await stripe.accounts.retrieve(accId);
        if(!account.deleted) {
          if(!await stripeAccountBelongsTo(account,userId)) throw new functions.https.HttpsError('permission-denied','Kontozuordnung konnte nicht bestätigt werden.');
          if(preview) return {action:sellerDisconnectAction(account)};
          await disconnectConnectedAccount(stripe,account,data.confirmation,process.env.HAUAU_STRIPE_CONNECT_CLIENT_ID || functions.config().stripe?.connect_client_id);
        }
      }catch(error){
        const code=(error as {code?:string}).code;
        if(code!=='resource_missing'){
          if(!preview && ((error as {type?:string}).type==='StripeInvalidRequestError' || error instanceof functions.https.HttpsError))
            await ref.firestore.runTransaction(async tx=>{
              if((await tx.get(ref)).get('stripeConnectAccountId')===accId){
                tx.update(ref,{sellerDisconnecting:admin.firestore.FieldValue.delete()});
                tx.delete(lock);
              }
            });
          throw error;
        }
      }
      // Missing/deleted accounts only require clearing the old local binding.
      if(preview)return {action:'unlink'};
      await ref.firestore.runTransaction(async tx=>{
        if((await tx.get(ref)).get('stripeConnectAccountId')!==accId)return;
        tx.delete(lock);
        tx.set(sellerAccountBinding(accId),{uid:userId,status:'disconnected',disconnectedAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
        tx.update(ref,{isSeller:false,stripeConnectAccountId:admin.firestore.FieldValue.delete(),stripeDirectChargeAccountId:admin.firestore.FieldValue.delete(),
          sellerDisconnectRequested:admin.firestore.FieldValue.delete(),
          sellerDisconnectRequestedAt:admin.firestore.FieldValue.delete(),
          sellerDisconnectRequestedAccountId:admin.firestore.FieldValue.delete(),
          sellerDisconnecting:admin.firestore.FieldValue.delete(),stripeConnectStatus:'disabled',payoutsEnabled:false,
          updatedAt:admin.firestore.FieldValue.serverTimestamp()});
      });
      return { ok: true };
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Seller disconnect failed');
      throw new functions.https.HttpsError('internal', 'Disconnect could not be confirmed.');
    }
  });

/**
 * Nur Anfrage: Verkäufer‑Konto‑Auflösung beantragen (wird von Admin/Plattform ausgeführt).
 */
export const requestSellerDisconnect = functions
  .region('us-central1')
  .https.onCall(async (data: any, context: functions.https.CallableContext) => {
    if (!context.auth) {
      throw new functions.https.HttpsError('unauthenticated', 'Nutzer muss angemeldet sein');
    }
    const userId = context.auth.uid;
    if (data?.expectedUserId !== userId || typeof data?.accountId !== 'string' || !data.accountId) {
      throw new functions.https.HttpsError('failed-precondition','Confirm the current account.');
    }
    try {
      const userRef = admin.firestore().collection('users').doc(userId);
      async function connection(tx: FirebaseFirestore.Transaction, initial?: FirebaseFirestore.DocumentSnapshot) {
        const profile = await tx.get(userRef);
        const id = profile.get('stripeConnectAccountId');
        if (!profile.exists || id !== data.accountId || await accountDeletionPending(tx,userId) ||
            initial && (initial.get('stripeConnectAccountId') !== id || !profile.createTime?.isEqual(initial.createTime!))) {
          throw new functions.https.HttpsError('failed-precondition','Connection changed.');
        }
        return profile;
      }
      const initial = await userRef.firestore.runTransaction(tx=>connection(tx),{readOnly:true});
      const accId = initial.get('stripeConnectAccountId');
      const stripe = getStripe();
      await ownedStripeAccount(stripe, accId, userId);
      // The ownership lookup may have outlived the active profile. Keep the
      // provider write outside Firestore retries and recheck before committing.
      await userRef.firestore.runTransaction(tx=>connection(tx,initial),{readOnly:true});
      try {
        await stripe.accounts.update(accId, {
          metadata: {
            disconnect_requested: 'true',
            disconnect_requested_at: Date.now().toString(),
          },
        });
      } catch {
        console.warn('Seller metadata update failed');
      }
      await userRef.firestore.runTransaction(async tx => {
        await connection(tx,initial);
        tx.update(userRef,{sellerDisconnectRequested:true,sellerDisconnectRequestedAccountId:accId,
          sellerDisconnectRequestedAt:admin.firestore.FieldValue.serverTimestamp()});
      });
      return { ok: true };
    } catch (e: any) {
      if (e instanceof functions.https.HttpsError) throw e;
      console.error('Seller disconnect request failed');
      throw new functions.https.HttpsError('internal', 'Disconnect request unavailable.');
    }
  });

export const createSellerDashboardLink = functions
  .region('us-central1')
  .https.onCall(async (_data: any, context: functions.https.CallableContext) => {
    if (!context.auth) {
      throw new functions.https.HttpsError('unauthenticated', 'Nutzer muss angemeldet sein');
    }
    const userId = context.auth.uid;
    try {
      const stripe = getStripe();
      const userDoc = await admin.firestore().collection('users').doc(userId).get();
      if (!userDoc.exists) {
        throw new functions.https.HttpsError('not-found', 'User nicht gefunden');
      }
      const userData = userDoc.data()!;
      if (!userData.stripeConnectAccountId) {
        throw new functions.https.HttpsError('failed-precondition', 'Kein Connected Account vorhanden');
      }
      const id = userData.stripeConnectAccountId;
      if ((_data?.expectedUserId !== undefined && _data.expectedUserId !== userId) ||
          (_data?.expectedAccountId !== undefined && _data.expectedAccountId !== id)) {
        throw new functions.https.HttpsError('permission-denied', 'Account changed');
      }
      const checkDashboard=()=>userDoc.ref.firestore.runTransaction(async tx=>{
        const profile=await tx.get(userDoc.ref);
        if(profile.get('stripeConnectAccountId')!==id || profile.get('sellerDisconnecting') ||
            await accountDeletionPending(tx,userId))
          throw new functions.https.HttpsError('permission-denied','Account changed');
      },{readOnly:true});
      await checkDashboard();
      const account=await ownedStripeAccount(stripe, id, userId);
      const url = await sellerDashboardUrl(stripe,account);
      await checkDashboard();
      return {url};
    } catch (error: any) {
      if (error instanceof functions.https.HttpsError) throw error;
      console.error('Seller dashboard link unavailable');
      throw new functions.https.HttpsError('internal', 'Dashboard unavailable.');
    }
  });

