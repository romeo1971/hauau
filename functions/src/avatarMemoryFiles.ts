import {randomUUID} from 'node:crypto';
import {getFirestore, DocumentReference, DocumentSnapshot, FieldValue} from 'firebase-admin/firestore';
import {getStorage} from 'firebase-admin/storage';
import {HttpsError, onCall} from 'firebase-functions/v2/https';
import {Errors, Pinecone} from '@pinecone-database/pinecone';
import {storageObjectPath} from './mediaDeletion';
import {memorySourceId} from './memorySourceVisibility';
import {PineconeService} from './pinecone_service';

type Settings = {size:number; overlap:number; minimum:number};

// Split with the same four-character approximation as the standalone memory worker.
// Extending the last range avoids duplicating its overlap when merging a short tail.
export function fileChunks(text:string, settings:Settings) {
  const chars = Array.from(text.trim()), width = Math.max(2000, settings.size * 4);
  const step = width - Math.min(Math.max(0, settings.overlap * 4), width - 1);
  const ranges: {start:number; end:number}[] = [];
  for (let start=0; start<chars.length; start+=step) {
    const end = Math.min(chars.length, start + width);
    if (end === chars.length && ranges.length && end-start < 4*settings.minimum) {
      ranges[ranges.length-1].end = end;
    } else ranges.push({start,end});
    if (end === chars.length) break;
  }
  return ranges.map(range => chars.slice(range.start, range.end).join(''));
}

function owned(root:DocumentSnapshot, uid:string) {
  if (!root.exists || root.get('userId') !== uid || root.get('deleting') === true) {
    throw new HttpsError('permission-denied','Avatar access denied.');
  }
}

function urls(root:DocumentSnapshot):string[] {
  const list = root.get('textFileUrls');
  return Array.isArray(list) ? list.filter((value):value is string => typeof value === 'string') : [];
}

function selected(root:DocumentSnapshot, path:string, bucket:string) {
  return path === 'avatars/' + root.id + '/texts/profile.txt' ||
    urls(root).some(url => storageObjectPath(url,bucket) === path);
}

function filePath(id:string,uid:string,url:string,bucket:string) {
  const path = storageObjectPath(url,bucket);
  const prefix = ['avatars/' + id + '/texts/', 'users/' + uid + '/uploads/texts/'].find(value => path?.startsWith(value));
  if (!path || !prefix || !path.slice(prefix.length) || path.slice(prefix.length).includes('/')) {
    throw new HttpsError('failed-precondition','Invalid avatar text file.');
  }
  return path;
}

type Revision = {revision:string; key:string; generation:string; confirmed:number; writer:string; leaseUntil:number};
type RetiredRevision = {revision:string; index:string};
const batchSize = 8;
const leaseMs = 90_000;

function embeddingConfiguration(settings: Settings) {
  return memorySourceId(JSON.stringify([settings, process.env.MISTRAL_EMBED_MODEL || 'mistral-embed',
    process.env.EMB_DIM || '1536', process.env.PINECONE_INDEX || 'avatars-index']));
}

