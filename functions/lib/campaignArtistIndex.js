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
exports.artistIndex = exports.eligible = void 0;
exports.artistPicture = artistPicture;
exports.avatarRow = avatarRow;
exports.projectArtist = projectArtist;
exports.projectArtistMedium = projectArtistMedium;
exports.projectArtistFavorites = projectArtistFavorites;
exports.advanceArtistIndex = advanceArtistIndex;
exports.startCampaignArtistIndex = startCampaignArtistIndex;
exports.artistPage = artistPage;
const avatarFavoriteMembers_1 = require("./avatarFavoriteMembers");
const crypto_1 = require("crypto");
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-functions/v2/firestore");
const https_1 = require("firebase-functions/v2/https");
const campaignCatalog_1 = require("./campaignCatalog");
const mediaPricing_1 = require("./mediaPricing");
const profileStorageTier_1 = require("./profileStorageTier");
const db = () => admin.firestore();
const directory = () => db().collection('campaignArtistDirectory');
const coverage = () => db().doc('campaignArtistIndex/coverage');
const idField = admin.firestore.FieldPath.documentId();
const increment = admin.firestore.FieldValue.increment;
const options = { region: 'us-central1', retry: true };
const folders = Object.entries(mediaPricing_1.mediaFolders);
const hash = (s) => (0, crypto_1.createHash)('sha256').update(s).digest('hex');
const fold = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const words = (v) => Array.isArray(v) ? v.filter(s => typeof s === 'string') : [];
const eligible = (a) => a.exists && !a.get('deleting') && (0, mediaPricing_1.validMediaId)(a.get('userId'));
exports.eligible = eligible;
async function artistPicture(avatar, tx) {
    var _a;
    if (!(0, exports.eligible)(avatar))
        return '';
    const data = await (0, profileStorageTier_1.profileForViewer)(avatar, tx);
    return (0, campaignCatalog_1.clean)(data.avatarImageUrl, 3000) || (0, campaignCatalog_1.clean)((_a = data.imageUrls) === null || _a === void 0 ? void 0 : _a[0], 3000);
}
function avatarRow(a) {
    var _a;
    const name = (0, campaignCatalog_1.clean)(a.get('name')) || [(0, campaignCatalog_1.clean)(a.get('firstName')), (0, campaignCatalog_1.clean)(a.get('lastName'))].filter(Boolean).join(' ') || (0, campaignCatalog_1.clean)(a.get('nickname')) || 'Avatar';
    return { avatarId: a.id, ownerId: a.get('userId'), owner: name,
        picture: (0, campaignCatalog_1.clean)(a.get('avatarImageUrl'), 3000) || (0, campaignCatalog_1.clean)((_a = a.get('imageUrls')) === null || _a === void 0 ? void 0 : _a[0], 3000),
        tags: [...new Set([...words(a.get('tags')).slice(0, 32), ...words(a.get('musicTags')).slice(0, 32)])] };
}
// Each source owns its contribution. A shared tag disappears only when the last
// avatar or medium carrying it removes it. Old events re-read the current source.
async function projectTags(tx, artist, source, tags, prior) {
    const ref = artist.collection('artistTagSources').doc(source), old = await tx.get(ref);
    const before = new Set(words(old.get('keys'))), after = new Set(tags.map(s => fold(s.trim())).filter(Boolean).map(hash));
    const removed = [...before].filter(k => !after.has(k)), added = [...after].filter(k => !before.has(k));
    if (!removed.length && !added.length)
        return;
    const keys = new Set(words(prior.get('tagKeys')));
    for (const key of removed) {
        const others = await tx.get(ref.parent.where('keys', 'array-contains', key).select().limit(2));
        if (!others.docs.some(doc => doc.id !== source))
            keys.delete(key);
    }
    for (const key of added)
        keys.add(key);
    if (after.size)
        tx.set(ref, { keys: [...after] });
    else
        tx.delete(ref);
    tx.set(artist, { tagKeys: [...keys] }, { merge: true });
}
function loginMillis(value) {
    var _a;
    const n = typeof value === 'number' ? value : (_a = value === null || value === void 0 ? void 0 : value.toMillis) === null || _a === void 0 ? void 0 : _a.call(value);
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
}
async function projectArtist(id) {
    const root = db().doc('avatars/' + id), out = directory().doc(id);
    await db().runTransaction(async (tx) => {
        const [avatar, prior] = await tx.getAll(root, out);
        if (!(0, exports.eligible)(avatar)) {
            await projectTags(tx, out, 'avatar', [], prior);
            if (prior.get('avatar')) {
                const drop = admin.firestore.FieldValue.delete();
                tx.update(out, { avatar: drop, nameKey: drop, first: drop, last: drop, nick: drop, email: drop, login: drop });
            }
            return;
        }
        const row = avatarRow(avatar), profile = await tx.get(db().doc('users/' + row.ownerId));
        await projectTags(tx, out, 'avatar', [...words(avatar.get('tags')), ...words(avatar.get('musicTags'))], prior);
        const nameKey = fold(row.owner) + '\u0001' + hash(id);
        tx.set(out, { avatar: row, nameKey, first: fold((0, campaignCatalog_1.clean)(avatar.get('firstName'))), last: fold((0, campaignCatalog_1.clean)(avatar.get('lastName'))),
            nick: fold((0, campaignCatalog_1.clean)(avatar.get('nickname'))), email: fold((0, campaignCatalog_1.clean)(profile.get('email'), 320)),
            login: loginMillis(profile.get('lastLoginAt')), hearts: increment(0) }, { merge: true });
    });
}
async function projectArtistMedium(ref) {
    var _a;
    const path = ref.path.split('/'), kind = (_a = folders.find(([, folder]) => folder === path[2])) === null || _a === void 0 ? void 0 : _a[0];
    if (path.length !== 4 || path[0] !== 'avatars' || !kind)
        return;
    const artist = directory().doc(path[1]);
    await db().runTransaction(async (tx) => {
        const [src, prior] = await tx.getAll(ref, artist);
        await projectTags(tx, artist, hash(JSON.stringify([kind, ref.id])), src.exists && src.get('url') ? words(src.get('tags')) : [], prior);
    });
}
const changed = (before, after, fields) => before.exists !== after.exists || fields.some(k => JSON.stringify(before.get(k)) !== JSON.stringify(after.get(k)));
// Reconcile against the current user and their last applied set in the same transaction.
// Duplicate events, removals, account deletion and bootstrap can arrive in any order.
async function projectArtistFavorites(uid, touched = []) {
    const source = db().doc('users/' + uid), state = db().doc('campaignArtistFavoriteState/' + uid);
    const pending = new Set(touched.filter(mediaPricing_1.validMediaId));
    for (;;) {
        const done = await db().runTransaction(async (tx) => {
            const [profile, old, erasure] = await tx.getAll(source, state, db().doc('accountErasures/' + uid));
            const wanted = new Set(words(profile.get('favoriteAvatarIds')).filter(mediaPricing_1.validMediaId));
            const applied = new Set(words(old.get('ids')));
            const changedIds = [...new Set([...wanted, ...applied])].filter(id => wanted.has(id) !== applied.has(id));
            const page = [...new Set([...pending, ...changedIds])].slice(0, 200);
            if (!page.length)
                return [];
            const refs = page.map(id => db().collection('avatars').doc(id));
            const members = await tx.getAll(...refs.map(ref => ref.collection('avatarMembers').doc(uid)));
            // A late unfavorite can arrive after the directory row was purged.
            // Read the retirement marker in the same transaction as the counter.
            const roots = await tx.getAll(...refs, { fieldMask: ['userId', 'deleting', 'deletionReceipt'] });
            const retired = roots.filter(doc => wanted.has(doc.id) && (doc.get('deleting') || doc.get('deletionReceipt'))).map(doc => doc.id);
            if (retired.length) {
                tx.update(source, { favoriteAvatarIds: admin.firestore.FieldValue.arrayRemove(...retired) });
                for (const id of retired)
                    wanted.delete(id);
            }
            const existing = new Set(roots.filter(exports.eligible).map(doc => doc.id));
            let countsChanged = false;
            for (const [index, id] of page.entries()) {
                const add = wanted.has(id);
                if (!erasure.exists)
                    (0, avatarFavoriteMembers_1.projectFavoriteMember)(tx, members[index], profile, add && existing.has(id));
                if (add === applied.has(id))
                    continue;
                countsChanged = true;
                if (!roots[index].get('deletionReceipt'))
                    tx.set(directory().doc(id), { hearts: increment(add ? 1 : -1) }, { merge: true });
                if (add)
                    applied.add(id);
                else
                    applied.delete(id);
            }
            if (countsChanged) {
                if (applied.size)
                    tx.set(state, { ids: [...applied] });
                else
                    tx.delete(state);
            }
            return page;
        });
        for (const id of done)
            pending.delete(id);
        if (done.length < 200)
            return;
    }
}
// The checkpoint is durable. Each warm instance only has to confirm it once.
let coverageStarted;
const syncCampaignArtist = (0, firestore_1.onDocumentWritten)({ ...options, document: 'avatars/{id}' }, async (e) => {
    if (!e.data || !changed(e.data.before, e.data.after, ['userId', 'deleting', 'name', 'firstName', 'lastName', 'nickname', 'tags', 'musicTags', 'avatarImageUrl', 'imageUrls']))
        return;
    await projectArtist(e.params.id);
    if ((0, exports.eligible)(e.data.after)) {
        coverageStarted !== null && coverageStarted !== void 0 ? coverageStarted : (coverageStarted = startCampaignArtistIndex().catch(error => { coverageStarted = undefined; throw error; }));
        await coverageStarted;
    }
});
function syncFolder(folder) {
    return (0, firestore_1.onDocumentWritten)({ ...options, document: 'avatars/{id}/' + folder + '/{media}' }, async (e) => {
        if (e.data && changed(e.data.before, e.data.after, ['url', 'tags']))
            await projectArtistMedium(e.data.after.ref);
    });
}
const syncCampaignArtistImages = syncFolder(mediaPricing_1.mediaFolders.image);
const syncCampaignArtistVideos = syncFolder(mediaPricing_1.mediaFolders.video);
const syncCampaignArtistAudios = syncFolder(mediaPricing_1.mediaFolders.audio);
const syncCampaignArtistDocuments = syncFolder(mediaPricing_1.mediaFolders.document);
const syncCampaignArtistUser = (0, firestore_1.onDocumentWritten)({ ...options, document: 'users/{uid}' }, async (e) => {
    if (!e.data)
        return;
    const { before, after } = e.data;
    if (changed(before, after, ['favoriteAvatarIds', 'displayName'])) {
        const previous = new Set(words(before.get('favoriteAvatarIds'))), next = new Set(words(after.get('favoriteAvatarIds')));
        const renamed = before.get('displayName') !== after.get('displayName');
        const touched = [...new Set([...previous, ...next])].filter(id => renamed || previous.has(id) !== next.has(id));
        await projectArtistFavorites(e.params.uid, touched);
    }
    if (!changed(before, after, ['lastLoginAt', 'email']))
        return;
    const query = db().collection('avatars').where('userId', '==', e.params.uid).orderBy(idField).select().limit(50);
    let afterId;
    for (;;) {
        const page = await (afterId ? query.startAfter(afterId) : query).get();
        await projectPage(page.docs, doc => projectArtist(doc.id));
        if (page.size < 50)
            return;
        afterId = page.docs[page.size - 1].id;
    }
});
async function projectPage(rows, apply) {
    for (let n = 0; n < rows.length; n += 4)
        await Promise.all(rows.slice(n, n + 4).map(apply));
}
// A checkpoint write schedules the next bounded batch. Searches read the directory
// once coverage includes the records that predate the change triggers.
const stages = ['avatars', 'users', ...folders.map(([, folder]) => folder)];
async function advanceArtistIndex() {
    const ref = coverage(), state = await ref.get();
    if (!state.exists || state.get('ready'))
        return;
    const stage = state.get('stage'), name = stages[stage], after = state.get('after');
    const root = stage < 2;
    let q = (root ? db().collection(name) : db().collectionGroup(name)).orderBy(idField).limit(48).select(...(stage === 1 ? ['favoriteAvatarIds'] : []));
    if (after)
        q = q.startAfter(root ? after : db().doc(after));
    const page = await q.get();
    await projectPage(stage === 1 ? page.docs.filter(doc => words(doc.get('favoriteAvatarIds')).length) : page.docs, doc => stage === 0 ? projectArtist(doc.id) : stage === 1 ? projectArtistFavorites(doc.id) : projectArtistMedium(doc.ref));
    const next = page.size < 48 ? stage + 1 : stage;
    const cursor = next === stage ? (root ? page.docs[47].id : page.docs[47].ref.path) : null;
    await db().runTransaction(async (tx) => {
        var _a;
        const latest = await tx.get(ref);
        if (!((_a = latest.updateTime) === null || _a === void 0 ? void 0 : _a.isEqual(state.updateTime)))
            return;
        tx.set(ref, { stage: next, after: cursor, ready: next === stages.length });
    });
}
const buildCampaignArtistIndex = (0, firestore_1.onDocumentWritten)({ ...options, timeoutSeconds: 300, document: 'campaignArtistIndex/coverage' }, async (e) => {
    var _a;
    if (((_a = e.data) === null || _a === void 0 ? void 0 : _a.after.exists) && !e.data.after.get('ready'))
        await advanceArtistIndex();
});
async function startCampaignArtistIndex() {
    const ref = coverage();
    await db().runTransaction(async (tx) => {
        if (!(await tx.get(ref)).exists)
            tx.create(ref, { stage: 0, after: null, ready: false });
    });
    return { ok: true };
}
const prefixFields = ['first', 'last', 'nick', 'email'];
const natural = (n) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
function prefixEnd(s) {
    const points = Array.from(s);
    while (points.length) {
        const last = points.pop().codePointAt(0);
        if (last < 0x10ffff)
            return points.join('') + String.fromCodePoint(last === 0xd7ff ? 0xe000 : last + 1);
    }
    return null;
}
async function artistPage(d) {
    var _a, _b, _c, _d, _e;
    const size = (_a = d.pageSize) !== null && _a !== void 0 ? _a : 25, since = (_b = d.loginSince) !== null && _b !== void 0 ? _b : 0, min = (_c = d.minHearts) !== null && _c !== void 0 ? _c : 0, facets = (_d = d.facets) !== null && _d !== void 0 ? _d : {};
    const invalid = () => new https_1.HttpsError('invalid-argument', 'Ungültige Suchfilter oder Seite.');
    if (![25, 50, 100].includes(size) || !natural(since) || !natural(min) || !facets || typeof facets !== 'object' ||
        Array.isArray(facets) || Object.entries(facets).some(([k, v]) => !['tag', ...prefixFields].includes(k) ||
        typeof v !== 'string' || !v.trim() || v.length > 320))
        throw invalid();
    const status = await coverage().get();
    if (!Object.keys(facets).length && !since && !min)
        return { searchVersion: 2, items: [], total: 0 };
    if (!status.get('ready'))
        return { searchVersion: 2, items: [], needsIndex: !status.exists, indexing: status.exists };
    const tag = fold((0, campaignCatalog_1.clean)(facets.tag, 320));
    const terms = Object.fromEntries(prefixFields.map(f => [f, fold((0, campaignCatalog_1.clean)(facets[f], 320))]));
    // Put a constrained name field first when available. The unique name key
    // precedes both numeric metrics so favorites never rank results.
    const lead = ['email', 'last', 'first', 'nick'].find(f => terms[f]);
    const order = [...(lead ? [lead] : []), 'nameKey', ...prefixFields.filter(f => f !== lead), 'login', 'hearts'];
    let q = directory().where('nameKey', '>=', '');
    if (tag)
        q = q.where('tagKeys', 'array-contains', hash(tag));
    for (const f of prefixFields)
        if (terms[f]) {
            q = q.where(f, '>=', terms[f]);
            const until = prefixEnd(terms[f]);
            if (until)
                q = q.where(f, '<', until);
        }
    if (since)
        q = q.where('login', '>=', since);
    if (min)
        q = q.where('hearts', '>=', min);
    for (const field of order)
        q = q.orderBy(field);
    const scope = JSON.stringify([terms, tag, since, min, size]), cursor = d.cursor;
    if (cursor && (cursor.scope !== scope || !Array.isArray(cursor.values) || cursor.values.length !== (lead ? 2 : 1) ||
        cursor.values.some((k) => typeof k !== 'string' || k.length > 700)))
        throw invalid();
    if (d.edge !== undefined && !['first', 'last', 'before', 'after'].includes(d.edge))
        throw invalid();
    const edge = (_e = d.edge) !== null && _e !== void 0 ? _e : 'first';
    if ((edge === 'before' || edge === 'after') !== !!cursor)
        throw invalid();
    return db().runTransaction(async (tx) => {
        const total = (!cursor || d.count === true) ? (await tx.get(q.count())).data().count : null;
        let query = q;
        if (edge === 'before')
            query = q.endBefore(...cursor.values);
        if (edge === 'after')
            query = q.startAfter(...cursor.values);
        const lastSize = total === null ? size : total % size || size;
        const snap = await tx.get(edge === 'before' || edge === 'last' ? query.limitToLast(edge === 'last' ? lastSize : size) : query.limit(size));
        const key = (row) => ({ scope, values: order.slice(0, lead ? 2 : 1).map(f => row.get(f)) });
        // The search index can outlive a subscription or a selected profile photo.
        const pictures = snap.docs.filter(row => row.get('avatar.picture')).map(row => db().collection('avatars').doc(row.id));
        const profiles = pictures.length ? await tx.getAll(...pictures, { fieldMask: ['userId', 'deleting', 'avatarImageUrl', 'imageUrls',
                'training.heroVideoUrl', 'storagePremiumUrls', 'storageProfileRevision'] }) : [];
        const fresh = new Map(await Promise.all(profiles.map(async (a) => [a.id, await artistPicture(a, tx)])));
        return { searchVersion: 2, total, items: snap.docs.map(doc => {
                var _a;
                return ({ ...doc.get('avatar'), picture: (_a = fresh.get(doc.id)) !== null && _a !== void 0 ? _a : '',
                    hearts: doc.get('hearts'), lastLoginAt: doc.get('login') || null });
            }),
            first: snap.empty ? null : key(snap.docs[0]), last: snap.empty ? null : key(snap.docs[snap.size - 1]) };
    }, { readOnly: true });
}
exports.artistIndex = {
    avatar: syncCampaignArtist, owner: syncCampaignArtistUser, images: syncCampaignArtistImages,
    videos: syncCampaignArtistVideos, audios: syncCampaignArtistAudios, documents: syncCampaignArtistDocuments,
    build: buildCampaignArtistIndex
};
//# sourceMappingURL=campaignArtistIndex.js.map