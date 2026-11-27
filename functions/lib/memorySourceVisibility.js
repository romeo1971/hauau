"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.memorySourceId = memorySourceId;
exports.rawFileGuards = rawFileGuards;
exports.legacyFileMemory = legacyFileMemory;
exports.visibleAvatarMemory = visibleAvatarMemory;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
function memorySourceId(path) {
    return (0, node_crypto_1.createHash)('sha256').update(path).digest('hex');
}
function rawFileGuards(meta) {
    const path = typeof meta.file_path === 'string' ? meta.file_path : '';
    const name = typeof meta.file_name === 'string' ? meta.file_name : '';
    if (path && meta.source_id === memorySourceId(path))
        return []; // managed Storage revision
    const keys = [];
    if (path)
        keys.push('rawFile-path-' + memorySourceId(path));
    else if (name)
        keys.push('rawFile-nameOnly-' + memorySourceId(name));
    if (name)
        keys.push('rawFile-name-' + memorySourceId(name));
    return keys;
}
// Old avatar-details uploads could combine several files under one filename, or none.
// A source-less rolling summary can also contain text from a removed file.
function legacyFileMemory(meta) {
    return meta.type === 'meta_summary' ||
        (meta.source === 'app' && typeof meta.doc_id === 'string') ||
        (meta.type === 'text' && meta.description === 'app');
}
async function visibleAvatarMemory(uid, avatarId, matches) {
    const docs = (0, firestore_1.getFirestore)().collection('avatars').doc(avatarId).collection('memorySources');
    const ids = new Set();
    for (const item of matches) {
        const meta = (item.metadata || {});
        if (typeof meta.source_id === 'string' && /^[0-9a-f]{64}$/.test(meta.source_id))
            ids.add(meta.source_id);
        if ((!meta.source_id || meta.legacy_mixed === true) && legacyFileMemory(meta))
            ids.add('legacy');
        if (typeof meta.file_path === 'string')
            ids.add(memorySourceId(meta.file_path));
        for (const key of rawFileGuards(meta))
            ids.add(key);
    }
    const states = ids.size ? await docs.firestore.getAll(...Array.from(ids, key => docs.doc(key))) : [];
    const byId = new Map(states.map(s => [s.id, s.data()]));
    return matches.filter(item => {
        var _a;
        const meta = (item.metadata || {});
        if (meta.source_id !== undefined) {
            const state = byId.get(String(meta.source_id));
            if (typeof meta.revision !== 'string' || (state === null || state === void 0 ? void 0 : state.uid) !== uid || state.revision !== meta.revision || state.revoked)
                return false;
        }
        const pathId = typeof meta.file_path === 'string' ? memorySourceId(meta.file_path) : undefined;
        const state = pathId && pathId !== meta.source_id ? byId.get(pathId) : undefined;
        if ((state === null || state === void 0 ? void 0 : state.uid) === uid && (state.revision || state.revoked))
            return false;
        const generation = typeof meta.raw_generation === 'number' ? meta.raw_generation : 0;
        if (rawFileGuards(meta).some(key => {
            const guard = byId.get(key);
            return (guard === null || guard === void 0 ? void 0 : guard.uid) === uid && guard.epoch > generation;
        }))
            return false;
        if (meta.source_id && meta.legacy_mixed !== true)
            return true;
        return !legacyFileMemory(meta) || !((_a = byId.get('legacy')) === null || _a === void 0 ? void 0 : _a.suppressMixed);
    });
}
//# sourceMappingURL=memorySourceVisibility.js.map