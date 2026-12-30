import {usableGalleryMedia} from './galleryStorageTier';
import * as admin from 'firebase-admin';
import {HttpsError, onCall} from 'firebase-functions/v2/https';
import {sourceVersion} from './campaignSeats';
import {maxBundleFiles} from './avatarBundleLimits';
import {hasSellerFeeConsent} from './sellerFees';
import {hasSaleRights, identityUrl, mediaCurrency, mediaFolders, mediaKey, mediaPrice, MediaType, validMediaId} from './mediaPricing';

type Row = FirebaseFirestore.DocumentData;
type Snapshot = FirebaseFirestore.DocumentSnapshot;
type Entry = {mediaType:MediaType; documentId:string; version:string; bundleOnly:boolean};
const stamp = admin.firestore.FieldValue.serverTimestamp;
const unavailable = () => new HttpsError('aborted','The selected files or bundle have changed.');
const invalid = () => new HttpsError('invalid-argument','Invalid bundle details.');
const ownerOnly = () => new HttpsError('permission-denied','Only the avatar owner can manage bundles.');
const rightsStatement = 'Ich bestätige, dass ich über alle erforderlichen Rechte verfüge, diesen Inhalt einschließlich aller enthaltenen Bestandteile über Hauau wie angegeben anzubieten. Das umfasst die Veröffentlichung und bei einem kostenpflichtigen Angebot auch den Verkauf.';
const scope = (uid:string|undefined, id:unknown) => {
  if (!uid) throw new HttpsError('unauthenticated','Sign in.');
  if (!validMediaId(id)) throw invalid();
  return admin.firestore().collection('avatars').doc(id);
};

function assertOwner(avatar:Snapshot, uid:string) {
  if (!avatar.exists || avatar.get('userId')!==uid || avatar.get('deleting')===true) throw ownerOnly();
}

function memberRights(row:Row, uid:string) {
  if (hasSaleRights(row,uid)) return 'paid';
  return row.rightsReceipt && row.rightsUid===uid && row.rightsAt && ['paid','free'].includes(row.rightsMode) ? 'free' : null;
}

function catalogFile(avatar:Snapshot, type:MediaType, doc:Snapshot) {
  const row=doc.data();
  if (!row || typeof row.url!=='string' || !row.url || row.voiceClone===true) return null;
  if (type==='image' || type==='video') {
    const root=avatar.data()!, urls=[root.avatarImageUrl,root.training?.heroVideoUrl,
      ...(Array.isArray(root.imageUrls)?root.imageUrls:[]),...(Array.isArray(root.videoUrls)?root.videoUrls:[])];
    if (urls.some(url=>typeof url==='string' && url.split('?')[0]===row.url.split('?')[0])) return null;
  }
  const uid=avatar.get('userId'), key=mediaKey([avatar.id,type,doc.id]);
  return {mediaType:type,documentId:doc.id,mediaId:row.id || doc.id,
    name:row.originalFileName || row.id || doc.id, rights:memberRights(row,uid),
    version:sourceVersion({key,sellerId:uid,mediaUrl:identityUrl(row),sourceCreatedAt:doc.createTime!})};
}

