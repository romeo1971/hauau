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
const https_1 = require("firebase-functions/v2/https");
const region = 'us-central1';
const visionFeatures = [
    'LABEL_DETECTION', 'OBJECT_LOCALIZATION', 'FACE_DETECTION', 'TEXT_DETECTION',
    'DOCUMENT_TEXT_DETECTION', 'SAFE_SEARCH_DETECTION', 'IMAGE_PROPERTIES', 'CROP_HINTS',
    'WEB_DETECTION', 'PRODUCT_SEARCH', 'LANDMARK_DETECTION', 'LOGO_DETECTION',
].map(type => ({ type, maxResults: ['SAFE_SEARCH_DETECTION', 'IMAGE_PROPERTIES', 'CROP_HINTS'].includes(type) ? 10 : 50 }));
exports.annotateAvatarImage = (0, https_1.onCall)({ region, secrets: ['GOOGLE_CLOUD_VISION_API_KEY'] }, async (request) => {
    var _a;
    if (!request.auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to analyse images.');
    const image = (_a = request.data) === null || _a === void 0 ? void 0 : _a.image;
    if (typeof image !== 'string' || !image)
        throw new https_1.HttpsError('invalid-argument', 'Image required.');
    const response = await fetch('https://vision.googleapis.com/v1/images:annotate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': process.env.GOOGLE_CLOUD_VISION_API_KEY },
        body: JSON.stringify({ requests: [{ image: { content: image }, features: visionFeatures }] }),
    });
    if (!response.ok)
        throw new https_1.HttpsError('unavailable', 'Image analysis unavailable.');
    return response.json();
});
exports.listAvatarVoices = (0, https_1.onCall)({ region, secrets: ['ELEVENLABS_API_KEY'] }, async (request) => {
    if (!request.auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to list voices.');
    const response = await fetch('https://api.elevenlabs.io/v1/voices', {
        headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY },
    });
    if (!response.ok)
        throw new https_1.HttpsError('unavailable', 'Voice list unavailable.');
    const { voices } = await response.json();
    return { voices: voices.filter(voice => voice.category && voice.category !== 'cloned').map(({ voice_id, name, category, preview_url, labels }) => ({ voice_id, name, category: category !== null && category !== void 0 ? category : null, preview_url: preview_url !== null && preview_url !== void 0 ? preview_url : null, labels: labels !== null && labels !== void 0 ? labels : {} })) };
});
exports.transcribeAvatarAudio = (0, https_1.onRequest)({
    region, cors: true, invoker: 'public', secrets: ['OPENAI_API_KEY'], timeoutSeconds: 120,
}, async (req, res) => {
    if (req.method !== 'POST') {
        res.sendStatus(405);
        return;
    }
    const match = /^Bearer (\S+)$/.exec(req.get('authorization') || '');
    if (!match) {
        res.sendStatus(401);
        return;
    }
    try {
        await admin.auth().verifyIdToken(match[1]);
    }
    catch (_a) {
        res.sendStatus(401);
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
    const form = new FormData();
    form.set('model', 'whisper-1');
    form.set('file', new Blob([new Uint8Array(req.rawBody)], { type }), 'recording.' + formats[type]);
    const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST', headers: { Authorization: 'Bearer ' + process.env.OPENAI_API_KEY }, body: form,
    });
    if (!response.ok) {
        res.status(502).json({ error: 'Transcription unavailable.' });
        return;
    }
    const result = await response.json();
    res.json({ text: result.text });
});
//# sourceMappingURL=providerMedia.js.map