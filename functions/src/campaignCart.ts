import {accountDeletionPending,sellerAccountBinding} from './stripeAccountOwner';
import {ownsBundle} from './mediaBuyerAccess';
import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions/v1';
import Stripe from 'stripe';
import {activeProjectId} from './config';
import {campaignRef,campaignAccess} from './campaignOffers';
import {sourceVersion} from './campaignSeats';
import {currentMediaCurrency,mediaCurrency,mediaKey,readMediaOffer,MediaOffer,checkMediaQuote,checkedCreditPrice,stripeUnitAmount,scopedReceipt,legacyOwnership,requireSingleOffer,validMediaId} from './mediaPricing';
import {bundleReceipt,listAvatarBundles,readAvatarBundle} from './avatarBundleOffers';
import {maxBundleFiles} from './avatarBundleLimits';
import {checkDirectSaleCountry,directSaleTerritories,isGemaReservation,isMusicLicenseSchema,needsMusicTariff,musicTermsForCountry,MusicLicenseTerms,MusicLicenseQuote,musicCheckoutOptions,musicPriceOptions,musicProductOptions,permitsMusicSample,quoteMusicLicense,settleMusicLicense} from './mediaMusicLicense';
import {TaxLineBinding,bindCartTaxLines,cartMusicQuotes} from './campaignCartMediaTax';
import {refundMusicCheckout} from './mediaDuplicatePayment';
import {digitalConsent,bookMediaSale,creditSaleCovered,creditSaleProceeds,creditSaleUnavailable,debitWallet,mediaMinimumFeeCents,mediaCommissionBps} from './marketWallet';
import {queueDeclinedCartCleanup} from './mediaCreditStaging';
import {quotedSeller} from './sellerDisclosure';
import {publishedItems,requireReadySeller} from './mediaTimeline';
import {appOrigin} from './sellerOnboarding';
import {libraryClaim} from './libraryDelivery';
import {getMediaStripe} from './mediaCheckout';
import {currentOrder,PendingCart,withCartCheck} from './mediaCheckoutReservation';
import {creditSourcePath,creditSourceMetadata,missingPaidOriginal,stageCheckoutOriginal,releaseCheckoutFiles} from './mediaMoment';
import {invoiceBasis} from './invoiceBasis';
import {splitCartAmount,processingDescription} from './campaignCartAmounts';
import {assertSellerCanCharge,checkoutScope,matchesCheckoutScope,sellerCheckoutAccount} from './mediaCheckoutScope';
import {DirectFeeReservation,DirectFeeSettlement,allocateCreditCartFees,roundedSaleFees,reserveDirectFees,consumeDirectFees,releaseDirectFees,settleDirectFees} from './mediaDirectFees';
import {checkoutBasket} from './mediaCheckoutBasket';
import {CartPriceQuote,makeCartPriceQuote} from './mediaCartQuote';
import {assertTransferRecipient,connectDestination,queueConnectSale,TransferAmounts} from './mediaConnectSettlement';
import {authenticateMediaCheckout,declinedMediaReason,mediaCardOptions} from './mediaCardAuthentication';
import {calculateCartMusicTax,recordCartMusicTax} from './mediaSellerTax';
import {confirmationId,confirmedOrderAddress,purchaseContract,queueCartConfirmation} from './purchaseConfirmation';
import {checkSellerFeeCoverage,nativeSellerPayouts,sellerCartFees,splitSellerAmount} from './mediaPlatformCartAmounts';
import {mediaReferenceRate,ReferenceRate} from './mediaReferenceRates';
import {reconcilePaidBasketIfAdjusted} from './mediaDirectAdjustments';
import {documentExpansions,invoiceOptions,prepareSellerInvoices,sessionDocument,CheckoutDocument} from './campaignInvoices';

const db=()=>admin.firestore(), now=()=>admin.firestore.FieldValue.serverTimestamp();
const fail=(msg:string)=>new functions.https.HttpsError('failed-precondition',msg);
const expiredCheckout=()=>new functions.https.HttpsError('failed-precondition','Checkout abgelaufen. Warenkorb erneut öffnen.',{reason:'checkout_expired'});
function reviewedCart(cart:Cart){
  if(cart.reason!=='music_review')return fail('Diese Zahlung wird geprüft.');
  const status=cart.refundStatus??'pending';
  return new functions.https.HttpsError('failed-precondition',status==='succeeded'?'Die Zahlung wurde vollständig erstattet.':
    ['pending','requires_action'].includes(status)?'Die Erstattung deiner Zahlung wird bearbeitet.':'Die Erstattung wird vom Kundenservice geprüft.',
    {reason:'music_refund',status});
}
const cartRef=(id:string)=>db().collection('campaignMediaOrders').doc(id);
const userRef=(uid:string)=>db().collection('users').doc(uid);
const usesRetiredCurrency=(cart:Cart)=>!currentMediaCurrency(cart.currency)||cart.lines.some(l=>!currentMediaCurrency(l.currency));
const mailHash=(email:string)=>mediaKey(['checkout-email',email.trim().toLowerCase()]);
const validKey=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
type Method='stripe'|'credits';
type BundleLine={id:string;title:string;revision:number;index:number;inputIndex:number};
type Line=Omit<MediaOffer,'avatar'>&{bundle?:BundleLine;inputIndex?:number;position?:number;issuer?:string;campaignSource?:string;externalOriginal?:true;stage:string;generation:string;unit:number;
  musicLicense?:MusicLicenseTerms;consent:ReturnType<typeof digitalConsent>|null};
type Cart={lines:Line[];minimumFeeCents?:number;musicRightsChecked?:true;connectSettlementVersion?:1;commissionBps?:number;uid:string|null;campaign:string|null;returnBase?:string;method:Method;signature:string;base:string;expires:number;total:number;currency:string;
  licenseCountry?:string;challengeDirectCart?:true;stripeAccount?:string;directFees?:DirectFeeReservation;taxLines?:TaxLineBinding[];basketId?:string;creditCartFeePolicy?:'basket-ceil-v2';
  platformPrice?:CartPriceQuote;sellerMusicQuotes?:Record<string,MusicLicenseQuote>;sellerCreditFeePolicy?:true;usdValuation?:ReferenceRate;revokedFileIndexes?:number[];contractSnapshot?:ReturnType<typeof purchaseContract>;
  state:'open'|'paid'|'expired'|'review';session?:string;intent?:string;emailKey?:string;paidAt?:number;claimedBy?:string;claimedIndexes?:number[];
  processingCents?:number;sellerInvoices?:{id:string;seller:string}[];reason?:string;refundStatus?:string;musicRefundFilesReleased?:boolean};

// A bundle carries its price once. Keep the saved cart's original rounding
// policy, then compare the final proceeds once per seller across all slots.
function creditPlan(cart:Cart,sellers:Map<string,FirebaseFirestore.DocumentSnapshot>){
  const legacy=cart.total&&cart.creditCartFeePolicy?
    allocateCreditCartFees(cart.lines.flatMap((line,i)=>line.unit?[{id:String(i),amountMinor:line.unit}]:[])):null;
  const current=cart.sellerCreditFeePolicy?sellerCartFees(cart.lines.filter(line=>line.unit).map(line=>({
    id:line.stage+(line.position??''),sellerId:line.sellerId,gross:line.unit,royaltyMicros:0}))):undefined;
  const net=new Map<string,number>();
  const charges=cart.lines.map((line,i)=>{
    if(!line.unit)return {};
    const sellerCartFee=current?.get(line.stage+(line.position??''));
    const fee=sellerCartFee??legacy?.get(String(i))??roundedSaleFees(line.unit,0,cart.minimumFeeCents??0,mediaCommissionBps);
    net.set(line.sellerId,(net.get(line.sellerId)??0)+creditSaleProceeds(line.unit,fee));
    return sellerCartFee?{sellerCartFee}:{creditFee:fee};
  });
  for(const [id,amount] of net){
    const profile=sellers.get(id)?.data();
    if(!profile||!creditSaleCovered(profile,amount))return null;
  }
  return charges;
}

