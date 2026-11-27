import * as admin from 'firebase-admin';
import {HttpsError} from 'firebase-functions/v2/https';
import {debitWallet} from './marketWallet';
import {walletAmount, walletChanges} from './centWallet';

// Called after principal authorization, or directly with project operator IAM.
export async function grantCreditGift(db: FirebaseFirestore.Firestore, auth: admin.auth.Auth, issuer: string, input: {
  id: unknown; email: unknown; credits: unknown; action?:unknown; reason?:unknown;
}) {
  const {id, credits} = input;
  const action=input.action??'gift';
  const reason=typeof input.reason==='string'?input.reason.trim():'';
  const actions=['gift','debit','freeze','unfreeze','holdPayout','releasePayout'];
  if(typeof action!=='string'||!actions.includes(action)||reason.length>500||(action!=='gift'&&!reason))
    throw new HttpsError('invalid-argument','Aktion und Begründung prüfen.');
  const monetary=action==='gift'||action==='debit';
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ||
      !email || email.length > 254 || typeof credits !== 'number' || !Number.isSafeInteger(credits) || (monetary ? credits <= 0 : credits !== 0)) {
    throw new HttpsError('invalid-argument', 'Eine registrierte E-Mail-Adresse und eine positive ganze Creditanzahl angeben.');
  }

  const gift = db.collection('adminCreditGifts').doc(id);
  const replay = (doc: FirebaseFirestore.DocumentSnapshot) => {
    if (doc.get('issuer') !== issuer || doc.get('email') !== email || doc.get('credits') !== credits || (doc.get('action')??'gift')!==action || (doc.get('reason')??'')!==reason) {
      throw new HttpsError('already-exists', 'Diese Buchungsnummer ist bereits vergeben.');
    }
    return {id, credits, balanceAfter: doc.get('balanceAfter') as number};
  };
  const existing = await gift.get();
  if (existing.exists) return replay(existing);
  const recipient = await auth.getUserByEmail(email).catch((error: {code?: string}) => {
    if (error.code === 'auth/user-not-found' || error.code === 'auth/invalid-email') {
      throw new HttpsError('not-found', 'Kein registriertes Konto mit dieser E-Mail-Adresse gefunden.');
    }
    throw error;
  });
  if (recipient.disabled && action==='gift') throw new HttpsError('failed-precondition', 'Das Empfängerkonto ist gesperrt.');
  const profile = db.collection('users').doc(recipient.uid);
  return db.runTransaction(async tx => {
    const [prior, account] = await tx.getAll(gift, profile);
    if (prior.exists) return replay(prior);
    if (!account.exists) throw new HttpsError('failed-precondition', 'Das Hauau-Profil des Empfängers fehlt.');
    const profileData=account.data()!;
    let change:FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>;
    if(action==='gift')change=walletChanges(profileData,{credits});
    else if(action==='debit')change=debitWallet(profileData,credits,true);
    else change=action==='freeze'||action==='unfreeze'?{creditsFrozen:action==='freeze'}:{payoutsFrozen:action==='holdPayout'};
    const balanceAfter = walletAmount({...profileData,...change});
    const createdAt = admin.firestore.FieldValue.serverTimestamp();
    tx.update(profile, change);
    tx.create(gift, {issuer, userId: recipient.uid, email, action, reason, credits, balanceAfter, createdAt});
    tx.create(profile.collection('transactions').doc((action==='gift'?'gift_':'adj_') + id), {
      type: action==='gift'?'credit_gift':'wallet_adjustment', action, reason, userId: recipient.uid, credits:action==='debit'?-credits:credits, creditUnit: 'cent', status: 'completed', createdAt,
    });
    return {id, credits, balanceAfter};
  });
}
