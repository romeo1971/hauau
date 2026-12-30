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
exports.getMomentAvatarLabels = void 0;
exports.momentAvatarLabel = momentAvatarLabel;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const avatarPublication_1 = require("./avatarPublication");
const publicAvatarDirectory_1 = require("./publicAvatarDirectory");
const profileStorageTier_1 = require("./profileStorageTier");
function momentAvatarLabel(uid, id, avatar) {
    if (!avatar || avatar.deleting === true)
        return null;
    const profile = avatar.userId === uid ? avatar : (0, publicAvatarDirectory_1.projectPublicAvatar)(id, avatar);
    if (!profile)
        return null;
    const name = [profile.nickname, profile.firstName, profile.lastName]
        .find(value => typeof value === 'string' && value.trim());
    return { id, name: typeof name === 'string' ? name.trim() : 'Avatar',
        image: typeof profile.avatarImageUrl === 'string' ? profile.avatarImageUrl : null };
}
exports.getMomentAvatarLabels = (0, https_1.onCall)({ region: 'us-central1' }, async ({ auth, data }) => {
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Login required');
    if (!Array.isArray(data === null || data === void 0 ? void 0 : data.ids) || data.ids.length > 30 ||
        data.ids.some((id) => typeof id !== 'string' || !id || id.includes('/') || id.length > 1500)) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid avatar IDs');
    }
    const ids = [...new Set(data.ids)];
    if (!ids.length)
        return [];
    const db = admin.firestore();
    const docs = await db.getAll(...ids.map(id => db.collection('avatars').doc(id)), {
        fieldMask: ['userId', 'deleting', 'isPublic', 'nickname', 'firstName', 'lastName', 'nicknamePublic',
            'firstNamePublic', 'lastNamePublic', 'avatarImageUrl', 'imageUrls', 'storagePremiumUrls', 'storageProfileRevision', 'training.heroVideoUrl'],
    });
    return (await Promise.all(docs.filter(d => d.get('userId') === auth.uid || (0, avatarPublication_1.isLiveAvatar)(d))
        .map(async (doc) => momentAvatarLabel(auth.uid, doc.id, doc.get('userId') === auth.uid ? doc.data() : await (0, profileStorageTier_1.profileForViewer)(doc))))).filter(Boolean);
});
//# sourceMappingURL=momentAvatarLabels.js.map