async function indexFile(root:DocumentReference, uid:string, path:string, settings:Settings, service:PineconeService) {
  const bucket = getStorage().bucket(), file=bucket.file(path);
  const sourceId=memorySourceId(path), source=root.collection('memorySources').doc(sourceId);
  const [metadata] = await file.getMetadata(), generation=String(metadata.generation);
  const key = memorySourceId(JSON.stringify([metadata.md5Hash || generation, embeddingConfiguration(settings)]));
  const writer = randomUUID();
  const index = process.env.PINECONE_INDEX || 'avatars-index';
  let stagedNamespace: Awaited<ReturnType<PineconeService['memoryNamespace']>> | undefined;
  async function clearRetired(targets:RetiredRevision[]) {
    for (const target of targets) {
      const ns = target.index === index ? (stagedNamespace ??= await service.memoryNamespace(uid,root.id)) :
        new Pinecone({apiKey:process.env.PINECONE_API_KEY!}).index(target.index).namespace(uid+'_'+root.id);
      try {
        await ns.deleteMany({revision:{$eq:target.revision},source_id:{$eq:sourceId}});
      } catch (error) {
        if (!(error instanceof Errors.PineconeNotFoundError)) throw error;
      }
      // A slower cleanup must never acknowledge work queued by a later publish.
      await source.update({cleanup:FieldValue.arrayRemove(target)});
    }
  }
  const claim = await root.firestore.runTransaction(async tx => {
    const [avatar, previous] = await tx.getAll(root,source);
    owned(avatar,uid);
    if (!selected(avatar,path,bucket.name)) throw new HttpsError('aborted','File selection changed.');
    const current=previous.data();
    if (current?.revoked && (!current.removalComplete || current.generation === generation) ||
        current?.generation && BigInt(current.generation) > BigInt(generation)) {
      throw new HttpsError('aborted','File has been removed or replaced.');
    }
    if (current?.key === key && !current.revoked && !current.pending) {
      if (current.generation !== generation) tx.update(source,{generation});
      return {kind:'unchanged' as const,cleanup:(current.cleanup ?? []) as RetiredRevision[]};
    }
    const prior = current?.pending;
    const resume = prior?.key === key;
    if (resume && prior.leaseUntil > Date.now()) throw new HttpsError('aborted','Import already in progress.');
    const pending: Revision = {key, generation, writer, leaseUntil:Date.now()+leaseMs,
      revision:resume ? prior.revision : randomUUID(), confirmed:resume ? prior.confirmed ?? 0 : 0};
    tx.set(source,{uid,path,generation,pending},{merge:true});
    return {...pending, resume, kind:'staged' as const};
  });
  if (claim.kind === 'unchanged') {
    await clearRetired(claim.cleanup);
    return;
  }
  let cleanup:RetiredRevision[];
  try {
    const [bytes] = await bucket.file(path,{generation}).download();
    const chunks=fileChunks(new TextDecoder('utf-8',{fatal:true}).decode(bytes),settings);
    const ns=await service.memoryNamespace(uid,root.id);
    stagedNamespace = ns;
    // Stage under immutable IDs. Readers check the Firestore revision before using a hit.
    for (let i=claim.confirmed; i<chunks.length; i+=batchSize) {
      const part = chunks.slice(i,i+batchSize).map((text,k) => ({text, offset:i+k, id:claim.revision+'-'+(i+k)}));
      // Recover acknowledgement loss between Pinecone's write and our checkpoint.
      const existing: Record<string, unknown> = claim.resume && i === claim.confirmed ? (await ns.fetch(part.map(row=>row.id)).catch(error => {
        if (error instanceof Errors.PineconeNotFoundError) return {records:{}};
        throw error;
      })).records : {};
      const missing = part.filter(row => !existing[row.id]);
      if (missing.length) {
        const vectors = await service.generateTextEmbeddings(missing.map(row=>row.text));
        await ns.upsert(missing.map((row,k) => ({
          id:row.id, values:vectors[k], metadata:{
            source_id:sourceId, revision:claim.revision, text:row.text, file_path:path,
            file_name:path.split('/').pop()!, chunk_index:row.offset, user_id:uid, avatar_id:root.id,
            source:path.endsWith('/profile.txt') ? 'profile' : 'avatar_file',
          },
        })));
      }
      await root.firestore.runTransaction(async tx => {
        const [avatar,state] = await tx.getAll(root,source);
        owned(avatar,uid);
        if (!selected(avatar,path,bucket.name) || state.get('pending.writer') !== writer) {
          throw new HttpsError('aborted','Import was superseded.');
        }
        tx.update(source,{'pending.confirmed':i+part.length,'pending.leaseUntil':Date.now()+leaseMs});
      });
    }
    const [latest] = await file.getMetadata();
    if (String(latest.generation) !== generation) throw new HttpsError('aborted','Text file was replaced.');
    cleanup = await root.firestore.runTransaction(async tx => {
      const [avatar,state]=await tx.getAll(root,source);
      owned(avatar,uid);
      const retired:RetiredRevision[] = state.get('cleanup') ?? [];
      if (state.get('revision') === claim.revision && !state.get('revoked')) return retired;
      if (!selected(avatar,path,bucket.name) || state.get('pending.writer') !== writer) {
        throw new HttpsError('aborted','This import has been superseded.');
      }
      const previous = state.get('revision');
      if (previous) retired.push({revision:previous, index:state.get('index') ?? index});
      tx.set(source,{uid,path,generation,key,index,revision:claim.revision,revoked:false,cleanup:retired,
        pending:FieldValue.delete(),removeRevisions:FieldValue.delete()},{merge:true});
      return retired;
    });
  } catch (error) {
    const discard = await root.firestore.runTransaction(async tx => {
      const state = await tx.get(source);
      if (state.get('pending.writer') === writer) tx.update(source,{'pending.leaseUntil':0});
      return state.get('revision') !== claim.revision && state.get('pending.revision') !== claim.revision;
    });
    // Deletion or replacement can finish while a provider write is still in flight.
    if (discard && stagedNamespace) await stagedNamespace.deleteMany({source_id:{$eq:sourceId},revision:{$eq:claim.revision}});
    throw error;
  }
  await clearRetired(cleanup);
}

