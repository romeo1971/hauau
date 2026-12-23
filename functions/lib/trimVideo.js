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
exports.trimVideo = void 0;
const functions = __importStar(require("firebase-functions/v1"));
const cors_1 = __importDefault(require("cors"));
const fluent_ffmpeg_1 = __importDefault(require("fluent-ffmpeg"));
const ffmpeg_static_1 = __importDefault(require("ffmpeg-static"));
const fs_1 = require("fs");
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const admin = __importStar(require("firebase-admin"));
const avatarHttpAccess_1 = require("./avatarHttpAccess");
const mediaDeletion_1 = require("./mediaDeletion");
const mediaPricing_1 = require("./mediaPricing");
const allowCors = (0, cors_1.default)({ origin: true });
// Keep the binary MP4 response intact. Only the requesting owner can observe
// this attempt, even if a proxy buffers the entire HTTP response.
function trimProgress(uid, id, seconds) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9]{20}$/.test(id))
        return;
    const ref = admin.firestore().collection('users').doc(uid).collection('videoTrimProgress').doc(id);
    let lastPercent = 0;
    let lastWrite = Date.now();
    let pending;
    let disabled = false;
    return {
        line(line) {
            if (disabled || pending)
                return;
            if (!seconds) {
                // Full conversion has no selected range. Read the input duration
                // from the same FFmpeg process, without launching a separate probe.
                const duration = /^\s*Duration:\s*(\d+):(\d+):([\d.]+)/.exec(line);
                if (duration)
                    seconds = +duration[1] * 3600 + +duration[2] * 60 + +duration[3];
                return;
            }
            const time = /^out_time_us=(\d+)$/.exec(line);
            if (!time)
                return;
            const percent = Math.floor(Number(time[1]) / (seconds * 10000));
            // Short clips need no status writes. Coalesce longer encodes and
            // reserve completion for the validated MP4 on the client.
            if (percent >= 100 || percent < lastPercent + 5 || Date.now() - lastWrite < 900)
                return;
            lastPercent = percent;
            lastWrite = Date.now();
            pending = Promise.resolve().then(async () => {
                await ref.set({ percent, expiresAt: new Date(lastWrite + 10 * 60 * 1000) });
            }).catch(() => { disabled = true; }).finally(() => { pending = undefined; });
        },
        async close() {
            if (!lastPercent)
                return;
            await pending;
            await ref.delete().catch(() => { }); // TTL also covers a terminated worker.
        },
    };
}
async function ownsVideo(object, uid) {
    const parts = object.split('/');
    if (parts.some(part => !part || part === '.' || part === '..' || part.includes('\\')))
        return false;
    if (parts[0] === 'users') {
        return parts.length >= 5 && parts[1] === uid && parts[2] === 'uploads' && parts[3] === 'videos';
    }
    if (parts[0] !== 'avatars' || !(0, mediaPricing_1.validMediaId)(parts[1]) || parts[2] !== 'videos' || parts.length < 4) {
        return false;
    }
    const avatar = await admin.firestore().collection('avatars').doc(parts[1]).get();
    return avatar.get('userId') === uid && avatar.get('deleting') !== true;
}
exports.trimVideo = functions
    .runWith({ timeoutSeconds: 180, memory: '2GB' })
    .https.onRequest((req, res) => {
    allowCors(req, res, async () => {
        var _a, _b;
        if (req.method !== 'POST') {
            res.sendStatus(405);
            return;
        }
        const user = await (0, avatarHttpAccess_1.verifiedToken)(req, res);
        if (!user)
            return;
        const { video_url, start_time, end_time } = (_a = req.body) !== null && _a !== void 0 ? _a : {};
        // A file that the browser cannot decode needs a playable source before
        // the owner can select a range. Keep the existing trim contract otherwise.
        const convert = ((_b = req.body) === null || _b === void 0 ? void 0 : _b.convert_only) === true;
        if (typeof video_url !== 'string' || !Number.isFinite(start_time) || start_time < 0 ||
            (convert ? start_time !== 0 || end_time !== undefined :
                !Number.isFinite(end_time) || end_time <= start_time)) {
            res.status(400).json({ error: 'Invalid video URL or trim interval' });
            return;
        }
        let directory;
        let progress;
        try {
            const bucket = admin.storage().bucket();
            const object = (0, mediaDeletion_1.storageObjectPath)(video_url, bucket.name);
            if (!object || !await ownsVideo(object, user.uid) ||
                (convert && !/^users\/[^/]+\/uploads\/videos\/trim_[a-zA-Z0-9]{20}$/.test(object))) {
                res.status(403).json({ error: 'Video access denied' });
                return;
            }
            directory = await fs_1.promises.mkdtemp(path.join(os.tmpdir(), 'profile-video-'));
            const src = path.join(directory, 'source');
            const output = path.join(directory, 'trimmed.mp4');
            await bucket.file(object).download({ destination: src });
            progress = trimProgress(user.uid, req.body.progress_id, convert ? undefined : end_time - start_time);
            if (ffmpeg_static_1.default)
                fluent_ffmpeg_1.default.setFfmpegPath(ffmpeg_static_1.default);
            // Even a whole-second boundary may fall between keyframes.
            await new Promise((resolve, reject) => {
                const command = (0, fluent_ffmpeg_1.default)(src)
                    .inputOptions(['-protocol_whitelist file', '-format_whitelist mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegvideo,mpegts,asf,flv,ogg,h264,hevc'])
                    .videoCodec('libx264').audioCodec('aac')
                    .videoFilters('pad=ceil(iw/2)*2:ceil(ih/2)*2')
                    .outputOptions(['-movflags +faststart', '-pix_fmt yuv420p']);
                if (progress) {
                    command.outputOptions(['-nostats', '-progress pipe:2']).on('stderr', progress.line);
                }
                if (convert) {
                    command.outputOptions(['-map 0:V:0', '-map 0:a:0?', '-map_metadata -1', '-map_chapters -1',
                        '-fs ' + (50 * 1024 * 1024)]);
                }
                else {
                    command.seekInput(start_time).duration(end_time - start_time);
                }
                command.on('end', () => resolve()).on('error', reject).save(output);
            });
            if (convert && (await fs_1.promises.stat(output)).size >= 50 * 1024 * 1024) {
                res.status(413).json({ error: 'Video too large' });
                return;
            }
            const clip = await fs_1.promises.readFile(output);
            if (!await ownsVideo(object, user.uid)) {
                res.status(403).json({ error: 'Video access denied' });
                return;
            }
            res.status(200).type('video/mp4').attachment('trimmed_video.mp4')
                .send(clip);
        }
        catch (_c) {
            functions.logger.warn('Video trim failed');
            res.status(500).json({ error: 'Video trim failed' });
        }
        finally {
            if (directory)
                await fs_1.promises.rm(directory, { recursive: true, force: true });
            await (progress === null || progress === void 0 ? void 0 : progress.close());
        }
    });
});
//# sourceMappingURL=trimVideo.js.map