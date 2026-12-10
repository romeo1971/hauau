"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.indexAvatarFavoriteMembers = void 0;
exports.projectFavoriteMember = projectFavoriteMember;
exports.advanceFavoriteMembers = advanceFavoriteMembers;
const firestore_1 = require("firebase-admin/firestore");
const firestore_2 = require("firebase-functions/v2/firestore");
// A favorite is an owner-visible relationship. Only the private unlock flow may
// set joined/version, the fields used to authorize private avatar access.
function projectFavoriteMember(tx, member, profile, following) {
    if (!following) {
        if (member.exists && member.get('following') !== false) {
            if (member.get('joined') || member.get('updatedAt') || member.get('moderated')) {
                tx.update(member.ref, { following: false });
            }
            else {
                tx.delete(member.ref);
            }
        }
        return;
    }
    const name = [profile.get('displayName'), member.get('name')].find(value => typeof value === 'string' && value.trim()) || profile.id;
    const fields = { uid: profile.id, name, following: true };
    if (!member.exists || member.get('blocked') === undefined)
        fields.blocked = false;
    if (!member.get('joined'))
        fields.passwordJoined = false;
    if (Object.entries(fields).some(([k, v]) => member.get(k) !== v)) {
        tx.set(member.ref, fields, { merge: true });
    }
}
// Older favorite arrays have no reverse records. Bootstrap each avatar once,
// in ID order, from the current source inside the checkpoint transaction.
async function advanceFavoriteMembers(state) {
    if (!state.exists || state.get('ready'))
        return;
    const avatar = state.ref.parent.parent;
    const db = state.ref.firestore;
    await db.runTransaction(async (tx) => {
        var _a, _b;
        const [current, root, credential] = await tx.getAll(state.ref, avatar, avatar.collection('privateAccess').doc('password'));
        if (!((_a = current.updateTime) === null || _a === void 0 ? void 0 : _a.isEqual(state.updateTime)) || !root.exists || root.get('deleting'))
            return;
        const blocked = current.get('stage') === 'blocked';
        const size = 60;
        let query = blocked ? avatar.collection('avatarMembers').where('blocked', '==', true) :
            db.collection('users').where('favoriteAvatarIds', 'array-contains', avatar.id).select('displayName');
        query = query.orderBy(firestore_1.FieldPath.documentId()).limit(size);
        if (current.get('after'))
            query = query.startAfter(current.get('after'));
        const page = await tx.get(query);
        const members = blocked ? page.docs : page.empty ? [] :
            await tx.getAll(...page.docs.map(user => avatar.collection('avatarMembers').doc(user.id)));
        const erasures = blocked || page.empty ? [] : await tx.getAll(...page.docs.map(user => db.collection('accountErasures').doc(user.id)), { fieldMask: [] });
        const versions = [...new Set(members.filter(m => m.get('joined') && m.get('passwordJoined') === undefined)
                .map(m => m.get('version')).filter(v => typeof v === 'string' && v !== 'initial' && v !== credential.get('version')))];
        const prior = versions.length ? await tx.getAll(...versions.map(v => avatar.collection('passwordVersions').doc(v))) : [];
        const protectedVersions = new Set(prior.filter(doc => doc.exists).map(doc => doc.id));
        if (credential.get('hash'))
            protectedVersions.add(credential.get('version'));
        for (const [index, member] of members.entries()) {
            if ((_b = erasures[index]) === null || _b === void 0 ? void 0 : _b.exists)
                continue;
            if (blocked && !member.get('joined') && member.get('passwordJoined') === undefined)
                tx.update(member.ref, { passwordJoined: false });
            if (!blocked)
                projectFavoriteMember(tx, member, page.docs[index], true);
            if (member.get('joined') && member.get('passwordJoined') === undefined) {
                const version = member.get('version');
                tx.update(member.ref, { passwordJoined: protectedVersions.has(version) });
            }
        }
        const more = page.size === size;
        tx.set(state.ref, { stage: !more ? 'blocked' : current.get('stage'), after: more ? page.docs[size - 1].id : null, ready: blocked && !more });
    });
}
exports.indexAvatarFavoriteMembers = (0, firestore_2.onDocumentWritten)({ document: 'avatars/{id}/memberIndex/favorites', region: 'us-central1', retry: true }, async (event) => {
    var _a;
    if ((_a = event.data) === null || _a === void 0 ? void 0 : _a.after.exists)
        await advanceFavoriteMembers(event.data.after);
});
//# sourceMappingURL=avatarFavoriteMembers.js.map