import {mediaFolders, mediaKey, validMediaId} from './mediaPricing';

type Profile = FirebaseFirestore.DocumentReference;
type Row = FirebaseFirestore.QueryDocumentSnapshot;
type Data = FirebaseFirestore.DocumentData;
const rows = (query:FirebaseFirestore.Query) => query.stream() as unknown as AsyncIterable<Row>;

function target(avatarId:string, type:unknown, documentId:unknown) {
  if (!validMediaId(avatarId) || !validMediaId(documentId) ||
      typeof type!=='string' || !Object.prototype.hasOwnProperty.call(mediaFolders,type)) return;
  return 'avatars/'+avatarId+'/'+mediaFolders[type as keyof typeof mediaFolders]+'/'+documentId;
}

// Seller-side records also cover unclaimed guest orders and payments awaiting
// settlement. A sale can cover all files of a bundle, including zero-price lines.
async function sellerEvidence(profile:Profile) {
  const db=profile.firestore,uid=profile.id;
  const protectedPaths=new Set<string>(),unclear=new Set<string>();
  const sales=new Map<string,Set<string>>();
  const hold=(avatarId:unknown)=>unclear.add(validMediaId(avatarId)?avatarId:'*');
  function protect(line:Data) {
    const path=target(line.avatarId,line.mediaType,line.documentId);
    if (path) protectedPaths.add(path);
    else hold(line.avatarId);
  }
  function basket(lines:unknown) {
    if (!Array.isArray(lines)) { hold(null); return; }
    for (const line of lines) {
      if (line?.sellerId===uid) protect(line);
      else if (!line?.sellerId) hold(line?.avatarId);
    }
  }
  const singles=db.collection('mediaCheckoutOrders').where('sellerId','==',uid)
    .select('avatarId','mediaType','documentId','expired','fulfilled');
  for await (const order of rows(singles)) {
    if (order.get('expired')!==true || order.get('fulfilled')===true) protect(order.data());
  }
  const [seller]=await db.getAll(profile,{fieldMask:['stripeConnectAccountId','stripeDirectChargeAccountId']});
  const accounts=new Set([seller.get('stripeConnectAccountId'),seller.get('stripeDirectChargeAccountId')]);
  // Legacy orders can still settle without sellerDestinations, and a seller
  // can change Stripe accounts. Read unsettled carts once, matching the
  // original seller on each line even after the profile has been removed.
  const pending=db.collection('campaignMediaOrders').where('state','in',['open','review'])
    .select('lines','sellerDestinations');
  for await (const order of rows(pending)) {
    const lines=order.get('lines'),destinations=order.get('sellerDestinations');
    if ((Array.isArray(lines) && lines.some(line=>line?.sellerId===uid)) ||
        (Array.isArray(destinations) && destinations.some(id=>validMediaId(id) && accounts.has(id)))) {
      basket(lines);
    }
  }

  // White-label receipts point at a neutral listing. The original owner and
  // document are in the submission, not the avatar displayed to the buyer.
  const labels=db.collection('ghostSubmissions').where('sellerId','==',uid).select('input');
  const labelSales=new Map<string,string>();
  for await (const label of rows(labels)) {
    const [holders,pending]=await Promise.all([
      label.ref.collection('holders').select().limit(1).get(),
      label.ref.collection('cashReservations').where('pending','==',true).select().limit(1).get(),
    ]);
    if (holders.empty && pending.empty) continue;
    const input=label.get('input');
    if (!input) hold(null);
    else {
      protect(input);
      labelSales.set(label.id,input.avatarId);
    }
  }

  // Current sales carry a transaction ID. Older payouts can reference the
  // buyer's debit by another ID. Match those against the buyer receipts below.
  const carts=new Map<string,Map<number,string>>();
  for await (const sale of rows(profile.collection('sales').select('avatarId','transactionId','mediaId'))) {
    const id=sale.get('avatarId');
    if (!validMediaId(id)) { hold(null); continue; }
    if (labelSales.get(sale.get('mediaId'))===id) continue;
    const position=/^([a-f0-9]{64})_(\d+)$/.exec(sale.id);
    if (position) {
      const positions=carts.get(position[1])??new Map<number,string>();
      positions.set(Number(position[2]),id);
      carts.set(position[1],positions);
    } else {
      const ids=sales.get(id)??new Set<string>();
      ids.add(sale.get('transactionId')??sale.id);
      sales.set(id,ids);
    }
  }
  const keys=[...carts.keys()];
  for (let i=0;i<keys.length;i+=20) {
    const refs=keys.slice(i,i+20).map(key=>db.collection('campaignMediaOrders').doc(key));
    for (const order of await db.getAll(...refs,{fieldMask:['lines']})) {
      const lines=order.get('lines');
      for (const [index,id] of carts.get(order.id)!) {
        if (!Array.isArray(lines) || lines[index]?.avatarId!==id || lines[index]?.sellerId!==uid) hold(id);
      }
      if (Array.isArray(lines)) basket(lines);
    }
  }
  return {protectedPaths,unclear,sales};
}

