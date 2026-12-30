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
exports.renderAdVideo = renderAdVideo;
exports.adAsset = adAsset;
exports.releaseAdAssets = releaseAdAssets;
const admin = __importStar(require("firebase-admin"));
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const node_util_1 = require("node:util");
const ffmpeg_static_1 = __importDefault(require("ffmpeg-static"));
const sharp_1 = __importDefault(require("sharp"));
const campaignOffers_1 = require("./campaignOffers");
const mediaPricing_1 = require("./mediaPricing");
const mediaOfferPreview_1 = require("./mediaOfferPreview");
const mediaMoment_1 = require("./mediaMoment");
const profileStorageTier_1 = require("./profileStorageTier");
const exec = (0, node_util_1.promisify)(node_child_process_1.execFile);
const width = 720, height = 1280;
const escapeText = (value) => value.replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const shorten = (value, length) => Array.from(value).length <= length ? value : Array.from(value).slice(0, length - 1).join('') + '…';
async function ownedCover(offer, item) {
    var _a, _b;
    const bucket = admin.storage().bucket();
    for (const url of [offer.thumbUrl, item.picture]) {
        if (!url || url === offer.mediaUrl)
            continue;
        if (url === item.picture) {
            const current = await (0, profileStorageTier_1.profileForViewer)(offer.avatar);
            if (url !== (current.avatarImageUrl || ((_a = current.imageUrls) === null || _a === void 0 ? void 0 : _a[0])))
                continue;
        }
        const path = (0, mediaMoment_1.sourcePath)(offer, url);
        if (!path || path === (0, mediaMoment_1.sourcePath)(offer, offer.mediaUrl))
            continue;
        const file = bucket.file(path);
        let meta;
        try {
            [meta] = await file.getMetadata();
        }
        catch (error) {
            if (Number(error.code) === 404)
                continue;
            throw error;
        }
        if (meta.generation && ((_b = meta.contentType) === null || _b === void 0 ? void 0 : _b.startsWith('image/')) && Number(meta.size) <= 12 * 1024 * 1024)
            return bucket.file(path, { generation: meta.generation });
    }
    return undefined;
}
function titleCard(owner, title, accent) {
    const color = /^#[a-f\d]{6}$/i.test(accent) ? accent : '#ea43aa';
    const words = shorten(title, 68).match(/.{1,23}(?:\s|$)|.{1,23}/gu) || [];
    const lines = words.slice(0, 3).map((s, i) => '<text x="52" y="' + (943 + i * 58) + '" fill="white" font-size="49">' + escapeText(s.trim()) + '</text>').join('');
    return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280" font-family="sans-serif">' +
        '<rect width="720" height="1280" fill="#141219"/><rect x="0" y="102" width="720" height="668" fill="' + color + '"/>' +
        '<text x="52" y="72" font-size="40" font-weight="bold" fill="white">hauau</text>' +
        '<text x="52" y="852" font-size="34" fill="' + color + '">' + escapeText(shorten(owner, 31)) + '</text>' + lines +
        '<text x="52" y="1160" font-size="32" fill="white">Auf hauau entdecken</text></svg>');
}
// Both advertising platforms receive the same short vertical edition of the approved preview.
// The signed download link to a purchased original never leaves Hauau.
async function renderAdVideo(dir, card, preview, type) {
    if (!ffmpeg_static_1.default)
        throw (0, campaignOffers_1.problem)('Videoencoder für Anzeigen nicht verfügbar.');
    const cardPath = (0, node_path_1.join)(dir, 'card.jpg'), output = (0, node_path_1.join)(dir, 'clip.mp4');
    await node_fs_1.promises.writeFile(cardPath, card);
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-filter_complex_threads', '1', '-loop', '1', '-framerate', '25', '-i', cardPath];
    const motion = type === 'video' && !!preview, sound = type === 'audio' && !!preview;
    if (motion || sound)
        args.push('-protocol_whitelist', 'file,pipe', '-i', preview);
    if (motion) {
        // Hauau video previews can legitimately be silent. Both ad exports include AAC.
        const probe = await exec(ffmpeg_static_1.default, ['-hide_banner', '-protocol_whitelist', 'file,pipe', '-i', preview])
            .catch((error) => { var _a; return ({ stderr: (_a = error.stderr) !== null && _a !== void 0 ? _a : '' }); });
        const hasAudio = /Stream #[^\n]*: Audio:/.test(probe.stderr);
        if (!hasAudio)
            args.push('-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo');
        args.push('-filter_complex', '[1:v]fps=25,scale=720:668:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=720:668:(ow-iw)/2:(oh-ih)/2,tpad=stop_mode=clone:stop_duration=8[clip];[0:v][clip]overlay=0:102[v]', '-map', '[v]', '-map', hasAudio ? '1:a:0' : '2:a:0');
    }
    else {
        if (!sound)
            args.push('-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo');
        args.push('-map', '0:v', '-map', '1:a:0');
    }
    args.push('-t', '8', '-af', 'apad', '-c:a', 'aac', '-b:a', '96k', '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p', '-map_metadata', '-1', '-movflags', '+faststart', output);
    const options = { timeout: 90000, maxBuffer: 262144 };
    await exec(ffmpeg_static_1.default, args, options);
    if (motion)
        await exec(ffmpeg_static_1.default, ['-hide_banner', '-loglevel', 'error', '-y', '-i', output, '-frames:v', '1', cardPath], options);
    return { cover: await node_fs_1.promises.readFile(cardPath), video: await node_fs_1.promises.readFile(output) };
}
async function adAsset(campaignId, item, offer, color, recheck) {
    var _a, _b, _c;
    const preview = offer.mediaType === 'document' || !await (0, mediaMusicLicense_1.permitsMusicSample)(offer) ? null : await (0, mediaOfferPreview_1.preparedOfferPreview)(offer, recheck);
    const poster = offer.mediaType === 'video' || offer.mediaType === 'image' ? undefined : await ownedCover(offer, item);
    const key = (0, mediaPricing_1.mediaKey)(['ad-v1', item.version, (_a = preview === null || preview === void 0 ? void 0 : preview.version) !== null && _a !== void 0 ? _a : '', (_b = poster === null || poster === void 0 ? void 0 : poster.name) !== null && _b !== void 0 ? _b : '', String((_c = poster === null || poster === void 0 ? void 0 : poster.generation) !== null && _c !== void 0 ? _c : ''), color, item.owner, item.name]);
    const bucket = admin.storage().bucket(), cache = bucket.file('campaignAdRenditions/' + campaignId + '/' + key + '/clip.mp4');
    const jacket = bucket.file('campaignAdRenditions/' + campaignId + '/' + key + '/cover.jpg');
    const info = { key, title: item.name, owner: item.owner };
    if ((await cache.exists())[0] && (await jacket.exists())[0]) {
        const [[video], [coverBytes]] = await Promise.all([cache.download(), jacket.download()]);
        return { ...info, video, cover: coverBytes };
    }
    const dir = await node_fs_1.promises.mkdtemp((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'hauau-ad-'));
    try {
        const input = (0, node_path_1.join)(dir, 'preview');
        if (preview)
            await bucket.file(preview.cache.name, { generation: preview.metadata.generation }).download({ destination: input });
        const base = (0, sharp_1.default)(titleCard(item.owner, item.name, color));
        const photo = offer.mediaType === 'image' && preview ? input : poster ? (await poster.download())[0] : undefined;
        if (photo) {
            const resized = await (0, sharp_1.default)(photo, { limitInputPixels: 50000000, pages: 1 }).rotate().resize(width, 668, { fit: 'contain', background: '#141219' }).jpeg().toBuffer();
            base.composite([{ input: resized, top: 102, left: 0 }]);
        }
        const card = await base.resize(width, height).jpeg({ quality: 85 }).toBuffer();
        const bytes = await renderAdVideo(dir, card, preview ? input : undefined, offer.mediaType);
        await admin.firestore().doc('campaignAdJobs/' + campaignId).update({ renditionsStored: true });
        await Promise.all([cache.save(bytes.video, { metadata: { contentType: 'video/mp4', cacheControl: 'private' } }),
            jacket.save(bytes.cover, { metadata: { contentType: 'image/jpeg', cacheControl: 'private' } })]);
        return { ...info, ...bytes };
    }
    finally {
        await node_fs_1.promises.rm(dir, { recursive: true, force: true });
    }
}
async function releaseAdAssets(campaignId) {
    const prefix = 'campaignAdRenditions/' + campaignId + '/';
    const [files] = await admin.storage().bucket().getFiles({ prefix });
    await Promise.all(files.filter(file => /^[0-9a-f]{64}\/(clip\.mp4|cover\.jpg)$/.test(file.name.slice(prefix.length)))
        .map(file => file.delete({ ignoreNotFound: true })));
}
const mediaMusicLicense_1 = require("./mediaMusicLicense");
//# sourceMappingURL=campaignAdMedia.js.map