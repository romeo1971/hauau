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
exports.resolveReportedAuthor = exports.moderateAvatar = void 0;
exports.finishReportDeletion = finishReportDeletion;
exports.legacyDigestMatches = legacyDigestMatches;
exports.removeFanActivity = removeFanActivity;
exports.checkPlatformAdmin = checkPlatformAdmin;
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const firestore_2 = require("firebase-functions/v2/firestore");
const avatarAccess_1 = require("./avatarAccess");
const avatarCommunity_1 = require("./avatarCommunity");
const commentNames_1 = require("./commentNames");
const commentNameHistory_1 = require("./commentNameHistory");
const deletedAccountRecords_1 = require("./deletedAccountRecords");
const mediaPricing_1 = require("./mediaPricing");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const campaignCatalog_1 = require("./campaignCatalog");
const commentErasure_1 = require("./commentErasure");
const denied = () => new https_1.HttpsError('permission-denied', 'Moderation unavailable.');
// Firestore does not delete subcollections with their parent. Most reports
// fit in the moderation transaction. Larger sets drain on the delete event.
async function removeReporters(tx, ticket) {
    const page = await tx.get(ticket.collection('reporters').select().limit(200));
    for (const marker of page.docs)
        tx.delete(marker.ref);
    return page.size === 200;
}
async function finishReportDeletion(ticket) {
    let more = true;
    while (more) {
        more = await ticket.firestore.runTransaction(async (tx) => {
            // A retry of an old event must never touch a new report.
            if ((await tx.get(ticket)).exists)
                return false;
            return removeReporters(tx, ticket);
        });
    }
}
function legacyDigestMatches(uid, avatar, id, row, digest, replyIds) {
    const parent = row.parentCommentId || '';
    return (parent ? ['', parent, ...replyIds] : ['']).some(reply => (0, mediaPricing_1.mediaKey)([uid, avatar, id, row.comment, parent, reply]) === digest);
}
async function legacyAuthor(tx, avatar, comment, digest) {
    var _a, _b;
    const row = comment.data();
    if (!(row === null || row === void 0 ? void 0 : row.displayName) || !digest)
        return null;
    const people = await tx.get(avatar.ref.firestore.collection('users').where('displayName', '==', row.displayName).limit(30));
    const replies = row.parentCommentId ? await tx.get(comment.ref.parent.where('parentCommentId', '==', row.parentCommentId).select()) : null;
    return (_b = (_a = people.docs.find(p => { var _a; return legacyDigestMatches(p.id, avatar.id, comment.id, row, digest, (_a = replies === null || replies === void 0 ? void 0 : replies.docs.map(r => r.id)) !== null && _a !== void 0 ? _a : []); })) === null || _a === void 0 ? void 0 : _a.id) !== null && _b !== void 0 ? _b : null;
}
async function removeFanActivity(tx, avatar, row, hold) {
    if (row.get('state') === 'approved') {
        tx.set(avatar.collection('fanFeeds').doc(row.get('feed')), { sequence: firestore_1.FieldValue.increment(1), count: firestore_1.FieldValue.increment(-1) }, { merge: true });
    }
    const access = row.ref.collection('access').doc('state');
    if (hold)
        tx.set(access, { state: 'held' });
    else
        tx.delete(access);
    tx.update(row.ref, { state: hold ? 'held' : 'removed', queue: firestore_1.FieldValue.delete(), publishedFeed: firestore_1.FieldValue.delete(),
        expires: hold ? firestore_1.FieldValue.delete() : Date.now(), ...(!hold && { thumb: firestore_1.FieldValue.delete() }) });
}
async function deleteText(tx, feed, comment, archived, ticket, proof) {
    const receipt = proof !== null && proof !== void 0 ? proof : await tx.get(feed.collection('receipts').doc(comment.id));
    await removeReporters(tx, ticket);
    if (comment.exists) {
        tx.delete(comment.ref);
        tx.set(feed, { comments: firestore_1.FieldValue.increment(-1) }, { merge: true });
    }
    tx.delete(archived);
    tx.delete(feed.collection('authorChecks').doc(comment.id));
    // Only keep the retry proof. A delayed submission must not recreate text.
    if (receipt.exists) {
        const digest = receipt.get('digest');
        tx.set(receipt.ref, digest ? { digest } : { deleted: true });
    }
    tx.delete(ticket);
}
// Same platform authority as account erasure. Campaign staff and avatar
// owners do not receive platform authority by virtue of their role.
async function checkPlatformAdmin(tx, uid) {
    var _a;
    if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
        throw denied();
    const operator = await admin.auth().getUser(uid);
    if (operator.disabled || (((_a = operator.customClaims) === null || _a === void 0 ? void 0 : _a.isAdmin) !== true && await (0, campaignCatalog_1.campaignRole)(uid, tx) !== 'principal'))
        throw denied();
}
function deletedPath(path, collection) {
    if (typeof path !== 'string')
        throw denied();
    const parts = path.split('/');
    if (parts.length !== 6 || parts[0] !== 'avatars' || !(0, mediaPricing_1.validMediaId)(parts[1]) || parts[2] !== 'community' ||
        !/^(feed|post-[a-f0-9]{64})$/.test(parts[3]) || parts[4] !== collection || !/^[A-Za-z0-9]{20}$/.test(parts[5]))
        throw denied();
    return path;
}
async function manageDeletedText(db, uid, data) {
    const collection = data.held === true ? 'heldComments' : 'threads';
    return db.runTransaction(async (tx) => {
        var _a;
        await checkPlatformAdmin(tx, uid);
        if (data.action === 'businessDeleted')
            return (0, deletedAccountRecords_1.readDisputeContacts)(tx, db, uid, data);
        if (data.action === 'listDeleted') {
            let query = db.collectionGroup(collection).where('authorDeleted', '==', true)
                .orderBy(firestore_1.FieldPath.documentId()).limit(26);
            if (data.after != null)
                query = query.startAfter(deletedPath(data.after, collection));
            const page = await tx.get(query);
            const items = page.docs.slice(0, 25).map(doc => {
                var _a, _b, _c, _d, _e, _f;
                return ({
                    path: deletedPath(doc.ref.path, collection), text: (_a = doc.get('comment')) !== null && _a !== void 0 ? _a : '',
                    displayName: (0, commentNames_1.commentName)(doc.get('displayName')),
                    createdAt: (_d = (_c = (_b = doc.get('createdAt')) === null || _b === void 0 ? void 0 : _b.toMillis) === null || _c === void 0 ? void 0 : _c.call(_b)) !== null && _d !== void 0 ? _d : null,
                    note: (_e = doc.get('adminNote')) !== null && _e !== void 0 ? _e : '', version: (_f = doc.get('adminNoteVersion')) !== null && _f !== void 0 ? _f : 0,
                });
            });
            return { items, next: page.size > 25 ? items[24].path : null };
        }
        const ref = db.doc(deletedPath(data.path, collection));
        const feed = ref.parent.parent;
        const publicRef = feed.collection('threads').doc(ref.id);
        const archive = feed.collection('heldComments').doc(ref.id);
        const ticket = (0, commentErasure_1.textReport)(feed, ref.id);
        const [post, held, avatar, report] = await tx.getAll(publicRef, archive, feed.parent.parent, ticket);
        const target = data.held === true ? held : post;
        if (avatar.get('deleting') || !target.exists || target.get('authorDeleted') !== true || (post.exists && held.exists))
            throw denied();
        if (data.action === 'historyDeleted') {
            const proof = await tx.get(feed.collection('receipts').doc(ref.id));
            const history = await (0, commentNameHistory_1.readCommentHistory)(tx, proof, data.after);
            if (history.reference)
                (0, deletedAccountRecords_1.recordAccess)(tx, db, uid, history.reference, 'history');
            return history;
        }
        const version = (_a = target.get('adminNoteVersion')) !== null && _a !== void 0 ? _a : 0;
        if (data.version !== version)
            throw new https_1.HttpsError('aborted', 'Comment changed.');
        if (data.action === 'deleteDeleted') {
            await deleteText(tx, feed, post, archive, ticket);
            return { ok: true };
        }
        if (data.action !== 'noteDeleted' || typeof data.note !== 'string' || data.note.trim().length > 1200)
            throw new https_1.HttpsError('invalid-argument', 'Invalid note.');
        const note = data.note.trim();
        tx.update(ref, { adminNote: note || firestore_1.FieldValue.delete(), adminNoteVersion: version + 1 });
        if (report.exists)
            tx.update(ticket, { adminNote: note || firestore_1.FieldValue.delete() });
        return { ok: true, version: version + 1 };
    });
}
exports.moderateAvatar = (0, https_1.onCall)({ region: 'us-central1' }, async ({ auth, data }) => {
    var _a;
    if (!auth || ((_a = auth.token.firebase) === null || _a === void 0 ? void 0 : _a.sign_in_provider) === 'anonymous')
        throw denied();
    const uid = auth.uid, { avatarId, kind, id, action } = data !== null && data !== void 0 ? data : {};
    if (['listDeleted', 'noteDeleted', 'deleteDeleted', 'historyDeleted', 'businessDeleted'].includes(action))
        return manageDeletedText(admin.firestore(), uid, data);
    if (!(0, mediaPricing_1.validMediaId)(avatarId) || !(0, mediaPricing_1.validMediaId)(id) || !['text', 'video'].includes(kind))
        throw denied();
    const db = admin.firestore(), ref = db.collection('avatars').doc(avatarId);
    const scope = kind === 'text' ? (0, avatarCommunity_1.discussionScope)(data) : 'feed';
    const feed = ref.collection('community').doc(scope);
    const target = kind === 'text' ? feed.collection('threads').doc(id) : ref.collection('fanVideos').doc(id);
    const ticket = kind === 'text' ? (0, commentErasure_1.textReport)(feed, id) : ref.collection('commentReports').doc('video-' + id);
    await db.runTransaction(async (tx) => {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m;
        const [avatar, comment, report, receipt] = await tx.getAll(ref, target, ticket, ...(kind === 'text' ? [feed.collection('receipts').doc(id)] : []));
        if (!avatar.exists || avatar.get('deleting'))
            throw denied();
        if (kind === 'text' && (comment.get('authorDeleted') === true || report.get('authorDeleted') === true ||
            await (0, commentErasure_1.commentAuthorRetiring)(tx, receipt)))
            throw denied();
        if (action === 'report') {
            await (0, avatarAccess_1.assertCanParticipate)(tx, avatar, uid);
            if (!comment.exists)
                throw denied();
            const marker = ticket.collection('reporters').doc(uid);
            if ((await tx.get(marker)).exists)
                return;
            let author;
            let name = comment.get('name') || '';
            const circleId = kind === 'text' ? data.circleId : comment.get('circleId');
            let circleTitle = null, postTitle = null;
            if (circleId) {
                const index = kind === 'text' ? data.index : comment.get('index'), revision = kind === 'text' ? data.revision : comment.get('revision');
                const post = await (await Promise.resolve().then(() => __importStar(require('./circles')))).fanPostAccess(tx, avatar, uid, circleId, index, revision);
                postTitle = post.title;
                circleTitle = (_a = (await tx.get(ref.collection('circles').doc(circleId))).get('title')) !== null && _a !== void 0 ? _a : null;
            }
            if (kind === 'video') {
                if (comment.get('state') !== 'approved' || comment.get('owner') !== avatar.get('userId'))
                    throw denied();
                author = comment.get('sender');
            }
            else {
                if ((await tx.get(feed)).get('visible') === false)
                    throw denied();
                author = (_b = receipt.get('uid')) !== null && _b !== void 0 ? _b : await legacyAuthor(tx, avatar, comment, receipt.get('digest'));
                name = (0, commentNames_1.commentName)(author ? (await tx.get(db.doc('users/' + author))).get('displayName') : null);
                if (author && !receipt.get('uid'))
                    tx.set(receipt.ref, { uid: author }, { merge: true });
                if (!author && receipt.get('digest')) {
                    const check = feed.collection('authorChecks').doc(id);
                    if (!(await tx.get(check)).exists)
                        tx.create(check, { comment: comment.get('comment'), parentCommentId: (_c = comment.get('parentCommentId')) !== null && _c !== void 0 ? _c : '', cursor: null });
                }
            }
            tx.create(marker, { uid, at: firestore_1.FieldValue.serverTimestamp() });
            tx.set(ticket, { id, kind, author: author !== null && author !== void 0 ? author : null, circleTitle, postTitle, name,
                excerpt: comment.get(kind === 'text' ? 'comment' : 'title') || '', circleId: kind === 'text' ? (_d = data.circleId) !== null && _d !== void 0 ? _d : null : (_e = comment.get('circleId')) !== null && _e !== void 0 ? _e : null,
                revision: kind === 'text' ? (_f = data.revision) !== null && _f !== void 0 ? _f : null : (_g = comment.get('revision')) !== null && _g !== void 0 ? _g : null,
                index: kind === 'text' ? (_h = data.index) !== null && _h !== void 0 ? _h : null : (_j = comment.get('index')) !== null && _j !== void 0 ? _j : null, status: (_k = report.get('status')) !== null && _k !== void 0 ? _k : 'open', at: firestore_1.FieldValue.serverTimestamp() }, { merge: true });
            return;
        }
        if (avatar.get('userId') !== uid || await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
            throw denied();
        if (!report.exists) {
            if (action === 'delete' && !comment.exists)
                return;
            throw denied();
        }
        const status = report.get('status');
        if (status === 'deleted' && (action !== 'delete' || comment.exists))
            throw denied();
        const archived = feed.collection('heldComments').doc(id);
        if (action === 'block' || action === 'unblock') {
            const author = report.get('author');
            if (!(0, mediaPricing_1.validMediaId)(author))
                throw new https_1.HttpsError('failed-precondition', 'Original account could not be verified.');
            await (0, avatarAccess_1.changeMemberBlock)(tx, avatar, author, action === 'block', uid);
            tx.set((0, avatarAccess_1.memberRef)(avatar, author), { moderated: true, name: report.get('name') || author }, { merge: true });
            return;
        }
        if (action === 'restore' && status === 'held') {
            if (kind === 'text') {
                const held = await tx.get(archived);
                if (!held.exists)
                    throw denied();
                tx.set(target, held.data());
                tx.delete(archived);
                tx.set(feed, { comments: firestore_1.FieldValue.increment(1) }, { merge: true });
            }
            else {
                if (comment.get('state') !== 'held')
                    throw denied();
                if (comment.get('circleId')) {
                    const c = await tx.get(ref.collection('circles').doc(comment.get('circleId')));
                    if (!c.get('active') || c.get('revision') !== comment.get('revision') || ((_m = (_l = c.get('posts')) === null || _l === void 0 ? void 0 : _l[comment.get('index')]) === null || _m === void 0 ? void 0 : _m.version) !== comment.get('version'))
                        throw denied();
                }
                tx.update(target, { state: 'approved', publishedFeed: comment.get('feed'), queue: (0, mediaPricing_1.mediaKey)([uid, 'approved']) });
                tx.set(target.collection('access').doc('state'), { state: 'approved' });
                tx.set(ref.collection('fanFeeds').doc(comment.get('feed')), { sequence: firestore_1.FieldValue.increment(1), count: firestore_1.FieldValue.increment(1) }, { merge: true });
            }
            tx.update(ticket, { status: 'restored' });
            return;
        }
        if (action !== 'hold' && action !== 'delete')
            throw denied();
        if (status === 'held' && action === 'hold')
            return;
        if (kind === 'text' && action === 'delete')
            return deleteText(tx, feed, comment, archived, ticket, receipt);
        if (action === 'delete')
            await removeReporters(tx, ticket);
        if (kind === 'text') {
            if (comment.exists) {
                if (action === 'hold')
                    tx.set(archived, comment.data());
                tx.delete(target);
                tx.set(feed, { comments: firestore_1.FieldValue.increment(-1) }, { merge: true });
            }
        }
        else if (comment.exists)
            await removeFanActivity(tx, ref, comment, action === 'hold');
        if (action === 'delete')
            tx.delete(ticket);
        else
            tx.update(ticket, { status: 'held' });
    });
    return { ok: true };
});
// Older receipts did not carry a UID. A renamed account or duplicate display names
// can still be resolved against the original digest without attributing another user's message to them.
exports.resolveReportedAuthor = (0, firestore_2.onDocumentWritten)({ document: 'avatars/{aid}/community/{scope}/authorChecks/{id}', region: 'us-central1', retry: true }, async (event) => {
    var _a, _b;
    const check = (_a = event.data) === null || _a === void 0 ? void 0 : _a.after;
    if (!(check === null || check === void 0 ? void 0 : check.exists))
        return;
    const { aid, id } = event.params, feed = check.ref.parent.parent;
    const receipt = feed.collection('receipts').doc(id);
    const ticket = (0, commentErasure_1.textReport)(feed, id);
    const proof = await receipt.get();
    if (proof.get('authorDeleted'))
        return;
    const replies = check.get('parentCommentId') ? (await feed.collection('receipts').select().get()).docs.map(r => r.id) : [];
    const accounts = await admin.auth().listUsers(100, (_b = check.get('cursor')) !== null && _b !== void 0 ? _b : undefined);
    const author = accounts.users.find(user => legacyDigestMatches(user.uid, aid, id, check.data(), proof.get('digest'), replies));
    await check.ref.firestore.runTransaction(async (tx) => {
        const [current, report, original] = await tx.getAll(check.ref, ticket, receipt);
        if (!current.exists || current.get('cursor') !== check.get('cursor'))
            return;
        if (!report.exists || !original.exists || original.get('uid') || original.get('authorDeleted')) {
            tx.delete(check.ref);
            return;
        }
        if (author) {
            const person = await tx.get(feed.firestore.doc('users/' + author.uid));
            tx.update(receipt, { uid: author.uid });
            tx.update(ticket, { author: author.uid, name: (0, commentNames_1.commentName)(person.get('displayName')) });
        }
        if (author || !accounts.pageToken)
            tx.delete(check.ref);
        else
            tx.update(check.ref, { cursor: accounts.pageToken });
    });
});
//# sourceMappingURL=avatarModeration.js.map