// Run after the account's avatars are retired and buyer copies secured. Keep
// every revision of a licensed target. A logical mediaId alone is ambiguous
// after edits or ID reuse, as is an avatar without a matching deletion marker.
export async function eraseUnsoldRights(profile:Profile) {
  const db=profile.firestore,uid=profile.id;
  let evidence:Awaited<ReturnType<typeof sellerEvidence>>|undefined;
  const checked=new Set<string>();
  async function checkAvatar(id:string) {
    const root=await db.collection('avatars').doc(id).get();
    if (root.get('userId') || root.get('deletionReceipt')!==mediaKey([uid,id])) return false;
    const {unclear,sales,protectedPaths}=evidence!;
    const pending=sales.get(id);
    const receipts=db.collectionGroup('purchased_media').where('avatarId','==',id)
      .select('transactionId','stripeSessionId','type','mediaType','documentId','delivery.documentId','delivery.mediaType');
    for await (const receipt of rows(receipts)) {
      if (receipt.ref.parent.parent?.parent.path!=='users') continue;
      const type=receipt.get('type')??receipt.get('mediaType')??receipt.get('delivery.mediaType');
      const doc=receipt.get('documentId')??receipt.get('delivery.documentId');
      const path=target(id,type,doc);
      if (!path || receipt.get('mediaType') && receipt.get('mediaType')!==type ||
          receipt.get('delivery.documentId') && receipt.get('delivery.documentId')!==doc ||
          receipt.get('delivery.mediaType') && receipt.get('delivery.mediaType')!==type) return false;
      protectedPaths.add(path);
      pending?.delete(receipt.get('transactionId'));
      pending?.delete(receipt.get('stripeSessionId'));
    }
    return !pending?.size && !unclear.has(id);
  }

  for (const [collection,owner,receiptId] of [
    ['mediaDeclarations','rightsUid','rightsReceipt'],['musicRightsDeclarations','uid','receiptId'],
  ]) {
    let batch=db.batch(),size=0;
    for await (const proof of rows(profile.collection(collection).select('target',owner,receiptId))) {
      if (proof.get(owner)!==uid || proof.get(receiptId)!==proof.id) continue;
      const path=proof.get('target');
      const match=typeof path==='string' && /^avatars\/([^/]+)\/(images|videos|audios|documents)\/([^/]+)$/.exec(path);
      if (!match || !validMediaId(match[1]) || !validMediaId(match[3])) continue;
      evidence??=await sellerEvidence(profile);
      const id=match[1];
      if (evidence.unclear.has('*')) return;
      if (evidence.unclear.has(id)) continue;
      if (!checked.has(id)) {
        if (!await checkAvatar(id)) { evidence.unclear.add(id); continue; }
        checked.add(id);
      }
      if (evidence.protectedPaths.has(path)) continue;
      batch.delete(proof.ref,{lastUpdateTime:proof.updateTime});
      if (++size===100) {
        await batch.commit();
        batch=db.batch();
        size=0;
      }
    }
    if (size) await batch.commit();
  }
}
