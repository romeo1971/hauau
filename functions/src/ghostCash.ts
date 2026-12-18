import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions/v1';
import {randomUUID} from 'node:crypto';
import Stripe from 'stripe';
import {cashWhiteLabel,neutralName} from './ghostLabels';
import {appOrigin} from './sellerOnboarding';
import {stripeKey} from './stripeEnvironment';
import {accountDeletionPending,ownedStripeAccount} from './stripeAccountOwner';
import {authenticateMediaCheckout,mediaCardOptions} from './mediaCardAuthentication';
import {checkDirectSaleCountry,musicTermsForCountry,settleMusicLicense} from './mediaMusicLicense';
import {mediaKey,validMediaId} from './mediaPricing';
import {bookMediaSale,consentText,consentVersion} from './marketWallet';
import {roundedSaleFees} from './mediaDirectFees';
import {purchaseContract,confirmedOrderAddress,confirmationId,queueSingleConfirmation} from './purchaseConfirmation';
import {invoiceBasis} from './invoiceBasis';
import {libraryPage,libraryRef} from './libraryDelivery';
import {purchasedMoment} from './mediaMoment';

const db=()=>admin.firestore();
const orderRef=(id:string)=>db().collection('ghostCashOrders').doc(id);
const failed=(message:string)=>new functions.https.HttpsError('failed-precondition',message);
const review=()=>new functions.https.HttpsError('failed-precondition','White-Label-Zahlung nicht freigegeben.',{reason:'music_review'});
const twoWeeks=14*86400000;
const taxCodes:Record<string,string>={audio:'txcd_10401100',video:'txcd_10402100',image:'txcd_10501000',document:'txcd_10503000'};
const timestamp=admin.firestore.Timestamp;
function refs(uid:string,id:string) {
  const row=db().doc('ghostSubmissions/'+id), buyer=db().doc('users/'+uid),receipt='ghost_'+id;
  return {row,buyer,receipt,lock:row.collection('cashReservations').doc(uid),holder:row.collection('holders').doc(uid),library:libraryRef(uid,receipt)};
}
async function finishWithoutPurchase(ref:FirebaseFirestore.DocumentReference,state:string,reason?:string,
    checkedVersion?:FirebaseFirestore.Timestamp) {
  await db().runTransaction(async tx=>{
    const order=await tx.get(ref);
    if(order.get('state')!=='pending'||checkedVersion&&!order.updateTime?.isEqual(checkedVersion))return;
    const {lock}=refs(order.get('uid'),order.get('labelId'));
    const reservation=await tx.get(lock);
    tx.update(ref,{state,...(reason&&{reason})});
    if(reservation.get('order')===ref.id)tx.delete(lock);
  });
}

// A lost Checkout response must not strand deletion. Reconcile only expired
// reservations here. Never create, capture or cancel a payment on this path.
export async function checkExpiredGhostOrders(uid:string,client?:Stripe) {
  const pending=await db().collection('ghostCashOrders').where('uid','==',uid).where('state','==','pending').get();
  for(const order of pending.docs) {
    const {session,expires,acceptedAt}=order.data();
    if(!Number.isSafeInteger(expires)||!Number.isSafeInteger(acceptedAt)||expires*1000>Date.now())continue;
    const stripe=client??new Stripe(stripeKey());
    let found:Stripe.Checkout.Session|undefined;
    if(session)found=await stripe.checkout.sessions.retrieve(session);
    else {
      for await(const candidate of stripe.checkout.sessions.list({created:{gte:Math.floor(acceptedAt/1000)-1,lte:expires},limit:100})){
        if(candidate.metadata?.type==='ghost_cash'&&candidate.metadata.orderKey===order.id){
          found=candidate;break;
        }
      }
    }
    if(found && (found.metadata?.type!=='ghost_cash'||found.metadata.orderKey!==order.id||
        found.status!=='expired'||found.payment_status!=='unpaid'))continue;
    await finishWithoutPurchase(order.ref,'expired',undefined,order.updateTime);
  }
}

