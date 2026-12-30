import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import * as admin from 'firebase-admin';
import {HttpsError} from 'firebase-functions/v1/https';
import type Stripe from 'stripe';
import {checkMediaQuote,currentMediaCurrency,mediaKey,readMediaOffer,sourceVersion,stripeUnitAmount,validMediaId} from './mediaPricing';
import {readAvatarBundle} from './avatarBundleOffers';
import {declinedMediaReason} from './mediaCardAuthentication';
import {needsMusicTariff} from './mediaMusicLicense';
import {maxBundleFiles} from './avatarBundleLimits';
import {publishedItems} from './mediaTimeline';
import {campaignAccess} from './campaignOffers';
import {CartPriceQuote,makeCartPriceQuote} from './mediaCartQuote';
import {checkSellerFeeCoverage} from './mediaPlatformCartAmounts';
import {mediaReferenceRate} from './mediaReferenceRates';
import {appOrigin} from './sellerOnboarding';

type StartChild=typeof import('./campaignCart').startCampaignCart;
type Source='avatars'|'campaign';
type Item=Record<string,string|number>;
type Group={order:string;requestId:string;indexes:number[];snapshot:string;total:number};
type Basket={uid:string|null;tokenHash:string|null;signature:string;source:Source;items:Item[];
  campaignId:string|null;origin:string;confirmRepeat:boolean;repeatConfirmations?:string[];groups:Group[];createdAt:number;expiredGroup?:string;price?:CartPriceQuote};
const db=()=>admin.firestore();
const invalid=(message:string)=>new HttpsError('invalid-argument',message);
const denied=()=>new HttpsError('permission-denied','Kein Zugriff auf diesen Warenkorb.');
const changed=()=>new HttpsError('failed-precondition','Warenkorb oder Gesamtpreis hat sich geändert.',{reason:'quote_changed'});
const key=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const digest=(token:string)=>createHash('sha256').update(token).digest('hex');
const itemKeys=['avatarId','documentId','mediaId','mediaType','bundleId','revision','position','version','playlistId',
  'itemId','amount','currency','expectedCredits','sellerRevision','deliveryConsent','campaignId','timelineVersion','utcOffsetMinutes'];
const identifierKeys=new Set(['avatarId','documentId','mediaId','bundleId','playlistId','itemId','campaignId']);
function cleanItems(value:unknown,limit:number):Item[]{
  if(!Array.isArray(value)||!value.length||value.length>limit)throw invalid('Ungültige Anzahl an Warenkorbpositionen.');
  return value.map(input=>{
    if(!input||typeof input!=='object')throw invalid('Ungültiges Angebot.');
    const item:Item={};
    for(const field of itemKeys){
      const v=input[field];
      if(v==null)continue;
      if(typeof v==='number'&&!Number.isSafeInteger(v)||typeof v==='string'&&(identifierKeys.has(field)?!validMediaId(v):v.length>300)||
          typeof v!=='number'&&typeof v!=='string')throw invalid('Ungültiges Angebot.');
      item[field]=v;
    }
    return item;
  });
}
function authorize(basket:Basket,uid:string|undefined,token:unknown){
  if(basket.uid&&uid===basket.uid)return;
  if(basket.uid&&uid||!key(token)||!basket.tokenHash||
      !timingSafeEqual(Buffer.from(basket.tokenHash,'hex'),Buffer.from(digest(token),'hex')))throw denied();
}
function childData(b:Basket,g:Pick<Group,'indexes'|'requestId'|'total'>){
  return {action:b.source==='campaign'?'start':b.uid?'startAvatarCart':'startAvatarGuest',
    method:'stripe',campaignId:b.campaignId,items:g.indexes.map(i=>b.items[i]),origin:b.origin,requestId:g.requestId,
    ...(b.source==='campaign'?{repeatConfirmations:b.repeatConfirmations}:{confirmRepeat:b.confirmRepeat}),expectedTotal:g.total};
}

