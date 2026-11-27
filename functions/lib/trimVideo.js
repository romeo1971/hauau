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
        var _a;
        if (req.method !== 'POST') {
            res.sendStatus(405);
            return;
        }
        const user = await (0, avatarHttpAccess_1.verifiedToken)(req, res);
        if (!user)
            return;
        const { video_url, start_time, end_time } = (_a = req.body) !== null && _a !== void 0 ? _a : {};
        if (typeof video_url !== 'string' || !Number.isFinite(start_time) ||
            !Number.isFinite(end_time) || start_time < 0 || end_time <= start_time) {
            res.status(400).json({ error: 'Invalid video URL or trim interval' });
            return;
        }
        let directory;
        try {
            const bucket = admin.storage().bucket();
            const object = (0, mediaDeletion_1.storageObjectPath)(video_url, bucket.name);
            if (!object || !await ownsVideo(object, user.uid)) {
                res.status(403).json({ error: 'Video access denied' });
                return;
            }
            directory = await fs_1.promises.mkdtemp(path.join(os.tmpdir(), 'profile-video-'));
            const src = path.join(directory, 'source');
            const output = path.join(directory, 'trimmed.mp4');
            await bucket.file(object).download({ destination: src });
            if (ffmpeg_static_1.default)
                fluent_ffmpeg_1.default.setFfmpegPath(ffmpeg_static_1.default);
            // Even a whole-second boundary may fall between keyframes.
            await new Promise((resolve, reject) => {
                (0, fluent_ffmpeg_1.default)(src)
                    .inputOptions(['-protocol_whitelist file', '-format_whitelist mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegvideo,mpegts,asf,flv,ogg,h264,hevc'])
                    .seekInput(start_time).duration(end_time - start_time)
                    .videoCodec('libx264').audioCodec('aac')
                    .videoFilters('pad=ceil(iw/2)*2:ceil(ih/2)*2')
                    .outputOptions(['-movflags +faststart', '-pix_fmt yuv420p'])
                    .on('end', () => resolve()).on('error', reject).save(output);
            });
            const clip = await fs_1.promises.readFile(output);
            if (!await ownsVideo(object, user.uid)) {
                res.status(403).json({ error: 'Video access denied' });
                return;
            }
            res.status(200).type('video/mp4').attachment('trimmed_video.mp4')
                .send(clip);
        }
        catch (_b) {
            functions.logger.warn('Video trim failed');
            res.status(500).json({ error: 'Video trim failed' });
        }
        finally {
            if (directory)
                await fs_1.promises.rm(directory, { recursive: true, force: true });
        }
    });
});
//# sourceMappingURL=trimVideo.js.map