async function revokeFile(root:DocumentReference,uid:string,url:string,settings:Settings,service:PineconeService) {
  const bucket=getStorage().bucket(), path=filePath(root.id,uid,url,bucket.name);
  const ownerUpload = path.startsWith('users/');
  if (path === 'avatars/'+root.id+'/texts/profile.txt') throw new HttpsError('invalid-argument','Profile data is managed separately.');
  const sourceId=memorySourceId(path), sources=root.collection('memorySources'), source=sources.doc(sourceId);
  const file=bucket.file(path);
  const [metadata]=await file.getMetadata().catch((error:{code?:number}) => {
    if (error.code === 404) return [null];
    throw error;
  });
  const generation=metadata ? String(metadata.generation) : null;
  const removal=await root.firestore.runTransaction(async tx => {
    const [avatar,state,legacy]=await tx.getAll(root,source,sources.doc('legacy'));
    owned(avatar,uid);
    const files=urls(avatar);
    if (ownerUpload && !files.includes(url) && !(state.get('uid') === uid && state.get('revoked'))) {
      throw new HttpsError('failed-precondition','File is not selected by this avatar.');
    }
    if (!files.includes(url) && selected(avatar,path,bucket.name)) {
      throw new HttpsError('failed-precondition','File selection changed.');
    }
    if (!selected(avatar,path,bucket.name) && state.get('removalComplete') && state.get('revoked') && !generation) return null;
    if (state.get('revoked') && state.get('generation') && generation && state.get('generation') !== generation) {
      throw new HttpsError('aborted','File changed during removal.');
    }
    const retired:RetiredRevision[]=state.get('cleanup') ?? [];
    const revisions:string[]=state.get('removeRevisions') ??
      [...new Set([state.get('revision'),state.get('pending')?.revision,...retired.map(item=>item.revision)].filter(Boolean))];
    tx.set(source,{uid,path,generation:generation ?? state.get('generation') ?? null,
      revoked:true,removalComplete:false,revision:null,removeRevisions:revisions,pending:FieldValue.delete()},{merge:true});
    tx.set(sources.doc('legacy'),{suppressMixed:true},{merge:true});
    // Legacy mixed chunks lack per-file provenance. Restore from each surviving original
    // before reporting completion. A retry resumes via each file's active revision.
    return {revisions,sourceIndexes:[state.get('index'),...retired.map(item=>item.index)].filter(Boolean),
      rebuild:!legacy.get('rebuilt'), remaining:legacy.get('rebuilt') ? [] : files.filter(other => storageObjectPath(other,bucket.name) !== path)};
  });
  if (!removal) return;
  const {revisions,remaining}=removal;
  if (removal.rebuild) {
    const profile = 'avatars/'+root.id+'/texts/profile.txt';
    if ((await bucket.file(profile).exists())[0]) await indexFile(root,uid,profile,settings,service);
  }
  for (const other of new Set(remaining)) {
    const otherPath=filePath(root.id,uid,other,bucket.name);
    if ((await sources.doc(memorySourceId(otherPath)).get()).get('revoked')) continue;
    await indexFile(root,uid,otherPath,settings,service);
  }
  const pc=new Pinecone({apiKey:process.env.PINECONE_API_KEY!});
  const indexes=new Set((await pc.listIndexes()).indexes?.map(index=>index.name));
  const base=process.env.PINECONE_INDEX || 'avatars-index';
  const part=(s:string)=>s.toLowerCase().replace(/[^a-z0-9-]/g,'-').slice(0,24);
  const historical = new Set([base,[base,part(uid),part(root.id)].join('-').slice(0,45),
    process.env.PINECONE_INDEX || 'sunriza',process.env.PINECONE_GLOBAL_INDEX || 'sunriza26-avatar-data']);
  for (const name of new Set([...historical,...removal.sourceIndexes])) {
    if (!indexes.has(name)) continue;
    const index=pc.index(name);
    if (!(await index.describeIndexStats()).namespaces?.[uid+'_'+root.id]) continue;
    const ns=index.namespace(uid+'_'+root.id);
    if (revisions.length) await ns.deleteMany({source_id:{$eq:sourceId},revision:{$in:revisions}});
    if (!historical.has(name)) continue;
    await ns.deleteMany({$and:[{$or:[{source_id:{$exists:false}},{source_id:{$ne:sourceId}}]},{$or:[
      {file_path:{$eq:path}},{file_url:{$eq:url}},
      {$and:[{file_path:{$exists:false}},{file_name:{$eq:path.split('/').pop()!}}]},
    ]}]});
    await ns.deleteMany({$or:[
      {type:{$eq:'meta_summary'}},
      {$and:[{source:{$eq:'app'}},{doc_id:{$exists:true}}]},
      {$and:[{type:{$eq:'text'}},{description:{$eq:'app'}}]},
    ]});
  }
  // Generation precondition protects a new upload to the same historical object path.
  let preserveShared = false;
  if (ownerUpload && generation) {
    // Onboarding historically uploaded before the avatar ID existed. Another
    // avatar of the same owner can still link to the same underlying object.
    const ownedProfiles = await root.parent.where('userId','==',uid).select('textFileUrls').get();
    preserveShared = ownedProfiles.docs.some(other => other.id !== root.id &&
      urls(other).some(value => storageObjectPath(value,bucket.name) === path));
  }
  if (generation && !preserveShared) await file.delete({ifGenerationMatch:generation,ignoreNotFound:true});
  await root.firestore.runTransaction(async tx => {
    const [avatar,state]=await tx.getAll(root,source);
    owned(avatar,uid);
    if (!state.get('revoked')) throw new HttpsError('aborted','File was replaced.');
    const list=urls(avatar), after=list.filter(value=>storageObjectPath(value,bucket.name)!==path);
    const removed=list.length-after.length, updates:Record<string,unknown>={textFileUrls:after};
    if (typeof avatar.get('training.totalFiles.texts')==='number') updates['training.totalFiles.texts']=after.length;
    if (typeof avatar.get('training.totalDocuments')==='number') updates['training.totalDocuments']=Math.max(0,avatar.get('training.totalDocuments')-removed);
    tx.update(root,updates);
    tx.set(source,{removalComplete:true,cleanup:FieldValue.delete()},{merge:true});
    // A concurrently added file may also originate from an old client. A future
    // removal will reconsider any new members before declaring the rebuild complete.
    tx.set(sources.doc('legacy'),{sourceIds:FieldValue.arrayRemove(sourceId),
      ...(after.every(item=>remaining.includes(item)) ? {rebuilt:true} : {})},{merge:true});
  });
}

