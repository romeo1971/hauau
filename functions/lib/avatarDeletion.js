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
exports.chatFields = exports.deleteOwnedAvatar = exports.prepareAccountDeletion = exports.deletionLeaseMs = void 0;
exports.checkLegacyAvatars = checkLegacyAvatars;
exports.protectAccountPurchases = protectAccountPurchases;
exports.checkPendingOrders = checkPendingOrders;
exports.assertDeletableAccount = assertDeletableAccount;
exports.compatibleChat = compatibleChat;
exports.eraseChatDocuments = eraseChatDocuments;
exports.removeChatMemory = removeChatMemory;
exports.eraseOwnedAvatar = eraseOwnedAvatar;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const pinecone_1 = require("@pinecone-database/pinecone");
const mediaPricing_1 = require("./mediaPricing");
const mediaMoment_1 = require("./mediaMoment");
const avatarTraining_1 = require("./avatarTraining");
const commentErasure_1 = require("./commentErasure");
const mediaBuyerAccess_1 = require("./mediaBuyerAccess");
const libraryDelivery_1 = require("./libraryDelivery");
const mediaDeletion_1 = require("./mediaDeletion");
const memorySourceVisibility_1 = require("./memorySourceVisibility");
const knowledgeIndex_1 = require("./knowledgeIndex");
const mediaCheckoutReservation_1 = require("./mediaCheckoutReservation");
const campaignCatalog_1 = require("./campaignCatalog");
// Receipts survive a seller deletion. Finish any delivery that still depends
// on this avatar's Storage prefix before releasing that prefix.
async function protectPurchases(db, id, owner) {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    const bucket = admin.storage().bucket();
    const receipts = await db.collectionGroup('purchased_media').where('avatarId', '==', id).get();
    for (const row of receipts.docs) {
        const buyer = row.ref.parent.parent;
        if (!buyer || buyer.parent.path !== 'users')
            continue;
        const data = row.data();
        const original = ((_a = data.delivery) === null || _a === void 0 ? void 0 : _a.mediaUrl) || data.mediaUrl || data.originalUrl;
        const version = (_b = data.restoredSourceGeneration) !== null && _b !== void 0 ? _b : (_c = data.delivery) === null || _c === void 0 ? void 0 : _c.sourceGeneration;
        const path = (0, mediaMoment_1.sourcePath)({ avatarId: id, sellerId: owner }, original);
        const linked = (_e = (_d = data.momentId) !== null && _d !== void 0 ? _d : data.stripeSessionId) !== null && _e !== void 0 ? _e : row.id;
        if (!(0, mediaPricing_1.validMediaId)(linked))
            throw new Error('Invalid purchased moment reference');
        if (linked.startsWith('cs_') && await db.runTransaction(tx => (0, mediaBuyerAccess_1.revokedPurchase)(tx, data, linked, undefined, buyer.id), { readOnly: true }))
            continue;
        // The immutable purchase receipt outlives self-deletion. It must not
        // cause a later seller deletion to recreate the former buyer's files.
        const erasure = db.doc('accountErasures/' + buyer.id);
        const [moment, job] = await db.getAll(buyer.collection('moments').doc(linked), erasure);
        if (job.get('erasePersonalData') === true)
            continue;
        const buyerCopy = async (url) => {
            const path = (0, mediaDeletion_1.storageObjectPath)(url, bucket.name);
            return (path === null || path === void 0 ? void 0 : path.startsWith('users/' + buyer.id + '/moments/' + id + '/')) &&
                (await bucket.file(path).exists())[0] ? path : null;
        };
        const existing = await buyerCopy(data.storedUrl) || await buyerCopy(moment.get('storedUrl'));
        if (existing && path) {
            const library = await (0, libraryDelivery_1.savedLibraryOriginal)(buyer.id, linked);
            const [copy] = await bucket.file(existing).getMetadata();
            // A historical index can describe a file selected by the buyer. It is
            // not independent evidence that the seller's original can be released.
            const indexed = (library === null || library === void 0 ? void 0 : library.basis) === 'checkout_original' && library.uid === buyer.id &&
                library.momentId === linked && library.path === existing && library.generation === String(copy.generation);
            const proof = indexed ? library : (await bucket.file(path).getMetadata())[0];
            if (!indexed && (version
                ? String(proof.generation) !== String(version)
                : !(Date.parse(proof.timeCreated || '') <= row.createTime.toMillis()))) {
                throw Error('Purchased source generation changed');
            }
            if (!proof.crc32c || proof.crc32c !== copy.crc32c || Number(proof.size) !== Number(copy.size) ||
                proof.md5Hash && proof.md5Hash !== copy.md5Hash) {
                if (indexed || !proof.generation || !proof.crc32c ||
                    ((_f = data.delivery) === null || _f === void 0 ? void 0 : _f.sellerId) && data.delivery.sellerId !== owner ||
                    ((_g = data.delivery) === null || _g === void 0 ? void 0 : _g.avatarId) && data.delivery.avatarId !== id) {
                    throw Error('Invalid purchased copy');
                }
                const target = 'users/' + buyer.id + '/moments/' + id + '/verified/' + (0, mediaPricing_1.mediaKey)([row.id, path, String(proof.generation)]);
                const { meta, url } = await (0, mediaMoment_1.recoverPurchasedCopy)(path, target, proof, String(data.mediaName || row.id));
                const keep = await db.runTransaction(async (tx) => {
                    var _a;
                    const [current, active, record, deleted] = await tx.getAll(row.ref, moment.ref, (0, libraryDelivery_1.libraryRef)(buyer.id, linked), erasure);
                    if (deleted.get('erasePersonalData') === true)
                        return false;
                    if (!((_a = current.updateTime) === null || _a === void 0 ? void 0 : _a.isEqual(row.updateTime)))
                        throw Error('Purchase changed during recovery');
                    const related = await tx.get(db.collection('mediaLibraryDeliveries')
                        .where('uid', '==', buyer.id).where('receiptId', '==', row.id));
                    const records = new Map();
                    for (const entry of [...related.docs, record])
                        if (entry.exists)
                            records.set(entry.id, entry);
                    for (const entry of records.values()) {
                        const key = entry.get('momentId');
                        if (entry.get('uid') !== buyer.id || !(0, mediaPricing_1.validMediaId)(key) || entry.id !== (0, libraryDelivery_1.libraryRef)(buyer.id, key).id ||
                            !['checkout_original', 'historical_copy'].includes(entry.get('basis')) ||
                            entry.get('size') !== Number(meta.size) || entry.get('crc32c') !== meta.crc32c ||
                            entry.get('md5Hash') && entry.get('md5Hash') !== meta.md5Hash) {
                            throw Error('Historical buyer copy mismatch');
                        }
                        if (entry.get('path') === existing || entry.get('path') === path) {
                            tx.update(entry.ref, { path: target, generation: String(meta.generation) });
                        }
                    }
                    tx.update(row.ref, { storedUrl: url, copyPending: false });
                    if (active.get('avatarId') === id && active.get('originalUrl') === original &&
                        active.get('storedUrl') === moment.get('storedUrl'))
                        tx.update(moment.ref, { storedUrl: url, copyPending: false });
                    return true;
                });
                if (!keep)
                    await bucket.file(target, { generation: meta.generation }).delete({ ignoreNotFound: true });
                continue;
            }
            if (version) {
                await (0, libraryDelivery_1.preserveHistoricalCopies)(buyer.id, row.id, id, path, version, existing);
            }
            continue;
        }
        if (!path) {
            if (!original && !moment.get('storedUrl'))
                throw new Error('Historical delivery requires resolution');
            continue;
        }
        const asset = data.delivery ? { ...data.delivery, mediaUrl: original, sourceGeneration: version } : {
            avatarId: id, sellerId: owner, mediaUrl: original, mediaName: data.mediaName || row.id,
            mediaId: data.mediaId || row.id, mediaType: data.type, price: (_h = data.price) !== null && _h !== void 0 ? _h : 0, currency: data.currency || 'EUR',
        };
        if (asset.avatarId !== id || (asset.sellerId && asset.sellerId !== owner)) {
            throw new Error('Ambiguous purchased media source');
        }
        const meta = data.stagedOrderKey ? undefined : (await bucket.file(path).getMetadata())[0];
        if (meta) {
            if (asset.sourceGeneration ? String(meta.generation) !== asset.sourceGeneration :
                !(Date.parse(meta.timeCreated || '') <= row.createTime.toMillis())) {
                throw new Error('Purchased source generation changed');
            }
        }
        const ref = moment.exists && moment.get('avatarId') === id &&
            moment.get('originalUrl') === original ? moment.ref : row.ref;
        const url = await (0, mediaMoment_1.copyPurchasedAsset)(ref, buyer.id, { ...asset, sellerId: owner }, data.stagedOrderKey, meta);
        const copy = await buyerCopy(url);
        if (!copy)
            throw new Error('Purchased copy unavailable');
        if (asset.sourceGeneration) {
            await (0, libraryDelivery_1.preserveHistoricalCopies)(buyer.id, row.id, id, path, asset.sourceGeneration, copy);
        }
        if (ref.path !== row.ref.path)
            await db.runTransaction(async (tx) => {
                if ((await tx.get(erasure)).get('erasePersonalData') !== true)
                    tx.update(row.ref, { storedUrl: url });
            });
    }
}
// Apply the same legacy ownership test as Storage. Never remove a shared
// prefix on the basis of an ambiguous mapping or override a canonical owner.
async function legacyOwnership(db, uid, id, lock) {
    const root = db.collection('avatars').doc(id);
    const legacy = db.doc('users/' + uid + '/avatars/' + id);
    return db.runTransaction(async (tx) => {
        const [existing, old] = await tx.getAll(root, legacy);
        if (old.get('userId') !== uid || old.get('id') !== id)
            return false;
        if (existing.exists)
            return lock && existing.get('userId') === uid;
        const matches = await tx.get(db.collectionGroup('avatars').where('id', '==', id).select('userId'));
        const owners = matches.docs.filter(row => {
            var _a;
            return row.id === id && ((_a = row.ref.parent.parent) === null || _a === void 0 ? void 0 : _a.parent.path) === 'users' &&
                row.get('userId') === row.ref.parent.parent.id;
        });
        if (owners.length !== 1 || owners[0].ref.path !== legacy.path)
            throw Error('Ambiguous historical avatar');
        await (0, avatarTraining_1.assertTrainingIdle)(tx, uid, id);
        if (lock) {
            if (!(await tx.get(db.doc('accountErasures/' + uid))).exists)
                throw Error('Missing erasure request');
            tx.create(root, { userId: uid, deleting: true, isPublic: false });
        }
        return true;
    });
}
// Already running jobs can reach the profile step without an earlier check.
// A deletion lock lets the normal avatar phase protect and release the files.
async function checkLegacyAvatars(uid, lock = false) {
    const db = admin.firestore();
    const old = db.collection('users').doc(uid).collection('avatars').where('userId', '==', uid).select('id');
    let found = false;
    for await (const row of old.stream()) {
        if (row.id !== row.get('id') || !await legacyOwnership(db, uid, row.id, lock))
            continue;
        if (!lock)
            await protectPurchases(db, row.id, uid);
        found = true;
    }
    return found;
}
// Check the seller's existing deliveries before the client or dashboard
// removes sign-in. Repeat under the deletion marker for concurrent purchases.
async function protectAccountPurchases(uid) {
    const db = admin.firestore();
    const owned = db.collection('avatars').where('userId', '==', uid).select('deleting', 'buyerCopiesConfirmed');
    for await (const avatar of owned.stream()) {
        if (avatar.get('deleting') === true && avatar.get('buyerCopiesConfirmed') === (0, mediaPricing_1.mediaKey)([uid, avatar.id]))
            continue;
        await db.runTransaction(tx => (0, avatarTraining_1.assertTrainingIdle)(tx, uid, avatar.id));
        await protectPurchases(db, avatar.id, uid);
    }
    await checkLegacyAvatars(uid);
}
async function checkPendingOrders(uid) {
    await (await Promise.resolve().then(() => __importStar(require('./stripeCheckout')))).checkCreditPackages(uid);
    await (await Promise.resolve().then(() => __importStar(require('./ghostCash')))).checkExpiredGhostOrders(uid);
    await (0, mediaCheckoutReservation_1.checkExpiredBuyerCheckouts)(uid, (await Promise.resolve().then(() => __importStar(require('./mediaCheckout')))).getMediaStripe);
}
// Both the administrator job and the self-service guard must conflict with
// a concurrent reservation. The client preflight alone cannot ensure that.
async function assertDeletableAccount(tx, uid) {
    var _a;
    const db = admin.firestore();
    const [principal, profile, credits, storage] = await tx.getAll(db.doc('campaignSettings/principal'), db.doc('users/' + uid), db.doc('creditSubscriptions/' + uid), db.doc('storageSubscriptions/' + uid));
    if (principal.get('uid') === uid) {
        throw new https_1.HttpsError('failed-precondition', 'Das Hauptkonto kann nicht gelöscht werden.');
    }
    const packages = await tx.get(db.collection('creditPackageOrders').doc(uid).collection('slots').limit(1));
    const ghost = await tx.get(db.collection('ghostCashOrders').where('uid', '==', uid).where('state', '==', 'pending').limit(1));
    if (!packages.empty || !ghost.empty || (await (0, mediaCheckoutReservation_1.openBuyerCheckouts)(uid, tx)).length || credits.exists || (storage.exists && storage.get('accountDeletionReady') !== true)) {
        throw new https_1.HttpsError('failed-precondition', 'Bitte zuerst offene Abonnements und Bestellungen klären.');
    }
    if (profile.get('creditsFrozen') || profile.get('payoutsFrozen') ||
        profile.get('pendingWithdrawal') != null || ((_a = profile.get('sellerDebtCents')) !== null && _a !== void 0 ? _a : 0) !== 0) {
        throw new https_1.HttpsError('failed-precondition', 'Bitte zuerst die offenen Zahlungsvorgänge klären.');
    }
}
exports.deletionLeaseMs = 540000;
exports.prepareAccountDeletion = (0, https_1.onCall)({ region: 'us-central1', timeoutSeconds: 540 }, async ({ auth, data }) => {
    if (!auth || auth.uid === 'global' || auth.uid !== (data === null || data === void 0 ? void 0 : data.uid) || auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new https_1.HttpsError('permission-denied', 'Account confirmation required.');
    }
    const root = admin.firestore().collection('creditPackageOrders').doc(auth.uid);
    if (data.cancel === true) {
        await root.firestore.runTransaction(async (tx) => {
            const current = await tx.get(root);
            if (data.guard && current.get('deletionGuard') === data.guard) {
                // A lost Auth response can look like a failed deletion on the
                // device. A stale token must not revoke a completed confirmation.
                if (current.get('erasePersonalData') === true)
                    await admin.auth().getUser(auth.uid);
                tx.update(root, { deletionUntil: admin.firestore.FieldValue.delete(), deletionGuard: admin.firestore.FieldValue.delete(),
                    erasePersonalData: admin.firestore.FieldValue.delete() });
            }
        });
        return { ready: false };
    }
    const erasePersonalData = data.erasePersonalData === true;
    if ((auth.token.email && (0, campaignCatalog_1.isPrincipalAddress)(auth.token.email)) ||
        (erasePersonalData && (0, campaignCatalog_1.isPrincipalAddress)((await admin.auth().getUser(auth.uid)).email))) {
        throw new https_1.HttpsError('failed-precondition', 'Das Hauptkonto kann nicht gelöscht werden.');
    }
    await protectAccountPurchases(auth.uid);
    await checkPendingOrders(auth.uid);
    const guard = root.collection('requests').doc().id;
    await root.firestore.runTransaction(async (tx) => {
        const guardState = await tx.get(root);
        if (guardState.get('deletionUntil') > Date.now()) {
            throw new https_1.HttpsError('aborted', 'Account deletion already in progress');
        }
        if ((await tx.get(root.firestore.doc('accountErasures/' + auth.uid))).exists) {
            throw new https_1.HttpsError('aborted', 'Account deletion already in progress');
        }
        await assertDeletableAccount(tx, auth.uid);
        tx.set(root, { deletionGuard: guard, deletionUntil: Date.now() + exports.deletionLeaseMs,
            erasePersonalData: erasePersonalData || admin.firestore.FieldValue.delete() }, { merge: true });
    });
    return { ready: true, guard, ...(erasePersonalData && { erasePersonalData: true }) };
});
async function removeMemory(uid, id, pinecone, indexes, recorded = new Set()) {
    var _a;
    const base = process.env.PINECONE_INDEX || 'avatars-index';
    const part = (value) => value.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 24);
    const perAvatar = [base, part(uid), part(id)].join('-').slice(0, 45);
    const namespace = uid + '_' + id;
    for (const name of new Set([perAvatar, base, process.env.PINECONE_INDEX || 'sunriza',
        process.env.PINECONE_GLOBAL_INDEX || 'sunriza26-avatar-data', ...recorded])) {
        if (!recorded.has(name) && !indexes.has(name))
            continue;
        const index = pinecone.index(name);
        // Both inventory and namespace statistics can lag a partial write. For a
        // recorded target require a successful delete or explicit absence.
        if (!recorded.has(name) && !((_a = (await index.describeIndexStats()).namespaces) === null || _a === void 0 ? void 0 : _a[namespace]))
            continue;
        try {
            // Legacy avatar namespaces can also be another account's UID, or a
            // different UID/avatar pair. Both import formats record the owner.
            await index.namespace(namespace).deleteMany({ $or: [
                    { userId: { $eq: uid } },
                    { $and: [{ user_id: { $eq: uid } }, { avatar_id: { $eq: id } }] },
                ] });
        }
        catch (error) {
            if (!(error instanceof pinecone_1.Errors.PineconeNotFoundError))
                throw error;
        }
    }
}
exports.deleteOwnedAvatar = (0, https_1.onCall)({
    region: 'us-central1', timeoutSeconds: 540, secrets: ['PINECONE_API_KEY'],
}, async ({ auth, data }) => {
    const id = data === null || data === void 0 ? void 0 : data.avatarId, uid = auth === null || auth === void 0 ? void 0 : auth.uid;
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in first.');
    if (!(0, mediaPricing_1.validMediaId)(id))
        throw new https_1.HttpsError('invalid-argument', 'Invalid avatar.');
    const avatar = await admin.firestore().collection('avatars').doc(id).get();
    if (avatar.get('userId') === uid && !avatar.get('deleting')) {
        await protectPurchases(admin.firestore(), id, uid);
    }
    return eraseOwnedAvatar(uid, id);
});
exports.chatFields = ['userId', 'user_id', 'avatarId', 'avatar_id'];
function compatibleChat(row, uid, id) {
    return exports.chatFields.every((field, i) => row.get(field) == null || row.get(field) === (i < 2 ? uid : id));
}
// An underscore inside either ID makes the legacy document key ambiguous.
// Separate mixed messages by their recorded identities, never by key prefix.
async function eraseChatDocuments(chat, uid, id) {
    if (chat.id !== uid + '_' + id)
        throw Error('Chat identity mismatch');
    if (!uid.includes('_') && !id.includes('_'))
        return chat.firestore.recursiveDelete(chat);
    const parent = await chat.get();
    const matches = (row) => compatibleChat(row, uid, id) &&
        exports.chatFields.some(field => row.get(field) != null);
    const ownsParent = matches(parent);
    const messages = chat.collection('messages').select(...exports.chatFields);
    let mixed = parent.exists && !ownsParent;
    for await (const row of messages.stream()) {
        if (matches(row) || (ownsParent && compatibleChat(row, uid, id))) {
            await row.ref.delete({ lastUpdateTime: row.updateTime });
        }
        else
            mixed = true;
    }
    // An unrelated active account can write to the same path. Never recurse
    // through that path after inspection, or drop unassigned turn receipts.
    if (!ownsParent)
        return;
    if (!mixed) {
        for await (const turn of chat.collection('turns').select().stream()) {
            await turn.ref.delete({ lastUpdateTime: turn.updateTime });
        }
    }
    await chat.delete({ lastUpdateTime: parent.updateTime });
}
async function removeChatMemory(uid, id) {
    const pc = new pinecone_1.Pinecone({ apiKey: process.env.PINECONE_API_KEY });
    const inventory = (await pc.listIndexes()).indexes;
    if (!Array.isArray(inventory) || inventory.some(index => !(index === null || index === void 0 ? void 0 : index.name)))
        throw Error('Memory index list incomplete');
    await removeMemory(uid, id, pc, new Set(inventory.map(index => index.name)));
}
// Explicit avatar deletion locks publication first. Retire only this owner's
// pages and signal existing guest tabs before potentially slow provider work.
async function retireAvatarPages(uid, id) {
    const db = admin.firestore();
    const pages = db.collection('ownerCampaigns').where('avatarId', '==', id)
        .orderBy(admin.firestore.FieldPath.documentId()).select('pageKind', 'creator', 'status', 'publishedRevision').limit(100);
    let query = pages;
    for (;;) {
        const page = await db.runTransaction(async (tx) => {
            const rows = await tx.get(query);
            for (const row of rows.docs) {
                if (row.get('pageKind') !== 'creator' || row.get('creator') !== uid || row.get('status') === 'creatorDeleted')
                    continue;
                // Keep the address reserved and retain the separate paid booking records.
                tx.update(row.ref, { published: false, status: 'creatorDeleted', items: [], page: admin.firestore.FieldValue.delete(),
                    updatedAt: admin.firestore.FieldValue.serverTimestamp() });
                tx.set(db.collection('creatorLandingStatus').doc(row.id), {
                    state: 'deleted', revision: Number(row.get('publishedRevision') || 0) + 1,
                });
            }
            return rows;
        });
        for (const row of page.docs) {
            if (row.get('pageKind') === 'creator' && row.get('creator') === uid) {
                await db.recursiveDelete(row.ref.collection('landingTranslations'));
            }
        }
        if (page.size < 100)
            break;
        query = pages.startAfter(page.docs[99]);
    }
    const drafts = db.collection('users').doc(uid).collection('creatorLandingPages').where('avatarId', '==', id).select();
    for await (const row of drafts.stream()) {
        await db.recursiveDelete(row.ref.collection('landingTranslations'));
        // A concurrent retry may have removed this draft and freed its private ID.
        await db.runTransaction(async (tx) => {
            if ((await tx.get(row.ref)).get('avatarId') === id)
                tx.delete(row.ref);
        });
    }
}
async function eraseOwnedAvatar(uid, id, accountRemoval) {
    var _a, _b;
    const db = admin.firestore();
    const root = db.collection('avatars').doc(id);
    // Both account modes handle all pages, author identities and shared
    // uploads in the account job. Only standalone avatar removal does so here.
    const receipt = (0, mediaPricing_1.mediaKey)([uid, id]);
    const phase = await db.runTransaction(async (tx) => {
        const current = await tx.get(root);
        if (!current.get('userId') && current.get('deletionReceipt') === receipt)
            return 'done';
        if (!current.exists || current.get('userId') !== uid)
            throw new https_1.HttpsError('permission-denied', 'Owner required.');
        if (current.get('deleting') === true && current.get('buyerCopiesConfirmed') === receipt)
            return 'release';
        await (0, avatarTraining_1.assertTrainingIdle)(tx, uid, id);
        if (!(await tx.get(root.collection('imports').where('until', '>', Date.now()).limit(1))).empty) {
            throw new https_1.HttpsError('failed-precondition', 'Document import pending');
        }
        // Account erasure releases uploads once, after all avatars and purchases.
        // Preserve the original cutoff if that job resumes an individual deletion.
        tx.update(root, { deleting: true, isPublic: false,
            ...(!current.get('deleting') && { uploadCutoff: accountRemoval ? null : current.updateTime }) });
        if (current.get('isPublic') === true) {
            tx.set(db.doc('publicAvatarDirectory/changes'), { revision: admin.firestore.FieldValue.serverTimestamp() });
        }
        return 'check';
    });
    if (!accountRemoval)
        await retireAvatarPages(uid, id);
    // A slug can be reassigned concurrently. Never delete its new binding or
    // replace a user's list with a stale snapshot.
    const slugs = db.collection('slugs').where('avatarId', '==', id).select();
    for await (const row of slugs.stream()) {
        await db.runTransaction(async (tx) => {
            if ((await tx.get(row.ref)).get('avatarId') === id)
                tx.delete(row.ref);
        });
    }
    const favorites = db.collection('users').where('favoriteAvatarIds', 'array-contains', id).select();
    for await (const row of favorites.stream()) {
        await db.runTransaction(async (tx) => {
            var _a;
            const current = await tx.get(row.ref);
            if ((_a = current.get('favoriteAvatarIds')) === null || _a === void 0 ? void 0 : _a.includes(id)) {
                tx.update(row.ref, { favoriteAvatarIds: admin.firestore.FieldValue.arrayRemove(id) });
            }
        });
    }
    // An individual deletion may predate the current cleanup. A matching
    // receipt reserves this ID permanently and proves that buyer deliveries
    // were already protected before the original files were released.
    if (phase === 'done' && (accountRemoval === null || accountRemoval === void 0 ? void 0 : accountRemoval.retainComments) !== false)
        return { deleted: true };
    if (phase === 'release')
        return releaseAvatarFiles(root, id, receipt);
    // A missing historical file must not strand the server-owned voice.
    await (0, avatarTraining_1.removeOwnedClone)(uid, id);
    if (phase !== 'done')
        await protectPurchases(db, id, uid);
    // Account erasure already walks all of the account's comments, including
    // those without an author avatar. A single avatar must never touch those.
    if (!accountRemoval)
        await (0, commentErasure_1.retireAvatarComments)(db, uid, id);
    await (0, avatarTraining_1.clearTrainingContent)(uid, id);
    const chats = db.collection('avatarUserChats');
    const users = new Set([uid]);
    const [camel, snake, messages, facts] = await Promise.all([
        chats.where('avatarId', '==', id).get(), chats.where('avatar_id', '==', id).get(),
        db.collectionGroup('messages').where('avatar_id', '==', id).select('user_id').get(),
        db.collection('avatarFactsQueue').where('avatar_id', '==', id).get(),
    ]);
    for (const chat of [...camel.docs, ...snake.docs]) {
        const user = (_a = chat.get('userId')) !== null && _a !== void 0 ? _a : chat.get('user_id');
        if ((0, mediaPricing_1.validMediaId)(user) && chat.id === user + '_' + id)
            users.add(user);
    }
    for (const msg of messages.docs) {
        const user = msg.get('user_id');
        if ((0, mediaPricing_1.validMediaId)(user) && ((_b = msg.ref.parent.parent) === null || _b === void 0 ? void 0 : _b.path) === chats.path + '/' + user + '_' + id)
            users.add(user);
    }
    for (const fact of facts.docs) {
        const user = fact.get('user_id');
        if ((0, mediaPricing_1.validMediaId)(user))
            users.add(user);
    }
    const pc = new pinecone_1.Pinecone({ apiKey: process.env.PINECONE_API_KEY });
    const inventory = (await pc.listIndexes()).indexes;
    if (!Array.isArray(inventory) || inventory.some(index => !(index === null || index === void 0 ? void 0 : index.name)))
        throw Error('Memory index list incomplete');
    const indexes = new Set(inventory.map(index => index.name));
    const recorded = await (0, memorySourceVisibility_1.recordedIndexes)(root, uid);
    await (0, knowledgeIndex_1.removeKnowledge)(root, uid, pc, indexes, recorded, (accountRemoval === null || accountRemoval === void 0 ? void 0 : accountRemoval.retainComments) === false);
    for (const user of users) {
        await removeMemory(user, id, pc, indexes, user === uid ? recorded : undefined);
        const privateState = db.collection('users').doc(user).collection('avatars').doc(id);
        if (user === uid)
            await db.recursiveDelete(privateState);
        else {
            for (const name of ['dailySummaries', 'heroHighlights']) {
                await db.recursiveDelete(privateState.collection(name));
            }
        }
        // Keep the discoverable conversation until its other private data is gone.
        await eraseChatDocuments(chats.doc(user + '_' + id), user, id);
    }
    for (const fact of facts.docs)
        await fact.ref.delete();
    for (const collection of await root.listCollections()) {
        // Only the administrative retention policy preserves discussions.
        if ((accountRemoval === null || accountRemoval === void 0 ? void 0 : accountRemoval.retainComments) && collection.id === 'community') {
            for (const feed of await collection.listDocuments()) {
                await db.recursiveDelete(feed.collection('viewers'));
            }
        }
        else if ((accountRemoval === null || accountRemoval === void 0 ? void 0 : accountRemoval.retainComments) && collection.id === 'commentReports') {
            for (const report of (await collection.select('kind').get()).docs) {
                if (report.get('kind') !== 'text')
                    await db.recursiveDelete(report.ref);
            }
        }
        else
            await db.recursiveDelete(collection);
    }
    if (phase === 'done')
        return releaseAvatarFiles(root, id, receipt, true);
    // Commit only after checking every receipt under the deletion lock and
    // completing document cleanup. A partially deleted prefix cannot prove a
    // historical purchase again. Never re-create a concurrently finished job.
    const release = await db.runTransaction(async (tx) => {
        const current = await tx.get(root);
        if (!current.get('userId') && current.get('deletionReceipt') === receipt)
            return false;
        if (current.get('userId') !== uid || current.get('deleting') !== true)
            throw Error('Deletion changed');
        tx.update(root, { buyerCopiesConfirmed: receipt });
        return true;
    });
    return release ? releaseAvatarFiles(root, id, receipt) : { deleted: true };
}
async function releaseAvatarFiles(root, id, receipt, recheck = false) {
    const bucket = admin.storage().bucket();
    const avatar = await root.get();
    const retired = avatar.get('deletionReceipt') === receipt && !avatar.get('userId');
    if (retired && !recheck)
        return { deleted: true };
    if (!retired) {
        if (recheck || !avatar.get('deleting') || avatar.get('buyerCopiesConfirmed') !== receipt ||
            !(0, mediaPricing_1.validMediaId)(avatar.get('userId')) || (0, mediaPricing_1.mediaKey)([avatar.get('userId'), id]) !== receipt)
            throw Error('Deletion changed');
        if (avatar.get('uploadCutoff') !== null)
            await (0, mediaDeletion_1.releaseAvatarUploads)(avatar, bucket);
    }
    await bucket.deleteFiles({ prefix: 'avatars/' + id + '/' });
    // Legacy chat uploads are keyed by this same avatar ID (storage.rules).
    // Keep the trailing slash so similarly named avatars cannot be matched.
    await Promise.all(['fanMedia/' + id + '/', 'fanUploads/' + id + '/', 'chats/' + id + '/files/']
        .map(prefix => bucket.deleteFiles({ prefix })));
    // A minimal marker prevents a late retry or legacy mapping from claiming this ID.
    if (!retired)
        await root.set({ deletionReceipt: receipt });
    return { deleted: true };
}
//# sourceMappingURL=avatarDeletion.js.map