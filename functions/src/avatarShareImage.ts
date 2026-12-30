import * as admin from 'firebase-admin';
import {onDocumentWritten} from 'firebase-functions/v2/firestore';
import sharp from 'sharp';
import {isLiveAvatar} from './avatarPublication';
import {storageObjectPath} from './mediaDeletion';
import {avatarImageObject} from './mediaMaintenance';
import {mediaKey} from './mediaPricing';
import {projectPublicAvatar} from './publicAvatarDirectory';
import {activeAccountOwners} from './stripeAccountOwner';
import {profileForViewer} from './profileStorageTier';

type Doc = FirebaseFirestore.DocumentSnapshot;
type Tx = FirebaseFirestore.Transaction;
const edge = 600;
const maxBytes = 300_000;

// Only the explicitly published profile picture, including the directory's
// first-photo fallback. Never fetch a client-supplied URL over HTTP.
function hero(avatar: Doc, data=avatar.data()) {
  if (!isLiveAvatar(avatar) || avatar.ref.parent.path !== 'avatars') return null;
  const url = projectPublicAvatar(avatar.id, data)?.avatarImageUrl;
  if (!url) return null;
  const owner = avatar.get('userId') as string;
  const bucket = admin.storage().bucket();
  const path = storageObjectPath(url, bucket.name);
  if (!path || Buffer.byteLength(path) > 1024 || /[\r\n\\]/.test(path) ||
      path.split('/').some(part => !part || part === '.' || part === '..')) return null;
  const ownUpload = path.startsWith('users/' + owner + '/uploads/images/') && path.split('/').length === 5;
  const original = path.startsWith(avatar.ref.path + '/') &&
    /^avatar_[0-9]+\.jpe?g$/i.test(path.slice(avatar.ref.path.length + 1));
  if (!ownUpload && !original && !avatarImageObject(url, bucket.name, avatar.id)) return null;
  const key = mediaKey(['share-jpeg-600-v1',bucket.name,avatar.id,owner,path,String(avatar.get('publicationEpoch') ?? '')]);
  return {bucket,path,owner,key,url};
}

function missing(error: unknown) {
  return Number((error as {code?:number})?.code) === 404;
}

async function source(avatar: Doc) {
  const photo = hero(avatar,await profileForViewer(avatar));
  if (!photo) return null;
  try {
    const [meta] = await photo.bucket.file(photo.path).getMetadata();
    const bytes = Number(meta.size);
    if (!meta.generation || !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > 50 * 1024 * 1024 ||
        (meta.contentEncoding && meta.contentEncoding !== 'identity') ||
        (meta.contentType && !/^(?:image\/(?:jpeg|jpg|webp|png|gif|avif|heif|heic|tiff)|application\/octet-stream)(?:;|$)/i.test(meta.contentType)) ||
        (meta.metadata?.ownerUid && meta.metadata.ownerUid !== photo.owner) ||
        (meta.metadata?.storageOwner && meta.metadata.storageOwner !== photo.owner)) return null;
    const version = mediaKey([photo.key,String(meta.generation)]);
    return {...photo,version,generation:meta.generation};
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

type Source = NonNullable<Awaited<ReturnType<typeof source>>>;
async function allowed(tx: Tx, avatar: Doc, photo: Source) {
  const latest = await tx.get(avatar.ref);
  return hero(latest,await profileForViewer(latest,tx))?.key === photo.key &&
    (await activeAccountOwners(avatar.ref.firestore,[photo.owner],tx)).has(photo.owner);
}

export async function avatarShareImageVersion(avatar: Doc): Promise<string|null> {
  const photo = await source(avatar);
  if (!photo) return null;
  const live = await avatar.ref.firestore.runTransaction(tx => allowed(tx,avatar,photo),{readOnly:true});
  return live ? photo.version : null;
}

async function render(photo: Source): Promise<Buffer|null> {
  let bytes: Buffer;
  try {
    [bytes] = await photo.bucket.file(photo.path,{generation:photo.generation}).download();
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
  try {
    const image = sharp(bytes,{limitInputPixels:80_000_000,failOn:'error'});
    const {format} = await image.metadata();
    if (!format || !['jpeg','png','webp','gif','heif','avif','tiff'].includes(format)) return null;
    // Apply EXIF orientation before cropping. Re-encoding without metadata
    // drops the original tags, including location, from the public JPEG.
    const rgb = await image.rotate().resize(edge,edge,{fit:'cover',position:'centre'})
      .flatten({background:'#ffffff'}).toColourspace('srgb').raw().toBuffer();
    for (const quality of [86,74,58,40]) {
      const jpeg = await sharp(rgb,{raw:{width:edge,height:edge,channels:3}})
        .jpeg({quality,optimiseCoding:true}).toBuffer();
      if (jpeg.length <= maxBytes) return jpeg;
    }
  } catch {
    // Corrupt or unsupported uploads must never fall back to the original.
  }
  return null;
}

// The cache lives below the avatar, outside client-readable collections.
// One slot bounds storage across edits and the normal recursive delete owns it.
const slot = (avatar: Doc) => avatar.ref.collection('sharePreview').doc('hero');
const rendering = new Map<string,Promise<Buffer|null>>();
export async function avatarShareImage(avatar: Doc, version: string): Promise<Buffer|null> {
  if (!/^[a-f0-9]{64}$/.test(version)) return null;
  const photo = await source(avatar);
  if (!photo || photo.version !== version) return null;
  return loadImage(avatar,photo);
}

async function loadImage(avatar: Doc, photo: Source): Promise<Buffer|null> {
  const {version} = photo;
  const db = avatar.ref.firestore, cache = slot(avatar);
  const previous = await db.runTransaction(async tx => {
    if (!await allowed(tx,avatar,photo)) return null;
    return tx.get(cache);
  },{readOnly:true});
  if (!previous) return null;
  const saved = previous.get('jpeg');
  if (previous.get('version') === version && Buffer.isBuffer(saved) && saved.length <= maxBytes) return saved;
  let task = rendering.get(version);
  if (!task) {
    task = render(photo).finally(() => rendering.delete(version));
    rendering.set(version,task);
  }
  const jpeg = await task;
  if ((await source(avatar))?.version !== version) return null;
  return db.runTransaction(async tx => {
    if (!await allowed(tx,avatar,photo)) return null;
    const now = await tx.get(cache);
    // A replacement may have finished while the previous source rendered.
    if (now.exists && (!previous.updateTime || !now.updateTime?.isEqual(previous.updateTime))) {
      return now.get('version') === version ? jpeg : null;
    }
    if (!jpeg) {
      if (now.exists) tx.delete(cache);
      return null;
    }
    tx.set(cache,{version,jpeg});
    return jpeg;
  });
}

export const prepareAvatarShareImage = onDocumentWritten({
  document:'avatars/{avatarId}',region:'us-central1',memory:'512MiB',concurrency:2,retry:true,
},async event => {
  if (!event.data) return;
  const {before,after} = event.data;
  const old = hero(before), next = hero(after);
  if (old?.key === next?.key && old?.url === next?.url) return;
  // Delayed triggers reconcile the current photo, never an old event payload.
  const latest = await after.ref.get();
  if (!after.exists && latest.exists) return;
  const photo = await source(latest);
  if (photo) {
    await loadImage(latest,photo);
    return;
  }
  await latest.ref.firestore.runTransaction(async tx => {
    const current = await tx.get(latest.ref);
    if (current.exists && (!latest.updateTime || !current.updateTime?.isEqual(latest.updateTime))) return;
    const ref = slot(current);
    if ((await tx.get(ref)).exists) tx.delete(ref);
  });
});
