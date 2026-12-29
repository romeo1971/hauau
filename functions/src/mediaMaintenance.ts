import type { Bucket, File } from '@google-cloud/storage';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import {thumbnailUrl} from './imageThumbnail';
import {repairDownloadUrl} from './avatarMediaRevocation';
import type { DocumentData, DocumentReference, DocumentSnapshot } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { storageObjectPath } from './mediaDeletion';
import { mediaFolders, validMediaId } from './mediaPricing';

export async function mediaDocuments(avatar: DocumentReference) {
  const collections = await Promise.all(Object.values(mediaFolders).map(name => avatar.collection(name).get()));
  return collections.flatMap(rows => rows.docs);
}

function sameVersion(expected: DocumentSnapshot, current: DocumentSnapshot) {
  return current.exists && !!current.updateTime && !!expected.updateTime?.isEqual(current.updateTime);
}

// Maintenance uses the actual document reference, including for legacy records whose
// embedded ID or type differs. A concurrent edit or document recreation wins.
export async function updateUnchanged(row: DocumentSnapshot, fields: DocumentData) {
  return row.ref.firestore.runTransaction(async tx => {
    if (!sameVersion(row, await tx.get(row.ref))) return false;
    tx.update(row.ref, fields);
    return true;
  });
}

export function avatarImageObject(url: unknown, bucket: string, avatar: string, declared?: unknown) {
  const path = storageObjectPath(url, bucket);
  const prefix = `avatars/${avatar}/images/`;
  if (!path || !path.startsWith(prefix) || (declared != null && declared !== path)) return null;
  const name = path.slice(prefix.length);
  return name && !name.includes('/') && name !== '.' && name !== '..' ? path : null;
}

// A signed link and a Firebase URL can still identify the same paid original.
// Leave genuine custom thumbnails alone and pin the source while rendering.
export async function repairImageThumbnail(row:DocumentSnapshot,bucket:Bucket) {
  if(row.ref.parent.id!=='images')return false;
  const path=avatarImageObject(row.get('url'),bucket.name,row.ref.parent.path.split('/')[1],row.get('storagePath'));
  const thumb=row.get('thumbUrl');
  if(!path||thumb&&storageObjectPath(thumb,bucket.name)!==path)return false;
  const original=bucket.file(path);
  try{
    const [{generation}]=await original.getMetadata();
    if(!generation)return false;
    const [buf]=await bucket.file(path,{generation}).download();
    const picture=sharp(buf);
    const {width,height}=await picture.metadata();
    if(!width||!height)return false;
    const aspectRatio=width<height?9/16:16/9;
    const cropW=Math.min(width,Math.round(height*aspectRatio));
    const cropH=Math.min(height,Math.round(width/aspectRatio));
    const jpeg=await picture.extract({left:Math.floor((width-cropW)/2),top:Math.floor((height-cropH)/2),
      width:cropW,height:cropH}).resize(720).jpeg({quality:80}).toBuffer();
    if((await original.getMetadata())[0].generation!==generation)return false;
    return await publishImageThumbnail(row,bucket,jpeg,aspectRatio);
  }catch(error){
    if(Number((error as {code?:number}).code)===404)return false;
    throw error;
  }
}

export async function publishImageThumbnail(row: DocumentSnapshot, bucket: Bucket, jpeg: Buffer, aspectRatio: number) {
  const nonce=randomUUID();
  const file = bucket.file(`${row.ref.parent.path}/thumbs/${row.id}_${nonce}.jpg`);
  await file.save(jpeg, {contentType:'image/jpeg', preconditionOpts:{ifGenerationMatch:0},
    metadata:{cacheControl:'private,no-store'}});
  // Capture the upload response. A later metadata lookup could see a replacement.
  const generation = file.metadata.generation;
  let writeAttempted = false;
  try {
    if (!generation) return false;
    const thumbUrl = thumbnailUrl(row.ref.parent.path.split('/')[1], row.id, nonce, String(generation));
    return await row.ref.firestore.runTransaction(async tx => {
      if (!sameVersion(row, await tx.get(row.ref))) return false;
      tx.update(row.ref, {thumbUrl, aspectRatio, thumbnailLocator:thumbUrl, thumbnailSource:row.get('url')});
      // A retry or a lost commit response cannot prove the first write failed.
      writeAttempted = true;
      return true;
    });
  } finally {
    if (!writeAttempted && generation) {
      await file.delete({ifGenerationMatch:generation, ignoreNotFound:true});
    }
  }
}