export async function startGhostCash(stripe:Stripe,uid:string,email:string,input:any,origin:string):Promise<{page:string}|{url:string;order:string}>{
  if(!validMediaId(input.id)||input.deliveryConsent!==consentVersion)throw failed('Bitte Sofortbereitstellung bestätigen.');
  const {row,lock,holder,library}=refs(uid,input.id);
  const reserved=await db().runTransaction(async tx=>{
    if(await accountDeletionPending(tx,uid))throw failed('Account unavailable');
    const [held,pending]=await tx.getAll(holder,lock);
    if(held.exists)return {page:libraryPage(library.id)};
    if(pending.get('pending'))return {key:pending.get('order') as string};
    const {data:r,license,directCountries,declarationId,explicitContent}=await cashWhiteLabel(tx,input.id,uid,input.expectedCents);
    const seller=await tx.get(db().doc('users/'+r.sellerId));
    const key=mediaKey([uid,row.id,randomUUID()]),time=Date.now();
    tx.create(orderRef(key),{state:'pending',uid,labelId:row.id,sellerId:r.sellerId,destination:seller.get('stripeConnectAccountId'),
      amount:r.cashCents,avatarId:r.avatarId,artistAvatarId:r.input.avatarId,type:r.input.mediaType,releaseAt:r.releaseAt,
      version:r.version,assets:r.assets,license,...(directCountries&&{directCountries,declarationId}),explicitContent,origin,email,contract:purchaseContract(email),acceptedAt:time,
      expires:Math.floor(time/1000)+3600,consent:{text:consentText,version:consentVersion,acceptedAt:timestamp.fromMillis(time)}});
    tx.set(lock,{order:key,pending:true});
    return {key};
  });
  if(reserved.page)return {page:reserved.page};
  const ref=orderRef(reserved.key!),snapshot=await ref.get(),order=snapshot.data()!;
  if(order.session){
    const session=await stripe.checkout.sessions.retrieve(order.session);
    if(session.status==='open' && session.url)return {url:session.url,order:ref.id};
    await settleGhostCash(stripe,session);
    const saved=await ref.get();
    if(saved.get('state')==='paid')return {page:libraryPage(library.id)};
    if(saved.get('state')==='expired')return startGhostCash(stripe,uid,email,input,origin);
    throw failed('Die Zahlung ist noch offen oder wurde von der Bank abgelehnt.');
  }
  if(order.expires<=Date.now()/1000+1800){
    // Retry the original request after an ambiguous network error only within Stripe's expiry window.
    // A missing session may already have been created. Locate it before releasing the reservation.
    for await(const s of stripe.checkout.sessions.list({created:{gte:Math.floor(order.acceptedAt/1000)-1,lte:order.expires},limit:100})){
      if(s.metadata?.orderKey!==ref.id||s.metadata.type!=='ghost_cash')continue;
      await ref.update({session:s.id});
      return startGhostCash(stripe,uid,email,input,origin);
    }
    await finishWithoutPurchase(ref,'expired',undefined,snapshot.updateTime);
    return startGhostCash(stripe,uid,email,input,origin);
  }
  const account=await ownedStripeAccount(stripe,order.destination,order.sellerId).catch(async error=>{
    if(error.code==='permission-denied'||error.code==='resource_missing')await finishWithoutPurchase(ref,'unavailable',undefined,snapshot.updateTime);
    throw error;
  });
  if(!account.payouts_enabled||account.capabilities?.transfers!=='active'||account.settings?.payouts?.schedule?.interval==='manual'){
    await finishWithoutPurchase(ref,'unavailable',undefined,snapshot.updateTime);throw failed('Automatische Bankauszahlung derzeit nicht verfügbar.');
  }
  const session=await stripe.checkout.sessions.create({...mediaCardOptions,mode:'payment',expires_at:order.expires,
    customer_email:order.email,billing_address_collection:'required',automatic_tax:{enabled:true,liability:{type:'self'}},
    metadata:{type:'ghost_cash',orderKey:ref.id},line_items:[{quantity:1,price_data:{currency:'eur',unit_amount:order.amount,
      tax_behavior:'inclusive',product_data:{name:neutralName(order.labelId),tax_code:order.license?.taxCode??taxCodes[order.type]}}}],
    success_url:order.origin+'/ghost-return.html?order='+ref.id,cancel_url:order.origin+'/ghost-return.html?cancel=1&order='+ref.id
  },{idempotencyKey:'ghost-'+ref.id}).catch(async error=>{
    // A lost response can still represent a live session. Only release a definitively rejected request.
    if(error.type==='StripeInvalidRequestError' && error.code!=='idempotency_key_in_use')
      await finishWithoutPurchase(ref,'unavailable',undefined,snapshot.updateTime);
    throw error;
  });
  await ref.update({session:session.id});
  if(!session.url)throw failed('Checkout nicht verfügbar.');
  return {url:session.url,order:ref.id};
}

