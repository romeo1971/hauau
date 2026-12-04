import {HttpsError} from 'firebase-functions/v1/https';
import type Stripe from 'stripe';
import {isDirectChargeAccount,isDirectChargeProfile} from './directChargeAccount';
import {ownedStripeAccount} from './stripeAccountOwner';

export function sellerCheckoutAccount(profile:FirebaseFirestore.DocumentData|undefined):string{
  if(!profile||!isDirectChargeProfile(profile))
    throw new HttpsError('failed-precondition','Bitte das Verkäuferkonto für direkte Kartenzahlungen einrichten.');
  return profile.stripeConnectAccountId;
}

export async function assertSellerCanCharge(stripe:Stripe,id:string,sellerId:string){
  const account=await ownedStripeAccount(stripe,id,sellerId);
  if(account.id!==id||!isDirectChargeAccount(account)||!account.charges_enabled||!account.payouts_enabled)
    throw new HttpsError('failed-precondition','Das Verkäuferkonto kann derzeit keine direkten Kartenzahlungen annehmen.');
}

export function checkoutScope(account?:string):Stripe.RequestOptions{
  if(account===undefined)return {};
  if(typeof account!=='string'||!/^acct_[a-zA-Z0-9_]+$/.test(account))throw Error('Missing Stripe seller account');
  return {stripeAccount:account};
}

export function matchesCheckoutScope(stored:FirebaseFirestore.DocumentData|undefined,account?:string){
  if(!stored)return account===undefined;
  return stored.stripeAccount===account&&(!stored.directFees||!!account);
}
