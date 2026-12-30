import * as admin from 'firebase-admin';
import { FileMetadata } from '@google-cloud/storage';
import { https } from 'firebase-functions/v1';
import { createHmac, randomUUID } from 'crypto';
import {isMusicLicenseSchema} from './mediaMusicLicense';
import { storageObjectPath } from './mediaDeletion';
import {validMediaId} from './mediaPricing';
import {libraryPage,registerLibraryOriginal,savedLibraryOriginal} from './libraryDelivery';

export interface PurchasedAsset {
  avatarId: string; mediaId: string; mediaType: string; mediaUrl: string; mediaName: string; explicitContent?:boolean;
  price: number; currency: string; documentId?: string; thumbUrl?: string | null; tags?: string[]; sellerId?: string;
  sourceGeneration?: string; sourceCreatedAt?: FirebaseFirestore.Timestamp;
  musicRights?:{sourceGeneration?:string};
  musicLicense?:{schema:string}|null;
  paymentMethod?: string;
}

export function purchasedMoment(uid: string, id: string, asset: PurchasedAsset, method: 'credits' | 'stripe' | 'free' | 'ghost') {
  return {
    id, userId: uid, avatarId: asset.avatarId, type: asset.mediaType, mediaId: asset.mediaId,
    ...(asset.sourceCreatedAt && {sourceCreatedAt:asset.sourceCreatedAt}),...(asset.explicitContent&&{explicitContent:true}),
    documentId: asset.documentId ?? asset.mediaId, originalUrl: asset.mediaUrl, storedUrl: asset.mediaUrl, originalFileName: asset.mediaName,
    sellerId: asset.sellerId ?? null, copyPending: true, price: asset.price, currency: asset.currency, paymentMethod: method, tags: asset.tags ?? [],
    thumbUrl: asset.thumbUrl ?? null, acquiredAt: Date.now(), downloadCount: 0, maxDownloads: 5,
  };
}

export function sourcePath(asset: Pick<PurchasedAsset, 'avatarId' | 'sellerId'>, value: string) {
  const path = storageObjectPath(value, admin.storage().bucket().name);
  if (!path) return null;
  const sellerUpload = asset.sellerId && path.startsWith(`users/${asset.sellerId}/uploads/`);
  return path.startsWith(`avatars/${asset.avatarId}/`) || sellerUpload ? path : null;
}

export function creditSourcePath(asset: PurchasedAsset) {
  const path = sourcePath(asset, asset.mediaUrl);
  if (!path && storageObjectPath(asset.mediaUrl, admin.storage().bucket().name) !== null) {
    throw new https.HttpsError('failed-precondition', 'Media original outside seller storage');
  }
  return path;
}

export const managedOriginal = (asset: PurchasedAsset) => sourcePath(asset, asset.mediaUrl) != null;
export const missingPaidOriginal='Die Originaldatei fehlt. Der Verkäufer kann sie in der Mediengalerie des Avatars hochladen und danach zum Verkauf anbieten.';

async function copyOnce(source: string, destination: string, filename: string, sourceMetadata?: FileMetadata,
    licenseSchema?:string, recoveryId?:string) {
  const bucket = admin.storage().bucket();
  const file = bucket.file(destination);
  if (!(await file.exists())[0]) {
    try {
      const meta = sourceMetadata ?? (await bucket.file(source).getMetadata())[0];
      // Simultaneous deliveries of the same staged generation must return the
      // same buyer link, including a retry while the first response is pending.
      const stagingToken = source.startsWith('protectedMediaCheckout/') && meta.metadata?.firebaseStorageDownloadTokens;
      const token = typeof stagingToken === 'string' && stagingToken
        ? createHmac('sha256', stagingToken).update(destination).digest('hex') : randomUUID();
      const metadata:NonNullable<FileMetadata['metadata']>={...meta.metadata};
      if (recoveryId) metadata.historicalRecovery = recoveryId;
      if(isMusicLicenseSchema(licenseSchema)){
        delete metadata.firebaseStorageDownloadTokens;
        if(licenseSchema==='gema-single-v1'){
          metadata['TDM-Reservation']='1';
          metadata['TDM-Policy']='https://www.gema.de/de/w/text-and-data-mining-vorbehalt-ki';
        }
      }else metadata.firebaseStorageDownloadTokens=token;
      await bucket.file(source, {generation: meta.generation}).copy(file, {
        preconditionOpts: {ifGenerationMatch: 0}, contentType: meta.contentType,
        contentDisposition: `attachment; filename="${filename}"`,
        metadata,
      });
    } catch (error) {
      const code = Number((error as {code?: number}).code);
      // Concurrent delivery may have created the destination and released
      // its staging copy between the existence check and the rewrite.
      if ((code !== 412 && code !== 404) || !(await file.exists())[0]) throw error;
    }
  }
  return file;
}

