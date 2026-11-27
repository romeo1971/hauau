import * as admin from 'firebase-admin';
import {sourcePath} from './mediaMoment';
import {mediaPrice, offerPreviewPath, offerPreviewVersion, validMediaId} from './mediaPricing';

// Deliver only the independently decodable start of each prepared video.
export async function storedVideoPreview(avatar: FirebaseFirestore.DocumentSnapshot, video: FirebaseFirestore.QueryDocumentSnapshot) {
  if (!validMediaId(video.get('id') || video.id)) return null;
  const path = sourcePath({avatarId: avatar.id, sellerId: avatar.get('userId')}, video.get('url'));
  if (!path) return null;
  const bucket = admin.storage().bucket();
  const clip = bucket.file(offerPreviewPath(avatar.id, 'video', video.id));
  try {
    mediaPrice(video.data(), avatar.get('globalPricing.video'));
    const [[original], [preview]] = await Promise.all([bucket.file(path).getMetadata(), clip.getMetadata()]);
    if (!original.generation || !preview.generation || preview.contentType !== 'video/mp4') return null;
    const version = offerPreviewVersion(path, original.generation, video.createTime.toMillis(), 'video');
    if (preview.metadata?.previewVersion !== version) return null;
    const start = Number(preview.metadata?.startBytes), duration = Number(preview.metadata?.duration);
    const codecs = preview.metadata?.codecs;
    if (!Number.isSafeInteger(start) || start <= 0 || start > Number(preview.size) || !codecs || !(duration > 0)) return null;
    const [bytes] = await bucket.file(clip.name, {generation:preview.generation}).download({start:0,end:start-1,validation:false});
    return {documentId:video.id, version, duration, mime:'video/mp4; codecs="' + codecs + '"', head:bytes.toString('base64')};
  } catch (error) {
    if (Number((error as {code?:number}).code) !== 404) console.warn('Prepared video unavailable', (error as {code?:unknown}).code);
    return null;
  }
}
