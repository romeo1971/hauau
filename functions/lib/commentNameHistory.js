"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.pruneCommentNames = exports.onDeletedAuthorHeldTextRemoved = exports.onDeletedAuthorTextRemoved = exports.trackCommentNames = exports.deletedAccountKey = exports.historyKey = void 0;
exports.postingName = postingName;
exports.closedHistory = closedHistory;
exports.hasRetainedComment = hasRetainedComment;
exports.recordNameChange = recordNameChange;
exports.readCommentHistory = readCommentHistory;
const firestore_1 = require("firebase-admin/firestore");
const firestore_2 = require("firebase-functions/v2/firestore");
const commentNames_1 = require("./commentNames");
const mediaPricing_1 = require("./mediaPricing");
const openEnd = firestore_1.Timestamp.fromMillis(253402300799999);
const receiptPath = /^avatars\/[^/]+\/community\/(feed|post-[a-f0-9]{64})\/receipts\/[a-zA-Z0-9]{20}$/;
const timeId = (time) => time.seconds + '-' + time.nanoseconds;
const historyKey = (profile) => (0, mediaPricing_1.mediaKey)(['comment-names', profile.id, timeId(profile.createTime)]);
exports.historyKey = historyKey;
const changes = (db, key) => db.collection('commentNameHistory').doc(key).collection('changes');
function postingName(profile) {
    if (!profile.createTime)
        return {};
    return { nameAtPost: (0, commentNames_1.commentName)(profile.get('displayName')), historyKey: (0, exports.historyKey)(profile),
        historySince: firestore_1.FieldValue.serverTimestamp(), historyThrough: openEnd };
}
// These fields only live on the private proof, never the public row or ticket.
function closedHistory(proof, profile, end) {
    // Older UID-bound comments predate name tracking. Use the actual receipt
    // time for those only. Never infer ownership from a name or a digest.
    const key = proof.get('historyKey');
    const since = key == null ? proof.createTime : proof.get('historySince');
    if (!profile.createTime || proof.get('uid') !== profile.id || (key != null && key !== (0, exports.historyKey)(profile)) ||
        !since || since.valueOf() < profile.createTime.valueOf() || since.valueOf() > end.valueOf())
        return {};
    return { historyKey: (0, exports.historyKey)(profile), historySince: since, historyThrough: end,
        nameAtPost: (0, commentNames_1.commentName)(proof.get('nameAtPost')),
        accountRef: (0, exports.deletedAccountKey)(profile.id) };
}
const deletedAccountKey = (uid) => (0, mediaPricing_1.mediaKey)(['deleted-account', uid]);
exports.deletedAccountKey = deletedAccountKey;
// The generation key binds a receipt to this profile, including when its
// author avatar was retired before the account. Both kinds of row count.
async function hasRetainedComment(tx, db, accountRef, contact) {
    const proofs = db.collectionGroup('receipts').where('accountRef', '==', accountRef)
        .select('historyKey', 'authorDeleted').limit(8);
    let page = await tx.get(proofs);
    while (!page.empty) {
        for (const proof of page.docs) {
            if (!receiptPath.test(proof.ref.path) || proof.get('authorDeleted') !== true)
                continue;
            const key = proof.get('historyKey');
            if (key ? key !== contact.historyKey :
                contact.authSinceMs == null || proof.createTime.toMillis() < contact.authSinceMs)
                continue;
            const feed = proof.ref.parent.parent;
            const rows = await tx.getAll(feed.collection('threads').doc(proof.id), feed.collection('heldComments').doc(proof.id), { fieldMask: ['authorDeleted'] });
            if (rows.some(row => row.get('authorDeleted') === true))
                return true;
        }
        if (page.size < 8)
            break;
        page = await tx.get(proofs.startAfter(page.docs[page.size - 1]));
    }
    return false;
}
async function pruneContact(before) {
    const db = before.ref.firestore, id = before.get('accountRef');
    await db.runTransaction(async (tx) => {
        var _a;
        const row = await tx.get(db.collection('deletedUserAccounts').doc(id));
        const contact = row.get('commentContact');
        if (!contact || await hasRetainedComment(tx, db, id, contact))
            return;
        if ((_a = row.get('links')) === null || _a === void 0 ? void 0 : _a.length)
            tx.update(row.ref, { commentContact: firestore_1.FieldValue.delete() });
        else
            tx.delete(row.ref);
    });
}
// Use the same interval for recording a change and removing it after moderation.
function coveringProof(db, key, at) {
    return db.collectionGroup('receipts').where('historyKey', '==', key)
        .where('historyThrough', '>=', at).where('historySince', '<=', at)
        .orderBy('historyThrough').orderBy('historySince').limit(1);
}
// Store each confirmed transition once, even for an author with many comments.
// Firestore delivers changes out of order. Never substitute the live profile.
async function recordNameChange(before, after) {
    if (!after.createTime || !after.updateTime || !before.exists)
        return;
    const name = (0, commentNames_1.commentName)(after.get('displayName'));
    if (!name || name === (0, commentNames_1.commentName)(before.get('displayName')))
        return;
    const db = after.ref.firestore, key = (0, exports.historyKey)(after), at = after.updateTime;
    await db.runTransaction(async (tx) => {
        const [proof] = (await tx.get(coveringProof(db, key, at))).docs;
        if (!proof || !receiptPath.test(proof.ref.path))
            return;
        tx.set(changes(db, key).doc(timeId(at)), { at, name });
    });
}
exports.trackCommentNames = (0, firestore_2.onDocumentWritten)({ document: 'users/{uid}', region: 'us-central1', retry: true }, async (event) => {
    if (event.data)
        await recordNameChange(event.data.before, event.data.after);
});
// A name can be shared by several comments. Skip whole covered intervals,
// deleting only gaps left by the removed proof, including after the last reply.
async function pruneNames(before, after) {
    const db = before.ref.firestore, key = before.get('historyKey');
    const end = before.get('historyThrough');
    const events = changes(db, key).where('at', '<=', end).orderBy('at');
    const proofs = db.collectionGroup('receipts').where('historyKey', '==', key);
    let cursor = after.get('historyKey') === key ? after.get('historyThrough') : undefined;
    while (!cursor || cursor.valueOf() < end.valueOf()) {
        const pending = cursor ? events.startAfter(cursor) : events.startAt(before.get('historySince'));
        const through = await db.runTransaction(async (tx) => {
            const [event] = (await tx.get(pending.limit(1))).docs;
            if (!event)
                return;
            const at = event.get('at');
            const [cover] = (await tx.get(coveringProof(db, key, at))).docs;
            if (cover)
                return cover.get('historyThrough');
            const [next] = (await tx.get(proofs.where('historySince', '>', at).orderBy('historySince').limit(1))).docs;
            const gap = next ? pending.endBefore(next.get('historySince')) : pending;
            const page = await tx.get(gap.limit(200));
            for (const row of page.docs)
                tx.delete(row.ref);
            return page.docs[page.size - 1].get('at');
        });
        if (!through)
            return;
        cursor = through;
    }
}
// Normally moderation clears the proof atomically. Also cover a direct
// text deletion. Moving a row into or out of moderation retains its proof.
function onTextDeleted(collection) {
    return (0, firestore_2.onDocumentDeleted)({
        document: 'avatars/{avatar}/community/{scope}/' + collection + '/{id}', region: 'us-central1', retry: true,
    }, async (event) => {
        const row = event.data;
        if ((row === null || row === void 0 ? void 0 : row.get('authorDeleted')) !== true)
            return;
        const feed = row.ref.parent.parent;
        await feed.firestore.runTransaction(async (tx) => {
            const proof = await tx.get(feed.collection('receipts').doc(row.id));
            if (!proof.get('accountRef') || !receiptPath.test(proof.ref.path))
                return;
            const rows = await tx.getAll(feed.collection('threads').doc(row.id), feed.collection('heldComments').doc(row.id), { fieldMask: ['authorDeleted'] });
            if (rows.some(current => current.exists))
                return;
            const digest = proof.get('digest');
            tx.set(proof.ref, digest ? { digest } : { deleted: true });
        });
    });
}
exports.onDeletedAuthorTextRemoved = onTextDeleted('threads');
exports.onDeletedAuthorHeldTextRemoved = onTextDeleted('heldComments');
exports.pruneCommentNames = (0, firestore_2.onDocumentWritten)({
    document: 'avatars/{avatar}/community/{scope}/receipts/{id}', region: 'us-central1', retry: true,
}, async (event) => {
    const change = event.data;
    if (!change)
        return;
    if (change.before.get('accountRef') && change.before.get('accountRef') !== change.after.get('accountRef'))
        await pruneContact(change.before);
    if (change.before.get('historyKey'))
        await pruneNames(change.before, change.after);
});
async function readCommentHistory(tx, proof, cursor) {
    const key = proof.get('historyKey');
    if (!proof.get('authorDeleted') || !proof.get('accountRef'))
        return { items: [] };
    if (!key)
        return { reference: proof.get('accountRef'), items: [] };
    const since = proof.get('historySince'), end = proof.get('historyThrough');
    const events = changes(proof.ref.firestore, key);
    let query = events.where('at', '>=', since).where('at', '<=', end).orderBy('at');
    if (cursor != null) {
        if (typeof cursor !== 'string' || !/^\d{1,12}-\d{1,9}$/.test(cursor))
            return { items: [] };
        const last = await tx.get(events.doc(cursor));
        if (!last.exists)
            return { items: [] };
        query = query.startAfter(last);
    }
    const page = await tx.get(query.limit(51));
    return { nameAtPost: (0, commentNames_1.commentName)(proof.get('nameAtPost')), atMs: since.toMillis(),
        reference: proof.get('accountRef'), next: page.size > 50 ? page.docs[49].id : null,
        items: page.docs.slice(0, 50).map(row => ({ name: (0, commentNames_1.commentName)(row.get('name')), atMs: row.get('at').toMillis() })) };
}
//# sourceMappingURL=commentNameHistory.js.map