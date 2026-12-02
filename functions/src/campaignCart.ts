import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions/v1';
import Stripe from 'stripe';
import {activeProjectId} from './config';
import {campaignRef,campaignAccess} from './campaignOffers';
import {sourceVersion} from './campaignSeats';
import {mediaKey,readMediaOffer,campaignPrice,MediaOffer,checkMediaQuote,checkedCreditPrice,stripeUnitAmount,scopedReceipt,legacyOwnership} from './mediaPricing';
import {digitalConsent,bookMediaSale,debitWallet,mediaMinimumFeeCents} from './marketWallet';
import {quotedSeller} from './sellerDisclosure';
import {publishedItems,requireReadySeller} from './mediaTimeline';
import {appOrigin} from './sellerOnboarding';
import {getMediaStripe} from './mediaCheckout';
import {currentOrder} from './mediaCheckoutReservation';
import {creditSourcePath,creditSourceMetadata,stageCheckoutOriginal,releaseCheckoutFiles} from './mediaMoment';
import {invoiceBasis} from './invoiceBasis';
import {splitCartAmount,euroProcessingCents,processingDescription} from './campaignCartAmounts';
import {documentExpansions,invoiceOptions,prepareSellerInvoices,sessionDocument,CheckoutDocument} from './campaignInvoices';

const db=()=>admin.firestore(), now=()=>admin.firestore.FieldValue.serverTimestamp();
const fail=(msg:string)=>new functions.https.HttpsError('failed-precondition',msg);
const cartRef=(id:string)=>db().collection('campaignMediaOrders').doc(id);
const userRef=(uid:string)=>db().collection('users').doc(uid);
const mailHash=(email:string)=>mediaKey(['checkout-email',email.trim().toLowerCase()]);
const validKey=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
type Method='stripe'|'credits';
type Line=Omit<MediaOffer,'avatar'>&{position?:number;issuer?:string;stage:string;generation:string;unit:number;consent:ReturnType<typeof digitalConsent>|null};
type Cart={lines:Line[];minimumFeeCents?:number;uid:string|null;campaign:string|null;returnBase?:string;method:Method;signature:string;base:string;expires:number;total:number;currency:string;
  state:'open'|'paid'|'expired'|'review';session?:string;intent?:string;emailKey?:string;paidAt?:number;claimedBy?:string;
  processingCents?:number;sellerInvoices?:{id:string;seller:string}[]};

