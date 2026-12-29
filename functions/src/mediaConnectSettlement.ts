import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions/v1';
import Stripe from 'stripe';
import {mediaKey} from './mediaPricing';
import {isHistoricalSellerAccount,ownedStripeAccount,sellerAccountBinding} from './stripeAccountOwner';
import {stripeKey} from './stripeEnvironment';
import type {PlatformPayout} from './mediaPlatformCartAmounts';
import {allocateBasketUnits} from './mediaBasketAmounts';

type Ref=FirebaseFirestore.DocumentReference;
type Tx=FirebaseFirestore.Transaction;
export type TransferAmounts={grossCents:number;platformFeeCents:number;stripeFeeCents:number;licenseReserveCents:number;originalNetCents:number;platformBasket?:true;payout?:PlatformPayout};
type Operation={sequence:number;amount:number;kind:'sale'|'adjustment'|'reversal';startedAt:number;dispatched?:boolean;transferId?:string;chargeScoped?:true};
type Job={sellerId:string; saleId:string; destination:string; chargeId:string; chargeCurrency:string;liveMode:boolean;
  amounts:TransferAmounts;notBefore?:number;members?:{id:string;target:number;weight:number}[];targetNet:number; transferredCents:number; sequence:number; operation?:Operation; lastTransferId?:string; manualReview?:boolean};
const jobs=()=>admin.firestore().collection('mediaSellerTransfers');
const saleRef=(job:Job)=>admin.firestore().collection('users').doc(job.sellerId).collection('sales').doc(job.saleId);
const remove=()=>admin.firestore.FieldValue.delete();

export function connectTransferRef(sellerId:string,saleId:string){
  return jobs().doc(mediaKey([sellerId,saleId]));
}
export function connectDestination(id:unknown):string{
  if(typeof id!=='string'||!/^acct_[a-zA-Z0-9_]+$/.test(id))
    throw new functions.https.HttpsError('failed-precondition','Das Auszahlungskonto ist nicht bereit.');
  return id;
}
export async function assertTransferRecipient(stripe:Stripe,id:string,sellerId:string){
  const account=await ownedStripeAccount(stripe,id,sellerId);
  if(account.id!==id||!account.payouts_enabled||account.capabilities?.transfers!=='active')
    throw new functions.https.HttpsError('failed-precondition','Das Auszahlungskonto kann derzeit keine Überweisungen empfangen.');
}
export function queueConnectSale(tx:Tx,sellerId:string,saleId:string,destination:string,chargeId:string,chargeCurrency:string,amounts:TransferAmounts,liveMode:boolean,members?:Job['members'],notBefore?:number){
  connectDestination(destination);
  const net=amounts.payout?.net??amounts.originalNetCents;
  if(!chargeId||!Number.isSafeInteger(net))throw Error('Invalid Connect settlement');
  tx.create(connectTransferRef(sellerId,saleId),{sellerId,saleId,destination,chargeId,chargeCurrency,liveMode,
    amounts,targetNet:net,transferredCents:0,sequence:0,...(amounts.payout&&{transferCurrency:amounts.payout.currency}),
    ...(members&&{members}),...(notBefore&&{notBefore}),...((members||net>0)&&{nextAttemptAt:notBefore??Date.now()})});
}

function updateSaleStatuses(tx:Tx,job:Job,status:string,transferred:number,transferId?:string){
  const rows=job.members??[{id:job.saleId,target:job.targetNet,weight:1}];
  const ids=rows.map(r=>r.id),positive=rows.map(r=>Math.max(0,r.target));
  const paid=allocateBasketUnits(transferred,positive.some(Boolean)?positive:rows.map(r=>r.weight),ids);
  const uncovered=allocateBasketUnits(Math.max(0,-job.targetNet),rows.map(r=>Math.max(0,-r.target)),ids);
  const rate=job.amounts.payout?.unitsPerEuro??1;
  rows.forEach((r,i)=>tx.update(saleRef(job).parent.doc(r.id),{transferredCents:Math.round(paid[i]/rate),transferredMinor:paid[i],
    transferCurrency:job.amounts.payout?.currency??'eur',transferStatus:status,...(transferId&&{transferId}),
    uncoveredCents:Math.round(uncovered[i]/rate)}));
}

function settledStatus(job:Job,transferred:number){
  if(Math.max(0,job.targetNet)!==transferred)return 'pending';
  if(job.targetNet<0)return 'uncovered';
  if(job.sequence>1||job.sequence&&transferred===0)return 'adjusted';
  return transferred?'transferred':'no_transfer';
}

class AmbiguousMovement extends Error {}

