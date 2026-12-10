"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.trackTooLong = exports.maxSingleMs = void 0;
exports.inspectTrackFile = inspectTrackFile;
exports.inspectStoredTrack = inspectStoredTrack;
const https_1 = require("firebase-functions/v2/https");
const node_child_process_1 = require("node:child_process");
const promises_1 = require("node:fs/promises");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const node_util_1 = require("node:util");
const ffmpeg_static_1 = __importDefault(require("ffmpeg-static"));
exports.maxSingleMs = 600000;
const run = (0, node_util_1.promisify)(node_child_process_1.execFile);
const invalid = () => new https_1.HttpsError('failed-precondition', 'Unreadable track.', { reason: 'track-format' });
const trackTooLong = () => new https_1.HttpsError('failed-precondition', 'Maximum track length is 10 minutes.', { reason: 'track-duration' });
exports.trackTooLong = trackTooLong;
/** Measure the end of the last playable packet, including its samples. Container headers
 * and FFmpeg progress time can respectively overestimate and miss the final partial packet. */
async function inspectTrackFile(path, video, silentVideoAllowed = false) {
    var _a;
    if (!ffmpeg_static_1.default)
        throw new Error('Missing media decoder');
    let output;
    try {
        const result = await run(ffmpeg_static_1.default, ['-nostdin', '-v', 'error', '-xerror', '-max_alloc', '67108864',
            '-protocol_whitelist', 'file', '-format_whitelist', 'mp3,wav,aac,ogg,flac,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,aiff,asf,avi,mpeg,mpegts,amr,caf,ac3,eac3',
            '-threads', '1', '-i', path, '-map', silentVideoAllowed ? '0:a?' : '0:a', '-map', video ? '0:V' : '0:V?', '-c:v', 'copy',
            '-c:a', 'pcm_u8', '-ac', '1', '-af', 'asetnsamples=n=32768:p=0', '-f', 'framecrc', 'pipe:1'], { timeout: 45000, killSignal: 'SIGKILL', maxBuffer: 12 * 1024 * 1024 });
        output = result.stdout;
    }
    catch (error) {
        if (typeof error.code === 'string')
            throw error;
        throw invalid();
    }
    const bases = new Map();
    const ends = new Map();
    const mediaStreams = new Set();
    const variableVideo = new Set();
    for (const row of output.split('\n')) {
        const base = /^#tb (\d+): (\d+)\/(\d+)$/.exec(row);
        if (base)
            bases.set(+base[1], [+base[2], +base[3]]);
        const streamHeader = /^#media_type (\d+): (audio|video)$/.exec(row);
        if (streamHeader) {
            mediaStreams.add(+streamHeader[1]);
            if (silentVideoAllowed && streamHeader[2] === 'video')
                variableVideo.add(+streamHeader[1]);
        }
        if (!/^\d+,/.test(row))
            continue;
        const [stream, , pts, duration] = row.split(',', 4).map(Number);
        const tb = bases.get(stream);
        // Browser MediaRecorder may leave intermediate video packet durations unset.
        // Their following presentation timestamps still delimit the actual frames.
        if (!tb || !Number.isSafeInteger(pts) || !Number.isSafeInteger(duration) ||
            duration < 0 || (duration === 0 && !variableVideo.has(stream)))
            throw invalid();
        const end = (pts + duration) * tb[0] * 1000 / tb[1];
        if (end > exports.maxSingleMs)
            throw (0, exports.trackTooLong)();
        ends.set(stream, Math.max((_a = ends.get(stream)) !== null && _a !== void 0 ? _a : 0, end));
    }
    if (!mediaStreams.size || [...mediaStreams].some(id => !ends.get(id)))
        throw invalid();
    return Math.ceil(Math.max(...ends.values()));
}
async function inspectStoredTrack(bucket, path, generation, size, video = false) {
    if (!Number.isSafeInteger(size) || size <= 0 || size >= 50 * 1024 * 1024)
        throw invalid();
    const dir = await (0, promises_1.mkdtemp)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'hauau-track-'));
    try {
        const original = (0, node_path_1.join)(dir, 'original');
        await bucket.file(path, { generation }).download({ destination: original });
        return await inspectTrackFile(original, video);
    }
    finally {
        await (0, promises_1.rm)(dir, { recursive: true, force: true });
    }
}
//# sourceMappingURL=trackDuration.js.map