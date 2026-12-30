import {HttpsError} from 'firebase-functions/v2/https';
import {billingUntil} from './premiumGift';

export const freeBytes = 250_000_000;
export type StorageTier = 'basic' | 'premium';
type Doc = FirebaseFirestore.DocumentSnapshot;
type Tx = FirebaseFirestore.Transaction;

export function activeStorageSubscription(data?:FirebaseFirestore.DocumentData, now=Date.now()) {
  return (data?.plan==='month'||data?.plan==='year') && Number.isSafeInteger(data?.paidUntil) && data!.paidUntil>now;
}

export function galleryCapacity(data?:FirebaseFirestore.DocumentData, now=Date.now()) {
  if(!activeStorageSubscription(data,now))return freeBytes;
  return data!.plan==='year' && billingUntil(data)>now ? 10_000_000_000 : 5_000_000_000;
}

export function tierUsage(usage: Doc, now=Date.now()) {
  const premiumBytes=Number(usage.get('premiumBytes') ?? 0);
  return {
    basicLimitBytes:freeBytes,
    basicBytes:Math.max(0,Number(usage.get('bytes') ?? 0)-premiumBytes),
    premiumBytes, premiumLimitBytes:galleryCapacity(usage.data(),now)-freeBytes,
    paidUntil:activeStorageSubscription(usage.data(),now) ? Number(usage.get('paidUntil')) : 0,
    storageTierRevision:Number(usage.get('storageTierRevision') ?? 0),
  };
}

// A locked Premium balance must not consume free space in Basic. Reservations
// are included in the same transaction as uploads and owner-directed moves.
export function allocateTier(usage:Doc, holds:Doc[], additional:number, preferred?:StorageTier):StorageTier {
  const totals=tierUsage(usage);
  let basic=totals.basicBytes,premium=totals.premiumBytes;
  for(const hold of holds){
    if(hold.get('storageTier')==='premium')premium+=hold.get('additional');
    else basic+=hold.get('additional');
  }
  if(additional<=0)return preferred??'basic';
  if(preferred!=='premium' && basic+additional<=freeBytes)return 'basic';
  if(preferred!=='basic' && premium+additional<=totals.premiumLimitBytes)return 'premium';
  throw new HttpsError('resource-exhausted','Storage quota reached.');
}

// Bulk callers deduplicate per invocation. A transaction can retry with the
// same JS object, so it must never be used as an entitlement cache key.
export async function premiumDeadline(doc:Doc,tx?:Tx,uid:unknown=doc.get('storageTierOwner')):Promise<number>{
  if(typeof uid!=='string'||!uid||uid.includes('/'))return 0;
  const ref=doc.ref.firestore.collection('ownerStorage').doc(uid);
  const usage=tx ? await tx.get(ref) : await ref.get();
  return activeStorageSubscription(usage.data()) ? Number(usage.get('paidUntil')) : 0;
}

export async function galleryMediaUsable(doc:Doc,tx?:Tx):Promise<boolean>{
  return doc.exists && (doc.get('storageTier')!=='premium' || await premiumDeadline(doc,tx)>Date.now());
}

export async function usableGalleryMedia<T extends Doc>(docs:readonly T[],tx?:Tx):Promise<T[]>{
  const terms=new Map<string,Promise<number>>();
  for(const doc of docs){
    if(doc.get('storageTier')!=='premium')continue;
    const uid=doc.get('storageTierOwner');
    if(!terms.has(uid))terms.set(uid,premiumDeadline(doc,tx));
  }
  const until=new Map(await Promise.all(Array.from(terms,async ([uid,deadline])=>[uid,await deadline] as const)));
  const now=Date.now();
  return docs.filter(d=>d.exists && (d.get('storageTier')!=='premium'||(until.get(d.get('storageTierOwner'))??0)>now));
}
