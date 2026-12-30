import * as admin from 'firebase-admin';
import {https} from 'firebase-functions/v1';
import type Stripe from 'stripe';
import {createHash,randomUUID} from 'node:crypto';
import {activeProjectId} from './config';
import {accountDeletionPending, ownedStripeAccount, sellerAccountBinding} from './stripeAccountOwner';
import {hasSellerFeeConsent} from './sellerFees';
import {isDirectChargeAccount, sellerAccountStatus} from './directChargeAccount';

const consentVersion = 'stripe-email-v1';
const previousConsentVersion = 'stripe-country-email-v1';

export function appOrigin(requested:unknown, host?:string, flow?:'mediaCheckout'|'sellerOnboarding'|'storageSubscription') {
  const project = activeProjectId();
  const configured = new URL(process.env.APP_URL || 'https://'+project+'.web.app').origin;
  if (typeof requested !== 'string') return configured;
  let origin:URL;
  try {origin = new URL(requested);} catch {return configured;}
  if (origin.origin !== host) return configured;
  if ((flow==='mediaCheckout'||flow==='sellerOnboarding'||flow==='storageSubscription') && project==='hauau-prod' &&
      ['https://hauau.de','https://www.hauau.de'].includes(origin.origin)) return origin.origin;
  if ([configured,'https://'+project+'.web.app','https://'+project+'.firebaseapp.com'].includes(origin.origin)) return origin.origin;
  if (project==='hauau-dev' && ['localhost','127.0.0.1','[::1]'].includes(origin.hostname) && ['http:','https:'].includes(origin.protocol)) return origin.origin;
  return configured;
}

export async function verifiedSellerEmail(uid:string, expected:unknown) {
  const user = await admin.auth().getUser(uid);
  if (user.disabled || !user.emailVerified || !user.email) {
    throw new https.HttpsError('failed-precondition','Bitte bestätige die E-Mail-Adresse deines hauau-Kontos.',{reason:'unverified_email'});
  }
  // The form value only confirms which address the seller saw.
  if (expected !== undefined && expected !== user.email) {
    throw new https.HttpsError('failed-precondition','Die Konto-E-Mail stimmt nicht überein. Öffne die Einrichtung erneut.',{reason:'email_changed'});
  }
  return user.email;
}