export const getAvatarBundleEditor = onCall({region:'us-central1'},async({auth,data})=>{
  const avatar=scope(auth?.uid,data?.avatarId),uid=auth!.uid;
  return avatar.firestore.runTransaction(async tx=>{
    const owner=await tx.get(avatar);
    assertOwner(owner,uid);
    const fields=['storageTier','storageTierOwner','id','url','downloadRotation','originalFileName','voiceClone','rightsUid','rightsMode','rightsReceipt','rightsAt','saleSuspended'];
    const result={maxFiles:maxBundleFiles,next:null as string|null,bundles:[] as Row[],files:[] as Row[]};
    if(data.view==='details'){
      if(!validMediaId(data.id)) throw invalid();
      const doc=await tx.get(avatar.collection('bundles').doc(data.id));
      if(doc.exists) result.bundles.push({id:doc.id,...doc.data()});
      if(!Array.isArray(data.selected) || data.selected.length>maxBundleFiles) throw invalid();
      const rows=new Map<string,{type:MediaType;ref:FirebaseFirestore.DocumentReference}>();
      for(const item of [...(doc.data()?.items ?? []),...data.selected]){
        if(!item || !validMediaId(item.documentId) || !Object.prototype.hasOwnProperty.call(mediaFolders,item.mediaType)) throw invalid();
        const type=item.mediaType as MediaType,ref=avatar.collection(mediaFolders[type]).doc(item.documentId);
        rows.set(ref.path,{type,ref});
      }
      if(rows.size){
        const docs=await tx.getAll(...[...rows.values()].map(item=>item.ref),{fieldMask:fields});
        for(const candidate of await usableGalleryMedia(docs,tx)){
          const file=catalogFile(owner,rows.get(candidate.ref.path)!.type,candidate);
          if(file) result.files.push(file);
        }
      }
      return result;
    }
    if(data.after!=null && !validMediaId(data.after)) throw invalid();
    const type=data.mediaType as MediaType;
    if(data.view==='files' && !Object.prototype.hasOwnProperty.call(mediaFolders,type)) throw invalid();
    if(data.view!=null && data.view!=='bundles' && data.view!=='files') throw invalid();
    const files=data.view==='files',pageSize=20;
    const selection=files ? avatar.collection(mediaFolders[type]).select(...fields):
      avatar.collection('bundles').select('title','price','currency','creditPriceEurCents','revision');
    let query=selection.orderBy(admin.firestore.FieldPath.documentId());
    if(data.after!=null) query=query.startAfter(data.after);
    const page=await tx.get(query.limit(pageSize+1));
    const shown=page.docs.slice(0,pageSize);
    if(page.size>pageSize) result.next=shown[shown.length-1].id;
    for(const doc of files ? await usableGalleryMedia(shown,tx) : shown){
      if(files){
        const file=catalogFile(owner,type,doc);
        if(file) result.files.push(file);
      }else result.bundles.push({id:doc.id,...doc.data()});
    }
    return result;
  },{readOnly:true});
});

function inputItems(value:unknown): Entry[] {
  if (!Array.isArray(value) || value.length<2 || value.length>maxBundleFiles) throw invalid();
  const seen=new Set<string>();
  return value.map(item=>{
    if (!item || !Object.prototype.hasOwnProperty.call(mediaFolders,item.mediaType) || !validMediaId(item.documentId) ||
      typeof item.version!=='string' || typeof item.bundleOnly!=='boolean') throw invalid();
    const key=JSON.stringify([item.mediaType,item.documentId]);
    if (seen.has(key)) throw invalid();
    seen.add(key);
    return {mediaType:item.mediaType,documentId:item.documentId,version:item.version,bundleOnly:item.bundleOnly};
  });
}

function bundleTerms(data:Row) {
  const title=typeof data.title==='string'? data.title.trim():'';
  if (!title || title.length>160 || typeof data.price!=='number' || typeof data.currency!=='string'||!data.currency.trim() ||
      data.creditPriceEurCents!=null && (!Number.isSafeInteger(data.creditPriceEurCents) || data.creditPriceEurCents<=0)) throw invalid();
  const {price}=mediaPrice({price:data.price,currency:data.currency});
  if (price!==data.price) throw invalid();
  return {title,price,currency:mediaCurrency(data.currency).toUpperCase(),
    ...(price>0 && data.creditPriceEurCents!=null && {creditPriceEurCents:data.creditPriceEurCents as number})};
}