async function receiptFor(tx:FirebaseFirestore.Transaction,uid:string,item:Line){
  return scopedReceipt(tx,userRef(uid).collection('purchased_media'),item.key,item.documentId,item.sourceCreated,[],item.sourceCreatedAt);
}
async function purchaseFor(tx:FirebaseFirestore.Transaction,uid:string,offer:MediaOffer,receipt:FirebaseFirestore.DocumentSnapshot){
  if(receipt.exists)return receipt;
  const legacy=await tx.get(userRef(uid).collection('purchased_media').doc(offer.mediaId));
  return await legacyOwnership(tx,legacy,offer,true)?legacy:receipt;
}
async function recentPurchase(tx:FirebaseFirestore.Transaction,uid:string,line:Line,receipt:FirebaseFirestore.DocumentSnapshot){
  const version=sourceVersion(line);
  const recent=await tx.get(userRef(uid).collection('recentCampaignPurchases').doc(version));
  const purchase=receipt.get('purchasedAt');
  const time=Math.max(Number(recent.get('paidAt'))||0,typeof purchase==='number'?purchase:purchase?.toMillis?.()||0);
  // A delayed charge may only just have granted a new copy. Keep the actual
  // payment date for display and check the commit time for the retry window.
  if(Math.max(time,recent.updateTime?.toMillis()??0)<=Date.now()-300000)return;
  // A second sale can have the same timestamp. The marker revision also changes
  // when another copy is granted without replacing the canonical receipt.
  const prior=mediaKey([uid,version,String(time),receipt.id,receipt.get('transactionId')??'',
    String(recent.updateTime?.seconds),String(recent.updateTime?.nanoseconds)]);
  return {version,paidAt:time,prior};
}
type RecentPurchase=Awaited<ReturnType<typeof recentPurchase>>;
function requireConfirmed(items:Line[],recent:Map<string,RecentPurchase>,scope:string,currency:string,confirmed:string[]){
  // Read each prior purchase once but confirm every billable placement.
  const lines=items.flatMap(item=>{
    const previous=recent.get(item.key);
    if(!previous)return [];
    const {prior,version,paidAt}=previous,position=item.position??null,unit=item.unit;
    const confirmation=mediaKey([scope,prior,String(position),String(unit),currency]);
    return confirmed.includes(confirmation)?[]:[{name:item.mediaName,position,version,unit,currency,paidAt,confirmation}];
  });
  if(lines.length)throw new functions.https.HttpsError('already-exists','Vor weniger als fünf Minuten gekauft.',
    {reason:'recent_purchase',name:lines[0].name,lines});
}
function checkoutBase(){
  return (process.env.APP_URL||'https://'+activeProjectId()+'.web.app').replace(/\/$/,'');
}
// An unpaid checkout from before rights classification can keep its old price only
// if the same staged files are distributable without adding license/tax terms.
async function mayResumeUnlicensedCart(tx:FirebaseFirestore.Transaction,cart:Cart){
  for(const line of cart.lines){
    try{
      const offer=await readMediaOffer(tx,line,'historical');
      if(sourceVersion(offer)!==sourceVersion(line)||!await permitsMusicSample(offer,line.generation))return false;
    }catch(error){
      if(['not-found','failed-precondition','invalid-argument'].includes((error as {code:string}).code))return false;
      throw error;
    }
  }
  return true;
}
type BasketControl={id:string;price?:CartPriceQuote;quoteOnly?:boolean;snapshot?:string};
function basketQuote(cart:Cart){
  const paid=cart.lines.filter(line=>line.unit>0);
  const snapshot=mediaKey([cart.signature,cart.currency,cart.stripeAccount??cart.platformPrice?.quoteId??'',...cart.lines.map(l=>JSON.stringify([
    l.key,sourceVersion(l),l.sellerId,l.unit,l.currency,l.generation,l.musicRights?.receiptId,l.musicLicense?.contractRevision,
    l.bundle?.id,l.bundle?.revision,l.consent?.seller.revision,l.issuer,l.mediaName]))]);
  return {snapshot,sellerId:paid[0].sellerId,account:cart.stripeAccount!,currency:cart.currency,total:cart.total,
    files:cart.lines.map(l=>l.key),lines:cart.lines.flatMap((l,i)=>l.unit?[{id:String(i),amountMinor:l.unit}]:[])};
}
export async function startCampaignCart(uid:string|undefined,data:any,client:()=>Stripe=getMediaStripe,ip='local',origin?:string,control?:BasketControl,orderEmail?:string){
  const bundleCheckout=data?.action==='startAvatarBundle',guestCheckout=data?.action==='startAvatarGuest';
  const signedCart=data?.action==='startAvatarCart';
  const avatarCheckout=bundleCheckout||guestCheckout||signedCart;
  if(signedCart&&(!uid||data.campaignId))throw fail('Für diesen Warenkorb bitte anmelden.');
  if(guestCheckout&&(uid||data.method!=='stripe'||data.campaignId))throw fail('Gastzahlung nur für öffentliche Avatar-Angebote möglich.');
  if(bundleCheckout){
    if(data.campaignId||!validMediaId(data.bundleId))throw fail('Ungültiges Bundle.');
    data={...data,items:[{avatarId:data.avatarId,bundleId:data.bundleId,revision:data.revision,amount:data.amount,
      currency:data.currency,expectedCredits:data.expectedCredits,sellerRevision:data.sellerRevision,deliveryConsent:data.deliveryConsent}]};
  }
  if(!/^[\da-f-]{36}$/.test(data?.requestId)||!Array.isArray(data.items)||!data.items.length||data.items.length>(signedCart?40:4)||
      signedCart&&data.items.filter((item:any)=>item?.bundleId).length>4||
      !['stripe','credits'].includes(data.method))throw fail('Ungültiger Warenkorb.');
  const method:Method=data.method;
  if(method==='credits'&&!uid)throw new functions.https.HttpsError('unauthenticated','Für Credits bitte anmelden.');
  const campaign=avatarCheckout?null:campaignRef(data.campaignId);
  const ref=cartRef(mediaKey(['cart',uid||'guest',data.requestId]));
  const positioned=data.items.some((i:any)=>i?.position!==undefined);
  if(avatarCheckout&&(positioned||data.items.some((i:any)=>!i||(i.campaignId&&(i.bundleId||!validMediaId(i.campaignId)))||
      (i.bundleId!=null?!validMediaId(i.bundleId)||!validMediaId(i.avatarId):!signedCart&&!i.campaignId&&(!i.playlistId||!i.itemId)))))throw fail('Veröffentlichter Titel fehlt.');
  if(!avatarCheckout&&data.items.some((i:any)=>i?.bundleId!=null))throw fail('Bundles sind nur im Avatar-Angebot erhältlich.');
  if(data.items.some((i:any)=>!i||typeof i!=='object'||(positioned&&
    (!Number.isInteger(i.position)||i.position<1||i.position>4||!validKey(i.version)))))throw fail('Ungültige Platzzuordnung.');
  if(positioned&&new Set(data.items.map((i:any)=>i.position)).size!==data.items.length)throw fail('Platz mehrfach ausgewählt.');
  const inputs=[...data.items].sort((a,b)=>positioned?a.position-b.position:String(a.bundleId??a.documentId).localeCompare(String(b.bundleId??b.documentId)));
  // Keep the original signature for clients resuming an existing checkout without positions.
  const signature=mediaKey([campaign?.id??'avatar-guest',method,...inputs.map(i=>i.bundleId?JSON.stringify(['bundle',i.avatarId,i.bundleId,i.revision,i.amount,i.currency,i.expectedCredits,i.sellerRevision,i.deliveryConsent]):JSON.stringify([i.avatarId,i.documentId,i.mediaType,i.mediaId,
    i.amount,i.currency,i.expectedCredits,i.sellerRevision,i.deliveryConsent,...(positioned?[i.position,i.version]:[]),...(avatarCheckout?[i.playlistId,i.itemId]:[]),...(i.campaignId?[i.campaignId]:[]),...(i.timelineVersion?[i.timelineVersion]:[])]))]);
  // Stripe allocates a fresh child ID during each preview. Bind consent to
  // the stable parent attempt, including the displayed conversion, instead.
  const repeatScope=mediaKey([control?.id??ref.id,signature,control?.price?.quoteId??'']);
  const confirmed=campaign?data.repeatConfirmations??[]:[];
  if(!Array.isArray(confirmed)||confirmed.length>inputs.length||!confirmed.every(validKey))throw fail('Ungültige Kaufbestätigung.');
  const cart=await withCartCheck(client,()=>db().runTransaction(async tx=>{
    if(uid && !control?.quoteOnly && await accountDeletionPending(tx,uid))throw fail('Konto nicht verfügbar.');
    const stored=await tx.get(ref),old=stored.data() as Cart|undefined;
    if(old){
      if(old.basketId!==control?.id||old.signature!==signature||old.campaign!==(campaign?.id??null)||old.uid!==(uid||null)||
        (method==='stripe'&&old.currency==='eur'&&(data.expectedTotal!==undefined||old.processingCents)&&data.expectedTotal!==old.total))
        throw fail('Warenkorb wurde geändert.');
      if(old.state==='expired'&&old.reason==='credit_sale_unavailable')throw creditSaleUnavailable();
      if(old.state==='expired'||old.state==='open'&&old.method==='credits'&&Date.now()/1000>=old.expires)throw expiredCheckout();
      if(old.state==='review')throw reviewedCart(old);
      if(old.state==='open'&&Date.now()/1000>=old.expires&&!old.session)throw new PendingCart(stored);
      return old;
    }
    if(control&&!control.quoteOnly){
      const basket=await tx.get(db().collection('mediaCheckoutBaskets').doc(control.id));
      if(!basket.exists||basket.get('expiredGroup')===ref.id)throw expiredCheckout();
    }
    // Historical basket children retain their original direct-charge scope.
    // Older single-currency clients can still start a new platform checkout.
    const newPlatform=method==='stripe'&&(!control||!!control.price);
    const limitRef=db().collection('campaignCheckoutThrottle').doc(mediaKey(['cart',uid||ip]));
    const limit=control?undefined:await tx.get(limitRef);
    const hour=Math.floor(Date.now()/3600000),count=limit?.get('hour')===hour?limit.get('count'):0;
    if(count>=30)throw new functions.https.HttpsError('resource-exhausted','Bitte später erneut versuchen.');
    const expiresTomorrow=Date.now()+86400000;
    let deadline=campaign?Math.min(expiresTomorrow,(await tx.get(campaign)).data()?.end||0):expiresTomorrow;
    const lines:Line[]=[],keys=new Set<string>(),recent=new Map<string,RecentPurchase>();
    const sellerProfiles=new Map<string,FirebaseFirestore.DocumentSnapshot>();
    const expanded:{offer:MediaOffer;input:any;inputIndex:number;bundle?:BundleLine}[]=[],bundles=new Set<string>(),bundleFiles=new Set<string>();
    for(const [inputIndex,input] of inputs.entries()){
      if(input.bundleId){
        const bundle=await readAvatarBundle(tx,await tx.get(db().collection('avatars').doc(input.avatarId).collection('bundles').doc(input.bundleId)));
        if(bundle.revision!==input.revision)throw fail('Das Bundle wurde geändert.');
        const key=JSON.stringify([bundle.avatarId,bundle.bundleId]);
        if(bundles.has(key))throw fail('Bundle mehrfach ausgewählt.');
        bundles.add(key);
        if(uid&&await ownsBundle(tx,await tx.get(bundleReceipt(uid,bundle.avatarId,bundle.bundleId,bundle.revision))))
          throw new functions.https.HttpsError('already-exists','Dieses Bundle gehört dir bereits.');
        checkMediaQuote(bundle.price,input.amount,input.currency);
        if(method==='credits')checkedCreditPrice(bundle.price,input.expectedCredits);
        for(const [index,file] of bundle.files.entries()){
          if(bundleFiles.has(file.key))throw fail('Diese Bundles enthalten dieselbe Datei.');
          bundleFiles.add(file.key);
          const member={id:bundle.bundleId,title:bundle.title,revision:bundle.revision,index,inputIndex};
          const price=index===0?bundle.price:{price:0,cents:0,credits:0,currency:bundle.price.currency};
          expanded.push({offer:{...file,...price},input,inputIndex,bundle:member});
        }
      }else{
        const offer=await readMediaOffer(tx,input);
        requireSingleOffer(offer);
        expanded.push({offer,input,inputIndex});
      }
    }
    if(expanded.length>maxBundleFiles)throw fail('Ein Warenkorb kann höchstens '+maxBundleFiles+' Dateien enthalten.');
    // At fulfillment every file can create a receipt, moment and recent-purchase marker.
    // Each sale can also create the invoice, seller/charge/campaign entries and license booking.
    if(signedCart&&3*expanded.length+7*inputs.length+bundles.size+8>500)
      throw fail('Für diese Anzahl an Dateien und Angeboten bitte den Warenkorb aufteilen.');
    for(const {offer,input,inputIndex,bundle} of expanded){
      if(positioned?input.version!==sourceVersion(offer):!bundle&&(keys.has(offer.key)||bundleFiles.has(offer.key)))throw fail('Medium geändert oder mehrfach ausgewählt.');
      if(campaign){
        if(!await campaignAccess(tx,campaign.id,offer,undefined,input.position))throw fail('Angebot an diesem Platz nicht verfügbar.');
      }else if(avatarCheckout&&input.campaignId){
        if(input.timelineVersion && input.timelineVersion!==sourceVersion(offer))throw fail('Angebot geändert.');
        if(!await campaignAccess(tx,input.campaignId,offer))throw fail('Kampagnenangebot nicht verfügbar.');
        deadline=Math.min(deadline,(await tx.get(campaignRef(input.campaignId))).get('end')??expiresTomorrow);
      }else if(!bundle&&!(await publishedItems(tx,signedCart?uid!:null,offer.avatar,input,offer)).length){
        throw fail('Dieses Angebot ist im öffentlichen Avatar-Profil nicht mehr verfügbar.');
      }
      keys.add(offer.key);
      if(!bundle)checkMediaQuote(offer,input.amount,input.currency);
      if(uid&&offer.sellerId===uid&&offer.cents)throw fail('Keine Eigenkäufe.');
      if(!sellerProfiles.has(offer.sellerId))sellerProfiles.set(offer.sellerId,await tx.get(userRef(offer.sellerId)));
      const profile=sellerProfiles.get(offer.sellerId)!.data();
      if(offer.cents)requireReadySeller(profile,offer);
      const consent=offer.cents?digitalConsent(input,quotedSeller(profile,input.sellerRevision)):null;
      const licensedSingle=!bundle&&offer.currency==='eur'&&(needsMusicTariff(offer.musicRights?.kind)||!!directSaleTerritories(offer.musicRights));
      const minimum=newPlatform||(campaign||input.campaignId)&&offer.currency==='eur'?1:licensedSingle?50:200;
      const unit=method==='credits'?checkedCreditPrice(offer,bundle&&bundle.index>0?0:input.expectedCredits):offer.cents?stripeUnitAmount(offer,minimum):0;
      const original=creditSourcePath(offer);
      const externalOriginal=!original&&signedCart&&!bundle&&(!unit||method==='stripe'&&!newPlatform)&&/^https?:\/\//i.test(offer.mediaUrl);
      if(!original&&!externalOriginal)throw fail(unit?missingPaidOriginal:'Die Datei steht für einen geschützten Download nicht bereit.');
      const existing=lines.find(l=>l.key===offer.key);
      const generation=existing?.generation??(original?String((await creditSourceMetadata(original)).generation):'');
      const musicLicense=await quoteMusicLicense(tx,[offer],{buyerId:uid??null,grossCents:unit,currency:offer.currency,
        method,bundle:!!bundle,sellerAccount:profile?.stripeConnectAccountId,generation});
      const {avatar,...rest}=offer;
      const price=control?.price?.items[data.items.indexOf(input)];
      if(price&&(!bundle||!bundle.index)&&(price.amountMinor!==unit||price.currency!==offer.currency||musicLicense&&control?.price?.chargeCurrency!=='eur'))throw fail('Der bestätigte Produktpreis hat sich geändert.');
      const line={...rest,...(bundle&&{bundle}),...(method==='credits'&&{inputIndex}),...(musicLicense&&{musicLicense}),...(positioned&&{position:input.position}),
        ...(avatarCheckout&&input.campaignId&&{campaignSource:input.campaignId}),
        ...(method==='stripe'&&unit>0&&{issuer:newPlatform?connectDestination(profile?.stripeConnectAccountId):sellerCheckoutAccount(profile)}),
        ...(externalOriginal&&{externalOriginal:true as const}),stage:mediaKey([ref.id,offer.key]),generation,unit:price&&unit?price.chargeMinor:unit,consent};
      if(uid&&!existing){
        if(!bundle){
          const purchase=await purchaseFor(tx,uid,offer,await receiptFor(tx,uid,line));
          if(signedCart&&purchase.exists)throw new functions.https.HttpsError('already-exists','Dieses Medium gehört dir bereits.');
          if(campaign||data.confirmRepeat!==true)recent.set(line.key,await recentPurchase(tx,uid,line,purchase));
        }
        if(await currentOrder(tx,uid,offer))throw fail('Für dieses Medium ist bereits ein Checkout offen.');
      }
      lines.push(line);
    }
    const currency=method==='credits'?'eur':(control?.price?.chargeCurrency||lines.find(l=>l.unit)?.currency||lines[0].currency);
    requireConfirmed(lines,recent,repeatScope,method==='credits'?'credits':currency,confirmed);
    if(method==='stripe'&&!control?.price&&lines.some(l=>l.unit&&l.currency!==currency))throw fail('Für eine Kartenzahlung müssen die Medien dieselbe Währung haben.');
    const subtotal=lines.reduce((sum,l)=>sum+l.unit,0),expires=Math.floor(deadline/1000);
    if(method==='stripe'&&currency==='eur'&&subtotal<50)throw fail('Kartenzahlung ist ab 0,50 € Warenwert möglich.');
    const total=subtotal;
    if((avatarCheckout || (method==='stripe' && currency==='eur')) && data.expectedTotal!==total)throw fail('Der Gesamtpreis hat sich geändert. Bitte die Kasse neu laden.');
    if(!Number.isSafeInteger(total)||method==='stripe'&&(!total||expires<=Date.now()/1000+1810))throw fail('Kartenzahlung für diese Auswahl nicht verfügbar.');
    const sellers=new Set(lines.filter(line=>line.unit>0).map(line=>line.sellerId));
    if(method==='stripe'&&!newPlatform&&sellers.size!==1)throw new functions.https.HttpsError('failed-precondition','Bitte jeden Verkäufer getrennt bezahlen.',{reason:'multiple_sellers'});
    const seller=[...sellers][0],account=method==='stripe'&&!newPlatform?sellerCheckoutAccount(sellerProfiles.get(seller)?.data()):undefined;
    const price=control?.price??(newPlatform?await makeCartPriceQuote(inputs.map(i=>({amount:i.amount,currency:mediaCurrency(i.currency)})),ref.id,currency):undefined);
    // Stripe may settle even a EUR charge in the platform's USD balance. Freeze
    // the contractual EUR-minimum conversion before authorization in either case.
    const usdValuation=price?await mediaReferenceRate('usd'):undefined;
    if(newPlatform)checkSellerFeeCoverage(lines.map(l=>({sellerId:l.sellerId,gross:l.unit,royaltyMicros:l.musicLicense?.minimumMicros??0})),
      price?.chargeCurrency==='usd'&&usdValuation?usdValuation.unitsPerEuroMicros/1000000:1);
    const challengeDirectCart=!!account&&lines.some(l=>l.musicLicense?.schema==='society-download-v1'||directSaleTerritories(l.musicRights));
    const result:Cart={musicRightsChecked:true,...(challengeDirectCart&&{challengeDirectCart:true}),minimumFeeCents:mediaMinimumFeeCents,...(account&&{stripeAccount:account,commissionBps:mediaCommissionBps}),
      ...(control&&{basketId:control.id}),...(price&&{platformPrice:price,connectSettlementVersion:1,commissionBps:mediaCommissionBps}),
      ...(usdValuation&&{usdValuation}),
      ...(method==='credits'&&{sellerCreditFeePolicy:true}),uid:uid||null,method,campaign:campaign?.id??null,signature,lines,total,currency,base:checkoutBase(),
      ...((avatarCheckout||control)&&{returnBase:appOrigin(data.origin,origin)}),expires,state:'open'};
    if(control?.quoteOnly)return result;
    if(method==='credits'&&!creditPlan(result,sellerProfiles))throw creditSaleUnavailable();
    if(control&&basketQuote(result).snapshot!==control.snapshot)throw fail('Das Angebot hat sich seit dem Warenkorbstart geändert.');
    if(account)result.directFees=await reserveDirectFees(tx,{orderKey:ref.id,sellerId:seller,account,currency,
      ...(control&&{basket:{id:control.id,group:ref.id}}),
      lines:lines.flatMap((line,i)=>line.unit?[{id:String(i),amountMinor:line.unit,...(line.musicLicense&&{musicLicense:line.musicLicense})}]:[])});
    tx.create(ref,{...result,...(total>0&&{contractSnapshot:purchaseContract(uid?orderEmail:undefined)}),
      ...(method==='stripe'&&total>0&&{sellerDestinations:[...new Set(lines.flatMap(l=>l.unit&&l.issuer?[l.issuer]:[]))]}),createdAt:now()});
    if(uid&&method==='stripe')for(const key of keys){
      tx.set(db().collection('campaignBuyerReservations').doc(mediaKey([uid,key])),{order:ref.id,expires});
    }
    if(!control)tx.set(limitRef,{count:count+1,hour},{merge:true});
    return result;
  }));
  if(control?.quoteOnly)return {order:ref.id,preview:basketQuote(cart)};
  const purchasePage=(cart.returnBase||cart.base)+'/promotion.html?order='+ref.id;
  if(cart.state==='paid')return {ok:true,order:ref.id,...(avatarCheckout&&{purchasePage}),...(cart.method==='stripe'&&{quotedTotal:cart.total})};
  const retired=usesRetiredCurrency(cart);
  if(retired&&method==='credits')mediaCurrency(cart.lines.find(l=>!currentMediaCurrency(l.currency))?.currency??cart.currency);
  const account=cart.stripeAccount,scope=checkoutScope(account);
  if(!!cart.directFees!==!!account)throw Error('Incomplete direct charge reservation');
  let stripeSession:Stripe.Checkout.Session|null=method==='stripe'&&cart.session?await client().checkout.sessions.retrieve(cart.session,{},scope):null;
  const oldPlatform=method==='stripe'&&!cart.directFees&&!account&&!cart.platformPrice;
  if((oldPlatform||retired)&&!stripeSession){
    // A previous process may have created the session before saving Stripe's response.
    for await(const candidate of client().checkout.sessions.list({created:{gte:cart.expires-86405,lte:cart.expires},limit:100},scope)){
      if(candidate.metadata?.type==='campaign_cart'&&candidate.metadata.orderKey===ref.id){stripeSession=candidate;break;}
    }
  }
  if(method==='stripe'&&(!stripeSession||stripeSession.status==='open')&&(oldPlatform||retired||
    !cart.musicRightsChecked&&!await db().runTransaction(tx=>mayResumeUnlicensedCart(tx,cart)))){
    if(stripeSession){
      const stripe=client();
      let closing:Stripe.Checkout.Session;
      try {closing=await stripe.checkout.sessions.expire(stripeSession.id,{},scope);}
      catch(error){
        closing=await stripe.checkout.sessions.retrieve(stripeSession.id,{},scope);
        if(closing.status==='open')throw error;
      }
      await settleCampaignCart(closing,stripe,false,account);
      if(closing.payment_status==='paid'){
        const saved=(await ref.get()).data() as Cart;
        if(saved.state!=='paid')throw reviewedCart(saved);
        return {ok:true,order:ref.id,quotedTotal:cart.total,...(avatarCheckout&&{purchasePage})};
      }
    }else{
      await db().runTransaction(async tx=>{
        const current=await tx.get(ref);
        if(current.get('state')==='open'&&!current.get('session')){
          if(current.get('directFees'))await releaseDirectFees(tx,ref.id);
          tx.update(ref,{state:'expired'});
        }
      });
    }
    throw expiredCheckout();
  }
  if(!cart.session){
    const files=[...new Map(cart.lines.filter(l=>!l.externalOriginal).map(l=>[l.stage,l])).values()];
    for(let i=0;i<files.length;i+=8){
      await Promise.all(files.slice(i,i+8).map(async line=>{
        const original=creditSourcePath(line)!;
        await stageCheckoutOriginal(line,line.stage,await creditSourceMetadata(original,line.generation));
      }));
    }
  }
  if(method==='credits'){
    const declined=await withCartCheck(client,()=>db().runTransaction(async tx=>{
      const state=(await tx.get(ref)).data() as Cart, buyer=await tx.get(userRef(uid!));
      if(state.state==='paid')return null;
      const staged=()=>[...new Set(state.lines.filter(l=>!l.externalOriginal).map(l=>l.stage))];
      if(state.state==='expired'&&state.reason==='credit_sale_unavailable')return staged();
      if(!buyer.exists||state.state!=='open'||Date.now()/1000>=state.expires||await accountDeletionPending(tx,uid!))throw fail('Konto oder Angebot nicht verfügbar.');
      const verifiedBundles=new Map<number,Awaited<ReturnType<typeof readAvatarBundle>>>();
      const recent=new Map<string,RecentPurchase>(),reads=new Map<string,ReturnType<typeof receiptFor>>();
      const receipts=await Promise.all(state.lines.map(line=>{
        if(!reads.has(line.key))reads.set(line.key,receiptFor(tx,uid!,line));
        return reads.get(line.key)!;
      }));
      for(const [i,line] of state.lines.entries()){
        if(line.bundle){
          const member=line.bundle,input=inputs[member.inputIndex];
          let current=verifiedBundles.get(member.inputIndex);
          if(!current){
            current=await readAvatarBundle(tx,await tx.get(db().collection('avatars').doc(line.avatarId).collection('bundles').doc(member.id)),undefined,'reserved');
            if(await ownsBundle(tx,await tx.get(bundleReceipt(uid!,line.avatarId,member.id,member.revision))))throw fail('Dieses Bundle gehört dir bereits.');
            if(current.revision!==member.revision)throw fail('Das Bundle wurde geändert.');
            checkMediaQuote(current.price,input.amount,input.currency);checkedCreditPrice(current.price,input.expectedCredits);
            if(current.price.cents){
              const profile=(await tx.get(userRef(current.sellerId))).data();
              requireReadySeller(profile,{saleRights:true});quotedSeller(profile,input.sellerRevision);
            }
            verifiedBundles.set(member.inputIndex,current);
          }
          const file=current.files[member.index];
          if(!file||sourceVersion(file)!==sourceVersion(line)||await currentOrder(tx,uid!,file))throw fail('Das Bundle wurde geändert.');
          await quoteMusicLicense(tx,[file],{buyerId:uid!,grossCents:line.unit,currency:'eur',method,bundle:true});
          continue;
        }
        // The signed order above reserved this version before staging.
        // Recheck price, publication and rights even if Premium has since ended.
        const offer=await readMediaOffer(tx,line,'reserved'),input=inputs[line.inputIndex??i];
        requireSingleOffer(offer);
        await quoteMusicLicense(tx,[offer],{buyerId:uid!,grossCents:line.unit,currency:'eur',method,bundle:false});
        const accessible=state.campaign||line.campaignSource?await campaignAccess(tx,state.campaign||line.campaignSource,offer,undefined,line.position):
          (await publishedItems(tx,uid!,offer.avatar,input,offer,undefined,'reserved')).length>0;
        if(sourceVersion(offer)!==sourceVersion(line)||!accessible)throw fail('Angebot geändert.');
        checkMediaQuote(offer,line.cents,line.currency);checkedCreditPrice(offer,line.unit);
        if(offer.sellerId!==line.sellerId||await currentOrder(tx,uid!,offer))throw fail('Angebot geändert.');
        const seller=await tx.get(userRef(line.sellerId));
        if(line.unit){requireReadySeller(seller.data(),offer);quotedSeller(seller.data(),input.sellerRevision);}
        if(signedCart&&receipts[i].exists)throw new functions.https.HttpsError('already-exists','Dieses Medium gehört dir bereits.');
        if(recent.has(line.key))continue;
        const purchase=campaign?await purchaseFor(tx,uid!,offer,receipts[i]):receipts[i];
        if(campaign||data.confirmRepeat!==true)recent.set(line.key,await recentPurchase(tx,uid!,line,purchase));
      }
      requireConfirmed(state.lines,recent,repeatScope,'credits',confirmed);
      const profiles=await tx.getAll(...[...new Set(state.lines.map(l=>l.sellerId))].map(userRef));
      const sellers=new Map(profiles.map(profile=>[profile.id,profile]));
      const balances=new Map<string,FirebaseFirestore.DocumentData>();
      // Re-read and settle against today's balances even for older checkouts.
      // Refusing one seller blocks the whole basket before any buyer debit,
      // grant, seller ledger write, confirmation or invoice can be committed.
      const charges=creditPlan(state,sellers);
      if(!charges){
        const keys=staged();
        tx.update(ref,{state:'expired',reason:'credit_sale_unavailable'});
        queueDeclinedCartCleanup(tx,ref,keys);
        return keys;
      }
      if(state.total)tx.update(buyer.ref,debitWallet(buyer.data()!,state.total));
      for(const [i,line] of state.lines.entries()){
        const sale=ref.id+'_'+i, seller=sellers.get(line.sellerId)!;
        if(line.unit)bookMediaSale(tx,seller,{id:sale,buyerId:uid!,avatarId:line.avatarId,mediaId:line.bundle?.id??line.mediaId,
          mediaName:line.bundle?.title??line.mediaName,position:line.position,gross:line.unit,minimumFeeCents:state.minimumFeeCents??0,stripeFee:0,method,
          ...charges[i]},balances);
        grant(tx,ref,state,uid!,i,receipts[i],buyer.data());
        if(line.unit)recordSale(tx,state,line,sale,line.unit,'eur');
      }
      const paidAt=Date.now();
      queueCartConfirmation(tx,ref,state,paidAt);
      tx.update(ref,{state:'paid',claimedBy:uid,paidAt});
      return null;
    }));
    if(declined){
      await Promise.allSettled(declined.map(releaseCheckoutFiles));
      throw creditSaleUnavailable();
    }
    return {ok:true,order:ref.id,...(avatarCheckout&&{purchasePage})};
  }
  const stripe=client(),base=cart.returnBase||cart.base;
  const landing=base+'/promotion.html?'+(cart.basketId?'basket='+cart.basketId+'&':cart.campaign?'campaign='+encodeURIComponent(cart.campaign)+'&':'');
  if(account&&!stripeSession)await assertSellerCanCharge(stripe,account,cart.directFees!.sellerId);
  if(cart.platformPrice&&!stripeSession){
    const recipients=new Map(cart.lines.filter(l=>l.unit).map(l=>[l.sellerId,l.issuer!]));
    await Promise.all([...recipients].map(([seller,id])=>assertTransferRecipient(stripe,id,seller)));
  }
  const music=cart.lines.find(l=>l.musicLicense)?.musicLicense;
  // Free files from another seller are delivered by Hauau. They do not appear on the paid seller's Stripe invoice.
  const checkoutLines=cart.lines.flatMap((line,index)=>(!line.bundle||line.bundle.index===0)&&(!cart.basketId||line.unit>0)?[{line,index}]:[]);
  const separateTaxes=!!account&&!!music&&checkoutLines.length>1;
  const session=stripeSession??await stripe.checkout.sessions.create({
    ...(cart.directFees?{invoice_creation:{enabled:true},adaptive_pricing:{enabled:false},
      ...(cart.directFees.applicationFeeAmount>0&&{payment_intent_data:{application_fee_amount:cart.directFees.applicationFeeAmount}})}:invoiceOptions(cart.lines,Boolean(cart.platformPrice&&music))),
    ...(cart.platformPrice?(music?{billing_address_collection:'required' as const}:{}):musicCheckoutOptions(music,account)),
    ...(cart.lines.some(l=>directSaleTerritories(l.musicRights))&&{billing_address_collection:'required' as const}),
    mode:'payment',payment_method_types:['card'],expires_at:cart.expires,
    ...(cart.challengeDirectCart&&{...mediaCardOptions,payment_intent_data:{...mediaCardOptions.payment_intent_data,
      application_fee_amount:cart.directFees!.applicationFeeAmount}}),
    ...(cart.platformPrice&&{...mediaCardOptions,payment_intent_data:{...mediaCardOptions.payment_intent_data,transfer_group:ref.id}}),
    line_items:[...checkoutLines.map(({line:l,index})=>({quantity:1,price_data:{...musicPriceOptions(music),currency:cart.currency,unit_amount:l.unit,
      product_data:{...musicProductOptions(l.musicLicense),...(separateTaxes&&{metadata:{hauau_order:ref.id,hauau_line:String(index)}}),
        name:l.bundle?.title??(l.position?'Platz '+l.position+' · '+l.mediaName:l.mediaName)}}})),
      ...(cart.processingCents?[{quantity:1,price_data:{currency:cart.currency,unit_amount:cart.processingCents,product_data:{name:processingDescription}}}]:[])],
    metadata:{type:'campaign_cart',orderKey:ref.id},
    success_url:landing+'order='+ref.id+'&checkout={CHECKOUT_SESSION_ID}',
    cancel_url:cart.basketId||cart.campaign?landing+'cancelled=true':base+'/#/feed/'+encodeURIComponent(cart.lines[0].avatarId)
  },{...scope,idempotencyKey:ref.id});
  if(session.currency!==cart.currency||session.amount_total!==cart.total||session.metadata?.orderKey!==ref.id)
    throw fail('Der Zahlungsbetrag stimmt nicht mit der Bestellung überein.');
  if(!cart.session){
    const taxLines=separateTaxes?await bindCartTaxLines(stripe,session.id,account!,ref.id,cart.lines,!!cart.basketId):undefined;
    await ref.firestore.runTransaction(async tx=>{
      const stored=await tx.get(ref);
      if(stored.get('state')==='expired')throw expiredCheckout();
      if(stored.get('state')==='review')throw reviewedCart(stored.data() as Cart);
      if(stored.get('session')&&stored.get('session')!==session.id)throw fail('Checkout-Zuordnung hat sich geändert.');
      if(stored.get('state')!=='open'&&session.payment_status!=='paid')throw fail('Diese Zahlung wird geprüft.');
      if(!stored.get('session'))tx.update(ref,{session:session.id,...(taxLines&&{taxLines})});
    });
  }
  if(session.payment_status==='paid'||(cart.platformPrice||cart.challengeDirectCart)&&session.status==='complete'){
    await settleCampaignCart(session,stripe,true,account);
    const saved=(await ref.get()).data() as Cart;
    if(saved.state==='expired')throw expiredCheckout();
    if(saved.state!=='paid')throw reviewedCart(saved);
    return {ok:true,order:ref.id,quotedTotal:cart.total,...(avatarCheckout&&{purchasePage})};
  }
  if(session.status==='expired'&&session.payment_status==='unpaid'){
    await settleCampaignCart(session,stripe,false,account);
    throw expiredCheckout();
  }
  if(!session.url||session.status!=='open')throw fail('Diese Zahlung wird geprüft.');
  return {url:session.url,order:ref.id,session:session.id,quotedTotal:cart.total,...(avatarCheckout&&{purchasePage})};
}
function recordSale(tx:FirebaseFirestore.Transaction,cart:Cart,line:Line,id:string,cents:number,currency:string){
  const campaign=cart.campaign??line.campaignSource;
  if(!campaign)return;
  tx.create(campaignRef(campaign).collection('sales').doc(id),{item:line.key,...(line.position&&{position:line.position}),ownerId:line.sellerId,cents,currency,at:now()});
}
function grant(tx:FirebaseFirestore.Transaction,ref:FirebaseFirestore.DocumentReference,cart:Cart,uid:string,i:number,
    receipt:FirebaseFirestore.DocumentSnapshot,buyer?:FirebaseFirestore.DocumentData){
  const l=cart.lines[i],id=ref.id+'_'+i, u=userRef(uid),amount=cart.method==='credits'||cart.platformPrice?l.unit:l.cents;
  const gateway=l.externalOriginal?l.mediaUrl:cart.base+'/promotion.html?order='+ref.id+'&file='+i;
  const method=l.bundle&&l.bundle.index>0?'bundle':l.unit?cart.method:'free', date=cart.paidAt??Date.now();
  const fields={explicitContent:l.explicitContent===true,mediaId:l.mediaId,mediaType:l.mediaType,avatarId:l.avatarId,documentId:l.documentId,mediaName:l.mediaName,
    ...(l.position&&{position:l.position}),...(l.bundle&&{bundleId:l.bundle.id,bundleTitle:l.bundle.title,bundleRevision:l.bundle.revision}),
    currency:cart.currency,amount,price:amount/100,sourceCreatedAt:l.sourceCreatedAt,...(l.consent&&{deliveryConsent:l.consent})};
  // The first purchase of a file populates its canonical receipt. Other copies
  // in this order get individual receipts, moments, invoices and download limits.
  const repeated=cart.lines.slice(0,i).some(other=>other.key===l.key);
  const receiptRef=receipt.exists||repeated?receipt.ref.parent.doc('cart_'+id):receipt.ref;
  if(!repeated)tx.set(u.collection('recentCampaignPurchases').doc(sourceVersion(l)),{paidAt:date});
  const transactionId=l.bundle?ref.id+'_'+(i-l.bundle.index):id;
  tx.create(receiptRef,{...fields,type:l.mediaType,purchasedAt:now(),paymentMethod:method,transactionId,momentId:id,
    cartOrder:ref.id,storedUrl:gateway,mediaUrl:gateway});
  tx.create(u.collection('moments').doc(id),{...fields,id,userId:uid,originalUrl:gateway,storedUrl:gateway,receiptId:receiptRef.id,...(l.bundle&&{transactionId}),
    originalFileName:l.mediaName,acquiredAt:date,downloadCount:0,maxDownloads:5,type:l.mediaType,sellerId:l.sellerId,paymentMethod:method,tags:l.tags});
  if(l.bundle&&l.bundle.index>0)return;
  const purchase=l.bundle?{...fields,mediaType:'bundle',mediaId:l.bundle.id,documentId:l.bundle.id,mediaName:l.bundle.title}:fields;
  if(l.bundle)tx.set(bundleReceipt(uid,l.avatarId,l.bundle.id,l.bundle.revision),{avatarId:l.avatarId,bundleId:l.bundle.id,revision:l.bundle.revision,order:ref.id,acquiredAt:date});
  const invoice=invoiceBasis(purchase,'D-'+id.slice(-24),date,uid,buyer);
  if(cart.contractSnapshot && (!cart.basketId||cart.platformPrice))invoice.confirmationId=confirmationId(ref);
  tx.create(u.collection('transactions').doc(id),{...purchase,userId:uid,sellerId:l.sellerId,receiptId:receiptRef.id,
    ...(cart.method==='credits'?{credits:l.unit,creditUnit:'cent',creditPayoutVersion:2}:{stripeSessionId:cart.session,paymentIntent:cart.intent,...(cart.stripeAccount&&{stripeAccount:cart.stripeAccount})}),
    type:method==='credits'?'credit_spent':'media_purchase',priceIncludesVat:true,status:'completed',createdAt:now(),invoiceBasis:invoice,invoiceNumber:invoice.invoiceNumber});
}
export async function updateCartMusicRefund(session:Stripe.Checkout.Session,stripe:Stripe,account?:string){
  const key=session.metadata?.orderKey;
  if(session.metadata?.type!=='campaign_cart'||!validKey(key)||session.payment_status!=='paid')return;
  const ref=cartRef(key),cart=(await ref.get()).data() as Cart|undefined;
  const intent=typeof session.payment_intent==='string'?session.payment_intent:session.payment_intent?.id;
  if(!cart||!matchesCheckoutScope(cart,account)||cart.state!=='review'||cart.reason!=='music_review'||
     !intent||intent!==cart.intent||session.id!==cart.session||session.amount_total!==cart.total||session.currency!==cart.currency)return;
  const release=async()=>{
    if(cart.musicRefundFilesReleased)return;
    await Promise.all([...new Set(cart.lines.filter(l=>!l.externalOriginal).map(l=>l.stage))].map(releaseCheckoutFiles));
    await ref.update({musicRefundFilesReleased:true});
  };
  if(cart.refundStatus==='succeeded'){await release();return;}
  let refund:Stripe.Refund;
  try {refund=await refundMusicCheckout(stripe,session.id,intent,cart.total,cart.currency,account);}
  catch(error){
    if((error as {code?:string}).code!=='music_refund_review')throw error;
    await ref.firestore.runTransaction(async tx=>{
      if((await tx.get(ref)).get('refundStatus')!=='succeeded')tx.update(ref,{refundStatus:'manual_review'});
    });return;
  }
  await ref.firestore.runTransaction(async tx=>{
    const stored=await tx.get(ref);
    if(stored.get('refundStatus')!=='succeeded'){
      if(account&&refund.status==='succeeded')await releaseDirectFees(tx,key);
      tx.update(ref,{refundStatus:refund.status??'pending',refundId:refund.id});
    }
  });
  if(refund.status==='succeeded')await release();
}

