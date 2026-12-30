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
exports.imageThumbnail = void 0;
exports.thumbnailUrl = thumbnailUrl;
exports.thumbnailFile = thumbnailFile;
const admin = __importStar(require("firebase-admin"));
const v1_1 = require("firebase-functions/v1");
const avatarAccess_1 = require("./avatarAccess");
const mediaPricing_1 = require("./mediaPricing");
const config_1 = require("./config");
const galleryStorageTier_1 = require("./galleryStorageTier");
// The stored URL is a locator. It never grants direct Storage access.
function thumbnailUrl(avatar, image, file, generation, project = (0, config_1.activeProjectId)()) {
    const query = new URLSearchParams({ avatar, image, file, generation });
    return `https://us-central1-${project}.cloudfunctions.net/imageThumbnail?${query}`;
}
async function thumbnailFile(db, query, project = (0, config_1.activeProjectId)(), authenticated) {
    const { avatar, image, file, generation } = query;
    if (!(0, mediaPricing_1.validMediaId)(avatar) || !(0, mediaPricing_1.validMediaId)(image) || typeof file !== 'string' ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(file) ||
        typeof generation !== 'string' || !/^\d+$/.test(generation))
        return null;
    const url = thumbnailUrl(avatar, image, file, generation, project);
    return db.runTransaction(async (tx) => {
        const ref = db.collection('avatars').doc(avatar);
        const [profile, row] = await tx.getAll(ref, ref.collection('images').doc(image));
        if (!profile.exists || !row.exists || row.get('thumbUrl') !== url || row.get('thumbnailLocator') !== url ||
            row.get('thumbnailSource') !== row.get('url') || row.get('rightsUid') !== profile.get('userId') ||
            row.get('saleSuspended') === true)
            return null;
        await (0, avatarAccess_1.assertAvatarViewer)(tx, profile, authenticated !== null && authenticated !== void 0 ? authenticated : null);
        if (authenticated !== profile.get('userId') && !await (0, galleryStorageTier_1.galleryMediaUsable)(row, tx))
            return null;
        return { path: `avatars/${avatar}/images/thumbs/${image}_${file}.jpg`, generation };
    }, { readOnly: true });
}
exports.imageThumbnail = v1_1.https.onRequest(async (req, res) => {
    res.set('Cache-Control', 'private,no-store');
    res.set('Access-Control-Allow-Origin', '*');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Access-Control-Allow-Headers', 'Authorization');
    if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.sendStatus(405);
        return;
    }
    try {
        const header = req.get('Authorization');
        const login = (header === null || header === void 0 ? void 0 : header.startsWith('Bearer ')) ? await admin.auth().verifyIdToken(header.slice(7)).catch(() => null) : null;
        if (header && !login) {
            res.sendStatus(401);
            return;
        }
        const file = await thumbnailFile(admin.firestore(), req.query, (0, config_1.activeProjectId)(), login === null || login === void 0 ? void 0 : login.uid);
        if (file) {
            const [bytes] = await admin.storage().bucket().file(file.path, { generation: file.generation }).download();
            res.type('image/jpeg').send(bytes);
            return;
        }
    }
    catch (error) {
        const code = error.code;
        if (code !== 404 && code !== 'permission-denied') {
            res.sendStatus(503);
            return;
        }
    }
    res.sendStatus(404);
});
//# sourceMappingURL=imageThumbnail.js.map