export async function startSellerOnboarding(stripe:Stripe, uid:string, input:Record<string,unknown>, host?:string) {
  const db=admin.firestore(), user=db.collection('users').doc(uid);
  const order=user.collection('sellerOnboarding').doc('current');
  const currentProfile=()=>db.runTransaction(async tx=>{
    const profile=await tx.get(user);
    if(!profile.exists || profile.get('sellerDisconnecting') || await accountDeletionPending(tx,uid)) {
      throw new https.HttpsError('failed-precondition','Account unavailable.');
    }
    return profile;
  },{readOnly:true});
  const initial=await currentProfile(), oldId=initial.get('stripeConnectAccountId') as string | undefined;
  const returnKey=(id:string)=>createHash('sha256').update(JSON.stringify(['seller-return',uid,id])).digest('hex');
  if(input.refreshKey!==undefined&&(!oldId||input.refreshKey!==returnKey(oldId)))
    throw new https.HttpsError('aborted','Verkäuferkonto hat sich geändert.');
  if(input.expectedUserId!==undefined && input.expectedUserId!==uid ||
     input.resumeAccount!==undefined && (!oldId||input.resumeAccount!==oldId))
    throw new https.HttpsError('aborted','Verkäuferkonto hat sich geändert.');
  async function checkConnection(expected:string|undefined) {
    const current=await currentProfile();
    if((current.get('stripeConnectAccountId') || null)!==(expected || null) ||
       !current.createTime?.isEqual(initial.createTime!)) {
      throw new https.HttpsError('aborted','Verkäuferkonto hat sich geändert.');
    }
  }
  const previous=oldId ? await ownedStripeAccount(stripe,oldId,uid) : undefined;
  const replacing=previous && !isDirectChargeAccount(previous) && input.replaceAccount===oldId;
  const request=await db.runTransaction(async tx=>{
    const [profile,prior]=await tx.getAll(user,order);
    if(!profile.exists || !profile.createTime?.isEqual(initial.createTime!) || await accountDeletionPending(tx,uid))
      throw new https.HttpsError('failed-precondition','Account unavailable.');
    if(profile.get('sellerDeclaration.version')!=='seller-professional-v1')
      throw new https.HttpsError('failed-precondition','Bitte zuerst die Verkäufererklärung auf hauau bestätigen.');
    if(!hasSellerFeeConsent(profile.data()))
      throw new https.HttpsError('failed-precondition','Bitte bestätige die Verkaufsgebühren auf hauau.');
    if(profile.get('sellerDisconnecting'))throw new https.HttpsError('failed-precondition','Die Kontotrennung läuft.');
    if((profile.get('stripeConnectAccountId') || null)!==(oldId || null)) {
      throw new https.HttpsError('aborted','Verkäuferkonto hat sich geändert.');
    }
    if(previous && !replacing) return {account:previous} as const;
    if(replacing && profile.get('pendingWithdrawal')) {
      throw new https.HttpsError('failed-precondition','Bitte die laufende Auszahlung zuerst abschließen.');
    }
    if((input.consent!==consentVersion && input.consent!==previousConsentVersion) ||
       (input.consent===consentVersion && typeof input.email!=='string'))
      throw new https.HttpsError('invalid-argument','Bitte die Übermittlung der bestätigten Konto-E-Mail bestätigen.');
    const email = await verifiedSellerEmail(uid,input.email);
    const emailKey=(id:string)=>createHash('sha256').update(JSON.stringify([id,email])).digest('hex');
    if(prior.get('state')==='creating' && (prior.get('previousAccountId') || null)===(oldId || null)) {
      return {draft:{id:prior.get('id') as string,started:prior.get('started') as number,
        changed:prior.get('model')==='direct-v1'&&prior.get('emailKey')!==emailKey(prior.get('id')),
        model:prior.get('model') as string|undefined},email} as const;
    }
    if(previous) {
      const historical=sellerAccountBinding(previous.id), binding=await tx.get(historical);
      if(binding.exists && (binding.get('uid')!==uid || binding.get('status')!=='active'))
        throw new https.HttpsError('aborted','Die bisherige Kontoverbindung hat sich geändert.');
      // The old onboarding record will be replaced; preserve the active binding even across a lost response.
      tx.set(historical,{uid,status:'active',onboardingId:previous.metadata?.onboardingId??null},{merge:true});
    }
    const draft={id:randomUUID(),started:Date.now(),state:'creating',consent:consentVersion,
      model:'direct-v1',previousAccountId:oldId || null};
    tx.set(order,{...draft,emailKey:emailKey(draft.id)});
    return {draft:{...draft,changed:false},email} as const;
  });
  let account:Stripe.Account;
  if(request.account) account=request.account;
  else {
    const draft=request.draft!;
    const email = request.email!;
    const expired = Date.now()-draft.started>=23*3600000;
    let found:Stripe.Account|undefined;
    const review=db.collection('stripeOnboardingReviews').doc(draft.id);
    if(expired || draft.changed || draft.model!=='direct-v1') {
      for await(const existing of stripe.accounts.list({created:{gte:Math.floor(draft.started/1000)-60},limit:100})) {
        if(existing.metadata?.onboardingId===draft.id && (!existing.metadata.userId || existing.metadata.userId===uid)){
          if(found)throw new https.HttpsError('aborted','Mehrdeutige Stripe-Zuordnung. Bitte Support kontaktieren.');
          found=existing;
        }
      }
      if(!found && expired) {
        // No external account was created during the previous key's lifetime.
        await db.runTransaction(async tx=>{
          const prior=await tx.get(order);
          if(prior.get('state')==='creating' && prior.get('id')===draft.id){
            tx.update(order,{state:'expired'});
            tx.delete(review);
          }
        });
        throw new https.HttpsError('aborted','Bitte die Einrichtung erneut starten.');
      }
      if(!found&&draft.changed)throw new https.HttpsError('failed-precondition',
        'Die frühere Stripe-Anfrage wird noch geprüft. Bitte versuche es später erneut.');
    }
    if(found) account=found;
    else {
      // This marker survives a lost provider response or an erasure during
      // account creation. Never silently create another external account.
      await db.runTransaction(async tx=>{
        const [profile,prior]=await tx.getAll(user,order);
        if(!profile.exists || !profile.createTime?.isEqual(initial.createTime!) || profile.get('sellerDisconnecting') ||
           (profile.get('stripeConnectAccountId')||null)!==(oldId||null) || await accountDeletionPending(tx,uid) ||
           prior.get('state')!=='creating'||prior.get('id')!==draft.id)
          throw new https.HttpsError('aborted','Verkäuferkonto hat sich geändert.');
        tx.set(review,{uid,started:draft.started,state:'awaiting_result'},{merge:true});
      });
      try {
        account=await stripe.accounts.create({
          // Stripe uses the platform's country-specific Connect onboarding settings.
          type:'standard', email,
          metadata:{onboardingId:draft.id},
        },{idempotencyKey:'seller-direct-'+draft.id});
      } catch(error) {
        if((error as {type?:string}).type==='StripeInvalidRequestError'&&
           (error as {code?:string}).code!=='idempotency_key_in_use'){
          await db.runTransaction(async tx=>{
            const prior=await tx.get(order);
            if(prior.get('state')==='creating' && prior.get('id')===draft.id){
              tx.update(order,{state:'rejected'});
              tx.delete(review);
            }
          });
        }
        throw error;
      }
    }
    const linked=await db.runTransaction(async tx=>{
      const binding=sellerAccountBinding(account.id);
      const [profile,prior,owner]=await tx.getAll(user,order,binding);
      if(owner.exists && owner.get('uid')!==uid) throw new https.HttpsError('permission-denied','Kontozuordnung widersprüchlich.');
      if(profile.get('stripeConnectAccountId')===account.id && owner.get('uid')===uid&&owner.get('status')==='active')return true;
      if(owner.get('status')==='disconnected'||!profile.exists || !profile.createTime?.isEqual(initial.createTime!) || await accountDeletionPending(tx,uid) ||
          (profile.get('stripeConnectAccountId') || null)!==(oldId || null) ||
          profile.get('sellerDisconnecting') || prior.get('state')!=='creating' || prior.get('id')!==draft.id ||
          (replacing && profile.get('pendingWithdrawal'))){
        tx.set(review,{uid,started:draft.started,accountId:account.id,state:'unlinked',at:admin.firestore.FieldValue.serverTimestamp()});
        return false;
      }
      if(previous && previous.id!==account.id) {
        const oldBinding=await tx.get(sellerAccountBinding(previous.id));
        if(oldBinding.get('uid')!==uid || oldBinding.get('status')!=='active')
          throw new https.HttpsError('aborted','Die bisherige Kontoverbindung hat sich geändert.');
        tx.update(oldBinding.ref,{status:'superseded',supersededAt:admin.firestore.FieldValue.serverTimestamp()});
      }
      tx.set(binding,{uid,status:'active',onboardingId:draft.id,linkedAt:admin.firestore.FieldValue.serverTimestamp()});
      tx.update(user,{isSeller:true,stripeConnectAccountId:account.id,
        sellerDisconnectRequested:admin.firestore.FieldValue.delete(),
        sellerDisconnectRequestedAt:admin.firestore.FieldValue.delete(),
        sellerDisconnectRequestedAccountId:admin.firestore.FieldValue.delete(),
        stripeDirectChargeAccountId:isDirectChargeAccount(account)?account.id:admin.firestore.FieldValue.delete(),
        stripeConnectStatus:sellerAccountStatus(account),payoutsEnabled:account.payouts_enabled===true,
        updatedAt:admin.firestore.FieldValue.serverTimestamp()});
      tx.update(order,{state:'linked',accountId:account.id,consent:input.consent,country:admin.firestore.FieldValue.delete(),
        emailKey:admin.firestore.FieldValue.delete(),
        linkedAt:admin.firestore.FieldValue.serverTimestamp(),
        details:admin.firestore.FieldValue.delete()});
      tx.delete(review);
      return true;
    });
    if(!linked)throw new https.HttpsError('aborted','Verkäuferkonto hat sich geändert.');
  }
  await checkConnection(account.id);
  if(!isDirectChargeAccount(account)) return {accountId:account.id,status:'reconnect_required'};
  if(sellerAccountStatus(account)==='active')return {accountId:account.id,status:'active'};
  const origin=appOrigin(input.origin,host,'sellerOnboarding');
  const link=await stripe.accountLinks.create({account:account.id,type:'account_onboarding',
    refresh_url:origin+'/?seller_return=refresh&seller_link='+returnKey(account.id)+'#/seller-onboarding',
    return_url:origin+'/?seller_return=complete#/seller-onboarding'});
  await checkConnection(account.id);
  return {accountId:account.id,url:link.url,status:'pending'};
}