function stillDue(row:Job,op:Operation){
  const due=Math.max(0,row.targetNet)-row.transferredCents;
  return Math.sign(due)===Math.sign(op.amount)&&Math.abs(op.amount)<=Math.abs(due);
}

const adjustmentReviews=(ref:Ref,row:Job)=>ref.firestore.collection('mediaChargeSettlements').doc(row.chargeId).collection('adjustmentReviews').limit(1);

async function reserve(ref:Ref){
  return ref.firestore.runTransaction(async tx=>{
    const row=(await tx.get(ref)).data() as Job|undefined;
    if(!row)return;
    if(Math.max(0,row.targetNet)>row.transferredCents || (row.operation?.amount??0)>0){
      const binding=await tx.get(sellerAccountBinding(row.destination));
      if(binding.get('status')==='disconnected'){
        // A dispatched operation may already have succeeded. Look it up on
        // the platform before deciding whether any amount remains unpaid.
        if(row.operation?.dispatched && row.operation.amount>0)return {row,op:row.operation,lookupOnly:true};
        if(Math.max(0,row.targetNet)>row.transferredCents){
          tx.update(ref,{connectionReview:true,lastError:'Disconnected Connect recipient',nextAttemptAt:remove(),operation:remove()});
          updateSaleStatuses(tx,row,'review',row.transferredCents,row.lastTransferId);
          return;
        }
      }
    }
    if(row.notBefore && Date.now()<row.notBefore){tx.update(ref,{nextAttemptAt:row.notBefore});return;}
    if(row.manualReview){tx.update(ref,{nextAttemptAt:remove()});updateSaleStatuses(tx,row,'review',row.transferredCents);return;}
    // Nothing reached Stripe before dispatch. Recalculate an obsolete plan
    // without waiting for a provider account that may no longer be reachable.
    if(row.operation){
      if(row.operation.dispatched)return {row,op:row.operation};
      if(stillDue(row,row.operation)&&Date.now()-row.operation.startedAt<23*3600000){
        if(!row.operation.chargeScoped){
          row.operation.chargeScoped=true;
          tx.update(ref,{'operation.chargeScoped':true});
        }
        return {row,op:row.operation};
      }
      tx.update(ref,{operation:remove()});
      return null;
    }
    let amount=Math.max(0,row.targetNet)-row.transferredCents;
    if(!amount){
      tx.update(ref,{nextAttemptAt:remove()});
      updateSaleStatuses(tx,row,settledStatus(row,row.transferredCents),row.transferredCents,row.lastTransferId);
      return;
    }
    let transferId:string|undefined;
    if(amount>0){
      if(row.amounts.platformBasket&&!(await tx.get(adjustmentReviews(ref,row))).empty){
        tx.update(ref,{nextAttemptAt:Date.now()+15*60000,lastError:'Charge adjustment awaiting product assignment'});
        return;
      }
      const seller=await tx.get(saleRef(row).parent.parent!);
      if(!seller.exists||seller.get('payoutsFrozen')||seller.get('creditsFrozen')||seller.get('sellerDisconnecting')||
          seller.get('stripeConnectAccountId')!==row.destination&&!await isHistoricalSellerAccount(tx,row.sellerId,row.destination)){
        tx.update(ref,{nextAttemptAt:Date.now()+15*60000,lastError:'Frozen or changed Connect recipient'});
        return;
      }
    }
    if(amount<0){
      const tr=(await tx.get(ref.collection('transfers').where('availableCents','>',0).limit(1))).docs[0];
      if(!tr)throw new AmbiguousMovement('Transferred amount has no matching transfer');
      transferId=tr.id;
      amount=-Math.min(-amount,tr.get('availableCents'));
    }
    const kind=amount<0?'reversal':!row.lastTransferId&&row.targetNet===(row.amounts.payout?.net??row.amounts.originalNetCents)?'sale':'adjustment';
    const op:Operation={sequence:row.sequence+1,kind,amount,startedAt:Date.now(),chargeScoped:true,...(transferId&&{transferId})};
    tx.update(ref,{operation:op,sequence:op.sequence});
    return {row,op};
  });
}

