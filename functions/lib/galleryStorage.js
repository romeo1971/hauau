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
exports.manageGalleryStorage = void 0;
exports.classifyLegacyGallery = classifyLegacyGallery;
exports.reconcileGalleryTiers = reconcileGalleryTiers;
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const galleryStorageTier_1 = require("./galleryStorageTier");
const ownerStorage_1 = require("./ownerStorage");
const mediaDeletion_1 = require("./mediaDeletion");
const profileStorageTier_1 = require("./profileStorageTier");
const collections = ['images', 'videos', 'audios', 'documents'];
const validId = (id) => typeof id === 'string' && id.length > 0 && id.length <= 512 &&
    !id.includes('/') && id !== '.' && id !== '..';
const conflict = () => new https_1.HttpsError('aborted', 'Gallery changed. Refresh the selection.');
const denied = () => new https_1.HttpsError('permission-denied', 'Gallery unavailable.');
const tierOf = (doc) => doc.get('storageTier') === 'premium' ? 'premium' : 'basic';
function pathOf(row, uid) {
    var _a;
    const avatar = row.ref.parent.parent;
    const bucket = (_a = admin.app().options.storageBucket) !== null && _a !== void 0 ? _a : '';
    const raw = row.get('storagePath');
    const source = bucket && (0, mediaDeletion_1.storageObjectPath)(row.get('url'), bucket);
    const path = (bucket && (0, mediaDeletion_1.storageObjectPath)(raw, bucket)) || raw || source;
    if (typeof path !== 'string' || (source && path !== source) || !path.split('/').every(validId))
        return;
    if (path.startsWith('avatars/' + avatar.id + '/') || path.startsWith('users/' + uid + '/uploads/'))
        return path;
    return undefined;
}
async function groups(avatar, uid, tx) {
    const pages = await Promise.all(collections.map(name => {
        const query = avatar.collection(name).select('storagePath', 'url', 'storageTier', 'storageTierOwner');
        return tx ? tx.get(query) : query.get();
    }));
    const files = new Map();
    for (const page of pages)
        for (const row of page.docs) {
            const path = pathOf(row, uid);
            if (!path)
                continue;
            if (!files.has(path))
                files.set(path, { path, rows: [] });
            files.get(path).rows.push(row);
        }
    return [...files.values()];
}
async function inventory(tx, files, uid) {
    const objects = new Map();
    for (let i = 0; i < files.length; i += 200) {
        const batch = files.slice(i, i + 200);
        const docs = await tx.getAll(...batch.map(file => (0, ownerStorage_1.fileRef)((0, ownerStorage_1.hash)(file.path))));
        docs.forEach((doc, index) => {
            const path = batch[index].path;
            if (doc.get('uid') === uid && doc.get('path') === path && !doc.get('deleted') &&
                Number.isSafeInteger(doc.get('bytes')) && doc.get('bytes') >= 0)
                objects.set(path, doc);
        });
    }
    return objects;
}
// Only classifications change. No object is moved, copied or renamed, so
// checkout references and the owner's existing downloads remain valid.
function writeTiers(tx, usage, avatars, items) {
    var _a, _b;
    let delta = 0;
    const links = new Map();
    for (const { file, object, tier } of items) {
        if (tierOf(object) !== tier) {
            delta += tier === 'premium' ? object.get('bytes') : -object.get('bytes');
            tx.update(object.ref, { storageTier: tier });
        }
        for (const row of file.rows) {
            tx.update(row.ref, { storageTier: tier, storageTierOwner: usage.id });
            const id = row.ref.parent.parent.id;
            if (!links.has(id))
                links.set(id, []);
            if (typeof row.get('url') === 'string')
                links.get(id).push({ url: row.get('url'), storageTier: tier });
        }
    }
    if (items.length) {
        const premiumBytes = Number((_a = usage.get('premiumBytes')) !== null && _a !== void 0 ? _a : 0) + delta;
        if (premiumBytes < 0 || premiumBytes > Number((_b = usage.get('bytes')) !== null && _b !== void 0 ? _b : 0))
            throw conflict();
        tx.update(usage.ref, { premiumBytes, storageTierRevision: firestore_1.FieldValue.increment(1) });
        for (const avatar of avatars) {
            const changed = links.get(avatar.id);
            if (!changed)
                continue;
            const patch = (0, profileStorageTier_1.profileStoragePatch)(avatar, changed);
            if (patch)
                tx.update(avatar.ref, patch);
        }
        tx.set(usage.ref.firestore.doc('publicAvatarDirectory/changes'), { revision: firestore_1.FieldValue.serverTimestamp() }, { merge: true });
    }
    return delta;
}
// Accounts predating separate quotas: retain older files in Basic. Only
// unassigned originals are eligible. Explicit choices survive retries.
async function classifyLegacyGallery(usage) {
    if (!usage.get('initialized') || (0, galleryStorageTier_1.tierUsage)(usage).basicBytes <= galleryStorageTier_1.freeBytes)
        return;
    const db = usage.ref.firestore, uid = usage.id;
    const avatars = await db.collection('avatars').where('userId', '==', uid).select('deleting').get();
    const byPath = new Map();
    for (const avatar of avatars.docs)
        if (!avatar.get('deleting')) {
            for (const file of await groups(avatar.ref, uid)) {
                const existing = byPath.get(file.path);
                if (existing)
                    existing.rows.push(...file.rows);
                else
                    byPath.set(file.path, file);
            }
        }
    const candidates = [...byPath.values()].filter(file => file.rows.every(d => !d.get('storageTier')));
    candidates.sort((a, b) => b.rows[0].createTime.toMillis() - a.rows[0].createTime.toMillis() ||
        a.path.localeCompare(b.path));
    for (let i = 0; i < candidates.length; i += 80) {
        const batch = candidates.slice(i, i + 80);
        const parents = new Map(batch.flatMap(file => file.rows.map(r => [r.ref.parent.parent.id, r.ref.parent.parent])));
        const done = await db.runTransaction(async (tx) => {
            const [current, erase, ...profiles] = await tx.getAll(usage.ref, db.doc('accountErasures/' + uid), ...parents.values());
            let excess = (0, galleryStorageTier_1.tierUsage)(current).basicBytes - galleryStorageTier_1.freeBytes;
            if (erase.exists || excess <= 0)
                return true;
            if (profiles.some(a => a.get('userId') !== uid || a.get('deleting')))
                throw conflict();
            const refs = batch.flatMap(file => file.rows.map(row => row.ref));
            const rows = await tx.getAll(...refs, { fieldMask: ['storagePath', 'url', 'storageTier'] });
            const objects = await inventory(tx, batch, uid);
            const changes = [];
            let offset = 0;
            for (const file of batch) {
                const currentRows = rows.slice(offset, offset + file.rows.length);
                offset += file.rows.length;
                const object = objects.get(file.path);
                if (currentRows.some(row => !row.exists || pathOf(row, uid) !== file.path || row.get('storageTier')))
                    continue;
                if (!object)
                    continue;
                changes.push({ file: { ...file, rows: currentRows }, object, tier: 'premium' });
                if (tierOf(object) === 'basic')
                    excess -= object.get('bytes');
                if (excess <= 0)
                    break;
            }
            writeTiers(tx, current, profiles, changes);
            return excess <= 0;
        });
        if (done)
            return;
    }
}
exports.manageGalleryStorage = (0, https_1.onCall)({ region: 'us-central1', timeoutSeconds: 300 }, async (req) => {
    var _a, _b;
    const uid = (_a = req.auth) === null || _a === void 0 ? void 0 : _a.uid;
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    const { action, expectedUserId, avatarId, collection, mediaId, tier, storagePath, currentTier } = (_b = req.data) !== null && _b !== void 0 ? _b : {};
    if (expectedUserId !== uid)
        throw denied();
    if (!validId(avatarId) || !['status', 'assign'].includes(action) || (action === 'assign' &&
        (!collections.includes(collection) || !validId(mediaId) || !['basic', 'premium'].includes(tier) ||
            typeof storagePath !== 'string' || !['basic', 'premium'].includes(currentTier))))
        throw new https_1.HttpsError('invalid-argument', 'Invalid gallery selection.');
    const db = admin.firestore(), ref = db.collection('avatars').doc(avatarId), erase = db.doc('accountErasures/' + uid);
    function check(avatar, erasure) {
        if (erasure.exists || avatar.get('userId') !== uid || avatar.get('deleting'))
            throw denied();
    }
    const [owner, erasure] = await db.getAll(ref, erase, { fieldMask: ['userId', 'deleting'] });
    check(owner, erasure);
    const root = await (0, ownerStorage_1.storageUsage)(uid);
    await classifyLegacyGallery(root);
    return db.runTransaction(async (tx) => {
        var _a;
        const [avatar, deletion, usage] = await tx.getAll(ref, erase, root.ref);
        check(avatar, deletion);
        if (!usage.get('initialized'))
            throw conflict();
        const totals = (0, galleryStorageTier_1.tierUsage)(usage);
        const files = await groups(ref, uid, tx);
        const objects = await inventory(tx, files, uid);
        if (action === 'assign') {
            const file = files.find(f => f.path === storagePath && f.rows.some(r => r.id === mediaId && r.ref.parent.id === collection));
            const object = objects.get(storagePath);
            if (!file || !object)
                throw conflict();
            const previous = tierOf(object);
            if (previous !== tier || file.rows.some(r => tierOf(r) !== tier)) {
                if (previous !== tier && previous !== currentTier)
                    throw conflict();
                const profiles = [avatar];
                const rows = [...file.rows];
                // Legacy user uploads can be shared by multiple avatars of this
                // account. Never move a physical object without updating its aliases.
                if (file.path.startsWith('users/')) {
                    const all = await tx.get(db.collection('avatars').where('userId', '==', uid));
                    for (const other of all.docs) {
                        if (other.id === avatar.id || other.get('deleting'))
                            continue;
                        const alias = (await groups(other.ref, uid, tx)).find(f => f.path === file.path);
                        if (alias) {
                            profiles.push(other);
                            rows.push(...alias.rows);
                        }
                    }
                }
                const holds = await tx.get(root.ref.collection('reservations'));
                if (holds.docs.some(h => { var _a; return h.id === object.id && ((_a = h.get('writeUntil')) === null || _a === void 0 ? void 0 : _a.toMillis()) > Date.now(); }))
                    throw conflict();
                if (tier === 'premium' && !totals.paidUntil)
                    throw new https_1.HttpsError('failed-precondition', 'Premium inactive.');
                if (previous !== tier)
                    (0, galleryStorageTier_1.allocateTier)(usage, holds.docs, object.get('bytes'), tier);
                const delta = writeTiers(tx, usage, profiles, [{ file: { path: file.path, rows }, object, tier }]);
                totals.premiumBytes += delta;
                totals.basicBytes -= delta;
                totals.storageTierRevision++;
            }
        }
        const items = {};
        for (const file of files) {
            const object = objects.get(file.path);
            for (const row of file.rows) {
                const assigned = action === 'assign' && file.path === storagePath ? tier : tierOf(row);
                items[row.ref.parent.id + '/' + row.id] = { tier: assigned, storagePath: file.path,
                    bytes: (_a = object === null || object === void 0 ? void 0 : object.get('bytes')) !== null && _a !== void 0 ? _a : 0, locked: assigned === 'premium' && !totals.paidUntil };
            }
        }
        return { ...totals, items };
    });
});
// Legacy media can predate the first gallery visit. Walk existing account
// inventories in bounded pages via the daily maintenance job.
async function reconcileGalleryTiers() {
    const db = admin.firestore(), cursor = db.doc('maintenance/galleryTiers');
    const last = await cursor.get();
    const base = db.collection('ownerStorage').where('bytes', '>', galleryStorageTier_1.freeBytes).orderBy('bytes')
        .orderBy(admin.firestore.FieldPath.documentId()).limit(50);
    const page = await (last.exists ? base.startAfter(last.get('bytes'), last.get('id')) : base).get();
    for (const usage of page.docs)
        await classifyLegacyGallery(usage);
    const tail = page.docs[page.size - 1];
    if (page.size === 50)
        await cursor.set({ bytes: tail.get('bytes'), id: tail.id });
    else if (last.exists)
        await cursor.delete();
}
//# sourceMappingURL=galleryStorage.js.map