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
exports.suggestCampaignCandidates = void 0;
exports.avatarSearch = avatarSearch;
exports.myAvatars = myAvatars;
exports.avatarMedia = avatarMedia;
exports.availablePool = availablePool;
exports.savedMedia = savedMedia;
exports.bookmark = bookmark;
exports.rankedOwners = rankedOwners;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const campaignCatalog_1 = require("./campaignCatalog");
const campaignApplications_1 = require("./campaignApplications");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const campaignSeats_1 = require("./campaignSeats");
const mediaPricing_1 = require("./mediaPricing");
const campaignArtistIndex_1 = require("./campaignArtistIndex");
const galleryStorageTier_1 = require("./galleryStorageTier");
const storedVideoPreview_1 = require("./storedVideoPreview");
const kinds = Object.keys(mediaPricing_1.mediaFolders);
async function publicRow(avatar) {
    return { ...(0, campaignArtistIndex_1.avatarRow)(avatar), picture: await (0, campaignArtistIndex_1.artistPicture)(avatar) };
}
const words = (value) => Array.isArray(value) ? value.filter((s) => typeof s === 'string').slice(0, 32) : [];
const fold = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('de');
async function avatarSearch(d) {
    var _a, _b;
    const db = admin.firestore(), search = (0, campaignCatalog_1.clean)(d.query, 140), terms = fold(search).split(/\s+/).filter(Boolean);
    if (!terms.length)
        return { items: [], next: null };
    if ((_a = d.cursor) === null || _a === void 0 ? void 0 : _a.media) {
        const page = await (0, campaignCatalog_1.catalogPage)({ kind: 'all', query: search, cursor: d.cursor.media });
        const ids = [...new Set(page.items.map(i => i.avatarId))];
        const avatars = ids.length ? await db.getAll(...ids.map(id => db.doc('avatars/' + id))) : [];
        return { items: await Promise.all(avatars.filter(campaignArtistIndex_1.eligible).map(publicRow)), next: page.next ? { media: page.next } : null };
    }
    let query = db.collection('avatars').orderBy(admin.firestore.FieldPath.documentId()).limit(25);
    if ((_b = d.cursor) === null || _b === void 0 ? void 0 : _b.after) {
        if (!(0, mediaPricing_1.validMediaId)(d.cursor.after))
            throw new https_1.HttpsError('invalid-argument', 'Ungültige Seite.');
        query = query.startAfter(d.cursor.after);
    }
    const page = await query.get(), avatars = page.docs.filter(campaignArtistIndex_1.eligible);
    const uids = [...new Set(avatars.map(a => a.get('userId')))];
    const profiles = terms.length && uids.length ? await db.getAll(...uids.map(uid => db.doc('users/' + uid))) : [];
    const users = new Map(profiles.map(u => [u.id, u]));
    const items = avatars.flatMap(a => {
        const row = (0, campaignArtistIndex_1.avatarRow)(a), owner = users.get(row.ownerId);
        const fields = [row.owner, a.get('firstName'), a.get('lastName'), a.get('nickname'), owner === null || owner === void 0 ? void 0 : owner.get('displayName'), owner === null || owner === void 0 ? void 0 : owner.get('email'), ...row.tags].filter(Boolean).join(' ');
        return terms.every(term => fold(fields).includes(term)) ? [publicRow(a)] : [];
    });
    return { items: await Promise.all(items), next: page.size === 25 ? { after: page.docs[24].id } : terms.length && !search.includes('@') ? { media: { group: 0 } } : null };
}
async function myAvatars(uid, after) {
    if (after && !(0, mediaPricing_1.validMediaId)(after))
        throw new https_1.HttpsError('invalid-argument', 'Ungültige Seite.');
    let q = admin.firestore().collection('avatars').where('userId', '==', uid).orderBy(admin.firestore.FieldPath.documentId()).limit(40);
    if (after)
        q = q.startAfter(after);
    const p = await q.get();
    return { items: p.docs.filter(campaignArtistIndex_1.eligible).map(campaignArtistIndex_1.avatarRow), next: p.size === 40 ? p.docs[39].id : null };
}
async function avatarMedia(d, ownerId) {
    var _a, _b, _c;
    if (!(0, mediaPricing_1.validMediaId)(d.avatarId))
        throw new https_1.HttpsError('invalid-argument', 'Avatar auswählen.');
    const avatar = await admin.firestore().doc('avatars/' + d.avatarId).get();
    if (!(0, campaignArtistIndex_1.eligible)(avatar) || !(await (0, stripeAccountOwner_1.activeAccountOwners)(avatar.ref.firestore, [avatar.get('userId')])).size)
        throw new https_1.HttpsError('not-found', 'Avatar nicht verfügbar.');
    if (ownerId && avatar.get('userId') !== ownerId)
        throw new https_1.HttpsError('permission-denied', 'Eigener Avatar erforderlich.');
    const index = (_b = (_a = d.cursor) === null || _a === void 0 ? void 0 : _a.group) !== null && _b !== void 0 ? _b : 0;
    if (!Number.isInteger(index) || index < 0 || index >= kinds.length)
        throw new https_1.HttpsError('invalid-argument', 'Ungültige Seite.');
    const mediaType = kinds[index], row = ownerId ? (0, campaignArtistIndex_1.avatarRow)(avatar) : await publicRow(avatar);
    let query = avatar.ref.collection(mediaPricing_1.mediaFolders[mediaType]).orderBy(admin.firestore.FieldPath.documentId()).limit(32);
    if ((_c = d.cursor) === null || _c === void 0 ? void 0 : _c.after) {
        if (!(0, mediaPricing_1.validMediaId)(d.cursor.after))
            throw new https_1.HttpsError('invalid-argument', 'Ungültige Seite.');
        query = query.startAfter(d.cursor.after);
    }
    const docs = await query.get();
    const videosRequested = mediaType === 'video' && ownerId === undefined && d.prepareVideo === true;
    const media = await (0, galleryStorageTier_1.usableGalleryMedia)(docs.docs.filter(v => typeof v.get('url') === 'string' && v.get('url')));
    const [items, videoPreviews] = await Promise.all([(0, campaignApplications_1.participation)(media.map(v => ({ ...row, mediaType, documentId: v.id,
            mediaId: v.get('id') || v.id, name: (0, campaignCatalog_1.clean)(v.get('originalFileName')) || v.id, tags: words(v.get('tags')), category: (0, campaignCatalog_1.clean)(v.get('category')),
            version: (0, campaignSeats_1.sourceVersion)({ key: (0, mediaPricing_1.mediaKey)([avatar.id, mediaType, v.id]), sellerId: row.ownerId, mediaUrl: (0, mediaPricing_1.identityUrl)(v.data()), sourceCreatedAt: v.createTime }) }))),
        videosRequested ? Promise.all(media.map(video => (0, storedVideoPreview_1.storedVideoPreview)(avatar, video))) : []]);
    return { items, ...(videosRequested && { videoPreviews: videoPreviews.filter(Boolean) }),
        next: docs.size === 32 ? { group: index, after: docs.docs[31].id } : index + 1 < kinds.length ? { group: index + 1 } : null };
}
async function availablePool(genre, after) {
    if (genre !== 'all' && !campaignSeats_1.campaignGenres.includes(genre) || after && !(0, mediaPricing_1.validMediaId)(after))
        throw new https_1.HttpsError('invalid-argument', 'Auswahl oder Seite ungültig.');
    const available = genre === 'all' ? (0, campaignSeats_1.poolCollection)().where('availableGenre', 'in', campaignSeats_1.campaignGenres) : (0, campaignSeats_1.poolCollection)().where('availableGenre', '==', genre);
    let q = available.orderBy(admin.firestore.FieldPath.documentId()).limit(40);
    if (after)
        q = q.startAfter(after);
    const page = await q.get();
    return { items: await (0, campaignApplications_1.participation)(await (0, campaignApplications_1.currentSelections)(page.docs.map(d => ({ ...d.get('item'), poolId: d.id, genre: d.get('availableGenre'), interested: d.get('interested') === true })))),
        next: page.size === 40 ? page.docs[39].id : null };
}
const bookmarks = (uid) => admin.firestore().collection('campaignBookmarks').doc(uid).collection('media');
async function savedMedia(uid, after) {
    if (after && !(0, mediaPricing_1.validMediaId)(after))
        throw new https_1.HttpsError('invalid-argument', 'Ungültige Seite.');
    let query = bookmarks(uid).where('available', '==', true).orderBy(admin.firestore.FieldPath.documentId()).limit(40);
    if (after)
        query = query.startAfter(after);
    const page = await query.get();
    return { items: await (0, campaignApplications_1.participation)(await (0, campaignApplications_1.currentSelections)(page.docs.map(d => d.get('item')))), next: page.size === 40 ? page.docs[39].id : null };
}
async function bookmark(uid, input, available) {
    const db = admin.firestore();
    return db.runTransaction(async (tx) => {
        const o = await (0, mediaPricing_1.readMediaOffer)(tx, input);
        const accounts = await (0, stripeAccountOwner_1.activeAccountOwners)(db, [uid, o.sellerId], tx);
        if (!(0, campaignArtistIndex_1.eligible)(o.avatar) || !accounts.has(uid) || !accounts.has(o.sellerId))
            throw new https_1.HttpsError('not-found', 'Avatar nicht verfügbar.');
        const item = { ...(0, campaignApplications_1.requestItem)(o), picture: await (0, campaignArtistIndex_1.artistPicture)(o.avatar, tx) };
        tx.set(bookmarks(uid).doc(o.key), { available, item, at: admin.firestore.FieldValue.serverTimestamp() });
        return { item };
    });
}
function rankedOwners(rows, order, limit) {
    if (!Array.isArray(order))
        throw new https_1.HttpsError('unavailable', 'KI-Auswahl konnte nicht gelesen werden.');
    const chosen = [], owners = new Set();
    for (const n of order) {
        if (!Number.isInteger(n) || n < 0 || n >= rows.length)
            continue;
        const item = rows[n];
        if (owners.has(item.ownerId))
            continue;
        chosen.push(item);
        owners.add(item.ownerId);
        if (chosen.length === limit)
            break;
    }
    return chosen;
}
exports.suggestCampaignCandidates = (0, https_1.onCall)({ region: 'us-central1', timeoutSeconds: 90, secrets: ['OPENAI_API_KEY'] }, async ({ auth, data }) => {
    var _a;
    if (!auth || await (0, campaignCatalog_1.campaignRole)(auth.uid) === 'none')
        throw new https_1.HttpsError('permission-denied', 'Admin erforderlich.');
    const selectedKinds = data.kind === undefined || data.kind === 'all' ? kinds : kinds.filter(kind => kind === data.kind);
    if (!selectedKinds.length || (data.genre !== undefined && !campaignSeats_1.campaignGenres.includes(data.genre)) || !Array.isArray(data.exclude) || data.exclude.length >= 10 || !data.exclude.every(mediaPricing_1.validMediaId))
        throw new https_1.HttpsError('invalid-argument', 'Kandidatenauswahl prüfen.');
    const exclude = new Set(data.exclude);
    const parts = await Promise.all(selectedKinds.map(async (kind) => {
        const collected = [];
        let cursor = null;
        for (let n = 0; n < 3; n++) {
            const page = await (0, campaignCatalog_1.catalogPage)({ kind, cursor, publicOnly: true });
            collected.push(...page.items);
            cursor = page.next;
            if (!cursor)
                break;
        }
        return collected;
    }));
    // An invitation is not permission to send media descriptions to a provider.
    // Match text locally. Only fixed catalogue enums and request-local ordinal
    // numbers can leave the service, never a filename, tag, identifier or URL.
    const matches = new Map();
    const styles = (i) => {
        const known = matches.get(i);
        if (known)
            return known;
        const text = ' ' + fold([i.name, ...i.tags, i.category].join('  ')).replace(/[^\p{L}\p{N}]+/gu, ' ') + ' ';
        const values = campaignSeats_1.campaignGenres.filter(genre => campaignSeats_1.campaignGenreTerms[genre].some(term => text.includes(' ' + term + ' ')));
        if (!values.length)
            values.push('other');
        matches.set(i, values);
        return values;
    };
    const score = (i) => Number(data.genre !== undefined && styles(i).includes(data.genre));
    // Interleave types before applying the catalogue sample and per-owner limits.
    const sample = Array.from({ length: Math.max(...parts.map(part => part.length)) }, (_, n) => parts.flatMap(part => part[n] ? [part[n]] : [])).flat();
    const byOwner = new Map();
    for (const i of sample.filter(i => !exclude.has(i.ownerId)).sort((a, b) => score(b) - score(a))) {
        const group = (_a = byOwner.get(i.ownerId)) !== null && _a !== void 0 ? _a : [];
        if (group.length < 2)
            group.push(i);
        byOwner.set(i.ownerId, group);
    }
    const distinct = [...byOwner.values()].sort((a, b) => score(b[0]) - score(a[0])).slice(0, 60);
    const rows = distinct.flat(), limit = Math.min(10 - exclude.size, distinct.length);
    if (!limit)
        return { items: [] };
    const records = rows.map((i, n) => ({ n, type: i.mediaType, styles: styles(i), artist: distinct.findIndex(v => v[0].ownerId === i.ownerId) }));
    const response = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', signal: AbortSignal.timeout(30000),
        headers: { Authorization: 'Bearer ' + process.env.OPENAI_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gpt-4o-mini', response_format: { type: 'json_object' }, max_tokens: 450, messages: [
                { role: 'system', content: 'Suggest campaign media using only the supplied file types and genre matches. Consider images, video, audio and documents. Prioritize the optional style if supplied. Return JSON {"ranking":[numeric n values]} with one suitable file per distinct artist in relevance order. Never invent entries.' },
                { role: 'user', content: JSON.stringify({ style: data.genre, records }) }
            ] }) });
    if (!response.ok)
        throw new https_1.HttpsError('unavailable', 'KI-Auswahl momentan nicht verfügbar. Bitte erneut versuchen.');
    const result = await response.json();
    let ranking;
    try {
        ranking = JSON.parse(result.choices[0].message.content).ranking;
    }
    catch (_b) {
        throw new https_1.HttpsError('unavailable', 'KI-Antwort unvollständig.');
    }
    const picks = rankedOwners(rows, ranking, limit);
    if (picks.length !== limit)
        throw new https_1.HttpsError('unavailable', 'KI-Auswahl war unvollständig. Bitte erneut versuchen.');
    return { items: await (0, campaignApplications_1.participation)(await (0, campaignApplications_1.currentSelections)(picks)) };
});
//# sourceMappingURL=campaignDiscovery.js.map