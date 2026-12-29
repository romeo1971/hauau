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
Object.defineProperty(exports, "__esModule", { value: true });
exports.transcribeAvatarAudio = exports.listAvatarVoices = exports.annotateAvatarImage = void 0;
const admin = __importStar(require("firebase-admin"));
const chatCapabilities_1 = require("./chatCapabilities");
const circles_1 = require("./circles");
const mediaPricing_1 = require("./mediaPricing");
const providerWork_1 = require("./providerWork");
const https_1 = require("firebase-functions/v2/https");
const region = 'us-central1';
async function providerJson(url, init, timeoutMs, message) {
    var _a;
    try {
        const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
        if (response.ok)
            return await response.json();
        await ((_a = response.body) === null || _a === void 0 ? void 0 : _a.cancel());
    }
    catch (_b) {
        // Keep provider diagnostics, credentials and response data out of client errors.
    }
    throw new https_1.HttpsError('unavailable', message);
}
const visionFeatures = [
    'LABEL_DETECTION', 'OBJECT_LOCALIZATION', 'FACE_DETECTION', 'TEXT_DETECTION',
    'DOCUMENT_TEXT_DETECTION', 'SAFE_SEARCH_DETECTION', 'IMAGE_PROPERTIES', 'CROP_HINTS',
    'WEB_DETECTION', 'PRODUCT_SEARCH', 'LANDMARK_DETECTION', 'LOGO_DETECTION',
].map(type => ({ type, maxResults: ['SAFE_SEARCH_DETECTION', 'IMAGE_PROPERTIES', 'CROP_HINTS'].includes(type) ? 10 : 50 }));
exports.annotateAvatarImage = (0, https_1.onCall)({ region, secrets: ['GOOGLE_CLOUD_VISION_API_KEY'] }, async (request) => {
    var _a, _b;
    if (!request.auth || !((_a = request.auth.token.firebase) === null || _a === void 0 ? void 0 : _a.sign_in_provider) ||
        request.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new https_1.HttpsError('unauthenticated', 'Sign in to analyse images.');
    }
    const image = (_b = request.data) === null || _b === void 0 ? void 0 : _b.image;
    if (typeof image !== 'string' || !image || image.length > 10000000 || image.length % 4 !== 0 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(image))
        throw new https_1.HttpsError('invalid-argument', 'Image required.');
    const body = JSON.stringify({ requests: [{ image: { content: image }, features: visionFeatures }] });
    if (body.length > 10000000)
        throw new https_1.HttpsError('invalid-argument', 'Image too large for analysis.');
    const timeout = 30000;
    return (0, providerWork_1.providerWork)(request.auth.uid, 'vision', Buffer.from(image, 'base64'), timeout, () => providerJson('https://vision.googleapis.com/v1/images:annotate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': process.env.GOOGLE_CLOUD_VISION_API_KEY },
        body,
    }, timeout, 'Image analysis unavailable.'));
});
exports.listAvatarVoices = (0, https_1.onCall)({ region, secrets: ['ELEVENLABS_API_KEY'] }, async (request) => {
    if (!request.auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to list voices.');
    const { voices } = await providerJson('https://api.elevenlabs.io/v1/voices', {
        headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY },
    }, 15000, 'Voice list unavailable.');
    return { voices: voices.filter(voice => voice.category && voice.category !== 'cloned').map(({ voice_id, name, category, preview_url, labels }) => ({ voice_id, name, category: category !== null && category !== void 0 ? category : null, preview_url: preview_url !== null && preview_url !== void 0 ? preview_url : null, labels: labels !== null && labels !== void 0 ? labels : {} })) };
});
exports.transcribeAvatarAudio = (0, https_1.onRequest)({
    region, cors: true, invoker: 'public', secrets: ['OPENAI_API_KEY'], timeoutSeconds: 120,
}, async (req, res) => {
    var _a;
    if (req.method !== 'POST') {
        res.sendStatus(405);
        return;
    }
    if (!(0, chatCapabilities_1.liveVoiceChat)()) {
        res.sendStatus(404);
        return;
    }
    const match = /^Bearer (\S+)$/i.exec(req.get('authorization') || '');
    if (!match) {
        res.sendStatus(401);
        return;
    }
    const caller = await admin.auth().verifyIdToken(match[1], true).catch(() => null);
    if (!caller) {
        res.sendStatus(401);
        return;
    }
    if (!((_a = caller.firebase) === null || _a === void 0 ? void 0 : _a.sign_in_provider) || caller.firebase.sign_in_provider === 'anonymous') {
        res.sendStatus(403);
        return;
    }
    const type = (req.get('content-type') || '').split(';')[0];
    const formats = {
        'audio/wav': 'wav', 'audio/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a',
        'audio/ogg': 'ogg', 'audio/x-wav': 'wav',
    };
    if (!formats[type] || !req.rawBody.length) {
        res.sendStatus(400);
        return;
    }
    if (req.rawBody.length > 25000000) {
        res.sendStatus(413);
        return;
    }
    let context;
    try {
        context = JSON.parse(decodeURIComponent(req.get('x-hauau-chat') || ''));
    }
    catch (_b) { }
    if (!Array.isArray(context) || context.length !== 3 || !context.every(mediaPricing_1.validMediaId)) {
        res.sendStatus(403);
        return;
    }
    const [avatarId, circleId, revision] = context;
    const timeout = 90000;
    try {
        const result = await (0, providerWork_1.providerWork)(caller.uid, 'transcription', req.rawBody, timeout, async () => {
            const form = new FormData();
            form.set('model', 'whisper-1');
            form.set('file', new Blob([new Uint8Array(req.rawBody)], { type }), 'recording.' + formats[type]);
            return await providerJson('https://api.openai.com/v1/audio/transcriptions', {
                method: 'POST', headers: { Authorization: 'Bearer ' + process.env.OPENAI_API_KEY }, body: form,
            }, timeout, 'Transcription unavailable.');
        }, async (tx) => {
            const avatar = await tx.get(admin.firestore().collection('avatars').doc(avatarId));
            const { member } = await (0, circles_1.chatMembership)(tx, avatar, caller.uid, circleId, revision);
            if (member.get('answers') >= 5)
                throw new https_1.HttpsError('permission-denied', 'Circle complete.');
        });
        res.json({ text: result.text });
    }
    catch (error) {
        if (error instanceof https_1.HttpsError && error.code === 'resource-exhausted')
            res.sendStatus(429);
        else if (error instanceof https_1.HttpsError && ['permission-denied', 'failed-precondition'].includes(error.code))
            res.sendStatus(403);
        else
            res.status(502).json({ error: 'Transcription unavailable.' });
    }
});
//# sourceMappingURL=providerMedia.js.map