async function groupItems(items:Item[],uid:string|undefined,campaignId?:string){
  const grouped=new Map<string,{indexes:number[];total:number;currency:string;seller:string}>(),free:number[]=[];
  let requiresEuro=false;
  await db().runTransaction(async tx=>{
    // Rebuild local arrays on a Firestore transaction retry.
    grouped.clear();free.length=0;requiresEuro=false;
    let files=0;
    for(const [index,item] of items.entries()){
      let seller:string,price;
      if(item.bundleId!=null){
        if(campaignId||!validMediaId(item.avatarId)||!validMediaId(item.bundleId))throw invalid('Ungültiges Bundle.');
        const bundle=await readAvatarBundle(tx,await tx.get(db().collection('avatars').doc(item.avatarId).collection('bundles').doc(item.bundleId)));
        seller=bundle.sellerId;price=bundle.price;files+=bundle.files.length;
      }else{
        const offer=await readMediaOffer(tx,item);
        if(item.timelineVersion && item.timelineVersion!==sourceVersion(offer))throw changed();
        if(offer.cents&&needsMusicTariff(offer.musicRights?.kind))requiresEuro=true;
        const campaign=campaignId||item.campaignId;
        const visible=campaign?await campaignAccess(tx,campaign,offer,undefined,typeof item.position==='number'?item.position:undefined):
          (await publishedItems(tx,uid??null,offer.avatar,item,offer)).length>0;
        if(!visible)throw new HttpsError('failed-precondition','Angebot nicht verfügbar.');
        seller=offer.sellerId;price=offer;files++;
      }
      if(files>maxBundleFiles)throw invalid('Ein Warenkorb kann höchstens '+maxBundleFiles+' Dateien enthalten.');
      try {
        checkMediaQuote(price,item.amount,item.currency);
      } catch(error) {
        if(error instanceof HttpsError&&error.message==='MEDIA_PRICE_CHANGED')throw changed();
        throw error;
      }
      if(!price.cents){free.push(index);continue;}
      const id=JSON.stringify([seller,price.currency]),group=grouped.get(id)??{indexes:[],total:0,currency:price.currency,seller};
      group.indexes.push(index);group.total+=stripeUnitAmount(price,1);grouped.set(id,group);
    }
  });
  const groups=[...grouped.values()];
  if(!groups.length)throw new HttpsError('failed-precondition','Kostenlose Dateien können ohne Kartenzahlung im Konto gespeichert werden.');
  groups[0].indexes.push(...free);
  return {groups,requiresEuro};
}