export const setAvatarBundle = onCall({region:'us-central1'},async({auth,data})=>{
  const avatar=scope(auth?.uid,data?.avatarId),uid=auth!.uid;
  if (!validMediaId(data?.id) || !Number.isSafeInteger(data.revision) || data.revision<0) throw invalid();
  const ref=avatar.collection('bundles').doc(data.id);
  const retired=avatar.collection('retiredBundles').doc(ref.id);
  const remove=data.remove===true, terms=remove ? null : bundleTerms(data);
  const requested=remove ? [] : inputItems(data.items);
  const signature=mediaKey([uid,JSON.stringify(terms),JSON.stringify(requested)]);
  const profile=avatar.firestore.collection('users').doc(uid);
  return avatar.firestore.runTransaction(async tx=>{
    const [owner,old,seller]=await tx.getAll(avatar,ref,profile);
    assertOwner(owner,uid);
    if (remove && !old.exists) return {removed:true};
    if (!old.exists && (await tx.get(retired)).exists) throw unavailable();
    const revision=old.exists?old.get('revision'):0;
    if (old.exists && !remove && old.get('signature')===signature &&
        revision===data.revision+1) return {id:ref.id,revision};
    if (revision!==data.revision) throw unavailable();
    if (terms && terms.price>0 && (seller.get('sellerDeclaration.version')!=='seller-professional-v1' || !hasSellerFeeConsent(seller.data())))
      throw new HttpsError('failed-precondition','Confirm the professional seller declaration.');
    const prior=(old.data()?.items ?? []) as Entry[];
    const memberRef=(item:Entry)=>avatar.collection(mediaFolders[item.mediaType]).doc(item.documentId);
    const refs=new Map([...prior,...requested].map(item=>{const r=memberRef(item);return [r.path,r] as const;}));
    const docs=refs.size?await tx.getAll(...refs.values()):[];
    const byPath=new Map(docs.map(doc=>[doc.ref.path,doc]));
    const selected=requested.map(entry=>byPath.get(memberRef(entry).path)!);
    if((await usableGalleryMedia(selected,tx)).length!==selected.length)throw unavailable();
    const nextOnly=new Set<string>();
    const items=requested.map((item,index)=>{
      const target=memberRef(item),doc=byPath.get(target.path)!;
      const file=catalogFile(owner,item.mediaType,doc);
      if (!file || item.version!==file.version) throw unavailable();
      if (item.bundleOnly) nextOnly.add(target.path);
      const paid=terms!.price>0;
      if (!file.rights || (paid && file.rights!=='paid')) {
        const consent=data.items[index].declaration;
        if (consent?.accepted!==true || consent?.version!=='media-rights-v1' ||
            typeof consent.text!=='string' || consent.text.length<15 || consent.text.length>1500 ||
            typeof consent.locale!=='string' || !/^[a-z]{2}(?:-[a-zA-Z]+)?$/.test(consent.locale))
          throw new HttpsError('failed-precondition','Confirm the rights for this file.');
        const receipt=profile.collection('mediaDeclarations').doc();
        const rights={rightsUid:uid,rightsReceipt:receipt.id,rightsMode:paid?'paid':'free',rightsAt:stamp()};
        tx.create(receipt,{...rights,accepted:true,version:'media-rights-v1',locale:consent.locale,text:consent.text,
          statement:rightsStatement,source:doc.get('storagePath') || doc.get('url'),url:doc.get('url'),target:target.path});
        tx.update(target,{...rights,saleSuspended:false});
      }
      return {...item,mediaId:file.mediaId};
    });
    for (const doc of docs) {
      if (!doc.exists) continue;
      const active=Array.isArray(doc.get('bundleOnlyIds')) && doc.get('bundleOnlyIds').includes(ref.id);
      const keep=nextOnly.has(doc.ref.path);
      if (active!==keep) tx.update(doc.ref,{bundleOnlyIds:keep ? admin.firestore.FieldValue.arrayUnion(ref.id) :
        admin.firestore.FieldValue.arrayRemove(ref.id)});
    }
    if (remove) {
      tx.delete(ref);
      tx.create(retired,{deletedAt:stamp(),revision});
      return {removed:true};
    }
    const releaseDate=old.data()?.releaseDate ?? (old.createTime?.toDate() ?? new Date()).toISOString().slice(0,10);
    tx.set(ref,{...terms,sellerId:uid,signature,revision:revision+1,items,releaseDate,updatedAt:stamp()});
    return {id:ref.id,revision:revision+1};
  });
});
