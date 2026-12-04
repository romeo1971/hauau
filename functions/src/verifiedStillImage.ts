import * as admin from 'firebase-admin';
import sharp from 'sharp';
import {mediaKey, MediaOffer} from './mediaPricing';
import {sourcePath} from './mediaMoment';

const pngSignature = Buffer.from([137,80,78,71,13,10,26,10]);
const pngChunks = new Set(['IHDR','PLTE','IDAT','IEND','tRNS','bKGD','cHRM','gAMA','iCCP','pHYs','sRGB','sBIT','tIME']);

function standalonePng(data: Buffer) {
  if (!data.subarray(0,8).equals(pngSignature)) return false;
  let at = 8, pixels = false;
  while (at + 12 <= data.length) {
    const length = data.readUInt32BE(at), tag = data.toString('ascii',at+4,at+8);
    if (!pngChunks.has(tag) || (at === 8) !== (tag === 'IHDR')) return false;
    at += 12 + length;
    if (at > data.length) return false;
    if (tag === 'IDAT') pixels = true;
    if (tag === 'IEND') return pixels && length === 0 && at === data.length;
  }
  return false;
}

function standaloneJpeg(data: Buffer) {
  if (data.length < 4 || data.readUInt16BE() !== 0xffd8) return false;
  let at = 2, scan = false, pixels = false;
  while (at < data.length) {
    if (scan) {
      at = data.indexOf(255, at);
      if (at < 0) return false;
    }
    if (data[at++] !== 255) return false;
    while (at < data.length && data[at] === 255) at++;
    const marker = data[at++];
    if (scan && (marker === 0 || (marker >= 0xd0 && marker <= 0xd7))) continue;
    if (marker === 0xd9) return pixels && at === data.length;
    if (at + 2 > data.length) return false;
    const length = data.readUInt16BE(at);
    if (length < 2 || at+length > data.length) return false;
    // Whitelist image coding segments and established image-only application markers.
    // Other application payloads, motion photos and concatenated containers need a declaration.
    if (![0xc0,0xc1,0xc2,0xc3,0xc4,0xda,0xdb,0xdd].includes(marker)) {
      const start = at+2;
      if (!(marker === 0xe0 && data.toString('latin1',start,start+5) === 'JFIF\0' ||
            marker === 0xe2 && data.toString('latin1',start,start+12) === 'ICC_PROFILE\0' ||
            marker === 0xee && data.toString('latin1',start,start+5) === 'Adobe')) return false;
    }
    scan = marker === 0xda;
    if (scan) pixels = true;
    at += length;
  }
  return false;
}

export async function confirmedStillImageBytes(bytes: Buffer) {
  if (!(standalonePng(bytes) || standaloneJpeg(bytes))) return false;
  try {
    const image = sharp(bytes, {failOn:'error', limitInputPixels:50_000_000});
    const metadata = await image.metadata();
    if (!['jpeg','png'].includes(metadata.format ?? '') || (metadata.pages ?? 1) !== 1) return false;
    await image.resize(1,1).raw().toBuffer();
    return true;
  } catch {return false;}
}

const pending = new Map<string,Promise<boolean>>();
let previousInspection = Promise.resolve();

export async function isVerifiedStillImage(offer: Pick<MediaOffer,'mediaType'|'musicRights'|'sellerId'|'avatarId'|'mediaUrl'>, expectedGeneration?: string) {
  if (offer.mediaType !== 'image' || offer.musicRights) return false;
  const path = sourcePath(offer,offer.mediaUrl);
  if (!path) return false;
  const bucket = admin.storage().bucket(), file = bucket.file(path);
  try {
    const [meta] = await file.getMetadata();
    const generation = String(meta.generation ?? ''), size = Number(meta.size);
    if (!generation || (expectedGeneration != null && generation !== expectedGeneration) ||
        !Number.isSafeInteger(size) || size <= 0 || size >= 50*1024*1024) return false;
    const id = mediaKey(['still-image-v1',bucket.name,path]), key = id+':'+generation;
    const busy = pending.get(key);
    if (busy) return busy;
    const cache = admin.firestore().collection('musicImageChecks').doc(id);
    const check = (async () => {
      const prior = await cache.get();
      if (prior.get('generation') === generation) return prior.get('stillImage') === true;
      // Only one original occupies memory at a time per function instance.
      const scan = previousInspection.then(async () => {
        const [bytes] = await bucket.file(path,{generation}).download();
        return confirmedStillImageBytes(bytes);
      });
      previousInspection = scan.then(()=>undefined,()=>undefined);
      const stillImage = await scan;
      if (String((await file.getMetadata())[0].generation) !== generation) return false;
      await cache.set({generation,stillImage});
      return stillImage;
    })();
    pending.set(key,check);
    try {return await check;} finally {pending.delete(key);}
  } catch (error) {
    if (Number((error as {code?:number}).code) === 404) return false;
    throw error;
  }
}
