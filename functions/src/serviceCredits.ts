import {walletAmount, normalizeWallet} from './centWallet';
import {debitWallet, earnedBalance, serviceRefundPosting} from './marketWallet';
import {liveVoiceChat} from './chatCapabilities';
import {accountDeletionPending} from './stripeAccountOwner';
import * as admin from 'firebase-admin';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

export const liveAvatarCost = 250;

// bitHuman selects the rendering model when LiveKit opens AvatarSession.
// The agent generation API only receives the source media and prompt.
export const isLiveAvatarModel = (value:unknown):value is 'essence'|'expression' =>
  value === 'essence' || value === 'expression';

export function livePlaybackModel(selected:unknown, readyModels:unknown[]) {
  if (!readyModels.length) return undefined;
  const recorded = new Set(readyModels.filter(value => value != null));
  // Legacy receipts can lack a model. Prefer a single recorded choice over
  // the SDK default whenever the old profile has no model of its own.
  const model = selected ?? (recorded.size === 0 ? 'essence' : recorded.size === 1 ? [...recorded][0] : undefined);
  return isLiveAvatarModel(model) && (!recorded.size || recorded.has(model)) ? model : undefined;
}

export function generationRef(uid: string, id: unknown) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
    throw new HttpsError('invalid-argument', 'Invalid generation request.');
  }
  return admin.firestore().collection('liveAvatarPayments').doc(uid).collection('requests').doc(id);
}

export async function ownedAvatar(tx: FirebaseFirestore.Transaction, uid: string, avatarId: unknown,
    operation: 'claim' | 'status' = 'claim') {
  if (typeof avatarId !== 'string' || !avatarId || avatarId.includes('/') || ['.', '..'].includes(avatarId)) {
    throw new HttpsError('invalid-argument', 'Invalid avatar.');
  }
  const db = admin.firestore();
  // The reversible preflight blocks new work. Only a committed erasure can
  // invalidate an existing result while it is being settled.
  const deleting = operation === 'claim' ? await accountDeletionPending(tx, uid) :
    (await tx.get(db.collection('accountErasures').doc(uid))).exists;
  if (deleting) throw new HttpsError('failed-precondition', 'Account unavailable.');
  const avatar = await tx.get(db.collection('avatars').doc(avatarId));
  if (avatar.get('userId') !== uid) throw new HttpsError('permission-denied', 'Avatar access denied.');
  if (avatar.get('deleting')) throw new HttpsError('failed-precondition', 'Avatar unavailable.');
  return avatar;
}

// The provider has no lookup by our request ID. The original debit and its
// compensating entry share a transaction with the terminal payment state.
export async function refundLiveAvatar(tx: FirebaseFirestore.Transaction,
    receipt: FirebaseFirestore.DocumentSnapshot, reason: string) {
  const uid = receipt.ref.parent.parent!.id;
  const user = admin.firestore().collection('users').doc(uid);
  const debitId = receipt.get('transactionId');
  if (typeof debitId !== 'string' || !debitId || debitId.includes('/') || (receipt.get('creditUnit')==='cent'?receipt.get('credits'):receipt.get('credits')*10) !== liveAvatarCost) {
    throw new Error('Live avatar payment has no matching debit');
  }
  const debit = await tx.get(user.collection('transactions').doc(debitId));
  if (debit.get('userId') !== uid || debit.get('type') !== 'service_spent' || debit.get('service') !== 'liveAvatar' ||
      debit.get('avatarId') !== receipt.get('avatarId') || (debit.get('creditUnit')==='cent'?debit.get('credits'):debit.get('credits')*10) !== liveAvatarCost || debit.get('status') !== 'completed') {
    throw new Error('Live avatar debit does not match payment');
  }
  const profile=(await tx.get(user)).data();
  const amount=debit.get('creditUnit')==='cent'?debit.get('credits'):debit.get('credits')*10;
  const refund = user.collection('transactions').doc();
  const now = admin.firestore.FieldValue.serverTimestamp();
  const {changes,debtOffsetCents}=serviceRefundPosting(profile,amount,debit.get('earnedUsed')??0);
  tx.create(refund, {type:'service_refund', userId:uid, service:'liveAvatar', credits:amount,creditUnit:'cent',debtOffsetCents,
    avatarId:receipt.get('avatarId'), generationRequestId:receipt.id, originalTransactionId:debitId,
    status:'completed', createdAt:now, reason});
  tx.update(debit.ref, {status:'refunded', refundTransactionId:refund.id});
  tx.update(user,changes);
  tx.update(receipt.ref, {state:'refunded', refundTransactionId:refund.id, refundedAt:now, reason});
  return {status:'refunded'};
}

