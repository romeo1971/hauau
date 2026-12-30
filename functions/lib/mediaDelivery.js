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
exports.deliverySettings = deliverySettings;
exports.publicMediaUrl = publicMediaUrl;
exports.embedMedia = embedMedia;
exports.embedPosterUrl = embedPosterUrl;
exports.previewUrl = previewUrl;
exports.evictionUrl = evictionUrl;
exports.evictMedia = evictMedia;
const node_crypto_1 = require("node:crypto");
const config_1 = require("./config");
let client;
let settings;
let nextRead = 0;
// The same build can run before R2 provisioning and during a rollback. A missing
// secret preserves the existing authorized Firebase responses. No client flags.
function deliverySettings() {
    if (process.env.FUNCTIONS_EMULATOR === 'true' || process.env.FIRESTORE_EMULATOR_HOST ||
        process.env.FIREBASE_STORAGE_EMULATOR_HOST)
        return Promise.resolve(null);
    if (!settings || Date.now() >= nextRead) {
        nextRead = Date.now() + 300000;
        settings = loadSettings().catch((error) => {
            if ((error === null || error === void 0 ? void 0 : error.code) !== 5)
                console.warn('R2 configuration unavailable. Using Firebase media.');
            return null;
        });
    }
    return settings;
}
async function loadSettings() {
    var _a;
    const project = (0, config_1.activeProjectId)();
    const { SecretManagerServiceClient } = await Promise.resolve().then(() => __importStar(require('@google-cloud/secret-manager')));
    client !== null && client !== void 0 ? client : (client = new SecretManagerServiceClient());
    const [secret] = await client.accessSecretVersion({
        name: 'projects/' + project + '/secrets/HAUAU_MEDIA_DELIVERY/versions/latest',
    }, { timeout: 2500 });
    const data = (_a = secret.payload) === null || _a === void 0 ? void 0 : _a.data;
    const config = JSON.parse((typeof data === 'string' ? Buffer.from(data, 'base64') : Buffer.from(data !== null && data !== void 0 ? data : [])).toString());
    if (config.enabled === false)
        return null;
    const origin = new URL(config.origin);
    if (origin.protocol !== 'https:' || origin.origin !== config.origin ||
        config.project !== project || !/^[a-f0-9]{64}$/.test(config.key))
        throw Error('Invalid delivery settings');
    return { project, origin: origin.origin, key: Buffer.from(config.key, 'hex') };
}
// Only the matching project's Worker may see the origin bearer credential.
// A public read ticket cannot be changed into an eviction command.
function ticket(config, body) {
    const iv = (0, node_crypto_1.randomBytes)(12);
    const cipher = (0, node_crypto_1.createCipheriv)('aes-256-gcm', config.key, iv);
    cipher.setAAD(Buffer.from('hauau-v1:' + config.project));
    const content = Buffer.concat([iv, cipher.update(JSON.stringify(body)), cipher.final(), cipher.getAuthTag()]);
    return config.origin + '/v1/' + content.toString('base64url');
}
function publicMediaUrl(config, avatar, owner, kind, raw, until) {
    try {
        const url = new URL(raw);
        const prefix = '/v0/b/' + config.project + '.firebasestorage.app/o/';
        const token = url.searchParams.get('token');
        if (url.origin !== 'https://firebasestorage.googleapis.com' || url.username || url.password ||
            !url.pathname.startsWith(prefix) || url.hash || url.searchParams.get('alt') !== 'media' ||
            url.searchParams.size !== 2 || !token || !/^[a-zA-Z0-9_-]{16,128}$/.test(token))
            return raw;
        const path = decodeURIComponent(url.pathname.slice(prefix.length));
        const parts = path.split('/');
        if (Buffer.byteLength(path) > 1024 || /[\\\p{Cc}]/u.test(path) ||
            parts.some(p => !p || p === '.' || p === '..'))
            return raw;
        const folders = kind === 'audio' ? ['audio', 'audios'] : [kind + 's'];
        const scope = parts[0] === 'avatars' && parts[1] === avatar && parts.length === 4 && folders.includes(parts[2]);
        const upload = parts[0] === 'users' && parts[1] === owner && parts[2] === 'uploads' &&
            parts.length === 5 && folders.includes(parts[3]);
        const thumb = kind === 'image' && parts[0] === 'avatars' && parts[1] === avatar && parts.length === 5 &&
            ['images', 'videos', 'audio', 'audios'].includes(parts[2]) && parts[3] === 'thumbs';
        const portrait = kind === 'image' && parts[0] === 'avatars' && parts[1] === avatar &&
            parts.length === 3 && /^avatar_\d+\.jpe?g$/i.test(parts[2]);
        if (!scope && !upload && !thumb && !portrait)
            return raw;
        return ticket(config, { op: 'file', kind, path, token, until });
    }
    catch (_a) {
        return raw;
    }
}
// Keep the canonical URLs in Firestore. Rewrite only a verified visitor's
// response after poster lookup, including keys that are indexed by source URL.
function embedMedia(config, profile, owner, until) {
    const mapped = new Map();
    const photo = (url) => {
        if (!url)
            return url;
        if (!mapped.has(url))
            mapped.set(url, publicMediaUrl(config, profile.id, owner, 'image', url, until));
        return mapped.get(url);
    };
    profile.avatarImageUrl = photo(profile.avatarImageUrl);
    profile.imageUrls = profile.imageUrls.map(photo);
    if (profile.heroImageDurations)
        profile.heroImageDurations = Object.fromEntries(Object.entries(profile.heroImageDurations).map(([url, length]) => [photo(url), length]));
    if (profile.feedVideoUrl) {
        profile.feedVideoUrl = publicMediaUrl(config, profile.id, owner, 'video', profile.feedVideoUrl, until);
        if (profile.feedVideoPoster)
            profile.feedVideoPoster = {
                source: profile.feedVideoUrl, url: photo(profile.feedVideoPoster.url),
            };
    }
}
function embedPosterUrl(config, id, version, deadline) {
    return ticket(config, { op: 'poster', id, version, until: Math.min(deadline, Date.now() + 60000) });
}
// Only server-rendered, clipped A/V derivatives. No seller original, receipt,
// admin variant, inline owner media or arbitrary path can be signed here.
async function previewUrl(config, file, generation, kind, size, deadline) {
    if (!Number.isSafeInteger(size) || size <= 0 || file.bucket.name !== config.project + '.firebasestorage.app' ||
        !/^mediaOfferPreviews\/[a-f0-9]{64}\/(preview|campaign-audio)$/.test(file.name) ||
        !/^\d+$/.test(generation))
        return null;
    const until = Math.min(deadline !== null && deadline !== void 0 ? deadline : Infinity, Date.now() + 600000);
    const [source] = await file.getSignedUrl({ action: 'read', version: 'v4', expires: until, queryParams: { generation } });
    return ticket(config, { op: 'sample', path: file.name, kind, source, generation, size, until });
}
function evictionUrl(config, path, generation) {
    return ticket(config, { op: 'delete', path, generation, until: Date.now() + 60000 });
}
async function evictMedia(path, generation) {
    const config = await deliverySettings();
    if (!config)
        return;
    const url = evictionUrl(config, path, generation);
    const res = await fetch(url, { method: 'DELETE', redirect: 'error', signal: AbortSignal.timeout(10000) })
        .catch(() => null);
    if ((res === null || res === void 0 ? void 0 : res.status) !== 204)
        throw Error('R2 eviction failed');
}
//# sourceMappingURL=mediaDelivery.js.map