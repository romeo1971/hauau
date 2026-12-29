import {firestore} from 'firebase-admin';

const fields=['credits','creditsPurchased','creditsSpent','creditsEarned'] as const;
type Field=typeof fields[number];
type Profile=FirebaseFirestore.DocumentData | undefined;

export function walletAmount(profile:Profile, field:Field='credits'):number {
  const stored=profile?.[field]??0;
  if(!Number.isSafeInteger(stored)||stored<0)throw Error('Invalid credit balance');
  if(profile?.walletVersion===2)return stored;
  if(profile?.walletVersion!=null)throw Error('Unknown wallet version');
  const remainder=profile?.[field+'Remainder']??0;
  const total=stored*10+remainder;
  if(!Number.isSafeInteger(remainder)||remainder<0||remainder>9||!Number.isSafeInteger(total))
    throw Error('Invalid historical credit balance');
  return total;
}

export async function normalizeWallet(ref: FirebaseFirestore.DocumentReference,
  authorize?:(tx:FirebaseFirestore.Transaction)=>Promise<void>) {
  return ref.firestore.runTransaction(async tx => {
    await authorize?.(tx);
    const profile = await tx.get(ref);
    if (!profile.exists) return null;
    const data = profile.data()!;
    if (data.walletVersion !== 2) tx.update(ref, walletChanges(data));
    return {credits:walletAmount(data), withdrawable:data.redeemableCredits ?? 0,
      frozen:data.creditsFrozen===true, payoutHold:data.payoutsFrozen===true};
  });
}

// Upgrade all counters together so a retry or a simultaneous booking cannot convert twice.
export function walletChanges(profile:Profile, deltas:Partial<Record<Field,number>>={}) {
  const changes:FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>={walletVersion:2};
  for(const field of fields){
    if(profile?.walletVersion===2 && deltas[field]===undefined)continue;
    const amount=walletAmount(profile,field)+(deltas[field]??0);
    if(!Number.isSafeInteger(amount)||amount<0)throw Error('Invalid credit change');
    changes[field]=amount;
    if(profile && field+'Remainder' in profile)changes[field+'Remainder']=firestore.FieldValue.delete();
  }
  return changes;
}
