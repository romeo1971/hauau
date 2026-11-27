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
exports.applyAudioThumbnail = applyAudioThumbnail;
exports.createAudioWaveform = createAudioWaveform;
const admin = __importStar(require("firebase-admin"));
const storage_1 = require("firebase-admin/storage");
const crypto_1 = require("crypto");
const fs_1 = require("fs");
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const fluent_ffmpeg_1 = __importDefault(require("fluent-ffmpeg"));
const ffmpeg_static_1 = __importDefault(require("ffmpeg-static"));
const mediaDeletion_1 = require("./mediaDeletion");
function canUpdate(original, current) {
    var _a;
    return current.exists && ((_a = original.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(current.createTime)) &&
        current.get('url') === original.get('url') &&
        (!current.get('thumbUrl') || current.get('thumbUrl') === original.get('url'));
}
async function applyAudioThumbnail(original, url, ratio) {
    return original.ref.firestore.runTransaction(async (tx) => {
        const current = await tx.get(original.ref);
        if (!canUpdate(original, current))
            return current.exists && current.get('thumbUrl') === url;
        tx.update(original.ref, { thumbUrl: url, aspectRatio: ratio });
        return true;
    });
}
/// Generate only from the uploaded object belonging to this avatar or its owner.
/// Keep the historic canonical waveform name and never replace an existing object.
async function createAudioWaveform(original) {
    var _a;
    const avatar = original.ref.parent.parent;
    const source = original.get('url');
    if (typeof source !== 'string' || !source || !canUpdate(original, await original.ref.get()))
        return false;
    const bucket = admin.storage().bucket();
    const object = (0, mediaDeletion_1.storageObjectPath)(source, bucket.name);
    const ownFile = object && (object.startsWith(`avatars/${avatar.id}/`) ||
        object.startsWith(`users/${(await avatar.get()).get('userId')}/uploads/`));
    // Older media can still use a signed URL from the previous Storage bucket.
    // Fetch those as a public reader; admin access stays scoped to the owner.
    const publicUrl = URL.canParse(source) ? new URL(source) : null;
    const publicStorage = (publicUrl === null || publicUrl === void 0 ? void 0 : publicUrl.protocol) === 'https:' &&
        (publicUrl.hostname === 'firebasestorage.googleapis.com' ||
            publicUrl.hostname === 'storage.googleapis.com' || publicUrl.hostname.endsWith('.storage.googleapis.com'));
    if (!ownFile && !publicStorage)
        return false;
    const key = (0, crypto_1.createHash)('sha256').update(JSON.stringify([original.ref.path,
        original.createTime.seconds, original.createTime.nanoseconds, object || source])).digest('hex');
    const directory = await fs_1.promises.mkdtemp(path.join(os.tmpdir(), 'gallery-wave-'));
    try {
        const input = path.join(directory, 'source');
        const output = path.join(directory, 'wave.png');
        if (ownFile) {
            await bucket.file(object).download({ destination: input });
        }
        else {
            const response = await fetch(source, { redirect: 'error' });
            if (!response.ok)
                throw new Error('Historical audio source unavailable');
            await fs_1.promises.writeFile(input, Buffer.from(await response.arrayBuffer()));
        }
        if (ffmpeg_static_1.default)
            fluent_ffmpeg_1.default.setFfmpegPath(ffmpeg_static_1.default);
        await new Promise((resolve, reject) => {
            (0, fluent_ffmpeg_1.default)(input).inputOptions(['-protocol_whitelist file,pipe'])
                .complexFilter(['showwavespic=s=800x180:colors=0xFFFFFF']).frames(1)
                .on('end', () => resolve()).on('error', reject).save(output);
        });
        const prefix = `avatars/${avatar.id}/audio/thumbs/${original.id}`;
        for (const name of [`${prefix}.png`, `${prefix}_${key}.png`]) {
            const file = bucket.file(name);
            let created = false;
            try {
                await bucket.upload(output, { destination: file, preconditionOpts: { ifGenerationMatch: 0 },
                    metadata: { contentType: 'image/png', cacheControl: 'public,max-age=31536000,immutable',
                        metadata: { audioSource: key, firebaseStorageDownloadTokens: (0, crypto_1.randomUUID)() } } });
                created = true;
            }
            catch (error) {
                if (Number(error.code) !== 412)
                    throw error;
            }
            const [meta] = await file.getMetadata();
            if (((_a = meta.metadata) === null || _a === void 0 ? void 0 : _a.audioSource) !== key)
                continue;
            const url = await (0, storage_1.getDownloadURL)(file);
            const applied = await applyAudioThumbnail(original, url, 800 / 180);
            if (!applied && created && meta.generation) {
                await bucket.file(name, { generation: meta.generation }).delete({ ignoreNotFound: true });
            }
            return applied;
        }
        return false;
    }
    finally {
        await fs_1.promises.rm(directory, { recursive: true, force: true });
    }
}
//# sourceMappingURL=audioWaveform.js.map