async function receiptFor(tx:FirebaseFirestore.Transaction,uid:string,item:Line){
  return scopedReceipt(tx,userRef(uid).collection('purchased_media'),item.key,item.documentId,item.sourceCreated,[],item.sourceCreatedAt);
}
async function checkRecent(tx:FirebaseFirestore.Transaction,uid:string,line:Line,receipt:FirebaseFirestore.DocumentSnapshot|undefined,confirmed:boolean){
  if(confirmed)return;
  const recent=await tx.get(userRef(uid).collection('recentCampaignPurchases').doc(sourceVersion(line)));
  const purchase=receipt?.get('purchasedAt');
  const time=Math.max(Number(recent.get('paidAt'))||0,typeof purchase==='number'?purchase:purchase?.toMillis?.()||0);
  if(time>Date.now()-300000)throw new functions.https.HttpsError('already-exists','Vor weniger als fünf Minuten gekauft.',{reason:'recent_purchase',name:line.mediaName});
}
function checkoutBase(){
  return (process.env.APP_URL||'https://'+activeProjectId()+'.web.app').replace(/\/$/,'');
}
export async function startCampaignCart(uid:string|undefined,data:any,client:()=>Stripe=getMediaStripe,ip='local',origin?:string){
  const avatarCheckout=data?.action==='startAvatarGuest';
  if(avatarCheckout&&(uid||data.method!=='stripe'||data.campaignId))throw fail('Gastzahlung nur für öffentliche Avatar-Angebote möglich.');
  if(!/^[\da-f-]{36}$/.test(data?.requestId)||!Array.isArray(data.items)||!data.items.length||data.items.length>4||
      !['stripe','credits'].includes(data.method))throw fail('Ungültiger Warenkorb.');
  const method:Method=data.method;
  if(method==='credits'&&!uid)throw new functions.https.HttpsError('unauthenticated','Für Credits bitte anmelden.');
  const campaign=avatarCheckout?null:campaignRef(data.campaignId);
  const ref=cartRef(mediaKey(['cart',uid||'guest',data.requestId]));
  const positioned=data.items.some((i:any)=>i?.position!==undefined);
  if(avatarCheckout&&(positioned||data.items.some((i:any)=>!i?.playlistId||!i.itemId||i.campaignId)))throw fail('Veröffentlichter Titel fehlt.');
  if(data.items.some((i:any)=>!i||typeof i!=='object'||(positioned&&
    (!Number.isInteger(i.position)||i.position<1||i.position>4||!validKey(i.version)))))throw fail('Ungültige Platzzuordnung.');
  if(positioned&&new Set(data.items.map((i:any)=>i.position)).size!==data.items.length)throw fail('Platz mehrfach ausgewählt.');
  const inputs=[...data.items].sort((a,b)=>positioned?a.position-b.position:String(a.documentId).localeCompare(String(b.documentId)));
  // Keep the original signature for clients resuming an existing checkout without positions.
  const signature=mediaKey([campaign?.id??'avatar-guest',method,...inputs.map(i=>JSON.stringify([i.avatarId,i.documentId,i.mediaType,i.mediaId,
    i.amount,i.currency,i.expectedCredits,i.sellerRevision,i.deliveryConsent,...(positioned?[i.position,i.version]:[]),...(avatarCheckout?[i.playlistId,i.itemId]:[])]))]);
  const cart=await db().runTransaction(async tx=>{
    const old=(await tx.get(ref)).data() as Cart|undefined;
    if(old){
      if(old.signature!==signature||old.campaign!==(campaign?.id??null)||old.uid!==(uid||null)||
        (method==='stripe'&&old.currency==='eur'&&(data.expectedTotal!==undefined||old.processingCents)&&data.expectedTotal!==old.total))
        throw fail('Warenkorb wurde geändert.');
      if(['expired','review'].includes(old.state)||(old.state==='open'&&Date.now()/1000>=old.expires))throw fail('Checkout abgelaufen. Warenkorb erneut öffnen.');
      return old;
    }
    const limitRef=db().collection('campaignCheckoutThrottle').doc(mediaKey(['cart',uid||ip]));
    const limit=await tx.get(limitRef);
    const hour=Math.floor(Date.now()/3600000),count=limit.get('hour')===hour?limit.get('count'):0;
    if(count>=30)throw new functions.https.HttpsError('resource-exhausted','Bitte später erneut versuchen.');
    const expiresTomorrow=Date.now()+86400000;
    const deadline=campaign?Math.min(expiresTomorrow,(await tx.get(campaign)).data()?.end||0):expiresTomorrow;
    const lines:Line[]=[],keys=new Set<string>();
    for(const input of inputs){
      const current=await readMediaOffer(tx,input);
      const offer=campaign?campaignPrice(current):current;
      if(positioned?input.version!==sourceVersion(offer):keys.has(offer.key))throw fail('Medium geändert oder mehrfach ausgewählt.');
      if(campaign){
        if(!await campaignAccess(tx,campaign.id,offer,undefined,input.position))throw fail('Angebot an diesem Platz nicht verfügbar.');
      }else if(!(await publishedItems(tx,null,offer.avatar,input,offer)).length){
        throw fail('Dieses Angebot ist im öffentlichen Avatar-Profil nicht mehr verfügbar.');
      }
      keys.add(offer.key);
      checkMediaQuote(offer,input.amount,input.currency);
      if(uid&&offer.sellerId===uid&&offer.cents)throw fail('Keine Eigenkäufe.');
      const profile=(await tx.get(userRef(offer.sellerId))).data();
      if(offer.cents)requireReadySeller(profile);
      const consent=offer.cents?digitalConsent(input,quotedSeller(profile,input.sellerRevision)):null;
      const unit=method==='credits'?checkedCreditPrice(offer,input.expectedCredits):offer.cents?stripeUnitAmount(offer,campaign&&offer.currency==='eur'?1:200):0;
      const original=creditSourcePath(offer);
      if(!original)throw fail('Die Datei steht für einen geschützten Download nicht bereit.');
      const existing=lines.find(l=>l.key===offer.key);
      const generation=existing?.generation??String((await creditSourceMetadata(original)).generation);
      const {avatar,...rest}=offer;
      const line={...rest,...(positioned&&{position:input.position}),
        ...(method==='stripe'&&unit>0&&{issuer:profile!.stripeConnectAccountId as string}),
        stage:mediaKey([ref.id,offer.key]),generation,unit,consent};
      if(uid&&!existing){
        const owned=await receiptFor(tx,uid,line),legacy=await tx.get(userRef(uid).collection('purchased_media').doc(line.mediaId));
        const purchase=owned.exists?owned:await legacyOwnership(tx,legacy,offer,true)?legacy:undefined;
        await checkRecent(tx,uid,line,purchase,data.confirmRepeat===true);
        if(await currentOrder(tx,uid,offer))throw fail('Für dieses Medium ist bereits ein Checkout offen.');
      }
      lines.push(line);
    }
    const currency=method==='credits'?'eur':(lines.find(l=>l.unit)?.currency||lines[0].currency);
    if(method==='stripe'&&lines.some(l=>l.unit&&l.currency!==currency))throw fail('Für eine Kartenzahlung müssen die Medien dieselbe Währung haben.');
    const subtotal=lines.reduce((sum,l)=>sum+l.unit,0),expires=Math.floor(deadline/1000);
    if(method==='stripe'&&currency==='eur'&&subtotal<50)throw fail('Kartenzahlung ist ab 0,50 € Warenwert möglich.');
    const processingCents=campaign&&method==='stripe'?euroProcessingCents(subtotal,currency):0;
    const total=subtotal+processingCents;
    if((processingCents||avatarCheckout)&&data.expectedTotal!==total)throw fail('Der Gesamtpreis hat sich geändert. Bitte die Kasse neu laden.');
    if(!Number.isSafeInteger(total)||method==='stripe'&&(!total||expires<=Date.now()/1000+1810))throw fail('Kartenzahlung für diese Auswahl nicht verfügbar.');
    const result:Cart={minimumFeeCents:mediaMinimumFeeCents,uid:uid||null,method,campaign:campaign?.id??null,signature,lines,total,currency,base:checkoutBase(),
      ...(avatarCheckout&&{returnBase:appOrigin(data.origin,origin)}),expires,state:'open'};
    if(processingCents)result.processingCents=processingCents;
    tx.create(ref,{...result,createdAt:now()});
    if(uid&&method==='stripe')for(const key of keys){
      tx.set(db().collection('campaignBuyerReservations').doc(mediaKey([uid,key])),{order:ref.id,expires});
    }
    tx.set(limitRef,{count:count+1,hour},{merge:true});
    return result;
  });
  const purchasePage=(cart.returnBase||cart.base)+'/promotion.html?order='+ref.id;
  if(cart.state==='paid')return {ok:true,order:ref.id,...(avatarCheckout&&{purchasePage}),...(cart.method==='stripe'&&{quotedTotal:cart.total})};
  for(const line of new Map(cart.lines.map(l=>[l.stage,l])).values()){
    const original=creditSourcePath(line)!;
    await stageCheckoutOriginal(line,line.stage,await creditSourceMetadata(original,line.generation));
  }
  if(method==='credits'){
    await db().runTransaction(async tx=>{
      const state=(await tx.get(ref)).data() as Cart, buyer=await tx.get(userRef(uid!));
      if(state.state==='paid')return;
      if(!buyer.exists||state.state!=='open'||Date.now()/1000>=state.expires)throw fail('Konto oder Angebot nicht verfügbar.');
      for(const [i,line] of state.lines.entries()){
        const offer=campaignPrice(await readMediaOffer(tx,line));
        if(sourceVersion(offer)!==sourceVersion(line)||!await campaignAccess(tx,state.campaign,offer,undefined,line.position))throw fail('Angebot geändert.');
        checkMediaQuote(offer,line.cents,line.currency);checkedCreditPrice(offer,line.unit);
        if(offer.sellerId!==line.sellerId||await currentOrder(tx,uid!,offer))throw fail('Angebot geändert.');
        const seller=await tx.get(userRef(line.sellerId));
        if(line.unit){requireReadySeller(seller.data());quotedSeller(seller.data(),inputs[i].sellerRevision);}
      }
      const receipts=await Promise.all(state.lines.map(l=>receiptFor(tx,uid!,l)));
      for(const [i,line] of state.lines.entries())await checkRecent(tx,uid!,line,receipts[i],data.confirmRepeat===true);
      const sellers=await tx.getAll(...[...new Set(state.lines.map(l=>l.sellerId))].map(userRef));
      const balances=new Map<string,FirebaseFirestore.DocumentData>();
      if(state.total)tx.update(buyer.ref,debitWallet(buyer.data()!,state.total));
      for(const [i,line] of state.lines.entries()){
        const sale=ref.id+'_'+i, seller=sellers.find(s=>s.id===line.sellerId)!;
        if(line.unit)bookMediaSale(tx,seller,{id:sale,buyerId:uid!,avatarId:line.avatarId,mediaId:line.mediaId,
          mediaName:line.mediaName,position:line.position,gross:line.unit,minimumFeeCents:state.minimumFeeCents??0,stripeFee:0,method},balances);
        grant(tx,ref,state,uid!,i,receipts[i],buyer.data());
        if(line.unit)recordSale(tx,state,line,sale,line.unit,'eur');
      }
      tx.update(ref,{state:'paid',claimedBy:uid,paidAt:Date.now()});
    });
    return {ok:true,order:ref.id};
  }
  const stripe=client(),base=cart.returnBase||cart.base;
  const landing=base+'/promotion.html?'+(cart.campaign?'campaign='+encodeURIComponent(cart.campaign)+'&':'');
  const session=cart.session?await stripe.checkout.sessions.retrieve(cart.session):await stripe.checkout.sessions.create({
    ...invoiceOptions(cart.lines),
    mode:'payment',payment_method_types:['card'],expires_at:cart.expires,
    line_items:[...cart.lines.map(l=>({quantity:1,price_data:{currency:cart.currency,unit_amount:l.unit,product_data:{name:l.position?'Platz '+l.position+' · '+l.mediaName:l.mediaName}}})),
      ...(cart.processingCents?[{quantity:1,price_data:{currency:cart.currency,unit_amount:cart.processingCents,product_data:{name:processingDescription}}}]:[])],
    metadata:{type:'campaign_cart',orderKey:ref.id},
    success_url:landing+'order='+ref.id+'&checkout={CHECKOUT_SESSION_ID}',
    cancel_url:cart.campaign?landing+'cancelled=true':base+'/#/feed/'+encodeURIComponent(cart.lines[0].avatarId)
  },{idempotencyKey:ref.id});
  if(session.currency!==cart.currency||session.amount_total!==cart.total||session.metadata?.orderKey!==ref.id)
    throw fail('Der Zahlungsbetrag stimmt nicht mit der Bestellung überein.');
  await ref.update({session:session.id});
  if(session.payment_status==='paid'){await settleCampaignCart(session,stripe);return {ok:true,order:ref.id,quotedTotal:cart.total,...(avatarCheckout&&{purchasePage})};}
  if(!session.url||session.status!=='open')throw fail('Der Checkout ist abgelaufen.');
  return {url:session.url,order:ref.id,quotedTotal:cart.total};
}
function recordSale(tx:FirebaseFirestore.Transaction,cart:Cart,line:Line,id:string,cents:number,currency:string){
  if(!cart.campaign)return;
  tx.create(campaignRef(cart.campaign).collection('sales').doc(id),{item:line.key,...(line.position&&{position:line.position}),ownerId:line.sellerId,cents,currency,at:now()});
}
function grant(tx:FirebaseFirestore.Transaction,ref:FirebaseFirestore.DocumentReference,cart:Cart,uid:string,i:number,
    receipt:FirebaseFirestore.DocumentSnapshot,buyer?:FirebaseFirestore.DocumentData){
  const l=cart.lines[i],id=ref.id+'_'+i, u=userRef(uid),amount=cart.method==='credits'?l.unit:l.cents;
  const gateway=cart.base+'/promotion.html?order='+ref.id+'&file='+i;
  const method=l.unit?cart.method:'free', date=cart.paidAt??Date.now();
  const fields={mediaId:l.mediaId,mediaType:l.mediaType,avatarId:l.avatarId,documentId:l.documentId,mediaName:l.mediaName,
    ...(l.position&&{position:l.position}),currency:cart.currency,amount,price:amount/100,sourceCreatedAt:l.sourceCreatedAt,...(l.consent&&{deliveryConsent:l.consent})};
  const invoice=invoiceBasis(fields,'D-'+id.slice(-24),date,uid,buyer);
  // The first purchase of a file populates its canonical receipt. Other copies
  // in this order get individual receipts, moments, invoices and download limits.
  const repeated=cart.lines.slice(0,i).some(other=>other.key===l.key);
  const receiptRef=receipt.exists||repeated?receipt.ref.parent.doc('cart_'+id):receipt.ref;
  if(!repeated)tx.set(u.collection('recentCampaignPurchases').doc(sourceVersion(l)),{paidAt:date});
  tx.create(receiptRef,{...fields,type:l.mediaType,purchasedAt:now(),paymentMethod:method,transactionId:id,momentId:id,
    cartOrder:ref.id,storedUrl:gateway,mediaUrl:gateway});
  tx.create(u.collection('moments').doc(id),{...fields,id,userId:uid,originalUrl:gateway,storedUrl:gateway,receiptId:receiptRef.id,
    originalFileName:l.mediaName,acquiredAt:date,downloadCount:0,maxDownloads:5,type:l.mediaType,sellerId:l.sellerId,paymentMethod:method,tags:l.tags});
  tx.create(u.collection('transactions').doc(id),{...fields,userId:uid,sellerId:l.sellerId,receiptId:receiptRef.id,
    ...(cart.method==='credits'?{credits:l.unit,creditUnit:'cent',creditPayoutVersion:2}:{stripeSessionId:cart.session,paymentIntent:cart.intent}),
    type:method==='credits'?'credit_spent':'media_purchase',priceIncludesVat:true,status:'completed',createdAt:now(),invoiceBasis:invoice,invoiceNumber:invoice.invoiceNumber});
}
export async function settleCampaignCart(session:Stripe.Checkout.Session,stripe:Stripe,prepareInvoices=true){
  const key=session.metadata?.orderKey;
  if(session.metadata?.type!=='campaign_cart'||!validKey(key))throw fail('Ungültige Bestellung.');
  const ref=cartRef(key);
  if(session.status==='expired'){
    const lines=await db().runTransaction(async tx=>{
      const c=(await tx.get(ref)).data() as Cart;
      if(c.session&&c.session!==session.id||c.state!=='open'&&c.state!=='expired')return [];
      tx.update(ref,{state:'expired',session:session.id});return c.lines;
    });
    await Promise.all([...new Set(lines.map(l=>l.stage))].map(releaseCheckoutFiles));return;
  }
  if(session.payment_status!=='paid')return;
  const order=(await ref.get()).data() as Cart;
  async function finishInvoices(){
    if(!prepareInvoices||order.sellerInvoices||!order.lines.some(l=>l.issuer)||new Set(order.lines.filter(l=>l.unit).map(l=>l.sellerId)).size<2)return;
    const paid=(await ref.get()).data() as Cart;
    if(paid.state!=='paid'||paid.session!==session.id||paid.sellerInvoices)return;
    const invoices=await prepareSellerInvoices(stripe,session,key!,paid.lines,paid.processingCents);
    if(invoices)await ref.update({sellerInvoices:invoices});
  }
  if(order.state==='review')return;
  if(order.state==='paid'){await finishInvoices();return;}
  const intent=typeof session.payment_intent==='string'?session.payment_intent:session.payment_intent?.id;
  if(!intent||(!order.uid&&!session.customer_details?.email))throw fail('Zahlungsbestätigung unvollständig.');
  let buyerId=order.uid;
  if(!buyerId&&session.customer_details?.email){
    try{
      const account=await admin.auth().getUserByEmail(session.customer_details.email);
      if(account.emailVerified&&!account.disabled)buyerId=account.uid;
    }catch(error){if((error as {code?:string}).code!=='auth/user-not-found')throw error;}
  }
  const payment=await stripe.paymentIntents.retrieve(intent,{expand:['latest_charge.balance_transaction']});
  const charge=payment.latest_charge,bal=charge&&typeof charge==='object'?charge.balance_transaction:null;
  if(!charge||typeof charge==='string'||!charge.paid||charge.amount!==session.amount_total||charge.currency!==session.currency||
     !bal||typeof bal==='string'||bal.currency!=='eur')throw Error('Awaiting confirmed cart settlement');
  await db().runTransaction(async tx=>{
    const c=(await tx.get(ref)).data() as Cart;
    if(c.session&&c.session!==session.id||c.total!==session.amount_total||c.currency!==session.currency||c.method!=='stripe')throw fail('Zahlung stimmt nicht mit der Bestellung überein.');
    if(c.state==='paid'||c.state==='review')return;
    const receipts=buyerId?await Promise.all(c.lines.map(line=>receiptFor(tx,buyerId!,line))):[];
    const buyer=buyerId?await tx.get(userRef(buyerId)):null;
    if(buyerId && c.lines.some(line=>line.sellerId===buyerId && line.unit>0)){
      tx.update(ref,{state:'review',session:session.id,intent,reason:'seller_purchase'});return;
    }
    const sellers=await tx.getAll(...[...new Set(c.lines.map(l=>l.sellerId))].map(userRef));
    if(c.processingCents && (c.currency!=='eur'||bal.amount!==c.total))throw fail('Abrechnungsbetrag stimmt nicht mit dem Europreis überein.');
    const weights=c.lines.map(l=>l.unit),gross=splitCartAmount(bal.amount-(c.processingCents||0),weights);
    const fees=splitCartAmount(c.processingCents?0:bal.fee,weights);
    const route=db().collection('mediaChargeSettlements').doc(charge.id),balances=new Map<string,FirebaseFirestore.DocumentData>();
    const parts:{id:string;weight:number}[]=[];
    for(const [i,l] of c.lines.entries()){
      if(buyerId)grant(tx,ref,{...c,session:session.id,intent,paidAt:charge.created*1000},buyerId,i,receipts[i],buyer?.data());
      if(!l.unit)continue;
      const id=key+'_'+i, seller=sellers.find(s=>s.id===l.sellerId)!;
      bookMediaSale(tx,seller,{id,buyerId:buyerId||'guest_'+key,avatarId:l.avatarId,mediaId:l.mediaId,mediaName:l.mediaName,
        position:l.position,gross:gross[i],minimumFeeCents:c.minimumFeeCents??0,stripeFee:fees[i],method:'stripe',balanceTransaction:bal.id,chargeId:charge.id},balances,route.collection('lines').doc(id));
      parts.push({id,weight:l.unit});recordSale(tx,c,l,id,l.cents,c.currency);
    }
    tx.create(route,{cartLines:parts,...(c.processingCents&&{processingCents:c.processingCents,actualStripeFeeCents:bal.fee})});
    tx.update(ref,{state:'paid',session:session.id,intent,paidAt:charge.created*1000,...(buyerId&&{claimedBy:buyerId}),...(session.customer_details?.email&&{emailKey:mailHash(session.customer_details.email)})});
  });
  await finishInvoices();
}
export async function claimCart(uid:string,key:string,email?:string){
  if(!validKey(key))throw fail('Ungültige Bestellung.');
  const ref=cartRef(key);
  return db().runTransaction(async tx=>{
    const cart=(await tx.get(ref)).data() as Cart|undefined;
    const bound=cart?.claimedBy||cart?.uid;
    if(!cart||cart.state!=='paid'||(bound?bound!==uid:!email||cart.emailKey!==mailHash(email)))
      throw new functions.https.HttpsError('permission-denied','Für den Abruf ist das zugehörige Hauau-Konto erforderlich.');
    if(!cart.claimedBy){
      const buyer=await tx.get(userRef(uid));
      const receipts=await Promise.all(cart.lines.map(line=>receiptFor(tx,uid,line)));
      for(const [i,receipt] of receipts.entries()){
        grant(tx,ref,cart,uid,i,receipt,buyer.data());
      }
      tx.update(ref,{claimedBy:uid});
    }
    return {order:key,...(cart.method==='stripe'&&{stripeDocuments:true}),items:cart.lines.map((l,i)=>({index:i,name:l.mediaName,...(l.position&&{position:l.position})}))};
  });
}
export const campaignMediaCheckout=functions.runWith({timeoutSeconds:240}).https.onCall(async(data,ctx)=>{
  if(data?.action==='documents'){
    if(!validKey(data.order))throw fail('Ungültige Bestellung.');
    const cart=(await cartRef(data.order).get()).data() as Cart|undefined;
    const uid=ctx.auth?.uid,owner=cart?.claimedBy||cart?.uid;
    const fromGuestBrowser=cart&&!cart.uid&&(!uid||!owner||uid===owner)&&typeof data.requestId==='string'&&/^[\da-f-]{36}$/.test(data.requestId)&&
      mediaKey(['cart','guest',data.requestId])===data.order&&data.session===cart.session;
    if(!cart || cart.state!=='paid'||cart.method!=='stripe'||!cart.session||!(uid&&owner===uid||fromGuestBrowser))
      throw new functions.https.HttpsError('permission-denied','Kein Zugriff auf diesen Beleg.');
    const stripe=getMediaStripe();
    const session=await stripe.checkout.sessions.retrieve(cart.session,{expand:documentExpansions});
    if(session.metadata?.orderKey!==data.order||session.metadata?.type!=='campaign_cart'||session.payment_status!=='paid'||
        session.status!=='complete'||cart.total!==session.amount_total||cart.currency!==session.currency)throw fail('Zahlung nicht bestätigt.');
    const billed={amountTotal:session.amount_total,currency:session.currency};
    if(cart.sellerInvoices){
      const documents:CheckoutDocument[]=[];
      for(const {id,seller} of cart.sellerInvoices){
        const invoice=await stripe.invoices.retrieve(id);
        if(invoice.metadata?.checkout!==session.id || invoice.status!=='paid'||!invoice.invoice_pdf)return {...billed,pending:true};
        documents.push({kind:'invoice',url:invoice.invoice_pdf,seller});
      }
      return {...billed,documents};
    }
    if(cart.lines.some(l=>l.issuer)&&new Set(cart.lines.filter(l=>l.unit).map(l=>l.sellerId)).size>1)return {...billed,pending:true};
    const doc=sessionDocument(session);
    return {...billed,documents:doc?[doc]:[],pending:!doc&&Boolean(session.invoice||session.invoice_creation?.enabled)};
  }
  if(data?.action==='recoverGuests'){
    if(!ctx.auth)throw new functions.https.HttpsError('unauthenticated','Bitte anmelden.');
    const user=await admin.auth().getUser(ctx.auth.uid);
    if(user.disabled||!user.emailVerified||!user.email)return {verified:false};
    let query=db().collection('campaignMediaOrders').where('emailKey','==',mailHash(user.email))
      .orderBy(admin.firestore.FieldPath.documentId()).limit(25);
    if(data.after!=null){
      if(!validKey(data.after))throw fail('Ungültige Seite.');
      query=query.startAfter(data.after);
    }
    const page=await query.get();
    let recovered=false;
    for(const doc of page.docs){
      if(doc.get('state')==='paid'&&!doc.get('claimedBy')&&!doc.get('uid')){
        await claimCart(user.uid,doc.id,user.email);
        recovered=true;
      }
    }
    return {verified:true,recovered,after:page.size===25?page.docs[24].id:null};
  }
  if(data?.action==='library'){
    if(!ctx.auth)throw new functions.https.HttpsError('unauthenticated','Bitte anmelden.');
    const user=await admin.auth().getUser(ctx.auth.uid),orders=db().collection('campaignMediaOrders');
    const owned=await orders.where('claimedBy','==',user.uid).get();
    const signed=await orders.where('uid','==',user.uid).get();
    const guest=user.emailVerified&&user.email?await orders.where('emailKey','==',mailHash(user.email)).get():null;
    const docs=new Map([...owned.docs,...signed.docs,...(guest?.docs||[])].map(doc=>[doc.id,doc]));
    const result=[];
    for(const doc of docs.values()){
      const bound=doc.get('claimedBy')||doc.get('uid');
      if(doc.get('state')==='paid'&&(!bound||bound===user.uid))result.push(await claimCart(user.uid,doc.id,user.emailVerified?user.email:undefined));
    }
    return {orders:result};
  }
  if(data?.action==='claim'){
    if(!ctx.auth)throw new functions.https.HttpsError('unauthenticated','Bitte im Hauau-Konto anmelden.');
    const user=await admin.auth().getUser(ctx.auth.uid);
    return claimCart(user.uid,data.order,user.emailVerified?user.email:undefined);
  }
  if(data?.action==='return'){
    if(!validKey(data.order)||typeof data.session!=='string'||!/^cs_[\w]{8,240}$/.test(data.session))throw fail('Ungültige Rückkehr.');
    const stripe=getMediaStripe(),session=await stripe.checkout.sessions.retrieve(data.session);
    if(session.metadata?.orderKey!==data.order||session.metadata?.type!=='campaign_cart')throw fail('Ungültiger Checkout.');
    await settleCampaignCart(session,stripe,false);
    const status=(await cartRef(data.order).get()).get('state');
    return {paid:status==='paid',review:status==='review'};
  }
  if(data?.action!=='start'&&data?.action!=='startAvatarGuest')throw fail('Unbekannte Aktion.');
  const anonymous=ctx.auth?.token?.firebase?.sign_in_provider==='anonymous';
  const uid=data.action==='startAvatarGuest'&&anonymous?undefined:ctx.auth?.uid;
  return startCampaignCart(uid,data,getMediaStripe,ctx.rawRequest.ip,ctx.rawRequest.get('origin'));
});
