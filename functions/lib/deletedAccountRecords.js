"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.pendingContact = void 0;
exports.deletionContact = deletionContact;
exports.retainDeletedAccountRecords = retainDeletedAccountRecords;
exports.recordAccess = recordAccess;
exports.readDisputeContacts = readDisputeContacts;
exports.expireDeletedAccountRecords = expireDeletedAccountRecords;
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const commentNameHistory_1 = require("./commentNameHistory");
const commentNames_1 = require("./commentNames");
const deletedAccountBusiness_1 = require("./deletedAccountBusiness");
const mediaPricing_1 = require("./mediaPricing");
const accounts = (db) => db.collection('deletedUserAccounts');
const access = (db) => db.collection('deletedUserAccountAccess');
// Stage only the fields needed after profile removal. Keep them out of the
// job events. Never take the email from a client-editable profile or request.
const pendingContact = (job) => job.collection('private').doc('commentContact');
exports.pendingContact = pendingContact;
async function deletionContact(tx, db, uid, auth) {
    var _a, _b, _c;
    const [profile] = await tx.getAll(db.collection('users').doc(uid), { fieldMask: ['firstName', 'lastName', 'displayName'] });
    const authSinceMs = Date.parse((_b = (_a = auth.metadata) === null || _a === void 0 ? void 0 : _a.creationTime) !== null && _b !== void 0 ? _b : '');
    const sameProfile = profile.createTime && (!Number.isFinite(authSinceMs) || profile.createTime.toMillis() >= authSinceMs);
    const name = (sameProfile && ([profile.get('firstName'), profile.get('lastName')].map(commentNames_1.commentName).filter(Boolean).join(' ')
        || (0, commentNames_1.commentName)(profile.get('displayName')))) || (0, commentNames_1.commentName)(auth.displayName);
    const email = (_c = auth.email) === null || _c === void 0 ? void 0 : _c.trim();
    if ((!name && !email) || (!sameProfile && !Number.isFinite(authSinceMs)))
        return;
    const contact = { ...(sameProfile && { historyKey: (0, commentNameHistory_1.historyKey)(profile) }),
        ...(Number.isFinite(authSinceMs) && { authSinceMs }), ...(name && { name }), ...(email && { email }) };
    const receipts = db.collectionGroup('receipts');
    // Also cover older UID-bound receipts and already retired author avatars.
    if ((await tx.get(receipts.where('uid', '==', uid).select().limit(1))).empty &&
        !await (0, commentNameHistory_1.hasRetainedComment)(tx, db, (0, commentNameHistory_1.deletedAccountKey)(uid), contact))
        return;
    return contact;
}
// Finalize in the same transaction that marks the job done. A pending
// contact survives retries, but never a completed job without a comment.
async function retainDeletedAccountRecords(tx, db, uid) {
    const id = (0, commentNameHistory_1.deletedAccountKey)(uid);
    const pending = await tx.get((0, exports.pendingContact)(db.collection('accountErasures').doc(uid)));
    const contact = pending.data();
    const keep = contact && await (0, commentNameHistory_1.hasRetainedComment)(tx, db, id, contact);
    const links = await (0, deletedAccountBusiness_1.readDeletedAccountBusiness)(db.collection('users').doc(uid), Date.now(), false);
    if (pending.exists)
        tx.delete(pending.ref);
    if (!links.length && !keep)
        return;
    tx.set(accounts(db).doc(id), {
        uid, deletedAt: firestore_1.FieldValue.serverTimestamp(),
        ...(keep && { commentContact: contact }),
        ...(links.length && {
            links: links.map(({ role, reference, transactionAtMs, expiresAtMs }) => ({ role, reference, transactionAtMs, expiresAtMs })),
            expiresAtMs: Math.min(...links.map(link => link.expiresAtMs)),
        }),
    });
}
// Only access logs have this lifetime. Comment history follows the comment.
const accessLogPeriodMs = 90 * 86400000;
function recordAccess(tx, db, operator, accountRef, action, until = Number.POSITIVE_INFINITY, caseId) {
    tx.create(access(db).doc(), { operator, accountRef, action, ...(caseId && { caseId }),
        at: firestore_1.FieldValue.serverTimestamp(), expiresAtMs: Math.min(until, Date.now() + accessLogPeriodMs) });
}
// Caller has checked the live platform role in this transaction. Accept an
// exact account identifier or the opaque reference shown in moderation only.
async function readDisputeContacts(tx, db, operator, data) {
    var _a;
    const id = data.account, caseId = data.caseId;
    if (!(0, mediaPricing_1.validMediaId)(id) || id.length > 128 || id === 'global' ||
        typeof caseId !== 'string' || !/^[\p{L}\p{N}._/-]{1,64}$/u.test(caseId))
        throw new https_1.HttpsError('invalid-argument', 'Account and dispute reference required.');
    const byUid = accounts(db).doc((0, commentNameHistory_1.deletedAccountKey)(id));
    const isReference = /^[a-f0-9]{64}$/.test(id);
    // A custom UID can itself look like an opaque reference. Fail closed if
    // both identify an account instead of returning another person's contact.
    const [direct, alternate] = await tx.getAll(byUid, ...(isReference ? [accounts(db).doc(id)] : []));
    if (direct.exists && (alternate === null || alternate === void 0 ? void 0 : alternate.exists))
        return { items: [] };
    const row = (alternate === null || alternate === void 0 ? void 0 : alternate.exists) ? alternate : direct;
    const ref = row.ref;
    const uid = row.get('uid');
    const now = Date.now();
    if (!(0, mediaPricing_1.validMediaId)(uid) || (0, commentNameHistory_1.deletedAccountKey)(uid) !== ref.id ||
        (await tx.get(db.collection('accountErasures').doc(uid))).get('phase') !== 'done')
        return { items: [] };
    // Do not wait for an asynchronous cleanup trigger to revoke access.
    const contact = row.get('commentContact');
    const commentContact = contact && await (0, commentNameHistory_1.hasRetainedComment)(tx, db, ref.id, contact)
        ? { ...(contact.name && { name: contact.name }), ...(contact.email && { email: contact.email }) } : undefined;
    const links = ((_a = row.get('links')) !== null && _a !== void 0 ? _a : []).filter((link) => link.expiresAtMs > now);
    const records = links.length ? await (0, deletedAccountBusiness_1.resolveDeletedAccountBusiness)(db.collection('users').doc(uid), links.map(link => link.reference), now) : [];
    const items = records.filter(r => r.expiresAtMs > Date.now() && links.some(link => link.reference === r.reference &&
        link.transactionAtMs === r.transactionAtMs && link.expiresAtMs === r.expiresAtMs && link.role === r.role));
    if (!items.length && !commentContact)
        return { items: [] };
    recordAccess(tx, db, operator, ref.id, 'dispute', Math.min(...items.map(item => item.expiresAtMs)), caseId);
    return { uid, deletedAtMs: row.get('deletedAt').toMillis(), items, ...(commentContact && { commentContact }) };
}
async function expireDeletedAccountRecords(db, now) {
    var _a;
    for (const collection of [accounts(db), access(db)]) {
        const due = collection.where('expiresAtMs', '<=', now).limit(200);
        for (;;) {
            const page = await due.get();
            if (page.empty)
                break;
            const batch = db.batch();
            for (const row of page.docs) {
                const keep = ((_a = row.get('links')) !== null && _a !== void 0 ? _a : []).filter((link) => link.expiresAtMs > now);
                const guard = { lastUpdateTime: row.updateTime };
                if (!keep.length && row.get('commentContact')) {
                    batch.update(row.ref, { links: firestore_1.FieldValue.delete(), expiresAtMs: firestore_1.FieldValue.delete() }, guard);
                }
                else if (!keep.length)
                    batch.delete(row.ref, guard);
                else
                    batch.update(row.ref, { links: keep, expiresAtMs: Math.min(...keep.map(link => link.expiresAtMs)) }, guard);
            }
            await batch.commit();
            if (page.size < 200)
                break;
        }
    }
}
//# sourceMappingURL=deletedAccountRecords.js.map