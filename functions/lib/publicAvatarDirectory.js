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
exports.notifyPublicAvatarChange = exports.getPublicAvatars = exports.publicNameGrams = void 0;
exports.projectPublicAvatar = projectPublicAvatar;
exports.releasedAvatarName = releasedAvatarName;
exports.projectChatPlayback = projectChatPlayback;
exports.searchPublicNames = searchPublicNames;
exports.favoriteLabels = favoriteLabels;
const searchGrams_1 = require("./searchGrams");
const avatarPublication_1 = require("./avatarPublication");
const avatarAccess_1 = require("./avatarAccess");
const chatCapabilities_1 = require("./chatCapabilities");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const mediaDelivery_1 = require("./mediaDelivery");
const heroPoster_1 = require("./heroPoster");
const profileStorageTier_1 = require("./profileStorageTier");
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-admin/firestore");
const firestore_2 = require("firebase-functions/v2/firestore");
const https_1 = require("firebase-functions/v2/https");
const region = 'us-central1';
const displayFields = ['storagePremiumUrls', 'storageProfileRevision', 'publicationEpoch', 'ghostGallery', 'publishedCircleCount', 'userId', 'deleting', 'isPublic', 'firstName', 'firstNamePublic', 'lastName', 'lastNamePublic',
    'nickname', 'nicknamePublic', 'role', 'shortBio', 'greetingText', 'avatarImageUrl', 'imageUrls', 'imageTimeline', 'training.heroVideoUrl'];