export const manageAvatarMemoryFiles=onCall({region:'us-central1',timeoutSeconds:540,
  secrets:['MISTRAL_API_KEY','PINECONE_API_KEY']},async ({auth,data})=>{
  if (!auth) throw new HttpsError('unauthenticated','Sign in required.');
  if (typeof data?.avatarId !== 'string' || !data.avatarId || data.avatarId.includes('/')) throw new HttpsError('invalid-argument','Invalid avatar.');
  const root=getFirestore().collection('avatars').doc(data.avatarId), initial=await root.get();
  owned(initial,auth.uid);
  const settings:Settings={size:data.target_tokens ?? 1000,overlap:data.overlap ?? 100,minimum:data.min_chunk_tokens ?? 700};
  if (!Object.values(settings).every(Number.isSafeInteger) || settings.size<1 || settings.overlap<0 ||
      settings.overlap>=settings.size || settings.minimum<1) throw new HttpsError('invalid-argument','Invalid chunk settings.');
  const service=new PineconeService(),bucket=getStorage().bucket();
  if (data.action === 'delete' && typeof data.url === 'string') {
    await revokeFile(root,auth.uid,data.url,settings,service);
  } else if (data.action === 'syncAll') {
    const paths = new Set(urls(initial).map(url=>filePath(root.id,auth.uid,url,bucket.name)));
    const changed = new Set<string>();
    if (data.changedUrls !== undefined) {
      if (!Array.isArray(data.changedUrls)) throw new HttpsError('invalid-argument','Invalid text file list.');
      for (const url of data.changedUrls) {
        const path = filePath(root.id,auth.uid,url,bucket.name);
        if (!paths.has(path)) throw new HttpsError('aborted','File selection changed.');
        changed.add(path);
      }
    }
    const ledger = root.collection('memorySources').doc('legacy');
    const run = randomUUID();
    const configuration = embeddingConfiguration(settings);
    const oldPaths = await root.firestore.runTransaction(async tx => {
      const [avatar, state] = await tx.getAll(root,ledger);
      owned(avatar,auth.uid);
      if (JSON.stringify(urls(avatar)) !== JSON.stringify(urls(initial))) throw new HttpsError('aborted','File selection changed.');
      tx.set(ledger,{syncRun:run},{merge:true});
      // Missing coverage, interrupted sync and an explicit retry recheck all selected files.
      if (!data.changedUrls || state.get('syncRun') || state.get('configuration') !== configuration) return null;
      const covered = state.get('sourceIds');
      return Array.isArray(covered) ? new Set(covered) : null;
    });
    const sourceIds = Array.from(paths,memorySourceId);
    const work = new Set([...paths].filter(path=>!oldPaths?.has(memorySourceId(path)) || changed.has(path)));
    const profile = 'avatars/'+root.id+'/texts/profile.txt';
    if ((await bucket.file(profile).exists())[0]) work.add(profile);
    for (const path of work) await indexFile(root,auth.uid,path,settings,service);
    await root.firestore.runTransaction(async tx=>{
      const [current,state]=await tx.getAll(root,ledger);
      owned(current,auth.uid);
      if (state.get('syncRun') !== run || JSON.stringify(urls(initial)) !== JSON.stringify(urls(current))) {
        throw new HttpsError('aborted','File selection changed.');
      }
      tx.set(ledger,{suppressMixed:true,rebuilt:true,sourceIds,configuration,syncRun:FieldValue.delete()},{merge:true});
    });
  } else if (data.action === 'sync') {
    const path=data.url ? filePath(root.id,auth.uid,data.url,bucket.name) : 'avatars/'+root.id+'/texts/profile.txt';
    if (!selected(initial,path,bucket.name)) throw new HttpsError('failed-precondition','Unpublished file.');
    await indexFile(root,auth.uid,path,settings,service);
  } else throw new HttpsError('invalid-argument','Invalid file action.');
  return {complete:true};
});