export async function settleGhostCash(stripe:Stripe,session:Stripe.Checkout.Session) {
  const md=session.metadata;
  if(md?.type!=='ghost_cash'||!validMediaId(md.orderKey))throw Error('Invalid GHOST session');
  const ref=orderRef(md.orderKey),order=(await ref.get()).data();
  if(!order||order.session&&order.session!==session.id)throw Error('Unknown GHOST session');
  if(order.state!=='pending')return;
  if(session.status==='expired'){await finishWithoutPurchase(ref,'expired');return;}
  if(session.status!=='complete')return;
  const {buyer,receipt,lock,holder,library}=refs(order.uid,order.labelId);
  let declineReason:string|undefined;
  const payment=await authenticateMediaCheckout(stripe,session,{orderKey:ref.id,currency:'eur',amount:order.amount},async time=>{
    declineReason='seller_tax_review';
    if(session.automatic_tax?.status!=='complete'||session.automatic_tax.liability?.type!=='self')throw review();
    checkDirectSaleCountry(order.directCountries,session.customer_details?.address?.country);
    const license=settleMusicLicense(order.license,{...session,payment_status:'paid'},time);
    if(license&&order.license?.schema==='society-download-v1'){
      const fees=roundedSaleFees(order.amount,license.royaltyMicros);
      if(fees.commissionCents+fees.licenseCents+license.taxCents>=order.amount)throw review();
    }
    await db().runTransaction(async tx=>{
      const [reservation,saved]=await tx.getAll(lock,ref);
      if(saved.get('state')==='paid' && saved.get('session')===session.id)return;
      if(saved.get('state')!=='pending')throw review();
      // An out-of-band Auth deletion can predate the payment callback.
      if(await accountDeletionPending(tx,order.uid))throw review();
      if(saved.get('approvedSession')===session.id)return;
      if(reservation.get('order')!==ref.id)throw review();
      try {
        const reservedTariff=order.license?.schema==='society-download-v1';
        const offer=await cashWhiteLabel(tx,order.labelId,order.uid,order.amount,time,reservedTariff);
        if(offer.data.version!==order.version || ((order.directCountries||offer.directCountries)&&offer.declarationId!==order.declarationId) || (reservedTariff?offer.declarationId!==order.license.declarationId:
          offer.license?.declarationId!==order.license?.declarationId||offer.license?.contractRevision!==order.license?.contractRevision))throw review();
      }catch(error){
        if(['failed-precondition','permission-denied','not-found',404].includes((error as {code:string|number}).code))throw review();
        throw error;
      }
      tx.update(ref,{approvedSession:session.id});
    });
  });
  if(payment==='declined'){await finishWithoutPurchase(ref,'declined',declineReason);return;}
  if(payment!=='paid')throw Error('Awaiting bank capture');
  const paid=await stripe.checkout.sessions.retrieve(session.id,{expand:['total_details.breakdown','payment_intent.latest_charge.balance_transaction']});
  const intent=paid.payment_intent;
  const charge=intent&&typeof intent==='object'?intent.latest_charge:null;
  const balance=charge&&typeof charge==='object'?charge.balance_transaction:null;
  if(paid.payment_status!=='paid'||!charge||typeof charge==='string'||!balance||typeof balance==='string'||balance.currency!=='eur'||
    balance.amount!==order.amount||!charge.captured||!charge.paid||paid.amount_total!==order.amount)throw Error('Awaiting settled EUR payment');
  const tax=paid.total_details?.amount_tax,taxes=paid.total_details?.breakdown?.taxes;
  if(typeof tax!=='number'||!Number.isSafeInteger(tax)||tax<0||tax>order.amount||!taxes||taxes.reduce((sum,t)=>sum+t.amount,0)!==tax)throw Error('Awaiting Stripe tax evidence');
  if(!Number.isSafeInteger(balance.created)||balance.created<charge.created)throw Error('Missing capture timestamp');
  const paidAt=balance.created*1000,music=settleMusicLicense(order.license,paid,charge.created*1000);
  const address=paid.customer_details?.address;
  const name=neutralName(order.labelId),page=libraryPage(library.id),transaction=buyer.collection('transactions').doc(receipt);
  const at=timestamp.fromMillis(paidAt);
  await db().runTransaction(async tx=>{
    const [saved,owner,recipient,reservation,h]=await tx.getAll(ref,db().doc('users/'+order.sellerId),buyer,lock,holder);
    if(saved.get('state')==='paid')return;
    if(saved.get('state')!=='pending'||reservation.get('order')!==ref.id||h.exists)throw Error('GHOST reservation mismatch');
    const basis=invoiceBasis({amount:order.amount,currency:'EUR',mediaName:name},'G-'+ref.id.slice(0,24),paidAt,order.uid,recipient.data());
    Object.assign(basis,{confirmationId:confirmationId(transaction),deliveryConsent:{text:consentText,acceptedMs:order.acceptedAt},
      vatCents:tax,netCents:order.amount-tax,vatPercent:taxes.reduce((sum,t)=>sum+t.rate.percentage,0),
      buyer:{name:paid.customer_details?.name||basis.buyer.name,email:order.email,street:[address?.line1,address?.line2].filter(Boolean).join(' '),
        city:address?.city??'',postalCode:address?.postal_code??'',country:address?.country??''}});
    const asset=order.assets.neutral;
    const shared={avatarId:order.avatarId,documentId:order.labelId,mediaId:order.labelId,mediaName:name,mediaUrl:page,storedUrl:page,explicitContent:order.explicitContent===true,
      amount:order.amount,price:order.amount/100,currency:'eur',paymentMethod:'stripe',stripeSessionId:paid.id,downloadPage:page};
    bookMediaSale(tx,owner,{id:paid.id,buyerId:order.uid,avatarId:order.artistAvatarId,mediaId:order.labelId,mediaName:name,
      gross:order.amount,method:'stripe',stripeFee:balance.fee,chargeId:charge.id,balanceTransaction:balance.id,destination:order.destination,
      chargeCurrency:'eur',liveMode:paid.livemode,chargeAmountMinor:order.amount,notBefore:paidAt+twoWeeks,merchantTaxCents:tax,
      sellerCartFee:roundedSaleFees(order.amount,music?.royaltyMicros??0),musicLicense:music});
    const evidence=music?{musicLicense:musicTermsForCountry(order.license,music.territory,music.paidAt),saleId:paid.id}:{};
    tx.create(library,{...asset,...evidence,uid:order.uid,momentId:receipt,receiptId:receipt,basis:'ghost_neutral',
      name:name+'.'+asset.extension,priorCount:0,maxDownloads:5});
    tx.create(buyer.collection('purchased_media').doc(receipt),{...shared,type:order.type,purchasedAt:at,momentId:receipt,transactionId:receipt});
    tx.create(buyer.collection('moments').doc(receipt),{...purchasedMoment(order.uid,receipt,{...shared,mediaType:order.type},'stripe'),
      ...shared,copyPending:false,receiptId:receipt});
    tx.create(transaction,{...shared,userId:order.uid,type:'media_purchase',mediaType:order.type,status:'completed',createdAt:at,
      invoiceNumber:basis.invoiceNumber,invoiceBasis:basis,deliveryConsent:order.consent});
    queueSingleConfirmation(tx,transaction,order.uid,basis,'stripe',name,order.contract,{download:order.origin+page,invoiceTransaction:receipt});
    tx.create(holder,{receiptId:receipt,paymentMethod:'stripe',redeemedAt:at,revealed:false,...evidence});
    tx.set(db().doc('ghostRevealQueue/'+order.labelId),{dueAt:order.releaseAt,holders:admin.firestore.FieldValue.increment(1)},{merge:true});
    tx.update(ref,{state:'paid',session:paid.id,charge:charge.id,paidAt});tx.delete(lock);
  });
}

