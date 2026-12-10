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
exports.notifyPublicAvatarChange = exports.getPublicAvatars = void 0;
exports.projectPublicAvatar = projectPublicAvatar;
exports.releasedAvatarName = releasedAvatarName;
exports.projectChatPlayback = projectChatPlayback;
exports.publicNameGrams = publicNameGrams;
exports.searchPublicNames = searchPublicNames;
const avatarPublication_1 = require("./avatarPublication");
const avatarAccess_1 = require("./avatarAccess");
const chatCapabilities_1 = require("./chatCapabilities");
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-functions/v2/firestore");
const https_1 = require("firebase-functions/v2/https");
const region = 'us-central1';
const displayFields = ['ghostGallery', 'publishedCircleCount', 'userId', 'deleting', 'isPublic', 'firstName', 'firstNamePublic', 'lastName', 'lastNamePublic',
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
const nameFields = ['isPublic', 'deleting', 'firstName', 'firstNamePublic', 'lastName', 'lastNamePublic', 'nickname', 'nicknamePublic'];
const pageSize = 50;
const overflowGram = '<overflow>';
async function visibleProfiles(docs, includeHeroDurations = false, includeFeedVideo = false) {
    const deadlines = await (0, avatarPublication_1.privateChatDeadlines)(docs);
    return docs.flatMap(doc => {
        var _a;
        if (!(0, avatarPublication_1.isLiveAvatar)(doc))
            return [];
        const profile = projectPublicAvatar(doc.id, doc.data(), includeHeroDurations);
        const privateChatForMs = Math.max(0, ((_a = deadlines.get(doc.get('userId'))) !== null && _a !== void 0 ? _a : 0) - Date.now());
        return profile ? [{ ...profile, privateChatForMs,
                ...(includeFeedVideo && profile.hasFeedVideo && { feedVideoUrl: doc.get('training.heroVideoUrl') }),
            }] : [];
    });
}
function searchableName(profile) {
    var _a, _b;
    return [profile.firstName, (_a = profile.lastName) !== null && _a !== void 0 ? _a : '', (_b = profile.nickname) !== null && _b !== void 0 ? _b : ''].join(' ').toLowerCase();
}
function publicNameGrams(name) {
    const letters = Array.from(name);
    const grams = new Set();
    for (let i = 0; i < letters.length; i++) {
        for (let width = 1; width <= 3 && i + width <= letters.length; width++) {
            grams.add(letters.slice(i, i + width).join(''));
        }
        // Firestore limits the index entries per document. Verify exceptionally long names
        // in the source document for every query instead of dropping potential matches.
        if (grams.size > 1024)
            return [overflowGram];
    }
    return [...grams];
}
async function searchCoverage(db, after) {
    const progress = db.doc('publicAvatarDirectory/nameSearchCoverage');
    const current = (await progress.get()).data();
    const ahead = (state) => (state === null || state === void 0 ? void 0 : state.complete) ||
        ((state === null || state === void 0 ? void 0 : state.through) && (!after || Buffer.compare(Buffer.from(after), Buffer.from(state.through)) < 0));
    if (ahead(current))
        return current;
    return db.runTransaction(async (tx) => {
        var _a, _b, _c;
        const state = (await tx.get(progress)).data();
        if (ahead(state))
            return state;
        let roots = db.collection('avatars').where('isPublic', '==', true)
            .select(...nameFields).orderBy(admin.firestore.FieldPath.documentId()).limit(pageSize);
        if (state === null || state === void 0 ? void 0 : state.through)
            roots = roots.startAfter(state.through);
        const page = await tx.get(roots);
        for (const doc of page.docs) {
            const profile = projectPublicAvatar(doc.id, doc.data());
            const ref = db.collection(searchCollection).doc(doc.id);
            if (profile)
                tx.set(ref, { grams: publicNameGrams(searchableName(profile)) });
            else
                tx.delete(ref);
        }
        const next = { through: (_c = (_b = (_a = page.docs[page.size - 1]) === null || _a === void 0 ? void 0 : _a.id) !== null && _b !== void 0 ? _b : state === null || state === void 0 ? void 0 : state.through) !== null && _c !== void 0 ? _c : null, complete: page.size < pageSize };
        tx.set(progress, next);
        return next;
    });
}
async function searchPublicNames(db, term, after) {
    const coverage = await searchCoverage(db, after);
    const gram = Array.from(term).slice(0, 3).join('');
    let names = db.collection(searchCollection).where('grams', 'array-contains-any', [gram, overflowGram])
        .orderBy(admin.firestore.FieldPath.documentId()).select().limit(pageSize);
    if (after)
        names = names.startAfter(after);
    if (!coverage.complete)
        names = names.endAt(coverage.through);
    const hits = await names.get();
    const avatars = db.collection('avatars');
    // Resolve every candidate against the current publication and field visibility.
    const profiles = hits.empty ? [] : await db.getAll(...hits.docs.map(doc => avatars.doc(doc.id)), { fieldMask: displayFields });
    const items = (await visibleProfiles(profiles)).filter(profile => searchableName(profile).includes(term));
    return { items, next: hits.size === pageSize ? hits.docs[pageSize - 1].id : coverage.complete ? null : coverage.through };
}
exports.getPublicAvatars = (0, https_1.onCall)({ region }, async ({ data, auth }) => {
    var _a, _b, _c, _d;
    const { id, slug, after, playback, feedVideo, search, discoverFrom } = data !== null && data !== void 0 ? data : {};
    if (playback && (!auth || ((_b = (_a = auth.token) === null || _a === void 0 ? void 0 : _a.firebase) === null || _b === void 0 ? void 0 : _b.sign_in_provider) === 'anonymous'))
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
        const directory = admin.firestore().collection('avatars').where('isPublic', '==', true)
            .select(...displayFields).orderBy(admin.firestore.FieldPath.documentId());
        const size = 5;
        const wrapped = after !== undefined && Buffer.compare(Buffer.from(after), Buffer.from(discoverFrom)) <= 0;
        const range = wrapped ? directory.endAt(discoverFrom) : directory;
        const docs = (await range.startAfter(after !== null && after !== void 0 ? after : discoverFrom).limit(size).get()).docs;
        // Visit each side of the random starting point once, including on a short first page.
        if (!wrapped && docs.length < size) {
            docs.push(...(await directory.endAt(discoverFrom).limit(size - docs.length).get()).docs);
        }
        const items = docs.filter(avatarPublication_1.isLiveAvatar).map(doc => {
            const profile = projectPublicAvatar(doc.id, doc.data(), true);
            return profile.hasFeedVideo
                ? { ...profile, feedVideoUrl: doc.get('training.heroVideoUrl') }
                : profile;
        });
        return { items, next: docs.length === size ? docs[size - 1].id : null };
    }
    if (search !== undefined) {
        if (typeof search !== 'string' || !search.trim() || id || slug || playback || feedVideo) {
            throw new https_1.HttpsError('invalid-argument', 'Invalid name search.');
        }
        return searchPublicNames(admin.firestore(), search.trim().toLowerCase(), after);
    }
    const avatars = admin.firestore().collection('avatars');
    let query = avatars.where('isPublic', '==', true);
    if (id) {
        const fields = playback ? [...new Set([...displayFields, ...playbackFields])] : displayFields;
        const [doc] = await admin.firestore().getAll(avatars.doc(id), { fieldMask: fields });
        const source = doc.data();
        if (data.favorite === true && !(0, avatarPublication_1.isLiveAvatar)(doc) && source && !source.deleting && auth && ((_c = auth.token.firebase) === null || _c === void 0 ? void 0 : _c.sign_in_provider) !== 'anonymous') {
            if (source.userId === auth.uid && source.isPublic !== true) {
                return { items: [{ id, isPublic: false, userId: auth.uid,
                            firstName: source.nickname || source.firstName || 'Avatar',
                            avatarImageUrl: source.avatarImageUrl || (Array.isArray(source.imageUrls) && source.imageUrls.find(Boolean)) || null }], next: null };
            }
            const membership = await doc.ref.collection('avatarMembers').doc(auth.uid).get();
            if (membership.get('joined') === true) {
                const [access] = membership.get('blocked') ? [] : await doc.ref.firestore.getAll(doc.ref.collection('privateAccess').doc('password'), { fieldMask: ['version'] });
                const granted = access && membership.get('version') === (access.get('version') || 'initial');
                return { items: [{ id, isPublic: false, firstName: granted ? source.nickname || source.firstName || 'Avatar' : 'Avatar' }], next: null };
            }
        }
        if (feedVideo) {
            const url = (_d = source === null || source === void 0 ? void 0 : source.training) === null || _d === void 0 ? void 0 : _d.heroVideoUrl;
            return { items: (0, avatarPublication_1.isLiveAvatar)(doc) && typeof url === 'string' && url.trim() ? [{ id, feedVideoUrl: url }] : [], next: null };
        }
        const [profile] = await visibleProfiles([doc], true);
        return { items: profile && source && (!playback || profile.privateChatForMs > 0) ? [playback ? { ...profile, playback: projectChatPlayback(source) } : profile] : [], next: null };
    }
    if (slug)
        query = query.where('slug', '==', slug);
    query = query.select(...displayFields).orderBy(admin.firestore.FieldPath.documentId());
    if (after)
        query = query.startAfter(after);
    const memberHome = !slug && (data === null || data === void 0 ? void 0 : data.memberHome) === true;
    const limit = slug ? 1 : memberHome ? 5 : 50;
    const page = await query.limit(limit).get();
    return { items: await visibleProfiles(page.docs, memberHome, memberHome),
        next: !slug && page.size === limit ? page.docs[limit - 1].id : null };
});
exports.notifyPublicAvatarChange = (0, firestore_1.onDocumentWritten)({
    document: 'avatars/{avatarId}', region, retry: true,
}, async (event) => {
    var _a, _b, _c, _d, _e, _f;
    const id = event.params.avatarId;
    const oldNames = (0, avatarAccess_1.privateNames)((_a = event.data) === null || _a === void 0 ? void 0 : _a.before.data()), newNames = (0, avatarAccess_1.privateNames)((_b = event.data) === null || _b === void 0 ? void 0 : _b.after.data());
    const sourceKeys = ['userId', 'isPublic', 'deleting', 'nickname', 'firstName', 'shortBio', 'greetingText', 'avatarImageUrl', 'imageUrls', 'imageTimeline.explorerVisible', 'training.heroVideoUrl'];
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
    if (JSON.stringify(before) !== JSON.stringify(after) || playbackChanged) {
        const db = admin.firestore();
        const changes = db.doc('publicAvatarDirectory/changes');
        const revision = { revision: admin.firestore.FieldValue.serverTimestamp() };
        if (before && after && searchableName(before) === searchableName(after)) {
            await changes.set(revision);
            return;
        }
        await db.runTransaction(async (tx) => {
            // Firestore can deliver updates out of order. Index the latest source revision.
            const doc = await tx.get(db.collection('avatars').doc(id));
            const profile = projectPublicAvatar(id, doc.data());
            const target = db.collection(searchCollection).doc(id);
            if (profile)
                tx.set(target, { grams: publicNameGrams(searchableName(profile)) });
            else
                tx.delete(target);
            tx.set(changes, revision);
        });
    }
});
//# sourceMappingURL=publicAvatarDirectory.js.map