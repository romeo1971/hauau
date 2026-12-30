import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions/v1';
import { File, FileMetadata } from '@google-cloud/storage';
import ffmpeg from 'ffmpeg-static';
import sharp from 'sharp';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { campaignSampleVersion, MediaOffer, mediaFolders, mediaKey, offerPreviewVersion, offerPreviewPath, readMediaOffer, validMediaId } from './mediaPricing';
import { hasTimelineAudioSource, publishedItems, separatePreviewUrl } from './mediaTimeline';
import {accessibleCampaign} from './campaignOffers';
import {campaignRole} from './campaignCatalog';
import {sourceVersion} from './campaignSeats';
import { sourcePath } from './mediaMoment';
import {isLiveAvatar,privateChatDeadline} from './avatarPublication';
import {deliverySettings,previewUrl} from './mediaDelivery';
import {videoStart} from './storedVideoPreview';

const exec = promisify(execFile);
type RenderResult = {metadata:FileMetadata; bytes?:Buffer};
const renders = new Map<string, Promise<RenderResult>>();
const previewError = () => new functions.https.HttpsError('failed-precondition', 'Vorschau nicht verfügbar');
export class UnsupportedPreviewSource extends functions.https.HttpsError {
  constructor() { super('failed-precondition', 'Vorschau nicht verfügbar'); }
}

export function previewSeconds(duration: number) {
  return Math.min(duration, Math.max(5, Math.min(25, Math.floor(Math.floor(duration) * 0.15))));
}

// ffmpeg-static ships the encoder but no ffprobe. For containers without a duration
// header (notably MediaRecorder/WebM), 167 seconds of decoded timestamps suffice.
export async function probe(input:string,type:'video'|'audio',preview:boolean) {
  if (!ffmpeg) throw previewError();
  const args = ['-nostdin', '-hide_banner', '-protocol_whitelist', 'file,pipe',
    '-format_whitelist', 'mov,matroska,webm,mp3,wav,flac,ogg,aac,aiff,avi,flv,asf,mpeg,mpegts,amr,ac3,caf,h264',
    '-threads', '2', '-i', input];
  const limits = {timeout: 90000, maxBuffer: 256 * 1024};
  let duration = 0;
  try { await exec(ffmpeg, args, limits); }
  catch (error) {
    const match = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(String((error as {stderr?: string}).stderr));
    if (match) duration = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  }
  const stream = type === 'video' ? '0:v:0' : '0:a:0';
  if (!duration) {
    const measured = await exec(ffmpeg, [...args, '-loglevel', 'error', '-progress', 'pipe:1',
      '-nostats', ...(preview ? ['-t','167'] : []), '-map', stream, ...(preview ? [] : ['-c','copy']),'-f', 'null', '-'], limits);
    for (const match of measured.stdout.matchAll(/out_time_us=(\d+)/g)) duration = Number(match[1]) / 1000000;
  }
  if (!duration || !Number.isFinite(duration)) throw new UnsupportedPreviewSource();
  return {args,limits,stream,duration};
}

