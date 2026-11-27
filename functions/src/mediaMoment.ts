import * as admin from 'firebase-admin';
import { FileMetadata } from '@google-cloud/storage';
import { https } from 'firebase-functions/v1';
import { createHmac, randomUUID } from 'crypto';
import { storageObjectPath } from './mediaDeletion';

export interface PurchasedAsset {
  avatarId: string; mediaId: string; mediaType: string; mediaUrl: string; mediaName: string;
  price: number; currency: string; documentId?: string; thumbUrl?: string | null; tags?: string[]; sellerId?: string;
  sourceGeneration?: string; sourceCreatedAt?: FirebaseFirestore.Timestamp;
}

export function purchasedMoment(uid: string, id: string, asset: PurchasedAsset, method: 'credits' | 'stripe' | 'free') {
  return {
    id, userId: uid, avatarId: asset.avatarId, type: asset.mediaType, mediaId: asset.mediaId,
    ...(asset.sourceCreatedAt && {sourceCreatedAt:asset.sourceCreatedAt}),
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

async function copyOnce(source: string, destination: string, filename: string, sourceMetadata?: FileMetadata) {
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
      await bucket.file(source, {generation: meta.generation}).copy(file, {
        preconditionOpts: {ifGenerationMatch: 0}, contentType: meta.contentType,
        contentDisposition: `attachment; filename="${filename}"`,
        metadata: {...meta.metadata, firebaseStorageDownloadTokens: token},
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
  await copyOnce(source, stagedPath(orderKey, 'original'), 'original', metadata);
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

export async function copyPurchasedAsset(ref: FirebaseFirestore.DocumentReference, uid: string, asset: PurchasedAsset, stagedOrder?: string) {
  async function copy(url: string, filename: string, slot: 'original' | 'thumbnail') {
    const path = sourcePath(asset, url);
    if (!path) return url;
    const safeName = filename.replace(/[\x00-\x1f/"\\]/g, '_');
    const source = stagedOrder ? stagedPath(stagedOrder, slot) : path;
    const destinationPath = buyerCopyPath(uid, ref.id, asset, filename, slot, stagedOrder);
    let file;
    try {
      file = await copyOnce(source, destinationPath, safeName);
    } catch (error) {
      // After successful delivery the staging copy is released. A later repair
      // may use the seller's object only if it is the exact purchased generation.
      if (!stagedOrder || slot !== 'original' || !asset.sourceGeneration ||
          Number((error as {code?: number}).code) !== 404) throw error;
      file = await copyOnce(path, destinationPath, safeName, await creditSourceMetadata(path, asset.sourceGeneration));
    }
    const [destination] = await file.getMetadata();
    const token = String(destination.metadata?.firebaseStorageDownloadTokens ?? '').split(',')[0];
    if (!token) throw new Error('Missing download token on purchased copy');
    const host = process.env.STORAGE_EMULATOR_HOST || 'https://firebasestorage.googleapis.com';
    return `${host}/v0/b/${file.bucket.name}/o/${encodeURIComponent(file.name)}?alt=media&token=${encodeURIComponent(token)}`;
  }
  const storedUrl = await copy(asset.mediaUrl, asset.mediaName, 'original');
  const thumbUrl = asset.thumbUrl ? await copy(asset.thumbUrl, 'thumbnail', 'thumbnail').catch(() => asset.thumbUrl) : null;
  // Leave the moment pending until CREDIT staging cleanup also succeeds.
  // A retry can resume from the already durable buyer copy after this point.
  if (stagedOrder && asset.sourceGeneration) await releaseCheckoutFiles(stagedOrder);
  await ref.update({storedUrl, thumbUrl, copyPending: false});
  return storedUrl;
}