export async function settleCampaignCart(session:Stripe.Checkout.Session,stripe:Stripe,prepareInvoices=true,account?:string){
  const key=session.metadata?.orderKey;
  if(session.metadata?.type!=='campaign_cart'||!validKey(key))throw fail('Ungültige Bestellung.');
  const ref=cartRef(key);
  if(session.status==='expired'){
    if(session.payment_status!=='unpaid')throw fail('Diese Zahlung wird geprüft.');
    const lines=await db().runTransaction(async tx=>{
      const c=(await tx.get(ref)).data() as Cart;
      if(!c||!matchesCheckoutScope(c,account)||c.session&&c.session!==session.id||c.state!=='open'&&c.state!=='expired')return [];
      if((account||c.platformPrice)&&!c.session)throw Error('Awaiting session binding');
      if(c.directFees)await releaseDirectFees(tx,key);
      tx.update(ref,{state:'expired',session:session.id});return c.lines;
    });
    await Promise.all([...new Set(lines.filter(l=>!l.externalOriginal).map(l=>l.stage))].map(releaseCheckoutFiles));return;
  }
  const order=(await ref.get()).data() as Cart;
  if(!order||!matchesCheckoutScope(order,account)||(account||order.platformPrice)&&order.session&&order.session!==session.id)return;
  if((account||order.platformPrice)&&!order.session)throw Error('Awaiting session binding');
  if((order.platformPrice||order.challengeDirectCart)&&order.state==='expired'){
    if(session.payment_status!=='paid')return;
    const intent=typeof session.payment_intent==='string'?session.payment_intent:session.payment_intent?.id;
    if(!intent||session.amount_total!==order.total||session.currency!==order.currency)throw fail('Ungültige Zahlung für eine abgelaufene Bestellung.');
    await db().runTransaction(async tx=>{
      if((await tx.get(ref)).get('state')==='expired')tx.update(ref,{state:'review',reason:'music_review',intent,refundStatus:'pending'});
    });
    await updateCartMusicRefund(session,stripe,account);
    return;
  }
  // Capture may have committed the order before tax, invoices or refund work
  // failed. Redelivery contains the original, pre-capture session snapshot.
  if((order.platformPrice||order.challengeDirectCart)&&order.state!=='open'&&
      order.session===session.id&&session.status==='complete'&&session.payment_status!=='paid'){
    const paid=await stripe.checkout.sessions.retrieve(session.id,{},checkoutScope(account));
    if(paid.id!==session.id||paid.metadata?.orderKey!==key||paid.metadata.type!=='campaign_cart'||
        paid.payment_status!=='paid'||paid.currency!==order.currency||paid.amount_total!==order.total)
      throw Error('Awaiting matching paid cart for completion');
    session=paid;
  }
  let sellerMusicQuotes=order.sellerMusicQuotes;
  let buyerId=order.uid,checkedBuyer=false;
  async function resolveBuyer(){
    if(buyerId||checkedBuyer||!session.customer_details?.email)return;
    try{
      const user=await admin.auth().getUserByEmail(session.customer_details.email);
      if(user.emailVerified&&!user.disabled)buyerId=user.uid;
    }catch(error){if((error as {code?:string}).code!=='auth/user-not-found')throw error;}
    checkedBuyer=true;
  }
  if((order.platformPrice||order.challengeDirectCart)&&order.state==='open'){
    let declinedReason='card_authorization_declined';
    const outcome=await authenticateMediaCheckout(stripe,session,{orderKey:key,amount:order.total,currency:order.currency,account},async (at,awaitingCapture)=>{
      await resolveBuyer();
      if(awaitingCapture&&order.platformPrice){
        // Includes checkouts opened before sellerDestinations was recorded.
        const recipients=new Set(order.lines.flatMap(l=>l.unit&&l.issuer?[l.issuer]:[]));
        if(recipients.size){
          const bindings=await db().getAll(...Array.from(recipients,sellerAccountBinding));
          if(bindings.some(b=>b.exists&&(b.get('status')==='disconnected'||
            order.lines.some(l=>l.unit&&l.issuer===b.id&&l.sellerId!==b.get('uid'))))){
            declinedReason='seller_account_unavailable';
            throw new functions.https.HttpsError('failed-precondition','Verkäuferkonto nicht verfügbar.',{reason:'music_review'});
          }
        }
      }
      if(buyerId&&order.lines.some(l=>l.unit&&l.sellerId===buyerId)){
        declinedReason='seller_purchase';
        throw new functions.https.HttpsError('failed-precondition','Keine Eigenkäufe.',{reason:'music_review'});
      }
      try{
        for(const line of order.lines){
          checkDirectSaleCountry(directSaleTerritories(line.musicRights),session.customer_details?.address?.country);
          if(order.challengeDirectCart&&line.musicLicense)musicTermsForCountry(line.musicLicense,session.customer_details?.address?.country,at);
        }
      }catch(error){declinedReason='seller_tax_review';throw error;}
      if(order.challengeDirectCart||sellerMusicQuotes||!order.lines.some(l=>l.musicLicense))return;
      let result:Record<string,MusicLicenseQuote>;
      try{result=await calculateCartMusicTax(stripe,session,order.lines,at);}
      catch(error){if((error as {details?:{reason?:string}}).details?.reason==='music_review')declinedReason='seller_tax_review';throw error;}
      try{checkSellerFeeCoverage(order.lines.map((l,i)=>({sellerId:l.sellerId,gross:l.unit,royaltyMicros:result[String(i)]?.royaltyMicros??0})),1);}
      catch{declinedReason='seller_fee_coverage';throw new functions.https.HttpsError('failed-precondition','Der Kaufpreis deckt die Gebühren nicht.',{reason:'music_review'});}
      sellerMusicQuotes=await db().runTransaction(async tx=>{
        const row=await tx.get(ref);
        const saved=row.get('sellerMusicQuotes') as Cart['sellerMusicQuotes'];
        if(saved)return saved;
        if(row.get('session')!==session.id||row.get('state')!=='open')throw Error('Order changed during tax calculation');
        tx.update(ref,{sellerMusicQuotes:result});
        return result;
      });
    });
    if(outcome==='pending'){
      if(session.status==='complete')throw Error('Awaiting final card capture');
      return;
    }
    if(outcome==='declined'){
      const expired=await db().runTransaction(async tx=>{
        const row=await tx.get(ref);
        if(row.get('session')!==session.id||row.get('state')!=='open')return false;
        if(order.directFees)await releaseDirectFees(tx,key);
        tx.update(ref,{state:'expired',reason:declinedReason});return true;
      });
      if(expired)await Promise.all([...new Set(order.lines.filter(l=>!l.externalOriginal).map(l=>l.stage))].map(releaseCheckoutFiles));
      return;
    }
    if(session.payment_status!=='paid'){
      session=await stripe.checkout.sessions.retrieve(session.id,{},checkoutScope(account));
      if(session.payment_status!=='paid')throw Error('Awaiting paid checkout after capture');
    }
  }
  if(session.payment_status!=='paid')return;
  async function finishInvoices(){
    if(!prepareInvoices||order.sellerInvoices||!order.lines.some(l=>l.issuer)||
      !order.sellerMusicQuotes&&!sellerMusicQuotes&&new Set(order.lines.filter(l=>l.unit).map(l=>l.sellerId)).size<2)return;
    const paid=(await ref.get()).data() as Cart;
    if(paid.state!=='paid'||paid.session!==session.id||paid.sellerInvoices)return;
    const invoices=await prepareSellerInvoices(stripe,session,key!,paid.lines,paid.processingCents,paid.sellerMusicQuotes);
    if(invoices)await ref.update({sellerInvoices:invoices});
  }
  if(order.state==='review'){await updateCartMusicRefund(session,stripe,account);return;}
  if(order.state==='paid'){if(order.platformPrice&&sellerMusicQuotes)await recordCartMusicTax(stripe,session,sellerMusicQuotes);
    await finishInvoices();await reconcilePaidBasketIfAdjusted(stripe,order.directFees);return;}
  const intent=typeof session.payment_intent==='string'?session.payment_intent:session.payment_intent?.id;
  if(!intent||(!order.uid&&!session.customer_details?.email))throw fail('Zahlungsbestätigung unvollständig.');
  await resolveBuyer();
  const payment=await stripe.paymentIntents.retrieve(intent,{expand:['latest_charge.balance_transaction']},checkoutScope(account));
  const charge=payment.latest_charge,bal=charge&&typeof charge==='object'?charge.balance_transaction:null;
  if(!charge||typeof charge==='string'||!charge.paid||charge.amount!==session.amount_total||charge.currency!==session.currency||
     !bal||typeof bal==='string'||!account&&bal.currency!=='eur'&&!(order.platformPrice&&bal.currency==='usd'))throw Error('Awaiting confirmed cart settlement');
  let directSettlement:DirectFeeSettlement|undefined;
  const musicIndex=order.lines.findIndex(line=>line.musicLicense);
  let musicQuotes:Record<string,MusicLicenseQuote>=sellerMusicQuotes??{};
  let musicReview=false;
  if(account){
    if(!order.directFees)throw Error('Missing direct fee reservation');
    try{
      if(order.taxLines)musicQuotes=await cartMusicQuotes(stripe,session,account,order.lines,order.taxLines,charge.created*1000);
      else if(musicIndex>=0){
        if(order.lines.filter(l=>(!l.bundle||l.bundle.index===0)&&(!order.basketId||l.unit>0)).length!==1)
          throw new functions.https.HttpsError('failed-precondition','Zuordnung der Steuerpositionen fehlt.',{reason:'music_review'});
        const q=settleMusicLicense(order.lines[musicIndex].musicLicense,session,charge.created*1000,account);
        if(q)musicQuotes[String(musicIndex)]=q;
      }
      if(order.directFees.lines.some(l=>l.maxRoyaltyMicros>0&&!musicQuotes[l.id]))
        throw new functions.https.HttpsError('failed-precondition','Lizenzgrundlage fehlt.',{reason:'music_review'});
      directSettlement=await settleDirectFees(stripe,order.directFees,charge,bal,musicQuotes);
    }catch(error){
      if((error as {details?:{reason?:string}}).details?.reason!=='music_review')throw error;
      musicReview=true;
    }
  }
  const requiresRefund=await db().runTransaction(async tx=>{
    const c=(await tx.get(ref)).data() as Cart;
    if(c.session&&c.session!==session.id||c.total!==session.amount_total||c.currency!==session.currency||c.method!=='stripe')throw fail('Zahlung stimmt nicht mit der Bestellung überein.');
    if(c.state==='paid'||c.state==='review')return c.reason==='music_review';
    let musicLicense;
    try {
      if(musicReview||!c.musicRightsChecked&&!await mayResumeUnlicensedCart(tx,c))
        throw new functions.https.HttpsError('failed-precondition','Musiklizenz im früheren Checkout fehlt.',{reason:'music_review'});
      if(!account&&!c.platformPrice)musicLicense=settleMusicLicense(c.lines[0].musicLicense,session,charge.created*1000);
    }
    catch(error){
      if((error as {details?:{reason?:string}}).details?.reason!=='music_review')throw error;
      tx.update(ref,{state:'review',session:session.id,intent,reason:'music_review',refundStatus:'pending'});return true;
    }
    // A verified guest email may have resolved to an account since erased.
    // Keep the paid order claimable without recreating that user's library.
    const recipient=buyerId && !(await tx.get(db().collection('accountErasures').doc(buyerId))).exists ? buyerId : null;
    const receipts=recipient?await Promise.all(c.lines.map(line=>receiptFor(tx,recipient,line))):[];
    const buyer=recipient?await tx.get(userRef(recipient)):null;
    if(buyerId && c.lines.some(line=>line.sellerId===buyerId && line.unit>0)){
      tx.update(ref,{state:'review',session:session.id,intent,reason:'seller_purchase'});return false;
    }
    const sellers=await tx.getAll(...[...new Set(c.lines.map(l=>l.sellerId))].map(userRef));
    if(c.directFees){
      if(!directSettlement)throw Error('Missing direct fee settlement');
      await consumeDirectFees(tx,c.directFees,directSettlement);
    }
    if(c.processingCents && (c.currency!=='eur'||bal.amount!==c.total))throw fail('Abrechnungsbetrag stimmt nicht mit dem Europreis überein.');
    const weights=c.lines.map(l=>l.unit),split=(amount:number)=>c.platformPrice?splitSellerAmount(amount,c.lines):splitCartAmount(amount,weights);
    const nativeGross=split(bal.amount-(c.processingCents||0)),nativeProcessing=split(c.processingCents?0:bal.fee);
    const unitsPerEuro=bal.currency==='usd'&&c.platformPrice?(c.currency==='eur'?bal.amount/c.total:(c.usdValuation?.unitsPerEuroMicros??0)/1000000):1;
    const minimumUnitsPerEuro=bal.currency==='usd'&&c.platformPrice?(c.usdValuation?.unitsPerEuroMicros??0)/1000000:1;
    if(!Number.isFinite(unitsPerEuro)||unitsPerEuro<=0)throw Error('Missing frozen EUR valuation for the settlement currency');
    const gross=unitsPerEuro===1?nativeGross:split(Math.round(bal.amount/unitsPerEuro));
    const fees=unitsPerEuro===1?nativeProcessing:split(Math.round(bal.fee/unitsPerEuro));
    const route=db().collection('mediaChargeSettlements').doc(charge.id),balances=new Map<string,FirebaseFirestore.DocumentData>();
    const sellerFees=c.platformPrice?sellerCartFees(c.lines.flatMap((l,i)=>l.unit?[{id:String(i),sellerId:l.sellerId,
      gross:gross[i],royaltyMicros:musicQuotes[String(i)]?.royaltyMicros??0}]:[])):undefined;
    const payouts=c.platformPrice?nativeSellerPayouts(c.lines.flatMap((l,i)=>l.unit?[{id:String(i),sellerId:l.sellerId,
      gross:nativeGross[i],royaltyMicros:musicQuotes[String(i)]?.royaltyMicros??0}]:[]),bal.currency as 'usd'|'eur',unitsPerEuro,
      c.lines.flatMap((l,i)=>l.unit?[nativeProcessing[i]]:[]),minimumUnitsPerEuro):undefined;
    const parts:{id:string;weight:number;sellerId?:string;gross?:number;commission?:number}[]=[];
    const transfers=new Map<string,{destination:string;amounts:TransferAmounts;members:{id:string;target:number;weight:number}[]}>();
    for(const [i,l] of c.lines.entries()){
      if(recipient)grant(tx,ref,{...c,session:session.id,intent,paidAt:charge.created*1000},recipient,i,receipts[i],buyer?.data());
      if(!l.unit)continue;
      const id=key+'_'+i, seller=sellers.find(s=>s.id===l.sellerId)!;
      const direct=directSettlement?.lines.find(line=>line.id===String(i));
      const sellerCartFee=sellerFees?.get(String(i));
      const payout=payouts?.get(String(i));
      if(sellerCartFee&&payout&&payout.currency==='usd'){
        const valued=Math.round(payout.commission/unitsPerEuro);
        sellerCartFee.commissionCents=valued;
        sellerCartFee.commissionRoundingMicros=Math.round(payout.commission/unitsPerEuro*10000)-sellerCartFee.commissionExactMicros;
        sellerCartFee.roundingRevenueMicros=sellerCartFee.commissionRoundingMicros+sellerCartFee.licenseRoundingMicros;
      }
      if(account&&!direct)throw Error('Missing direct fee line');
      if(c.connectSettlementVersion===1&&!l.issuer)throw Error('Missing frozen Connect destination');
      bookMediaSale(tx,seller,{id,buyerId:recipient||'guest_'+key,avatarId:l.avatarId,mediaId:l.bundle?.id??l.mediaId,mediaName:l.bundle?.title??l.mediaName,
        position:l.position,gross:direct?.grossCents??gross[i],minimumFeeCents:c.minimumFeeCents??0,commissionBps:c.commissionBps,stripeFee:direct?.stripeFeeCents??fees[i],method:'stripe',...(direct&&{directFee:direct}),
        destination:c.connectSettlementVersion===1?l.issuer:undefined,chargeAmountMinor:l.unit,liveMode:session.livemode,
        sellerCartFee,payout,musicLicense:account||c.platformPrice?musicQuotes[String(i)]:musicLicense,chargeCurrency:charge.currency,exchangeRate:bal.exchange_rate??null,
        balanceTransaction:bal.id,chargeId:charge.id},balances,route.collection('lines').doc(id));
      if(payout&&sellerCartFee){
        let tr=transfers.get(l.sellerId);
        if(!tr){
          tr={destination:l.issuer!,members:[],amounts:{grossCents:0,platformFeeCents:0,stripeFeeCents:0,licenseReserveCents:0,
            originalNetCents:0,platformBasket:true,payout:{...payout,gross:0,processing:0,commission:0,license:0,net:0}}};
          transfers.set(l.sellerId,tr);
        }
        tr.members.push({id,target:payout.net,weight:l.unit});
        for(const field of ['gross','processing','commission','license','net'] as const)tr.amounts.payout![field]+=payout[field];
        tr.amounts.grossCents+=gross[i];tr.amounts.stripeFeeCents+=fees[i];tr.amounts.platformFeeCents+=sellerCartFee.commissionCents;
        tr.amounts.licenseReserveCents+=sellerCartFee.licenseCents;tr.amounts.originalNetCents+=gross[i]-fees[i]-sellerCartFee.commissionCents-sellerCartFee.licenseCents;
      }
      parts.push({id,weight:l.unit,...(sellerCartFee&&{sellerId:l.sellerId,gross:gross[i],commission:sellerCartFee.commissionCents})});
      recordSale(tx,c,l,id,c.platformPrice?l.unit:l.cents,c.currency);
    }
    for(const [seller,tr] of transfers)queueConnectSale(tx,seller,tr.members[0].id,tr.destination,charge.id,charge.currency,tr.amounts,session.livemode,tr.members);
    tx.create(route,{cartLines:parts,...(c.platformPrice&&{platformBasket:true,orderKey:key,sessionId:session.id,currency:c.currency,chargeAmount:c.total,
      balanceCurrency:bal.currency,balanceAmount:bal.amount,balanceFee:bal.fee,unitsPerEuro,minimumUnitsPerEuro}),
      ...(account&&{stripeAccount:account,payoutMethod:'stripe_direct'}),...(c.connectSettlementVersion&&{connectSettlementVersion:c.connectSettlementVersion}),...(c.processingCents&&{processingCents:c.processingCents,actualStripeFeeCents:bal.fee})});
    queueCartConfirmation(tx,ref,c,charge.created*1000,session.customer_details?.email);
    tx.update(ref,{state:'paid',session:session.id,intent,paidAt:charge.created*1000,
      ...(musicIndex>=0&&session.customer_details?.address?.country&&{licenseCountry:session.customer_details.address.country}),...(recipient&&{claimedBy:recipient}),...(session.customer_details?.email&&{emailKey:mailHash(session.customer_details.email)})});
    return false;
  });
  if(requiresRefund)await updateCartMusicRefund(session,stripe,account);
  else if(order.platformPrice&&sellerMusicQuotes&&(await ref.get()).get('state')==='paid')await recordCartMusicTax(stripe,session,sellerMusicQuotes);
  else if(order.basketId&&(await ref.get()).get('state')==='paid')await reconcilePaidBasketIfAdjusted(stripe,order.directFees);
  await finishInvoices();
}
export async function claimCart(uid:string,key:string,email?:string){
  if(!validKey(key))throw fail('Ungültige Bestellung.');
  const ref=cartRef(key);
  return db().runTransaction(async tx=>{
    if ((await tx.get(db().doc('accountErasures/'+uid))).exists) {
      throw new functions.https.HttpsError('permission-denied','Konto nicht verfügbar.');
    }
    const cart=(await tx.get(ref)).data() as Cart|undefined;
    if(!cart){
      const owned=await libraryClaim(uid,key);
      if(owned)return owned;
      const single=await tx.get(db().collection('mediaCheckoutOrders').doc(key));
      if(single.get('userId')!==uid||single.get('buyerAccessRevoked')||single.get('fulfilled')!==true||!isMusicLicenseSchema(single.get('musicLicense.schema'))||
          !single.get('staged')||single.get('duplicate')||single.get('settlementReview')||!single.get('sessionId'))
        throw new functions.https.HttpsError('permission-denied','Für den Abruf ist das zugehörige hauau-Konto erforderlich.');
      const license=single.get('musicLicense');
      const resolved=license.schema==='society-download-v1'?musicTermsForCountry(license,single.get('licenseCountry'),single.get('licensePaidAt')):license;
      return {order:key,items:[{index:0,name:single.get('mediaName'),...(isGemaReservation(resolved)&&{musicTdmReserved:true})}]};
    }
    const bound=cart?.claimedBy||cart?.uid;
    if(!cart||cart.state!=='paid'||(bound?bound!==uid:!email||cart.emailKey!==mailHash(email)))
      throw new functions.https.HttpsError('permission-denied','Für den Abruf ist das zugehörige hauau-Konto erforderlich.');
    const granted=new Set(cart.claimedIndexes);
    const missing=cart.lines.map((_,i)=>i).filter(i=>(!cart.claimedBy||cart.claimedIndexes&&!granted.has(i))&&!cart.revokedFileIndexes?.includes(i));
    if(!cart.claimedBy||missing.length){
      const buyer=await tx.get(userRef(uid));
      const receipts=await Promise.all(missing.map(i=>receiptFor(tx,uid,cart.lines[i])));
      for(const [j,i] of missing.entries()){
        grant(tx,ref,cart,uid,i,receipts[j],buyer.data());
        granted.add(i);
      }
      tx.update(ref,{claimedBy:uid,claimedIndexes:[...granted]});
    }
    return {order:key,...(cart.method==='stripe'&&{stripeDocuments:true}),items:cart.lines.flatMap((l,i)=>cart.revokedFileIndexes?.includes(i)?[]:[{index:i,name:l.mediaName,...(l.position&&{position:l.position}),...(isGemaReservation(l.musicLicense?.schema==='society-download-v1'?musicTermsForCountry(l.musicLicense,cart.licenseCountry,cart.paidAt!):l.musicLicense)&&{musicTdmReserved:true}),...(l.externalOriginal&&{externalUrl:l.mediaUrl})}])};
  });
}
export async function reconcileBuyerCart(row:FirebaseFirestore.DocumentSnapshot,stripe:Stripe){
  const cart=row.data() as Cart;
  if(cart.session)return reconcileKnownCartSession(row.id,cart,stripe);
  // A crash between session creation and binding must not open another
  // payment path. Search the original account and the entire checkout window.
  const scope=checkoutScope(cart.stripeAccount);
  let found:Stripe.Checkout.Session|undefined;
  for await(const session of stripe.checkout.sessions.list({created:{gte:cart.expires-86405,lte:cart.expires},limit:100},scope)){
    if(session.metadata?.orderKey!==row.id)continue;
    if(found||session.metadata.type!=='campaign_cart')throw fail('Diese Kartenzahlung wird noch geprüft.');
    found=session;
  }
  if(found&&(found.currency!==cart.currency||found.amount_total!==cart.total))throw fail('Ungültiger Checkout.');
  const separate=cart.stripeAccount&&cart.lines.some(l=>l.musicLicense)&&
    cart.lines.filter(l=>(!l.bundle||l.bundle.index===0)&&(!cart.basketId||l.unit>0)).length>1;
  const taxLines=found&&separate&&found.status!=='expired'?
    await bindCartTaxLines(stripe,found.id,cart.stripeAccount!,row.id,cart.lines,!!cart.basketId):undefined;
  const changed=await row.ref.firestore.runTransaction(async tx=>{
    const current=await tx.get(row.ref);
    if(!current.updateTime?.isEqual(row.updateTime!))return false;
    if(found)tx.update(row.ref,{session:found.id,...(taxLines&&{taxLines})});
    else{
      if(cart.directFees)await releaseDirectFees(tx,row.id);
      tx.update(row.ref,{state:'expired'});
    }
    return true;
  });
  if(!changed)return;
  if(found)return reconcileKnownCartSession(row.id,{...cart,session:found.id},stripe);
  await Promise.all([...new Set(cart.lines.filter(l=>!l.externalOriginal).map(l=>l.stage))].map(releaseCheckoutFiles));
}