/** This is the complete public schema, including for avatars created before the projection existed. */
function projectPublicAvatar(id, data, includeHeroDurations = false) {
    var _a, _b, _c;
    if ((data === null || data === void 0 ? void 0 : data.isPublic) !== true || data.deleting === true)
        return null;
    const urls = Array.isArray(data.imageUrls) ? data.imageUrls.filter((s) => typeof s === 'string' && s) : [];
    const hero = (typeof data.avatarImageUrl === 'string' && data.avatarImageUrl) || urls[0] || null;
    const images = [...new Set([...(hero ? [hero] : []), ...urls.filter(url => { var _a, _b; return ((_b = (_a = data.imageTimeline) === null || _a === void 0 ? void 0 : _a.explorerVisible) === null || _b === void 0 ? void 0 : _b[url]) === true; })])];
    const heroImageDurations = {};
    if (includeHeroDurations) {
        for (const url of images) {
            const seconds = (_b = (_a = data.imageTimeline) === null || _a === void 0 ? void 0 : _a.durations) === null || _b === void 0 ? void 0 : _b[url];
            if (Number.isSafeInteger(seconds) && seconds >= 10 && seconds !== 60) {
                heroImageDurations[url] = seconds;
            }
        }
    }
    return {
        id, isPublic: true, firstNamePublic: data.firstNamePublic === true,
        ...(Number.isSafeInteger(data.publicationEpoch) && data.publicationEpoch >= 0 && { publicationEpoch: data.publicationEpoch }),
        ...(data.publishedCircleCount > 0 && { hasCircles: true }),
        ...(data.ghostGallery === true && { ghostGallery: true }),
        firstName: data.firstNamePublic === true && typeof data.firstName === 'string' && data.firstName ? data.firstName : 'Avatar',
        nicknamePublic: data.nicknamePublic === true,
        nickname: data.nicknamePublic === true && typeof data.nickname === 'string' ? data.nickname : null,
        lastNamePublic: data.lastNamePublic === true,
        lastName: data.lastNamePublic === true && typeof data.lastName === 'string' ? data.lastName : null,
        role: typeof data.role === 'string' ? data.role : null,
        ...(typeof data.shortBio === 'string' && data.shortBio.trim() ? { shortBio: Array.from(data.shortBio.trim()).slice(0, 2500).join('') } : {}),
        greetingText: typeof data.greetingText === 'string' ? data.greetingText : null,
        avatarImageUrl: hero, imageUrls: images,
        ...(typeof ((_c = data.training) === null || _c === void 0 ? void 0 : _c.heroVideoUrl) === 'string' && data.training.heroVideoUrl.trim() ? { hasFeedVideo: true } : {}),
        ...(Object.keys(heroImageDurations).length ? { heroImageDurations } : {}),
    };
}
function releasedAvatarName(profile) {
    var _a, _b;
    const first = (profile === null || profile === void 0 ? void 0 : profile.firstNamePublic) ? profile.firstName.trim() : '', last = (_a = profile === null || profile === void 0 ? void 0 : profile.lastName) === null || _a === void 0 ? void 0 : _a.trim(), nick = (_b = profile === null || profile === void 0 ? void 0 : profile.nickname) === null || _b === void 0 ? void 0 : _b.trim();
    return [first, nick && (first || last ? '„' + nick + '“' : nick), last].filter(Boolean).join(' ') || 'Avatar';
}
const playbackFields = [
    'liveAvatar.agentId', 'dynamics.basic.idleVideoUrl', 'dynamics.basic.heroImageChunkUrl',
    'dynamics.basic.idleChunk1Url', 'dynamics.basic.idleChunk2Url', 'dynamics.basic.idleChunk3Url',
    'training.heroVideoUrl', 'training.dynamicsEnabled', 'training.lipsyncEnabled', 'training.voiceCloneChatEnabled',
    'training.voice.elevenVoiceId', 'training.voice.cloneVoiceId', 'training.elevenVoiceId', 'training.cloneVoiceId',
];
function projectChatPlayback(data) {
    var _a, _b, _c, _d, _e, _f;
    const training = (_a = data.training) !== null && _a !== void 0 ? _a : {};
    const dynamicsEnabled = training.dynamicsEnabled !== false;
    const lipsyncEnabled = (0, chatCapabilities_1.liveVoiceChat)() && training.lipsyncEnabled !== false;
    const voiceEnabled = (0, chatCapabilities_1.liveVoiceChat)() && training.voiceCloneChatEnabled !== false;
    const source = (_c = (_b = data.dynamics) === null || _b === void 0 ? void 0 : _b.basic) !== null && _c !== void 0 ? _c : {};
    const video = {};
    if (dynamicsEnabled) {
        for (const field of ['idleVideoUrl', 'idleChunk1Url', 'idleChunk2Url', 'idleChunk3Url', 'heroImageChunkUrl']) {
            if (typeof source[field] === 'string' && source[field])
                video[field] = source[field];
        }
    }
    const voiceId = [(_d = training.voice) === null || _d === void 0 ? void 0 : _d.elevenVoiceId, (_e = training.voice) === null || _e === void 0 ? void 0 : _e.cloneVoiceId, training.elevenVoiceId, training.cloneVoiceId].find(value => typeof value === 'string' && value.trim());
    return { video, heroVideoUrl: typeof training.heroVideoUrl === 'string' ? training.heroVideoUrl : null, dynamicsEnabled, lipsyncEnabled, voiceEnabled,
        voiceId: voiceEnabled && voiceId ? voiceId : null,
        agentId: lipsyncEnabled && typeof ((_f = data.liveAvatar) === null || _f === void 0 ? void 0 : _f.agentId) === 'string' ? data.liveAvatar.agentId : null };
}
function validKey(value) {
    return typeof value === 'string' && value.length > 0 && value.length <= 1500 && !value.includes('/');
}
const searchCollection = 'publicAvatarNameSearch';
const nameFields = ['isPublic', 'deleting', 'firstName', 'firstNamePublic', 'lastName', 'lastNamePublic', 'nickname', 'nicknamePublic', 'userId', 'imageUrls', 'avatarImageUrl'];
const pageSize = 50;
// A fresh directory read still authorizes each row. Reuse bytes only for
// the same Firestore document version, even if a different avatar changed.
function mediaVersion(doc) {
    const stamp = doc.updateTime;
    return stamp ? { mediaVersion: `${stamp.seconds}:${stamp.nanoseconds}` } : {};
}
async function withVideoPosters(rows, tx) {
    const posters = await (0, heroPoster_1.heroPosters)(rows, tx).catch(() => null);
    return rows.map(row => {
        const poster = posters === null || posters === void 0 ? void 0 : posters.get(row.id);
        return poster && /^https?:\/\//.test(poster.url)
            ? { ...row, feedVideoPoster: { source: row.feedVideoUrl, url: poster.url } } : row;
    });
}
async function visibleProfiles(docs, includeHeroDurations = false, includeFeedVideo = false) {
    const deadlines = await (0, avatarPublication_1.privateChatDeadlines)(docs);
    return Promise.all(docs.filter(avatarPublication_1.isLiveAvatar).map(async (doc) => {
        var _a;
        const deadline = (_a = deadlines.get(doc.get('userId'))) !== null && _a !== void 0 ? _a : 0;
        const data = await (0, profileStorageTier_1.profileForViewer)(doc, undefined, deadline);
        const profile = projectPublicAvatar(doc.id, data, includeHeroDurations);
        const privateChatForMs = Math.max(0, deadline - Date.now());
        return { ...profile, privateChatForMs, ...(includeFeedVideo && mediaVersion(doc)),
            ...(includeFeedVideo && profile.hasFeedVideo && { feedVideoUrl: data.training.heroVideoUrl }),
        };
    }));
}
async function discoveryProfile(doc, tx) {
    const data = await (0, profileStorageTier_1.profileForViewer)(doc, tx);
    const row = { ...projectPublicAvatar(doc.id, data, true), ...mediaVersion(doc) };
    return row.hasFeedVideo ? { ...row, feedVideoUrl: data.training.heroVideoUrl } : row;
}
function searchableName(profile) {
    var _a, _b;
    return [profile.firstName, (_a = profile.lastName) !== null && _a !== void 0 ? _a : '', (_b = profile.nickname) !== null && _b !== void 0 ? _b : ''].join(' ').toLowerCase();
}
function directoryName(doc) {
    const profile = projectPublicAvatar(doc.id, doc.data());
    if (profile)
        return searchableName(profile);
    return (0, avatarAccess_1.guestGalleryCandidate)(doc) ? (0, avatarAccess_1.guestGalleryName)(doc).toLowerCase() : null;
}
async function openGalleryIds(docs, uid) {
    const candidates = docs.filter(avatarAccess_1.guestGalleryCandidate);
    if (!candidates.length)
        return new Set();
    const db = candidates[0].ref.firestore;
    const [credentials, members] = await Promise.all([
        db.getAll(...candidates.map(doc => doc.ref.collection('privateAccess').doc('password')), { fieldMask: ['hash'] }),
        uid ? db.getAll(...candidates.map(doc => (0, avatarAccess_1.memberRef)(doc, uid)), { fieldMask: ['blocked'] }) : Promise.resolve([]),
    ]);
    return new Set(candidates.filter((doc, i) => { var _a; return (0, avatarAccess_1.allowsPasswordlessAvatarAccess)(doc, credentials[i]) && ((_a = members[i]) === null || _a === void 0 ? void 0 : _a.get('blocked')) !== true; }).map(doc => doc.id));
}
function galleryReference(doc) {
    return { id: doc.id, isPublic: false, guestVisible: true };
}
// Each discovery source page contains at most five roots. Keep the existing
// source cursor and stop as soon as one page has any visible cards.
async function skipEmptyDiscoveryPages(after, read) {
    const maxSourcePages = 3;
    let page = await read(after);
    for (let scanned = 1; scanned < maxSourcePages && !page.items.length && page.next !== null; scanned++) {
        page = await read(page.next);
    }
    return page;
}
var searchGrams_2 = require("./searchGrams");
Object.defineProperty(exports, "publicNameGrams", { enumerable: true, get: function () { return searchGrams_2.searchGrams; } });
async function searchCoverage(db, after) {
    const progress = db.doc('publicAvatarDirectory/nameSearchCoverage');
    const current = (await progress.get()).data();
    const ahead = (state) => (state === null || state === void 0 ? void 0 : state.schema) === 2 && (state.complete ||
        (state.through && (!after || Buffer.compare(Buffer.from(after), Buffer.from(state.through)) < 0)));
    if (ahead(current))
        return current;
    return db.runTransaction(async (tx) => {
        var _a, _b, _c;
        const state = (await tx.get(progress)).data();
        if (ahead(state))
            return state;
        let roots = db.collection('avatars')
            .select(...nameFields).orderBy(firestore_1.FieldPath.documentId()).limit(pageSize);
        if ((state === null || state === void 0 ? void 0 : state.schema) === 2 && state.through)
            roots = roots.startAfter(state.through);
        const page = await tx.get(roots);
        for (const doc of page.docs) {
            const name = directoryName(doc);
            const ref = db.collection(searchCollection).doc(doc.id);
            if (name)
                tx.set(ref, { grams: (0, searchGrams_1.searchGrams)(name) });
            else
                tx.delete(ref);
        }
        const next = { schema: 2, through: (_c = (_b = (_a = page.docs[page.size - 1]) === null || _a === void 0 ? void 0 : _a.id) !== null && _b !== void 0 ? _b : state === null || state === void 0 ? void 0 : state.through) !== null && _c !== void 0 ? _c : null, complete: page.size < pageSize };
        tx.set(progress, next);
        return next;
    });
}
async function searchPublicNames(db, term, after, uid) {
    const coverage = await searchCoverage(db, after);
    const gram = Array.from(term).slice(0, 3).join('');
    let names = db.collection(searchCollection).where('grams', 'array-contains-any', [gram, searchGrams_1.overflowGram])
        .orderBy(firestore_1.FieldPath.documentId()).select().limit(pageSize);
    if (after)
        names = names.startAfter(after);
    if (!coverage.complete)
        names = names.endAt(coverage.through);
    const hits = await names.get();
    const avatars = db.collection('avatars');
    // Resolve every candidate against the current publication and field visibility.
    const profiles = hits.empty ? [] : await db.getAll(...hits.docs.map(doc => avatars.doc(doc.id)), { fieldMask: displayFields });
    const [published, open, owners] = await Promise.all([
        visibleProfiles(profiles), openGalleryIds(profiles, uid), (0, stripeAccountOwner_1.activeAccountOwners)(db, profiles.map(doc => doc.get('userId'))),
    ]);
    const byId = new Map(published.map(row => [row.id, row]));
    const items = profiles.filter(doc => { var _a; return owners.has(doc.get('userId')) && ((_a = directoryName(doc)) === null || _a === void 0 ? void 0 : _a.includes(term)); }).map(doc => open.has(doc.id) ? { ...galleryReference(doc), firstName: (0, avatarAccess_1.guestGalleryName)(doc), firstNamePublic: true } : byId.get(doc.id)).filter(Boolean);
    return { items, next: hits.size === pageSize ? hits.docs[pageSize - 1].id : coverage.complete ? null : coverage.through };
}
// Only for an explicit filter/sort across pages. Do not fetch chat, credits or
// media for the other pages. The labels follow the single favorite's visibility.
async function favoriteLabels(db, uid, ids) {
    const avatars = db.collection('avatars');
    const docs = await db.getAll(...ids.map(id => avatars.doc(id)), { fieldMask: nameFields });
    const candidates = docs.filter(doc => doc.exists && !doc.get('deleting') &&
        doc.get('isPublic') !== true && doc.get('userId') !== uid);
    const [members, credentials, owners] = await Promise.all([
        candidates.length ? db.getAll(...candidates.map(doc => (0, avatarAccess_1.memberRef)(doc, uid)), { fieldMask: ['joined', 'blocked', 'version'] }) : [],
        candidates.length ? db.getAll(...candidates.map(doc => doc.ref.collection('privateAccess').doc('password')), { fieldMask: ['hash', 'version'] }) : [],
        (0, stripeAccountOwner_1.activeAccountOwners)(db, [...docs.map(doc => doc.get('userId')), uid]),
    ]);
    // Membership cleanup can lag behind the reader's deletion request.
    if (!owners.has(uid))
        return [];
    const labels = [];
    for (const doc of docs) {
        if (!doc.exists || doc.get('deleting') || !owners.has(doc.get('userId')))
            continue;
        if (doc.get('isPublic') === true) {
            if (!(0, avatarPublication_1.isLiveAvatar)(doc))
                continue;
            const profile = projectPublicAvatar(doc.id, doc.data());
            labels.push({ id: doc.id, isPublic: true, name: profile.nickname || profile.firstName });
            continue;
        }
        const name = doc.get('nickname') || doc.get('firstName') || 'Avatar';
        if (doc.get('userId') === uid) {
            labels.push({ id: doc.id, isPublic: false, name });
            continue;
        }
        const i = candidates.indexOf(doc);
        const member = members[i], credential = credentials[i];
        if (!member.get('blocked') && (0, avatarAccess_1.allowsPasswordlessAvatarAccess)(doc, credential)) {
            labels.push({ id: doc.id, isPublic: false, name: (0, avatarAccess_1.guestGalleryName)(doc) });
        }
        else if (member.get('joined') === true) {
            const granted = !member.get('blocked') && member.get('version') === (credential.get('version') || 'initial');
            labels.push({ id: doc.id, isPublic: false, name: granted ? name : 'Avatar' });
        }
    }
    return labels;
}
exports.getPublicAvatars = (0, https_1.onCall)({ region }, async ({ data, auth }) => {
    var _a, _b, _c, _d, _e;
    const { id, slug, after, playback, feedVideo, search, discoverFrom } = data !== null && data !== void 0 ? data : {};
    const embed = (data === null || data === void 0 ? void 0 : data.embed) === true;
    if (embed && (!validKey(id) || Object.keys(data).length !== 2)) {
        throw new https_1.HttpsError('invalid-argument', 'One avatar is required for embedding.');
    }
    const uid = ((_b = (_a = auth === null || auth === void 0 ? void 0 : auth.token) === null || _a === void 0 ? void 0 : _a.firebase) === null || _b === void 0 ? void 0 : _b.sign_in_provider) === 'anonymous' ? undefined : auth === null || auth === void 0 ? void 0 : auth.uid;
    if ((data === null || data === void 0 ? void 0 : data.checkpointIds) !== undefined) {
        const ids = data.checkpointIds;
        if (!Array.isArray(ids) || !ids.length || ids.length > 5 || !ids.every(validKey) ||
            new Set(ids).size !== ids.length || Object.keys(data).length !== 1) {
            throw new https_1.HttpsError('invalid-argument', 'Invalid discovery checkpoint.');
        }
        const db = admin.firestore();
        return db.runTransaction(async (tx) => {
            const [changes, ...docs] = await tx.getAll(db.doc('publicAvatarDirectory/changes'), ...ids.map(id => db.collection('avatars').doc(id)), { fieldMask: ['revision', ...displayFields] });
            const stamp = changes.get('revision');
            const live = docs.filter(avatarPublication_1.isLiveAvatar);
            const owners = await (0, stripeAccountOwner_1.activeAccountOwners)(db, live.map(doc => doc.get('userId')), tx);
            const items = await Promise.all(live.filter(doc => owners.has(doc.get('userId'))).map(doc => discoveryProfile(doc, tx)));
            return { revision: stamp ? stamp.seconds + ':' + stamp.nanoseconds : null, items: await withVideoPosters(items, tx) };
        }, { readOnly: true });
    }
    if ((data === null || data === void 0 ? void 0 : data.favorite) === true && Array.isArray(id)) {
        if (!uid)
            throw new https_1.HttpsError('unauthenticated', 'Sign in for favorites.');
        if (!id.length || id.length > pageSize || !id.every(validKey) || slug || after || playback ||
            feedVideo || search !== undefined || discoverFrom !== undefined) {
            throw new https_1.HttpsError('invalid-argument', 'Invalid favorite selection.');
        }
        return { labels: await favoriteLabels(admin.firestore(), uid, [...new Set(id)]) };
    }
    if (playback && (!auth || ((_d = (_c = auth.token) === null || _c === void 0 ? void 0 : _c.firebase) === null || _d === void 0 ? void 0 : _d.sign_in_provider) === 'anonymous'))
        throw new https_1.HttpsError('unauthenticated', 'Sign in for live playback.');
    if ((playback || feedVideo) && (!validKey(id) || slug || after || (playback && feedVideo)))
        throw new https_1.HttpsError('invalid-argument', 'One avatar is required for playback.');
    if (id !== undefined && !validKey(id) || after !== undefined && !validKey(after) ||
        slug !== undefined && !validKey(slug))
        throw new https_1.HttpsError('invalid-argument', 'Invalid avatar reference.');
    if (discoverFrom !== undefined) {
        if (!validKey(discoverFrom) || id || slug || playback || feedVideo || search !== undefined) {
            throw new https_1.HttpsError('invalid-argument', 'Invalid discovery cursor.');
        }
        const db = admin.firestore();
        // Random discovery is public-only, including requests from older clients.
        const directory = db.collection('avatars').where('isPublic', '==', true)
            .select(...displayFields).orderBy(firestore_1.FieldPath.documentId());
        const size = 5;
        return skipEmptyDiscoveryPages(after, async (cursor) => {
            const wrapped = cursor !== undefined && Buffer.compare(Buffer.from(cursor), Buffer.from(discoverFrom)) <= 0;
            const range = wrapped ? directory.endAt(discoverFrom) : directory;
            const docs = (await range.startAfter(cursor !== null && cursor !== void 0 ? cursor : discoverFrom).limit(size).get()).docs;
            // Visit each side of the random starting point once, including on a short first page.
            if (!wrapped && docs.length < size) {
                docs.push(...(await directory.endAt(discoverFrom).limit(size - docs.length).get()).docs);
            }
            const owners = await (0, stripeAccountOwner_1.activeAccountOwners)(db, docs.map(doc => doc.get('userId')));
            const items = await Promise.all(docs.filter(doc => (0, avatarPublication_1.isLiveAvatar)(doc) && owners.has(doc.get('userId')))
                .map(doc => discoveryProfile(doc)));
            return { items: await withVideoPosters(items), next: docs.length === size ? docs[size - 1].id : null,
                ...(data.checkpointVersion === 1 && { checkpointVersion: 1 }) };
        });
    }
    if (search !== undefined) {
        if (typeof search !== 'string' || !search.trim() || id || slug || playback || feedVideo) {
            throw new https_1.HttpsError('invalid-argument', 'Invalid name search.');
        }
        return searchPublicNames(admin.firestore(), search.trim().toLowerCase(), after, uid);
    }
    const avatars = admin.firestore().collection('avatars');
    const memberHome = !slug && (data === null || data === void 0 ? void 0 : data.memberHome) === true;
    let query = memberHome || slug ? avatars : avatars.where('isPublic', '==', true);
    if (id) {
        const fields = playback ? [...new Set([...displayFields, ...playbackFields])] : displayFields;
        const [doc] = await admin.firestore().getAll(avatars.doc(id), { fieldMask: fields });
        const source = doc.data();
        const checkpoint = !playback && !feedVideo && data.checkpointVersion === 1 ? { checkpointVersion: 1 } : {};
        if (!source || source.deleting)
            return { items: [], next: null, ...checkpoint };
        const favoriteReader = data.favorite === true ? uid : undefined;
        const privateFavorite = data.favorite === true && source.isPublic !== true;
        const [owners, access, open, [profile]] = await Promise.all([
            (0, stripeAccountOwner_1.activeAccountOwners)(avatars.firestore, [source.userId, favoriteReader]),
            privateFavorite && uid && source.userId !== uid
                ? avatars.firestore.getAll((0, avatarAccess_1.memberRef)(doc, uid), doc.ref.collection('privateAccess').doc('password')) : null,
            !embed && !feedVideo && !playback && !data.favorite ? openGalleryIds([doc], uid) : null,
            feedVideo ? [] : visibleProfiles([doc], true, embed || (!playback && !data.favorite && data.checkpointVersion === 1)),
        ]);
        if (!owners.has(source.userId) || (favoriteReader && !owners.has(favoriteReader))) {
            return { items: [], next: null, ...checkpoint };
        }
        // An embed needs a live public avatar and the owner's current subscription.
        // Never fall back to a gallery, even for members or the owner.
        if (embed) {
            if (!profile || profile.privateChatForMs <= 0)
                return { items: [], next: null };
            const deadline = Date.now() + profile.privateChatForMs;
            const [items, config] = await Promise.all([withVideoPosters([profile]), (0, mediaDelivery_1.deliverySettings)()]);
            if (config)
                (0, mediaDelivery_1.embedMedia)(config, items[0], source.userId, deadline);
            items[0].privateChatForMs = Math.max(0, deadline - Date.now());
            return { items: items[0].privateChatForMs > 0 ? items : [], next: null };
        }
        if (privateFavorite && uid && source.userId === uid) {
            return { items: [{ id, isPublic: false, userId: uid,
                        firstName: source.nickname || source.firstName || 'Avatar',
                        avatarImageUrl: source.avatarImageUrl || (Array.isArray(source.imageUrls) && source.imageUrls.find(Boolean)) || null }], next: null };
        }
        if (access) {
            const [membership, credential] = access;
            if ((0, avatarAccess_1.allowsPasswordlessAvatarAccess)(doc, credential) && !membership.get('blocked')) {
                return { items: [{ ...galleryReference(doc), firstName: (0, avatarAccess_1.guestGalleryName)(doc), firstNamePublic: true }], next: null };
            }
            if (membership.get('joined') === true) {
                const granted = !membership.get('blocked') && membership.get('version') === (credential.get('version') || 'initial');
                return { items: [{ id, isPublic: false, firstName: granted ? source.nickname || source.firstName || 'Avatar' : 'Avatar' }], next: null };
            }
        }
        if (feedVideo) {
            const url = (0, avatarPublication_1.isLiveAvatar)(doc) ? (_e = (await (0, profileStorageTier_1.profileForViewer)(doc)).training) === null || _e === void 0 ? void 0 : _e.heroVideoUrl : null;
            return { items: (0, avatarPublication_1.isLiveAvatar)(doc) && typeof url === 'string' && url.trim()
                    ? await withVideoPosters([{ id, feedVideoUrl: url }]) : [], next: null };
        }
        if (open === null || open === void 0 ? void 0 : open.has(id)) {
            return { items: [galleryReference(doc)], next: null };
        }
        return { items: profile && (!playback || profile.privateChatForMs > 0) ? [playback ? { ...profile, playback: projectChatPlayback(source) } : (await withVideoPosters([profile]))[0]] : [], next: null,
            ...checkpoint };
    }
    if (slug)
        query = query.where('slug', '==', slug);
    query = query.select(...displayFields).orderBy(firestore_1.FieldPath.documentId());
    const limit = slug ? 1 : memberHome ? 5 : 50;
    async function readPage(cursor) {
        const range = cursor ? query.startAfter(cursor) : query;
        const page = await range.limit(limit).get();
        const [published, open, owners] = await Promise.all([visibleProfiles(page.docs, memberHome, memberHome),
            memberHome || slug ? openGalleryIds(page.docs, uid) : Promise.resolve(new Set()),
            (0, stripeAccountOwner_1.activeAccountOwners)(avatars.firestore, page.docs.map(doc => doc.get('userId')))]);
        const profiles = new Map(published.map(row => [row.id, row]));
        const items = page.docs.filter(doc => owners.has(doc.get('userId')))
            .map(doc => open.has(doc.id) ? galleryReference(doc) : profiles.get(doc.id)).filter(row => row !== undefined);
        return { items: memberHome ? await withVideoPosters(items) : items,
            ...(memberHome && data.checkpointVersion === 1 && { checkpointVersion: 1 }),
            next: !slug && page.size === limit ? page.docs[limit - 1].id : null };
    }
    return memberHome ? skipEmptyDiscoveryPages(after, readPage) : readPage(after);
});
// Only a server-issued, completed run owns this prefix. An older reset
// event must never touch a current run, an uploaded original or a legacy URL.
async function releaseDynamics(before, after) {
    var _a, _b, _c, _d;
    const previous = before.get('dynamics');
    if (!previous || !validKey(before.get('userId')))
        return;
    for (const [id, output] of Object.entries(previous)) {
        const run = output === null || output === void 0 ? void 0 : output.generationRequestId;
        if (!validKey(id) || typeof run !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(run) ||
            ((_b = (_a = after.get('dynamics')) === null || _a === void 0 ? void 0 : _a[id]) === null || _b === void 0 ? void 0 : _b.generationRequestId) === run)
            continue;
        const db = before.ref.firestore;
        const ref = db.collection('avatarTrainingPayments').doc(before.get('userId')).collection('requests').doc(run);
        const [order, current] = await db.getAll(ref, before.ref);
        if (order.get('avatarId') !== before.id || order.get('dynamicsId') !== id ||
            order.get('service') !== 'dynamics' || order.get('providerStatus') !== 'ready' ||
            ((_d = (_c = current.get('dynamics')) === null || _c === void 0 ? void 0 : _c[id]) === null || _d === void 0 ? void 0 : _d.generationRequestId) === run)
            continue;
        const prefix = 'avatars/' + before.id + '/dynamics/' + id + '/runs/' + run + '/';
        const bucket = admin.storage().bucket();
        for (const file of ['idle.mp4', 'frames.zip', 'latents.pt', 'idle_chunks/heroImage_chunk.jpg',
            'idle_chunks/idle_chunk1.mp4', 'idle_chunks/idle_chunk2.mp4', 'idle_chunks/idle_chunk3.mp4']) {
            await bucket.file(prefix + file).delete({ ignoreNotFound: true });
        }
    }
}
// The directory marker is publicly readable. Group public profile edits
// without publishing an avatar id or any details about private profiles.
function profileGroup(id) {
    let group = 0;
    for (let i = 0; i < id.length; i++)
        group = (31 * group + id.charCodeAt(i)) & 255;
    return group;
}
exports.notifyPublicAvatarChange = (0, firestore_2.onDocumentWritten)({
    document: 'avatars/{avatarId}', region, retry: true,
}, async (event) => {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o;
    const id = event.params.avatarId;
    if (event.data)
        await (0, profileStorageTier_1.syncProfileStorage)(event.data.before, event.data.after);
    const oldNames = (0, avatarAccess_1.privateNames)((_a = event.data) === null || _a === void 0 ? void 0 : _a.before.data()), newNames = (0, avatarAccess_1.privateNames)((_b = event.data) === null || _b === void 0 ? void 0 : _b.after.data());
    const sourceKeys = [...nameFields, 'shortBio', 'greetingText', 'imageTimeline.explorerVisible', 'training.heroVideoUrl', 'storagePremiumUrls'];
    const sourceChanged = sourceKeys.some(k => { var _a, _b; return JSON.stringify((_a = event.data) === null || _a === void 0 ? void 0 : _a.before.get(k)) !== JSON.stringify((_b = event.data) === null || _b === void 0 ? void 0 : _b.after.get(k)); });
    if (JSON.stringify(oldNames) !== JSON.stringify(newNames) || (sourceChanged && (((_c = event.data) === null || _c === void 0 ? void 0 : _c.before.get('isPublic')) !== true || ((_d = event.data) === null || _d === void 0 ? void 0 : _d.after.get('isPublic')) !== true))) {
        const db = admin.firestore();
        await db.runTransaction(async (tx) => {
            var _a;
            const avatar = await tx.get(db.collection('avatars').doc(id));
            const names = (0, avatarAccess_1.privateNames)(avatar.data()), index = db.collection('privateAvatarNames').doc(id);
            if (names.length)
                tx.set(index, { names });
            else
                tx.delete(index);
            tx.set(avatar.ref.collection('accessState').doc('current'), { sourceRevision: (_a = avatar.updateTime) !== null && _a !== void 0 ? _a : null }, { merge: true });
        });
    }
    const before = projectPublicAvatar(id, (_e = event.data) === null || _e === void 0 ? void 0 : _e.before.data(), true);
    const after = projectPublicAvatar(id, (_f = event.data) === null || _f === void 0 ? void 0 : _f.after.data(), true);
    const playbackChanged = before && after && JSON.stringify(projectChatPlayback(event.data.before.data())) !==
        JSON.stringify(projectChatPlayback(event.data.after.data()));
    const guestCandidateChanged = !!event.data && (0, avatarAccess_1.guestGalleryCandidate)(event.data.before) !== (0, avatarAccess_1.guestGalleryCandidate)(event.data.after);
    const nameChanged = !!event.data && directoryName(event.data.before) !== directoryName(event.data.after);
    const tierChanged = before && after && JSON.stringify((_h = (_g = event.data) === null || _g === void 0 ? void 0 : _g.before.get('storagePremiumUrls')) !== null && _h !== void 0 ? _h : []) !==
        JSON.stringify((_k = (_j = event.data) === null || _j === void 0 ? void 0 : _j.after.get('storagePremiumUrls')) !== null && _k !== void 0 ? _k : []);
    if (JSON.stringify(before) !== JSON.stringify(after) || playbackChanged || guestCandidateChanged || nameChanged || tierChanged) {
        const db = admin.firestore();
        const changes = db.doc('publicAvatarDirectory/changes');
        const group = before && after && ((_l = event.data) === null || _l === void 0 ? void 0 : _l.before.get('userId')) === ((_m = event.data) === null || _m === void 0 ? void 0 : _m.after.get('userId'))
            ? profileGroup(id) : null;
        await db.runTransaction(async (tx) => {
            var _a;
            const current = await tx.get(changes);
            const stamp = current.get('revision');
            // Other writers can merge a new global revision into the same marker.
            // Only a group stamped in this exact commit is specific to one profile.
            const scoped = stamp && current.get('profileRevision') && stamp.isEqual(current.get('profileRevision'));
            const revision = { revision: firestore_1.FieldValue.serverTimestamp(),
                ...(stamp && group !== null && { previousRevision: stamp, profileGroup: group, profileRevision: firestore_1.FieldValue.serverTimestamp() }) };
            const update = (_a = event.data) === null || _a === void 0 ? void 0 : _a.after.updateTime;
            const covered = update && stamp && (!scoped || group === current.get('profileGroup')) && (stamp.seconds > update.seconds ||
                (stamp.seconds === update.seconds && stamp.nanoseconds >= update.nanoseconds));
            if (!nameChanged) {
                if (!covered)
                    tx.set(changes, revision);
                return;
            }
            // Firestore can deliver updates out of order. Index the latest source revision.
            const doc = await tx.get(db.collection('avatars').doc(id));
            const name = directoryName(doc);
            const target = db.collection(searchCollection).doc(id);
            if (name)
                tx.set(target, { grams: (0, searchGrams_1.searchGrams)(name) });
            else
                tx.delete(target);
            if (!covered)
                tx.set(changes, revision);
        });
    }
    if (((_o = event.data) === null || _o === void 0 ? void 0 : _o.before.exists) && event.data.after.exists && !event.data.after.get('deletionReceipt')) {
        await releaseDynamics(event.data.before, event.data.after);
    }
});
//# sourceMappingURL=publicAvatarDirectory.js.map