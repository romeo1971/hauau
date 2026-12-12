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
exports.avatarAccess = exports.indexPrivateAvatarNames = void 0;
exports.memberRef = memberRef;
exports.normalizeAvatarName = normalizeAvatarName;
exports.privateNames = privateNames;
exports.assertCanParticipate = assertCanParticipate;
exports.assertAvatarViewer = assertAvatarViewer;
exports.changeMemberBlock = changeMemberBlock;
exports.guestGalleryCandidate = guestGalleryCandidate;
exports.allowsPasswordlessAvatarAccess = allowsPasswordlessAvatarAccess;
exports.guestGalleryName = guestGalleryName;
exports.privateSearch = privateSearch;
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const firestore_2 = require("firebase-functions/v2/firestore");
const crypto_1 = require("crypto");
const util_1 = require("util");
const mediaPricing_1 = require("./mediaPricing");
const mediaDeletion_1 = require("./mediaDeletion");
const derive = (0, util_1.promisify)(crypto_1.scrypt);
const denied = () => new https_1.HttpsError('permission-denied', 'Access denied.');
const invalid = () => new https_1.HttpsError('invalid-argument', 'Invalid avatar request.');
const time = firestore_1.FieldValue.serverTimestamp;
function memberRef(avatar, uid) {
    return avatar.ref.collection('avatarMembers').doc(uid);
}
function normalizeAvatarName(value) {
    return value.trim().normalize('NFKC').toLocaleLowerCase().replace(/\s+/gu, ' ');
}
function privateNames(data) {
    if (!data || !(0, mediaPricing_1.validMediaId)(data.userId) || data.isPublic === true || data.deleting)
        return [];
    return [...new Set([data.nickname, data.firstName, [data.firstName, data.lastName].filter(Boolean).join(' '), data.slug]
            .filter((name) => typeof name === 'string' && !!name.trim()).map(normalizeAvatarName))];
}
async function assertCanParticipate(tx, avatar, uid) {
    if (!avatar.exists || avatar.get('deleting') || !(0, mediaPricing_1.validMediaId)(avatar.get('userId')))
        throw denied();
    const needsGrant = avatar.get('isPublic') !== true && avatar.get('userId') !== uid;
    const [member, deletion, credential] = await tx.getAll(memberRef(avatar, uid), avatar.ref.firestore.doc('accountErasures/' + uid), ...(needsGrant ? [avatar.ref.collection('privateAccess').doc('password')] : []));
    if (member.get('blocked') === true || deletion.exists)
        throw denied();
    if (!needsGrant)
        return 'granted';
    if (allowsPasswordlessAvatarAccess(avatar, credential))
        return 'passwordless';
    if (!hasCurrentGrant(member, credential))
        throw denied();
    return 'granted';
}
function hasCurrentGrant(member, credential) {
    return member.get('joined') === true && member.get('version') === (credential.get('version') || 'initial');
}
/** Public browsing stays anonymous. A private read uses the same grant as the hero. */
async function assertAvatarViewer(tx, avatar, uid) {
    if (avatar.exists && avatar.get('isPublic') === true && !avatar.get('deleting') && (0, mediaPricing_1.validMediaId)(avatar.get('userId')))
        return 'public';
    if (uid)
        return assertCanParticipate(tx, avatar, uid);
    if (guestGalleryCandidate(avatar) && allowsPasswordlessAvatarAccess(avatar, await tx.get(avatar.ref.collection('privateAccess').doc('password')))) {
        return 'passwordless';
    }
    throw denied();
}
async function changeMemberBlock(tx, avatar, uid, blocked, actor) {
    const ref = memberRef(avatar, uid);
    const old = await tx.get(ref);
    if (uid === actor)
        throw denied();
    if ((old.get('blocked') === true) === blocked)
        return;
    tx.set(ref, { uid, blocked, updatedAt: time(), ...(!old.get('joined') && { passwordJoined: false }) }, { merge: true });
    tx.create(ref.collection('history').doc(), { blocked, actor, at: time() });
}
function label(avatar) {
    return avatar.get('nickname') || avatar.get('firstName') || 'Avatar';
}
function guestGalleryCandidate(avatar) {
    if (!avatar.exists || avatar.get('deleting') || !(0, mediaPricing_1.validMediaId)(avatar.get('userId')))
        return false;
    const visibility = avatar.get('isPublic');
    // The creation wizard saves an unfinished document before the first photo.
    if (visibility != null)
        return visibility === false;
    const photo = avatar.get('avatarImageUrl'), images = avatar.get('imageUrls');
    return (typeof photo === 'string' && !!photo.trim()) ||
        (Array.isArray(images) && images.some(url => typeof url === 'string' && !!url.trim()));
}
function allowsPasswordlessAvatarAccess(avatar, credential) {
    return guestGalleryCandidate(avatar) && credential.get('hash') == null;
}
function guestGalleryName(avatar) {
    const names = ['firstName', 'nickname', 'lastName']
        .filter(field => avatar.get(field + 'Public') === true)
        .map(field => avatar.get(field))
        .filter((name) => typeof name === 'string' && !!name.trim());
    return names.join(' ') || 'Avatar';
}
function visibleMedia(avatar) {
    var _a;
    const data = avatar.data();
    const images = Array.isArray(data.imageUrls) ? data.imageUrls : [];
    const cover = data.avatarImageUrl || images[0];
    return [...new Set([cover, ...images.filter(url => { var _a, _b; return ((_b = (_a = data.imageTimeline) === null || _a === void 0 ? void 0 : _a.explorerVisible) === null || _b === void 0 ? void 0 : _b[url]) === true; }), (_a = data.training) === null || _a === void 0 ? void 0 : _a.heroVideoUrl])]
        .filter((url) => typeof url === 'string' && !!url)
        .flatMap(url => {
        var _a;
        const path = (0, mediaDeletion_1.storageObjectPath)(url, admin.storage().bucket().name);
        if (!(path === null || path === void 0 ? void 0 : path.startsWith('avatars/' + avatar.id + '/')))
            return [];
        return [{ path, key: (0, mediaPricing_1.mediaKey)([path]), type: url === ((_a = data.training) === null || _a === void 0 ? void 0 : _a.heroVideoUrl) ? 'video' : 'image' }];
    });
}
function selectedMedium(media, key) {
    const item = media.find(row => row.key === key);
    if (!item)
        throw denied();
    return { state: 'media', path: item.path };
}
async function privateSearch(db, query, uid) {
    const term = normalizeAvatarName(query);
    if (!term || term.length > 200)
        throw invalid();
    const progress = db.doc('avatarAccessIndex/privateNames');
    const [indexed, coverage] = await Promise.all([
        db.collection('privateAvatarNames').where('names', 'array-contains', term).limit(25).get(), progress.get()
    ]);
    if (!coverage.exists)
        await db.runTransaction(async (tx) => {
            if (!(await tx.get(progress)).exists)
                tx.create(progress, { after: null, ready: false });
        });
    const refs = new Map(indexed.docs.map(row => [row.id, db.collection('avatars').doc(row.id)]));
    // Existing avatars may predate the name index. Exact name fields are already indexed.
    const text = query.trim();
    const values = [...new Set([text, text.split(/\s+/u)[0], text.charAt(0).toUpperCase() + text.slice(1).toLowerCase(), text.toLowerCase()])];
    const legacy = coverage.get('ready') ? [] : await Promise.all(['firstName', 'nickname', 'slug'].map(field => db.collection('avatars').where(field, 'in', values).select('userId', 'nickname', 'firstName', 'lastName', 'slug', 'deleting', 'isPublic').limit(25).get()));
    for (const page of legacy)
        for (const doc of page.docs)
            refs.set(doc.id, doc.ref);
    if (!refs.size)
        return [];
    const matches = (await db.getAll(...refs.values(), { fieldMask: ['userId', 'nickname', 'firstName', 'lastName', 'slug', 'deleting', 'isPublic'] }))
        .filter(doc => privateNames(doc.data()).includes(term));
    const members = uid && matches.length ? await db.getAll(...matches.map(doc => memberRef(doc, uid)), { fieldMask: ['blocked'] }) : [];
    return matches.filter((_, i) => { var _a; return ((_a = members[i]) === null || _a === void 0 ? void 0 : _a.get('blocked')) !== true; }).map(doc => ({ id: doc.id, name: text }));
}
// Index existing avatars in bounded batches. Re-read each source in the write transaction
// so a simultaneous rename or visibility change cannot install an obsolete name.
exports.indexPrivateAvatarNames = (0, firestore_2.onDocumentWritten)({ document: 'avatarAccessIndex/privateNames', region: 'us-central1', retry: true }, async (event) => {
    var _a;
    const state = (_a = event.data) === null || _a === void 0 ? void 0 : _a.after;
    if (!(state === null || state === void 0 ? void 0 : state.exists) || state.get('ready'))
        return;
    const db = state.ref.firestore;
    let page = db.collection('avatars').orderBy(admin.firestore.FieldPath.documentId()).limit(75).select();
    if (state.get('after'))
        page = page.startAfter(state.get('after'));
    const ids = (await page.get()).docs.map(row => row.ref);
    await db.runTransaction(async (tx) => {
        var _a, _b;
        const now = await tx.get(state.ref);
        if (now.get('ready') || now.get('after') !== state.get('after'))
            return;
        const docs = ids.length ? await tx.getAll(...ids, { fieldMask: ['userId', 'nickname', 'firstName', 'lastName', 'slug', 'deleting', 'isPublic'] }) : [];
        for (const avatar of docs) {
            const names = privateNames(avatar.data()), ref = db.collection('privateAvatarNames').doc(avatar.id);
            if (names.length)
                tx.set(ref, { names });
            else
                tx.delete(ref);
        }
        tx.set(state.ref, { ready: ids.length < 75, after: (_b = (_a = ids[ids.length - 1]) === null || _a === void 0 ? void 0 : _a.id) !== null && _b !== void 0 ? _b : null });
    });
});
exports.avatarAccess = (0, https_1.onCall)({ region: 'us-central1' }, async ({ auth, data }) => {
    var _a, _b;
    const db = admin.firestore();
    const uid = ((_a = auth === null || auth === void 0 ? void 0 : auth.token.firebase) === null || _a === void 0 ? void 0 : _a.sign_in_provider) !== 'anonymous' ? auth === null || auth === void 0 ? void 0 : auth.uid : undefined;
    const action = data === null || data === void 0 ? void 0 : data.action;
    if (action === 'resolveSlug') {
        if (!(0, mediaPricing_1.validMediaId)(data.slug))
            throw invalid();
        const matches = await db.collection('avatars').where('slug', '==', data.slug).select('userId', 'deleting').limit(2).get();
        const [match] = matches.docs;
        return { id: matches.size === 1 && (0, mediaPricing_1.validMediaId)(match.get('userId')) && !match.get('deleting') ? match.id : null };
    }
    if (action === 'search') {
        if (!uid || typeof data.name !== 'string' || (await db.doc('accountErasures/' + uid).get()).exists)
            throw denied();
        return { items: await privateSearch(db, data.name, uid) };
    }
    if (!(0, mediaPricing_1.validMediaId)(data === null || data === void 0 ? void 0 : data.avatarId))
        throw invalid();
    const ref = db.collection('avatars').doc(data.avatarId);
    const secret = ref.collection('privateAccess').doc('password');
    const signal = ref.collection('accessState').doc('current');
    const password = data.password;
    if (password !== undefined && (typeof password !== 'string' || Buffer.byteLength(password) > 1024))
        throw invalid();
    const result = await db.runTransaction(async (tx) => {
        const avatar = await tx.get(ref);
        if (!avatar.exists || avatar.get('deleting') || !(0, mediaPricing_1.validMediaId)(avatar.get('userId')))
            return { state: 'missing' };
        if (!uid) {
            if (avatar.get('isPublic') === true)
                return { state: 'public' };
            if (!guestGalleryCandidate(avatar) || (action !== 'open' && action !== 'media'))
                return { state: 'guest' };
            const credential = await tx.get(secret);
            if (!allowsPasswordlessAvatarAccess(avatar, credential)) {
                if (action === 'media')
                    throw denied();
                return { state: 'guest' };
            }
            const version = credential.get('version') || 'initial';
            if (action === 'open' && data.statusOnly === true)
                return { state: 'guestGallery', version };
            const media = visibleMedia(avatar);
            if (action === 'media') {
                if (data.accessVersion !== version)
                    throw denied();
                return selectedMedium(media, data.key);
            }
            return { state: 'granted', guest: true, isOwner: false, version, name: guestGalleryName(avatar),
                bio: avatar.get('shortBio') || '', greeting: avatar.get('greetingText') || '',
                media: media.map(({ key, type }) => ({ key, type })) };
        }
        const owner = avatar.get('userId') === uid;
        const [credential, member, erasure] = await tx.getAll(secret, memberRef(avatar, uid), db.doc('accountErasures/' + uid));
        if (erasure.exists)
            throw denied();
        const version = credential.get('version') || 'initial';
        if (action === 'indexMembers') {
            if (!owner)
                throw denied();
            const marker = ref.collection('memberIndex').doc('favorites');
            if (!(await tx.get(marker)).exists)
                tx.create(marker, { ready: false, stage: 'favorites', after: null });
            return { ok: true };
        }
        if (action === 'setPassword' || action === 'settings') {
            if (!owner || avatar.get('isPublic') === true)
                throw denied();
            if (action === 'settings')
                return { version, protected: !!credential.get('hash') };
            if (typeof password !== 'string' || data.version !== version)
                throw new https_1.HttpsError('failed-precondition', 'Reload the current password settings.');
            if (!password && !credential.get('hash'))
                return { version };
            if (password && credential.get('hash') && (0, crypto_1.timingSafeEqual)(await derive(password, credential.get('salt'), 64), Buffer.from(credential.get('hash'), 'hex')))
                return { version };
            const salt = (0, crypto_1.randomBytes)(16).toString('hex'), next = (0, crypto_1.randomUUID)();
            const hash = password ? (await derive(password, salt, 64)).toString('hex') : null;
            if (credential.get('hash'))
                tx.set(ref.collection('passwordVersions').doc(version), { protected: true });
            tx.set(secret, { version: next, salt, hash });
            tx.set(signal, { revision: next });
            if (!!credential.get('hash') !== !!hash) {
                tx.set(db.doc('publicAvatarDirectory/changes'), { revision: time() });
            }
            return { version: next };
        }
        if (action === 'block') {
            if (!owner || !(0, mediaPricing_1.validMediaId)(data.uid) || typeof data.blocked !== 'boolean')
                throw denied();
            const target = await tx.get(memberRef(avatar, data.uid));
            if (!target.get('joined') && !target.get('following') && !target.get('moderated') && !target.get('blocked'))
                throw denied();
            await changeMemberBlock(tx, avatar, data.uid, data.blocked, uid);
            return { ok: true };
        }
        if (!['open', 'unlock', 'media'].includes(action))
            throw invalid();
        if (member.get('blocked') === true)
            return { state: 'blocked' };
        if (avatar.get('isPublic') === true)
            return { state: 'public' };
        const granted = hasCurrentGrant(member, credential);
        const passwordless = allowsPasswordlessAvatarAccess(avatar, credential);
        if (!owner && !granted && (!passwordless || action === 'unlock')) {
            if (action === 'media')
                throw denied();
            if (action !== 'unlock')
                return { state: credential.get('hash') ? 'password' : 'join' };
            const profile = db.collection('users').doc(uid);
            const person = await tx.get(profile);
            const oldVersion = member.get('version');
            const earlierPassword = member.get('joined') && member.get('passwordJoined') !== true &&
                typeof oldVersion === 'string' && oldVersion !== 'initial' && !credential.get('hash') &&
                (await tx.get(ref.collection('passwordVersions').doc(oldVersion))).exists;
            if (credential.get('hash')) {
                const attempt = ref.collection('accessAttempts').doc(uid);
                const previous = await tx.get(attempt);
                const recent = previous.get('version') === version && Number(previous.get('since')) > Date.now() - 60000;
                const count = recent ? Number(previous.get('count')) : 0;
                if (count >= 8)
                    throw new https_1.HttpsError('resource-exhausted', 'Try again later.');
                if (typeof password !== 'string' || !(0, crypto_1.timingSafeEqual)(await derive(password, credential.get('salt'), 64), Buffer.from(credential.get('hash'), 'hex'))) {
                    tx.set(attempt, { uid, version, count: count + 1, since: recent ? previous.get('since') : Date.now() });
                    return { state: 'wrong' };
                }
                tx.delete(attempt);
            }
            tx.set(member.ref, { uid, version, joined: true, following: true,
                passwordJoined: !!credential.get('hash') || !!earlierPassword || member.get('passwordJoined') === true, name: String(person.get('displayName') || (auth === null || auth === void 0 ? void 0 : auth.token.name) || uid), blocked: false, updatedAt: time() }, { merge: true });
            tx.set(profile, { favoriteAvatarIds: firestore_1.FieldValue.arrayUnion(ref.id) }, { merge: true });
        }
        if (action === 'open' && data.statusOnly === true)
            return { state: 'granted', ...(passwordless && { passwordless: true }) };
        const media = visibleMedia(avatar);
        if (action === 'media')
            return selectedMedium(media, data.key);
        const gallery = { state: 'granted', name: passwordless && !owner ? guestGalleryName(avatar) : label(avatar),
            bio: avatar.get('shortBio') || '', greeting: avatar.get('greetingText') || '',
            media: media.map(({ key, type }) => ({ key, type })), version, isOwner: owner, ...(passwordless && { passwordless: true }) };
        const selected = action === 'open' && data.version === version && typeof data.knownGeneration === 'string'
            ? media.find(item => item.key === data.key) : undefined;
        if (selected) {
            const profile = await tx.get(db.doc('users/' + uid));
            const favorites = profile.get('favoriteAvatarIds');
            const images = avatar.get('imageUrls');
            const photo = avatar.get('avatarImageUrl') ||
                (Array.isArray(images) && images.find(url => typeof url === 'string' && url.length > 0));
            // The owner list already keys its thumbnail by SHA-256 of [avatar ID, URL].
            // Only a verified owner resume needs this local-cache lookup.
            const portrait = owner ? { ownerPortraitRevision: typeof photo === 'string' && photo ? (0, mediaPricing_1.mediaKey)([ref.id, photo]) : null } : {};
            return { state: 'verify', gallery: { ...gallery, ...portrait, favorite: Array.isArray(favorites) && favorites.includes(ref.id) },
                key: selected.key, path: selected.path };
        }
        return gallery;
    });
    if (result.state === 'verify' && result.gallery && result.path) {
        const [meta] = await admin.storage().bucket().file(result.path).getMetadata();
        return String(meta.generation) === data.knownGeneration
            ? { ...result.gallery, confirmedKey: result.key, generation: String(meta.generation) }
            : result.gallery;
    }
    if (result.state === 'media' && result.path) {
        const file = admin.storage().bucket().file(result.path);
        const [meta] = await file.getMetadata();
        const offset = (_b = data.offset) !== null && _b !== void 0 ? _b : 0, length = Number(meta.size);
        if (!Number.isSafeInteger(offset) || offset < 0 || offset >= length || (offset > 0 && data.generation !== meta.generation))
            throw invalid();
        if (offset === 0 && typeof data.knownGeneration === 'string' && data.knownGeneration === String(meta.generation)) {
            return { unchanged: true, length, generation: meta.generation, mime: meta.contentType };
        }
        const [chunk] = await file.bucket.file(file.name, { generation: meta.generation }).download({ start: offset, end: Math.min(length - 1, offset + 1024 * 1024 - 1), validation: false });
        return { bytes: chunk.toString('base64'), length, generation: meta.generation, mime: meta.contentType };
    }
    return result;
});
//# sourceMappingURL=avatarAccess.js.map