"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.commentName = commentName;
exports.originalTarget = originalTarget;
exports.resolveCommentNames = resolveCommentNames;
const mediaPricing_1 = require("./mediaPricing");
function commentName(value) {
    return typeof value === 'string' ? Array.from(value.trim()).slice(0, 80).join('') : '';
}
// Historical receipts bound a reply's target only in the digest. A candidate
// ID can help verify that digest, never select an unverified profile.
function originalTarget(uid, avatar, row, digest, candidates) {
    const parent = row.get('parentCommentId') || '';
    return (parent ? ['', parent, ...candidates] : ['']).find(target => (0, mediaPricing_1.mediaKey)([uid, avatar, row.id, row.get('comment'), parent, target]) === digest);
}
// Only called after checking discussion access. IDs from the client identify
// comments in this discussion, never accounts. Read each distinct profile once.
async function resolveCommentNames(tx, feed, ids, viewer, candidates = [], page) {
    var _a, _b, _c;
    const threads = feed.collection('threads');
    const receipts = feed.collection('receipts');
    const read = async (keys) => {
        if (!keys.length)
            return [];
        const docs = await tx.getAll(...keys.flatMap(id => (page === null || page === void 0 ? void 0 : page.has(id))
            ? [receipts.doc(id)] : [threads.doc(id), receipts.doc(id)]), { fieldMask: ['uid', 'erasingUid', 'digest', 'replyTo', 'comment', 'parentCommentId', 'authorDeleted', 'displayName'] });
        let pos = 0;
        return keys.map(id => { var _a; return ({ id, row: (_a = page === null || page === void 0 ? void 0 : page.get(id)) !== null && _a !== void 0 ? _a : docs[pos++], proof: docs[pos++] }); });
    };
    const avatar = feed.parent.parent.id;
    const authors = new Map();
    const deleted = new Map();
    const targets = new Map();
    const visible = await read(ids);
    const hints = [...new Set([...ids, ...candidates])];
    function identify({ id, row, proof }) {
        if (!row.exists)
            return;
        if (row.get('authorDeleted') === true) {
            deleted.set(id, commentName(row.get('displayName')));
            if ((0, mediaPricing_1.validMediaId)(proof.get('replyTo')))
                targets.set(id, proof.get('replyTo'));
            return;
        }
        if (!proof.exists || proof.get('erasingUid'))
            return;
        const known = proof.get('uid');
        if (!viewer && !(0, mediaPricing_1.validMediaId)(known))
            return;
        const parent = row.get('parentCommentId');
        const storedTarget = proof.get('replyTo');
        let target;
        if ((0, mediaPricing_1.validMediaId)(known) && (0, mediaPricing_1.validMediaId)(storedTarget)) {
            target = storedTarget;
        }
        else if (parent || !(0, mediaPricing_1.validMediaId)(known)) {
            // For a receipt without a UID only the author's own session can prove
            // ownership. Never guess based on a matching display name.
            target = originalTarget((0, mediaPricing_1.validMediaId)(known) ? known : viewer, avatar, row, proof.get('digest'), hints);
            if (!(0, mediaPricing_1.validMediaId)(known) && target === undefined)
                return;
        }
        authors.set(id, (0, mediaPricing_1.validMediaId)(known) ? known : viewer);
        if (parent && target !== undefined && (0, mediaPricing_1.validMediaId)(target || parent))
            targets.set(id, target || parent);
    }
    visible.forEach(identify);
    const missing = [...new Set(targets.values())].filter(id => !ids.includes(id));
    if (missing.length)
        (await read(missing)).forEach(identify);
    const users = [...new Set(authors.values())];
    const people = users.length ? await tx.getAll(...users.map(uid => feed.firestore.collection('users').doc(uid)), { fieldMask: ['displayName'] }) : [];
    const labels = new Map(people.map(person => [person.id, commentName(person.get('displayName'))]));
    const names = {};
    for (const { id, row } of visible) {
        if (!row.exists)
            continue;
        const uid = authors.get(id);
        const target = (_a = targets.get(id)) !== null && _a !== void 0 ? _a : '';
        const mentioned = authors.get(target);
        names[id] = {
            displayName: (_b = (uid ? labels.get(uid) : deleted.get(id))) !== null && _b !== void 0 ? _b : '',
            ...(deleted.has(id) && { authorDeleted: true }),
            ...(uid === viewer && { mine: true }),
            ...(row.get('parentCommentId') && { replyToName: (_c = (mentioned ? labels.get(mentioned) : deleted.get(target))) !== null && _c !== void 0 ? _c : '' }),
            ...(deleted.has(target) && { replyToDeleted: true }),
            ...(target && { replyToId: target }),
            ...(mentioned === viewer && { mentionsMe: true }),
        };
    }
    return names;
}
//# sourceMappingURL=commentNames.js.map