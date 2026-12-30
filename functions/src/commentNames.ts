import {mediaKey, validMediaId} from './mediaPricing';

type Doc = FirebaseFirestore.DocumentSnapshot;
type Ref = FirebaseFirestore.DocumentReference;
type Tx = FirebaseFirestore.Transaction;

export function commentName(value: unknown): string {
  return typeof value === 'string' ? Array.from(value.trim()).slice(0, 80).join('') : '';
}

// Historical receipts bound a reply's target only in the digest. A candidate
// ID can help verify that digest, never select an unverified profile.
export function originalTarget(uid: string, avatar: string, row: Doc, digest: string, candidates: string[]) {
  const parent = row.get('parentCommentId') || '';
  return (parent ? ['', parent, ...candidates] : ['']).find(target =>
    mediaKey([uid, avatar, row.id, row.get('comment'), parent, target]) === digest);
}

// Only called after checking discussion access. IDs from the client identify
// comments in this discussion, never accounts. Read each distinct profile once.
export async function resolveCommentNames(tx: Tx, feed: Ref, ids: string[], viewer: string,
  candidates: string[] = [], page?:ReadonlyMap<string,Doc>) {
  const threads = feed.collection('threads');
  const receipts = feed.collection('receipts');
  const read = async (keys: string[]) => {
    if (!keys.length) return [];
    const docs = await tx.getAll(...keys.flatMap(id => page?.has(id)
      ? [receipts.doc(id)] : [threads.doc(id), receipts.doc(id)]),
      {fieldMask: ['uid', 'erasingUid', 'digest', 'replyTo', 'comment', 'parentCommentId', 'authorDeleted', 'displayName']});
    let pos = 0;
    return keys.map(id => ({id, row: page?.get(id) ?? docs[pos++], proof: docs[pos++]}));
  };
  const avatar = feed.parent.parent!.id;
  const authors = new Map<string,string>();
  const deleted = new Map<string,string>();
  const targets = new Map<string,string>();
  const visible = await read(ids);
  const hints = [...new Set([...ids, ...candidates])];
  function identify({id, row, proof}: {id:string; row:Doc; proof:Doc}) {
    if (!row.exists) return;
    if (row.get('authorDeleted') === true) {
      deleted.set(id, commentName(row.get('displayName')));
      if (validMediaId(proof.get('replyTo'))) targets.set(id, proof.get('replyTo'));
      return;
    }
    if (!proof.exists || proof.get('erasingUid')) return;
    const known = proof.get('uid');
    if (!viewer && !validMediaId(known)) return;
    const parent = row.get('parentCommentId');
    const storedTarget = proof.get('replyTo');
    let target: string | undefined;
    if (validMediaId(known) && validMediaId(storedTarget)) {
      target = storedTarget;
    } else if (parent || !validMediaId(known)) {
      // For a receipt without a UID only the author's own session can prove
      // ownership. Never guess based on a matching display name.
      target = originalTarget(validMediaId(known) ? known : viewer, avatar, row, proof.get('digest'), hints);
      if (!validMediaId(known) && target === undefined) return;
    }
    authors.set(id, validMediaId(known) ? known : viewer);
    if (parent && target !== undefined && validMediaId(target || parent)) targets.set(id, target || parent);
  }
  visible.forEach(identify);
  const missing = [...new Set(targets.values())].filter(id => !ids.includes(id));
  if (missing.length) (await read(missing)).forEach(identify);

  const users = [...new Set(authors.values())];
  const people = users.length ? await tx.getAll(...users.map(uid => feed.firestore.collection('users').doc(uid)),
    {fieldMask: ['displayName']}) : [];
  const labels = new Map(people.map(person => [person.id, commentName(person.get('displayName'))]));
  const names: Record<string, {displayName:string; mine?:boolean; replyToName?:string; mentionsMe?:boolean;
    authorDeleted?:boolean; replyToDeleted?:boolean; replyToId?:string}> = {};
  for (const {id, row} of visible) {
    if (!row.exists) continue;
    const uid = authors.get(id);
    const target = targets.get(id) ?? '';
    const mentioned = authors.get(target);
    names[id] = {
      displayName: (uid ? labels.get(uid) : deleted.get(id)) ?? '',
      ...(deleted.has(id) && {authorDeleted:true}),
      ...(uid === viewer && {mine: true}),
      ...(row.get('parentCommentId') && {replyToName: (mentioned ? labels.get(mentioned) : deleted.get(target)) ?? ''}),
      ...(deleted.has(target) && {replyToDeleted:true}),
      ...(target && {replyToId:target}),
      ...(mentioned === viewer && {mentionsMe: true}),
    };
  }
  return names;
}
