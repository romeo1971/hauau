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
const allowCors = (0, cors_1.default)({ origin: true });
exports.trimVideo = functions
    .runWith({ timeoutSeconds: 180, memory: '2GB' })
    .https.onRequest((req, res) => {
    allowCors(req, res, async () => {
        var _a;
        const { video_url, start_time, end_time } = (_a = req.body) !== null && _a !== void 0 ? _a : {};
        if (typeof video_url !== 'string' || !Number.isFinite(start_time) ||
            !Number.isFinite(end_time) || start_time < 0 || end_time <= start_time) {
            res.status(400).json({ error: 'Invalid video URL or trim interval' });
            return;
        }
        let directory;
        try {
            directory = await fs_1.promises.mkdtemp(path.join(os.tmpdir(), 'profile-video-'));
            const src = path.join(directory, 'source');
            const output = path.join(directory, 'trimmed.mp4');
            const source = await fetch(video_url);
            if (!source.ok)
                throw new Error('Video download failed (' + source.status + ')');
            await fs_1.promises.writeFile(src, Buffer.from(await source.arrayBuffer()));
            if (ffmpeg_static_1.default)
                fluent_ffmpeg_1.default.setFfmpegPath(ffmpeg_static_1.default);
            // Even a whole-second boundary may fall between keyframes.
            await new Promise((resolve, reject) => {
                (0, fluent_ffmpeg_1.default)(src).seekInput(start_time).duration(end_time - start_time)
                    .videoCodec('libx264').audioCodec('aac')
                    .videoFilters('pad=ceil(iw/2)*2:ceil(ih/2)*2')
                    .outputOptions(['-movflags +faststart', '-pix_fmt yuv420p'])
                    .on('end', () => resolve()).on('error', reject).save(output);
            });
            res.status(200).type('video/mp4').attachment('trimmed_video.mp4')
                .send(await fs_1.promises.readFile(output));
        }
        catch (error) {
            functions.logger.warn('Video trim failed', error instanceof Error ? error.message : 'unknown');
            res.status(500).json({ error: 'Video trim failed' });
        }
        finally {
            if (directory)
                await fs_1.promises.rm(directory, { recursive: true, force: true });
        }
    });
});
//# sourceMappingURL=trimVideo.js.map