export async function circleMediaDuration(file:File,type:'video'|'audio') {
  const dir=await fs.mkdtemp(join(tmpdir(),'hauau-circle-'));
  try {
    const input=join(dir,'file');
    await file.download({destination:input});
    return Math.round((await probe(input,type,false)).duration*1000);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
}

export async function encode(input: string, output: string, type: 'video' | 'audio', campaignAudio=false) {
  if (!ffmpeg) throw previewError();
  const {args,limits,stream,duration}=await probe(input,type,true);
  const codec = type === 'audio' ? ['-vn', '-c:a', 'libmp3lame', '-b:a', '80k', '-f', 'mp3'] :
    ['-map', '0:a:0?', '-vf', "scale=w='min(640,iw)':h='min(640,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,fps=24",
      '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-crf', '30', '-maxrate', '700k', '-bufsize', '350k',
      '-c:a', 'aac', '-b:a', '80k', '-movflags', '+empty_moov+default_base_moof+frag_keyframe+negative_cts_offsets',
      '-frag_duration', '500000', '-f', 'mp4'];
  const seconds=campaignAudio?Math.min(20,duration):previewSeconds(duration);
  await exec(ffmpeg, [...args, '-loglevel', 'error', '-t', String(seconds), '-map', stream,
    '-map_metadata', '-1', '-map_chapters', '-1', '-sn', '-dn', ...codec, '-threads', '2', '-y', output], limits);
  return seconds;
}

// Read the actual first complete MP4 fragment emitted by our encoder. Its
// boundary follows the media and includes the initialization and keyframe.
function videoHeader(bytes: Buffer, duration: number) {
  let codec = '';
  for (let offset = 0; offset + 8 <= bytes.length;) {
    const end = offset + bytes.readUInt32BE(offset);
    if (end <= offset + 7 || end > bytes.length) break;
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    if (type === 'moov') {
      const header = bytes.subarray(offset + 8, end);
      const avc = header.indexOf('avcC');
      if (avc < 0 || avc + 8 > header.length) break;
      codec = 'avc1.' + header.subarray(avc + 5, avc + 8).toString('hex');
      if (header.includes(Buffer.from('mp4a'))) codec += ', mp4a.40.2';
    }
    if (type === 'mdat' && codec) return {startBytes:String(end), codecs:codec, duration:String(duration)};
    offset = end;
  }
  throw previewError();
}

async function cachedMetadata(file: File) {
  try { return (await file.getMetadata())[0]; }
  catch (error) { if ((error as {code?: number}).code === 404) return null; throw error; }
}

async function previewImage(input:Buffer) {
  const limitInputPixels=50_000_000;
  const image=sharp(input,{limitInputPixels,pages:1});
  const metadata=await image.metadata();
  if (metadata.format!=='heif' || metadata.compression!=='hevc') return image.rotate();
  // The bundled Sharp decoder reads HEIC metadata but does not include HEVC.
  type Frame={width:number;height:number;decode:()=>Promise<{data:Uint8ClampedArray}>};
  const decoder=require('heic-decode') as {all:(input:{buffer:Buffer})=>Promise<Frame[] & {dispose:()=>void}>};
  const frames=await decoder.all({buffer:input});
  try {
    const frame=frames[0];
    if (!frame || frame.width*frame.height>limitInputPixels) throw previewError();
    const {data}=await frame.decode();
    return sharp(Buffer.from(data.buffer,data.byteOffset,data.byteLength),{raw:{width:frame.width,height:frame.height,channels:4},limitInputPixels});
  } finally { frames.dispose(); }
}

async function render(source: File, cache: File, type: 'image' | 'video' | 'audio',
    version: string, created: FirebaseFirestore.Timestamp, previous: FileMetadata | null, adminImage: boolean | 'display', campaignAudio: boolean, beforeUpload?: () => Promise<void>) {
  const work = await fs.mkdtemp(join(tmpdir(), 'hauau-offer-'));
  try {
    const input = join(work, 'source');
    const output = join(work, 'preview');
    let bytes:Buffer | undefined;
    let videoInfo: Record<string,string> = {};
    if (adminImage) {
      const [original] = await source.download();
      const image = await previewImage(original);
      bytes = adminImage === 'display'
        ? await image.jpeg({quality:92, chromaSubsampling:'4:4:4'}).toBuffer()
        : await image.resize({width:960,height:960,fit:'inside',withoutEnlargement:true}).jpeg({quality:80}).toBuffer();
    } else {
      await source.download({destination:input});
      if (type === 'image') {
        await (await previewImage(await fs.readFile(input)))
          .resize({width:480,height:480,fit:'inside',withoutEnlargement:true}).blur(6).jpeg({quality:55}).toFile(output);
      } else {
        const duration = await encode(input,output,type,campaignAudio);
        if (type === 'video') videoInfo = videoHeader(await fs.readFile(output), duration);
        if (campaignAudio) videoInfo.sampleDurationMs = String(Math.round(duration*1000));
      }
    }
    if (beforeUpload) await beforeUpload();
    const contentType = type === 'video' ? 'video/mp4' : type === 'audio' ? 'audio/mpeg' : 'image/jpeg';
    try {
      const options = {
        preconditionOpts: {ifGenerationMatch: previous?.generation ?? 0},
        metadata: {contentType, cacheControl: 'private,max-age=300',
          metadata: {previewVersion:version, sourceCreated:String(created.toMillis()), ...videoInfo,
            ...((adminImage || campaignAudio) && {sourceNanoseconds:String(created.nanoseconds)}),
            ...(!adminImage && process.env.FIREBASE_STORAGE_EMULATOR_HOST ? {firebaseStorageDownloadTokens:randomUUID()} : {})}}};
      if (bytes) await cache.save(bytes,{...options,resumable:false});
      else await cache.bucket.upload(output,{...options,destination:cache.name});
    } catch (error) {
      if (Number((error as {code?: number}).code) !== 412) throw error;
    }
    const winner = (await cache.getMetadata())[0];
    if (winner.metadata?.previewVersion !== version) throw previewError();
    return {metadata:winner, bytes};
  } finally { await fs.rm(work, {recursive:true,force:true}); }
}

async function publishedOffer(uid: string | undefined, data: any) {
  const curator = uid && data?.adminPreview === true && await campaignRole(uid) !== 'none';
  if (data?.adminMediaView===true && !curator) throw new functions.https.HttpsError('permission-denied','Admin required.');
  if (!uid && data?.creatorPreview === true) throw new functions.https.HttpsError('unauthenticated', 'Anmeldung erforderlich');
  const creator=!!uid&&data?.creatorPreview===true;
  if (!creator && !curator && !data?.campaignId && (!validMediaId(data?.playlistId) || !validMediaId(data?.itemId))) throw previewError();
  return admin.firestore().runTransaction(async tx => {
    const offer = await readMediaOffer(tx, data,creator||curator?'historical':'offer');
    const deadline = data.embed===true ? await privateChatDeadline(offer.avatar,tx) : undefined;
    if (deadline!==undefined && deadline<=Date.now()) throw previewError();
    if (data.timelineVersion && (data.timelineVersion!==sourceVersion(offer)||data.timelineGeneration!==offer.musicRights?.sourceGeneration)) throw previewError();
    if (data.adminMediaView===true && (offer.avatar.get('deleting') || (data.version && data.version!==sourceVersion(offer)))) throw previewError();
    if(creator){
      if(offer.sellerId!==uid||offer.avatar.get('deleting')||data.version!==sourceVersion(offer))throw previewError();
      return {...offer,landingPhoto:false,deadline};
    }
    const campaign = !curator && data.campaignId ? await accessibleCampaign(tx, data.campaignId, offer, uid) : null;
    const available = curator || campaign || (!data.campaignId && (await publishedItems(tx, uid ?? null, offer.avatar, data, offer)).length > 0);
    if (!available) {
      throw new functions.https.HttpsError('permission-denied', 'Angebot nicht veröffentlicht');
    }
    const timelineSong = !data.campaignId && !data.adminPreview && !data.timelineVersion && hasTimelineAudioSource(offer);
    if(!curator&&offer.sellerId!==uid&&!timelineSong&&!await permitsMusicSample(offer))
      throw new functions.https.HttpsError('failed-precondition','Für diesen Inhalt steht keine öffentliche Vorschau zur Verfügung.');
    const landingPhoto=campaign?.get('pageKind')==='creator'&&!data.timelineVersion&&offer.mediaType==='image';
    return {...offer,landingPhoto,deadline};
  }, {readOnly:true});
}

type OfferCheck = () => Promise<MediaOffer>;
// The storage trigger and an on-demand request may run in separate instances.
// Only a cache miss competes for the lease. A version change has its own key.
async function sharedVideoRender(cache:File, version:string, create:()=>Promise<RenderResult>):Promise<RenderResult> {
  const lock=admin.firestore().collection('videoPreviewLeases').doc(mediaKey([cache.name,version]));
  const claimant=randomUUID();
  const deadline=Date.now()+45000;
  for(let pause=200;Date.now()<deadline;pause=Math.min(3000,pause*2)){
    const mine=await lock.firestore.runTransaction(async tx=>{
      const current=await tx.get(lock);
      if (current.get('until')>Date.now()) return false;
      tx.set(lock,{claimant,until:Date.now()+310000});
      return true;
    });
    if(mine){
      try{
        const winner=await cachedMetadata(cache);
        if(winner?.metadata?.previewVersion===version)return {metadata:winner};
        return await create();
      }finally{
        await lock.firestore.runTransaction(async tx=>{
          if((await tx.get(lock)).get('claimant')===claimant)tx.delete(lock);
        });
      }
    }
    await new Promise(resolve=>setTimeout(resolve,pause));
    const winner=await cachedMetadata(cache);
    if(winner?.metadata?.previewVersion===version)return {metadata:winner};
  }
  throw new functions.https.HttpsError('unavailable','Preview in progress.');
}
type PreviewFile = {cache:File; metadata:FileMetadata; version:string; bytes?:Buffer};
type Unchanged = {unchanged:true; version:string};

const maxInlineBytes = 6 * 1024 * 1024;

// Only send the checked generation of a bounded preview, never the source.
async function inlinePreview(cache: File, metadata: FileMetadata, landingPhoto=false, rendered?:Buffer) {
  const size = Number(metadata.size);
  if (!metadata.generation || !Number.isSafeInteger(size) || size <= 0 || size > maxInlineBytes) throw previewError();
  const file = cache.bucket.file(cache.name, {generation:metadata.generation});
  let bytes = rendered ?? (await file.download())[0];
  // Keep the public derivative within the existing 250,000-character handoff,
  // including base64 overhead, without touching the stored owner image.
  if(landingPhoto&&bytes.length>187480){
    bytes=await sharp(bytes).resize({width:640,height:640,fit:'inside',withoutEnlargement:true}).jpeg({quality:76}).toBuffer();
    if(bytes.length>187480)bytes=await sharp(bytes).resize({width:448,height:448,fit:'inside'}).jpeg({quality:72}).toBuffer();
  }
  return 'data:' + metadata.contentType + ';base64,' + bytes.toString('base64');
}

function preparePreview(offer:MediaOffer,recheck:OfferCheck):Promise<PreviewFile>;
function preparePreview(offer:MediaOffer,recheck:OfferCheck,adminImage:boolean | 'display' | 'landing',knownVersion:unknown,campaignAudio?:boolean,measured?:boolean):Promise<PreviewFile | Unchanged>;
async function preparePreview(offer:MediaOffer,recheck:OfferCheck,adminImage:boolean | 'display' | 'landing'=false,knownVersion?:unknown,campaignAudio=false,measured=false):Promise<PreviewFile | Unchanged> {
  if (offer.mediaType === 'document') throw previewError(); // Document tiles use a separate thumbnail or file details.
  const path = sourcePath(offer, offer.mediaUrl);
  if (!path) throw previewError();
  const bucket = admin.storage().bucket();
  const variant = adminImage === 'display' ? 'admin-display-image' : adminImage ? 'admin-image' : campaignAudio ? 'campaign-audio' : 'preview';
  const cache = bucket.file(offerPreviewPath(offer.avatarId, offer.mediaType, offer.documentId, variant));
  // A browser holding this version needs only the current source generation.
  const [[original], stored] = await Promise.all([bucket.file(path).getMetadata(), knownVersion ? undefined : cachedMetadata(cache)]);
  if (!original.generation) throw previewError();
  if(adminImage==='landing'&&!await permitsMusicSample(offer,String(original.generation)))throw previewError();
  if (Number(original.size) > 1024 * 1024 * 100) throw new UnsupportedPreviewSource();
  const version = adminImage ? mediaKey([adminImage === 'display' ? 'admin-display-image-v1' : 'admin-image-v1', path, String(original.generation), sourceVersion(offer)]) :
    campaignAudio ? campaignSampleVersion(path,String(original.generation),sourceVersion(offer)) :
    offerPreviewVersion(path, original.generation, offer.sourceCreated, offer.mediaType);
  if (knownVersion === version) return {version,unchanged:true};
  let metadata = stored === undefined ? await cachedMetadata(cache) : stored;
  let bytes:Buffer | undefined;
  if (metadata?.metadata?.previewVersion !== version || measured&&!metadata.metadata.sampleDurationMs) {
    if (process.env.HAUAU_LOCAL_GUEST_READ_ONLY === '1') throw previewError();
    async function confirmSource() {
      const [current, [source]] = await Promise.all([recheck(), bucket.file(path!).getMetadata()]);
      if (sourceVersion(current) !== sourceVersion(offer) || source.generation !== original.generation ||
          (adminImage && current.thumbUrl !== offer.thumbUrl)) throw previewError();
    }
    const job = cache.name + ':' + version;
    let pending = renders.get(job);
    if (!pending) {
      const type = offer.mediaType;
      const create = () => render(bucket.file(path, {generation:original.generation}), cache, type, version, offer.sourceCreatedAt, metadata, adminImage==='landing'||adminImage,campaignAudio,
        type === 'video' ? confirmSource : undefined);
      pending = (type === 'video' ? sharedVideoRender(cache,version,create) : create())
        .finally(() => renders.delete(job));
      renders.set(job, pending);
    }
    ({metadata,bytes} = await pending);
    // Publication or source can change during decoding. Recheck before granting playback.
    try {
      await confirmSource();
    } catch (error) {
      // A deletion trigger may have finished while the encoder still held its local copy.
      const current = await offer.avatar.ref.collection(mediaFolders[offer.mediaType]).doc(offer.documentId).get();
      if (!current.createTime?.isEqual(offer.sourceCreatedAt)) {
        await bucket.file(cache.name, {generation:metadata.generation}).delete({ignoreNotFound:true});
      }
      throw error;
    }
  }
  return {cache, metadata, version, bytes};
}

export function preparedOfferPreview(offer:MediaOffer,recheck:OfferCheck) {
  return preparePreview(offer,recheck);
}

// Only for live creator slots already verified by currentItems. Check sample
// rights separately from sale rights and keep the same generation check as
// the single-file endpoint, including its access recheck after rendering.
export async function landingPhotoPreview(offer:MediaOffer,campaignId:string,knownVersion:unknown){
  if(offer.mediaType!=='image')throw previewError();
  const {avatarId,documentId,mediaId,mediaType}=offer;
  const recheck=()=>publishedOffer(undefined,{campaignId,avatarId,documentId,mediaId,mediaType});
  const sample=await preparePreview(offer,recheck,'landing',knownVersion);
  if('unchanged' in sample)return sample;
  return {version:sample.version,url:await inlinePreview(sample.cache,sample.metadata,true,sample.bytes)};
}

export const getMediaOfferPreview = functions.runWith({memory:'1GB', timeoutSeconds:240}).https.onCall(async (data, context) => {
  const uid = data?.embed===true || context.auth?.token?.firebase?.sign_in_provider === 'anonymous' ? undefined : context.auth?.uid;
  const recheck = () => publishedOffer(uid, data);
  // publishedOffer verifies the seller and the exact source version for creator previews.
  const ownerPhoto = !!uid && data.creatorPreview === true && data.mediaType === 'image';
  if (data.adminMediaView === true || ownerPhoto) {
    const offer = await recheck();
    const thumbnail = separatePreviewUrl(offer.thumbUrl, offer.mediaUrl);
    const path = thumbnail && sourcePath(offer, thumbnail);
    const displayImage = data.displayImage === true && offer.mediaType === 'image';
    const thumb = !displayImage && path && (offer.mediaType === 'document' || offer.mediaType === 'image') &&
      path.startsWith('avatars/'+offer.avatarId+'/'+mediaFolders[offer.mediaType]+'/thumbs/')
      ? admin.storage().bucket().file(path) : null;
    const meta = thumb && await cachedMetadata(thumb);
    let sample: PreviewFile;
    if (thumb && meta?.generation && /^image\/(jpeg|png|webp)$/i.test(String(meta.contentType))) {
      sample = {cache:thumb,metadata:meta,version:mediaKey([thumb.name,String(meta.generation)])};
    } else if (offer.mediaType === 'document') {
      return {details:true};
    } else {
      const result = await preparePreview(offer,recheck,displayImage ? 'display' : offer.mediaType === 'image',data.knownVersion);
      if ('unchanged' in result) return result;
      sample = result;
    }
    const {cache, metadata, version} = sample;
    if (data.knownVersion === version) return {version,unchanged:true};
    const file = cache.bucket.file(cache.name,{generation:metadata.generation});
    if(offer.mediaType==='video' && data.firstFragment===true){
      const start=await videoStart(file,metadata,version);
      if(start)return start;
    }
    if (offer.mediaType === 'video' && data.continueVersion === version) {
      const start = Number(metadata.metadata?.startBytes);
      if (Number.isSafeInteger(start) && start > 0 && start <= Number(metadata.size)) {
        const tail = start < Number(metadata.size) ? (await file.download({start, validation:false}))[0] : Buffer.alloc(0);
        return {version,tail:tail.toString('base64')};
      }
    }
    if (Number(metadata.size)>maxInlineBytes) {
      const [url]=await cache.getSignedUrl({version:'v4',action:'read',expires:Date.now()+10*60000,queryParams:{generation:String(metadata.generation)}});
      return {version,url};
    }
    const bytes = sample.bytes ?? (await file.download())[0];
    return {version,url:'data:'+metadata.contentType+';base64,'+bytes.toString('base64')};
  }
  const offer=await recheck();
  if(offer.mediaType==='document' && (data.campaignId||data.creatorPreview===true)){
    const thumbnail=separatePreviewUrl(offer.thumbUrl,offer.mediaUrl);
    const path=thumbnail && sourcePath(offer,thumbnail);
    if(!path?.startsWith('avatars/'+offer.avatarId+'/documents/thumbs/'))return {details:true};
    const file=admin.storage().bucket().file(path), meta=await cachedMetadata(file);
    if(!meta?.generation || !/^image\/(jpeg|png|webp)$/i.test(String(meta.contentType)))return {details:true};
    if (!data.timelineVersion && Number(meta.size) <= maxInlineBytes) return {url:await inlinePreview(file,meta)};
    const [url]=await file.getSignedUrl({version:'v4',action:'read',expires:Date.now()+600000,queryParams:{generation:String(meta.generation)}});
    return {url};
  }
  const timeline = !data.campaignId && !data.creatorPreview && !data.adminPreview;
  // The guest has already passed the live campaign check. Validate the stored
  // image against the current object generation before reusing its bytes.
  const guestImage=data.campaignId&&!data.timelineVersion&&offer.mediaType==='image';
  // All published creator photos use the existing bounded 960px JPEG.
  // The full-size 'display' variant remains exclusive to the checked owner path.
  const sample=await preparePreview(offer,recheck,offer.landingPhoto,timeline||guestImage ? data.knownVersion : undefined,(!!data.campaignId||data.creatorPreview===true) && offer.mediaType==='audio',!!data.timelineVersion&&!!data.campaignId&&offer.mediaType==='audio');
  if ('unchanged' in sample) return sample;
  const {cache,metadata}=sample;
  if (offer.deadline!==undefined && offer.deadline<=Date.now()) throw previewError();
  if (!data.adminPreview && !data.creatorPreview && offer.sellerId!==uid && isLiveAvatar(offer.avatar) &&
      (offer.mediaType==='audio' || offer.mediaType==='video')) {
    const config=await deliverySettings();
    if (config) {
      const url=await previewUrl(config,cache,String(metadata.generation),offer.mediaType,Number(metadata.size),offer.deadline)
        .catch(()=>null);
      if (url) return {version:sample.version,url};
    }
  }
  // Storefront previews can use the same response as the timeline. The
  // separate timeline ad player still needs a streamable HTTP URL.
  const storefront = !data.timelineVersion && (data.campaignId || data.creatorPreview === true);
  if (timeline || (storefront && Number(metadata.size) <= maxInlineBytes)) {
    return {version:sample.version, url:await inlinePreview(cache,metadata,offer.landingPhoto,sample.bytes)};
  }
  const emulator = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  if (emulator && /^(localhost|127\.0\.0\.1):\d+$/.test(emulator)) {
    return {url:'http://' + emulator + '/v0/b/' + cache.bucket.name + '/o/' + encodeURIComponent(cache.name) +
      '?alt=media&token=' + metadata.metadata?.firebaseStorageDownloadTokens};
  }
  const [url] = await cache.getSignedUrl({version:'v4', action:'read', expires:Date.now()+10*60000,
    queryParams:{generation:String(metadata.generation)}});
  return {url};
});
import {permitsMusicSample} from './mediaMusicLicense';