async function reconcileKnownCartSession(key:string,order:Cart,stripe:Stripe){
  const scope=checkoutScope(order.stripeAccount),id=order.session!;
  let session=await stripe.checkout.sessions.retrieve(id,{},scope);
  if(session.id!==id||session.metadata?.orderKey!==key||session.metadata?.type!=='campaign_cart')throw fail('Ungültiger Checkout.');
  if(session.status==='open'&&usesRetiredCurrency(order)){
    try {session=await stripe.checkout.sessions.expire(id,{},scope);}
    catch(error){session=await stripe.checkout.sessions.retrieve(id,{},scope);if(session.status==='open')throw error;}
  }
  if(session.status==='expired'||session.payment_status==='paid'||(order.platformPrice||order.challengeDirectCart)&&session.status==='complete')await settleCampaignCart(session,stripe,false,order.stripeAccount);
}
export const campaignMediaCheckout=functions.runWith({timeoutSeconds:240}).https.onCall(async(data,ctx)=>{
  const uid=ctx.auth?.token?.firebase?.sign_in_provider==='anonymous'?undefined:ctx.auth?.uid;
  const campaignStart=data?.action==='start'||data?.source==='campaign'&&['basketQuote','basketStart'].includes(data.action);
  const avatarStart=data?.action==='startAvatarCart'||data?.action==='startAvatarBundle';
  if((campaignStart||avatarStart||data?.expectedBuyer!==undefined)&&data.expectedBuyer!==(uid??null))
    throw new functions.https.HttpsError('permission-denied','Das Konto hat sich geändert. Bitte öffne die Kasse erneut.');
  if(data?.action==='basketQuote'||data?.action==='basketStart'||data?.action==='basketNext'){
    return checkoutBasket(uid,data,getMediaStripe,ctx.rawRequest.ip??'unknown',ctx.rawRequest.get('origin'),
      (buyer,input,client,ip,origin,control)=>startCampaignCart(buyer,input,client,ip,origin,control,
        buyer&&buyer===ctx.auth?.uid?confirmedOrderAddress(ctx.auth.token):undefined));
  }
  if(data?.action==='listAvatarBundles')return listAvatarBundles(data,ctx.auth?.uid);
  if(data?.action==='avatarOrderStatus'){
    if(!ctx.auth?.uid||!validKey(data.order))throw fail('Ungültige Bestellung.');
    const ref=cartRef(data.order),order=(await ref.get()).data() as Cart|undefined;
    if(!order||order.uid!==ctx.auth.uid||order.campaign!==null)
      throw new functions.https.HttpsError('permission-denied','Kein Zugriff auf diese Bestellung.');
    if(order.state==='open'&&order.method==='stripe'&&order.session)await reconcileKnownCartSession(ref.id,order,getMediaStripe());
    const saved=await ref.get(),state=saved.get('state');
    return {paid:state==='paid',expired:state==='expired',review:state==='review',...(state==='expired'&&declinedMediaReason(saved.get('reason'))),
      ...(state==='paid'&&{purchasePage:(order.returnBase||order.base)+'/promotion.html?order='+ref.id})};
  }
  if(data?.action==='documents'){
    if(!validKey(data.order))throw fail('Ungültige Bestellung.');
    const cart=(await cartRef(data.order).get()).data() as Cart|undefined;
    const uid=ctx.auth?.uid,owner=cart?.claimedBy||cart?.uid;
    const fromGuestBrowser=cart&&!cart.uid&&(!uid||!owner||uid===owner)&&typeof data.requestId==='string'&&/^[\da-f-]{36}$/.test(data.requestId)&&
      mediaKey(['cart','guest',data.requestId])===data.order&&data.session===cart.session;
    if(!cart || cart.state!=='paid'||cart.method!=='stripe'||!cart.session||!(uid&&owner===uid||fromGuestBrowser))
      throw new functions.https.HttpsError('permission-denied','Kein Zugriff auf diesen Beleg.');
    const stripe=getMediaStripe();
    const scope=checkoutScope(cart.stripeAccount),session=await stripe.checkout.sessions.retrieve(cart.session,{expand:documentExpansions},scope);
    if(session.metadata?.orderKey!==data.order||session.metadata?.type!=='campaign_cart'||session.payment_status!=='paid'||
        session.status!=='complete'||cart.total!==session.amount_total||cart.currency!==session.currency)throw fail('Zahlung nicht bestätigt.');
    const billed={amountTotal:session.amount_total,currency:session.currency};
    if(cart.sellerInvoices){
      const documents:CheckoutDocument[]=[];
      for(const {id,seller} of cart.sellerInvoices){
        const invoice=await stripe.invoices.retrieve(id,{},scope);
        if(invoice.metadata?.checkout!==session.id || invoice.status!=='paid'||!invoice.invoice_pdf)return {...billed,pending:true};
        documents.push({kind:'invoice',url:invoice.invoice_pdf,seller});
      }
      return {...billed,documents};
    }
    if(cart.lines.some(l=>l.issuer)&&(new Set(cart.lines.filter(l=>l.unit).map(l=>l.sellerId)).size>1||cart.platformPrice&&cart.sellerMusicQuotes))return {...billed,pending:true};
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
    const {Filter,FieldPath}=admin.firestore;
    const filters=[Filter.where('claimedBy','==',user.uid),Filter.where('uid','==',user.uid)];
    if(user.emailVerified&&user.email)filters.push(Filter.where('emailKey','==',mailHash(user.email)));
    const pageSize=25;
    let query=orders.where(Filter.or(...filters)).orderBy(FieldPath.documentId()).limit(pageSize+1).select('state','claimedBy','uid');
    if(data.after!=null){
      if(!validKey(data.after))throw fail('Ungültige Seite.');
      query=query.startAfter(data.after);
    }
    // Advance on scanned orders even when a whole page is pending or bound
    // to another owner. The disjunction deduplicates all three access paths.
    const page=await query.get();
    const result=[];
    for(const doc of page.docs.slice(0,pageSize)){
      const bound=doc.get('claimedBy')||doc.get('uid');
      if(doc.get('state')==='paid'&&(!bound||bound===user.uid))result.push(await claimCart(user.uid,doc.id,user.emailVerified?user.email:undefined));
    }
    return {orders:result,after:page.size>pageSize?page.docs[pageSize-1].id:null};
  }
  if(data?.action==='claim'){
    if(!ctx.auth)throw new functions.https.HttpsError('unauthenticated','Bitte im hauau-Konto anmelden.');
    const user=await admin.auth().getUser(ctx.auth.uid);
    return claimCart(user.uid,data.order,user.emailVerified?user.email:undefined);
  }
  if(data?.action==='return'){
    if(!validKey(data.order)||typeof data.session!=='string'||!/^cs_[\w]{8,240}$/.test(data.session))throw fail('Ungültige Rückkehr.');
    const order=(await cartRef(data.order).get()).data() as Cart|undefined;
    if(!order||order.session!==data.session)throw fail('Ungültiger Checkout.');
    await reconcileKnownCartSession(data.order,order,getMediaStripe());
    const saved=await cartRef(data.order).get(),status=saved.get('state');
    return {paid:status==='paid',expired:status==='expired',review:status==='review',...(status==='expired'&&declinedMediaReason(saved.get('reason'))),...(saved.get('reason')==='music_review'&&{refundStatus:saved.get('refundStatus')||'pending'})};
  }
  if(!['start','startAvatarGuest','startAvatarBundle','startAvatarCart'].includes(data?.action))throw fail('Unbekannte Aktion.');
  return startCampaignCart(uid,data,getMediaStripe,ctx.rawRequest.ip,ctx.rawRequest.get('origin'),undefined,confirmedOrderAddress(ctx.auth?.token));
});
