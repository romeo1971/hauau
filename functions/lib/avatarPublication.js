"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.publicationDeadline = publicationDeadline;
exports.publicTerms = publicTerms;
const ownerStorage_1 = require("./ownerStorage");
const mediaPricing_1 = require("./mediaPricing");
// isPublic is the owner's choice. The paid term is authoritative at access time,
// including for avatars that were published before the subscription requirement.
async function publicationDeadline(avatar, tx) {
    if (avatar.get('isPublic') !== true)
        return 0;
    if (!avatar.exists || avatar.get('deleting') || !(0, mediaPricing_1.validMediaId)(avatar.get('userId')))
        return 0;
    const ref = avatar.ref.firestore.collection('ownerStorage').doc(avatar.get('userId'));
    const term = tx ? await tx.get(ref) : await ref.get();
    return permittedUntil(avatar, term);
}
function permittedUntil(avatar, term) {
    var _a, _b;
    if (!(0, ownerStorage_1.activeStorageSubscription)(term.data()) || ((_a = avatar.get('publicationEpoch')) !== null && _a !== void 0 ? _a : 0) !== ((_b = term.get('publicationEpoch')) !== null && _b !== void 0 ? _b : 0))
        return 0;
    return term.get('paidUntil');
}
async function publicTerms(avatars) {
    const ids = [...new Set(avatars.filter(avatar => avatar.exists && avatar.get('isPublic') === true &&
            !avatar.get('deleting')).map(avatar => avatar.get('userId')).filter(mediaPricing_1.validMediaId))];
    if (!ids.length)
        return new Map();
    const db = avatars[0].ref.firestore;
    const terms = await db.getAll(...ids.map(id => db.collection('ownerStorage').doc(id)), { fieldMask: ['plan', 'paidUntil', 'publicationEpoch'] });
    const owners = new Map(terms.map(term => [term.id, term]));
    const deadlines = new Map();
    for (const avatar of avatars) {
        const term = owners.get(avatar.get('userId'));
        if (!term || avatar.get('isPublic') !== true || avatar.get('deleting'))
            continue;
        const until = permittedUntil(avatar, term);
        if (until)
            deadlines.set(avatar.id, until);
    }
    return deadlines;
}
//# sourceMappingURL=avatarPublication.js.map