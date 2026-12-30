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
exports.clean = void 0;
exports.isPrincipalAddress = isPrincipalAddress;
exports.requirePrincipal = requirePrincipal;
exports.campaignRole = campaignRole;
exports.appointAdmin = appointAdmin;
exports.catalogPage = catalogPage;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const avatarPublication_1 = require("./avatarPublication");
const campaignSeats_1 = require("./campaignSeats");
const mediaPricing_1 = require("./mediaPricing");
const galleryStorageTier_1 = require("./galleryStorageTier");
const rootEmail = 'struppilog@gmail.com';
const roles = () => admin.firestore().collection('campaignAdmins');
function isPrincipalAddress(email) {
    return (email === null || email === void 0 ? void 0 : email.toLowerCase()) === rootEmail;
}
async function requirePrincipal(tx, uid) {
    if (!uid || await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid) || await campaignRole(uid, tx) !== 'principal')
        throw new https_1.HttpsError('permission-denied', 'principal-required');
}
async function campaignRole(uid, tx) {
    const user = await admin.auth().getUser(uid);
    if (user.disabled || !user.emailVerified)
        return 'none';
    if (isPrincipalAddress(user.email)) {
        const binding = admin.firestore().doc('campaignSettings/principal');
        // A recheck inside a write must read the existing binding in that
        // transaction. Only the normal entry point can establish a new one.
        const isRoot = tx ? (await tx.get(binding)).get('uid') === uid : await binding.firestore.runTransaction(async (tx) => {
            const saved = await tx.get(binding);
            if (saved.exists)
                return saved.get('uid') === uid;
            tx.create(binding, { uid });
            return true;
        });
        if (isRoot)
            return 'principal';
    }
    const role = roles().doc(uid);
    return (tx ? await tx.get(role) : await role.get()).exists ? 'admin' : 'none';
}
async function appointAdmin(uid, email) {
    if (await campaignRole(uid) !== 'principal')
        throw new https_1.HttpsError('permission-denied', 'Principal required.');
    if (typeof email !== 'string' || !email.trim())
        throw new https_1.HttpsError('invalid-argument', 'Email required.');
    const user = await admin.auth().getUserByEmail(email.trim());
    if (!user.emailVerified || user.disabled)
        throw new https_1.HttpsError('failed-precondition', 'Verified account required.');
    const role = roles().doc(user.uid);
    await role.firestore.runTransaction(async (tx) => {
        await requirePrincipal(tx, uid);
        if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, user.uid))
            throw new https_1.HttpsError('failed-precondition', 'Account unavailable.');
        tx.set(role, { appointedBy: uid, email: user.email, appointedAt: admin.firestore.FieldValue.serverTimestamp() });
    });
    return { ok: true };
}
const types = Object.keys(mediaPricing_1.mediaFolders);
const clean = (s, limit = 180) => typeof s === 'string' ? s.trim().slice(0, limit) : '';
exports.clean = clean;
async function catalogPage(input) {
    var _a, _b, _c;
    const selected = input.kind === 'all' ? types : types.filter(t => t === input.kind);
    const index = (_b = (_a = input.cursor) === null || _a === void 0 ? void 0 : _a.group) !== null && _b !== void 0 ? _b : 0;
    if (!selected.length || !Number.isInteger(index) || index < 0 || index >= selected.length)
        throw new https_1.HttpsError('invalid-argument', 'Invalid page.');
    const db = admin.firestore(), kind = selected[index];
    let query = db.collectionGroup(mediaPricing_1.mediaFolders[kind]).orderBy(admin.firestore.FieldPath.documentId()).limit(80);
    const after = (_c = input.cursor) === null || _c === void 0 ? void 0 : _c.after;
    if (after) {
        if (typeof after !== 'string' || after.split('/').length % 2 !== 0 || after.length > 2000)
            throw new https_1.HttpsError('invalid-argument', 'Invalid cursor.');
        query = query.startAfter(db.doc(after));
    }
    const page = await query.get();
    const rows = await (0, galleryStorageTier_1.usableGalleryMedia)(page.docs.filter(d => d.ref.path.split('/').length === 4 && d.ref.path.startsWith('avatars/')));
    const parents = [...new Set(rows.map(d => d.ref.parent.parent.id))];
    const avatars = parents.length ? await db.getAll(...parents.map(id => db.collection('avatars').doc(id))) : [];
    const byId = new Map(avatars.filter(a => input.publicOnly !== true || (0, avatarPublication_1.isLiveAvatar)(a)).map(a => [a.id, a]));
    const search = (0, exports.clean)(input.query).toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const tag = (0, exports.clean)(input.tag).toLocaleLowerCase();
    const items = rows.flatMap(d => {
        const a = byId.get(d.ref.parent.parent.id);
        if (!(a === null || a === void 0 ? void 0 : a.exists) || !(0, exports.clean)(d.get('url'), 3000) || a.get('deleting') || !(0, mediaPricing_1.validMediaId)(a.get('userId')))
            return [];
        const title = (0, exports.clean)(d.get('originalFileName')) || d.id;
        const tags = Array.isArray(d.get('tags')) ? d.get('tags').filter((t) => typeof t === 'string') : [];
        const owner = (0, exports.clean)(a.get('name')) || (0, exports.clean)([a.get('firstName'), a.get('lastName')].filter(Boolean).join(' ')) || a.id;
        const category = (0, exports.clean)(d.get('category'));
        const words = [title, owner, category, kind, ...tags].join(' ').toLocaleLowerCase();
        if (!search.every(word => words.includes(word)) || (tag && ![category, ...tags].some(t => t.toLocaleLowerCase() === tag)))
            return [];
        return [{ avatarId: a.id, mediaId: d.get('id') || d.id, documentId: d.id, mediaType: kind, name: title, owner, ownerId: a.get('userId'), tags, category,
                version: (0, campaignSeats_1.sourceVersion)({ key: (0, mediaPricing_1.mediaKey)([a.id, kind, d.id]), sellerId: a.get('userId'), mediaUrl: (0, mediaPricing_1.identityUrl)(d.data()), sourceCreatedAt: d.createTime }) }];
    });
    const next = page.size === 80 ? { group: index, after: page.docs[79].ref.path } : index + 1 < selected.length ? { group: index + 1 } : null;
    return { items, next };
}
//# sourceMappingURL=campaignCatalog.js.map