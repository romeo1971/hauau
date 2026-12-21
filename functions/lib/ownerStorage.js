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
exports.reserveOwnerStorage = exports.ownerObjectDeleted = exports.ownerObjectFinalized = void 0;
exports.activeStorageSubscription = activeStorageSubscription;
exports.ownerHasPremium = ownerHasPremium;
exports.galleryCapacity = galleryCapacity;
exports.revokeOwnerStorageWrites = revokeOwnerStorageWrites;
exports.storageUsage = storageUsage;
exports.reserveHeroReplacement = reserveHeroReplacement;
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const storage_1 = require("firebase-functions/v2/storage");
const node_crypto_1 = require("node:crypto");
const premiumGift_1 = require("./premiumGift");
const freeBytes = 250000000;
function activeStorageSubscription(data, now = Date.now()) {
    return ((data === null || data === void 0 ? void 0 : data.plan) === 'month' || (data === null || data === void 0 ? void 0 : data.plan) === 'year') && Number.isSafeInteger(data === null || data === void 0 ? void 0 : data.paidUntil) && data.paidUntil > now;
}
async function ownerHasPremium(tx, uid) {
    return activeStorageSubscription((await tx.get(store(uid))).data());
}
function galleryCapacity(data, now = Date.now()) {
    if (!activeStorageSubscription(data, now))
        return freeBytes;
    return data.plan === 'year' && (0, premiumGift_1.billingUntil)(data) > now ? 10000000000 : 5000000000;
}
const store = (uid) => admin.firestore().collection('ownerStorage').doc(uid);
const hash = (path) => (0, node_crypto_1.createHash)('sha256').update(path).digest('hex');
const fileRef = (key) => admin.firestore().collection('ownerStorageObjects').doc(key);
const validId = (id) => typeof id === 'string' && id.length > 0 && id.length <= 512 && !id.includes('/') && id !== '.' && id !== '..';
// Storage rules must spend their two document reads on ownership and the
// permit (or on canonical and legacy ownership). Revoke all copies in the
// transaction that creates accountErasures/{uid}. Finalization can consume
// the quota hold while a gallery or revision job still carries a permit.
async function revokeOwnerStorageWrites(tx, uid) {
    const root = store(uid), db = root.firestore;
    const changes = [];
    async function collect(query, inspect) {
        const batch = query.limit(100);
        let page = await tx.get(batch);
        for (;;) {
            page.docs.forEach(inspect);
            if (page.size < 100)
                return;
            page = await tx.get(batch.startAfter(page.docs[page.size - 1]));
        }
    }
    function pending(group, field) {
        const jobs = db.collectionGroup(group).where('ownerUid', '==', uid).where('state', '==', 'pending');
        return collect(jobs.select(field), row => {
            var _a;
            if (((_a = row.ref.parent.parent) === null || _a === void 0 ? void 0 : _a.parent.path) === 'avatars' && row.get(field)) {
                changes.push([row.ref, { [field]: firestore_1.FieldValue.delete() }]);
            }
        });
    }
    await Promise.all([
        collect(db.doc('users/' + uid).collection('avatars').where('userId', '==', uid).select('id', 'deleting'), row => {
            if (row.id === row.get('id') && row.get('deleting') !== true)
                changes.push([row.ref, { deleting: true }]);
        }),
        collect(root.collection('reservations').where('writeUntil', '>', firestore_1.Timestamp.now()).select('writeUntil'), row => {
            // Keep quota and token for late finalization and inventory accounting.
            changes.push([row.ref, { writeUntil: firestore_1.Timestamp.fromMillis(0) }]);
        }),
        pending('galleryUploads', 'storagePermit'),
        pending('mediaRevisionJobs', 'storagePermits'),
    ]);
    for (const [ref, patch] of changes)
        tx.update(ref, patch);
}
function scope(path) {
    const parts = path.split('/');
    if (!parts.every(validId))
        return;
    if (parts[0] === 'avatars' && parts.length >= 3)
        return { avatarId: parts[1], uid: '' };
    if (parts[0] === 'users' && parts[2] === 'uploads' && parts.length >= 4)
        return { avatarId: '', uid: parts[1] };
    return undefined;
}
// Finalize/delete notifications can arrive out of order, including during the initial inventory.
async function observeObjects(uid, files) {
    if (!files.length)
        return;
    const root = store(uid);
    const entries = files.map(file => {
        const key = hash(file.path);
        return { file, item: fileRef(key), hold: root.collection('reservations').doc(key) };
    });
    await root.firestore.runTransaction(async (tx) => {
        var _a, _b, _c, _d, _e;
        const snapshots = await tx.getAll(...entries.flatMap(({ file, item, hold }) => file.claim || file.deleted ? [item, hold] : [item]));
        const current = new Map(snapshots.map(doc => [doc.ref.path, doc]));
        const changes = new Map();
        for (const { file, item, hold } of entries) {
            const old = current.get(item.path), claim = current.get(hold.path);
            const saved = old.exists ? BigInt(old.get('generation')) : undefined, incoming = BigInt(file.generation);
            if (saved !== undefined && saved > incoming)
                continue;
            const first = saved !== incoming;
            const issuedAt = (_a = claim === null || claim === void 0 ? void 0 : claim.get('issuedAt')) !== null && _a !== void 0 ? _a : claim === null || claim === void 0 ? void 0 : claim.updateTime;
            // Both notifications may arrive after renewal of the same token.
            const created = typeof file.timeCreated === 'string' ? Date.parse(file.timeCreated) : (_b = file.timeCreated) === null || _b === void 0 ? void 0 : _b.getTime();
            const eligible = (claim === null || claim === void 0 ? void 0 : claim.exists) && (created === undefined
                ? !claim.get('renewedToken')
                : created >= Math.floor(issuedAt.toMillis()));
            // A deletion can be the first proof of a completed upload. If its
            // metadata is missing, the late finalize may release only the exact
            // reservation that existed at deletion, never a later reuse of the path.
            const matched = eligible && file.claim && file.claim === claim.get('token') &&
                file.path === claim.get('path') && file.size === claim.get('size') &&
                (!claim.get('heroReplacement') || file.heroReplacement) &&
                (first || ((_c = old.get('pendingHoldVersion')) === null || _c === void 0 ? void 0 : _c.isEqual(issuedAt)));
            if (matched)
                tx.delete(hold);
            if (!first && (old.get('deleted') || !file.deleted)) {
                // A replay can also retire a path left by an older deletion handler.
                if (old.get('deleted') && old.get('path') !== undefined)
                    tx.update(item, { path: firestore_1.FieldValue.delete() });
                continue;
            }
            if (old.exists) {
                const owner = old.get('uid');
                changes.set(owner, ((_d = changes.get(owner)) !== null && _d !== void 0 ? _d : 0) - old.get('bytes'));
            }
            const bytes = file.deleted ? 0 : file.size;
            changes.set(uid, ((_e = changes.get(uid)) !== null && _e !== void 0 ? _e : 0) + bytes);
            tx.set(item, { uid, ...(!file.deleted && { path: file.path }), generation: file.generation, bytes, deleted: file.deleted,
                ...(first && file.deleted && eligible && !matched && { pendingHoldVersion: issuedAt }) });
        }
        for (const [owner, delta] of changes)
            if (delta)
                tx.set(store(owner), { bytes: firestore_1.FieldValue.increment(delta) }, { merge: true });
    });
}
async function storageUsage(uid) {
    const root = store(uid);
    const existing = await root.get();
    if (existing.get('initialized'))
        return existing;
    const [current, legacy] = await Promise.all([
        admin.firestore().collection('avatars').where('userId', '==', uid).select().get(),
        admin.firestore().collection('users').doc(uid).collection('avatars').where('userId', '==', uid).select().get(),
    ]);
    const avatars = new Set(current.docs.map(d => d.id));
    for (const d of legacy.docs) {
        if (avatars.has(d.id))
            continue;
        const canonical = await admin.firestore().collection('avatars').doc(d.id).get();
        if (!canonical.exists)
            avatars.add(d.id);
    }
    const bucket = admin.storage().bucket();
    for (const prefix of ['users/' + uid + '/uploads/', ...Array.from(avatars, id => 'avatars/' + id + '/')]) {
        let page;
        do {
            const [files, next] = await bucket.getFiles({ prefix, autoPaginate: false, maxResults: 100, pageToken: page });
            await observeObjects(uid, files.flatMap(file => {
                var _a, _b, _c;
                const m = file.metadata;
                return !scope(file.name) || !m.generation || m.size == null ? [] :
                    [{ path: file.name, generation: String(m.generation), size: Number(m.size), deleted: false,
                            claim: String((_b = (_a = m.metadata) === null || _a === void 0 ? void 0 : _a.storageToken) !== null && _b !== void 0 ? _b : ''), heroReplacement: !!((_c = m.metadata) === null || _c === void 0 ? void 0 : _c.heroSourceMd5), timeCreated: m.timeCreated }];
            }));
            page = next === null || next === void 0 ? void 0 : next.pageToken;
        } while (page);
    }
    await root.set({ initialized: true }, { merge: true });
    return root.get();
}
async function recordObject(event, deleted) {
    const { name, generation, size, metadata, bucket } = event.data, owner = scope(name);
    if (!generation || admin.storage().bucket().name !== bucket)
        return;
    // Only new cropped profile uploads opt into delayed orphan cleanup.
    if (!deleted && (metadata === null || metadata === void 0 ? void 0 : metadata.profileUpload) === 'pending-v1' &&
        /^users\/[^/]+\/images\/profileImage\/profile_[a-zA-Z0-9]{20}\.jpg$/.test(name)) {
        await admin.firestore().collection('pendingProfileUploads').doc(hash(JSON.stringify([name, String(generation)])))
            .set({ path: name, generation: String(generation), observedAt: firestore_1.FieldValue.serverTimestamp() });
        return;
    }
    if (!owner)
        return;
    let uid = owner.uid;
    if (!uid) {
        const [avatar, known] = await Promise.all([admin.firestore().collection('avatars').doc(owner.avatarId).get(), fileRef(hash(name)).get()]);
        uid = avatar.get('userId') || known.get('uid') || '';
        if (!uid && (metadata === null || metadata === void 0 ? void 0 : metadata.storageOwner) && validId(metadata.storageOwner)) {
            const legacy = await admin.firestore().doc('users/' + metadata.storageOwner + '/avatars/' + owner.avatarId).get();
            if (legacy.get('userId') === metadata.storageOwner)
                uid = metadata.storageOwner;
        }
    }
    if (uid)
        await observeObjects(uid, [{ path: name, generation: String(generation), size: Number(size !== null && size !== void 0 ? size : 0), deleted,
                claim: size == null ? undefined : metadata === null || metadata === void 0 ? void 0 : metadata.storageToken, heroReplacement: !!(metadata === null || metadata === void 0 ? void 0 : metadata.heroSourceMd5), timeCreated: event.data.timeCreated }]);
}
exports.ownerObjectFinalized = (0, storage_1.onObjectFinalized)({ region: 'us-central1', retry: true }, e => recordObject(e, false));
exports.ownerObjectDeleted = (0, storage_1.onObjectDeleted)({ region: 'us-central1', retry: true }, e => recordObject(e, true));
// The pending Hero is replaced at the same path. Its initial finalization
// may already have consumed the original reservation or may still be queued.
async function reserveHeroReplacement(tx, uid, path, size, token) {
    var _a, _b;
    const root = store(uid), key = hash(path), holds = root.collection('reservations');
    const [usage, original, erasure] = await tx.getAll(root, fileRef(key), root.firestore.doc('accountErasures/' + uid));
    if (erasure.exists)
        throw new https_1.HttpsError('permission-denied', 'Upload unavailable.');
    const active = await tx.get(holds);
    const hold = active.docs.find(d => d.id === key);
    if (!usage.get('initialized') || (original.exists && original.get('uid') !== uid) || (hold && hold.get('token') !== token))
        throw new https_1.HttpsError('aborted', 'Hero reservation changed.');
    const additional = Math.max(0, size - Number((_a = original.get('bytes')) !== null && _a !== void 0 ? _a : 0));
    const reserved = active.docs.reduce((sum, d) => sum + (d.id === key ? 0 : d.get('additional')), 0);
    if (additional > 0 && Number((_b = usage.get('bytes')) !== null && _b !== void 0 ? _b : 0) + reserved + additional > galleryCapacity(usage.data()))
        throw new https_1.HttpsError('resource-exhausted', 'Storage quota reached.');
    if (!hold && !additional)
        return;
    tx.set(holds.doc(key), { path, size, additional, token, uid, ownerUid: uid, issuedAt: firestore_1.FieldValue.serverTimestamp(),
        heroReplacement: true, renewedToken: (hold === null || hold === void 0 ? void 0 : hold.get('heroReplacement')) === true,
        writeUntil: firestore_1.Timestamp.now(),
        until: Date.now() + 8 * 86400000 });
    tx.set(root, { reservationRevision: firestore_1.FieldValue.increment(1) }, { merge: true });
}
exports.reserveOwnerStorage = (0, https_1.onCall)({ region: 'us-central1', timeoutSeconds: 300 }, async (req) => {
    var _a, _b, _c, _d, _e;
    const uid = (_a = req.auth) === null || _a === void 0 ? void 0 : _a.uid;
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    const { path, size, mediaId, revision } = (_b = req.data) !== null && _b !== void 0 ? _b : {};
    const owner = typeof path === 'string' && path.length <= 1024 ? scope(path) : null;
    if (!owner || owner.uid && owner.uid !== uid || !Number.isSafeInteger(size) || size < 0 || size >= 50 * 1024 * 1024 ||
        mediaId != null && !validId(mediaId) || revision != null && !validId(revision))
        throw new https_1.HttpsError('invalid-argument', 'Invalid upload.');
    const root = store(uid), key = hash(path), item = fileRef(key), reservations = root.collection('reservations'), ref = reservations.doc(key);
    const avatar = owner.avatarId ? admin.firestore().collection('avatars').doc(owner.avatarId) : null;
    const job = revision ? avatar === null || avatar === void 0 ? void 0 : avatar.collection('mediaRevisionJobs').doc(revision) :
        mediaId ? avatar === null || avatar === void 0 ? void 0 : avatar.collection('galleryUploads').doc(mediaId) : null;
    // Skip inventory and expired-permit reconciliation for a retired account.
    // The transaction below still checks the marker to close races with erasure.
    if ((await root.firestore.doc('accountErasures/' + uid).get()).exists) {
        throw new https_1.HttpsError('permission-denied', 'Upload unavailable.');
    }
    await storageUsage(uid);
    // A lost client releases its reservation after resumable uploads have expired.
    const expired = await reservations.where('until', '<=', Date.now()).get();
    for (const doc of expired.docs) {
        const file = admin.storage().bucket().file(doc.get('path'));
        try {
            const [m] = await file.getMetadata();
            await observeObjects(uid, [{ path: file.name, generation: String(m.generation), size: Number(m.size), deleted: false,
                    claim: String((_d = (_c = m.metadata) === null || _c === void 0 ? void 0 : _c.storageToken) !== null && _d !== void 0 ? _d : ''), heroReplacement: !!((_e = m.metadata) === null || _e === void 0 ? void 0 : _e.heroSourceMd5), timeCreated: m.timeCreated }]);
        }
        catch (e) {
            if (e.code !== 404)
                throw e;
        }
        await root.firestore.runTransaction(async (tx) => {
            const old = await tx.get(doc.ref);
            if (old.exists && old.get('until') === doc.get('until'))
                tx.delete(doc.ref);
        });
    }
    return root.firestore.runTransaction(async (tx) => {
        var _a, _b, _c, _d, _e;
        let hasProfile = false;
        if (avatar) {
            const primary = await tx.get(avatar);
            hasProfile = primary.exists;
            const account = primary.exists ? primary : await tx.get(admin.firestore().doc('users/' + uid + '/avatars/' + avatar.id));
            if (account.get('userId') !== uid || account.get('deleting') === true || (!hasProfile && account.get('id') !== avatar.id))
                throw new https_1.HttpsError('permission-denied', 'Avatar ownership changed.');
        }
        const [usage, original, prior] = await tx.getAll(root, item, ref);
        const active = await tx.get(reservations);
        const intent = job ? await tx.get(job) : undefined;
        if (job && (!(intent === null || intent === void 0 ? void 0 : intent.exists) || intent.get('ownerUid') !== uid || intent.get('state') !== 'pending' ||
            (revision ? !((_a = intent.get('paths')) === null || _a === void 0 ? void 0 : _a.includes(path)) : intent.get('storagePath') !== path || intent.get('byteLength') !== size)))
            throw new https_1.HttpsError('failed-precondition', 'Upload reservation changed.');
        const hero = (intent === null || intent === void 0 ? void 0 : intent.get('convertHero')) === true && !revision;
        if ((hero && !hasProfile) || (await tx.get(root.firestore.doc('accountErasures/' + uid))).exists)
            throw new https_1.HttpsError('permission-denied', 'Upload unavailable.');
        if (hero && ((intent === null || intent === void 0 ? void 0 : intent.get('heroLease')) || (intent === null || intent === void 0 ? void 0 : intent.get('heroResult')) || (intent === null || intent === void 0 ? void 0 : intent.get('heroOutput'))))
            throw new https_1.HttpsError('aborted', 'Hero already transferred.');
        if (prior.exists && prior.get('size') !== size)
            throw new https_1.HttpsError('aborted', 'Upload already reserved.');
        const already = Number((_b = original.get('bytes')) !== null && _b !== void 0 ? _b : 0);
        const additional = Math.max(0, size - already);
        const reserved = active.docs.reduce((sum, d) => sum + (d.id === key ? 0 : d.get('additional')), 0);
        if (additional > 0 && Number((_c = usage.get('bytes')) !== null && _c !== void 0 ? _c : 0) + reserved + additional > galleryCapacity(usage.data()))
            throw new https_1.HttpsError('resource-exhausted', 'Storage quota reached.');
        const token = (_e = (_d = (hero ? intent === null || intent === void 0 ? void 0 : intent.get('storagePermit.token') : null)) !== null && _d !== void 0 ? _d : prior.get('token')) !== null && _e !== void 0 ? _e : root.collection('tokens').doc().id;
        const now = Date.now(), writeUntil = firestore_1.Timestamp.fromMillis(now + 60 * 60 * 1000);
        const renewedToken = token === prior.get('token') || (hero && token === (intent === null || intent === void 0 ? void 0 : intent.get('storagePermit.token')));
        tx.set(ref, { path, size, additional, token, uid, ownerUid: uid, renewedToken,
            issuedAt: firestore_1.FieldValue.serverTimestamp(), writeUntil, until: now + 8 * 86400000 });
        // Force conflicting simultaneous reservations for different new files to retry.
        tx.set(root, { reservationRevision: firestore_1.FieldValue.increment(1) }, { merge: true });
        if (job) {
            const permit = { path, size, token, writeUntil };
            if (revision)
                tx.update(job, { ['storagePermits.' + key]: permit });
            else
                tx.update(job, { storagePermit: permit });
        }
        return { key, token };
    });
});
//# sourceMappingURL=ownerStorage.js.map