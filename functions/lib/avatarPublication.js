"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isLiveAvatar = isLiveAvatar;
exports.privateChatDeadline = privateChatDeadline;
exports.privateChatDeadlines = privateChatDeadlines;
const ownerStorage_1 = require("./ownerStorage");
const mediaPricing_1 = require("./mediaPricing");
/** Publication is the owner's Test/Live choice, independent of billing. */
function isLiveAvatar(avatar) {
    return avatar.exists && avatar.get('isPublic') === true && !avatar.get('deleting') &&
        (0, mediaPricing_1.validMediaId)(avatar.get('userId'));
}
function activeChatDeadline(term) {
    return (0, ownerStorage_1.activeStorageSubscription)(term.data()) ? term.get('paidUntil') : 0;
}
async function privateChatDeadline(avatar, tx) {
    if (!isLiveAvatar(avatar))
        return 0;
    const ref = avatar.ref.firestore.collection('ownerStorage').doc(avatar.get('userId'));
    return activeChatDeadline(tx ? await tx.get(ref) : await ref.get());
}
// Read each owner's entitlement once per directory page, even for multiple avatars.
async function privateChatDeadlines(avatars) {
    const owners = [...new Set(avatars.filter(isLiveAvatar).map(avatar => avatar.get('userId')))];
    const deadlines = new Map();
    if (owners.length) {
        const db = avatars[0].ref.firestore;
        const terms = await db.getAll(...owners.map(uid => db.collection('ownerStorage').doc(uid)), { fieldMask: ['plan', 'paidUntil'] });
        for (const term of terms)
            deadlines.set(term.id, activeChatDeadline(term));
    }
    return deadlines;
}
//# sourceMappingURL=avatarPublication.js.map