import * as admin from 'firebase-admin';
import {https} from 'firebase-functions/v1';
import {isLiveAvatar,privateChatDeadline} from './avatarPublication';
import {usableGalleryMedia} from './galleryStorageTier';
import {sourceVersion} from './campaignSeats';
import {creditSourcePath} from './mediaMoment';
import {mediaFolders,mediaKey,mediaPrice,MediaType,releaseDetails,storedMediaOffer,validMediaId} from './mediaPricing';
import {maxBundleFiles} from './avatarBundleLimits';
import {sellerReadyForSales} from './mediaTimeline';
import {isDirectChargeProfile} from './directChargeAccount';
import {publicSeller} from './sellerDisclosure';
import {ownsBundle} from './mediaBuyerAccess';

const unavailable=()=>new https.HttpsError('failed-precondition','Dieses Bundle ist nicht mehr verfügbar.');
export const bundleReceipt=(uid:string,avatar:string,id:string,revision:number)=>admin.firestore().collection('users').doc(uid)
  .collection('purchased_bundles').doc(mediaKey([avatar,id,String(revision)]));

export async function readAvatarBundle(tx:FirebaseFirestore.Transaction,doc:FirebaseFirestore.DocumentSnapshot,knownAvatar?:FirebaseFirestore.DocumentSnapshot,access:'new'|'reserved'='new'){
  const row=doc.data(),avatar=knownAvatar??await tx.get(doc.ref.parent.parent!);
  if(!row||!Number.isSafeInteger(row.revision)||typeof row.title!=='string'||!row.title.trim()||
      !Array.isArray(row.items)||row.items.length<2||row.items.length>maxBundleFiles||!Number.isFinite(row.price)||
      !isLiveAvatar(avatar)||avatar.get('deleting')||avatar.get('userId')!==row.sellerId)throw unavailable();
  const price=mediaPrice({price:row.price,currency:row.currency,creditPriceEurCents:row.creditPriceEurCents});
  const refs=row.items.map(item=>{
    if(!item||!validMediaId(item.documentId)||!validMediaId(item.mediaId)||!Object.prototype.hasOwnProperty.call(mediaFolders,item.mediaType))throw unavailable();
    return avatar.ref.collection(mediaFolders[item.mediaType as MediaType]).doc(item.documentId);
  });
  const docs=knownAvatar?await tx.getAll(...refs,{fieldMask:['id','url','downloadRotation','originalFileName','durationMs','explicitContent',
    'storageTier','storageTierOwner','bundleOnlyIds','rightsMode','rightsReceipt','rightsUid','rightsAt','saleSuspended','storagePath','musicRights']}):await tx.getAll(...refs);
  if(access==='new' && (await usableGalleryMedia(docs,tx)).length!==docs.length)throw unavailable();
  const files=docs.map((file,index)=>{
    const item=row.items[index];
    if(!file.exists||(file.get('id')||file.id)!==item.mediaId)throw unavailable();
    const offer=storedMediaOffer(avatar,file,item.mediaType,price);
    if(sourceVersion(offer)!==item.version||!(price.cents?offer.saleRights:offer.releaseRights)||!creditSourcePath(offer))throw unavailable();
    return offer;
  });
  if(new Set(files.map(o=>o.key)).size!==files.length)throw unavailable();
  return {bundleId:doc.id,avatarId:avatar.id,title:row.title,revision:row.revision as number,price,files,sellerId:files[0].sellerId};
}

export async function listAvatarBundles(data:{avatarId?:unknown;after?:unknown;embed?:boolean},uid?:string){
  if(!validMediaId(data.avatarId)||(data.after!=null&&!validMediaId(data.after)))throw unavailable();
  const db=admin.firestore(),ref=db.collection('avatars').doc(data.avatarId);
  return db.runTransaction(async tx=>{
    const avatar=await tx.get(ref);
    if(!avatar.exists||!isLiveAvatar(avatar)||avatar.get('deleting'))return {items:[],next:null};
    if (data.embed===true && await privateChatDeadline(avatar,tx)<=Date.now()) throw unavailable();
    let query=ref.collection('bundles').orderBy(admin.firestore.FieldPath.documentId()).limit(10);
    if(data.after)query=query.startAfter(data.after);
    const page=await tx.get(query);
    if(page.empty)return {items:[],next:null};
    const seller=(await tx.get(db.collection('users').doc(avatar.get('userId')))).data();
    const sellerDisclosure=publicSeller(seller?.sellerDisclosure);
    const selected:FirebaseFirestore.QueryDocumentSnapshot[]=[];
    let fileCount=0;
    for(const doc of page.docs){
      const members=doc.get('items');
      const count=Array.isArray(members)?Math.min(maxBundleFiles,members.length):0;
      if(selected.length&&fileCount+count>40)break;
      selected.push(doc);fileCount+=count;
    }
    const receipts=data.embed!==true && uid?await tx.getAll(...selected.map(doc=>bundleReceipt(uid,ref.id,doc.id,doc.get('revision'))),{fieldMask:['revision','avatarId','bundleId','order']}):[];
    const items=await Promise.all(selected.map(async (doc,index)=>{
      if(receipts[index]&&await ownsBundle(tx,receipts[index]))return null;
      try{
        const bundle=await readAvatarBundle(tx,doc,avatar);
        const {bundleId,avatarId,title,revision,price,files}=bundle;
        if(!files.every(o=>o.musicRights?.societyRegistered===false)||
          !(await Promise.all(files.map(o=>permitsMusicSample(o)))).every(Boolean))return null;
        return {bundleId,avatarId,title,revision,sellerKey:mediaKey(['storefront',bundle.sellerId]),...releaseDetails(doc.data()),explicitContent:files.some(o=>o.explicitContent),
          cents:price.cents,currency:price.currency,creditPriceEurCents:price.credits,
          sellerReady:price.cents===0||!!sellerDisclosure&&sellerReadyForSales(seller),
          cardSellerReady:sellerReadyForSales(seller)&&isDirectChargeProfile(seller)&&seller?.stripeConnectStatus==='active',
          ...(price.cents>0&&sellerDisclosure&&{sellerDisclosure}),
          items:files.map(o=>({mediaId:o.mediaId,mediaType:o.mediaType,documentId:o.documentId,name:o.mediaName,
            bundleOnly:o.bundleOnly===true,durationMs:o.durationMs,explicitContent:o.explicitContent===true}))};
      }catch(error){
        if(error instanceof https.HttpsError&&['invalid-argument','failed-precondition','not-found'].includes(error.code))return null;
        throw error;
      }
    }));
    const hasMore=selected.length<page.size||page.size===10;
    return {items:items.filter(i=>i!==null),next:hasMore?selected[selected.length-1].id:null};
  },{readOnly:true});
}
import {permitsMusicSample} from './mediaMusicLicense';