const stagedPath = (orderKey: string, slot: string) => `protectedMediaCheckout/${orderKey}/${slot}`;

export async function stageCheckoutOriginal(asset: PurchasedAsset, orderKey: string, metadata?: FileMetadata) {
  const source = sourcePath(asset, asset.mediaUrl);
  if (!source) return false;
  const expected=asset.musicRights?.sourceGeneration;
  if(expected){
    metadata=metadata??await creditSourceMetadata(source,expected);
    if(String(metadata.generation)!==expected)throw new https.HttpsError('failed-precondition','Originaldatei seit der Rechteerklärung geändert.');
  }else if(!asset.musicRights && asset.mediaType==='image'){
    metadata=metadata??await creditSourceMetadata(source);
    const {isVerifiedStillImage}=await import('./verifiedStillImage');
    const image={...asset,mediaType:'image' as const,sellerId:asset.sellerId??'',musicRights:undefined};
    if(!await isVerifiedStillImage(image,String(metadata.generation)))
      throw new https.HttpsError('failed-precondition','Rechte dieser Bilddatei müssen bestätigt werden.');
  }
  await copyOnce(source, stagedPath(orderKey, 'original'), 'original', metadata,asset.musicLicense?.schema);
  const thumb = asset.thumbUrl && sourcePath(asset, asset.thumbUrl);
  if (thumb) await copyOnce(thumb, stagedPath(orderKey, 'thumbnail'), 'thumbnail').catch(() => undefined);
  return true;
}

export async function creditSourceMetadata(path: string, expectedGeneration?: string) {
  try {
    const [metadata] = await admin.storage().bucket().file(path).getMetadata();
    if (metadata.generation && (!expectedGeneration || String(metadata.generation) === expectedGeneration)) return metadata;
  } catch (error) {
    if (Number((error as {code?: number}).code) !== 404) throw error;
  }
  throw new https.HttpsError('failed-precondition', 'Media original changed or unavailable');
}

export async function releaseCheckoutFiles(orderKey: string) {
  const bucket = admin.storage().bucket();
  await Promise.all(['original','thumbnail'].map(slot => bucket.file(stagedPath(orderKey, slot)).delete({ignoreNotFound:true})));
}

