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
exports.processAccountErasure = exports.documentImportSeconds = exports.retireProfileImage = exports.onHauauAccountDeleted = exports.manageAccountErasure = void 0;
exports.reconcileProfileUploads = reconcileProfileUploads;
exports.runAccountDocumentImport = runAccountDocumentImport;
const admin = __importStar(require("firebase-admin"));
const functions = __importStar(require("firebase-functions/v1"));
const firestore_1 = require("firebase-admin/firestore");
const firestore_2 = require("firebase-functions/v2/firestore");
const https_1 = require("firebase-functions/v2/https");
const campaignCatalog_1 = require("./campaignCatalog");
const avatarDeletion_1 = require("./avatarDeletion");
const avatarModeration_1 = require("./avatarModeration");
const commentNames_1 = require("./commentNames");
const mediaPricing_1 = require("./mediaPricing");
const mediaDeletion_1 = require("./mediaDeletion");
const ownerStorage_1 = require("./ownerStorage");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const pinecone_service_1 = require("./pinecone_service");
const jobs = () => admin.firestore().collection('accountErasures');
async function enqueue(uid, operatorUid) {
    const ref = jobs().doc(uid);
    await ref.firestore.runTransaction(async (tx) => {
        if ((await tx.get(ref)).exists)
            return;
        const profile = await tx.get(ref.firestore.doc('users/' + uid));
        // A console deletion has already removed Auth and must still be cleaned up.
        // Dashboard requests must satisfy the same conditions as accountChecks/deletion.
        if (operatorUid) {
            // The operator may have entered erasure during the delivery checks.
            if ((await tx.get(jobs().doc(operatorUid))).exists) {
                throw new https_1.HttpsError('permission-denied', 'Plattformadministrator erforderlich.');
            }
            await (0, avatarDeletion_1.assertDeletableAccount)(tx, uid);
        }
        await (0, ownerStorage_1.revokeOwnerStorageWrites)(tx, uid);
        tx.create(ref, { phase: 'authentication', step: 0, uploadsRevoked: true,
            commentDisplayName: (0, commentNames_1.commentName)(profile.get('displayName')) });
    });
}
// The dashboard confirms the immutable UID returned by lookup, even if an email is reassigned.
exports.manageAccountErasure = (0, https_1.onCall)({ region: 'us-central1' }, async ({ auth, data }) => {
    var _a;
    const operator = auth && !(await jobs().doc(auth.uid).get()).exists ? await admin.auth().getUser(auth.uid) : null;
    if (!operator || operator.disabled || (((_a = operator.customClaims) === null || _a === void 0 ? void 0 : _a.isAdmin) !== true && await (0, campaignCatalog_1.campaignRole)(operator.uid) !== 'principal')) {
        throw new https_1.HttpsError('permission-denied', 'Plattformadministrator erforderlich.');
    }
    if ((data === null || data === void 0 ? void 0 : data.action) === 'status' && typeof data.uid === 'string' && data.uid && !data.uid.includes('/')) {
        const job = await jobs().doc(data.uid).get();
        return { state: job.get('phase') === 'done' ? 'done' : job.exists ? 'pending' : 'missing' };
    }
    if (typeof (data === null || data === void 0 ? void 0 : data.email) !== 'string' || !data.email.trim())
        throw new https_1.HttpsError('invalid-argument', 'E-Mail fehlt.');
    if (data.action === 'erase' && typeof data.confirmedUid === 'string' && data.confirmedUid && !data.confirmedUid.includes('/')) {
        const pending = await jobs().doc(data.confirmedUid).get();
        if (pending.exists)
            return { state: pending.get('phase') === 'done' ? 'done' : 'pending' };
    }
    const person = await admin.auth().getUserByEmail(data.email.trim());
    if (data.action === 'lookup')
        return { uid: person.uid, email: person.email };
    if (data.action !== 'erase' || data.confirmedUid !== person.uid)
        throw new https_1.HttpsError('failed-precondition', 'Konto erneut bestätigen.');
    if ((0, campaignCatalog_1.isPrincipalAddress)(person.email)) {
        throw new https_1.HttpsError('failed-precondition', 'Das Hauptkonto kann nicht gelöscht werden.');
    }
    await (0, avatarDeletion_1.checkPendingOrders)(person.uid);
    await (0, avatarDeletion_1.protectAccountPurchases)(person.uid);
    await enqueue(person.uid, operator.uid);
    return { state: 'pending' };
});
// Firebase Console single-user deletions also enter the same retryable cleanup.
exports.onHauauAccountDeleted = functions.region('us-central1').runWith({ failurePolicy: true })
    .auth.user().onDelete(async (user) => {
    if (user.providerData.length || user.email || user.phoneNumber)
        await enqueue(user.uid);
});
async function deleteMatches(query, keep = () => true) {
    const stream = query.select().stream();
    for await (const row of stream)
        if (keep(row))
            await row.ref.firestore.recursiveDelete(row.ref);
}
async function clearReactions(feed, uid) {
    const viewer = feed.collection('viewers').doc(uid);
    for (const heart of (await viewer.collection('hearts').select().get()).docs) {
        await feed.firestore.runTransaction(async (tx) => {
            const target = heart.id === 'entry' ? feed : feed.collection('threads').doc(heart.id);
            const [old, post] = await tx.getAll(heart.ref, target);
            if (!old.exists)
                return;
            if (post.exists && post.get('hearts') > 0)
                tx.update(target, { hearts: firestore_1.FieldValue.increment(-1) });
            tx.delete(heart.ref);
        });
    }
    await viewer.delete();
}
async function retainTextPage(feed, uid, displayName, after) {
    const avatar = feed.parent.parent;
    let page = feed.collection('receipts').orderBy(firestore_1.FieldPath.documentId()).select('uid', 'authorDeleted').limit(75);
    if (after)
        page = page.startAfter(after);
    const receipts = await page.get();
    const candidates = receipts.docs.filter(r => !r.get('authorDeleted') && (!r.get('uid') || r.get('uid') === uid));
    if (candidates.length)
        await feed.firestore.runTransaction(async (tx) => {
            const docs = await tx.getAll(...candidates.flatMap(r => [
                r.ref, feed.collection('threads').doc(r.id), feed.collection('heldComments').doc(r.id),
            ]), { fieldMask: ['uid', 'authorDeleted', 'digest', 'replyTo', 'comment', 'parentCommentId'] });
            const rows = candidates.map(({ id }, i) => {
                const proof = docs[3 * i], post = docs[3 * i + 1], archive = docs[3 * i + 2];
                const row = post.exists ? post : archive;
                const ticket = avatar.collection('commentReports').doc((feed.id === 'feed' ? '' : feed.id + '-') + 'text-' + id);
                let target = proof.get('replyTo');
                if (!target && row.exists && (!proof.get('uid') || row.get('parentCommentId'))) {
                    target = (0, commentNames_1.originalTarget)(uid, avatar.id, row, proof.get('digest'), []);
                }
                return { proof, row, ticket, target };
            }).filter(({ proof }) => proof.exists && !proof.get('authorDeleted') && (!proof.get('uid') || proof.get('uid') === uid));
            // Legacy nested replies bound the target only in the digest. Share one
            // paged pass over possible target IDs across all unresolved rows here.
            let pending = rows.filter(r => r.row.exists && r.row.get('parentCommentId') &&
                r.proof.get('digest') && r.target === undefined);
            let cursor;
            while (pending.length) {
                const ids = feed.collection('receipts').orderBy(firestore_1.FieldPath.documentId()).select().limit(100);
                const batch = await tx.get(cursor ? ids.startAfter(cursor) : ids);
                const hints = batch.docs.map(d => d.id);
                for (const r of pending)
                    r.target = (0, commentNames_1.originalTarget)(uid, avatar.id, r.row, r.proof.get('digest'), hints);
                if (batch.size < 100)
                    break;
                pending = pending.filter(r => r.target === undefined);
                cursor = batch.docs[99].id;
            }
            const owned = rows.filter(({ proof, row, target }) => proof.get('uid') === uid ||
                (row.exists && target !== undefined && !proof.get('replyTo')));
            if (!owned.length)
                return;
            const reports = await tx.getAll(...owned.map(r => r.ticket), { fieldMask: ['status'] });
            for (const [i, { proof, row, ticket, target }] of owned.entries()) {
                if (row.exists) {
                    tx.update(row.ref, { displayName, authorDeleted: true, profileName: firestore_1.FieldValue.delete(), replyToName: firestore_1.FieldValue.delete() });
                    if (reports[i].exists)
                        tx.update(ticket, { name: displayName, author: null, authorDeleted: true });
                }
                const replyTo = target === undefined ? undefined : target || row.get('parentCommentId');
                // Keep attribution private and stable even for identical display names.
                tx.set(proof.ref, { authorDeleted: true, authorKey: (0, mediaPricing_1.mediaKey)(['account', avatar.id, uid]),
                    ...(proof.get('digest') && { digest: proof.get('digest') }), ...(replyTo && { replyTo }) });
                tx.delete(feed.collection('authorChecks').doc(proof.id));
            }
        });
    return receipts.size === 75 ? receipts.docs[74].id : null;
}
async function clearAvatarActivities(avatar, uid) {
    const db = avatar.firestore;
    for (const row of (await avatar.collection('fanVideos').where('sender', '==', uid).get()).docs) {
        await db.runTransaction(async (tx) => {
            const current = await tx.get(row.ref);
            if (current.exists && current.get('sender') === uid)
                await (0, avatarModeration_1.removeFanActivity)(tx, avatar, current, false);
        });
        for (const dir of ['fanUploads', 'fanMedia']) {
            await admin.storage().bucket().file([dir, avatar.id, row.id].join('/')).delete({ ignoreNotFound: true });
        }
        await db.recursiveDelete(row.ref);
    }
    for (const ticket of (await avatar.collection('commentReports').get()).docs) {
        if (ticket.get('author') === uid && (ticket.get('kind') !== 'text' || ticket.get('status') === 'deleted'))
            await db.recursiveDelete(ticket.ref);
        else {
            const marker = ticket.ref.collection('reporters').doc(uid);
            await db.runTransaction(async (tx) => {
                if (!(await tx.get(marker)).exists)
                    return;
                const [current, reporters] = await Promise.all([tx.get(ticket.ref), tx.get(marker.parent.limit(2))]);
                tx.delete(marker);
                if (current.get('kind') !== 'text' && current.get('status') === 'open' && reporters.size === 1)
                    tx.delete(ticket.ref);
            });
        }
    }
    for (const circle of await avatar.collection('circles').listDocuments()) {
        await db.recursiveDelete(circle.collection('members').doc(uid));
    }
    const chat = db.collection('avatarUserChats').doc(uid + '_' + avatar.id);
    const messages = await chat.collection('messages').limit(1).select().get();
    const facts = db.collection('avatarFactsQueue').where('user_id', '==', uid);
    const history = db.collection('users').doc(uid).collection('avatars').doc(avatar.id);
    const hasFacts = (await facts.where('avatar_id', '==', avatar.id).limit(1).select().get()).size > 0;
    if ((await chat.get()).exists || !messages.empty || hasFacts || (await history.listCollections()).length) {
        await (0, avatarDeletion_1.removeChatMemory)(uid, avatar.id);
    }
    await db.recursiveDelete(chat);
    await db.recursiveDelete(history);
    await db.recursiveDelete(avatar.collection('avatarMembers').doc(uid));
    await avatar.collection('accessAttempts').doc(uid).delete();
    const key = (0, mediaPricing_1.mediaKey)(['account', avatar.id, uid]);
    await db.recursiveDelete(db.collection('ghostShareSources').doc((0, mediaPricing_1.mediaKey)([avatar.id, uid])));
    await db.collection('ghostShareVisits').doc(key).delete();
    await deleteMatches(db.collection('ghostShareVisits').where('account', '==', key));
}
// A profile commit can succeed even when the device goes offline before
// retiring the replaced public file. A retry only targets the historical
// object from the same bucket and user, never a later upload at that path.
exports.retireProfileImage = (0, firestore_2.onDocumentWritten)({
    document: 'users/{uid}', region: 'us-central1', retry: true,
}, async (event) => {
    const change = event.data;
    if (!(change === null || change === void 0 ? void 0 : change.before.exists))
        return;
    const previous = change.before.get('profileImageUrl');
    if (!previous || previous === change.after.get('profileImageUrl'))
        return;
    const bucket = admin.storage().bucket();
    const path = (0, mediaDeletion_1.storageObjectPath)(previous, bucket.name);
    const prefix = 'users/' + event.params.uid + '/images/profileImage/';
    if (!path || !path.startsWith(prefix) || path.length === prefix.length ||
        (0, mediaDeletion_1.storageObjectPath)(change.after.get('profileImageUrl'), bucket.name) === path)
        return;
    try {
        const [meta] = await bucket.file(path).getMetadata();
        if (!meta.generation || !meta.timeCreated || !change.before.updateTime ||
            !(Date.parse(meta.timeCreated) <= change.before.updateTime.toMillis()))
            return;
        const profile = await change.before.ref.get();
        if ((0, mediaDeletion_1.storageObjectPath)(profile.get('profileImageUrl'), bucket.name) === path)
            return;
        await bucket.file(path, { generation: meta.generation }).delete({ ignoreNotFound: true });
    }
    catch (error) {
        if (Number(error.code) !== 404)
            throw error;
    }
});
// A browser can close or lose its owner session before linking an upload.
// Keep the original generation only while the profile still references it.
async function reconcileProfileUploads(now) {
    var _a;
    const db = admin.firestore(), bucket = admin.storage().bucket();
    const due = db.collection('pendingProfileUploads')
        .where('observedAt', '<=', new Date(now - 86400000)).orderBy('observedAt').limit(100);
    let page = await due.get();
    let failed = false;
    while (!page.empty) {
        for (const job of page.docs) {
            const { path, generation } = job.data();
            const match = typeof path === 'string' &&
                /^users\/([^/]+)\/images\/profileImage\/profile_[a-zA-Z0-9]{20}\.jpg$/.exec(path);
            if (!match || !generation)
                throw Error('Invalid profile upload marker');
            try {
                const file = bucket.file(path, { generation });
                const [meta] = await file.getMetadata();
                if (String(meta.generation) === generation && ((_a = meta.metadata) === null || _a === void 0 ? void 0 : _a.profileUpload) === 'pending-v1') {
                    const user = await db.doc('users/' + match[1]).get();
                    if ((0, mediaDeletion_1.storageObjectPath)(user.get('profileImageUrl'), bucket.name) !== path) {
                        await file.delete({ ignoreNotFound: true });
                    }
                }
            }
            catch (error) {
                if (Number(error.code) !== 404) {
                    failed = true;
                    continue;
                }
            }
            await job.ref.delete();
        }
        if (page.size < 100)
            break;
        page = await due.startAfter(page.docs[page.size - 1]).get();
    }
    if (failed)
        throw Error('Profile upload cleanup pending');
}
// Personal imports write outside Firestore. A lease is created before the
// write and released afterwards. A terminated invocation cannot block erasure
// forever. The deadline follows processDocument's configured timeout.
exports.documentImportSeconds = 300;
async function runAccountDocumentImport(uid, write, avatarId) {
    const root = avatarId ? admin.firestore().collection('avatars').doc(avatarId) : undefined;
    const marker = (root !== null && root !== void 0 ? root : jobs().doc(uid)).collection('imports').doc();
    const admitted = await marker.firestore.runTransaction(async (tx) => {
        if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
            return false;
        if (root) {
            const current = await tx.get(root);
            if (current.get('userId') !== uid || current.get('deleting'))
                return false;
        }
        tx.create(marker, { until: Date.now() + exports.documentImportSeconds * 1000 });
        return true;
    });
    if (!admitted)
        return false;
    try {
        await write();
        return true;
    }
    finally {
        await marker.delete();
    }
}
async function finishAccount(uid) {
    const db = admin.firestore();
    const imports = jobs().doc(uid).collection('imports');
    if (!(await imports.where('until', '>', Date.now()).limit(1).get()).empty)
        throw Error('Document import pending');
    await new pinecone_service_1.PineconeService().deleteAccountImports(uid);
    await db.recursiveDelete(imports);
    const profile = db.collection('users').doc(uid);
    for (const key of ['avatars', 'ghostReveals', 'campaignInvitations', 'creatorLandingPages'])
        await db.recursiveDelete(profile.collection(key));
    for (const key of ['campaignBookmarks', 'campaignDesignDrafts', 'campaignTranslationPreviews'])
        await db.recursiveDelete(db.collection(key).doc(uid));
    const creatorPages = await db.collection('ownerCampaigns').where('creator', '==', uid).get();
    for (const page of creatorPages.docs) {
        if (page.get('pageKind') === 'creator')
            await page.ref.set({ published: false, status: 'removed' });
    }
    await deleteMatches(db.collectionGroup('views').where('uid', '==', uid), row => { var _a; return ((_a = row.ref.parent.parent) === null || _a === void 0 ? void 0 : _a.parent.path) === 'ownerCampaigns'; });
    for (const [name, field] of [['notifications', 'userId'], ['analytics', 'userId'], ['ghostShareLinks', 'sender'], ['avatarFactsQueue', 'user_id']]) {
        await deleteMatches(db.collection(name).where(field, '==', uid));
    }
    await deleteMatches(db.collectionGroup('messages').where('userId', '==', uid), row => { var _a; return ((_a = row.ref.parent.parent) === null || _a === void 0 ? void 0 : _a.parent.path) === 'chats'; });
    await db.recursiveDelete(db.collection('user_settings').doc(uid));
    await db.collection('campaignAdmins').doc(uid).delete();
    const bucket = admin.storage().bucket();
    for (const prefix of ['images/profileImage', 'uploads'])
        await bucket.deleteFiles({ prefix: 'users/' + uid + '/' + prefix + '/' });
    await bucket.deleteFiles({ prefix: 'analytics/' + uid + '/' });
    // The erasure marker prevents new holds. Only after file cleanup has
    // succeeded can we discard unused permits, object names and upload tokens.
    await db.recursiveDelete(db.collection('ownerStorage').doc(uid).collection('reservations'));
    // Keep the balances and payment-provider bindings that settlement still reads at this path.
    // Receipts and other business records in subcollections retain their original references.
    await db.runTransaction(async (tx) => {
        const person = await tx.get(profile);
        if (!person.exists)
            return;
        const fields = ['walletVersion', 'stripeCustomerId', 'stripeConnectAccountId', 'stripeDirectChargeAccountId',
            'stripeConnectStatus', 'payoutsEnabled', 'isSeller', 'pendingEarnings', 'totalEarnings', 'credits', 'creditsPurchased',
            'creditsSpent', 'creditsEarned', 'creditsRemainder', 'redeemableCredits', 'creditsFrozen', 'payoutsFrozen',
            'pendingWithdrawal', 'sellerDebtCents', 'musicReserveSurplusMicros', 'creditsPurchasedRemainder',
            'creditsSpentRemainder', 'creditsEarnedRemainder', 'sellerDisconnectRequested', 'sellerDisconnectRequestedAt',
            'sellerDisconnectRequestedAccountId', 'sellerDisconnecting'];
        const business = Object.fromEntries(fields.filter(k => person.get(k) != null).map(k => [k, person.get(k)]));
        if (fields.some(k => k !== 'walletVersion' && !!business[k]))
            tx.set(profile, business);
        else
            tx.delete(profile);
    });
}
exports.processAccountErasure = (0, firestore_2.onDocumentWritten)({ document: 'accountErasures/{uid}', region: 'us-central1',
    timeoutSeconds: 540, memory: '1GiB', secrets: ['PINECONE_API_KEY'], retry: true }, async (event) => {
    var _a, _b;
    const snapshot = (_a = event.data) === null || _a === void 0 ? void 0 : _a.after;
    if (!(snapshot === null || snapshot === void 0 ? void 0 : snapshot.exists) || snapshot.get('phase') === 'done')
        return;
    const job = snapshot.ref, db = job.firestore, uid = event.params.uid;
    const current = await job.get();
    if (current.get('step') !== snapshot.get('step'))
        return;
    const row = current.data();
    // An older request can already be past authentication on its next retry.
    // Keep the step unchanged until that step has also completed successfully.
    if (row.uploadsRevoked !== true)
        await db.runTransaction(async (tx) => {
            if ((await tx.get(job)).get('step') === row.step)
                await (0, ownerStorage_1.revokeOwnerStorageWrites)(tx, uid);
        });
    const displayName = (_b = row.commentDisplayName) !== null && _b !== void 0 ? _b : (0, commentNames_1.commentName)((await db.doc('users/' + uid).get()).get('displayName'));
    let next;
    if (row.phase === 'authentication') {
        // Older queued dashboard requests also need the delivery check. A console
        // deletion has already removed Auth and must continue to cleanup.
        try {
            await admin.auth().getUser(uid);
            await (0, avatarDeletion_1.protectAccountPurchases)(uid);
            await (0, avatarDeletion_1.checkPendingOrders)(uid);
            await db.runTransaction(tx => (0, avatarDeletion_1.assertDeletableAccount)(tx, uid));
            await admin.auth().deleteUser(uid);
        }
        catch (e) {
            if (e.code !== 'auth/user-not-found')
                throw e;
        }
        next = { phase: 'avatars' };
    }
    else if (row.phase === 'avatars') {
        let q = db.collection('avatars').orderBy(firestore_1.FieldPath.documentId()).limit(1);
        if (row.after)
            q = q.startAfter(row.after);
        const [avatar] = (await q.get()).docs;
        if (!avatar)
            next = { phase: 'profile' };
        else if (avatar.get('userId') === uid || avatar.get('deletionReceipt') === (0, mediaPricing_1.mediaKey)([uid, avatar.id])) {
            await (0, avatarDeletion_1.eraseOwnedAvatar)(uid, avatar.id, { retainComments: true });
            next = { phase: 'feeds', avatar: avatar.id };
        }
        else {
            await clearAvatarActivities(avatar.ref, uid);
            next = { phase: 'feeds', avatar: avatar.id };
        }
    }
    else if (row.phase === 'feeds') {
        const avatar = db.collection('avatars').doc(row.avatar);
        let q = avatar.collection('community').orderBy(firestore_1.FieldPath.documentId()).limit(1);
        if (row.afterFeed)
            q = q.startAfter(row.afterFeed);
        const [feed] = (await q.get()).docs;
        if (!feed)
            next = { phase: 'avatars', after: avatar.id };
        else {
            if (!row.afterReceipt)
                await clearReactions(feed.ref, uid);
            const afterReceipt = await retainTextPage(feed.ref, uid, displayName, row.afterReceipt);
            next = afterReceipt ? { ...row, afterReceipt } : { phase: 'feeds', avatar: avatar.id, afterFeed: feed.id };
        }
    }
    else if (row.phase === 'profile') {
        if (await (0, avatarDeletion_1.checkLegacyAvatars)(uid, true)) {
            next = { phase: 'avatars' };
        }
        else {
            await finishAccount(uid);
            next = { phase: 'done', completedAt: firestore_1.FieldValue.serverTimestamp() };
        }
    }
    else
        throw new Error('Unknown erasure phase.');
    await db.runTransaction(async (tx) => {
        if ((await tx.get(job)).get('step') === row.step) {
            tx.set(job, { ...next, step: row.step + 1, ...(next.phase !== 'done' && { uploadsRevoked: true, commentDisplayName: displayName }) });
        }
    });
});
//# sourceMappingURL=accountErasure.js.map