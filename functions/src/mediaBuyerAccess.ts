import * as admin from 'firebase-admin';

type Tx=FirebaseFirestore.Transaction;
type Data=FirebaseFirestore.DocumentData;
type Doc=FirebaseFirestore.DocumentSnapshot;

// Keep receipts immutable. Only the order that granted this exact copy
// determines its withdrawal. Repeated positions have different Moment IDs.
function purchasePosition(row:Data,momentId?:string){
  const moment=row.momentId??row.stripeSessionId??momentId;
  const position=typeof moment==='string'?/^([a-f0-9]{64})_(\d+)$/.exec(moment):null;
  const key=row.cartOrder??position?.[1]??(typeof moment==='string'&&moment.startsWith('cs_')?row.stagedOrderKey:undefined);
  if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))return;
  if(position && position[1]===key){
    return {path:'campaignMediaOrders/'+key,index:Number(position[2])};
  }
  if(typeof moment==='string'&&moment.startsWith('cs_'))return {path:'mediaCheckoutOrders/'+key,session:moment};
  return;
}

// Scope the projected order data to one transaction. A receipt and its
// matching Moment can share the same order, as can all items in a cart.
const accessFields=['sessionId','userId','buyerAccessRevoked','revokedFileIndexes'];
function singleSession(row:Data,momentId?:string){
  const id=row.momentId??row.stripeSessionId??momentId;
  return typeof id==='string'&&/^cs_[A-Za-z0-9_\-]{1,250}$/.test(id)?id:undefined;
}

export async function readPurchaseAccess(tx:Tx,rows:Data[],orders:Map<string,Doc>,uid:string){
  const pending=new Map<string,FirebaseFirestore.DocumentReference>();
  for(const row of rows){
    const position=purchasePosition(row,row.recordId);
    if(position&&!orders.has(position.path))pending.set(position.path,admin.firestore().doc(position.path));
  }
  const refs=[...pending.values()];
  for(let i=0;i<refs.length;i+=100){
    const docs=await tx.getAll(...refs.slice(i,i+100),{fieldMask:accessFields});
    for(const doc of docs){
      orders.set(doc.ref.path,doc);
      if(doc.get('userId')===uid&&doc.get('sessionId'))orders.set(doc.get('sessionId'),doc);
    }
  }
  // Old Moments have a session ID but no order key. Resolve only sessions
  // not already accounted for by a receipt, in bounded batches.
  const missing=new Set<string>();
  for(const row of rows){
    const session=singleSession(row,row.recordId);
    if(session&&!orders.has(session))missing.add(session);
  }
  const ids=[...missing];
  for(let i=0;i<ids.length;i+=30){
    const matches=await tx.get(admin.firestore().collection('mediaCheckoutOrders')
      .where('sessionId','in',ids.slice(i,i+30)).select(...accessFields));
    for(const doc of matches.docs){
      if(doc.get('userId')!==uid)continue;
      if(orders.has(doc.get('sessionId')))throw Error('Ambiguous checkout');
      orders.set(doc.get('sessionId'),doc);
    }
  }
}

export async function revokedPurchase(tx:Tx,row:Data,momentId?:string,orders?:Map<string,Doc>,uid?:string){
  const position=purchasePosition(row,momentId);
  const session=singleSession(row,momentId);
  if(session&&orders)return orders.get(session)?.get('buyerAccessRevoked')===true;
  if(!position){
    if(!session||!uid)return false;
    const matches=await tx.get(admin.firestore().collection('mediaCheckoutOrders')
      .where('sessionId','==',session).where('userId','==',uid).select('buyerAccessRevoked').limit(2));
    return matches.size>1||matches.docs[0]?.get('buyerAccessRevoked')===true;
  }
  const order=orders?.get(position.path)??await tx.get(admin.firestore().doc(position.path));
  if(position.index!==undefined)return order.get('revokedFileIndexes')?.includes(position.index)===true;
  return order.exists&&(order.get('sessionId')!==position.session||
    !!uid&&order.get('userId')!==uid||order.get('buyerAccessRevoked')===true);
}

export async function ownsBundle(tx:Tx,receipt:Doc){
  if(!receipt.exists)return false;
  const key=receipt.get('order');
  if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))return true;
  const cart=await tx.get(admin.firestore().doc('campaignMediaOrders/'+key));
  const revoked=cart.get('revokedFileIndexes') as number[]|undefined;
  if(!revoked?.length)return true;
  const lines=cart.get('lines') as Data[];
  const matching=lines.flatMap((l,i)=>l.avatarId===receipt.get('avatarId')&&l.bundle?.id===receipt.get('bundleId')&&
    l.bundle?.revision===receipt.get('revision')?[i]:[]);
  return !matching.length||matching.some(i=>!revoked.includes(i));
}

export async function ghostAccessRevoked(tx:Tx,uid:string,row:Data){
  if(!['ghost_neutral','ghost_official'].includes(row.basis)&&row.paymentMethod!=='stripe')return false;
  let charge=row.chargeId;
  if(!charge){
    const receipt=row.receiptId??row.momentId?.replace(/^official_/,'');
    if(typeof receipt!=='string'||!receipt.startsWith('ghost_'))return false;
    const matches=await tx.get(admin.firestore().collection('ghostCashOrders').where('uid','==',uid)
      .where('labelId','==',receipt.slice(6)).where('state','==','paid').limit(2));
    if(matches.size>1)throw Error('Ambiguous GHOST payment');
    charge=matches.docs[0]?.get('charge');
  }
  return !!charge&&(await tx.get(admin.firestore().collection('mediaChargeSettlements').doc(charge))).get('buyerAccessRevoked')===true;
}
