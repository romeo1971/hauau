import type Stripe from 'stripe';

const idOf=(value:string|{id:string}|null|undefined)=>typeof value==='string'?value:value?.id;

// A stale webhook is a request to read the current charge, never a command to
// reverse a previous correction. Pending refunds do not prove a full refund.
export async function promotionCoverage(stripe:Stripe,event:Stripe.Event,chargeId:string,intent:string,total:number,priorDispute:boolean) {
  const charge=await stripe.charges.retrieve(chargeId);
  if(charge.id!==chargeId||idOf(charge.payment_intent)!==intent||!charge.paid||!charge.captured||
     charge.currency!=='eur'||charge.amount!==total||charge.livemode!==event.livemode)
    throw Error('Promotion charge mismatch');
  const source=event.data.object;
  let refunded=0,pending=false,lost=false,disputed=false;
  let seenRefund=source.object!=='refund',seenDispute=source.object!=='dispute';
  const refunds:Record<string,string>={},disputes:Record<string,string>={};
  for await(const row of stripe.refunds.list({charge:chargeId,limit:100})){
    if(idOf(row.charge)!==chargeId||idOf(row.payment_intent)!==intent||row.currency!==charge.currency)
      throw Error('Promotion refund mismatch');
    if(source.object==='refund'&&row.id===source.id)seenRefund=true;
    if(refunds[row.id])continue;
    refunds[row.id]=row.status??'pending';
    if(row.status==='succeeded')refunded+=row.amount;
    else if(row.status!=='failed'&&row.status!=='canceled')pending=true;
  }
  if(charge.disputed||priorDispute||source.object==='dispute'){
    for await(const row of stripe.disputes.list({charge:chargeId,limit:100})){
      if(idOf(row.charge)!==chargeId||idOf(row.payment_intent)!==intent)throw Error('Promotion dispute mismatch');
      if(source.object==='dispute'&&row.id===source.id)seenDispute=true;
      disputes[row.id]=row.status;
      if(row.status==='lost')lost=true;
      else if(!['won','warning_closed','prevented'].includes(row.status))disputed=true;
    }
    if((charge.disputed||priorDispute)&&!Object.keys(disputes).length)seenDispute=false;
  }
  if(!seenRefund||!seenDispute||refunded>total||!pending&&(charge.refunded&&refunded!==total||
      charge.amount_refunded!==refunded))throw Error('Promotion adjustment awaiting Stripe confirmation');
  const reason=refunded===total?'full_refund':lost?'dispute_lost':disputed?'dispute_open':
    refunded?'partial_refund':pending?'refund_pending':'covered';
  return {reason,refunded,refunds,disputes,chargeId,paidAt:charge.created*1000,eventId:event.id};
}
