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
exports.stageGhostMedia = stageGhostMedia;
exports.ghostSampleUrl = ghostSampleUrl;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const node_child_process_1 = require("node:child_process");
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const node_os_1 = require("node:os");
const node_util_1 = require("node:util");
const ffmpeg_static_1 = __importDefault(require("ffmpeg-static"));
const sharp_1 = __importDefault(require("sharp"));
const mediaOfferPreview_1 = require("./mediaOfferPreview");
const neutralFormats = { audio: ['flac', 'audio/flac'], video: ['mp4', 'video/mp4'],
    image: ['png', 'image/png'], document: ['txt', 'text/plain; charset=utf-8'] };
const previewFormats = { audio: ['mp3', 'audio/mpeg'], video: ['mp4', 'video/mp4'],
    image: ['jpg', 'image/jpeg'], document: neutralFormats.document };
function asset(path, m, extension) {
    if (!m.generation || !m.crc32c || !Number.isSafeInteger(Number(m.size)) || !Number(m.size))
        throw new https_1.HttpsError('failed-precondition', 'Unvollständige Mediendatei.');
    return { path, generation: String(m.generation), crc32c: m.crc32c, size: Number(m.size), extension };
}
// Only newly encoded bytes and explicitly selected headers leave the private source.
async function stageGhostMedia(id, path, generation, type, name, neutralText) {
    var _a;
    const bucket = admin.storage().bucket(), source = bucket.file(path, { generation });
    const [metadata] = await source.getMetadata();
    const dir = await node_fs_1.promises.mkdtemp((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'hauau-ghost-'));
    const prefix = 'ghostWhiteLabelAssets/' + id + '/' + (0, node_crypto_1.randomUUID)() + '/';
    const saved = [];
    const input = (0, node_path_1.join)(dir, 'source'), neutral = (0, node_path_1.join)(dir, 'neutral'), preview = (0, node_path_1.join)(dir, 'preview');
    async function stage(local, slot, ext, mime) {
        const target = prefix + slot + '.' + ext;
        const [file] = await bucket.upload(local, { destination: target, preconditionOpts: { ifGenerationMatch: 0 },
            metadata: { contentType: mime, cacheControl: 'private, no-store', contentDisposition: 'attachment; filename="GHOST.' + ext + '"' } });
        saved.push(target);
        return asset(target, (await file.getMetadata())[0], ext);
    }
    try {
        await source.download({ destination: input });
        if (type === 'image') {
            await (0, sharp_1.default)(input, { animated: false }).rotate().png().toFile(neutral);
            await (0, sharp_1.default)(neutral).resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true }).blur(6).jpeg().toFile(preview);
        }
        else if (type === 'document') {
            let content = neutralText.trim();
            if (!content) {
                if (!/\.txt$/i.test(name) && ((_a = metadata.contentType) === null || _a === void 0 ? void 0 : _a.split(';')[0]) !== 'text/plain')
                    throw new https_1.HttpsError('failed-precondition', 'Für dieses Dokument ist eine anonyme Textfassung erforderlich.');
                try {
                    content = new TextDecoder('utf-8', { fatal: true }).decode(await node_fs_1.promises.readFile(input)).trim();
                }
                catch (_b) {
                    throw new https_1.HttpsError('failed-precondition', 'Für dieses Dokument ist eine anonyme Textfassung erforderlich.');
                }
            }
            if (!content || /[\x00-\x08\x0b\x0e-\x1f]|(?:https?:\/\/|www\.|%PDF-|<html)/i.test(content))
                throw new https_1.HttpsError('failed-precondition', 'Anonyme Textfassung prüfen.');
            await node_fs_1.promises.writeFile(neutral, content);
            await node_fs_1.promises.writeFile(preview, Array.from(content).slice(0, Math.max(1, Math.min(240, Math.ceil(content.length * .15)))).join(''));
        }
        else {
            if (!ffmpeg_static_1.default)
                throw new https_1.HttpsError('unavailable', 'Media encoder unavailable.');
            const { args } = await (0, mediaOfferPreview_1.probe)(input, type, true);
            const codec = type === 'audio' ? ['-map', '0:a:0', '-vn', '-c:a', 'flac', '-f', 'flac'] :
                ['-map', '0:V:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'veryfast', '-bsf:v', 'filter_units=remove_types=6', '-c:a', 'aac', '-movflags', '+faststart', '-f', 'mp4'];
            await (0, node_util_1.promisify)(node_child_process_1.execFile)(ffmpeg_static_1.default, [...args, '-loglevel', 'error', ...codec, '-map_metadata', '-1', '-map_metadata:s', '-1', '-map_chapters', '-1', '-sn', '-dn', '-threads', '2', '-y', neutral], { timeout: 360000 });
            await (0, mediaOfferPreview_1.encode)(neutral, preview, type);
        }
        const [ext, mime] = neutralFormats[type], [sampleExt, sampleMime] = previewFormats[type];
        const neutralAsset = await stage(neutral, 'neutral', ext, mime);
        const previewAsset = await stage(preview, 'preview', sampleExt, sampleMime);
        const suffix = (0, node_path_1.extname)(name).slice(1).toLowerCase();
        const official = await stage(input, 'official', /^[a-z0-9]{1,10}$/.test(suffix) ? suffix : 'bin', String(metadata.contentType || 'application/octet-stream'));
        return { neutral: neutralAsset, preview: previewAsset, official };
    }
    catch (error) {
        await Promise.allSettled(saved.map(p => bucket.file(p).delete()));
        throw error;
    }
    finally {
        await node_fs_1.promises.rm(dir, { recursive: true, force: true });
    }
}
async function ghostSampleUrl(file) {
    var _a, _b;
    const object = admin.storage().bucket().file(file.path, { generation: file.generation });
    const emulator = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
    if (emulator) {
        const [headers] = await object.getMetadata();
        let token = String((_b = (_a = headers.metadata) === null || _a === void 0 ? void 0 : _a.firebaseStorageDownloadTokens) !== null && _b !== void 0 ? _b : '').split(',')[0];
        if (!token) {
            token = (0, node_crypto_1.randomUUID)();
            await object.setMetadata({ metadata: { firebaseStorageDownloadTokens: token } });
        }
        return 'http://' + emulator + '/v0/b/' + object.bucket.name + '/o/' + encodeURIComponent(file.path) + '?alt=media&token=' + encodeURIComponent(token);
    }
    const [url] = await object.getSignedUrl({ version: 'v4', action: 'read', expires: Date.now() + 5 * 60000,
        responseDisposition: 'inline; filename="GHOST.' + file.extension + '"', queryParams: { generation: file.generation } });
    return url;
}
//# sourceMappingURL=ghostMedia.js.map