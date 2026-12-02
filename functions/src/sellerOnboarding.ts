import * as admin from 'firebase-admin';
import {https} from 'firebase-functions/v1';
import type Stripe from 'stripe';
import {randomUUID} from 'node:crypto';
import {activeProjectId} from './config';
import {ownedStripeAccount} from './stripeAccountOwner';

const consentVersion = 'stripe-profile-v1';
type Profile = FirebaseFirestore.DocumentData;
const text = (value:unknown) => typeof value === 'string' && value.trim() ? value.trim().slice(0,200) : undefined;

export function onboardingDetails(profile:Profile, input:{country:string; email:string; businessType:string}) {
  const {country,email,businessType} = input;
  const company = businessType === 'company';
  const address:Stripe.AddressParam = {country};
  for (const [field, key, businessKey] of [
    ['line1','street','businessStreet'], ['postal_code','postalCode','businessPostalCode'], ['city','city','businessCity'],
  ] as const) {
    const value = text((company ? profile[businessKey] : undefined) ?? profile[key] ?? profile.address?.[key]);
    if (value) address[field] = value;
  }
  const firstName = text(profile.firstName), lastName = text(profile.lastName), companyName = text(profile.businessName ?? profile.companyName);
  const details:Stripe.AccountCreateParams = {
    type:'express', country, email, business_type:company?'company':'individual',
    capabilities:{card_payments:{requested:true},transfers:{requested:true}},
    settings:{payouts:{schedule:{interval:'monthly',monthly_anchor:28}}},
    ...(company ? {company:{address,...(companyName && {name:companyName})}} :
      {individual:{address, ...(firstName && {first_name:firstName}), ...(lastName && {last_name:lastName})}}),
  };
  return details;
}

export function appOrigin(requested:unknown, host?:string) {
  const project = activeProjectId();
  const configured = new URL(process.env.APP_URL || 'https://'+project+'.web.app').origin;
  if (typeof requested !== 'string') return configured;
  let origin:URL;
  try {origin = new URL(requested);} catch {return configured;}
  if (origin.origin !== host) return configured;
  if ([configured,'https://'+project+'.web.app','https://'+project+'.firebaseapp.com'].includes(origin.origin)) return origin.origin;
  if (project==='hauau-dev' && ['localhost','127.0.0.1','[::1]'].includes(origin.hostname) && ['http:','https:'].includes(origin.protocol)) return origin.origin;
  return configured;
}

export async function startSellerOnboarding(stripe:Stripe, uid:string, input:Record<string,unknown>, host?:string) {
  const db=admin.firestore(), user=db.collection('users').doc(uid);
  const order=user.collection('sellerOnboarding').doc('current');
  const request=await db.runTransaction(async tx=>{
    const [profile,prior]=await tx.getAll(user,order);
    if(!profile.exists) throw new https.HttpsError('not-found','Profil fehlt.');
    if(profile.get('sellerDisconnecting'))throw new https.HttpsError('failed-precondition','Die Kontotrennung läuft.');
    if(profile.get('stripeConnectAccountId')) return {account:profile.get('stripeConnectAccountId') as string} as const;
    const country=String(input.country??'').trim().toUpperCase(), email=String(input.email??'').trim();
    if(input.consent!==consentVersion || !/^[A-Z]{2}$/.test(country) || email.length>254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !['individual','company'].includes(String(input.businessType)))
      throw new https.HttpsError('invalid-argument','Bitte Kontotyp, Land, E-Mail und Datenübermittlung bestätigen.');
    if(prior.get('state')==='creating') return {draft:prior.data()!} as const;
    const draft={id:randomUUID(),started:Date.now(),state:'creating',consent:consentVersion,
      details:onboardingDetails({...profile.data(), ...(input.businessType==='company' && text(input.companyName) && {businessName:text(input.companyName)})},{country,email,businessType:String(input.businessType)})};
    tx.set(order,draft);
    return {draft} as const;
  });
  let account:Stripe.Account;
  if(request.account) account=await ownedStripeAccount(stripe,request.account,uid);
  else {
    const draft=request.draft!;
    const metadata={userId:uid,onboardingId:draft.id};
    if(Date.now()-draft.started>=23*3600000) {
      let found:Stripe.Account|undefined;
      for await(const existing of stripe.accounts.list({created:{gte:Math.floor(draft.started/1000)-60},limit:100})) {
        if(existing.metadata?.userId===uid && existing.metadata.onboardingId===draft.id){found=existing;break;}
      }
      if(!found) {
        // No external account was created during the previous key's lifetime.
        await db.runTransaction(async tx=>{
          const prior=await tx.get(order);
          if(prior.get('state')==='creating' && prior.get('id')===draft.id)tx.update(order,{state:'expired'});
        });
        throw new https.HttpsError('aborted','Bitte die Einrichtung erneut starten.');
      }
      account=found;
    }else{
      try {
        account=await stripe.accounts.create({...draft.details,metadata},{idempotencyKey:'seller-'+draft.id});
      } catch(error) {
        if((error as {type?:string}).type==='StripeInvalidRequestError'){
          await db.runTransaction(async tx=>{
            const prior=await tx.get(order);
            if(prior.get('state')==='creating' && prior.get('id')===draft.id)tx.update(order,{state:'rejected'});
          });
        }
        throw error;
      }
    }
    await db.runTransaction(async tx=>{
      const [profile,prior]=await tx.getAll(user,order);
      if(profile.get('stripeConnectAccountId')===account.id)return;
      if(!profile.exists || profile.get('stripeConnectAccountId') || prior.get('state')!=='creating' || prior.get('id')!==draft.id)
        throw new https.HttpsError('aborted','Verkäuferkonto hat sich geändert.');
      tx.update(user,{isSeller:true,businessType:draft.details.business_type,stripeConnectAccountId:account.id,
        ...(draft.details.company?.name && {businessName:draft.details.company.name}),
        stripeConnectStatus:'pending',payoutsEnabled:false,updatedAt:admin.firestore.FieldValue.serverTimestamp()});
      tx.update(order,{state:'linked',accountId:account.id,linkedAt:admin.firestore.FieldValue.serverTimestamp(),
        details:admin.firestore.FieldValue.delete()});
    });
  }
  if(account.charges_enabled && account.payouts_enabled)return {accountId:account.id,status:'active'};
  const origin=appOrigin(input.origin,host);
  const link=await stripe.accountLinks.create({account:account.id,type:'account_onboarding',
    refresh_url:origin+'/?seller_return=refresh#/seller-onboarding',
    return_url:origin+'/?seller_return=complete#/seller-onboarding'});
  return {accountId:account.id,url:link.url,status:'pending'};
}