// This is the last local decision before a money movement. A dispatched
// operation with a changed target may only be looked up, never sent again.
async function authorizeMovement(ref:Ref,op:Operation){
  return ref.firestore.runTransaction(async tx=>{
    const current=(await tx.get(ref)).data() as Job|undefined;
    if(!current||current.operation?.sequence!==op.sequence||current.manualReview)return 'skip';
    const sent=current.operation.dispatched;
    if(!stillDue(current,op)){
      if(sent)return 'lookup';
      tx.update(ref,{operation:remove()});
      return 'skip';
    }
    if(op.amount>0){
      if(current.amounts.platformBasket&&!(await tx.get(adjustmentReviews(ref,current))).empty){
        if(sent)return 'lookup';
        throw Error('Charge adjustment awaiting product assignment');
      }
      const [seller,binding]=await tx.getAll(saleRef(current).parent.parent!,sellerAccountBinding(current.destination));
      if(binding.get('status')==='disconnected'||!seller.exists||seller.get('payoutsFrozen')||seller.get('creditsFrozen')||seller.get('sellerDisconnecting')||
          seller.get('stripeConnectAccountId')!==current.destination&&!await isHistoricalSellerAccount(tx,current.sellerId,current.destination)){
        if(sent)return 'lookup';
        throw Error('Frozen or changed Connect recipient');
      }
    }
    if(!sent)tx.update(ref,{'operation.dispatched':true});
    return 'send';
  });
}

async function issue(stripe:Stripe,ref:Ref,row:Job,op:Operation,onlyLookup=false){
  // Keep the original key on old retries. New groups also distinguish charges
  // when two projects have the same merchant and receipt in a shared account.
  const key='media-'+(op.chargeScoped?mediaKey([ref.id,row.chargeId]):ref.id)+'-'+op.sequence;
  const lookupOnly=op.dispatched&&(onlyLookup||Date.now()-op.startedAt>=23*3600000||!stillDue(row,op));
  const amounts=row.amounts;
  const currency=amounts.payout?.currency??'eur';
  const breakdown={gross_eur_cents:String(amounts.grossCents),platform_fee_eur_cents:String(amounts.platformFeeCents),
    stripe_fee_eur_cents:String(amounts.stripeFeeCents),license_reserve_eur_cents:String(amounts.licenseReserveCents),
    original_seller_net_eur_cents:String(amounts.originalNetCents),...(currency==='eur'&&{movement_eur_cents:String(op.amount)}),movement_amount_minor:String(op.amount),movement_currency:currency,movement_type:op.kind};
  if(op.amount>0){
    let transfer:Stripe.Transfer|undefined;
    const useSource=op.sequence===1&&(amounts.payout||row.chargeCurrency==='eur');
    if(!op.chargeScoped&&!useSource)throw new AmbiguousMovement('Legacy transfer has no charge binding');
    const held=row.amounts.platformBasket&&!(await adjustmentReviews(ref,row).get()).empty;
    const lookup=async()=>{
      const existing=await stripe.transfers.list({transfer_group:key,limit:2});
      if(held&&!existing.data.length)throw Error('Charge adjustment awaiting product assignment');
      if(existing.data.length!==1)throw new AmbiguousMovement('Stripe transfer requires reconciliation');
      return existing.data[0];
    };
    if(lookupOnly||held){
      if(!op.dispatched)throw Error('Charge adjustment awaiting product assignment');
      transfer=await lookup();
    }else{
      if(row.notBefore){
        const account=await ownedStripeAccount(stripe,row.destination,row.sellerId);
        if(!account.payouts_enabled || account.capabilities?.transfers!=='active' || account.settings?.payouts?.schedule?.interval==='manual')throw Error('Automatic bank payouts unavailable');
      }else if(row.amounts.platformBasket)await assertTransferRecipient(stripe,row.destination,row.sellerId);
      else{
        const account=await ownedStripeAccount(stripe,row.destination,row.sellerId);
        if(account.type!=='express'&&account.controller?.stripe_dashboard?.type!=='express')
          throw new AmbiguousMovement('Recipient is not the expected Express account');
      }
      const action=await authorizeMovement(ref,op);
      if(action==='skip')return null;
      transfer=action==='lookup'?await lookup():await stripe.transfers.create({amount:op.amount,currency,destination:row.destination,transfer_group:key,
        // A reinstatement or FX sale draws on the platform's EUR balance. It cannot consume the source charge twice.
        ...(useSource&&{source_transaction:row.chargeId}),
        metadata:{settlementId:ref.id,saleId:row.saleId,sellerId:row.sellerId,operation:key,...breakdown}},{idempotencyKey:key});
    }
    const destination=typeof transfer.destination==='string'?transfer.destination:transfer.destination?.id;
    const source=typeof transfer.source_transaction==='string'?transfer.source_transaction:transfer.source_transaction?.id;
    if((useSource&&source!==row.chargeId)||transfer.transfer_group!==key||destination!==row.destination||transfer.amount!==op.amount||
        transfer.currency!==currency||transfer.metadata?.operation!==key)throw new AmbiguousMovement('Unexpected Connect transfer');
    return {transferId:transfer.id,movementId:transfer.id};
  }
  const id=op.transferId!;
  let reversal:Stripe.TransferReversal|undefined;
  const action=lookupOnly?'lookup':await authorizeMovement(ref,op);
  if(action==='skip')return null;
  if(action==='lookup'){
    for await(const previous of stripe.transfers.listReversals(id,{limit:100})){
      if(previous.metadata?.operation===key){reversal=previous;break;}
    }
    if(!reversal)throw new AmbiguousMovement('Stripe reversal requires reconciliation');
  }else{
    reversal=await stripe.transfers.createReversal(id,{amount:-op.amount,metadata:{settlementId:ref.id,operation:key,...breakdown}},{idempotencyKey:key});
  }
  if(reversal.amount!==-op.amount||reversal.currency!==currency||reversal.metadata?.operation!==key||
      (typeof reversal.transfer==='string'?reversal.transfer:reversal.transfer.id)!==id)throw new AmbiguousMovement('Unexpected Connect reversal');
  return {transferId:id,movementId:reversal.id};
}

