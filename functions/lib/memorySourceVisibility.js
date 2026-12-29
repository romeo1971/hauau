"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.memorySourceId = memorySourceId;
exports.recordedIndexes = recordedIndexes;
exports.profileFile = profileFile;
exports.reviewedFact = reviewedFact;
exports.rawFileGuards = rawFileGuards;
exports.legacyFileMemory = legacyFileMemory;
exports.visibleAvatarMemory = visibleAvatarMemory;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const avatarProfileFacts_1 = require("./avatarProfileFacts");
function memorySourceId(path) {
    return (0, node_crypto_1.createHash)('sha256').update(path).digest('hex');
}
// Read the server's import ledger after revocation, before removing source records.
// Destinations of owner imports never apply to a visitor's chat.
async function recordedIndexes(root, uid) {
    var _a, _b, _c, _d, _e, _f;
    const result = new Set();
    const add = (name) => {
        if (typeof name === 'string' && name)
            result.add(name);
    };
    const sources = root.collection('memorySources').where('uid', '==', uid)
        .select('index', 'pending.index', 'pending.indexes', 'cleanup', 'removeIndexes', 'remaining');
    for await (const source of sources.stream()) {
        const data = source.data();
        add(data.index);
        add((_a = data.pending) === null || _a === void 0 ? void 0 : _a.index);
        for (const name of (_c = (_b = data.pending) === null || _b === void 0 ? void 0 : _b.indexes) !== null && _c !== void 0 ? _c : [])
            add(name);
        for (const item of (_d = data.cleanup) !== null && _d !== void 0 ? _d : [])
            add(item.index);
        for (const name of (_e = data.removeIndexes) !== null && _e !== void 0 ? _e : [])
            add(name);
        for (const name of (_f = data.remaining) !== null && _f !== void 0 ? _f : [])
            add(name);
    }
    return result;
}
function profileFile(meta) {
    return meta.source === 'profile' || meta.file_name === 'profile.txt' ||
        (typeof meta.file_path === 'string' && meta.file_path.endsWith('/profile.txt'));
}
function reviewedFact(meta) {
    return meta.source === 'fact_review' || (meta.type === 'approved_fact' &&
        ('text' in meta || 'description' in meta || 'fact_id' in meta));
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
async function visibleAvatarMemory(uid, avatarId, matches, origins) {
    const avatar = (0, firestore_1.getFirestore)().collection('avatars').doc(avatarId);
    const docs = avatar.collection('memorySources');
    const ids = new Set();
    const facts = new Set();
    let hasProfileHit = false;
    for (const item of matches) {
        const meta = (item.metadata || {});
        if (meta.source === 'avatar_profile' || profileFile(meta))
            hasProfileHit = true;
        if (reviewedFact(meta) && typeof meta.fact_id === 'string' && meta.fact_id &&
            !meta.fact_id.includes('/') && !['.', '..'].includes(meta.fact_id))
            facts.add(meta.fact_id);
        if (typeof meta.source_id === 'string' && /^[0-9a-f]{64}$/.test(meta.source_id))
            ids.add(meta.source_id);
        if ((!meta.source_id || meta.legacy_mixed === true) && legacyFileMemory(meta))
            ids.add('legacy');
        if (typeof meta.file_path === 'string')
            ids.add(memorySourceId(meta.file_path));
        for (const key of rawFileGuards(meta))
            ids.add(key);
    }
    const queue = avatar.firestore.collection('avatarFactsQueue');
    const [states, profile, decisions] = await Promise.all([
        ids.size ? docs.firestore.getAll(...Array.from(ids, key => docs.doc(key))) : [],
        hasProfileHit || facts.size ? avatar.get() : undefined,
        facts.size ? avatar.firestore.getAll(...Array.from(facts, key => queue.doc(key))) : [],
    ]);
    const owner = (profile === null || profile === void 0 ? void 0 : profile.get('deleting')) ? undefined : profile === null || profile === void 0 ? void 0 : profile.get('userId');
    const profileText = owner === uid ? (0, avatarProfileFacts_1.avatarProfileFacts)(profile === null || profile === void 0 ? void 0 : profile.data()) : '';
    const reviewed = new Map(decisions.map(s => [s.id, s.data()]));
    const byId = new Map(states.map(s => [s.id, s.data()]));
    return matches.filter(item => {
        var _a;
        const meta = (item.metadata || {});
        if (meta.source === 'chat' || meta.type === 'chat_conversation' || meta.type === 'user_daily_summary')
            return false;
        if (profileFile(meta) && uid !== owner)
            return false;
        if (reviewedFact(meta)) {
            const fact = reviewed.get(String(meta.fact_id));
            if (!owner || meta.avatar_id !== avatarId || meta.user_id !== owner || (fact === null || fact === void 0 ? void 0 : fact.avatar_id) !== avatarId ||
                fact.user_id !== owner || fact.status !== 'approved' || !fact.fact_text || fact.fact_text !== meta.text ||
                (uid !== owner && fact.scope !== 'avatar'))
                return false;
        }
        if (meta.source === 'avatar_profile') {
            return !!profileText && meta.avatar_id === avatarId && meta.user_id === uid && meta.text === profileText;
        }
        if (meta.source_id !== undefined) {
            const state = byId.get(String(meta.source_id));
            if (typeof meta.revision !== 'string' || (state === null || state === void 0 ? void 0 : state.uid) !== uid || state.revision !== meta.revision || state.revoked)
                return false;
            // Fallback replay may have left the same revision in an incomplete primary.
            if (state.index && origins && origins.get(item) !== state.index)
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