export const normalizeCreditWallet=onCall({region:'us-central1'},async req=>{
  if(!req.auth)throw new HttpsError('unauthenticated','Anmeldung erforderlich.');
  const ref=admin.firestore().collection('users').doc(req.auth.uid);
  const result = await normalizeWallet(ref);
  if (!result) throw new HttpsError('not-found','Profil fehlt.');
  return result;
});

export const spendServiceCredits = onCall({ region: 'us-central1' }, async (req) => {
  const uid = req.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'User must be authenticated');
  }

  const { credits, service, avatarId, metadata } = req.data || {};

  if (!liveVoiceChat() && (service === 'voiceCloneChat' || service === 'liveAvatar')) {
    throw new HttpsError('unavailable','Live voice unavailable.');
  }
  // Cloning and dynamics reserve their fee inside the validated generation request.
  if (service === 'voiceClone' || service === 'dynamics' || service === 'voiceClonePreview') {
    throw new HttpsError('failed-precondition', 'Submit the training request with the current app.');
  }
  const cost=req.data.creditUnit==='cent'?credits:credits*10;
  if (!Number.isSafeInteger(credits) || !Number.isSafeInteger(cost) || cost <= 0) {
    throw new HttpsError('invalid-argument', 'credits must be a positive integer');
  }
  if (!service || typeof service !== 'string') {
    throw new HttpsError('invalid-argument', 'service is required');
  }

  const db = admin.firestore();
  const userRef = db.collection('users').doc(uid);

  const payment = service === 'liveAvatar'
    ? generationRef(uid, req.data.generationRequestId) : null;
  if (payment && (cost !== liveAvatarCost || typeof metadata?.model !== 'string')) {
    throw new HttpsError('invalid-argument', 'Invalid live avatar payment.');
  }
  return await db.runTransaction(async (tx) => {
    if (payment) {
      await ownedAvatar(tx, uid, avatarId);
      const previous = await tx.get(payment);
      if (previous.exists) {
        if (previous.get('avatarId') !== avatarId || previous.get('model') !== metadata.model) {
          throw new HttpsError('already-exists', 'This payment belongs to a different request.');
        }
        return { ok: true, remaining: previous.get('remaining') };
      }
      if (!isLiveAvatarModel(metadata.model)) {
        throw new HttpsError('invalid-argument', 'Invalid live avatar model.');
      }
    } else if (await accountDeletionPending(tx, uid)) {
      throw new HttpsError('failed-precondition', 'Account unavailable.');
    }
    const snap = await tx.get(userRef);
    const data = snap.data() || {};
    const current = walletAmount(data);

    if (current < cost) {
      throw new HttpsError('failed-precondition', 'NOT_ENOUGH_CREDITS');
    }

    tx.set(
      userRef,
      {
        ...debitWallet(data,cost),
      },
      { merge: true },
    );

    const txRef = userRef.collection('transactions').doc();
    tx.set(txRef, {
      userId: uid,
      type: 'service_spent',
      ...(payment && {generationRequestId:payment.id,earnedUsed: Math.max(0,earnedBalance(data)-(current-cost))}),
      service,
      credits: cost,creditUnit:'cent',
      avatarId: avatarId || null,
      metadata: metadata || null,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      status: 'completed',
    });

    if (payment) {
      tx.create(payment, {
        avatarId, model: metadata.model, credits: cost, creditUnit:'cent', transactionId: txRef.id,
        remaining: current - cost, state: 'paid', createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    }
    return { ok: true, remaining: current - cost };
  });
});
