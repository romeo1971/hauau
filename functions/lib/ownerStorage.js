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
exports.reserveOwnerStorage = exports.ownerObjectDeleted = exports.ownerObjectFinalized = exports.fileRef = exports.hash = exports.galleryCapacity = exports.activeStorageSubscription = void 0;
exports.ownerHasPremium = ownerHasPremium;
exports.revokeOwnerStorageWrites = revokeOwnerStorageWrites;
exports.eraseOwnerStorageInventory = eraseOwnerStorageInventory;
exports.storageUsage = storageUsage;
exports.reserveHeroReplacement = reserveHeroReplacement;
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const storage_1 = require("firebase-functions/v2/storage");
const node_crypto_1 = require("node:crypto");
const premiumGift_1 = require("./premiumGift");
const galleryStorageTier_1 = require("./galleryStorageTier");
var galleryStorageTier_2 = require("./galleryStorageTier");
Object.defineProperty(exports, "activeStorageSubscription", { enumerable: true, get: function () { return galleryStorageTier_2.activeStorageSubscription; } });
Object.defineProperty(exports, "galleryCapacity", { enumerable: true, get: function () { return galleryStorageTier_2.galleryCapacity; } });
const mediaPricing_1 = require("./mediaPricing");
async function ownerHasPremium(tx, uid) {
    return (0, galleryStorageTier_1.activeStorageSubscription)((await tx.get(store(uid))).data());
}
const store = (uid) => admin.firestore().collection('ownerStorage').doc(uid);
const hash = (path) => (0, node_crypto_1.createHash)('sha256').update(path).digest('hex');
exports.hash = hash;
const fileRef = (key) => admin.firestore().collection('ownerStorageObjects').doc(key);
exports.fileRef = fileRef;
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
// Once personal erasure is committed, its marker supersedes the generation
// records used to reject out-of-order Storage events. Keep paid entitlements.
async function eraseOwnerStorageInventory(uid) {
    const root = store(uid), db = root.firestore;
    const objects = db.collection('ownerStorageObjects').where('uid', '==', uid).select().limit(100);
    for (;;) {
        const complete = await db.runTransaction(async (tx) => {
            if ((await tx.get(db.doc('accountErasures/' + uid))).get('erasePersonalData') !== true)
                return true;
            const page = await tx.get(objects);
            if (page.size < 100) {
                const usage = await tx.get(root);
                // A complimentary storage term carries no payment entitlement.
                // Old paid terms predate billingUntil, so use the same fallback as billing.
                if (usage.get('subscriptionId') || (0, premiumGift_1.billingUntil)(usage.data()) > 0) {
                    const keys = ['subscriptionId', 'billingUntil', 'paidUntil', 'giftUntil', 'plan'];
                    tx.set(root, Object.fromEntries(keys.filter(k => usage.get(k) != null).map(k => [k, usage.get(k)])));
                }
                else if (usage.exists)
                    tx.delete(root);
            }
            for (const row of page.docs)
                tx.delete(row.ref);
            return page.size < 100;
        });
        if (complete)
            return;
    }
}
// Finalize/delete notifications can arrive out of order, including during the initial inventory.
async function observeObjects(uid, files) {
    if (!files.length)
        return;
    const root = store(uid);
    const entries = files.map(file => {
        const key = (0, exports.hash)(file.path);
        return { file, item: (0, exports.fileRef)(key), hold: root.collection('reservations').doc(key) };
    });
    return root.firestore.runTransaction(async (tx) => {
        var _a, _b, _c, _d, _e, _f, _g, _h;
        const [erasure, ...snapshots] = await tx.getAll(root.firestore.doc('accountErasures/' + uid), ...entries.flatMap(({ file, item, hold }) => file.claim || file.deleted ? [item, hold] : [item]));
        if (erasure.get('erasePersonalData') === true)
            return erasure.get('phase');
        const current = new Map(snapshots.map(doc => [doc.ref.path, doc]));
        const changes = new Map();
        const premiumChanges = new Map();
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
            const sameUpload = (claim === null || claim === void 0 ? void 0 : claim.exists) && file.claim && file.claim === claim.get('token') &&
                file.path === claim.get('path') && (file.size === claim.get('size') || claim.get('heroReplacement'));
            const matched = eligible && sameUpload && file.size === claim.get('size') &&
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
                if (old.get('storageTier') === 'premium')
                    premiumChanges.set(owner, ((_e = premiumChanges.get(owner)) !== null && _e !== void 0 ? _e : 0) - old.get('bytes'));
            }
            const bytes = file.deleted ? 0 : file.size;
            changes.set(uid, ((_f = changes.get(uid)) !== null && _f !== void 0 ? _f : 0) + bytes);
            // A renewal may share a token with a delayed generation. Its allocation
            // still applies, but only a matching generation can release the new hold.
            const premium = !file.deleted && (sameUpload ? claim.get('storageTier') === 'premium'
                : old.get('uid') === uid && old.get('storageTier') === 'premium');
            if (!matched && (claim === null || claim === void 0 ? void 0 : claim.exists) && claim.get('path') === file.path) {
                // Replacing a file reserves only the growth. If the preceding object
                // disappears meanwhile, the remainder must be reserved again.
                const sameTier = premium === (claim.get('storageTier') === 'premium');
                const additional = Math.max(0, claim.get('size') - (sameTier ? bytes : 0));
                if (additional !== claim.get('additional'))
                    tx.update(hold, { additional });
            }
            if (premium)
                premiumChanges.set(uid, ((_g = premiumChanges.get(uid)) !== null && _g !== void 0 ? _g : 0) + bytes);
            tx.set(item, { uid, ...(!file.deleted && { path: file.path, storageTier: premium ? 'premium' : 'basic' }), generation: file.generation, bytes, deleted: file.deleted,
                ...(first && file.deleted && eligible && !matched && { pendingHoldVersion: issuedAt }) });
        }
        for (const [owner, delta] of changes) {
            const premium = (_h = premiumChanges.get(owner)) !== null && _h !== void 0 ? _h : 0;
            if (delta || premium)
                tx.set(store(owner), { bytes: firestore_1.FieldValue.increment(delta),
                    ...(premium && { premiumBytes: firestore_1.FieldValue.increment(premium) }),
                    storageTierRevision: firestore_1.FieldValue.increment(1) }, { merge: true });
        }
        return undefined;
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
    await root.firestore.runTransaction(async (tx) => {
        if ((await tx.get(root.firestore.doc('accountErasures/' + uid))).get('erasePersonalData') !== true) {
            tx.set(root, { initialized: true }, { merge: true });
        }
    });
    return root.get();
}
async function recordObject(event, deleted) {
    const { name, generation, size, metadata, bucket } = event.data, owner = scope(name);
    if (!generation || admin.storage().bucket().name !== bucket)
        return;
    const db = admin.firestore();
    const discard = () => admin.storage().bucket().file(name, { generation }).delete({ ignoreNotFound: true });
    // A client upload or server-side buyer copy can finish after the account
    // sweep. Only release the event's generation in the user's private tree.
    const personal = !deleted && /^(?:users\/([^/]+)\/(?:images\/profileImage|moments)|analytics\/([^/]+))\/.+/.exec(name);
    if (personal) {
        const uid = personal[1] || personal[2];
        if (!validId(uid))
            return;
        const erased = await db.runTransaction(async (tx) => {
            if ((await tx.get(db.doc('accountErasures/' + uid))).get('erasePersonalData') === true)
                return true;
            if ((metadata === null || metadata === void 0 ? void 0 : metadata.profileUpload) === 'pending-v1' &&
                /^users\/[^/]+\/images\/profileImage\/profile_[a-zA-Z0-9]{20}\.jpg$/.test(name)) {
                tx.set(db.collection('pendingProfileUploads').doc((0, exports.hash)(JSON.stringify([name, String(generation)]))), { path: name, generation: String(generation), observedAt: firestore_1.FieldValue.serverTimestamp() });
            }
            return false;
        });
        if (erased)
            await discard();
        return;
    }
    if (!owner)
        return;
    let uid = owner.uid;
    let retiredAvatar = false;
    if (!uid) {
        const avatar = await db.collection('avatars').doc(owner.avatarId).get();
        uid = avatar.get('userId') || (await (0, exports.fileRef)((0, exports.hash)(name)).get()).get('uid') || '';
        if (!uid && (metadata === null || metadata === void 0 ? void 0 : metadata.storageOwner) && validId(metadata.storageOwner)) {
            if (!avatar.exists) {
                const legacy = await db.doc('users/' + metadata.storageOwner + '/avatars/' + owner.avatarId).get();
                if (legacy.get('userId') === metadata.storageOwner)
                    uid = metadata.storageOwner;
            }
            else if (!deleted && avatar.get('deletionReceipt') === (0, mediaPricing_1.mediaKey)([metadata.storageOwner, owner.avatarId]) &&
                (await db.doc('accountErasures/' + metadata.storageOwner).get()).get('erasePersonalData') === true) {
                await discard();
            }
        }
        retiredAvatar = !!uid && !avatar.get('userId') && avatar.get('deletionReceipt') === (0, mediaPricing_1.mediaKey)([uid, owner.avatarId]);
    }
    if (!uid)
        return;
    const phase = await observeObjects(uid, [{ path: name, generation: String(generation), size: Number(size !== null && size !== void 0 ? size : 0), deleted,
            claim: size == null ? undefined : metadata === null || metadata === void 0 ? void 0 : metadata.storageToken, heroReplacement: !!(metadata === null || metadata === void 0 ? void 0 : metadata.heroSourceMd5), timeCreated: event.data.timeCreated }]);
    // Shared seller uploads can still be needed to secure other buyers'
    // copies until the avatar phase has finished. The profile step sweeps them.
    if (!deleted && phase && (retiredAvatar || (owner.uid && ['profile', 'done'].includes(phase))))
        await discard();
}
exports.ownerObjectFinalized = (0, storage_1.onObjectFinalized)({ region: 'us-central1', retry: true }, e => recordObject(e, false));
exports.ownerObjectDeleted = (0, storage_1.onObjectDeleted)({ region: 'us-central1', retry: true }, e => recordObject(e, true));
// The pending Hero is replaced at the same path. Its initial finalization
// may already have consumed the original reservation or may still be queued.
async function reserveHeroReplacement(tx, uid, path, size, token) {
    var _a, _b;
    const root = store(uid), key = (0, exports.hash)(path), holds = root.collection('reservations');
    const [usage, original, erasure] = await tx.getAll(root, (0, exports.fileRef)(key), root.firestore.doc('accountErasures/' + uid));
    if (erasure.exists)
        throw new https_1.HttpsError('permission-denied', 'Upload unavailable.');
    const active = await tx.get(holds);
    const hold = active.docs.find(d => d.id === key);
    if (!usage.get('initialized') || (original.exists && original.get('uid') !== uid) || (hold && hold.get('token') !== token))
        throw new https_1.HttpsError('aborted', 'Hero reservation changed.');
    const additional = Math.max(0, size - Number((_a = original.get('bytes')) !== null && _a !== void 0 ? _a : 0));
    const storageTier = (0, galleryStorageTier_1.allocateTier)(usage, active.docs.filter(d => d.id !== key), additional, (_b = hold === null || hold === void 0 ? void 0 : hold.get('storageTier')) !== null && _b !== void 0 ? _b : original.get('storageTier'));
    if (!hold && !additional)
        return;
    tx.set(holds.doc(key), { path, size, additional, storageTier, token, uid, ownerUid: uid, issuedAt: firestore_1.FieldValue.serverTimestamp(),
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
    const root = store(uid), key = (0, exports.hash)(path), item = (0, exports.fileRef)(key), reservations = root.collection('reservations'), ref = reservations.doc(key);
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
        let preferred = (_c = prior.get('storageTier')) !== null && _c !== void 0 ? _c : original.get('storageTier');
        if (revision && avatar && intent && ['images', 'videos', 'documents'].includes(intent.get('collection')) && validId(intent.get('documentId'))) {
            const source = await tx.get(avatar.collection(intent.get('collection')).doc(intent.get('documentId')));
            // A replacement keeps its source allocation, including when a Basic
            // account has Premium capacity available for brand new files.
            if (source.exists) {
                const tier = source.get('storageTier') === 'premium' ? 'premium' : 'basic';
                if (preferred && preferred !== tier)
                    throw new https_1.HttpsError('aborted', 'File allocation changed.');
                preferred = tier;
            }
        }
        if (preferred === 'premium' && !(0, galleryStorageTier_1.activeStorageSubscription)(usage.data()))
            throw new https_1.HttpsError('failed-precondition', 'Premium media locked.');
        const storageTier = (0, galleryStorageTier_1.allocateTier)(usage, active.docs.filter(d => d.id !== key), additional, preferred);
        const token = (_e = (_d = (hero ? intent === null || intent === void 0 ? void 0 : intent.get('storagePermit.token') : null)) !== null && _d !== void 0 ? _d : prior.get('token')) !== null && _e !== void 0 ? _e : root.collection('tokens').doc().id;
        const now = Date.now(), writeUntil = firestore_1.Timestamp.fromMillis(now + 60 * 60 * 1000);
        const renewedToken = token === prior.get('token') || (hero && token === (intent === null || intent === void 0 ? void 0 : intent.get('storagePermit.token')));
        tx.set(ref, { path, size, additional, storageTier, token, uid, ownerUid: uid, renewedToken,
            issuedAt: firestore_1.FieldValue.serverTimestamp(), writeUntil, until: now + 8 * 86400000 });
        // Force conflicting simultaneous reservations for different new files to retry.
        tx.set(root, { reservationRevision: firestore_1.FieldValue.increment(1) }, { merge: true });
        if (job) {
            const permit = { path, size, token, writeUntil, storageTier };
            if (revision)
                tx.update(job, { ['storagePermits.' + key]: permit });
            else
                tx.update(job, { storagePermit: permit });
        }
        return { key, token };
    });
});
//# sourceMappingURL=ownerStorage.js.map