export const ghostCashCheckout=functions.region('us-central1').https.onCall(async(input,ctx)=>{
  const uid=ctx.auth?.uid,email=confirmedOrderAddress(ctx.auth?.token);
  if(!uid||ctx.auth?.token.firebase?.sign_in_provider==='anonymous')throw failed('Bitte anmelden.');
  const stripe=new Stripe(stripeKey());
  if(input.action==='start'){
    if(!email)throw failed('Bitte die E-Mail-Adresse für deine Kaufbestätigung bestätigen.');
    return startGhostCash(stripe,uid,email,input,appOrigin(input.origin,ctx.rawRequest.get('origin')));
  }
  if(!['status','cancel'].includes(input.action)||!validMediaId(input.order))throw failed('Unbekannte Bestellung.');
  const ref=orderRef(input.order),order=(await ref.get()).data();
  if(!order||order.uid!==uid)throw failed('Unbekannte Bestellung.');
  if(order.state==='pending' && order.session){
    let s=await stripe.checkout.sessions.retrieve(order.session);
    if(input.action==='cancel' && s.status==='open')s=await stripe.checkout.sessions.expire(s.id);
    await settleGhostCash(stripe,s);
  }
  const final=await ref.get(),state=final.get('state');
  return {state,...(final.get('reason')==='seller_tax_review'&&{reason:'seller_tax_review'}),...(state==='paid'&&{page:libraryPage(refs(uid,order.labelId).library.id)})};
});
