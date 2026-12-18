import {createHash, randomUUID} from 'node:crypto';
import {getFirestore, DocumentReference, DocumentSnapshot, FieldValue} from 'firebase-admin/firestore';
import {getStorage} from 'firebase-admin/storage';
import {CallableRequest, HttpsError, onCall} from 'firebase-functions/v2/https';
import {Errors, Pinecone} from '@pinecone-database/pinecone';
import {storageObjectPath} from './mediaDeletion';
import {memorySourceId} from './memorySourceVisibility';
import {PineconeService} from './pinecone_service';
import {reserveOwnerStorage} from './ownerStorage';

type Settings = {size:number; overlap:number; minimum:number};
const maxCharacters = 5_000_000;
const maxChunks = 5120;

export function importSettings(data:Record<string,unknown>, direct=false):Settings {
  const size=data.target_tokens ?? (direct ? 500 : 1000);
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 200 || size > 2000) {
    throw new HttpsError('invalid-argument','Invalid chunk size.');
  }
  const limit=Math.floor(size * 40 / 100);
  const overlap=data.overlap ?? (direct ? 0 : Math.min(100,limit));
  const minimum=data.min_chunk_tokens ?? (direct ? 1 : Math.min(700,size));
  if (typeof overlap !== 'number' || !Number.isSafeInteger(overlap) || overlap<0 || overlap>limit ||
      typeof minimum !== 'number' || !Number.isSafeInteger(minimum) || minimum<1 || minimum>size) {
    throw new HttpsError('invalid-argument','Invalid chunk settings.');
  }
  return {size,overlap,minimum};
}

function oversized() {
  return new HttpsError('resource-exhausted','Memory import too large.');
}

