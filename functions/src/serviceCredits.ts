import * as admin from 'firebase-admin';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

export const liveAvatarCost = 25;

export function generationRef(uid: string, id: unknown) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
    throw new HttpsError('invalid-argument', 'Invalid generation request.');
  }
  return admin.firestore().collection('liveAvatarPayments').doc(uid).collection('requests').doc(id);
}

export async function ownedAvatar(tx: FirebaseFirestore.Transaction, uid: string, avatarId: unknown) {
  if (typeof avatarId !== 'string' || !avatarId || avatarId.includes('/') || ['.', '..'].includes(avatarId)) {
    throw new HttpsError('invalid-argument', 'Invalid avatar.');
  }
  const avatar = await tx.get(admin.firestore().collection('avatars').doc(avatarId));
  if (avatar.get('userId') !== uid) throw new HttpsError('permission-denied', 'Avatar access denied.');
  return avatar;
}

export const spendServiceCredits = onCall({ region: 'us-central1' }, async (req) => {
  const uid = req.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'User must be authenticated');
  }

  const { credits, service, avatarId, metadata } = req.data || {};

  const creditNum = parseInt(String(credits), 10);
  if (!creditNum || creditNum <= 0) {
    throw new HttpsError('invalid-argument', 'credits must be a positive integer');
  }
  if (!service || typeof service !== 'string') {
    throw new HttpsError('invalid-argument', 'service is required');
  }

  const db = admin.firestore();
  const userRef = db.collection('users').doc(uid);

  const payment = service === 'liveAvatar' && req.data.generationRequestId !== undefined
    ? generationRef(uid, req.data.generationRequestId) : null;
  if (payment && (credits !== liveAvatarCost || typeof metadata?.model !== 'string')) {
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
    }
    const snap = await tx.get(userRef);
    const data = snap.data() || {};
    const current = (data.credits as number | undefined) ?? 0;

    if (current < creditNum) {
      throw new HttpsError('failed-precondition', 'NOT_ENOUGH_CREDITS');
    }

    tx.set(
      userRef,
      {
        credits: admin.firestore.FieldValue.increment(-creditNum),
        creditsSpent: admin.firestore.FieldValue.increment(creditNum),
      },
      { merge: true },
    );

    const txRef = userRef.collection('transactions').doc();
    tx.set(txRef, {
      userId: uid,
      type: 'service_spent',
      service,
      credits: creditNum,
      avatarId: avatarId || null,
      metadata: metadata || null,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      status: 'completed',
    });

    if (payment) {
      tx.create(payment, {
        avatarId, model: metadata.model, credits: creditNum, transactionId: txRef.id,
        remaining: current - creditNum, state: 'paid', createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    }
    return { ok: true, remaining: current - creditNum };
  });
});
