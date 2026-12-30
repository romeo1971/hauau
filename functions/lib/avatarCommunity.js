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
exports.avatarCommunity = exports.getEmbedComments = void 0;
exports.discussionScope = discussionScope;
exports.changeCommunity = changeCommunity;
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const avatarAccess_1 = require("./avatarAccess");
const mediaPricing_1 = require("./mediaPricing");
const commentNames_1 = require("./commentNames");
const commentNameHistory_1 = require("./commentNameHistory");
const commentErasure_1 = require("./commentErasure");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const avatarPublication_1 = require("./avatarPublication");
function commentKey(value) {
    return typeof value === 'string' && /^[A-Za-z0-9]{20}$/.test(value);
}
function discussionScope(input) {
    if (input.circleId === undefined)
        return 'feed';
    if (!(0, mediaPricing_1.validMediaId)(input.circleId) || !(0, mediaPricing_1.validMediaId)(input.revision) || !Number.isInteger(input.index))
        throw new https_1.HttpsError('invalid-argument', 'Invalid post.');
    return 'post-' + (0, mediaPricing_1.mediaKey)([input.circleId, input.revision, String(input.index)]);
}
async function changeCommunity(db, uid, input) {
    const { avatarId, action, rootId } = input;
    if (!(0, mediaPricing_1.validMediaId)(avatarId) || (rootId !== undefined && !commentKey(rootId))) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid feed target.');
    }
    const avatar = db.collection('avatars').doc(avatarId);
    const feed = avatar.collection('community').doc(discussionScope(input));
    const threads = feed.collection('threads');
    const root = rootId ? threads.doc(rootId) : undefined;
    return db.runTransaction(async (tx) => {
        var _a, _b, _c;
        const profile = await tx.get(avatar);
        if (!profile.exists || profile.get('deleting'))
            throw new https_1.HttpsError('not-found', 'Avatar unavailable.');
        if (action === 'settings') {
            if (profile.get('userId') !== uid || await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid)) {
                throw new https_1.HttpsError('permission-denied', 'Owner required.');
            }
            if ((input.setting !== 'visible' && input.setting !== 'compose') || typeof input.value !== 'boolean') {
                throw new https_1.HttpsError('invalid-argument', 'Invalid setting.');
            }
            tx.set(feed, { [input.setting]: input.value }, { merge: true });
            return;
        }
        await (0, avatarAccess_1.assertCanParticipate)(tx, profile, uid);
        if (input.circleId)
            await (await Promise.resolve().then(() => __importStar(require('./circles')))).fanPostAccess(tx, profile, uid, input.circleId, input.index, input.revision);
        const settings = await tx.get(feed);
        if (action === 'commentAuthors') {
            if (settings.get('visible') === false || settings.get('compose') === false)
                throw new https_1.HttpsError('permission-denied', 'Comments are closed.');
            let query = db.collection('avatars').where('userId', '==', uid).orderBy(firestore_1.FieldPath.documentId())
                .select('deleting', 'nickname', 'firstName', 'lastName', 'slug').limit(41);
            if (input.after !== undefined) {
                if (!(0, mediaPricing_1.validMediaId)(input.after))
                    throw new https_1.HttpsError('invalid-argument', 'Invalid page.');
                query = query.startAfter(input.after);
            }
            const page = await tx.get(query);
            const items = page.docs.slice(0, 40).filter(row => !row.get('deleting')).map(row => {
                const name = row.get('nickname') || [row.get('firstName'), row.get('lastName')].filter(Boolean).join(' ');
                return { id: row.id, name: [name, row.get('slug')].filter(Boolean).join(' · ') || row.id };
            });
            return { items, next: page.size > 40 ? page.docs[39].id : null };
        }
        if (action === 'visibleNames' || action === 'resolveNames') {
            if (settings.get('visible') === false)
                throw new https_1.HttpsError('permission-denied', 'Comments are hidden.');
            const { ids, candidates = [] } = input;
            if (!Array.isArray(ids) || !ids.length || ids.length > 120 || !ids.every(commentKey) ||
                !Array.isArray(candidates) || candidates.length > 120 || !candidates.every(commentKey)) {
                throw new https_1.HttpsError('invalid-argument', 'Invalid comments.');
            }
            return { names: await (0, commentNames_1.resolveCommentNames)(tx, feed, [...new Set(ids)], uid, candidates) };
        }
        if (action === 'list' && input.circleId) {
            if (settings.get('visible') === false)
                throw new https_1.HttpsError('permission-denied', 'Comments hidden.');
            let q = threads.orderBy('createdAt', 'desc');
            if (input.after) {
                if (!commentKey(input.after))
                    throw new https_1.HttpsError('invalid-argument', 'Invalid page.');
                const cursor = await tx.get(threads.doc(input.after));
                if (!cursor.exists)
                    throw new https_1.HttpsError('failed-precondition', 'Reload the comments.');
                q = q.startAfter(cursor);
            }
            const page = await tx.get(q.limit(31));
            const rows = page.docs.slice(0, 30);
            return { items: rows.map(d => {
                    var _a, _b;
                    return ({
                        id: d.id,
                        parentCommentId: (_a = d.get('parentCommentId')) !== null && _a !== void 0 ? _a : null,
                        text: d.get('comment'),
                        ...(d.get('authorDeleted') === true && { authorDeleted: true,
                            displayName: (0, commentNames_1.commentName)(d.get('displayName')), adminNote: (_b = d.get('adminNote')) !== null && _b !== void 0 ? _b : null }),
                    });
                }), next: page.size > 30 ? page.docs[29].id : null };
        }
        if ((root || action === 'comment') && settings.get('visible') === false) {
            throw new https_1.HttpsError('permission-denied', 'Comments are hidden.');
        }
        const target = root !== null && root !== void 0 ? root : feed;
        if (action === 'heart' && typeof input.liked === 'boolean') {
            const heart = feed.collection('viewers').doc(uid).collection('hearts').doc(rootId !== null && rootId !== void 0 ? rootId : 'entry');
            const [marker, comment] = await tx.getAll(heart, ...(root ? [root] : []));
            if (root && !comment.exists)
                throw new https_1.HttpsError('not-found', 'Comment unavailable.');
            if (marker.exists === input.liked)
                return;
            if (input.liked)
                tx.create(heart, { liked: true, uid });
            else
                tx.delete(heart);
            tx.set(target, { hearts: firestore_1.FieldValue.increment(input.liked ? 1 : -1) }, { merge: true });
            return;
        }
        if (action !== 'comment' || !commentKey(input.requestId) ||
            typeof input.text !== 'string' || (!root && !input.text.trim()) || input.text.trim().length > 1200 ||
            (input.replyTo !== undefined && (!root || !commentKey(input.replyTo)))) {
            throw new https_1.HttpsError('invalid-argument', 'Invalid comment.');
        }
        if (settings.get('compose') === false)
            throw new https_1.HttpsError('permission-denied', 'Comments are closed.');
        const text = input.text.trim();
        const ref = threads.doc(input.requestId);
        // Keep login IDs out of public documents. The receipt also binds retries to their original content.
        const request = [uid, avatarId, input.requestId, text, rootId !== null && rootId !== void 0 ? rootId : '', (_a = input.replyTo) !== null && _a !== void 0 ? _a : ''];
        if (input.authorAvatarId !== undefined && !(0, mediaPricing_1.validMediaId)(input.authorAvatarId))
            throw new https_1.HttpsError('invalid-argument', 'Invalid author avatar.');
        const receipt = (0, mediaPricing_1.mediaKey)(input.authorAvatarId ? [...request, input.authorAvatarId] : request);
        const privateReceipt = feed.collection('receipts').doc(input.requestId);
        const parent = input.replyTo ? threads.doc(input.replyTo) : root;
        const [previous, rootRow, nested] = await tx.getAll(privateReceipt, ...(root ? [root] : []), ...(parent && parent.id !== (root === null || root === void 0 ? void 0 : root.id) ? [parent] : []));
        if (root && !rootRow.exists)
            throw new https_1.HttpsError('not-found', 'Comment unavailable.');
        if (previous.exists) {
            if (previous.get('digest') === receipt)
                return;
            throw new https_1.HttpsError('already-exists', 'Comment ID already used.');
        }
        if (root && (rootRow.get('parentCommentId') || (nested && (!nested.exists || nested.get('parentCommentId') !== root.id)))) {
            throw new https_1.HttpsError('not-found', 'Reply target unavailable.');
        }
        // The address of a reply is the selected comment, not necessarily the
        // thread starter. Existing replies by active members remain addressable.
        if (parent) {
            const target = nested !== null && nested !== void 0 ? nested : rootRow;
            if (target.get('authorDeleted') === true ||
                await (0, commentErasure_1.commentAuthorRetiring)(tx, await tx.get(feed.collection('receipts').doc(parent.id))))
                throw new https_1.HttpsError('failed-precondition', 'Reply target unavailable.');
        }
        let authorAvatarId = input.authorAvatarId;
        if (authorAvatarId) {
            const source = await tx.get(db.collection('avatars').doc(authorAvatarId));
            if (source.get('userId') !== uid || source.get('deleting'))
                throw new https_1.HttpsError('permission-denied', 'Author avatar unavailable.');
        }
        else {
            // Old clients cannot silently pick one of several avatars or bypass
            // attribution. Members without an avatar may still post as themselves.
            const owned = await tx.get(db.collection('avatars').where('userId', '==', uid).select('deleting').limit(2));
            if (owned.size > 1 || ((_b = owned.docs[0]) === null || _b === void 0 ? void 0 : _b.get('deleting')))
                throw new https_1.HttpsError('failed-precondition', 'Select an author avatar.');
            authorAvatarId = (_c = owned.docs[0]) === null || _c === void 0 ? void 0 : _c.id;
        }
        const [author] = await tx.getAll(db.collection('users').doc(uid), { fieldMask: ['displayName'] });
        tx.create(privateReceipt, { digest: receipt, uid, ...(0, commentNameHistory_1.postingName)(author), ...(authorAvatarId && { authorAvatarId }),
            ...(parent && { replyTo: parent.id }) });
        tx.create(ref, { comment: text, createdAt: firestore_1.FieldValue.serverTimestamp(),
            ...(root && { parentCommentId: root.id }) });
        tx.set(feed, { comments: firestore_1.FieldValue.increment(1) }, { merge: true });
        return;
    });
}
// A public frame may read only the visible discussion of its one Premium
// avatar. Keep raw threads, identity receipts, admin notes and all write
// commands behind the existing signed-in rules, even for an owner session.
exports.getEmbedComments = (0, https_1.onCall)({ region: 'us-central1' }, async ({ auth, data }) => {
    if (!(0, mediaPricing_1.validMediaId)(data === null || data === void 0 ? void 0 : data.avatarId) || (data.after !== undefined && !commentKey(data.after)) ||
        Object.keys(data).some(k => k !== 'avatarId' && k !== 'after')) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid discussion page.');
    }
    const db = admin.firestore();
    const avatar = db.collection('avatars').doc(data.avatarId);
    const feed = avatar.collection('community').doc('feed');
    const threads = feed.collection('threads');
    const denied = () => new https_1.HttpsError('permission-denied', 'Discussion unavailable.');
    return db.runTransaction(async (tx) => {
        const [profile, settings] = await tx.getAll(avatar, feed, { fieldMask: ['userId', 'isPublic', 'deleting', 'visible'] });
        if (settings.get('visible') === false)
            throw denied();
        const owner = profile.get('userId');
        const [deadline, active] = await Promise.all([
            (0, avatarPublication_1.privateChatDeadline)(profile, tx), (0, stripeAccountOwner_1.activeAccountOwners)(db, [owner], tx),
            (auth === null || auth === void 0 ? void 0 : auth.uid) ? (0, avatarAccess_1.assertCanParticipate)(tx, profile, auth.uid) : null,
        ]);
        if (deadline <= Date.now() || !active.has(owner))
            throw denied();
        let query = threads.orderBy('createdAt');
        if (data.after) {
            const cursor = await tx.get(threads.doc(data.after));
            if (!cursor.exists)
                throw new https_1.HttpsError('failed-precondition', 'Reload the comments.');
            query = query.startAfter(cursor);
        }
        const page = await tx.get(query.limit(31).select('comment', 'parentCommentId', 'createdAt', 'hearts', 'authorDeleted', 'displayName'));
        const rows = page.docs.slice(0, 30);
        const names = await (0, commentNames_1.resolveCommentNames)(tx, feed, rows.map(row => row.id), '', [], new Map(rows.map(row => [row.id, row])));
        if (deadline <= Date.now())
            throw denied();
        const items = rows.map(row => {
            const name = names[row.id];
            const stamp = row.get('createdAt');
            const parent = row.get('parentCommentId');
            return {
                id: row.id, comment: typeof row.get('comment') === 'string' ? row.get('comment') : '',
                parentCommentId: commentKey(parent) ? parent : null, displayName: name.displayName,
                ...(name.authorDeleted && { authorDeleted: true }),
                ...(name.replyToDeleted && { replyToDeleted: true }),
                ...(commentKey(name.replyToId) && { replyToId: name.replyToId }),
                ...(name.replyToName !== undefined && { replyToName: name.replyToName }),
                hearts: Number.isSafeInteger(row.get('hearts')) ? row.get('hearts') : 0,
                createdAt: stamp instanceof admin.firestore.Timestamp ? stamp.toMillis() : Number.isSafeInteger(stamp) ? stamp : null,
            };
        });
        return { items, next: page.size > 30 ? rows[29].id : null };
    }, { readOnly: true });
});
exports.avatarCommunity = (0, https_1.onCall)({ region: 'us-central1' }, async ({ auth, data }) => {
    var _a, _b;
    if (!auth || ((_a = auth.token.firebase) === null || _a === void 0 ? void 0 : _a.sign_in_provider) === 'anonymous')
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    return (_b = await changeCommunity(admin.firestore(), auth.uid, data !== null && data !== void 0 ? data : {})) !== null && _b !== void 0 ? _b : { ok: true };
});
//# sourceMappingURL=avatarCommunity.js.map