"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getMediaOfferPreview = exports.UnsupportedPreviewSource = void 0;
exports.previewSeconds = previewSeconds;
exports.probe = probe;
exports.circleMediaDuration = circleMediaDuration;
exports.encode = encode;
exports.preparedOfferPreview = preparedOfferPreview;
exports.landingPhotoPreview = landingPhotoPreview;
const admin = __importStar(require("firebase-admin"));
const functions = __importStar(require("firebase-functions/v1"));
const ffmpeg_static_1 = __importDefault(require("ffmpeg-static"));
const sharp_1 = __importDefault(require("sharp"));
const node_child_process_1 = require("node:child_process");
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const node_util_1 = require("node:util");
const mediaPricing_1 = require("./mediaPricing");
const mediaTimeline_1 = require("./mediaTimeline");
const campaignOffers_1 = require("./campaignOffers");
const campaignCatalog_1 = require("./campaignCatalog");
const campaignSeats_1 = require("./campaignSeats");
const mediaMoment_1 = require("./mediaMoment");
const avatarPublication_1 = require("./avatarPublication");
const mediaDelivery_1 = require("./mediaDelivery");
const storedVideoPreview_1 = require("./storedVideoPreview");
const exec = (0, node_util_1.promisify)(node_child_process_1.execFile);
const renders = new Map();
const previewError = () => new functions.https.HttpsError('failed-precondition', 'Vorschau nicht verfügbar');
class UnsupportedPreviewSource extends functions.https.HttpsError {
    constructor() { super('failed-precondition', 'Vorschau nicht verfügbar'); }
}
exports.UnsupportedPreviewSource = UnsupportedPreviewSource;
function previewSeconds(duration) {
    return Math.min(duration, Math.max(5, Math.min(25, Math.floor(Math.floor(duration) * 0.15))));
}
// ffmpeg-static ships the encoder but no ffprobe. For containers without a duration
// header (notably MediaRecorder/WebM), 167 seconds of decoded timestamps suffice.
async function probe(input, type, preview) {
    if (!ffmpeg_static_1.default)
        throw previewError();
    const args = ['-nostdin', '-hide_banner', '-protocol_whitelist', 'file,pipe',
        '-format_whitelist', 'mov,matroska,webm,mp3,wav,flac,ogg,aac,aiff,avi,flv,asf,mpeg,mpegts,amr,ac3,caf,h264',
        '-threads', '2', '-i', input];
    const limits = { timeout: 90000, maxBuffer: 256 * 1024 };
    let duration = 0;
    try {
        await exec(ffmpeg_static_1.default, args, limits);
    }
    catch (error) {
        const match = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(String(error.stderr));
        if (match)
            duration = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    }
    const stream = type === 'video' ? '0:v:0' : '0:a:0';
    if (!duration) {
        const measured = await exec(ffmpeg_static_1.default, [...args, '-loglevel', 'error', '-progress', 'pipe:1',
            '-nostats', ...(preview ? ['-t', '167'] : []), '-map', stream, ...(preview ? [] : ['-c', 'copy']), '-f', 'null', '-'], limits);
        for (const match of measured.stdout.matchAll(/out_time_us=(\d+)/g))
            duration = Number(match[1]) / 1000000;
    }
    if (!duration || !Number.isFinite(duration))
        throw new UnsupportedPreviewSource();
    return { args, limits, stream, duration };
}
async function circleMediaDuration(file, type) {
    const dir = await node_fs_1.promises.mkdtemp((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'hauau-circle-'));
    try {
        const input = (0, node_path_1.join)(dir, 'file');
        await file.download({ destination: input });
        return Math.round((await probe(input, type, false)).duration * 1000);
    }
    finally {
        await node_fs_1.promises.rm(dir, { recursive: true, force: true });
    }
}
async function encode(input, output, type, campaignAudio = false) {
    if (!ffmpeg_static_1.default)
        throw previewError();
    const { args, limits, stream, duration } = await probe(input, type, true);
    const codec = type === 'audio' ? ['-vn', '-c:a', 'libmp3lame', '-b:a', '80k', '-f', 'mp3'] :
        ['-map', '0:a:0?', '-vf', "scale=w='min(640,iw)':h='min(640,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,fps=24",
            '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-crf', '30', '-maxrate', '700k', '-bufsize', '350k',
            '-c:a', 'aac', '-b:a', '80k', '-movflags', '+empty_moov+default_base_moof+frag_keyframe+negative_cts_offsets',
            '-frag_duration', '500000', '-f', 'mp4'];
    const seconds = campaignAudio ? Math.min(20, duration) : previewSeconds(duration);
    await exec(ffmpeg_static_1.default, [...args, '-loglevel', 'error', '-t', String(seconds), '-map', stream,
        '-map_metadata', '-1', '-map_chapters', '-1', '-sn', '-dn', ...codec, '-threads', '2', '-y', output], limits);
    return seconds;
}
// Read the actual first complete MP4 fragment emitted by our encoder. Its
// boundary follows the media and includes the initialization and keyframe.
function videoHeader(bytes, duration) {
    let codec = '';
    for (let offset = 0; offset + 8 <= bytes.length;) {
        const end = offset + bytes.readUInt32BE(offset);
        if (end <= offset + 7 || end > bytes.length)
            break;
        const type = bytes.toString('ascii', offset + 4, offset + 8);
        if (type === 'moov') {
            const header = bytes.subarray(offset + 8, end);
            const avc = header.indexOf('avcC');
            if (avc < 0 || avc + 8 > header.length)
                break;
            codec = 'avc1.' + header.subarray(avc + 5, avc + 8).toString('hex');
            if (header.includes(Buffer.from('mp4a')))
                codec += ', mp4a.40.2';
        }
        if (type === 'mdat' && codec)
            return { startBytes: String(end), codecs: codec, duration: String(duration) };
        offset = end;
    }
    throw previewError();
}
async function cachedMetadata(file) {
    try {
        return (await file.getMetadata())[0];
    }
    catch (error) {
        if (error.code === 404)
            return null;
        throw error;
    }
}
async function previewImage(input) {
    const limitInputPixels = 50000000;
    const image = (0, sharp_1.default)(input, { limitInputPixels, pages: 1 });
    const metadata = await image.metadata();
    if (metadata.format !== 'heif' || metadata.compression !== 'hevc')
        return image.rotate();
    const decoder = require('heic-decode');
    const frames = await decoder.all({ buffer: input });
    try {
        const frame = frames[0];
        if (!frame || frame.width * frame.height > limitInputPixels)
            throw previewError();
        const { data } = await frame.decode();
        return (0, sharp_1.default)(Buffer.from(data.buffer, data.byteOffset, data.byteLength), { raw: { width: frame.width, height: frame.height, channels: 4 }, limitInputPixels });
    }
    finally {
        frames.dispose();
    }
}
async function render(source, cache, type, version, created, previous, adminImage, campaignAudio, beforeUpload) {
    var _a, _b;
    const work = await node_fs_1.promises.mkdtemp((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'hauau-offer-'));
    try {
        const input = (0, node_path_1.join)(work, 'source');
        const output = (0, node_path_1.join)(work, 'preview');
        let bytes;
        let videoInfo = {};
        if (adminImage) {
            const [original] = await source.download();
            const image = await previewImage(original);
            bytes = adminImage === 'display'
                ? await image.jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer()
                : await image.resize({ width: 960, height: 960, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
        }
        else {
            await source.download({ destination: input });
            if (type === 'image') {
                await (await previewImage(await node_fs_1.promises.readFile(input)))
                    .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true }).blur(6).jpeg({ quality: 55 }).toFile(output);
            }
            else {
                const duration = await encode(input, output, type, campaignAudio);
                if (type === 'video')
                    videoInfo = videoHeader(await node_fs_1.promises.readFile(output), duration);
                if (campaignAudio)
                    videoInfo.sampleDurationMs = String(Math.round(duration * 1000));
            }
        }
        if (beforeUpload)
            await beforeUpload();
        const contentType = type === 'video' ? 'video/mp4' : type === 'audio' ? 'audio/mpeg' : 'image/jpeg';
        try {
            const options = {
                preconditionOpts: { ifGenerationMatch: (_a = previous === null || previous === void 0 ? void 0 : previous.generation) !== null && _a !== void 0 ? _a : 0 },
                metadata: { contentType, cacheControl: 'private,max-age=300',
                    metadata: { previewVersion: version, sourceCreated: String(created.toMillis()), ...videoInfo,
                        ...((adminImage || campaignAudio) && { sourceNanoseconds: String(created.nanoseconds) }),
                        ...(!adminImage && process.env.FIREBASE_STORAGE_EMULATOR_HOST ? { firebaseStorageDownloadTokens: (0, node_crypto_1.randomUUID)() } : {}) } }
            };
            if (bytes)
                await cache.save(bytes, { ...options, resumable: false });
            else
                await cache.bucket.upload(output, { ...options, destination: cache.name });
        }
        catch (error) {
            if (Number(error.code) !== 412)
                throw error;
        }
        const winner = (await cache.getMetadata())[0];
        if (((_b = winner.metadata) === null || _b === void 0 ? void 0 : _b.previewVersion) !== version)
            throw previewError();
        return { metadata: winner, bytes };
    }
    finally {
        await node_fs_1.promises.rm(work, { recursive: true, force: true });
    }
}
async function publishedOffer(uid, data) {
    const curator = uid && (data === null || data === void 0 ? void 0 : data.adminPreview) === true && await (0, campaignCatalog_1.campaignRole)(uid) !== 'none';
    if ((data === null || data === void 0 ? void 0 : data.adminMediaView) === true && !curator)
        throw new functions.https.HttpsError('permission-denied', 'Admin required.');
    if (!uid && (data === null || data === void 0 ? void 0 : data.creatorPreview) === true)
        throw new functions.https.HttpsError('unauthenticated', 'Anmeldung erforderlich');
    const creator = !!uid && (data === null || data === void 0 ? void 0 : data.creatorPreview) === true;
    if (!creator && !curator && !(data === null || data === void 0 ? void 0 : data.campaignId) && (!(0, mediaPricing_1.validMediaId)(data === null || data === void 0 ? void 0 : data.playlistId) || !(0, mediaPricing_1.validMediaId)(data === null || data === void 0 ? void 0 : data.itemId)))
        throw previewError();
    return admin.firestore().runTransaction(async (tx) => {
        var _a;
        const offer = await (0, mediaPricing_1.readMediaOffer)(tx, data, creator || curator ? 'historical' : 'offer');
        const deadline = data.embed === true ? await (0, avatarPublication_1.privateChatDeadline)(offer.avatar, tx) : undefined;
        if (deadline !== undefined && deadline <= Date.now())
            throw previewError();
        if (data.timelineVersion && (data.timelineVersion !== (0, campaignSeats_1.sourceVersion)(offer) || data.timelineGeneration !== ((_a = offer.musicRights) === null || _a === void 0 ? void 0 : _a.sourceGeneration)))
            throw previewError();
        if (data.adminMediaView === true && (offer.avatar.get('deleting') || (data.version && data.version !== (0, campaignSeats_1.sourceVersion)(offer))))
            throw previewError();
        if (creator) {
            if (offer.sellerId !== uid || offer.avatar.get('deleting') || data.version !== (0, campaignSeats_1.sourceVersion)(offer))
                throw previewError();
            return { ...offer, landingPhoto: false, deadline };
        }
        const campaign = !curator && data.campaignId ? await (0, campaignOffers_1.accessibleCampaign)(tx, data.campaignId, offer, uid) : null;
        const available = curator || campaign || (!data.campaignId && (await (0, mediaTimeline_1.publishedItems)(tx, uid !== null && uid !== void 0 ? uid : null, offer.avatar, data, offer)).length > 0);
        if (!available) {
            throw new functions.https.HttpsError('permission-denied', 'Angebot nicht veröffentlicht');
        }
        const timelineSong = !data.campaignId && !data.adminPreview && !data.timelineVersion && (0, mediaTimeline_1.hasTimelineAudioSource)(offer);
        if (!curator && offer.sellerId !== uid && !timelineSong && !await (0, mediaMusicLicense_1.permitsMusicSample)(offer))
            throw new functions.https.HttpsError('failed-precondition', 'Für diesen Inhalt steht keine öffentliche Vorschau zur Verfügung.');
        const landingPhoto = (campaign === null || campaign === void 0 ? void 0 : campaign.get('pageKind')) === 'creator' && !data.timelineVersion && offer.mediaType === 'image';
        return { ...offer, landingPhoto, deadline };
    }, { readOnly: true });
}
// The storage trigger and an on-demand request may run in separate instances.
// Only a cache miss competes for the lease. A version change has its own key.
async function sharedVideoRender(cache, version, create) {
    var _a, _b;
    const lock = admin.firestore().collection('videoPreviewLeases').doc((0, mediaPricing_1.mediaKey)([cache.name, version]));
    const claimant = (0, node_crypto_1.randomUUID)();
    const deadline = Date.now() + 45000;
    for (let pause = 200; Date.now() < deadline; pause = Math.min(3000, pause * 2)) {
        const mine = await lock.firestore.runTransaction(async (tx) => {
            const current = await tx.get(lock);
            if (current.get('until') > Date.now())
                return false;
            tx.set(lock, { claimant, until: Date.now() + 310000 });
            return true;
        });
        if (mine) {
            try {
                const winner = await cachedMetadata(cache);
                if (((_a = winner === null || winner === void 0 ? void 0 : winner.metadata) === null || _a === void 0 ? void 0 : _a.previewVersion) === version)
                    return { metadata: winner };
                return await create();
            }
            finally {
                await lock.firestore.runTransaction(async (tx) => {
                    if ((await tx.get(lock)).get('claimant') === claimant)
                        tx.delete(lock);
                });
            }
        }
        await new Promise(resolve => setTimeout(resolve, pause));
        const winner = await cachedMetadata(cache);
        if (((_b = winner === null || winner === void 0 ? void 0 : winner.metadata) === null || _b === void 0 ? void 0 : _b.previewVersion) === version)
            return { metadata: winner };
    }
    throw new functions.https.HttpsError('unavailable', 'Preview in progress.');
}
const maxInlineBytes = 6 * 1024 * 1024;
// Only send the checked generation of a bounded preview, never the source.
async function inlinePreview(cache, metadata, landingPhoto = false, rendered) {
    const size = Number(metadata.size);
    if (!metadata.generation || !Number.isSafeInteger(size) || size <= 0 || size > maxInlineBytes)
        throw previewError();
    const file = cache.bucket.file(cache.name, { generation: metadata.generation });
    let bytes = rendered !== null && rendered !== void 0 ? rendered : (await file.download())[0];
    // Keep the public derivative within the existing 250,000-character handoff,
    // including base64 overhead, without touching the stored owner image.
    if (landingPhoto && bytes.length > 187480) {
        bytes = await (0, sharp_1.default)(bytes).resize({ width: 640, height: 640, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 76 }).toBuffer();
        if (bytes.length > 187480)
            bytes = await (0, sharp_1.default)(bytes).resize({ width: 448, height: 448, fit: 'inside' }).jpeg({ quality: 72 }).toBuffer();
    }
    return 'data:' + metadata.contentType + ';base64,' + bytes.toString('base64');
}
async function preparePreview(offer, recheck, adminImage = false, knownVersion, campaignAudio = false, measured = false) {
    var _a, _b;
    if (offer.mediaType === 'document')
        throw previewError(); // Document tiles use a separate thumbnail or file details.
    const path = (0, mediaMoment_1.sourcePath)(offer, offer.mediaUrl);
    if (!path)
        throw previewError();
    const bucket = admin.storage().bucket();
    const variant = adminImage === 'display' ? 'admin-display-image' : adminImage ? 'admin-image' : campaignAudio ? 'campaign-audio' : 'preview';
    const cache = bucket.file((0, mediaPricing_1.offerPreviewPath)(offer.avatarId, offer.mediaType, offer.documentId, variant));
    // A browser holding this version needs only the current source generation.
    const [[original], stored] = await Promise.all([bucket.file(path).getMetadata(), knownVersion ? undefined : cachedMetadata(cache)]);
    if (!original.generation)
        throw previewError();
    if (adminImage === 'landing' && !await (0, mediaMusicLicense_1.permitsMusicSample)(offer, String(original.generation)))
        throw previewError();
    if (Number(original.size) > 1024 * 1024 * 100)
        throw new UnsupportedPreviewSource();
    const version = adminImage ? (0, mediaPricing_1.mediaKey)([adminImage === 'display' ? 'admin-display-image-v1' : 'admin-image-v1', path, String(original.generation), (0, campaignSeats_1.sourceVersion)(offer)]) :
        campaignAudio ? (0, mediaPricing_1.campaignSampleVersion)(path, String(original.generation), (0, campaignSeats_1.sourceVersion)(offer)) :
            (0, mediaPricing_1.offerPreviewVersion)(path, original.generation, offer.sourceCreated, offer.mediaType);
    if (knownVersion === version)
        return { version, unchanged: true };
    let metadata = stored === undefined ? await cachedMetadata(cache) : stored;
    let bytes;
    if (((_a = metadata === null || metadata === void 0 ? void 0 : metadata.metadata) === null || _a === void 0 ? void 0 : _a.previewVersion) !== version || measured && !metadata.metadata.sampleDurationMs) {
        if (process.env.HAUAU_LOCAL_GUEST_READ_ONLY === '1')
            throw previewError();
        async function confirmSource() {
            const [current, [source]] = await Promise.all([recheck(), bucket.file(path).getMetadata()]);
            if ((0, campaignSeats_1.sourceVersion)(current) !== (0, campaignSeats_1.sourceVersion)(offer) || source.generation !== original.generation ||
                (adminImage && current.thumbUrl !== offer.thumbUrl))
                throw previewError();
        }
        const job = cache.name + ':' + version;
        let pending = renders.get(job);
        if (!pending) {
            const type = offer.mediaType;
            const create = () => render(bucket.file(path, { generation: original.generation }), cache, type, version, offer.sourceCreatedAt, metadata, adminImage === 'landing' || adminImage, campaignAudio, type === 'video' ? confirmSource : undefined);
            pending = (type === 'video' ? sharedVideoRender(cache, version, create) : create())
                .finally(() => renders.delete(job));
            renders.set(job, pending);
        }
        ({ metadata, bytes } = await pending);
        // Publication or source can change during decoding. Recheck before granting playback.
        try {
            await confirmSource();
        }
        catch (error) {
            // A deletion trigger may have finished while the encoder still held its local copy.
            const current = await offer.avatar.ref.collection(mediaPricing_1.mediaFolders[offer.mediaType]).doc(offer.documentId).get();
            if (!((_b = current.createTime) === null || _b === void 0 ? void 0 : _b.isEqual(offer.sourceCreatedAt))) {
                await bucket.file(cache.name, { generation: metadata.generation }).delete({ ignoreNotFound: true });
            }
            throw error;
        }
    }
    return { cache, metadata, version, bytes };
}
function preparedOfferPreview(offer, recheck) {
    return preparePreview(offer, recheck);
}
// Only for live creator slots already verified by currentItems. Check sample
// rights separately from sale rights and keep the same generation check as
// the single-file endpoint, including its access recheck after rendering.
async function landingPhotoPreview(offer, campaignId, knownVersion) {
    if (offer.mediaType !== 'image')
        throw previewError();
    const { avatarId, documentId, mediaId, mediaType } = offer;
    const recheck = () => publishedOffer(undefined, { campaignId, avatarId, documentId, mediaId, mediaType });
    const sample = await preparePreview(offer, recheck, 'landing', knownVersion);
    if ('unchanged' in sample)
        return sample;
    return { version: sample.version, url: await inlinePreview(sample.cache, sample.metadata, true, sample.bytes) };
}
exports.getMediaOfferPreview = functions.runWith({ memory: '1GB', timeoutSeconds: 240 }).https.onCall(async (data, context) => {
    var _a, _b, _c, _d, _e, _f, _g;
    const uid = (data === null || data === void 0 ? void 0 : data.embed) === true || ((_c = (_b = (_a = context.auth) === null || _a === void 0 ? void 0 : _a.token) === null || _b === void 0 ? void 0 : _b.firebase) === null || _c === void 0 ? void 0 : _c.sign_in_provider) === 'anonymous' ? undefined : (_d = context.auth) === null || _d === void 0 ? void 0 : _d.uid;
    const recheck = () => publishedOffer(uid, data);
    // publishedOffer verifies the seller and the exact source version for creator previews.
    const ownerPhoto = !!uid && data.creatorPreview === true && data.mediaType === 'image';
    if (data.adminMediaView === true || ownerPhoto) {
        const offer = await recheck();
        const thumbnail = (0, mediaTimeline_1.separatePreviewUrl)(offer.thumbUrl, offer.mediaUrl);
        const path = thumbnail && (0, mediaMoment_1.sourcePath)(offer, thumbnail);
        const displayImage = data.displayImage === true && offer.mediaType === 'image';
        const thumb = !displayImage && path && (offer.mediaType === 'document' || offer.mediaType === 'image') &&
            path.startsWith('avatars/' + offer.avatarId + '/' + mediaPricing_1.mediaFolders[offer.mediaType] + '/thumbs/')
            ? admin.storage().bucket().file(path) : null;
        const meta = thumb && await cachedMetadata(thumb);
        let sample;
        if (thumb && (meta === null || meta === void 0 ? void 0 : meta.generation) && /^image\/(jpeg|png|webp)$/i.test(String(meta.contentType))) {
            sample = { cache: thumb, metadata: meta, version: (0, mediaPricing_1.mediaKey)([thumb.name, String(meta.generation)]) };
        }
        else if (offer.mediaType === 'document') {
            return { details: true };
        }
        else {
            const result = await preparePreview(offer, recheck, displayImage ? 'display' : offer.mediaType === 'image', data.knownVersion);
            if ('unchanged' in result)
                return result;
            sample = result;
        }
        const { cache, metadata, version } = sample;
        if (data.knownVersion === version)
            return { version, unchanged: true };
        const file = cache.bucket.file(cache.name, { generation: metadata.generation });
        if (offer.mediaType === 'video' && data.firstFragment === true) {
            const start = await (0, storedVideoPreview_1.videoStart)(file, metadata, version);
            if (start)
                return start;
        }
        if (offer.mediaType === 'video' && data.continueVersion === version) {
            const start = Number((_e = metadata.metadata) === null || _e === void 0 ? void 0 : _e.startBytes);
            if (Number.isSafeInteger(start) && start > 0 && start <= Number(metadata.size)) {
                const tail = start < Number(metadata.size) ? (await file.download({ start, validation: false }))[0] : Buffer.alloc(0);
                return { version, tail: tail.toString('base64') };
            }
        }
        if (Number(metadata.size) > maxInlineBytes) {
            const [url] = await cache.getSignedUrl({ version: 'v4', action: 'read', expires: Date.now() + 10 * 60000, queryParams: { generation: String(metadata.generation) } });
            return { version, url };
        }
        const bytes = (_f = sample.bytes) !== null && _f !== void 0 ? _f : (await file.download())[0];
        return { version, url: 'data:' + metadata.contentType + ';base64,' + bytes.toString('base64') };
    }
    const offer = await recheck();
    if (offer.mediaType === 'document' && (data.campaignId || data.creatorPreview === true)) {
        const thumbnail = (0, mediaTimeline_1.separatePreviewUrl)(offer.thumbUrl, offer.mediaUrl);
        const path = thumbnail && (0, mediaMoment_1.sourcePath)(offer, thumbnail);
        if (!(path === null || path === void 0 ? void 0 : path.startsWith('avatars/' + offer.avatarId + '/documents/thumbs/')))
            return { details: true };
        const file = admin.storage().bucket().file(path), meta = await cachedMetadata(file);
        if (!(meta === null || meta === void 0 ? void 0 : meta.generation) || !/^image\/(jpeg|png|webp)$/i.test(String(meta.contentType)))
            return { details: true };
        if (!data.timelineVersion && Number(meta.size) <= maxInlineBytes)
            return { url: await inlinePreview(file, meta) };
        const [url] = await file.getSignedUrl({ version: 'v4', action: 'read', expires: Date.now() + 600000, queryParams: { generation: String(meta.generation) } });
        return { url };
    }
    const timeline = !data.campaignId && !data.creatorPreview && !data.adminPreview;
    // The guest has already passed the live campaign check. Validate the stored
    // image against the current object generation before reusing its bytes.
    const guestImage = data.campaignId && !data.timelineVersion && offer.mediaType === 'image';
    // All published creator photos use the existing bounded 960px JPEG.
    // The full-size 'display' variant remains exclusive to the checked owner path.
    const sample = await preparePreview(offer, recheck, offer.landingPhoto, timeline || guestImage ? data.knownVersion : undefined, (!!data.campaignId || data.creatorPreview === true) && offer.mediaType === 'audio', !!data.timelineVersion && !!data.campaignId && offer.mediaType === 'audio');
    if ('unchanged' in sample)
        return sample;
    const { cache, metadata } = sample;
    if (offer.deadline !== undefined && offer.deadline <= Date.now())
        throw previewError();
    if (!data.adminPreview && !data.creatorPreview && offer.sellerId !== uid && (0, avatarPublication_1.isLiveAvatar)(offer.avatar) &&
        (offer.mediaType === 'audio' || offer.mediaType === 'video')) {
        const config = await (0, mediaDelivery_1.deliverySettings)();
        if (config) {
            const url = await (0, mediaDelivery_1.previewUrl)(config, cache, String(metadata.generation), offer.mediaType, Number(metadata.size), offer.deadline)
                .catch(() => null);
            if (url)
                return { version: sample.version, url };
        }
    }
    // Storefront previews can use the same response as the timeline. The
    // separate timeline ad player still needs a streamable HTTP URL.
    const storefront = !data.timelineVersion && (data.campaignId || data.creatorPreview === true);
    if (timeline || (storefront && Number(metadata.size) <= maxInlineBytes)) {
        return { version: sample.version, url: await inlinePreview(cache, metadata, offer.landingPhoto, sample.bytes) };
    }
    const emulator = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
    if (emulator && /^(localhost|127\.0\.0\.1):\d+$/.test(emulator)) {
        return { url: 'http://' + emulator + '/v0/b/' + cache.bucket.name + '/o/' + encodeURIComponent(cache.name) +
                '?alt=media&token=' + ((_g = metadata.metadata) === null || _g === void 0 ? void 0 : _g.firebaseStorageDownloadTokens) };
    }
    const [url] = await cache.getSignedUrl({ version: 'v4', action: 'read', expires: Date.now() + 10 * 60000,
        queryParams: { generation: String(metadata.generation) } });
    return { url };
});
const mediaMusicLicense_1 = require("./mediaMusicLicense");
//# sourceMappingURL=mediaOfferPreview.js.map