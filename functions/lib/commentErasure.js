"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.commentAuthorRetiring = commentAuthorRetiring;
exports.textReport = textReport;
exports.retireComment = retireComment;
exports.retireAvatarComments = retireAvatarComments;
const firestore_1 = require("firebase-admin/firestore");
const mediaPricing_1 = require("./mediaPricing");
// A large erasure can span several transactions. Close the interaction
// window as soon as the account job or the exact avatar lock exists.
async function commentAuthorRetiring(tx, proof) {
    if (proof.get('authorDeleted') === true)
        return true;
    const uid = proof.get('uid'), author = proof.get('authorAvatarId');
    if (!(0, mediaPricing_1.validMediaId)(uid))
        return false;
    const db = proof.ref.firestore;
    const [job, avatar] = await tx.getAll(db.collection('accountErasures').doc(uid), ...((0, mediaPricing_1.validMediaId)(author) ? [db.collection('avatars').doc(author)] : []), { fieldMask: ['userId', 'deleting'] });
    return job.exists || !!avatar && (avatar.get('userId') !== uid || avatar.get('deleting') === true);
}
function textReport(feed, id) {
    const prefix = feed.id === 'feed' ? '' : feed.id + '-';
    return feed.parent.parent.collection('commentReports').doc(prefix + 'text-' + id);
}
// Keep the text, thread links, moderation state and idempotency proof. The
// private author reference and all previous public name hints must go together.
function retireComment(tx, uid, proof, row, ticket, replyTo) {
    const avatar = proof.ref.parent.parent.parent.parent;
    if (row.exists) {
        tx.update(row.ref, { authorDeleted: true, displayName: firestore_1.FieldValue.delete(),
            profileName: firestore_1.FieldValue.delete(), replyToName: firestore_1.FieldValue.delete() });
    }
    if (ticket.exists)
        tx.update(ticket.ref, { authorDeleted: true, author: null, name: firestore_1.FieldValue.delete() });
    tx.set(proof.ref, { authorDeleted: true, authorKey: (0, mediaPricing_1.mediaKey)(['account', avatar.id, uid]),
        ...(proof.get('digest') && { digest: proof.get('digest') }), ...((0, mediaPricing_1.validMediaId)(replyTo) && { replyTo }) });
    tx.delete(proof.ref.parent.parent.collection('authorChecks').doc(proof.id));
}
// The deletion lock has already stopped new submissions by this avatar.
// Query only private receipts, never infer an author from the destination,
// the display name or the account's current number of avatars.
async function retireAvatarComments(db, uid, avatarId) {
    const query = db.collectionGroup('receipts').where('authorAvatarId', '==', avatarId)
        .orderBy(firestore_1.FieldPath.documentId()).limit(40);
    let after;
    for (;;) {
        const cursor = after;
        const page = await db.runTransaction(async (tx) => {
            var _a;
            const batch = await tx.get(cursor ? query.startAfter(cursor) : query);
            const proofs = batch.docs.filter(p => p.get('uid') === uid &&
                /^avatars\/[^/]+\/community\/(feed|post-[a-f0-9]{64})\/receipts\/[a-zA-Z0-9]{20}$/.test(p.ref.path));
            if (proofs.length) {
                const rows = await tx.getAll(...proofs.flatMap(p => {
                    const feed = p.ref.parent.parent;
                    return [feed.collection('threads').doc(p.id), feed.collection('heldComments').doc(p.id),
                        textReport(feed, p.id)];
                }), { fieldMask: ['parentCommentId', 'status'] });
                for (const [i, proof] of proofs.entries()) {
                    const row = rows[i * 3].exists ? rows[i * 3] : rows[i * 3 + 1];
                    retireComment(tx, uid, proof, row, rows[i * 3 + 2], (_a = proof.get('replyTo')) !== null && _a !== void 0 ? _a : row.get('parentCommentId'));
                }
            }
            return batch.size === 40 ? batch.docs[39].ref.path : undefined;
        });
        if (!page)
            return;
        after = page;
    }
}
//# sourceMappingURL=commentErasure.js.map