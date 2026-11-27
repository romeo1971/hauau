import * as admin from 'firebase-admin';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {createHash} from 'crypto';

export type SellerDisclosure = {
  kind:'private'|'trader'; name:string; revision:string;
  street?:string; postalCode?:string; city?:string; country?:string; email?:string; phone?:string; register?:string;
};

// Only these deliberately published fields may leave the seller's profile.
export function publicSeller(value:unknown): SellerDisclosure | null {
  if(!value || typeof value!=='object')return null;
  const raw=value as Record<string,unknown>;
  const text=(key:string,max:number)=>{
    const v=raw[key];return typeof v==='string' && v.trim().length<=max && !/[\x00-\x1f\x7f]/.test(v)?v.trim():'';
  };
  const kind=raw.kind, name=text('name',150);
  if((kind!=='trader' && kind!=='private') || !name)return null;
  const party:Omit<SellerDisclosure,'revision'>={kind,name};
  if(kind==='trader'){
    const street=text('street',180),postalCode=text('postalCode',24),city=text('city',100),country=text('country',100);
    const email=text('email',254),phone=text('phone',50),register=text('register',220);
    if(!street||!postalCode||!city||!country||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)||!/^\+?[0-9 ()/.-]{4,50}$/.test(phone)) return null;
    Object.assign(party,{street,postalCode,city,country,email,phone},register?{register}:{});
  }
  const revision=createHash('sha256').update(JSON.stringify(party)).digest('hex');
  return {...party,revision};
}

export function quotedSeller(profile:FirebaseFirestore.DocumentData|undefined,revision:unknown) {
  const party=publicSeller(profile?.sellerDisclosure);
  if (!party || party.revision!==revision) throw new HttpsError('failed-precondition','Seller details changed. Reopen the offer.',{reason:'seller_changed'});
  return party;
}

export const setSellerDisclosure=onCall({region:'us-central1'},async({auth,data})=>{
  if(!auth)throw new HttpsError('unauthenticated','Sign in.');
  const party=publicSeller(data?.party);
  if(!party || data?.publish!==true) throw new HttpsError('invalid-argument','Confirm complete seller information.');
  const profile=admin.firestore().collection('users').doc(auth.uid);
  return profile.firestore.runTransaction(async tx=>{
    const current=await tx.get(profile);
    if(!current.exists) throw new HttpsError('not-found','Profile unavailable.');
    const previous=publicSeller(current.get('sellerDisclosure'));
    if(previous?.revision===party.revision)return {revision:party.revision};
    if((previous?.revision??null)!==(data.previousRevision??null))throw new HttpsError('aborted','Seller details changed.');
    tx.update(profile,{sellerDisclosure:party,sellerDisclosureConfirmedAt:admin.firestore.FieldValue.serverTimestamp()});
    return {revision:party.revision};
  });
});