export async function checkoutBasket(uid:string|undefined,data:any,client:()=>Stripe,ip:string,origin:string|undefined,start:StartChild){
  const token=data.resumeToken??data.guestToken;
  let id:string,basket:Basket|undefined;
  if(data.action==='basketStart'||data.action==='basketQuote'){
    const quoting=data.action==='basketQuote';
    const source:Source=data.source;
    if(!['avatars','campaign'].includes(source)||(!quoting&&(typeof data.requestId!=='string'||!/^[a-f0-9-]{36}$/.test(data.requestId)||
        (!uid||token!=null)&&!key(token)))||source==='campaign'&&!validMediaId(data.campaignId)||
        source==='avatars'&&data.campaignId!=null)throw invalid('Ungültiger Warenkorbstart.');
    const items=cleanItems(data.items,uid&&source==='avatars'?40:4);
    if(items.filter(i=>i.bundleId!=null).length>4)throw invalid('Zu viele Bundles.');
    if(source==='campaign'&&items.some(i=>i.position!=null)&&
      (items.some(i=>i.position==null)||new Set(items.map(i=>i.position)).size!==items.length))throw invalid('Ungültige Platzzuordnung.');
    const totals=data.expectedTotals;
    if(!totals||typeof totals!=='object'||Array.isArray(totals)||!Object.entries(totals).length||
      Object.entries(totals).some(([currency,n])=>!(/^[a-z]{3}$/).test(currency)||typeof n!=='number'||!Number.isSafeInteger(n)||n<=0))throw invalid('Ungültige Währungssummen.');
    const ordered=Object.keys(totals).sort().map(c=>[c,totals[c]]);
    // Confirmation retries belong to the same attempt. Keep the legacy flag
    // in the signature for existing baskets only, never as campaign consent.
    const signatureFor=(flag:boolean)=>mediaKey([source,data.campaignId??'',JSON.stringify(items),JSON.stringify(ordered),String(flag)]);
    const confirmRepeat=source==='avatars'&&data.confirmRepeat===true;
    const signature=signatureFor(confirmRepeat);
    id=mediaKey(['media-basket-v1',uid??'guest',data.requestId??'quote']);
    const ref=db().collection('mediaCheckoutBaskets').doc(id);
    basket=quoting?undefined:(await ref.get()).data() as Basket|undefined;
    const verifyQuote=async()=>{
      if(ordered.some(([c])=>!currentMediaCurrency(c)))throw invalid('Medienangebote sind nur in EUR oder USD verfügbar.');
      const allowed=db().collection('campaignCheckoutThrottle').doc(mediaKey(['basket',uid??ip]));
      await db().runTransaction(async tx=>{
        const throttle=await tx.get(allowed),hour=Math.floor(Date.now()/3600000);
        const count=throttle.get('hour')===hour?throttle.get('count'):0;
        if(count>=30)throw new HttpsError('resource-exhausted','Bitte später erneut versuchen.');
        tx.set(allowed,{hour,count:count+1});
      });
      const {groups:split,requiresEuro}=await groupItems(items,uid,data.campaignId),actual=new Map<string,number>();
      for(const group of split)actual.set(group.currency,(actual.get(group.currency)??0)+group.total);
      if(actual.size!==ordered.length||[...actual].some(([c,n])=>totals[c]!==n))throw changed();
      const price=await makeCartPriceQuote(items,JSON.stringify([source,uid??'',data.campaignId??'']),requiresEuro?'eur':data.chargeCurrency,quoting?undefined:data.quoteId);
      const rate=price.chargeCurrency==='usd'?(price.reference?.usdPerEur??(await mediaReferenceRate('usd')).unitsPerEuroMicros/1000000):1;
      checkSellerFeeCoverage(split.flatMap(g=>g.indexes.map(i=>({sellerId:g.seller,gross:price.items[i].chargeMinor,royaltyMicros:0}))),rate);
      return price;
    };
    if(quoting)return verifyQuote();
    const initialize=async()=>{
      const price=await verifyQuote();
      if(price.reference&&!data.quoteId)throw new HttpsError('failed-precondition','Bitte den umgerechneten Gesamtpreis bestätigen.',{reason:'quote_changed'});
      const planned:Basket={source,uid:uid??null,items,signature,campaignId:data.campaignId??null,tokenHash:key(token)?digest(token):null,
        origin:appOrigin(data.origin,origin),confirmRepeat,createdAt:Date.now(),groups:[],price,
        ...(source==='campaign'&&{repeatConfirmations:data.repeatConfirmations??[]})};
      const indexes=items.map((_,i)=>i),total=price.chargeTotalMinor,requestId=randomUUID();
      const child=childData(planned,{indexes,total,requestId});
      const quote=await start(uid,child,client,ip,planned.origin,{id,price,quoteOnly:true});
      if(!quote.preview||quote.preview.total!==total||quote.preview.currency!==price.chargeCurrency)throw changed();
      planned.groups.push({indexes,total,requestId,order:quote.order,snapshot:quote.preview.snapshot});
      return db().runTransaction(async tx=>{
        if(uid && (await tx.get(db().collection('accountErasures').doc(uid))).exists)throw changed();
        const existing=await tx.get(ref);
        if(existing.exists)return existing.data() as Basket;
        tx.create(ref,planned);
        return planned;
      });
    };
    if(!basket){
      try{basket=await initialize();}
      catch(error){
        // A parallel start may already have registered these items and locked them for its first payment.
        basket=(await ref.get()).data() as Basket|undefined;
        if(!basket)throw error;
      }
    }
    authorize(basket,uid,token);
    const legacy=source==='campaign'&&basket.confirmRepeat&&basket.signature===signatureFor(true);
    if(!legacy&&basket.signature!==signature||basket.price&&data.chargeCurrency&&basket.price.chargeCurrency!==data.chargeCurrency)throw changed();
    // A newer purchase may have appeared after the preview, before reservation.
    if(source==='campaign'&&data.repeatConfirmations)basket={...basket,repeatConfirmations:data.repeatConfirmations};
  }else{
    if(data.action!=='basketNext'||!key(data.basket))throw invalid('Ungültiger Warenkorb.');
    id=data.basket;
    basket=(await db().collection('mediaCheckoutBaskets').doc(id).get()).data() as Basket|undefined;
    if(!basket)throw denied();
    authorize(basket,uid,token);
  }
  const paidOrders:string[]=[],paidItemIndexes:number[]=[],purchasePages:string[]=[];
  const base=basket.origin+'/promotion.html?',result={basket:id,paidOrders,paidItemIndexes,purchasePages,totalGroups:basket.groups.length,
    resumePage:base+'basket='+id+(key(token)&&basket.tokenHash===digest(token)?'#resume='+token:'')};
  const review=(order:FirebaseFirestore.DocumentSnapshot)=>({...result,state:'review' as const,
    ...(order.get('reason')==='music_review'&&{refundStatus:order.get('refundStatus')||'pending'})});
  for(const g of basket.groups){
    const order=db().collection('campaignMediaOrders').doc(g.order);
    const saved=await order.get(),state=saved.get('state');
    if(state==='review'){
      if(saved.get('reason')==='music_review'&&saved.get('session')&&
          ['pending','requires_action'].includes(saved.get('refundStatus')??'pending')){
        // The signed notification may be delayed. Reconcile only the
        // authorized basket's own payment, using the original account.
        const {reconcileBuyerCart}=await import('./campaignCart');
        await reconcileBuyerCart(saved,client());
        return review(await order.get());
      }
      return review(saved);
    }
    if(state==='expired')return {...result,state,...declinedMediaReason(saved.get('reason'))};
    if(basket.expiredGroup===g.order&&!state)return {...result,state:'expired'};
    if(state!=='paid'){
      if(!state&&Date.now()-basket.createdAt>=86400000)return {...result,state:'expired'};
      try{
        const next=await start(basket.uid??undefined,childData(basket,g),client,ip,basket.origin,{id,snapshot:g.snapshot,price:basket.price});
        if('url' in next)return {...result,state:'open',order:g.order,session:next.session,url:next.url,purchasePage:base+'order='+g.order};
        if(!('ok' in next)||!next.ok)throw changed();
      }catch(error){
        const e=error as {code?:string;details?:{reason?:string}};
        if(e.details?.reason==='checkout_expired')return {...result,state:'expired',...declinedMediaReason((await order.get()).get('reason'))};
        const latest=await order.get();
        if(e.details?.reason==='music_refund'||latest.get('state')==='review')return review(latest);
        // Previous purchases are durable even when a remaining offer has changed.
        if(paidOrders.length&&['failed-precondition','not-found','already-exists','permission-denied'].includes(e.code??'')){
          const stopped=await db().runTransaction(async tx=>{
            if((await tx.get(order)).exists)return false;
            tx.update(db().collection('mediaCheckoutBaskets').doc(id),{expiredGroup:g.order});
            return true;
          });
          return {...result,state:stopped?'expired':'review'};
        }
        throw error;
      }
    }
    paidOrders.push(g.order);paidItemIndexes.push(...g.indexes);paidItemIndexes.sort((a,b)=>a-b);
    purchasePages.push(base+'order='+g.order);
  }
  return {...result,state:'paid'};
}
