import * as admin from 'firebase-admin';
import {FieldValue, Firestore, Transaction} from 'firebase-admin/firestore';
import {HttpsError, onCall} from 'firebase-functions/v2/https';
import type {Bucket} from '@google-cloud/storage';
import {execFile} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {mkdtemp, readFile, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import ffmpeg from 'ffmpeg-static';
import {uploadSource} from './mediaDeletion';
import {validMediaId} from './mediaPricing';
import {reserveHeroReplacement} from './ownerStorage';

const run = promisify(execFile);
// The profile flag only selects the byte budget. Both paths accept 10s clips.
const byteLimit = (full: boolean) => full ? 50 * 1024 * 1024 - 1 : 50_000_000;
const maxMs = 10_000;
const changed = () => new HttpsError('aborted', 'Hero upload changed.');
const invalid = () => new HttpsError('failed-precondition', 'Invalid Hero clip.', {reason:'hero-format'});
const quotaError = (noticeId:string) => new HttpsError('resource-exhausted','Storage quota reached.',{noticeId});

// The cancelled job remains available to storage cleanup until TTL. Only its
// owner can consume this exact server-written outcome, even across tabs.
export async function claimHeroQuotaNotice(db:Firestore, uid:string, avatarId:string, id:string, noticeId:string) {
  const avatar = db.doc('avatars/'+avatarId);
  const job = avatar.collection('galleryUploads').doc(id);
  return db.runTransaction(async tx => {
    const [owner,pending,erasure] = await tx.getAll(avatar,job,db.doc('accountErasures/'+uid));
    if (erasure.exists || owner.get('userId')!==uid || owner.get('deleting')===true) {
      throw new HttpsError('permission-denied','Avatar owner required.');
    }
    const row = pending.data();
    if (!row || row.state!=='cancelled' || row.ownerUid!==uid || row.avatarId!==avatarId || row.id!==id ||
        row.profile!==true || row.convertHero!==true || row.type!=='video' ||
        owner.createTime!.toMillis()>pending.createTime!.toMillis() ||
        row.heroOutput?.error!=='resource-exhausted' || row.heroOutput.quotaPending!==true ||
        row.heroOutput.noticeId!==noticeId) return false;
    tx.update(job,{'heroOutput.quotaPending':false});
    return true;
  });
}

// Only for the newly muxed FFmpeg output. Read movie time including edit lists
// and packet rounding, as in the profile clip editor.
function movieDuration(mp4: Buffer) {
  const moov = mp4.readUInt32BE(0);
  const pos = moov + 16;
  if (mp4.toString('ascii',4,8) !== 'ftyp' || mp4.toString('ascii',moov+4,moov+8) !== 'moov' ||
      mp4.toString('ascii',moov+12,pos) !== 'mvhd' || mp4.length < pos+32 || mp4[pos]>1) throw invalid();
  const scale = pos + (mp4[pos] ? 20 : 12);
  const ticks = mp4[pos] ? Number(mp4.readBigUInt64BE(scale+4)) : mp4.readUInt32BE(scale+4);
  const ms = Math.ceil(1000*ticks/mp4.readUInt32BE(scale));
  if (!Number.isSafeInteger(ms) || ms < 1 || ms > maxMs) throw invalid();
  return ms;
}

export async function convertHeroFile(source: string, output: string, full = false) {
  if (!ffmpeg) throw new Error('Missing media encoder');
  const maxBytes = byteLimit(full);
  const input = ['-nostdin','-v','error','-xerror','-max_alloc','67108864',
    '-protocol_whitelist','file','-format_whitelist',
    'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegvideo,mpegts,asf,flv,ogg,h264,hevc',
    '-threads','2','-i',source,'-map','0:V:0','-map','0:a:0?'];
  try {
    const {stdout} = await run(ffmpeg,[...input,'-t','0.001','-c','copy','-f','framecrc','pipe:1'],
      {timeout:15_000,killSignal:'SIGKILL'});
    // Keep camera H.264 / HEVC samples, orientation and AAC intact. Exclude
    // device metadata, attached artwork and additional auxiliary tracks.
    const video = /^#codec_id 0: (\w+)$/m.exec(stdout)?.[1];
    if (!video) throw invalid();
    const codec = ['h264','vp9','av1'].includes(video) ? ['-c:v','copy'] :
      video === 'hevc' ? ['-c:v','copy','-tag:v','hvc1'] :
      ['-c:v','libx264','-threads','2','-crf','15','-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2','-pix_fmt','yuv420p'];
    const audio = /^#codec_id 1: aac$/m.test(stdout) ? ['-c:a','copy'] : ['-c:a','aac','-b:a','192k'];
    await run(ffmpeg,[...input,'-map_metadata','-1','-map_chapters','-1',...codec,...audio,
      '-movflags','+faststart','-t','11','-fs',String(maxBytes+1),'-f','mp4','-y',output],
      {timeout:100_000,killSignal:'SIGKILL'});
  } catch (error) {
    if (typeof (error as NodeJS.ErrnoException).code === 'string' || (error as {killed?:boolean}).killed) throw error;
    throw invalid();
  }
  if ((await stat(output)).size > maxBytes) throw invalid();
  const bytes = await readFile(output);
  return {bytes, durationMs:movieDuration(bytes)};
}

export async function finishPendingHero(db: Firestore, bucket: Bucket, uid: string, avatarId: string, id: string) {
  const avatar = db.doc('avatars/'+avatarId);
  const job = avatar.collection('galleryUploads').doc(id);
  const target = avatar.collection('videos').doc(id);
  const claim = randomUUID();
  async function check(tx: Transaction) {
    // Both beginGuide and publication operate on this canonical profile.
    const [owner,pending,medium,erasure] = await tx.getAll(avatar,job,target,db.doc('accountErasures/'+uid));
    if (erasure.exists || owner.get('userId')!==uid || owner.get('deleting')===true) {
      throw new HttpsError('permission-denied','Avatar owner required.');
    }
    const source = uploadSource(pending,bucket);
    if (!source || medium.exists || owner.createTime!.toMillis()>pending.createTime!.toMillis()) throw changed();
    const {name,data} = source;
    if (data.ownerUid===uid && data.state==='cancelled' && data.heroOutput?.quotaPending===true &&
        data.heroOutput.error==='resource-exhausted' && validMediaId(data.heroOutput.noticeId)) {
      throw quotaError(data.heroOutput.noticeId);
    }
    if (data.ownerUid!==uid || data.rightsUid!==uid || data.rightsReceipt!==id || data.rightsMode!=='free' ||
        !data.rightsAt || data.profile!==true || data.type!=='video' || data.convertHero!==true ||
        !['pending','ready'].includes(data.state) || !name.endsWith('.mp4') ||
        !Number.isSafeInteger(data.byteLength) || data.byteLength<1 ||
        data.byteLength>byteLimit(data.fullProfileVideo===true) ||
        data.storagePermit?.path!==name || data.storagePermit.size!==data.byteLength || !data.storagePermit.token) throw changed();
    return source;
  }
  const {name,data} = await db.runTransaction(async tx => {
    const source = await check(tx);
    if (source.data.heroLease?.until>Date.now()) {
      throw new HttpsError('aborted','Hero conversion running.',{reason:'hero-busy'});
    }
    tx.update(job,{heroLease:{claim,until:Date.now()+190_000}});
    return source;
  });
  const file = bucket.file(name);
  const release = FieldValue.delete();
  let dir: string | undefined;
  let phase = 'metadata';
  try {
    let [meta] = await file.getMetadata();
    const tags = meta.metadata;
    if (!meta.generation || tags?.mediaId!==id || tags.ownerUid!==uid || tags.type!=='video' ||
        tags.storageToken!==data.storagePermit.token) throw changed();
    let result = data.heroResult;
    if (!result || String(meta.generation)===result.sourceGeneration) {
      if (meta.md5Hash!==data.contentMd5 || Number(meta.size)!==data.byteLength || data.heroOutput) throw changed();
      const generation = String(meta.generation);
      dir = await mkdtemp(join(tmpdir(),'hero-upload-'));
      const input = join(dir,'selected');
      phase = 'download';
      await bucket.file(name,{generation}).download({destination:input});
      phase = 'convert';
      const {bytes,durationMs} = await convertHeroFile(input,join(dir,'video.mp4'),data.fullProfileVideo===true);
      result = {sourceGeneration:generation,durationMs,byteLength:bytes.length,
        contentMd5:createHash('md5').update(bytes).digest('base64')};
      // Checkpoint before replacing the pending object. A lost response after
      // save can then be acknowledged without another encode or upload.
      phase = 'reserve';
      await db.runTransaction(async tx => {
        const current = await check(tx);
        if (current.data.heroLease?.claim!==claim) throw changed();
        await reserveHeroReplacement(tx,uid,name,bytes.length,data.storagePermit.token);
        tx.update(job,{heroResult:result});
      });
      phase = 'replace';
      await file.save(bytes,{resumable:false,validation:'md5',preconditionOpts:{ifGenerationMatch:generation},
        metadata:{contentType:'video/mp4',metadata:{...tags,heroSourceMd5:data.contentMd5,
          firebaseStorageDownloadTokens:randomUUID()}}});
      [meta] = await file.getMetadata();
    }
    if (!meta.generation || String(meta.generation)===result.sourceGeneration || meta.contentType!=='video/mp4' ||
        meta.metadata?.heroSourceMd5!==data.contentMd5 || meta.md5Hash!==result.contentMd5 ||
        Number(meta.size)!==result.byteLength) throw changed();
    phase = 'verify';
    const token = String(meta.metadata?.firebaseStorageDownloadTokens || '').split(',')[0];
    if (!token) throw changed();
    const host = process.env.STORAGE_EMULATOR_HOST || 'https://firebasestorage.googleapis.com';
    const url = host+'/v0/b/'+bucket.name+'/o/'+encodeURIComponent(name)+'?alt=media&token='+encodeURIComponent(token);
    const durationMs = result.durationMs;
    // Older checkpoints can predate the limit in the profile editor.
    if (!Number.isSafeInteger(durationMs) || durationMs < 1 || durationMs > maxMs) throw invalid();
    await db.runTransaction(async tx => {
      const current = await check(tx);
      if (current.data.heroLease?.claim!==claim) throw changed();
      tx.update(job,{heroLease:release,heroOutput:{url,durationMs,generation:String(meta.generation)}});
    });
    return {durationMs,url};
  } catch (error) {
    const notice = await db.runTransaction(async tx => {
      const current = await tx.get(job);
      if (current.get('heroLease')?.claim!==claim) return;
      const reject = error instanceof HttpsError &&
        ['pending','ready'].includes(current.get('state')) &&
        (error.code==='failed-precondition' || error.code==='resource-exhausted');
      const quota = reject && error.code==='resource-exhausted';
      tx.update(job,{heroLease:release,...(reject ? {state:'cancelled',
        heroOutput:{error:error.code,...(quota ? {quotaPending:true,noticeId:claim} : {})},
        expiresAt:admin.firestore.Timestamp.fromMillis(Date.now()+10*86400000)} : {})});
      return quota;
    });
    if (notice) throw quotaError(claim);
    if (error instanceof HttpsError) throw error;
    throw new HttpsError('internal','Hero conversion failed during '+phase+'.');
  } finally {
    if (dir) await rm(dir,{recursive:true,force:true});
  }
}

export const finishHeroMp4 = onCall({region:'us-central1',memory:'2GiB',concurrency:1,timeoutSeconds:180},
  async ({auth,data}) => {
    if (!auth) throw new HttpsError('unauthenticated','Sign in.');
    if (!validMediaId(data?.avatarId) || !validMediaId(data?.documentId)) {
      throw new HttpsError('invalid-argument','Invalid Hero upload.');
    }
    if (data.noticeId!==undefined) {
      if (!validMediaId(data.noticeId)) throw new HttpsError('invalid-argument','Invalid notice.');
      return {claimed:await claimHeroQuotaNotice(admin.firestore(),auth.uid,data.avatarId,data.documentId,data.noticeId)};
    }
    return finishPendingHero(admin.firestore(),admin.storage().bucket(),auth.uid,data.avatarId,data.documentId);
  });
