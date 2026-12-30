import * as admin from 'firebase-admin';
import {HttpsError} from 'firebase-functions/v2/https';
import {mediaKey} from './mediaPricing';
import {debitWallet} from './marketWallet';
import {campaignRole} from './campaignCatalog';
import {activeAccountOwners} from './stripeAccountOwner';
import {walletAmount, walletChanges} from './centWallet';
import {premiumGiftFields, premiumGiftPeriod, premiumGiftUnits} from './premiumGift';

export const walletOperations=['gift','premium','debit','freeze','unfreeze','holdPayout','releasePayout'];

// Keep retries bound to this receipt without retaining the address or free text.
const giftProof=(id:string,uid:string,email:string,reason:string)=>mediaKey(['credit-gift',id,uid,email,reason]);
const ledgerId=(action:string,id:string)=>(action==='gift'?'gift_':'adj_')+id;

export async function redactCreditGiftRecipients(db:FirebaseFirestore.Firestore,uid:string) {
  const receipts=db.collection('adminCreditGifts').where('userId','==',uid)
    .orderBy(admin.firestore.FieldPath.documentId()).limit(100);
  const ledger=db.collection('users').doc(uid).collection('transactions');
  let after:string|undefined;
  for (;;) {
    const page=after ? receipts.startAfter(after) : receipts;
    const next=await db.runTransaction(async tx=>{
      const {docs}=await tx.get(page);
      if(!docs.length)return;
      if(!(await tx.get(db.collection('accountErasures').doc(uid))).exists)throw Error('Missing account erasure');
      const actions=new Map<string,string>();
      for(const gift of docs) {
        const action=gift.get('action')??'gift';
        if(action!=='premium' && walletOperations.includes(action))actions.set(ledgerId(action,gift.id),action);
      }
      const entries=actions.size ? await tx.getAll(...Array.from(actions.keys(),id=>ledger.doc(id)),
        {fieldMask:['type','action','userId','reason']}) : [];
      for(const gift of docs) {
        const email=gift.get('email'),reason=gift.get('reason');
        if(email===undefined && reason===undefined)continue;
        tx.update(gift.ref,{
          email:admin.firestore.FieldValue.delete(),reason:admin.firestore.FieldValue.delete(),
          ...(typeof email==='string' && {replayProof:giftProof(gift.id,uid,email,reason??'')}),
        });
      }
      for(const entry of entries) {
        const action=actions.get(entry.id);
        if(entry.get('userId')===uid && (entry.get('action')??'gift')===action &&
          entry.get('type')===(action==='gift'?'credit_gift':'wallet_adjustment') && entry.get('reason')!==undefined) {
          tx.update(entry.ref,{reason:admin.firestore.FieldValue.delete()});
        }
      }
      return docs.length===100 ? docs[docs.length-1].id : undefined;
    });
    if(!next)return;
    after=next;
  }
}

