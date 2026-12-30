import {galleryMediaUsable} from './galleryStorageTier';
import * as admin from 'firebase-admin';
import {HttpsError, onCall} from 'firebase-functions/v2/https';
import {identityUrl, mediaFolders, mediaKey, MediaType, runMediaTransaction, sourceVersion, validMediaId} from './mediaPricing';
import {currentMusicRights, musicClaim, musicRightsSchema} from './musicRightsDeclaration';
import {sourcePath} from './mediaMoment';
import {storageObjectPath,verifyPendingTrack} from './mediaDeletion';
import {inspectStoredTrack,maxSingleMs,trackTooLong} from './trackDuration';

export const verifyGalleryTrack = onCall({region:'us-central1', memory:'512MiB', concurrency:2, timeoutSeconds:120},async ({auth,data}) => {
  if (!auth) throw new HttpsError('unauthenticated','Sign in.');
  if (!validMediaId(data?.avatarId) || !validMediaId(data?.documentId) || typeof data?.url!=='string') {
    throw new HttpsError('invalid-argument','Invalid upload.');
  }
  await verifyPendingTrack(admin.firestore(),admin.storage().bucket(),auth.uid,data.avatarId,data.documentId,data.url);
  return {verified:true};
});

export const manageMediaMusicRights = onCall({region:'us-central1',memory:'512MiB',concurrency:2,timeoutSeconds:120}, async ({auth, data}) => {
  if (!auth) throw new HttpsError('unauthenticated', 'Sign in.');
  const {avatarId, documentId, expectedUrl, action} = data ?? {};
  const mediaType = data?.mediaType as MediaType;
  if (!validMediaId(avatarId) || !validMediaId(documentId) || typeof expectedUrl !== 'string' ||
      !expectedUrl || !Object.prototype.hasOwnProperty.call(mediaFolders, mediaType) ||
      (action !== 'get' && action !== 'set')) throw new HttpsError('invalid-argument', 'Invalid media reference.');
  const db = admin.firestore();
  const avatar = db.doc('avatars/' + avatarId);
  const media = avatar.collection(mediaFolders[mediaType]).doc(documentId);
  const receipts = db.collection('users').doc(auth.uid).collection('musicRightsDeclarations');
  const requested = action === 'set' ? musicClaim(data.declaration, mediaType) : null;
  let inspected: {path:string; generation:string} | undefined;
  return runMediaTransaction(db, async tx => {
    const [owner, snapshot] = await tx.getAll(avatar, media);
    if (!owner.exists || owner.get('userId') !== auth.uid || owner.get('deleting') === true) {
      throw new HttpsError('permission-denied', 'Only the current avatar owner can declare music rights.');
    }
    if (!snapshot.exists) throw new HttpsError('not-found', 'Media not found.');
    if(requested && !await galleryMediaUsable(snapshot,tx))throw new HttpsError('failed-precondition','Premium media locked.');
    const raw = snapshot.data()!;
    if (expectedUrl !== raw.url) throw new HttpsError('aborted', 'The source file changed.');
    const key = mediaKey([avatarId, mediaType, documentId]);
    const version = sourceVersion({key, sellerId: auth.uid, mediaUrl: identityUrl(raw), sourceCreatedAt: snapshot.createTime!});
    const path = raw.storagePath || identityUrl(raw);
    const bucketName = admin.app().options.storageBucket;
    const managedPath = bucketName ? sourcePath({avatarId, sellerId:auth.uid}, raw.url) : null;
    if (bucketName && !managedPath && storageObjectPath(raw.url,bucketName) != null) {
      throw new HttpsError('failed-precondition','Original file outside this seller’s storage.');
    }
    let generation: string | null = null;
    let size = 0;
    if (managedPath) {
      try {
        const [metadata] = await admin.storage().bucket().file(managedPath).getMetadata();
        if (!metadata.generation) throw new HttpsError('failed-precondition','Missing original version.');
        generation = String(metadata.generation);
        size = Number(metadata.size);
      } catch (error) {
        if (Number((error as {code?:number}).code) === 404) throw new HttpsError('not-found','Original file not found.');
        throw error;
      }
    }
    const existing = currentMusicRights(raw.musicRights, auth.uid, version, mediaType, path);
    const current = existing && (existing.sourceGeneration ?? null) === generation ? existing : null;
    const source = {sourceVersion: version, sourcePath: path, sourceGeneration: generation};
    if (!requested) return {...source, declaration: current};
    // Older editors did not submit society names when editing the rest of the same declaration.
    const claim={...requested,...(requested.kind===current?.kind&&current.societies&&data.declaration.societies===undefined&&{societies:current.societies}),
      ...(requested.kind===current?.kind&&current.societyRegistered!==undefined&&requested.societyRegistered===undefined&&{societyRegistered:current.societyRegistered}),
      ...(requested.kind==='noMusic'&&current?.kind==='noMusic'&&current.territories&&data.declaration.territories===undefined&&{territories:current.territories})};
    if (data.sourceVersion !== version || data.sourcePath !== path || (data.sourceGeneration ?? null) !== generation) {
      throw new HttpsError('aborted', 'The source file changed.');
    }
    if (claim.usage==='musicTrack' || claim.usage==='musicVideo') {
      if ((claim.durationMs ?? 0) > maxSingleMs) throw trackTooLong();
      if (!generation || !managedPath) throw new HttpsError('failed-precondition','Verified original required.');
      if (inspected?.generation!==generation || inspected.path!==managedPath) {
        await inspectStoredTrack(admin.storage().bucket(),managedPath,generation,size,claim.usage==='musicVideo');
        inspected = {path:managedPath,generation};
      }
    }
    if (current && JSON.stringify(musicClaim(current, mediaType)) === JSON.stringify(musicClaim(claim,mediaType))) {
      return {...source, declaration: current};
    }
    if ((data.previousReceiptId ?? null) !== (current?.receiptId ?? null)) {
      throw new HttpsError('aborted', 'The declaration changed.');
    }
    const receipt = receipts.doc();
    const declaration = {...claim, schema: musicRightsSchema, uid: auth.uid, sourceVersion: version, receiptId: receipt.id,
      ...(generation && {sourceGeneration:generation})};
    const entry = {...declaration, sourcePath: path, at: admin.firestore.FieldValue.serverTimestamp()};
    tx.create(receipt, {...entry, target: media.path, previousReceiptId: current?.receiptId ?? null});
    tx.update(media, {musicRights: entry});
    return {...source, declaration};
  });
});