// Only the profile's ordered imageUrls represent an owner's publication choice.
// Gallery rows and objects in Storage include paid originals and training files.
export async function restoreSelectedProfileCover(avatar: DocumentSnapshot, bucket: Bucket, createdUrl?: string) {
  if (!avatar.exists) return 'noImageFound';
  const current = avatar.get('avatarImageUrl');
  const urls = avatar.get('imageUrls');
  if (!Array.isArray(urls)) return 'noImageFound';
  const selected = urls.filter((url): url is string => typeof url === 'string' && !!url.trim());
  if (!selected.length) return 'noImageFound';
  if (createdUrl !== undefined && (current || selected[0] !== createdUrl)) return 'unchanged';

  function ownedPath(url: string) {
    const object = storageObjectPath(url, bucket.name);
    const owner = avatar.get('userId');
    return object && (object.startsWith(`avatars/${avatar.id}/images/`) ||
      (validMediaId(owner) && object.startsWith(`users/${owner}/uploads/`))) ? object : null;
  }
  if (current && createdUrl === undefined) {
    // External and separately chosen legacy covers are kept as published.
    const object = typeof current === 'string' && ownedPath(current);
    if (!object || (await fetch(current, {method:'HEAD', redirect:'error'}).catch(() => null))?.ok) return 'ok';
  }
  for (const selectedUrl of selected) {
    let replacement = selectedUrl;
    if (createdUrl === undefined) {
      const object = ownedPath(selectedUrl);
      if (object) {
        const source = bucket.file(object);
        if (!(await source.exists())[0]) continue;
        // Repair expired links only for an explicitly selected, owner-scoped object.
        if (!(await fetch(selectedUrl, {method:'HEAD', redirect:'error'}).catch(() => null))?.ok) {
          replacement = await repairDownloadUrl(source);
        }
      } else if (!/^https?:\/\//i.test(selectedUrl)) continue;
    }
    return await updateUnchanged(avatar, {avatarImageUrl:replacement, updatedAt:Date.now()}) ? 'setFromProfile' : 'changed';
  }
  return 'noImageFound';
}

export function needsVideoPoster(row: DocumentSnapshot, bucket: string) {
  const url = row.get('url');
  const thumb = row.get('thumbUrl');
  if (typeof url !== 'string' || !url) return false;
  if (!thumb) return true;
  const path = storageObjectPath(thumb, bucket);
  return [url, row.get('trimSourceUrl'), row.get('trimOriginalUrl')].some(source =>
    source === thumb || (!!path && storageObjectPath(source, bucket) === path));
}

export async function attachVideoPoster(row: DocumentSnapshot, signed: string, aspectRatio: number, bucket: string) {
  return row.ref.firestore.runTransaction(async tx => {
    const current = await tx.get(row.ref);
    if (!current.exists || !row.createTime?.isEqual(current.createTime!) ||
        current.get('url') !== row.get('url') || !needsVideoPoster(current, bucket)) return false;
    tx.update(row.ref, {thumbUrl: signed, aspectRatio: current.get('aspectRatio') || aspectRatio});
    return true;
  });
}

export async function repairOriginalName(row: DocumentSnapshot, bucket: string) {
  const previous = row.get('originalFileName');
  if (previous != null && (typeof previous !== 'string' || previous.trim())) return;
  const url = row.get('trimOriginalUrl') || row.get('cropOriginalUrl') ||
    row.get('trimSourceUrl') || row.get('cropSourceUrl') || row.get('url');
  if (typeof url !== 'string' || !url) return;
  let object = storageObjectPath(url, bucket);
  if (!object) {
    try { object = decodeURIComponent(new URL(url).pathname); } catch { return; }
  }
  const name = object.split('/').pop();
  if (!name || (row.ref.parent.id === 'videos' && (/\/videos\/revisions\//.test(object) || historicTrim(name)))) return;
  return await updateUnchanged(row, {originalFileName: name}) ? name : undefined;
}

function historicTrim(name: string) {
  return /^(?:\d+_trim(?:med)?|trim(?:med)?_\d+)\.mp4$/i.test(name);
}

function matchesDocumentThumb(relative: string, row: DocumentSnapshot) {
  return [row.id, row.get('id')].filter(validMediaId).some(id => {
    if (relative.startsWith(id + '/')) return /^[^/]+\.(?:png|jpe?g|webp)$/i.test(relative.slice(id.length + 1));
    if (!relative.startsWith(id + '_')) return false;
    return /^(?:\d+(?:_[a-z0-9]*)?|[a-z0-9]{20}|(?:custom_)?[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\.(?:png|jpe?g|webp)$/i.test(relative.slice(id.length + 1));
  });
}

function soleDocumentThumb(files: File[], prefix: string, row: DocumentSnapshot, others: DocumentSnapshot[], bucket: string) {
  const candidates = files.filter(file => matchesDocumentThumb(file.name.slice(prefix.length), row));
  if (candidates.length !== 1) return;
  const file = candidates[0];
  const relative = file.name.slice(prefix.length);
  // Current client crop/generation writers publish the pointer after the upload.
  // A storage listing cannot tell whether that writer has finished.
  if (!relative.includes('/') && /_[a-z0-9]{20}\.(?:jpe?g|png)$/i.test(relative)) return;
  const created = Date.parse(file.metadata.timeCreated || '');
  if (!row.createTime || !Number.isFinite(created) || created < row.createTime.toMillis()) return;
  if (others.some(other => {
    if (other.ref.path === row.ref.path) return false;
    const collection = other.ref.parent.id;
    if ((collection === 'documents' || collection === 'media') && matchesDocumentThumb(relative, other)) return true;
    const covers = other.get('coverImages');
    const urls = [other.get('url'), other.get('thumbUrl')];
    if (Array.isArray(covers)) for (const cover of covers) urls.push(cover?.url, cover?.thumbUrl);
    return urls.some(url => storageObjectPath(url, bucket) === file.name);
  })) return;
  return file;
}

export async function repairDocumentThumbs(avatar: DocumentReference, bucket: Bucket, documents: DocumentSnapshot[]) {
  const missing = documents.filter(row => row.ref.parent.id === 'documents' && row.get('url') && !row.get('thumbUrl'));
  if (!missing.length) return 0;
  const prefix = `avatars/${avatar.id}/documents/thumbs/`;
  const [files] = await bucket.getFiles({prefix});
  const repairs: {row: DocumentSnapshot; thumbUrl: string}[] = [];
  for (const row of missing) {
    const candidate = soleDocumentThumb(files, prefix, row, documents, bucket.name);
    if (!candidate) continue;
    const thumbUrl = await repairDownloadUrl(candidate);
    repairs.push({row, thumbUrl});
  }
  let fixed = 0;
  for (let start = 0; start < repairs.length; start += 100) {
    const batch = repairs.slice(start, start + 100);
    fixed += await avatar.firestore.runTransaction(async tx => {
      const collections = await Promise.all([...Object.values(mediaFolders), 'media', 'voiceClone'].map(name =>
        tx.get(avatar.collection(name).select('id', 'url', 'thumbUrl', 'coverImages'))));
      const owners = collections.flatMap(collection => collection.docs);
      const currentByPath = new Map(owners.map(owner => [owner.ref.path, owner]));
      let changed = 0;
      for (const {row, thumbUrl} of batch) {
        const current = currentByPath.get(row.ref.path);
        if (!current || !sameVersion(row, current) || !soleDocumentThumb(files, prefix, current, owners, bucket.name)) continue;
        tx.update(row.ref, {thumbUrl});
        changed++;
      }
      return changed;
    });
  }
  return fixed;
}

function profileVideoUrls(profile: DocumentSnapshot, bucket: string) {
  const list = profile.get('videoUrls');
  const urls = new Map<string, string>();
  for (const url of [...(Array.isArray(list) ? list : []), profile.get('training.heroVideoUrl')]) {
    const object = storageObjectPath(url, bucket);
    if (object && typeof url === 'string') urls.set(object, url);
  }
  return urls;
}

type MissingVideo = { id: string; prefixId: string; object: string; url: string; originalFileName: string; createdAt: number };

export async function repairVideoDocuments(profile: DocumentSnapshot, bucket: Bucket) {
  const avatar = profile.ref;
  const prefix = `avatars/${avatar.id}/videos/`;
  const candidates: MissingVideo[] = [];
  let skipped = 0;
  for (const [object, url] of profileVideoUrls(profile, bucket.name)) {
    const name = object.slice(prefix.length);
    if (!object.startsWith(prefix) || !/^[^/]+\.(?:mp4|mov|webm|m4v|mkv|avi|mpg|mpeg|3gp)$/i.test(name)
        || historicTrim(name)) { skipped++; continue; }
    const file = bucket.file(object);
    let metadata;
    try { [metadata] = await file.getMetadata(); } catch (error) {
      if (Number((error as {code?: number}).code) !== 404) throw error;
      skipped++; continue;
    }
    const fields = metadata.metadata || {};
    const parts = /^([^_]+)_(.+)$/.exec(name);
    const prefixId = parts?.[1] || '';
    // Profile uploads can allocate the document ID independently of the filename.
    // Only the old timestamp naming convention provides a fallback without metadata.
    const id = fields.mediaId ?? (/^\d+$/.test(prefixId) ? prefixId : undefined);
    if (!validMediaId(id) || /^__.*__$/.test(id) || (fields.type != null && fields.type !== 'video')) {
      skipped++; continue;
    }
    const timestamp = Number(/^(\d+)(?:-|$)/.exec(id)?.[1]);
    const createdAt = Number.isSafeInteger(timestamp) ? timestamp : Date.parse(metadata.timeCreated || '');
    if (!Number.isFinite(createdAt)) { skipped++; continue; }
    candidates.push({id, prefixId, object, url, createdAt,
      originalFileName: typeof fields.originalFileName === 'string' && fields.originalFileName.trim()
        ? fields.originalFileName : parts?.[2] || name});
  }

  const claims = new Map<string, number>();
  for (const item of candidates) {
    for (const id of new Set([item.id, item.prefixId].filter(Boolean))) claims.set(id, (claims.get(id) || 0) + 1);
  }
  const unique = candidates.filter(item => claims.get(item.id) === 1 && (!item.prefixId || claims.get(item.prefixId) === 1));
  skipped += candidates.length - unique.length;
  const created: MissingVideo[] = [];
  for (let start = 0; start < unique.length; start += 100) {
    const batch = unique.slice(start, start + 100);
    const committed = await avatar.firestore.runTransaction(async tx => {
      if (!sameVersion(profile, await tx.get(avatar))) return [];
      const owners = await Promise.all([...Object.values(mediaFolders), 'media', 'voiceClone'].map(collection =>
        tx.get(avatar.collection(collection).select('id', 'url', 'storagePath', 'trimSourceUrl', 'trimOriginalUrl'))));
      const occupiedIds = new Set<string>();
      const occupiedPaths = new Set<string>();
      for (const row of owners.flatMap(collection => collection.docs)) {
        if (['videos', 'media'].includes(row.ref.parent.id)) {
          for (const key of [row.id, row.get('id')]) if (validMediaId(key)) occupiedIds.add(key);
        }
        const stored = row.get('storagePath');
        if (typeof stored === 'string') occupiedPaths.add(stored);
        for (const value of [row.get('url'), row.get('trimSourceUrl'), row.get('trimOriginalUrl')]) {
          const path = storageObjectPath(value, bucket.name);
          if (path) occupiedPaths.add(path);
        }
      }
      const additions = batch.filter(item => !occupiedIds.has(item.id) && !occupiedIds.has(item.prefixId) && !occupiedPaths.has(item.object));
      for (const item of additions) {
        tx.create(avatar.collection('videos').doc(item.id), {
          mediaCreatedAt: FieldValue.serverTimestamp(),
          id: item.id, avatarId: avatar.id, type: 'video', url: item.url, storagePath: item.object,
          createdAt: item.createdAt, originalFileName: item.originalFileName, tags: ['video'],
        });
      }
      return additions;
    });
    created.push(...committed);
    skipped += batch.length - committed.length;
  }
  return {created, skipped};
}
