import {activeStorageSubscription} from './ownerStorage';
import {validMediaId} from './mediaPricing';

type Doc = FirebaseFirestore.DocumentSnapshot;

/** Publication is the owner's Test/Live choice, independent of billing. */
export function isLiveAvatar(avatar: Doc) {
  return avatar.exists && avatar.get('isPublic') === true && !avatar.get('deleting') &&
    validMediaId(avatar.get('userId'));
}

function activeChatDeadline(term: Doc) {
  return activeStorageSubscription(term.data()) ? term.get('paidUntil') as number : 0;
}

export async function privateChatDeadline(avatar: Doc, tx?: FirebaseFirestore.Transaction) {
  if (!isLiveAvatar(avatar)) return 0;
  const ref = avatar.ref.firestore.collection('ownerStorage').doc(avatar.get('userId'));
  return activeChatDeadline(tx ? await tx.get(ref) : await ref.get());
}

// Read each owner's entitlement once per directory page, even for multiple avatars.
export async function privateChatDeadlines(avatars: Doc[]) {
  const owners = [...new Set(avatars.filter(isLiveAvatar).map(avatar => avatar.get('userId') as string))];
  const deadlines = new Map<string, number>();
  if (owners.length) {
    const db = avatars[0].ref.firestore;
    const terms = await db.getAll(...owners.map(uid => db.collection('ownerStorage').doc(uid)), {fieldMask: ['plan', 'paidUntil']});
    for (const term of terms) deadlines.set(term.id, activeChatDeadline(term));
  }
  return deadlines;
}
