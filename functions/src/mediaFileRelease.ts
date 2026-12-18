import type { Bucket, CopyOptions, File, FileMetadata } from '@google-cloud/storage';
import { randomUUID } from 'node:crypto';
import { mediaKey } from './mediaPricing';

type Version = {name: string; metadata: FileMetadata};
type Check = (names: string[]) => Promise<Set<string>>;
type OnRestore = (name: string, generation: string, backup: File) => Promise<void>;
const status = (error: unknown) => Number((error as {code?: number}).code);
const maxInvocationMs = 10 * 60 * 1000;

function attributes(meta: FileMetadata): CopyOptions {
  return {contentType: meta.contentType, contentEncoding: meta.contentEncoding,
    contentDisposition: meta.contentDisposition, cacheControl: meta.cacheControl, metadata: meta.metadata};
}

type Backup = {file: File; name: string; generation: string; attributes: CopyOptions};

async function restore(row: Backup, bucket: Bucket) {
  const dest = bucket.file(row.name);
  if ((await dest.exists())[0]) return;
  try {
    await row.file.copy(dest, {...row.attributes, preconditionOpts: {ifGenerationMatch: 0}});
  } catch (error) {
    // A newer object at the destination wins. A duplicate event may have
    // completed restoration and removed its backup.
    if (status(error) !== 412 && !(status(error) === 404 && (await dest.exists())[0])) throw error;
  }
}

// A verified copy survives a process exit between the GCS delete and the
// subsequent Firestore read. Only its creator can delete a source using it.
export async function releaseMediaFiles(bucket: Bucket, event: string[], versions: Version[], check: Check, onRestore?: OnRestore) {
  const prefix = 'protectedMediaCleanup/' + mediaKey(event) + '/';
  const [earlier] = await bucket.getFiles({prefix});
  const rows: Backup[] = [];
  const allowed = versions.length ? await check(versions.map(v => v.name)) : new Set<string>();
  for (const {name, metadata} of versions) {
    if (!allowed.has(name) || !metadata.generation) continue;
    const generation = String(metadata.generation), original = attributes(metadata);
    const file = bucket.file(prefix + randomUUID());
    try {
      // The original download token is restoration data. It must not be
      // installed as a public download token on the private staging object.
      await bucket.file(name, {generation}).copy(file, {
        contentType: 'application/octet-stream', cacheControl: 'private, no-store',
        metadata: {source: name, version: generation, attributes: JSON.stringify(original)},
        preconditionOpts: {ifGenerationMatch: 0},
      });
    } catch (error) {
      if (status(error) === 404) continue;
      throw error;
    }
    rows.push({file, name, generation, attributes: original});
  }

  if (rows.length) {
    const names = rows.map(row => row.name);
    const before = await check(names);
    await Promise.all(rows.filter(row => before.has(row.name)).map(row =>
      bucket.file(row.name, {generation: row.generation}).delete({ignoreNotFound: true})));
    const after = await check(names);
    for (const row of rows) {
      if (before.has(row.name) && !after.has(row.name)) {
        await restore(row, bucket);
        await onRestore?.(row.name, row.generation, row.file);
      }
      await row.file.delete({ignoreNotFound:true});
    }
  }

  let active = false;
  for (const file of earlier) {
    let meta: FileMetadata;
    try { [meta] = await file.getMetadata(); }
    catch (error) { if (status(error) === 404) continue; throw error; }
    const name = meta.metadata?.source, generation = meta.metadata?.version;
    if (typeof name !== 'string' || typeof generation !== 'string') throw Error('Invalid private release record');
    // A missing source with a live reference needs restoration immediately
    // on redelivery, including after a crash in the original invocation.
    if (!(await check([name])).has(name)) {
      await restore({file, name, generation, attributes: JSON.parse(String(meta.metadata?.attributes))}, bucket);
      // A retry can follow a crash after the copy and before the index update.
      await onRestore?.(name, generation, file);
    }
    // Never discard another invocation's safety copy while it can still be
    // between its last check and delete. The retry-enabled trigger sweeps
    // these copies after the maximum function lifetime.
    if (Date.now() - Date.parse(meta.timeCreated || '') < maxInvocationMs) { active = true; continue; }
    await file.delete({ignoreNotFound:true});
  }
  if (active) throw Error('Media release still in progress');
}
