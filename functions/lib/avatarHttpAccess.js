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
exports.verifiedToken = verifiedToken;
exports.authorizedMaintenance = authorizedMaintenance;
exports.verifiedCaller = verifiedCaller;
exports.authorizeAvatar = authorizeAvatar;
const avatarPublication_1 = require("./avatarPublication");
const admin = __importStar(require("firebase-admin"));
async function verifiedToken(req, res) {
    var _a;
    const token = (_a = /^Bearer (\S+)$/i.exec(req.get('authorization') || '')) === null || _a === void 0 ? void 0 : _a[1];
    const user = token ? await admin.auth().verifyIdToken(token, true).catch(() => null) : null;
    if (!user) {
        res.sendStatus(401);
        return null;
    }
    return user;
}
async function authorizedMaintenance(req, res) {
    var _a;
    const user = await verifiedToken(req, res);
    if (!user)
        return false;
    if (user.isAdmin !== true) {
        res.sendStatus(403);
        return false;
    }
    const [record, erased] = await Promise.all([
        admin.auth().getUser(user.uid).catch(() => null),
        admin.firestore().doc('accountErasures/' + user.uid).get(),
    ]);
    if (!record || record.disabled || ((_a = record.customClaims) === null || _a === void 0 ? void 0 : _a.isAdmin) !== true || erased.exists) {
        res.sendStatus(403);
        return false;
    }
    return true;
}
async function verifiedCaller(req, res, claimedUid) {
    const user = await verifiedToken(req, res);
    if (!user)
        return null;
    if (user.uid !== claimedUid) {
        res.sendStatus(403);
        return null;
    }
    return user;
}
async function authorizeAvatar(req, res, claimedUid, id, publicChat = false) {
    var _a;
    const user = await verifiedCaller(req, res, claimedUid);
    if (!user)
        return null;
    if (typeof id !== 'string' || !id || id.includes('/')) {
        res.sendStatus(403);
        return null;
    }
    const db = admin.firestore(), root = db.collection('avatars').doc(id);
    const [avatar, member, erasure] = await db.getAll(root, root.collection('avatarMembers').doc(user.uid), db.doc('accountErasures/' + user.uid));
    if (member.get('blocked') === true || erasure.exists) {
        res.sendStatus(403);
        return null;
    }
    if (!avatar.exists || avatar.get('deleting') === true ||
        (avatar.get('userId') !== user.uid && !(publicChat && ((_a = user.firebase) === null || _a === void 0 ? void 0 : _a.sign_in_provider) !== 'anonymous' && await (0, avatarPublication_1.privateChatDeadline)(avatar)))) {
        res.sendStatus(403);
        return null;
    }
    return { uid: user.uid, avatar };
}
//# sourceMappingURL=avatarHttpAccess.js.map