function buyerCopyPath(uid: string, momentId: string, asset: PurchasedAsset,
    filename: string, slot: 'original' | 'thumbnail', stagedOrder?: string) {
  const safeName = filename.replace(/[\x00-\x1f/"\\]/g, '_');
  const copyId = asset.sourceGeneration && stagedOrder ? `${momentId}_${stagedOrder}` : momentId;
  return `users/${uid}/moments/${asset.avatarId}/${copyId}_${slot}_${safeName}`;
}

export function invoicePreviewPath(uid: string, momentId: string, asset: PurchasedAsset, stagedOrder?: string) {
  if (asset.thumbUrl && sourcePath(asset, asset.thumbUrl)) return buyerCopyPath(uid, momentId, asset, 'thumbnail', 'thumbnail', stagedOrder);
  if (asset.mediaType === 'image' && sourcePath(asset, asset.mediaUrl)) return buyerCopyPath(uid, momentId, asset, asset.mediaName, 'original', stagedOrder);
  return undefined;
}

// A damaged buyer file is never overwritten or accepted as purchase proof.
// The copied GCS generation is pinned, and retries use the same protected path.
export async function recoverPurchasedCopy(source:string, target:string, original:FileMetadata, name:string, recoveryId?:string) {
  const file=await copyOnce(source,target,name.replace(/[\x00-\x1f/"\\]/g,'_'),original,undefined,recoveryId);
  const [meta]=await file.getMetadata();
  if (!meta.generation || recoveryId && meta.metadata?.historicalRecovery !== recoveryId ||
      !original.crc32c || original.crc32c!==meta.crc32c ||
      Number(original.size)!==Number(meta.size) || original.md5Hash && original.md5Hash!==meta.md5Hash) {
    throw Error('Recovered buyer copy differs from original');
  }
  return {meta,url:buyerDownloadUrl(file.bucket.name,file.name,meta)};
}

function buyerDownloadUrl(bucket:string,path:string,meta:FileMetadata) {
  const token=String(meta.metadata?.firebaseStorageDownloadTokens ?? '').split(',')[0];
  if (!token) throw new Error('Missing download token on purchased copy');
  const host=process.env.STORAGE_EMULATOR_HOST || 'https://firebasestorage.googleapis.com';
  return `${host}/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media&token=${encodeURIComponent(token)}`;
}

// The receipt and the deletion of its recovery marker commit together.
// Claim a failed attempt before cleanup, including an uncertain commit reply.
async function discardHistoricalCopy(job:FirebaseFirestore.DocumentReference, expired=false) {
  const data = await job.firestore.runTransaction(async tx => {
    const pending = await tx.get(job);
    if (!pending.exists) return;
    if (!pending.get('cancelled')) tx.update(job,{cancelled:true});
    return pending.data()!;
  });
  if (!data) return;
  const {uid,avatarId} = data;
  if (!validMediaId(uid) || !validMediaId(avatarId)) throw Error('Invalid historical recovery');
  const target = 'users/'+uid+'/moments/'+avatarId+'/verified/recovery-'+job.id;
  const bucket = admin.storage().bucket();
  try {
    const [meta] = await bucket.file(target).getMetadata();
    if (meta.metadata?.historicalRecovery !== job.id || !meta.generation ||
        meta.crc32c !== data.crc32c || Number(meta.size) !== data.size ||
        data.md5Hash && meta.md5Hash !== data.md5Hash) {
      throw Error('Historical recovery copy changed');
    }
    await bucket.file(target,{generation:meta.generation}).delete({ignoreNotFound:true});
  } catch (error) {
    if (Number((error as {code?:number}).code) !== 404) throw error;
    // A copy whose response timed out could still arrive after the first read.
    if (!expired) return;
  }
  await job.delete();
}

export async function reconcileHistoricalCopies(now:number) {
  const due = admin.firestore().collection('pendingHistoricalCopies')
    .where('until','<=',now).orderBy('until').limit(25);
  let page = await due.get();
  let failures = 0;
  while (!page.empty) {
    for (const row of page.docs) {
      try { await discardHistoricalCopy(row.ref,true); }
      catch { failures++; }
    }
    if (page.size < 25) break;
    page = await due.startAfter(page.docs[page.size-1]).get();
  }
  if (failures) throw Error(`Historical recovery cleanup pending: ${failures}`);
}

// Some older server receipts predate automatic buyer copies. After a token
// rotation, deliver the verified purchased bytes, never the new seller token.
export async function recoverRetiredLink(receipt:FirebaseFirestore.DocumentSnapshot,requested:string) {
  const row=receipt.data(), buyer=receipt.ref.parent.parent;
  if (!row || !buyer || buyer.parent.path!=='users' || receipt.ref.parent.id!=='purchased_media' ||
      !validMediaId(row.avatarId) || row.cartOrder || row.deliveryEvidenceVersion===1 ||
      !requested || requested!==(row.delivery?.mediaUrl || row.mediaUrl || row.originalUrl)) return;
  const sellerId=row.delivery?.sellerId ?? row.sellerId;
  const path=sourcePath({avatarId:row.avatarId,sellerId:validMediaId(sellerId)?sellerId:undefined},requested);
  if (!path) return;
  const token=new URL(requested).searchParams.get('token');
  if (!token) return;
  const [meta]=await admin.storage().bucket().file(path).getMetadata();
  if (String(meta.metadata?.firebaseStorageDownloadTokens || '').split(',').includes(token)) return;
  const generation=row.restoredSourceGeneration ?? row.delivery?.sourceGeneration;
  if (!meta.generation || !meta.crc32c || (generation ? String(meta.generation)!==String(generation)
      : !(Date.parse(meta.timeCreated || '')<=receipt.createTime!.toMillis()))) {
    throw new https.HttpsError('failed-precondition','Purchased source changed');
  }
  // Keep the seller-erasure repair path separate. A failed interactive
  // recovery must never remove a purchase that another process protected.
  const db=receipt.ref.firestore, erasing=db.doc('accountErasures/'+buyer.id);
  const job=db.collection('pendingHistoricalCopies').doc();
  const target='users/'+buyer.id+'/moments/'+row.avatarId+'/verified/recovery-'+job.id;
  await db.runTransaction(async tx=>{
    const [active,erasure]=await tx.getAll(receipt.ref,erasing);
    if (erasure.exists || !active.exists) throw new https.HttpsError('permission-denied','Account unavailable');
    if (!active.updateTime?.isEqual(receipt.updateTime!)) throw new https.HttpsError('aborted','Purchase changed');
    tx.create(job,{uid:buyer.id,avatarId:row.avatarId,until:Date.now()+20*60_000,
      size:Number(meta.size),crc32c:meta.crc32c,...(meta.md5Hash&&{md5Hash:meta.md5Hash})});
  });
  try {
    const {url}=await recoverPurchasedCopy(path,target,meta,String(row.mediaName || receipt.id),job.id);
    await db.runTransaction(async tx=>{
      const [active,erasure,pending]=await tx.getAll(receipt.ref,erasing,job);
      if (erasure.exists || !active.exists) throw new https.HttpsError('permission-denied','Account unavailable');
      if (!pending.exists || pending.get('cancelled') || !active.updateTime?.isEqual(receipt.updateTime!)) {
        throw new https.HttpsError('aborted','Purchase changed');
      }
      tx.update(receipt.ref,{storedUrl:url});
      tx.delete(job);
    });
    return url;
  } catch (error) {
    await discardHistoricalCopy(job);
    throw error;
  }
}

export async function copyPurchasedAsset(ref: FirebaseFirestore.DocumentReference, uid: string, asset: PurchasedAsset, stagedOrder?: string,
    verifiedOriginal?: FileMetadata) {
  let downloadPage:string|undefined;
  async function copy(url: string, filename: string, slot: 'original' | 'thumbnail') {
    const path = sourcePath(asset, url);
    if (!path) return url;
    const safeName = filename.replace(/[\x00-\x1f/"\\]/g, '_');
    const source = stagedOrder ? stagedPath(stagedOrder, slot) : path;
    const destinationPath = buyerCopyPath(uid, ref.id, asset, filename, slot, stagedOrder);
    let file;
    try {
      file = await copyOnce(source, destinationPath, safeName,
        slot === 'original' && !stagedOrder ? verifiedOriginal : undefined);
    } catch (error) {
      // After successful delivery the staging copy is released. A later repair
      // may use the seller's object only if it is the exact purchased generation.
      if (!stagedOrder || slot !== 'original' || Number((error as {code?: number}).code) !== 404) throw error;
      const current=await creditSourceMetadata(path,asset.sourceGeneration);
      if(!asset.sourceGeneration){
        const saved=await savedLibraryOriginal(uid,ref.id);
        if(!saved?.md5Hash||saved.md5Hash!==current.md5Hash||saved.size!==Number(current.size))throw error;
      }
      file = await copyOnce(path, destinationPath, safeName, current);
    }
    const [destination] = await file.getMetadata();
    if (slot === 'original' && verifiedOriginal &&
        (!verifiedOriginal.crc32c || verifiedOriginal.crc32c !== destination.crc32c ||
        Number(verifiedOriginal.size) !== Number(destination.size) ||
        verifiedOriginal.md5Hash && verifiedOriginal.md5Hash !== destination.md5Hash)) {
      throw Error('Historical original and buyer copy differ');
    }
    if(slot==='original'&&stagedOrder&&(asset.price>0 || asset.paymentMethod==='ghost')){
      const original=await file.bucket.file(source).getMetadata().then(([m])=>m).catch(async error=>{
        if(Number((error as {code?:number}).code)!==404)throw error;
        const saved=await savedLibraryOriginal(uid,ref.id);
        if(saved?.basis==='checkout_original'&&saved.path===file.name)return saved;
        if(!asset.sourceGeneration)throw error;
        return creditSourceMetadata(path,asset.sourceGeneration);
      });
      if(!original.md5Hash||original.md5Hash!==destination.md5Hash||Number(original.size)!==Number(destination.size))
        throw Error('Kaufkopie weicht vom bestätigten Original ab.');
      downloadPage=libraryPage(await registerLibraryOriginal(uid,ref.id,file.name,destination,filename,'checkout_original',0,5,undefined,stagedOrder));
    }
    return buyerDownloadUrl(file.bucket.name,file.name,destination);
  }
  const storedUrl = await copy(asset.mediaUrl, asset.mediaName, 'original');
  const thumbUrl = asset.thumbUrl ? await copy(asset.thumbUrl, 'thumbnail', 'thumbnail').catch(() => asset.thumbUrl) : null;
  // Leave the moment pending until CREDIT staging cleanup also succeeds.
  // A retry can resume from the already durable buyer copy after this point.
  if (stagedOrder && asset.sourceGeneration) await releaseCheckoutFiles(stagedOrder);
  // Storage finalization removes late copies under the erased buyer's prefix.
  // Never publish the token back into a retained purchase receipt.
  await ref.firestore.runTransaction(async tx=>{
    if((await tx.get(ref.firestore.doc('accountErasures/'+uid))).get('erasePersonalData')===true) {
      throw new https.HttpsError('permission-denied','Account unavailable');
    }
    tx.update(ref,{storedUrl,thumbUrl,copyPending:false,...(downloadPage&&{downloadPage})});
  });
  return storedUrl;
}