// The recipient lookup can outlive the authorization at the callable boundary.
export async function grantCreditGift(db: FirebaseFirestore.Firestore, auth: admin.auth.Auth, issuer: string, input: {
  id: unknown; email: unknown; recipientKey?:unknown; credits: unknown; action?:unknown; reason?:unknown; months?:unknown; weeks?:unknown; days?:unknown;
}) {
  const {id, credits} = input;
  const action=input.action??'gift';
  const reason=typeof input.reason==='string'?input.reason.trim():'';
  const premium = action === 'premium';
  const duration = premiumGiftFields(input);
  const units = premiumGiftUnits.filter(unit => unit in duration);
  const unit = units[0];
  const count = duration[unit];
  if (premium ? units.length !== 1 || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1 : units.length !== 0) {
    throw new HttpsError('invalid-argument','Ungültige Laufzeit für das Premium-Geschenk.');
  }
  if(typeof action!=='string'||!walletOperations.includes(action)||reason.length>500||(action!=='gift'&&!premium&&!reason))
    throw new HttpsError('invalid-argument','Aktion und Begründung prüfen.');
  const monetary=action==='gift'||action==='debit';
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ||
      !email || email.length > 254 || typeof credits !== 'number' || !Number.isSafeInteger(credits) || (monetary ? credits <= 0 : credits !== 0)) {
    throw new HttpsError('invalid-argument', 'Eine registrierte E-Mail-Adresse und eine positive ganze Creditanzahl angeben.');
  }

  const gift = db.collection('adminCreditGifts').doc(id);
  const replay = (doc: FirebaseFirestore.DocumentSnapshot) => {
    if (doc.get('retired')===true) throw new HttpsError('already-exists','Diese Buchungsnummer ist bereits vergeben.');
    if (input.recipientKey && input.recipientKey!==mediaKey([doc.get('userId'),email])) throw new HttpsError('failed-precondition','recipient-changed');
    const sameDetails=doc.get('replayProof')!==undefined
      ? doc.get('replayProof')===giftProof(id,doc.get('userId'),email,reason)
      : doc.get('email')===email && (doc.get('reason')??'')===reason;
    if (doc.get('issuer') !== issuer || !sameDetails || doc.get('credits') !== credits || (doc.get('action')??'gift')!==action || premiumGiftUnits.some(key => doc.get(key) !== input[key])) {
      throw new HttpsError('already-exists', 'Diese Buchungsnummer ist bereits vergeben.');
    }
    return premium ? {id, ...duration, giftUntil:doc.get('giftUntil') as number} : {id, credits, balanceAfter: doc.get('balanceAfter') as number};
  };
  const existing = await gift.get();
  if (existing.exists) return replay(existing);
  const recipient = await auth.getUserByEmail(email).catch((error: {code?: string}) => {
    if (error.code === 'auth/user-not-found' || error.code === 'auth/invalid-email') {
      throw new HttpsError('not-found', 'Kein registriertes Konto mit dieser E-Mail-Adresse gefunden.');
    }
    throw error;
  });
  if(input.recipientKey!==undefined&&input.recipientKey!==mediaKey([recipient.uid,email])){
    throw new HttpsError('failed-precondition','recipient-changed');
  }
  if (recipient.disabled && (action==='gift' || premium)) throw new HttpsError('failed-precondition', 'Das Empfängerkonto ist gesperrt.');
  const profile = db.collection('users').doc(recipient.uid);
  return db.runTransaction(async tx => {
    const [prior, account] = await tx.getAll(gift, profile);
    const active = await activeAccountOwners(db,[issuer,recipient.uid],tx);
    if (!active.has(issuer) || await campaignRole(issuer,tx)!=='principal') {
      throw new HttpsError('permission-denied','principal-required');
    }
    if (prior.exists) return replay(prior);
    // A pending erasure may still need an existing hold released.
    if (action!=='unfreeze' && action!=='releasePayout' && !active.has(recipient.uid)) {
      throw new HttpsError('failed-precondition', 'Das Empfängerkonto wird gelöscht.');
    }
    if (!account.exists) throw new HttpsError('failed-precondition', 'Das hauau-Profil des Empfängers fehlt.');
    const createdAt = admin.firestore.FieldValue.serverTimestamp();
    if (premium && typeof count === 'number') {
      const owner = db.collection('ownerStorage').doc(recipient.uid);
      const current = await tx.get(owner);
      const {start, entitlement} = premiumGiftPeriod(current.data(), count, Date.now(), unit);
      const {giftUntil} = entitlement;
      tx.set(owner, entitlement, {merge:true});
      tx.set(db.doc('publicAvatarDirectory/changes'), {revision:createdAt}, {merge:true});
      tx.create(gift, {issuer, userId:recipient.uid, email, action, reason, credits, ...duration, start, giftUntil, createdAt});
      return {id, ...duration, giftUntil};
    }
    const profileData=account.data()!;
    let change:FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>;
    if(action==='gift')change=walletChanges(profileData,{credits});
    else if(action==='debit')change=debitWallet(profileData,credits,true);
    else change=action==='freeze'||action==='unfreeze'?{creditsFrozen:action==='freeze'}:{payoutsFrozen:action==='holdPayout'};
    const balanceAfter = walletAmount({...profileData,...change});
    // A hold release can race the erasure or arrive after its last page.
    // A temporary preflight reservation alone has not erased the account.
    const redact=!active.has(recipient.uid) && (await tx.get(db.collection('accountErasures').doc(recipient.uid))).exists;
    tx.update(profile, change);
    tx.create(gift, {issuer, userId: recipient.uid, action, credits, balanceAfter, createdAt,
      ...(redact ? {replayProof:giftProof(id,recipient.uid,email,reason)} : {email,reason})});
    tx.create(profile.collection('transactions').doc(ledgerId(action,id)), {
      type: action==='gift'?'credit_gift':'wallet_adjustment', action, ...(!redact && {reason}), userId: recipient.uid,
      credits:action==='debit'?-credits:credits, creditUnit: 'cent', status: 'completed', createdAt,
    });
    return {id, credits, balanceAfter};
  });
}