export async function processConnectSale(ref:Ref,stripe:Stripe,liveMode:boolean){
  let sequence:number|undefined;
  try{
    // A refund after multiple reinstatements can have to reverse several previous transfers.
    for(let i=0;i<8;i++){
      const plan=await reserve(ref);
      if(plan===null)continue;
      if(!plan)return;
      const {row,op}=plan;sequence=op.sequence;
      if(row.liveMode!==liveMode)throw new AmbiguousMovement('Payment and transfer Stripe modes differ');
      const movement=await issue(stripe,ref,row,op,plan.lookupOnly);
      if(!movement)continue;
      const remaining=await ref.firestore.runTransaction(async tx=>{
        const job=(await tx.get(ref)).data() as Job;
        if(job.operation?.sequence!==op.sequence)return false;
        const transferred=job.transferredCents+op.amount;
        const status=settledStatus(job,transferred);
        const ledger=ref.collection('transfers').doc(movement.transferId);
        if(op.amount>0)tx.create(ledger,{availableCents:op.amount});
        else tx.update(ledger,{availableCents:admin.firestore.FieldValue.increment(op.amount)});
        tx.create(ref.collection('movements').doc(String(op.sequence)),{...movement,amountCents:op.amount,currency:job.amounts.payout?.currency??'eur',at:admin.firestore.FieldValue.serverTimestamp()});
        tx.update(ref,{operation:remove(),connectionReview:remove(),transferredCents:transferred,lastTransferId:movement.transferId,lastError:remove(),
          nextAttemptAt:status==='pending'?Date.now():remove()});
        updateSaleStatuses(tx,job,status,transferred,movement.transferId);
        return status==='pending';
      });
      if(!remaining)return;
    }
  }catch(error){
    const review=error instanceof AmbiguousMovement;
    await ref.firestore.runTransaction(async tx=>{
      const job=(await tx.get(ref)).data() as Job|undefined;
      if(!job||sequence!=null&&job.operation?.sequence!==sequence)return;
      // These explicit Stripe rejections never moved money. A later attempt needs a fresh idempotency key.
      const definite=['balance_insufficient','insufficient_funds'].includes(String((error as {code?:string}).code));
      tx.update(ref,{lastError:String(error).slice(0,300),manualReview:review,nextAttemptAt:review?remove():Date.now()+15*60000,
        ...(definite&&{operation:remove()})});
      updateSaleStatuses(tx,job,review?'review':'pending',job.transferredCents,job.lastTransferId);
    });
  }
}

export const settleMediaConnectSale=functions.firestore.document('mediaSellerTransfers/{id}').onWrite(async(change)=>{
  const after=change.after,at=after.get('nextAttemptAt');
  if(!after.exists||typeof at!=='number'||change.before.exists&&change.before.get('targetNet')===after.get('targetNet'))return;
  if(at>Date.now()&&(!after.get('notBefore')||(await sellerAccountBinding(after.get('destination')).get()).get('status')!=='disconnected'))return;
  const key=stripeKey();
  await processConnectSale(after.ref,new Stripe(key),/^(sk|rk)_live_/.test(key));
});
export const retryMediaConnectSales=functions.pubsub.schedule('every 15 minutes').onRun(async()=>{
  const page=await jobs().where('nextAttemptAt','<=',Date.now()).orderBy('nextAttemptAt').limit(50).get();
  if(page.empty)return;
  const key=stripeKey(),stripe=new Stripe(key),liveMode=/^(sk|rk)_live_/.test(key);
  for(let i=0;i<page.size;i+=5)await Promise.all(page.docs.slice(i,i+5).map(doc=>processConnectSale(doc.ref,stripe,liveMode)));
});
