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
exports.evictAvatarPoster = exports.avatarEmbedPoster = void 0;
exports.embedPoster = embedPoster;
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-functions/v2/firestore");
const https_1 = require("firebase-functions/v2/https");
const config_1 = require("./config");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const avatarPublication_1 = require("./avatarPublication");
const avatarShareImage_1 = require("./avatarShareImage");
const mediaDelivery_1 = require("./mediaDelivery");
const mediaPricing_1 = require("./mediaPricing");
// Do not send profile data, the full original, a private placeholder or feed
// cursors to an idle frame. Flutter checks the same grant again on activation.
async function embedPoster(id, version) {
    if (!(0, mediaPricing_1.validMediaId)(id) || (version !== undefined && !/^[a-f0-9]{64}$/.test(version)))
        return null;
    const db = admin.firestore();
    const doc = await db.collection('avatars').doc(id).get();
    if (!(0, avatarPublication_1.isLiveAvatar)(doc))
        return null;
    const owner = doc.get('userId');
    const [expiresAt, owners] = await Promise.all([(0, avatarPublication_1.privateChatDeadline)(doc), (0, stripeAccountOwner_1.activeAccountOwners)(db, [owner])]);
    if (expiresAt <= Date.now() || !owners.has(owner))
        return null;
    if (version !== undefined) {
        const jpeg = await (0, avatarShareImage_1.avatarShareImage)(doc, version);
        return expiresAt > Date.now() ? jpeg : null;
    }
    const image = await (0, avatarShareImage_1.avatarShareImageVersion)(doc);
    if (!image)
        return { id, expiresAt };
    const config = await (0, mediaDelivery_1.deliverySettings)();
    if (expiresAt <= Date.now())
        return null;
    const poster = config ? (0, mediaDelivery_1.embedPosterUrl)(config, id, image, expiresAt)
        : 'https://us-central1-' + (0, config_1.activeProjectId)() + '.cloudfunctions.net/avatarEmbedPoster?id=' + encodeURIComponent(id) + '&version=' + image;
    return { id, expiresAt, poster };
}
exports.avatarEmbedPoster = (0, https_1.onRequest)({ region: 'us-central1', memory: '512MiB', cors: true }, async (req, res) => {
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    const { id, version } = req.query;
    if (req.method !== 'GET' || typeof id !== 'string' || (version !== undefined && typeof version !== 'string')) {
        res.status(400).end();
        return;
    }
    try {
        const result = await embedPoster(id, version);
        if (!result)
            res.status(403).end();
        else if (Buffer.isBuffer(result))
            res.type('image/jpeg').send(result);
        else
            res.json(result);
    }
    catch (_a) {
        res.status(503).end();
    }
});
// Share previews are Firestore derivatives, so a Storage delete event will
// never cover them. A delayed event addresses only the old image version.
exports.evictAvatarPoster = (0, firestore_1.onDocumentWritten)({
    region: 'us-central1', document: 'avatars/{avatarId}/sharePreview/hero', retry: true,
}, async (event) => {
    var _a, _b;
    const version = (_a = event.data) === null || _a === void 0 ? void 0 : _a.before.get('version');
    if (typeof version === 'string' && version !== ((_b = event.data) === null || _b === void 0 ? void 0 : _b.after.get('version'))) {
        await (0, mediaDelivery_1.evictMedia)('poster/' + event.params.avatarId, version);
    }
});
//# sourceMappingURL=avatarEmbedPoster.js.map