import { authorizeAvatar } from './avatarHttpAccess';
import {memorySourceId, rawFileGuards} from './memorySourceVisibility';
import {fileChunks, importSettings} from './avatarMemoryFiles';
import {getStorage} from 'firebase-admin/storage';
import {FieldValue} from 'firebase-admin/firestore';
import {storageObjectPath} from './mediaDeletion';
import {randomUUID} from 'node:crypto';
import {Errors, Pinecone} from '@pinecone-database/pinecone';
import { HttpsError, onRequest } from 'firebase-functions/v2/https';
import { PineconeService } from './pinecone_service';

export const avatarMemoryInsert = onRequest({
  region: 'us-central1',
  cors: true,
  invoker: 'public',
  secrets: ['MISTRAL_API_KEY', 'PINECONE_API_KEY'],
  timeoutSeconds: 540,
  memory: '512MiB',
}, async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const {
      user_id,
      avatar_id,
      full_text,
      source,
      file_name,
    } = req.body || {};

    if (!user_id || !avatar_id || typeof full_text !== 'string' || !full_text.trim()) {
      res.status(400).json({ error: 'user_id, avatar_id und full_text erforderlich' });
      return;
    }

    const access = await authorizeAvatar(req, res, user_id, avatar_id);
    if (!access) return;

    const settings = importSettings(req.body, true);
    const parts = fileChunks(full_text, settings);
    const defaults = settings.size === 500 && settings.overlap === 0 && settings.minimum === 1;
    const indexName = process.env.PINECONE_INDEX || 'avatars-index';
    const pinecone = new PineconeService();
    const documentId = memorySourceId(JSON.stringify([user_id, avatar_id, source, file_name, full_text,
      ...(defaults ? [] : [settings])]));
    const namespace = `${user_id}_${avatar_id}`;
    const root = access.avatar.ref, sources = root.collection('memorySources');
    const path = typeof req.body.file_path === 'string' && req.body.file_path ||
      (req.body.file_url && storageObjectPath(req.body.file_url, getStorage().bucket().name));
    const name = typeof file_name === 'string' && file_name || (path && path.split('/').pop());
    const origin = typeof source === 'string' && source || 'app';
    const sourceId = memorySourceId(JSON.stringify(['direct', documentId, path || null]));
    const entry = sources.doc(sourceId);
    const metadata = {type:'text', userId:user_id, avatar_id, description:origin, contentType:'text/plain', uploadDate:new Date().toISOString(),
      originalFileName:name || 'memory_insert', tags:[avatar_id], size:full_text.length,
      source_id:sourceId, legacy_mixed:origin === 'app', ...(name && {file_name:name}), ...(path && {file_path:path})};
    const guards = rawFileGuards(metadata).map(key => sources.doc(key));
    const epochIn = async (tx: FirebaseFirestore.Transaction) => {
      const [avatar, erasure] = await tx.getAll(root, root.firestore.collection('accountErasures').doc(user_id));
      if (erasure.exists || avatar.get('userId') !== user_id || avatar.get('deleting')) return null;
      if (origin === 'app' && (await tx.get(sources.doc('legacy'))).get('suppressMixed')) return null;
      if (path) {
        const managed = await tx.get(sources.doc(memorySourceId(path)));
        if (managed.get('uid') === user_id && (managed.get('revoked') || managed.get('revision'))) return null;
      }
      const fences = guards.length ? await tx.getAll(...guards) : [];
      return Math.max(0, ...fences.filter(doc => doc.get('uid') === user_id).map(doc => Number(doc.get('epoch')) || 0));
    };
    const writer = randomUUID();
    const marker = root.collection('imports').doc(writer);
    type Retired = {index:string; revision:string};
    const claim = await root.firestore.runTransaction(async tx => {
      const epoch = await epochIn(tx);
      if (epoch === null) return {status:409} as const;
      const key = memorySourceId(JSON.stringify([sourceId, epoch, indexName]));
      const state = await tx.get(entry);
      if (state.exists && state.get('uid') !== user_id) return {status:409} as const;
      const cleanup:Retired[] = state.get('cleanup') ?? [];
      if (state.get('leaseUntil') > Date.now()) return {status:202} as const;
      const staging = state.get('staging'), stagedIndex = state.get('stagingIndex');
      const resume = staging && stagedIndex === indexName && state.get('stagingKey') === key &&
        !state.get('revoked') && Number.isSafeInteger(state.get('offset')) &&
        state.get('offset') >= 0 && state.get('offset') < parts.length;
      if (staging && !resume && staging !== state.get('revision')) {
        for (const index of stagedIndex ? [stagedIndex] : state.get('removeIndexes') ?? []) {
          cleanup.push({index,revision:staging});
        }
      }
      if (state.get('key') === key && state.get('index') === indexName && state.get('revision') &&
          state.get('count') === parts.length && !state.get('revoked')) {
        if (staging) tx.update(entry,{staging:FieldValue.delete(), stagingKey:FieldValue.delete(),
          stagingIndex:FieldValue.delete(),writer:FieldValue.delete(),cleanup});
        return {status:200,cleanup} as const;
      }
      // Returning to a previously retired index needs fresh IDs. A late
      // deletion of its previous edition must never erase the new one.
      const revision = resume ? staging : writer;
      const offset = resume ? state.get('offset') : 0;
      const legacyId = resume ? state.get('legacyId') === true : !state.exists && !epoch && !path;
      // Claim the erasure barrier in the same transaction as the first batch.
      tx.create(marker, {until:Date.now()+540_000});
      // Remember the target before the first write, including a lost response
      // followed by a configuration change and complete avatar erasure.
      tx.set(entry, {uid:user_id, writer, leaseUntil:Date.now()+540_000, staging:revision, offset, legacyId,
        stagingKey:key, stagingIndex:indexName, cleanup,
        removeIndexes:FieldValue.arrayUnion(indexName)}, {merge:true});
      return {status:201, key, epoch, revision, offset, legacyId, cleanup} as const;
    });
    if (claim.status === 409) { res.status(409).json({error:'Import superseded'}); return; }
    if (claim.status === 202) { res.set('Retry-After','2').status(202).json({status:'pending',ok:false}); return; }
    let retired = claim.cleanup;
    if (claim.status === 201) {
      const {epoch, revision, key} = claim;
      const owns = (row:FirebaseFirestore.DocumentSnapshot) => row.get('writer') === writer &&
        row.get('staging') === revision && row.get('stagingKey') === key && row.get('stagingIndex') === indexName;
      let written = claim.offset > 0;
      let superseded = false;
      let target: Awaited<ReturnType<typeof pinecone.memoryNamespace>> | undefined;
      try {
        target = await pinecone.memoryNamespace(user_id, avatar_id);
        for (let offset = claim.offset; offset < parts.length; offset += 8) {
          const batch = parts.slice(offset, offset + 8);
          const embeddings = await pinecone.generateTextEmbeddings(batch);
          const current = await root.firestore.runTransaction(async tx => {
            if (await epochIn(tx) !== epoch || !owns(await tx.get(entry))) return false;
            tx.update(marker,{until:Date.now()+540_000});
            return true;
          });
          if (!current) { superseded = true; break; }
          // The remote write can succeed even when its acknowledgement is lost.
          written = true;
          await target.upsert(batch.map((text, i) => ({
            // Preserve the historical ID for requests without a separate file path.
            id: claim.legacyId && offset + i === 0 ? documentId : revision + '-' + (offset + i),
            values: embeddings[i],
            metadata: {...metadata, text, chunk_index:offset + i, raw_generation:epoch, revision},
          })));
          const next = offset + batch.length;
          const published = await root.firestore.runTransaction(async tx => {
            const state = await tx.get(entry);
            if (await epochIn(tx) !== epoch || !owns(state)) return null;
            const cleanup:Retired[] = state.get('cleanup') ?? [];
            if (next === parts.length) {
              const previous = state.get('revision'), index = state.get('index');
              if (previous && index && index !== indexName) cleanup.push({index,revision:previous});
              tx.update(entry,{key, offset:next, revision, index:indexName, count:next, revoked:false, cleanup, leaseUntil:0,
                staging:FieldValue.delete(), stagingKey:FieldValue.delete(), stagingIndex:FieldValue.delete()});
            } else tx.update(entry,{offset:next, leaseUntil:Date.now()+540_000});
            return cleanup;
          });
          if (!published) { superseded = true; break; }
          retired = published;
        }
      } finally {
        const revoked = await root.firestore.runTransaction(async tx => {
          const state = await tx.get(entry);
          const retired = (written || superseded) && (await epochIn(tx) !== epoch ||
            (state.get('revision') !== revision && state.get('staging') !== revision));
          if (state.get('writer') === writer) tx.update(entry, {leaseUntil:0});
          return retired;
        });
        if (revoked) {
          superseded = true;
          if (target) await target.deleteMany({source_id:{$eq:sourceId},revision:{$eq:revision}});
        }
        await marker.delete();
      }
      if (superseded) { res.status(409).json({error:'Import superseded'}); return; }
    }

    for (const task of retired) {
      try {
        const index = new Pinecone({apiKey:process.env.PINECONE_API_KEY!}).index(task.index);
        await index.namespace(namespace).deleteMany({source_id:{$eq:sourceId},revision:{$eq:task.revision}});
      } catch (error) {
        if (!(error instanceof Errors.PineconeNotFoundError)) throw error;
      }
      await entry.update({cleanup:FieldValue.arrayRemove(task)});
    }

    res.status(200).json({
      namespace,
      inserted: parts.length,
      index_name: indexName,
      model: process.env.MISTRAL_EMBED_MODEL || 'mistral-embed',
    });
  } catch (error: any) {
    if (error instanceof HttpsError && ['invalid-argument','resource-exhausted'].includes(error.code)) {
      res.status(error.code === 'invalid-argument' ? 400 : 413).json({error:'Invalid import size or settings'});
      return;
    }
    console.warn('Memory import did not complete');
    res.status(503).json({ error: 'Memory import incomplete; retry' });
  }
});