// Split with the same four-character approximation as the standalone memory worker.
// Extending the last range avoids duplicating its overlap when merging a short tail.
export function fileChunks(text:string, settings:Settings) {
  importSettings({target_tokens:settings.size, overlap:settings.overlap, min_chunk_tokens:settings.minimum});
  if (text.length > maxCharacters*2) throw oversized();
  if (text.length > maxCharacters) {
    let count=0;
    for (const _point of text) if (++count>maxCharacters) throw oversized();
  }
  const source=text.trim(), width=Math.max(2000, settings.size*4);
  const step=width-settings.overlap*4;
  // Keep only UTF-16 offsets of code point boundaries we actually need.
  const starts:number[]=[], ends:number[]=[];
  let count=0, cursor=0;
  for (const point of source) {
    if (count%step===0) starts.push(cursor);
    cursor+=point.length;
    if (++count>=width && (count-width)%step===0) ends.push(cursor);
  }
  const chunks:string[]=[];
  for (const [i,start] of starts.entries()) {
    const end=ends[i] ?? source.length;
    if (end===source.length && i>0 && count-i*step<4*settings.minimum) {
      chunks[i-1]=source.slice(starts[i-1]);
    } else {
      if (chunks.length>=maxChunks) throw oversized();
      chunks.push(source.slice(start,end));
    }
    if (end===source.length) break;
  }
  return chunks;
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

function profileVersion(avatar:DocumentSnapshot) {
  return memorySourceId(JSON.stringify(['firstName','lastName','nickname','birthDate','deathDate','calculatedAge']
    .map(field=>avatar.get(field))));
}

// The client supplies only the local UTC offsets for displaying each calendar date.
// Both the text and its version come from a single committed owner snapshot.
function profileBytes(avatar:DocumentSnapshot, offsets:unknown) {
  if (!Array.isArray(offsets) || offsets.length!==2 ||
      offsets.some(value=>!Number.isSafeInteger(value) || Math.abs(value)>14*60)) {
    throw new HttpsError('invalid-argument','Invalid date offsets.');
  }
  const date = (field:string,offset:number) => {
    const raw=avatar.get(field);
    if (raw==null) return;
    const value=typeof raw==='string' ? Date.parse(raw) : typeof raw==='number' ? raw : raw.toMillis();
    const local=new Date(value+offset*60_000);
    if (!Number.isFinite(local.getTime())) throw new HttpsError('failed-precondition','Invalid profile date.');
    return [String(local.getUTCDate()).padStart(2,'0'),String(local.getUTCMonth()+1).padStart(2,'0'),local.getUTCFullYear()].join('.');
  };
  const name=[avatar.get('firstName'),avatar.get('lastName')].filter(Boolean).join(' ').trim();
  const nickname=avatar.get('nickname'), age=avatar.get('calculatedAge');
  const birth=date('birthDate',offsets[0]), death=date('deathDate',offsets[1]);
  return Buffer.from([name && 'Name: '+name,nickname && 'Spitzname: '+nickname,
    birth && 'Geburtsdatum: '+birth,death && 'Sterbedatum: '+death,age!=null && 'Alter (berechnet): '+age]
    .filter(Boolean).join('\n'));
}

async function saveProfile(request:CallableRequest, initial:DocumentSnapshot, run:string, path:string) {
  const uid=request.auth!.uid, root=initial.ref, version=profileVersion(initial);
  const bytes=profileBytes(initial,request.data.profileDateOffsets);
  const file=getStorage().bucket().file(path);
  const [previous]=await file.getMetadata().catch((error:{code?:number})=>{
    if (error.code===404) return [null];
    throw error;
  });
  if (previous?.metadata?.profileVersion===version &&
      previous.md5Hash===createHash('md5').update(bytes).digest('base64')) return;
  // Serialize transfers even when an object store does not enforce generation
  // conditions. An interrupted writer's lease expires after the callable timeout.
  const marker=root.collection('imports').doc('profile');
  await root.firestore.runTransaction(async tx=>{
    const [current,ledger,removed,lease]=await tx.getAll(root,root.collection('memorySources').doc('legacy'),
      root.firestore.collection('accountErasures').doc(uid),marker);
    owned(current,uid);
    if (lease.get('until')>Date.now() || removed.exists || ledger.get('syncRun')!==run || profileVersion(current)!==version) {
      throw new HttpsError('aborted','Profile changed.');
    }
    tx.set(marker,{writer:run,until:Date.now()+540_000});
  });
  try {
    const permit=await reserveOwnerStorage.run({...request,data:{path,size:bytes.length}});
    await file.save(bytes,{
      resumable:false,
      preconditionOpts:{ifGenerationMatch:previous?.generation ?? 0},
      metadata:{contentType:'text/plain',metadata:{
        storageOwner:uid, storageToken:permit.token, storageKey:permit.key, profileVersion:version,
      }},
    });
  } catch (error) {
    if ((error as {code?:number}).code===412) throw new HttpsError('aborted','Profile was replaced.');
    throw error;
  } finally {
    await root.firestore.runTransaction(async tx=>{
      if ((await tx.get(marker)).get('writer')===run) tx.delete(marker);
    });
  }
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

async function indexFile(root:DocumentReference, uid:string, path:string, settings:Settings, service:PineconeService,
    budget:{remaining:number}) {
  const bucket = getStorage().bucket(), file=bucket.file(path);
  const sourceId=memorySourceId(path), source=root.collection('memorySources').doc(sourceId);
  const [metadata] = await file.getMetadata(), generation=String(metadata.generation);
  const profile=path==='avatars/'+root.id+'/texts/profile.txt' && metadata.metadata?.profileVersion;
  const currentFile=(avatar:DocumentSnapshot)=>selected(avatar,path,bucket.name) &&
    (!profile || profileVersion(avatar)===profile);
  if (Number(metadata.size)>4*maxCharacters || metadata.contentEncoding==='gzip') throw oversized();
  const key = memorySourceId(JSON.stringify([metadata.md5Hash || generation, embeddingConfiguration(settings)]));
  const writer = randomUUID();
  const marker=root.collection('imports').doc(writer);
  const index = process.env.PINECONE_INDEX || 'avatars-index';
  let stagedNamespace: Awaited<ReturnType<PineconeService['memoryNamespace']>> | undefined;
  const erasure = root.firestore.collection('accountErasures').doc(uid);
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
    const [avatar, previous, removed] = await tx.getAll(root,source,erasure);
    owned(avatar,uid);
    if (removed.exists) throw new HttpsError('permission-denied','Avatar access denied.');
    if (!currentFile(avatar)) throw new HttpsError('aborted','File selection changed.');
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
    tx.create(marker,{until:Date.now()+540_000});
    tx.set(source,{uid,path,generation,pending},{merge:true});
    return {...pending, resume, kind:'staged' as const};
  });
  if (claim.kind === 'unchanged') {
    await clearRetired(claim.cleanup);
    return;
  }
  let cleanup:RetiredRevision[];
  try {
    const [bytes] = await bucket.file(path,{generation}).download({decompress:false});
    const chunks=fileChunks(new TextDecoder('utf-8',{fatal:true}).decode(bytes),settings);
    budget.remaining-=chunks.length-claim.confirmed;
    if (budget.remaining<0) throw oversized();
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
        const [current,active,deleted]=await root.firestore.getAll(root,source,erasure);
        owned(current,uid);
        if (deleted.exists || active.get('pending.writer') !== writer || !currentFile(current)) {
          throw new HttpsError('aborted','Import was superseded.');
        }
        await ns.upsert(missing.map((row,k) => ({
          id:row.id, values:vectors[k], metadata:{
            source_id:sourceId, revision:claim.revision, text:row.text, file_path:path,
            file_name:path.split('/').pop()!, chunk_index:row.offset, user_id:uid, avatar_id:root.id,
            source:path.endsWith('/profile.txt') ? 'profile' : 'avatar_file',
          },
        })));
      }
      await root.firestore.runTransaction(async tx => {
        const [avatar,state,removed] = await tx.getAll(root,source,erasure);
        owned(avatar,uid);
        if (removed.exists || !currentFile(avatar) || state.get('pending.writer') !== writer) {
          throw new HttpsError('aborted','Import was superseded.');
        }
        tx.update(source,{'pending.confirmed':i+part.length,'pending.leaseUntil':Date.now()+leaseMs});
      });
    }
    const [latest] = await file.getMetadata();
    if (String(latest.generation) !== generation) throw new HttpsError('aborted','Text file was replaced.');
    cleanup = await root.firestore.runTransaction(async tx => {
      const [avatar,state,removed]=await tx.getAll(root,source,erasure);
      owned(avatar,uid);
      if (removed.exists) throw new HttpsError('permission-denied','Avatar access denied.');
      const retired:RetiredRevision[] = state.get('cleanup') ?? [];
      if (state.get('revision') === claim.revision && !state.get('revoked')) return retired;
      if (!currentFile(avatar) || state.get('pending.writer') !== writer) {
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
      const [state,avatar,removed] = await tx.getAll(source,root,erasure);
      const stale=removed.exists || avatar.get('userId') !== uid || avatar.get('deleting') === true ||
        !currentFile(avatar);
      if (state.get('pending.writer') === writer) {
        tx.update(source,stale ? {pending:FieldValue.delete()} : {'pending.leaseUntil':0});
      }
      return stale || (state.get('revision') !== claim.revision && state.get('pending.revision') !== claim.revision);
    });
    // Deletion or replacement can finish while a provider write is still in flight.
    if (discard && stagedNamespace) await stagedNamespace.deleteMany({source_id:{$eq:sourceId},revision:{$eq:claim.revision}});
    throw error;
  } finally {
    await marker.delete();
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
    const clock=sources.doc('rawFileDeletionClock');
    const [avatar,state,legacy,tick]=await tx.getAll(root,source,sources.doc('legacy'),clock);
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
    // Share the raw import clock with the Python writers. A file in another
    // directory with the same basename has its own path guard.
    const epoch=(tick.get('epoch') ?? 0)+1;
    tx.set(clock,{epoch});
    tx.set(sources.doc('rawFile-path-'+sourceId),{uid,epoch});
    tx.set(sources.doc('rawFile-nameOnly-'+memorySourceId(path.split('/').pop()!)),{uid,epoch});
    tx.set(source,{uid,path,generation:generation ?? state.get('generation') ?? null,
      revoked:true,removalComplete:false,revision:null,removeRevisions:revisions,pending:FieldValue.delete()},{merge:true});
    tx.set(sources.doc('legacy'),{suppressMixed:true},{merge:true});
    // Legacy mixed chunks lack per-file provenance. Restore from each surviving original
    // before reporting completion. A retry resumes via each file's active revision.
    return {epoch,revisions,sourceIndexes:[state.get('index'),...retired.map(item=>item.index)].filter(Boolean),
      rebuild:!legacy.get('rebuilt'), remaining:legacy.get('rebuilt') ? [] : files.filter(other => storageObjectPath(other,bucket.name) !== path)};
  });
  if (!removal) return;
  const {revisions,remaining}=removal;
  const budget={remaining:maxChunks};
  if (removal.rebuild) {
    const profile = 'avatars/'+root.id+'/texts/profile.txt';
    if ((await bucket.file(profile).exists())[0]) await indexFile(root,uid,profile,settings,service,budget);
  }
  for (const other of new Set(remaining)) {
    const otherPath=filePath(root.id,uid,other,bucket.name);
    if ((await sources.doc(memorySourceId(otherPath)).get()).get('revoked')) continue;
    await indexFile(root,uid,otherPath,settings,service,budget);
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
    await ns.deleteMany({$and:[{$or:[{raw_generation:{$exists:false}},{raw_generation:{$lt:removal.epoch}}]},
      {$or:[{source_id:{$exists:false}},{source_id:{$ne:sourceId}}]},{$or:[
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
  secrets:['MISTRAL_API_KEY','PINECONE_API_KEY']},async request=>{
  const {auth,data}=request;
  if (!auth) throw new HttpsError('unauthenticated','Sign in required.');
  if (typeof data?.avatarId !== 'string' || !data.avatarId || data.avatarId.includes('/')) throw new HttpsError('invalid-argument','Invalid avatar.');
  const settings=importSettings(data), budget={remaining:maxChunks};
  const root=getFirestore().collection('avatars').doc(data.avatarId);
  const [initial,removed]=await root.firestore.getAll(root,root.firestore.collection('accountErasures').doc(auth.uid));
  owned(initial,auth.uid);
  if (removed.exists) throw new HttpsError('permission-denied','Avatar access denied.');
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
    const sameProfile=(avatar:DocumentSnapshot)=>data.profileDateOffsets===undefined ||
      profileVersion(initial)===profileVersion(avatar);
    const run = randomUUID();
    const configuration = embeddingConfiguration(settings);
    const oldPaths = await root.firestore.runTransaction(async tx => {
      const [avatar, state] = await tx.getAll(root,ledger);
      owned(avatar,auth.uid);
      if (!sameProfile(avatar) || JSON.stringify(urls(avatar)) !== JSON.stringify(urls(initial))) {
        throw new HttpsError('aborted','File selection changed.');
      }
      tx.set(ledger,{syncRun:run},{merge:true});
      // Missing coverage, interrupted sync and an explicit retry recheck all selected files.
      if (!data.changedUrls || state.get('syncRun') || state.get('configuration') !== configuration) return null;
      const covered = state.get('sourceIds');
      return Array.isArray(covered) ? new Set(covered) : null;
    });
    const sourceIds = Array.from(paths,memorySourceId);
    const work = new Set([...paths].filter(path=>!oldPaths?.has(memorySourceId(path)) || changed.has(path)));
    const profile = 'avatars/'+root.id+'/texts/profile.txt';
    if (data.profileDateOffsets!==undefined) await saveProfile(request,initial,run,profile);
    if ((await bucket.file(profile).exists())[0]) work.add(profile);
    for (const path of work) await indexFile(root,auth.uid,path,settings,service,budget);
    await root.firestore.runTransaction(async tx=>{
      const [current,state]=await tx.getAll(root,ledger);
      owned(current,auth.uid);
      if (state.get('syncRun') !== run || !sameProfile(current) || JSON.stringify(urls(initial)) !== JSON.stringify(urls(current))) {
        throw new HttpsError('aborted','File selection changed.');
      }
      tx.set(ledger,{suppressMixed:true,rebuilt:true,sourceIds,configuration,syncRun:FieldValue.delete()},{merge:true});
    });
  } else if (data.action === 'sync') {
    const path=data.url ? filePath(root.id,auth.uid,data.url,bucket.name) : 'avatars/'+root.id+'/texts/profile.txt';
    if (!selected(initial,path,bucket.name)) throw new HttpsError('failed-precondition','Unpublished file.');
    await indexFile(root,auth.uid,path,settings,service,budget);
  } else throw new HttpsError('invalid-argument','Invalid file action.');
  return {complete:true};
});
