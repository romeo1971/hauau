import {activeStorageSubscription} from './ownerStorage';
import {validMediaId} from './mediaPricing';

type Doc = FirebaseFirestore.DocumentSnapshot;

// isPublic is the owner's choice. The paid term is authoritative at access time,
// including for avatars that were published before the subscription requirement.
export async function publicationDeadline(avatar: Doc, tx?: FirebaseFirestore.Transaction) {
  if (avatar.get('isPublic') !== true) return 0;
  if (!avatar.exists || avatar.get('deleting') || !validMediaId(avatar.get('userId'))) return 0;
  const ref=avatar.ref.firestore.collection('ownerStorage').doc(avatar.get('userId'));
  const term=tx ? await tx.get(ref) : await ref.get();
  return permittedUntil(avatar,term);
}

function permittedUntil(avatar:Doc,term:Doc) {
  if (!activeStorageSubscription(term.data()) || (avatar.get('publicationEpoch') ?? 0) !== (term.get('publicationEpoch') ?? 0)) return 0;
  return term.get('paidUntil') as number;
}

export async function publicTerms(avatars: Doc[]) {
  const ids=[...new Set(avatars.filter(avatar=>avatar.exists && avatar.get('isPublic')===true &&
    !avatar.get('deleting')).map(avatar=>avatar.get('userId')).filter(validMediaId))];
  if (!ids.length) return new Map<string,number>();
  const db=avatars[0].ref.firestore;
  const terms=await db.getAll(...ids.map(id=>db.collection('ownerStorage').doc(id)),{fieldMask:['plan','paidUntil','publicationEpoch']});
  const owners=new Map(terms.map(term=>[term.id,term]));
  const deadlines=new Map<string,number>();
  for(const avatar of avatars) {
    const term=owners.get(avatar.get('userId'));
    if(!term || avatar.get('isPublic')!==true || avatar.get('deleting')) continue;
    const until=permittedUntil(avatar,term);
    if(until) deadlines.set(avatar.id,until);
  }
  return deadlines;
}
